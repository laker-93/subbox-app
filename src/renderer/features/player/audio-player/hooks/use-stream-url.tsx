import { useMemo, useRef } from 'react';

import { api } from '/@/renderer/api';
import { codecOf } from '/@/renderer/features/dj/utils/dj-offset';
import { TranscodingConfig } from '/@/renderer/store';
import { QueueSong } from '/@/shared/types/domain-types';

/**
 * How to ask for a song so the browser can play it. Chromium and Firefox have no AIFF
 * support at all, so an AIFF comes as FLAC: the same samples, with no encoder delay. A
 * transcode format the user has chosen still wins. mpv plays AIFF itself, so
 * `getSongUrl` doesn't do this.
 */
const browserStream = (container: null | string | undefined, transcode: TranscodingConfig) =>
    codecOf(container) === 'aiff' && !(transcode.enabled && transcode.format)
        ? { bitrate: undefined, enabled: true, format: 'flac' }
        : transcode;

export function useSongUrl(
    song: QueueSong | undefined,
    current: boolean,
    transcode: TranscodingConfig,
): string | undefined {
    const prior = useRef(['', '']);
    const { bitrate, enabled, format } = browserStream(song?.container, transcode);

    return useMemo(() => {
        if (song?._serverId) {
            // If we are the current track, we do not want a transcoding
            // reconfiguration to force a restart.
            if (current && prior.current[0] === song._uniqueId) {
                return prior.current[1];
            }

            const url = api.controller.getStreamUrl({
                apiClientProps: { serverId: song._serverId },
                query: {
                    bitrate,
                    format,
                    id: song.id,
                    transcode: enabled,
                },
            });

            // transcoding enabled; save the updated result
            prior.current = [song._uniqueId, url];
            return url;
        }

        // no track; clear result
        prior.current = ['', ''];
        return undefined;
    }, [song?._serverId, song?._uniqueId, song?.id, current, bitrate, format, enabled]);
}

export const getSongUrl = (song: QueueSong, transcode: TranscodingConfig) => {
    return api.controller.getStreamUrl({
        apiClientProps: { serverId: song._serverId },
        query: {
            bitrate: transcode.bitrate,
            format: transcode.format,
            id: song.id,
            transcode: transcode.enabled,
        },
    });
};
