import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase.js';
import {
  DEFAULT_MEMBERS,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  createDefaultGroup1,
} from '../data/defaultData.js';
import {
  createEmptyMatrix,
  getOfferOpenHour,
  normalizeMatrix,
  sortOffersByPointsDesc,
} from './capAlgorithm.js';
import { sanitizeCustomFolders, sanitizeFolderGroupName } from './offerGrouping.js';
import { hashPassword, verifyPassword } from './passwordCrypto.js';
import { getTodayDateString, loadFromStorage } from './storage.js';
import {
  DEFAULT_PUBLIC_APP_URL,
  sanitizePublicAppUrl,
  sanitizeTelegramTemplates,
} from './telegramMessages.js';
import { normalizeTelegramUsername } from './telegramCommands.js';
import { applyCapTransferToState } from './aiHelpers.js';
import { sanitizeDailyDraftsMap } from './dailyDrafts.js';

const VALID_SHIFT_CODES = new Set(['ca1', 'ca2', 'ca3']);
const MAX_SHIFT_SCHEDULE_DAYS = 150;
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

function sanitizeDateString(raw, fallback = null) {
  const clean = String(raw || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  return fallback || getTodayDateString();
}

function sanitizeId(raw, fallbackPrefix = 'id') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return clean || `${fallbackPrefix}-${Date.now().toString(36)}`;
}

function sanitizeUsername(raw) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 64);
  return clean.length >= 3 ? clean : `${clean}user`.slice(0, 64);
}

function sanitizeTimeHHMM(raw) {
  const clean = String(raw || '').trim().slice(0, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(clean) ? clean : '';
}

function sanitizeSettings(raw) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  const rawChatId = String(merged.telegramChatId || '').trim().slice(0, 64);
  const validChatId =
    !rawChatId || /^-?\d{5,20}$/.test(rawChatId) || /^@[a-zA-Z0-9_]{5,32}$/.test(rawChatId)
      ? rawChatId
      : '';
  return {
    leaderPriority: ['normal', 'low', 'medium', 'high'].includes(merged.leaderPriority)
      ? merged.leaderPriority
      : 'normal',
    newMemberMode: ['less', 'normal'].includes(merged.newMemberMode)
      ? merged.newMemberMode
      : 'normal',
    capBalanceLevel: ['high', 'medium'].includes(merged.capBalanceLevel)
      ? merged.capBalanceLevel
      : 'high',
    pointBalanceLevel: ['high', 'medium'].includes(merged.pointBalanceLevel)
      ? merged.pointBalanceLevel
      : 'high',
    useShiftMatching: merged.useShiftMatching !== false,
    useRolloverFairness: Boolean(merged.useRolloverFairness),
    optimizationTrials: Math.min(100, Math.max(1, Math.round(Number(merged.optimizationTrials) || 15))),
    autoSaveHistoryOnDistribute: Boolean(merged.autoSaveHistoryOnDistribute),
    telegramEnabled: Boolean(merged.telegramEnabled),
    telegramChatId: validChatId,
    telegramShiftReminderEnabled: false,
    telegramShiftReminderTime: '',
    telegramInteractiveEnabled: false,
    telegramDeadlineReminderTime: sanitizeTimeHHMM(merged.telegramDeadlineReminderTime),
    telegramDailySummaryTime: sanitizeTimeHHMM(merged.telegramDailySummaryTime),
    publicAppUrl: sanitizePublicAppUrl(merged.publicAppUrl) || DEFAULT_PUBLIC_APP_URL,
    aiButlerEnabled: false,
    telegramTemplates: sanitizeTelegramTemplates(merged.telegramTemplates),
  };
}

function sanitizeShiftArray(raw, allowEmpty = false) {
  const list = Array.isArray(raw)
    ? Array.from(new Set(raw.filter((s) => VALID_SHIFT_CODES.has(s)))).slice(0, 5)
    : [];
  if (list.length > 0 || allowEmpty) return list;
  return ['ca1', 'ca2', 'ca3'];
}

function sanitizeShiftSchedule(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const validDates = Object.keys(raw)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, MAX_SHIFT_SCHEDULE_DAYS);
  const out = {};
  for (const d of validDates) {
    if (Array.isArray(raw[d])) {
      out[d] = sanitizeShiftArray(raw[d], true);
    }
  }
  return out;
}

