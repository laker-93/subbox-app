// The grid's audio features on the user's machine (subbox-workspace#119 phase 6): the attack hits
// and the <200 Hz spectral flux that pymix's grid task reads besides the beats. A port of pymix
// pymix/analysis/grid/dsp.py (`hits`, `low_flux`), with the same parameters; pymix accepts them
// only under this name (client_beats.ACCEPTED_FEATURES), so a change here needs a new one there.
//
// With them, the grid task decodes nothing: the decode was ~85% of its CPU. They come from the
// same ffmpeg decode as the beats (22050 Hz) plus one at 11025 Hz. Checked against the Python on
// the grid-test pool: the same grids on all 32 tracks (scripts/check-beats-features.ts).
import { spawn } from 'child_process';
import { deflateSync } from 'zlib';

export const FEATURES = 'subbox-js-feat-1';

export const HITS_SR = 22050;
export const LOW_SR = 11025;

export interface Features {
    hit_s: string;
    hit_t: string;
    low: string;
    n11: number;
    n22: number;
    version: string;
}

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

export function features(y22: Float32Array, y11: Float32Array): Features {
    return drain(featureSteps(y22, y11));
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
        if (r.done) return r.value;
        await new Promise<void>((res) => setImmediate(res));
    }
}

function drain<T>(g: Generator<void, T>): T {
    for (;;) {
        const r = g.next();
        if (r.done) return r.value;
    }
}

function* featureSteps(y22: Float32Array, y11: Float32Array): Generator<void, Features> {
    const h = yield* hitsSteps(y22);
    const low = yield* lowFluxSteps(y11);
    return {
        hit_s: b64(h.s),
        hit_t: b64(h.t),
        low: b64(low),
        n11: y11.length,
        n22: y22.length,
        version: FEATURES,
    };
}

// ---------------------------------------------------------------- attack hits (dsp.hits)

const APART_S = 0.025,
    HIT_BLOCK = 30 * HITS_SR,
    HIT_PAD = HITS_SR,
    SPIKE = 0.3,
    STEP_S = 0.001;
// scipy.signal.butter(4, (900, 9000), 'band', fs=22050, output='sos') and sosfilt_zi(sos).
const SOS = [
    [
        0.32353396716960064, 0.6470679343392013, 0.32353396716960064, 1.0703784733681945,
        0.3107163965386772,
    ],
    [1.0, -2.0, 1.0, -1.5441149783795016, 0.6040860970961086],
    [1.0, 2.0, 1.0, 1.3955991287319087, 0.671145765416659],
    [1.0, -2.0, 1.0, -1.7710467998451234, 0.8321465040902885],
];
const ZI = [
    [0.2199705714500715, 0.1546581954272798],
    [-0.5435045386196722, 0.5435045386196722],
    [0, 0],
    [0, 0],
];
// sosfiltfilt's default odd-extension length: 3 * (2 * sections + 1).
const EDGE = 27;

export function hits(y: Float32Array): { s: Float64Array; t: Float64Array } {
    return drain(hitsSteps(y));
}

/** Cumulative attack-band energy at the sample indices `at` (sorted): dsp._attack_energy. */
function* attackEnergy(y: Float32Array, at: Int32Array): Generator<void, Float64Array> {
    const cum = new Float64Array(at.length);
    let j = 0,
        total = 0;
    while (j < at.length && at[j] === 0) cum[j++] = 0;
    for (let a = 0; a < y.length; a += HIT_BLOCK) {
        const b = Math.min(y.length, a + HIT_BLOCK);
        const hi = Math.min(y.length, b + HIT_PAD),
            lo = Math.max(0, a - HIT_PAD);
        const x = filtfilt(y, lo, hi);
        // seeded with the running total, in one whole-track order (see dsp._attack_energy)
        let c = total;
        for (let i = a; i < b; i++) {
            const v = x[i - lo];
            c += v * v;
            // c is the cumulative energy at sample boundary i + 1
            while (j < at.length && at[j] === i + 1) cum[j++] = c;
        }
        total = c;
        yield;
    }
    return cum;
}

