import axios from 'axios';
import { randomUUID } from 'crypto';
import { BrowserWindow } from 'electron';

import { httpsAgent, PymixAuth, withPymixAuth } from '/@/main/features/core/sync/pymix-auth';

// ── Upload jobs, from the main process (subbox-workspace#119 UI items 2 + 4) ────────────
//
// Every upload is one pymix upload job (POST /uploads): the renderer makes the job for a
// Rekordbox or Serato upload or a drop and passes its id down; the watched folder makes one
// here for each batch it sends. The main process names the job's tracks (the subbox_ids it
// gives the files) so pymix can count each later stage over them, and reports a watch batch's
// transfer. Best effort throughout: a pymix without /uploads answers 404 and the upload goes
// on as before, without a job page.

const NAME_CHUNK = 2000;
const TIMEOUT_MS = 30_000;

export interface UploadJobTrack {
    subbox_id: string;
    /** A dropped or watched file's path under watch/, for staging to give it this id. */
    watch_path?: string;
}

const call = async (
    auth: PymixAuth,
    pymixUrl: string,
    method: 'patch' | 'post',
    route: string,
    body: unknown,
) =>
    withPymixAuth(auth, (cookie) =>
        axios.request({
            data: body,
            headers: { Cookie: cookie },
            httpsAgent,
            method,
            timeout: TIMEOUT_MS,
            url: `${pymixUrl}${route}`,
        }),
    );

/** Tell every window an upload job changed, so the Uploads list and indicator refresh. */
export const announceUploadJob = (uploadId: string) => {
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('sync:upload-job', uploadId);
    }
};

/** A watched-folder batch's job. Null if pymix has no upload jobs. */
export async function createUploadJob(args: {
    label: string;
    pymixAuth: PymixAuth;
    pymixUrl: string;
    source: 'files' | 'rekordbox' | 'serato' | 'watch';
    transfer: Record<string, number | string>;
}): Promise<null | string> {
    const uploadId = randomUUID();
    try {
        await call(args.pymixAuth, args.pymixUrl, 'post', '/uploads', {
            label: args.label,
            source: args.source,
            transfer: args.transfer,
            upload_id: uploadId,
        });
        announceUploadJob(uploadId);
        return uploadId;
    } catch (err) {
        console.warn('[upload-job] not created:', String(err));
        return null;
    }
}

/** Name the tracks an upload is sending. Never throws. */
export async function nameUploadTracks(args: {
    pymixAuth: PymixAuth;
    pymixUrl: string;
    tracks: UploadJobTrack[];
    uploadId?: null | string;
}): Promise<void> {
    const { pymixAuth, pymixUrl, tracks, uploadId } = args;
    if (!uploadId || !tracks.length) return;
    try {
        for (let i = 0; i < tracks.length; i += NAME_CHUNK) {
            await call(pymixAuth, pymixUrl, 'post', `/uploads/${uploadId}/tracks`, {
                tracks: tracks.slice(i, i + NAME_CHUNK),
            });
        }
    } catch (err) {
        console.warn(`[upload-job] could not name ${tracks.length} track(s):`, String(err));
    }
}

/** Report a job's transfer. Never throws. */
export async function reportUploadJob(args: {
    pymixAuth: PymixAuth;
    pymixUrl: string;
    summary?: Record<string, unknown>;
    transfer?: Record<string, null | number | string>;
    uploadId: null | string;
}): Promise<void> {
    if (!args.uploadId) return;
    try {
        await call(args.pymixAuth, args.pymixUrl, 'patch', `/uploads/${args.uploadId}`, {
            ...(args.summary && { summary: args.summary }),
            ...(args.transfer && { transfer: args.transfer }),
        });
        announceUploadJob(args.uploadId);
    } catch (err) {
        console.warn('[upload-job] report failed:', String(err));
    }
}
