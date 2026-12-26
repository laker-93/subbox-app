import { useCallback } from 'react';

import { useKeptState } from '/@/renderer/features/sync/store/kept-state';

/**
 * The tick-list state every Sync picker keeps: which ids are selected, and the
 * three ways they change.
 *
 * Written out identically in four flows before this, which is how `selectAll`
 * came to mean "all the ids I was rendering when this callback was made": a
 * stale-closure bug waiting on any list that can refresh under the user. Taking
 * the ids as an argument instead of closing over them is the point of the hook.
 *
 * Kept under `name` when the screen is left (kept-state.ts).
 */
export const useSelection = (name: string) => {
    const [selected, setSelected] = useKeptState<Set<string>>(name, new Set());

    const toggle = useCallback(
        (id: string) => {
            setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
            });
        },
        [setSelected],
    );

    const selectAll = useCallback(
        (ids: Iterable<string>) => setSelected(new Set(ids)),
        [setSelected],
    );

    const selectNone = useCallback(() => setSelected(new Set()), [setSelected]);

    return { selectAll, selected, selectNone, setSelected, toggle };
};
