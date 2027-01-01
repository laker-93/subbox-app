import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import { createHash, randomUUID } from 'crypto';
import { app, ipcMain, shell } from 'electron';
import Store from 'electron-store';
import * as fs from 'fs';
import { parseFile } from 'music-metadata';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import * as unzipper from 'unzipper';

import { appConfig } from '/@/main/config/app-config';
import { beatsSupported, startUploadBeats } from '/@/main/features/core/beats';
import { getStoredPassword, store } from '/@/main/features/core/settings';
import { isCutShort } from '/@/main/features/core/sync/cut-short';
import {
    alreadyDownloaded,
    destinationFor,
    DownloadCancelled,
    DownloadProgress,
    fetchDownloadsFile,
    fetchTracks,
    freeBytes,
    startDownloadJob,
    untilCancelled,
    waitForDownloadJob,
} from '/@/main/features/core/sync/download-job';
import { DownloadRun } from '/@/main/features/core/sync/download-telemetry';
import { resolveExtractDestination } from '/@/main/features/core/sync/export-zip-layout';
import { extractTrackName } from '/@/main/features/core/sync/extract-track-name';
import {
    findInPlaceTracks,
    InPlaceResult,
    InPlaceTrack,
    MovedTrack,
} from '/@/main/features/core/sync/in-place';
import {
    checkLibraryRoot,
    isAtOrUnderRoot,
    LIBRARY_ROOT_SETTING,
    LibraryRootCheck,
    withRootRelativePath,
} from '/@/main/features/core/sync/library-root';
import { backfillLibraryRoot } from '/@/main/features/core/sync/library-root-backfill';
import { findWhollyStaged, runMapMeta, TrackMetaToMap } from '/@/main/features/core/sync/map-meta';
import {
    connectionLostError,
    handleKeepingAwake,
    isNetworkError,
    plainReason,
    runUploadQueue,
    waitForServer,
} from '/@/main/features/core/sync/network-retry';
import { fetchPresentIds, libraryIdsByLocation } from '/@/main/features/core/sync/presence';
import {
    createFbAuth,
    createPymixAuth,
    FbAuth,
    fbRequest,
    httpsAgent,
    PymixAuth,
    sendSessionExpired,
    withPymixAuth,
} from '/@/main/features/core/sync/pymix-auth';
import {
    matchedTrackLocations,
    movedTrackEntries,
    recordTrackLocations,
} from '/@/main/features/core/sync/record-locations';
import {
    matchedElsewhere,
    rekordboxFileKey,
    type TrackMatch,
    tracksToSend,
} from '/@/main/features/core/sync/rekordbox-files';
import {
    extractPlaylists,
    ParsedPlaylist,
    ParsedTrack,
    sanitizePathSegment,
    stagingFileName,
} from '/@/main/features/core/sync/rekordbox-xml';
import { identifyCrateTrack, mintWatchId } from '/@/main/features/core/sync/serato-identity';
import {
    canOpenTags,
    getOrCreateSubboxId,
    readSeconds,
    readSubboxId,
} from '/@/main/features/core/sync/subbox-id-tags';
import { uploadFileViaTus } from '/@/main/features/core/sync/tus-upload';
import {
    createUploadJob,
    nameUploadTracks,
    reportUploadJob,
} from '/@/main/features/core/sync/upload-jobs';
import { uploadLog, UploadRun } from '/@/main/features/core/sync/upload-telemetry';
import { createWatchPause } from '/@/main/features/core/sync/watch-pause';
import { BeatsTrack } from '/@/shared/beats/upload-beats';
import { AUDIO_FILE_EXTENSIONS } from '/@/shared/constants/audio-extensions';
import { LIBRARY_XML_PREFIX } from '/@/shared/constants/rekordbox';
import { storageLimitText } from '/@/shared/utils/storage-limit';

/** What pymix calls the Rekordbox XML it writes, in the zip and on its own. */
const XML_FILENAME = 'subbox_rb_export.xml';

export interface MissingTrack {
    location: string;
    /** The selected playlists it is in, so the user knows which are now short. */
    playlists: string[];
    trackName: string;
}

/** Lightweight playlist info sent to renderer for preview (no file paths). */
export interface PlaylistPreview {
    name: string;
    path: string[];
    trackCount: number;
    /**
     * The file (`rekordboxFileKey`) of each track in the playlist that would count toward
     * an upload, as the `trackMap` dedup below has it. Lets the renderer report a
     * unique-track total across selected playlists instead of a raw sum of `trackCount`,
     * which double-counts tracks shared by multiple playlists.
     */
    trackKeys: string[];
    /** The synthetic entry for the XML's tracks in no playlist (#337). Its name is
     *  NOPLAYLIST, which is what pymix is sent; this is how the renderer labels it. */
    unplaylisted?: boolean;
}

export interface UploadProgress {
    activeTracks?: string[];
    bytesSent?: number;
    bytesTotal?: number;
    currentTrack: string;
    /** The server can't be reached; the run waits and carries on by itself. */
    offline?: boolean;
    phase: 'done' | 'error' | 'mapping-metadata' | 'matching' | 'uploading';
    total: number;
    uploaded: number;
}

export interface UploadResult {
    /** Tracks the XML lists but that can never be uploaded, because their tags leave
     *  nothing to match on (see `trackEligibility`). Excluded from `totalTracksInXml`,
     *  and from the preview count, so they are reported separately or not at all. */
    dropped: Array<{ reason: string; trackName: string }>;
    /** Tracks whose upload failed server-side (e.g. a TUS create rejection) rather
     *  than being skipped for a known local reason (missing file, already uploaded). */
    failed: Array<{ reason: string; trackName: string }>;
    /** The tracks not sent because the library has them, uploaded from another path, for
     *  `rbImport`'s `matched_tracks`: path on this computer to the library's id. */
    matchedTracks: Record<string, string>;
    /** Tracks the selection lists whose file isn't where the XML says, so they were
     *  never sent (#338). Counted in `skipped` too, for an older renderer. */
    missing: MissingTrack[];
    /** Every track not sent: missing, already uploaded by an earlier attempt, or failed. */
    skipped: number;
    totalTracksInXml: number;
    /** Uploaded, but the server could not tag them, so the import leaves them out:
     *  an empty file, say (#310). The import goes ahead with the rest. */
    untagged: Array<{ reason: string; trackName: string }>;
    uploaded: number;
    /** The name the XML was uploaded under, for `rbImport`'s `xmlName`. pymix imports
     *  exactly that file rather than guessing among leftovers (laker-93/pymix#192). */
    xmlFileName: string;
}

type LocalTrack = {
    album?: string;
    /** Where this file is in the app's music folder. pymix writes it as the track's
     *  Rekordbox XML Location, so a file an earlier download named differently is
     *  still found (laker-93/pymix#261). */
    appLocation: string;
    artist: string;
    fileExtension?: string;
    fromTag: boolean;
    subboxId?: string;
    title: string;
};

type TrackEligibility =
    | { artist: string; cleanName: string; uploadable: true }
    | { reason: string; uploadable: false };

/** The upload screen's playlist list for a Rekordbox XML: an export the user
 *  picked, or one built from their library (rekordbox-library.ts, #347). */
export function playlistPreviews(xmlPath: string): PlaylistPreview[] {
    const result = extractPlaylists(xmlPath);
    const previews: PlaylistPreview[] = [];

    // Count only what the upload would actually take. The raw XML entry count
    // (pl.trackCount) would otherwise promise tracks trackEligibility rejects.
    const buildPreview = (
        name: string,
        playlistPath: string[],
        tracks: ParsedTrack[],
    ): PlaylistPreview => {
        const trackKeys = trackKeysForPlaylist({ tracks });
        return { name, path: playlistPath, trackCount: trackKeys.length, trackKeys };
    };

    // Collect top-level playlists
    for (const pl of result.playlists) {
        previews.push(buildPreview(pl.name, [], pl.tracks));
    }

    // Recursively collect from folders
    function collectFromFolder(
        folder: { name: string; playlists: ParsedPlaylist[]; subfolders: any[] },
        parentPath: string[],
    ) {
        const currentPath = [...parentPath, folder.name];
        for (const pl of folder.playlists) {
            previews.push(buildPreview(pl.name, currentPath, pl.tracks));
        }
        for (const sub of folder.subfolders) {
            collectFromFolder(sub, currentPath);
        }
    }

    for (const folder of result.folders) {
        collectFromFolder(folder, []);
    }

    // Add a synthetic entry for tracks not in any playlist
    // First, so it isn't lost at the bottom of a long list (#337).
    const orphanTracks = collectTracksNotInAnyPlaylist(result);
    if (orphanTracks.length > 0) {
        previews.unshift({
            ...buildPreview(NOPLAYLIST_NAME, [], orphanTracks),
            unplaylisted: true,
        });
    }

    return previews;
}

/**
 * Best human-readable identifier for a track being reported as dropped: its tags when it
 * has usable ones, otherwise the filename — for a track dropped precisely *because* its
 * tags are unusable, the filename is all the user has left to find it by.
 */
function describeTrack(track: ParsedTrack): string {
    const artist = track.artist?.trim();
    const name = track.name?.trim();
    if (artist && name) return `${artist} - ${name}`;
    if (name) return name;
    if (track.location) return path.basename(track.location);
    return artist ? `${artist} - (untitled)` : '(untitled)';
}

/**
 * The single rule for whether a track can be uploaded at all, shared by the preview
 * count and the upload loop below so the number the user approves at Preview is the
 * number that actually gets processed.
 *
 * These two used to be written out separately and had drifted: the preview skipped only
 * the missing-name/artist case, and without trimming, so whitespace-only titles and
 * titles that collapse to nothing were counted on the screen the user consented from and
 * then dropped at upload time with nothing in the UI to account for them.
 *
 * Rejections carry a reason so the completion screen can name what did not make it,
 * rather than only showing a total that happens to be lower than expected.
 */
function trackEligibility(track: ParsedTrack): TrackEligibility {
    // Trim first: a whitespace-only Name (e.g. "  ") is truthy so it slips past a
    // plain falsy check, then extractTrackName reduces it to null — which we'd send
    // as title:null and pymix's /sync/match_tracks rejects with a 422 that fails the
    // *whole* batch.
    if (!track.name?.trim()) {
        return { reason: 'no title in the XML', uploadable: false };
    }

    // A blank Artist is allowed: untagged WAVs have none, and pymix finds an uploaded
    // track by its file (userLocation → subbox_id), not its name (pymix#239), so the
    // artist isn't needed to place it in a playlist or apply its cues (#201). The XML
    // parser gives a blank Artist as null; send '' instead, because /sync/map_meta's
    // originalArtist is a required string. It
    // stays '' on the wire rather than a placeholder so pymix's name match can't pair
    // it with some other artist-less track of the same title.
    const artist = track.artist?.trim() ? track.artist : '';

    const cleanName = extractTrackName(track.name, artist, track.album ?? undefined);
    // extractTrackName can still return null when the title is entirely the
    // artist/album text; such a track has nothing to match on, so drop it rather
    // than poison the batch.
    if (!cleanName) {
        return { reason: 'title is only the artist/album name', uploadable: false };
    }

    return { artist, cleanName, uploadable: true };
}

// ── Parse XML → return playlist previews ───────────────────────────────────

function trackKeysForPlaylist(pl: { tracks: ParsedTrack[] }): string[] {
    return pl.tracks.reduce<string[]>((keys, track) => {
        if (trackEligibility(track).uploadable) keys.push(rekordboxFileKey(track));
        return keys;
    }, []);
}

ipcMain.handle(
    'sync:parse-rekordbox-xml',
    async (_event, xmlPath: string): Promise<PlaylistPreview[]> => playlistPreviews(xmlPath),
);

// ── Upload selected playlists ──────────────────────────────────────────────

const NOPLAYLIST_NAME = 'NOPLAYLIST';

/** Null: every playlist. */
function collectPlaylistsByName(
    result: ReturnType<typeof extractPlaylists>,
    selectedNames: null | Set<string>,
): ParsedPlaylist[] {
    const matched: ParsedPlaylist[] = [];
    const wanted = (pl: ParsedPlaylist) => !selectedNames || selectedNames.has(pl.name);

    for (const pl of result.playlists) {
        if (wanted(pl)) matched.push(pl);
    }

    function walkFolders(folders: any[]) {
        for (const folder of folders) {
            for (const pl of folder.playlists) {
                if (wanted(pl)) matched.push(pl);
            }
            walkFolders(folder.subfolders);
        }
    }

    walkFolders(result.folders);

    if (!selectedNames || selectedNames.has(NOPLAYLIST_NAME)) {
        const orphanTracks = collectTracksNotInAnyPlaylist(result);
        if (orphanTracks.length > 0) {
            matched.push({
                name: NOPLAYLIST_NAME,
                trackCount: orphanTracks.length,
                tracks: orphanTracks,
            });
        }
    }

    return matched;
}

/**
 * Returns all tracks from the parsed XML that are not referenced by any playlist.
 */
function collectTracksNotInAnyPlaylist(result: ReturnType<typeof extractPlaylists>): ParsedTrack[] {
    const inPlaylist = new Set<string>();

    function markPlaylist(pl: ParsedPlaylist) {
        for (const t of pl.tracks) inPlaylist.add(t.location);
    }

    for (const pl of result.playlists) markPlaylist(pl);

    function walkFolders(folders: any[]) {
        for (const folder of folders) {
            for (const pl of folder.playlists) markPlaylist(pl);
            walkFolders(folder.subfolders);
        }
    }
    walkFolders(result.folders);

    return result.tracks.filter((t) => !inPlaylist.has(t.location));
}

