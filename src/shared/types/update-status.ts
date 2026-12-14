/**
 * What the main process knows about a newer desktop release, held there and handed to the
 * renderer on request (`app-get-update-status`) as well as pushed on every change
 * (`update-status`). Held rather than only pushed because the first check finishes before
 * the renderer has mounted, and a push nobody is listening for is lost.
 *
 * - `none`: no newer release known (or no check has finished).
 * - `downloading`: newer release found; electron-updater is fetching it (Windows, and
 *   Linux AppImage/deb). Nothing to show the user yet.
 * - `downloaded`: ready; a restart installs it.
 * - `available`: newer release found and the user has to fetch it themselves — always on
 *   macOS (the build isn't notarized, so it can't self-install), and anywhere a
 *   background download failed.
 */
export type UpdateState = 'available' | 'downloaded' | 'downloading' | 'none';

export interface UpdateStatus {
    currentVersion: string;
    /** The installer for this platform/arch, or the release page where there isn't one. */
    downloadUrl: string;
    latestVersion: null | string;
    state: UpdateState;
}
