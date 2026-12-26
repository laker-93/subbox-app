import assert from 'node:assert/strict';

import type { BeatsOutcome } from '../src/shared/beats/result';

import { parseFfmpegBanner } from '../src/shared/beats/file-facts';
import { runUploadBeats } from '../src/shared/beats/upload-beats';

// An upload's beats run (subbox-workspace#119) against a fake pool and a fake pymix: the intent
// goes first, each result goes as soon as no call is out (batched up to 25 while one is), and an
// old pymix (404) or one that doesn't accept this
// model stops the run without failing anything.
//
// Usage: pnpm run check:upload-beats

const ANALYSER = {
    ep: 'webgpu',
    ffmpeg: '6.0',
    frontend: 'subbox-js-logmel-1',
    model: 'beat_this-final0',
    model_sha256: 'x',
};

const tracks = (n: number) =>
    [...Array(n)].map((_, i) => ({ path: `/m/${i}.mp3`, subboxId: `id-${i}` }));

const okPool = (fail: Set<string> = new Set()) => ({
    async analyse(path: string): Promise<BeatsOutcome> {
        this.analysed.push(path);
        await new Promise((r) => setTimeout(r, 1));
        if (fail.has(path)) return { error: 'ffmpeg 1: Invalid data', ok: false };
        return { beats: [0.5, 1], cpu_s: 1, downs: [0.5], duration_s: 200, ok: true, wall_s: 1 };
    },
    analysed: [] as string[],
});

function pymix(answer: (route: string, body: any) => any) {
    const calls: Array<{ body: any; route: string }> = [];
    return {
        calls,
        post: async (route: string, body: any) => {
            calls.push({ body, route });
            // A pymix with the release route hands undecodable tracks back to the server.
            if (route.endsWith('/release')) return { released: body.subbox_ids.length };
            return answer(route, body);
        },
    };
}

const http = (status: number) =>
    Object.assign(new Error(`HTTP ${status}`), { response: { status } });

