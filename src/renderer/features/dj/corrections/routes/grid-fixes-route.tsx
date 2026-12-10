import dayjs from 'dayjs';
import { ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RiRulerLine } from 'react-icons/ri';
import { useNavigate } from 'react-router';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { GridProgress } from '/@/renderer/features/dj/corrections/components/grid-progress';
import {
    useGridCorrections,
    useGridCorrectionsAction,
} from '/@/renderer/features/dj/corrections/hooks/use-grid-corrections';
import { describeCorrection } from '/@/renderer/features/dj/corrections/utils/describe-correction';
import { PrepListEntry, prepPath } from '/@/renderer/features/dj/prep/prep-list';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { GridCorrection, GridCorrections } from '/@/shared/api/pymix/pymix-types';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { closeAllModals, ConfirmModal, openModal } from '/@/shared/components/modal/modal';
import { Paper } from '/@/shared/components/paper/paper';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// Subbox-only: Grid fixes (subbox-workspace#119, design-dj-ui §5.4/§5.6). Every grid the
// analysis changed or added, in words and numbers, with Keep or Revert, one at a time or
// all at once. It's the queue: Review opens the track in the prep view, which shows the old
// and new grid with clicks on either, and walks the list shown here. Bar-1 moves are the
// one kind the user is asked to check: every loss against Rekordbox in testing was a
// bar-1 call.

type Filter = 'added' | 'all' | 'check' | 'fixed';

const FILTERS: Record<Filter, (i: GridCorrection) => boolean> = {
    added: (i) => i.kind === 'added',
    all: () => true,
    check: (i) => i.needs_check,
    fixed: (i) => i.kind === 'corrected',
};

const Summary = ({ data }: { data: GridCorrections }) => {
    const { t } = useTranslation();
    const s = data.summary;
    const lines = [
        s.checked > 0 && t('page.gridFixes.summaryChecked', s),
        s.left > 0 && t('page.gridFixes.summaryLeft', { count: s.left }),
        s.added > 0 && t('page.gridFixes.summaryAdded', s),
    ].filter(Boolean) as string[];
    return (
        <Stack gap={2}>
            {lines.map((line) => (
                <Text fw={500} key={line}>
                    {line}
                </Text>
            ))}
        </Stack>
    );
};

// The tracks only the user can settle: where bar 1 is. What to listen for, once, above them.
const CheckCallout = ({ count }: { count: number }) => {
    const { t } = useTranslation();
    return (
        <Paper
            data-testid="grid-fixes-check-callout"
            p="sm"
            style={{ borderLeft: '3px solid var(--mantine-color-orange-6)' }}
            withBorder
        >
            <Stack gap={4}>
                <Group gap="xs" wrap="nowrap">
                    <Icon color="warn" icon="volumeMax" size="sm" />
                    <Text fw={600} size="sm">
                        {t('page.gridFixes.checkTitle', { count })}
                    </Text>
                </Group>
                <Text isMuted size="sm">
                    {t('page.gridFixes.checkHow')}
                </Text>
            </Stack>
        </Paper>
    );
};

const CenteredState = ({ children }: { children: ReactNode }) => (
    <Stack align="center" gap="xs" py="xl">
        {children}
    </Stack>
);

