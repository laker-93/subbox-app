import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import styles from '../components/artwork-review.module.css';

import i18n from '/@/i18n/i18n';
import { ArtworkSource, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { urlConfig } from '/@/renderer/config/url-config';
import { useGridFixSongs } from '/@/renderer/features/dj/corrections/hooks/use-grid-fix-songs';
import { errorMessage } from '/@/renderer/features/metadata-edit/components/artwork-editor';
import {
    ArtworkReviewTile,
    TileStatus,
} from '/@/renderer/features/metadata-edit/components/artwork-review-tile';
import {
    refreshAfterArtworkWrites,
    useSuggestions,
} from '/@/renderer/features/metadata-edit/hooks/use-suggestions';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId } from '/@/renderer/store';
import { ArtworkSuggestion, SuggestionConfidence } from '/@/shared/api/pymix/pymix-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// Subbox-only: the artwork review grid (subbox-app#380, design-metadata-editing.md §5.2).
// The contact sheet from the remus run as a screen: 25 tracks a page, each tile the chosen
// cover beside its tag text (artwork-review-tile.tsx). The user fixes the few wrong ones
// (another candidate, their own image, or Ignore) and applies the rest of the page at
// once. An apply is one pymix batch, so the toast's Undo reverts it as a unit.
//
// Apply takes only the page's high and medium matches (decided 2026-12-18): a low match is
// mostly wrong, so it is applied from its own tile, one at a time, even with Low shown.
//
// A page stays as it was fetched while the user works through it: applied, uploaded and
// ignored tiles stay on screen, marked. Next page then reads the list again from where the
// still-open tiles of this page end, since the applied and ignored ones have left it.

const PAGE_SIZE = 25;
const CONFIDENCES: SuggestionConfidence[] = ['high', 'medium', 'low', 'none'];
// Low and no-match suggestions are mostly wrong or empty: off until the user turns them on.
// A review of tracks the user picked (multi-select Find artwork) shows every confidence:
// they asked about those tracks, so a low or no-match result is the answer, not noise.
const DEFAULT_FILTER: SuggestionConfidence[] = ['high', 'medium'];
// What Apply takes from a page: the confidence of the candidate the tile shows.
const PAGE_APPLIES: SuggestionConfidence[] = ['high', 'medium'];
const UNDO_WINDOW_MS = 30_000;

/** Whether a tile has left the open list on the server (an upload marks it applied). */
const leftOpenList = (status?: TileStatus) =>
    status?.kind === 'applied' || status?.kind === 'ignored' || status?.kind === 'uploaded';

/** Navigation state that limits the grid to some tracks (multi-select Find artwork). */
export interface ArtworkReviewState {
    subboxIds?: string[];
}

