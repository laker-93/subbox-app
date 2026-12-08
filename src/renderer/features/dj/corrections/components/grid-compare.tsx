import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DjWaveform } from '/@/renderer/features/dj/components/dj-waveform';
import { useGridClicks } from '/@/renderer/features/dj/corrections/hooks/use-grid-clicks';
import { useDjPeaks } from '/@/renderer/features/dj/hooks/use-dj-peaks';
import { usePrepAudio } from '/@/renderer/features/dj/hooks/use-prep-audio';
import { djMarks } from '/@/renderer/features/dj/utils/dj-marks';
import {
    codecOf,
    currentEngine,
    DjApp,
    TrackOffsetContext,
} from '/@/renderer/features/dj/utils/dj-offset';
import { rawStreamUrl } from '/@/renderer/features/dj/utils/raw-stream';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useCurrentServerId } from '/@/renderer/store';
import { DjCuedata, DjGridAnchor, GridCorrection } from '/@/shared/api/pymix/pymix-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Group } from '/@/shared/components/group/group';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { SongListSort, SortOrder } from '/@/shared/types/domain-types';

// Subbox-only: a correction's before and after grids over the track's waveform, with a
// click track on either, to hear which one sits on the music (subbox-workspace#119).

type Listen = 'after' | 'before' | 'off';

const gridOnly = (
    anchors: DjGridAnchor[] | null | undefined,
    clock: DjApp,
    origin: string,
): DjCuedata | null =>
    anchors?.length
        ? {
              beatgrid: anchors,
              beatgrid_meta: { origin },
              cues: [],
              // An analysis grid's positions are in the clock it was written in.
              edit_clock: origin === 'analysis' ? clock : undefined,
              loops: [],
              memory: [],
          }
        : null;

export const GridCompare = ({ item }: { item: GridCorrection }) => {
    const { t } = useTranslation();
    const serverId = useCurrentServerId();
    const clock: DjApp = item.clock === 'serato' ? 'serato' : 'rekordbox';

    const songQuery = useQuery(
        songsQueries.list({
            query: {
                _custom: { subboxid: item.subbox_id },
                limit: 1,
                sortBy: SongListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: serverId ?? '',
        }),
    );
    const song = songQuery.data?.items[0] ?? null;
    const peaksRequest = useMemo(
        () => (song ? { song, subboxId: item.subbox_id } : null),
        [item.subbox_id, song],
    );
    const peaks = useDjPeaks(peaksRequest);
    const audio = usePrepAudio(useMemo(() => (song ? rawStreamUrl(song) : null), [song]));
    // Pause when the panel closes.
    const { pause } = audio;
    useEffect(() => () => pause(), [pause]);

    const context: TrackOffsetContext = useMemo(
        () => ({
            codec: codecOf(song?.container),
            editClock: clock,
            engine: currentEngine(),
            mp3Tag: peaks.peaks?.mp3Tag,
            sampleRate: song?.sampleRate,
            sourceApp: clock,
        }),
        [clock, peaks.peaks?.mp3Tag, song?.container, song?.sampleRate],
    );
    const before = useMemo(
        () => gridOnly(item.before, clock, `import:${clock}`),
        [clock, item.before],
    );
    const after = useMemo(() => gridOnly(item.after, clock, 'analysis'), [clock, item.after]);
    const duration = peaks.peaks?.durationSeconds || (song?.duration ?? 0) / 1000;

    const [listen, setListen] = useState<Listen>(item.kind === 'added' ? 'after' : 'before');
    const beats = useMemo(() => {
        const cuedata = listen === 'before' ? before : listen === 'after' ? after : null;
        if (!cuedata || !duration) return null;
        return djMarks(cuedata, duration, context).beats;
    }, [after, before, context, duration, listen]);
    useGridClicks(audio, beats);

    if (songQuery.isPending) return <Spinner container />;
    if (!song) {
        return (
            <Text isMuted size="sm">
                {t('page.gridFixes.trackMissing')}
            </Text>
        );
    }

    const waveform = (cuedata: DjCuedata | null, label: string) => (
        <Stack gap={2}>
            <Text isMuted size="xs">
                {label}
            </Text>
            <DjWaveform
                cuedata={cuedata}
                detailHeight={90}
                durationSeconds={duration}
                error={peaks.status === 'error' ? t('page.djPrep.waveformFailed') : null}
                isPlaying={audio.isPlaying}
                offset={context}
                onSeek={(seconds) => audio.play(seconds)}
                overviewHeight={28}
                peaks={peaks.peaks}
                position={audio.position}
                readPosition={audio.readPosition}
            />
        </Stack>
    );

    return (
        <Stack gap="xs">
            <Group gap="sm" wrap="nowrap">
                <ActionIcon
                    icon={audio.isPlaying ? 'mediaPause' : 'mediaPlay'}
                    onClick={audio.toggle}
                    variant="filled"
                />
                <Text size="sm">{t('page.gridFixes.clicks')}</Text>
                <SegmentedControl
                    data={[
                        ...(before
                            ? [{ label: t('page.gridFixes.listenBefore'), value: 'before' }]
                            : []),
                        { label: t('page.gridFixes.listenAfter'), value: 'after' },
                        { label: t('page.gridFixes.clicksOff'), value: 'off' },
                    ]}
                    onChange={(value) => setListen(value as Listen)}
                    size="xs"
                    value={listen}
                />
            </Group>
            {before && waveform(before, t('page.gridFixes.listenBefore'))}
            {waveform(after, t('page.gridFixes.listenAfter'))}
        </Stack>
    );
};
