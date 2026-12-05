import crypto from 'node:crypto';

export type EncryptionKeySource = 'dedicated' | 'session_fallback' | 'none';

export interface TelegramEncryptionConfig {
  primaryKey: Buffer | null;
  fallbackKeys: Buffer[];
  source: EncryptionKeySource;
  fingerprint: string;
  hasPreviousKeys: boolean;
}

function deriveAesKey(rawSecret: string): Buffer {
  return crypto.createHash('sha256').update(`cap-tg-v1:${rawSecret}`, 'utf8').digest();
}

export function computeKeyFingerprint(rawSecret: string): string {
  const clean = String(rawSecret || '').trim();
  if (!clean) return '';
  return crypto
    .createHash('sha256')
    .update(`cap-tg-fp:${clean}`, 'utf8')
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
}

function parsePreviousKeysList(rawPrevious: unknown): string[] {
  const text = String(rawPrevious || '').trim();
  if (!text) return [];
  return Array.from(
    new Set(
      text
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 8)
    )
  );
}

/**
 * Resolve primary & fallback AES-256-GCM keys for Telegram Bot Token storage.
 * - Primary prefers explicit `TELEGRAM_ENCRYPTION_KEY` (`source: 'dedicated'`).
 * - Falls back to `SESSION_SECRET` (when >= 16 chars) (`source: 'session_fallback'`).
 * - Supports seamless decryption rotation via `TELEGRAM_ENCRYPTION_KEY_PREVIOUS`
 *   and cross-fallback with `SESSION_SECRET` when transitioning to a dedicated key.
 */
export function resolveTelegramEncryptionConfig(
  env: Record<string, string | undefined> = process.env
): TelegramEncryptionConfig {
  const dedicatedRaw = String(env.TELEGRAM_ENCRYPTION_KEY || '').trim();
  const sessionRaw = String(env.SESSION_SECRET || '').trim();
  const validSessionRaw = sessionRaw.length >= 16 ? sessionRaw : '';

  const primaryRaw = dedicatedRaw || validSessionRaw;
  const source: EncryptionKeySource = dedicatedRaw
    ? 'dedicated'
    : validSessionRaw
      ? 'session_fallback'
      : 'none';

  const prevList = parsePreviousKeysList(env.TELEGRAM_ENCRYPTION_KEY_PREVIOUS);
  const fallbackRawCandidates = [...prevList];
  if (dedicatedRaw && validSessionRaw && validSessionRaw !== dedicatedRaw) {
    fallbackRawCandidates.push(validSessionRaw);
  }

  const dedupedFallbacks: Buffer[] = [];
  const seenSecrets = new Set<string>(primaryRaw ? [primaryRaw] : []);
  for (const cand of fallbackRawCandidates) {
    if (!cand || seenSecrets.has(cand)) continue;
    seenSecrets.add(cand);
    dedupedFallbacks.push(deriveAesKey(cand));
  }

  return {
    primaryKey: primaryRaw ? deriveAesKey(primaryRaw) : null,
    fallbackKeys: dedupedFallbacks,
    source,
    fingerprint: primaryRaw ? computeKeyFingerprint(primaryRaw) : '',
    hasPreviousKeys: prevList.length > 0,
  };
}

export function encryptBotTokenForStorage(
  plainToken: string,
  env: Record<string, string | undefined> = process.env
): { value: string; encrypted: boolean } {
  const clean = String(plainToken || '').trim();
  const cfg = resolveTelegramEncryptionConfig(env);
  if (!cfg.primaryKey) {
    return { value: clean, encrypted: false };
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cfg.primaryKey, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    value: `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`,
    encrypted: true,
  };
}

function tryDecryptWithKey(iv: Buffer, tag: Buffer, ciphertext: Buffer, key: Buffer): string | null {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function decryptBotTokenFromStorage(
  storedValue: string,
  env: Record<string, string | undefined> = process.env
): { token: string; decryptError: boolean; usedFallbackKey: boolean } {
  const raw = String(storedValue || '').trim();
  if (!raw) return { token: '', decryptError: false, usedFallbackKey: false };
  if (!raw.startsWith('enc:v1:')) {
    return { token: raw, decryptError: false, usedFallbackKey: false };
  }

  const parts = raw.split(':');
  if (parts.length !== 5) {
    return { token: '', decryptError: true, usedFallbackKey: false };
  }

  let iv: Buffer;
  let tag: Buffer;
  let ciphertext: Buffer;
  try {
    iv = Buffer.from(parts[2], 'hex');
    tag = Buffer.from(parts[3], 'hex');
    ciphertext = Buffer.from(parts[4], 'hex');
  } catch {
    return { token: '', decryptError: true, usedFallbackKey: false };
  }

  const cfg = resolveTelegramEncryptionConfig(env);
  if (cfg.primaryKey) {
    const decrypted = tryDecryptWithKey(iv, tag, ciphertext, cfg.primaryKey);
    if (decrypted !== null) {
      return { token: decrypted, decryptError: false, usedFallbackKey: false };
    }
  }

  for (const fallbackKey of cfg.fallbackKeys) {
    const decrypted = tryDecryptWithKey(iv, tag, ciphertext, fallbackKey);
    if (decrypted !== null) {
      return { token: decrypted, decryptError: false, usedFallbackKey: true };
    }
  }

  return { token: '', decryptError: true, usedFallbackKey: false };
}
