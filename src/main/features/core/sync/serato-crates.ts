import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    BeatgridEncoder,
    Builder,
    Crate,
    HotCue,
    HotCueType,
    probeContainer,
    Tempo,
    Track,
    UnsupportedContainerError,
    V2Encoder,
} from 'tserato';

import { readSeratoTagFrames, SeratoTagFrames } from './serato-tag-frames';

// ── Reading a Serato library ────────────────────────────────────────────────
//
// The parts of the Serato import that only touch the filesystem. Deliberately
// free of electron imports, so scripts/check-serato-crates.ts can drive them
// directly — the crate tree and the shape of `all-crates.zip` are exactly the
// things worth pinning outside a running app, because pymix fails obscurely when
// either is wrong.

/** Where Serato keeps its library. Only ever a default — the user can pick another. */
export const DEFAULT_SERATO_FOLDER = path.join(os.homedir(), 'Music', '_Serato_');

/** pymix looks for this exact filename in the user's uploads directory. */
export const CRATE_ZIP_FILENAME = 'all-crates.zip';

export interface CrateNode {
    /** Full ancestry including this crate's own name, outermost first. */
    components: string[];
    /** `.crate` files whose contents landed in this node. */
    files: string[];
    /**
     * The crate's track paths as pymix reads them, in crate order, deduped: the manifest is
     * matched on them. Not where the files are; that is localTrackPath.
     */
    tracks: string[];
}

/**
 * One crate that would become one Subsonic playlist, as the renderer sees it.
 *
 * Mirrors pymix's rule exactly: a crate becomes a playlist only if it has tracks
 * of its own, and its name is its full ancestry joined with " / ". A crate that
 * only holds child crates is a folder, and shows up here only through its
 * children.
 */
export interface CratePreview {
    /** Basenames of the `.crate` files that feed this crate. */
    files: string[];
    name: string;
    /** Ancestor crate names, outermost first. Empty for a top-level crate. */
    path: string[];
    trackCount: number;
    /** Absolute paths of this crate's tracks, so the renderer can count unique
     *  tracks across a selection rather than summing counts that overlap. */
    trackKeys: string[];
}

export interface CrateToWrite {
    /** Root first. One `.crate` file per level, which is how Serato spells a folder. */
    pathComponents: string[];
    tracks: Array<{ beatgrid?: SeratoBeatgridWire[]; cues?: SeratoCueWire[]; localPath: string }>;
}

/**
 * One beat-grid anchor, in the shape pymix sends and receives. Positions in ms.
 *
 * Already Serato-shaped when it arrives: every anchor but the last carries
 * `beats_till_next`, and the last carries `bpm`. Rekordbox instead puts a tempo
 * on every anchor, and pymix does that conversion before sending, so this side
 * stays a field mapping — the same division of labour `SeratoCueWire` has.
 */
export interface SeratoBeatgridWire {
    beats_till_next?: null | number;
    bpm?: null | number;
    position_ms: number;
}

/** One cue or loop, in the shape pymix sends and receives. Positions in ms. */
export interface SeratoCueWire {
    end_ms?: null | number;
    index: number;
    name: string;
    start_ms: number;
    type: 'cue' | 'loop';
}

export interface WriteCratesResult {
    /** Where the `.crate` files that were replaced were copied first, or null if
     *  none were. The user's undo. */
    backupFolder: null | string;
    crateFiles: string[];
    cratesWritten: number;
    /** Tracks left out because the file wasn't where the download put it. */
    missing: string[];
    /** Crates whose name had to change to be a filename, so the UI can say so
     *  rather than leaving the user to find a renamed crate in Serato. */
    renamed: Array<{ from: string; to: string }>;
    /** Files, not entries: a track in three crates is one track. */
    tracksWritten: number;
}

// ── Writing a Serato library ────────────────────────────────────────────────
//
// pymix used to write these files. It couldn't: a `.crate` stores an absolute
// path per track and nothing else, and the server has never seen this
// filesystem, so every path in them was a prediction. Here the paths are known
// — these are the files that were just downloaded.

export function nodeKey(components: string[]): string {
    return components.join(' / ');
}

/**
 * Read every `.crate` file under `_Serato_/SubCrates` and merge them into the
 * crate tree, recording which file each node's tracks came from.
 *
 * Each file is parsed on its own, in a scratch directory, rather than parsing the
 * whole folder in one call: a crate's name and nesting are its *filename*
 * (`parent%%child.crate`), and tserato's Crate dashes the first character of each
 * name outside A-Z, 0-9, "_" and space. So the names come from the filename, as pymix
 * reads them, and only the tracks from tserato. Taken from its crates, "R&B" was
 * previewed as "R-B", and "夜" and "朝" were one crate called "-".
 */
