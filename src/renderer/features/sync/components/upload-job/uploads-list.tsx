import { useMemo } from 'react';

import {
    SOURCE_LABELS,
    StageIcon,
} from '/@/renderer/features/sync/components/upload-job/upload-job-page';
import { openUploadJob, useUploadJobs } from '/@/renderer/features/sync/store/upload-jobs-store';
import { gridSummary, hasUploadProblems } from '/@/renderer/features/sync/utils/upload-outcome';
import { type UploadJob } from '/@/shared/api/pymix/pymix-types';
import { Group } from '/@/shared/components/group/group';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only (subbox-workspace#119 UI item 4): the user's running and recent uploads, at the
// top of Sync → Upload, each opening its own page. From pymix, so it is the same after a
// restart and on another device.

const SHOWN = 6;

/** Which stage a running upload is on, in a few words. */
export const describeRunning = (job: UploadJob): string => {
    const { beats, grids, library, upload } = job.stages;
    if (upload.state === 'running') {
        return upload.total ? `Uploading ${upload.done} of ${upload.total}` : 'Uploading';
    }
    if (library.state === 'running' || library.state === 'waiting') {
        return library.total ? `Adding ${library.done} of ${library.total}` : 'Adding to library';
    }
    if (beats.state === 'running') return `Finding beats ${beats.done} of ${beats.total}`;
    if (grids.total) return `Checking grids ${grids.done} of ${grids.total}`;
    return 'Checking grids';
};

const describeDone = (job: UploadJob): string => {
    const { grids, library, upload } = job.stages;
    if (upload.state === 'failed' && !library.done) return upload.error || 'Upload failed';
    if (library.state === 'failed' && !library.done) return library.error || 'Import failed';
    const parts = [`${library.done} in library`];
    if (grids.state === 'done') {
        parts.push(gridSummary(grids));
    }
    return parts.join(' · ');
};

const when = (createdAt: number) => {
    const d = new Date(createdAt * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString(
        undefined,
        today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' },
    );
};

export const UploadsList = () => {
    const { data } = useUploadJobs();
    const jobs = useMemo(() => (data ?? []).slice(0, SHOWN), [data]);
    if (!jobs.length) return null;

    return (
        <Stack data-testid="uploads-list" gap="xs">
            <Text fw={600} size="sm">
                Imports
            </Text>
            <Paper withBorder>
                <Stack gap={0}>
                    {jobs.map((job, i) => {
                        const running = job.state === 'running';
                        const state = running
                            ? 'running'
                            : hasUploadProblems(job)
                              ? 'failed'
                              : 'done';
                        return (
                            <button
                                data-testid="uploads-list-row"
                                data-upload-id={job.upload_id}
                                key={job.upload_id}
                                onClick={() => openUploadJob(job.upload_id)}
                                style={{
                                    background: 'none',
                                    border: 'none',
                                    borderTop: i ? '1px solid var(--theme-colors-border)' : 'none',
                                    color: 'inherit',
                                    cursor: 'pointer',
                                    padding: '8px 12px',
                                    textAlign: 'left',
                                }}
                                type="button"
                            >
                                <Group gap="sm" justify="space-between" wrap="nowrap">
                                    <Group gap="xs" style={{ minWidth: 0 }} wrap="nowrap">
                                        <StageIcon state={state} />
                                        <Text size="sm" truncate>
                                            {SOURCE_LABELS[job.source]}
                                            {job.label ? ` · ${job.label}` : ''}
                                        </Text>
                                    </Group>
                                    <Group gap="sm" style={{ flexShrink: 0 }} wrap="nowrap">
                                        <Text
                                            c={state === 'failed' ? 'yellow' : 'dimmed'}
                                            size="xs"
                                        >
                                            {running ? describeRunning(job) : describeDone(job)}
                                        </Text>
                                        <Text c="dimmed" size="xs">
                                            {job.tracks ? `${job.tracks} tracks · ` : ''}
                                            {when(job.created_at)}
                                        </Text>
                                    </Group>
                                </Group>
                            </button>
                        );
                    })}
                </Stack>
            </Paper>
        </Stack>
    );
};
