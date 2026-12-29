import fs from 'fs';
import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    getCredentials,
    isLoggedOut,
    performLogin,
    resolveAppEntry,
    selectSegment,
    SNAPSHOT_DIR,
} from '../ui-snapshot-shared.mjs';

// Scratch probe (untracked): "Launch hardening" sub-step 3's last remaining case —
// a pymix-side 500 on POST /rekordbox/import, as opposed to the client-side
// pre-upload rejection already tested (corrupt/unsupported XML). Metadata-only
// path, so no real audio upload/storage check is needed — just enough to reach
// the rbImport call, which we intercept via Playwright route() and force to 500.
//
// Env:
//   QA_XML_PATH  REQUIRED. A valid Rekordbox XML (tracks need not exist in the
//                target library for metadata-only — it's fine if nothing matches).
//   QA_APP_ENTRY out/main/index.js to launch (default: this worktree's build).

const MAIN_ENTRY = resolveAppEntry();
const XML_PATH = process.env.QA_XML_PATH;
if (!XML_PATH || !fs.existsSync(XML_PATH)) throw new Error('bad QA_XML_PATH');

const credentials = getCredentials();

async function main() {
    console.log('app entry:', MAIN_ENTRY);
    console.log('xml path: ', XML_PATH);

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

    // Intercept the real backend call only — this is where a genuine pymix 500
    // would land, not anything earlier (XML parse, XML upload).
    let interceptHit = false;
    await page.route('**/rekordbox/import', async (route) => {
        interceptHit = true;
        console.log('>>> intercepted POST rekordbox/import, forcing a 500');
        await route.fulfill({
            body: JSON.stringify({ detail: 'Simulated QA 500 — pymix import crashed' }),
            contentType: 'application/json',
            status: 500,
        });
    });
    page.on('request', (req) => {
        if (/rekordbox|pymix/i.test(req.url())) {
            console.log('REQ:', req.method(), req.url());
        }
    });
    page.on('response', (res) => {
        if (/rekordbox|pymix/i.test(res.url())) {
            console.log('RES:', res.status(), res.url());
        }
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

    await selectSegment(page, /^rekordbox$/i);
    await page.waitForTimeout(500);

    const selectBtn = page.getByRole('button', { name: /select xml file/i }).first();
    await selectBtn.click();
    console.log('clicked Select XML File');

    await page
        .getByText(/preview changes/i)
        .first()
        .waitFor({ timeout: 15_000 });

    const metaCheckbox = page.getByText(/import metadata only/i).first();
    await metaCheckbox.click();
    await page.waitForTimeout(300);

    const submitBtn = page.getByRole('button', { name: /^upload$/i }).last();
    await submitBtn.click();
    console.log('clicked Upload (metadata-only) — expect XML upload to succeed, then rbImport to 500');

    // Terminal state: a plain error message (good) vs raw/garbled text vs a hang.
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
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const shot = `${SNAPSHOT_DIR}/500-rb-import-${Date.now()}.png`;
    await page.screenshot({ path: shot }).catch(() => {});

    console.log('\nintercept hit:', interceptHit);
    console.log('settled (not hung):', settled);
    console.log('screenshot:', shot);
    console.log('--- visible body text (trimmed) ---');
    console.log(bodyText.replace(/\s+/g, ' ').slice(0, 600));
    console.log('--- main [Subbox]/error lines ---');
    console.log(
        mainLogs
            .filter((l) => /rekordbox|rbimport|import|500|error/i.test(l) && !/Autofill|GPUCache/i.test(l))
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
