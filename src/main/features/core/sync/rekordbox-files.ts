import type { ParsedTrack } from '/@/main/features/core/sync/rekordbox-xml';

/** `/sync/match_tracks`' answer for one track. */
export interface TrackMatch {
    matched: boolean;
    // The library track it matched (laker-93/pymix#247); absent from an older pymix.
    subboxId?: null | string;
    // Matched by name: where the library's track was uploaded from, when pymix knows.
    uploadedFrom?: null | string;
}

/**
 * {path: the library's id} for the tracks that aren't sent because pymix found them, uploaded
 * from another path. The import finds a track by its path, so without this it dropped a file
 * renamed since from every playlist it rewrote. Not for a file that isn't here: the user
 * can't have meant that one by a track they have.
 */
export function matchedElsewhere(
    sent: ParsedTrack[],
    matched: TrackMatch[],
    toSend: boolean[],
    exists: (path: string) => boolean,
): Record<string, string> {
    const found: Record<string, string> = {};
    sent.forEach(({ location }, i) => {
        const { subboxId, uploadedFrom } = matched[i] ?? {};
        if (toSend[i] || !subboxId || !uploadedFrom || uploadedFrom === location) return;
        if (exists(location)) found[location] = subboxId;
    });
    return found;
}

/**
 * One file of a Rekordbox collection, however many entries list it.
 *
 * Two tracks can share an artist and a title: "[untitled]", or a song on an album and on
 * a compilation. Keyed on the name, only the first was uploaded and nobody was told
 * (#297). But Rekordbox also lists one file many times over ("X.wav" and "X-1.wav", the
 * copy on a USB export), and those are one upload: same name, artist, size in bytes and
 * length. pymix gives the others their playlist slots by this same rule
 * (laker-93/pymix#368), so the two have to agree.
 */
export function rekordboxFileKey(track: ParsedTrack): string {
    const { artist, location, name, size, totalTime } = track;
    if (!(Number(size) > 0) || !(Number(totalTime) > 0)) return location;
    return JSON.stringify([artist?.trim() ?? '', name?.trim() ?? '', size, totalTime]);
}

const formatOf = (path: string): string => {
    const extension = /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? '';
    return extension === 'aiff' ? 'aif' : extension;
};

/**
 * Which of `sent` still have to be uploaded: `matched[i]` is `sent[i]`'s answer.
 *
 * A name match can be another file with the same artist and title. It is when the library's
 * track came from a file that is still here and isn't the same size: that one is there
 * already, and this one never arrived. When that file is gone from here (the user moved
 * their music, or this is another computer) the name is all there is to go on.
 *
 * Unless the two are in different formats: an AIFF is never the WAV the library has, wherever
 * that WAV is now. Taken for it, the AIFF wasn't sent, and pymix, which finds an import's
 * tracks by path, then skipped it: the import failed with nothing added.
 */
export function tracksToSend(
    sent: ParsedTrack[],
    matched: TrackMatch[],
    fileSize: (path: string) => null | number,
): boolean[] {
    return sent.map(({ location }, i) => {
        const answer = matched[i];
        if (!answer?.matched) return true;
        if (!answer.uploadedFrom || answer.uploadedFrom === location) return false;
        if (formatOf(answer.uploadedFrom) !== formatOf(location)) return true;
        const theirs = fileSize(answer.uploadedFrom);
        const ours = fileSize(location);
        return theirs !== null && ours !== null && theirs !== ours;
    });
}
