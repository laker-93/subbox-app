import isElectron from 'is-electron';
import { Suspense, useEffect } from 'react';

import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { InviteLockedPanel } from '/@/renderer/features/invite/components/invite-locked-panel';
import { SyncDownload } from '/@/renderer/features/sync/components/sync-download';
import { SyncUpload } from '/@/renderer/features/sync/components/sync-upload';
import { SyncWatch } from '/@/renderer/features/sync/components/sync-watch';
import {
    useDownloadRunActive,
    useDownloadRunStore,
} from '/@/renderer/features/sync/store/download-run-store';
import {
    setSyncTab,
    useRunningUploadJobs,
    useSyncViewStore,
} from '/@/renderer/features/sync/store/upload-jobs-store';
import { useUploadRunActive } from '/@/renderer/features/sync/store/upload-run-store';
import { Button } from '/@/shared/components/button/button';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';

export const SyncModePlaceholder = () => {
    const electron = isElectron();
    const isDemo = useIsDemoSession();
    const localUploadRunning = useUploadRunActive();
    const uploadRunning = useRunningUploadJobs().length > 0 || localUploadRunning;
    const downloadRunning = useDownloadRunActive();
    const tab = useSyncViewStore((s) => s.tab);
    const setTab = setSyncTab;
    // Back on Sync with a download to show (running, or finished while the user was
    // away), open on it rather than on Upload. A running upload still wins.
    useEffect(() => {
        if (
            useDownloadRunStore.getState().run &&
            !uploadRunning &&
            !useSyncViewStore.getState().openUploadId
        ) {
            setSyncTab('download');
        }
        // On entering Sync only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Upload and Watch both write to the library, which pymix blocks for `demo`
    // (`require_uploader`). Marking the tabs up front is the point: the user should see
    // that these are locked before picking files, not after.
    const lockedTooltip =
        'The demo library is read-only. Request an invite to upload your own music.';

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <Group gap="xs" p="sm" style={{ borderBottom: '1px solid var(--theme-border-color)' }}>
                <Button
                    leftSection={
                        isDemo ? (
                            <Icon icon="lock" size="sm" />
                        ) : uploadRunning ? (
                            <Spinner size={12} />
                        ) : undefined
                    }
                    onClick={() => setTab('upload')}
                    size="sm"
                    tooltip={{
                        label: isDemo
                            ? lockedTooltip
                            : uploadRunning
                              ? 'An upload is running. It carries on while you use the rest of the app; come back here to see how it is getting on.'
                              : 'Add music to Sub-box from Rekordbox, Serato or audio files, and follow your imports.',
                        multiline: true,
                        openDelay: 300,
                        w: 280,
                    }}
                    variant={tab === 'upload' ? 'filled' : 'subtle'}
                >
                    Upload
                </Button>
                <Button
                    leftSection={downloadRunning ? <Spinner size={12} /> : undefined}
                    onClick={() => setTab('download')}
                    size="sm"
                    tooltip={{
                        label: downloadRunning
                            ? 'A download is running. It carries on while you use the rest of the app; come back here to see how it is getting on.'
                            : 'Download playlists from your Sub-box library to this device, optionally with a Rekordbox XML to import them straight back into Rekordbox.',
                        multiline: true,
                        openDelay: 300,
                        w: 280,
                    }}
                    variant={tab === 'download' ? 'filled' : 'subtle'}
                >
                    Download
                </Button>
                {/* There is no folder to watch on web. */}
                {electron && (
                    <Button
                        leftSection={isDemo ? <Icon icon="lock" size="sm" /> : undefined}
                        onClick={() => setTab('watch')}
                        size="sm"
                        tooltip={{
                            label: isDemo
                                ? lockedTooltip
                                : 'Watch a local folder so new files you save there upload automatically. Each batch is an import, under Upload.',
                            multiline: true,
                            openDelay: 300,
                            w: 280,
                        }}
                        variant={tab === 'watch' ? 'filled' : 'subtle'}
                    >
                        Watch
                    </Button>
                )}
            </Group>
            <div style={{ flex: 1, overflow: 'hidden' }}>
                {/* The demo lock is checked before the desktop-only notice: both are true
                    for a demo user on the web, but only one of them is something they can
                    act on. */}
                {tab === 'upload' &&
                    (isDemo ? (
                        <InviteLockedPanel
                            description="The demo library is shared and read-only. Your own Sub-box library imports your playlists and crates, cue points and all."
                            title="Upload needs your own library"
                        />
                    ) : (
                        // On web, Files only: Rekordbox and Serato read this computer's files.
                        <SyncUpload />
                    ))}
                {tab === 'download' && (
                    <Suspense
                        fallback={
                            <Center style={{ height: '100%' }}>
                                <Spinner />
                            </Center>
                        }
                    >
                        <SyncDownload />
                    </Suspense>
                )}
                {tab === 'watch' &&
                    (isDemo ? (
                        <InviteLockedPanel
                            description="The demo library is shared and read-only. With your own library, new tracks appear in Sub-box the moment you save them."
                            title="Adding music needs your own library"
                        />
                    ) : (
                        // Dropped files are on Upload now (#119); this is the folder setup.
                        <div style={{ height: '100%', overflowY: 'auto' }}>
                            <SyncWatch />
                        </div>
                    ))}
            </div>
        </div>
    );
};
