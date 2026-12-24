import {
  escapeTelegramHtml,
  extractOfferNameCode,
  formatShortDateVi,
  normalizeTimeHHMM,
  renderCustomTelegramTemplate,
  shouldRunScheduledJob,
} from './telegramMessages.js';

export const MAX_NOTIFICATION_SCHEDULES = 15;
export const MAX_SCHEDULE_NAME_LENGTH = 80;
export const MAX_SCHEDULE_MESSAGE_LENGTH = 800;
export const MAX_SCHEDULE_OFFER_MATCH_LENGTH = 120;
export const SCHEDULE_CATCHUP_WINDOW_MINUTES = 10;
export const MORNING_PREV_DAY_FALLBACK_END_HOUR = 15;
export const DEFAULT_CUSTOM_SCHEDULE_MESSAGE =
  'Nhắc nhẹ **{group}** ngày {date}: mọi người kiểm tra bảng cap ({totalCap} cap · {totalPoints} point) và hoàn thành đúng giờ nhé!';
export const DEFAULT_OFFER_SCHEDULE_MESSAGE =
  '⏰ Nhắc offer **{offer}** ngày {date} ({offerCap} cap): {members} vào làm đúng giờ nhé!';

export const LEGACY_CUTOFF_SCHEDULE_ID = 'legacy-cutoff';
export const LEGACY_SUMMARY_SCHEDULE_ID = 'legacy-summary';

export const NOTIFICATION_SCHEDULE_FREQUENCIES = ['daily', 'weekdays', 'once'];
export const NOTIFICATION_SCHEDULE_KINDS = ['custom', 'cutoff_nudge', 'daily_summary'];

export const WEEKDAY_OPTIONS = [
  { value: 1, short: 'T2', label: 'Thứ 2' },
  { value: 2, short: 'T3', label: 'Thứ 3' },
  { value: 3, short: 'T4', label: 'Thứ 4' },
  { value: 4, short: 'T5', label: 'Thứ 5' },
  { value: 5, short: 'T6', label: 'Thứ 6' },
  { value: 6, short: 'T7', label: 'Thứ 7' },
  { value: 0, short: 'CN', label: 'Chủ nhật' },
];

export const SCHEDULE_MESSAGE_VARIABLES = [
  { token: '{group}', label: 'Tên nhóm' },
  { token: '{date}', label: 'Ngày (dd/mm)' },
  { token: '{totalCap}', label: 'Tổng cap ngày' },
  { token: '{totalPoints}', label: 'Tổng point ngày' },
];

export const OFFER_MESSAGE_VARIABLES = [
  { token: '{offer}', label: 'Tên/mã offer' },
  { token: '{offerCap}', label: 'Cap offer hôm đó' },
  { token: '{members}', label: 'Tag người làm offer' },
];

export const NOTIFICATION_KIND_OPTIONS = [
  {
    value: 'custom',
    label: 'Tin nhắn tự soạn',
    description: 'Tự nhập nội dung thông báo và chèn biến tự động.',
  },
  {
    value: 'cutoff_nudge',
    label: 'Nhắc cap chưa xong',
    description: 'Tự động liệt kê những thành viên còn cap chưa tích hoàn thành.',
  },
  {
    value: 'daily_summary',
    label: 'Tổng kết cuối ngày',
    description: 'Tự động gửi tiến độ hoàn thành trong ngày và lịch ca ngày mai.',
  },
];

const WEEKDAY_ORDER = new Map(WEEKDAY_OPTIONS.map((opt, idx) => [opt.value, idx]));

/**
 * Sanitize a schedule ID so it is safe as a Firestore map key and URL/DOM identifier.
 */
export function sanitizeScheduleId(raw, fallbackIdx = 1) {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return clean || `notif-${fallbackIdx}`;
}

/**
 * Return weekday number (0 = Sun, 1 = Mon, ..., 6 = Sat) for a YYYY-MM-DD calendar date.
 * Uses UTC so the result never shifts across server timezones.
 */
export function getWeekdayForIsoDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return -1;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return -1;
  }
  return dt.getUTCDay();
}

