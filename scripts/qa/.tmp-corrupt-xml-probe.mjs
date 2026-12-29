import fs from 'fs';
import { _electron as electron } from 'playwright';

import {
    getCredentials,
    isLoggedOut,
    performLogin,
    resolveAppEntry,
    selectSegment,
} from '../ui-snapshot-shared.mjs';

const MAIN_ENTRY = resolveAppEntry();
const XML_PATH = process.env.QA_XML_PATH;
const SHOT = process.env.QA_SHOT || '/tmp/qa-corrupt-rb/shot.png';
if (!XML_PATH || !fs.existsSync(XML_PATH)) throw new Error('bad QA_XML_PATH');

const credentials = getCredentials();

async function main() {
    const electronApp = await electron.launch({
        args: [MAIN_ENTRY],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const mainLogs = [];
    electronApp.process().stdout.on('data', (d) => mainLogs.push(`[main] ${d}`.trimEnd()));
    electronApp.process().stderr.on('data', (d) => mainLogs.push(`[main:err] ${d}`.trimEnd()));

    await electronApp.evaluate(async ({ dialog }, xmlPath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [xmlPath] });
    }, XML_PATH);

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

    await page.evaluate(() => {
        const parsed = JSON.parse(localStorage.getItem('store_app'));
        parsed.state.appMode = 'sync';
        localStorage.setItem('store_app', JSON.stringify(parsed));
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    const uploadTab = page.getByRole('button', { name: /^upload$/i }).first();
    await uploadTab.click();
    await page.waitForTimeout(500);

    await selectSegment(page, /^rekordbox$/i);
    await page.waitForTimeout(500);

    const selectBtn = page.getByRole('button', { name: /select xml file/i }).first();
    await selectBtn.click();
    console.log('clicked Select XML File');

    // Give the IPC round-trip time to resolve/reject, then dump whatever's on screen.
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
