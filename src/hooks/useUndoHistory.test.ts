import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearGroupFromStacks,
  popSnapshotFromStacks,
  pushSnapshotToStacks,
  type UndoStacksMap,
} from './useUndoHistory.ts';

test('pushSnapshotToStacks stores deep clones capped at maxDepth', () => {
  let stacks: UndoStacksMap = {};
  const mutableMatrix = { camp1: { m1: 3 } };
  stacks = pushSnapshotToStacks(
    stacks,
    'group-1',
    {
      label: 'Chia tự động',
      date: '2026-12-07',
      campaigns: [{ id: 'camp1', totalCap: 3 }],
      matrix: mutableMatrix,
      members: [{ id: 'm1', name: 'An' }],
    },
    2
  );

  // Mutating original matrix after push must not corrupt snapshot
  mutableMatrix.camp1.m1 = 99;
  assert.equal(stacks['group-1'][0].matrix.camp1.m1, 3);

  stacks = pushSnapshotToStacks(
    stacks,
    'group-1',
    { label: 'Lần 2', date: '2026-12-07', campaigns: [], matrix: {}, members: [] },
    2
  );
  stacks = pushSnapshotToStacks(
    stacks,
    'group-1',
    { label: 'Lần 3', date: '2026-12-07', campaigns: [], matrix: {}, members: [] },
    2
  );

  assert.equal(stacks['group-1'].length, 2);
  assert.equal(stacks['group-1'][0].label, 'Lần 3');
  assert.equal(stacks['group-1'][1].label, 'Lần 2');
});

test('popSnapshotFromStacks returns LIFO entry and clears empty cleanly', () => {
  let stacks = pushSnapshotToStacks({}, 'group-1', {
    label: 'A',
    date: '2026-12-07',
    campaigns: [],
    matrix: {},
    members: [],
  });
  stacks = pushSnapshotToStacks(stacks, 'group-1', {
    label: 'B',
    date: '2026-12-07',
    campaigns: [],
    matrix: {},
    members: [],
  });

  const firstPop = popSnapshotFromStacks(stacks, 'group-1');
  assert.equal(firstPop.snapshot?.label, 'B');
  assert.equal(firstPop.nextStacks['group-1'].length, 1);

  const secondPop = popSnapshotFromStacks(firstPop.nextStacks, 'group-1');
  assert.equal(secondPop.snapshot?.label, 'A');
  assert.equal(secondPop.nextStacks['group-1'].length, 0);

  const thirdPop = popSnapshotFromStacks(secondPop.nextStacks, 'group-1');
  assert.equal(thirdPop.snapshot, null);
});

test('clearGroupFromStacks removes only target group', () => {
  let stacks = pushSnapshotToStacks({}, 'group-1', {
    label: 'G1',
    date: '2026-12-07',
    campaigns: [],
    matrix: {},
    members: [],
  });
  stacks = pushSnapshotToStacks(stacks, 'group-2', {
    label: 'G2',
    date: '2026-12-07',
    campaigns: [],
    matrix: {},
    members: [],
  });

  const cleared = clearGroupFromStacks(stacks, 'group-1');
  assert.equal(cleared['group-1'], undefined);
  assert.equal(cleared['group-2'].length, 1);
});
