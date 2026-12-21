/**
 * CAP Manager – Smart Multi-Criteria & Multi-Day Shift-Aware CAP Distribution Engine
 * Pure JavaScript module (no UI dependencies)
 *
 * Shift & Fairness Rules:
 * 1. CAP Cycle Availability:
 *    - Cycle = [today Ca 2, today Ca 3, tomorrow Ca 1].
 *    - Members off all 3 shifts in cycle OR `active === false` receive 0 CAP.
 *    - Missing explicit `shiftSchedule[today|tomorrow]` entries are detected & surfaced as warnings.
 * 2. Offer Open Hour (`openHour`) vs Shared CAP Hour (`capHour`):
 *    - All-day / Morning shared CAP hour (e.g. `openHour = 'Cả ngày'` or `capHour = '10h'`):
 *      all 3 cycle shifts eligible; prioritizes `Ca 1` tomorrow.
 *    - Opens `20h`, shared CAP hour `23h`: `Ca 2` and `Ca 3` today eligible (`Ca 3` prioritized first);
 *      members working ONLY `Ca 1` tomorrow are excluded when `Ca 2`/`Ca 3` peers exist.
 *    - Opens `20h`, shared CAP hour != `23h` (e.g. `21h30`): `Ca 3` today AND `Ca 1` tomorrow eligible.
 * 3. Core Fairness & Spread:
 *    - Assign 100% of every offer's CAP; target equal points across peers with tight 5–10pt spread.
 *    - When total points divide evenly across peers (same tier, no new-member reduction), skip Leader priority.
 *    - When Leader priority applies, Leader edge stays gentle within the 5–10pt ceiling.
 * 4. Gentle Shift-Tier Adjustment:
 *    - 3 cycle shifts >~ 2 cycle shifts with Ca 3 >= 2 cycle shifts without Ca 3 (compensated via high-pt all-day) > 1 cycle shift.
 *    - Within 1-cycle-shift members, rank by (a) total shifts across the 2 days and (b) workable offer types.
 * 5. New Members: `newMemberMode === 'less'` receives ~half (~45-52%) of same-group peer CAP.
 */

import { addDaysToIso, getTodayDateString } from './storage.js';

function createRng(seed = 1) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Sort offers by pointsPerCap descending, then totalCap descending.
 */
export function sortOffersByPointsDesc(offers) {
  return [...(offers || [])].sort((a, b) => {
    const pDiff = (Number(b.pointsPerCap) || 0) - (Number(a.pointsPerCap) || 0);
    if (pDiff !== 0) return pDiff;
    const cDiff = (Number(b.totalCap) || 0) - (Number(a.totalCap) || 0);
    if (cDiff !== 0) return cDiff;
    return String(a.code || '').localeCompare(String(b.code || ''));
  });
}

/**
 * Filter out offers marked `hidden: true` so they are excluded from CAP distribution.
 */
export function getActiveOffers(offers) {
  return (Array.isArray(offers) ? offers : []).filter((offer) => offer && !offer.hidden);
}

function isCellLocked(lockedCells, campId, memId) {
  return Boolean(lockedCells && lockedCells[campId] && lockedCells[campId][memId]);
}

/**
 * Compute gentle rollover point offsets from the latest saved history snapshot strictly before `currentDistributionDate`.
 */
export function computeRolloverPointOffsets(historyRecords, members, currentDistributionDate) {
  if (!Array.isArray(historyRecords) || historyRecords.length === 0 || !Array.isArray(members) || members.length === 0) {
    return { sourceDate: null, sourceRecordId: null, offsetsByMemberId: {} };
  }

  const targetDate = currentDistributionDate || getTodayDateString();
  const candidates = historyRecords
    .filter((rec) => rec && rec.date && rec.date < targetDate && rec.matrix && Array.isArray(rec.campaigns))
    .sort((a, b) => {
      const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.savedAt || '').localeCompare(String(a.savedAt || ''));
    });

  const latest = candidates[0];
  if (!latest) {
    return { sourceDate: null, sourceRecordId: null, offsetsByMemberId: {} };
  }

  const prevMembers =
    Array.isArray(latest.members) && latest.members.length > 0 ? latest.members : members;
  const prevMemberById = new Map(prevMembers.filter(Boolean).map((m) => [m.id, m]));
  const prevStats = computeDistributionStats(
    latest.matrix,
    latest.campaigns,
    prevMembers,
    latest.date
  );

  // Compare yesterday's points only among active non-new peers in the SAME yesterday shift tier
  const getYesterdayTierKey = (mem) => {
    const info = getMemberShiftTierInfo(mem, latest.date, latest.campaigns);
    if (info.tier === 'single_cycle') {
      return `${info.tier}:${info.twoDayTotalShifts}:${info.workableCategoriesCount}`;
    }
    return info.tier;
  };

  const baselineByTier = new Map();
  const tierKeyByMemberId = new Map();
  for (const s of prevStats.memberStats) {
    if (s.active === false || s.isNew || s.totalCap <= 0) continue;
    const prevMem = prevMemberById.get(s.memberId);
    if (!prevMem) continue;
    const tierKey = getYesterdayTierKey(prevMem);
    tierKeyByMemberId.set(s.memberId, tierKey);
    if (!baselineByTier.has(tierKey)) baselineByTier.set(tierKey, []);
    baselineByTier.get(tierKey).push(s);
  }

  const tierAvgByKey = new Map();
  for (const [tierKey, list] of baselineByTier.entries()) {
    if (list.length < 2) continue;
    const avg = list.reduce((sum, s) => sum + s.totalPoints, 0) / list.length;
    tierAvgByKey.set(tierKey, avg);
  }

  const offsetsByMemberId = {};
  for (const mem of members) {
    if (mem.active === false || mem.isNew) {
      offsetsByMemberId[mem.id] = 0;
      continue;
    }
    const prevM = prevStats.memberTotalsMap[mem.id];
    const tierKey = tierKeyByMemberId.get(mem.id);
    const tierAvgPts = tierKey !== undefined ? tierAvgByKey.get(tierKey) : undefined;
    if (!prevM || prevM.totalCap <= 0 || tierAvgPts === undefined) {
      offsetsByMemberId[mem.id] = 0;
      continue;
    }
    const rawDelta = Math.round((prevM.totalPoints - tierAvgPts) * 0.45);
    offsetsByMemberId[mem.id] = Math.max(-16, Math.min(16, rawDelta));
  }

  return {
    sourceDate: latest.date,
    sourceRecordId: latest.id || null,
    offsetsByMemberId,
  };
}

/**
 * Parse a CAP hour label like "10h", "21h30", "23h", "14h45" into decimal hours [0..24).
 */
export function parseCapHour(capHourStr) {
  if (capHourStr === null || capHourStr === undefined) return null;
  const text = String(capHourStr).trim().toLowerCase();
  if (!text) return null;

  const match = text.match(/(\d{1,2})\s*(?:h|:)\s*(\d{1,2})?/) || text.match(/^(\d{1,2})$/);
  if (!match) return null;

  const hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (!Number.isFinite(hour) || hour < 0 || hour > 24) return null;
  if (!Number.isFinite(minute) || minute < 0 || minute >= 60) return null;
  return hour + minute / 60;
}

/**
 * Classify an offer's CAP hour into shift bucket:
 * - 'morning' (10h -> All-day / daytime / Ca 1 next day)
 * - 'afternoon' (13h30-18h59 -> Ca 2 today)
 * - 'evening' (19h-23h59 -> 21h30 / 23h offers opening ~20h+, requires Ca 3 today)
 */
export function getCampaignTimeBucket(capHourStr) {
  const h = parseCapHour(capHourStr);
  if (h === null) return 'any';
  if (h >= 6 && h < 13.5) return 'morning';
  if (h >= 13.5 && h < 19) return 'afternoon';
  return 'evening';
}

/**
 * Resolve an offer's open hour (`openHour`), inferring cleanly from `capHour`/`timeWindow`
 * for legacy offers stored without an explicit `openHour` field.
 */
export function getOfferOpenHour(campaign) {
  const explicit = String(campaign?.openHour || '').trim();
  if (explicit) return explicit;

  const h = parseCapHour(campaign?.capHour);
  const tw = String(campaign?.timeWindow || '').trim().toLowerCase();
  if (tw.includes('cả ngày') || tw.includes('ca ngay') || tw.includes('all day')) {
    return 'Cả ngày';
  }
  if (h !== null && h >= 19) {
    return '20h';
  }
  if (tw && !tw.includes('10h') && /(?:mở|từ|tu|open)?\s*(?:19|20|21|22|23)\s*h/.test(tw) && h === null) {
    return '20h';
  }
  return 'Cả ngày';
}

function isOpenHourAllDayOrDaytime(openHourStr) {
  const txt = String(openHourStr || '').trim().toLowerCase();
  if (!txt) return true;
  if (txt.includes('cả ngày') || txt.includes('ca ngay') || txt.includes('all') || txt.includes('sáng')) {
    return true;
  }
  const h = parseCapHour(txt);
  if (h !== null) {
    return h < 19;
  }
  return true;
}

/**
 * Classify an offer into one of the CAP distribution shift rules:
 * - 'all_day_morning': Open all day / daytime OR shared morning CAP hour (e.g. 10h next day).
 *   All 3 cycle shifts eligible; prioritizes `Ca 1` tomorrow.
 * - 'all_day_cap23h': Open all day / daytime, shared CAP hour is 23h tonight.
 *   `Ca 2` and `Ca 3` today eligible; members working ONLY `Ca 1` tomorrow are excluded.
 * - 'evening_20h_cap23h': Opens ~20h+, shared CAP hour is 23h (e.g. Mylending).
 *   `Ca 2` and `Ca 3` today eligible (`Ca 3` prioritized first); `Ca 1`-only tomorrow excluded.
 * - 'evening_20h_other': Opens ~20h+, shared CAP hour != 23h (e.g. 21h30).
 *   `Ca 3` today AND `Ca 1` tomorrow eligible.
 */
export function getOfferRuleCategory(campaign) {
  const openHour = getOfferOpenHour(campaign);
  const capH = parseCapHour(campaign?.capHour);

  if (capH !== null && capH >= 5 && capH < 13.5) {
    return 'all_day_morning';
  }
  if (capH !== null && (Math.floor(capH) === 23 || capH === 24)) {
    return isOpenHourAllDayOrDaytime(openHour) ? 'all_day_cap23h' : 'evening_20h_cap23h';
  }
  if (isOpenHourAllDayOrDaytime(openHour)) {
    return 'all_day_morning';
  }
  return 'evening_20h_other';
}

/**
 * True if an offer opens in the evening (~20h+) rather than all-day / morning CAP hour.
 */
export function isEveningOnlyOffer(campaign) {
  const category = getOfferRuleCategory(campaign);
  return category === 'evening_20h_cap23h' || category === 'evening_20h_other';
}

/**
 * True if an offer excludes certain CAP-cycle shifts (evening 20h+ OR 23h tonight CAP cutoff).
 */
export function isOfferShiftRestricted(campaign) {
  return getOfferRuleCategory(campaign) !== 'all_day_morning';
}

/**
 * Get a member's shifts for a given ISO date, falling back to member.shifts.
 */
export function getMemberShiftsOnDate(member, dateStr) {
  if (member?.shiftSchedule && Array.isArray(member.shiftSchedule[dateStr])) {
    return member.shiftSchedule[dateStr];
  }
  if (Array.isArray(member?.shifts) && member.shifts.length > 0) {
    return member.shifts;
  }
  return ['ca1', 'ca2', 'ca3'];
}

/**
 * Detect active members who are missing explicit shift entries in `shiftSchedule[today]`
 * or `shiftSchedule[tomorrow]`, so the UI can warn Leaders instead of silently falling back.
 */
export function detectMissingShiftSchedules(members, distributionDate = null) {
  const today = distributionDate || getTodayDateString();
  const tomorrow = addDaysToIso(today, 1);
  const missingMembers = [];

  for (const mem of Array.isArray(members) ? members : []) {
    if (!mem || mem.active === false) continue;
    const hasToday = Boolean(mem.shiftSchedule && Array.isArray(mem.shiftSchedule[today]));
    const hasTomorrow = Boolean(mem.shiftSchedule && Array.isArray(mem.shiftSchedule[tomorrow]));
    if (!hasToday || !hasTomorrow) {
      missingMembers.push({
        memberId: mem.id,
        name: mem.name,
        missingToday: !hasToday,
        missingTomorrow: !hasTomorrow,
        fallbackTodayShifts: getMemberShiftsOnDate(mem, today),
        fallbackTomorrowShifts: getMemberShiftsOnDate(mem, tomorrow),
      });
    }
  }

  return {
    hasMissing: missingMembers.length > 0,
    today,
    tomorrow,
    missingMembers,
  };
}

function getMemberEffectiveShiftsResolved(member, baseDate, nextDate) {
  return {
    todayShifts: getMemberShiftsOnDate(member, baseDate),
    nextDayShifts: getMemberShiftsOnDate(member, nextDate),
  };
}

function isMemberAvailableResolved(member, baseDate, nextDate) {
  if (!member || member.active === false) return false;
  const todayShifts = getMemberShiftsOnDate(member, baseDate);
  if (todayShifts.includes('ca2') || todayShifts.includes('ca3')) return true;
  const nextDayShifts = getMemberShiftsOnDate(member, nextDate);
  return nextDayShifts.includes('ca1');
}

function isMemberShiftEligibleByFlags(todayShifts, nextDayShifts, category) {
  if (category === 'evening_20h_cap23h' || category === 'all_day_cap23h') {
    return todayShifts.includes('ca3') || todayShifts.includes('ca2');
  }
  if (category === 'evening_20h_other') {
    return todayShifts.includes('ca3') || nextDayShifts.includes('ca1');
  }
  return true;
}

