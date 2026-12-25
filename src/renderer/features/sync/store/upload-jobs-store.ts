import { useQuery } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { createWithEqualityFn } from 'zustand/traditional';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { connectionWait, serverAnswers } from '/@/renderer/features/sync/utils/ride-out';
import { queryClient } from '/@/renderer/lib/react-query';
import { useAppStore, useAuthStore, useCurrentServerId } from '/@/renderer/store';
import {
    type UploadJob,
    type UploadJobSource,
    type UploadJobTransfer,
} from '/@/shared/api/pymix/pymix-types';
import { toast } from '/@/shared/components/toast/toast';

/**
 * Upload jobs (subbox-workspace#119 UI items 2 + 4).
 *
 * Every upload, from Rekordbox, Serato, dropped files or the watched folder, is one pymix
 * upload job: made when the transfer starts, with the transfer reported on it, and its tracks
 * named to it. pymix counts every later stage (added to the library, beats, grid checks) over
 * those tracks, so a job's page reads the same after the user has left it, and after the app
 * restarted. What stays in the app is only what drives the transfer itself
 * (upload-run-store, drop-upload-store) and the actions a failure offers.
 */

export type SyncTab = 'download' | 'upload' | 'watch';

export type UploadSource = 'files' | 'rekordbox' | 'serato';

interface SyncViewState {
    /** The upload whose page is open on Sync → Upload, if any. */
    openUploadId: null | string;
    tab: SyncTab;
    /** Picked on Sync → Upload this session; Rekordbox/Serato is also remembered as the
     *  library format. */
    uploadSource: null | UploadSource;
}

export const useSyncViewStore = createWithEqualityFn<SyncViewState>()(() => ({
    openUploadId: null,
    tab: 'upload',
    uploadSource: null,
}));

/** Show an upload's page, from anywhere in the app. */
export const openUploadJob = (uploadId: string) => {
    useSyncViewStore.setState({ openUploadId: uploadId, tab: 'upload' });
    useAppStore.getState().actions.setAppMode('sync');
};

export const closeUploadJob = () => useSyncViewStore.setState({ openUploadId: null });

export const setSyncTab = (tab: SyncTab) => useSyncViewStore.setState({ tab });

const newId = () =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;

const serverId = () => useAuthStore.getState().currentServer?.id ?? '';

export const refreshUploadJobs = (uploadId?: null | string) => {
    const id = serverId();
    void queryClient.invalidateQueries({ queryKey: queryKeys.uploadJobs.list(id) });
    if (uploadId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.uploadJobs.detail(id, uploadId) });
    }
};

/**
 * Make a call the upload's page can't do without. If the server is away when it fails, wait for
 * it and try again; if the server is there and said no, that stands. pymix takes a repeat of
 * any of these as the same call.
 */
const throughOutage = async <T>(
    call: () => Promise<T>,
    onOffline: (offline: boolean) => void = () => {},
): Promise<T> => {
    for (;;) {
        try {
            return await call();
        } catch (err: any) {
            if (err?.name === 'PymixUploadForbiddenError') throw err;
            const link = await connectionWait({
                onOffline,
                probe: () => serverAnswers(urlConfig.pymix),
                sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
            })();
            if (link !== 'back') throw err;
        }
    }
};

/**
 * Make the job for an upload that is starting. The id is the app's own, so the upload can
 * refer to it before pymix answers. Null when pymix has no upload jobs (404) or can't be
 * reached: the upload goes on without a page. Throws only when pymix refuses the account
 * (PymixUploadForbiddenError), which the caller words.
 */
export const createUploadJob = async (
    source: UploadJobSource,
    label: string,
    transfer: UploadJobTransfer = {},
): Promise<null | string> => {
    const uploadId = newId();
    try {
        const made = await throughOutage(
            () =>
                PymixController.createUploadJob({
                    baseUrl: urlConfig.pymix,
                    body: {
                        label,
                        source,
                        transfer: { state: 'running', ...transfer },
                        upload_id: uploadId,
                    },
                }),
            (offline) => {
                // There is no page to say it on yet.
                if (offline) {
                    toast.warn({
                        message:
                            'Can’t reach Sub-box. Your upload starts by itself when the connection is back.',
                    });
                }
            },
        );
        if (!made) return null;
        refreshUploadJobs(made);
        return made;
    } catch (err: any) {
        if (err?.name === 'PymixUploadForbiddenError') throw err;
        console.warn('[upload-job] not created', err);
        return null;
    }
};

export const updateUploadJob = async (
    uploadId: null | string | undefined,
    body: {
        import_job_id?: string;
        summary?: Record<string, unknown>;
        transfer?: UploadJobTransfer;
    },
    // A running count is replaced by the next one. Anything said only once has to arrive.
    { mustArrive = false }: { mustArrive?: boolean } = {},
) => {
    if (!uploadId) return;
    const send = () =>
        PymixController.updateUploadJob({ baseUrl: urlConfig.pymix, body, uploadId });
    try {
        await (mustArrive ? throughOutage(send) : send());
    } catch (err) {
        console.warn('[upload-job] update failed', err);
    }
    refreshUploadJobs(uploadId);
};

