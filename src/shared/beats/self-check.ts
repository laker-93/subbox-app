// Beat This! on a drum loop whose beats are known (the web player's worker, before any track): a
// GPU or driver that gets the model wrong would otherwise send wrong beats that look fine.
// scripts/check-beats-loop.ts holds the desktop's runtime to the same answer.
import { findBeats, logMel, type RunChunk, SR } from './beat-this';

const BEATS = 56,
    SPB = 0.5;

/** 28 s at 120 BPM from 0: a kick on 1 and 3, a snare on 2 and 4, a quiet hat on every beat. */
export function drumLoop(): Float32Array {
    const y = new Float32Array(BEATS * SPB * SR);
    let seed = 1;
    const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1;
    for (let b = 0; b < BEATS; b++) {
        const at = Math.round(b * SPB * SR);
        for (let i = 0; i < 0.15 * SR; i++) {
            const t = i / SR;
            const drum =
                b % 2
                    ? 0.4 * Math.exp(-t * 35) * (noise() + Math.sin(2 * Math.PI * 190 * t))
                    : 0.8 *
                      Math.exp(-t * 25) *
                      Math.sin(2 * Math.PI * (50 * t + 3 * (1 - Math.exp(-t * 40))));
            y[at + i] += drum + 0.05 * Math.exp(-t * 90) * noise();
        }
    }
    return y;
}

/** Throws unless the model finds the loop's beats. Returns one chunk's time in ms, warm. */
export async function selfCheck(run: RunChunk): Promise<number> {
    const spec = logMel(drumLoop());
    await findBeats(run, spec);
    const t0 = performance.now();
    const { beats } = await findBeats(run, spec);
    const ms = performance.now() - t0;
    // A beat lands on a 20 ms frame, so one frame either way is right.
    const right = beats.filter((t) => Math.abs(t - Math.round(t / SPB) * SPB) < 0.021).length;
    if (right < BEATS - 3 || beats.length > BEATS + 1)
        throw new Error(`${right} of ${beats.length} beats right, of ${BEATS} in the check loop`);
    return ms;
}
