import isElectron from 'is-electron';
import { createWithEqualityFn } from 'zustand/traditional';

import { fbResourceSize, fbResourceUpload } from '/@/renderer/api/filebrowser/filebrowser-api';
import { isUploadForbidden, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { urlConfig } from '/@/renderer/config/url-config';
import { startWebBeats, type WebBeatsRun } from '/@/renderer/features/beats/web-beats';
import {
    createUploadJob,
    nameUploadJobTracks,
    openUploadJob,
    transferReporter,
} from '/@/renderer/features/sync/store/upload-jobs-store';
import {
    type DroppedFile,
    type SkippedFile,
} from '/@/renderer/features/sync/utils/collect-dropped-files';
import { fileId } from '/@/renderer/features/sync/utils/file-id';
import {
    connectionWait,
    sendRidingOut,
    serverAnswers,
} from '/@/renderer/features/sync/utils/ride-out';
import { useAuthStore } from '/@/renderer/store';
import { storageLimitText } from '/@/shared/utils/storage-limit';

/**
 * The one drag-and-drop upload that is sending its files, or has just sent them (#293).
 *
 * The files go to the user's server-side `watch/` folder, the same place the Watch
 * uploader sends them, and pymix's watch poller imports them from there: it tags
 * each with a subbox_id as it stages it, so this path doesn't skip tagging. The
 * dropped file on the user's own disk is *not* tagged — a browser can't write to it.
 *
 * A drop is an upload job like any other (subbox-workspace#119): the app names each file's
 * subbox_id before sending it, and tells pymix which file under watch/ it is for, so staging
 * tags it with that id and the job counts the file through the library, beats and grid
 * stages. That replaces watching Navidrome's recently-added list for the tracks by name,
 * which only this session could do. This store is only the transfer, which needs the app.
 */

const ipcless = !isElectron();
const ipc = isElectron() ? window.api.ipc : null;
const webUtils = isElectron() ? window.electron.webUtils : null;

/** Files uploading at once. Enough to fill the pipe; few enough that a retry is cheap. */
const UPLOAD_CONCURRENCY = 3;

export type DropPhase = 'cancelled' | 'checking' | 'error' | 'sent' | 'storage' | 'uploading';

export interface DropRun {
    activeFiles: string[];
    bytesTotal: number;
    bytesUploaded: number;
    error: null | string;
    /** The server can't be reached: the upload is waiting for the connection to come back. */
    offline: boolean;
    phase: DropPhase;
    /** Not uploaded: wrong type, hidden folder, unreadable. */
    skipped: SkippedFile[];
    storageInfo: null | { currentUsageBytes: number; maxStorageBytes: number };
    total: number;
    uploaded: number;
    /** Every upload attempt for the file failed. */
    uploadFailed: SkippedFile[];
    /** The pymix upload job this drop is, whose page shows it. */
    uploadId: null | string;
}

interface DropUploadState {
    run: DropRun | null;
}

export const useDropUploadStore = createWithEqualityFn<DropUploadState>()(() => ({
    run: null,
}));

export const useDropRun = () => useDropUploadStore((s) => s.run);

export const isDropRunActive = (run: DropRun | null) =>
    !!run && ['checking', 'uploading'].includes(run.phase);

const patch = (update: Partial<DropRun>) =>
    useDropUploadStore.setState((s) => (s.run ? { run: { ...s.run, ...update } } : s));

let abortController: AbortController | null = null;

export const clearDropRun = () => {
    if (isDropRunActive(useDropUploadStore.getState().run)) return;
    useDropUploadStore.setState({ run: null });
};

/** Stops the uploads still to go. What already reached the server is imported anyway. */
export const cancelDropRun = () => abortController?.abort();

// A browser tab can be closed in the middle of an upload with nothing to say so.
// Not in Electron: there a beforeunload handler that sets returnValue silently
// blocks the window from closing.
const warnBeforeUnload = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
};

const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
        });
    });

/** Runs `worker` over `items`, `limit` at a time. */
const pool = async <T>(items: T[], limit: number, worker: (item: T) => Promise<void>) => {
    let next = 0;
    await Promise.all(
        Array.from({ length: Math.min(limit, items.length) }, async () => {
            while (next < items.length) {
                await worker(items[next++]);
            }
        }),
    );
};

const describeUploadError = (err: unknown) => {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 403) return 'the server refused it (403)';
    if (status) return `the server answered ${status}`;
    return 'it couldn’t be sent. Check the file is still there, then try again';
};

const newId = () =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;

/**
 * Name every file's subbox_id to the job, with its path under watch/, before it is sent.
 * Desktop: the main process reads the file's own SUBBOX_ID (or makes one) and starts finding
 * the beats too (subbox-workspace#119). Web: an id from the file's contents, so pymix knows a
 * file it already has (file-id.ts); one already tagged keeps its own tag when staged. Returns
 * the ids given here.
 */
