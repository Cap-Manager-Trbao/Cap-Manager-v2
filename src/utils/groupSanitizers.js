import { DEFAULT_SETTINGS } from '../data/defaultData.js';
import {
  getOfferOpenHour,
  normalizeMatrix,
  sortOffersByPointsDesc,
} from './capAlgorithm.js';
import { sanitizeCustomFolders, sanitizeFolderGroupName } from './offerGrouping.js';
import { getTodayDateString } from './storage.js';
import {
  DEFAULT_PUBLIC_APP_URL,
  sanitizePublicAppUrl,
  sanitizeTelegramTemplates,
} from './telegramMessages.js';
import { sanitizeDailyDraftsMap } from './dailyDrafts.js';
import { sanitizeNotificationSchedules } from './notificationSchedules.js';

const VALID_SHIFT_CODES = new Set(['ca1', 'ca2', 'ca3']);
const MAX_SHIFT_SCHEDULE_DAYS = 150;

export function normalizeTelegramUsername(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .toLowerCase()
    .slice(0, 64);
}

export function sanitizeDateString(raw, fallback = null) {
  const clean = String(raw || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  return fallback || getTodayDateString();
}

export function sanitizeId(raw, fallbackPrefix = 'id') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return clean || `${fallbackPrefix}-${Date.now().toString(36)}`;
}

export function sanitizeUsername(raw) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 64);
  return clean.length >= 3 ? clean : `${clean}user`.slice(0, 64);
}

export function sanitizeTimeHHMM(raw) {
  const clean = String(raw || '').trim().slice(0, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(clean) ? clean : '';
}

export function sanitizeSettings(raw) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  const rawChatId = String(merged.telegramChatId || '').trim().slice(0, 64);
  const validChatId =
    !rawChatId || /^-?\d{5,20}$/.test(rawChatId) || /^@[a-zA-Z0-9_]{5,32}$/.test(rawChatId)
      ? rawChatId
      : '';
  return {
    leaderPriority: ['normal', 'low', 'medium', 'high'].includes(merged.leaderPriority)
      ? merged.leaderPriority
      : 'normal',
    newMemberMode: ['less', 'normal'].includes(merged.newMemberMode)
      ? merged.newMemberMode
      : 'normal',
    capBalanceLevel: ['high', 'medium'].includes(merged.capBalanceLevel)
      ? merged.capBalanceLevel
      : 'high',
    pointBalanceLevel: ['high', 'medium'].includes(merged.pointBalanceLevel)
      ? merged.pointBalanceLevel
      : 'high',
    useShiftMatching: merged.useShiftMatching !== false,
    useRolloverFairness: Boolean(merged.useRolloverFairness),
    optimizationTrials: Math.min(100, Math.max(1, Math.round(Number(merged.optimizationTrials) || 15))),
    autoSaveHistoryOnDistribute: Boolean(merged.autoSaveHistoryOnDistribute),
    telegramEnabled: Boolean(merged.telegramEnabled),
    telegramChatId: validChatId,
    telegramDeadlineReminderTime: sanitizeTimeHHMM(merged.telegramDeadlineReminderTime),
    telegramDailySummaryTime: sanitizeTimeHHMM(merged.telegramDailySummaryTime),
    publicAppUrl: sanitizePublicAppUrl(merged.publicAppUrl) || DEFAULT_PUBLIC_APP_URL,
    telegramTemplates: sanitizeTelegramTemplates(merged.telegramTemplates),
    ...(Array.isArray(raw?.notificationSchedules)
      ? { notificationSchedules: sanitizeNotificationSchedules(raw.notificationSchedules) }
      : {}),
  };
}

export function sanitizeShiftArray(raw, allowEmpty = false) {
  const list = Array.isArray(raw)
    ? Array.from(new Set(raw.filter((s) => VALID_SHIFT_CODES.has(s)))).slice(0, 3)
    : [];
  if (list.length > 0 || allowEmpty) return list;
  return ['ca1', 'ca2', 'ca3'];
}

/**
 * @param {any} raw
 * @returns {Record<string, string[]>}
 */
export function sanitizeShiftSchedule(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const validDates = Object.keys(raw)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, MAX_SHIFT_SCHEDULE_DAYS);
  /** @type {Record<string, string[]>} */
  const out = {};
  for (const d of validDates) {
    if (Array.isArray(raw[d])) {
      out[d] = sanitizeShiftArray(raw[d], true);
    }
  }
  return out;
}

