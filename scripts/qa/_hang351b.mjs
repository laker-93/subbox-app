// subbox-app#351 repro: prep view, a ~50 MB WAV, rapid cue edits while playing.
// Instruments every media element + AudioContext and reports stalls.
import { _electron as electron } from 'playwright';
import fs from 'fs';
import { getCredentials, isLoggedOut, performLogin, resolveAppEntry } from '../ui-snapshot-shared.mjs';

const SUBBOX_ID = process.env.HANG_SUBBOX_ID;
const OUT = process.env.HANG_OUT || '/tmp/hang351';
fs.mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const INIT = () => {
    if (window.__hang) return;
    const H = (window.__hang = { els: [], ctxs: [], ev: [] });
    const t = () => performance.now() / 1000;
    const rec = (el, type) => {
        const b = el.buffered;
        const ranges = [];
        for (let i = 0; i < b.length; i++) ranges.push([+b.start(i).toFixed(1), +b.end(i).toFixed(1)]);
        H.ev.push({
            t: +t().toFixed(2), el: H.els.indexOf(el), type,
            ct: +el.currentTime.toFixed(2), rs: el.readyState, ns: el.networkState,
            paused: el.paused, src: (el.currentSrc || el.src || '').slice(0, 60), buf: ranges,
            err: el.error ? el.error.code + ' ' + el.error.message : undefined,
        });
        if (H.ev.length > 4000) H.ev.splice(0, 1000);
    };
    const track = (el) => {
        if (H.els.includes(el)) return;
        H.els.push(el);
        for (const type of ['loadstart', 'play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'seeked', 'error', 'emptied', 'abort', 'ended', 'canplay', 'canplaythrough', 'suspend']) {
            el.addEventListener(type, () => rec(el, type));
        }
    };
    H.stuck = [];
    const last = new Map();
    setInterval(() => {
        const now = performance.now() / 1000;
        for (const el of H.els) {
            const p = last.get(el);
            if (!el.paused && !el.ended && el.src) {
                if (p && Math.abs(el.currentTime - p.ct) < 0.02) {
                    if (!p.since) p.since = p.t;
                    p.dur = now - p.since; p.rs = el.readyState; p.ns = el.networkState; p.at = el.currentTime;
                    p.t = now; continue;
                }
                if (p?.since && p.dur > 0.6) H.stuck.push({ el: H.els.indexOf(el), from: +p.since.toFixed(1), dur: +p.dur.toFixed(2), at: +p.at.toFixed(2), rs: p.rs, ns: p.ns });
            } else if (p?.since && p.dur > 0.6) {
                H.stuck.push({ el: H.els.indexOf(el), from: +p.since.toFixed(1), dur: +p.dur.toFixed(2), at: +p.at.toFixed(2), rs: p.rs, ns: p.ns, endedBy: 'pause' });
            }
            last.set(el, { ct: el.currentTime, t: now });
        }
    }, 200);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...a) { track(this); rec(this, 'play()'); return play.apply(this, a); };
    const C = window.AudioContext;
    window.AudioContext = function (...a) { const c = new C(...a); H.ctxs.push(c); c.addEventListener('statechange', () => H.ev.push({ t: +t().toFixed(2), type: 'ctx:' + c.state })); return c; };
    window.AudioContext.prototype = C.prototype;
    const mes = C.prototype.createMediaElementSource;
    C.prototype.createMediaElementSource = function (el) { track(el); H.ev.push({ t: +t().toFixed(2), type: 'createMediaElementSource', el: H.els.indexOf(el) }); return mes.call(this, el); };
};

const snap = (page) =>
    page.evaluate(() => {
        const H = window.__hang;
        return {
            ctx: H.ctxs.map((c) => c.state),
            els: H.els.map((el, i) => ({
                i, ct: +el.currentTime.toFixed(2), paused: el.paused, rs: el.readyState, ns: el.networkState,
                src: (el.currentSrc || '').slice(0, 50), connected: el.isConnected,
            })),
        };
    });

