import { sanitizeDailyDraftsMap } from '../utils/dailyDrafts.js';
import {
  buildGroupFirestorePayloadWithTimestamp,
  sanitizeCampaigns,
  sanitizeCompletions,
  sanitizeDateString,
  sanitizeId,
  sanitizeMatrix,
  sanitizeMembers,
  sanitizeShiftArray,
  sanitizeShiftSchedule,
} from '../utils/groupSanitizers.js';
import { sanitizeCustomFolders } from '../utils/offerGrouping.js';
import {
  DEFAULT_PUBLIC_APP_URL,
  isPrivateAiStudioUrl,
  sanitizePublicAppUrl,
} from '../utils/telegramMessages.js';

export function isValidFirestoreId(raw: unknown): boolean {
  return typeof raw === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.trim());
}

export function resolvePublicAppUrlForSync(
  rawUrl: unknown
): { ok: true; url: string } | { ok: false; error: string } {
  const rawStr = String(rawUrl ?? '').trim();
  if (!rawStr) {
    return { ok: true, url: DEFAULT_PUBLIC_APP_URL };
  }
  if (/aistudio\.google\.com/i.test(rawStr)) {
    return {
      ok: false,
      error: `Không thể dùng link aistudio.google.com vì chỉ chủ tài khoản mới mở được (lỗi 403). Hãy dán link công khai (mặc định: ${DEFAULT_PUBLIC_APP_URL}).`,
    };
  }
  const clean = sanitizePublicAppUrl(rawStr);
  if (!clean || isPrivateAiStudioUrl(clean)) {
    return {
      ok: false,
      error: `Link web chưa hợp lệ. Hãy nhập đầy đủ https://... công khai (mặc định: ${DEFAULT_PUBLIC_APP_URL}).`,
    };
  }
  return { ok: true, url: clean };
}

export function assertLeaderSessionForGroup(
  session: { groupId?: string; username?: string; displayName?: string } | null | undefined,
  targetGroupId: string
): { ok: true; groupId: string } | { ok: false; status: number; error: string } {
  const cleanTarget = String(targetGroupId || '').trim();
  if (!isValidFirestoreId(cleanTarget)) {
    return { ok: false, status: 400, error: 'Mã nhóm không hợp lệ.' };
  }
  if (!session) {
    return {
      ok: false,
      status: 401,
      error: 'Phiên đăng nhập Leader trên máy chủ chưa kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại Leader.',
    };
  }
  if (session.groupId !== cleanTarget) {
    return {
      ok: false,
      status: 403,
      error: 'Chỉ tài khoản Leader của nhóm này mới có quyền lưu thay đổi.',
    };
  }
  return { ok: true, groupId: cleanTarget };
}

export function assertGroupOneLeaderSession(
  session: { groupId?: string; username?: string; displayName?: string } | null | undefined,
  deniedMessage = 'Chỉ Leader Nhóm 1 mới có quyền thực hiện thao tác này.'
): { ok: true; groupId: 'group-1' } | { ok: false; status: number; error: string } {
  if (!session) {
    return {
      ok: false,
      status: 401,
      error:
        'Phiên đăng nhập Leader trên máy chủ chưa kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại Leader.',
    };
  }
  if (session.groupId !== 'group-1') {
    return {
      ok: false,
      status: 403,
      error: deniedMessage,
    };
  }
  return { ok: true, groupId: 'group-1' };
}

export interface LeaderGroupMergeOptions {
  preserveLatestMembers?: boolean;
  preserveLatestWorkspace?: boolean;
  preserveLatestCompletions?: boolean;
}

export function buildMergedGroupUpdatePayload({
  groupId,
  latestData,
  nextGroupObj,
  options = {},
  timestampSentinel,
}: {
  groupId: string;
  latestData: Record<string, any>;
  nextGroupObj: Record<string, any>;
  options?: LeaderGroupMergeOptions;
  timestampSentinel: unknown;
}): Record<string, any> {
  const cleanId = sanitizeId(groupId, 'group');
  const preserveLatestMembers = Boolean(options.preserveLatestMembers);
  const preserveLatestWorkspace = Boolean(options.preserveLatestWorkspace);
  const preserveLatestCompletions = options.preserveLatestCompletions !== false;

  const payload = buildGroupFirestorePayloadWithTimestamp(
    { ...nextGroupObj, id: cleanId },
    false,
    timestampSentinel
  );

  const effectiveMembers =
    preserveLatestWorkspace || preserveLatestMembers
      ? sanitizeMembers(latestData.members)
      : payload.members;
  const effectiveCampaigns = preserveLatestWorkspace
    ? sanitizeCampaigns(latestData.campaigns)
    : payload.campaigns;
  const effectiveCustomFolders = preserveLatestWorkspace
    ? sanitizeCustomFolders(latestData.customFolders)
    : payload.customFolders;
  const effectiveCompletions = preserveLatestCompletions
    ? sanitizeCompletions(latestData.completions)
    : payload.completions;
  const effectiveDailyDrafts = preserveLatestWorkspace
    ? sanitizeDailyDraftsMap(latestData.dailyDrafts, effectiveMembers)
    : sanitizeDailyDraftsMap(nextGroupObj?.dailyDrafts, effectiveMembers);
  const effectiveMatrix = preserveLatestWorkspace
    ? sanitizeMatrix(latestData.matrix, effectiveCampaigns, effectiveMembers)
    : sanitizeMatrix(nextGroupObj?.matrix, effectiveCampaigns, effectiveMembers);
  const effectiveAutoBackup = preserveLatestWorkspace
    ? sanitizeMatrix(
        latestData.autoBackup || latestData.matrix,
        effectiveCampaigns,
        effectiveMembers
      )
    : sanitizeMatrix(
        nextGroupObj?.autoBackup || nextGroupObj?.matrix,
        effectiveCampaigns,
        effectiveMembers
      );
  const effectiveSettings =
    cleanId === 'group-1'
      ? payload.settings
      : {
          ...payload.settings,
          publicAppUrl:
            sanitizePublicAppUrl(latestData?.settings?.publicAppUrl) || DEFAULT_PUBLIC_APP_URL,
        };

  return {
    ...payload,
    settings: effectiveSettings,
    members: effectiveMembers,
    campaigns: effectiveCampaigns,
    customFolders: effectiveCustomFolders,
    matrix: effectiveMatrix,
    autoBackup: effectiveAutoBackup,
    completions: effectiveCompletions,
    dailyDrafts: effectiveDailyDrafts,
  };
}

