// Rows a selection asks for at once: far fewer requests than a page of 100 at a time.
export const RANGE_BLOCK_SIZE = 500;

/** The start of each block of rows, between two indexes, that has a row not loaded yet. */
export const missingBlocks = (
    isLoaded: (index: number) => boolean,
    startIndex: number,
    stopIndex: number,
): number[] => {
    const blocks: number[] = [];
    let index = startIndex;
    while (index <= stopIndex) {
        if (isLoaded(index)) {
            index += 1;
        } else {
            blocks.push(index);
            index += RANGE_BLOCK_SIZE;
        }
    }
    return blocks;
};
