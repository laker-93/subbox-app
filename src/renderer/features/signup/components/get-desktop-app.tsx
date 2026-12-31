import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DOWNLOAD_URLS, GUIDE_URLS } from '/@/renderer/features/home/components/landing-content';
import { thisComputer } from '/@/renderer/features/signup/utils/computer';
import { countSiteEvent, PHONE_LINK_REF } from '/@/renderer/features/signup/utils/site-visit';
import { useCurrentServer } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

const LINK_STYLE = { textDecoration: 'underline' } as const;

// Which Mac it is can't be told from the browser (Safari says Intel on both), so both are offered.
const BUILDS = {
    linux: [{ href: DOWNLOAD_URLS.linux, label: 'Download for Linux' }],
    mac: [
        { href: DOWNLOAD_URLS.macArm, label: 'Download for Mac (Apple silicon)' },
        { href: DOWNLOAD_URLS.macIntel, label: 'Intel Mac' },
    ],
    windows: [{ href: DOWNLOAD_URLS.windows, label: 'Download for Windows' }],
};

// Each goes from installing the app to uploading that library. Neither runs on Linux.
const LIBRARY_GUIDES = {
    linux: null,
    mac: { rekordbox: GUIDE_URLS.macRekordbox, serato: GUIDE_URLS.macSerato },
    windows: { rekordbox: GUIDE_URLS.windowsRekordbox, serato: GUIDE_URLS.windowsSerato },
};

const GuideLink = ({ children, href }: { children: ReactNode; href: string }) => (
    <Text component="a" href={href} size="xs" style={LINK_STYLE} target="_blank">
        {children}
    </Text>
);

/**
 * For the web player: the way to the desktop app, which is the only one that can read a
 * Rekordbox or Serato library. Someone who signed up on the web has no other way to find out.
 */
export const GetDesktopApp = ({ align = 'flex-start' }: { align?: 'center' | 'flex-start' }) => {
    const { t } = useTranslation();
    const username = useCurrentServer()?.username;
    const [clicked, setClicked] = useState(false);
    const computer = thisComputer();
    const guides = computer && computer !== 'phone' ? LIBRARY_GUIDES[computer] : null;
    const ta = align === 'center' ? 'center' : 'left';

    if (computer === null || computer === 'phone') {
        return (
            <Button component="a" href={GUIDE_URLS.gettingStarted} size="sm" target="_blank">
                {t('page.getApp.guides', { defaultValue: 'Get the desktop app' })}
            </Button>
        );
    }

    const onDownload = () => {
        countSiteEvent('download');
        setClicked(true);
    };

    return (
        <Stack align={align} data-testid="get-desktop-app" gap="xs">
            <Group gap="xs" justify={align}>
                {BUILDS[computer].map((build, i) => (
                    <Button
                        component="a"
                        href={build.href}
                        key={build.href}
                        onClick={onDownload}
                        size="sm"
                        variant={i === 0 ? 'filled' : 'subtle'}
                    >
                        {build.label}
                    </Button>
                ))}
            </Group>
            {clicked && (
                <Text data-testid="get-desktop-app-next" size="sm" ta={ta}>
                    {username
                        ? t('page.getApp.next', {
                              defaultValue:
                                  'Next: install it, log in as {{username}}, then choose Add music and start with one playlist.',
                              interpolation: { escapeValue: false },
                              username,
                          })
                        : t('page.getApp.nextNoName', {
                              defaultValue:
                                  'Next: install it, log in, then choose Add music and start with one playlist.',
                          })}
                </Text>
            )}
            <Text c="dimmed" size="xs" ta={ta}>
                {computer !== 'linux' &&
                    `${t('page.getApp.warning', {
                        defaultValue: 'Your computer may warn you the first time you open it.',
                    })} `}
                {!guides && (
                    <GuideLink href={GUIDE_URLS.gettingStarted}>
                        {t('page.getApp.guide', { defaultValue: 'How to install' })}
                    </GuideLink>
                )}
            </Text>
            {guides && (
                <Text c="dimmed" size="xs" ta={ta}>
                    {t('page.getApp.guideFor', { defaultValue: 'Step-by-step guide for' })}{' '}
                    <GuideLink href={guides.rekordbox}>Rekordbox</GuideLink>{' '}
                    {t('page.getApp.guideOr', { defaultValue: 'or' })}{' '}
                    <GuideLink href={guides.serato}>Serato</GuideLink>
                </Text>
            )}
        </Stack>
    );
};

/** On a phone: pass the link to a computer, by the phone's share sheet or its mail app. */
export const SendToComputer = () => {
    const { t } = useTranslation();
    const url = `${window.location.origin}/?ref=${PHONE_LINK_REF}`;
    const title = t('page.getApp.shareTitle', { defaultValue: 'Set up Sub-box on your computer' });

    const send = async () => {
        if (navigator.share) {
            try {
                await navigator.share({ title, url });
                return;
            } catch (error) {
                // They closed the share sheet.
                if (error instanceof DOMException && error.name === 'AbortError') return;
            }
        }
        window.location.href = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(url)}`;
    };

    return (
        <Button data-testid="send-to-computer" onClick={send} size="sm" variant="filled">
            {t('page.getApp.send', { defaultValue: 'Send the link to my computer' })}
        </Button>
    );
};
