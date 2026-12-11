// A pool of Beat This! workers (./worker.ts) fed from one queue (subbox-workspace#119).
//
// Sized by the load test (subbox-workspace-try trials, 2026-12-07, M2 Pro next to a 40 Mbit/s
// upload): two WebGPU workers did ~1,300 tracks/h with the UI at 120 fps and the upload untouched;
// four dented frames. On the CPU, two workers did ~230 tracks/h and four ~440; two is the cap on an
// 8 GB machine, where each ~520 MB worker counts.
//
// Kept free of electron imports (the fork is injected) so scripts/check-beats-pool.ts can drive it.
import type { BeatsResult } from './frontend';
import type { ExecutionProvider, WorkerReply, WorkerRequest } from './protocol';

export type BeatsOutcome = (BeatsResult & { ok: true }) | { error: string; ok: false };

export type Fork = (slot: number) => WorkerHandle;

export interface PoolOptions {
    /** Tried in order; a worker that can't create a session on one moves the pool to the next. */
    eps: ExecutionProvider[];
    ffmpeg: string;
    fork: Fork;
    /** Workers are stopped after this long with nothing queued, so their memory goes back. */
    idleMs?: number;
    model: string;
    sizeFor: (ep: ExecutionProvider) => number;
    threads?: number;
}

export interface WorkerHandle {
    kill(): void;
    onExit(cb: () => void): void;
    onMessage(cb: (m: WorkerReply) => void): void;
    post(m: WorkerRequest): void;
}

interface Job {
    path: string;
    resolve: (o: BeatsOutcome) => void;
}

interface Slot {
    busy: Job | null;
    handle: WorkerHandle;
    jobId: number;
    ready: boolean;
}

// A worker that dies mid-file (out of memory, a crash in a native module) is started again this
// many times in a row before the pool gives up on its slot.
const MAX_RESTARTS = 3;

export class BeatsPool {
    get ep(): ExecutionProvider | null {
        return this.epIndex < this.opts.eps.length ? this.opts.eps[this.epIndex] : null;
    }
    private closed = false;
    private epIndex = 0;
    private idleTimer: null | ReturnType<typeof setTimeout> = null;
    private nextId = 1;
    private queue: Job[] = [];
    private restarts = 0;

    private slots: Slot[] = [];

    constructor(private readonly opts: PoolOptions) {}

    analyse(path: string): Promise<BeatsOutcome> {
        if (this.closed || this.ep === null)
            return Promise.resolve({ error: 'beat analysis unavailable', ok: false });
        return new Promise((resolve) => {
            this.queue.push({ path, resolve });
            this.pump();
        });
    }

    close() {
        this.closed = true;
        this.stopAll();
        for (const j of this.queue.splice(0)) j.resolve({ error: 'closed', ok: false });
    }

    /** Files waiting or being analysed. */
    pending(): number {
        return this.queue.length + this.slots.filter((s) => s.busy).length;
    }

    private dispatch(slot: Slot) {
        const job = this.queue.shift();
        if (!job) return;
        slot.busy = job;
        slot.jobId = this.nextId++;
        slot.handle.post({
            ffmpeg: this.opts.ffmpeg,
            id: slot.jobId,
            path: job.path,
            type: 'job',
        });
    }

    private onFatal(error: string) {
        // The session couldn't be created on this provider: every slot moves to the next one.
        console.warn(`[beats] ${this.ep} unavailable: ${error.slice(0, 300)}`);
        this.epIndex++;
        this.stopAll();
        if (this.ep === null) {
            for (const j of this.queue.splice(0))
                j.resolve({
                    error: `beat analysis unavailable: ${error.slice(0, 200)}`,
                    ok: false,
                });
            return;
        }
        this.pump();
    }

    private pump() {
        if (this.closed || this.ep === null) return;
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
        for (const s of this.slots) if (s.ready && !s.busy) this.dispatch(s);
        const want = Math.min(this.opts.sizeFor(this.ep), this.slots.length + this.queue.length);
        while (this.queue.length && this.slots.length < want) this.spawn();
        if (!this.queue.length && this.slots.every((s) => !s.busy)) {
            this.idleTimer = setTimeout(() => this.stopAll(), this.opts.idleMs ?? 60_000);
        }
    }

    private spawn() {
        const ep = this.ep as ExecutionProvider;
        const handle = this.opts.fork(this.slots.length);
        const slot: Slot = { busy: null, handle, jobId: 0, ready: false };
        this.slots.push(slot);
        handle.onMessage((m) => {
            if (!this.slots.includes(slot)) return;
            if (m.type === 'ready') {
                slot.ready = true;
                this.dispatch(slot);
            } else if (m.type === 'fatal') {
                this.onFatal(m.error);
            } else if (m.type === 'result' && m.id === slot.jobId && slot.busy) {
                const job = slot.busy;
                slot.busy = null;
                this.restarts = 0;
                job.resolve(
                    m.ok
                        ? {
                              beats: m.beats,
                              cpu_s: m.cpu_s,
                              downs: m.downs,
                              duration_s: m.duration_s,
                              ...(m.features && { features: m.features }),
                              ok: true,
                              wall_s: m.wall_s,
                          }
                        : { error: m.error, ok: false },
                );
                this.dispatch(slot);
                if (!slot.busy) this.pump();
            }
        });
        handle.onExit(() => {
            const i = this.slots.indexOf(slot);
            if (i < 0) return; // stopped on purpose
            this.slots.splice(i, 1);
            if (slot.busy) slot.busy.resolve({ error: 'the beats worker stopped', ok: false });
            if (++this.restarts > MAX_RESTARTS) {
                this.onFatal('the beats worker kept stopping');
                return;
            }
            this.pump();
        });
        handle.post({ ep, model: this.opts.model, threads: this.opts.threads ?? 1, type: 'init' });
    }

    private stopAll() {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
        const slots = this.slots.splice(0);
        for (const s of slots) {
            if (s.busy) this.queue.unshift(s.busy);
            s.handle.kill();
        }
    }
}
