import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// ── Reading the user's Rekordbox library straight from master.db (subbox-app#344) ──
//
// So a Rekordbox user can upload without first exporting an XML (#342). The
// records read here are turned into the same Rekordbox XML that export would
// give (#346), and everything after that is the existing XML upload.
//
// master.db is SQLCipher-encrypted with one key shared by every install. The key
// is never in this repo: pymix serves it (laker-93/pymix#380) and the caller
// passes it in. It stays in memory, is never written anywhere and never logged.
//
// **Read-only, always against a copy.** master.db, -wal and -shm are copied to a
// temp dir and the copy is opened `readonly`; the original is never opened. That
// also works while Rekordbox is running: a copy taken with Rekordbox open held
// exactly the collection its export wrote minutes later (#343).
//
// What the export does and so what this does, all measured on a real library
// against Rekordbox's own XML export of it (#343):
//   - BPM is stored ×100, rating 0–5 (×51 in the XML), DateAdded is StockDate.
//   - FolderPath is kept as stored, doubled slashes and all (`//Users/…`): the
//     export writes it that way and the XML path must stay byte-identical.
//   - Hot cue Kind runs 1,2,3,5,6,7,8,9 for A–H: Kind 4 is never used. Kind 0 is
//     a memory cue.
//   - A playlist whose parent chain doesn't reach the root is left out, as the
//     export leaves it out.

type SqliteConstructor = new (file: string, options: { readonly: boolean }) => SqliteDatabase;
/** The native module, loaded only when a library is read (#348): a module that
 *  fails to load can only break this feature, never the app's startup. */
type SqliteDatabase = {
    close(): void;
    pragma(source: string): unknown;
    prepare(source: string): {
        all(...params: unknown[]): unknown[];
        get(...params: unknown[]): unknown;
    };
};

/** `DBVersion`s the reader has been checked against (#343). */
export const SUPPORTED_DB_VERSIONS = ['6000'];

export const MASTER_DB = 'master.db';

export interface RbCue {
    /** Loop end, ms; null when the cue isn't a loop. */
    endMs: null | number;
    kind: 'hot' | 'memory';
    name: string;
    /** Hot cue slot 0–7 (A–H); -1 for a memory cue. As the XML's `Num`. */
    num: number;
    startMs: number;
}

export interface RbFolder {
    children: RbNode[];
    id: string;
    name: string;
    type: 'folder';
}

export type RbNode = RbFolder | RbPlaylist;

export interface RbPlaylist {
    /** Track ids in playlist order. A track listed twice stays twice. */
    entries: string[];
    id: string;
    name: string;
    type: 'playlist';
}

export interface RbSkipped {
    id: string;
    name: string;
    reason: string;
}

export interface RbTrack {
    album: string;
    /** The ANLZ `.DAT` path as stored (`/PIONEER/USBANLZ/…`); '' when never analysed. */
    analysisDataPath: string;
    artist: string;
    /** 0 when unknown. */
    bitRate: number;
    /** BPM to 2 dp as a number (stored ×100). */
    bpm: number;
    /** `ColorID` as stored; '0' or '' is none. */
    colorId: string;
    comments: string;
    composer: string;
    cues: RbCue[];
    /** YYYY-MM-DD, from StockDate. */
    dateAdded: string;
    discNumber: number;
    /** The file's path as Rekordbox stores it, used for the XML `Location`. */
    folderPath: string;
    genre: string;
    /** `djmdContent.ID`: the XML's `TrackID`. */
    id: string;
    /** "MP3 File", "FLAC File", … as the export writes `Kind`. */
    kind: string;
    label: string;
    /** The file as a path this machine can open (doubled slashes collapsed). */
    localPath: string;
    /** `Subtitle`: what the export writes as `Mix`. */
    mix: string;
    playCount: number;
    /** 0–5 stars. */
    rating: number;
    remixer: string;
    sampleRate: number;
    size: number;
    title: string;
    /** `djmdKey.ScaleName`, e.g. "8A" or "Am"; '' when none. */
    tonality: string;
    totalTimeSec: number;
    trackNumber: number;
    year: number;
}

export interface RekordboxLibrary {
    dbVersion: string;
    /** Folders and playlists under the root, in Rekordbox's order. */
    root: RbNode[];
    /** Playlists and folders left out, with why. */
    skippedPlaylists: RbSkipped[];
    /** Tracks left out, with why (e.g. no local file). */
    skippedTracks: RbSkipped[];
    tracks: RbTrack[];
    /** Cues that couldn't be mapped (an unknown Kind), per track id. */
    warnings: string[];
}

