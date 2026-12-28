// eslint-disable-next-line @typescript-eslint/no-require-imports
const Database = require('better-sqlite3-multiple-ciphers');
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
    ANCHOR_TOLERANCE_MS,
    anchorsFromBeats,
    AnlzParseError,
    parsePqtz,
    PqtzBeat,
    readPqtzFile,
} from '../src/main/features/core/sync/rekordbox-anlz';
// subbox-app#344/#345: reading the Rekordbox library straight from master.db and
// the ANLZ files. Runs under Electron as Node (`pnpm check:rekordbox-library`),
// because that's the runtime the native SQLCipher module ships for.
//
// The fixture database is built here, encrypted with a TEST key the same way
// Rekordbox encrypts master.db. The real key is never in this repo (#139). The
// reader was also checked against a real 1567-track library and Rekordbox's own
// export of it (#343): every field, cue, playlist and grid matched.
import {
    anlzFilePath,
    artworkFilePath,
    findRekordboxLibrary,
    hotCueNum,
    localPathOf,
    MASTER_DB,
    matchArtwork,
    pathKey,
    RbFolder,
    RbNode,
    RbPlaylist,
    readRekordboxArtwork,
    readRekordboxLibrary,
    RekordboxLibraryError,
} from '../src/main/features/core/sync/rekordbox-db';
import {
    buildRekordboxXml,
    locationOf,
    writeRekordboxLibraryXml,
    xmlAttr,
} from '../src/main/features/core/sync/rekordbox-db-xml';
import { extractPlaylists } from '../src/main/features/core/sync/rekordbox-xml';
import { LIBRARY_XML_PREFIX } from '../src/shared/constants/rekordbox';

const TEST_KEY = 'subboxtestkey0123456789abcdef';

let failures = 0;
function anlz(tags: Buffer[]): Buffer {
    const head = Buffer.alloc(28);
    head.write('PMAI', 0, 'latin1');
    head.writeUInt32BE(28, 4);
    const body = Buffer.concat(tags);
    head.writeUInt32BE(28 + body.length, 8);
    return Buffer.concat([head, body]);
}

// ── ANLZ fixtures ─────────────────────────────────────────────────────────────

/** Rekordbox's own beats: exact positions rounded to whole ms, as PQTZ stores them. */
function beatsAt(
    trueBpm: number,
    storedTempo: number,
    startMs: number,
    n: number,
    firstBeat = 1,
): PqtzBeat[] {
    return Array.from({ length: n }, (_, i) => ({
        beat: ((firstBeat - 1 + i) % 4) + 1,
        tempo: storedTempo,
        timeMs: Math.round(startMs + (i * 60000) / trueBpm),
    }));
}

function check(name: string, fn: () => void) {
    try {
        fn();
        console.log(`  ok  ${name}`);
    } catch (err) {
        failures++;
        console.log(
            `  FAIL ${name}\n       ${String((err as Error).message)
                .split('\n')
                .join('\n       ')}`,
        );
    }
}

function pqtzTag(beats: PqtzBeat[]): Buffer {
    const header = Buffer.alloc(12);
    header.writeUInt32BE(0, 0);
    header.writeUInt32BE(0x80000, 4);
    header.writeUInt32BE(beats.length, 8);
    const body = Buffer.alloc(beats.length * 8);
    beats.forEach((b, i) => {
        body.writeUInt16BE(b.beat, i * 8);
        body.writeUInt16BE(b.tempo, i * 8 + 2);
        body.writeUInt32BE(b.timeMs, i * 8 + 4);
    });
    return tag('PQTZ', header, body);
}

function tag(fourcc: string, header: Buffer, body: Buffer): Buffer {
    const head = Buffer.alloc(12);
    head.write(fourcc, 0, 'latin1');
    head.writeUInt32BE(12 + header.length, 4);
    head.writeUInt32BE(12 + header.length + body.length, 8);
    return Buffer.concat([head, header, body]);
}

/** Where the anchors put each beat, and whether its bar number is right. */
function worstError(anchors: ReturnType<typeof anchorsFromBeats>, beats: PqtzBeat[]) {
    let j = 0;
    let worst = 0;
    let barsRight = true;
    for (const b of beats) {
        while (j + 1 < anchors.length && Number(anchors[j + 1].inizio) * 1000 <= b.timeMs + 0.5)
            j++;
        const a = anchors[j];
        const per = 60000 / Number(a.bpm);
        const k = Math.round((b.timeMs - Number(a.inizio) * 1000) / per);
        worst = Math.max(worst, Math.abs(Number(a.inizio) * 1000 + k * per - b.timeMs));
        if (((a.battito - 1 + k) % 4) + 1 !== b.beat) barsRight = false;
    }
    return { barsRight, worst };
}

