import type { ArtworkReviewState } from '/@/renderer/features/metadata-edit/routes/artwork-review-route';

import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { TracksArtworkModal } from '/@/renderer/features/metadata-edit/components/album-artwork-modal';
import { FindArtworkModal } from '/@/renderer/features/metadata-edit/components/find-artwork-modal';
import { AppRoute } from '/@/renderer/router/routes';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { closeAllModals, openModal } from '/@/shared/components/modal/modal';
import { Song } from '/@/shared/types/domain-types';

// Subbox-only (subbox-app#380, design-metadata-editing.md §5.2): the track table's
// artwork actions, for one track or a selection. "Find artwork" runs the artwork search
// over the selection and leads to the review grid; "Set artwork…" puts one image on all
// of them. pymix refuses both from the read-only demo login, so it doesn't see them.
export const TrackArtworkActions = ({ items }: { items: Song[] }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const readOnly = useIsDemoSession();

    if (readOnly) return null;
    const anyTagged = items.some((song) => Boolean(subboxIdOf(song)));

    return (
        <>
            <ContextMenu.Item
                disabled={!anyTagged}
                leftIcon="search"
                onSelect={() =>
                    openModal({
                        children: (
                            <FindArtworkModal
                                onReview={(subboxIds) => {
                                    closeAllModals();
                                    const state: ArtworkReviewState = { subboxIds };
                                    navigate(AppRoute.LIBRARY_HEALTH_ARTWORK, { state });
                                }}
                                songs={items}
                            />
                        ),
                        title: t('page.artworkReview.findTitle', { count: items.length }),
                    })
                }
            >
                {t('page.contextMenu.findArtwork')}
            </ContextMenu.Item>
            <ContextMenu.Item
                disabled={!anyTagged}
                leftIcon="image"
                onSelect={() =>
                    openModal({
                        children: <TracksArtworkModal kind="tracks" songs={items} />,
                        size: 'lg',
                        title: t('page.artworkEdit.tracksTitle', { count: items.length }),
                    })
                }
            >
                {t('page.contextMenu.setArtwork')}
            </ContextMenu.Item>
        </>
    );
};