const CorrectionRow = ({
    canEdit,
    item,
    onReview,
}: {
    canEdit: boolean;
    item: GridCorrection;
    onReview: () => void;
}) => {
    const { t } = useTranslation();
    const action = useGridCorrectionsAction();
    const pending = item.state === 'pending';
    const stateLabel = {
        kept: t('page.gridFixes.stateKept'),
        pending: null,
        replaced: t('page.gridFixes.stateReplaced'),
        reverted: t('page.gridFixes.stateReverted'),
    }[item.state];

    const act = (what: 'keep' | 'revert') =>
        action.mutate(
            { action: what, subboxIds: [item.subbox_id] },
            {
                onError: () =>
                    toast.error({
                        message: t('page.gridFixes.actionFailed'),
                        title: t('error.genericError', { postProcess: 'sentenceCase' }),
                    }),
            },
        );

    return (
        <Stack
            data-subbox-id={item.subbox_id}
            gap="xs"
            p="sm"
            style={{ borderBottom: '1px solid var(--theme-colors-border, rgba(255,255,255,0.08))' }}
        >
            <Group justify="space-between" wrap="nowrap">
                <Stack gap={2} style={{ minWidth: 0 }}>
                    <Group gap="xs" wrap="nowrap">
                        <Text fw={500} truncate>
                            {[item.artist, item.name].filter(Boolean).join(' – ') || item.subbox_id}
                        </Text>
                        {item.needs_check && (
                            <Badge color="orange" size="sm" variant="light">
                                {t('page.gridFixes.needsCheck')}
                            </Badge>
                        )}
                        {stateLabel && (
                            <Badge size="sm" variant="default">
                                {stateLabel}
                            </Badge>
                        )}
                    </Group>
                    <Text isMuted size="sm">
                        {describeCorrection(t, item).join(' · ')}
                        {item.at ? ` · ${dayjs.unix(item.at).fromNow()}` : ''}
                    </Text>
                </Stack>
                <Group gap="xs" wrap="nowrap">
                    <Button onClick={onReview} size="compact-md" variant="subtle">
                        {t('page.gridFixes.review', { postProcess: 'sentenceCase' })}
                    </Button>
                    {pending && canEdit && (
                        <>
                            <Button
                                disabled={action.isPending}
                                onClick={() => act('keep')}
                                size="compact-md"
                                variant="default"
                            >
                                {t('page.gridFixes.keep', { postProcess: 'sentenceCase' })}
                            </Button>
                            <Button
                                disabled={action.isPending}
                                onClick={() => act('revert')}
                                size="compact-md"
                                variant="subtle"
                            >
                                {t('page.gridFixes.revert', { postProcess: 'sentenceCase' })}
                            </Button>
                        </>
                    )}
                </Group>
            </Group>
        </Stack>
    );
};

