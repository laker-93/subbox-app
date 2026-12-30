import * as TagLib from 'node-taglib-sharp';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ── SUBBOX_ID tag helpers ────────────────────────────────────────────────────
//
// Everything in here is deliberately free of electron imports so it can be
// exercised directly by scripts/check-taglib-tagging.ts, which pins the
// TagLib behaviour these functions work around (see openTagFile).

const SUBBOX_ID_FIELD = 'SUBBOX_ID';

// MP4/M4A files store custom tags as iTunes-style freeform atoms keyed by a
// MEAN/NAME pair (the "----:<mean>:<name>" atom). This MEAN mirrors what the
// pymix backend writes via mutagen ("----:com.apple.iTunes:SUBBOX_ID"), so a
// SUBBOX_ID written by either side is readable by the other.
const APPLE_ITUNES_MEAN = 'com.apple.iTunes';

// A WAV gets an ID3 tag for the id, and nothing else. By default TagLib adds two kinds of tag
// meant for films as well.
TagLib.WaveFileSettings.defaultTagTypes = TagLib.TagTypes.Id3v2;

type Container = 'aac' | 'aiff' | 'flac' | 'mp4' | 'mpeg' | 'ogg' | 'wav' | 'webm';

/** What a file under each extension should hold. */
const EXTENSION_HOLDS: Record<string, Container> = {
    '.aac': 'aac',
    '.aif': 'aiff',
    '.aiff': 'aiff',
    '.flac': 'flac',
    '.m4a': 'mp4',
    '.mp3': 'mpeg',
    '.ogg': 'ogg',
    '.opus': 'ogg',
    '.wav': 'wav',
};

/** The ones pymix gives the right extension when they are mixed up (`fix_extension`). */
const MIME_TYPES: Partial<Record<Container, string>> = {
    aiff: 'audio/aiff',
    flac: 'audio/x-flac',
    mp4: 'audio/mp4',
    mpeg: 'audio/mpeg',
    wav: 'audio/wav',
};

/**
 * Whether TagLib can open this file's tags at all; logged when it can't. Opens
 * the file read-only and changes nothing.
 */
export function canOpenTags(filePath: string): boolean {
    let probe: null | TagLib.File = null;
    try {
        probe = openTagFile(filePath);
        return true;
    } catch (err) {
        // Never swallow this: a false here drops the file from the upload set
        // entirely, so without a log the user's only symptom is a track that
        // never arrives (#110).
        console.error(`[subbox-id] TagLib cannot open ${filePath}:`, err);
        return false;
    } finally {
        probe?.dispose();
    }
}

/**
 * Return the existing SUBBOX_ID for a file, or generate a fresh UUID.
 * Returns null if the file cannot be opened by TagLib at all — it has no tag
 * structure we can read or write, so there is no way to give it an id. Callers
 * are expected to have already filtered out files still being written (see
 * `isFileSizeStable`): TagLib only needs the header at the front of the file,
 * which a partial download already has, so it cannot by itself tell "still
 * downloading" from "complete".
 * If the file is valid but writing the tag fails, the id is still returned so
 * the upload can proceed. `mint` makes the new id.
 */
export function getOrCreateSubboxId(
    filePath: string,
    mint: () => string = randomUUID,
): null | string {
    // Validate the file is parseable before proceeding. This is not a
    // completeness check (a truncated file with an intact header parses fine);
    // that's handled by the caller via isFileSizeStable before this is ever
    // called. Nor is it an audio check — openTagFile deliberately does not
    // decode the stream, so a file only fails here if its *tags* are unreadable.
    if (!canOpenTags(filePath)) return null;

    const existing = readSubboxId(filePath);
    if (existing) return existing;

    const newId = mint();
    try {
        writeSubboxId(filePath, newId);
    } catch (err) {
        console.error(`[subbox-id] Failed to write SUBBOX_ID tag to ${filePath}:`, err);
    }
    return newId;
}

