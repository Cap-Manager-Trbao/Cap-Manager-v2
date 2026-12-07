import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkUsernameLockout,
  clearUsernameLockout,
  LOGIN_LOCKOUT_DURATION_MS,
  LOGIN_MAX_FAILED_ATTEMPTS,
  recordUsernameLoginFailure,
  resetAllLockoutsForTests,
} from './loginLockout.ts';

test('loginLockout locks username after max failed attempts and clears on success or expiry', () => {
  resetAllLockoutsForTests();
  const baseMs = 1_700_000_000_000;

  for (let i = 1; i < LOGIN_MAX_FAILED_ATTEMPTS; i++) {
    const res = recordUsernameLoginFailure('Leader2', baseMs + i * 1000);
    assert.equal(res.locked, false);
    assert.equal(res.attemptsLeft, LOGIN_MAX_FAILED_ATTEMPTS - i);
  }

  const lockedRes = recordUsernameLoginFailure(' leader2 ', baseMs + 10_000);
  assert.equal(lockedRes.locked, true);
  assert.equal(lockedRes.attemptsLeft, 0);
  assert.ok(lockedRes.retryAfterSec > 0);

  const checkMid = checkUsernameLockout('leader2', baseMs + 60_000);
  assert.equal(checkMid.locked, true);
  assert.ok(checkMid.retryAfterSec >= 200);

  const checkAfterExpiry = checkUsernameLockout('leader2', baseMs + 10_000 + LOGIN_LOCKOUT_DURATION_MS + 1);
  assert.equal(checkAfterExpiry.locked, false);

  recordUsernameLoginFailure('leader2', baseMs + 500_000);
  clearUsernameLockout('leader2');
  assert.deepEqual(checkUsernameLockout('leader2', baseMs + 500_100), {
    locked: false,
    retryAfterSec: 0,
  });
});
