import assert from 'node:assert/strict';

import {
    createFailure,
    isUsableUsername,
} from '../src/renderer/features/pymix/utils/create-account';

// What Create Account tells someone whose signup was refused. Every refusal used to read
// "Failed to create user", whether the invite was mistyped, the name was taken or there was
// no room. The statuses are pymix's (routers/user.py), and the username rule is a copy of its
// `_USERNAME`: change both sides together.
//
// Usage: pnpm run check:create-account

assert.equal(createFailure(403), 'token');
assert.equal(createFailure(409), 'usernameTaken');
assert.equal(createFailure(422), 'badUsername');
assert.equal(createFailure(503), 'noRoom');
// An older pymix answers every refusal with a 500; no answer at all has no status.
assert.equal(createFailure(500), 'failed');
assert.equal(createFailure(undefined as unknown as number), 'failed');

for (const name of ['dave', 'DJ_Dave-99', '9lives', 'x'.repeat(54)]) {
    assert.ok(isUsableUsername(name), name);
}
// Each of these breaks the hostname or the folder the name becomes.
for (const name of ['', 'DJ Dave', 'dave@example.com', 'dj.dave', 'a/b', '-dave', 'djé']) {
    assert.ok(!isUsableUsername(name), name);
}
assert.ok(!isUsableUsername('x'.repeat(55)));

console.log('check-create-account: ok');
