import assert from 'node:assert/strict';

import {
    createDjSummaryBatcher,
    DjSummaryAnswer,
    MAX_IDS,
    MAX_IN_FLIGHT,
} from '../src/renderer/features/dj/utils/dj-summary-batcher';

// Check for subbox-app#374: asks made across many ticks go out as few requests, an ask
// whose cell is gone is not sent, and no more than MAX_IN_FLIGHT requests are out.
//
// Usage: pnpm run check:dj-summary-batcher

// A clock the check turns by hand, so nothing waits on real time.
const makeClock = () => {
    const tasks: Array<() => void> = [];
    return {
        fire: () => tasks.splice(0).forEach((t) => t()),
        timers: {
            clear: () => undefined,
            set: (fn: () => void) => {
                tasks.push(fn);
                return tasks.length;
            },
        },
    };
};

const makeSend = () => {
    const sent: string[][] = [];
    const releases: Array<() => void> = [];
    const send = (ids: string[]) =>
        new Promise<DjSummaryAnswer>((resolve) => {
            sent.push(ids);
            releases.push(() =>
                resolve({
                    tags_read: true,
                    tracks: Object.fromEntries(ids.map((id) => [id, { id } as never])),
                }),
            );
        });
    return { releases, send, sent };
};

const tick = () => new Promise((r) => setImmediate(r));

const main = async () => {
    // Asks spread over many ticks inside one window are one request.
    {
        const clock = makeClock();
        const { releases, send, sent } = makeSend();
        const b = createDjSummaryBatcher(send, clock.timers);
        const answers = [];
        for (let i = 0; i < 40; i++) {
            answers.push(b.load(`t${i}`));
            await tick();
        }
        assert.equal(sent.length, 0, 'nothing sent before the window ends');
        clock.fire();
        assert.equal(sent.length, 1, 'one request for the window');
        assert.equal(sent[0].length, 40);
        releases[0]();
        const got = await Promise.all(answers);
        assert.equal(got[7].summary !== null, true, 'each ask gets its own row');
        assert.equal(got[7].tagsRead, true);
    }

    // The same track asked by four cells is one id, and all four are answered.
    {
        const clock = makeClock();
        const { releases, send, sent } = makeSend();
        const b = createDjSummaryBatcher(send, clock.timers);
        const four = [b.load('a'), b.load('a'), b.load('a'), b.load('a')];
        clock.fire();
        assert.deepEqual(sent, [['a']]);
        releases[0]();
        assert.equal((await Promise.all(four)).length, 4);
    }

    // An ask aborted before the flush is not sent; one still wanted is.
    {
        const clock = makeClock();
        const { releases, send, sent } = makeSend();
        const b = createDjSummaryBatcher(send, clock.timers);
        const gone = new AbortController();
        const dropped = b.load('gone', gone.signal);
        const kept = b.load('kept', new AbortController().signal);
        gone.abort(new Error('cancelled'));
        await assert.rejects(dropped, /cancelled/);
        clock.fire();
        assert.deepEqual(sent, [['kept']], 'only the wanted id is sent');
        releases[0]();
        await kept;
    }

    // A track asked by two cells stays queued until both have gone.
    {
        const clock = makeClock();
        const { send, sent } = makeSend();
        const b = createDjSummaryBatcher(send, clock.timers);
        const one = new AbortController();
        const first = b.load('shared', one.signal);
        b.load('shared');
        one.abort(new Error('one gone'));
        await assert.rejects(first, /one gone/);
        clock.fire();
        assert.deepEqual(sent, [['shared']], 'the other cell still wants it');
    }

    // More than MAX_IDS is split, and no more than MAX_IN_FLIGHT are out at once.
    {
        const clock = makeClock();
        const { releases, send, sent } = makeSend();
        const b = createDjSummaryBatcher(send, clock.timers);
        const total = MAX_IDS * (MAX_IN_FLIGHT + 1);
        const all = Array.from({ length: total }, (_, i) => b.load(`t${i}`));
        clock.fire();
        assert.equal(sent.length, MAX_IN_FLIGHT, 'capped in flight');
        assert.ok(sent.every((s) => s.length <= MAX_IDS));
        releases[0]();
        await tick();
        assert.equal(sent.length, MAX_IN_FLIGHT + 1, 'the rest goes when one returns');
        releases.slice(1).forEach((r) => r());
        await Promise.all(all);
        assert.equal(new Set(sent.flat()).size, total, 'every id sent exactly once');
    }

    // A failed request rejects its asks and frees the slot.
    {
        const clock = makeClock();
        let calls = 0;
        const b = createDjSummaryBatcher(async () => {
            calls += 1;
            throw new Error('boom');
        }, clock.timers);
        const p = b.load('x');
        clock.fire();
        await assert.rejects(p, /boom/);
        const q = b.load('y');
        clock.fire();
        await assert.rejects(q, /boom/);
        assert.equal(calls, 2);
    }

    console.log('check-dj-summary-batcher: ok');
};

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
