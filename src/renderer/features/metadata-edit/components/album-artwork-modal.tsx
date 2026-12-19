import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './artwork-editor.module.css';

import { ArtworkSource, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import {
    coverVersionFor,
    refreshCoversAfterEdit,
} from '/@/renderer/features/metadata-edit/artwork-refresh';
import { errorMessage } from '/@/renderer/features/metadata-edit/components/artwork-editor';
import {
    ArtworkSourceControls,
    useArtworkDrop,
} from '/@/renderer/features/metadata-edit/components/artwork-source-controls';
import { getAlbumSongsById } from '/@/renderer/features/player/utils';
import { useCurrentServerId } from '/@/renderer/store';
import { TracksArtworkWritten } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { closeAllModals } from '/@/shared/components/modal/modal';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { Album, Song } from '/@/shared/types/domain-types';

// Subbox-only: "Set album artwork…" (subbox-app#379, design-metadata-editing.md §5.1), and
// the track table's multi-select "Set artwork…" (#380, §5.2), which is the same modal over
// the selected tracks.
// One image (or none) for every track of an album, in one POST /tracks/artwork: one write
// lock and one rescan on the server, and one batch, so Undo reverts it as a unit.
//
// Unlike Get Info, this asks before writing: it replaces the cover of every track at
// once, and most DJ "albums" are one track, so the count is worth seeing first.

/** pymix's per-call cap on `subbox_ids`. */
const MAX_BATCH = 500;

const SourcePreview = ({ source }: { source: ArtworkSource }) => {
    const { t } = useTranslation();
    const [url, setUrl] = useState<null | string>(null);
    useEffect(() => {
        if (source.kind === 'file') {
            const objectUrl = URL.createObjectURL(source.file);
            setUrl(objectUrl);
            return () => URL.revokeObjectURL(objectUrl);
        }
        setUrl(source.kind === 'url' ? source.url : null);
        return undefined;
    }, [source]);

    if (source.kind === 'remove') {
        return (
            <Text isMuted size="xs">
                {t('page.artworkEdit.noArtwork')}
            </Text>
        );
    }
    // A URL is previewed straight from its host; pymix fetches it again on apply and
    // may still refuse it (not an image, private address, too large).
    return url ? <img alt="" referrerPolicy="no-referrer" src={url} /> : null;
};

const Summary = ({ result }: { result: TracksArtworkWritten }) => {
    const { t } = useTranslation();
    const count = (o: string) => result.results.filter((r) => r.outcome === o).length;
    const failed = result.results.filter((r) => r.outcome === 'failed');
    return (
        <Stack gap={4}>
            <Text size="sm">
                {t('page.artworkEdit.albumResult', {
                    failed: failed.length,
                    unchanged: count('unchanged'),
                    written: count('written'),
                })}
            </Text>
            {failed.slice(0, 5).map((r) => (
                <Text c="var(--theme-colors-state-error)" key={r.subbox_id} size="xs">
                    {r.reason || t('page.artworkEdit.errorGeneric')}
                </Text>
            ))}
        </Stack>
    );
};

export const AlbumArtworkModal = ({ album }: { album: Album }) => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const songs = useQuery({
        queryFn: async () =>
            (await getAlbumSongsById({ id: [album.id], queryClient, serverId })).items,
        queryKey: [serverId, 'artwork', 'albumSongs', album.id],
    });

    if (songs.isLoading) return <Spinner />;
    return <TracksArtworkModal kind="album" songs={songs.data ?? []} />;
};

/**
 * One image (or none) for the given tracks: an album's ("Set album artwork…") or a table
 * selection's ("Set artwork…", #380). Same write, same one batch, same Undo.
 */