export function readCrateTree(seratoFolder: string): CrateNode[] {
    const subcrates = path.join(seratoFolder, 'SubCrates');
    if (!fs.existsSync(subcrates)) {
        throw new Error(`no SubCrates folder in ${seratoFolder} — is this a _Serato_ folder?`);
    }

    const crateFiles = fs
        .readdirSync(subcrates, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.crate'))
        .map((e) => e.name)
        .sort();

    const builder = new Builder();
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'subbox-crates-'));
    // Insertion order is the on-disk order, so the preview lists crates the way
    // the folder does rather than in whatever order a hash lands them.
    const nodes = new Map<string, CrateNode>();

    try {
        for (const fileName of crateFiles) {
            const staged = path.join(scratch, fileName);
            fs.copyFileSync(path.join(subcrates, fileName), staged);
            let parsed: Map<string, Crate>;
            try {
                parsed = builder.parseCratesFromRootPath(scratch);
            } catch (err) {
                // One unreadable crate must not cost the user every other crate.
                console.warn(`[serato] could not parse ${fileName}, skipping:`, err);
                continue;
            } finally {
                fs.rmSync(staged, { force: true });
            }

            const components = path.basename(fileName, '.crate').split('%%');
            // A single file parses to a single root with a single branch; walk to
            // the end of it.
            for (const root of parsed.values()) {
                let crate: Crate | undefined = root;
                while (crate) {
                    const [child] = crate.children.values();
                    if (!child) break;
                    crate = child;
                }
                if (!crate) continue;

                const key = nodeKey(components);
                let node = nodes.get(key);
                if (!node) {
                    node = { components, files: [], tracks: [] };
                    nodes.set(key, node);
                }
                node.files.push(fileName);
                const seen = new Set(node.tracks);
                for (const track of crate.tracks) {
                    const entry = crateEntryPath(track.path);
                    if (seen.has(entry)) continue;
                    seen.add(entry);
                    node.tracks.push(entry);
                }
            }
        }
    } finally {
        fs.rmSync(scratch, { force: true, recursive: true });
    }

    // A crate with no tracks of its own is a folder, not a playlist — pymix builds
    // nothing for it, so neither do we.
    return Array.from(nodes.values()).filter((n) => n.tracks.length > 0);
}

/**
 * Resolve whatever folder the user picked to the `_Serato_` folder itself.
 *
 * Serato's own file dialogs talk about "the _Serato_ folder", but users reach for
 * the enclosing Music folder or drill all the way into SubCrates just as often.
 * Accept all three rather than rejecting two of them with a message about the
 * layout of a folder they have never had reason to look inside.
 */
export function resolveSeratoFolder(picked: string): null | string {
    const candidates = [picked, path.join(picked, '_Serato_'), path.dirname(picked)];
    for (const candidate of candidates) {
        if (fs.existsSync(path.join(candidate, 'SubCrates'))) return candidate;
    }
    return null;
}

/** Anything that would break the filename layout, and nothing else. */
// eslint-disable-next-line no-control-regex
const UNSAFE_IN_CRATE_NAME = /%%|[/\\\x00-\x1f]/g;

/** What Windows can't put in a filename. A ":" is worse than refused there: the crate would be
 *  written into a hidden stream of an empty file. */