/**
 * Get effective shifts relevant for distributing CAP on `distributionDate`:
 * - `todayShifts`: shifts on `distributionDate`
 * - `nextDayShifts`: shifts on `distributionDate + 1`
 */
export function getMemberEffectiveShiftsForDay(member, distributionDate) {
  const baseDate = distributionDate || getTodayDateString();
  const nextDate = addDaysToIso(baseDate, 1);
  return getMemberEffectiveShiftsResolved(member, baseDate, nextDate);
}

export function isMemberCa3Worker(member, distributionDate = null) {
  const baseDate = distributionDate || getTodayDateString();
  const todayShifts = getMemberShiftsOnDate(member, baseDate);
  return todayShifts.includes('ca3');
}

/**
 * Count how many shifts in the CAP distribution cycle [today Ca2, today Ca3, tomorrow Ca1] a member works.
 */
export function getCapCycleShiftCount(member, distributionDate = null) {
  if (!member || member.active === false) return 0;
  const { todayShifts, nextDayShifts } = getMemberEffectiveShiftsForDay(member, distributionDate);
  let count = 0;
  if (todayShifts.includes('ca2')) count += 1;
  if (todayShifts.includes('ca3')) count += 1;
  if (nextDayShifts.includes('ca1')) count += 1;
  return count;
}

/**
 * Check whether a participating member is eligible by shift rules for a specific offer.
 */
export function isMemberEligibleForOfferByShift(member, campaign, distributionDate = null) {
  if (!isMemberAvailableForCapCycle(member, distributionDate)) return false;
  const { todayShifts, nextDayShifts } = getMemberEffectiveShiftsForDay(member, distributionDate);
  const category = getOfferRuleCategory(campaign);

  if (category === 'evening_20h_cap23h' || category === 'all_day_cap23h') {
    return todayShifts.includes('ca3') || todayShifts.includes('ca2');
  }
  if (category === 'evening_20h_other') {
    return todayShifts.includes('ca3') || nextDayShifts.includes('ca1');
  }
  return true;
}

/**
 * Summarize a member's cycle shift tier, 2-day total shifts, and workable offer categories.
 */
export function getMemberShiftTierInfo(member, distributionDate = null, campaigns = []) {
  const { todayShifts, nextDayShifts } = getMemberEffectiveShiftsForDay(member, distributionDate);
  const hasTodayCa2 = todayShifts.includes('ca2');
  const hasTodayCa3 = todayShifts.includes('ca3');
  const hasNextCa1 = nextDayShifts.includes('ca1');
  const cycleShiftCount = (hasTodayCa2 ? 1 : 0) + (hasTodayCa3 ? 1 : 0) + (hasNextCa1 ? 1 : 0);
  const twoDayTotalShifts = todayShifts.length + nextDayShifts.length;

  let tier = 'off';
  if (cycleShiftCount >= 3) tier = 'full_3';
  else if (cycleShiftCount === 2 && hasTodayCa3) tier = 'two_with_ca3';
  else if (cycleShiftCount === 2) tier = 'two_no_ca3';
  else if (cycleShiftCount === 1) tier = 'single_cycle';

  const workableCategories = new Set(['all_day_morning']);
  if (hasTodayCa2 || hasTodayCa3) {
    workableCategories.add('evening_20h_cap23h');
    workableCategories.add('all_day_cap23h');
  }
  if (hasTodayCa3 || hasNextCa1) workableCategories.add('evening_20h_other');

  let workableOfferCap = 0;
  let totalOfferCap = 0;
  const activeCamps = Array.isArray(campaigns) ? campaigns : [];
  for (const camp of activeCamps) {
    const cap = Math.max(0, Math.round(Number(camp?.totalCap) || 0));
    totalOfferCap += cap;
    if (isMemberEligibleForOfferByShift(member, camp, distributionDate)) {
      workableOfferCap += cap;
    }
  }
  const workableCapRatio = totalOfferCap > 0 ? workableOfferCap / totalOfferCap : workableCategories.size / 3;

  // Strength score in [0..1] used to rank 1-cycle-shift members by:
  // (a) total shifts worked across the 2 days, and (b) workable offer types/coverage.
  const twoDayNorm = Math.max(0, Math.min(1, (twoDayTotalShifts - 1) / 4));
  const categoryNorm = workableCategories.size / 3;
  const offerFlexBonus = hasTodayCa3 ? 1.0 : hasTodayCa2 ? 0.72 : 0.35;
  const singleStrength =
    0.58 * twoDayNorm +
    0.26 * workableCapRatio +
    0.16 * (0.5 * categoryNorm + 0.5 * offerFlexBonus);

  return {
    tier,
    cycleShiftCount,
    twoDayTotalShifts,
    hasTodayCa2,
    hasTodayCa3,
    hasNextCa1,
    workableCategoriesCount: workableCategories.size,
    workableCapRatio,
    singleStrength,
  };
}

/**
 * Compute shift affinity [0.05 .. 1.0] between an offer (or CAP hour string) and member's shifts:
 * - All-day / 10h offers: prioritizes `Ca 1` next day (1.0), then today `Ca 2` / `Ca 3` (0.76).
 * - Evening 20h open + 23h CAP offers: prioritizes `Ca 3` today (1.0), `Ca 2` today (0.78), `Ca 1`-only (0.05).
 * - Evening 20h open + != 23h CAP offers (e.g. 21h30): `Ca 3` today (1.0), `Ca 1` next day (0.86), `Ca 2`-only (0.05).
 */
export function getShiftAffinity(campaignOrHour, shiftsInput) {
  let todayShifts;
  let nextDayShifts;

  if (Array.isArray(shiftsInput)) {
    todayShifts = shiftsInput.length > 0 ? shiftsInput : ['ca1', 'ca2', 'ca3'];
    nextDayShifts = todayShifts;
  } else if (shiftsInput && typeof shiftsInput === 'object') {
    todayShifts = Array.isArray(shiftsInput.todayShifts) ? shiftsInput.todayShifts : ['ca1', 'ca2', 'ca3'];
    nextDayShifts = Array.isArray(shiftsInput.nextDayShifts) ? shiftsInput.nextDayShifts : todayShifts;
  } else {
    todayShifts = ['ca1', 'ca2', 'ca3'];
    nextDayShifts = todayShifts;
  }

  const hasTodayCa2 = todayShifts.includes('ca2');
  const hasTodayCa3 = todayShifts.includes('ca3');
  const hasNextCa1 = nextDayShifts.includes('ca1');

  const isCampObj = campaignOrHour && typeof campaignOrHour === 'object';
  const capHourStr = isCampObj ? campaignOrHour.capHour : campaignOrHour;
  const bucket = getCampaignTimeBucket(capHourStr);

  if (isCampObj) {
    const category = getOfferRuleCategory(campaignOrHour);
    if (category === 'evening_20h_cap23h') {
      if (hasTodayCa3) return 1.0;
      if (hasTodayCa2) return 0.78;
      return 0.05;
    }
    if (category === 'all_day_cap23h') {
      if (hasTodayCa3) return 1.0;
      if (hasTodayCa2) return 0.92;
      return 0.05;
    }
    if (category === 'evening_20h_other') {
      if (hasTodayCa3) return 1.0;
      if (hasNextCa1) return 0.86;
      return 0.05;
    }
    // all_day_morning
    if (bucket === 'afternoon') {
      if (hasTodayCa2) return 1.0;
      if (hasNextCa1) return 0.88;
      if (hasTodayCa3) return 0.76;
      return 0.25;
    }
    if (hasNextCa1) return 1.0;
    if (hasTodayCa2 || hasTodayCa3) return 0.76;
    return 0.25;
  }

  if (bucket === 'any') return 1.0;

  if (bucket === 'morning') {
    if (hasNextCa1) return 1.0;
    if (hasTodayCa2 || hasTodayCa3) return 0.76;
    return 0.25;
  }

  if (bucket === 'afternoon') {
    if (hasTodayCa2) return 1.0;
    if (hasTodayCa3) return 0.65;
    return 0.2;
  }

  const h = parseCapHour(capHourStr);
  if (h !== null && Math.floor(h) === 23) {
    if (hasTodayCa3) return 1.0;
    if (hasTodayCa2) return 0.78;
    return 0.05;
  }

  if (hasTodayCa3) return 1.0;
  if (hasNextCa1) return 0.86;
  return 0.05;
}

/**
 * A member can participate in CAP distribution on `distributionDate` ONLY if:
 * - They are active (`member.active !== false`), AND
 * - They work AT LEAST ONE shift in the CAP cycle:
 *   today's Ca 2 (`ca2`), today's Ca 3 (`ca3`), OR next day's Ca 1 (`ca1`).
 */
export function isMemberAvailableForCapCycle(member, distributionDate = null) {
  if (!member || member.active === false) return false;
  const baseDate = distributionDate || getTodayDateString();
  const nextDate = addDaysToIso(baseDate, 1);
  return isMemberAvailableResolved(member, baseDate, nextDate);
}

/**
 * Reorder members so active members available for the CAP cycle appear first
 * (preserving their relative order), followed by resting / off-cycle / inactive
 * members at the end. Within resting members, anyone with manual cap > 0
 * appears before 0-cap resting members, and permanently paused (`active === false`)
 * members appear last.
 */
export function sortMembersWorkingFirst(members = [], distributionDate = null, matrix = null) {
  if (!Array.isArray(members) || members.length <= 1) {
    return Array.isArray(members) ? [...members] : [];
  }

  const baseDate = distributionDate || getTodayDateString();
  const nextDate = addDaysToIso(baseDate, 1);

  const memberIdsWithCap = new Set();
  if (matrix && typeof matrix === 'object') {
    for (const offerCells of Object.values(matrix)) {
      if (!offerCells || typeof offerCells !== 'object') continue;
      for (const [memId, val] of Object.entries(offerCells)) {
        if (Number(val ?? 0) > 0) {
          memberIdsWithCap.add(memId);
        }
      }
    }
  }

  const working = [];
  const restingWithCap = [];
  const restingZero = [];
  const inactiveWithCap = [];
  const inactiveZero = [];

  for (const mem of members) {
    if (!mem) continue;
    const isActive = mem.active !== false;
    const isAvailable = isActive && isMemberAvailableResolved(mem, baseDate, nextDate);
    if (isAvailable) {
      working.push(mem);
      continue;
    }
    const hasCap = memberIdsWithCap.has(mem.id);
    if (isActive) {
      if (hasCap) restingWithCap.push(mem);
      else restingZero.push(mem);
    } else {
      if (hasCap) inactiveWithCap.push(mem);
      else inactiveZero.push(mem);
    }
  }

  return [...working, ...restingWithCap, ...restingZero, ...inactiveWithCap, ...inactiveZero];
}

/**
 * Determine which active, shift-available members are eligible for a given offer.
 */
export function getEligibleMembersForCampaign(
  campaign,
  members,
  distributionDate = null,
  options = {}
) {
  const baseDate = distributionDate || getTodayDateString();
  const nextDate = addDaysToIso(baseDate, 1);
  const activeMembers = members.filter((m) => isMemberAvailableResolved(m, baseDate, nextDate));
  const type = campaign.eligibilityType || 'all';

  let eligible = activeMembers;
  if (type === 'exclude_new') {
    eligible = activeMembers.filter((m) => !m.isNew);
  } else if (type === 'custom' && Array.isArray(campaign.eligibleMemberIds) && campaign.eligibleMemberIds.length > 0) {
    const allowed = new Set(campaign.eligibleMemberIds);
    eligible = activeMembers.filter((m) => allowed.has(m.id));
  }

  const useShiftMatching = options?.useShiftMatching !== false;
  if (useShiftMatching && isOfferShiftRestricted(campaign)) {
    const category = getOfferRuleCategory(campaign);
    const shiftEligible = eligible.filter((m) => {
      const { todayShifts, nextDayShifts } = getMemberEffectiveShiftsResolved(m, baseDate, nextDate);
      return isMemberShiftEligibleByFlags(todayShifts, nextDayShifts, category);
    });
    if (shiftEligible.length > 0) {
      return shiftEligible;
    }
  }

  return eligible;
}

/**
 * Detect whether the currently saved `matrix` conflicts with updated member shifts.
 */
export function detectDistributionShiftConflicts(
  matrix,
  campaigns,
  members,
  distributionDate = null,
  useShiftMatching = true,
  lockedCells = {}
) {
  const unavailableWithCap = [];
  const nonCa3OnEvening = [];
  if (!matrix || !Array.isArray(campaigns) || !Array.isArray(members)) {
    return { hasConflicts: false, unavailableWithCap, nonCa3OnEvening };
  }

  const targetDate = distributionDate || getTodayDateString();
  const nextDate = addDaysToIso(targetDate, 1);

  const shiftsByMemId = new Map();
  const availableMemIdSet = new Set();
  const participating = [];

  for (const mem of members) {
    if (!mem) continue;
    const shifts = getMemberEffectiveShiftsResolved(mem, targetDate, nextDate);
    shiftsByMemId.set(mem.id, shifts);
    const isAvail =
      mem.active !== false &&
      (shifts.todayShifts.includes('ca2') ||
        shifts.todayShifts.includes('ca3') ||
        shifts.nextDayShifts.includes('ca1'));
    if (isAvail) {
      availableMemIdSet.add(mem.id);
      participating.push(mem);
    }
  }

  for (const mem of members) {
    if (!mem || availableMemIdSet.has(mem.id)) continue;
    let memCap = 0;
    for (const camp of campaigns) {
      memCap += Number(matrix?.[camp.id]?.[mem.id] || 0);
    }
    if (memCap > 0) {
      unavailableWithCap.push({ memberId: mem.id, name: mem.name, cap: memCap });
    }
  }

  if (useShiftMatching) {
    for (const camp of campaigns) {
      const category = getOfferRuleCategory(camp);
      if (category === 'all_day_morning') continue;

      const type = camp.eligibilityType || 'all';
      let baseEligible = participating;
      if (type === 'exclude_new') {
        baseEligible = participating.filter((m) => !m.isNew);
      } else if (
        type === 'custom' &&
        Array.isArray(camp.eligibleMemberIds) &&
        camp.eligibleMemberIds.length > 0
      ) {
        const allowed = new Set(camp.eligibleMemberIds);
        baseEligible = participating.filter((m) => allowed.has(m.id));
      }

      const anyShiftEligible = baseEligible.some((m) => {
        const s = shiftsByMemId.get(m.id);
        return s ? isMemberShiftEligibleByFlags(s.todayShifts, s.nextDayShifts, category) : false;
      });
      if (!anyShiftEligible) continue;

      const campRow = matrix?.[camp.id];
      if (!campRow) continue;

      for (const mem of participating) {
        const s = shiftsByMemId.get(mem.id);
        if (s && isMemberShiftEligibleByFlags(s.todayShifts, s.nextDayShifts, category)) continue;
        if (isCellLocked(lockedCells, camp.id, mem.id)) continue;
        const qty = Number(campRow[mem.id] || 0);
        if (qty > 0) {
          nonCa3OnEvening.push({
            memberId: mem.id,
            name: mem.name,
            offerCode: camp.code,
            cap: qty,
            category,
          });
        }
      }
    }
  }

  return {
    hasConflicts: unavailableWithCap.length > 0 || nonCa3OnEvening.length > 0,
    unavailableWithCap,
    nonCa3OnEvening,
  };
}

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

