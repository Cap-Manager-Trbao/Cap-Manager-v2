import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRestoredGroupState,
  MAX_BACKUP_JSON_BYTES,
  parseBackupJsonContent,
} from './backupJson.js';

test('parseBackupJsonContent rejects empty, oversized, malformed, and unrelated JSON', () => {
  assert.equal(parseBackupJsonContent('').ok, false);
  assert.equal(parseBackupJsonContent('   ').ok, false);
  assert.equal(parseBackupJsonContent('{not-json').ok, false);
  assert.equal(parseBackupJsonContent('{"hello":"world"}').ok, false);
  assert.equal(
    parseBackupJsonContent('x'.repeat(MAX_BACKUP_JSON_BYTES + 1)).ok,
    false
  );
});

test('parseBackupJsonContent parses standard multi-group backup and prefers current active group ID', () => {
  const payload = {
    exportedAt: '2026-12-12T10:00:00.000Z',
    activeGroup: {
      id: 'group-1',
      name: 'Nhóm 1',
      members: [{ id: 'm1', name: 'Bảo', shifts: ['ca1'] }],
      campaigns: [{ id: 'c1', code: 'OF-1', name: 'Offer 1', totalCap: 5, pointsPerCap: 100 }],
      dailyDrafts: {
        '2026-12-12': {
          campaigns: [{ id: 'c1', code: 'OF-1', name: 'Offer 1', totalCap: 5, pointsPerCap: 100 }],
          matrix: { c1: { m1: 5 } },
        },
      },
    },
    groups: [
      {
        id: 'group-1',
        name: 'Nhóm 1',
        members: [{ id: 'm1', name: 'Bảo', shifts: ['ca1'] }],
        campaigns: [{ id: 'c1', code: 'OF-1', name: 'Offer 1', totalCap: 5, pointsPerCap: 100 }],
        dailyDrafts: {
          '2026-12-12': {
            campaigns: [{ id: 'c1', code: 'OF-1', name: 'Offer 1', totalCap: 5, pointsPerCap: 100 }],
            matrix: { c1: { m1: 5 } },
          },
        },
      },
      {
        id: 'group-2',
        name: 'Nhóm 2',
        members: [
          { id: 'm2', name: 'An', shifts: ['ca2'] },
          { id: 'm3', name: 'Minh', shifts: ['ca3'] },
        ],
        campaigns: [],
      },
    ],
  };

  const resForGroup2 = parseBackupJsonContent(JSON.stringify(payload), 'group-2');
  assert.equal(resForGroup2.ok, true);
  assert.equal(resForGroup2.candidates.length, 2);
  assert.equal(resForGroup2.exportedAt, '2026-12-12T10:00:00.000Z');
  const selected = resForGroup2.candidates.find((c) => c.key === resForGroup2.defaultCandidateKey);
  assert.equal(selected?.id, 'group-2');
  assert.equal(selected?.membersCount, 2);

  const resForGroup1 = parseBackupJsonContent(JSON.stringify(payload), 'group-1');
  const selected1 = resForGroup1.candidates.find((c) => c.key === resForGroup1.defaultCandidateKey);
  assert.equal(selected1?.id, 'group-1');
  assert.equal(selected1?.campaignsCount, 1);
  assert.equal(selected1?.draftDaysCount, 1);
});

test('parseBackupJsonContent supports direct single-group object and array formats', () => {
  const singleRes = parseBackupJsonContent(
    JSON.stringify({
      name: 'Backup lẻ',
      members: [{ id: 'm1', name: 'Bảo' }],
      campaigns: [{ id: 'c1', code: '101', name: '101 - Test', totalCap: 10, pointsPerCap: 50 }],
    })
  );
  assert.equal(singleRes.ok, true);
  assert.equal(singleRes.candidates.length, 1);
  assert.equal(singleRes.candidates[0].name, 'Backup lẻ');

  const arrayRes = parseBackupJsonContent(
    JSON.stringify([
      { id: 'g-a', name: 'A', members: [], campaigns: [] },
      { id: 'g-b', name: 'B', members: [{ id: 'm1', name: 'X' }], campaigns: [] },
    ]),
    'g-b'
  );
  assert.equal(arrayRes.ok, true);
  assert.equal(arrayRes.candidates.length, 2);
  const picked = arrayRes.candidates.find((c) => c.key === arrayRes.defaultCandidateKey);
  assert.equal(picked?.id, 'g-b');
});

