import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { useIsDemoSession } from '/@/renderer/config/demo-config';
import { useDjMode } from '/@/renderer/features/dj/hooks/use-dj-mode';
import { prepEntryOf, prepPath } from '/@/renderer/features/dj/prep/prep-list';
import { ExistingControl } from '/@/renderer/features/dj/recipes/components/existing-control';
import { CHECK_GRID } from '/@/renderer/features/dj/recipes/components/grid-check-callout';
import { RecentRuns } from '/@/renderer/features/dj/recipes/components/recent-runs';
import { RecipeSample } from '/@/renderer/features/dj/recipes/components/recipe-sample';
import { RecipeSelect } from '/@/renderer/features/dj/recipes/components/recipe-select';
import { RulesEditor } from '/@/renderer/features/dj/recipes/components/rules-editor';
import {
    useDeleteRecipe,
    useRecipePreview,
    useRecipes,
    useSaveRecipe,
} from '/@/renderer/features/dj/recipes/hooks/use-recipes';
import {
    addedRule,
    bodyOf,
    firstRecipe,
    isComplete,
    sameBody,
} from '/@/renderer/features/dj/recipes/utils/recipe-draft';
import { subboxIdOf } from '/@/renderer/features/dj/utils/subbox-id';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerStoreBase } from '/@/renderer/store';
import { Recipe, RecipeBody } from '/@/shared/api/pymix/pymix-types';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { closeAllModals, ConfirmModal, openModal } from '/@/shared/components/modal/modal';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { Song } from '/@/shared/types/domain-types';

// Subbox-only: Auto cues (subbox-workspace docs/design-auto-cues.md §4). Write a recipe
// and see it on one of your tracks as you type. Running it on tracks is the "Auto cues…"
// dialog's; nothing on this page changes a track.

export interface RecipesLocationState {
    /** Unsaved edits and the recipe being looked at, to come back to from a grid check. */
    drafts?: Record<string, RecipeBody>;
    recipeId?: string;
    /** The track to show the recipe on. */
    song?: Song;
}