/**
 * Open a file with TagLib for reading and writing tags.
 *
 * The default `ReadStyle.Average` also decodes the audio properties, which for mp3
 * means hunting for the first MPEG sync frame within 0x400 bytes of the end of the
 * ID3v2 tag. Some files leave a larger gap than that — rewriting a tag smaller
 * routinely does it — so the hunt runs off the end and TagLib throws
 * `CorruptFileError: MPEG audio header not found` on a perfectly valid, playable
 * track. The watcher took that for corruption and dropped the file silently (#110).
 *
 * Nothing here ever reads `file.properties`, so on that specific failure we reopen
 * with `ReadStyle.None`, which skips the properties read entirely and lets the file
 * be tagged like any other. The reopen is gated on actually finding audio further
 * in: `ReadStyle.None` parses nothing, so without that gate the properties read —
 * buggy as it is for mp3 — would stop being any kind of "is this really audio"
 * check, and arbitrary junk with a .mp3 extension would sail through to the server.
 *
 * TagLib goes by the extension, so audio saved under another one is opened as what it is. An
 * MP4 or a WAV named .mp3 used to get an ID3 tag in front, after which nothing could play it,
 * the user's own file included (#341).
 */
export function openTagFile(filePath: string): TagLib.File {
    const holds = containerOf(filePath);
    if (holds === 'wrapped') {
        return TagLib.File.createFromPath(filePath, undefined, TagLib.ReadStyle.None);
    }
    const named = EXTENSION_HOLDS[path.extname(filePath).toLowerCase()];
    if (holds && named && holds !== named && !(holds === 'mpeg' && named === 'aac')) {
        const mimeType = MIME_TYPES[named] && MIME_TYPES[holds];
        if (!mimeType) throw new Error(`${path.basename(filePath)} holds ${holds} audio`);
        return TagLib.File.createFromPath(filePath, mimeType);
    }

    try {
        return TagLib.File.createFromPath(filePath);
    } catch (err) {
        if (!(err instanceof TagLib.CorruptFileError)) throw err;

        const file = TagLib.File.createFromPath(filePath, undefined, TagLib.ReadStyle.None);
        // mediaStartPosition is where the tags stop and the stream is meant to begin.
        const searchStart = (file as unknown as { mediaStartPosition?: number }).mediaStartPosition;
        if (typeof searchStart === 'number' && hasMpegAudioFrame(filePath, searchStart)) {
            return file;
        }
        file.dispose();
        throw err;
    }
}

/** How long a file plays, in seconds, or null when it can't be read. */
export function readSeconds(filePath: string): null | number {
    let file: null | TagLib.File = null;
    try {
        file = openTagFile(filePath);
        return file.properties.durationMilliseconds / 1000 || null;
    } catch {
        return null;
    } finally {
        file?.dispose();
    }
}

/**
 * Read the SUBBOX_ID custom tag from any audio file via node-taglib-sharp.
 * Tries each tag type present on the file in priority order:
 *   Xiph (FLAC/OGG/OPUS) → ID3v2 (MP3/WAV) → APE → ASF (WMA)
 * Returns null if the tag is absent or the file cannot be opened.
 */