const UNSAFE_ON_WINDOWS = /[<>:"|?*]/g;

/**
 * Write into files that already carry Serato's own cues or grid.
 *
 * Off unless the user asks for it, on both counts. The default guard is right for
 * the case it was written for -- a freshly downloaded track has nothing of its own
 * to lose -- but it is wrong for the case that motivates the whole
 * Rekordbox -> Serato direction: a track the DJ already has in Serato, gridded
 * there, that they have since re-gridded in Rekordbox. Serato's *auto*-analysis
 * writes a single anchor, so a track it has merely seen already trips the grid
 * guard; measured across a real library, 27 of 34 gridded files (79%) were
 * declined, and nothing on screen said so.
 *
 * The guard cannot tell Serato's guess from a hand-built grid and never will --
 * the frame says nothing about who wrote it -- so the decision is handed to the
 * only party who knows. There is no undo: the encoder replaces the whole tag.
 */
export interface OverwriteOptions {
    overwrite?: boolean;
}

export interface WriteCuesResult {
    /** Files left as they were because they hold cues that differ from subbox's. */
    alreadyCued: number;
    failed: Array<{ reason: string; trackName: string }>;
    /** Files that had cues of their own and were overwritten anyway, on request. */
    replaced: number;
    /** WAV, AIFF and M4A. Neither tserato nor pyserato reads those yet (tserato#17). */
    unsupported: number;
    /** Files written into. Includes `replaced`, which counts a subset of these. */
    written: number;
}

export interface WriteGridResult {
    /** Files left as they were because they hold a grid that differs from subbox's. */
    alreadyGridded: number;
    failed: Array<{ reason: string; trackName: string }>;
    /** Files that had a grid of their own and were overwritten anyway, on request. */
    replaced: number;
    /** WAV, AIFF and M4A. Neither tserato nor pyserato reads those yet (tserato#17). */
    unsupported: number;
    /** Files written into. Includes `replaced`, which counts a subset of these. */
    written: number;
}

/**
 * A crate entry's path as pymix reads it: from the root of the drive, with a leading slash.
 * tserato makes the same path, then resolves it, which on Windows puts the current drive's
 * letter on it and turns the slashes round: `C:\Music\x.mp3` for `/Music/x.mp3`.
 */
export function crateEntryPath(parsed: string, p = path): string {
    const fromRoot = parsed.slice(p.parse(parsed).root.length);
    return `/${p.sep === '\\' ? fromRoot.replace(/\\/g, '/') : fromRoot}`;
}

/**
 * The `.crate` files a branch of the tree occupies, root first.
 *
 * Nesting lives in the filename — `parent%%child.crate` — so this is derivable
 * rather than discoverable, and it has to be, because the files that are about
 * to be *replaced* must be known before anything is written.
 * check-serato-crates.ts asserts these are the names tserato's own save produces.
 */
export function crateFileNames(components: string[]): string[] {
    return components.map((_, i) => `${components.slice(0, i + 1).join('%%')}.crate`);
}

/**
 * Where a track in pymix's Serato export is on this disk.
 *
 * Normally `<musicRoot>/<relativePath>`, where a download extracts it. But a track
 * an earlier download wrote is never downloaded again (its subbox_id is already
 * here), and pymix's name for it changed for anything Windows can't hold
 * (laker-93/pymix#261): `Album: Vol 1` became `Album_ Vol 1`. Such a track is
 * the file under `musicRoot` that `cachedById` (the SUBBOX_ID cache) holds for
 * its id. With neither on disk, the predicted path, which writeCrates reports as
 * missing.
 */
export function crateTrackPath(
    musicRoot: string,
    relativePath: string,
    subboxId: null | string | undefined,
    cachedById: ReadonlyMap<string, string>,
    exists: (p: string) => boolean = fs.existsSync,
): string {
    const predicted = path.join(musicRoot, relativePath);
    if (!subboxId || exists(predicted)) return predicted;
    const cached = cachedById.get(subboxId);
    return cached && exists(cached) ? cached : predicted;
}

// ── Cues ────────────────────────────────────────────────────────────────────

/**
 * Where the file a crate entry names is. Serato stores a path from the root of the drive its
 * `_Serato_` folder is on, so on an external drive `/Music/x.mp3` is
 * `/Volumes/DJ/Music/x.mp3` (`E:\Music\x.mp3` on Windows).
 *
 * A `_Serato_` folder copied to a drive still names files on the computer it came from. Serato
 * would call those missing; they are read from there when they are there.
 */
export function localTrackPath(
    seratoFolder: string,
    entry: string,
    p = path,
    exists: (file: string) => boolean = fs.existsSync,
): string {
    const onDrive = p.join(volumeRootOf(seratoFolder, p), entry);
    if (exists(onDrive)) return onDrive;
    const asWritten = p.resolve(entry);
    return exists(asWritten) ? asWritten : onDrive;
}

/**
 * Make a crate name safe to be part of a filename, changing as little as possible.
 *
 * Only the things that would break the layout are touched: the path separators,
 * the `%%` that encodes nesting, control characters, and on Windows the characters
 * it can't have in a filename. Everything else Serato
 * is happy to display is left alone, because the crate's name *is* its filename
 * — sanitise more than necessary and the round trip renames the user's playlist.
 *
 * (tserato and pyserato both dash what is outside `[A-Za-z0-9_ ]` in the `Crate`
 * constructor, which would rename most real crates. writeCrates undoes it, and
 * pymix's CrateReader does on import.)
 */
export function sanitizeCrateName(name: string, platform = process.platform): string {
    const safe = name.replace(UNSAFE_IN_CRATE_NAME, '-');
    return (platform === 'win32' ? safe.replace(UNSAFE_ON_WINDOWS, '-') : safe).trim();
}

/**
 * A track path in the form Serato itself stores: relative to the volume the
 * `_Serato_` folder is on, with no leading slash.
 *
 * Serato resolves `ptrk` against that volume, which is what makes a library
 * portable — the same crate works whether the drive mounts at /Volumes/DJ or
 * /Volumes/DJ 1. tserato writes `path.resolve()` instead, so a library on an
 * external drive got `/Volumes/DJ/Music/x.mp3`, which Serato reads as
 * `/Volumes/DJ/Volumes/DJ/Music/x.mp3` and shows as an empty crate. On the boot
 * volume the same rule just drops the leading slash, which is what Serato writes
 * there too.
 */
export function storedTrackPath(seratoFolder: string, localPath: string, p = path): string {
    if (p.sep === '\\') return crateEntryPath(localPath, p).slice(1);
    const volume = volumeRootOf(seratoFolder, p);
    if (volume !== '/' && (localPath === volume || localPath.startsWith(`${volume}/`))) {
        return localPath.slice(volume.length + 1);
    }
    // A track on a different volume from the library is not expressible in this
    // form; Serato does not write such crates either. Falling back to the
    // root-relative path at least keeps the boot-volume case exactly right.
    return localPath.replace(/^\/+/, '');
}

/** What to call a volume on screen. */
export function volumeName(volume: string): string {
    if (volume === '/') return 'this Mac';
    return /^[A-Z]:/.test(volume) ? `drive ${volume.slice(0, 2)}` : path.basename(volume);
}

/**
 * The volume a path lives on: `/Volumes/Something` for a mounted disk, `/` otherwise, and on
 * Windows the drive, `E:\`.
 */
export function volumeRootOf(target: string, p = path): string {
    if (p.sep === '\\') return p.parse(target).root.toUpperCase();
    const match = /^(\/Volumes\/[^/]+)(\/|$)/.exec(target);
    return match ? match[1] : '/';
}

/**
 * Write crates into a `_Serato_` folder, backing up anything they replace.
 *
 * Two rules make this safe to point at a real library:
 *
 *  * a `.crate` file about to be overwritten is copied to a timestamped folder
 *    outside SubCrates first (inside it, Serato would try to read the copies);
 *  * a *parent* crate that already exists is put back afterwards. Writing
 *    `Sets / Deep` also writes `Sets.crate`, and if the user keeps tracks
 *    directly in `Sets` an empty rewrite would silently delete them.
 */
export function writeCrates(seratoFolder: string, crates: CrateToWrite[]): WriteCratesResult {
    const subcrates = path.join(seratoFolder, 'SubCrates');
    fs.mkdirSync(subcrates, { recursive: true });

    const renamed: Array<{ from: string; to: string }> = [];
    const missing: string[] = [];
    const leafFiles = new Set<string>();
    const parentFiles = new Set<string>();
    // Every branch is folded into this one tree, keyed by full ancestry, so that
    // a crate which is both a parent (has a sub-crate) and a leaf (has tracks of
    // its own) ends up as a single Crate object with both — one `save` call per
    // distinct root then writes the whole subtree in one pass. Building and
    // saving each branch separately (the previous approach) meant saving a
    // child branch re-wrote its parent's `.crate` file as an empty stub, since
    // tserato's save writes every level of whatever branch it's given.
    const nodeByKey = new Map<string, Crate>();
    const roots = new Map<string, Crate>();
    const written = new Set<string>();

    for (const crate of crates) {
        const components = crate.pathComponents
            .map((name) => {
                const safe = sanitizeCrateName(name);
                if (safe !== name) renamed.push({ from: name, to: safe });
                return safe;
            })
            .filter((name) => name.length > 0);
        if (components.length === 0) continue;

        const files = crateFileNames(components);
        files.slice(0, -1).forEach((f) => parentFiles.add(f));
        leafFiles.add(files[files.length - 1]);

        // Walk the branch outermost-in, reusing whatever node an earlier crate
        // in this call already created for the same ancestor path.
        let parent: Crate | undefined;
        for (let i = 0; i < components.length; i += 1) {
            const key = nodeKey(components.slice(0, i + 1));
            let node = nodeByKey.get(key);
            if (!node) {
                node = new Crate(components[i]);
                // tserato dashes the first character outside A-Z, 0-9, "_" and space. The
                // file it then writes is not the one crateFileNames names, so the backup and
                // the path rewrite below both miss it, and "夜" and "朝" are one file.
                (node as { name: string }).name = components[i];
                nodeByKey.set(key, node);
                if (parent) parent.children.set(node.name, node);
            }
            parent = node;
        }
        const leaf = parent as Crate;
        for (const track of crate.tracks) {
            if (!fs.existsSync(track.localPath)) {
                // Nothing useful to write: a crate entry pointing at no file shows
                // in Serato as a missing track, which reads as subbox having lost it.
                missing.push(track.localPath);
                continue;
            }
            leaf.addTrack(Track.fromPath(track.localPath));
            written.add(track.localPath);
        }
        const rootKey = nodeKey([components[0]]);
        if (!roots.has(rootKey)) roots.set(rootKey, nodeByKey.get(rootKey) as Crate);
    }

    // Back up before anything is written, and only what is actually at risk.
    const atRisk = [...leafFiles, ...parentFiles].filter((f) =>
        fs.existsSync(path.join(subcrates, f)),
    );
    let backupFolder: null | string = null;
    if (atRisk.length > 0) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        // Beside SubCrates, not inside it: Serato reads every file in SubCrates.
        backupFolder = path.join(seratoFolder, `SubCrates-subbox-backup-${stamp}`);
        fs.mkdirSync(backupFolder, { recursive: true });
        for (const file of atRisk) {
            fs.copyFileSync(path.join(subcrates, file), path.join(backupFolder, file));
        }
    }

    // No encoder: the crate files only. Handing Builder an encoder makes it write
    // Markers2 into *every* track it saves, including ones whose cues we have no
    // business touching. Cues are written separately, and only where it is safe.
    const builder = new Builder();
    for (const root of roots.values()) {
        builder.save(root, seratoFolder, true);
    }

    // Serato's own path form, applied to what tserato just wrote — before the
    // untouched parents go back, so the user's own crates are never rewritten.
    for (const file of new Set([...leafFiles, ...parentFiles])) {
        const written = path.join(subcrates, file);
        if (fs.existsSync(written)) {
            rewriteCrateTrackPaths(written, (stored) => storedTrackPath(seratoFolder, stored));
        }
    }

    // Put back the parent crates that already existed. They were only rewritten
    // as a side effect of saving the branch under them.
    if (backupFolder) {
        for (const file of parentFiles) {
            if (leafFiles.has(file)) continue;
            const backedUp = path.join(backupFolder, file);
            if (fs.existsSync(backedUp)) {
                fs.copyFileSync(backedUp, path.join(subcrates, file));
            }
        }
    }

    return {
        backupFolder,
        crateFiles: [...leafFiles].sort(),
        cratesWritten: leafFiles.size,
        missing: [...new Set(missing)],
        renamed,
        tracksWritten: written.size,
    };
}

