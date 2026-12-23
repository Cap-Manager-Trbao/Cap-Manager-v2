import { DEFAULT_PUBLIC_APP_URL, sanitizePublicAppUrl } from './telegramMessages.js';
import { sanitizeDailyDraftsMap } from './dailyDrafts.js';
import {
  sanitizeCampaigns,
  sanitizeCompletions,
  sanitizeId,
  sanitizeMatrix,
  sanitizeMembers,
  sanitizeSettings,
} from './groupSanitizers.js';
import { sanitizeCustomFolders } from './offerGrouping.js';

export const MAX_BACKUP_JSON_BYTES = 5 * 1024 * 1024;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isLikelyGroupRecord(candidate) {
  if (!isPlainObject(candidate)) return false;
  return (
    Array.isArray(candidate.members) ||
    Array.isArray(candidate.campaigns) ||
    isPlainObject(candidate.settings) ||
    isPlainObject(candidate.matrix) ||
    isPlainObject(candidate.dailyDrafts)
  );
}

function countDraftDays(dailyDrafts) {
  if (!isPlainObject(dailyDrafts)) return 0;
  return Object.keys(dailyDrafts).filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key)).length;
}

function buildCandidateSummary(rawGroup, idx, exportedAt) {
  const members = sanitizeMembers(rawGroup?.members);
  const campaigns = sanitizeCampaigns(rawGroup?.campaigns);
  const customFolders = sanitizeCustomFolders(rawGroup?.customFolders);
  const matrix = sanitizeMatrix(rawGroup?.matrix, campaigns, members);
  const autoBackup = rawGroup?.autoBackup
    ? sanitizeMatrix(rawGroup.autoBackup, campaigns, members)
    : matrix;
  const settings = sanitizeSettings(rawGroup?.settings);
  const completions = sanitizeCompletions(rawGroup?.completions);
  const dailyDrafts = sanitizeDailyDraftsMap(rawGroup?.dailyDrafts, members);

  const rawId = rawGroup?.id ? sanitizeId(rawGroup.id, `group-${idx + 1}`) : '';
  const name =
    String(rawGroup?.name || '').trim().slice(0, 100) ||
    (rawId ? `Nhóm (${rawId})` : `Bản sao lưu #${idx + 1}`);

  return {
    key: rawId ? `${rawId}__${idx}` : `candidate_${idx}`,
    id: rawId,
    name,
    description: String(rawGroup?.description || '').trim().slice(0, 300),
    exportedAt: typeof exportedAt === 'string' ? exportedAt.trim() : '',
    membersCount: members.length,
    campaignsCount: campaigns.length,
    foldersCount: customFolders.length,
    draftDaysCount: countDraftDays(dailyDrafts),
    memberItems: members.map((m) => ({
      id: m.id,
      name: m.name,
      isLeader: Boolean(m.isLeader),
      isNew: Boolean(m.isNew),
      active: m.active !== false,
    })),
    campaignItems: campaigns.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      pointsPerCap: c.pointsPerCap,
      folderGroup: c.folderGroup || '',
    })),
    groupData: {
      id: rawId || undefined,
      name,
      description: String(rawGroup?.description || '').trim().slice(0, 300),
      members,
      campaigns,
      customFolders,
      matrix,
      autoBackup,
      settings,
      completions,
      dailyDrafts,
    },
  };
}

/**
 * Parse and validate an uploaded Cap Manager backup JSON string.
 * Supports:
 * 1) Full backup payload: { exportedAt, activeGroup, groups: [...] }
 * 2) Wrapped single group: { activeGroup } or { group }
 * 3) Array of groups: [...]
 * 4) Direct single group object: { id, name, members, campaigns, ... }
 *
 * @param {string} rawText
 * @param {string} [currentGroupId]
 */
