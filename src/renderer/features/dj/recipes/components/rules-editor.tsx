import { useTranslation } from 'react-i18next';

import styles from './rules-editor.module.css';

import { ColorPicker } from '/@/renderer/features/dj/components/prep-panels';
import { reasonText } from '/@/renderer/features/dj/recipes/utils/reason-text';
import {
    addedRule,
    anchorFor,
    anchorValue,
    movedToPad,
    offsetFor,
    When,
    whenOf,
} from '/@/renderer/features/dj/recipes/utils/recipe-draft';
import { PAD_LETTERS, padColor } from '/@/renderer/features/dj/utils/dj-marks';
import { RecipePreviewTrack, RecipeRule } from '/@/shared/api/pymix/pymix-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';

// Subbox-only: a recipe's rules, one line each, read as a sentence: "pad B, cue, 16 bars
// before my cue named Drop" (subbox-workspace docs/design-auto-cues.md §4).

const LOOP_BEATS = [1, 2, 4, 8, 16, 32, 64, 128];
const PADS = Array.from(PAD_LETTERS).map((letter, i) => ({ label: letter, value: String(i) }));

// Typed keys must not reach the app's hotkeys (space plays).
const stopKeys = (e: React.KeyboardEvent) => e.stopPropagation();

interface RulesEditorProps {
    /** The anchor kinds this pymix can place by. */
    anchors: string[];
    disabled?: boolean;
    onChange: (rules: RecipeRule[]) => void;
    /** The sample track's preview, to say on each line what became of it. */
    preview?: null | RecipePreviewTrack;
    rules: RecipeRule[];
    /** A reason the page already gives for the whole track. */
    saidAbove?: string;
    /** This library isn't listened to, so some anchors place nothing on any track. */
    unheard: boolean;
}

