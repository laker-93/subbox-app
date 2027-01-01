import isElectron from 'is-electron';
import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaDiscord } from 'react-icons/fa6';

// The Subbox app icon — the same artwork electron-builder ships as the desktop
// icon (`assets/icons/icon.png`). `src/renderer/assets/icons/` still holds the
// upstream Feishin icons; don't import the logo from there.
import logo from '../../../../../assets/icons/512x512.png';
import {
    COPY,
    DOWNLOADS,
    guideHref,
    type GuideLinkCopy,
    iconName,
    type ShowcaseImage,
    VIDEO_EMBED_URL,
} from './landing-content';
import styles from './landing-page.module.css';

// Screenshots, at 2x, cropped to the main pane. This page is public, so none shows
// anyone's real library:
// - `prep` (the whole window), `prep-loop` and `prep-cues` (the main pane): the prep
//   view of Luke Wright's "Swept from the Source", which he holds the rights to, on
//   the local dev stack, with its grid and cues set by hand.
// - `tracks`: the prod demo library (Creative Commons music; credits in the app's
//   About tab), taken from the web player as `demo`.
// - `sync`: the Rekordbox guide's preview step (`public/setup/img/rb-preview.png`),
//   cropped above the guide's click outline.
// - `overview-video`: the overview video's YouTube thumbnail.
import videoPoster from '/@/renderer/assets/landing/overview-video.webp';
import prepCuesShot from '/@/renderer/assets/landing/prep-cues.webp';
import prepLoopShot from '/@/renderer/assets/landing/prep-loop.webp';
import prepShot from '/@/renderer/assets/landing/prep.webp';
import rekordboxLogo from '/@/renderer/assets/landing/rekordbox.svg';
import seratoLogo from '/@/renderer/assets/landing/serato.svg';
import syncShot from '/@/renderer/assets/landing/sync.webp';
import tracksShot from '/@/renderer/assets/landing/tracks.webp';
import { urlConfig } from '/@/renderer/config/url-config';
import { openInviteRequest } from '/@/renderer/features/invite/store/invite-request-store';
import { useLegalLinks } from '/@/renderer/features/shared/hooks/use-legal-links';
import { useSignupStatus } from '/@/renderer/features/signup/hooks/use-signup';
import { thisComputer } from '/@/renderer/features/signup/utils/computer';
import { countSiteEvent } from '/@/renderer/features/signup/utils/site-visit';
import { Button } from '/@/shared/components/button/button';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { HELP_EMAIL } from '/@/shared/constants/contact';

/** While accounts can be made without an invite, the page offers one instead of the form. */
interface JoinProps {
    signup: { open: boolean; storage: string };
}

interface LandingPageProps {
    /** Omitted when no demo account is configured for this build — the button then doesn't render. */
    demoLoading?: boolean;
    onCreateAccount: () => void;
    onLogin: () => void;
    onTryDemo?: () => void;
}

const withStorage = (text: string, storage: string) => text.replace('{storage}', storage);

const SHOWCASE_IMAGES: Record<ShowcaseImage, string> = {
    grid: prepCuesShot,
    library: tracksShot,
    prep: prepLoopShot,
    sync: syncShot,
};

const icon = (name: string) => iconName(name, AppIcon);

// The router is a hash router, so an `href="#faq"` would be read as a route and leave
// the landing page. The in-page links scroll instead.
const SECTION_LINKS = [
    { id: 'landing-how', label: COPY.nav.howItWorks },
    { id: 'landing-features', label: COPY.nav.features },
    { id: 'landing-guides', label: COPY.nav.guides },
    { id: 'landing-faq', label: COPY.nav.faq },
];