export function parseBackupJsonContent(rawText, currentGroupId = '') {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      ok: false,
      error: 'File JSON trống hoặc không đọc được nội dung.',
      candidates: [],
      defaultCandidateKey: '',
      exportedAt: '',
    };
  }

  if (rawText.length > MAX_BACKUP_JSON_BYTES) {
    return {
      ok: false,
      error: 'File sao lưu vượt quá giới hạn 5 MB.',
      candidates: [],
      defaultCandidateKey: '',
      exportedAt: '',
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'File không đúng định dạng JSON hợp lệ.',
      candidates: [],
      defaultCandidateKey: '',
      exportedAt: '',
    };
  }

  const exportedAt =
    isPlainObject(parsed) && typeof parsed.exportedAt === 'string'
      ? parsed.exportedAt.trim()
      : '';

  const rawList = [];
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (isLikelyGroupRecord(item)) rawList.push(item);
    }
  } else if (isPlainObject(parsed)) {
    const seenIds = new Set();
    if (Array.isArray(parsed.groups)) {
      for (const item of parsed.groups) {
        if (!isLikelyGroupRecord(item)) continue;
        const cid = item?.id ? String(item.id).trim() : '';
        if (cid) seenIds.add(cid);
        rawList.push(item);
      }
    }
    if (isLikelyGroupRecord(parsed.activeGroup)) {
      const aid = parsed.activeGroup?.id ? String(parsed.activeGroup.id).trim() : '';
      if (!aid || !seenIds.has(aid)) {
        if (aid) seenIds.add(aid);
        rawList.unshift(parsed.activeGroup);
      }
    }
    if (rawList.length === 0 && isLikelyGroupRecord(parsed.group)) {
      rawList.push(parsed.group);
    }
    if (rawList.length === 0 && isLikelyGroupRecord(parsed)) {
      rawList.push(parsed);
    }
  }

  if (rawList.length === 0) {
    return {
      ok: false,
      error: 'File JSON không chứa dữ liệu nhóm hợp lệ của Cap Manager.',
      candidates: [],
      defaultCandidateKey: '',
      exportedAt,
    };
  }

  const candidates = rawList.slice(0, 30).map((item, idx) =>
    buildCandidateSummary(item, idx, exportedAt)
  );

  const backupActiveId =
    isPlainObject(parsed) && parsed.activeGroup?.id
      ? sanitizeId(parsed.activeGroup.id, 'group')
      : '';

  let defaultCandidate =
    (currentGroupId && candidates.find((c) => c.id === currentGroupId)) ||
    (backupActiveId && candidates.find((c) => c.id === backupActiveId)) ||
    candidates[0];

  return {
    ok: true,
    error: '',
    exportedAt,
    candidates,
    defaultCandidateKey: defaultCandidate.key,
  };
}

function filterDailyDraftsExcludedOffers(dailyDrafts, excludedCampaignIds, members) {
  if (!isPlainObject(dailyDrafts) || excludedCampaignIds.size === 0) {
    return sanitizeDailyDraftsMap(dailyDrafts, members);
  }
  const filteredRaw = {};
  for (const [dateStr, entry] of Object.entries(dailyDrafts)) {
    if (!isPlainObject(entry) || !Array.isArray(entry.campaigns)) continue;
    filteredRaw[dateStr] = {
      ...entry,
      campaigns: entry.campaigns.filter((c) => !excludedCampaignIds.has(String(c?.id || ''))),
    };
  }
  return sanitizeDailyDraftsMap(filteredRaw, members);
}

/**
 * Merge sanitized backup group fields into the target activeGroup while
 * strictly preserving group identity and Leader credentials.
 * Supports selective section and item filtering via `restoreSelection`.
 *
 * @param {Record<string, any>} currentGroup
 * @param {Record<string, any>} backupGroupData
 * @param {Record<string, any>} [restoreSelection]
 */