export const RulesEditor = ({
    anchors,
    disabled,
    onChange,
    preview,
    rules,
    saidAbove,
    unheard,
}: RulesEditorProps) => {
    const { t } = useTranslation();
    const patch = (id: string, change: Partial<RecipeRule>) =>
        onChange(rules.map((r) => (r.id === id ? { ...r, ...change } : r)));

    const anchorOptions = (rule: RecipeRule) => {
        const options = [
            {
                kind: 'music_start',
                label: t('page.autoCues.anchorMusicStart'),
                value: 'music_start',
            },
            { kind: 'first_in', label: t('page.autoCues.anchorFirstIn'), value: 'first_in' },
            { kind: 'drop', label: t('page.autoCues.anchorDrop'), value: 'drop' },
            { kind: 'return', label: t('page.autoCues.anchorReturn'), value: 'return' },
            { kind: 'section', label: t('page.autoCues.anchorSection'), value: 'section' },
            { kind: 'bar', label: t('page.autoCues.anchorBar'), value: 'bar' },
            { kind: 'cue', label: t('page.autoCues.anchorName'), value: 'name' },
            { kind: 'cue', label: t('page.autoCues.anchorPad'), value: 'pad' },
        ].filter((o) => anchors.includes(o.kind) || o.value === anchorValue(rule));
        // A kind a newer client made: kept and shown as it is.
        if (!options.some((o) => o.value === anchorValue(rule))) {
            options.push({
                kind: rule.anchor.kind,
                label: rule.anchor.kind,
                value: rule.anchor.kind,
            });
        }
        return options.map(({ label, value }) => ({ label, value }));
    };

    const next = addedRule(rules);
    // One reason for the whole track (no grid, say) is said once, not on every line.
    const reasons = new Set(preview?.skipped.map((s) => s.reason));
    const whole =
        reasons.size === 1 && rules.length > 1 && preview?.placed.length === 0
            ? [...reasons][0]
            : null;

    return (
        <Stack gap={0} onKeyDown={stopKeys}>
            {whole && whole !== saidAbove && (
                <Text isMuted pb="xs" size="sm">
                    {t('page.autoCues.notOnSample', { reason: reasonText(t, whole, unheard) })}
                </Text>
            )}
            {rules.map((rule) => {
                const letter = PAD_LETTERS[rule.pad];
                const when = whenOf(rule);
                const by = anchorValue(rule);
                const skipped = preview?.skipped.find((s) => s.rule_id === rule.id);
                const slot = preview?.placed.find((p) => p.rule_id === rule.id)?.slot ?? rule.pad;
                return (
                    <div className={styles.rule} data-testid="recipe-rule" key={rule.id}>
                        <ColorPicker
                            color={padColor(rule.color, rule.pad)}
                            label={t('page.djPrep.cueColor', { slot: letter })}
                            onPick={(color) => !disabled && patch(rule.id, { color })}
                        />
                        <Select
                            aria-label={t('page.autoCues.pad')}
                            data={PADS}
                            disabled={disabled}
                            onChange={(v) =>
                                v != null && onChange(movedToPad(rules, rule.id, Number(v)))
                            }
                            size="xs"
                            value={String(rule.pad)}
                            width={60}
                        />
                        <Select
                            aria-label={t('page.autoCues.type')}
                            data={[
                                { label: t('page.autoCues.cue'), value: 'cue' },
                                { label: t('page.autoCues.loop'), value: 'loop' },
                            ]}
                            disabled={disabled}
                            onChange={(v) =>
                                patch(
                                    rule.id,
                                    v === 'loop'
                                        ? { length_beats: rule.length_beats ?? 16, type: 'loop' }
                                        : { length_beats: undefined, type: 'cue' },
                                )
                            }
                            size="xs"
                            value={rule.type}
                            width={80}
                        />
                        {rule.type === 'loop' && (
                            <Select
                                aria-label={t('page.autoCues.loopLength')}
                                data={[...new Set([rule.length_beats ?? 16, ...LOOP_BEATS])]
                                    .sort((a, b) => a - b)
                                    .map((n) => ({
                                        label: t('page.autoCues.nBeats', { count: n }),
                                        value: String(n),
                                    }))}
                                disabled={disabled}
                                onChange={(v) => patch(rule.id, { length_beats: Number(v) })}
                                size="xs"
                                value={String(rule.length_beats ?? 16)}
                                width={105}
                            />
                        )}
                        {when !== 'at' && (
                            <>
                                <NumberInput
                                    allowDecimal={false}
                                    allowNegative={false}
                                    aria-label={t('page.autoCues.offset')}
                                    disabled={disabled}
                                    max={2048}
                                    min={1}
                                    onChange={(v) =>
                                        Number(v) >= 1 &&
                                        patch(rule.id, { offset: offsetFor(when, Number(v)) })
                                    }
                                    size="xs"
                                    value={Math.abs(rule.offset)}
                                    width={65}
                                />
                                <Select
                                    aria-label={t('page.autoCues.unit')}
                                    data={[
                                        { label: t('page.autoCues.bars'), value: 'bars' },
                                        { label: t('page.autoCues.beats'), value: 'beats' },
                                    ]}
                                    disabled={disabled}
                                    onChange={(v) =>
                                        patch(rule.id, { unit: v as RecipeRule['unit'] })
                                    }
                                    size="xs"
                                    value={rule.unit}
                                    width={80}
                                />
                            </>
                        )}
                        <Select
                            aria-label={t('page.autoCues.when')}
                            data={[
                                { label: t('page.autoCues.at'), value: 'at' },
                                { label: t('page.autoCues.before'), value: 'before' },
                                { label: t('page.autoCues.after'), value: 'after' },
                            ]}
                            disabled={disabled}
                            onChange={(v) =>
                                patch(rule.id, { offset: offsetFor(v as When, rule.offset) })
                            }
                            size="xs"
                            value={when}
                            width={90}
                        />
                        <Select
                            aria-label={t('page.autoCues.anchor')}
                            data={anchorOptions(rule)}
                            disabled={disabled}
                            onChange={(v) => v && patch(rule.id, { anchor: anchorFor(v) })}
                            size="xs"
                            value={by}
                            width={190}
                        />
                        {by === 'bar' && (
                            <NumberInput
                                allowDecimal={false}
                                allowNegative={false}
                                aria-label={t('page.autoCues.barNumber')}
                                disabled={disabled}
                                max={2000}
                                min={1}
                                onChange={(v) =>
                                    Number(v) >= 1 &&
                                    patch(rule.id, { anchor: { kind: 'bar', n: Number(v) } })
                                }
                                size="xs"
                                value={rule.anchor.n}
                                width={70}
                            />
                        )}
                        {(by === 'return' || by === 'section') && (
                            <NumberInput
                                allowDecimal={false}
                                allowNegative={false}
                                aria-label={
                                    by === 'return'
                                        ? t('page.autoCues.returnNumber')
                                        : t('page.autoCues.sectionNumber')
                                }
                                disabled={disabled}
                                max={8}
                                min={1}
                                onChange={(v) =>
                                    Number(v) >= 1 &&
                                    patch(rule.id, { anchor: { kind: by, n: Number(v) } })
                                }
                                size="xs"
                                value={rule.anchor.n ?? 1}
                                width={60}
                            />
                        )}
                        {by === 'name' && (
                            <TextInput
                                aria-label={t('page.autoCues.cueName')}
                                disabled={disabled}
                                error={!rule.anchor.name?.trim()}
                                maxLength={60}
                                onChange={(e) =>
                                    patch(rule.id, {
                                        anchor: { kind: 'cue', name: e.currentTarget.value },
                                    })
                                }
                                placeholder={t('page.autoCues.cueName')}
                                size="xs"
                                value={rule.anchor.name ?? ''}
                                w={110}
                            />
                        )}
                        {by === 'pad' && (
                            <Select
                                aria-label={t('page.autoCues.anchorPad')}
                                data={PADS}
                                disabled={disabled}
                                onChange={(v) =>
                                    patch(rule.id, { anchor: { kind: 'cue', pad: Number(v) } })
                                }
                                size="xs"
                                value={String(rule.anchor.pad ?? 0)}
                                width={60}
                            />
                        )}
                        <TextInput
                            aria-label={t('page.djPrep.cueName', { slot: letter })}
                            className={styles.grow}
                            disabled={disabled}
                            maxLength={60}
                            miw={110}
                            onChange={(e) =>
                                patch(rule.id, { name: e.currentTarget.value || undefined })
                            }
                            placeholder={t('page.djPrep.namePlaceholder')}
                            size="xs"
                            value={rule.name ?? ''}
                        />
                        {!disabled && (
                            <ActionIcon
                                aria-label={t('page.autoCues.removeCue', { slot: letter })}
                                disabled={rules.length === 1}
                                icon="x"
                                onClick={() => onChange(rules.filter((r) => r.id !== rule.id))}
                                size="xs"
                                variant="subtle"
                            />
                        )}
                        {slot !== rule.pad && (
                            <Text isMuted size="xs" w="100%">
                                {t('page.autoCues.movedAlong', {
                                    pad: letter,
                                    slot: PAD_LETTERS[slot],
                                })}
                            </Text>
                        )}
                        {skipped && !whole && (
                            <Text isMuted size="xs" w="100%">
                                {t('page.autoCues.notOnSample', {
                                    reason: reasonText(t, skipped.reason, unheard),
                                })}
                            </Text>
                        )}
                    </div>
                );
            })}
            {!disabled && (
                <Group mt="xs">
                    <Button
                        disabled={!next}
                        onClick={() => next && onChange([...rules, next])}
                        size="compact-sm"
                        variant="default"
                    >
                        {t('page.autoCues.addCue')}
                    </Button>
                </Group>
            )}
        </Stack>
    );
};
