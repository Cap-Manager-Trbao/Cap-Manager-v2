import {
  getMemberEffectiveShiftsForDay,
  isMemberAvailableForCapCycle,
  sortMembersWorkingFirst,
} from './capAlgorithm.js';
import { addDaysToIso, getTodayDateString } from './storage.js';
import { formatShortDateVi } from './telegramMessages.js';

const SHIFT_LABEL_MAP = {
  ca1: '1',
  ca2: '2',
  ca3: '3',
};

function formatShiftNumList(shifts) {
  if (!Array.isArray(shifts) || shifts.length === 0) return 'Nghỉ';
  return `Ca${shifts.map((s) => SHIFT_LABEL_MAP[s] || s).join(',')}`;
}

export function buildMemberShiftHeaderMeta(member, dateStr) {
  if (!member || member.active === false) {
    return {
      isActive: false,
      isAvailableForCycle: false,
      hasTodayCycleShift: false,
      hasNextCa1: false,
      todayShiftLine: 'Tạm nghỉ',
      nextShiftLine: '',
      statusLine: '',
      shiftTag: 'Nghỉ',
    };
  }

  const hasValidDate =
    typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim());
  const effDate = hasValidDate ? dateStr.trim() : getTodayDateString();
  const nextDate = addDaysToIso(effDate, 1);
  const todayLabel = hasValidDate ? formatShortDateVi(effDate) : 'Nay';
  const nextLabel = hasValidDate ? formatShortDateVi(nextDate) : 'Mai';

  const { todayShifts, nextDayShifts } = getMemberEffectiveShiftsForDay(member, effDate);
  const hasTodayCycleShift =
    todayShifts.includes('ca2') || todayShifts.includes('ca3');
  const hasNextCa1 = nextDayShifts.includes('ca1');
  const isAvailableForCycle = isMemberAvailableForCapCycle(member, effDate);

  const todayText = formatShiftNumList(todayShifts);
  const nextText = hasNextCa1 ? 'Ca1' : formatShiftNumList(nextDayShifts);
  const todayShiftLine = `${todayLabel}: ${todayText}`;
  const nextShiftLine = `${nextLabel}: ${nextText}`;

  return {
    isActive: true,
    isAvailableForCycle,
    hasTodayCycleShift,
    hasNextCa1,
    todayShiftLine,
    nextShiftLine,
    statusLine: isAvailableForCycle ? '' : 'Không chia cap',
    shiftTag: isAvailableForCycle
      ? `${todayShiftLine} | ${nextShiftLine}`
      : 'Nghỉ',
  };
}

/**
 * Pure geometry & data builder for rendering a crisp CAP & Points distribution table PNG.
 * Exported separately so layout math and totals can be unit-tested in Node without DOM.
 */
