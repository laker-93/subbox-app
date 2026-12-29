/**
 * An upload whose app has gone is reported once, and one still running never is.
 *
 *   pnpm check:open-transfers
 */
import assert from 'node:assert';

// The two browser APIs it uses. A lock is held until its callback's promise settles.
const stored = new Map<string, string>();
const held = new Set<string>();
const locks = {
    request: async (name: string, a: any, b?: any) => {
        const run = b ?? a;
        if (held.has(name)) return run(null);
        held.add(name);
        try {
            return await run({ name });
        } finally {
            held.delete(name);
        }
    },
};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: (k: string) => stored.get(k) ?? null,
        setItem: (k: string, v: string) => void stored.set(k, v),
    },
});

const main = async () => {
    const { holdTransfer, settleLostTransfers } = await import(
        '../src/renderer/features/sync/store/open-transfers'
    );
    const reported: string[] = [];
    const report = async (id: string) => void reported.push(id);

    const end = holdTransfer('running', 'me');
    holdTransfer('cut-off', 'me');
    holdTransfer('not-mine', 'someone else');
    await settleLostTransfers('me', report);
    assert.deepEqual(reported, [], 'both are still held');

    // The app was quit: its locks are gone, its notes aren't.
    held.delete('subbox-upload-cut-off');
    held.delete('subbox-upload-not-mine');
    await settleLostTransfers('me', async () => {
        throw new Error('offline');
    });
    await settleLostTransfers('me', report);
    await settleLostTransfers('me', report);
    assert.deepEqual(reported, ['cut-off'], 'tried again after a failure, then once');

    end();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await settleLostTransfers('me', report);
    assert.deepEqual(reported, ['cut-off'], 'one that ended is not reported');
    assert.deepEqual(Object.keys(JSON.parse(stored.values().next().value!)), ['not-mine']);

    console.log('check:open-transfers ok');
};

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
