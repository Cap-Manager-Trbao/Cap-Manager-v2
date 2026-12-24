export function loadFromStorage(key, fallback) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return fallback;
    }
    const raw = window.localStorage.getItem(key);
    if (raw === null) {
      return fallback;
    }
    const parsed = JSON.parse(raw);
    return parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

export function saveToStorage(key, value) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false;
    }
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeFromStorage(key) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export function loadFromSessionStorage(key, fallback) {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return fallback;
    }
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) {
      return fallback;
    }
    const parsed = JSON.parse(raw);
    return parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

export function saveToSessionStorage(key, value) {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return false;
    }
    window.sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeFromSessionStorage(key) {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return;
    }
    window.sessionStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

let vietnamServerTimeOffsetMs = 0;

export function setVietnamServerTimeOffsetMs(serverNowMs) {
  const numericServerMs = Number(serverNowMs);
  if (!Number.isFinite(numericServerMs) || numericServerMs <= 0) {
    vietnamServerTimeOffsetMs = 0;
    return 0;
  }
  const diff = Math.round(numericServerMs - Date.now());
  // Ignore tiny sub-5s jitter; apply real skew when client clock differs from server clock
  vietnamServerTimeOffsetMs = Math.abs(diff) > 5000 ? diff : 0;
  return vietnamServerTimeOffsetMs;
}

export function getVietnamServerTimeOffsetMs() {
  return vietnamServerTimeOffsetMs;
}

export function getVietnamNowDate(nowOverride = null) {
  if (nowOverride instanceof Date && !Number.isNaN(nowOverride.getTime())) {
    return nowOverride;
  }
  return new Date(Date.now() + vietnamServerTimeOffsetMs);
}

const VN_ISO_PARTS_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

const VN_TIME_HHMM_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

const VN_REALTIME_CLOCK_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

let cachedIsoPartsSecond = -1;
let cachedIsoPartsValue = null;

export function getVietnamIsoDateParts(now = getVietnamNowDate()) {
  const safeDate =
    now instanceof Date && !Number.isNaN(now.getTime()) ? now : getVietnamNowDate();
  const epochSec = Math.floor(safeDate.getTime() / 1000);
  if (epochSec === cachedIsoPartsSecond && cachedIsoPartsValue) {
    return cachedIsoPartsValue;
  }
  const parts = VN_ISO_PARTS_FORMATTER.formatToParts(safeDate);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const result = {
    year: Number(map.year) || 2026,
    month: Number(map.month) || 1,
    day: Number(map.day) || 1,
    dateStr: `${map.year || '2026'}-${String(map.month || '01').padStart(2, '0')}-${String(
      map.day || '01'
    ).padStart(2, '0')}`,
    hour: map.hour === '24' ? '00' : String(map.hour || '00').padStart(2, '0'),
    minute: String(map.minute || '00').padStart(2, '0'),
    second: String(map.second || '00').padStart(2, '0'),
  };
  cachedIsoPartsSecond = epochSec;
  cachedIsoPartsValue = result;
  return result;
}

export function getTodayDateString(now = null) {
  return getVietnamIsoDateParts(now || getVietnamNowDate()).dateStr;
}

export const CAP_DAY_RESET_HOUR_VN = 12;

/**
 * Return the active CAP business day (YYYY-MM-DD, Asia/Ho_Chi_Minh).
 * Runs from 12:00 VN on day D until 11:59:59 VN on day D+1:
 * - 00:00–11:59 VN → previous calendar day (D-1)
 * - 12:00–23:59 VN → current calendar day (D)
 */
export function getCapDayDateString(now = null) {
  const parts = getVietnamIsoDateParts(now || getVietnamNowDate());
  const hour = Number(parts.hour);
  if (Number.isInteger(hour) && hour < CAP_DAY_RESET_HOUR_VN) {
    return addDaysToIso(parts.dateStr, -1);
  }
  return parts.dateStr;
}

const ADD_DAYS_CACHE = new Map();
const MAX_ADD_DAYS_CACHE = 512;

