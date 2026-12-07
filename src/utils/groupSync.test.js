import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileSyncedGroups } from './groupSync';

test('reconcileSyncedGroups accepts incoming snapshot when no pending edits', () => {
  const local = [{ id: 'g1', settings: { newMemberMode: 'less' }, matrix: { c1: { m1: 5 } }, completions: {} }];
  const synced = [{ id: 'g1', settings: { newMemberMode: 'normal' }, matrix: { c1: { m1: 2 } }, completions: { d1: { c1: { m1: true } } } }];

  const result = reconcileSyncedGroups(local, synced, new Set());
  assert.deepEqual(result, synced);
});

test('reconcileSyncedGroups preserves optimistic settings and matrix for pending group', () => {
  const local = [
    {
      id: 'g1',
      name: 'Nhóm 1',
      settings: { newMemberMode: 'less', leaderPriority: 'high' },
      matrix: { c1: { m1: 9 } },
      dailyDrafts: { '2026-12-06': { matrix: { c1: { m1: 9 } }, campaigns: [] } },
      completions: {},
    },
    {
      id: 'g2',
      name: 'Nhóm 2',
      settings: { newMemberMode: 'normal' },
      matrix: {},
      completions: {},
    },
  ];
  const synced = [
    {
      id: 'g1',
      name: 'Nhóm 1',
      settings: { newMemberMode: 'normal', leaderPriority: 'normal' },
      matrix: { c1: { m1: 0 } },
      dailyDrafts: { '2026-12-06': { matrix: { c1: { m1: 0 } }, campaigns: [] } },
      completions: { '2026-12-06': { c1: { m2: true } } },
    },
    {
      id: 'g2',
      name: 'Nhóm 2 Updated',
      settings: { newMemberMode: 'less' },
      matrix: {},
      completions: {},
    },
  ];

  const result = reconcileSyncedGroups(local, synced, new Set(['g1']));
  assert.equal(result[0].settings.newMemberMode, 'less');
  assert.equal(result[0].settings.leaderPriority, 'high');
  assert.equal(result[0].matrix.c1.m1, 9);
  // Fresh completion status from synced snapshot is preserved when no completion write is pending
  assert.deepEqual(result[0].completions, synced[0].completions);
  // Unrelated groups take fresh server state immediately
  assert.equal(result[1].name, 'Nhóm 2 Updated');
  assert.equal(result[1].settings.newMemberMode, 'less');
});

test('reconcileSyncedGroups preserves completions when completion toggle is pending', () => {
  const local = [{ id: 'g1', settings: {}, matrix: {}, completions: { '2026-12-06': { c1: { m1: true } } } }];
  const synced = [{ id: 'g1', settings: {}, matrix: {}, completions: {} }];

  const result = reconcileSyncedGroups(local, synced, new Set(), new Set(['g1']));
  assert.deepEqual(result[0].completions, local[0].completions);
});
