import { useCallback, useMemo, useState } from 'react';
import { createWithEqualityFn } from 'zustand/traditional';

import { useCurrentServerId } from '/@/renderer/store';

/**
 * State of the Sync screens that has to outlive them (subbox-app#331).
 *
 * Leaving Sync unmounts its screens. A run already lives in a store (upload-run-store,
 * download-run-store), but what comes before one didn't: the selection, a plan or a library
 * read still going, the preview. Going to the library meanwhile threw it all away, and on a
 * big library the plan alone is over a minute.
 *
 * Kept per account, so one never sees another's playlists, and only until the app closes.
 */
const useKeptStore = createWithEqualityFn<{ values: Record<string, unknown> }>()(() => ({
    values: {},
}));

const keyFor = (serverId: null | string | undefined, name: string) => `${serverId ?? ''}|${name}`;

/**
 * `useState`, but the value is still there when the screen comes back. Setting it works after
 * the screen has gone too, which is how a plan that was still going lands.
 */
export const useKeptState = <T>(
    name: string,
    initial: T,
): [T, (next: ((prev: T) => T) | T) => void] => {
    const key = keyFor(useCurrentServerId(), name);
    const [first] = useState(() => initial);
    const value = useKeptStore((s) => (key in s.values ? (s.values[key] as T) : first));
    const set = useCallback(
        (next: ((prev: T) => T) | T) =>
            useKeptStore.setState(({ values }) => {
                const prev = key in values ? (values[key] as T) : first;
                const value = typeof next === 'function' ? (next as (prev: T) => T)(prev) : next;
                return { values: { ...values, [key]: value } };
            }),
        [first, key],
    );
    return [value, set];
};

/** Forget everything kept under a name's prefix: an upload that has started has its own page. */
export const forgetKept = (serverId: string, prefix: string) =>
    useKeptStore.setState(({ values }) => ({
        values: Object.fromEntries(
            Object.entries(values).filter(([key]) => !key.startsWith(keyFor(serverId, prefix))),
        ),
    }));

const attempts = new Map<string, number>();

/**
 * For a slow step that can be cancelled, now that leaving the screen no longer abandons it.
 * `begin()` returns a check for whether that attempt is still the one wanted.
 */
export const useKeptAttempt = (name: string) => {
    const key = keyFor(useCurrentServerId(), name);
    return useMemo(() => {
        const next = () => {
            const n = (attempts.get(key) ?? 0) + 1;
            attempts.set(key, n);
            return n;
        };
        return {
            begin: () => {
                const mine = next();
                return () => attempts.get(key) === mine;
            },
            cancel: () => void next(),
        };
    }, [key]);
};

/** Where Sync → Download is, before and after a run. */
export type DownloadStep = 'done' | 'downloading' | 'planning' | 'preview' | 'select';

export const useDownloadStep = () => useKeptState<DownloadStep>('download.step', 'select');
