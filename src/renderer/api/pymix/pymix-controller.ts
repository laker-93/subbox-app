import { z } from 'zod';

import { pymixApiClient } from '/@/renderer/api/pymix/pymix-api';
import { type CreateFailure, createFailure } from '/@/renderer/features/pymix/utils/create-account';
import { type LoginFailure, loginFailure } from '/@/renderer/features/pymix/utils/login-failure';
import {
    AgentChange,
    AgentTokenCreated,
    AgentTokens,
    ArtworkInfo,
    ArtworkSearchJob,
    ArtworkSearchSummary,
    ArtworkSuggestion,
    BillingPlan,
    BillingPreview,
    DjHistory,
    DjPatch,
    DjSummary,
    DjTrack,
    EditsReverted,
    FileEdit,
    FullAccessRequest,
    GridCorrections,
    LibraryHealth,
    PlaylistTree,
    pymixType,
    Recipe,
    RecipeBody,
    RecipeExisting,
    RecipeJob,
    RecipeList,
    RecipePreviewTrack,
    RecipeRun,
    RevertEditsBody,
    SuggestionList,
    SuggestionListQuery,
    SuggestionsApplied,
    TrackArtworkWritten,
    TracksArtworkWritten,
    UpdatePlaylistNodeBody,
    UploadJob,
    UserPlan,
    UserSettings,
} from '/@/shared/api/pymix/pymix-types';

type CreateArgs = {
    body: z.infer<typeof pymixType._parameters.create>;
};

type DeleteSongArgs = {
    body: z.infer<typeof pymixType._parameters.deleteSong>;
};

type DownloadFileArgs = {
    filename: string;
    onProgress?: (bytesDone: number, bytesTotal: number | undefined) => void;
    responseType?: 'arraybuffer' | 'blob' | 'document' | 'json' | 'stream' | 'text';
};

type ImportArgs = {
    body: z.infer<typeof pymixType._parameters.import>;
};

type ImportProgressArgs = {
    query: z.infer<typeof pymixType._parameters.importProgress>;
};

type InviteRequestArgs = {
    body: z.infer<typeof pymixType._parameters.inviteRequest>;
};

/**
 * Thrown when pymix refuses a write because the caller can't upload — today that means
 * the public `demo` login hitting `require_uploader`.
 *
 * A distinct type rather than a message match: the UI's job here is to say "locked", not
 * "broken", and a generic Error would leave every call site guessing from a string.
 */
export class PymixUploadForbiddenError extends Error {
    constructor(action: string) {
        super(`This account cannot ${action}`);
        this.name = 'PymixUploadForbiddenError';
    }
}

export const isUploadForbidden = (err: unknown): boolean =>
    err instanceof PymixUploadForbiddenError;

export type DjWriteResult =
    | { conflict: false; track: DjTrack }
    | { conflict: true; current: DjTrack };

/** Why an invite request failed, so the form can say something useful about each case. */
export type InviteRequestFailure = 'failed' | 'invalid' | 'rateLimited';

type LoginArgs = {
    body: z.infer<typeof pymixType._parameters.login>;
};

type MatchTracksArgs = {
    body: z.infer<typeof pymixType._parameters.matchTracks>;
};

type PymixClientArgs = {
    baseUrl: string;
    signal?: AbortSignal;
    token?: string;
};

type RbDownloadArgs = {
    body: z.infer<typeof pymixType._parameters.exportJob>;
};

type RbImportArgs = {
    body: z.infer<typeof pymixType._parameters.rbImport>;
};

type SeratoExportArgs = {
    body: z.infer<typeof pymixType._parameters.seratoExport>;
};

type SeratoImportArgs = {
    body: z.infer<typeof pymixType._parameters.seratoImport>;
};

type StorageCheckArgs = {
    query: z.infer<typeof pymixType._parameters.storageCheck>;
};

type SyncArgs = {
    body: z.infer<typeof pymixType._parameters.sync>;
};

type SyncPlanArgs = {
    body: z.infer<typeof pymixType._parameters.syncPlan>;
};

type SyncPlaylistsArgs = {
    body: z.infer<typeof pymixType._parameters.syncPlaylists>;
};

type SyncTracksArgs = {
    body: z.infer<typeof pymixType._parameters.syncTracks>;
};

type ValidateTokenArgs = {
    query: z.infer<typeof pymixType._parameters.isValidToken>;
};

type WishlistBulkCreateArgs = {
    body: z.infer<typeof pymixType._parameters.wishlistBulkCreate>;
};

type WishlistCreateArgs = {
    body: z.infer<typeof pymixType._parameters.wishlistCreate>;
};

type WishlistDeleteArgs = {
    params: { id: string };
};

type WishlistMatchMetadataArgs = {
    body: z.infer<typeof pymixType._parameters.wishlistMatchMetadata>;
};

type WishlistMatchYoutubeArgs = {
    params: { id: string };
};

type WishlistParseLinkArgs = {
    body: z.infer<typeof pymixType._parameters.wishlistParseLink>;
};

type WishlistSetSheetArgs = {
    body: z.infer<typeof pymixType._parameters.wishlistSetSheet>;
};

type WishlistUpdateArgs = {
    body: z.infer<typeof pymixType._parameters.wishlistUpdate>;
};

export class PymixCreateError extends Error {
    readonly reason: CreateFailure;

    constructor(reason: CreateFailure) {
        super(`Create account failed: ${reason}`);
        this.name = 'PymixCreateError';
        this.reason = reason;
    }
}

export class PymixInviteRequestError extends Error {
    readonly reason: InviteRequestFailure;

    constructor(reason: InviteRequestFailure) {
        super(`Invite request failed: ${reason}`);
        this.name = 'PymixInviteRequestError';
        this.reason = reason;
    }
}

