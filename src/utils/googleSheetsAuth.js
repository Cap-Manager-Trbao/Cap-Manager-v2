import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import { auth } from '../firebase.js';
import { getAuthRequestHeaders } from './telegramClient.js';
import {
  classifySheetsApiError,
  hasGrantedSheetsReadScope,
  SHEETS_READONLY_SCOPE,
  SheetsApiError,
} from './sheetsErrorHelpers.js';

export { classifySheetsApiError, SheetsApiError } from './sheetsErrorHelpers.js';

export const SCOPES = [SHEETS_READONLY_SCOPE];

const sheetsProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  sheetsProvider.addScope(scope);
}
sheetsProvider.setCustomParameters({
  prompt: 'consent select_account',
});

// Access token kept strictly in memory (never localStorage / sessionStorage)
let isSigningIn = false;
let cachedAccessToken = null;
let cachedTokenInfo = null;

async function inspectGoogleTokenInfo(accessToken) {
  if (!accessToken) return null;
  try {
    const res = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') return null;
    return {
      email: String(data.email || '').trim(),
      scope: String(data.scope || '').trim(),
      hasSheetsScope: hasGrantedSheetsReadScope(data.scope),
    };
  } catch {
    return null;
  }
}

export function initGoogleSheetsAuth(onAuthSuccess, onAuthFailure) {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
    } else {
      if (!user || !isSigningIn) {
        cachedAccessToken = null;
        cachedTokenInfo = null;
      }
      if (onAuthFailure) onAuthFailure(user || null);
    }
  });
}

export async function signInWithGoogleSheets() {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, sheetsProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Không lấy được quyền truy cập Google Sheets từ cửa sổ đăng nhập.');
    }

    const tokenInfo = await inspectGoogleTokenInfo(credential.accessToken);
    const userEmail = tokenInfo?.email || result.user?.email || '';

    if (tokenInfo && !tokenInfo.hasSheetsScope) {
      cachedAccessToken = null;
      cachedTokenInfo = null;
      const details = classifySheetsApiError(403, {}, userEmail, false);
      throw new SheetsApiError(details.message, details);
    }

    cachedAccessToken = credential.accessToken;
    cachedTokenInfo = tokenInfo;
    return {
      user: result.user,
      accessToken: cachedAccessToken,
      tokenEmail: userEmail,
    };
  } finally {
    isSigningIn = false;
  }
}

export function classifyGoogleSignInError(err) {
  if (err instanceof SheetsApiError) {
    return {
      isPopupClosed: false,
      canRetryConsent: err.canRetryConsent,
      message: err.message,
    };
  }

  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();

  if (code.includes('popup-closed-by-user') || msg.includes('popup-closed-by-user')) {
    return {
      isPopupClosed: true,
      canRetryConsent: false,
      message:
        'Nếu Google báo lỗi 403 (chưa xác minh / chỉ người kiểm thử được phê duyệt): Hãy dùng tab "Tải file Excel (.xlsx / .csv)" (từ Google Sheets chọn Tệp → Tải xuống → Microsoft Excel .xlsx), hoặc bật "Chia sẻ → Bất kỳ ai có đường liên kết (Người xem)".',
    };
  }

  if (
    msg.includes('access_denied') ||
    code.includes('access_denied') ||
    msg.includes('unauthorized-domain') ||
    code.includes('unauthorized-domain')
  ) {
    return {
      isPopupClosed: false,
      canRetryConsent: false,
      message:
        'Tài khoản Google này chưa được phép truy cập ứng dụng (lỗi 403 access_denied). Bạn hãy tải file dạng Excel (.xlsx) rồi chọn tab "Tải file Excel (.xlsx / .csv)", hoặc bật chia sẻ link Người xem.',
    };
  }

  if (code.includes('popup-blocked') || msg.includes('popup-blocked')) {
    return {
      isPopupClosed: false,
      canRetryConsent: false,
      message:
        'Trình duyệt đang chặn cửa sổ đăng nhập Google. Hãy cho phép popup hoặc dán trực tiếp link Google Sheets đã bật "Bất kỳ ai có đường liên kết đều xem được".',
    };
  }

  return {
    isPopupClosed: false,
    canRetryConsent: false,
    message: err instanceof Error ? err.message : 'Đăng nhập Google thất bại.',
  };
}

export async function fetchPublicGoogleSpreadsheetFromServer(groupId, spreadsheetId, gid = null) {
  try {
    const res = await fetch('/api/sheets/fetch-public', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getAuthRequestHeaders(),
      body: JSON.stringify({
        groupId,
        spreadsheetId,
        gid,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok),
      status: res.status,
      format: data?.format || '',
      base64: data?.base64 || '',
      csvText: data?.csvText || '',
      gid: data?.gid || '',
      needsAccess: Boolean(data?.needsAccess),
      error: data?.error || '',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      format: '',
      base64: '',
      csvText: '',
      gid: '',
      needsAccess: false,
      error: 'Không thể kết nối máy chủ để tải link Google Sheets.',
    };
  }
}

export async function signOutGoogleSheets() {
  cachedAccessToken = null;
  cachedTokenInfo = null;
  try {
    await auth.signOut();
  } catch {
    // ignore signOut errors
  }
}

export function getGoogleSheetsAccessToken() {
  return cachedAccessToken;
}

export function clearGoogleSheetsAccessToken() {
  cachedAccessToken = null;
  cachedTokenInfo = null;
}

async function buildSheetsErrorFromResponse(status, data, token, userEmail) {
  let effectiveEmail = userEmail || cachedTokenInfo?.email || '';
  let hasScope = cachedTokenInfo ? cachedTokenInfo.hasSheetsScope : null;

  if (status === 403 && token && (hasScope === null || !effectiveEmail)) {
    const tokenInfo = await inspectGoogleTokenInfo(token);
    if (tokenInfo) {
      cachedTokenInfo = tokenInfo;
      effectiveEmail = tokenInfo.email || effectiveEmail;
      hasScope = tokenInfo.hasSheetsScope;
    }
  }

  const classified = classifySheetsApiError(status, data, effectiveEmail, hasScope);
  if (classified.reason === 'UNAUTHENTICATED') {
    cachedAccessToken = null;
    cachedTokenInfo = null;
  }
  return new SheetsApiError(classified.message, classified);
}

export async function fetchSpreadsheetMetadata(spreadsheetId, accessToken, userEmail = '') {
  const token = accessToken || cachedAccessToken;
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=properties.title,sheets.properties(sheetId,title,index)`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw await buildSheetsErrorFromResponse(res.status, data, token, userEmail);
  }

  return {
    spreadsheetTitle: data?.properties?.title || 'Google Sheets',
    sheets: Array.isArray(data?.sheets)
      ? data.sheets
          .map((s) => ({
            sheetId: Number(s?.properties?.sheetId),
            title: String(s?.properties?.title || ''),
            index: Number(s?.properties?.index ?? 0),
          }))
          .filter((s) => s.title)
          .sort((a, b) => a.index - b.index)
      : [],
  };
}

export async function fetchSpreadsheetSheetValues(
  spreadsheetId,
  sheetTitle,
  accessToken,
  userEmail = ''
) {
  const token = accessToken || cachedAccessToken;
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }
  const safeSheet = `'${String(sheetTitle || '').replace(/'/g, "''")}'!A1:BZ200`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(safeSheet)}?valueRenderOption=FORMATTED_VALUE`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw await buildSheetsErrorFromResponse(res.status, data, token, userEmail);
  }

  return Array.isArray(data?.values) ? data.values : [];
}