const nameFiles = async (
    files: DroppedFile[],
    batch: string,
    uploadId: null | string,
): Promise<Map<DroppedFile, string> | null> => {
    const server = useAuthStore.getState().currentServer;
    if (!uploadId || !server) return null;
    if (ipc && webUtils) {
        try {
            const local = files
                .map((f) => ({
                    path: webUtils.getPathForFile(f.file),
                    watchPath: `${batch}/${f.relativePath}`,
                }))
                .filter((f) => f.path);
            if (local.length) {
                const res = await ipc.invoke('sync:drop-beats', {
                    files: local,
                    pymixUrl: urlConfig.pymix,
                    serverId: server.id,
                    uploadId,
                    username: server.username,
                });
                console.log('[drop-upload] named:', res ?? 'none');
                if (local.length === files.length) return null;
            }
        } catch (err) {
            console.warn('[drop-upload] the app could not name the files; naming them here', err);
        }
    }
    const ids = new Map<DroppedFile, string>();
    const given = new Set<string>();
    for (const f of files) {
        let id = await fileId(server.username, f.file);
        // The same file twice in one drop, in two folders: two tracks, as before.
        if (id && given.has(id)) id = await fileId(`${server.username}/${f.relativePath}`, f.file);
        if (!id || given.has(id)) id = newId();
        given.add(id);
        ids.set(f, id);
    }
    await nameUploadJobTracks(
        uploadId,
        files.map((f) => ({
            subbox_id: ids.get(f) as string,
            watch_path: `${batch}/${f.relativePath}`,
        })),
    );
    return ids;
};

const label = (files: DroppedFile[]) => {
    const top = files[0]?.relativePath.split('/')[0] ?? 'files';
    const sameFolder = files.length > 1 && files.every((f) => f.relativePath.startsWith(`${top}/`));
    if (sameFolder) return top;
    return files.length === 1 ? top : `${top} and ${files.length - 1} more`;
};

