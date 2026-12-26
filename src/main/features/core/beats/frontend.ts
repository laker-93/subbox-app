import type { BeatsResult } from '/@/shared/beats/result';

// Beat This! final0 on the user's machine (subbox-workspace#119): ffmpeg decode -> log-mel -> chunked
// inference (keep_first) -> peaks -> downbeats snapped to beats. Everything after the decode is
// shared/beats/beat-this.ts, a port of pymix's beats.py; this file is the ffmpeg decode and the
// onnxruntime-node session. pymix accepts these beats
// only from this front end ("subbox-js-logmel-1") and this model file (MODEL_SHA256), so a change
// to either needs a new name here and on pymix's allow-list (client_beats.ACCEPTED_ANALYSERS).
//
// Measured against the worker's own decode and torch model (subbox-workspace-try
// trials/2026-12-06-decode-parity): the same sample count on every file, and the same beats on
// 333 of 334.
import { spawn } from 'child_process';
import * as ort from 'onnxruntime-node';

import { decodeAt, featuresInterleaved, LOW_SR } from './features';

import { findBeats, logMel, type RunChunk, SR } from '/@/shared/beats/beat-this';

export const MAX_DECODE_S = 1201;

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

const runOn =
    (sess: ort.InferenceSession): RunChunk =>
    async (spect, shape) => {
        const r = await sess.run({ spect: new ort.Tensor('float32', spect, [...shape]) });
        return { beat: r.beat.data as Float32Array, downbeat: r.downbeat.data as Float32Array };
    };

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
    const [found, feats] = await Promise.all([
        findBeats(runOn(sess), spec),
        low
            ? featuresInterleaved(y, low).catch((err) => {
                  console.warn(`[beats] ${path}: no features: ${String(err).slice(0, 200)}`);
                  return undefined;
              })
            : Promise.resolve(undefined),
    ]);
    const c = process.cpuUsage(c0);
    return {
        beats: found.beats,
        cpu_s: (c.user + c.system) / 1e6,
        downs: found.downs,
        duration_s: y.length / SR,
        features: feats,
        wall_s: (performance.now() - t0) / 1000,
    };
}
