import {
  createEmptyMatrix,
  getActiveOffers,
  getOfferOpenHour,
  normalizeMatrix,
  sortOffersByPointsDesc,
} from './capAlgorithm.js';
import { getSavedDistributionForDate } from './dashboardSchedule.js';
import { sanitizeFolderGroupName } from './offerGrouping.js';

export const MAX_DAILY_DRAFTS = 14;

function cleanOfferId(raw, fallbackIdx = 0) {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return clean || `offer-${fallbackIdx + 1}`;
}

export function sanitizeDailyOfferItem(raw, idx = 0) {
  const folderGroup = sanitizeFolderGroupName(raw?.folderGroup);
  const cleanCapHour = String(raw?.capHour ?? '').trim().slice(0, 20) || '10h';
  const rawOpenHour = String(raw?.openHour ?? '').trim();
  const cleanOpenHour =
    (rawOpenHour || getOfferOpenHour({ ...raw, capHour: cleanCapHour })).trim().slice(0, 20) ||
    'Cả ngày';
  return {
    id: cleanOfferId(raw?.id, idx),
    code: String(raw?.code || `OF-${idx + 1}`).trim().slice(0, 50) || `OF-${idx + 1}`,
    name: String(raw?.name || `Offer ${idx + 1}`).trim().slice(0, 200) || `Offer ${idx + 1}`,
    totalCap: Math.max(0, Math.min(10000, Math.round(Number(raw?.totalCap) || 0))),
    pointsPerCap: Math.max(0, Math.min(100000, Math.round(Number(raw?.pointsPerCap) || 0))),
    openHour: cleanOpenHour,
    capHour: cleanCapHour,
    timeWindow: String(raw?.timeWindow || 'Cả ngày').trim().slice(0, 80),
    note: String(raw?.note || '').trim().slice(0, 300),
    condition: String(raw?.condition || 'Tất cả thành viên').trim().slice(0, 150),
    eligibilityType: ['all', 'exclude_new', 'custom'].includes(raw?.eligibilityType)
      ? raw.eligibilityType
      : 'all',
    eligibleMemberIds: Array.isArray(raw?.eligibleMemberIds)
      ? raw.eligibleMemberIds.slice(0, 100).map((id) => String(id))
      : [],
    hidden: Boolean(raw?.hidden),
    ...(folderGroup ? { folderGroup } : {}),
  };
}

export function sanitizeLockedCells(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean = {};
  for (const campId of Object.keys(raw).slice(0, 200)) {
    const row = raw[campId];
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const cleanRow = {};
    for (const memId of Object.keys(row).slice(0, 100)) {
      if (row[memId] === true) {
        cleanRow[memId] = true;
      }
    }
    if (Object.keys(cleanRow).length > 0) {
      clean[campId] = cleanRow;
    }
  }
  return clean;
}

