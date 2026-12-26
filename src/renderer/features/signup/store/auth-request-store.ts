import { create } from 'zustand';

/**
 * Ask the signed-out screen to open Create account. The demo's prompts do: the demo has to
 * log off first, and by the time the landing page is back, they are gone.
 */
export const useAuthRequestStore = create<{ createAccount: boolean }>()(() => ({
    createAccount: false,
}));