export function computeCapTableImageLayout({
  groupName = 'Nhóm 1',
  dateStr = '',
  members = [],
  campaigns = [],
  matrix = {},
  stats = {},
}) {
  const hasValidDate =
    typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim());
  const effDate = hasValidDate ? dateStr.trim() : getTodayDateString();
  const validMembers = sortMembersWorkingFirst(
    (Array.isArray(members) ? members : []).filter((m) => m && m.id),
    effDate,
    matrix
  );
  const activeCampaigns = (Array.isArray(campaigns) ? campaigns : []).filter(
    (c) => c && c.id && !c.hidden
  );

  const memberHeaders = validMembers.map((mem) => ({
    id: mem.id,
    name: String(mem.name || 'TV'),
    isNew: Boolean(mem.isNew),
    ...buildMemberShiftHeaderMeta(mem, dateStr),
  }));
  const hasUnavailableStatusLine = memberHeaders.some(
    (mh) => mh.isActive && !mh.isAvailableForCycle
  );

  const memberColWidth =
    validMembers.length <= 7 ? 104 : Math.max(88, Math.floor(720 / validMembers.length));
  const offerColWidth = 260;
  const hourColWidth = 98;
  const totalColWidth = 56;
  const pointsColWidth = 78;
  const padX = 24;
  const padTop = 22;
  const headerBlockHeight = 64;
  const tableHeaderHeight = hasUnavailableStatusLine ? 76 : 64;
  const rowHeight = 40;
  const summaryRowHeight = 40;
  const pointsSummaryRowHeight = 40;
  const footerHeight = 36;

  const tableWidth =
    offerColWidth +
    hourColWidth +
    totalColWidth +
    pointsColWidth +
    validMembers.length * memberColWidth;
  const canvasWidth = Math.max(720, tableWidth + padX * 2);

  const rows = activeCampaigns.map((camp) => {
    const pointsPerCap = Math.max(0, Math.round(Number(camp.pointsPerCap) || 0));
    let rowTotal = 0;
    const values = validMembers.map((mem) => {
      const qty = Math.max(0, Math.floor(Number(matrix?.[camp.id]?.[mem.id]) || 0));
      rowTotal += qty;
      return qty;
    });
    return {
      id: camp.id,
      name: String(camp.name || camp.code || 'Offer').trim(),
      capHour: String(camp.capHour || '-').trim(),
      pointsPerCap,
      rowTotal,
      rowTotalPoints: rowTotal * pointsPerCap,
      values,
    };
  });

  const memberTotals = validMembers.map((_, idx) =>
    rows.reduce((sum, row) => sum + (row.values[idx] || 0), 0)
  );

  const memberPointTotals = validMembers.map((_, idx) =>
    rows.reduce((sum, row) => sum + (row.values[idx] || 0) * row.pointsPerCap, 0)
  );

  const grandTotalCap = Number.isFinite(Number(stats?.assignedTotalCap))
    ? Number(stats.assignedTotalCap)
    : memberTotals.reduce((a, b) => a + b, 0);

  const grandTotalPoints = Number.isFinite(Number(stats?.assignedTotalPoints))
    ? Number(stats.assignedTotalPoints)
    : memberPointTotals.reduce((a, b) => a + b, 0);

  const canvasHeight =
    padTop +
    headerBlockHeight +
    tableHeaderHeight +
    Math.max(1, rows.length) * rowHeight +
    summaryRowHeight +
    pointsSummaryRowHeight +
    footerHeight;

  return {
    groupName: String(groupName || 'Nhóm 1'),
    shortDate: formatShortDateVi(dateStr),
    dateStr,
    grandTotalCap,
    grandTotalPoints,
    offerCount: rows.length,
    padX,
    padTop,
    headerBlockHeight,
    tableHeaderHeight,
    rowHeight,
    summaryRowHeight,
    pointsSummaryRowHeight,
    footerHeight,
    offerColWidth,
    hourColWidth,
    totalColWidth,
    pointsColWidth,
    memberColWidth,
    tableWidth,
    canvasWidth,
    canvasHeight,
    memberHeaders,
    rows,
    memberTotals,
    memberPointTotals,
  };
}