const scrollToSection = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export const LandingPage = (props: LandingPageProps) => {
    // The desktop app shows only the sign-in hero: someone who has installed Sub-box
    // doesn't need it sold to them, and the guides the sections link to are files on
    // the web server, not in the app bundle. On the web this is the front page of
    // sub-box.net, so it carries the whole story.
    const rich = !isElectron();
    // Until pymix answers, the page shows what it usually will: Create account checks again.
    const { open, storage } = useSignupStatus();
    const signup = { open: open !== false, storage };

    useEffect(() => {
        countSiteEvent('visit');
        if (thisComputer() === 'phone') countSiteEvent('phone_visit');
    }, []);

    return (
        <div className={styles.page} data-rich={rich || undefined}>
            {rich ? (
                <>
                    <TopBar {...props} />
                    <WebHero {...props} signup={signup} />
                    <WorksWith />
                    <OverviewVideo />
                    <HowItWorks />
                    <Showcases />
                    <MoreFeatures />
                    <Guides />
                    <Faq signup={signup} />
                    <ClosingCta {...props} signup={signup} />
                    <Footer {...props} signup={signup} />
                </>
            ) : (
                <DesktopHero {...props} signup={signup} />
            )}
        </div>
    );
};

const Brand = () => (
    <span className={styles.brand}>
        {/* Decorative: the wordmark beside it already says "sub-box". */}
        <img alt="" className={styles['brand-logo']} src={logo} />
        <span className={styles['brand-name']}>sub-box</span>
    </span>
);

const HeroShot = ({ alt }: { alt: string }) => (
    // A music app whose landing page shows no product makes "Try the demo" a blind
    // click. Beside the copy on wide screens; below the CTAs when stacked, so the
    // buttons stay above the fold on a phone.
    <figure className={styles['hero-shot']}>
        <img alt={alt} className={styles.shot} height={1800} src={prepShot} width={2880} />
    </figure>
);

const TopBar = ({ demoLoading, onLogin, onTryDemo }: LandingPageProps) => (
    <header className={styles['top-bar']}>
        <div className={styles['top-bar-inner']}>
            <Brand />
            <nav aria-label="Page sections" className={styles['top-nav']}>
                {SECTION_LINKS.map((link) => (
                    <button
                        className={styles['top-nav-link']}
                        key={link.id}
                        onClick={() => scrollToSection(link.id)}
                        type="button"
                    >
                        {link.label}
                    </button>
                ))}
                <a
                    aria-label={COPY.nav.discord}
                    className={`${styles['top-nav-link']} ${styles['top-nav-discord']}`}
                    href={urlConfig.discord}
                    rel="noopener noreferrer"
                    target="_blank"
                >
                    <FaDiscord aria-hidden size="1.25rem" />
                    <span>{COPY.nav.discord}</span>
                </a>
            </nav>
            <div className={styles['top-bar-actions']}>
                <Button onClick={onLogin} size="sm" variant="subtle">
                    {COPY.nav.login}
                </Button>
                {onTryDemo && (
                    <Button loading={demoLoading} onClick={onTryDemo} size="sm" variant="filled">
                        {COPY.nav.tryDemo}
                    </Button>
                )}
            </div>
        </div>
    </header>
);

// "Already invited? {logIn} or {createAccount}." with the two tokens made links.
const SignInLine = ({ onCreateAccount, onLogin, signup }: JoinProps & LandingPageProps) => {
    const line = signup.open ? COPY.signup.signInLine : COPY.hero.signInLine;
    const parts = line.split(/(\{logIn\}|\{createAccount\})/);
    return (
        <p className={styles.quiet}>
            {parts.map((part, index) => {
                if (part === '{logIn}')
                    return (
                        <TextButton key={index} onClick={onLogin}>
                            {COPY.hero.logIn}
                        </TextButton>
                    );
                if (part === '{createAccount}')
                    return (
                        <TextButton key={index} onClick={onCreateAccount}>
                            {COPY.hero.createAccount}
                        </TextButton>
                    );
                return <Fragment key={index}>{part}</Fragment>;
            })}
        </p>
    );
};

