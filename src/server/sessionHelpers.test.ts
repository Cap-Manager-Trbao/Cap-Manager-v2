import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildSessionCookieHeader,
  computeCredentialVersion,
  resolveSessionSecretInfo,
  SESSION_TTL_REMEMBER_MS,
  SESSION_TTL_TRANSIENT_MS,
  shouldRenewSessionToken,
  signSessionTokenWithSecret,
  verifyCredentialVersion,
  verifySessionTokenWithSecret,
} from './sessionHelpers.ts';

test('resolveSessionSecretInfo prefers SESSION_SECRET over TELEGRAM_ENCRYPTION_KEY, CRON_SECRET, TELEGRAM_BOT_TOKEN and tmp keyfile', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-sess-test-'));
  try {
    const res1 = resolveSessionSecretInfo(
      {
        SESSION_SECRET: 'super-secret-session-value-1234',
        TELEGRAM_ENCRYPTION_KEY: 'encryption-key-value-5678',
      },
      tmpDir
    );
    assert.equal(res1.source, 'env_session_secret');
    assert.equal(res1.persistent, true);
    assert.equal(res1.secret, 'super-secret-session-value-1234');

    const res2 = resolveSessionSecretInfo(
      {
        SESSION_SECRET: 'short',
        TELEGRAM_ENCRYPTION_KEY: 'encryption-key-value-5678',
      },
      tmpDir
    );
    assert.equal(res2.source, 'derived_encryption_key');
    assert.equal(res2.persistent, true);
    assert.notEqual(res2.secret, 'encryption-key-value-5678');

    const resCron = resolveSessionSecretInfo(
      { CRON_SECRET: 'cron-secret-value-123456' },
      tmpDir
    );
    assert.equal(resCron.source, 'derived_cron_secret');
    assert.equal(resCron.persistent, true);

    const resBot = resolveSessionSecretInfo(
      { TELEGRAM_BOT_TOKEN: '123456789:AAHabcdefghijklmnop123456' },
      tmpDir
    );
    assert.equal(resBot.source, 'derived_bot_token');
    assert.equal(resBot.persistent, true);

    const res3 = resolveSessionSecretInfo({}, tmpDir);
    assert.equal(res3.source, 'tmp_keyfile');
    assert.equal(res3.persistent, false);
    assert.ok(res3.secret.length >= 32);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('signSessionTokenWithSecret and verifySessionTokenWithSecret enforce rememberMe TTL, credential version, and expiry', () => {
  const secret = 'test-signing-secret-abcdef123456';
  const baseNow = 1_700_000_000_000;
  const ver = computeCredentialVersion('group-1', 'salt-1', 'hash-1', secret);

  // Remembered 30-day token
  const signedRemember = signSessionTokenWithSecret(
    { groupId: 'group-1', username: 'leader1', displayName: 'Leader Nhóm 1', ver, rm: true },
    secret,
    baseNow
  );
  assert.equal(signedRemember.exp, baseNow + SESSION_TTL_REMEMBER_MS);

  const verifiedRemember = verifySessionTokenWithSecret(signedRemember.token, secret, baseNow + 1000);
  assert.equal(verifiedRemember?.groupId, 'group-1');
  assert.equal(verifiedRemember?.rm, true);
  assert.equal(verifyCredentialVersion(verifiedRemember?.ver, ver), true);

  // Changing password changes salt/hash -> old token version immediately rejected
  const newVer = computeCredentialVersion('group-1', 'salt-2', 'hash-2', secret);
  assert.equal(verifyCredentialVersion(verifiedRemember?.ver, newVer), false);

  // Non-remembered transient token uses 12h cap and never auto-renews
  const signedTransient = signSessionTokenWithSecret(
    { groupId: 'group-1', username: 'leader1', displayName: 'Leader', ver, rm: false },
    secret,
    baseNow
  );
  assert.equal(signedTransient.exp, baseNow + SESSION_TTL_TRANSIENT_MS);
  const verifiedTransient = verifySessionTokenWithSecret(signedTransient.token, secret, baseNow + 1000);
  assert.equal(verifiedTransient?.rm, false);
  assert.equal(shouldRenewSessionToken(verifiedTransient, baseNow + 6 * 60 * 60 * 1000), false);

  // Tampered or expired tokens rejected
  assert.equal(verifySessionTokenWithSecret(`${signedRemember.token}x`, secret, baseNow + 1000), null);
  assert.equal(verifySessionTokenWithSecret(signedRemember.token, 'wrong-secret', baseNow + 1000), null);
  assert.equal(
    verifySessionTokenWithSecret(signedRemember.token, secret, baseNow + SESSION_TTL_REMEMBER_MS + 1),
    null
  );
});

test('shouldRenewSessionToken triggers sliding renewal only for remembered sessions after 24h elapsed', () => {
  const secret = 'test-signing-secret-abcdef123456';
  const baseNow = 1_700_000_000_000;
  const ver = computeCredentialVersion('group-1', 's', 'h', secret);
  const signed = signSessionTokenWithSecret(
    { groupId: 'group-1', username: 'leader1', displayName: 'Leader', ver, rm: true },
    secret,
    baseNow
  );
  const payload = verifySessionTokenWithSecret(signed.token, secret, baseNow);
  assert.ok(payload);

  assert.equal(shouldRenewSessionToken(payload, baseNow + 60_000), false);
  assert.equal(shouldRenewSessionToken(payload, baseNow + 25 * 60 * 60 * 1000), true);
  assert.equal(shouldRenewSessionToken(payload, baseNow + SESSION_TTL_REMEMBER_MS + 5000), false);
});

test('buildSessionCookieHeader sets Max-Age only for persistent remembered cookies and omits it for browser-session cookies', () => {
  const persistentCookie = buildSessionCookieHeader({
    token: 'abc.def',
    isHttps: true,
    persistent: true,
  });
  assert.match(persistentCookie, /Max-Age=2592000/);
  assert.match(persistentCookie, /SameSite=None/);
  assert.match(persistentCookie, /Secure/);
  assert.match(persistentCookie, /Partitioned/);

  const sessionOnlyCookie = buildSessionCookieHeader({
    token: 'abc.def',
    isHttps: true,
    persistent: false,
  });
  assert.doesNotMatch(sessionOnlyCookie, /Max-Age=/);
  assert.match(sessionOnlyCookie, /HttpOnly/);
  assert.match(sessionOnlyCookie, /SameSite=None/);

  const clearedCookie = buildSessionCookieHeader({
    isHttps: true,
    clear: true,
  });
  assert.match(clearedCookie, /Max-Age=0/);
});
