import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { mintWatchId } from '../src/main/features/core/sync/serato-identity';
import {
    canOpenTags,
    getOrCreateSubboxId,
    readSubboxId,
    writeSubboxId,
} from '../src/main/features/core/sync/subbox-id-tags';

// Regression check for #341: the watch folder writes an id into the user's own files, and in some
// the sound or the tags didn't survive it. Each file here must sound the same after the write.
//
// Usage: pnpm run check:own-files   (needs ffmpeg)

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'own-files-check-'));
const ID = '11111111-2222-4333-8444-555555555555';
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const make = (name: string, ...args: string[]): string => {
    const file = path.join(dir, name);
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', ...args, file);
    return file;
};
const sound = (file: string): string =>
    ffmpeg('-i', file, '-map', '0:a:0', '-f', 'md5', '-').toString().trim();

/** The chunks of an AIFF, by the rules of the format. */
const chunksOf = (file: string): [string, Buffer][] => {
    const b = fs.readFileSync(file);
    assert.equal(b.readUInt32BE(4), b.length - 8, `${path.basename(file)}: the length it states`);
    const chunks: [string, Buffer][] = [];
    for (let at = 12; at + 8 <= b.length; ) {
        const size = b.readUInt32BE(at + 4);
        chunks.push([b.toString('latin1', at, at + 4), b.subarray(at + 8, at + 8 + size)]);
        at += 8 + size + (size % 2);
    }
    return chunks;
};
const writeAiff = (name: string, chunks: [string, Buffer][]): string => {
    const body = chunks.map(([id, data]) => {
        const head = Buffer.alloc(8);
        head.write(id, 'latin1');
        head.writeUInt32BE(data.length, 4);
        return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
    });
    const all = Buffer.concat([Buffer.from('FORM\0\0\0\0AIFF', 'latin1'), ...body]);
    all.writeUInt32BE(all.length - 8, 4);
    const file = path.join(dir, name);
    fs.writeFileSync(file, all);
    return file;
};

