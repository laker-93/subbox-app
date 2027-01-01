import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    PymixController,
    PymixCreateError,
    PymixLoginError,
} from '/@/renderer/api/pymix/pymix-controller';
import { ContactLine } from '/@/renderer/features/help/components/contact';
import { openInviteRequest } from '/@/renderer/features/invite/store/invite-request-store';
import { authenticateServices } from '/@/renderer/features/pymix/utils/authenticate-services';
import { isUsableUsername } from '/@/renderer/features/pymix/utils/create-account';
import {
    findExistingServerId,
    getRememberedLogin,
    getRememberPreference,
    loginWithPymix,
    persistServerPassword,
    setRememberedLogin,
    setRememberPreference,
} from '/@/renderer/features/pymix/utils/pymix-login';
import { LegalFooterLinks } from '/@/renderer/features/shared/components/legal-footer-links';
import { useSignupStatus } from '/@/renderer/features/signup/hooks/use-signup';
import { signupSource } from '/@/renderer/features/signup/utils/site-visit';
import { useAuthStoreActions } from '/@/renderer/store';
import { credentialStore } from '/@/renderer/utils/credential-store';
import { Box } from '/@/shared/components/box/box';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Modal, ModalProps } from '/@/shared/components/modal/modal';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { useForm } from '/@/shared/hooks/use-form';

type AuthView = 'create' | 'login' | 'select';

type CreateStatus = 'error' | 'idle' | 'loading' | 'success';

// A phone keyboard capitalises and corrects the first word of a plain text field, and a
// username is matched exactly.
const AS_TYPED = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } as const;

interface PymixAuthModalProps {
    baseUrl: string;
    handlers: ModalProps['handlers'];
    initialView?: 'create' | 'login';
    onSuccess: () => void;
    opened: boolean;
}

export const PymixAuthModal = ({
    baseUrl,
    handlers,
    initialView,
    onSuccess,
    opened,
}: PymixAuthModalProps) => {
    const [view, setView] = useState<AuthView>(initialView ?? 'select');
    const [createStatus, setCreateStatus] = useState<CreateStatus>('idle');

    // On every opening: the login form can lead to the other one, and then be closed there.
    useEffect(() => {
        if (opened && initialView) {
            setView(initialView);
        }
    }, [initialView, opened]);

    const isBlocked = createStatus === 'loading';

    const blockedHandlers = {
        close: isBlocked ? () => {} : handlers.close,
        open: handlers.open,
        toggle: isBlocked ? () => {} : handlers.toggle,
    };

    return (
        <Modal
            closeOnClickOutside={!isBlocked}
            closeOnEscape={!isBlocked}
            handlers={blockedHandlers}
            opened={opened}
            size="xs"
            withCloseButton={false}
        >
            {view === 'select' && (
                <SelectView
                    onCreateAccount={() => setView('create')}
                    onLogin={() => setView('login')}
                />
            )}
            {view === 'login' && (
                <LoginView
                    baseUrl={baseUrl}
                    onCreateAccount={() => setView('create')}
                    onSuccess={onSuccess}
                />
            )}
            {view === 'create' && (
                <CreateAccountView
                    baseUrl={baseUrl}
                    onStatusChange={setCreateStatus}
                    onSuccess={onSuccess}
                    status={createStatus}
                />
            )}
            {/* Mounted once at the modal level rather than per view: the terms have to be
                readable from the account-creation step in particular, and this way a new
                view can't be added without them. Hidden while a create is in flight, when
                navigating away would abandon a half-provisioned account. */}
            {!isBlocked && (
                <Box pb="md" px="md">
                    <LegalFooterLinks />
                </Box>
            )}
        </Modal>
    );
};

const TextLink = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
    <Text
        c="blue"
        component="a"
        href="#"
        onClick={(event) => {
            event.preventDefault();
            onClick();
        }}
        size="xs"
        style={{ cursor: 'pointer' }}
    >
        {children}
    </Text>
);