/**
 * Subtract 1 calendar day from a YYYY-MM-DD date string using UTC so server timezone never shifts the day.
 * @param {string} dateStr
 * @returns {string}
 */
export function getPreviousIsoDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return '';
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  dt.setUTCDate(dt.getUTCDate() - 1);
  const py = dt.getUTCFullYear();
  const pm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const pd = String(dt.getUTCDate()).padStart(2, '0');
  return `${py}-${pm}-${pd}`;
}

/**
 * Whether an offer-filtered schedule is allowed to fall back to yesterday's saved cap table
 * when today's table does not contain that offer.
 * Only enabled for morning/next-day reminders (00:00–14:59 VN) so evening reminders (e.g. 22:00)
 * never falsely re-send an expired offer from yesterday.
 * @param {any} schedule
 * @returns {boolean}
 */
export function shouldAllowPreviousDayOfferFallback(schedule) {
  if (!schedule || !sanitizeOfferMatch(schedule.offerMatch)) return false;
  const hhmm = normalizeTimeHHMM(schedule.time);
  if (!hhmm) return false;
  const hour = Number(hhmm.slice(0, 2));
  return Number.isInteger(hour) && hour >= 0 && hour < MORNING_PREV_DAY_FALLBACK_END_HOUR;
}

/**
 * Choose the effective day context & offer match for an offer-filtered notification schedule.
 * Always prefers today's table when matched; falls back to yesterday only for morning offer reminders.
 * @param {{
 *   schedule: any,
 *   dateStr: string,
 *   todayCtx: any,
 *   todayMatch: any,
 *   prevDateStr?: string,
 *   prevCtx?: any,
 *   prevMatch?: any,
 * }} params
 */
export function pickEffectiveOfferDayResult({
  schedule,
  dateStr,
  todayCtx,
  todayMatch,
  prevDateStr = '',
  prevCtx = null,
  prevMatch = null,
}) {
  const hasTodayOffer = Boolean(todayCtx?.hasSavedRecord && todayCtx?.matrix && todayMatch?.hasMatch);
  if (hasTodayOffer || !todayMatch?.hasFilter) {
    return {
      dayCtx: todayCtx,
      offerMatchResult: todayMatch,
      effectiveDateStr: dateStr,
      usedPreviousDay: false,
    };
  }
  if (
    shouldAllowPreviousDayOfferFallback(schedule) &&
    prevDateStr &&
    prevCtx?.hasSavedRecord &&
    prevCtx?.matrix &&
    prevMatch?.hasMatch
  ) {
    return {
      dayCtx: prevCtx,
      offerMatchResult: prevMatch,
      effectiveDateStr: prevDateStr,
      usedPreviousDay: true,
    };
  }
  return {
    dayCtx: todayCtx,
    offerMatchResult: todayMatch,
    effectiveDateStr: dateStr,
    usedPreviousDay: false,
  };
}

export function sanitizeWeekdays(raw) {
  if (!Array.isArray(raw)) return [];
  const valid = new Set();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      valid.add(n);
    }
  }
  return Array.from(valid).sort(
    (a, b) => (WEEKDAY_ORDER.get(a) ?? 99) - (WEEKDAY_ORDER.get(b) ?? 99)
  );
}

export function sanitizeScheduleDate(raw) {
  const clean = String(raw || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return '';
  return getWeekdayForIsoDate(clean) >= 0 ? clean : '';
}

export function formatScheduleKindLabel(kind) {
  if (kind === 'cutoff_nudge') return 'Nhắc cap chưa xong';
  if (kind === 'daily_summary') return 'Tổng kết cuối ngày';
  return 'Tin nhắn tự soạn';
}

export function sanitizeOfferMatch(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SCHEDULE_OFFER_MATCH_LENGTH);
}

