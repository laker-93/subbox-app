import type { TFunction } from 'i18next';

import { GridCorrection } from '/@/shared/api/pymix/pymix-types';

// Subbox-only: what one grid correction changed, in the words and numbers a DJ reads
// (subbox-workspace#119). `moved` holds pymix's labels (scratch.simple): lines, tempo,
// lines+tempo, half beat, quarter beat, bar 1.

const bpm = (value: null | number | undefined) => (value == null ? '?' : value.toFixed(2));

/** One line per thing that moved, most significant first. */
export const describeCorrection = (t: TFunction, item: GridCorrection): string[] => {
    const change = item.change ?? {};
    if (item.kind === 'added') {
        const tempo = item.after?.[item.after.length - 1]?.bpm;
        const lines = [t('page.gridFixes.added', { bpm: bpm(tempo) })];
        if (item.verdict === 'flexible')
            lines.push(t('page.gridFixes.flexible', { count: item.after?.length ?? 0 }));
        if (item.needs_check) lines.push(t('page.gridFixes.bar1Unsure'));
        return lines;
    }
    const moved = new Set(item.moved);
    const out: string[] = [];
    if (moved.has('half beat')) out.push(t('page.gridFixes.halfBeat'));
    if (moved.has('quarter beat')) out.push(t('page.gridFixes.quarterBeat'));
    if (moved.has('tempo') || moved.has('lines+tempo')) {
        out.push(
            t('page.gridFixes.tempo', {
                after: bpm(change.bpm_after),
                before: bpm(change.bpm_before),
            }),
        );
    }
    if ((moved.has('lines') || moved.has('lines+tempo')) && change.shift_ms) {
        const ms = Math.round(Math.abs(change.shift_ms.median));
        const max = Math.round(Math.abs(change.shift_ms.max));
        const key =
            change.shift_ms.median < 0
                ? 'page.gridFixes.linesEarlier'
                : 'page.gridFixes.linesLater';
        out.push(t(key, { ms: max - ms >= 5 ? `${ms}–${max}` : String(ms) }));
    }
    if (moved.has('bar 1') && change.bar1_beats) {
        const beats = Math.abs(change.bar1_beats);
        out.push(
            t(change.bar1_beats > 0 ? 'page.gridFixes.bar1Later' : 'page.gridFixes.bar1Earlier', {
                count: beats,
            }),
        );
    }
    return out.length ? out : [t('page.gridFixes.changed')];
};

/** The grid's tempo after the change: what the BPM column shows. */
export const correctionBpm = (item: GridCorrection): null | number =>
    item.change?.bpm_after ?? item.after?.[item.after.length - 1]?.bpm ?? null;

/**
 * The same changes in one short line, for the Grid fixes table's Change column:
 * "Tempo 140.62 → 140.65 · lines 10–41 ms earlier".
 */
export const describeCorrectionShort = (t: TFunction, item: GridCorrection): string => {
    const change = item.change ?? {};
    const parts: string[] = [];
    if (item.kind === 'added') {
        parts.push(t('page.gridFixes.changeAdded'));
        if (item.verdict === 'flexible')
            parts.push(t('page.gridFixes.changeFlexible', { count: item.after?.length ?? 0 }));
    } else {
        const moved = new Set(item.moved);
        if (moved.has('half beat')) parts.push(t('page.gridFixes.changeHalfBeat'));
        if (moved.has('quarter beat')) parts.push(t('page.gridFixes.changeQuarterBeat'));
        if (moved.has('tempo') || moved.has('lines+tempo')) {
            parts.push(
                t('page.gridFixes.changeTempo', {
                    after: bpm(change.bpm_after),
                    before: bpm(change.bpm_before),
                }),
            );
        }
        if ((moved.has('lines') || moved.has('lines+tempo')) && change.shift_ms) {
            const ms = Math.round(Math.abs(change.shift_ms.median));
            const max = Math.round(Math.abs(change.shift_ms.max));
            parts.push(
                t(
                    change.shift_ms.median < 0
                        ? 'page.gridFixes.changeLinesEarlier'
                        : 'page.gridFixes.changeLinesLater',
                    { ms: max - ms >= 5 ? `${ms}–${max}` : String(ms) },
                ),
            );
        }
        if (moved.has('bar 1') && change.bar1_beats) {
            parts.push(
                t(
                    change.bar1_beats > 0
                        ? 'page.gridFixes.changeBar1Later'
                        : 'page.gridFixes.changeBar1Earlier',
                    { count: Math.abs(change.bar1_beats) },
                ),
            );
        }
        if (!parts.length) parts.push(t('page.gridFixes.changed'));
    }
    const line = parts.join(' · ');
    return line.charAt(0).toUpperCase() + line.slice(1);
};
