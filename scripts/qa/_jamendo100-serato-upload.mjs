// Scratch driver: upload a Serato crate tree through Sync -> Upload (Serato
// format), pointed at a scratch _Serato_ folder (never the real
// ~/Music/_Serato_) built by make_jamendo_serato_crates.py from real
// jamendo-sample-100 tracks already uploaded via the Rekordbox path.
//
// Reuses the robust ModeToggle-click pattern from _jamendo100-upload-v2.mjs
// (the localStorage appMode flip used elsewhere loses to zustand's persist
// rehydration on a populated account) and the Serato-format screen sequence
// from serato-roundtrip.mjs's phaseSeratoUpload (folder picker is behind the
// settings cog since docs/design-sync-ui.md §14).
//
// Env: QA_SERATO_FOLDER, QA_APP_ENTRY, QA_LABEL, QA_IMPORT_TIMEOUT_MS,
//      UI_SNAPSHOT_USERNAME, UI_SNAPSHOT_PASSWORD
import fs from 'fs';
import os from 'os';
import path from 'path';
import { _electron as electron } from 'playwright';

import {
    closeSyncSettings,
    forceFreshLogin,
    isLoggedOut,
    openSyncSettings,
    performLogin,
    resolveAppEntry,
    selectSegment,
    SNAPSHOT_DIR,
} from '../ui-snapshot-shared.mjs';

const MAIN_ENTRY = resolveAppEntry();
const SERATO_FOLDER = process.env.QA_SERATO_FOLDER;
const LABEL = process.env.QA_LABEL || 'run';
const IMPORT_TIMEOUT_MS = Number(process.env.QA_IMPORT_TIMEOUT_MS) || 900_000;
const credentials = {
    password: process.env.UI_SNAPSHOT_PASSWORD,
    username: process.env.UI_SNAPSHOT_USERNAME,
};

if (!SERATO_FOLDER || !fs.existsSync(path.join(SERATO_FOLDER, 'SubCrates'))) {
    throw new Error(`bad QA_SERATO_FOLDER (no SubCrates dir): ${SERATO_FOLDER}`);
}

const ts = () => new Date().toISOString().slice(11, 23);

async function waitForOutcome(page, doneRe, errorRe, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const body = await page.locator('body').innerText().catch(() => '');
        if (doneRe.test(body)) return { body, state: 'done' };
        if (errorRe.test(body)) return { body, state: 'error' };
        await page.waitForTimeout(2000);
    }
    const body = await page.locator('body').innerText().catch(() => '');
    return { body, state: 'timeout' };
}

async function main() {
    const outDir = path.join(SNAPSHOT_DIR, `bench-${LABEL}`);
    fs.mkdirSync(outDir, { recursive: true });

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jamendo100-serato-'));
    const electronApp = await electron.launch({
        args: [MAIN_ENTRY, `--user-data-dir=${userDataDir}`],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });

    const mainLogs = [];
    electronApp.process().stdout.on('data', (d) => mainLogs.push(`[main] ${d}`.trimEnd()));
    electronApp.process().stderr.on('data', (d) => mainLogs.push(`[main:err] ${d}`.trimEnd()));

    // The "Choose/Change Serato folder" dialog is stubbed to this scratch path,
    // never the real ~/Music/_Serato_.
    await electronApp.evaluate(async ({ dialog }, folderPath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folderPath] });
    }, SERATO_FOLDER);

    const page = await electronApp.firstWindow();
    const sizeWindow = () =>
        electronApp.evaluate(({ BrowserWindow }) => {
            const w = BrowserWindow.getAllWindows()[0];
            if (!w) return null;
            w.setResizable(true);
            w.setMinimumSize(800, 600);
            w.setBounds({ height: 900, width: 1500, x: 0, y: 0 });
            return w.getContentSize();
        });
    console.log(`[${ts()}] window sized to ${JSON.stringify(await sizeWindow())}`);
    await page.waitForLoadState('networkidle');
    await forceFreshLogin(page);
    await page.waitForLoadState('networkidle');
    if (await isLoggedOut(page)) {
        try {
            await performLogin(page, credentials);
        } catch (e) {
            await page.waitForTimeout(3000);
            if (await isLoggedOut(page)) throw e;
            console.log('login toast missed but session is live, continuing');
        }
    }
    await page.waitForTimeout(1500);
    console.log(`[${ts()}] window re-sized to ${JSON.stringify(await sizeWindow())}`);
    await page.waitForTimeout(500);

    const uploadTab = page.getByRole('button', { name: /^upload$/i }).first();
    for (let i = 0; i < 5; i += 1) {
        if (await uploadTab.isVisible().catch(() => false)) break;
        await page.evaluate(() => {
            const input = document.querySelector('input[type="radio"][value="sync"]');
            if (!input) return;
            const label = input.id
                ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)
                : null;
            (label || input).click();
        });
        await page.waitForTimeout(2000);
    }
    try {
        await uploadTab.waitFor({ timeout: 30_000 });
    } catch (e) {
        await page.screenshot({ path: path.join(outDir, 'no-sync-tab.png') }).catch(() => {});
        console.log('page text:', (await page.locator('body').innerText().catch(() => '')).slice(0, 800));
        throw e;
    }
    console.log(`[${ts()}] reached Sync -> Upload`);
    await uploadTab.click();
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
    await page.getByRole('button', { name: /^read library$/i }).first().click();
    const tSelect = Date.now();
    await page.getByText(/preview changes/i).first().waitFor({ timeout: 60_000 });
    console.log(`[${ts()}] preview rendered after ${((Date.now() - tSelect) / 1000).toFixed(1)}s`);

    const previewText = await page.locator('body').innerText().catch(() => '');
    const crateBadge = previewText.match(/(\d+)\s+crates?\b/i);
    const trackBadge = previewText.match(/(\d+)\s+tracks\b/i);
    console.log(`[${ts()}] preview: ${crateBadge?.[1] ?? '?'} crates, ${trackBadge?.[1] ?? '?'} tracks`);
    await page.screenshot({ path: path.join(outDir, '00-preview.png') }).catch(() => {});

    await page.getByRole('button', { name: /^upload$/i }).last().click();
    const t0 = Date.now();
    console.log(`[${ts()}] upload started`);

    const { body, state } = await waitForOutcome(
        page,
        /import complete/i,
        /import failed|imported, with problems|storage limit|failed to check import progress/i,
        IMPORT_TIMEOUT_MS,
    );
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    await page.screenshot({ path: path.join(outDir, 'final.png') }).catch(() => {});

    console.log('\n--- main-process sync lines ---');
    console.log(
        mainLogs
            .filter((l) => /\[sync\]|\[storage-check\]|error|401|fail/i.test(l) && !/Autofill|GPUCache/i.test(l))
            .slice(-80)
            .join('\n') || '(none)',
    );

    console.log(`\nfinal screen: ${body.replace(/\s+/g, ' ').slice(0, 800)}`);
    console.log(`\nRESULT ${LABEL}: ${state} after ${elapsed}s`);
    console.log(`shots: ${outDir}`);
    await electronApp.close();
    process.exit(state === 'done' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
