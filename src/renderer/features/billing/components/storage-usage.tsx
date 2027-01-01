import { Progress } from '@mantine/core';
import { useTranslation } from 'react-i18next';

import { storageLabel } from '/@/renderer/features/signup/hooks/use-signup';
import { BillingPlan } from '/@/shared/api/pymix/pymix-types';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

/** How full the library is. */
export const StorageUsage = ({ plan }: { plan: BillingPlan }) => {
    const { t } = useTranslation();
    const percent = Math.min(100, (100 * plan.used_bytes) / plan.max_library_size);
    const label = t('page.billing.usage', {
        defaultValue: '{{used}} of {{total}} used',
        total: storageLabel(plan.max_library_size),
        used: storageLabel(plan.used_bytes),
    });
    return (
        <Stack data-testid="storage-usage" gap="xs">
            <Progress
                aria-label={label}
                color={percent >= 90 ? 'orange' : undefined}
                value={percent}
            />
            <Text isMuted size="sm">
                {label}
            </Text>
        </Stack>
    );
};
