import { QueryClient } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { bumpArtworkVersions } from '/@/renderer/features/metadata-edit/artwork-version.store';

// Subbox-only: making a cover edit show up everywhere without a reload (subbox-app#379,
// design-metadata-editing.md §5.4).
//
// pymix writes the file, queues a Navidrome scan of its folder and answers at once, so
// for a few seconds Navidrome still serves the old cover. Bumping the cover URL now
// would only cache the old image under the new URL. So this waits for the scan: it
// polls one edited song until Navidrome's `updatedAt` for it moves (the scan picked up
// the rewritten file), then gives every edited song and album a new cover version
// (artwork-version.store.ts) and refetches the album queries, whose coverArt id
// changes on rescan (pymix#388 M1; the song's doesn't).
//
// If the scan isn't seen within MAX_WAIT_MS, it bumps anyway: the worst case is the
// pre-edit behaviour, a stale cover until the next reload.

const POLL_MS = 2_000;
const MAX_WAIT_MS = 60_000;
/** When the song's current `updatedAt` isn't known, wait this long instead of polling. */
const BLIND_WAIT_MS = 8_000;

export interface CoverRefreshTarget {
    albumId?: null | string;
    /** The Navidrome song id (the cover id the client asks for). */
    songId: string;
    /** Navidrome's `updatedAt` for the song before the edit, if known. */
    updatedAt?: null | string;
}

// One refresh in flight per probe song: a second edit before the first scan lands
// replaces the first's wait.
const inFlight = new Map<string, AbortController>();

// The `updatedAt` each refresh last saw Navidrome move to. The Song objects lists hold
// keep their old value, so a second edit of the same track from the same table would
// otherwise take the first edit's rescan for its own.
const lastSeenUpdatedAt = new Map<string, string>();

const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('aborted', 'AbortError'));
        });
    });

const waitForRescan = async (
    serverId: string,
    probe: CoverRefreshTarget,
    signal: AbortSignal,
): Promise<boolean> => {
    const baseline = lastSeenUpdatedAt.get(probe.songId) ?? probe.updatedAt;
    if (!baseline) {
        await sleep(BLIND_WAIT_MS, signal);
        return false;
    }
    const deadline = Date.now() + MAX_WAIT_MS;
    while (Date.now() < deadline) {
        await sleep(POLL_MS, signal);
        try {
            const song = await api.controller.getSongDetail({
                apiClientProps: { serverId, signal },
                query: { id: probe.songId },
            });
            if (song?.updatedAt && song.updatedAt !== baseline) {
                lastSeenUpdatedAt.set(probe.songId, song.updatedAt);
                return true;
            }
        } catch (err) {
            if (signal.aborted) throw err;
            // A failed poll is not a verdict; try again until the deadline.
        }
    }
    return false;
};

/**
 * After an artwork write: wait for Navidrome to rescan, then refresh every cover of
 * `targets`. `version` should identify the new image (its sha256), so going back to an
 * earlier image reuses that image's URL. Resolves to whether the rescan was seen.
 */
export const refreshCoversAfterEdit = async (args: {
    queryClient: QueryClient;
    serverId: string;
    targets: CoverRefreshTarget[];
    version: string;
}): Promise<boolean> => {
    const { queryClient, serverId, targets, version } = args;
    const probe = targets[0];
    if (!probe) return false;

    inFlight.get(probe.songId)?.abort();
    const controller = new AbortController();
    inFlight.set(probe.songId, controller);

    let seen = false;
    try {
        seen = await waitForRescan(serverId, probe, controller.signal);
    } catch {
        return false; // superseded by a newer edit of the same track
    } finally {
        if (inFlight.get(probe.songId) === controller) inFlight.delete(probe.songId);
    }

    const albumIds = targets.map((t) => t.albumId).filter((id): id is string => Boolean(id));
    bumpArtworkVersions([...targets.map((t) => t.songId), ...albumIds], version);

    await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.songs.detail(serverId) }),
        queryClient.invalidateQueries({ queryKey: [serverId, 'albums'] }),
    ]);

    return seen;
};

/** The cover version for a write: the new image's hash, or a one-off for a removal. */
export const coverVersionFor = (sha256: null | string | undefined) =>
    sha256 ? sha256.slice(0, 16) : `none-${Date.now().toString(36)}`;
