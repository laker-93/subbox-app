import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { queryClient } from '/@/renderer/lib/react-query';
import { useCurrentServerId } from '/@/renderer/store';

// Subbox-only: what the grid analysis did to the user's grids (subbox-workspace#119).
// Polled while tracks are still waiting to be checked, so the counts move during and
// after an upload.

// The analysis worker only finds an upload's tracks on its next sweep (every 10 minutes
// on prod), so right after an upload nothing is waiting yet and the waiting count alone
// would never start the polling. An upload starts it for this long instead.
const AFTER_UPLOAD_MS = 15 * 60 * 1000;
const POLL_MS = 10_000;
let expectedUntil = 0;

/** Called when an upload finishes: its tracks' grids will be checked soon. */
export const expectGridChecks = (serverId: null | string | undefined) => {
    expectedUntil = Date.now() + AFTER_UPLOAD_MS;
    void queryClient.invalidateQueries({
        queryKey: queryKeys.gridCorrections.root(serverId ?? ''),
    });
};

export const useGridCorrections = (options?: { enabled?: boolean }) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId) && (options?.enabled ?? true),
        queryFn: ({ signal }) =>
            PymixController.getGridCorrections({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.gridCorrections.root(serverId),
        refetchInterval: (query) =>
            (query.state.data?.summary.waiting ?? 0) > 0 || Date.now() < expectedUntil
                ? POLL_MS
                : false,
    });
};

export const useGridCorrectionsAction = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return useMutation({
        mutationFn: ({ action, subboxIds }: { action: 'keep' | 'revert'; subboxIds: string[] }) =>
            PymixController.gridCorrectionsAction({ action, baseUrl: urlConfig.pymix, subboxIds }),
        onSettled: (_data, _error, { subboxIds }) => {
            queryClient.invalidateQueries({ queryKey: queryKeys.gridCorrections.root(serverId) });
            // The prep view and the DJ columns read the same grids.
            for (const id of subboxIds) {
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.track(serverId, id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.summary(serverId, id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.history(serverId, id) });
            }
        },
    });
};
