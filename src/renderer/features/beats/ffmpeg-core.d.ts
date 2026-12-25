// The part of @ffmpeg/core's emscripten module decode.ts uses (the package ships no types).
declare module '@ffmpeg/core' {
    export interface FFmpegCore {
        exec(...args: string[]): number;
        FS: {
            filesystems: { WORKERFS: unknown };
            mkdir(path: string): void;
            mount(type: unknown, opts: { files: File[] }, path: string): void;
            readFile(path: string): Uint8Array;
            rmdir(path: string): void;
            unlink(path: string): void;
            unmount(path: string): void;
        };
        reset(): void;
        ret: number;
        setLogger(cb: (m: { message: string; type: string }) => void): void;
        setTimeout(ms: number): void;
    }
    const createFFmpegCore: (opts: { mainScriptUrlOrBlob: string }) => Promise<FFmpegCore>;
    export default createFFmpegCore;
}
