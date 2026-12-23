import https from 'node:https';
import { doc, getDoc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import {
  decryptBotTokenFromStorage,
  encryptBotTokenForStorage,
  resolveTelegramEncryptionConfig,
} from './botCrypto.ts';
import {
  buildMultipartFormDataBuffer,
  classifyTelegramPhotoFailure,
  parseTelegramImagePayload,
  type MultipartTextField,
} from './telegramPhotoHelpers.ts';
import {
  isValidTelegramBotToken,
  maskTelegramBotToken,
  pickEffectiveGroupBotToken,
  resolveEnvBotTokenForGroup,
} from '../utils/telegramBotConfig.js';
import {
  isValidTelegramChatId,
  safeSliceUtf16,
  safeTruncateTelegramCaption,
  stripTelegramHtml,
} from '../utils/telegramMessages.js';

export interface BotHealthStatus {
  checked: boolean;
  ok: boolean;
  chatAccessible: boolean;
  error: string;
}

interface BotHealthEntry {
  fetchedAtMs: number;
  health: BotHealthStatus;
}

const BOT_HEALTH_CACHE_TTL_MS = 60_000;
const CUSTOM_BOT_CACHE_TTL_MS = 60_000;
const telegramHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  family: 4,
});
export const MISSING_TOKEN_ERROR =
  'Nhóm chưa có Bot Token Telegram. Hãy dán Bot Token riêng của nhóm trong mục Bot & Thông báo → Kết nối Bot, hoặc cấu hình TELEGRAM_BOT_TOKEN trên máy chủ.';

export function sanitizeReplyMarkup(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { inline_keyboard?: unknown };
  if (!Array.isArray(candidate.inline_keyboard)) return undefined;
  const safeRows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (const row of candidate.inline_keyboard.slice(0, 12)) {
    if (!Array.isArray(row)) continue;
    const safeRow: Array<{ text: string; callback_data: string }> = [];
    for (const btn of row.slice(0, 6)) {
      if (btn && typeof btn === 'object') {
        const b = btn as { text?: unknown; callback_data?: unknown };
        const text = String(b.text || '').trim().slice(0, 64);
        const cb = String(b.callback_data || '').trim().slice(0, 64);
        if (text && cb) {
          safeRow.push({ text, callback_data: cb });
        }
      }
    }
    if (safeRow.length > 0) safeRows.push(safeRow);
  }
  return safeRows.length > 0 ? { inline_keyboard: safeRows } : undefined;
}

