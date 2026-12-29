import path from 'path';
import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    getCredentials,
    performLogin,
    resolveAppEntry,
    SNAPSHOT_DIR,
    waitForRouteSettled,
} from '../ui-snapshot-shared.mjs';

// One-off maintenance driver: wipe every track and playlist for the local dev
// test account (test260526) back to a fresh state, using the real front-end
// delete mechanisms (song context menu "Delete track" -> DELETE {pymix}/track,
// playlist context menu "Delete playlist" -> DELETE {pymix}/playlist per
// playlist) rather than touching the DB/files directly.
//
// Not a repeatable test-* regression — ad-hoc, hence the leading underscore
// (see _probe-*.mjs convention).
//
// Usage: node scripts/qa/_reset-account.mjs

const MAIN_ENTRY = resolveAppEntry();
const log = (...a) => console.log('[reset-account]', ...a);

async function goto(page, route) {
    const baseUrl = page.url().split('#')[0];
    await page.goto(`${baseUrl}#${route}`);
    await waitForRouteSettled(page);
}

// The header row also has role="row" (aria-rowindex="1", text like
// "TITLE|ALBUM|GENRE..."); real data rows always start with their displayed
// row number ("1|10|Cloudkicker|...").
async function dataRows(page) {
    const rows = await page.locator('[role="row"]').all();
    const out = [];
    for (const row of rows) {
        const text = await row.innerText().catch(() => '');
        if (/^\d/.test(text.trim())) out.push(row);
    }
    return out;
}

async function rowPoint(row) {
    const box = await row.boundingBox();
    if (!box) return null;
    return {
        x: box.x + Math.min(box.width / 2, 200),
        y: box.height > 4 ? box.y + box.height / 2 : box.y + 18,
    };
}

// Clears one screenful of rows at a time (mod+a selects only currently-loaded
// rows in this virtualized/infinite list), repeating until the route shows no
// data rows. Returns the number of cycles run.
async function clearAllRows(page, { confirmName, contextItemRegex, kind, maxCycles, route }) {
    let cycles = 0;
    for (;;) {
        cycles += 1;
        if (maxCycles && cycles > maxCycles) {
            log(`${kind}: stopping after QA_MAX_CYCLES=${maxCycles} (dry-run cap)`);
            break;
        }
        if (cycles > 40) {
            log(`${kind}: bailing after 40 cycles — something's stuck`);
            await page.screenshot({ path: path.join(SNAPSHOT_DIR, `qa-reset-${kind}-stuck.png`) });
            break;
        }

        await goto(page, route);
        await page.waitForTimeout(2500);

        const rows = await dataRows(page);
        if (rows.length === 0) {
            log(`${kind}: 0 rows — clean (after ${cycles - 1} delete cycle(s))`);
            break;
        }
        log(`${kind}: cycle ${cycles}, ${rows.length} row(s) loaded`);

        const pt = await rowPoint(rows[0]);
        if (!pt) {
            log(`${kind}: first row has no bounding box, stopping`);
            break;
        }

        // Left-click focuses the list container (required for the mod+a hotkey)
        // and selects that row; mod+a then expands selection to every loaded row.
        await page.mouse.click(pt.x, pt.y);
        await page.waitForTimeout(300);
        await page.keyboard.press('Meta+a');
        await page.waitForTimeout(300);

        await page.mouse.click(pt.x, pt.y, { button: 'right' });
        await page.waitForTimeout(800);

        const menuItem = page.getByText(contextItemRegex).first();
        if (!(await menuItem.count())) {
            log(`${kind}: context menu item not found, stopping`);
            await page.screenshot({ path: path.join(SNAPSHOT_DIR, `qa-reset-${kind}-nomenuitem.png`) });
            break;
        }
        await menuItem.click();
        await page.waitForTimeout(800);
        await page.screenshot({ path: path.join(SNAPSHOT_DIR, `qa-reset-${kind}-modal-debug.png`) });
        const dialogCount = await page.getByRole('dialog').count();
        log(`${kind}: dialog count after menu click =`, dialogCount);

        // Scope to the dialog: /library/songs has a sidebar "Is favorited: Yes/No"
        // filter whose "Yes" button otherwise false-matches the generic confirm regex.
        const confirmBtn = page.getByRole('dialog').getByRole('button', { name: confirmName }).first();
        const confirmBtnCount = await confirmBtn.count();
        log(`${kind}: confirm button count =`, confirmBtnCount);
        if (!confirmBtnCount) {
            log(`${kind}: no confirm button, stopping`);
            break;
        }
        const confirmedAt = Date.now();
        const allRequests = [];
        const reqListener = (req) => {
            if (req.method() === 'DELETE') allRequests.push(req.url());
        };
        page.on('request', reqListener);
        await confirmBtn.click();

        const successLoc = page.getByText(/deleted|success/i).first();
        const errorLoc = page.getByText(/error|failed/i).first();
        const outcome = await Promise.race([
            successLoc.waitFor({ timeout: 30_000 }).then(() => 'success-toast'),
            errorLoc.waitFor({ timeout: 30_000 }).then(() => 'error-toast'),
        ]).catch(() => 'no-toast');
        page.off('request', reqListener);
        log(`${kind}: cycle ${cycles} outcome=${outcome} (${Date.now() - confirmedAt}ms)`);
        log(`${kind}: DELETE requests seen during click:`, JSON.stringify(allRequests));
        if (outcome === 'error-toast') {
            const matchedText = await errorLoc.textContent().catch(() => '(gone)');
            log(`${kind}: matched error element text:`, JSON.stringify(matchedText));
        } else if (outcome === 'success-toast') {
            const matchedText = await successLoc.textContent().catch(() => '(gone)');
            log(`${kind}: matched success element text:`, JSON.stringify(matchedText));
        }

        // Let Navidrome's async rescan (and query invalidation) settle before the
        // next cycle re-navigates and refetches.
        await page.waitForTimeout(4000);
    }
    return cycles - 1;
}

