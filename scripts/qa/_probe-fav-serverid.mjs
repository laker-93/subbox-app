import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    getCredentials,
    isLoggedOut,
    performLogin,
    resolveAppEntry,
} from '../ui-snapshot-shared.mjs';

// Direct-state probe for issue #53 (row favorite _serverId mismatch).
// Instead of instrumenting source with console.logs (prior cycles' approach),
// just dump the live authStore (via localStorage, which zustand persist
// writes synchronously) and the rendered row's _serverId side by side the
// moment /library/songs settles, plus the FULL serverList so a stale
// leftover entry would be visible directly.

const MAIN_ENTRY = resolveAppEntry();
const log = (...a) => console.log('[probe-serverid]', ...a);

async function dumpAuth(page) {
    return page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('store_authentication') || '{}');
        const s = raw.state || {};
        return {
            currentServerId: s.currentServer?.id,
            currentServerUsername: s.currentServer?.username,
            serverListKeys: Object.keys(s.serverList || {}),
            serverListSummary: Object.values(s.serverList || {}).map((sv) => ({
                id: sv.id,
                username: sv.username,
            })),
        };
    });
}

async function main() {
    const credentials = getCredentials();
    const app = await electron.launch({
        args: [MAIN_ENTRY],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const page = await app.firstWindow();

    await page.waitForLoadState('networkidle');
    await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900),
    );

    log('pre-login auth state:', JSON.stringify(await dumpAuth(page)));

    // Force a genuinely fresh login (not a resumed session) to match the
    // bug's documented first-load repro, not just a session resume.
    await forceFreshLogin(page);
    await page.waitForLoadState('networkidle');
    log('post-forceFreshLogin auth state:', JSON.stringify(await dumpAuth(page)));

    if (await isLoggedOut(page)) {
        await performLogin(page, credentials);
    }

    log('post-login auth state:', JSON.stringify(await dumpAuth(page)));

    await page.evaluate(() => {
        window.location.hash = '#/library/songs';
    });

    // Poll until rows render, snapshotting auth state each time.
    let rowServerId;
    for (let i = 0; i < 10; i++) {
        await page.waitForTimeout(800);
        const state = await page.evaluate(() => {
            const n = document.querySelectorAll('[role="row"]').length;
            return { n };
        });
        const auth = await dumpAuth(page);
        log(`t+${(i + 1) * 800}ms rows=${state.n} auth=`, JSON.stringify(auth));
        if (state.n > 1) break;
    }

    // Pull the actual row data out of react-query's cache rather than the DOM,
    // so we get the real _serverId the row component reads (react-query is
    // reachable if the app exposes queryClient; otherwise fall back to
    // instrumenting the click path directly on the first row's heart icon
    // and watching for the getServerById-throw toast).
    const finalAuth = await dumpAuth(page);
    log('final auth state before click:', JSON.stringify(finalAuth));

    const responses = [];
    page.on('response', (res) => {
        const u = res.url();
        if (/star\.view|unstar\.view/.test(u)) {
            responses.push({ status: res.status(), url: u });
        }
    });
    const consoleErrors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // Hover the second data row (index 1 = first data row, 0 = header) so the
    // hover-only heart icon actually renders, then click it.
    const debugInfo = await page.evaluate(() => {
        const rows = document.querySelectorAll('[role="row"]');
        const row = rows[1];
        if (!row) return { nButtons: 0, nRows: rows.length, rowFound: false };
        const buttons = Array.from(row.querySelectorAll('button'));
        return {
            buttonPaths: buttons.map((b) => b.querySelector('svg path')?.getAttribute('d')?.slice(0, 20)),
            nButtons: buttons.length,
            nRows: rows.length,
            rowFound: true,
        };
    });
    log('row debug:', JSON.stringify(debugInfo));

    await page.locator('[role="row"]').nth(1).hover();
    await page.waitForTimeout(300);

    const rowBox = await page.evaluate(() => {
        const row = document.querySelectorAll('[role="row"]')[1];
        if (!row) return null;
        const btn = Array.from(row.querySelectorAll('button')).find((b) =>
            b.querySelector('svg path')?.getAttribute('d')?.startsWith('M19 14c1.49'),
        );
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    log('row favorite button box (after hover):', JSON.stringify(rowBox));

    if (rowBox) {
        await page.mouse.click(rowBox.x, rowBox.y);
        await page.waitForTimeout(1500);
        log('after click responses:', JSON.stringify(responses));
        log('after click console errors:', JSON.stringify(consoleErrors.slice(0, 5)));
    }

    await app.close();
    log('done');
    process.exit(0);
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
