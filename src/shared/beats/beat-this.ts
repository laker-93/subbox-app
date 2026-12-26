// Beat This! final0 without a decoder or a runtime (subbox-workspace#119): log-mel -> chunked
// inference (keep_first) -> peaks -> downbeats snapped to beats. A port of pymix
// pymix/analysis/grid/beats.py, which defines what the grid task expects.
//
// Shared by the desktop app (main/features/core/beats/frontend.ts: ffmpeg, onnxruntime-node) and
// the web player's worker (renderer/features/beats: ffmpeg and onnxruntime compiled to wasm), so
// both find the same beats in the same samples.

/** The rate the samples must be decoded at: mono float32, by ffmpeg's own resampler. */
export const SR = 22050;

/** Runs the model on one [1, 1500, 128] chunk; the runtime's tensors stay with the caller. */
export type RunChunk = (
    spect: Float32Array,
    shape: readonly [number, number, number],
) => Promise<{ beat: Float32Array; downbeat: Float32Array }>;

const F_MAX = 11000,
    F_MIN = 30,
    FPS = 50,
    HOP = 441,
    N_FFT = 1024,
    N_MELS = 128;
const BORDER = 6,
    CHUNK = 1500,
    NB = N_FFT / 2 + 1;
const CHUNK_SHAPE = [1, CHUNK, N_MELS] as const;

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

/** The beats and downbeats of a log-mel, in seconds of the decode it was made from. */
export async function findBeats(
    run: RunChunk,
    spec: { data: Float32Array; frames: number },
): Promise<{ beats: number[]; downs: number[] }> {
    const { beat, down } = await logits(run, spec);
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
    return { beats: bt, downs: dt };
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

/** Beat This!'s logits per frame, chunk by chunk (keep_first). */
async function logits(run: RunChunk, spec: { data: Float32Array; frames: number }) {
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
        const { beat: b, downbeat: d } = await run(x, CHUNK_SHAPE);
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
