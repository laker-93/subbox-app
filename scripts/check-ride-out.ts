import assert from 'node:assert/strict';

import { connectionWait, sendRidingOut } from '../src/renderer/features/sync/utils/ride-out';

// A drop of files through a bad connection. Half a minute offline used to fail every file in
// it: three attempts, eight seconds, "couldn't be uploaded". Time here is simulated.
//
// Usage: pnpm run check:ride-out

const refused = (status: number) => Object.assign(new Error(`${status}`), { response: { status } });

/** A server that is away between `downAt` and `upAt` (ms), with a clock only sleep() moves. */
const world = (downAt = 0, upAt = 0) => {
    let now = 0;
    const offline: boolean[] = [];
    const stop = new AbortController();
    const up = () => now < downAt || now >= upAt;
    const sleep = async (ms: number) => {
        now += ms;
    };
    const connection = connectionWait({
        onOffline: (o) => offline.push(o),
        probe: async () => up(),
        signal: stop.signal,
        sleep,
    });
    return { connection, isSent: async () => false, now: () => now, offline, sleep, stop, up };
};

const run = async () => {
    // Five minutes away: every file arrives, and the page was told, once for all of them.
    const w = world(0, 5 * 60_000);
    let sent = 0;
    const send = async () => {
        if (!w.up()) throw new Error('A network error occurred');
        sent++;
    };
    await Promise.all([1, 2, 3].map(() => sendRidingOut({ ...w, send, signal: w.stop.signal })));
    assert.equal(sent, 3);
    assert.deepEqual(w.offline, [true, false]);

    // Away for good: it gives up after half an hour rather than never.
    const gone = world(0, Infinity);
    await assert.rejects(
        sendRidingOut({
            ...gone,
            send: () => Promise.reject(new Error('network')),
            signal: gone.stop.signal,
        }),
    );
    assert.ok(gone.now() >= 30 * 60_000 && gone.now() < 31 * 60_000, `${gone.now()}`);

    // Three tries when the server is there but this file never goes; one when it says no.
    for (const [err, tries] of [
        [new Error('network'), 3],
        [refused(500), 3],
        [refused(403), 1],
        [refused(409), 1],
    ] as const) {
        const here = world();
        let n = 0;
        const failing = () => {
            n++;
            return Promise.reject(err);
        };
        await assert.rejects(sendRidingOut({ ...here, send: failing, signal: here.stop.signal }));
        assert.equal(n, tries, err.message);
        assert.deepEqual(here.offline, []);
    }

    // After a cut, 409 is our own first attempt: done if it is all there, else wait for the
    // server to let go of the half it has.
    for (const whole of [true, false]) {
        const cut = world(0, 20_000);
        let n = 0;
        await sendRidingOut({
            ...cut,
            isSent: async () => whole,
            send: async () => {
                n++;
                if (!cut.up()) throw new Error('network');
                if (cut.now() < 60_000) throw refused(409);
            },
            signal: cut.stop.signal,
        });
        assert.equal(n > 2, !whole);
    }

    // Stopped while waiting: it ends.
    const stopped = world(0, Infinity);
    const { sleep } = stopped;
    await assert.rejects(
        sendRidingOut({
            ...stopped,
            connection: connectionWait({
                onOffline: () => stopped.stop.abort(),
                probe: async () => false,
                signal: stopped.stop.signal,
                sleep,
            }),
            send: () => Promise.reject(new Error('network')),
            signal: stopped.stop.signal,
        }),
    );

    console.log('check:ride-out OK');
};

void run();
