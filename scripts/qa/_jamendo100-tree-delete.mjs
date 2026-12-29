// Scratch driver: delete + Undo on the REAL jamendo playlists (Chill, By Vibe's
// children, a jamendo track) via the flat /playlists page and search, since a
// live check found the sidebar has no folder-tree UI in this build (see the
// _diag-sidebar*.mjs probes: '#left-sidebar [role="tree"]' and
// '[data-node-id]' do not exist anywhere in the DOM -- /playlists lists all 5
// playlists in one flat, unindented table, no folder column at all). That is
// itself the headline finding; this script tests what the flat UI actually
// offers: playlist delete/undo and track delete/undo.
//
// Env: UI_SNAPSHOT_USERNAME, UI_SNAPSHOT_PASSWORD, QA_APP_ENTRY
import fs from 'fs';
import os from 'os';
import path from 'path';
import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    isLoggedOut,
    performLogin,
    resolveAppEntry,
    SNAPSHOT_DIR,
} from '../ui-snapshot-shared.mjs';
import { devRequest, pymixLogin } from './dev-http.mjs';

const PYMIX = 'https://pymix.docker.localhost/pymix';
const MAIN_ENTRY = resolveAppEntry();
const credentials = {
    password: process.env.UI_SNAPSHOT_PASSWORD,
    username: process.env.UI_SNAPSHOT_USERNAME,
};

