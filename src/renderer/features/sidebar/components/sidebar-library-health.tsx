import { useTranslation } from 'react-i18next';

import { useLibraryHealth } from '/@/renderer/features/metadata-edit/hooks/use-suggestions';
import { SidebarIcon } from '/@/renderer/features/sidebar/components/sidebar-icon';
import { SidebarItem } from '/@/renderer/features/sidebar/components/sidebar-item';
import { AppRoute } from '/@/renderer/router/routes';
import { Badge } from '/@/shared/components/badge/badge';
import { Group } from '/@/shared/components/group/group';

// Subbox-only: Library → Health in the library list (subbox-app#380, design-dj-ui.md
// §5.4), after the configurable items, as Grid fixes is. Hidden against a pymix without
// the health route. The badge counts the artwork suggestions waiting for review.
export const SidebarLibraryHealth = () => {
    const { t } = useTranslation();
    const health = useLibraryHealth();
    if (!health.data) return null;
    const open = health.data.missing_artwork.open_suggestions ?? 0;
    return (
        <SidebarItem to={AppRoute.LIBRARY_HEALTH}>
            <Group gap="md" justify="space-between" w="100%" wrap="nowrap">
                <Group gap="md" wrap="nowrap">
                    <SidebarIcon route={AppRoute.LIBRARY_HEALTH} />
                    {t('page.libraryHealth.sidebar', { postProcess: 'titleCase' })}
                </Group>
                {open > 0 && (
                    <Badge color="orange" size="sm" variant="light">
                        {open}
                    </Badge>
                )}
            </Group>
        </SidebarItem>
    );
};
