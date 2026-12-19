import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ArtworkSource, PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { urlConfig } from '/@/renderer/config/url-config';
import {
    CoverRefreshTarget,
    coverVersionFor,
    refreshCoversAfterEdit,
} from '/@/renderer/features/metadata-edit/artwork-refresh';
import { useCurrentServerId } from '/@/renderer/store';
import { ArtworkInfo, EditsReverted, TrackArtworkWritten } from '/@/shared/api/pymix/pymix-types';
import { Song } from '/@/shared/types/domain-types';

// Subbox-only: one track's artwork, read and written through pymix (subbox-app#379,
// design-metadata-editing.md §4.3, §5.1). The image bytes on screen come from Navidrome
// as everywhere else, except right after an edit, when Navidrome hasn't rescanned yet:
// then the editor shows pymix's copy of the new image (`useArtworkBlobUrl`).

export const useTrackArtwork = (subboxId: null | string | undefined) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId && subboxId),
        queryFn: ({ signal }) =>
            PymixController.getTrackArtwork({
                baseUrl: urlConfig.pymix,
                signal,
                subboxId: subboxId!,
            }),
        queryKey: queryKeys.artwork.track(serverId, subboxId ?? ''),
    });
};

export const useTrackEdits = (subboxId: null | string | undefined, enabled = true) => {
    const serverId = useCurrentServerId();
    return useQuery({
        enabled: Boolean(serverId && subboxId) && enabled,
        queryFn: ({ signal }) =>
            PymixController.getTrackEdits({
                baseUrl: urlConfig.pymix,
                signal,
                subboxId: subboxId!,
            }),
        queryKey: queryKeys.artwork.edits(serverId, subboxId ?? ''),
    });
};

/**
 * An object URL for an image pymix holds, by hash; null while loading, or if pymix
 * doesn't have it (only images in this user's edit history are served).
 */
export const useArtworkBlobUrl = (sha256: null | string | undefined) => {
    const serverId = useCurrentServerId();
    const blob = useQuery({
        enabled: Boolean(serverId && sha256),
        gcTime: 5 * 60_000,
        queryFn: ({ signal }) =>
            PymixController.getArtworkBlob({ baseUrl: urlConfig.pymix, sha256: sha256!, signal }),
        queryKey: queryKeys.artwork.blob(serverId, sha256 ?? ''),
        retry: false,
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

    return { isLoading: blob.isLoading, missing: blob.isSuccess && !blob.data, url };
};

const refreshTarget = (song: Song): CoverRefreshTarget => ({
    albumId: song.albumId,
    songId: song.id,
    updatedAt: song.updatedAt,
});

/** Set, replace or remove one track's cover, and revert its edits. */
export const useArtworkEdit = (song: Song, subboxId: string) => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const trackKey = queryKeys.artwork.track(serverId, subboxId);
    const editsKey = queryKeys.artwork.edits(serverId, subboxId);

    const settle = (artwork: ArtworkInfo | null, wrote: boolean) => {
        if (artwork) queryClient.setQueryData(trackKey, artwork);
        else queryClient.invalidateQueries({ queryKey: trackKey });
        queryClient.invalidateQueries({ queryKey: editsKey });
        if (!wrote) return;
        void refreshCoversAfterEdit({
            queryClient,
            serverId,
            targets: [refreshTarget(song)],
            version: coverVersionFor(artwork?.sha256),
        });
    };

    const write = useMutation({
        mutationFn: (source: ArtworkSource): Promise<TrackArtworkWritten> =>
            PymixController.setTrackArtwork({ baseUrl: urlConfig.pymix, source, subboxId }),
        onSuccess: (data) => settle(data.artwork ?? null, data.result.outcome === 'written'),
    });

    const revert = useMutation({
        mutationFn: (editId: number): Promise<EditsReverted> =>
            PymixController.revertEdits({
                baseUrl: urlConfig.pymix,
                body: { edit_ids: [editId] },
            }),
        onSuccess: async (data) => {
            const reverted = data.results.some((r) => r.outcome === 'reverted');
            // The revert answer carries no ArtworkInfo: read it again for the new hash.
            const artwork = reverted
                ? await queryClient.fetchQuery({
                      queryFn: ({ signal }) =>
                          PymixController.getTrackArtwork({
                              baseUrl: urlConfig.pymix,
                              signal,
                              subboxId,
                          }),
                      queryKey: trackKey,
                      staleTime: 0,
                  })
                : null;
            settle(artwork, reverted);
        },
    });

    // Get Info's Find artwork (#380): apply one candidate of this track's suggestion.
    const applyCandidate = useMutation({
        mutationFn: (args: { candidateIndex: number; suggestionId: number }) =>
            PymixController.applySuggestions({
                baseUrl: urlConfig.pymix,
                items: [{ candidate_index: args.candidateIndex, suggestion_id: args.suggestionId }],
            }),
        onSuccess: async (data) => {
            const wrote = data.results.some((r) => r.outcome === 'written');
            // The apply answer carries no ArtworkInfo: read it again for the new hash.
            const artwork = await queryClient.fetchQuery({
                queryFn: ({ signal }) =>
                    PymixController.getTrackArtwork({
                        baseUrl: urlConfig.pymix,
                        signal,
                        subboxId,
                    }),
                queryKey: trackKey,
                staleTime: 0,
            });
            settle(artwork, wrote);
            void queryClient.invalidateQueries({ queryKey: queryKeys.artwork.health(serverId) });
        },
    });

    return { applyCandidate, revert, write };
};
