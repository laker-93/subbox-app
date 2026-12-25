import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as ort from 'onnxruntime-node';

import { analyse } from '../src/main/features/core/beats/frontend';
import { MODEL_SHA256 } from '../src/shared/beats/model';

// The beats front end (subbox-workspace#119) on real tracks, against reference beats from the
// torch model on the worker's decode (the format of subbox-workspace-try trials/2026-12-04-ortnode
// tracks.json: [{name, path, beats, downs}]). The beats must be identical: pymix uses them in
// place of its own. One track in ~300 differs by a single beat whose logit sits on the threshold
// (trials/2026-12-06-decode-parity), so the check allows that one.
//
// Usage: npx tsx --import ./scripts/renderer-alias.mjs scripts/check-beats-frontend.ts <tracks.json> [n=20] [ep=cpu]
// Needs models/beat-this-final0.onnx and the tracks on disk.

async function main(): Promise<void> {
    const [refPath, nArg, epArg] = process.argv.slice(2);
    if (!refPath) throw new Error('usage: check-beats-frontend.ts <tracks.json> [n] [ep]');
    const model = 'models/beat-this-final0.onnx';
    const sha = (await import('node:crypto'))
        .createHash('sha256')
        .update(fs.readFileSync(model))
        .digest('hex');
    assert.equal(sha, MODEL_SHA256, 'the model on disk is not the one pymix accepts');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ffmpeg = require('ffmpeg-static') as string;
    const ref: Array<{ beats: number[]; downs: number[]; name: string; path: string }> = JSON.parse(
        fs.readFileSync(refPath, 'utf8'),
    ).filter((t: { path: string }) => fs.existsSync(t.path));
    const n = Math.min(Number(nArg || 20), ref.length);
    // Spread over the list, not its first n (it's sorted by name).
    const picks = [...Array(n)].map((_, i) => ref[Math.floor((i * ref.length) / n)]);
    const sess = await ort.InferenceSession.create(model, {
        enableCpuMemArena: false,
        executionProviders: [epArg || 'cpu'],
        graphOptimizationLevel: 'all',
        intraOpNumThreads: 4,
    });
    const same = (a: number[], b: number[]) =>
        a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
    let identical = 0;
    const off: string[] = [];
    for (const t of picks) {
        const r = await analyse(sess, t.path, ffmpeg);
        if (same(r.beats, t.beats) && same(r.downs, t.downs)) identical++;
        else
            off.push(
                `${t.name}: beats ${r.beats.length} vs ${t.beats.length}, downs ${r.downs.length} vs ${t.downs.length}`,
            );
        // What pymix checks on arrival (client_beats.check).
        assert.ok(
            r.beats.every((b, i) => b >= 0 && b <= r.duration_s && (i === 0 || b > r.beats[i - 1])),
        );
        assert.ok(r.downs.every((d) => r.beats.includes(d)));
    }
    console.log(`${identical}/${n} identical to the reference`);
    for (const o of off) console.log(`  differs: ${o}`);
    assert.ok(
        off.length <= Math.max(1, Math.floor(n / 100)),
        'more tracks differ than the parity trial allows',
    );
    console.log('check-beats-frontend: passed');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
