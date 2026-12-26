// Beats for an upload's tracks, sent to pymix as they're found (subbox-workspace#119).
//
//   1. POST /analysis/beats/intent with every track's subbox_id: pymix holds those tracks' grid
//      tasks for the beats instead of running Beat This! itself.
//   2. Analyse the tracks in upload order, a few at a time, in the beats pool.
//   3. POST /analysis/beats as results come in: the first track on its own, then whatever
//      finished while the previous call was out (at most BATCH a call). pymix releases a grid
//      task as soon as its beats arrive, so the server starts on the first tracks while the
//      rest are still being analysed. Each call also tells pymix the client is still at it,
//      so the tracks it hasn't sent yet keep waiting. Each track carries its grid features
//      too (features.ts), when they were found, so pymix decodes nothing for it.
//
// Nothing here can fail an upload. A pymix from before this answers 404 and the run stops; a
// track that can't be decoded is handed back at the end (POST /analysis/beats/release), so the
// server finds its beats now rather than when its deadline passes; a batch that can't be sent is
// analysed on the server once its deadline passes, as every track was before.
//
// Shared by the desktop app (main/features/core/beats) and the web player
// (renderer/features/beats). Free of electron and node imports (the pool and the HTTP call are injected) so
// scripts/check-upload-beats.ts can drive it.
import type { Features } from './features';
import type { FileFacts } from './file-facts';
import type { BeatsOutcome } from './result';

export interface Analyser {
    ep: null | string;
    ffmpeg: string;
    frontend: string;
    model: string;
    model_sha256: string;
}

export interface BeatsTrack {
    grid?: GridHint;
    path: string;
    subboxId: string;
}

/** One anchor of a grid as pymix stores it (pymix model/beatgrid.py BeatgridMarker). */
export interface GridAnchorWire {
    battito?: number;
    beats_till_next?: null | number;
    bpm?: null | number;
    metro?: string;
    position_ms: number;
}

/**
 * The grid this upload's import will bring for the track: the Rekordbox XML's, or the Serato
 * one the app read off the file; [] for a track with none. With it (and the file's facts) pymix
 * works the track's grid out while the files are still being sent, so it's done when the
 * import is (subbox-workspace#119 stage 2). Left out where the app doesn't know.
 */
export interface GridHint {
    beatgrid: GridAnchorWire[];
    clock: 'rekordbox' | 'serato';
}

/** Throws on failure; an HTTP error carries `status` (or axios's `response.status`). */
export type Post = (path: string, body: unknown) => Promise<any>;

export interface UploadBeatsSummary {
    analysed: number;
    failed: number;
    /** Why it stopped early, if it did. */
    stopped?: 'not_accepted' | 'server_too_old' | 'unreachable';
    stored: number;
}

// Features are ~0.5 MB a track, so a call carries at most this many (~10 MB).
const BATCH = 20;
const INTENT_CHUNK = 2000;

const statusOf = (err: any): number | undefined => err?.status ?? err?.response?.status;