/**
 * For an import that sends no audio: {path: the library's id} for the files here that pymix
 * doesn't know by path but finds by name, such as one renamed since it was uploaded. A full
 * upload learns this as it decides what to send; without it the import took such a track out
 * of every playlist it rewrote. Only the files pymix doesn't know are asked about, so for
 * most libraries this is one quick lookup.
 */
async function matchedByName(
    pymixAuth: PymixAuth,
    pymixUrl: string,
    xmlPath: string,
    playlistNames: string[],
): Promise<Record<string, string>> {
    const result = extractPlaylists(xmlPath);
    const chosen = collectPlaylistsByName(
        result,
        playlistNames.length > 0 ? new Set(playlistNames) : null,
    );
    const byPath = new Map<string, ParsedTrack>();
    for (const track of chosen.flatMap((pl) => pl.tracks)) {
        if (byPath.has(track.location) || !fs.existsSync(track.location)) continue;
        const eligibility = trackEligibility(track);
        if (!eligibility.uploadable) continue;
        track.artist = eligibility.artist;
        track.cleanName = eligibility.cleanName;
        byPath.set(track.location, track);
    }
    const known = await libraryIdsByLocation(
        pymixAuth,
        pymixUrl,
        Array.from(byPath.keys()),
        getLibraryRoot(),
    );
    const unknown = Array.from(byPath.values()).filter((t) => !known[t.location]);
    if (unknown.length === 0) return {};
    const { matched, toSend } = await matchTracks(pymixAuth, pymixUrl, unknown);
    return matchedElsewhere(unknown, matched, toSend, fs.existsSync);
}

/**
 * Ask pymix which of these tracks the library has. `matched[i]` and `toSend[i]` are
 * `tracks[i]`'s: pymix answers in request order.
 */
async function matchTracks(pymixAuth: PymixAuth, pymixUrl: string, tracks: ParsedTrack[]) {
    const clientTracks = tracks.map((t) => ({
        album: t.album,
        artist: t.artist,
        fileExtension: t.fileExtension,
        fromTag: true,
        title: t.cleanName,
        // The same path sent to /sync/map_meta as userLocation below. pymix answers
        // `matched` for a file an earlier upload already put in the library, so a
        // retry doesn't re-send one whose tags differ from its Rekordbox name
        // (pymix#239). A pymix without the field ignores it.
        userLocation: t.location,
    }));

    // Chunk the match request so no single call can exceed Cloudflare's ~100s edge
    // timeout (the 524 seen on large libraries). Each chunk matches its tracks
    // server-side concurrently, so a chunk of this size stays well within the limit
    // regardless of total library size; the server also preserves per-chunk order.
    const MATCH_CHUNK_SIZE = 500;
    const matched: TrackMatch[] = [];
    for (let i = 0; i < clientTracks.length; i += MATCH_CHUNK_SIZE) {
        const chunk = clientTracks.slice(i, i + MATCH_CHUNK_SIZE);
        const matchResponse = await withPymixAuth<{
            tracks: TrackMatch[];
        }>(pymixAuth, (cookie) =>
            axios.post(
                `${pymixUrl}/sync/match_tracks`,
                { tracks: chunk },
                { headers: { Cookie: cookie }, httpsAgent },
            ),
        );
        matched.push(...matchResponse.data.tracks);
    }

    const toSend = tracksToSend(
        tracks,
        matched,
        (file) => {
            try {
                return fs.statSync(file).size;
            } catch {
                return null;
            }
        },
        readSeconds,
    );
    return { clientTracks, matched, toSend };
}

handleKeepingAwake(
    'sync:upload-from-xml',
    async (
        event,
        args: {
            filebrowserToken: string;
            filebrowserUrl: string;
            playlistNames: string[];
            pymixUrl: string;
            serverId?: string;
            /** The pymix upload job this is (#119): its tracks are named to it. */
            uploadId?: null | string;
            username: string;
            xmlPath: string;
        },
    ): Promise<UploadResult> => {
        const {
            filebrowserToken,
            filebrowserUrl,
            playlistNames,
            pymixUrl,
            serverId,
            uploadId,
            username,
            xmlPath,
        } = args;
        const pymixAuth = createPymixAuth({ pymixUrl, serverId, username });

        // Same self-healing token refresh as sync:upload-xml and downloadFileFromFilebrowser
        // — the ~2h filebrowser token can lapse mid-upload on a long-running attempt.
        const fbAuth = createFbAuth({
            event,
            filebrowserUrl,
            initialToken: filebrowserToken,
            serverId,
            username,
        });

        const result = extractPlaylists(xmlPath);
        const selectedNames = new Set(playlistNames);
        const selectedPlaylists = collectPlaylistsByName(result, selectedNames);

        // Deduplicate tracks across selected playlists, applying the same eligibility
        // rule the preview counted with. Anything rejected is recorded rather than
        // silently skipped, so the completion screen can say which tracks were left out
        // and why instead of just reporting a smaller number than the user expected.
        const trackMap = new Map<string, ParsedTrack>();
        // Which selected playlists each file is in, for the missing-file report (#338).
        const playlistsByFile = new Map<string, string[]>();
        const droppedTracks: Array<{ reason: string; trackName: string }> = [];
        const seenDropped = new Set<string>();
        for (const pl of selectedPlaylists) {
            for (const track of pl.tracks) {
                const eligibility = trackEligibility(track);

                if (!eligibility.uploadable) {
                    // A track can sit in several selected playlists — report it once.
                    const trackName = describeTrack(track);
                    const dedupKey = `${trackName} :: ${eligibility.reason}`;
                    if (!seenDropped.has(dedupKey)) {
                        seenDropped.add(dedupKey);
                        droppedTracks.push({ reason: eligibility.reason, trackName });
                    }
                    continue;
                }

                track.artist = eligibility.artist;
                track.cleanName = eligibility.cleanName;
                const key = rekordboxFileKey(track);
                const inPlaylists = playlistsByFile.get(key) ?? [];
                const label = pl.name === NOPLAYLIST_NAME ? 'not in a playlist' : pl.name;
                if (!inPlaylists.includes(label)) inPlaylists.push(label);
                playlistsByFile.set(key, inPlaylists);
                // Of a file listed twice, the copy that is on this computer.
                const chosen = trackMap.get(key);
                if (
                    !chosen ||
                    (chosen.location !== track.location &&
                        !fs.existsSync(chosen.location) &&
                        fs.existsSync(track.location))
                ) {
                    trackMap.set(key, track);
                }
            }
        }

        const allTracks = Array.from(trackMap.values());
        const totalTracks = allTracks.length;
        console.log(
            `[sync] XML parsed: ${totalTracks} unique tracks across ${selectedPlaylists.length} selected playlist(s)`,
        );
        if (droppedTracks.length > 0) {
            console.warn(`[sync] ${droppedTracks.length} track(s) dropped before upload:`);
            for (const { reason, trackName } of droppedTracks) {
                console.warn(`[sync]   ${trackName} — ${reason}`);
            }
        }

        const sendProgress = (progress: UploadProgress) => {
            event.sender.send('sync:upload-progress', progress);
        };

        // Step 1: Upload XML file to filebrowser
        const xmlFileName = path.basename(xmlPath);
        // Which source the XML came from (#347). The name carries it to pymix too, whose
        // XmlArchive keeps every uploaded XML: rekordbox-library-*.xml was read from master.db.
        uploadLog.info(
            `rekordbox source: ${xmlFileName.startsWith(LIBRARY_XML_PREFIX) ? 'library (master.db)' : 'exported xml'}`,
        );
        const xmlResourcePath = `${filebrowserUrl}/api/resources/uploads/${xmlFileName}?override=true`;
        const xmlContents = fs.readFileSync(xmlPath);

        await fbRequest(fbAuth, {
            data: xmlContents,
            headers: { 'Content-Type': 'application/xml' },
            method: 'post',
            url: xmlResourcePath,
        });

        // Step 2: Match tracks with pymix
        sendProgress({ currentTrack: '', phase: 'matching', total: totalTracks, uploaded: 0 });

        const {
            clientTracks,
            matched: matchedTracks,
            toSend,
        } = await matchTracks(pymixAuth, pymixUrl, allTracks);
        const missingTracks = allTracks.filter((_, i) => toSend[i]);

        // A matched track isn't sent, so /sync/map_meta never records where it is on
        // this machine. Record it now, so a later download can use it in place
        // (#214 point 5). Best effort: it never fails the upload.
        const libraryRoot = getLibraryRoot();
        const matchedLocations = matchedTrackLocations(
            clientTracks,
            matchedTracks.map((m, i) => ({ ...m, matched: !toSend[i] })),
            fs.existsSync,
            libraryRoot,
        );
        if (matchedLocations.length > 0) {
            const recorded = await recordTrackLocations({
                entries: matchedLocations,
                post: (chunk) =>
                    withPymixAuth<{ recorded: string[] }>(pymixAuth, (cookie) =>
                        axios.post(
                            `${pymixUrl}/tracks/locations/record`,
                            { tracks: chunk },
                            { headers: { Cookie: cookie }, httpsAgent },
                        ),
                    ),
            });
            console.log(
                `[sync] recorded the path of ${recorded} of ${matchedLocations.length} matched track(s)`,
            );
        }

        // Step 2.5: Check storage quota before uploading
        let totalUploadBytes = 0;
        for (const track of missingTracks) {
            if (track.location && fs.existsSync(track.location)) {
                totalUploadBytes += fs.statSync(track.location).size;
            }
        }

        if (totalUploadBytes > 0) {
            console.log(
                `[storage-check] calculated upload size: ${totalUploadBytes} bytes (${Math.round(totalUploadBytes / (1024 * 1024))} MB) for ${missingTracks.length} missing track(s)`,
            );
            const storageRes = await withPymixAuth<{
                allowed?: boolean;
                currentUsageBytes?: number;
                maxStorageBytes?: number;
            }>(pymixAuth, (cookie) =>
                axios.get(`${pymixUrl}/user/storage_check`, {
                    headers: { Cookie: cookie },
                    httpsAgent,
                    params: { uploadSizeBytes: totalUploadBytes },
                }),
            );

            console.log('[storage-check] server response:', storageRes.data);

            if (storageRes.data?.allowed === false) {
                console.log(storageRes.data);
                const text = storageLimitText({
                    fewer: 'playlists',
                    maxBytes: storageRes.data?.maxStorageBytes ?? 0,
                    uploadBytes: totalUploadBytes,
                    usedBytes: storageRes.data?.currentUsageBytes ?? 0,
                });
                throw new Error(`STORAGE_LIMIT_EXCEEDED:${text}`);
            }
        } else {
            console.log(
                `[storage-check] skipping server check — all ${missingTracks.length} missing track(s) have no local files`,
            );
        }

        // Step 3: Upload missing tracks via concurrent TUS uploads
        sendProgress({
            currentTrack: 'Checking existing uploads...',
            phase: 'uploading',
            total: 0,
            uploaded: 0,
        });

        let uploadedCount = 0;
        let skippedCount = 0;
        const missingFiles: MissingTrack[] = [];
        // Per-track TUS create/upload failures (e.g. a transient filebrowser error)
        // land here instead of aborting the whole batch — see the worker loop below.
        const failedTracks: Array<{ reason: string; stagingPath: string; trackName: string }> = [];
        const originalTrackMetaData: TrackMetaToMap[] = [];
        // What the app analyses for beats while the upload runs (subbox-workspace#119).
        const beatsTracks: BeatsTrack[] = [];
        // Which local file each staging path was given to.
        const stagingPathOwners = new Map<string, string>();

        // Build list of tracks that can actually be uploaded
        const uploadableTracks: Array<{
            stagingPath: string;
            track: ParsedTrack;
            trackName: string;
        }> = [];
        for (const track of missingTracks) {
            const trackName = `${track.artist} - ${track.cleanName}`;

            if (!track.location) {
                console.warn(`Track metadata missing for "${trackName}", skipping`);
                skippedCount++;
                continue;
            }

            if (!fs.existsSync(track.location)) {
                console.warn(
                    `Track file does not exist at ${track.location}, skipping "${trackName}"`,
                );
                skippedCount++;
                missingFiles.push({
                    location: track.location,
                    playlists: playlistsByFile.get(rekordboxFileKey(track)) ?? [],
                    trackName: describeTrack(track),
                });
                continue;
            }

            // Sanitize each path component so characters like '%' don't reach
            // filebrowser's TUS endpoint, which double-unescapes the path and 400s
            // on an invalid URL escape (e.g. album "99.9%" → ".../99.9%/..." →
            // "invalid URL escape"), and so no component starts with a dot, which
            // would make a hidden directory that beets refuses to import. The file
            // extension is a controlled value (path.extname) so it's left as-is. This
            // is the same value sent to /sync/map_meta below, so server-side tagging
            // still matches. Album is optional in Rekordbox exports (white labels,
            // promos, single-track downloads) — sanitizePathSegment(undefined) is '',
            // which would otherwise collapse to an empty path component
            // ("Artist//Title.mp3") that filebrowser 404s on. A blank artist (#201)
            // needs the same fallback. Each component is also cut to fit the
            // server's 255-byte limit (#309).
            let stagingPath = [
                sanitizePathSegment(track.artist) || 'Unknown Artist',
                sanitizePathSegment(track.album) || 'Unknown Album',
                stagingFileName(track.cleanName, track.fileExtension),
            ].join('/');
            // Two different files can come to the same staging path, more often now
            // that long names are cut short. The second upload would overwrite the
            // first, and leave one of them untagged. The suffix comes from the local
            // path, not the order, so a retry builds the same path and its dedup
            // still finds what it already sent.
            const owner = stagingPathOwners.get(stagingPath);
            if (owner !== undefined && owner !== track.location) {
                const ext = track.fileExtension;
                const suffix = createHash('sha1').update(track.location).digest('hex').slice(0, 8);
                stagingPath = `${stagingPath.slice(0, stagingPath.length - ext.length)}-${suffix}${ext}`;
            }
            stagingPathOwners.set(stagingPath, track.location);
            uploadableTracks.push({ stagingPath, track, trackName });

            // The track's id, made here as the Serato upload makes it: the file's own SUBBOX_ID,
            // or one from the username and the path, written nowhere. pymix tags the staged copy
            // with it, and the app keys the track's beats on it before the upload ends
            // (subbox-workspace#119). Null when TagLib can't open the file: pymix makes the id.
            const identity = identifyCrateTrack(track.location, username);
            if (identity)
                beatsTracks.push({
                    // The grid the import will store, so pymix can check it before then.
                    ...(track.beatgrid && {
                        grid: { beatgrid: track.beatgrid, clock: 'rekordbox' as const },
                    }),
                    path: track.location,
                    subboxId: identity.subboxId,
                });

            originalTrackMetaData.push({
                ...(identity ? { clientSubboxId: identity.subboxId } : {}),
                originalAlbum: track.album,
                originalArtist: track.artist,
                originalName: track.name,
                stagingLocation: stagingPath,
                userLocation: track.location,
                // Its path under this device's library root, when one is set (#219).
                ...withRootRelativePath(libraryRoot, track.location),
            });
        }

        // The upload job's tracks (#119), before any is sent: pymix counts the later stages
        // (added, beats, grids) over these ids.
        await nameUploadTracks({
            pymixAuth,
            pymixUrl,
            tracks: beatsTracks.map((t) => ({ subbox_id: t.subboxId })),
            uploadId,
        });

        // In the background: it never holds up or fails the upload. Tracks it doesn't finish
        // are analysed on the server, as before.
        void startUploadBeats({
            account: { serverId, username },
            pymixAuth,
            pymixUrl,
            tracks: beatsTracks,
        });

        if (uploadableTracks.length > 0) {
            // Skip what an earlier attempt already uploaded whole, so a retry after a
            // late failure doesn't re-send the library. Filebrowser's listing of
            // uploads/ is one level deep and never matched an Artist/Album/Title
            // staging path, so this used to skip nothing (laker-93/pymix#237).
            const alreadyStaged = await findWhollyStaged({
                items: uploadableTracks.map(({ stagingPath, track }) => ({
                    localPath: track.location,
                    stagingPath,
                })),
                pymixAuth,
                pymixUrl,
            });

            const tracksToUpload = uploadableTracks.filter(
                ({ stagingPath }) => !alreadyStaged.has(stagingPath),
            );
            skippedCount += uploadableTracks.length - tracksToUpload.length;

            sendProgress({
                currentTrack: '',
                phase: 'uploading',
                total: tracksToUpload.length,
                uploaded: 0,
            });

            const run = new UploadRun({
                flow: 'rekordbox',
                onOffline: () => emitUploadingProgress(),
                probeUrl: filebrowserUrl,
                pymixAuth,
                pymixUrl,
            });
            const bytesTotal = tracksToUpload.reduce((sum, { track }) => {
                try {
                    return sum + fs.statSync(track.location).size;
                } catch {
                    return sum; // gone since the scan; its upload will say so
                }
            }, 0);
            // Bytes sent, for the job page's "X of N (size)": whole files plus those in flight.
            let bytesDone = 0;
            const bytesInFlight = new Map<string, number>();
            const bytesSent = () => {
                let n = bytesDone;
                for (const b of bytesInFlight.values()) n += b;
                return n;
            };
            run.start({
                bytesTotal,
                filesMissing: missingFiles.length,
                filesSkipped: uploadableTracks.length - tracksToUpload.length,
                filesTotal: tracksToUpload.length,
            });

            // Upload concurrently, capped at 3 simultaneous uploads
            const CONCURRENCY = 3;
            let completedCount = 0;
            const activeUploads = new Map<string, string>();

            const emitUploadingProgress = (currentTrack = '') => {
                sendProgress({
                    activeTracks: Array.from(activeUploads.values()),
                    bytesSent: bytesSent(),
                    bytesTotal,
                    currentTrack,
                    offline: run.offline,
                    phase: 'uploading',
                    total: tracksToUpload.length,
                    uploaded: completedCount,
                });
            };

            const uploadTrack = async ({
                stagingPath,
                track,
                trackName,
            }: (typeof tracksToUpload)[number]) => {
                await uploadFileViaTus({
                    fbAuth,
                    filebrowserUrl,
                    filePath: track.location,
                    onProgress: (bytesUploaded, fileBytes) => {
                        const pct = ((bytesUploaded / fileBytes) * 100).toFixed(1);
                        activeUploads.set(stagingPath, `${trackName} (${pct}%)`);
                        bytesInFlight.set(stagingPath, bytesUploaded);
                        emitUploadingProgress();
                    },
                    run,
                    stagingPath,
                    trackName,
                });

                activeUploads.delete(stagingPath);
                try {
                    bytesDone += fs.statSync(track.location).size;
                } catch {
                    bytesDone += bytesInFlight.get(stagingPath) ?? 0;
                }
                bytesInFlight.delete(stagingPath);
                completedCount++;
                uploadedCount++;
                emitUploadingProgress(trackName);
            };

            // Run with bounded concurrency. A single track's upload failure must not
            // sink the whole batch: it's recorded with its reason and counted as
            // skipped, instead of aborting every other in-flight and queued track. A
            // dropped connection pauses the queue instead of failing it (#203).
            let queueResult: Awaited<ReturnType<typeof runUploadQueue>>;
            try {
                queueResult = await runUploadQueue({
                    concurrency: CONCURRENCY,
                    items: tracksToUpload,
                    onFailed: (item, reason, err) => {
                        activeUploads.delete(item.stagingPath);
                        bytesInFlight.delete(item.stagingPath);
                        completedCount++;
                        skippedCount++;
                        failedTracks.push({
                            reason: plainReason(err),
                            stagingPath: item.stagingPath,
                            trackName: item.trackName,
                        });
                        run.fileFailed(item.trackName, reason);
                        emitUploadingProgress();
                    },
                    onPause: (paused) => (paused ? run.paused() : run.resumed()),
                    probeUrl: filebrowserUrl,
                    uploadOne: uploadTrack,
                });
            } catch (err) {
                run.finish('failed', err);
                throw err;
            }
            const { connectionLost, unsent } = queueResult;
            if (connectionLost) {
                const err = connectionLostError(uploadedCount, unsent.length);
                run.finish('connection_lost', err);
                throw err;
            }
            run.finish('completed');
        }

        // Step 4: Map metadata. Tracks whose upload failed above never landed on the
        // server, so mapping metadata onto them would target a nonexistent file —
        // exclude them by the same stagingPath used to build originalTrackMetaData.
        sendProgress({
            currentTrack: '',
            phase: 'mapping-metadata',
            total: missingTracks.length,
            uploaded: uploadedCount,
        });

        const failedStagingPaths = new Set(failedTracks.map((f) => f.stagingPath));
        const trackMetaDataToMap = originalTrackMetaData.filter(
            (m) => !failedStagingPaths.has(m.stagingLocation),
        );

        const untagged = await runMapMeta({
            onProgress: (processed, total) =>
                sendProgress({
                    currentTrack: '',
                    phase: 'mapping-metadata',
                    total,
                    uploaded: processed,
                }),
            pymixAuth,
            pymixUrl,
            tracks: trackMetaDataToMap,
        });
        // On the server but not tagged, so the import leaves them out (#310).
        const trackNameByStagingPath = new Map(
            originalTrackMetaData.map((m) => [
                m.stagingLocation,
                `${m.originalArtist ?? ''} - ${m.originalName ?? ''}`,
            ]),
        );

        sendProgress({
            currentTrack: '',
            phase: 'done',
            total: missingTracks.length,
            uploaded: uploadedCount,
        });

        return {
            dropped: droppedTracks,
            failed: failedTracks.map(({ reason, trackName }) => ({ reason, trackName })),
            matchedTracks: matchedElsewhere(allTracks, matchedTracks, toSend, fs.existsSync),
            missing: missingFiles,
            skipped: skippedCount,
            totalTracksInXml: totalTracks,
            untagged: untagged.map(({ reason, stagingLocation }) => ({
                reason,
                trackName: trackNameByStagingPath.get(stagingLocation) ?? stagingLocation,
            })),
            uploaded: uploadedCount,
            xmlFileName,
        };
    },
);

