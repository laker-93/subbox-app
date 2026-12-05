// SPIKE (subbox-workspace#119): Beat This! final0 in an Electron utilityProcess. Port of
// subbox-workspace scripts/analysis-poc/trials/2026-12-04-ortnode/bt.js (the pymix analysis/grid/beats.py
// definitions): ffmpeg decode -> log-mel -> chunked inference (keep_first) -> peaks -> downbeats snapped to beats.
import { spawn } from 'child_process';
import * as ort from 'onnxruntime-node';

const SR = 22050, N_FFT = 1024, HOP = 441, FPS = 50, N_MELS = 128, F_MIN = 30, F_MAX = 11000;
const CHUNK = 1500, BORDER = 6, NB = N_FFT / 2 + 1;

type Job = { ep: string; ffmpeg: string; model: string; paths: string[]; threads: number };

function decode(path: string, ffmpeg: string): Promise<Float32Array> {
    return new Promise((res, rej) => {
        const p = spawn(ffmpeg, ['-v', 'error', '-i', path, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-']);
        const bufs: Buffer[] = [];
        let err = '';
        p.stdout.on('data', (b: Buffer) => bufs.push(b));
        p.stderr.on('data', (b: Buffer) => (err += b));
        p.on('error', rej);
        p.on('close', (code) => {
            if (code) return rej(new Error(`ffmpeg ${code}: ${err}`));
            const b = Buffer.concat(bufs);
            res(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - (b.byteLength % 4))));
        });
    });
}

const FSP = 200 / 3, LO = 1000, LS = Math.log(6.4) / 27;
const hzToMel = (f: number) => (f >= LO ? LO / FSP + Math.log(Math.max(f, 1e-10) / LO) / LS : f / FSP);
const melToHz = (m: number) => (m >= LO / FSP ? LO * Math.exp(LS * (m - LO / FSP)) : FSP * m);

function melFbank(): Float32Array {
    const freqs = Array.from({ length: NB }, (_, i) => (i * (SR / 2)) / (NB - 1));
    const m0 = hzToMel(F_MIN), m1 = hzToMel(F_MAX);
    const fp = Array.from({ length: N_MELS + 2 }, (_, i) => melToHz(m0 + ((m1 - m0) * i) / (N_MELS + 1)));
    const fb = new Float32Array(N_MELS * NB);
    for (let m = 0; m < N_MELS; m++)
        for (let k = 0; k < NB; k++) {
            const down = -(fp[m] - freqs[k]) / (fp[m + 1] - fp[m]);
            const up = (fp[m + 2] - freqs[k]) / (fp[m + 2] - fp[m + 1]);
            fb[m * NB + k] = Math.max(0, Math.min(down, up));
        }
    return fb;
}

const LOG2 = 10, REV = new Uint16Array(N_FFT), COS = new Float64Array(N_FFT / 2), SIN = new Float64Array(N_FFT / 2);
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
            let t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (let size = 2; size <= N_FFT; size <<= 1) {
        const half = size >> 1, step = N_FFT / size;
        for (let s = 0; s < N_FFT; s += size)
            for (let k = 0; k < half; k++) {
                const c = COS[k * step], sn = SIN[k * step], a = s + k, b = a + half;
                const tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c;
                re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
            }
    }
}

const WIN = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT));
const FB = melFbank();

function logMel(y: Float32Array) {
    const n = y.length, frames = 1 + Math.floor(n / HOP), pad = N_FFT / 2, scale = 1 / Math.sqrt(N_FFT);
    const at = (i: number) => (i < 0 ? y[-i] : i >= n ? y[2 * (n - 1) - i] : y[i]);
    const data = new Float32Array(frames * N_MELS), re = new Float64Array(N_FFT), im = new Float64Array(N_FFT), mag = new Float64Array(NB);
    for (let f = 0; f < frames; f++) {
        const a = f * HOP - pad;
        for (let i = 0; i < N_FFT; i++) { re[i] = at(a + i) * WIN[i]; im[i] = 0; }
        fft(re, im);
        for (let k = 0; k < NB; k++) mag[k] = Math.hypot(re[k], im[k]) * scale;
        for (let m = 0; m < N_MELS; m++) {
            let s = 0;
            const o = m * NB;
            for (let k = 0; k < NB; k++) s += FB[o + k] * mag[k];
            data[f * N_MELS + m] = Math.log1p(1000 * s);
        }
    }
    return { data, frames };
}

