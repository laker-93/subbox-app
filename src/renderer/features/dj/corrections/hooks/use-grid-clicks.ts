import { useEffect, useRef } from 'react';

import { PrepAudio } from '/@/renderer/features/dj/hooks/use-prep-audio';

// Subbox-only: a metronome click on a grid's beats while the prep audio plays, so the
// before and after grids of a correction can be heard against the music
// (subbox-workspace#119). Clicks are scheduled on the Web Audio clock a little ahead of
// the playhead, not fired from a timer, so they land within a millisecond or two of the
// beat: the corrections being judged are often 10–30 ms.

const LOOKAHEAD_S = 0.15;
const TICK_MS = 25;

export interface ClickBeat {
    isDownbeat: boolean;
    /** Decode seconds. */
    seconds: number;
}

const click = (ctx: AudioContext, at: number, downbeat: boolean) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = downbeat ? 1760 : 1175;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(downbeat ? 0.5 : 0.3, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.05);
};

export const useGridClicks = (audio: PrepAudio, beats: ClickBeat[] | null) => {
    const readPosition = useRef(audio.readPosition);
    readPosition.current = audio.readPosition;

    useEffect(() => {
        if (!audio.isPlaying || !beats?.length) return undefined;
        const ctx = new AudioContext();
        let until = readPosition.current();
        let index = beats.findIndex((b) => b.seconds > until);
        const timer = window.setInterval(() => {
            const now = ctx.currentTime;
            const position = readPosition.current();
            // A seek (or a loop wrapping) moved the playhead: start again from there.
            if (position < until - LOOKAHEAD_S - 0.1 || position > until + 0.5) {
                until = position;
                index = beats.findIndex((b) => b.seconds > until);
            }
            const horizon = position + LOOKAHEAD_S;
            while (index >= 0 && index < beats.length && beats[index].seconds <= horizon) {
                const beat = beats[index];
                if (beat.seconds > position - 0.005) {
                    click(ctx, now + Math.max(0, beat.seconds - position), beat.isDownbeat);
                }
                index++;
            }
            until = horizon;
        }, TICK_MS);
        return () => {
            window.clearInterval(timer);
            void ctx.close();
        };
    }, [audio.isPlaying, beats]);
};
