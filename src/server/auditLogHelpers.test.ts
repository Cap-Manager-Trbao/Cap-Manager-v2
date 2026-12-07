import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuditLogPayloadWithTimestamp,
  sanitizeAuditAction,
  sanitizeAuditSummary,
} from './auditLogHelpers.ts';

test('auditLogHelpers sanitizes actions, bounds summary length, and builds schema-compliant records', () => {
  assert.equal(sanitizeAuditAction('reset_password'), 'reset_password');
  assert.equal(sanitizeAuditAction('unknown_action'), 'group_update');

  const longSummary = 'A'.repeat(350);
  assert.equal(sanitizeAuditSummary(longSummary).length, 240);

  const payload = buildAuditLogPayloadWithTimestamp({
    groupId: 'group-2',
    actorUsername: 'leader1',
    actorDisplayName: 'Leader Nhóm 1',
    action: 'reset_password',
    summary: 'Đặt lại mật khẩu mới cho Nhóm 2',
    targetDate: '2026-12-07',
    timestampMs: 1700000000000,
    createdAtSentinel: 'SERVER_TS',
  });

  assert.match(payload.id, /^audit_1700000000000_[a-f0-9]{8}$/);
  assert.equal(payload.groupId, 'group-2');
  assert.equal(payload.action, 'reset_password');
  assert.equal(payload.targetDate, '2026-12-07');
  assert.equal(payload.createdAt, 'SERVER_TS');
});
