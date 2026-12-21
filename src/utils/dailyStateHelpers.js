import { sortOffersByPointsDesc } from './capAlgorithm.js';
import { sanitizeDailyOfferItem, sanitizeLockedCells } from './dailyDrafts.js';
import {
  sanitizeDateString,
  sanitizeId,
  sanitizeMatrix,
  sanitizeMembers,
} from './groupSanitizers.js';

export const DEFAULT_HISTORY_LIMIT = 15;
export const HISTORY_PAGE_STEP = 20;

export function sanitizeSingleDateCompletions(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cleanDateMap = {};
  for (const offerId of Object.keys(raw).slice(0, 200)) {
    const memMap = raw[offerId];
    if (!memMap || typeof memMap !== 'object' || Array.isArray(memMap)) continue;
    const cleanMemMap = {};
    for (const memId of Object.keys(memMap).slice(0, 100)) {
      if (memMap[memId] === true) {
        cleanMemMap[memId] = true;
      }
    }
    if (Object.keys(cleanMemMap).length > 0) {
      cleanDateMap[offerId] = cleanMemMap;
    }
  }
  return cleanDateMap;
}

/**
 * @param {string} groupId
 * @param {string} dateStr
 * @param {{ campaigns?: any[]; matrix?: Record<string, any>; completions?: Record<string, any> }} [payload]
 * @param {any} [timestampSentinel]
 * @returns {Record<string, any>}
 */
export function buildDailyStatePayloadWithTimestamp(
  groupId,
  dateStr,
  { campaigns = [], matrix = {}, completions = {} } = {},
  timestampSentinel = { _methodName: 'serverTimestamp' }
) {
  const cleanGroupId = sanitizeId(groupId, 'group');
  const cleanDate = sanitizeDateString(dateStr);
  const cleanCampaigns = sortOffersByPointsDesc(
    (Array.isArray(campaigns) ? campaigns : []).slice(0, 200).map((c, idx) => ({
      ...sanitizeDailyOfferItem(c, idx),
      hidden: false,
    }))
  );
  const memberIds = new Set();
  for (const camp of cleanCampaigns) {
    const row = matrix?.[camp.id];
    if (row && typeof row === 'object') {
      for (const memId of Object.keys(row)) {
        memberIds.add(memId);
      }
    }
  }
  const cleanMembers = Array.from(memberIds).map((id) => ({ id }));
  const cleanMatrix = sanitizeMatrix(matrix, cleanCampaigns, cleanMembers);
  const cleanCompletions = sanitizeSingleDateCompletions(completions);

  return {
    id: cleanDate,
    groupId: cleanGroupId,
    date: cleanDate,
    campaigns: cleanCampaigns,
    matrix: cleanMatrix,
    completions: cleanCompletions,
    updatedAt: timestampSentinel,
  };
}

export function extractChangedDraftDates(prevDrafts, nextDrafts, maxDates = 6) {
  const prev = prevDrafts && typeof prevDrafts === 'object' ? prevDrafts : {};
  const next = nextDrafts && typeof nextDrafts === 'object' ? nextDrafts : {};
  const changed = [];
  for (const dateStr of Object.keys(next)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
    const prevEntry = prev[dateStr];
    const nextEntry = next[dateStr];
    if (!nextEntry) continue;
    if (!prevEntry) {
      changed.push(dateStr);
      continue;
    }
    if (
      prevEntry.updatedAt !== nextEntry.updatedAt ||
      JSON.stringify(prevEntry) !== JSON.stringify(nextEntry)
    ) {
      changed.push(dateStr);
    }
  }
  return changed.sort((a, b) => b.localeCompare(a)).slice(0, maxDates);
}

