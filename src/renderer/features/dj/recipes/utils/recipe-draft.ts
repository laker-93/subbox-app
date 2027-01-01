import { CUE_PALETTE } from '/@/renderer/features/dj/utils/dj-edit';
import { PAD_LETTERS } from '/@/renderer/features/dj/utils/dj-marks';
import {
    Recipe,
    RecipeBody,
    RecipeList,
    RecipePreviewTrack,
    RecipeRule,
} from '/@/shared/api/pymix/pymix-types';

// Subbox-only: editing a recipe's rules (subbox-workspace docs/design-auto-cues.md §4).
// Pure, so the page and the dialog agree on what a rule says.

export type When = 'after' | 'at' | 'before';

export const whenOf = (rule: RecipeRule): When =>
    rule.offset === 0 ? 'at' : rule.offset < 0 ? 'before' : 'after';

/** The offset for "16 bars before": moving off `at` starts at 16, a phrase. */
export const offsetFor = (when: When, amount: number) => {
    if (when === 'at') return 0;
    const n = Math.max(1, Math.round(Math.abs(amount)) || 16);
    return when === 'before' ? -n : n;
};

/** What a rule is placed by, as one select's value. */
export const anchorValue = ({ anchor }: RecipeRule) =>
    anchor.kind === 'cue' ? (anchor.pad != null ? 'pad' : 'name') : anchor.kind;

export const anchorFor = (value: string): RecipeRule['anchor'] => {
    if (value === 'pad') return { kind: 'cue', pad: 0 };
    if (value === 'name') return { kind: 'cue', name: 'Drop' };
    if (value === 'bar' || value === 'return' || value === 'section') return { kind: value, n: 1 };
    return { kind: value };
};

let ids = 0;
const newId = () => `c${Date.now().toString(36)}${ids++}`;

/** One more cue on the first free pad, or null when all eight are used. */
export const addedRule = (rules: RecipeRule[]): null | RecipeRule => {
    const pad = Array.from(PAD_LETTERS).findIndex((_, i) => !rules.some((r) => r.pad === i));
    if (pad === -1) return null;
    return {
        anchor: { kind: 'bar', n: 1 },
        color: CUE_PALETTE[pad],
        id: newId(),
        offset: 0,
        pad,
        type: 'cue',
        unit: 'bars',
    };
};

/** On a pad another rule holds, the two swap: a recipe can't use a pad twice. */
export const movedToPad = (rules: RecipeRule[], id: string, pad: number) => {
    const from = rules.find((r) => r.id === id)?.pad;
    return rules.map((r) =>
        r.id === id ? { ...r, pad } : r.pad === pad && from != null ? { ...r, pad: from } : r,
    );
};

/** The recipe to show until one is chosen: the first that can place something here. */
export const firstRecipe = (list: null | RecipeList | undefined): null | Recipe => {
    if (!list) return null;
    const unheard = list.unheard_anchors ?? [];
    const usable = list.recipes.find((r) => r.rules.some((x) => !unheard.includes(x.anchor.kind)));
    return usable ?? list.recipes[0] ?? null;
};

export const bodyOf = (recipe: Recipe): RecipeBody => ({
    existing: recipe.existing,
    name: recipe.name,
    rules: recipe.rules,
});

export const sameBody = (a: RecipeBody, b: RecipeBody) => JSON.stringify(a) === JSON.stringify(b);

/** What a half-typed rule still needs, so it isn't sent to be refused. */
export const isComplete = (rules: RecipeRule[]) =>
    rules.length > 0 &&
    rules.every(
        (r) =>
            (anchorValue(r) !== 'name' || Boolean(r.anchor.name?.trim())) &&
            (anchorValue(r) !== 'bar' || (r.anchor.n ?? 0) >= 1) &&
            (r.type === 'cue' || (r.length_beats ?? 0) >= 1),
    );

/** The preview as counts: tracks per reason, not rules, so "3 tracks: no beat grid". */
export const previewTotals = (tracks: RecipePreviewTrack[]) => {
    const totals = {
        cues: 0,
        reasons: {} as Record<string, number>,
        replaced: 0,
        tracks: 0,
        unchanged: 0,
    };
    for (const track of tracks) {
        if (track.changed) {
            totals.tracks += 1;
            totals.cues += track.placed.length;
            totals.replaced +=
                track.replaced ?? track.placed.filter((p) => p.replaces === 'other').length;
        } else if (track.placed.length) {
            totals.unchanged += 1;
        }
        for (const reason of new Set(track.skipped.map((s) => s.reason))) {
            totals.reasons[reason] = (totals.reasons[reason] ?? 0) + 1;
        }
    }
    return totals;
};
