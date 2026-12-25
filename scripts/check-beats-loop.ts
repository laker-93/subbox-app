import fs from 'node:fs';
import * as ort from 'onnxruntime-node';

import { type RunChunk } from '../src/shared/beats/beat-this';
import { selfCheck } from '../src/shared/beats/self-check';

// The loop the web player checks a browser's GPU with before it trusts its beats
// (shared/beats/self-check.ts), on the desktop's runtime: the right model finds it, and one that
// answers with noise is turned away.
//
// Usage: pnpm run check:beats-loop    (needs models/beat-this-final0.onnx)

async function main() {
    const model = 'models/beat-this-final0.onnx';
    if (!fs.existsSync(model)) throw new Error(`no ${model}: pnpm run beats:fetch-model`);
    const sess = await ort.InferenceSession.create(model, { intraOpNumThreads: 4 });
    const run: RunChunk = async (spect, shape) => {
        const r = await sess.run({ spect: new ort.Tensor('float32', spect, [...shape]) });
        return { beat: r.beat.data as Float32Array, downbeat: r.downbeat.data as Float32Array };
    };
    const ms = await selfCheck(run);

    // A GPU whose results are 100 ms late, or nothing at all.
    const late: RunChunk = async (spect, shape) => {
        const { beat, downbeat } = await run(spect, shape);
        const shift = (x: Float32Array) =>
            new Float32Array(x.length).fill(-10).map((v, i) => x[i - 5] ?? v);
        return { beat: shift(beat), downbeat: shift(downbeat) };
    };
    const silent: RunChunk = async () => ({
        beat: new Float32Array(1500).fill(-10),
        downbeat: new Float32Array(1500).fill(-10),
    });
    for (const [name, broken] of Object.entries({ late, silent })) {
        const passed = await selfCheck(broken).then(
            () => true,
            () => false,
        );
        if (passed) throw new Error(`a ${name} GPU passed the check`);
    }
    console.log(
        `check-beats-loop ok (${ms.toFixed(0)} ms a chunk on the CPU; late and silent refused)`,
    );
}

main().then(
    () => process.exit(0),
    (err) => {
        console.error(err);
        process.exit(1);
    },
);
