import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useGridCorrections } from '/@/renderer/features/dj/corrections/hooks/use-grid-corrections';
import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { AppRoute } from '/@/renderer/router/routes';
import { Button } from '/@/shared/components/button/button';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: on an upload's done screen, where the grid checks it set off can be
// followed (subbox-workspace#119). Only in DJ mode, and only from a pymix that has them.
export const GridFixesNote = () => {
    const { t } = useTranslation();
    const djMode = useDjMode();
    const corrections = useGridCorrections({ enabled: djMode.enabled });
    if (!djMode.enabled || !corrections.data) return null;

    return (
        <Paper p="md" w="100%" withBorder>
            <Stack align="center" gap="xs">
                <Text size="sm" ta="center">
                    {t('page.gridFixes.uploadNote')}
                </Text>
                <Button component={Link} size="xs" to={AppRoute.DJ_GRID_FIXES} variant="default">
                    {t('page.gridFixes.title', { postProcess: 'titleCase' })}
                </Button>
            </Stack>
        </Paper>
    );
};