test('buildRestoredGroupState preserves target identity, leaderAccount, publicAppUrl, and never inherits Telegram connection/schedule across groups', () => {
  const currentGroup2 = {
    id: 'group-2',
    name: 'Nhóm 2 hiện tại',
    description: 'Mô tả cũ',
    leaderUsername: 'leader2',
    leaderDisplayName: 'Leader 2',
    leaderAccount: { username: 'leader2', displayName: 'Leader 2' },
    settings: {
      publicAppUrl: 'https://live.example.com',
      capBalanceLevel: 'high',
      telegramEnabled: false,
      telegramChatId: '-100222222',
      telegramDeadlineReminderTime: '20:00',
      telegramDailySummaryTime: '',
    },
    members: [],
    campaigns: [],
  };

  const parsed = parseBackupJsonContent(
    JSON.stringify({
      id: 'group-1',
      name: 'Nhóm 1 từ file',
      leaderUsername: 'hacker',
      leaderAccount: { username: 'hacker', displayName: 'Hacker' },
      members: [{ id: 'm1', name: 'Bảo', shifts: ['ca1'] }],
      campaigns: [{ id: 'c1', code: '220', name: '220 - Offer', totalCap: 8, pointsPerCap: 120 }],
      customFolders: ['Folder A'],
      matrix: { c1: { m1: 8 } },
      completions: { '2026-12-12': { c1: { m1: true } } },
      settings: {
        publicAppUrl: 'https://other.example.com',
        capBalanceLevel: 'medium',
        telegramEnabled: true,
        telegramChatId: '-100123456',
        telegramDeadlineReminderTime: '21:45',
        telegramDailySummaryTime: '22:40',
      },
    }),
    'group-2'
  );

  assert.equal(parsed.ok, true);
  const restored = buildRestoredGroupState(currentGroup2, parsed.candidates[0].groupData, {
    restoreMembers: true,
    restoreCampaigns: true,
    restoreDistributions: true,
    restoreSettings: true,
    restoreTelegramConfig: true, // Even if passed, cross-group must ignore it
  });

  assert.equal(restored.id, 'group-2');
  assert.equal(restored.name, 'Nhóm 2 hiện tại');
  assert.deepEqual(restored.leaderAccount, { username: 'leader2', displayName: 'Leader 2' });
  assert.equal(restored.members.length, 1);
  assert.equal(restored.campaigns.length, 1);
  assert.deepEqual(restored.customFolders, ['Folder A']);
  assert.equal(restored.matrix.c1.m1, 8);
  assert.equal(restored.completions['2026-12-12'].c1.m1, true);
  assert.equal(restored.settings.capBalanceLevel, 'medium');
  assert.equal(restored.settings.publicAppUrl, 'https://live.example.com');
  // Must NOT inherit group-1 Telegram toggle, Chat ID, or auto-send schedules
  assert.equal(restored.settings.telegramEnabled, false);
  assert.equal(restored.settings.telegramChatId, '-100222222');
  assert.equal(restored.settings.telegramDeadlineReminderTime, '20:00');
  assert.equal(restored.settings.telegramDailySummaryTime, '');
});

test('buildRestoredGroupState keeps same-group Telegram connection/schedule opt-in when restoreSelection is provided', () => {
  const currentGroup1 = {
    id: 'group-1',
    name: 'Nhóm 1',
    members: [],
    campaigns: [],
    settings: {
      capBalanceLevel: 'high',
      telegramEnabled: false,
      telegramChatId: '',
      telegramDeadlineReminderTime: '',
      telegramDailySummaryTime: '',
    },
  };
  const sameGroupBackup = {
    id: 'group-1',
    settings: {
      capBalanceLevel: 'medium',
      telegramEnabled: true,
      telegramChatId: '-1004471880703',
      telegramDeadlineReminderTime: '21:45',
      telegramDailySummaryTime: '22:40',
    },
  };

  const withoutTelegramFlag = buildRestoredGroupState(currentGroup1, sameGroupBackup, {
    restoreSettings: true,
  });
  assert.equal(withoutTelegramFlag.settings.capBalanceLevel, 'medium');
  assert.equal(withoutTelegramFlag.settings.telegramEnabled, false);
  assert.equal(withoutTelegramFlag.settings.telegramChatId, '');
  assert.equal(withoutTelegramFlag.settings.telegramDeadlineReminderTime, '');
  assert.equal(withoutTelegramFlag.settings.telegramDailySummaryTime, '');

  const withTelegramFlag = buildRestoredGroupState(currentGroup1, sameGroupBackup, {
    restoreSettings: false,
    restoreTelegramConfig: true,
  });
  assert.equal(withTelegramFlag.settings.capBalanceLevel, 'high');
  assert.equal(withTelegramFlag.settings.telegramEnabled, true);
  assert.equal(withTelegramFlag.settings.telegramChatId, '-1004471880703');
  assert.equal(withTelegramFlag.settings.telegramDeadlineReminderTime, '21:45');
  assert.equal(withTelegramFlag.settings.telegramDailySummaryTime, '22:40');
});