/** scipy.signal.sosfiltfilt(SOS, y[lo:hi]) with its defaults (odd extension, EDGE). */
function filtfilt(y: Float32Array, lo: number, hi: number): Float64Array {
    const e = EDGE,
        n = hi - lo,
        ext = new Float64Array(n + 2 * e);
    const first = y[lo],
        last = y[hi - 1];
    for (let i = 0; i < e; i++) ext[i] = 2 * first - y[lo + e - i];
    for (let i = 0; i < n; i++) ext[e + i] = y[lo + i];
    for (let i = 0; i < e; i++) ext[e + n + i] = 2 * last - y[hi - 2 - i];
    sosfilt(ext, ext[0]);
    ext.reverse();
    sosfilt(ext, ext[0]);
    ext.reverse();
    return ext.subarray(e, e + n);
}

function* hitsSteps(y: Float32Array): Generator<void, { s: Float64Array; t: Float64Array }> {
    const n = Math.trunc(y.length / HITS_SR / STEP_S);
    const e = new Int32Array(n + 1);
    for (let k = 0; k <= n; k++) e[k] = roundHalfEven(k * STEP_S * HITS_SR);
    const cum = yield* attackEnergy(y, e);
    const rms = new Float64Array(n);
    for (let k = 0; k < n; k++)
        rms[k] = Math.sqrt(Math.max(cum[k + 1] - cum[k], 0) / Math.max(e[k + 1] - e[k], 1));
    const rise = new Float64Array(Math.max(0, n - 1));
    for (let k = 0; k < rise.length; k++) rise[k] = rms[k + 1] - rms[k];
    const loc = uniformFilter(rms, Math.trunc(0.5 / STEP_S));
    const half = Math.trunc(APART_S / STEP_S);
    const s: number[] = [],
        t: number[] = [];
    for (let k = 0; k < rise.length; k++) {
        const r = rise[k];
        if (!(r > 0) || !(r >= SPIKE * loc[k + 1])) continue;
        // maximum_filter1d(rise, 2 * half + 1): a reflected edge holds no value the clamped
        // window doesn't, so the max is the same.
        let m = -Infinity;
        for (let i = Math.max(0, k - half); i <= Math.min(rise.length - 1, k + half); i++)
            if (rise[i] > m) m = rise[i];
        if (r !== m) continue;
        t.push((k + 0.5) * STEP_S);
        s.push(r);
    }
    return { s: Float64Array.from(s), t: Float64Array.from(t) };
}

