import { useEffect } from 'react';

import { useRadioStore } from '/@/renderer/features/radio/hooks/use-radio-player';
import { useCurrentServerId, usePlayerStoreBase } from '/@/renderer/store';
import { PlayerStatus } from '/@/shared/types/types';

/**
 * Keeps the player to the account that is logged in (subbox-app#122).
 *
 * The players sit above the login, and the queue is saved per app, not per account. So music
 * went on playing after logging off, with nothing on screen to stop it, and the next account
 * found the last one's track in its player, which it can't play. A visitor who makes an
 * account from inside the demo met both.
 *
 * Logged off, playback stops but the queue stays: the same person logging back in keeps their
 * server id, and gets it back. Anybody else starts with an empty one.
 */
export const useAccountQueue = () => {
    const serverId = useCurrentServerId();

    useEffect(() => {
        const check = () => {
            const player = usePlayerStoreBase.getState();
            const foreign =
                Boolean(serverId) &&
                Object.values(player.queue.songs).some((song) => song._serverId !== serverId);
            if (serverId && !foreign) return;

            const radio = useRadioStore.getState();
            if (radio.currentStreamUrl) radio.actions.stop();
            if (player.player.status === PlayerStatus.PLAYING) player.mediaPause();
            if (foreign) {
                player.mediaStop();
                player.clearQueue();
            }
        };

        if (usePlayerStoreBase.persist.hasHydrated()) {
            check();
            return undefined;
        }
        return usePlayerStoreBase.persist.onFinishHydration(check);
    }, [serverId]);
};

export const AccountQueueHook = () => {
    useAccountQueue();
    return null;
};
