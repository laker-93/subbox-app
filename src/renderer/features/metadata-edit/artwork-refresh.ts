import { QueryClient } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { ndApiClient } from '/@/renderer/api/navidrome/navidrome-api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { bumpArtworkVersions } from '/@/renderer/features/metadata-edit/artwork-version.store';
import { getServerById } from '/@/renderer/store';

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
//
// The song's `updatedAt` moving is not enough on its own. Navidrome 0.64 recomputes an
// album's image after the scan, in its artwork pass, and until that lands it answers
// `getCoverArt` for the album with the *old* image or its placeholder (measured on dev,
// 2026-12-17: 0.2–4.6 s after the song's `updatedAt` moved; a busy pool can take
// longer). A removed cover is worse: the song's own cover falls back to the album's.
// Bumping then caches the stale image under the new version until a reload. So, after
// the song, it also waits for each album's image to change: the native album's
// `imageHash`, or `imageAbsent` for a removal, against what it was when the refresh
// started. Capped at ALBUM_MAX_WAIT_MS, for an album whose cover comes from another
// track, or that Navidrome never gives one ("[Unknown Album]"), and so never changes.
// The songs' own covers are bumped as soon as their rescan is seen, except after a
// removal, when they wait with their albums.

const POLL_MS = 2_000;
const MAX_WAIT_MS = 60_000;
/** When the song's current `updatedAt` isn't known, wait this long instead of polling. */
const BLIND_WAIT_MS = 8_000;
const REMOVAL_PREFIX = 'none-';
const ALBUM_POLL_MS = 1_000;
const ALBUM_MAX_WAIT_MS = 20_000;
/** When an album's image state couldn't be read before the scan, wait this long instead. */
const ALBUM_BLIND_WAIT_MS = 5_000;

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

// What Navidrome's artwork pass has decided for an album's image; undefined if unknown
// (the read failed, or a Navidrome without these fields).
const readAlbumImageKey = async (
    serverId: string,
    albumId: string,
    signal: AbortSignal,
): Promise<string | undefined> => {
    try {
        const res = await ndApiClient({ server: getServerById(serverId), signal }).getAlbumDetail({
            params: { id: albumId },
        });
        if (res.status !== 200) return undefined;
        const album = res.body.data as { imageAbsent?: boolean; imageHash?: string };
        if (album.imageAbsent) return 'absent';
        return album.imageHash || undefined;
    } catch (err) {
        if (signal.aborted) throw err;
        return undefined;
    }
};

const readAlbumImageKeys = async (serverId: string, albumIds: string[], signal: AbortSignal) =>
    new Map(
        await Promise.all(
            albumIds.map(
                async (id) => [id, await readAlbumImageKey(serverId, id, signal)] as const,
            ),
        ),
    );

const waitForAlbumArtwork = async (
    serverId: string,
    baselines: Map<string, string | undefined>,
    signal: AbortSignal,
) => {
    const pending = [...baselines].filter(([, key]) => key !== undefined).map(([id]) => id);
    if (pending.length < baselines.size) {
        await sleep(ALBUM_BLIND_WAIT_MS, signal);
    }
    const deadline = Date.now() + ALBUM_MAX_WAIT_MS;
    while (pending.length > 0 && Date.now() < deadline) {
        const keys = await readAlbumImageKeys(serverId, pending, signal);
        for (const [id, key] of keys) {
            if (key !== undefined && key !== baselines.get(id)) {
                pending.splice(pending.indexOf(id), 1);
            }
        }
        if (pending.length > 0) await sleep(ALBUM_POLL_MS, signal);
    }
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

    const albumIds = [
        ...new Set(targets.map((t) => t.albumId).filter((id): id is string => Boolean(id))),
    ];

    const songIds = targets.map((t) => t.songId);
    // A song whose cover was removed shows its album's, so it waits for the album too.
    const removal = version.startsWith(REMOVAL_PREFIX);

    let seen = false;
    let songsBumped = false;
    try {
        // Before the scan lands: pymix answers before its queued scan runs (~2 s on dev).
        const albumBaselines = await readAlbumImageKeys(serverId, albumIds, controller.signal);
        seen = await waitForRescan(serverId, probe, controller.signal);
        if (seen && !removal) {
            // The song's own cover is right as soon as its rescan is seen.
            bumpArtworkVersions(songIds, version);
            songsBumped = true;
            await queryClient.invalidateQueries({ queryKey: queryKeys.songs.detail(serverId) });
        }
        if (seen) await waitForAlbumArtwork(serverId, albumBaselines, controller.signal);
    } catch {
        return false; // superseded by a newer edit of the same track
    } finally {
        if (inFlight.get(probe.songId) === controller) inFlight.delete(probe.songId);
    }

    // Songs bumped early get a second version: a song whose removal the caller couldn't
    // tell apart (an album batch, an undo) showed its album's stale cover meanwhile.
    bumpArtworkVersions(songIds, songsBumped ? `${version}.1` : version);
    bumpArtworkVersions(albumIds, version);

    await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.songs.detail(serverId) }),
        queryClient.invalidateQueries({ queryKey: [serverId, 'albums'] }),
    ]);

    return seen;
};

/** The cover version for a write: the new image's hash, or a one-off for a removal. */
export const coverVersionFor = (sha256: null | string | undefined) =>
    sha256 ? sha256.slice(0, 16) : `${REMOVAL_PREFIX}${Date.now().toString(36)}`;
