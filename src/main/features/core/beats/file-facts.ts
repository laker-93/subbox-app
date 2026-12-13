// What pymix needs to know about a track's file to work its grid out before the file reaches it
// (subbox-workspace#119 stage 2; pymix grid/early.py): the codec, and for an MP3 the start time
// and sample rate, which place a Rekordbox or Serato grid against the decode. Read off the bundled
// ffmpeg's banner (`ffmpeg -i FILE` with no output), the same libavformat numbers pymix's ffprobe
// reads. pymix checks them against the file once it lands, so a wrong one costs only time.
//
// Kept free of electron imports so scripts/check-upload-beats.ts can drive the parser.
import { spawn } from 'child_process';

export interface FileFacts {
    codec?: string;
    sample_rate?: number;
    start_time_s?: number;
}

/** The facts in ffmpeg's banner for its first input, or null if it names no audio stream. */
export function parseFfmpegBanner(stderr: string): FileFacts | null {
    const facts: FileFacts = {};
    const start = /Duration: [^,\n]*, start: (-?\d+(?:\.\d+)?)/.exec(stderr);
    if (start) facts.start_time_s = Number(start[1]);
    // "Stream #0:0: Audio: mp3 (mp3float), 44100 Hz, stereo, fltp, 320 kb/s" (an MP3's cover art
    // is a Video stream, so the first Audio line is the one).
    const audio = /Stream #\d+:\d+[^\n]*?: Audio: ([A-Za-z0-9_]+)[^\n]*?, (\d+) Hz/.exec(stderr);
    if (!audio) return null;
    facts.codec = audio[1].toLowerCase();
    facts.sample_rate = Number(audio[2]);
    return facts;
}

/** The file's facts, or null when ffmpeg can't read it (the grid is then worked out on the server). */
export function probeFacts(
    ffmpeg: string,
    path: string,
    timeoutMs = 15_000,
): Promise<FileFacts | null> {
    return new Promise((resolve) => {
        let err = '';
        let done = false;
        const finish = (v: FileFacts | null) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(v);
        };
        const p = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-i', path]);
        const timer = setTimeout(() => {
            p.kill();
            finish(null);
        }, timeoutMs);
        p.stderr.on('data', (b: Buffer) => {
            if (err.length < 64 * 1024) err += b;
        });
        p.on('error', () => finish(null));
        // ffmpeg exits 1 here ("At least one output file must be specified"): the banner is what's wanted.
        p.on('close', () => finish(parseFfmpegBanner(err)));
    });
}
