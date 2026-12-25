// What the desktop build gets in place of engine.ts: its beats are found in the main process
// (main/features/core/beats), so the web player's runtime and worker aren't bundled with it.
import type { WebBeatsEngine } from './engine';

export const openEngine = (): Promise<WebBeatsEngine> =>
    Promise.reject(new Error('the desktop app finds beats in its main process'));
