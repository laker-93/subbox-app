import assert from 'node:assert/strict';

import type { BeatsOutcome } from '../src/main/features/core/beats/pool';

import { runUploadBeats } from '../src/main/features/core/beats/upload-beats';

// An upload's beats run (subbox-workspace#119) against a fake pool and a fake pymix: the intent
// goes first, results go in batches of 25, and an old pymix (404) or one that doesn't accept this
// model stops the run without failing anything.
//
// Usage: pnpm run check:upload-beats

const ANALYSER = {
    ep: 'webgpu',
    ffmpeg: '6.0',
    frontend: 'subbox-js-logmel-1',
    model: 'beat_this-final0',
    model_sha256: 'x',
};

const tracks = (n: number) =>
    [...Array(n)].map((_, i) => ({ path: `/m/${i}.mp3`, subboxId: `id-${i}` }));

const okPool = (fail: Set<string> = new Set()) => ({
    async analyse(path: string): Promise<BeatsOutcome> {
        this.analysed.push(path);
        await new Promise((r) => setTimeout(r, 1));
        if (fail.has(path)) return { error: 'ffmpeg 1: Invalid data', ok: false };
        return { beats: [0.5, 1], cpu_s: 1, downs: [0.5], duration_s: 200, ok: true, wall_s: 1 };
    },
    analysed: [] as string[],
});

function pymix(answer: (route: string, body: any) => any) {
    const calls: Array<{ body: any; route: string }> = [];
    return {
        calls,
        post: async (route: string, body: unknown) => {
            calls.push({ body, route });
            return answer(route, body);
        },
    };
}

const http = (status: number) =>
    Object.assign(new Error(`HTTP ${status}`), { response: { status } });

async function main(): Promise<void> {
    // ── intent, then every result in batches of 25 ───
    {
        const server = pymix((route, body) =>
            route.endsWith('/intent')
                ? { accepted: true, pending: body.subbox_ids.length }
                : { accepted: true, rejected: [], stored: body.tracks.length },
        );
        const pool = okPool(new Set(['/m/3.mp3']));
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            pool,
            post: server.post,
            tracks: tracks(60),
        });
        assert.deepEqual(s, { analysed: 59, failed: 1, stored: 59 });
        assert.equal(server.calls[0].route, '/analysis/beats/intent');
        assert.equal(server.calls[0].body.subbox_ids.length, 60);
        const batches = server.calls.slice(1);
        assert.deepEqual(
            batches.map((c) => c.body.tracks.length),
            [25, 25, 9],
        );
        assert.ok(
            batches.every(
                (c) => c.route === '/analysis/beats' && c.body.analyser.model === ANALYSER.model,
            ),
        );
        const sent = batches.flatMap((c) => c.body.tracks);
        assert.equal(new Set(sent.map((t: any) => t.subbox_id)).size, 59);
        assert.ok(!sent.some((t: any) => t.subbox_id === 'id-3'));
        assert.deepEqual(Object.keys(sent[0]).sort(), [
            'beats',
            'downs',
            'duration_s',
            'subbox_id',
        ]);
    }

    // ── a drop upload: the intent names each id's file under watch/, then says so ───
    {
        const server = pymix((route, body) =>
            route.endsWith('/intent')
                ? { accepted: true, pending: body.subbox_ids.length }
                : { accepted: true, rejected: [], stored: body.tracks.length },
        );
        const told: boolean[] = [];
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            onIntent: (ok) => told.push(ok),
            pool: okPool(),
            post: server.post,
            tracks: tracks(3),
            watchPaths: { 'id-0': 'drop/a.mp3', 'id-2': 'drop/c.mp3' },
        });
        assert.equal(s.stored, 3);
        assert.deepEqual(server.calls[0].body.watch_paths, {
            'id-0': 'drop/a.mp3',
            'id-2': 'drop/c.mp3',
        });
        assert.deepEqual(told, [true]);
    }

    // ── a pymix from before this: nothing analysed ───
    {
        const server = pymix(() => {
            throw http(404);
        });
        const pool = okPool();
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            pool,
            post: server.post,
            tracks: tracks(10),
        });
        assert.equal(s.stopped, 'server_too_old');
        assert.equal(pool.analysed.length, 0);
    }

    // ── a pymix that doesn't take this model: nothing analysed ───
    {
        const server = pymix(() => ({ accepted: false, pending: 0 }));
        const pool = okPool();
        const told: boolean[] = [];
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            onIntent: (ok) => told.push(ok),
            pool,
            post: server.post,
            tracks: tracks(10),
        });
        assert.equal(s.stopped, 'not_accepted');
        assert.equal(pool.analysed.length, 0);
        assert.deepEqual(told, [false]);
    }

    // ── pymix unreachable mid-run: analysis stops, the server does the rest ───
    {
        let n = 0;
        const server = pymix((route) => {
            if (route.endsWith('/intent')) return { accepted: true, pending: 100 };
            if (n++ === 0) return { accepted: true, rejected: [], stored: 25 };
            throw new Error('ECONNRESET');
        });
        const pool = okPool();
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            pool,
            post: server.post,
            tracks: tracks(100),
        });
        assert.equal(s.stopped, 'unreachable');
        assert.equal(s.stored, 25);
        assert.ok(pool.analysed.length < 100, `analysed ${pool.analysed.length}`);
    }

    // ── nothing to do ───
    {
        const server = pymix(() => ({}));
        assert.deepEqual(
            await runUploadBeats({
                analyser: () => ANALYSER,
                pool: okPool(),
                post: server.post,
                tracks: [],
            }),
            { analysed: 0, failed: 0, stored: 0 },
        );
        assert.equal(server.calls.length, 0);
    }

    console.log('check-upload-beats: all checks passed');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
