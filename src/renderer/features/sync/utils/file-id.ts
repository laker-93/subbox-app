/**
 * The subbox_id a file dropped on the web player gets: the same each time the same user drops
 * the same file, so one sent before an upload was cut off isn't added twice when the folder is
 * dropped again. A browser can't tag the file, and doesn't know its path; the desktop app uses
 * those (mintSubboxId in the main process).
 *
 * From the file's name, its size and four pieces of it, not all of it: a folder can be
 * gigabytes. A retagged file has other bytes at one end or a different size, so it is a new one.
 */
const PIECES = 4;
const PIECE_BYTES = 64 * 1024;

export const fileId = async (username: string, file: File): Promise<null | string> => {
    // Only on https and localhost.
    if (typeof crypto === 'undefined' || !crypto.subtle) return null;
    try {
        const last = Math.max(0, file.size - PIECE_BYTES);
        const pieces = Array.from({ length: PIECES }, (_, i) => {
            const at = Math.floor((last * i) / (PIECES - 1));
            return file.slice(at, at + PIECE_BYTES);
        });
        const seed = JSON.stringify(['subbox-drop-1', username, file.name, file.size]);
        const bytes = await new Blob([seed, ...pieces]).arrayBuffer();
        const id = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 16);
        // A UUID of version 8 (made by a rule of our own), which pymix parses as any other.
        id[6] = (id[6] & 0x0f) | 0x80;
        id[8] = (id[8] & 0x3f) | 0x80;
        const hex = Array.from(id, (b) => b.toString(16).padStart(2, '0')).join('');
        return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    } catch {
        return null; // unreadable: the upload says so
    }
};
