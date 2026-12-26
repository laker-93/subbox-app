import { DjTrackSummary } from '/@/shared/api/pymix/pymix-types';

// Subbox-only (subbox-app#374): the queue behind useDjSummary, apart from React so a
// check script can drive it.
//
// Each DJ cell asks for its own row. Asks are held for WINDOW_MS and sent as one
// request, because a virtualized table mounts rows across many ticks while it
// scrolls: flushing every tick sent a request per handful of rows (106 in a minute,
// 40 in one second, on prod). An ask whose cell went away before the flush is dropped,
// so rows scrolled past at speed cost nothing. At most MAX_IN_FLIGHT requests are out
// at once; what is asked meanwhile goes out together when one returns.

export const MAX_IDS = 500;
export const WINDOW_MS = 75;
export const MAX_IN_FLIGHT = 2;

export interface DjRowSummary {
    summary: DjTrackSummary | null;
    // False when pymix couldn't read the file tags, so a null key means "unknown".
    tagsRead: boolean;
}

export interface DjSummaryAnswer {
    tags_read: boolean;
    tracks: Record<string, DjTrackSummary>;
}

interface Pending {
    reject: (error: unknown) => void;
    resolve: (value: DjRowSummary) => void;
}

export const createDjSummaryBatcher = (
    send: (subboxIds: string[]) => Promise<DjSummaryAnswer>,
    timers: {
        clear: (handle: unknown) => void;
        set: (fn: () => void, ms: number) => unknown;
    } = { clear: (h) => clearTimeout(h as number), set: (fn, ms) => setTimeout(fn, ms) },
) => {
    const queue = new Map<string, Set<Pending>>();
    let timer: unknown = null;
    let inFlight = 0;

    const dispatch = () => {
        timer = null;
        while (queue.size > 0 && inFlight < MAX_IN_FLIGHT) {
            const chunk = [...queue.keys()].slice(0, MAX_IDS);
            const batch = new Map(chunk.map((id) => [id, queue.get(id)!]));
            chunk.forEach((id) => queue.delete(id));
            inFlight += 1;
            send(chunk)
                .then((res) => {
                    for (const [id, waiting] of batch) {
                        const value = { summary: res.tracks[id] ?? null, tagsRead: res.tags_read };
                        waiting.forEach((p) => p.resolve(value));
                    }
                })
                .catch((error) => {
                    for (const waiting of batch.values()) waiting.forEach((p) => p.reject(error));
                })
                .finally(() => {
                    inFlight -= 1;
                    if (queue.size > 0 && timer === null) dispatch();
                });
        }
    };

    const load = (subboxId: string, signal?: AbortSignal) =>
        new Promise<DjRowSummary>((resolve, reject) => {
            const pending: Pending = { reject, resolve };
            let waiting = queue.get(subboxId);
            if (!waiting) {
                waiting = new Set();
                queue.set(subboxId, waiting);
            }
            waiting.add(pending);

            signal?.addEventListener(
                'abort',
                () => {
                    // Only an ask still queued can be taken back. One already sent still
                    // resolves, and useDjSummary caches it.
                    const still = queue.get(subboxId);
                    if (!still?.delete(pending)) return;
                    if (still.size === 0) queue.delete(subboxId);
                    reject(signal.reason);
                },
                { once: true },
            );

            if (timer === null) timer = timers.set(dispatch, WINDOW_MS);
        });

    return { load, pending: () => queue.size };
};