export function normalizeOfferSearchText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeNotificationSchedule(raw, idx = 1) {
  if (!raw || typeof raw !== 'object') return null;
  const frequency = NOTIFICATION_SCHEDULE_FREQUENCIES.includes(raw.frequency)
    ? raw.frequency
    : 'daily';
  const kind = NOTIFICATION_SCHEDULE_KINDS.includes(raw.kind) ? raw.kind : 'custom';
  const offerMatch = sanitizeOfferMatch(raw.offerMatch);
  const defaultName =
    kind === 'cutoff_nudge'
      ? 'Nhắc cap chưa xong'
      : kind === 'daily_summary'
        ? 'Tổng kết cuối ngày'
        : offerMatch
          ? `Nhắc offer ${offerMatch}`.slice(0, MAX_SCHEDULE_NAME_LENGTH)
          : `Thông báo ${idx}`;
  const name =
    String(raw.name || '')
      .trim()
      .slice(0, MAX_SCHEDULE_NAME_LENGTH) || defaultName;
  const time = normalizeTimeHHMM(raw.time);
  const weekdays = frequency === 'weekdays' ? sanitizeWeekdays(raw.weekdays) : [];
  const date = frequency === 'once' ? sanitizeScheduleDate(raw.date) : '';
  const message = String(raw.message || '')
    .replace(/\r\n/g, '\n')
    .slice(0, MAX_SCHEDULE_MESSAGE_LENGTH);

  return {
    id: sanitizeScheduleId(raw.id, idx),
    name,
    enabled: Boolean(raw.enabled),
    frequency,
    weekdays,
    date,
    time,
    kind,
    message,
    ...(offerMatch ? { offerMatch } : {}),
  };
}

export function sanitizeNotificationSchedules(raw) {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set();
  const out = [];
  for (let i = 0; i < raw.length && out.length < MAX_NOTIFICATION_SCHEDULES; i += 1) {
    const cleaned = sanitizeNotificationSchedule(raw[i], i + 1);
    if (!cleaned) continue;
    let uniqueId = cleaned.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${cleaned.id.slice(0, 56)}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(uniqueId);
    out.push({ ...cleaned, id: uniqueId });
  }
  return out;
}

/**
 * Convert legacy telegramDeadlineReminderTime / telegramDailySummaryTime settings
 * into unified notification schedule entries so existing groups keep working seamlessly.
 */
export function buildLegacyMigratedSchedules(settings = {}) {
  const list = [];
  const nudgeTime = normalizeTimeHHMM(settings?.telegramDeadlineReminderTime);
  if (nudgeTime) {
    list.push({
      id: LEGACY_CUTOFF_SCHEDULE_ID,
      name: 'Nhắc cap chưa xong',
      enabled: true,
      frequency: 'daily',
      weekdays: [],
      date: '',
      time: nudgeTime,
      kind: 'cutoff_nudge',
      message: '',
    });
  }
  const summaryTime = normalizeTimeHHMM(settings?.telegramDailySummaryTime);
  if (summaryTime) {
    list.push({
      id: LEGACY_SUMMARY_SCHEDULE_ID,
      name: 'Tổng kết cuối ngày',
      enabled: true,
      frequency: 'daily',
      weekdays: [],
      date: '',
      time: summaryTime,
      kind: 'daily_summary',
      message: '',
    });
  }
  return list;
}

/**
 * Return the active notification schedule list for a group.
 * - If `settings.notificationSchedules` is explicitly saved (even as `[]`), honor it strictly.
 * - Otherwise synthesize entries from legacy reminder fields.
 */
export function getEffectiveNotificationSchedules(settings = {}) {
  if (Array.isArray(settings?.notificationSchedules)) {
    return sanitizeNotificationSchedules(settings.notificationSchedules);
  }
  return buildLegacyMigratedSchedules(settings);
}

export function isScheduleMatchingDate(schedule, dateStr) {
  if (!schedule || !dateStr) return false;
  const cleanDate = sanitizeScheduleDate(dateStr);
  if (!cleanDate) return false;
  if (schedule.frequency === 'daily') return true;
  if (schedule.frequency === 'weekdays') {
    const weekday = getWeekdayForIsoDate(cleanDate);
    if (weekday < 0) return false;
    return Array.isArray(schedule.weekdays) && schedule.weekdays.includes(weekday);
  }
  if (schedule.frequency === 'once') {
    return Boolean(schedule.date) && schedule.date === cleanDate;
  }
  return false;
}