const RecipesRoute = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const returned = location.state as null | RecipesLocationState;
    const djMode = useDjMode();
    const readOnly = useIsDemoSession();
    const recipes = useRecipes({ enabled: djMode.enabled });
    const save = useSaveRecipe();
    const remove = useDeleteRecipe();

    const list = useMemo(() => recipes.data?.recipes ?? [], [recipes.data?.recipes]);
    const [selected, setSelected] = useState<null | string>(returned?.recipeId ?? null);
    // Unsaved edits, by recipe, so looking at another one doesn't lose them.
    const [drafts, setDrafts] = useState<Record<string, RecipeBody>>(returned?.drafts ?? {});
    const recipe: null | Recipe =
        list.find((r) => r.recipe_id === selected) ?? firstRecipe(recipes.data);
    const saved = useMemo(() => (recipe ? bodyOf(recipe) : null), [recipe]);
    const body = (recipe && drafts[recipe.recipe_id]) || saved;
    const dirty = Boolean(body && saved && !sameBody(body, saved));
    const locked = readOnly || Boolean(recipe?.builtin);

    const edit = (change: Partial<RecipeBody>) => {
        if (!recipe || !body || locked) return;
        setDrafts((d) => ({ ...d, [recipe.recipe_id]: { ...body, ...change } }));
    };
    const forget = (id: string) =>
        setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([key]) => key !== id)));

    const onError = (error: Error) => toast.error({ message: error.message });
    const create = (from: RecipeBody) =>
        save.mutate({ body: from }, { onError, onSuccess: (r) => setSelected(r.recipe_id) });
    const onSave = () => {
        if (!recipe || !body) return;
        const recipeId = recipe.recipe_id;
        save.mutate({ body, recipeId }, { onError, onSuccess: () => forget(recipeId) });
    };
    const onDelete = () => {
        if (!recipe) return;
        openModal({
            children: (
                <ConfirmModal
                    labels={{ confirm: t('common.delete', { postProcess: 'sentenceCase' }) }}
                    onConfirm={() => {
                        closeAllModals();
                        remove.mutate(recipe.recipe_id, {
                            onError,
                            onSuccess: () => {
                                forget(recipe.recipe_id);
                                setSelected(null);
                            },
                        });
                    }}
                >
                    <Text>{t('page.autoCues.deleteBody')}</Text>
                </ConfirmModal>
            ),
            title: t('page.autoCues.deleteTitle', { name: recipe.name }),
        });
    };

    // --- the sample ---
    const [sample, setSample] = useState<null | Song>(() => {
        const playing = usePlayerStoreBase.getState().getCurrentSong();
        return [returned?.song, playing].find((song) => subboxIdOf(song)) ?? null;
    });
    const onSample = useCallback((song: Song) => setSample(song), []);
    const sampleId = subboxIdOf(sample);
    const [settled] = useDebouncedValue(body, 250);
    const sampleIds = useMemo(() => (sampleId ? [sampleId] : []), [sampleId]);
    const preview = useRecipePreview({
        body:
            settled && isComplete(settled.rules)
                ? { ...settled, recipeId: recipe?.recipe_id }
                : null,
        includeCuedata: true,
        subboxIds: sampleIds,
    });
    // The last answer stays while the next loads, but never another track's.
    const shown = preview.data?.find((p) => p.subbox_id === sampleId) ?? null;

    const checkGrid = () => {
        const entry = prepEntryOf(sample);
        if (!entry || !sample) return;
        // Prep goes back to this entry when it closes: leave on it what to come back to.
        const state: RecipesLocationState = {
            drafts,
            recipeId: recipe?.recipe_id,
            song: sample,
        };
        navigate(AppRoute.DJ_AUTO_CUES, { replace: true, state });
        navigate(prepPath(entry), { state: { prepList: [entry] } });
    };

    let content: React.ReactNode;
    if (djMode.isLoading || (djMode.enabled && recipes.isPending)) {
        content = <Spinner container />;
    } else if (!djMode.enabled) {
        content = <Text isMuted>{t('page.djPrep.djModeOff')}</Text>;
    } else if (!recipe || !body) {
        content = <Text isMuted>{t('page.autoCues.unavailable')}</Text>;
    } else {
        const first = addedRule([]);
        content = (
            <Stack gap="lg" maw={1100}>
                <Text isMuted size="sm">
                    {t('page.autoCues.explainer')}
                </Text>
                <Group align="flex-end" gap="sm">
                    <RecipeSelect
                        nameOf={(r) => drafts[r.recipe_id]?.name ?? r.name}
                        onChange={setSelected}
                        recipes={list}
                        value={recipe.recipe_id}
                        width={280}
                    />
                    {!readOnly && (
                        <>
                            <Button
                                loading={save.isPending}
                                onClick={() =>
                                    first &&
                                    create({
                                        existing: 'fill',
                                        name: t('page.autoCues.newName'),
                                        rules: [first],
                                    })
                                }
                                variant="default"
                            >
                                {t('page.autoCues.newRecipe')}
                            </Button>
                            <Button
                                disabled={save.isPending || !isComplete(body.rules)}
                                onClick={() =>
                                    create({
                                        ...body,
                                        name: t('page.autoCues.copyName', { name: body.name }),
                                    })
                                }
                                variant={recipe.builtin ? 'filled' : 'default'}
                            >
                                {recipe.builtin
                                    ? t('page.autoCues.copyToEdit')
                                    : t('page.autoCues.duplicate')}
                            </Button>
                            {!recipe.builtin && (
                                <Button onClick={onDelete} variant="subtle">
                                    {t('common.delete', { postProcess: 'sentenceCase' })}
                                </Button>
                            )}
                        </>
                    )}
                </Group>
                {!locked && (
                    <TextInput
                        label={t('page.autoCues.name')}
                        maw={280}
                        maxLength={60}
                        onChange={(e) => edit({ name: e.currentTarget.value })}
                        onKeyDown={(e) => e.stopPropagation()}
                        value={body.name}
                    />
                )}
                <RecipeSample
                    body={body}
                    onChange={onSample}
                    onCheckGrid={readOnly ? undefined : checkGrid}
                    preview={shown}
                    song={sample}
                />
                {preview.isError && <Text size="sm">{preview.error.message}</Text>}
                <RulesEditor
                    anchors={recipes.data?.anchors ?? []}
                    disabled={locked}
                    onChange={(rules) => edit({ rules })}
                    preview={shown}
                    rules={body.rules}
                    saidAbove={readOnly ? undefined : CHECK_GRID}
                    unheard={Boolean(recipes.data?.unheard_anchors?.length)}
                />
                <ExistingControl
                    disabled={locked}
                    onChange={(existing) => edit({ existing })}
                    value={body.existing}
                />
                {!locked && (
                    <Group>
                        <Button
                            disabled={!dirty || !body.name.trim() || !isComplete(body.rules)}
                            loading={save.isPending}
                            onClick={onSave}
                            variant="filled"
                        >
                            {t('common.save', { postProcess: 'sentenceCase' })}
                        </Button>
                        {dirty && (
                            <Button onClick={() => forget(recipe.recipe_id)} variant="subtle">
                                {t('page.autoCues.discard')}
                            </Button>
                        )}
                    </Group>
                )}
                <Text isMuted size="sm">
                    {t('page.autoCues.howToRun')}
                </Text>
                {!readOnly && <RecentRuns />}
            </Stack>
        );
    }

    return (
        <AnimatedPage>
            <PageHeader>
                <LibraryHeaderBar ignoreMaxWidth>
                    <LibraryHeaderBar.Title>{t('page.autoCues.title')}</LibraryHeaderBar.Title>
                </LibraryHeaderBar>
            </PageHeader>
            <ScrollArea>
                <div style={{ padding: 'var(--theme-spacing-md)' }}>{content}</div>
            </ScrollArea>
        </AnimatedPage>
    );
};

const RecipesRouteWithBoundary = () => (
    <PageErrorBoundary>
        <RecipesRoute />
    </PageErrorBoundary>
);

export default RecipesRouteWithBoundary;
