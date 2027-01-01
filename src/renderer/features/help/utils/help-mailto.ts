import isElectron from 'is-electron';

import packageJson from '../../../../../package.json';

import { useAuthStore } from '/@/renderer/store';
import { HELP_EMAIL } from '/@/shared/constants/contact';

/** An email to Luke, with what he always has to ask for already at the bottom of it. */
export const helpMailto = (about?: string): string => {
    const username = useAuthStore.getState().currentServer?.username;
    const details = [
        username && `Username: ${username}`,
        `Sub-box ${packageJson.version}, ${isElectron() ? 'desktop app' : 'web player'}`,
        about && `About: ${about}`,
    ].filter(Boolean);
    const body = `\n\n\n---\n${details.join('\n')}`;
    return `mailto:${HELP_EMAIL}?subject=${encodeURIComponent('Sub-box help')}&body=${encodeURIComponent(body)}`;
};