/**
 * True when participating members share the same shift tier (when shift matching is enabled),
 * no active new-member CAP suppression conflicts, and total points divide evenly across participating members.
 */
export function canDividePointsEqually(
  campaigns,
  participatingMembers,
  activeMembers,
  options = {}
) {
  if (!Array.isArray(participatingMembers) || participatingMembers.length === 0) return false;
  if (!Array.isArray(activeMembers) || activeMembers.length === 0) {
    return false;
  }

  const distributionDate = options?.distributionDate || null;
  const useShiftMatching = options?.useShiftMatching !== false;
  const newMemberMode = options?.newMemberMode || 'normal';

  if (newMemberMode === 'less' && participatingMembers.some((m) => m.isNew && !m.isLeader)) {
    return false;
  }

  if (useShiftMatching && distributionDate) {
    const tierInfos = participatingMembers.map((m) =>
      getMemberShiftTierInfo(m, distributionDate, campaigns)
    );
    const tiers = new Set(tierInfos.map((info) => info.tier));
    if (tiers.size > 1) {
      return false;
    }
    if (tiers.has('single_cycle')) {
      const sigs = new Set(
        tierInfos.map((info) => `${info.twoDayTotalShifts}:${info.workableCategoriesCount}`)
      );
      if (sigs.size > 1) return false;
    }
  }

  let totalPointsAll = 0;
  let pointsGcd = 0;
  for (const camp of campaigns || []) {
    const cap = Math.round(Number(camp.totalCap) || 0);
    const pts = Number(camp.pointsPerCap) || 0;
    if (cap > 0 && pts > 0) {
      totalPointsAll += cap * pts;
      pointsGcd = pointsGcd === 0 ? pts : gcd(pointsGcd, pts);
    }
  }

  const n = participatingMembers.length;
  if (totalPointsAll <= 0 || totalPointsAll % n !== 0) return false;
  const perMemberPts = totalPointsAll / n;
  if (pointsGcd > 0 && perMemberPts % pointsGcd !== 0) return false;
  return true;
}

/**
 * Target relative CAP count weight for an active member.
 */
export function getMemberTargetWeight(member, config) {
  let weight = 1.0;

  if (member.priority === 'high') {
    weight += 0.06;
  } else if (member.priority === 'low') {
    weight -= 0.06;
  }

  if (member.isLeader && !config.skipLeaderPriority) {
    if (config.leaderPriority === 'high') {
      weight += 0.04;
    } else if (config.leaderPriority === 'medium') {
      weight += 0.02;
    }
  }

  const tierInfo = config.tierInfoById?.[member.id];
  if (config.useShiftMatching !== false && config.hasTierSplit && tierInfo) {
    if (tierInfo.tier === 'full_3') {
      weight *= 1.04;
    } else if (tierInfo.tier === 'two_with_ca3') {
      weight *= 1.0;
    } else if (tierInfo.tier === 'two_no_ca3') {
      // Slightly fewer CAPs, compensated with higher-point all-day offers
      weight *= 0.86;
    } else if (tierInfo.tier === 'single_cycle') {
      // 1 shift in cycle -> noticeably fewer, scaled by 2-day shifts & workable offer types
      const singleCapFactor = 0.54 + 0.28 * tierInfo.singleStrength;
      weight *= singleCapFactor;
    }
  }

  if (member.isNew && !member.isLeader && config.newMemberMode === 'less') {
    weight *= 0.46;
  }

  const aiDir = config.memberDirectivesById?.[member.id];
  if (aiDir) {
    if (aiDir.kind === 'boost') weight *= 1.38;
    else if (aiDir.kind === 'reduce') weight *= 0.62;
  }

  return Math.max(0.18, weight);
}

/**
 * Target relative POINTS weight for an active member.
 * - Base goal: equal points across standard peers, with gentle adjustments by shift tier:
 *   - full_3: slightly higher (1.03)
 *   - two_with_ca3: baseline (1.00)
 *   - two_no_ca3: near baseline (0.97) via high-point all-day offers
 *   - single_cycle: noticeably lower (~0.60..0.85) differentiated by 2-day total shifts & workable offer types
 * - New members in 'less' mode keep ~0.46 so point optimization respects half-CAP target.
 */
export function getMemberPointWeight(member, config) {
  let weight = 1.0;
  const tierInfo = config.tierInfoById?.[member.id];

  if (member.isNew && !member.isLeader && config.newMemberMode === 'less') {
    weight = 0.46;
  } else if (config.useShiftMatching !== false && config.hasTierSplit && tierInfo) {
    if (tierInfo.tier === 'full_3') {
      weight = 1.03;
    } else if (tierInfo.tier === 'two_with_ca3') {
      weight = 1.0;
    } else if (tierInfo.tier === 'two_no_ca3') {
      weight = 0.97;
    } else if (tierInfo.tier === 'single_cycle') {
      weight = 0.60 + 0.25 * tierInfo.singleStrength;
    }
  }

  if (
    !(member.isNew && !member.isLeader && config.newMemberMode === 'less') &&
    member.isLeader &&
    !config.skipLeaderPriority &&
    config.leaderPriority !== 'low' &&
    config.leaderPriority !== 'normal'
  ) {
    weight *= config.leaderPriority === 'high' ? 1.03 : 1.02;
  } else if (!member.isLeader && !(member.isNew && config.newMemberMode === 'less')) {
    if (member.priority === 'high') weight *= 1.02;
    else if (member.priority === 'low') weight *= 0.98;
  }

  const aiDir = config.memberDirectivesById?.[member.id];
  if (aiDir) {
    if (aiDir.kind === 'boost') weight *= 1.35;
    else if (aiDir.kind === 'reduce') weight *= 0.65;
  }

  return weight;
}

export function createEmptyMatrix(campaigns, members) {
  const matrix = {};
  for (const camp of campaigns) {
    matrix[camp.id] = {};
    for (const mem of members) {
      matrix[camp.id][mem.id] = 0;
    }
  }
  return matrix;
}

export function normalizeMatrix(matrix, campaigns, members) {
  const next = {};
  for (const camp of campaigns) {
    next[camp.id] = {};
    const row = (matrix && matrix[camp.id]) || {};
    for (const mem of members) {
      const val = Number(row[mem.id]);
      next[camp.id][mem.id] = Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
    }
  }
  return next;
}

export function computeDistributionStats(matrix, campaigns, members, distributionDate = null) {
  const safeMatrix = normalizeMatrix(matrix, campaigns, members);
  const targetDate = distributionDate || getTodayDateString();
  const nextDate = addDaysToIso(targetDate, 1);

  const memberTotals = {};
  for (const mem of members) {
    const effective = getMemberEffectiveShiftsResolved(mem, targetDate, nextDate);
    const availableForCap =
      mem.active !== false &&
      (effective.todayShifts.includes('ca2') ||
        effective.todayShifts.includes('ca3') ||
        effective.nextDayShifts.includes('ca1'));
    memberTotals[mem.id] = {
      memberId: mem.id,
      memberCode: mem.memberCode || '',
      name: mem.name,
      isLeader: Boolean(mem.isLeader),
      isNew: Boolean(mem.isNew),
      active: mem.active !== false,
      availableForCap,
      priority: mem.priority || 'normal',
      todayShifts: effective.todayShifts,
      nextDayShifts: effective.nextDayShifts,
      totalCap: 0,
      totalPoints: 0,
      campaignCount: 0,
      avgPointsPerCap: 0,
      morningCap: 0,
      eveningCap: 0,
    };
  }

  const campaignValidation = [];
  let expectedTotalCap = 0;
  let expectedTotalPoints = 0;
  let assignedTotalCap = 0;
  let assignedTotalPoints = 0;

  for (const camp of campaigns) {
    const targetCap = Math.max(0, Math.round(Number(camp.totalCap) || 0));
    const pointsPerCap = Math.max(0, Number(camp.pointsPerCap) || 0);
    const bucket = getCampaignTimeBucket(camp.capHour);
    expectedTotalCap += targetCap;
    expectedTotalPoints += targetCap * pointsPerCap;

    let rowSum = 0;
    let participants = 0;
    for (const mem of members) {
      const qty = safeMatrix[camp.id][mem.id] || 0;
      rowSum += qty;
      if (qty > 0) {
        participants += 1;
        memberTotals[mem.id].totalCap += qty;
        memberTotals[mem.id].totalPoints += qty * pointsPerCap;
        memberTotals[mem.id].campaignCount += 1;
        if (bucket === 'morning') memberTotals[mem.id].morningCap += qty;
        if (bucket === 'evening') memberTotals[mem.id].eveningCap += qty;
      }
    }

    assignedTotalCap += rowSum;
    assignedTotalPoints += rowSum * pointsPerCap;

    const diff = rowSum - targetCap;
    campaignValidation.push({
      campaignId: camp.id,
      code: camp.code,
      name: camp.name,
      capHour: camp.capHour || '',
      targetCap,
      assignedCap: rowSum,
      diff,
      status: diff === 0 ? 'valid' : diff > 0 ? 'over' : 'under',
      participants,
      pointsPerCap,
    });
  }

  const memberStatsList = members.map((mem) => {
    const stat = memberTotals[mem.id];
    stat.avgPointsPerCap = stat.totalCap > 0 ? Number((stat.totalPoints / stat.totalCap).toFixed(2)) : 0;
    return stat;
  });

  const activeStats = memberStatsList.filter((m) => m.active);
  const participatingStats = memberStatsList.filter(
    (m) => m.active && (m.availableForCap || m.totalCap > 0)
  );
  const spreadSource =
    participatingStats.length > 0
      ? participatingStats
      : activeStats.length > 0
        ? activeStats
        : memberStatsList;

  let maxCapMember = null;
  let minCapMember = null;
  let maxPointsMember = null;
  let minPointsMember = null;

  for (const stat of spreadSource) {
    if (
      !maxCapMember ||
      stat.totalCap > maxCapMember.totalCap ||
      (stat.totalCap === maxCapMember.totalCap && stat.totalPoints > maxCapMember.totalPoints)
    ) {
      maxCapMember = stat;
    }
    if (
      !minCapMember ||
      stat.totalCap < minCapMember.totalCap ||
      (stat.totalCap === minCapMember.totalCap && stat.totalPoints < minCapMember.totalPoints)
    ) {
      minCapMember = stat;
    }
    if (
      !maxPointsMember ||
      stat.totalPoints > maxPointsMember.totalPoints ||
      (stat.totalPoints === maxPointsMember.totalPoints && stat.totalCap > maxPointsMember.totalCap)
    ) {
      maxPointsMember = stat;
    }
    if (
      !minPointsMember ||
      stat.totalPoints < minPointsMember.totalPoints ||
      (stat.totalPoints === minPointsMember.totalPoints && stat.totalCap < minPointsMember.totalCap)
    ) {
      minPointsMember = stat;
    }
  }

  const maxCapMembers = maxCapMember
    ? spreadSource.filter(
        (stat) =>
          stat.totalCap === maxCapMember.totalCap &&
          stat.totalPoints === maxCapMember.totalPoints
      )
    : [];

  const maxPointsMembers = maxPointsMember
    ? spreadSource.filter(
        (stat) =>
          stat.totalPoints === maxPointsMember.totalPoints &&
          stat.totalCap === maxPointsMember.totalCap
      )
    : [];

  const capSpread = maxCapMember && minCapMember ? maxCapMember.totalCap - minCapMember.totalCap : 0;
  const pointSpread = maxPointsMember && minPointsMember ? maxPointsMember.totalPoints - minPointsMember.totalPoints : 0;

  const nonLeaderActiveStats = spreadSource.filter((m) => !m.isLeader);
  let nonLeaderPointSpread = 0;
  if (nonLeaderActiveStats.length > 1) {
    const ptsList = nonLeaderActiveStats.map((m) => m.totalPoints);
    nonLeaderPointSpread = Math.max(...ptsList) - Math.min(...ptsList);
  }

  const invalidCampaigns = campaignValidation.filter((c) => c.status !== 'valid');
  const isAllValid = invalidCampaigns.length === 0 && assignedTotalCap === expectedTotalCap && assignedTotalPoints === expectedTotalPoints;

  return {
    matrix: safeMatrix,
    memberStats: memberStatsList,
    memberTotalsMap: memberTotals,
    campaignValidation,
    invalidCampaigns,
    isAllValid,
    expectedTotalCap,
    expectedTotalPoints,
    assignedTotalCap,
    assignedTotalPoints,
    capSpread,
    pointSpread,
    nonLeaderPointSpread,
    maxCapMember,
    maxCapMembers,
    minCapMember,
    maxPointsMember,
    maxPointsMembers,
    minPointsMember,
  };
}

