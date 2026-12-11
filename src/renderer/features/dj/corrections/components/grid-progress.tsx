import type { ReactElement } from 'react';

import { useTranslation } from 'react-i18next';

import { Bar } from '/@/renderer/features/sync/components/upload-job/upload-job-page';
import {
    openUploadJob,
    useRunningUploadJobs,
} from '/@/renderer/features/sync/store/upload-jobs-store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: on Grid fixes, how far the running uploads' grid checks are (subbox-workspace
// #119). From the uploads' own counts in pymix (routers/uploads.py), so the same after a
// restart: the beats found on this computer, then the grids checked, each as "X of N" summed
// over the running uploads, and a way to the upload's own page. Nothing when none is running.

const Line = ({ children, done, total }: { children: string; done: number; total: number }) => (
    <Stack gap={4} w="100%">
        <Group gap="xs" wrap="nowrap">
            <Spinner size={12} />
            <Text size="sm">{children}</Text>
        </Group>
        {total > 0 && <Bar done={done} total={total} />}
    </Stack>
);

export const GridProgress = () => {
    const { t } = useTranslation();
    const running = useRunningUploadJobs();
    if (!running.length) return null;

    const sum = (pick: (j: (typeof running)[number]) => number) =>
        running.reduce((n, j) => n + pick(j), 0);
    const beats = running.filter((j) => j.stages.beats.state === 'running');
    const lines: ReactElement[] = [];
    if (beats.length) {
        const done = beats.reduce((n, j) => n + j.stages.beats.done, 0);
        const total = beats.reduce((n, j) => n + j.stages.beats.total, 0);
        lines.push(
            <Line done={done} key="beats" total={total}>
                {t('page.gridFixes.progressBeats', { done, total })}
            </Line>,
        );
    }
    const gridsTotal = sum((j) => j.stages.grids.total || j.tracks);
    const gridsDone = sum((j) => j.stages.grids.done);
    lines.push(
        <Line done={gridsDone} key="grids" total={gridsTotal}>
            {gridsTotal
                ? t('page.gridFixes.progressChecking', { done: gridsDone, total: gridsTotal })
                : t('page.gridFixes.progressStarting')}
        </Line>,
    );
    return (
        <Stack data-testid="grid-progress" gap="xs" w="100%">
            {lines}
            <Group>
                <Button
                    onClick={() => openUploadJob(running[0].upload_id)}
                    size="xs"
                    variant="subtle"
                >
                    {running.length > 1 ? `Open imports (${running.length})` : 'Open import'}
                </Button>
            </Group>
        </Stack>
    );
};
