import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import {
    canBuyStorage,
    useBillingPlan,
    useRefreshPlan,
} from '/@/renderer/features/billing/hooks/use-billing';
import { openStoragePlan } from '/@/renderer/features/billing/store/storage-plan-store';
import {
    useFollowWatchStorage,
    useWatchStorageStore,
} from '/@/renderer/features/billing/store/watch-storage-store';
import { openHelp } from '/@/renderer/features/help/utils/open-help';
import { useRunningUploadJobs } from '/@/renderer/features/sync/store/upload-jobs-store';
import { Button } from '/@/shared/components/button/button';

const NEARLY_FULL = 0.9;
// Under a few tracks' worth of room.
const FULL = 0.995;

/** Beside the Library/Sync toggle, once the library is nearly full: the way to more storage. */
export const StorageIndicator = () => {
    const { t } = useTranslation();
    const { data: plan } = useBillingPlan();
    const refresh = useRefreshPlan();
    const watchFull = useWatchStorageStore((s) => s.full);
    useFollowWatchStorage();

    // An upload that has just ended is what fills a library.
    const uploading = useRunningUploadJobs().length > 0;
    const wasUploading = useRef(uploading);
    useEffect(() => {
        if (wasUploading.current && !uploading) void refresh();
        wasUploading.current = uploading;
    }, [refresh, uploading]);

    const used = plan ? plan.used_bytes / plan.max_library_size : 0;
    const full = watchFull || used >= FULL;
    if (!full && used < NEARLY_FULL) return null;

    return (
        <Button
            // The page headers make room for it by this (main-content.module.css).
            data-storage-indicator
            data-testid="storage-indicator"
            onClick={plan && canBuyStorage(plan) ? openStoragePlan : openHelp}
            size="xs"
            style={{ color: 'var(--theme-colors-state-warning)' }}
            tooltip={{
                label: t('page.billing.indicatorTooltip', {
                    defaultValue: 'See how much is used, and get more storage.',
                }),
                openDelay: 300,
            }}
            variant="subtle"
        >
            {full
                ? t('page.billing.full', { defaultValue: 'Storage full' })
                : t('page.billing.nearlyFull', { defaultValue: 'Storage nearly full' })}
        </Button>
    );
};
