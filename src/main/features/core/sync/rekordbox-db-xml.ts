import * as fs from 'node:fs';
import * as path from 'node:path';

import { LIBRARY_XML_PREFIX } from '../../../../shared/constants/rekordbox';
import { anchorsFromBeats, AnlzParseError, readPqtzFile, TempoAnchor } from './rekordbox-anlz';
import { anlzFilePath, RbCue, RbNode, RbTrack, RekordboxLibrary } from './rekordbox-db';

// ── A Rekordbox XML built from master.db (subbox-app#346) ─────────────────────
//
// The library upload hands this file to the existing `sync:upload-from-xml`, so
// from here on it is an XML upload like any other: the client's
// `extractPlaylists` and pymix's importer (pyrekordbox `RekordboxXml`) read it
// exactly as they read Rekordbox's own export. It is written to look like that
// export, measured on a real library (#343):
//   - `Location` is `file://localhost` + FolderPath as stored (a doubled leading
//     slash included), percent-encoded as Rekordbox does: like encodeURI, and
//     `&` and `'` too.
//   - Hot cues carry Rekordbox's default colours (green, or orange for a loop);
//     memory cues carry none.
//   - `TEMPO` anchors come from ANLZ `PQTZ` by the 1 ms rule (#345). They are not
//     the anchors Rekordbox's export picks, but they put every beat within 1 ms of
//     Rekordbox's grid, which its export doesn't (up to 30 ms out).
// What differs on purpose: no line wrapping, LF line ends, PRODUCT names subbox,
// and no `Colour` attribute (nothing reads it; the colour mapping is unmeasured).
// `Mix` is `djmdContent.Subtitle`.

export interface BuiltLibraryXml {
    /** Per-track problems that didn't stop the build (an unreadable ANLZ file). */
    warnings: string[];
    xml: string;
}

const HOT_CUE_RGB = [40, 226, 20];
const HOT_LOOP_RGB = [255, 140, 0];

/** The whole document. `libraryDir` is where the ANLZ files live (`share/PIONEER/…`). */
export function buildRekordboxXml(
    lib: RekordboxLibrary,
    libraryDir: string,
    productVersion = '',
): BuiltLibraryXml {
    const warnings = [...lib.warnings];
    const grids = gridsFor(lib, libraryDir, warnings);
    const out: string[] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '',
        '<DJ_PLAYLISTS Version="1.0.0">',
        `  <PRODUCT ${attrs([
            ['Name', 'rekordbox'],
            ['Version', `${lib.dbVersion}${productVersion ? ` (subbox ${productVersion})` : ''}`],
            ['Company', 'subbox (read from master.db)'],
        ])}/>`,
        `  <COLLECTION Entries="${lib.tracks.length}">`,
    ];
    for (const t of lib.tracks) out.push(trackXml(t, grids.get(t.id) ?? []));
    out.push('  </COLLECTION>', '  <PLAYLISTS>');
    nodeXml({ children: lib.root, id: 'root', name: 'ROOT', type: 'folder' }, '    ', out);
    out.push('  </PLAYLISTS>', '</DJ_PLAYLISTS>', '');
    return { warnings, xml: out.join('\n') };
}

/** Each track's `TEMPO` anchors from its ANLZ file. A bad file is a warning and no grid. */
export function gridsFor(
    lib: RekordboxLibrary,
    libraryDir: string,
    warnings: string[],
): Map<string, TempoAnchor[]> {
    const grids = new Map<string, TempoAnchor[]>();
    for (const t of lib.tracks) {
        if (!t.analysisDataPath) continue;
        try {
            grids.set(
                t.id,
                anchorsFromBeats(readPqtzFile(anlzFilePath(libraryDir, t.analysisDataPath))),
            );
        } catch (err) {
            const why = err instanceof AnlzParseError ? err.message : String(err);
            warnings.push(`track ${t.id} (${t.title}): beat grid not read, ${why}`);
        }
    }
    return grids;
}

/**
 * FolderPath → `Location`. encodeURI leaves `&` and `'`, which Rekordbox encodes,
 * and Rekordbox writes the hex in lower case (`%c3%a1`, `%5b`).
 */
export function locationOf(folderPath: string): string {
    const encoded = encodeURI(folderPath.replace(/\\/g, '/'))
        .replace(/&/g, '%26')
        .replace(/'/g, '%27')
        .replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase());
    return `file://localhost${encoded.startsWith('/') ? '' : '/'}${encoded}`;
}

/**
 * Write the XML where the upload can pick it up, named so pymix's XmlArchive and
 * the import's `xmlName` (#192) treat it like any uploaded export.
 */
