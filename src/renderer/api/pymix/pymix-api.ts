import { initClient, initContract } from '@ts-rest/core';
import axios, {
    AxiosError,
    AxiosProgressEvent,
    AxiosResponse,
    isAxiosError,
    Method,
    ResponseType,
} from 'axios';
import qs from 'qs';
import { z } from 'zod';

import i18n from '/@/i18n/i18n';
import { authenticationFailure } from '/@/renderer/api/utils';
import { urlConfig } from '/@/renderer/config/url-config';
import { useAuthStore } from '/@/renderer/store';
import { credentialStore } from '/@/renderer/utils/credential-store';
import { pymixType } from '/@/shared/api/pymix/pymix-types';
import { resultWithHeaders } from '/@/shared/api/utils';

const c = initContract();

// Artwork and edit-history routes (subbox-app#379, pymix#389; design-metadata-editing.md
// §4.3). Every artwork call the client makes is declared here and wrapped in
// PymixController, so a change to the pymix contract is a change in these two places.
const artworkErrorResponses = {
    404: resultWithHeaders(pymixType._response.error),
    413: resultWithHeaders(pymixType._response.error),
    422: resultWithHeaders(pymixType._response.error),
    500: resultWithHeaders(pymixType._response.error),
};

// Each refusal has its own status and a code in `detail` (PymixBillingError).
const billingErrorResponses = {
    400: resultWithHeaders(pymixType._response.error),
    402: resultWithHeaders(pymixType._response.error),
    404: resultWithHeaders(pymixType._response.error),
    409: resultWithHeaders(pymixType._response.error),
    500: resultWithHeaders(pymixType._response.error),
    502: resultWithHeaders(pymixType._response.error),
    503: resultWithHeaders(pymixType._response.error),
};

