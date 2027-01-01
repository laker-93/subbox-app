import { Trans, useTranslation } from 'react-i18next';
import { FaDiscord } from 'react-icons/fa6';

import { helpMailto } from '/@/renderer/features/help/utils/help-mailto';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { DISCORD_URL, HELP_EMAIL } from '/@/shared/constants/contact';

// Every link opens a new window: the desktop app hands those to the system's browser and
// mail app.
const NEW_WINDOW = { rel: 'noopener noreferrer', target: '_blank' } as const;

/** The two ways to reach a person, as buttons. */
export const ContactButtons = () => {
    const { t } = useTranslation();
    return (
        <Stack data-testid="contact" gap="xs">
            <Group grow>
                <Button
                    component="a"
                    href={DISCORD_URL}
                    leftSection={<FaDiscord aria-hidden size="1.1rem" />}
                    variant="filled"
                    {...NEW_WINDOW}
                >
                    {t('page.help.discord', { defaultValue: 'Ask on Discord' })}
                </Button>
                <Button
                    component="a"
                    href={helpMailto()}
                    leftSection={<Icon icon="mail" />}
                    variant="default"
                    {...NEW_WINDOW}
                >
                    {t('page.help.email', { defaultValue: 'Email Luke' })}
                </Button>
            </Group>
            {/* For anyone whose mail isn't in a mail app. */}
            <Text isMuted size="sm" style={{ userSelect: 'all' }} ta="center">
                {HELP_EMAIL}
            </Text>
        </Stack>
    );
};

/** One line for where something has gone wrong. `about` goes into the email. */
export const ContactLine = ({ about, ta }: { about?: string; ta?: 'center' }) => (
    <Text data-testid="contact-line" isMuted size="sm" ta={ta}>
        <Trans
            components={{
                discord: <Text component="a" href={DISCORD_URL} isLink size="sm" {...NEW_WINDOW} />,
                email: (
                    <Text component="a" href={helpMailto(about)} isLink size="sm" {...NEW_WINDOW} />
                ),
            }}
            defaults="Need help? <discord>Ask on Discord</discord> or <email>email Luke</email>."
            i18nKey="page.help.line"
        />
    </Text>
);