(async () => {
    const electronApp = await electron.launch({ args: [MAIN_ENTRY] });
    electronApp.process().stdout?.on('data', (d) => process.stdout.write('[main] ' + d));
    electronApp.process().stderr?.on('data', (d) => process.stdout.write('[main:err] ' + d));

    const page = await electronApp.firstWindow();
    await page.waitForLoadState('domcontentloaded');

    const deleteCalls = { playlist: [], track: [] };
    page.on('response', async (res) => {
        const url = res.url();
        const method = res.request().method();
        if (method !== 'DELETE') return;
        if (/\/track(\?|$)/.test(url)) {
            deleteCalls.track.push({ status: res.status(), url });
        } else if (/\/playlist(\?|$)/.test(url)) {
            deleteCalls.playlist.push({ status: res.status(), url });
        }
    });

    await forceFreshLogin(page);
    await performLogin(page, getCredentials());
    log('logged in');

    log('--- clearing playlists ---');
    const playlistCycles = await clearAllRows(page, {
        confirmName: /^(confirm|yes|delete|ok)$/i,
        contextItemRegex: /^delete playlist$/i,
        kind: 'playlist',
        route: '/playlists',
    });

    log('--- clearing tracks ---');
    const trackCycles = await clearAllRows(page, {
        confirmName: /^(confirm|yes|delete|ok)$/i,
        contextItemRegex: /^delete (track|song)$/i,
        kind: 'track',
        maxCycles: process.env.QA_MAX_CYCLES ? Number(process.env.QA_MAX_CYCLES) : undefined,
        route: '/library/songs',
    });

    log('--- summary ---');
    log('playlist delete cycles:', playlistCycles, '| DELETE /playlist calls:', deleteCalls.playlist.length);
    log('track delete cycles:', trackCycles, '| DELETE /track calls:', deleteCalls.track.length);

    await page.screenshot({ path: path.join(SNAPSHOT_DIR, 'qa-reset-final-songs.png') });
    await goto(page, '/playlists');
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(SNAPSHOT_DIR, 'qa-reset-final-playlists.png') });

    await electronApp.close();
})().catch((e) => {
    console.error('[reset-account] driver error:', e);
    process.exit(9);
});
