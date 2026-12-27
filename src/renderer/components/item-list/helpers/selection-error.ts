import i18n from '/@/i18n/i18n';
import { toast } from '/@/shared/components/toast/toast';

/** The rows a selection needed could not be fetched, so only the loaded ones are selected. */
export const showSelectionError = (error: Error) =>
    toast.error({
        message: error.message,
        title: i18n.t('error.selectionIncomplete', { postProcess: 'sentenceCase' }),
    });
