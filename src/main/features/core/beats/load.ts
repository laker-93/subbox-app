import { execFile, spawn } from 'child_process';
// SPIKE (subbox-workspace#119): load on the user's machine while beats analysis runs next to an upload.
//   SUBBOX_BEATS_LOAD=<job.json> SUBBOX_BEATS_OUT=<out.json> <app>
// job.json: { paths, ep: 'cpu'|'webgpu', workers (0 = no analysis), threads?, priority?: 'normal'|'nice'|'background',
//             duration_s, upload?: { url, files, concurrency }, window?: boolean }
// For duration_s it runs, all at once: the analysis workers (utilityProcess, as in ./index.ts), tus uploads shaped like
// the real ones (sync/tus-upload.ts: 5 MB chunks, N at a time) to a local sink, and a window that draws a waveform and
// scrolls a list every frame. Every 2 s it samples app.getAppMetrics() and the battery's instant power.
import { app, BrowserWindow, utilityProcess } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { monitorEventLoopDelay } from 'perf_hooks';
import * as tus from 'tus-js-client';

import { resolveAssets } from '.';

type Job = {
    duration_s: number;
    ep: string;
    paths: string[];
    priority?: string;
    threads?: number;
    upload?: { concurrency: number; files: string[]; url: string };
    window?: boolean;
    workers: number;
};

export const beatsLoadRequested = () => Boolean(process.env.SUBBOX_BEATS_LOAD);

export function lowerPriority(pid: number | undefined, priority?: string) {
    if (!pid || !priority || priority === 'normal') return;
    try {
        if (priority === 'background' && process.platform === 'darwin')
            spawn('taskpolicy', ['-b', '-p', String(pid)]);
        else os.setPriority(pid, priority === 'nice' ? 19 : os.constants.priority.PRIORITY_LOW);
    } catch {
        /* best effort */
    }
}

const PAGE = `<!doctype html><html><body style="margin:0;font:12px sans-serif;background:#111;color:#ddd">
<canvas id=c width=900 height=160></canvas><div id=l style="height:300px;overflow:auto"></div><script>
const c=document.getElementById('c'),g=c.getContext('2d'),l=document.getElementById('l');
for(let i=0;i<3000;i++){const d=document.createElement('div');d.textContent='Track '+i+' - Artist '+(i*7%113)+' - '+(120+i%10)+' BPM';l.appendChild(d);}
const W=new Float32Array(400000).map((_,i)=>Math.sin(i/37)*Math.sin(i/1300));
window.__frames=[];window.__lag=[];let last=performance.now(),off=0;
function f(t){__frames.push(t-last);last=t;off=(off+600)%(W.length-2000);
g.fillStyle='#111';g.fillRect(0,0,900,160);g.strokeStyle='#4af';g.beginPath();
for(let x=0;x<900;x++){const m=Math.max(Math.abs(W[off+x*2]),Math.abs(W[off+x*2+1]));g.moveTo(x,80-m*70);g.lineTo(x,80+m*70);}
g.stroke();l.scrollTop=(l.scrollTop+3)%(l.scrollHeight-300);requestAnimationFrame(f);}
requestAnimationFrame(f);
(function tick(){const s=performance.now();setTimeout(()=>{__lag.push(performance.now()-s);setTimeout(tick,50);},0);})();
</script></body></html>`;

function battery(): Promise<null | { ext: boolean; watts: number }> {
    if (process.platform !== 'darwin') return Promise.resolve(null);
    return new Promise((res) =>
        execFile('ioreg', ['-rn', 'AppleSmartBattery'], (err, out) => {
            if (err) return res(null);
            const get = (k: string) => out.match(new RegExp(`"${k}" = (\\S+)`))?.[1];
            let a = BigInt(get('InstantAmperage') ?? '0');
            if (a > 2n ** 63n) a -= 2n ** 64n;
            res({
                ext: get('ExternalConnected') === 'Yes',
                watts: (-Number(a) * Number(get('Voltage') ?? 0)) / 1e6,
            });
        }),
    );
}