export type RekordboxLibraryErrorCode =
    /** pymix offers no key: unset on this server (404), or this account can't upload (403). */
    | 'key-unavailable'
    /** No master.db at the path. */
    | 'not-found'
    /** The file can't be opened with the key: a wrong key, a damaged file, not a database. */
    | 'unreadable'
    /** A Rekordbox version whose schema hasn't been checked. */
    | 'unsupported-version';

export class RekordboxLibraryError extends Error {
    constructor(
        readonly code: RekordboxLibraryErrorCode,
        message: string,
        readonly detail?: string,
    ) {
        super(message);
        this.name = 'RekordboxLibraryError';
    }
}

/** The folder ANLZ paths are relative to: `AnalysisDataPath` starts `/PIONEER/USBANLZ/…`. */
export function analysisRoot(libraryDir: string): string {
    return path.join(libraryDir, 'share');
}

/** An ANLZ path from the database → a file on this machine. */
export function anlzFilePath(libraryDir: string, analysisDataPath: string): string {
    return path.join(analysisRoot(libraryDir), ...analysisDataPath.split('/').filter(Boolean));
}

/**
 * An artwork path from the database → a file on this machine. `ImagePath` is
 * relative to the same `share` folder as `AnalysisDataPath`: `/PIONEER/Artwork/…`.
 */
export function artworkFilePath(libraryDir: string, imagePath: string): string {
    return path.join(analysisRoot(libraryDir), ...imagePath.split(/[\\/]/).filter(Boolean));
}

/** Where Rekordbox 6 and 7 keep master.db on this OS; null where there's no Rekordbox (Linux). */
export function defaultRekordboxFolder(
    platform: NodeJS.Platform = process.platform,
    home = os.homedir(),
    appData = process.env.APPDATA,
): null | string {
    if (platform === 'darwin') return path.join(home, 'Library', 'Pioneer', 'rekordbox');
    if (platform === 'win32') {
        return path.join(appData || path.join(home, 'AppData', 'Roaming'), 'Pioneer', 'rekordbox');
    }
    return null;
}

/**
 * The folder holding the user's master.db, or null when none is found. `picked`
 * is a folder (or the master.db itself) the user chose; otherwise the default
 * location is tried.
 */
export function findRekordboxLibrary(picked?: string): null | string {
    const candidates: string[] = [];
    if (picked) {
        candidates.push(path.basename(picked) === MASTER_DB ? path.dirname(picked) : picked);
    } else {
        const def = defaultRekordboxFolder();
        if (def) candidates.push(def);
    }
    for (const dir of candidates) {
        if (fs.existsSync(path.join(dir, MASTER_DB))) return dir;
    }
    return null;
}

/**
 * A stored FolderPath → a path this machine can open. Rekordbox writes many as
 * `//Users/…` (1003 of 1649 tracks in #343's library); Windows paths may use
 * either slash.
 */
export function localPathOf(
    folderPath: string,
    platform: NodeJS.Platform = process.platform,
): string {
    if (platform === 'win32')
        return path.win32.normalize(folderPath.replace(/^\/+(?=[A-Za-z]:)/, ''));
    return folderPath.replace(/^\/{2,}/, '/');
}

/** {XML location → image file}, for each XML track Rekordbox has a cover for. */
export function matchArtwork(
    locations: string[],
    art: Map<string, string>,
    exists: (file: string) => boolean = fs.existsSync,
): Map<string, string> {
    const matched = new Map<string, string>();
    for (const location of locations) {
        const image = art.get(pathKey(location));
        if (image && exists(image)) matched.set(location, image);
    }
    return matched;
}

/**
 * A file path as a lookup key: the same file spelt by master.db (`FolderPath`) and
 * by the XML (`Location`) gives the same key. Windows paths are compared without
 * case, as the file system does; Unicode is NFC on both sides (macOS hands out NFD).
 */
export function pathKey(p: string, platform: NodeJS.Platform = process.platform): string {
    const nfc = p.normalize('NFC');
    return platform === 'win32'
        ? path.win32.normalize(nfc).toLowerCase()
        : path.posix.normalize(nfc.replace(/^\/{2,}/, '/'));
}

/**
 * Each track's Rekordbox artwork (subbox-app#376): {pathKey of the track's file →
 * the image file}. Rekordbox doesn't write art into WAVs, so the cover a user sees
 * there is only in its database (`djmdContent.ImagePath`), never in the file.
 * Read-only, against a copy, like `readRekordboxLibrary`.
 */
