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

// Scratch driver for subbox-app#347 (upload straight from the Rekordbox library).
//
//   QA_SOURCE=library     the screen offers "Read Library"; read it, pick QA_PLAYLISTS, upload.
//   QA_SOURCE=xml         same playlists from QA_XML_PATH (Rekordbox's own export), via
//                         "Use an exported XML file instead" (or "Select XML File").
//   QA_SOURCE=killswitch  pymix serves no key: the screen must be today's XML screen,
//                         with no "Read Library" and no error. Nothing is uploaded.
//
// QA_PLAYLISTS: '|'-separated row texts as the preview shows them, e.g.
//   'UK-Funky|non_electronic_loop / classical'

const MAIN_ENTRY = resolveAppEntry();
const SOURCE = process.env.QA_SOURCE || 'library';
const XML_PATH = process.env.QA_XML_PATH;
const PLAYLISTS = (process.env.QA_PLAYLISTS || '').split('|').filter(Boolean);
const IMPORT_TIMEOUT_MS = Number(process.env.QA_IMPORT_TIMEOUT_MS) || 600_000;
const credentials = getCredentials();

const shot = async (page, name) => {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const file = path.join(SNAPSHOT_DIR, `rb-library-${SOURCE}-${name}-${Date.now()}.png`);
    await page.screenshot({ path: file }).catch(() => {});
    console.log(`screenshot: ${file}`);
};

async function main() {
    const electronApp = await electron.launch({
        args: [MAIN_ENTRY, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'rb-lib-'))}`],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const mainLogs = [];
    electronApp.process().stdout.on('data', (d) => mainLogs.push(`[main] ${d}`.trimEnd()));
    electronApp.process().stderr.on('data', (d) => mainLogs.push(`[main:err] ${d}`.trimEnd()));
    if (XML_PATH) {
        await electronApp.evaluate(async ({ dialog }, xmlPath) => {
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [xmlPath] });
        }, XML_PATH);
    }

    const page = await electronApp.firstWindow();
    await electronApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900);
    });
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

    const readBtn = page.getByRole('button', { name: /^read library$/i });
    const selectXmlBtn = page.getByRole('button', { name: /^select xml file$/i });
    const insteadBtn = page.getByRole('button', { name: /use an exported xml file instead/i });

    // The status check is a pymix round trip after mount: give it a moment.
    let offered = false;
    for (let i = 0; i < 20 && !offered; i += 1) {
        offered = await readBtn.isVisible().catch(() => false);
        if (!offered) await page.waitForTimeout(500);
    }
    const body = async () => (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
    console.log(`library offered: ${offered}`);
    await shot(page, 'idle');

    if (SOURCE === 'killswitch') {
        const xmlVisible = await selectXmlBtn.isVisible().catch(() => false);
        const text = await body();
        const errorShown = /could not|failed|error/i.test(text.slice(0, 2000));
        console.log(`select xml visible: ${xmlVisible}; error text on screen: ${errorShown}`);
        await electronApp.close();
        const ok = !offered && xmlVisible && !errorShown;
        console.log(`\nOVERALL: ${ok ? 'PASS' : 'FAIL'}`);
        process.exit(ok ? 0 : 1);
    }

    if (SOURCE === 'library') {
        if (!offered) throw new Error('Read Library was not offered');
        const text = await body();
        console.log(`path shown: ${/Pioneer\/rekordbox/.test(text)}; xml-instead shown: ${await insteadBtn.isVisible()}`);
        const t0 = Date.now();
        await readBtn.click();
        await page.getByText(/preview changes/i).first().waitFor({ timeout: 60_000 });
        console.log(`library read + preview in ${Date.now() - t0} ms`);
    } else {
        await ((await insteadBtn.isVisible().catch(() => false)) ? insteadBtn : selectXmlBtn).click();
        await page.getByText(/preview changes/i).first().waitFor({ timeout: 60_000 });
    }
    const previewText = await body();
    console.log(`preview subtitle: ${previewText.match(/Preview Changes (.{0,120})/)?.[1]}`);
    console.log(`left-out note: ${previewText.match(/[^.·]*left out\./)?.[0] ?? '(none)'}`);
    await shot(page, 'preview');

    await page.getByRole('button', { name: /^select none$/i }).click();
    for (const name of PLAYLISTS) {
        // A nested playlist's row is "<folder> / <name>", the folder in its own span: match the
        // row's whole text, ignoring how the spans split it.
        const esc = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
        const parts = name.split(' / ');
        const leaf = parts.pop();
        const row = page
            .locator('div')
            .filter({ hasText: new RegExp(`^${parts.map((p) => `${esc(p)}\\s*/\\s*`).join('')}${esc(leaf)}\\s*\\d+ tracks?$`) })
            .last();
        await row.click({ timeout: 10_000 });
    }
    const summary = (await body()).match(/\d+ playlists? \d+ selected \d+ tracks/)?.[0];
    console.log(`selection: ${summary}`);
    await shot(page, 'selected');

    await page.getByRole('button', { name: /^upload$/i }).last().click();
    const deadline = Date.now() + IMPORT_TIMEOUT_MS;
    let finalState = null;
    while (Date.now() < deadline) {
        if (await page.getByText(/upload complete|uploaded, with problems|tracks? added to your library/i).first().isVisible().catch(() => false)) {
            finalState = 'done';
            break;
        }
        if (await page.getByText(/import failed|upload failed/i).first().isVisible().catch(() => false)) {
            finalState = 'error';
            break;
        }
        await page.waitForTimeout(3000);
    }
    await shot(page, 'final');
    console.log(`final screen: ${(await body()).slice(0, 500)}`);
    console.log('\n--- main lines ---');
    console.log(mainLogs.filter((l) => /rekordbox|upload\]|import|error/i.test(l) && !/GPUCache|Autofill/.test(l)).slice(-40).join('\n'));
    console.log('\n--- renderer errors ---');
    console.log(pageLogs.filter((l) => /error|fail/i.test(l)).slice(-20).join('\n') || '(none)');
    await electronApp.close();
    console.log(`\nOVERALL: ${finalState === 'done' ? 'DONE' : finalState ?? 'TIMED OUT'}`);
    process.exit(finalState === 'done' ? 0 : 1);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
