import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase.js';
import {
  DEFAULT_MEMBERS,
  STORAGE_KEYS,
  createDefaultGroup1,
} from '../data/defaultData.js';
import { createEmptyMatrix, normalizeMatrix } from './capAlgorithm.js';
import { sanitizeCustomFolders } from './offerGrouping.js';
import { hashPassword } from './passwordCrypto.js';
import { loadFromStorage } from './storage.js';
import { sanitizeDailyDraftsMap } from './dailyDrafts.js';
import {
  buildGroupFirestorePayloadWithTimestamp,
  buildHistoryRecordPayloadWithTimestamp,
  sanitizeCampaigns,
  sanitizeCompletions,
  sanitizeDateString,
  sanitizeId,
  sanitizeMatrix,
  sanitizeMembers,
  sanitizeSettings,
  sanitizeShiftArray,
  sanitizeShiftSchedule,
} from './groupSanitizers.js';

export {
  sanitizeCampaigns,
  sanitizeCompletions,
  sanitizeMatrix,
  sanitizeMembers,
  sanitizeSettings,
};

export function buildGroupFirestorePayload(groupObj, isCreate = false) {
  return buildGroupFirestorePayloadWithTimestamp(groupObj, isCreate, serverTimestamp());
}

const RETRYABLE_FIRESTORE_CODES = new Set(['aborted', 'unavailable', 'deadline-exceeded']);
const groupWriteQueues = new Map();

function enqueueGroupWrite(groupId, taskFn) {
  const key = String(groupId || 'default');
  const prev = groupWriteQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => undefined).then(() => taskFn());
  const cleanup = next.finally(() => {
    if (groupWriteQueues.get(key) === cleanup) {
      groupWriteQueues.delete(key);
    }
  });
  groupWriteQueues.set(key, cleanup);
  return next;
}

function isRetryableFirestoreError(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('quota exceeded')) return false;
  return RETRYABLE_FIRESTORE_CODES.has(code);
}

async function withFirestoreRetry(fn, maxAttempts = 3) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isRetryableFirestoreError(err)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 80 * attempt));
    }
  }
  throw lastErr;
}

function mapGroupDoc(docSnap) {
  const data = docSnap.data();
  const members = sanitizeMembers(data.members);
  const campaigns = sanitizeCampaigns(data.campaigns);
  const matrix = normalizeMatrix(data.matrix, campaigns, members);
  const autoBackup = data.autoBackup ? normalizeMatrix(data.autoBackup, campaigns, members) : matrix;

  return {
    id: data.id || docSnap.id,
    name: data.name || 'Nhóm 1',
    description: data.description || '',
    leaderAccount: {
      username: data.leaderUsername || '',
      displayName: data.leaderDisplayName || 'Leader',
    },
    members,
    campaigns,
    customFolders: sanitizeCustomFolders(data.customFolders),
    matrix,
    autoBackup,
    completions: sanitizeCompletions(data.completions),
    dailyDrafts: sanitizeDailyDraftsMap(data.dailyDrafts, members),
    settings: sanitizeSettings(data.settings),
    createdAtMs: data.createdAt?.toMillis?.() || 0,
    updatedAtMs: data.updatedAt?.toMillis?.() || 0,
  };
}

/**
 * Seed default Group 1 (or migrate any pre-existing local groups) if Firestore `groups` is empty.
 */
export async function seedInitialGroupsIfEmpty() {
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'groups'), where('visibility', '==', 'shared'))
    );
    if (!existingSnap.empty) {
      return;
    }

    const legacyGroups = loadFromStorage(STORAGE_KEYS.GROUPS, null);
    let groupsToSeed = [];

    if (Array.isArray(legacyGroups) && legacyGroups.length > 0) {
      groupsToSeed = legacyGroups;
    } else {
      const initialMatrix = createEmptyMatrix([], DEFAULT_MEMBERS);
      groupsToSeed = [createDefaultGroup1(initialMatrix)];
    }

    for (const rawGroup of groupsToSeed) {
      const groupId = sanitizeId(rawGroup.id, 'group');
      const groupRef = doc(db, 'groups', groupId);
      const credRef = doc(db, 'groupCredentials', groupId);

      const groupPayload = buildGroupFirestorePayload({ ...rawGroup, id: groupId }, true);
      const rawPwd = rawGroup.leaderAccount?.password || '123456';
      const { salt, passwordHash } = await hashPassword(rawPwd);
      const credPayload = {
        groupId,
        username: groupPayload.leaderUsername,
        displayName: groupPayload.leaderDisplayName,
        salt,
        passwordHash,
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(groupRef, groupPayload);
      batch.set(credRef, credPayload);
      await batch.commit();

      if (Array.isArray(rawGroup.history) && rawGroup.history.length > 0) {
        for (const h of rawGroup.history.slice(0, 30)) {
          const histPayload = buildHistoryRecordPayloadWithTimestamp(
            groupId,
            h,
            serverTimestamp()
          );
          const hBatch = writeBatch(db);
          hBatch.set(doc(db, 'groups', groupId, 'history', histPayload.id), histPayload);
          await hBatch.commit();
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'groups');
  }
}

function normalizeGroupSignatureValue(val) {
  if (val && typeof val.toMillis === 'function') {
    return val.toMillis();
  }
  return val;
}

function buildGroupSnapshotSignature(data) {
  try {
    return JSON.stringify(data, (_k, v) => normalizeGroupSignatureValue(v));
  } catch {
    return '';
  }
}

export function subscribeGroups(onGroups, onError) {
  const path = 'groups';
  const q = query(collection(db, path), where('visibility', '==', 'shared'));
  const mappedCache = new Map();

  return onSnapshot(
    q,
    (snapshot) => {
      const activeIds = new Set();
      const list = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        const sig = buildGroupSnapshotSignature(data);
        const docId = data.id || docSnap.id;
        activeIds.add(docId);

        const cached = mappedCache.get(docId);
        if (cached && sig && cached.sig === sig) {
          return cached.mapped;
        }
        const mapped = mapGroupDoc(docSnap);
        if (sig) {
          mappedCache.set(docId, { sig, mapped });
        }
        return mapped;
      });
      for (const cachedId of mappedCache.keys()) {
        if (!activeIds.has(cachedId)) {
          mappedCache.delete(cachedId);
        }
      }
      list.sort((a, b) => {
        if (a.id === 'group-1') return -1;
        if (b.id === 'group-1') return 1;
        return (a.createdAtMs || 0) - (b.createdAtMs || 0);
      });
      onGroups(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped);
      }
    }
  );
}

