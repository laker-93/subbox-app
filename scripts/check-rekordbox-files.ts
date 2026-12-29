import assert from 'node:assert/strict';

import {
    matchedElsewhere,
    rekordboxFileKey,
    tracksToSend,
} from '../src/main/features/core/sync/rekordbox-files';
import { ParsedTrack } from '../src/main/features/core/sync/rekordbox-xml';

// Which entries of a Rekordbox collection are one file, and which of them still have to be
// uploaded (laker-93/subbox-app#297). Usage: pnpm run check:rekordbox-files

const track = (location: string, size: string, more: Partial<ParsedTrack> = {}): ParsedTrack => ({
    album: null,
    artist: 'Burial',
    cleanName: '[untitled]',
    fileExtension: '.mp3',
    location,
    name: '[untitled]',
    size,
    totalTime: '300',
    ...more,
});
const same = (a: ParsedTrack, b: ParsedTrack) => rekordboxFileKey(a) === rekordboxFileKey(b);

const first = track('/m/a.mp3', '9000');
assert(!same(first, track('/m/b.mp3', '9001')), 'two files with one name are two tracks');
assert(!same(first, track('/m/b.mp3', '9000', { totalTime: '301' })), 'length counts too');
assert(same(first, track('/usb/a-1.mp3', '9000')), 'a second copy of a file is one upload');
assert(same(first, track('/m/a.mp3', '9000')), 'one file in two playlists is one upload');
assert(!same(first, track('/m/b.mp3', '9000', { artist: 'Kode9' })), 'the name has to agree');
assert(!same(track('/m/a.mp3', ''), track('/m/b.mp3', '')), 'with no size, go by the path');
assert(!same(track('/m/a.mp3', '0'), track('/m/b.mp3', '0')), 'nor with a size of 0');

const sizes: Record<string, number> = { '/m/a-1.mp3': 9000, '/m/a.mp3': 9000, '/m/b.mp3': 9001 };
const send = (location: string, answer: Parameters<typeof tracksToSend>[1][number]) =>
    tracksToSend([track(location, '')], [answer], (p) => sizes[p] ?? null)[0];

assert.equal(send('/m/b.mp3', { matched: false }), true, 'not in the library');
assert.equal(send('/m/b.mp3', { matched: true }), false, 'an older pymix: its word stands');
assert.equal(
    send('/m/b.mp3', { matched: true, uploadedFrom: '/m/a.mp3' }),
    true,
    'the library has the other file of this name',
);
assert.equal(
    send('/m/a-1.mp3', { matched: true, uploadedFrom: '/m/a.mp3' }),
    false,
    'a copy of the file the library has',
);
assert.equal(
    send('/m/b.mp3', { matched: true, uploadedFrom: '/old/b.mp3' }),
    false,
    'the user moved their music: go by the name',
);
assert.equal(send('/m/a.mp3', { matched: true, uploadedFrom: '/m/a.mp3' }), false);

// What the import is told: the tracks taken for ones uploaded from another path.
const paths = ['/new/a.mp3', '/m/b.mp3', '/new/c.mp3', '/new/d.mp3', '/gone/e.mp3', '/new/f.mp3'];
assert.deepEqual(
    matchedElsewhere(
        paths.map((p) => track(p, '')),
        [
            { matched: true, subboxId: 'sid-a', uploadedFrom: '/old/a.mp3' },
            { matched: true, subboxId: 'sid-b', uploadedFrom: '/m/b.mp3' }, // found by its path
            { matched: true, subboxId: 'sid-c', uploadedFrom: '/old/c.mp3' }, // sent after all
            { matched: false },
            { matched: true, subboxId: 'sid-e', uploadedFrom: '/old/e.mp3' }, // not on this computer
            { matched: true }, // an older pymix
        ],
        [false, false, true, true, false, false],
        (p) => !p.startsWith('/gone/'),
    ),
    { '/new/a.mp3': 'sid-a' },
);

const moved = (location: string, uploadedFrom: string) =>
    send(location, { matched: true, uploadedFrom });
assert.equal(moved('C:\\new\\b.aif', 'D:\\old\\b.wav'), true, 'an AIFF is not the WAV of its name');
assert.equal(moved('/new/b.aiff', '/old/b.AIF'), false, 'aif and aiff are one format');
assert.equal(moved('/new/b.MP3', '/old/b.mp3'), false, "an extension's case doesn't count");

console.log('rekordbox files: all checks passed');