console.log('ANLZ / PQTZ (#345)');

check('reads PQTZ past other tags, values as stored', () => {
    const beats = beatsAt(138, 13800, 32, 8);
    const buf = anlz([
        tag('PPTH', Buffer.alloc(4), Buffer.from('?/a.mp3')),
        pqtzTag(beats),
        tag('PVBR', Buffer.alloc(4), Buffer.alloc(16)),
    ]);
    assert.deepEqual(parsePqtz(buf), beats);
});

check('no PQTZ, or an empty one, is no grid', () => {
    assert.deepEqual(parsePqtz(anlz([tag('PPTH', Buffer.alloc(4), Buffer.alloc(8))])), []);
    assert.deepEqual(parsePqtz(anlz([pqtzTag([])])), []);
    assert.deepEqual(anchorsFromBeats([]), []);
});

check('a missing ANLZ file is no grid, not an error', () => {
    assert.deepEqual(
        readPqtzFile(path.join(os.tmpdir(), `no-such-${crypto.randomUUID()}`, 'ANLZ0000.DAT')),
        [],
    );
});

check('not ANLZ, or cut short, is an AnlzParseError (a per-track warning)', () => {
    assert.throws(() => parsePqtz(Buffer.from('RIFF....WAVEfmt ')), AnlzParseError);
    const whole = anlz([pqtzTag(beatsAt(128, 12800, 0, 16))]);
    assert.throws(() => parsePqtz(whole.subarray(0, whole.length - 20)), AnlzParseError);
});

check('constant tempo whose spacing is exact: one anchor, at the first beat, no offset', () => {
    const beats = beatsAt(120, 12000, 32, 400); // 500 ms a beat, no rounding drift
    const anchors = anchorsFromBeats(beats);
    assert.equal(anchors.length, 1);
    // PQTZ times are the times Rekordbox's export writes: nothing is added or taken off (#343).
    assert.deepEqual(anchors[0], { battito: 1, bpm: '120.00', inizio: '0.032', metro: '4/4' });
});

check('beats that drift from the 2 dp BPM get re-anchored; every beat within 1 ms', () => {
    // The real tempo is 134.1349, stored as 134.13: one anchor drifts ~12 ms by
    // the end, which is what Rekordbox's own export does to such tracks (up to 30 ms, #345).
    const beats = beatsAt(134.1349, 13413, 226, 715);
    const anchors = anchorsFromBeats(beats);
    assert.ok(anchors.length > 1, 'expected re-anchoring');
    const { barsRight, worst } = worstError(anchors, beats);
    assert.ok(worst <= ANCHOR_TOLERANCE_MS + 1e-9, `worst ${worst} ms`);
    assert.ok(barsRight);
    const single = worstError([anchors[0]], beats);
    assert.ok(single.worst > 10, `a single anchor should drift, got ${single.worst} ms`);
});

check('a tempo change starts a new anchor at that beat', () => {
    const a = beatsAt(128, 12800, 100, 64);
    const last = a[a.length - 1];
    const b = beatsAt(130, 13000, last.timeMs + Math.round(60000 / 128), 64, (last.beat % 4) + 1);
    const anchors = anchorsFromBeats([...a, ...b]);
    assert.deepEqual(
        anchors.map((x) => x.bpm),
        ['128.00', '130.00'],
    );
    assert.equal(Number(anchors[1].inizio) * 1000, b[0].timeMs);
});

check('a bar that restarts (beat number jumps) starts a new anchor', () => {
    const beats = beatsAt(120, 12000, 0, 10);
    beats[6] = { ...beats[6], beat: 1 }; // a downbeat moved by hand in Rekordbox
    for (let i = 7; i < beats.length; i++) beats[i] = { ...beats[i], beat: ((i - 6) % 4) + 1 };
    const anchors = anchorsFromBeats(beats);
    assert.equal(anchors.length, 2);
    assert.equal(anchors[1].battito, 1);
    assert.ok(worstError(anchors, beats).barsRight);
});

// ── The master.db fixture ─────────────────────────────────────────────────────

