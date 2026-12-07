export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCKOUT_DURATION_MS = 5 * 60 * 1000;

interface UsernameAttemptRecord {
  failures: number[];
  lockedUntilMs: number;
}

const usernameAttemptsMap = new Map<string, UsernameAttemptRecord>();

function normalizeKey(username: string): string {
  return String(username || '').trim().toLowerCase();
}

function pruneMapIfLarge(nowMs: number): void {
  if (usernameAttemptsMap.size <= 500) return;
  for (const [key, rec] of usernameAttemptsMap.entries()) {
    const activeFailures = rec.failures.filter((ts) => nowMs - ts < LOGIN_ATTEMPT_WINDOW_MS);
    if (activeFailures.length === 0 && rec.lockedUntilMs <= nowMs) {
      usernameAttemptsMap.delete(key);
    }
  }
}

export function checkUsernameLockout(
  username: string,
  nowMs = Date.now()
): { locked: boolean; retryAfterSec: number } {
  const key = normalizeKey(username);
  if (!key) return { locked: false, retryAfterSec: 0 };
  const rec = usernameAttemptsMap.get(key);
  if (!rec) return { locked: false, retryAfterSec: 0 };
  if (rec.lockedUntilMs > nowMs) {
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((rec.lockedUntilMs - nowMs) / 1000)),
    };
  }
  return { locked: false, retryAfterSec: 0 };
}

export function recordUsernameLoginFailure(
  username: string,
  nowMs = Date.now()
): { locked: boolean; attemptsLeft: number; retryAfterSec: number } {
  const key = normalizeKey(username);
  if (!key) {
    return { locked: false, attemptsLeft: LOGIN_MAX_FAILED_ATTEMPTS, retryAfterSec: 0 };
  }
  pruneMapIfLarge(nowMs);
  const existing = usernameAttemptsMap.get(key);
  const activeFailures = (existing?.failures || []).filter(
    (ts) => nowMs - ts < LOGIN_ATTEMPT_WINDOW_MS
  );
  activeFailures.push(nowMs);

  if (activeFailures.length >= LOGIN_MAX_FAILED_ATTEMPTS) {
    const lockedUntilMs = nowMs + LOGIN_LOCKOUT_DURATION_MS;
    usernameAttemptsMap.set(key, { failures: [], lockedUntilMs });
    return {
      locked: true,
      attemptsLeft: 0,
      retryAfterSec: Math.ceil(LOGIN_LOCKOUT_DURATION_MS / 1000),
    };
  }

  usernameAttemptsMap.set(key, {
    failures: activeFailures,
    lockedUntilMs: 0,
  });
  return {
    locked: false,
    attemptsLeft: Math.max(0, LOGIN_MAX_FAILED_ATTEMPTS - activeFailures.length),
    retryAfterSec: 0,
  };
}

export function clearUsernameLockout(username: string): void {
  const key = normalizeKey(username);
  if (key) {
    usernameAttemptsMap.delete(key);
  }
}

export function resetAllLockoutsForTests(): void {
  usernameAttemptsMap.clear();
}