function cellConcPenalty(idealPerCamp, smallPenaltyFlag, qty) {
  const excess = qty - idealPerCamp;
  let penalty = excess * excess * 0.28;
  if (smallPenaltyFlag && qty >= 3) {
    penalty += (qty - 2) * 1.1;
  }
  return penalty;
}

function prepareFastModel(
  campaigns,
  activeMembers,
  allMembers,
  eligibleByCampaignId,
  targetsByMemberId,
  effectiveShiftsByMemberId,
  config
) {
  const M = activeMembers.length;
  const C = campaigns.length;
  const useShifts = config.useShiftMatching !== false;
  const lockedCells = config.lockedCells || {};
  const baseMatrix = config.baseMatrix || {};
  const rolloverOffsets = config.useRolloverFairness ? config.rolloverOffsets || {} : {};
  const memberDirectivesById = config.memberDirectivesById || {};
  const tierInfoById = config.tierInfoById || {};

  const capWeightFactor = config.capBalanceLevel === 'high' ? 1.15 : 0.6;
  const pointWeightFactor = config.pointBalanceLevel === 'high' ? 2.8 : 1.15;
  const greedyCapWeightFactor = config.capBalanceLevel === 'high' ? 1.15 : 0.6;
  const greedyPointWeightFactor = config.pointBalanceLevel === 'high' ? 2.5 : 1.1;

  const mIdxById = new Map();
  for (let m = 0; m < M; m++) {
    mIdxById.set(activeMembers[m].id, m);
  }

  const mTargetCap = new Float64Array(M);
  const mTargetPts = new Float64Array(M);
  const mAvgCap = new Float64Array(M);
  const mAvgPts = new Float64Array(M);
  const mCapDenom = new Float64Array(M);
  const mRolloverDelta = new Float64Array(M);
  const mCapDirMult = new Float64Array(M);
  const mPtsDirMult = new Float64Array(M);
  const mTierCode = new Uint8Array(M); // 0: full_3, 1: two_with_ca3, 2: two_no_ca3, 3: single_cycle
  const mSingleStrength = new Float64Array(M);

  const includeLeaderInMainPool =
    config.skipLeaderPriority ||
    config.leaderPriority === 'low' ||
    config.leaderPriority === 'normal';

  const standardIdx = [];
  const multiShiftStdIdx = [];
  const full3Idx = [];
  const twoWithCa3Idx = [];
  const twoNoCa3Idx = [];
  const singleIdx = [];
  const bridgeEligibleIdx = [];
  const newLessCheckIdx = [];
  const leaderRawList = [];
  const singleRawList = [];

  for (let m = 0; m < M; m++) {
    const mem = activeMembers[m];
    const target = targetsByMemberId[mem.id];
    const aiDir = memberDirectivesById[mem.id];
    const hasAiOverride = Boolean(aiDir);
    const rolloverDelta = Number(rolloverOffsets[mem.id]) || 0;

    mTargetCap[m] = target.targetCap;
    mTargetPts[m] = target.targetPoints;
    mAvgCap[m] = Math.max(1, target.avgCap);
    mAvgPts[m] = Math.max(1, target.avgPoints);
    mCapDenom[m] = Math.max(1, target.avgCap * 0.65);
    mRolloverDelta[m] = rolloverDelta;
    mCapDirMult[m] = hasAiOverride
      ? aiDir?.kind === 'exact_cap' || aiDir?.kind === 'delta_cap'
        ? 4.2
        : 2.4
      : 1.0;
    mPtsDirMult[m] = hasAiOverride ? 1.8 : 1.0;

    const tierStr = tierInfoById[mem.id]?.tier || 'two_with_ca3';
    const tCode =
      tierStr === 'full_3'
        ? 0
        : tierStr === 'two_with_ca3'
          ? 1
          : tierStr === 'two_no_ca3'
            ? 2
            : 3;
    mTierCode[m] = tCode;
    mSingleStrength[m] = tierInfoById[mem.id]?.singleStrength ?? 0.4;

    if (!(config.newMemberMode === 'less' && mem.isNew && !mem.isLeader)) {
      bridgeEligibleIdx.push(m);
    }

    if (hasAiOverride) continue;

    if (mem.isNew && !mem.isLeader && config.newMemberMode === 'less') {
      newLessCheckIdx.push(m);
    }
    if (mem.isLeader && !includeLeaderInMainPool && tCode !== 3) {
      leaderRawList.push({ m, tCode });
    }

    const isStd =
      (includeLeaderInMainPool || !mem.isLeader) &&
      (config.newMemberMode !== 'less' || !mem.isNew);
    if (isStd) {
      standardIdx.push(m);
      if (tCode !== 3) {
        multiShiftStdIdx.push(m);
        if (tCode === 0) full3Idx.push(m);
        else if (tCode === 1) twoWithCa3Idx.push(m);
        else if (tCode === 2) twoNoCa3Idx.push(m);
      } else {
        singleIdx.push(m);
      }
    }

    if (useShifts && tCode === 3 && !mem.isNew) {
      singleRawList.push(m);
    }
  }

  const allStandardIdx = multiShiftStdIdx.length > 0 ? multiShiftStdIdx : singleIdx;
  const primaryPoolIdx =
    twoWithCa3Idx.length > 0
      ? twoWithCa3Idx
      : full3Idx.length > 0
        ? full3Idx
        : allStandardIdx;

  // Group single-shift standard peers by (twoDayTotalShifts, workableCategoriesCount)
  const singleRankMap = new Map();
  for (const m of singleIdx) {
    const info = tierInfoById[activeMembers[m].id];
    const key = `${info?.twoDayTotalShifts ?? 1}:${info?.workableCategoriesCount ?? 1}`;
    if (!singleRankMap.has(key)) singleRankMap.set(key, []);
    singleRankMap.get(key).push(m);
  }
  const singleRankGroups = Array.from(singleRankMap.values());

  // Precompute pairwise single-shift ordering checks
  const singlePairwise = [];
  if (useShifts && singleIdx.length > 1) {
    for (let i = 0; i < singleIdx.length; i++) {
      for (let j = i + 1; j < singleIdx.length; j++) {
        const mA = singleIdx[i];
        const mB = singleIdx[j];
        const sA = tierInfoById[activeMembers[mA].id]?.singleStrength ?? 0;
        const sB = tierInfoById[activeMembers[mB].id]?.singleStrength ?? 0;
        if (Math.abs(sA - sB) < 0.08) continue;
        const hIdx = sA > sB ? mA : mB;
        const lIdx = sA > sB ? mB : mA;
        const minAdvantage = Math.max(10, Math.round((Math.abs(sA - sB) * 55) / 5) * 5);
        singlePairwise.push({ hIdx, lIdx, minAdvantage });
      }
    }
  }

  const desiredLeaderBonus = config.leaderPriority === 'high' ? 10 : 5;
  const leaderChecks = leaderRawList.map(({ m, tCode }) => ({
    mIdx: m,
    poolIdx:
      tCode === 0 && full3Idx.length > 0
        ? full3Idx
        : tCode === 2 && twoNoCa3Idx.length > 0
          ? twoNoCa3Idx
          : primaryPoolIdx,
    desiredBonus: desiredLeaderBonus,
  }));

  const singleCycleChecks =
    multiShiftStdIdx.length > 0
      ? singleRawList.map((m) => {
          const strength = mSingleStrength[m];
          return {
            mIdx: m,
            maxPtsRatio: 0.72 + 0.17 * strength,
            capRatio: 0.68 + 0.16 * strength,
          };
        })
      : [];

  const twoNoCa3CheckIdx =
    useShifts && twoWithCa3Idx.length > 0
      ? twoNoCa3Idx
      : [];

  // Campaign-level precomputation
  const cPts = new Float64Array(C);
  const cTotalCap = new Int32Array(C);
  const cIdeal = new Float64Array(C);
  const cSmallFlag = new Uint8Array(C);
  const cCat = new Uint8Array(C); // 0: all_day_morning, 1: evening_20h_cap23h, 2: evening_20h_other
  const cRemainingNeeded = new Int32Array(C);

  const cEligIdx = new Array(C);
  const cUnlockedEligIdx = new Array(C);
  const cEligMask = new Uint8Array(C * M);
  const cLockedMask = new Uint8Array(C * M);
  const cShiftUnitPen = new Float64Array(C * M);
  const cShiftGreedyCost = new Float64Array(C * M);

  const lockedInitMatrix = new Int32Array(C * M);
  const lockedInitCaps = new Int32Array(M);
  const lockedInitPts = new Float64Array(M);

  for (let c = 0; c < C; c++) {
    const camp = campaigns[c];
    const totalCap = Math.max(0, Math.round(Number(camp.totalCap) || 0));
    const pts = Math.max(0, Number(camp.pointsPerCap) || 0);
    const eligible = eligibleByCampaignId[camp.id] || [];
    const k = eligible.length || 1;
    const catStr = getOfferRuleCategory(camp);

    cPts[c] = pts;
    cTotalCap[c] = totalCap;
    cIdeal[c] = totalCap / k;
    cSmallFlag[c] = totalCap <= 8 && k >= 4 ? 1 : 0;
    cCat[c] =
      catStr === 'all_day_morning'
        ? 0
        : catStr === 'evening_20h_cap23h'
          ? 1
          : catStr === 'all_day_cap23h'
            ? 3
            : 2;

    const eligList = [];
    const unlockedList = [];

    for (const mem of eligible) {
      const m = mIdxById.get(mem.id);
      if (m === undefined) continue;
      const cellIdx = c * M + m;
      eligList.push(m);
      cEligMask[cellIdx] = 1;

      const affinity = getShiftAffinity(camp, effectiveShiftsByMemberId[mem.id]);
      const penaltyScale = affinity < 0.2 ? 9.0 : affinity < 0.5 ? 2.5 : 0.75;
      cShiftUnitPen[cellIdx] = useShifts ? (1 - affinity) * penaltyScale : 0;
      cShiftGreedyCost[cellIdx] = useShifts ? (1 - affinity) * 0.95 : 0;

      if (isCellLocked(lockedCells, camp.id, mem.id)) {
        cLockedMask[cellIdx] = 1;
      } else {
        unlockedList.push(m);
      }
    }

    let lockedSum = 0;
    for (const mem of allMembers) {
      if (isCellLocked(lockedCells, camp.id, mem.id)) {
        const lockedVal = Math.max(0, Math.floor(Number(baseMatrix?.[camp.id]?.[mem.id]) || 0));
        lockedSum += lockedVal;
        const m = mIdxById.get(mem.id);
        if (m !== undefined) {
          cLockedMask[c * M + m] = 1;
          lockedInitMatrix[c * M + m] = lockedVal;
          lockedInitCaps[m] += lockedVal;
          lockedInitPts[m] += lockedVal * pts;
        }
      }
    }

    cEligIdx[c] = eligList;
    cUnlockedEligIdx[c] = unlockedList;
    cRemainingNeeded[c] = Math.max(0, totalCap - lockedSum);
  }

  // Greedy campaign order (tightest eligibility, then highest pointsPerCap, then highest totalCap)
  const greedyOrder = Array.from({ length: C }, (_, idx) => idx).sort((a, b) => {
    const eligDiff = cEligIdx[a].length - cEligIdx[b].length;
    if (eligDiff !== 0) return eligDiff;
    const ptsDiff = cPts[b] - cPts[a];
    if (ptsDiff !== 0) return ptsDiff;
    return cTotalCap[b] - cTotalCap[a];
  });

  let rolloverActiveCount = 0;
  for (let m = 0; m < M; m++) {
    if (mRolloverDelta[m] !== 0) rolloverActiveCount++;
  }

  // Reusable scratch buffer for effective points in evalFast (single-threaded JS)
  const effPtsScratch = new Float64Array(M);

  const evalFast = (mCap, mPts, concSum, shiftSum) => {
    const pointUnit = 25;
    let capDeviationCost = 0;
    let pointDeviationCost = 0;
    let rolloverTieBreak = 0;

    for (let m = 0; m < M; m++) {
      const cap = mCap[m];
      const pts = mPts[m];
      // Tier 1: balance today's RAW points equally first; rollover never distorts raw spread/tier checks
      effPtsScratch[m] = pts;
      const normCapDiff = (cap - mTargetCap[m]) / mCapDenom[m];
      const normPtsDiff = (pts - mTargetPts[m]) / pointUnit;
      capDeviationCost += normCapDiff * normCapDiff * mCapDirMult[m];
      pointDeviationCost += normPtsDiff * normPtsDiff * mPtsDirMult[m];
      if (rolloverActiveCount > 0 && mRolloverDelta[m] !== 0) {
        // Tier 2: bounded tie-breaker using natural slack (positive delta = higher yesterday -> lower side today)
        rolloverTieBreak +=
          Math.tanh((pts - mTargetPts[m]) / 10) * (mRolloverDelta[m] / 16);
      }
    }
    if (rolloverActiveCount > 0) {
      rolloverTieBreak = (rolloverTieBreak / rolloverActiveCount) * 0.08;
    }

    let capSumAll = 0;
    for (let m = 0; m < M; m++) capSumAll += mCap[m];
    const avgCapAll = capSumAll / Math.max(1, M);

    let peerMaxPts = 0;
    let peerMinPts = 0;
    let peerAvgPts = 0;
    let peerAvgCap = avgCapAll;
    let mainCapSpread = 0;

    const pLen = primaryPoolIdx.length;
    if (pLen > 0) {
      let sumP = 0;
      let sumC = 0;
      let maxP = -Infinity;
      let minP = Infinity;
      let maxC = -Infinity;
      let minC = Infinity;
      for (let i = 0; i < pLen; i++) {
        const m = primaryPoolIdx[i];
        const p = effPtsScratch[m];
        const c = mCap[m];
        sumP += p;
        sumC += c;
        if (p > maxP) maxP = p;
        if (p < minP) minP = p;
        if (c > maxC) maxC = c;
        if (c < minC) minC = c;
      }
      peerMaxPts = maxP;
      peerMinPts = minP;
      peerAvgPts = sumP / pLen;
      peerAvgCap = sumC / pLen;
      mainCapSpread = pLen > 1 ? maxC - minC : 0;
    }

    let spreadCost = 0;
    const addPoolSpread = (pool, weightScale) => {
      const len = pool.length;
      if (len <= 1) return;
      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = 0; i < len; i++) {
        const p = effPtsScratch[pool[i]];
        if (p < minP) minP = p;
        if (p > maxP) maxP = p;
      }
      const spread = maxP - minP;
      const spreadNorm = spread / pointUnit;
      spreadCost += (spreadNorm * 2.8 + spreadNorm * spreadNorm * 2.2) * weightScale;
      if (spread > 10) {
        const over10 = (spread - 10) / 5;
        spreadCost += (over10 * 4.5 + over10 * over10 * 3.8) * weightScale;
      }
    };

    if (useShifts && config.hasTierSplit) {
      addPoolSpread(full3Idx, 1.0);
      addPoolSpread(twoWithCa3Idx, 1.05);
      addPoolSpread(twoNoCa3Idx, 0.95);
      for (let g = 0; g < singleRankGroups.length; g++) {
        addPoolSpread(singleRankGroups[g], 0.95);
      }
    } else {
      addPoolSpread(allStandardIdx, 1.1);
    }

    if (useShifts && full3Idx.length > 0 && twoWithCa3Idx.length > 0) {
      let sumF = 0;
      for (let i = 0; i < full3Idx.length; i++) sumF += effPtsScratch[full3Idx[i]];
      const avgFull3 = sumF / full3Idx.length;
      if (avgFull3 < peerAvgPts) {
        spreadCost += ((peerAvgPts - avgFull3) / pointUnit) * 2.4;
      } else if (avgFull3 - peerAvgPts > 15) {
        const over = (avgFull3 - peerAvgPts - 15) / 5;
        spreadCost += over * 2.5 + over * over * 1.5;
      }
    }

    if (useShifts && twoNoCa3Idx.length > 0 && twoWithCa3Idx.length > 0) {
      const targetTwoNoCa3Pts = peerAvgPts * 0.97;
      for (let i = 0; i < twoNoCa3Idx.length; i++) {
        const p = effPtsScratch[twoNoCa3Idx[i]];
        const gapNorm = Math.abs(p - targetTwoNoCa3Pts) / pointUnit;
        spreadCost += gapNorm * 2.6 + gapNorm * gapNorm * 1.8;
        if (p > peerMaxPts + 5) {
          spreadCost += ((p - peerMaxPts - 5) / 5) * 2.5;
        }
      }
    }

    let roleOrderPenalty = 0;
    for (let i = 0; i < singlePairwise.length; i++) {
      const { hIdx, lIdx, minAdvantage } = singlePairwise[i];
      const ptsH = effPtsScratch[hIdx];
      const ptsL = effPtsScratch[lIdx];
      if (ptsH < ptsL + minAdvantage) {
        const gap = (ptsL + minAdvantage - ptsH) / 5;
        roleOrderPenalty += gap * 3.0 + gap * gap * 1.6;
      }
      if (mCap[hIdx] < mCap[lIdx]) {
        roleOrderPenalty += (mCap[lIdx] - mCap[hIdx]) * 3.5;
      }
    }

    for (let i = 0; i < leaderChecks.length; i++) {
      const { mIdx, poolIdx, desiredBonus } = leaderChecks[i];
      const cap = mCap[mIdx];
      const pts = effPtsScratch[mIdx];
      let lMax = peerMaxPts;
      let lMin = peerMinPts;
      let lAvg = peerAvgPts;
      let lAvgCap = peerAvgCap;
      if (poolIdx.length > 0) {
        let sP = 0;
        let sC = 0;
        lMax = -Infinity;
        lMin = Infinity;
        for (let k = 0; k < poolIdx.length; k++) {
          const pm = poolIdx[k];
          const pp = effPtsScratch[pm];
          sP += pp;
          sC += mCap[pm];
          if (pp > lMax) lMax = pp;
          if (pp < lMin) lMin = pp;
        }
        lAvg = sP / poolIdx.length;
        lAvgCap = sC / poolIdx.length;
      }
      if (cap < lAvgCap - 0.1) {
        roleOrderPenalty += (lAvgCap - cap) * 1.4;
      }
      const desiredMin = Math.min(lMin + 10, lMax + desiredBonus);
      if (pts < desiredMin) {
        const deficit = (desiredMin - pts) / 5;
        roleOrderPenalty += deficit * 1.8 + deficit * deficit * 1.6;
      }
      const maxCapPts = Math.max(lMax + 10, lMin + 10);
      if (pts > maxCapPts) {
        const over = (pts - maxCapPts) / 5;
        roleOrderPenalty += over * 4.2 + over * over * 3.5;
      }
      if (pts - lAvg > 10) {
        const overAvg = (pts - lAvg - 10) / 5;
        roleOrderPenalty += overAvg * 3.5 + overAvg * overAvg * 2.5;
      }
    }

    if (singleCycleChecks.length > 0) {
      let multiSumPts = 0;
      let multiSumCap = 0;
      for (let i = 0; i < multiShiftStdIdx.length; i++) {
        const mm = multiShiftStdIdx[i];
        multiSumPts += effPtsScratch[mm];
        multiSumCap += mCap[mm];
      }
      const multiAvgPts = multiSumPts / multiShiftStdIdx.length;
      const multiAvgCap = multiSumCap / multiShiftStdIdx.length;

      for (let i = 0; i < singleCycleChecks.length; i++) {
        const { mIdx, maxPtsRatio, capRatio } = singleCycleChecks[i];
        const cap = mCap[mIdx];
        const pts = effPtsScratch[mIdx];
        const desiredMaxSinglePts = multiAvgPts * maxPtsRatio;
        if (pts > desiredMaxSinglePts) {
          const overPts = (pts - desiredMaxSinglePts) / 5;
          roleOrderPenalty += overPts * 2.6 + overPts * overPts * 1.8;
        }
        if (pts >= multiAvgPts - 10) {
          roleOrderPenalty += ((pts - (multiAvgPts - 10)) / 5) * 3.2;
        }
        const desiredMaxCap = Math.max(2, Math.floor(multiAvgCap * capRatio));
        if (cap > desiredMaxCap) {
          const overCap = cap - desiredMaxCap;
          roleOrderPenalty += overCap * 3.2 + overCap * overCap * 1.5;
        }
        if (cap < 2 && multiAvgCap >= 4) {
          roleOrderPenalty += (2 - cap) * 4.5;
        }
      }
    }

    if (twoNoCa3CheckIdx.length > 0) {
      const targetMaxNonCa3Cap = Math.max(1, peerAvgCap - 0.8);
      for (let i = 0; i < twoNoCa3CheckIdx.length; i++) {
        const cap = mCap[twoNoCa3CheckIdx[i]];
        if (cap > targetMaxNonCa3Cap) {
          roleOrderPenalty += (cap - targetMaxNonCa3Cap) * 2.4;
        }
      }
    }

    if (newLessCheckIdx.length > 0) {
      let stdCapSum = 0;
      for (let i = 0; i < allStandardIdx.length; i++) stdCapSum += mCap[allStandardIdx[i]];
      const stdAvgCap =
        allStandardIdx.length > 0 ? stdCapSum / allStandardIdx.length : peerAvgCap;
      const desiredMaxCap =
        stdAvgCap >= 6
          ? Math.max(2, Math.min(Math.floor(stdAvgCap * 0.52), Math.floor(stdAvgCap - 3)))
          : stdAvgCap >= 4
            ? Math.max(1, Math.min(Math.floor(stdAvgCap * 0.55), Math.floor(stdAvgCap - 2)))
            : 1;
      const minNewCap = stdAvgCap >= 7 ? 3 : stdAvgCap >= 4 ? 2 : 1;

      for (let i = 0; i < newLessCheckIdx.length; i++) {
        const cap = mCap[newLessCheckIdx[i]];
        if (cap > desiredMaxCap) {
          const excessCap = cap - desiredMaxCap;
          roleOrderPenalty += excessCap * 6.5 + excessCap * excessCap * 3.5;
        }
        if (cap < minNewCap) {
          roleOrderPenalty += (minNewCap - cap) * 6.0;
        }
      }
    }

    const capSpreadPenalty =
      mainCapSpread > 1
        ? (mainCapSpread - 1) * 1.4 + (mainCapSpread - 1) * (mainCapSpread - 1) * 0.8
        : mainCapSpread * 0.25;

    return (
      capWeightFactor * (capDeviationCost * 1.7 + capSpreadPenalty) +
      pointWeightFactor * (pointDeviationCost * 1.3 + spreadCost) +
      concSum +
      shiftSum +
      roleOrderPenalty +
      rolloverTieBreak
    );
  };

  return {
    M,
    C,
    useShifts,
    activeMembers,
    allMembers,
    campaigns,
    greedyOrder,
    greedyCapWeightFactor,
    greedyPointWeightFactor,
    mTargetCap,
    mTargetPts,
    mAvgCap,
    mAvgPts,
    mRolloverDelta,
    bridgeEligibleIdx,
    cPts,
    cIdeal,
    cSmallFlag,
    cCat,
    cRemainingNeeded,
    cEligIdx,
    cUnlockedEligIdx,
    cEligMask,
    cLockedMask,
    cShiftUnitPen,
    cShiftGreedyCost,
    lockedInitMatrix,
    lockedInitCaps,
    lockedInitPts,
    evalFast,
  };
}

