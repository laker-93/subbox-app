import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BeatgridEncoder, Builder, Crate, Track, V2Encoder } from 'tserato';

import {
    CRATE_ZIP_FILENAME,
    crateEntryPath,
    crateFileNames,
    crateTrackPath,
    localTrackPath,
    nodeKey,
    readCrateTree,
    readTrackCues,
    readTrackGrid,
    resolveSeratoFolder,
    sanitizeCrateName,
    SeratoBeatgridWire,
    SeratoCueWire,
    storedTrackPath,
    volumeName,
    volumeRootOf,
    writeCrates,
    writeTrackCues,
    writeTrackGrid,
} from '../src/main/features/core/sync/serato-crates';
import { writeFlatZip } from '../src/main/features/core/sync/write-zip';

// Pins the two things about the Serato import that fail obscurely on the server
// when the client gets them wrong, and which nothing in the app itself would
// catch:
//
//   1. The crate tree. pymix builds one playlist per crate that has tracks of its
//      own, named by its full ancestry. If the preview disagrees, the user ticks
//      one set of playlists and gets another.
//   2. `all-crates.zip`. pymix extracts it and lists the directory with iterdir(),
//      not rglob(), so a `.crate` one level down parses to *zero* crates and the
//      import fails with nothing pointing at the cause.
//
// Since P4 it also pins the export half, where the stakes are different: these
// crate files are written into the user's own Serato library, so most of those
// checks are about what must NOT be destroyed.
//
// Two sections re-check against pyserato — the implementation pymix actually
// runs — and are skipped when its interpreter isn't available.
//
// Usage: pnpm run check:serato-crates

const PYSERATO_PYTHON =
    process.env.PYSERATO_PYTHON ?? path.join(os.homedir(), 'workspace/pymix/.venv/bin/python');

/**
 * The one irreversible thing this code can do, checked against real analysed files.
 *
 * A Serato-analysed MP3 carries six GEOB frames. Five of them — Analysis,
 * Autotags, BeatGrid, Markers_, Overview — are minutes of the user's work
 * (beatgrid, waveform, key/BPM) that cannot be recovered without re-analysing,
 * losing any manual gridding with it. laker-93/tserato#9 was a write that
 * replaced the whole GEOB array and took all five with it.
 *
 * Skipped when the fixture library isn't on this machine. It has to be real
 * Serato output: a synthesised file has none of the frames whose survival is the
 * thing being checked.
 */
const ANALYSED_FIXTURES =
    process.env.SERATO_QA_LIBRARY ?? path.join(os.homedir(), 'Music', 'SubboxSeratoQA');

// realpath'd, because the write checks below put real files in here and compare
// the paths tserato stored against the ones pyserato reads back. pyserato's
// Track.from_path calls Path.resolve(), which follows symlinks through whatever
// part of the path exists — and on macOS /var is a symlink to /private/var. The
// difference cannot arise on the server, where none of the user's paths exist at
// all, so resolving the fixture's own root is the honest way to remove it.
const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'serato-crates-check-')));
const seratoFolder = path.join(workDir, '_Serato_');

/**
 * Absolute paths that exist nowhere — which is both convenient and the honest
 * case: a crate stores a path, not a file, and pymix parses these crates in a
 * container that has none of the user's music on it.
 *
 * It has to be a path that exists on neither side. pyserato resolves a track path
 * through `Path.resolve()`, which follows symlinks in whatever part of the path
 * does exist, so a temp path under /var would come back /private/var on macOS and
 * stop matching the client's key — a difference that cannot arise on the server,
 * where the path resolves to nothing at all.
 */
const trackPath = (name: string) => `/subbox-check/music/${name}.mp3`;

function buildLibrary(): void {
    const builder = new Builder();

    // "Sets" holds tracks itself *and* two children — the case that decides
    // whether a crate is a playlist, a folder, or both.
    const sets = new Crate('Sets');
    sets.addTrack(Track.fromPath(trackPath('shared')));
    sets.addTrack(Track.fromPath(trackPath('sets-only')));

    const warmup = new Crate('Warmup');
    warmup.addTrack(Track.fromPath(trackPath('shared')));
    sets.children.set(warmup.name, warmup);

    const peak = new Crate('Peak');
    const deep = new Crate('Deep');
    deep.addTrack(Track.fromPath(trackPath('deep-one')));
    peak.children.set(deep.name, deep);
    sets.children.set(peak.name, peak);

    builder.save(sets, seratoFolder, true);

    // A top-level crate with no tracks anywhere: pure folder, no playlist.
    const empty = new Crate('Empty Folder');
    const emptyChild = new Crate('Nothing Here');
    empty.children.set(emptyChild.name, emptyChild);
    builder.save(empty, seratoFolder, true);
}

/** Cross-check against pyserato, which is what pymix actually parses the zip with. */
function checkAgainstPyserato(zipPath: string): void {
    if (!fs.existsSync(PYSERATO_PYTHON)) {
        console.log(`  pyserato cross-check: skipped (no interpreter at ${PYSERATO_PYTHON})`);
        return;
    }

    const script = `
import json, sys, tempfile, zipfile
from pathlib import Path
from pyserato.builder import Builder

dest = Path(tempfile.mkdtemp())
with zipfile.ZipFile(sys.argv[1]) as z:
    z.extractall(dest)

def walk(crate, components, out):
    here = components + [crate.name]
    if crate.tracks:
        out[' / '.join(here)] = sorted(str(t.path) for t in crate.tracks)
    for child in crate.children.values():
        walk(child, here, out)
    return out

out = {}
for top in Builder().parse_crates_from_root_path(dest).values():
    walk(top, [], out)
print(json.dumps(out))
`;
    const stdout = execFileSync(PYSERATO_PYTHON, ['-c', script, zipPath], { encoding: 'utf8' });
    const fromServer: Record<string, string[]> = JSON.parse(stdout);

    const selected = readCrateTree(seratoFolder).filter(
        (n) => nodeKey(n.components) !== 'Sets / Warmup',
    );
    const fromClient = Object.fromEntries(
        selected.map((n) => [nodeKey(n.components), [...n.tracks].sort()]),
    );

    // Playlist names AND track paths must agree: the paths are the manifest keys
    // pymix looks up `track_identities` by, so a difference of a single character
    // silently un-identifies every track in the crate.
    assert.deepEqual(
        fromServer,
        fromClient,
        'pymix must see the same playlists, and the same track paths, that the preview showed',
    );
    console.log(
        `  pyserato cross-check: ${Object.keys(fromServer).length} playlists and every track path agree — OK`,
    );
}

