// The file's facts (shared/beats/file-facts.ts) from the bundled ffmpeg's banner
// (`ffmpeg -i FILE` with no output).
//
// Kept free of electron imports so scripts/check-upload-beats.ts can drive the parser.
import { spawn } from 'child_process';

import { type FileFacts, parseFfmpegBanner } from '/@/shared/beats/file-facts';

export { parseFfmpegBanner } from '/@/shared/beats/file-facts';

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