const WebHero = (props: JoinProps & LandingPageProps) => {
    const { demoLoading, onCreateAccount, onTryDemo, signup } = props;

    return (
        <section className={styles.hero}>
            <div className={styles['hero-copy']}>
                <p className={styles.eyebrow}>{COPY.hero.eyebrow}</p>
                <h1 className={styles['hero-title']}>{COPY.hero.title}</h1>
                <p className={styles['hero-lede']}>{COPY.hero.lede}</p>

                {/* One primary action; the invite request is the second. Log in sits in
                    the top bar and the line below. */}
                <Stack className={styles['hero-actions']} gap="sm">
                    {onTryDemo && (
                        <Tooltip
                            events={{ focus: true, hover: true, touch: true }}
                            label={COPY.hero.tryDemoHint}
                            openDelay={200}
                            position="bottom"
                            w={280}
                        >
                            <Button
                                fullWidth
                                loading={demoLoading}
                                onClick={onTryDemo}
                                size="lg"
                                variant="filled"
                            >
                                {COPY.hero.tryDemo}
                            </Button>
                        </Tooltip>
                    )}
                    <Button
                        fullWidth
                        onClick={signup.open ? onCreateAccount : () => openInviteRequest('landing')}
                        size="lg"
                        variant={onTryDemo ? 'default' : 'filled'}
                    >
                        {signup.open ? COPY.signup.cta : COPY.hero.requestInvite}
                    </Button>
                </Stack>

                <div className={styles['hero-footer']}>
                    <SignInLine {...props} />
                </div>
            </div>
            <HeroShot alt={COPY.hero.imageAlt} />
        </section>
    );
};

// The desktop app's sign-in screen: unchanged in shape, and still translated.
const DesktopHero = ({
    demoLoading,
    onCreateAccount,
    onLogin,
    onTryDemo,
    signup,
}: JoinProps & LandingPageProps) => {
    const { t } = useTranslation();
    const legalLinks = useLegalLinks();

    return (
        <section className={styles.hero}>
            <div className={styles['hero-copy']}>
                <div className={styles['hero-brand']}>
                    <img alt="" className={styles['hero-logo']} src={logo} />
                    <h1 className={styles['hero-wordmark']}>sub-box</h1>
                </div>

                {/* No sentenceCase here: it lower-cases everything after the first
                    word, which turns "DJ library" into "dj library". */}
                <p className={styles['hero-tagline']}>
                    {t('page.landing.tagline', { defaultValue: 'Your DJ library on any device.' })}
                </p>

                {/* One primary action. Everything else is deliberately quieter: four
                    equal-weight buttons was choice paralysis at the exact moment we
                    want one obvious next step. */}
                <Stack className={styles['hero-actions']} gap="sm">
                    {onTryDemo && (
                        <Tooltip
                            events={{ focus: true, hover: true, touch: true }}
                            label={t('page.landing.tryDemoHint', {
                                defaultValue: 'explore a sample collection of license-free music.',
                            })}
                            openDelay={200}
                            position="bottom"
                            w={280}
                        >
                            <Button
                                fullWidth
                                loading={demoLoading}
                                onClick={onTryDemo}
                                size="lg"
                                variant="filled"
                            >
                                {t('page.landing.tryDemo', {
                                    defaultValue: 'demo',
                                    postProcess: 'titleCase',
                                })}
                            </Button>
                        </Tooltip>
                    )}
                    {/* Login leads when there is no demo account, rather than leaving
                        the page with no primary action. */}
                    <Button
                        fullWidth
                        onClick={onLogin}
                        size="lg"
                        variant={onTryDemo ? 'default' : 'filled'}
                    >
                        {t('common.login', { defaultValue: 'Login', postProcess: 'titleCase' })}
                    </Button>
                </Stack>

                <div className={styles['hero-footer']}>
                    {signup.open ? (
                        <p className={styles.quiet}>
                            {t('page.signup.offer', {
                                defaultValue:
                                    'Free, with every feature and {{storage}} of storage.',
                                storage: signup.storage,
                            })}
                        </p>
                    ) : (
                        <p className={styles.quiet}>
                            {t('page.landing.privateBeta', {
                                defaultValue: 'sub-box is in private beta.',
                            })}{' '}
                            <TextButton onClick={() => openInviteRequest('landing')}>
                                {t('page.invite.cta', {
                                    defaultValue: 'Request an invite',
                                    postProcess: 'sentenceCase',
                                })}
                            </TextButton>
                        </p>
                    )}
                    <div className={styles['link-row']}>
                        <TextButton onClick={onCreateAccount}>
                            {t('page.landing.createAccount', {
                                defaultValue: 'Create account',
                                postProcess: 'sentenceCase',
                            })}
                        </TextButton>
                        <span className={styles.separator}>·</span>
                        <ExternalLink href={urlConfig.discord}>
                            {t('common.joinTheCommunity', {
                                defaultValue: 'Join the community',
                                postProcess: 'sentenceCase',
                            })}
                        </ExternalLink>
                    </div>
                    {/* The only screen an unauthenticated visitor reaches in the desktop
                        app, so it carries the legal links: a rightsholder or regulator
                        must find them without an account. */}
                    <div className={styles['legal-row']}>
                        {legalLinks.map((link, index) => (
                            <Fragment key={link.href}>
                                {index > 0 && <span className={styles.separator}>·</span>}
                                <ExternalLink href={link.href}>{link.label}</ExternalLink>
                            </Fragment>
                        ))}
                    </div>
                </div>
            </div>
            <HeroShot alt={COPY.hero.imageAlt} />
        </section>
    );
};

