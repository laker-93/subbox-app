import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createWithEqualityFn } from 'zustand/traditional';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { queryClient } from '/@/renderer/lib/react-query';
import { useCurrentServerId } from '/@/renderer/store';
import { GridCorrections } from '/@/shared/api/pymix/pymix-types';

// Subbox-only: what the grid analysis did to the user's grids (subbox-workspace#119).
// Polled while tracks are still waiting to be checked, so the counts move during and
// after an upload.

// The analysis worker only finds an upload's tracks on its next sweep (every 10 minutes
// on prod), so right after an upload nothing is waiting yet and the waiting count alone
// would never start the polling. An upload starts it for this long instead.
const AFTER_UPLOAD_MS = 15 * 60 * 1000;
const POLL_MS = 10_000;
let expectedUntil = 0;

// "X of N checked" for the uploads of this session. pymix only says how many tracks are
// still waiting, so the run counts the rest itself: each drop in `waiting` between two polls
// is that many checked, and so is each new result. N is the tracks the uploads said were
// coming, or more if more turned up waiting. A page opened while tracks are waiting starts a
// run of its own from there.
interface CheckRun {
    /** Tracks the app knows are done, from the drops in `waiting` and the new results. */
    checked: number;
    /** Tracks the uploads of this run said were coming. */
    expected: number;
    expectedAt: number;
    lastWaiting: number;
    resultsAtStart: null | number;
    /** pymix has shown it is working on this run's tracks. */
    seen: boolean;
    startedAt: number;
}

const useCheckRunStore = createWithEqualityFn<{ run: CheckRun | null }>()(() => ({ run: null }));

const resultsIn = (data: GridCorrections) => {
    const s = data.summary;
    return s.checked + s.added + s.refused + s.skipped + s.not_analysed;
};

// An upload that joins a run still being checked: its tracks take a moment to be queued, and
// until they are, an empty queue doesn't mean the run is done.
const JOIN_GRACE_MS = 2 * 60 * 1000;

const runFinished = (run: CheckRun | null) =>
    !!run &&
    run.seen &&
    run.lastWaiting === 0 &&
    (run.checked >= run.expected || Date.now() - run.expectedAt > JOIN_GRACE_MS);

const noteCorrections = (data: GridCorrections | null) => {
    if (!data) return;
    const waiting = data.summary.waiting;
    const results = resultsIn(data);
    const { run } = useCheckRunStore.getState();
    if (!run || (runFinished(run) && waiting > 0)) {
        if (waiting === 0) return;
        useCheckRunStore.setState({
            run: {
                checked: 0,
                expected: 0,
                expectedAt: 0,
                lastWaiting: waiting,
                resultsAtStart: results,
                seen: true,
                startedAt: Date.now(),
            },
        });
        return;
    }
    const resultsAtStart = run.resultsAtStart ?? results;
    const checked = Math.max(
        run.checked + Math.max(0, run.lastWaiting - waiting),
        results - resultsAtStart,
    );
    useCheckRunStore.setState({
        run: {
            ...run,
            checked,
            lastWaiting: waiting,
            resultsAtStart,
            seen: run.seen || waiting > 0 || results !== resultsAtStart,
        },
    });
};

/**
 * Called when an upload finishes: its tracks' grids will be checked soon. `tracks` is how
 * many it imported, the N of "X of N checked".
 */
export const expectGridChecks = (serverId: null | string | undefined, tracks = 0) => {
    expectedUntil = Date.now() + AFTER_UPLOAD_MS;
    const key = queryKeys.gridCorrections.root(serverId ?? '');
    const { run } = useCheckRunStore.getState();
    if (!run || runFinished(run) || Date.now() - run.startedAt > AFTER_UPLOAD_MS) {
        const cached = queryClient.getQueryData<GridCorrections | null>(key);
        const startedAt = Date.now();
        // A run pymix never picks up (a server without grid checks) stops saying it's starting.
        setTimeout(() => {
            const now = useCheckRunStore.getState().run;
            if (now?.startedAt === startedAt && !now.seen) useCheckRunStore.setState({ run: null });
        }, AFTER_UPLOAD_MS);
        useCheckRunStore.setState({
            run: {
                checked: 0,
                expected: tracks,
                expectedAt: Date.now(),
                lastWaiting: cached?.summary.waiting ?? 0,
                resultsAtStart: cached ? resultsIn(cached) : null,
                seen: false,
                startedAt,
            },
        });
    } else {
        useCheckRunStore.setState({
            run: { ...run, expected: run.expected + tracks, expectedAt: Date.now() },
        });
    }
    void queryClient.invalidateQueries({ queryKey: key });
};

export type GridCheckProgress =
    | { checked: number; state: 'checking'; total: number }
    | { needsCheck: number; state: 'done'; total: number }
    | { state: 'idle' }
    | { state: 'starting'; total: number };

/** Where this session's grid checks are: about to start, X of N, or all done. */
export const useGridCheckProgress = (data: GridCorrections | null | undefined) => {
    const run = useCheckRunStore((s) => s.run);
    if (!run || !data) return { state: 'idle' } as GridCheckProgress;
    const waiting = data.summary.waiting;
    const total = Math.max(run.expected, run.checked + waiting);
    if (!run.seen) {
        // pymix hasn't picked the tracks up yet (a run it never does is dropped after the window).
        return { state: 'starting', total } as GridCheckProgress;
    }
    if (waiting > 0 || !runFinished({ ...run, lastWaiting: waiting })) {
        return {
            checked: Math.min(run.checked, total - waiting),
            state: 'checking',
            total,
        } as GridCheckProgress;
    }
    return { needsCheck: data.summary.needs_check, state: 'done', total } as GridCheckProgress;
};

export const useGridCorrections = (options?: { enabled?: boolean }) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId) && (options?.enabled ?? true),
        queryFn: async ({ signal }) => {
            const data = await PymixController.getGridCorrections({
                baseUrl: urlConfig.pymix,
                signal,
            });
            noteCorrections(data);
            return data;
        },
        queryKey: queryKeys.gridCorrections.root(serverId),
        refetchInterval: (query) =>
            (query.state.data?.summary.waiting ?? 0) > 0 || Date.now() < expectedUntil
                ? POLL_MS
                : false,
    });
};

export const useGridCorrectionsAction = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return useMutation({
        mutationFn: ({ action, subboxIds }: { action: 'keep' | 'revert'; subboxIds: string[] }) =>
            PymixController.gridCorrectionsAction({ action, baseUrl: urlConfig.pymix, subboxIds }),
        onSettled: (_data, _error, { subboxIds }) => {
            queryClient.invalidateQueries({ queryKey: queryKeys.gridCorrections.root(serverId) });
            // The prep view and the DJ columns read the same grids.
            for (const id of subboxIds) {
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.track(serverId, id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.summary(serverId, id) });
                queryClient.invalidateQueries({ queryKey: queryKeys.dj.history(serverId, id) });
            }
        },
    });
};
