import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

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
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const refresh = useRefreshAgents();
    return useMutation({
        mutationFn: (changeId: string) =>
            PymixController.undoAgentChange({ baseUrl: urlConfig.pymix, changeId }),
        onSettled: () =>
            Promise.all([
                refresh(),
                queryClient.invalidateQueries({ queryKey: queryKeys.playlistTree.root(serverId) }),
                queryClient.invalidateQueries({ queryKey: queryKeys.playlists.root(serverId) }),
            ]),
    });
};
