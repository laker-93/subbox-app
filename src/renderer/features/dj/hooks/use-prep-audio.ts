import { useCallback, useEffect, useRef, useState } from 'react';

import { sniffMp3Tag } from '/@/renderer/features/dj/utils/mp3-tag';
import { fetchRawInBackground } from '/@/renderer/features/dj/utils/raw-stream';
import { convertToLogVolume } from '/@/renderer/features/player/audio-player/utils/player-utils';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { usePlayerStoreBase } from '/@/renderer/store';
import { PlayerStatus } from '/@/shared/types/types';

// Subbox-only: the prep view's own player (subbox-app#239, design-dj-ui §3.1). An
// <audio> element on the original file (`format=raw`), never the app's player: that one
// follows the user's transcode setting and, in Electron, may be mpv, and a cue is only
// where the waveform draws it on the browser's own decode of the original.
//
// It and the app's player never play at once: starting one pauses the other. It plays at
// the player bar's volume, and when the app has a Web Audio graph it joins it on its own
// gain node, so the visualizers and the chosen output device follow it as well.
//
// An MP3 is played from a WAV of the browser's own decode once that's ready
// (subbox-workspace#119). Chromium doesn't seek an MP3 to where it says it has: after a
// seek, `currentTime` is the time asked for, the music somewhere else. Measured in the app
// on 2026-12-10, every seek put the music off the waveform, the grid clicks and every cue:
// 33 to 139 ms, a different amount each time, on a VBR file (Boards of Canada – Cold
// Earth, sought through its 100-entry Xing table), and 25.1 ms each time on a CBR one
// (Breaka – The Startup: its encoder delay, which the seek leaves out). Played from the
// start, both were exact. A WAV seeks to the sample, and after the swap every seek on
// both measured 0.0 ms. The decode is the one the waveform is drawn from
// (client-decode-peaks.ts), so the two agree by construction. It streams the MP3 until
// the WAV is ready, and other formats stream throughout.
//
// An AIFF is played from a WAV too, and only from it. The browser can't play one, so it
// comes as FLAC (raw-stream.ts), and until Navidrome has finished making that, a seek
// starts it again from 0:00: every cue would. Play and seeks made before the WAV is ready
// are kept, and take effect when it is.

export interface PrepAudio {
    /** The active loop, decode seconds: playback wraps from its end to its start. */
    activeLoop: null | { end: number; start: number };
    /** Release the active loop; playback carries on through its end. */
    exitLoop: () => void;
    isPlaying: boolean;
    /** Pause. An active loop stays active, as on a DJ deck. */
    pause: () => void;
    /** Play from `seconds`, or from where it is. */
    play: (seconds?: number) => void;
    /** Activate `start`–`end` and play from `start`, until exited or seeked out of. */
    playLoop: (start: number, end: number) => void;
    /** Decode seconds. Updated a few times a second while playing. */
    position: number;
    /** Decode seconds, read off the element now: for drawing every frame. */
    readPosition: () => number;
    seek: (seconds: number) => void;
    toggle: () => void;
}

// The web player's curve (web-player-engine): the bar's 0-100 slider, squared.
const barVolume = (volume: number, muted: boolean) =>
    muted ? 0 : convertToLogVolume(Math.min(1, Math.max(0, volume / 100 || 0)));

const pauseAppPlayer = () => {
    const state = usePlayerStoreBase.getState();
    if (state.player.status === PlayerStatus.PLAYING) state.mediaPause();
};

