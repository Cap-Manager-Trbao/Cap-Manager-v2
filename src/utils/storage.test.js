import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCalendarDateHeader,
  formatVietnamRealtimeClock,
  getDateRange,
} from './storage.js';

test('formatCalendarDateHeader formats valid ISO date and safely falls back on undefined/malformed input', () => {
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

