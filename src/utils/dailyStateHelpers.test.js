import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HISTORY_LIMIT,
  HISTORY_PAGE_STEP,
  buildDailyStatePayloadWithTimestamp,
  extractChangedDraftDates,
  mergeGroupWithDailyStates,
  sanitizeSingleDateCompletions,
  toggleCompletionInDateMap,
} from './dailyStateHelpers.js';

test('DEFAULT_HISTORY_LIMIT and HISTORY_PAGE_STEP stay within 10-20 recent records by default', () => {
  assert.ok(DEFAULT_HISTORY_LIMIT >= 10 && DEFAULT_HISTORY_LIMIT <= 20);
  assert.equal(DEFAULT_HISTORY_LIMIT, 15);
  assert.ok(HISTORY_PAGE_STEP >= 10);
});

test('buildDailyStatePayloadWithTimestamp normalizes offers, matrix, and completions for one date', () => {
  const payload = buildDailyStatePayloadWithTimestamp('group-1', '2026-12-16', {
    campaigns: [
      { id: 'off-1', code: '101', name: 'Offer A', totalCap: 5, pointsPerCap: 30, hidden: true },
    ],
    matrix: { 'off-1': { 'mem-1': 3, 'mem-2': -4 } },
    completions: { 'off-1': { 'mem-1': true, 'mem-2': false } },
  });

  assert.equal(payload.id, '2026-12-16');
  assert.equal(payload.groupId, 'group-1');
  assert.equal(payload.date, '2026-12-16');
  assert.equal(payload.campaigns[0].hidden, false);
  assert.equal(payload.matrix['off-1']['mem-1'], 3);
  assert.equal(payload.matrix['off-1']['mem-2'], 0);
  assert.deepEqual(payload.completions, { 'off-1': { 'mem-1': true } });
});

test('extractChangedDraftDates finds newly added and modified dates sorted newest first', () => {
  const prev = {
    '2026-12-15': { campaigns: [{ id: 'a' }], matrix: {}, updatedAt: '2026-12-15T10:00:00Z' },
    '2026-12-14': { campaigns: [{ id: 'b' }], matrix: {}, updatedAt: '2026-12-14T10:00:00Z' },
  };
  const next = {
    '2026-12-16': { campaigns: [{ id: 'c' }], matrix: {}, updatedAt: '2026-12-16T08:00:00Z' },
    '2026-12-15': { campaigns: [{ id: 'a' }], matrix: {}, updatedAt: '2026-12-15T10:00:00Z' },
    '2026-12-14': { campaigns: [{ id: 'b2' }], matrix: {}, updatedAt: '2026-12-14T11:00:00Z' },
  };

  assert.deepEqual(extractChangedDraftDates(prev, next), ['2026-12-16', '2026-12-14']);
});

test('mergeGroupWithDailyStates overlays subcollection completions and newer drafts cleanly', () => {
  const group = {
    id: 'group-1',
    dailyDrafts: {
      '2026-12-16': {
        campaigns: [{ id: 'old-offer', name: 'Old' }],
        matrix: { 'old-offer': { m1: 1 } },
        updatedAt: '2026-12-16T08:00:00.000Z',
      },
    },
    completions: {
      '2026-12-16': { 'old-offer': { m1: true } },
    },
  };

  const merged = mergeGroupWithDailyStates(group, {
    '2026-12-16': {
      date: '2026-12-16',
      campaigns: [{ id: 'new-offer', name: 'New' }],
      matrix: { 'new-offer': { m1: 2 } },
      completions: { 'new-offer': { m1: true } },
      hasExplicitCompletions: true,
      updatedAtMs: Date.parse('2026-12-16T09:00:00.000Z'),
    },
  });

  assert.equal(merged.dailyDrafts['2026-12-16'].campaigns[0].id, 'new-offer');
  assert.deepEqual(merged.completions['2026-12-16'], { 'new-offer': { m1: true } });
});

test('toggleCompletionInDateMap toggles boolean values and cleans empty keys', () => {
  const step1 = toggleCompletionInDateMap({}, 'off-1', 'mem-1', true);
  assert.deepEqual(step1, { 'off-1': { 'mem-1': true } });

  const step2 = toggleCompletionInDateMap(step1, 'off-1', 'mem-1', false);
  assert.deepEqual(step2, {});

  assert.deepEqual(sanitizeSingleDateCompletions({ bad: 'x', 'off-1': { m1: true, m2: 'yes' } }), {
    'off-1': { m1: true },
  });
});

test('mergeGroupWithDailyStates clears older inline draft on newer explicit empty draft but ignores completion-only empty campaigns', () => {
  const baseGroup = {
    id: 'group-1',
    dailyDrafts: {
      '2026-12-16': {
        campaigns: [{ id: 'old-offer', name: 'Old' }],
        matrix: { 'old-offer': { m1: 2 } },
        lockedCells: { 'old-offer': { m1: true } },
        updatedAt: '2026-12-16T08:00:00.000Z',
      },
    },
  };

  // Completion-only empty campaigns doc MUST NOT wipe existing offers
  const withCompletionOnly = mergeGroupWithDailyStates(baseGroup, {
    '2026-12-16': {
      date: '2026-12-16',
      campaigns: [],
      matrix: {},
      completions: { 'old-offer': { m1: true } },
      hasExplicitCompletions: true,
      updatedAtMs: Date.parse('2026-12-16T09:00:00.000Z'),
    },
  });
  assert.equal(withCompletionOnly.dailyDrafts['2026-12-16'].campaigns.length, 1);
  assert.equal(withCompletionOnly.dailyDrafts['2026-12-16'].campaigns[0].id, 'old-offer');

  // Newer explicit empty draft (no completions, empty matrix) DOES clear older inline offers
  const withExplicitEmpty = mergeGroupWithDailyStates(baseGroup, {
    '2026-12-16': {
      date: '2026-12-16',
      campaigns: [],
      matrix: {},
      completions: {},
      updatedAtMs: Date.parse('2026-12-16T10:00:00.000Z'),
    },
  });
  assert.deepEqual(withExplicitEmpty.dailyDrafts['2026-12-16'].campaigns, []);
  assert.deepEqual(withExplicitEmpty.dailyDrafts['2026-12-16'].matrix, {});
});