/**
 * @param {any} list
 * @returns {Array<Record<string, any>>}
 */
export function sanitizeMembers(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 100).map((m, idx) => {
    const cleanName = String(m?.name || '').trim().slice(0, 100) || `Thành viên ${idx + 1}`;
    /** @type {Record<string, any>} */
    const clean = {
      id: sanitizeId(m?.id, `mem-${idx + 1}`),
      name: cleanName,
      isLeader: Boolean(m?.isLeader),
      isNew: Boolean(m?.isNew),
      active: m?.active !== false,
      priority: ['low', 'normal', 'high'].includes(m?.priority) ? m.priority : 'normal',
      shifts: sanitizeShiftArray(m?.shifts, false),
      shiftSchedule: sanitizeShiftSchedule(m?.shiftSchedule),
    };
    const tgUsername = normalizeTelegramUsername(m?.telegramUsername);
    if (tgUsername) {
      clean.telegramUsername = tgUsername;
    }
    const tgUserId = String(m?.telegramUserId || '').trim().slice(0, 32);
    if (tgUserId) {
      clean.telegramUserId = tgUserId;
    }
    return clean;
  });
}

export function sanitizeCampaigns(list) {
  if (!Array.isArray(list)) return [];
  return sortOffersByPointsDesc(list)
    .slice(0, 200)
    .map((c, idx) => {
      const folderGroup = sanitizeFolderGroupName(c?.folderGroup);
      const rawTotalCap = Number(c?.totalCap);
      const rawPoints = Number(c?.pointsPerCap);
      return {
        id: sanitizeId(c?.id, `offer-${idx + 1}`),
        code: String(c?.code || '').trim().slice(0, 50) || `OF-${idx + 1}`,
        name: String(c?.name || '').trim().slice(0, 200) || `Offer ${idx + 1}`,
        totalCap: Math.max(0, Math.min(10000, Math.round(Number.isFinite(rawTotalCap) ? rawTotalCap : 0))),
        pointsPerCap: Math.max(0, Math.min(100000, Math.round(Number.isFinite(rawPoints) ? rawPoints : 0))),
        openHour: String(c?.openHour || getOfferOpenHour(c)).trim().slice(0, 20) || 'Cả ngày',
        capHour: String(c?.capHour || '').trim().slice(0, 20) || '10h',
        timeWindow: String(c?.timeWindow || '').trim().slice(0, 80) || 'Cả ngày',
        note: String(c?.note || '').trim().slice(0, 300),
        condition: String(c?.condition || '').trim().slice(0, 150) || 'Tất cả thành viên',
        eligibilityType: ['all', 'exclude_new', 'custom'].includes(c?.eligibilityType)
          ? c.eligibilityType
          : 'all',
        eligibleMemberIds: Array.isArray(c?.eligibleMemberIds)
          ? c.eligibleMemberIds.slice(0, 100).map((id) => String(id))
          : [],
        hidden: Boolean(c?.hidden),
        ...(folderGroup ? { folderGroup } : {}),
      };
    });
}

/**
 * @param {any} matrix
 * @param {any[]} campaigns
 * @param {any[]} members
 * @returns {Record<string, Record<string, number>>}
 */
export function sanitizeMatrix(matrix, campaigns, members) {
  const normalized = normalizeMatrix(matrix, campaigns, members);
  /** @type {Record<string, Record<string, number>>} */
  const out = {};
  for (const camp of campaigns.slice(0, 200)) {
    out[camp.id] = {};
    for (const mem of members.slice(0, 100)) {
      const val = Number(normalized?.[camp.id]?.[mem.id]);
      out[camp.id][mem.id] = Math.max(0, Math.min(10000, Math.floor(Number.isFinite(val) ? val : 0)));
    }
  }
  return out;
}

/**
 * @param {any} raw
 * @returns {Record<string, Record<string, Record<string, boolean>>>}
 */