const GridFixesRoute = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const canEdit = !useIsDemoSession();
    const corrections = useGridCorrections();
    const action = useGridCorrectionsAction();
    const data = corrections.data;
    const [filter, setFilter] = useState<Filter>('check');
    const items = useMemo(() => {
        const all = data?.tracks ?? [];
        // Nothing to check: show the fixes rather than an empty list.
        const effective = filter === 'check' && !all.some(FILTERS.check) ? 'all' : filter;
        return all.filter(FILTERS[effective]);
    }, [data?.tracks, filter]);
    const pendingIds = items.filter((i) => i.state === 'pending').map((i) => i.subbox_id);
    // The prep view walks the list as shown, so ↑/↓ there is the next track to review.
    const review = (item: GridCorrection) => {
        const prepList: PrepListEntry[] = items.map((i) => ({ subboxId: i.subbox_id }));
        navigate(prepPath({ subboxId: item.subbox_id }), { state: { prepList } });
    };

    const bulk = (what: 'keep' | 'revert') => {
        const run = () =>
            action.mutate(
                { action: what, subboxIds: pendingIds },
                {
                    onError: () =>
                        toast.error({
                            message: t('page.gridFixes.actionFailed'),
                            title: t('error.genericError', { postProcess: 'sentenceCase' }),
                        }),
                    onSuccess: () =>
                        toast.success({
                            message: t(
                                what === 'keep' ? 'page.gridFixes.kept' : 'page.gridFixes.reverted',
                                {
                                    count: pendingIds.length,
                                },
                            ),
                        }),
                },
            );
        if (what === 'keep') return run();
        return openModal({
            children: (
                <ConfirmModal
                    onConfirm={() => {
                        closeAllModals();
                        run();
                    }}
                >
                    <Text>
                        {t('page.gridFixes.confirmRevertAll', { count: pendingIds.length })}
                    </Text>
                </ConfirmModal>
            ),
            title: t('page.gridFixes.revertAll', { postProcess: 'sentenceCase' }),
        });
    };

    return (
        <AnimatedPage>
            <PageHeader>
                <Flex justify="space-between" w="100%">
                    <LibraryHeaderBar ignoreMaxWidth>
                        <LibraryHeaderBar.Title>
                            {t('page.gridFixes.title', { postProcess: 'titleCase' })}
                        </LibraryHeaderBar.Title>
                    </LibraryHeaderBar>
                    {canEdit && (
                        <Group style={{ flexShrink: 0 }} wrap="nowrap">
                            <Button
                                disabled={!pendingIds.length || action.isPending}
                                onClick={() => bulk('keep')}
                                variant="default"
                            >
                                {t('page.gridFixes.keepAll', { postProcess: 'titleCase' })}
                            </Button>
                            <Button
                                disabled={!pendingIds.length || action.isPending}
                                onClick={() => bulk('revert')}
                                variant="subtle"
                            >
                                {t('page.gridFixes.revertAll', { postProcess: 'titleCase' })}
                            </Button>
                        </Group>
                    )}
                </Flex>
            </PageHeader>
            <ScrollArea>
                <Stack gap="sm" p="md">
                    <Text isMuted size="sm">
                        {t('page.gridFixes.explainer')}
                    </Text>
                    {corrections.isPending && (
                        <CenteredState>
                            <Spinner />
                            <Text isMuted size="sm">
                                {t('page.gridFixes.loading')}
                            </Text>
                        </CenteredState>
                    )}
                    {corrections.isError && !data && (
                        <CenteredState>
                            <Icon color="error" icon="error" size="lg" />
                            <Text>{t('page.gridFixes.loadFailed')}</Text>
                            <Button
                                loading={corrections.isFetching}
                                onClick={() => corrections.refetch()}
                                size="xs"
                                variant="outline"
                            >
                                {t('page.gridFixes.retry', { postProcess: 'sentenceCase' })}
                            </Button>
                        </CenteredState>
                    )}
                    {corrections.isSuccess && data === null && (
                        <CenteredState>
                            <Text isMuted>{t('page.gridFixes.unavailable')}</Text>
                        </CenteredState>
                    )}
                    {data && <Summary data={data} />}
                    {data && <GridProgress inGridFixes />}
                    {data && data.summary.needs_check > 0 && (
                        <CheckCallout count={data.summary.needs_check} />
                    )}
                    {data && data.tracks.length > 0 && (
                        <SegmentedControl
                            data={[
                                { label: t('page.gridFixes.filterCheck'), value: 'check' },
                                { label: t('page.gridFixes.filterFixed'), value: 'fixed' },
                                { label: t('page.gridFixes.filterAdded'), value: 'added' },
                                { label: t('page.gridFixes.filterAll'), value: 'all' },
                            ]}
                            onChange={(value) => setFilter(value as Filter)}
                            style={{ alignSelf: 'flex-start' }}
                            value={filter}
                        />
                    )}
                    {data &&
                        data.tracks.length === 0 &&
                        data.summary.waiting === 0 &&
                        (data.summary.checked > 0 ? (
                            <CenteredState>
                                <Icon color="success" icon="check" size="lg" />
                                <Text isMuted>{t('page.gridFixes.allRight')}</Text>
                            </CenteredState>
                        ) : (
                            <CenteredState>
                                <RiRulerLine
                                    size={32}
                                    style={{ color: 'var(--theme-colors-foreground-muted)' }}
                                />
                                <Text fw={500}>{t('page.gridFixes.nothing')}</Text>
                                <Text isMuted maw={420} size="sm" ta="center">
                                    {t('page.gridFixes.nothingDetail')}
                                </Text>
                            </CenteredState>
                        ))}
                    {data && data.tracks.length > 0 && items.length === 0 && (
                        <Text isMuted size="sm">
                            {t('page.gridFixes.filterEmpty')}
                        </Text>
                    )}
                    <Stack gap={0}>
                        {items.map((item) => (
                            <CorrectionRow
                                canEdit={canEdit}
                                item={item}
                                key={item.subbox_id}
                                onReview={() => review(item)}
                            />
                        ))}
                    </Stack>
                </Stack>
            </ScrollArea>
        </AnimatedPage>
    );
};

const GridFixesRouteWithBoundary = () => (
    <PageErrorBoundary>
        <GridFixesRoute />
    </PageErrorBoundary>
);

export default GridFixesRouteWithBoundary;
