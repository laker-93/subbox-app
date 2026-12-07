// SPIKE (subbox-workspace#119): run Beat This! in a utilityProcess from the packaged app, headless.
//   SUBBOX_BEATS_SPIKE=<job.json> SUBBOX_BEATS_OUT=<out.json> <app binary>
// job.json: { paths: string[], ep?: 'cpu' | 'webgpu', threads?: number, workers?: number }
// Writes every worker's messages to OUT and quits; never opens a window.
import { app, utilityProcess } from 'electron';
import fs from 'fs';
import path from 'path';

export const beatsSpikeRequested = () => Boolean(process.env.SUBBOX_BEATS_SPIKE);

export function resolveAssets() {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fromPkg = require('ffmpeg-static') as null | string;
    // ffmpeg-static answers null on win32-arm64 (no build); the x64 binary ships there and runs under emulation
    const ffmpeg = unpacked(
        fromPkg ??
            path.join(
                path.dirname(require.resolve('ffmpeg-static')),
                process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
            ),
    );
    const model = app.isPackaged
        ? path.join(process.resourcesPath, 'models', 'beat-this-final0.onnx')
        : path.join(app.getAppPath(), 'models', 'beat-this-final0.onnx');
    return { ffmpeg, model };
}

export function runBeatsSpike() {
    run().catch((err) => {
        fs.writeFileSync(
            process.env.SUBBOX_BEATS_OUT ||
                path.join(app.getPath('temp'), 'subbox-beats-spike.json'),
            JSON.stringify([{ fatal: `spike: ${String(err)}` }]),
        );
        app.exit(1);
    });
}

async function run() {
    const job = JSON.parse(fs.readFileSync(process.env.SUBBOX_BEATS_SPIKE as string, 'utf8'));
    const out =
        process.env.SUBBOX_BEATS_OUT || path.join(app.getPath('temp'), 'subbox-beats-spike.json');
    const { ffmpeg, model } = resolveAssets();
    const workers: number = job.workers || 1;
    const shards: string[][] = [...Array(workers)].map(() => []);
    (job.paths as string[]).forEach((p, i) => shards[i % workers].push(p));
    const t0 = Date.now();
    const log: any[] = [
        {
            arch: process.arch,
            electron: process.versions.electron,
            ffmpeg,
            model,
            packaged: app.isPackaged,
            platform: process.platform,
        },
    ];
    await Promise.all(
        shards.map(
            (paths, w) =>
                new Promise<void>((resolve) => {
                    const child = utilityProcess.fork(path.join(__dirname, 'beats-worker.js'), [], {
                        serviceName: `beats-${w}`,
                        stdio: 'inherit',
                    });
                    child.on('message', (m) => {
                        log.push({ worker: w, ...m });
                        if (m.done || m.fatal) {
                            child.kill();
                            resolve();
                        }
                    });
                    child.on('exit', () => resolve());
                    child.postMessage({
                        ep: job.ep || 'cpu',
                        ffmpeg,
                        model,
                        paths,
                        threads: job.threads || 1,
                    });
                }),
        ),
    );
    log.push({ wall_s: (Date.now() - t0) / 1000 });
    fs.writeFileSync(out, JSON.stringify(log));
    app.exit(0);
}

function unpacked(p: string) {
    return p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}
