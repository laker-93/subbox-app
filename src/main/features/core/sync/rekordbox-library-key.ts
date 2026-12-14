import axios, { isAxiosError } from 'axios';

import { httpsAgent, PymixAuth, withPymixAuth } from '/@/main/features/core/sync/pymix-auth';
import { RekordboxLibraryError } from '/@/main/features/core/sync/rekordbox-db';

/**
 * The key that opens master.db, from pymix (`GET /rekordbox/library-key`,
 * laker-93/pymix#380). It is never committed to this repo (#139), never written
 * to disk or electron-store, and never logged: fetch it per read and drop it.
 *
 * A 404 (no key on this server), a 403 (`demo`) or a network failure all mean the
 * library can't be read, and the screen offers the XML upload instead (#347).
 */
export async function fetchRekordboxLibraryKey(pymixUrl: string, auth: PymixAuth): Promise<string> {
    try {
        const res = await withPymixAuth<{ key?: unknown }>(auth, (cookie) =>
            axios.get(`${pymixUrl}/rekordbox/library-key`, {
                headers: { Cookie: cookie },
                httpsAgent,
                timeout: 15_000,
            }),
        );
        const key = res.data?.key;
        if (typeof key !== 'string' || !key) {
            throw new RekordboxLibraryError(
                'key-unavailable',
                'pymix sent no Rekordbox library key',
            );
        }
        return key;
    } catch (err) {
        if (err instanceof RekordboxLibraryError) throw err;
        const status = isAxiosError(err) ? err.response?.status : undefined;
        // Status and message only: the response body is never echoed into an error.
        throw new RekordboxLibraryError(
            'key-unavailable',
            status === 404
                ? "This server doesn't offer reading the Rekordbox library"
                : status === 403
                  ? "This account can't upload"
                  : 'Could not get the Rekordbox library key from the server',
            status ? `HTTP ${status}` : isAxiosError(err) ? err.code : undefined,
        );
    }
}