// ── Upload XML only (metadata, no tracks) ─────────────────────────────────

ipcMain.handle(
    'sync:upload-xml',
    async (
        event,
        args: {
            filebrowserToken: string;
            filebrowserUrl: string;
            /** Empty: the whole XML. */
            playlistNames: string[];
            pymixUrl: string;
            serverId?: string;
            username?: string;
            xmlPath: string;
        },
    ): Promise<{ matchedTracks: Record<string, string>; xmlFileName: string }> => {
        const {
            filebrowserToken,
            filebrowserUrl,
            playlistNames,
            pymixUrl,
            serverId,
            username,
            xmlPath,
        } = args;
        const xmlFileName = path.basename(xmlPath);
        const xmlResourcePath = `${filebrowserUrl}/api/resources/uploads/${xmlFileName}?override=true`;
        const xmlContents = fs.readFileSync(xmlPath);

        // Same self-healing token refresh as the other filebrowser call sites
        // (e.g. sync:upload-from-xml) — the ~2h token can already be stale by
        // the time the user picks a file and confirms the metadata-only import.
        const fbAuth = createFbAuth({
            event,
            filebrowserUrl,
            initialToken: filebrowserToken,
            serverId,
            username,
        });

        await fbRequest(fbAuth, {
            data: xmlContents,
            headers: { 'Content-Type': 'application/xml' },
            method: 'post',
            url: xmlResourcePath,
        });

        // Best effort: without it the import places tracks by path alone, as it always did.
        const matchedTracks = await matchedByName(
            createPymixAuth({ pymixUrl, serverId, username }),
            pymixUrl,
            xmlPath,
            playlistNames,
        ).catch((err) => {
            console.warn('[sync] could not look for renamed files:', err);
            return {};
        });
        return { matchedTracks, xmlFileName };
    },
);

// ── Download playlists from cloud ──────────────────────────────────────────

/** Where a download puts the tracks. Exported so the Serato export can point
 *  crates at it without the renderer having to know the layout. */
export function getMusicPath(): string {
    return path.join(getAppPath(), 'music');
}

async function downloadFileFromFilebrowser(
    filebrowserUrl: string,
    auth: FbAuth,
    fileName: string,
    destPath: string,
): Promise<void> {
    const url = `${filebrowserUrl}/api/raw/downloads/${fileName}`;
    const requestStream = (token: string): Promise<AxiosResponse> =>
        axios.get(url, {
            headers: { 'X-Auth': token },
            httpsAgent,
            responseType: 'stream',
        });

    let response: AxiosResponse;
    try {
        response = await requestStream(auth.getToken());
    } catch (err) {
        // The filebrowser token can expire mid-session; refresh it once and retry
        // before giving up so an expired token self-heals instead of failing.
        if (axios.isAxiosError(err) && err.response?.status === 401) {
            const token = await auth.refresh();
            if (!token) throw err;
            response = await requestStream(token);
        } else {
            throw err;
        }
    }

    // Use stream.pipeline (not a hand-rolled .pipe): it propagates errors from
    // BOTH the source (response.data) and the destination (writer) and destroys
    // both streams on failure. A plain `.pipe()` only surfaces writer errors, so
    // a mid-download source error (socket reset / EPIPE, common when the watch
    // uploader is hammering the same host concurrently) would leave the returned
    // Promise permanently unsettled — the renderer's await never returns and the
    // whole download UI hangs. pipeline turns that into a proper rejection.
    const writer = fs.createWriteStream(destPath);
    try {
        await pipeline(response.data, writer);
    } catch (err) {
        // Don't leave a truncated zip behind for unzipAndMerge to choke on.
        try {
            fs.unlinkSync(destPath);
        } catch {
            // ignore cleanup errors
        }
        throw err;
    }
}

function getAppPath(): string {
    const userPath = app.getPath('userData');
    // The library directory name comes from the build config (`.env.*`): the
    // `development` config uses `subbox-dev` to isolate the local library from a
    // staging/production `subbox` collection on the same machine, while both
    // `staging` and `production` use the plain `subbox` path. See
    // `src/main/config/app-config.ts`.
    return path.join(path.dirname(userPath), appConfig.subboxDir);
}

/**
 * Try to extract artist and title from a filename following the convention:
 *   [tracknum -] artist - title
 * e.g. "06 - Binary Digit - Overdoze in Ibiza" → { artist: 'Binary Digit', title: 'Overdoze in Ibiza' }
 * Returns null if the filename doesn't match.
 */