function buildMatrixObjectFromFlat(flatMat, model) {
  const { C, M, campaigns, activeMembers, allMembers, lockedInitMatrix } = model;
  const matrix = createEmptyMatrix(campaigns, allMembers);

  for (let c = 0; c < C; c++) {
    const campId = campaigns[c].id;
    const row = matrix[campId];
    for (let m = 0; m < M; m++) {
      row[activeMembers[m].id] = flatMat[c * M + m];
    }
    // Preserve locked values for inactive/unavailable members if any existed
    if (lockedInitMatrix.length > 0) {
      for (const mem of allMembers) {
        if (row[mem.id] === undefined) row[mem.id] = 0;
      }
    }
  }
  return matrix;
}

function runFastGreedyAndBasicPolish(model, seed) {
  const {
    M,
    C,
    useShifts,
    greedyOrder,
    greedyCapWeightFactor,
    greedyPointWeightFactor,
    mTargetCap,
    mTargetPts,
    mAvgCap,
    mAvgPts,
    cPts,
    cIdeal,
    cSmallFlag,
    cCat,
    cRemainingNeeded,
    cEligIdx,
    cUnlockedEligIdx,
    cEligMask,
    cLockedMask,
    cShiftUnitPen,
    cShiftGreedyCost,
    lockedInitMatrix,
    lockedInitCaps,
    lockedInitPts,
    evalFast,
  } = model;

  const rng = createRng(seed);
  const mat = new Int32Array(lockedInitMatrix);
  const mCap = new Int32Array(lockedInitCaps);
  const mPts = new Float64Array(lockedInitPts);

  // Phase 1: Fast randomized greedy unit assignment
  for (let oi = 0; oi < greedyOrder.length; oi++) {
    const c = greedyOrder[oi];
    const remainingNeeded = cRemainingNeeded[c];
    const unlocked = cUnlockedEligIdx[c];
    const uLen = unlocked.length;
    if (remainingNeeded === 0 || uLen === 0) continue;

    const pts = cPts[c];
    const idealPerCamp = cIdeal[c];
    const rowBase = c * M;

    for (let unit = 0; unit < remainingNeeded; unit++) {
      let bestM = unlocked[0];
      let bestScore = Infinity;

      for (let i = 0; i < uLen; i++) {
        const m = unlocked[i];
        const cellIdx = rowBase + m;
        const capRatio = (mCap[m] + 1 - mTargetCap[m]) / mAvgCap[m];
        const ptsRatio = (mPts[m] + pts - mTargetPts[m]) / mAvgPts[m];
        const campSpreadPenalty = (mat[cellIdx] + 1 - idealPerCamp) * 0.4;
        const shiftCost = cShiftGreedyCost[cellIdx];
        const tieNoise = rng() * 0.04;

        const score =
          greedyCapWeightFactor * capRatio +
          greedyPointWeightFactor * ptsRatio +
          campSpreadPenalty +
          shiftCost +
          tieNoise;

        if (score < bestScore) {
          bestScore = score;
          bestM = m;
        }
      }

      mat[rowBase + bestM] += 1;
      mCap[bestM] += 1;
      mPts[bestM] += pts;
    }
  }

  // Compute initial concentration & shift totals once
  let concSum = 0;
  let shiftSum = 0;
  for (let c = 0; c < C; c++) {
    const elig = cEligIdx[c];
    const ideal = cIdeal[c];
    const smallFlag = cSmallFlag[c];
    const rowBase = c * M;
    for (let i = 0; i < elig.length; i++) {
      const m = elig[i];
      const cellIdx = rowBase + m;
      const qty = mat[cellIdx];
      concSum += cellConcPenalty(ideal, smallFlag, qty);
      if (useShifts && qty > 0) {
        shiftSum += qty * cShiftUnitPen[cellIdx];
      }
    }
  }

  let currentCost = evalFast(mCap, mPts, concSum, shiftSum);

  // Stage A local search: fast 2A (1-transfer) + bounded 2B (cross 1-for-1)
  const aHolders = new Int32Array(M);
  const bHolders = new Int32Array(M);
  const stageAMaxPasses = C > 18 ? 4 : 6;
  const max2BEvalsPerPass = 3500;

  for (let pass = 0; pass < stageAMaxPasses; pass++) {
    let improved = false;

    // 2A: Same-offer 1-CAP transfer
    for (let c = 0; c < C; c++) {
      const uElig = cUnlockedEligIdx[c];
      const uLen = uElig.length;
      if (uLen < 2) continue;
      const pts = cPts[c];
      const ideal = cIdeal[c];
      const smallFlag = cSmallFlag[c];
      const rowBase = c * M;

      for (let i = 0; i < uLen; i++) {
        const a = uElig[i];
        const idxA = rowBase + a;
        if (mat[idxA] <= 0) continue;

        for (let j = 0; j < uLen; j++) {
          if (i === j) continue;
          const qA = mat[idxA];
          if (qA <= 0) break;
          const b = uElig[j];
          const idxB = rowBase + b;
          const qB = mat[idxB];

          const dConc =
            cellConcPenalty(ideal, smallFlag, qA - 1) -
            cellConcPenalty(ideal, smallFlag, qA) +
            cellConcPenalty(ideal, smallFlag, qB + 1) -
            cellConcPenalty(ideal, smallFlag, qB);
          const dShift = useShifts ? cShiftUnitPen[idxB] - cShiftUnitPen[idxA] : 0;

          mCap[a] -= 1;
          mCap[b] += 1;
          mPts[a] -= pts;
          mPts[b] += pts;

          const newCost = evalFast(mCap, mPts, concSum + dConc, shiftSum + dShift);
          if (newCost < currentCost - 1e-6) {
            mat[idxA] = qA - 1;
            mat[idxB] = qB + 1;
            concSum += dConc;
            shiftSum += dShift;
            currentCost = newCost;
            improved = true;
          } else {
            mCap[a] += 1;
            mCap[b] -= 1;
            mPts[a] += pts;
            mPts[b] -= pts;
          }
        }
      }
    }

    // 2B: Cross-offer 1-for-1 swap (pre-filtered to non-zero unlocked cells)
    let evalCount2B = 0;
    outer2B: for (let c1 = 0; c1 < C; c1++) {
      const uElig1 = cUnlockedEligIdx[c1];
      if (uElig1.length < 2) continue;
      const pts1 = cPts[c1];
      const ideal1 = cIdeal[c1];
      const small1 = cSmallFlag[c1];
      const cat1 = cCat[c1];
      const base1 = c1 * M;

      for (let c2 = c1 + 1; c2 < C; c2++) {
        const pts2 = cPts[c2];
        if (pts1 === pts2 && cat1 === cCat[c2]) continue;
        const uElig2 = cUnlockedEligIdx[c2];
        if (uElig2.length < 2) continue;

        const ideal2 = cIdeal[c2];
        const small2 = cSmallFlag[c2];
        const base2 = c2 * M;

        let aCount = 0;
        for (let i = 0; i < uElig1.length; i++) {
          const a = uElig1[i];
          if (mat[base1 + a] > 0 && cEligMask[base2 + a] && !cLockedMask[base2 + a]) {
            aHolders[aCount++] = a;
          }
        }
        if (aCount === 0) continue;

        let bCount = 0;
        for (let j = 0; j < uElig2.length; j++) {
          const b = uElig2[j];
          if (mat[base2 + b] > 0 && cEligMask[base1 + b] && !cLockedMask[base1 + b]) {
            bHolders[bCount++] = b;
          }
        }
        if (bCount === 0) continue;

        const ptsDelta = pts2 - pts1;
        for (let ai = 0; ai < aCount; ai++) {
          const a = aHolders[ai];
          const idx1A = base1 + a;
          if (mat[idx1A] <= 0) continue;
          const idx2A = base2 + a;

          for (let bi = 0; bi < bCount; bi++) {
            const b = bHolders[bi];
            if (a === b) continue;
            const q1A = mat[idx1A];
            if (q1A <= 0) break;
            const idx2B = base2 + b;
            const q2B = mat[idx2B];
            if (q2B <= 0) continue;
            const idx1B = base1 + b;
            const q1B = mat[idx1B];
            const q2A = mat[idx2A];

            const dConc =
              cellConcPenalty(ideal1, small1, q1A - 1) -
              cellConcPenalty(ideal1, small1, q1A) +
              cellConcPenalty(ideal1, small1, q1B + 1) -
              cellConcPenalty(ideal1, small1, q1B) +
              cellConcPenalty(ideal2, small2, q2B - 1) -
              cellConcPenalty(ideal2, small2, q2B) +
              cellConcPenalty(ideal2, small2, q2A + 1) -
              cellConcPenalty(ideal2, small2, q2A);

            const dShift = useShifts
              ? cShiftUnitPen[idx1B] -
                cShiftUnitPen[idx1A] +
                cShiftUnitPen[idx2A] -
                cShiftUnitPen[idx2B]
              : 0;

            if (ptsDelta === 0 && dConc + dShift >= -1e-9) continue;

            mPts[a] += ptsDelta;
            mPts[b] -= ptsDelta;

            evalCount2B++;
            const newCost = evalFast(mCap, mPts, concSum + dConc, shiftSum + dShift);
            if (newCost < currentCost - 1e-6) {
              mat[idx1A] = q1A - 1;
              mat[idx1B] = q1B + 1;
              mat[idx2B] = q2B - 1;
              mat[idx2A] = q2A + 1;
              concSum += dConc;
              shiftSum += dShift;
              currentCost = newCost;
              improved = true;
            } else {
              mPts[a] -= ptsDelta;
              mPts[b] += ptsDelta;
            }
            if (evalCount2B >= max2BEvalsPerPass) break outer2B;
          }
        }
      }
    }

    if (!improved) break;
  }

  return { mat, mCap, mPts, concSum, shiftSum, cost: currentCost };
}

