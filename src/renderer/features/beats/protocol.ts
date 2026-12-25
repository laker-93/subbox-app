// Messages between the page (engine.ts) and the beats worker (worker.ts).
import type { FileFacts } from '/@/shared/beats/file-facts';
import type { BeatsResult } from '/@/shared/beats/result';

export type WebBeatsReply =
    | (BeatsResult & { facts: FileFacts | null; id: number; ok: true; type: 'result' })
    | { chunkMs: number; type: 'ready' }
    | { error: string; id: number; ok: false; type: 'result' }
    | { error: string; type: 'fatal' };

export type WebBeatsRequest =
    | { file: File; id: number; type: 'job' }
    | { modelUrl: string; type: 'init' };
