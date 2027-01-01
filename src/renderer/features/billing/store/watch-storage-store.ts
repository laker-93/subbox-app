import isElectron from 'is-electron';
import { useEffect } from 'react';
import { create } from 'zustand';

const ipc = isElectron() ? window.api.ipc : null;

/** Whether the watched folder is holding files back because the library is full. */
export const useWatchStorageStore = create<{ full: boolean }>(() => ({ full: false }));

/** Follows the watcher from wherever the user is: it uploads in the background. */
export const useFollowWatchStorage = () => {
    useEffect(() => {
        if (!ipc) return;
        const heard = (progress: null | { phase: string; storageFull?: string }) => {
            // Each pass begins by scanning, before it knows.
            if (!progress || progress.phase === 'scanning') return;
            useWatchStorageStore.setState({ full: Boolean(progress.storageFull) });
        };
        const handler = (_event: unknown, progress: { phase: string; storageFull?: string }) =>
            heard(progress);
        ipc.on('sync:watch-progress', handler);
        ipc.invoke('sync:last-watch-progress').then(heard);
        return () => {
            ipc.removeListener('sync:watch-progress', handler);
        };
    }, []);
};
