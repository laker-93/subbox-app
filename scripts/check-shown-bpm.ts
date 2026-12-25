import assert from 'node:assert/strict';

import { shownBpm } from '../src/renderer/features/dj/utils/shown-bpm';
import { pymixType } from '../src/shared/api/pymix/pymix-types';

// Check for subbox-app#403: a BPM cell shows the file's tag, else the beat grid's tempo,
// and an answer from a pymix that doesn't send `bpm` still parses.
//
// Usage: pnpm run check:shown-bpm

assert.equal(shownBpm(128, 134.95), 128, 'the tag wins');
assert.equal(shownBpm(null, 134.95), 135, 'no tag: the grid, whole like a tag');
assert.equal(shownBpm(0, 90), 90, 'a tag of 0 is no tag');
assert.equal(shownBpm(undefined, 90), 90);
assert.equal(shownBpm(null, null), null, 'neither');
assert.equal(shownBpm(null), null, 'an old pymix');
assert.equal(shownBpm(0, 0), null);

const row = {
    cue_count: 0,
    cue_pads: [],
    grid_state: 'app',
    loop_count: 0,
    loop_pads: [],
    memory_count: 0,
};
const parse = (extra: object) =>
    pymixType._response.djSummary.parse({ tags_read: true, tracks: { t: { ...row, ...extra } } })
        .tracks.t.bpm;
assert.equal(parse({ bpm: 134.95 }), 134.95);
assert.equal(parse({ bpm: null }), null);
assert.equal(parse({}), undefined, 'an old pymix');

console.log('shown-bpm: ok');
