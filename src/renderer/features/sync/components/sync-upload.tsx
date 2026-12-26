import isElectron from 'is-electron';

import { GUIDE_URLS } from '/@/renderer/features/home/components/landing-content';
import { InviteLockedPanel } from '/@/renderer/features/invite/components/invite-locked-panel';
import { TrialStorageNote } from '/@/renderer/features/signup/components/more-storage';
import { SyncFlow, SyncFlowFill } from '/@/renderer/features/sync/components/shared';
import { SyncDropzone } from '/@/renderer/features/sync/components/sync-dropzone';
import { SyncRekordbox } from '/@/renderer/features/sync/components/sync-rekordbox';
import { SyncSerato } from '/@/renderer/features/sync/components/sync-serato';
import { UploadJobPage } from '/@/renderer/features/sync/components/upload-job/upload-job-page';
import { UploadsList } from '/@/renderer/features/sync/components/upload-job/uploads-list';
import {
    closeUploadJob,
    type UploadSource,
    useSyncViewStore,
} from '/@/renderer/features/sync/store/upload-jobs-store';
import { clearUploadRun, useUploadRun } from '/@/renderer/features/sync/store/upload-run-store';
import { useCurrentServerId, useLibraryFormat, useSetLibraryFormat } from '/@/renderer/store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

/**
 * Sync → Upload: the one place to start an upload, and to follow one (subbox-workspace#119).
 *
 * At the top, the user's running and recent uploads, each opening its page. Under them, where
 * the music comes from: Rekordbox, Serato or Files (dropped or picked). Whichever it is, the
 * upload becomes one upload job with one page (upload-job-page.tsx); a watched folder's
 * batches are upload jobs too, set up on the Watch tab.
 *
 * The Rekordbox and Serato flows stay separate components: they read genuinely different
 * things (an XML file versus a folder of crates). The control renders inside each flow's
 * first screen, so the source can only be changed before any work exists.
 */
export const SyncUpload = () => {
    const electron = isElectron();
    const openUploadId = useSyncViewStore((s) => s.openUploadId);
    const chosen = useSyncViewStore((s) => s.uploadSource);
    const storedFormat = useLibraryFormat('upload');
    const setLibraryFormat = useSetLibraryFormat();
    const run = useUploadRun(useCurrentServerId());

    if (openUploadId) {
        return <UploadJobPage onBack={closeUploadJob} uploadId={openUploadId} />;
    }

    if (run?.step === 'upload-forbidden') {
        return (
            <InviteLockedPanel
                description="Uploading writes to your library, and this account can't. Your own Sub-box library imports your playlists, cue points and all."
                title="Uploading needs your own library"
            />
        );
    }

    // Rekordbox and Serato read files on this computer; the web player has Files only.
    const source: null | UploadSource = electron ? (chosen ?? storedFormat) : 'files';
    const setSource = (next: UploadSource) => {
        useSyncViewStore.setState({ uploadSource: next });
        if (next !== 'files') setLibraryFormat('upload', next);
        // A finished run's step (storage full, say) belongs to its page, not to the next start.
        clearUploadRun();
    };

    const control = (
        <Stack gap={4}>
            <SegmentedControl
                data={[
                    { disabled: !electron, label: 'Rekordbox', value: 'rekordbox' },
                    { disabled: !electron, label: 'Serato', value: 'serato' },
                    { label: 'Files', value: 'files' },
                ]}
                data-testid="upload-source"
                onChange={(next) => setSource(next as UploadSource)}
                // A value matching no option renders as nothing selected.
                value={source ?? ''}
                w="fit-content"
            />
            {!electron && (
                <Text c="dimmed" size="xs">
                    Rekordbox and Serato need the{' '}
                    <Text
                        component="a"
                        href={GUIDE_URLS.gettingStarted}
                        size="xs"
                        style={{ textDecoration: 'underline' }}
                        target="_blank"
                    >
                        desktop app
                    </Text>
                    .
                </Text>
            )}
        </Stack>
    );
    const top = (
        <>
            <TrialStorageNote />
            <UploadsList />
            {control}
        </>
    );

    if (source === 'rekordbox') return <SyncRekordbox formatControl={top} />;
    if (source === 'serato') return <SyncSerato formatControl={top} />;

    return (
        <SyncFlow
            overflow="auto"
            subtitle={
                <Text c="dimmed" size="sm">
                    {source === 'files'
                        ? 'Drop audio files or a folder to add them to your library.'
                        : 'Where is the music? Sub-box reads your playlists and tracks straight out of Rekordbox or Serato, cue points and all, or takes the files themselves.'}
                </Text>
            }
            title="Upload To Sub-box"
        >
            {top}
            {source === 'files' ? <SyncDropzone /> : <SyncFlowFill />}
        </SyncFlow>
    );
};
