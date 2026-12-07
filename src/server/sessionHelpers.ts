import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SESSION_COOKIE_NAME = 'cap_leader_session';
export const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const SESSION_TTL_TRANSIENT_MS = 12 * 60 * 60 * 1000; // 12 hours max for non-remembered sessions
export const SESSION_TTL_MS = SESSION_TTL_REMEMBER_MS;
export const SESSION_RENEW_THRESHOLD_MS = 29 * 24 * 60 * 60 * 1000; // Renew remembered sessions after > 24h elapsed

export type SessionSecretSource =
  | 'env_session_secret'
  | 'derived_encryption_key'
  | 'derived_cron_secret'
  | 'derived_bot_token'
  | 'tmp_keyfile'
  | 'ephemeral';

export interface SessionSecretResolution {
  secret: string;
  source: SessionSecretSource;
  persistent: boolean;
}

export interface SessionPayload {
  groupId: string;
  username: string;
  displayName: string;
  ver: string;
  rm: boolean;
  exp: number;
}

function deriveScopedSessionKey(rawServerSecret: string): string {
  return crypto
    .createHmac('sha256', rawServerSecret)
    .update('cap-leader-session-signing-v1', 'utf8')
    .digest('hex');
}

export function computeCredentialVersion(
  groupId: string,
  salt: unknown,
  passwordHash: unknown,
  secret: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`cred-ver:${String(groupId || '')}:${String(salt || '')}:${String(passwordHash || '')}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
}

export function verifyCredentialVersion(tokenVer: unknown, expectedVer: string): boolean {
  const actual = typeof tokenVer === 'string' ? tokenVer.trim() : '';
  const expected = String(expectedVer || '').trim();
  if (!actual || !expected) return false;
  const aBuf = Buffer.from(actual, 'utf8');
  const bBuf = Buffer.from(expected, 'utf8');
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Resolves the HMAC signing secret for Leader session tokens.
 * Priority:
 * 1. Explicit `SESSION_SECRET` env var (>= 16 chars) -> persistent across restarts.
 * 2. Domain-separated HMAC derived from `TELEGRAM_ENCRYPTION_KEY` (>= 16 chars).
 * 3. Domain-separated HMAC derived from `CRON_SECRET` (>= 16 chars).
 * 4. Domain-separated HMAC derived from `TELEGRAM_BOT_TOKEN` (>= 25 chars).
 * 5. Tmp keyfile fallback -> survives process restarts on same host, lost on container wipe.
 * 6. Ephemeral random bytes -> last-resort fallback.
 */
export function resolveSessionSecretInfo(
  env: Record<string, string | undefined> = process.env,
  tmpDir: string = os.tmpdir()
): SessionSecretResolution {
  const fromEnv = String(env.SESSION_SECRET || '').trim();
  if (fromEnv.length >= 16) {
    return {
      secret: fromEnv,
      source: 'env_session_secret',
      persistent: true,
    };
  }

  const fromEncKey = String(env.TELEGRAM_ENCRYPTION_KEY || '').trim();
  if (fromEncKey.length >= 16) {
    return {
      secret: deriveScopedSessionKey(fromEncKey),
      source: 'derived_encryption_key',
      persistent: true,
    };
  }

  const fromCronSecret = String(env.CRON_SECRET || '').trim();
  if (fromCronSecret.length >= 16) {
    return {
      secret: deriveScopedSessionKey(fromCronSecret),
      source: 'derived_cron_secret',
      persistent: true,
    };
  }

  const fromBotToken = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (fromBotToken.length >= 25) {
    return {
      secret: deriveScopedSessionKey(fromBotToken),
      source: 'derived_bot_token',
      persistent: true,
    };
  }

  const keyFile = path.join(tmpDir, 'cap-manager-session-v1.key');
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) {
        return {
          secret: existing,
          source: 'tmp_keyfile',
          persistent: false,
        };
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
    return {
      secret: generated,
      source: 'tmp_keyfile',
      persistent: false,
    };
  } catch {
    return {
      secret: crypto.randomBytes(32).toString('hex'),
      source: 'ephemeral',
      persistent: false,
    };
  }
}

export function signSessionTokenWithSecret(
  payload: Omit<SessionPayload, 'exp'>,
  secret: string,
  nowMs: number = Date.now(),
  ttlMs?: number
): { token: string; exp: number } {
  const rememberMe = Boolean(payload.rm);
  const effectiveTtl =
    typeof ttlMs === 'number' && Number.isFinite(ttlMs)
      ? ttlMs
      : rememberMe
        ? SESSION_TTL_REMEMBER_MS
        : SESSION_TTL_TRANSIENT_MS;
  const exp = nowMs + effectiveTtl;
  const fullPayload: SessionPayload = {
    groupId: String(payload.groupId || ''),
    username: String(payload.username || ''),
    displayName: String(payload.displayName || ''),
    ver: String(payload.ver || ''),
    rm: rememberMe,
    exp,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return {
    token: `${encoded}.${sig}`,
    exp,
  };
}

export function verifySessionTokenWithSecret(
  token: string | undefined | null,
  secret: string,
  nowMs: number = Date.now()
): SessionPayload | null {
  if (!token || typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !parsed ||
      typeof parsed.groupId !== 'string' ||
      typeof parsed.username !== 'string' ||
      typeof parsed.ver !== 'string' ||
      !parsed.ver ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < nowMs
    ) {
      return null;
    }
    return {
      ...parsed,
      rm: Boolean(parsed.rm),
    };
  } catch {
    return null;
  }
}

export function shouldRenewSessionToken(
  session: SessionPayload | null | undefined,
  nowMs: number = Date.now(),
  renewThresholdMs: number = SESSION_RENEW_THRESHOLD_MS
): boolean {
  if (!session || !session.rm || typeof session.exp !== 'number') return false;
  const remaining = session.exp - nowMs;
  return remaining > 0 && remaining < renewThresholdMs;
}

export function buildSessionCookieHeader({
  name = SESSION_COOKIE_NAME,
  token = '',
  maxAgeSec = Math.floor(SESSION_TTL_REMEMBER_MS / 1000),
  isHttps,
  persistent = true,
  clear = false,
}: {
  name?: string;
  token?: string;
  maxAgeSec?: number;
  isHttps: boolean;
  persistent?: boolean;
  clear?: boolean;
}): string {
  const attrs = [
    `${name}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
  ];
  if (clear) {
    attrs.push('Max-Age=0');
  } else if (persistent) {
    attrs.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`);
  }
  attrs.push(isHttps ? 'SameSite=None' : 'SameSite=Lax');
  if (isHttps) {
    attrs.push('Secure', 'Partitioned');
  }
  return attrs.join('; ');
}