export const startDropUpload = async (files: DroppedFile[], skipped: SkippedFile[]) => {
    if (isDropRunActive(useDropUploadStore.getState().run)) return;
    const server = useAuthStore.getState().currentServer;
    if (!server) return;

    abortController = new AbortController();
    const { signal } = abortController;
    const bytesTotal = files.reduce((sum, f) => sum + f.file.size, 0);
    useDropUploadStore.setState({
        run: {
            activeFiles: [],
            bytesTotal,
            bytesUploaded: 0,
            error: null,
            offline: false,
            phase: 'checking',
            skipped,
            storageInfo: null,
            total: files.length,
            uploaded: 0,
            uploadFailed: [],
            uploadId: null,
        },
    });

    if (files.length === 0) {
        patch({ error: 'None of those files can be uploaded.', phase: 'error' });
        return;
    }

    let uploadId: null | string = null;
    try {
        uploadId = await createUploadJob('files', label(files), {
            bytes_total: bytesTotal,
            files_total: files.length,
        });
    } catch (err) {
        if (isUploadForbidden(err)) {
            patch({ error: 'This account can’t upload.', phase: 'error' });
            return;
        }
    }
    patch({ uploadId });
    if (uploadId) openUploadJob(uploadId);
    const reporter = transferReporter(uploadId);
    const summary = (uploadFailed: SkippedFile[]) => ({
        failed: uploadFailed.length,
        failed_names: uploadFailed.slice(0, 5).map((f) => `${f.relativePath}: ${f.reason}`),
        found: files.length + skipped.length,
        skipped: skipped.length,
        skipped_names: skipped.slice(0, 5).map((f) => `${f.relativePath}: ${f.reason}`),
    });

    if (ipcless) window.addEventListener('beforeunload', warnBeforeUnload);
    try {
        // ── Room for it? Refuse the whole drop up front rather than fill the
        //    quota part-way through, as the Rekordbox upload does.
        try {
            const storage = await PymixController.checkStorage({
                baseUrl: urlConfig.pymix,
                query: { uploadSizeBytes: bytesTotal },
            });
            if (storage.allowed === false) {
                // `reason` is a server's note ("storage limit exceeded"), not something to act on.
                const error = storage.maxStorageBytes
                    ? storageLimitText({
                          fewer: 'files',
                          maxBytes: storage.maxStorageBytes,
                          uploadBytes: bytesTotal,
                          usedBytes: storage.currentUsageBytes,
                      })
                    : storage.reason || 'Your library is full.';
                patch({
                    error,
                    phase: 'storage',
                    storageInfo: {
                        currentUsageBytes: storage.currentUsageBytes,
                        maxStorageBytes: storage.maxStorageBytes,
                    },
                });
                await reporter.stop(
                    {
                        error,
                        error_kind: 'storage',
                        state: 'failed',
                    },
                    summary([]),
                );
                return;
            }
        } catch (err) {
            // A check that can't be made isn't a refusal; the import still runs
            // against the real quota.
            console.warn('[drop-upload] storage check failed, uploading anyway', err);
        }

        // ── Upload into a folder of its own, so this drop's files can't collide
        //    with a same-named file still waiting in watch/. No leading "." — beets
        //    skips those.
        const batch = `subbox-drop-${new Date().toISOString().replace(/[:.]/g, '-')}`;
        // Before the upload, so pymix knows the ids before it stages the files.
        const ids = await nameFiles(files, batch, uploadId);
        // In the web player this browser finds the beats itself, where it can, while the files
        // are sent (pymix#430). Never awaited: the upload doesn't depend on it.
        let beats: null | WebBeatsRun = null;
        if (ipcless && ids) {
            beats = startWebBeats([...ids].map(([f, subboxId]) => ({ file: f.file, subboxId })));
        }
        patch({ phase: 'uploading' });
        const loaded = new Map<DroppedFile, number>();
        const uploadedFiles: DroppedFile[] = [];
        const uploadFailed: SkippedFile[] = [];
        const active = new Set<string>();
        const report = () => {
            const bytesUploaded = Array.from(loaded.values()).reduce((a, b) => a + b, 0);
            patch({
                activeFiles: Array.from(active),
                bytesUploaded,
                uploaded: uploadedFiles.length,
                uploadFailed: [...uploadFailed],
            });
            reporter.update({
                bytes_sent: bytesUploaded,
                files_failed: uploadFailed.length,
                files_sent: uploadedFiles.length,
            });
        };

        const connection = connectionWait({
            onOffline: (offline) => patch({ offline }),
            probe: () => serverAnswers(`${urlConfig.filebrowser}/health`),
            signal,
            sleep: (ms) => sleep(ms, signal),
        });
        await pool(files, UPLOAD_CONCURRENCY, async (f) => {
            if (signal.aborted) return;
            active.add(f.relativePath);
            report();
            const resourcePath = `watch/${batch}/${f.relativePath}`;
            try {
                await sendRidingOut({
                    connection,
                    isSent: async () =>
                        (await fbResourceSize({
                            baseUrl: urlConfig.filebrowser,
                            resourcePath,
                            signal,
                            token: useAuthStore.getState().currentServer?.fbToken,
                        })) === f.file.size,
                    send: () =>
                        fbResourceUpload({
                            baseUrl: urlConfig.filebrowser,
                            body: f.file,
                            onUploadProgress: (bytes) => {
                                loaded.set(f, bytes);
                                report();
                            },
                            resourcePath,
                            signal,
                            // Read per attempt: the interceptor may have refreshed it.
                            token: useAuthStore.getState().currentServer?.fbToken,
                        }),
                    signal,
                    sleep: (ms) => sleep(ms, signal),
                });
                loaded.set(f, f.file.size);
                uploadedFiles.push(f);
            } catch (err) {
                if (!signal.aborted) {
                    loaded.delete(f);
                    uploadFailed.push({
                        reason: describeUploadError(err),
                        relativePath: f.relativePath,
                    });
                }
            }
            active.delete(f.relativePath);
            report();
        });

        if (ipcless) window.removeEventListener('beforeunload', warnBeforeUnload);
        if (beats && ids) {
            const sentFiles = new Set(uploadedFiles);
            beats.drop([...ids].filter(([f]) => !sentFiles.has(f)).map(([, id]) => id));
        }

        const sent = {
            bytes_sent: Array.from(loaded.values()).reduce((a, b) => a + b, 0),
            files_failed: uploadFailed.length,
            files_sent: uploadedFiles.length,
        };
        if (uploadedFiles.length === 0) {
            const error = signal.aborted
                ? 'Stopped before any file was sent.'
                : 'None of the files could be uploaded.';
            patch({ activeFiles: [], error, phase: signal.aborted ? 'cancelled' : 'error' });
            await reporter.stop(
                { ...sent, error, error_kind: 'error', state: 'failed' },
                summary(uploadFailed),
            );
            return;
        }
        // What was sent imports, stopped or not: the job's page follows it from here.
        const unsent = files.length - uploadedFiles.length - uploadFailed.length;
        patch({ activeFiles: [], phase: signal.aborted ? 'cancelled' : 'sent' });
        await reporter.stop(
            {
                ...sent,
                state: 'done',
                ...(unsent > 0 && { error: `Stopped: ${unsent} not sent.` }),
                ...(uploadFailed.length > 0 && {
                    error: `${uploadFailed.length} couldn’t be uploaded.`,
                }),
            },
            summary(uploadFailed),
        );
    } catch (err) {
        console.error('[drop-upload] failed', err);
        const error = err instanceof Error ? err.message : 'The upload failed.';
        patch({ activeFiles: [], error, phase: 'error' });
        await reporter.stop({ error, error_kind: 'error', state: 'failed' });
    } finally {
        if (ipcless) window.removeEventListener('beforeunload', warnBeforeUnload);
        abortController = null;
    }
};
