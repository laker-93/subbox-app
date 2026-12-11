import assert from 'node:assert/strict';

import type {
    ExecutionProvider,
    WorkerReply,
    WorkerRequest,
} from '../src/main/features/core/beats/protocol';

import { BeatsPool, Fork, WorkerHandle } from '../src/main/features/core/beats/pool';

// The beats pool (subbox-workspace#119) against fake workers: files go to free workers, a
// provider that can't make a session moves the pool to the next, a worker that dies mid-file
// fails that file and is started again, and idle workers are stopped.
//
// Usage: pnpm run check:beats-pool

interface Fake extends WorkerHandle {
    exit(): void;
    killed: boolean;
    reply(m: WorkerReply): void;
    sent: WorkerRequest[];
}

function fakes(behaviour: (w: Fake, m: WorkerRequest) => void) {
    const all: Fake[] = [];
    const fork: Fork = () => {
        let onMsg: (m: WorkerReply) => void = () => {};
        let onExit: () => void = () => {};
        const w: Fake = {
            exit: () => onExit(),
            kill: () => {
                w.killed = true;
            },
            killed: false,
            onExit: (cb) => (onExit = cb),
            onMessage: (cb) => (onMsg = cb),
            post: (m) => {
                w.sent.push(m);
                queueMicrotask(() => behaviour(w, m));
            },
            reply: (m) => onMsg(m),
            sent: [],
        };
        all.push(w);
        return w;
    };
    return { all, fork };
}

const result = (id: number, path: string): WorkerReply => ({
    beats: [0.5, 1],
    cpu_s: 1,
    downs: [0.5],
    duration_s: path.length,
    id,
    ok: true,
    type: 'result',
    wall_s: 1,
});

async function main(): Promise<void> {
    // ── files spread over the workers, never more workers than files ───
    {
        const { all, fork } = fakes((w, m) => {
            if (m.type === 'init') w.reply({ ep: m.ep, type: 'ready' });
            if (m.type === 'job') w.reply(result(m.id, m.path));
        });
        const p = pool(fork);
        const one = await p.analyse('a.mp3');
        assert.deepEqual(one, {
            beats: [0.5, 1],
            cpu_s: 1,
            downs: [0.5],
            duration_s: 5,
            ok: true,
            wall_s: 1,
        });
        assert.equal(all.length, 1);
        const many = await Promise.all(
            ['b', 'cc', 'ddd', 'eeee', 'fffff'].map((f) => p.analyse(f)),
        );
        assert.deepEqual(
            many.map((r) => r.ok && r.duration_s),
            [1, 2, 3, 4, 5],
        );
        assert.equal(all.length, 2, 'two WebGPU workers at most');
        assert.equal(p.ep, 'webgpu');
        p.close();
    }

    // ── WebGPU that can't make a session: everything moves to the CPU ───
    {
        const { all, fork } = fakes((w, m) => {
            if (m.type === 'init')
                w.reply(
                    m.ep === 'webgpu'
                        ? { error: 'no adapter', type: 'fatal' }
                        : { ep: m.ep, type: 'ready' },
                );
            if (m.type === 'job') w.reply(result(m.id, m.path));
        });
        const p = pool(fork);
        const rs = await Promise.all(['a', 'b', 'c', 'd'].map((f) => p.analyse(f)));
        assert.ok(rs.every((r) => r.ok));
        assert.equal(p.ep, 'cpu');
        assert.ok(
            all
                .filter((w) => w.sent[0].type === 'init' && w.sent[0].ep === 'webgpu')
                .every((w) => w.killed),
        );
        assert.ok(
            all.filter((w) => w.sent[0].type === 'init' && w.sent[0].ep === 'cpu').length <= 3,
        );
        p.close();
    }

    // ── no provider works: files fail, nothing hangs ───
    {
        const { fork } = fakes((w, m) => {
            if (m.type === 'init') w.reply({ error: 'no', type: 'fatal' });
        });
        const p = pool(fork);
        const r = await p.analyse('a');
        assert.equal(r.ok, false);
        assert.equal(p.ep, null);
        assert.equal((await p.analyse('b')).ok, false);
    }

    // ── a worker that dies mid-file fails that file; the next file gets a new worker ───
    {
        let jobs = 0;
        const { all, fork } = fakes((w, m) => {
            if (m.type === 'init') w.reply({ ep: m.ep, type: 'ready' });
            if (m.type === 'job') {
                if (jobs++ === 0) w.exit();
                else w.reply(result(m.id, m.path));
            }
        });
        const p = pool(fork, ['cpu']);
        const r1 = await p.analyse('a');
        assert.deepEqual(r1, { error: 'the beats worker stopped', ok: false });
        assert.equal((await p.analyse('bb')).ok, true);
        assert.equal(all.length, 2);
        p.close();
    }

    // ── idle workers are stopped, and started again for new work ───
    {
        const { all, fork } = fakes((w, m) => {
            if (m.type === 'init') w.reply({ ep: m.ep, type: 'ready' });
            if (m.type === 'job') w.reply(result(m.id, m.path));
        });
        const p = pool(fork, ['cpu'], 20);
        await p.analyse('a');
        await new Promise((r) => setTimeout(r, 60));
        assert.ok(all[0].killed, 'stopped after idling');
        assert.equal(p.pending(), 0);
        assert.equal((await p.analyse('b')).ok, true);
        assert.equal(all.length, 2);
        p.close();
    }

    console.log('check-beats-pool: all checks passed');
}

function pool(fork: Fork, eps: ExecutionProvider[] = ['webgpu', 'cpu'], idleMs = 50) {
    return new BeatsPool({
        eps,
        ffmpeg: 'ffmpeg',
        fork,
        idleMs,
        model: 'm.onnx',
        sizeFor: (ep) => (ep === 'webgpu' ? 2 : 3),
    });
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