export function readSubboxId(filePath: string): null | string {
    let file: null | TagLib.File = null;
    try {
        file = openTagFile(filePath);
        const types = file.tagTypes;

        if (types & TagLib.TagTypes.Xiph) {
            const xiph = file.getTag(TagLib.TagTypes.Xiph, false) as null | TagLib.XiphComment;
            const val = xiph?.getFieldFirstValue(SUBBOX_ID_FIELD);
            if (val) return val;
        }

        if (types & TagLib.TagTypes.Id3v2) {
            const id3 = file.getTag(TagLib.TagTypes.Id3v2, false) as null | TagLib.Id3v2Tag;
            if (id3) {
                const frames = id3.getFramesByClassType<TagLib.Id3v2UserTextInformationFrame>(
                    TagLib.Id3v2FrameClassType.UserTextInformationFrame,
                );
                const frame = TagLib.Id3v2UserTextInformationFrame.findUserTextInformationFrame(
                    frames,
                    SUBBOX_ID_FIELD,
                    false,
                );
                if (frame?.text[0]) return frame.text[0];
            }
        }

        if (types & TagLib.TagTypes.Ape) {
            const ape = file.getTag(TagLib.TagTypes.Ape, false) as null | TagLib.ApeTag;
            const val = ape?.getItem(SUBBOX_ID_FIELD)?.text[0];
            if (val) return val;
        }

        if (types & TagLib.TagTypes.Asf) {
            const asf = file.getTag(TagLib.TagTypes.Asf, false) as null | TagLib.AsfTag;
            const val = asf?.getDescriptorStrings(SUBBOX_ID_FIELD)[0];
            if (val) return val;
        }

        if (types & TagLib.TagTypes.Apple) {
            const apple = file.getTag(TagLib.TagTypes.Apple, false) as null | TagLib.Mpeg4AppleTag;
            const val = apple?.getFirstItunesString(APPLE_ITUNES_MEAN, SUBBOX_ID_FIELD);
            if (val) return val;
        }

        return null;
    } catch (err) {
        // A file whose SUBBOX_ID tag is genuinely present (readable by other tools
        // like ffprobe) can still fail to parse here if TagLib's ID3v2 reader is
        // stricter about the surrounding tag than the writer was — logging this is
        // the only way to distinguish "no tag" from "tag present but unreadable",
        // since both otherwise looked identical (null) and caused the file to be
        // silently treated as untagged on every scan.
        console.error(`[subbox-id] Failed to read SUBBOX_ID tag from ${filePath}:`, err);
        return null;
    } finally {
        file?.dispose();
    }
}

/**
 * Write a SUBBOX_ID custom tag to any audio file via node-taglib-sharp.
 * Uses the tag type already present on the file (Xiph > ID3v2 > APE > ASF).
 * Throws if the file cannot be opened or saved — callers decide how to handle.
 */
export function writeSubboxId(filePath: string, id: string): void {
    let file: null | TagLib.File = null;
    try {
        if (hasAbsoluteFragments(filePath)) {
            throw new Error('a longer tag would move the audio this MP4 points at');
        }
        file = openTagFile(filePath);
        const types = file.tagTypes;
        const newId3 = !(file.tagTypesOnDisk & TagLib.TagTypes.Id3v2);

        if (types & TagLib.TagTypes.Xiph) {
            const xiph = file.getTag(TagLib.TagTypes.Xiph, true) as TagLib.XiphComment;
            xiph.setFieldAsStrings(SUBBOX_ID_FIELD, id);
        } else if (types & TagLib.TagTypes.Id3v2) {
            const id3 = file.getTag(TagLib.TagTypes.Id3v2, true) as TagLib.Id3v2Tag;
            const frames = id3.getFramesByClassType<TagLib.Id3v2UserTextInformationFrame>(
                TagLib.Id3v2FrameClassType.UserTextInformationFrame,
            );
            const existing = TagLib.Id3v2UserTextInformationFrame.findUserTextInformationFrame(
                frames,
                SUBBOX_ID_FIELD,
                false,
            );
            if (existing) {
                existing.text = [id];
            } else {
                const frame = TagLib.Id3v2UserTextInformationFrame.fromDescription(SUBBOX_ID_FIELD);
                frame.text = [id];
                id3.addFrame(frame);
            }
        } else if (types & TagLib.TagTypes.Ape) {
            const ape = file.getTag(TagLib.TagTypes.Ape, true) as TagLib.ApeTag;
            ape.setItem(TagLib.ApeTagItem.fromTextValues(SUBBOX_ID_FIELD, id));
        } else if (types & TagLib.TagTypes.Asf) {
            const asf = file.getTag(TagLib.TagTypes.Asf, true) as TagLib.AsfTag;
            asf.setDescriptorStrings([id], SUBBOX_ID_FIELD);
        } else if (types & TagLib.TagTypes.Apple) {
            // MP4/M4A: store as an iTunes freeform atom. ID3v2 (the fallback below)
            // cannot be attached to an MP4 container, so this branch is required —
            // without it, SUBBOX_ID silently never persists on .m4a files.
            const apple = file.getTag(TagLib.TagTypes.Apple, true) as TagLib.Mpeg4AppleTag;
            apple.setItunesStrings(APPLE_ITUNES_MEAN, SUBBOX_ID_FIELD, id);
        } else {
            // No recognised tag type — create an ID3v2 tag as the most portable option
            const id3 = file.getTag(TagLib.TagTypes.Id3v2, true) as TagLib.Id3v2Tag;
            const frame = TagLib.Id3v2UserTextInformationFrame.fromDescription(SUBBOX_ID_FIELD);
            frame.text = [id];
            id3.addFrame(frame);
        }

        if (file.tagTypes & TagLib.TagTypes.Id3v2) {
            const id3 = file.getTag(TagLib.TagTypes.Id3v2, false) as TagLib.Id3v2Tag;
            dropUnparsedUfidFrames(id3);
            // The new ID3 tag of a WAV starts as a copy of its INFO tag, but TagLib files the
            // artist under album artist. Players read the ID3 tag first and would show none.
            if (newId3 && types & TagLib.TagTypes.RiffInfo && !id3.performers.length) {
                id3.performers = id3.albumArtists;
                id3.albumArtists = [];
            }
        }
        file.save();
    } finally {
        file?.dispose();
    }
}