function checkCrateTree(): void {
    const nodes = readCrateTree(seratoFolder);
    const byKey = new Map(nodes.map((n) => [nodeKey(n.components), n]));

    assert.deepEqual(
        [...byKey.keys()].sort(),
        ['Sets', 'Sets / Peak / Deep', 'Sets / Warmup'],
        'a crate becomes a playlist only when it has tracks of its own',
    );
    assert.ok(!byKey.has('Sets / Peak'), 'Peak holds only a child crate, so it is a folder');
    assert.ok(!byKey.has('Empty Folder'), 'a crate tree with no tracks yields no playlist');

    assert.deepEqual(byKey.get('Sets')!.files, ['Sets.crate']);
    assert.deepEqual(byKey.get('Sets / Peak / Deep')!.files, ['Sets%%Peak%%Deep.crate']);
    assert.deepEqual(byKey.get('Sets / Warmup')!.components, ['Sets', 'Warmup']);

    assert.deepEqual(
        byKey.get('Sets')!.tracks,
        [trackPath('shared'), trackPath('sets-only')],
        'crate order is preserved, and the path is the absolute one the crate stores',
    );
    // The same track in two crates is one upload and one manifest entry; the
    // renderer needs the paths to work that out.
    assert.deepEqual(byKey.get('Sets / Warmup')!.tracks, [trackPath('shared')]);

    console.log(`  crate tree: ${nodes.length} playlists from 4 crate files — OK`);
}

function checkFolderResolution(): void {
    for (const [label, picked] of [
        ['the _Serato_ folder itself', seratoFolder],
        ['its parent', workDir],
        ['SubCrates inside it', path.join(seratoFolder, 'SubCrates')],
    ] as const) {
        assert.equal(resolveSeratoFolder(picked), seratoFolder, `picking ${label} should resolve`);
    }
    assert.equal(
        resolveSeratoFolder(path.join(workDir, 'music')),
        null,
        'a folder with no _Serato_ anywhere near it is rejected',
    );
    console.log('  folder resolution: all three ways of picking it — OK');
}

function checkZipLayout(): string {
    const nodes = readCrateTree(seratoFolder);
    // What the upload does when the user ticks two of the three playlists.
    const selected = nodes.filter((n) => nodeKey(n.components) !== 'Sets / Warmup');
    const files = Array.from(new Set(selected.flatMap((n) => n.files))).sort();
    const zipPath = packSelected(files);

    const listed = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
        .split('\n')
        .filter(Boolean)
        .sort();
    assert.deepEqual(listed, files, 'the zip holds exactly the ticked crates');
    for (const name of listed) {
        assert.ok(!name.includes('/'), `"${name}" must sit at the zip root, not in a folder`);
    }

    assert.throws(
        () =>
            writeFlatZip(path.join(workDir, 'bad.zip'), [
                { data: Buffer.from('x'), name: 'SubCrates/a.crate' },
            ]),
        /bare filenames at the zip root/,
        'a nested entry is rejected rather than silently producing an archive pymix reads as empty',
    );

    console.log(`  ${CRATE_ZIP_FILENAME}: ${listed.length} entries, all at the root — OK`);
    return zipPath;
}

function main(): void {
    console.log('Serato crate reading and packing');
    buildLibrary();
    checkCrateTree();
    checkFolderResolution();
    const zipPath = checkZipLayout();
    checkAgainstPyserato(zipPath);

    console.log('\nSerato crate writing');
    checkFileNamesMatchTseratoSave();
    checkCratesAreWritten();
    checkAnEmojiInATrackPathIsKept();
    checkPathsAreStoredSeratoStyle();
    checkEntryAndLocalPaths();
    checkATrackDownloadedUnderAnOlderNameIsFound();
    checkAnExistingParentCrateSurvives();
    checkAParentAndItsSubCrateInOneCall();
    checkAReplacedCrateIsBackedUp();
    checkNamesWithPunctuationAreKept();
    checkNamesThatCannotBeFilenames();
    checkCuesAreWrittenButNeverOverwritten();
    checkCueWritesPreserveTheAnalysis();
    checkGridsAreWrittenButNeverOverwritten();
    checkAnUngriddedAnalysedTrackIsNotMistakenForAGriddedOne();
    checkWrittenCratesAgainstPyserato();

    console.log('\nAll Serato crate checks passed.');
}
// ── Writing ─────────────────────────────────────────────────────────────────
//
// The export half. Three of these guard damage rather than correctness: the crate
// files go into the user's own Serato library, and a wrong write costs them work
// they cannot get back.

const writeDir = path.join(workDir, 'write');
const writeSerato = path.join(writeDir, '_Serato_');
const musicRoot = path.join(writeDir, 'music');

function checkAnExistingParentCrateSurvives(): void {
    // The damaging case. Writing "Sets / Deep" also writes "Sets.crate", and a
    // user who keeps tracks directly in "Sets" would lose all of them to an empty
    // rewrite they never asked for.
    const keeper = localTrack('Artist/Album/keeper.mp3');
    const sets = new Crate('Sets');
    sets.addTrack(Track.fromPath(keeper));
    new Builder().save(sets, writeSerato, true);

    const result = writeCrates(writeSerato, [
        { pathComponents: ['Sets', 'Deep'], tracks: [{ localPath: localTrack('a/b/deep.mp3') }] },
    ]);

    assert.ok(result.backupFolder, 'the parent it was about to overwrite must be backed up');
    const byKey = new Map(readCrateTree(writeSerato).map((n) => [nodeKey(n.components), n]));
    assert.deepEqual(
        byKey.get('Sets')!.tracks,
        [keeper],
        'a parent crate that already had tracks keeps them',
    );
    assert.deepEqual(byKey.get('Sets / Deep')!.tracks, [path.join(musicRoot, 'a/b/deep.mp3')]);
    console.log('  writing: an existing parent crate keeps its own tracks — OK');
}

/**
 * The trap in laker-93/subbox-app#125, checked against real Serato output.
 *
 * Serato writes `GEOB:Serato BeatGrid` into every track it analyses, with zero
 * anchors in it where the track is not gridded. So "does this file have the
 * frame" is the wrong guard and would skip almost every file this feature is
 * for. The guard has to be "does it have anchors".
 *
 * Needs real analysed fixtures: a synthesised file has no frame at all, which is
 * the one case both guards happen to agree on.
 */