function CreateAccountView({
    baseUrl,
    onStatusChange,
    onSuccess,
    status,
}: {
    baseUrl: string;
    onStatusChange: (status: CreateStatus) => void;
    onSuccess: () => void;
    status: CreateStatus;
}) {
    const { t } = useTranslation();
    const [statusMessage, setStatusMessage] = useState('');
    // While signup is open the invite is optional, and out of the way until asked for.
    const signup = useSignupStatus();
    const [hasInvite, setHasInvite] = useState(false);
    const [noRoom, setNoRoom] = useState(false);
    const needsInvite = hasInvite || signup.open === false;
    const { addServer, setCurrentServer } = useAuthStoreActions();
    // The account this form has already made. If signing in to it then fails, "Try again"
    // must only sign in: creating it again would be refused as a used invite.
    const createdUsername = useRef<null | string>(null);

    const badUsernameMessage = t('page.landing.usernameInvalid', {
        defaultValue: 'Use only letters, numbers, - and _ (no spaces).',
    });

    const form = useForm({
        initialValues: {
            email: '',
            password: '',
            token: '',
            username: '',
        },
        validate: {
            password: (value) =>
                value.length < 12
                    ? t('form.validation.minLength', {
                          count: 12,
                          defaultValue: 'Must be at least 12 characters',
                      })
                    : null,
            username: (value) => (isUsableUsername(value.trim()) ? null : badUsernameMessage),
        },
    });

    // True when the refusal was about one field: back to the form, with the reason on it.
    const showOnField = (err: unknown): boolean => {
        if (!(err instanceof PymixCreateError)) return false;
        switch (err.reason) {
            case 'badEmail':
                form.setFieldError(
                    'email',
                    t('page.invite.errorInvalidEmail', {
                        defaultValue: "That doesn't look like a valid email address.",
                    }),
                );
                return true;
            case 'badUsername':
                form.setFieldError('username', badUsernameMessage);
                return true;
            case 'emailTaken':
                form.setFieldError(
                    'email',
                    t('page.landing.emailTaken', {
                        defaultValue: 'This email already has an account. Log in instead.',
                    }),
                );
                return true;
            case 'token':
                form.setFieldError(
                    'token',
                    t('page.landing.tokenInvalid', {
                        defaultValue:
                            "This invite token isn't valid, or has already been used. If you made an account with it, log in instead.",
                    }),
                );
                return true;
            case 'usernameTaken':
                form.setFieldError(
                    'username',
                    t('page.landing.usernameTaken', {
                        defaultValue: 'That username is taken. Pick another.',
                    }),
                );
                return true;
            default:
                return false;
        }
    };

    const failureMessage = (err: any): string => {
        if (err instanceof PymixCreateError) {
            if (err.reason === 'tooMany') {
                return t('page.landing.tooManyAccounts', {
                    defaultValue: 'Too many tries from your network. Try again later.',
                });
            }
            if (err.reason === 'noRoom' && !needsInvite) {
                return t('page.landing.noRoomSelfService', {
                    defaultValue:
                        "There's no room for new accounts right now. Request an invite and we'll email you when there is.",
                });
            }
            return err.reason === 'noRoom'
                ? t('page.landing.noRoom', {
                      defaultValue:
                          "There's no room for new accounts right now. Your invite is still good, so try again later.",
                  })
                : t('page.landing.accountError', {
                      defaultValue: 'Failed to create account. Please try again.',
                  });
        }
        if (createdUsername.current) {
            return t('page.landing.createdNotSignedIn', {
                defaultValue: "Your account is ready, but we couldn't sign you in. Try again.",
            });
        }
        return (
            err?.message ||
            t('page.landing.accountError', {
                defaultValue: 'Failed to create account. Please try again.',
            })
        );
    };

    const handleSubmit = form.onSubmit(async (values) => {
        const username = values.username.trim();
        try {
            onStatusChange('loading');
            setStatusMessage(
                t('page.landing.creatingAccount', {
                    defaultValue: 'Creating your account. This may take a moment...',
                }),
            );

            // 1. Create pymix account
            if (createdUsername.current !== username) {
                await PymixController.create({
                    baseUrl,
                    body: {
                        email: values.email.trim(),
                        password: values.password,
                        source: signupSource(),
                        token: (needsInvite && values.token.trim()) || undefined,
                        username,
                    },
                });
                createdUsername.current = username;
            }

            setStatusMessage(
                t('page.landing.settingUpServices', {
                    defaultValue: 'Setting up your services...',
                }),
            );

            // 2. Authenticate with navidrome + filebrowser and set up server
            // Retry up to 5 times with a 2s pause — the server may need a moment after account creation
            const MAX_LOGIN_ATTEMPTS = 5;
            let serverItem;
            for (let attempt = 1; attempt <= MAX_LOGIN_ATTEMPTS; attempt++) {
                try {
                    serverItem = await authenticateServices({
                        id: findExistingServerId(username),
                        password: values.password,
                        username,
                    });
                    break;
                } catch (loginErr) {
                    if (attempt === MAX_LOGIN_ATTEMPTS) {
                        throw loginErr;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 2000));
                }
            }

            addServer(serverItem);
            setCurrentServer(serverItem);
            await persistServerPassword(values.password, serverItem.id);
            if (getRememberPreference()) {
                setRememberedLogin({ serverId: serverItem.id, username });
            }

            onStatusChange('success');
            setStatusMessage(
                t('page.landing.accountCreated', {
                    defaultValue: 'Account created successfully!',
                }),
            );

            toast.success({
                message: t('form.addServer.success', { postProcess: 'sentenceCase' }),
            });

            // Brief delay so user sees success before closing
            setTimeout(() => {
                onSuccess();
            }, 1000);
        } catch (err: any) {
            if (showOnField(err)) {
                onStatusChange('idle');
                return;
            }
            setNoRoom(err instanceof PymixCreateError && err.reason === 'noRoom' && !needsInvite);
            onStatusChange('error');
            setStatusMessage(failureMessage(err));
        }
    });

    const isSubmitDisabled =
        !form.values.username ||
        !form.values.password ||
        !form.values.email ||
        (needsInvite && !form.values.token);

    if (status === 'loading' || status === 'success') {
        return (
            <Stack align="center" gap="md" p="xl">
                {status === 'loading' && <Spinner />}
                <Text c={status === 'success' ? 'green' : 'dimmed'} size="sm" ta="center">
                    {statusMessage}
                </Text>
            </Stack>
        );
    }

    if (status === 'error') {
        return (
            <Stack align="center" gap="md" p="xl">
                <Text c="red" size="sm" ta="center">
                    {statusMessage}
                </Text>
                {noRoom && (
                    <Button
                        fullWidth
                        onClick={() => openInviteRequest('createAccount')}
                        variant="filled"
                    >
                        {t('page.invite.cta', {
                            defaultValue: 'Request an invite',
                            postProcess: 'sentenceCase',
                        })}
                    </Button>
                )}
                <Button fullWidth onClick={() => onStatusChange('idle')} variant="default">
                    {t('common.tryAgain', {
                        defaultValue: 'Try again',
                        postProcess: 'sentenceCase',
                    })}
                </Button>
            </Stack>
        );
    }

    return (
        <form onSubmit={handleSubmit}>
            <Stack gap="md" p="md">
                <TextTitle order={4}>
                    {t('common.create', { defaultValue: 'Create', postProcess: 'titleCase' })}{' '}
                    Account
                </TextTitle>
                <Stack gap="sm">
                    <TextInput
                        data-autofocus
                        label={t('form.addServer.input', {
                            context: 'username',
                            postProcess: 'titleCase',
                        })}
                        required
                        size="sm"
                        variant="filled"
                        {...AS_TYPED}
                        {...form.getInputProps('username')}
                    />
                    <TextInput
                        label="Email"
                        required
                        size="sm"
                        type="email"
                        variant="filled"
                        {...form.getInputProps('email')}
                    />
                    <PasswordInput
                        label={t('form.addServer.input', {
                            context: 'password',
                            postProcess: 'titleCase',
                        })}
                        minLength={12}
                        required
                        size="sm"
                        variant="filled"
                        {...form.getInputProps('password')}
                    />
                    {needsInvite && (
                        <>
                            <TextInput
                                label="Invite Token"
                                required
                                size="sm"
                                variant="filled"
                                {...AS_TYPED}
                                {...form.getInputProps('token')}
                            />
                            {/* Without this the form is a wall: a required field with no stated
                                way to obtain a value, so the user simply leaves. */}
                            <Text c="dimmed" size="xs">
                                {t('page.landing.inviteTokenHint', {
                                    defaultValue: 'You need an invite to join right now. No token?',
                                })}{' '}
                                <TextLink onClick={() => openInviteRequest('createAccount')}>
                                    {t('page.invite.cta', {
                                        defaultValue: 'Request an invite',
                                        postProcess: 'sentenceCase',
                                    })}
                                </TextLink>
                            </Text>
                        </>
                    )}
                    {!needsInvite && (
                        <Text c="dimmed" data-testid="self-signup-offer" size="xs">
                            {t('page.signup.offer', {
                                defaultValue:
                                    'Free, with every feature and {{storage}} of storage.',
                                storage: signup.storage,
                            })}{' '}
                            <TextLink onClick={() => setHasInvite(true)}>
                                {t('page.signup.haveInvite', {
                                    defaultValue: 'I have an invite',
                                })}
                            </TextLink>
                        </Text>
                    )}
                </Stack>
                <Button disabled={isSubmitDisabled} fullWidth type="submit" variant="filled">
                    {t('common.create', { defaultValue: 'Create', postProcess: 'titleCase' })}{' '}
                    Account
                </Button>
                <Text c="dimmed" size="xs" ta="center">
                    {t('page.signup.agree', {
                        defaultValue:
                            'By creating an account you confirm you are 18 or over and accept the terms below.',
                    })}
                </Text>
            </Stack>
        </form>
    );
}

