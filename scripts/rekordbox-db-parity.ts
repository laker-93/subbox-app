import { DOMParser } from '@xmldom/xmldom';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { readPqtzFile } from '../src/main/features/core/sync/rekordbox-anlz';
import { anlzFilePath, readRekordboxLibrary } from '../src/main/features/core/sync/rekordbox-db';
import { buildRekordboxXml } from '../src/main/features/core/sync/rekordbox-db-xml';
import { extractPlaylists } from '../src/main/features/core/sync/rekordbox-xml';

// subbox-app#346: is the XML built from master.db as good as Rekordbox's own
// export of the same collection? Run it on any library:
//
//   REKORDBOX_DB_KEY=… pnpm rekordbox-db-parity --library ~/Library/Pioneer/rekordbox --export collection.xml
//
// Take the export right before (or after) the run, so both see the same library.
// The key comes from the environment only; this script never prints it.
//
// Compared per track: every attribute the export writes (Colour aside), the raw
// Location string, every POSITION_MARK. The playlist tree: every node, in order,
// with its entries. Both files through the client's own extractPlaylists. Grids
// by beat position (#345): every PQTZ beat within 1 ms of where our TEMPO anchors
// put it, with the right bar number, and our first anchor equal to the export's.
// Our TEMPO list isn't expected to equal the export's, and isn't compared.
//
// Exits 1 on any difference.

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : undefined;
}

const libraryDir = arg('library');
const exportPath = arg('export');
const key = process.env.REKORDBOX_DB_KEY;
if (!libraryDir || !exportPath || !key) {
    console.error(
        'usage: REKORDBOX_DB_KEY=… rekordbox-db-parity --library DIR --export XML [--anlz DIR] [--write OUT.xml]',
    );
    process.exit(2);
}
const anlzDir = arg('anlz') ?? libraryDir;

const differences = new Map<string, string[]>();
function differ(kind: string, detail: string) {
    const list = differences.get(kind) ?? [];
    list.push(detail);
    differences.set(kind, list);
}

const lib = readRekordboxLibrary(libraryDir, key);
const built = buildRekordboxXml(lib, anlzDir);
const oursPath =
    arg('write') ??
    path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rb-parity-')), 'rekordbox-library.xml');
fs.writeFileSync(oursPath, built.xml);

const parse = (file: string) =>
    new DOMParser().parseFromString(fs.readFileSync(file, 'utf8'), 'text/xml');
const ours = parse(oursPath);
const theirs = parse(exportPath);

const elementChildren = (node: Element, tag: string) =>
    Array.from(node.childNodes).filter((n): n is Element => (n as Element).tagName === tag);
const collection = (doc: Document) => {
    const map = new Map<string, Element>();
    for (const t of elementChildren(doc.getElementsByTagName('COLLECTION')[0], 'TRACK')) {
        map.set(t.getAttribute('TrackID')!, t);
    }
    return map;
};
const ourTracks = collection(ours);
const theirTracks = collection(theirs);

for (const id of theirTracks.keys()) if (!ourTracks.has(id)) differ('track only in the export', id);
for (const id of ourTracks.keys()) if (!theirTracks.has(id)) differ('track only in ours', id);

const markKey = (m: Element) =>
    ['Name', 'Type', 'Start', 'End', 'Num', 'Red', 'Green', 'Blue']
        .map((a) => m.getAttribute(a) ?? '')
        .join('|');

