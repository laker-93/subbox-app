import fs from 'fs';
import path from 'path';

type Check = (read: Read, size: number) => boolean;

type Read = (start: number, length: number) => Buffer;
/**
 * Whether an audio file stops before its end: a download that stalled or was cancelled.
 *
 * The watch folder uploaded such a file as soon as it had been quiet for one poll. The user got
 * a track that breaks off, and the finished download beside it as a second one (#112). Writing
 * the SUBBOX_ID into it also moved the bytes a resumed download was about to continue from.
 *
 * Only what the file says about itself counts, and anything unclear is taken as whole: a wrong
 * "yes" keeps a good track out of the library, a wrong "no" is what happened before.
 */
export function isCutShort(filePath: string): boolean {
    const check = CHECKS[path.extname(filePath).toLowerCase()];
    if (!check) return false;
    let fd: number;
    try {
        fd = fs.openSync(filePath, 'r');
    } catch {
        return false;
    }
    try {
        const size = fs.fstatSync(fd).size;
        const read = (start: number, length: number): Buffer => {
            const from = Math.max(0, start);
            const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - from)));
            return buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, from));
        };
        return check(read, size);
    } catch {
        return false;
    } finally {
        fs.closeSync(fd);
    }
}

/** Some complete files are a few bytes short of what their header says. */
const SLACK = 4096;
/** Tracks that are whole can be up to 1% short of it: 25 of 5,273 MP3s in a real collection. */
const WHOLE = 0.98;

// ── MP3 ──────────────────────────────────────────────────────────────────────

const MP3_KBPS = {
    // MPEG 1, then MPEG 2 and 2.5; layer 3 only, which is what an .mp3 is
    1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_HZ = [44100, 48000, 32000];

/** Where the audio starts: after the ID3v2 tag, or tags. */
function afterId3v2(read: Read): number {
    let at = 0;
    for (;;) {
        const head = read(at, 10);
        if (head.length < 10 || head.toString('latin1', 0, 3) !== 'ID3') return at;
        const size =
            ((head[6] & 0x7f) << 21) |
            ((head[7] & 0x7f) << 14) |
            ((head[8] & 0x7f) << 7) |
            (head[9] & 0x7f);
        at += 10 + size + (head[5] & 0x10 ? 10 : 0);
    }
}

/** The length of the layer 3 frame starting at `at`, or 0 if none does. */
function mp3FrameLength(b: Buffer, at: number): number {
    if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return 0;
    const version = (b[at + 1] >> 3) & 3; // 0 is 2.5, 2 is 2, 3 is 1
    const rate = (b[at + 2] >> 2) & 3;
    if (version === 1 || ((b[at + 1] >> 1) & 3) !== 1 || rate === 3) return 0;
    const kbps = MP3_KBPS[version === 3 ? 1 : 2][b[at + 2] >> 4];
    if (!kbps) return 0;
    const hz = MP3_HZ[rate] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    return Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / hz) + ((b[at + 2] >> 1) & 1);
}

const mp3: Check = (read, size) => {
    const start = afterId3v2(read);
    // The tag, with its cover, is the first thing to arrive.
    if (start >= size) return start > 0;

    // Bytes of audio the encoder says it wrote.
    const head = read(start, 4096);
    const xing = [head.indexOf('Xing', 0, 'latin1'), head.indexOf('Info', 0, 'latin1')]
        .filter((i) => i > 0 && i < 200)
        .sort((a, b) => a - b)[0];
    if (xing === undefined || xing + 16 > head.length) return false;
    const flags = head.readUInt32BE(xing + 4);
    if (!(flags & 2)) return false;
    const audioBytes = head.readUInt32BE(xing + (flags & 1 ? 12 : 8));
    if (size - start >= audioBytes * WHOLE) return false;

    // An editor that trims an MP3 can leave the old count in it, but it cuts between frames.
    // A download stops in the middle of one.
    return endsInsideMp3Frame(read, size);
};

export function endsInsideMp3Frame(read: Read, size: number): boolean {
    const tail = read(size - 16384, 16384);
    for (let first = 0; first < Math.min(tail.length, 4096); first++) {
        let at = first;
        let frames = 0;
        for (let n = mp3FrameLength(tail, at); n > 0; n = mp3FrameLength(tail, at)) {
            at += n;
            frames++;
            if (at >= tail.length) break;
        }
        if (frames < 4) continue;
        // Past the end: the last frame isn't all there. Fewer than four bytes left: its header isn't.
        return at > tail.length || (at < tail.length && tail.length - at < 4 && tail[at] === 0xff);
    }
    return false;
}

// ── WAV and AIFF ─────────────────────────────────────────────────────────────

/** RIFF or FORM: chunks of a four-letter name, a length and that many bytes. */
const chunked =
    (container: string, audioChunk: string, littleEndian: boolean): Check =>
    (read, size) => {
        if (read(0, 4).toString('latin1') !== container) return false;
        let at = 12;
        while (at + 8 <= size) {
            const head = read(at, 8);
            const length = littleEndian ? head.readUInt32LE(4) : head.readUInt32BE(4);
            if (head.toString('latin1', 0, 4) === audioChunk) {
                // A recorder that never went back to fill the length in leaves a huge one.
                return length < 0x7fff0000 && at + 8 + length > size + SLACK;
            }
            at += 8 + length + (length % 2);
        }
        // Cut inside a chunk before the audio.
        return at > size + SLACK;
    };

