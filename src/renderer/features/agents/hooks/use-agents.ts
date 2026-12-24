import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { urlConfig } from '/@/renderer/config/url-config';
import { useCurrentServerId } from '/@/renderer/store';

// Subbox-only: the user's own AI agents over MCP (subbox-workspace design-mcp.md).

/** The tokens and the address to connect to; null where there's no MCP server. */
export const useAgentTokens = () => {
    const serverId = useCurrentServerId();
    const isDemo = useIsDemoSession();
    return useQuery({
        enabled: Boolean(serverId) && !isDemo,
        queryFn: ({ signal }) =>
            PymixController.getAgentTokens({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.agents.tokens(serverId),
    });
};

export const useAgentChanges = (options: { enabled: boolean }) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId) && options.enabled,
        queryFn: ({ signal }) =>
            PymixController.getAgentChanges({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.agents.changes(serverId),
    });
};

/** After an agent's change is made or undone: its list, and every playlist view. */
const useRefreshAfterChange = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return useCallback(
        () =>
            Promise.all(
                [
                    queryKeys.agents.root(serverId),
                    queryKeys.playlistTree.root(serverId),
                    queryKeys.playlists.root(serverId),
                ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
            ),
        [queryClient, serverId],
    );
};

/**
 * Show what an agent changed when the user comes back from their assistant to an app that
 * was open all along (#396). Each return asks only for the list of changes; the playlists
 * are refetched when that list has moved on. Nothing is asked without a writing agent.
 */
export const useFollowAgentChanges = () => {
    const serverId = useCurrentServerId();
    const tokens = useAgentTokens();
    const refresh = useRefreshAfterChange();
    const canWrite = Boolean(tokens.data?.tokens.some((token) => token.scope === 'write'));

    useEffect(() => {
        if (!serverId || !canWrite) return undefined;
        const abort = new AbortController();
        let seen: null | string = null;
        let asking = false;

        const check = async () => {
            if (asking || document.visibilityState === 'hidden') return;
            asking = true;
            try {
                const changes = await PymixController.getAgentChanges({
                    baseUrl: urlConfig.pymix,
                    signal: abort.signal,
                });
                if (abort.signal.aborted) return;
                const now = JSON.stringify(changes.map((c) => [c.change_id, c.undone_at]));
                if (seen !== null && now !== seen) void refresh();
                seen = now;
            } catch {
                // Offline, say. The next return asks again, and refreshes to be safe.
                seen ??= '';
            } finally {
                asking = false;
            }
        };

        void check();
        // Both: another window over this one is a focus, another tab a visibility change.
        window.addEventListener('focus', check);
        document.addEventListener('visibilitychange', check);
        return () => {
            abort.abort();
            window.removeEventListener('focus', check);
            document.removeEventListener('visibilitychange', check);
        };
    }, [canWrite, refresh, serverId]);
};

const useRefreshAgents = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return () => queryClient.invalidateQueries({ queryKey: queryKeys.agents.root(serverId) });
};

export const useCreateAgentToken = () => {
    const refresh = useRefreshAgents();
    return useMutation({
        mutationFn: (body: { label: string; scope: 'read' | 'write' }) =>
            PymixController.createAgentToken({ baseUrl: urlConfig.pymix, body }),
        onSuccess: refresh,
    });
};

export const useRevokeAgentToken = () => {
    const refresh = useRefreshAgents();
    return useMutation({
        mutationFn: (tokenId: string) =>
            PymixController.revokeAgentToken({ baseUrl: urlConfig.pymix, tokenId }),
        onSettled: refresh,
    });
};

export const useUndoAgentChange = () => {
    const refresh = useRefreshAfterChange();
    return useMutation({
        mutationFn: (changeId: string) =>
            PymixController.undoAgentChange({ baseUrl: urlConfig.pymix, changeId }),
        onSettled: refresh,
    });
};