/**
 * @param {any} schedule
 * @param {{
 *   dateStr?: string,
 *   curHour?: number,
 *   curMinute?: number,
 *   lastSentDate?: string,
 *   lastSentTargetTime?: string,
 *   catchUpMinutes?: number,
 * }} [options]
 */
export function shouldRunCustomNotificationSchedule(
  schedule,
  {
    dateStr,
    curHour,
    curMinute,
    lastSentDate = '',
    lastSentTargetTime = '',
    catchUpMinutes = SCHEDULE_CATCHUP_WINDOW_MINUTES,
  } = {}
) {
  if (!schedule || !schedule.enabled) return false;
  if (!schedule.time || !normalizeTimeHHMM(schedule.time)) return false;
  if (schedule.kind === 'custom' && !String(schedule.message || '').trim()) return false;
  if (!isScheduleMatchingDate(schedule, dateStr)) return false;

  return shouldRunScheduledJob({
    targetHHMM: schedule.time,
    curHour,
    curMinute,
    dateStr,
    lastSentDate,
    lastSentTargetTime,
    catchUpMinutes,
  });
}

export function formatScheduleFrequencyLabel(schedule) {
  if (!schedule) return '';
  if (schedule.frequency === 'once') {
    if (!schedule.date) return 'Chưa chọn ngày';
    const [y, m, d] = schedule.date.split('-');
    return `Ngày ${d}/${m}/${y}`;
  }
  if (schedule.frequency === 'weekdays') {
    const days = sanitizeWeekdays(schedule.weekdays);
    if (days.length === 0) return 'Chưa chọn thứ';
    if (days.length === 7) return 'Hằng ngày';
    const dayMap = new Map(WEEKDAY_OPTIONS.map((w) => [w.value, w.short]));
    return days.map((d) => dayMap.get(d)).filter(Boolean).join(', ');
  }
  return 'Hằng ngày';
}

export function createScheduleId() {
  const rand = Math.random().toString(36).slice(2, 7);
  return `notif-${Date.now().toString(36)}-${rand}`.slice(0, 64);
}

export function createDefaultScheduleDraft({ todayDateStr = '' } = {}) {
  return {
    id: createScheduleId(),
    name: '',
    enabled: true,
    frequency: 'daily',
    weekdays: [1, 2, 3, 4, 5],
    date: sanitizeScheduleDate(todayDateStr),
    time: '09:00',
    kind: 'custom',
    offerMatch: '',
    message: DEFAULT_CUSTOM_SCHEDULE_MESSAGE,
  };
}

/**
 * @param {any[]} [campaigns]
 * @param {any[]} [members]
 * @param {Record<string, Record<string, number>> | null} [matrix]
 */
export function summarizeMatrixTotals(campaigns = [], members = [], matrix = null) {
  let totalCap = 0;
  let totalPoints = 0;
  if (!matrix || typeof matrix !== 'object') {
    return { totalCap: 0, totalPoints: 0 };
  }
  const activeMemberIds = new Set(
    (Array.isArray(members) ? members : [])
      .filter((m) => m && m.id)
      .map((m) => String(m.id))
  );
  for (const camp of Array.isArray(campaigns) ? campaigns : []) {
    if (!camp || !camp.id || camp.hidden) continue;
    const row = matrix[camp.id];
    if (!row || typeof row !== 'object') continue;
    const pts = Number(camp.pointsPerCap) || 0;
    for (const [memId, rawQty] of Object.entries(row)) {
      if (activeMemberIds.size > 0 && !activeMemberIds.has(memId)) continue;
      const qty = Math.max(0, Math.floor(Number(rawQty) || 0));
      totalCap += qty;
      totalPoints += qty * pts;
    }
  }
  return { totalCap, totalPoints };
}

function formatNumberVi(value) {
  const n = Number(value) || 0;
  return new Intl.NumberFormat('vi-VN').format(Math.round(n));
}

/**
 * Format a compact display label for an offer (e.g. "1481 · Everyday Health" or "21979356").
 * @param {any} camp
 */
