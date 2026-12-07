// Client helper for authenticated backend proxy calls (/api/auth/* & /api/telegram/*).
// Holds any issued Bearer token strictly in JS memory (never in localStorage/sessionStorage).

let inMemorySessionToken = '';

export function setInMemorySessionToken(token) {
  inMemorySessionToken = typeof token === 'string' ? token : '';
}

export function clearInMemorySessionToken() {
  inMemorySessionToken = '';
}

export function getAuthRequestHeaders(extra = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...extra,
  };
  if (inMemorySessionToken) {
    headers.Authorization = `Bearer ${inMemorySessionToken}`;
  }
  return headers;
}

const buildHeaders = getAuthRequestHeaders;

async function fetchWithColdStartRetry(url, options = {}, maxRetries = 2) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (attempt < maxRetries && (res.status === 502 || res.status === 503 || res.status === 504)) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastError || new Error('Network error');
}

export async function loginLeaderOnServer(username, password, rememberMe = false) {
  try {
    const res = await fetchWithColdStartRetry('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ username, password, rememberMe: Boolean(rememberMe) }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok && data?.token) {
      setInMemorySessionToken(data.token);
    }
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      session: data?.session || null,
      error: data?.error || '',
    };
  } catch {
    return { ok: false, status: 0, session: null, error: 'Không thể kết nối máy chủ.' };
  }
}

export async function logoutLeaderOnServer() {
  clearInMemorySessionToken();
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
    });
  } catch {
    // ignore network errors on logout
  }
}

