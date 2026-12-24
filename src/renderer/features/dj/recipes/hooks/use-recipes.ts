import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import { useCurrentServerId } from '/@/renderer/store';
import {
    Recipe,
    RecipeBody,
    RecipeList,
    RecipePreviewTrack,
} from '/@/shared/api/pymix/pymix-types';

// Subbox-only: auto-cue recipes (subbox-workspace docs/design-auto-cues.md). What a recipe
// does to a track is worked out by pymix alone, for the preview and the run both, so the
// client only draws and counts what it's told.

// pymix's limit for one preview call.
const PREVIEW_CHUNK = 500;

/** The user's recipes, then the built-in ones; null from a pymix without them. */
export const useRecipes = (options?: { enabled?: boolean }) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId) && (options?.enabled ?? true),
        queryFn: ({ signal }) => PymixController.getRecipes({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.recipes.root(serverId),
        staleTime: 5 * 60_000,
    });
};

/** Create (no `recipeId`) or save one. The list shows it at once. */
export const useSaveRecipe = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return useMutation({
        mutationFn: ({ body, recipeId }: { body: RecipeBody; recipeId?: string }) =>
            recipeId
                ? PymixController.updateRecipe({ baseUrl: urlConfig.pymix, body, recipeId })
                : PymixController.createRecipe({ baseUrl: urlConfig.pymix, body }),
        onSuccess: (saved, { recipeId }) => {
            queryClient.setQueryData<null | RecipeList>(
                queryKeys.recipes.root(serverId),
                (list) => {
                    if (!list) return list;
                    const own = list.recipes.filter((r) => !r.builtin);
                    const next: Recipe[] = recipeId
                        ? own.map((r) => (r.recipe_id === recipeId ? saved : r))
                        : [...own, saved];
                    return {
                        ...list,
                        recipes: [...next, ...list.recipes.filter((r) => r.builtin)],
                    };
                },
            );
        },
    });
};

export const useDeleteRecipe = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    return useMutation({
        mutationFn: (recipeId: string) =>
            PymixController.deleteRecipe({ baseUrl: urlConfig.pymix, recipeId }),
        onSuccess: (_data, recipeId) =>
            queryClient.setQueryData<null | RecipeList>(
                queryKeys.recipes.root(serverId),
                (list) =>
                    list && {
                        ...list,
                        recipes: list.recipes.filter((r) => r.recipe_id !== recipeId),
                    },
            ),
    });
};

/** The latest runs, so one can be undone after its toast has gone. */
export const useRecipeRuns = (enabled: boolean) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId) && enabled,
        queryFn: ({ signal }) =>
            PymixController.getRecipeRuns({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.recipes.runs(serverId),
    });
};

interface PreviewArgs {
    /** null: nothing to preview yet. */
    body: null | (RecipeBody & { recipeId?: string });
    includeCuedata?: boolean;
    subboxIds: string[];
}

/** What the rules would do to these tracks. The last answer stays while the next loads. */
export const useRecipePreview = ({ body, includeCuedata, subboxIds }: PreviewArgs) => {
    const serverId = useCurrentServerId();
    // The name isn't sent, so typing one doesn't ask again.
    const request = body && {
        existing: body.existing,
        includeCuedata,
        recipeId: body.recipeId,
        rules: body.rules,
        subboxIds,
    };
    return useQuery<RecipePreviewTrack[]>({
        enabled: Boolean(serverId && body && subboxIds.length),
        // Kept out of the persisted cache's way: it's large, and stale after any edit.
        gcTime: 60_000,
        placeholderData: (previous) => previous,
        queryFn: async ({ signal }) => {
            const tracks: RecipePreviewTrack[] = [];
            for (let i = 0; i < subboxIds.length; i += PREVIEW_CHUNK) {
                tracks.push(
                    ...(await PymixController.previewRecipe({
                        baseUrl: urlConfig.pymix,
                        body: body!,
                        includeCuedata,
                        signal,
                        subboxIds: subboxIds.slice(i, i + PREVIEW_CHUNK),
                    })),
                );
            }
            return tracks;
        },
        queryKey: queryKeys.recipes.preview(serverId, request),
        retry: false,
        staleTime: 0,
    });
};