const ArtworkReviewRoute = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const onlyIds = (location.state as ArtworkReviewState | null)?.subboxIds;
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    // pymix refuses writes from the read-only demo login: it sees the grid, not the actions.
    const readOnly = useIsDemoSession();

    // The route is keyed on the navigation (below), so a new selection starts afresh.
    const [filter, setFilter] = useState<SuggestionConfidence[]>(
        onlyIds?.length ? CONFIDENCES : DEFAULT_FILTER,
    );
    const [offset, setOffset] = useState(0);
    const [statuses, setStatuses] = useState<Record<number, TileStatus>>({});
    const [chosen, setChosen] = useState<Record<number, number>>({});
    const [applying, setApplying] = useState(false);

    const query = useMemo(
        () => ({
            confidence: filter.join(','),
            limit: PAGE_SIZE,
            offset,
            state: 'open' as const,
            ...(onlyIds?.length ? { subbox_id: onlyIds } : {}),
        }),
        [filter, offset, onlyIds],
    );
    const list = useSuggestions(query, filter.length > 0);
    const items = useMemo(() => list.data?.items ?? [], [list.data]);
    const songs = useGridFixSongs(items.map((item) => item.subbox_id));

    const setStatus = useCallback((ids: number[], status: TileStatus | undefined) => {
        setStatuses((current) => {
            const next = { ...current };
            for (const id of ids) {
                if (status) next[id] = status;
                else delete next[id];
            }
            return next;
        });
    }, []);

    const chosenOf = (item: ArtworkSuggestion) => chosen[item.id] ?? item.chosen;

    const refreshHealth = () =>
        queryClient.invalidateQueries({ queryKey: queryKeys.artwork.health(serverId) });

    // --- Per tile ---

    const choose = (item: ArtworkSuggestion, index: number) => {
        const previous = chosenOf(item);
        setChosen((current) => ({ ...current, [item.id]: index }));
        // Remembered on the server too, so the choice survives leaving the page. Apply
        // sends the index itself, so it doesn't wait on this.
        PymixController.patchSuggestion({
            baseUrl: urlConfig.pymix,
            chosen: index,
            suggestionId: item.id,
        }).catch((err) => {
            setChosen((current) => ({ ...current, [item.id]: previous }));
            toast.error({ message: errorMessage(err, t) });
        });
    };

    const ignore = async (item: ArtworkSuggestion) => {
        setStatus([item.id], { kind: 'ignored' });
        try {
            await PymixController.ignoreSuggestions({
                baseUrl: urlConfig.pymix,
                suggestionIds: [item.id],
            });
            void refreshHealth();
        } catch (err) {
            setStatus([item.id], undefined);
            toast.error({ message: errorMessage(err, t) });
        }
    };

    const unignore = async (item: ArtworkSuggestion) => {
        setStatus([item.id], undefined);
        try {
            await PymixController.reopenSuggestions({
                baseUrl: urlConfig.pymix,
                suggestionIds: [item.id],
            });
            void refreshHealth();
        } catch (err) {
            setStatus([item.id], { kind: 'ignored' });
            toast.error({ message: errorMessage(err, t) });
        }
    };

    // The user's own image, through the stage 1 write path; the tile is then done.
    const upload = async (item: ArtworkSuggestion, source: ArtworkSource) => {
        setStatus([item.id], { kind: 'busy' });
        try {
            const res = await PymixController.setTrackArtwork({
                baseUrl: urlConfig.pymix,
                source,
                subboxId: item.subbox_id,
            });
            if (res.result.outcome === 'failed') {
                setStatus([item.id], {
                    kind: 'failed',
                    reason: res.result.reason || t('page.artworkEdit.errorGeneric'),
                });
                return;
            }
            setStatus([item.id], { kind: 'uploaded' });
            refreshAfterArtworkWrites({
                queryClient,
                serverId,
                songs: songs.data,
                subboxIds: [item.subbox_id],
                version: res.result.sha256 || res.batch_id,
            });
            void refreshHealth();
        } catch (err) {
            setStatus([item.id], { kind: 'failed', reason: errorMessage(err, t) });
        }
    };

    // --- Per page ---

    const undecided = items.filter(
        (item) =>
            item.candidates.length > 0 &&
            (!statuses[item.id] || statuses[item.id].kind === 'failed'),
    );
    const confidenceOf = (item: ArtworkSuggestion): SuggestionConfidence =>
        item.candidates[chosenOf(item)]?.confidence ?? 'none';
    const toApply = undecided.filter((item) => PAGE_APPLIES.includes(confidenceOf(item)));
    // Low matches still to decide: Apply skips them; each tile has its own Apply.
    const skipped = undecided.length - toApply.length;

    const undoBatch = async (batchId: string, applied: ArtworkSuggestion[]) => {
        const id = `artwork-apply-${batchId}`;
        toast.update({
            autoClose: false,
            id,
            loading: true,
            message: t('page.artworkReview.undoing'),
            withCloseButton: false,
        });
        try {
            const res = await PymixController.revertEdits({
                baseUrl: urlConfig.pymix,
                body: { batch_id: batchId },
            });
            const reverted = new Set(
                res.results.filter((r) => r.outcome === 'reverted').map((r) => r.subbox_id),
            );
            const back = applied.filter((item) => reverted.has(item.subbox_id));
            setStatus(
                back.map((item) => item.id),
                undefined,
            );
            // pymix sets a reverted batch's suggestions back to open itself.
            void queryClient.invalidateQueries({
                queryKey: queryKeys.artwork.suggestions(serverId),
            });
            if (back.length) {
                refreshAfterArtworkWrites({
                    queryClient,
                    serverId,
                    songs: songs.data,
                    subboxIds: back.map((item) => item.subbox_id),
                    version: `undo-${batchId}`,
                });
            }
            void refreshHealth();
            toast.hide(id);
            const notReverted = res.results.length - reverted.size;
            if (notReverted > 0) {
                const reason = res.results.find((r) => r.outcome !== 'reverted')?.reason;
                toast.warn({
                    message:
                        t('page.artworkEdit.undoPartial', { count: notReverted }) +
                        (reason ? ` (${reason})` : ''),
                });
            } else {
                toast.success({ message: t('page.artworkEdit.undone') });
            }
        } catch (err) {
            toast.hide(id);
            toast.error({ message: errorMessage(err, t) });
        }
    };

    /** Apply these tiles' chosen covers as one batch (the page, or one tile). */
    const applyItems = async (batch: ArtworkSuggestion[], whole: boolean) => {
        if (!batch.length) return;
        if (whole) setApplying(true);
        setStatus(
            batch.map((item) => item.id),
            { kind: 'busy' },
        );
        try {
            const res = await PymixController.applySuggestions({
                baseUrl: urlConfig.pymix,
                items: batch.map((item) => ({
                    candidate_index: item.candidates[chosenOf(item)]?.index ?? chosenOf(item),
                    suggestion_id: item.id,
                })),
            });
            const bySuggestion = new Map(res.results.map((r) => [r.suggestion_id, r]));
            const applied: ArtworkSuggestion[] = [];
            const failed: ArtworkSuggestion[] = [];
            const next: Record<number, TileStatus> = {};
            for (const item of batch) {
                const r = bySuggestion.get(item.id);
                if (r && r.outcome !== 'failed') {
                    next[item.id] = { kind: 'applied' };
                    applied.push(item);
                } else {
                    next[item.id] = {
                        kind: 'failed',
                        reason: r?.reason || t('page.artworkEdit.errorGeneric'),
                    };
                    failed.push(item);
                }
            }
            setStatuses((current) => ({ ...current, ...next }));
            const written = res.results
                .filter((r) => r.outcome === 'written')
                .map((r) => r.subbox_id)
                .filter((id): id is string => Boolean(id));
            // pymix sends no batch when nothing could be applied.
            const batchId = res.batch_id;
            if (written.length && batchId) {
                refreshAfterArtworkWrites({
                    queryClient,
                    serverId,
                    songs: songs.data,
                    subboxIds: written,
                    version: batchId,
                });
            }
            void refreshHealth();
            showAppliedToast({
                applied: applied.length,
                failed: failed.length,
                onUndo:
                    written.length && batchId ? () => void undoBatch(batchId, applied) : undefined,
                toastId: `artwork-apply-${batchId ?? Date.now()}`,
            });
        } catch (err) {
            setStatus(
                batch.map((item) => item.id),
                undefined,
            );
            toast.error({ message: errorMessage(err, t) });
        } finally {
            if (whole) setApplying(false);
        }
    };

    // --- Paging ---

    const stillOpen = items.filter((item) => !leftOpenList(statuses[item.id])).length;
    const total = list.data?.total ?? 0;
    const hasNext = offset + stillOpen < total;
    const pageResolved = items.length > 0 && undecided.length === 0;

    const goTo = (nextOffset: number) => {
        setOffset(Math.max(0, nextOffset));
        // A page left behind is re-read when visited again.
        void queryClient.invalidateQueries({ queryKey: queryKeys.artwork.suggestions(serverId) });
    };

    const toggle = (confidence: SuggestionConfidence) => {
        setFilter((current) => {
            const next = current.includes(confidence)
                ? current.filter((c) => c !== confidence)
                : CONFIDENCES.filter((c) => c === confidence || current.includes(c));
            return next.length ? next : current;
        });
        setOffset(0);
    };

    const counts = list.data?.counts;
    // The counts cover every confidence, so an empty page can say what the filter hides.
    const hiddenByFilter = CONFIDENCES.filter((c) => !filter.includes(c)).reduce(
        (sum, c) => sum + (counts?.[c] ?? 0),
        0,
    );

    return (
        <AnimatedPage>
            <PageHeader>
                <Flex justify="space-between" w="100%">
                    <LibraryHeaderBar ignoreMaxWidth>
                        <LibraryHeaderBar.Title>
                            {t('page.artworkReview.title', { postProcess: 'titleCase' })}
                        </LibraryHeaderBar.Title>
                    </LibraryHeaderBar>
                    <Group style={{ flexShrink: 0 }} wrap="nowrap">
                        {/* Icon only: with its label, the header's buttons ran under the
                            Library/Sync toggle at the default window width. */}
                        <ActionIcon
                            aria-label={t('page.libraryHealth.title', { postProcess: 'titleCase' })}
                            icon="arrowLeftS"
                            onClick={() => navigate(AppRoute.LIBRARY_HEALTH)}
                            tooltip={{
                                label: t('page.libraryHealth.title', { postProcess: 'titleCase' }),
                            }}
                            variant="default"
                        />
                        {!readOnly && (
                            <Button
                                // Only low matches left: looks disabled but still takes the
                                // pointer, so its tooltip can say why (a disabled button
                                // gets no hover). Clicking it applies nothing.
                                data-disabled={!toApply.length && skipped > 0 ? true : undefined}
                                disabled={(!toApply.length && skipped === 0) || applying}
                                loading={applying}
                                onClick={() => void applyItems(toApply, true)}
                                tooltip={
                                    skipped > 0
                                        ? {
                                              label: toApply.length
                                                  ? t('page.artworkReview.applyPageSkips', {
                                                        count: skipped,
                                                    })
                                                  : t('page.artworkReview.applyPageOnlyLow'),
                                              w: 280,
                                          }
                                        : undefined
                                }
                                variant="filled"
                            >
                                {t('page.artworkReview.applyPage', { count: toApply.length })}
                            </Button>
                        )}
                    </Group>
                </Flex>
            </PageHeader>
            <ScrollArea>
                <Stack gap="md" p="md">
                    <Text isMuted size="sm">
                        {readOnly
                            ? t('page.artworkReview.explainerReadOnly')
                            : t('page.artworkReview.explainer')}
                    </Text>
                    {onlyIds?.length ? (
                        <Group gap="xs">
                            <Text size="sm">
                                {t('page.artworkReview.onlySelected', { count: onlyIds.length })}
                            </Text>
                            <Button
                                onClick={() =>
                                    navigate(AppRoute.LIBRARY_HEALTH_ARTWORK, { replace: true })
                                }
                                size="compact-sm"
                                variant="subtle"
                            >
                                {t('page.artworkReview.showAll')}
                            </Button>
                        </Group>
                    ) : null}
                    <Group gap="xs">
                        <Text size="sm">{t('page.artworkReview.filter')}</Text>
                        {CONFIDENCES.map((c) => (
                            <Button
                                key={c}
                                onClick={() => toggle(c)}
                                size="compact-sm"
                                variant={filter.includes(c) ? 'filled' : 'default'}
                            >
                                {t(`page.artworkReview.confidence.${c}`)}
                                {counts?.[c] !== undefined ? ` (${counts[c]})` : ''}
                            </Button>
                        ))}
                    </Group>
                    {list.isPending && <Spinner container />}
                    {list.isError && <Text isMuted>{t('page.artworkReview.unavailable')}</Text>}
                    {list.isSuccess && items.length === 0 && (
                        <Stack align="center" gap="xs" py="xl">
                            <Text isMuted>
                                {hiddenByFilter > 0
                                    ? t('page.artworkReview.nothingFiltered', {
                                          count: hiddenByFilter,
                                      })
                                    : t('page.artworkReview.nothing')}
                            </Text>
                            <Button
                                onClick={() => navigate(AppRoute.LIBRARY_HEALTH)}
                                variant="default"
                            >
                                {t('page.libraryHealth.title', { postProcess: 'titleCase' })}
                            </Button>
                        </Stack>
                    )}
                    {items.length > 0 && (
                        <div className={styles.grid}>
                            {items.map((item) => (
                                <ArtworkReviewTile
                                    chosen={chosenOf(item)}
                                    key={item.id}
                                    onApply={() => void applyItems([item], false)}
                                    onChoose={(index) => choose(item, index)}
                                    onError={(message) => toast.error({ message })}
                                    onIgnore={() => void ignore(item)}
                                    onUnignore={() => void unignore(item)}
                                    onUpload={(source) => void upload(item, source)}
                                    readOnly={readOnly}
                                    status={statuses[item.id]}
                                    suggestion={item}
                                />
                            ))}
                        </div>
                    )}
                    {items.length > 0 && (
                        <Group justify="space-between">
                            <Text isMuted size="sm">
                                {t('page.artworkReview.showing', {
                                    from: offset + 1,
                                    to: offset + items.length,
                                    total,
                                })}
                            </Text>
                            <Group gap="xs">
                                <Button
                                    disabled={offset === 0}
                                    leftSection={<Icon icon="arrowLeftS" />}
                                    onClick={() => goTo(offset - PAGE_SIZE)}
                                    variant="default"
                                >
                                    {t('page.artworkReview.previousPage')}
                                </Button>
                                <Button
                                    disabled={!hasNext}
                                    onClick={() => goTo(offset + stillOpen)}
                                    rightSection={<Icon icon="arrowRightS" />}
                                    variant={pageResolved ? 'filled' : 'default'}
                                >
                                    {t('page.artworkReview.nextPage')}
                                </Button>
                            </Group>
                        </Group>
                    )}
                </Stack>
            </ScrollArea>
        </AnimatedPage>
    );
};

