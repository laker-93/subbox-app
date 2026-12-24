import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DjWaveform } from '/@/renderer/features/dj/components/dj-waveform';
import { useDjPeaks } from '/@/renderer/features/dj/hooks/use-dj-peaks';
import { usePrepAudio } from '/@/renderer/features/dj/hooks/use-prep-audio';
import { useTrackDj } from '/@/renderer/features/dj/hooks/use-track-dj';
import {
    CHECK_GRID,
    GridCheckCallout,
} from '/@/renderer/features/dj/recipes/components/grid-check-callout';
import { SamplePlayer } from '/@/renderer/features/dj/recipes/components/sample-player';
import { useRecipePreview } from '/@/renderer/features/dj/recipes/hooks/use-recipes';
import {
    codecOf,
    currentEngine,
    TrackOffsetContext,
} from '/@/renderer/features/dj/utils/dj-offset';
import { rawStreamUrl } from '/@/renderer/features/dj/utils/raw-stream';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useCurrentServerId } from '/@/renderer/store';
import { RecipeBody, RecipePreviewTrack } from '/@/shared/api/pymix/pymix-types';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';

// Subbox-only: the recipe page's sample track: the user's own track with the recipe's cues
// drawn on it as they'd land, and playable, before anything is saved or written.

const label = (song: Song) => [song.artistName, song.name].filter(Boolean).join(' — ');

export const RecipeSample = ({
    body,
    onChange,
    onCheckGrid,
    preview,
    song,
}: {
    body: RecipeBody;
    onChange: (song: Song) => void;
    /** Go and check the sample's grid; absent when this user can't. */
    onCheckGrid?: () => void;
    preview: null | RecipePreviewTrack | undefined;
    song: null | Song;
}) => {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const [search, setSearch] = useState('');
    const [term] = useDebouncedValue(search, 250);
    const found = useQuery({
        ...songsQueries.list({
            query: {
                limit: 30,
                searchTerm: song && term === label(song) ? '' : term,
                sortBy: SongListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId,
        }),
        placeholderData: (previous) => previous,
    });
    const options = useMemo(() => {
        const songs = (found.data?.items ?? []).filter((s) => subboxIdOf(s));
        return song && !songs.some((s) => s.id === song.id) ? [song, ...songs] : songs;
    }, [found.data?.items, song]);

    // Nothing playing and nothing handed over: start on the first track the recipe does
    // something to, so the page doesn't open on one with no grid.
    const candidates = useMemo(
        () => (song ? [] : options.map(subboxIdOf).filter((id): id is string => Boolean(id))),
        [options, song],
    );
    const trial = useRecipePreview({ body: song ? null : body, subboxIds: candidates });
    useEffect(() => {
        if (song || !options.length || trial.isPending) return;
        const id = trial.data?.find((track) => track.changed)?.subbox_id;
        onChange(options.find((s) => subboxIdOf(s) === id) ?? options[0]);
    }, [onChange, options, song, trial.data, trial.isPending]);

    const subboxId = subboxIdOf(song);
    const dj = useTrackDj(subboxId).data;
    const request = useMemo(() => (song && subboxId ? { song, subboxId } : null), [song, subboxId]);
    const peaks = useDjPeaks(request);
    const src = useMemo(() => (song ? rawStreamUrl(song) : null), [song]);
    const audio = usePrepAudio(src, codecOf(song?.container));

    const cuedata = preview?.cuedata ?? dj?.cuedata;
    const context: TrackOffsetContext = useMemo(
        () => ({
            clockOffsetsMs: dj?.clock_offsets_ms,
            codec: codecOf(song?.container),
            editClock: cuedata?.edit_clock,
            engine: currentEngine(),
            mp3Tag: peaks.peaks?.mp3Tag,
            sampleRate: song?.sampleRate,
            sourceApp: dj?.source_app,
        }),
        [
            cuedata?.edit_clock,
            dj?.clock_offsets_ms,
            dj?.source_app,
            peaks.peaks?.mp3Tag,
            song?.container,
            song?.sampleRate,
        ],
    );

    return (
        <Stack gap="xs">
            <Select
                data={options.map((s) => ({ label: label(s), value: s.id }))}
                // The server has already searched.
                filter={({ options: all }) => all}
                label={t('page.autoCues.sample')}
                onChange={(id) => {
                    const next = options.find((s) => s.id === id);
                    if (!next) return;
                    onChange(next);
                    // So space plays it, rather than typing in the search.
                    if (document.activeElement instanceof HTMLElement) {
                        document.activeElement.blur();
                    }
                }}
                onKeyDown={(e) => e.stopPropagation()}
                onSearchChange={setSearch}
                searchable
                value={song?.id ?? null}
            />
            {onCheckGrid && preview?.skipped.some((s) => s.reason === CHECK_GRID) && (
                <GridCheckCallout onCheck={onCheckGrid} />
            )}
            {song ? (
                <>
                    <DjWaveform
                        cuedata={cuedata}
                        detailHeight={110}
                        durationSeconds={(song.duration ?? 0) / 1000}
                        error={peaks.status === 'error' ? t('page.djPrep.waveformFailed') : null}
                        isPlaying={audio.isPlaying}
                        offset={context}
                        onSeek={audio.seek}
                        peaks={peaks.peaks}
                        position={audio.position}
                        readPosition={audio.readPosition}
                    />
                    <SamplePlayer audio={audio} context={context} cuedata={cuedata} song={song} />
                </>
            ) : (
                found.isSuccess && (
                    <Text isMuted size="sm">
                        {t('page.autoCues.noSample')}
                    </Text>
                )
            )}
        </Stack>
    );
};