export function sanitizeMembers(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 100).map((m, idx) => {
    const cleanName = String(m?.name || '').trim().slice(0, 100) || `Thành viên ${idx + 1}`;
    const clean = {
      id: sanitizeId(m?.id, `mem-${idx + 1}`),
      name: cleanName,
      isLeader: Boolean(m?.isLeader),
      isNew: Boolean(m?.isNew),
      active: m?.active !== false,
      priority: ['low', 'normal', 'high'].includes(m?.priority) ? m.priority : 'normal',
      shifts: sanitizeShiftArray(m?.shifts, false),
      shiftSchedule: sanitizeShiftSchedule(m?.shiftSchedule),
    };
    const tgUsername = normalizeTelegramUsername(m?.telegramUsername);
    if (tgUsername) {
      clean.telegramUsername = tgUsername;
    }
    const tgUserId = String(m?.telegramUserId || '').trim().slice(0, 32);
    if (tgUserId) {
      clean.telegramUserId = tgUserId;
    }
    return clean;
  });
}

export function sanitizeCampaigns(list) {
  if (!Array.isArray(list)) return [];
  return sortOffersByPointsDesc(list)
    .slice(0, 200)
    .map((c, idx) => {
      const folderGroup = sanitizeFolderGroupName(c?.folderGroup);
      const rawTotalCap = Number(c?.totalCap);
      const rawPoints = Number(c?.pointsPerCap);
      return {
        id: sanitizeId(c?.id, `offer-${idx + 1}`),
        code: String(c?.code || '').trim().slice(0, 50) || `OF-${idx + 1}`,
        name: String(c?.name || '').trim().slice(0, 200) || `Offer ${idx + 1}`,
        totalCap: Math.max(0, Math.min(10000, Math.round(Number.isFinite(rawTotalCap) ? rawTotalCap : 0))),
        pointsPerCap: Math.max(0, Math.min(100000, Math.round(Number.isFinite(rawPoints) ? rawPoints : 0))),
        openHour: String(c?.openHour || getOfferOpenHour(c)).trim().slice(0, 20) || 'Cả ngày',
        capHour: String(c?.capHour || '').trim().slice(0, 20) || '10h',
        timeWindow: String(c?.timeWindow || '').trim().slice(0, 80) || 'Cả ngày',
        note: String(c?.note || '').trim().slice(0, 300),
        condition: String(c?.condition || '').trim().slice(0, 150) || 'Tất cả thành viên',
        eligibilityType: ['all', 'exclude_new', 'custom'].includes(c?.eligibilityType)
          ? c.eligibilityType
          : 'all',
        eligibleMemberIds: Array.isArray(c?.eligibleMemberIds)
          ? c.eligibleMemberIds.slice(0, 100).map((id) => String(id))
          : [],
        hidden: Boolean(c?.hidden),
        ...(folderGroup ? { folderGroup } : {}),
      };
    });
}

export function sanitizeMatrix(matrix, campaigns, members) {
  const normalized = normalizeMatrix(matrix, campaigns, members);
  const out = {};
  for (const camp of campaigns.slice(0, 200)) {
    out[camp.id] = {};
    for (const mem of members.slice(0, 100)) {
      const val = Number(normalized?.[camp.id]?.[mem.id]);
      out[camp.id][mem.id] = Math.max(0, Math.min(10000, Math.floor(Number.isFinite(val) ? val : 0)));
    }
  }
  return out;
}

function sanitizeCompletions(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  const validDates = Object.keys(raw)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 14);

  for (const dateStr of validDates) {
    const dateMap = raw[dateStr];
    if (!dateMap || typeof dateMap !== 'object') continue;
    const cleanDateMap = {};
    for (const offerId of Object.keys(dateMap).slice(0, 200)) {
      const memMap = dateMap[offerId];
      if (!memMap || typeof memMap !== 'object') continue;
      const cleanMemMap = {};
      for (const memId of Object.keys(memMap).slice(0, 100)) {
        if (memMap[memId] === true) {
          cleanMemMap[memId] = true;
        }
      }
      if (Object.keys(cleanMemMap).length > 0) {
        cleanDateMap[offerId] = cleanMemMap;
      }
    }
    if (Object.keys(cleanDateMap).length > 0) {
      out[dateStr] = cleanDateMap;
    }
  }
  return out;
}

