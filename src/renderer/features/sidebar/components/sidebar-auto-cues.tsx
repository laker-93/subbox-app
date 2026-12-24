import { useTranslation } from 'react-i18next';

import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { useRecipes } from '/@/renderer/features/dj/recipes/hooks/use-recipes';
import { SidebarIcon } from '/@/renderer/features/sidebar/components/sidebar-icon';
import { SidebarItem } from '/@/renderer/features/sidebar/components/sidebar-item';
import { AppRoute } from '/@/renderer/router/routes';
import { Group } from '/@/shared/components/group/group';

// Subbox-only: Auto cues (the recipes) in the library list, in DJ mode, on a pymix that has them.
export const SidebarAutoCues = () => {
    const { t } = useTranslation();
    const djMode = useDjMode();
    const recipes = useRecipes({ enabled: djMode.enabled });
    if (!djMode.enabled || !recipes.data) return null;
    return (
        <SidebarItem to={AppRoute.DJ_AUTO_CUES}>
            <Group gap="md">
                <SidebarIcon route={AppRoute.DJ_AUTO_CUES} />
                {t('page.autoCues.title', { postProcess: 'titleCase' })}
            </Group>
        </SidebarItem>
    );
};
