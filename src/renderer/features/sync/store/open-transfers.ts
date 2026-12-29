import isElectron from 'is-electron';

/**
 * The transfers this app is running, kept so that the next start knows of one that was cut off:
 * the app was quit or crashed, or the tab was closed. pymix only finds out when a transfer has
 * been silent for three minutes, and until then the reopened app said it was still uploading.
 *
 * Each is a note and a lock that ends with the page that holds it, so another tab's upload is
 * never taken for a dead one. On the desktop the note is in the app's settings file, which is
 * written at once: Chromium writes localStorage some seconds later, and quitting lost it.
 */
const KEY = 'open_transfers';
/** pymix has long given up on it by then. */
const FORGET_MS = 24 * 60 * 60 * 1000;

type Note = { at: number; serverId: string };

const settings = isElectron() ? window.api.localSettings : null;

const read = async (): Promise<Record<string, Note>> => {
    try {
        if (settings) return (await settings.get(KEY)) ?? {};
        return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
    } catch {
        return {};
    }
};

const write = (uploadId: string, note?: Note) => {
    if (settings) {
        settings.set(`${KEY}.${uploadId}`, note);
        return;
    }
    try {
        const notes = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
        if (note) notes[uploadId] = note;
        else delete notes[uploadId];
        localStorage.setItem(KEY, JSON.stringify(notes));
    } catch {
        // No room or no storage: pymix finds out by itself.
    }
};

const lockName = (uploadId: string) => `subbox-upload-${uploadId}`;

/** Note a transfer that is starting. Call what it returns when the transfer has ended. */
export const holdTransfer = (uploadId: string, serverId: string): (() => void) => {
    if (typeof navigator === 'undefined' || !navigator.locks) return () => {};
    let end = () => {};
    let ended = false;
    const running = new Promise<void>((resolve) => (end = resolve));
    navigator.locks
        .request(lockName(uploadId), () => {
            if (ended) return undefined;
            write(uploadId, { at: Date.now(), serverId });
            return running;
        })
        .catch(() => undefined);
    return () => {
        ended = true;
        write(uploadId);
        end();
    };
};

/** `report` each transfer of this server's that no page is running any more. Never throws; one
 *  that couldn't be reported is tried again next time. */
export const settleLostTransfers = async (
    serverId: string,
    report: (uploadId: string) => Promise<unknown>,
): Promise<void> => {
    if (typeof navigator === 'undefined' || !navigator.locks) return;
    for (const [uploadId, note] of Object.entries(await read())) {
        if (Date.now() - note.at > FORGET_MS) {
            write(uploadId);
            continue;
        }
        if (note.serverId !== serverId) continue;
        await navigator.locks
            .request(lockName(uploadId), { ifAvailable: true }, async (lock) => {
                // Read again: it may have ended while this waited.
                if (!lock || !(await read())[uploadId]) return;
                await report(uploadId);
                write(uploadId);
            })
            .catch((err) => console.warn('[upload-job] could not report a cut-off upload', err));
    }
};