export async function checkServerAuthSession() {
  try {
    const res = await fetchWithColdStartRetry('/api/auth/session', {
      method: 'GET',
      credentials: 'same-origin',
      headers: buildHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    const ok = Boolean(res.ok && data?.ok);
    const authenticated = Boolean(ok && data?.authenticated);
    if (authenticated && data?.token) {
      setInMemorySessionToken(data.token);
    } else if (ok && !authenticated) {
      clearInMemorySessionToken();
    }
    return {
      ok,
      authenticated,
      groupId: authenticated ? data?.groupId || null : null,
      username: authenticated ? data?.username || null : null,
      displayName: authenticated ? data?.displayName || null : null,
      rememberMe: Boolean(authenticated && data?.rememberMe),
      expiresAt: authenticated && data?.expiresAt ? Number(data.expiresAt) || null : null,
    };
  } catch {
    return {
      ok: false,
      authenticated: false,
      groupId: null,
      username: null,
      displayName: null,
      rememberMe: false,
      expiresAt: null,
    };
  }
}

export async function fetchTelegramServerStatus(groupId = '') {
  try {
    const query = groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
    const res = await fetchWithColdStartRetry(`/api/telegram/status${query}`, {
      method: 'GET',
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      configured: Boolean(data?.configured),
      defaultConfigured: Boolean(data?.defaultConfigured),
      encryptionEnvConfigured: Boolean(data?.encryptionEnvConfigured),
      encryptionKeySource: String(data?.encryptionKeySource || 'none'),
      encryptionKeyFingerprint: String(data?.encryptionKeyFingerprint || ''),
      sessionSecretPersistent: Boolean(data?.sessionSecretPersistent),
      cronSecretConfigured: Boolean(data?.cronSecretConfigured),
      publicBaseUrl: data?.publicBaseUrl || '',
      byGroup: data?.byGroup && typeof data.byGroup === 'object' ? data.byGroup : {},
      serverDateVN: data?.serverDateVN || '',
      serverTimeVN: data?.serverTimeVN || '',
      serverNowMs: Number(data?.serverNowMs) || 0,
    };
  } catch {
    return {
      ok: false,
      configured: false,
      defaultConfigured: false,
      encryptionEnvConfigured: false,
      encryptionKeySource: 'none',
      encryptionKeyFingerprint: '',
      cronSecretConfigured: false,
      publicBaseUrl: '',
      byGroup: {},
      serverDateVN: '',
      serverTimeVN: '',
    };
  }
}

export async function saveGroupTelegramBotToken(groupId, botToken) {
  try {
    const res = await fetchWithColdStartRetry('/api/telegram/bot-token', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ groupId, botToken }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      botUsername: data?.botUsername || '',
      tokenMasked: data?.tokenMasked || '',
      encryptedAtRest: Boolean(data?.encryptedAtRest),
      groupStatus: data?.groupStatus || null,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      botUsername: '',
      tokenMasked: '',
      encryptedAtRest: false,
      groupStatus: null,
      error: 'Không thể kết nối tới API Telegram của máy chủ.',
    };
  }
}

export async function deleteGroupTelegramBotToken(groupId) {
  try {
    const res = await fetchWithColdStartRetry('/api/telegram/bot-token', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ groupId }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      groupStatus: data?.groupStatus || null,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      groupStatus: null,
      error: 'Không thể kết nối tới API Telegram của máy chủ.',
    };
  }
}

export async function sendTelegramTestMessage(groupId, chatId, botToken = '') {
  try {
    const payload = botToken ? { groupId, chatId, botToken } : { groupId, chatId };
    const res = await fetchWithColdStartRetry('/api/telegram/test', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      configured: Boolean(data?.configured),
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      configured: false,
      error: 'Không thể kết nối tới API Telegram của máy chủ.',
    };
  }
}

export async function sendTelegramNotification(groupId, message, replyMarkup = null, meta = {}) {
  try {
    const payload = {
      groupId,
      message,
      ...(replyMarkup ? { replyMarkup } : {}),
      ...(meta?.distributionDate ? { distributionDate: meta.distributionDate } : {}),
      ...(meta?.matrixHash ? { matrixHash: meta.matrixHash } : {}),
    };
    const res = await fetchWithColdStartRetry('/api/telegram/send', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      configured: Boolean(data?.configured),
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      configured: false,
      error: 'Không thể kết nối tới API Telegram của máy chủ.',
    };
  }
}

export async function sendTelegramPhoto(
  groupId,
  imageBase64,
  caption = '',
  replyMarkup = null,
  meta = {}
) {
  try {
    const payload = {
      groupId,
      imageBase64,
      caption,
      ...(replyMarkup ? { replyMarkup } : {}),
      ...(meta?.distributionDate ? { distributionDate: meta.distributionDate } : {}),
      ...(meta?.matrixHash ? { matrixHash: meta.matrixHash } : {}),
    };
    const res = await fetchWithColdStartRetry('/api/telegram/send-photo', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    const fallbackHttpError =
      res.status === 413
        ? 'Ảnh bảng chia CAP vượt quá dung lượng cho phép.'
        : !res.ok
          ? `Lỗi máy chủ HTTP ${res.status}.`
          : '';
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      configured: Boolean(data?.configured),
      fatalPermission: Boolean(data?.fatalPermission),
      sentMethod: data?.sentMethod || '',
      error: data?.error || fallbackHttpError,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      configured: false,
      fatalPermission: false,
      sentMethod: '',
      error: 'Không thể kết nối tới API Telegram của máy chủ.',
    };
  }
}

export async function triggerManualCronCheck(groupId) {
  try {
    const res = await fetchWithColdStartRetry('/api/telegram/cron-run', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ groupId }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      serverDateVN: data?.serverDateVN || '',
      serverTimeVN: data?.serverTimeVN || '',
      checkedGroups: Number(data?.checkedGroups) || 0,
      triggeredCount: Number(data?.triggeredCount) || 0,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      serverDateVN: '',
      serverTimeVN: '',
      checkedGroups: 0,
      triggeredCount: 0,
      error: 'Không thể kết nối tới máy chủ để chạy kiểm tra lịch gửi.',
    };
  }
}