function polishTopCandidateDeep(candidate, model) {
  const {
    M,
    C,
    useShifts,
    mRolloverDelta,
    bridgeEligibleIdx,
    cPts,
    cIdeal,
    cSmallFlag,
    cCat,
    cEligMask,
    cLockedMask,
    cUnlockedEligIdx,
    cShiftUnitPen,
    evalFast,
  } = model;

  const { mat, mCap, mPts } = candidate;
  let { concSum, shiftSum, cost: currentCost } = candidate;

  const aHolders = new Int32Array(M);
  const bHolders = new Int32Array(M);
  const maxDeepPasses = 6;

  for (let pass = 0; pass < maxDeepPasses; pass++) {
    let improved = false;

    // 2A: Same-offer 1-CAP transfer
    for (let c = 0; c < C; c++) {
      const uElig = cUnlockedEligIdx[c];
      const uLen = uElig.length;
      if (uLen < 2) continue;
      const pts = cPts[c];
      const ideal = cIdeal[c];
      const smallFlag = cSmallFlag[c];
      const rowBase = c * M;

      for (let i = 0; i < uLen; i++) {
        const a = uElig[i];
        const idxA = rowBase + a;
        if (mat[idxA] <= 0) continue;

        for (let j = 0; j < uLen; j++) {
          if (i === j) continue;
          const qA = mat[idxA];
          if (qA <= 0) break;
          const b = uElig[j];
          const idxB = rowBase + b;
          const qB = mat[idxB];

          const dConc =
            cellConcPenalty(ideal, smallFlag, qA - 1) -
            cellConcPenalty(ideal, smallFlag, qA) +
            cellConcPenalty(ideal, smallFlag, qB + 1) -
            cellConcPenalty(ideal, smallFlag, qB);
          const dShift = useShifts ? cShiftUnitPen[idxB] - cShiftUnitPen[idxA] : 0;

          mCap[a] -= 1;
          mCap[b] += 1;
          mPts[a] -= pts;
          mPts[b] += pts;

          const newCost = evalFast(mCap, mPts, concSum + dConc, shiftSum + dShift);
          if (newCost < currentCost - 1e-6) {
            mat[idxA] = qA - 1;
            mat[idxB] = qB + 1;
            concSum += dConc;
            shiftSum += dShift;
            currentCost = newCost;
            improved = true;
          } else {
            mCap[a] += 1;
            mCap[b] -= 1;
            mPts[a] += pts;
            mPts[b] -= pts;
          }
        }
      }
    }

    // 2B: Cross-offer 1-for-1 swap
    let evalCount2B = 0;
    const max2BEvalsDeep = 8000;
    outerDeep2B: for (let c1 = 0; c1 < C; c1++) {
      const uElig1 = cUnlockedEligIdx[c1];
      if (uElig1.length < 2) continue;
      const pts1 = cPts[c1];
      const ideal1 = cIdeal[c1];
      const small1 = cSmallFlag[c1];
      const cat1 = cCat[c1];
      const base1 = c1 * M;

      for (let c2 = c1 + 1; c2 < C; c2++) {
        const pts2 = cPts[c2];
        if (pts1 === pts2 && cat1 === cCat[c2]) continue;
        const uElig2 = cUnlockedEligIdx[c2];
        if (uElig2.length < 2) continue;

        const ideal2 = cIdeal[c2];
        const small2 = cSmallFlag[c2];
        const base2 = c2 * M;

        let aCount = 0;
        for (let i = 0; i < uElig1.length; i++) {
          const a = uElig1[i];
          if (mat[base1 + a] > 0 && cEligMask[base2 + a] && !cLockedMask[base2 + a]) {
            aHolders[aCount++] = a;
          }
        }
        if (aCount === 0) continue;

        let bCount = 0;
        for (let j = 0; j < uElig2.length; j++) {
          const b = uElig2[j];
          if (mat[base2 + b] > 0 && cEligMask[base1 + b] && !cLockedMask[base1 + b]) {
            bHolders[bCount++] = b;
          }
        }
        if (bCount === 0) continue;

        const ptsDelta = pts2 - pts1;
        for (let ai = 0; ai < aCount; ai++) {
          const a = aHolders[ai];
          const idx1A = base1 + a;
          if (mat[idx1A] <= 0) continue;
          const idx2A = base2 + a;

          for (let bi = 0; bi < bCount; bi++) {
            const b = bHolders[bi];
            if (a === b) continue;
            const q1A = mat[idx1A];
            if (q1A <= 0) break;
            const idx2B = base2 + b;
            const q2B = mat[idx2B];
            if (q2B <= 0) continue;
            const idx1B = base1 + b;
            const q1B = mat[idx1B];
            const q2A = mat[idx2A];

            const dConc =
              cellConcPenalty(ideal1, small1, q1A - 1) -
              cellConcPenalty(ideal1, small1, q1A) +
              cellConcPenalty(ideal1, small1, q1B + 1) -
              cellConcPenalty(ideal1, small1, q1B) +
              cellConcPenalty(ideal2, small2, q2B - 1) -
              cellConcPenalty(ideal2, small2, q2B) +
              cellConcPenalty(ideal2, small2, q2A + 1) -
              cellConcPenalty(ideal2, small2, q2A);

            const dShift = useShifts
              ? cShiftUnitPen[idx1B] -
                cShiftUnitPen[idx1A] +
                cShiftUnitPen[idx2A] -
                cShiftUnitPen[idx2B]
              : 0;

            if (ptsDelta === 0 && dConc + dShift >= -1e-9) continue;

            mPts[a] += ptsDelta;
            mPts[b] -= ptsDelta;

            evalCount2B++;
            const newCost = evalFast(mCap, mPts, concSum + dConc, shiftSum + dShift);
            if (newCost < currentCost - 1e-6) {
              mat[idx1A] = q1A - 1;
              mat[idx1B] = q1B + 1;
              mat[idx2B] = q2B - 1;
              mat[idx2A] = q2A + 1;
              concSum += dConc;
              shiftSum += dShift;
              currentCost = newCost;
              improved = true;
            } else {
              mPts[a] -= ptsDelta;
              mPts[b] += ptsDelta;
            }
            if (evalCount2B >= max2BEvalsDeep) break outerDeep2B;
          }
        }
      }
    }

    // 2C: 2-for-1 cross swap (e.g., 1 high-pt CAP <-> 2 low-pt CAP)
    if (!improved && C >= 2) {
      let evalBudget2C = 1200;
      outer21: for (let cH = 0; cH < C; cH++) {
        const uH = cUnlockedEligIdx[cH];
        if (uH.length < 2) continue;
        const ptsH = cPts[cH];
        const idealH = cIdeal[cH];
        const smallH = cSmallFlag[cH];
        const baseH = cH * M;

        let aCount = 0;
        for (let i = 0; i < uH.length; i++) {
          const a = uH[i];
          if (mat[baseH + a] >= 1) aHolders[aCount++] = a;
        }
        if (aCount === 0) continue;

        for (let cL = 0; cL < C; cL++) {
          if (cH === cL || ptsH <= cPts[cL]) continue;
          const uL = cUnlockedEligIdx[cL];
          if (uL.length < 2) continue;
          const ptsL = cPts[cL];
          const idealL = cIdeal[cL];
          const smallL = cSmallFlag[cL];
          const baseL = cL * M;

          let bCount = 0;
          for (let j = 0; j < uL.length; j++) {
            const b = uL[j];
            if (mat[baseL + b] >= 2 && cEligMask[baseH + b] && !cLockedMask[baseH + b]) {
              bHolders[bCount++] = b;
            }
          }
          if (bCount === 0) continue;

          const ptsDeltaA = 2 * ptsL - ptsH;
          const ptsDeltaB = ptsH - 2 * ptsL;

          for (let ai = 0; ai < aCount; ai++) {
            const a = aHolders[ai];
            if (!cEligMask[baseL + a] || cLockedMask[baseL + a]) continue;
            const idxHA = baseH + a;
            const qHA = mat[idxHA];
            const idxLA = baseL + a;
            const qLA = mat[idxLA];

            for (let bi = 0; bi < bCount; bi++) {
              const b = bHolders[bi];
              if (a === b) continue;
              const idxHB = baseH + b;
              const idxLB = baseL + b;
              const qHB = mat[idxHB];
              const qLB = mat[idxLB];

              const dConc =
                cellConcPenalty(idealH, smallH, qHA - 1) -
                cellConcPenalty(idealH, smallH, qHA) +
                cellConcPenalty(idealH, smallH, qHB + 1) -
                cellConcPenalty(idealH, smallH, qHB) +
                cellConcPenalty(idealL, smallL, qLB - 2) -
                cellConcPenalty(idealL, smallL, qLB) +
                cellConcPenalty(idealL, smallL, qLA + 2) -
                cellConcPenalty(idealL, smallL, qLA);

              const dShift = useShifts
                ? cShiftUnitPen[idxHB] -
                  cShiftUnitPen[idxHA] +
                  2 * (cShiftUnitPen[idxLA] - cShiftUnitPen[idxLB])
                : 0;

              mCap[a] += 1;
              mCap[b] -= 1;
              mPts[a] += ptsDeltaA;
              mPts[b] += ptsDeltaB;

              evalBudget2C--;
              const newCost = evalFast(mCap, mPts, concSum + dConc, shiftSum + dShift);
              if (newCost < currentCost - 1e-6) {
                mat[idxHA] = qHA - 1;
                mat[idxHB] = qHB + 1;
                mat[idxLB] = qLB - 2;
                mat[idxLA] = qLA + 2;
                concSum += dConc;
                shiftSum += dShift;
                currentCost = newCost;
                improved = true;
                break outer21;
              }

              mCap[a] -= 1;
              mCap[b] += 1;
              mPts[a] -= ptsDeltaA;
              mPts[b] -= ptsDeltaB;
              if (evalBudget2C <= 0) break outer21;
            }
          }
        }
      }
    }

    // 2D: 2-pair intermediate bridge swap (high -> mid -> low) to close residual >10pt gaps
    if (!improved && C >= 2 && bridgeEligibleIdx.length >= 3) {
      const sortedBridge = [...bridgeEligibleIdx].sort((a, b) => mPts[b] - mPts[a]);
      const highList = sortedBridge.slice(0, Math.min(2, sortedBridge.length));
      const lowList = sortedBridge.slice(Math.max(0, sortedBridge.length - 2));
      let evalBudget = 100;

      outerBridge: for (const highM of highList) {
        for (const lowM of lowList) {
          if (highM === lowM) continue;
          const effHigh = mPts[highM];
          const effLow = mPts[lowM];
          if (effHigh - effLow <= 5) continue;

          for (const mid of bridgeEligibleIdx) {
            if (mid === highM || mid === lowM) continue;

            for (let c1 = 0; c1 < C; c1++) {
              const b1 = c1 * M;
              if (cLockedMask[b1 + highM] || cLockedMask[b1 + mid]) continue;
              if (mat[b1 + highM] <= 0 || !cEligMask[b1 + mid]) continue;

              for (let c2 = 0; c2 < C; c2++) {
                if (c1 === c2 || cPts[c2] >= cPts[c1]) continue;
                const b2 = c2 * M;
                if (cLockedMask[b2 + mid] || cLockedMask[b2 + highM]) continue;
                if (mat[b2 + mid] <= 0 || !cEligMask[b2 + highM]) continue;

                // Apply first pair (c1: highM -> mid, c2: mid -> highM)
                const q1H = mat[b1 + highM];
                const q1M = mat[b1 + mid];
                const q2M = mat[b2 + mid];
                const q2H = mat[b2 + highM];
                mat[b1 + highM] = q1H - 1;
                mat[b1 + mid] = q1M + 1;
                mat[b2 + mid] = q2M - 1;
                mat[b2 + highM] = q2H + 1;

                const dP12 = cPts[c1] - cPts[c2];
                mPts[highM] -= dP12;
                mPts[mid] += dP12;

                const dConc12 =
                  cellConcPenalty(cIdeal[c1], cSmallFlag[c1], q1H - 1) -
                  cellConcPenalty(cIdeal[c1], cSmallFlag[c1], q1H) +
                  cellConcPenalty(cIdeal[c1], cSmallFlag[c1], q1M + 1) -
                  cellConcPenalty(cIdeal[c1], cSmallFlag[c1], q1M) +
                  cellConcPenalty(cIdeal[c2], cSmallFlag[c2], q2M - 1) -
                  cellConcPenalty(cIdeal[c2], cSmallFlag[c2], q2M) +
                  cellConcPenalty(cIdeal[c2], cSmallFlag[c2], q2H + 1) -
                  cellConcPenalty(cIdeal[c2], cSmallFlag[c2], q2H);

                const dShift12 = useShifts
                  ? cShiftUnitPen[b1 + mid] -
                    cShiftUnitPen[b1 + highM] +
                    cShiftUnitPen[b2 + highM] -
                    cShiftUnitPen[b2 + mid]
                  : 0;

                for (let c3 = 0; c3 < C; c3++) {
                  const b3 = c3 * M;
                  if (cLockedMask[b3 + mid] || cLockedMask[b3 + lowM]) continue;
                  if (mat[b3 + mid] <= 0 || !cEligMask[b3 + lowM]) continue;

                  for (let c4 = 0; c4 < C; c4++) {
                    if (c3 === c4 || cPts[c4] >= cPts[c3]) continue;
                    const b4 = c4 * M;
                    if (cLockedMask[b4 + lowM] || cLockedMask[b4 + mid]) continue;
                    if (mat[b4 + lowM] <= 0 || !cEligMask[b4 + mid]) continue;

                    const q3M = mat[b3 + mid];
                    const q3L = mat[b3 + lowM];
                    const q4L = mat[b4 + lowM];
                    const q4M = mat[b4 + mid];

                    const dP34 = cPts[c3] - cPts[c4];
                    mPts[mid] -= dP34;
                    mPts[lowM] += dP34;

                    const dConc34 =
                      cellConcPenalty(cIdeal[c3], cSmallFlag[c3], q3M - 1) -
                      cellConcPenalty(cIdeal[c3], cSmallFlag[c3], q3M) +
                      cellConcPenalty(cIdeal[c3], cSmallFlag[c3], q3L + 1) -
                      cellConcPenalty(cIdeal[c3], cSmallFlag[c3], q3L) +
                      cellConcPenalty(cIdeal[c4], cSmallFlag[c4], q4L - 1) -
                      cellConcPenalty(cIdeal[c4], cSmallFlag[c4], q4L) +
                      cellConcPenalty(cIdeal[c4], cSmallFlag[c4], q4M + 1) -
                      cellConcPenalty(cIdeal[c4], cSmallFlag[c4], q4M);

                    const dShift34 = useShifts
                      ? cShiftUnitPen[b3 + lowM] -
                        cShiftUnitPen[b3 + mid] +
                        cShiftUnitPen[b4 + mid] -
                        cShiftUnitPen[b4 + lowM]
                      : 0;

                    evalBudget--;
                    const totalConc = concSum + dConc12 + dConc34;
                    const totalShift = shiftSum + dShift12 + dShift34;
                    const newCost = evalFast(mCap, mPts, totalConc, totalShift);
                    if (newCost < currentCost - 1e-6) {
                      mat[b3 + mid] = q3M - 1;
                      mat[b3 + lowM] = q3L + 1;
                      mat[b4 + lowM] = q4L - 1;
                      mat[b4 + mid] = q4M + 1;
                      concSum = totalConc;
                      shiftSum = totalShift;
                      currentCost = newCost;
                      improved = true;
                      break outerBridge;
                    }

                    mPts[mid] += dP34;
                    mPts[lowM] -= dP34;
                    if (evalBudget <= 0) break;
                  }
                  if (evalBudget <= 0) break;
                }

                // Revert first pair
                mat[b1 + highM] = q1H;
                mat[b1 + mid] = q1M;
                mat[b2 + mid] = q2M;
                mat[b2 + highM] = q2H;
                mPts[highM] += dP12;
                mPts[mid] -= dP12;
                if (evalBudget <= 0) break outerBridge;
              }
            }
          }
        }
      }
    }

    if (!improved) break;
  }

  return { mat, cost: currentCost };
}

