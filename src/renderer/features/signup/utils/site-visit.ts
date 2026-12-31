import isElectron from 'is-electron';

import { PymixController } from '/@/renderer/api/pymix/pymix-controller';
import { urlConfig } from '/@/renderer/config/url-config';

/**
 * Subbox-only: where a visitor came from, for pymix's funnel counts (services/funnel.py).
 *
 * Nothing is written to the visitor's device and nothing identifies them: pymix is told
 * "a visit, from reddit" and adds one to today's count. The privacy notice
 * (public/legal/privacy.html) says exactly that, so keep the two the same. A link's own
 * `?ref=` (or `?utm_source=`) wins over the referring site, which apps often don't send.
 */
export const sourceFrom = (href: string, referrer: string): string | undefined => {
    const url = new URL(href);
    // The router keeps its path, and so sometimes the query, in the hash.
    const hashQuery = url.hash.includes('?') ? url.hash.slice(url.hash.indexOf('?')) : '';
    for (const params of [url.searchParams, new URLSearchParams(hashQuery)]) {
        const named = params.get('ref') || params.get('utm_source');
        if (named) return named.slice(0, 200);
    }
    try {
        const from = new URL(referrer);
        // Our own guides and legal pages link here too: they aren't where anyone came from.
        return from.host && from.host !== url.host ? from.host.slice(0, 200) : undefined;
    } catch {
        return undefined;
    }
};

// Read once, as the app loads: signing in or trying the demo moves on from this URL.
const loadedFrom = isElectron()
    ? 'desktop-app'
    : sourceFrom(window.location.href, document.referrer);

/** On the link a phone sends to its owner's computer: they have an account already. */
export const PHONE_LINK_REF = 'phone-link';

/** Where this person came from, to send with the account they make. */
export const signupSource = (): string | undefined => loadedFrom;

type SiteEvent = 'demo' | 'download' | 'phone_visit' | 'visit';

const sent = new Set<SiteEvent>();

/** Count each of these once per page load. The desktop app isn't a visit. */
export const countSiteEvent = (event: SiteEvent) => {
    if (sent.has(event) || (event !== 'demo' && isElectron())) return;
    sent.add(event);
    PymixController.countSiteEvent({
        baseUrl: urlConfig.pymix,
        body: { event, source: loadedFrom },
    }).catch(() => {
        // Never the visitor's problem.
    });
};
