import { isMemberAvailableForCapCycle } from './capAlgorithm.js';

/**
 * Count how many members worked on the given saved distribution record date
 * (active and available in the cap cycle on `record.date`, or received > 0 cap).
 *
 * @param {object|null|undefined} record
 * @returns {{ workingCount: number, totalMembersCount: number }}
 */
export function countWorkingMembersForRecord(record) {
  if (!record || typeof record !== 'object') {
    return { workingCount: 0, totalMembersCount: 0 };
  }

  const receivedIds = new Set();
  const matrix = record.matrix && typeof record.matrix === 'object' ? record.matrix : {};
  for (const campId of Object.keys(matrix)) {
    const row = matrix[campId];
    if (!row || typeof row !== 'object') continue;
    for (const memId of Object.keys(row)) {
      if ((Number(row[memId]) || 0) > 0) {
        receivedIds.add(memId);
      }
    }
  }

  const members = Array.isArray(record.members) ? record.members : [];
  if (members.length > 0) {
    let workingCount = 0;
    for (const mem of members) {
      if (!mem) continue;
      if (isMemberAvailableForCapCycle(mem, record.date) || receivedIds.has(mem.id)) {
        workingCount += 1;
      }
    }
    return { workingCount, totalMembersCount: members.length };
  }

  const memberStats = Array.isArray(record.stats?.memberStats) ? record.stats.memberStats : [];
  if (memberStats.length > 0) {
    const workingCount = memberStats.filter(
      (m) => m && (m.availableForCap || (Number(m.totalCap) || 0) > 0)
    ).length;
    return { workingCount, totalMembersCount: memberStats.length };
  }

  return { workingCount: receivedIds.size, totalMembersCount: receivedIds.size };
}

/**
 * Sort history records chronologically by distribution `date` (YYYY-MM-DD) descending,
 * breaking same-date ties by `savedAt` timestamp descending.
 *
 * @param {any[]} records
 * @returns {any[]}
 */
export function sortHistoryRecordsDesc(records) {
  if (!Array.isArray(records)) return [];
  return [...records].sort((a, b) => {
    const dateCmp = String(b?.date || '').localeCompare(String(a?.date || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b?.savedAt || '').localeCompare(String(a?.savedAt || ''));
  });
}

