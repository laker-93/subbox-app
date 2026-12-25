/**
 * What a BPM column cell shows (#403): the file's tag, else the tempo of the beat grid
 * subbox holds, as a whole number like the tag Navidrome gives. null when neither is known.
 */
export const shownBpm = (
    tagBpm: null | number | undefined,
    gridBpm?: null | number,
): null | number => tagBpm || Math.round(gridBpm ?? 0) || null;
