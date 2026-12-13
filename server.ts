import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

dns.setDefaultResultOrder('ipv4first');
import express from 'express';
import type { Request, Response } from 'express';
import { initializeApp } from 'firebase/app';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { hashPasswordScrypt, verifyPasswordServer } from './src/server/passwordServerCrypto.ts';
import {
  checkUsernameLockout,
  clearUsernameLockout,
  recordUsernameLoginFailure,
} from './src/server/loginLockout.ts';
import {
  buildAuditLogPayloadWithTimestamp,
  type AuditActionType,
} from './src/server/auditLogHelpers.ts';
import { evaluateVersionConflict } from './src/server/conflictHelpers.ts';
import {
  decryptBotTokenFromStorage,
  encryptBotTokenForStorage,
  resolveTelegramEncryptionConfig,
} from './src/server/botCrypto.ts';
import {
  buildGroupFirestorePayloadWithTimestamp,
  buildHistoryRecordPayloadWithTimestamp,
  sanitizeId,
  sanitizeSettings,
  sanitizeUsername,
} from './src/utils/groupSanitizers.js';
import {
  applyBatchShiftScheduleToMembers,
  assertGroupOneLeaderSession,
  assertLeaderSessionForGroup,
  buildMergedGroupUpdatePayload,
  isFirestorePermissionDeniedError,
  isValidFirestoreId,
  resolvePublicAppUrlForSync,
} from './src/server/leaderHelpers.ts';
import {
  isValidTelegramBotToken,
  maskTelegramBotToken,
  pickEffectiveGroupBotToken,
  resolveEnvBotTokenForGroup,
} from './src/utils/telegramBotConfig.js';
import {
  buildDashboardShareLink,
  DEFAULT_PUBLIC_APP_URL,
  formatTelegramTestMessage,
  getVietnamDateTimeParts,
  isValidTelegramChatId,
  normalizeTimeHHMM,
  resolveAppBaseUrl,
  safeSliceUtf16,
  safeTruncateTelegramCaption,
  shouldRunScheduledJob,
  stripTelegramHtml,
} from './src/utils/telegramMessages.js';
import {
  formatTelegramCutoffNudgeMessage,
  formatTelegramDailySummaryMessage,
} from './src/utils/telegramCommands.js';
import { getSavedDistributionForDate } from './src/utils/dashboardSchedule.js';
import { normalizeMatrix, sortOffersByPointsDesc } from './src/utils/capAlgorithm.js';
import {
  buildReleaseSchedulerClaimState,
  evaluateSchedulerClaim,
  findDueScheduledJobsForGroup,
  markScheduledJobCompletedInMemory,
  pruneSchedulerMemoryForDate,
  type PersistedSchedulerState,
  type SchedulerMemoryRecord,
} from './src/server/schedulerHelpers.ts';
import {
  fetchPublicGoogleSpreadsheet,
  isValidGoogleSheetGid,
  isValidGoogleSpreadsheetId,
} from './src/server/publicSheets.ts';
import {
  classifyTelegramPhotoFailure,
  parseTelegramImagePayload,
} from './src/server/telegramPhotoHelpers.ts';
import {
  buildSessionCookieHeader,
  computeCredentialVersion,
  resolveSessionSecretInfo,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  type SessionPayload,
  shouldRenewSessionToken,
  signSessionTokenWithSecret,
  verifyCredentialVersion,
  verifySessionTokenWithSecret,
} from './src/server/sessionHelpers.ts';

function resolveCliPortAndHost(): { port: number; host: string } {
  const args = process.argv.slice(2);
  let cliPort: number | null = null;
  let cliHost = '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === '--port' || a === '-p') && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) cliPort = parsed;
      i++;
    } else if (a.startsWith('--port=')) {
      const parsed = Number(a.slice('--port='.length));
      if (Number.isFinite(parsed) && parsed > 0) cliPort = parsed;
    } else if (a === '--host' && args[i + 1]) {
      cliHost = String(args[i + 1]).trim();
      i++;
    } else if (a.startsWith('--host=')) {
      cliHost = a.slice('--host='.length).trim();
    }
  }
  const envPort = Number(process.env.PORT);
  const port = cliPort ?? (Number.isFinite(envPort) && envPort > 0 ? envPort : 3000);
  const host = cliHost || process.env.HOST || '0.0.0.0';
  return { port, host };
}

const { port: PORT, host: HOST } = resolveCliPortAndHost();
const IS_PROD = process.env.NODE_ENV === 'production';
const IS_TEST = process.env.NODE_ENV === 'test';
const SESSION_SECRET_INFO = resolveSessionSecretInfo(process.env);
const SESSION_SECRET = SESSION_SECRET_INFO.secret;

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
const firestoreFallbackPath = path.resolve(process.cwd(), 'firebase-firestore-config.json');
const dbConfig =
  firebaseConfig.firestoreDatabaseId || !fs.existsSync(firestoreFallbackPath)
    ? firebaseConfig
    : JSON.parse(fs.readFileSync(firestoreFallbackPath, 'utf8'));
const firebaseApp = initializeApp(dbConfig, 'cap-server');
const db = getFirestore(firebaseApp, dbConfig.firestoreDatabaseId);

function getAppBaseUrl(req?: Request, groupSettings?: Record<string, unknown>): string {
  const configuredRaw =
    groupSettings && typeof groupSettings.publicAppUrl === 'string'
      ? groupSettings.publicAppUrl.trim()
      : '';
  const defaultFallback =
    !process.env.RENDER_EXTERNAL_URL && !process.env.KOYEB_PUBLIC_DOMAIN
      ? DEFAULT_PUBLIC_APP_URL
      : '';
  return resolveAppBaseUrl({
    configuredPublicUrl: configuredRaw || defaultFallback,
    env: process.env,
    protocol: req ? String(req.headers['x-forwarded-proto'] || req.protocol || 'http') : '',
    host: req ? String(req.headers['x-forwarded-host'] || req.headers.host || '') : '',
    port: PORT,
  });
}

function signSessionToken(payload: Omit<SessionPayload, 'exp'>): { token: string; exp: number } {
  return signSessionTokenWithSecret(payload, SESSION_SECRET);
}

function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  return verifySessionTokenWithSecret(token, SESSION_SECRET);
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const origin = String(req.headers.origin || '').trim().toLowerCase();
  const referer = String(req.headers.referer || '').trim().toLowerCase();
  return (
    req.secure ||
    forwardedProto === 'https' ||
    origin.startsWith('https://') ||
    referer.startsWith('https://')
  );
}

