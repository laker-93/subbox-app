import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './artwork-editor.module.css';

import { ArtworkSource, isUploadForbidden } from '/@/renderer/api/pymix/pymix-controller';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { ArtworkHistory } from '/@/renderer/features/metadata-edit/components/artwork-history';
import {
    ArtworkSourceControls,
    useArtworkDrop,
} from '/@/renderer/features/metadata-edit/components/artwork-source-controls';
import { FindArtworkPanel } from '/@/renderer/features/metadata-edit/components/find-artwork-panel';
import {
    useArtworkBlobUrl,
    useArtworkEdit,
    useTrackArtwork,
} from '/@/renderer/features/metadata-edit/hooks/use-artwork';
import { artworkSourceLabel } from '/@/renderer/features/metadata-edit/utils/artwork-labels';
import { formatSizeString } from '/@/renderer/utils';
import { formatDateRelative } from '/@/renderer/utils/format';
import { ArtworkInfo } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem, Song } from '/@/shared/types/domain-types';

// Subbox-only: Get Info's Artwork section (subbox-app#379, design-metadata-editing.md
// §5.1). The prep view is meant to show the same component later.
//
// Every action writes at once (no Save step): each write is recorded by pymix and can be
// reverted from History, which is the safety net instead of a confirm dialog.

export const errorMessage = (error: unknown, t: (key: string) => string) => {
    if (isUploadForbidden(error)) return t('page.artworkEdit.errorForbidden');
    return error instanceof Error ? error.message : t('page.artworkEdit.errorGeneric');
};

const describe = (info: ArtworkInfo) => {
    const parts: string[] = [];
    if (info.width && info.height) parts.push(`${info.width}×${info.height}`);
    if (info.mime) parts.push(info.mime.replace('image/', '').toUpperCase());
    if (info.bytes) parts.push(formatSizeString(info.bytes));
    return parts.join(' · ');
};

const Cover = ({ info, song }: { info: ArtworkInfo | null | undefined; song: Song }) => {
    const { t } = useTranslation();
    // pymix's copy of the current image when it has one (any image an edit wrote): it's
    // right straight after an edit, before Navidrome has rescanned the file.
    const blob = useArtworkBlobUrl(info?.has_art ? info.sha256 : null);
    const navidromeUrl = useItemImageUrl({
        id: song.imageId,
        itemType: LibraryItem.SONG,
        size: 300,
    });

    if (info && !info.has_art) {
        return (
            <Stack align="center" gap={4}>
                <Icon icon="emptySongImage" size="xl" />
                <Text isMuted size="xs">
                    {t('page.artworkEdit.noArtwork')}
                </Text>
            </Stack>
        );
    }

    const src = blob.url || (blob.isLoading ? null : navidromeUrl);
    return src ? <img alt="" src={src} /> : null;
};

export const ArtworkEditor = ({ song }: { song: Song }) => {
    const { t } = useTranslation();
    const subboxId = subboxIdOf(song);

    if (!subboxId) {
        return (
            <Text isMuted size="sm">
                {t('page.artworkEdit.noSubboxId')}
            </Text>
        );
    }

    return <TrackArtworkEditor song={song} subboxId={subboxId} />;
};

