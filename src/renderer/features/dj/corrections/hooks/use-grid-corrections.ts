import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { useRunningUploadJobs } from '/@/renderer/features/sync/store/upload-jobs-store';
import { useCurrentServerId } from '/@/renderer/store';

// Subbox-only: what the grid analysis did to the user's grids (subbox-workspace#119).

// Polled while tracks are still waiting to be checked, or an upload is running whose tracks
// will be (their progress is the upload's own: features/sync/store/upload-jobs-store.ts).
const POLL_MS = 10_000;

export const useGridCorrections = (options?: { enabled?: boolean }) => {
    const serverId = useCurrentServerId();
    const uploading = useRunningUploadJobs().length > 0;
    return useQuery({
        enabled: Boolean(serverId) && (options?.enabled ?? true),
        queryFn: ({ signal }) =>
            PymixController.getGridCorrections({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.gridCorrections.root(serverId),
        refetchInterval: (query) =>
            (query.state.data?.summary.waiting ?? 0) > 0 || uploading ? POLL_MS : false,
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
            // What a recipe does to a track depends on its grid having been checked.
            queryClient.removeQueries({
                queryKey: queryKeys.recipes.previews(serverId),
                type: 'inactive',
            });
            // The prep view and the DJ columns read the same grids.
            for (const id of subboxIds) {
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.track(serverId, id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.summary(serverId, id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.history(serverId, id) });
            }
        },
    });
};
