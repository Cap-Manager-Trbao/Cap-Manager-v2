/**
 * Pure helpers for client Leader auth session normalization, storage isolation, & server reconciliation.
 * Ensures UI localStorage/sessionStorage state matches rememberMe preference and server session state.
 */

export function normalizeStoredAuthSession(raw, nowMs = Date.now(), { defaultRememberMe = false } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const groupId = String(raw.groupId || '').trim();
  const username = String(raw.username || '').trim();
  if (!groupId || !username) return null;

  const rememberMe =
    typeof raw.rememberMe === 'boolean' ? raw.rememberMe : Boolean(defaultRememberMe);

  if (raw.expiresAt !== undefined && raw.expiresAt !== null) {
    const exp = Number(raw.expiresAt);
    if (!Number.isFinite(exp) || exp <= nowMs) {
      return null;
    }
    return {
      groupId,
      username,
      displayName: String(raw.displayName || username),
      rememberMe,
      expiresAt: exp,
    };
  }

  return {
    groupId,
    username,
    displayName: String(raw.displayName || username),
    rememberMe,
  };
}

export function chooseAuthStorageTarget(session) {
  if (!session || typeof session !== 'object' || !session.groupId || !session.username) {
    return 'none';
  }
  return session.rememberMe === true ? 'local' : 'session';
}

export function reconcileAuthWithServer({
  currentAuthSession,
  serverResult,
  matchedGroup = null,
}) {
  // Never disturb local session on transient network/cold-start errors
  if (!serverResult || !serverResult.ok) {
    return {
      status: 'network_error',
      nextAuthSession: currentAuthSession || null,
      nextServerAuthGroupId: undefined,
      shouldNotifyExpired: false,
    };
  }

  if (serverResult.authenticated && serverResult.groupId) {
    const resolvedUsername = String(
      serverResult.username ||
        matchedGroup?.leaderAccount?.username ||
        currentAuthSession?.username ||
        ''
    ).trim();
    const resolvedDisplayName = String(
      serverResult.displayName ||
        matchedGroup?.leaderAccount?.displayName ||
        currentAuthSession?.displayName ||
        resolvedUsername
    ).trim();
    const resolvedRememberMe =
      typeof serverResult.rememberMe === 'boolean'
        ? serverResult.rememberMe
        : Boolean(currentAuthSession?.rememberMe);
    const resolvedExp = Number(serverResult.expiresAt);
    const nextAuthSession = {
      groupId: String(serverResult.groupId),
      username: resolvedUsername,
      displayName: resolvedDisplayName,
      rememberMe: resolvedRememberMe,
      ...(Number.isFinite(resolvedExp) && resolvedExp > 0
        ? { expiresAt: resolvedExp }
        : currentAuthSession?.expiresAt
          ? { expiresAt: currentAuthSession.expiresAt }
          : {}),
    };
    return {
      status: 'authenticated',
      nextAuthSession,
      nextServerAuthGroupId: String(serverResult.groupId),
      shouldNotifyExpired: false,
    };
  }

  // Authoritatively unauthenticated on server -> reconcile UI cleanly to Viewer mode
  return {
    status: 'unauthenticated',
    nextAuthSession: null,
    nextServerAuthGroupId: null,
    shouldNotifyExpired: Boolean(currentAuthSession && currentAuthSession.groupId),
  };
}

export function canEditMemberSchedule(canEdit) {
  return canEdit === true;
}
