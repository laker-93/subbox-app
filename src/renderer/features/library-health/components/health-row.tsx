import { ReactNode } from 'react';

import styles from './health-row.module.css';

import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: one issue type on Library → Health (subbox-app#380, design-dj-ui.md §5.4).
// Every row has the same shape: a name, a count line, its actions on the right, and
// anything it needs underneath (a running job, a setting). Missing artwork is the first;
// duplicates, missing BPM/key, suspect grids and the rest are meant to be rows like it.

interface HealthRowProps {
    actions?: ReactNode;
    children?: ReactNode;
    count: ReactNode;
    detail?: ReactNode;
    id: string;
    title: string;
}

export const HealthRow = ({ actions, children, count, detail, id, title }: HealthRowProps) => (
    <div className={styles.row} data-health-row={id}>
        <Stack gap="sm">
            <Group justify="space-between" wrap="nowrap">
                <Stack gap={2} style={{ minWidth: 0 }}>
                    <Group gap="sm" wrap="nowrap">
                        <Text fw={600}>{title}</Text>
                        <Text>{count}</Text>
                    </Group>
                    {detail && (
                        <Text isMuted size="sm">
                            {detail}
                        </Text>
                    )}
                </Stack>
                {actions && (
                    <Group gap="xs" style={{ flexShrink: 0 }} wrap="nowrap">
                        {actions}
                    </Group>
                )}
            </Group>
            {children}
        </Stack>
    </div>
);
