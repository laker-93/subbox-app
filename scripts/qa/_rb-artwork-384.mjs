import fs from 'fs';
import os from 'os';
import path from 'path';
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

// Scratch driver for subbox-app#376 + pymix#384: Rekordbox artwork after an upload.
//
//   QA_XML_PATH        the Rekordbox XML to upload (picked through the stubbed dialog)
//   QA_RB_LIBRARY      the Rekordbox library folder (master.db) to pick in Settings
//   QA_METADATA_ONLY   1: "Import metadata only" (no audio), as a re-upload would be
//   QA_PLAYLISTS       '|'-separated playlist rows to select
//   QA_LABEL           names the screenshots

const MAIN_ENTRY = resolveAppEntry();
const XML_PATH = process.env.QA_XML_PATH;
const RB_LIBRARY = process.env.QA_RB_LIBRARY;
const METADATA_ONLY = process.env.QA_METADATA_ONLY === '1';
const PLAYLISTS = (process.env.QA_PLAYLISTS || '').split('|').filter(Boolean);
const LABEL = process.env.QA_LABEL || (METADATA_ONLY ? 'metaonly' : 'full');
const TIMEOUT_MS = Number(process.env.QA_IMPORT_TIMEOUT_MS) || 600_000;
const credentials = getCredentials();

const shot = async (page, name) => {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const file = path.join(SNAPSHOT_DIR, `rb-artwork-${LABEL}-${name}-${Date.now()}.png`);
    await page.screenshot({ path: file }).catch(() => {});
    console.log(`screenshot: ${file}`);
};

async function main() {
    const electronApp = await electron.launch({
        args: [MAIN_ENTRY, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'rb-art-'))}`],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const mainLogs = [];
    electronApp.process().stdout.on('data', (d) => mainLogs.push(`[main] ${d}`.trimEnd()));
    electronApp.process().stderr.on('data', (d) => mainLogs.push(`[main:err] ${d}`.trimEnd()));
    await electronApp.evaluate(async ({ dialog }, { xmlPath, library }) => {
        dialog.showOpenDialog = async (...args) => {
            const opts = args.find((a) => a && typeof a === 'object' && 'properties' in a) || {};
            const dir = (opts.properties || []).includes('openDirectory');
            return { canceled: false, filePaths: [dir ? library : xmlPath] };
        };
    }, { library: RB_LIBRARY, xmlPath: XML_PATH });

    const page = await electronApp.firstWindow();
    await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900));
    const pageLogs = [];
    page.on('console', (m) => pageLogs.push(`[${m.type()}] ${m.text()}`));
    page.on('pageerror', (e) => pageLogs.push(`[pageerror] ${e.message}`));

    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(3000);
    await forceFreshLogin(page);
    await page.waitForTimeout(2000);
    if (await isLoggedOut(page)) await performLogin(page, credentials);
    await page.waitForTimeout(1000);

    const uploadTab = page.getByRole('button', { name: /^upload$/i }).first();
    for (let i = 0; i < 8; i += 1) {
        if (await uploadTab.isVisible().catch(() => false)) break;
        const syncSwitch = page.locator('label').filter({ hasText: /^Sync$/ }).first();
        if (await syncSwitch.isVisible().catch(() => false)) {
            await syncSwitch.click().catch(() => {});
            await page.waitForTimeout(3000);
            continue;
        }
        await page.waitForTimeout(2000);
    }
    await uploadTab.click({ timeout: 60_000 });
    await page.waitForTimeout(500);
    await selectSegment(page, /^rekordbox$/i);
    await page.waitForTimeout(3000);

    // Point the screen at the fixture Rekordbox library (Settings → Rekordbox Library).
    await page.getByRole('button', { name: /^settings$/i }).first().click();
    await page.getByRole('button', { name: /(change|choose) rekordbox library/i }).click({ timeout: 15_000 });
    await page.waitForTimeout(2500);
    const modalText = (await page.locator('[role="dialog"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    console.log(`library shown in settings: ${modalText.includes(RB_LIBRARY)}`);
    await shot(page, 'settings');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);

    const insteadBtn = page.getByRole('button', { name: /use an exported xml file instead/i });
    const selectXmlBtn = page.getByRole('button', { name: /^select xml file$/i });
    await ((await insteadBtn.isVisible().catch(() => false)) ? insteadBtn : selectXmlBtn).click();
    await page.getByText(/preview changes/i).first().waitFor({ timeout: 60_000 });

    if (METADATA_ONLY) {
        let box = page.getByLabel(/import metadata only/i);
        if (!(await box.isVisible().catch(() => false))) {
            await page.getByRole('button', { name: /^settings$/i }).first().click();
            box = page.getByLabel(/import metadata only/i);
        }
        await box.check();
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
    }
    await page.getByRole('button', { name: /^select none$/i }).click();
    for (const name of PLAYLISTS) {
        const esc = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
        await page.locator('div').filter({ hasText: new RegExp(`^${esc(name)}\\s*\\d+ tracks?$`) }).last().click({ timeout: 10_000 });
    }
    await shot(page, 'selected');
    await page.getByRole('button', { name: /^upload$/i }).last().click();

    const artwork = page.locator('[data-testid="upload-stage-artwork"]');
    const deadline = Date.now() + TIMEOUT_MS;
    let state = null;
    while (Date.now() < deadline) {
        state = await artwork.getAttribute('data-state').catch(() => null);
        if (state && state !== 'running') break;
        if (await page.getByText(/import failed|upload failed/i).first().isVisible().catch(() => false)) {
            state = 'import-error';
            break;
        }
        await page.waitForTimeout(2000);
    }
    const library = (await page.locator('[data-testid="upload-stage-library"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    const art = (await artwork.innerText().catch(() => '')).replace(/\s+/g, ' ');
    console.log(`library row: ${library}`);
    console.log(`artwork row [${state}]: ${art}`);
    await shot(page, 'final');
    console.log('\n--- main lines ---');
    console.log(mainLogs.filter((l) => /artwork|rekordbox library|error/i.test(l) && !/GPUCache|Autofill/.test(l)).slice(-30).join('\n'));
    console.log('\n--- renderer errors ---');
    console.log(pageLogs.filter((l) => /error|fail/i.test(l)).slice(-15).join('\n') || '(none)');
    await electronApp.close();
    console.log(`\nOVERALL: ${state}`);
    process.exit(state === 'done' || state === 'skipped' ? 0 : 1);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
