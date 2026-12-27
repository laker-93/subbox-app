// Entries in one remove request. They go in the address, which Cloudflare cuts off at 16 KB.
const REMOVE_ENTRIES = 500;

/**
 * Subbox-only: a playlist's entry ids are places in it, and removing some renumbers all those
 * after them. So the batches go from the end of the playlist to its start.
 */
export const removalBatches = (entryIds: string[], size = REMOVE_ENTRIES): string[][] => {
    const fromTheEnd = [...entryIds].sort((a, b) => Number(b) - Number(a));
    const batches: string[][] = [];

    for (let i = 0; i < fromTheEnd.length; i += size) {
        batches.push(fromTheEnd.slice(i, i + size));
    }

    return batches;
};
