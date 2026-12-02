export const SHEETS_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

export const ACCEPTED_SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive',
];

export class SheetsApiError extends Error {
  constructor(message, meta = {}) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = Number(meta.status || 0);
    this.reason = meta.reason || 'UNKNOWN';
    this.rawMessage = meta.rawMessage || '';
    this.userEmail = meta.userEmail || '';
    this.canFallbackToPublic = Boolean(meta.canFallbackToPublic);
    this.canRetryConsent = Boolean(meta.canRetryConsent);
  }
}

export function hasGrantedSheetsReadScope(scopeString) {
  const tokens = String(scopeString || '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.some((token) => ACCEPTED_SHEETS_SCOPES.includes(token));
}

export function extractGoogleApiErrorInfo(errorData) {
  const errObj = errorData && typeof errorData === 'object'
    ? errorData.error && typeof errorData.error === 'object'
      ? errorData.error
      : errorData
    : {};

  const apiStatus = String(errObj.status || '').trim();
  const rawMessage = String(errObj.message || '').trim();
  const reasons = [];

  if (Array.isArray(errObj.errors)) {
    for (const item of errObj.errors) {
      if (item?.reason) reasons.push(String(item.reason));
    }
  }
  if (Array.isArray(errObj.details)) {
    for (const detail of errObj.details) {
      if (detail?.reason) reasons.push(String(detail.reason));
    }
  }

  return {
    apiStatus,
    rawMessage,
    reasons,
  };
}

export function classifySheetsApiError(status, errorData, userEmail = '', hasSheetsScope = null) {
  const httpStatus = Number(status || 0);
  const { apiStatus, rawMessage, reasons } = extractGoogleApiErrorInfo(errorData);
  const lowerMsg = rawMessage.toLowerCase();
  const lowerReasons = reasons.map((r) => r.toLowerCase());
  const cleanEmail = String(userEmail || '').trim();
  const accountLabel = cleanEmail ? `tài khoản Google (${cleanEmail})` : 'tài khoản Google này';

  if (httpStatus === 401 || apiStatus === 'UNAUTHENTICATED') {
    return {
      status: httpStatus || 401,
      reason: 'UNAUTHENTICATED',
      rawMessage,
      userEmail: cleanEmail,
      canFallbackToPublic: false,
      canRetryConsent: true,
      message: 'Phiên đăng nhập Google đã hết hạn. Vui lòng bấm Đăng nhập Google lại.',
    };
  }

  if (
    hasSheetsScope === false ||
    lowerReasons.includes('insufficientpermissions') ||
    lowerReasons.includes('access_token_scope_insufficient') ||
    lowerMsg.includes('insufficient authentication scopes') ||
    lowerMsg.includes('insufficient permission')
  ) {
    return {
      status: httpStatus || 403,
      reason: 'INSUFFICIENT_SCOPES',
      rawMessage,
      userEmail: cleanEmail,
      canFallbackToPublic: true,
      canRetryConsent: true,
      message: `Bạn đã đăng nhập bằng ${accountLabel} nhưng chưa tích chọn ô cấp quyền "Xem tất cả bảng tính Google Trang tính" trong cửa sổ Google. Hãy bấm "Đổi tài khoản / Cấp lại quyền", chọn lại tài khoản và tích đủ ô quyền trước khi nhấn Tiếp tục.`,
    };
  }

  if (
    httpStatus === 400 &&
    (apiStatus === 'FAILED_PRECONDITION' ||
      lowerMsg.includes('not supported for this document') ||
      lowerMsg.includes('operation is not supported'))
  ) {
    return {
      status: 400,
      reason: 'UNSUPPORTED_EXCEL_DOC',
      rawMessage,
      userEmail: cleanEmail,
      canFallbackToPublic: true,
      canRetryConsent: false,
      message:
        'Link này đang là file Excel (.xlsx) lưu trên Google Drive (chưa chuyển sang định dạng Google Trang tính), nên Google Sheets API không đọc trực tiếp được. Hãy mở file bằng tài khoản đã được cấp quyền, bấm Tệp → Tải xuống → Microsoft Excel (.xlsx) rồi nạp ở tab "Tải file Excel (.xlsx / .csv)" (hoặc chọn Tệp → Lưu dưới dạng Google Trang tính).',
    };
  }

  if (
    httpStatus === 403 &&
    (lowerReasons.includes('servicedisabled') ||
      lowerReasons.includes('accessnotconfigured') ||
      lowerMsg.includes('has not been used in project') ||
      lowerMsg.includes('is disabled') ||
      lowerMsg.includes('permission denied on the service'))
  ) {
    return {
      status: 403,
      reason: 'SERVICE_DISABLED',
      rawMessage,
      userEmail: cleanEmail,
      canFallbackToPublic: true,
      canRetryConsent: false,
      message:
        'Dịch vụ Google Sheets API trên dự án chưa được bật hoặc đang bị chặn truy cập. Bạn có thể bật "Chia sẻ → Bất kỳ ai có đường liên kết (Người xem)" hoặc tải file xuống dạng Excel (.xlsx) để nạp ở tab "Tải file Excel (.xlsx / .csv)".',
    };
  }

  if (httpStatus === 403) {
    return {
      status: 403,
      reason: 'PERMISSION_DENIED',
      rawMessage,
      userEmail: cleanEmail,
      canFallbackToPublic: true,
      canRetryConsent: false,
      message: `Google từ chối truy cập file Sheet với ${accountLabel}. Nguyên nhân thường gặp: (1) Sếp đang chia sẻ quyền xem cho một Gmail khác với ${cleanEmail || 'tài khoản vừa chọn'}; (2) Tổ chức/Google Workspace chặn ứng dụng ngoài đọc API; hoặc (3) File vẫn ở định dạng .xlsx gốc trên Drive. Hãy kiểm tra lại đúng Gmail hoặc mở Sheet bằng trình duyệt → Tệp → Tải xuống (.xlsx) để nạp ở tab Tải Excel.`,
    };
  }

  if (httpStatus === 404) {
    return {
      status: 404,
      reason: 'NOT_FOUND',
      rawMessage,
      userEmail: cleanEmail,
      canFallbackToPublic: false,
      canRetryConsent: false,
      message: 'Không tìm thấy Google Sheet theo đường dẫn đã nhập. Hãy kiểm tra lại link Sheet.',
    };
  }

  return {
    status: httpStatus,
    reason: apiStatus || 'UNKNOWN',
    rawMessage,
    userEmail: cleanEmail,
    canFallbackToPublic: httpStatus === 400,
    canRetryConsent: false,
    message: rawMessage || `Lỗi kết nối Google Sheets (HTTP ${httpStatus}).`,
  };
}

export function classifyGoogleSignInError(err, options = {}) {
  if (err instanceof SheetsApiError) {
    return {
      isPopupClosed: false,
      canRetryConsent: err.canRetryConsent,
      reason: err.reason,
      message: err.message,
    };
  }

  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  const hostname = String(options?.hostname || '').trim();
  const projectId = String(options?.projectId || '').trim();
  const projectSuffix = projectId ? ` (dự án ${projectId})` : '';

  if (code.includes('unauthorized-domain') || msg.includes('unauthorized-domain')) {
    const domainLabel = hostname ? `"${hostname}"` : 'web này';
    return {
      isPopupClosed: false,
      canRetryConsent: false,
      reason: 'UNAUTHORIZED_DOMAIN',
      message: `Tên miền ${domainLabel} chưa được thêm vào danh sách cho phép đăng nhập Google trên Firebase (lỗi auth/unauthorized-domain). Hãy vào Firebase Console${projectSuffix} → Authentication → Settings → Authorized domains → Add domain ${domainLabel}. Trong lúc chờ cấu hình, bạn vẫn có thể dùng tab "Tải file Excel (.xlsx / .csv)" hoặc bật chia sẻ link Người xem.`,
    };
  }

  if (code.includes('popup-closed-by-user') || msg.includes('popup-closed-by-user')) {
    return {
      isPopupClosed: true,
      canRetryConsent: false,
      reason: 'POPUP_CLOSED',
      message:
        'Nếu Google báo lỗi 403 (chưa xác minh / chỉ người kiểm thử được phê duyệt): Hãy dùng tab "Tải file Excel (.xlsx / .csv)" (từ Google Sheets chọn Tệp → Tải xuống → Microsoft Excel .xlsx), hoặc bật "Chia sẻ → Bất kỳ ai có đường liên kết (Người xem)".',
    };
  }

  if (msg.includes('access_denied') || code.includes('access_denied')) {
    return {
      isPopupClosed: false,
      canRetryConsent: false,
      reason: 'ACCESS_DENIED',
      message: `Tài khoản Google này chưa được phép truy cập ứng dụng (lỗi 403 access_denied). Nếu dự án${projectId ? ` ${projectId}` : ''} đang ở chế độ Testing trên Google Cloud Console, hãy thêm email này vào Audience → Test users (hoặc bấm Publish App), hoặc dùng tab "Tải file Excel (.xlsx / .csv)" / bật chia sẻ link Người xem.`,
    };
  }

  if (code.includes('popup-blocked') || msg.includes('popup-blocked')) {
    return {
      isPopupClosed: false,
      canRetryConsent: false,
      reason: 'POPUP_BLOCKED',
      message:
        'Trình duyệt đang chặn cửa sổ đăng nhập Google. Hãy cho phép popup hoặc dán trực tiếp link Google Sheets đã bật "Bất kỳ ai có đường liên kết đều xem được".',
    };
  }

  return {
    isPopupClosed: false,
    canRetryConsent: false,
    reason: 'UNKNOWN',
    message: err instanceof Error ? err.message : 'Đăng nhập Google thất bại.',
  };
}