const SectionHead = ({
    eyebrow,
    id,
    lede,
    title,
}: {
    eyebrow: string;
    id: string;
    lede?: string;
    title?: string;
}) => (
    // A title or lede deleted from landing-copy.json is simply not drawn. The id moves
    // to the eyebrow then, so the top bar's links still have somewhere to scroll to.
    <div className={styles['section-head']}>
        <p className={styles.eyebrow} id={title ? undefined : id}>
            {eyebrow}
        </p>
        {title && (
            <h2 className={styles['section-title']} id={id}>
                {title}
            </h2>
        )}
        {lede && <p className={styles['section-lede']}>{lede}</p>}
    </div>
);

const WorksWith = () => (
    <section aria-label={COPY.worksWith.label} className={styles['works-with']}>
        <span className={styles['works-with-label']}>{COPY.worksWith.label}</span>
        <ul className={styles.chips}>
            {COPY.worksWith.items.map((item) => (
                <li className={styles.chip} key={item}>
                    {item}
                </li>
            ))}
        </ul>
    </section>
);

// The player is only added once play is pressed: until then the page sends nothing to
// YouTube (the privacy page says we load no third-party tracking), and it stays light.
const OverviewVideo = () => {
    const [playing, setPlaying] = useState(false);
    const c = COPY.video;

    return (
        <section aria-label={c.title} className={styles.section}>
            <div className={styles.video}>
                {playing ? (
                    <iframe
                        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                        allowFullScreen
                        className={styles['video-frame']}
                        // The play button had the focus and is gone; keep keyboard users here.
                        ref={(frame) => frame?.focus()}
                        // YouTube refuses to play an embed that sends no referrer.
                        referrerPolicy="strict-origin-when-cross-origin"
                        src={VIDEO_EMBED_URL}
                        title={c.title}
                    />
                ) : (
                    <button
                        aria-label={c.play}
                        className={styles['video-play']}
                        onClick={() => setPlaying(true)}
                        type="button"
                    >
                        <img alt="" height={720} src={videoPoster} width={1280} />
                        <span className={styles['video-badge']}>
                            <Icon fill="inherit" icon="mediaPlay" size="lg" />
                            {c.play}
                        </span>
                    </button>
                )}
            </div>
        </section>
    );
};

const HowItWorks = () => {
    const c = COPY.howItWorks;
    return (
        <section className={styles.section}>
            <SectionHead eyebrow={c.eyebrow} id="landing-how" lede={c.lede} title={c.title} />
            <ol className={styles.steps}>
                {c.steps.map((step, index) => (
                    <li className={styles.card} key={step.title}>
                        <div className={styles['step-top']}>
                            <span className={styles['step-number']}>{index + 1}</span>
                            <Icon color="primary" icon={icon(step.icon)} size="xl" />
                        </div>
                        <h3 className={styles['card-title']}>{step.title}</h3>
                        <p className={styles['card-body']}>{step.body}</p>
                    </li>
                ))}
            </ol>
            <p className={styles['section-foot']}>
                <GuideLink link={c.guideLink} />
            </p>
        </section>
    );
};