export function readRekordboxArtwork(libraryDir: string, key: string): Map<string, string> {
    const copyDir = copyLibraryDb(libraryDir);
    try {
        const db = openLibraryDb(path.join(copyDir, MASTER_DB), key);
        try {
            const rows = db
                .prepare(
                    `SELECT FolderPath, ImagePath FROM djmdContent
                     WHERE rb_local_deleted = 0 AND FolderPath != '' AND ImagePath != ''`,
                )
                .all() as Array<{ FolderPath: null | string; ImagePath: null | string }>;
            const art = new Map<string, string>();
            for (const r of rows) {
                if (!r.FolderPath || !r.ImagePath) continue;
                art.set(
                    pathKey(localPathOf(r.FolderPath)),
                    artworkFilePath(libraryDir, r.ImagePath),
                );
            }
            return art;
        } finally {
            db.close();
        }
    } finally {
        fs.rmSync(copyDir, { force: true, recursive: true });
    }
}

const FILE_KINDS: Record<number, string> = {
    1: 'MP3 File',
    4: 'M4A File',
    5: 'FLAC File',
    11: 'WAV File',
    12: 'AIFF File',
};

type ContentRow = {
    AlbumName: null | string;
    AnalysisDataPath: null | string;
    ArtistName: null | string;
    BitRate: null | number;
    BPM: null | number;
    ColorID: null | string;
    Commnt: null | string;
    ComposerName: null | string;
    DiscNo: null | number;
    DJPlayCount: null | number;
    FileSize: null | number;
    FileType: null | number;
    FolderPath: null | string;
    GenreName: null | string;
    ID: string;
    LabelName: null | string;
    Length: null | number;
    Rating: null | number;
    ReleaseYear: null | number;
    RemixerName: null | string;
    SampleRate: null | number;
    ScaleName: null | string;
    StockDate: null | string;
    Subtitle: null | string;
    Title: null | string;
    TrackNo: null | number;
};

type CueRow = {
    Comment: null | string;
    ContentID: string;
    InMsec: number;
    Kind: number;
    OutMsec: null | number;
};

type EntryRow = { ContentID: string; PlaylistID: string };

type PlaylistRow = {
    Attribute: number;
    ID: string;
    Name: null | string;
    ParentID: null | string;
    Seq: null | number;
};

/**
 * Copy master.db and its -wal / -shm into a fresh temp dir. The copy, not the
 * original, is what gets opened, and the caller removes the dir when done.
 */
export function copyLibraryDb(libraryDir: string): string {
    const src = path.join(libraryDir, MASTER_DB);
    if (!fs.existsSync(src)) {
        throw new RekordboxLibraryError('not-found', `No Rekordbox library found at ${libraryDir}`);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subbox-rekordbox-'));
    // -wal before master.db would risk a WAL newer than its database; copy the
    // database first, then the WAL that holds what was written since.
    for (const suffix of ['', '-wal', '-shm']) {
        const from = src + suffix;
        if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dir, MASTER_DB + suffix));
    }
    return dir;
}

/**
 * A `djmdCue.Kind` → the XML's hot cue `Num`. Kind 4 is never used, so A–H are
 * 1,2,3,5,6,7,8,9 (#343). null for a Kind that isn't a cue we know.
 */
