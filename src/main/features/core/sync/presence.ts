import axios from 'axios';

import { httpsAgent, PymixAuth, withPymixAuth } from '/@/main/features/core/sync/pymix-auth';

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
