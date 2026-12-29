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
    const app = await electron.launch({
        args: [resolveAppEntry()],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    await app.context().addInitScript(INIT);
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w?.unmaximize(); w?.setBounds({ x: 0, y: 0, width: 1680, height: 1000 }); });
    await page.waitForTimeout(500);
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

    const tw = Date.now();
    await page.getByLabel('Track overview').waitFor({ timeout: 240000 });
    log('waveform ready after', ((Date.now() - tw) / 1000).toFixed(1), 's');
    // 1. play from the start
    await page.keyboard.press('Space');
    const r1 = await stallWatch('baseline play', 5000);

    const letters = 'ABCDEFGH';
    const results = [];
    // 2. rapid cue edits while playing: set cue, jump to it, set next, in quick succession
    for (let round = 0; round < 6; round++) {
        for (let k = 0; k < letters.length; k++) {
            const L = letters[k];
            const act = (x) => page.evaluate((x) => window.__hang.act(x), x);
            const ov = await page.getByLabel('Track overview').boundingBox({ timeout: 3000 }).catch(async () => {
                const shot = `${OUT}/gone-${round}-${L}.png`;
                await page.screenshot({ path: shot });
                log('overview gone', shot, await page.evaluate(() => location.hash + ' ' + document.title + ' ' + (document.querySelector('[role=dialog]')?.textContent || '').slice(0, 200)));
                return null;
            });
            if (!ov) { fs.writeFileSync(`${OUT}/nav.json`, JSON.stringify(await page.evaluate(() => window.__hang.nav), null, 1)); throw new Error('overview gone; nav.json written'); }
            if (ov) { const fx = 0.05 + Math.random() * 0.9; await act(`overview click ${L} fx=${fx.toFixed(2)} box=${JSON.stringify(ov)}`); await page.getByLabel('Track overview').click({ position: { x: ov.width * fx, y: ov.height / 2 }, timeout: 3000 }).catch((e) => log('overview click failed', e.message.slice(0, 120))); }
            await page.waitForTimeout(100 + Math.random() * 300);
            await act(`set cue ${L}`);
            await page.getByRole('button', { name: `Set cue ${L} at the playhead` }).first().click({ timeout: 3000 }).catch(() => {});
            await page.waitForTimeout(150 + Math.random() * 300);
            const playBtn = page.getByRole('button', { name: `Play from cue ${letters[(k + 3) % 8]}` }).first();
            if (await playBtn.count()) await act(`play from ${letters[(k + 3) % 8]}`);
            if (await playBtn.count()) await playBtn.click({ timeout: 2000 }).catch(() => {});
            await page.waitForTimeout(200 + Math.random() * 300);
        }
        results.push(await stallWatch(`after edit round ${round + 1}`, 3000));
    }
    // 3. paused edits, then play
    await page.keyboard.press('Space');
    await page.waitForTimeout(500);
    for (const L of 'CDE') {
        await page.getByRole('button', { name: `Play from cue ${L}` }).first().click({ timeout: 2000 }).catch(() => {});
        await page.keyboard.press('Space').catch(() => {});
        await page.waitForTimeout(300);
        await page.getByRole('button', { name: `Set cue ${L} at the playhead` }).first().click({ timeout: 2000 }).catch(() => {});
    }
    await page.keyboard.press('Space');
    results.push(await stallWatch('paused edits then play', 5000));
    await page.screenshot({ path: `${OUT}/02-after-edits.png` });

    const stuckBefore = await page.evaluate(() => window.__hang.stuck);
    const evBefore = await page.evaluate(() => window.__hang.ev);
    fs.writeFileSync(`${OUT}/events-before-reload.json`, JSON.stringify(evBefore, null, 1));
    // 4. reload (the reporter's "refresh didn't clear it"), then play
    await page.reload();
    await setCueA.waitFor({ timeout: 30000 }).catch(() => log('prep not up after reload'));
    await page.waitForTimeout(3000);
    await page.keyboard.press('Space');
    results.push(await stallWatch('after reload play', 5000));
    await page.getByRole('button', { name: 'Play from cue F' }).first().click({ timeout: 2000 }).catch(() => {});
    results.push(await stallWatch('after reload jump to F', 5000));
    await page.screenshot({ path: `${OUT}/03-after-reload.png` });

    const ev = await page.evaluate(() => window.__hang.ev);
    fs.writeFileSync(`${OUT}/events.json`, JSON.stringify(ev, null, 1));
    fs.writeFileSync(`${OUT}/net.json`, JSON.stringify(net, null, 1));
    fs.writeFileSync(`${OUT}/console.log`, consoleLines.join('\n'));
    const stuckAfter = await page.evaluate(() => window.__hang.stuck);
    log('stuck stretches before reload:', JSON.stringify(stuckBefore));
    log('stuck stretches after reload:', JSON.stringify(stuckAfter));
    const stalls = [r1, ...results].filter((r) => !r.last.paused && r.moved < r.wall * 0.5);
    log('STALLS:', stalls.length, 'of', results.length + 1, 'windows');
    log('waiting/stalled/error events:', ev.filter((e) => /waiting|stalled|error|abort|emptied/.test(e.type)).length);
    await app.close();
};
main().catch((e) => { console.error(e); process.exit(1); });
