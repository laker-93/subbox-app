// Whether this browser should find beats itself (subbox pymix#430). Where it shouldn't, the
// server does, as it always has: nothing is shown and nothing is lost but time.

/** Under this the model, the GPU's copy and the page don't fit comfortably. Chrome only says. */
const MIN_MEMORY_GB = 8;

/**
 * One 30 s chunk may take this long, measured on the check loop (0.25 s on an M2's GPU). A
 * four-minute track is nine of them: ~30 s at the limit, where the server takes 1.5 minutes.
 */
export const MAX_CHUNK_MS = 3000;

interface Hints extends Navigator {
    connection?: { saveData?: boolean };
    deviceMemory?: number;
    gpu?: {
        requestAdapter(): Promise<null | {
            info?: { isFallbackAdapter?: boolean };
            isFallbackAdapter?: boolean;
        }>;
    };
    userAgentData?: { mobile?: boolean };
}

/** Why this browser leaves the beats to the server, or null if it can find them. */
export async function unsuitable(nav: Navigator = navigator): Promise<null | string> {
    const n = nav as Hints;
    // An iPad says it's a Mac, but no Mac has a touch screen.
    const mobile =
        n.userAgentData?.mobile ||
        /Android|iPhone|iPad|Mobile/i.test(n.userAgent) ||
        (/Macintosh/.test(n.userAgent) && n.maxTouchPoints > 1);
    if (mobile) return 'a phone or tablet';
    if (n.connection?.saveData) return 'data saver is on';
    if (n.deviceMemory !== undefined && n.deviceMemory < MIN_MEMORY_GB) return 'not enough memory';
    if (typeof CompressionStream === 'undefined') return 'an old browser';
    // Without WebGPU the model runs on one CPU thread (more need a cross-origin isolated page):
    // right, but ~11x slower on an M2 (42 s for a four-minute track, against 4), flat out.
    const adapter = await n.gpu?.requestAdapter().catch(() => null);
    if (!adapter) return 'no WebGPU';
    if (adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter) return 'WebGPU in software';
    return null;
}
