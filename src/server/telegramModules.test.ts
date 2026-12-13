import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeReplyMarkup } from './telegramGateway.ts';
import { parseSchedulerStateDoc } from './telegramScheduler.ts';

test('sanitizeReplyMarkup retains valid inline keyboard buttons and strips invalid entries', () => {
  assert.equal(sanitizeReplyMarkup(null), undefined);
  assert.equal(sanitizeReplyMarkup({ inline_keyboard: 'invalid' }), undefined);

  const sanitized = sanitizeReplyMarkup({
    inline_keyboard: [
      [
        { text: '  Hoàn thành  ', callback_data: 'done:g1' },
        { text: '', callback_data: 'empty' },
        { text: 'Missing callback', callback_data: '' },
      ],
      [],
    ],
  });

  assert.deepEqual(sanitized, {
    inline_keyboard: [[{ text: 'Hoàn thành', callback_data: 'done:g1' }]],
  });
});

test('parseSchedulerStateDoc normalizes scheduler state and falls back cleanly on missing fields', () => {
  const emptyState = parseSchedulerStateDoc('group-1', undefined);
  assert.equal(emptyState.groupId, 'group-1');
  assert.equal(emptyState.lastShiftReminderStatus, 'none');
  assert.equal(emptyState.lastCutoffNudgeTargetTime, '');

  const parsed = parseSchedulerStateDoc('group-2', {
    lastShiftReminderDate: '2026-12-13',
    lastShiftReminderStatus: 'sent',
    lastCutoffNudgeTargetTime: '9:05',
    lastDailySummaryTargetTime: '22:40',
    lastDistributionMatrixHash: 'abc123',
  });

  assert.equal(parsed.groupId, 'group-2');
  assert.equal(parsed.lastShiftReminderDate, '2026-12-13');
  assert.equal(parsed.lastShiftReminderStatus, 'sent');
  assert.equal(parsed.lastCutoffNudgeTargetTime, '09:05');
  assert.equal(parsed.lastDailySummaryTargetTime, '22:40');
  assert.equal(parsed.lastDistributionMatrixHash, 'abc123');
});
