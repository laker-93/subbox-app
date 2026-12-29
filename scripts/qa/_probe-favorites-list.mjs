import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    getCredentials,
    performLogin,
    resolveAppEntry,
    waitForRouteSettled,
} from '../ui-snapshot-shared.mjs';

// Direct check: does the /favorites route render only genuinely-starred songs
// (per the real Navidrome /api/song?starred=true response), or does it show
// stale/wrong-filter rows? Navigates straight to /favorites (not via
// /library/songs first) to rule out a stale-DOM-from-previous-route artifact.

const MAIN_ENTRY = resolveAppEntry();
const log = (...a) => console.log('[probe-favlist]', ...a);

async function main() {
    const credentials = getCredentials();
    const app = await electron.launch({
        args: [MAIN_ENTRY],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const page = await app.firstWindow();

    let apiSongResponses = [];
    page.on('response', async (res) => {
        const url = res.url();
        if (/\/api\/song\?/.test(url)) {
            const body = await res.text().catch(() => null);
            let parsed = null;
            try {
                parsed = JSON.parse(body);
            } catch {}
            apiSongResponses.push({ count: Array.isArray(parsed) ? parsed.length : null, url });
        }
    });

    await page.waitForLoadState('networkidle');
    await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900),
    );
    await page.waitForTimeout(300);

    // Collapse the (persisted, possibly leftover-expanded from a prior QA
    // session) right queue sidebar — at a narrow window width it can occupy
    // the whole content area and make [role="row"] queries pick up queue
    // rows instead of the actual route's list. See _probe-fav.mjs for the
    // original discovery of this gotcha.
    await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('store_app') || '{}');
        if (raw.state?.sidebar) raw.state.sidebar.rightExpanded = false;
        localStorage.setItem('store_app', JSON.stringify(raw));
    });

    await forceFreshLogin(page);
    await page.waitForLoadState('networkidle');
    await performLogin(page, credentials);
    log('logged in fresh');

    const appModeBefore = await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('store_app') || '{}');
        return raw.state?.appMode;
    });
    log('store_app.appMode (leftover from before this session):', appModeBefore);

    // Navigate straight to /favorites — no prior /library/songs visit.
    await page.evaluate(() => {
        window.location.hash = '#/favorites';
    });
    await waitForRouteSettled(page);
    await page.waitForTimeout(3000);

    const winSize = await page.evaluate(() => ({
        innerHeight: window.innerHeight,
        innerWidth: window.innerWidth,
    }));
    log('actual window size:', JSON.stringify(winSize));

    const appState = await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('store_app') || '{}');
        return raw.state?.sidebar;
    });
    log('sidebar state:', JSON.stringify(appState));

    const headings = await page.evaluate(() =>
        Array.from(document.querySelectorAll('h1,h2,h3,[class*="title"],[class*="Title"]'))
            .map((e) => e.textContent?.trim())
            .filter(Boolean)
            .slice(0, 15),
    );
    log('headings on page:', JSON.stringify(headings));

    const rowInfo = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('[role="row"]'));
        return {
            count: rows.length,
            texts: rows.slice(0, 10).map((r) => r.textContent?.slice(0, 80)),
        };
    });
    log('rendered rows on /favorites (fresh nav, no prior /library/songs visit):', JSON.stringify(rowInfo));
    log('api/song responses seen:', JSON.stringify(apiSongResponses));

    await page.screenshot({ path: '/tmp/qa-favorites-direct-nav.png', fullPage: false });
    log('screenshot: /tmp/qa-favorites-direct-nav.png');

    await app.close();
    log('done');
    process.exit(0);
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