export const nameUploadJobTracks = async (
    uploadId: null | string | undefined,
    tracks: Array<{ subbox_id: string; watch_path?: string }>,
) => {
    if (!uploadId || !tracks.length) return;
    for (let i = 0; i < tracks.length; i += 2000) {
        await throughOutage(() =>
            PymixController.addUploadJobTracks({
                baseUrl: urlConfig.pymix,
                tracks: tracks.slice(i, i + 2000),
                uploadId,
            }),
        ).catch((err) => console.warn('[upload-job] tracks not named', err));
    }
};

/** Only the fields given: an undefined one must not wipe the last count sent. */
const defined = (t: UploadJobTransfer): UploadJobTransfer =>
    Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined));

/** How often a running transfer is reported: pymix reads one silent for 3 minutes as stopped. */
const REPORT_EVERY_MS = 3_000;
const HEARTBEAT_MS = 30_000;

/**
 * Reports a running transfer to its job: the latest counts at most every few seconds, and
 * a heartbeat while nothing moves (matching, tagging), so pymix can tell a transfer that is
 * slow from one whose app has gone. `stop()` sends the last state.
 */
export const transferReporter = (uploadId: null | string) => {
    let latest: UploadJobTransfer = {};
    let sentAt = 0;
    let timer: null | ReturnType<typeof setTimeout> = null;
    const send = () => {
        timer = null;
        sentAt = Date.now();
        void updateUploadJob(uploadId, { transfer: latest });
    };
    const heartbeat = uploadId ? setInterval(send, HEARTBEAT_MS) : null;
    return {
        stop: async (last: UploadJobTransfer, summary?: Record<string, unknown>) => {
            if (heartbeat) clearInterval(heartbeat);
            if (timer) clearTimeout(timer);
            latest = { ...latest, ...defined(last) };
            await updateUploadJob(uploadId, { summary, transfer: latest }, { mustArrive: true });
        },
        update: (transfer: UploadJobTransfer) => {
            latest = { ...latest, ...defined(transfer) };
            if (!uploadId || timer) return;
            const wait = Math.max(0, REPORT_EVERY_MS - (Date.now() - sentAt));
            timer = setTimeout(send, wait);
        },
    };
};

const isRunning = (job: null | undefined | UploadJob) => job?.state === 'running';

/** The user's latest uploads, newest first; polled while one is running. Null: no jobs on this pymix. */
export const useUploadJobs = () => {
    const id = useCurrentServerId();
    return useQuery({
        enabled: Boolean(id),
        queryFn: ({ signal }) =>
            PymixController.getUploadJobs({ baseUrl: urlConfig.pymix, limit: 20, signal }),
        queryKey: queryKeys.uploadJobs.list(id),
        refetchInterval: (query) => ((query.state.data ?? []).some(isRunning) ? 3_000 : 30_000),
    });
};

/** One upload, polled while it runs. */
export const useUploadJob = (uploadId: null | string) => {
    const id = useCurrentServerId();
    return useQuery({
        enabled: Boolean(id && uploadId),
        queryFn: async ({ signal }) => {
            const job = await PymixController.getUploadJob({
                baseUrl: urlConfig.pymix,
                signal,
                uploadId: uploadId!,
            });
            // The page polls faster than the list, so it sees the end first. The indicator and
            // the Upload tab read the list: bring it up to date now rather than up to one list
            // poll later, so the page never says Done under a header still saying Importing….
            const listKey = queryKeys.uploadJobs.list(id);
            const listed = queryClient
                .getQueryData<null | UploadJob[]>(listKey)
                ?.find((j) => j.upload_id === uploadId);
            if (job && isRunning(listed) && !isRunning(job)) {
                void queryClient.invalidateQueries({ queryKey: listKey });
            }
            return job;
        },
        queryKey: queryKeys.uploadJobs.detail(id, uploadId ?? ''),
        refetchInterval: (query) =>
            query.state.data === undefined || isRunning(query.state.data) ? 2_000 : false,
    });
};

/** The running uploads, for the indicator and the grid fixes page. */
export const useRunningUploadJobs = () => {
    const { data } = useUploadJobs();
    return (data ?? []).filter(isRunning);
};

// The watched folder's batches are made in the main process: it says when one changes.
if (isElectron()) {
    window.api?.ipc?.on('sync:upload-job', (_event: unknown, uploadId: string) =>
        refreshUploadJobs(uploadId),
    );
}

/**
 * What the grid checks did for one import, naming only what happened: "19 fixed · 10 to
 * check · 2 new grids", "8 new grids", or "grids right" when nothing needed changing.
 */
export const gridSummary = (grids: UploadJob['stages']['grids']): string => {
    const n = (count: null | number | undefined, one: string, many = `${one}s`) =>
        count ? `${count} ${count === 1 ? one : many}` : null;
    const parts = [
        grids.fixed ? `${grids.fixed} fixed` : null,
        grids.to_check ? `${grids.to_check} to check` : null,
        n(grids.added, 'new grid'),
        grids.not_checked ? `${grids.not_checked} not checked` : null,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'grids right';
};