export const contract = c.router({
    addUploadJobTracks: {
        body: pymixType._parameters.uploadJobTracks,
        method: 'POST',
        path: 'uploads/:uploadId/tracks',
        responses: {
            200: resultWithHeaders(z.object({ added: z.number() })),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    // --- Artwork search and suggestions (subbox-app#380, pymix#383) ---
    applySuggestions: {
        body: pymixType._parameters.applySuggestions,
        method: 'POST',
        path: 'suggestions/apply',
        responses: {
            200: resultWithHeaders(pymixType._response.suggestionsApplied),
            ...artworkErrorResponses,
        },
    },
    billingChange: {
        body: pymixType._parameters.billingSize,
        method: 'POST',
        path: 'billing/change',
        responses: {
            200: resultWithHeaders(pymixType._response.billingChange),
            ...billingErrorResponses,
        },
    },
    billingCheckout: {
        body: pymixType._parameters.billingSize,
        method: 'POST',
        path: 'billing/checkout',
        responses: {
            200: resultWithHeaders(pymixType._response.billingUrl),
            ...billingErrorResponses,
        },
    },
    billingPlan: {
        method: 'GET',
        path: 'billing/plan',
        responses: {
            200: resultWithHeaders(pymixType._response.billingPlan),
            ...billingErrorResponses,
        },
    },
    billingPortal: {
        body: null,
        method: 'POST',
        path: 'billing/portal',
        responses: {
            200: resultWithHeaders(pymixType._response.billingUrl),
            ...billingErrorResponses,
        },
    },
    billingPreview: {
        body: pymixType._parameters.billingSize,
        method: 'POST',
        path: 'billing/preview',
        responses: {
            200: resultWithHeaders(pymixType._response.billingPreview),
            ...billingErrorResponses,
        },
    },
    countSiteEvent: {
        body: pymixType._parameters.siteEvent,
        method: 'POST',
        path: 'site/event',
        responses: { 204: resultWithHeaders(z.unknown()) },
    },
    create: {
        body: pymixType._parameters.create,
        method: 'POST',
        path: 'user/create',
        responses: {
            200: resultWithHeaders(pymixType._response.create),
            // Each refusal has its own status; `createFailure` turns it into a reason.
            400: resultWithHeaders(pymixType._response.error),
            403: resultWithHeaders(pymixType._response.error),
            409: resultWithHeaders(pymixType._response.error),
            422: resultWithHeaders(pymixType._response.error),
            429: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
            503: resultWithHeaders(pymixType._response.error),
        },
    },
    // --- Subbox over MCP: the user's AI agents (subbox-workspace design-mcp.md) ---
    createAgentToken: {
        body: pymixType._parameters.createAgentToken,
        method: 'POST',
        path: 'user/agent-tokens',
        responses: {
            201: resultWithHeaders(pymixType._response.agentTokenCreated),
            409: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    createPlaylistFolder: {
        body: pymixType._parameters.createPlaylistFolder,
        method: 'POST',
        path: 'playlists/folders',
        responses: {
            200: resultWithHeaders(pymixType._response.playlistNodeWritten),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    createPlaylistInFolder: {
        body: pymixType._parameters.createPlaylistInFolder,
        method: 'POST',
        path: 'playlists',
        responses: {
            200: resultWithHeaders(pymixType._response.playlistNodeWritten),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    // --- Auto-cue recipes (subbox-workspace docs/design-auto-cues.md) ---
    createRecipe: {
        body: pymixType._parameters.recipe,
        method: 'POST',
        path: 'recipes',
        responses: {
            201: resultWithHeaders(pymixType._response.recipe),
            403: resultWithHeaders(pymixType._response.error),
            ...artworkErrorResponses,
        },
    },
    createUploadJob: {
        body: pymixType._parameters.createUploadJob,
        method: 'POST',
        path: 'uploads',
        responses: {
            200: resultWithHeaders(pymixType._response.uploadJobCreated),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    deleteDuplicates: {
        body: null,
        method: 'DELETE',
        path: 'beets/duplicates',
        responses: {
            200: resultWithHeaders(pymixType._response.deleteDuplicates),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    deletePlaylistNodes: {
        body: pymixType._parameters.deletePlaylistNodes,
        method: 'POST',
        path: 'playlists/nodes/delete',
        responses: {
            200: resultWithHeaders(pymixType._response.playlistNodesDeleted),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    deleteRecipe: {
        body: null,
        method: 'DELETE',
        path: 'recipes/:recipeId',
        responses: {
            204: resultWithHeaders(z.unknown()),
            403: resultWithHeaders(pymixType._response.error),
            ...artworkErrorResponses,
        },
    },
    deleteSong: {
        body: pymixType._parameters.deleteSong,
        method: 'DELETE',
        path: 'track',
        responses: {
            200: resultWithHeaders(pymixType._response.deleteSong),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    deleteTrackArtwork: {
        body: null,
        method: 'DELETE',
        path: 'track/:subboxId/artwork',
        responses: {
            200: resultWithHeaders(pymixType._response.trackArtworkWritten),
            ...artworkErrorResponses,
        },
    },
    // Streams a file /sync/playlists or /rekordbox/export already wrote to the
    // (session-resolved) user's downloads dir, using the pymix session cookie
    // instead of a separate filebrowser credential — see issue #66: the `demo`
    // account's filebrowser token is scoped to its own (unrelated) account, so a
    // direct filebrowser fetch 404s even though require_reader correctly proxies
    // demo's pymix reads to demoadmin.
    download: {
        method: 'GET',
        path: 'sync/download/:filename',
        // `cache_bust` is a client-side concern, not a server one — see the note on
        // downloadParameters: the url is identical for every user and every export, so
        // a cache in front of pymix can serve a stale (or foreign) file.
        query: pymixType._parameters.download,
        responses: {
            200: resultWithHeaders(pymixType._response.download),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    emptyTrash: {
        body: null,
        method: 'DELETE',
        path: 'trash',
        responses: {
            200: resultWithHeaders(pymixType._response.trashPurged),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getAgentChanges: {
        method: 'GET',
        path: 'user/agent-changes',
        responses: {
            200: resultWithHeaders(pymixType._response.agentChanges),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getAgentTokens: {
        method: 'GET',
        path: 'user/agent-tokens',
        responses: {
            200: resultWithHeaders(pymixType._response.agentTokens),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    // The bytes of an image this user's edit history references (for History thumbnails
    // and for showing a just-written cover before Navidrome has rescanned).
    getArtworkBlob: {
        method: 'GET',
        path: 'artwork/blob/:sha256',
        responses: {
            200: resultWithHeaders(z.any()),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getArtworkSearchJob: {
        method: 'GET',
        path: 'artwork/search/jobs/:jobId',
        responses: {
            200: resultWithHeaders(pymixType._response.artworkSearchJob),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    // Unauthenticated, like inviteRequest: the oldest supported client is something a
    // client must learn even when its login is what's broken.
    getClientPolicy: {
        method: 'GET',
        path: 'client/policy',
        responses: {
            200: resultWithHeaders(pymixType._response.clientPolicy),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getDjSummary: {
        body: pymixType._parameters.djSummary,
        method: 'POST',
        path: 'tracks/dj/summary',
        responses: {
            200: resultWithHeaders(pymixType._response.djSummary),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getGridCorrections: {
        method: 'GET',
        path: 'analysis/corrections',
        responses: {
            200: resultWithHeaders(pymixType._response.gridCorrections),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getLibraryHealth: {
        method: 'GET',
        path: 'library/health',
        responses: {
            200: resultWithHeaders(pymixType._response.libraryHealth),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getLibrarySize: {
        method: 'GET',
        path: 'user/library_size',
        responses: {
            200: resultWithHeaders(pymixType._response.librarySize),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getPlaylistTree: {
        method: 'GET',
        path: 'playlists/tree',
        responses: {
            200: resultWithHeaders(pymixType._response.playlistTree),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getRecipeJob: {
        method: 'GET',
        path: 'recipes/jobs/:jobId',
        responses: {
            200: resultWithHeaders(pymixType._response.recipeJob),
            403: resultWithHeaders(pymixType._response.error),
            ...artworkErrorResponses,
        },
    },
    getRecipeRuns: {
        method: 'GET',
        path: 'recipes/runs',
        responses: {
            200: resultWithHeaders(pymixType._response.recipeRuns),
            ...artworkErrorResponses,
        },
    },
    getRecipes: {
        method: 'GET',
        path: 'recipes',
        responses: {
            200: resultWithHeaders(pymixType._response.recipeList),
            403: resultWithHeaders(pymixType._response.error),
            ...artworkErrorResponses,
        },
    },
    getSignupStatus: {
        method: 'GET',
        path: 'signup/status',
        responses: {
            200: resultWithHeaders(pymixType._response.signupStatus),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    // Candidate covers come only through this proxy, never from the providers' CDNs:
    // the app's CSP, and the user's IP isn't shown to Deezer/iTunes/the CAA.
    getSuggestionCandidateImage: {
        method: 'GET',
        path: 'suggestions/:suggestionId/candidates/:index/image',
        query: z.object({ size: z.enum(['thumb', 'full']).optional() }),
        responses: {
            200: resultWithHeaders(z.any()),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getSuggestions: {
        method: 'GET',
        path: 'suggestions',
        query: pymixType._parameters.suggestionList,
        responses: {
            200: resultWithHeaders(pymixType._response.suggestionList),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getTrackArtwork: {
        method: 'GET',
        path: 'track/:subboxId/artwork',
        responses: {
            200: resultWithHeaders(pymixType._response.artworkInfo),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getTrackDj: {
        method: 'GET',
        path: 'track/:subboxId/dj',
        responses: {
            200: resultWithHeaders(pymixType._response.djTrack),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getTrackDjHistory: {
        method: 'GET',
        path: 'track/:subboxId/dj/history',
        responses: {
            200: resultWithHeaders(pymixType._response.djHistory),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getTrackEdits: {
        method: 'GET',
        path: 'track/:subboxId/edits',
        responses: {
            200: resultWithHeaders(pymixType._response.trackEdits),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getTrash: {
        method: 'GET',
        path: 'trash',
        responses: {
            200: resultWithHeaders(pymixType._response.trashList),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getUploadJob: {
        method: 'GET',
        path: 'uploads/:uploadId',
        responses: {
            200: resultWithHeaders(pymixType._response.uploadJob),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getUploadJobs: {
        method: 'GET',
        path: 'uploads',
        query: z.object({ limit: z.number().optional() }),
        responses: {
            200: resultWithHeaders(pymixType._response.uploadJobList),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getUserPlan: {
        method: 'GET',
        path: 'user/plan',
        responses: {
            200: resultWithHeaders(pymixType._response.userPlan),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    getUserSettings: {
        method: 'GET',
        path: 'user/settings',
        responses: {
            200: resultWithHeaders(pymixType._response.userSettings),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    ignoreSuggestions: {
        body: pymixType._parameters.suggestionIds,
        method: 'POST',
        path: 'suggestions/ignore',
        responses: {
            200: resultWithHeaders(pymixType._response.suggestionsIgnored),
            ...artworkErrorResponses,
        },
    },
    import: {
        body: pymixType._parameters.import,
        method: 'POST',
        path: 'beets/import',
        responses: {
            200: resultWithHeaders(pymixType._response.importJob),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    importProgress: {
        method: 'GET',
        path: 'beets/import/progress',
        query: pymixType._parameters.importProgress,
        responses: {
            200: resultWithHeaders(pymixType._response.beetsImportProgress),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    // Unauthenticated: the caller is a prospective user with no session cookie, so this
    // is the one contract entry that can't 401 — and must not, or the reauth interceptor
    // below would try to refresh a session that never existed. 400 is the server's flat
    // "we couldn't use that" (bad email / unknown dj_software); 429 is the per-IP cap.
    inviteRequest: {
        body: pymixType._parameters.inviteRequest,
        method: 'POST',
        path: 'invite-request',
        responses: {
            200: resultWithHeaders(pymixType._response.inviteRequest),
            400: resultWithHeaders(pymixType._response.error),
            429: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    keepGridCorrections: {
        body: pymixType._parameters.gridCorrectionsAction,
        method: 'POST',
        path: 'analysis/corrections/keep',
        responses: {
            200: resultWithHeaders(pymixType._response.gridCorrectionsAction),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    login: {
        body: pymixType._parameters.login,
        method: 'POST',
        path: 'user/login',
        responses: {
            200: resultWithHeaders(pymixType._response.login),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    logout: {
        body: c.noBody(),
        method: 'POST',
        path: 'user/logout',
        responses: {
            200: resultWithHeaders(pymixType._response.logout),
        },
    },
    matchTracks: {
        body: pymixType._parameters.matchTracks,
        method: 'POST',
        path: 'sync/match_tracks',
        responses: {
            200: resultWithHeaders(pymixType._response.matchTracks),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    patchSuggestion: {
        body: pymixType._parameters.patchSuggestion,
        method: 'PATCH',
        path: 'suggestions/:suggestionId',
        responses: {
            200: resultWithHeaders(pymixType._response.artworkSuggestion),
            ...artworkErrorResponses,
        },
    },
    patchTrackDj: {
        body: pymixType._parameters.djPatch,
        method: 'PATCH',
        path: 'track/:subboxId/dj',
        responses: {
            200: resultWithHeaders(pymixType._response.djTrack),
            409: resultWithHeaders(pymixType._response.djConflict),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    previewRecipe: {
        body: pymixType._parameters.recipePreview,
        method: 'POST',
        path: 'recipes/preview',
        responses: {
            200: resultWithHeaders(pymixType._response.recipePreview),
            403: resultWithHeaders(pymixType._response.error),
            ...artworkErrorResponses,
        },
    },
    purgeTrashBatch: {
        body: null,
        method: 'DELETE',
        path: 'trash/:id',
        responses: {
            200: resultWithHeaders(pymixType._response.trashPurged),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    rbDownload: {
        body: pymixType._parameters.exportJob,
        method: 'POST',
        path: 'rekordbox/export',
        responses: {
            200: resultWithHeaders(pymixType._response.exportJob),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    rbImport: {
        body: pymixType._parameters.rbImport,
        method: 'POST',
        path: 'rekordbox/import',
        responses: {
            200: resultWithHeaders(pymixType._response.importJob),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    reopenSuggestions: {
        body: pymixType._parameters.suggestionIds,
        method: 'POST',
        path: 'suggestions/reopen',
        responses: {
            200: resultWithHeaders(pymixType._response.suggestionsReopened),
            ...artworkErrorResponses,
        },
    },
    requestFullAccess: {
        body: pymixType._parameters.fullAccessRequest,
        method: 'POST',
        path: 'user/full-access-request',
        responses: {
            200: resultWithHeaders(pymixType._response.userPlan),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    restoreTrashBatch: {
        body: null,
        method: 'POST',
        path: 'trash/:id/restore',
        responses: {
            200: resultWithHeaders(pymixType._response.trashRestored),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    revertEdits: {
        body: pymixType._parameters.revertEdits,
        method: 'POST',
        path: 'edits/revert',
        responses: {
            200: resultWithHeaders(pymixType._response.editsReverted),
            ...artworkErrorResponses,
        },
    },
    revertGridCorrections: {
        body: pymixType._parameters.gridCorrectionsAction,
        method: 'POST',
        path: 'analysis/corrections/revert',
        responses: {
            200: resultWithHeaders(pymixType._response.gridCorrectionsAction),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    revertTrackDj: {
        body: pymixType._parameters.djRevert,
        method: 'POST',
        path: 'track/:subboxId/dj/revert',
        responses: {
            200: resultWithHeaders(pymixType._response.djTrack),
            409: resultWithHeaders(pymixType._response.djConflict),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    revokeAgentToken: {
        body: null,
        method: 'DELETE',
        path: 'user/agent-tokens/:tokenId',
        responses: {
            200: resultWithHeaders(z.object({ revoked: z.string() })),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    runRecipe: {
        body: pymixType._parameters.recipeRun,
        method: 'POST',
        path: 'recipes/:recipeId/runs',
        responses: {
            202: resultWithHeaders(pymixType._response.recipeRunStarted),
            403: resultWithHeaders(pymixType._response.error),
            409: resultWithHeaders(pymixType._response.artworkSearchConflict),
            ...artworkErrorResponses,
        },
    },
    searchTrackArtwork: {
        body: null,
        method: 'POST',
        path: 'track/:subboxId/artwork/search',
        responses: {
            200: resultWithHeaders(pymixType._response.artworkSuggestion),
            ...artworkErrorResponses,
            // Every artwork provider failed.
            502: resultWithHeaders(pymixType._response.error),
        },
    },
    seratoExport: {
        body: pymixType._parameters.seratoExport,
        method: 'POST',
        path: 'serato/export',
        responses: {
            200: resultWithHeaders(pymixType._response.seratoExport),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    seratoImport: {
        body: pymixType._parameters.seratoImport,
        method: 'POST',
        path: 'serato/import',
        responses: {
            200: resultWithHeaders(pymixType._response.importJob),
            403: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    // multipart: `file` or `url` (exactly one).
    setTrackArtwork: {
        body: c.type<FormData>(),
        contentType: 'multipart/form-data',
        method: 'PUT',
        path: 'track/:subboxId/artwork',
        responses: {
            200: resultWithHeaders(pymixType._response.trackArtworkWritten),
            ...artworkErrorResponses,
        },
    },
    // multipart: repeated `subbox_ids` (≤ 500), plus one of `file`, `url`, `action=remove`.
    setTracksArtwork: {
        body: c.type<FormData>(),
        contentType: 'multipart/form-data',
        method: 'POST',
        path: 'tracks/artwork',
        responses: {
            200: resultWithHeaders(pymixType._response.tracksArtworkWritten),
            ...artworkErrorResponses,
        },
    },
    startArtworkSearch: {
        body: pymixType._parameters.artworkSearch,
        method: 'POST',
        path: 'artwork/search',
        responses: {
            202: resultWithHeaders(pymixType._response.artworkSearchStarted),
            404: resultWithHeaders(pymixType._response.error),
            409: resultWithHeaders(pymixType._response.artworkSearchConflict),
            422: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    storageCheck: {
        method: 'GET',
        path: 'user/storage_check',
        query: pymixType._parameters.storageCheck,
        responses: {
            200: resultWithHeaders(pymixType._response.storageCheck),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    sync: {
        body: pymixType._parameters.sync,
        method: 'POST',
        path: 'sync',
        responses: {
            200: resultWithHeaders(pymixType._response.sync),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    syncPlan: {
        body: pymixType._parameters.syncPlan,
        method: 'POST',
        path: 'sync/plan',
        responses: {
            200: resultWithHeaders(pymixType._response.syncPlan),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    syncPlaylists: {
        body: pymixType._parameters.syncPlaylists,
        method: 'POST',
        path: 'sync/playlists',
        responses: {
            200: resultWithHeaders(pymixType._response.syncPlaylists),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    syncTracks: {
        body: pymixType._parameters.syncTracks,
        method: 'POST',
        path: 'sync',
        responses: {
            200: resultWithHeaders(pymixType._response.syncTracks),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    trashRestoreProgress: {
        method: 'GET',
        path: 'trash/restore/progress',
        query: pymixType._parameters.trashRestoreProgress,
        responses: {
            200: resultWithHeaders(pymixType._response.trashRestoreProgress),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    undoAgentChange: {
        body: null,
        method: 'POST',
        path: 'user/agent-changes/:changeId/undo',
        responses: {
            200: resultWithHeaders(z.object({ change_id: z.string() })),
            409: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    undoRecipeRun: {
        body: null,
        method: 'POST',
        path: 'recipes/runs/:runId/undo',
        responses: {
            202: resultWithHeaders(pymixType._response.recipeRunStarted),
            403: resultWithHeaders(pymixType._response.error),
            409: resultWithHeaders(pymixType._response.artworkSearchConflict),
            ...artworkErrorResponses,
        },
    },
    updatePlaylistNode: {
        body: pymixType._parameters.updatePlaylistNode,
        method: 'PATCH',
        path: 'playlists/nodes/:id',
        responses: {
            200: resultWithHeaders(pymixType._response.playlistNodeWritten),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    updateRecipe: {
        body: pymixType._parameters.recipe,
        method: 'PUT',
        path: 'recipes/:recipeId',
        responses: {
            200: resultWithHeaders(pymixType._response.recipe),
            403: resultWithHeaders(pymixType._response.error),
            ...artworkErrorResponses,
        },
    },
    updateUploadJob: {
        body: pymixType._parameters.updateUploadJob,
        method: 'PATCH',
        path: 'uploads/:uploadId',
        responses: {
            200: resultWithHeaders(z.object({ ok: z.boolean() })),
            404: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    updateUserSettings: {
        body: pymixType._parameters.updateUserSettings,
        method: 'PUT',
        path: 'user/settings',
        responses: {
            200: resultWithHeaders(pymixType._response.userSettings),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    validateToken: {
        method: 'GET',
        path: 'user/is_valid_token',
        query: pymixType._parameters.isValidToken,
        responses: {
            200: resultWithHeaders(pymixType._response.isValidToken),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistBulkCreate: {
        body: pymixType._parameters.wishlistBulkCreate,
        method: 'POST',
        path: 'wishlist/bulk',
        responses: {
            200: resultWithHeaders(pymixType._response.wishlistBulkCreateResponse),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistCreate: {
        body: pymixType._parameters.wishlistCreate,
        method: 'POST',
        path: 'wishlist',
        responses: {
            200: resultWithHeaders(pymixType._response.wishlistItemResponse),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistDelete: {
        method: 'DELETE',
        path: 'wishlist/:id',
        responses: {
            200: resultWithHeaders(pymixType._response.wishlistDeleteResponse),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistList: {
        method: 'GET',
        path: 'wishlist',
        responses: {
            200: resultWithHeaders(pymixType._response.wishlistList),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistMatchMetadata: {
        body: pymixType._parameters.wishlistMatchMetadata,
        method: 'POST',
        path: 'wishlist/match-metadata',
        responses: {
            200: resultWithHeaders(pymixType._response.matchMetadataResponse),
            400: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistMatchYoutube: {
        body: null,
        method: 'POST',
        path: 'wishlist/:id/match-youtube',
        responses: {
            200: resultWithHeaders(pymixType._response.matchYoutubeResponse),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistParseLink: {
        body: pymixType._parameters.wishlistParseLink,
        method: 'POST',
        path: 'wishlist/parse-link',
        responses: {
            200: resultWithHeaders(pymixType._response.parseLinkResponse),
            400: resultWithHeaders(pymixType._response.error),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistSetSheet: {
        body: pymixType._parameters.wishlistSetSheet,
        method: 'PATCH',
        path: 'wishlist/sheet',
        responses: {
            200: resultWithHeaders(pymixType._response.wishlistSetSheetResponse),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistSheetStatus: {
        method: 'GET',
        path: 'wishlist/sheet/status',
        responses: {
            200: resultWithHeaders(pymixType._response.wishlistSheetStatusResponse),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
    wishlistUpdate: {
        body: pymixType._parameters.wishlistUpdate,
        method: 'PATCH',
        path: 'wishlist/:id',
        responses: {
            200: resultWithHeaders(pymixType._response.wishlistItemResponse),
            500: resultWithHeaders(pymixType._response.error),
        },
    },
});

const axiosClient = axios.create({ withCredentials: true });

axiosClient.defaults.paramsSerializer = (params) => {
    return qs.stringify(params, { arrayFormat: 'repeat' });
};

const parsePath = (fullPath: string) => {
    const [path, params] = fullPath.split('?');
    const parsedParams = qs.parse(params);

    const newParams: Record<string, unknown> = {};
    Object.keys(parsedParams).forEach((key) => {
        const isIndexedArrayObject =
            typeof parsedParams[key] === 'object' &&
            Object.keys(parsedParams[key] || {}).includes('0');

        if (!isIndexedArrayObject) {
            newParams[key] = parsedParams[key];
        } else {
            newParams[key] = Object.values(parsedParams[key] || {});
        }
    });

    return { params: newParams, path };
};

// pymix authenticates via the httponly `session_id` cookie set by `/user/login`, and
// 401s when that session lapses or never made it onto the request. Mirror the
// navidrome/filebrowser reauth flow: on such an auth failure, silently log back in to
// refresh the cookie and replay the request once. Deduped so concurrent failures
// trigger a single login.
let pymixReauthPromise: null | Promise<boolean> = null;

const reauthenticatePymix = (): Promise<boolean> => {
    if (!pymixReauthPromise) {
        pymixReauthPromise = (async () => {
            const currentServer = useAuthStore.getState().currentServer;

            if (!currentServer?.savePassword) {
                return false;
            }

            const password = await credentialStore.get(currentServer.id);
            if (!password) {
                return false;
            }

            // Use plain axios (not axiosClient) so the login itself can't recurse
            // back through this interceptor. withCredentials lets the refreshed
            // session_id cookie land in the shared cookie jar.
            await axios.post(
                `${urlConfig.pymix}/user/login`,
                { password, username: currentServer.username },
                { withCredentials: true },
            );

            return true;
        })().finally(() => {
            pymixReauthPromise = null;
        });
    }

    return pymixReauthPromise;
};

// pymix resolves every user-scoped endpoint through one dependency that 401s when the
// session cookie is missing, unknown or expired, so 401 is the whole contract. The
// 400/404 shapes below predate that and are kept only so a client running against an
// older pymix still reauths instead of logging the user out.
const isPymixAuthError = (status?: number, data?: unknown): boolean => {
    if (status === 401) return true;
    const detail =
        typeof (data as { detail?: unknown })?.detail === 'string'
            ? ((data as { detail: string }).detail.toLowerCase() as string)
            : '';
    if (status === 400 && detail.includes('session id to identify user')) return true;
    if (status === 404 && detail === 'user not found') return true;
    return false;
};

axiosClient.interceptors.response.use(
    (response) => response,
    async (error) => {
        if (isAxiosError(error) && error.code === 'ERR_NETWORK') {
            throw new Error(
                i18n.t('error.networkError', { postProcess: 'sentenceCase' }) as string,
            );
        }

        const config = error.config as
            | (typeof error.config & { _pymixRetried?: boolean })
            | undefined;
        const status = error.response?.status;
        const isLoginRequest = config?.url?.includes('user/login');

        if (
            config &&
            !config._pymixRetried &&
            !isLoginRequest &&
            isPymixAuthError(status, error.response?.data)
        ) {
            let reauthed = false;
            try {
                reauthed = await reauthenticatePymix();
            } catch {
                // fall through to the logout path below
            }

            if (reauthed) {
                config._pymixRetried = true;
                return axiosClient.request(config);
            }

            // The pymix session lapsed and we couldn't silently refresh it — no saved
            // password to re-login with (e.g. on web, sessionStorage was cleared when
            // the tab closed even though the persisted auth store restored the server).
            // Log the user out so they re-authenticate cleanly instead of being stuck
            // on silent 401s. authenticationFailure no-ops once the server is cleared,
            // so concurrent failures don't stack toasts.
            authenticationFailure(useAuthStore.getState().currentServer);
        }

        return Promise.reject(error);
    },
);

/**
 * A POST whose failure keeps its HTTP status, which the client below drops: the beats run
 * (shared/beats/upload-beats.ts, whose routes and bodies the desktop's main process shares) stops
 * for good on a 404 from an older pymix.
 */
export const pymixPost = async (path: string, body: unknown, timeout = 60_000) =>
    (await axiosClient.post(`${urlConfig.pymix}${path}`, body, { timeout })).data;

export const pymixApiClient = (args: {
    baseUrl: string;
    onDownloadProgress?: (event: AxiosProgressEvent) => void;
    responseType?: ResponseType;
    signal?: AbortSignal;
    token?: string;
}) => {
    const { baseUrl, onDownloadProgress, responseType, signal, token } = args;

    return initClient(contract, {
        api: async ({ body, headers, method, path }) => {
            const { params, path: api } = parsePath(path);

            // A multipart body must not carry the JSON base header: dropping it lets the
            // browser set `multipart/form-data` with its boundary.
            const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
            const requestHeaders: Record<string, string> = { ...headers };
            if (isFormData) {
                for (const key of Object.keys(requestHeaders)) {
                    if (key.toLowerCase() === 'content-type') delete requestHeaders[key];
                }
            }

            try {
                const result = await axiosClient.request({
                    data: body,
                    headers: {
                        ...requestHeaders,
                        ...(token && { Authorization: `Bearer ${token}` }),
                    },
                    method: method as Method,
                    onDownloadProgress,
                    params,
                    responseType: responseType || 'json',
                    signal,
                    url: `${baseUrl}/${api}`,
                });

                return {
                    body: { data: result.data, headers: result.headers },
                    headers: result.headers as any,
                    status: result.status,
                };
            } catch (e: any | AxiosError | Error) {
                if (isAxiosError(e)) {
                    const error = e as AxiosError;
                    const response = error.response as AxiosResponse;
                    return {
                        body: { data: response?.data, headers: response?.headers },
                        headers: response?.headers as any,
                        status: response?.status,
                    };
                }
                throw e;
            }
        },
        baseHeaders: {
            'Content-Type': 'application/json',
        },
        baseUrl: '',
        jsonQuery: false,
    });
};
