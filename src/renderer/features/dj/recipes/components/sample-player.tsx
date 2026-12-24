import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PrepAudio } from '/@/renderer/features/dj/hooks/use-prep-audio';
import {
    PrepSession,
    setPrepSession,
    usePrepSessionStore,
} from '/@/renderer/features/dj/prep/prep-session.store';
import { djMarks } from '/@/renderer/features/dj/utils/dj-marks';
import {
    decodeSecondsToDj,
    markContext,
    TrackOffsetContext,
} from '/@/renderer/features/dj/utils/dj-offset';
import { formatDjTime } from '/@/renderer/features/dj/utils/format-dj';
import { isTyping } from '/@/renderer/features/dj/utils/is-typing';
import { usePlayerStatus } from '/@/renderer/store';
import { DjCuedata } from '/@/shared/api/pymix/pymix-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Text } from '/@/shared/components/text/text';
import { Song } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

// Subbox-only: hearing the recipe page's sample track: play / pause (space too), and every
// pad on it, the recipe's as they'd land and the track's own, to play from. The audio is the
// prep view's (use-prep-audio), so a cue sounds where it's drawn.

export const SamplePlayer = ({
    audio,
    context,
    cuedata,
    song,
}: {
    audio: PrepAudio;
    context: TrackOffsetContext;
    cuedata: DjCuedata | null | undefined;
    song: Song;
}) => {
    const { t } = useTranslation();
    const { isPlaying, pause, position, seek, toggle } = audio;
    const durationSeconds = (song.duration ?? 0) / 1000;
    const formatTime = useMemo(
        () => (seconds: number) =>
            formatDjTime(decodeSecondsToDj(seconds, markContext(context, null))),
        [context],
    );
    const pads = useMemo(() => {
        const marks = djMarks(cuedata, durationSeconds, context);
        return [
            ...marks.cues,
            ...marks.loops.map((loop) => ({ ...loop, seconds: loop.startSeconds })),
        ]
            .filter((mark) => mark.pad != null)
            .sort((a, b) => a.pad! - b.pad!);
    }, [context, cuedata, durationSeconds]);

    // The player bar is this track's from the first play here until the app's player starts:
    // unlike prep, opening the page doesn't stop what's playing.
    const [hasBar, setHasBar] = useState(false);
    const appStatus = usePlayerStatus();
    useEffect(() => {
        if (isPlaying) setHasBar(true);
    }, [isPlaying]);
    useEffect(() => {
        if (appStatus === PlayerStatus.PLAYING) setHasBar(false);
    }, [appStatus]);
    const published = useRef<null | PrepSession>(null);
    useEffect(() => {
        if (!hasBar) {
            if (published.current && usePrepSessionStore.getState().session === published.current) {
                setPrepSession(null);
            }
            published.current = null;
            return;
        }
        published.current = {
            auditioning: false,
            durationSeconds,
            formatTime,
            isPlaying,
            next: null,
            position,
            prev: null,
            seek,
            song,
            stop: () => {
                pause();
                seek(0);
            },
            toggle,
        };
        setPrepSession(published.current);
    }, [durationSeconds, formatTime, hasBar, isPlaying, pause, position, seek, song, toggle]);
    useEffect(
        () => () => {
            // Only its own: the next page may be prep, with its session already there.
            if (published.current && usePrepSessionStore.getState().session === published.current) {
                setPrepSession(null);
            }
        },
        [],
    );

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey) return;
            if (isTyping(event.target)) return;
            if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) toggle();
        };
        // Capture on window runs before the app's hotkeys, which listen on the document.
        window.addEventListener('keydown', onKey, { capture: true });
        return () => window.removeEventListener('keydown', onKey, { capture: true });
    }, [toggle]);

    return (
        <Group data-testid="sample-player" gap="xs">
            <ActionIcon
                aria-label={t('page.djPrep.playKey')}
                icon={isPlaying ? 'mediaPause' : 'mediaPlay'}
                onClick={toggle}
                tooltip={{ label: t('page.djPrep.playKey') }}
                variant="filled"
            />
            <Text isMuted size="sm" style={{ fontVariantNumeric: 'tabular-nums' }} w={70}>
                {formatTime(position)}
            </Text>
            {pads.map((mark) => (
                <Button
                    aria-label={t('page.djPrep.playCue', { slot: mark.label })}
                    key={mark.pad}
                    leftSection={
                        <span
                            style={{
                                background: mark.color,
                                borderRadius: '50%',
                                height: 8,
                                width: 8,
                            }}
                        />
                    }
                    onClick={() => audio.play(mark.seconds)}
                    size="compact-sm"
                    variant="default"
                >
                    {[mark.label, mark.name].filter(Boolean).join(' · ')}
                </Button>
            ))}
        </Group>
    );
};
