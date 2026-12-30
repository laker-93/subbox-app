/**
 * The last report of an upload is the one pymix keeps, however slow the one before it was.
 *
 *   pnpm check:transfer-reporter
 */
import assert from 'node:assert';

import { createTransferReporter } from '../src/renderer/features/sync/store/transfer-reporter';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const main = async () => {
    // A server where the first report takes 200 ms to land and the rest none.
    let kept: Record<string, unknown> = {};
    let calls = 0;
    const reporter = createTransferReporter(async ({ transfer }) => {
        if (calls++ === 0) await sleep(200);
        kept = { ...kept, ...transfer };
    });
    reporter.update({ files_sent: 0, files_total: 1, state: 'running' });
    await sleep(20);
    await reporter.stop({ files_sent: 1, state: 'done' });
    await sleep(300);
    assert.equal(calls, 2);
    assert.deepEqual(kept, { files_sent: 1, files_total: 1, state: 'done' });

    // A report that fails doesn't take the last one with it.
    let last: unknown = null;
    let n = 0;
    const failing = createTransferReporter(async ({ transfer }) => {
        if (n++ === 0) throw new Error('offline');
        last = transfer.state;
    });
    failing.update({ state: 'running' });
    await sleep(20);
    await failing.stop({ state: 'done' });
    assert.equal(last, 'done');

    console.log('check:transfer-reporter ok');
};

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