function parseFilename(nameWithoutExt: string): null | { artist: string; title: string } {
    const parts = nameWithoutExt.split(' - ');
    if (parts.length < 2) return null;

    // If first segment is purely numeric treat it as a track number and skip it
    const firstIsTrackNum = /^\d+$/.test(parts[0].trim());
    if (firstIsTrackNum && parts.length < 3) return null;

    const artistIndex = firstIsTrackNum ? 1 : 0;
    return {
        artist: parts[artistIndex].trim(),
        // Rejoin the rest so titles that contain ' - ' are preserved
        title: parts
            .slice(artistIndex + 1)
            .join(' - ')
            .trim(),
    };
}

/**
 * Recursively scan the local music directory for audio files at any nesting depth.
 * Files already tagged with SUBBOX_ID match the server exactly regardless of where
 * they sit; untagged files fall back to fuzzy title/artist matching using metadata
 * parsed from tags, the filename, or (as a last resort) the file's nearest ancestor
 * folder names.
 */
async function scanLocalTracks(): Promise<LocalTrack[]> {
    const musicDir = getMusicPath();
    if (!fs.existsSync(musicDir)) return [];

    const tracks: LocalTrack[] = [];
    const subboxIdCache = loadSubboxIdCache();
    let subboxIdCacheChanged = false;
    // Every audio file we visit this scan; anything left in the cache that we didn't
    // visit is a deleted/moved file, pruned below so the cache can't grow unbounded.
    const seenPaths = new Set<string>();

    // Shared per-file handling for both the music/<artist>/<album>/<title> and
    // music/<artist>/<title> (no album folder) layouts — resolves SUBBOX_ID and
    // artist/title/album metadata the same way either way, differing only in what
    // album name (if any) is available to fall back on.
    const processAudioFile = async (
        filePath: string,
        fileName: string,
        fallbackArtist: string,
        fallbackAlbum: string | undefined,
    ): Promise<void> => {
        let fileStat: fs.Stats;
        try {
            fileStat = fs.statSync(filePath);
            if (fileStat.isDirectory()) return;
        } catch {
            return;
        }

        const ext = path.extname(fileName);
        if (!AUDIO_EXTENSIONS.has(ext.toLowerCase())) return;

        // SUBBOX_ID survives independently of how title/artist get resolved
        // below (filename vs tag), so resolve it once regardless of which path
        // is taken — when present, the server can match this track exactly
        // instead of falling back to fuzzy title/artist matching. Cached by
        // (path, mtime, size) so unchanged files skip the TagLib open entirely.
        seenPaths.add(filePath);
        const subboxIdResult = resolveSubboxId(filePath, fileStat, subboxIdCache);
        if (subboxIdResult.changed) subboxIdCacheChanged = true;
        const subboxId = subboxIdResult.subboxId ?? undefined;

        // Fast path: parse artist/title directly from the filename
        const nameWithoutExt = path.basename(fileName, ext);
        const fromFilename = parseFilename(nameWithoutExt);
        if (fromFilename) {
            tracks.push({
                album: fallbackAlbum,
                appLocation: filePath,
                artist: fromFilename.artist,
                fromTag: false,
                subboxId,
                title: fromFilename.title,
            });
            return;
        }

        // Slow path: open file and read tags
        let tagArtist: string | undefined;
        let tagAlbum: string | undefined;
        let tagTitle: string | undefined;
        try {
            const meta = await parseFile(filePath, {
                duration: false,
                skipCovers: true,
                skipPostHeaders: true,
            });
            tagArtist = meta.common.artist;
            tagAlbum = meta.common.album;
            tagTitle = meta.common.title;
        } catch {
            // tag read failed — fall back to path-derived values
        }

        const fromTag = !!(tagArtist && tagTitle);
        tracks.push({
            album: (fromTag ? tagAlbum : fallbackAlbum) ?? fallbackAlbum,
            appLocation: filePath,
            artist: fromTag ? tagArtist! : fallbackArtist,
            fromTag,
            subboxId,
            title: fromTag ? tagTitle! : nameWithoutExt,
        });
    };

    const walk = async (dirPath: string): Promise<void> => {
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(dirPath, { withFileTypes: true });
        } catch {
            return;
        }

        for (const entry of entries) {
            const entryPath = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                await walk(entryPath);
                continue;
            }
            if (!entry.isFile()) continue;

            // Best-guess artist/album come from the file's two nearest ancestor
            // folders relative to the music root — used only as a fallback when
            // SUBBOX_ID is absent and the filename itself doesn't parse. This matches
            // music/<artist>/<album>/<title> when present, and still works for
            // music/<artist>/<title> (no album folder) or any other nesting depth,
            // without assuming a fixed directory depth.
            const relParts = path.relative(musicDir, dirPath).split(path.sep).filter(Boolean);
            if (relParts.length === 0) continue; // loose file directly in the music root

            const fallbackAlbum = relParts.length >= 2 ? relParts[relParts.length - 1] : undefined;
            const fallbackArtist =
                relParts.length >= 2 ? relParts[relParts.length - 2] : relParts[0];

            await processAudioFile(entryPath, entry.name, fallbackArtist, fallbackAlbum);
        }
    };

    await walk(musicDir);

    // Prune entries for files that no longer exist (deleted or moved since a prior scan),
    // so the on-disk cache tracks the current library rather than growing forever.
    for (const cachedPath of Object.keys(subboxIdCache)) {
        if (!seenPaths.has(cachedPath)) {
            delete subboxIdCache[cachedPath];
            subboxIdCacheChanged = true;
        }
    }

    if (subboxIdCacheChanged) saveSubboxIdCache(subboxIdCache);

    return tracks;
}

/**
 * Extract a zip into targetDirPath, merging with what's already there.
 *
 * `extractTo` re-routes named entries to an absolute destination of their own,
 * overwriting whatever is there. That's for the Rekordbox XML, which pymix now
 * ships inside the tracks zip (one download instead of two — a browser silently
 * drops the second, see pymix#118) but which belongs in the user's chosen XML
 * folder, not the music tree. It also has to overwrite: the merge below skips
 * files that already exist, which is right for audio and wrong for an XML that
 * describes this export.
 *
 * resolveExtractDestination owns which entry lands where, including matching the
 * XML under either zip layout — see export-zip-layout.ts.
 */
async function unzipAndMerge(
    zipFilePath: string,
    targetDirPath: string,
    extractTo: Record<string, string> = {},
): Promise<void> {
    const newFilePaths: string[] = [];
    return new Promise<void>((resolve, reject) => {
        fs.createReadStream(zipFilePath)
            .pipe(unzipper.Parse())
            .on('entry', (entry: unzipper.Entry) => {
                const entryPath = entry.path;
                const type = entry.type; // 'Directory' or 'File'

                if (type === 'Directory') {
                    const dir = path.join(targetDirPath, entryPath);
                    if (!fs.existsSync(dir)) {
                        fs.mkdirSync(dir, { recursive: true });
                    }
                    entry.autodrain();
                    return;
                }

                const destination = resolveExtractDestination(entryPath, targetDirPath, extractTo);
                if (destination.redirected) {
                    const redirectedDir = path.dirname(destination.path);
                    if (!fs.existsSync(redirectedDir)) {
                        fs.mkdirSync(redirectedDir, { recursive: true });
                    }
                    // Not pushed to newFilePaths: it isn't audio, so there's no
                    // SUBBOX_ID to cache off it.
                    entry.pipe(fs.createWriteStream(destination.path));
                    return;
                }

                const filePath = destination.path;
                const dir = path.dirname(filePath);
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }

                if (fs.existsSync(filePath)) {
                    // Skip existing files
                    entry.autodrain();
                } else {
                    entry.pipe(fs.createWriteStream(filePath));
                    newFilePaths.push(filePath);
                }
            })
            .on('finish', () => {
                // pymix already tagged these files with SUBBOX_ID before zipping them up,
                // so read it now and cache it — the next scanLocalTracks() then recognizes
                // these tracks straight from the cache instead of reopening files we just
                // wrote. Keeps this concern in one place for every unzip call site.
                cacheSubboxIdsForNewFiles(newFilePaths);
                resolve();
            })
            .on('error', reject);
    });
}