/**
 * Remove UFID frames TagLib could not parse, so the tag can be saved at all.
 *
 * Jamendo (and some taggers) write `UFID:http://musicbrainz.org` with an empty
 * identifier: the owner, its NUL terminator, and nothing after. TagLib's field
 * split drops the trailing empty field, gives up parsing, and leaves `owner`
 * undefined — then throws "Argument null: text was not provided" when `save()`
 * re-renders the frame. The frame carries no identifier, so dropping it loses
 * nothing (#275).
 */
function dropUnparsedUfidFrames(id3: TagLib.Id3v2Tag): void {
    const frames = id3.getFramesByClassType<TagLib.Id3v2UniqueFileIdentifierFrame>(
        TagLib.Id3v2FrameClassType.UniqueFileIdentifierFrame,
    );
    for (const frame of frames) {
        if (frame.owner === undefined || frame.identifier === undefined) id3.removeFrame(frame);
    }
}

/**
 * True if MPEG audio starts anywhere at or after `searchStart`: a frame, with another where
 * the first one's length says it is. One alone proves nothing, as any 40 KB of noise or of
 * another codec has bytes that look like a frame header (#341).
 *
 * This is the same sync-word hunt TagLib does, without its 0x400-byte budget. It
 * exists purely so `openTagFile`'s fallback can still tell "valid audio TagLib
 * gave up looking for" from "not an audio file at all" — searching from the end
 * of the ID3v2 tag rather than from byte 0 keeps embedded JPEG artwork (whose
 * APP0 marker is literally `ff e0`) from reading as a false sync word.
 */
function hasMpegAudioFrame(filePath: string, searchStart: number): boolean {
    const CHUNK = 64 * 1024;
    // The longest frame there is, and the header after it.
    const OVERLAP = 2881 + 4;
    let fd: null | number = null;
    try {
        fd = fs.openSync(filePath, 'r');
        for (let position = searchStart; ; position += CHUNK) {
            const window = readAt(fd, position, CHUNK + OVERLAP);
            for (let i = 0; i < Math.min(window.length, CHUNK); i++) {
                if (startsMpegAudio(window, i)) return true;
            }
            if (window.length < CHUNK + OVERLAP) return false;
        }
    } catch {
        return false;
    } finally {
        if (fd !== null) fs.closeSync(fd);
    }
}

