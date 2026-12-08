import { getMemberEffectiveShiftsForDay } from './capAlgorithm.js';
import { addDaysToIso } from './storage.js';

/**
 * Parse offer code from offer.name (e.g. "21997905 - EverydayHealth - Diabetes Snacks" -> "21997905"),
 * falling back to offer.code if offer.name does not contain a numeric prefix/token.
 */
export function extractOfferNameCode(offer) {
  if (!offer) return '';
  const name = String(offer.name || '').trim();
  if (name) {
    const leadingMatch = name.match(/^(\d{2,15})\b/);
    if (leadingMatch) {
      return leadingMatch[1];
    }
    const tokenMatch = name.match(/\b(\d{3,15})\b/);
    if (tokenMatch) {
      return tokenMatch[1];
    }
  }
  return String(offer.code || offer.id || '').trim();
}

/**
 * Validate a Telegram group/channel chat ID (e.g. "-1001234567890", "-4512345678", or "@groupname").
 * Empty string is allowed when Telegram is disabled; non-empty values must match Telegram ID syntax.
 */
export function isValidTelegramChatId(rawChatId, { allowEmpty = false } = {}) {
  const clean = String(rawChatId || '').trim();
  if (!clean) return allowEmpty;
  return /^-?\d{5,20}$/.test(clean) || /^@[a-zA-Z0-9_]{5,32}$/.test(clean);
}

export function escapeTelegramHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatShortDateVi(dateStr) {
  if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [, m, d] = dateStr.split('-');
    return `${d}/${m}`;
  }
  return String(dateStr || 'hôm nay');
}

export const DEFAULT_PUBLIC_APP_URL = 'https://cap-manager-v2.onrender.com';

export function buildDashboardShareLink(baseUrl, groupId, dateStr, tab = '') {
  const fallback = DEFAULT_PUBLIC_APP_URL;
  const cleanBase = String(baseUrl || fallback).trim().replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (groupId) params.set('groupId', String(groupId));
  if (dateStr) params.set('date', String(dateStr));
  if (tab) params.set('tab', String(tab));
  const query = params.toString();
  return query ? `${cleanBase}/?${query}` : cleanBase;
}

export function isPrivateAiStudioUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  try {
    const parsed = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
    const host = parsed.hostname.toLowerCase();
    return /^ais-dev-[a-z0-9.-]+\.run\.app$/.test(host) || host === 'aistudio.google.com';
  } catch {
    return /^https?:\/\/ais-dev-/i.test(clean) || /aistudio\.google\.com/i.test(clean);
  }
}

export function rewriteAiStudioDevUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
    const host = parsed.hostname.toLowerCase();
    if (host === 'aistudio.google.com') return '';
    if (/^ais-dev-/.test(host)) {
      const sharedHost = parsed.host.replace(/^ais-dev-/i, 'ais-pre-');
      return `${parsed.protocol}//${sharedHost}`;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

export function sanitizePublicAppUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean.includes('MY_APP_URL')) return '';
  if (!/^https?:\/\/[^\s]+$/i.test(clean)) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (host === 'aistudio.google.com') return '';
    if (/^ais-dev-/.test(host)) {
      const sharedHost = parsed.host.replace(/^ais-dev-/i, 'ais-pre-');
      return `${parsed.protocol}//${sharedHost}`.slice(0, 300);
    }
    const basePath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    return `${parsed.protocol}//${parsed.host}${basePath}`.slice(0, 300);
  } catch {
    return '';
  }
}

/**
 * Resolve public base URL across configured group public URL, Render (RENDER_EXTERNAL_URL),
 * Koyeb (KOYEB_PUBLIC_DOMAIN), APP_URL, client origin, reverse-proxy request headers, or localhost.
 * Never returns private AI Studio owner-only URLs (`ais-dev-*.run.app` or `aistudio.google.com`).
 */
export function resolveAppBaseUrl({
  configuredPublicUrl = '',
  env = {},
  protocol = '',
  host = '',
  clientOrigin = '',
  port = 3000,
} = {}) {
  const normalizeHttpUrl = (raw) => {
    const clean = String(raw || '').trim();
    if (!clean || clean.includes('MY_APP_URL')) return '';
    if (!/^https?:\/\//i.test(clean)) return '';
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      if (parsed.hostname.toLowerCase() === 'aistudio.google.com') return '';
      const basePath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
      return `${parsed.protocol}//${parsed.host}${basePath}`;
    } catch {
      return clean.replace(/\/+$/, '');
    }
  };

  const buildHostUrl = () => {
    const cleanHost = String(host || '').split(',')[0].trim();
    if (!cleanHost) return '';
    const cleanProto = String(protocol || 'http').split(',')[0].trim().toLowerCase();
    const safeProto = cleanProto === 'https' ? 'https' : 'http';
    return normalizeHttpUrl(`${safeProto}://${cleanHost}`);
  };

  const koyebRaw = String(env.KOYEB_PUBLIC_DOMAIN || '').trim();
  const koyebUrl = koyebRaw
    ? normalizeHttpUrl(/^https?:\/\//i.test(koyebRaw) ? koyebRaw : `https://${koyebRaw}`)
    : '';

  const isLocalhostUrl = (url) => {
    try {
      const hostName = new URL(url).hostname.toLowerCase();
      return hostName === 'localhost' || hostName === '127.0.0.1' || hostName === '0.0.0.0';
    } catch {
      return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?/i.test(url);
    }
  };

  const candidates = [
    normalizeHttpUrl(configuredPublicUrl),
    normalizeHttpUrl(env.APP_URL),
    normalizeHttpUrl(env.RENDER_EXTERNAL_URL),
    koyebUrl,
    normalizeHttpUrl(clientOrigin),
    buildHostUrl(),
  ].filter(Boolean);

  const publicNonDevNonLocal = candidates.find(
    (url) => !isPrivateAiStudioUrl(url) && !isLocalhostUrl(url)
  );
  if (publicNonDevNonLocal) return publicNonDevNonLocal;

  for (const url of candidates) {
    const rewritten = rewriteAiStudioDevUrl(url);
    if (rewritten && !isPrivateAiStudioUrl(rewritten) && !isLocalhostUrl(rewritten)) {
      return rewritten;
    }
  }

  const localFallback = candidates.find((url) => isLocalhostUrl(url));
  if (localFallback) return localFallback;

  const safePort = Number.isFinite(Number(port)) && Number(port) > 0 ? Number(port) : 3000;
  return `http://localhost:${safePort}`;
}

/**
 * Validate & normalize a 24-hour HH:MM string (`00:00`..`23:59`). Returns `''` if invalid.
 */
export function normalizeTimeHHMM(raw) {
  const clean = String(raw || '').trim();
  const match = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return '';
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return '';
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Split a 24-hour HH:MM string into `{ hour: 'HH', minute: 'MM' }` (or empty strings if invalid).
 */
export function splitTimeHHMM(raw) {
  const normalized = normalizeTimeHHMM(raw);
  if (!normalized) return { hour: '', minute: '' };
  const [hour, minute] = normalized.split(':');
  return { hour, minute };
}

/**
 * Return current date & time parts in Asia/Ho_Chi_Minh (UTC+7).
 */
export function getVietnamDateTimeParts(now = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(now);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const rawHour = Number(map.hour);
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.minute),
    second: Number(map.second || 0),
  };
}

