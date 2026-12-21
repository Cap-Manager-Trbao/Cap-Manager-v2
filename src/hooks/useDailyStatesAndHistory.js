import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_HISTORY_LIMIT,
  HISTORY_PAGE_STEP,
  toggleCompletionInDateMap,
} from '../utils/dailyStateHelpers.js';
import { sortHistoryRecordsDesc } from '../utils/historyHelpers.js';
import {
  fetchSavedHistoryForDate,
  subscribeGroupDailyState,
  subscribeGroupHistory,
} from '../utils/firestoreService.js';

const EMPTY_OBJ = Object.freeze({});
const EMPTY_ARR = Object.freeze([]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function useDailyStatesAndHistory({
  activeGroupId = '',
  dashboardDate = '',
  distributionDate = '',
  onSyncError,
}) {
  const [historyLimit, setHistoryLimit] = useState(DEFAULT_HISTORY_LIMIT);
  const [rawHistory, setRawHistory] = useState(EMPTY_ARR);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [fallbackHistoryByGroup, setFallbackHistoryByGroup] = useState(EMPTY_OBJ);
  const [dailyStatesByGroup, setDailyStatesByGroup] = useState(EMPTY_OBJ);
  const fetchedDateKeysRef = useRef(new Set());
  const onSyncErrorRef = useRef(onSyncError);
  onSyncErrorRef.current = onSyncError;

  useEffect(() => {
    setHistoryLimit(DEFAULT_HISTORY_LIMIT);
    setHasMoreHistory(false);
    if (!activeGroupId) {
      setRawHistory(EMPTY_ARR);
    }
  }, [activeGroupId]);

  useEffect(() => {
    if (!activeGroupId) {
      setRawHistory(EMPTY_ARR);
      setHasMoreHistory(false);
      return () => {};
    }
    let active = true;
    const unsub = subscribeGroupHistory(
      activeGroupId,
      (records, meta) => {
        if (!active) return;
        setRawHistory(Array.isArray(records) ? records : EMPTY_ARR);
        setHasMoreHistory(Boolean(meta?.hasMore));
      },
      (err) => {
        if (!active) return;
        if (onSyncErrorRef.current) onSyncErrorRef.current(err);
      },
      { limitCount: historyLimit }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [activeGroupId, historyLimit]);

  const activeWatchDates = useMemo(() => {
    const unique = new Set();
    if (ISO_DATE_RE.test(dashboardDate)) unique.add(dashboardDate);
    if (ISO_DATE_RE.test(distributionDate)) unique.add(distributionDate);
    return Array.from(unique).sort();
  }, [dashboardDate, distributionDate]);

  useEffect(() => {
    if (!activeGroupId || activeWatchDates.length === 0) return () => {};
    let active = true;
    const unsubs = activeWatchDates.map((dateStr) =>
      subscribeGroupDailyState(
        activeGroupId,
        dateStr,
        (dailyState) => {
          if (!active) return;
          setDailyStatesByGroup((prev) => {
            const prevGroup = prev[activeGroupId] || EMPTY_OBJ;
            if (!dailyState) {
              if (!Object.prototype.hasOwnProperty.call(prevGroup, dateStr)) return prev;
              const nextGroup = { ...prevGroup };
              delete nextGroup[dateStr];
              return { ...prev, [activeGroupId]: nextGroup };
            }
            return {
              ...prev,
              [activeGroupId]: {
                ...prevGroup,
                [dateStr]: dailyState,
              },
            };
          });
        },
        (err) => {
          if (!active) return;
          if (onSyncErrorRef.current) onSyncErrorRef.current(err);
        }
      )
    );
    return () => {
      active = false;
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [activeGroupId, activeWatchDates]);

  // On-demand fallback fetch when user inspects a date older than the latest 15 history items
  useEffect(() => {
    if (!activeGroupId || activeWatchDates.length === 0) return;
    let active = true;
    const presentDates = new Set(rawHistory.map((r) => r?.date).filter(Boolean));
    for (const dateStr of activeWatchDates) {
      if (presentDates.has(dateStr)) continue;
      const cacheKey = `${activeGroupId}:${dateStr}`;
      if (fetchedDateKeysRef.current.has(cacheKey)) continue;
      fetchedDateKeysRef.current.add(cacheKey);
      void fetchSavedHistoryForDate(activeGroupId, dateStr).then((record) => {
        if (!active || !record) return;
        setFallbackHistoryByGroup((prev) => ({
          ...prev,
          [activeGroupId]: {
            ...(prev[activeGroupId] || EMPTY_OBJ),
            [dateStr]: record,
          },
        }));
      });
    }
    return () => {
      active = false;
    };
  }, [activeGroupId, activeWatchDates, rawHistory]);

  const history = useMemo(() => {
    if (!activeGroupId) return EMPTY_ARR;
    const extraMap = fallbackHistoryByGroup[activeGroupId];
    if (!extraMap) return rawHistory;
    const seenIds = new Set(rawHistory.map((r) => r?.id).filter(Boolean));
    const merged = [...rawHistory];
    for (const rec of Object.values(extraMap)) {
      if (rec && rec.id && !seenIds.has(rec.id)) {
        seenIds.add(rec.id);
        merged.push(rec);
      }
    }
    return merged.length === rawHistory.length ? rawHistory : sortHistoryRecordsDesc(merged);
  }, [activeGroupId, rawHistory, fallbackHistoryByGroup]);

  const activeDailyStatesByDate = useMemo(
    () => (activeGroupId ? dailyStatesByGroup[activeGroupId] || EMPTY_OBJ : EMPTY_OBJ),
    [activeGroupId, dailyStatesByGroup]
  );

  const handleLoadMoreHistory = useCallback(() => {
    setHistoryLimit((prev) => prev + HISTORY_PAGE_STEP);
  }, []);

  const applyOptimisticDailyCompletion = useCallback(
    (groupId, dateStr, offerId, memberId, nextDone) => {
      if (!groupId || !ISO_DATE_RE.test(dateStr)) return;
      setDailyStatesByGroup((prev) => {
        const prevGroup = prev[groupId] || EMPTY_OBJ;
        const existingDs = prevGroup[dateStr];
        if (!existingDs) return prev;
        return {
          ...prev,
          [groupId]: {
            ...prevGroup,
            [dateStr]: {
              ...existingDs,
              completions: toggleCompletionInDateMap(
                existingDs.completions,
                offerId,
                memberId,
                nextDone
              ),
              hasExplicitCompletions: true,
            },
          },
        };
      });
    },
    []
  );

  const rollbackOptimisticDailyCompletion = useCallback((groupId, dateStr, prevCompletionsMap) => {
    if (!groupId || !ISO_DATE_RE.test(dateStr)) return;
    setDailyStatesByGroup((prev) => {
      const prevGroup = prev[groupId] || EMPTY_OBJ;
      const existingDs = prevGroup[dateStr];
      if (!existingDs) return prev;
      return {
        ...prev,
        [groupId]: {
          ...prevGroup,
          [dateStr]: {
            ...existingDs,
            completions: prevCompletionsMap?.[dateStr] || {},
          },
        },
      };
    });
  }, []);

  const lookupHistoryForDate = useCallback(
    async (dateStr) => {
      if (!activeGroupId || !ISO_DATE_RE.test(String(dateStr || ''))) return null;
      const inRaw = rawHistory.find((r) => r?.date === dateStr);
      if (inRaw) return inRaw;
      const inFallback = fallbackHistoryByGroup[activeGroupId]?.[dateStr];
      if (inFallback) return inFallback;
      const cacheKey = `${activeGroupId}:${dateStr}`;
      fetchedDateKeysRef.current.add(cacheKey);
      const record = await fetchSavedHistoryForDate(activeGroupId, dateStr);
      if (record) {
        setFallbackHistoryByGroup((prev) => ({
          ...prev,
          [activeGroupId]: {
            ...(prev[activeGroupId] || EMPTY_OBJ),
            [dateStr]: record,
          },
        }));
      }
      return record || null;
    },
    [activeGroupId, rawHistory, fallbackHistoryByGroup]
  );

  return {
    history,
    historyLimit,
    hasMoreHistory,
    onLoadMoreHistory: handleLoadMoreHistory,
    lookupHistoryForDate,
    activeDailyStatesByDate,
    applyOptimisticDailyCompletion,
    rollbackOptimisticDailyCompletion,
  };
}
