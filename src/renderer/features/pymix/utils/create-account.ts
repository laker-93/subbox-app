/** Why pymix refused a signup, so the form can say what to change. */
export type CreateFailure =
    | 'badEmail'
    | 'badUsername'
    | 'emailTaken'
    | 'failed'
    | 'noRoom'
    | 'token'
    | 'tooMany'
    | 'usernameTaken';

/**
 * pymix's POST /user/create answers each refusal with its own status; where one covers two
 * reasons, the body is a code (routers/user.py).
 */
export const createFailure = (status: number, body?: unknown): CreateFailure => {
    switch (status) {
        case 400:
            return body === 'bad_email' ? 'badEmail' : 'failed';
        case 403:
            return 'token';
        case 409:
            return body === 'email_taken' ? 'emailTaken' : 'usernameTaken';
        case 422:
            return 'badUsername';
        case 429:
            return 'tooMany';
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
