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

    const setCueA = page.getByRole('button', { name: 'Set cue A at the playhead' });
    const toLibrary = async () => {
        const lib = page.getByText('Library', { exact: true }).first();
        await lib.click({ timeout: 5000 }).catch((e) => log('no Library toggle', e.message.slice(0, 80)));
        await page.waitForTimeout(1500);
    };
    await toLibrary();
    for (let i = 0; i < 4; i++) {
        await page.evaluate((id) => { window.location.hash = `#/track/${id}/prep`; }, SUBBOX_ID);
        try { await setCueA.waitFor({ timeout: 20000 }); break; } catch { log('prep view not up, retry', i); await page.screenshot({ path: `${OUT}/00-retry${i}.png` }); if (i === 3) throw new Error('prep view never came up'); await toLibrary(); }
    }
    log('prep view up');
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${OUT}/01-prep.png` });


    page.on('framenavigated', (f) => log('framenavigated', f.url().split('#')[1]));
    await page.evaluate(() => { window.__hashes = []; window.addEventListener('hashchange', (e) => window.__hashes.push([performance.now() | 0, e.newURL.split('#')[1], new Error().stack.slice(0, 300)])); });
    const st = () => page.evaluate(() => (window.__hang.els.map((el, i) => `#${i} ct=${el.currentTime.toFixed(2)} p=${el.paused} rs=${el.readyState} ns=${el.networkState} ${el.error ? 'ERR' + el.error.code + ':' + el.error.message : ''} ${(el.currentSrc || '').includes('format=raw') ? 'RAW' : ''}`).join(' | ')) + ' ctx=' + window.__hang.ctxs.map((c) => c.state + '@' + c.sampleRate) + ' hash=' + location.hash.slice(0, 60));
    await page.getByLabel('Track overview').waitFor({ timeout: 240000 });
    log('overview ready');
    if (process.env.HANG_PLAY) await page.keyboard.press('Space');
    for (let i = 0; i < 30; i++) {
        const ov = await page.getByLabel('Track overview').count();
        const det = await page.getByLabel('Track detail').count();
        const cueA = await page.getByRole('button', { name: 'Set cue A at the playhead' }).count();
        log(`overview=${ov} detail=${det} setCueA=${cueA}`, await st());
        if (i % 5 === 0) await page.screenshot({ path: `${OUT}/t${String(i).padStart(2, '0')}.png` });
        await page.waitForTimeout(1000);
    }
    await page.screenshot({ path: `${OUT}/probe.png` });
    log('hashes', JSON.stringify(await page.evaluate(() => window.__hashes)));
    const ev = await page.evaluate(() => window.__hang.ev);
    fs.writeFileSync(`${OUT}/events.json`, JSON.stringify(ev, null, 1));
    fs.writeFileSync(`${OUT}/net.json`, JSON.stringify(net, null, 1));
    fs.writeFileSync(`${OUT}/console.log`, consoleLines.join('\n'));
    await app.close();
};
main().catch((e) => { console.error(e); process.exit(1); });
