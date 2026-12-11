// Put the Beat This! model (subbox-workspace#119) at models/beat-this-final0.onnx for the build,
// checked against the sha256 pymix accepts. The file is ~83 MB, so it isn't in git: it's an asset
// on the subbox-app pre-release v0.0.0-model.beat-this-final0 (a semver pre-release on a custom
// channel, so the in-app updater skips it).
//
//   pnpm run beats:fetch-model                            (from that release)
//   node scripts/beats/fetch-model.mjs <url-or-path>      (or BEATS_MODEL_SOURCE=...)
//
// The model is Beat This! final0 (MIT, CPJKU/beat_this) exported to ONNX by
// subbox-workspace-try scripts/analysis-poc/trials/2026-12-03-perf/onnx_export.py.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_SOURCE =
    'https://github.com/laker-93/subbox-app/releases/download/v0.0.0-model.beat-this-final0/beat-this-final0.onnx';
const SHA256 = 'ef65ff26f2876a5e0916320fe08f300299e7776951960d48d4035a8cb70ebf7d';
const dest = path.join(import.meta.dirname, '..', '..', 'models', 'beat-this-final0.onnx');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

if (fs.existsSync(dest) && sha(fs.readFileSync(dest)) === SHA256) {
    console.log(`${dest}: already there`);
    process.exit(0);
}
const source = process.argv[2] || process.env.BEATS_MODEL_SOURCE || DEFAULT_SOURCE;
const buf = /^https?:\/\//.test(source) ? await download(source) : fs.readFileSync(source);
const got = sha(buf);
if (got !== SHA256) {
    console.error(`${source}: sha256 ${got}, expected ${SHA256}`);
    process.exit(1);
}
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, buf);
console.log(`${dest}: written (${(buf.length / 1e6).toFixed(1)} MB)`);

async function download(url) {
    const res = await fetch(url);
    if (!res.ok) {
        console.error(`${url}: HTTP ${res.status}`);
        process.exit(1);
    }
    return Buffer.from(await res.arrayBuffer());
}