handleKeepingAwake(
    'sync:download-playlists',
    async (
        event,
        args: {
            filebrowserToken: string;
            filebrowserUrl: string;
            // "Download anyway": ignore an unavailable library root, so the tracks
            // it would have covered download as they did before stage 2 (#220).
            ignoreLibraryRoot?: boolean;
            includeRekordboxXml?: boolean;
            includeTracks?: boolean;
            playlistIds: string[];
            pymixUrl: string;
            rekordboxXmlDir?: string;
            serverId?: string;
            username?: string;
            // Use the tracks still where they were uploaded from, instead of
            // downloading them (#214). Only for a Rekordbox download that writes no
            // Serato crates: a crate needs every track under the music folder.
            useTracksInPlace?: boolean;
        },
    ): Promise<{
        musicPath: string;
        tracksExported: number;
        tracksInPlace: number;
        /** What a download that finished still wants to say (a track missing on the server). */
        warnings?: string;
        xmlPath?: string;
    }> => {
        const {
            filebrowserToken,
            filebrowserUrl,
            ignoreLibraryRoot,
            includeRekordboxXml,
            includeTracks = true,
            playlistIds,
            pymixUrl,
            rekordboxXmlDir,
            serverId,
            username,
            useTracksInPlace,
        } = args;
        const pymixAuth = createPymixAuth({ pymixUrl, serverId, username });

        // Pause the watch-dir uploader for the duration of this download: its
        // concurrent uploads to the same host contend with the download stream
        // and can drop it mid-transfer. A batch already being sent steps aside after
        // the file it is on, so the two don't overlap. The pause always ends in the
        // finally so a failed download can't wedge the poller off.
        const folderAside = watchPause.begin(inFlightPoll);
        // From the first moment, so Cancel works before the server has answered at all.
        const abort = new AbortController();
        activeDownload = abort;
        try {
            await untilCancelled(folderAside, abort.signal);
            // Filebrowser auth that self-heals on a 401 by re-logging in with the
            // stored password — the token (~2h) can lapse before a long download.
            const fbAuth = createFbAuth({
                event,
                filebrowserUrl,
                initialToken: filebrowserToken,
                serverId,
                username,
            });

            // Scan local music directory for existing tracks, plus the ones still
            // where the user uploaded them from: pymix leaves those out of the zip
            // and points the XML at them.
            const inPlace = useTracksInPlace
                ? await untilCancelled(
                      findInPlace(pymixAuth, pymixUrl, playlistIds, !ignoreLibraryRoot),
                      abort.signal,
                  )
                : null;
            // Never download what an unplugged root would have covered without the
            // user saying so (#214 point 11). The preview blocks it first; this is
            // the backstop.
            if (inPlace?.libraryRoot?.status === 'unavailable') {
                throw new Error(
                    `${LIBRARY_ROOT_UNAVAILABLE_PREFIX}Your library folder ${inPlace.libraryRoot.root} is unavailable. ${inPlace.libraryRoot.reason}`,
                );
            }
            const inPlaceTracks = inPlace?.tracks ?? [];
            const localTracks: Array<InPlaceTrack | LocalTrack> = [
                ...(await scanLocalTracks()),
                ...inPlaceTracks,
            ];
            const tracksInPlace = inPlaceTracks.length;

            const appPath = getAppPath();
            if (!fs.existsSync(appPath)) {
                fs.mkdirSync(appPath, { recursive: true });
            }
            // The XML goes where the user asked for it, defaulting alongside the
            // tracks. Resolved up front: both branches below write it.
            const xmlDir =
                rekordboxXmlDir && rekordboxXmlDir.length > 0 ? rekordboxXmlDir : appPath;
            const xmlDestPath = path.join(xmlDir, XML_FILENAME);
            const ensureXmlDir = () => {
                if (!fs.existsSync(xmlDir)) fs.mkdirSync(xmlDir, { recursive: true });
            };

            const downloadBody = {
                direction: 'download',
                includeRekordboxXml: Boolean(includeRekordboxXml),
                includeTracks,
                localTracks,
                options: {
                    fuzzyMatch: true,
                    includeMetadata: true,
                },
                playlists: playlistIds.map((id) => ({ id, source: 'subbox' })),
                user_root: getMusicPath(),
            };

            // A pymix with download jobs: the server prepares the list, and the
            // tracks come one request each (laker-93/pymix#346, #347). Null from an
            // older pymix, which gets the one-zip download below.
            const job = await untilCancelled(
                startDownloadJob(pymixAuth, pymixUrl, downloadBody),
                abort.signal,
            );
            if (job) {
                // What pymix and the log hear about this run (POST /sync/download_report).
                const run = new DownloadRun({ pymixAuth, pymixUrl });
                run.start(job.jobId);
                const sendProgress = (progress: DownloadProgress) => {
                    if (!event.sender.isDestroyed()) {
                        event.sender.send('sync:download-progress', progress);
                    }
                };
                try {
                    const ready = await waitForDownloadJob(
                        pymixAuth,
                        pymixUrl,
                        job,
                        (status) =>
                            sendProgress({
                                activeTracks: [],
                                bytesDone: 0,
                                bytesTotal: 0,
                                nDone: status.nProcessed,
                                nTotal: status.nTotal,
                                phase: (status.phase === 'xml' ||
                                status.phase === 'collect' ||
                                status.phase === 'manifest'
                                    ? status.phase
                                    : 'manifest') as DownloadProgress['phase'],
                                tracksFailed: 0,
                                tracksSkipped: 0,
                            }),
                        abort.signal,
                        run,
                    );

                    // As below: pymix wrote their new paths into this download.
                    if (inPlace && inPlace.moved.length > 0) {
                        await recordMovedTracks(pymixAuth, pymixUrl, inPlace.moved);
                    }

                    const musicPath = getMusicPath();
                    const entries = ready.tracks ?? [];
                    run.prepared({
                        bytesTotal: entries.reduce((sum, entry) => sum + entry.size, 0),
                        tracksTotal: entries.length,
                    });
                    // Only what isn't already here, and no x2 for an unzip any more.
                    const needed = entries
                        .filter((entry) => {
                            const dest = destinationFor(musicPath, entry.relativePath);
                            return !dest || !alreadyDownloaded(dest, entry.size);
                        })
                        .reduce((sum, entry) => sum + entry.size, 0);
                    const free = await freeBytes(musicPath);
                    if (free !== null && needed > free) {
                        throw new Error(
                            `This download needs ${formatGigabytes(needed)} free on this computer, ` +
                                `and there is ${formatGigabytes(free)}. Free up some space and press ` +
                                `Download again.`,
                        );
                    }

                    fs.mkdirSync(musicPath, { recursive: true });
                    const fetched = await fetchTracks({
                        auth: pymixAuth,
                        entries,
                        jobId: ready.jobId,
                        musicPath,
                        onProgress: sendProgress,
                        pymixUrl,
                        run,
                        signal: abort.signal,
                    });
                    // pymix tagged these files before listing them: cache their ids
                    // now, as the unzip does, so the next scan needn't reopen them.
                    cacheSubboxIdsForNewFiles(fetched.downloaded);

                    let xmlPath: string | undefined;
                    if (ready.xmlFilename) {
                        run.xml();
                        ensureXmlDir();
                        await fetchDownloadsFile(
                            pymixAuth,
                            pymixUrl,
                            ready.xmlFilename,
                            xmlDestPath,
                            run,
                        );
                        xmlPath = xmlDestPath;
                    }

                    if (fetched.failed.length > 0) {
                        const n = fetched.failed.length;
                        run.finish('partial', `${n} of ${entries.length} tracks failed`);
                        throw new Error(
                            `${n} of ${entries.length} ${entries.length === 1 ? 'track' : 'tracks'} ` +
                                `didn't download (${fetched.failed[0].relativePath}: ` +
                                `${fetched.failed[0].reason}). Press Download again to fetch ` +
                                `${n === 1 ? 'it' : 'them'}: tracks already downloaded aren't ` +
                                `downloaded twice.`,
                        );
                    }
                    console.log(
                        `[download] job ${ready.jobId}: ${fetched.downloaded.length} downloaded, ` +
                            `${fetched.skipped} already here`,
                    );
                    run.finish('completed');
                    return {
                        musicPath,
                        tracksExported: entries.length,
                        tracksInPlace,
                        warnings: ready.warnings || undefined,
                        xmlPath,
                    };
                } catch (err) {
                    // A no-op after `partial`: the first finish wins.
                    run.finish(err instanceof DownloadCancelled ? 'cancelled' : 'failed', err);
                    throw err;
                }
            }

            // Step 1: have pymix prepare the one file this download is — the tracks
            // zip, that zip with the Rekordbox XML inside it, or (includeTracks
            // false) the XML on its own.
            const syncResponse = await withPymixAuth<{
                downloadFilename?: null | string;
                nTracksExported: number;
                reason: string;
                success: boolean;
                xmlIncluded?: boolean;
                zipPath?: null | string;
            }>(pymixAuth, (cookie) =>
                axios.post(`${pymixUrl}/sync/playlists`, downloadBody, {
                    headers: { Cookie: cookie },
                    httpsAgent,
                    timeout: 0,
                }),
            );

            if (!syncResponse.data.success) {
                throw new Error(`Sync failed: ${syncResponse.data.reason}`);
            }

            // pymix has written their new paths into this download: record them, so
            // later downloads on any device find them with no search (#222). Only
            // here, never from the preview. Best effort: the next download searches
            // again.
            if (inPlace && inPlace.moved.length > 0) {
                await recordMovedTracks(pymixAuth, pymixUrl, inPlace.moved);
            }

            const { downloadFilename, nTracksExported, xmlIncluded, zipPath } = syncResponse.data;

            if (!includeTracks) {
                // Metadata-only: the XML *is* the download.
                if (!xmlIncluded || !downloadFilename) {
                    throw new Error(
                        'This server does not support downloading the Rekordbox XML on its own yet.',
                    );
                }
                ensureXmlDir();
                await downloadFileFromFilebrowser(
                    filebrowserUrl,
                    fbAuth,
                    downloadFilename,
                    xmlDestPath,
                );
                return {
                    musicPath: getMusicPath(),
                    tracksExported: 0,
                    tracksInPlace,
                    xmlPath: xmlDestPath,
                };
            }

            // Step 2: Download the zip from filebrowser. pymix names the file it
            // wrote; older ones only return zipPath, which omits the .zip suffix.
            const zipFileName = downloadFilename ?? `${path.basename(zipPath ?? '')}.zip`;
            const localZipPath = path.join(appPath, zipFileName);
            await downloadFileFromFilebrowser(filebrowserUrl, fbAuth, zipFileName, localZipPath);

            // Step 3: Unzip and merge into app directory (zip contains music/ prefix),
            // lifting the Rekordbox XML out of it into the user's XML folder.
            // unzipAndMerge primes the SUBBOX_ID cache for the files it writes.
            let xmlPath: string | undefined;
            if (xmlIncluded) {
                ensureXmlDir();
                xmlPath = xmlDestPath;
            }
            await unzipAndMerge(
                localZipPath,
                appPath,
                xmlIncluded ? { [XML_FILENAME]: xmlDestPath } : {},
            );

            // Clean up the zip
            try {
                fs.unlinkSync(localZipPath);
            } catch {
                // ignore cleanup errors
            }

            if (includeRekordboxXml && !xmlIncluded) {
                // The server predates the XML-in-the-zip change, so fall back to
                // asking for it separately. Only safe here because this is the
                // desktop app: the browser is the side that drops a second
                // download. Removable once every deployed pymix has pymix#118.
                console.log('[Subbox] Exporting Rekordbox XML with playlistIds:', playlistIds);
                await withPymixAuth(pymixAuth, (cookie) =>
                    axios.post(
                        `${pymixUrl}/rekordbox/export`,
                        { playlistIds, user_root: getMusicPath() },
                        { headers: { Cookie: cookie }, httpsAgent, timeout: 0 },
                    ),
                );
                ensureXmlDir();
                await downloadFileFromFilebrowser(
                    filebrowserUrl,
                    fbAuth,
                    XML_FILENAME,
                    xmlDestPath,
                );
                xmlPath = xmlDestPath;
            }

            return {
                musicPath: getMusicPath(),
                tracksExported: nTracksExported,
                tracksInPlace,
                xmlPath,
            };
        } finally {
            if (activeDownload === abort) activeDownload = null;
            watchPause.end();
        }
    },
);

/** The download in flight, for sync:cancel-download. One at a time: the screen
 *  that starts one shows its progress until it ends. */
let activeDownload: AbortController | null = null;

ipcMain.handle('sync:cancel-download', async (): Promise<void> => {
    activeDownload?.abort();
});

/** Bytes free where a download puts tracks, for the preview; null if unknown. */
ipcMain.handle('sync:free-space', async (): Promise<null | number> => freeBytes(getMusicPath()));

/** As the preview counts them (formatBytes): the same disk read 15.4 GB there and 16.3 here. */
function formatGigabytes(bytes: number): string {
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

ipcMain.handle('sync:get-local-tracks', async (): Promise<LocalTrack[]> => {
    return scanLocalTracks();
});

// The error message prefix for a download blocked by an unavailable library root.
// The renderer matches on it, as on STORAGE_LIMIT_EXCEEDED:, since an IPC rejection
// carries only a message.
const LIBRARY_ROOT_UNAVAILABLE_PREFIX = 'LIBRARY_ROOT_UNAVAILABLE:';

/**
 * The tracks in these playlists found on this machine (#214): where they were
 * uploaded from, or under this device's library root unless `useRoot` is false.
 */
function findInPlace(
    pymixAuth: PymixAuth,
    pymixUrl: string,
    playlistIds: string[],
    useRoot: boolean,
): Promise<InPlaceResult> {
    return findInPlaceTracks({
        libraryRoot: useRoot ? getLibraryRoot() : null,
        playlistIds,
        post: (ids) =>
            withPymixAuth<{
                locations: Record<string, string>;
                relativePaths?: Record<string, string>;
            }>(pymixAuth, (cookie) =>
                axios.post(
                    `${pymixUrl}/tracks/locations`,
                    { playlistIds: ids },
                    { headers: { Cookie: cookie }, httpsAgent },
                ),
            ),
    });
}

/** Send the new relative path of tracks found moved under the root (#222). */
async function recordMovedTracks(
    pymixAuth: PymixAuth,
    pymixUrl: string,
    moved: MovedTrack[],
): Promise<void> {
    const entries = movedTrackEntries(moved);
    const recorded = await recordTrackLocations({
        entries,
        post: (chunk) =>
            withPymixAuth<{ recorded: string[] }>(pymixAuth, (cookie) =>
                axios.post(
                    `${pymixUrl}/tracks/locations/record`,
                    { tracks: chunk },
                    { headers: { Cookie: cookie }, httpsAgent },
                ),
            ),
    });
    console.log(`[sync] recorded the new path of ${recorded} of ${entries.length} moved track(s)`);
}

// The download preview's half of sync:download-playlists' useTracksInPlace, so the
// plan counts these tracks as present before the user downloads.
ipcMain.handle(
    'sync:find-in-place-tracks',
    async (
        _event,
        args: {
            ignoreLibraryRoot?: boolean;
            playlistIds: string[];
            pymixUrl: string;
            serverId?: string;
            username?: string;
        },
    ): Promise<InPlaceResult> => {
        const { ignoreLibraryRoot, playlistIds, pymixUrl, serverId, username } = args;
        return findInPlace(
            createPymixAuth({ pymixUrl, serverId, username }),
            pymixUrl,
            playlistIds,
            !ignoreLibraryRoot,
        );
    },
);

// ── Library root (#214 stage 2, #219) ───────────────────────────────────────

/** This device's library root, or null when none is set. */
export function getLibraryRoot(): null | string {
    const root = store.get(LIBRARY_ROOT_SETTING);
    return typeof root === 'string' && root.length > 0 ? root : null;
}

ipcMain.handle('sync:get-library-root', async (): Promise<null | string> => getLibraryRoot());

ipcMain.handle('sync:select-library-root', async (): Promise<null | string> => {
    const { dialog: electronDialog } = await import('electron');
    const result = await electronDialog.showOpenDialog({
        buttonLabel: 'Select Folder',
        properties: ['openDirectory'],
        title: 'Select Your Music Library Folder',
    });
    return result.filePaths[0] || null;
});

// Set (a folder that passes checkLibraryRoot) or clear (null) the root.
ipcMain.handle(
    'sync:set-library-root',
    async (_event, root: null | string): Promise<LibraryRootCheck> => {
        if (root === null) {
            store.delete(LIBRARY_ROOT_SETTING);
            return { ok: true };
        }
        const check = await checkLibraryRoot(root);
        if (check.ok) store.set(LIBRARY_ROOT_SETTING, root);
        return check;
    },
);

ipcMain.handle('sync:check-library-root', async (_event, root: string) => checkLibraryRoot(root));

/** Whether `dir` is this device's library root or inside it (#221). False with no root. */
ipcMain.handle('sync:is-under-library-root', async (_event, dir: string): Promise<boolean> => {
    const root = getLibraryRoot();
    return Boolean(root && dir && isAtOrUnderRoot(root, dir));
});

/**
 * Give the tracks already uploaded from under this device's root their path under
 * it, so another device can find them under its own (#219). See
 * backfillLibraryRoot.
 */
ipcMain.handle(
    'sync:backfill-library-root',
    async (
        _event,
        args: { playlistIds: string[]; pymixUrl: string; serverId?: string; username?: string },
    ): Promise<null | { recorded: number; underRoot: number }> => {
        const { playlistIds, pymixUrl, serverId, username } = args;
        const root = getLibraryRoot();
        if (!root) return null;
        const pymixAuth = createPymixAuth({ pymixUrl, serverId, username });
        return backfillLibraryRoot({
            playlistIds,
            postLocations: (ids) =>
                withPymixAuth<{ locations: Record<string, string> }>(pymixAuth, (cookie) =>
                    axios.post(
                        `${pymixUrl}/tracks/locations`,
                        { playlistIds: ids },
                        { headers: { Cookie: cookie }, httpsAgent },
                    ),
                ),
            postRecord: (chunk) =>
                withPymixAuth<{ recorded: string[] }>(pymixAuth, (cookie) =>
                    axios.post(
                        `${pymixUrl}/tracks/locations/record`,
                        { tracks: chunk },
                        { headers: { Cookie: cookie }, httpsAgent },
                    ),
                ),
            root,
        });
    },
);

// ── Choose where downloaded Rekordbox XML is saved ─────────────────────────

ipcMain.handle('sync:select-xml-directory', async (): Promise<null | string> => {
    const { dialog: electronDialog } = await import('electron');
    const result = await electronDialog.showOpenDialog({
        buttonLabel: 'Select Folder',
        properties: ['openDirectory', 'createDirectory'],
        title: 'Select Rekordbox XML Download Folder',
    });
    return result.filePaths[0] || null;
});

/** Default directory the Rekordbox XML is saved to when the user hasn't picked one. */
ipcMain.handle('sync:get-default-xml-directory', async (): Promise<string> => {
    return getAppPath();
});

/** Open a folder in the OS file manager. */
ipcMain.handle('sync:open-folder', async (_event, folderPath: string): Promise<void> => {
    if (folderPath) await shell.openPath(folderPath);
});

/** Reveal a file in the OS file manager, highlighting it within its folder. */
ipcMain.handle('sync:reveal-file', async (_event, filePath: string): Promise<void> => {
    if (filePath) shell.showItemInFolder(filePath);
});

// ── Watch directory for auto-upload ────────────────────────────────────────

const AUDIO_EXTENSIONS = new Set(AUDIO_FILE_EXTENSIONS.map((ext) => `.${ext}`));

export interface WatchProgress {
    currentFile: string;
    /**
     * Basenames of files that stop before their end (`isCutShort`): a download that
     * stalled. Not tagged or uploaded until they change and are whole (#112).
     */
    incompleteFiles: string[];
    /** With `error`: the server can't be reached. The watcher carries on once it can. */
    offline?: boolean;
    /** `paused`: a download is running, and goes first. */
    phase: 'error' | 'idle' | 'paused' | 'scanning' | 'uploading';
    /** With `error` and a `currentFile`: why that file wasn't sent, in plain words. */
    reason?: string;
    /**
     * Basenames of files sitting in the watch dir that TagLib could not open, so
     * they could not be given a SUBBOX_ID and are absent from `total`. Re-reported
     * on every pass they remain in the folder: without them the panel showed a
     * clean `uploaded=N/N` while quietly dropping tracks (#110).
     */
    skippedFiles: string[];
    /** With `error`: the library has no room for the new files, in plain words. */
    storageFull?: string;
    total: number;
    uploaded: number;
}

/** How often a full library is asked about again, for files it had no room for. */
const WATCH_STORAGE_RECHECK_MS = 60_000;
/** How often a watcher that lost the connection looks for it. */
const WATCH_PROBE_MS = 5_000;

let watchInterval: null | ReturnType<typeof setInterval> = null;
/** SUBBOX_IDs confirmed present on the server — avoids redundant presence checks. */
const knownPresentIds = new Set<string>();
/**
 * SUBBOX_IDs a poll pass is uploading right now. Marked *before* the upload
 * starts, whereas knownPresentIds is only marked once it finishes — so without
 * this a second pass sees an in-flight file as still missing on the server and
 * re-sends the same bytes. Belt-and-braces behind the re-entrancy guard below.
 */
const inFlightUploadIds = new Set<string>();
/**
 * Watch-dir files the library already has under another id: a Rekordbox upload
 * tags only the server's copy, so the user's own file got a fresh SUBBOX_ID here
 * that pymix doesn't know, and only POST /tracks/by_location recognises it (#355).
 * Keyed by path, since the file's own tag never matches; without this every poll
 * would ask again.
 */
const knownPresentPaths = new Set<string>();
/**
 * Per-file (size, mtime) recorded by the *previous* poll pass, keyed by path. A
 * file only counts as finished once a pass observes both unchanged from the last
 * one — a downloader still writing into it changes at least one of them between
 * polls. This has to run before tagging: TagLib can open a truncated file just
 * fine (the ID3 header sits at the front, which a partial download already has),
 * and writing the SUBBOX_ID tag itself changes the file, so checking after
 * tagging would make every file look "changed" forever. See issue #85.
 */
const fileStabilityHistory = new Map<string, { mtimeMs: number; size: number }>();
/**
 * Bumped by every `sync:start-watch`. A poll pass captures the value it started
 * under and stops as soon as it no longer matches, so restarting the watcher
 * (auto-resume on launch, or the Start Watching button) can't leave the
 * previous watcher's pass uploading — and reporting progress — alongside it.
 */
let watchGeneration = 0;
/** What the watcher last told the Watch page, for a page that opens after it was said. */
let lastWatchProgress: null | WatchProgress = null;

// On while a bulk download (download-playlists) is streaming from the same
// host the watch poller uploads to. The poller skips its cycle, and a batch waits
// between two files, because concurrent uploads contend with the download stream and
// can drop it mid-transfer (the socket reset that previously hung the download).
const watchPause = createWatchPause();
/**
 * The currently-running poll cycle, if any. A download waits for it to end or step
 * aside before it starts streaming, so the two don't overlap.
 */
let inFlightPoll: null | Promise<void> = null;

// ── SUBBOX_ID tag helpers ──────────────────────────────────────────────────

interface SubboxIdCacheEntry {
    mtimeMs: number;
    size: number;
    subboxId: string;
}

function getAudioFiles(dirPath: string): string[] {
    if (!fs.existsSync(dirPath)) return [];

    const files: string[] = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });

    for (const entry of entries) {
        // Skip hidden directories (e.g. .Spotlight-V100, .fseventsd) — they are
        // macOS system folders that are not readable without elevated permissions.
        if (entry.isDirectory() && entry.name.startsWith('.')) continue;

        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            files.push(...getAudioFiles(fullPath));
        } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (AUDIO_EXTENSIONS.has(ext)) {
                files.push(fullPath);
            }
        }
    }

    return files;
}

