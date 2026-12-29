// Probe: dump the ModeToggle DOM so we can pick a reliable selector for switching
// the app into Sync mode.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { _electron as electron } from 'playwright';

import { forceFreshLogin, isLoggedOut, performLogin, resolveAppEntry } from '../ui-snapshot-shared.mjs';

const credentials = {
    password: process.env.UI_SNAPSHOT_PASSWORD,
    username: process.env.UI_SNAPSHOT_USERNAME,
};

const log = (...a) => { console.log(...a); };

async function main() {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
    const app = await electron.launch({
        args: [resolveAppEntry(), `--user-data-dir=${userDataDir}`],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 860);
    });
    await page.waitForLoadState('networkidle');
    await forceFreshLogin(page);
    await page.waitForLoadState('networkidle');
    if (await isLoggedOut(page)) {
        try { await performLogin(page, credentials); }
        catch { await page.waitForTimeout(3000); }
    }
    await page.waitForTimeout(2500);

    const info = await page.evaluate(() => {
        const inputs = [...document.querySelectorAll('input[type="radio"]')].map((i) => ({
            checked: i.checked,
            cls: i.className,
            id: i.id,
            outer: i.outerHTML.slice(0, 200),
            parentTag: i.parentElement?.tagName,
            value: i.value,
        }));
        const radiogroup = document.querySelector('[role="radiogroup"]');
        return {
            inputs,
            radiogroupHTML: radiogroup ? radiogroup.outerHTML.slice(0, 1500) : '(no radiogroup)',
        };
    });
    log('RADIO INPUTS:', JSON.stringify(info.inputs, null, 2));
    log('\nRADIOGROUP HTML:\n', info.radiogroupHTML);

    // Try switching via the label bound to the sync input, then report what happened.
    const res = await page.evaluate(() => {
        const input = document.querySelector('input[type="radio"][value="sync"]');
        if (!input) return 'no sync input';
        const label = input.id ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null;
        (label || input).click();
        return label ? 'clicked label' : 'clicked input';
    });
    log('\nswitch attempt:', res);
    await page.waitForTimeout(2500);

    const after = await page.evaluate(() => ({
        appMode: JSON.parse(localStorage.getItem('store_app') || '{}')?.state?.appMode,
        hasUploadBtn: [...document.querySelectorAll('button')].some((b) =>
            /^upload$/i.test((b.textContent || '').trim()),
        ),
    }));
    log('after switch:', JSON.stringify(after));

    await app.close();
    process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
