import { openModal } from '@mantine/modals';

import i18n from '/@/i18n/i18n';
import { HelpModalContent } from '/@/renderer/features/help/components/help-modal-content';

export const openHelp = () =>
    openModal({
        children: <HelpModalContent />,
        title: i18n.t('page.appMenu.help', { postProcess: 'sentenceCase' }),
    });
