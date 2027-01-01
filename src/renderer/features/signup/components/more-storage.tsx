import { useTranslation } from 'react-i18next';

import { urlConfig } from '/@/renderer/config/url-config';
import { canBuyStorage, useBillingPlan } from '/@/renderer/features/billing/hooks/use-billing';
import { openStoragePlan } from '/@/renderer/features/billing/store/storage-plan-store';
import { openInviteRequest } from '/@/renderer/features/invite/store/invite-request-store';
import { storageLabel, useUserPlan } from '/@/renderer/features/signup/hooks/use-signup';
import { Button, ButtonProps } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Text } from '/@/shared/components/text/text';

/**
 * The way to more storage from a full library: a paid plan. Where there is none to sell, a
 * self-service account asks for full access (the beta list) and anyone else on Discord.
 */
export const MoreStorageButton = (props: Pick<ButtonProps, 'fullWidth' | 'size' | 'variant'>) => {
    const { t } = useTranslation();
    const { data: plan } = useUserPlan();
    const { data: billing } = useBillingPlan();

    if (billing && canBuyStorage(billing)) {
        return (
            <Button data-testid="get-more-storage" onClick={openStoragePlan} {...props}>
                {t('page.billing.getMore', { defaultValue: 'Get more storage' })}
            </Button>
        );
    }
    if (plan?.trial && plan.full_access_requested) {
        return (
            <Text c="dimmed" data-testid="full-access-requested" size="sm">
                {t('page.signup.requested', {
                    defaultValue: "You've asked for full access. We'll email you.",
                })}
            </Text>
        );
    }
    const label = t('page.sync.requestStorage', {
        defaultValue: 'Request More Storage',
        postProcess: 'titleCase',
    });
    if (plan?.trial) {
        return (
            <Button
                data-testid="request-full-access"
                onClick={() => openInviteRequest('moreStorage')}
                {...props}
            >
                {label}
            </Button>
        );
    }
    return (
        <Button
            component="a"
            href={urlConfig.discord}
            rel="noopener noreferrer"
            target="_blank"
            {...props}
        >
            {label}
        </Button>
    );
};

/** On Import, for a self-service account: how big its library can get, and how to get more. */
export const TrialStorageNote = () => {
    const { t } = useTranslation();
    const { data: plan } = useUserPlan();
    if (!plan?.trial) return null;
    return (
        <Group data-testid="trial-storage-note" gap="sm">
            <Text c="dimmed" size="sm">
                {t('page.signup.trialNote', {
                    defaultValue: 'Your free account has {{storage}} of storage.',
                    storage: storageLabel(plan.max_library_size),
                })}
            </Text>
            <MoreStorageButton size="compact-sm" variant="default" />
        </Group>
    );
};
