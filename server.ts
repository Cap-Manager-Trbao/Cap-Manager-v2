import 'dotenv/config';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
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
  buildDailyStatePayloadWithTimestamp,
  extractChangedDraftDates,
} from './src/utils/dailyStateHelpers.js';
import {
  applyBatchShiftScheduleToMembers,
  assertGroupOneLeaderSession,
  assertLeaderSessionForGroup,
  buildMergedGroupUpdatePayload,
  detectGroupTelegramSettingsDiff,
  isFirestorePermissionDeniedError,
  isValidFirestoreId,
  resolvePublicAppUrlForSync,
} from './src/server/leaderHelpers.ts';
import { createResponseGzipMiddleware } from './src/server/compressionMiddleware.ts';
import {
  isValidTelegramBotToken,
  maskTelegramBotToken,
} from './src/utils/telegramBotConfig.js';
import {
  buildDashboardShareLink,
  DEFAULT_PUBLIC_APP_URL,
  formatTelegramTestMessage,
  getVietnamDateTimeParts,
  isValidTelegramChatId,
  resolveAppBaseUrl,
} from './src/utils/telegramMessages.js';
import {
  findMatchingOffersForSchedule,
  formatOfferMembersTagHtml,
  getPreviousIsoDate,
  pickEffectiveOfferDayResult,
  renderCustomNotificationMessage,
  sanitizeNotificationSchedule,
  shouldAllowPreviousDayOfferFallback,
  summarizeMatrixTotals,
} from './src/utils/notificationSchedules.js';
import {
  formatTelegramCutoffNudgeMessage,
  formatTelegramDailySummaryMessage,
} from './src/utils/telegramCommands.js';
import {
  fetchPublicGoogleSpreadsheet,
  isValidGoogleSheetGid,
  isValidGoogleSpreadsheetId,
} from './src/server/publicSheets.ts';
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
import {
  createTelegramGateway,
  MISSING_TOKEN_ERROR,
  type BotHealthStatus,
} from './src/server/telegramGateway.ts';
import { decodeTelegramPhotoMetaHeader } from './src/server/telegramPhotoHelpers.ts';
import { createTelegramScheduler } from './src/server/telegramScheduler.ts';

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

const {
  getGlobalTelegramBotToken,
  invalidateGroupBotCache,
  resolveGroupTelegramConfig,
  verifyTelegramBotTokenWithTelegram,
  checkGroupTelegramBotHealth,
  clearBotHealthCache,
  sendTelegramMessage,
  sendTelegramPhoto,
} = createTelegramGateway(db);

