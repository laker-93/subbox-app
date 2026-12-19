import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './artwork-review.module.css';

import { PymixArtworkError, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { urlConfig } from '/@/renderer/config/url-config';
import { errorMessage } from '/@/renderer/features/metadata-edit/components/artwork-editor';
import {
    CandidateCover,
    CandidateText,
    CandidateWhy,
    ConfidenceBadge,
} from '/@/renderer/features/metadata-edit/components/suggestion-parts';
import { ArtworkSuggestion } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: Get Info's Find artwork (subbox-app#380, design-metadata-editing.md §5.1).
// Searches this one track now (POST /track/{id}/artwork/search, synchronous) and shows up
// to 5 candidates inline, each with its source, text, confidence and why it scored so.
// "Use this" applies it as an edit the editor's History can revert. The search works
// even when the track already has a cover; applying replaces it.

interface FindArtworkPanelProps {
    busy: boolean;
    onUse: (args: { candidateIndex: number; suggestionId: number }) => Promise<null | string>;
    subboxId: string;
}

export const FindArtworkPanel = ({ busy, onUse, subboxId }: FindArtworkPanelProps) => {
    const { t } = useTranslation();
    const [error, setError] = useState<null | string>(null);
    const [using, setUsing] = useState<null | number>(null);

    const search = useMutation({
        mutationFn: () =>
            PymixController.searchTrackArtwork({ baseUrl: urlConfig.pymix, subboxId }),
        onError: (err) =>
            setError(
                err instanceof PymixArtworkError && err.status === 502
                    ? t('page.artworkReview.providersUnreachable')
                    : errorMessage(err, t),
            ),
    });

    // Search as soon as the panel opens (once per track, StrictMode's double effect aside).
    const { mutate } = search;
    const searched = useRef<null | string>(null);
    useEffect(() => {
        if (searched.current === subboxId) return;
        searched.current = subboxId;
        mutate();
    }, [mutate, subboxId]);

    const suggestion: ArtworkSuggestion | undefined = search.data;

    if (search.isPending) {
        return (
            <Group gap="xs">
                <Spinner />
                <Text isMuted size="sm">
                    {t('page.artworkReview.searchingOne')}
                </Text>
            </Group>
        );
    }

    if (!suggestion) {
        return (
            <Stack gap="xs">
                {error && (
                    <Text c="var(--theme-colors-state-error)" size="sm">
                        {error}
                    </Text>
                )}
                <Group>
                    <Button onClick={() => search.mutate()} size="compact-sm" variant="default">
                        {t('page.artworkReview.searchAgain')}
                    </Button>
                </Group>
            </Stack>
        );
    }

    if (!suggestion.candidates.length) {
        return (
            <Text isMuted size="sm">
                {t('page.artworkReview.noCandidatesOne')}
            </Text>
        );
    }

    return (
        <Stack gap="xs">
            <div className={styles.candidates}>
                {suggestion.candidates.map((candidate) => (
                    <div className={styles.candidate} key={candidate.index}>
                        <div className={styles['candidate-cover']}>
                            <CandidateCover index={candidate.index} suggestionId={suggestion.id} />
                        </div>
                        <Group gap={4} justify="space-between" wrap="nowrap">
                            <ConfidenceBadge confidence={candidate.confidence} />
                            <Button
                                disabled={busy}
                                loading={using === candidate.index}
                                onClick={async () => {
                                    setError(null);
                                    setUsing(candidate.index);
                                    const failure = await onUse({
                                        candidateIndex: candidate.index,
                                        suggestionId: suggestion.id,
                                    });
                                    setUsing(null);
                                    if (failure) setError(failure);
                                }}
                                size="compact-xs"
                                variant="filled"
                            >
                                {t('page.artworkReview.use')}
                            </Button>
                        </Group>
                        <CandidateText candidate={candidate} lineClamp={2} />
                        <CandidateWhy candidate={candidate} />
                    </div>
                ))}
            </div>
            {error && (
                <Text c="var(--theme-colors-state-error)" size="sm">
                    {error}
                </Text>
            )}
        </Stack>
    );
};
