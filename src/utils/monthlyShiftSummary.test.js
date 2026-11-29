import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMonthlyShiftSummaryText,
  formatOffDaysValue,
  getDaysInMonth,
  getDefaultSummaryMonth,
  summarizeGroupMonth,
  summarizeMemberMonth,
} from './monthlyShiftSummary.js';

test('getDaysInMonth handles 30, 31, 28, and leap-year 29 day months', () => {
  assert.equal(getDaysInMonth('2026-11'), 30);
  assert.equal(getDaysInMonth('2026-12'), 31);
  assert.equal(getDaysInMonth('2026-02'), 28);
  assert.equal(getDaysInMonth('2024-02'), 29);
});

test('getDefaultSummaryMonth chooses November on Nov 29 when Nov has data and in early Dec', () => {
  const members = [
    {
      id: 'm1',
      name: 'Hiếu',
      shiftSchedule: {
        '2026-11-01': ['ca2', 'ca3'],
        '2026-11-02': ['ca1', 'ca2', 'ca3'],
      },
    },
  ];
  assert.equal(getDefaultSummaryMonth('2026-11-29', members), '2026-11');
  assert.equal(getDefaultSummaryMonth('2026-12-03', members), '2026-11');
  assert.equal(getDefaultSummaryMonth('2026-12-15', members), '2026-11');
});

test('summarizeMemberMonth accurately computes 3-shift days, Ca1+Ca3 days (including 3-shift), and off days (including 0.5 for single shift)', () => {
  const member = {
    id: 'm-hieu',
    name: 'Hiếu',
    shifts: ['ca1', 'ca2', 'ca3'],
    shiftSchedule: {
      '2026-11-01': ['ca1', 'ca2', 'ca3'], // 3 ca + Ca1,Ca3 + 0 nghi
      '2026-11-02': ['ca2'], // 1 ca (chỉ Ca2) -> nghỉ 0,5
      '2026-11-03': ['ca1', 'ca3'], // Ca1,Ca3 (không phải 3 ca) + 0 nghỉ
      '2026-11-04': [], // nghỉ cả ngày -> 1
      '2026-11-05': ['ca1'], // 1 ca (chỉ Ca1) -> nghỉ 0,5
      '2026-11-06': ['ca1', 'ca2'], // 2 ca -> 0 nghỉ, không tính 1,3
      '2026-11-07': ['ca2', 'ca3'], // 2 ca -> 0 nghỉ, không tính 1,3
      '2026-11-08': ['ca1', 'ca2', 'ca3'], // 3 ca + Ca1,Ca3 + 0 nghỉ
      // 2026-11-09..30 omitted intentionally -> must NOT be inferred from member.shifts fallback
    },
  };

  const res = summarizeMemberMonth(member, '2026-11');
  assert.equal(res.daysInMonth, 30);
  assert.equal(res.recordedDaysCount, 8);
  assert.equal(res.missingDaysCount, 22);

  assert.equal(res.threeShiftDays, 2);
  assert.deepEqual(res.threeShiftDates, ['2026-11-01', '2026-11-08']);

  assert.equal(res.ca1Ca3Days, 3);
  assert.equal(res.ca1Ca3OnlyDays, 1);
  assert.deepEqual(res.ca1Ca3OnlyDates, ['2026-11-03']);
  assert.deepEqual(
    res.ca1Ca3Entries.map((e) => e.date),
    ['2026-11-01', '2026-11-03', '2026-11-08']
  );

  assert.equal(res.offDays, 2); // 0.5 + 1 + 0.5 = 2
  assert.equal(res.offDaysFormatted, '2');
  assert.equal(res.offNote, '02/11 (0,5 - chỉ Ca2), 04/11, 05/11 (0,5 - chỉ Ca1)');
  assert.equal(res.threeShiftNote, '01/11, 08/11');
  assert.equal(res.ca1Ca3Note, '01/11 (3 ca), 03/11, 08/11 (3 ca)');
});

test('summarizeGroupMonth and formatMonthlyShiftSummaryText format half-day off counts with Vietnamese commas', () => {
  const members = [
    {
      id: 'm1',
      name: 'Uyên',
      shiftSchedule: {
        '2026-11-01': ['ca2'], // 0.5
        '2026-11-02': ['ca1', 'ca2'], // 0
      },
    },
    {
      id: 'm2',
      name: 'Long',
      shiftSchedule: {
        '2026-11-01': ['ca1', 'ca2', 'ca3'], // 3 ca + 1,3
        '2026-11-02': [], // 1.0
      },
    },
  ];

  const groupSummary = summarizeGroupMonth(members, '2026-11', '2026-11-29');
  assert.equal(groupSummary.monthLabel, '11/2026');
  assert.equal(groupSummary.totals.threeShiftDays, 1);
  assert.equal(groupSummary.totals.ca1Ca3Days, 1);
  assert.equal(groupSummary.totals.offDays, 1.5);
  assert.equal(groupSummary.totals.offDaysFormatted, '1,5');
  assert.equal(formatOffDaysValue(0.5), '0,5');

  const text = formatMonthlyShiftSummaryText(groupSummary, 'Nhóm 1');
  assert.match(text, /TỔNG KẾT CA LÀM THÁNG 11\/2026 – Nhóm 1/);
  assert.match(text, /Uyên: 3 ca: 0 ngày \| Ca1, Ca3: 0 ngày \| Nghỉ: 0,5 ngày/);
  assert.match(text, /01\/11 \(0,5 - chỉ Ca2\)/);
  assert.match(text, /Long: 3 ca: 1 ngày \| Ca1, Ca3: 1 ngày \| Nghỉ: 1 ngày/);
});
