import { writeFileSync } from 'fs';
// The grid's audio features (src/main/features/core/beats/features.ts, subbox-workspace#119 phase 6).
//
//   tsx scripts/check-beats-features.ts                 self-checks on a synthetic click track
//   tsx scripts/check-beats-features.ts OUT_DIR FILE... writes each file's features as pymix receives
//                                                       them (OUT_DIR/NN.json), for the parity check
//                                                       against pymix's dsp.py (subbox-workspace
//                                                       scripts/qa/grid-e2e/runs/2026-12-10/wait-time/
//                                                       tools/features-parity.py: 32/32 same grids)
import assert from 'node:assert/strict';
import { join } from 'path';
import { inflateSync } from 'zlib';

import {
    decodeAt,
    features,
    featuresInterleaved,
    hits,
    HITS_SR,
    LOW_SR,
    lowFlux,
} from '../src/main/features/core/beats/features';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const FFMPEG = require('ffmpeg-static') as string;

function clicks(sr: number, seconds = 12, bpm = 120, start = 0.5): Float32Array {
    const y = new Float32Array(seconds * sr);
    for (let t = start; t < seconds; t += 60 / bpm) {
        const i = Math.round(t * sr);
        for (let k = 0; k < sr / 200; k++) y[i + k] += 0.8 * Math.cos((Math.PI * k) / (sr / 100));
    }
    return y;
}

async function selfCheck() {
    const y11 = clicks(LOW_SR),
        y22 = clicks(HITS_SR);
    const h = hits(y22);
    const beatsAt = Array.from({ length: 23 }, (_, i) => 0.5 + i * 0.5);
    for (const b of beatsAt)
        assert.ok(
            h.t.some((t) => Math.abs(t - b) <= 0.002),
            `no hit within 2 ms of the click at ${b}s`,
        );
    assert.equal(h.t.length, beatsAt.length, 'one hit per click');
    const low = lowFlux(y11);
    assert.equal(low.length, Math.floor(y11.length / 32) + 1, 'one flux value per 32 samples');
    const a = features(y22, y11),
        b = await featuresInterleaved(y22, y11);
    assert.deepEqual(a, b, 'the interleaved features are the same as the plain ones');
    const back = new Float32Array(new Uint8Array(inflateSync(Buffer.from(a.low, 'base64'))).buffer);
    assert.deepEqual(Array.from(back), Array.from(low), 'the wire form decodes back to the flux');
    console.log(
        'check:beats-features ok (hits on 23/23 clicks, flux length, interleaved == plain, wire round trip)',
    );
}

async function writeAll(out: string, files: string[]) {
    for (const [i, f] of files.entries()) {
        const [y22, y11] = await Promise.all([
            decodeAt(f, FFMPEG, HITS_SR, 1201),
            decodeAt(f, FFMPEG, LOW_SR, 1201),
        ]);
        const c0 = process.cpuUsage();
        const feats = features(y22, y11);
        const c = process.cpuUsage(c0);
        writeFileSync(
            join(out, `${String(i).padStart(2, '0')}.json`),
            JSON.stringify({ file: f, ...feats }),
        );
        console.log(
            `${f.split('/').pop()}: features ${((c.user + c.system) / 1e6).toFixed(2)} CPU-s, ` +
                `payload ${((feats.low.length + feats.hit_t.length + feats.hit_s.length) / 1024).toFixed(0)} KB`,
        );
    }
}

const [out, ...files] = process.argv.slice(2);
(out ? writeAll(out, files) : selfCheck()).catch((err) => {
    console.error(err);
    process.exit(1);
});
