import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './artwork-review.module.css';

import { ArtworkSource } from '/@/renderer/api/pymix/pymix-controller';
import {
    CandidateCover,
    CandidateText,
    CandidateWhy,
    ConfidenceBadge,
} from '/@/renderer/features/metadata-edit/components/suggestion-parts';
import {
    ACCEPTED_IMAGE_TYPES,
    sourceFromFile,
} from '/@/renderer/features/metadata-edit/utils/artwork-source';
import { ArtworkSuggestion } from '/@/shared/api/pymix/pymix-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: one track in the artwork review grid (subbox-app#380). Laid out as a
// contact-sheet cell from the remus run (scripts/prod/artwork-remus-1217/sheet.py): the
// chosen cover, the tag artist and title, the original filename, then the candidate's
// source, artist, title and album, and the confidence. Arrows pick another candidate;
// Apply writes this tile's cover alone (the only way a low match is applied: the page's
// Apply skips them); Upload puts the user's own image on the track at once; Ignore is for
// good.

/** What has happened to a tile on this screen. Absent: still to decide. */
export type TileStatus =
    | { kind: 'applied' }
    | { kind: 'busy' }
    | { kind: 'failed'; reason: string }
    | { kind: 'ignored' }
    | { kind: 'uploaded' };

interface ArtworkReviewTileProps {
    chosen: number;
    onApply: () => void;
    onChoose: (index: number) => void;
    onError: (message: string) => void;
    onIgnore: () => void;
    onUnignore: () => void;
    onUpload: (source: ArtworkSource) => void;
    readOnly: boolean;
    status?: TileStatus;
    suggestion: ArtworkSuggestion;
}

export const ArtworkReviewTile = ({
    chosen,
    onApply,
    onChoose,
    onError,
    onIgnore,
    onUnignore,
    onUpload,
    readOnly,
    status,
    suggestion,
}: ArtworkReviewTileProps) => {
    const { t } = useTranslation();
    const fileInput = useRef<HTMLInputElement>(null);
    const { candidates, track } = suggestion;
    const candidate = candidates[chosen];
    const count = candidates.length;
    const decided = status && status.kind !== 'failed';
    const busy = status?.kind === 'busy';
    const canPick = count > 1 && !decided && !readOnly;
    const confidence = candidate?.confidence ?? 'none';

    return (
        <div className={styles.tile} data-status={status?.kind} data-suggestion-id={suggestion.id}>
            <div className={styles['tile-cover']}>
                <CandidateCover
                    index={candidate ? candidate.index : null}
                    suggestionId={suggestion.id}
                />
                <div className={styles['tile-badge']}>
                    <ConfidenceBadge confidence={confidence} />
                </div>
                {canPick && (
                    <>
                        <ActionIcon
                            aria-label={t('page.artworkReview.previous')}
                            className={styles['tile-arrow']}
                            data-side="left"
                            disabled={chosen === 0}
                            icon="arrowLeftS"
                            onClick={() => onChoose(chosen - 1)}
                            size="sm"
                            variant="filled"
                        />
                        <ActionIcon
                            aria-label={t('page.artworkReview.next')}
                            className={styles['tile-arrow']}
                            data-side="right"
                            disabled={chosen >= count - 1}
                            icon="arrowRightS"
                            onClick={() => onChoose(chosen + 1)}
                            size="sm"
                            variant="filled"
                        />
                    </>
                )}
                {count > 1 && (
                    <span className={styles['tile-index']}>
                        {chosen + 1}/{count}
                    </span>
                )}
                {busy && (
                    <div className={styles['tile-overlay']}>
                        <Spinner />
                    </div>
                )}
                {decided && !busy && (
                    <div className={styles['tile-overlay']}>
                        <Icon icon={status.kind === 'ignored' ? 'x' : 'check'} size="xl" />
                        <span>{t(`page.artworkReview.status.${status.kind}`)}</span>
                    </div>
                )}
            </div>
            <Text fw={500} lineClamp={1} size="xs" title={track.artist ?? undefined}>
                {track.artist || t('page.artworkReview.noTag')}
            </Text>
            <Text lineClamp={1} size="xs" title={track.title ?? undefined}>
                {track.title || t('page.artworkReview.noTag')}
            </Text>
            {track.filename && (
                <Text isMuted lineClamp={1} size="xs" title={track.filename}>
                    {track.filename}
                </Text>
            )}
            {candidate ? (
                <>
                    <CandidateText candidate={candidate} />
                    <CandidateWhy candidate={candidate} />
                </>
            ) : (
                <Text isMuted size="xs">
                    {t('page.artworkReview.noCandidatesHint')}
                </Text>
            )}
            {status?.kind === 'failed' && (
                <Text c="var(--theme-colors-state-error)" lineClamp={2} size="xs">
                    {status.reason}
                </Text>
            )}
            {!readOnly && (
                <Group className={styles['tile-actions']} gap={4} wrap="nowrap">
                    <input
                        accept={ACCEPTED_IMAGE_TYPES.join(',')}
                        className={styles['hidden-input']}
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (!file) return;
                            const result = sourceFromFile(file, file.name);
                            if ('error' in result) onError(result.error);
                            else onUpload(result.source);
                        }}
                        ref={fileInput}
                        type="file"
                    />
                    {status?.kind === 'ignored' ? (
                        <Button
                            leftSection={<Icon icon="undo" />}
                            onClick={onUnignore}
                            size="compact-xs"
                            variant="subtle"
                        >
                            {t('page.artworkReview.unignore')}
                        </Button>
                    ) : (
                        <>
                            {candidate && (
                                <Button
                                    disabled={decided}
                                    leftSection={<Icon icon="check" />}
                                    onClick={onApply}
                                    size="compact-xs"
                                    variant="subtle"
                                >
                                    {t('page.artworkReview.applyOne')}
                                </Button>
                            )}
                            <Button
                                disabled={decided}
                                leftSection={<Icon icon="upload" />}
                                onClick={() => fileInput.current?.click()}
                                size="compact-xs"
                                variant="subtle"
                            >
                                {t('page.artworkReview.upload')}
                            </Button>
                            <Button
                                disabled={decided}
                                leftSection={<Icon icon="x" />}
                                onClick={onIgnore}
                                size="compact-xs"
                                variant="subtle"
                            >
                                {t('page.artworkReview.ignore')}
                            </Button>
                        </>
                    )}
                </Group>
            )}
        </div>
    );
};