const showAppliedToast = (args: {
    applied: number;
    failed: number;
    onUndo?: () => void;
    toastId: string;
}) => {
    const { applied, failed, onUndo, toastId } = args;
    const t = i18n.t.bind(i18n);
    const message = failed
        ? t('page.artworkReview.appliedWithFailures', { count: applied, failed })
        : t('page.artworkReview.applied', { count: applied });
    (failed ? toast.warn : toast.success)({
        autoClose: onUndo ? UNDO_WINDOW_MS : undefined,
        id: toastId,
        message: onUndo ? (
            <Group gap="sm" justify="space-between" wrap="nowrap">
                <span>{message}</span>
                <Button
                    onClick={onUndo}
                    size="compact-sm"
                    style={{ flexShrink: 0 }}
                    variant="subtle"
                >
                    {t('page.artworkEdit.undo')}
                </Button>
            </Group>
        ) : (
            message
        ),
    });
};

const ArtworkReviewRouteWithBoundary = () => {
    // Keyed on the navigation: the targeted review and the library-wide one ("Show all")
    // each start with their own filter and page.
    const location = useLocation();
    return (
        <PageErrorBoundary>
            <ArtworkReviewRoute key={location.key} />
        </PageErrorBoundary>
    );
};

export default ArtworkReviewRouteWithBoundary;