export async function checkLeaderUsernameOnServer(username, excludeGroupId = '') {
  try {
    const params = new URLSearchParams({ username: String(username || '') });
    if (excludeGroupId) params.set('excludeGroupId', String(excludeGroupId));
    const res = await fetchWithColdStartRetry(`/api/leader/check-username?${params.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      taken: Boolean(data?.taken),
      error: data?.error || '',
    };
  } catch {
    return { ok: false, status: 0, taken: false, error: 'Không thể kết nối máy chủ.' };
  }
}

export async function createGroupOnServer(group, leaderPassword) {
  try {
    const res = await fetchWithColdStartRetry('/api/leader/groups', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ group, leaderPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok && data?.token) {
      setInMemorySessionToken(data.token);
    }
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      groupId: data?.groupId || '',
      leaderAccount: data?.leaderAccount || null,
      session: data?.session || null,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      groupId: '',
      leaderAccount: null,
      session: null,
      error: 'Không thể kết nối máy chủ để tạo nhóm mới.',
    };
  }
}

export async function updateGroupOnServer(groupId, group, newPassword = '', options = {}) {
  try {
    const res = await fetchWithColdStartRetry(`/api/leader/groups/${encodeURIComponent(groupId)}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ group, newPassword, options }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok && data?.token) {
      setInMemorySessionToken(data.token);
    }
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      session: data?.session || null,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      session: null,
      error: 'Không thể kết nối máy chủ để đồng bộ thay đổi.',
    };
  }
}

export async function deleteGroupOnServer(groupId) {
  try {
    const res = await fetchWithColdStartRetry(`/api/leader/groups/${encodeURIComponent(groupId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: buildHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) {
      clearInMemorySessionToken();
    }
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Không thể kết nối máy chủ để xóa nhóm.',
    };
  }
}

export async function changeLeaderPasswordOnServer(groupId, currentPassword, newPassword) {
  try {
    const res = await fetchWithColdStartRetry(
      `/api/leader/groups/${encodeURIComponent(groupId)}/change-password`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(),
        body: JSON.stringify({ currentPassword, newPassword }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok && data?.token) {
      setInMemorySessionToken(data.token);
    }
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      session: data?.session || null,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      session: null,
      error: 'Không thể kết nối máy chủ để đổi mật khẩu.',
    };
  }
}

export async function saveHistoryRecordOnServer(groupId, record, overwriteHistoryId = null) {
  try {
    const res = await fetchWithColdStartRetry(
      `/api/leader/groups/${encodeURIComponent(groupId)}/history`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(),
        body: JSON.stringify({ record, overwriteHistoryId }),
      }
    );
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      historyId: data?.historyId || '',
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      historyId: '',
      error: 'Không thể kết nối máy chủ để lưu lịch sử.',
    };
  }
}

export async function deleteHistoryRecordOnServer(groupId, historyId) {
  try {
    const res = await fetchWithColdStartRetry(
      `/api/leader/groups/${encodeURIComponent(groupId)}/history/${encodeURIComponent(historyId)}`,
      {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: buildHeaders(),
      }
    );
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Không thể kết nối máy chủ để xóa bản lưu lịch sử.',
    };
  }
}

export async function batchUpdateShiftsOnServer(groupId, memberDateShiftsMap) {
  try {
    const res = await fetchWithColdStartRetry(
      `/api/leader/groups/${encodeURIComponent(groupId)}/shifts-batch`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(),
        body: JSON.stringify({ memberDateShiftsMap }),
      }
    );
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Không thể kết nối máy chủ để đồng bộ lịch ca.',
    };
  }
}

export async function syncPublicAppUrlOnServer(publicAppUrl) {
  try {
    const res = await fetchWithColdStartRetry('/api/leader/public-app-url/sync', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ publicAppUrl }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      publicAppUrl: data?.publicAppUrl || '',
      updatedCount: Number(data?.updatedCount) || 0,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      publicAppUrl: '',
      updatedCount: 0,
      error: 'Không thể kết nối máy chủ để đồng bộ link web công khai.',
    };
  }
}

