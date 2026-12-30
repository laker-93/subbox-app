import isElectron from 'is-electron';
import { createWithEqualityFn } from 'zustand/traditional';

import { isUploadForbidden, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { urlConfig } from '/@/renderer/config/url-config';
import { refreshPlaylistsAfterImport } from '/@/renderer/features/playlist-tree/hooks/use-playlist-tree';
import {
    type ImportProgress,
    type MissingTrack,
} from '/@/renderer/features/sync/components/shared';
import { forgetKept } from '/@/renderer/features/sync/store/kept-state';
import {
    createUploadJob,
    openUploadJob,
    refreshUploadJobs,
    transferReporter,
    updateUploadJob,
} from '/@/renderer/features/sync/store/upload-jobs-store';
import { invalidateTrackLists } from '/@/renderer/features/trash/api/track-trash';
import { queryClient } from '/@/renderer/lib/react-query';
import { toast } from '/@/shared/components/toast/toast';
import { LIBRARY_XML_PREFIX } from '/@/shared/constants/rekordbox';

/**
 * The one Rekordbox or Serato upload that is running, or has just finished.
 *
 * This lives here and not in the flow components because a run has to outlive the
 * screen that started it (laker-93/subbox-app#195). The file upload already runs in
 * the main process and carried on after the user left Upload, and so did the pymix
 * job it started. What didn't survive was the component: its poll loop stopped when
 * it unmounted, so the toast, the playlist refresh and any failure were lost, and
 * Upload came back on a fresh idle screen. That reads as "the upload failed", and the
 * obvious reaction, uploading again, overlaps two runs in `uploads/`.
 *
 * The components render a run from here and start one through `startRekordboxUpload`
 * / `startSeratoUpload`. Everything before the run (picking the XML or the crates,
 * the preview) stays component state, since leaving that behind loses nothing.
 *
 * The run itself is not persisted: it is what drives the transfer, and that stops with
 * the app. What the user sees of an upload is its pymix upload job (upload-jobs-store.ts,
 * subbox-workspace#119): the run reports its transfer there and links its import job to it,
 * and the job's page reads every stage back from pymix, after a restart too.
 */

const ipc = isElectron() ? window.api.ipc : null;

/** What the main process's `sync:upload-rekordbox-artwork` answers (rekordbox-artwork.ts). */
export interface RekordboxArtworkResult {
    alreadyHadArt: number;
    embedded: number;
    failed: Array<{ location: string; reason: string }>;
    needed: number;
    notInLibrary: number;
    unavailable?: string;
    withArt: number;
    xmlTracks: number;
}

export interface RekordboxUploadProgress {
    activeTracks?: string[];
    bytesSent?: number;
    bytesTotal?: number;
    currentTrack: string;
    /** The server can't be reached; the upload waits and carries on by itself. */
    offline?: boolean;
    phase: 'done' | 'error' | 'mapping-metadata' | 'matching' | 'uploading';
    total: number;
    uploaded: number;
}

/** What a Rekordbox run was started with, kept so "Retry" can start it again. */
export interface RekordboxUploadRequest {
    metadataOnly: boolean;
    /** Leaf names, for the main process's upload. */
    playlistNames: string[];
    /** The Rekordbox library folder (with master.db) the screen found or the user
     *  picked; the artwork step reads covers from it (#376). Null: the default. */
    rekordboxLibraryDir?: null | string;
    /** Full paths for pymix, or null for "every track" (metadata-only, none selected). */
    selectedPlaylistPaths: null | string[][];
    xmlPath: string;
}

// `dropped` holds tracks the XML lists that could never be uploaded: their tags leave
// nothing to match on. They are counted in neither totalTracksInXml nor the preview
// badge, so the completion screen names them rather than letting them vanish into a
// gap between two numbers.
export interface RekordboxUploadResult {
    dropped?: TrackProblem[];
    failed?: TrackProblem[];
    /** Not sent, as the library has them from another path; the import is told (`rbImport`). */
    matchedTracks?: Record<string, string>;
    /** Listed in the selection but not on disk where the XML says, so never sent
     *  (#338). Also counted in `skipped`. */
    missing?: MissingTrack[];
    skipped: number;
    totalTracksInXml?: number;
    /** Uploaded but not tagged on the server, so not imported (#310). */
    untagged?: TrackProblem[];
    uploaded: number;
}

export interface SeratoUploadProgress {
    activeTracks?: string[];
    bytesSent?: number;
    bytesTotal?: number;
    currentTrack: string;
    /** The server can't be reached; the upload waits and carries on by itself. */
    offline?: boolean;
    phase: 'checking' | 'done' | 'error' | 'identifying' | 'mapping-metadata' | 'uploading';
    total: number;
    uploaded: number;
}

export interface SeratoUploadRequest {
    crateKeys: string[][];
    cratesOnly: boolean;
    seratoFolder: string;
}

export interface SeratoUploadResult {
    dropped?: TrackProblem[];
    failed?: TrackProblem[];
    skipped: number;
    totalTracksInCrates: number;
    trackIdentities: Array<{ crate_path: string; subbox_id: string }>;
    /** Uploaded but not tagged on the server, so not imported (#310). */
    untagged?: TrackProblem[];
    uploaded: number;
}

export type UploadFormat = 'rekordbox' | 'serato';

export type UploadRun =
    | (UploadRunBase & {
          format: 'rekordbox';
          progress: null | RekordboxUploadProgress;
          request: RekordboxUploadRequest;
          uploadResult: null | RekordboxUploadResult;
      })
    | (UploadRunBase & {
          format: 'serato';
          progress: null | SeratoUploadProgress;
          request: SeratoUploadRequest;
          uploadResult: null | SeratoUploadResult;
      });

/** The parts of the current server a run needs. */
export interface UploadRunServer {
    fbToken?: string;
    id: string;
    username: string;
}

export type UploadRunStep =
    | 'done'
    | 'importing'
    | 'storage-exceeded'
    /** The tracks are on the server but tagging them didn't finish, so the way on
     *  is finishing the import, not uploading again (laker-93/pymix#237). */
    | 'tagging-failed'
    /** The upload threw before anything was imported. The flow takes the error back
     *  to its preview screen, where the user can try again, and clears the run. */
    | 'upload-error'
    | 'upload-failed'
    | 'upload-forbidden'
    | 'uploading';

interface TrackProblem {
    reason: string;
    trackName: string;
}

const ARTWORK_REFRESH_MS = [5_000, 20_000];

/** Rekordbox artwork sent after the import (#376): live on this run only. */
export type RekordboxArtworkState =
    | (RekordboxArtworkResult & { state: 'done' })
    | { error: string; state: 'failed' }
    | { state: 'running' };

interface UploadRunBase {
    /** Rekordbox runs only: covers read from Rekordbox once the import is done. */
    artwork?: RekordboxArtworkState;
    error: null | string;
    /** When the import's phase or counts last changed (ms since epoch), so the
     *  screen can say when it has stopped moving (laker-93/subbox-app#296). */
    importMovedAt: null | number;
    importProgress: ImportProgress | null;
    jobId: null | string;
    /** The transfer's last counts, kept through the tagging that follows it. */
    sent: null | { bytesSent?: number; bytesTotal?: number; done: number; total: number };
    /** The server this run belongs to, so a run is never shown to another account. */
    serverId: string;
    step: UploadRunStep;
    storageInfo: null | {
        currentUsageBytes: number;
        maxStorageBytes: number;
        remainingBytes?: number;
    };
    /** The pymix upload job this run is (#119), whose page shows it. Null on a pymix
     *  without upload jobs. */
    uploadId: null | string;
}

interface UploadRunState {
    run: null | UploadRun;
    /** Bumped per run, so a late update from a finished run can't land on its successor. */
    runToken: number;
}

export const useUploadRunStore = createWithEqualityFn<UploadRunState>()(() => ({
    run: null,
    runToken: 0,
}));

const IMPORT_POLL_MS = 3000;
// A failed progress poll says nothing about the job: pymix keeps running it. One
// stalled request through Cloudflare (a 524 after 100 s) used to end the run as
// "Import failed" while the import went on to finish (laker-93/subbox-app#215),
// so polling backs off and only gives up after this long of nothing but failures.
const IMPORT_POLL_GIVE_UP_MS = 10 * 60 * 1000;
const IMPORT_POLL_MAX_BACKOFF_MS = 30 * 1000;

/** What has to change for an import to count as moving: the pass it's in, and its counts. */
const importPosition = (prog: ImportProgress): string =>
    [prog.phase, prog.phase_n_processed, prog.n_tracks_processed, prog.percentage_complete].join(
        '|',
    );

export const isUploadRunActive = (run: null | UploadRun): boolean =>
    run?.step === 'uploading' || run?.step === 'importing';

/** The current server's run, if any. A run started by another account is not shown. */
export const useUploadRun = (serverId: string | undefined): null | UploadRun =>
    useUploadRunStore((state) => (state.run && state.run.serverId === serverId ? state.run : null));

export const useUploadRunActive = (): boolean =>
    useUploadRunStore((state) => isUploadRunActive(state.run));

/** Forget a finished run, so Upload goes back to its first screen. A running one is
 *  kept: there is no cancel, and forgetting it is exactly the bug this store fixes. */
export const clearUploadRun = () => {
    const { run } = useUploadRunStore.getState();
    if (isUploadRunActive(run)) return;
    useUploadRunStore.setState({ run: null });
};

const update = (token: number, patch: Partial<UploadRunBase> & Record<string, unknown>) => {
    const state = useUploadRunStore.getState();
    if (state.runToken !== token || !state.run) return;
    useUploadRunStore.setState({ run: { ...state.run, ...patch } as UploadRun });
};

/**
 * Claim the one run slot. Overlapping runs aren't safe: pymix imports everything in
 * the user's `uploads/`, not just one run's files (laker-93/subbox-app#138), so a
 * second run would import the first's files half-uploaded.
 */
const beginRun = (run: UploadRun): null | number => {
    if (isUploadRunActive(useUploadRunStore.getState().run)) {
        toast.warn({
            message:
                'An upload is already running. Wait for it to finish before starting another; running two at once can import one run’s files half-uploaded.',
        });
        return null;
    }
    const token = useUploadRunStore.getState().runToken + 1;
    useUploadRunStore.setState({ run, runToken: token });
    return token;
};

const baseRun = (serverId: string): UploadRunBase => ({
    error: null,
    importMovedAt: null,
    importProgress: null,
    jobId: null,
    sent: null,
    serverId,
    step: 'uploading',
    storageInfo: null,
    uploadId: null,
});

/**
 * Pre-flight storage check. Renderer-side and approximate: the main process does an
 * exact one once it knows what it is actually sending. Returns the figures when the
 * account is already full, and null otherwise, including when the check itself fails.
 */
const checkStorageFull = async (): Promise<UploadRunBase['storageInfo']> => {
    try {
        const storage = await PymixController.checkStorage({
            baseUrl: urlConfig.pymix,
            query: { uploadSizeBytes: 0 },
        });
        if (storage.allowed) return null;
        // `success: false` means pymix couldn't answer (an older pymix says so with a
        // 200 when the session cookie is missing, as it is after an app restart), not
        // that the account is full. Read as full, it stopped the first upload after a
        // restart on "0 MB / 0 MB" (laker-93/subbox-app#202).
        if (!storage.success) {
            console.warn('[storage-check] pre-flight failed — proceeding anyway:', storage);
            return null;
        }
        console.warn('[storage-check] pre-flight blocked:', storage);
        return {
            currentUsageBytes: storage.currentUsageBytes,
            maxStorageBytes: storage.maxStorageBytes,
            remainingBytes: storage.remainingBytes,
        };
    } catch (storageErr) {
        console.warn('[storage-check] pre-flight threw — proceeding anyway:', storageErr);
        return null;
    }
};

type Reporter = ReturnType<typeof transferReporter>;

/** Turn an upload-stage error into the step it belongs on, and say so on the job. */
const failUpload = (token: number, err: any, reporter: Reporter) => {
    if (isUploadForbidden(err)) {
        update(token, { step: 'upload-forbidden' });
        void reporter.stop({
            error: 'This account can’t upload.',
            error_kind: 'forbidden',
            state: 'failed',
        });
        return;
    }
    const msg: string = err?.message || 'Upload failed';
    // Matched as prefixes: the main process's message arrives wrapped by IPC.
    const mapMetaPrefix = 'MAP_META_FAILED:';
    const mapMetaIdx = msg.indexOf(mapMetaPrefix);
    const storagePrefix = 'STORAGE_LIMIT_EXCEEDED:';
    const idx = msg.indexOf(storagePrefix);
    if (mapMetaIdx !== -1) {
        const error = msg.slice(mapMetaIdx + mapMetaPrefix.length);
        update(token, { error, step: 'tagging-failed' });
        void reporter.stop({ error, error_kind: 'tagging', state: 'failed' });
    } else if (idx !== -1) {
        const error = msg.slice(idx + storagePrefix.length);
        update(token, { error, step: 'storage-exceeded' });
        void reporter.stop({ error, error_kind: 'storage', state: 'failed' });
    } else {
        // Electron wraps a main-process error as "Error invoking remote method '…': Error: …".
        const error = msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
        update(token, { error, step: 'upload-error' });
        void reporter.stop({ error, error_kind: 'error', state: 'failed' });
    }
};

/** Start the pymix import and poll it to the end. */
/** Start the import and follow it to the end. True once it has finished, even with a
 *  failed verdict (what did land is in the library); false if it never got there. */
const runImport = async (
    token: number,
    serverId: string,
    startImport: () => Promise<undefined | { job_id?: null | string; reason?: null | string }>,
): Promise<boolean> => {
    let jobId: string;
    try {
        const importResult = await startImport();
        if (!importResult?.job_id) {
            throw new Error(`Import failed: ${importResult?.reason || 'Unknown error'}`);
        }
        jobId = importResult.job_id;
        // The job's page counts "Add to library" from this job from now on.
        void updateUploadJob(
            useUploadRunStore.getState().run?.uploadId,
            { import_job_id: jobId },
            { mustArrive: true },
        );
    } catch (importErr: any) {
        // A refused write is an account limit, not a failure: say so instead of
        // showing "Import Failed" over something that was never going to work.
        if (isUploadForbidden(importErr)) {
            update(token, { step: 'upload-forbidden' });
        } else {
            update(token, { error: importErr?.message || 'Import failed', step: 'done' });
        }
        return false;
    }

    // Poll even when nothing was uploaded: pymix runs the playlist and metadata
    // passes for a metadata-only or playlists-only import too, and the job is the
    // only thing that can say it finished (laker-93/subbox-app#55).
    update(token, { importMovedAt: Date.now(), importProgress: null, jobId, step: 'importing' });

    let lastPosition: null | string = null;
    let failingSince: null | number = null;
    let failedPolls = 0;
    for (;;) {
        let prog: ImportProgress;
        try {
            prog = (await PymixController.importProgress({
                baseUrl: urlConfig.pymix,
                query: { job_id: jobId, public: false },
            })) as ImportProgress;
        } catch (err: any) {
            if (useUploadRunStore.getState().runToken !== token) return false;
            failingSince ??= Date.now();
            failedPolls += 1;
            if (Date.now() - failingSince >= IMPORT_POLL_GIVE_UP_MS) {
                update(token, {
                    error: err?.message || 'Failed to check import progress',
                    step: 'done',
                });
                return false;
            }
            const backoff = Math.min(IMPORT_POLL_MS * 2 ** failedPolls, IMPORT_POLL_MAX_BACKOFF_MS);
            await new Promise((resolve) => setTimeout(resolve, backoff));
            continue;
        }
        failingSince = null;
        failedPolls = 0;
        if (useUploadRunStore.getState().runToken !== token) return false;
        const position = importPosition(prog);
        // Time spent queued behind another user's import is not a stall.
        if (position !== lastPosition || prog.phase === 'queued') {
            lastPosition = position;
            update(token, { importMovedAt: Date.now(), importProgress: prog });
        } else {
            update(token, { importProgress: prog });
        }

        if (!prog.in_progress) {
            // The import made playlists (and tree nodes), even if it failed part way.
            refreshPlaylistsAfterImport(queryClient, serverId);
            invalidateTrackLists(queryClient, serverId);
            refreshUploadJobs(useUploadRunStore.getState().run?.uploadId);
            if (prog.result) {
                // No toast: the job's page, and the indicator, say it's done (#119).
                update(token, { step: 'done' });
            } else {
                const reason = prog.reason || 'Import failed';
                update(token, { error: reason, step: 'done' });
                // The user may be anywhere in the app by now, and the Upload screen
                // is the only other place this would ever be said.
                toast.error({ message: `Import failed: ${reason}` });
            }
            return true;
        }
        await new Promise((resolve) => setTimeout(resolve, IMPORT_POLL_MS));
    }
};

/** Forward the main process's progress events for as long as the upload runs, and the
 *  transfer's counts to the upload job. */
const listenForProgress = (token: number, channel: string, reporter: Reporter): (() => void) => {
    if (!ipc) return () => {};
    const handler = (_event: unknown, progress: RekordboxUploadProgress | SeratoUploadProgress) => {
        const sending = progress?.phase === 'uploading' && progress.total > 0;
        update(token, {
            progress,
            ...(sending && {
                sent: {
                    bytesSent: progress.bytesSent,
                    bytesTotal: progress.bytesTotal,
                    done: Math.floor(progress.uploaded),
                    total: progress.total,
                },
            }),
        });
        if (sending) {
            reporter.update({
                bytes_sent: progress.bytesSent,
                bytes_total: progress.bytesTotal,
                files_sent: Math.floor(progress.uploaded),
                files_total: progress.total,
            });
        }
    };
    ipc.on(channel, handler);
    return () => ipc.removeListener(channel, handler);
};

/** What the job's page lists under the stages, kept on the job so it outlives the app. */
const resultSummary = (
    result: RekordboxUploadResult | SeratoUploadResult,
    found: number | undefined,
) => {
    const names = (list?: TrackProblem[]) =>
        (list ?? []).slice(0, 5).map((t) => `${t.trackName}: ${t.reason}`);
    const missing = 'missing' in result ? (result.missing ?? []) : [];
    const failed = result.failed ?? [];
    return {
        already: Math.max(0, result.skipped - failed.length - missing.length),
        dropped: result.dropped?.length ?? 0,
        dropped_names: names(result.dropped),
        failed: failed.length,
        failed_names: names(failed),
        found,
        missing: missing.length,
        missing_names: missing.slice(0, 5).map((m) => m.trackName),
        untagged: result.untagged?.length ?? 0,
        untagged_names: names(result.untagged),
        uploaded: result.uploaded,
    };
};

/**
 * Claim the run slot and make its upload job, then open the job's page. Null when another
 * run holds the slot, or the account can't upload (the run then sits on that step).
 */
const beginJob = async (
    run: UploadRun,
    label: string,
): Promise<null | { reporter: Reporter; token: number }> => {
    const token = beginRun(run);
    if (token === null) return null;
    let uploadId: null | string = null;
    try {
        uploadId = await createUploadJob(run.format, label);
    } catch (err) {
        if (isUploadForbidden(err)) {
            update(token, { step: 'upload-forbidden' });
            return null;
        }
    }
    update(token, { uploadId });
    if (uploadId) {
        openUploadJob(uploadId);
        // The preview it came from is finished with: Back from the page is a fresh start.
        forgetKept(run.serverId, 'upload.');
    }
    return { reporter: transferReporter(uploadId), token };
};

/** "exported.xml", or for a library read straight from Rekordbox (whose XML the app makes
 *  itself, under a name that means nothing to anyone) just "Library". */
const rekordboxLabel = ({ metadataOnly, xmlPath }: RekordboxUploadRequest) => {
    const file = baseName(xmlPath);
    const name = file.startsWith(LIBRARY_XML_PREFIX) ? 'Library' : file;
    return metadataOnly ? `${name} (metadata only)` : name;
};

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

export const startRekordboxUpload = async (
    request: RekordboxUploadRequest,
    server: UploadRunServer,
): Promise<void> => {
    if (!ipc) return;
    const begun = await beginJob(
        {
            ...baseRun(server.id),
            format: 'rekordbox',
            progress: null,
            request,
            uploadResult: null,
        },
        rekordboxLabel(request),
    );
    if (!begun) return;
    const { reporter, token } = begun;
    const uploadId = useUploadRunStore.getState().run?.uploadId ?? null;

    // The name the XML was uploaded under, so pymix imports this run's XML and not a
    // leftover of an earlier one beside it (laker-93/pymix#192).
    let xmlFileName: string;
    let matchedTracks: Record<string, string> | undefined;
    const stopListening = listenForProgress(token, 'sync:upload-progress', reporter);
    try {
        if (request.metadataOnly) {
            ({ matchedTracks, xmlFileName } = await ipc.invoke('sync:upload-xml', {
                filebrowserToken: server.fbToken,
                filebrowserUrl: urlConfig.filebrowser,
                playlistNames: request.playlistNames,
                pymixUrl: urlConfig.pymix,
                // serverId/username let the main process re-login for a fresh
                // filebrowser token if this upload outlives the current one.
                serverId: server.id,
                username: server.username,
                xmlPath: request.xmlPath,
            }));
            const uploadResult = { dropped: [], failed: [], skipped: 0, uploaded: 0 };
            update(token, { uploadResult });
            await reporter.stop(
                { files_sent: 0, files_total: 0, state: 'skipped' },
                {
                    ...resultSummary(uploadResult, undefined),
                    metadata_only: true,
                },
            );
        } else {
            const storageInfo = await checkStorageFull();
            if (storageInfo) {
                update(token, { step: 'storage-exceeded', storageInfo });
                await reporter.stop({
                    error: 'Your library is full.',
                    error_kind: 'storage',
                    state: 'failed',
                });
                return;
            }

            const result = await ipc.invoke('sync:upload-from-xml', {
                filebrowserToken: server.fbToken,
                filebrowserUrl: urlConfig.filebrowser,
                playlistNames: request.playlistNames,
                pymixUrl: urlConfig.pymix,
                // serverId lets the main process re-login for a fresh pymix session
                // cookie if this upload outlives the current one.
                serverId: server.id,
                uploadId,
                username: server.username,
                xmlPath: request.xmlPath,
            });
            console.log('Upload result:', result);
            update(token, { uploadResult: result });
            xmlFileName = result.xmlFileName;
            matchedTracks = result.matchedTracks;

            // Every upload failed, so there is nothing of this run's to import. pymix
            // imports whatever is sitting in the user's uploads/ directory, not just
            // this run's files, so triggering it here imported leftovers of an
            // earlier run, untagged, while this run's playlists matched nothing
            // (laker-93/subbox-app#138).
            const allFailed = result.uploaded === 0 && result.failed.length > 0;
            // What it set out to send: files an earlier try had sent aren't in it.
            const sent = useUploadRunStore.getState().run?.sent;
            await reporter.stop(
                {
                    bytes_sent: sent?.bytesSent,
                    files_failed: result.failed.length,
                    files_sent: result.uploaded,
                    files_total: sent?.total ?? result.uploaded + result.failed.length,
                    state: allFailed ? 'failed' : 'done',
                    ...(allFailed && {
                        error: 'None of the tracks could be uploaded.',
                        error_kind: 'error',
                    }),
                },
                resultSummary(result, result.totalTracksInXml),
            );
            if (allFailed) {
                update(token, { step: 'upload-failed' });
                return;
            }
        }
    } catch (err: any) {
        failUpload(token, err, reporter);
        return;
    } finally {
        stopListening();
    }

    const imported = await runImport(token, server.id, () =>
        PymixController.rbImport({
            baseUrl: urlConfig.pymix,
            body: {
                matched_tracks: matchedTracks,
                playlistNames: request.selectedPlaylistPaths,
                xmlName: xmlFileName,
            },
        }),
    );
    if (imported) await addRekordboxArtwork(token, server, request);
};

/**
 * Covers from the user's Rekordbox library for the tracks this run imported (#376).
 * Rekordbox keeps them in its database, not in the files, so the upload itself never
 * carried them. Best effort: a failure here leaves the import exactly as it was.
 */
const addRekordboxArtwork = async (
    token: number,
    server: UploadRunServer,
    request: RekordboxUploadRequest,
) => {
    if (!ipc) return;
    update(token, { artwork: { state: 'running' } });
    try {
        const result: RekordboxArtworkResult = await ipc.invoke('sync:upload-rekordbox-artwork', {
            libraryDir: request.rekordboxLibraryDir ?? null,
            pymixUrl: urlConfig.pymix,
            serverId: server.id,
            username: server.username,
            xmlPath: request.xmlPath,
        });
        update(token, { artwork: { ...result, state: 'done' } });
        if (result.embedded > 0) {
            // pymix rescans the folders it wrote to in the background: refetch the
            // lists (whose cover ids change with the rescan) once it has had time.
            for (const ms of ARTWORK_REFRESH_MS) {
                setTimeout(() => invalidateTrackLists(queryClient, server.id), ms);
            }
        }
    } catch (err: any) {
        update(token, {
            artwork: { error: err?.message || 'Could not add artwork', state: 'failed' },
        });
    }
};

export const startSeratoUpload = async (
    request: SeratoUploadRequest,
    server: UploadRunServer,
): Promise<void> => {
    if (!ipc) return;
    const crates = request.crateKeys.length;
    const begun = await beginJob(
        {
            ...baseRun(server.id),
            format: 'serato',
            progress: null,
            request,
            uploadResult: null,
        },
        `${crates} crate${crates === 1 ? '' : 's'}${request.cratesOnly ? ' (playlists only)' : ''}`,
    );
    if (!begun) return;
    const { reporter, token } = begun;
    const uploadId = useUploadRunStore.getState().run?.uploadId ?? null;

    let result: SeratoUploadResult;
    const stopListening = listenForProgress(token, 'sync:serato-progress', reporter);
    try {
        // Ask before reading tags off a few thousand files. "Playlists only" sends no
        // audio, so there is nothing to check.
        if (!request.cratesOnly) {
            const storageInfo = await checkStorageFull();
            if (storageInfo) {
                update(token, { step: 'storage-exceeded', storageInfo });
                await reporter.stop({
                    error: 'Your library is full.',
                    error_kind: 'storage',
                    state: 'failed',
                });
                return;
            }
        }

        result = await ipc.invoke('sync:upload-from-crates', {
            crateKeys: request.crateKeys,
            cratesOnly: request.cratesOnly,
            filebrowserToken: server.fbToken,
            filebrowserUrl: urlConfig.filebrowser,
            pymixUrl: urlConfig.pymix,
            seratoFolder: request.seratoFolder,
            // serverId/username let the main process re-login for a fresh filebrowser
            // token or pymix cookie if this outlives the current one.
            serverId: server.id,
            uploadId,
            username: server.username,
        });
        update(token, { uploadResult: result });

        // Every upload failed: see the Rekordbox path. "Playlists only" uploads no
        // audio, so `failed` is always empty there and it still imports.
        const allFailed = result.uploaded === 0 && (result.failed?.length ?? 0) > 0;
        // What it set out to send: files an earlier try had sent aren't in it.
        const sent = useUploadRunStore.getState().run?.sent;
        await reporter.stop(
            {
                bytes_sent: sent?.bytesSent,
                files_failed: result.failed?.length ?? 0,
                files_sent: result.uploaded,
                files_total: sent?.total ?? result.uploaded + (result.failed?.length ?? 0),
                state: allFailed ? 'failed' : request.cratesOnly ? 'skipped' : 'done',
                ...(allFailed && {
                    error: 'None of the tracks could be uploaded.',
                    error_kind: 'error',
                }),
            },
            resultSummary(result, result.totalTracksInCrates),
        );
        if (allFailed) {
            update(token, { step: 'upload-failed' });
            return;
        }
    } catch (err: any) {
        failUpload(token, err, reporter);
        return;
    } finally {
        stopListening();
    }

    await runImport(
        token,
        server.id,
        // The manifest goes with the import, not with the upload: it is what tells
        // pymix which subbox track each crate entry means, and it covers tracks that
        // were already in the library as well as ones just sent.
        () =>
            PymixController.seratoImport({
                baseUrl: urlConfig.pymix,
                body: { track_identities: result.trackIdentities },
            }),
    );
};

/** The run that belongs to this upload job, if this app started it and still has it. */
export const useUploadRunFor = (uploadId: null | string): null | UploadRun =>
    useUploadRunStore((state) => (uploadId && state.run?.uploadId === uploadId ? state.run : null));
