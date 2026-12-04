import { getTodayDateString } from './storage.js';

const VALID_SHIFT_ORDER = ['ca1', 'ca2', 'ca3'];
const SHIFT_DISPLAY_LABEL = {
  ca1: 'Ca1',
  ca2: 'Ca2',
  ca3: 'Ca3',
};

/**
 * Validate and return number of calendar days in a `YYYY-MM` month.
 */
export function getDaysInMonth(yearMonth) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  if (!match) return 0;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return 0;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Return all ISO date strings (`YYYY-MM-DD`) in a `YYYY-MM` month in chronological order.
 */
export function getMonthIsoDates(yearMonth) {
  const days = getDaysInMonth(yearMonth);
  if (days <= 0) return [];
  const cleanYm = String(yearMonth).trim();
  const list = [];
  for (let day = 1; day <= days; day++) {
    list.push(`${cleanYm}-${String(day).padStart(2, '0')}`);
  }
  return list;
}

/**
 * Shift a `YYYY-MM` string by `deltaMonths` (e.g. -1 for previous month).
 */
export function shiftYearMonth(yearMonth, deltaMonths = 0) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Format `YYYY-MM` as `MM/YYYY` (e.g. `2026-11` -> `11/2026`).
 */
export function formatYearMonthLabel(yearMonth) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  if (!match) return String(yearMonth || '');
  return `${match[2]}/${match[1]}`;
}

/**
 * Format `YYYY-MM-DD` as `DD/MM` (e.g. `2026-11-02` -> `02/11`).
 */
export function formatShortDateDDMM(isoDate) {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!match) return String(isoDate || '');
  return `${match[3] || match[2]}`.length === 2 && match[2]
    ? `${match[2]}/${match[1]}`
    : String(isoDate);
}

/**
 * Format numeric day count cleanly using Vietnamese decimal comma for `.5` (e.g. `0.5` -> `0,5`, `3` -> `3`).
 */
export function formatOffDaysValue(value) {
  const rounded = Math.round((Number(value) || 0) * 10) / 10;
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return String(rounded).replace('.', ',');
}

function countMemberMonthEntries(members, yearMonth) {
  if (!Array.isArray(members) || !/^\d{4}-\d{2}$/.test(String(yearMonth || ''))) return 0;
  const prefix = `${yearMonth}-`;
  let count = 0;
  for (const m of members) {
    const sched = m?.shiftSchedule;
    if (!sched || typeof sched !== 'object') continue;
    for (const key of Object.keys(sched)) {
      if (key.startsWith(prefix) && Array.isArray(sched[key])) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Collect distinct `YYYY-MM` months present in member `shiftSchedule` maps plus recent months, sorted descending.
 */
export function collectSummaryMonths(members = [], todayIso = getTodayDateString()) {
  const currYm = String(todayIso || getTodayDateString()).slice(0, 7);
  const prevYm = shiftYearMonth(currYm, -1);
  const set = new Set();
  if (/^\d{4}-\d{2}$/.test(currYm)) set.add(currYm);
  if (/^\d{4}-\d{2}$/.test(prevYm)) set.add(prevYm);

  for (const m of members || []) {
    const sched = m?.shiftSchedule;
    if (!sched || typeof sched !== 'object') continue;
    for (const dateStr of Object.keys(sched)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && Array.isArray(sched[dateStr])) {
        set.add(dateStr.slice(0, 7));
      }
    }
  }
  return [...set].sort((a, b) => b.localeCompare(a));
}

/**
 * Pick the smartest default month for "Tổng kết tháng vừa rồi":
 * - Early in a new month (days 1–10): always default to the previous calendar month (`prevYm`).
 * - Later in the month (days 11+): if `prevYm` has data and `currYm` has none, choose `prevYm`;
 *   if `currYm` has schedule data (e.g. Nov 29 summarizing Nov), choose `currYm`; otherwise `prevYm`.
 */
export function getDefaultSummaryMonth(todayIso = getTodayDateString(), members = []) {
  const safeToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || ''))
    ? todayIso
    : getTodayDateString();
  const currYm = safeToday.slice(0, 7);
  const prevYm = shiftYearMonth(currYm, -1);
  const dayOfMonth = Number(safeToday.slice(8, 10)) || 1;

  if (dayOfMonth <= 10) {
    return prevYm || currYm;
  }

  const currCount = countMemberMonthEntries(members, currYm);
  const prevCount = countMemberMonthEntries(members, prevYm);

  if (currCount > 0) return currYm;
  if (prevCount > 0) return prevYm;
  return prevYm || currYm;
}

