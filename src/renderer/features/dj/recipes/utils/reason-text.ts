import type { TFunction } from 'i18next';

const KNOWN = [
    'already_there',
    'cant_analyse',
    'check_bar1',
    'drop_unsure',
    'first_in_unsure',
    'has_cues',
    'have_it',
    'no_anchor',
    'no_grid',
    'no_return',
    'no_section',
    'not_analysed',
    'out_of_range',
    'pad_taken',
    'start_unsure',
    'unknown_length',
];

/**
 * pymix's reason for placing nothing, in words; its code for one this client predates.
 * `unheard`: this library isn't listened to at all, so waiting won't help.
 */
export const reasonText = (t: TFunction, reason: string, unheard: boolean) => {
    if (reason === 'not_analysed' && unheard) return t('page.autoCues.reason.not_listened_to');
    return KNOWN.includes(reason) ? t(`page.autoCues.reason.${reason}`) : reason;
};