/**
 * True once `history` has already seen this exact (size, mtime) for `filePath` —
 * i.e. nothing wrote to it between the previous poll and this one. Always
 * records the current stat before returning, so the *next* call is the one that
 * can return true for a file that just stopped changing.
 *
 * A file that disappears between the directory listing and the stat (e.g.
 * renamed away mid-poll) is treated as unstable and its history is dropped —
 * if it reappears later it must re-earn stability rather than compare against
 * a stale reading.
 */
function isFileSizeStable(
    filePath: string,
    history: Map<string, { mtimeMs: number; size: number }>,
): boolean {
    let stat: fs.Stats;
    try {
        stat = fs.statSync(filePath);
    } catch {
        history.delete(filePath);
        return false;
    }

    const previous = history.get(filePath);
    history.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size });

    return (
        previous !== undefined && previous.size === stat.size && previous.mtimeMs === stat.mtimeMs
    );
}

/**
 * A watched file's path under the server's watch/ folder: the one it has in the user's
 * folder. Its name alone put every "01 Intro.mp3" of a folder of albums in one place, where
 * only the first was kept and all of them were counted as uploaded (#86).
 */
function watchPathOf(watchDir: string, filePath: string): string {
    return path.relative(watchDir, filePath).split(path.sep).join('/');
}

// ── SUBBOX_ID cache ──────────────────────────────────────────────────────────
// Reading SUBBOX_ID means opening every file with TagLib — exactly the per-file
// I/O the filename-parsing fast path in scanLocalTracks otherwise avoids. Cache
// each file's id keyed by (path, mtimeMs, size) so a later scan only reopens
// files that are new or have changed since they were last read.

const isDevelopment = process.env.NODE_ENV === 'development';
const subboxIdCacheStorePath = isDevelopment
    ? path.normalize(`${app.getPath('userData')}-dev`)
    : path.normalize(app.getPath('userData'));

const subboxIdCacheStore = new Store<{ entries: Record<string, SubboxIdCacheEntry> }>({
    cwd: subboxIdCacheStorePath,
    defaults: { entries: {} },
    name: 'subbox-id-cache',
});

/**
 * Every file under `root` the SUBBOX_ID cache holds, by its subbox_id. Free: no file
 * is opened, so it knows only what a scan or a download has already read, which is
 * every file a download wrote (cacheSubboxIdsForNewFiles).
 */
export function cachedPathsBySubboxId(root: string): Map<string, string> {
    const under = path.resolve(root) + path.sep;
    const byId = new Map<string, string>();
    for (const [filePath, entry] of Object.entries(loadSubboxIdCache())) {
        if (filePath.startsWith(under) && !byId.has(entry.subboxId)) {
            byId.set(entry.subboxId, filePath);
        }
    }
    return byId;
}

/**
 * Record SUBBOX_IDs for files just written to disk, e.g. after a download unzips
 * new tracks. pymix always tags a track before zipping it up, so the id is already
 * sitting in the file we just wrote — reading it now means scanLocalTracks doesn't
 * need to reopen these files again on the next preview/download.
 */
function cacheSubboxIdsForNewFiles(filePaths: string[]): void {
    const audioFiles = filePaths.filter((p) => AUDIO_EXTENSIONS.has(path.extname(p).toLowerCase()));
    if (audioFiles.length === 0) return;

    const cache = loadSubboxIdCache();
    let changed = false;
    for (const filePath of audioFiles) {
        try {
            const stat = fs.statSync(filePath);
            const result = resolveSubboxId(filePath, stat, cache);
            if (result.changed) changed = true;
        } catch {
            // File vanished or unreadable — the next scan will handle it normally.
        }
    }
    if (changed) saveSubboxIdCache(cache);
}

function loadSubboxIdCache(): Record<string, SubboxIdCacheEntry> {
    return subboxIdCacheStore.get('entries');
}

/**
 * Resolve a file's SUBBOX_ID, reusing `cache` when the file's mtime/size match what
 * was cached last time, and falling back to a real TagLib read otherwise. Mutates
 * `cache` in place; callers batch entries and persist once via saveSubboxIdCache
 * after processing a whole directory/list, rather than writing to disk per file.
 */
function resolveSubboxId(
    filePath: string,
    stat: fs.Stats,
    cache: Record<string, SubboxIdCacheEntry>,
): { changed: boolean; subboxId: null | string } {
    const cached = cache[filePath];
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return { changed: false, subboxId: cached.subboxId };
    }

    const subboxId = readSubboxId(filePath);
    if (subboxId) {
        cache[filePath] = { mtimeMs: stat.mtimeMs, size: stat.size, subboxId };
        return { changed: true, subboxId };
    }

    // No tag present now, but a stale entry from before the file changed exists.
    if (cached) {
        delete cache[filePath];
        return { changed: true, subboxId: null };
    }
    return { changed: false, subboxId: null };
}

function saveSubboxIdCache(entries: Record<string, SubboxIdCacheEntry>): void {
    subboxIdCacheStore.set('entries', entries);
}

ipcMain.handle('sync:select-watch-directory', async (): Promise<null | string> => {
    const { dialog: electronDialog } = await import('electron');
    const result = await electronDialog.showOpenDialog({
        properties: ['openDirectory'],
        title: 'Select Watch Directory',
    });
    return result.filePaths[0] || null;
});

