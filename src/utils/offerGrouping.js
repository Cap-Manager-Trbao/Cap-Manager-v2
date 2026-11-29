export const PRESET_OFFER_FOLDER_GROUPS = [
  'Group 47',
  'Group 13',
  'Khác',
];

const PRESET_ORDER = new Map([
  ['Group 47', 0],
  ['Group 13', 1],
  ['Khác', 9999],
]);

const LEGACY_MERGED_TO_OTHER_RE = /^(offer\s*treo|swee?p\s*stakes?|sweeptake)$/i;

export function sanitizeFolderGroupName(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 60);
}

/**
 * Automatically infer a default folder group for an offer based on its name/code.
 * Matches:
 * - EverydayHealth / Everyday Health / (47) -> "Group 47"
 * - (13) / Red Arrow / Mylending -> "Group 13"
 * - Offer treo, Sweepstakes, and everything else -> "Khác"
 */
export function inferOfferFolderGroup(offer) {
  const haystack = `${String(offer?.name || '')} ${String(offer?.code || '')}`.trim();
  if (!haystack) return 'Khác';

  if (/everyday\s*health/i.test(haystack) || /\(\s*47\s*\)|\bgroup\s*47\b/i.test(haystack)) {
    return 'Group 47';
  }
  if (
    /\(\s*13\s*\)|\bgroup\s*13\b|red\s*arrow|my\s*lending/i.test(haystack)
  ) {
    return 'Group 13';
  }
  return 'Khác';
}

/**
 * Resolve the effective folder group for an offer:
 * explicit `offer.folderGroup` wins (legacy "Offer treo"/"Sweepstakes" normalize to "Khác");
 * otherwise auto-infer from name/code.
 */
export function resolveOfferFolderGroup(offer) {
  const explicit = sanitizeFolderGroupName(offer?.folderGroup);
  if (explicit) {
    if (LEGACY_MERGED_TO_OTHER_RE.test(explicit)) {
      return 'Khác';
    }
    return explicit;
  }
  return inferOfferFolderGroup(offer);
}

export function compareFolderGroupNames(a, b) {
  const orderA = PRESET_ORDER.has(a) ? PRESET_ORDER.get(a) : 500;
  const orderB = PRESET_ORDER.has(b) ? PRESET_ORDER.get(b) : 500;
  if (orderA !== orderB) return orderA - orderB;
  return String(a).localeCompare(String(b), 'vi');
}

/**
 * Group an array of offers into ordered folder group summaries.
 */
export function groupOffersByFolder(offers = [], extraEmptyFolders = []) {
  const map = new Map();

  for (const folderRaw of extraEmptyFolders || []) {
    const folderName = sanitizeFolderGroupName(folderRaw);
    if (!folderName) continue;
    if (!map.has(folderName)) {
      map.set(folderName, []);
    }
  }

  for (const offer of offers || []) {
    if (!offer) continue;
    const folderName = resolveOfferFolderGroup(offer);
    if (!map.has(folderName)) {
      map.set(folderName, []);
    }
    map.get(folderName).push(offer);
  }

  return [...map.entries()]
    .sort(([a], [b]) => compareFolderGroupNames(a, b))
    .map(([folderName, folderOffers]) => {
      const activeList = folderOffers.filter((o) => !o.hidden);
      const totalCap = activeList.reduce((sum, o) => sum + (Number(o.totalCap) || 0), 0);
      const totalPoints = activeList.reduce(
        (sum, o) => sum + (Number(o.totalCap) || 0) * (Number(o.pointsPerCap) || 0),
        0
      );
      return {
        folderName,
        isPreset: PRESET_ORDER.has(folderName),
        offers: folderOffers,
        totalOffers: folderOffers.length,
        activeOffers: activeList.length,
        hiddenOffers: folderOffers.length - activeList.length,
        totalCap,
        totalPoints,
      };
    });
}

/**
 * Collect all known folder names (presets + custom names currently used on offers).
 */
export function collectAvailableFolderGroups(offers = [], extraFolders = []) {
  const set = new Set(PRESET_OFFER_FOLDER_GROUPS);
  for (const raw of extraFolders || []) {
    const clean = sanitizeFolderGroupName(raw);
    if (clean) set.add(clean);
  }
  for (const offer of offers || []) {
    const folder = resolveOfferFolderGroup(offer);
    if (folder) set.add(folder);
  }
  return [...set].sort(compareFolderGroupNames);
}

/**
 * Assign `folderName` to the selected offer IDs. Pass empty string to reset to auto-classification.
 */
export function assignFolderGroupToOffers(offers = [], targetOfferIds = [], folderName = '') {
  const targetSet = new Set(targetOfferIds || []);
  const cleanFolder = sanitizeFolderGroupName(folderName);
  return (offers || []).map((offer) => {
    if (!offer || !targetSet.has(offer.id)) return offer;
    if (!cleanFolder) {
      const { folderGroup: _removed, ...rest } = offer;
      return rest;
    }
    return {
      ...offer,
      folderGroup: cleanFolder,
    };
  });
}

/**
 * Rename all offers belonging to `oldFolder` into `newFolder`.
 */
export function renameFolderGroupInOffers(offers = [], oldFolder, newFolder) {
  const fromName = sanitizeFolderGroupName(oldFolder);
  const toName = sanitizeFolderGroupName(newFolder);
  if (!fromName || !toName || fromName === toName) return offers;
  return (offers || []).map((offer) => {
    if (!offer) return offer;
    if (resolveOfferFolderGroup(offer) !== fromName) return offer;
    return {
      ...offer,
      folderGroup: toName,
    };
  });
}

/**
 * Apply automatic folder inference explicitly onto all offers (or only offers without explicit folder).
 */
export function autoAssignAllOfferFolderGroups(offers = [], overwriteExisting = false) {
  return (offers || []).map((offer) => {
    if (!offer) return offer;
    const explicit = sanitizeFolderGroupName(offer.folderGroup);
    if (explicit && !overwriteExisting) return offer;
    return {
      ...offer,
      folderGroup: inferOfferFolderGroup(offer),
    };
  });
}