export function formatOfferShortLabel(camp) {
  if (!camp) return '';
  const code = String(camp.code || '').trim();
  const name = String(camp.name || '').trim();
  if (code && name && !normalizeOfferSearchText(name).startsWith(normalizeOfferSearchText(code))) {
    const shortName = name.length > 42 ? `${name.slice(0, 41)}…` : name;
    return `${code} · ${shortName}`;
  }
  return name || code || String(camp.id || '').trim();
}

/**
 * Build the complete deduplicated option list for the offer reminder selector.
 * Includes visible offers first, then hidden offers, then any older offers from dailyDrafts/history.
 * @param {{
 *   campaigns?: any[],
 *   dailyDrafts?: Record<string, any> | null,
 *   history?: any[],
 *   currentValue?: string,
 *   searchText?: string,
 * }} [params]
 * @returns {Array<{ value: string, label: string }>}
 */
export function buildOfferScheduleSelectOptions({
  campaigns = [],
  dailyDrafts = null,
  history = [],
  currentValue = '',
  searchText = '',
} = {}) {
  /** @type {Array<{ value: string, label: string }>} */
  const visibleList = [];
  /** @type {Array<{ value: string, label: string }>} */
  const hiddenList = [];
  /** @type {Array<{ value: string, label: string }>} */
  const archivedList = [];
  const seen = new Set();

  const pushOffer = (camp, bucket, suffix = '') => {
    if (!camp || typeof camp !== 'object') return;
    const value = sanitizeOfferMatch(camp.code || extractOfferNameCode(camp) || camp.id);
    const normKey = normalizeOfferSearchText(value);
    if (!value || !normKey || seen.has(normKey)) return;
    seen.add(normKey);
    const baseLabel = formatOfferShortLabel(camp);
    bucket.push({
      value,
      label: suffix ? `${baseLabel} ${suffix}` : baseLabel,
    });
  };

  const currentCampaigns = Array.isArray(campaigns) ? campaigns : [];
  for (const camp of currentCampaigns) {
    if (!camp || !camp.id || camp.hidden) continue;
    pushOffer(camp, visibleList);
  }
  for (const camp of currentCampaigns) {
    if (!camp || !camp.id || !camp.hidden) continue;
    pushOffer(camp, hiddenList, '(đang ẩn)');
  }

  if (dailyDrafts && typeof dailyDrafts === 'object') {
    const draftDates = Object.keys(dailyDrafts).sort((a, b) => b.localeCompare(a));
    for (const dateStr of draftDates) {
      const entry = dailyDrafts[dateStr];
      const draftCamps = Array.isArray(entry?.campaigns) ? entry.campaigns : [];
      for (const camp of draftCamps) {
        pushOffer(camp, archivedList, '(cũ)');
      }
    }
  }

  if (Array.isArray(history)) {
    const sortedHistory = [...history].sort((a, b) =>
      String(b?.date || b?.savedAt || '').localeCompare(String(a?.date || a?.savedAt || ''))
    );
    for (const rec of sortedHistory) {
      const recCamps = Array.isArray(rec?.campaigns) ? rec.campaigns : [];
      for (const camp of recCamps) {
        pushOffer(camp, archivedList, '(lịch sử)');
      }
    }
  }

  const list = [...visibleList, ...hiddenList, ...archivedList];

  const curVal = sanitizeOfferMatch(currentValue);
  if (curVal) {
    const curNorm = normalizeOfferSearchText(curVal);
    if (!seen.has(curNorm)) {
      seen.add(curNorm);
      list.unshift({
        value: curVal,
        label: `Từ khóa offer: "${curVal}"`,
      });
    }
  }

  const typed = sanitizeOfferMatch(searchText);
  if (typed) {
    const typedNorm = normalizeOfferSearchText(typed);
    const exactMatch = list.some((opt) => normalizeOfferSearchText(opt.value) === typedNorm);
    if (!exactMatch) {
      list.unshift({
        value: typed,
        label: `Dùng từ khóa: "${typed}"`,
      });
    }
  }

  return list;
}

/**
 * Find offers matching `offerMatch` that actually appear with cap > 0 in a day's matrix.
 * Also gathers assigned members and unfinished members for smart auto-tagging.
 * @param {any[]} [campaigns]
 * @param {any[]} [members]
 * @param {Record<string, Record<string, number>> | null} [matrix]
 * @param {Record<string, Record<string, any>> | null} [completionsForDate]
 * @param {string} [offerMatch]
 */