function fitTextWithEllipsis(ctx, text, maxWidth) {
  const str = String(text || '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  const ellipsis = '...';
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(str.slice(0, mid) + ellipsis).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${str.slice(0, Math.max(0, lo))}${ellipsis}`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const SAFE_SCALE_STEPS = [2, 1.5, 1, 0.75, 0.5];

/**
 * Compute the highest canvas scale <= preferredScale that respects both Telegram sendPhoto
 * bounds (width + height <= 10,000, kept <= 8,500) and mobile Safari max canvas area (~12M px).
 */
export function chooseSafeImageScale(canvasWidth, canvasHeight, preferredScale = 2) {
  const w = Math.max(1, Number(canvasWidth) || 1);
  const h = Math.max(1, Number(canvasHeight) || 1);
  const target = Number.isFinite(Number(preferredScale)) && Number(preferredScale) > 0
    ? Number(preferredScale)
    : 2;

  const candidates = SAFE_SCALE_STEPS.filter((s) => s <= target);
  if (candidates.length === 0 || candidates[0] !== target) {
    candidates.unshift(target);
  }

  for (const s of candidates) {
    const scaledW = Math.round(w * s);
    const scaledH = Math.round(h * s);
    if (
      scaledW + scaledH <= 8500 &&
      Math.max(scaledW, scaledH) <= 4096 &&
      scaledW * scaledH <= 12_000_000
    ) {
      return s;
    }
  }

  const ratioSum = 8500 / (w + h);
  const ratioSide = 4096 / Math.max(w, h);
  const ratioArea = Math.sqrt(12_000_000 / (w * h));
  const bounded = Math.min(target, ratioSum, ratioSide, ratioArea);
  return Math.max(0.25, Math.floor(bounded * 100) / 100);
}

/**
 * Pick the fastest crisp render plan for the table dimensions:
 * - Compact tables (<= 10 offers & <= 1.8M px): crisp lossless 2x PNG
 * - Dense / multi-offer tables (> 10 offers or > 1.8M px): single-pass high-DPI JPEG (0.90)
 *   to avoid multiple synchronous PNG redraws and keep uploads small & fast.
 */
export function chooseOptimalRenderPlan(layout, options = {}) {
  const preferredScale = Number.isFinite(Number(options?.scale)) ? Number(options.scale) : 2;
  const offerCount = Math.max(0, Number(layout?.offerCount) || 0);
  const canvasWidth = Math.max(1, Number(layout?.canvasWidth) || 720);
  const canvasHeight = Math.max(1, Number(layout?.canvasHeight) || 260);
  const safeScale = chooseSafeImageScale(canvasWidth, canvasHeight, preferredScale);

  const explicitMime =
    options?.mimeType === 'image/jpeg'
      ? 'image/jpeg'
      : options?.mimeType === 'image/png'
        ? 'image/png'
        : null;
  const explicitQuality = Number.isFinite(Number(options?.quality)) ? Number(options.quality) : null;

  if (explicitMime) {
    return {
      mimeType: explicitMime,
      scale: safeScale,
      quality: explicitQuality ?? (explicitMime === 'image/jpeg' ? 0.9 : 0.92),
      fastPath: explicitMime === 'image/jpeg' ? 'explicit_jpeg' : 'explicit_png',
    };
  }

  const scaledPixels = Math.round(canvasWidth * safeScale) * Math.round(canvasHeight * safeScale);
  if (offerCount <= 10 && scaledPixels <= 1_800_000) {
    return {
      mimeType: 'image/png',
      scale: safeScale,
      quality: 0.92,
      fastPath: 'png_compact',
    };
  }

  const targetScale =
    offerCount > 24 ? Math.min(safeScale, 1.35) : Math.min(safeScale, 1.5);
  return {
    mimeType: 'image/jpeg',
    scale: targetScale,
    quality: explicitQuality ?? 0.9,
    fastPath: 'jpeg_dense',
  };
}

/**
 * Safely extract base64 image bytes from Canvas toDataURL output.
 * Rejects empty Canvas failures like "data:," or malformed strings.
 */
export function extractBase64FromImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  const match = trimmed.match(/^data:image\/(?:png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i);
  return match && match[1] ? match[1] : null;
}

function drawCapTableOnCanvas(layout, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(layout.canvasWidth * scale));
  canvas.height = Math.max(1, Math.round(layout.canvasHeight * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  const fontFamily =
    "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, layout.canvasWidth, layout.canvasHeight);

  // Header area
  const { padX, padTop, tableWidth } = layout;
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 18px ${fontFamily}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(`Bảng chia cap Ngày ${layout.shortDate} – ${layout.groupName}`, padX, padTop);

  ctx.fillStyle = '#475569';
  ctx.font = `500 13px ${fontFamily}`;
  ctx.fillText(
    `Tổng phân bổ: ${layout.grandTotalCap} cap · ${layout.grandTotalPoints.toLocaleString('vi-VN')} point · ${layout.offerCount} offer`,
    padX,
    padTop + 28
  );

  // Table outer container
  const tableTop = padTop + layout.headerBlockHeight;
  const rowsHeight = Math.max(1, layout.rows.length) * layout.rowHeight;
  const tableBodyHeight =
    layout.tableHeaderHeight +
    rowsHeight +
    layout.summaryRowHeight +
    layout.pointsSummaryRowHeight;

  ctx.save();
  drawRoundedRect(ctx, padX, tableTop, tableWidth, tableBodyHeight, 10);
  ctx.clip();

  // Table Header row
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(padX, tableTop, tableWidth, layout.tableHeaderHeight);

  const colXs = [padX];
  colXs.push(colXs[0] + layout.offerColWidth);
  colXs.push(colXs[1] + layout.hourColWidth);
  colXs.push(colXs[2] + layout.totalColWidth);
  colXs.push(colXs[3] + layout.pointsColWidth);
  for (let i = 0; i < layout.memberHeaders.length; i++) {
    colXs.push(colXs[4] + (i + 1) * layout.memberColWidth);
  }

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 12px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('Offer', colXs[0] + 12, tableTop + layout.tableHeaderHeight / 2);

  ctx.textAlign = 'center';
  ctx.fillText('Giờ cap chung', colXs[1] + layout.hourColWidth / 2, tableTop + layout.tableHeaderHeight / 2);
  ctx.fillText('cap', colXs[2] + layout.totalColWidth / 2, tableTop + layout.tableHeaderHeight / 2);
  ctx.fillText('Điểm/cap', colXs[3] + layout.pointsColWidth / 2, tableTop + layout.tableHeaderHeight / 2);

  const shiftFontSize = layout.memberColWidth >= 96 ? 10 : 9.5;
  layout.memberHeaders.forEach((mh, idx) => {
    const cx = colXs[4 + idx] + layout.memberColWidth / 2;
    const maxTextW = layout.memberColWidth - 8;
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 12px ${fontFamily}`;
    const label = mh.isNew ? `${mh.name} (Mới)` : mh.name;
    ctx.fillText(
      fitTextWithEllipsis(ctx, label, maxTextW),
      cx,
      mh.isActive ? tableTop + 16 : tableTop + 22
    );

    if (!mh.isActive) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = `500 ${shiftFontSize}px ${fontFamily}`;
      ctx.fillText(fitTextWithEllipsis(ctx, mh.todayShiftLine, maxTextW), cx, tableTop + 42);
      return;
    }

    ctx.fillStyle = mh.hasTodayCycleShift ? '#475569' : '#94A3B8';
    ctx.font = `500 ${shiftFontSize}px ${fontFamily}`;
    ctx.fillText(
      fitTextWithEllipsis(ctx, mh.todayShiftLine, maxTextW),
      cx,
      tableTop + 34
    );

    ctx.fillStyle = mh.hasNextCa1 ? '#2563EB' : '#94A3B8';
    ctx.font = `500 ${shiftFontSize}px ${fontFamily}`;
    ctx.fillText(
      fitTextWithEllipsis(ctx, mh.nextShiftLine, maxTextW),
      cx,
      tableTop + 49
    );

    if (mh.statusLine) {
      ctx.fillStyle = '#EF4444';
      ctx.font = `700 9.5px ${fontFamily}`;
      ctx.fillText(
        fitTextWithEllipsis(ctx, mh.statusLine, maxTextW),
        cx,
        tableTop + 64
      );
    }
  });

  // Pass 1 for rows: row backgrounds & non-zero cell highlights
  for (let rIdx = 0; rIdx < layout.rows.length; rIdx++) {
    const row = layout.rows[rIdx];
    const rowY = tableTop + layout.tableHeaderHeight + rIdx * layout.rowHeight;
    if (rIdx % 2 === 1) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(padX, rowY, tableWidth, layout.rowHeight);
    }
    ctx.fillStyle = '#EFF6FF';
    for (let mIdx = 0; mIdx < row.values.length; mIdx++) {
      if (row.values[mIdx] > 0) {
        ctx.fillRect(colXs[4 + mIdx] + 1, rowY + 1, layout.memberColWidth - 2, layout.rowHeight - 2);
      }
    }
  }

  // Pass 2 for rows: batch all horizontal row dividers in one stroke
  if (layout.rows.length > 0) {
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let rIdx = 0; rIdx < layout.rows.length; rIdx++) {
      const rowY = tableTop + layout.tableHeaderHeight + rIdx * layout.rowHeight;
      ctx.moveTo(padX, rowY);
      ctx.lineTo(padX + tableWidth, rowY);
    }
    ctx.stroke();
  }

  // Pass 3 for rows: cell text
  ctx.textBaseline = 'middle';
  const offerTextMaxW = layout.offerColWidth - 20;
  for (let rIdx = 0; rIdx < layout.rows.length; rIdx++) {
    const row = layout.rows[rIdx];
    const rowMidY = tableTop + layout.tableHeaderHeight + rIdx * layout.rowHeight + layout.rowHeight / 2;

    // Offer Name
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 12px ${fontFamily}`;
    ctx.fillText(fitTextWithEllipsis(ctx, row.name, offerTextMaxW), colXs[0] + 12, rowMidY);

    // Hour
    ctx.textAlign = 'center';
    ctx.fillStyle = '#475569';
    ctx.font = `500 12px ${fontFamily}`;
    ctx.fillText(row.capHour, colXs[1] + layout.hourColWidth / 2, rowMidY);

    // Row Total CAP
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 12.5px ${fontFamily}`;
    ctx.fillText(String(row.rowTotal), colXs[2] + layout.totalColWidth / 2, rowMidY);

    // Points per CAP
    ctx.fillStyle = '#334155';
    ctx.font = `600 11.5px ${fontFamily}`;
    ctx.fillText(`${row.pointsPerCap} point`, colXs[3] + layout.pointsColWidth / 2, rowMidY);

    // Member cells
    for (let mIdx = 0; mIdx < row.values.length; mIdx++) {
      const qty = row.values[mIdx];
      const cx = colXs[4 + mIdx] + layout.memberColWidth / 2;
      if (qty > 0) {
        ctx.fillStyle = '#1D4ED8';
        ctx.font = `700 14px ${fontFamily}`;
        ctx.fillText(String(qty), cx, rowMidY);
      } else {
        ctx.fillStyle = '#CBD5E1';
        ctx.font = `400 12px ${fontFamily}`;
        ctx.fillText('–', cx, rowMidY);
      }
    }
  }

  // Summary row 1 (TỔNG CAP)
  const summaryY = tableTop + layout.tableHeaderHeight + rowsHeight;
  ctx.fillStyle = '#EFF6FF';
  ctx.fillRect(padX, summaryY, tableWidth, layout.summaryRowHeight);

  ctx.strokeStyle = '#BFDBFE';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, summaryY);
  ctx.lineTo(padX + tableWidth, summaryY);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1E3A8A';
  ctx.font = `700 12.5px ${fontFamily}`;
  ctx.fillText('Tổng cap', colXs[0] + 12, summaryY + layout.summaryRowHeight / 2);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 12px ${fontFamily}`;
  ctx.fillText('–', colXs[1] + layout.hourColWidth / 2, summaryY + layout.summaryRowHeight / 2);
  ctx.fillStyle = '#1E3A8A';
  ctx.font = `800 13.5px ${fontFamily}`;
  ctx.fillText(
    String(layout.grandTotalCap),
    colXs[2] + layout.totalColWidth / 2,
    summaryY + layout.summaryRowHeight / 2
  );
  ctx.fillStyle = '#64748B';
  ctx.font = `500 12px ${fontFamily}`;
  ctx.fillText('–', colXs[3] + layout.pointsColWidth / 2, summaryY + layout.summaryRowHeight / 2);

  layout.memberTotals.forEach((tot, mIdx) => {
    const cx = colXs[4 + mIdx] + layout.memberColWidth / 2;
    ctx.fillStyle = tot > 0 ? '#1E3A8A' : '#94A3B8';
    ctx.font = `700 13.5px ${fontFamily}`;
    ctx.fillText(String(tot), cx, summaryY + layout.summaryRowHeight / 2);
  });

  // Summary row 2 (TỔNG ĐIỂM)
  const pointsSummaryY = summaryY + layout.summaryRowHeight;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(padX, pointsSummaryY, tableWidth, layout.pointsSummaryRowHeight);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, pointsSummaryY);
  ctx.lineTo(padX + tableWidth, pointsSummaryY);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#334155';
  ctx.font = `700 12.5px ${fontFamily}`;
  ctx.fillText('TỔNG ĐIỂM', colXs[0] + 12, pointsSummaryY + layout.pointsSummaryRowHeight / 2);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#94A3B8';
  ctx.font = `500 12px ${fontFamily}`;
  ctx.fillText(
    '–',
    colXs[1] + layout.hourColWidth / 2,
    pointsSummaryY + layout.pointsSummaryRowHeight / 2
  );

  // Merge CAP + Điểm/CAP area visually on the TỔNG ĐIỂM row so grand total points never wrap/clip
  ctx.fillStyle = '#2563EB';
  ctx.font = `800 12.5px ${fontFamily}`;
  ctx.fillText(
    `${layout.grandTotalPoints.toLocaleString('vi-VN')} point`,
    colXs[2] + (layout.totalColWidth + layout.pointsColWidth) / 2,
    pointsSummaryY + layout.pointsSummaryRowHeight / 2
  );

  layout.memberPointTotals.forEach((ptTot, mIdx) => {
    const cx = colXs[4 + mIdx] + layout.memberColWidth / 2;
    ctx.fillStyle = ptTot > 0 ? '#2563EB' : '#94A3B8';
    ctx.font = `700 11.5px ${fontFamily}`;
    const label =
      layout.memberColWidth >= 86
        ? `${ptTot.toLocaleString('vi-VN')} point`
        : `${ptTot.toLocaleString('vi-VN')} pt`;
    ctx.fillText(
      fitTextWithEllipsis(ctx, label, layout.memberColWidth - 8),
      cx,
      pointsSummaryY + layout.pointsSummaryRowHeight / 2
    );
  });

  // Vertical column dividers batched in one path (skip divider between CAP and Điểm/CAP on TỔNG ĐIỂM row)
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < colXs.length - 1; i++) {
    const dividerBottom = i === 3 ? pointsSummaryY : tableTop + tableBodyHeight;
    ctx.moveTo(colXs[i], tableTop);
    ctx.lineTo(colXs[i], dividerBottom);
  }
  ctx.stroke();

  ctx.restore();

  // Outer border
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, padX, tableTop, tableWidth, tableBodyHeight, 10);
  ctx.stroke();

  // Subtle footer
  ctx.fillStyle = '#94A3B8';
  ctx.font = `500 11px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillText(
    'Cap Manager · Design by Trung Bảo',
    padX + tableWidth,
    tableTop + tableBodyHeight + layout.footerHeight / 2 + 2
  );

  return canvas;
}

