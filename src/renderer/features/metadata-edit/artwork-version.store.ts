import { create } from 'zustand';

// Subbox-only cover cache-buster (subbox-app#379, design-metadata-editing.md §5.4).
//
// The client builds a song's cover URL from the song's Navidrome id
// (`getCoverArt?id=<mf id>`), which doesn't change when its embedded art does. So after
// pymix rewrites a file's art, the in-session image cache (and every mounted <img>)
// would keep showing the old cover under the same URL. Once Navidrome has rescanned the file (artwork-refresh.ts
// waits for that), the edited ids get a version here, and the Subsonic image URL gains
// `&_v=<version>`: a new URL, so a fresh fetch.
//
// Needed, not optional (pymix#388 M1, measured on Navidrome 0.64.2): after an art change
// and a rescan the album's coverArt id changes (`al-<id>_<hash>`) but the song's
// (`mf-<id>`) does not, and the client asks for bare song and album ids anyway
// (navidrome-normalize.ts), so no cover URL ever changes on its own. Navidrome answers
// them with no-cache + ETag, which the in-session image cache doesn't revalidate.
// Should the mechanism ever be dropped: delete this file, its two readers
// (`getSubsonicImageRequest` in subsonic-controller.ts and the hooks in item-image.tsx)
// and the `bumpArtworkVersions` call in artwork-refresh.ts.
//
// Kept in memory only: Navidrome's no-cache + ETag means a reload revalidates every
// cover, so the version only has to beat caches that live within one session.

interface ArtworkVersionState {
    bump: (ids: string[], version: string) => void;
    versions: Record<string, string>;
}

export const useArtworkVersionStore = create<ArtworkVersionState>()((set) => ({
    bump: (ids, version) =>
        set((state) => {
            const versions = { ...state.versions };
            for (const id of ids) if (id) versions[id] = version;
            return { versions };
        }),
    versions: {},
}));

// A Navidrome cover id can carry a type prefix (`al-`, `mf-`) and an update-time suffix
// (`_6789abcd`); a version recorded against the bare item id applies to all of them.
const bareId = (id: string) => id.replace(/^(al|ar|mf|pl)-/, '').replace(/_[0-9a-f]+$/i, '');

export const artworkVersionOf = (
    versions: Record<string, string>,
    id: null | string | undefined,
): string | undefined => {
    if (!id) return undefined;
    return versions[id] ?? versions[bareId(id)];
};

/** For URL builders outside React. */
export const getArtworkVersion = (id: null | string | undefined) =>
    artworkVersionOf(useArtworkVersionStore.getState().versions, id);

/** For hooks that memoise a cover URL: re-renders when that id's version changes. */
export const useArtworkVersion = (id: null | string | undefined) =>
    useArtworkVersionStore((state) => artworkVersionOf(state.versions, id));

export const bumpArtworkVersions = (ids: string[], version: string) =>
    useArtworkVersionStore.getState().bump(ids, version);
