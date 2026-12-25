import assert from 'node:assert/strict';

import { loginFailure } from '../src/renderer/features/pymix/utils/login-failure';

// What the login form tells someone who was refused. A wrong password and too many tries (when
// even the right password is refused for a minute) both used to read "Failed to login". The
// statuses are pymix's (routers/user.py).
//
// Usage: pnpm run check:login-failure

assert.equal(loginFailure(401), 'wrong');
assert.equal(loginFailure(429), 'tooMany');
assert.equal(loginFailure(500), 'failed');

console.log('check-login-failure: ok');
