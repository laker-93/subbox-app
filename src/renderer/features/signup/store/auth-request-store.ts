import { create } from 'zustand';

import { thisComputer } from '/@/renderer/features/signup/utils/computer';
import { PHONE_LINK_REF, signupSource } from '/@/renderer/features/signup/utils/site-visit';

/**
 * Ask the signed-out screen to open one of its forms.
 *
 * `createAccount`: the demo's prompts. The demo has to log off first, and by the time the
 * landing page is back, they are gone.
 * `login`: this page load came from the link someone sent from their phone to their computer.
 */
export const useAuthRequestStore = create<{ createAccount: boolean; login: boolean }>()(() => ({
    createAccount: false,
    login: signupSource() === PHONE_LINK_REF && thisComputer() !== 'phone',
}));
