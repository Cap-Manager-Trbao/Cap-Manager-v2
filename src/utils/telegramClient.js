// Client helper for authenticated backend proxy calls (/api/auth/* & /api/telegram/*).
// Holds any issued Bearer token strictly in JS memory (never in localStorage/sessionStorage).

let inMemorySessionToken = '';
let cachedClientTabId = '';

export function getClientTabId() {
  if (cachedClientTabId) return cachedClientTabId;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const existing = window.sessionStorage.getItem('cap_manager_client_tab_id');
      if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
        cachedClientTabId = existing;
        return cachedClientTabId;
      }
      const generated =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? `tab_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
          : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem('cap_manager_client_tab_id', generated);
      cachedClientTabId = generated;
      return cachedClientTabId;
    }
  } catch {
    // ignore sessionStorage failure
  }
  cachedClientTabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return cachedClientTabId;
}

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

async function fetchWithColdStartRetry(url, options = {}, maxRetries = 2, timeoutMs = 0) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller =
      timeoutMs > 0 && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(
        url,
        controller ? { ...options, signal: controller.signal } : options
      );
      if (attempt < maxRetries && (res.status === 502 || res.status === 503 || res.status === 504)) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    } finally {
      if (timer) clearTimeout(timer);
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

export async function fetchTelegramServerStatus(groupId = '', { checkHealth = false } = {}) {
  try {
    const params = new URLSearchParams();
    if (groupId) params.set('groupId', String(groupId));
    if (checkHealth) params.set('checkHealth', '1');
    const queryStr = params.toString();
    const res = await fetchWithColdStartRetry(`/api/telegram/status${queryStr ? `?${queryStr}` : ''}`, {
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
      sessionSecretSource: String(data?.sessionSecretSource || 'ephemeral'),
      cronSecretConfigured: Boolean(data?.cronSecretConfigured),
      botHealth: data?.botHealth || null,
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
      sessionSecretPersistent: false,
      sessionSecretSource: 'ephemeral',
      cronSecretConfigured: false,
      botHealth: null,
      publicBaseUrl: '',
      byGroup: {},
      serverDateVN: '',
      serverTimeVN: '',
      serverNowMs: 0,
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

export async function sendTelegramScheduleTest(groupId, schedule) {
  try {
    const res = await fetchWithColdStartRetry('/api/telegram/send-schedule-test', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ groupId, schedule }),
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

function encodeUtf8Base64(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader unavailable'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
    reader.readAsDataURL(blob);
  });
}

export async function sendTelegramPhoto(
  groupId,
  imagePayload,
  caption = '',
  replyMarkup = null,
  meta = {}
) {
  try {
    const metaPayload = {
      groupId,
      caption,
      ...(replyMarkup ? { replyMarkup } : {}),
      ...(meta?.distributionDate ? { distributionDate: meta.distributionDate } : {}),
      ...(meta?.matrixHash ? { matrixHash: meta.matrixHash } : {}),
    };

    const isBlobPayload = typeof Blob !== 'undefined' && imagePayload instanceof Blob;
    let requestHeaders;
    let requestBody;

    if (isBlobPayload) {
      const encodedMeta = encodeUtf8Base64(JSON.stringify(metaPayload));
      if (encodedMeta.length <= 12_000) {
        requestHeaders = buildHeaders({
          'Content-Type': imagePayload.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
          'X-Telegram-Photo-Meta': encodedMeta,
        });
        requestBody = imagePayload;
      } else {
        const dataUrl = await blobToDataUrl(imagePayload);
        requestHeaders = buildHeaders();
        requestBody = JSON.stringify({
          ...metaPayload,
          imageBase64: dataUrl,
        });
      }
    } else {
      requestHeaders = buildHeaders();
      requestBody = JSON.stringify({
        ...metaPayload,
        imageBase64: imagePayload,
      });
    }

    const res = await fetchWithColdStartRetry(
      '/api/telegram/send-photo',
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: requestHeaders,
        body: requestBody,
      },
      1,
      32_000
    );
    const data = await res.json().catch(() => ({}));
    const fallbackHttpError =
      res.status === 413
        ? 'Ảnh bảng chia cap vượt quá dung lượng cho phép.'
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
    const mergedOptions = {
      ...(options && typeof options === 'object' ? options : {}),
      clientTabId: (options && options.clientTabId) || getClientTabId(),
    };
    const res = await fetchWithColdStartRetry(`/api/leader/groups/${encodeURIComponent(groupId)}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: buildHeaders(),
      body: JSON.stringify({ group, newPassword, options: mergedOptions }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok && data?.token) {
      setInMemorySessionToken(data.token);
    }
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      code: data?.code || '',
      updatedAtMs: Number(data?.updatedAtMs) || 0,
      latestUpdatedAtMs: Number(data?.latestUpdatedAtMs) || 0,
      session: data?.session || null,
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      code: '',
      updatedAtMs: 0,
      latestUpdatedAtMs: 0,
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

export async function resetGroupPasswordByGroupOneOnServer(groupId, newPassword) {
  try {
    const res = await fetchWithColdStartRetry(
      `/api/leader/groups/${encodeURIComponent(groupId)}/reset-password`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(),
        body: JSON.stringify({ newPassword }),
      }
    );
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      groupId: data?.groupId || '',
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      groupId: '',
      error: 'Không thể kết nối máy chủ để đặt lại mật khẩu.',
    };
  }
}

export async function fetchGroupAuditLogsOnServer(groupId) {
  try {
    const res = await fetchWithColdStartRetry(
      `/api/leader/groups/${encodeURIComponent(groupId)}/audit-logs`,
      {
        method: 'GET',
        credentials: 'same-origin',
        headers: buildHeaders(),
      }
    );
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      logs: Array.isArray(data?.logs) ? data.logs : [],
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      logs: [],
      error: 'Không thể kết nối máy chủ để tải nhật ký thao tác.',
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

