import { _electron as electron } from 'playwright';

import {
    getCredentials,
    isLoggedOut,
    performLogin,
    resolveAppEntry,
    selectSegment,
} from '../ui-snapshot-shared.mjs';

const MAIN_ENTRY = resolveAppEntry();
// A folder with no SubCrates in it at all -- the TOCTOU case: a seratoFolder
// the user picked validly once, now stale (moved/renamed/unmounted drive).
const BAD_FOLDER = process.env.QA_BAD_FOLDER || '/tmp/qa-corrupt-serato-badfolder';
const SHOT = process.env.QA_SHOT || '/tmp/qa-corrupt-serato/shot.png';

const credentials = getCredentials();

async function main() {
    const electronApp = await electron.launch({
        args: [MAIN_ENTRY],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const mainLogs = [];
    electronApp.process().stdout.on('data', (d) => mainLogs.push(`[main] ${d}`.trimEnd()));
    electronApp.process().stderr.on('data', (d) => mainLogs.push(`[main:err] ${d}`.trimEnd()));

    const page = await electronApp.firstWindow();
    await electronApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900);
    });
    const pageLogs = [];
    page.on('console', (m) => pageLogs.push(`[${m.type()}] ${m.text()}`));
    page.on('pageerror', (e) => pageLogs.push(`[pageerror] ${e.message}`));

    await page.waitForLoadState('networkidle');
    if (await isLoggedOut(page)) await performLogin(page, credentials);
    await page.waitForTimeout(1000);

    // Simulate a previously-valid, now-stale seratoFolder (the persisted-setting
    // path, not the live folder picker) and jump straight to Sync -> Upload.
    await page.evaluate((badFolder) => {
        const parsed = JSON.parse(localStorage.getItem('store_app'));
        parsed.state.appMode = 'sync';
        parsed.state.seratoFolder = badFolder;
        localStorage.setItem('store_app', JSON.stringify(parsed));
    }, BAD_FOLDER);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    const uploadTab = page.getByRole('button', { name: /^upload$/i }).first();
    await uploadTab.click();
    await page.waitForTimeout(500);

    await selectSegment(page, /^serato$/i);
    await page.waitForTimeout(500);

    const readBtn = page.getByRole('button', { name: /read library/i }).first();
    await readBtn.click();
    console.log('clicked Read Library');

    await page.waitForTimeout(3000);

    const bodyText = await page.locator('body').innerText();
    console.log('--- visible body text (first 1500 chars) ---');
    console.log(bodyText.slice(0, 1500));

    await page.screenshot({ path: SHOT });
    console.log('screenshot:', SHOT);

    console.log('--- main process logs (last 20) ---');
    console.log(mainLogs.slice(-20).join('\n'));
    console.log('--- renderer console (last 20) ---');
    console.log(pageLogs.slice(-20).join('\n'));

    await electronApp.close();
}

main().catch((e) => {
    console.error('PROBE FAILED:', e);
    process.exit(1);
});
