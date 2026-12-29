import fs from 'fs';
import path from 'path';
import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    getCredentials,
    isLoggedOut,
    performLogin,
    resolveAppEntry,
} from '../ui-snapshot-shared.mjs';

// Probe for subbox-app#355: Watch pointed IN PLACE at QA_WATCH_DIR (no copy, so
// the paths a Rekordbox upload recorded still match), via the real Sync -> Watch UI.
// Waits for the first pass to settle, then lingers QA_LINGER_MS so repeat polls
// show up, and prints every progress event summary plus the main-process [watch]
// lines. Writes to the logged-in dev user. Local dev only.
//
//   QA_WATCH_DIR (required), QA_APP_ENTRY, QA_LINGER_MS (default 35000),
//   QA_TIMEOUT_MS (default 1_800_000), QA_FORCE_FRESH_LOGIN

const MAIN_ENTRY = resolveAppEntry();
const WATCH_DIR = process.env.QA_WATCH_DIR;
const LINGER_MS = Number(process.env.QA_LINGER_MS) || 35_000;
const TIMEOUT_MS = Number(process.env.QA_TIMEOUT_MS) || 1_800_000;
if (!WATCH_DIR || !fs.existsSync(WATCH_DIR)) throw new Error('QA_WATCH_DIR must exist');

const credentials = getCredentials();

async function main() {
    const app = await electron.launch({
        args: [MAIN_ENTRY],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const mainLogs = [];
    app.process().stdout.on('data', (d) => mainLogs.push(`${d}`.trimEnd()));
    app.process().stderr.on('data', (d) => mainLogs.push(`[err] ${d}`.trimEnd()));
    await app.evaluate(async ({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, WATCH_DIR);

    const page = await app.firstWindow();
    await page.waitForLoadState('networkidle');
    if (process.env.QA_FORCE_FRESH_LOGIN) await forceFreshLogin(page);
    if (await isLoggedOut(page)) await performLogin(page, credentials);
    await page.waitForTimeout(1000);
    const user = await page.evaluate(
        () => JSON.parse(localStorage.getItem('store_authentication')).state.currentServer.username,
    );
    console.log('logged in as', user);
    if (user !== credentials.username) throw new Error(`wrong account: ${user}`);

    await page.evaluate(() => {
        window.__ev = [];
        window.api.ipc.on('sync:watch-progress', (_e, p) => window.__ev.push({ t: Date.now(), ...p }));
    });

    const syncToggle = page.getByText('Sync', { exact: true }).first();
    if (await syncToggle.isVisible().catch(() => false)) {
        await syncToggle.click();
        await page.waitForTimeout(800);
    }
    await page.getByRole('button', { name: /^watch$/i }).first().click();
    await page.waitForTimeout(500);
    const stale = page.getByRole('button', { name: /^stop watching$/i }).first();
    if (await stale.isVisible().catch(() => false)) {
        await stale.click();
        await page.waitForTimeout(500);
    }
    await page.getByRole('button', { name: /select directory|change directory/i }).first().click();
    await page.getByText(WATCH_DIR, { exact: false }).first().waitFor({ timeout: 10_000 });
    const t0 = Date.now();
    await page.getByRole('button', { name: /^start watching$/i }).first().click();
    console.log(`[${new Date().toISOString()}] Start Watching on ${WATCH_DIR}`);

    // Settle: the first pass that leaves 'scanning'/'uploading' for idle or error.
    const deadline = Date.now() + TIMEOUT_MS;
    let settled = null;
    let lastPrint = 0;
    while (Date.now() < deadline) {
        const ev = await page.evaluate(() => window.__ev.slice());
        const last = ev[ev.length - 1];
        if (last && Date.now() - lastPrint > 15_000) {
            console.log(`  phase=${last.phase} uploaded=${last.uploaded}/${last.total}`);
            lastPrint = Date.now();
        }
        const done = ev.find((e) => e.phase === 'idle' || e.phase === 'error');
        if (done && last.phase !== 'uploading' && last.phase !== 'scanning') {
            settled = last;
            break;
        }
        await page.waitForTimeout(1000);
    }
    console.log(`[${new Date().toISOString()}] first pass settled: ${JSON.stringify(settled)}`);
    console.log(`lingering ${LINGER_MS} ms for repeat polls`);
    await page.waitForTimeout(LINGER_MS);

    const ev = await page.evaluate(() => window.__ev.slice());
    await page.evaluate(() => window.api.ipc.invoke('sync:stop-watch')).catch(() => {});
    const stop = page.getByRole('button', { name: /^stop watching$/i }).first();
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => {});

    const phases = {};
    for (const e of ev) phases[e.phase] = (phases[e.phase] || 0) + 1;
    const maxUploaded = Math.max(0, ...ev.map((e) => e.uploaded || 0));
    const maxTotal = Math.max(0, ...ev.map((e) => e.total || 0));
    console.log('\n--- main-process watch lines ---');
    console.log(
        mainLogs
            .filter((l) => /\[watch\]|Watch poll error|subbox-id|by_location|presence/i.test(l))
            .slice(-40)
            .join('\n') || '(none)',
    );
    console.log('\nRESULT', JSON.stringify({ maxTotal, maxUploaded, phases, startedAt: t0 }));
    await app.close();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
