const MAX_PUBLIC_SHEET_BYTES = 6 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 4;
const FETCH_TIMEOUT_MS = 12_000;

export function isValidGoogleSpreadsheetId(rawId: unknown): boolean {
  const clean = String(rawId || '').trim();
  return /^[a-zA-Z0-9_-]{15,120}$/.test(clean);
}

export function isValidGoogleSheetGid(rawGid: unknown): boolean {
  if (rawGid === null || rawGid === undefined) return true;
  const clean = String(rawGid).trim();
  if (!clean) return true;
  return /^\d{1,20}$/.test(clean);
}

export function buildPublicGoogleSheetExportUrl(
  spreadsheetId: string,
  format: 'xlsx' | 'csv',
  gid?: string | number | null
): string {
  const cleanId = String(spreadsheetId || '').trim();
  if (!isValidGoogleSpreadsheetId(cleanId)) {
    throw new Error('Invalid Google Spreadsheet ID');
  }
  if (format === 'xlsx') {
    return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanId)}/export?format=xlsx`;
  }
  const cleanGid = gid === null || gid === undefined || String(gid).trim() === ''
    ? '0'
    : String(gid).trim();
  if (!/^\d{1,20}$/.test(cleanGid)) {
    throw new Error('Invalid Google Sheet gid');
  }
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanId)}/export?format=csv&gid=${encodeURIComponent(cleanGid)}`;
}

export function isAllowedGoogleExportRedirectUrl(rawUrl: string): {
  allowed: boolean;
  isLoginRedirect: boolean;
  hostname: string;
} {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const hostname = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return { allowed: false, isLoginRedirect: false, hostname };
    }
    if (hostname === 'accounts.google.com') {
      return { allowed: false, isLoginRedirect: true, hostname };
    }
    const isGoogleDocHost =
      hostname === 'docs.google.com' ||
      hostname === 'drive.google.com' ||
      hostname === 'googleusercontent.com' ||
      hostname.endsWith('.googleusercontent.com');
    return {
      allowed: isGoogleDocHost,
      isLoginRedirect: false,
      hostname,
    };
  } catch {
    return { allowed: false, isLoginRedirect: false, hostname: '' };
  }
}

async function fetchGoogleExportWithSafeRedirects(
  initialUrl: string,
  fetchImpl: typeof fetch
): Promise<
  | { ok: true; buffer: Buffer; contentType: string }
  | { ok: false; needsAccess: boolean; error: string }
> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const urlCheck = isAllowedGoogleExportRedirectUrl(currentUrl);
    if (!urlCheck.allowed) {
      return {
        ok: false,
        needsAccess: urlCheck.isLoginRedirect,
        error: urlCheck.isLoginRedirect
          ? 'File Google Sheets đang ở chế độ Riêng tư.'
          : 'Đích chuyển hướng không thuộc máy chủ Google Sheets hợp lệ.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, text/csv, */*',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location') || '';
        if (!location) {
          return {
            ok: false,
            needsAccess: true,
            error: 'Không đọc được chuyển hướng từ Google Sheets.',
          };
        }
        const resolvedNext = new URL(location, currentUrl).toString();
        const nextCheck = isAllowedGoogleExportRedirectUrl(resolvedNext);
        if (!nextCheck.allowed) {
          return {
            ok: false,
            needsAccess: nextCheck.isLoginRedirect,
            error: nextCheck.isLoginRedirect
              ? 'File Google Sheets đang ở chế độ Riêng tư.'
              : 'Liên kết chuyển hướng không hợp lệ.',
          };
        }
        currentUrl = resolvedNext;
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          needsAccess: true,
          error: 'File Google Sheets đang khóa quyền truy cập công khai.',
        };
      }

      if (response.status === 404) {
        return {
          ok: false,
          needsAccess: false,
          error: 'Không tìm thấy Google Sheet theo đường dẫn đã nhập.',
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          needsAccess: false,
          error: `Google Sheets trả về lỗi HTTP ${response.status}.`,
        };
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      if (Number.isFinite(contentLength) && contentLength > MAX_PUBLIC_SHEET_BYTES) {
        return {
          ok: false,
          needsAccess: false,
          error: 'File Google Sheets vượt quá giới hạn 6MB.',
        };
      }

      const arrBuf = await response.arrayBuffer();
      if (arrBuf.byteLength > MAX_PUBLIC_SHEET_BYTES) {
        return {
          ok: false,
          needsAccess: false,
          error: 'File Google Sheets vượt quá giới hạn 6MB.',
        };
      }

      return {
        ok: true,
        buffer: Buffer.from(arrBuf),
        contentType: String(response.headers.get('content-type') || '').toLowerCase(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      return {
        ok: false,
        needsAccess: false,
        error: msg.includes('abort')
          ? 'Tải Google Sheets quá thời gian chờ.'
          : 'Không thể kết nối tới Google Sheets.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    needsAccess: true,
    error: 'Google Sheets chuyển hướng quá nhiều lần.',
  };
}

function isHtmlPayload(contentType: string, buf: Buffer): boolean {
  if (contentType.includes('text/html')) return true;
  const head = buf.subarray(0, 256).toString('utf-8').trimStart().toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html');
}

export async function fetchPublicGoogleSpreadsheet(
  spreadsheetId: string,
  gid?: string | number | null,
  fetchImpl: typeof fetch = fetch
): Promise<
  | { ok: true; format: 'xlsx'; base64: string }
  | { ok: true; format: 'csv'; csvText: string; gid: string }
  | { ok: false; needsAccess: boolean; error: string }
> {
  const cleanId = String(spreadsheetId || '').trim();
  if (!isValidGoogleSpreadsheetId(cleanId)) {
    return {
      ok: false,
      needsAccess: false,
      error: 'ID Google Sheets không hợp lệ.',
    };
  }
  if (!isValidGoogleSheetGid(gid)) {
    return {
      ok: false,
      needsAccess: false,
      error: 'Mã tab (gid) Google Sheets không hợp lệ.',
    };
  }

  // 1. Prefer full workbook XLSX export so every month tab is imported at once
  const xlsxUrl = buildPublicGoogleSheetExportUrl(cleanId, 'xlsx');
  const xlsxRes = await fetchGoogleExportWithSafeRedirects(xlsxUrl, fetchImpl);
  if (xlsxRes.ok) {
    const isZipMagic =
      xlsxRes.buffer.length >= 4 &&
      xlsxRes.buffer[0] === 0x50 &&
      xlsxRes.buffer[1] === 0x4b;
    if (isZipMagic && !isHtmlPayload(xlsxRes.contentType, xlsxRes.buffer)) {
      return {
        ok: true,
        format: 'xlsx',
        base64: xlsxRes.buffer.toString('base64'),
      };
    }
  }

  // 2. Fallback to single-tab CSV export (works if workbook xlsx export is restricted)
  const targetGid = gid === null || gid === undefined || String(gid).trim() === ''
    ? '0'
    : String(gid).trim();
  const csvUrl = buildPublicGoogleSheetExportUrl(cleanId, 'csv', targetGid);
  const csvRes = await fetchGoogleExportWithSafeRedirects(csvUrl, fetchImpl);
  if (csvRes.ok && !isHtmlPayload(csvRes.contentType, csvRes.buffer)) {
    const csvText = csvRes.buffer.toString('utf-8').trim();
    if (csvText) {
      return {
        ok: true,
        format: 'csv',
        csvText,
        gid: targetGid,
      };
    }
  }

  const needsAccess =
    (xlsxRes.ok === false && xlsxRes.needsAccess) ||
    (csvRes.ok === false && csvRes.needsAccess) ||
    (xlsxRes.ok && isHtmlPayload(xlsxRes.contentType, xlsxRes.buffer));

  return {
    ok: false,
    needsAccess: Boolean(needsAccess),
    error: needsAccess
      ? 'File Google Sheets đang ở chế độ Riêng tư. Hãy bật Chia sẻ → Bất kỳ ai có đường liên kết (Người xem) rồi bấm Tải lại.'
      : (!xlsxRes.ok && xlsxRes.error) ||
        (!csvRes.ok && csvRes.error) ||
        'Không thể tải dữ liệu từ link Google Sheets.',
  };
}
