import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToIso,
  formatCalendarDateHeader,
  formatIsoToDdMmYyyy,
  formatVietnamRealtimeClock,
  formatVietnamTimeHHMM,
  getCapDayDateString,
  getDateRange,
  getTodayDateString,
  setVietnamServerTimeOffsetMs,
} from './storage.js';

test('formatCalendarDateHeader formats valid ISO date and safely falls back on undefined/malformed input', () => {
  assert.deepEqual(formatCalendarDateHeader('2026-11-27'), {
    shortDate: '27/11',
    weekday: 'T6',
  });
  // Cached repeat call matches identically
  assert.deepEqual(formatCalendarDateHeader('2026-11-27'), {
    shortDate: '27/11',
    weekday: 'T6',
  });

  const fallbackUndefined = formatCalendarDateHeader(undefined);
  assert.match(fallbackUndefined.shortDate, /^\d{2}\/\d{2}$/);
  assert.ok(fallbackUndefined.weekday);

  const fallbackBad = formatCalendarDateHeader('invalid');
  assert.match(fallbackBad.shortDate, /^\d{2}\/\d{2}$/);
  assert.ok(fallbackBad.weekday);
});

test('getDateRange returns exact requested count of consecutive ISO dates', () => {
  const dates = getDateRange('2026-11-27', 7);
  assert.equal(dates.length, 7);
  assert.equal(dates[0], '2026-11-27');
  assert.equal(dates[6], '2026-12-03');
});

test('formatVietnamRealtimeClock formats UTC instant to Asia/Ho_Chi_Minh 24h clock and Vietnamese weekday', () => {
  // 2026-12-02T17:05:09Z -> 2026-12-03 00:05:09 +07:00 (Thursday -> Thứ 5)
  const res = formatVietnamRealtimeClock(new Date('2026-12-02T17:05:09Z'));
  assert.equal(res.timeStr, '00:05:09');
  assert.equal(res.shortDate, '03/12');
  assert.equal(res.dateStr, '03/12/2026');
  assert.equal(res.weekday, 'Thứ 5');
  assert.equal(res.fullDateLabel, 'Thứ 5, 03/12/2026');
  assert.equal(res.isoDateTime, '2026-12-03T00:05:09+07:00');
});

test('getTodayDateString and formatVietnamTimeHHMM always resolve to Asia/Ho_Chi_Minh (+07:00)', () => {
  // 2026-12-03T20:00:00-08:00 == 2026-12-04T04:00:00Z == 2026-12-04 11:00:00 +07:00
  const instant = new Date('2026-12-04T04:00:00Z');
  assert.equal(getTodayDateString(instant), '2026-12-04');
  assert.equal(formatVietnamTimeHHMM(instant), '11:00');
  // Midnight crossover check: 2026-12-03T17:05:00Z == 2026-12-04 00:05 +07:00
  assert.equal(getTodayDateString(new Date('2026-12-03T17:05:00Z')), '2026-12-04');
  assert.equal(formatVietnamTimeHHMM('2026-12-03T17:05:00Z'), '00:05');
});

test('getCapDayDateString rolls over at 12:00 Asia/Ho_Chi_Minh (+07:00)', () => {
  // 2026-12-24 00:05 VN (2026-12-23T17:05:00Z) -> still 2026-12-23 cap day
  assert.equal(getCapDayDateString(new Date('2026-12-23T17:05:00Z')), '2026-12-23');
  // 2026-12-24 11:59 VN (2026-12-24T04:59:59Z) -> still 2026-12-23 cap day
  assert.equal(getCapDayDateString(new Date('2026-12-24T04:59:59Z')), '2026-12-23');
  // 2026-12-24 12:00 VN (2026-12-24T05:00:00Z) -> rolls over to 2026-12-24 cap day
  assert.equal(getCapDayDateString(new Date('2026-12-24T05:00:00Z')), '2026-12-24');
  // 2026-12-24 23:59 VN (2026-12-24T16:59:00Z) -> 2026-12-24 cap day
  assert.equal(getCapDayDateString(new Date('2026-12-24T16:59:00Z')), '2026-12-24');
  // Year boundary: 2027-01-01 09:00 VN (2027-01-01T02:00:00Z) -> 2026-12-31
  assert.equal(getCapDayDateString(new Date('2027-01-01T02:00:00Z')), '2026-12-31');
  // Year boundary: 2027-01-01 12:00 VN (2027-01-01T05:00:00Z) -> 2027-01-01
  assert.equal(getCapDayDateString(new Date('2027-01-01T05:00:00Z')), '2027-01-01');
});

test('formatIsoToDdMmYyyy converts YYYY-MM-DD to dd/MM/yyyy cleanly', () => {
  assert.equal(formatIsoToDdMmYyyy('2026-12-03'), '03/12/2026');
  assert.equal(formatIsoToDdMmYyyy('2026-01-09'), '09/01/2026');
  assert.equal(formatIsoToDdMmYyyy(''), '');
});

test('addDaysToIso steps across month and year boundaries without DST drift', () => {
  assert.equal(addDaysToIso('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysToIso('2026-03-01', -1), '2026-02-28');
});

test('setVietnamServerTimeOffsetMs syncs and resets server clock offset cleanly', () => {
  try {
    const offset = setVietnamServerTimeOffsetMs(Date.now() + 24 * 60 * 60 * 1000);
    assert.ok(offset > 23 * 60 * 60 * 1000);
    const tomorrowExpected = addDaysToIso(getTodayDateString(new Date()), 1);
    assert.equal(getTodayDateString(), tomorrowExpected);
  } finally {
    setVietnamServerTimeOffsetMs(0);
  }
});

test('addDaysToIso cache and second-level clock formatting stay accurate across cache eviction and sub-second ticks', () => {
  for (let i = 0; i < 600; i++) {
    const nextDay = addDaysToIso('2026-01-01', i);
    assert.match(nextDay, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.equal(addDaysToIso('2026-01-01', 365), '2027-01-01');
  assert.equal(addDaysToIso('2026-12-31', 1), '2027-01-01');

  const t1 = formatVietnamRealtimeClock(new Date('2026-12-02T17:05:09.100Z'));
  const t2 = formatVietnamRealtimeClock(new Date('2026-12-02T17:05:09.900Z'));
  assert.deepEqual(t1, t2);
});

