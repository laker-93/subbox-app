import { useEffect, useRef } from 'react';

import { PrepAudio } from '/@/renderer/features/dj/hooks/use-prep-audio';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';

// Subbox-only: a metronome click on a grid's beats while the prep audio plays, so the
// before and after grids of a correction can be heard against the music
// (subbox-workspace#119). Clicks are scheduled on the Web Audio clock a little ahead of
// the playhead, not fired from a timer, so they land within a millisecond or two of the
// beat: the corrections being judged are often 10–30 ms.
//
// They play on the same AudioContext as the music when the app has one (the prep audio
// joins the app's graph, use-prep-audio.ts), so both reach the speaker down one path.
// A context of their own came out 29 ms early, measured in the app on 2026-12-09:
// the app's graph is `latencyHint: 'playback'` (58 ms from graph to speaker here), a
// fresh context is 'interactive' (29 ms), and the element's currentTime is the position
// entering the graph, not the one heard. On one context that cancels: the element's
// position and the context's clock are both "entering the graph".
//
// Each tick reads the element's position and the context's clock together, and each
// read is off by up to a render quantum, so the clicks are placed on the median of the
// recent reads rather than the latest one.

const LOOKAHEAD_S = 0.15;
const TICK_MS = 25;
const ZERO_READS = 24;

export interface ClickBeat {
    isDownbeat: boolean;
    /** Decode seconds. */
    seconds: number;
}

const click = (ctx: AudioContext, at: number, downbeat: boolean): GainNode => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = downbeat ? 1760 : 1175;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(downbeat ? 0.5 : 0.3, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.05);
    osc.onended = () => gain.disconnect();
    return gain;
};

const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
};

export const useGridClicks = (audio: PrepAudio, beats: ClickBeat[] | null) => {
    const { webAudio } = useWebAudio();
    const shared = webAudio?.context ?? null;
    const readPosition = useRef(audio.readPosition);
    readPosition.current = audio.readPosition;

    useEffect(() => {
        if (!audio.isPlaying || !beats?.length) return undefined;
        const ctx = shared && shared.state !== 'closed' ? shared : new AudioContext();
        const own = ctx !== shared;
        // Context time at which decode position 0 enters the graph, one read per tick.
        let zeros: number[] = [];
        let until = readPosition.current();
        let index = beats.findIndex((b) => b.seconds > until);
        // Clicks scheduled but maybe not yet heard: a pause or a seek silences them. A
        // context of its own did that by closing; the shared one stays open.
        const pending = new Set<GainNode>();
        const silence = () => {
            for (const gain of pending) gain.disconnect();
            pending.clear();
        };
        const timer = window.setInterval(() => {
            const now = ctx.currentTime;
            const position = readPosition.current();
            // A seek (or a loop wrapping) moved the playhead: start again from there.
            if (position < until - LOOKAHEAD_S - 0.1 || position > until + 0.5) {
                until = position;
                index = beats.findIndex((b) => b.seconds > until);
                zeros = [];
                silence();
            }
            zeros.push(now - position);
            if (zeros.length > ZERO_READS) zeros.shift();
            const zero = median(zeros);
            const horizon = position + LOOKAHEAD_S;
            while (index >= 0 && index < beats.length && beats[index].seconds <= horizon) {
                const beat = beats[index];
                const at = zero + beat.seconds;
                if (at > now - 0.005) {
                    const gain = click(ctx, Math.max(now, at), beat.isDownbeat);
                    pending.add(gain);
                    window.setTimeout(() => pending.delete(gain), (at - now + 0.2) * 1000);
                }
                index++;
            }
            until = horizon;
        }, TICK_MS);
        return () => {
            window.clearInterval(timer);
            silence();
            if (own) void ctx.close();
        };
    }, [audio.isPlaying, beats, shared]);
};
