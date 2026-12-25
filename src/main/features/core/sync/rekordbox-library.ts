import { app, dialog, ipcMain } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { PlaylistPreview, playlistPreviews } from '/@/main/features/core/sync';
import { createPymixAuth } from '/@/main/features/core/sync/pymix-auth';
import {
    defaultRekordboxFolder,
    findRekordboxLibrary,
    RbSkipped,
    readRekordboxLibrary,
    RekordboxLibraryError,
} from '/@/main/features/core/sync/rekordbox-db';
import { writeRekordboxLibraryXml } from '/@/main/features/core/sync/rekordbox-db-xml';
import { fetchRekordboxLibraryKey } from '/@/main/features/core/sync/rekordbox-library-key';
import { uploadLog } from '/@/main/features/core/sync/upload-telemetry';
import { LIBRARY_XML_PREFIX } from '/@/shared/constants/rekordbox';

// ── Upload (Rekordbox) from the user's library, no XML export (#347) ────────
//
// The screen asks for the library's status first: is there a master.db here, and
// does pymix serve the key? With both, it offers "Your Rekordbox library". Reading
// it builds the same XML Rekordbox would export (#344–#346) and hands back that
// file's path and playlist list. From there the screen goes through the existing
// XML upload, exactly as for a file the user picked.
//
// No key (pymix 404s or 403s) means the server has switched library reads off, or
// the account can't upload: the screen shows only the XML picker, with no error.

export interface RekordboxLibraryRead {
    previews: PlaylistPreview[];
    skippedPlaylists: RbSkipped[];
    skippedTracks: RbSkipped[];
    warnings: string[];
    xmlPath: string;
}

export interface RekordboxLibraryStatus {
    /** pymix serves the key, so the library can be read. */
    available: boolean;
    /** The folder holding master.db, or null when none is found. */
    path: null | string;
    /** Why `available` is false, for the log; the screen shows nothing for it. */
    reason?: string;
}

interface PymixArgs {
    pymixUrl: string;
    serverId?: string;
    username: string;
}

/** Built XMLs are kept here, the newest few only: pymix archives the uploaded copy. */
const KEEP_XMLS = 3;

function pruneOldXmls(dir: string) {
    try {
        const files = fs
            .readdirSync(dir)
            .filter((f) => f.startsWith(LIBRARY_XML_PREFIX) && f.endsWith('.xml'))
            .sort()
            .reverse();
        for (const f of files.slice(KEEP_XMLS)) fs.rmSync(path.join(dir, f), { force: true });
    } catch {
        // Housekeeping only.
    }
}

function xmlDir(): string {
    return path.join(app.getPath('userData'), 'rekordbox-library');
}

ipcMain.handle(
    'sync:rekordbox-library-status',
    async (
        _event,
        args: PymixArgs & { picked?: null | string },
    ): Promise<RekordboxLibraryStatus> => {
        const found =
            findRekordboxLibrary(args.picked ?? undefined) ??
            (args.picked ? findRekordboxLibrary() : null);
        if (!found) return { available: false, path: null, reason: 'no master.db found' };
        try {
            // Fetched only to learn whether the server offers it; dropped straight away.
            await fetchRekordboxLibraryKey(args.pymixUrl, createPymixAuth(args));
            return { available: true, path: found };
        } catch (err) {
            const reason =
                err instanceof RekordboxLibraryError
                    ? `${err.message} (${err.detail ?? ''})`
                    : String(err);
            uploadLog.info(`rekordbox library: not offered, ${reason}`);
            return { available: false, path: found, reason };
        }
    },
);

ipcMain.handle('sync:select-rekordbox-library', async (): Promise<null | string> => {
    const def = defaultRekordboxFolder();
    const result = await dialog.showOpenDialog({
        defaultPath: def && fs.existsSync(def) ? def : undefined,
        properties: ['openDirectory'],
        title: 'Select your Rekordbox library folder (the one with master.db in it)',
    });
    const picked = result.filePaths[0];
    if (!picked) return null;
    const found = findRekordboxLibrary(picked);
    if (!found) {
        throw new Error(
            `${path.basename(picked)} has no master.db in it. Pick Rekordbox's own folder: ` +
                `on a Mac it is Library/Pioneer/rekordbox in your home folder, on Windows ` +
                `AppData\\Roaming\\Pioneer\\rekordbox.`,
        );
    }
    return found;
});

ipcMain.handle(
    'sync:read-rekordbox-library',
    async (_event, args: PymixArgs & { libraryDir: string }): Promise<RekordboxLibraryRead> => {
        const started = Date.now();
        try {
            const key = await fetchRekordboxLibraryKey(args.pymixUrl, createPymixAuth(args));
            const library = readRekordboxLibrary(args.libraryDir, key);
            const dir = xmlDir();
            const { file, warnings } = writeRekordboxLibraryXml(
                library,
                args.libraryDir,
                dir,
                new Date(),
                app.getVersion(),
            );
            pruneOldXmls(dir);
            uploadLog.info(
                `rekordbox library: read ${library.tracks.length} tracks, ` +
                    `${library.skippedTracks.length} skipped, ${library.skippedPlaylists.length} playlists left out, ` +
                    `${warnings.length} warnings, DBVersion ${library.dbVersion}, in ${Date.now() - started} ms`,
            );
            for (const w of warnings.slice(0, 20)) uploadLog.warn(`rekordbox library: ${w}`);
            return {
                previews: playlistPreviews(file),
                skippedPlaylists: library.skippedPlaylists,
                skippedTracks: library.skippedTracks,
                warnings,
                xmlPath: file,
            };
        } catch (err) {
            if (err instanceof RekordboxLibraryError) {
                uploadLog.warn(
                    `rekordbox library: ${err.code}: ${err.message} ${err.detail ?? ''}`,
                );
                // Electron passes only the message across IPC; the code goes in front of
                // it so the screen can tell the cases apart.
                throw new Error(`[${err.code}] ${err.message}`);
            }
            uploadLog.error(`rekordbox library: read failed: ${String(err)}`);
            throw err;
        }
    },
);