// ── M4A ──────────────────────────────────────────────────────────────────────

const mp4: Check = (read, size) => {
    if (read(4, 4).toString('latin1') !== 'ftyp') return false;
    let at = 0;
    while (at + 8 <= size) {
        const head = read(at, 16);
        let length = head.readUInt32BE(0);
        if (length === 0) return false; // runs to the end of the file, wherever that is
        if (length === 1 && head.length === 16) length = Number(head.readBigUInt64BE(8));
        if (length < 8) return false;
        // The parts that matter. Anything else past the end is junk after a whole file.
        const type = head.toString('latin1', 4, 8);
        if (at + length > size) return type === 'mdat' || type === 'moov';
        at += length;
    }
    return false;
};

// ── FLAC ─────────────────────────────────────────────────────────────────────

const flac: Check = (read, size) => {
    let at = read(0, 3).toString('latin1') === 'ID3' ? afterId3v2(read) : 0;
    if (read(at, 4).toString('latin1') !== 'fLaC') return false;
    at += 4;
    const info = read(at + 4, 34);
    if (info.length < 34) return true;
    const blockSize = info.readUInt16BE(2);
    const maxFrame = info.readUIntBE(7, 3);
    const totalSamples = (info[13] & 0x0f) * 2 ** 32 + info.readUInt32BE(14);
    for (let last = false; !last; ) {
        const head = read(at, 4);
        if (head.length < 4) return true;
        last = (head[0] & 0x80) !== 0;
        at += 4 + head.readUIntBE(1, 3);
    }
    if (at >= size) return totalSamples > 0;
    if (totalSamples === 0) return false;

    // The last frame says which one it is.
    const tail = read(Math.max(at, size - Math.max(65536, maxFrame * 2)), size);
    for (let i = tail.length - 6; i >= 0; i--) {
        const end = flacFrameEnd(tail, i, blockSize);
        if (end !== null) return end < totalSamples * WHOLE;
    }
    return false;
};

/** The sample the frame starting at `at` ends before, or null if no frame starts there. */
function flacFrameEnd(b: Buffer, at: number, streamBlockSize: number): null | number {
    if (b[at] !== 0xff || (b[at + 1] & 0xfe) !== 0xf8) return null;
    const sizeCode = b[at + 2] >> 4;
    const rateCode = b[at + 2] & 0x0f;
    if (sizeCode === 0 || rateCode === 15 || b[at + 3] & 1) return null;
    // The number is coded as UTF-8 codes a character, up to seven bytes.
    let p = at + 4;
    const lead = b[p++];
    let more = 0;
    while (more < 7 && lead & (0x80 >> more)) more++;
    if (more === 1 || more > 7) return null;
    let number = more === 0 ? lead : lead & (0x7f >> more);
    for (let k = 1; k < more; k++) {
        if ((b[p] & 0xc0) !== 0x80) return null;
        number = number * 64 + (b[p++] & 0x3f);
    }
    let samples = streamBlockSize;
    if (sizeCode === 6) samples = b[p++] + 1;
    else if (sizeCode === 7) {
        samples = ((b[p] << 8) | b[p + 1]) + 1;
        p += 2;
    }
    if (rateCode === 12) p += 1;
    else if (rateCode === 13 || rateCode === 14) p += 2;
    if (p >= b.length) return null;
    let crc = 0;
    for (let i = at; i < p; i++) {
        crc ^= b[i];
        for (let bit = 0; bit < 8; bit++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : crc << 1;
    }
    if (crc !== b[p]) return null;
    // With a fixed block size it counts frames, otherwise samples.
    return (b[at + 1] & 1 ? number : number * streamBlockSize) + samples;
}

// ── Ogg and Opus ─────────────────────────────────────────────────────────────

const ogg: Check = (read, size) => {
    if (read(0, 4).toString('latin1') !== 'OggS') return false;
    // A page is at most 65,307 bytes.
    const tail = read(size - 65536, 65536);
    const at = tail.lastIndexOf('OggS', undefined, 'latin1');
    if (at < 0) return false;
    if (at + 27 > tail.length) return true;
    const segments = tail[at + 26];
    if (at + 27 + segments > tail.length) return true;
    let end = at + 27 + segments;
    for (let i = 0; i < segments; i++) end += tail[at + 27 + i];
    return end > tail.length;
};

const CHECKS: Record<string, Check> = {
    '.aif': chunked('FORM', 'SSND', false),
    '.aiff': chunked('FORM', 'SSND', false),
    '.flac': flac,
    '.m4a': mp4,
    '.mp3': mp3,
    '.ogg': ogg,
    '.opus': ogg,
    '.wav': chunked('RIFF', 'data', true),
};
