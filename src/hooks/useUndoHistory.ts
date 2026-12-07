import { useCallback, useRef, useState } from 'react';

export interface UndoSnapshot {
  id: string;
  label: string;
  date: string;
  campaigns: Array<Record<string, unknown>>;
  masterCampaigns?: Array<Record<string, unknown>>;
  matrix: Record<string, Record<string, number>>;
  members: Array<Record<string, unknown>>;
  createdAtMs: number;
}

export type UndoStacksMap = Record<string, UndoSnapshot[]>;

const MAX_UNDO_PER_GROUP = 12;

export function pushSnapshotToStacks(
  stacks: UndoStacksMap,
  groupId: string,
  snapshot: Omit<UndoSnapshot, 'id' | 'createdAtMs'>,
  maxDepth = MAX_UNDO_PER_GROUP
): UndoStacksMap {
  if (!groupId || !snapshot) return stacks;
  const current = Array.isArray(stacks[groupId]) ? stacks[groupId] : [];
  const nextEntry: UndoSnapshot = {
    id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label: String(snapshot.label || 'Thao tác gần nhất'),
    date: String(snapshot.date || ''),
    campaigns: structuredClone(snapshot.campaigns || []),
    ...(Array.isArray(snapshot.masterCampaigns)
      ? { masterCampaigns: structuredClone(snapshot.masterCampaigns) }
      : {}),
    matrix: structuredClone(snapshot.matrix || {}),
    members: structuredClone(snapshot.members || []),
    createdAtMs: Date.now(),
  };
  const nextList = [nextEntry, ...current].slice(0, maxDepth);
  return {
    ...stacks,
    [groupId]: nextList,
  };
}

export function popSnapshotFromStacks(
  stacks: UndoStacksMap,
  groupId: string
): { snapshot: UndoSnapshot | null; nextStacks: UndoStacksMap } {
  if (!groupId) return { snapshot: null, nextStacks: stacks };
  const current = Array.isArray(stacks[groupId]) ? stacks[groupId] : [];
  if (current.length === 0) {
    return { snapshot: null, nextStacks: stacks };
  }
  const [snapshot, ...rest] = current;
  return {
    snapshot,
    nextStacks: {
      ...stacks,
      [groupId]: rest,
    },
  };
}

export function clearGroupFromStacks(stacks: UndoStacksMap, groupId: string): UndoStacksMap {
  if (!groupId || !stacks[groupId]) return stacks;
  const next = { ...stacks };
  delete next[groupId];
  return next;
}

export function useUndoHistory(maxDepth = MAX_UNDO_PER_GROUP) {
  const [stacks, setStacks] = useState<UndoStacksMap>({});
  const stacksRef = useRef<UndoStacksMap>({});

  const pushUndoSnapshot = useCallback(
    (groupId: string, snapshot: Omit<UndoSnapshot, 'id' | 'createdAtMs'>) => {
      if (!groupId) return;
      const next = pushSnapshotToStacks(stacksRef.current, groupId, snapshot, maxDepth);
      stacksRef.current = next;
      setStacks(next);
    },
    [maxDepth]
  );

  const popUndoSnapshot = useCallback((groupId: string): UndoSnapshot | null => {
    const res = popSnapshotFromStacks(stacksRef.current, groupId);
    stacksRef.current = res.nextStacks;
    setStacks(res.nextStacks);
    return res.snapshot;
  }, []);

  const peekUndoSnapshot = useCallback(
    (groupId: string): UndoSnapshot | null => {
      if (!groupId) return null;
      const list = stacks[groupId];
      return Array.isArray(list) && list.length > 0 ? list[0] : null;
    },
    [stacks]
  );

  const clearUndoForGroup = useCallback((groupId: string) => {
    const next = clearGroupFromStacks(stacksRef.current, groupId);
    stacksRef.current = next;
    setStacks(next);
  }, []);

  return {
    stacks,
    pushUndoSnapshot,
    popUndoSnapshot,
    peekUndoSnapshot,
    clearUndoForGroup,
  };
}
