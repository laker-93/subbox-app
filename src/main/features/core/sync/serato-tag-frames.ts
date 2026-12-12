import * as fs from 'fs';

// ── Serato's GEOB frames, read without decoding the rest of the tag ─────────
//
// tserato reads a cue or a grid by loading the whole file and handing it to
// mp3tag.js, which decodes every frame in the ID3v2 tag. Cover art is decoded
// into a plain array of numbers, about 1.3 ms per KB, so a track with a 1 MB
// cover took over a second, and the import reads cues and grid separately: a
// 109-track Serato upload sat on "Getting ready…" for 147 s (subbox-workspace#119
// F3), the slowest file (34 MB of art) for over two minutes on its own.
//
// Here only the ID3v2 tag's bytes are read, every frame but GEOB is skipped by its
// size, and both Serato frames come out of the one read. Anything unusual (ID3v2.2,
// unsynchronisation, an extended header, a compressed or encrypted GEOB, a size that
// runs off the tag, an encoding we don't decode) gives up and returns null, and the
// caller reads the file the old way. scripts/check-serato-tag-frames.ts pins that
// both ways give the same answer.
//
// Kept free of electron imports, for that script.

export interface SeratoTagFrames {
    /** The `Serato BeatGrid` GEOB object, if the tag has one. */
    beatgrid: Buffer | null;
    /** The `Serato Markers2` GEOB object (cues and loops), if the tag has one. */
    markers2: Buffer | null;
}

const BEATGRID = 'Serato BeatGrid';
const MARKERS2 = 'Serato Markers2';

const syncsafe = (b: Buffer, at: number): null | number => {
    let n = 0;
    for (let i = at; i < at + 4; i += 1) {
        if (b[i] & 0x80) return null;
        n = (n << 7) | b[i];
    }
    return n;
};

/** Index of the terminator for `encoding` at or after `from`, or -1. */
const terminator = (b: Buffer, from: number, encoding: number): number => {
    if (encoding === 0 || encoding === 3) return b.indexOf(0, from);
    for (let i = from; i + 1 < b.length; i += 2) {
        if (b[i] === 0 && b[i + 1] === 0) return i;
    }
    return -1;
};

const decodeText = (b: Buffer, encoding: number): string => {
    if (encoding === 0) return b.toString('latin1');
    if (encoding === 3) return b.toString('utf8');
    // UTF-16: with a BOM (1) or big-endian without one (2).
    let body = b;
    let bigEndian = encoding === 2;
    if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
        body = body.subarray(2);
        bigEndian = false;
    } else if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
        body = body.subarray(2);
        bigEndian = true;
    }
    if (!bigEndian) return body.toString('utf16le');
    const swapped = Buffer.from(body);
    swapped.swap16();
    return swapped.toString('utf16le');
};

/** A GEOB frame's description and object, or null if it can't be split. */
const splitGeob = (body: Buffer): null | { description: string; object: Buffer } => {
    if (body.length < 1) return null;
    const encoding = body[0];
    if (encoding > 3) return null;
    // MIME type: always latin1, single null.
    const mimeEnd = body.indexOf(0, 1);
    if (mimeEnd < 0) return null;
    const step = encoding === 0 || encoding === 3 ? 1 : 2;
    const fileEnd = terminator(body, mimeEnd + 1, encoding);
    if (fileEnd < 0) return null;
    const descStart = fileEnd + step;
    const descEnd = terminator(body, descStart, encoding);
    if (descEnd < 0) return null;
    return {
        description: decodeText(body.subarray(descStart, descEnd), encoding),
        object: body.subarray(descEnd + step),
    };
};

/**
 * The Serato frames in the ID3v2 tag at the start of `filePath`, reading only the
 * tag. Null when this reader can't vouch for the answer, and the file should be read
 * with tserato instead. A file that has no ID3v2 tag at all is also null: tserato
 * decides what such a file is, and it is never the slow case.
 */
export function readSeratoTagFrames(filePath: string): null | SeratoTagFrames {
    const fd = fs.openSync(filePath, 'r');
    try {
        const header = Buffer.alloc(10);
        if (fs.readSync(fd, header, 0, 10, 0) < 10) return null;
        if (header.toString('latin1', 0, 3) !== 'ID3') return null;
        const major = header[3];
        const flags = header[5];
        // v2.2 has 3-byte frame ids; unsynchronisation and an extended header change
        // how the bytes are laid out. All rare: leave them to tserato.
        if (major !== 3 && major !== 4) return null;
        if (flags & 0x80 || flags & 0x40) return null;
        const size = syncsafe(header, 6);
        if (size === null) return null;

        const tag = Buffer.alloc(size);
        if (fs.readSync(fd, tag, 0, size, 10) < size) return null;

        const found: SeratoTagFrames = { beatgrid: null, markers2: null };
        let at = 0;
        while (at + 10 <= tag.length) {
            // Padding: the frames are over.
            if (tag[at] === 0) break;
            const id = tag.toString('latin1', at, at + 4);
            if (!/^[A-Z0-9]{4}$/.test(id)) return null;
            const frameSize = major === 4 ? syncsafe(tag, at + 4) : tag.readUInt32BE(at + 4);
            if (frameSize === null || at + 10 + frameSize > tag.length) return null;
            const formatFlags = tag[at + 9];
            if (id === 'GEOB') {
                // v2.3: compression 0x80, encryption 0x40, grouping 0x20. v2.4: grouping
                // 0x40, compression 0x08, encryption 0x04, unsync 0x02, length 0x01.
                if (formatFlags !== 0) return null;
                const geob = splitGeob(tag.subarray(at + 10, at + 10 + frameSize));
                if (!geob) return null;
                // tserato takes the first frame with the description: so does this.
                if (geob.description === MARKERS2 && !found.markers2) {
                    found.markers2 = Buffer.from(geob.object);
                } else if (geob.description === BEATGRID && !found.beatgrid) {
                    found.beatgrid = Buffer.from(geob.object);
                }
            }
            at += 10 + frameSize;
        }
        return found;
    } finally {
        fs.closeSync(fd);
    }
}
