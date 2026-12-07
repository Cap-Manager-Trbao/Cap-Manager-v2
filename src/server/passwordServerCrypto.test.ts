import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword } from '../utils/passwordCrypto.js';
import { hashPasswordScrypt, verifyPasswordServer } from './passwordServerCrypto.ts';

test('hashPasswordScrypt generates 64-hex hash and <=64-char salt compatible with Firestore rules', async () => {
  const { salt, passwordHash } = await hashPasswordScrypt('MyStrongPass#2026');
  assert.ok(salt.startsWith('scrypt:16384:'));
  assert.ok(salt.length >= 8 && salt.length <= 64);
  assert.match(passwordHash, /^[a-f0-9]{64}$/);

  const ok = await verifyPasswordServer('MyStrongPass#2026', salt, passwordHash);
  assert.deepEqual(ok, { matched: true, needsUpgrade: false });

  const bad = await verifyPasswordServer('WrongPassword', salt, passwordHash);
  assert.deepEqual(bad, { matched: false, needsUpgrade: false });
});

test('verifyPasswordServer verifies PBKDF2 and legacy SHA-256 hashes and flags needsUpgrade=true', async () => {
  const pbk = await hashPassword('Secret123');
  assert.ok(pbk.salt.startsWith('pbkdf2:'));
  assert.match(pbk.passwordHash, /^[a-f0-9]{64}$/);
  const pbkRes = await verifyPasswordServer('Secret123', pbk.salt, pbk.passwordHash);
  assert.deepEqual(pbkRes, { matched: true, needsUpgrade: true });

  // Precomputed legacy SHA-256 of "deadbeef1234:legacyPass"
  const { sha256Hex } = await import('../utils/passwordCrypto.js');
  const legacyHash = await sha256Hex('deadbeef1234:legacyPass');
  const legacyRes = await verifyPasswordServer('legacyPass', 'deadbeef1234', legacyHash);
  assert.deepEqual(legacyRes, { matched: true, needsUpgrade: true });
});