function checkAnUngriddedAnalysedTrackIsNotMistakenForAGriddedOne(): void {
    if (!fs.existsSync(PYSERATO_PYTHON)) {
        console.log(`  ungridded-analysed: skipped (no interpreter at ${PYSERATO_PYTHON})`);
        return;
    }
    const framed = findAnalysedFixtures().filter((f) => geobFrames(f).includes('Serato BeatGrid'));
    if (framed.length === 0) {
        console.log(
            `  ungridded-analysed: skipped (no analysed fixtures under ${ANALYSED_FIXTURES})`,
        );
        return;
    }
    // Not the same file. The fixture library contains both states, which is the
    // premise of this check: carrying the frame and carrying a grid are
    // different things, and most of the library carries the frame alone.
    const withAnchors = framed.find((f) => (readTrackGrid(f) ?? []).length > 0);

    const dir = path.join(workDir, 'gridded');
    fs.mkdirSync(dir, { recursive: true });
    const beatgrid: SeratoBeatgridWire[] = [{ beats_till_next: null, bpm: 128.0, position_ms: 46 }];

    // ── An already-gridded track is not touched at all ───────────────────────
    if (withAnchors) {
        const gridded = path.join(dir, 'gridded.mp3');
        fs.copyFileSync(withAnchors, gridded);
        const bytesBefore = fs.readFileSync(gridded);
        const skipped = writeTrackGrid([{ beatgrid, localPath: gridded }]);
        assert.equal(skipped.written, 0);
        assert.equal(skipped.alreadyGridded, 1);
        assert.deepEqual(
            fs.readFileSync(gridded),
            bytesBefore,
            'the file must not be rewritten at all',
        );
    } else {
        console.log(
            '  ungridded-analysed: no fixture carries anchors, skipping the leave-alone half',
        );
    }

    // ── Analysed, frame present, no anchors: this one must be written ────────
    const ungridded = path.join(dir, 'ungridded.mp3');
    fs.copyFileSync(framed[0], ungridded);
    // Empty the grid the way Serato leaves an analysed-but-ungridded track: the
    // frame stays, with no anchors in it.
    const cleared = Track.fromPath(ungridded);
    cleared.beatgrid = [];
    new BeatgridEncoder().write(cleared);
    const framesBefore = geobFrames(ungridded);
    assert.ok(
        framesBefore.includes('Serato BeatGrid'),
        'the frame must still be there — that is the whole point of this check',
    );
    assert.equal(readTrackGrid(ungridded)!.length, 0, 'and it must decode to no anchors');

    const result = writeTrackGrid([{ beatgrid, localPath: ungridded }]);
    assert.equal(
        result.written,
        1,
        'a present-but-empty frame is not a grid; guarding on frame presence would skip this',
    );

    const framesAfter = geobFrames(ungridded);
    assert.deepEqual(
        framesAfter,
        framesBefore,
        'writing a grid must not disturb the cues, waveform or analysis frames',
    );
    // Same float32 tolerance as checkGridsAreWrittenButNeverOverwritten: the
    // frame cannot store 46ms exactly, and demanding it back exactly would be
    // demanding that readTrackGrid rounds.
    const writtenBack = readTrackGrid(ungridded)!;
    assert.equal(writtenBack.length, 1, 'the empty frame was written into');
    assert.ok(
        Math.abs(writtenBack[0].position_ms - 46) < 0.001,
        `anchor position ${writtenBack[0].position_ms} should be ~46`,
    );
    assert.equal(writtenBack[0].bpm, 128.0, 'the terminal anchor keeps its tempo');
    console.log(
        `  ungridded-analysed: frame present with no anchors is written into, all ` +
            `${framesAfter.length} frames intact — OK`,
    );
}

function checkAParentAndItsSubCrateInOneCall(): void {
    // subbox-app#117. The shape above, but with both crates handed to a single
    // writeCrates call -- which is what a Serato -> subbox -> Serato round trip
    // always produces, because "a big crate plus sub-crates" is the ordinary
    // shape of a real library. Each crate used to be built as its own branch and
    // saved separately, and tserato's save writes a .crate file for every level
    // of the branch it is given, so saving ['Live', 'Peak'] rewrote Live.crate as
    // an empty stub after the ['Live'] branch had just filled it. The UI still
    // reported the parent's tracks as written, so nothing on screen said so.
    const own = localTrack('Artist/Album/parent-own.mp3');
    const child = localTrack('Artist/Album/child-own.mp3');

    writeCrates(writeSerato, [
        { pathComponents: ['Live'], tracks: [{ localPath: own }] },
        { pathComponents: ['Live', 'Peak'], tracks: [{ localPath: child }] },
    ]);

    const byKey = new Map(readCrateTree(writeSerato).map((n) => [nodeKey(n.components), n]));
    assert.deepEqual(
        byKey.get('Live')!.tracks,
        [own],
        'a crate written alongside its own sub-crate keeps its tracks',
    );
    assert.deepEqual(byKey.get('Live / Peak')!.tracks, [child], 'the sub-crate is written too');
    console.log('  writing: a parent and its sub-crate in one call — OK');
}

function checkAReplacedCrateIsBackedUp(): void {
    const before = fs.readFileSync(path.join(writeSerato, 'SubCrates', 'Subbox%%Peak Time.crate'));

    const result = writeCrates(writeSerato, [
        {
            pathComponents: ['Subbox', 'Peak Time'],
            tracks: [{ localPath: localTrack('Artist/Album/three.mp3') }],
        },
    ]);

    assert.ok(result.backupFolder, 'replacing a crate must leave a copy behind');
    assert.ok(
        !result.backupFolder!.startsWith(path.join(writeSerato, 'SubCrates') + path.sep),
        'the backup must sit outside SubCrates, which Serato reads in full',
    );
    assert.deepEqual(
        fs.readFileSync(path.join(result.backupFolder!, 'Subbox%%Peak Time.crate')),
        before,
        'the backup is the crate exactly as it was',
    );
    const byKey = new Map(readCrateTree(writeSerato).map((n) => [nodeKey(n.components), n]));
    assert.deepEqual(byKey.get('Subbox / Peak Time')!.tracks, [
        path.join(musicRoot, 'Artist/Album/three.mp3'),
    ]);
    console.log('  writing: a replaced crate is backed up outside SubCrates — OK');
}

/**
 * pymix renamed `:` and the rest of what Windows can't hold out of the zip's entry
 * names (laker-93/pymix#261), and the export's `relative_path` with them. A track a
 * Mac downloaded before that is still under its old name, and is never downloaded
 * again: its subbox_id is already here. The crate has to find it by that id.
 */
