// Client-side beat analysis (subbox-workspace#119): while an upload runs, the app finds each track's
// beats with the same model the server uses, so pymix's grid task skips its most expensive step.
// A 1,000-track library is analysed in about the time it takes to upload, not over hours on the
// server.
//
//   frontend.ts      decode -> log-mel -> Beat This! -> beats/downbeats (a port of pymix's beats.py)
//   worker.ts        the utilityProcess that holds an ONNX session
//   pool.ts          the workers, one queue, WebGPU falling back to CPU
//   upload-beats.ts  an upload's run: intent, analysis, batches to pymix
//
// Where it runs: Apple Silicon and Windows try WebGPU, then the CPU. Linux uses the CPU (the Linux
// onnxruntime-node build has no WebGPU). Intel Macs have no onnxruntime-node binary since 1.24, so
// they don't analyse; the server does, as for any track the client didn't send.
import axios from 'axios';
import { app, utilityProcess } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { FRONTEND, MODEL, MODEL_SHA256 } from './frontend';
import { BeatsPool, Fork } from './pool';
import { trackBeatsRun } from './progress';
import { BeatsTrack, runUploadBeats, UploadBeatsSummary } from './upload-beats';

import { withNetworkRetry } from '/@/main/features/core/sync/network-retry';
import { httpsAgent, PymixAuth, withPymixAuth } from '/@/main/features/core/sync/pymix-auth';

// The version ffmpeg-static 5.2.0 ships; recorded with the beats, not checked.
const FFMPEG_VERSION = '6.0';
const GIB = 1024 ** 3;

let pool: BeatsPool | null = null;

export function beatsSupported(): boolean {
    if (process.platform === 'darwin' && process.arch !== 'arm64') return false;
    return resolveAssets() !== null;
}

/** The bundled model and ffmpeg, or null where this build has none. */
export function resolveAssets(): null | { ffmpeg: string; model: string } {
    const model = modelPath();
    let ffmpeg: null | string = null;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fromPkg = require('ffmpeg-static') as null | string;
        // ffmpeg-static answers null on win32-arm64 (it has no build there); the x64 binary ships
        // in its place and runs under emulation.
        ffmpeg =
            fromPkg ??
            path.join(
                path.dirname(require.resolve('ffmpeg-static')),
                process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
            );
        // Spawned as a process, so it lives outside app.asar (electron-builder asarUnpack).
        ffmpeg = ffmpeg.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    } catch {
        return null;
    }
    if (!fs.existsSync(model) || !fs.existsSync(ffmpeg)) return null;
    return { ffmpeg, model };
}

/**
 * Analyse an upload's tracks and send pymix their beats, in the background. Never throws and
 * never holds up the upload: the promise is for logging.
 */
export function startUploadBeats(args: {
    onIntent?: (accepted: boolean) => void;
    pymixAuth: PymixAuth;
    pymixUrl: string;
    tracks: BeatsTrack[];
    watchPaths?: Record<string, string>;
}): Promise<null | UploadBeatsSummary> {
    if (!args.tracks.length) {
        console.log('[beats] no tracks to analyse');
        args.onIntent?.(false);
        return Promise.resolve(null);
    }
    const p = getPool();
    if (!p) {
        console.log(`[beats] not analysing ${args.tracks.length} track(s): ${unsupportedReason()}`);
        args.onIntent?.(false);
        return Promise.resolve(null);
    }
    const { pymixAuth, pymixUrl } = args;
    const t0 = Date.now();
    const onProgress = trackBeatsRun(args.tracks.length);
    return runUploadBeats({
        analyser: () => ({
            ep: p.ep,
            ffmpeg: FFMPEG_VERSION,
            frontend: FRONTEND,
            model: MODEL,
            model_sha256: MODEL_SHA256,
        }),
        onIntent: args.onIntent,
        onProgress,
        pool: p,
        post: async (route, body) =>
            (
                await withNetworkRetry(() =>
                    withPymixAuth(pymixAuth, (cookie) =>
                        axios.post(`${pymixUrl}${route}`, body, {
                            headers: { Cookie: cookie },
                            httpsAgent,
                            timeout: 60_000,
                        }),
                    ),
                )
            ).data,
        tracks: args.tracks,
        watchPaths: args.watchPaths,
    })
        .then((s) => {
            console.log(
                `[beats] ${args.tracks.length} track(s) in ${((Date.now() - t0) / 1000).toFixed(0)}s on ${p.ep}:`,
                s,
            );
            return s;
        })
        .catch((err) => {
            console.warn('[beats] run failed:', err);
            onProgress({ done: 0, finished: true, total: args.tracks.length });
            args.onIntent?.(false);
            return null;
        });
}

function getPool(): BeatsPool | null {
    if (pool) return pool;
    const assets = resolveAssets();
    if (!assets || !beatsSupported()) return null;
    const fork: Fork = (slot) => {
        const child = utilityProcess.fork(path.join(__dirname, 'beats-worker.js'), [], {
            serviceName: `beats-${slot}`,
            stdio: 'inherit',
        });
        return {
            kill: () => child.kill(),
            onExit: (cb) => child.on('exit', cb),
            onMessage: (cb) => child.on('message', cb),
            post: (m) => child.postMessage(m),
        };
    };
    pool = new BeatsPool({
        eps: process.platform === 'linux' ? ['cpu'] : ['webgpu', 'cpu'],
        ffmpeg: assets.ffmpeg,
        fork,
        model: assets.model,
        // The load test's settings (pool.ts): two on the GPU; two on the CPU of an 8 GB machine,
        // four on a bigger one.
        sizeFor: (ep) => (ep === 'webgpu' || os.totalmem() <= 8 * GIB ? 2 : 4),
    });
    app.on('will-quit', () => pool?.close());
    return pool;
}

function modelPath(): string {
    const file = path.join('models', 'beat-this-final0.onnx');
    if (app.isPackaged) return path.join(process.resourcesPath, file);
    // Unpackaged, the app path is the checkout under `pnpm dev` but out/main when Electron is
    // launched with the bundle's path (the QA drivers): the checkout is then two levels up.
    const fromApp = path.join(app.getAppPath(), file);
    return fs.existsSync(fromApp) ? fromApp : path.resolve(__dirname, '..', '..', file);
}

function unsupportedReason(): string {
    if (process.platform === 'darwin' && process.arch !== 'arm64') return 'Intel Mac';
    return `no model or ffmpeg in this build (${modelPath()})`;
}