const {
  fetchSharedGroupDoc,
  loadEffectiveGroupDayContext,
  getGroupSchedulerState,
  upsertGroupSchedulerState,
  getCachedGroupStatuses,
  invalidateTelegramStatusCache,
  pruneExpiredSchedulerCooldowns,
  runScheduledTelegramJobs,
  triggerScheduledTelegramJobsThrottled,
} = createTelegramScheduler({
  db,
  isTest: IS_TEST,
  getAppBaseUrl,
  resolveGroupTelegramConfig,
  sendTelegramMessage,
});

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

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(createResponseGzipMiddleware(1024));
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

    const byGroup = await getCachedGroupStatuses();

    let botHealth: BotHealthStatus | null = null;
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
      invalidateGroupBotCache(groupId);
      clearBotHealthCache();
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
      invalidateGroupBotCache(groupId);
      clearBotHealthCache();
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

  app.post('/api/telegram/send-schedule-test', async (req: Request, res: Response) => {
    const session = await getAuthenticatedSession(req);
    const groupId = String(req.body?.groupId || '').trim();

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
        error: 'Bạn cần đăng nhập quyền Leader đúng của nhóm này để gửi thử thông báo.',
      });
      return;
    }

    if (!checkRateLimit(`tg-sched-test:${groupId}`, 10, 60_000)) {
      res.status(429).json({
        ok: false,
        configured: Boolean(getGlobalTelegramBotToken()),
        error: 'Gửi thử quá nhanh. Vui lòng đợi vài giây.',
      });
      return;
    }

    const schedule = sanitizeNotificationSchedule(req.body?.schedule, 1);
    if (!schedule) {
      res.status(400).json({
        ok: false,
        configured: false,
        error: 'Cấu hình lịch thông báo không hợp lệ.',
      });
      return;
    }

    const groupDoc = await fetchSharedGroupDoc(groupId);
    if (!groupDoc) {
      res.status(404).json({ ok: false, configured: false, error: 'Không tìm thấy nhóm.' });
      return;
    }

    const groupSettings = (groupDoc.settings || {}) as Record<string, unknown>;
    const chatId = String(groupSettings.telegramChatId || '').trim();
    if (!isValidTelegramChatId(chatId)) {
      res.status(400).json({
        ok: false,
        configured: false,
        error: 'Nhóm chưa cấu hình Telegram Group Chat ID hợp lệ trong mục Bot & Thông báo → Kết nối Bot.',
      });
      return;
    }

    const groupName = String(groupDoc.name || groupId);
    const botCfg = await resolveGroupTelegramConfig(groupId, groupName);
    if (!botCfg.token) {
      res.status(200).json({
        ok: false,
        configured: false,
        error: MISSING_TOKEN_ERROR,
      });
      return;
    }

    const { dateStr } = getVietnamDateTimeParts(new Date());
    const prevDateStr = getPreviousIsoDate(dateStr);
    const todayCtx = await loadEffectiveGroupDayContext(groupDoc, dateStr);
    const todayOfferMatch = findMatchingOffersForSchedule(
      todayCtx.campaigns,
      todayCtx.members,
      todayCtx.matrix,
      todayCtx.completionsForDate,
      schedule.offerMatch
    );
    let prevCtx: Awaited<ReturnType<typeof loadEffectiveGroupDayContext>> | null = null;
    let prevOfferMatch: ReturnType<typeof findMatchingOffersForSchedule> | null = null;
    if (
      todayOfferMatch.hasFilter &&
      !(todayCtx.hasSavedRecord && todayCtx.matrix && todayOfferMatch.hasMatch) &&
      shouldAllowPreviousDayOfferFallback(schedule) &&
      prevDateStr
    ) {
      prevCtx = await loadEffectiveGroupDayContext(groupDoc, prevDateStr);
      prevOfferMatch = findMatchingOffersForSchedule(
        prevCtx.campaigns,
        prevCtx.members,
        prevCtx.matrix,
        prevCtx.completionsForDate,
        schedule.offerMatch
      );
    }
    const resolvedOffer = pickEffectiveOfferDayResult({
      schedule,
      dateStr,
      todayCtx,
      todayMatch: todayOfferMatch,
      prevDateStr,
      prevCtx,
      prevMatch: prevOfferMatch,
    });
    const dayCtx = resolvedOffer.dayCtx;
    const offerMatchResult = resolvedOffer.offerMatchResult;
    const effectiveDateStr = resolvedOffer.effectiveDateStr;
    const appLink = buildDashboardShareLink(getAppBaseUrl(req, groupSettings), groupId, effectiveDateStr);
    const safeGroupName = groupName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeScheduleName = String(schedule.name || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const safeOfferQuery = String(schedule.offerMatch || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    let messageText = '';

    if (schedule.kind === 'cutoff_nudge') {
      if (!dayCtx.hasSavedRecord || !dayCtx.matrix) {
        messageText = `⏰ <b>[GỬI THỬ] ${safeScheduleName}</b>\nNhóm <b>${safeGroupName}</b> hôm nay chưa có bảng chia cap đã lưu. Khi có bảng cap${safeOfferQuery ? ` và xuất hiện offer <b>${safeOfferQuery}</b>` : ''}, bot sẽ tự liệt kê các thành viên chưa tích hoàn thành.`;
      } else if (offerMatchResult.hasFilter && !offerMatchResult.hasMatch) {
        messageText = `⏰ <b>[GỬI THỬ] ${safeScheduleName}</b>\nHôm nay nhóm <b>${safeGroupName}</b> chưa có offer khớp <b>${safeOfferQuery}</b> (với cap &gt; 0), nên lịch thật sẽ tự động bỏ qua.\nKhi ngày nào có offer này, bot sẽ tự nhắc đúng người được chia cap.`;
      } else {
        messageText =
          formatTelegramCutoffNudgeMessage({
            groupId,
            groupName,
            dateStr: effectiveDateStr,
            members: dayCtx.members,
            campaigns: offerMatchResult.hasFilter ? offerMatchResult.matchedOffers : dayCtx.campaigns,
            matrix: dayCtx.matrix,
            completionsForDate: dayCtx.completionsForDate,
            appLink,
          }) ||
          `✅ <b>[GỬI THỬ]</b> Tất cả thành viên nhóm <b>${safeGroupName}</b> đã hoàn thành 100% cap${offerMatchResult.hasFilter ? ` cho offer <b>${offerMatchResult.offerLabel.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</b>` : ' hôm nay'}!`;
      }
    } else if (schedule.kind === 'daily_summary') {
      if (!dayCtx.hasSavedRecord || !dayCtx.matrix) {
        messageText = `📊 <b>[GỬI THỬ] ${safeScheduleName}</b>\nNhóm <b>${safeGroupName}</b> hôm nay chưa có bảng chia cap đã lưu. Khi có bảng cap, bot sẽ tự gửi báo cáo tiến độ & lịch ca ngày mai.`;
      } else {
        messageText = formatTelegramDailySummaryMessage({
          groupName,
          dateStr,
          members: dayCtx.members,
          campaigns: dayCtx.campaigns,
          matrix: dayCtx.matrix,
          completionsForDate: dayCtx.completionsForDate,
        });
      }
    } else {
      if (!String(schedule.message || '').trim()) {
        res.status(400).json({
          ok: false,
          configured: true,
          error: 'Vui lòng nhập nội dung tin nhắn trước khi gửi thử.',
        });
        return;
      }
      const totals = summarizeMatrixTotals(dayCtx.campaigns, dayCtx.members, dayCtx.matrix);
      const memberEntries =
        offerMatchResult.unfinishedMembers.length > 0
          ? offerMatchResult.unfinishedMembers
          : offerMatchResult.assignedMembers;
      messageText = renderCustomNotificationMessage(schedule, {
        groupName,
        dateStr: effectiveDateStr,
        totalCap: totals.totalCap,
        totalPoints: totals.totalPoints,
        offerLabel: offerMatchResult.offerLabel,
        offerCap: offerMatchResult.totalCap,
        membersHtml: offerMatchResult.hasFilter
          ? offerMatchResult.hasMatch
            ? formatOfferMembersTagHtml(memberEntries)
            : '<i>(mọi người được chia offer này)</i>'
          : '',
        appLink,
      });
    }

    if (!messageText) {
      res.status(400).json({
        ok: false,
        configured: true,
        error: 'Chưa có nội dung để gửi thử.',
      });
      return;
    }

    const result = await sendTelegramMessage(chatId, messageText, botCfg.token);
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

    const [groupDoc, initialBotCfg] = await Promise.all([
      fetchSharedGroupDoc(groupId),
      resolveGroupTelegramConfig(groupId, groupId),
    ]);
    if (!groupDoc) {
      res.status(404).json({ ok: false, configured: false, error: 'Không tìm thấy nhóm.' });
      return;
    }

    const botCfg =
      !initialBotCfg.configured && groupDoc.name && groupDoc.name !== groupId
        ? await resolveGroupTelegramConfig(groupId, groupDoc.name)
        : initialBotCfg;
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
      void upsertGroupSchedulerState(groupId, {
        lastDistributionSentDate: distributionDate,
        lastDistributionMatrixHash: matrixHash.slice(0, 128),
        lastDistributionSentAt: new Date().toISOString().slice(0, 40),
      }).catch(() => {});
    }
    res.status(result.ok || !result.configured ? 200 : 400).json(result);
  });

  app.post(
    '/api/telegram/send-photo',
    express.raw({ type: ['image/png', 'image/jpeg'], limit: '6mb' }),
    async (req: Request, res: Response) => {
      const session = await getAuthenticatedSession(req);
      const isBinaryUpload = Buffer.isBuffer(req.body);
      const parsedMeta = isBinaryUpload
        ? decodeTelegramPhotoMetaHeader(req.headers['x-telegram-photo-meta']) || {}
        : (req.body as Record<string, unknown>) || {};
      const groupId = String(parsedMeta.groupId || '').trim();
      const imagePayload: string | Buffer = isBinaryUpload
        ? req.body
        : String(parsedMeta.imageBase64 || '');
      const caption = String(parsedMeta.caption || '').trim();
      const replyMarkup = parsedMeta.replyMarkup;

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

      const [groupDoc, initialBotCfg] = await Promise.all([
        fetchSharedGroupDoc(groupId),
        resolveGroupTelegramConfig(groupId, groupId),
      ]);
      if (!groupDoc) {
        res.status(404).json({ ok: false, configured: false, error: 'Không tìm thấy nhóm.' });
        return;
      }

      const botCfg =
        !initialBotCfg.configured && groupDoc.name && groupDoc.name !== groupId
          ? await resolveGroupTelegramConfig(groupId, groupDoc.name)
          : initialBotCfg;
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

      const distributionDate = String(parsedMeta.distributionDate || '').trim();
      const matrixHash = String(parsedMeta.matrixHash || '').trim();
      const result = await sendTelegramPhoto(chatId, imagePayload, caption, botCfg.token, replyMarkup);
      if (result.ok && /^\d{4}-\d{2}-\d{2}$/.test(distributionDate) && matrixHash) {
        void upsertGroupSchedulerState(groupId, {
          lastDistributionSentDate: distributionDate,
          lastDistributionMatrixHash: matrixHash.slice(0, 128),
          lastDistributionSentAt: new Date().toISOString().slice(0, 40),
        }).catch(() => {});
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
      } else {
        void writeAuditLogEntry({
          groupId,
          actorUsername: session.username,
          actorDisplayName: session.displayName,
          action: 'telegram_send_failed',
          summary: `Gửi ảnh Telegram thất bại: ${String(result.error || 'Lỗi không xác định').slice(0, 150)}`,
          targetDate: /^\d{4}-\d{2}-\d{2}$/.test(distributionDate) ? distributionDate : '',
        });
      }
      res.status(result.ok || !result.configured ? 200 : 400).json(result);
    }
  );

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

      let telegramDiff = {
        telegramChatOrNameChanged: false,
        telegramSettingsChanged: false,
      };

      const txResult = await runTransaction(db, async (tx) => {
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

        telegramDiff = detectGroupTelegramSettingsDiff(latestData, mergedPayload);
        const isSettingsOnly =
          Boolean(options.settingsOnly) &&
          !shouldSyncCredentials &&
          Boolean(options.preserveLatestMembers) &&
          Boolean(options.preserveLatestWorkspace);
        if (isSettingsOnly) {
          tx.update(groupRef, {
            settings: mergedPayload.settings,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(groupRef, mergedPayload);
        }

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
        return {
          changedDraftDates: options.preserveLatestWorkspace
            ? []
            : extractChangedDraftDates(latestData.dailyDrafts, mergedPayload.dailyDrafts),
          mergedDailyDrafts: mergedPayload.dailyDrafts || {},
          mergedCompletions: mergedPayload.completions || {},
          latestCompletions: latestData.completions || {},
        };
      });

      if (txResult.changedDraftDates.length > 0) {
        try {
          await runTransaction(db, async (dsTx) => {
            const dsRefs = txResult.changedDraftDates.map((d) =>
              doc(db, 'groups', targetGroupId, 'dailyStates', d)
            );
            const dsSnaps = await Promise.all(dsRefs.map((ref) => dsTx.get(ref)));
            const preserveCompletions = options.preserveLatestCompletions !== false;
            for (let idx = 0; idx < txResult.changedDraftDates.length; idx++) {
              const dateStr = txResult.changedDraftDates[idx];
              const draftEntry = txResult.mergedDailyDrafts[dateStr];
              if (!draftEntry || !Array.isArray(draftEntry.campaigns)) continue;
              const existingDsData = dsSnaps[idx]?.exists()
                ? (dsSnaps[idx].data() as Record<string, any>)
                : null;
              const completionsForDate = preserveCompletions
                ? {
                    ...(txResult.latestCompletions[dateStr] || {}),
                    ...(existingDsData?.completions || {}),
                  }
                : txResult.mergedCompletions[dateStr] || existingDsData?.completions || {};
              dsTx.set(
                dsRefs[idx],
                buildDailyStatePayloadWithTimestamp(
                  targetGroupId,
                  dateStr,
                  {
                    campaigns: draftEntry.campaigns,
                    matrix: draftEntry.matrix,
                    completions: completionsForDate,
                  },
                  serverTimestamp()
                )
              );
            }
          });
        } catch (dsErr) {
          if (!isFirestorePermissionDeniedError(dsErr)) {
            console.warn(
              '[API /api/leader/groups PATCH] Non-fatal dailyStates sync error:',
              dsErr
            );
          }
        }
      }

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
      if (telegramDiff.telegramChatOrNameChanged) {
        clearBotHealthCache();
      }
      if (telegramDiff.telegramSettingsChanged) {
        invalidateTelegramStatusCache();
      }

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
      if (isFirestorePermissionDeniedError(err)) {
        const dbTarget = dbConfig?.projectId
          ? `project ${dbConfig.projectId}${dbConfig.firestoreDatabaseId ? ` (${dbConfig.firestoreDatabaseId})` : ''}`
          : 'Firestore';
        const rawCode =
          err && typeof err === 'object' && 'code' in err ? String((err as any).code || '') : '';
        const rawSettings =
          nextGroupObj?.settings && typeof nextGroupObj.settings === 'object'
            ? (nextGroupObj.settings as Record<string, any>)
            : null;
        const firstSched =
          rawSettings && Array.isArray(rawSettings.notificationSchedules)
            ? rawSettings.notificationSchedules[0]
            : null;
        const diagParts = [
          rawCode ? `code=${rawCode}` : '',
          `settingsOnly=${Boolean(options.settingsOnly)}`,
          rawSettings ? `sKeys=${Object.keys(rawSettings).length}` : '',
          firstSched && typeof firstSched === 'object'
            ? `sched0={keys:${Object.keys(firstSched).join(',')},name:${String(firstSched.name || '').length},msg:${String(firstSched.message || '').length},offer:${String(firstSched.offerMatch || '').length},freq:${String(firstSched.frequency || '')},time:${String(firstSched.time || '')},date:${String(firstSched.date || '')},kind:${String(firstSched.kind || '')}}`
            : '',
        ]
          .filter(Boolean)
          .join(' | ');
        console.error(
          `[API /api/leader/groups PATCH] Permission denied on ${dbTarget} (${diagParts}):`,
          err
        );
        res.status(403).json({
          ok: false,
          code: 'FIRESTORE_PERMISSION_DENIED',
          error: `Firestore từ chối lưu trên ${dbTarget}${diagParts ? ` [${diagParts}]` : ''}.`,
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
        const dailyStatesSnap = await getDocs(
          query(
            collection(db, 'groups', targetGroupId, 'dailyStates'),
            where('groupId', '==', targetGroupId)
          )
        );
        const dailyStateRefs = dailyStatesSnap.docs.map((d) => d.ref);
        for (let i = 0; i < dailyStateRefs.length; i += BATCH_LIMIT) {
          const dsBatch = writeBatch(db);
          for (const ref of dailyStateRefs.slice(i, i + BATCH_LIMIT)) {
            dsBatch.delete(ref);
          }
          await dsBatch.commit();
        }
      } catch (dsErr) {
        if (!isFirestorePermissionDeniedError(dsErr)) {
          throw dsErr;
        }
        console.warn(
          '[API /api/leader/groups DELETE] Skipped restricted dailyStates cleanup for group:',
          targetGroupId
        );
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
            filePath.endsWith('.html') ||
            filePath.endsWith('.png') ||
            filePath.endsWith('.svg') ||
            filePath.endsWith('.ico')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.use('/assets', (_req: Request, res: Response) => {
      res.status(404).type('text/plain').send('Asset not found');
    });
    const STATIC_ASSET_EXT_RE =
      /\.(?:js|mjs|cjs|css|map|json|webmanifest|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|txt|xml)$/i;
    app.get('*', (req: Request, res: Response) => {
      if (STATIC_ASSET_EXT_RE.test(req.path)) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      triggerScheduledTelegramJobsThrottled();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.info(`Cap Manager server running on http://${HOST}:${PORT}`);
    if (IS_PROD) {
      if (!SESSION_SECRET_INFO.persistent) {
        console.warn(
          '[Security] SESSION_SECRET chưa được đặt cố định trên môi trường production (đang dùng khóa tạm; phiên Leader sẽ hết hạn khi restart).'
        );
      }
      if (!resolveTelegramEncryptionConfig().primaryKey) {
        console.warn(
          '[Security] TELEGRAM_ENCRYPTION_KEY chưa được cấu hình. Hãy thiết lập key >= 32 ký tự để mã hóa Bot Token riêng ổn định.'
        );
      }
    }
    setTimeout(() => {
      void runScheduledTelegramJobs();
    }, 3_500);
    const scheduleNextMinuteTick = () => {
      const nowMs = Date.now();
      const msIntoMinute = nowMs % 60_000;
      const delayMs = msIntoMinute < 3_000 ? 3_000 - msIntoMinute : 60_000 - msIntoMinute + 3_000;
      setTimeout(() => {
        pruneExpiredSchedulerCooldowns(Date.now());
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