ipcMain.handle(
    'sync:start-watch',
    async (
        event,
        args: {
            filebrowserToken: string;
            filebrowserUrl: string;
            pollIntervalMs?: number;
            pymixUrl: string;
            serverId: string;
            username: string;
            watchDir: string;
        },
    ): Promise<void> => {
        const {
            filebrowserToken,
            filebrowserUrl,
            pollIntervalMs = 10000,
            pymixUrl,
            serverId,
            username,
            watchDir,
        } = args;

        // Stop any existing watcher. Bumping the generation also retires any poll
        // pass it still has in flight — clearInterval alone can't stop one.
        if (watchInterval) {
            clearInterval(watchInterval);
            watchInterval = null;
        }
        const generation = ++watchGeneration;
        /** False once a later `sync:start-watch` has superseded this watcher. */
        const isCurrent = () => generation === watchGeneration;

        // Waiting out a retired pass and clearing the caches both happen in the
        // deferred startup below, not here: this handler must resolve as soon as
        // the watcher is requested so the renderer can flip the button.

        const pymixAuth = createPymixAuth({ pymixUrl, serverId, username });

        const sendProgress = (progress: WatchProgress) => {
            if (!isCurrent()) return;
            lastWatchProgress = progress;
            event.sender.send('sync:watch-progress', progress);
        };

        // The filebrowser token (~2h) outlives by far less than this long-running
        // poller, so refresh it in place on a 401 instead of failing/logging out.
        // The password lives in the main-process safeStorage store.
        let fbToken = filebrowserToken;
        let fbRefreshInFlight: null | Promise<null | string> = null;

        const refreshFbToken = (): Promise<null | string> => {
            if (!fbRefreshInFlight) {
                fbRefreshInFlight = (async () => {
                    const password = getStoredPassword(serverId);
                    if (!password) return null;
                    const res = await axios.post<string>(
                        `${filebrowserUrl}/api/login`,
                        { password, username },
                        { httpsAgent },
                    );
                    fbToken = res.data;
                    // Keep the renderer store canonical so restarts / other sync
                    // operations start with a valid token.
                    event.sender.send('sync:filebrowser-token-refreshed', fbToken);
                    return fbToken;
                })().finally(() => {
                    fbRefreshInFlight = null;
                });
            }
            return fbRefreshInFlight;
        };

        // Filebrowser request that refreshes the token once on a 401 and retries.
        const fbRequest = async (
            config: AxiosRequestConfig,
            retried = false,
        ): Promise<AxiosResponse> => {
            try {
                return await axios.request({
                    ...config,
                    headers: { ...config.headers, 'X-Auth': fbToken },
                    httpsAgent,
                });
            } catch (err) {
                if (!retried && axios.isAxiosError(err) && err.response?.status === 401) {
                    const token = await refreshFbToken();
                    if (token) return fbRequest(config, true);
                }
                throw err;
            }
        };

        // The files the library last had no room for, and what was said about them.
        let noRoom: null | { at: number; files: string; text: string } = null;

        const pollAndUpload = async () => {
            // Skip while a bulk download is in progress — concurrent uploads to
            // the same host contend with the download stream and can drop it
            // mid-transfer. The next tick resumes once the download clears the flag.
            if (watchPause.on) return;
            if (!isCurrent()) return;
            try {
                sendProgress({
                    currentFile: '',
                    incompleteFiles: [],
                    phase: 'scanning',
                    skippedFiles: [],
                    total: 0,
                    uploaded: 0,
                });

                const audioFiles = getAudioFiles(watchDir);
                if (audioFiles.length === 0) {
                    sendProgress({
                        currentFile: '',
                        incompleteFiles: [],
                        phase: 'idle',
                        skippedFiles: [],
                        total: 0,
                        uploaded: 0,
                    });
                    fileStabilityHistory.clear();
                    return;
                }

                // Drop history for files that vanished since the last pass (uploaded
                // and cleared out by the downloader, deleted, renamed, ...) so a later
                // same-named file can't be compared against a stale reading.
                const audioFileSet = new Set(audioFiles);
                for (const trackedPath of fileStabilityHistory.keys()) {
                    if (!audioFileSet.has(trackedPath)) fileStabilityHistory.delete(trackedPath);
                }

                // Step 1: Only files whose size and mtime are unchanged since the
                // previous pass are treated as finished downloads — see
                // fileStabilityHistory's doc comment for why this has to happen
                // before tagging rather than after.
                const stableFiles = audioFiles.filter((f) =>
                    isFileSizeStable(f, fileStabilityHistory),
                );
                if (stableFiles.length === 0) {
                    sendProgress({
                        currentFile: '',
                        incompleteFiles: [],
                        phase: 'idle',
                        skippedFiles: [],
                        total: 0,
                        uploaded: 0,
                    });
                    return;
                }

                // Step 2: Read each stable file's SUBBOX_ID, if it has one. Nothing is
                // written yet: a file the library already has must be left as it is
                // (#355). A watch folder can be the user's own DJ library, and a file a
                // Rekordbox upload sent has no tag locally; giving it a fresh id would
                // write into that library for nothing. Only a file this pass is about
                // to upload gets an id written into it (step 3c).
                // A file TagLib cannot open at all can never be uploaded, so name it in
                // every progress event for the rest of this pass rather than letting it
                // vanish from the counts.
                const fileTagMap = new Map<string, null | string>(); // filePath → its tag
                const unwrittenIds = new Map<string, string>(); // filePath → the id it would get
                const skippedFiles: string[] = [];
                const incompleteFiles: string[] = [];
                for (const filePath of stableFiles) {
                    if (canOpenTags(filePath)) {
                        const tag = readSubboxId(filePath);
                        fileTagMap.set(filePath, tag);
                        if (!tag) unwrittenIds.set(filePath, mintWatchId(username, filePath));
                    }
                    // Half an M4A often can't be opened at all.
                    else if (isCutShort(filePath)) incompleteFiles.push(path.basename(filePath));
                    else skippedFiles.push(path.basename(filePath));
                }

                const validFiles = Array.from(fileTagMap.keys());
                if (validFiles.length === 0) {
                    sendProgress({
                        currentFile: '',
                        incompleteFiles,
                        phase: 'idle',
                        skippedFiles,
                        total: 0,
                        uploaded: 0,
                    });
                    return;
                }

                // A file is accounted for once it is confirmed on the server or is
                // already being uploaded — either way this pass must not re-send it.
                // A file that couldn't be tagged (read-only, say) has no id to be known by
                // but the one it was sent under. Without it, it went up again every pass.
                const isAccountedFor = (filePath: string) => {
                    if (knownPresentPaths.has(filePath)) return true;
                    const tag = fileTagMap.get(filePath) ?? unwrittenIds.get(filePath);
                    return !!tag && (knownPresentIds.has(tag) || inFlightUploadIds.has(tag));
                };

                // Step 3: Only check presence for tags not already confirmed on the
                // server. The cookie is routinely absent here — this poller outlives
                // any given renderer login — so withPymixAuth logs in on the 401.
                // Batched: pymix rejects more than 1000 ids at once, and a single
                // call left a watch folder of over 1000 files never uploading
                // anything (#355). Each batch's present ids are cached as it
                // returns, so future polls skip them.
                const uncheckedTags = validFiles
                    .filter((f) => !isAccountedFor(f))
                    .map((f) => fileTagMap.get(f) ?? unwrittenIds.get(f))
                    .filter((tag): tag is string => !!tag);
                if (uncheckedTags.length > 0) {
                    await fetchPresentIds(pymixAuth, pymixUrl, uncheckedTags, (presentIds) => {
                        for (const id of presentIds) knownPresentIds.add(id);
                    });
                }

                // Step 3b: a file with no tag, or a tag the library doesn't know, may
                // still be one it has: a Rekordbox upload tags only the server's copy,
                // never the user's file. Uploading it would put a second copy of the
                // track in the library (#355; Serato's step 3b and laker-93/pymix#231
                // are the same guard). Such a file is cached by path, since its own
                // tag never matches, and is not written to. If pymix can't answer,
                // this throws and the pass uploads nothing: the next poll asks again,
                // which beats duplicating a library.
                const unknownFiles = validFiles.filter((f) => !isAccountedFor(f));
                if (unknownFiles.length > 0) {
                    const libraryIdByPath = await libraryIdsByLocation(
                        pymixAuth,
                        pymixUrl,
                        unknownFiles,
                        getLibraryRoot(),
                    );
                    let adopted = 0;
                    for (const filePath of unknownFiles) {
                        if (!libraryIdByPath[filePath]) continue;
                        knownPresentPaths.add(filePath);
                        adopted += 1;
                    }
                    if (adopted > 0) {
                        console.log(
                            `[watch] ${adopted} file(s) with no id the library knows are ` +
                                `already in it, from an earlier upload of the same file`,
                        );
                    }
                }

                // Step 3c: what's left is new to the library. A file without a tag gets
                // one now, so the upload carries it and later polls find it present.
                const fileIdMap = new Map<string, string>(); // filePath → subboxId
                for (const filePath of validFiles) {
                    if (isAccountedFor(filePath)) continue;
                    // Before the tag: writing one moves the bytes a resumed download
                    // carries on from. Looked at again every pass, so it goes up once
                    // the rest has arrived.
                    if (isCutShort(filePath)) {
                        incompleteFiles.push(path.basename(filePath));
                        continue;
                    }
                    const id =
                        fileTagMap.get(filePath) ??
                        getOrCreateSubboxId(filePath, () => unwrittenIds.get(filePath)!);
                    if (id !== null) fileIdMap.set(filePath, id);
                    else skippedFiles.push(path.basename(filePath));
                }

                const missingFiles = Array.from(fileIdMap.keys());
                if (missingFiles.length === 0) {
                    sendProgress({
                        currentFile: '',
                        incompleteFiles,
                        phase: 'idle',
                        skippedFiles,
                        total: 0,
                        uploaded: 0,
                    });
                    return;
                }

                // The app finds these files' beats while they upload, as for a Rekordbox upload
                // (subbox-workspace#119). Each file carries its SUBBOX_ID (step 2), which pymix
                // keeps when it stages it; the intent also names its path under watch/, as a
                // drop's does. Waits for the intent (not the analysis), so a grid task made for
                // these tracks holds for the beats rather than running Beat This! itself.
                // This batch is one upload job (#119): its own page, and a row on the Uploads
                // list. Its tracks are named first, so pymix counts the later stages over them.
                const batchBytes = missingFiles.reduce((sum, f) => {
                    try {
                        return sum + fs.statSync(f).size;
                    } catch {
                        return sum;
                    }
                }, 0);
                // pymix drops a batch that doesn't fit without a word, after the whole of it
                // has been sent. So ask first, and say so.
                const files = missingFiles.join('\n');
                if (noRoom?.files !== files || Date.now() - noRoom.at > WATCH_STORAGE_RECHECK_MS) {
                    const { data } = await withPymixAuth<{
                        allowed?: boolean;
                        currentUsageBytes?: number;
                        maxStorageBytes?: number;
                    }>(pymixAuth, (cookie) =>
                        axios.get(`${pymixUrl}/user/storage_check`, {
                            headers: { Cookie: cookie },
                            httpsAgent,
                            params: { uploadSizeBytes: batchBytes },
                        }),
                    );
                    noRoom =
                        data?.allowed === false
                            ? {
                                  at: Date.now(),
                                  files,
                                  text: storageLimitText({
                                      fewer: 'files',
                                      maxBytes: data.maxStorageBytes ?? 0,
                                      uploadBytes: batchBytes,
                                      usedBytes: data.currentUsageBytes ?? 0,
                                  }),
                              }
                            : null;
                }
                if (noRoom) {
                    sendProgress({
                        currentFile: '',
                        incompleteFiles,
                        phase: 'error',
                        skippedFiles,
                        storageFull: noRoom.text,
                        total: missingFiles.length,
                        uploaded: 0,
                    });
                    return;
                }
                const uploadId = await createUploadJob({
                    label: `${path.basename(watchDir)}: ${missingFiles.length} file${missingFiles.length === 1 ? '' : 's'}`,
                    pymixAuth,
                    pymixUrl,
                    source: 'watch',
                    transfer: { bytes_total: batchBytes, files_total: missingFiles.length },
                });
                await nameUploadTracks({
                    pymixAuth,
                    pymixUrl,
                    tracks: missingFiles.map((f) => ({
                        subbox_id: fileIdMap.get(f)!,
                        watch_path: watchPathOf(watchDir, f),
                    })),
                    uploadId,
                });

                await sendWatchBeatsIntent({
                    account: { serverId, username },
                    pymixAuth,
                    pymixUrl,
                    tracks: missingFiles.map((f) => ({
                        path: f,
                        subboxId: fileIdMap.get(f)!,
                        watchPath: watchPathOf(watchDir, f),
                    })),
                });

                // Step 4: Upload missing files
                let uploaded = 0;
                let failed = 0;
                let bytesSent = 0;
                // Reports go one after another. The per-file ones aren't awaited, so
                // sent side by side the last 'running' could land after 'done' and
                // overwrite it, and pymix then showed a finished upload as "stopped
                // before it finished" once it went stale. The counts are taken
                // when report() is called, not when its turn comes.
                let reportChain: Promise<void> = Promise.resolve();
                const report = (state: 'done' | 'failed' | 'running') => {
                    const transfer = {
                        bytes_sent: bytesSent,
                        files_failed: failed,
                        files_sent: uploaded,
                        state,
                        ...(state === 'failed' && {
                            error: 'None of the files could be uploaded.',
                            error_kind: 'error',
                        }),
                    };
                    reportChain = reportChain.then(() =>
                        reportUploadJob({ pymixAuth, pymixUrl, transfer, uploadId }),
                    );
                    return reportChain;
                };
                // Wait out a dropped connection, so the batch goes on where it stopped. Failing
                // the rest of it instead left "7 of 50" on the Uploads list for good, its last
                // reports lost too, while a new batch sent the files. False once stopped.
                const connectionBack = async () => {
                    sendProgress({
                        currentFile: '',
                        incompleteFiles,
                        offline: true,
                        phase: 'error',
                        skippedFiles,
                        total: missingFiles.length,
                        uploaded,
                    });
                    while (isCurrent()) {
                        if (await waitForServer(filebrowserUrl, 0)) return true;
                        await new Promise((resolve) => setTimeout(resolve, WATCH_PROBE_MS));
                    }
                    return false;
                };
                for (const filePath of missingFiles) {
                    await watchPause.stepAside(
                        isCurrent,
                        () =>
                            sendProgress({
                                currentFile: '',
                                incompleteFiles,
                                phase: 'paused',
                                skippedFiles,
                                total: missingFiles.length,
                                uploaded,
                            }),
                        () => void report('running'),
                    );
                    // A newer watcher has taken over — leave the rest to it.
                    if (!isCurrent()) {
                        await report('failed');
                        return;
                    }

                    const fileName = path.basename(filePath);
                    const subboxId = fileIdMap.get(filePath)!;
                    const remotePath = watchPathOf(watchDir, filePath)
                        .split('/')
                        .map(encodeURIComponent)
                        .join('/');
                    const resourceUrl = `${filebrowserUrl}/api/resources/watch/${remotePath}`;
                    let fileContents: Buffer;
                    try {
                        fileContents = fs.readFileSync(filePath);
                    } catch (err) {
                        // Moved or deleted since the folder was looked at, which can be a
                        // whole download ago. The rest of the batch still goes up.
                        console.error(`Failed to read ${fileName}:`, err);
                        failed++;
                        void report('running');
                        continue;
                    }

                    const send = async (drops = 0): Promise<void> => {
                        sendProgress({
                            currentFile: fileName,
                            incompleteFiles,
                            phase: 'uploading',
                            skippedFiles,
                            total: missingFiles.length,
                            uploaded,
                        });
                        try {
                            await fbRequest({
                                data: fileContents,
                                headers: { 'Content-Type': 'application/octet-stream' },
                                method: 'POST',
                                url: `${resourceUrl}?override=false`,
                            });
                        } catch (err) {
                            // Dropped again and again with the server there: it's this file.
                            if (!isNetworkError(err) || drops >= 3) throw err;
                            if (!(await connectionBack())) throw err;
                            await send(drops + 1);
                        }
                    };

                    inFlightUploadIds.add(subboxId);
                    try {
                        try {
                            await send();
                        } catch (err) {
                            // A 409 is a file of that name still waiting to be imported. Only
                            // one of this size is this one, sent before a restart; any other
                            // is an older version, and this one goes up once it has gone.
                            const alreadySent =
                                axios.isAxiosError(err) &&
                                err.response?.status === 409 &&
                                (await fbRequest({ method: 'GET', url: resourceUrl }).then(
                                    (res) => res.data?.size === fileContents.length,
                                    () => false,
                                ));
                            if (!alreadySent) {
                                console.error(`Failed to upload ${fileName}:`, err);
                                failed++;
                                sendProgress({
                                    currentFile: fileName,
                                    incompleteFiles,
                                    phase: 'error',
                                    reason: plainReason(err),
                                    skippedFiles,
                                    total: missingFiles.length,
                                    uploaded,
                                });
                                void report('running');
                                continue;
                            }
                        }

                        knownPresentIds.add(subboxId);
                        uploaded++;
                        bytesSent += fileContents.length;
                        void report('running');
                    } finally {
                        inFlightUploadIds.delete(subboxId);
                    }
                }
                await report(uploaded === 0 && failed > 0 ? 'failed' : 'done');
                if (skippedFiles.length && uploadId) {
                    await reportUploadJob({
                        pymixAuth,
                        pymixUrl,
                        summary: { unreadable: skippedFiles.slice(0, 20) },
                        uploadId,
                    });
                }

                sendProgress({
                    currentFile: '',
                    incompleteFiles,
                    phase: 'idle',
                    skippedFiles,
                    total: missingFiles.length,
                    uploaded,
                });
            } catch (err) {
                console.error('Watch poll error:', err);

                // Only a genuine, unrecoverable auth failure should log the user out.
                // Filebrowser 401s are already refreshed-and-retried by fbRequest, so a
                // 401/403 reaching here means reauth failed (no saved password / bad
                // creds). Transient errors (network, 5xx) must not log the user out.
                const status = axios.isAxiosError(err) ? err.response?.status : undefined;
                if (status === 401 || status === 403) {
                    if (!isCurrent()) return;
                    if (watchInterval) {
                        clearInterval(watchInterval);
                        watchInterval = null;
                    }
                    knownPresentIds.clear();
                    knownPresentPaths.clear();
                    sendSessionExpired(event);
                    return;
                }

                sendProgress({
                    currentFile: '',
                    incompleteFiles: [],
                    offline: isNetworkError(err),
                    phase: 'error',
                    skippedFiles: [],
                    total: 0,
                    uploaded: 0,
                });
            }
        };

        // Run a poll cycle, tracking it as the in-flight poll so a concurrent
        // download can await it before streaming.
        const runPoll = (): Promise<void> => {
            // Only clear the marker if it still points at this pass — a retired
            // watcher's pass finishing must not erase the live one's, which would
            // let the interval guard below wave a second pass through.
            const poll: Promise<void> = pollAndUpload().finally(() => {
                if (inFlightPoll === poll) inFlightPoll = null;
            });
            inFlightPoll = poll;
            return poll;
        };

        // Give the renderer something to render the instant its progress panel
        // mounts. The first pass can take minutes on a large directory, and until
        // it emits its own scanning event there would otherwise be nothing at all
        // on screen — which is indistinguishable from a dropped click.
        sendProgress({
            currentFile: '',
            incompleteFiles: [],
            phase: 'scanning',
            skippedFiles: [],
            total: 0,
            uploaded: 0,
        });

        // Start the watcher without waiting for the first pass to finish. The pass
        // reports itself over sync:watch-progress exactly like every subsequent
        // one, so there is nothing for the caller to wait on — and awaiting it here
        // used to keep the renderer's `await ipc.invoke` pending for the whole first
        // upload, leaving the button on "Start Watching" the entire time.
        void (async () => {
            // The retired pass stops at its next file boundary; wait it out so the
            // two watchers never upload at once (and so it can't repopulate the sets
            // we are about to clear). Its errors are handled inside pollAndUpload.
            if (inFlightPoll) await inFlightPoll.catch(() => {});

            // A newer sync:start-watch (or a stop) arrived while we waited — it owns
            // the caches and the interval now, so this generation must not touch them.
            if (!isCurrent()) return;

            // Clear cached presence so a fresh startup check runs immediately
            knownPresentIds.clear();
            knownPresentPaths.clear();
            inFlightUploadIds.clear();

            // runPoll() marks inFlightPoll synchronously, so the interval armed on
            // the next line already sees the first pass and skips its early ticks.
            const firstPass = runPoll();

            // Then poll at interval. Skip the tick while a pass is still running: a
            // batch that outlasts the interval would otherwise have the next pass
            // stack on top of it, and since a file is only added to knownPresentIds
            // *after* its upload finishes, the overlapping pass sees it as still
            // missing and re-uploads it. Left unguarded that compounds — more passes,
            // more contention, 502s, retries — and never converges.
            watchInterval = setInterval(() => {
                if (inFlightPoll) return;
                runPoll().catch(console.error);
            }, pollIntervalMs);

            await firstPass;
        })().catch(console.error);
    },
);

