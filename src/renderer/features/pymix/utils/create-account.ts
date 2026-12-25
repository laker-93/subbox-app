/** Why pymix refused a signup, so the form can say what to change. */
export type CreateFailure = 'badUsername' | 'failed' | 'noRoom' | 'token' | 'usernameTaken';

/** pymix's POST /user/create answers each refusal with its own status. */
export const createFailure = (status: number): CreateFailure => {
    switch (status) {
        case 403:
            return 'token';
        case 409:
            return 'usernameTaken';
        case 422:
            return 'badUsername';
        case 503:
            return 'noRoom';
        default:
            return 'failed';
    }
};

/**
 * pymix's own rule (`_USERNAME` in services_orchestrator.py): the name becomes a
 * hostname and a folder. Checked here too, so the person hears before submitting.
 */
export const isUsableUsername = (username: string): boolean =>
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,53}$/.test(username);