function setSessionCookie(req: Request, res: Response, token: string, persistent = true): void {
  res.setHeader(
    'Set-Cookie',
    buildSessionCookieHeader({
      name: SESSION_COOKIE_NAME,
      token,
      maxAgeSec: Math.floor(SESSION_TTL_MS / 1000),
      isHttps: isHttpsRequest(req),
      persistent,
      clear: false,
    })
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader(
    'Set-Cookie',
    buildSessionCookieHeader({
      name: SESSION_COOKIE_NAME,
      isHttps: isHttpsRequest(req),
      clear: true,
    })
  );
}

const credVersionCache = new Map<string, { ver: string; fetchedAtMs: number }>();
const CRED_VERSION_CACHE_TTL_MS = 5000;

function invalidateCredVersionCache(groupId?: string): void {
  if (groupId) {
    credVersionCache.delete(groupId);
  } else {
    credVersionCache.clear();
  }
}

async function getGroupCredentialVersion(groupId: string): Promise<string | null> {
  const cleanId = String(groupId || '').trim();
  if (!cleanId) return null;
  const cached = credVersionCache.get(cleanId);
  const nowMs = Date.now();
  if (cached && nowMs - cached.fetchedAtMs < CRED_VERSION_CACHE_TTL_MS) {
    return cached.ver;
  }
  try {
    const snap = await getDoc(doc(db, 'groupCredentials', cleanId));
    if (!snap.exists()) {
      credVersionCache.delete(cleanId);
      return null;
    }
    const data = snap.data();
    const ver = computeCredentialVersion(cleanId, data.salt, data.passwordHash, SESSION_SECRET);
    credVersionCache.set(cleanId, { ver, fetchedAtMs: nowMs });
    return ver;
  } catch {
    return cached?.ver || null;
  }
}

function hasValidSameOriginOrAjaxHeader(req: Request): boolean {
  const xhr = String(req.headers['x-requested-with'] || '').trim();
  if (xhr === 'XMLHttpRequest') return true;

  const origin = String(req.headers.origin || '').trim();
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

async function getAuthenticatedSessionWithRawToken(
  req: Request,
  { requireCsrfCheck = true } = {}
): Promise<{ session: SessionPayload; rawToken: string; hadCookie?: boolean } | null> {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    const parsed = verifySessionToken(bearer);
    if (parsed) {
      const liveVer = await getGroupCredentialVersion(parsed.groupId);
      if (liveVer && verifyCredentialVersion(parsed.ver, liveVer)) {
        return { session: parsed, rawToken: bearer };
      }
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    if (requireCsrfCheck && !hasValidSameOriginOrAjaxHeader(req)) {
      return null;
    }
    const parsed = verifySessionToken(cookieToken);
    if (parsed) {
      const liveVer = await getGroupCredentialVersion(parsed.groupId);
      if (liveVer && verifyCredentialVersion(parsed.ver, liveVer)) {
        return { session: parsed, rawToken: cookieToken, hadCookie: true };
      }
    }
  }

  return null;
}

async function getAuthenticatedSession(
  req: Request,
  { requireCsrfCheck = true } = {}
): Promise<SessionPayload | null> {
  const res = await getAuthenticatedSessionWithRawToken(req, { requireCsrfCheck });
  return res?.session || null;
}

// Simple in-memory sliding-window rate limiter per key
const rateWindowMap = new Map<string, number[]>();
function checkRateLimit(key: string, maxRequests = 15, windowMs = 60_000): boolean {
  const now = Date.now();
  const timestamps = (rateWindowMap.get(key) || []).filter((ts) => now - ts < windowMs);
  if (timestamps.length >= maxRequests) {
    rateWindowMap.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  rateWindowMap.set(key, timestamps);
  if (rateWindowMap.size > 500) {
    for (const [k, list] of rateWindowMap.entries()) {
      if (list.length === 0 || now - list[list.length - 1] >= windowMs) {
        rateWindowMap.delete(k);
      }
    }
  }
  return true;
}

function getGlobalTelegramBotToken(): string {
  return String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

async function fetchGroupCustomBotRecord(groupId: string) {
  const cleanId = String(groupId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return null;
  try {
    const botDocRef = doc(db, 'groupTelegramBots', cleanId);
    const snap = await getDoc(botDocRef);
    if (!snap.exists()) return null;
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
    return {
      token: decoded.token,
      decryptError: decoded.decryptError,
      botUsername: String(data.botUsername || ''),
      tokenMasked: String(data.tokenMasked || ''),
      encrypted: Boolean(data.encrypted),
    };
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
  return pickEffectiveGroupBotToken({ envTokenRes, customRecord });
}

async function verifyTelegramBotTokenWithTelegram(botToken: string): Promise<{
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

const lastMutationClientByGroup = new Map<string, { clientTabId: string; updatedAtMs: number }>();

async function writeAuditLogEntry({
  groupId,
  actorUsername,
  actorDisplayName,
  action,
  summary,
  targetDate = '',
}: {
  groupId: string;
  actorUsername: string;
  actorDisplayName: string;
  action: AuditActionType | string;
  summary: string;
  targetDate?: string;
}): Promise<void> {
  try {
    const payload = buildAuditLogPayloadWithTimestamp({
      groupId,
      actorUsername,
      actorDisplayName,
      action,
      summary,
      targetDate,
      timestampMs: Date.now(),
      createdAtSentinel: serverTimestamp(),
    });
    await setDoc(doc(db, 'groups', payload.groupId, 'auditLogs', payload.id), payload);

    // Opportunistically keep auditLogs bounded to 120 newest entries per group
    if (Math.random() < 0.15) {
      const snap = await getDocs(
        query(collection(db, 'groups', payload.groupId, 'auditLogs'), where('groupId', '==', payload.groupId), limit(160))
      );
      if (snap.docs.length > 120) {
        const sorted = [...snap.docs].sort(
          (a, b) => (Number(b.data()?.timestampMs) || 0) - (Number(a.data()?.timestampMs) || 0)
        );
        const stale = sorted.slice(120);
        const batch = writeBatch(db);
        for (const d of stale.slice(0, 40)) {
          batch.delete(d.ref);
        }
        await batch.commit();
      }
    }
  } catch (err) {
    console.warn('[AuditLog] Failed to write audit entry:', err instanceof Error ? err.message : err);
  }
}

interface BotHealthEntry {
  fetchedAtMs: number;
  health: {
    checked: boolean;
    ok: boolean;
    chatAccessible: boolean;
    error: string;
  };
}
const botHealthCache = new Map<string, BotHealthEntry>();
const BOT_HEALTH_CACHE_TTL_MS = 60_000;

async function checkGroupTelegramBotHealth(
  groupId: string,
  groupName: string,
  chatId: string
): Promise<BotHealthEntry['health']> {
  const cleanChatId = String(chatId || '').trim();
  const cacheKey = `${groupId}:${cleanChatId}`;
  const cached = botHealthCache.get(cacheKey);
  const nowMs = Date.now();
  if (cached && nowMs - cached.fetchedAtMs < BOT_HEALTH_CACHE_TTL_MS) {
    return cached.health;
  }

  const botCfg = await resolveGroupTelegramConfig(groupId, groupName);
  if (!botCfg.configured || !botCfg.token) {
    const resHealth = {
      checked: true,
      ok: false,
      chatAccessible: false,
      error: botCfg.decryptError ? 'Lỗi giải mã Bot Token.' : 'Chưa cấu hình Bot Token.',
    };
    botHealthCache.set(cacheKey, { fetchedAtMs: nowMs, health: resHealth });
    return resHealth;
  }

  const fetchHealthOnce = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const meRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botCfg.token)}/getMe`, {
        signal: controller.signal,
      });
      const meData = (await meRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!meRes.ok || !meData?.ok) {
        const resHealth = {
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

      const resHealth = {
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



const MISSING_TOKEN_ERROR =
  'Nhóm chưa có Bot Token Telegram. Hãy dán Bot Token riêng của nhóm trong mục Cài đặt / Nhóm & Leader, hoặc cấu hình TELEGRAM_BOT_TOKEN trên máy chủ.';

function sanitizeReplyMarkup(raw: unknown): Record<string, unknown> | undefined {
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

async function sendTelegramMessage(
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

async function sendTelegramPhoto(
  chatId: string,
  imageBase64: string,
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

  const parsedImage = parseTelegramImagePayload(imageBase64);
  if (!parsedImage.ok) {
    return { ok: false, configured: true, error: parsedImage.error };
  }

  const imgBuffer = parsedImage.buffer;
  const imgMimeType = parsedImage.mimeType;
  const imgFilename = parsedImage.filename;
  const cleanCaption = safeTruncateTelegramCaption(String(caption || '').trim(), 1024);
  const safeMarkup = sanitizeReplyMarkup(replyMarkup);

  const attemptUpload = async (
    method: 'sendPhoto' | 'sendDocument',
    mode: 'html' | 'plain' | 'short_plain' | 'no_caption'
  ) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const formData = new FormData();
      formData.append('chat_id', cleanChatId);
      const fieldName = method === 'sendPhoto' ? 'photo' : 'document';
      formData.append(fieldName, new Blob([new Uint8Array(imgBuffer)], { type: imgMimeType }), imgFilename);
      let capText = '';
      if (mode === 'html') {
        capText = cleanCaption;
      } else if (mode === 'plain') {
        capText = safeSliceUtf16(stripTelegramHtml(cleanCaption), 1024);
      } else if (mode === 'short_plain') {
        capText = safeSliceUtf16(stripTelegramHtml(cleanCaption), 600);
      }
      if (capText) {
        formData.append('caption', capText);
        if (mode === 'html') {
          formData.append('parse_mode', 'HTML');
        }
      }
      if (safeMarkup) {
        formData.append('reply_markup', JSON.stringify(safeMarkup));
      }

      const telegramEndpoint = `https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`;
      const response = await fetch(telegramEndpoint, {
        method: 'POST',
        signal: controller.signal,
        body: formData,
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: { message_id?: number };
      };
      return { response, data };
    } finally {
      clearTimeout(timer);
    }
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
        await new Promise((r) => setTimeout(r, 800));
        return await attemptUpload(method, mode);
      }
      return first;
    } catch {
      await new Promise((r) => setTimeout(r, 800));
      return await attemptUpload(method, mode);
    }
  };

  try {
    let usedMethod: 'photo' | 'document' = 'photo';
    let lastFailure = classifyTelegramPhotoFailure(200, '');
    let { response, data } = await attemptWithTransientRetry(
      'sendPhoto',
      cleanCaption ? 'html' : 'no_caption'
    );
    lastFailure = classifyTelegramPhotoFailure(
      response.status,
      data?.description,
      data?.parameters?.retry_after
    );

    if (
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

    // If sendPhoto failed due to image dimensions / processing (or non-fatal 400),
    // try sendDocument so members STILL receive the visual CAP table file in Telegram!
    if (
      (!response.ok || !data?.ok) &&
      !lastFailure.fatalPermissionOrRecipient &&
      (lastFailure.shouldFallbackToDocument || response.status === 400)
    ) {
      console.warn(
        '[Telegram sendPhoto] Falling back to sendDocument for CAP table image:',
        data?.description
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
      if ((!response.ok || !data?.ok) && cleanCaption && response.status === 400 && !lastFailure.fatalPermissionOrRecipient) {
        ({ response, data } = await attemptWithTransientRetry('sendDocument', 'plain'));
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
      error: msg.includes('abort') ? 'Kết nối gửi ảnh Telegram API quá thời gian chờ.' : msg,
    };
  }
}



interface SharedGroupDoc {
  id: string;
  name?: string;
  visibility?: string;
  members?: Array<Record<string, any>>;
  campaigns?: Array<Record<string, any>>;
  matrix?: Record<string, any>;
  completions?: Record<string, any>;
  settings?: Record<string, any>;
}

async function fetchSharedGroupDoc(groupId: string): Promise<SharedGroupDoc | null> {
  const cleanId = String(groupId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return null;
  const snap = await getDoc(doc(db, 'groups', cleanId));
  if (!snap.exists()) return null;
  const data = snap.data() as Omit<SharedGroupDoc, 'id'> & { id?: string };
  if (data?.visibility !== 'shared') return null;
  return { ...data, id: data.id || snap.id };
}

async function fetchGroupSavedDistributionForDate(groupId: string, dateStr: string) {
  const histSnap = await getDocs(
    query(collection(db, 'groups', groupId, 'history'), where('groupId', '==', groupId))
  );
  const records = histSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
  return getSavedDistributionForDate(records, dateStr);
}

function getEffectiveRecordForDate(group: SharedGroupDoc, savedRecord: Record<string, any> | null) {
  const members: any[] =
    Array.isArray(savedRecord?.members) && savedRecord.members.length > 0
      ? savedRecord.members.map((m: any) => (group.members || []).find((lm) => lm.id === m.id) || m)
      : group.members || [];
  const campaigns: any[] = sortOffersByPointsDesc(
    Array.isArray(savedRecord?.campaigns) && savedRecord.campaigns.length > 0
      ? savedRecord.campaigns
      : group.campaigns || []
  );
  const matrix: Record<string, Record<string, number>> | null = savedRecord?.matrix
    ? (normalizeMatrix(savedRecord.matrix, campaigns, members) as Record<string, Record<string, number>>)
    : null;
  return { members, campaigns, matrix, hasSavedRecord: Boolean(savedRecord && matrix) };
}

// Scheduled Automated Jobs (Cutoff Nudge + Daily Summary)
interface GroupSchedulerStateData {
  groupId: string;
  lastShiftReminderDate: string;
  lastShiftReminderSentAt: string;
  lastShiftReminderStatus: 'none' | 'sent' | 'failed';
  lastShiftReminderError: string;
  lastCutoffNudgeDate: string;
  lastCutoffNudgeTargetTime: string;
  lastCutoffNudgeSentAt: string;
  lastDailySummaryDate: string;
  lastDailySummaryTargetTime: string;
  lastDailySummarySentAt: string;
  lastDistributionSentDate: string;
  lastDistributionMatrixHash: string;
  lastDistributionSentAt: string;
}

const DEFAULT_SCHEDULER_STATE = (groupId: string): GroupSchedulerStateData => ({
  groupId,
  lastShiftReminderDate: '',
  lastShiftReminderSentAt: '',
  lastShiftReminderStatus: 'none',
  lastShiftReminderError: '',
  lastCutoffNudgeDate: '',
  lastCutoffNudgeTargetTime: '',
  lastCutoffNudgeSentAt: '',
  lastDailySummaryDate: '',
  lastDailySummaryTargetTime: '',
  lastDailySummarySentAt: '',
  lastDistributionSentDate: '',
  lastDistributionMatrixHash: '',
  lastDistributionSentAt: '',
});

function parseSchedulerStateDoc(
  cleanId: string,
  raw: Record<string, unknown> | undefined
): GroupSchedulerStateData {
  const base = DEFAULT_SCHEDULER_STATE(cleanId);
  if (!raw) return base;
  return {
    groupId: cleanId,
    lastShiftReminderDate: typeof raw.lastShiftReminderDate === 'string' ? raw.lastShiftReminderDate : '',
    lastShiftReminderSentAt: typeof raw.lastShiftReminderSentAt === 'string' ? raw.lastShiftReminderSentAt : '',
    lastShiftReminderStatus:
      raw.lastShiftReminderStatus === 'sent' || raw.lastShiftReminderStatus === 'failed'
        ? raw.lastShiftReminderStatus
        : 'none',
    lastShiftReminderError: typeof raw.lastShiftReminderError === 'string' ? raw.lastShiftReminderError : '',
    lastCutoffNudgeDate: typeof raw.lastCutoffNudgeDate === 'string' ? raw.lastCutoffNudgeDate : '',
    lastCutoffNudgeTargetTime:
      typeof raw.lastCutoffNudgeTargetTime === 'string' ? normalizeTimeHHMM(raw.lastCutoffNudgeTargetTime) : '',
    lastCutoffNudgeSentAt: typeof raw.lastCutoffNudgeSentAt === 'string' ? raw.lastCutoffNudgeSentAt : '',
    lastDailySummaryDate: typeof raw.lastDailySummaryDate === 'string' ? raw.lastDailySummaryDate : '',
    lastDailySummaryTargetTime:
      typeof raw.lastDailySummaryTargetTime === 'string' ? normalizeTimeHHMM(raw.lastDailySummaryTargetTime) : '',
    lastDailySummarySentAt: typeof raw.lastDailySummarySentAt === 'string' ? raw.lastDailySummarySentAt : '',
    lastDistributionSentDate: typeof raw.lastDistributionSentDate === 'string' ? raw.lastDistributionSentDate : '',
    lastDistributionMatrixHash: typeof raw.lastDistributionMatrixHash === 'string' ? raw.lastDistributionMatrixHash : '',
    lastDistributionSentAt: typeof raw.lastDistributionSentAt === 'string' ? raw.lastDistributionSentAt : '',
  };
}

async function getGroupSchedulerState(groupId: string): Promise<GroupSchedulerStateData> {
  const cleanId = String(groupId || '').trim();
  const base = DEFAULT_SCHEDULER_STATE(cleanId);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return base;
  try {
    const snap = await getDoc(doc(db, 'groupSchedulerState', cleanId));
    if (!snap.exists()) return base;
    return parseSchedulerStateDoc(cleanId, snap.data() as Record<string, unknown>);
  } catch {
    return base;
  }
}

async function upsertGroupSchedulerState(
  groupId: string,
  patch: Partial<Omit<GroupSchedulerStateData, 'groupId'>>
): Promise<void> {
  const cleanId = String(groupId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
  try {
    const stateRef = doc(db, 'groupSchedulerState', cleanId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(stateRef);
      const current = snap.exists()
        ? parseSchedulerStateDoc(cleanId, snap.data() as Record<string, unknown>)
        : DEFAULT_SCHEDULER_STATE(cleanId);
      const merged: Record<string, unknown> = {
        groupId: cleanId,
        lastShiftReminderDate: (patch.lastShiftReminderDate ?? current.lastShiftReminderDate).slice(0, 10),
        lastShiftReminderSentAt: (patch.lastShiftReminderSentAt ?? current.lastShiftReminderSentAt).slice(0, 40),
        lastShiftReminderStatus: patch.lastShiftReminderStatus ?? current.lastShiftReminderStatus,
        lastShiftReminderError: (patch.lastShiftReminderError ?? current.lastShiftReminderError).slice(0, 300),
        lastCutoffNudgeDate: (patch.lastCutoffNudgeDate ?? current.lastCutoffNudgeDate).slice(0, 10),
        lastCutoffNudgeTargetTime: normalizeTimeHHMM(
          patch.lastCutoffNudgeTargetTime ?? current.lastCutoffNudgeTargetTime
        ),
        lastCutoffNudgeSentAt: (patch.lastCutoffNudgeSentAt ?? current.lastCutoffNudgeSentAt).slice(0, 40),
        lastDailySummaryDate: (patch.lastDailySummaryDate ?? current.lastDailySummaryDate).slice(0, 10),
        lastDailySummaryTargetTime: normalizeTimeHHMM(
          patch.lastDailySummaryTargetTime ?? current.lastDailySummaryTargetTime
        ),
        lastDailySummarySentAt: (patch.lastDailySummarySentAt ?? current.lastDailySummarySentAt).slice(0, 40),
        lastDistributionSentDate: (patch.lastDistributionSentDate ?? current.lastDistributionSentDate).slice(0, 10),
        lastDistributionMatrixHash: (patch.lastDistributionMatrixHash ?? current.lastDistributionMatrixHash).slice(0, 128),
        lastDistributionSentAt: (patch.lastDistributionSentAt ?? current.lastDistributionSentAt).slice(0, 40),
        updatedAt: serverTimestamp(),
      };
      tx.set(stateRef, merged);
    });
    invalidateTelegramStatusCache();
  } catch (err) {
    console.warn(`[Telegram Scheduler] Không lưu được trạng thái scheduler cho ${cleanId}:`, err);
  }
}

async function claimScheduledJobInFirestore(
  groupId: string,
  jobType: 'cutoff' | 'summary',
  params: {
    targetHHMM: string;
    curHour: number;
    curMinute: number;
    dateStr: string;
    catchUpMinutes?: number;
    claimedSentAtLabel: string;
  }
): Promise<{ claimed: boolean; alreadyClaimed: boolean }> {
  const cleanId = String(groupId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) {
    return { claimed: false, alreadyClaimed: false };
  }
  try {
    const stateRef = doc(db, 'groupSchedulerState', cleanId);
    const claimed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(stateRef);
      const current = (
        snap.exists()
          ? parseSchedulerStateDoc(cleanId, snap.data() as Record<string, unknown>)
          : DEFAULT_SCHEDULER_STATE(cleanId)
      ) as PersistedSchedulerState;

      const plan = evaluateSchedulerClaim({
        currentState: current,
        jobType,
        targetHHMM: params.targetHHMM,
        curHour: params.curHour,
        curMinute: params.curMinute,
        dateStr: params.dateStr,
        catchUpMinutes: params.catchUpMinutes ?? 5,
        claimedSentAtLabel: params.claimedSentAtLabel,
      });

      if (!plan.shouldClaim) {
        return false;
      }

      tx.set(stateRef, {
        ...plan.nextState,
        updatedAt: serverTimestamp(),
      });
      return true;
    });
    if (claimed) {
      invalidateTelegramStatusCache();
    }
    return { claimed, alreadyClaimed: !claimed };
  } catch (err) {
    console.warn(`[Telegram Scheduler] Không giữ được khóa gửi tin cho ${cleanId} (${jobType}):`, err);
    // Fail closed so a transient DB error never causes duplicate Telegram messages
    return { claimed: false, alreadyClaimed: false };
  }
}

async function releaseScheduledJobClaimInFirestore(
  groupId: string,
  jobType: 'cutoff' | 'summary',
  dateStr: string,
  targetHHMM: string,
  claimedSentAtLabel: string
): Promise<void> {
  const cleanId = String(groupId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
  try {
    const stateRef = doc(db, 'groupSchedulerState', cleanId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(stateRef);
      if (!snap.exists()) return;
      const current = parseSchedulerStateDoc(
        cleanId,
        snap.data() as Record<string, unknown>
      ) as PersistedSchedulerState;
      const plan = buildReleaseSchedulerClaimState(
        current,
        jobType,
        dateStr,
        targetHHMM,
        claimedSentAtLabel
      );
      if (!plan.shouldRelease) return;
      tx.set(stateRef, {
        ...plan.nextState,
        updatedAt: serverTimestamp(),
      });
    });
    invalidateTelegramStatusCache();
  } catch (err) {
    console.warn(`[Telegram Scheduler] Không hoàn trả được khóa gửi tin cho ${cleanId} (${jobType}):`, err);
  }
}

const SCHEDULE_CATCHUP_MINUTES = 60;
const schedulerFailureCooldown = new Map<string, number>();
const schedulerMemorySentMap = new Map<string, SchedulerMemoryRecord>();
let schedulerRunInFlight = false;
let lastThrottledSchedulerTriggerMs = 0;

function triggerScheduledTelegramJobsThrottled(minIntervalMs = 45_000): void {
  if (IS_TEST) return;
  const now = Date.now();
  if (now - lastThrottledSchedulerTriggerMs < minIntervalMs) return;
  lastThrottledSchedulerTriggerMs = now;
  void runScheduledTelegramJobs();
}

const TELEGRAM_STATUS_CACHE_TTL_MS = 15_000;
let telegramStatusCache: {
  fetchedAtMs: number;
  byGroup: Record<
    string,
    {
      configured: boolean;
      source: string;
      botUsername: string;
      tokenMasked: string;
      encryptedAtRest: boolean;
      decryptError: boolean;
      schedulerState: GroupSchedulerStateData;
    }
  >;
} | null = null;

function invalidateTelegramStatusCache(): void {
  telegramStatusCache = null;
}

async function runScheduledTelegramJobs(): Promise<{
  checkedGroups: number;
  triggeredCount: number;
}> {
  if (IS_TEST || schedulerRunInFlight) {
    return { checkedGroups: 0, triggeredCount: 0 };
  }
  schedulerRunInFlight = true;
  const { dateStr, hour, minute } = getVietnamDateTimeParts(new Date());
  pruneSchedulerMemoryForDate(schedulerMemorySentMap, dateStr);
  let checkedGroups = 0;
  let triggeredCount = 0;

  try {
    const groupsSnap = await getDocs(
      query(collection(db, 'groups'), where('visibility', '==', 'shared'))
    );
    const baseUrl = getAppBaseUrl();

    for (const groupDoc of groupsSnap.docs) {
      const groupData = { ...(groupDoc.data() as Record<string, any>), id: groupDoc.id } as SharedGroupDoc;
      const groupId = groupData.id;
      const groupName = String(groupData.name || groupId);
      const settings = (groupData.settings || {}) as Record<string, any>;
      const groupBaseUrl = getAppBaseUrl(undefined, settings) || baseUrl;
      const telegramEnabled = Boolean(settings.telegramEnabled);
      const chatId = String(settings.telegramChatId || '').trim();

      if (!telegramEnabled || !isValidTelegramChatId(chatId)) {
        continue;
      }

      checkedGroups += 1;

      const due = findDueScheduledJobsForGroup({
        groupId,
        settings,
        curHour: hour,
        curMinute: minute,
        dateStr,
        catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
        memorySentMap: schedulerMemorySentMap,
      });

      if (!due.runCutoffNudge && !due.runDailySummary) {
        continue;
      }

      const [schedState, botCfg] = await Promise.all([
        getGroupSchedulerState(groupId),
        resolveGroupTelegramConfig(groupId, groupName),
      ]);

      if (!botCfg.token) {
        continue;
      }

      const sentTimeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} VN`;
      let cachedSavedRecord: Record<string, any> | null | undefined;
      const loadEffectiveRecord = async () => {
        if (cachedSavedRecord === undefined) {
          cachedSavedRecord = await fetchGroupSavedDistributionForDate(groupId, dateStr);
        }
        return getEffectiveRecordForDate(groupData, cachedSavedRecord ?? null);
      };

      // Job 2: Scheduled Pre-Cutoff Unfinished CAP Nudge
      if (due.runCutoffNudge) {
        const shouldSendNudge = shouldRunScheduledJob({
          targetHHMM: due.nudgeTime,
          curHour: hour,
          curMinute: minute,
          dateStr,
          lastSentDate: schedState.lastCutoffNudgeDate,
          lastSentTargetTime: schedState.lastCutoffNudgeTargetTime,
          catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
        });
        if (!shouldSendNudge) {
          markScheduledJobCompletedInMemory(
            schedulerMemorySentMap,
            groupId,
            'cutoff',
            dateStr,
            due.nudgeTime
          );
        } else {
          const cooldownKey = `nudge:${groupId}:${dateStr}:${due.nudgeTime}`;
          if (Date.now() >= (schedulerFailureCooldown.get(cooldownKey) || 0)) {
            const eff = await loadEffectiveRecord();
            if (eff.hasSavedRecord && eff.matrix) {
              const nudgeText = formatTelegramCutoffNudgeMessage({
                groupId,
                groupName,
                dateStr,
                members: eff.members,
                campaigns: eff.campaigns,
                matrix: eff.matrix,
                completionsForDate: (groupData.completions || {})[dateStr] || {},
                appLink: buildDashboardShareLink(groupBaseUrl, groupId, dateStr),
              });
              const claimedLabel = nudgeText ? sentTimeLabel : `${sentTimeLabel} (đã xong 100%)`;
              const { claimed, alreadyClaimed } = await claimScheduledJobInFirestore(groupId, 'cutoff', {
                targetHHMM: due.nudgeTime,
                curHour: hour,
                curMinute: minute,
                dateStr,
                catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
                claimedSentAtLabel: claimedLabel,
              });
              if (alreadyClaimed || (claimed && !nudgeText)) {
                markScheduledJobCompletedInMemory(
                  schedulerMemorySentMap,
                  groupId,
                  'cutoff',
                  dateStr,
                  due.nudgeTime
                );
              }
              if (claimed && nudgeText) {
                const sendRes = await sendTelegramMessage(chatId, nudgeText, botCfg.token);
                if (sendRes.ok) {
                  triggeredCount += 1;
                  markScheduledJobCompletedInMemory(
                    schedulerMemorySentMap,
                    groupId,
                    'cutoff',
                    dateStr,
                    due.nudgeTime
                  );
                  console.info(
                    `[Telegram Scheduler] Đã gửi nhắc cap chưa xong (hẹn ${due.nudgeTime}, gửi lúc ${sentTimeLabel}) cho ${groupId}.`
                  );
                } else {
                  await releaseScheduledJobClaimInFirestore(
                    groupId,
                    'cutoff',
                    dateStr,
                    due.nudgeTime,
                    claimedLabel
                  );
                  schedulerFailureCooldown.set(cooldownKey, Date.now() + 5 * 60_000);
                }
              }
            }
          }
        }
      }

      // Job 3: Scheduled End-of-Day Summary
      if (due.runDailySummary) {
        const shouldSendSummary = shouldRunScheduledJob({
          targetHHMM: due.summaryTime,
          curHour: hour,
          curMinute: minute,
          dateStr,
          lastSentDate: schedState.lastDailySummaryDate,
          lastSentTargetTime: schedState.lastDailySummaryTargetTime,
          catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
        });
        if (!shouldSendSummary) {
          markScheduledJobCompletedInMemory(
            schedulerMemorySentMap,
            groupId,
            'summary',
            dateStr,
            due.summaryTime
          );
        } else {
          const cooldownKey = `summary:${groupId}:${dateStr}:${due.summaryTime}`;
          if (Date.now() >= (schedulerFailureCooldown.get(cooldownKey) || 0)) {
            const eff = await loadEffectiveRecord();
            if (eff.hasSavedRecord && eff.matrix) {
              const summaryText = formatTelegramDailySummaryMessage({
                groupName,
                dateStr,
                members: eff.members,
                campaigns: eff.campaigns,
                matrix: eff.matrix,
                completionsForDate: (groupData.completions || {})[dateStr] || {},
              });
              if (summaryText) {
                const { claimed, alreadyClaimed } = await claimScheduledJobInFirestore(
                  groupId,
                  'summary',
                  {
                    targetHHMM: due.summaryTime,
                    curHour: hour,
                    curMinute: minute,
                    dateStr,
                    catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
                    claimedSentAtLabel: sentTimeLabel,
                  }
                );
                if (alreadyClaimed) {
                  markScheduledJobCompletedInMemory(
                    schedulerMemorySentMap,
                    groupId,
                    'summary',
                    dateStr,
                    due.summaryTime
                  );
                }
                if (claimed) {
                  const sendRes = await sendTelegramMessage(chatId, summaryText, botCfg.token);
                  if (sendRes.ok) {
                    triggeredCount += 1;
                    markScheduledJobCompletedInMemory(
                      schedulerMemorySentMap,
                      groupId,
                      'summary',
                      dateStr,
                      due.summaryTime
                    );
                    console.info(
                      `[Telegram Scheduler] Đã gửi tổng kết cuối ngày (hẹn ${due.summaryTime}, gửi lúc ${sentTimeLabel}) cho ${groupId}.`
                    );
                  } else {
                    await releaseScheduledJobClaimInFirestore(
                      groupId,
                      'summary',
                      dateStr,
                      due.summaryTime,
                      sentTimeLabel
                    );
                    schedulerFailureCooldown.set(cooldownKey, Date.now() + 5 * 60_000);
                  }
                }
              }
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('[Telegram Scheduler] Lỗi khi chạy tác vụ định kỳ:', err);
  } finally {
    schedulerRunInFlight = false;
  }

  return { checkedGroups, triggeredCount };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  app.get('/healthz', (_req: Request, res: Response) => {
    triggerScheduledTelegramJobsThrottled();
    res.status(200).json({ ok: true, status: 'up' });
  });

  // Auth login: verifies salted SHA-256 credentials against Firestore & sets signed session
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const cleanUser = String(req.body?.username || '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!cleanUser || !password) {
        res.status(400).json({ ok: false, error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' });
        return;
      }

      const clientIp = String(req.ip || 'unknown');
      if (!checkRateLimit(`login:${clientIp}`, 25, 60_000)) {
        res.status(429).json({ ok: false, error: 'Thử đăng nhập quá nhiều lần. Vui lòng đợi 1 phút.' });
        return;
      }

      const lockout = checkUsernameLockout(cleanUser);
      if (lockout.locked) {
        const mins = Math.max(1, Math.ceil(lockout.retryAfterSec / 60));
        res.status(429).json({
          ok: false,
          error: `Tài khoản "${cleanUser}" tạm khóa do nhập sai quá 5 lần. Vui lòng thử lại sau khoảng ${mins} phút.`,
        });
        return;
      }

      const q = query(collection(db, 'groupCredentials'), where('username', '==', cleanUser), limit(5));
      const snap = await getDocs(q);
      if (snap.empty) {
        const failRes = recordUsernameLoginFailure(cleanUser);
        res.status(failRes.locked ? 429 : 401).json({
          ok: false,
          error: failRes.locked
            ? `Nhập sai quá nhiều lần. Tài khoản "${cleanUser}" bị tạm khóa 5 phút.`
            : 'Sai tên đăng nhập hoặc mật khẩu Leader.',
        });
        return;
      }

      const rememberMe = Boolean(req.body?.rememberMe);
      for (const docSnap of snap.docs) {
        const cred = docSnap.data();
        const verified = await verifyPasswordServer(password, cred.salt, cred.passwordHash);
        if (verified.matched) {
          clearUsernameLockout(cleanUser);
          const groupId = String(cred.groupId);
          let effectiveSalt = String(cred.salt);
          let effectiveHash = String(cred.passwordHash);

          if (verified.needsUpgrade) {
            try {
              const upgraded = await hashPasswordScrypt(password);
              await setDoc(
                doc(db, 'groupCredentials', groupId),
                {
                  groupId,
                  username: String(cred.username),
                  displayName: String(cred.displayName || cred.username),
                  salt: upgraded.salt,
                  passwordHash: upgraded.passwordHash,
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
              effectiveSalt = upgraded.salt;
              effectiveHash = upgraded.passwordHash;
            } catch (upgradeErr) {
              console.warn('[API /api/auth/login] Password upgrade skipped:', upgradeErr);
            }
          }

          const ver = computeCredentialVersion(groupId, effectiveSalt, effectiveHash, SESSION_SECRET);
          credVersionCache.set(groupId, { ver, fetchedAtMs: Date.now() });
          const baseSession = {
            username: String(cred.username),
            displayName: String(cred.displayName || cred.username),
            groupId,
          };
          const { token, exp } = signSessionToken({ ...baseSession, ver, rm: rememberMe });
          setSessionCookie(req, res, token, rememberMe);
          res.json({
            ok: true,
            session: { ...baseSession, rememberMe, expiresAt: exp },
            token,
          });
          return;
        }
      }

      const failRes = recordUsernameLoginFailure(cleanUser);
      if (failRes.locked) {
        res.status(429).json({
          ok: false,
          error: `Nhập sai quá 5 lần. Tài khoản "${cleanUser}" bị tạm khóa 5 phút để bảo vệ.`,
        });
        return;
      }
      const hint =
        failRes.attemptsLeft <= 2
          ? ` (Còn ${failRes.attemptsLeft} lần thử trước khi tạm khóa 5 phút)`
          : '';
      res.status(401).json({ ok: false, error: `Sai tên đăng nhập hoặc mật khẩu Leader.${hint}` });
    } catch (err) {
      console.error('[API /api/auth/login] Error:', err);
      res.status(500).json({ ok: false, error: 'Lỗi máy chủ khi xác thực Leader.' });
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/session', async (req: Request, res: Response) => {
    const auth = await getAuthenticatedSessionWithRawToken(req, { requireCsrfCheck: false });
    if (!auth) {
      const cookies = parseCookies(req.headers.cookie);
      if (cookies[SESSION_COOKIE_NAME]) {
        clearSessionCookie(req, res);
      }
      res.json({
        ok: true,
        authenticated: false,
        groupId: null,
        username: null,
        displayName: null,
        rememberMe: false,
        expiresAt: null,
      });
      return;
    }

    const allowTokenHydration = hasValidSameOriginOrAjaxHeader(req);
    let responseToken = auth.rawToken;
    let responseExp = auth.session.exp;

    if (allowTokenHydration && shouldRenewSessionToken(auth.session)) {
      const renewed = signSessionToken({
        groupId: auth.session.groupId,
        username: auth.session.username,
        displayName: auth.session.displayName,
        ver: auth.session.ver,
        rm: auth.session.rm,
      });
      responseToken = renewed.token;
      responseExp = renewed.exp;
      setSessionCookie(req, res, renewed.token, auth.session.rm);
    }

    res.json({
      ok: true,
      authenticated: true,
      groupId: auth.session.groupId,
      username: auth.session.username,
      displayName: auth.session.displayName,
      rememberMe: auth.session.rm,
      expiresAt: responseExp,
      ...(allowTokenHydration ? { token: responseToken } : {}),
    });
  });

  app.get('/api/telegram/status', async (req: Request, res: Response) => {
    triggerScheduledTelegramJobsThrottled();

    const { dateStr, hour, minute } = getVietnamDateTimeParts(new Date());
    const requestedGroupId = String(req.query?.groupId || '').trim();
    const defaultConfigured = Boolean(getGlobalTelegramBotToken());
    const encCfg = resolveTelegramEncryptionConfig();
    const encryptionEnvConfigured = Boolean(encCfg.primaryKey);
    const cronSecretConfigured = Boolean(String(process.env.CRON_SECRET || '').trim());

    let byGroup: Record<
      string,
      {
        configured: boolean;
        source: string;
        botUsername: string;
        tokenMasked: string;
        encryptedAtRest: boolean;
        decryptError: boolean;
        schedulerState: GroupSchedulerStateData;
      }
    > = {};

    const nowMs = Date.now();
    if (telegramStatusCache && nowMs - telegramStatusCache.fetchedAtMs < TELEGRAM_STATUS_CACHE_TTL_MS) {
      byGroup = telegramStatusCache.byGroup;
    } else {
      try {
        const groupsSnap = await getDocs(
          query(collection(db, 'groups'), where('visibility', '==', 'shared'))
        );
        await Promise.all(
          groupsSnap.docs.map(async (gDoc) => {
            const data = gDoc.data();
            const gid = String(data.id || gDoc.id);
            const gName = String(data.name || gid);
            const [resolved, schedState] = await Promise.all([
              resolveGroupTelegramConfig(gid, gName),
              getGroupSchedulerState(gid),
            ]);
            byGroup[gid] = {
              configured: resolved.configured,
              source: String(resolved.source || 'none'),
              botUsername: resolved.botUsername || '',
              tokenMasked: resolved.tokenMasked,
              encryptedAtRest: resolved.encryptedAtRest,
              decryptError: resolved.decryptError,
              schedulerState: schedState,
            };
          })
        );
        telegramStatusCache = { fetchedAtMs: nowMs, byGroup };
      } catch {
        // ignore transient status lookup errors
      }
    }

    let botHealth: BotHealthEntry['health'] | null = null;
    if (req.query?.checkHealth === '1' && requestedGroupId && isValidFirestoreId(requestedGroupId)) {
      try {
        const gDoc = await fetchSharedGroupDoc(requestedGroupId);
        if (gDoc) {
          const chatId = String(gDoc.settings?.telegramChatId || '').trim();
          botHealth = await checkGroupTelegramBotHealth(requestedGroupId, gDoc.name || requestedGroupId, chatId);
        }
      } catch {
        // ignore transient health check error
      }
    }

    const activeStatus = requestedGroupId ? byGroup[requestedGroupId] : null;
    res.json({
      ok: true,
      configured: activeStatus ? activeStatus.configured : defaultConfigured,
      defaultConfigured,
      encryptionEnvConfigured,
      encryptionKeySource: encCfg.source,
      encryptionKeyFingerprint: encCfg.fingerprint,
      sessionSecretPersistent: SESSION_SECRET_INFO.persistent,
      sessionSecretSource: SESSION_SECRET_INFO.source,
      cronSecretConfigured,
      botHealth,
      publicBaseUrl: getAppBaseUrl(req),
      byGroup,
      serverDateVN: dateStr,
      serverTimeVN: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      serverNowMs: Date.now(),
    });
  });

  app.all('/api/telegram/cron', async (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method not allowed.' });
      return;
    }
    const cronSecret = String(process.env.CRON_SECRET || '').trim();
    if (cronSecret) {
      const provided = String(
        req.headers['x-cron-secret'] || req.query?.secret || req.headers.authorization?.replace(/^Bearer\s+/i, '') || ''
      ).trim();
      if (provided !== cronSecret) {
        res.status(401).json({ ok: false, error: 'Unauthorized cron trigger.' });
        return;
      }
    }
    if (!checkRateLimit('tg-cron-global', 12, 60_000)) {
      res.status(429).json({ ok: false, error: 'Rate limit exceeded.' });
      return;
    }
    const summary = await runScheduledTelegramJobs();
    const { dateStr, hour, minute } = getVietnamDateTimeParts(new Date());
    res.json({
      ok: true,
      serverDateVN: dateStr,
      serverTimeVN: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      ...summary,
    });
  });

  app.post('/api/telegram/cron-run', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || '').trim();
    const authCheck = assertGroupOneLeaderSession(
      session,
      'Chỉ Leader Nhóm 1 mới có quyền chạy kiểm tra Cron chống ngủ server.'
    );
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (groupId && groupId !== 'group-1') {
      res.status(403).json({
        ok: false,
        error: 'Chỉ Leader Nhóm 1 mới có quyền chạy kiểm tra Cron chống ngủ server.',
      });
      return;
    }
    if (!checkRateLimit(`tg-cron-manual:${authCheck.groupId}`, 6, 60_000)) {
      res.status(429).json({
        ok: false,
        error: 'Kiểm tra lịch gửi quá nhanh. Vui lòng đợi một lát.',
      });
      return;
    }
    const summary = await runScheduledTelegramJobs();
    const { dateStr, hour, minute } = getVietnamDateTimeParts(new Date());
    invalidateTelegramStatusCache();
    res.json({
      ok: true,
      serverDateVN: dateStr,
      serverTimeVN: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      ...summary,
    });
  });

  app.post('/api/telegram/bot-token', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || '').trim();
    const rawToken = String(req.body?.botToken || '').trim();

    if (!session) {
      res.status(401).json({
        ok: false,
        error: 'Phiên xác thực Telegram chưa kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại Leader.',
      });
      return;
    }

    if (!groupId || session.groupId !== groupId) {
      res.status(403).json({
        ok: false,
        error: 'Chỉ Leader của nhóm này mới được cài đặt Bot Token riêng.',
      });
      return;
    }

    if (!checkRateLimit(`tg-token:${groupId}`, 12, 60_000)) {
      res.status(429).json({
        ok: false,
        error: 'Thao tác lưu Bot Token quá nhanh. Vui lòng đợi một lát.',
      });
      return;
    }

    const groupDoc = await fetchSharedGroupDoc(groupId);
    if (!groupDoc) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy nhóm.' });
      return;
    }

    const verified = await verifyTelegramBotTokenWithTelegram(rawToken);
    if (!verified.ok) {
      res.status(400).json({ ok: false, error: verified.error || 'Bot Token không hợp lệ.' });
      return;
    }

    try {
      const stored = encryptBotTokenForStorage(rawToken);
      const tokenMasked = maskTelegramBotToken(rawToken);
      await setDoc(doc(db, 'groupTelegramBots', groupId), {
        groupId,
        botToken: stored.value,
        botUsername: verified.username,
        tokenMasked,
        encrypted: stored.encrypted,
        updatedAt: serverTimestamp(),
      });
      botHealthCache.clear();
      invalidateTelegramStatusCache();
      const schedulerState = await getGroupSchedulerState(groupId);
      void writeAuditLogEntry({
        groupId,
        actorUsername: session.username,
        actorDisplayName: session.displayName,
        action: 'bot_token_update',
        summary: `Cập nhật Bot Token riêng (@${verified.username || 'bot'})`,
      });

      res.json({
        ok: true,
        botUsername: verified.username,
        tokenMasked,
        encryptedAtRest: stored.encrypted,
        groupStatus: {
          configured: true,
          source: 'custom',
          botUsername: verified.username,
          tokenMasked,
          encryptedAtRest: stored.encrypted,
          decryptError: false,
          schedulerState,
        },
      });
    } catch (err) {
      console.error('[API /api/telegram/bot-token POST] Error:', err);
      res.status(500).json({
        ok: false,
        error: 'Không thể lưu Bot Token vào cơ sở dữ liệu. Vui lòng thử lại.',
      });
    }
  });

  app.delete('/api/telegram/bot-token', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || req.query?.groupId || '').trim();

    if (!session) {
      res.status(401).json({
        ok: false,
        error: 'Phiên xác thực Telegram chưa kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại Leader.',
      });
      return;
    }

    if (!groupId || session.groupId !== groupId) {
      res.status(403).json({
        ok: false,
        error: 'Chỉ Leader của nhóm này mới được xóa Bot Token riêng.',
      });
      return;
    }

    if (!checkRateLimit(`tg-token:${groupId}`, 12, 60_000)) {
      res.status(429).json({
        ok: false,
        error: 'Thao tác quá nhanh. Vui lòng đợi một lát.',
      });
      return;
    }

    const groupDoc = await fetchSharedGroupDoc(groupId);
    if (!groupDoc) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy nhóm.' });
      return;
    }

    try {
      await deleteDoc(doc(db, 'groupTelegramBots', groupId));
      botHealthCache.clear();
      invalidateTelegramStatusCache();
      const [fallbackStatus, schedulerState] = await Promise.all([
        resolveGroupTelegramConfig(groupId, groupDoc.name || groupId),
        getGroupSchedulerState(groupId),
      ]);
      void writeAuditLogEntry({
        groupId,
        actorUsername: session.username,
        actorDisplayName: session.displayName,
        action: 'bot_token_update',
        summary: 'Xóa Bot Token riêng, chuyển về Bot mặc định của máy chủ',
      });
      res.json({
        ok: true,
        groupStatus: {
          configured: fallbackStatus.configured,
          source: String(fallbackStatus.source || 'none'),
          botUsername: fallbackStatus.botUsername,
          tokenMasked: fallbackStatus.tokenMasked,
          encryptedAtRest: fallbackStatus.encryptedAtRest,
          decryptError: fallbackStatus.decryptError,
          schedulerState,
        },
      });
    } catch (err) {
      console.error('[API /api/telegram/bot-token DELETE] Error:', err);
      res.status(500).json({
        ok: false,
        error: 'Không thể xóa Bot Token riêng của nhóm.',
      });
    }
  });

  app.post('/api/telegram/test', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || '').trim();
    const chatId = String(req.body?.chatId || '').trim();
    const draftBotToken = String(req.body?.botToken || '').trim();

    if (!session) {
      res.status(401).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Phiên xác thực Telegram chưa kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại Leader.',
      });
      return;
    }

    if (!groupId || session.groupId !== groupId) {
      res.status(403).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Bạn cần đăng nhập quyền Leader đúng của nhóm này để gửi thử tin nhắn.',
      });
      return;
    }

    if (!checkRateLimit(`tg-test:${groupId}`, 10, 60_000)) {
      res.status(429).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Gửi thử quá nhanh. Vui lòng đợi vài giây.',
      });
      return;
    }

    if (!isValidTelegramChatId(chatId)) {
      res.status(400).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Telegram Group Chat ID không hợp lệ (ví dụ: -1001234567890).',
      });
      return;
    }

    if (draftBotToken && !isValidTelegramBotToken(draftBotToken)) {
      res.status(400).json({
        ok: false,
        configured: false,
        error: 'Bot Token bạn đang nhập chưa đúng định dạng @BotFather (vd: 123456789:AAH...).',
      });
      return;
    }

    const groupDoc = await fetchSharedGroupDoc(groupId);
    if (!groupDoc) {
      res.status(404).json({ ok: false, configured: false, error: 'Không tìm thấy nhóm.' });
      return;
    }

    const botCfg = draftBotToken
      ? { token: draftBotToken, configured: true }
      : await resolveGroupTelegramConfig(groupId, groupDoc.name || groupId);

    if (!botCfg.token) {
      res.status(200).json({
        ok: false,
        configured: false,
        error: MISSING_TOKEN_ERROR,
      });
      return;
    }

    const { dateStr } = getVietnamDateTimeParts(new Date());
    const groupSettings = (groupDoc.settings || {}) as Record<string, unknown>;
    const appLink = buildDashboardShareLink(getAppBaseUrl(req, groupSettings), groupId, dateStr);
    const customTemplates =
      (groupSettings.telegramTemplates as Record<string, unknown> | undefined) || {};
    const testText = formatTelegramTestMessage({
      groupId,
      groupName: String(groupDoc.name || groupId),
      dateStr,
      appLink,
      customTemplate:
        typeof customTemplates.testMessage === 'string' ? customTemplates.testMessage : '',
    });

    const result = await sendTelegramMessage(chatId, testText, botCfg.token);
    res.status(result.ok || !result.configured ? 200 : 400).json(result);
  });

  app.post('/api/telegram/send', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || '').trim();
    const messageText = String(req.body?.message || '').trim();
    const replyMarkup = req.body?.replyMarkup;

    if (!session) {
      res.status(401).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Phiên xác thực Telegram chưa kích hoạt. Vui lòng đăng nhập lại Leader.',
      });
      return;
    }

    if (!groupId || session.groupId !== groupId) {
      res.status(403).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Chỉ Leader của nhóm này mới được gửi thông báo Telegram.',
      });
      return;
    }

    if (!checkRateLimit(`tg-send:${groupId}`, 20, 60_000)) {
      res.status(429).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Gửi thông báo quá nhanh. Vui lòng đợi một lát.',
      });
      return;
    }

    const groupDoc = await fetchSharedGroupDoc(groupId);
    if (!groupDoc) {
      res.status(404).json({ ok: false, configured: false, error: 'Không tìm thấy nhóm.' });
      return;
    }

    const botCfg = await resolveGroupTelegramConfig(groupId, groupDoc.name || groupId);
    const settings = (groupDoc.settings || {}) as Record<string, unknown>;
    const chatId = String(settings.telegramChatId || '').trim();
    if (!settings.telegramEnabled || !isValidTelegramChatId(chatId)) {
      res.status(400).json({
        ok: false,
        configured: botCfg.configured,
        error: 'Nhóm này chưa bật hoặc chưa lưu Telegram Group Chat ID hợp lệ.',
      });
      return;
    }

    const distributionDate = String(req.body?.distributionDate || '').trim();
    const matrixHash = String(req.body?.matrixHash || '').trim();
    const result = await sendTelegramMessage(chatId, messageText, botCfg.token, replyMarkup);
    if (result.ok && /^\d{4}-\d{2}-\d{2}$/.test(distributionDate) && matrixHash) {
      await upsertGroupSchedulerState(groupId, {
        lastDistributionSentDate: distributionDate,
        lastDistributionMatrixHash: matrixHash.slice(0, 128),
        lastDistributionSentAt: new Date().toISOString().slice(0, 40),
      });
    }
    res.status(result.ok || !result.configured ? 200 : 400).json(result);
  });

  app.post('/api/telegram/send-photo', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || '').trim();
    const imageBase64 = String(req.body?.imageBase64 || '');
    const caption = String(req.body?.caption || '').trim();
    const replyMarkup = req.body?.replyMarkup;

    if (!session) {
      res.status(401).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Phiên xác thực Telegram chưa kích hoạt. Vui lòng đăng nhập lại Leader.',
      });
      return;
    }

    if (!groupId || session.groupId !== groupId) {
      res.status(403).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Chỉ Leader của nhóm này mới được gửi ảnh bảng cap Telegram.',
      });
      return;
    }

    if (!checkRateLimit(`tg-photo:${groupId}`, 15, 60_000)) {
      res.status(429).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Gửi ảnh thông báo quá nhanh. Vui lòng đợi một lát.',
      });
      return;
    }

    const groupDoc = await fetchSharedGroupDoc(groupId);
    if (!groupDoc) {
      res.status(404).json({ ok: false, configured: false, error: 'Không tìm thấy nhóm.' });
      return;
    }

    const botCfg = await resolveGroupTelegramConfig(groupId, groupDoc.name || groupId);
    const settings = (groupDoc.settings || {}) as Record<string, unknown>;
    const chatId = String(settings.telegramChatId || '').trim();
    if (!settings.telegramEnabled || !isValidTelegramChatId(chatId)) {
      res.status(400).json({
        ok: false,
        configured: botCfg.configured,
        error: 'Nhóm này chưa bật hoặc chưa lưu Telegram Group Chat ID hợp lệ.',
      });
      return;
    }

    const distributionDate = String(req.body?.distributionDate || '').trim();
    const matrixHash = String(req.body?.matrixHash || '').trim();
    const result = await sendTelegramPhoto(chatId, imageBase64, caption, botCfg.token, replyMarkup);
    if (result.ok && /^\d{4}-\d{2}-\d{2}$/.test(distributionDate) && matrixHash) {
      await upsertGroupSchedulerState(groupId, {
        lastDistributionSentDate: distributionDate,
        lastDistributionMatrixHash: matrixHash.slice(0, 128),
        lastDistributionSentAt: new Date().toISOString().slice(0, 40),
      });
    }
    if (result.ok) {
      void writeAuditLogEntry({
        groupId,
        actorUsername: session.username,
        actorDisplayName: session.displayName,
        action: 'telegram_send',
        summary: distributionDate
          ? `Gửi ảnh bảng chia cap ngày ${distributionDate} lên Telegram`
          : 'Gửi ảnh bảng chia cap lên Telegram',
        targetDate: /^\d{4}-\d{2}-\d{2}$/.test(distributionDate) ? distributionDate : '',
      });
    }
    res.status(result.ok || !result.configured ? 200 : 400).json(result);
  });

  app.post('/api/sheets/fetch-public', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || '').trim();
    const spreadsheetId = String(req.body?.spreadsheetId || '').trim();
    const gid = req.body?.gid ?? null;

    if (!session) {
      res.status(401).json({
        ok: false,
        error: 'Phiên đăng nhập Leader trên máy chủ đã hết hạn. Vui lòng xác nhận lại mật khẩu Leader.',
      });
      return;
    }
    if (!groupId || session.groupId !== groupId) {
      res.status(403).json({
        ok: false,
        error: 'Chỉ Leader của nhóm này mới được tải lịch từ Google Sheets.',
      });
      return;
    }
    if (!checkRateLimit(`sheets-public:${groupId}`, 20, 60_000)) {
      res.status(429).json({
        ok: false,
        error: 'Tải Google Sheets quá nhanh. Vui lòng đợi ít giây rồi thử lại.',
      });
      return;
    }
    if (!isValidGoogleSpreadsheetId(spreadsheetId) || !isValidGoogleSheetGid(gid)) {
      res.status(400).json({
        ok: false,
        error: 'Link hoặc ID Google Sheets không hợp lệ.',
      });
      return;
    }

    const result = await fetchPublicGoogleSpreadsheet(spreadsheetId, gid);
    if (!result.ok) {
      res.status(result.needsAccess ? 403 : 400).json(result);
      return;
    }
    res.json(result);
  });

  // Leader-authenticated Firestore write gateway endpoints
  app.get('/api/leader/check-username', async (req: Request, res: Response) => {
    const rawUser = String(req.query?.username || '').trim();
    const excludeGroupId = String(req.query?.excludeGroupId || '').trim();
    const cleanUser = sanitizeUsername(rawUser);
    if (!cleanUser) {
      res.status(400).json({ ok: false, taken: false, error: 'Tên đăng nhập không hợp lệ.' });
      return;
    }
    try {
      const q = query(collection(db, 'groupCredentials'), where('username', '==', cleanUser), limit(5));
      const snap = await getDocs(q);
      const taken = snap.docs.some((d) => d.id !== excludeGroupId);
      res.json({ ok: true, taken });
    } catch (err) {
      console.error('[API /api/leader/check-username] Error:', err);
      res.status(500).json({ ok: false, taken: false, error: 'Không thể kiểm tra tên đăng nhập.' });
    }
  });

  app.post('/api/leader/groups', async (req: Request, res: Response) => {
    const clientIp = String(req.ip || 'unknown');
    if (!checkRateLimit(`leader-create-group:${clientIp}`, 12, 60_000)) {
      res.status(429).json({ ok: false, error: 'Thao tác tạo nhóm quá nhanh. Vui lòng đợi một lát.' });
      return;
    }
    const groupObj = req.body?.group;
    const plainPassword = String(req.body?.leaderPassword ?? '');
    if (!groupObj || typeof groupObj !== 'object') {
      res.status(400).json({ ok: false, error: 'Thiếu dữ liệu nhóm mới.' });
      return;
    }
    if (plainPassword.length < 6 || plainPassword.length > 128) {
      res.status(400).json({ ok: false, error: 'Mật khẩu Leader cần từ 6 đến 128 ký tự.' });
      return;
    }

    const groupId = sanitizeId(groupObj.id, 'group');
    let inheritedPublicAppUrl = '';
    if (groupId !== 'group-1') {
      try {
        const groupOneSnap = await getDoc(doc(db, 'groups', 'group-1'));
        if (groupOneSnap.exists()) {
          const g1Url = groupOneSnap.data()?.settings?.publicAppUrl;
          if (typeof g1Url === 'string' && g1Url.trim()) {
            inheritedPublicAppUrl = g1Url.trim();
          }
        }
      } catch {
        // fallback to default if group-1 read fails
      }
    }
    const groupPayload = buildGroupFirestorePayloadWithTimestamp(
      {
        ...groupObj,
        id: groupId,
        settings: inheritedPublicAppUrl
          ? { ...(groupObj.settings || {}), publicAppUrl: inheritedPublicAppUrl }
          : groupObj.settings,
      },
      true,
      serverTimestamp()
    );

    try {
      const existingSnap = await getDocs(
        query(collection(db, 'groupCredentials'), where('username', '==', groupPayload.leaderUsername), limit(5))
      );
      if (!existingSnap.empty) {
        res.status(409).json({
          ok: false,
          error: `Tài khoản "${groupPayload.leaderUsername}" đã tồn tại. Vui lòng chọn tên đăng nhập khác.`,
        });
        return;
      }

      const { salt, passwordHash } = await hashPasswordScrypt(plainPassword);
      const credPayload = {
        groupId,
        username: groupPayload.leaderUsername,
        displayName: groupPayload.leaderDisplayName,
        salt,
        passwordHash,
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'groups', groupId), groupPayload);
      batch.set(doc(db, 'groupCredentials', groupId), credPayload);
      await batch.commit();

      const rememberMe = Boolean(req.body?.rememberMe);
      const ver = computeCredentialVersion(groupId, salt, passwordHash, SESSION_SECRET);
      credVersionCache.set(groupId, { ver, fetchedAtMs: Date.now() });
      const sessionPayload = {
        groupId,
        username: groupPayload.leaderUsername,
        displayName: groupPayload.leaderDisplayName,
      };
      const { token, exp } = signSessionToken({ ...sessionPayload, ver, rm: rememberMe });
      setSessionCookie(req, res, token, rememberMe);
      invalidateTelegramStatusCache();
      void writeAuditLogEntry({
        groupId,
        actorUsername: groupPayload.leaderUsername,
        actorDisplayName: groupPayload.leaderDisplayName,
        action: 'group_update',
        summary: `Tạo nhóm "${groupPayload.name}" và tài khoản Leader "${groupPayload.leaderUsername}"`,
      });

      res.json({
        ok: true,
        groupId,
        leaderAccount: {
          username: groupPayload.leaderUsername,
          displayName: groupPayload.leaderDisplayName,
        },
        session: { ...sessionPayload, rememberMe, expiresAt: exp },
        token,
      });
    } catch (err) {
      console.error('[API /api/leader/groups POST] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể tạo nhóm mới trên cơ sở dữ liệu.' });
    }
  });

  app.patch('/api/leader/groups/:groupId', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const targetGroupId = String(req.params?.groupId || '').trim();
    const authCheck = assertLeaderSessionForGroup(session, targetGroupId);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    if (!checkRateLimit(`leader-update:${targetGroupId}`, 80, 60_000)) {
      res.status(429).json({ ok: false, error: 'Thao tác lưu dữ liệu quá nhanh. Vui lòng đợi ít giây.' });
      return;
    }

    const nextGroupObj = req.body?.group;
    const newPlainPassword = String(req.body?.newPassword ?? '');
    const options = (req.body?.options && typeof req.body.options === 'object' ? req.body.options : {}) as Record<string, unknown>;
    if (!nextGroupObj || typeof nextGroupObj !== 'object') {
      res.status(400).json({ ok: false, error: 'Thiếu dữ liệu cập nhật nhóm.' });
      return;
    }
    if (newPlainPassword && (newPlainPassword.length < 6 || newPlainPassword.length > 128)) {
      res.status(400).json({ ok: false, error: 'Mật khẩu mới cần từ 6 đến 128 ký tự.' });
      return;
    }

    const shouldSyncCredentials = Boolean(newPlainPassword) || Boolean(options.syncLeaderCredentials);
    let conflictLatestMs = 0;
    try {
      let nextSession: {
        groupId: string;
        username: string;
        displayName: string;
        ver: string;
      } | null = null;
      let nextToken = '';

      if (shouldSyncCredentials) {
        const candidateUsername = sanitizeUsername(
          nextGroupObj?.leaderAccount?.username || nextGroupObj?.leaderUsername || session!.username
        );
        const dupSnap = await getDocs(
          query(collection(db, 'groupCredentials'), where('username', '==', candidateUsername), limit(5))
        );
        if (dupSnap.docs.some((d) => d.id !== targetGroupId)) {
          res.status(409).json({
            ok: false,
            error: `Tài khoản "${candidateUsername}" đã thuộc về nhóm khác.`,
          });
          return;
        }
      }

      const newHashed = newPlainPassword ? await hashPasswordScrypt(newPlainPassword) : null;
      const groupRef = doc(db, 'groups', targetGroupId);
      const credRef = doc(db, 'groupCredentials', targetGroupId);
      const clientTabId = String(options.clientTabId || '').trim().slice(0, 64);
      const expectedUpdatedAtMs = Number(options.expectedUpdatedAtMs) || 0;
      const enforceConflictCheck = false;
      const forceOverwrite = true;

      await runTransaction(db, async (tx) => {
        const latestSnap = await tx.get(groupRef);
        if (!latestSnap.exists()) {
          throw new Error('NOT_FOUND');
        }
        const existingCredSnap = shouldSyncCredentials ? await tx.get(credRef) : null;
        const latestData = latestSnap.data() as Record<string, any>;
        const latestUpdatedAtMs = Number(latestData.updatedAt?.toMillis?.() || 0);
        const lastMeta = lastMutationClientByGroup.get(targetGroupId);
        const conflictCheck = evaluateVersionConflict({
          expectedUpdatedAtMs,
          latestUpdatedAtMs,
          clientTabId,
          lastClientTabId: lastMeta?.clientTabId,
          lastMutationAtMs: lastMeta?.updatedAtMs,
          enforceConflictCheck,
          forceOverwrite,
        });
        if (conflictCheck.conflict) {
          conflictLatestMs = conflictCheck.latestUpdatedAtMs;
          throw new Error('VERSION_CONFLICT');
        }

        const mergedPayload = buildMergedGroupUpdatePayload({
          groupId: targetGroupId,
          latestData,
          nextGroupObj,
          options: {
            preserveLatestMembers: Boolean(options.preserveLatestMembers),
            preserveLatestWorkspace: Boolean(options.preserveLatestWorkspace),
            preserveLatestCompletions: options.preserveLatestCompletions !== false,
          },
          timestampSentinel: serverTimestamp(),
        });

        tx.update(groupRef, mergedPayload);

        if (shouldSyncCredentials) {
          const existingCred = existingCredSnap?.exists() ? existingCredSnap.data() : null;
          const salt = newHashed?.salt || existingCred?.salt;
          const passwordHash = newHashed?.passwordHash || existingCred?.passwordHash;
          if (salt && passwordHash) {
            tx.set(credRef, {
              groupId: targetGroupId,
              username: mergedPayload.leaderUsername,
              displayName: mergedPayload.leaderDisplayName,
              salt,
              passwordHash,
              updatedAt: serverTimestamp(),
            });
            nextSession = {
              groupId: targetGroupId,
              username: mergedPayload.leaderUsername,
              displayName: mergedPayload.leaderDisplayName,
              ver: computeCredentialVersion(targetGroupId, salt, passwordHash, SESSION_SECRET),
            };
          }
        }
      });

      const committedAtMs = Date.now();
      if (clientTabId) {
        lastMutationClientByGroup.set(targetGroupId, {
          clientTabId,
          updatedAtMs: committedAtMs,
        });
      }

      const syncedSession = nextSession as {
        groupId: string;
        username: string;
        displayName: string;
        ver: string;
      } | null;
      let nextSessionWithExp: {
        groupId: string;
        username: string;
        displayName: string;
        rememberMe: boolean;
        expiresAt: number;
      } | null = null;
      if (syncedSession) {
        invalidateCredVersionCache(targetGroupId);
        credVersionCache.set(targetGroupId, { ver: syncedSession.ver, fetchedAtMs: committedAtMs });
        const rememberMe = Boolean(session?.rm);
        const signed = signSessionToken({ ...syncedSession, rm: rememberMe });
        nextToken = signed.token;
        nextSessionWithExp = {
          groupId: syncedSession.groupId,
          username: syncedSession.username,
          displayName: syncedSession.displayName,
          rememberMe,
          expiresAt: signed.exp,
        };
        setSessionCookie(req, res, nextToken, rememberMe);
      }
      botHealthCache.clear();
      invalidateTelegramStatusCache();

      if (options.auditAction || options.auditSummary) {
        void writeAuditLogEntry({
          groupId: targetGroupId,
          actorUsername: session!.username,
          actorDisplayName: session!.displayName,
          action: String(options.auditAction || 'group_update'),
          summary: String(options.auditSummary || 'Cập nhật dữ liệu nhóm'),
          targetDate: typeof options.auditDate === 'string' ? options.auditDate : '',
        });
      }

      res.json({
        ok: true,
        updatedAtMs: committedAtMs,
        ...(nextSessionWithExp ? { session: nextSessionWithExp, token: nextToken } : {}),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ ok: false, error: `Không tìm thấy nhóm ${targetGroupId}.` });
        return;
      }
      if (err instanceof Error && err.message === 'VERSION_CONFLICT') {
        res.status(409).json({
          ok: false,
          code: 'VERSION_CONFLICT',
          latestUpdatedAtMs: conflictLatestMs,
          error:
            'Dữ liệu nhóm vừa được cập nhật từ thiết bị hoặc tab khác. Vui lòng chọn tải bản mới hoặc ghi đè.',
        });
        return;
      }
      console.error('[API /api/leader/groups PATCH] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể đồng bộ thay đổi lên máy chủ.' });
    }
  });

  app.post('/api/leader/public-app-url/sync', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const authCheck = assertGroupOneLeaderSession(
      session,
      'Chỉ Leader Nhóm 1 mới có quyền chỉnh sửa và đồng bộ link web công khai cho các nhóm.'
    );
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (!checkRateLimit('leader-sync-public-url', 20, 60_000)) {
      res.status(429).json({ ok: false, error: 'Thao tác đồng bộ quá nhanh. Vui lòng đợi ít giây.' });
      return;
    }

    const resolved = resolvePublicAppUrlForSync(req.body?.publicAppUrl);
    if (!resolved.ok) {
      res.status(400).json({ ok: false, error: resolved.error });
      return;
    }

    try {
      const groupsSnap = await getDocs(collection(db, 'groups'));
      const batch = writeBatch(db);
      let updatedCount = 0;
      groupsSnap.docs.forEach((d) => {
        const data = d.data() as Record<string, any>;
        const nextSettings = sanitizeSettings({
          ...(data.settings || {}),
          publicAppUrl: resolved.url,
        });
        batch.update(doc(db, 'groups', d.id), {
          settings: nextSettings,
          updatedAt: serverTimestamp(),
        });
        updatedCount += 1;
      });
      await batch.commit();
      invalidateTelegramStatusCache();
      res.json({ ok: true, publicAppUrl: resolved.url, updatedCount });
    } catch (err) {
      console.error('[API /api/leader/public-app-url/sync POST] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể đồng bộ link web công khai sang các nhóm.' });
    }
  });

  app.delete('/api/leader/groups/:groupId', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const targetGroupId = String(req.params?.groupId || '').trim();
    const authCheck = assertLeaderSessionForGroup(session, targetGroupId);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (!isValidFirestoreId(targetGroupId)) {
      res.status(400).json({ ok: false, error: 'Mã nhóm không hợp lệ.' });
      return;
    }
    if (targetGroupId === 'group-1') {
      res.status(400).json({ ok: false, error: 'Không thể xóa nhóm mặc định.' });
      return;
    }
    if (!checkRateLimit(`leader-delete:${targetGroupId}`, 10, 60_000)) {
      res.status(429).json({ ok: false, error: 'Thao tác quá nhanh. Vui lòng đợi một lát.' });
      return;
    }

    try {
      const BATCH_LIMIT = 400;
      const historySnap = await getDocs(
        query(collection(db, 'groups', targetGroupId, 'history'), where('groupId', '==', targetGroupId))
      );
      const historyRefs = historySnap.docs.map((d) => d.ref);
      for (let i = 0; i < historyRefs.length; i += BATCH_LIMIT) {
        const histBatch = writeBatch(db);
        for (const ref of historyRefs.slice(i, i + BATCH_LIMIT)) {
          histBatch.delete(ref);
        }
        await histBatch.commit();
      }

      try {
        const auditSnap = await getDocs(
          query(collection(db, 'groups', targetGroupId, 'auditLogs'), where('groupId', '==', targetGroupId))
        );
        const auditRefs = auditSnap.docs.map((d) => d.ref);
        for (let i = 0; i < auditRefs.length; i += BATCH_LIMIT) {
          const auditBatch = writeBatch(db);
          for (const ref of auditRefs.slice(i, i + BATCH_LIMIT)) {
            auditBatch.delete(ref);
          }
          await auditBatch.commit();
        }
      } catch (auditErr) {
        if (!isFirestorePermissionDeniedError(auditErr)) {
          throw auditErr;
        }
        console.warn('[API /api/leader/groups DELETE] Skipped restricted auditLogs cleanup for group:', targetGroupId);
      }

      try {
        const finalBatch = writeBatch(db);
        finalBatch.delete(doc(db, 'groups', targetGroupId));
        finalBatch.delete(doc(db, 'groupCredentials', targetGroupId));
        finalBatch.delete(doc(db, 'groupTelegramBots', targetGroupId));
        finalBatch.delete(doc(db, 'groupSchedulerState', targetGroupId));
        await finalBatch.commit();
      } catch (batchErr) {
        if (!isFirestorePermissionDeniedError(batchErr)) {
          throw batchErr;
        }
        const coreBatch = writeBatch(db);
        coreBatch.delete(doc(db, 'groups', targetGroupId));
        coreBatch.delete(doc(db, 'groupCredentials', targetGroupId));
        await coreBatch.commit();
        await Promise.allSettled([
          deleteDoc(doc(db, 'groupTelegramBots', targetGroupId)),
          deleteDoc(doc(db, 'groupSchedulerState', targetGroupId)),
        ]);
      }

      clearSessionCookie(req, res);
      invalidateCredVersionCache(targetGroupId);
      invalidateTelegramStatusCache();
      res.json({ ok: true });
    } catch (err) {
      console.error('[API /api/leader/groups DELETE] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể xóa nhóm trên cơ sở dữ liệu.' });
    }
  });

  app.post('/api/leader/groups/:groupId/change-password', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const targetGroupId = String(req.params?.groupId || '').trim();
    const authCheck = assertLeaderSessionForGroup(session, targetGroupId);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (!checkRateLimit(`leader-pwd:${targetGroupId}`, 12, 60_000)) {
      res.status(429).json({ ok: false, error: 'Thử đổi mật khẩu quá nhiều lần. Vui lòng đợi.' });
      return;
    }

    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (!currentPassword || newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ ok: false, error: 'Mật khẩu mới cần từ 6 đến 128 ký tự.' });
      return;
    }

    try {
      const credRef = doc(db, 'groupCredentials', targetGroupId);
      const credSnap = await getDoc(credRef);
      if (!credSnap.exists()) {
        res.status(404).json({ ok: false, error: 'Không tìm thấy thông tin tài khoản Leader.' });
        return;
      }
      const cred = credSnap.data();
      const verified = await verifyPasswordServer(currentPassword, cred.salt, cred.passwordHash);
      if (!verified.matched) {
        res.status(400).json({ ok: false, error: 'Mật khẩu hiện tại không chính xác.' });
        return;
      }

      const { salt, passwordHash } = await hashPasswordScrypt(newPassword);
      await runTransaction(db, async (tx) => {
        tx.update(credRef, {
          salt,
          passwordHash,
          updatedAt: serverTimestamp(),
        });
      });

      const newVer = computeCredentialVersion(targetGroupId, salt, passwordHash, SESSION_SECRET);
      invalidateCredVersionCache(targetGroupId);
      credVersionCache.set(targetGroupId, { ver: newVer, fetchedAtMs: Date.now() });

      const rememberMe = Boolean(session?.rm);
      const baseSession = {
        groupId: targetGroupId,
        username: String(cred.username || session?.username || ''),
        displayName: String(cred.displayName || session?.displayName || cred.username || ''),
      };
      const signed = signSessionToken({ ...baseSession, ver: newVer, rm: rememberMe });
      setSessionCookie(req, res, signed.token, rememberMe);

      void writeAuditLogEntry({
        groupId: targetGroupId,
        actorUsername: baseSession.username,
        actorDisplayName: baseSession.displayName,
        action: 'change_password',
        summary: 'Đổi mật khẩu Leader & tự động đăng xuất mọi thiết bị khác',
      });

      res.json({
        ok: true,
        session: { ...baseSession, rememberMe, expiresAt: signed.exp },
        token: signed.token,
      });
    } catch (err) {
      console.error('[API /api/leader/change-password POST] Error:', err);
      res.status(500).json({ ok: false, error: 'Lỗi hệ thống khi cập nhật mật khẩu.' });
    }
  });

  app.post('/api/leader/groups/:groupId/reset-password', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const targetGroupId = String(req.params?.groupId || '').trim();
    const authCheck = assertGroupOneLeaderSession(
      session,
      'Chỉ Leader Nhóm 1 mới có quyền đặt lại mật khẩu cho nhóm khác.'
    );
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (!isValidFirestoreId(targetGroupId)) {
      res.status(400).json({ ok: false, error: 'Mã nhóm không hợp lệ.' });
      return;
    }
    if (targetGroupId === 'group-1') {
      res.status(400).json({
        ok: false,
        error: 'Nhóm 1 vui lòng dùng chức năng Đổi mật khẩu trên thanh tài khoản.',
      });
      return;
    }
    if (!checkRateLimit(`leader-reset-pwd:${targetGroupId}`, 10, 60_000)) {
      res.status(429).json({ ok: false, error: 'Thao tác đặt lại mật khẩu quá nhanh. Vui lòng đợi.' });
      return;
    }

    const newPassword = String(req.body?.newPassword ?? '');
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ ok: false, error: 'Mật khẩu mới cần từ 6 đến 128 ký tự.' });
      return;
    }

    try {
      const credRef = doc(db, 'groupCredentials', targetGroupId);
      const credSnap = await getDoc(credRef);
      if (!credSnap.exists()) {
        res.status(404).json({ ok: false, error: 'Không tìm thấy tài khoản Leader của nhóm này.' });
        return;
      }
      const cred = credSnap.data();
      const { salt, passwordHash } = await hashPasswordScrypt(newPassword);
      await runTransaction(db, async (tx) => {
        tx.update(credRef, {
          salt,
          passwordHash,
          updatedAt: serverTimestamp(),
        });
      });

      clearUsernameLockout(String(cred.username || ''));
      invalidateCredVersionCache(targetGroupId);
      const newVer = computeCredentialVersion(targetGroupId, salt, passwordHash, SESSION_SECRET);
      credVersionCache.set(targetGroupId, { ver: newVer, fetchedAtMs: Date.now() });

      void writeAuditLogEntry({
        groupId: targetGroupId,
        actorUsername: session!.username,
        actorDisplayName: session!.displayName,
        action: 'reset_password',
        summary: `Leader Nhóm 1 (${session!.username}) đã đặt lại mật khẩu cho nhóm này`,
      });

      res.json({ ok: true, groupId: targetGroupId });
    } catch (err) {
      console.error('[API /api/leader/reset-password POST] Error:', err);
      res.status(500).json({ ok: false, error: 'Lỗi hệ thống khi đặt lại mật khẩu nhóm.' });
    }
  });

  app.get('/api/leader/groups/:groupId/audit-logs', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req, { requireCsrfCheck: false });
    const targetGroupId = String(req.params?.groupId || '').trim();
    if (!isValidFirestoreId(targetGroupId)) {
      res.status(400).json({ ok: false, error: 'Mã nhóm không hợp lệ.' });
      return;
    }
    if (!session) {
      res.status(401).json({
        ok: false,
        error: 'Vui lòng đăng nhập Leader để xem nhật ký thao tác.',
      });
      return;
    }
    if (session.groupId !== targetGroupId && session.groupId !== 'group-1') {
      res.status(403).json({
        ok: false,
        error: 'Chỉ Leader của nhóm này hoặc Nhóm 1 mới được xem nhật ký thao tác.',
      });
      return;
    }
    if (!checkRateLimit(`leader-audit-read:${targetGroupId}`, 40, 60_000)) {
      res.status(429).json({ ok: false, error: 'Tải nhật ký quá nhanh. Vui lòng đợi một lát.' });
      return;
    }

    try {
      const snap = await getDocs(
        query(
          collection(db, 'groups', targetGroupId, 'auditLogs'),
          where('groupId', '==', targetGroupId),
          limit(150)
        )
      );
      const logs = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            groupId: String(data.groupId || targetGroupId),
            actorUsername: String(data.actorUsername || ''),
            actorDisplayName: String(data.actorDisplayName || ''),
            action: String(data.action || 'group_update'),
            summary: String(data.summary || ''),
            targetDate: String(data.targetDate || ''),
            timestampMs: Number(data.timestampMs) || 0,
          };
        })
        .sort((a, b) => b.timestampMs - a.timestampMs);
      res.json({ ok: true, logs });
    } catch (err) {
      if (isFirestorePermissionDeniedError(err)) {
        res.json({ ok: true, logs: [] });
        return;
      }
      console.error('[API /api/leader/audit-logs GET] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể tải nhật ký thao tác.' });
    }
  });

  app.post('/api/leader/groups/:groupId/history', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const targetGroupId = String(req.params?.groupId || '').trim();
    const authCheck = assertLeaderSessionForGroup(session, targetGroupId);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (!checkRateLimit(`leader-hist:${targetGroupId}`, 30, 60_000)) {
      res.status(429).json({ ok: false, error: 'Lưu lịch sử quá nhanh. Vui lòng đợi một lát.' });
      return;
    }

    const record = req.body?.record;
    const overwriteHistoryId = String(req.body?.overwriteHistoryId || '').trim();
    if (!record || typeof record !== 'object') {
      res.status(400).json({ ok: false, error: 'Thiếu dữ liệu bản lưu lịch sử.' });
      return;
    }

    try {
      const payload = buildHistoryRecordPayloadWithTimestamp(targetGroupId, record, serverTimestamp());
      const batch = writeBatch(db);
      if (overwriteHistoryId && isValidFirestoreId(overwriteHistoryId) && overwriteHistoryId !== payload.id) {
        batch.delete(doc(db, 'groups', targetGroupId, 'history', overwriteHistoryId));
      }
      batch.set(doc(db, 'groups', targetGroupId, 'history', payload.id), payload);
      await batch.commit();
      void writeAuditLogEntry({
        groupId: targetGroupId,
        actorUsername: session!.username,
        actorDisplayName: session!.displayName,
        action: 'save_history',
        summary: overwriteHistoryId
          ? `Cập nhật bản lưu bảng cap ngày ${payload.date} (${payload.stats.assignedTotalCap} cap)`
          : `Lưu bảng cap ngày ${payload.date} (${payload.stats.assignedTotalCap} cap)`,
        targetDate: payload.date,
      });
      res.json({ ok: true, historyId: payload.id });
    } catch (err) {
      console.error('[API /api/leader/history POST] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể lưu bản chia cap vào lịch sử.' });
    }
  });

  app.delete('/api/leader/groups/:groupId/history/:historyId', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const targetGroupId = String(req.params?.groupId || '').trim();
    const historyId = String(req.params?.historyId || '').trim();
    const authCheck = assertLeaderSessionForGroup(session, targetGroupId);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (!isValidFirestoreId(historyId)) {
      res.status(400).json({ ok: false, error: 'Mã bản lưu lịch sử không hợp lệ.' });
      return;
    }
    if (!checkRateLimit(`leader-hist-del:${targetGroupId}`, 30, 60_000)) {
      res.status(429).json({ ok: false, error: 'Thao tác quá nhanh. Vui lòng đợi một lát.' });
      return;
    }

    try {
      await deleteDoc(doc(db, 'groups', targetGroupId, 'history', historyId));
      void writeAuditLogEntry({
        groupId: targetGroupId,
        actorUsername: session!.username,
        actorDisplayName: session!.displayName,
        action: 'delete_history',
        summary: `Xóa bản lưu lịch sử (${historyId})`,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('[API /api/leader/history DELETE] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể xóa bản lưu lịch sử.' });
    }
  });

  app.post('/api/leader/groups/:groupId/shifts-batch', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const targetGroupId = String(req.params?.groupId || '').trim();
    const authCheck = assertLeaderSessionForGroup(session, targetGroupId);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    if (!checkRateLimit(`leader-shifts:${targetGroupId}`, 20, 60_000)) {
      res.status(429).json({ ok: false, error: 'Đồng bộ lịch ca quá nhanh. Vui lòng đợi một lát.' });
      return;
    }

    const memberDateShiftsMap = req.body?.memberDateShiftsMap;
    if (!memberDateShiftsMap || typeof memberDateShiftsMap !== 'object') {
      res.status(400).json({ ok: false, error: 'Thiếu dữ liệu lịch ca hàng loạt.' });
      return;
    }

    try {
      const { dateStr: todayVN } = getVietnamDateTimeParts(new Date());
      const groupRef = doc(db, 'groups', targetGroupId);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(groupRef);
        if (!snap.exists()) {
          throw new Error('NOT_FOUND');
        }
        const data = snap.data();
        const updatedMembers = applyBatchShiftScheduleToMembers(
          data.members,
          memberDateShiftsMap,
          todayVN
        );
        tx.update(groupRef, {
          members: updatedMembers,
          updatedAt: serverTimestamp(),
        });
      });
      void writeAuditLogEntry({
        groupId: targetGroupId,
        actorUsername: session!.username,
        actorDisplayName: session!.displayName,
        action: 'shifts_batch',
        summary: `Đồng bộ lịch ca hàng loạt (${Object.keys(memberDateShiftsMap).length} thành viên)`,
      });
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ ok: false, error: 'Không tìm thấy nhóm.' });
        return;
      }
      console.error('[API /api/leader/shifts-batch POST] Error:', err);
      res.status(500).json({ ok: false, error: 'Không thể đồng bộ lịch tháng lên máy chủ.' });
    }
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        },
        appType: 'spa',
      })
    );

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '30d',
        immutable: true,
        etag: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
        setHeaders(res, filePath) {
          if (
            filePath.endsWith(`${path.sep}sw.js`) ||
            filePath.endsWith(`${path.sep}registerSW.js`) ||
            filePath.endsWith(`${path.sep}manifest.webmanifest`) ||
            filePath.endsWith('.png') ||
            filePath.endsWith('.svg') ||
            filePath.endsWith('.ico')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      triggerScheduledTelegramJobsThrottled();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.info(`Cap Manager server running on http://${HOST}:${PORT}`);
    setTimeout(() => {
      void runScheduledTelegramJobs();
    }, 3_500);
    const scheduleNextMinuteTick = () => {
      const nowMs = Date.now();
      const msIntoMinute = nowMs % 60_000;
      const delayMs = msIntoMinute < 3_000 ? 3_000 - msIntoMinute : 60_000 - msIntoMinute + 3_000;
      setTimeout(() => {
        const curNow = Date.now();
        for (const [k, expiresAt] of schedulerFailureCooldown.entries()) {
          if (curNow >= expiresAt) {
            schedulerFailureCooldown.delete(k);
          }
        }
        void runScheduledTelegramJobs();
        scheduleNextMinuteTick();
      }, delayMs);
    };
    scheduleNextMinuteTick();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
