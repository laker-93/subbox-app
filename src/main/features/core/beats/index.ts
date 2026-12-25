// Client-side beat analysis (subbox-workspace#119): while an upload runs, the app finds each track's
// beats with the same model the server uses, so pymix's grid task skips its most expensive step.
// A 1,000-track library is analysed in about the time it takes to upload, not over hours on the
// server.
//
//   frontend.ts      decode -> log-mel -> Beat This! -> beats/downbeats (a port of pymix's beats.py)
//   worker.ts        the utilityProcess that holds an ONNX session
//   pool.ts          the workers, one queue, WebGPU falling back to CPU
//   shared/beats/upload-beats.ts  an upload's run: intent, analysis, batches to pymix
//
// Where it runs: Apple Silicon and Windows try WebGPU, then the CPU. Linux uses the CPU (the Linux
// onnxruntime-node build has no WebGPU). Intel Macs have no onnxruntime-node binary since 1.24, so
// they don't analyse; the server does, as for any track the client didn't send.
import axios from 'axios';
import { randomUUID } from 'crypto';
import { app, utilityProcess } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { FRONTEND, MODEL, MODEL_SHA256 } from './analyser';
import { probeFacts } from './file-facts';
import { BeatsPool, Fork } from './pool';
import { trackBeatsRun } from './progress';

import { withNetworkRetry } from '/@/main/features/core/sync/network-retry';
import {
    createPymixAuth,
    httpsAgent,
    PymixAuth,
    withPymixAuth,
} from '/@/main/features/core/sync/pymix-auth';
import { BeatsTrack, runUploadBeats, UploadBeatsSummary } from '/@/shared/beats/upload-beats';

// The version ffmpeg-static 5.2.0 ships; recorded with the beats, not checked.
const FFMPEG_VERSION = '6.0';
const GIB = 1024 ** 3;

let pool: BeatsPool | null = null;

/**
 * Analyse an upload's tracks and send pymix their beats, in the background. Never throws and
 * never holds up the upload: the promise is for logging.
 */
/** Who the beats are for, so a run cut short by a quit can log in again and resume. */
export interface BeatsAccount {
    serverId?: string;
    username?: string;
}

interface SavedRun {
    account: BeatsAccount;
    id: string;
    pymixUrl: string;
    tracks: BeatsTrack[];
}

export function beatsSupported(): boolean {
    if (process.platform === 'darwin' && process.arch !== 'arm64') return false;
    return resolveAssets() !== null;
}

// ── Runs that outlive the app (subbox-workspace#119) ──────────────────────────────────────
//
// pymix holds an upload's grid tasks for the beats the app promised, for up to an hour. A quit
// mid-run used to leave the rest to the server's own, slower, analysis. Each run's tracks that
// pymix has no answer for yet are kept in userData/beats-runs.json, and the next start picks
// them up again (resumeBeatsRuns), after a short wait so the app has settled.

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

const RESUME_AFTER_MS = 15_000;
const runsFile = () => path.join(app.getPath('userData'), 'beats-runs.json');

const readRuns = (): SavedRun[] => {
    try {
        return JSON.parse(fs.readFileSync(runsFile(), 'utf8')) as SavedRun[];
    } catch {
        return [];
    }
};

const writeRuns = (runs: SavedRun[]) => {
    try {
        if (runs.length) fs.writeFileSync(runsFile(), JSON.stringify(runs));
        else fs.rmSync(runsFile(), { force: true });
    } catch (err) {
        console.warn('[beats] could not save the runs to resume:', String(err));
    }
};

const saveRun = (run: SavedRun) => writeRuns([...readRuns().filter((r) => r.id !== run.id), run]);

const dropRun = (id: string) => writeRuns(readRuns().filter((r) => r.id !== id));

// The runs this session started. The file holds them too while they go, so the resume below
// must tell them from the runs a quit cut short: it fires 15 s after the start, and an upload
// begun before then (a Rekordbox upload straight after logging in) used to be "resumed" as a
// second run of the same tracks while its own run was still going. Every track was analysed
// twice, and the copy was still finding beats after the import was done, so the quit prompt
// came up for it (subbox-workspace#119, prod 2026-12-11).
const liveRuns = new Map<string, SavedRun>();

/** Pick up the runs a quit cut short. Called once, when the app starts. */
export function resumeBeatsRuns(): void {
    const all = readRuns();
    const saved = all.filter((r) => !liveRuns.has(r.id));
    if (!saved.length) return;
    writeRuns(all.filter((r) => liveRuns.has(r.id)));
    // A track a live run already has (the same upload started again) is that run's.
    const live = new Set([...liveRuns.values()].flatMap((r) => r.tracks.map((t) => t.subboxId)));
    for (const run of saved) {
        const tracks = run.tracks.filter((t) => !live.has(t.subboxId) && fs.existsSync(t.path));
        if (!tracks.length) continue;
        console.log(`[beats] resuming ${tracks.length} track(s) a quit cut short`);
        void startUploadBeats({
            account: run.account,
            pymixAuth: createPymixAuth({ pymixUrl: run.pymixUrl, ...run.account }),
            pymixUrl: run.pymixUrl,
            tracks,
        });
    }
}

app.whenReady()
    .then(() => setTimeout(resumeBeatsRuns, RESUME_AFTER_MS))
    .catch(() => {});

export function startUploadBeats(args: {
    /** Who it's for; with it, a run cut short by a quit resumes at the next start. */
    account?: BeatsAccount;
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
    const ffmpeg = resolveAssets()?.ffmpeg;
    const t0 = Date.now();
    const onProgress = trackBeatsRun(args.tracks.length);
    // The tracks pymix has no answer for yet, kept on disk while the run goes.
    const saved: null | SavedRun = args.account
        ? { account: args.account, id: randomUUID(), pymixUrl, tracks: [...args.tracks] }
        : null;
    if (saved) {
        liveRuns.set(saved.id, saved);
        saveRun(saved);
    }
    const onSent = (ids: string[]) => {
        if (!saved) return;
        const done = new Set(ids);
        saved.tracks = saved.tracks.filter((t) => !done.has(t.subboxId));
        if (saved.tracks.length) saveRun(saved);
        else dropRun(saved.id);
    };
    const settle = () => {
        if (saved) liveRuns.delete(saved.id);
    };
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
        onSent,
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
        probe: ffmpeg ? (file) => probeFacts(ffmpeg, file) : undefined,
        tracks: args.tracks,
        watchPaths: args.watchPaths,
    })
        .then((s) => {
            settle();
            // Finished, or stopped for good (pymix refused or is too old): nothing to resume.
            // Only an unreachable pymix leaves the rest for the next start.
            if (saved && s.stopped !== 'unreachable') dropRun(saved.id);
            console.log(
                `[beats] ${args.tracks.length} track(s) in ${((Date.now() - t0) / 1000).toFixed(0)}s on ${p.ep}:`,
                s,
            );
            return s;
        })
        .catch((err) => {
            settle();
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
