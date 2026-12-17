import { useTranslation } from 'react-i18next';

import { AlbumArtworkModal } from '/@/renderer/features/metadata-edit/components/album-artwork-modal';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { openModal } from '/@/shared/components/modal/modal';
import { Album } from '/@/shared/types/domain-types';

// Subbox-only (subbox-app#379): one cover for every track of one album.
export const SetAlbumArtworkAction = ({ items }: { items: Album[] }) => {
    const { t } = useTranslation();
    const album = items.length === 1 ? items[0] : undefined;

    return (
        <ContextMenu.Item
            disabled={!album}
            leftIcon="image"
            onSelect={() => {
                if (!album) return;
                openModal({
                    children: <AlbumArtworkModal album={album} />,
                    size: 'lg',
                    title: t('page.artworkEdit.albumTitle', { album: album.name }),
                });
            }}
        >
            {t('page.contextMenu.setAlbumArtwork')}
        </ContextMenu.Item>
    );
};
