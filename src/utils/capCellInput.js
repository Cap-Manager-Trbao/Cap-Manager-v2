/**
 * Pure numeric draft & commit helpers for CAP matrix cells.
 * Keeps typed drafts intact while editing (including empty '' and mobile IME)
 * and normalizes cleanly on commit/blur.
 */

const FULLWIDTH_DIGIT_RE = /[０-９]/g;

export function toHalfWidthDigits(rawValue) {
  return String(rawValue ?? '').replace(FULLWIDTH_DIGIT_RE, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
}

export function sanitizeCapDigits(rawValue, maxDigits = 4) {
  const digits = toHalfWidthDigits(rawValue).replace(/\D+/g, '');
  if (!digits) return '';
  return digits.slice(0, Math.max(1, maxDigits));
}

export function parseCommittedCapValue(rawValue, { min = 0, max = 999 } = {}) {
  const digits = sanitizeCapDigits(rawValue, 6);
  if (!digits) return min;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed)) return min;
  return Math.max(min, Math.min(max, parsed));
}

export function shouldSelectCellOnFocus(displayValue) {
  return String(displayValue ?? '').trim() === '0';
}

export function computeSteppedCapValue({
  currentPropValue = 0,
  rawDraftValue = '',
  isFocused = false,
  delta = 0,
  min = 0,
  max = 999,
}) {
  const safeMin = Math.floor(Number(min) || 0);
  const safeMax = Math.max(safeMin, Math.floor(Number(max) ?? 999));
  const clampedProp = Math.max(
    safeMin,
    Math.min(safeMax, Math.round(Number(currentPropValue) || 0))
  );
  const stepDelta = Math.trunc(Number(delta) || 0);
  const parsedDraft = parseCommittedCapValue(rawDraftValue, { min: safeMin, max: safeMax });
  const usedDirtyDraft = Boolean(isFocused && parsedDraft !== clampedProp);
  const base = usedDirtyDraft ? parsedDraft : clampedProp;
  const nextValue = Math.max(safeMin, Math.min(safeMax, base + stepDelta));
  return {
    nextValue,
    usedDirtyDraft,
  };
}

