import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEditMemberSchedule,
  chooseAuthStorageTarget,
  normalizeStoredAuthSession,
  reconcileAuthWithServer,
} from './authSession.js';

test('canEditMemberSchedule restricts schedule edits strictly to Leader sessions', () => {
  assert.equal(canEditMemberSchedule(false), false);
  assert.equal(canEditMemberSchedule(null), false);
  assert.equal(canEditMemberSchedule(undefined), false);
  assert.equal(canEditMemberSchedule(1), false);
  assert.equal(canEditMemberSchedule(true), true);
});

test('normalizeStoredAuthSession drops expired sessions, preserves rememberMe, and isolates storage targets', () => {
  const now = 1_700_000_000_000;
  assert.equal(normalizeStoredAuthSession(null, now), null);
  assert.equal(normalizeStoredAuthSession({ groupId: 'group-1' }, now), null);

  assert.equal(
    normalizeStoredAuthSession(
      { groupId: 'group-1', username: 'leader1', expiresAt: now - 1000 },
      now
    ),
    null
  );

  const remembered = normalizeStoredAuthSession(
    {
      groupId: 'group-1',
      username: 'leader1',
      displayName: 'Leader Nhóm 1',
      rememberMe: true,
      expiresAt: now + 60_000,
    },
    now
  );
  assert.deepEqual(remembered, {
    groupId: 'group-1',
    username: 'leader1',
    displayName: 'Leader Nhóm 1',
    rememberMe: true,
    expiresAt: now + 60_000,
  });
  assert.equal(chooseAuthStorageTarget(remembered), 'local');

  const transient = normalizeStoredAuthSession(
    {
      groupId: 'group-1',
      username: 'leader1',
      rememberMe: false,
      expiresAt: now + 60_000,
    },
    now
  );
  assert.equal(transient?.rememberMe, false);
  assert.equal(chooseAuthStorageTarget(transient), 'session');
  assert.equal(chooseAuthStorageTarget(null), 'none');
});

test('reconcileAuthWithServer preserves state on network error and syncs rememberMe and expiration on authoritative responses', () => {
  const existing = {
    groupId: 'group-1',
    username: 'leader1',
    displayName: 'Leader Nhóm 1',
    rememberMe: true,
    expiresAt: 1_700_100_000_000,
  };

  // Transient error / cold start -> do not kick user out
  const netErr = reconcileAuthWithServer({
    currentAuthSession: existing,
    serverResult: { ok: false, authenticated: false, groupId: null },
  });
  assert.equal(netErr.status, 'network_error');
  assert.deepEqual(netErr.nextAuthSession, existing);
  assert.equal(netErr.shouldNotifyExpired, false);

  // Authoritatively unauthenticated (e.g. password changed elsewhere) -> clear stale UI session
  const expired = reconcileAuthWithServer({
    currentAuthSession: existing,
    serverResult: { ok: true, authenticated: false, groupId: null },
  });
  assert.equal(expired.status, 'unauthenticated');
  assert.equal(expired.nextAuthSession, null);
  assert.equal(expired.nextServerAuthGroupId, null);
  assert.equal(expired.shouldNotifyExpired, true);

  // Valid transient cookie on server -> stays session-scoped (rememberMe: false)
  const hydrated = reconcileAuthWithServer({
    currentAuthSession: null,
    serverResult: {
      ok: true,
      authenticated: true,
      groupId: 'group-2',
      username: 'leader2',
      displayName: 'Leader Nhóm 2',
      rememberMe: false,
      expiresAt: 1_700_999_000_000,
    },
  });
  assert.equal(hydrated.status, 'authenticated');
  assert.equal(hydrated.nextServerAuthGroupId, 'group-2');
  assert.equal(hydrated.nextAuthSession?.rememberMe, false);
  assert.equal(chooseAuthStorageTarget(hydrated.nextAuthSession), 'session');
});