export async function runUploadBeats(args: {
    analyser: () => Analyser;
    inFlight?: number;
    /** Told once the intent is sent: true if pymix will wait for these beats. */
    onIntent?: (accepted: boolean) => void;
    /**
     * Told after each track (analysed or failed), and once at the end with `finished`. What the
     * app shows as "Finding beats: X of N" while the upload's done screen is up.
     */
    onProgress?: (p: { done: number; finished: boolean; total: number }) => void;
    /** Told the ids pymix now has an answer for (stored, rejected or handed back), so a run
     *  cut short can resume with the rest (index.ts). */
    onSent?: (subboxIds: string[]) => void;
    pool: { analyse(path: string): Promise<BeatsOutcome> };
    post: Post;
    /** The file's codec, start time and rate (file-facts.ts), sent with its beats; null if unknown. */
    probe?: (path: string) => Promise<FileFacts | null>;
    /**
     * Hand a failed track back as soon as it fails, not at the end of the run. The web player's:
     * a tab may be gone before the end.
     */
    releaseAtOnce?: boolean;
    tracks: BeatsTrack[];
    /**
     * A drop upload: {subbox_id: the file's path under watch/}. pymix gives each file there
     * the id named for it when it stages it, so the beats sent here find their track.
     */
    watchPaths?: Record<string, string>;
}): Promise<UploadBeatsSummary> {
    const { analyser, pool, post, tracks, watchPaths } = args;
    const summary: UploadBeatsSummary = { analysed: 0, failed: 0, stored: 0 };
    const progress = (finished: boolean) =>
        args.onProgress?.({
            done: summary.analysed + summary.failed,
            finished,
            total: tracks.length,
        });
    if (!tracks.length) {
        args.onIntent?.(false);
        return summary;
    }

    const stop = (why: UploadBeatsSummary['stopped'], err?: unknown) => {
        summary.stopped ??= why;
        if (err) console.warn(`[beats] stopped (${why}):`, String(err).slice(0, 300));
    };
    const call = async (path: string, body: unknown) => {
        try {
            return await post(path, body);
        } catch (err) {
            stop(statusOf(err) === 404 ? 'server_too_old' : 'unreachable', err);
            return null;
        }
    };

    for (let i = 0; i < tracks.length && !summary.stopped; i += INTENT_CHUNK) {
        const ids = tracks.slice(i, i + INTENT_CHUNK).map((t) => t.subboxId);
        const res = await call('/analysis/beats/intent', {
            analyser: analyser(),
            subbox_ids: ids,
            ...(watchPaths && {
                watch_paths: Object.fromEntries(
                    ids.filter((id) => watchPaths[id]).map((id) => [id, watchPaths[id]]),
                ),
            }),
        });
        if (res && res.accepted === false) stop('not_accepted');
    }
    args.onIntent?.(!summary.stopped);
    if (summary.stopped) {
        progress(true);
        return summary;
    }
    progress(false);

    const batch: Array<{
        beats: number[];
        downs: number[];
        duration_s: number;
        facts?: FileFacts;
        features?: Features;
        grid?: GridHint;
        subbox_id: string;
    }> = [];
    // One call at a time, in order; results that finish meanwhile wait for the next call. So a
    // fast server gets each track as it's found, and a slow one gets bigger batches.
    let busy = false;
    let pumping: Promise<void> = Promise.resolve();
    const pump = async () => {
        busy = true;
        try {
            while (batch.length && !summary.stopped) {
                const tracksOut = batch.splice(0, BATCH);
                const res = await call('/analysis/beats', {
                    analyser: analyser(),
                    tracks: tracksOut,
                });
                if (res?.accepted === false) stop('not_accepted');
                else if (res) {
                    args.onSent?.(tracksOut.map((t) => t.subbox_id));
                    summary.stored += res.stored ?? 0;
                    if (res.rejected?.length) console.warn('[beats] pymix rejected', res.rejected);
                }
            }
        } finally {
            // Set in the same tick the loop sees an empty batch, so a result pushed after this
            // starts a call of its own.
            busy = false;
        }
    };
    const send = () => {
        if (busy || !batch.length || summary.stopped) return;
        pumping = pump();
    };

    let next = 0;
    const failedIds: string[] = [];
    // One call at a time; failures that come meanwhile go with the next.
    let releasing: null | Promise<void> = null;
    const release = () =>
        (releasing ??= (async () => {
            await Promise.resolve(); // so `releasing` is set before this can clear it
            while (failedIds.length && !summary.stopped) {
                const ids = failedIds.splice(0, INTENT_CHUNK);
                if (await call('/analysis/beats/release', { subbox_ids: ids })) args.onSent?.(ids);
            }
            releasing = null;
        })());
    const lane = async () => {
        while (next < tracks.length && !summary.stopped) {
            const t = tracks[next++];
            const r = await pool.analyse(t.path);
            if (!r.ok) {
                summary.failed++;
                failedIds.push(t.subboxId);
                if (args.releaseAtOnce) void release();
                progress(false);
                console.warn(`[beats] ${t.path}: ${r.error}`);
                continue;
            }
            // A probe that fails only means pymix works this grid out once the file is there.
            const facts = args.probe ? await args.probe(t.path).catch(() => null) : null;
            summary.analysed++;
            progress(false);
            batch.push({
                beats: r.beats,
                downs: r.downs,
                duration_s: r.duration_s,
                ...(facts && { facts }),
                ...(r.features && { features: r.features }),
                ...(t.grid && { grid: t.grid }),
                subbox_id: t.subboxId,
            });
            send();
        }
    };
    await Promise.all([...Array(args.inFlight ?? 4)].map(lane));
    send();
    await pumping;
    await release();
    progress(true);
    return summary;
}
