import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { openAutoCues } from '/@/renderer/features/dj/recipes/components/auto-cues-modal';
import { useRecipes } from '/@/renderer/features/dj/recipes/hooks/use-recipes';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { getPlaylistSongsById } from '/@/renderer/features/player/utils';
import { useCurrentServerId } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { toast } from '/@/shared/components/toast/toast';
import { Playlist, Song } from '/@/shared/types/domain-types';

// Subbox-only: "Auto cues…" (subbox-workspace docs/design-auto-cues.md §4), on tracks and
// on a playlist. DJ mode only, and only against a pymix that has recipes.

const useAvailable = () => {
    const djMode = useDjMode();
    const recipes = useRecipes({ enabled: djMode.enabled });
    return djMode.enabled && Boolean(recipes.data);
};

export const AutoCuesAction = ({ items }: { items: Song[] }) => {
    const { t } = useTranslation();
    if (!useAvailable()) return null;
    return (
        <>
            <ContextMenu.Item
                disabled={!items.some((song) => subboxIdOf(song))}
                leftIcon="djPrep"
                onSelect={() => openAutoCues(items)}
            >
                {t('page.contextMenu.autoCues')}
            </ContextMenu.Item>
            <ContextMenu.Divider />
        </>
    );
};

export const PlaylistAutoCuesAction = ({ items }: { items: Playlist[] }) => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    if (!useAvailable()) return null;

    const open = async () => {
        try {
            const lists = await Promise.all(
                items.map(({ id }) => getPlaylistSongsById({ id, queryClient, serverId })),
            );
            openAutoCues(lists.flatMap((list) => list?.items ?? []));
        } catch {
            toast.error({ message: t('page.autoCues.playlistFailed') });
        }
    };

    return (
        <>
            <ContextMenu.Item leftIcon="djPrep" onSelect={open}>
                {t('page.contextMenu.autoCues')}
            </ContextMenu.Item>
            <ContextMenu.Divider />
        </>
    );
};
