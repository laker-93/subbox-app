/**
 * The states of a track's DJ data that undo and redo step through, oldest first.
 *
 * Every undo and redo writes a new version too, so stepping back by version number walked
 * onto the versions they had written: after an undo and a redo, two more undos put back the
 * change the user had just taken out (#263). This lists only the versions the user made.
 */
export interface EditTimeline {
    at: number;
    /** The newest version this knows of. Any other means the track changed elsewhere. */
    head: number;
    versions: number[];
}

/** For a track as it was opened: everything before is there to go back to. */
export const openTimeline = (version: number): EditTimeline => ({
    at: Math.max(version - 1, 0),
    head: version,
    versions: Array.from({ length: version }, (_, i) => i + 1),
});

/** After a new edit or a revert from the history panel. What had been undone is dropped. */
export const afterEdit = (line: EditTimeline, version: number): EditTimeline => {
    if (version === line.head) return line;
    const versions = [...line.versions.slice(0, line.at + 1), version];
    return { at: versions.length - 1, head: version, versions };
};

/** After an undo (-1) or a redo (1), which wrote `version` with the same contents. */
export const afterStep = (line: EditTimeline, step: -1 | 1, version: number): EditTimeline => ({
    ...line,
    at: line.at + step,
    head: version,
});
