import path from 'path';
import { _electron as electron } from 'playwright';

import {
    closeSyncSettings,
    forceFreshLogin,
    getCredentials,
    isLoggedOut,
    openSyncSettings,
    performLogin,
    resolveAppEntry,
    ROOT,
    selectSegment,
    SNAPSHOT_DIR,
} from '../ui-snapshot-shared.mjs';

// Scratch probe (untracked): "Launch hardening" sub-step 3 — a pymix-side 500 on
// POST /serato/import. Uses the existing .qa-serato/source/_Serato_ fixture
// (from serato-roundtrip.mjs), "Playlists only" ticked so no audio upload/storage
// check is needed — just enough to reach the seratoImport call, intercepted via
// Playwright route() and forced to 500.

const MAIN_ENTRY = resolveAppEntry();
const SERATO_FOLDER = path.join(ROOT, '.qa-serato', 'source', '_Serato_');
const credentials = getCredentials();

async function main() {
    console.log('app entry:', MAIN_ENTRY);
    console.log('serato folder:', SERATO_FOLDER);

    const electronApp = await electron.launch({
        args: [MAIN_ENTRY],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const mainLogs = [];
    electronApp.process().stdout.on('data', (d) => mainLogs.push(`[main] ${d}`.trimEnd()));
    electronApp.process().stderr.on('data', (d) => mainLogs.push(`[main:err] ${d}`.trimEnd()));

    await electronApp.evaluate(async ({ dialog }, p) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, SERATO_FOLDER);

    const page = await electronApp.firstWindow();
    await electronApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900);
    });
    const pageLogs = [];
    page.on('console', (m) => pageLogs.push(`[${m.type()}] ${m.text()}`));
    page.on('pageerror', (e) => pageLogs.push(`[pageerror] ${e.message}`));

    let interceptHit = false;
    await page.route('**/serato/import', async (route) => {
        interceptHit = true;
        console.log('>>> intercepted POST serato/import, forcing a 500');
        await route.fulfill({
            body: JSON.stringify({ detail: 'Simulated QA 500 — pymix import crashed' }),
            contentType: 'application/json',
            status: 500,
        });
    });
    page.on('request', (req) => {
        if (/serato\/import|parse-serato/i.test(req.url())) console.log('REQ:', req.method(), req.url());
    });
    page.on('response', (res) => {
        if (/serato\/import/i.test(res.url())) console.log('RES:', res.status(), res.url());
    });

    await page.waitForLoadState('load');
    await forceFreshLogin(page);
    await page.waitForLoadState('load');
    if (await isLoggedOut(page)) await performLogin(page, credentials);
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
        const raw = localStorage.getItem('store_app');
        if (!raw) return;
        const parsed = JSON.parse(raw);
        parsed.state.appMode = 'sync';
        localStorage.setItem('store_app', JSON.stringify(parsed));
    });
    await page.reload();
    await page.waitForLoadState('load');
    await page.waitForTimeout(1000);

    const uploadTab = page.getByRole('button', { name: /^upload$/i }).first();
    await uploadTab.click({ timeout: 30_000 });
    await page.waitForTimeout(500);

    await selectSegment(page, /^serato$/i);
    await page.waitForTimeout(500);

    await openSyncSettings(page);
    await page
        .getByRole('button', { name: /choose serato folder|change serato folder/i })
        .first()
        .click();
    await page.waitForTimeout(500);
    await closeSyncSettings(page);
    const readBtn = page.getByRole('button', { name: /^read library$/i }).first();
    await readBtn.click();
    console.log('clicked Read Library');

    await page
        .getByText(/preview changes/i)
        .first()
        .waitFor({ timeout: 15_000 });

    const cratesOnlyBox = page.getByRole('checkbox', { name: /playlists only/i });
    await cratesOnlyBox.check().catch(() => console.log('(no "Playlists only" checkbox found)'));
    await page.waitForTimeout(300);

    const submitBtn = page.getByRole('button', { name: /^upload$/i }).last();
    await submitBtn.click();
    console.log('clicked Upload — expect seratoImport to 500');

    const deadline = Date.now() + 60_000;
    let settled = false;
    while (Date.now() < deadline) {
        const errorVisible = await page
            .getByText(/import failed|failed to check import progress|upload failed/i)
            .first()
            .isVisible()
            .catch(() => false);
        if (errorVisible) {
            settled = true;
            break;
        }
        const doneVisible = await page
            .getByText(/upload complete/i)
            .first()
            .isVisible()
            .catch(() => false);
        if (doneVisible) {
            settled = true;
            break;
        }
        await page.waitForTimeout(1000);
    }

    const bodyText = await page.locator('body').innerText().catch(() => '');
    const shot = `${SNAPSHOT_DIR}/500-serato-import-${Date.now()}.png`;
    await page.screenshot({ path: shot }).catch(() => {});

    console.log('\nintercept hit:', interceptHit);
    console.log('settled (not hung):', settled);
    console.log('screenshot:', shot);
    console.log('--- visible body text (trimmed) ---');
    console.log(bodyText.replace(/\s+/g, ' ').slice(0, 600));
    console.log('--- main [Subbox]/error lines ---');
    console.log(
        mainLogs
            .filter((l) => /serato|import|500|error/i.test(l) && !/Autofill|GPUCache/i.test(l))
            .slice(-30)
            .join('\n') || '(none)',
    );
    console.log('--- renderer console/error lines ---');
    console.log(pageLogs.filter((l) => /error|500|fail/i.test(l)).slice(-30).join('\n') || '(none)');

    await electronApp.close();
    process.exit(settled && interceptHit ? 0 : 1);
}

main().catch((e) => {
    console.error('PROBE FAILED:', e);
    process.exit(1);
});
