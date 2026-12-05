import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeKeyFingerprint,
  decryptBotTokenFromStorage,
  encryptBotTokenForStorage,
  resolveTelegramEncryptionConfig,
} from './botCrypto.ts';

const SAMPLE_TOKEN = '123456789:AAH1234567890abcdefghijklmnop_qrs';

describe('botCrypto', () => {
  it('prefers TELEGRAM_ENCRYPTION_KEY over SESSION_SECRET and reports consistent fingerprint', () => {
    const cfgDedicated = resolveTelegramEncryptionConfig({
      TELEGRAM_ENCRYPTION_KEY: 'my-shared-bot-key-2026',
      SESSION_SECRET: 'session-secret-123456',
    });
    assert.equal(cfgDedicated.source, 'dedicated');
    assert.equal(cfgDedicated.fingerprint, computeKeyFingerprint('my-shared-bot-key-2026'));
    assert.equal(cfgDedicated.fingerprint.length, 8);
    assert.equal(cfgDedicated.fallbackKeys.length, 1);

    const cfgSession = resolveTelegramEncryptionConfig({
      SESSION_SECRET: 'session-secret-123456',
    });
    assert.equal(cfgSession.source, 'session_fallback');
    assert.equal(cfgSession.fingerprint, computeKeyFingerprint('session-secret-123456'));

    const cfgNone = resolveTelegramEncryptionConfig({ SESSION_SECRET: 'short' });
    assert.equal(cfgNone.source, 'none');
    assert.equal(cfgNone.primaryKey, null);
    assert.equal(cfgNone.fingerprint, '');
  });

  it('encrypts and decrypts cleanly with primary key and supports rotation via TELEGRAM_ENCRYPTION_KEY_PREVIOUS', () => {
    const oldEnv = { TELEGRAM_ENCRYPTION_KEY: 'old-shared-key-v1' };
    const stored = encryptBotTokenForStorage(SAMPLE_TOKEN, oldEnv);
    assert.equal(stored.encrypted, true);
    assert.match(stored.value, /^enc:v1:/);

    const sameKeyResult = decryptBotTokenFromStorage(stored.value, oldEnv);
    assert.deepEqual(sameKeyResult, {
      token: SAMPLE_TOKEN,
      decryptError: false,
      usedFallbackKey: false,
    });

    const rotatedEnv = {
      TELEGRAM_ENCRYPTION_KEY: 'new-shared-key-v2',
      TELEGRAM_ENCRYPTION_KEY_PREVIOUS: 'older-key-0, old-shared-key-v1',
    };
    const rotatedResult = decryptBotTokenFromStorage(stored.value, rotatedEnv);
    assert.deepEqual(rotatedResult, {
      token: SAMPLE_TOKEN,
      decryptError: false,
      usedFallbackKey: true,
    });
  });

  it('supports seamless migration from SESSION_SECRET to dedicated TELEGRAM_ENCRYPTION_KEY', () => {
    const beforeEnv = { SESSION_SECRET: 'render-auto-session-secret-1234' };
    const stored = encryptBotTokenForStorage(SAMPLE_TOKEN, beforeEnv);

    const afterEnv = {
      TELEGRAM_ENCRYPTION_KEY: 'dedicated-key-across-envs',
      SESSION_SECRET: 'render-auto-session-secret-1234',
    };
    const migrated = decryptBotTokenFromStorage(stored.value, afterEnv);
    assert.deepEqual(migrated, {
      token: SAMPLE_TOKEN,
      decryptError: false,
      usedFallbackKey: true,
    });
  });

  it('surfaces decryptError when no matching key exists', () => {
    const stored = encryptBotTokenForStorage(SAMPLE_TOKEN, {
      TELEGRAM_ENCRYPTION_KEY: 'secret-env-A-12345',
    });
    const wrongKeyResult = decryptBotTokenFromStorage(stored.value, {
      TELEGRAM_ENCRYPTION_KEY: 'secret-env-B-99999',
    });
    assert.deepEqual(wrongKeyResult, {
      token: '',
      decryptError: true,
      usedFallbackKey: false,
    });
  });
});
