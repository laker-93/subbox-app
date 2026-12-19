import { useTranslation } from 'react-i18next';

import styles from './artwork-review.module.css';

import { useCandidateImageUrl } from '/@/renderer/features/metadata-edit/hooks/use-suggestions';
import { ArtworkCandidate, SuggestionConfidence } from '/@/shared/api/pymix/pymix-types';
import { Badge } from '/@/shared/components/badge/badge';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: the pieces a candidate cover is shown with, in the review grid and in Get
// Info's Find artwork (subbox-app#380). They follow the remus run's contact sheets
// (design-metadata-editing.md §2): the cover, the tag text next to it, the candidate's
// own text and source, and how sure the scorer was. Seeing all of them together is what
// caught the wrong "high" picks.

const CONFIDENCE_COLOR: Record<SuggestionConfidence, string> = {
    high: 'green',
    low: 'orange',
    medium: 'yellow',
    none: 'gray',
};

export const ConfidenceBadge = ({ confidence }: { confidence: SuggestionConfidence }) => {
    const { t } = useTranslation();
    return (
        // The shared Badge paints every filled badge in the primary colour, so the
        // confidence colour is set here, or high and low look the same.
        <Badge
            size="sm"
            style={{
                background: `var(--mantine-color-${CONFIDENCE_COLOR[confidence]}-filled)`,
                color: 'var(--mantine-color-white)',
            }}
            variant="filled"
        >
            {t(`page.artworkReview.confidence.${confidence}`)}
        </Badge>
    );
};

export const useSourceLabel = () => {
    const { t } = useTranslation();
    return (source: string) => {
        const key = `page.artworkReview.source.${source}`;
        const label = t(key);
        return label === key ? source : label;
    };
};

/** "Deezer: Artist – Title" and "[Album]", as the contact sheets printed them. */
export const CandidateText = ({
    candidate,
    lineClamp = 1,
}: {
    candidate: ArtworkCandidate;
    lineClamp?: number;
}) => {
    const sourceLabel = useSourceLabel();
    const name = [candidate.artist, candidate.title].filter(Boolean).join(' – ');
    return (
        <>
            <Text
                c="var(--theme-colors-primary)"
                lineClamp={lineClamp}
                size="xs"
                title={`${sourceLabel(candidate.source)}: ${name}`}
            >
                {sourceLabel(candidate.source)}: {name}
            </Text>
            {candidate.album && (
                <Text
                    c="var(--theme-colors-primary)"
                    lineClamp={1}
                    size="xs"
                    title={candidate.album}
                >
                    [{candidate.album}]
                </Text>
            )}
        </>
    );
};

const pct = (n: null | number | undefined) =>
    n === null || n === undefined ? null : `${Math.round(n * 100)}%`;

/** Why the candidate scored as it did, from the scorer's parts. */
export const CandidateWhy = ({ candidate }: { candidate: ArtworkCandidate }) => {
    const { t } = useTranslation();
    const parts = candidate.parts;
    if (!parts) return null;
    const bits: string[] = [];
    if (parts.artist) {
        bits.push(
            parts.filename_artist
                ? t('page.artworkReview.why.artistFromFilename')
                : t('page.artworkReview.why.artist'),
        );
    } else {
        bits.push(t('page.artworkReview.why.noArtist'));
    }
    const title = pct(parts.title);
    if (title) bits.push(t('page.artworkReview.why.title', { value: title }));
    const album = pct(parts.album);
    if (album) bits.push(t('page.artworkReview.why.album', { value: album }));
    if (parts.mix_differs) bits.push(t('page.artworkReview.why.mixDiffers'));
    else if (parts.remix_ok) bits.push(t('page.artworkReview.why.remix'));
    if (candidate.width && candidate.height) bits.push(`${candidate.width}×${candidate.height}`);
    return (
        <Text isMuted lineClamp={2} size="xs" title={bits.join(' · ')}>
            {bits.join(' · ')}
        </Text>
    );
};

/** A candidate's cover, loaded through pymix's proxy. */
export const CandidateCover = ({
    index,
    size = 'thumb',
    suggestionId,
}: {
    index: null | number | undefined;
    size?: 'full' | 'thumb';
    suggestionId: number;
}) => {
    const { t } = useTranslation();
    const image = useCandidateImageUrl(suggestionId, index, size);
    if (index === null || index === undefined) {
        return (
            <div className={styles['cover-empty']}>
                <Icon icon="emptySongImage" size="xl" />
                <Text isMuted size="xs">
                    {t('page.artworkReview.noCandidates')}
                </Text>
            </div>
        );
    }
    if (image.url) return <img alt="" src={image.url} />;
    if (image.isLoading) return <Spinner />;
    return (
        <div className={styles['cover-empty']}>
            <Icon icon="image" size="xl" />
            <Text isMuted size="xs">
                {t('page.artworkReview.imageFailed')}
            </Text>
        </div>
    );
};
