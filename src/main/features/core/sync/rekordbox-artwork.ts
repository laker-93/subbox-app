import axios, { isAxiosError } from 'axios';
import { ipcMain } from 'electron';
import * as fs from 'node:fs';

import {
    createPymixAuth,
    httpsAgent,
    PymixAuth,
    withPymixAuth,
} from '/@/main/features/core/sync/pymix-auth';
import {
    findRekordboxLibrary,
    matchArtwork,
    readRekordboxArtwork,
    RekordboxLibraryError,
} from '/@/main/features/core/sync/rekordbox-db';
import { fetchRekordboxLibraryKey } from '/@/main/features/core/sync/rekordbox-library-key';
import { extractPlaylists } from '/@/main/features/core/sync/rekordbox-xml';
import { uploadLog } from '/@/main/features/core/sync/upload-telemetry';

// ── Rekordbox artwork into the library (#376, server half laker-93/pymix#384) ──
//
// Rekordbox can't write tags into a WAV, so the cover a user sees in Rekordbox
// lives only in its database (`djmdContent.ImagePath`, an image under its `share`
// folder). An upload carries the audio and the XML, neither of which has it, so
// subbox showed no art for those tracks.
//
// After a Rekordbox upload (or a metadata-only re-upload) has imported, this reads
// master.db for each XML track's image and sends pymix the ones it asks for:
//   1. `POST /rekordbox/artwork/needed` with the XML's file paths. pymix answers
//      with those in the library whose file has no art.
//   2. `POST /rekordbox/artwork` with those images, a batch at a time. pymix embeds
//      each one into the library file and rescans.
// Paths are spelt as the upload recorded them (`extractPlaylists`' `location`), so
// pymix finds each track by its file, never by name. The user's own files are
// never touched.
//
// Best effort: no Rekordbox library on this machine, or no key from the server,
// means no art. That is reported, not treated as a failure of the upload.

export interface RekordboxArtworkArgs {
    /** The library folder the upload screen found or the user picked; null: the default. */
    libraryDir?: null | string;
    pymixUrl: string;
    serverId?: string;
    username: string;
    xmlPath: string;
}

export interface RekordboxArtworkResult {
    alreadyHadArt: number;
    embedded: number;
    failed: Array<{ location: string; reason: string }>;
    /** Tracks pymix asked for: in the library, no art in the file, art in Rekordbox. */
    needed: number;
    notInLibrary: number;
    /** Set when artwork couldn't be read at all (no master.db, no key). */
    unavailable?: string;
    /** XML tracks Rekordbox has artwork for, the image file present. */
    withArt: number;
    xmlTracks: number;
}

/** Images per `POST /rekordbox/artwork`; pymix refuses more than 25. */
export const ARTWORK_BATCH = 20;
const NEEDED_BATCH = 5000;
/** pymix refuses anything bigger; Rekordbox's own images are a few hundred KB. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const emptyResult = (xmlTracks: number): RekordboxArtworkResult => ({
    alreadyHadArt: 0,
    embedded: 0,
    failed: [],
    needed: 0,
    notInLibrary: 0,
    withArt: 0,
    xmlTracks,
});

export async function uploadRekordboxArtwork(
    args: RekordboxArtworkArgs,
): Promise<RekordboxArtworkResult> {
    const started = Date.now();
    const locations = [
        ...new Set(
            extractPlaylists(args.xmlPath)
                .tracks.map((t) => t.location)
                .filter(Boolean),
        ),
    ];
    const result = emptyResult(locations.length);

    const libraryDir = findRekordboxLibrary(args.libraryDir ?? undefined);
    if (!libraryDir) {
        result.unavailable = 'no Rekordbox library on this computer';
        uploadLog.info(`rekordbox artwork: ${result.unavailable}`);
        return result;
    }
    const auth = createPymixAuth(args);
    let art: Map<string, string>;
    try {
        const key = await fetchRekordboxLibraryKey(args.pymixUrl, auth);
        art = readRekordboxArtwork(libraryDir, key);
    } catch (err) {
        result.unavailable =
            err instanceof RekordboxLibraryError
                ? err.message
                : 'the Rekordbox library could not be read';
        uploadLog.warn(`rekordbox artwork: ${result.unavailable} ${describeError(err)}`);
        return result;
    }

    const images = matchArtwork(locations, art);
    result.withArt = images.size;
    if (images.size === 0) {
        uploadLog.info(
            `rekordbox artwork: none of ${locations.length} XML tracks has artwork in Rekordbox`,
        );
        return result;
    }

    const candidates = [...images.keys()];
    const needed: string[] = [];
    for (let i = 0; i < candidates.length; i += NEEDED_BATCH) {
        const res = await post<{ needed: string[]; not_in_library: number }>(
            auth,
            `${args.pymixUrl}/rekordbox/artwork/needed`,
            { locations: candidates.slice(i, i + NEEDED_BATCH) },
        );
        needed.push(...res.needed);
        result.notInLibrary += res.not_in_library;
    }
    result.needed = needed.length;

    for (let i = 0; i < needed.length; i += ARTWORK_BATCH) {
        const batch: Array<{ data: string; location: string }> = [];
        for (const location of needed.slice(i, i + ARTWORK_BATCH)) {
            try {
                const bytes = fs.readFileSync(images.get(location)!);
                if (bytes.length > MAX_IMAGE_BYTES) {
                    result.failed.push({ location, reason: 'image too large' });
                    continue;
                }
                batch.push({ data: bytes.toString('base64'), location });
            } catch (err) {
                result.failed.push({
                    location,
                    reason: `could not read the image: ${describeError(err)}`,
                });
            }
        }
        if (batch.length === 0) continue;
        try {
            const res = await post<{
                already_had_art: number;
                embedded: number;
                failed: Array<{ location: string; reason: string }>;
                not_in_library: number;
            }>(auth, `${args.pymixUrl}/rekordbox/artwork`, { images: batch });
            result.embedded += res.embedded;
            result.alreadyHadArt += res.already_had_art;
            result.notInLibrary += res.not_in_library;
            result.failed.push(...res.failed);
        } catch (err) {
            const reason = describeError(err);
            for (const { location } of batch) result.failed.push({ location, reason });
        }
    }

    uploadLog.info(
        `rekordbox artwork: ${locations.length} XML tracks, ${result.withArt} with art in Rekordbox, ` +
            `${result.needed} needed, ${result.embedded} embedded, ${result.alreadyHadArt} already had art, ` +
            `${result.failed.length} failed, in ${Date.now() - started} ms`,
    );
    for (const f of result.failed.slice(0, 20)) {
        uploadLog.warn(`rekordbox artwork: ${f.location}: ${f.reason}`);
    }
    return result;
}

function describeError(err: unknown): string {
    if (isAxiosError(err)) {
        return err.response ? `HTTP ${err.response.status}` : (err.code ?? err.message);
    }
    return String(err);
}

async function post<T>(auth: PymixAuth, url: string, body: unknown): Promise<T> {
    const res = await withPymixAuth<T>(auth, (cookie) =>
        axios.post(url, body, {
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            httpsAgent,
            maxBodyLength: Infinity,
            timeout: 120_000,
        }),
    );
    return res.data;
}

ipcMain.handle(
    'sync:upload-rekordbox-artwork',
    async (_event, args: RekordboxArtworkArgs): Promise<RekordboxArtworkResult> =>
        uploadRekordboxArtwork(args),
);
