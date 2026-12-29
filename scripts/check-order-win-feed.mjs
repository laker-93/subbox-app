import assert from 'node:assert/strict';

import { orderWinFeed } from './order-win-feed.mjs';

// The Windows update feed offers the x64 installer first. Usage: pnpm run check:order-win-feed

const entry = (name) => `  - url: ${name}.exe\n    sha512: ${name}==\n    size: 1\n`;
const feed = (...names) =>
    `version: 1.10.91\nfiles:\n${names.map(entry).join('')}` +
    `path: ${names[0]}.exe\nsha512: ${names[0]}==\nreleaseDate: '2026-12-28T10:02:01.931Z'\n`;
const [arm64, universal, x64] = ['Subbox-win-arm64', 'Subbox-win', 'Subbox-win-x64'];

const ordered = feed(x64, arm64, universal);
assert.equal(orderWinFeed(feed(arm64, x64, universal)), ordered);
assert.equal(orderWinFeed(ordered), ordered, 'already in order: unchanged');
assert.equal(orderWinFeed(ordered.replaceAll('\n', '\r\n')), ordered);
assert.throws(() => orderWinFeed(feed(arm64, universal)), /0 x64 installers/);
assert.throws(() => orderWinFeed(''), /not laid out/);

console.log('order win feed: all checks passed');
