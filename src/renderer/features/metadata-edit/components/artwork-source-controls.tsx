import { DragEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './artwork-editor.module.css';

import { ArtworkSource } from '/@/renderer/api/pymix/pymix-controller';
import {
    ACCEPTED_IMAGE_TYPES,
    isTypingTarget,
    sourceFromClipboard,
    sourceFromClipboardData,
    sourceFromDrop,
    sourceFromFile,
    sourceFromUrl,
    SourceOrError,
} from '/@/renderer/features/metadata-edit/utils/artwork-source';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';

// The ways to give a cover, shared by Get Info's artwork section and "Set album
// artwork…": Upload…, Paste (button or Ctrl/Cmd+V), From URL, and a drop onto the cover
// box (`useArtworkDrop`).

interface ArtworkSourceControlsProps {
    disabled?: boolean;
    /** Extra buttons on the same row (Remove). */
    extra?: ReactNode;
    onError: (message: string) => void;
    onSource: (source: ArtworkSource) => void;
}

export const ArtworkSourceControls = ({
    disabled,
    extra,
    onError,
    onSource,
}: ArtworkSourceControlsProps) => {
    const { t } = useTranslation();
    const fileInput = useRef<HTMLInputElement>(null);
    const [urlOpen, setUrlOpen] = useState(false);
    const [url, setUrl] = useState('');

    const take = useCallback(
        (result: null | SourceOrError) => {
            if (!result) return;
            if ('error' in result) onError(result.error);
            else onSource(result.source);
        },
        [onError, onSource],
    );

    // Ctrl/Cmd+V anywhere while this is on screen, unless the user is typing in a field.
    useEffect(() => {
        if (disabled) return undefined;
        const onPaste = (event: ClipboardEvent) => {
            if (isTypingTarget(event.target)) return;
            const result = sourceFromClipboardData(event.clipboardData);
            if (!result) return;
            event.preventDefault();
            take(result);
        };
        document.addEventListener('paste', onPaste);
        return () => document.removeEventListener('paste', onPaste);
    }, [disabled, take]);

    const submitUrl = () => {
        const result = sourceFromUrl(url);
        take(result);
        if ('source' in result) {
            setUrl('');
            setUrlOpen(false);
        }
    };

    return (
        <Stack gap="xs">
            <input
                accept={ACCEPTED_IMAGE_TYPES.join(',')}
                className={styles['hidden-input']}
                onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (file) take(sourceFromFile(file, file.name));
                }}
                ref={fileInput}
                type="file"
            />
            <Group gap="xs">
                <Button
                    disabled={disabled}
                    leftSection={<Icon icon="upload" />}
                    onClick={() => fileInput.current?.click()}
                    size="compact-sm"
                >
                    {t('page.artworkEdit.upload')}
                </Button>
                <Button
                    disabled={disabled}
                    leftSection={<Icon icon="clipboardCopy" />}
                    onClick={async () => take(await sourceFromClipboard())}
                    size="compact-sm"
                    tooltip={{ label: t('page.artworkEdit.pasteHint') }}
                >
                    {t('page.artworkEdit.paste')}
                </Button>
                <Button
                    disabled={disabled}
                    leftSection={<Icon icon="externalLink" />}
                    onClick={() => setUrlOpen((open) => !open)}
                    size="compact-sm"
                    variant={urlOpen ? 'filled' : 'default'}
                >
                    {t('page.artworkEdit.fromUrl')}
                </Button>
                {extra}
            </Group>
            {urlOpen && (
                <Group gap="xs" wrap="nowrap">
                    <TextInput
                        autoFocus
                        disabled={disabled}
                        onChange={(e) => setUrl(e.currentTarget.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') submitUrl();
                            if (e.key === 'Escape') {
                                e.stopPropagation();
                                setUrlOpen(false);
                            }
                        }}
                        placeholder="https://…"
                        size="xs"
                        style={{ flex: 1 }}
                        value={url}
                    />
                    <Button
                        disabled={disabled || !url.trim()}
                        onClick={submitUrl}
                        size="compact-sm"
                        variant="filled"
                    >
                        {t('page.artworkEdit.useUrl')}
                    </Button>
                </Group>
            )}
        </Stack>
    );
};

/** Drop handlers for the cover box: a file, or an image dragged from a web page. */
export const useArtworkDrop = (args: {
    disabled?: boolean;
    onError: (message: string) => void;
    onSource: (source: ArtworkSource) => void;
}) => {
    const { disabled, onError, onSource } = args;
    const [dragOver, setDragOver] = useState(false);

    return {
        dragOver,
        props: {
            'data-drag-over': dragOver || undefined,
            onDragLeave: () => setDragOver(false),
            onDragOver: (e: DragEvent<HTMLDivElement>) => {
                if (disabled) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                setDragOver(true);
            },
            onDrop: (e: DragEvent<HTMLDivElement>) => {
                setDragOver(false);
                if (disabled) return;
                e.preventDefault();
                const result = sourceFromDrop(e.dataTransfer);
                if (!result) return;
                if ('error' in result) onError(result.error);
                else onSource(result.source);
            },
        },
    };
};
