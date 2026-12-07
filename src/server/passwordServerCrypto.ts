import crypto from 'node:crypto';
import { verifyPassword as verifyLegacyOrPbkdf2Password } from '../utils/passwordCrypto.js';

const SCRYPT_PREFIX = 'scrypt:';
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLEL = 1;
const SCRYPT_KEY_LEN = 32; // 64 hex chars -> matches Firestore 64-hex rule

function deriveScryptHex(password: string, rawSalt: string, cost = SCRYPT_COST): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      String(password ?? ''),
      String(rawSalt),
      SCRYPT_KEY_LEN,
      { N: cost, r: SCRYPT_BLOCK_SIZE, p: SCRYPT_PARALLEL },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey.toString('hex'));
      }
    );
  });
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const cleanA = String(aHex || '').trim().toLowerCase();
  const cleanB = String(bHex || '').trim().toLowerCase();
  if (cleanA.length !== 64 || cleanB.length !== 64) return false;
  if (!/^[a-f0-9]{64}$/.test(cleanA) || !/^[a-f0-9]{64}$/.test(cleanB)) return false;
  const bufA = Buffer.from(cleanA, 'hex');
  const bufB = Buffer.from(cleanB, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export async function hashPasswordScrypt(
  password: string,
  hexSalt?: string
): Promise<{ salt: string; passwordHash: string }> {
  const rawSalt =
    hexSalt && /^[a-f0-9]{8,48}$/i.test(hexSalt)
      ? hexSalt.toLowerCase()
      : crypto.randomBytes(12).toString('hex'); // 24 chars -> "scrypt:16384:<24>" = 37 chars (<= 64)
  const salt = `${SCRYPT_PREFIX}${SCRYPT_COST}:${rawSalt}`;
  const passwordHash = await deriveScryptHex(password, rawSalt, SCRYPT_COST);
  return { salt, passwordHash };
}

export async function verifyPasswordServer(
  password: string,
  salt: unknown,
  expectedHash: unknown
): Promise<{ matched: boolean; needsUpgrade: boolean }> {
  const cleanSalt = String(salt || '').trim();
  const cleanExpected = String(expectedHash || '').trim();
  if (!cleanSalt || !cleanExpected) {
    return { matched: false, needsUpgrade: false };
  }

  if (cleanSalt.startsWith(SCRYPT_PREFIX)) {
    const parts = cleanSalt.split(':');
    const cost = Math.max(4096, Math.min(65536, Number(parts[1]) || SCRYPT_COST));
    const rawSalt = parts.slice(2).join(':');
    if (!rawSalt) {
      return { matched: false, needsUpgrade: false };
    }
    const derived = await deriveScryptHex(password, rawSalt, cost);
    return {
      matched: timingSafeHexEqual(derived, cleanExpected),
      needsUpgrade: false,
    };
  }

  const matched = await verifyLegacyOrPbkdf2Password(password, cleanSalt, cleanExpected);
  return {
    matched,
    needsUpgrade: matched,
  };
}
