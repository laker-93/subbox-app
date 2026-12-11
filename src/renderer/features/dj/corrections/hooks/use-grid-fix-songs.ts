import { useQuery } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { useCurrentServerId } from '/@/renderer/store';
import { Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';

// Subbox-only: the library songs behind Grid fixes' rows (subbox-workspace#119). pymix names
// each track by subbox_id with its title and artist; the album, and the Navidrome id the prep
// view plays from, are Navidrome's. Navidrome ORs a repeated tag filter, so a few calls cover
// any number of tracks.

const CHUNK = 100;

export const useGridFixSongs = (subboxIds: string[]) => {
    const serverId = useCurrentServerId();
    const key = [...subboxIds].sort();
    return useQuery<Map<string, Song>>({
        enabled: Boolean(serverId) && key.length > 0,
        placeholderData: (previous) => previous,
        queryFn: async ({ signal }) => {
            const bySubboxId = new Map<string, Song>();
            for (let i = 0; i < key.length; i += CHUNK) {
                const chunk = key.slice(i, i + CHUNK);
                const res = await api.controller.getSongList({
                    apiClientProps: { serverId: serverId!, signal },
                    query: {
                        _custom: { subboxid: chunk },
                        // A track uploaded twice has two songs; one is enough.
                        limit: chunk.length * 2,
                        sortBy: SongListSort.NAME,
                        sortOrder: SortOrder.ASC,
                        startIndex: 0,
                    },
                });
                for (const song of res?.items ?? []) {
                    const id = subboxIdOf(song);
                    if (id && !bySubboxId.has(id)) bySubboxId.set(id, song);
                }
            }
            return bySubboxId;
        },
        queryKey: ['grid-fix-songs', serverId, key],
        staleTime: 5 * 60 * 1000,
    });
};
