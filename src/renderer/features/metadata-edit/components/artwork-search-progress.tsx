import { useTranslation } from 'react-i18next';

import styles from './artwork-review.module.css';

import { artworkSearchSummaryOf } from '/@/renderer/api/pymix/pymix-controller';
import { ImportProgress } from '/@/renderer/features/sync/components/shared/job-envelope';
import { JobOutcome } from '/@/renderer/features/sync/components/shared/job-outcome';
import { ArtworkSearchJob } from '/@/shared/api/pymix/pymix-types';
import { Group } from '/@/shared/components/group/group';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: an artwork search job's progress and, once done, what it found
// (subbox-app#380). The job is the shared job envelope (job-envelope.ts), so a finished
// job's warnings render through JobOutcome as every other job's do; the search's own
// counts (`summary`) are this component's.

const percentOf = (job: ArtworkSearchJob): null | number => {
    if (job.phase_n_total) return ((job.phase_n_processed ?? 0) / job.phase_n_total) * 100;
    if (typeof job.percentage_complete === 'number') return job.percentage_complete;
    if (job.n_tracks_to_process) {
        return ((job.n_tracks_processed ?? 0) / job.n_tracks_to_process) * 100;
    }
    return null;
};

export const ArtworkSearchProgress = ({ job }: { job: ArtworkSearchJob | null | undefined }) => {
    const { t } = useTranslation();
    if (!job) {
        return (
            <Group gap="xs">
                <Spinner />
                <Text isMuted size="sm">
                    {t('page.libraryHealth.searchStarting')}
                </Text>
            </Group>
        );
    }

    if (job.in_progress) {
        const percent = percentOf(job);
        const phaseKey = `page.libraryHealth.phase.${job.phase ?? ''}`;
        const phaseLabel = job.phase && t(phaseKey) !== phaseKey ? t(phaseKey) : null;
        const done = job.phase_n_total
            ? t('page.libraryHealth.searchCount', {
                  done: job.phase_n_processed ?? 0,
                  total: job.phase_n_total,
              })
            : job.n_tracks_to_process
              ? t('page.libraryHealth.searchCount', {
                    done: job.n_tracks_processed ?? 0,
                    total: job.n_tracks_to_process,
                })
              : null;
        return (
            <Stack gap={4}>
                <Group gap="xs">
                    <Spinner />
                    <Text size="sm">{phaseLabel || t('page.libraryHealth.searching')}</Text>
                    {done && (
                        <Text isMuted size="sm">
                            {done}
                        </Text>
                    )}
                </Group>
                {percent !== null && (
                    <div className={styles.progress}>
                        <div
                            className={styles['progress-bar']}
                            style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
                        />
                    </div>
                )}
            </Stack>
        );
    }

    if (job.result === false) {
        return (
            <Text c="var(--theme-colors-state-error)" size="sm">
                {job.reason
                    ? t('page.libraryHealth.searchFailedReason', { reason: job.reason })
                    : t('page.libraryHealth.searchFailed')}
            </Text>
        );
    }

    const summary = artworkSearchSummaryOf(job);
    // Why "Searched 0" can follow a click on Find artwork: the scan only searches tracks
    // with no art, and library-wide, a track already in review or ignored is not searched
    // again (a search of named tracks searches them all and reopens ignored ones, pymix#383).
    // Say so, rather than leave the user guessing.
    const hadArt = summary ? Math.max(0, (summary.scanned ?? 0) - (summary.without_art ?? 0)) : 0;
    const notSearched = summary
        ? Math.max(0, (summary.without_art ?? 0) - (summary.searched ?? 0) - (summary.failed ?? 0))
        : 0;
    return (
        <Stack gap={2}>
            {summary && (
                <Text size="sm">
                    {t('page.libraryHealth.searchDone', {
                        high: summary.high ?? 0,
                        low: summary.low ?? 0,
                        medium: summary.medium ?? 0,
                        none: summary.none ?? 0,
                        searched: summary.searched ?? 0,
                    })}
                </Text>
            )}
            {summary && hadArt > 0 && (
                <Text isMuted size="sm">
                    {t('page.libraryHealth.searchHadArt', { count: hadArt })}
                </Text>
            )}
            {summary && notSearched > 0 && (
                <Text isMuted size="sm">
                    {t('page.libraryHealth.searchSkipped', { count: notSearched })}
                </Text>
            )}
            {summary && (summary.auto_applied ?? 0) > 0 && (
                <Text size="sm">
                    {t('page.libraryHealth.searchAutoApplied', { count: summary.auto_applied })}
                </Text>
            )}
            {summary && (summary.failed ?? 0) > 0 && (
                <Text c="var(--theme-colors-state-error)" size="sm">
                    {t('page.libraryHealth.searchFailedTracks', { count: summary.failed })}
                </Text>
            )}
            {!summary && <Text size="sm">{t('page.libraryHealth.searchDoneNoCounts')}</Text>}
            <JobOutcome align="start" progress={job as unknown as ImportProgress} />
        </Stack>
    );
};
