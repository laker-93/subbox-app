// Seeking a stream the server is still transcoding.
//
// Navidrome answers the first request for a transcode without range support, and Chromium
// then can't seek it: setting `currentTime` anywhere starts the track again from 0:00
// (measured 2026-12-26 on an AIFF streamed as FLAC). Once the transcode is finished and
// cached, the same URL answers ranges, and a fresh load of it seeks exactly.

const PROBE_EVERY_MS = 500;
const GIVE_UP_MS = 30_000;

const pending = new WeakMap<HTMLMediaElement, AbortController>();

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const answersRanges = async (url: string, signal: AbortSignal) => {
    const probe = new AbortController();
    const stop = () => probe.abort();
    signal.addEventListener('abort', stop);
    try {
        const response = await fetch(url, {
            headers: { Range: 'bytes=0-0' },
            signal: probe.signal,
        });
        return response.status === 206;
    } catch {
        return false;
    } finally {
        // Only the status matters: a 200 would go on to send the whole track.
        stop();
        signal.removeEventListener('abort', stop);
    }
};

/** True when setting `currentTime` to `seconds` would restart the stream instead. */
export const cannotSeekTo = (media: HTMLMediaElement, seconds: number) => {
    // No metadata yet: the element keeps the position and starts there.
    if (media.readyState < HTMLMediaElement.HAVE_METADATA) return false;
    if (!/[?&]format=/.test(media.currentSrc)) return false;
    const { seekable } = media;
    const end = seekable.length ? seekable.end(seekable.length - 1) : 0;
    return end < Math.min(seconds, media.duration || seconds) - 0.5;
};

/** Drop a seek that is still waiting for its stream. */
export const cancelPendingSeek = (media: HTMLMediaElement) => {
    pending.get(media)?.abort();
    pending.delete(media);
};

/**
 * Seek once the stream can be seeked. It plays on from where it is until then, and stays
 * there if the server never gets that far. A newer seek or another track replaces this one.
 */
export const seekWhenSeekable = async (media: HTMLMediaElement, seconds: number) => {
    cancelPendingSeek(media);
    const controller = new AbortController();
    pending.set(media, controller);
    const { signal } = controller;
    const url = media.currentSrc;
    const giveUpAt = Date.now() + GIVE_UP_MS;
    const stale = () => signal.aborted || media.currentSrc !== url;

    while (!stale() && Date.now() < giveUpAt) {
        if (await answersRanges(url, signal)) {
            if (stale()) return;
            const playing = !media.paused;
            media.load();
            media.currentTime = seconds;
            if (playing) media.play().catch(() => undefined);
            break;
        }
        await wait(PROBE_EVERY_MS);
    }
    if (pending.get(media) === controller) pending.delete(media);
};
