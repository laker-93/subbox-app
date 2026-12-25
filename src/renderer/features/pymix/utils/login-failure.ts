/** Why pymix refused a login, so the form can say what to do about it. */
export type LoginFailure = 'failed' | 'tooMany' | 'wrong';

/** pymix's POST /user/login answers each refusal with its own status. */
export const loginFailure = (status: number): LoginFailure => {
    switch (status) {
        case 401:
            return 'wrong';
        case 429:
            return 'tooMany';
        default:
            return 'failed';
    }
};
