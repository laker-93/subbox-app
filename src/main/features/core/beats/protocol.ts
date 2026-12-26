// Messages between the beats pool (main process) and its workers (./worker.ts).
import type { BeatsResult } from '/@/shared/beats/result';

export type ExecutionProvider = 'cpu' | 'webgpu';

export type WorkerReply =
    | (BeatsResult & { id: number; ok: true; type: 'result' })
    | { ep: ExecutionProvider; type: 'ready' }
    | { error: string; id: number; ok: false; type: 'result' }
    | { error: string; type: 'fatal' };

export type WorkerRequest =
    | { ep: ExecutionProvider; model: string; threads: number; type: 'init' }
    | { ffmpeg: string; id: number; path: string; type: 'job' };