async function logits(sess: ort.InferenceSession, spec: { data: Float32Array; frames: number }) {
    const T = spec.frames, beat = new Float32Array(T).fill(-1000), down = new Float32Array(T).fill(-1000);
    const starts: number[] = [];
    for (let st = -BORDER; st < T - BORDER; st += CHUNK - 2 * BORDER) starts.push(st);
    if (T > CHUNK - 2 * BORDER) starts[starts.length - 1] = T - (CHUNK - BORDER);
    for (const st of starts.reverse()) {
        const lo = Math.max(st, 0), hi = Math.min(st + CHUNK, T);
        const padL = Math.max(0, -st), padR = Math.max(0, Math.min(BORDER, st + CHUNK - T));
        const n = padL + (hi - lo) + padR;
        const x = new Float32Array(CHUNK * N_MELS);
        x.set(spec.data.subarray(lo * N_MELS, hi * N_MELS), padL * N_MELS);
        const r = await sess.run({ spect: new ort.Tensor('float32', x, [1, CHUNK, N_MELS]) });
        const b = r.beat.data as Float32Array, d = r.downbeat.data as Float32Array;
        const w0 = st + BORDER, w1 = Math.min(T, st + CHUNK - BORDER), len = Math.min(n - 2 * BORDER, w1 - w0);
        for (let i = 0; i < len; i++) { beat[w0 + i] = b[BORDER + i]; down[w0 + i] = d[BORDER + i]; }
    }
    return { beat, down };
}

function peaks(x: Float32Array): number[] {
    const out: number[] = [];
    let p: null | number = null, c = 0;
    for (let i = 0; i < x.length; i++) {
        if (!(x[i] > 0)) continue;
        let m = -Infinity;
        for (let j = Math.max(0, i - 3); j <= Math.min(x.length - 1, i + 3); j++) if (x[j] > m) m = x[j];
        if (x[i] !== m) continue;
        if (p !== null && i - p <= 1) { c++; p += (i - p) / c; } else { if (p !== null) out.push(p); p = i; c = 1; }
    }
    if (p !== null) out.push(p);
    return out.map((v) => v / FPS);
}

async function analyse(sess: ort.InferenceSession, path: string, ffmpeg: string) {
    const t0 = performance.now(), c0 = process.cpuUsage();
    const y = await decode(path, ffmpeg);
    const spec = logMel(y);
    const { beat, down } = await logits(sess, spec);
    const bt = peaks(beat);
    let dt = peaks(down);
    if (bt.length && dt.length) {
        const s = new Set<number>();
        for (const d of dt) {
            let bi = 0, bd = Infinity;
            for (let i = 0; i < bt.length; i++) { const e = Math.abs(bt[i] - d); if (e < bd) { bd = e; bi = i; } }
            s.add(bt[bi]);
        }
        dt = [...s].sort((a, b) => a - b);
    }
    const c = process.cpuUsage(c0);
    return { beats: bt, downs: dt, dur: y.length / SR, wall_s: (performance.now() - t0) / 1000, cpu_s: (c.user + c.system) / 1e6 };
}

process.parentPort.on('message', async (e: Electron.MessageEvent) => {
    const job = e.data as Job;
    const t0 = performance.now();
    let sess: ort.InferenceSession;
    try {
        sess = await ort.InferenceSession.create(job.model, {
            enableCpuMemArena: false, enableMemPattern: false, executionMode: 'sequential',
            executionProviders: job.ep === 'cpu' ? ['cpu'] : [job.ep, 'cpu'], graphOptimizationLevel: 'all',
            interOpNumThreads: 1, intraOpNumThreads: job.threads,
        });
    } catch (err) {
        process.parentPort.postMessage({ fatal: `session: ${String(err)}` });
        return;
    }
    process.parentPort.postMessage({ session_s: (performance.now() - t0) / 1000, ort: ort.env.versions });
    for (const path of job.paths) {
        try {
            const r = await analyse(sess, path, job.ffmpeg);
            process.parentPort.postMessage({ path, ok: true, ...r, rss_mb: Math.round(process.memoryUsage().rss / 1048576) });
        } catch (err) {
            process.parentPort.postMessage({ path, ok: false, err: String(err) });
        }
    }
    process.parentPort.postMessage({ done: true, maxrss_mb: Math.round(process.resourceUsage().maxRSS / 1024) });
});
