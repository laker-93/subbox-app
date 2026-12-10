// Beat This! final0 on the user's machine (subbox-workspace#119): ffmpeg decode -> log-mel -> chunked
// inference (keep_first) -> peaks -> downbeats snapped to beats. A port of pymix
// pymix/analysis/grid/beats.py, which defines what the grid task expects; pymix accepts these beats
// only from this front end ("subbox-js-logmel-1") and this model file (MODEL_SHA256), so a change
// to either needs a new name here and on pymix's allow-list (client_beats.ACCEPTED_ANALYSERS).
//
// Measured against the worker's own decode and torch model (subbox-workspace-try
// trials/2026-12-06-decode-parity): the same sample count on every file, and the same beats on
// 333 of 334.
import { spawn } from 'child_process';
import * as ort from 'onnxruntime-node';

import { decodeAt, type Features, featuresInterleaved, LOW_SR } from './features';

export const FRONTEND = 'subbox-js-logmel-1';
export const MODEL = 'beat_this-final0';
// sha256 of models/beat-this-final0.onnx (scripts/beats/fetch-model.mjs checks it).
export const MODEL_SHA256 = 'ef65ff26f2876a5e0916320fe08f300299e7776951960d48d4035a8cb70ebf7d';

export const MAX_DECODE_S = 1201;

export interface BeatsResult {
    beats: number[];
    cpu_s: number;
    downs: number[];
    /** The length of this decode: pymix uses the beats only if its own decode matches. */
    duration_s: number;
    /** The grid's audio features from the same decode (features.ts); absent if they failed. */
    features?: Features;
    wall_s: number;
}

const F_MAX = 11000,
    F_MIN = 30,
    FPS = 50,
    HOP = 441,
    N_FFT = 1024,
    N_MELS = 128,
    SR = 22050;
const BORDER = 6,
    CHUNK = 1500,
    NB = N_FFT / 2 + 1;

