import assert from 'node:assert/strict';

import {
    RANGE_BLOCK_SIZE as BLOCK,
    missingBlocks,
} from '../src/renderer/components/item-list/helpers/missing-blocks';

// Which rows Select all and a shift-click have to fetch (subbox-app#415). A list loads as it is
// scrolled, and both used to select only the rows that had been on screen.
//
// Usage: pnpm run check:list-range

const covered = (loaded: (i: number) => boolean, start: number, stop: number) => {
    const blocks = missingBlocks(loaded, start, stop);
    for (let i = start; i <= stop; i++) {
        assert.ok(loaded(i) || blocks.some((b) => i >= b && i < b + BLOCK), `row ${i} is missed`);
    }
    return blocks;
};

// Select all with only the first page loaded.
assert.equal(covered((i) => i < 100, 0, 7999).length, Math.ceil(7900 / BLOCK));
// A shift-click across a stretch that was scrolled past: loaded at both ends, not between.
assert.deepEqual(
    covered((i) => i < 100 || (i >= 1600 && i < 1700), 2, 1608),
    [100, 100 + BLOCK, 100 + 2 * BLOCK],
);
// Nothing missing, nothing fetched.
assert.deepEqual(
    covered(() => true, 0, 99),
    [],
);
// The last row alone.
assert.deepEqual(
    covered((i) => i !== 41, 0, 41),
    [41],
);

console.log('list range: ok');
