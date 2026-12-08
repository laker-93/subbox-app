import { useTranslation } from 'react-i18next';

import { useGridCorrections } from '/@/renderer/features/dj/corrections/hooks/use-grid-corrections';
import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { SidebarIcon } from '/@/renderer/features/sidebar/components/sidebar-icon';
import { SidebarItem } from '/@/renderer/features/sidebar/components/sidebar-item';
import { AppRoute } from '/@/renderer/router/routes';
import { Badge } from '/@/shared/components/badge/badge';
import { Group } from '/@/shared/components/group/group';

// Subbox-only: Grid fixes in the library list, in DJ mode, once the server has made any
// (subbox-workspace#119). The badge counts the bar-1 changes waiting for the user.
export const SidebarGridFixes = () => {
    const { t } = useTranslation();
    const djMode = useDjMode();
    const corrections = useGridCorrections({ enabled: djMode.enabled });
    const summary = corrections.data?.summary;
    if (!djMode.enabled || !summary) return null;
    if (!corrections.data?.tracks.length && !summary.waiting && !summary.checked) return null;
    return (
        <SidebarItem to={AppRoute.DJ_GRID_FIXES}>
            <Group gap="md" justify="space-between" w="100%" wrap="nowrap">
                <Group gap="md" wrap="nowrap">
                    <SidebarIcon route={AppRoute.DJ_GRID_FIXES} />
                    {t('page.gridFixes.sidebar', { postProcess: 'titleCase' })}
                </Group>
                {summary.needs_check > 0 && (
                    <Badge color="orange" size="sm" variant="light">
                        {summary.needs_check}
                    </Badge>
                )}
            </Group>
        </SidebarItem>
    );
};