async function main(): Promise<void> {
    // ── intent, then every result as it's found ───
    {
        const server = pymix((route, body) =>
            route.endsWith('/intent')
                ? { accepted: true, pending: body.subbox_ids.length }
                : { accepted: true, rejected: [], stored: body.tracks.length },
        );
        const pool = okPool(new Set(['/m/3.mp3']));
        const seen: Array<{ done: number; finished: boolean; total: number }> = [];
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            onProgress: (p) => seen.push(p),
            pool,
            post: server.post,
            tracks: tracks(60),
        });
        assert.deepEqual(s, { analysed: 59, failed: 1, stored: 59 });
        // Progress: 0 after the intent, one step per track (the failed one too), then finished.
        assert.deepEqual(seen[0], { done: 0, finished: false, total: 60 });
        assert.equal(seen.length, 62);
        assert.ok(seen.slice(1, -1).every((p, i) => p.done === i + 1 && !p.finished));
        assert.deepEqual(seen.at(-1), { done: 60, finished: true, total: 60 });
        assert.equal(server.calls[0].route, '/analysis/beats/intent');
        assert.equal(server.calls[0].body.subbox_ids.length, 60);
        // The track that couldn't be analysed is handed back to the server at the end.
        assert.deepEqual(server.calls.at(-1), {
            body: { subbox_ids: ['id-3'] },
            route: '/analysis/beats/release',
        });
        const batches = server.calls.slice(1, -1);
        // The first result doesn't wait for others.
        assert.equal(batches[0].body.tracks.length, 1);
        assert.ok(batches.every((c) => c.body.tracks.length <= 25));
        assert.ok(
            batches.every(
                (c) => c.route === '/analysis/beats' && c.body.analyser.model === ANALYSER.model,
            ),
        );
        const sent = batches.flatMap((c) => c.body.tracks);
        assert.equal(sent.length, 59);
        assert.equal(new Set(sent.map((t: any) => t.subbox_id)).size, 59);
        assert.ok(!sent.some((t: any) => t.subbox_id === 'id-3'));
        assert.deepEqual(Object.keys(sent[0]).sort(), [
            'beats',
            'downs',
            'duration_s',
            'subbox_id',
        ]);
    }

    // ── a slow pymix: results found while a call is out go together, 25 at most, one call at a time ───
    {
        let out = 0;
        let maxOut = 0;
        const server = pymix(async (route, body) => {
            if (route.endsWith('/intent')) return { accepted: true, pending: 80 };
            maxOut = Math.max(maxOut, ++out);
            await new Promise((r) => setTimeout(r, 40));
            out--;
            return { accepted: true, rejected: [], stored: body.tracks.length };
        });
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            pool: okPool(),
            post: server.post,
            tracks: tracks(80),
        });
        assert.equal(s.stored, 80);
        const sizes = server.calls.slice(1).map((c) => c.body.tracks.length);
        assert.equal(sizes[0], 1);
        assert.ok(
            sizes.some((n) => n > 1),
            `sizes ${sizes}`,
        );
        assert.ok(
            sizes.every((n) => n <= 25),
            `sizes ${sizes}`,
        );
        assert.equal(maxOut, 1);
    }

    // ── a drop upload: the intent names each id's file under watch/, then says so ───
    {
        const server = pymix((route, body) =>
            route.endsWith('/intent')
                ? { accepted: true, pending: body.subbox_ids.length }
                : { accepted: true, rejected: [], stored: body.tracks.length },
        );
        const told: boolean[] = [];
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            onIntent: (ok) => told.push(ok),
            pool: okPool(),
            post: server.post,
            tracks: tracks(3),
            watchPaths: { 'id-0': 'drop/a.mp3', 'id-2': 'drop/c.mp3' },
        });
        assert.equal(s.stored, 3);
        assert.deepEqual(server.calls[0].body.watch_paths, {
            'id-0': 'drop/a.mp3',
            'id-2': 'drop/c.mp3',
        });
        assert.deepEqual(told, [true]);
    }

    // ── a pymix from before this: nothing analysed ───
    {
        const server = pymix(() => {
            throw http(404);
        });
        const pool = okPool();
        const seen: Array<{ done: number; finished: boolean; total: number }> = [];
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            onProgress: (p) => seen.push(p),
            pool,
            post: server.post,
            tracks: tracks(10),
        });
        assert.equal(s.stopped, 'server_too_old');
        assert.equal(pool.analysed.length, 0);
        // The count still ends, so nothing on screen waits for it.
        assert.deepEqual(seen, [{ done: 0, finished: true, total: 10 }]);
    }

    // ── a pymix that doesn't take this model: nothing analysed ───
    {
        const server = pymix(() => ({ accepted: false, pending: 0 }));
        const pool = okPool();
        const told: boolean[] = [];
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            onIntent: (ok) => told.push(ok),
            pool,
            post: server.post,
            tracks: tracks(10),
        });
        assert.equal(s.stopped, 'not_accepted');
        assert.equal(pool.analysed.length, 0);
        assert.deepEqual(told, [false]);
    }

    // ── pymix unreachable mid-run: analysis stops, the server does the rest ───
    {
        let n = 0;
        const server = pymix((route) => {
            if (route.endsWith('/intent')) return { accepted: true, pending: 100 };
            if (n++ === 0) return { accepted: true, rejected: [], stored: 25 };
            throw new Error('ECONNRESET');
        });
        const pool = okPool();
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            pool,
            post: server.post,
            tracks: tracks(100),
        });
        assert.equal(s.stopped, 'unreachable');
        assert.equal(s.stored, 25);
        assert.ok(pool.analysed.length < 100, `analysed ${pool.analysed.length}`);
    }

    // ── nothing to do ───
    {
        const server = pymix(() => ({}));
        assert.deepEqual(
            await runUploadBeats({
                analyser: () => ANALYSER,
                pool: okPool(),
                post: server.post,
                tracks: [],
            }),
            { analysed: 0, failed: 0, stored: 0 },
        );
        assert.equal(server.calls.length, 0);
    }

    // ── the file's facts and the imported grid go with the beats (#119 stage 2) ───
    {
        const server = pymix((route, body) =>
            route.endsWith('/intent')
                ? { accepted: true, pending: body.subbox_ids.length }
                : { accepted: true, rejected: [], stored: body.tracks.length },
        );
        const grid = {
            beatgrid: [{ battito: 1, bpm: 128, metro: '4/4', position_ms: 51.2 }],
            clock: 'rekordbox' as const,
        };
        await runUploadBeats({
            analyser: () => ANALYSER,
            pool: okPool(),
            post: server.post,
            // A probe that fails costs only the facts.
            probe: async (path) => {
                if (path === '/m/1.mp3') throw new Error('spawn ENOENT');
                return { codec: 'mp3', sample_rate: 44100, start_time_s: 0.025057 };
            },
            tracks: [
                { grid, path: '/m/0.mp3', subboxId: 'id-0' },
                { path: '/m/1.mp3', subboxId: 'id-1' },
            ],
        });
        const sent = server.calls
            .filter((c) => c.route === '/analysis/beats')
            .flatMap((c) => c.body.tracks);
        const byId = Object.fromEntries(sent.map((t: any) => [t.subbox_id, t]));
        assert.deepEqual(byId['id-0'].facts, {
            codec: 'mp3',
            sample_rate: 44100,
            start_time_s: 0.025057,
        });
        assert.deepEqual(byId['id-0'].grid, grid);
        assert.equal('facts' in byId['id-1'], false);
        assert.equal('grid' in byId['id-1'], false);
    }

    // ── releaseAtOnce (the web player): a failed track goes back before the run ends ───
    {
        const calls: string[] = [];
        const pool = okPool(new Set(['/m/0.mp3', '/m/3.mp3']));
        const s = await runUploadBeats({
            analyser: () => ANALYSER,
            inFlight: 1,
            pool,
            post: async (route, body: any) => {
                calls.push(
                    `${route} ${(body.subbox_ids ?? body.tracks.map((t: any) => t.subbox_id)).join()}`,
                );
                return { accepted: true, stored: body.tracks?.length ?? 0 };
            },
            releaseAtOnce: true,
            tracks: tracks(5),
        });
        assert.equal(s.failed, 2);
        const released = calls.filter((c) => c.includes('release'));
        assert.deepEqual(released, [
            '/analysis/beats/release id-0',
            '/analysis/beats/release id-3',
        ]);
        const last = calls.findIndex((c) => c.startsWith('/analysis/beats ') && c.endsWith('id-4'));
        assert.ok(calls.indexOf(released[0]) < last);
    }

    // ── ffmpeg's banner ───
    assert.deepEqual(
        parseFfmpegBanner(
            [
                "Input #0, mp3, from 'a.mp3':",
                '  Duration: 00:05:17.61, start: 0.025057, bitrate: 320 kb/s',
                '  Stream #0:0: Audio: mp3 (mp3float), 44100 Hz, stereo, fltp, 320 kb/s',
                '  Stream #0:1: Video: mjpeg (Baseline), yuvj420p, 500x500, 90k tbr (attached pic)',
            ].join('\n'),
        ),
        { codec: 'mp3', sample_rate: 44100, start_time_s: 0.025057 },
    );
    assert.deepEqual(
        parseFfmpegBanner(
            [
                '  Duration: 00:00:00.30, bitrate: 741 kb/s',
                '  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, mono, s16, 705 kb/s',
            ].join('\n'),
        ),
        { codec: 'pcm_s16le', sample_rate: 44100 },
    );
    assert.deepEqual(
        parseFfmpegBanner(
            '  Stream #0:0[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo',
        ),
        { codec: 'aac', sample_rate: 48000 },
    );
    assert.equal(parseFfmpegBanner('a.mp3: Invalid data found when processing input'), null);

    console.log('check-upload-beats: all checks passed');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
