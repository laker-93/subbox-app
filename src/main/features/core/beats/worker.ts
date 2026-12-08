// The utilityProcess that runs Beat This! (subbox-workspace#119). One per pool slot; it holds one
// ONNX session (~400 MB on WebGPU, ~520 MB on CPU) and analyses one file at a time.
//
//   parent -> { type: 'init', ep, model, threads }    -> { type: 'ready', ep } | { type: 'fatal', error }
//   parent -> { type: 'job', id, path, ffmpeg }       -> { type: 'result', id, ok, ... }
//
// A WebGPU session that can't be created (no GPU, an old driver) is reported as fatal, and the
// pool starts this slot again on the CPU.
import * as ort from 'onnxruntime-node';

import type { WorkerReply, WorkerRequest } from './protocol';

import { analyse } from './frontend';

let session: null | ort.InferenceSession = null;
const post = (m: WorkerReply) => process.parentPort.postMessage(m);

process.parentPort.on('message', async (e: Electron.MessageEvent) => {
    const m = e.data as WorkerRequest;
    if (m.type === 'init') {
        try {
            session = await ort.InferenceSession.create(m.model, {
                // No arena: it holds the peak of every chunk shape for the life of the process.
                enableCpuMemArena: false,
                enableMemPattern: false,
                executionMode: 'sequential',
                executionProviders: [m.ep],
                graphOptimizationLevel: 'all',
                interOpNumThreads: 1,
                intraOpNumThreads: m.threads,
            });
            post({ ep: m.ep, type: 'ready' });
        } catch (err) {
            post({ error: String(err), type: 'fatal' });
        }
        return;
    }
    if (m.type === 'job') {
        if (!session) {
            post({ error: 'no session', id: m.id, ok: false, type: 'result' });
            return;
        }
        try {
            const r = await analyse(session, m.path, m.ffmpeg);
            post({ id: m.id, ok: true, type: 'result', ...r });
        } catch (err) {
            post({ error: String(err).slice(0, 500), id: m.id, ok: false, type: 'result' });
        }
    }
});
