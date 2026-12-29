// subbox-app#351 repro: prep view, a ~50 MB WAV, rapid cue edits while playing.
// Instruments every media element + AudioContext and reports stalls.
import fs from 'fs';
import { launch, getCredentials, isLoggedOut, performLogin, setAppMode } from '/Users/lukepurnell/workspace/subbox-workspace/scripts/prod/prod-shared.mjs';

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
    H.nav = [];
    for (const m of ['pushState', 'replaceState', 'back', 'go']) {
        const orig = history[m].bind(history);
        history[m] = (...a) => { H.nav.push({ t: +(performance.now() / 1000).toFixed(2), m, to: String(a[2] ?? a[0] ?? ''), stack: new Error().stack.split('\n').slice(2, 9).map((l) => l.trim().replace(/https?:\/\/[^/]+\/|file:\/\/[^ )]+\/renderer\//, '')).join(' < ') }); return orig(...a); };
    }
    window.addEventListener('hashchange', (e) => H.nav.push({ t: +(performance.now() / 1000).toFixed(2), m: 'hashchange', to: e.newURL.split('#')[1] }));
    window.addEventListener('popstate', () => H.nav.push({ t: +(performance.now() / 1000).toFixed(2), m: 'popstate', to: location.hash }));
    H.act = (x) => H.nav.push({ t: +(performance.now() / 1000).toFixed(2), m: 'ACT', to: x });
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
    const h = await launch({ viewport: { width: 1440, height: 900 } });
    const page = h.page;
    const app = { close: () => h.close() };
    await page.context().addInitScript(INIT);
    if (process.env.HANG_NOSTORE) {
        await page.context().addInitScript((patch) => { window.__fetchPatch = patch; }, JSON.parse(process.env.HANG_NOSTORE));
        await page.context().addInitScript(() => {
            const f = window.fetch;
            window.fetch = (input, init) => (String(input?.url ?? input).includes('/rest/stream') ? f(input, { ...init, ...(window.__fetchPatch || {}) }) : f(input, init));
        });
        log('waveform fetch patched:', process.env.HANG_NOSTORE);
    }
    log('viewport', await page.evaluate(() => `${innerWidth}x${innerHeight}`));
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
    if (await isLoggedOut(page)) await performLogin(page, getCredentials());
    const who = await page.evaluate(() => JSON.parse(localStorage.getItem('store_authentication')).state.currentServer?.username);
    log('logged in as', who);
    if (who !== 'jerome') throw new Error('not jerome: ' + who);
    await setAppMode(page, 'library').catch((e) => log('setAppMode:', e.message));
    const setCueA = page.getByRole('button', { name: 'Set cue A at the playhead' });
    for (let i = 0; i < 3; i++) {
        await page.evaluate((id) => { window.location.hash = `#/track/${id}/prep`; }, SUBBOX_ID);
        try { await setCueA.waitFor({ timeout: 30000 }); break; } catch { log('prep view not up, retry', i); await page.screenshot({ path: `${OUT}/00-retry${i}.png` }); if (i === 2) throw new Error('prep view never came up'); }
    }
    log('prep view up');
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${OUT}/01-prep.png` });

    const stallWatch = async (label, ms) => {
        const samples = [];
        const end = Date.now() + ms;
        while (Date.now() < end) {
            const s = await snap(page);
            samples.push({ w: Date.now(), s });
            await page.waitForTimeout(250);
        }
        // the prep element = the one playing a /stream raw url, not paused
        const progress = samples.map(({ w, s }) => {
            const el = s.els.find((e) => /stream\.view/.test(e.src) && e.connected === false) ?? s.els.at(-1);
            return { w, ct: el?.ct, paused: el?.paused, rs: el?.rs, i: el?.i };
        });
        const first = progress[0], last = progress.at(-1);
        const wall = (last.w - first.w) / 1000;
        const moved = (last.ct ?? 0) - (first.ct ?? 0);
        log(`${label}: el#${last.i} wall=${wall.toFixed(1)}s ct ${first.ct}->${last.ct} (moved ${moved.toFixed(2)}s) paused=${last.paused} readyState=${last.rs} ctx=${samples.at(-1).s.ctx}`);
        return { wall, moved, last };
    };

    const t1 = Date.now(); const rel = () => ((Date.now() - t1) / 1000).toFixed(1);
    const fin = []; page.on('requestfinished', (r) => { if (/stream/.test(r.url()) && !r.headers()['range']) fin.push(rel()); });
    const st = () => page.evaluate(() => { const el = window.__hang.els.find((e) => (e.currentSrc || '').includes('format=raw')); if (!el) return 'no prep el'; const b = el.buffered; const r = []; for (let i = 0; i < b.length; i++) r.push(`${b.start(i).toFixed(1)}-${b.end(i).toFixed(1)}`); return `ct=${el.currentTime.toFixed(2)} paused=${el.paused} rs=${el.readyState} buf=[${r}]`; });
    const spinner = async () => (await page.locator('[aria-label="Track overview"] [class*="status"]').count()) > 0;
    log('t=0 prep open; waveform loading:', await spinner());
    await page.keyboard.press('Space');
    for (let i = 0; i < 40; i++) {
        if (i === 6) { await page.getByRole('button', { name: 'Set cue A at the playhead' }).click(); log(rel(), 'set cue A'); }
        if (i === 8) { const ov = page.getByLabel('Track overview'); const bb = await ov.boundingBox(); await ov.click({ position: { x: bb.width * 0.5, y: bb.height / 2 } }); log(rel(), 'clicked overview at 50%'); }
        if (i === 10) { await page.getByRole('button', { name: 'Play from cue A' }).click().catch(() => {}); log(rel(), 'play from cue A'); }
        log(rel(), await st(), 'waveformLoading=', await spinner(), 'fullGETfinished=', fin.join(','));
        await page.waitForTimeout(500);
    }
    await page.screenshot({ path: `${OUT}/cold.png` });
    fs.writeFileSync(`${OUT}/events.json`, JSON.stringify(await page.evaluate(() => window.__hang.ev), null, 1));
    await app.close();
};
main().catch((e) => { console.error(e); process.exit(1); });