test('buildRestoredGroupState supports selective section toggles and individual member/offer filtering', () => {
  const currentGroup = {
    id: 'group-1',
    name: 'Nhóm 1',
    members: [{ id: 'cur-m', name: 'Hiện tại', shifts: ['ca1'] }],
    campaigns: [{ id: 'cur-c', code: '999', name: '999 - Hiện tại', totalCap: 3, pointsPerCap: 40 }],
    customFolders: ['Hiện tại Folder'],
    matrix: { 'cur-c': { 'cur-m': 3 } },
    autoBackup: { 'cur-c': { 'cur-m': 3 } },
    completions: { '2026-12-12': { 'cur-c': { 'cur-m': true } } },
    dailyDrafts: {},
    settings: { capBalanceLevel: 'high', telegramChatId: '-100999' },
  };

  const backupData = {
    members: [
      { id: 'b-m1', name: 'Thành viên A', shifts: ['ca1'] },
      { id: 'b-m2', name: 'Thành viên B', shifts: ['ca2'] },
    ],
    campaigns: [
      { id: 'b-c1', code: '101', name: '101 - Giữ lại', totalCap: 5, pointsPerCap: 100, folderGroup: 'Folder Giữ' },
      { id: 'b-c2', code: '102', name: '102 - Bỏ qua', totalCap: 4, pointsPerCap: 80, folderGroup: 'Folder Bỏ' },
    ],
    customFolders: ['Folder Giữ', 'Folder Bỏ'],
    matrix: {
      'b-c1': { 'b-m1': 3, 'b-m2': 2 },
      'b-c2': { 'b-m1': 4, 'b-m2': 0 },
    },
    dailyDrafts: {
      '2026-12-12': {
        campaigns: [
          { id: 'b-c1', code: '101', name: '101 - Giữ lại', totalCap: 5, pointsPerCap: 100 },
          { id: 'b-c2', code: '102', name: '102 - Bỏ qua', totalCap: 4, pointsPerCap: 80 },
        ],
        matrix: {
          'b-c1': { 'b-m1': 3, 'b-m2': 2 },
          'b-c2': { 'b-m1': 4, 'b-m2': 0 },
        },
      },
    },
    completions: { '2026-12-12': { 'b-c1': { 'b-m1': true } } },
    settings: { capBalanceLevel: 'medium', telegramChatId: '-100111' },
  };

  // Case 1: Restore ONLY selected offer (b-c1) + distributions; keep current members & settings
  const partialOffersOnly = buildRestoredGroupState(currentGroup, backupData, {
    restoreMembers: false,
    restoreCampaigns: true,
    selectedCampaignIds: ['b-c1'],
    restoreDistributions: true,
    restoreSettings: false,
  });

  assert.deepEqual(
    partialOffersOnly.members.map((m) => m.id),
    ['cur-m']
  );
  assert.deepEqual(
    partialOffersOnly.campaigns.map((c) => c.id),
    ['b-c1']
  );
  assert.deepEqual(partialOffersOnly.customFolders, ['Folder Giữ']);
  assert.deepEqual(
    partialOffersOnly.dailyDrafts['2026-12-12'].campaigns.map((c) => c.id),
    ['b-c1']
  );
  assert.equal(partialOffersOnly.settings.telegramChatId, '-100999');

  // Case 2: Restore ONLY selected member (b-m2); keep current offers, matrix, and settings
  const partialMembersOnly = buildRestoredGroupState(currentGroup, backupData, {
    restoreMembers: true,
    selectedMemberIds: ['b-m2'],
    restoreCampaigns: false,
    restoreDistributions: false,
    restoreSettings: false,
  });

  assert.deepEqual(
    partialMembersOnly.members.map((m) => m.id),
    ['b-m2']
  );
  assert.deepEqual(
    partialMembersOnly.campaigns.map((c) => c.id),
    ['cur-c']
  );
  assert.equal(partialMembersOnly.completions['2026-12-12']['cur-c']['cur-m'], true);
  assert.equal(partialMembersOnly.settings.capBalanceLevel, 'high');
});

test('buildRestoredGroupState preserves telegramTemplates when restoreTelegramConfig is false', () => {
  const currentGroup = {
    id: 'group-2',
    members: [],
    campaigns: [],
    matrix: {},
    settings: {
      capBalanceLevel: 'high',
      telegramChatId: '-100222',
      telegramTemplates: { capPublish: 'Mẫu của Nhóm 2' },
    },
  };
  const backupData = {
    id: 'group-2',
    members: [],
    campaigns: [],
    matrix: {},
    settings: {
      capBalanceLevel: 'medium',
      telegramChatId: '-100999',
      telegramTemplates: { capPublish: 'Mẫu backup khác' },
    },
  };

  const restored = buildRestoredGroupState(currentGroup, backupData, {
    restoreSettings: true,
    restoreTelegramConfig: false,
  });
  assert.equal(restored.settings.capBalanceLevel, 'medium');
  assert.equal(restored.settings.telegramChatId, '-100222');
  assert.equal(restored.settings.telegramTemplates.capPublish, 'Mẫu của Nhóm 2');
});

