const size = (bytes: number): string => {
    const GB = 1024 ** 3;
    const MB = 1024 ** 2;
    if (bytes >= GB) return `${Number((bytes / GB).toFixed(1))} GB`;
    return `${Math.max(1, Math.round(bytes / MB))} MB`;
};

/**
 * What an upload too big for the library says: how big it is, how much room there is, and what
 * to do about it. A free account is smaller than most DJs' libraries, so this is often the first
 * answer someone gets.
 */
export const storageLimitText = ({
    fewer,
    maxBytes,
    uploadBytes,
    usedBytes,
}: {
    /** What to choose fewer of: the things this screen lets the user pick. */
    fewer: 'crates' | 'files' | 'playlists';
    maxBytes: number;
    uploadBytes: number;
    usedBytes: number;
}): string => {
    const left = maxBytes - usedBytes;
    return left > 0
        ? `This upload is ${size(uploadBytes)}, and your ${size(maxBytes)} library has room for ${size(left)}. Choose fewer ${fewer}, or ask for more storage.`
        : `This upload is ${size(uploadBytes)}, and your ${size(maxBytes)} library is full. Ask for more storage.`;
};