export function buildGroupFirestorePayload(groupObj, isCreate = false) {
  const id = sanitizeId(groupObj.id, 'group');
  const members = sanitizeMembers(groupObj.members);
  const campaigns = sanitizeCampaigns(groupObj.campaigns);
  const matrix = sanitizeMatrix(groupObj.matrix, campaigns, members);
  const autoBackup = groupObj.autoBackup
    ? sanitizeMatrix(groupObj.autoBackup, campaigns, members)
    : matrix;

  const payload = {
    id,
    name: String(groupObj.name || 'Nhóm mới').trim().slice(0, 100) || 'Nhóm mới',
    description: String(groupObj.description || '').trim().slice(0, 300),
    leaderUsername: sanitizeUsername(groupObj.leaderAccount?.username || groupObj.leaderUsername || 'leader1'),
    leaderDisplayName: String(
      groupObj.leaderAccount?.displayName || groupObj.leaderDisplayName || 'Leader'
    )
      .trim()
      .slice(0, 120) || 'Leader',
    members,
    campaigns,
    customFolders: sanitizeCustomFolders(groupObj.customFolders),
    matrix,
    autoBackup,
    settings: sanitizeSettings(groupObj.settings),
    completions: sanitizeCompletions(groupObj.completions),
    dailyDrafts: sanitizeDailyDraftsMap(groupObj.dailyDrafts, members),
    visibility: 'shared',
    updatedAt: serverTimestamp(),
  };

  if (isCreate) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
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
          await addHistoryRecordInFirestore(groupId, h);
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'groups');
  }
}

