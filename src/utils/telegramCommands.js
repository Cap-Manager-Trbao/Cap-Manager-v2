import { computeDistributionStats, getMemberShiftsOnDate } from './capAlgorithm.js';
import { addDaysToIso } from './storage.js';
import {
  escapeTelegramHtml,
  extractOfferNameCode,
  formatShortDateVi,
  getDefaultBotIcon,
  getDefaultBotLabel,
} from './telegramMessages.js';

/**
 * Remove Vietnamese diacritics and normalize whitespace for resilient matching.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeVietnameseText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize Telegram @username into lowercase handle without leading '@'.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeTelegramUsername(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .toLowerCase()
    .slice(0, 64);
}

/**
 * Compute progress metrics and unfinished members list for a saved day's CAP distribution.
 */
export function computeCompletionProgress({
  members = [],
  campaigns = [],
  matrix = {},
  completionsForDate = {},
  dateStr = '',
}) {
  const stats = computeDistributionStats(matrix, campaigns, members, dateStr);
  let totalCap = 0;
  let completedCap = 0;
  const unfinishedByMember = [];
  const completedMembers = [];

  for (const mem of members) {
    if (!mem?.id) continue;
    let memTotal = 0;
    let memDone = 0;
    const pendingOffers = [];

    for (const camp of campaigns) {
      if (!camp?.id) continue;
      const qty = Math.max(0, Math.floor(Number(matrix?.[camp.id]?.[mem.id]) || 0));
      if (qty <= 0) continue;
      memTotal += qty;
      totalCap += qty;
      if (completionsForDate?.[camp.id]?.[mem.id]) {
        memDone += qty;
        completedCap += qty;
      } else {
        pendingOffers.push({
          code: extractOfferNameCode(camp) || camp.code,
          capHour: camp.capHour || '',
          qty,
        });
      }
    }

    if (memTotal > 0) {
      if (pendingOffers.length === 0) {
        completedMembers.push({ member: mem, totalCap: memTotal });
      } else {
        unfinishedByMember.push({
          member: mem,
          totalCap: memTotal,
          doneCap: memDone,
          remainingCap: memTotal - memDone,
          pendingOffers,
        });
      }
    }
  }

  const percent = totalCap > 0 ? Math.round((completedCap / totalCap) * 100) : 0;

  return {
    totalCap,
    completedCap,
    percent,
    completedMembers,
    unfinishedByMember,
    stats,
  };
}

/**
 * Format member tag cleanly (mentions @telegramUsername if present, otherwise bold display name).
 * @param {any} member
 * @returns {string}
 */
export function formatTelegramMemberTag(member) {
  const nameHtml = `<b>${escapeTelegramHtml(member?.name || 'Thành viên')}</b>`;
  const handle = normalizeTelegramUsername(member?.telegramUsername);
  return handle ? `${nameHtml} (@${escapeTelegramHtml(handle)})` : nameHtml;
}

/**
 * Format scheduled pre-cutoff unfinished CAP nudge message.
 * @param {{ groupId?: string, groupName?: string, dateStr?: string, members?: Array<any>, campaigns?: Array<any>, matrix?: Record<string, any>, completionsForDate?: Record<string, any>, appLink?: string }} params
 */
export function formatTelegramCutoffNudgeMessage({
  groupId = '',
  groupName = 'Nhóm 1',
  dateStr = '',
  members = [],
  campaigns = [],
  matrix = {},
  completionsForDate = {},
  appLink = '',
}) {
  const progress = computeCompletionProgress({
    members,
    campaigns,
    matrix,
    completionsForDate,
    dateStr,
  });

  if (progress.totalCap === 0 || progress.unfinishedByMember.length === 0) {
    return '';
  }

  const shortDate = formatShortDateVi(dateStr);
  const botIcon = getDefaultBotIcon(groupId);
  const botLabel = getDefaultBotLabel(groupId);
  const lines = [
    `${botIcon} <b>${botLabel} nhắc nhẹ – Còn cap chưa tích xong (${escapeTelegramHtml(shortDate)})</b>`,
    `Hiện nhóm <b>${escapeTelegramHtml(groupName)}</b> đạt <b>${progress.completedCap}/${progress.totalCap} cap (${progress.percent}%)</b>. Các thành viên còn cap nhớ kiểm tra &amp; bấm tích hoàn thành trước giờ chốt nhé:`,
    '',
  ];

  for (const item of progress.unfinishedByMember) {
    const offerList = item.pendingOffers
      .map((o) => `${escapeTelegramHtml(o.code)}(${o.qty})`)
      .join(', ');
    lines.push(
      `• ${formatTelegramMemberTag(item.member)}: còn <b>${item.remainingCap} cap</b> (${offerList})`
    );
  }

  if (appLink) {
    lines.push('', `🔗 <a href="${escapeTelegramHtml(appLink)}">Mở Dashboard tích cap ngay</a>`);
  }
  return lines.join('\n');
}

/**
 * Format end-of-day summary message.
 * @param {{ groupName?: string, dateStr?: string, members?: Array<any>, campaigns?: Array<any>, matrix?: Record<string, any>, completionsForDate?: Record<string, any> }} params
 */
export function formatTelegramDailySummaryMessage({
  groupName = 'Nhóm 1',
  dateStr = '',
  members = [],
  campaigns = [],
  matrix = {},
  completionsForDate = {},
}) {
  const progress = computeCompletionProgress({
    members,
    campaigns,
    matrix,
    completionsForDate,
    dateStr,
  });
  if (progress.totalCap === 0) return '';

  const shortDate = formatShortDateVi(dateStr);
  const nextDate = addDaysToIso(dateStr, 1);
  const shortNext = formatShortDateVi(nextDate);
  const nextWorking = members
    .filter((m) => m && m.active !== false)
    .map((m) => {
      const sh = getMemberShiftsOnDate(m, nextDate);
      return `${escapeTelegramHtml(m.name)}: ${sh.length > 0 ? sh.map((s) => s.toUpperCase()).join('/') : 'Nghỉ'}`;
    });

  const lines = [
    `🌙 <b>Tổng kết cuối ngày ${escapeTelegramHtml(shortDate)} – ${escapeTelegramHtml(groupName)}</b>`,
    `• Hoàn thành: <b>${progress.completedCap}/${progress.totalCap} cap (${progress.percent}%)</b>`,
    `• Tổng điểm bảng chia: <b>${progress.stats.assignedTotalPoints.toLocaleString('vi-VN')} point</b>`,
  ];

  if (progress.unfinishedByMember.length > 0) {
    lines.push(
      `• Còn tồn chưa tích: ${progress.unfinishedByMember
        .map((x) => `${escapeTelegramHtml(x.member.name)} (${x.remainingCap})`)
        .join(', ')}`
    );
  } else {
    lines.push('• Tuyệt vời! Cả nhóm đã hoàn thành 100% cap hôm nay.');
  }

  if (nextWorking.length > 0) {
    lines.push('', `📅 <b>Lịch ca dự kiến ngày mai (${escapeTelegramHtml(shortNext)}):</b>`, nextWorking.join(' · '));
  }

  return lines.join('\n');
}
