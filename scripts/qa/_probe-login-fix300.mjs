// Scratch: log in once and dump what the screen and console say (fix300 repro).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { _electron as electron } from 'playwright';
import { forceFreshLogin, isLoggedOut, performLogin, resolveAppEntry } from '../ui-snapshot-shared.mjs';

const out = process.env.QA_OUT;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-login-'));
const app = await electron.launch({
    args: [resolveAppEntry(), `--user-data-dir=${userDataDir}`],
    env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
});
const logs = [];
app.process().stdout.on('data', (d) => logs.push(`[main] ${d}`.trimEnd()));
app.process().stderr.on('data', (d) => logs.push(`[main:err] ${d}`.trimEnd()));
const page = await app.firstWindow();
page.on('console', (m) => logs.push(`[console:${m.type()}] ${m.text()}`));
page.on('requestfailed', (r) => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
await page.waitForLoadState('load');
await forceFreshLogin(page);
await page.waitForLoadState('load');
await page.waitForTimeout(3000);
try {
    if (await isLoggedOut(page)) await performLogin(page, { password: process.env.P, username: process.env.U });
    console.log('LOGIN OK');
} catch (e) {
    console.log('LOGIN FAILED', e.message.split('\n')[0]);
}
await page.screenshot({ path: path.join(out, 'login.png') });
console.log((await page.locator('body').innerText().catch(() => '')).slice(0, 1500));
console.log(logs.filter((l) => !/Autofill|GPUCache/.test(l)).slice(-60).join('\n'));
await app.close();
