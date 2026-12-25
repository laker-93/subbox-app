import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { useDjSummary } from '/@/renderer/features/dj/hooks/use-dj-summary';
import { shownBpm } from '/@/renderer/features/dj/utils/shown-bpm';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { Song } from '/@/shared/types/domain-types';

/**
 * The BPM of a song whose file has no BPM tag, from its beat grid (#403). Same request and
 * cache as the DJ columns, and like them in DJ mode only. null until it is known, and from
 * a pymix that doesn't send it. Mount it only for untagged songs: a tag needs no request.
 */
export const useGridBpm = (song: Song): null | number => {
    const djMode = useDjMode();
    const query = useDjSummary(subboxIdOf(song), {
        enabled: djMode.enabled && !djMode.isLoading,
    });
    // An answer already cached stays hidden once DJ mode is off, as the DJ columns are.
    return djMode.enabled ? shownBpm(null, query.data?.summary?.bpm) : null;
};
