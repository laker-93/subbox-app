import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Lists the x64 installer first in latest.yml, the Windows update feed.
 *
 * electron-updater 6.6.2 on Windows downloads the first .exe in the feed, whatever the PC's
 * processor. electron-builder lists them in the order their builds finished, so some releases
 * (1.10.85, 1.10.89, 1.10.91) offered every x64 PC the arm64 installer. x64 first is right for
 * nearly everyone, and Windows 11 on ARM runs x64 apps.
 *
 * Reads the few lines electron-builder writes rather than using a YAML parser, so the release
 * job needs no install. Throws on anything else: a feed it can't read must not be published.
 *
 * Usage: node scripts/order-win-feed.mjs latest.yml
 */
export function orderWinFeed(feed) {
    const [, head, files, tail] =
        /^(version: .+\nfiles:\n)((?: {2}.+\n)+)(path: .+\nsha512: .+\n[^]*)$/.exec(
            feed.replaceAll('\r\n', '\n'),
        ) ?? [];
    if (!files) throw new Error('latest.yml is not laid out as expected');

    const entries = files.split(/^(?= {2}- )/m);
    const x64 = entries.filter((entry) => /^ {2}- url: \S*x64\.exe$/m.test(entry));
    if (x64.length !== 1) throw new Error(`latest.yml lists ${x64.length} x64 installers, not 1`);
    const [url] = /(?<=url: )\S+/.exec(x64[0]);
    const [sha512] = /(?<=sha512: )\S+/.exec(x64[0]) ?? [];
    if (!sha512) throw new Error('the x64 installer has no sha512');

    return (
        head +
        [x64[0], ...entries.filter((entry) => entry !== x64[0])].join('') +
        // The older fields for a single file, kept in step with the first one.
        tail.replace(/^path: .+\nsha512: .+\n/, () => `path: ${url}\nsha512: ${sha512}\n`)
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const file = process.argv[2];
    writeFileSync(file, orderWinFeed(readFileSync(file, 'utf8')));
}
