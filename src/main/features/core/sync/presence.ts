import axios from 'axios';
import * as fs from 'fs';

import { httpsAgent, PymixAuth, withPymixAuth } from '/@/main/features/core/sync/pymix-auth';
import {
    byLocationBody,
    TrackNames,
    withoutLookalikes,
} from '/@/main/features/core/sync/serato-identity';
import { readSeconds } from '/@/main/features/core/sync/subbox-id-tags';

/**
 * pymix's /tracks/presence (and /tracks/by_location) reject a batch larger than
 * this (`_PRESENCE_MAX_IDS` in pymix's routers/track.py).
 */
export const PRESENCE_CHUNK_SIZE = 1000;

export function* chunked<T>(items: T[]): Generator<T[]> {
    for (let i = 0; i < items.length; i += PRESENCE_CHUNK_SIZE) {
        yield items.slice(i, i + PRESENCE_CHUNK_SIZE);
    }
}

/**
 * The subbox_ids among `ids` that the user's library already has, asked of pymix
 * in batches it accepts. A single unbatched call 400s once there are more than
 * PRESENCE_CHUNK_SIZE ids, which left any watch folder of over 1000 files unable
 * to upload anything (#355).
 *
 * `onBatch` gets each batch's present ids as it returns, so a caller caching them
 * keeps what it learned even if a later batch throws.
 */
export async function fetchPresentIds(
    pymixAuth: PymixAuth,
    pymixUrl: string,
    ids: string[],
    onBatch?: (presentIds: string[]) => void,
): Promise<Set<string>> {
    const present = new Set<string>();
    for (const chunk of chunked(Array.from(new Set(ids)))) {
        const res = await withPymixAuth<{ presence: Record<string, boolean> }>(
            pymixAuth,
            (cookie) =>
                axios.post(
                    `${pymixUrl}/tracks/presence`,
                    { subbox_ids: chunk },
                    { headers: { Cookie: cookie }, httpsAgent },
                ),
        );
        const batchPresent = Object.entries(res.data.presence)
            .filter(([, isPresent]) => isPresent)
            .map(([id]) => id);
        for (const id of batchPresent) present.add(id);
        onBatch?.(batchPresent);
    }
    return present;
}

/**
 * For each path on this machine, the subbox_id of the library track an earlier
 * upload of that file became (pymix's POST /tracks/by_location), or null. With a
 * library root set, by the path under it too (pymix#252), so the same library
 * under another computer's root is found.
 *
 * A Rekordbox upload tags only the server's copy, never the user's own file, so a
 * file it uploaded has no SUBBOX_ID locally: the caller mints one, pymix doesn't
 * know it, and only the path the upload recorded says the library already has the
 * track (laker-93/pymix#231). With `names`, a file that has moved since then is found
 * too, by its filename, artist and title. Throws when pymix can't answer; the caller decides
 * whether to go ahead without it.
 */
export async function libraryIdsByLocation(
    pymixAuth: PymixAuth,
    pymixUrl: string,
    paths: string[],
    libraryRoot: null | string,
    names?: Map<string, TrackNames>,
): Promise<Record<string, null | string>> {
    const result: Record<string, null | string> = {};
    for (const chunk of chunked(Array.from(new Set(paths)))) {
        const res = await withPymixAuth<{
            // Seconds, for the moved ones. Absent from an older pymix.
            durations?: Record<string, number>;
            // Absent from a pymix that doesn't look for moved files.
            moved_from?: Record<string, string>;
            subbox_ids: Record<string, null | string>;
        }>(pymixAuth, (cookie) =>
            axios.post(
                `${pymixUrl}/tracks/by_location`,
                byLocationBody(chunk, libraryRoot, process.platform, names),
                { headers: { Cookie: cookie }, httpsAgent },
            ),
        );
        Object.assign(
            result,
            withoutLookalikes(
                res.data.subbox_ids,
                res.data.moved_from ?? {},
                (p) => {
                    try {
                        return fs.statSync(p).size;
                    } catch {
                        return null;
                    }
                },
                { library: res.data.durations ?? {}, seconds: readSeconds },
            ),
        );
    }
    return result;
}