export function hotCueNum(kind: number): null | number {
    if (kind >= 1 && kind <= 3) return kind - 1;
    if (kind >= 5 && kind <= 9) return kind - 2;
    return null;
}
/** Open an encrypted master.db (a copy) read-only. Pragma order is load-bearing (#139). */
export function openLibraryDb(dbFile: string, key: string): SqliteDatabase {
    const Database = loadSqlite();
    let db: SqliteDatabase;
    try {
        db = new Database(dbFile, { readonly: true });
    } catch (err) {
        throw new RekordboxLibraryError(
            'unreadable',
            'The Rekordbox library could not be opened',
            String(err),
        );
    }
    try {
        db.pragma("cipher='sqlcipher'");
        // Without legacy=4 this library doesn't use SQLCipher 4's defaults, and the
        // failure looks exactly like a wrong key ("file is not a database").
        db.pragma('legacy=4');
        // The key is a hex-like passphrase; refuse anything that could break out of the quotes.
        if (!/^[A-Za-z0-9]+$/.test(key)) throw new Error('the key has an unexpected form');
        db.pragma(`key='${key}'`);
        db.prepare('SELECT count(*) FROM sqlite_master').get();
    } catch (err) {
        db.close();
        // Never include the key in what's reported.
        const detail = String(err).split(key).join('<key>');
        throw new RekordboxLibraryError(
            'unreadable',
            'The Rekordbox library could not be read: the key is wrong or the file is damaged',
            detail,
        );
    }
    return db;
}
/** Read every record #346 needs from an open master.db. */
export function readLibrary(db: SqliteDatabase): RekordboxLibrary {
    const prop = db.prepare('SELECT DBVersion FROM djmdProperty').get() as
        | undefined
        | { DBVersion: string };
    const dbVersion = String(prop?.DBVersion ?? '');
    if (!SUPPORTED_DB_VERSIONS.includes(dbVersion)) {
        throw new RekordboxLibraryError(
            'unsupported-version',
            "This Rekordbox version isn't supported yet: export an XML from Rekordbox instead",
            `DBVersion ${dbVersion || '(none)'}`,
        );
    }

    const warnings: string[] = [];
    const skippedTracks: RbSkipped[] = [];
    const cuesByTrack = new Map<string, RbCue[]>();
    const cueRows = db
        .prepare(
            'SELECT ContentID, Kind, InMsec, OutMsec, Comment FROM djmdCue WHERE rb_local_deleted = 0 ORDER BY ContentID, InMsec',
        )
        .all() as CueRow[];
    for (const c of cueRows) {
        let cue: RbCue;
        const endMs = c.OutMsec !== null && c.OutMsec > 0 ? c.OutMsec : null;
        if (c.Kind === 0) {
            cue = { endMs, kind: 'memory', name: c.Comment ?? '', num: -1, startMs: c.InMsec };
        } else {
            const num = hotCueNum(c.Kind);
            if (num === null) {
                warnings.push(
                    `track ${c.ContentID}: cue Kind ${c.Kind} at ${c.InMsec} ms isn't a known cue, left out`,
                );
                continue;
            }
            cue = { endMs, kind: 'hot', name: c.Comment ?? '', num, startMs: c.InMsec };
        }
        const list = cuesByTrack.get(String(c.ContentID)) ?? [];
        list.push(cue);
        cuesByTrack.set(String(c.ContentID), list);
    }

    const name = (table: string, alias: string, col: string) =>
        `LEFT JOIN ${table} ${alias} ON ${alias}.ID = c.${col}`;
    const rows = db
        .prepare(
            `SELECT c.ID, c.Title, c.FolderPath, c.AnalysisDataPath, c.BPM, c.Length, c.Rating, c.TrackNo, c.DiscNo,
                    c.ReleaseYear, c.Commnt, c.FileType, c.FileSize, c.BitRate, c.SampleRate, c.StockDate, c.ColorID, c.Subtitle,
                    c.DJPlayCount,
                    ar.Name AS ArtistName, al.Name AS AlbumName, g.Name AS GenreName, k.ScaleName,
                    co.Name AS ComposerName, rm.Name AS RemixerName, lb.Name AS LabelName
             FROM djmdContent c
             ${name('djmdArtist', 'ar', 'ArtistID')}
             ${name('djmdAlbum', 'al', 'AlbumID')}
             ${name('djmdGenre', 'g', 'GenreID')}
             ${name('djmdKey', 'k', 'KeyID')}
             ${name('djmdArtist', 'co', 'ComposerID')}
             ${name('djmdArtist', 'rm', 'RemixerID')}
             ${name('djmdLabel', 'lb', 'LabelID')}
             WHERE c.rb_local_deleted = 0
             ORDER BY c.rowid`,
        )
        .all() as ContentRow[];

    const tracks: RbTrack[] = [];
    for (const r of rows) {
        const id = String(r.ID);
        const folderPath = r.FolderPath ?? '';
        if (!folderPath) {
            // A streaming or cloud-only track: there is no file to upload.
            skippedTracks.push({
                id,
                name: r.Title ?? '',
                reason: 'streaming or cloud only, no local file',
            });
            continue;
        }
        tracks.push({
            album: r.AlbumName ?? '',
            analysisDataPath: r.AnalysisDataPath ?? '',
            artist: r.ArtistName ?? '',
            bitRate: r.BitRate ?? 0,
            bpm: Math.round(r.BPM ?? 0) / 100,
            colorId: r.ColorID ?? '',
            comments: (r.Commnt ?? '').replace(/[\r\n]/g, ''),
            composer: r.ComposerName ?? '',
            cues: cuesByTrack.get(id) ?? [],
            dateAdded: r.StockDate ?? '',
            discNumber: r.DiscNo ?? 0,
            folderPath,
            genre: r.GenreName ?? '',
            id,
            kind: FILE_KINDS[r.FileType ?? -1] ?? '',
            label: r.LabelName ?? '',
            localPath: localPathOf(folderPath),
            mix: r.Subtitle ?? '',
            playCount: r.DJPlayCount ?? 0,
            rating: r.Rating ?? 0,
            remixer: r.RemixerName ?? '',
            sampleRate: r.SampleRate ?? 0,
            size: r.FileSize ?? 0,
            title: r.Title ?? '',
            tonality: r.ScaleName ?? '',
            totalTimeSec: r.Length ?? 0,
            trackNumber: r.TrackNo ?? 0,
            year: r.ReleaseYear ?? 0,
        });
    }

    const { root, skippedPlaylists } = readTree(db, new Set(tracks.map((t) => t.id)));
    return { dbVersion, root, skippedPlaylists, skippedTracks, tracks, warnings };
}

