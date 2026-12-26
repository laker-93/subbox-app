import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { urlConfig } from '/@/renderer/config/url-config';
import { useCurrentServerId } from '/@/renderer/store';
import { FullAccessRequest, UserPlan } from '/@/shared/api/pymix/pymix-types';

/**
 * Whether an account can be made right now without an invite (GET /signup/status), and how
 * big its library is. `open` is null until pymix answers. A pymix that can't be asked, or
 * from before self-service signup, reads as closed: the invite form still works there.
 */
export const useSignupStatus = (): { open: boolean | null; storage: string } => {
    const { data, isError } = useQuery({
        queryFn: ({ signal }) =>
            PymixController.getSignupStatus({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.signup.status(),
        staleTime: 60_000,
    });
    return {
        open: isError ? false : (data?.open ?? null),
        storage: storageLabel(data?.max_library_size ?? 2 * 1024 ** 3),
    };
};

export const storageLabel = (bytes: number): string =>
    `${Number((bytes / 1024 ** 3).toFixed(1))} GB`;

/** Whether this is a self-service account with the small library. Null: an older pymix. */
export const useUserPlan = () => {
    const serverId = useCurrentServerId();
    const isDemo = useIsDemoSession();
    return useQuery<null | UserPlan>({
        enabled: Boolean(serverId) && !isDemo,
        queryFn: ({ signal }) => PymixController.getUserPlan({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.signup.plan(serverId),
        staleTime: 5 * 60_000,
    });
};

export const useRequestFullAccess = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return useMutation<UserPlan, Error, FullAccessRequest>({
        mutationFn: (body) => PymixController.requestFullAccess({ baseUrl: urlConfig.pymix, body }),
        onSuccess: (plan) => queryClient.setQueryData(queryKeys.signup.plan(serverId), plan),
        retry: false,
    });
};