console.log('master.db (#344)');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'check-rekordbox-library-'));
const libDir = path.join(work, 'rekordbox');
fs.mkdirSync(libDir);
const musicDir = path.join(work, 'music');
fs.mkdirSync(musicDir);
for (const f of ['a.mp3', 'b & c.flac', 'd.wav']) fs.writeFileSync(path.join(musicDir, f), 'audio');

function buildFixture(file: string, opts: { dbVersion?: string; key?: string } = {}) {
    const db = new Database(file);
    db.pragma("cipher='sqlcipher'");
    db.pragma('legacy=4');
    db.pragma(`key='${opts.key ?? TEST_KEY}'`);
    const common = 'rb_local_deleted TINYINT(1) DEFAULT 0';
    db.exec(`
        CREATE TABLE djmdProperty (DBID VARCHAR(255), DBVersion VARCHAR(255));
        CREATE TABLE djmdContent (ID VARCHAR(255), FolderPath VARCHAR(255), Title VARCHAR(255), ArtistID VARCHAR(255),
            AlbumID VARCHAR(255), GenreID VARCHAR(255), KeyID VARCHAR(255), ComposerID VARCHAR(255), RemixerID VARCHAR(255),
            LabelID VARCHAR(255), BPM INTEGER, Length INTEGER, Rating INTEGER, TrackNo INTEGER, DiscNo INTEGER,
            ReleaseYear INTEGER, Commnt TEXT, FileType INTEGER, FileSize INTEGER, BitRate INTEGER, SampleRate INTEGER,
            StockDate VARCHAR(255), ColorID VARCHAR(255), DJPlayCount INTEGER, AnalysisDataPath VARCHAR(255),
            Subtitle VARCHAR(255), ImagePath VARCHAR(255), ${common});
        CREATE TABLE djmdArtist (ID VARCHAR(255), Name VARCHAR(255), ${common});
        CREATE TABLE djmdAlbum (ID VARCHAR(255), Name VARCHAR(255), ${common});
        CREATE TABLE djmdGenre (ID VARCHAR(255), Name VARCHAR(255), ${common});
        CREATE TABLE djmdKey (ID VARCHAR(255), ScaleName VARCHAR(255), ${common});
        CREATE TABLE djmdLabel (ID VARCHAR(255), Name VARCHAR(255), ${common});
        CREATE TABLE djmdCue (ID VARCHAR(255), ContentID VARCHAR(255), InMsec INTEGER, OutMsec INTEGER, Kind INTEGER,
            Color INTEGER, ColorTableIndex INTEGER, Comment VARCHAR(255), ${common});
        CREATE TABLE djmdPlaylist (ID VARCHAR(255), Seq INTEGER, Name VARCHAR(255), Attribute INTEGER,
            ParentID VARCHAR(255), SmartList TEXT, ${common});
        CREATE TABLE djmdSongPlaylist (ID VARCHAR(255), PlaylistID VARCHAR(255), ContentID VARCHAR(255),
            TrackNo INTEGER, ${common});
    `);
    db.prepare('INSERT INTO djmdProperty VALUES (?, ?)').run('db1', opts.dbVersion ?? '6000');
    db.prepare(
        "INSERT INTO djmdArtist (ID, Name) VALUES ('ar1', 'Skee Mask'), ('ar2', 'A Composer'), ('ar3', 'A Remixer')",
    ).run();
    db.prepare("INSERT INTO djmdAlbum (ID, Name) VALUES ('al1', 'C')").run();
    db.prepare("INSERT INTO djmdGenre (ID, Name) VALUES ('g1', 'Techno')").run();
    db.prepare("INSERT INTO djmdKey (ID, ScaleName) VALUES ('k1', '8A')").run();
    db.prepare("INSERT INTO djmdLabel (ID, Name) VALUES ('lb1', 'Ilian Tape')").run();
    const content = db.prepare(
        `INSERT INTO djmdContent (ID, FolderPath, Title, ArtistID, AlbumID, GenreID, KeyID, ComposerID, RemixerID, LabelID,
            BPM, Length, Rating, TrackNo, DiscNo, ReleaseYear, Commnt, FileType, FileSize, BitRate, SampleRate, StockDate,
            ColorID, DJPlayCount, AnalysisDataPath, rb_local_deleted)
         VALUES (@ID, @FolderPath, @Title, @ArtistID, 'al1', 'g1', @KeyID, @ComposerID, @RemixerID, @LabelID, @BPM, 300, @Rating,
            3, 1, 2019, @Commnt, @FileType, 1234, 320, 44100, '2026-02-02', '0', 7, @AnalysisDataPath, @deleted)`,
    );
    const base = {
        AnalysisDataPath: '',
        ArtistID: 'ar1',
        BPM: 13800,
        Commnt: '',
        ComposerID: null,
        deleted: 0,
        FileType: 1,
        KeyID: null,
        LabelID: null,
        Rating: 0,
        RemixerID: null,
    };
    // Rekordbox stores many paths with a doubled leading slash.
    content.run({
        ...base,
        AnalysisDataPath: '/PIONEER/USBANLZ/abc/def/ANLZ0000.DAT',
        BPM: 12000,
        Commnt: 'line one\r\nline two',
        ComposerID: 'ar2',
        FolderPath: `/${path.join(musicDir, 'a.mp3')}`,
        ID: '101',
        KeyID: 'k1',
        LabelID: 'lb1',
        Rating: 3,
        RemixerID: 'ar3',
        Title: 'Bassline Dub',
    });
    content.run({
        ...base,
        FileType: 5,
        FolderPath: path.join(musicDir, 'b & c.flac'),
        ID: '102',
        Rating: 5,
        Title: 'B and C',
    });
    content.run({
        ...base,
        deleted: 1,
        FileType: 11,
        FolderPath: path.join(musicDir, 'd.wav'),
        ID: '103',
        Title: 'In the trash',
    });
    content.run({ ...base, FolderPath: '', ID: '104', Title: 'Streaming only' });
    content.run({
        ...base,
        FileType: 11,
        FolderPath: path.join(musicDir, 'gone.wav'),
        ID: '105',
        Title: 'File gone',
    });
    // The export's Mix is djmdContent.Subtitle.
    db.prepare("UPDATE djmdContent SET Subtitle = 'Original Mix' WHERE ID = '101'").run();
    const cue = db.prepare(
        'INSERT INTO djmdCue (ID, ContentID, InMsec, OutMsec, Kind, Color, ColorTableIndex, Comment, rb_local_deleted) VALUES (?, ?, ?, ?, ?, -1, NULL, ?, ?)',
    );
    cue.run('c1', '101', 500, -1, 1, 'mycue1', 0); // A
    cue.run('c2', '101', 1000, -1, 5, '', 0); // D: Kind 5, because Rekordbox skips 4
    cue.run('c3', '101', 2000, -1, 9, '', 0); // H
    cue.run('c4', '101', 3000, 5000, 3, 'a loop', 0); // C, a loop
    cue.run('c5', '101', 4000, -1, 0, 'memory', 0); // a memory cue
    cue.run('c6', '101', 4500, 6500, 0, '', 0); // a memory loop
    cue.run('c7', '101', 6000, -1, 4, '', 0); // Kind 4: never written by Rekordbox
    cue.run('c8', '101', 7000, -1, 2, 'deleted cue', 1);
    const pl = db.prepare(
        'INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, SmartList, rb_local_deleted) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    // root → Folder 1 → Folder 2 → Folder 3 → Deep; root's children out of Seq order on purpose.
    pl.run('p-top', 2, 'Top list', 0, 'root', null, 0);
    pl.run('f1', 1, 'Folder 1', 1, 'root', null, 0);
    pl.run('f2', 1, 'Folder 2', 1, 'f1', null, 0);
    pl.run('f3', 1, 'Folder 3', 1, 'f2', null, 0);
    pl.run('p-deep', 1, 'Deep', 0, 'f3', null, 0);
    pl.run('p-smart', 3, 'Smart', 4, 'root', '<NODE/>', 0);
    pl.run('p-orphan', 1, 'Orphan', 0, 'gone-folder', null, 0);
    pl.run('p-deleted', 4, 'Deleted list', 0, 'root', null, 1);
    const entry = db.prepare(
        'INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, rb_local_deleted) VALUES (?, ?, ?, ?, ?)',
    );
    entry.run('e1', 'p-top', '102', 2, 0);
    entry.run('e2', 'p-top', '101', 1, 0);
    entry.run('e3', 'p-top', '102', 3, 0); // listed twice: kept twice
    entry.run('e4', 'p-top', '103', 4, 0); // a deleted track
    entry.run('e5', 'p-top', '104', 5, 0); // a streaming-only track
    entry.run('e6', 'p-top', '101', 6, 1); // a deleted entry
    entry.run('e7', 'p-deep', '105', 1, 0);
    // Artwork (#376): 101's image is on disk, 102's is not; 105 has none.
    db.prepare(
        "UPDATE djmdContent SET ImagePath = '/PIONEER/Artwork/00a/b101.jpg' WHERE ID = '101'",
    ).run();
    db.prepare(
        "UPDATE djmdContent SET ImagePath = '/PIONEER/Artwork/00b/b102.jpg' WHERE ID = '102'",
    ).run();
    db.prepare("UPDATE djmdContent SET ImagePath = '' WHERE ID = '105'").run();
    db.close();
}

const dbFile = path.join(libDir, MASTER_DB);
buildFixture(dbFile);
const before = crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex');
const beforeMtime = fs.statSync(dbFile).mtimeMs;
const copies = () =>
    new Set(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('subbox-rekordbox-')));
