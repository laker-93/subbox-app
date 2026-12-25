// The web player's decode for the beats: ffmpeg itself, compiled to wasm (@ffmpeg/core), run with
// the arguments the desktop app and pymix give theirs.
//
// Not decodeAudioData: each browser has its own decoders, which trim an MP3's or AAC's encoder
// delay and resample in their own way, and a grid a few tens of ms out is worse than a late one.
// This is the same demuxers, decoders and resampler in every browser. Measured against the
// desktop's ffmpeg (6.0) and 7.1 on 71 files (MP3 with and without a Xing header, AAC, ALAC, FLAC,
// WAV, Ogg, Opus, WMA; 22-96 kHz; mono and stereo): the same number of samples on every one, and
// no sample further than -112 dB from theirs.
import createFFmpegCore, { type FFmpegCore } from '@ffmpeg/core';
import coreWasmUrl from '@ffmpeg/core/wasm?url';

import { SR } from '/@/shared/beats/beat-this';
import { LOW_SR } from '/@/shared/beats/features';
import { type FileFacts, parseFfmpegBanner } from '/@/shared/beats/file-facts';

/** pymix grids nothing longer than 20 minutes (a DJ mix). */
export const MAX_TRACK_S = 1200;

let core: null | Promise<FFmpegCore> = null;

export interface Decoded {
    facts: FileFacts | null;
    y11: Float32Array;
    y22: Float32Array;
}

/** @ffmpeg/core takes the address of its wasm file in the fragment of this option. */
export const loadDecoder = () =>
    (core ??= createFFmpegCore({
        mainScriptUrlOrBlob: `#${btoa(JSON.stringify({ wasmURL: coreWasmUrl }))}`,
    }));

const floats = (b: Uint8Array) =>
    new Float32Array(
        b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - (b.byteLength % 4)),
    );

const output = (rate: number, path: string) => [
    '-map',
    '0:a:0',
    '-t',
    String(MAX_TRACK_S + 1),
    '-ac',
    '1',
    '-ar',
    String(rate),
    '-f',
    'f32le',
    path,
];

/** Mono float32 at the two rates the beats and features need, from one read of the file. */
export async function decode(file: File): Promise<Decoded> {
    const ff = await loadDecoder();
    const log: string[] = [];
    try {
        ff.setLogger(({ message }) => log.push(message));
        ff.setTimeout(-1);
        // Mounted, not copied in: ffmpeg reads the file off the disk as it goes. The name is
        // ours, so a file's own can't be taken for an option or a protocol.
        ff.FS.mkdir('/in');
        ff.FS.mount(ff.FS.filesystems.WORKERFS, { files: [new File([file], 'track')] }, '/in');
        ff.exec(
            '-hide_banner',
            '-nostdin',
            '-i',
            '/in/track',
            ...output(SR, '/y22'),
            ...output(LOW_SR, '/y11'),
        );
        const code = ff.ret;
        ff.reset();
        if (code !== 0) throw new Error(`ffmpeg ${code}: ${log.slice(-3).join(' ')}`);
        const y22 = floats(ff.FS.readFile('/y22'));
        ff.FS.unlink('/y22');
        const y11 = floats(ff.FS.readFile('/y11'));
        ff.FS.unlink('/y11');
        ff.FS.unmount('/in');
        ff.FS.rmdir('/in');
        return { facts: parseFfmpegBanner(log.join('\n')), y11, y22 };
    } catch (err) {
        // Its files and mounts are in an unknown state: the next track gets a new one.
        core = null;
        throw err;
    }
}
