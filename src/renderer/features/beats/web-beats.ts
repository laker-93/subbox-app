// Beats for a drag-and-drop upload in the web player (pymix#430), as the desktop app finds them
// for its uploads: the same model on the same decode, in a worker, while the files are sent. So
// pymix has a track's beats when it lands, and doesn't run Beat This! for minutes itself.
//
// pymix is told to wait for a track only once this browser has the model loaded and has checked
// it. If that never happens (a phone, no WebGPU, a slow GPU, a build without the model) nothing is
// sent, and the server finds the beats as before. A track that fails here is handed back at once,
// and so is everything left when the tab closes; pymix stops waiting for a silent tab after a few
// minutes whatever happens. Nothing here can fail or hold up an upload.
import { unsuitable } from './device';

import { pymixPost } from '/@/renderer/api/pymix/pymix-api';
import { urlConfig } from '/@/renderer/config/url-config';
// By its full path: the desktop build swaps this one for a stub (electron.vite.config.ts).
import { openEngine } from '/@/renderer/features/beats/engine';
import { useAuthStore } from '/@/renderer/store';
import { MODEL, MODEL_SHA256 } from '/@/shared/beats/model';
import { runUploadBeats } from '/@/shared/beats/upload-beats';

/** pymix accepts this front end by name (client_beats.ACCEPTED_ANALYSERS): a change to the
 *  decode or to what follows it needs a new one there. */
export const WEB_FRONTEND = 'subbox-web-logmel-1';
// What @ffmpeg/core 0.12.10 is built from; recorded with the beats, not checked.
const FFMPEG = '5.1.4-wasm';

// A request sent as the page closes may carry 64 KB; an id is ~40 bytes of JSON.
const MAX_BEACON_IDS = 1500;

const RETRY_DELAYS_MS = [2_000, 6_000, 20_000];

export interface WebBeatsRun {
    /** These files won't be uploaded after all: their beats aren't needed. */
    drop(subboxIds: string[]): void;
}

export function startWebBeats(files: Array<{ file: File; subboxId: string }>): WebBeatsRun {
    const dropped = new Set<string>();
    void run(files, dropped).catch((err) =>
        console.log(`[beats] left to the server: ${String(err).slice(0, 300)}`),
    );
    return { drop: (ids) => ids.forEach((id) => dropped.add(id)) };
}

/** A dropped connection or a server error is tried again; an answer (404, 403) is final. */
async function postWithRetry(path: string, body: unknown) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await pymixPost(path, body);
        } catch (err) {
            const status = (err as { response?: { status?: number } })?.response?.status;
            if ((status && status < 500) || attempt >= RETRY_DELAYS_MS.length) throw err;
            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
        }
    }
}

async function run(files: Array<{ file: File; subboxId: string }>, dropped: Set<string>) {
    const why = await unsuitable();
    if (why) throw new Error(why);
    const account = useAuthStore.getState().currentServer?.id;
    const engine = await openEngine();
    const byId = new Map(files.map((f) => [f.subboxId, f.file]));
    const facts = new Map<string, Awaited<ReturnType<typeof engine.analyse>>['facts']>();
    // What pymix waits for and hasn't had an answer about.
    const promised = new Set<string>();
    const handBack = () => {
        if (!promised.size) return;
        void fetch(`${urlConfig.pymix}/analysis/beats/release`, {
            body: JSON.stringify({ subbox_ids: [...promised].slice(0, MAX_BEACON_IDS) }),
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            method: 'POST',
        }).catch(() => {});
    };
    window.addEventListener('pagehide', handBack);
    try {
        const tracks = files
            .filter((f) => !dropped.has(f.subboxId))
            .map((f) => ({ path: f.subboxId, subboxId: f.subboxId }));
        const summary = await runUploadBeats({
            analyser: () => ({
                ep: 'webgpu',
                ffmpeg: FFMPEG,
                frontend: WEB_FRONTEND,
                model: MODEL,
                model_sha256: MODEL_SHA256,
            }),
            // The next file is always waiting in the worker, and no more than that is held up
            // when the user stops the upload.
            inFlight: 2,
            onIntent: (accepted) => {
                if (accepted) tracks.forEach((t) => promised.add(t.subboxId));
            },
            onSent: (ids) => ids.forEach((id) => promised.delete(id)),
            // A track is known here by its id: a browser has no path for a dropped file.
            pool: {
                analyse: async (id) => {
                    const file = byId.get(id);
                    if (!file || dropped.has(id)) return { error: 'not uploaded', ok: false };
                    const r = await engine.analyse(file);
                    facts.set(id, r.facts);
                    return r;
                },
            },
            post: (path, body) => {
                // The session is a cookie, so after a change of account it is someone else's.
                if (useAuthStore.getState().currentServer?.id !== account)
                    return Promise.reject(new Error('signed out'));
                return postWithRetry(path, body);
            },
            probe: async (id) => facts.get(id) ?? null,
            releaseAtOnce: true,
            tracks,
        });
        console.log(`[beats] ${tracks.length} track(s):`, summary);
    } finally {
        window.removeEventListener('pagehide', handBack);
        engine.close();
    }
}
