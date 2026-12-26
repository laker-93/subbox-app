import { closeAllModals, openModal } from '@mantine/modals';
import { useCallback } from 'react';

import { endPymixSession } from '/@/renderer/features/pymix/utils/pymix-login';
import {
    isDownloadRunActive,
    useDownloadRunStore,
} from '/@/renderer/features/sync/store/download-run-store';
import {
    isDropRunActive,
    useDropUploadStore,
} from '/@/renderer/features/sync/store/drop-upload-store';
import {
    isUploadRunActive,
    useUploadRunStore,
} from '/@/renderer/features/sync/store/upload-run-store';
import { useAuthStoreActions, useCurrentServer } from '/@/renderer/store';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { Text } from '/@/shared/components/text/text';

/** What logging off now would cut short, or null. */
const running = (): 'download' | 'upload' | null => {
    if (
        isUploadRunActive(useUploadRunStore.getState().run) ||
        isDropRunActive(useDropUploadStore.getState().run)
    ) {
        return 'upload';
    }
    return isDownloadRunActive(useDownloadRunStore.getState().run) ? 'download' : null;
};

/**
 * Log off, asking first while an upload or a download runs. A run signs its requests with
 * whoever is logged in when it makes them, so if somebody else logs in before it ends, the
 * tracks already sent are never imported, and nothing says so.
 */
export const useLogOff = () => {
    const currentServer = useCurrentServer();
    const { deleteServer, setCurrentServer } = useAuthStoreActions();

    return useCallback(() => {
        if (!currentServer) return;

        const logOff = () => {
            endPymixSession();
            deleteServer(currentServer.id);
            setCurrentServer(null);
        };

        const run = running();
        if (!run) {
            logOff();
            return;
        }

        openModal({
            children: (
                <ConfirmModal
                    labels={{
                        cancel: run === 'upload' ? 'Keep uploading' : 'Keep downloading',
                        confirm: 'Log off anyway',
                    }}
                    onConfirm={() => {
                        closeAllModals();
                        logOff();
                    }}
                >
                    <Text>
                        {run === 'upload'
                            ? 'If you log off before it finishes, its tracks and playlists may not reach your library.'
                            : 'If you log off before it finishes, some tracks may not be downloaded.'}
                    </Text>
                </ConfirmModal>
            ),
            title: run === 'upload' ? 'An upload is still running' : 'A download is still running',
        });
    }, [currentServer, deleteServer, setCurrentServer]);
};