export function mergeGroupWithDailyStates(groupObj, dailyStatesByDate) {
  if (!groupObj || typeof groupObj !== 'object') return groupObj;
  const statesMap =
    dailyStatesByDate && typeof dailyStatesByDate === 'object' ? dailyStatesByDate : null;
  if (!statesMap) return groupObj;

  const dateKeys = Object.keys(statesMap).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (dateKeys.length === 0) return groupObj;

  let nextDrafts = null;
  let nextCompletions = null;

  for (const dateStr of dateKeys) {
    const ds = statesMap[dateStr];
    if (!ds || typeof ds !== 'object') continue;

    const dsUpdatedMs = Number(ds.updatedAtMs) || 0;
    const existingDraft = groupObj.dailyDrafts?.[dateStr];
    const hasNonEmptyCampaigns = Array.isArray(ds.campaigns) && ds.campaigns.length > 0;
    const hasExplicitEmptyDraft =
      Array.isArray(ds.campaigns) &&
      ds.campaigns.length === 0 &&
      (ds.hasExplicitEmptyDraft === true ||
        (Boolean(existingDraft) &&
          dsUpdatedMs > 0 &&
          Object.keys(ds.completions || {}).length === 0 &&
          Object.keys(ds.matrix || {}).length === 0));

    if (hasNonEmptyCampaigns || hasExplicitEmptyDraft) {
      if (!nextDrafts) nextDrafts = { ...(groupObj.dailyDrafts || {}) };
      const currentDraft = nextDrafts[dateStr];
      const existingUpdatedMs = currentDraft?.updatedAt
        ? Date.parse(currentDraft.updatedAt) || 0
        : 0;
      const shouldReplace =
        !currentDraft ||
        dsUpdatedMs === 0 ||
        (hasExplicitEmptyDraft ? dsUpdatedMs > existingUpdatedMs : dsUpdatedMs >= existingUpdatedMs);
      if (shouldReplace) {
        const preservedLocks = sanitizeLockedCells(currentDraft?.lockedCells);
        nextDrafts[dateStr] = {
          campaigns: ds.campaigns,
          matrix: hasExplicitEmptyDraft ? {} : ds.matrix || {},
          ...(Object.keys(preservedLocks).length > 0 ? { lockedCells: preservedLocks } : {}),
          updatedAt:
            dsUpdatedMs > 0
              ? new Date(dsUpdatedMs).toISOString()
              : currentDraft?.updatedAt || new Date().toISOString(),
        };
      }
    }

    if (ds.completions && typeof ds.completions === 'object') {
      if (!nextCompletions) nextCompletions = { ...(groupObj.completions || {}) };
      if (Object.keys(ds.completions).length > 0) {
        nextCompletions[dateStr] = ds.completions;
      } else if (ds.hasExplicitCompletions) {
        delete nextCompletions[dateStr];
      }
    }
  }

  if (!nextDrafts && !nextCompletions) return groupObj;
  return {
    ...groupObj,
    ...(nextDrafts ? { dailyDrafts: nextDrafts } : {}),
    ...(nextCompletions ? { completions: nextCompletions } : {}),
  };
}

export function toggleCompletionInDateMap(existingDateCompletions, offerId, memberId, nextDone) {
  const base = sanitizeSingleDateCompletions(existingDateCompletions);
  const nextOfferMap = { ...(base[offerId] || {}) };
  if (nextDone) {
    nextOfferMap[memberId] = true;
  } else {
    delete nextOfferMap[memberId];
  }
  if (Object.keys(nextOfferMap).length > 0) {
    base[offerId] = nextOfferMap;
  } else {
    delete base[offerId];
  }
  return base;
}

export function buildCompactDailyDraftsSnapshot(rawDrafts, members = [], maxInlineDates = 4) {
  if (!rawDrafts || typeof rawDrafts !== 'object') return {};
  const cleanMembers = sanitizeMembers(members);
  const memberIds = cleanMembers.map((m) => m.id);
  const validDates = Object.keys(rawDrafts)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, maxInlineDates);

  const out = {};
  for (const dateStr of validDates) {
    const entry = rawDrafts[dateStr];
    if (!entry || !Array.isArray(entry.campaigns)) continue;
    const cleanCampaigns = sortOffersByPointsDesc(
      entry.campaigns.slice(0, 200).map((c, idx) => ({
        ...sanitizeDailyOfferItem(c, idx),
        hidden: false,
      }))
    );
    const cleanMatrix = {};
    for (const camp of cleanCampaigns) {
      cleanMatrix[camp.id] = {};
      for (const memId of memberIds) {
        cleanMatrix[camp.id][memId] = Math.max(
          0,
          Math.floor(Number(entry.matrix?.[camp.id]?.[memId]) || 0)
        );
      }
    }
    const cleanLocks = sanitizeLockedCells(entry.lockedCells);
    out[dateStr] = {
      campaigns: cleanCampaigns,
      matrix: cleanMatrix,
      ...(Object.keys(cleanLocks).length > 0 ? { lockedCells: cleanLocks } : {}),
      ...(typeof entry.updatedAt === 'string' && entry.updatedAt.trim()
        ? { updatedAt: entry.updatedAt.trim().slice(0, 40) }
        : {}),
    };
  }
  return out;
}