/**
 * Determine whether a scheduled daily Telegram job should run now (VN time),
 * allowing a tight catch-up window after target HH:MM (for slight cron/startup jitter)
 * while deduplicating against `lastSentDate` and `lastSentTargetTime` so modifying
 * a schedule to a new HH:MM on the same day still triggers at the newly chosen time.
 */
export function shouldRunScheduledJob({
  targetHHMM = '11:00',
  curHour,
  curMinute,
  dateStr,
  lastSentDate = '',
  lastSentTargetTime = '',
  catchUpMinutes = 5,
}) {
  if (!dateStr) return false;
  const cleanTarget = normalizeTimeHHMM(targetHHMM);
  if (!cleanTarget) return false;
  const cleanPrevTarget = normalizeTimeHHMM(lastSentTargetTime);
  if (lastSentDate === dateStr) {
    if (!cleanPrevTarget || cleanPrevTarget === cleanTarget) {
      return false;
    }
  }
  const [tHour, tMin] = cleanTarget.split(':').map(Number);
  const targetTotal = tHour * 60 + tMin;
  const curTotal = Number(curHour) * 60 + Number(curMinute);
  if (!Number.isFinite(curTotal)) return false;
  const parsedWindow = Number(catchUpMinutes);
  const maxWindow = Number.isFinite(parsedWindow) ? Math.max(0, parsedWindow) : 5;
  return curTotal >= targetTotal && curTotal <= targetTotal + maxWindow;
}

/**
 * Compute deterministic lightweight hash of a CAP distribution matrix for Telegram delivery dedupe.
 */
export function computeDistributionMatrixHash(campaigns = [], members = [], matrix = {}) {
  const campIds = (Array.isArray(campaigns) ? campaigns : [])
    .filter((c) => c && c.id)
    .map((c) => String(c.id))
    .sort();
  const memIds = (Array.isArray(members) ? members : [])
    .filter((m) => m && m.id)
    .map((m) => String(m.id))
    .sort();
  const parts = [];
  for (const cId of campIds) {
    for (const mId of memIds) {
      const qty = Math.max(0, Math.floor(Number(matrix?.[cId]?.[mId]) || 0));
      if (qty > 0) {
        parts.push(`${cId}:${mId}=${qty}`);
      }
    }
  }
  const canonical = parts.join('|');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `m-${h1.toString(36)}-${h2.toString(36)}-${parts.length}`;
}

/**
 * Compute deterministic hash covering all fields rendered in the CAP distribution PNG table
 * (date, offer metadata/order, member names/status/shifts for date & next day, and non-zero matrix cells).
 */
export function computeDistributionVisualHash({
  dateStr = '',
  campaigns = [],
  members = [],
  matrix = {},
} = {}) {
  const cleanDate = String(dateStr || '').trim();
  const visibleCampaigns = (Array.isArray(campaigns) ? campaigns : []).filter(
    (c) => c && c.id && !c.hidden
  );
  const validMembers = (Array.isArray(members) ? members : []).filter((m) => m && m.id);

  const parts = [`d:${cleanDate}`];
  for (const c of visibleCampaigns) {
    parts.push(
      `c:${String(c.id)}|${String(c.name || c.code || '').trim()}|${String(c.capHour || '').trim()}|${Math.round(Number(c.pointsPerCap) || 0)}|${Math.max(0, Math.floor(Number(c.totalCap) || 0))}`
    );
  }
  for (const m of validMembers) {
    const { todayShifts = [], nextDayShifts = [] } = cleanDate
      ? getMemberEffectiveShiftsForDay(m, cleanDate)
      : { todayShifts: [], nextDayShifts: [] };
    parts.push(
      `m:${String(m.id)}|${String(m.name || '').trim()}|${m.active !== false ? 1 : 0}|${m.isNew ? 1 : 0}|${todayShifts.join(',')}|${nextDayShifts.join(',')}`
    );
  }

  const campIds = visibleCampaigns.map((c) => String(c.id)).sort();
  const memIds = validMembers.map((m) => String(m.id)).sort();
  for (const cId of campIds) {
    for (const mId of memIds) {
      const qty = Math.max(0, Math.floor(Number(matrix?.[cId]?.[mId]) || 0));
      if (qty > 0) {
        parts.push(`x:${cId}:${mId}=${qty}`);
      }
    }
  }

  const canonical = parts.join('\n');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `v-${h1.toString(36)}-${h2.toString(36)}-${parts.length}`;
}

export function hasDistributionVisualChanges(prevRecord, nextSnapshot, dateStr = '') {
  if (!prevRecord || !nextSnapshot) return false;
  const effDate = String(dateStr || prevRecord.date || '').trim();
  const prevHash = computeDistributionVisualHash({
    dateStr: effDate,
    campaigns: prevRecord.campaigns || [],
    members: prevRecord.members || [],
    matrix: prevRecord.matrix || {},
  });
  const nextHash = computeDistributionVisualHash({
    dateStr: effDate,
    campaigns: nextSnapshot.campaigns || [],
    members: nextSnapshot.members || [],
    matrix: nextSnapshot.matrix || {},
  });
  return prevHash !== nextHash;
}