/** Split a crate file, or an `otrk` body, into its tag/body chunks. */
function crateChunks(buf: Buffer): Array<{ body: Buffer; tag: string }> {
    const out: Array<{ body: Buffer; tag: string }> = [];
    let i = 0;
    while (i + 8 <= buf.length) {
        const tag = buf.toString('ascii', i, i + 4);
        const length = buf.readUInt32BE(i + 4);
        out.push({ body: buf.subarray(i + 8, i + 8 + length), tag });
        i += 8 + length;
    }
    return out;
}

function encodeCrateChunks(list: Array<{ body: Buffer; tag: string }>): Buffer {
    return Buffer.concat(
        list.map(({ body, tag }) => {
            const header = Buffer.alloc(8);
            header.write(tag, 0, 'ascii');
            header.writeUInt32BE(body.length, 4);
            return Buffer.concat([header, body]);
        }),
    );
}

/**
 * Rewrite every track path in a crate file, leaving every other byte alone.
 *
 * tserato has no say in what it writes into `ptrk` — it resolves the path it is
 * given — so the correction happens on the file after it is saved rather than by
 * lying to `Track.fromPath`, which would break the existence check above it.
 */
function rewriteCrateTrackPaths(file: string, rewrite: (stored: string) => string): void {
    const rewritten = encodeCrateChunks(
        crateChunks(fs.readFileSync(file)).map((chunk) => {
            if (chunk.tag !== 'otrk') return chunk;
            return {
                body: encodeCrateChunks(
                    crateChunks(chunk.body).map((inner) =>
                        inner.tag === 'ptrk'
                            ? {
                                  body: Buffer.from(
                                      rewrite(Buffer.from(inner.body).swap16().toString('utf16le')),
                                      'utf16le',
                                  ).swap16(),
                                  tag: 'ptrk',
                              }
                            : inner,
                    ),
                ),
                tag: 'otrk',
            };
        }),
    );
    fs.writeFileSync(file, rewritten);
}