function checkATrackDownloadedUnderAnOlderNameIsFound(): void {
    const before = localTrack('Giacomo Dianz/Best New Trance: April 2025/feel.mp3');
    const cachedById = new Map([['sid-feel', before]]);

    assert.equal(
        crateTrackPath(
            musicRoot,
            'Giacomo Dianz/Best New Trance_ April 2025/feel.mp3',
            'sid-feel',
            cachedById,
        ),
        before,
    );
    // Where the predicted file exists, it wins: the cache can hold a stale copy.
    const current = localTrack('Artist/Album/current.mp3');
    assert.equal(
        crateTrackPath(musicRoot, 'Artist/Album/current.mp3', 'sid-feel', cachedById),
        current,
    );
    // Neither on disk: the predicted path, which writeCrates reports as missing.
    assert.equal(
        crateTrackPath(musicRoot, 'Nope/nope.mp3', 'sid-gone', cachedById),
        path.join(musicRoot, 'Nope/nope.mp3'),
    );
    assert.equal(
        crateTrackPath(musicRoot, 'Nope/nope.mp3', null, cachedById),
        path.join(musicRoot, 'Nope/nope.mp3'),
    );
    console.log('  writing: a track downloaded under an older name is found by its id — OK');
}

function checkCratesAreWritten(): void {
    const result = writeCrates(writeSerato, [
        {
            pathComponents: ['Subbox', 'Peak Time'],
            tracks: [
                { localPath: localTrack('Artist/Album/one.mp3') },
                { localPath: localTrack('Artist/Album/two.mp3') },
                { localPath: path.join(musicRoot, 'Artist/Album/gone.mp3') },
            ],
        },
    ]);

    assert.equal(result.cratesWritten, 1);
    assert.equal(result.tracksWritten, 2);
    assert.deepEqual(result.missing, [path.join(musicRoot, 'Artist/Album/gone.mp3')]);
    assert.equal(result.backupFolder, null, 'nothing existed, so nothing was backed up');

    // Counted once however many crates hold it: "21 tracks" for a library of six misleads.
    const one = { localPath: localTrack('Artist/Album/one.mp3') };
    const gone = { localPath: path.join(musicRoot, 'Artist/Album/gone.mp3') };
    const shared = writeCrates(path.join(writeDir, 'shared', '_Serato_'), [
        { pathComponents: ['A'], tracks: [one, gone] },
        { pathComponents: ['B'], tracks: [one, gone] },
    ]);
    assert.deepEqual([shared.cratesWritten, shared.tracksWritten], [2, 1]);
    assert.equal(shared.missing.length, 1);

    // Read back through the same parse the import uses, so the round trip is the
    // assertion rather than the bytes.
    const nodes = readCrateTree(writeSerato);
    const byKey = new Map(nodes.map((n) => [nodeKey(n.components), n]));
    assert.deepEqual([...byKey.keys()], ['Subbox / Peak Time']);
    assert.deepEqual(byKey.get('Subbox / Peak Time')!.tracks, [
        path.join(musicRoot, 'Artist/Album/one.mp3'),
        path.join(musicRoot, 'Artist/Album/two.mp3'),
    ]);
    console.log('  writing: a nested crate round-trips through the import parse — OK');
}

function checkCuesAreWrittenButNeverOverwritten(): void {
    const fresh = synthMp3('Artist/Album/fresh.mp3');
    const cues = [
        { end_ms: null, index: 0, name: 'in', start_ms: 8000, type: 'cue' as const },
        { end_ms: 188000, index: 0, name: 'tail', start_ms: 180000, type: 'loop' as const },
    ];

    const first = writeTrackCues([{ cues, localPath: fresh }]);
    assert.equal(first.written, 1, 'a track with no cues of its own gets subbox’s');

    const readBack = readTrackCues(fresh)!;
    assert.deepEqual(
        readBack.map((c) => [c.type, c.start_ms, c.end_ms, c.name]),
        [
            ['cue', 8000, null, 'in'],
            ['loop', 180000, 188000, 'tail'],
        ],
        'the loop keeps its end point, which is the tserato#11 signature',
    );

    // The rule that makes this safe to point at a real library: a track the user
    // has already cued is theirs, and subbox’s copy is as old as the last import.
    const second = writeTrackCues([
        {
            cues: [{ index: 0, name: 'clobber', start_ms: 1, type: 'cue' as const }],
            localPath: fresh,
        },
    ]);
    assert.equal(second.written, 0);
    assert.equal(second.alreadyCued, 1);
    assert.deepEqual(readTrackCues(fresh), readBack, 'existing cues are left exactly as they were');

    // FLAC goes down the same path, with the same promises. The payload is the
    // same bytes as the MP3's; only where it is stored differs.
    const flac = synthFlac('Artist/Album/five.flac');
    assert.deepEqual(readTrackCues(flac), [], 'a FLAC nothing has cued reads as no cues, not null');
    assert.equal(writeTrackCues([{ cues, localPath: flac }]).written, 1);
    assert.deepEqual(
        readTrackCues(flac)!.map((c) => [c.type, c.start_ms, c.end_ms, c.name]),
        [
            ['cue', 8000, null, 'in'],
            ['loop', 180000, 188000, 'tail'],
        ],
        'a FLAC round-trips exactly what an MP3 does',
    );

    // Every track downloaded back after a Serato upload already holds subbox's own cues.
    // That is nothing to report, let alone a reason to turn on replacement.
    for (const localPath of [fresh, flac]) {
        const same = writeTrackCues([{ cues: [...cues].reverse(), localPath }]);
        assert.deepEqual([same.written, same.alreadyCued], [0, 0], 'the same cues: nothing to say');
        const moved = writeTrackCues([
            { cues: [{ ...cues[0], start_ms: 8020 }, cues[1]], localPath },
        ]);
        assert.deepEqual([moved.written, moved.alreadyCued], [0, 1], 'one cue 20 ms away differs');
        const fewer = writeTrackCues([{ cues: [cues[0]], localPath }]);
        assert.deepEqual([fewer.written, fewer.alreadyCued], [0, 1], 'a missing loop differs');
    }

    // WAV, AIFF and M4A have no reader on either side yet. Counted as
    // unsupported, not failed: nothing is wrong with the user's file.
    const wav = synthWav('Artist/Album/five.wav');
    const skipped = writeTrackCues([{ cues, localPath: wav }]);
    assert.equal(skipped.unsupported, 1);
    assert.deepEqual(skipped.failed, []);
    assert.equal(readTrackCues(wav), null, 'null, not [] — subbox could not look');

    console.log('  cues: written into an uncued track, never over an existing one — OK');
}