export function findMatchingOffersForSchedule(
  campaigns = [],
  members = [],
  matrix = null,
  completionsForDate = null,
  offerMatch = ''
) {
  const cleanQuery = sanitizeOfferMatch(offerMatch);
  if (!cleanQuery) {
    return {
      hasFilter: false,
      hasMatch: true,
      matchedOffers: [],
      offerLabel: '',
      totalCap: 0,
      assignedMembers: [],
      unfinishedMembers: [],
    };
  }
  const needle = normalizeOfferSearchText(cleanQuery);
  if (!needle || !matrix || typeof matrix !== 'object') {
    return {
      hasFilter: true,
      hasMatch: false,
      matchedOffers: [],
      offerLabel: cleanQuery,
      totalCap: 0,
      assignedMembers: [],
      unfinishedMembers: [],
    };
  }

  const memberList = Array.isArray(members) ? members.filter((m) => m && m.id) : [];
  const memberById = new Map(memberList.map((m) => [String(m.id), m]));
  const matchedOffers = [];
  const memberTotals = new Map();
  let totalCap = 0;

  const isShortNumericNeedle = /^\d{1,4}$/.test(needle);
  const shortNumericBoundaryRe = isShortNumericNeedle
    ? new RegExp(`(^|[^0-9])${needle}([^0-9]|$)`)
    : null;

  for (const camp of Array.isArray(campaigns) ? campaigns : []) {
    if (!camp || !camp.id || camp.hidden) continue;
    const codeNorm = normalizeOfferSearchText(camp.code);
    const extractedNorm = normalizeOfferSearchText(extractOfferNameCode(camp));
    const idNorm = normalizeOfferSearchText(camp.id);
    const nameNorm = normalizeOfferSearchText(camp.name);

    const isMatch =
      idNorm === needle ||
      codeNorm === needle ||
      extractedNorm === needle ||
      (isShortNumericNeedle
        ? Boolean(shortNumericBoundaryRe?.test(nameNorm))
        : needle.length >= 2 &&
          (codeNorm.includes(needle) ||
            extractedNorm.includes(needle) ||
            nameNorm.includes(needle)));

    if (!isMatch) continue;

    const row = matrix[camp.id];
    if (!row || typeof row !== 'object') continue;

    let offerCap = 0;
    for (const [memId, rawQty] of Object.entries(row)) {
      if (memberById.size > 0 && !memberById.has(memId)) continue;
      const qty = Math.max(0, Math.floor(Number(rawQty) || 0));
      if (qty <= 0) continue;
      offerCap += qty;
      const done = Boolean(completionsForDate?.[camp.id]?.[memId]);
      const prev = memberTotals.get(memId) || {
        member: memberById.get(memId) || { id: memId, name: memId },
        qty: 0,
        doneQty: 0,
      };
      prev.qty += qty;
      if (done) prev.doneQty += qty;
      memberTotals.set(memId, prev);
    }

    if (offerCap > 0) {
      matchedOffers.push(camp);
      totalCap += offerCap;
    }
  }

  const assignedMembers = Array.from(memberTotals.values()).map((entry) => ({
    member: entry.member,
    qty: entry.qty,
    done: entry.doneQty >= entry.qty,
  }));
  const unfinishedMembers = assignedMembers.filter((e) => !e.done);

  const offerLabel =
    matchedOffers.length === 1
      ? formatOfferShortLabel(matchedOffers[0])
      : matchedOffers.length > 1
        ? `${matchedOffers.length} offer (${cleanQuery})`
        : cleanQuery;

  return {
    hasFilter: true,
    hasMatch: matchedOffers.length > 0 && totalCap > 0,
    matchedOffers,
    offerLabel,
    totalCap,
    assignedMembers,
    unfinishedMembers,
  };
}

/**
 * Format assigned/unfinished member list as safe Telegram HTML tags (e.g. `@hieu (2), **Hoài** (1)`).
 * @param {Array<{ member: any, qty: number, done?: boolean }>} [entries]
 */