function downscaleCanvas(sourceCanvas, targetWidth, targetHeight) {
  const scaled = document.createElement('canvas');
  scaled.width = Math.max(1, Math.round(targetWidth));
  scaled.height = Math.max(1, Math.round(targetHeight));
  const ctx = scaled.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, scaled.width, scaled.height);
  return scaled;
}

function canvasToBlobAsync(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    try {
      if (typeof canvas?.toBlob === 'function') {
        canvas.toBlob(
          (blob) => resolve(blob || null),
          mimeType,
          mimeType === 'image/jpeg' ? quality : undefined
        );
        return;
      }
      const dataUrl =
        mimeType === 'image/jpeg'
          ? canvas.toDataURL('image/jpeg', quality)
          : canvas.toDataURL('image/png');
      const b64 = extractBase64FromImageDataUrl(dataUrl);
      if (!b64) {
        resolve(null);
        return;
      }
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      resolve(new Blob([bytes], { type: mimeType }));
    } catch {
      resolve(null);
    }
  });
}

/**
 * Render the CAP & Points distribution table asynchronously as a binary Blob (PNG for compact
 * tables, fast high-DPI JPEG for dense/many-offer tables). Avoids base64 +33% payload overhead.
 */
export async function renderCapTableImageBlob(params, options = {}) {
  if (typeof document === 'undefined') return null;

  const maxBytes =
    Number.isFinite(Number(options?.maxBytes)) && Number(options.maxBytes) > 0
      ? Number(options.maxBytes)
      : 380_000;

  const layout = computeCapTableImageLayout(params);
  const plan = chooseOptimalRenderPlan(layout, options);
  const primaryCanvas = drawCapTableOnCanvas(layout, plan.scale);
  if (!primaryCanvas) return null;

  let blob = await canvasToBlobAsync(primaryCanvas, plan.mimeType, plan.quality);
  if (blob && blob.size <= maxBytes) {
    return blob;
  }

  // Fallback: downscale already-drawn canvas (no redundant table redraw) and encode compact JPEG
  const fallbackScale = Math.min(plan.scale, 1);
  const downCanvas =
    fallbackScale < plan.scale
      ? downscaleCanvas(
          primaryCanvas,
          layout.canvasWidth * fallbackScale,
          layout.canvasHeight * fallbackScale
        ) || primaryCanvas
      : primaryCanvas;

  const jpegMedium = await canvasToBlobAsync(downCanvas, 'image/jpeg', 0.84);
  if (jpegMedium && jpegMedium.size <= maxBytes) {
    return jpegMedium;
  }
  const jpegLight = await canvasToBlobAsync(downCanvas, 'image/jpeg', 0.72);
  return jpegLight || jpegMedium || blob || null;
}

