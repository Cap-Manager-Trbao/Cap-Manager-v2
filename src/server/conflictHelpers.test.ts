import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateVersionConflict } from './conflictHelpers.ts';

test('evaluateVersionConflict detects concurrent writes from another tab/device and allows same-tab or forced overwrites', () => {
  const base = 1_700_000_000_000;

  // Same version -> ok
  assert.equal(
    evaluateVersionConflict({
      expectedUpdatedAtMs: base,
      latestUpdatedAtMs: base + 500,
      enforceConflictCheck: true,
    }).conflict,
    false
  );

  // Newer version from another tab/device -> conflict
  assert.deepEqual(
    evaluateVersionConflict({
      expectedUpdatedAtMs: base,
      latestUpdatedAtMs: base + 5000,
      clientTabId: 'tab-A',
      lastClientTabId: 'tab-B',
      lastMutationAtMs: base + 5000,
      enforceConflictCheck: true,
    }),
    { conflict: true, latestUpdatedAtMs: base + 5000 }
  );

  // Newer version caused by the exact same tab moments ago -> no false self-conflict
  assert.equal(
    evaluateVersionConflict({
      expectedUpdatedAtMs: base,
      latestUpdatedAtMs: base + 4000,
      clientTabId: 'tab-A',
      lastClientTabId: 'tab-A',
      lastMutationAtMs: base + 4100,
      enforceConflictCheck: true,
    }).conflict,
    false
  );

  // Forced overwrite -> allowed
  assert.equal(
    evaluateVersionConflict({
      expectedUpdatedAtMs: base,
      latestUpdatedAtMs: base + 5000,
      enforceConflictCheck: true,
      forceOverwrite: true,
    }).conflict,
    false
  );
});
