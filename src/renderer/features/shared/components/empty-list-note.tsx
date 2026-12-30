import { useTranslation } from 'react-i18next';

import { useListContext } from '/@/renderer/context/list-context';
import { Center } from '/@/shared/components/center/center';
import { Text } from '/@/shared/components/text/text';

/**
 * Says so when a list has nothing in it, which otherwise looks like one still loading. It lies
 * over the list, which has to stay mounted to count again when the search or filter changes.
 */
export const EmptyListNote = ({ message }: { message?: string }) => {
    const { t } = useTranslation();
    const { itemCount } = useListContext();

    if (itemCount !== 0) return null;

    return (
        <Center style={{ inset: 0, padding: '2rem', pointerEvents: 'none', position: 'absolute' }}>
            <Text isMuted ta="center">
                {message ??
                    t('page.emptyList.noMatches', {
                        defaultValue: 'Nothing matches your search or filters.',
                    })}
            </Text>
        </Center>
    );
};
