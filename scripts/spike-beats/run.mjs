// node scripts/spike-beats/run.mjs <app exe> <tracks dir> <out dir> <ep...>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const [exe, dir, outDir, ...eps] = process.argv.slice(2);
const ref = JSON.parse(fs.readFileSync(new URL('./cc-reference.json', import.meta.url)));
fs.mkdirSync(outDir, { recursive: true });
for (const name of Object.keys(ref)) {
    const h = createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex');
    if (h !== ref[name].sha256) throw new Error(`${name}: sha256 ${h} != reference`);
}
const share = (a, b) => {
    if (!a.length || !b.length) return a.length === b.length ? 1 : 0;
    let ok = 0;
    for (const x of a) if (b.some((y) => Math.abs(x - y) <= 0.0201)) ok++;
    return ok / a.length;
};
const summary = [];
for (const ep of eps) {
    const job = path.join(outDir, `job-${ep}.json`), out = path.join(outDir, `out-${ep}.json`);
    fs.writeFileSync(job, JSON.stringify({ ep, paths: Object.keys(ref).map((n) => path.join(dir, n)), workers: 1 }));
    const t0 = Date.now();
    const r = spawnSync(exe, ['--user-data-dir=' + path.join(outDir, 'udd')], {
        encoding: 'utf8', env: { ...process.env, SUBBOX_BEATS_OUT: out, SUBBOX_BEATS_SPIKE: job }, timeout: 20 * 60 * 1000,
    });
    fs.writeFileSync(path.join(outDir, `stderr-${ep}.txt`), `${r.stdout}\n----\n${r.stderr}`);
    const row = { ep, exit: r.status, wall_s: (Date.now() - t0) / 1000, ep_removed: /removing requested execution provider/i.test(r.stderr + r.stdout) };
    if (fs.existsSync(out)) {
        const log = JSON.parse(fs.readFileSync(out, 'utf8'));
        const tr = log.filter((m) => m.path);
        const ok = tr.filter((m) => m.ok);
        const audioMin = ok.reduce((s, m) => s + m.dur, 0) / 60;
        Object.assign(row, {
            fatal: log.find((m) => m.fatal)?.fatal,
            tracks: tr.length, ok: ok.length, errors: tr.filter((m) => !m.ok).map((m) => m.err.slice(0, 200)),
            identical: ok.filter((m) => { const t = ref[path.basename(m.path)]; return m.beats.length === t.beats.length && m.beats.every((x, i) => Math.abs(x - t.beats[i]) < 1e-6) && m.downs.length === t.downs.length && m.downs.every((x, i) => Math.abs(x - t.downs[i]) < 1e-6); }).length,
            worst_share: Math.min(...ok.map((m) => { const t = ref[path.basename(m.path)]; return Math.min(share(m.beats, t.beats), share(t.beats, m.beats), share(m.downs, t.downs), share(t.downs, m.downs)); })),
            cpu_s_per_audio_min: +(ok.reduce((s, m) => s + m.cpu_s, 0) / audioMin).toFixed(2),
            tracks_per_h: +(ok.length / ok.reduce((s, m) => s + m.wall_s, 0) * 3600).toFixed(0),
            maxrss_mb: log.find((m) => m.maxrss_mb)?.maxrss_mb, session_s: log.find((m) => m.session_s)?.session_s,
            info: log[0],
        });
    }
    summary.push(row);
    console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 1));
