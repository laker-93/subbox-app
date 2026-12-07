// SPIKE (subbox-workspace#119): run the load spike (src/main/features/core/beats/load.ts) over a matrix of analysis
// settings, each next to the same upload, and tabulate. Starts its own tus sink.
//   node load-run.mjs <tracks.json> <out dir> [duration_s] [mbit] [config names...]
// tracks.json: [{path, ...}] (the analysis queue; also the files uploaded). Runs `electron .` from the repo root,
// so build first (pnpm exec electron-vite build) and put the model in models/.
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const [tracksFile, outDir, dur = '240', mbit = '40', ...only] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
let paths = JSON.parse(fs.readFileSync(tracksFile)).map((t) => t.path);
let s = 7; paths = paths.map((p) => [(s = (s * 16807) % 2147483647), p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const C = {
  idle: { workers: 0, upload: false },
  upload: { workers: 0 },
  'cpu2': { ep: 'cpu', workers: 2 },
  'cpu4': { ep: 'cpu', workers: 4 },
  'cpu6': { ep: 'cpu', workers: 6 },
  'cpu4-bg': { ep: 'cpu', workers: 4, priority: 'background' },
  'cpu4-nice': { ep: 'cpu', workers: 4, priority: 'nice' },
  'gpu2': { ep: 'webgpu', workers: 2 },
  'gpu4': { ep: 'webgpu', workers: 4 },
  'gpu2-bg': { ep: 'webgpu', workers: 2, priority: 'background' },
};
const names = only.length ? only : Object.keys(C);
// keep the display awake: an idle display dims or sleeps, which halves the frame rate and skews power
if (process.platform === 'darwin') spawn('caffeinate', ['-d', '-i', '-w', String(process.pid)], { stdio: 'ignore' });
const sink = spawn(process.execPath, [path.join(here, 'tus-sink.mjs'), '1080', mbit], { stdio: 'inherit' });
const electron = path.join(root, 'node_modules/.bin/electron');
const rows = [];
for (const name of names) {
  const c = C[name];
  const job = { duration_s: Number(dur), ep: c.ep || 'cpu', paths, priority: c.priority || 'normal', threads: 1, workers: c.workers,
    upload: c.upload === false ? undefined : { concurrency: 3, files: paths, url: 'http://127.0.0.1:1080/files/' } };
  const jf = path.join(outDir, `${name}.job.json`), of = path.join(outDir, `${name}.json`);
  fs.writeFileSync(jf, JSON.stringify(job));
  console.error(`${new Date().toISOString()} ${name}`);
  spawnSync(electron, ['.', `--user-data-dir=${path.join(outDir, 'udd')}`], { cwd: root, env: { ...process.env, SUBBOX_BEATS_LOAD: jf, SUBBOX_BEATS_OUT: of }, stdio: 'inherit' });
  const r = JSON.parse(fs.readFileSync(of));
  const row = { name, tracks_per_h: r.analysis?.tracks_per_h, cpu_s_per_audio_min: r.analysis?.cpu_s_per_audio_min,
    fps: r.renderer?.fps, frame_p99: r.renderer?.frame_ms?.p99, janky: r.renderer?.janky_share, timer_p99: r.renderer?.timer_lag_ms?.p99,
    main_eld_p99: r.main_eld_ms?.p99, main_eld_max: r.main_eld_ms?.max, upload_mbit: r.upload?.mbit_s, upload_err: r.upload?.errors?.length,
    watts: r.power?.watts_mean, on_batt: r.power?.on_battery_all, beats_mb: r.memory?.beats_mb_max, total_mb: r.memory?.total_mb_max, fatal: r.fatal };
  rows.push(row); console.error(JSON.stringify(row));
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(rows, null, 1));
  await new Promise((res) => setTimeout(res, Number(process.env.COOL_MS ?? 30000))); // cool down between runs
}
sink.kill();
console.table(rows);
