import { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet } from 'react-router';

import { demoConfig, isDemoLoginEnabled } from '/@/renderer/config/demo-config';
import { urlConfig } from '/@/renderer/config/url-config';
import { isServerLock } from '/@/renderer/features/action-required/utils/window-properties';
import { LandingPage } from '/@/renderer/features/home/components/landing-page';
import { PymixAuthModal } from '/@/renderer/features/pymix/components/pymix-auth-modal';
import { loginWithPymix } from '/@/renderer/features/pymix/utils/pymix-login';
import { useAuthRequestStore } from '/@/renderer/features/signup/store/auth-request-store';
import { countSiteEvent } from '/@/renderer/features/signup/utils/site-visit';
import { useAuthStoreActions, useCurrentServer } from '/@/renderer/store';
import { toast } from '/@/shared/components/toast/toast';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';

const normalizeUrl = (url: string) => url.replace(/\/$/, '');

export const AppOutlet = () => {
    const currentServer = useCurrentServer();
    const { deleteServer, setCurrentServer } = useAuthStoreActions();
    const [authModalOpened, authModalHandlers] = useDisclosure(false);
    const [initialView, setInitialView] = useState<'create' | 'login'>('login');
    const [isDemoLoading, setIsDemoLoading] = useState(false);

    const isActionsRequired = useMemo(() => {
        // When SERVER_LOCK is enabled and the configured URL has changed,
        // clear the stale session so the user re-authenticates against the new server.
        if (isServerLock() && currentServer && window.SERVER_URL) {
            const configuredUrl = normalizeUrl(window.SERVER_URL);
            const persistedUrl = normalizeUrl(currentServer.url);

            if (configuredUrl !== persistedUrl) {
                deleteServer(currentServer.id);
                setCurrentServer(null);
                return true;
            }
        }

        const isServerRequired = !currentServer;

        return isServerRequired;
    }, [currentServer, deleteServer, setCurrentServer]);

    const handleAuthSuccess = useCallback(() => {
        authModalHandlers.close();
    }, [authModalHandlers]);

    const handleLogin = useCallback(() => {
        setInitialView('login');
        authModalHandlers.open();
    }, [authModalHandlers]);

    const handleCreateAccount = useCallback(() => {
        setInitialView('create');
        authModalHandlers.open();
    }, [authModalHandlers]);

    // One-click public trial. Deliberately not remembered: the demo is shared, so
    // pre-filling its credentials on someone's next visit would be misleading.
    const handleTryDemo = useCallback(async () => {
        try {
            setIsDemoLoading(true);
            await loginWithPymix({
                baseUrl: urlConfig.pymix,
                password: demoConfig.password,
                remember: false,
                username: demoConfig.username,
            });
            countSiteEvent('demo');
        } catch (err: any) {
            toast.error({ message: err?.message });
        } finally {
            setIsDemoLoading(false);
        }
    }, []);

    // A demo visitor who asked for an account of their own, now that the demo is logged off.
    const createAccountAsked = useAuthRequestStore((s) => s.createAccount);
    useEffect(() => {
        if (!isActionsRequired || !createAccountAsked) return;
        useAuthRequestStore.setState({ createAccount: false });
        handleCreateAccount();
    }, [createAccountAsked, handleCreateAccount, isActionsRequired]);

    // Spent on load even if they are logged in already, so logging out later doesn't open it.
    const loginAsked = useAuthRequestStore((s) => s.login);
    useEffect(() => {
        if (!loginAsked) return;
        useAuthRequestStore.setState({ login: false });
        if (isActionsRequired) handleLogin();
    }, [handleLogin, isActionsRequired, loginAsked]);

    if (isActionsRequired) {
        return (
            <>
                <LandingPage
                    demoLoading={isDemoLoading}
                    onCreateAccount={handleCreateAccount}
                    onLogin={handleLogin}
                    onTryDemo={isDemoLoginEnabled ? handleTryDemo : undefined}
                />
                <PymixAuthModal
                    baseUrl={urlConfig.pymix}
                    handlers={authModalHandlers}
                    initialView={initialView}
                    onSuccess={handleAuthSuccess}
                    opened={authModalOpened}
                />
            </>
        );
    }

    return <Outlet />;
};
