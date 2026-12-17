import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';

import { ArtworkSearchJobId, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import {
    coverVersionFor,
    refreshCoversAfterEdit,
} from '/@/renderer/features/metadata-edit/artwork-refresh';
import { useCurrentServerId } from '/@/renderer/store';
import {
    ArtworkSuggestion,
    LibraryHealth,
    SuggestionList,
    SuggestionListQuery,
    UserSettings,
} from '/@/shared/api/pymix/pymix-types';
import { Song } from '/@/shared/types/domain-types';

// Subbox-only: the artwork search and its suggestions (subbox-app#380, pymix#383,
// design-metadata-editing.md §4.5, §5.2). Library → Health starts the search and shows
// its counts; the review grid pages through the suggestions it left; Get Info searches
// one track. Every write here goes through the stage 1 write path on the server, so each
// is a `file_edit` batch that revertEdits undoes.

const JOB_POLL_MS = 2_000;

// The search job this session is following. One per user on the server, so one here;
// kept in memory so leaving Health and coming back still shows its progress. pymix's
// 409 hands back a running job's id, which is how a search started elsewhere is picked up.
interface ArtworkSearchState {
    jobId: ArtworkSearchJobId | null;
    setJobId: (jobId: ArtworkSearchJobId | null) => void;
}

export const useArtworkSearchStore = create<ArtworkSearchState>()((set) => ({
    jobId: null,
    setJobId: (jobId) => set({ jobId }),
}));

/** Library → Health's counts; null from a pymix without stage 2. */
export const useLibraryHealth = (options?: { enabled?: boolean }) => {
    const serverId = useCurrentServerId();
    return useQuery<LibraryHealth | null>({
        enabled: Boolean(serverId) && (options?.enabled ?? true),
        queryFn: ({ signal }) =>
            PymixController.getLibraryHealth({ baseUrl: urlConfig.pymix, signal }),
        queryKey: queryKeys.artwork.health(serverId),
        staleTime: 60_000,
    });
};

/** Everything a finished search or an apply can have changed. */
export const invalidateArtworkSuggestions = (queryClient: QueryClient, serverId: string) =>
    Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.artwork.health(serverId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.artwork.suggestions(serverId) }),
    ]);

/**
 * The job this session follows (started here, or a running one pymix's 409 named), polled
 * while it runs. When it finishes, Health's counts and the suggestion lists are refetched.
 */
export const useArtworkSearchJob = () => {
    const serverId = useCurrentServerId();
    const queryClient = useQueryClient();
    const jobId = useArtworkSearchStore((s) => s.jobId);
    const health = useLibraryHealth();
    const setJobId = useArtworkSearchStore((s) => s.setJobId);

    // A job pymix reports running (another device, before a reload), if it says so.
    const runningElsewhere = health.data?.missing_artwork.running_job_id;
    useEffect(() => {
        if (jobId === null && runningElsewhere !== null && runningElsewhere !== undefined) {
            setJobId(runningElsewhere);
        }
    }, [jobId, runningElsewhere, setJobId]);

    const job = useQuery({
        enabled: Boolean(serverId) && jobId !== null,
        queryFn: ({ signal }) =>
            PymixController.getArtworkSearchJob({
                baseUrl: urlConfig.pymix,
                jobId: jobId!,
                signal,
            }),
        queryKey: queryKeys.artwork.searchJob(serverId, String(jobId)),
        refetchInterval: (query) => (query.state.data?.in_progress === false ? false : JOB_POLL_MS),
    });

    // Refetch the counts once, when the job is seen to finish.
    const finished = job.data ? job.data.in_progress === false : false;
    const seenFinished = useRef<null | string>(null);
    useEffect(() => {
        if (!finished || jobId === null || seenFinished.current === String(jobId)) return;
        seenFinished.current = String(jobId);
        void invalidateArtworkSuggestions(queryClient, serverId);
        // An auto-apply wrote covers: those tracks' artwork info is stale.
        void queryClient.invalidateQueries({ queryKey: [serverId, 'artwork', 'track'] });
    }, [finished, jobId, queryClient, serverId]);

    return { job, jobId, running: jobId !== null && !finished };
};

/** Start a search: the whole library (no ids) or the given tracks. */
export const useStartArtworkSearch = () => {
    const setJobId = useArtworkSearchStore((s) => s.setJobId);
    return useMutation({
        mutationFn: (subboxIds?: string[]) =>
            PymixController.startArtworkSearch({ baseUrl: urlConfig.pymix, subboxIds }),
        onSuccess: ({ jobId }) => setJobId(jobId),
    });
};

/**
 * One page of open suggestions. The previous page stays on screen while the next loads.
 * Not refetched on focus: the review grid keeps a page as it was fetched while the user
 * works through it (applied and ignored tiles stay, marked), and only a page change or a
 * return to the screen reads the list again.
 */
export const useSuggestions = (query: SuggestionListQuery, enabled = true) => {
    const serverId = useCurrentServerId();
    return useQuery<SuggestionList>({
        enabled: Boolean(serverId) && enabled,
        placeholderData: (previous) => previous,
        queryFn: ({ signal }) =>
            PymixController.getSuggestions({ baseUrl: urlConfig.pymix, query, signal }),
        queryKey: queryKeys.artwork.suggestions(serverId, query),
        refetchOnWindowFocus: false,
    });
};