export function applyBatchShiftScheduleToMembers(
  rawMembers: unknown,
  memberDateShiftsMap: Record<string, Record<string, unknown>> | null | undefined,
  todayStrInput?: string
) {
  const todayStr = sanitizeDateString(todayStrInput);
  const safeMap = memberDateShiftsMap && typeof memberDateShiftsMap === 'object' ? memberDateShiftsMap : {};
  return sanitizeMembers(rawMembers).map((m) => {
    const dateMap = safeMap[m.id];
    if (!dateMap || typeof dateMap !== 'object') return m;
    const nextSchedule: Record<string, string[]> = { ...(m.shiftSchedule || {}) };
    let nextDefaultShifts = m.shifts;

    for (const [dateStr, shifts] of Object.entries(dateMap)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
      const cleanShifts = sanitizeShiftArray(shifts, true);
      nextSchedule[dateStr] = cleanShifts;
      if (dateStr === todayStr && cleanShifts.length > 0) {
        nextDefaultShifts = cleanShifts;
      }
    }

    return {
      ...m,
      shiftSchedule: sanitizeShiftSchedule(nextSchedule),
      shifts: nextDefaultShifts,
    };
  });
}

export function isFirestorePermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').toLowerCase();
  const message = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    message.includes('permission_denied') ||
    message.includes('insufficient permissions')
  );
}

export interface GroupTelegramSettingsDiff {
  telegramChatOrNameChanged: boolean;
  telegramSettingsChanged: boolean;
}

const TELEGRAM_STATUS_SETTING_KEYS = [
  'telegramEnabled',
  'telegramChatId',
  'telegramDeadlineReminderEnabled',
  'telegramDeadlineReminderTime',
  'telegramDailySummaryEnabled',
  'telegramDailySummaryTime',
  'publicAppUrl',
] as const;

export function detectGroupTelegramSettingsDiff(
  prevGroup: Record<string, any> | null | undefined,
  nextGroup: Record<string, any> | null | undefined
): GroupTelegramSettingsDiff {
  const prevName = String(prevGroup?.name || '').trim();
  const nextName = String(nextGroup?.name || '').trim();
  const prevVisibility = String(prevGroup?.visibility || 'shared').trim();
  const nextVisibility = String(nextGroup?.visibility || 'shared').trim();

  const prevSettings =
    prevGroup?.settings && typeof prevGroup.settings === 'object' ? prevGroup.settings : {};
  const nextSettings =
    nextGroup?.settings && typeof nextGroup.settings === 'object' ? nextGroup.settings : {};

  const prevChatId = String(prevSettings.telegramChatId || '').trim();
  const nextChatId = String(nextSettings.telegramChatId || '').trim();
  const telegramChatOrNameChanged = prevName !== nextName || prevChatId !== nextChatId;

  if (telegramChatOrNameChanged || prevVisibility !== nextVisibility) {
    return {
      telegramChatOrNameChanged,
      telegramSettingsChanged: true,
    };
  }

  for (const key of TELEGRAM_STATUS_SETTING_KEYS) {
    if (prevSettings[key] !== nextSettings[key]) {
      return {
        telegramChatOrNameChanged: false,
        telegramSettingsChanged: true,
      };
    }
  }

  const prevTemplates = JSON.stringify(prevSettings.telegramTemplates || {});
  const nextTemplates = JSON.stringify(nextSettings.telegramTemplates || {});
  const prevSchedules = JSON.stringify(prevSettings.notificationSchedules ?? null);
  const nextSchedules = JSON.stringify(nextSettings.notificationSchedules ?? null);
  return {
    telegramChatOrNameChanged: false,
    telegramSettingsChanged: prevTemplates !== nextTemplates || prevSchedules !== nextSchedules,
  };
}