ipcMain.handle('sync:stop-watch', async (): Promise<void> => {
    if (watchInterval) {
        clearInterval(watchInterval);
        watchInterval = null;
    }
    // Retire any pass still in flight — it stops at its next file boundary
    // rather than uploading on after the user pressed Stop Watching.
    watchGeneration++;
    lastWatchProgress = null;
    knownPresentIds.clear();
    knownPresentPaths.clear();
    inFlightUploadIds.clear();
});

ipcMain.handle('sync:last-watch-progress', (): null | WatchProgress => lastWatchProgress);

// ── Checking a drive (Download, #314) ───────────────────────────────────────

/** A track found on a drive, as a /sync/plan local track. */
interface DriveTrack {
    album?: string;
    artist: string;
    fromTag: boolean;
    subboxId?: string;
    title: string;
}

const driveSubboxIdCacheStore = new Store<{ entries: Record<string, SubboxIdCacheEntry> }>({
    cwd: subboxIdCacheStorePath,
    defaults: { entries: {} },
    name: 'drive-subbox-id-cache',
});

/**
 * Recursively scan any directory for audio tracks, reading ID3/metadata tags
 * first and falling back to path-derived values when tags are unavailable.
 */
async function scanDirectoryTracks(rootDir: string): Promise<DriveTrack[]> {
    // macOS writes an AppleDouble `._name.mp3` beside every file it copies to a
    // FAT or exFAT drive. It has an audio extension and no audio.
    const audioFiles = getAudioFiles(rootDir).filter((f) => !path.basename(f).startsWith('._'));

    // SUBBOX_ID first, so pymix matches a tagged file exactly rather than by name
    // (#314). In its own cache: scanLocalTracks prunes every entry outside the music
    // folder from the shared one, which would make every drive scan a cold one.
    const idCache = driveSubboxIdCacheStore.get('entries');
    let idCacheChanged = false;
    const seen = new Set<string>();
    const subboxIdOf = (filePath: string): string | undefined => {
        seen.add(filePath);
        try {
            const result = resolveSubboxId(filePath, fs.statSync(filePath), idCache);
            if (result.changed) idCacheChanged = true;
            return result.subboxId ?? undefined;
        } catch {
            return undefined;
        }
    };

    const readTrack = async (filePath: string): Promise<DriveTrack> => {
        const subboxId = subboxIdOf(filePath);
        const nameWithoutExt = path.basename(filePath, path.extname(filePath));

        // Derive path-based values (always needed as fallback)
        const rel = path.relative(rootDir, filePath);
        const parts = rel.split(path.sep);
        let pathArtist = '';
        let pathAlbum: string | undefined;
        if (parts.length >= 3) {
            pathArtist = parts[0];
            pathAlbum = parts[1];
        } else if (parts.length === 2) {
            pathArtist = parts[0];
        }

        // Fast path: parse artist/title directly from the filename
        const fromFilename = parseFilename(nameWithoutExt);
        if (fromFilename) {
            return {
                album: pathAlbum,
                artist: fromFilename.artist,
                fromTag: false,
                subboxId,
                title: fromFilename.title,
            };
        }

        // Slow path: open file and read tags
        let tagArtist: string | undefined;
        let tagAlbum: string | undefined;
        let tagTitle: string | undefined;
        try {
            const meta = await parseFile(filePath, {
                duration: false,
                skipCovers: true,
                skipPostHeaders: true,
            });
            tagArtist = meta.common.artist;
            tagAlbum = meta.common.album;
            tagTitle = meta.common.title;
        } catch {
            // tag read failed — fall back to path-derived values
        }

        const fromTag = !!(tagArtist && tagTitle);
        return {
            album: fromTag ? tagAlbum : pathAlbum,
            artist: fromTag ? tagArtist! : pathArtist || 'Unknown',
            fromTag,
            subboxId,
            title: fromTag ? tagTitle! : nameWithoutExt,
        };
    };

    // Process files concurrently, capped to avoid overwhelming the filesystem
    const CONCURRENCY = 20;
    const results: DriveTrack[] = new Array(audioFiles.length);
    const queue = audioFiles.map((f, i) => ({ filePath: f, index: i }));

    await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
            while (queue.length > 0) {
                const item = queue.shift()!;
                results[item.index] = await readTrack(item.filePath);
            }
        }),
    );

    // Forget files under this folder that are gone, so re-checking one USB after
    // another doesn't grow the cache forever. Other drives' entries stay.
    const under = path.resolve(rootDir) + path.sep;
    for (const cachedPath of Object.keys(idCache)) {
        if (cachedPath.startsWith(under) && !seen.has(cachedPath)) {
            delete idCache[cachedPath];
            idCacheChanged = true;
        }
    }
    if (idCacheChanged) driveSubboxIdCacheStore.set('entries', idCache);

    return results;
}

ipcMain.handle('sync:select-external-drive', async (): Promise<null | string> => {
    const { dialog: electronDialog } = await import('electron');
    const result = await electronDialog.showOpenDialog({
        buttonLabel: 'Select Folder',
        properties: ['openDirectory'],
        title: 'Select External Drive or Folder',
    });
    return result.filePaths[0] || null;
});

ipcMain.handle(
    'sync:scan-external-drive',
    async (_event, dirPath: string): Promise<DriveTrack[]> => {
        return scanDirectoryTracks(dirPath);
    },
);

// ── Beats for a drag-and-drop upload (subbox-workspace#119) ────────────────
//
// A drop goes through the user's watch/ folder, and pymix gives each file its subbox_id when it
// stages it, after the upload: too late for the app to key the file's beats on it. So the app
// names the id first: the file's own SUBBOX_ID, or a new one. The intent tells pymix which file
// under watch/ each id is for, and staging tags the file with it. Resolves once pymix has the
// intent (or it can't be sent), so the renderer uploads only after; the analysis carries on in
// the background. Null where the app can't analyse, or pymix turned the intent away: the server
// finds those tracks' beats itself, as before.

const DROP_INTENT_TIMEOUT_MS = 30_000;

// ── Beats for a watch-folder upload (subbox-workspace#119) ─────────────────

const sendWatchBeatsIntent = (args: {
    account: { serverId?: string; username?: string };
    pymixAuth: PymixAuth;
    pymixUrl: string;
    tracks: Array<{ path: string; subboxId: string; watchPath: string }>;
}): Promise<void> => {
    if (!args.tracks.length || !beatsSupported()) return Promise.resolve();
    return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, DROP_INTENT_TIMEOUT_MS);
        void startUploadBeats({
            account: args.account,
            onIntent: () => {
                clearTimeout(timer);
                resolve();
            },
            pymixAuth: args.pymixAuth,
            pymixUrl: args.pymixUrl,
            tracks: args.tracks.map(({ path: p, subboxId }) => ({ path: p, subboxId })),
            watchPaths: Object.fromEntries(args.tracks.map((t) => [t.subboxId, t.watchPath])),
        });
    });
};

ipcMain.handle(
    'sync:drop-beats',
    async (
        _event,
        args: {
            files: Array<{ path: string; watchPath: string }>;
            pymixUrl: string;
            serverId?: string;
            /** The drop's upload job (#119): the ids are named to it, beats or not. */
            uploadId?: null | string;
            username: string;
        },
    ): Promise<null | { beats: boolean; named: number }> => {
        const { files, pymixUrl, serverId, uploadId, username } = args;
        if (!files.length) return null;
        const tracks: BeatsTrack[] = [];
        const watchPaths: Record<string, string> = {};
        const seen = new Set<string>();
        for (const f of files) {
            let subboxId: null | string = null;
            try {
                subboxId = readSubboxId(f.path);
            } catch {
                // Unreadable tags: pymix will say the same when it stages it.
            }
            // Two dropped copies of one tagged file: the second gets an id of its own on the
            // server, so it isn't named or analysed here.
            if (subboxId && seen.has(subboxId)) continue;
            subboxId ??= randomUUID();
            seen.add(subboxId);
            tracks.push({ path: f.path, subboxId });
            watchPaths[subboxId] = f.watchPath;
        }
        const pymixAuth = createPymixAuth({ pymixUrl, serverId, username });
        // Named whether or not the app can find their beats: the upload job counts its
        // later stages over these ids, and staging gives each file its id.
        await nameUploadTracks({
            pymixAuth,
            pymixUrl,
            tracks: tracks.map((t) => ({
                subbox_id: t.subboxId,
                watch_path: watchPaths[t.subboxId],
            })),
            uploadId,
        });
        if (!beatsSupported()) return { beats: false, named: tracks.length };
        let accepted = false;
        await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, DROP_INTENT_TIMEOUT_MS);
            void startUploadBeats({
                account: { serverId, username },
                onIntent: (ok) => {
                    accepted = ok;
                    clearTimeout(timer);
                    resolve();
                },
                pymixAuth,
                pymixUrl,
                tracks,
                watchPaths,
            });
        });
        return { beats: accepted, named: tracks.length };
    },
);
