// How far the app has got finding beats for the uploads it's analysing (subbox-workspace#119),
// for the renderer's "Finding beats: X of N". Runs that overlap (a drop while a Rekordbox
// upload's tracks are still being analysed) count as one: N grows, and the count ends when the
// last run does. A run that starts after that begins a new count.
import { BrowserWindow, ipcMain } from 'electron';

export interface BeatsProgress {
    done: number;
    running: boolean;
    total: number;
}

const runs = new Map<number, { done: number; finished: boolean; total: number }>();
let nextRun = 0;
let state: BeatsProgress = { done: 0, running: false, total: 0 };
// Which count this is: a new one starts when a run begins after the last one ended.
let count = 0;

const broadcast = () => {
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('beats:progress', state);
    }
};

const recompute = () => {
    let done = 0;
    let total = 0;
    let running = false;
    for (const r of runs.values()) {
        done += r.done;
        total += r.total;
        running ||= !r.finished;
    }
    state = { done, running, total };
    broadcast();
};

/** A new run of `total` tracks; call the returned function as it goes. */
export function trackBeatsRun(
    total: number,
): (p: { done: number; finished: boolean; total: number }) => void {
    if (![...runs.values()].some((r) => !r.finished)) {
        runs.clear();
        count += 1;
    }
    const id = nextRun++;
    runs.set(id, { done: 0, finished: false, total });
    recompute();
    return (p) => {
        // A run that stops early leaves the rest to the server: its count is over.
        runs.set(id, { done: p.finished ? p.total : p.done, finished: p.finished, total: p.total });
        recompute();
    };
}

/** Where the beats are now, and which count it is (for the quit prompt, upload-quit-guard.ts). */
export const beatsProgress = (): BeatsProgress & { count: number } => ({ ...state, count });

ipcMain.handle('beats:progress', () => state);
