/**
 * A download goes ahead of a watched folder's batch after the file being sent, not after the whole
 * batch, and the batch then carries on.
 *
 *   pnpm check:watch-pause
 */
import assert from 'node:assert';

import { createWatchPause } from '../src/main/features/core/sync/watch-pause';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const main = async () => {
    const pause = createWatchPause(5, 30);
    let sent = 0;
    let shown = 0;
    let said = 0;
    let wanted = true;
    const batch = async (files: number) => {
        for (let i = 0; i < files; i++) {
            await pause.stepAside(
                () => wanted,
                () => shown++,
                () => said++,
            );
            if (!wanted) return;
            await sleep(20);
            sent++;
        }
    };

    const pass = batch(10);
    await sleep(30);
    await pause.begin(pass);
    const before = sent;
    assert(before >= 1 && before <= 3, `went ahead after ${before} files`);
    await sleep(120);
    assert.equal(sent, before, 'nothing is sent beside the download');
    assert(said >= 3, `the batch still reports while it waits (${said})`);
    assert(shown > 10, `the page is told all along (${shown})`);
    pause.end();

    // The next download starts before the batch has looked.
    await Promise.race([pause.begin(pass), sleep(500).then(() => assert.fail('waited'))]);
    pause.end();
    await pass;
    assert.equal(sent, 10, 'the batch carried on to its end');

    // Stopped while it waits: it goes no further, and the download isn't held up.
    const stopped = batch(10);
    await pause.begin(stopped);
    wanted = false;
    await stopped;
    assert.equal(sent, 10 + 1, 'only the file already on its way');
    pause.end();

    // Nothing being sent, or work that fails: no wait.
    await pause.begin(null);
    pause.end();
    await pause.begin(Promise.reject(new Error('offline')));
    pause.end();

    console.log('check:watch-pause ok');
};

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