const TrackArtworkEditor = ({ song, subboxId }: { song: Song; subboxId: string }) => {
    const { t } = useTranslation();
    const artwork = useTrackArtwork(subboxId);
    const { applyCandidate, revert, write } = useArtworkEdit(song, subboxId);
    const [error, setError] = useState<null | string>(null);
    const [notice, setNotice] = useState<null | string>(null);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [findOpen, setFindOpen] = useState(false);
    // pymix only lets an uploader session write (pymix#393); the public demo login can
    // look but not edit. Any other read-only account gets the 403 as a message.
    const readOnly = useIsDemoSession();

    const busy = write.isPending || revert.isPending || applyCandidate.isPending;
    const info = artwork.data;

    const apply = useCallback(
        (source: ArtworkSource) => {
            setError(null);
            setNotice(null);
            write.mutate(source, {
                onError: (err) => setError(errorMessage(err, t)),
                onSuccess: (data) => {
                    if (data.result.outcome === 'failed') {
                        setError(data.result.reason || t('page.artworkEdit.errorGeneric'));
                    } else if (data.result.outcome === 'unchanged') {
                        setNotice(t('page.artworkEdit.unchanged'));
                    } else {
                        setNotice(t('page.artworkEdit.saved'));
                    }
                },
            });
        },
        [t, write],
    );

    const drop = useArtworkDrop({ disabled: busy || readOnly, onError: setError, onSource: apply });

    if (artwork.isSuccess && !info) {
        return (
            <Text isMuted size="sm">
                {t('page.artworkEdit.notInLibrary')}
            </Text>
        );
    }

    const lastEdit = info?.last_edit;

    return (
        <Stack gap="sm">
            <Group align="flex-start" gap="md" wrap="nowrap">
                <div className={styles.cover} {...drop.props}>
                    {artwork.isLoading ? <Spinner /> : <Cover info={info} song={song} />}
                    {busy && (
                        <div className={styles['cover-busy']}>
                            <Spinner />
                        </div>
                    )}
                </div>
                <Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
                    {info?.has_art && <Text size="sm">{describe(info)}</Text>}
                    {info && (
                        <Text isMuted size="xs">
                            {lastEdit
                                ? `${artworkSourceLabel(lastEdit.source, t, lastEdit.provenance as null | Record<string, unknown> | undefined)} · ${formatDateRelative(lastEdit.created_at)}`
                                : t('page.artworkEdit.sourceFile')}
                        </Text>
                    )}
                    {readOnly ? (
                        <Text isMuted size="sm">
                            {t('page.artworkEdit.errorForbidden')}
                        </Text>
                    ) : (
                        <ArtworkSourceControls
                            disabled={busy || !info}
                            extra={
                                <Button
                                    disabled={busy || !info?.has_art}
                                    leftSection={<Icon icon="delete" />}
                                    onClick={() => apply({ kind: 'remove' })}
                                    size="compact-sm"
                                >
                                    {t('page.artworkEdit.remove')}
                                </Button>
                            }
                            onError={setError}
                            onSource={apply}
                        />
                    )}
                    {!readOnly && (
                        <Text isMuted size="xs">
                            {t('page.artworkEdit.dropHint')}
                        </Text>
                    )}
                    {error && (
                        <Text c="var(--theme-colors-state-error)" size="sm">
                            {error}
                        </Text>
                    )}
                    {notice && !error && (
                        <Text isMuted size="sm">
                            {notice}
                        </Text>
                    )}
                </Stack>
            </Group>
            {findOpen && (
                <FindArtworkPanel
                    busy={busy}
                    onUse={(args) =>
                        new Promise((resolve) => {
                            setError(null);
                            setNotice(null);
                            applyCandidate.mutate(args, {
                                onError: (err) => resolve(errorMessage(err, t)),
                                onSuccess: (data) => {
                                    const r = data.results[0];
                                    if (r?.outcome === 'failed') {
                                        resolve(r.reason || t('page.artworkEdit.errorGeneric'));
                                        return;
                                    }
                                    setNotice(
                                        r?.outcome === 'unchanged'
                                            ? t('page.artworkEdit.unchanged')
                                            : t('page.artworkEdit.saved'),
                                    );
                                    resolve(null);
                                },
                            });
                        })
                    }
                    subboxId={subboxId}
                />
            )}
            <Group>
                {!readOnly && (
                    <Button
                        disabled={!info}
                        leftSection={<Icon icon={findOpen ? 'arrowUpS' : 'search'} />}
                        onClick={() => setFindOpen((open) => !open)}
                        size="compact-sm"
                        variant="subtle"
                    >
                        {t('page.artworkReview.findArtwork')}
                    </Button>
                )}
                <Button
                    leftSection={<Icon icon={historyOpen ? 'arrowUpS' : 'arrowDownS'} />}
                    onClick={() => setHistoryOpen((open) => !open)}
                    size="compact-sm"
                    variant="subtle"
                >
                    {t('page.artworkEdit.history')}
                </Button>
            </Group>
            {historyOpen && (
                <ArtworkHistory
                    busy={busy}
                    onRevert={(editId) =>
                        new Promise((resolve) => {
                            setError(null);
                            setNotice(null);
                            revert.mutate(editId, {
                                onError: (err) => resolve(errorMessage(err, t)),
                                onSuccess: (data) => {
                                    const r = data.results.find((x) => x.edit_id === editId);
                                    if (!r || r.outcome === 'reverted') {
                                        setNotice(t('page.artworkEdit.reverted'));
                                        resolve(null);
                                    } else {
                                        const message =
                                            r.outcome === 'refused'
                                                ? t('page.artworkEdit.revertRefused')
                                                : t('page.artworkEdit.revertFailed');
                                        resolve(r.reason ? `${message} (${r.reason})` : message);
                                    }
                                },
                            });
                        })
                    }
                    readOnly={readOnly}
                    subboxId={subboxId}
                />
            )}
        </Stack>
    );
};
