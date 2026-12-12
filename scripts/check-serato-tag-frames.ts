import MP3Tag from 'mp3tag.js';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
    readTrackCuesAndGrid,
    readTrackCuesWithTserato,
    readTrackGridWithTserato,
    writeTrackCues,
    writeTrackGrid,
} from '../src/main/features/core/sync/serato-crates';
import { readSeratoTagFrames } from '../src/main/features/core/sync/serato-tag-frames';

// The Serato import reads every crate track's cues and grid from its ID3v2 tag
// alone (serato-tag-frames.ts), instead of tserato's whole-file read, which decodes
// cover art byte by byte and took 147 s on a 109-track upload (subbox-workspace#119
// F3). The answer must not change: this checks the fast read against tserato's on
// synthesised files covering each layout it handles or hands back, and on every
// track of the analysed fixture library when it's on this machine.
//
// SERATO_TAG_FRAMES_DIRS (colon-separated) adds more libraries to compare, e.g. a
// real one; tserato's side of the comparison is slow on files with large covers.
//
// Usage: pnpm run check:serato-tag-frames

const ANALYSED_FIXTURES =
    process.env.SERATO_QA_LIBRARY ?? path.join(os.homedir(), 'Music', 'SubboxSeratoQA');

const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serato-tag-frames-')));

const quiet = <T>(fn: () => T): T => {
    // mp3tag.js and tserato log as they go.
    const { log, warn } = console;
    console.log = () => {};
    console.warn = () => {};
    try {
        return fn();
    } finally {
        console.log = log;
        console.warn = warn;
    }
};

const viaTserato = (file: string) =>
    quiet(() => ({
        beatgrid: readTrackGridWithTserato(file),
        cues: readTrackCuesWithTserato(file),
    }));

const viaFast = (file: string) => quiet(() => readTrackCuesAndGrid(file));

function audioUnder(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /\.(mp3|flac)$/i.test(e.name))
        .map((e) => path.join(e.parentPath ?? (e as any).path, e.name));
}

function checkLibrary(dir: string): void {
    const files = audioUnder(dir);
    if (files.length === 0) {
        console.log(`  ${dir}: skipped (no audio files)`);
        return;
    }
    let fastMs = 0;
    let slowMs = 0;
    let withCues = 0;
    let withGrid = 0;
    for (const file of files) {
        let t = performance.now();
        const fast = viaFast(file);
        fastMs += performance.now() - t;
        t = performance.now();
        const slow = viaTserato(file);
        slowMs += performance.now() - t;
        assert.deepEqual(fast, slow, `${file}: fast read differs from tserato`);
        if (fast.cues?.length) withCues += 1;
        if (fast.beatgrid?.length) withGrid += 1;
    }
    console.log(
        `  ${dir}: ${files.length} files (${withCues} with cues, ${withGrid} with a grid) ` +
            `same as tserato; ${fastMs.toFixed(0)} ms vs ${slowMs.toFixed(0)} ms — OK`,
    );
}