const copiesBefore = copies();
const lib = readRekordboxLibrary(libDir, TEST_KEY);
const copiesAfter = copies();

check('the original master.db is never changed (a copy is opened)', () => {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex'), before);
    assert.equal(fs.statSync(dbFile).mtimeMs, beforeMtime);
    assert.deepEqual(fs.readdirSync(libDir), [MASTER_DB]);
});

check('the temp copy is deleted afterwards', () => {
    assert.deepEqual(
        [...copiesAfter].filter((d) => !copiesBefore.has(d)),
        [],
    );
});

check('deleted rows are left out; a track with no file path is skipped with a reason', () => {
    assert.deepEqual(
        lib.tracks.map((t) => t.id),
        ['101', '102', '105'],
    );
    assert.deepEqual(
        lib.skippedTracks.map((s) => [s.id, s.reason]),
        [['104', 'streaming or cloud only, no local file']],
    );
});

check('a track whose file is gone is kept, as the export keeps it', () => {
    // The XML path's existing missing-file report handles it.
    assert.ok(lib.tracks.find((t) => t.id === '105'));
});

check('encodings: BPM /100, rating 0–5, kind, DateAdded, CR/LF stripped, joined names', () => {
    const t = lib.tracks.find((x) => x.id === '101')!;
    assert.equal(t.bpm, 120);
    assert.equal(t.rating, 3);
    assert.equal(t.kind, 'MP3 File');
    assert.equal(lib.tracks.find((x) => x.id === '102')!.kind, 'FLAC File');
    assert.equal(t.dateAdded, '2026-02-02');
    assert.equal(t.comments, 'line oneline two');
    assert.deepEqual(
        [t.artist, t.album, t.genre, t.tonality, t.composer, t.remixer, t.label],
        ['Skee Mask', 'C', 'Techno', '8A', 'A Composer', 'A Remixer', 'Ilian Tape'],
    );
    assert.deepEqual(
        [
            t.totalTimeSec,
            t.trackNumber,
            t.discNumber,
            t.year,
            t.size,
            t.bitRate,
            t.sampleRate,
            t.playCount,
        ],
        [300, 3, 1, 2019, 1234, 320, 44100, 7],
    );
});

