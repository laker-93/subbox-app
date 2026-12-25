// The grid's audio features on the desktop (subbox-workspace#119 phase 6): ffmpeg's decode, the
// shared arithmetic (shared/beats/features.ts) and zlib. Checked by scripts/check-beats-features.ts.
import { spawn } from 'child_process';
import { deflateSync } from 'zlib';

import {
    drain,
    type FeatureArrays,
    type Features,
    FEATURES,
    featureSteps,
} from '/@/shared/beats/features';

export { FEATURES, hits, HITS_SR, LOW_SR, lowFlux } from '/@/shared/beats/features';
export type { Features } from '/@/shared/beats/features';

/** Mono float32 at `rate` through ffmpeg, as frontend.decode (pymix dsp.decode). */
export function decodeAt(
    path: string,
    ffmpeg: string,
    rate: number,
    maxS: number,
): Promise<Float32Array> {
    return new Promise((res, rej) => {
        const p = spawn(ffmpeg, [
            '-v',
            'error',
            '-i',
            path,
            '-t',
            String(maxS),
            '-ac',
            '1',
            '-ar',
            String(rate),
            '-f',
            'f32le',
            '-',
        ]);
        const bufs: Buffer[] = [];
        let err = '';
        p.stdout.on('data', (b: Buffer) => bufs.push(b));
        p.stderr.on('data', (b: Buffer) => (err += b));
        p.on('error', rej);
        p.on('close', (code) => {
            if (code) return rej(new Error(`ffmpeg ${code}: ${err}`));
            const b = Buffer.concat(bufs);
            res(
                new Float32Array(
                    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - (b.byteLength % 4)),
                ),
            );
        });
    });
}

const b64 = (a: Float32Array | Float64Array) =>
    deflateSync(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).toString('base64');

const pack = (f: FeatureArrays): Features => ({
    hit_s: b64(f.hit_s),
    hit_t: b64(f.hit_t),
    low: b64(f.low),
    n11: f.n11,
    n22: f.n22,
    version: FEATURES,
});

export function features(y22: Float32Array, y11: Float32Array): Features {
    return pack(drain(featureSteps(y22, y11)));
}

/**
 * features() a block at a time (~30 s of audio, tens of ms), giving the event loop a turn
 * between blocks: run beside Beat This!'s inference, each GPU chunk's result is picked up and
 * the next chunk sent while the features go on, so they cost the track next to no time.
 */
export async function featuresInterleaved(y22: Float32Array, y11: Float32Array): Promise<Features> {
    const g = featureSteps(y22, y11);
    for (;;) {
        const r = g.next();
        if (r.done) return pack(r.value);
        await new Promise<void>((res) => setImmediate(res));
    }
}