export function sanitizeDailyDraftEntry(entry, members = []) {
  if (!entry || typeof entry !== 'object' || !Array.isArray(entry.campaigns)) {
    return null;
  }
  const cleanCampaigns = sortOffersByPointsDesc(
    entry.campaigns.slice(0, 200).map((c, idx) => ({
      ...sanitizeDailyOfferItem(c, idx),
      hidden: false,
    }))
  );
  const cleanMatrix = normalizeMatrix(entry.matrix, cleanCampaigns, members);
  const cleanLockedCells = sanitizeLockedCells(entry.lockedCells);
  const updatedAt =
    typeof entry.updatedAt === 'string' && entry.updatedAt.trim()
      ? entry.updatedAt.trim().slice(0, 40)
      : '';
  return {
    campaigns: cleanCampaigns,
    matrix: cleanMatrix,
    ...(Object.keys(cleanLockedCells).length > 0 ? { lockedCells: cleanLockedCells } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function sanitizeDailyDraftsMap(raw, members = []) {
  if (!raw || typeof raw !== 'object') return {};
  const validDates = Object.keys(raw)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, MAX_DAILY_DRAFTS);

  const out = {};
  for (const dateStr of validDates) {
    const cleanEntry = sanitizeDailyDraftEntry(raw[dateStr], members);
    if (cleanEntry) {
      out[dateStr] = cleanEntry;
    }
  }
  return out;
}

/**
 * Fast O(1)-key draft update for rapid interactive cell edits when `campaigns` and `matrix`
 * are already normalized for `targetDate`. Preserves existing sibling dates without re-sanitizing
 * every historical draft entry on every single click, while enforcing `MAX_DAILY_DRAFTS`.
 * Pass `lockedCells` explicitly to update pinned cells, or leave `undefined` to preserve existing locks.
 */
export function updateDailyDraftSingleDate(
  existingDrafts,
  targetDate,
  campaigns,
  matrix,
  updatedAt = new Date().toISOString(),
  lockedCells = undefined
) {
  const base = existingDrafts && typeof existingDrafts === 'object' ? existingDrafts : {};
  if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return base;
  }
  const effectiveLocks =
    lockedCells !== undefined
      ? sanitizeLockedCells(lockedCells)
      : sanitizeLockedCells(base[targetDate]?.lockedCells);
  const nextEntry = {
    campaigns: Array.isArray(campaigns) ? campaigns : [],
    matrix: matrix && typeof matrix === 'object' ? matrix : {},
    ...(Object.keys(effectiveLocks).length > 0 ? { lockedCells: effectiveLocks } : {}),
    updatedAt,
  };

  const next = { ...base, [targetDate]: nextEntry };
  const keys = Object.keys(next);
  if (keys.length <= MAX_DAILY_DRAFTS) {
    return next;
  }

  const keptDates = keys
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, MAX_DAILY_DRAFTS);
  const trimmed = {};
  for (const d of keptDates) {
    trimmed[d] = next[d];
  }
  return trimmed;
}

export function hasNonZeroAllocation(matrix, campaigns = [], members = []) {
  if (!matrix || typeof matrix !== 'object') return false;
  for (const camp of campaigns) {
    const row = matrix[camp.id];
    if (!row || typeof row !== 'object') continue;
    for (const mem of members) {
      if (Number(row[mem.id] || 0) > 0) return true;
    }
  }
  return false;
}

/**
 * Resolve the effective campaigns & matrix for a given distributionDate.
 * Priority:
 *  1. Per-date draft in `dailyDrafts[dateStr]`
 *  2. Latest saved record in `history` for `dateStr`
 *  3. Legacy `group.matrix` on `todayStr` (upgrade compatibility before first per-date draft)
 *  4. Active (non-hidden) offers from Master Catalog with an empty matrix
 */
export function resolveDateDistributionState({
  dateStr,
  todayStr,
  dailyDrafts = {},
  history = [],
  masterCampaigns = [],
  members = [],
  legacyMatrix = null,
}) {
  const cleanMaster = sortOffersByPointsDesc(masterCampaigns || []);
  const masterActive = getActiveOffers(cleanMaster);

  const draft = dateStr && dailyDrafts && typeof dailyDrafts === 'object' ? dailyDrafts[dateStr] : null;
  if (draft && Array.isArray(draft.campaigns)) {
    const draftOffers = getActiveOffers(sortOffersByPointsDesc(draft.campaigns));
    return {
      dateStr,
      campaigns: draftOffers,
      matrix: normalizeMatrix(draft.matrix, draftOffers, members),
      source: 'draft',
    };
  }

  const savedRecord = getSavedDistributionForDate(history, dateStr);
  if (savedRecord) {
    const savedOffers = getActiveOffers(sortOffersByPointsDesc(savedRecord.campaigns || []));
    return {
      dateStr,
      campaigns: savedOffers,
      matrix: normalizeMatrix(savedRecord.matrix, savedOffers, members),
      source: 'history',
    };
  }

  if (dateStr && todayStr && dateStr === todayStr && hasNonZeroAllocation(legacyMatrix, masterActive, members)) {
    return {
      dateStr,
      campaigns: masterActive,
      matrix: normalizeMatrix(legacyMatrix, masterActive, members),
      source: 'legacy_today',
    };
  }

  return {
    dateStr,
    campaigns: masterActive,
    matrix: createEmptyMatrix(masterActive, members),
    source: 'catalog',
  };
}