check('FolderPath kept as stored for Location; localPath opens the file', () => {
    const t = lib.tracks.find((x) => x.id === '101')!;
    assert.ok(t.folderPath.startsWith('//'));
    assert.ok(fs.existsSync(t.localPath));
    assert.equal(localPathOf('//Users/me/a.mp3', 'darwin'), '/Users/me/a.mp3');
    assert.equal(localPathOf('/C:/Users/me/a.mp3', 'win32'), 'C:\\Users\\me\\a.mp3');
    assert.equal(localPathOf('C:/Users/me/a.mp3', 'win32'), 'C:\\Users\\me\\a.mp3');
});

check(
    'cues: Kind 1,2,3,5..9 → Num 0..7; Kind 0 memory; loops; Kind 4 warned; deleted left out',
    () => {
        assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map(hotCueNum), [
            0,
            1,
            2,
            null,
            3,
            4,
            5,
            6,
            7,
        ]);
        const t = lib.tracks.find((x) => x.id === '101')!;
        assert.deepEqual(t.cues, [
            { endMs: null, kind: 'hot', name: 'mycue1', num: 0, startMs: 500 },
            { endMs: null, kind: 'hot', name: '', num: 3, startMs: 1000 },
            { endMs: null, kind: 'hot', name: '', num: 7, startMs: 2000 },
            { endMs: 5000, kind: 'hot', name: 'a loop', num: 2, startMs: 3000 },
            { endMs: null, kind: 'memory', name: 'memory', num: -1, startMs: 4000 },
            { endMs: 6500, kind: 'memory', name: '', num: -1, startMs: 4500 },
        ]);
        assert.equal(lib.warnings.length, 1);
        assert.match(lib.warnings[0], /Kind 4/);
    },
);

