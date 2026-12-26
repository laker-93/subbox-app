import { useNavigate } from 'react-router';

import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { AppRoute } from '/@/renderer/router/routes';
import { useSetAppMode } from '/@/renderer/store';
import { type UploadReport } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

interface UploadReportCardProps {
    gridsState: string;
    report: UploadReport;
}

/**
 * Subbox-only: what an upload brought in and what its tracks still need, each with the place
 * to fix it. The grid counts rise while grids are being checked, and the last three fall as
 * the user works through them.
 */
export const UploadReportCard = ({ gridsState, report }: UploadReportCardProps) => {
    const navigate = useNavigate();
    const setAppMode = useSetAppMode();
    const djMode = useDjMode();
    const open = (route: AppRoute) => () => {
        setAppMode('library');
        navigate(route);
    };

    const checkingGrids = !report.grids_done;
    const gridsSkipped = gridsState === 'skipped';
    const grid = (n: number) =>
        gridsSkipped ? 'Not checked' : `${n}${checkingGrids ? ' so far' : ''}`;

    const rows: Array<{
        action?: { label: string; route: AppRoute };
        id: string;
        label: string;
        value: string;
    }> = [
        { id: 'tracks', label: 'Tracks imported', value: String(report.tracks) },
        {
            id: 'grids-corrected',
            label: 'Beat grids corrected',
            value: grid(report.grids_corrected),
        },
        {
            action: report.grids_to_review
                ? { label: 'Review', route: AppRoute.DJ_GRID_FIXES }
                : undefined,
            id: 'grids-to-review',
            label: 'Beat grids to review',
            value: grid(report.grids_to_review),
        },
        {
            action: report.without_artwork
                ? { label: 'Find artwork', route: AppRoute.LIBRARY_HEALTH }
                : undefined,
            id: 'without-artwork',
            label: 'Tracks without artwork',
            value:
                report.without_artwork !== null
                    ? String(report.without_artwork)
                    : report.artwork_counted
                      ? 'Unknown'
                      : 'Counting…',
        },
        {
            action:
                report.without_hot_cues && djMode.enabled
                    ? { label: 'Add auto cues', route: AppRoute.DJ_AUTO_CUES }
                    : undefined,
            id: 'without-hot-cues',
            label: 'Tracks without hot cues',
            value: String(report.without_hot_cues),
        },
    ];

    return (
        <Paper data-testid="upload-report" p="md" withBorder>
            <Stack gap="xs">
                <Text fw={600} size="sm">
                    Summary
                </Text>
                {rows.map((row) => (
                    <Group
                        data-testid={`upload-report-${row.id}`}
                        justify="space-between"
                        key={row.id}
                        mih={26}
                        wrap="nowrap"
                    >
                        <Text size="sm">{row.label}</Text>
                        <Group gap="sm" wrap="nowrap">
                            {row.action && (
                                <Button
                                    onClick={open(row.action.route)}
                                    size="compact-xs"
                                    variant="outline"
                                >
                                    {row.action.label}
                                </Button>
                            )}
                            <Text fw={600} size="sm" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                {row.value}
                            </Text>
                        </Group>
                    </Group>
                ))}
            </Stack>
        </Paper>
    );
};