/**
 * Build the merged list for the quick per-day offer picker modal inside Chia CAP.
 * Includes every offer from Master Catalog plus any date-only / historical offer active on this day.
 */
export function buildQuickDailyOfferList(masterCatalog = [], dateCampaigns = []) {
  const sortedCatalog = sortOffersByPointsDesc(masterCatalog || []);
  const dateMap = new Map((dateCampaigns || []).map((c) => [c.id, c]));
  const catalogIds = new Set();
  const rows = [];

  for (const catOffer of sortedCatalog) {
    catalogIds.add(catOffer.id);
    const activeOnDate = dateMap.get(catOffer.id);
    const checked = Boolean(activeOnDate);
    const effective = activeOnDate || catOffer;
    const catCapHour = String(catOffer.capHour || '').trim() || '10h';
    const catOpenHour = String(catOffer.openHour || '').trim() || getOfferOpenHour(catOffer);
    rows.push({
      id: catOffer.id,
      code: effective.code,
      name: effective.name,
      totalCap: Number(effective.totalCap) || 0,
      pointsPerCap: Number(effective.pointsPerCap) || 0,
      capHour: String(effective.capHour || '').trim() || '10h',
      openHour: String(effective.openHour || '').trim() || getOfferOpenHour(effective),
      eligibilityType: effective.eligibilityType || 'all',
      eligibleMemberIds: Array.isArray(effective.eligibleMemberIds) ? effective.eligibleMemberIds : [],
      timeWindow: effective.timeWindow || 'Cả ngày',
      note: effective.note || '',
      condition: effective.condition || 'Tất cả thành viên',
      folderGroup: effective.folderGroup || '',
      checked,
      inCatalog: true,
      catalogHidden: Boolean(catOffer.hidden),
      catalogTotalCap: Number(catOffer.totalCap) || 0,
      catalogPointsPerCap: Number(catOffer.pointsPerCap) || 0,
      catalogCapHour: catCapHour,
      catalogOpenHour: catOpenHour,
      offer: effective,
    });
  }

  for (const dateOffer of sortOffersByPointsDesc(dateCampaigns || [])) {
    if (catalogIds.has(dateOffer.id)) continue;
    const effCapHour = String(dateOffer.capHour || '').trim() || '10h';
    const effOpenHour = String(dateOffer.openHour || '').trim() || getOfferOpenHour(dateOffer);
    rows.push({
      id: dateOffer.id,
      code: dateOffer.code,
      name: dateOffer.name,
      totalCap: Number(dateOffer.totalCap) || 0,
      pointsPerCap: Number(dateOffer.pointsPerCap) || 0,
      capHour: effCapHour,
      openHour: effOpenHour,
      eligibilityType: dateOffer.eligibilityType || 'all',
      eligibleMemberIds: Array.isArray(dateOffer.eligibleMemberIds) ? dateOffer.eligibleMemberIds : [],
      timeWindow: dateOffer.timeWindow || 'Cả ngày',
      note: dateOffer.note || '',
      condition: dateOffer.condition || 'Tất cả thành viên',
      folderGroup: dateOffer.folderGroup || '',
      checked: true,
      inCatalog: false,
      catalogHidden: false,
      catalogTotalCap: Number(dateOffer.totalCap) || 0,
      catalogPointsPerCap: Number(dateOffer.pointsPerCap) || 0,
      catalogCapHour: effCapHour,
      catalogOpenHour: effOpenHour,
      offer: dateOffer,
    });
  }

  return sortOffersByPointsDesc(rows);
}

/**
 * Apply quick per-day offer selection without mutating Master Catalog (`group.campaigns`).
 * Keeps existing matrix cell values for offers that remain checked.
 */