export const TracksArtworkModal = ({
    kind,
    songs,
}: {
    kind: 'album' | 'tracks';
    songs: Song[];
}) => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const [source, setSource] = useState<ArtworkSource | null>(null);
    const [error, setError] = useState<null | string>(null);
    const [result, setResult] = useState<null | TracksArtworkWritten>(null);
    const [undone, setUndone] = useState(false);
    const tagged = useMemo(
        () =>
            songs
                .map((song) => ({ song, subboxId: subboxIdOf(song) }))
                .filter((x): x is { song: Song; subboxId: string } => Boolean(x.subboxId)),
        [songs],
    );
    const untagged = songs.length - tagged.length;
    const tooMany = tagged.length > MAX_BATCH;

    const refresh = (version: string) =>
        void refreshCoversAfterEdit({
            queryClient,
            serverId,
            targets: tagged.map(({ song }) => ({
                albumId: song.albumId,
                songId: song.id,
                updatedAt: song.updatedAt,
            })),
            version,
        });

    const apply = useMutation({
        mutationFn: (src: ArtworkSource) =>
            PymixController.setTracksArtwork({
                baseUrl: urlConfig.pymix,
                source: src,
                subboxIds: tagged.map((x) => x.subboxId),
            }),
        onError: (err) => setError(errorMessage(err, t)),
        onSuccess: (data) => {
            setResult(data);
            // The Health page's missing-artwork count may have changed (#380).
            void queryClient.invalidateQueries({ queryKey: queryKeys.artwork.health(serverId) });
            const written = data.results.filter((r) => r.outcome === 'written');
            if (written.length) {
                // One image for every track, so any written track's hash names it. An
                // older pymix sends none (and a removal has none): fall back to the batch.
                const sha = written.find((r) => r.sha256)?.sha256;
                refresh(sha ? coverVersionFor(sha) : coverVersionFor(data.batch_id));
            }
            for (const { subboxId } of tagged) {
                queryClient.invalidateQueries({
                    queryKey: queryKeys.artwork.track(serverId, subboxId),
                });
                queryClient.invalidateQueries({
                    queryKey: queryKeys.artwork.edits(serverId, subboxId),
                });
            }
        },
    });

    const undo = useMutation({
        mutationFn: (batchId: string) =>
            PymixController.revertEdits({ baseUrl: urlConfig.pymix, body: { batch_id: batchId } }),
        onError: (err) => setError(errorMessage(err, t)),
        onSuccess: (data) => {
            setUndone(true);
            const refused = data.results.filter((r) => r.outcome !== 'reverted');
            if (refused.length) {
                setError(
                    t('page.artworkEdit.undoPartial', { count: refused.length }) +
                        (refused[0]?.reason ? ` (${refused[0].reason})` : ''),
                );
            }
            if (data.results.some((r) => r.outcome === 'reverted')) {
                refresh(coverVersionFor(data.batch_id || `undo-${Date.now()}`));
            }
            for (const { subboxId } of tagged) {
                queryClient.invalidateQueries({
                    queryKey: queryKeys.artwork.track(serverId, subboxId),
                });
                queryClient.invalidateQueries({
                    queryKey: queryKeys.artwork.edits(serverId, subboxId),
                });
            }
        },
    });

    const busy = apply.isPending || undo.isPending;
    const pick = (src: ArtworkSource) => {
        setError(null);
        setSource(src);
    };
    const drop = useArtworkDrop({
        disabled: busy || Boolean(result),
        onError: setError,
        onSource: pick,
    });

    if (result) {
        return (
            <Stack gap="md">
                <Summary result={result} />
                {error && (
                    <Text c="var(--theme-colors-state-error)" size="sm">
                        {error}
                    </Text>
                )}
                <Text isMuted size="xs">
                    {undone ? t('page.artworkEdit.undone') : t('page.artworkEdit.saved')}
                </Text>
                <Group justify="flex-end">
                    {!undone && result.results.some((r) => r.outcome === 'written') && (
                        <Button
                            leftSection={<Icon icon="undo" />}
                            loading={undo.isPending}
                            onClick={() => undo.mutate(result.batch_id)}
                        >
                            {t('page.artworkEdit.undo')}
                        </Button>
                    )}
                    <Button onClick={() => closeAllModals()} variant="filled">
                        {t('common.close', { postProcess: 'titleCase' })}
                    </Button>
                </Group>
            </Stack>
        );
    }

    return (
        <Stack gap="md">
            <Text size="sm">
                {kind === 'album'
                    ? t('page.artworkEdit.albumIntro', { count: tagged.length })
                    : t('page.artworkEdit.tracksIntro', { count: tagged.length })}
                {untagged > 0 && ` ${t('page.artworkEdit.albumUntagged', { count: untagged })}`}
            </Text>
            {tooMany && (
                <Text c="var(--theme-colors-state-error)" size="sm">
                    {kind === 'album'
                        ? t('page.artworkEdit.albumTooMany', { max: MAX_BATCH })
                        : t('page.artworkEdit.tracksTooMany', { max: MAX_BATCH })}
                </Text>
            )}
            <Group align="flex-start" gap="md" wrap="nowrap">
                <div className={styles.cover} {...drop.props}>
                    {source ? (
                        <SourcePreview source={source} />
                    ) : (
                        <Text isMuted px="xs" size="xs" ta="center">
                            {t('page.artworkEdit.dropHint')}
                        </Text>
                    )}
                    {busy && (
                        <div className={styles['cover-busy']}>
                            <Spinner />
                        </div>
                    )}
                </div>
                <Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
                    <ArtworkSourceControls
                        disabled={busy || !tagged.length || tooMany}
                        extra={
                            <Button
                                disabled={busy || !tagged.length || tooMany}
                                leftSection={<Icon icon="delete" />}
                                onClick={() => pick({ kind: 'remove' })}
                                size="compact-sm"
                            >
                                {t('page.artworkEdit.remove')}
                            </Button>
                        }
                        onError={setError}
                        onSource={pick}
                    />
                    {error && (
                        <Text c="var(--theme-colors-state-error)" size="sm">
                            {error}
                        </Text>
                    )}
                </Stack>
            </Group>
            <Group justify="flex-end">
                <Button onClick={() => closeAllModals()} variant="default">
                    {t('common.cancel', { postProcess: 'titleCase' })}
                </Button>
                <Button
                    disabled={!source || !tagged.length || tooMany}
                    loading={apply.isPending}
                    onClick={() => source && apply.mutate(source)}
                    variant="filled"
                >
                    {source?.kind === 'remove'
                        ? t('page.artworkEdit.albumApplyRemove', { count: tagged.length })
                        : t('page.artworkEdit.albumApply', { count: tagged.length })}
                </Button>
            </Group>
        </Stack>
    );
};
