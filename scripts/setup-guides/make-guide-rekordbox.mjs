// Turn the guide fixture's rekordbox.xml into the encrypted master.db the app now reads
// (Sync → Upload → Rekordbox → Read Library), in <fixture root>/rb/rekordbox/.
//
//   ELECTRON_RUN_AS_NODE=1 KEY=<key> pnpm exec electron scripts/setup-guides/make-guide-rekordbox.mjs <fixture root>
//
// KEY is the key the pymix under test serves. A local stack can use a made-up one, so the
// fixture needs nothing of Rekordbox's. Same schema as scripts/check-rekordbox-library.ts.
import Database from 'better-sqlite3-multiple-ciphers';
import fs from 'fs';
import path from 'path';

const rb = path.join(process.argv.at(-1), 'rb');
const xml = fs.readFileSync(path.join(rb, 'rekordbox.xml'), 'utf8');
const library = path.join(rb, 'rekordbox');
fs.mkdirSync(library, { recursive: true });
fs.rmSync(path.join(library, 'master.db'), { force: true });

const unescape = (s) =>
    s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
const attributes = (tag) =>
    Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], unescape(m[2])]));

const db = new Database(path.join(library, 'master.db'));
db.pragma("cipher='sqlcipher'");
db.pragma('legacy=4');
db.pragma(`key='${process.env.KEY}'`);
const table = (name, columns) =>
    db.exec(`CREATE TABLE ${name} (ID TEXT, ${columns}, rb_local_deleted INTEGER DEFAULT 0)`);
db.exec('CREATE TABLE djmdProperty (DBID TEXT, DBVersion TEXT)');
db.exec("INSERT INTO djmdProperty VALUES ('db1', '6000')");
table(
    'djmdContent',
    `FolderPath TEXT, Title TEXT, ArtistID TEXT, AlbumID TEXT, GenreID TEXT, KeyID TEXT,
     ComposerID TEXT, RemixerID TEXT, LabelID TEXT, BPM INTEGER, Length INTEGER, Rating INTEGER,
     TrackNo INTEGER, DiscNo INTEGER, ReleaseYear INTEGER, Commnt TEXT, FileType INTEGER,
     FileSize INTEGER, BitRate INTEGER, SampleRate INTEGER, StockDate TEXT, ColorID TEXT,
     DJPlayCount INTEGER, AnalysisDataPath TEXT, Subtitle TEXT, ImagePath TEXT`,
);
for (const name of ['djmdArtist', 'djmdAlbum', 'djmdGenre', 'djmdLabel']) table(name, 'Name TEXT');
table('djmdKey', 'ScaleName TEXT');
table(
    'djmdCue',
    'ContentID TEXT, InMsec INTEGER, OutMsec INTEGER, Kind INTEGER, Color INTEGER, ColorTableIndex INTEGER, Comment TEXT',
);
table('djmdPlaylist', 'Seq INTEGER, Name TEXT, Attribute INTEGER, ParentID TEXT, SmartList TEXT');
table('djmdSongPlaylist', 'PlaylistID TEXT, ContentID TEXT, TrackNo INTEGER');
const put = (name, row) =>
    db
        .prepare(
            `INSERT INTO ${name} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`,
        )
        .run(...Object.values(row));

// Hot cues A to H; Rekordbox never uses 4.
const KIND = [1, 2, 3, 5, 6, 7, 8, 9];
let tracks = 0;
for (const [, open, marks] of xml.matchAll(
    /<TRACK ([^>]*Location=[^>]*[^/])>([\s\S]*?)<\/TRACK>/g,
)) {
    const t = attributes(open);
    const id = t.TrackID;
    put('djmdArtist', { ID: `a${id}`, Name: t.Artist });
    put('djmdAlbum', { ID: `l${id}`, Name: t.Album });
    put('djmdGenre', { ID: `g${id}`, Name: t.Genre });
    put('djmdContent', {
        AlbumID: `l${id}`,
        AnalysisDataPath: '',
        ArtistID: `a${id}`,
        BPM: Math.round(Number(t.AverageBpm || 0) * 100),
        FileSize: Number(t.Size),
        FileType: 1,
        FolderPath: decodeURIComponent(t.Location.replace(/^file:\/\/localhost/, '')).replace(
            /^\/+/,
            '/',
        ),
        GenreID: `g${id}`,
        ID: id,
        Length: Number(t.TotalTime),
        SampleRate: 44100,
        StockDate: '2026-02-02',
        Title: t.Name,
    });
    for (const [tag] of marks.matchAll(/<POSITION_MARK [^>]*>/g)) {
        const m = attributes(tag);
        put('djmdCue', {
            Comment: m.Name,
            ContentID: id,
            ID: `c${id}-${m.Num}`,
            InMsec: Math.round(Number(m.Start) * 1000),
            Kind: KIND[Number(m.Num)],
            OutMsec: -1,
        });
    }
    tracks += 1;
}

// Folders are NODE Type="0", playlists Type="1"; the walk keeps a stack of open nodes.
const stack = [];
let seq = 0;
for (const [tag, close, name] of xml
    .slice(xml.indexOf('<PLAYLISTS'))
    .matchAll(/<(\/?)(NODE|TRACK)\b[^>]*>/g)) {
    if (close) {
        stack.pop();
    } else if (name === 'TRACK') {
        const playlist = stack.at(-1);
        playlist.count += 1;
        put('djmdSongPlaylist', {
            ContentID: attributes(tag).Key,
            ID: `${playlist.id}-${playlist.count}`,
            PlaylistID: playlist.id,
            TrackNo: playlist.count,
        });
    } else {
        const node = attributes(tag);
        const id = stack.length ? `p${(seq += 1)}` : 'root';
        if (stack.length) {
            put('djmdPlaylist', {
                Attribute: node.Type === '0' ? 1 : 0,
                ID: id,
                Name: node.Name,
                ParentID: stack.at(-1).id,
                Seq: seq,
            });
        }
        if (!tag.endsWith('/>')) stack.push({ count: 0, id });
    }
}
db.close();
console.log(`${library}: ${tracks} tracks, ${seq} playlists and folders`);
