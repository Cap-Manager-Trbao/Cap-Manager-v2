import test from 'node:test';
import assert from 'node:assert/strict';
import { createSliceStore, stabilizeArrayByElementRef } from './matrixStore.js';

test('createSliceStore updates snapshot and notifies subscribers only when state changes', () => {
  const initial = { matrix: { o1: { m1: 1 } } };
  const store = createSliceStore(initial);
  assert.equal(store.getSnapshot(), initial);

  let notifications = 0;
  const unsub = store.subscribe(() => {
    notifications += 1;
  });

  // Same reference must not trigger listeners
  store.setState(initial);
  assert.equal(notifications, 0);

  const next = { matrix: { o1: { m1: 2 } } };
  store.setState(next);
  assert.equal(notifications, 1);
  assert.equal(store.getSnapshot(), next);

  unsub();
  store.setState({ matrix: { o1: { m1: 3 } } });
  assert.equal(notifications, 1);
});

test('stabilizeArrayByElementRef preserves prior array reference when element refs match', () => {
  const a = { id: 'm1', name: 'An' };
  const b = { id: 'm2', name: 'Binh' };
  const prev = [a, b];

  // Different array instance, identical item refs in same order -> reuse prev
  const sameOrder = [a, b];
  assert.equal(stabilizeArrayByElementRef(prev, sameOrder), prev);

  // Reordered -> returns new array
  const reordered = [b, a];
  assert.equal(stabilizeArrayByElementRef(prev, reordered), reordered);

  // Replaced element ref -> returns new array
  const replaced = [a, { ...b }];
  assert.equal(stabilizeArrayByElementRef(prev, replaced), replaced);

  // Different length -> returns new array
  const shorter = [a];
  assert.equal(stabilizeArrayByElementRef(prev, shorter), shorter);
});
