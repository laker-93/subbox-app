import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { errorMessage } from '/@/renderer/features/metadata-edit/components/artwork-editor';
import { ArtworkSearchProgress } from '/@/renderer/features/metadata-edit/components/artwork-search-progress';
import {
    useArtworkSearchJob,
    useStartArtworkSearch,
} from '/@/renderer/features/metadata-edit/hooks/use-suggestions';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { closeAllModals } from '/@/shared/components/modal/modal';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { Song } from '/@/shared/types/domain-types';

// Subbox-only: the track table's multi-select "Find artwork" (subbox-app#380,
// design-metadata-editing.md §5.2). Runs the library's search job over just the selected
// tracks (POST /artwork/search with their subbox_ids), shows its progress, then sends the
// user to the review grid, filtered to those tracks and showing every confidence. pymix
// searches each named track again, reopening one the user had ignored, as Get Info's Find
// artwork does. Only one search runs per user: if one already is, this follows that one
// and says the selection wasn't searched.

/** GET /suggestions filters on at most this many subbox_ids, so the review can show them. */
const MAX_SELECTION = 200;

export const FindArtworkModal = ({
    onReview,
    songs,
}: {
    onReview: (subboxIds: string[]) => void;
    songs: Song[];
}) => {
    const { t } = useTranslation();
    const start = useStartArtworkSearch();
    const search = useArtworkSearchJob();
    const [alreadyRunning, setAlreadyRunning] = useState(false);

    const subboxIds = useMemo(
        () => songs.map((song) => subboxIdOf(song)).filter((id): id is string => Boolean(id)),
        [songs],
    );
    const untagged = songs.length - subboxIds.length;
    const tooMany = subboxIds.length > MAX_SELECTION;

    // Start as soon as the modal opens (once: StrictMode runs effects twice in dev).
    const started = useRef(false);
    const { mutate } = start;
    useEffect(() => {
        if (started.current || !subboxIds.length || tooMany) return;
        started.current = true;
        mutate(subboxIds, { onSuccess: (res) => setAlreadyRunning(res.alreadyRunning) });
    }, [mutate, subboxIds, tooMany]);

    const done = search.jobId !== null && !search.running && start.isSuccess;

    return (
        <Stack gap="md">
            <Text size="sm">{t('page.artworkReview.findIntro', { count: subboxIds.length })}</Text>
            {untagged > 0 && (
                <Text isMuted size="sm">
                    {t('page.artworkEdit.albumUntagged', { count: untagged })}
                </Text>
            )}
            {tooMany && (
                <Text c="var(--theme-colors-state-error)" size="sm">
                    {t('page.artworkReview.findTooMany', { max: MAX_SELECTION })}
                </Text>
            )}
            {alreadyRunning && (
                <Text c="var(--theme-colors-state-warning)" size="sm">
                    {t('page.artworkReview.findAlreadyRunning')}
                </Text>
            )}
            {start.isError && (
                <Text c="var(--theme-colors-state-error)" size="sm">
                    {errorMessage(start.error, t)}
                </Text>
            )}
            {start.isSuccess && <ArtworkSearchProgress job={search.job.data} />}
            <Group justify="flex-end">
                <Button onClick={() => closeAllModals()} variant="default">
                    {t('common.close', { postProcess: 'titleCase' })}
                </Button>
                <Button disabled={!done} onClick={() => onReview(subboxIds)} variant="filled">
                    {t('page.libraryHealth.review')}
                </Button>
            </Group>
        </Stack>
    );
};