const MPEG_KBPS = {
    // By MPEG version (1, or 2 and 2.5), then by layer
    1: {
        2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
        3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    },
    2: {
        2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
        3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    },
};
const MPEG_HZ = [44100, 48000, 32000];

/**
 * What a file holds, by its first bytes, or null when they don't say. 'wrapped' is a file with
 * an ID3 tag in front that its container doesn't allow: what this app made of an MP4 named
 * .mp3 before #341. Its id is in that tag.
 */
function containerOf(filePath: string): 'wrapped' | Container | null {
    let fd: null | number = null;
    try {
        fd = fs.openSync(filePath, 'r');
        let head = readAt(fd, 0, 3000);
        const hasId3 = head.toString('latin1', 0, 3) === 'ID3';
        if (hasId3) {
            const size = head.subarray(6, 10).reduce((sum, b) => sum * 128 + (b & 0x7f), 0);
            head = readAt(fd, 10 + size + (head[5] & 0x10 ? 10 : 0), 3000);
        }
        const text = (from: number, to: number) => head.toString('latin1', from, to);
        if (text(0, 4) === 'fLaC') return 'flac'; // may have an ID3 tag in front
        if (startsMpegAudio(head, 0)) return 'mpeg';
        const container =
            text(4, 8) === 'ftyp'
                ? 'mp4'
                : text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE'
                  ? 'wav'
                  : text(0, 4) === 'FORM' && text(8, 11) === 'AIF'
                    ? 'aiff'
                    : text(0, 4) === 'OggS'
                      ? 'ogg'
                      : head.readUInt32BE(0) === 0x1a45dfa3
                        ? 'webm'
                        : null;
        return container && hasId3 ? 'wrapped' : container;
    } catch {
        return null;
    } finally {
        if (fd !== null) fs.closeSync(fd);
    }
}

/**
 * Whether an MP4 is in fragments that say where their audio is by its place in the file.
 * TagLib moves the audio when the tag grows, and corrects only an unfragmented file's index.
 */
function hasAbsoluteFragments(filePath: string): boolean {
    if (containerOf(filePath) !== 'mp4') return false;
    const fd = fs.openSync(filePath, 'r');
    try {
        for (let at = 0; ; ) {
            const head = readAt(fd, at, 16);
            if (head.length < 8) return false;
            let size = head.readUInt32BE(0);
            if (size === 1 && head.length === 16) size = Number(head.readBigUInt64BE(8));
            if (size < 8) return false; // 0: up to the end of the file
            if (head.toString('latin1', 4, 8) === 'moof') {
                const moof = readAt(fd, at, Math.min(size, 65536));
                const tfhd = moof.indexOf('tfhd', 0, 'latin1');
                return tfhd > 0 && (moof[tfhd + 7] & 1) === 1;
            }
            at += size;
        }
    } finally {
        fs.closeSync(fd);
    }
}

/** The length of the layer 2 or 3 frame starting at `at`, or 0 if none does. */
function mpegFrameLength(b: Buffer, at: number): number {
    if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return 0;
    const version = (b[at + 1] >> 3) & 3; // 0 is 2.5, 2 is 2, 3 is 1
    const layer = 4 - ((b[at + 1] >> 1) & 3);
    const rate = (b[at + 2] >> 2) & 3;
    if (version === 1 || rate === 3 || (layer !== 2 && layer !== 3)) return 0;
    const kbps = MPEG_KBPS[version === 3 ? 1 : 2][layer][b[at + 2] >> 4];
    if (!kbps) return 0;
    const hz = MPEG_HZ[rate] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const samples = layer === 3 && version !== 3 ? 576 : 1152;
    return Math.floor((samples * kbps * 125) / hz) + ((b[at + 2] >> 1) & 1);
}

function readAt(fd: number, position: number, length: number): Buffer {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, length, position));
}

function startsMpegAudio(b: Buffer, at: number): boolean {
    const length = mpegFrameLength(b, at);
    return length > 0 && mpegFrameLength(b, at + length) > 0;
}