export class PymixLoginError extends Error {
    readonly reason: LoginFailure;

    constructor(reason: LoginFailure) {
        super('Failed to login');
        this.name = 'PymixLoginError';
        this.reason = reason;
    }
}

const djWriteResult = (res: { body: unknown; status: number }, fallback: string): DjWriteResult => {
    const data = (res.body as null | { data?: unknown })?.data;
    if (res.status === 200) return { conflict: false, track: data as DjTrack };
    if (res.status === 409)
        return { conflict: true, current: (data as { current: DjTrack }).current };
    const detail = (data as null | { detail?: unknown })?.detail;
    throw new Error(typeof detail === 'string' ? detail : fallback);
};

/** pymix's own reason for refusing, when it gave one. */
const refusal = (res: { body: unknown }, fallback: string): Error => {
    const data = (res.body as null | { data?: unknown })?.data;
    const detail = (data as null | { detail?: unknown })?.detail;
    return new Error(typeof detail === 'string' ? detail : fallback);
};

/** What to set a track's cover to: an image the user picked, a URL pymix fetches, or none. */
export type ArtworkSource =
    | { file: Blob; filename?: string; kind: 'file' }
    | { kind: 'remove' }
    | { kind: 'url'; url: string };

/**
 * pymix refused an artwork write or revert. `message` is pymix's reason, written for the
 * user ("not a JPEG or PNG", "over 5 MB", "that URL points at a private address"), or a
 * generic one when it sent none. `status` tells a refusal (413/422) from a failure.
 */
export class PymixArtworkError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'PymixArtworkError';
        this.status = status;
    }
}

// FastAPI sends `{detail: "..."}` for an HTTPException and `{detail: [{msg}, ...]}` for
// a validation error.
export const pymixErrorDetail = (data: unknown): null | string => {
    const detail = (data as null | { detail?: unknown })?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
        const msgs = detail
            .map((d) => (d as null | { msg?: unknown })?.msg)
            .filter((m): m is string => typeof m === 'string');
        if (msgs.length) return msgs.join('; ');
    }
    return null;
};

const artworkFailure = (
    res: { body: unknown; status: number },
    fallback: string,
): PymixArtworkError | PymixUploadForbiddenError => {
    if (res.status === 403) return new PymixUploadForbiddenError('edit artwork');
    const data = (res.body as null | { data?: unknown })?.data;
    const detail = pymixErrorDetail(data);
    if (res.status === 413) {
        return new PymixArtworkError(detail || 'That image is over the 5 MB limit', 413);
    }
    return new PymixArtworkError(detail || fallback, res.status);
};

/** pymix refused something about a paid plan. `code` is what the plan dialog words. */
export class PymixBillingError extends Error {
    readonly code: null | string;

    constructor(code: null | string) {
        super(code ?? 'A billing request failed');
        this.name = 'PymixBillingError';
        this.code = code;
    }
}

const billingFailure = (res: { body: unknown }): PymixBillingError =>
    new PymixBillingError(pymixErrorDetail((res.body as null | { data?: unknown })?.data));

/** The multipart body for PUT /track/{id}/artwork and POST /tracks/artwork. */
export const artworkFormData = (source: ArtworkSource, subboxIds?: string[]): FormData => {
    const form = new FormData();
    for (const id of subboxIds ?? []) form.append('subbox_ids', id);
    if (source.kind === 'file') form.append('file', source.file, source.filename || 'cover');
    else if (source.kind === 'url') form.append('url', source.url);
    else form.append('action', 'remove');
    return form;
};

/** A search job's id: pymix's job ids are ints in job_table, but the client never does math on them. */
export type ArtworkSearchJobId = number | string;

/** The search job's counts, under `summary`. */
export const artworkSearchSummaryOf = (
    job: ArtworkSearchJob | null | undefined,
): ArtworkSearchSummary | null => job?.summary ?? null;

// 409 `{detail: {message, job_id}}`: the search already running.
const searchConflictJobId = (data: unknown): ArtworkSearchJobId | null => {
    const detail = (data as null | { detail?: unknown })?.detail;
    const jobId = (detail as null | { job_id?: unknown })?.job_id;
    return typeof jobId === 'string' || typeof jobId === 'number' ? jobId : null;
};

// pymix's 422s for a recipe are written for the user ("cue 2: name the cue to place it by").
const recipeFailure = (res: { body: unknown; status: number }, fallback: string): Error => {
    if (res.status === 403) return new PymixUploadForbiddenError('change cues');
    const data = (res.body as null | { data?: unknown })?.data;
    if (res.status === 409) return new RecipeBusyError();
    return new Error(pymixErrorDetail(data) || fallback);
};

/** Another recipe run (or an undo of one) is still going for this user. */
export class RecipeBusyError extends Error {
    constructor() {
        super('A recipe is already running');
        this.name = 'RecipeBusyError';
    }
}

