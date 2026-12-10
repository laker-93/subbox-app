import type { ReactElement } from 'react';

import { useTranslation } from 'react-i18next';

import { useBeatsProgress } from '/@/renderer/features/dj/corrections/hooks/use-beats-progress';
import {
    useGridCheckProgress,
    useGridCorrections,
} from '/@/renderer/features/dj/corrections/hooks/use-grid-corrections';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: where an upload's grid checks are (subbox-workspace#119). Two steps: the app
// finds each track's beats on this computer, then pymix checks the grids against them. Both
// as "X of N", then one line when all are done. Nothing when nothing is under way.

const Bar = ({ done, total }: { done: number; total: number }) => (
    <div
        aria-valuemax={total}
        aria-valuemin={0}
        aria-valuenow={done}
        role="progressbar"
        style={{
            background: 'var(--theme-colors-border)',
            borderRadius: 2,
            height: 4,
            overflow: 'hidden',
            width: '100%',
        }}
    >
        <div
            style={{
                background: 'var(--theme-colors-primary-filled)',
                height: '100%',
                transition: 'width 0.4s ease',
                width: `${total ? Math.min(100, (done / total) * 100) : 0}%`,
            }}
        />
    </div>
);

const Line = ({
    children,
    done,
    icon,
    total,
}: {
    children: string;
    done?: number;
    icon: 'check' | 'spinner';
    total?: number;
}) => (
    <Stack gap={4} w="100%">
        <Group gap="xs" wrap="nowrap">
            {icon === 'spinner' ? (
                <Spinner size={12} />
            ) : (
                <Icon color="success" icon="check" size="sm" />
            )}
            <Text size="sm">{children}</Text>
        </Group>
        {total !== undefined && done !== undefined && <Bar done={done} total={total} />}
    </Stack>
);

/** `inGridFixes`: on that page, which says what to check itself. */
export const GridProgress = ({ inGridFixes = false }: { inGridFixes?: boolean }) => {
    const { t } = useTranslation();
    const beats = useBeatsProgress();
    const corrections = useGridCorrections();
    const checks = useGridCheckProgress(corrections.data);

    const lines: ReactElement[] = [];
    if (beats.running) {
        lines.push(
            <Line done={beats.done} icon="spinner" key="beats" total={beats.total}>
                {t('page.gridFixes.progressBeats', { done: beats.done, total: beats.total })}
            </Line>,
        );
    }
    if (checks.state === 'starting') {
        lines.push(
            <Line icon="spinner" key="checks">
                {t('page.gridFixes.progressStarting')}
            </Line>,
        );
    } else if (checks.state === 'checking') {
        lines.push(
            <Line done={checks.checked} icon="spinner" key="checks" total={checks.total}>
                {t('page.gridFixes.progressChecking', {
                    done: checks.checked,
                    total: checks.total,
                })}
            </Line>,
        );
    } else if (checks.state === 'done' && !beats.running) {
        lines.push(
            <Line icon="check" key="checks">
                {[
                    t('page.gridFixes.progressDone', { count: checks.total }),
                    checks.needsCheck > 0 &&
                        !inGridFixes &&
                        t('page.gridFixes.progressDoneCheck', { count: checks.needsCheck }),
                ]
                    .filter(Boolean)
                    .join(' ')}
            </Line>,
        );
    }
    if (!lines.length) return null;
    return (
        <Stack data-testid="grid-progress" gap="xs" w="100%">
            {lines}
            {beats.running && (
                <Text isMuted size="xs">
                    {t('page.gridFixes.progressKeepOpen')}
                </Text>
            )}
        </Stack>
    );
};