function normalizeDayShifts(rawShifts) {
  if (!Array.isArray(rawShifts)) return [];
  const seen = new Set();
  for (const s of rawShifts) {
    const clean = String(s || '').trim().toLowerCase();
    if (VALID_SHIFT_ORDER.includes(clean)) {
      seen.add(clean);
    }
  }
  return VALID_SHIFT_ORDER.filter((s) => seen.has(s));
}

function formatDdMm(isoDate) {
  const parts = String(isoDate || '').split('-');
  if (parts.length !== 3) return String(isoDate || '');
  return `${parts[2]}/${parts[1]}`;
}

/**
 * Compute monthly shift summary for a single member using ONLY explicit `member.shiftSchedule[YYYY-MM-DD]` entries.
 * Rules:
 * - Số ngày làm 3 ca: days working all 3 shifts (`ca1`, `ca2`, `ca3`).
 * - Số ngày làm Ca1, Ca3: days working both `ca1` and `ca3` (including 3-shift days).
 * - Số ngày nghỉ: days with 0 shifts -> +1; days with exactly 1 shift (e.g. only Ca2) -> +0.5; days with 2 or 3 shifts -> +0.
 */
export function summarizeMemberMonth(member, yearMonth) {
  const dates = getMonthIsoDates(yearMonth);
  const sched = member?.shiftSchedule && typeof member.shiftSchedule === 'object'
    ? member.shiftSchedule
    : {};

  let recordedDaysCount = 0;
  let threeShiftDays = 0;
  let ca1Ca3Days = 0;
  let ca1Ca3OnlyDays = 0;
  let offDays = 0;

  const missingDates = [];
  const threeShiftDates = [];
  const ca1Ca3Entries = [];
  const offDayEntries = [];

  for (const dateStr of dates) {
    if (!Array.isArray(sched[dateStr])) {
      missingDates.push(dateStr);
      continue;
    }

    recordedDaysCount++;
    const shifts = normalizeDayShifts(sched[dateStr]);
    const hasCa1 = shifts.includes('ca1');
    const hasCa2 = shifts.includes('ca2');
    const hasCa3 = shifts.includes('ca3');

    if (hasCa1 && hasCa2 && hasCa3) {
      threeShiftDays++;
      threeShiftDates.push(dateStr);
    }

    if (hasCa1 && hasCa3) {
      ca1Ca3Days++;
      const isThreeShifts = hasCa1 && hasCa2 && hasCa3;
      if (!isThreeShifts) {
        ca1Ca3OnlyDays++;
      }
      ca1Ca3Entries.push({ date: dateStr, isThreeShifts });
    }

    if (shifts.length === 0) {
      offDays += 1;
      offDayEntries.push({ date: dateStr, amount: 1, shifts: [] });
    } else if (shifts.length === 1) {
      offDays += 0.5;
      offDayEntries.push({ date: dateStr, amount: 0.5, shifts });
    }
  }

  offDays = Math.round(offDays * 10) / 10;

  const offNoteParts = offDayEntries.map((entry) => {
    const ddmm = formatDdMm(entry.date);
    if (entry.amount === 0.5) {
      const onlyShift = SHIFT_DISPLAY_LABEL[entry.shifts[0]] || entry.shifts[0];
      return `${ddmm} (0,5 - chỉ ${onlyShift})`;
    }
    return ddmm;
  });

  const threeShiftNoteParts = threeShiftDates.map((d) => formatDdMm(d));
  const ca1Ca3NoteParts = ca1Ca3Entries.map((entry) =>
    entry.isThreeShifts ? `${formatDdMm(entry.date)} (3 ca)` : formatDdMm(entry.date)
  );

  const offNote = offNoteParts.join(', ');
  const threeShiftNote = threeShiftNoteParts.join(', ');
  const ca1Ca3Note = ca1Ca3NoteParts.join(', ');

  const noteSegments = [];
  noteSegments.push(
    offDays > 0
      ? `Nghỉ (${formatOffDaysValue(offDays)}): ${offNote}`
      : 'Nghỉ (0): Không có'
  );
  noteSegments.push(
    threeShiftDays > 0
      ? `3 ca (${threeShiftDays}): ${threeShiftNote}`
      : '3 ca (0): Không có'
  );
  noteSegments.push(
    ca1Ca3Days > 0
      ? `Ca1, Ca3 (${ca1Ca3Days}): ${ca1Ca3Note}`
      : 'Ca1, Ca3 (0): Không có'
  );

  const ca1Ca3OnlyDates = ca1Ca3Entries
    .filter((entry) => !entry.isThreeShifts)
    .map((entry) => entry.date);

  return {
    memberId: member?.id || '',
    memberName: member?.name || 'Thành viên',
    isLeader: Boolean(member?.isLeader),
    isNew: Boolean(member?.isNew),
    active: member?.active !== false,
    daysInMonth: dates.length,
    recordedDaysCount,
    missingDaysCount: missingDates.length,
    missingDates,
    threeShiftDays,
    threeShiftDates,
    ca1Ca3Days,
    ca1Ca3OnlyDays,
    ca1Ca3OnlyDates,
    ca1Ca3Entries,
    offDays,
    offDaysFormatted: formatOffDaysValue(offDays),
    offDayEntries,
    offNote,
    threeShiftNote,
    ca1Ca3Note,
    noteText: noteSegments.join(' | '),
    noteMultilineText: noteSegments.join('\n'),
  };
}