/**
 * Main entry point: Auto-distribute CAP across members and offers for `distributionDate`.
 * Supports optional `options.lockedCells`, `options.baseMatrix`, and `options.rolloverOffsets`.
 */
export function autoDistributeCaps(
  members,
  campaigns,
  config = {},
  baseSeed = Date.now(),
  distributionDate = null,
  options = {}
) {
  const targetDate = distributionDate || getTodayDateString();
  const lockedCells = options?.lockedCells || {};
  const baseMatrix = options?.baseMatrix || {};
  const rolloverOffsets = options?.rolloverOffsets || {};
  const memberDirectivesById = options?.memberDirectivesById || {};

  const safeConfig = {
    leaderPriority: config.leaderPriority || 'normal',
    newMemberMode: config.newMemberMode || 'normal',
    capBalanceLevel: config.capBalanceLevel || 'high',
    pointBalanceLevel: config.pointBalanceLevel || 'high',
    useShiftMatching: config.useShiftMatching !== false,
    useRolloverFairness: Boolean(config.useRolloverFairness),
    optimizationTrials: Math.max(12, Math.min(30, Number(config.optimizationTrials) || 18)),
  };

  if (!Array.isArray(members) || members.length === 0) {
    return { ok: false, error: 'Chưa có thành viên nào trong danh sách.' };
  }

  const activeMembers = members.filter((m) => m.active !== false);
  if (activeMembers.length === 0) {
    return { ok: false, error: 'Không có thành viên nào đang bật trạng thái hoạt động.' };
  }

  const participatingMembers = activeMembers.filter((m) =>
    isMemberAvailableForCapCycle(m, targetDate)
  );
  if (participatingMembers.length === 0) {
    return {
      ok: false,
      error: 'Không có thành viên nào làm Ca 2, Ca 3 hôm nay hoặc Ca 1 sáng mai để chia cap.',
    };
  }

  if (!Array.isArray(campaigns) || campaigns.length === 0) {
    return { ok: false, error: 'Chưa có offer nào để phân chia cap.' };
  }

  const eligibleByCampaignId = {};
  let totalCapAll = 0;
  let totalPointsAll = 0;
  let allDayCapTotal = 0;
  let allDayPointsTotal = 0;

  for (const camp of campaigns) {
    const cap = Number(camp.totalCap);
    const pts = Number(camp.pointsPerCap);
    if (!Number.isFinite(cap) || cap < 0) {
      return { ok: false, error: `Số cap của offer "${camp.code || camp.name}" không hợp lệ.` };
    }
    if (!Number.isFinite(pts) || pts < 0) {
      return { ok: false, error: `Điểm/cap của offer "${camp.code || camp.name}" không hợp lệ.` };
    }

    const eligible = getEligibleMembersForCampaign(camp, participatingMembers, targetDate, {
      useShiftMatching: safeConfig.useShiftMatching,
    });
    let lockedSum = 0;
    for (const mem of members) {
      if (isCellLocked(lockedCells, camp.id, mem.id)) {
        lockedSum += Math.max(0, Math.floor(Number(baseMatrix?.[camp.id]?.[mem.id]) || 0));
      }
    }

    const roundedCap = Math.round(cap);
    if (lockedSum > roundedCap) {
      return {
        ok: false,
        error: `Offer "${camp.code} - ${camp.name}" có tổng cap đã ghim (${lockedSum}) vượt quá Tổng cap (${roundedCap}).`,
      };
    }

    const unlockedEligible = eligible.filter((m) => !isCellLocked(lockedCells, camp.id, m.id));
    if (roundedCap - lockedSum > 0 && unlockedEligible.length === 0) {
      return {
        ok: false,
        error: `Offer "${camp.code} - ${camp.name}" vẫn còn ${roundedCap - lockedSum} cap chưa chia nhưng các ô hợp lệ đều đang bị ghim/khóa.`,
      };
    }

    eligibleByCampaignId[camp.id] = eligible;
    totalCapAll += roundedCap;
    totalPointsAll += roundedCap * pts;
    if (!isOfferShiftRestricted(camp)) {
      allDayCapTotal += roundedCap;
      allDayPointsTotal += roundedCap * pts;
    }
  }

  const missingShiftWarnings = detectMissingShiftSchedules(members, targetDate);

  const tierInfoById = {};
  const tierSet = new Set();
  const singleStrengths = [];
  for (const mem of participatingMembers) {
    const info = getMemberShiftTierInfo(mem, targetDate, campaigns);
    tierInfoById[mem.id] = info;
    tierSet.add(info.tier);
    if (info.tier === 'single_cycle') {
      singleStrengths.push(info.singleStrength);
    }
  }
  const hasSingleShiftSpread =
    singleStrengths.length > 1 &&
    Math.max(...singleStrengths) - Math.min(...singleStrengths) > 0.08;
  const hasTierSplit =
    safeConfig.useShiftMatching && (tierSet.size > 1 || hasSingleShiftSpread);

  const hasAiMemberOverrides = Object.keys(memberDirectivesById).length > 0;
  const skipLeaderPriority =
    !hasAiMemberOverrides &&
    canDividePointsEqually(campaigns, participatingMembers, activeMembers, {
      distributionDate: targetDate,
      useShiftMatching: safeConfig.useShiftMatching,
      newMemberMode: safeConfig.newMemberMode,
    });

  const effectiveConfig = {
    ...safeConfig,
    skipLeaderPriority,
    hasTierSplit,
    tierInfoById,
    allDayCapTotal,
    allDayPointsTotal,
    lockedCells,
    baseMatrix,
    rolloverOffsets,
    memberDirectivesById,
  };

  const capWeights = {};
  const pointWeights = {};
  let capWeightSum = 0;
  let pointWeightSum = 0;
  const effectiveShiftsByMemberId = {};

  for (const mem of participatingMembers) {
    const cw = getMemberTargetWeight(mem, effectiveConfig);
    const pw = getMemberPointWeight(mem, effectiveConfig);
    capWeights[mem.id] = cw;
    pointWeights[mem.id] = pw;
    capWeightSum += cw;
    pointWeightSum += pw;
    effectiveShiftsByMemberId[mem.id] = getMemberEffectiveShiftsForDay(mem, targetDate);
  }

  const avgCap = totalCapAll / participatingMembers.length;
  const avgPoints = totalPointsAll / participatingMembers.length;
  const avgPtsPerCapGlobal = totalCapAll > 0 ? totalPointsAll / totalCapAll : 25;
  const targetsByMemberId = {};

  for (const mem of participatingMembers) {
    const capShare = capWeights[mem.id] / capWeightSum;
    const ptsShare = pointWeights[mem.id] / pointWeightSum;
    targetsByMemberId[mem.id] = {
      weight: capWeights[mem.id],
      targetCap: totalCapAll * capShare,
      targetPoints: totalPointsAll * ptsShare,
      avgCap,
      avgPoints,
    };
  }

  // Clamp any shift-restricted eligibility group whose combined raw target exceeds 94% of its workable offers
  if (safeConfig.useShiftMatching) {
    const eligibleIdSetByCampaign = {};
    for (const camp of campaigns) {
      eligibleIdSetByCampaign[camp.id] = new Set(
        (eligibleByCampaignId[camp.id] || []).map((e) => e.id)
      );
    }

    const profileGroups = new Map();
    for (const mem of participatingMembers) {
      let workableCap = 0;
      let workablePts = 0;
      let hasExcludedOffer = false;
      const sigParts = [];
      for (const camp of campaigns) {
        const cCap = Math.max(0, Math.round(Number(camp.totalCap) || 0));
        if (cCap <= 0) continue;
        const canWork = eligibleIdSetByCampaign[camp.id]?.has(mem.id);
        sigParts.push(canWork ? '1' : '0');
        if (canWork) {
          workableCap += cCap;
          workablePts += cCap * (Number(camp.pointsPerCap) || 0);
        } else {
          hasExcludedOffer = true;
        }
      }
      if (!hasExcludedOffer) continue;
      const sig = sigParts.join('');
      if (!profileGroups.has(sig)) {
        profileGroups.set(sig, { members: [], workableCap, workablePts });
      }
      profileGroups.get(sig).members.push(mem);
    }

    for (const { members: groupMembers, workableCap, workablePts } of profileGroups.values()) {
      if (groupMembers.length === 0) continue;
      const groupIdSet = new Set(groupMembers.map((m) => m.id));
      const otherMembers = participatingMembers.filter((m) => !groupIdSet.has(m.id));
      if (otherMembers.length === 0) continue;

      const maxGroupCap = workableCap * 0.94;
      const maxGroupPts = workablePts * 0.94;
      const rawGroupCap = groupMembers.reduce((s, m) => s + targetsByMemberId[m.id].targetCap, 0);
      const rawGroupPts = groupMembers.reduce((s, m) => s + targetsByMemberId[m.id].targetPoints, 0);

      if (rawGroupCap > maxGroupCap || rawGroupPts > maxGroupPts) {
        const capScale = rawGroupCap > 0 ? Math.min(1, maxGroupCap / rawGroupCap) : 1;
        const ptsScale = rawGroupPts > 0 ? Math.min(1, maxGroupPts / rawGroupPts) : 1;
        const freedCap = Math.max(0, rawGroupCap * (1 - capScale));
        const freedPts = Math.max(0, rawGroupPts * (1 - ptsScale));

        for (const m of groupMembers) {
          targetsByMemberId[m.id].targetCap *= capScale;
          targetsByMemberId[m.id].targetPoints *= ptsScale;
        }
        const otherCapSum = otherMembers.reduce((s, m) => s + targetsByMemberId[m.id].targetCap, 0) || 1;
        const otherPtsSum = otherMembers.reduce((s, m) => s + targetsByMemberId[m.id].targetPoints, 0) || 1;
        for (const m of otherMembers) {
          targetsByMemberId[m.id].targetCap += freedCap * (targetsByMemberId[m.id].targetCap / otherCapSum);
          targetsByMemberId[m.id].targetPoints += freedPts * (targetsByMemberId[m.id].targetPoints / otherPtsSum);
        }
      }
    }
  }

  // Apply explicit exact_cap / delta_cap overrides cleanly while re-balancing the remaining pool
  const explicitCapFixedIds = new Set();
  let fixedCapSum = 0;
  let fixedPtsSum = 0;
  for (const mem of participatingMembers) {
    const aiDir = memberDirectivesById[mem.id];
    if (!aiDir || (aiDir.kind !== 'exact_cap' && aiDir.kind !== 'delta_cap')) continue;
    const baseTargetCap = targetsByMemberId[mem.id].targetCap;
    const rawTarget =
      aiDir.kind === 'exact_cap'
        ? Math.max(0, Math.round(Number(aiDir.value) || 0))
        : Math.max(0, Math.round(baseTargetCap + (Number(aiDir.value) || 0)));
    const boundedTarget = Math.min(totalCapAll, rawTarget);
    const estPts = boundedTarget * avgPtsPerCapGlobal;
    targetsByMemberId[mem.id] = {
      ...targetsByMemberId[mem.id],
      targetCap: boundedTarget,
      targetPoints: estPts,
    };
    explicitCapFixedIds.add(mem.id);
    fixedCapSum += boundedTarget;
    fixedPtsSum += estPts;
  }

  if (explicitCapFixedIds.size > 0 && explicitCapFixedIds.size < participatingMembers.length) {
    const restMembers = participatingMembers.filter((m) => !explicitCapFixedIds.has(m.id));
    const remCap = Math.max(0, totalCapAll - fixedCapSum);
    const remPts = Math.max(0, totalPointsAll - fixedPtsSum);
    const restBaseCapSum = restMembers.reduce((s, m) => s + (targetsByMemberId[m.id]?.targetCap || 0), 0) || 1;
    const restBasePtsSum = restMembers.reduce((s, m) => s + (targetsByMemberId[m.id]?.targetPoints || 0), 0) || 1;
    for (const m of restMembers) {
      const prevT = targetsByMemberId[m.id];
      targetsByMemberId[m.id] = {
        ...prevT,
        targetCap: remCap * (prevT.targetCap / restBaseCapSum),
        targetPoints: remPts * (prevT.targetPoints / restBasePtsSum),
      };
    }
  }

  const fastModel = prepareFastModel(
    campaigns,
    participatingMembers,
    members,
    eligibleByCampaignId,
    targetsByMemberId,
    effectiveShiftsByMemberId,
    effectiveConfig
  );

  // Stage A: Run multi-start randomized greedy + 2A/2B polish across all trials
  const stageACandidates = [];
  const seenStageASigs = new Set();

  for (let t = 0; t < safeConfig.optimizationTrials; t++) {
    const trialSeed = (Number(baseSeed) + t * 7919) >>> 0;
    const trial = runFastGreedyAndBasicPolish(fastModel, trialSeed);
    let sig = '';
    for (let m = 0; m < fastModel.M; m++) {
      sig += `${trial.mCap[m]}:${trial.mPts[m]}|`;
    }
    if (!seenStageASigs.has(sig)) {
      seenStageASigs.add(sig);
      stageACandidates.push(trial);
    }
  }

  stageACandidates.sort((a, b) => a.cost - b.cost);

  // Stage B: Deep polish (2A + full 2B + 2C + 2D) on the top unique candidates
  const polishCount = Math.min(4, stageACandidates.length);
  const candidates = [];
  const seenFinalSigs = new Set();

  for (let i = 0; i < polishCount; i++) {
    const polished = polishTopCandidateDeep(stageACandidates[i], fastModel);
    const matrixObj = buildMatrixObjectFromFlat(polished.mat, fastModel);
    const stats = computeDistributionStats(matrixObj, campaigns, members, targetDate);
    const sig = stats.memberStats.map((m) => `${m.totalCap}:${m.totalPoints}:${m.morningCap}`).join('|');

    if (!seenFinalSigs.has(sig)) {
      seenFinalSigs.add(sig);
      candidates.push({
        matrix: matrixObj,
        cost: polished.cost,
        stats,
      });
    }
  }

  candidates.sort((a, b) => a.cost - b.cost);
  const best = candidates[0];

  return {
    ok: true,
    matrix: best.matrix,
    stats: best.stats,
    cost: best.cost,
    autoEqualizedLeader: skipLeaderPriority,
    missingShiftWarnings,
    alternatives: candidates.slice(0, 3),
  };
}

