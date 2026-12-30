import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { isCutShort } from '../src/main/features/core/sync/cut-short';

// Regression check for #112: a download that stalled in a watch folder went into the library
// as a track that breaks off. Real files from ffmpeg, whole and cut at several places.
//
// Usage: pnpm run check:cut-short   (needs ffmpeg)

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-short-check-'));
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
// Seeded: an Opus file cut exactly between two pages reads as whole, and with new noise each run
// a cut landed there now and then.
const noise = ['-f', 'lavfi', '-i', 'anoisesrc=d=20:a=0.3:r=44100:seed=1', '-ac', '2'];
const tags = ['-metadata', 'title=Low Tide', '-metadata', 'artist=Ada Kern'];

const cutAt = (file: string, bytes: number): string => {
    const cut = path.join(dir, `cut${path.extname(file)}`);
    fs.writeFileSync(cut, fs.readFileSync(file).subarray(0, bytes));
    return cut;
};

const FORMATS: Record<string, string[]> = {
    'fast.m4a': ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart'],
    'six.flac': ['-c:a', 'flac'],
    'three.mp3': ['-c:a', 'libmp3lame', '-b:a', '320k'],
    'track.aif': ['-c:a', 'pcm_s16be'],
    'track.aiff': ['-c:a', 'pcm_s24be'],
    'track.m4a': ['-c:a', 'aac', '-b:a', '256k'],
    'track.opus': ['-c:a', 'libopus', '-b:a', '160k', '-ar', '48000'],
    'track.wav': ['-c:a', 'pcm_s16le'],
    'vbr.mp3': ['-c:a', 'libmp3lame', '-q:a', '2'],
};

try {
    for (const [name, codec] of Object.entries(FORMATS)) {
        const file = path.join(dir, name);
        ffmpeg(...noise, ...tags, ...codec, file);
        const size = fs.statSync(file).size;
        assert.equal(isCutShort(file), false, `${name}: whole`);
        for (const part of [0.05, 0.3, 0.5, 0.77, 0.95]) {
            // 32,768 is where a download written in blocks would stop.
            for (const bytes of [
                Math.floor(size * part),
                Math.floor((size * part) / 32768) * 32768,
            ]) {
                if (bytes === 0) continue;
                assert.equal(isCutShort(cutAt(file, bytes)), true, `${name}: cut at ${bytes}`);
            }
        }
        // A tag at the end, or a little junk, doesn't make a whole file a broken one.
        const junk = path.join(dir, `junk${path.extname(name)}`);
        fs.writeFileSync(
            junk,
            Buffer.concat([fs.readFileSync(file), Buffer.from('TAG'.padEnd(128, '\0'))]),
        );
        assert.equal(isCutShort(junk), false, `${name}: with 128 bytes after it`);
    }

    // Trimmed by an editor that left the old length in: whole frames to the end.
    const mp3 = path.join(dir, 'three.mp3');
    const whole = fs.readFileSync(mp3);
    let trimmed = Math.floor(whole.length / 2);
    while (!(whole[trimmed] === 0xff && whole[trimmed + 1] === 0xfb)) trimmed++;
    assert.equal(isCutShort(cutAt(mp3, trimmed)), false, 'an MP3 trimmed between frames');

    // Nothing says how long these should be, so they are taken as whole.
    const bare = path.join(dir, 'bare.mp3');
    ffmpeg(...noise, '-c:a', 'libmp3lame', '-b:a', '128k', '-write_xing', '0', bare);
    assert.equal(isCutShort(cutAt(bare, 100_001)), false, 'an MP3 without a length');
    const piped = path.join(dir, 'piped.wav');
    fs.writeFileSync(
        piped,
        execFileSync('ffmpeg', ['-v', 'error', ...noise, '-f', 'wav', '-'], {
            maxBuffer: 1e8,
        }),
    );
    assert.equal(
        isCutShort(piped),
        false,
        'a WAV written to a pipe, its length left at the maximum',
    );

    fs.writeFileSync(path.join(dir, 'empty.mp3'), '');
    assert.equal(isCutShort(path.join(dir, 'empty.mp3')), false, 'an empty file');
    assert.equal(isCutShort(path.join(dir, 'gone.mp3')), false, 'a file that has gone');
    console.log('check:cut-short passed');
} finally {
    fs.rmSync(dir, { force: true, recursive: true });
}