export function subscribeGroups(onGroups, onError) {
  const path = 'groups';
  const q = query(collection(db, path), where('visibility', '==', 'shared'));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map(mapGroupDoc);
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

export async function verifyLeaderLogin(username, password) {
  const cleanUser = String(username || '').trim().toLowerCase();
  if (!cleanUser || !password) return { ok: false };

  const path = 'groupCredentials';
  try {
    const q = query(collection(db, path), where('username', '==', cleanUser), limit(5));
    const snap = await getDocs(q);
    if (snap.empty) {
      return { ok: false };
    }

    for (const docSnap of snap.docs) {
      const cred = docSnap.data();
      const matched = await verifyPassword(password, cred.salt, cred.passwordHash);
      if (matched) {
        return {
          ok: true,
          session: {
            username: cred.username,
            displayName: cred.displayName,
            groupId: cred.groupId,
          },
        };
      }
    }
    return { ok: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function isLeaderUsernameTaken(username, excludeGroupId = null) {
  const cleanUser = sanitizeUsername(username);
  const path = 'groupCredentials';
  try {
    const q = query(collection(db, path), where('username', '==', cleanUser), limit(5));
    const snap = await getDocs(q);
    return snap.docs.some((d) => d.id !== excludeGroupId);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createGroupInFirestore(groupObj, plainPassword) {
  const groupId = sanitizeId(groupObj.id, 'group');
  const path = `groups/${groupId}`;
  try {
    const groupPayload = buildGroupFirestorePayload({ ...groupObj, id: groupId }, true);
    const { salt, passwordHash } = await hashPassword(plainPassword);
    const credPayload = {
      groupId,
      username: groupPayload.leaderUsername,
      displayName: groupPayload.leaderDisplayName,
      salt,
      passwordHash,
      updatedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'groups', groupId), groupPayload);
    batch.set(doc(db, 'groupCredentials', groupId), credPayload);
    await batch.commit();

    return {
      groupId,
      leaderAccount: {
        username: groupPayload.leaderUsername,
        displayName: groupPayload.leaderDisplayName,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGroupInFirestore(
  groupId,
  nextGroupObj,
  newPlainPassword = '',
  options = {}
) {
  const cleanId = sanitizeId(groupId, 'group');
  const path = `groups/${cleanId}`;
  const preserveLatestMembers = Boolean(options?.preserveLatestMembers);
  const preserveLatestWorkspace = Boolean(options?.preserveLatestWorkspace);
  const preserveLatestCompletions = options?.preserveLatestCompletions !== false;
  const shouldSyncCredentials = Boolean(newPlainPassword) || Boolean(options?.syncLeaderCredentials);

  try {
    await enqueueGroupWrite(cleanId, () =>
      withFirestoreRetry(async () => {
        const payload = buildGroupFirestorePayload({ ...nextGroupObj, id: cleanId }, false);
        const groupRef = doc(db, 'groups', cleanId);
        const credRef = doc(db, 'groupCredentials', cleanId);

        let newHashed = null;
        if (newPlainPassword) {
          newHashed = await hashPassword(newPlainPassword);
        }

        await runTransaction(db, async (tx) => {
          const latestSnap = await tx.get(groupRef);
          if (!latestSnap.exists()) {
            throw new Error(`Không tìm thấy nhóm ${cleanId} trên máy chủ.`);
          }
          const existingCredSnap = shouldSyncCredentials ? await tx.get(credRef) : null;
          const latestData = latestSnap.data();

          const effectiveMembers =
            preserveLatestWorkspace || preserveLatestMembers
              ? sanitizeMembers(latestData.members)
              : payload.members;
          const effectiveCampaigns = preserveLatestWorkspace
            ? sanitizeCampaigns(latestData.campaigns)
            : payload.campaigns;
          const effectiveCustomFolders = preserveLatestWorkspace
            ? sanitizeCustomFolders(latestData.customFolders)
            : payload.customFolders;
          const effectiveCompletions = preserveLatestCompletions
            ? sanitizeCompletions(latestData.completions)
            : payload.completions;
          const effectiveDailyDrafts = preserveLatestWorkspace
            ? sanitizeDailyDraftsMap(latestData.dailyDrafts, effectiveMembers)
            : sanitizeDailyDraftsMap(nextGroupObj.dailyDrafts, effectiveMembers);
          const effectiveMatrix = preserveLatestWorkspace
            ? sanitizeMatrix(latestData.matrix, effectiveCampaigns, effectiveMembers)
            : sanitizeMatrix(nextGroupObj.matrix, effectiveCampaigns, effectiveMembers);
          const effectiveAutoBackup = preserveLatestWorkspace
            ? sanitizeMatrix(
                latestData.autoBackup || latestData.matrix,
                effectiveCampaigns,
                effectiveMembers
              )
            : sanitizeMatrix(
                nextGroupObj.autoBackup || nextGroupObj.matrix,
                effectiveCampaigns,
                effectiveMembers
              );

          const mergedPayload = {
            ...payload,
            members: effectiveMembers,
            campaigns: effectiveCampaigns,
            customFolders: effectiveCustomFolders,
            matrix: effectiveMatrix,
            autoBackup: effectiveAutoBackup,
            completions: effectiveCompletions,
            dailyDrafts: effectiveDailyDrafts,
          };

          tx.update(groupRef, mergedPayload);

          if (shouldSyncCredentials) {
            const existingCred = existingCredSnap?.exists() ? existingCredSnap.data() : null;
            const salt = newHashed?.salt || existingCred?.salt;
            const passwordHash = newHashed?.passwordHash || existingCred?.passwordHash;
            if (salt && passwordHash) {
              tx.set(credRef, {
                groupId: cleanId,
                username: mergedPayload.leaderUsername,
                displayName: mergedPayload.leaderDisplayName,
                salt,
                passwordHash,
                updatedAt: serverTimestamp(),
              });
            }
          }
        });
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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

export async function changeLeaderPasswordInFirestore(
  groupId,
  currentPassword,
  newPassword
) {
  const cleanId = sanitizeId(groupId, 'group');
  const path = `groupCredentials/${cleanId}`;
  if (!currentPassword || !newPassword || String(newPassword).length < 6) {
    return { ok: false, error: 'Mật khẩu mới cần tối thiểu 6 ký tự.' };
  }

  try {
    const credRef = doc(db, 'groupCredentials', cleanId);
    const credSnap = await getDoc(credRef);
    if (!credSnap.exists()) {
      return { ok: false, error: 'Không tìm thấy thông tin tài khoản Leader.' };
    }

    const cred = credSnap.data();
    const matched = await verifyPassword(currentPassword, cred.salt, cred.passwordHash);
    if (!matched) {
      return { ok: false, error: 'Mật khẩu hiện tại không chính xác.' };
    }

    const { salt, passwordHash } = await hashPassword(newPassword);
    await withFirestoreRetry(async () => {
      await runTransaction(db, async (tx) => {
        tx.update(credRef, {
          salt,
          passwordHash,
          updatedAt: serverTimestamp(),
        });
      });
    });

    return { ok: true };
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
  const todayStr = getTodayDateString();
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

export async function batchUpdateGroupShiftScheduleInFirestore(groupId, memberDateShiftsMap) {
  const cleanId = sanitizeId(groupId, 'group');
  const path = `groups/${cleanId}`;
  const todayStr = getTodayDateString();
  const memberEntries = Object.entries(memberDateShiftsMap || {});
  if (memberEntries.length === 0) return;

  try {
    await enqueueGroupWrite(cleanId, () =>
      withFirestoreRetry(async () => {
        await runTransaction(db, async (tx) => {
          const groupRef = doc(db, 'groups', cleanId);
          const snap = await tx.get(groupRef);
          if (!snap.exists()) return;
          const data = snap.data();
          const updatedMembers = sanitizeMembers(data.members).map((m) => {
            const dateMap = memberDateShiftsMap[m.id];
            if (!dateMap || typeof dateMap !== 'object') return m;
            const nextSchedule = { ...(m.shiftSchedule || {}) };
            let nextDefaultShifts = m.shifts;

            for (const [dateStr, shifts] of Object.entries(dateMap)) {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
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

export async function deleteGroupInFirestore(groupId) {
  if (!groupId || groupId === 'group-1') return;
  const cleanId = sanitizeId(groupId, 'group');
  const path = `groups/${cleanId}`;
  try {
    const historySnap = await getDocs(
      query(collection(db, 'groups', cleanId, 'history'), where('groupId', '==', cleanId))
    );
    const batch = writeBatch(db);
    for (const hDoc of historySnap.docs) {
      batch.delete(hDoc.ref);
    }
    batch.delete(doc(db, 'groups', cleanId));
    batch.delete(doc(db, 'groupCredentials', cleanId));
    batch.delete(doc(db, 'groupTelegramBots', cleanId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addHistoryRecordInFirestore(groupId, record, overwriteHistoryId = null) {
  const cleanGroupId = sanitizeId(groupId, 'group');
  const cleanHistId = sanitizeId(record.id, 'hist');
  const path = `groups/${cleanGroupId}/history/${cleanHistId}`;
  try {
    const members = sanitizeMembers(record.members);
    const campaigns = sanitizeCampaigns(record.campaigns);
    const matrix = sanitizeMatrix(record.matrix, campaigns, members);
    const rawSavedAt = String(record.savedAt || new Date().toISOString()).trim().slice(0, 40);
    const cleanSavedAt = rawSavedAt.length >= 10 ? rawSavedAt : new Date().toISOString().slice(0, 40);

    const payload = {
      id: cleanHistId,
      groupId: cleanGroupId,
      date: sanitizeDateString(record.date),
      note: String(record.note || '').trim().slice(0, 300),
      savedAt: cleanSavedAt,
      members,
      campaigns,
      matrix,
      stats: {
        assignedTotalCap: Math.max(0, Number(record.stats?.assignedTotalCap) || 0),
        expectedTotalCap: Math.max(0, Number(record.stats?.expectedTotalCap) || 0),
        assignedTotalPoints: Math.max(0, Number(record.stats?.assignedTotalPoints) || 0),
        capSpread: Math.max(0, Number(record.stats?.capSpread) || 0),
        pointSpread: Math.max(0, Number(record.stats?.pointSpread) || 0),
      },
      createdAt: serverTimestamp(),
    };

    await withFirestoreRetry(async () => {
      const batch = writeBatch(db);
      if (overwriteHistoryId && overwriteHistoryId !== cleanHistId) {
        const oldHistId = sanitizeId(overwriteHistoryId, 'hist');
        batch.delete(doc(db, 'groups', cleanGroupId, 'history', oldHistId));
      }
      batch.set(doc(db, 'groups', cleanGroupId, 'history', cleanHistId), payload);
      await batch.commit();
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteHistoryRecordInFirestore(groupId, historyId) {
  const cleanGroupId = sanitizeId(groupId, 'group');
  const cleanHistId = sanitizeId(historyId, 'hist');
  const path = `groups/${cleanGroupId}/history/${cleanHistId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'groups', cleanGroupId, 'history', cleanHistId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeGroupTransfers(groupId, onTransfers, onError) {
  if (!groupId) {
    onTransfers([]);
    return () => {};
  }
  const path = `groups/${groupId}/transfers`;
  const q = query(collection(db, 'groups', groupId, 'transfers'), where('groupId', '==', groupId));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          ...data,
          id: data.id || d.id,
          createdAtMs: data.createdAt?.toMillis?.() || 0,
        };
      });
      items.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onTransfers(items);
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

export async function createCapTransferInFirestore(groupId, transferObj) {
  const cleanGroupId = sanitizeId(groupId, 'group');
  const cleanId = sanitizeId(
    transferObj?.id || `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    'tr'
  );
  const path = `groups/${cleanGroupId}/transfers/${cleanId}`;
  try {
    const offerId = String(transferObj?.offerId || '').trim().slice(0, 128);
    const fromMemberId = String(transferObj?.fromMemberId || '').trim().slice(0, 128);
    const toMemberId = String(transferObj?.toMemberId || '').trim().slice(0, 128);
    const fromMemberName = String(transferObj?.fromMemberName || 'Thành viên').trim().slice(0, 100) || 'Thành viên';
    const toMemberName = String(transferObj?.toMemberName || 'Thành viên').trim().slice(0, 100) || 'Thành viên';
    if (!offerId || !fromMemberId || !toMemberId) {
      throw new Error('Thiếu thông tin Offer hoặc thành viên nhượng CAP.');
    }
    if (fromMemberId === toMemberId) {
      throw new Error('Người nhượng và người nhận CAP không được trùng nhau.');
    }

    const qty = Math.max(1, Math.min(100, Math.floor(Number(transferObj?.qty) || 1)));
    const payload = {
      id: cleanId,
      groupId: cleanGroupId,
      date: sanitizeDateString(transferObj?.date),
      offerId,
      offerCode: String(transferObj?.offerCode || 'OFFER').trim().slice(0, 50) || 'OFFER',
      offerName: String(transferObj?.offerName || '').trim().slice(0, 200),
      fromMemberId,
      fromMemberName,
      toMemberId,
      toMemberName,
      qty,
      note: String(transferObj?.note || '').trim().slice(0, 200),
      source: transferObj?.source === 'telegram' ? 'telegram' : 'app',
      status: 'pending',
      resolvedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const batch = writeBatch(db);
    batch.set(doc(db, 'groups', cleanGroupId, 'transfers', cleanId), payload);
    await batch.commit();
    return { ...payload, id: cleanId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function resolveCapTransferInFirestore({
  groupId,
  transfer,
  action,
  resolvedBy = 'Leader',
  savedRecord = null,
}) {
  const cleanGroupId = sanitizeId(groupId, 'group');
  const cleanTransferId = sanitizeId(transfer?.id, 'tr');
  const cleanResolver = String(resolvedBy || 'Leader').trim().slice(0, 100) || 'Leader';
  const transferRef = doc(db, 'groups', cleanGroupId, 'transfers', cleanTransferId);

  if (!transfer || transfer.status !== 'pending') {
    return { ok: false, error: 'Yêu cầu nhượng CAP này đã được xử lý trước đó.' };
  }

  try {
    if (action === 'rejected') {
      await updateDoc(transferRef, {
        status: 'rejected',
        resolvedBy: cleanResolver,
        updatedAt: serverTimestamp(),
      });
      return { ok: true, status: 'rejected' };
    }

    return await enqueueGroupWrite(cleanGroupId, () =>
      withFirestoreRetry(async () => {
        const groupRef = doc(db, 'groups', cleanGroupId);
        const groupSnap = await getDoc(groupRef);
        if (!groupSnap.exists()) {
          return { ok: false, error: 'Không tìm thấy dữ liệu nhóm.' };
        }
        const groupData = groupSnap.data();
        const members = sanitizeMembers(groupData.members);
        const campaigns = sanitizeCampaigns(groupData.campaigns);

        const currentDailyDrafts = sanitizeDailyDraftsMap(groupData.dailyDrafts, members);
        const draftForTransferDate = currentDailyDrafts[transfer.date] || null;
        const effectiveDraftMatrix = draftForTransferDate?.matrix || groupData.matrix || null;
        const effectiveDraftOffers = draftForTransferDate?.campaigns || campaigns;

        const applied = applyCapTransferToState({
          matrix: effectiveDraftMatrix,
          record: savedRecord || null,
          completions: sanitizeCompletions(groupData.completions),
          dateStr: transfer.date,
          offerId: transfer.offerId,
          fromMemberId: transfer.fromMemberId,
          toMemberId: transfer.toMemberId,
          qty: transfer.qty,
          members,
          campaigns: effectiveDraftOffers,
        });

        if (!applied.ok) {
          return { ok: false, error: applied.error };
        }

        const batch = writeBatch(db);

        if (savedRecord && applied.nextRecord) {
          const recMembers = sanitizeMembers(applied.nextRecord.members || members);
          const recOffers = sanitizeCampaigns(applied.nextRecord.campaigns || campaigns);
          const recMatrix = sanitizeMatrix(applied.nextRecord.matrix, recOffers, recMembers);
          const oldHistId = sanitizeId(savedRecord.id, 'hist');
          const updatedHistId = sanitizeId(
            `hist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            'hist'
          );

          batch.delete(doc(db, 'groups', cleanGroupId, 'history', oldHistId));
          batch.set(doc(db, 'groups', cleanGroupId, 'history', updatedHistId), {
            id: updatedHistId,
            groupId: cleanGroupId,
            date: sanitizeDateString(savedRecord.date || transfer.date),
            note: String(
              savedRecord.note || `Nhượng ${transfer.qty} CAP (${transfer.offerCode})`
            )
              .trim()
              .slice(0, 300),
            savedAt: new Date().toISOString().slice(0, 40),
            members: recMembers,
            campaigns: recOffers,
            matrix: recMatrix,
            stats: {
              assignedTotalCap: Math.max(0, Number(applied.nextRecord.stats?.assignedTotalCap) || 0),
              expectedTotalCap: Math.max(0, Number(applied.nextRecord.stats?.expectedTotalCap) || 0),
              assignedTotalPoints: Math.max(0, Number(applied.nextRecord.stats?.assignedTotalPoints) || 0),
              capSpread: Math.max(0, Number(applied.nextRecord.stats?.capSpread) || 0),
              pointSpread: Math.max(0, Number(applied.nextRecord.stats?.pointSpread) || 0),
            },
            createdAt: serverTimestamp(),
          });
        }

        const groupUpdates = {
          completions: sanitizeCompletions(applied.nextCompletions),
          updatedAt: serverTimestamp(),
        };
        if (draftForTransferDate && applied.nextGroupMatrix) {
          const updatedDrafts = {
            ...currentDailyDrafts,
            [transfer.date]: {
              ...draftForTransferDate,
              matrix: sanitizeMatrix(applied.nextGroupMatrix, effectiveDraftOffers, members),
              updatedAt: new Date().toISOString().slice(0, 40),
            },
          };
          groupUpdates.dailyDrafts = sanitizeDailyDraftsMap(updatedDrafts, members);
        } else if (applied.nextGroupMatrix) {
          groupUpdates.matrix = sanitizeMatrix(applied.nextGroupMatrix, campaigns, members);
        }
        batch.update(groupRef, groupUpdates);
        batch.update(transferRef, {
          status: 'approved',
          resolvedBy: cleanResolver,
          updatedAt: serverTimestamp(),
        });

        await batch.commit();
        return { ok: true, status: 'approved' };
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `groups/${cleanGroupId}/transfers/${cleanTransferId}`);
  }
}