check('the tree: Seq order, three folders deep, duplicate entries kept, order by TrackNo', () => {
    const names = (nodes: RbNode[]) => nodes.map((n) => n.name);
    assert.deepEqual(names(lib.root), ['Folder 1', 'Top list']);
    const f1 = lib.root[0] as RbFolder;
    const f3 = (f1.children[0] as RbFolder).children[0] as RbFolder;
    assert.equal(f3.name, 'Folder 3');
    assert.deepEqual((f3.children[0] as RbPlaylist).entries, ['105']);
    assert.deepEqual((lib.root[1] as RbPlaylist).entries, ['101', '102', '102']);
});

check('smart and orphaned playlists are left out with a reason; deleted ones silently', () => {
    assert.deepEqual(lib.skippedPlaylists.map((s) => [s.name, s.reason]).sort(), [
        ['Orphan', 'in a folder that no longer exists'],
        ['Smart', 'smart playlist, not read yet'],
    ]);
});

check('ANLZ paths resolve under share/', () => {
    assert.equal(
        anlzFilePath('/lib', '/PIONEER/USBANLZ/abc/def/ANLZ0000.DAT'),
        path.join('/lib', 'share', 'PIONEER', 'USBANLZ', 'abc', 'def', 'ANLZ0000.DAT'),
    );
});

check('a wrong key is a typed "unreadable", and the key is not in the error', () => {
    const wrong = 'wrongkey0000000000';
    try {
        readRekordboxLibrary(libDir, wrong);
        assert.fail('expected an error');
    } catch (err) {
        assert.ok(err instanceof RekordboxLibraryError);
        assert.equal(err.code, 'unreadable');
        assert.ok(!`${err.message} ${err.detail}`.includes(wrong));
    }
});

check('a key that could break out of the pragma quotes is refused', () => {
    assert.throws(
        () => readRekordboxLibrary(libDir, "x'; ATTACH 'y"),
        (e: unknown) => e instanceof RekordboxLibraryError && e.code === 'unreadable',
    );
});

check('an unknown DBVersion is a typed "unsupported-version"', () => {
    const other = path.join(work, 'v7');
    fs.mkdirSync(other);
    buildFixture(path.join(other, MASTER_DB), { dbVersion: '7000' });
    assert.throws(
        () => readRekordboxLibrary(other, TEST_KEY),
        (e: unknown) => e instanceof RekordboxLibraryError && e.code === 'unsupported-version',
    );
});

check('no master.db is "not-found"; findRekordboxLibrary takes a folder or the file', () => {
    assert.throws(
        () => readRekordboxLibrary(work, TEST_KEY),
        (e: unknown) => e instanceof RekordboxLibraryError && e.code === 'not-found',
    );
    assert.equal(findRekordboxLibrary(libDir), libDir);
    assert.equal(findRekordboxLibrary(dbFile), libDir);
    assert.equal(findRekordboxLibrary(work), null);
});

check("a copy taken with a live WAL sees the WAL's writes", () => {
    const walDir = path.join(work, 'wal');
    fs.mkdirSync(walDir);
    const file = path.join(walDir, MASTER_DB);
    buildFixture(file);
    // Rekordbox keeps master.db in WAL mode; a write it hasn't checkpointed lives
    // only in -wal. Hold the writer open so the WAL isn't folded back on close.
    const writer = new Database(file);
    writer.pragma("cipher='sqlcipher'");
    writer.pragma('legacy=4');
    writer.pragma(`key='${TEST_KEY}'`);
    writer.pragma('journal_mode=WAL');
    writer.pragma('wal_autocheckpoint=0');
    writer.prepare("UPDATE djmdContent SET Title = 'Edited seconds ago' WHERE ID = '102'").run();
    try {
        assert.ok(
            fs.existsSync(`${file}-wal`) && fs.statSync(`${file}-wal`).size > 0,
            'expected a live WAL',
        );
        const read = readRekordboxLibrary(walDir, TEST_KEY);
        assert.equal(read.tracks.find((t) => t.id === '102')!.title, 'Edited seconds ago');
    } finally {
        writer.close();
    }
});

// ── The XML built from it (#346) ──────────────────────────────────────────────

