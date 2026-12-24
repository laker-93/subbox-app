import { useTranslation } from 'react-i18next';

import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: a recipe places nothing by a grid whose bar 1 subbox guessed until the user has
// checked it. Only they can settle it, so it's said as something to do, with the way there:
// the track's prep view, which has the clicks and Keep / Revert.

/** A preview's reason for it. */
export const CHECK_GRID = 'check_bar1';

export const GridCheckCallout = ({ count, onCheck }: { count?: number; onCheck: () => void }) => {
    const { t } = useTranslation();
    const many = count !== undefined;
    return (
        <Paper
            data-testid="grid-check-callout"
            p="sm"
            style={{ borderLeft: '3px solid var(--mantine-color-orange-6)' }}
            withBorder
        >
            <Group gap="md" justify="space-between" wrap="nowrap">
                <Stack gap={4}>
                    <Group gap="xs" wrap="nowrap">
                        <Icon color="warn" icon="warn" size="sm" />
                        <Text fw={600} size="sm">
                            {many
                                ? t('page.autoCues.checkGridsTitle', { count })
                                : t('page.autoCues.checkGridTitle')}
                        </Text>
                    </Group>
                    <Text isMuted size="sm">
                        {many
                            ? t('page.autoCues.checkGridsBody')
                            : t('page.autoCues.checkGridBody')}
                    </Text>
                </Stack>
                <Button
                    onClick={onCheck}
                    size="compact-md"
                    style={{ flexShrink: 0 }}
                    variant="filled"
                >
                    {t('page.autoCues.checkGrid', { count: count ?? 1 })}
                </Button>
            </Group>
        </Paper>
    );
};