export function sanitizeCompletions(raw) {
  if (!raw || typeof raw !== 'object') return {};
  /** @type {Record<string, Record<string, Record<string, boolean>>>} */
  const out = {};
  const validDates = Object.keys(raw)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 14);

  for (const dateStr of validDates) {
    const dateMap = raw[dateStr];
    if (!dateMap || typeof dateMap !== 'object') continue;
    /** @type {Record<string, Record<string, boolean>>} */
    const cleanDateMap = {};
    for (const offerId of Object.keys(dateMap).slice(0, 200)) {
      const memMap = dateMap[offerId];
      if (!memMap || typeof memMap !== 'object') continue;
      /** @type {Record<string, boolean>} */
      const cleanMemMap = {};
      for (const memId of Object.keys(memMap).slice(0, 100)) {
        if (memMap[memId] === true) {
          cleanMemMap[memId] = true;
        }
      }
      if (Object.keys(cleanMemMap).length > 0) {
        cleanDateMap[offerId] = cleanMemMap;
      }
    }
    if (Object.keys(cleanDateMap).length > 0) {
      out[dateStr] = cleanDateMap;
    }
  }
  return out;
}

/**
 * @param {any} groupObj
 * @param {boolean} [isCreate]
 * @param {any} [timestampSentinel]
 * @returns {Record<string, any>}
 */
export function buildGroupFirestorePayloadWithTimestamp(
  groupObj,
  isCreate = false,
  timestampSentinel = { _methodName: 'serverTimestamp' }
) {
  const id = sanitizeId(groupObj?.id, 'group');
  const members = sanitizeMembers(groupObj?.members);
  const campaigns = sanitizeCampaigns(groupObj?.campaigns);
  const matrix = sanitizeMatrix(groupObj?.matrix, campaigns, members);
  const autoBackup = groupObj?.autoBackup
    ? sanitizeMatrix(groupObj.autoBackup, campaigns, members)
    : matrix;

  /** @type {Record<string, any>} */
  const payload = {
    id,
    name: String(groupObj?.name || 'Nhóm mới').trim().slice(0, 100) || 'Nhóm mới',
    description: String(groupObj?.description || '').trim().slice(0, 300),
    leaderUsername: sanitizeUsername(
      groupObj?.leaderAccount?.username || groupObj?.leaderUsername || 'leader1'
    ),
    leaderDisplayName:
      String(groupObj?.leaderAccount?.displayName || groupObj?.leaderDisplayName || 'Leader')
        .trim()
        .slice(0, 120) || 'Leader',
    members,
    campaigns,
    customFolders: sanitizeCustomFolders(groupObj?.customFolders),
    matrix,
    autoBackup,
    settings: sanitizeSettings(groupObj?.settings),
    completions: sanitizeCompletions(groupObj?.completions),
    dailyDrafts: sanitizeDailyDraftsMap(groupObj?.dailyDrafts, members),
    visibility: 'shared',
    updatedAt: timestampSentinel,
  };

  if (isCreate) {
    payload.createdAt = timestampSentinel;
  }
  return payload;
}

/**
 * @param {string} groupId
 * @param {any} record
 * @param {any} [timestampSentinel]
 * @returns {Record<string, any>}
 */
export function buildHistoryRecordPayloadWithTimestamp(
  groupId,
  record,
  timestampSentinel = { _methodName: 'serverTimestamp' }
) {
  const cleanGroupId = sanitizeId(groupId, 'group');
  const cleanHistId = sanitizeId(record?.id, 'hist');
  const members = sanitizeMembers(record?.members);
  const campaigns = sanitizeCampaigns(record?.campaigns);
  const matrix = sanitizeMatrix(record?.matrix, campaigns, members);
  const rawSavedAt = String(record?.savedAt || new Date().toISOString()).trim().slice(0, 40);
  const cleanSavedAt = rawSavedAt.length >= 10 ? rawSavedAt : new Date().toISOString().slice(0, 40);

  return {
    id: cleanHistId,
    groupId: cleanGroupId,
    date: sanitizeDateString(record?.date),
    note: String(record?.note || '').trim().slice(0, 300),
    savedAt: cleanSavedAt,
    members,
    campaigns,
    matrix,
    stats: {
      assignedTotalCap: Math.max(0, Number(record?.stats?.assignedTotalCap) || 0),
      expectedTotalCap: Math.max(0, Number(record?.stats?.expectedTotalCap) || 0),
      assignedTotalPoints: Math.max(0, Number(record?.stats?.assignedTotalPoints) || 0),
      capSpread: Math.max(0, Number(record?.stats?.capSpread) || 0),
      pointSpread: Math.max(0, Number(record?.stats?.pointSpread) || 0),
    },
    createdAt: timestampSentinel,
  };
}
