import type { FileFacts } from '/@/shared/beats/file-facts';
import type { BeatsOutcome } from '/@/shared/beats/result';

// The page's side of the beats worker: one worker, one file at a time, stopped when the last run
// using it ends. Web build only: the desktop's is main/features/core/beats, and its build gets
// engine.stub.ts instead (electron.vite.config.ts), so the wasm files stay out of the installers.
import type { WebBeatsReply, WebBeatsRequest } from './protocol';

import { MAX_CHUNK_MS } from './device';

export interface WebBeatsEngine {
    analyse(file: File): Promise<BeatsOutcome & { facts?: FileFacts | null }>;
    /** The run is done with it. */
    close(): void;
}

/** The model's file beside the app, or null in a build made without it (web.vite.config.ts). */
declare const __BEATS_MODEL_FILE__: null | string;

let current: null | Promise<Shared> = null;
let users = 0;

interface Shared {
    analyse: WebBeatsEngine['analyse'];
    stop(): void;
}

/** Load the runtime and the model and check them. Throws where they can't be used. */
export async function openEngine(): Promise<WebBeatsEngine> {
    users += 1;
    let open = true;
    const close = () => {
        if (!open) return;
        open = false;
        users -= 1;
        if (users > 0) return;
        void current?.then((s) => s.stop()).catch(() => {});
        current = null;
    };
    try {
        const shared = await (current ??= start());
        return { analyse: shared.analyse, close };
    } catch (err) {
        close();
        throw err;
    }
}

function start(): Promise<Shared> {
    if (!__BEATS_MODEL_FILE__) return Promise.reject(new Error('no model in this build'));
    const modelUrl = new URL(__BEATS_MODEL_FILE__, document.baseURI).href;
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const waiting = new Map<number, (o: BeatsOutcome & { facts?: FileFacts | null }) => void>();
    let dead: null | string = null;
    let nextId = 1;
    const post = (m: WebBeatsRequest) => worker.postMessage(m);
    const stop = (why: string) => {
        dead ??= why;
        worker.terminate();
        for (const resolve of waiting.values()) resolve({ error: dead, ok: false });
        waiting.clear();
    };
    return new Promise((resolve, reject) => {
        const fail = (why: string) => {
            stop(why);
            reject(new Error(why));
        };
        worker.onerror = (e) => fail(e.message || 'the beats worker stopped');
        worker.onmessage = (e: MessageEvent<WebBeatsReply>) => {
            const m = e.data;
            if (m.type === 'fatal') return fail(m.error);
            if (m.type === 'ready') {
                if (m.chunkMs > MAX_CHUNK_MS)
                    return fail(`too slow here: ${Math.round(m.chunkMs)} ms a chunk`);
                return resolve({
                    analyse: (file) =>
                        dead
                            ? Promise.resolve({ error: dead, ok: false })
                            : new Promise((res) => {
                                  const id = nextId++;
                                  waiting.set(id, res);
                                  post({ file, id, type: 'job' });
                              }),
                    stop: () => stop('closed'),
                });
            }
            waiting.get(m.id)?.(m);
            waiting.delete(m.id);
        };
        post({ modelUrl, type: 'init' });
    });
}