const Showcases = () => {
    const c = COPY.features;
    return (
        <section className={styles.section}>
            <SectionHead eyebrow={c.eyebrow} id="landing-features" lede={c.lede} title={c.title} />
            <div className={styles.showcases}>
                {c.showcases.map((item) => (
                    <article className={styles.showcase} key={item.title}>
                        <div className={styles['showcase-copy']}>
                            <p className={styles.eyebrow}>{item.eyebrow}</p>
                            <h3 className={styles['showcase-title']}>{item.title}</h3>
                            <p className={styles['showcase-lede']}>{item.lede}</p>
                            <ul className={styles.bullets}>
                                {item.bullets.map((bullet) => (
                                    <li key={bullet}>{bullet}</li>
                                ))}
                            </ul>
                            {item.guideLink && <GuideLink link={item.guideLink} />}
                        </div>
                        {item.image === 'sync' ? (
                            <figure
                                aria-label={item.imageAlt}
                                className={styles['showcase-logos']}
                                role="img"
                            >
                                <img alt="" className={styles['format-logo']} src={rekordboxLogo} />
                                <Icon color="muted" icon="arrowLeftRight" size="xl" />
                                <img alt="" className={styles['format-logo']} src={seratoLogo} />
                            </figure>
                        ) : (
                            <figure className={styles['showcase-shot']}>
                                <img
                                    alt={item.imageAlt}
                                    className={styles.shot}
                                    loading="lazy"
                                    src={SHOWCASE_IMAGES[item.image] ?? tracksShot}
                                />
                            </figure>
                        )}
                    </article>
                ))}
            </div>
        </section>
    );
};

const MoreFeatures = () => {
    const c = COPY.more;
    return (
        <section className={styles.section}>
            <SectionHead eyebrow={c.eyebrow} id="landing-more" title={c.title} />
            <ul className={styles.grid}>
                {c.cards.map((card) => (
                    <li className={styles.card} key={card.title}>
                        <Icon color="primary" icon={icon(card.icon)} size="xl" />
                        <h3 className={styles['card-title']}>{card.title}</h3>
                        <p className={styles['card-body']}>{card.body}</p>
                        {card.guideLink && <GuideLink link={card.guideLink} />}
                    </li>
                ))}
            </ul>
            <p className={styles['section-foot']}>
                <GuideLink link={c.overviewLink} />
            </p>
        </section>
    );
};

const Guides = () => {
    const c = COPY.guides;
    return (
        <section className={styles.section}>
            <SectionHead eyebrow={c.eyebrow} id="landing-guides" lede={c.lede} title={c.title} />
            <ul className={styles['guide-grid']}>
                {c.cards.map((card) => (
                    <li key={card.title}>
                        <a className={styles['guide-card']} href={guideHref(card.to)}>
                            <Icon color="primary" icon={icon(card.icon)} size="lg" />
                            <span className={styles['card-title']}>{card.title}</span>
                            <span className={styles['card-body']}>{card.body}</span>
                            <span className={styles['guide-more']}>
                                {c.readMore} <Icon icon="arrowRight" size="sm" />
                            </span>
                        </a>
                    </li>
                ))}
            </ul>
        </section>
    );
};

const withContactLinks = (text: string) =>
    text.split(/(\{discord\}|\{email\})/).map((part, index) =>
        part === '{discord}' ? (
            <ExternalLink href={urlConfig.discord} key={index}>
                {COPY.nav.discord}
            </ExternalLink>
        ) : part === '{email}' ? (
            <ExternalLink href={`mailto:${HELP_EMAIL}`} key={index}>
                {HELP_EMAIL}
            </ExternalLink>
        ) : (
            part
        ),
    );

const Faq = ({ signup }: JoinProps) => (
    <section className={styles.section}>
        <SectionHead eyebrow={COPY.faq.eyebrow} id="landing-faq" title={COPY.faq.title} />
        <div className={styles.faq}>
            {COPY.faq.items.map((item) => (
                <details className={styles['faq-item']} key={item.q}>
                    <summary className={styles['faq-q']}>
                        <span>{item.q}</span>
                        <Icon className={styles['faq-chevron']} icon="arrowDownS" size="md" />
                    </summary>
                    <p className={styles['faq-a']}>
                        {signup.open && item.id === 'account'
                            ? withStorage(COPY.signup.faqAnswer, signup.storage)
                            : withContactLinks(item.a)}
                    </p>
                </details>
            ))}
        </div>
    </section>
);

