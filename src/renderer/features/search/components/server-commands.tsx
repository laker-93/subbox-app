import { Dispatch, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useLogOff } from '/@/renderer/features/pymix/hooks/use-log-off';
import { Command, CommandPalettePages } from '/@/renderer/features/search/components/command';

interface ServerCommandsProps {
    handleClose: () => void;
    setPages: (pages: CommandPalettePages[]) => void;
    setQuery: Dispatch<string>;
}

export const ServerCommands = ({ handleClose, setPages, setQuery }: ServerCommandsProps) => {
    const { t } = useTranslation();
    const logOff = useLogOff();

    const handleLogOff = useCallback(() => {
        logOff();
        handleClose();
        setQuery('');
        setPages([CommandPalettePages.HOME]);
    }, [handleClose, logOff, setPages, setQuery]);

    return (
        <>
            <Command.Group
                heading={t('common.account', {
                    defaultValue: 'Account',
                    postProcess: 'sentenceCase',
                })}
            >
                <Command.Item onSelect={handleLogOff}>
                    {t('page.appMenu.logOff', { postProcess: 'sentenceCase' })}
                </Command.Item>
            </Command.Group>
            <Command.Separator />
        </>
    );
};