/** Serato's own limits. Past these tserato throws and Serato ignores the rest. */
const MAX_CUES = 8;
const MAX_LOOPS = 4;

/**
 * Read the cues off a local file, or null if this file can't carry any.
 *
 * MP3 and FLAC. The container is decided by tserato from the file's magic
 * bytes, not from its extension -- a DJ library is full of files whose
 * extension lies, and the old check here sent a FLAC named `.mp3` down the
 * "can't carry cues" path along with the ones that really can't.
 */
export function readTrackCues(trackPath: string): null | SeratoCueWire[] {
    const frames = fastFrames(trackPath);
    return frames ? cuesFromFrame(frames.markers2, trackPath) : readTrackCuesWithTserato(trackPath);
}

/**
 * Both, from one read of the file: what the Serato import sends for every crate
 * track (subbox-workspace#119 F3). Same answers as readTrackCues and readTrackGrid.
 */
export function readTrackCuesAndGrid(trackPath: string): {
    beatgrid: null | SeratoBeatgridWire[];
    cues: null | SeratoCueWire[];
} {
    const frames = fastFrames(trackPath);
    if (!frames) {
        return {
            beatgrid: readTrackGridWithTserato(trackPath),
            cues: readTrackCuesWithTserato(trackPath),
        };
    }
    return {
        beatgrid: gridFromFrame(frames.beatgrid),
        cues: cuesFromFrame(frames.markers2, trackPath),
    };
}

