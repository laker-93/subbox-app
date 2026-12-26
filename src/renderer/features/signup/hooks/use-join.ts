import { useCallback } from 'react';

import {
    InviteRequestSource,
    openInviteRequest,
} from '/@/renderer/features/invite/store/invite-request-store';
import { useLogOff } from '/@/renderer/features/pymix/hooks/use-log-off';
import { useSignupStatus } from '/@/renderer/features/signup/hooks/use-signup';
import { useAuthRequestStore } from '/@/renderer/features/signup/store/auth-request-store';

/**
 * What a demo visitor is offered: their own account while self-service signup is open, or the
 * invite form while it isn't.
 */
export const useJoinFromDemo = (source: InviteRequestSource) => {
    const { open, storage } = useSignupStatus();
    const logOff = useLogOff();
    const join = useCallback(() => {
        if (!open) {
            openInviteRequest(source);
            return;
        }
        useAuthRequestStore.setState({ createAccount: true });
        logOff();
    }, [logOff, open, source]);
    return { join, open: Boolean(open), storage };
};
