import isElectron from 'is-electron';
import { useCallback, useEffect, useState } from 'react';

import { urlConfig } from '/@/renderer/config/url-config';
import { MoreStorageButton } from '/@/renderer/features/signup/components/more-storage';
import { SyncDesktopOnly } from '/@/renderer/features/sync/components/shared';
import { setSyncTab } from '/@/renderer/features/sync/store/upload-jobs-store';
import { useCurrentServerWithCredential } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

const ipc = isElectron() ? window.api.ipc : null;
const localSettings = isElectron() ? window.api.localSettings : null;

interface WatchProgress {
    currentFile: string;
    /** Files that stop before their end, held back until they are whole. */
    incompleteFiles?: string[];
    /** With `error`: the server can't be reached. */
    offline?: boolean;
    /** `paused`: a download is running, and goes first. */
    phase: 'error' | 'idle' | 'paused' | 'scanning' | 'uploading';
    /** With `error`: why `currentFile` wasn't sent. */
    reason?: string;
    /** Files the watcher could not tag, and so could not upload. Absent on older payloads. */
    skippedFiles?: string[];
    /** With `error`: the library has no room for the new files, in plain words. */
    storageFull?: string;
    total: number;
    uploaded: number;
}

export const SyncWatch = () => {
    const currentServer = useCurrentServerWithCredential();
    const [watchDir, setWatchDir] = useState<null | string>(null);
    const [watching, setWatching] = useState(false);
    /** True between the Start click and sync:start-watch resolving. */
    const [starting, setStarting] = useState(false);
    const [progress, setProgress] = useState<null | WatchProgress>(null);
    /** The watch folder is this device's library root, or inside it (#221). */
    const [underLibraryRoot, setUnderLibraryRoot] = useState(false);

    // Load persisted watch directory and active state on mount
    useEffect(() => {
        if (!localSettings) return;
        Promise.all([localSettings.get('watch_directory'), localSettings.get('watch_active')]).then(
            ([dir, active]) => {
                if (typeof dir === 'string' && dir.length > 0) setWatchDir(dir);
                if (active === true) setWatching(true);
            },
        );
    }, []);

    useEffect(() => {
        if (!ipc || !watchDir) {
            setUnderLibraryRoot(false);
            return;
        }
        let cancelled = false;
        ipc.invoke('sync:is-under-library-root', watchDir).then((under: boolean) => {
            if (!cancelled) setUnderLibraryRoot(under);
        });
        return () => {
            cancelled = true;
        };
    }, [watchDir]);

    // Listen for progress events
    useEffect(() => {
        if (!ipc) return;
        const handler = (_event: any, prog: WatchProgress) => {
            setProgress(prog);
        };
        ipc.on('sync:watch-progress', handler);
        // The next event can be a whole file away, so begin with the last one.
        ipc.invoke('sync:last-watch-progress').then((last: null | WatchProgress) => {
            if (last) setProgress((heard) => heard ?? last);
        });
        return () => {
            ipc.removeListener('sync:watch-progress', handler);
        };
    }, []);

    // Stop watcher on unmount is intentionally omitted — the watcher runs in the
    // main process and should persist while the app is open, surviving navigation.
    // Call sync:stop-watch explicitly via handleStopWatch to end it.

    const handleSelectDirectory = useCallback(async () => {
        if (!ipc || !localSettings) return;
        const dir = await ipc.invoke('sync:select-watch-directory');
        if (dir) {
            setWatchDir(dir);
            localSettings.set('watch_directory', dir);
        }
    }, []);

    const handleStartWatch = useCallback(async () => {
        if (!ipc || !watchDir || !localSettings) return;
        // Flip to the watching state on the request rather than on the reply, so
        // the button and the progress panel are live for the first pass instead of
        // looking like the click was dropped. Rolled back below if the start fails.
        setStarting(true);
        setWatching(true);
        try {
            await ipc.invoke('sync:start-watch', {
                filebrowserToken: currentServer.fbToken,
                filebrowserUrl: urlConfig.filebrowser,
                pymixUrl: urlConfig.pymix,
                serverId: currentServer.id,
                username: currentServer.username,
                watchDir,
            });
            localSettings.set('watch_active', true);
        } catch (err) {
            console.error('Failed to start watching:', err);
            setWatching(false);
            setProgress(null);
        } finally {
            setStarting(false);
        }
    }, [currentServer.fbToken, currentServer.id, currentServer.username, watchDir]);

    const handleStopWatch = useCallback(async () => {
        if (!ipc || !localSettings) return;
        await ipc.invoke('sync:stop-watch');
        setWatching(false);
        setProgress(null);
        localSettings.set('watch_active', false);
    }, []);

    return (
        <Stack gap="md" p="md">
            <Text fw={600} size="lg">
                Watch Directory
            </Text>
            <Text c="dimmed" size="sm">
                Select a local folder to watch. New audio files are uploaded to your cloud library
                automatically. Each batch is an import you can follow under{' '}
                <Text
                    c="blue"
                    component="button"
                    onClick={() => setSyncTab('upload')}
                    size="sm"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                    Upload
                </Text>
                .
            </Text>

            <Group gap="sm">
                <Button
                    onClick={handleSelectDirectory}
                    tooltip={{
                        label: 'Choose the local folder to monitor, such as where you save new downloads or recordings.',
                        multiline: true,
                        openDelay: 300,
                        w: 280,
                    }}
                    variant="subtle"
                >
                    {watchDir ? 'Change Directory' : 'Select Directory'}
                </Button>
                {watchDir && (
                    <Text size="sm" style={{ fontFamily: 'monospace' }}>
                        {watchDir}
                    </Text>
                )}
            </Group>

            {/* A warning, not a block: Watch tags each file it uploads, and in a
                cloud folder every tag write syncs to every device (#221). */}
            {underLibraryRoot && (
                <Text c="yellow" data-testid="watch-under-library-root" size="sm">
                    This folder is in your library folder. Subbox writes a tag into each file it
                    uploads from here, and in a cloud folder each change syncs to all your
                    computers. Watch a folder outside your library folder to avoid this.
                </Text>
            )}

            {watchDir && (
                <Group gap="sm">
                    {!watching ? (
                        <Button
                            disabled={starting}
                            loading={starting}
                            onClick={handleStartWatch}
                            tooltip={{
                                label: 'Start watching this folder. New audio files are uploaded to Sub-box while the app is open.',
                                multiline: true,
                                openDelay: 300,
                                w: 280,
                            }}
                            variant="filled"
                        >
                            Start Watching
                        </Button>
                    ) : (
                        <Button
                            color="red"
                            // The start is still in flight; stopping now would race
                            // it and leave watch_active persisted as true.
                            disabled={starting}
                            loading={starting}
                            onClick={handleStopWatch}
                            tooltip={{
                                label: 'Stop watching this folder. New files will no longer be uploaded automatically.',
                                multiline: true,
                                openDelay: 300,
                                w: 280,
                            }}
                            variant="filled"
                        >
                            Stop Watching
                        </Button>
                    )}
                </Group>
            )}

            {progress && watching && (
                <Stack gap="xs">
                    {progress.phase === 'idle' && (
                        <Text c="dimmed" size="sm">
                            Watching for new files...
                        </Text>
                    )}
                    {progress.phase === 'scanning' && (
                        <Text c="dimmed" size="sm">
                            Scanning directory...
                        </Text>
                    )}
                    {progress.phase === 'uploading' && (
                        <Text size="sm">
                            Uploading {progress.uploaded}/{progress.total}: {progress.currentFile}
                        </Text>
                    )}
                    {progress.phase === 'paused' && (
                        <Text c="dimmed" data-testid="watch-paused" size="sm">
                            Waiting for your download to finish. Uploaded {progress.uploaded} of{' '}
                            {progress.total} so far.
                        </Text>
                    )}
                    {progress.phase === 'error' &&
                        (progress.storageFull ? (
                            <Stack align="flex-start" data-testid="watch-storage-full" gap="xs">
                                <Text c="yellow" size="sm">
                                    {progress.storageFull} Uploading carries on by itself once
                                    there’s room.
                                </Text>
                                <MoreStorageButton size="xs" variant="filled" />
                            </Stack>
                        ) : progress.offline ? (
                            <Text c="yellow" data-testid="watch-offline" size="sm">
                                Can’t reach Sub-box. Check your internet connection. Uploading
                                carries on by itself when it’s back.
                            </Text>
                        ) : (
                            <Text c="red" size="sm">
                                {progress.currentFile
                                    ? `Couldn’t upload ${progress.currentFile}: ${progress.reason ?? 'it couldn’t be read or sent'}. Sub-box will try it again.`
                                    : 'Something went wrong while checking the folder. Sub-box will try again.'}
                            </Text>
                        ))}
                    {progress.incompleteFiles && progress.incompleteFiles.length > 0 && (
                        <Text c="yellow" data-testid="watch-incomplete" size="sm">
                            {progress.incompleteFiles.length === 1
                                ? '1 file looks only partly downloaded. It will be uploaded once it is complete: '
                                : `${progress.incompleteFiles.length} files look only partly downloaded. They will be uploaded once they are complete: `}
                            {progress.incompleteFiles.join(', ')}
                        </Text>
                    )}
                    {/* Not a phase — an unreadable file stays in the folder and is
                        re-detected every pass, so this shows under any phase. */}
                    {progress.skippedFiles && progress.skippedFiles.length > 0 && (
                        <Text c="yellow" size="sm">
                            {progress.skippedFiles.length} file
                            {progress.skippedFiles.length === 1 ? '' : 's'} could not be read and
                            {progress.skippedFiles.length === 1 ? ' was' : ' were'} not uploaded:{' '}
                            {progress.skippedFiles.join(', ')}
                        </Text>
                    )}
                </Stack>
            )}

            {!isElectron() && (
                <SyncDesktopOnly>
                    Watch directory is only available in the desktop app.
                </SyncDesktopOnly>
            )}
        </Stack>
    );
};
