/** How soon a batch that stepped aside sees that it can go on, or that its watcher was stopped. */
const LOOK_MS = 500;
/** pymix takes an upload that says nothing for three minutes for one that stopped. */
const SAY_SO_MS = 60_000;

/**
 * Lets a download go ahead of the watched folder. The two share a server, and an upload beside a
 * download can drop it part-way, so only one runs. A download used to wait for the whole batch
 * being sent, which for a folder of a few hundred files was hours with nothing moving on its
 * page. The batch now steps aside between two files, and carries on when the download ends.
 */
export function createWatchPause(lookMs = LOOK_MS, saySoMs = SAY_SO_MS) {
    let paused = false;
    let aside: () => void = () => {};
    let steppedAside: Promise<void> = Promise.resolve();
    return {
        /** A download starts. Resolves once `pass`, the folder's work under way, is over or aside. */
        begin(pass: null | Promise<unknown>): Promise<unknown> {
            paused = true;
            steppedAside = new Promise((resolve) => (aside = resolve));
            return pass ? Promise.race([pass.catch(() => {}), steppedAside]) : Promise.resolve();
        },
        end() {
            paused = false;
        },
        get on() {
            return paused;
        },
        /**
         * Between two files of a batch: wait while a download runs, as long as `wanted`. `show`
         * is called all along, as the Watch page only knows what it hears while it is open;
         * `stillHere` often enough for pymix.
         */
        async stepAside(
            wanted: () => boolean,
            show: () => void,
            stillHere: () => void,
        ): Promise<void> {
            if (!paused) return;
            show();
            stillHere();
            aside();
            let said = Date.now();
            while (paused && wanted()) {
                await new Promise((resolve) => setTimeout(resolve, lookMs));
                // A second download may have begun since.
                aside();
                if (!paused) break;
                show();
                if (Date.now() - said < saySoMs) continue;
                said = Date.now();
                stillHere();
            }
        },
    };
}
