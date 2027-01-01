import { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { useGridCorrectionsAction } from '/@/renderer/features/dj/corrections/hooks/use-grid-corrections';
import { describeCorrection } from '/@/renderer/features/dj/corrections/utils/describe-correction';
import { GridCorrection } from '/@/shared/api/pymix/pymix-types';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

// Subbox-only: in the prep view, a grid the analysis fixed or added that the user hasn't
// reviewed (subbox-workspace#119): what changed, in words, and Keep or Revert. The grid
// it replaced is drawn in amber on the waveform, and the clicks play either one.

export const GridReview = ({
    canEdit,
    item,
    onDecided,
}: {
    canEdit: boolean;
    item: GridCorrection;
    /** Saved: the track, and what was chosen. */
    onDecided?: (subboxId: string, what: 'keep' | 'revert') => void;
}) => {
    const { t } = useTranslation();
    const action = useGridCorrectionsAction();
    const act = (what: 'keep' | 'revert') => (event: MouseEvent) => {
        // The next track's buttons land under the pointer: a double-click must not decide
        // that one too, unheard.
        if (event.detail > 1) return;
        action.mutate(
            { action: what, subboxIds: [item.subbox_id] },
            {
                onError: () =>
                    toast.error({
                        message: t('page.gridFixes.actionFailed'),
                        title: t('error.genericError', { postProcess: 'sentenceCase' }),
                    }),
                onSuccess: () => onDecided?.(item.subbox_id, what),
            },
        );
    };

    return (
        <Paper p="sm" withBorder>
            <Stack gap="xs">
                <Group gap="xs" wrap="nowrap">
                    <Text fw={600} size="sm">
                        {item.kind === 'added'
                            ? t('page.gridFixes.reviewAdded')
                            : t('page.gridFixes.reviewFixed')}
                    </Text>
                    {item.needs_check && (
                        <Badge color="orange" size="sm" variant="light">
                            {t('page.gridFixes.needsCheck')}
                        </Badge>
                    )}
                </Group>
                {describeCorrection(t, item).map((line) => (
                    <Text key={line} size="sm">
                        {line}
                    </Text>
                ))}
                {item.needs_check && (
                    <Text data-testid="grid-review-check-how" size="sm">
                        {t('page.gridFixes.checkHowShort')}
                    </Text>
                )}
                {item.before?.length ? (
                    <Text isMuted size="xs">
                        {t('page.gridFixes.reviewLegend')}
                    </Text>
                ) : null}
                {canEdit && (
                    <Group gap="xs">
                        <Button
                            disabled={action.isPending}
                            onClick={act('keep')}
                            size="compact-sm"
                            variant="default"
                        >
                            {t('page.gridFixes.keep', { postProcess: 'sentenceCase' })}
                        </Button>
                        <Button
                            disabled={action.isPending}
                            onClick={act('revert')}
                            size="compact-sm"
                            variant="subtle"
                        >
                            {t('page.gridFixes.revert', { postProcess: 'sentenceCase' })}
                        </Button>
                    </Group>
                )}
            </Stack>
        </Paper>
    );
};
