const GB = 1024 ** 3;
const MB = 1024 ** 2;

const size = (bytes: number, round: (n: number) => number = Math.round): string => {
    if (bytes >= GB) return `${round((bytes / GB) * 10) / 10} GB`;
    return `${Math.max(1, round(bytes / MB))} MB`;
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
    // Rounded apart, so an upload just over never reads "2 GB, and there is room for 2 GB".
    const upload = size(uploadBytes, Math.ceil);
    return left >= MB
        ? `This upload is ${upload}, and your ${size(maxBytes)} library has room for ${size(left, Math.floor)}. Choose fewer ${fewer}, or get more storage.`
        : `This upload is ${upload}, and your ${size(maxBytes)} library is full. Get more storage to add this.`;
};
