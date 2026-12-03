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

export function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIso(dateStr, offsetDays) {
  const [y, m, d] = (dateStr || getTodayDateString()).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + offsetDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function getDateRange(startDateStr, count = 7) {
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push(addDaysToIso(startDateStr, i));
  }
  return list;
}

const WEEKDAY_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

export function formatCalendarDateHeader(dateStr) {
  const safeStr = typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
    ? dateStr.trim()
    : getTodayDateString();
  const [y, m, d] = safeStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  const wd = WEEKDAY_VI[dt.getDay()];
  return {
    shortDate: `${dd}/${mm}`,
    weekday: wd,
  };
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

export function formatVietnamRealtimeClock(now = new Date()) {
  const safeDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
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
  }).formatToParts(safeDate);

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
  return {
    timeStr,
    shortDate,
    dateStr,
    weekday,
    fullDateLabel: weekday ? `${weekday}, ${dateStr}` : dateStr,
    isoDateTime: `${year}-${month}-${day}T${timeStr}+07:00`,
  };
}

