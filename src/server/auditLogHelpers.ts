import crypto from 'node:crypto';
import { sanitizeDateString, sanitizeId } from '../utils/groupSanitizers.js';

export const ALLOWED_AUDIT_ACTIONS = [
  'auto_distribute',
  'manual_matrix_edit',
  'daily_offers_update',
  'undo_restore',
  'save_history',
  'delete_history',
  'member_update',
  'member_delete',
  'shifts_batch',
  'campaign_update',
  'settings_update',
  'public_url_sync',
  'change_password',
  'reset_password',
  'telegram_send',
  'bot_token_update',
  'group_update',
] as const;

export type AuditActionType = (typeof ALLOWED_AUDIT_ACTIONS)[number];

export const AUDIT_ACTION_LABELS: Record<AuditActionType, string> = {
  auto_distribute: 'Chia CAP tự động',
  manual_matrix_edit: 'Sửa CAP thủ công',
  daily_offers_update: 'Cập nhật offer ngày',
  undo_restore: 'Hoàn tác thao tác',
  save_history: 'Lưu lịch sử CAP',
  delete_history: 'Xóa bản lịch sử',
  member_update: 'Cập nhật thành viên / ca',
  member_delete: 'Xóa thành viên',
  shifts_batch: 'Nhập lịch ca hàng loạt',
  campaign_update: 'Cập nhật Kho offer',
  settings_update: 'Cập nhật cài đặt',
  public_url_sync: 'Đồng bộ link công khai',
  change_password: 'Đổi mật khẩu Leader',
  reset_password: 'Đặt lại mật khẩu nhóm',
  telegram_send: 'Gửi Telegram',
  bot_token_update: 'Cấu hình Bot Token',
  group_update: 'Cập nhật thông tin nhóm',
};

export function sanitizeAuditAction(raw: unknown): AuditActionType {
  const clean = String(raw || '').trim();
  if ((ALLOWED_AUDIT_ACTIONS as readonly string[]).includes(clean)) {
    return clean as AuditActionType;
  }
  return 'group_update';
}

export function sanitizeAuditSummary(raw: unknown, fallback = 'Cập nhật dữ liệu nhóm'): string {
  const clean = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
  return clean || fallback;
}

export function buildAuditLogPayloadWithTimestamp({
  groupId,
  actorUsername,
  actorDisplayName,
  action,
  summary,
  targetDate = '',
  timestampMs = Date.now(),
  createdAtSentinel,
}: {
  groupId: string;
  actorUsername: string;
  actorDisplayName: string;
  action: unknown;
  summary: unknown;
  targetDate?: string;
  timestampMs?: number;
  createdAtSentinel: unknown;
}) {
  const cleanGroupId = sanitizeId(groupId, 'group');
  const cleanAction = sanitizeAuditAction(action);
  const ts = Math.max(0, Math.floor(Number(timestampMs) || Date.now()));
  const rand = crypto.randomBytes(4).toString('hex');
  const id = `audit_${ts}_${rand}`;
  const cleanTargetDate =
    targetDate && /^\d{4}-\d{2}-\d{2}$/.test(String(targetDate).trim())
      ? sanitizeDateString(targetDate)
      : '';

  return {
    id,
    groupId: cleanGroupId,
    actorUsername: String(actorUsername || 'leader').trim().slice(0, 64) || 'leader',
    actorDisplayName: String(actorDisplayName || actorUsername || 'Leader').trim().slice(0, 120) || 'Leader',
    action: cleanAction,
    summary: sanitizeAuditSummary(summary, AUDIT_ACTION_LABELS[cleanAction]),
    targetDate: cleanTargetDate,
    timestampMs: ts,
    createdAt: createdAtSentinel,
  };
}
