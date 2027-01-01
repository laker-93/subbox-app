import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { urlConfig } from '/@/renderer/config/url-config';
import { useCurrentServerId } from '/@/renderer/store';
import { BillingPlan, BillingPreview } from '/@/shared/api/pymix/pymix-types';

/** The account's storage and its plan. Null where there is nothing to buy. */
export const useBillingPlan = (options?: { refetchInterval?: false | number }) => {
    const serverId = useCurrentServerId();
    const isDemo = useIsDemoSession();
    return useQuery<BillingPlan | null>({
        enabled: Boolean(serverId) && !isDemo,
        queryFn: ({ signal }) => PymixController.billingPlan({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.billing.plan(serverId),
        refetchInterval: options?.refetchInterval ?? false,
        staleTime: 60_000,
    });
};

/** Whether there is a plan to manage, or one to start that there is room for. */
export const canBuyStorage = (plan: BillingPlan): boolean =>
    plan.blocks > 0 || plan.available_blocks >= plan.min_blocks;

/** What changing to this size costs. */
export const useBillingPreview = (blocks: number, enabled: boolean) => {
    const serverId = useCurrentServerId();
    return useQuery<BillingPreview>({
        enabled,
        gcTime: 0,
        queryFn: ({ signal }) =>
            PymixController.billingPreview({ baseUrl: urlConfig.pymix, blocks, signal }),
        queryKey: queryKeys.billing.preview(serverId, blocks),
        retry: false,
    });
};

/** After anything that may have changed the plan. */
export const useRefreshPlan = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return () =>
        Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.billing.plan(serverId) }),
            queryClient.invalidateQueries({ queryKey: queryKeys.signup.plan(serverId) }),
        ]);
};

export const useChangePlan = () =>
    useMutation<null | string, Error, number>({
        mutationFn: (blocks) => PymixController.billingChange({ baseUrl: urlConfig.pymix, blocks }),
        retry: false,
    });