export function formatOfferMembersTagHtml(entries = []) {
  if (!Array.isArray(entries) || entries.length === 0) return 'mọi người';
  return entries
    .map(({ member, qty }) => {
      const handle = String(member?.telegramUsername || '')
        .trim()
        .replace(/^@+/, '')
        .replace(/[^a-zA-Z0-9_]/g, '')
        .toLowerCase();
      const label = handle
        ? `@${escapeTelegramHtml(handle)}`
        : `<b>${escapeTelegramHtml(member?.name || 'Thành viên')}</b>`;
      return qty > 0 ? `${label} (${qty})` : label;
    })
    .join(', ');
}

/**
 * Render a custom notification message to Telegram HTML safely.
 * Escapes all user-supplied text and variable values; supports `**bold**` and
 * `{group}`, `{date}`, `{totalCap}`, `{totalPoints}`, `{offer}`, `{offerCap}`, `{members}` (plus optional `{link}`).
 */
export function renderCustomNotificationMessage(
  schedule,
  {
    groupName = 'Nhóm',
    dateStr = '',
    totalCap = 0,
    totalPoints = 0,
    offerLabel = '',
    offerCap = 0,
    membersHtml = '',
    appLink = '',
  } = {}
) {
  const raw = String(schedule?.message || '').trim();
  if (!raw) return '';
  const safeLink =
    appLink && /^https?:\/\//i.test(String(appLink).trim())
      ? `<a href="${String(appLink).trim().replace(/"/g, '&quot;')}">Mở Cap Manager</a>`
      : '';
  const resolvedOfferLabel = offerLabel || sanitizeOfferMatch(schedule?.offerMatch) || '';
  return renderCustomTelegramTemplate(raw, {
    plainVars: {
      group: String(groupName || 'Nhóm'),
      date: formatShortDateVi(dateStr),
      totalCap: formatNumberVi(totalCap),
      totalPoints: formatNumberVi(totalPoints),
      offer: resolvedOfferLabel,
      offerCap: formatNumberVi(offerCap),
    },
    htmlVars: {
      members: membersHtml || 'mọi người',
    },
    linkHtml: raw.includes('{link}') ? safeLink : '',
  });
}

export function validateNotificationScheduleDraft(draft) {
  if (!draft || typeof draft !== 'object') {
    return { ok: false, error: 'Dữ liệu lịch thông báo không hợp lệ.' };
  }
  const name = String(draft.name || '').trim();
  if (!name) {
    return { ok: false, error: 'Vui lòng nhập tên lịch thông báo.' };
  }
  if (name.length > MAX_SCHEDULE_NAME_LENGTH) {
    return { ok: false, error: `Tên lịch tối đa ${MAX_SCHEDULE_NAME_LENGTH} ký tự.` };
  }
  const time = normalizeTimeHHMM(draft.time);
  if (!time) {
    return { ok: false, error: 'Vui lòng chọn giờ gửi hợp lệ (HH:MM).' };
  }
  const frequency = NOTIFICATION_SCHEDULE_FREQUENCIES.includes(draft.frequency)
    ? draft.frequency
    : 'daily';
  if (frequency === 'weekdays') {
    const days = sanitizeWeekdays(draft.weekdays);
    if (days.length === 0) {
      return { ok: false, error: 'Vui lòng chọn ít nhất 1 thứ trong tuần.' };
    }
  }
  if (frequency === 'once') {
    if (!sanitizeScheduleDate(draft.date)) {
      return { ok: false, error: 'Vui lòng chọn ngày gửi cụ thể.' };
    }
  }
  const kind = NOTIFICATION_SCHEDULE_KINDS.includes(draft.kind) ? draft.kind : 'custom';
  if (kind === 'custom') {
    const msg = String(draft.message || '').trim();
    if (!msg) {
      return { ok: false, error: 'Vui lòng nhập nội dung tin nhắn.' };
    }
    if (msg.length > MAX_SCHEDULE_MESSAGE_LENGTH) {
      return { ok: false, error: `Nội dung tin nhắn tối đa ${MAX_SCHEDULE_MESSAGE_LENGTH} ký tự.` };
    }
  }
  return { ok: true, error: '' };
}
