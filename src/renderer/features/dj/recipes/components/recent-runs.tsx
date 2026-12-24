import { useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRecipeRuns } from '/@/renderer/features/dj/recipes/hooks/use-recipes';
import { undoRecipe } from '/@/renderer/features/dj/recipes/utils/run-recipe';
import { useCurrentServerId } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

const SHOWN = 8;

/** The last runs that changed something, each undoable after its toast has gone. */
export const RecentRuns = () => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const [undoing, setUndoing] = useState<null | string>(null);
    const runs = (useRecipeRuns(true).data ?? []).filter((r) => r.summary?.cued).slice(0, SHOWN);
    if (!runs.length) return null;

    const undo = async (runId: string) => {
        setUndoing(runId);
        await undoRecipe(queryClient, serverId, runId);
        setUndoing(null);
    };

    return (
        <Stack data-testid="recent-runs" gap={4}>
            <Text fw={600} size="sm">
                {t('page.autoCues.recentRuns')}
            </Text>
            {runs.map((run) => (
                <Group gap="sm" key={run.run_id}>
                    <Text size="sm">{run.recipe_name}</Text>
                    <Text isMuted size="sm">
                        {[
                            dayjs(run.created_at * 1000).format('MMM D, HH:mm'),
                            t('page.autoCues.done', {
                                count: run.summary?.cued ?? 0,
                                cues: t('page.autoCues.nCues', { count: run.summary?.cues ?? 0 }),
                            }),
                        ].join(' · ')}
                    </Text>
                    {run.undone_at ? (
                        <Text isMuted size="sm">
                            {t('page.autoCues.runTaken')}
                        </Text>
                    ) : (
                        <Button
                            disabled={undoing !== null}
                            loading={undoing === run.run_id}
                            onClick={() => undo(run.run_id)}
                            size="compact-xs"
                            variant="default"
                        >
                            {t('page.djPrep.undo')}
                        </Button>
                    )}
                </Group>
            ))}
        </Stack>
    );
};