export const PymixController = {
    // --- Auto-cue recipes (subbox-workspace docs/design-auto-cues.md) ---

    // The restorable batches, newest first (#150; the Trash screen is #152).
    // Upload jobs (subbox-workspace#119 UI items 2 + 4). Each returns null from a pymix
    // without them (404), so an upload goes on without a job page there.
    addUploadJobTracks: async (
        args: PymixClientArgs & {
            tracks: Array<{ subbox_id: string; watch_path?: string }>;
            uploadId: string;
        },
    ): Promise<null | number> => {
        const { baseUrl, signal, token, tracks, uploadId } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).addUploadJobTracks({
            body: { tracks },
            params: { uploadId },
        });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to name the upload’s tracks');
        return res.body.data.added;
    },

    // Apply the chosen (or the given) candidate of each suggestion: one `file_edit` batch,
    // undone with revertEdits({ batch_id }). Per-track outcomes are in `results`.
    applySuggestions: async (
        args: PymixClientArgs & {
            items: { candidate_index?: number; suggestion_id: number }[];
        },
    ): Promise<SuggestionsApplied> => {
        const { baseUrl, items, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).applySuggestions({
            body: { items },
        });
        if (res.status !== 200) throw artworkFailure(res, 'Failed to apply the artwork');
        return res.body.data;
    },

    /** A page to finish paying on, when the card needs the user; the size changes then. */
    billingChange: async (args: PymixClientArgs & { blocks: number }): Promise<null | string> => {
        const { baseUrl, blocks, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).billingChange({
            body: { blocks },
        });
        if (res.status !== 200) throw billingFailure(res);
        return res.body.data.pay_url;
    },

    billingCheckout: async (args: PymixClientArgs & { blocks: number }): Promise<string> => {
        const { baseUrl, blocks, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).billingCheckout({
            body: { blocks },
        });
        if (res.status !== 200) throw billingFailure(res);
        return res.body.data.url;
    },

    /** Null where there is nothing to buy: paid storage is switched off, or an older pymix. */
    billingPlan: async (args: PymixClientArgs): Promise<BillingPlan | null> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).billingPlan();
        if (res.status === 404) return null;
        if (res.status !== 200) throw billingFailure(res);
        return res.body.data.enabled ? res.body.data : null;
    },

    billingPortal: async (args: PymixClientArgs): Promise<string> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).billingPortal();
        if (res.status !== 200) throw billingFailure(res);
        return res.body.data.url;
    },

    billingPreview: async (args: PymixClientArgs & { blocks: number }): Promise<BillingPreview> => {
        const { baseUrl, blocks, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).billingPreview({
            body: { blocks },
        });
        if (res.status !== 200) throw billingFailure(res);
        return res.body.data;
    },

    checkStorage: async (args: PymixClientArgs & StorageCheckArgs) => {
        const { baseUrl, query, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).storageCheck({ query });

        if (res.status !== 200) {
            throw new Error('Failed to check storage');
        }

        return res.body.data;
    },

    // The song table's DJ columns for up to 500 tracks (#240, pymix#269).
    /** The oldest desktop client version pymix supports, or null for no floor. */
    countSiteEvent: async (
        args: PymixClientArgs & { body: z.infer<typeof pymixType._parameters.siteEvent> },
    ): Promise<void> => {
        const { baseUrl, body, signal, token } = args;
        await pymixApiClient({ baseUrl, signal, token }).countSiteEvent({ body });
    },

    create: async (args: CreateArgs & PymixClientArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).create({ body });

        if (res.status !== 200) {
            throw new PymixCreateError(
                createFailure(res.status, (res.body as { data?: unknown })?.data),
            );
        }

        return res.body.data;
    },

    // The user's own settings (#236), or null from a pymix without the route (404),
    // which the caller treats as every setting off.
    createAgentToken: async (
        args: PymixClientArgs & { body: { label: string; scope: 'read' | 'write' } },
    ): Promise<AgentTokenCreated> => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).createAgentToken({ body });
        if (res.status !== 201) {
            throw new Error('Failed to create the token');
        }
        return res.body.data;
    },
    // The tree's write routes (#148). A refusal (400 bad move, 404 node gone, 409 no
    // tree) throws: the caller rolls back and the next tree read shows the truth.
    createPlaylistFolder: async (
        args: PymixClientArgs & {
            body: z.infer<typeof pymixType._parameters.createPlaylistFolder>;
        },
    ) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).createPlaylistFolder({
            body,
        });

        if (res.status !== 200) {
            throw new Error('Failed to create folder');
        }

        return res.body.data;
    },

    createPlaylistInFolder: async (
        args: PymixClientArgs & {
            body: z.infer<typeof pymixType._parameters.createPlaylistInFolder>;
        },
    ) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).createPlaylistInFolder({
            body,
        });

        if (res.status !== 200) {
            throw new Error('Failed to create playlist');
        }

        return res.body.data;
    },

    createRecipe: async (args: PymixClientArgs & { body: RecipeBody }): Promise<Recipe> => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).createRecipe({ body });
        if (res.status !== 201) throw recipeFailure(res, 'Failed to save the recipe');
        return res.body.data;
    },

    // --- Artwork and edit history (subbox-app#379, pymix#389) ---

    createUploadJob: async (
        args: PymixClientArgs & { body: z.infer<typeof pymixType._parameters.createUploadJob> },
    ): Promise<null | string> => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).createUploadJob({ body });
        if (res.status === 403) throw new PymixUploadForbiddenError('upload music');
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to start the upload');
        return res.body.data.upload_id;
    },

    deleteDuplicates: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).deleteDuplicates();

        if (res.status !== 200) {
            throw new Error('Failed to delete duplicates');
        }

        return res.body.data;
    },

    // Playlists and folders into one trash batch (#150). One transaction, so it either
    // all happened or none of it did; any refusal throws.
    deletePlaylistNodes: async (args: PymixClientArgs & { nodeIds: string[] }) => {
        const { baseUrl, nodeIds, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).deletePlaylistNodes({
            body: { node_ids: nodeIds },
        });

        if (res.status !== 200) {
            throw new Error('Failed to delete');
        }

        return res.body.data;
    },

    deleteRecipe: async (args: PymixClientArgs & { recipeId: string }): Promise<void> => {
        const { baseUrl, recipeId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).deleteRecipe({
            params: { recipeId },
        });
        if (res.status !== 204) throw recipeFailure(res, 'Failed to delete the recipe');
    },

    deleteSong: async (args: DeleteSongArgs & PymixClientArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).deleteSong({ body });

        if (res.status !== 200) {
            throw new Error('Failed to delete song');
        }

        // pymix signals per-track failure in the *body*, not the HTTP status: a failed
        // delete still returns 200 with `{ success: false, results: [...] }`. Surface
        // that as a thrown error so the caller can show which tracks failed instead of
        // a false success toast (laker-93/subbox-app#18).
        const data = res.body.data;
        if (!data.success) {
            const failed = data.results.filter((r) => !r.success);
            const detail =
                failed
                    .map((r) => r.reason)
                    .filter(Boolean)
                    .join('; ') || 'Unknown error';
            const err = new Error(
                `Failed to delete ${failed.length} of ${data.results.length} track(s): ${detail}`,
            );
            // Attach the parsed body so callers can do partial-success handling
            // (invalidate for the tracks that *did* delete).
            (err as Error & { data?: typeof data }).data = data;
            throw err;
        }

        return data;
    },

    downloadFile: async (args: DownloadFileArgs & PymixClientArgs) => {
        const { baseUrl, filename, onProgress, responseType, signal, token } = args;
        const res = await pymixApiClient({
            baseUrl,
            onDownloadProgress: onProgress && ((e) => onProgress(e.loaded, e.total)),
            responseType,
            signal,
            token,
        }).download({
            params: { filename },
            // Unique per call: /sync/download/music.zip is the same url for every user
            // and every export, so a CDN in front of pymix can answer with a stale — or
            // another session's — file (laker-93/pymix#119, where Cloudflare cached it
            // for 4h in prod and re-downloading with different options silently returned
            // the first zip).
            query: { cache_bust: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
        });

        if (res.status !== 200) {
            throw new Error('Failed to download file');
        }

        return res.body.data;
    },

    emptyTrash: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).emptyTrash();

        if (res.status !== 200) {
            throw new Error('Failed to empty the trash');
        }

        return res.body.data;
    },

    getAgentChanges: async (args: PymixClientArgs): Promise<AgentChange[]> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getAgentChanges();
        if (res.status !== 200) {
            throw new Error('Failed to get agent changes');
        }
        return res.body.data.changes;
    },

    // null from a pymix with no MCP server, or one from before it: the screen hides.
    getAgentTokens: async (args: PymixClientArgs): Promise<AgentTokens | null> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getAgentTokens();
        if (res.status === 404) {
            return null;
        }
        if (res.status !== 200) {
            throw new Error('Failed to get agent tokens');
        }
        return res.body.data;
    },

    // The image bytes for a hash this user's edit history references; null when it
    // doesn't (pymix 404s), so the caller can fall back to Navidrome's cover.
    getArtworkBlob: async (args: PymixClientArgs & { sha256: string }): Promise<Blob | null> => {
        const { baseUrl, sha256, signal, token } = args;
        const res = await pymixApiClient({
            baseUrl,
            responseType: 'blob',
            signal,
            token,
        }).getArtworkBlob({ params: { sha256 } });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get the image');
        return res.body.data as Blob;
    },

    // null from a pymix without stage 2 (404).
    getArtworkSearchJob: async (
        args: PymixClientArgs & { jobId: ArtworkSearchJobId },
    ): Promise<ArtworkSearchJob | null> => {
        const { baseUrl, jobId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getArtworkSearchJob({
            params: { jobId: String(jobId) },
        });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get the artwork search');
        return res.body.data;
    },

    getClientPolicy: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getClientPolicy();

        if (res.status !== 200) {
            throw new Error('Failed to get client policy');
        }

        return res.body.data;
    },

    getDjSummary: async (args: PymixClientArgs & { subboxIds: string[] }): Promise<DjSummary> => {
        const { baseUrl, signal, subboxIds, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getDjSummary({
            body: { subbox_ids: subboxIds },
        });

        if (res.status !== 200) {
            throw new Error('Failed to get DJ summaries');
        }

        return res.body.data;
    },

    // What the grid analysis did to the user's grids (subbox-workspace#119), or null from a
    // pymix without the route (404).
    getGridCorrections: async (args: PymixClientArgs): Promise<GridCorrections | null> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getGridCorrections();
        if (res.status === 404) return null;
        if (res.status !== 200) {
            throw new Error('Failed to get the grid corrections');
        }
        return res.body.data;
    },

    // The Health page's counts; null from a pymix without stage 2 (404), which hides it.
    getLibraryHealth: async (args: PymixClientArgs): Promise<LibraryHealth | null> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getLibraryHealth();
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get library health');
        return res.body.data;
    },

    getLibrarySize: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getLibrarySize();

        if (res.status !== 200) {
            throw new Error('Failed to get library size');
        }

        return res.body.data;
    },

    // The user's playlist tree, or null when there definitely isn't one: 403 (demo),
    // 404 (a pymix without the route) and 409 `tree_not_enabled` (a user not migrated).
    // Anything else throws, so a caller can tell "no tree" from "couldn't ask" (design
    // §4.4): only the first may send a playlist delete straight to Navidrome.
    getPlaylistTree: async (args: PymixClientArgs): Promise<null | PlaylistTree> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getPlaylistTree();

        if (res.status === 403 || res.status === 404 || res.status === 409) {
            return null;
        }

        if (res.status !== 200) {
            throw new Error('Failed to get playlist tree');
        }

        return res.body.data;
    },

    getRecipeJob: async (args: PymixClientArgs & { jobId: string }): Promise<RecipeJob> => {
        const { baseUrl, jobId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getRecipeJob({
            params: { jobId },
        });
        if (res.status !== 200) throw recipeFailure(res, 'Failed to follow the recipe');
        return res.body.data;
    },

    getRecipeRuns: async (args: PymixClientArgs): Promise<RecipeRun[]> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getRecipeRuns();
        if (res.status !== 200) throw recipeFailure(res, 'Failed to get the recent runs');
        return res.body.data.runs;
    },

    // null from a pymix without recipes (404): the client then shows nothing of them.
    getRecipes: async (args: PymixClientArgs): Promise<null | RecipeList> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getRecipes();
        if (res.status === 404) return null;
        if (res.status !== 200) throw recipeFailure(res, 'Failed to get your recipes');
        return res.body.data;
    },

    getSignupStatus: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getSignupStatus();
        if (res.status !== 200) throw new Error('Failed to get the signup status');
        return res.body.data;
    },

    // A candidate cover, through pymix's proxy; null when pymix couldn't fetch it.
    getSuggestionCandidateImage: async (
        args: PymixClientArgs & { index: number; size: 'full' | 'thumb'; suggestionId: number },
    ): Promise<Blob | null> => {
        const { baseUrl, index, signal, size, suggestionId, token } = args;
        const res = await pymixApiClient({
            baseUrl,
            responseType: 'blob',
            signal,
            token,
        }).getSuggestionCandidateImage({
            params: { index: String(index), suggestionId: String(suggestionId) },
            query: { size },
        });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get the image');
        return res.body.data as Blob;
    },

    getSuggestions: async (
        args: PymixClientArgs & { query: SuggestionListQuery },
    ): Promise<SuggestionList> => {
        const { baseUrl, query, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getSuggestions({
            query: { type: 'artwork', ...query },
        });
        if (res.status !== 200) throw new Error('Failed to get the artwork suggestions');
        return res.body.data;
    },

    // null for a track that isn't in the user's library.
    getTrackArtwork: async (
        args: PymixClientArgs & { subboxId: string },
    ): Promise<ArtworkInfo | null> => {
        const { baseUrl, signal, subboxId, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getTrackArtwork({
            params: { subboxId },
        });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get the track’s artwork');
        return res.body.data;
    },

    // One track's DJ data for the DJ views (#237, pymix#269), or null for a track that
    // isn't in the user's library (404).
    getTrackDj: async (args: PymixClientArgs & { subboxId: string }): Promise<DjTrack | null> => {
        const { baseUrl, signal, subboxId, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getTrackDj({
            params: { subboxId },
        });

        if (res.status === 404) {
            return null;
        }

        if (res.status !== 200) {
            throw new Error('Failed to get DJ data');
        }

        return res.body.data;
    },

    // A track's DJ versions, newest first, each with what it changed (#241, pymix#270).
    getTrackDjHistory: async (args: PymixClientArgs & { subboxId: string }): Promise<DjHistory> => {
        const { baseUrl, signal, subboxId, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getTrackDjHistory({
            params: { subboxId },
        });

        if (res.status !== 200) {
            throw new Error('Failed to get DJ history');
        }

        return res.body.data;
    },

    // Newest first.
    getTrackEdits: async (args: PymixClientArgs & { subboxId: string }): Promise<FileEdit[]> => {
        const { baseUrl, signal, subboxId, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getTrackEdits({
            params: { subboxId },
        });
        if (res.status === 404) return [];
        if (res.status !== 200) throw new Error('Failed to get the track’s edit history');
        return res.body.data.edits;
    },

    getTrash: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getTrash();

        if (res.status !== 200) {
            throw new Error('Failed to get the trash');
        }

        return res.body.data;
    },

    getUploadJob: async (
        args: PymixClientArgs & { uploadId: string },
    ): Promise<null | UploadJob> => {
        const { baseUrl, signal, token, uploadId } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getUploadJob({
            params: { uploadId },
        });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get the upload');
        return res.body.data;
    },

    getUploadJobs: async (
        args: PymixClientArgs & { limit?: number },
    ): Promise<null | UploadJob[]> => {
        const { baseUrl, limit, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getUploadJobs({
            query: { limit },
        });
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get the uploads');
        return res.body.data.uploads;
    },

    /** Null from a pymix without self-service accounts. */
    getUserPlan: async (args: PymixClientArgs): Promise<null | UserPlan> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getUserPlan();
        if (res.status === 404) return null;
        if (res.status !== 200) throw new Error('Failed to get the plan');
        return res.body.data;
    },

    getUserSettings: async (args: PymixClientArgs): Promise<null | UserSettings> => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).getUserSettings();

        if (res.status === 404) {
            return null;
        }

        if (res.status !== 200) {
            throw new Error('Failed to get settings');
        }

        return res.body.data;
    },

    gridCorrectionsAction: async (
        args: PymixClientArgs & { action: 'keep' | 'revert'; subboxIds: string[] },
    ): Promise<Record<string, string>> => {
        const { action, baseUrl, signal, subboxIds, token } = args;
        const client = pymixApiClient({ baseUrl, signal, token });
        const body = { subbox_ids: subboxIds };
        const res =
            action === 'keep'
                ? await client.keepGridCorrections({ body })
                : await client.revertGridCorrections({ body });
        if (res.status !== 200) {
            throw new Error(`Failed to ${action} the grid corrections`);
        }
        return res.body.data.results;
    },

    // Permanent: a later scan doesn't reopen these tracks.
    ignoreSuggestions: async (
        args: PymixClientArgs & { suggestionIds: number[] },
    ): Promise<number> => {
        const { baseUrl, signal, suggestionIds, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).ignoreSuggestions({
            body: { suggestion_ids: suggestionIds },
        });
        if (res.status !== 200) throw artworkFailure(res, 'Failed to ignore');
        return res.body.data.ignored;
    },

    import: async (args: ImportArgs & PymixClientArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).import({ body });

        if (res.status === 403) {
            throw new PymixUploadForbiddenError('import music');
        }

        if (res.status !== 200) {
            throw new Error('Failed to start import');
        }

        return res.body.data;
    },

    importProgress: async (args: ImportProgressArgs & PymixClientArgs) => {
        const { baseUrl, query, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).importProgress({ query });

        if (res.status !== 200) {
            throw new Error('Failed to get import progress');
        }

        return res.body.data;
    },

    login: async (args: LoginArgs & PymixClientArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).login({ body });

        if (res.status !== 200) {
            throw new PymixLoginError(loginFailure(res.status));
        }

        return res.body.data;
    },

    /** End this device's pymix session. */
    logout: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).logout();

        if (res.status !== 200) {
            throw new Error('Failed to log out');
        }
    },

    matchTracks: async (args: MatchTracksArgs & PymixClientArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).matchTracks({ body });

        if (res.status === 403) {
            throw new PymixUploadForbiddenError('upload music');
        }

        if (res.status !== 200) {
            throw new Error('Failed to match tracks');
        }

        return res.body.data;
    },

    // Pick another candidate as the one Apply uses.
    patchSuggestion: async (
        args: PymixClientArgs & { chosen: number; suggestionId: number },
    ): Promise<ArtworkSuggestion> => {
        const { baseUrl, chosen, signal, suggestionId, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).patchSuggestion({
            body: { chosen },
            params: { suggestionId: String(suggestionId) },
        });
        if (res.status !== 200) throw artworkFailure(res, 'Failed to choose that cover');
        return res.body.data;
    },

    // One edit to a track's DJ data (#241, pymix#270): the track at its new version, or
    // `conflict` with the track as it now is when `expected_version` is stale (409).
    // A refused edit (422) throws with pymix's reason, which is written for the user.
    patchTrackDj: async (
        args: PymixClientArgs & { body: DjPatch; subboxId: string },
    ): Promise<DjWriteResult> => {
        const { baseUrl, body, signal, subboxId, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).patchTrackDj({
            body,
            params: { subboxId },
        });
        return djWriteResult(res, 'Failed to save the edit');
    },

    // What the rules would do, up to 500 tracks a call. Writes nothing.
    previewRecipe: async (
        args: PymixClientArgs & {
            body: RecipeBody & { recipeId?: string };
            includeCuedata?: boolean;
            subboxIds: string[];
        },
    ): Promise<RecipePreviewTrack[]> => {
        const { baseUrl, body, includeCuedata, signal, subboxIds, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).previewRecipe({
            body: {
                existing: body.existing,
                include_cuedata: includeCuedata,
                recipe_id: body.recipeId,
                rules: body.rules,
                subbox_ids: subboxIds,
            },
        });
        if (res.status !== 200) throw recipeFailure(res, 'Failed to preview the recipe');
        return res.body.data.tracks;
    },

    // Destroy one batch now. For playlists, the only place they leave Navidrome.
    purgeTrashBatch: async (args: PymixClientArgs & { batchId: string }) => {
        const { baseUrl, batchId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).purgeTrashBatch({
            params: { id: batchId },
        });

        if (res.status !== 200) {
            throw new Error('Failed to purge from the trash');
        }

        return res.body.data;
    },

    rbDownload: async (args: PymixClientArgs & RbDownloadArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).rbDownload({ body });

        if (res.status !== 200) {
            throw new Error('Failed to export rekordbox');
        }

        return res.body.data;
    },

    rbImport: async (args: PymixClientArgs & RbImportArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).rbImport({ body });

        if (res.status === 403) {
            throw new PymixUploadForbiddenError('import a Rekordbox library');
        }

        if (res.status !== 200) {
            throw new Error('Failed to import rekordbox');
        }

        return res.body.data;
    },

    reopenSuggestions: async (
        args: PymixClientArgs & { suggestionIds: number[] },
    ): Promise<number> => {
        const { baseUrl, signal, suggestionIds, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).reopenSuggestions({
            body: { suggestion_ids: suggestionIds },
        });
        if (res.status !== 200) throw artworkFailure(res, 'Failed to undo the ignore');
        return res.body.data.reopened;
    },

    requestFullAccess: async (
        args: PymixClientArgs & { body: FullAccessRequest },
    ): Promise<UserPlan> => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).requestFullAccess({ body });
        if (res.status !== 200) throw new Error('Failed to request full access');
        return res.body.data;
    },

    /**
     * Register interest in the private beta. Unauthenticated — the caller has no account,
     * which is the point.
     *
     * Distinguishes the server's two rejections rather than throwing one generic error,
     * because the form renders them differently: a 400 is the user's input (bad email)
     * and belongs inline against the field, a 429 is the per-IP cap and is not their
     * fault. Everything else is a generic failure.
     */
    requestInvite: async (args: InviteRequestArgs & PymixClientArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).inviteRequest({ body });

        if (res.status === 400) {
            throw new PymixInviteRequestError('invalid');
        }

        if (res.status === 429) {
            throw new PymixInviteRequestError('rateLimited');
        }

        if (res.status !== 200) {
            throw new PymixInviteRequestError('failed');
        }

        return res.body.data;
    },

    // Put a batch back. A playlist/folder batch restores synchronously and answers with
    // what didn't come back as it went; a track batch answers with a job to poll (#151).
    restoreTrashBatch: async (args: PymixClientArgs & { batchId: string }) => {
        const { baseUrl, batchId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).restoreTrashBatch({
            params: { id: batchId },
        });

        if (res.status !== 200) {
            throw new Error('Failed to restore from the trash');
        }

        return res.body.data;
    },

    // Revert edit ids, or a whole batch. A refusal is per edit, in `results`.
    revertEdits: async (
        args: PymixClientArgs & { body: RevertEditsBody },
    ): Promise<EditsReverted> => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).revertEdits({ body });
        if (res.status !== 200) throw artworkFailure(res, 'Failed to revert');
        return res.body.data;
    },

    // --- Artwork search, suggestions and review (subbox-app#380, pymix#383) ---

    // Write an earlier version back as a new one (#241, pymix#270); 409 as patchTrackDj.
    revertTrackDj: async (
        args: PymixClientArgs & { expectedVersion: number; subboxId: string; toVersion: number },
    ): Promise<DjWriteResult> => {
        const { baseUrl, expectedVersion, signal, subboxId, token, toVersion } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).revertTrackDj({
            body: { expected_version: expectedVersion, to_version: toVersion },
            params: { subboxId },
        });
        return djWriteResult(res, 'Failed to revert');
    },

    revokeAgentToken: async (args: PymixClientArgs & { tokenId: string }): Promise<void> => {
        const { baseUrl, signal, token, tokenId } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).revokeAgentToken({
            params: { tokenId },
        });
        if (res.status !== 200) {
            throw new Error('Failed to revoke the token');
        }
    },

    runRecipe: async (
        args: PymixClientArgs & {
            existing?: RecipeExisting;
            recipeId: string;
            subboxIds: string[];
        },
    ) => {
        const { baseUrl, existing, recipeId, signal, subboxIds, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).runRecipe({
            body: { existing, subbox_ids: subboxIds },
            params: { recipeId },
        });
        if (res.status !== 202) throw recipeFailure(res, 'Failed to add the cues');
        return res.body.data;
    },

    // Search one track now (Get Info's Find artwork). Synchronous on the server.
    searchTrackArtwork: async (
        args: PymixClientArgs & { subboxId: string },
    ): Promise<ArtworkSuggestion> => {
        const { baseUrl, signal, subboxId, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).searchTrackArtwork({
            params: { subboxId },
        });
        if (res.status !== 200) throw artworkFailure(res, 'The artwork search failed');
        return res.body.data;
    },

    seratoExport: async (args: PymixClientArgs & SeratoExportArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).seratoExport({ body });

        if (res.status !== 200) {
            throw new Error('Failed to build the Serato export');
        }

        return res.body.data;
    },

    seratoImport: async (args: PymixClientArgs & SeratoImportArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).seratoImport({ body });

        if (res.status === 403) {
            throw new PymixUploadForbiddenError('import a Serato library');
        }

        if (res.status !== 200) {
            throw new Error('Failed to import serato');
        }

        return res.body.data;
    },

    // One track. Replaces any art it has: an explicit user action (design §3 P5). Throws
    // PymixArtworkError with pymix's reason when it refuses the image or URL.
    setTrackArtwork: async (
        args: PymixClientArgs & { source: ArtworkSource; subboxId: string },
    ): Promise<TrackArtworkWritten> => {
        const { baseUrl, signal, source, subboxId, token } = args;
        const client = pymixApiClient({ baseUrl, signal, token });
        const res =
            source.kind === 'remove'
                ? await client.deleteTrackArtwork({ params: { subboxId } })
                : await client.setTrackArtwork({
                      body: artworkFormData(source),
                      params: { subboxId },
                  });
        if (res.status !== 200) throw artworkFailure(res, 'Failed to save the artwork');
        return res.body.data;
    },

    // Many tracks, one image (or remove): one write lock and one scan on the server.
    // Per-track outcomes are in `results`; this only throws when pymix refused the lot.
    setTracksArtwork: async (
        args: PymixClientArgs & { source: ArtworkSource; subboxIds: string[] },
    ): Promise<TracksArtworkWritten> => {
        const { baseUrl, signal, source, subboxIds, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).setTracksArtwork({
            body: artworkFormData(source, subboxIds),
        });
        if (res.status !== 200) throw artworkFailure(res, 'Failed to save the artwork');
        return res.body.data;
    },

    // Start the library's artwork search (every track without art, or `subboxIds`). One
    // per user at a time: if one is running, its id comes back with `alreadyRunning`.
    startArtworkSearch: async (
        args: PymixClientArgs & { subboxIds?: string[] },
    ): Promise<{ alreadyRunning: boolean; jobId: ArtworkSearchJobId }> => {
        const { baseUrl, signal, subboxIds, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).startArtworkSearch({
            body: subboxIds ? { subbox_ids: subboxIds } : {},
        });
        if (res.status === 202) {
            return { alreadyRunning: false, jobId: res.body.data.job_id };
        }
        if (res.status === 409) {
            const jobId = searchConflictJobId(res.body.data);
            if (jobId !== null) return { alreadyRunning: true, jobId };
        }
        throw artworkFailure(
            res as { body: unknown; status: number },
            'Failed to start the artwork search',
        );
    },

    sync: async (args: PymixClientArgs & SyncArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).sync({ body });

        if (res.status !== 200) {
            throw new Error('Failed to sync');
        }

        return res.body.data;
    },

    syncPlan: async (args: PymixClientArgs & SyncPlanArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).syncPlan({ body });

        if (res.status !== 200) {
            throw new Error('Failed to get sync plan');
        }

        return res.body.data;
    },

    syncPlaylists: async (args: PymixClientArgs & SyncPlaylistsArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).syncPlaylists({ body });

        if (res.status !== 200) {
            throw new Error('Failed to sync playlists');
        }

        return res.body.data;
    },

    syncTracks: async (args: PymixClientArgs & SyncTracksArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).syncTracks({ body });

        if (res.status !== 200) {
            throw new Error('Failed to sync tracks');
        }

        return res.body.data;
    },

    // A track restore job's progress (#152).
    trashRestoreProgress: async (args: PymixClientArgs & { jobId: string }) => {
        const { baseUrl, jobId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).trashRestoreProgress({
            query: { job_id: jobId },
        });

        if (res.status !== 200) {
            throw new Error('Failed to get restore progress');
        }

        return res.body.data;
    },

    // 'changed': the playlist has been changed or deleted since, so pymix did nothing.
    undoAgentChange: async (
        args: PymixClientArgs & { changeId: string },
    ): Promise<'changed' | 'undone'> => {
        const { baseUrl, changeId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).undoAgentChange({
            params: { changeId },
        });
        if (res.status === 409) {
            return 'changed';
        }
        if (res.status !== 200) {
            throw new Error('Failed to undo the change');
        }
        return 'undone';
    },

    undoRecipeRun: async (args: PymixClientArgs & { runId: string }) => {
        const { baseUrl, runId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).undoRecipeRun({
            params: { runId },
        });
        if (res.status !== 202) throw recipeFailure(res, 'Failed to undo');
        return res.body.data;
    },

    updatePlaylistNode: async (
        args: PymixClientArgs & { body: UpdatePlaylistNodeBody; nodeId: string },
    ) => {
        const { baseUrl, body, nodeId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).updatePlaylistNode({
            body,
            params: { id: nodeId },
        });

        if (res.status !== 200) {
            throw new Error('Failed to update playlist tree');
        }

        return res.body.data;
    },

    updateRecipe: async (
        args: PymixClientArgs & { body: RecipeBody; recipeId: string },
    ): Promise<Recipe> => {
        const { baseUrl, body, recipeId, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).updateRecipe({
            body,
            params: { recipeId },
        });
        if (res.status !== 200) throw recipeFailure(res, 'Failed to save the recipe');
        return res.body.data;
    },

    updateUploadJob: async (
        args: PymixClientArgs & {
            body: z.infer<typeof pymixType._parameters.updateUploadJob>;
            uploadId: string;
        },
    ): Promise<boolean> => {
        const { baseUrl, body, signal, token, uploadId } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).updateUploadJob({
            body,
            params: { uploadId },
        });
        return res.status === 200;
    },

    // Changes only the settings named, and answers with all of them. `demo` gets a 403:
    // it's one login shared by every trial visitor, so its choices stay on the device.
    updateUserSettings: async (
        args: PymixClientArgs & { body: Partial<UserSettings> },
    ): Promise<UserSettings> => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).updateUserSettings({ body });

        if (res.status !== 200) {
            throw new Error('Failed to save settings');
        }

        return res.body.data;
    },

    validateToken: async (args: PymixClientArgs & ValidateTokenArgs) => {
        const { baseUrl, query, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).validateToken({ query });

        if (res.status !== 200) {
            throw new Error('Failed to validate token');
        }

        return res.body.data;
    },

    wishlistBulkCreate: async (args: PymixClientArgs & WishlistBulkCreateArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistBulkCreate({ body });

        if (res.status !== 200) {
            throw new Error('Failed to create wishlist items');
        }

        return res.body.data;
    },

    wishlistCreate: async (args: PymixClientArgs & WishlistCreateArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistCreate({ body });

        if (res.status !== 200) {
            throw new Error('Failed to create wishlist item');
        }

        return res.body.data;
    },

    wishlistDelete: async (args: PymixClientArgs & WishlistDeleteArgs) => {
        const { baseUrl, params, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistDelete({ params });

        if (res.status !== 200) {
            throw new Error('Failed to delete wishlist item');
        }

        return res.body.data;
    },

    wishlistList: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistList();

        if (res.status !== 200) {
            throw new Error('Failed to get wishlist');
        }

        return res.body.data;
    },

    wishlistMatchMetadata: async (args: PymixClientArgs & WishlistMatchMetadataArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistMatchMetadata({
            body,
        });

        if (res.status !== 200) {
            throw refusal(res, 'Failed to match metadata');
        }

        return res.body.data;
    },

    wishlistMatchYoutube: async (args: PymixClientArgs & WishlistMatchYoutubeArgs) => {
        const { baseUrl, params, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistMatchYoutube({
            params,
        });

        if (res.status !== 200) {
            throw new Error('Failed to match YouTube video');
        }

        return res.body.data;
    },

    wishlistParseLink: async (args: PymixClientArgs & WishlistParseLinkArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistParseLink({ body });

        if (res.status !== 200) {
            throw refusal(res, 'Failed to parse link');
        }

        return res.body.data;
    },

    wishlistSetSheet: async (args: PymixClientArgs & WishlistSetSheetArgs) => {
        const { baseUrl, body, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistSetSheet({ body });

        if (res.status !== 200) {
            throw new Error('Failed to set wishlist sheet');
        }

        return res.body.data;
    },

    wishlistSheetStatus: async (args: PymixClientArgs) => {
        const { baseUrl, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistSheetStatus();

        if (res.status !== 200) {
            throw new Error('Failed to get wishlist sheet status');
        }

        return res.body.data;
    },

    wishlistUpdate: async (args: PymixClientArgs & WishlistDeleteArgs & WishlistUpdateArgs) => {
        const { baseUrl, body, params, signal, token } = args;
        const res = await pymixApiClient({ baseUrl, signal, token }).wishlistUpdate({
            body,
            params,
        });

        if (res.status !== 200) {
            throw new Error('Failed to update wishlist item');
        }

        return res.body.data;
    },
};