export function writeRekordboxLibraryXml(
    lib: RekordboxLibrary,
    libraryDir: string,
    outDir: string,
    now = new Date(),
    productVersion = '',
): { file: string; warnings: string[] } {
    const { warnings, xml } = buildRekordboxXml(lib, libraryDir, productVersion);
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = now
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d+Z$/, 'Z');
    const file = path.join(outDir, `${LIBRARY_XML_PREFIX}${stamp}.xml`);
    fs.writeFileSync(file, xml, 'utf8');
    return { file, warnings };
}

// Characters XML 1.0 has no way to write, escaped or not: control characters other than
// tab, LF and CR, lone surrogates, U+FFFE and U+FFFF. File tags do hold them, and one is
// enough for pymix's parser to refuse the whole document.
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu;

/** Escape an attribute value the way Rekordbox's export does, without what XML can't hold. */
export function xmlAttr(value: number | string): string {
    return String(value)
        .replace(NOT_XML, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
        .replace(/\r/g, '&#13;')
        .replace(/\n/g, '&#10;')
        .replace(/\t/g, '&#9;');
}

function attrs(pairs: [string, number | string][]): string {
    return pairs.map(([k, v]) => `${k}="${xmlAttr(v)}"`).join(' ');
}

function markXml(cue: RbCue): string {
    const isLoop = cue.endMs !== null;
    const pairs: [string, number | string][] = [
        ['Name', cue.name],
        ['Type', isLoop ? 4 : 0],
        ['Start', seconds(cue.startMs)],
    ];
    if (isLoop) pairs.push(['End', seconds(cue.endMs!)]);
    pairs.push(['Num', cue.num]);
    if (cue.kind === 'hot') {
        const [r, g, b] = isLoop ? HOT_LOOP_RGB : HOT_CUE_RGB;
        pairs.push(['Red', r], ['Green', g], ['Blue', b]);
    }
    return `      <POSITION_MARK ${attrs(pairs)}/>`;
}

function nodeXml(node: RbNode, indent: string, out: string[]) {
    if (node.type === 'folder') {
        const open = `${indent}<NODE ${attrs([
            ['Type', 0],
            ['Name', node.name],
            ['Count', node.children.length],
        ])}`;
        if (!node.children.length) {
            out.push(`${open}/>`);
            return;
        }
        out.push(`${open}>`);
        for (const child of node.children) nodeXml(child, `${indent}  `, out);
        out.push(`${indent}</NODE>`);
        return;
    }
    const open = `${indent}<NODE ${attrs([
        ['Name', node.name],
        ['Type', 1],
        ['KeyType', 0],
        ['Entries', node.entries.length],
    ])}`;
    if (!node.entries.length) {
        out.push(`${open}/>`);
        return;
    }
    out.push(`${open}>`);
    for (const id of node.entries) out.push(`${indent}  <TRACK Key="${xmlAttr(id)}"/>`);
    out.push(`${indent}</NODE>`);
}

function seconds(ms: number): string {
    return (ms / 1000).toFixed(3);
}

function tempoXml(a: TempoAnchor): string {
    return `      <TEMPO ${attrs([
        ['Inizio', a.inizio],
        ['Bpm', a.bpm],
        ['Metro', a.metro],
        ['Battito', a.battito],
    ])}/>`;
}

function trackXml(t: RbTrack, anchors: TempoAnchor[]): string {
    const open = `    <TRACK ${attrs([
        ['TrackID', t.id],
        ['Name', t.title],
        ['Artist', t.artist],
        ['Composer', t.composer],
        ['Album', t.album],
        ['Grouping', ''],
        ['Genre', t.genre],
        ['Kind', t.kind],
        ['Size', t.size],
        ['TotalTime', t.totalTimeSec],
        ['DiscNumber', t.discNumber],
        ['TrackNumber', t.trackNumber],
        ['Year', t.year],
        ['AverageBpm', t.bpm.toFixed(2)],
        ['DateAdded', t.dateAdded],
        ['BitRate', t.bitRate],
        ['SampleRate', t.sampleRate],
        ['Comments', t.comments],
        ['PlayCount', t.playCount],
        ['Rating', t.rating * 51],
        ['Location', locationOf(t.folderPath)],
        ['Remixer', t.remixer],
        ['Tonality', t.tonality],
        ['Label', t.label],
        ['Mix', t.mix],
    ])}`;
    // Rekordbox writes TEMPO before POSITION_MARK, and memory cues and hot cues by start.
    const children = [
        ...anchors.map(tempoXml),
        ...[...t.cues].sort((a, b) => a.startMs - b.startMs).map(markXml),
    ];
    if (!children.length) return `${open}/>`;
    return [`${open}>`, ...children, '    </TRACK>'].join('\n');
}