function checkCueWritesPreserveTheAnalysis(): void {
    if (!fs.existsSync(PYSERATO_PYTHON)) {
        console.log(`  GEOB preservation: skipped (no interpreter at ${PYSERATO_PYTHON})`);
        return;
    }
    const analysed = findAnalysedFixtures().filter((f) => geobFrames(f).length >= 6);
    if (analysed.length === 0) {
        console.log(
            `  GEOB preservation: skipped (no analysed fixtures under ${ANALYSED_FIXTURES})`,
        );
        return;
    }

    const dir = path.join(workDir, 'analysed');
    fs.mkdirSync(dir, { recursive: true });
    const cues: SeratoCueWire[] = [
        { end_ms: null, index: 0, name: 'subbox-in', start_ms: 4000, type: 'cue' },
        { end_ms: 20000, index: 0, name: 'subbox-loop', start_ms: 12000, type: 'loop' },
    ];

    // ── An already-cued track is not touched at all ─────────────────────────
    const cued = path.join(dir, 'cued.mp3');
    fs.copyFileSync(analysed[0], cued);
    assert.ok(readTrackCues(cued)!.length > 0, 'fixture should already carry cues');
    const bytesBefore = fs.readFileSync(cued);
    const skipped = writeTrackCues([{ cues, localPath: cued }]);
    assert.equal(skipped.written, 0);
    assert.equal(skipped.alreadyCued, 1);
    assert.deepEqual(fs.readFileSync(cued), bytesBefore, 'the file must not be rewritten at all');
    console.log('  GEOB preservation: an already-cued analysed track is left byte-identical — OK');

    // ── An analysed track with no cues gets them, and keeps everything else ──
    const fresh = path.join(dir, 'fresh.mp3');
    fs.copyFileSync(analysed[0], fresh);
    // Clear just the cues, the way a user who deleted them in Serato would: an
    // empty Markers2, with the other five frames still in place.
    const cleared = Track.fromPath(fresh);
    new V2Encoder().write(cleared);
    const framesBefore = geobFrames(fresh);
    assert.equal(readTrackCues(fresh)!.length, 0, 'cues cleared, frames kept');
    assert.ok(framesBefore.length >= 6, `expected the full frame set, got ${framesBefore}`);

    const result = writeTrackCues([{ cues, localPath: fresh }]);
    assert.equal(result.written, 1, `write failed: ${JSON.stringify(result.failed)}`);

    const framesAfter = geobFrames(fresh);
    assert.deepEqual(
        framesAfter,
        framesBefore,
        'writing cues must not disturb the beatgrid, waveform or analysis frames',
    );
    const back = readTrackCues(fresh)!;
    assert.deepEqual(
        back.map((c) => [c.type, c.start_ms, c.end_ms ?? null]),
        [
            ['cue', 4000, null],
            ['loop', 12000, 20000],
        ],
        'and the cues it did write must read back intact',
    );
    console.log(
        `  GEOB preservation: cues written into an analysed track, all ` +
            `${framesAfter.length} frames intact — OK`,
    );
}

/**
 * Two paths for one crate entry (#115): the one pymix reads from the crate, which the manifest
 * is keyed on, and where the file is. They are the same only on a Mac's own disk.
 */
function checkEntryAndLocalPaths(): void {
    const entry = '/Music/Bicep/Glue.mp3';
    const here = (...files: string[]) => {
        return (file: string) => files.includes(file);
    };
    const mac = (folder: string, ...files: string[]) =>
        localTrackPath(folder, entry, path.posix, here(...files));
    const win = (folder: string, ...files: string[]) =>
        localTrackPath(folder, entry, path.win32, here(...files));

    assert.equal(
        mac('/Volumes/DJ USB/_Serato_', '/Volumes/DJ USB/Music/Bicep/Glue.mp3', entry),
        '/Volumes/DJ USB/Music/Bicep/Glue.mp3',
        'the file on the drive, even with one at the same path on the Mac',
    );
    assert.equal(mac('/Users/dj/Music/_Serato_', entry), entry);
    assert.equal(
        mac('/Volumes/DJ USB/Backup/_Serato_', entry),
        entry,
        "a copied _Serato_ folder still finds the Mac's own files",
    );
    assert.equal(
        mac('/Volumes/DJ USB/_Serato_'),
        '/Volumes/DJ USB/Music/Bicep/Glue.mp3',
        'a missing file is missing from the drive',
    );
    assert.equal(win('E:\\_Serato_', 'E:\\Music\\Bicep\\Glue.mp3'), 'E:\\Music\\Bicep\\Glue.mp3');

    // What tserato hands over on each system for that entry.
    assert.equal(crateEntryPath(entry, path.posix), entry);
    assert.equal(crateEntryPath('C:\\Music\\Bicep\\Glue.mp3', path.win32), entry);
    // A backslash is an ordinary character in a Mac file name.
    assert.equal(crateEntryPath('/Music/AC\\DC.mp3', path.posix), '/Music/AC\\DC.mp3');

    // And back: what a download writes into a crate on Windows.
    assert.equal(
        storedTrackPath('E:\\_Serato_', 'E:\\Music\\Bicep\\Glue.mp3', path.win32),
        'Music/Bicep/Glue.mp3',
    );
    assert.equal(volumeRootOf('e:\\_Serato_', path.win32), 'E:\\');
    assert.notEqual(
        volumeRootOf('C:\\Users\\dj\\Music\\_Serato_', path.win32),
        volumeRootOf('E:\\Music', path.win32),
    );
    assert.deepEqual(['/', '/Volumes/DJ USB', 'E:\\'].map(volumeName), [
        'this Mac',
        'DJ USB',
        'drive E:',
    ]);
    console.log('  reading: a drive’s files are found, and pymix’s key is kept — OK');
}

function checkFileNamesMatchTseratoSave(): void {
    // crateFileNames derives what save() names its files, because the files that
    // are about to be replaced have to be known before anything is written. If
    // tserato ever changes that naming, the backup would protect the wrong files.
    const probe = path.join(writeDir, 'probe', '_Serato_');
    const leaf = new Crate('Deep');
    const mid = new Crate('Peak');
    const root = new Crate('Sets');
    mid.children.set(leaf.name, leaf);
    root.children.set(mid.name, mid);
    new Builder().save(root, probe, true);

    const actual = fs.readdirSync(path.join(probe, 'SubCrates')).sort();
    assert.deepEqual(
        actual,
        [...crateFileNames(['Sets', 'Peak', 'Deep'])].sort(),
        'crateFileNames must name exactly the files tserato writes',
    );
    console.log('  crate filenames: derived names match what tserato writes — OK');
}

