import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGroupFirestorePayload,
  sanitizeCampaigns,
  sanitizeMatrix,
  sanitizeMembers,
} from './firestoreService.js';

test('sanitizeMembers provides non-empty fallback name and bounds shiftSchedule to 150 valid dates', () => {
  const schedule = {
    'not-a-date': ['ca1'],
    '2026-12-01': [],
  };
  for (let i = 1; i <= 170; i++) {
    const month = Math.floor((i - 1) / 28) + 1;
    const day = ((i - 1) % 28) + 1;
    const dateKey = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    schedule[dateKey] = i % 2 === 0 ? ['ca1', 'invalid_shift', 'ca3'] : ['ca2'];
  }

  const result = sanitizeMembers([
    {
      id: 'm 1',
      name: '   ',
      shifts: ['invalid', 'ca2', 'ca2'],
      shiftSchedule: schedule,
      telegramUsername: '@Test_User',
    },
    {
      id: 'm2',
      name: '  Bao  ',
      shifts: ['invalid_only'],
      shiftSchedule: { '2026-11-30': ['ca1', 'ca3'] },
    },
  ]);

  assert.equal(result.length, 2);
  assert.equal(result[0].id, 'm-1');
  assert.equal(result[0].name, 'Thành viên 1');
  assert.deepEqual(result[0].shifts, ['ca2']);
  assert.equal(result[0].telegramUsername, 'test_user');

  const scheduleKeys = Object.keys(result[0].shiftSchedule);
  assert.equal(scheduleKeys.length, 150);
  assert.equal(result[0].shiftSchedule['not-a-date'], undefined);
  assert.deepEqual(result[0].shiftSchedule['2026-12-01'], []);

  assert.equal(result[1].name, 'Bao');
  assert.deepEqual(result[1].shifts, ['ca1', 'ca2', 'ca3']);
  assert.deepEqual(result[1].shiftSchedule['2026-11-30'], ['ca1', 'ca3']);
});

test('sanitizeCampaigns applies post-trim fallbacks and clamps numeric bounds to Firestore rule limits', () => {
  const result = sanitizeCampaigns([
    {
      id: 'off 1',
      code: '   ',
      name: '   ',
      totalCap: 999999,
      pointsPerCap: 500000,
      openHour: '   ',
      capHour: '  ',
      timeWindow: '   ',
      condition: '  ',
      eligibilityType: 'invalid_enum',
    },
    {
      id: 'off-2',
      code: 'RED',
      name: 'Red Arrow',
      totalCap: -15,
      pointsPerCap: Number.NaN,
      openHour: '20h',
      capHour: '23h',
      timeWindow: '20h - 23h',
      condition: 'Chỉ chính thức',
      eligibilityType: 'exclude_new',
    },
  ]);

  assert.equal(result.length, 2);
  assert.equal(result[0].code, 'OF-1');
  assert.equal(result[0].name, 'Offer 1');
  assert.equal(result[0].totalCap, 10000);
  assert.equal(result[0].pointsPerCap, 100000);
  assert.equal(result[0].openHour, 'Cả ngày');
  assert.equal(result[0].capHour, '10h');
  assert.equal(result[0].timeWindow, 'Cả ngày');
  assert.equal(result[0].condition, 'Tất cả thành viên');
  assert.equal(result[0].eligibilityType, 'all');

  assert.equal(result[1].totalCap, 0);
  assert.equal(result[1].pointsPerCap, 0);
  assert.equal(result[1].eligibilityType, 'exclude_new');
});

test('sanitizeMatrix clamps invalid and out-of-range cell values between 0 and 10000', () => {
  const campaigns = sanitizeCampaigns([
    { id: 'c1', code: 'C1', name: 'Camp 1', totalCap: 10, pointsPerCap: 20 },
  ]);
  const members = sanitizeMembers([{ id: 'm1', name: 'An' }, { id: 'm2', name: 'Binh' }]);

  const matrix = sanitizeMatrix(
    {
      c1: { m1: 99999, m2: -4, extra: 5 },
      orphan: { m1: 3 },
    },
    campaigns,
    members
  );

  assert.deepEqual(matrix, {
    c1: { m1: 10000, m2: 0 },
  });
});

test('buildGroupFirestorePayload enforces rule-safe defaults for usernames, settings, and completions', () => {
  const payload = buildGroupFirestorePayload(
    {
      id: 'group test',
      name: '   ',
      leaderAccount: {
        username: 'A!@#',
        displayName: '   ',
      },
      members: [{ id: 'm1', name: 'An' }],
      campaigns: [{ id: 'c1', code: 'RED', name: 'Red', totalCap: 5, pointsPerCap: 10, folderGroup: '  Team VIP  ' }],
      customFolders: ['  Team VIP ', 'team vip', '', 'Folder 2'],
      matrix: { c1: { m1: 5 } },
      completions: {
        bad_key: { c1: { m1: true } },
        '2026-12-01': { c1: { m1: true, m2: false } },
      },
      settings: {
        telegramChatId: 'invalid chat id with spaces',
        optimizationTrials: 999,
      },
    },
    true
  );

  assert.equal(payload.id, 'group-test');
  assert.equal(payload.name, 'Nhóm mới');
  assert.match(payload.leaderUsername, /^[a-z0-9_.-]{3,64}$/);
  assert.equal(payload.leaderDisplayName, 'Leader');
  assert.equal(payload.visibility, 'shared');
  assert.ok(payload.createdAt);
  assert.ok(payload.updatedAt);
  assert.equal(payload.campaigns[0].folderGroup, 'Team VIP');
  assert.deepEqual(payload.customFolders, ['Team VIP', 'Folder 2']);
  assert.equal(payload.settings.telegramChatId, '');
  assert.equal(payload.settings.optimizationTrials, 100);
  assert.deepEqual(payload.completions, {
    '2026-12-01': { c1: { m1: true } },
  });
});
