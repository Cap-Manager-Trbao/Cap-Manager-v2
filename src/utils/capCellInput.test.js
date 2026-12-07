import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCommittedCapValue,
  sanitizeCapDigits,
  shouldSelectCellOnFocus,
  toHalfWidthDigits,
} from './capCellInput';

test('toHalfWidthDigits converts full-width digits cleanly', () => {
  assert.equal(toHalfWidthDigits('０１２３９'), '01239');
  assert.equal(toHalfWidthDigits('a５b'), 'a5b');
});

test('sanitizeCapDigits keeps empty string while typing and strips non-digits', () => {
  assert.equal(sanitizeCapDigits(''), '');
  assert.equal(sanitizeCapDigits(null), '');
  assert.equal(sanitizeCapDigits('  abc  '), '');
  assert.equal(sanitizeCapDigits('05a'), '05');
  assert.equal(sanitizeCapDigits('１２'), '12');
  assert.equal(sanitizeCapDigits('12345', 4), '1234');
});

test('parseCommittedCapValue defaults empty to min and clamps range', () => {
  assert.equal(parseCommittedCapValue(''), 0);
  assert.equal(parseCommittedCapValue(null), 0);
  assert.equal(parseCommittedCapValue('0'), 0);
  assert.equal(parseCommittedCapValue('05'), 5);
  assert.equal(parseCommittedCapValue('3'), 3);
  assert.equal(parseCommittedCapValue('３'), 3);
  assert.equal(parseCommittedCapValue('1200'), 999);
  assert.equal(parseCommittedCapValue('1200', { min: 0, max: 9999 }), 1200);
  assert.equal(parseCommittedCapValue('2', { min: 1, max: 40 }), 2);
  assert.equal(parseCommittedCapValue('', { min: 1, max: 40 }), 1);
});

test('shouldSelectCellOnFocus selects zero values so typing replaces 0 cleanly', () => {
  assert.equal(shouldSelectCellOnFocus('0'), true);
  assert.equal(shouldSelectCellOnFocus(0), true);
  assert.equal(shouldSelectCellOnFocus(' 0 '), true);
  assert.equal(shouldSelectCellOnFocus('5'), false);
  assert.equal(shouldSelectCellOnFocus(''), false);
});
