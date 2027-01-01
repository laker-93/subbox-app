import assert from 'node:assert/strict';

import {
    gridsChecked,
    gridSummary,
    hasUploadProblems,
    nothingAdded,
} from '../src/renderer/features/sync/utils/upload-outcome';
import { storageLimitText } from '../src/shared/utils/storage-limit';

// What a finished upload says about itself. Three tracks whose grids all failed used to read
// "Done, with problems", "3 of 3 checked" and "grids right" (subbox-app#407).
//
// Usage: pnpm run check:upload-outcome

const grids = (g: object) => ({ done: 3, state: 'done' as const, total: 3, ...g });
const job = (stages: object, problems = true) =>
    ({
        problems,
        stages: {
            beats: { done: 0, state: 'skipped', total: 0 },
            grids: grids({}),
            library: { done: 3, state: 'done', total: 3 },
            upload: { done: 3, state: 'done', total: 3 },
            ...stages,
        },
    }) as unknown as Parameters<typeof hasUploadProblems>[0];

assert.equal(gridSummary(grids({ unchanged: 3 })), 'grids right');
assert.equal(gridSummary(grids({ failed: 3 })), '3 couldn’t be checked');
assert.equal(gridSummary(grids({ failed: 1 })), '2 right · 1 couldn’t be checked');
assert.equal(
    gridSummary(grids({ added: 1, failed: 1, fixed: 1 })),
    '1 fixed · 1 new grid · 1 couldn’t be checked',
);
assert.equal(gridSummary(grids({ done: 2, not_checked: 1 })), '1 not checked');
// Three tracks with no beat to find have no grid at all, not a right one.
assert.equal(gridSummary(grids({ no_grid: 3 })), '3 without a grid (no steady beat found)');
assert.equal(
    gridSummary(grids({ added: 5, left: 1, no_grid: 1 })),
    '5 new grids · 1 without a grid (no steady beat found) · 1 left alone (one tempo doesn’t fit)',
);
assert.equal(gridsChecked(grids({ failed: 3 })), 0);
assert.equal(gridsChecked(grids({})), 3);

// pymix sets `problems` for failed grids too; the music is in all the same.
assert.equal(
    hasUploadProblems(job({ grids: grids({ error: '3 couldn’t be checked', failed: 3 }) })),
    false,
);
const short = { done: 2, error: '1 not added', state: 'done', total: 3 };
assert.equal(hasUploadProblems(job({ library: short })), true);
assert.equal(hasUploadProblems(job({ upload: { done: 0, state: 'failed', total: 3 } })), true);
assert.equal(hasUploadProblems(job({}, false)), false);

// Over quota, or every file gone: "Done, with problems" is no title for either.
const refused = { done: 0, state: 'failed', total: 6 };
const none = { done: 0, state: 'skipped', total: 0 };
assert.equal(nothingAdded(job({ library: none, upload: refused })), true);
assert.equal(nothingAdded(job({ library: refused })), true);
assert.equal(nothingAdded(job({ library: { ...refused, done: 6 } })), false);
assert.equal(nothingAdded(job({ library: short })), false);
assert.equal(nothingAdded({ ...job({ library: refused }), summary: { already: 6 } }), false);
// Playlists only, and it failed part way: some may be there.
assert.equal(nothingAdded(job({ library: refused, upload: none })), false);

// Too big for the library: said in the units the free account is sold in, with a way on.
const GB = 1024 ** 3;
assert.equal(
    storageLimitText({ fewer: 'playlists', maxBytes: 2 * GB, uploadBytes: 60 * GB, usedBytes: 0 }),
    'This upload is 60 GB, and your 2 GB library has room for 2 GB. Choose fewer playlists, or get more storage.',
);
assert.equal(
    storageLimitText({ fewer: 'files', maxBytes: GB, uploadBytes: 1000, usedBytes: GB }),
    'This upload is 1 MB, and your 1 GB library is full. Get more storage to add this.',
);
// Only just too big: the two sizes must not read the same.
assert.equal(
    storageLimitText({
        fewer: 'crates',
        maxBytes: 2 * GB,
        uploadBytes: 2.02 * GB,
        usedBytes: 0.01 * GB,
    }),
    'This upload is 2.1 GB, and your 2 GB library has room for 1.9 GB. Choose fewer crates, or get more storage.',
);

console.log('check-upload-outcome: ok');
