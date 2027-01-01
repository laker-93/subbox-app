import { useTranslation } from 'react-i18next';

import { StorageUsage } from '/@/renderer/features/billing/components/storage-usage';
import { canBuyStorage, useBillingPlan } from '/@/renderer/features/billing/hooks/use-billing';
import { openStoragePlan } from '/@/renderer/features/billing/store/storage-plan-store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { closeAllModals } from '/@/shared/components/modal/modal';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: how full the library is, and the way to the plan dialog.
export const StorageSettings = () => {
    const { t } = useTranslation();
    const { data: plan } = useBillingPlan();
    if (!plan) return null;

    return (
        <Group justify="space-between" wrap="nowrap">
            <Stack flex={1} gap="xs">
                <Text isNoSelect size="md">
                    {t('page.billing.storage', { defaultValue: 'Storage' })}
                </Text>
                <StorageUsage plan={plan} />
            </Stack>
            {canBuyStorage(plan) && (
                <Button
                    data-testid="settings-storage-plan"
                    onClick={() => {
                        // Settings can be a modal: close it on the way.
                        closeAllModals();
                        openStoragePlan();
                    }}
                    variant="default"
                >
                    {plan.blocks > 0
                        ? t('page.billing.managePlan', { defaultValue: 'Manage plan' })
                        : t('page.billing.getMore', { defaultValue: 'Get more storage' })}
                </Button>
            )}
        </Group>
    );
};
