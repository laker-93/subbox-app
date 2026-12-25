// What pymix needs to know about a track's file to work its grid out before the file reaches it
// (subbox-workspace#119 stage 2; pymix grid/early.py): the codec, and for an MP3 the start time
// and sample rate, which place a Rekordbox or Serato grid against the decode. Read off ffmpeg's
// banner for the file, the same libavformat numbers pymix's ffprobe reads. pymix checks them
// against the file once it lands, so a wrong one costs only time.

export interface FileFacts {
    codec?: string;
    sample_rate?: number;
    start_time_s?: number;
}

/** The facts in ffmpeg's banner for its first input, or null if it names no audio stream. */
export function parseFfmpegBanner(stderr: string): FileFacts | null {
    const facts: FileFacts = {};
    const start = /Duration: [^,\n]*, start: (-?\d+(?:\.\d+)?)/.exec(stderr);
    if (start) facts.start_time_s = Number(start[1]);
    // "Stream #0:0: Audio: mp3 (mp3float), 44100 Hz, stereo, fltp, 320 kb/s" (an MP3's cover art
    // is a Video stream, so the first Audio line is the one).
    const audio = /Stream #\d+:\d+[^\n]*?: Audio: ([A-Za-z0-9_]+)[^\n]*?, (\d+) Hz/.exec(stderr);
    if (!audio) return null;
    facts.codec = audio[1].toLowerCase();
    facts.sample_rate = Number(audio[2]);
    return facts;
}
