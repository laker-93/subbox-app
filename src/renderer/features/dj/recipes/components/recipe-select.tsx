import type { TFunction } from 'i18next';

import { useTranslation } from 'react-i18next';

import { Recipe } from '/@/shared/api/pymix/pymix-types';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Select, SelectProps } from '/@/shared/components/select/select';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

// Subbox-only: choosing a recipe, on the recipe page and in the "Auto cues…" dialog. The
// built-in ones carry an (i) saying what they do, in the list and beside the chosen one.

const about = (t: TFunction, id: string | undefined): null | string => {
    switch (id) {
        case 'builtin-around-drop':
            return t('page.autoCues.about.aroundDrop');
        case 'builtin-beat-in':
            return t('page.autoCues.about.beatIn');
        case 'builtin-sections':
            return t('page.autoCues.about.sections');
        case 'builtin-start-drop':
            return t('page.autoCues.about.startDrop');
        default:
            return null;
    }
};

const About = ({ text }: { text: string }) => (
    <Tooltip label={text} openDelay={0} position="right" w={300}>
        <span aria-label={text} data-testid="recipe-about" role="img" style={{ display: 'flex' }}>
            <Icon color="muted" icon="info" />
        </span>
    </Tooltip>
);

interface RecipeSelectProps extends Pick<SelectProps, 'width'> {
    /** What to call a recipe, if not by its saved name. */
    nameOf?: (recipe: Recipe) => string;
    onChange: (recipeId: null | string) => void;
    recipes: Recipe[];
    value: string;
}

export const RecipeSelect = ({ nameOf, onChange, recipes, value, width }: RecipeSelectProps) => {
    const { t } = useTranslation();
    const chosen = about(t, value);
    return (
        <Group align="flex-end" gap="xs" wrap="nowrap">
            <Select
                data={recipes.map((r) => ({
                    label: `${nameOf?.(r) ?? r.name}${r.builtin ? ` (${t('page.autoCues.builtin')})` : ''}`,
                    value: r.recipe_id,
                }))}
                label={t('page.autoCues.recipe')}
                onChange={onChange}
                renderOption={({ option }) => {
                    const text = about(t, option.value);
                    return (
                        <Group gap="xs" justify="space-between" w="100%" wrap="nowrap">
                            <span>{option.label}</span>
                            {text && <About text={text} />}
                        </Group>
                    );
                }}
                value={value}
                width={width}
            />
            {chosen && (
                <Group h={36}>
                    <About text={chosen} />
                </Group>
            )}
        </Group>
    );
};