/**
 * Read the beat grid off a local file, or null if this file can't carry one.
 *
 * `[]` and `null` are different answers and pymix reads them differently. `[]`
 * is a file Serato has analysed and left ungridded -- the frame is there with no
 * markers in it -- which is a real reading of a real absence, and pymix stores
 * nothing rather than falling back to its own copy. `null` is "we could not
 * read one", and pymix falls back. So frame presence is not evidence of a grid,
 * and this must not collapse the two.
 *
 * MP3 and FLAC, decided from the file's magic bytes -- see readTrackCues.
 */
export function readTrackGrid(trackPath: string): null | SeratoBeatgridWire[] {
    const frames = fastFrames(trackPath);
    return frames ? gridFromFrame(frames.beatgrid) : readTrackGridWithTserato(trackPath);
}

/**
 * An MP3's Serato frames read from its ID3v2 tag alone (./serato-tag-frames.ts), or
 * null to read the file with tserato: not an MP3 (FLAC, including one behind an ID3
 * tag, and every container tserato refuses), or a tag that reader leaves alone.
 */
function fastFrames(trackPath: string): null | SeratoTagFrames {
    try {
        if (probeContainer(trackPath).container !== 'MP3') return null;
        return readSeratoTagFrames(trackPath);
    } catch {
        return null;
    }
}

const toCueWire = (cue: HotCue): SeratoCueWire => ({
    end_ms: cue.end ?? null,
    index: cue.index,
    name: cue.name,
    start_ms: cue.start,
    type: cue.type === HotCueType.LOOP ? ('loop' as const) : ('cue' as const),
});

const toGridWire = (tempo: Tempo): SeratoBeatgridWire => ({
    beats_till_next: tempo.beatsTillNext ?? null,
    bpm: tempo.bpm ?? null,
    // The frame stores seconds; everything either side of the wire is ms.
    //
    // Not rounded. Serato stores anchor positions as float32 seconds,
    // which is finer than a whole millisecond, and rounding here moved
    // every anchor of a real hand-gridded track by up to 0.49ms -- so a
    // grid could not make the trip out and back unchanged. This is the
    // client-side twin of laker-93/pymix#165, which fixed the same
    // quantisation on the server's `position_ms: int`; the wire type and
    // pymix's JSON schema have always said `number`, and only these two
    // annotations disagreed. Inaudible drift, but byte-identity is far
    // easier to keep than to re-establish.
    position_ms: (tempo.position ?? 0) * 1000,
});