const log = (...a) => console.log('[jamendo-tree-delete]', ...a);
const checks = [];
const check = (label, ok, detail = '') => {
    checks.push(ok);
    log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`);
};

let cookie = '';
const pymix = async (method, route, body) => {
    const res = await devRequest(`${PYMIX}${route}`, {
        body: body ? JSON.stringify(body) : undefined,
        headers: { Connection: 'close', Cookie: cookie, 'Content-Type': 'application/json' },
        method,
    });
    if (res.status !== 200) throw new Error(`${method} ${route}: ${res.status} ${res.body}`);
    return res.json();
};
const getTree = () => pymix('GET', '/playlists/tree');

async function waitForTree(predicate, timeout = 10_000) {
    const until = Date.now() + timeout;
    let tree;
    do {
        tree = await getTree();
        if (predicate(tree)) return tree;
        await new Promise((r) => setTimeout(r, 400));
    } while (Date.now() < until);
    return tree;
}

const toastWith = (page, text) => page.getByRole('alert').filter({ hasText: text });
async function confirmDialog(page) {
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ timeout: 5000 });
    const text = (await dialog.innerText()).replace(/\s+/g, ' ');
    return { dialog, text };
}
const shot = async (page, name) => {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const p = path.join(SNAPSHOT_DIR, `jamendo-tree-delete-${name}.png`);
    await page.screenshot({ path: p });
    log('screenshot:', p);
};
const rowOf = async (page, name) => {
    const index = await page.locator('main [data-row-index]', { hasText: name }).first()
        .getAttribute('data-row-index');
    if (index === null) return null;
    return page.locator(`main [data-row-index="${index}"]`).first();
};

async function main() {
    cookie = await pymixLogin(PYMIX, credentials.username, credentials.password);
    const before = await getTree();
    const chill = before.nodes.find((n) => n.name === 'Chill');
    const byVibe = before.nodes.find((n) => n.name === 'By Vibe');
    const peakTime = before.nodes.find((n) => n.name === 'Peak Time');
    if (!chill || !byVibe || !peakTime) {
        throw new Error(`fixture nodes missing: ${JSON.stringify({ byVibe, chill, peakTime })}`);
    }
    log('backend tree confirms: By Vibe', byVibe.node_id, '> [ Chill', chill.node_id, ', Peak Time', peakTime.node_id, ']');

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jamendo100-treedel-'));
    const electronApp = await electron.launch({
        args: [MAIN_ENTRY, `--user-data-dir=${userDataDir}`],
        env: { ...process.env, DISABLE_AUTO_UPDATES: '1', NODE_ENV: 'development' },
    });
    const page = await electronApp.firstWindow();
    await electronApp.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.setResizable(true);
        w.setMinimumSize(800, 600);
        w.setBounds({ height: 900, width: 1500, x: 0, y: 0 });
    });
    await page.waitForLoadState('networkidle');
    await forceFreshLogin(page);
    await page.waitForLoadState('networkidle');
    if (await isLoggedOut(page)) {
        try {
            await performLogin(page, credentials);
        } catch (e) {
            await page.waitForTimeout(3000);
            if (await isLoggedOut(page)) throw e;
        }
    }
    await page.waitForTimeout(1500);

    try {
        // Confirm the headline finding directly: no folder-tree affordance anywhere.
        const treeNodesInDom = await page.locator('[role="tree"], [data-node-id]').count();
        check('Sidebar/DOM has NO folder-tree UI element (expected 0 — confirms flat rendering)',
            treeNodesInDom === 0, `found ${treeNodesInDom}`);

        // --- 1. Delete "Chill" from the flat /playlists page, then Undo ---
        await page
            .locator('#left-sidebar a[href$="#/playlists"], #left-sidebar a[href$="/playlists"]')
            .first().click()
            .catch(async () => page.getByText('Playlists', { exact: true }).first().click());
        await page.waitForTimeout(1500);
        await shot(page, '0-playlists-page-flat');

        let row = await rowOf(page, 'Chill');
        check('Playlists page: Chill row found', Boolean(row));
        if (row) {
            await row.click({ button: 'right', position: { x: 8, y: 8 } });
            const deleteItem = page.getByRole('menuitem', { name: /delete playlist/i });
            await deleteItem.waitFor({ timeout: 5000 });
            await deleteItem.click();
            let { dialog, text } = await confirmDialog(page);
            check('Delete Chill: confirm dialog names it', text.includes('Chill'), text);
            await dialog.getByRole('button', { name: 'Confirm' }).click();
            let toast = toastWith(page, 'Chill');
            await toast.waitFor({ timeout: 10_000 });
            check('Delete Chill: toast has Undo', await toast.getByRole('button', { name: 'Undo' }).isVisible());
            await shot(page, '1-chill-deleted');
            let tree = await waitForTree((t) => t.hidden_playlist_ids.includes(chill.navidrome_playlist_id));
            check('Delete Chill: pymix hides it', tree.hidden_playlist_ids.includes(chill.navidrome_playlist_id));
            await toast.getByRole('button', { name: 'Undo' }).click();
            await toastWith(page, 'Restored').first().waitFor({ timeout: 10_000 });
            tree = await waitForTree((t) => !t.hidden_playlist_ids.includes(chill.navidrome_playlist_id));
            check('Undo Chill: unhidden, same navidrome id',
                tree.nodes.find((n) => n.node_id === chill.node_id)?.navidrome_playlist_id === chill.navidrome_playlist_id);
            await page.waitForTimeout(1000);
            row = await rowOf(page, 'Chill');
            check('Undo Chill: back on the Playlists page', Boolean(row));
            await shot(page, '2-chill-restored');
        }

        // --- 2. Delete "By Vibe" folder via the pymix API directly (no sidebar UI
        //         exposes "Delete folder" since there is no folder affordance at all),
        //         then confirm the flat page still reflects hide/restore correctly. ---
        const delResp = await pymix('POST', '/playlists/nodes/delete', { node_ids: [byVibe.node_id] });
        check('API delete By Vibe folder: accepted', Boolean(delResp.trash_batch_id), JSON.stringify(delResp));
        let tree = await waitForTree((t) => !t.nodes.some((n) => n.node_id === byVibe.node_id));
        check('API delete By Vibe: both children hidden',
            [chill, peakTime].every((p) => tree.hidden_playlist_ids.includes(p.navidrome_playlist_id)));
        await page.reload();
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(2000);
        await page
            .locator('#left-sidebar a[href$="#/playlists"], #left-sidebar a[href$="/playlists"]')
            .first().click()
            .catch(async () => page.getByText('Playlists', { exact: true }).first().click());
        await page.waitForTimeout(1500);
        const chillRowAfterDelete = await rowOf(page, 'Chill');
        const peakRowAfterDelete = await rowOf(page, 'Peak Time');
        check('Flat page reflects the hide: Chill and Peak Time both gone from /playlists',
            !chillRowAfterDelete && !peakRowAfterDelete);
        await shot(page, '3-byvibe-deleted-flat');
        if (delResp.trash_batch_id) {
            await pymix('POST', `/trash/${delResp.trash_batch_id}/restore`, {}).catch(async (e) => {
                log('restore via POST /trash/{id}/restore failed, trying alt route:', e.message);
                await pymix('POST', '/trash/restore', { batch_id: delResp.trash_batch_id }).catch((e2) => {
                    log('restore fallback also failed:', e2.message);
                });
            });
        }
        tree = await waitForTree((t) => t.nodes.some((n) => n.node_id === byVibe.node_id));
        check('API restore By Vibe: folder + both children back',
            tree.nodes.some((n) => n.node_id === byVibe.node_id) &&
            !tree.hidden_playlist_ids.includes(chill.navidrome_playlist_id) &&
            !tree.hidden_playlist_ids.includes(peakTime.navidrome_playlist_id),
            JSON.stringify(tree.hidden_playlist_ids));

        // --- 3. Delete one individual jamendo track via search, then Undo ---
        const searchBox = page.locator('input[placeholder*="Search" i]').first();
        await searchBox.click();
        await searchBox.fill('Aurora');
        await page.waitForTimeout(1500);
        const trackRow = page.locator('main [data-row-index="0"]').first();
        const rowVisible = await trackRow.isVisible().catch(() => false);
        check('Search: at least one row found for the query', rowVisible);
        if (rowVisible) {
            await trackRow.click({ button: 'right' });
            const deleteItem = page.getByRole('menuitem', { name: /delete track/i });
            const hasDeleteItem = await deleteItem.isVisible().catch(() => false);
            check('Search row: context menu has Delete track', hasDeleteItem);
            if (hasDeleteItem) {
                await deleteItem.click();
                const { dialog, text } = await confirmDialog(page);
                check('Delete track: confirm mentions trash', /trash/i.test(text), text);
                await dialog.getByRole('button', { name: 'Confirm' }).click();
                const trackToast = toastWith(page, /moved to trash|deleted/i);
                await trackToast.waitFor({ timeout: 10_000 }).catch(() => {});
                check('Delete track: toast has Undo',
                    await trackToast.getByRole('button', { name: 'Undo' }).isVisible().catch(() => false));
                await shot(page, '4-track-deleted');
                if (await trackToast.count()) {
                    await trackToast.getByRole('button', { name: 'Undo' }).click();
                    await toastWith(page, /restored/i).first().waitFor({ timeout: 10_000 }).catch(() => {});
                    await shot(page, '5-track-restored');
                }
            }
        }
    } finally {
        await electronApp.close().catch(() => {});
    }

    log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
    process.exit(checks.every(Boolean) ? 0 : 1);
}

main().catch((err) => {
    console.error(err);
    process.exit(2);
});
