import type { UploadJob } from '/@/shared/api/pymix/pymix-types';

type Grids = UploadJob['stages']['grids'];

/** How many grids were really looked at: `done` also counts the ones that failed. */
export const gridsChecked = (grids: Grids): number => Math.max(0, grids.done - (grids.failed ?? 0));

/**
 * What the grid checks did for one import, naming only what happened: "19 fixed · 10 to
 * check · 2 new grids", "8 new grids", or "grids right" when nothing needed changing. A grid
 * that couldn't be checked is neither right nor wrong, and is said to be so (subbox-app#407);
 * so is a track no grid could be made for, or whose own grid was left because one tempo doesn’t fit it.
 */
export const gridSummary = (grids: Grids): string => {
    const failed = grids.failed ?? 0;
    const parts = [
        grids.fixed ? `${grids.fixed} fixed` : null,
        grids.to_check ? `${grids.to_check} to check` : null,
        grids.added ? `${grids.added} new grid${grids.added === 1 ? '' : 's'}` : null,
        grids.no_grid ? `${grids.no_grid} without a grid (no steady beat found)` : null,
        grids.left ? `${grids.left} left alone (one tempo doesn’t fit)` : null,
        grids.not_checked ? `${grids.not_checked} not checked` : null,
    ].filter(Boolean);
    if (!parts.length && (!failed || gridsChecked(grids) > 0)) {
        parts.push(failed ? `${gridsChecked(grids)} right` : 'grids right');
    }
    if (failed) parts.push(`${failed} couldn’t be checked`);
    return parts.join(' · ');
};

/**
 * Whether a finished upload has something the user should look into. pymix also counts grids it
 * couldn't check, but the music is in and plays without them: the page says so as a note.
 */
export const hasUploadProblems = ({ problems, stages }: UploadJob): boolean =>
    [stages.library, stages.upload].some((stage) => stage.state === 'failed') ||
    (!!problems && [stages.library, stages.upload].some((stage) => !!stage.error));

/**
 * Whether an upload with problems left the library as it was: refused, or every track left out.
 * Tracks that were there already don't count as added, but then it wasn't for nothing. An import
 * of playlists alone (no upload) may have made some before it failed, so it isn't said there.
 */
export const nothingAdded = ({ stages, summary }: UploadJob): boolean =>
    [stages.library, stages.upload].some((stage) => stage.state === 'failed') &&
    !(stages.upload.state === 'skipped' && stages.library.state === 'failed') &&
    !stages.library.done &&
    !Number((summary as null | Record<string, unknown> | undefined)?.already);