function checkSynthesised(): void {
    // A v2.3 tag with both frames, then with a 2 MB cover in front of them.
    const plain = cuedAndGridded('plain.mp3');
    const want = viaTserato(plain);
    assert.equal(want.cues!.length, 2, 'fixture should carry two cues');
    assert.equal(want.beatgrid!.length, 1, 'and one anchor');
    assert.ok(readSeratoTagFrames(plain), 'a plain v2.3 tag is read fast');
    assert.deepEqual(viaFast(plain), want);
    console.log('  v2.3, cues + grid: same as tserato — OK');

    const covered = cuedAndGridded('covered.mp3');
    retag(covered, 2_000_000);
    assert.ok(readSeratoTagFrames(covered), 'a big cover is skipped, not a reason to give up');
    let t = performance.now();
    const slow = viaTserato(covered);
    const slowMs = performance.now() - t;
    t = performance.now();
    const fast = viaFast(covered);
    const fastMs = performance.now() - t;
    assert.deepEqual(fast, slow);
    assert.deepEqual(fast, want, 'a retag must keep the frames');
    assert.ok(fastMs * 10 < slowMs, `fast read ${fastMs} ms should be far under ${slowMs} ms`);
    console.log(
        `  2 MB cover: same as tserato, ${fastMs.toFixed(1)} ms vs ${slowMs.toFixed(0)} ms — OK`,
    );

    // v2.4: frame sizes are syncsafe.
    const v4 = cuedAndGridded('v4.mp3');
    retag(v4, 300_000, { version: 4 });
    assert.equal(fs.readFileSync(v4)[3], 4, 'fixture should be v2.4');
    assert.ok(readSeratoTagFrames(v4), 'a v2.4 tag is read fast');
    assert.deepEqual(viaFast(v4), want);
    console.log('  v2.4 with a cover: same as tserato — OK');

    // Unsynchronised: handed back to tserato, same answer.
    const unsynch = cuedAndGridded('unsynch.mp3');
    retag(unsynch, 10_000, { unsynch: true, version: 4 });
    assert.deepEqual(viaFast(unsynch), viaTserato(unsynch));
    console.log('  unsynchronised tag: left to tserato, same answer — OK');

    // No Serato frames at all: [] for both, not null.
    const bare = synthMp3('bare.mp3');
    retag(bare, 50_000);
    assert.deepEqual(viaFast(bare), { beatgrid: [], cues: [] });
    assert.deepEqual(viaFast(bare), viaTserato(bare));
    console.log('  no Serato frames: [] and [], same as tserato — OK');

    // No ID3 tag, and a container tserato refuses.
    const noTag = path.join(workDir, 'notag.mp3');
    fs.writeFileSync(
        noTag,
        Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), Buffer.alloc(417)]),
    );
    assert.equal(readSeratoTagFrames(noTag), null);
    assert.deepEqual(viaFast(noTag), viaTserato(noTag));
    const wav = path.join(workDir, 'x.wav');
    fs.writeFileSync(wav, Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40)]));
    assert.deepEqual(viaFast(wav), { beatgrid: null, cues: null });
    console.log('  no ID3 tag / WAV: same as tserato — OK');

    // An ID3 tag in front of a FLAC: the FLAC's comments hold the frames, not the ID3 tag.
    const id3Flac = path.join(workDir, 'id3.flac');
    const id3 = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]);
    fs.writeFileSync(id3Flac, Buffer.concat([id3, Buffer.from('fLaC'), Buffer.alloc(64)]));
    assert.deepEqual(viaFast(id3Flac), viaTserato(id3Flac));
    console.log('  ID3 in front of a FLAC: left to tserato — OK');
}

function cuedAndGridded(name: string): string {
    const file = synthMp3(name);
    quiet(() => {
        writeTrackCues([
            {
                cues: [
                    { end_ms: null, index: 0, name: 'in', start_ms: 8000, type: 'cue' },
                    { end_ms: 188000, index: 0, name: 'tail', start_ms: 180000, type: 'loop' },
                ],
                localPath: file,
            },
        ]);
        writeTrackGrid([
            {
                beatgrid: [{ beats_till_next: null, bpm: 128.0, position_ms: 46 }],
                localPath: file,
            },
        ]);
    });
    return file;
}

function main(): void {
    console.log('Serato frames read from the tag alone');
    try {
        checkSynthesised();
        const dirs = [
            ANALYSED_FIXTURES,
            ...(process.env.SERATO_TAG_FRAMES_DIRS ?? '').split(':').filter(Boolean),
        ];
        for (const dir of dirs) checkLibrary(dir);
    } finally {
        fs.rmSync(workDir, { force: true, recursive: true });
    }
    console.log('\nAll Serato tag-frame checks passed.');
}

/** Re-save a file's tag through mp3tag.js, with a cover of `coverBytes` and these options. */
function retag(file: string, coverBytes: number, id3v2: Record<string, unknown> = {}): void {
    const tag = new MP3Tag(fs.readFileSync(file), false);
    tag.read();
    assert.equal(tag.error, '', tag.error);
    tag.tags.v2 = tag.tags.v2 ?? {};
    tag.tags.v2.TIT2 = 'Zenith Lantern';
    tag.tags.v2.TPE1 = 'Basalt Bloom';
    if (coverBytes > 0) {
        const data = Array.from(
            { length: coverBytes },
            (_, i) => (i * 2654435761) % 251, // not compressible, not all zero
        );
        tag.tags.v2.APIC = [{ data, description: '', format: 'image/jpeg', type: 3 }];
    }
    const out = tag.save({ id3v2: { encoding: 'latin1', ...id3v2 } });
    assert.equal(tag.error, '', tag.error);
    fs.writeFileSync(file, Buffer.from(out as ArrayBuffer));
}

function synthMp3(name: string): string {
    const full = path.join(workDir, name);
    const header = Buffer.alloc(10);
    header.write('ID3', 0, 'latin1');
    header[3] = 3;
    const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), Buffer.alloc(417)]);
    fs.writeFileSync(full, Buffer.concat([header, frame, frame, frame]));
    return full;
}

main();
