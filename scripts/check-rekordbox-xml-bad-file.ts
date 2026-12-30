import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { extractPlaylists } from '../src/main/features/core/sync/rekordbox-xml';

// A file that isn't a whole Rekordbox collection XML must fail with one of the errors the
// upload screen has words for (sync-rekordbox.tsx). An empty file, what a failed export or one
// still in the cloud leaves, came through as "Context node not found when determining document
// root".
//
// Usage: pnpm run check:rekordbox-xml-bad-file

const WHOLE = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
    <COLLECTION Entries="1">
        <TRACK TrackID="1" Name="A" TotalTime="200" Location="file://localhost/Music/A.mp3" />
    </COLLECTION>
    <PLAYLISTS>
        <NODE Type="0" Name="ROOT" Count="1">
            <NODE Type="1" Name="Set" KeyType="0" Entries="1"><TRACK Key="1" /></NODE>
        </NODE>
    </PLAYLISTS>
</DJ_PLAYLISTS>
`;

const BAD: Record<string, Buffer | string> = {
    'an empty file': '',
    'an iTunes library': '<?xml version="1.0"?><plist version="1.0"><dict/></plist>',
    'a text file': 'not xml at all',
    'cut off half way': WHOLE.slice(0, WHOLE.length / 2),
    'cut off near the end': WHOLE.slice(0, -10),
    'nothing but zero bytes': Buffer.alloc(3000),
    'only spaces': ' \n ',
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-xml-bad-check-'));
const file = path.join(dir, 'fixture.xml');
// The parser reports every fault it meets on stderr; here they are the point.
const { error, warn } = console;
console.error = () => {};
console.warn = () => {};

try {
    fs.writeFileSync(file, WHOLE);
    assert.equal(extractPlaylists(file).playlists[0].trackCount, 1);

    for (const [name, content] of Object.entries(BAD)) {
        fs.writeFileSync(file, content);
        assert.throws(
            () => extractPlaylists(file),
            /Invalid root node|Invalid track(Reference)?/,
            name,
        );
    }
    console.log(`ok: ${Object.keys(BAD).length} bad files refused in words the screen has`);
} finally {
    console.error = error;
    console.warn = warn;
    fs.rmSync(dir, { force: true, recursive: true });
}
