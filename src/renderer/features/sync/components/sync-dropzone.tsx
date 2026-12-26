import { type DragEvent, useCallback, useRef, useState } from 'react';

import {
    cancelDropRun,
    isDropRunActive,
    startDropUpload,
    useDropRun,
} from '/@/renderer/features/sync/store/drop-upload-store';
import {
    type CollectedDrop,
    collectFromDataTransfer,
    collectFromFileList,
} from '/@/renderer/features/sync/utils/collect-dropped-files';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { AUDIO_FILE_EXTENSIONS } from '/@/shared/constants/audio-extensions';

const ACCEPT = AUDIO_FILE_EXTENSIONS.map((ext) => `.${ext}`).join(',');
/**
 * Drop files or a folder, or pick them, and they upload into the library (#293).
 *
 * The one way in that works in the web player as well as the desktop app, and that
 * needs no Rekordbox, Serato or folder to watch. Sync → Upload's "Files" source: a drop is an
 * upload job like the others, and its page follows it (#119), so this is only the target.
 */
export const SyncDropzone = () => {
    const run = useDropRun();
    const active = isDropRunActive(run);
    const [dragging, setDragging] = useState(false);
    const [collecting, setCollecting] = useState(false);
    const fileInput = useRef<HTMLInputElement>(null);
    const folderInput = useRef<HTMLInputElement>(null);

    const start = useCallback((collected: CollectedDrop) => {
        void startDropUpload(collected.files, collected.skipped);
    }, []);

    const onDrop = useCallback(
        async (e: DragEvent<HTMLDivElement>) => {
            e.preventDefault();
            setDragging(false);
            if (active) return;
            setCollecting(true);
            try {
                start(await collectFromDataTransfer(e.dataTransfer));
            } finally {
                setCollecting(false);
            }
        },
        [active, start],
    );

    const onDragOver = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = active ? 'none' : 'copy';
        if (!active) setDragging(true);
    };

    const onPicked = (input: HTMLInputElement | null) => {
        if (!input) return;
        const collected = collectFromFileList(input.files);
        // Cleared so picking the same files again still fires a change.
        input.value = '';
        start(collected);
    };

    return (
        <Stack gap="sm">
            <Text c="dimmed" size="xs">
                Sub-box tags the copy it keeps; the files on this device aren’t changed, so if you
                later upload the same tracks from Rekordbox or Serato they may show up twice.
            </Text>

            <div
                data-testid="sync-dropzone"
                onDragLeave={() => setDragging(false)}
                onDragOver={onDragOver}
                onDrop={onDrop}
                style={{
                    alignItems: 'center',
                    background: dragging ? 'var(--theme-colors-surface)' : undefined,
                    border: `2px dashed ${dragging ? 'var(--theme-colors-primary)' : 'var(--theme-colors-border)'}`,
                    borderRadius: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    opacity: active ? 0.6 : 1,
                    padding: '24px 16px',
                    textAlign: 'center',
                }}
            >
                {collecting ? <Spinner /> : <Icon icon="upload" size="2rem" />}
                <Text size="sm">
                    {active ? 'An upload is running' : 'Drop audio files or a folder here'}
                </Text>
                <Group gap="xs" justify="center">
                    <Button
                        disabled={active}
                        onClick={() => fileInput.current?.click()}
                        size="xs"
                        variant="default"
                    >
                        Choose Files
                    </Button>
                    <Button
                        disabled={active}
                        onClick={() => folderInput.current?.click()}
                        size="xs"
                        variant="subtle"
                    >
                        Choose Folder
                    </Button>
                </Group>
                <Text c="dimmed" size="xs">
                    {AUDIO_FILE_EXTENSIONS.join(', ')}
                </Text>
                <input
                    accept={ACCEPT}
                    data-testid="sync-dropzone-files"
                    hidden
                    multiple
                    onChange={(e) => onPicked(e.currentTarget)}
                    ref={fileInput}
                    type="file"
                />
                <input
                    data-testid="sync-dropzone-folder"
                    hidden
                    onChange={(e) => onPicked(e.currentTarget)}
                    ref={folderInput}
                    type="file"
                    // Not in React's input typings, but every engine we ship to has it.
                    {...({ webkitdirectory: '' } as object)}
                />
            </div>

            {/* Only a drop that never got a page of its own says why here. */}
            {run && !run.uploadId && run.error && (
                <Text c="red" size="sm">
                    {run.error}
                </Text>
            )}
            {active && (
                <Group>
                    <Button onClick={cancelDropRun} size="xs" variant="subtle">
                        Stop sending
                    </Button>
                </Group>
            )}
        </Stack>
    );
};