/** 16-bit PCM WAV of `buffer`: ~10 MB a minute of stereo at 44.1 kHz. */
export const wavOf = (buffer: AudioBuffer): Blob => {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
        buffer.getChannelData(c),
    );
    const frames = buffer.length;
    const blockAlign = channels.length * 2;
    const header = new DataView(new ArrayBuffer(44));
    const text = (at: number, value: string) => {
        for (let i = 0; i < value.length; i++) header.setUint8(at + i, value.charCodeAt(i));
    };
    text(0, 'RIFF');
    header.setUint32(4, 36 + frames * blockAlign, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, channels.length, true);
    header.setUint32(24, buffer.sampleRate, true);
    header.setUint32(28, buffer.sampleRate * blockAlign, true);
    header.setUint16(32, blockAlign, true);
    header.setUint16(34, 16, true);
    text(36, 'data');
    header.setUint32(40, frames * blockAlign, true);
    const pcm = new Int16Array(frames * channels.length);
    for (let i = 0, o = 0; i < frames; i++) {
        for (const channel of channels) {
            const x = Math.max(-1, Math.min(1, channel[i]));
            pcm[o++] = Math.round(x < 0 ? x * 0x8000 : x * 0x7fff);
        }
    }
    return new Blob([header.buffer, pcm.buffer], { type: 'audio/wav' });
};

// The browser's decode of an MP3 as a WAV, at `rate` when the element plays into a Web Audio
// graph (the graph's rate), else at the file's own. A 48 kHz file played into the app's
// 44.1 kHz graph was resampled on the way in, and Chromium's resampler there delays it:
// grid clicks measured a constant -1.8 to -2.0 ms on every 48 kHz MP3 (2026-12-10), 0.0 on
// every 44.1 kHz one. decodeAudioData's resampling keeps time (the peaks are decoded the
// same way, client-decode-peaks.ts), so a WAV already at the graph's rate goes in as it is.
const exactSource = async (
    src: string,
    signal: AbortSignal,
    rate: null | number,
): Promise<Blob> => {
    const response = await fetchRawInBackground(src, signal);
    if (!response.ok) throw new Error(`Couldn't fetch the track (${response.status})`);
    const encoded = await response.arrayBuffer();
    signal.throwIfAborted();
    // Before decoding: decodeAudioData detaches the buffer.
    const decodeRate = rate ?? sniffMp3Tag(encoded)?.sampleRate ?? 44_100;
    const decoded = await new OfflineAudioContext(1, 1, decodeRate).decodeAudioData(encoded);
    signal.throwIfAborted();
    return wavOf(decoded);
};

