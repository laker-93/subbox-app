import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';

import i18n from '/@/i18n/i18n';
import { DjWriteResult, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { touchesSameField } from '/@/renderer/features/dj/utils/dj-edit';
import {
    afterEdit,
    afterStep,
    type EditTimeline,
    openTimeline,
} from '/@/renderer/features/dj/utils/edit-timeline';
import { useCurrentServerId } from '/@/renderer/store';
import { DjPatch, DjTrack } from '/@/shared/api/pymix/pymix-types';
import { closeAllModals, ConfirmModal, openModal } from '/@/shared/components/modal/modal';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// Subbox-only: writing one track's DJ data from the prep view (subbox-app#241,
// design-dj-ui §3.2). Every change is one PATCH /track/{id}/dj made against the version
// the user saw; undo and the history panel revert to an earlier version, which pymix
// writes as a new one, so nothing is ever lost.
//
// Writes run one at a time, each against the version the last one left, so quick
// edits can't race each other into a 409.
//
// A 409 means another device wrote first (§10 Q7, decided here): if it changed
// something else, this edit is reapplied on top of it without asking; if it changed
// the same pad, loop, grid or key, the user picks whose wins.

export type DjEdit = Omit<DjPatch, 'expected_version'>;

const MAX_RETRIES = 3;

interface KeptTimeline {
    line: EditTimeline;
    subboxId: string;
}

const lineOf = (kept: KeptTimeline | null, subboxId: string, version: number) =>
    kept?.subboxId === subboxId && kept.line.head === version ? kept.line : openTimeline(version);

const askKeepMine = () =>
    new Promise<boolean>((resolve) => {
        let answered = false;
        const answer = (mine: boolean) => {
            if (answered) return;
            answered = true;
            closeAllModals();
            resolve(mine);
        };
        openModal({
            children: (
                <ConfirmModal
                    labels={{
                        cancel: i18n.t('page.djPrep.conflictKeepTheirs'),
                        confirm: i18n.t('page.djPrep.conflictUseMine'),
                    }}
                    onCancel={() => answer(false)}
                    onConfirm={() => answer(true)}
                >
                    <Text>{i18n.t('page.djPrep.conflictBody')}</Text>
                </ConfirmModal>
            ),
            onClose: () => answer(false),
            title: i18n.t('page.djPrep.conflictTitle'),
        });
    });

// pymix's 422 reasons are written for the user ("a loop's end must be after its start").
const report = (error: unknown) => {
    toast.error({
        message:
            error instanceof Error ? error.message : (i18n.t('page.djPrep.saveFailed') as string),
    });
    return null;
};

export const useDjEdit = (subboxId: string, dj: DjTrack | null) => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const trackKey = queryKeys.dj.track(serverId, subboxId);
    const historyKey = queryKeys.dj.history(serverId, subboxId);

    const history = useQuery({
        enabled: Boolean(serverId && subboxId && dj),
        queryFn: ({ signal }) =>
            PymixController.getTrackDjHistory({ baseUrl: urlConfig.pymix, signal, subboxId }),
        queryKey: historyKey,
    });

    const chain = useRef<Promise<unknown>>(Promise.resolve());
    const [pending, setPending] = useState(0);

    // What undo and redo step through. It names its track, because a write can finish after
    // the user has gone to the next, and starts again when the track changed elsewhere.
    const version = dj?.version ?? 0;
    const [kept, setKept] = useState<KeptTimeline | null>(null);
    const line = useMemo(() => lineOf(kept, subboxId, version), [kept, subboxId, version]);

    const settle = useCallback(
        (track: DjTrack) => {
            queryClient.setQueryData(trackKey, track);
            queryClient.invalidateQueries({ queryKey: historyKey });
            // The song table's DJ columns (#240), if that's built.
            queryClient.invalidateQueries({ queryKey: [serverId, 'dj', 'summary', subboxId] });
        },
        [historyKey, queryClient, serverId, subboxId, trackKey],
    );

    const run = useCallback(<T,>(task: () => Promise<T>) => {
        setPending((n) => n + 1);
        const next = chain.current.then(task).finally(() => setPending((n) => n - 1));
        chain.current = next.catch(() => undefined);
        return next;
    }, []);

    const write = useCallback(
        async (
            send: (expectedVersion: number) => Promise<DjWriteResult>,
            edit: DjEdit | null,
            move: (line: EditTimeline, version: number) => EditTimeline = afterEdit,
        ) => {
            // Read when the write's turn comes, and by this track's key: the queue outlives a
            // change of track, and the last track's version is a conflict on this one. It can
            // outlive the cache too, once the user has left: then, what they made the edit on.
            let base = queryClient.getQueryData<DjTrack | null>(trackKey) ?? dj;
            for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
                const result = await send(base?.version ?? 0);
                if (!result.conflict) {
                    const before = base?.version ?? 0;
                    setKept((k) => ({
                        line: move(lineOf(k, subboxId, before), result.track.version),
                        subboxId,
                    }));
                    settle(result.track);
                    return result.track;
                }
                const { current } = result;
                const clash = !edit || touchesSameField(edit, base?.cuedata, current.cuedata);
                if (clash && !(await askKeepMine())) {
                    settle(current);
                    return null;
                }
                base = current;
            }
            throw new Error(i18n.t('page.djPrep.saveFailed') as string);
        },
        [dj, queryClient, settle, subboxId, trackKey],
    );

    /** One edit. Resolves to the track as saved, or null if it wasn't. */
    const apply = useCallback(
        (edit: DjEdit) =>
            run(() =>
                write(
                    (expectedVersion) =>
                        PymixController.patchTrackDj({
                            baseUrl: urlConfig.pymix,
                            body: { ...edit, expected_version: expectedVersion },
                            subboxId,
                        }),
                    edit,
                ),
            ).catch(report),
        [run, subboxId, write],
    );

    const revertTo = useCallback(
        (toVersion: number, move?: (line: EditTimeline, version: number) => EditTimeline) =>
            run(() =>
                write(
                    (expectedVersion) =>
                        PymixController.revertTrackDj({
                            baseUrl: urlConfig.pymix,
                            expectedVersion,
                            subboxId,
                            toVersion,
                        }),
                    null,
                    move,
                ),
            ).catch(report),
        [run, subboxId, write],
    );

    const canUndo = line.at > 0 && pending === 0;
    const canRedo = line.at < line.versions.length - 1 && pending === 0;

    const step = useCallback(
        (by: -1 | 1) => revertTo(line.versions[line.at + by], (l, v) => afterStep(l, by, v)),
        [line, revertTo],
    );
    const undo = useCallback(async () => {
        if (canUndo) await step(-1);
    }, [canUndo, step]);
    const redo = useCallback(async () => {
        if (canRedo) await step(1);
    }, [canRedo, step]);

    /** Revert from the history panel: a write of its own, not a step of undo. */
    const revert = useCallback((toVersion: number) => revertTo(toVersion), [revertTo]);

    return { apply, canRedo, canUndo, history, pending: pending > 0, redo, revert, undo };
};

export type DjEditor = ReturnType<typeof useDjEdit>;