/**
 * Transfer all CAP of `fromMemberId` to `toMemberId` ('transfer'),
 * or swap all CAP between `fromMemberId` and `toMemberId` ('swap') across `campaigns`.
 */
export function transferOrSwapMemberCaps(
  matrix,
  campaigns,
  fromMemberId,
  toMemberId,
  mode = 'transfer',
  lockedCells = null
) {
  const safeMode = mode === 'swap' ? 'swap' : 'transfer';
  if (!fromMemberId || !toMemberId || fromMemberId === toMemberId) {
    return { ok: false, error: 'Vui lòng chọn 2 thành viên khác nhau.' };
  }
  const offerList = Array.isArray(campaigns) ? campaigns : [];
  if (offerList.length === 0) {
    return { ok: false, error: 'Chưa có offer nào trong bảng chia cap.' };
  }

  const nextMatrix = {};
  if (matrix && typeof matrix === 'object') {
    for (const key of Object.keys(matrix)) {
      nextMatrix[key] = matrix[key] && typeof matrix[key] === 'object' ? { ...matrix[key] } : {};
    }
  }

  const hasLocks = Boolean(lockedCells && typeof lockedCells === 'object');
  const nextLockedCells = hasLocks ? {} : null;
  if (hasLocks) {
    for (const key of Object.keys(lockedCells)) {
      if (lockedCells[key] && typeof lockedCells[key] === 'object') {
        nextLockedCells[key] = { ...lockedCells[key] };
      }
    }
  }

  let fromBeforeCap = 0;
  let fromBeforePoints = 0;
  let toBeforeCap = 0;
  let toBeforePoints = 0;
  let affectedOffersCount = 0;

  for (const camp of offerList) {
    if (!camp?.id) continue;
    const pts = Number(camp.pointsPerCap) || 0;
    const row = nextMatrix[camp.id] ? { ...nextMatrix[camp.id] } : {};
    const fromVal = Math.max(0, Math.floor(Number(row[fromMemberId]) || 0));
    const toVal = Math.max(0, Math.floor(Number(row[toMemberId]) || 0));

    fromBeforeCap += fromVal;
    fromBeforePoints += fromVal * pts;
    toBeforeCap += toVal;
    toBeforePoints += toVal * pts;

    if (safeMode === 'swap') {
      if (fromVal !== toVal) affectedOffersCount++;
      row[fromMemberId] = toVal;
      row[toMemberId] = fromVal;
      if (hasLocks) {
        const lockRow = nextLockedCells[camp.id] ? { ...nextLockedCells[camp.id] } : {};
        const fromLocked = Boolean(lockRow[fromMemberId]);
        const toLocked = Boolean(lockRow[toMemberId]);
        if (toLocked) lockRow[fromMemberId] = true;
        else delete lockRow[fromMemberId];
        if (fromLocked) lockRow[toMemberId] = true;
        else delete lockRow[toMemberId];
        if (Object.keys(lockRow).length > 0) nextLockedCells[camp.id] = lockRow;
        else delete nextLockedCells[camp.id];
      }
    } else {
      if (fromVal > 0) affectedOffersCount++;
      row[toMemberId] = toVal + fromVal;
      row[fromMemberId] = 0;
      if (hasLocks) {
        const lockRow = nextLockedCells[camp.id] ? { ...nextLockedCells[camp.id] } : {};
        const fromLocked = Boolean(lockRow[fromMemberId]);
        delete lockRow[fromMemberId];
        if (fromLocked && fromVal > 0) {
          lockRow[toMemberId] = true;
        }
        if (Object.keys(lockRow).length > 0) nextLockedCells[camp.id] = lockRow;
        else delete nextLockedCells[camp.id];
      }
    }

    nextMatrix[camp.id] = row;
  }

  if (safeMode === 'transfer' && fromBeforeCap === 0) {
    return { ok: false, error: 'Thành viên nguồn hiện đang có 0 cap nên chưa thể chuyển.' };
  }
  if (safeMode === 'swap' && fromBeforeCap === 0 && toBeforeCap === 0) {
    return { ok: false, error: 'Cả hai thành viên đều đang có 0 cap.' };
  }
  if (safeMode === 'swap' && affectedOffersCount === 0) {
    return { ok: false, error: 'Hai thành viên đang có số cap giống hệt nhau trên mọi offer.' };
  }

  const fromAfterCap = safeMode === 'swap' ? toBeforeCap : 0;
  const fromAfterPoints = safeMode === 'swap' ? toBeforePoints : 0;
  const toAfterCap = safeMode === 'swap' ? fromBeforeCap : toBeforeCap + fromBeforeCap;
  const toAfterPoints = safeMode === 'swap' ? fromBeforePoints : toBeforePoints + fromBeforePoints;

  return {
    ok: true,
    mode: safeMode,
    matrix: nextMatrix,
    lockedCells: nextLockedCells,
    affectedOffersCount,
    movedCap: fromBeforeCap,
    movedPoints: fromBeforePoints,
    fromBeforeCap,
    fromBeforePoints,
    fromAfterCap,
    fromAfterPoints,
    toBeforeCap,
    toBeforePoints,
    toAfterCap,
    toAfterPoints,
  };
}