export function buildRestoredGroupState(currentGroup, backupGroupData, restoreSelection = null) {
  const targetId = sanitizeId(currentGroup?.id, 'group');
  const sel = isPlainObject(restoreSelection) ? restoreSelection : {};

  const restoreMembers = sel.restoreMembers !== false;
  const restoreCampaigns = sel.restoreCampaigns !== false;
  const restoreDistributions = sel.restoreDistributions !== false;
  const restoreSettings = sel.restoreSettings !== false;

  const backupMembers = sanitizeMembers(backupGroupData?.members);
  let members;
  if (restoreMembers) {
    if (Array.isArray(sel.selectedMemberIds)) {
      const allowedMemIds = new Set(sel.selectedMemberIds.map((id) => String(id)));
      members = backupMembers.filter((m) => allowedMemIds.has(m.id));
    } else {
      members = backupMembers;
    }
  } else {
    members = sanitizeMembers(currentGroup?.members);
  }
  const effectiveMemberIds = new Set(members.map((m) => m.id));

  const backupCampaigns = sanitizeCampaigns(backupGroupData?.campaigns);
  const excludedBackupCampaignIds = new Set();
  let campaigns;
  let customFolders;
  if (restoreCampaigns) {
    const hasSubsetFilter = Array.isArray(sel.selectedCampaignIds);
    if (hasSubsetFilter) {
      const allowedCampIds = new Set(sel.selectedCampaignIds.map((id) => String(id)));
      campaigns = backupCampaigns.filter((c) => {
        const keep = allowedCampIds.has(c.id);
        if (!keep) excludedBackupCampaignIds.add(c.id);
        return keep;
      });
      const usedFolders = new Set(campaigns.map((c) => c.folderGroup).filter(Boolean));
      customFolders = sanitizeCustomFolders(backupGroupData?.customFolders).filter((f) =>
        usedFolders.has(f)
      );
    } else {
      campaigns = backupCampaigns;
      customFolders = sanitizeCustomFolders(backupGroupData?.customFolders);
    }
  } else {
    campaigns = sanitizeCampaigns(currentGroup?.campaigns);
    customFolders = sanitizeCustomFolders(currentGroup?.customFolders);
  }

  campaigns = campaigns.map((c) =>
    c.eligibilityType === 'custom'
      ? {
          ...c,
          eligibleMemberIds: (c.eligibleMemberIds || []).filter((id) =>
            effectiveMemberIds.has(String(id))
          ),
        }
      : c
  );

  const matrix = restoreDistributions
    ? sanitizeMatrix(backupGroupData?.matrix, campaigns, members)
    : sanitizeMatrix(currentGroup?.matrix, campaigns, members);

  const autoBackup = restoreDistributions
    ? backupGroupData?.autoBackup
      ? sanitizeMatrix(backupGroupData.autoBackup, campaigns, members)
      : matrix
    : currentGroup?.autoBackup
      ? sanitizeMatrix(currentGroup.autoBackup, campaigns, members)
      : matrix;

  const completions = restoreDistributions
    ? sanitizeCompletions(backupGroupData?.completions)
    : sanitizeCompletions(currentGroup?.completions);

  const dailyDrafts = restoreDistributions
    ? filterDailyDraftsExcludedOffers(backupGroupData?.dailyDrafts, excludedBackupCampaignIds, members)
    : sanitizeDailyDraftsMap(currentGroup?.dailyDrafts, members);

  const sourceId = backupGroupData?.id ? sanitizeId(backupGroupData.id, '') : '';
  const isCrossGroupRestore = Boolean(sourceId && sourceId !== targetId);
  const currentSettings = sanitizeSettings(currentGroup?.settings);
  const backupSettings = sanitizeSettings(backupGroupData?.settings);
  const restoreTelegramConfig =
    !isCrossGroupRestore &&
    (restoreSelection === null ? true : sel.restoreTelegramConfig === true);

  const mergedBaseSettings = restoreSettings ? backupSettings : currentSettings;
  const preservedPublicUrl =
    sanitizePublicAppUrl(currentSettings.publicAppUrl) || DEFAULT_PUBLIC_APP_URL;

  const settings = {
    ...mergedBaseSettings,
    publicAppUrl:
      targetId === 'group-1' && restoreSettings
        ? mergedBaseSettings.publicAppUrl
        : preservedPublicUrl,
    telegramEnabled: restoreTelegramConfig
      ? backupSettings.telegramEnabled
      : currentSettings.telegramEnabled,
    telegramChatId: restoreTelegramConfig
      ? backupSettings.telegramChatId
      : currentSettings.telegramChatId,
    telegramDeadlineReminderTime: restoreTelegramConfig
      ? backupSettings.telegramDeadlineReminderTime
      : currentSettings.telegramDeadlineReminderTime,
    telegramDailySummaryTime: restoreTelegramConfig
      ? backupSettings.telegramDailySummaryTime
      : currentSettings.telegramDailySummaryTime,
    telegramTemplates: restoreTelegramConfig
      ? backupSettings.telegramTemplates
      : currentSettings.telegramTemplates,
    ...(restoreTelegramConfig
      ? Array.isArray(backupSettings.notificationSchedules)
        ? { notificationSchedules: backupSettings.notificationSchedules }
        : {}
      : Array.isArray(currentSettings.notificationSchedules)
        ? { notificationSchedules: currentSettings.notificationSchedules }
        : {}),
  };

  return {
    ...currentGroup,
    id: targetId,
    members,
    campaigns,
    customFolders,
    matrix,
    autoBackup,
    settings,
    completions,
    dailyDrafts,
  };
}