export function getGlobalTelegramBotToken(): string {
  return String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

export async function verifyTelegramBotTokenWithTelegram(botToken: string): Promise<{
  ok: boolean;
  username: string;
  firstName: string;
  error?: string;
}> {
  const cleanToken = String(botToken || '').trim();
  if (!isValidTelegramBotToken(cleanToken)) {
    return {
      ok: false,
      username: '',
      firstName: '',
      error: 'Định dạng Bot Token không hợp lệ (ví dụ: 123456789:AAH...).',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cleanToken)}/getMe`, {
      method: 'GET',
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { username?: string; first_name?: string };
    };
    if (!res.ok || !data?.ok || !data.result) {
      return {
        ok: false,
        username: '',
        firstName: '',
        error: data?.description || 'Telegram từ chối Bot Token này (không hợp lệ hoặc đã thu hồi).',
      };
    }
    return {
      ok: true,
      username: String(data.result.username || ''),
      firstName: String(data.result.first_name || ''),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể xác minh Bot Token với Telegram.';
    return {
      ok: false,
      username: '',
      firstName: '',
      error: msg.includes('abort') ? 'Kết nối Telegram API quá thời gian chờ.' : msg,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendTelegramMessage(
  chatId: string,
  text: string,
  botToken?: string,
  replyMarkup?: unknown,
  replyToMessageId?: number
): Promise<{ ok: boolean; configured: boolean; error?: string; messageId?: number }> {
  const token = String(botToken || getGlobalTelegramBotToken() || '').trim();
  if (!token) {
    return {
      ok: false,
      configured: false,
      error: MISSING_TOKEN_ERROR,
    };
  }

  const cleanChatId = String(chatId || '').trim();
  if (!isValidTelegramChatId(cleanChatId)) {
    return {
      ok: false,
      configured: true,
      error: 'Telegram Group Chat ID không hợp lệ (ví dụ: -1001234567890).',
    };
  }

  const cleanText = String(text || '').trim().slice(0, 4096);
  if (!cleanText) {
    return { ok: false, configured: true, error: 'Nội dung tin nhắn Telegram đang trống.' };
  }

  const safeMarkup = sanitizeReplyMarkup(replyMarkup);
  const attemptSend = async (useHtml: boolean) => {
    const bodyPayload: Record<string, unknown> = {
      chat_id: cleanChatId,
      text: useHtml ? cleanText : stripTelegramHtml(cleanText).slice(0, 4096),
      disable_web_page_preview: true,
    };
    if (useHtml) {
      bodyPayload.parse_mode = 'HTML';
    }
    if (safeMarkup) {
      bodyPayload.reply_markup = safeMarkup;
    }
    if (replyToMessageId && Number.isFinite(replyToMessageId)) {
      bodyPayload.reply_to_message_id = replyToMessageId;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const telegramEndpoint = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
      const response = await fetch(telegramEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(bodyPayload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        result?: { message_id?: number };
      };
      return { response, data };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let { response, data } = await attemptSend(true);
    if (
      (!response.ok || !data?.ok) &&
      typeof data?.description === 'string' &&
      /parse entities|find end of the entity|can't parse/i.test(data.description)
    ) {
      console.warn('[Telegram sendMessage] HTML parse failed, retrying plain text:', data.description);
      ({ response, data } = await attemptSend(false));
    }

    if (!response.ok || !data?.ok) {
      const errMsg = data?.description || `Telegram API trả về lỗi HTTP ${response.status}.`;
      console.warn('[Telegram sendMessage] Failed:', errMsg);
      return {
        ok: false,
        configured: true,
        error: errMsg,
      };
    }

    return {
      ok: true,
      configured: true,
      messageId: data.result?.message_id,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể kết nối Telegram API.';
    console.warn('[Telegram sendMessage] Network error:', msg);
    return {
      ok: false,
      configured: true,
      error: msg.includes('abort') ? 'Kết nối Telegram API quá thời gian chờ.' : msg,
    };
  }
}

export async function sendTelegramPhoto(
  chatId: string,
  imagePayload: string | Buffer,
  caption: string,
  botToken?: string,
  replyMarkup?: unknown
): Promise<{
  ok: boolean;
  configured: boolean;
  error?: string;
  fatalPermission?: boolean;
  sentMethod?: 'photo' | 'document';
  messageId?: number;
}> {
  const token = String(botToken || getGlobalTelegramBotToken() || '').trim();
  if (!token) {
    return {
      ok: false,
      configured: false,
      error: MISSING_TOKEN_ERROR,
    };
  }

  const cleanChatId = String(chatId || '').trim();
  if (!isValidTelegramChatId(cleanChatId)) {
    return {
      ok: false,
      configured: true,
      error: 'Telegram Group Chat ID không hợp lệ (ví dụ: -1001234567890).',
    };
  }

  const parsedImage = parseTelegramImagePayload(imagePayload);
  if (!parsedImage.ok) {
    return { ok: false, configured: true, error: parsedImage.error };
  }

  const imgBuffer = parsedImage.buffer;
  const imgMimeType = parsedImage.mimeType;
  const imgFilename = parsedImage.filename;
  const cleanCaption = safeTruncateTelegramCaption(String(caption || '').trim(), 1024);
  const safeMarkup = sanitizeReplyMarkup(replyMarkup);

  const postTelegramMultipart = (
    endpointUrl: string,
    body: Buffer,
    contentType: string,
    timeoutMs = 15_000
  ): Promise<{
    status: number;
    ok: boolean;
    data: {
      ok?: boolean;
      description?: string;
      parameters?: { retry_after?: number };
      result?: { message_id?: number };
    };
  }> =>
    new Promise((resolve, reject) => {
      const parsedUrl = new URL(endpointUrl);
      const req = https.request(
        {
          protocol: parsedUrl.protocol,
          hostname: parsedUrl.hostname,
          port: parsedUrl.port ? Number(parsedUrl.port) : 443,
          path: `${parsedUrl.pathname}${parsedUrl.search}`,
          method: 'POST',
          family: 4,
          agent: telegramHttpsAgent,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(body.length),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const rawText = Buffer.concat(chunks).toString('utf8');
            let data: {
              ok?: boolean;
              description?: string;
              parameters?: { retry_after?: number };
              result?: { message_id?: number };
            } = {};
            try {
              data = rawText ? JSON.parse(rawText) : {};
            } catch {
              data = {};
            }
            const status = Number(res.statusCode) || 0;
            resolve({
              status,
              ok: status >= 200 && status < 300,
              data,
            });
          });
        }
      );

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error('Kết nối gửi ảnh Telegram API quá thời gian chờ (timeout).'));
      });
      req.on('error', (err) => {
        reject(err);
      });
      req.end(body);
    });

  const attemptUpload = async (
    method: 'sendPhoto' | 'sendDocument',
    mode: 'html' | 'plain' | 'short_plain' | 'no_caption'
  ) => {
    const fields: MultipartTextField[] = [{ name: 'chat_id', value: cleanChatId }];
    let capText = '';
    if (mode === 'html') {
      capText = cleanCaption;
    } else if (mode === 'plain') {
      capText = safeSliceUtf16(stripTelegramHtml(cleanCaption), 1024);
    } else if (mode === 'short_plain') {
      capText = safeSliceUtf16(stripTelegramHtml(cleanCaption), 600);
    }
    if (capText) {
      fields.push({ name: 'caption', value: capText });
      if (mode === 'html') {
        fields.push({ name: 'parse_mode', value: 'HTML' });
      }
    }
    if (safeMarkup) {
      fields.push({ name: 'reply_markup', value: JSON.stringify(safeMarkup) });
    }

    const fieldName = method === 'sendPhoto' ? 'photo' : 'document';
    const { body, contentType } = buildMultipartFormDataBuffer(fields, {
      name: fieldName,
      filename: imgFilename,
      contentType: imgMimeType,
      data: imgBuffer,
    });

    const telegramEndpoint = `https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`;
    const res = await postTelegramMultipart(telegramEndpoint, body, contentType, 15_000);
    return {
      response: { ok: res.ok, status: res.status },
      data: res.data,
    };
  };

  const attemptWithTransientRetry = async (
    method: 'sendPhoto' | 'sendDocument',
    mode: 'html' | 'plain' | 'short_plain' | 'no_caption'
  ) => {
    try {
      const first = await attemptUpload(method, mode);
      if (first.response.status === 429) {
        const info = classifyTelegramPhotoFailure(
          429,
          first.data?.description,
          first.data?.parameters?.retry_after
        );
        if (info.retryAfterMs > 0) {
          await new Promise((r) => setTimeout(r, info.retryAfterMs));
          return await attemptUpload(method, mode);
        }
      }
      if (first.response.status >= 500) {
        await new Promise((r) => setTimeout(r, 700));
        return await attemptUpload(method, mode);
      }
      return first;
    } catch {
      await new Promise((r) => setTimeout(r, 700));
      return await attemptUpload(method, mode);
    }
  };

  try {
    let usedMethod: 'photo' | 'document' = 'photo';
    let lastFailure = classifyTelegramPhotoFailure(200, '');
    let response: { ok: boolean; status: number } = { ok: false, status: 0 };
    let data: {
      ok?: boolean;
      description?: string;
      parameters?: { retry_after?: number };
      result?: { message_id?: number };
    } = {};
    let photoTransportFailed = false;

    try {
      ({ response, data } = await attemptWithTransientRetry(
        'sendPhoto',
        cleanCaption ? 'html' : 'no_caption'
      ));
      lastFailure = classifyTelegramPhotoFailure(
        response.status,
        data?.description,
        data?.parameters?.retry_after
      );
    } catch (photoErr) {
      photoTransportFailed = true;
      const errMsg = photoErr instanceof Error ? photoErr.message : 'Lỗi kết nối sendPhoto';
      console.warn('[Telegram sendPhoto] Network/timeout error, will try sendDocument:', errMsg);
      lastFailure = {
        fatalPermissionOrRecipient: false,
        shouldFallbackToDocument: true,
        retryAfterMs: 0,
        friendlyError: errMsg,
      };
    }

    if (
      !photoTransportFailed &&
      (!response.ok || !data?.ok) &&
      cleanCaption &&
      response.status === 400 &&
      !lastFailure.fatalPermissionOrRecipient &&
      !lastFailure.shouldFallbackToDocument
    ) {
      console.warn('[Telegram sendPhoto] HTML caption failed, retrying plain text:', data?.description);
      ({ response, data } = await attemptWithTransientRetry('sendPhoto', 'plain'));
      lastFailure = classifyTelegramPhotoFailure(
        response.status,
        data?.description,
        data?.parameters?.retry_after
      );
    }

    if (
      !photoTransportFailed &&
      (!response.ok || !data?.ok) &&
      cleanCaption &&
      response.status === 400 &&
      !lastFailure.fatalPermissionOrRecipient &&
      !lastFailure.shouldFallbackToDocument
    ) {
      console.warn('[Telegram sendPhoto] Plain caption failed, retrying shortened plain text:', data?.description);
      ({ response, data } = await attemptWithTransientRetry('sendPhoto', 'short_plain'));
      lastFailure = classifyTelegramPhotoFailure(
        response.status,
        data?.description,
        data?.parameters?.retry_after
      );
    }

    if (
      !photoTransportFailed &&
      (!response.ok || !data?.ok) &&
      cleanCaption &&
      response.status === 400 &&
      !lastFailure.fatalPermissionOrRecipient &&
      !lastFailure.shouldFallbackToDocument
    ) {
      console.warn('[Telegram sendPhoto] Short caption failed, retrying photo without caption:', data?.description);
      ({ response, data } = await attemptWithTransientRetry('sendPhoto', 'no_caption'));
      lastFailure = classifyTelegramPhotoFailure(
        response.status,
        data?.description,
        data?.parameters?.retry_after
      );
    }

    if (
      (!response.ok || !data?.ok) &&
      !lastFailure.fatalPermissionOrRecipient &&
      (photoTransportFailed ||
        lastFailure.shouldFallbackToDocument ||
        response.status === 400 ||
        response.status >= 500)
    ) {
      console.warn(
        '[Telegram sendPhoto] Falling back to sendDocument for CAP table image:',
        data?.description || lastFailure.friendlyError
      );
      usedMethod = 'document';
      ({ response, data } = await attemptWithTransientRetry(
        'sendDocument',
        cleanCaption ? 'html' : 'no_caption'
      ));
      lastFailure = classifyTelegramPhotoFailure(
        response.status,
        data?.description,
        data?.parameters?.retry_after
      );
      if (
        (!response.ok || !data?.ok) &&
        cleanCaption &&
        response.status === 400 &&
        !lastFailure.fatalPermissionOrRecipient
      ) {
        ({ response, data } = await attemptWithTransientRetry('sendDocument', 'plain'));
        lastFailure = classifyTelegramPhotoFailure(
          response.status,
          data?.description,
          data?.parameters?.retry_after
        );
      }
      if (
        (!response.ok || !data?.ok) &&
        cleanCaption &&
        response.status === 400 &&
        !lastFailure.fatalPermissionOrRecipient
      ) {
        ({ response, data } = await attemptWithTransientRetry('sendDocument', 'no_caption'));
        lastFailure = classifyTelegramPhotoFailure(
          response.status,
          data?.description,
          data?.parameters?.retry_after
        );
      }
    }

    if (!response.ok || !data?.ok) {
      const errMsg = lastFailure.friendlyError || data?.description || `Telegram API trả về lỗi HTTP ${response.status}.`;
      console.warn('[Telegram sendPhoto] Failed:', errMsg, '| raw:', data?.description || response.status);
      return {
        ok: false,
        configured: true,
        fatalPermission: lastFailure.fatalPermissionOrRecipient,
        error: errMsg,
      };
    }

    return {
      ok: true,
      configured: true,
      sentMethod: usedMethod,
      messageId: data.result?.message_id,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể kết nối Telegram API.';
    console.warn('[Telegram sendPhoto] Network error:', msg);
    return {
      ok: false,
      configured: true,
      error: msg.includes('timeout') || msg.includes('abort')
        ? 'Kết nối gửi ảnh Telegram API quá thời gian chờ.'
        : msg,
    };
  }
}

interface CustomBotRecordResult {
  token: string;
  decryptError: boolean;
  botUsername: string;
  tokenMasked: string;
  encrypted: boolean;
}

export function createTelegramGateway(db: Firestore) {
  const botHealthCache = new Map<string, BotHealthEntry>();
  const customBotCache = new Map<
    string,
    { fetchedAtMs: number; record: CustomBotRecordResult | null }
  >();

  function invalidateGroupBotCache(groupId?: string) {
    if (groupId) {
      customBotCache.delete(String(groupId).trim());
    } else {
      customBotCache.clear();
    }
  }

  async function fetchGroupCustomBotRecord(groupId: string): Promise<CustomBotRecordResult | null> {
    const cleanId = String(groupId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return null;
    const nowMs = Date.now();
    const cached = customBotCache.get(cleanId);
    if (cached && nowMs - cached.fetchedAtMs < CUSTOM_BOT_CACHE_TTL_MS) {
      return cached.record;
    }
    try {
      const botDocRef = doc(db, 'groupTelegramBots', cleanId);
      const snap = await getDoc(botDocRef);
      if (!snap.exists()) {
        if (customBotCache.size >= 64) {
          const oldestKey = customBotCache.keys().next().value;
          if (oldestKey) customBotCache.delete(oldestKey);
        }
        customBotCache.set(cleanId, { fetchedAtMs: nowMs, record: null });
        return null;
      }
      const data = snap.data() as {
        botToken?: string;
        botUsername?: string;
        tokenMasked?: string;
        encrypted?: boolean;
      };
      const rawStored = String(data.botToken || '');
      const decoded = decryptBotTokenFromStorage(rawStored);
      const encCfg = resolveTelegramEncryptionConfig();
      if (decoded.token && !decoded.decryptError && decoded.usedFallbackKey && encCfg.source === 'dedicated') {
        try {
          const reencrypted = encryptBotTokenForStorage(decoded.token);
          if (reencrypted.encrypted && reencrypted.value !== rawStored) {
            await setDoc(botDocRef, {
              groupId: cleanId,
              botToken: reencrypted.value,
              botUsername: String(data.botUsername || ''),
              tokenMasked: String(data.tokenMasked || maskTelegramBotToken(decoded.token)),
              encrypted: true,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // ignore non-fatal background key-rotation re-encryption error
        }
      }
      const record: CustomBotRecordResult = {
        token: decoded.token,
        decryptError: decoded.decryptError,
        botUsername: String(data.botUsername || ''),
        tokenMasked: String(data.tokenMasked || ''),
        encrypted: Boolean(data.encrypted),
      };
      if (customBotCache.size >= 64) {
        const oldestKey = customBotCache.keys().next().value;
        if (oldestKey) customBotCache.delete(oldestKey);
      }
      customBotCache.set(cleanId, { fetchedAtMs: nowMs, record });
      return record;
    } catch {
      return null;
    }
  }

  async function resolveGroupTelegramConfig(groupId: string, groupName = '') {
    const envTokenRes = resolveEnvBotTokenForGroup({
      groupId,
      groupName,
      env: process.env,
    });
    const customRecord = await fetchGroupCustomBotRecord(groupId);
    const picked = pickEffectiveGroupBotToken({ envTokenRes, customRecord });
    return {
      ...picked,
      source: String(picked.source || 'none'),
    };
  }

  async function checkGroupTelegramBotHealth(
    groupId: string,
    groupName: string,
    chatId: string
  ): Promise<BotHealthStatus> {
    const cleanChatId = String(chatId || '').trim();
    const cacheKey = `${groupId}:${cleanChatId}`;
    const cached = botHealthCache.get(cacheKey);
    const nowMs = Date.now();
    if (cached && nowMs - cached.fetchedAtMs < BOT_HEALTH_CACHE_TTL_MS) {
      return cached.health;
    }

    const botCfg = await resolveGroupTelegramConfig(groupId, groupName);
    if (!botCfg.configured || !botCfg.token) {
      const resHealth: BotHealthStatus = {
        checked: true,
        ok: false,
        chatAccessible: false,
        error: botCfg.decryptError ? 'Lỗi giải mã Bot Token.' : 'Chưa cấu hình Bot Token.',
      };
      botHealthCache.set(cacheKey, { fetchedAtMs: nowMs, health: resHealth });
      return resHealth;
    }

    const fetchHealthOnce = async (): Promise<BotHealthStatus> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const meRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botCfg.token)}/getMe`, {
          signal: controller.signal,
        });
        const meData = (await meRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
        if (!meRes.ok || !meData?.ok) {
          const resHealth: BotHealthStatus = {
            checked: true,
            ok: false,
            chatAccessible: false,
            error: meData?.description || 'Bot Token bị thu hồi hoặc không hợp lệ.',
          };
          botHealthCache.set(cacheKey, { fetchedAtMs: nowMs, health: resHealth });
          return resHealth;
        }

        let chatAccessible = true;
        let chatError = '';
        if (cleanChatId) {
          const chatRes = await fetch(
            `https://api.telegram.org/bot${encodeURIComponent(botCfg.token)}/getChat?chat_id=${encodeURIComponent(cleanChatId)}`,
            { signal: controller.signal }
          );
          const chatData = (await chatRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
          if (!chatRes.ok || !chatData?.ok) {
            chatAccessible = false;
            chatError = chatData?.description || 'Bot chưa vào nhóm hoặc không có quyền truy cập Chat ID này.';
          }
        }

        const resHealth: BotHealthStatus = {
          checked: true,
          ok: chatAccessible,
          chatAccessible,
          error: chatError,
        };
        botHealthCache.set(cacheKey, { fetchedAtMs: nowMs, health: resHealth });
        return resHealth;
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      return await fetchHealthOnce();
    } catch (firstErr) {
      try {
        await new Promise((r) => setTimeout(r, 400));
        return await fetchHealthOnce();
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : firstErr instanceof Error ? firstErr.message : '';
        const lowerMsg = rawMsg.toLowerCase();
        const friendlyMsg = lowerMsg.includes('abort')
          ? 'Kiểm tra Telegram API quá thời gian chờ.'
          : lowerMsg.includes('fetch failed') || lowerMsg.includes('network') || lowerMsg.includes('econn')
            ? 'Không kết nối được tới Telegram API.'
            : rawMsg || 'Không kết nối được Telegram API.';
        return {
          checked: true,
          ok: false,
          chatAccessible: false,
          error: friendlyMsg,
        };
      }
    }
  }

  return {
    getGlobalTelegramBotToken,
    fetchGroupCustomBotRecord,
    invalidateGroupBotCache,
    resolveGroupTelegramConfig,
    verifyTelegramBotTokenWithTelegram,
    checkGroupTelegramBotHealth,
    clearBotHealthCache: () => botHealthCache.clear(),
    sendTelegramMessage,
    sendTelegramPhoto,
  };
}