for (const [id, x] of theirTracks) {
    const o = ourTracks.get(id);
    if (!o) continue;
    for (let i = 0; i < x.attributes.length; i++) {
        const { name, value } = x.attributes[i];
        if (name === 'Colour') continue;
        if (o.getAttribute(name) !== value) {
            differ(
                `TRACK ${name}`,
                `${id}: export ${JSON.stringify(value)} ours ${JSON.stringify(o.getAttribute(name))}`,
            );
        }
    }
    const xm = elementChildren(x, 'POSITION_MARK').map(markKey).sort();
    const om = elementChildren(o, 'POSITION_MARK').map(markKey).sort();
    if (xm.join(';') !== om.join(';'))
        differ('POSITION_MARK', `${id}: export [${xm.join('; ')}] ours [${om.join('; ')}]`);

    const xt = elementChildren(x, 'TEMPO');
    const ot = elementChildren(o, 'TEMPO');
    if (xt.length > 0 !== ot.length > 0)
        differ('grid presence', `${id}: export ${xt.length} anchors, ours ${ot.length}`);
    if (xt.length && ot.length) {
        const first = (e: Element) =>
            ['Inizio', 'Bpm', 'Battito'].map((a) => e.getAttribute(a)).join('/');
        if (first(xt[0]) !== first(ot[0]))
            differ('first TEMPO', `${id}: export ${first(xt[0])} ours ${first(ot[0])}`);
        const track = lib.tracks.find((t) => t.id === id)!;
        const beats = readPqtzFile(anlzFilePath(anlzDir, track.analysisDataPath));
        const anchors = ot.map((e) => ({
            battito: Number(e.getAttribute('Battito')),
            bpm: Number(e.getAttribute('Bpm')),
            ms: Number(e.getAttribute('Inizio')) * 1000,
        }));
        let j = 0;
        let worst = 0;
        let barsRight = true;
        for (const b of beats) {
            while (j + 1 < anchors.length && anchors[j + 1].ms <= b.timeMs + 0.5) j++;
            const a = anchors[j];
            const per = 60000 / a.bpm;
            const k = Math.round((b.timeMs - a.ms) / per);
            worst = Math.max(worst, Math.abs(a.ms + k * per - b.timeMs));
            if (((a.battito - 1 + k) % 4) + 1 !== b.beat) barsRight = false;
        }
        if (worst > 1.0001) differ('grid beyond 1 ms', `${id}: worst ${worst.toFixed(2)} ms`);
        if (!barsRight) differ('grid bar numbers', id);
    }
}

// The tree, node by node in order.
const flatten = (node: Element, prefix: string, out: string[]) => {
    for (const n of elementChildren(node, 'NODE')) {
        const p = `${prefix}/${n.getAttribute('Name')}`;
        if (n.getAttribute('Type') === '0') {
            out.push(`folder ${p} (${n.getAttribute('Count')})`);
            flatten(n, p, out);
        } else {
            const keys = elementChildren(n, 'TRACK').map((t) => t.getAttribute('Key'));
            out.push(`playlist ${p} (${n.getAttribute('Entries')}) ${keys.join(',')}`);
        }
    }
    return out;
};
const root = (doc: Document) =>
    elementChildren(doc.getElementsByTagName('PLAYLISTS')[0], 'NODE')[0];
const xTree = flatten(root(theirs), '', []);
const oTree = flatten(root(ours), '', []);
for (let i = 0; i < Math.max(xTree.length, oTree.length); i++) {
    if (xTree[i] !== oTree[i])
        differ(
            'tree',
            `#${i}: export ${xTree[i]?.slice(0, 120)} | ours ${oTree[i]?.slice(0, 120)}`,
        );
}

// What the client's own parser makes of each.
const strip = (r: ReturnType<typeof extractPlaylists>) =>
    JSON.stringify(r, (k, v) => (k === 'beatgrid' ? undefined : v));
if (strip(extractPlaylists(exportPath)) !== strip(extractPlaylists(oursPath))) {
    differ('extractPlaylists', 'the client parses the two files differently (beat grids aside)');
}

console.log(
    `library: ${lib.tracks.length} tracks, ${lib.skippedTracks.length} skipped, ${lib.skippedPlaylists.length} playlists left out, DBVersion ${lib.dbVersion}`,
);
console.log(`export: ${theirTracks.size} tracks; ours written to ${oursPath}`);
if (built.warnings.length)
    console.log(
        `warnings (${built.warnings.length}):\n  ${built.warnings.slice(0, 10).join('\n  ')}`,
    );
if (!differences.size) {
    console.log('parity: no differences');
    process.exit(0);
}
for (const [kind, list] of differences) {
    console.log(`${kind}: ${list.length}`);
    for (const d of list.slice(0, 5)) console.log(`  ${d}`);
}
process.exit(1);
