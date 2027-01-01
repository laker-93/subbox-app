import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { prefetchPeaks } from '/@/renderer/features/dj/hooks/use-dj-peaks';
import { trackDjQuery } from '/@/renderer/features/dj/hooks/use-track-dj';
import { PrepListEntry } from '/@/renderer/features/dj/prep/prep-list';
import { useCurrentServerId } from '/@/renderer/store';

export const prepSongQuery = (serverId: string, songId: string) =>
    queryOptions({
        queryFn: ({ signal }) =>
            api.controller.getSongDetail({
                apiClientProps: { serverId, signal },
                query: { id: songId },
            }),
        queryKey: queryKeys.songs.detail(serverId, { id: songId }),
    });

// Subbox-only: the next track of a grid review, made ready while the user listens to this
// one. The waveform needs the whole original downloaded and decoded, which is nearly all of
// the wait on opening a track. One track ahead, and only once `ready` (this track's own
// waveform is drawn), so it never competes with the track being looked at.
export const usePrefetchPrep = (entry: null | PrepListEntry, ready: boolean) => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const songId = entry?.songId;
    const subboxId = entry?.subboxId;
    useEffect(() => {
        if (!ready || !serverId || !songId || !subboxId) return undefined;
        let live = true;
        const run = async () => {
            const [song] = await Promise.all([
                queryClient.fetchQuery(prepSongQuery(serverId, songId)),
                queryClient.prefetchQuery(trackDjQuery(serverId, subboxId)),
            ]);
            if (live && song) await prefetchPeaks({ song, subboxId });
        };
        // Only a head start: opening the track tries again, and shows what went wrong.
        run().catch(() => undefined);
        return () => {
            live = false;
        };
    }, [queryClient, ready, serverId, songId, subboxId]);
};