function loadSqlite(): SqliteConstructor {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('better-sqlite3-multiple-ciphers') as SqliteConstructor;
}

const ATTR_PLAYLIST = 0;
const ATTR_FOLDER = 1;
const ATTR_SMART = 4;
const ROOT_ID = 'root';

/**
 * The whole read: copy, open the copy, read, close, delete the copy. The key
 * comes from pymix (`fetchRekordboxLibraryKey`).
 */
export function readRekordboxLibrary(libraryDir: string, key: string): RekordboxLibrary {
    const copyDir = copyLibraryDb(libraryDir);
    try {
        const db = openLibraryDb(path.join(copyDir, MASTER_DB), key);
        try {
            return readLibrary(db);
        } finally {
            db.close();
        }
    } finally {
        fs.rmSync(copyDir, { force: true, recursive: true });
    }
}

function readTree(db: SqliteDatabase, trackIds: Set<string>) {
    const rows = db
        .prepare(
            'SELECT ID, Name, Attribute, ParentID, Seq FROM djmdPlaylist WHERE rb_local_deleted = 0',
        )
        .all() as PlaylistRow[];
    const entryRows = db
        .prepare(
            'SELECT PlaylistID, ContentID FROM djmdSongPlaylist WHERE rb_local_deleted = 0 ORDER BY PlaylistID, TrackNo',
        )
        .all() as EntryRow[];
    const entries = new Map<string, string[]>();
    for (const e of entryRows) {
        const id = String(e.ContentID);
        if (!trackIds.has(id)) continue; // a deleted or skipped track
        const list = entries.get(String(e.PlaylistID)) ?? [];
        list.push(id);
        entries.set(String(e.PlaylistID), list);
    }

    const children = new Map<string, PlaylistRow[]>();
    for (const r of rows) {
        const parent = String(r.ParentID ?? ROOT_ID);
        const list = children.get(parent) ?? [];
        list.push(r);
        children.set(parent, list);
    }

    const skippedPlaylists: RbSkipped[] = [];
    const reached = new Set<string>();
    const build = (parentId: string): RbNode[] => {
        const kids = (children.get(parentId) ?? []).sort((a, b) => (a.Seq ?? 0) - (b.Seq ?? 0));
        const out: RbNode[] = [];
        for (const r of kids) {
            const id = String(r.ID);
            if (reached.has(id)) continue; // a cycle in ParentID; never seen, but never loop
            reached.add(id);
            const name = r.Name ?? '';
            if (r.Attribute === ATTR_FOLDER) {
                out.push({ children: build(id), id, name, type: 'folder' });
            } else if (r.Attribute === ATTR_PLAYLIST) {
                out.push({ entries: entries.get(id) ?? [], id, name, type: 'playlist' });
            } else if (r.Attribute === ATTR_SMART) {
                skippedPlaylists.push({ id, name, reason: 'smart playlist, not read yet' });
            } else {
                skippedPlaylists.push({ id, name, reason: `unknown playlist type ${r.Attribute}` });
            }
        }
        return out;
    };
    const root = build(ROOT_ID);

    for (const r of rows) {
        const id = String(r.ID);
        if (!reached.has(id)) {
            skippedPlaylists.push({
                id,
                name: r.Name ?? '',
                reason: 'in a folder that no longer exists',
            });
        }
    }
    return { root, skippedPlaylists };
}