export const usePrepAudio = (src: null | string, codec?: null | string): PrepAudio => {
    const { webAudio } = useWebAudio();
    const audioRef = useRef<HTMLAudioElement | null>(null);
    /** Play was pressed before an AIFF had anything to play. */
    const playWhenReadyRef = useRef(false);
    const loopRef = useRef<null | { end: number; start: number }>(null);
    const [activeLoop, setActiveLoop] = useState<PrepAudio['activeLoop']>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [position, setPosition] = useState(0);

    const setLoop = useCallback((loop: PrepAudio['activeLoop']) => {
        loopRef.current = loop;
        setActiveLoop(loop);
    }, []);

    useEffect(() => {
        setLoop(null);
        setIsPlaying(false);
        setPosition(0);
        if (!src) return undefined;

        const audio = new Audio();
        audio.preload = 'auto';
        // Without CORS the element source taints and the graph carries silence.
        audio.crossOrigin = 'anonymous';
        const { muted, volume } = usePlayerStoreBase.getState().player;
        audio.volume = barVolume(volume, muted);
        const exactOnly = codec === 'aiff';
        if (!exactOnly) audio.src = src;
        audioRef.current = audio;

        // Gain 2 is the prep view's (audio-players.tsx); the app's players use 0 and 1,
        // whose gains carry their tracks' replay gain.
        let source: MediaElementAudioSourceNode | null = null;
        const prepGain = webAudio?.gains[2];
        if (webAudio && prepGain) {
            try {
                source = webAudio.context.createMediaElementSource(audio);
                source.connect(prepGain);
            } catch (error) {
                console.error('Prep audio could not join the Web Audio graph', error);
                source = null;
            }
        }

        const onTime = () => setPosition(audio.currentTime);
        const onPlay = () => setIsPlaying(true);
        const onPause = () => setIsPlaying(false);
        audio.addEventListener('timeupdate', onTime);
        audio.addEventListener('seeked', onTime);
        audio.addEventListener('play', onPlay);
        audio.addEventListener('pause', onPause);
        audio.addEventListener('ended', onPause);

        // A loop wraps on the frame it passes its end; `timeupdate` alone is ~250 ms late.
        let frame = 0;
        const tick = () => {
            const loop = loopRef.current;
            if (loop && !audio.paused && audio.currentTime >= loop.end) {
                audio.currentTime = loop.start;
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);

        // An MP3 or AIFF: swap to its exact decode when ready, where it is and as it was.
        const exact = new AbortController();
        let exactUrl: null | string = null;
        if (codec === 'mp3' || exactOnly) {
            exactSource(src, exact.signal, source ? source.context.sampleRate : null)
                .then((wav) => {
                    if (exact.signal.aborted) return;
                    exactUrl = URL.createObjectURL(wav);
                    const at = audio.currentTime;
                    const playing = !audio.paused || playWhenReadyRef.current;
                    playWhenReadyRef.current = false;
                    audio.src = exactUrl;
                    audio.currentTime = at;
                    if (playing) audio.play().catch(() => setIsPlaying(false));
                })
                .catch((error) => {
                    if (exact.signal.aborted) return;
                    console.warn('Prep audio: no exact decode, streaming it', error);
                    if (exactOnly) {
                        audio.src = src;
                        if (playWhenReadyRef.current) {
                            audio.play().catch(() => setIsPlaying(false));
                        }
                        playWhenReadyRef.current = false;
                    }
                });
        }

        return () => {
            exact.abort();
            playWhenReadyRef.current = false;
            cancelAnimationFrame(frame);
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
            if (exactUrl) URL.revokeObjectURL(exactUrl);
            source?.disconnect();
            audioRef.current = null;
        };
    }, [codec, setLoop, src, webAudio]);

    // The player bar's volume slider and mute act on this player too.
    useEffect(
        () =>
            usePlayerStoreBase.subscribe(
                (state) => [state.player.volume, state.player.muted] as const,
                ([volume, muted]) => {
                    if (audioRef.current) audioRef.current.volume = barVolume(volume, muted);
                },
                { equalityFn: (a, b) => a[0] === b[0] && a[1] === b[1] },
            ),
        [],
    );

    const pause = useCallback(() => {
        if (playWhenReadyRef.current) {
            playWhenReadyRef.current = false;
            setIsPlaying(false);
        }
        audioRef.current?.pause();
    }, []);

    // The app's player started: this one stops.
    useEffect(
        () =>
            usePlayerStoreBase.subscribe(
                (state) => state.player.status,
                (status) => {
                    if (status === PlayerStatus.PLAYING) pause();
                },
            ),
        [pause],
    );

    const seek = useCallback(
        (seconds: number) => {
            const audio = audioRef.current;
            if (!audio) return;
            const loop = loopRef.current;
            if (loop && (seconds < loop.start || seconds >= loop.end)) setLoop(null);
            audio.currentTime = Math.max(0, seconds);
            setPosition(audio.currentTime);
        },
        [setLoop],
    );

    const play = useCallback(
        (seconds?: number) => {
            const audio = audioRef.current;
            if (!audio) return;
            if (seconds !== undefined) seek(seconds);
            pauseAppPlayer();
            // The context starts suspended until a user gesture (web-player.tsx), and a
            // suspended context plays nothing through the element source.
            if (webAudio?.context.state === 'suspended') {
                webAudio.context.resume().catch(() => undefined);
            }
            if (!audio.src) {
                playWhenReadyRef.current = true;
                setIsPlaying(true);
                return;
            }
            audio.play().catch(() => setIsPlaying(false));
        },
        [seek, webAudio],
    );

    const exitLoop = useCallback(() => setLoop(null), [setLoop]);

    const toggle = useCallback(() => {
        if (audioRef.current?.paused && !playWhenReadyRef.current) play();
        else pause();
    }, [pause, play]);

    const playLoop = useCallback(
        (start: number, end: number) => {
            if (!(end > start)) return;
            setLoop({ end, start });
            play(start);
        },
        [play, setLoop],
    );

    const readPosition = useCallback(() => audioRef.current?.currentTime ?? 0, []);

    return {
        activeLoop,
        exitLoop,
        isPlaying,
        pause,
        play,
        playLoop,
        position,
        readPosition,
        seek,
        toggle,
    };
};
