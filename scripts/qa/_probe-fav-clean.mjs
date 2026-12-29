import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    getCredentials,
    performLogin,
    resolveAppEntry,
    waitForRouteSettled,
} from '../ui-snapshot-shared.mjs';

// Clean re-test of issue #53 (row favorite heart no-op) with the sidebar
// overlap confound (discovered this cycle: rightExpanded:true + narrow
// window makes [role="row"] queries pick up the QUEUE panel, not the route's
// own list) properly controlled for.

const MAIN_ENTRY = resolveAppEntry();
const log = (...a) => console.log('[probe-clean]', ...a);

async function main() {
    const credentials = getCredentials();
    const app = await electron.launch({
        args: [MAIN_ENTRY],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const page = await app.firstWindow();

    const netEvents = [];
    page.on('response', (res) => {
        const url = res.url();
        if (/star\.view|unstar\.view/.test(url)) {
            netEvents.push({ status: res.status(), url });
        }
    });
    page.on('console', (msg) => {
        if (msg.type() === 'error') log('CONSOLE ERROR:', msg.text());
    });

    await page.waitForLoadState('networkidle');
    await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.setContentSize(1440, 900);
    });
    await page.waitForTimeout(300);

    await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('store_app') || '{}');
        if (raw.state?.sidebar) raw.state.sidebar.rightExpanded = false;
        localStorage.setItem('store_app', JSON.stringify(raw));
    });

    await forceFreshLogin(page);
    await page.waitForLoadState('networkidle');
    await performLogin(page, credentials);
    log('logged in fresh');

    const winSize = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    log('window size:', JSON.stringify(winSize));

    await page.evaluate(() => {
        window.location.hash = '#/library/songs';
    });
    await waitForRouteSettled(page);
    await page.waitForTimeout(1500);

    const authState = await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('store_authentication') || '{}');
        const s = raw.state || {};
        return { currentServerId: s.currentServer?.id, serverListKeys: Object.keys(s.serverList || {}) };
    });
    log('auth state:', JSON.stringify(authState));

    // Find a real data row (not the header) with a favorite button, scoped to
    // the MAIN content list (left of x=900, well clear of any right panel).
    const rows = page.locator('[role="row"]');
    const n = await rows.count();
    log('row count:', n);

    // Pick a row whose heart is currently UNfavorited (hover-only present),
    // to test the ADD path specifically (issue #53's original repro), not
    // whichever row happens to already be favorited.
    let targetIdx = -1;
    for (let i = 0; i < n; i++) {
        const row = rows.nth(i);
        const box = await row.boundingBox().catch(() => null);
        if (!box || box.width < 400) continue; // header/queue-panel row guard
        const heart = row.locator('button').last();
        const cls = await heart.evaluate((el) => el.className).catch(() => '');
        if (cls.includes('hover-only')) {
            targetIdx = i;
            break;
        }
    }
    log('target row index:', targetIdx);
    if (targetIdx === -1) {
        log('FAIL: no candidate row found');
        await app.close();
        process.exit(1);
    }

    const row = rows.nth(targetIdx);
    const cell = row.locator(':scope > div').first();
    await cell.evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
    await page.waitForTimeout(200);
    const box = await cell.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);

    const heart = row.locator('button').last();
    const clsBefore = await heart.evaluate((el) => el.className);
    log('heart class before click:', clsBefore);

    await heart.click({ force: true, timeout: 5000 });
    await page.waitForTimeout(1500);

    const clsAfter = await heart.evaluate((el) => el.className);
    log('heart class after click:', clsAfter);
    log('star/unstar network events:', JSON.stringify(netEvents));

    await app.close();
    log('done');
    process.exit(0);
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
