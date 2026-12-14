import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBatchShiftScheduleToMembers,
  assertGroupOneLeaderSession,
  assertLeaderSessionForGroup,
  buildMergedGroupUpdatePayload,
  detectGroupTelegramSettingsDiff,
  isFirestorePermissionDeniedError,
  isValidFirestoreId,
  resolvePublicAppUrlForSync,
} from './leaderHelpers.ts';

describe('leaderHelpers', () => {
  it('enforces group ownership and valid IDs on Leader authorization checks', () => {
    assert.equal(isValidFirestoreId('group-1'), true);
    assert.equal(isValidFirestoreId('bad/id'), false);
    assert.equal(isValidFirestoreId(''), false);

    assert.deepEqual(assertLeaderSessionForGroup(null, 'group-1'), {
      ok: false,
      status: 401,
      error:
        'Phiên đăng nhập Leader trên máy chủ chưa kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại Leader.',
    });

    assert.deepEqual(
      assertLeaderSessionForGroup({ groupId: 'group-1', username: 'leader1' }, 'group-2'),
      {
        ok: false,
        status: 403,
        error: 'Chỉ tài khoản Leader của nhóm này mới có quyền lưu thay đổi.',
      }
    );

    assert.deepEqual(
      assertLeaderSessionForGroup({ groupId: 'group-2', username: 'leader2' }, 'group-2'),
      { ok: true, groupId: 'group-2' }
    );

    assert.deepEqual(assertGroupOneLeaderSession(null, 'Chỉ Nhóm 1'), {
      ok: false,
      status: 401,
      error:
        'Phiên đăng nhập Leader trên máy chủ chưa kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại Leader.',
    });

    assert.deepEqual(
      assertGroupOneLeaderSession({ groupId: 'group-2', username: 'leader2' }, 'Chỉ Nhóm 1'),
      {
        ok: false,
        status: 403,
        error: 'Chỉ Nhóm 1',
      }
    );

    assert.deepEqual(
      assertGroupOneLeaderSession({ groupId: 'group-1', username: 'leader1' }, 'Chỉ Nhóm 1'),
      { ok: true, groupId: 'group-1' }
    );
  });

  it('preserves live workspace/members/completions during concurrent Leader updates', () => {
    const sentinel = { __ts: true };
    const merged = buildMergedGroupUpdatePayload({
      groupId: 'group-1',
      latestData: {
        members: [{ id: 'm1', name: 'Live Member', shifts: ['ca2'] }],
        campaigns: [{ id: 'c1', code: 'LIVE', name: 'Live Offer', totalCap: 5, pointsPerCap: 20 }],
        customFolders: ['Live Folder'],
        matrix: { c1: { m1: 4 } },
        autoBackup: { c1: { m1: 4 } },
        completions: { '2026-12-05': { c1: { m1: true } } },
        dailyDrafts: {},
      },
      nextGroupObj: {
        id: 'group-1',
        name: 'Nhóm 1 Mới',
        description: 'Mô tả',
        leaderAccount: { username: 'leader1', displayName: 'Leader 1' },
        members: [{ id: 'm1', name: 'Stale Member', shifts: ['ca1'] }],
        campaigns: [],
        customFolders: ['Stale Folder'],
        matrix: {},
        completions: {},
        settings: {
          telegramEnabled: true,
          telegramChatId: '-100123456',
          publicAppUrl: 'https://custom-team.onrender.com',
        },
      },
      options: {
        preserveLatestMembers: true,
        preserveLatestWorkspace: true,
        preserveLatestCompletions: true,
      },
      timestampSentinel: sentinel,
    });

    assert.equal(merged.name, 'Nhóm 1 Mới');
    assert.equal(merged.settings.telegramEnabled, true);
    assert.equal(merged.settings.publicAppUrl, 'https://custom-team.onrender.com');
    assert.equal(merged.members[0].name, 'Live Member');
    assert.equal(merged.campaigns[0].code, 'LIVE');
    assert.deepEqual(merged.customFolders, ['Live Folder']);
    assert.deepEqual(merged.matrix, { c1: { m1: 4 } });
    assert.deepEqual(merged.completions, { '2026-12-05': { c1: { m1: true } } });
    assert.equal(merged.updatedAt, sentinel);
  });

  it('prevents non-group-1 updates from modifying publicAppUrl while allowing group-1 edits', () => {
    const sentinel = { __ts: true };
    const mergedGroup2 = buildMergedGroupUpdatePayload({
      groupId: 'group-2',
      latestData: {
        settings: { publicAppUrl: 'https://cap-synced.onrender.com' },
      },
      nextGroupObj: {
        id: 'group-2',
        name: 'Nhóm 2',
        leaderAccount: { username: 'leader2', displayName: 'Leader 2' },
        settings: { publicAppUrl: 'https://unauthorized-override.example.com' },
      },
      timestampSentinel: sentinel,
    });

    assert.equal(mergedGroup2.settings.publicAppUrl, 'https://cap-synced.onrender.com');

    const okDefault = resolvePublicAppUrlForSync('');
    assert.equal(okDefault.ok, true);

    const badAiStudio = resolvePublicAppUrlForSync('https://aistudio.google.com/apps/123');
    assert.equal(badAiStudio.ok, false);

    const okCustom = resolvePublicAppUrlForSync('https://my-cap-app.onrender.com/?groupId=group-1');
    assert.deepEqual(okCustom, { ok: true, url: 'https://my-cap-app.onrender.com' });
  });

  it('applies batch shift updates cleanly and updates today default shifts when non-empty', () => {
    const members = [
      { id: 'm1', name: 'An', shifts: ['ca1'], shiftSchedule: {} },
      { id: 'm2', name: 'Bình', shifts: ['ca2'], shiftSchedule: { '2026-12-04': ['ca2'] } },
    ];
    const updated = applyBatchShiftScheduleToMembers(
      members,
      {
        m1: {
          '2026-12-05': ['ca2', 'ca3'],
          'not-a-date': ['ca1'],
        },
        m2: {
          '2026-12-05': [],
        },
      },
      '2026-12-05'
    );

    assert.deepEqual(updated[0].shiftSchedule['2026-12-05'], ['ca2', 'ca3']);
    assert.deepEqual(updated[0].shifts, ['ca2', 'ca3']);
    assert.equal(updated[0].shiftSchedule['not-a-date'], undefined);

    assert.deepEqual(updated[1].shiftSchedule['2026-12-05'], []);
    assert.deepEqual(updated[1].shifts, ['ca2']);
  });

  it('classifies Firestore permission-denied errors accurately for resilient cleanup', () => {
    assert.equal(
      isFirestorePermissionDeniedError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }),
      true
    );
    assert.equal(
      isFirestorePermissionDeniedError({ code: '7', message: '7 PERMISSION_DENIED: Missing or insufficient permissions.' }),
      true
    );
    assert.equal(
      isFirestorePermissionDeniedError({ code: 'unavailable', message: 'Backend timeout' }),
      false
    );
    assert.equal(isFirestorePermissionDeniedError(null), false);
  });

  it('detectGroupTelegramSettingsDiff skips cache invalidation on matrix-only edits and flags telegram edits', () => {
    const base = {
      name: 'Nhóm 1',
      visibility: 'shared',
      matrix: { c1: { m1: 2 } },
      settings: {
        telegramEnabled: true,
        telegramChatId: '-100999',
        telegramDeadlineReminderEnabled: true,
        telegramDeadlineReminderTime: '17:00',
        telegramDailySummaryEnabled: true,
        telegramDailySummaryTime: '22:00',
        publicAppUrl: 'https://example.onrender.com',
        telegramTemplates: { capPublish: 'Hello' },
      },
    };

    assert.deepEqual(
      detectGroupTelegramSettingsDiff(base, {
        ...base,
        matrix: { c1: { m1: 5 } },
      }),
      { telegramChatOrNameChanged: false, telegramSettingsChanged: false }
    );

    assert.deepEqual(
      detectGroupTelegramSettingsDiff(base, {
        ...base,
        settings: { ...base.settings, telegramDailySummaryTime: '22:30' },
      }),
      { telegramChatOrNameChanged: false, telegramSettingsChanged: true }
    );

    assert.deepEqual(
      detectGroupTelegramSettingsDiff(base, {
        ...base,
        settings: { ...base.settings, telegramChatId: '-100111' },
      }),
      { telegramChatOrNameChanged: true, telegramSettingsChanged: true }
    );

    assert.deepEqual(
      detectGroupTelegramSettingsDiff(base, {
        ...base,
        name: 'Nhóm 1 Plus',
      }),
      { telegramChatOrNameChanged: true, telegramSettingsChanged: true }
    );
  });
});

