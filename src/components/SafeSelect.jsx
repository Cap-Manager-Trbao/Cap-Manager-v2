import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Select } from 'antd';

const POPUP_INTERACTION_GRACE_MS = 650;
const OPEN_STABILIZE_GRACE_MS = 180;
const TOUCH_TAP_MOVE_THRESHOLD_PX = 10;

/**
 * Drop-in wrapper around Ant Design <Select> that prevents mobile/touch
 * blur-before-click races from collapsing dropdowns before an option can be
 * tapped, and ensures non-drag taps on options commit reliably.
 */
function SafeSelect({
  open: controlledOpen,
  onOpenChange,
  onDropdownVisibleChange,
  onChange,
  onSelect,
  popupRender,
  dropdownRender,
  styles,
  mode,
  transitionName = 'cap-select-dropdown',
  ...rest
}) {
  const isControlledOpen = controlledOpen !== undefined;
  const [innerOpen, setInnerOpen] = useState(false);
  const mergedOpen = isControlledOpen ? Boolean(controlledOpen) : innerOpen;
  const isMultiple = mode === 'multiple' || mode === 'tags';

  const popupRootRef = useRef(null);
  const triggerRootRef = useRef(null);
  const popupPointerUntilRef = useRef(0);
  const justOpenedUntilRef = useRef(0);
  const touchStartRef = useRef(null);
  const lastClickAtRef = useRef(0);
  const tapCommitTimerRef = useRef(null);

  const notifyOpenChange = onOpenChange || onDropdownVisibleChange;

  const markPopupInteraction = useCallback(() => {
    popupPointerUntilRef.current = Date.now() + POPUP_INTERACTION_GRACE_MS;
  }, []);

  useEffect(() => {
    return () => {
      if (tapCommitTimerRef.current) {
        clearTimeout(tapCommitTimerRef.current);
        tapCommitTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!mergedOpen || typeof document === 'undefined') return undefined;

    const handleOutsidePointerStart = (event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const inPopup = Boolean(popupRootRef.current?.contains(target));
      const inTrigger = Boolean(triggerRootRef.current?.contains(target));
      if (!inPopup && !inTrigger) {
        popupPointerUntilRef.current = 0;
        justOpenedUntilRef.current = 0;
        if (!isControlledOpen) {
          setInnerOpen(false);
        }
        notifyOpenChange?.(false);
      }
    };

    document.addEventListener('touchstart', handleOutsidePointerStart, true);
    document.addEventListener('pointerdown', handleOutsidePointerStart, true);
    return () => {
      document.removeEventListener('touchstart', handleOutsidePointerStart, true);
      document.removeEventListener('pointerdown', handleOutsidePointerStart, true);
    };
  }, [mergedOpen, isControlledOpen, notifyOpenChange]);

  const handleInternalOpenChange = useCallback(
    (nextOpen) => {
      const now = Date.now();
      if (!nextOpen && (now < popupPointerUntilRef.current || now < justOpenedUntilRef.current)) {
        return;
      }

      if (nextOpen) {
        justOpenedUntilRef.current = now + OPEN_STABILIZE_GRACE_MS;
      } else {
        popupPointerUntilRef.current = 0;
        justOpenedUntilRef.current = 0;
      }

      if (!isControlledOpen) {
        setInnerOpen(nextOpen);
      }
      notifyOpenChange?.(nextOpen);
    },
    [isControlledOpen, notifyOpenChange]
  );

  const closeAfterSingleSelection = useCallback(() => {
    popupPointerUntilRef.current = 0;
    justOpenedUntilRef.current = 0;
    if (!isMultiple) {
      if (!isControlledOpen) {
        setInnerOpen(false);
      }
      notifyOpenChange?.(false);
    }
  }, [isMultiple, isControlledOpen, notifyOpenChange]);

  const handleInternalSelect = useCallback(
    (...args) => {
      closeAfterSingleSelection();
      onSelect?.(...args);
    },
    [closeAfterSingleSelection, onSelect]
  );

  const handleInternalChange = useCallback(
    (...args) => {
      closeAfterSingleSelection();
      onChange?.(...args);
    },
    [closeAfterSingleSelection, onChange]
  );

  const basePopupRender = popupRender || dropdownRender;

  const wrappedPopupRender = useCallback(
    (menu) => {
    const renderedMenu = basePopupRender ? basePopupRender(menu) : menu;
    return (
      <div
        ref={popupRootRef}
        onMouseDownCapture={() => {
          markPopupInteraction();
        }}
        onPointerDownCapture={() => {
          markPopupInteraction();
        }}
        onTouchStartCapture={(e) => {
          markPopupInteraction();
          const touch = e.touches?.[0];
          if (touch) {
            touchStartRef.current = {
              x: touch.clientX,
              y: touch.clientY,
              moved: false,
            };
          }
        }}
        onTouchMoveCapture={(e) => {
          const start = touchStartRef.current;
          const touch = e.touches?.[0];
          if (!start || !touch) return;
          if (
            Math.hypot(touch.clientX - start.x, touch.clientY - start.y) >
            TOUCH_TAP_MOVE_THRESHOLD_PX
          ) {
            start.moved = true;
          }
        }}
        onTouchEndCapture={(e) => {
          const start = touchStartRef.current;
          touchStartRef.current = null;
          markPopupInteraction();
          if (!start || start.moved) return;

          const targetEl = e.target instanceof Element ? e.target : null;
          const optionEl = targetEl?.closest(
            '.ant-select-item-option:not(.ant-select-item-option-disabled)'
          );
          if (!optionEl) return;

          const touchEndTs = Date.now();
          if (tapCommitTimerRef.current) {
            clearTimeout(tapCommitTimerRef.current);
          }
          tapCommitTimerRef.current = setTimeout(() => {
            tapCommitTimerRef.current = null;
            if (lastClickAtRef.current >= touchEndTs) return;
            if (optionEl.isConnected) {
              optionEl.click();
            }
          }, 45);
        }}
        onClickCapture={() => {
          lastClickAtRef.current = Date.now();
        }}
        style={{ touchAction: 'manipulation' }}
      >
        {renderedMenu}
      </div>
    );
    },
    [basePopupRender, markPopupInteraction]
  );

  const mergedStyles = useMemo(() => {
    const userPopupRoot =
      typeof styles === 'object' && styles !== null && styles.popup && typeof styles.popup === 'object'
        ? styles.popup.root
        : undefined;
    return {
      ...(typeof styles === 'object' && styles !== null ? styles : {}),
      popup: {
        ...(typeof styles === 'object' && styles !== null && typeof styles.popup === 'object'
          ? styles.popup
          : {}),
        root: {
          zIndex: 1080,
          touchAction: 'manipulation',
          ...(userPopupRoot || {}),
        },
      },
    };
  }, [styles]);

  const { className: rootWrapperClassName, style: rootWrapperStyle, ...selectProps } = rest;
  const wrapperDisplayClass = rootWrapperClassName?.includes('w-full')
    ? 'block'
    : 'inline-block align-middle';

  return (
    <span
      ref={triggerRootRef}
      className={rootWrapperClassName ? `${wrapperDisplayClass} ${rootWrapperClassName}` : wrapperDisplayClass}
      style={rootWrapperStyle}
    >
      <Select
        {...selectProps}
        mode={mode}
        className="w-full"
        transitionName={transitionName}
        open={mergedOpen}
        onOpenChange={handleInternalOpenChange}
        onSelect={handleInternalSelect}
        onChange={handleInternalChange}
        popupRender={wrappedPopupRender}
        styles={mergedStyles}
      />
    </span>
  );
}

const MemoSafeSelect = memo(SafeSelect);
MemoSafeSelect.Option = Select.Option;
MemoSafeSelect.OptGroup = Select.OptGroup;

export default MemoSafeSelect;