function roundHalfEven(x: number) {
    const r = Math.round(x);
    return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** scipy's sosfilt (direct form II transposed), in place, from initial state zi * x0. */
function sosfilt(x: Float64Array, x0: number) {
    const z = ZI.map(([a, b]) => [a * x0, b * x0]);
    for (let n = 0; n < x.length; n++) {
        let v = x[n];
        for (let s = 0; s < 4; s++) {
            const c = SOS[s],
                xn = v,
                zs = z[s];
            v = c[0] * xn + zs[0];
            zs[0] = c[1] * xn - c[3] * v + zs[1];
            zs[1] = c[2] * xn - c[4] * v;
        }
        x[n] = v;
    }
}

/** scipy.ndimage.uniform_filter1d(a, size) (mode 'reflect'), in its own order of additions. */
function uniformFilter(a: Float64Array, size: number): Float64Array {
    const n = a.length,
        s1 = Math.floor(size / 2),
        s2 = size - s1 - 1;
    const ext = new Float64Array(n + s1 + s2);
    for (let i = 0; i < s1; i++) ext[i] = a[Math.min(n - 1, s1 - 1 - i)];
    ext.set(a, s1);
    for (let i = 0; i < s2; i++) ext[s1 + n + i] = a[Math.max(0, n - 1 - i)];
    const out = new Float64Array(n);
    let tmp = 0;
    for (let i = 0; i < size; i++) tmp += ext[i];
    out[0] = tmp / size;
    for (let i = 1; i < n; i++) {
        tmp += ext[i + size - 1] - ext[i - 1];
        out[i] = tmp / size;
    }
    return out;
}

// ---------------------------------------------------------------- low-band flux (dsp.low_flux)

const HOP = 32,
    CHUNK = HOP * 8192,
    CTX = 256,
    N_FFT = 512,
    N_MELS = 64,
    NB = N_FFT / 2 + 1;
const f32 = Math.fround;

const FSP = 200 / 3,
    LO = 1000,
    LS = Math.log(6.4) / 27;
const hzToMel = (f: number) =>
    f >= LO ? LO / FSP + Math.log(Math.max(f, 1e-10) / LO) / LS : f / FSP;
const melToHz = (m: number) => (m >= LO / FSP ? LO * Math.exp(LS * (m - LO / FSP)) : FSP * m);
function melFrequencies(n: number, fmax: number) {
    const m1 = hzToMel(fmax);
    // np.linspace(0, m1, n)
    return Array.from({ length: n }, (_, i) => melToHz(i === n - 1 ? m1 : (m1 / (n - 1)) * i));
}

// librosa.filters.mel(sr=11025, n_fft=512, n_mels=64, fmax=5512.5) as float32, kept sparse.
const MEL_LO = new Int32Array(N_MELS),
    MEL_W: Float32Array[] = [];
const LOW_BANDS: number[] = [];
{
    const val = 1 / (N_FFT * (1 / LOW_SR)); // np.fft.rfftfreq(N_FFT, 1 / LOW_SR)
    const fft = Array.from({ length: NB }, (_, k) => k * val);
    const mel = melFrequencies(N_MELS + 2, LOW_SR / 2);
    for (let i = 0; i < N_MELS; i++) {
        const enorm = 2 / (mel[i + 2] - mel[i]);
        const w = new Float32Array(NB);
        for (let k = 0; k < NB; k++) {
            const lower = -(mel[i] - fft[k]) / (mel[i + 1] - mel[i]);
            const upper = (mel[i + 2] - fft[k]) / (mel[i + 2] - mel[i + 1]);
            w[k] = f32(Math.max(0, Math.min(lower, upper)) * enorm);
        }
        let a = 0,
            b = NB;
        while (a < NB && w[a] === 0) a++;
        while (b > a && w[b - 1] === 0) b--;
        MEL_LO[i] = a;
        MEL_W.push(w.slice(a, b));
    }
    const centres = melFrequencies(N_MELS, LOW_SR / 2);
    for (let i = 0; i < N_MELS; i++) if (centres[i] < 200) LOW_BANDS.push(i);
}

const WIN = Float32Array.from({ length: N_FFT }, (_, i) =>
    f32(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT)),
);
// A real FFT of N_FFT points as one complex FFT of M = N_FFT / 2 (even samples real, odd
// imaginary), then split: half the work of a full complex FFT.
const M = N_FFT / 2,
    COS = new Float64Array(M / 2),
    LOG2M = 8,
    REV = new Uint16Array(M),
    SIN = new Float64Array(M / 2),
    WI = new Float64Array(M + 1),
    WR = new Float64Array(M + 1);
