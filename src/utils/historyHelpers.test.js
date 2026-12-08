import assert from 'node:assert/strict';
import test from 'node:test';
import { countWorkingMembersForRecord } from './historyHelpers.js';

test('countWorkingMembersForRecord counts members available in cycle or assigned > 0 cap', () => {
  const record = {
    date: '2026-12-07',
    members: [
      { id: 'm1', name: 'Bảo', active: true, shiftSchedule: { '2026-12-07': ['ca2', 'ca3'], '2026-12-08': ['ca1'] } },
      { id: 'm2', name: 'Uyên', active: true, shiftSchedule: { '2026-12-07': [], '2026-12-08': ['ca1'] } },
      { id: 'm3', name: 'Hiếu', active: true, shiftSchedule: { '2026-12-07': [], '2026-12-08': [] } },
      { id: 'm4', name: 'Tăng ca', active: true, shiftSchedule: { '2026-12-07': ['ca1'], '2026-12-08': [] } },
    ],
    matrix: {
      c1: { m1: 3, m2: 2, m3: 0, m4: 1 },
    },
  };

  // m1 (ca2/ca3), m2 (next-day ca1), and m4 (received 1 cap manually) = 3 working members out of 4
  const res = countWorkingMembersForRecord(record);
  assert.equal(res.workingCount, 3);
  assert.equal(res.totalMembersCount, 4);
});

test('countWorkingMembersForRecord falls back to stats.memberStats when members list is absent', () => {
  const res = countWorkingMembersForRecord({
    date: '2026-12-07',
    stats: {
      memberStats: [
        { memberId: 'm1', availableForCap: true, totalCap: 5 },
        { memberId: 'm2', availableForCap: false, totalCap: 0 },
        { memberId: 'm3', availableForCap: false, totalCap: 2 },
      ],
    },
  });
  assert.equal(res.workingCount, 2);
  assert.equal(res.totalMembersCount, 3);
});
