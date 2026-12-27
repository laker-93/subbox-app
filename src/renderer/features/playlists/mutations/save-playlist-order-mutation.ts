import { useMutation, useQueryClient } from '@tanstack/react-query';

import i18n from '/@/i18n/i18n';
import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { movesToOrder } from '/@/renderer/features/playlists/utils/playlist-order';
import { Song } from '/@/shared/types/domain-types';

interface SavePlaylistOrderArgs {
    playlistId: string;
    serverId: string;
    /** Every entry as it was read, in the order wanted. */
    songs: Song[];
}

/**
 * Subbox-only: save a playlist's new order, one move at a time. A save that is cut off leaves
 * some tracks not yet moved, and never one missing, as emptying and refilling it could.
 */
export const useSavePlaylistOrder = () => {
    const queryClient = useQueryClient();

    return useMutation<void, Error, SavePlaylistOrderArgs>({
        mutationFn: async ({ playlistId, serverId, songs }) => {
            const places = songs.map((song) => Number(song.playlistItemId));

            // Moves go by place, so the playlist has to be the one that was read.
            const { items: now } = await api.controller.getPlaylistSongList({
                apiClientProps: { serverId },
                query: { id: playlistId },
            });
            const read = new Map(songs.map((song) => [song.playlistItemId, song.id]));
            if (
                now.length !== songs.length ||
                now.some((song) => read.get(song.playlistItemId) !== song.id)
            ) {
                throw new Error(i18n.t('form.editPlaylist.changedElsewhere') as string);
            }

            try {
                for (const { from, place, to } of movesToOrder(places)) {
                    await api.controller.movePlaylistItem({
                        apiClientProps: { serverId },
                        // The controller sends endingIndex + 1, the place it ends up in.
                        query: {
                            endingIndex: to - 1,
                            playlistId,
                            startingIndex: from,
                            trackId: read.get(String(place)) ?? '',
                        },
                    });
                }
            } catch {
                throw new Error(i18n.t('form.editPlaylist.orderNotSaved') as string);
            }
        },
        onSettled: (_data, _error, { playlistId, serverId }) => {
            queryClient.invalidateQueries({
                queryKey: queryKeys.playlists.detail(serverId, playlistId),
            });
            return queryClient.invalidateQueries({
                queryKey: queryKeys.playlists.songList(serverId, playlistId),
            });
        },
    });
};
