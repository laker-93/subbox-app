import { api } from '/@/renderer/api';
import { codecOf } from '/@/renderer/features/dj/utils/dj-offset';
import { Song } from '/@/shared/types/domain-types';

/**
 * The song's original file, never a lossy transcode (design-dj-ui §3.1). Navidrome's `raw`
 * format is what `transcode: true` asks for here, so the user's transcode setting
 * can't change what the waveform decodes or the prep view plays.
 *
 * An AIFF comes as FLAC, because Chromium can't decode one. It's the same samples from
 * the same start (no encoder delay), so markers land where they would on the original.
 */
export const rawStreamUrl = (song: Pick<Song, '_serverId' | 'container' | 'id'>) =>
    api.controller.getStreamUrl({
        apiClientProps: { serverId: song._serverId },
        query: {
            format: codecOf(song.container) === 'aiff' ? 'flac' : 'raw',
            id: song.id,
            transcode: true,
        },
    });

/**
 * Fetch a whole original (`rawStreamUrl`) in the background, at low priority.
 *
 * The prep view's <audio> element streams the same file from the same host, over
 * the same HTTP/2 connection, with Range requests the browser sends at low
 * priority. A `fetch()` defaults to high, and the connection served it first: on
 * prod (2026-12-23, through Cloudflare) the element got nothing until the whole
 * file had arrived. A 96 MB WAV took 13 s, and for all of it play, seeks and cue
 * jumps moved the playhead in silence (subbox-app#351). At low priority the element
 * played at once, and a seek to an unbuffered spot played within 0.5 s.
 */
export const fetchRawInBackground = (url: string, signal: AbortSignal) =>
    fetch(url, { priority: 'low', signal });
