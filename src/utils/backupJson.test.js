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

test('buildRestoredGroupState preserves target identity, leaderAccount, and group-2 publicAppUrl', () => {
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
        telegramChatId: '-100123456',
      },
    }),
    'group-2'
  );

  assert.equal(parsed.ok, true);
  const restored = buildRestoredGroupState(currentGroup2, parsed.candidates[0].groupData);

  assert.equal(restored.id, 'group-2');
  assert.equal(restored.name, 'Nhóm 2 hiện tại');
  assert.deepEqual(restored.leaderAccount, { username: 'leader2', displayName: 'Leader 2' });
  assert.equal(restored.members.length, 1);
  assert.equal(restored.campaigns.length, 1);
  assert.deepEqual(restored.customFolders, ['Folder A']);
  assert.equal(restored.matrix.c1.m1, 8);
  assert.equal(restored.completions['2026-12-12'].c1.m1, true);
  assert.equal(restored.settings.capBalanceLevel, 'medium');
  assert.equal(restored.settings.telegramChatId, '-100123456');
  assert.equal(restored.settings.publicAppUrl, 'https://live.example.com');
});