function checkGridsAreWrittenButNeverOverwritten(): void {
    const fresh = synthMp3('Artist/Album/gridless.mp3');
    // Two anchors, so this exercises the shape the arithmetic actually cares
    // about: a beat count on the first, a tempo on the terminal one.
    const beatgrid: SeratoBeatgridWire[] = [
        { beats_till_next: 64, bpm: null, position_ms: 46 },
        { beats_till_next: null, bpm: 175.0, position_ms: 22000 },
    ];

    const first = writeTrackGrid([{ beatgrid, localPath: fresh }]);
    assert.equal(
        first.written,
        1,
        `a track with no grid of its own gets subbox’s: ${JSON.stringify(first.failed)}`,
    );

    const readBack = readTrackGrid(fresh)!;
    // Positions compare with a tolerance, not exactly. The frame stores float32
    // seconds, which cannot represent every whole millisecond -- 46ms comes back
    // as 46.00000008940697 -- so an exact assertion here would be asserting that
    // readTrackGrid rounds, which is the bug it used to have (the client twin of
    // laker-93/pymix#165). The tolerance is a thousandth of a millisecond: tight
    // enough that the 0.49ms quantisation would still fail it, loose enough that
    // float32 is allowed to be float32.
    assert.equal(readBack.length, 2, 'both anchors read back');
    const POS_TOLERANCE_MS = 0.001;
    for (const [i, expected] of [46, 22000].entries()) {
        assert.ok(
            Math.abs(readBack[i].position_ms - expected) < POS_TOLERANCE_MS,
            `anchor ${i} position ${readBack[i].position_ms} should be ~${expected}`,
        );
    }
    assert.deepEqual(
        readBack.map((m) => [m.beats_till_next, m.bpm]),
        [
            [64, null],
            [null, 175.0],
        ],
        'the terminal anchor keeps its tempo and the other keeps its beat count',
    );

    // The same promise the cue path makes, made separately: a track the user has
    // gridded is theirs, and a wrong grid is worse than a missing one — it puts
    // every hot cue on the track off-beat, the user’s own included.
    const second = writeTrackGrid([
        { beatgrid: [{ beats_till_next: null, bpm: 100.0, position_ms: 0 }], localPath: fresh },
    ]);
    assert.equal(second.written, 0);
    assert.equal(second.alreadyGridded, 1);
    assert.deepEqual(readTrackGrid(fresh), readBack, 'an existing grid is left exactly as it was');

    // FLAC, again through the same path.
    const flac = synthFlac('Artist/Album/six.flac');
    assert.deepEqual(readTrackGrid(flac), [], 'an ungridded FLAC reads as no anchors, not null');
    assert.equal(writeTrackGrid([{ beatgrid, localPath: flac }]).written, 1);
    // Compared against the MP3's own read rather than against literals, which is
    // both stronger and what the message already claims: the BeatGrid payload is
    // the same bytes in either container, so the float32 positions must agree to
    // the last bit -- no tolerance needed here, and no second copy of the
    // expected numbers to go stale the next time the read side changes (as it
    // just did: readTrackGrid no longer rounds, so 46 is 46.00000008940697).
    assert.deepEqual(readTrackGrid(flac), readBack, 'a FLAC round-trips exactly what an MP3 does');

    // As with cues: the file's own grid, sent back to it, is nothing to report.
    for (const localPath of [fresh, flac]) {
        const same = writeTrackGrid([{ beatgrid, localPath }]);
        assert.deepEqual([same.written, same.alreadyGridded], [0, 0], 'the same grid');
        const moved = beatgrid.map((anchor) => ({
            ...anchor,
            position_ms: anchor.position_ms + 5,
        }));
        const other = writeTrackGrid([{ beatgrid: moved, localPath }]);
        assert.deepEqual([other.written, other.alreadyGridded], [0, 1], 'a grid 5 ms away differs');
    }

    const wav = synthWav('Artist/Album/six.wav');
    const skipped = writeTrackGrid([{ beatgrid, localPath: wav }]);
    assert.equal(skipped.unsupported, 1);
    assert.deepEqual(skipped.failed, []);
    assert.equal(readTrackGrid(wav), null, 'null, not [] — subbox could not look');

    // A file that carries cues but no grid still gets one. The two guards are
    // separate for exactly this: one check for both would skip it.
    const cued = synthMp3('Artist/Album/cued-not-gridded.mp3');
    writeTrackCues([
        { cues: [{ index: 0, name: 'in', start_ms: 8000, type: 'cue' as const }], localPath: cued },
    ]);
    assert.ok(readTrackCues(cued)!.length > 0, 'fixture should carry cues');
    assert.equal(readTrackGrid(cued)!.length, 0, 'and no grid');
    assert.equal(writeTrackGrid([{ beatgrid, localPath: cued }]).written, 1);

    console.log('  grids: written into an ungridded track, never over an existing one — OK');
}

function checkNamesThatCannotBeFilenames(): void {
    // A subbox playlist name is free text; a crate name is a filename, and `/` and
    // `%%` are both structural. Renaming has to be reported, or the user goes
    // looking in Serato for a crate that is there under another name.
    const result = writeCrates(writeSerato, [
        {
            pathComponents: ['Deep / Dub', 'a%%b'],
            tracks: [{ localPath: localTrack('Artist/Album/four.mp3') }],
        },
    ]);

    assert.deepEqual(result.renamed, [
        { from: 'Deep / Dub', to: 'Deep - Dub' },
        { from: 'a%%b', to: 'a-b' },
    ]);
    assert.deepEqual(result.crateFiles, ['Deep - Dub%%a-b.crate']);
    const keys = readCrateTree(writeSerato).map((n) => nodeKey(n.components));
    assert.ok(keys.includes('Deep - Dub / a-b'), 'the renamed crate parses back as one branch');
    console.log('  writing: a name that cannot be a filename is renamed and reported — OK');
}

/** Most real crate names. Each one was renamed, unreported, and then neither backed up nor
 *  given Serato's own paths, because its file wasn't where those steps looked. */