const quiet = console.error;
console.error = () => {};
try {
    // ── Audio under another format's extension ──────────────────────────────
    const aac = ['-c:a', 'aac'];
    const swapped = [
        make('mp4-as.mp3', ...aac, '-movflags', '+faststart', '-f', 'mp4'),
        make('dash-as.mp3', ...aac, '-movflags', '+dash', '-f', 'mp4'),
        make('wav-as.mp3', '-f', 'wav'),
        make('aiff-as.mp3', '-f', 'aiff'),
        make('flac-as.mp3', '-c:a', 'flac', '-f', 'flac'),
        make('mp3-as.wav', '-c:a', 'libmp3lame', '-f', 'mp3'),
        make('mp3-as.m4a', '-c:a', 'libmp3lame', '-f', 'mp3'),
        make('plain.wav'),
        make('plain.m4a', ...aac),
        make('plain.mp3', '-c:a', 'libmp3lame', '-write_id3v1', '1'),
    ];
    for (const file of swapped) {
        const [name, before, start] = [
            path.basename(file),
            sound(file),
            fs.readFileSync(file).toString('latin1', 0, 4),
        ];
        writeSubboxId(file, ID);
        assert.equal(readSubboxId(file), ID, `${name}: the id is in it`);
        assert.equal(sound(file), before, `${name}: sounds the same`);
        const now = fs.readFileSync(file).toString('latin1', 0, 4);
        if (!start.startsWith('ID3') && !name.startsWith('mp3')) assert.equal(now, start, name);
    }

    // ── What pymix couldn't import is left alone, and so is noise ───────────
    const noise = path.join(dir, 'noise.mp3');
    // Here and there something that looks like a frame header, with no frame after it.
    const bytes512 = Buffer.from('fffb9000'.padEnd(1024, '1'), 'hex');
    fs.writeFileSync(
        noise,
        Buffer.concat([Buffer.alloc(2048, 0x11), ...Array.from({ length: 80 }, () => bytes512)]),
    );
    for (const file of [make('opus-as.mp3', '-c:a', 'libopus', '-f', 'opus'), noise]) {
        const before = fs.readFileSync(file);
        assert.equal(getOrCreateSubboxId(file), null, `${path.basename(file)}: gets no id`);
        assert.ok(before.equals(fs.readFileSync(file)), `${path.basename(file)}: untouched`);
    }

    // An MP4 that points at its audio by position can't take a longer tag. It still goes up.
    const fragments = make('f.m4a', ...aac, '-movflags', '+frag_keyframe+empty_moov');
    const whole = fs.readFileSync(fragments);
    assert.equal(
        getOrCreateSubboxId(fragments, () => ID),
        ID,
        'f.m4a: goes up under the id',
    );
    assert.ok(whole.equals(fs.readFileSync(fragments)), 'f.m4a: untouched');

    // One wrapped before #341: its id can still be read.
    const wrapped = path.join(dir, 'wrapped.mp3');
    const tag = make('tag.mp3', '-c:a', 'libmp3lame');
    writeSubboxId(tag, ID);
    const t = fs.readFileSync(tag);
    const tagSize = 10 + t.subarray(6, 10).reduce((sum, b) => sum * 128 + b, 0);
    fs.writeFileSync(wrapped, Buffer.concat([t.subarray(0, tagSize), whole]));
    assert.ok(canOpenTags(wrapped));
    assert.equal(readSubboxId(wrapped), ID, 'wrapped.mp3: its id');

    // ── A WAV's artist, which only its INFO tag has ─────────────────────────
    const info = make('info.wav', '-metadata', 'title=Low Tide', '-metadata', 'artist=Ada Kern');
    writeSubboxId(info, ID);
    const text = fs.readFileSync(info).toString('latin1');
    assert.ok(text.includes('TPE1') && !text.includes('TPE2'), 'info.wav: the artist');
    assert.ok(!text.includes('IDVX'), 'info.wav: no film tags');

    // ── AIFFs with their chunks in every order ──────────────────────────────
    const parts = chunksOf(make('parts.aiff', '-metadata', 'title=Low Tide', '-write_id3v2', '1'));
    const part = (id: string) => parts.find(([name]) => name === id)!;
    const [comm, ssnd, id3] = [part('COMM'), part('SSND'), part('ID3 ')];
    const evenId3: [string, Buffer] = ['ID3 ', id3[1].subarray(0, id3[1].length)];
    const name: [string, Buffer] = ['NAME', Buffer.from('odd')];
    const appl: [string, Buffer] = ['APPL', Buffer.from('stocABCDEF')];
    const orders = {
        'after.aiff': [comm, ssnd, evenId3, appl],
        'before.aiff': [comm, evenId3, ssnd],
        'first.aiff': [evenId3, comm, ssnd],
        'last.aiff': [comm, ssnd, evenId3],
        'none.aiff': [comm, ssnd, name],
        'odd-first.aiff': [name, comm, ssnd, evenId3],
        'odd.aiff': [comm, ssnd, name, evenId3],
    };
    for (const [file, chunks] of Object.entries(orders)) {
        const made = writeAiff(file, chunks);
        // Twice: the second write replaces the first one's tag.
        for (const id of [ID, ID.replace('1', '9')]) {
            writeSubboxId(made, id);
            assert.equal(readSubboxId(made), id, `${file}: the id is in it`);
            const now = chunksOf(made);
            const others = (all: [string, Buffer][]) => all.filter(([chunk]) => chunk !== 'ID3 ');
            assert.deepEqual(others(now), others(chunks), `${file}: every other chunk`);
            const tags = now.filter(([chunk]) => chunk === 'ID3 ');
            assert.equal(tags.length, 1, `${file}: one tag`);
            if (file !== 'none.aiff') {
                assert.ok(tags[0][1].includes('Low Tide'), `${file}: its title`);
            }
        }
    }
    // Logic leaves out the zero byte after an odd chunk.
    const unpadded = writeAiff('unpadded.aiff', [comm, ssnd, name]);
    fs.truncateSync(unpadded, fs.statSync(unpadded).size - 1);
    writeSubboxId(unpadded, ID);
    assert.equal(readSubboxId(unpadded), ID, 'unpadded.aiff: the id is in it');
    assert.equal(chunksOf(unpadded).length, 4, 'unpadded.aiff: the tag is a chunk of its own');
    const logic = writeAiff('logic.aiff', [comm, ssnd, name, appl]);
    const at = fs.readFileSync(logic).indexOf('odd\0APPL');
    const bytes = fs.readFileSync(logic);
    fs.writeFileSync(logic, Buffer.concat([bytes.subarray(0, at + 3), bytes.subarray(at + 4)]));
    const before = sound(logic);
    writeSubboxId(logic, ID);
    assert.equal(readSubboxId(logic), ID, 'logic.aiff: the id is in it');
    assert.equal(sound(logic), before, 'logic.aiff: sounds the same');

    // ── A file that can't be written to keeps one id, until it is another file ──
    const locked = make('locked.mp3', '-c:a', 'libmp3lame');
    fs.chmodSync(locked, 0o444);
    const mint = () => mintWatchId('ada', locked);
    const first = getOrCreateSubboxId(locked, mint);
    assert.ok(first);
    assert.equal(getOrCreateSubboxId(locked, mint), first, 'locked.mp3: the same id every pass');
    fs.chmodSync(locked, 0o644);
    fs.appendFileSync(locked, 'x');
    assert.notEqual(mint(), first, 'a new file under the name gets a new id');

    console.log('✓ Writing an id into a file leaves its sound, tags and chunks as they were');
    console.log('✓ A file that can’t hold one is left alone, and has the same id every pass');
} finally {
    console.error = quiet;
    fs.rmSync(dir, { force: true, recursive: true });
}