/**
 * Render the CAP & Points distribution table onto a scaled HTML5 Canvas and return a clean base64 image payload.
 * Uses optimal single-pass PNG/JPEG strategy and canvas downscaling fallback instead of multi-pass full redraws.
 */
export function renderCapTablePngBase64(params, options = {}) {
  if (typeof document === 'undefined') return null;

  const maxBase64Length =
    Number.isFinite(Number(options?.maxBase64Length)) && Number(options.maxBase64Length) > 0
      ? Number(options.maxBase64Length)
      : 480_000;

  const layout = computeCapTableImageLayout(params);
  const plan = chooseOptimalRenderPlan(layout, options);
  const primaryCanvas = drawCapTableOnCanvas(layout, plan.scale);
  if (!primaryCanvas) return null;

  const encodeCanvas = (targetCanvas, mime, q) => {
    try {
      const dataUrl =
        mime === 'image/jpeg'
          ? targetCanvas.toDataURL('image/jpeg', q)
          : targetCanvas.toDataURL('image/png');
      return extractBase64FromImageDataUrl(dataUrl);
    } catch {
      return null;
    }
  };

  let b64 = encodeCanvas(primaryCanvas, plan.mimeType, plan.quality);
  if (b64 && b64.length <= maxBase64Length) {
    return b64;
  }

  // Fallback: downscale existing canvas once and encode compact JPEG
  const fallbackScale = Math.min(plan.scale, 1);
  const downCanvas =
    fallbackScale < plan.scale
      ? downscaleCanvas(
          primaryCanvas,
          layout.canvasWidth * fallbackScale,
          layout.canvasHeight * fallbackScale
        ) || primaryCanvas
      : primaryCanvas;

  const jpegMedium = encodeCanvas(downCanvas, 'image/jpeg', 0.84);
  if (jpegMedium && jpegMedium.length <= maxBase64Length) {
    return jpegMedium;
  }
  const jpegLight = encodeCanvas(downCanvas, 'image/jpeg', 0.72);
  return jpegLight || jpegMedium || b64 || null;
}

export function renderCapTableCompactFallbackBlob(params) {
  return renderCapTableImageBlob(params, {
    scale: 1,
    mimeType: 'image/jpeg',
    quality: 0.78,
    maxBytes: 180_000,
  });
}

/**
 * Render a lightweight compact JPEG fallback (~60-160 KB) for retrying after proxy/upload failures.
 */
export function renderCapTableCompactFallbackBase64(params) {
  return renderCapTablePngBase64(params, {
    scale: 1,
    mimeType: 'image/jpeg',
    quality: 0.78,
    maxBase64Length: 220_000,
  });
}
