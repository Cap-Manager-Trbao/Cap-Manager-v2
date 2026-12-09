import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';
import {
  computeSteppedCapValue,
  parseCommittedCapValue,
  sanitizeCapDigits,
  shouldSelectCellOnFocus,
} from '../utils/capCellInput.js';

/**
 * Uncontrolled-while-focused numeric CAP cell editor with optional -1/+1 stepper.
 * Supports compact stacked up/down ('vertical') or side-by-side ('horizontal') controls,
 * prevents focus/blur races during rapid clicks, and commits normalized integers cleanly.
 */
export default function CapMatrixCellInput({
  value = 0,
  min = 0,
  max = 999,
  onCommit,
  onStep = null,
  showStepper = false,
  stepperLayout = 'horizontal',
  disabled = false,
  compact = false,
  className = '',
  ariaLabel,
  decrementAriaLabel,
  incrementAriaLabel,
}) {
  const inputRef = useRef(null);
  const isFocusedRef = useRef(false);
  const isComposingRef = useRef(false);
  const [draftValue, setDraftValue] = useState(() => String(value ?? 0));

  const latestRef = useRef({ value, min, max, onCommit, onStep, draftValue });
  latestRef.current = { value, min, max, onCommit, onStep, draftValue };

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

  const handleStepClick = (delta) => {
    if (disabled) return;
    const latest = latestRef.current;
    const rawDom = inputRef.current?.value;
    const { nextValue, usedDirtyDraft } = computeSteppedCapValue({
      currentPropValue: latest.value,
      rawDraftValue: rawDom !== undefined ? rawDom : latest.draftValue,
      isFocused: isFocusedRef.current,
      delta,
      min: latest.min,
      max: latest.max,
    });

    if (usedDirtyDraft) {
      setDraftValue(String(nextValue));
      latest.onCommit?.(nextValue);
      return;
    }

    if (typeof latest.onStep === 'function') {
      const stepped = latest.onStep(delta);
      const syncedDisplay =
        typeof stepped === 'number' && Number.isFinite(stepped) ? stepped : nextValue;
      setDraftValue(String(syncedDisplay));
      return;
    }

    setDraftValue(String(nextValue));
    if (nextValue !== Number(latest.value ?? 0)) {
      latest.onCommit?.(nextValue);
    }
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
      handleStepClick(e.key === 'ArrowUp' ? 1 : -1);
    }
  };

  const numericDisplay = parseCommittedCapValue(draftValue || '0', { min, max });
  const isVerticalStepper = showStepper && stepperLayout === 'vertical';

  const inputElement = (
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
      className={
        isVerticalStepper
          ? `cap-matrix-cell-native font-tabular text-center font-semibold w-9 h-7 text-xs px-0.5 bg-transparent focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
              numericDisplay > 0
                ? 'text-[#1D4ED8] dark:text-blue-400 font-bold'
                : 'text-slate-600 dark:text-slate-400'
            } ${className}`
          : `cap-matrix-cell-native font-tabular text-center font-semibold rounded-md border transition-colors focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 disabled:cursor-not-allowed ${
              compact
                ? `w-10 h-7 text-sm px-1 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ${
                    numericDisplay > 0
                      ? 'text-[#1D4ED8] dark:text-blue-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`
                : 'w-12 h-7 text-xs sm:text-sm px-1 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
            } ${className}`
      }
    />
  );

  if (!showStepper) {
    return inputElement;
  }

  if (isVerticalStepper) {
    return (
      <div className="inline-flex items-stretch h-7 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 overflow-hidden focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-blue-500/20 transition-colors">
        {inputElement}
        <div className="flex flex-col w-[18px] border-l border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 divide-y divide-slate-200 dark:divide-slate-700 shrink-0">
          <button
            type="button"
            disabled={disabled || numericDisplay >= max}
            aria-label={incrementAriaLabel || `Tăng 1 ${ariaLabel || 'cap'}`}
            title="Tăng 1 cap"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleStepClick(1)}
            className="flex-1 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-blue-50 hover:text-[#2563EB] dark:hover:bg-slate-700 dark:hover:text-blue-400 active:bg-blue-100 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronUp className="w-3 h-3 stroke-[2.25]" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={disabled || numericDisplay <= min}
            aria-label={decrementAriaLabel || `Giảm 1 ${ariaLabel || 'cap'}`}
            title="Giảm 1 cap"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleStepClick(-1)}
            className="flex-1 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-blue-50 hover:text-[#2563EB] dark:hover:bg-slate-700 dark:hover:text-blue-400 active:bg-blue-100 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronDown className="w-3 h-3 stroke-[2.25]" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  const btnSizeClass = compact ? 'w-7 h-7' : 'w-6 h-6';
  const iconSizeClass = compact ? 'w-3.5 h-3.5' : 'w-3 h-3';

  return (
    <div className="inline-flex items-center gap-0.5">
      <button
        type="button"
        disabled={disabled || numericDisplay <= min}
        aria-label={decrementAriaLabel || `Giảm 1 ${ariaLabel || 'cap'}`}
        title="Giảm 1 cap"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => handleStepClick(-1)}
        className={`${btnSizeClass} rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 active:scale-95 flex items-center justify-center text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0`}
      >
        <Minus className={iconSizeClass} aria-hidden="true" />
      </button>
      {inputElement}
      <button
        type="button"
        disabled={disabled || numericDisplay >= max}
        aria-label={incrementAriaLabel || `Tăng 1 ${ariaLabel || 'cap'}`}
        title="Tăng 1 cap"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => handleStepClick(1)}
        className={`${btnSizeClass} rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 active:scale-95 flex items-center justify-center text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0`}
      >
        <Plus className={iconSizeClass} aria-hidden="true" />
      </button>
    </div>
  );
}