export function subscribeGroupHistory(groupId, onHistory, onError) {
  if (!groupId) {
    onHistory([]);
    return () => {};
  }
  const path = `groups/${groupId}/history`;
  const q = query(collection(db, 'groups', groupId, 'history'), where('groupId', '==', groupId));
  return onSnapshot(
    q,
    (snapshot) => {
      const records = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          ...data,
          id: data.id || d.id,
        };
      });
      records.sort((a, b) => String(b.savedAt || b.date || '').localeCompare(String(a.savedAt || a.date || '')));
      onHistory(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) onError(wrapped);
      }
    }
  );
}

export async function toggleCapCompletionInFirestore(
  groupId,
  dateStr,
  offerId,
  memberId,
  isCompleted
) {
  const cleanId = sanitizeId(groupId, 'group');
  const path = `groups/${cleanId}`;
  const cleanDate = sanitizeDateString(dateStr);
  try {
    await enqueueGroupWrite(cleanId, () =>
      withFirestoreRetry(async () => {
        await runTransaction(db, async (tx) => {
          const groupRef = doc(db, 'groups', cleanId);
          const snap = await tx.get(groupRef);
          if (!snap.exists()) return;
          const current = sanitizeCompletions(snap.data().completions);
          const nextDateMap = { ...(current[cleanDate] || {}) };
          const nextOfferMap = { ...(nextDateMap[offerId] || {}) };

          if (isCompleted) {
            nextOfferMap[memberId] = true;
          } else {
            delete nextOfferMap[memberId];
          }

          if (Object.keys(nextOfferMap).length > 0) {
            nextDateMap[offerId] = nextOfferMap;
          } else {
            delete nextDateMap[offerId];
          }

          if (Object.keys(nextDateMap).length > 0) {
            current[cleanDate] = nextDateMap;
          } else {
            delete current[cleanDate];
          }

          tx.update(groupRef, {
            completions: sanitizeCompletions(current),
            updatedAt: serverTimestamp(),
          });
        });
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateMemberDateShiftsInFirestore(groupId, memberId, dateStr, nextShifts) {
  return updateMemberMultiDateShiftsInFirestore(groupId, memberId, { [dateStr]: nextShifts });
}

export async function updateMemberMultiDateShiftsInFirestore(groupId, memberId, dateShiftsMap) {
  const cleanId = sanitizeId(groupId, 'group');
  const path = `groups/${cleanId}`;
  const todayStr = sanitizeDateString();
  const entries = Object.entries(dateShiftsMap || {}).filter(([d]) =>
    /^\d{4}-\d{2}-\d{2}$/.test(String(d || '').trim())
  );
  if (entries.length === 0) return;

  try {
    await enqueueGroupWrite(cleanId, () =>
      withFirestoreRetry(async () => {
        await runTransaction(db, async (tx) => {
          const groupRef = doc(db, 'groups', cleanId);
          const snap = await tx.get(groupRef);
          if (!snap.exists()) return;
          const data = snap.data();
          const updatedMembers = sanitizeMembers(data.members).map((m) => {
            if (m.id !== memberId) return m;
            const nextSchedule = { ...(m.shiftSchedule || {}) };
            let nextDefaultShifts = m.shifts;

            for (const [dateStr, shifts] of entries) {
              const cleanShifts = sanitizeShiftArray(shifts, true);
              nextSchedule[dateStr] = cleanShifts;
              if (dateStr === todayStr && cleanShifts.length > 0) {
                nextDefaultShifts = cleanShifts;
              }
            }

            return {
              ...m,
              shiftSchedule: sanitizeShiftSchedule(nextSchedule),
              shifts: nextDefaultShifts,
            };
          });

          tx.update(groupRef, {
            members: updatedMembers,
            updatedAt: serverTimestamp(),
          });
        });
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