export function stripTelegramHtml(html) {
  return String(html || '')
    .replace(/<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<\/?(b|strong|i|em|code|pre|u|s)>/gi, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

/**
 * Compute per-(member, offer) CAP deltas between a previously saved record and the new snapshot.
 * Uses extractOfferNameCode(offer) (e.g. 21997905 from offer.name) for clear identification in Telegram.
 */
export function computeDistributionDiff(
  prevRecord,
  nextSnapshot,
  fallbackCampaigns = [],
  fallbackMembers = []
) {
  if (!prevRecord || !nextSnapshot) return [];

  const prevCampaigns = Array.isArray(prevRecord.campaigns) ? prevRecord.campaigns : [];
  const nextCampaigns =
    Array.isArray(nextSnapshot.campaigns) && nextSnapshot.campaigns.length > 0
      ? nextSnapshot.campaigns
      : fallbackCampaigns;

  const prevMembers = Array.isArray(prevRecord.members) ? prevRecord.members : [];
  const nextMembers =
    Array.isArray(nextSnapshot.members) && nextSnapshot.members.length > 0
      ? nextSnapshot.members
      : fallbackMembers;

  const offerMap = new Map();
  for (const camp of prevCampaigns) {
    if (camp?.id) offerMap.set(camp.id, camp);
  }
  for (const camp of nextCampaigns) {
    if (camp?.id) offerMap.set(camp.id, camp);
  }

  const memberMap = new Map();
  for (const mem of prevMembers) {
    if (mem?.id) memberMap.set(mem.id, mem);
  }
  for (const mem of nextMembers) {
    if (mem?.id) memberMap.set(mem.id, mem);
  }

  const orderedOffers = [
    ...nextCampaigns,
    ...prevCampaigns.filter((c) => c?.id && !nextCampaigns.some((nc) => nc.id === c.id)),
  ];
  const orderedMembers = [
    ...nextMembers,
    ...prevMembers.filter((m) => m?.id && !nextMembers.some((nm) => nm.id === m.id)),
  ];

  const seenPairs = new Set();
  const diffs = [];

  for (const mem of orderedMembers) {
    if (!mem?.id) continue;
    for (const camp of orderedOffers) {
      if (!camp?.id) continue;
      const pairKey = `${mem.id}::${camp.id}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const prevCap = Math.max(0, Math.floor(Number(prevRecord.matrix?.[camp.id]?.[mem.id]) || 0));
      const nextCap = Math.max(0, Math.floor(Number(nextSnapshot.matrix?.[camp.id]?.[mem.id]) || 0));
      const delta = nextCap - prevCap;
      if (delta === 0) continue;

      const resolvedOffer = offerMap.get(camp.id) || camp;
      const resolvedMember = memberMap.get(mem.id) || mem;

      diffs.push({
        memberId: mem.id,
        memberName: resolvedMember.name || 'Thành viên',
        offerId: camp.id,
        offerCode: extractOfferNameCode(resolvedOffer),
        legacyCode: String(resolvedOffer.code || ''),
        offerName: String(resolvedOffer.name || ''),
        prevCap,
        nextCap,
        delta,
      });
    }
  }

  return diffs;
}

export function stripLoneSurrogates(text) {
  let out = '';
  const str = String(text ?? '');
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += str[i] + str[i + 1];
        i++;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // skip unpaired low surrogate
    } else {
      out += str[i];
    }
  }
  return out;
}

export function safeSliceUtf16(text, maxLen) {
  const str = stripLoneSurrogates(text);
  const limit = Math.max(0, Math.floor(Number(maxLen) || 0));
  if (str.length <= limit) return str;
  let end = limit;
  if (end > 0) {
    const lastCode = str.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      end--;
    }
  }
  return str.slice(0, end);
}

function closeUnclosedTelegramHtmlTags(slice) {
  let clean = safeSliceUtf16(slice, String(slice || '').length)
    .replace(/<[^>]*$/, '')
    .replace(/&(?:amp|lt|gt|quot|#\d+|#x[0-9a-f]+)?$/i, '');
  const tagStack = [];
  const tagRegex = /<\/?(b|i|code|pre|a|u|s)(?:\s+[^>]*)?>/gi;
  let m;
  while ((m = tagRegex.exec(clean)) !== null) {
    const full = m[0];
    const tagName = m[1].toLowerCase();
    if (full.startsWith('</')) {
      const idx = tagStack.lastIndexOf(tagName);
      if (idx !== -1) tagStack.splice(idx, 1);
    } else {
      tagStack.push(tagName);
    }
  }
  for (let i = tagStack.length - 1; i >= 0; i--) {
    clean += `</${tagStack[i]}>`;
  }
  return clean;
}

/**
 * Safely truncate any Telegram HTML caption/text strictly within maxLen UTF-16 code units
 * without splitting surrogate pairs, HTML entities, or leaving unclosed HTML tags.
 */
export function safeTruncateTelegramCaption(htmlText, maxLen = 1020) {
  const cleanText = stripLoneSurrogates(htmlText).trim();
  const limit = Math.max(1, Math.floor(Number(maxLen) || 1020));
  if (cleanText.length <= limit) return cleanText;

  let lo = 0;
  let hi = cleanText.length;
  let best = '';
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = closeUnclosedTelegramHtmlTags(safeSliceUtf16(cleanText, mid));
    if (candidate.length <= limit) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function truncateTelegramHtml(text, footerHtml, maxLen = 3950) {
  const clean = stripLoneSurrogates(text);
  if (clean.length <= maxLen) return clean;
  const suffix = `\n...\n${footerHtml || ''}`;
  const cutoff = Math.max(120, maxLen - suffix.length - 16);
  const sliced = safeSliceUtf16(clean, cutoff);
  const lastNewline = sliced.lastIndexOf('\n');
  const candidate = lastNewline > 100 ? sliced.slice(0, lastNewline) : sliced;
  return `${closeUnclosedTelegramHtmlTags(candidate)}${suffix}`;
}

function summarizeOfferDistribution(offerMatrixRow = {}, members = [], workingMembers = []) {
  const qtyById = new Map();
  const receivers = [];

  for (const mem of members) {
    if (!mem?.id) continue;
    const qty = Math.max(0, Math.floor(Number(offerMatrixRow?.[mem.id]) || 0));
    qtyById.set(mem.id, qty);
    if (qty > 0) {
      receivers.push({ member: mem, qty });
    }
  }

  if (receivers.length === 0) return '';

  const freqMap = new Map();
  for (const r of receivers) {
    if (!freqMap.has(r.qty)) freqMap.set(r.qty, []);
    freqMap.get(r.qty).push(r.member.name || 'Thành viên');
  }

  // Pick dominant quantity among receivers (highest member count; tie-break by smaller qty)
  let modeQty = receivers[0].qty;
  let modeNames = [];
  for (const [qty, names] of freqMap.entries()) {
    if (
      names.length > modeNames.length ||
      (names.length === modeNames.length && qty < modeQty)
    ) {
      modeQty = qty;
      modeNames = names;
    }
  }

  const workingCount = workingMembers.length > 0 ? workingMembers.length : receivers.length;
  const zeroWorkingNames = workingMembers
    .filter((m) => (qtyById.get(m.id) || 0) === 0)
    .map((m) => m.name || 'Thành viên');

  const otherReceiversGroups = [...freqMap.entries()]
    .filter(([qty]) => qty !== modeQty)
    .sort((a, b) => a[0] - b[0]);

  const exceptionCount =
    receivers.filter((r) => r.qty !== modeQty).length + zeroWorkingNames.length;

  const canUseSharedSummary =
    modeNames.length >= 3 &&
    modeNames.length >= workingCount / 2 &&
    (zeroWorkingNames.length <= 1 || otherReceiversGroups.length <= 2) &&
    exceptionCount <= Math.max(2, Math.floor(workingCount / 2));

  if (canUseSharedSummary) {
    const exceptionParts = [];
    for (const [qty, names] of otherReceiversGroups) {
      exceptionParts.push(`${names.map(escapeTelegramHtml).join(', ')} ${qty} cap`);
    }
    if (zeroWorkingNames.length > 0) {
      exceptionParts.push(`${zeroWorkingNames.map(escapeTelegramHtml).join(', ')} 0 cap`);
    }
    return exceptionParts.length > 0
      ? `Mỗi người ${modeQty} cap (${exceptionParts.join(', ')})`
      : `Mỗi người ${modeQty} cap`;
  }

  // Compact receiver-by-receiver grouping when only a subset of members take this offer
  if (freqMap.size === 1) {
    const [[onlyQty, onlyNames]] = [...freqMap.entries()];
    if (onlyNames.length === 1) {
      return `${escapeTelegramHtml(onlyNames[0])} ${onlyQty} cap`;
    }
    return `${onlyNames.map(escapeTelegramHtml).join(', ')} (mỗi người ${onlyQty} cap)`;
  }

  const sortedGroups = [...freqMap.entries()].sort((a, b) => a[0] - b[0]);
  return sortedGroups
    .map(([qty, names]) => `${names.map(escapeTelegramHtml).join(', ')} ${qty} cap`)
    .join(' · ');
}

export const TELEGRAM_TEMPLATE_KEYS = [
  'capPublish',
  'capUpdate',
  'shiftReminder',
  'testMessage',
];

/**
 * Only Group 1 ("group-1") uses the "Quản gia" persona; all other groups default to "Bot" / "AI".
 * @param {string} [groupId]
 * @returns {boolean}
 */
export function isButlerGroup(groupId = '') {
  return String(groupId || '').trim() === 'group-1';
}

/**
 * @param {string} [groupId]
 * @returns {'Quản gia' | 'Bot'}
 */
export function getDefaultBotLabel(groupId = '') {
  return isButlerGroup(groupId) ? 'Quản gia' : 'Bot';
}

/**
 * @param {string} [groupId]
 * @returns {'🎩' | '🤖'}
 */
export function getDefaultBotIcon(groupId = '') {
  return isButlerGroup(groupId) ? '🎩' : '🤖';
}

/**
 * Return default Telegram templates for a given group ("Quản gia" for group-1, "Bot" for all others).
 * @param {string} [groupId]
 */
export function getDefaultTelegramTemplates(groupId = '') {
  const label = getDefaultBotLabel(groupId);
  const icon = getDefaultBotIcon(groupId);
  return {
    capPublish: [
      `**${icon} ${label} xin thông báo – Bảng chia cap Ngày {date} ({group})**`,
      'Nhóm trưởng đã hoàn tất chia **{totalCap} cap** hôm nay. Mời cả nhà xem chi tiết ở ảnh trên ạ!',
    ].join('\n'),
    capUpdate: [
      `**${icon} ${label} xin cập nhật – Bảng chia cap Ngày {date} ({group})**`,
      '{changes}',
    ].join('\n'),
    shiftReminder: [
      `**${icon} ${label} xin nhắc nhẹ – Đăng ký ca làm ({date})**`,
      'Kính gửi cả nhà **{group}**, đã đến 11:00 rồi ạ! Mọi người tranh thủ ghé **Cap Manager → Quản lý ca làm** để đăng ký / cập nhật lịch ca của mình (Ca 1, Ca 2, Ca 3) trước khi Nhóm trưởng chốt chia cap nhé.',
      '',
      '{shiftSummary}',
    ].join('\n'),
    testMessage: [
      `**${icon} ${label} đã sẵn sàng phục vụ {group}!**`,
      `Kết nối Bot Telegram thành công. ${label} sẽ tự động gửi bảng chia cap khi Nhóm trưởng chốt và báo phần điều chỉnh cho cả nhà ạ.`,
    ].join('\n'),
  };
}

export const DEFAULT_TELEGRAM_TEMPLATES = getDefaultTelegramTemplates('');

export const TELEGRAM_TEMPLATE_META = {
  capPublish: {
    key: 'capPublish',
    label: 'Chia cap mới',
    description: 'Gửi kèm ảnh bảng chia cap khi Nhóm trưởng bấm "Lưu bảng chia cap" lần đầu trong ngày.',
    maxPreviewHint: 'Tối đa 1020 ký tự khi gửi kèm ảnh Telegram.',
    variables: [
      { token: '{group}', label: 'Tên nhóm' },
      { token: '{date}', label: 'Ngày (dd/mm)' },
      { token: '{totalCap}', label: 'Tổng cap' },
      { token: '{totalPoints}', label: 'Tổng điểm' },
      { token: '{link}', label: 'Vị trí link xem bảng' },
    ],
  },
  capUpdate: {
    key: 'capUpdate',
    label: 'Cập nhật cap',
    description: 'Gửi kèm ảnh bảng mới khi Nhóm trưởng chỉnh sửa và lưu đè bảng chia cap trong ngày.',
    maxPreviewHint: 'Tối đa 1020 ký tự khi gửi kèm ảnh Telegram.',
    variables: [
      { token: '{group}', label: 'Tên nhóm' },
      { token: '{date}', label: 'Ngày (dd/mm)' },
      { token: '{totalCap}', label: 'Tổng cap' },
      { token: '{changes}', label: 'Chi tiết ô thay đổi' },
      { token: '{link}', label: 'Vị trí link xem bảng' },
    ],
  },
  shiftReminder: {
    key: 'shiftReminder',
    label: 'Nhắc ca 11:00',
    description: 'Tự động gửi lúc 11:00 hằng ngày (hoặc khi bấm "Gửi nhắc đăng ký ca") để nhắc thành viên đăng ký ca.',
    maxPreviewHint: 'Tự động liệt kê trạng thái ca ngày mai tại vị trí {shiftSummary}.',
    variables: [
      { token: '{group}', label: 'Tên nhóm' },
      { token: '{date}', label: 'Ngày (dd/mm)' },
      { token: '{shiftSummary}', label: 'Danh sách ca ngày mai' },
      { token: '{pendingCount}', label: 'Số người chưa đăng ký' },
      { token: '{registeredCount}', label: 'Số người đã đăng ký' },
      { token: '{link}', label: 'Vị trí link đăng ký ca' },
    ],
  },
  testMessage: {
    key: 'testMessage',
    label: 'Tin nhắn thử',
    description: 'Nội dung bot gửi khi bấm nút "Gửi thử tin nhắn" để kiểm tra kết nối nhóm Telegram.',
    maxPreviewHint: 'Dùng để kiểm tra nhanh Bot Token và Group Chat ID.',
    variables: [
      { token: '{group}', label: 'Tên nhóm' },
      { token: '{date}', label: 'Ngày (dd/mm)' },
      { token: '{link}', label: 'Vị trí link mở app' },
    ],
  },
};

/**
 * Sanitize and bound per-group custom Telegram message templates for safe storage.
 * @param {Record<string, unknown> | null | undefined} raw
 * @returns {{ capPublish: string, capUpdate: string, shiftReminder: string, testMessage: string }}
 */
export function sanitizeTelegramTemplates(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {
    capPublish: '',
    capUpdate: '',
    shiftReminder: '',
    testMessage: '',
  };
  for (const key of TELEGRAM_TEMPLATE_KEYS) {
    const val = typeof src[key] === 'string' ? src[key].replace(/\r\n/g, '\n').trim() : '';
    out[key] = val.slice(0, 800);
  }
  return out;
}

function flattenSameNameTelegramTags(html) {
  const depth = { b: 0, i: 0, code: 0, pre: 0, a: 0, u: 0, s: 0 };
  const cleaned = String(html || '').replace(
    /<\/?(b|i|code|pre|a|u|s)(?:\s+[^>]*)?>/gi,
    (full, rawTag) => {
      const tag = rawTag.toLowerCase();
      if (full.startsWith('</')) {
        if (depth[tag] > 0) {
          depth[tag] -= 1;
          return depth[tag] === 0 ? `</${tag}>` : '';
        }
        return '';
      }
      depth[tag] += 1;
      return depth[tag] === 1 ? full : '';
    }
  );
  return cleaned.replace(/<(b|i|code|u|s)>\s*<\/\1>/gi, '');
}

/**
 * Safely render a user-customized message template to Telegram HTML.
 * Escapes raw user HTML first, supports **bold**, then substitutes safe system placeholders.
 * @param {string} template
 * @param {{
 *   plainVars?: Record<string, string | number>,
 *   htmlVars?: Record<string, string>,
 *   linkHtml?: string,
 *   doubleNewlineBeforeLink?: boolean,
 * }} [options]
 * @returns {string}
 */
export function renderCustomTelegramTemplate(
  template,
  { plainVars = {}, htmlVars = {}, linkHtml = '', doubleNewlineBeforeLink = false } = {}
) {
  const raw = stripLoneSurrogates(template).replace(/\r\n/g, '\n').trim();
  if (!raw) return '';

  let rendered = escapeTelegramHtml(raw);
  rendered = rendered.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');

  for (const [k, v] of Object.entries(plainVars)) {
    const token = `{${k}}`;
    if (rendered.includes(token)) {
      rendered = rendered.split(token).join(escapeTelegramHtml(stripLoneSurrogates(v)));
    }
  }

  for (const [k, v] of Object.entries(htmlVars)) {
    const token = `{${k}}`;
    if (rendered.includes(token)) {
      rendered = rendered.split(token).join(stripLoneSurrogates(v));
    }
  }

  if (rendered.includes('{link}')) {
    rendered = rendered.split('{link}').join(linkHtml || '');
  } else if (linkHtml) {
    rendered = `${rendered}${doubleNewlineBeforeLink ? '\n\n' : '\n'}${linkHtml}`;
  }

  return flattenSameNameTelegramTags(rendered).replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Format full CAP distribution notification in Butler ("Quản gia") style, grouped cleanly by offer.
 * @param {{
 *   groupId?: string,
 *   groupName?: string,
 *   dateStr?: string,
 *   members?: Array<any>,
 *   campaigns?: Array<any>,
 *   matrix?: Record<string, any>,
 *   stats?: Record<string, any>,
 *   appLink?: string,
 *   customTemplate?: string,
 * }} params
 */
export function formatTelegramDistributionMessage({
  groupId = '',
  groupName = 'Nhóm 1',
  dateStr = '',
  members = [],
  campaigns = [],
  matrix = {},
  stats = {},
  appLink = '',
  customTemplate = '',
}) {
  const shortDate = formatShortDateVi(dateStr);
  const safeGroup = escapeTelegramHtml(groupName);
  const botLabel = getDefaultBotLabel(groupId);
  const botIcon = getDefaultBotIcon(groupId);
  const totalCap = stats?.assignedTotalCap ?? 0;
  const totalPointsFormatted = Number(stats?.assignedTotalPoints || 0).toLocaleString('vi-VN');

  const validMembers = (Array.isArray(members) ? members : []).filter((m) => m && m.id);
  const workingMembers = [];
  const offMembers = [];

  for (const mem of validMembers) {
    let memCap = 0;
    for (const camp of campaigns) {
      if (!camp?.id) continue;
      memCap += Math.max(0, Math.floor(Number(matrix?.[camp.id]?.[mem.id]) || 0));
    }
    if (memCap > 0) {
      workingMembers.push(mem);
    } else if (mem.active !== false) {
      offMembers.push(mem);
    }
  }

  const offerLines = [];
  for (const camp of campaigns) {
    if (!camp?.id) continue;
    const offerRow = matrix?.[camp.id] || {};
    let offerAssigned = 0;
    for (const mem of validMembers) {
      offerAssigned += Math.max(0, Math.floor(Number(offerRow[mem.id]) || 0));
    }
    if (offerAssigned <= 0) continue;

    const offerTitle = escapeTelegramHtml(
      String(camp.name || extractOfferNameCode(camp) || 'Offer').trim()
    );
    const summary = summarizeOfferDistribution(offerRow, validMembers, workingMembers);
    offerLines.push(`• <b>${offerTitle}</b>: <b>${offerAssigned} cap</b> — ${summary}`);
  }

  if (offMembers.length > 0) {
    offerLines.push(
      '',
      `⏸ Nghỉ / 0 cap hôm nay: ${offMembers.map((m) => escapeTelegramHtml(m.name)).join(', ')}`
    );
  }

  const footer = appLink
    ? `🔗 <a href="${escapeTelegramHtml(appLink)}">Xem bảng chi tiết &amp; tích hoàn thành cap</a>`
    : '';

  const trimmedCustom = String(customTemplate || '').trim();
  if (trimmedCustom) {
    const headerHtml = renderCustomTelegramTemplate(trimmedCustom, {
      plainVars: {
        group: groupName,
        date: shortDate,
        totalCap,
        totalPoints: totalPointsFormatted,
      },
      linkHtml: '',
    });
    const parts = [headerHtml];
    if (offerLines.length > 0) {
      parts.push('', ...offerLines);
    }
    if (footer && !trimmedCustom.includes('{link}')) {
      parts.push('', footer);
    } else if (footer && trimmedCustom.includes('{link}')) {
      parts[0] = parts[0].split('{link}').join(footer);
    }
    return truncateTelegramHtml(parts.join('\n'), footer);
  }

  const lines = [
    `${botIcon} <b>${botLabel} xin thông báo – Bảng chia cap Ngày ${escapeTelegramHtml(shortDate)}</b>`,
    `Kính gửi cả nhà <b>${safeGroup}</b>, Nhóm trưởng đã hoàn tất chia cap hôm nay (tổng <b>${totalCap} cap</b>). ${botLabel} xin gửi bảng chi tiết gọn gàng để mọi người tiện theo dõi ạ:`,
    '',
    ...offerLines,
  ];

  if (footer) {
    lines.push('', footer);
  }

  return truncateTelegramHtml(lines.join('\n'), footer);
}

/**
 * Build concise HTML summary of CAP changes for caption/template {changes}.
 */
function buildChangesSummaryHtml(diffs = [], totalCap = 0) {
  if (Array.isArray(diffs) && diffs.length > 0 && diffs.length <= 3) {
    const tokens = diffs.map((d) => {
      const sign = d.delta > 0 ? `+${d.delta}` : `${d.delta}`;
      return `<b>${escapeTelegramHtml(d.memberName)}</b> ${sign} cap (<code>${escapeTelegramHtml(d.offerCode)}</code>)`;
    });
    return `Điều chỉnh: ${tokens.join(', ')}.`;
  }
  return `Nhóm trưởng vừa cập nhật lại bảng chia mới (tổng <b>${totalCap} cap</b>). Mời cả nhà xem bảng mới nhất ở ảnh trên ạ!`;
}

/**
 * Format concise Butler ("Quản gia") caption for Telegram sendPhoto (<= 1024 chars).
 * Keeps bulk updates clean without printing a long wall of diff lines.
 * @param {{
 *   groupId?: string,
 *   groupName?: string,
 *   dateStr?: string,
 *   stats?: Record<string, any>,
 *   diffs?: Array<any>,
 *   isUpdate?: boolean,
 *   appLink?: string,
 *   customTemplate?: string,
 * }} params
 */
export function formatTelegramPhotoCaption({
  groupId = '',
  groupName = 'Nhóm 1',
  dateStr = '',
  stats = {},
  diffs = [],
  isUpdate = false,
  appLink = '',
  customTemplate = '',
}) {
  const shortDate = formatShortDateVi(dateStr);
  const safeGroup = escapeTelegramHtml(groupName);
  const botLabel = getDefaultBotLabel(groupId);
  const botIcon = getDefaultBotIcon(groupId);
  const totalCap = stats?.assignedTotalCap ?? 0;
  const totalPointsFormatted = Number(stats?.assignedTotalPoints || 0).toLocaleString('vi-VN');
  const linkLabel = isUpdate
    ? 'Mở xem bảng chia cap mới nhất'
    : 'Xem bảng chi tiết &amp; tích hoàn thành cap';
  const linkHtml = appLink ? `🔗 <a href="${escapeTelegramHtml(appLink)}">${linkLabel}</a>` : '';

  const fitCaptionWithLink = (rawHtml) => {
    const cleanHtml = stripLoneSurrogates(rawHtml).trim();
    if (cleanHtml.length <= 1020) return cleanHtml;

    const bodyWithoutLink = linkHtml
      ? cleanHtml
          .split(linkHtml)
          .join('')
          .replace(/<b>\s*<\/b>/g, '')
          .trim()
      : cleanHtml;

    if (linkHtml && linkHtml.length <= 850) {
      const suffix = `...\n${linkHtml}`;
      const bodyMaxLen = Math.max(0, 1020 - suffix.length);
      const truncatedBody = safeTruncateTelegramCaption(bodyWithoutLink, bodyMaxLen);
      if (truncatedBody) {
        return `${truncatedBody}${suffix}`;
      }
      return safeTruncateTelegramCaption(linkHtml, 1020);
    }

    return safeTruncateTelegramCaption(cleanHtml, 1020);
  };

  const trimmedCustom = String(customTemplate || '').trim();
  if (trimmedCustom) {
    const rawCustom = renderCustomTelegramTemplate(trimmedCustom, {
      plainVars: {
        group: groupName,
        date: shortDate,
        totalCap,
        totalPoints: totalPointsFormatted,
      },
      htmlVars: {
        changes: buildChangesSummaryHtml(diffs, totalCap),
      },
      linkHtml,
    });
    return fitCaptionWithLink(rawCustom);
  }

  const lines = [];
  if (isUpdate) {
    lines.push(
      `${botIcon} <b>${botLabel} xin cập nhật – Bảng chia cap Ngày ${escapeTelegramHtml(shortDate)} (${safeGroup})</b>`
    );
    lines.push(buildChangesSummaryHtml(diffs, totalCap));
  } else {
    const pointsPart =
      Number(stats?.assignedTotalPoints) > 0 ? ` (<b>${totalPointsFormatted} point</b>)` : '';
    lines.push(
      `${botIcon} <b>${botLabel} xin thông báo – Bảng chia cap Ngày ${escapeTelegramHtml(shortDate)} (${safeGroup})</b>`
    );
    lines.push(
      `Nhóm trưởng đã hoàn tất chia <b>${totalCap} cap</b>${pointsPart} hôm nay. Mời cả nhà xem chi tiết ở ảnh trên ạ!`
    );
  }

  if (linkHtml) {
    lines.push(linkHtml);
  }

  return fitCaptionWithLink(lines.join('\n'));
}

/**
 * Format diff-only notification in Butler ("Quản gia") style (fallback when photo isn't used).
 * Caps verbose lists when many cells changed at once.
 * @param {{
 *   groupId?: string,
 *   groupName?: string,
 *   dateStr?: string,
 *   diffs?: Array<any>,
 *   stats?: Record<string, any>,
 *   appLink?: string,
 *   customTemplate?: string,
 * }} params
 */
export function formatTelegramDiffMessage({
  groupId = '',
  groupName = 'Nhóm 1',
  dateStr = '',
  diffs = [],
  stats = {},
  appLink = '',
  customTemplate = '',
}) {
  if (!Array.isArray(diffs) || diffs.length === 0) return '';
  const shortDate = formatShortDateVi(dateStr);
  const safeGroup = escapeTelegramHtml(groupName);
  const botLabel = getDefaultBotLabel(groupId);
  const botIcon = getDefaultBotIcon(groupId);
  const totalCap = stats?.assignedTotalCap ?? 0;
  const totalPointsFormatted = Number(stats?.assignedTotalPoints || 0).toLocaleString('vi-VN');
  const footer = appLink
    ? `🔗 <a href="${escapeTelegramHtml(appLink)}">Mở xem bảng chia cap mới nhất</a>`
    : '';

  const trimmedCustom = String(customTemplate || '').trim();
  if (trimmedCustom) {
    const detailLines =
      diffs.length <= 5
        ? diffs.map((d) => {
            const sign = d.delta > 0 ? `+${d.delta}` : `${d.delta}`;
            return `• <b>${escapeTelegramHtml(d.memberName)}</b> ${sign} cap (<code>${escapeTelegramHtml(d.offerCode)}</code>)`;
          })
        : [
            `Nhóm trưởng vừa chia lại bảng cap mới (${diffs.length} thay đổi, tổng <b>${totalCap} cap</b>).`,
          ];
    const rendered = renderCustomTelegramTemplate(trimmedCustom, {
      plainVars: {
        group: groupName,
        date: shortDate,
        totalCap,
        totalPoints: totalPointsFormatted,
      },
      htmlVars: {
        changes: detailLines.join('\n'),
      },
      linkHtml: footer,
      doubleNewlineBeforeLink: true,
    });
    return truncateTelegramHtml(rendered, footer);
  }

  const lines = [
    `${botIcon} <b>${botLabel} xin cập nhật – Điều chỉnh cap Ngày ${escapeTelegramHtml(shortDate)} (${safeGroup})</b>`,
  ];

  if (diffs.length <= 5) {
    lines.push('Nhóm trưởng vừa điều chỉnh nhẹ bảng chia cap như sau ạ:');
    for (const d of diffs) {
      const sign = d.delta > 0 ? `+${d.delta}` : `${d.delta}`;
      lines.push(
        `• <b>${escapeTelegramHtml(d.memberName)}</b> ${sign} cap (<code>${escapeTelegramHtml(d.offerCode)}</code>)`
      );
    }
  } else {
    lines.push(
      `Nhóm trưởng vừa chia lại bảng cap mới (${diffs.length} thay đổi, tổng <b>${stats?.assignedTotalCap ?? 0} cap</b>). Cả nhà mở link bên dưới để xem chi tiết ạ!`
    );
  }

  if (stats && Number.isFinite(Number(stats.assignedTotalCap)) && diffs.length <= 5) {
    lines.push(`Tổng hiện tại: <b>${stats.assignedTotalCap} cap</b>`);
  }

  if (footer) {
    lines.push('', footer);
  }

  return truncateTelegramHtml(lines.join('\n'), footer);
}

const SHIFT_SHORT_LABELS = {
  ca1: 'Ca 1',
  ca2: 'Ca 2',
  ca3: 'Ca 3',
};

function formatShiftCodes(shifts) {
  if (!Array.isArray(shifts) || shifts.length === 0) return 'Nghỉ';
  return shifts.map((s) => SHIFT_SHORT_LABELS[s] || s).join(', ');
}

/**
 * Format daily 11:00 AM shift-registration reminder in Butler ("Quản gia") style.
 * Reminds all members to register/update their own work shifts on CAP Manager.
 * @param {{
 *   groupId?: string,
 *   groupName?: string,
 *   dateStr?: string,
 *   members?: Array<any>,
 *   appLink?: string,
 *   customTemplate?: string,
 * }} params
 */
export function formatTelegramShiftReminderMessage({
  groupId = '',
  groupName = 'Nhóm 1',
  dateStr = '',
  members = [],
  appLink = '',
  customTemplate = '',
}) {
  const shortDate = formatShortDateVi(dateStr);
  const nextDateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))
    ? addDaysToIso(dateStr, 1)
    : '';
  const shortNextDate = nextDateStr ? formatShortDateVi(nextDateStr) : '';
  const safeGroup = escapeTelegramHtml(groupName);
  const botLabel = getDefaultBotLabel(groupId);
  const botIcon = getDefaultBotIcon(groupId);

  const activeMembers = (Array.isArray(members) ? members : []).filter(
    (mem) => mem && mem.active !== false
  );

  const registeredNext = [];
  const pendingNext = [];

  if (nextDateStr) {
    for (const mem of activeMembers) {
      const hasExplicitNext = Boolean(
        mem.shiftSchedule &&
          Object.prototype.hasOwnProperty.call(mem.shiftSchedule, nextDateStr)
      );
      const label = escapeTelegramHtml(mem.name);
      if (hasExplicitNext) {
        const { todayShifts } = getMemberEffectiveShiftsForDay(mem, nextDateStr);
        registeredNext.push(`${label} (${escapeTelegramHtml(formatShiftCodes(todayShifts))})`);
      } else {
        pendingNext.push(label);
      }
    }
  }

  const summaryLines = [];
  if (shortNextDate && activeMembers.length > 0) {
    if (pendingNext.length > 0) {
      summaryLines.push(
        `• Chưa cập nhật ca ngày mai (${escapeTelegramHtml(shortNextDate)}): ${pendingNext.join(', ')}`
      );
    }
    if (registeredNext.length > 0) {
      summaryLines.push(
        `• Đã đăng ký ngày mai (${escapeTelegramHtml(shortNextDate)}): ${registeredNext.join(' · ')}`
      );
    }
  }
  const shiftSummaryHtml = summaryLines.join('\n');
  const linkHtml = appLink
    ? `🔗 <a href="${escapeTelegramHtml(appLink)}">Mở ngay để đăng ký &amp; cập nhật ca làm</a>`
    : '';

  const trimmedCustom = String(customTemplate || '').trim();
  if (trimmedCustom) {
    const rendered = renderCustomTelegramTemplate(trimmedCustom, {
      plainVars: {
        group: groupName,
        date: shortDate,
        pendingCount: pendingNext.length,
        registeredCount: registeredNext.length,
      },
      htmlVars: {
        shiftSummary: shiftSummaryHtml,
      },
      linkHtml,
      doubleNewlineBeforeLink: true,
    });
    return truncateTelegramHtml(rendered, linkHtml);
  }

  const lines = [
    `${botIcon} <b>${botLabel} xin nhắc nhẹ – Đăng ký ca làm (${escapeTelegramHtml(shortDate)})</b>`,
    `Kính gửi cả nhà <b>${safeGroup}</b>, đã đến 11:00 rồi ạ! Mọi người tranh thủ ghé <b>Cap Manager → Quản lý ca làm</b> để đăng ký / cập nhật lịch ca của mình (Ca 1, Ca 2, Ca 3) trước khi Nhóm trưởng chốt chia cap nhé.`,
  ];

  if (shiftSummaryHtml) {
    lines.push('', shiftSummaryHtml);
  }

  const footer = appLink
    ? `\n🔗 <a href="${escapeTelegramHtml(appLink)}">Mở ngay để đăng ký &amp; cập nhật ca làm</a>`
    : '';
  if (footer) {
    lines.push(footer);
  }

  return truncateTelegramHtml(lines.join('\n'), footer);
}

/**
 * Format Telegram connection test message with optional group custom template.
 * @param {{
 *   groupId?: string,
 *   groupName?: string,
 *   dateStr?: string,
 *   appLink?: string,
 *   customTemplate?: string,
 * }} params
 */
export function formatTelegramTestMessage({
  groupId = '',
  groupName = 'Nhóm 1',
  dateStr = '',
  appLink = '',
  customTemplate = '',
}) {
  const shortDate = formatShortDateVi(dateStr);
  const safeGroup = escapeTelegramHtml(groupName);
  const botLabel = getDefaultBotLabel(groupId);
  const botIcon = getDefaultBotIcon(groupId);
  const linkHtml = appLink
    ? `🔗 <a href="${escapeTelegramHtml(appLink)}">Mở Cap Manager</a>`
    : '';

  const trimmedCustom = String(customTemplate || '').trim();
  if (trimmedCustom) {
    return renderCustomTelegramTemplate(trimmedCustom, {
      plainVars: {
        group: groupName,
        date: shortDate,
      },
      linkHtml,
    });
  }

  const lines = [
    `${botIcon} <b>${botLabel} đã sẵn sàng phục vụ ${safeGroup}!</b>`,
    `Kết nối Bot Telegram thành công. ${botLabel} sẽ tự động gửi bảng chia cap khi Nhóm trưởng chốt và báo phần điều chỉnh cho cả nhà ạ.`,
  ];
  if (linkHtml) {
    lines.push(linkHtml);
  }
  return lines.join('\n');
}