export function decode(path: string, ffmpeg: string): Promise<Float32Array> {
    return new Promise((res, rej) => {
        const p = spawn(ffmpeg, [
            '-v',
            'error',
            '-i',
            path,
            // pymix grids nothing longer than 20 minutes (a DJ mix): stop decoding there, and the
            // length it reports makes pymix ignore these beats.
            '-t',
            String(MAX_DECODE_S),
            '-ac',
            '1',
            '-ar',
            String(SR),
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

const FSP = 200 / 3,
    LO = 1000,
    LS = Math.log(6.4) / 27;
const hzToMel = (f: number) =>
    f >= LO ? LO / FSP + Math.log(Math.max(f, 1e-10) / LO) / LS : f / FSP;
const melToHz = (m: number) => (m >= LO / FSP ? LO * Math.exp(LS * (m - LO / FSP)) : FSP * m);

function melFbank(): Float32Array {
    const freqs = Array.from({ length: NB }, (_, i) => (i * (SR / 2)) / (NB - 1));
    const m0 = hzToMel(F_MIN),
        m1 = hzToMel(F_MAX);
    const fp = Array.from({ length: N_MELS + 2 }, (_, i) =>
        melToHz(m0 + ((m1 - m0) * i) / (N_MELS + 1)),
    );
    const fb = new Float32Array(N_MELS * NB);
    for (let m = 0; m < N_MELS; m++)
        for (let k = 0; k < NB; k++) {
            const down = -(fp[m] - freqs[k]) / (fp[m + 1] - fp[m]);
            const up = (fp[m + 2] - freqs[k]) / (fp[m + 2] - fp[m + 1]);
            fb[m * NB + k] = Math.max(0, Math.min(down, up));
        }
    return fb;
}

const COS = new Float64Array(N_FFT / 2),
    LOG2 = 10,
    REV = new Uint16Array(N_FFT),
    SIN = new Float64Array(N_FFT / 2);
for (let i = 0; i < N_FFT; i++) {
    let r = 0;
    for (let b = 0; b < LOG2; b++) r |= ((i >> b) & 1) << (LOG2 - 1 - b);
    REV[i] = r;
}
for (let i = 0; i < N_FFT / 2; i++) {
    COS[i] = Math.cos((-2 * Math.PI * i) / N_FFT);
    SIN[i] = Math.sin((-2 * Math.PI * i) / N_FFT);
}
function fft(re: Float64Array, im: Float64Array) {
    for (let i = 0; i < N_FFT; i++) {
        const j = REV[i];
        if (j > i) {
            let t = re[i];
            re[i] = re[j];
            re[j] = t;
            t = im[i];
            im[i] = im[j];
            im[j] = t;
        }
    }
    for (let size = 2; size <= N_FFT; size <<= 1) {
        const half = size >> 1,
            step = N_FFT / size;
        for (let s = 0; s < N_FFT; s += size)
            for (let k = 0; k < half; k++) {
                const a = s + k,
                    b = a + half,
                    c = COS[k * step],
                    sn = SIN[k * step];
                const ti = re[b] * sn + im[b] * c,
                    tr = re[b] * c - im[b] * sn;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
            }
    }
}

const WIN = Float64Array.from(
    { length: N_FFT },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT),
);
const FB = melFbank();
// Each filter's nonzero span: summing only there adds the same terms in the same order (the
// zeros add exactly nothing), so the log-mel is bit-identical, at ~1/60 of the multiplies.
const FB_HI = new Int32Array(N_MELS),
    FB_LO = new Int32Array(N_MELS);
for (let m = 0; m < N_MELS; m++) {
    let a = 0,
        b = NB;
    while (a < NB && FB[m * NB + a] === 0) a++;
    while (b > a && FB[m * NB + b - 1] === 0) b--;
    FB_LO[m] = a;
    FB_HI[m] = b;
}

export async function analyse(
    sess: ort.InferenceSession,
    path: string,
    ffmpeg: string,
): Promise<BeatsResult> {
    const c0 = process.cpuUsage(),
        t0 = performance.now();
    // The 11025 Hz decode for the features runs beside the beats' own.
    const y11 = decodeAt(path, ffmpeg, LOW_SR, MAX_DECODE_S).catch((err) => {
        console.warn(`[beats] ${path}: no features: ${String(err).slice(0, 200)}`);
        return null;
    });
    const y = await decode(path, ffmpeg);
    const spec = logMel(y);
    const low = await y11;
    // The features take their turns between the model's chunks (featuresInterleaved).
    const [{ beat, down }, feats] = await Promise.all([
        logits(sess, spec),
        low
            ? featuresInterleaved(y, low).catch((err) => {
                  console.warn(`[beats] ${path}: no features: ${String(err).slice(0, 200)}`);
                  return undefined;
              })
            : Promise.resolve(undefined),
    ]);
    const bt = peaks(beat);
    let dt = peaks(down);
    if (bt.length && dt.length) {
        const s = new Set<number>();
        for (const d of dt) {
            let bd = Infinity,
                bi = 0;
            for (let i = 0; i < bt.length; i++) {
                const e = Math.abs(bt[i] - d);
                if (e < bd) {
                    bd = e;
                    bi = i;
                }
            }
            s.add(bt[bi]);
        }
        dt = [...s].sort((a, b) => a - b);
    }
    const c = process.cpuUsage(c0);
    return {
        beats: bt,
        cpu_s: (c.user + c.system) / 1e6,
        downs: dt,
        duration_s: y.length / SR,
        features: feats,
        wall_s: (performance.now() - t0) / 1000,
    };
}

export function logMel(y: Float32Array) {
    const n = y.length,
        frames = 1 + Math.floor(n / HOP),
        pad = N_FFT / 2,
        scale = 1 / Math.sqrt(N_FFT);
    const at = (i: number) => (i < 0 ? y[-i] : i >= n ? y[2 * (n - 1) - i] : y[i]);
    const data = new Float32Array(frames * N_MELS),
        im = new Float64Array(N_FFT),
        mag = new Float64Array(NB),
        re = new Float64Array(N_FFT);
    for (let f = 0; f < frames; f++) {
        const a = f * HOP - pad;
        for (let i = 0; i < N_FFT; i++) {
            re[i] = at(a + i) * WIN[i];
            im[i] = 0;
        }
        fft(re, im);
        for (let k = 0; k < NB; k++) mag[k] = Math.hypot(re[k], im[k]) * scale;
        for (let m = 0; m < N_MELS; m++) {
            let s = 0;
            const o = m * NB;
            for (let e = FB_HI[m], k = FB_LO[m]; k < e; k++) s += FB[o + k] * mag[k];
            data[f * N_MELS + m] = Math.log1p(1000 * s);
        }
    }
    return { data, frames };
}

export function peaks(x: Float32Array): number[] {
    const out: number[] = [];
    let c = 0,
        p: null | number = null;
    for (let i = 0; i < x.length; i++) {
        if (!(x[i] > 0)) continue;
        let m = -Infinity;
        for (let j = Math.max(0, i - 3); j <= Math.min(x.length - 1, i + 3); j++)
            if (x[j] > m) m = x[j];
        if (x[i] !== m) continue;
        if (p !== null && i - p <= 1) {
            c++;
            p += (i - p) / c;
        } else {
            if (p !== null) out.push(p);
            p = i;
            c = 1;
        }
    }
    if (p !== null) out.push(p);
    return out.map((v) => v / FPS);
}

async function logits(sess: ort.InferenceSession, spec: { data: Float32Array; frames: number }) {
    const T = spec.frames,
        beat = new Float32Array(T).fill(-1000),
        down = new Float32Array(T).fill(-1000);
    const starts: number[] = [];
    for (let st = -BORDER; st < T - BORDER; st += CHUNK - 2 * BORDER) starts.push(st);
    if (T > CHUNK - 2 * BORDER) starts[starts.length - 1] = T - (CHUNK - BORDER);
    for (const st of starts.reverse()) {
        const hi = Math.min(st + CHUNK, T),
            lo = Math.max(st, 0);
        const padL = Math.max(0, -st),
            padR = Math.max(0, Math.min(BORDER, st + CHUNK - T));
        const n = padL + (hi - lo) + padR;
        const x = new Float32Array(CHUNK * N_MELS);
        x.set(spec.data.subarray(lo * N_MELS, hi * N_MELS), padL * N_MELS);
        const r = await sess.run({ spect: new ort.Tensor('float32', x, [1, CHUNK, N_MELS]) });
        const b = r.beat.data as Float32Array,
            d = r.downbeat.data as Float32Array;
        const w0 = st + BORDER,
            w1 = Math.min(T, st + CHUNK - BORDER),
            len = Math.min(n - 2 * BORDER, w1 - w0);
        for (let i = 0; i < len; i++) {
            beat[w0 + i] = b[BORDER + i];
            down[w0 + i] = d[BORDER + i];
        }
    }
    return { beat, down };
}