console.log('XML from master.db (#346)');

check(
    "Location: file://localhost + FolderPath, encoded like Rekordbox (& and ' too, lower-case hex)",
    () => {
        assert.equal(
            locationOf("//Users/me/Mus ic/F\u00e1bio & Co's [x].mp3"),
            'file://localhost//Users/me/Mus%20ic/F%c3%a1bio%20%26%20Co%27s%20%5bx%5d.mp3',
        );
        assert.equal(locationOf('C:/Music/a.mp3'), 'file://localhost/C:/Music/a.mp3');
        assert.equal(locationOf('C:\\Music\\a b.mp3'), 'file://localhost/C:/Music/a%20b.mp3');
    },
);

check('attribute escaping as the export writes it', () => {
    assert.equal(xmlAttr(`a&b<c>"d'e`), 'a&amp;b&lt;c&gt;&quot;d&apos;e');
});

check("what XML can't hold is left out, and nothing else is", () => {
    assert.equal(xmlAttr('a\x00b\x01c\x0bd\x1fe\ufffef\uffffg\ud800h'), 'abcdefgh');
    assert.equal(xmlAttr('a\tb\nc\rd'), 'a&#9;b&#10;c&#13;d');
    assert.equal(xmlAttr('Beyoncé 東京 🎧 \x7f'), 'Beyoncé 東京 🎧 \x7f');
});

const anlzDir = path.join(libDir, 'share', 'PIONEER', 'USBANLZ', 'abc', 'def');
fs.mkdirSync(anlzDir, { recursive: true });
fs.writeFileSync(path.join(anlzDir, 'ANLZ0000.DAT'), anlz([pqtzTag(beatsAt(120, 12000, 32, 64))]));
const built = buildRekordboxXml(lib, libDir);
const xmlFile = path.join(work, 'built.xml');
fs.writeFileSync(xmlFile, built.xml);

check("the TRACK carries every attribute, converted back to the XML's units", () => {
    const open = built.xml.split('\n').find((l) => l.includes('TrackID="101"'))!;
    for (const want of [
        'Name="Bassline Dub"',
        'Artist="Skee Mask"',
        'Composer="A Composer"',
        'Album="C"',
        'Genre="Techno"',
        'Kind="MP3 File"',
        'TotalTime="300"',
        'AverageBpm="120.00"',
        'DateAdded="2026-02-02"',
        'Rating="153"',
        'Comments="line oneline two"',
        'Mix="Original Mix"',
        'Tonality="8A"',
        'Label="Ilian Tape"',
        'Remixer="A Remixer"',
        'PlayCount="7"',
        `Location="${locationOf(lib.tracks[0].folderPath)}"`,
    ]) {
        assert.ok(open.includes(want), `missing ${want}`);
    }
});

check('TEMPO from ANLZ, then the cues with default colours (none on memory cues)', () => {
    const block = built.xml.slice(
        built.xml.indexOf('TrackID="101"'),
        built.xml.indexOf('</TRACK>'),
    );
    assert.ok(block.includes('<TEMPO Inizio="0.032" Bpm="120.00" Metro="4/4" Battito="1"/>'));
    assert.ok(
        block.includes(
            '<POSITION_MARK Name="mycue1" Type="0" Start="0.500" Num="0" Red="40" Green="226" Blue="20"/>',
        ),
    );
    assert.ok(
        block.includes(
            '<POSITION_MARK Name="a loop" Type="4" Start="3.000" End="5.000" Num="2" Red="255" Green="140" Blue="0"/>',
        ),
    );
    assert.ok(block.includes('<POSITION_MARK Name="memory" Type="0" Start="4.000" Num="-1"/>'));
    assert.ok(
        block.includes('<POSITION_MARK Name="" Type="4" Start="4.500" End="6.500" Num="-1"/>'),
    );
    assert.ok(block.indexOf('<TEMPO') < block.indexOf('<POSITION_MARK'));
});

check('a track without ANLZ gets no TEMPO; an unreadable ANLZ is a warning, not a failure', () => {
    assert.ok(
        !built.xml
            .slice(built.xml.indexOf('TrackID="102"'))
            .split('</TRACK>')[0]
            .includes('<TEMPO'),
    );
    fs.writeFileSync(path.join(anlzDir, 'ANLZ0000.DAT'), Buffer.from('not anlz'));
    const broken = buildRekordboxXml(lib, libDir);
    assert.ok(broken.warnings.some((w) => /track 101 .*beat grid not read/.test(w)));
    assert.ok(broken.xml.includes('TrackID="101"'));
});

