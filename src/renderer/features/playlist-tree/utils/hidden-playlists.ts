import { playlistTreeQuery } from '/@/renderer/features/playlist-tree/hooks/use-playlist-tree';
import { queryClient } from '/@/renderer/lib/react-query';
import { PlaylistTree } from '/@/shared/api/pymix/pymix-types';

// Subbox-only (subbox-app#150, design §8.2, §11.1). A deleted playlist is only hidden:
// it stays in Navidrome, with its id and entries, until its trash batch is purged, so
// every playlist list must leave it out. They all go through the controller's
// getPlaylistList, which calls this, so no surface can miss it.

const hiddenPlaylistIds = async (serverId: string): Promise<Set<string>> => {
    const { queryKey } = playlistTreeQuery(serverId);
    // Whatever the tree query last answered, without waiting on a refetch: a list
    // shouldn't stall on pymix, and a delete refreshes the tree before the lists.
    let tree = queryClient.getQueryData<null | PlaylistTree>(queryKey);
    if (tree === undefined && queryClient.getQueryState(queryKey)?.status !== 'error') {
        // Never answered (the first list at startup): ask once, or wait for the answer the
        // sidebar has already asked for. Going on without it left playlists from the trash
        // in the list for as long as it was cached (#411). No tree, or no answer, hides
        // nothing.
        tree = await queryClient.fetchQuery(playlistTreeQuery(serverId)).catch(() => null);
    }
    return new Set(tree?.hidden_playlist_ids ?? []);
};

type Page = { limit?: number; startIndex: number };

/**
 * The page of playlists asked for, without those in the trash, and a total that doesn't
 * count them: a list draws a loading row for every playlist its total promises, so one
 * that counted them kept a blank row for each until the trash emptied.
 *
 * Navidrome can't leave them out itself, so while anything is in the trash the whole list
 * is read and the page cut from it here.
 */
export const visiblePlaylists = async <
    Q extends Page,
    T extends { items: { id: string }[]; totalRecordCount: null | number },
>(
    serverId: string,
    query: Q,
    getList: (query: Q) => Promise<T>,
): Promise<T> => {
    const hidden = await hiddenPlaylistIds(serverId);
    if (!hidden.size) return getList(query);

    const all = await getList({ ...query, limit: 0, startIndex: 0 });
    const items = all.items.filter((item) => !hidden.has(item.id));
    const { limit, startIndex } = query;
    return {
        ...all,
        items: items.slice(startIndex, limit ? startIndex + limit : undefined),
        startIndex,
        totalRecordCount: items.length,
    };
};
