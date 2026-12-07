/**
 * Reconciles incoming Firestore group snapshots with local optimistic edits
 * so in-flight Settings / Distribution / Member mutations do not flicker back
 * to stale server snapshots while a debounced write or PATCH is pending.
 */

function toIdSet(ids) {
  if (!ids) return new Set();
  if (ids instanceof Set) return ids;
  return new Set(Array.from(ids).filter(Boolean));
}

export function reconcileSyncedGroups(
  currentGroups,
  syncedGroups,
  pendingGroupIds,
  pendingCompletionGroupIds = null
) {
  const incoming = Array.isArray(syncedGroups) ? syncedGroups : [];
  if (!Array.isArray(currentGroups) || currentGroups.length === 0) {
    return incoming;
  }

  const pendingSet = toIdSet(pendingGroupIds);
  const pendingCompSet = toIdSet(pendingCompletionGroupIds);
  if (pendingSet.size === 0 && pendingCompSet.size === 0) {
    return incoming;
  }

  const localById = new Map(currentGroups.map((g) => [g.id, g]));

  return incoming.map((syncedGroup) => {
    const localGroup = localById.get(syncedGroup.id);
    if (!localGroup) return syncedGroup;

    const hasPendingGroupEdit = pendingSet.has(syncedGroup.id);
    const hasPendingCompletion = pendingCompSet.has(syncedGroup.id);
    if (!hasPendingGroupEdit && !hasPendingCompletion) {
      return syncedGroup;
    }

    if (hasPendingGroupEdit) {
      return {
        ...syncedGroup,
        name: localGroup.name,
        description: localGroup.description,
        leaderAccount: localGroup.leaderAccount,
        members: localGroup.members,
        campaigns: localGroup.campaigns,
        customFolders: localGroup.customFolders,
        matrix: localGroup.matrix,
        autoBackup: localGroup.autoBackup,
        dailyDrafts: localGroup.dailyDrafts,
        settings: localGroup.settings,
        completions: hasPendingCompletion ? localGroup.completions : syncedGroup.completions,
      };
    }

    return {
      ...syncedGroup,
      completions: localGroup.completions,
    };
  });
}