function checkNamesWithPunctuationAreKept(): void {
    const library = path.join(writeDir, 'punctuation', '_Serato_');
    const names = ['R&B', 'Été', 'Techno (2024)', "Dj's #1", 'Friday 🔥 & more', '夜', '朝'];
    const crates = names.map((name) => ({
        pathComponents: ['Mixes & more', name],
        tracks: [{ localPath: localTrack('Artist/Album/four.mp3') }],
    }));
    const expected = names.map((name) => `Mixes & more%%${name}.crate`).sort();

    const first = writeCrates(library, crates);
    assert.deepEqual(first.renamed, []);
    const onDisk = fs
        .readdirSync(path.join(library, 'SubCrates'))
        .filter((f) => f.includes('%%'))
        .map((f) => f.normalize('NFC'))
        .sort();
    assert.deepEqual(onDisk, expected, 'one crate file per playlist, under its own name');
    for (const file of expected) {
        const stored = ptrkOf(path.join(library, 'SubCrates', file));
        assert.ok(!stored.startsWith('/'), `${file} holds Serato's own path form: ${stored}`);
    }

    // And the upload preview shows them as they are: "R&B" was "R-B", and 夜 and 朝 one crate.
    assert.deepEqual(
        readCrateTree(library)
            .map((n) => nodeKey(n.components).normalize('NFC'))
            .sort(),
        names.map((name) => `Mixes & more / ${name}`).sort(),
        'every crate is read back as itself',
    );

    // Windows can't hold some of them in a filename; a Mac can.
    assert.equal(sanitizeCrateName('Why? 12:30', 'win32'), 'Why- 12-30');
    assert.equal(sanitizeCrateName('Why? 12:30', 'darwin'), 'Why? 12:30');
    assert.equal(sanitizeCrateName('R&B', 'win32'), 'R&B');

    const again = writeCrates(library, crates);
    assert.ok(again.backupFolder, 'replacing them backs them up');
    for (const file of expected) {
        assert.ok(fs.existsSync(path.join(again.backupFolder, file)), `${file} is backed up`);
    }
    console.log('  writing: punctuation, accents and emoji in a name are kept — OK');
}

/** tserato writes half of an emoji under a length that counts all of it, which put the
 *  rest of the crate out of step: Serato lost that track and what came after it. */
function checkAnEmojiInATrackPathIsKept(): void {
    const names = ['Artist/a.mp3', 'Artist/Café 夜 🔥.mp3', 'Artist 🎧/b.mp3', 'Artist/z.mp3'];
    const library = path.join(writeDir, 'emoji', '_Serato_');
    writeCrates(library, [
        { pathComponents: ['Set'], tracks: names.map((n) => ({ localPath: localTrack(n) })) },
    ]);

    // Read by its lengths, as Serato does, and not by looking for the next 'otrk'.
    const file = fs.readFileSync(path.join(library, 'SubCrates', 'Set.crate'));
    const stored: string[] = [];
    let at = 0;
    while (at < file.length) {
        const [tag, length] = [file.toString('latin1', at, at + 4), file.readUInt32BE(at + 4)];
        assert.ok(['otrk', 'ovct', 'vrsn'].includes(tag), `a chunk starts at ${at}, not "${tag}"`);
        if (tag === 'otrk') {
            assert.equal(file.toString('latin1', at + 8, at + 12), 'ptrk');
            const body = Buffer.from(file.subarray(at + 16, at + 8 + length));
            stored.push(body.swap16().toString('utf16le'));
        }
        at += 8 + length;
    }
    assert.equal(at, file.length, 'the last chunk ends the file');
    assert.deepEqual(
        stored.map((p) => path.relative(musicRoot, `/${p}`)),
        names,
    );
    console.log('  writing: an emoji in a track path, and the tracks after it — OK');
}

/**
 * Serato resolves `ptrk` against the volume the `_Serato_` folder is on, so that
 * is the form it stores: no leading slash, and nothing of the volume in it.
 *
 * tserato writes `path.resolve()` instead. On the boot volume that only adds a
 * leading slash, which Serato tolerates — but on an external drive it writes
 * `/Volumes/DJ/Music/x.mp3`, which Serato resolves to
 * `/Volumes/DJ/Volumes/DJ/Music/x.mp3` and shows as an empty crate. Confirmed in
 * Serato DJ Pro against a disk image carrying all three forms.
 */
function checkPathsAreStoredSeratoStyle(): void {
    writeCrates(writeSerato, [
        {
            pathComponents: ['Stored'],
            tracks: [{ localPath: localTrack('Artist/Album/stored.mp3') }],
        },
    ]);

    const stored = ptrkOf(path.join(writeSerato, 'SubCrates', 'Stored.crate'));
    assert.ok(!stored.startsWith('/'), `Serato stores no leading slash; got ${stored}`);
    assert.equal(stored, path.join(musicRoot, 'Artist/Album/stored.mp3').replace(/^\/+/, ''));

    // The case the boot volume cannot show: a library on a mounted drive.
    assert.equal(
        storedTrackPath('/Volumes/DJ USB/_Serato_', '/Volumes/DJ USB/Music/x.mp3'),
        'Music/x.mp3',
    );
    assert.equal(volumeRootOf('/Volumes/DJ USB/_Serato_'), '/Volumes/DJ USB');
    assert.equal(volumeRootOf('/Users/someone/Music/_Serato_'), '/');

    // And it still comes back out as an absolute path for everything downstream.
    const node = readCrateTree(writeSerato).find((n) => nodeKey(n.components) === 'Stored');
    assert.deepEqual(node!.tracks, [path.join(musicRoot, 'Artist/Album/stored.mp3')]);
    console.log('  writing: track paths are stored the way Serato stores them — OK');
}

function checkWrittenCratesAgainstPyserato(): void {
    if (!fs.existsSync(PYSERATO_PYTHON)) {
        console.log(`  pyserato write cross-check: skipped (no interpreter at ${PYSERATO_PYTHON})`);
        return;
    }
    const script = `
import json, sys
from pathlib import Path
from pyserato.builder import Builder

def walk(crate, components, out):
    here = components + [crate.name]
    if crate.tracks:
        out[' / '.join(here)] = sorted(str(t.path) for t in crate.tracks)
    for child in crate.children.values():
        walk(child, here, out)
    return out

out = {}
for top in Builder().parse_crates_from_root_path(Path(sys.argv[1])).values():
    walk(top, [], out)
print(json.dumps(out))
`;
    const stdout = execFileSync(
        PYSERATO_PYTHON,
        ['-c', script, path.join(writeSerato, 'SubCrates')],
        { encoding: 'utf8' },
    );
    const fromServer: Record<string, string[]> = JSON.parse(stdout);
    const fromClient = Object.fromEntries(
        readCrateTree(writeSerato).map((n) => [nodeKey(n.components), [...n.tracks].sort()]),
    );

    // The round trip that matters: crates written here get re-imported through
    // pymix, which parses them with pyserato and keys the manifest on these exact
    // paths.
    assert.deepEqual(
        fromServer,
        fromClient,
        'pyserato must read back exactly the crates and paths that were written',
    );
    console.log(
        `  pyserato write cross-check: ${Object.keys(fromServer).length} crates agree — OK`,
    );
}