/**
 * An object URL for a candidate's cover, loaded through pymix's proxy (never from the
 * provider). null while loading or when pymix couldn't fetch it.
 */
export const useCandidateImageUrl = (
    suggestionId: null | number | undefined,
    index: null | number | undefined,
    size: 'full' | 'thumb' = 'thumb',
) => {
    const serverId = useCurrentServerId();
    const enabled =
        Boolean(serverId) &&
        suggestionId !== null &&
        suggestionId !== undefined &&
        index !== null &&
        index !== undefined;
    const blob = useQuery({
        enabled,
        gcTime: 10 * 60_000,
        queryFn: ({ signal }) =>
            PymixController.getSuggestionCandidateImage({
                baseUrl: urlConfig.pymix,
                index: index!,
                signal,
                size,
                suggestionId: suggestionId!,
            }),
        queryKey: queryKeys.artwork.candidateImage(serverId, suggestionId ?? -1, index ?? -1, size),
        retry: 1,
        staleTime: Infinity,
    });

    const [url, setUrl] = useState<null | string>(null);
    useEffect(() => {
        if (!blob.data) {
            setUrl(null);
            return undefined;
        }
        const objectUrl = URL.createObjectURL(blob.data);
        setUrl(objectUrl);
        return () => URL.revokeObjectURL(objectUrl);
    }, [blob.data]);

    return {
        failed: blob.isError || (blob.isSuccess && !blob.data),
        isLoading: blob.isLoading,
        url,
    };
};

/** Pick another candidate as the one Apply uses; the cached page is updated in place. */
export const usePatchSuggestion = () => {
    const serverId = useCurrentServerId();
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (args: { chosen: number; suggestionId: number }) =>
            PymixController.patchSuggestion({ baseUrl: urlConfig.pymix, ...args }),
        onSuccess: (updated) => replaceSuggestionInCache(queryClient, serverId, updated),
    });
};

export const replaceSuggestionInCache = (
    queryClient: QueryClient,
    serverId: string,
    updated: ArtworkSuggestion,
) => {
    queryClient.setQueriesData<SuggestionList>(
        { queryKey: queryKeys.artwork.suggestions(serverId) },
        (list) =>
            list && {
                ...list,
                items: list.items.map((item) => (item.id === updated.id ? updated : item)),
            },
    );
};

/**
 * After covers were written for these tracks: wait for Navidrome's rescan and bump their
 * cover URLs (artwork-refresh.ts), and drop the stale artwork info pymix gave for them.
 * `songs` maps subbox_id → the library song (useGridFixSongs); a track the library list
 * didn't return still gets its artwork info refetched, just no cover bump.
 */
export const refreshAfterArtworkWrites = (args: {
    queryClient: QueryClient;
    serverId: string;
    songs: Map<string, Song> | undefined;
    subboxIds: string[];
    version: string;
}) => {
    const { queryClient, serverId, songs, subboxIds, version } = args;
    for (const subboxId of subboxIds) {
        void queryClient.invalidateQueries({
            queryKey: queryKeys.artwork.track(serverId, subboxId),
        });
        void queryClient.invalidateQueries({
            queryKey: queryKeys.artwork.edits(serverId, subboxId),
        });
    }
    const targets = subboxIds
        .map((id) => songs?.get(id))
        .filter((song): song is Song => Boolean(song))
        .map((song) => ({ albumId: song.albumId, songId: song.id, updatedAt: song.updatedAt }));
    if (!targets.length) return;
    void refreshCoversAfterEdit({
        queryClient,
        serverId,
        targets,
        version: coverVersionFor(version),
    });
};

/**
 * The auto-apply setting (off by default): after a search, and after an import if pymix
 * does that, `high` matches are applied by themselves to tracks still without art.
 * Read from Health (which carries it) and written as a user setting.
 */
export const useArtworkAutoApply = () => {
    const serverId = useCurrentServerId();
    const queryClient = useQueryClient();
    const health = useLibraryHealth();
    const healthKey = queryKeys.artwork.health(serverId);

    const mutation = useMutation<UserSettings, Error, boolean, { previous: unknown }>({
        mutationFn: (on: boolean) =>
            PymixController.updateUserSettings({
                baseUrl: urlConfig.pymix,
                body: { artwork_auto_apply: on },
            }),
        onError: (_err, _on, context) => queryClient.setQueryData(healthKey, context?.previous),
        onMutate: async (on) => {
            await queryClient.cancelQueries({ queryKey: healthKey });
            const previous = queryClient.getQueryData(healthKey);
            queryClient.setQueryData<LibraryHealth | null>(healthKey, (h) =>
                h ? { ...h, auto_apply: on } : h,
            );
            return { previous };
        },
        onSuccess: (settings) => {
            queryClient.setQueryData(queryKeys.userSettings.root(serverId), settings);
            void queryClient.invalidateQueries({ queryKey: healthKey });
        },
    });

    return {
        enabled: Boolean(health.data?.auto_apply),
        isSaving: mutation.isPending,
        saveError: mutation.error,
        setEnabled: (on: boolean) => mutation.mutate(on),
    };
};
