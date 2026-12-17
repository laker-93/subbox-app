import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { HealthRow } from '/@/renderer/features/library-health/components/health-row';
import { errorMessage } from '/@/renderer/features/metadata-edit/components/artwork-editor';
import { ArtworkSearchProgress } from '/@/renderer/features/metadata-edit/components/artwork-search-progress';
import {
    useArtworkAutoApply,
    useArtworkSearchJob,
    useLibraryHealth,
    useStartArtworkSearch,
} from '/@/renderer/features/metadata-edit/hooks/use-suggestions';
import { AppRoute } from '/@/renderer/router/routes';
import { formatDateRelative } from '/@/renderer/utils/format';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: Library → Health's Missing artwork row (subbox-app#380,
// design-metadata-editing.md §5.2). The count of tracks without a cover, Find artwork
// (the library search job, with its progress and outcome here), Review (the grid), and
// the auto-apply setting.

export const MissingArtworkRow = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const readOnly = useIsDemoSession();
    const health = useLibraryHealth();
    const search = useArtworkSearchJob();
    const start = useStartArtworkSearch();
    const autoApply = useArtworkAutoApply();

    const missing = health.data?.missing_artwork;
    const open = missing?.open_suggestions ?? 0;

    const count =
        missing?.count === null || missing?.count === undefined
            ? t('page.libraryHealth.notScanned')
            : t('page.libraryHealth.tracks', { count: missing.count });

    const detail = [
        open ? t('page.libraryHealth.toReview', { count: open }) : null,
        missing?.ignored ? t('page.libraryHealth.ignored', { count: missing.ignored }) : null,
        missing?.last_scan_at
            ? t('page.libraryHealth.lastScan', { when: formatDateRelative(missing.last_scan_at) })
            : null,
    ]
        .filter(Boolean)
        .join(' · ');

    return (
        <HealthRow
            actions={
                <>
                    {!readOnly && (
                        <Button
                            disabled={search.running}
                            leftSection={<Icon icon="search" />}
                            loading={start.isPending}
                            onClick={() => start.mutate(undefined)}
                            variant="default"
                        >
                            {t('page.libraryHealth.findArtwork')}
                        </Button>
                    )}
                    <Button
                        disabled={!open}
                        onClick={() => navigate(AppRoute.LIBRARY_HEALTH_ARTWORK)}
                        variant={open ? 'filled' : 'default'}
                    >
                        {open
                            ? t('page.libraryHealth.reviewCount', { count: open })
                            : t('page.libraryHealth.review')}
                    </Button>
                </>
            }
            count={count}
            detail={detail || undefined}
            id="missing-artwork"
            title={t('page.libraryHealth.missingArtwork')}
        >
            {start.isError && (
                <Text c="var(--theme-colors-state-error)" size="sm">
                    {errorMessage(start.error, t)}
                </Text>
            )}
            {search.jobId !== null && <ArtworkSearchProgress job={search.job.data} />}
            {!readOnly && (
                <Switch
                    checked={autoApply.enabled}
                    description={t('page.libraryHealth.autoApplyDescription')}
                    disabled={!health.data || autoApply.isSaving}
                    label={t('page.libraryHealth.autoApply')}
                    onChange={(e) => autoApply.setEnabled(e.currentTarget.checked)}
                />
            )}
            {autoApply.saveError && (
                <Text c="var(--theme-colors-state-error)" size="sm">
                    {t('page.libraryHealth.autoApplySaveFailed')}
                </Text>
            )}
        </HealthRow>
    );
};