/** Every analysed mp3 under the fixture library, deepest frame sets first. */
function findAnalysedFixtures(): string[] {
    if (!fs.existsSync(ANALYSED_FIXTURES)) return [];
    return fs
        .readdirSync(ANALYSED_FIXTURES, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.mp3'))
        .map((e) => path.join(e.parentPath ?? (e as any).path, e.name));
}

function geobFrames(file: string): string[] {
    if (!fs.existsSync(PYSERATO_PYTHON)) return [];
    const script = `
import sys
from mutagen.mp3 import MP3
print("\\n".join(sorted(k[5:] for k in MP3(sys.argv[1]).keys() if k.startswith("GEOB:"))))
`;
    return execFileSync(PYSERATO_PYTHON, ['-c', script, file], { encoding: 'utf8' })
        .split('\n')
        .filter(Boolean);
}

try {
    main();
} finally {
    fs.rmSync(workDir, { force: true, recursive: true });
}

/** A file for a crate to point at. writeCrates leaves out anything not on disk. */
function localTrack(relative: string): string {
    const full = path.join(musicRoot, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, '');
    return full;
}

function packSelected(files: string[]): string {
    const subcrates = path.join(seratoFolder, 'SubCrates');
    const zipPath = path.join(workDir, CRATE_ZIP_FILENAME);
    writeFlatZip(
        zipPath,
        files.map((name) => ({ data: fs.readFileSync(path.join(subcrates, name)), name })),
    );
    return zipPath;
}

/** The first stored track path in a crate file, exactly as it sits on disk. */
function ptrkOf(cratePath: string): string {
    const buf = fs.readFileSync(cratePath);
    let i = 0;
    while (i + 8 <= buf.length) {
        const tag = buf.toString('ascii', i, i + 4);
        const length = buf.readUInt32BE(i + 4);
        if (tag === 'otrk') {
            // ptrk is the first chunk inside otrk.
            const inner = buf.subarray(i + 8, i + 8 + length);
            const innerLength = inner.readUInt32BE(4);
            return Buffer.from(inner.subarray(8, 8 + innerLength))
                .swap16()
                .toString('utf16le');
        }
        i += 8 + length;
    }
    throw new Error(`no otrk chunk in ${cratePath}`);
}

/**
 * A FLAC real enough for the FLAC reader: header, one comment block, padding.
 *
 * Not playable, and deliberately not built by tserato — the point of it is to
 * be a file with structure the writer has to preserve rather than rebuild.
 */
function synthFlac(relative: string): string {
    const full = path.join(musicRoot, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });

    // STREAMINFO: 4096/4096 blocksize, unknown framesizes, 44.1kHz stereo 16-bit,
    // one second of samples, then a zero md5.
    const bits = [
        [4096, 16],
        [4096, 16],
        [0, 24],
        [0, 24],
        [44100, 20],
        [1, 3],
        [15, 5],
        [44100, 36],
    ]
        .map(([value, width]) => value.toString(2).padStart(width, '0'))
        .join('');
    const streamInfo = Buffer.alloc(34);
    for (let i = 0; i < 18; i += 1) {
        streamInfo[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
    }

    const comments = ['ARTIST=Basalt Bloom', 'TITLE=Zenith Lantern'];
    const vendor = Buffer.from('subbox check', 'utf8');
    const parts = [Buffer.alloc(4), vendor, Buffer.alloc(4)];
    parts[0].writeUInt32LE(vendor.length);
    parts[2].writeUInt32LE(comments.length);
    for (const comment of comments) {
        const encoded = Buffer.from(comment, 'utf8');
        const length = Buffer.alloc(4);
        length.writeUInt32LE(encoded.length);
        parts.push(length, encoded);
    }

    const block = (type: number, body: Buffer, last: boolean): Buffer => {
        const header = Buffer.alloc(4);
        header[0] = type | (last ? 0x80 : 0);
        header.writeUIntBE(body.length, 1, 3);
        return Buffer.concat([header, body]);
    };

    fs.writeFileSync(
        full,
        Buffer.concat([
            Buffer.from('fLaC', 'latin1'),
            block(0, streamInfo, false),
            block(4, Buffer.concat(parts), false),
            block(1, Buffer.alloc(256), true),
            // One audio frame's worth of bytes. A FLAC that stops at its last
            // metadata block is not a file anything should accept, and tserato
            // refuses it by name -- so a fixture without this would be testing
            // the truncation guard rather than the FLAC path.
            Buffer.concat([Buffer.from([0xff, 0xf8, 0x69, 0x18]), Buffer.alloc(64)]),
        ]),
    );
    return full;
}

/** An mp3 real enough for mp3tag.js, after check-taglib-tagging.ts's builder. */
function synthMp3(relative: string): string {
    const full = path.join(musicRoot, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const header = Buffer.alloc(10);
    header.write('ID3', 0, 'latin1');
    header[3] = 3;
    // A 128kbps 44.1kHz mono MPEG-1 Layer III frame, followed by its 417 bytes.
    const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), Buffer.alloc(417)]);
    fs.writeFileSync(full, Buffer.concat([header, frame, frame, frame]));
    return full;
}

/**
 * A WAV header, which is all that is needed: nothing reads past it.
 *
 * Serato does keep cues in a WAV — in an ID3 chunk, byte-identical to the MP3's
 * GEOB frame — but neither library reads them yet (tserato#17, pyserato#16), so
 * this stands for "a container subbox has no reader for" rather than for WAV.
 */
function synthWav(relative: string): string {
    const full = path.join(musicRoot, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const wav = Buffer.alloc(44);
    wav.write('RIFF', 0, 'latin1');
    wav.writeUInt32LE(36, 4);
    wav.write('WAVEfmt ', 8, 'latin1');
    wav.writeUInt32LE(16, 16); // PCM fmt chunk size
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(2, 22); // stereo
    wav.writeUInt32LE(44100, 24);
    wav.writeUInt32LE(44100 * 4, 28);
    wav.writeUInt16LE(4, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'latin1');
    wav.writeUInt32LE(0, 40);
    fs.writeFileSync(full, wav);
    return full;
}