export function applyQuickDailyOfferSelection({
  catalogCampaigns = [],
  currentDateCampaigns = [],
  currentDateMatrix = {},
  members = [],
  selectionItems = [],
}) {
  const catalogMap = new Map((catalogCampaigns || []).map((c) => [c.id, c]));
  const dateMap = new Map((currentDateCampaigns || []).map((c) => [c.id, c]));
  const selected = [];

  for (let idx = 0; idx < (selectionItems || []).length; idx++) {
    const item = selectionItems[idx];
    if (!item || !item.checked) continue;
    const base = dateMap.get(item.id) || catalogMap.get(item.id) || item.offer;
    if (!base) continue;

    const cleanCapHour =
      item.capHour !== undefined && String(item.capHour).trim() !== ''
        ? String(item.capHour).trim()
        : base.capHour;
    const cleanOpenHour =
      item.openHour !== undefined && String(item.openHour).trim() !== ''
        ? String(item.openHour).trim()
        : base.openHour;

    const merged = sanitizeDailyOfferItem(
      {
        ...base,
        totalCap: item.totalCap !== undefined ? item.totalCap : base.totalCap,
        pointsPerCap: item.pointsPerCap !== undefined ? item.pointsPerCap : base.pointsPerCap,
        capHour: cleanCapHour,
        openHour: cleanOpenHour,
        hidden: false,
      },
      idx
    );
    merged.hidden = false;
    selected.push(merged);
  }

  const nextCampaigns = sortOffersByPointsDesc(selected);
  const nextMatrix = normalizeMatrix(currentDateMatrix, nextCampaigns, members);
  return {
    campaigns: nextCampaigns,
    matrix: nextMatrix,
  };
}

/**
 * Sync selected offers from the daily picker back into Master Catalog (`group.campaigns`):
 * - Any checked offer is forced visible (`hidden: false` / "bật hiện")
 * - Its `totalCap`, `pointsPerCap`, `capHour`, and `openHour` update to match the edited values
 * - Unchecked offers and offers not in the catalog are left untouched
 */
export function syncCatalogFromDailySelection(catalogCampaigns = [], selectionItems = []) {
  const checkedById = new Map();
  for (const item of selectionItems || []) {
    if (!item || !item.checked || !item.id) continue;
    checkedById.set(item.id, item);
  }
  if (checkedById.size === 0) {
    return sortOffersByPointsDesc(catalogCampaigns || []);
  }

  const nextCatalog = (catalogCampaigns || []).map((catOffer) => {
    const picked = checkedById.get(catOffer.id);
    if (!picked) return catOffer;
    const cleanCap =
      picked.totalCap !== undefined
        ? Math.max(0, Math.min(10000, Math.round(Number(picked.totalCap) || 0)))
        : Math.max(0, Math.min(10000, Math.round(Number(catOffer.totalCap) || 0)));
    const cleanPoints =
      picked.pointsPerCap !== undefined
        ? Math.max(0, Math.min(100000, Math.round(Number(picked.pointsPerCap) || 0)))
        : Math.max(0, Math.min(100000, Math.round(Number(catOffer.pointsPerCap) || 0)));
    const rawPickedCapHour =
      picked.capHour !== undefined ? String(picked.capHour).trim().slice(0, 20) : '';
    const cleanCapHour = rawPickedCapHour || String(catOffer.capHour || '').trim().slice(0, 20) || '10h';
    const rawPickedOpenHour =
      picked.openHour !== undefined ? String(picked.openHour).trim().slice(0, 20) : '';
    const cleanOpenHour =
      rawPickedOpenHour ||
      String(catOffer.openHour || '').trim().slice(0, 20) ||
      getOfferOpenHour({ ...catOffer, capHour: cleanCapHour });
    return {
      ...catOffer,
      hidden: false,
      totalCap: cleanCap,
      pointsPerCap: cleanPoints,
      capHour: cleanCapHour,
      openHour: cleanOpenHour,
    };
  });

  return sortOffersByPointsDesc(nextCatalog);
}

/**
 * Pull currently enabled (`!hidden`) offers from Master Catalog into a specific date's draft,
 * preserving matrix allocations for offers whose IDs still match.
 */
export function syncDateDraftFromCatalog({
  catalogCampaigns = [],
  currentDateMatrix = {},
  members = [],
}) {
  const nextCampaigns = getActiveOffers(sortOffersByPointsDesc(catalogCampaigns || [])).map(
    (c, idx) => ({
      ...sanitizeDailyOfferItem(c, idx),
      hidden: false,
    })
  );
  const nextMatrix = normalizeMatrix(currentDateMatrix, nextCampaigns, members);
  return {
    campaigns: nextCampaigns,
    matrix: nextMatrix,
  };
}
