import assert from 'node:assert/strict';

import { removalBatches } from '../src/renderer/api/navidrome/playlist-entries';
import {
    entryKey,
    isInOrder,
    movesToOrder,
    reorderEntries,
} from '../src/renderer/features/playlists/utils/playlist-order';

// Reordering a playlist: which entries move, and that the moves sent to the server end in the
// order on screen. Saving said "updated successfully" and saved nothing.
//
// Usage: pnpm run check:playlist-order

// The same song at 1 and 4; 3 is in the trash, so the list never shows it.
const list = [
    { id: 'intro', playlistItemId: '1' },
    { id: 'a', playlistItemId: '2' },
    { id: 'intro', playlistItemId: '4' },
    { id: 'b', playlistItemId: '5' },
];
const keys = (entries: typeof list) => entries.map(entryKey).join(' ');

assert.equal(keys(reorderEntries(list, ['4'], '1', 'top')), '4 1 2 5', 'one of two copies moves');
assert.equal(keys(reorderEntries(list, ['1'], '5', 'bottom')), '2 4 5 1');
assert.equal(keys(reorderEntries(list, ['1', '4'], '5', 'top')), '2 1 4 5');
assert.equal(keys(reorderEntries(list, ['1', '2'], '2', 'top')), '1 2 4 5', 'dropped on itself');
assert.ok(isInOrder([1, 2, 4, 5]) && !isInOrder([4, 1, 2, 5]));

// What Navidrome does with each move: take the entry out, put it at that place.
const apply = (length: number, wanted: number[]) => {
    const now = Array.from({ length }, (_, i) => i + 1);
    const moves = movesToOrder(wanted);
    for (const { from, place, to } of moves) {
        const [entry] = now.splice(from - 1, 1);
        assert.equal(entry, place, 'the move names the entry it means');
        now.splice(to - 1, 0, entry);
    }
    assert.equal(new Set(now).size, length, 'nothing lost');
    assert.deepEqual(
        now.filter((place) => wanted.includes(place)),
        wanted,
    );
    return moves.length;
};
assert.equal(apply(5, [1, 2, 4, 5]), 0, 'nothing to do');
assert.equal(apply(5, [5, 1, 2, 4]), 1, 'last to the top is one move');
assert.equal(apply(5, [2, 4, 5, 1]), 1, 'first to the bottom is one move');
assert.equal(apply(6, [4, 1, 2, 5]), 1, 'round tracks in the trash, one at the very end');

let seed = 7;
const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
for (let run = 0; run < 300; run++) {
    const length = 1 + random(40);
    const wanted = Array.from({ length }, (_, i) => i + 1).filter(() => random(5) > 0);
    for (let i = wanted.length - 1; i > 0; i--) {
        const j = random(i + 1);
        [wanted[i], wanted[j]] = [wanted[j], wanted[i]];
    }
    apply(length, wanted);
}

// Removing: each batch renumbers what is left, so every batch must still name the right entries.
{
    const wanted = Array.from({ length: 2345 }, (_, i) => String(i + 1)).filter((_, i) => i % 7);
    let now = Array.from({ length: 2345 }, (_, i) => i + 1);
    for (const batch of removalBatches([...wanted].reverse())) {
        assert.ok(batch.length <= 500);
        const places = new Set(batch.map(Number));
        now = now.filter((_, i) => !places.has(i + 1));
    }
    assert.deepEqual(
        now,
        Array.from({ length: 2345 }, (_, i) => i + 1).filter((_, i) => i % 7 === 0),
    );
}

console.log('playlist order: ok');