const main = async () => {
    const app = await electron.launch({
        args: [resolveAppEntry()],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    await app.context().addInitScript(INIT);
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900));
    const consoleLines = [];
    page.on('console', (m) => consoleLines.push(`[${((Date.now() - t0) / 1000).toFixed(1)}s][${m.type()}] ${m.text()}`.slice(0, 400)));
    page.on('pageerror', (e) => consoleLines.push(`[pageerror] ${e.message}`));
    const net = [];
    page.on('request', (r) => { if (/stream|\/dj|dj\/summary|getSong/.test(r.url())) net.push({ t: (Date.now() - t0) / 1000, dir: 'req', m: r.method(), url: r.url().replace(/&(p|t|s)=[^&]*/g, '').slice(0, 140), range: r.headers()['range'] }); });
    page.on('response', (r) => { if (/stream|\/dj|dj\/summary|getSong/.test(r.url())) net.push({ t: (Date.now() - t0) / 1000, dir: 'res', status: r.status(), url: r.url().replace(/&(p|t|s)=[^&]*/g, '').slice(0, 140), cr: r.headers()['content-range'] }); });
    page.on('requestfailed', (r) => { if (/stream/.test(r.url())) net.push({ t: (Date.now() - t0) / 1000, dir: 'FAIL', err: r.failure()?.errorText, url: r.url().slice(0, 100) }); });

    const KBPS = Number(process.env.HANG_KBPS || 0);
    if (KBPS) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: (KBPS * 1024) / 8, uploadThroughput: (5000 * 1024) / 8 });
        log('throttled to', KBPS, 'kbit/s down, 60 ms latency');
    }
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(3000);
    if (process.env.QA_FORCE_FRESH_LOGIN) {
        await page.evaluate(() => localStorage.removeItem('store_authentication'));
        await page.reload();
        await page.waitForTimeout(2000);
    }
    if (await isLoggedOut(page)) await performLogin(page, getCredentials());
    const who = await page.evaluate(() => JSON.parse(localStorage.getItem('store_authentication')).state.currentServer?.username);
    log('logged in as', who);


    const toLibrary = async () => {
        await page.getByText('Library', { exact: true }).first().click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(1500);
    };
    const mainBtn = page.locator('button.player-state-paused, button.player-state-playing').first();
    const mainState = async () => (await mainBtn.getAttribute('class'))?.includes('player-state-playing') ? 'playing' : 'paused';
    // which element is the app's player: anything not on the prep raw URL that has played
    const els = () => page.evaluate(() => window.__hang.els.map((el, i) => ({ i, ct: +el.currentTime.toFixed(2), paused: el.paused, rs: el.readyState, ns: el.networkState, src: (el.currentSrc || '').replace(/&(p|t|s)=[^&]*/g, '').slice(0, 160), dur: +(el.duration || 0).toFixed(1) })));
    const watch = async (label, ms) => {
        const a = await els(); await page.waitForTimeout(ms); const b = await els();
        log(label, 'bar=', await mainState());
        for (const e of b) { const p = a.find((x) => x.i === e.i); log(`   el#${e.i} ${p?.ct}->${e.ct} paused=${e.paused} rs=${e.rs} ns=${e.ns} dur=${e.dur} ${e.src.includes('format=raw') ? 'RAW' : ''} ${e.src.slice(-90)}`); }
    };

    await toLibrary();
    await page.evaluate(() => { window.location.hash = '#/library/songs'; });
    const row = page.getByText(process.env.HANG_TITLE || 'Hang351 Bassline Dub', { exact: true }).first();
    await row.waitFor({ timeout: 20000 });
    await row.dblclick();
    await page.waitForTimeout(3000);
    if ((await mainState()) === 'paused') { log('dblclick left it paused; pressing the bar play'); await mainBtn.click(); await page.waitForTimeout(1500); }
    await watch('main player playing the WAV', 3000);

    // open the prep view from the player bar while the main player plays
    await row.click({ button: 'right' });
    const mi = page.getByRole('menuitem', { name: 'Prep track' }).first();
    if (await mi.waitFor({ timeout: 5000 }).then(() => true).catch(() => false)) await mi.click();
    else { log('no Prep track menu item; using the URL'); await page.keyboard.press('Escape'); await page.evaluate((id) => { window.location.hash = `#/track/${id}/prep`; }, process.env.HANG_SUBBOX_ID); }
    await page.getByRole('button', { name: 'Set cue A at the playhead' }).waitFor({ timeout: 30000 });
    log('prep view up');
    await page.waitForTimeout(3000);
    await watch('prep open, main still playing', 2000);

    // edit cues while the MAIN player plays (no prep play): seek prep by overview clicks, set cues
    const letters = 'ABCDEFGH';
    for (let round = 0; round < 3; round++) {
        for (const L of letters) {
            const ov = await page.getByLabel('Track overview').boundingBox({ timeout: 3000 }).catch(async () => {
                log('overview gone; hash', await page.evaluate(() => location.hash));
                await page.screenshot({ path: `${OUT}/b0-overview-gone-${round}-${L}.png` });
                return null;
            });
            if (ov) await page.mouse.click(ov.x + ov.width * (0.05 + Math.random() * 0.9), ov.y + ov.height / 2);
            await page.waitForTimeout(150 + Math.random() * 250);
            await page.getByRole('button', { name: `Set cue ${L} at the playhead` }).first().click({ timeout: 3000 }).catch(() => {});
            await page.waitForTimeout(150 + Math.random() * 250);
        }
        await watch(`after edit round ${round + 1}`, 2000);
    }
    // play from cues in prep (pauses the main player), more edits
    for (const L of 'BCDEF') {
        await page.getByRole('button', { name: `Play from cue ${L}` }).first().click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(400);
        await page.getByRole('button', { name: `Set cue ${L} at the playhead` }).first().click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(300);
    }
    await watch('after prep cue plays', 2000);
    await page.screenshot({ path: `${OUT}/b1-prep.png` });

    // leave the prep view, resume the main player from the bar
    await page.goBack();
    await page.waitForTimeout(2000);
    log('left prep view; hash', await page.evaluate(() => location.hash));
    if ((await mainState()) === 'paused') await mainBtn.click();
    await page.waitForTimeout(1000);
    await watch('main resumed after prep', 4000);
    // seek on the bar's slider a few times (the reporter's "next cue only moved ~0.5 cm")
    const bar = await page.locator('[class*="playerbar"] [role="slider"]').first().boundingBox().catch(() => null);
    log('slider box', JSON.stringify(bar));
    for (const f of [0.3, 0.55, 0.8]) {
        const sl = await page.getByRole('slider').first().boundingBox().catch(() => null);
        if (sl) await page.mouse.click(sl.x + sl.width * f, sl.y + sl.height / 2);
        await watch(`main after bar seek to ${f}`, 3000);
    }
    await page.screenshot({ path: `${OUT}/b2-main.png` });
    // reload; press play
    await page.reload();
    await page.waitForTimeout(5000);
    if ((await mainState()) === 'paused') await mainBtn.click();
    await watch('main after reload + play', 5000);
    const stuck = await page.evaluate(() => window.__hang.stuck);
    log('stuck stretches after reload:', JSON.stringify(stuck));
    fs.writeFileSync(`${OUT}/net.json`, JSON.stringify(net, null, 1));
    fs.writeFileSync(`${OUT}/console.log`, consoleLines.join('\n'));
    await page.screenshot({ path: `${OUT}/b3-reload.png` });
    await app.close();
};
main().catch((e) => { console.error(e); process.exit(1); });
