import type { Features } from './features';

export type BeatsOutcome = (BeatsResult & { ok: true }) | { error: string; ok: false };

/** What one track's analysis gives, on the desktop or in the web player. */
export interface BeatsResult {
    beats: number[];
    cpu_s: number;
    downs: number[];
    /** The length of this decode: pymix uses the beats only if its own decode matches. */
    duration_s: number;
    /** The grid's audio features from the same decode (features.ts); absent if they failed. */
    features?: Features;
    wall_s: number;
}