export function addDaysToIso(dateStr, offsetDays) {
  const rawTrimmed = typeof dateStr === 'string' ? dateStr.trim() : '';
  const hasExplicitIso = /^\d{4}-\d{2}-\d{2}$/.test(rawTrimmed);
  const base = hasExplicitIso ? rawTrimmed : getTodayDateString();
  const numericOffset = Number(offsetDays || 0);
  const cacheKey = hasExplicitIso && Number.isInteger(numericOffset) ? `${base}:${numericOffset}` : '';
  if (cacheKey) {
    const cached = ADD_DAYS_CACHE.get(cacheKey);
    if (cached !== undefined) return cached;
  }
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + numericOffset));
  const result = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
  if (cacheKey) {
    if (ADD_DAYS_CACHE.size >= MAX_ADD_DAYS_CACHE) {
      ADD_DAYS_CACHE.clear();
    }
    ADD_DAYS_CACHE.set(cacheKey, result);
  }
  return result;
}

export function getDateRange(startDateStr, count = 7) {
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push(addDaysToIso(startDateStr, i));
  }
  return list;
}

export function formatIsoToDdMmYyyy(dateStr) {
  const clean = String(dateStr || '').trim();
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  return clean;
}

export function formatVietnamTimeHHMM(value) {
  if (!value) return '';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  const parts = VN_TIME_HHMM_FORMATTER.formatToParts(dt);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hh = map.hour === '24' ? '00' : String(map.hour || '00').padStart(2, '0');
  const mm = String(map.minute || '00').padStart(2, '0');
  return `${hh}:${mm}`;
}

const WEEKDAY_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const CALENDAR_HEADER_CACHE = new Map();

export function formatCalendarDateHeader(dateStr) {
  const safeStr =
    typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
      ? dateStr.trim()
      : getTodayDateString();
  const cached = CALENDAR_HEADER_CACHE.get(safeStr);
  if (cached) return cached;
  const [y, m, d] = safeStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  const wd = WEEKDAY_VI[dt.getUTCDay()];
  const result = {
    shortDate: `${dd}/${mm}`,
    weekday: wd,
  };
  if (CALENDAR_HEADER_CACHE.size >= 365) {
    CALENDAR_HEADER_CACHE.clear();
  }
  CALENDAR_HEADER_CACHE.set(safeStr, result);
  return result;
}

export function createId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const REALTIME_WEEKDAY_VI = {
  Sun: 'CN',
  Mon: 'Thứ 2',
  Tue: 'Thứ 3',
  Wed: 'Thứ 4',
  Thu: 'Thứ 5',
  Fri: 'Thứ 6',
  Sat: 'Thứ 7',
};

let cachedRealtimeClockSecond = -1;
let cachedRealtimeClockValue = null;

export function formatVietnamRealtimeClock(now = null) {
  const safeDate =
    now instanceof Date && !Number.isNaN(now.getTime()) ? now : getVietnamNowDate();
  const epochSec = Math.floor(safeDate.getTime() / 1000);
  if (epochSec === cachedRealtimeClockSecond && cachedRealtimeClockValue) {
    return cachedRealtimeClockValue;
  }
  const parts = VN_REALTIME_CLOCK_FORMATTER.formatToParts(safeDate);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hh = map.hour === '24' ? '00' : String(map.hour || '00').padStart(2, '0');
  const mm = String(map.minute || '00').padStart(2, '0');
  const ss = String(map.second || '00').padStart(2, '0');
  const day = String(map.day || '01').padStart(2, '0');
  const month = String(map.month || '01').padStart(2, '0');
  const year = String(map.year || '2026');
  const weekday = REALTIME_WEEKDAY_VI[map.weekday] || '';

  const timeStr = `${hh}:${mm}:${ss}`;
  const shortDate = `${day}/${month}`;
  const dateStr = `${day}/${month}/${year}`;
  const result = {
    timeStr,
    shortDate,
    dateStr,
    weekday,
    fullDateLabel: weekday ? `${weekday}, ${dateStr}` : dateStr,
    isoDateTime: `${year}-${month}-${day}T${timeStr}+07:00`,
  };
  cachedRealtimeClockSecond = epochSec;
  cachedRealtimeClockValue = result;
  return result;
}