function LoginView({
    baseUrl,
    onCreateAccount,
    onSuccess,
}: {
    baseUrl: string;
    onCreateAccount: () => void;
    onSuccess: () => void;
}) {
    const { t } = useTranslation();
    const [isLoading, setIsLoading] = useState(false);

    const form = useForm({
        initialValues: {
            password: '',
            rememberCredentials: getRememberPreference(),
            username: '',
        },
        validate: {
            password: (value) =>
                value.length < 12
                    ? t('form.validation.minLength', {
                          count: 12,
                          defaultValue: 'Must be at least 12 characters',
                      })
                    : null,
        },
    });

    // Pre-fill the saved credentials on mount so a logged-out user can log back in
    // without re-typing them. Only when "remember me" was left on.
    useEffect(() => {
        if (!getRememberPreference()) return;
        const remembered = getRememberedLogin();
        if (!remembered) return;

        let cancelled = false;
        credentialStore.get(remembered.serverId).then((password) => {
            if (cancelled) return;
            form.setFieldValue('username', remembered.username);
            if (password) form.setFieldValue('password', password);
        });

        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleSubmit = form.onSubmit(async (values) => {
        try {
            setIsLoading(true);
            setRememberPreference(values.rememberCredentials);
            if (!values.rememberCredentials) setRememberedLogin(null);

            await loginWithPymix({
                baseUrl,
                password: values.password,
                remember: values.rememberCredentials,
                username: values.username.trim(),
            });

            toast.success({
                message: t('form.addServer.success', { postProcess: 'sentenceCase' }),
            });
            onSuccess();
        } catch (err: any) {
            const reason = err instanceof PymixLoginError ? err.reason : null;
            if (reason === 'wrong') {
                form.setFieldError(
                    'password',
                    t('page.landing.loginWrong', {
                        defaultValue: "That username and password don't match. Check both.",
                    }),
                );
            } else if (reason === 'tooMany') {
                form.setFieldError(
                    'password',
                    t('page.landing.loginTooMany', {
                        defaultValue: 'Too many tries. Wait a minute, then log in again.',
                    }),
                );
            } else {
                toast.error({ message: err?.message });
            }
        } finally {
            setIsLoading(false);
        }
    });

    const isSubmitDisabled = !form.values.username || !form.values.password;

    return (
        <form onSubmit={handleSubmit}>
            <Stack gap="md" p="md">
                <TextTitle order={4}>
                    {t('common.login', { defaultValue: 'Login', postProcess: 'titleCase' })}
                </TextTitle>
                <Stack gap="sm">
                    <TextInput
                        data-autofocus
                        label={t('form.addServer.input', {
                            context: 'username',
                            postProcess: 'titleCase',
                        })}
                        required
                        size="sm"
                        variant="filled"
                        {...AS_TYPED}
                        {...form.getInputProps('username')}
                    />
                    <PasswordInput
                        label={t('form.addServer.input', {
                            context: 'password',
                            postProcess: 'titleCase',
                        })}
                        minLength={12}
                        required
                        size="sm"
                        variant="filled"
                        {...form.getInputProps('password')}
                    />
                    <Checkbox
                        label={t('common.rememberMe', {
                            defaultValue: 'Remember me',
                            postProcess: 'sentenceCase',
                        })}
                        {...form.getInputProps('rememberCredentials', { type: 'checkbox' })}
                    />
                </Stack>
                <Button
                    disabled={isSubmitDisabled}
                    fullWidth
                    loading={isLoading}
                    type="submit"
                    variant="filled"
                >
                    {t('common.login', { defaultValue: 'Login', postProcess: 'titleCase' })}
                </Button>
                <Text c="dimmed" size="xs" ta="center">
                    {t('page.landing.noAccount', { defaultValue: 'No account yet?' })}{' '}
                    <TextLink onClick={onCreateAccount}>
                        {t('page.landing.createAccount', {
                            defaultValue: 'Create account',
                            postProcess: 'sentenceCase',
                        })}
                    </TextLink>
                </Text>
                <ContactLine about="Logging in" ta="center" />
            </Stack>
        </form>
    );
}

function SelectView({
    onCreateAccount,
    onLogin,
}: {
    onCreateAccount: () => void;
    onLogin: () => void;
}) {
    const { t } = useTranslation();

    return (
        <Stack gap="lg" p="md">
            <Stack align="center" gap="xs">
                <TextTitle order={4}>
                    {t('common.welcome', { defaultValue: 'Welcome', postProcess: 'sentenceCase' })}
                </TextTitle>
                <Text c="dimmed" size="sm" ta="center">
                    Login to an existing account or create a new one.
                </Text>
            </Stack>
            <Stack gap="sm">
                <Button fullWidth onClick={onLogin} variant="filled">
                    {t('common.login', { defaultValue: 'Login', postProcess: 'titleCase' })}
                </Button>
                <Button fullWidth onClick={onCreateAccount} variant="default">
                    {t('common.create', { defaultValue: 'Create', postProcess: 'titleCase' })}{' '}
                    Account
                </Button>
            </Stack>
        </Stack>
    );
}
