import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
// The web player's beats worker: decode -> log-mel -> Beat This! on WebGPU -> beats, one file at a
// time, off the page's thread. The desktop's counterpart is main/features/core/beats/worker.ts.
//
//   page -> { type: 'init', modelUrl }  -> { type: 'ready', chunkMs } | { type: 'fatal', error }
//   page -> { type: 'job', id, file }   -> { type: 'result', id, ok, ... }
import * as ort from 'onnxruntime-web/webgpu';

import type { WebBeatsReply, WebBeatsRequest } from './protocol';

import { decode, loadDecoder, MAX_TRACK_S } from './decode';

import { findBeats, logMel, type RunChunk, SR } from '/@/shared/beats/beat-this';
import {
    type FeatureArrays,
    type Features,
    FEATURES,
    featureSteps,
} from '/@/shared/beats/features';
import { MODEL_SHA256 } from '/@/shared/beats/model';
import { selfCheck } from '/@/shared/beats/self-check';

const MODEL_CACHE = 'subbox-beats-model';

let run: null | RunChunk = null;
const post = (m: WebBeatsReply) => self.postMessage(m);

/** The model, from this browser's cache or the player's own server, checked against its hash. */
async function fetchModel(url: string): Promise<Uint8Array> {
    // No cache in a private window, or when the browser is out of room: downloaded each time.
    const cache = await caches.open(MODEL_CACHE).catch(() => null);
    const hit = await cache?.match(url);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
    const res = await fetch(url);
    if (!res.ok) throw new Error(`the model: HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const sha = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (sha !== MODEL_SHA256) throw new Error(`the model has sha256 ${sha}`);
    // One model at a time: a new version's file replaces the last one's.
    for (const old of (await cache?.keys()) ?? []) await cache?.delete(old);
    await cache?.put(url, new Response(bytes)).catch(() => {});
    return bytes;
}

async function init(modelUrl: string) {
    ort.env.wasm.wasmPaths = { wasm: ortWasmUrl };
    // Threads need a cross-origin isolated page, which the player isn't. WebGPU does the work.
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = 'error';
    const session = await ort.InferenceSession.create(await fetchModel(modelUrl), {
        executionProviders: ['webgpu'],
        graphOptimizationLevel: 'all',
    });
    run = async (spect, shape) => {
        const out = await session.run({ spect: new ort.Tensor('float32', spect, [...shape]) });
        return { beat: out.beat.data as Float32Array, downbeat: out.downbeat.data as Float32Array };
    };
    const chunkMs = await selfCheck(run);
    await loadDecoder();
    post({ chunkMs, type: 'ready' });
}

/** zlib, then base64, as the desktop's deflateSync(...).toString('base64'). */
async function pack(a: Float32Array | Float64Array): Promise<string> {
    const stream = new Blob([a as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
        s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
}

const nextTurn = () =>
    new Promise<void>((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
            port1.close();
            resolve();
        };
        port2.postMessage(null);
    });

async function analyse(chunk: RunChunk, id: number, file: File) {
    const t0 = performance.now();
    const { facts, y11, y22 } = await decode(file);
    if (y22.length > MAX_TRACK_S * SR) throw new Error('longer than 20 minutes');
    if (!y22.length) throw new Error('no audio');
    const [found, features] = await Promise.all([
        findBeats(chunk, logMel(y22)),
        featuresOf(y22, y11).catch((err) => {
            console.warn('[beats] no features:', String(err).slice(0, 200));
            return undefined;
        }),
    ]);
    const wall_s = (performance.now() - t0) / 1000;
    post({
        ...found,
        cpu_s: wall_s,
        duration_s: y22.length / SR,
        facts,
        ...(features && { features }),
        id,
        ok: true,
        type: 'result',
        wall_s,
    });
}

/** The grid's features a block at a time, so each GPU chunk's result is picked up in between. */
async function featuresOf(y22: Float32Array, y11: Float32Array): Promise<Features> {
    const g = featureSteps(y22, y11);
    let f: FeatureArrays;
    for (;;) {
        const r = g.next();
        if (r.done) {
            f = r.value;
            break;
        }
        await nextTurn();
    }
    const [hit_s, hit_t, low] = await Promise.all([pack(f.hit_s), pack(f.hit_t), pack(f.low)]);
    return { hit_s, hit_t, low, n11: f.n11, n22: f.n22, version: FEATURES };
}

// One at a time, in the order they came.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<WebBeatsRequest>) => {
    const m = e.data;
    if (m.type === 'init') {
        queue = init(m.modelUrl).catch((err) => post({ error: String(err), type: 'fatal' }));
        return;
    }
    queue = queue.then(async () => {
        try {
            if (!run) throw new Error('no session');
            await analyse(run, m.id, m.file);
        } catch (err) {
            post({ error: String(err).slice(0, 500), id: m.id, ok: false, type: 'result' });
        }
    });
};