const ClosingCta = ({
    demoLoading,
    onCreateAccount,
    onTryDemo,
    signup,
}: JoinProps & LandingPageProps) => (
    <section className={styles.closing}>
        <h2 className={styles['closing-title']}>{COPY.closing.title}</h2>
        <p className={styles['section-lede']}>
            {signup.open ? COPY.signup.closingLede : COPY.closing.lede}
        </p>
        <div className={styles['closing-actions']}>
            {onTryDemo && (
                <Button loading={demoLoading} onClick={onTryDemo} size="lg" variant="filled">
                    {COPY.closing.tryDemo}
                </Button>
            )}
            <Button
                onClick={signup.open ? onCreateAccount : () => openInviteRequest('landing')}
                size="lg"
                variant={onTryDemo ? 'default' : 'filled'}
            >
                {signup.open ? COPY.signup.cta : COPY.closing.requestInvite}
            </Button>
        </div>
    </section>
);

const Footer = ({ onCreateAccount, onTryDemo, signup }: JoinProps & LandingPageProps) => {
    const legalLinks = useLegalLinks();
    const c = COPY.footer;

    return (
        <footer className={styles.footer}>
            <div className={styles['footer-inner']}>
                <div className={styles['footer-brand']}>
                    <Brand />
                    <p className={styles.quiet}>{c.tagline}</p>
                </div>
                <FooterGroup title={c.getSubboxTitle}>
                    {DOWNLOADS.map((d) => (
                        <a
                            className={styles['footer-link']}
                            href={d.href}
                            key={d.href}
                            onClick={() => countSiteEvent('download')}
                        >
                            {c.downloadPrefix} {d.label}
                        </a>
                    ))}
                    {onTryDemo && <FooterButton onClick={onTryDemo}>{c.tryDemo}</FooterButton>}
                    {!signup.open && (
                        <FooterButton onClick={() => openInviteRequest('landing')}>
                            {c.requestInvite}
                        </FooterButton>
                    )}
                    <FooterButton onClick={onCreateAccount}>{c.createAccount}</FooterButton>
                </FooterGroup>
                <FooterGroup title={c.guidesTitle}>
                    {c.guideLinks.map((link) => (
                        <a
                            className={styles['footer-link']}
                            href={guideHref(link.to)}
                            key={link.label}
                        >
                            {link.label}
                        </a>
                    ))}
                </FooterGroup>
                <FooterGroup title={c.communityTitle}>
                    <a
                        className={styles['footer-link']}
                        href={urlConfig.discord}
                        rel="noopener noreferrer"
                        target="_blank"
                    >
                        {c.discord}
                    </a>
                    <a className={styles['footer-link']} href={`mailto:${HELP_EMAIL}`}>
                        {c.email}
                    </a>
                </FooterGroup>
                {/* Required, not promoted: a rightsholder or regulator must be able to
                    find the terms and the reporting route without an account. */}
                <FooterGroup title={c.legalTitle}>
                    {legalLinks.map((link) => (
                        <a
                            className={styles['footer-link']}
                            href={link.href}
                            key={link.href}
                            rel="noopener noreferrer"
                            target="_blank"
                        >
                            {link.label}
                        </a>
                    ))}
                </FooterGroup>
            </div>
            <p className={styles['footer-note']}>{c.note}</p>
        </footer>
    );
};

const FooterGroup = ({ children, title }: { children: ReactNode; title: string }) => (
    <div className={styles['footer-group']}>
        <h3 className={styles['footer-title']}>{title}</h3>
        {children}
    </div>
);

const FooterButton = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
    <button className={styles['footer-link']} onClick={onClick} type="button">
        {children}
    </button>
);

// Text links, not buttons: these are the actions we deliberately do not want
// competing with the primary button for attention.
const TextButton = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
    <button className={styles['text-link']} onClick={onClick} type="button">
        {children}
    </button>
);

const ExternalLink = ({ children, href }: { children: ReactNode; href: string }) => (
    <a className={styles['text-link']} href={href} rel="noopener noreferrer" target="_blank">
        {children}
    </a>
);

const GuideLink = ({ link }: { link: GuideLinkCopy }) => (
    <a className={styles['guide-link']} href={guideHref(link.to)}>
        {link.label} <Icon icon="arrowRight" size="sm" />
    </a>
);
