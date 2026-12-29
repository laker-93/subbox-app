/**
 * A dropped file gets the same id every time, and no two files share one.
 *
 *   pnpm check:file-id
 */
import assert from 'node:assert';

import { fileId } from '../src/renderer/features/sync/utils/file-id';

const bytes = (size: number, seed: number) =>
    Uint8Array.from({ length: size }, (_, i) => (i * seed + (i >> 8)) & 0xff);
const file = (name: string, content: Uint8Array) => new File([content as any], name);

const main = async () => {
    const song = bytes(900_000, 7);
    const id = await fileId('ada', file('a.mp3', song));
    assert.match(id!, /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    assert.equal(await fileId('ada', file('a.mp3', song)), id, 'the same file again');

    const retagged = song.slice();
    retagged[40] ^= 1;
    const others = await Promise.all([
        fileId('bo', file('a.mp3', song)),
        fileId('ada', file('b.mp3', song)),
        fileId('ada', file('a.mp3', retagged)),
        fileId('ada', file('a.mp3', song.slice(0, -1))),
        fileId('ada', file('a.mp3', bytes(900_000, 11))),
        fileId('ada', file('a.mp3', bytes(10, 7))),
        fileId('ada', file('a.mp3', bytes(0, 7))),
    ]);
    assert.equal(new Set([id, ...others]).size, 8, 'every other file has its own');
    console.log('check:file-id ok');
};

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