for (let i = 0; i < M; i++) {
    let r = 0;
    for (let b = 0; b < LOG2M; b++) r |= ((i >> b) & 1) << (LOG2M - 1 - b);
    REV[i] = r;
}
for (let i = 0; i < M / 2; i++) {
    COS[i] = Math.cos((-2 * Math.PI * i) / M);
    SIN[i] = Math.sin((-2 * Math.PI * i) / M);
}
for (let k = 0; k <= M; k++) {
    WR[k] = Math.cos((-2 * Math.PI * k) / N_FFT);
    WI[k] = Math.sin((-2 * Math.PI * k) / N_FFT);
}
function fftM(re: Float64Array, im: Float64Array) {
    for (let i = 0; i < M; i++) {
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
    for (let size = 2; size <= M; size <<= 1) {
        const half = size >> 1,
            step = M / size;
        for (let s = 0; s < M; s += size)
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

/** |rfft(x)|^2 as float32 into pw (NB bins), x real of N_FFT points packed into zr/zi. */
function powerSpectrum(zr: Float64Array, zi: Float64Array, pw: Float32Array) {
    fftM(zr, zi);
    for (let k = 0; k <= M; k++) {
        const a = k % M,
            b = (M - k) % M;
        const ai = zi[a],
            ar = zr[a],
            bi = -zi[b],
            br = zr[b];
        const ei = (ai + bi) / 2,
            er = (ar + br) / 2,
            oi = -(ar - br) / 2,
            or = (ai - bi) / 2;
        const xi = ei + WR[k] * oi + WI[k] * or,
            xr = er + WR[k] * or - WI[k] * oi;
        const m = f32(Math.sqrt(xr * xr + xi * xi));
        pw[k] = f32(m * m);
    }
}

const NLOW = LOW_BANDS.length;
const dB = (s: number) => f32(10 * f32(Math.log10(Math.max(1e-10, s))));

export function lowFlux(y: Float32Array): Float32Array {
    return drain(lowFluxSteps(y));
}

/** The low bands' mel power in dB of one chunk (zero-padded by N_FFT/2, centred STFT), clipped
 * at 80 dB under the chunk's loudest band: `db` holds NLOW values a frame. The other bands only
 * set that ceiling, and dB is monotonic, so only their largest power goes through log10. */
function chunkDb(y: Float32Array, lo: number, hi: number): { db: Float32Array; frames: number } {
    const len = hi - lo,
        pad = N_FFT / 2;
    const frames = 1 + Math.floor((len + 2 * pad - N_FFT) / HOP);
    const db = new Float32Array(frames * NLOW),
        pw = new Float32Array(NB),
        zi = new Float64Array(M),
        zr = new Float64Array(M);
    const at = (j: number, i: number) => (j < 0 || j >= len ? 0 : f32(y[lo + j] * WIN[i]));
    let maxPower = 0;
    for (let f = 0; f < frames; f++) {
        const a = f * HOP - pad;
        if (a >= 0 && a + N_FFT <= len) {
            const o = lo + a;
            for (let i = 0; i < M; i++) {
                zr[i] = f32(y[o + 2 * i] * WIN[2 * i]);
                zi[i] = f32(y[o + 2 * i + 1] * WIN[2 * i + 1]);
            }
        } else {
            for (let i = 0; i < M; i++) {
                zr[i] = at(a + 2 * i, 2 * i);
                zi[i] = at(a + 2 * i + 1, 2 * i + 1);
            }
        }
        powerSpectrum(zr, zi, pw);
        let j = 0;
        for (let i = 0; i < N_MELS; i++) {
            const o = MEL_LO[i],
                w = MEL_W[i];
            let s = 0;
            for (let k = 0; k < w.length; k++) s += w[k] * pw[o + k];
            const p = f32(s);
            if (p > maxPower) maxPower = p;
            if (j < NLOW && LOW_BANDS[j] === i) db[f * NLOW + j++] = dB(p);
        }
    }
    const floor = f32(dB(maxPower) - 80);
    for (let i = 0; i < db.length; i++) if (db[i] < floor) db[i] = floor;
    return { db, frames };
}

function* lowFluxSteps(y: Float32Array): Generator<void, Float32Array> {
    const out: number[] = [];
    let prev: Float32Array | null = null;
    for (let a = 0; a < y.length; a += CHUNK) {
        const hi = Math.min(y.length, a + CHUNK + CTX),
            lo = Math.max(0, a - CTX);
        const { db, frames } = chunkDb(y, lo, hi);
        const first = (a ? CTX : 0) / HOP;
        const count = Math.min(
            frames - first,
            Math.floor(Math.min(CHUNK, y.length - a) / HOP) + (a + CHUNK < y.length ? 0 : 1),
        );
        for (let f = first; f < first + count; f++) {
            let sum = 0;
            for (let j = 0; j < NLOW; j++) {
                const cur = db[f * NLOW + j];
                const before = f > first ? db[(f - 1) * NLOW + j] : prev ? prev[j] : cur;
                const d = f32(cur - before);
                if (d > 0) sum = f32(sum + d);
            }
            out.push(sum);
        }
        prev = db.slice((first + count - 1) * NLOW, (first + count) * NLOW);
        yield;
    }
    return Float32Array.from(out);
}