/**
 * Summarize an entire group's monthly shift records for `yearMonth`.
 */
export function summarizeGroupMonth(members = [], yearMonth, todayIso = getTodayDateString()) {
  const cleanYm = /^\d{4}-\d{2}$/.test(String(yearMonth || ''))
    ? String(yearMonth)
    : getDefaultSummaryMonth(todayIso, members);

  const daysInMonth = getDaysInMonth(cleanYm);
  const memberSummaries = (members || []).map((m) => summarizeMemberMonth(m, cleanYm));

  const totals = memberSummaries.reduce(
    (acc, item) => {
      acc.threeShiftDays += item.threeShiftDays;
      acc.ca1Ca3Days += item.ca1Ca3Days;
      acc.offDays = Math.round((acc.offDays + item.offDays) * 10) / 10;
      if (item.recordedDaysCount > 0) acc.membersWithSchedule += 1;
      if (item.missingDaysCount > 0) acc.membersWithMissingDays += 1;
      return acc;
    },
    {
      threeShiftDays: 0,
      ca1Ca3Days: 0,
      offDays: 0,
      membersWithSchedule: 0,
      membersWithMissingDays: 0,
    }
  );

  return {
    yearMonth: cleanYm,
    monthLabel: formatYearMonthLabel(cleanYm),
    daysInMonth,
    memberSummaries,
    totals: {
      ...totals,
      offDaysFormatted: formatOffDaysValue(totals.offDays),
    },
    availableMonths: collectSummaryMonths(members, todayIso),
  };
}

/**
 * Format monthly shift summary into clean copyable Vietnamese text.
 */
export function formatMonthlyShiftSummaryText(summary, groupName = 'Nhóm') {
  if (!summary) return '';
  const lines = [
    `TỔNG KẾT CA LÀM THÁNG ${summary.monthLabel} – ${groupName}`,
    '',
  ];

  for (const m of summary.memberSummaries || []) {
    lines.push(
      `• ${m.memberName}: 3 ca: ${m.threeShiftDays} ngày | Ca1, Ca3: ${m.ca1Ca3Days} ngày | Nghỉ: ${m.offDaysFormatted} ngày (${m.recordedDaysCount}/${m.daysInMonth} ngày có lịch)`
    );
    lines.push(`  - Ngày nghỉ: ${m.offNote || 'Không có'}`);
    lines.push(`  - Ngày làm 3 ca: ${m.threeShiftNote || 'Không có'}`);
    lines.push(`  - Ngày làm Ca1, Ca3: ${m.ca1Ca3Note || 'Không có'}`);
  }

  return lines.join('\n');
}
