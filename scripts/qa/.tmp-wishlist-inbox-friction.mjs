import { _electron as electron } from 'playwright';

import {
    forceFreshLogin,
    getCredentials,
    performLogin,
    resolveAppEntry,
    waitForRouteSettled,
} from '../ui-snapshot-shared.mjs';

// Scratch probe (not a tracked driver): fresh-eyes friction sweep of the Wishlist "+"
// create modal's half-typed-pair case. The form only requires ONE of artist/title/link
// (create-wishlist-modal.tsx validate rules), but pymix's CreateWishlistRequest.initial_status
// sends an artist-only (or title-only) submission to status="inbox" with no raw_note set
// (raw_note is a sheet-sync-only field — the plain POST /wishlist body has no such field at
// all). This probe checks what a first-time user actually sees when that happens: does the
// row/detail pane explain *why* the item landed in "Needs Info" with no title, or does it
// show confusing copy?
//
// Creates one scratch item (artist only, no title/link) and deletes it again at the end.
//
// Usage: node scripts/qa/.tmp-wishlist-inbox-friction.mjs

const MAIN_ENTRY = resolveAppEntry();
const STAMP = Date.now();
const SCRATCH_ARTIST = `QA Inbox Probe ${STAMP}`;

const log = (...a) => console.log('[inbox-probe]', ...a);

async function goto(page, route) {
    const baseUrl = page.url().split('#')[0];
    await page.goto(`${baseUrl}#${route}`);
    await waitForRouteSettled(page);
}

const dataRows = (page) => page.locator('table tbody tr');

(async () => {
    const electronApp = await electron.launch({ args: [MAIN_ENTRY] });
    electronApp.process().stdout?.on('data', (d) => process.stdout.write('[main] ' + d));
    electronApp.process().stderr?.on('data', (d) => process.stdout.write('[main:err] ' + d));

    const page = await electronApp.firstWindow();
    await page.waitForLoadState('domcontentloaded');

    await forceFreshLogin(page);
    await performLogin(page, getCredentials());
    log('logged in');

    await goto(page, '/wishlist');
    await page.waitForTimeout(2000);

    // Open create modal, fill ONLY artist (no title, no link) — valid per the form's own
    // validate rules (any one of artist/title/link suffices).
    await page
        .locator('button:has-text("Offline Wishlist")')
        .locator('xpath=following-sibling::button[1]')
        .click();
    await page.waitForTimeout(600);
    const modal = page.locator('[role="dialog"]').last();
    log('modal open:', await modal.isVisible().catch(() => false));

    await modal.getByLabel(/^Artist$/i).fill(SCRATCH_ARTIST);
    // deliberately leave Title and Link blank
    await modal.getByRole('button', { name: /^Create$/i }).click();
    await page.waitForTimeout(2500);

    const row = dataRows(page).filter({ hasText: SCRATCH_ARTIST }).first();
    const rowVisible = await row.isVisible().catch(() => false);
    log('scratch row visible:', rowVisible);
    if (rowVisible) {
        log('row text:', (await row.innerText()).replace(/\n/g, ' | '));
    }

    await page.screenshot({ path: '/tmp/wishlist-inbox-row.png' });

    if (rowVisible) {
        await row.click();
        await page.waitForTimeout(800);
        await page.screenshot({ path: '/tmp/wishlist-inbox-detail.png' });
        const detailText = await page
            .locator('table tbody tr')
            .filter({ has: page.getByRole('button', { name: /Edit details/i }) })
            .innerText()
            .catch(() => '(could not read detail pane text)');
        log('detail pane text:', detailText.replace(/\n/g, ' | '));

        // Clean up: delete the scratch item.
        await page.getByRole('button', { name: /^Delete$/i }).first().click();
        await page.waitForTimeout(500);
        await page.getByRole('button', { name: /^Delete$/i }).last().click();
        await page.waitForTimeout(2000);
        const stillThere = await dataRows(page)
            .filter({ hasText: SCRATCH_ARTIST })
            .first()
            .isVisible()
            .catch(() => false);
        log('scratch row deleted cleanly:', !stillThere);
    }

    await electronApp.close();
})().catch(async (err) => {
    console.error('[inbox-probe] crashed:', err);
    process.exit(3);
});
