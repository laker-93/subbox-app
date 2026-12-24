import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import i18n from '/@/i18n/i18n';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { prepListOf, prepPath } from '/@/renderer/features/dj/prep/prep-list';
import { ExistingControl } from '/@/renderer/features/dj/recipes/components/existing-control';
import {
    CHECK_GRID,
    GridCheckCallout,
} from '/@/renderer/features/dj/recipes/components/grid-check-callout';
import { RecipeSelect } from '/@/renderer/features/dj/recipes/components/recipe-select';
import { useRecipePreview, useRecipes } from '/@/renderer/features/dj/recipes/hooks/use-recipes';
import { reasonText } from '/@/renderer/features/dj/recipes/utils/reason-text';
import {
    bodyOf,
    firstRecipe,
    previewTotals,
} from '/@/renderer/features/dj/recipes/utils/recipe-draft';
import { runRecipe } from '/@/renderer/features/dj/recipes/utils/run-recipe';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { useCurrentServerId } from '/@/renderer/store';
import { RecipeExisting } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { closeAllModals, openModal } from '/@/shared/components/modal/modal';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { Song } from '/@/shared/types/domain-types';

// Subbox-only: run a recipe over the chosen tracks (subbox-workspace
// docs/design-auto-cues.md §4). It says what will happen before anything is written:
// how many cues on how many tracks, and why any track is left out.

const AutoCuesModal = ({ songs }: { songs: Song[] }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const readOnly = useIsDemoSession();
    const recipes = useRecipes();
    const [lastUsed, setLastUsed] = useLocalStorage<string>({
        defaultValue: '',
        key: 'auto_cues_recipe',
    });
    const [chosen, setChosen] = useState<null | string>(null);
    const [mode, setMode] = useState<null | RecipeExisting>(null);
    const list = recipes.data?.recipes ?? [];
    const recipe =
        list.find((r) => r.recipe_id === (chosen ?? lastUsed)) ?? firstRecipe(recipes.data);
    const unheard = Boolean(recipes.data?.unheard_anchors?.length);
    const existing = mode ?? recipe?.existing ?? 'fill';

    const subboxIds = useMemo(
        () => [...new Set(songs.map(subboxIdOf).filter((id): id is string => Boolean(id)))],
        [songs],
    );
    const untagged = songs.filter((song) => !subboxIdOf(song)).length;
    const preview = useRecipePreview({
        body: recipe && { ...bodyOf(recipe), existing, recipeId: recipe.recipe_id },
        subboxIds,
    });
    const totals = useMemo(() => previewTotals(preview.data ?? []), [preview.data]);
    const counting = preview.isFetching;
    // The tracks waiting on the user, in the order given: prep walks just these.
    const toCheck = useMemo(() => {
        const ids = new Set(
            (preview.data ?? [])
                .filter((track) => track.skipped.some((s) => s.reason === CHECK_GRID))
                .map((track) => track.subbox_id),
        );
        return readOnly ? [] : prepListOf(songs).filter((entry) => ids.has(entry.subboxId));
    }, [preview.data, readOnly, songs]);
    const checkGrids = () => {
        closeAllModals();
        navigate(prepPath(toCheck[0]), { state: { prepList: toCheck } });
    };

    const add = () => {
        if (!recipe) return;
        setLastUsed(recipe.recipe_id);
        closeAllModals();
        void runRecipe({
            existing,
            queryClient,
            recipeId: recipe.recipe_id,
            serverId,
            subboxIds,
        });
    };

    if (recipes.isPending) return <Spinner container />;
    if (!recipe) return <Text isMuted>{t('page.autoCues.unavailable')}</Text>;

    return (
        <Stack gap="md">
            <RecipeSelect
                onChange={(id) => {
                    setChosen(id);
                    setMode(null);
                }}
                recipes={list}
                value={recipe.recipe_id}
                width={320}
            />
            <ExistingControl onChange={setMode} value={existing} />
            <Stack data-testid="auto-cues-preview" gap={2} mih={72}>
                {preview.isError ? (
                    <Text size="sm">{preview.error.message}</Text>
                ) : !preview.data ? (
                    <Group gap="xs">
                        <Spinner />
                        <Text isMuted size="sm">
                            {t('page.autoCues.counting')}
                        </Text>
                    </Group>
                ) : (
                    <>
                        <Text fw={600} size="sm">
                            {totals.tracks
                                ? t('page.autoCues.willAdd', {
                                      count: subboxIds.length,
                                      cues: t('page.autoCues.nCues', { count: totals.cues }),
                                      tracks: totals.tracks,
                                  })
                                : t('page.autoCues.willAddNothing')}
                        </Text>
                        {totals.unchanged > 0 && (
                            <Text isMuted size="sm">
                                {t('page.autoCues.alreadyDone', { count: totals.unchanged })}
                            </Text>
                        )}
                        {Object.entries(totals.reasons)
                            .filter(([reason]) => reason !== CHECK_GRID || !toCheck.length)
                            .sort((a, b) => b[1] - a[1])
                            .map(([reason, count]) => (
                                <Text isMuted key={reason} size="sm">
                                    {t('page.autoCues.leftOut', {
                                        count,
                                        reason: reasonText(t, reason, unheard),
                                    })}
                                </Text>
                            ))}
                    </>
                )}
                {untagged > 0 && (
                    <Text isMuted size="sm">
                        {t('page.autoCues.untagged', { count: untagged })}
                    </Text>
                )}
            </Stack>
            {toCheck.length > 0 && <GridCheckCallout count={toCheck.length} onCheck={checkGrids} />}
            {readOnly && (
                <Text isMuted size="sm">
                    {t('page.autoCues.demo')}
                </Text>
            )}
            <Group justify="flex-end">
                <Button onClick={() => closeAllModals()} variant="default">
                    {t('common.cancel', { postProcess: 'sentenceCase' })}
                </Button>
                <Button
                    disabled={readOnly || !totals.tracks || preview.isError}
                    loading={counting}
                    onClick={add}
                    variant="filled"
                >
                    {totals.replaced
                        ? t('page.autoCues.addReplacing', { count: totals.replaced })
                        : t('page.autoCues.add')}
                </Button>
            </Group>
        </Stack>
    );
};

export const openAutoCues = (songs: Song[]) =>
    openModal({
        children: <AutoCuesModal songs={songs} />,
        size: 'lg',
        title: i18n.t('page.autoCues.modalTitle', { count: songs.length }) as string,
    });
