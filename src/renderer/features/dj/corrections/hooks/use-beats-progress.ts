import isElectron from 'is-electron';
import { createWithEqualityFn } from 'zustand/traditional';

// Subbox-only: how far the desktop app has got finding the beats of the tracks it just
// uploaded (subbox-workspace#119; main/features/core/beats/progress.ts). The server's grid
// checks wait for these, so this is the first half of "checking the grids". Always idle in
// the web player, which doesn't analyse.

export interface BeatsProgress {
    done: number;
    running: boolean;
    total: number;
}

const IDLE: BeatsProgress = { done: 0, running: false, total: 0 };

const useBeatsProgressStore = createWithEqualityFn<BeatsProgress>()(() => IDLE);

const ipc = isElectron() ? window.api?.ipc : null;
if (ipc) {
    ipc.on('beats:progress', (_event, progress: BeatsProgress) =>
        useBeatsProgressStore.setState(progress),
    );
    void Promise.resolve(ipc.invoke('beats:progress'))
        .then((progress: BeatsProgress | undefined) => {
            if (progress) useBeatsProgressStore.setState(progress);
        })
        .catch(() => {});
}

export const useBeatsProgress = () => useBeatsProgressStore();
