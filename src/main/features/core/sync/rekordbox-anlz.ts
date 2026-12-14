import * as fs from 'node:fs';

// ── Rekordbox beat grids, read from the ANLZ analysis files (subbox-app#345) ──
//
// Rekordbox doesn't keep grids in master.db. Each analysed track has an
// `ANLZ0000.DAT` under `share/PIONEER/USBANLZ/…`, found through
// `djmdContent.AnalysisDataPath`, and its `PQTZ` tag lists every beat: beat
// number in the bar (1–4), tempo ×100, and time in whole milliseconds. That list
// is what Rekordbox itself draws.
//
// The upload carries a grid as Rekordbox XML `TEMPO` anchors, which pymix stores
// as they come (`beatgrid.from_tempos`). Everything downstream places a beat by
// counting forward from the anchor before it at that anchor's BPM. So the anchors
// only have to put every beat back where `PQTZ` has it; they don't have to match
// the anchors Rekordbox's own export picks, and they don't (#343, #345).
//
// Read-only. Nothing here ever opens a file for writing.

/** One beat from `PQTZ`. */
export interface PqtzBeat {
    /** Position in the bar, 1–4. */
    beat: number;
    /** Tempo ×100, e.g. 13800 for 138.00 BPM. */
    tempo: number;
    /** Milliseconds from the start of the track. */
    timeMs: number;
}

/** A Rekordbox XML `<TEMPO>` node, with values as the XML writes them. */
export interface TempoAnchor {
    /** Beat number in the bar at this anchor (`Battito`). */
    battito: number;
    /** BPM to 2 dp, e.g. "138.00" (`Bpm`). */
    bpm: string;
    /** Seconds to 3 dp, e.g. "0.032" (`Inizio`). */
    inizio: string;
    metro: '4/4';
}

export class AnlzParseError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'AnlzParseError';
    }
}

/**
 * Where a beat may sit from the one its anchor predicts before a new anchor is
 * written. With this rule every beat of #343's 1552-track library lands within
 * 1.0 ms; Rekordbox's own export is up to 29.7 ms out (#345).
 */
export const ANCHOR_TOLERANCE_MS = 1;

const FILE_MAGIC = 'PMAI';
const PQTZ = 'PQTZ';
/** `PQTZ`'s own header: the common 12 bytes, then unknown, 0x80000, entry count. */
const PQTZ_HEADER_LEN = 24;
const PQTZ_ENTRY_LEN = 8;

/**
 * `PQTZ` beats → `TEMPO` anchors. An anchor goes at the first beat, at every
 * tempo change, wherever the next beat would sit more than ANCHOR_TOLERANCE_MS
 * from where the current anchor puts it, and wherever the beat number doesn't
 * follow on (a bar that restarts). Each anchor is that beat as `PQTZ` has it: no
 * offset is applied, because `PQTZ` times are the times Rekordbox's export
 * writes (#343).
 */
export function anchorsFromBeats(beats: PqtzBeat[]): TempoAnchor[] {
    const anchors: TempoAnchor[] = [];
    let anchor: null | PqtzBeat = null;
    let sinceAnchor = 0;
    for (const b of beats) {
        if (anchor) {
            sinceAnchor += 1;
            const msPerBeat = 6_000_000 / anchor.tempo; // 60000 / (tempo / 100)
            const predictedMs = anchor.timeMs + sinceAnchor * msPerBeat;
            const predictedBeat = ((anchor.beat - 1 + sinceAnchor) % 4) + 1;
            if (
                b.tempo === anchor.tempo &&
                b.beat === predictedBeat &&
                Math.abs(predictedMs - b.timeMs) <= ANCHOR_TOLERANCE_MS
            ) {
                continue;
            }
        }
        anchor = b;
        sinceAnchor = 0;
        anchors.push({
            battito: b.beat,
            bpm: (b.tempo / 100).toFixed(2),
            inizio: (b.timeMs / 1000).toFixed(3),
            metro: '4/4',
        });
    }
    return anchors;
}

/**
 * The beats in an ANLZ file's `PQTZ` tag. `[]` when the file has no `PQTZ` or an
 * empty one (an unanalysed track, which gets no grid, as in an XML export).
 * Throws AnlzParseError for a file that isn't ANLZ or is cut short, which the
 * caller turns into a per-track warning, never a failed upload.
 */
export function parsePqtz(buf: Buffer): PqtzBeat[] {
    if (buf.length < 12 || buf.toString('latin1', 0, 4) !== FILE_MAGIC) {
        throw new AnlzParseError('not an ANLZ file');
    }
    let offset = buf.readUInt32BE(4); // the file header's length
    while (offset + 12 <= buf.length) {
        const fourcc = buf.toString('latin1', offset, offset + 4);
        const headerLen = buf.readUInt32BE(offset + 4);
        const tagLen = buf.readUInt32BE(offset + 8);
        if (tagLen < 12 || offset + tagLen > buf.length) {
            throw new AnlzParseError(`tag ${JSON.stringify(fourcc)} runs past the end of the file`);
        }
        if (fourcc === PQTZ) {
            if (headerLen < PQTZ_HEADER_LEN) throw new AnlzParseError('PQTZ header too short');
            const count = buf.readUInt32BE(offset + 20);
            const start = offset + headerLen;
            if (start + count * PQTZ_ENTRY_LEN > offset + tagLen) {
                throw new AnlzParseError(`PQTZ says ${count} beats but holds fewer`);
            }
            const beats: PqtzBeat[] = [];
            for (let i = 0; i < count; i++) {
                const at = start + i * PQTZ_ENTRY_LEN;
                beats.push({
                    beat: buf.readUInt16BE(at),
                    tempo: buf.readUInt16BE(at + 2),
                    timeMs: buf.readUInt32BE(at + 4),
                });
            }
            return beats;
        }
        offset += tagLen;
    }
    return [];
}

/** `parsePqtz` on a file. A missing file is `[]`, like a track never analysed. */
export function readPqtzFile(file: string): PqtzBeat[] {
    let buf: Buffer;
    try {
        buf = fs.readFileSync(file);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw err;
    }
    return parsePqtz(buf);
}
