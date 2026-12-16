export interface ParsedTelegramImage {
  ok: true;
  buffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg';
  filename: 'bang-chia-cap.png' | 'bang-chia-cap.jpg';
}

export interface ParsedTelegramImageError {
  ok: false;
  error: string;
}

const MAX_TELEGRAM_IMAGE_BYTES = 5 * 1024 * 1024;

export function parseTelegramImageBuffer(
  buffer: Buffer
): ParsedTelegramImage | ParsedTelegramImageError {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return {
      ok: false,
      error: 'Dữ liệu ảnh bảng chia cap không hợp lệ.',
    };
  }
  if (buffer.length > MAX_TELEGRAM_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Ảnh bảng chia cap vượt quá giới hạn 5 MB.',
    };
  }

  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  if (isPng) {
    return {
      ok: true,
      buffer,
      mimeType: 'image/png',
      filename: 'bang-chia-cap.png',
    };
  }

  const isJpeg =
    buffer.length >= 4 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  if (isJpeg) {
    return {
      ok: true,
      buffer,
      mimeType: 'image/jpeg',
      filename: 'bang-chia-cap.jpg',
    };
  }

  return {
    ok: false,
    error: 'Ảnh bảng chia cap sai định dạng PNG hoặc JPEG.',
  };
}

export function parseTelegramImagePayload(
  rawImagePayload: string | Buffer
): ParsedTelegramImage | ParsedTelegramImageError {
  if (Buffer.isBuffer(rawImagePayload)) {
    return parseTelegramImageBuffer(rawImagePayload);
  }

  const cleanBase64 = String(rawImagePayload || '')
    .trim()
    .replace(/^data:image\/(?:png|jpeg|jpg);base64,/i, '')
    .replace(/\s+/g, '');

  if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return {
      ok: false,
      error: 'Dữ liệu ảnh bảng chia cap không hợp lệ.',
    };
  }

  return parseTelegramImageBuffer(Buffer.from(cleanBase64, 'base64'));
}

const MAX_PHOTO_META_HEADER_CHARS = 16_384;

export function decodeTelegramPhotoMetaHeader(
  rawHeader: unknown
): Record<string, unknown> | null {
  const firstValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const clean = typeof firstValue === 'string' ? firstValue.trim() : '';
  if (!clean || clean.length > MAX_PHOTO_META_HEADER_CHARS || !/^[A-Za-z0-9+/=_-]+$/.test(clean)) {
    return null;
  }
  try {
    const normalized = clean.replace(/-/g, '+').replace(/_/g, '/');
    const jsonText = Buffer.from(normalized, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface TelegramPhotoFailureInfo {
  fatalPermissionOrRecipient: boolean;
  shouldFallbackToDocument: boolean;
  retryAfterMs: number;
  friendlyError: string;
}

export function classifyTelegramPhotoFailure(
  status: number,
  description: unknown,
  retryAfterSec?: unknown
): TelegramPhotoFailureInfo {
  const desc = typeof description === 'string' ? description.trim() : '';
  const retryNum = Number(retryAfterSec);
  const retryAfterMs =
    status === 429 && Number.isFinite(retryNum) && retryNum > 0
      ? Math.min(8_000, Math.ceil(retryNum * 1_000))
      : 0;

  if (/CHAT_SEND_MEDIA_FORBIDDEN|not enough rights to send photos|need administrator rights.*send media/i.test(desc)) {
    return {
      fatalPermissionOrRecipient: true,
      shouldFallbackToDocument: false,
      retryAfterMs,
      friendlyError:
        'Bot chưa có quyền gửi ảnh (Send Media) trong Group Telegram này. Leader vui lòng bật quyền Gửi ảnh/Media cho Bot.',
    };
  }

  const isFatal =
    status === 401 ||
    status === 403 ||
    status === 404 ||
    /chat not found|bot was kicked|bot was blocked|user is deactivated|unauthorized|forbidden|group chat was upgraded|not enough rights|have no rights|CHAT_WRITE_FORBIDDEN/i.test(
      desc
    );

  if (isFatal) {
    return {
      fatalPermissionOrRecipient: true,
      shouldFallbackToDocument: false,
      retryAfterMs,
      friendlyError: desc || `Telegram từ chối quyền gửi tin (HTTP ${status}).`,
    };
  }

  const shouldFallbackToDocument =
    status === 400 &&
    /PHOTO_INVALID_DIMENSIONS|PHOTO_SAVE_FILE_INVALID|IMAGE_PROCESS_FAILED|wrong file identifier|file of size|too big for a photo|failed to get http url content/i.test(
      desc
    );

  return {
    fatalPermissionOrRecipient: false,
    shouldFallbackToDocument,
    retryAfterMs,
    friendlyError: desc || `Telegram API trả về lỗi HTTP ${status}.`,
  };
}

export interface MultipartTextField {
  name: string;
  value: string;
}

export interface MultipartFileField {
  name: string;
  filename: string;
  contentType: string;
  data: Buffer;
}

export function buildMultipartFormDataBuffer(
  fields: MultipartTextField[],
  fileField: MultipartFileField,
  boundary = `----CapManagerBoundary${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`
): { body: Buffer; contentType: string } {
  const safeBoundary = String(boundary).replace(/[\r\n"']/g, '') || '----CapManagerBoundary';
  const parts: Buffer[] = [];

  for (const field of fields) {
    const safeName = String(field.name || '').replace(/[\r\n"]/g, '');
    if (!safeName) continue;
    parts.push(
      Buffer.from(
        `--${safeBoundary}\r\nContent-Disposition: form-data; name="${safeName}"\r\n\r\n${String(field.value ?? '')}\r\n`,
        'utf8'
      )
    );
  }

  const safeFileField = String(fileField.name || 'photo').replace(/[\r\n"]/g, '');
  const safeFilename = String(fileField.filename || 'image.png').replace(/[\r\n"]/g, '');
  const safeMime = String(fileField.contentType || 'application/octet-stream').replace(/[\r\n]/g, '');
  parts.push(
    Buffer.from(
      `--${safeBoundary}\r\nContent-Disposition: form-data; name="${safeFileField}"; filename="${safeFilename}"\r\nContent-Type: ${safeMime}\r\n\r\n`,
      'utf8'
    )
  );
  parts.push(fileField.data);
  parts.push(Buffer.from(`\r\n--${safeBoundary}--\r\n`, 'utf8'));

  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${safeBoundary}`,
  };
}