/** readTrackCues the slow way, reading the whole file through tserato. */
export function readTrackCuesWithTserato(trackPath: string): null | SeratoCueWire[] {
    try {
        return new V2Encoder().readCues(Track.fromPath(trackPath)).map(toCueWire);
    } catch (err) {
        // A container with no reader yet is not a warning: a real library is
        // full of them and they sync perfectly well without cues. Anything
        // else is a file that should have been readable and was not.
        if (!(err instanceof UnsupportedContainerError)) {
            console.warn(`[serato] could not read cues from ${path.basename(trackPath)}:`, err);
        }
        return null;
    }
}

/** readTrackGrid the slow way, reading the whole file through tserato. */
export function readTrackGridWithTserato(trackPath: string): null | SeratoBeatgridWire[] {
    try {
        return new BeatgridEncoder().readBeatgrid(Track.fromPath(trackPath)).map(toGridWire);
    } catch (err) {
        if (!(err instanceof UnsupportedContainerError)) {
            console.warn(
                `[serato] could not read a beat grid from ${path.basename(trackPath)}:`,
                err,
            );
        }
        return null;
    }
}

/** The cues Serato has room for: the first eight, and the first four loops. */
function writableCues(cues: SeratoCueWire[]): SeratoCueWire[] {
    const isLoop = (cue: SeratoCueWire) => cue.type === 'loop';
    const loops = cues.filter(isLoop).slice(0, MAX_LOOPS);
    const points = cues.filter((cue) => !isLoop(cue)).slice(0, MAX_CUES);
    return cues.filter((cue) => loops.includes(cue) || points.includes(cue));
}

const close = (a: null | number | undefined, b: null | number | undefined, within: number) =>
    a == null || b == null ? (a ?? null) === (b ?? null) : Math.abs(a - b) <= within;

/**
 * Write subbox's cues into the user's own audio files.
 *
 * By default only into a file that has *no* cues of its own. A track the user has
 * already cued in Serato is theirs, and subbox's copy of its cues is as old as
 * the last import — overwriting is how a DJ loses an evening's work with no
 * undo. The freshly downloaded track, which is what this is for, has none.
 *
 * `overwrite` is that judgement handed back to the user, who is the only one who
 * knows whether the cues in the file or the cues in subbox are the ones they
 * meant to keep. See OverwriteOptions.
 */
export function writeTrackCues(
    tracks: Array<{ cues: SeratoCueWire[]; localPath: string }>,
    { overwrite = false }: OverwriteOptions = {},
): WriteCuesResult {
    const result: WriteCuesResult = {
        alreadyCued: 0,
        failed: [],
        replaced: 0,
        unsupported: 0,
        written: 0,
    };
    const encoder = new V2Encoder();

    for (const { cues, localPath } of tracks) {
        const name = path.basename(localPath);
        if (cues.length === 0) continue;
        try {
            const track = Track.fromPath(localPath);
            // Read even when overwriting: the count is what tells the user, on the
            // done screen, that this run took something away from them.
            const existing = encoder.readCues(track).map(toCueWire);
            const hadCues = existing.length > 0;
            if (hadCues && !overwrite) {
                if (!sameCues(existing, writableCues(cues))) result.alreadyCued += 1;
                continue;
            }
            if (hadCues) result.replaced += 1;
            for (const cue of writableCues(cues)) {
                const isLoop = cue.type === 'loop';
                track.addHotCue(
                    new HotCue({
                        end: isLoop ? (cue.end_ms ?? null) : null,
                        index: cue.index,
                        name: cue.name,
                        start: cue.start_ms,
                        type: isLoop ? HotCueType.LOOP : HotCueType.CUE,
                    }),
                );
            }
            encoder.write(track);
            result.written += 1;
        } catch (err: any) {
            // Counted, not failed. "We have no writer for this container" is a
            // property of subbox, not of the user's file, and putting it in
            // `failed` would tell them something went wrong with a track that
            // is perfectly fine.
            if (err instanceof UnsupportedContainerError) result.unsupported += 1;
            else result.failed.push({ reason: err?.message || String(err), trackName: name });
        }
    }
    return result;
}

