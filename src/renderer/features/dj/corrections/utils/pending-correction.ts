import { DjCuedata, DjGridAnchor, GridCorrection } from '/@/shared/api/pymix/pymix-types';

// Subbox-only: a grid the analysis wrote and the user hasn't reviewed, read off the
// track's own cuedata (subbox-workspace#119). pymix keeps what a correction replaced on
// the grid it wrote (`beatgrid_meta.correction`), so the prep view needs nothing else.

interface StoredCorrection {
    change?: GridCorrection['change'];
    from?: { beatgrid?: DjGridAnchor[]; clock?: string };
    moved?: string[];
    needs_check?: boolean;
}

/** The unreviewed analysis grid on this cuedata, in Grid fixes' shape; null if none. */
export const pendingCorrection = (
    cuedata: DjCuedata | null | undefined,
    subboxId: string,
): GridCorrection | null => {
    const meta = cuedata?.beatgrid_meta;
    if (!cuedata?.beatgrid?.length || meta?.origin !== 'analysis' || meta.reviewed) return null;
    const correction = (meta as { correction?: StoredCorrection }).correction;
    return {
        after: cuedata.beatgrid,
        before: correction?.from?.beatgrid ?? null,
        change: correction?.change ?? null,
        clock: correction?.from?.clock ?? cuedata.edit_clock ?? null,
        kind: correction ? 'corrected' : 'added',
        moved: correction?.moved ?? [],
        needs_check: Boolean(meta.bar1_unsure || correction?.needs_check),
        state: 'pending',
        subbox_id: subboxId,
    };
};
