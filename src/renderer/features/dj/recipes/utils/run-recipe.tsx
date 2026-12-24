import type { QueryClient } from '@tanstack/react-query';

import i18n from '/@/i18n/i18n';
import { PymixController, RecipeBusyError } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { RecipeExisting, RecipeJob } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { toast } from '/@/shared/components/toast/toast';

// Subbox-only: running a recipe and undoing the run (subbox-workspace
// docs/design-auto-cues.md §4). Both are jobs on pymix. They're followed here rather than
// in the dialog, which closes: a toast carries the progress, then the result with Undo.

const POLL_MS = 1_000;
const UNDO_WINDOW_MS = 30_000;
// Polls that may fail in a row (a blip, a pymix restart) before giving up on watching.
const MAX_MISSES = 10;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const follow = async (jobId: string, onProgress: (job: RecipeJob) => void): Promise<RecipeJob> => {
    let misses = 0;
    for (;;) {
        try {
            const job = await PymixController.getRecipeJob({ baseUrl: urlConfig.pymix, jobId });
            if (!job.in_progress) return job;
            misses = 0;
            onProgress(job);
        } catch (error) {
            misses += 1;
            if (misses >= MAX_MISSES) throw error;
        }
        await wait(POLL_MS);
    }
};

const failed = (error: unknown, fallback: string) =>
    toast.error({
        message:
            error instanceof RecipeBusyError
                ? i18n.t('page.autoCues.busy')
                : error instanceof Error
                  ? error.message
                  : fallback,
    });

/** Start a job, show its progress in a toast, refetch the DJ data it wrote. */
const runJob = async (
    queryClient: QueryClient,
    serverId: string,
    start: () => Promise<{ job_id: string; run_id: string }>,
    message: string,
) => {
    const id = `auto-cues-${Date.now()}`;
    const { job_id, run_id } = await start();
    const showing = (text: string) => ({
        autoClose: false as const,
        id,
        loading: true,
        message: text,
    });
    toast.info(showing(message));
    try {
        const job = await follow(job_id, (j) => {
            const total = j.phase_n_total ?? 0;
            if (total < 50) return;
            toast.update(showing(`${message} ${j.phase_n_processed ?? 0} / ${total}`));
        });
        return { job, runId: run_id };
    } finally {
        toast.hide(id);
        void queryClient.invalidateQueries({ queryKey: queryKeys.dj.all(serverId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.recipes.runs(serverId) });
    }
};

export const undoRecipe = async (queryClient: QueryClient, serverId: string, runId: string) => {
    try {
        const { job } = await runJob(
            queryClient,
            serverId,
            () => PymixController.undoRecipeRun({ baseUrl: urlConfig.pymix, runId }),
            i18n.t('page.autoCues.undoing') as string,
        );
        if (job.result === false || job.summary?.failed) {
            toast.error({
                message: job.reason || job.warnings || i18n.t('page.autoCues.undoFailed'),
            });
        } else {
            toast.success({ message: i18n.t('page.autoCues.undone') });
        }
    } catch (error) {
        failed(error, i18n.t('page.autoCues.undoFailed') as string);
    }
};

export const runRecipe = async (args: {
    existing: RecipeExisting;
    queryClient: QueryClient;
    recipeId: string;
    serverId: string;
    subboxIds: string[];
}) => {
    const { existing, queryClient, recipeId, serverId, subboxIds } = args;
    try {
        const { job, runId } = await runJob(
            queryClient,
            serverId,
            () =>
                PymixController.runRecipe({
                    baseUrl: urlConfig.pymix,
                    existing,
                    recipeId,
                    subboxIds,
                }),
            i18n.t('page.autoCues.running', { count: subboxIds.length }) as string,
        );
        const cued = job.summary?.cued ?? 0;
        if (!cued) {
            if (job.result === false) {
                toast.warn({ message: job.reason || i18n.t('page.autoCues.nothingAdded') });
            } else {
                toast.info({ message: i18n.t('page.autoCues.nothingAdded') });
            }
            return;
        }
        const id = `auto-cues-done-${runId}`;
        const message = [
            i18n.t('page.autoCues.done', {
                count: cued,
                cues: i18n.t('page.autoCues.nCues', { count: job.summary?.cues ?? 0 }),
            }),
            job.summary?.failed &&
                i18n.t('page.autoCues.failedTracks', { count: job.summary.failed }),
        ]
            .filter(Boolean)
            .join(' ');
        toast.success({
            autoClose: UNDO_WINDOW_MS,
            id,
            message: (
                <Group gap="sm" justify="space-between" wrap="nowrap">
                    <span>{message}</span>
                    <Button
                        onClick={() => {
                            toast.hide(id);
                            void undoRecipe(queryClient, serverId, runId);
                        }}
                        size="compact-sm"
                        style={{ flexShrink: 0 }}
                        variant="subtle"
                    >
                        {i18n.t('page.djPrep.undo')}
                    </Button>
                </Group>
            ),
        });
    } catch (error) {
        failed(error, i18n.t('page.autoCues.runFailed') as string);
    }
};
