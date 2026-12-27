// Subbox-only: putting a playlist's tracks in a new order.
//
// An entry is known by its place in the playlist, never by its song: one song can be in a
// playlist twice. Navidrome's entry id *is* that place, counted from 1, and it counts the
// tracks in the trash that no list shows.

type Entry = { id: string; playlistItemId?: string };

export const entryKey = (entry: Entry): string => entry.playlistItemId || entry.id;

/** The list with some entries moved to just above or below another. */
export const reorderEntries = <T extends Entry>(
    entries: T[],
    movedKeys: string[],
    targetKey: string,
    edge: 'bottom' | 'top',
): T[] => {
    const moved = new Set(movedKeys);
    if (moved.has(targetKey)) return entries;

    const rest = entries.filter((entry) => !moved.has(entryKey(entry)));
    const target = rest.findIndex((entry) => entryKey(entry) === targetKey);
    if (target === -1) return entries;

    const at = edge === 'top' ? target : target + 1;
    const movedEntries = entries.filter((entry) => moved.has(entryKey(entry)));
    return [...rest.slice(0, at), ...movedEntries, ...rest.slice(at)];
};

export const isInOrder = (places: number[]): boolean =>
    places.every((place, i) => i === 0 || places[i - 1] < place);

/** The most entries that are already in order between themselves: these stay where they are. */
const longestInOrder = (places: number[]): Set<number> => {
    const tails: number[] = [];
    const before: number[] = [];
    places.forEach((place, i) => {
        let low = 0;
        let high = tails.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (places[tails[middle]] < place) low = middle + 1;
            else high = middle;
        }
        before[i] = low > 0 ? tails[low - 1] : -1;
        tails[low] = i;
    });

    const kept = new Set<number>();
    for (let i = tails.length ? tails[tails.length - 1] : -1; i !== -1; i = before[i]) {
        kept.add(places[i]);
    }
    return kept;
};

/**
 * The fewest single moves that turn the playlist into the order wanted. `wanted` is each
 * entry's present place, in the new order. A move is of the entry that was at `place`; `from`
 * and `to` are places at the time of the move. Entries not in `wanted` (tracks in the trash)
 * are never moved.
 */
export const movesToOrder = (wanted: number[]): { from: number; place: number; to: number }[] => {
    const kept = longestInOrder(wanted);
    const last = wanted.reduce((max, place) => Math.max(max, place), 0);
    const now = Array.from({ length: last }, (_, i) => i + 1);

    const moves: { from: number; place: number; to: number }[] = [];
    wanted.forEach((place, i) => {
        if (kept.has(place)) return;
        const from = now.indexOf(place);
        now.splice(from, 1);
        const to = i === 0 ? 0 : now.indexOf(wanted[i - 1]) + 1;
        now.splice(to, 0, place);
        if (from !== to) moves.push({ from: from + 1, place, to: to + 1 });
    });
    return moves;
};
