import { useQuery } from '@tanstack/react-query';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { createDjSummaryBatcher } from '/@/renderer/features/dj/utils/dj-summary-batcher';
import { useCurrentServerId } from '/@/renderer/store';

// Subbox-only: one song-table row's DJ columns (subbox-app#240, pymix#269).
//
// Each DJ cell asks for its own row, so a table scrolled into view asks for every
// visible track. The asks made within a short window are sent as one
// POST /tracks/dj/summary (pymix caps it at 500 ids), asks whose cell has gone are
// dropped, and each answer is cached per track, so the four DJ columns of a row, and a
// row scrolled back to, cost nothing. The queue is in dj-summary-batcher (#374).

const batcher = createDjSummaryBatcher((subboxIds) =>
    PymixController.getDjSummary({ baseUrl: urlConfig.pymix, subboxIds }),
);

/** null `summary` means the track isn't in the user's library, or has no subbox_id. */
export const useDjSummary = (subboxId: null | string, options?: { enabled?: boolean }) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId && subboxId) && (options?.enabled ?? true),
        queryFn: ({ client, queryKey, signal }) => {
            const asked = batcher.load(subboxId!, signal);
            // Reading `signal` makes react-query throw away the answer of a row that has
            // scrolled off by the time it lands. Keep it, or scrolling back asks again.
            asked.then(
                (row) => signal.aborted && client.setQueryData(queryKey, row),
                () => {},
            );
            return asked;
        },
        queryKey: queryKeys.dj.summary(serverId, subboxId ?? ''),
        // A table re-rendering on scroll mustn't refetch; edits made in subbox
        // invalidate the row themselves.
        staleTime: 5 * 60_000,
    });
};
