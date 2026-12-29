// Scratch driver: upload a Rekordbox XML through Sync -> Upload (Rekordbox) and
// sample the import-progress screen, like _bench-rekordbox-progress.mjs — but it
// reaches Sync mode by clicking the real ModeToggle segmented control
// (main-content.tsx ModeToggle, values 'library' | 'sync') rather than flipping
// `store_app.state.appMode` in localStorage and reloading. The localStorage flip
// loses to zustand's persist rehydration on some profiles, which is why the
// bench driver could not reach the Sync tab on a populated account.
//
// Env: QA_XML_PATH, QA_APP_ENTRY, QA_LABEL, QA_IMPORT_TIMEOUT_MS
import fs from 'fs';
import os from 'os';
import path from 'path';
import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    isLoggedOut,
    performLogin,
    resolveAppEntry,
    selectSegment,
    SNAPSHOT_DIR,
} from '../ui-snapshot-shared.mjs';

const MAIN_ENTRY = resolveAppEntry();
const XML_PATH = process.env.QA_XML_PATH;
const LABEL = process.env.QA_LABEL || 'run';
const IMPORT_TIMEOUT_MS = Number(process.env.QA_IMPORT_TIMEOUT_MS) || 900_000;
const credentials = {
    password: process.env.UI_SNAPSHOT_PASSWORD,
    username: process.env.UI_SNAPSHOT_USERNAME,
};

if (!XML_PATH || !fs.existsSync(XML_PATH)) throw new Error(`bad QA_XML_PATH: ${XML_PATH}`);

const ts = () => new Date().toISOString().slice(11, 23);

async function main() {
    const outDir = path.join(SNAPSHOT_DIR, `bench-${LABEL}`);
    fs.mkdirSync(outDir, { recursive: true });

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jamendo100-'));
    const electronApp = await electron.launch({
        args: [MAIN_ENTRY, `--user-data-dir=${userDataDir}`],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });

    const mainLogs = [];
    electronApp.process().stdout.on('data', (d) => mainLogs.push(`[main] ${d}`.trimEnd()));
    electronApp.process().stderr.on('data', (d) => mainLogs.push(`[main:err] ${d}`.trimEnd()));

    await electronApp.evaluate(async ({ dialog }, xmlPath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [xmlPath] });
    }, XML_PATH);

    const page = await electronApp.firstWindow();
    // setContentSize(1280, 860) silently left the window ~725 CSS px wide, which is
    // below the breakpoint where the sidebar collapses to a hamburger — and the
    // library/sync ModeToggle lives *in* that sidebar, so the Sync tab was
    // unreachable. setBounds actually applies, so the toggle renders.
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
    // Re-assert after login — the app remounts its layout once authenticated.
    console.log(`[${ts()}] window re-sized to ${JSON.stringify(await sizeWindow())}`);
    await page.waitForTimeout(500);

    // --- Switch to Sync mode via the ModeToggle segmented control ---
    const uploadTab = page.getByRole('button', { name: /^upload$/i }).first();
    for (let i = 0; i < 5; i += 1) {
        if (await uploadTab.isVisible().catch(() => false)) break;
        // Mantine's SegmentedControl renders the <label> as a *sibling* of its
        // visually-hidden <input>, bound by `for`. Clicking the input directly
        // (even forced) doesn't fire React's onChange, and `label:has(input)`
        // never matches — so resolve the label via the input's id.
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
    console.log(`[${ts()}] reached Sync -> Upload (Rekordbox)`);
    await uploadTab.click();
    await page.waitForTimeout(500);

    // The two Upload tabs are one tab now, so the format is a control on the first
    // screen rather than part of the tab name. It is persisted, so it also carries over
    // between runs -- select it explicitly instead of trusting what is stored.
    await selectSegment(page, /^rekordbox$/i);
    await page.waitForTimeout(500);

    const tSelect = Date.now();
    await page.getByRole('button', { name: /select xml file/i }).first().click();
    await page.getByText(/preview changes/i).first().waitFor({ timeout: 60_000 });
    console.log(`[${ts()}] preview rendered after ${((Date.now() - tSelect) / 1000).toFixed(1)}s`);
    await page.screenshot({ path: path.join(outDir, '00-preview.png') }).catch(() => {});

    await page.getByRole('button', { name: /^upload$/i }).last().click();
    const t0 = Date.now();
    console.log(`[${ts()}] upload started`);

    // Sample the progress screen until terminal.
    const samples = [];
    let shot = 0;
    let finalState = null;
    while (Date.now() - t0 < IMPORT_TIMEOUT_MS) {
        const done = await page.getByText(/upload complete/i).first().isVisible().catch(() => false);
        const err = await page
            .getByText(/import failed|failed to check import progress|upload failed/i)
            .first().isVisible().catch(() => false);

        const body = await page.locator('body').innerText().catch(() => '');
        // Capture the whole progress block: the phase heading plus its counter line.
        const m = body.match(
            /(Uploading[^\n]*|Matching[^\n]*|Importing into library[^\n]*|Linking tracks to your library[^\n]*|Applying cue points and metadata[^\n]*|Finishing up[^\n]*)\n?\s*([^\n]*)/,
        );
        const line = m ? `${m[1].trim()} | ${m[2].trim()}` : '';
        const el = ((Date.now() - t0) / 1000).toFixed(1);
        if (line && samples.at(-1)?.line !== line) {
            samples.push({ el, line });
            shot += 1;
            await page
                .screenshot({ path: path.join(outDir, `${String(shot).padStart(2, '0')}-${el}s.png`) })
                .catch(() => {});
            console.log(`[${el}s] ${line}`);
        }
        if (done) { finalState = 'done'; break; }
        if (err) { finalState = 'error'; break; }
        await page.waitForTimeout(1000);
    }

    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    await page.screenshot({ path: path.join(outDir, 'final.png') }).catch(() => {});
    fs.writeFileSync(
        path.join(outDir, 'samples.tsv'),
        'elapsed_s\tprogress_text\n' + samples.map((s) => `${s.el}\t${s.line}`).join('\n') + '\n',
    );

    console.log('\n--- main-process sync lines ---');
    console.log(
        mainLogs
            .filter((l) => /\[sync\]|\[storage-check\]|error|401|fail/i.test(l) && !/Autofill|GPUCache/i.test(l))
            .slice(-80)
            .join('\n') || '(none)',
    );

    const bodyText = await page.locator('body').innerText().catch(() => '');
    console.log(`\nfinal screen: ${bodyText.replace(/\s+/g, ' ').slice(0, 500)}`);
    console.log(`\nRESULT ${LABEL}: ${finalState ?? 'TIMED OUT'} after ${elapsed}s`);
    console.log(`shots: ${outDir}`);
    await electronApp.close();
    process.exit(finalState === 'done' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
