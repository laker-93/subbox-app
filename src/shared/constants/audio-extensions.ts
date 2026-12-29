/**
 * The audio files Sub-box takes from this device, without the dot: the drop zone, the
 * Watch folder and the scan of local files all read this list, so they can't disagree.
 * (`.aif` was missing from all three while pymix and the Rekordbox upload took it.)
 *
 * Not `.aifc`: TagLib can't open one here, so it could never be given a SUBBOX_ID. Nor
 * `.wma`: pymix can't give it one (pymix#453), and it doesn't play in the app.
 */
export const AUDIO_FILE_EXTENSIONS = [
    'aac',
    'aif',
    'aiff',
    'flac',
    'm4a',
    'mp3',
    'ogg',
    'opus',
    'wav',
];
