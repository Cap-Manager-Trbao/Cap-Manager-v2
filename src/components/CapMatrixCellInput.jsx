import React, { useEffect, useRef, useState } from 'react';
import {
  parseCommittedCapValue,
  sanitizeCapDigits,
  shouldSelectCellOnFocus,
} from '../utils/capCellInput.js';

/**
 * Uncontrolled-while-focused numeric CAP cell editor.
 * Keeps typed/empty/IME drafts intact while editing and commits normalized integers
 * on blur, Enter, or unmount, eliminating Backspace "50" glitches and IME revert bugs.
 */
export default function CapMatrixCellInput({
  value = 0,
  min = 0,
  max = 999,
  onCommit,
  disabled = false,
  compact = false,
  className = '',
  ariaLabel,
}) {
  const inputRef = useRef(null);
  const isFocusedRef = useRef(false);
  const isComposingRef = useRef(false);
  const [draftValue, setDraftValue] = useState(() => String(value ?? 0));

  const latestRef = useRef({ value, min, max, onCommit, draftValue });
  latestRef.current = { value, min, max, onCommit, draftValue };

  useEffect(() => {
    if (!isFocusedRef.current) {
      setDraftValue(String(value ?? 0));
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (!isFocusedRef.current) return;
      const latest = latestRef.current;
      const rawDom = inputRef.current?.value;
      const committed = parseCommittedCapValue(
        rawDom !== undefined ? rawDom : latest.draftValue,
        { min: latest.min, max: latest.max }
      );
      if (committed !== Number(latest.value ?? 0)) {
        latest.onCommit?.(committed);
      }
    };
  }, []);

  const commitRawValue = (rawInput) => {
    const committed = parseCommittedCapValue(rawInput, { min, max });
    setDraftValue(String(committed));
    if (committed !== Number(value ?? 0)) {
      onCommit?.(committed);
    }
  };

  const handleFocus = (e) => {
    isFocusedRef.current = true;
    const currentStr = String(value ?? 0);
    setDraftValue(currentStr);
    if (shouldSelectCellOnFocus(currentStr)) {
      const target = e.currentTarget;
      requestAnimationFrame(() => {
        if (isFocusedRef.current && target?.isConnected) {
          try {
            target.select();
          } catch {
            // Ignore selection errors on unsupported mobile inputs
          }
        }
      });
    }
  };

  const handleChange = (e) => {
    const raw = e.target.value;
    if (isComposingRef.current) {
      setDraftValue(raw);
      return;
    }
    setDraftValue(sanitizeCapDigits(raw));
  };

  const handleCompositionStart = () => {
    isComposingRef.current = true;
  };

  const handleCompositionEnd = (e) => {
    isComposingRef.current = false;
    setDraftValue(sanitizeCapDigits(e.currentTarget.value));
  };

  const handleBlur = (e) => {
    isFocusedRef.current = false;
    isComposingRef.current = false;
    commitRawValue(e.currentTarget.value);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      isFocusedRef.current = false;
      isComposingRef.current = false;
      setDraftValue(String(value ?? 0));
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = parseCommittedCapValue(e.currentTarget.value, { min, max });
      const next = e.key === 'ArrowUp' ? Math.min(max, base + 1) : Math.max(min, base - 1);
      setDraftValue(String(next));
      if (next !== Number(value ?? 0)) {
        onCommit?.(next);
      }
    }
  };

  const numericDisplay = parseCommittedCapValue(draftValue || '0', { min, max });

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      disabled={disabled}
      value={draftValue}
      aria-label={ariaLabel}
      onFocus={handleFocus}
      onChange={handleChange}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      className={`cap-matrix-cell-native font-tabular text-center font-semibold rounded-md border transition-colors focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 disabled:cursor-not-allowed ${
        compact
          ? `w-10 h-7 text-sm px-1 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${
              numericDisplay > 0
                ? 'text-[#1D4ED8] dark:text-blue-400'
                : 'text-slate-500 dark:text-slate-400'
            }`
          : 'w-12 h-7 text-xs sm:text-sm px-1 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
      } ${className}`}
    />
  );
}