check('the client parses it: ROOT, a 3-deep folder, playlist order and duplicates', () => {
    const parsed = extractPlaylists(xmlFile);
    assert.deepEqual(
        parsed.playlists.map((p) => p.name),
        ['Top list'],
    );
    assert.deepEqual(
        parsed.playlists[0].tracks.map((t) => t.name),
        ['Bassline Dub', 'B and C', 'B and C'],
    );
    const deep = parsed.folders[0].subfolders[0].subfolders[0];
    assert.equal(deep.name, 'Folder 3');
    assert.deepEqual(
        deep.playlists[0].tracks.map((t) => t.name),
        ['File gone'],
    );
    const grid = parsed.playlists[0].tracks[0].beatgrid!;
    assert.deepEqual(grid, [{ battito: 1, bpm: 120, metro: '4/4', position_ms: 32 }]);
});

check('artwork (#376): ImagePath resolves under share/, keyed by the track file', () => {
    const art = readRekordboxArtwork(libDir, TEST_KEY);
    const a = lib.tracks.find((t) => t.id === '101')!;
    const b = lib.tracks.find((t) => t.id === '102')!;
    assert.equal(
        art.get(pathKey(a.localPath)),
        path.join(libDir, 'share', 'PIONEER', 'Artwork', '00a', 'b101.jpg'),
    );
    assert.ok(art.has(pathKey(b.localPath)));
    // No ImagePath, a deleted row and a streaming track are not in the map.
    assert.equal(art.size, 2);
    assert.equal(
        artworkFilePath('/lib', '/PIONEER/Artwork/00a/x.jpg'),
        path.join('/lib', 'share', 'PIONEER', 'Artwork', '00a', 'x.jpg'),
    );
});

check(
    "artwork (#376): an XML Location finds its track's image; a missing image is left out",
    () => {
        const art = readRekordboxArtwork(libDir, TEST_KEY);
        const image = art.get(pathKey(lib.tracks.find((t) => t.id === '101')!.localPath))!;
        fs.mkdirSync(path.dirname(image), { recursive: true });
        fs.writeFileSync(image, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
        try {
            // The XML the upload sends, parsed the way the upload parses it: the paths
            // pymix keys each track on.
            const out = writeRekordboxLibraryXml(
                lib,
                libDir,
                path.join(work, 'art-xml'),
                new Date(),
            );
            const locations = extractPlaylists(out.file).tracks.map((t) => t.location);
            const matched = matchArtwork(locations, art);
            assert.deepEqual([...matched.values()], [image]);
            const a = lib.tracks.find((t) => t.id === '101')!;
            assert.equal(pathKey([...matched.keys()][0]), pathKey(a.localPath));
        } finally {
            fs.rmSync(path.join(libDir, 'share'), { force: true, recursive: true });
        }
    },
);

check('artwork (#376): pathKey spells one file one way', () => {
    assert.equal(pathKey('//Users/me/a.wav', 'darwin'), pathKey('/Users/me/a.wav', 'darwin'));
    assert.equal(pathKey('D:\\Music\\A.wav', 'win32'), pathKey('d:\\music\\a.WAV', 'win32'));
    assert.equal(pathKey('D:/Music/A.wav', 'win32'), pathKey('D:\\Music\\A.wav', 'win32'));
    // NFD (as macOS hands out) and NFC are the same file.
    assert.equal(
        pathKey('/m/Ti\u0065\u0301sto.wav', 'darwin'),
        pathKey('/m/Ti\u00e9sto.wav', 'darwin'),
    );
    // macOS paths keep their case.
    assert.notEqual(pathKey('/m/A.wav', 'darwin'), pathKey('/m/a.wav', 'darwin'));
});

check('written as rekordbox-library-<UTC stamp>.xml', () => {
    const out = writeRekordboxLibraryXml(
        lib,
        libDir,
        path.join(work, 'out'),
        new Date('2026-12-14T10:01:02.345Z'),
    );
    assert.equal(path.basename(out.file), `${LIBRARY_XML_PREFIX}20261214T100102Z.xml`);
    assert.ok(
        fs.readFileSync(out.file, 'utf8').startsWith('<?xml version="1.0" encoding="UTF-8"?>'),
    );
});

fs.rmSync(work, { force: true, recursive: true });

if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log('\nall checks passed');