const q = (xs: number[], p: number) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2);
};

export function runBeatsLoad() {
    run().catch((err) => {
        fs.writeFileSync(
            process.env.SUBBOX_BEATS_OUT as string,
            JSON.stringify({ fatal: `load: ${String(err)}` }),
        );
        app.exit(1);
    });
}

async function run() {
    const job: Job = JSON.parse(fs.readFileSync(process.env.SUBBOX_BEATS_LOAD as string, 'utf8'));
    const out = process.env.SUBBOX_BEATS_OUT as string;
    const { ffmpeg, model } = resolveAssets();
    const end = Date.now() + job.duration_s * 1000;
    const res: any = {
        cores: os.cpus().length,
        job: {
            ...job,
            paths: job.paths.length,
            upload: job.upload && { ...job.upload, files: job.upload.files.length },
        },
    };

    // ---- renderer
    let win: BrowserWindow | null = null;
    if (job.window !== false) {
        win = new BrowserWindow({
            alwaysOnTop: true,
            height: 500,
            show: true,
            webPreferences: { backgroundThrottling: false },
            width: 920,
            x: 40,
            y: 40,
        });
        await win.loadURL('data:text/html;base64,' + Buffer.from(PAGE).toString('base64'));
    }

    // ---- main-process event loop
    const eld = monitorEventLoopDelay({ resolution: 1 });
    eld.enable();

    // ---- sampler
    const samples: any[] = [];
    const t0 = Date.now();
    const sampler = setInterval(async () => {
        const m = app.getAppMetrics();
        const by: Record<string, { cpu: number; mem_mb: number }> = {};
        for (const p of m) {
            // the beats workers are the app's only node.mojom.NodeService utility processes
            const ours =
                p.type === 'Utility' &&
                (p.name?.startsWith('beats-') || p.serviceName === 'node.mojom.NodeService');
            const key = ours
                ? 'beats'
                : p.type === 'Utility'
                  ? (p.serviceName ?? 'Utility')
                  : p.type;
            by[key] ??= { cpu: 0, mem_mb: 0 };
            by[key].cpu += p.cpu.percentCPUUsage;
            by[key].mem_mb += p.memory.workingSetSize / 1024;
        }
        samples.push({
            battery: await battery(),
            by,
            mem_mb: Object.values(by).reduce((s, v) => s + v.mem_mb, 0),
            t: (Date.now() - t0) / 1000,
        });
    }, 2000);

    // ---- analysis
    const tracks: any[] = [];
    const workerInfo: any[] = [];
    const children: Electron.UtilityProcess[] = [];
    for (let w = 0; w < job.workers; w++) {
        const paths = job.paths.filter((_, i) => i % job.workers === w);
        const child = utilityProcess.fork(path.join(__dirname, 'beats-worker.js'), [], {
            serviceName: `beats-${w}`,
            stdio: 'inherit',
        });
        children.push(child);
        child.on('spawn', () => lowerPriority(child.pid, job.priority));
        child.on('message', (m) => {
            if (m.path && Date.now() <= end)
                tracks.push({ worker: w, ...m, beats: undefined, downs: undefined });
            else if (m.session_s !== undefined || m.fatal || m.done)
                workerInfo.push({ worker: w, ...m });
        });
        child.postMessage({
            ep: job.ep,
            ffmpeg,
            model,
            paths,
            priority: job.priority,
            threads: job.threads || 1,
        });
    }

    // ---- upload
    const up = { bytes: 0, errors: [] as string[], files: 0, series: [] as number[][] };
    const uploads: tus.Upload[] = [];
    if (job.upload) {
        const { concurrency, files, url } = job.upload;
        let next = 0;
        const lane = () => {
            if (Date.now() > end) return;
            const f = files[next++ % files.length];
            const u = new tus.Upload(fs.createReadStream(f), {
                chunkSize: 5 * 1024 * 1024,
                endpoint: url,
                metadata: { filename: path.basename(f) },
                onChunkComplete: (n) => {
                    up.bytes += n;
                    up.series.push([(Date.now() - t0) / 1000, up.bytes]);
                },
                onError: (e) => {
                    up.errors.push(String(e).slice(0, 200));
                    setTimeout(lane, 1000);
                },
                onSuccess: () => {
                    up.files++;
                    lane();
                },
                retryDelays: [0, 1000],
                uploadSize: fs.statSync(f).size,
            });
            uploads.push(u);
            u.start();
        };
        for (let i = 0; i < concurrency; i++) lane();
    }

    await new Promise((r) => setTimeout(r, job.duration_s * 1000));
    clearInterval(sampler);
    eld.disable();
    for (const u of uploads) u.abort().catch(() => {});
    for (const c of children) c.kill();

    if (win) {
        const { frames, lag } = await win.webContents.executeJavaScript(
            '({frames: __frames.slice(5), lag: __lag.slice(2)})',
        );
        const med = q(frames, 0.5) ?? 0;
        res.renderer = {
            fps: +(frames.length / job.duration_s).toFixed(1),
            frame_ms: { max: q(frames, 1), p50: med, p95: q(frames, 0.95), p99: q(frames, 0.99) },
            frames: frames.length,
            janky_share: +(
                frames.filter((x: number) => x > 1.5 * med).length / Math.max(1, frames.length)
            ).toFixed(4),
            timer_lag_ms: { max: q(lag, 1), p50: q(lag, 0.5), p99: q(lag, 0.99) },
        };
    }
    const ok = tracks.filter((t) => t.ok);
    const audioMin = ok.reduce((s, t) => s + t.dur, 0) / 60;
    res.analysis = {
        audio_min: +audioMin.toFixed(1),
        cpu_s_per_audio_min: audioMin
            ? +(ok.reduce((s, t) => s + t.cpu_s, 0) / audioMin).toFixed(2)
            : null,
        errors: tracks
            .filter((t) => !t.ok)
            .map((t) => t.err)
            .slice(0, 5),
        tracks: ok.length,
        // throughput at the library's mean track length (4.94 min), so short and long tracks finishing don't skew it
        tracks_per_h: +((audioMin / 4.94) * (3600 / job.duration_s)).toFixed(0),
        workers: workerInfo,
    };
    res.main_eld_ms = {
        max: +(eld.max / 1e6).toFixed(1),
        p50: +(eld.percentile(50) / 1e6).toFixed(1),
        p99: +(eld.percentile(99) / 1e6).toFixed(1),
    };
    const steady = up.series.filter(([t]) => t > 10);
    res.upload = job.upload && {
        errors: up.errors.slice(0, 5),
        files: up.files,
        mbit_s:
            steady.length > 1
                ? +(
                      (8 * (steady.at(-1)![1] - steady[0][1])) /
                      1e6 /
                      (steady.at(-1)![0] - steady[0][0])
                  ).toFixed(1)
                : null,
    };
    const bat = samples.map((s) => s.battery).filter(Boolean);
    const avg = (xs: number[]) =>
        xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : null;
    res.power = {
        on_battery_all: bat.every((b) => !b.ext),
        watts_mean: avg(bat.map((b) => b.watts)),
    };
    res.memory = {
        beats_mb_max: q(
            samples.map((s) => s.by.beats?.mem_mb ?? 0),
            1,
        ),
        total_mb_max: q(
            samples.map((s) => s.mem_mb),
            1,
        ),
    };
    res.cpu_pct_mean = Object.fromEntries(
        [...new Set(samples.flatMap((s) => Object.keys(s.by)))].map((k) => [
            k,
            avg(samples.map((s) => s.by[k]?.cpu ?? 0)),
        ]),
    );
    res.samples = samples;
    fs.writeFileSync(out, JSON.stringify(res));
    app.exit(0);
}