/**
 * Write subbox's beat grid into the user's own audio files.
 *
 * Same conservatism as writeTrackCues and, deliberately, a *separate* guard. A
 * file can carry a grid and no cues or cues and no grid, so gating this on the
 * cue check would both skip files that need a grid and write grids into files
 * that should be left alone.
 *
 * The guard is "does this file already have anchors", not "does it have the
 * frame": Serato writes the frame with zero markers into every track it has
 * analysed, so testing for the frame would skip almost every file this is for.
 * It still skips most of them -- Serato's auto-analysis writes one anchor, which
 * is indistinguishable from a hand-set downbeat -- which is what `overwrite` is
 * for. See OverwriteOptions.
 *
 * A wrong grid is worse than a missing one -- it puts every hot cue on the track
 * off-beat, the user's own included -- so an anchor list that does not encode is
 * reported as a failure rather than partially written.
 */
export function writeTrackGrid(
    tracks: Array<{ beatgrid: SeratoBeatgridWire[]; localPath: string }>,
    { overwrite = false }: OverwriteOptions = {},
): WriteGridResult {
    const result: WriteGridResult = {
        alreadyGridded: 0,
        failed: [],
        replaced: 0,
        unsupported: 0,
        written: 0,
    };
    const encoder = new BeatgridEncoder();

    for (const { beatgrid, localPath } of tracks) {
        const name = path.basename(localPath);
        if (beatgrid.length === 0) continue;
        try {
            const track = Track.fromPath(localPath);
            const existing = encoder.readBeatgrid(track).map(toGridWire);
            const hadGrid = existing.length > 0;
            if (hadGrid && !overwrite) {
                if (!sameGrid(existing, beatgrid)) result.alreadyGridded += 1;
                continue;
            }
            if (hadGrid) result.replaced += 1;
            track.beatgrid = beatgrid.map((anchor) => ({
                beatsTillNext: anchor.beats_till_next ?? null,
                bpm: anchor.bpm ?? null,
                position: anchor.position_ms / 1000,
            }));
            encoder.write(track);
            result.written += 1;
        } catch (err: any) {
            if (err instanceof UnsupportedContainerError) result.unsupported += 1;
            else result.failed.push({ reason: err?.message || String(err), trackName: name });
        }
    }
    return result;
}

/** tserato's own decode of a Markers2 frame, as its readCues runs it. */
function cuesFromFrame(data: Buffer | null, trackPath: string): null | SeratoCueWire[] {
    if (!data) return [];
    try {
        // `_decode` is private in tserato's types; readCues is exactly
        // `Array.from(this._decode(data))` on the frame it found, which this already
        // has. check-serato-tag-frames.ts pins that the two agree.
        const encoder = new V2Encoder() as unknown as { _decode(d: Buffer): Iterable<HotCue> };
        return Array.from(encoder._decode(data)).map(toCueWire);
    } catch (err) {
        console.warn(`[serato] could not read cues from ${path.basename(trackPath)}:`, err);
        return null;
    }
}

/** tserato's own decode of a BeatGrid frame: a malformed one is no grid, as readBeatgrid says. */
function gridFromFrame(data: Buffer | null): SeratoBeatgridWire[] {
    if (!data) return [];
    try {
        return new BeatgridEncoder()._decode(data).map(toGridWire);
    } catch {
        return [];
    }
}

/**
 * Whether the file already holds subbox's cues. Every track downloaded back after a
 * Serato upload does, and reporting those as "left untouched" told the user to turn
 * on replacement to get cues they already had.
 */
function sameCues(a: SeratoCueWire[], b: SeratoCueWire[]): boolean {
    const slot = (cue: SeratoCueWire) => `${cue.type}:${cue.index}`;
    const other = new Map(b.map((cue) => [slot(cue), cue]));
    return (
        a.length === b.length &&
        a.every((cue) => {
            const match = other.get(slot(cue));
            return (
                !!match &&
                (cue.name || '') === (match.name || '') &&
                close(cue.start_ms, match.start_ms, 1) &&
                (cue.type !== 'loop' || close(cue.end_ms, match.end_ms, 1))
            );
        })
    );
}

/** Whether the file already holds subbox's beat grid. See sameCues. */
function sameGrid(a: SeratoBeatgridWire[], b: SeratoBeatgridWire[]): boolean {
    return (
        a.length === b.length &&
        a.every(
            (anchor, i) =>
                close(anchor.position_ms, b[i].position_ms, 0.5) &&
                close(anchor.bpm, b[i].bpm, 0.005) &&
                close(anchor.beats_till_next, b[i].beats_till_next, 0),
        )
    );
}
