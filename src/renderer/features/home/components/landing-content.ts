import type { AppIcon } from '/@/shared/components/icon/icon';

import rawCopy from './landing-copy.json';

// The web landing page's words live in `landing-copy.json`, so they can be edited
// without touching code. This file holds what the copy refers to by name (guide URLs,
// downloads) and the shape the copy is read as. JSON strings can't be typed as icon or
// guide names, so `guideHref` and `iconName` check them at runtime instead: a misspelt
// name warns in the console and falls back, rather than breaking the page.
//
// English only, like the static guides it links to (`public/setup*.html`,
// `public/guides.html`, `public/overview.html`). The desktop app's compact sign-in
// screen keeps its translated strings (`page.landing.*`).
//
// Every feature claim in the copy is one `overview.html` already makes, and that
// page's claims were checked against the app (docs/SETUP_GUIDES.md). Keep them in step.

// The guides are static files served beside the app (`src/renderer/public/`), so they
// are only reachable on the web build, which is the only build that shows these
// sections. Explicit filenames: a bare `/setup/` falls through to the SPA.
export const GUIDE_URLS = {
    aiAssistant: '/setup/ai-assistant.html',
    artwork: '/setup/artwork.html',
    autoCues: '/setup/auto-cues.html',
    featureGuides: '/guides.html',
    gettingStarted: '/setup.html',
    gridFixes: '/setup/grid-fixes.html',
    macQuickStart: '/setup/mac-quick-start.html',
    macRekordbox: '/setup/mac-rekordbox.html',
    macSerato: '/setup/mac-serato.html',
    overview: '/overview.html',
    phone: '/setup/phone.html',
    windowsQuickStart: '/setup/windows-quick-start.html',
    windowsRekordbox: '/setup/windows-rekordbox.html',
    windowsSerato: '/setup/windows-serato.html',
} as const;

// Release assets carry no version in their names (subbox-app#276), so `latest` always
// resolves. If `artifactName` in electron-builder.yml changes, these break.
const RELEASES = 'https://github.com/laker-93/subbox-app/releases/latest/download';
export const DOWNLOAD_URLS = {
    linux: `${RELEASES}/Subbox-linux-x86_64.AppImage`,
    macArm: `${RELEASES}/Subbox-mac-arm64.dmg`,
    macIntel: `${RELEASES}/Subbox-mac-x64.dmg`,
    windows: `${RELEASES}/Subbox-win.exe`,
} as const;
export const DOWNLOADS = [
    { href: DOWNLOAD_URLS.macArm, label: 'Mac (Apple silicon)' },
    { href: DOWNLOAD_URLS.macIntel, label: 'Mac (Intel)' },
    { href: DOWNLOAD_URLS.windows, label: 'Windows' },
] as const;

// The overview video, on the subbox YouTube channel. `youtube-nocookie.com` is YouTube's
// privacy-enhanced player. `rel=0` keeps the end-screen suggestions to our own channel.
export const VIDEO_EMBED_URL =
    'https://www.youtube-nocookie.com/embed/ZG3aDoYhAjk?autoplay=1&rel=0&playsinline=1';

export interface GuideLinkCopy {
    label: string;
    to: string;
}
export type GuideName = keyof typeof GUIDE_URLS;
export interface LandingCopy {
    closing: { lede: string; requestInvite: string; title: string; tryDemo: string };
    faq: { eyebrow: string; items: { a: string; id?: string; q: string }[]; title: string };
    features: {
        eyebrow: string;
        lede?: string;
        showcases: {
            bullets: string[];
            eyebrow: string;
            guideLink?: GuideLinkCopy;
            image: ShowcaseImage;
            imageAlt: string;
            lede: string;
            title: string;
        }[];
        title?: string;
    };
    footer: {
        communityTitle: string;
        createAccount: string;
        discord: string;
        downloadPrefix: string;
        email: string;
        getSubboxTitle: string;
        guideLinks: GuideLinkCopy[];
        guidesTitle: string;
        legalTitle: string;
        note: string;
        requestInvite: string;
        tagline: string;
        tryDemo: string;
    };
    guides: {
        cards: { body: string; icon: string; title: string; to: string }[];
        eyebrow: string;
        lede: string;
        readMore: string;
        title: string;
    };
    hero: {
        createAccount: string;
        eyebrow: string;
        imageAlt: string;
        lede: string;
        logIn: string;
        requestInvite: string;
        signInLine: string;
        title: string;
        tryDemo: string;
        tryDemoHint: string;
    };
    howItWorks: {
        eyebrow: string;
        guideLink: GuideLinkCopy;
        lede: string;
        steps: { body: string; icon: string; title: string }[];
        title?: string;
    };
    more: {
        cards: { body: string; guideLink?: GuideLinkCopy; icon: string; title: string }[];
        eyebrow: string;
        overviewLink: GuideLinkCopy;
        title: string;
    };
    nav: {
        discord: string;
        faq: string;
        features: string;
        guides: string;
        howItWorks: string;
        login: string;
        tryDemo: string;
    };
    /** Used instead of the invite texts while accounts can be made without an invite. */
    signup: {
        closingLede: string;
        cta: string;
        faqAnswer: string;
        signInLine: string;
    };
    video: { play: string; title: string };
    worksWith: { items: string[]; label: string };
}

export type ShowcaseImage = 'grid' | 'library' | 'prep' | 'sync';

type IconName = keyof typeof AppIcon;

export const COPY = rawCopy as unknown as LandingCopy;

export const guideHref = (to: string): string => {
    if (to in GUIDE_URLS) return GUIDE_URLS[to as GuideName];
    console.warn(`landing-copy.json: unknown guide "${to}"; use one of`, Object.keys(GUIDE_URLS));
    return GUIDE_URLS.gettingStarted;
};

export const iconName = (icon: string, icons: Record<string, unknown>): IconName => {
    if (icon in icons) return icon as IconName;
    console.warn(`landing-copy.json: unknown icon "${icon}" (see AppIcon in icon.tsx)`);
    return 'info';
};
