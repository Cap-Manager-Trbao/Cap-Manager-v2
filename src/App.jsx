import React, { Suspense, lazy, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfigProvider, Spin, message, theme as antdThemeConfig } from 'antd';
import viVN from 'antd/locale/vi_VN';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import {
  DEFAULT_MEMBERS,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
} from './data/defaultData.js';
import {
  createId,
  formatIsoToDdMmYyyy,
  getCapDayDateString,
  getTodayDateString,
  loadFromSessionStorage,
  loadFromStorage,
  removeFromSessionStorage,
  removeFromStorage,
  saveToSessionStorage,
  saveToStorage,
  setVietnamServerTimeOffsetMs,
} from './utils/storage.js';

dayjs.locale('vi');
import {
  autoDistributeCaps,
  computeDistributionStats,
  computeRolloverPointOffsets,
  createEmptyMatrix,
  getActiveOffers,
  normalizeMatrix,
  sortMembersWorkingFirst,
  sortOffersByPointsDesc,
  transferOrSwapMemberCaps,
} from './utils/capAlgorithm.js';
import {
  addCustomFolder,
  assignFolderGroupToOffers,
  deleteFolderGroup,
  PRESET_OFFER_FOLDER_GROUPS,
  renameCustomFolder,
  renameFolderGroupInOffers,
  sanitizeCustomFolders,
  sanitizeFolderGroupName,
} from './utils/offerGrouping.js';
import { getSavedDistributionForDate } from './utils/dashboardSchedule.js';
import {
  hasNonZeroAllocation,
  resolveDateDistributionState,
  sanitizeDailyDraftsMap,
  sanitizeLockedCells,
  syncCatalogFromDailySelection,
  updateDailyDraftSingleDate,
} from './utils/dailyDrafts.js';
import { reconcileSyncedGroups } from './utils/groupSync.js';
import { buildRestoredGroupState } from './utils/backupJson.js';
import {
  buildDashboardShareLink,
  computeDistributionDiff,
  computeDistributionVisualHash,
  DEFAULT_PUBLIC_APP_URL,
  formatTelegramDiffMessage,
  formatTelegramDistributionMessage,
  formatTelegramPhotoCaption,
  getDefaultBotLabel,
  hasDistributionVisualChanges,
  isValidTelegramChatId,
  resolveAppBaseUrl,
} from './utils/telegramMessages.js';
import {
  renderCapTableCompactFallbackBase64,
  renderCapTableCompactFallbackBlob,
  renderCapTableImageBlob,
  renderCapTablePngBase64,
} from './utils/capTableImage.js';
import {
  batchUpdateShiftsOnServer,
  changeLeaderPasswordOnServer,
  checkLeaderUsernameOnServer,
  checkServerAuthSession,
  clearInMemorySessionToken,
  createGroupOnServer,
  deleteGroupOnServer,
  deleteGroupTelegramBotToken,
  deleteHistoryRecordOnServer,
  fetchTelegramServerStatus,
  loginLeaderOnServer,
  logoutLeaderOnServer,
  resetGroupPasswordByGroupOneOnServer,
  saveGroupTelegramBotToken,
  saveHistoryRecordOnServer,
  sendTelegramNotification,
  sendTelegramPhoto,
  sendTelegramTestMessage,
  syncPublicAppUrlOnServer,
  triggerManualCronCheck,
  updateGroupOnServer,
} from './utils/telegramClient.js';
import { useUndoHistory } from './hooks/useUndoHistory.ts';
import { useDailyStatesAndHistory } from './hooks/useDailyStatesAndHistory.js';
import { mergeGroupWithDailyStates } from './utils/dailyStateHelpers.js';
import { isValidTelegramBotToken } from './utils/telegramBotConfig.js';
import {
  chooseAuthStorageTarget,
  normalizeStoredAuthSession,
  reconcileAuthWithServer,
} from './utils/authSession.js';
import { testConnection } from './firebase.js';
import {
  seedInitialGroupsIfEmpty,
  subscribeGroups,
  toggleCapCompletionInFirestore,
} from './utils/firestoreService.js';
import LayoutShell from './components/LayoutShell.jsx';
import DashboardView from './components/DashboardView.jsx';
import LoginModal from './components/LoginModal.jsx';
import ChangePasswordModal from './components/ChangePasswordModal.jsx';

const DistributionView = lazy(() => import('./components/DistributionView.jsx'));
const CampaignsView = lazy(() => import('./components/CampaignsView.jsx'));
const MembersView = lazy(() => import('./components/MembersView.jsx'));
const GroupsView = lazy(() => import('./components/GroupsView.jsx'));
const HistoryView = lazy(() => import('./components/HistoryView.jsx'));
const NotificationsView = lazy(() => import('./components/NotificationsView.jsx'));
const SettingsView = lazy(() => import('./components/SettingsView.jsx'));

function getAntdTheme(isDark) {
  return {
    algorithm: isDark ? antdThemeConfig.darkAlgorithm : antdThemeConfig.defaultAlgorithm,
    token: isDark
      ? {
          colorPrimary: '#3B82F6',
          colorInfo: '#3B82F6',
          colorTextBase: '#F1F5F9',
          colorBgBase: '#090F1D',
          colorBgContainer: '#0F172A',
          colorBgElevated: '#1E293B',
          colorBorder: '#334155',
          colorBorderSecondary: '#1E293B',
          borderRadius: 8,
          motionDurationFast: '0.08s',
          motionDurationMid: '0.12s',
          motionDurationSlow: '0.15s',
          fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }
      : {
          colorPrimary: '#2563EB',
          colorInfo: '#2563EB',
          colorTextBase: '#0F172A',
          colorBgContainer: '#FFFFFF',
          borderRadius: 8,
          motionDurationFast: '0.08s',
          motionDurationMid: '0.12s',
          motionDurationSlow: '0.15s',
          fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        },
  };
}

function loadSavedAuthSession() {
  const savedLocal = loadFromStorage(STORAGE_KEYS.AUTH_SESSION, null);
  const normalizedLocal = normalizeStoredAuthSession(savedLocal, Date.now(), {
    defaultRememberMe: true,
  });
  if (savedLocal && !normalizedLocal) {
    removeFromStorage(STORAGE_KEYS.AUTH_SESSION);
  }
  if (normalizedLocal && normalizedLocal.rememberMe) {
    return normalizedLocal;
  }
  if (normalizedLocal && !normalizedLocal.rememberMe) {
    removeFromStorage(STORAGE_KEYS.AUTH_SESSION);
  }

  const savedSession = loadFromSessionStorage(STORAGE_KEYS.AUTH_SESSION, null);
  const normalizedSession = normalizeStoredAuthSession(savedSession, Date.now(), {
    defaultRememberMe: false,
  });
  if (savedSession && !normalizedSession) {
    removeFromSessionStorage(STORAGE_KEYS.AUTH_SESSION);
  }
  return normalizedSession;
}

const VIEWER_ALLOWED_TABS = new Set(['dashboard', 'members', 'groups', 'history']);
const EMPTY_OBJ = Object.freeze({});
const EMPTY_ARR = Object.freeze([]);

function getInitialDeepLinkParams() {
  try {
    if (typeof window === 'undefined') return { groupId: null, date: null, tab: null };
    const params = new URLSearchParams(window.location.search);
    const rawGroupId = String(params.get('groupId') || '').trim();
    const rawDate = String(params.get('date') || '').trim();
    const rawTab = String(params.get('tab') || '').trim();
    return {
      groupId: /^[a-zA-Z0-9_-]{1,128}$/.test(rawGroupId) ? rawGroupId : null,
      date: /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null,
      tab: VIEWER_ALLOWED_TABS.has(rawTab) ? rawTab : null,
    };
  } catch {
    return { groupId: null, date: null, tab: null };
  }
}

export default function App() {
  const [messageApi, contextHolder] = message.useMessage();
  const [initialDeepLink] = useState(() => getInitialDeepLinkParams());
  const [activeTab, setActiveTab] = useState(() => initialDeepLink.tab || 'dashboard');
  const [distributionDate, setDistributionDate] = useState(
    () => initialDeepLink.date || getCapDayDateString()
  );
  const [dashboardDate, setDashboardDate] = useState(
    () => initialDeepLink.date || getCapDayDateString()
  );

  const [groups, setGroups] = useState([]);
  const groupsRef = useRef([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [syncError, setSyncError] = useState(null);
  const [telegramStatus, setTelegramStatus] = useState({
    checked: false,
    configured: false,
    defaultConfigured: false,
    encryptionEnvConfigured: false,
    encryptionKeySource: 'none',
    encryptionKeyFingerprint: '',
    sessionSecretPersistent: false,
    sessionSecretSource: 'ephemeral',
    cronSecretConfigured: false,
    botHealth: null,
    publicBaseUrl: '',
    byGroup: {},
    serverDateVN: '',
    serverTimeVN: '',
  });

  const [activeGroupId, setActiveGroupId] = useState(() => {
    if (initialDeepLink.groupId) return initialDeepLink.groupId;
    const savedId = loadFromStorage(STORAGE_KEYS.ACTIVE_GROUP_ID, null);
    return savedId || 'group-1';
  });
  const [authSession, setAuthSession] = useState(() => loadSavedAuthSession());
  const authSessionRef = useRef(authSession);
  authSessionRef.current = authSession;
  const expiredNoticeShownRef = useRef(false);
  const [serverAuthGroupId, setServerAuthGroupId] = useState(null);
  const pendingTelegramActionRef = useRef(null);
  const publishingRef = useRef(false);
  const groupActionQueuesRef = useRef(new Map());
  const rollbackSnapshotByGroupRef = useRef(new Map());
  const pendingGroupEditsRef = useRef(new Map());
  const pendingCompletionEditsRef = useRef(new Map());
  const pendingCellFlushRef = useRef(null);
  const lastKnownUpdatedAtByGroupRef = useRef(new Map());
  const lastObservedFirestoreTsByGroupRef = useRef(new Map());
  const recentWriteGuardByGroupRef = useRef(new Map());
  const cellUndoBurstRef = useRef({ key: '', atMs: 0 });
  const [isPublishingDistribution, setIsPublishingDistribution] = useState(false);
  const [deliveredMatrixHashes, setDeliveredMatrixHashes] = useState({});
  const {
    stacks: undoStacks,
    pushUndoSnapshot,
    popUndoSnapshot,
    clearUndoForGroup,
  } = useUndoHistory();

  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginPreselectGroup, setLoginPreselectGroup] = useState(null);
  const [changePwdModalOpen, setChangePwdModalOpen] = useState(false);
  const [alternativesByGroup, setAlternativesByGroup] = useState({});
  const [lockedCellsByGroup, setLockedCellsByGroup] = useState(() => {
    const saved = loadFromStorage(STORAGE_KEYS.LOCKED_CELLS, {});
    return saved && typeof saved === 'object' ? saved : {};
  });
  const seedCounterRef = useRef(1);
  const [themeMode, setThemeMode] = useState(() => {
    const saved = loadFromStorage(STORAGE_KEYS.THEME, 'light');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const isDarkMode = themeMode === 'dark';
  const antdTheme = useMemo(() => getAntdTheme(isDarkMode), [isDarkMode]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
    saveToStorage(STORAGE_KEYS.THEME, themeMode);
  }, [isDarkMode, themeMode]);

  const handleToggleTheme = useCallback(() => {
    setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const beginPendingCount = useCallback((mapRef, groupId) => {
    const key = String(groupId || 'default');
    const prevCount = mapRef.current.get(key) || 0;
    mapRef.current.set(key, prevCount + 1);
  }, []);

  const endPendingCount = useCallback((mapRef, groupId) => {
    const key = String(groupId || 'default');
    const prevCount = mapRef.current.get(key) || 0;
    if (prevCount <= 1) {
      mapRef.current.delete(key);
    } else {
      mapRef.current.set(key, prevCount - 1);
    }
  }, []);

  const getPendingIdsSet = useCallback((mapRef) => {
    const ids = new Set();
    for (const [key, count] of mapRef.current.entries()) {
      if (count > 0) ids.add(key);
    }
    return ids;
  }, []);

  const commitGroupsState = useCallback((updaterOrList) => {
    const nextList =
      typeof updaterOrList === 'function' ? updaterOrList(groupsRef.current) : updaterOrList;
    groupsRef.current = nextList;
    setGroups(nextList);
    return nextList;
  }, []);

  // Throw Firestore fatal errors to ErrorBoundary
  if (syncError) {
    throw syncError;
  }

  // Initial Firestore bootstrap + real-time subscription for all shared groups
  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};

    async function initFirestore() {
      try {
        await testConnection();
        await seedInitialGroupsIfEmpty();
        if (!active) return;

        unsubscribe = subscribeGroups(
          (syncedGroups) => {
            if (!active) return;
            const pendingIds = getPendingIdsSet(pendingGroupEditsRef);
            if (pendingCellFlushRef.current?.groupId) {
              pendingIds.add(pendingCellFlushRef.current.groupId);
            }
            const pendingCompIds = getPendingIdsSet(pendingCompletionEditsRef);
            const nowGuardMs = Date.now();
            for (const sg of syncedGroups) {
              if (sg.updatedAtMs) {
                const prevObs = lastObservedFirestoreTsByGroupRef.current.get(sg.id) || 0;
                if (sg.updatedAtMs >= prevObs) {
                  lastObservedFirestoreTsByGroupRef.current.set(sg.id, sg.updatedAtMs);
                }
              }
              const guard = recentWriteGuardByGroupRef.current.get(sg.id);
              if (guard) {
                if (sg.updatedAtMs && sg.updatedAtMs > guard.prePatchFirestoreTs) {
                  recentWriteGuardByGroupRef.current.delete(sg.id);
                } else if (nowGuardMs - guard.patchDoneAtMs < 3000) {
                  pendingIds.add(sg.id);
                } else {
                  recentWriteGuardByGroupRef.current.delete(sg.id);
                }
              }
              if (!pendingIds.has(sg.id) && sg.updatedAtMs) {
                const prevTs = lastKnownUpdatedAtByGroupRef.current.get(sg.id) || 0;
                if (sg.updatedAtMs >= prevTs) {
                  lastKnownUpdatedAtByGroupRef.current.set(sg.id, sg.updatedAtMs);
                }
              }
            }
            commitGroupsState((current) =>
              reconcileSyncedGroups(current, syncedGroups, pendingIds, pendingCompIds)
            );
            setGroupsLoaded(true);
          },
          (err) => {
            if (!active) return;
            setSyncError(err);
          }
        );
      } catch (err) {
        if (!active) return;
        setSyncError(err);
      }
    }

    initFirestore();
    fetchTelegramServerStatus().then((status) => {
      if (!active) return;
      if (status.serverNowMs) {
        const preSyncToday = getCapDayDateString();
        setVietnamServerTimeOffsetMs(status.serverNowMs);
        const syncedToday = getCapDayDateString();
        if (!initialDeepLink.date && syncedToday !== preSyncToday) {
          setDashboardDate((prev) => (prev === preSyncToday ? syncedToday : prev));
          setDistributionDate((prev) => (prev === preSyncToday ? syncedToday : prev));
        }
      }
      setTelegramStatus((prev) => ({
        ...prev,
        checked: true,
        configured: status.configured,
        defaultConfigured: status.defaultConfigured,
        encryptionEnvConfigured: status.encryptionEnvConfigured,
        encryptionKeySource: status.encryptionKeySource || 'none',
        encryptionKeyFingerprint: status.encryptionKeyFingerprint || '',
        sessionSecretPersistent: Boolean(status.sessionSecretPersistent),
        sessionSecretSource: status.sessionSecretSource || 'ephemeral',
        cronSecretConfigured: Boolean(status.cronSecretConfigured),
        publicBaseUrl: status.publicBaseUrl || '',
        byGroup: status.byGroup || {},
        serverDateVN: status.serverDateVN || '',
        serverTimeVN: status.serverTimeVN,
      }));
    });
    let lastSessionSyncMs = Date.now();
    const syncServerAuthSession = async ({ showExpiredNotice = true } = {}) => {
      lastSessionSyncMs = Date.now();
      const res = await checkServerAuthSession();
      if (!active || !res.ok) return;
      const currentAuth = authSessionRef.current;
      const matchedGroup = res.groupId
        ? groupsRef.current.find((g) => g.id === res.groupId) || null
        : null;
      const reconciled = reconcileAuthWithServer({
        currentAuthSession: currentAuth,
        serverResult: res,
        matchedGroup,
      });
      if (reconciled.nextServerAuthGroupId !== undefined) {
        setServerAuthGroupId(reconciled.nextServerAuthGroupId);
      }
      if (reconciled.status === 'authenticated') {
        expiredNoticeShownRef.current = false;
        setAuthSession((prev) => {
          const next = reconciled.nextAuthSession;
          if (
            prev &&
            next &&
            prev.groupId === next.groupId &&
            prev.username === next.username &&
            prev.displayName === next.displayName &&
            prev.rememberMe === next.rememberMe &&
            prev.expiresAt === next.expiresAt
          ) {
            return prev;
          }
          return next;
        });
      } else if (reconciled.status === 'unauthenticated' && reconciled.shouldNotifyExpired) {
        setAuthSession(null);
        if (showExpiredNotice && !expiredNoticeShownRef.current) {
          expiredNoticeShownRef.current = true;
          messageApi.info(
            'Phiên đăng nhập Leader đã hết hạn hoặc máy chủ vừa khởi động lại. Bạn đang ở chế độ người xem.'
          );
        }
      }
    };

    void syncServerAuthSession({ showExpiredNotice: true });

    let lastStatusPingMs = Date.now();
    const runStatusHeartbeat = () => {
      if (!active) return;
      lastStatusPingMs = Date.now();
      void fetchTelegramServerStatus().then((status) => {
        if (!active || !status.ok) return;
        if (status.serverNowMs) {
          setVietnamServerTimeOffsetMs(status.serverNowMs);
        }
        setTelegramStatus((prev) => ({
          ...prev,
          checked: true,
          configured: status.configured,
          defaultConfigured: status.defaultConfigured,
          encryptionEnvConfigured: status.encryptionEnvConfigured,
          encryptionKeySource: status.encryptionKeySource || 'none',
          encryptionKeyFingerprint: status.encryptionKeyFingerprint || '',
          sessionSecretPersistent: Boolean(status.sessionSecretPersistent),
          sessionSecretSource: status.sessionSecretSource || 'ephemeral',
          cronSecretConfigured: Boolean(status.cronSecretConfigured),
          publicBaseUrl: status.publicBaseUrl || '',
          byGroup: status.byGroup || {},
          serverDateVN: status.serverDateVN || '',
          serverTimeVN: status.serverTimeVN,
        }));
      });
    };
    const statusHeartbeatTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      runStatusHeartbeat();
    }, 90_000);
    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (Date.now() - lastStatusPingMs >= 60_000) {
        runStatusHeartbeat();
      }
      if (Date.now() - lastSessionSyncMs >= 60_000) {
        void syncServerAuthSession({ showExpiredNotice: true });
      }
    };
    const handleStorageSync = (e) => {
      if (e.key !== STORAGE_KEYS.AUTH_SESSION) return;
      const parsed = loadSavedAuthSession();
      setAuthSession(parsed);
      if (parsed) {
        void syncServerAuthSession({ showExpiredNotice: false });
      } else {
        clearInMemorySessionToken();
        setServerAuthGroupId(null);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
      window.addEventListener('storage', handleStorageSync);
    }

    let lastKnownCapDayVN = getCapDayDateString();
    const capDayRolloverTimer = setInterval(() => {
      const currentCapDayVN = getCapDayDateString();
      if (currentCapDayVN !== lastKnownCapDayVN) {
        const prevCapDayVN = lastKnownCapDayVN;
        lastKnownCapDayVN = currentCapDayVN;
        setDashboardDate((prev) => (prev === prevCapDayVN ? currentCapDayVN : prev));
        setDistributionDate((prev) => (prev === prevCapDayVN ? currentCapDayVN : prev));
      }
    }, 30_000);
    return () => {
      active = false;
      clearInterval(statusHeartbeatTimer);
      clearInterval(capDayRolloverTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
        window.removeEventListener('storage', handleStorageSync);
      }
      unsubscribe();
    };
  }, []);

  const rawActiveGroup = useMemo(() => {
    if (groups.length === 0) return null;
    return groups.find((g) => g.id === activeGroupId) || groups[0];
  }, [groups, activeGroupId]);

  const {
    history,
    historyLimit,
    hasMoreHistory,
    onLoadMoreHistory,
    lookupHistoryForDate,
    activeDailyStatesByDate,
    applyOptimisticDailyCompletion,
    rollbackOptimisticDailyCompletion,
  } = useDailyStatesAndHistory({
    activeGroupId: rawActiveGroup?.id || '',
    dashboardDate,
    distributionDate,
    onSyncError: setSyncError,
  });

  const activeGroup = useMemo(
    () => mergeGroupWithDailyStates(rawActiveGroup, activeDailyStatesByDate),
    [rawActiveGroup, activeDailyStatesByDate]
  );

  // Keep activeGroupId valid when groups sync from Firestore
  useEffect(() => {
    if (groupsLoaded && groups.length > 0 && !groups.some((g) => g.id === activeGroupId)) {
      setActiveGroupId(groups[0].id);
    }
  }, [groupsLoaded, groups, activeGroupId]);

  // Validate persisted Leader session against synced Firestore groups
  useEffect(() => {
    if (!groupsLoaded || !authSession) return;
    const matched = groups.find(
      (g) =>
        g.id === authSession.groupId &&
        g.leaderAccount?.username?.toLowerCase() === String(authSession.username).toLowerCase()
    );
    if (!matched) {
      setAuthSession(null);
    }
  }, [groupsLoaded, groups, authSession]);

  const canEditActiveGroup = Boolean(
    authSession && activeGroup && authSession.groupId === activeGroup.id
  );
  const telegramSessionActive = Boolean(
    activeGroup?.id && serverAuthGroupId === activeGroup.id
  );
  const safeTab =
    !canEditActiveGroup && !VIEWER_ALLOWED_TABS.has(activeTab) ? 'dashboard' : activeTab;

  const activeGroupRef = useRef(activeGroup);
  activeGroupRef.current = activeGroup;
  const activeGroupIdRef = useRef(activeGroupId);
  activeGroupIdRef.current = activeGroupId;
  const historyRef = useRef(history);
  historyRef.current = history;
  const distributionDateRef = useRef(distributionDate);
  distributionDateRef.current = distributionDate;
  const dashboardDateRef = useRef(dashboardDate);
  dashboardDateRef.current = dashboardDate;
  const canEditActiveGroupRef = useRef(canEditActiveGroup);
  canEditActiveGroupRef.current = canEditActiveGroup;
  const lockedCellsByGroupRef = useRef(lockedCellsByGroup);
  lockedCellsByGroupRef.current = lockedCellsByGroup;
  const telegramStatusRef = useRef(telegramStatus);
  telegramStatusRef.current = telegramStatus;
  const serverAuthGroupIdRef = useRef(serverAuthGroupId);
  serverAuthGroupIdRef.current = serverAuthGroupId;
  const deliveredMatrixHashesRef = useRef(deliveredMatrixHashes);
  deliveredMatrixHashesRef.current = deliveredMatrixHashes;
  const activeTabRef = useRef(safeTab);
  activeTabRef.current = safeTab;

  // Enforce Viewer tab restrictions when not logged in as Leader of the active group
  useEffect(() => {
    if (!canEditActiveGroup && !VIEWER_ALLOWED_TABS.has(activeTab)) {
      setActiveTab('dashboard');
    }
  }, [canEditActiveGroup, activeTab]);

  useEffect(() => {
    if ((activeTab === 'settings' || activeTab === 'notifications') && activeGroup?.id) {
      void refreshTelegramStatus(activeGroup.id, { checkHealth: canEditActiveGroup });
    }
  }, [activeTab, activeGroup?.id, canEditActiveGroup]);

  useEffect(() => {
    if (activeGroup?.id) {
      saveToStorage(STORAGE_KEYS.ACTIVE_GROUP_ID, activeGroup.id);
    }
  }, [activeGroup?.id]);

  useEffect(() => {
    const target = chooseAuthStorageTarget(authSession);
    if (target === 'local') {
      saveToStorage(STORAGE_KEYS.AUTH_SESSION, authSession);
      removeFromSessionStorage(STORAGE_KEYS.AUTH_SESSION);
    } else if (target === 'session') {
      saveToSessionStorage(STORAGE_KEYS.AUTH_SESSION, authSession);
      removeFromStorage(STORAGE_KEYS.AUTH_SESSION);
    } else {
      removeFromStorage(STORAGE_KEYS.AUTH_SESSION);
      removeFromSessionStorage(STORAGE_KEYS.AUTH_SESSION);
    }
  }, [authSession]);

  useEffect(() => {
    const timer = setTimeout(() => {
      saveToStorage(STORAGE_KEYS.LOCKED_CELLS, lockedCellsByGroup);
    }, 250);
    return () => clearTimeout(timer);
  }, [lockedCellsByGroup]);

  const currentDistributionDate = distributionDate || getCapDayDateString();
  const currentLockKey = activeGroup?.id
    ? `${activeGroup.id}:${currentDistributionDate}`
    : '';
  const currentLockKeyRef = useRef(currentLockKey);
  currentLockKeyRef.current = currentLockKey;
  const currentAlternativesKey = currentLockKey;
  const currentAlternativesKeyRef = useRef(currentAlternativesKey);
  currentAlternativesKeyRef.current = currentAlternativesKey;

  // Mirror server-synced lockedCells for the active date into local state for cross-device sync
  const syncedDateLockedCells = activeGroup?.dailyDrafts?.[currentDistributionDate]?.lockedCells;
  useEffect(() => {
    if (!activeGroup?.id || !currentLockKey) return;
    if ((pendingGroupEditsRef.current.get(activeGroup.id) || 0) > 0) return;
    if (!syncedDateLockedCells || typeof syncedDateLockedCells !== 'object') return;
    const cleanSynced = sanitizeLockedCells(syncedDateLockedCells);
    setLockedCellsByGroup((prev) => {
      const existing = prev[currentLockKey] || {};
      if (JSON.stringify(existing) === JSON.stringify(cleanSynced)) return prev;
      return { ...prev, [currentLockKey]: cleanSynced };
    });
  }, [activeGroup?.id, currentLockKey, syncedDateLockedCells]);

  const members = activeGroup?.members || [];
  const allCampaigns = useMemo(
    () => sortOffersByPointsDesc(activeGroup?.campaigns || []),
    [activeGroup?.campaigns]
  );
  const settings = activeGroup?.settings || DEFAULT_SETTINGS;

  const activeDateState = useMemo(
    () =>
      resolveDateDistributionState({
        dateStr: currentDistributionDate,
        todayStr: getCapDayDateString(),
        dailyDrafts: activeGroup?.dailyDrafts || {},
        history,
        masterCampaigns: allCampaigns,
        members,
        legacyMatrix: activeGroup?.matrix,
      }),
    [
      currentDistributionDate,
      activeGroup?.dailyDrafts,
      history,
      allCampaigns,
      members,
      activeGroup?.matrix,
    ]
  );

  const campaigns = activeDateState.campaigns;
  const matrix = activeDateState.matrix;
  const dateStateSource = activeDateState.source;

  useEffect(() => {
    if (!groupsLoaded || !activeGroup?.id || !currentLockKey) return;
    const validCampIds = new Set(campaigns.map((c) => c.id));
    const validMemIds = new Set((activeGroup.members || []).map((m) => m.id));
    setLockedCellsByGroup((prev) => {
      const currentGroupLocks = prev[currentLockKey];
      if (!currentGroupLocks || typeof currentGroupLocks !== 'object') return prev;
      let changed = false;
      const cleaned = {};
      for (const [campId, memMap] of Object.entries(currentGroupLocks)) {
        if (!validCampIds.has(campId) || !memMap || typeof memMap !== 'object') {
          changed = true;
          continue;
        }
        const nextMemMap = {};
        for (const [memId, locked] of Object.entries(memMap)) {
          if (validMemIds.has(memId) && locked) {
            nextMemMap[memId] = true;
          } else {
            changed = true;
          }
        }
        if (Object.keys(nextMemMap).length > 0) {
          cleaned[campId] = nextMemMap;
        } else {
          changed = true;
        }
      }
      if (!changed) return prev;
      return { ...prev, [currentLockKey]: cleaned };
    });
  }, [groupsLoaded, activeGroup?.id, currentLockKey, campaigns, activeGroup?.members]);

  const isDistributeTab = safeTab === 'distribute';

  const stats = useMemo(
    () =>
      isDistributeTab
        ? computeDistributionStats(matrix, campaigns, members, currentDistributionDate)
        : null,
    [isDistributeTab, matrix, campaigns, members, currentDistributionDate]
  );

  const rolloverInfo = useMemo(
    () =>
      isDistributeTab
        ? computeRolloverPointOffsets(history, members, currentDistributionDate)
        : { offsetsByMemberId: {} },
    [isDistributeTab, history, members, currentDistributionDate]
  );

  const activeGroupTelegramStatus = useMemo(() => {
    const entry = activeGroup?.id ? telegramStatus.byGroup?.[activeGroup.id] : null;
    if (entry) return entry;
    return {
      configured: Boolean(telegramStatus.defaultConfigured),
      source: telegramStatus.defaultConfigured ? 'env_default' : 'none',
      botUsername: '',
      tokenMasked: '',
      encryptedAtRest: Boolean(telegramStatus.defaultConfigured),
      decryptError: false,
      schedulerState: null,
    };
  }, [activeGroup?.id, telegramStatus]);

  const currentDistributionMatrixHash = useMemo(
    () =>
      isDistributeTab
        ? computeDistributionVisualHash({
            dateStr: currentDistributionDate,
            campaigns,
            members,
            matrix,
          })
        : '',
    [isDistributeTab, currentDistributionDate, campaigns, members, matrix]
  );

  const deliveredEntryForCurrentDate = useMemo(() => {
    if (!isDistributeTab || !activeGroup?.id) return null;
    const memKey = `${activeGroup.id}:${currentDistributionDate}`;
    const localEntry = deliveredMatrixHashes[memKey];
    const sched = activeGroupTelegramStatus?.schedulerState;
    if (
      sched?.lastDistributionSentDate === currentDistributionDate &&
      sched?.lastDistributionMatrixHash
    ) {
      if (localEntry?.matrixHash === currentDistributionMatrixHash) return localEntry;
      return {
        matrixHash: sched.lastDistributionMatrixHash,
        sentAt: sched.lastDistributionSentAt || '',
      };
    }
    return localEntry || null;
  }, [
    isDistributeTab,
    activeGroup?.id,
    currentDistributionDate,
    currentDistributionMatrixHash,
    deliveredMatrixHashes,
    activeGroupTelegramStatus?.schedulerState,
  ]);

  const isTelegramDeliveredForCurrentMatrix = Boolean(
    deliveredEntryForCurrentDate &&
      deliveredEntryForCurrentDate.matrixHash === currentDistributionMatrixHash
  );
  const telegramSentAtForCurrentDate = deliveredEntryForCurrentDate?.sentAt || '';

  const refreshTelegramStatus = useCallback(
    async (
      targetGroupId = activeGroupRef.current?.id || '',
      { checkHealth = false } = {}
    ) => {
      const status = await fetchTelegramServerStatus(targetGroupId, { checkHealth });
      if (!status.ok) return;
      if (status.serverNowMs) {
        setVietnamServerTimeOffsetMs(status.serverNowMs);
      }
      setTelegramStatus((prev) => ({
        ...prev,
        checked: true,
        configured: status.configured,
        defaultConfigured: status.defaultConfigured,
        encryptionEnvConfigured: status.encryptionEnvConfigured,
        encryptionKeySource: status.encryptionKeySource || 'none',
        encryptionKeyFingerprint: status.encryptionKeyFingerprint || '',
        sessionSecretPersistent: Boolean(status.sessionSecretPersistent),
        sessionSecretSource: status.sessionSecretSource || 'ephemeral',
        cronSecretConfigured: Boolean(status.cronSecretConfigured),
        botHealth: checkHealth ? status.botHealth : prev.botHealth,
        publicBaseUrl: status.publicBaseUrl || '',
        byGroup: status.byGroup || {},
        serverDateVN: status.serverDateVN || '',
        serverTimeVN: status.serverTimeVN,
      }));
    },
    []
  );

  const formatSyncErrorMessage = useCallback((error, fallbackMsg) => {
    const raw = error instanceof Error ? error.message : String(error || '');
    const lower = raw.toLowerCase();
    if (lower.includes('quota exceeded')) {
      return 'Đã vượt hạn mức Firestore hôm nay (Quota exceeded). Hạn mức sẽ tự đặt lại vào ngày mai.';
    }
    if (lower.includes('offline') || lower.includes('network') || lower.includes('unavailable')) {
      return 'Kết nối mạng không ổn định. Vui lòng kiểm tra Internet rồi thử lại.';
    }
    if (lower.includes('permission_denied') || lower.includes('permission-denied')) {
      return 'Dữ liệu chưa hợp lệ hoặc máy chủ từ chối ghi. Vui lòng tải lại trang và thử lại.';
    }
    return fallbackMsg;
  }, []);

  const enqueueGroupAction = useCallback(
    (groupId, taskFn) => {
      const key = String(groupId || 'default');
      beginPendingCount(pendingGroupEditsRef, key);
      const prev = groupActionQueuesRef.current.get(key) || Promise.resolve();
      const next = prev
        .catch(() => false)
        .then(() => taskFn())
        .finally(() => {
          endPendingCount(pendingGroupEditsRef, key);
        });
      const cleanup = next.finally(() => {
        if (groupActionQueuesRef.current.get(key) === cleanup) {
          groupActionQueuesRef.current.delete(key);
        }
      });
      groupActionQueuesRef.current.set(key, cleanup);
      return next;
    },
    [beginPendingCount, endPendingCount]
  );

  const cancelPendingCellEdits = useCallback((groupId = null) => {
    const pending = pendingCellFlushRef.current;
    if (!pending) return;
    if (groupId && pending.groupId && pending.groupId !== groupId) return;
    clearTimeout(pending.timer);
    pendingCellFlushRef.current = null;
  }, []);

  const flushPendingCellEdits = useCallback(async () => {
    const pending = pendingCellFlushRef.current;
    if (!pending) return true;
    pendingCellFlushRef.current = null;
    clearTimeout(pending.timer);
    return pending.flush();
  }, []);

  useEffect(() => {
    return () => {
      if (pendingCellFlushRef.current?.timer) {
        clearTimeout(pendingCellFlushRef.current.timer);
      }
    };
  }, []);

  const promptLeaderReauthOn401 = useCallback(
    (targetGroup = activeGroupRef.current, customMsg = '') => {
      setServerAuthGroupId(null);
      setLoginPreselectGroup(targetGroup || activeGroupRef.current);
      setLoginModalOpen(true);
      messageApi.warning(
        customMsg ||
          'Phiên đăng nhập Leader trên máy chủ đã hết hạn. Vui lòng xác nhận lại mật khẩu Leader.'
      );
    },
    [messageApi]
  );

  const requireLeaderPermission = useCallback(() => {
    if (canEditActiveGroupRef.current) return true;
    const current = activeGroupRef.current;
    messageApi.warning(`Vui lòng đăng nhập tài khoản Leader của ${current?.name} để chỉnh sửa.`);
    setLoginPreselectGroup(current);
    setLoginModalOpen(true);
    return false;
  }, [messageApi]);

  const requestTelegramReauth = useCallback(
    (pendingAction, targetGroup = activeGroupRef.current) => {
      pendingTelegramActionRef.current = pendingAction || null;
      setServerAuthGroupId(null);
      setLoginPreselectGroup(targetGroup || activeGroupRef.current);
      setLoginModalOpen(true);
      messageApi.info('Vui lòng xác nhận mật khẩu Leader để kích hoạt phiên gửi Telegram.');
    },
    [messageApi]
  );

  const updateActiveGroup = useCallback(
    async (updater, newPassword = '', options = {}) => {
      const targetId = activeGroupRef.current?.id;
      if (!targetId) return false;
      const currentGroup =
        groupsRef.current.find((g) => g.id === targetId) || activeGroupRef.current;
      if (!currentGroup) return false;

      cancelPendingCellEdits(targetId);

      if ((pendingGroupEditsRef.current.get(targetId) || 0) === 0) {
        rollbackSnapshotByGroupRef.current.set(targetId, currentGroup);
      }

      const nextGroup = updater(currentGroup);
      commitGroupsState((prev) =>
        prev.map((g) => (g.id === targetId ? nextGroup : g))
      );

      return enqueueGroupAction(targetId, async () => {
        const expectedUpdatedAtMs =
          options.expectedUpdatedAtMs ??
          (lastKnownUpdatedAtByGroupRef.current.get(targetId) || nextGroup.updatedAtMs || 0);
        const requestOptions = {
          ...options,
          expectedUpdatedAtMs,
          enforceConflictCheck: false,
          forceOverwrite: true,
        };
        const prePatchFirestoreTs =
          lastObservedFirestoreTsByGroupRef.current.get(targetId) || 0;

        const res = await updateGroupOnServer(targetId, nextGroup, newPassword, requestOptions);
        const remainingInQueue = pendingGroupEditsRef.current.get(targetId) || 1;
        if (!res.ok) {
          if (remainingInQueue <= 1 || res.status === 401) {
            const rollbackGroup = rollbackSnapshotByGroupRef.current.get(targetId) || currentGroup;
            rollbackSnapshotByGroupRef.current.delete(targetId);
            commitGroupsState((prev) =>
              prev.map((g) => (g.id === targetId ? rollbackGroup : g))
            );
          }
          if (res.status === 401) {
            promptLeaderReauthOn401(currentGroup);
          } else {
            messageApi.error(
              res.error || 'Không thể đồng bộ thay đổi lên máy chủ. Vui lòng thử lại.'
            );
          }
          return false;
        }
        if (remainingInQueue <= 1) {
          rollbackSnapshotByGroupRef.current.delete(targetId);
        }
        recentWriteGuardByGroupRef.current.set(targetId, {
          prePatchFirestoreTs,
          patchDoneAtMs: Date.now(),
        });
        if (res.updatedAtMs) {
          lastKnownUpdatedAtByGroupRef.current.set(targetId, res.updatedAtMs);
        }
        if (res.session && authSessionRef.current?.groupId === targetId) {
          setAuthSession(res.session);
        }
        return true;
      });
    },
    [
      cancelPendingCellEdits,
      commitGroupsState,
      enqueueGroupAction,
      messageApi,
      promptLeaderReauthOn401,
    ]
  );

  const notify = useCallback(
    (type, text) => {
      if (type === 'error') messageApi.error(text);
      else if (type === 'warning') messageApi.warning(text);
      else messageApi.success(text);
    },
    [messageApi]
  );
  // Auth Handlers (verified authoritatively via server /api/auth/login)
  const handleLogin = useCallback(
    async (username, password, rememberMe = false) => {
      try {
        const serverRes = await loginLeaderOnServer(username, password, rememberMe);
        if (!serverRes.ok || !serverRes.session) {
          messageApi.error(
            serverRes.status === 0
              ? serverRes.error || 'Không thể kết nối máy chủ để xác thực Leader. Vui lòng thử lại.'
              : serverRes.error || 'Sai tên đăng nhập hoặc mật khẩu Leader.'
          );
          return false;
        }

        const matchedGroup = groupsRef.current.find((g) => g.id === serverRes.session.groupId);
        expiredNoticeShownRef.current = false;
        setAuthSession(serverRes.session);
        setActiveGroupId(serverRes.session.groupId);
        setServerAuthGroupId(serverRes.session.groupId);
        messageApi.success(
          `Đã đăng nhập quyền Nhóm trưởng: ${matchedGroup?.name || serverRes.session.displayName}`
        );

        const pending = pendingTelegramActionRef.current;
        const result = serverRes;
        if (pending && serverRes.ok && pending.groupId === result.session.groupId) {
          pendingTelegramActionRef.current = null;
          void (async () => {
            if (pending.type === 'test') {
              await handleTestTelegram(pending.groupId, pending.chatId, {
                botToken: pending.botToken || '',
                allowReauthPrompt: false,
              });
            } else if (pending.type === 'saveToken') {
              await handleSaveGroupTelegramBotToken(pending.groupId, pending.botToken, {
                allowReauthPrompt: false,
              });
            } else if (pending.type === 'deleteToken') {
              await handleDeleteGroupTelegramBotToken(pending.groupId, {
                allowReauthPrompt: false,
              });
            } else if (pending.type === 'photo') {
              const meta = {
                distributionDate: pending.distributionDate,
                matrixHash: pending.matrixHash,
              };
              let sentAsPhoto = false;
              let tgRes = await sendTelegramPhoto(
                pending.groupId,
                pending.imageBase64,
                pending.caption,
                pending.replyMarkup || null,
                meta
              );
              if (tgRes.ok) {
                sentAsPhoto = true;
              } else if (pending.fallbackCaption && pending.fallbackCaption !== pending.caption && !tgRes.fatalPermission) {
                tgRes = await sendTelegramPhoto(
                  pending.groupId,
                  pending.imageBase64,
                  pending.fallbackCaption,
                  pending.replyMarkup || null,
                  meta
                );
                if (tgRes.ok) {
                  sentAsPhoto = true;
                }
              }
              if (!sentAsPhoto && !tgRes.fatalPermission && pending.compactImageBase64 && pending.compactImageBase64 !== pending.imageBase64) {
                tgRes = await sendTelegramPhoto(
                  pending.groupId,
                  pending.compactImageBase64,
                  pending.fallbackCaption || pending.caption,
                  pending.replyMarkup || null,
                  meta
                );
                if (!tgRes.ok && !tgRes.fatalPermission && (tgRes.status === 0 || tgRes.status >= 500 || tgRes.status === 429)) {
                  await new Promise((r) => setTimeout(r, 1200));
                  tgRes = await sendTelegramPhoto(
                    pending.groupId,
                    pending.compactImageBase64,
                    pending.fallbackCaption || pending.caption,
                    pending.replyMarkup || null,
                    meta
                  );
                }
                if (tgRes.ok) {
                  sentAsPhoto = true;
                }
              }
              const photoError = !sentAsPhoto ? tgRes.error : '';
              if (!sentAsPhoto && pending.fallbackMessage) {
                console.warn('[Telegram sendPhoto reauth] Falling back to text notification:', photoError || tgRes.status);
                tgRes = await sendTelegramNotification(
                  pending.groupId,
                  pending.fallbackMessage,
                  pending.replyMarkup || null,
                  meta
                );
              }
              if (tgRes.ok) {
                if (pending.distributionDate && pending.matrixHash) {
                  setDeliveredMatrixHashes((prev) => ({
                    ...prev,
                    [`${pending.groupId}:${pending.distributionDate}`]: {
                      matrixHash: pending.matrixHash,
                      sentAt: new Date().toISOString(),
                    },
                  }));
                  void refreshTelegramStatus(pending.groupId);
                }
                if (sentAsPhoto) {
                  messageApi.success(
                    pending.successMessage ||
                      `${getDefaultBotLabel(pending.groupId)} đã gửi ảnh bảng chia cap vào Group Telegram.`
                  );
                } else {
                  messageApi.warning(
                    `${getDefaultBotLabel(pending.groupId)} chưa gửi được ảnh (${photoError || 'lỗi tải ảnh'}), đã gửi tin nhắn văn bản dự phòng vào Group Telegram.`,
                    7
                  );
                }
              } else {
                messageApi.warning(`Chưa gửi được Telegram: ${tgRes.error || photoError}`);
              }
            } else if (pending.type === 'notify') {
              const meta = {
                distributionDate: pending.distributionDate,
                matrixHash: pending.matrixHash,
              };
              const tgRes = await sendTelegramNotification(
                pending.groupId,
                pending.message,
                pending.replyMarkup || null,
                meta
              );
              if (tgRes.ok) {
                if (pending.distributionDate && pending.matrixHash) {
                  setDeliveredMatrixHashes((prev) => ({
                    ...prev,
                    [`${pending.groupId}:${pending.distributionDate}`]: {
                      matrixHash: pending.matrixHash,
                      sentAt: new Date().toISOString(),
                    },
                  }));
                  void refreshTelegramStatus(pending.groupId);
                }
                messageApi.success(
                  pending.successMessage || 'Đã gửi thông báo bảng chia cap vào Group Telegram.'
                );
              } else {
                messageApi.warning(`Chưa gửi được Telegram: ${tgRes.error}`);
              }
            }
          })();
        } else if (pending) {
          pendingTelegramActionRef.current = null;
        }

        return true;
      } catch {
        messageApi.error('Lỗi xác thực tài khoản Leader. Vui lòng thử lại.');
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messageApi, refreshTelegramStatus]
  );

  const handleLogout = useCallback(() => {
    void logoutLeaderOnServer();
    setAuthSession(null);
    setServerAuthGroupId(null);
    pendingTelegramActionRef.current = null;
    if (!VIEWER_ALLOWED_TABS.has(activeTabRef.current)) {
      setActiveTab('dashboard');
    }
    messageApi.info('Đã chuyển sang chế độ người xem (Xem chia cap, Quản lý ca làm & Nhóm).');
  }, [messageApi]);

  const handleChangeLeaderPassword = useCallback(
    async (currentPassword, newPassword) => {
      const currentGroup = activeGroupRef.current;
      if (!currentGroup || !canEditActiveGroupRef.current) {
        return { ok: false, error: 'Bạn cần đăng nhập quyền Leader của nhóm này.' };
      }
      try {
        const res = await changeLeaderPasswordOnServer(
          currentGroup.id,
          currentPassword,
          newPassword
        );
        if (res?.ok) {
          if (res.session) {
            setAuthSession(res.session);
            setServerAuthGroupId(currentGroup.id);
          }
          messageApi.success(
            `Đã đổi mật khẩu Leader cho ${currentGroup.name} và tự động đăng xuất mọi thiết bị khác.`
          );
          return { ok: true };
        }
        if (res?.status === 401) {
          promptLeaderReauthOn401(currentGroup);
        }
        return { ok: false, error: res?.error || 'Không thể đổi mật khẩu.' };
      } catch {
        return { ok: false, error: 'Lỗi hệ thống khi cập nhật mật khẩu.' };
      }
    },
    [messageApi, promptLeaderReauthOn401]
  );

  const handleResetGroupPassword = useCallback(
    async (targetGroupId, newPassword) => {
      const session = authSessionRef.current;
      if (!session || session.groupId !== 'group-1') {
        return { ok: false, error: 'Chỉ Leader Nhóm 1 mới có quyền đặt lại mật khẩu cho nhóm khác.' };
      }
      try {
        const res = await resetGroupPasswordByGroupOneOnServer(targetGroupId, newPassword);
        if (res?.ok) {
          const targetGrp = groupsRef.current.find((g) => g.id === targetGroupId);
          messageApi.success(
            `Đã đặt lại mật khẩu Leader cho ${targetGrp?.name || targetGroupId}.`
          );
          return { ok: true };
        }
        if (res?.status === 401) {
          promptLeaderReauthOn401(
            groupsRef.current.find((g) => g.id === 'group-1') || activeGroupRef.current
          );
        }
        return { ok: false, error: res?.error || 'Không thể đặt lại mật khẩu cho nhóm này.' };
      } catch {
        return { ok: false, error: 'Lỗi hệ thống khi đặt lại mật khẩu nhóm.' };
      }
    },
    [messageApi, promptLeaderReauthOn401]
  );

  // Group CRUD (persisted through authenticated server gateway -> Firestore)
  const pruneGroupScopedCaches = useCallback(
    (groupId) => {
      if (!groupId) return;
      const prefix = `${groupId}:`;
      clearUndoForGroup(groupId);
      setLockedCellsByGroup((prev) => {
        const next = {};
        for (const [k, v] of Object.entries(prev || {})) {
          if (!k.startsWith(prefix)) next[k] = v;
        }
        return next;
      });
      setAlternativesByGroup((prev) => {
        const next = {};
        for (const [k, v] of Object.entries(prev || {})) {
          if (!k.startsWith(prefix) && k !== groupId) next[k] = v;
        }
        return next;
      });
      setDeliveredMatrixHashes((prev) => {
        const next = {};
        for (const [k, v] of Object.entries(prev || {})) {
          if (!k.startsWith(prefix)) next[k] = v;
        }
        return next;
      });
    },
    [clearUndoForGroup]
  );

  const handleCreateGroup = useCallback(
    async ({
      name,
      description,
      leaderDisplayName,
      leaderUsername,
      leaderPassword,
      telegramEnabled,
      telegramChatId,
      telegramBotToken,
    }) => {
      try {
        const takenCheck = await checkLeaderUsernameOnServer(leaderUsername);
        if (takenCheck.ok && takenCheck.taken) {
          messageApi.error(`Tài khoản "${leaderUsername}" đã tồn tại. Vui lòng chọn tên đăng nhập khác.`);
          return false;
        }

        const newId = createId('group');
        const newCampaigns = [];
        const newMembers = [
          {
            id: createId('mem'),
            name: leaderDisplayName.replace(/\s*\(.*?\)\s*/g, '').trim() || 'Leader',
            isLeader: true,
            isNew: false,
            active: true,
            priority: 'normal',
            shifts: ['ca1', 'ca2', 'ca3'],
            shiftSchedule: { [getTodayDateString()]: ['ca1', 'ca2', 'ca3'] },
          },
        ];
        const newMatrix = createEmptyMatrix(newCampaigns, newMembers);

        const newGroup = {
          id: newId,
          name,
          description,
          leaderAccount: {
            username: leaderUsername,
            displayName: leaderDisplayName,
          },
          members: newMembers,
          campaigns: newCampaigns,
          customFolders: [],
          matrix: newMatrix,
          autoBackup: newMatrix,
          settings: {
            ...DEFAULT_SETTINGS,
            telegramEnabled: Boolean(telegramEnabled),
            telegramChatId: String(telegramChatId || '').trim(),
          },
        };

        const created = await createGroupOnServer(newGroup, leaderPassword);
        if (!created.ok) {
          messageApi.error(created.error || 'Không thể tạo nhóm mới trên cơ sở dữ liệu.');
          return false;
        }

        const resolvedGroupId = created.groupId || newId;
        const resolvedLeader = created.leaderAccount || newGroup.leaderAccount;
        const optimisticGroup = {
          id: resolvedGroupId,
          name,
          description,
          leaderAccount: resolvedLeader,
          members: newMembers,
          campaigns: newCampaigns,
          customFolders: [],
          matrix: newMatrix,
          autoBackup: newMatrix,
          completions: {},
          dailyDrafts: {},
          settings: newGroup.settings,
          createdAtMs: Date.now(),
        };
        commitGroupsState((prev) =>
          prev.some((g) => g.id === resolvedGroupId) ? prev : [...prev, optimisticGroup]
        );
        setActiveGroupId(resolvedGroupId);
        setAuthSession(
          created.session || {
            username: resolvedLeader.username,
            displayName: resolvedLeader.displayName,
            groupId: resolvedGroupId,
          }
        );
        setServerAuthGroupId(resolvedGroupId);

        const cleanBotToken = String(telegramBotToken || '').trim();
        if (cleanBotToken) {
          const botRes = await saveGroupTelegramBotToken(resolvedGroupId, cleanBotToken);
          if (!botRes.ok) {
            messageApi.warning(
              `Đã tạo nhóm, nhưng chưa lưu được Bot Token riêng: ${botRes.error}`
            );
          }
        }
        void refreshTelegramStatus(resolvedGroupId);
        return true;
      } catch {
        messageApi.error('Không thể tạo nhóm mới trên cơ sở dữ liệu.');
        return false;
      }
    },
    [commitGroupsState, messageApi, refreshTelegramStatus]
  );

  const handleSaveGroupTelegramBotToken = useCallback(
    async (groupId, botToken, { allowReauthPrompt = true } = {}) => {
      const cleanToken = String(botToken || '').trim();
      if (!isValidTelegramBotToken(cleanToken)) {
        messageApi.error(
          'Bot Token không hợp lệ. Token từ @BotFather thường có dạng 123456789:AAH...'
        );
        return { ok: false, error: 'Định dạng Bot Token không hợp lệ.' };
      }
      const res = await saveGroupTelegramBotToken(groupId, cleanToken);
      const currentActiveId = activeGroupRef.current?.id;
      if (res.ok) {
        setServerAuthGroupId(groupId);
        if (res.groupStatus) {
          setTelegramStatus((prev) => ({
            ...prev,
            configured: groupId === currentActiveId ? res.groupStatus.configured : prev.configured,
            byGroup: {
              ...(prev.byGroup || {}),
              [groupId]: {
                ...(prev.byGroup?.[groupId] || {}),
                ...res.groupStatus,
              },
            },
          }));
        } else {
          void refreshTelegramStatus(groupId);
        }
        const botLabel = res.botUsername ? `@${res.botUsername}` : 'Bot riêng';
        messageApi.success(`Đã xác minh và lưu ${botLabel} cho nhóm!`);
      } else if (res.status === 401) {
        if (allowReauthPrompt) {
          const targetGroup =
            groupsRef.current.find((g) => g.id === groupId) || activeGroupRef.current;
          requestTelegramReauth({ type: 'saveToken', groupId, botToken: cleanToken }, targetGroup);
        } else {
          messageApi.warning(res.error || 'Vui lòng đăng nhập lại Leader để lưu Bot Token.');
        }
      } else {
        messageApi.error(res.error || 'Không thể lưu Bot Token riêng cho nhóm.');
      }
      return res;
    },
    [messageApi, refreshTelegramStatus, requestTelegramReauth]
  );

  const handleDeleteGroupTelegramBotToken = useCallback(
    async (groupId, { allowReauthPrompt = true } = {}) => {
      const res = await deleteGroupTelegramBotToken(groupId);
      const currentActiveId = activeGroupRef.current?.id;
      if (res.ok) {
        setServerAuthGroupId(groupId);
        if (res.groupStatus) {
          setTelegramStatus((prev) => ({
            ...prev,
            configured: groupId === currentActiveId ? res.groupStatus.configured : prev.configured,
            byGroup: {
              ...(prev.byGroup || {}),
              [groupId]: {
                ...(prev.byGroup?.[groupId] || {}),
                ...res.groupStatus,
              },
            },
          }));
        } else {
          void refreshTelegramStatus(groupId);
        }
        messageApi.success('Đã xóa Bot Token riêng của nhóm.');
      } else if (res.status === 401) {
        if (allowReauthPrompt) {
          const targetGroup =
            groupsRef.current.find((g) => g.id === groupId) || activeGroupRef.current;
          requestTelegramReauth({ type: 'deleteToken', groupId }, targetGroup);
        } else {
          messageApi.warning(res.error || 'Vui lòng đăng nhập lại Leader để xóa Bot Token.');
        }
      } else {
        messageApi.error(res.error || 'Không thể xóa Bot Token riêng của nhóm.');
      }
      return res;
    },
    [messageApi, refreshTelegramStatus, requestTelegramReauth]
  );

  const handleTestTelegram = useCallback(
    async (groupId, chatId, { allowReauthPrompt = true, botToken = '' } = {}) => {
      const cleanChatId = String(chatId || '').trim();
      const cleanBotToken = String(botToken || '').trim();
      if (!isValidTelegramChatId(cleanChatId)) {
        messageApi.error('Telegram Group Chat ID không hợp lệ (ví dụ: -1001234567890).');
        return { ok: false, error: 'Telegram Group Chat ID không hợp lệ.' };
      }
      if (cleanBotToken && !isValidTelegramBotToken(cleanBotToken)) {
        messageApi.error('Bot Token vừa nhập chưa đúng định dạng @BotFather (vd: 123456789:AAH...).');
        return { ok: false, error: 'Bot Token không đúng định dạng.' };
      }
      const res = await sendTelegramTestMessage(groupId, cleanChatId, cleanBotToken);
      if (res.ok) {
        setServerAuthGroupId(groupId);
        messageApi.success('Đã gửi tin nhắn thử thành công tới Group Telegram!');
      } else if (res.status === 401) {
        if (allowReauthPrompt) {
          const targetGroup =
            groupsRef.current.find((g) => g.id === groupId) || activeGroupRef.current;
          requestTelegramReauth(
            { type: 'test', groupId, chatId: cleanChatId, botToken: cleanBotToken },
            targetGroup
          );
        } else {
          messageApi.warning(res.error || 'Vui lòng đăng nhập lại Leader để kiểm tra kết nối Telegram.');
        }
      } else {
        messageApi.warning(res.error || 'Chưa gửi được tin nhắn thử Telegram.');
      }
      return res;
    },
    [messageApi, requestTelegramReauth]
  );

  const handleUpdateGroup = useCallback(
    async (groupId, updates, newPassword = '') => {
      try {
        const targetCheck = groupsRef.current.find((g) => g.id === groupId);
        if (!targetCheck) return false;

        if (updates.leaderAccount?.username) {
          const takenCheck = await checkLeaderUsernameOnServer(updates.leaderAccount.username, groupId);
          if (takenCheck.ok && takenCheck.taken) {
            messageApi.error(`Tài khoản "${updates.leaderAccount.username}" đã thuộc về nhóm khác.`);
            return false;
          }
        }

        let updatedSession = null;
        const synced = await enqueueGroupAction(groupId, async () => {
          const existingGroup = groupsRef.current.find((g) => g.id === groupId);
          if (!existingGroup) return false;
          const nextGroup = {
            ...existingGroup,
            ...updates,
            settings: updates.settings
              ? { ...(existingGroup.settings || DEFAULT_SETTINGS), ...updates.settings }
              : existingGroup.settings,
          };
          commitGroupsState((prev) => prev.map((g) => (g.id === groupId ? nextGroup : g)));
          const res = await updateGroupOnServer(groupId, nextGroup, newPassword, {
            preserveLatestMembers: true,
            preserveLatestWorkspace: true,
            syncLeaderCredentials: true,
            enforceConflictCheck: false,
            auditAction: 'group_update',
            auditSummary: `Cập nhật thông tin ${nextGroup.name || groupId}`,
          });
          if (!res.ok) {
            commitGroupsState((prev) => prev.map((g) => (g.id === groupId ? existingGroup : g)));
            if (res.status === 401) {
              promptLeaderReauthOn401(existingGroup);
            } else {
              messageApi.error(res.error || 'Không thể cập nhật thông tin nhóm.');
            }
            return false;
          }
          if (res.updatedAtMs) {
            lastKnownUpdatedAtByGroupRef.current.set(groupId, res.updatedAtMs);
          }
          updatedSession = res.session || null;
          return true;
        });

        if (!synced) return false;

        const currentAuth = authSessionRef.current;
        if (currentAuth?.groupId === groupId && updatedSession) {
          setAuthSession(updatedSession);
          setServerAuthGroupId(groupId);
        } else if (currentAuth?.groupId === groupId && updates.leaderAccount) {
          setAuthSession({
            username: updates.leaderAccount.username,
            displayName: updates.leaderAccount.displayName,
            groupId,
          });
        }

        const cleanBotToken = String(updates.telegramBotToken || '').trim();
        if (cleanBotToken) {
          const botRes = await handleSaveGroupTelegramBotToken(groupId, cleanBotToken, {
            allowReauthPrompt: true,
          });
          if (!botRes?.ok) {
            return botRes?.status === 401;
          }
        } else {
          void refreshTelegramStatus(groupId);
        }
        return true;
      } catch (err) {
        messageApi.error(formatSyncErrorMessage(err, 'Không thể cập nhật thông tin nhóm.'));
        return false;
      }
    },
    [
      commitGroupsState,
      enqueueGroupAction,
      formatSyncErrorMessage,
      handleSaveGroupTelegramBotToken,
      messageApi,
      promptLeaderReauthOn401,
      refreshTelegramStatus,
    ]
  );

  const handleSelectGroup = useCallback(
    (nextGroupId) => {
      void flushPendingCellEdits();
      setActiveGroupId(nextGroupId);
    },
    [flushPendingCellEdits]
  );

  const handleDeleteGroup = useCallback(
    async (groupId) => {
      if (groupsRef.current.length <= 1 || groupId === 'group-1') {
        messageApi.warning('Không thể xóa nhóm mặc định.');
        return;
      }
      try {
        const res = await deleteGroupOnServer(groupId);
        if (!res.ok) {
          if (res.status === 401) {
            const targetGrp = groupsRef.current.find((g) => g.id === groupId) || activeGroupRef.current;
            promptLeaderReauthOn401(targetGrp);
          } else {
            messageApi.error(res.error || 'Không thể xóa nhóm trên cơ sở dữ liệu.');
          }
          return;
        }
        pruneGroupScopedCaches(groupId);
        setTelegramStatus((prev) => {
          if (!prev?.byGroup?.[groupId]) return prev;
          const nextByGroup = { ...prev.byGroup };
          delete nextByGroup[groupId];
          return { ...prev, byGroup: nextByGroup };
        });
        const remaining = groupsRef.current.filter((g) => g.id !== groupId);
        if (activeGroupIdRef.current === groupId && remaining[0]) {
          setActiveGroupId(remaining[0].id);
        }
        if (authSessionRef.current?.groupId === groupId || serverAuthGroupIdRef.current === groupId) {
          if (serverAuthGroupIdRef.current === groupId) {
            setServerAuthGroupId(null);
          }
          if (authSessionRef.current?.groupId === groupId) {
            setAuthSession(null);
          }
          pendingTelegramActionRef.current = null;
        }
        messageApi.success('Đã xóa nhóm.');
      } catch (err) {
        messageApi.error(formatSyncErrorMessage(err, 'Không thể xóa nhóm trên cơ sở dữ liệu.'));
      }
    },
    [formatSyncErrorMessage, messageApi, promptLeaderReauthOn401, pruneGroupScopedCaches]
  );

  const applyDateDraftUpdate = (
    groupObj,
    targetDate,
    nextDateOffers,
    nextDateMatrix,
    nextLockedCells = undefined
  ) => {
    const cleanOffers = sortOffersByPointsDesc(nextDateOffers || []);
    const cleanMatrix = normalizeMatrix(nextDateMatrix, cleanOffers, groupObj.members || []);
    const nextDailyDrafts = updateDailyDraftSingleDate(
      groupObj.dailyDrafts,
      targetDate,
      cleanOffers,
      cleanMatrix,
      undefined,
      nextLockedCells
    );
    const isToday = targetDate === getCapDayDateString();
    return {
      ...groupObj,
      dailyDrafts: nextDailyDrafts,
      ...(isToday
        ? {
            matrix: cleanMatrix,
            autoBackup: cleanMatrix,
          }
        : {}),
    };
  };

  // History & Publishing to Dashboard
  const markDistributionDelivered = useCallback(
    (groupId, targetDate, matrixHash) => {
      if (!groupId || !targetDate || !matrixHash) return;
      setDeliveredMatrixHashes((prev) => ({
        ...prev,
        [`${groupId}:${targetDate}`]: {
          matrixHash,
          sentAt: new Date().toISOString(),
        },
      }));
      void refreshTelegramStatus(groupId);
    },
    [refreshTelegramStatus]
  );

  const dispatchDistributionTelegram = useCallback(
    async ({
      targetGroup,
      targetDate,
      nextStats,
      existingForDate,
      isForceResend = false,
      membersList = null,
      campaignsList = null,
      preRenderedImagePromise = null,
    }) => {
      const fallbackGroup = activeGroupRef.current;
      const resolvedMembers = Array.isArray(membersList)
        ? membersList
        : targetGroup?.members || fallbackGroup?.members || [];
      const resolvedCampaigns = Array.isArray(campaignsList)
        ? campaignsList
        : sortOffersByPointsDesc(targetGroup?.campaigns || []);
      const groupSettings = targetGroup?.settings || {};
      const chatId = String(groupSettings.telegramChatId || '').trim();
      if (!groupSettings.telegramEnabled) {
        if (isForceResend) {
          messageApi.warning('Nhóm đang tắt gửi thông báo Telegram trong Cài đặt.');
        }
        return false;
      }
      if (!isValidTelegramChatId(chatId)) {
        messageApi.warning(
          'Đã lưu bảng cap, nhưng nhóm chưa cấu hình Telegram Group Chat ID hợp lệ trong Cài đặt.'
        );
        return false;
      }

      const tgStatus = telegramStatusRef.current;
      const matrixHash = computeDistributionVisualHash({
        dateStr: targetDate,
        campaigns: resolvedCampaigns,
        members: resolvedMembers,
        matrix: nextStats.matrix,
      });
      const sched = tgStatus.byGroup?.[targetGroup.id]?.schedulerState;
      const localDelivered = deliveredMatrixHashesRef.current[`${targetGroup.id}:${targetDate}`];
      const hasPriorTelegramForDate = Boolean(
        localDelivered || sched?.lastDistributionSentDate === targetDate
      );
      const alreadyDeliveredThisHash =
        localDelivered?.matrixHash === matrixHash ||
        (sched?.lastDistributionSentDate === targetDate &&
          sched?.lastDistributionMatrixHash === matrixHash);

      let diffs = [];
      let hasVisualDiff = false;
      if (existingForDate) {
        diffs = computeDistributionDiff(
          existingForDate,
          {
            members: resolvedMembers,
            campaigns: resolvedCampaigns,
            matrix: nextStats.matrix,
          },
          resolvedCampaigns,
          resolvedMembers
        );
        hasVisualDiff = hasDistributionVisualChanges(
          existingForDate,
          {
            members: resolvedMembers,
            campaigns: resolvedCampaigns,
            matrix: nextStats.matrix,
          },
          targetDate
        );
      }

      if (!isForceResend && alreadyDeliveredThisHash && diffs.length === 0 && !hasVisualDiff) {
        messageApi.info(
          'Bảng chia cap này đã được lưu và gửi lên Telegram trước đó. Bấm "Gửi lại Telegram" nếu bạn muốn gửi lại.'
        );
        return true;
      }

      const shareBaseUrl = resolveAppBaseUrl({
        configuredPublicUrl:
          groupSettings.publicAppUrl || tgStatus.publicBaseUrl || DEFAULT_PUBLIC_APP_URL,
        clientOrigin: typeof window !== 'undefined' ? window.location.origin : '',
        env: tgStatus.publicBaseUrl ? { APP_URL: tgStatus.publicBaseUrl } : {},
      });
      const appLink = buildDashboardShareLink(shareBaseUrl, targetGroup.id, targetDate);
      const isUpdate =
        Boolean(existingForDate) &&
        (diffs.length > 0 ||
          hasVisualDiff ||
          (hasPriorTelegramForDate && !alreadyDeliveredThisHash));
      const customTemplates = groupSettings?.telegramTemplates || {};
      const activeTemplate = isUpdate
        ? customTemplates.capUpdate || ''
        : customTemplates.capPublish || '';

      const replyMarkup = null;
      const botLabel = getDefaultBotLabel(targetGroup.id);

      const fallbackTextMessage =
        isUpdate && diffs.length > 0
          ? formatTelegramDiffMessage({
              groupId: targetGroup.id,
              groupName: targetGroup.name,
              dateStr: targetDate,
              diffs,
              stats: nextStats,
              appLink,
              customTemplate: activeTemplate,
            })
          : formatTelegramDistributionMessage({
              groupId: targetGroup.id,
              groupName: targetGroup.name,
              dateStr: targetDate,
              members: resolvedMembers,
              campaigns: resolvedCampaigns,
              matrix: nextStats.matrix,
              stats: nextStats,
              appLink,
              customTemplate: activeTemplate,
            });

      const imageRenderParams = {
        groupName: targetGroup.name,
        dateStr: targetDate,
        members: resolvedMembers,
        campaigns: resolvedCampaigns,
        matrix: nextStats.matrix,
        stats: nextStats,
      };

      let imagePayload = null;
      try {
        imagePayload = preRenderedImagePromise
          ? await preRenderedImagePromise
          : await renderCapTableImageBlob(imageRenderParams);
        if (!imagePayload) {
          imagePayload =
            (await renderCapTableCompactFallbackBlob(imageRenderParams)) ||
            renderCapTablePngBase64(imageRenderParams) ||
            renderCapTableCompactFallbackBase64(imageRenderParams);
        }
      } catch (renderErr) {
        console.warn('[CAP Image] renderCapTableImageBlob failed:', renderErr);
        try {
          imagePayload =
            (await renderCapTableCompactFallbackBlob(imageRenderParams)) ||
            renderCapTableCompactFallbackBase64(imageRenderParams);
        } catch {
          imagePayload = null;
        }
      }

      const meta = { distributionDate: targetDate, matrixHash };

      if (imagePayload) {
        const caption = formatTelegramPhotoCaption({
          groupId: targetGroup.id,
          groupName: targetGroup.name,
          dateStr: targetDate,
          stats: nextStats,
          diffs,
          isUpdate,
          appLink,
          customTemplate: activeTemplate,
        });
        const defaultCaption = activeTemplate
          ? formatTelegramPhotoCaption({
              groupId: targetGroup.id,
              groupName: targetGroup.name,
              dateStr: targetDate,
              stats: nextStats,
              diffs,
              isUpdate,
              appLink,
              customTemplate: '',
            })
          : caption;
        const successMsg = isUpdate
          ? `${botLabel} đã gửi ảnh bảng chia cap cập nhật vào Group Telegram ${targetGroup.name}.`
          : `${botLabel} đã gửi ảnh bảng chia cap ngày ${formatIsoToDdMmYyyy(targetDate)} vào Group Telegram ${targetGroup.name}.`;

        let tgRes = await sendTelegramPhoto(
          targetGroup.id,
          imagePayload,
          caption,
          replyMarkup,
          meta
        );
        if (!tgRes.ok && tgRes.status !== 401 && !tgRes.fatalPermission && defaultCaption && defaultCaption !== caption) {
          tgRes = await sendTelegramPhoto(
            targetGroup.id,
            imagePayload,
            defaultCaption,
            replyMarkup,
            meta
          );
        }
        if (!tgRes.ok && tgRes.status !== 401 && !tgRes.fatalPermission) {
          let compactPayload = null;
          try {
            compactPayload =
              (await renderCapTableCompactFallbackBlob(imageRenderParams)) ||
              renderCapTableCompactFallbackBase64(imageRenderParams);
          } catch {
            compactPayload = null;
          }
          const retryPayload = compactPayload || imagePayload;
          if (retryPayload) {
            console.warn(
              '[Telegram sendPhoto] Primary upload failed, retrying with compact image:',
              tgRes.error || tgRes.status
            );
            tgRes = await sendTelegramPhoto(
              targetGroup.id,
              retryPayload,
              defaultCaption || caption,
              replyMarkup,
              meta
            );
            if (
              !tgRes.ok &&
              tgRes.status !== 401 &&
              !tgRes.fatalPermission &&
              (tgRes.status === 0 || tgRes.status >= 500 || tgRes.status === 429)
            ) {
              await new Promise((r) => setTimeout(r, 1200));
              tgRes = await sendTelegramPhoto(
                targetGroup.id,
                retryPayload,
                defaultCaption || caption,
                replyMarkup,
                meta
              );
            }
          }
        }
        if (tgRes.ok) {
          setServerAuthGroupId(targetGroup.id);
          markDistributionDelivered(targetGroup.id, targetDate, matrixHash);
          messageApi.success(successMsg);
          return true;
        }
        if (tgRes.status === 401) {
          let compactPayload = null;
          try {
            compactPayload =
              (await renderCapTableCompactFallbackBlob(imageRenderParams)) ||
              renderCapTableCompactFallbackBase64(imageRenderParams);
          } catch {
            compactPayload = null;
          }
          requestTelegramReauth({
            type: 'photo',
            groupId: targetGroup.id,
            imageBase64: imagePayload,
            compactImageBase64: compactPayload,
            caption,
            fallbackCaption: defaultCaption,
            fallbackMessage: fallbackTextMessage,
            replyMarkup,
            distributionDate: targetDate,
            matrixHash,
            successMessage: successMsg,
          });
          return false;
        }

        const photoError = tgRes.error || `HTTP ${tgRes.status || 0}`;
        console.warn('[Telegram sendPhoto] Falling back to text notification:', photoError);
        const fallbackRes = await sendTelegramNotification(
          targetGroup.id,
          fallbackTextMessage,
          replyMarkup,
          meta
        );
        if (fallbackRes.ok) {
          setServerAuthGroupId(targetGroup.id);
          markDistributionDelivered(targetGroup.id, targetDate, matrixHash);
          messageApi.warning(
            `${botLabel} chưa gửi được ảnh (${photoError}), đã gửi tin nhắn văn bản dự phòng vào Group ${targetGroup.name}.`,
            9
          );
          return true;
        }
        messageApi.warning(
          `Đã lưu bảng cap, nhưng chưa gửi được Telegram: ${fallbackRes.error || photoError}`
        );
        return false;
      }

      const successMsg = isUpdate
        ? `${botLabel} đã gửi cập nhật bảng chia cap vào Group Telegram ${targetGroup.name}.`
        : `${botLabel} đã gửi bảng chia cap ngày ${formatIsoToDdMmYyyy(targetDate)} vào Group Telegram ${targetGroup.name}.`;

      const tgRes = await sendTelegramNotification(
        targetGroup.id,
        fallbackTextMessage,
        replyMarkup,
        meta
      );
      if (tgRes.ok) {
        setServerAuthGroupId(targetGroup.id);
        markDistributionDelivered(targetGroup.id, targetDate, matrixHash);
        messageApi.warning(
          `${botLabel} chưa tạo được ảnh bảng cap trên trình duyệt nên đã gửi tin nhắn văn bản dự phòng vào Group ${targetGroup.name}.`,
          9
        );
        return true;
      }
      if (tgRes.status === 401) {
        requestTelegramReauth({
          type: 'notify',
          groupId: targetGroup.id,
          message: fallbackTextMessage,
          replyMarkup,
          distributionDate: targetDate,
          matrixHash,
          successMessage: successMsg,
        });
        return false;
      }
      messageApi.warning(`Đã lưu bảng cap, nhưng chưa gửi được Telegram: ${tgRes.error}`);
      return false;
    },
    [markDistributionDelivered, messageApi, requestTelegramReauth]
  );

  const handleSaveHistory = useCallback(
    async (
      dateStr,
      noteStr = '',
      overrideMatrix = null,
      overwriteHistoryId = null,
      customSuccessMessage = null,
      options = {}
    ) => {
      if (!requireLeaderPermission()) return false;
      if (!options?.skipFlushPending) {
        await flushPendingCellEdits();
      }

      const currentActiveId = activeGroupRef.current?.id;
      const latestGroup =
        groupsRef.current.find((g) => g.id === currentActiveId) || activeGroupRef.current;
      if (!latestGroup) return false;
      const liveHistory = historyRef.current;
      const targetDate = dateStr || distributionDateRef.current || getCapDayDateString();
      const shouldSendTelegram = Boolean(options?.sendTelegram);
      const existingForDateBeforeSave = shouldSendTelegram
        ? getSavedDistributionForDate(liveHistory, targetDate)
        : null;

      const latestMembers = latestGroup.members || [];
      const latestMaster = sortOffersByPointsDesc(latestGroup.campaigns || []);
      const latestDateState = resolveDateDistributionState({
        dateStr: targetDate,
        todayStr: getCapDayDateString(),
        dailyDrafts: latestGroup.dailyDrafts || {},
        history: liveHistory,
        masterCampaigns: latestMaster,
        members: latestMembers,
        legacyMatrix: latestGroup.matrix,
      });
      const latestCampaigns = Array.isArray(options?.overrideCampaigns)
        ? sortOffersByPointsDesc(options.overrideCampaigns)
        : latestDateState.campaigns;
      const targetMatrix = overrideMatrix || latestDateState.matrix;
      const snapStats = computeDistributionStats(
        targetMatrix,
        latestCampaigns,
        latestMembers,
        targetDate
      );

      if (!snapStats.isAllValid) {
        messageApi.warning('Lưu ý: Bản lưu hiện có offer chưa khớp tổng cap.');
      }

      const record = {
        id: createId('hist'),
        date: targetDate,
        note: noteStr,
        savedAt: new Date().toISOString(),
        members: structuredClone(latestMembers),
        campaigns: structuredClone(latestCampaigns),
        matrix: structuredClone(snapStats.matrix),
        stats: {
          assignedTotalCap: snapStats.assignedTotalCap,
          expectedTotalCap: snapStats.expectedTotalCap,
          assignedTotalPoints: snapStats.assignedTotalPoints,
          capSpread: snapStats.capSpread,
          pointSpread: snapStats.pointSpread,
        },
      };

      // Pre-render the cap table image asynchronously while saving history + syncing draft in parallel
      const canPreRenderTelegramImage =
        shouldSendTelegram &&
        Boolean(latestGroup.settings?.telegramEnabled) &&
        isValidTelegramChatId(String(latestGroup.settings?.telegramChatId || '').trim());
      const preRenderedImagePromise = canPreRenderTelegramImage
        ? renderCapTableImageBlob({
            groupName: latestGroup.name,
            dateStr: targetDate,
            members: latestMembers,
            campaigns: latestCampaigns,
            matrix: snapStats.matrix,
            stats: snapStats,
          }).catch(() => null)
        : null;

      try {
        const [histRes, draftSynced] = await Promise.all([
          saveHistoryRecordOnServer(latestGroup.id, record, overwriteHistoryId),
          updateActiveGroup(
            (g) => applyDateDraftUpdate(g, targetDate, latestCampaigns, snapStats.matrix),
            '',
            { preserveLatestMembers: true }
          ),
        ]);
        if (!histRes.ok) {
          if (histRes.status === 401) {
            promptLeaderReauthOn401(latestGroup);
          } else {
            messageApi.error(histRes.error || 'Không thể lưu lịch sử lên máy chủ.');
          }
          return false;
        }
        if (!draftSynced) {
          messageApi.warning(
            `Đã lưu lịch sử ngày ${formatIsoToDdMmYyyy(record.date)}, nhưng chưa đồng bộ được bản nháp lên máy chủ. Vui lòng kiểm tra kết nối và không bấm lưu lại để tránh tạo bản trùng.`,
            8
          );
          setDashboardDate(targetDate);
          return true;
        }
        messageApi.success(
          customSuccessMessage ||
            (overwriteHistoryId
              ? `Đã lưu cập nhật bảng chia cap ngày ${formatIsoToDdMmYyyy(record.date)} vào lịch sử và Dashboard ${latestGroup.name}.`
              : `Đã lưu bảng chia cap ngày ${formatIsoToDdMmYyyy(record.date)} vào lịch sử và hiển thị lên Dashboard ${latestGroup.name}.`)
        );

        if (shouldSendTelegram) {
          const managePublishLoading = !publishingRef.current;
          if (managePublishLoading) {
            publishingRef.current = true;
            setIsPublishingDistribution(true);
          }
          try {
            const updatedGroup =
              groupsRef.current.find((g) => g.id === latestGroup.id) || latestGroup;
            setDashboardDate(targetDate);
            await dispatchDistributionTelegram({
              targetGroup: updatedGroup,
              targetDate,
              nextStats: snapStats,
              existingForDate: existingForDateBeforeSave,
              isForceResend: false,
              membersList: latestMembers,
              campaignsList: latestCampaigns,
              preRenderedImagePromise,
            });
          } finally {
            if (managePublishLoading) {
              publishingRef.current = false;
              setIsPublishingDistribution(false);
            }
          }
        }
        return true;
      } catch (err) {
        messageApi.error(formatSyncErrorMessage(err, 'Không thể lưu lịch sử lên máy chủ.'));
        return false;
      }
    },
    [
      dispatchDistributionTelegram,
      flushPendingCellEdits,
      formatSyncErrorMessage,
      messageApi,
      promptLeaderReauthOn401,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  const handlePublishDistribution = useCallback(
    async (dateStr) => {
      if (!requireLeaderPermission()) return false;
      if (publishingRef.current) return false;

      publishingRef.current = true;
      setIsPublishingDistribution(true);
      try {
        await flushPendingCellEdits();
        const targetDate = dateStr || distributionDateRef.current || getCapDayDateString();
        const existingForDate = getSavedDistributionForDate(historyRef.current, targetDate);

        return await handleSaveHistory(
          targetDate,
          existingForDate?.note || 'Bảng chia cap chính thức',
          null,
          existingForDate?.id || null,
          `Đã lưu bảng chia cap ngày ${formatIsoToDdMmYyyy(targetDate)} vào lịch sử và hiển thị bên Dashboard.`,
          { sendTelegram: true, skipFlushPending: true }
        );
      } finally {
        publishingRef.current = false;
        setIsPublishingDistribution(false);
      }
    },
    [flushPendingCellEdits, handleSaveHistory, requireLeaderPermission]
  );

  const handleResendDistributionTelegram = useCallback(
    async (dateStr) => {
      if (!requireLeaderPermission()) return false;
      const currentActive = activeGroupRef.current;
      if (!currentActive || publishingRef.current) return false;

      publishingRef.current = true;
      setIsPublishingDistribution(true);
      try {
        await flushPendingCellEdits();
        const liveGroup =
          groupsRef.current.find((g) => g.id === currentActive.id) || currentActive;
        const targetDate = dateStr || distributionDateRef.current || getCapDayDateString();
        const liveHistory = historyRef.current;
        const existingForDate = getSavedDistributionForDate(liveHistory, targetDate);
        const liveMembers = liveGroup.members || [];
        const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
        const liveDateState = resolveDateDistributionState({
          dateStr: targetDate,
          todayStr: getCapDayDateString(),
          dailyDrafts: liveGroup.dailyDrafts || {},
          history: liveHistory,
          masterCampaigns: liveMaster,
          members: liveMembers,
          legacyMatrix: liveGroup.matrix,
        });
        const nextStats = computeDistributionStats(
          liveDateState.matrix,
          liveDateState.campaigns,
          liveMembers,
          targetDate
        );
        return await dispatchDistributionTelegram({
          targetGroup: liveGroup,
          targetDate,
          nextStats,
          existingForDate,
          isForceResend: true,
          membersList: liveMembers,
          campaignsList: liveDateState.campaigns,
        });
      } finally {
        publishingRef.current = false;
        setIsPublishingDistribution(false);
      }
    },
    [dispatchDistributionTelegram, flushPendingCellEdits, requireLeaderPermission]
  );

  // Real-time CAP Completion Toggle (allowed for both Viewer & Leader)
  const handleToggleCompletion = useCallback(
    async (offerId, memberId, nextDone, dateOverride = null) => {
      const currentGroup = activeGroupRef.current;
      const targetId = currentGroup?.id;
      if (!targetId) return;
      const targetDate = dateOverride || dashboardDateRef.current || getCapDayDateString();
      const prevCompletions = currentGroup.completions || {};

      applyOptimisticDailyCompletion(targetId, targetDate, offerId, memberId, nextDone);
      commitGroupsState((prev) =>
        prev.map((g) => {
          if (g.id !== targetId) return g;
          const nextComp = { ...(g.completions || {}) };
          const nextDateMap = { ...(nextComp[targetDate] || {}) };
          const nextOfferMap = { ...(nextDateMap[offerId] || {}) };
          if (nextDone) {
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
            nextComp[targetDate] = nextDateMap;
          } else {
            delete nextComp[targetDate];
          }
          return { ...g, completions: nextComp };
        })
      );

      beginPendingCount(pendingCompletionEditsRef, targetId);
      try {
        await toggleCapCompletionInFirestore(targetId, targetDate, offerId, memberId, nextDone);
      } catch (err) {
        rollbackOptimisticDailyCompletion(targetId, targetDate, prevCompletions);
        commitGroupsState((prev) =>
          prev.map((g) => (g.id === targetId ? { ...g, completions: prevCompletions } : g))
        );
        messageApi.error(
          formatSyncErrorMessage(err, 'Không thể đồng bộ trạng thái hoàn thành lên máy chủ.')
        );
      } finally {
        endPendingCount(pendingCompletionEditsRef, targetId);
      }
    },
    [
      applyOptimisticDailyCompletion,
      beginPendingCount,
      commitGroupsState,
      endPendingCount,
      formatSyncErrorMessage,
      messageApi,
      rollbackOptimisticDailyCompletion,
    ]
  );

  // Distribution
  const runDistribution = (customSeed, switchToDistribute = true) => {
    if (!requireLeaderPermission()) return;
    const currentGroup = activeGroupRef.current;
    if (!currentGroup?.id) return;
    cancelPendingCellEdits(currentGroup.id);

    const targetDate = distributionDateRef.current || getCapDayDateString();
    const todayStr = getCapDayDateString();
    const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
    const liveMembers = liveGroup.members || [];
    const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
    const liveDateState = resolveDateDistributionState({
      dateStr: targetDate,
      todayStr,
      dailyDrafts: liveGroup.dailyDrafts || {},
      history: historyRef.current,
      masterCampaigns: liveMaster,
      members: liveMembers,
      legacyMatrix: liveGroup.matrix,
    });
    const liveCampaigns = liveDateState.campaigns;
    const liveMatrix = liveDateState.matrix;
    const liveSettings = liveGroup.settings || DEFAULT_SETTINGS;
    const lockKey = currentLockKeyRef.current;
    const altsKey = currentAlternativesKeyRef.current;
    const groupLocked = lockedCellsByGroupRef.current[lockKey] || {};
    const effectiveRolloverOffsets = computeRolloverPointOffsets(
      historyRef.current,
      liveMembers,
      targetDate
    ).offsetsByMemberId;

    const res = autoDistributeCaps(liveMembers, liveCampaigns, liveSettings, customSeed, targetDate, {
      lockedCells: groupLocked,
      baseMatrix: liveMatrix,
      rolloverOffsets: effectiveRolloverOffsets,
    });
    if (!res.ok) {
      messageApi.error(res.error);
      return;
    }

    pushUndoSnapshot(liveGroup.id, {
      label: 'Chia cap tự động',
      date: targetDate,
      campaigns: liveCampaigns,
      matrix: liveMatrix,
      members: liveMembers,
    });

    void updateActiveGroup(
      (g) => applyDateDraftUpdate(g, targetDate, liveCampaigns, res.matrix),
      '',
      {
        preserveLatestMembers: true,
        auditAction: 'auto_distribute',
        auditSummary: `Tự động chia ${res.stats.assignedTotalCap} cap (${res.stats.assignedTotalPoints.toLocaleString('vi-VN')} point)`,
        auditDate: targetDate,
      }
    );

    startTransition(() => {
      setAlternativesByGroup((prev) => ({
        ...prev,
        [altsKey]: res.alternatives || [],
      }));
      if (switchToDistribute) {
        setActiveTab('distribute');
      }
    });

    messageApi.success(
      `Đã chia ${res.stats.isAllValid ? 'khớp' : 'nháp'} ${res.stats.assignedTotalCap}/${res.stats.expectedTotalCap} cap (${res.stats.assignedTotalPoints.toLocaleString('vi-VN')} point · Lệch cap: ${res.stats.capSpread} · Lệch điểm: ${res.stats.pointSpread} point).`
    );
    if (res.missingShiftWarnings?.hasMissing) {
      const names = res.missingShiftWarnings.missingMembers.map((m) => m.name).join(', ');
      messageApi.warning(
        `Lưu ý: ${res.missingShiftWarnings.missingMembers.length} thành viên chưa có đủ lịch ca (${names}), đang tạm tính theo ca mặc định.`
      );
    }
  };

  const handleAutoDistribute = useCallback(() => {
    seedCounterRef.current += 101;
    runDistribution(seedCounterRef.current, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectAlternative = useCallback((altMatrix) => {
    if (!requireLeaderPermission()) return;
    const currentGroup = activeGroupRef.current;
    if (!currentGroup?.id) return;
    cancelPendingCellEdits(currentGroup.id);

    const targetDate = distributionDateRef.current || getCapDayDateString();
    const todayStr = getCapDayDateString();
    const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
    const liveMembers = liveGroup.members || [];
    const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
    const liveDateState = resolveDateDistributionState({
      dateStr: targetDate,
      todayStr,
      dailyDrafts: liveGroup.dailyDrafts || {},
      history: historyRef.current,
      masterCampaigns: liveMaster,
      members: liveMembers,
      legacyMatrix: liveGroup.matrix,
    });

    pushUndoSnapshot(liveGroup.id, {
      label: 'Đổi phương án gợi ý',
      date: targetDate,
      campaigns: liveDateState.campaigns,
      matrix: liveDateState.matrix,
      members: liveMembers,
    });

    const normalized = normalizeMatrix(altMatrix, liveDateState.campaigns, liveMembers);
    void updateActiveGroup(
      (g) => applyDateDraftUpdate(g, targetDate, liveDateState.campaigns, normalized),
      '',
      {
        preserveLatestMembers: true,
        auditAction: 'auto_distribute',
        auditSummary: `Chọn phương án gợi ý chia cap ngày ${formatIsoToDdMmYyyy(targetDate)}`,
        auditDate: targetDate,
      }
    );
    messageApi.success('Đã chuyển sang phương án phân chia được chọn.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageApi, pushUndoSnapshot]);

  const applyCellMutation = useCallback(
    (campaignId, memberId, resolveNextValue) => {
      const currentGroup = activeGroupRef.current;
      if (!canEditActiveGroupRef.current) {
        messageApi.warning(
          `Vui lòng đăng nhập tài khoản Leader của ${currentGroup?.name} để chỉnh sửa.`
        );
        setLoginPreselectGroup(currentGroup);
        setLoginModalOpen(true);
        return null;
      }
      const targetGroupId = currentGroup?.id;
      if (!targetGroupId) return null;
      const targetDate = distributionDateRef.current || getCapDayDateString();
      const todayStr = getCapDayDateString();
      const isToday = targetDate === todayStr;

      const liveGroup = groupsRef.current.find((g) => g.id === targetGroupId) || currentGroup;
      if (!liveGroup) return null;

      const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
      const liveMembers = liveGroup.members || [];
      const liveDateState = resolveDateDistributionState({
        dateStr: targetDate,
        todayStr,
        dailyDrafts: liveGroup.dailyDrafts || {},
        history: historyRef.current,
        masterCampaigns: liveMaster,
        members: liveMembers,
        legacyMatrix: liveGroup.matrix,
      });
      const prevVal = Number(liveDateState.matrix?.[campaignId]?.[memberId] ?? 0) || 0;
      const cleanVal = Math.max(
        0,
        Math.min(999, Math.floor(Number(resolveNextValue(prevVal)) || 0))
      );
      if (cleanVal === prevVal) {
        return prevVal;
      }

      const burstKey = `${targetGroupId}:${targetDate}`;
      const nowMs = Date.now();
      if (
        cellUndoBurstRef.current.key !== burstKey ||
        nowMs - cellUndoBurstRef.current.atMs > 4000
      ) {
        pushUndoSnapshot(targetGroupId, {
          label: 'Sửa ô cap thủ công',
          date: targetDate,
          campaigns: liveDateState.campaigns,
          matrix: liveDateState.matrix,
          members: liveMembers,
        });
      }
      cellUndoBurstRef.current = { key: burstKey, atMs: nowMs };

      const nextOffers = liveDateState.campaigns;
      const nextDateMatrix = {
        ...liveDateState.matrix,
        [campaignId]: {
          ...(liveDateState.matrix[campaignId] || {}),
          [memberId]: cleanVal,
        },
      };

      // O(1) per-date optimistic draft update (skips re-sanitizing all 14 historical dates)
      commitGroupsState((prev) =>
        prev.map((g) => {
          if (g.id !== targetGroupId) return g;
          return {
            ...g,
            dailyDrafts: updateDailyDraftSingleDate(
              g.dailyDrafts,
              targetDate,
              nextOffers,
              nextDateMatrix
            ),
            ...(isToday
              ? {
                  matrix: nextDateMatrix,
                  autoBackup: nextDateMatrix,
                }
              : {}),
          };
        })
      );

      const prevPending = pendingCellFlushRef.current;
      const batchChanges =
        prevPending?.groupId === targetGroupId &&
        prevPending?.targetDate === targetDate &&
        prevPending?.changes instanceof Map
          ? prevPending.changes
          : new Map();
      if (prevPending?.timer) {
        clearTimeout(prevPending.timer);
      }
      const changeKey = `${campaignId}::${memberId}`;
      const existingChange = batchChanges.get(changeKey);
      batchChanges.set(changeKey, {
        campaignId,
        memberId,
        prevVal: existingChange ? existingChange.prevVal : prevVal,
        nextVal: cleanVal,
      });

      const flushFn = () => {
        const snapshotChanges = Array.from(batchChanges.values());
        const actionPromise = enqueueGroupAction(targetGroupId, async () => {
          const latestGroup = groupsRef.current.find((g) => g.id === targetGroupId);
          if (!latestGroup) return false;
          const prePatchFirestoreTs =
            lastObservedFirestoreTsByGroupRef.current.get(targetGroupId) || 0;
          const expectedUpdatedAtMs =
            lastKnownUpdatedAtByGroupRef.current.get(targetGroupId) ||
            latestGroup.updatedAtMs ||
            0;
          const res = await updateGroupOnServer(targetGroupId, latestGroup, '', {
            preserveLatestMembers: true,
            expectedUpdatedAtMs,
            enforceConflictCheck: false,
            forceOverwrite: true,
            auditAction: 'manual_matrix_edit',
            auditSummary: `Chỉnh sửa tay số cap ngày ${formatIsoToDdMmYyyy(targetDate)}`,
            auditDate: targetDate,
          });
          if (!res.ok) {
            // Roll back only cells whose current optimistic value still matches the failed batch
            if (snapshotChanges.length > 0) {
              commitGroupsState((prev) =>
                prev.map((g) => {
                  if (g.id !== targetGroupId) return g;
                  const draft = g.dailyDrafts?.[targetDate];
                  const baseMatrix = draft?.matrix || (isToday ? g.matrix : null);
                  if (!baseMatrix || typeof baseMatrix !== 'object') return g;
                  let changed = false;
                  const rolledMatrix = { ...baseMatrix };
                  for (const entry of snapshotChanges) {
                    const row = rolledMatrix[entry.campaignId];
                    if (!row || typeof row !== 'object') continue;
                    const curVal = Number(row[entry.memberId] ?? 0) || 0;
                    if (curVal === entry.nextVal) {
                      rolledMatrix[entry.campaignId] = {
                        ...row,
                        [entry.memberId]: entry.prevVal,
                      };
                      changed = true;
                    }
                  }
                  if (!changed) return g;
                  const offers = Array.isArray(draft?.campaigns) ? draft.campaigns : g.campaigns || [];
                  return {
                    ...g,
                    dailyDrafts: updateDailyDraftSingleDate(
                      g.dailyDrafts,
                      targetDate,
                      offers,
                      rolledMatrix
                    ),
                    ...(isToday
                      ? {
                          matrix: rolledMatrix,
                          autoBackup: rolledMatrix,
                        }
                      : {}),
                  };
                })
              );
            }
            if (res.status === 401) {
              setServerAuthGroupId(null);
              setLoginPreselectGroup(latestGroup);
              setLoginModalOpen(true);
              messageApi.warning(
                'Phiên đăng nhập Leader trên máy chủ đã hết hạn. Vui lòng xác nhận lại mật khẩu Leader (đã hoàn lại số chưa lưu).'
              );
            } else {
              messageApi.error(
                `${res.error || 'Không thể đồng bộ thay đổi lên máy chủ.'} Đã hoàn lại số chưa lưu.`
              );
            }
            return false;
          }
          recentWriteGuardByGroupRef.current.set(targetGroupId, {
            prePatchFirestoreTs,
            patchDoneAtMs: Date.now(),
          });
          if (res.updatedAtMs) {
            lastKnownUpdatedAtByGroupRef.current.set(targetGroupId, res.updatedAtMs);
          }
          return true;
        });
        pendingCellFlushRef.current = null;
        return actionPromise;
      };

      const timer = setTimeout(() => {
        void flushFn();
      }, 450);

      pendingCellFlushRef.current = {
        groupId: targetGroupId,
        targetDate,
        changes: batchChanges,
        timer,
        flush: flushFn,
      };

      return cleanVal;
    },
    [messageApi, pushUndoSnapshot]
  );

  const handleCellChange = useCallback(
    (campaignId, memberId, value) => {
      applyCellMutation(campaignId, memberId, () => value);
    },
    [applyCellMutation]
  );

  const handleCellStep = useCallback(
    (campaignId, memberId, delta) => {
      const stepDelta = Math.trunc(Number(delta) || 0);
      return applyCellMutation(campaignId, memberId, (prevVal) =>
        Math.max(0, Math.min(999, prevVal + stepDelta))
      );
    },
    [applyCellMutation]
  );

  const handleUndo = useCallback(() => {
    if (!requireLeaderPermission() || !activeGroupRef.current?.id) return false;
    const targetGroupId = activeGroupRef.current.id;
    cancelPendingCellEdits(targetGroupId);
    const snap = popUndoSnapshot(targetGroupId);
    if (!snap) {
      messageApi.info('Không còn thao tác nào để hoàn tác.');
      return false;
    }
    const restoreDate = snap.date || distributionDateRef.current || getCapDayDateString();
    const shouldRestoreMembers =
      snap.restoreMembers === true && Array.isArray(snap.members) && snap.members.length > 0;
    const hasLockedCellsSnap = snap.lockedCells !== undefined && snap.lockedCells !== null;
    const restoredLocks = hasLockedCellsSnap ? sanitizeLockedCells(snap.lockedCells) : undefined;
    if (restoreDate !== distributionDateRef.current) {
      startTransition(() => {
        setDistributionDate(restoreDate);
      });
    }
    if (hasLockedCellsSnap) {
      const restoreLockKey = `${targetGroupId}:${restoreDate}`;
      setLockedCellsByGroup((prev) => ({
        ...prev,
        [restoreLockKey]: restoredLocks,
      }));
    }
    void updateActiveGroup(
      (g) => {
        const nextBase = {
          ...g,
          ...(shouldRestoreMembers ? { members: snap.members } : {}),
          ...(Array.isArray(snap.masterCampaigns) ? { campaigns: snap.masterCampaigns } : {}),
        };
        return applyDateDraftUpdate(
          nextBase,
          restoreDate,
          snap.campaigns,
          snap.matrix,
          restoredLocks
        );
      },
      '',
      {
        preserveLatestMembers: !shouldRestoreMembers,
        auditAction: 'undo_restore',
        auditSummary: `Hoàn tác: ${snap.label}`,
        auditDate: restoreDate,
      }
    );
    messageApi.success(`Đã hoàn tác: ${snap.label}`);
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageApi, popUndoSnapshot]);

  const handleApplyDailyOffers = useCallback(async (
    dateStr,
    nextOffers,
    nextMatrix,
    selectionItems = []
  ) => {
    if (!requireLeaderPermission()) return false;
    const currentGroup = activeGroupRef.current;
    if (!currentGroup?.id) return false;
    cancelPendingCellEdits(currentGroup.id);

    const targetDate = dateStr || distributionDateRef.current || getCapDayDateString();
    const todayStr = getCapDayDateString();
    const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
    const liveMembers = liveGroup.members || [];
    const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
    const liveDateState = resolveDateDistributionState({
      dateStr: targetDate,
      todayStr,
      dailyDrafts: liveGroup.dailyDrafts || {},
      history: historyRef.current,
      masterCampaigns: liveMaster,
      members: liveMembers,
      legacyMatrix: liveGroup.matrix,
    });

    pushUndoSnapshot(liveGroup.id, {
      label: 'Chọn offer ngày',
      date: targetDate,
      campaigns: liveDateState.campaigns,
      masterCampaigns: liveGroup.campaigns || [],
      matrix: liveDateState.matrix,
      members: liveMembers,
    });

    const syncPromise = updateActiveGroup(
      (g) => {
        const preservedGroup =
          targetDate !== todayStr
            ? { ...g, dailyDrafts: preserveLegacyTodayDraftIfNeeded(g) }
            : g;
        const syncedMasterCampaigns =
          Array.isArray(selectionItems) && selectionItems.length > 0
            ? syncCatalogFromDailySelection(preservedGroup.campaigns, selectionItems)
            : preservedGroup.campaigns;
        const nextGroupWithCatalog = {
          ...preservedGroup,
          campaigns: syncedMasterCampaigns,
          ...(targetDate !== todayStr
            ? {
                matrix: normalizeMatrix(
                  preservedGroup.matrix,
                  getActiveOffers(syncedMasterCampaigns),
                  preservedGroup.members
                ),
              }
            : {}),
        };
        return applyDateDraftUpdate(nextGroupWithCatalog, targetDate, nextOffers, nextMatrix);
      },
      '',
      {
        preserveLatestMembers: true,
        auditAction: 'daily_offers_update',
        auditSummary: `Cập nhật ${nextOffers.length} offer cho ngày ${formatIsoToDdMmYyyy(targetDate)}`,
        auditDate: targetDate,
      }
    );
    const synced = await syncPromise;
    if (!synced) {
      popUndoSnapshot(liveGroup.id);
      return false;
    }
    startTransition(() => {
      setAlternativesByGroup((prev) => ({
        ...prev,
        [`${liveGroup.id}:${targetDate}`]: [],
      }));
    });
    messageApi.success(
      `Đã cập nhật ${nextOffers.length} offer cho ngày ${formatIsoToDdMmYyyy(targetDate)}, đồng thời bật hiện và đồng bộ thông tin sang Quản lý offer.`
    );
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageApi, popUndoSnapshot, pushUndoSnapshot]);

  const handleToggleLockCell = useCallback(
    (campaignId, memberId) => {
      if (!requireLeaderPermission()) return;
      const lockKey = currentLockKeyRef.current;
      const currentGroup = activeGroupRef.current;
      if (!currentGroup?.id || !lockKey) return;
      const targetDate = distributionDateRef.current || getCapDayDateString();
      const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
      const liveMembers = liveGroup.members || [];
      const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
      const liveDateState = resolveDateDistributionState({
        dateStr: targetDate,
        todayStr: getCapDayDateString(),
        dailyDrafts: liveGroup.dailyDrafts || {},
        history: historyRef.current,
        masterCampaigns: liveMaster,
        members: liveMembers,
        legacyMatrix: liveGroup.matrix,
      });
      const prevLocks = lockedCellsByGroupRef.current[lockKey] || {};
      const nextLocks = sanitizeLockedCells({
        ...prevLocks,
        [campaignId]: {
          ...(prevLocks[campaignId] || {}),
          [memberId]: !prevLocks[campaignId]?.[memberId],
        },
      });
      setLockedCellsByGroup((prev) => ({ ...prev, [lockKey]: nextLocks }));
      void updateActiveGroup(
        (g) =>
          applyDateDraftUpdate(g, targetDate, liveDateState.campaigns, liveDateState.matrix, nextLocks),
        '',
        { preserveLatestMembers: true }
      ).then((synced) => {
        if (!synced) {
          setLockedCellsByGroup((prev) => ({ ...prev, [lockKey]: prevLocks }));
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [requireLeaderPermission, updateActiveGroup]
  );

  const handleUnlockAllCells = useCallback(() => {
    if (!requireLeaderPermission()) return;
    const lockKey = currentLockKeyRef.current;
    const currentGroup = activeGroupRef.current;
    if (!currentGroup?.id || !lockKey) return;
    const targetDate = distributionDateRef.current || getCapDayDateString();
    const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
    const liveMembers = liveGroup.members || [];
    const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
    const liveDateState = resolveDateDistributionState({
      dateStr: targetDate,
      todayStr: getCapDayDateString(),
      dailyDrafts: liveGroup.dailyDrafts || {},
      history: historyRef.current,
      masterCampaigns: liveMaster,
      members: liveMembers,
      legacyMatrix: liveGroup.matrix,
    });
    const prevLocks = lockedCellsByGroupRef.current[lockKey] || {};
    setLockedCellsByGroup((prev) => ({
      ...prev,
      [lockKey]: {},
    }));
    void updateActiveGroup(
      (g) =>
        applyDateDraftUpdate(g, targetDate, liveDateState.campaigns, liveDateState.matrix, {}),
      '',
      { preserveLatestMembers: true }
    ).then((synced) => {
      if (synced) {
        messageApi.info('Đã mở khóa tất cả ô cap đã ghim.');
      } else {
        setLockedCellsByGroup((prev) => ({ ...prev, [lockKey]: prevLocks }));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageApi, requireLeaderPermission, updateActiveGroup]);

  const handleTransferOrSwapMemberCaps = useCallback(
    async (fromMemberId, toMemberId, mode = 'swap') => {
      if (!requireLeaderPermission()) return false;
      const currentGroup = activeGroupRef.current;
      if (!currentGroup?.id) return false;
      cancelPendingCellEdits(currentGroup.id);

      const targetDate = distributionDateRef.current || getCapDayDateString();
      const todayStr = getCapDayDateString();
      const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
      const liveMembers = liveGroup.members || [];
      const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
      const liveDateState = resolveDateDistributionState({
        dateStr: targetDate,
        todayStr,
        dailyDrafts: liveGroup.dailyDrafts || {},
        history: historyRef.current,
        masterCampaigns: liveMaster,
        members: liveMembers,
        legacyMatrix: liveGroup.matrix,
      });

      const lockKey = currentLockKeyRef.current;
      const currentLocks = lockKey ? lockedCellsByGroupRef.current[lockKey] || {} : {};
      const res = transferOrSwapMemberCaps(
        liveDateState.matrix,
        liveDateState.campaigns,
        fromMemberId,
        toMemberId,
        mode,
        currentLocks
      );
      if (!res.ok) {
        messageApi.warning(res.error);
        return false;
      }

      const fromName = liveMembers.find((m) => m.id === fromMemberId)?.name || 'Thành viên 1';
      const toName = liveMembers.find((m) => m.id === toMemberId)?.name || 'Thành viên 2';
      const actionLabel =
        res.mode === 'swap'
          ? `Đổi cap giữa ${fromName} và ${toName}`
          : `Chuyển toàn bộ cap từ ${fromName} sang ${toName}`;

      pushUndoSnapshot(liveGroup.id, {
        label: actionLabel,
        date: targetDate,
        campaigns: liveDateState.campaigns,
        matrix: liveDateState.matrix,
        members: liveMembers,
        lockedCells: structuredClone(currentLocks),
      });

      const nextLocks = res.lockedCells ? sanitizeLockedCells(res.lockedCells) : undefined;
      if (lockKey && nextLocks) {
        setLockedCellsByGroup((prev) => ({
          ...prev,
          [lockKey]: nextLocks,
        }));
      }

      const normalized = normalizeMatrix(res.matrix, liveDateState.campaigns, liveMembers);
      void updateActiveGroup(
        (g) =>
          applyDateDraftUpdate(g, targetDate, liveDateState.campaigns, normalized, nextLocks),
        '',
        {
          preserveLatestMembers: true,
          auditAction: 'manual_matrix_edit',
          auditSummary: `${actionLabel} ngày ${formatIsoToDdMmYyyy(targetDate)}`,
          auditDate: targetDate,
        }
      );

      if (res.mode === 'swap') {
        messageApi.success(`Đã đổi toàn bộ bảng cap giữa ${fromName} và ${toName}.`);
      } else {
        messageApi.success(
          `Đã chuyển toàn bộ ${res.movedCap} cap (${res.movedPoints.toLocaleString('vi-VN')} point) từ ${fromName} sang ${toName}.`
        );
      }
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messageApi, pushUndoSnapshot]
  );

  const handleExportRecordToExcel = useCallback(
    async (record) => {
      if (!record) {
        messageApi.warning('Chưa có bảng chia cap được lưu cho ngày này để xuất Excel.');
        return;
      }
      const targetDate = record.date || dashboardDateRef.current || getCapDayDateString();
      const formattedDate = formatIsoToDdMmYyyy(targetDate);
      const { exportDistributionToExcel } = await import('./utils/excelService.js');
      const res = exportDistributionToExcel({
        matrix: record.matrix || {},
        campaigns: sortOffersByPointsDesc(record.campaigns || []),
        members: sortMembersWorkingFirst(record.members || [], targetDate, record.matrix || {}),
        dateLabel: formattedDate,
        fileName: `Cap_Manager_${activeGroupRef.current?.name?.replace(/\s+/g, '_')}_${formattedDate.replace(/\//g, '-')}.xlsx`,
      });
      if (!res.ok) {
        messageApi.error(res.error);
        return;
      }
      messageApi.success(`Đã xuất file Excel: ${res.fileName}`);
    },
    [messageApi]
  );

  const handleExportExcel = useCallback(async () => {
    const currentGroup = activeGroupRef.current;
    if (!currentGroup) return;
    if (activeTabRef.current === 'dashboard') {
      const savedForDashboard = getSavedDistributionForDate(
        historyRef.current,
        dashboardDateRef.current
      );
      await handleExportRecordToExcel(savedForDashboard);
      return;
    }
    const targetDate = distributionDateRef.current || getCapDayDateString();
    const formattedDate = formatIsoToDdMmYyyy(targetDate);
    const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
    const liveMembers = liveGroup.members || [];
    const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
    const liveDateState = resolveDateDistributionState({
      dateStr: targetDate,
      todayStr: getCapDayDateString(),
      dailyDrafts: liveGroup.dailyDrafts || {},
      history: historyRef.current,
      masterCampaigns: liveMaster,
      members: liveMembers,
      legacyMatrix: liveGroup.matrix,
    });
    const { exportDistributionToExcel } = await import('./utils/excelService.js');
    const res = exportDistributionToExcel({
      matrix: liveDateState.matrix,
      campaigns: liveDateState.campaigns,
      members: sortMembersWorkingFirst(liveMembers, targetDate, liveDateState.matrix),
      dateLabel: formattedDate,
      fileName: `CAP_Manager_${liveGroup.name?.replace(/\s+/g, '_')}_${formattedDate.replace(/\//g, '-')}.xlsx`,
    });
    if (!res.ok) {
      messageApi.error(res.error);
      return;
    }
    messageApi.success(`Đã xuất file Excel: ${res.fileName}`);
  }, [handleExportRecordToExcel, messageApi]);

  // Member CRUD + Atomic Multi-Day Shift Management
  const handleAddMember = useCallback(
    async (member) => {
      if (!requireLeaderPermission()) return false;
      return updateActiveGroup(
        (g) => {
          const nextMembers = [...g.members, member];
          return {
            ...g,
            members: nextMembers,
            matrix: normalizeMatrix(g.matrix, g.campaigns, nextMembers),
          };
        },
        '',
        {
          auditAction: 'member_update',
          auditSummary: `Thêm thành viên "${member?.name || 'mới'}"`,
        }
      );
    },
    [requireLeaderPermission, updateActiveGroup]
  );

  const handleUpdateMember = useCallback(
    async (updated) => {
      if (!requireLeaderPermission()) return false;
      return updateActiveGroup(
        (g) => ({
          ...g,
          members: g.members.map((m) => (m.id === updated.id ? updated : m)),
        }),
        '',
        {
          auditAction: 'member_update',
          auditSummary: `Cập nhật thông tin thành viên "${updated?.name || ''}"`,
        }
      );
    },
    [requireLeaderPermission, updateActiveGroup]
  );

  const handleUpdateMemberMultiDateShifts = useCallback(
    async (memberId, dateShiftsMap) => {
      if (!requireLeaderPermission()) return;
      const todayStr = getTodayDateString();
      const filteredMap = {};

      for (const [dateStr, nextShifts] of Object.entries(dateShiftsMap || {})) {
        filteredMap[dateStr] = Array.isArray(nextShifts) ? nextShifts : [];
      }

      const entries = Object.entries(filteredMap);
      if (entries.length === 0) {
        return;
      }

      const targetGroupId = activeGroupRef.current?.id;
      if (!targetGroupId) return;
      const previousMembers =
        groupsRef.current.find((g) => g.id === targetGroupId)?.members ||
        activeGroupRef.current?.members;

      commitGroupsState((prev) =>
        prev.map((g) => {
          if (g.id !== targetGroupId) return g;
          return {
            ...g,
            members: g.members.map((m) => {
              if (m.id !== memberId) return m;
              const nextSchedule = { ...(m.shiftSchedule || {}) };
              let nextDefaultShifts = m.shifts;
              for (const [dateStr, shifts] of entries) {
                nextSchedule[dateStr] = shifts;
                if (dateStr === todayStr && shifts.length > 0) {
                  nextDefaultShifts = shifts;
                }
              }
              return {
                ...m,
                shiftSchedule: nextSchedule,
                shifts: nextDefaultShifts,
              };
            }),
          };
        })
      );

      try {
        let batchRes = null;
        await enqueueGroupAction(targetGroupId, async () => {
          batchRes = await batchUpdateShiftsOnServer(targetGroupId, { [memberId]: filteredMap });
          return Boolean(batchRes?.ok);
        });
        if (!batchRes?.ok) {
          commitGroupsState((prev) =>
            prev.map((g) => (g.id === targetGroupId ? { ...g, members: previousMembers } : g))
          );
          if (batchRes?.status === 401) {
            promptLeaderReauthOn401(activeGroupRef.current);
          } else {
            messageApi.error(batchRes?.error || 'Không thể lưu thay đổi ca làm lên máy chủ.');
          }
        }
      } catch (err) {
        commitGroupsState((prev) =>
          prev.map((g) => (g.id === targetGroupId ? { ...g, members: previousMembers } : g))
        );
        messageApi.error(
          formatSyncErrorMessage(err, 'Không thể lưu thay đổi ca làm lên máy chủ.')
        );
      }
    },
    [
      commitGroupsState,
      enqueueGroupAction,
      formatSyncErrorMessage,
      messageApi,
      promptLeaderReauthOn401,
      requireLeaderPermission,
    ]
  );

  const handleUpdateMemberDateShifts = useCallback(
    async (memberId, dateStr, nextShifts) => {
      return handleUpdateMemberMultiDateShifts(memberId, { [dateStr]: nextShifts });
    },
    [handleUpdateMemberMultiDateShifts]
  );

  const handleBatchImportShiftSchedule = useCallback(
    async (memberDateShiftsMap) => {
      if (!requireLeaderPermission()) return false;
      const targetGroup = activeGroupRef.current;
      if (!targetGroup?.id) return false;
      const targetGroupId = targetGroup.id;
      const previousMembers =
        groupsRef.current.find((g) => g.id === targetGroupId)?.members || targetGroup.members;
      const todayStr = getTodayDateString();
      const entries = Object.entries(memberDateShiftsMap || {}).filter(
        ([, dateMap]) => dateMap && Object.keys(dateMap).length > 0
      );
      if (entries.length === 0) return false;

      commitGroupsState((prev) =>
        prev.map((g) => {
          if (g.id !== targetGroupId) return g;
          return {
            ...g,
            members: g.members.map((m) => {
              const dateMap = memberDateShiftsMap[m.id];
              if (!dateMap || typeof dateMap !== 'object') return m;
              const nextSchedule = { ...(m.shiftSchedule || {}) };
              let nextDefaultShifts = m.shifts;
              for (const [dateStr, shifts] of Object.entries(dateMap)) {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
                const cleanShifts = Array.isArray(shifts) ? shifts.slice(0, 5) : [];
                nextSchedule[dateStr] = cleanShifts;
                if (dateStr === todayStr && cleanShifts.length > 0) {
                  nextDefaultShifts = cleanShifts;
                }
              }
              return {
                ...m,
                shiftSchedule: nextSchedule,
                shifts: nextDefaultShifts,
              };
            }),
          };
        })
      );

      try {
        let batchRes = null;
        await enqueueGroupAction(targetGroupId, async () => {
          batchRes = await batchUpdateShiftsOnServer(targetGroupId, memberDateShiftsMap);
          return Boolean(batchRes?.ok);
        });
        if (!batchRes?.ok) {
          commitGroupsState((prev) =>
            prev.map((g) => (g.id === targetGroupId ? { ...g, members: previousMembers } : g))
          );
          if (batchRes?.status === 401) {
            promptLeaderReauthOn401(activeGroupRef.current);
          } else {
            messageApi.error(batchRes?.error || 'Không thể đồng bộ lịch tháng lên máy chủ.');
          }
          return false;
        }
        return true;
      } catch (error) {
        commitGroupsState((prev) =>
          prev.map((g) => (g.id === targetGroupId ? { ...g, members: previousMembers } : g))
        );
        messageApi.error(
          formatSyncErrorMessage(error, 'Không thể đồng bộ lịch tháng lên máy chủ.')
        );
        return false;
      }
    },
    [
      commitGroupsState,
      enqueueGroupAction,
      formatSyncErrorMessage,
      messageApi,
      promptLeaderReauthOn401,
      requireLeaderPermission,
    ]
  );

  const handleDeleteMember = useCallback(
    async (memberId) => {
      if (!requireLeaderPermission()) return false;
      const currentGroup = activeGroupRef.current;
      if (!currentGroup?.id) return false;
      const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
      const liveMembers = liveGroup.members || [];
      if (liveMembers.length <= 1) {
        messageApi.warning('Nhóm cần giữ lại ít nhất 1 thành viên.');
        return false;
      }
      const targetMember = liveMembers.find((m) => m.id === memberId);
      const targetDate = distributionDateRef.current || getCapDayDateString();
      const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
      const liveDateState = resolveDateDistributionState({
        dateStr: targetDate,
        todayStr: getCapDayDateString(),
        dailyDrafts: liveGroup.dailyDrafts || {},
        history: historyRef.current,
        masterCampaigns: liveMaster,
        members: liveMembers,
        legacyMatrix: liveGroup.matrix,
      });
      pushUndoSnapshot(liveGroup.id, {
        label: `Xóa thành viên "${targetMember?.name || ''}"`,
        date: targetDate,
        campaigns: liveDateState.campaigns,
        matrix: liveDateState.matrix,
        members: liveMembers,
        restoreMembers: true,
      });
      const synced = await updateActiveGroup(
        (g) => {
          const nextMembers = g.members.filter((m) => m.id !== memberId);
          return {
            ...g,
            members: nextMembers,
            matrix: normalizeMatrix(g.matrix, g.campaigns, nextMembers),
            dailyDrafts: sanitizeDailyDraftsMap(g.dailyDrafts, nextMembers),
          };
        },
        '',
        {
          auditAction: 'member_delete',
          auditSummary: `Xóa thành viên "${targetMember?.name || memberId}"`,
        }
      );
      if (synced) messageApi.success('Đã xóa thành viên.');
      return synced;
    },
    [messageApi, pushUndoSnapshot, requireLeaderPermission, updateActiveGroup]
  );

  // Helper to preserve legacy unsaved today matrix as a draft before editing Master Catalog
  const preserveLegacyTodayDraftIfNeeded = useCallback((g) => {
    const todayStr = getCapDayDateString();
    const existingDrafts = g.dailyDrafts || {};
    if (existingDrafts[todayStr] || getSavedDistributionForDate(historyRef.current, todayStr)) {
      return existingDrafts;
    }
    const activePrev = getActiveOffers(sortOffersByPointsDesc(g.campaigns || []));
    if (!hasNonZeroAllocation(g.matrix, activePrev, g.members || [])) {
      return existingDrafts;
    }
    return sanitizeDailyDraftsMap(
      {
        ...existingDrafts,
        [todayStr]: {
          campaigns: activePrev,
          matrix: normalizeMatrix(g.matrix, activePrev, g.members || []),
          updatedAt: new Date().toISOString(),
        },
      },
      g.members || []
    );
  }, []);

  const maybeEnsureCustomFolder = useCallback((existingFolders, folderName) => {
    const cleanFolder = sanitizeFolderGroupName(folderName);
    if (!cleanFolder || PRESET_OFFER_FOLDER_GROUPS.includes(cleanFolder)) {
      return sanitizeCustomFolders(existingFolders);
    }
    return addCustomFolder(existingFolders, cleanFolder);
  }, []);

  // Master Catalog Offer CRUD (does not overwrite per-date CAP drafts or saved days)
  const handleAddCampaign = useCallback(
    async (offer) => {
      if (!requireLeaderPermission()) return false;
      cancelPendingCellEdits(activeGroupRef.current?.id);
      const syncPromise = updateActiveGroup(
        (g) => {
          const preservedDrafts = preserveLegacyTodayDraftIfNeeded(g);
          const nextOffers = sortOffersByPointsDesc([...g.campaigns, offer]);
          return {
            ...g,
            campaigns: nextOffers,
            customFolders: maybeEnsureCustomFolder(g.customFolders, offer?.folderGroup),
            dailyDrafts: preservedDrafts,
            matrix: normalizeMatrix(g.matrix, getActiveOffers(nextOffers), g.members),
          };
        },
        '',
        {
          preserveLatestMembers: true,
          auditAction: 'campaign_update',
          auditSummary: `Thêm offer "${offer?.code || ''} - ${offer?.name || ''}"`,
        }
      );
      void syncPromise;
      return true;
    },
    [
      cancelPendingCellEdits,
      maybeEnsureCustomFolder,
      preserveLegacyTodayDraftIfNeeded,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  const handleUpdateCampaign = useCallback(
    async (updated) => {
      if (!requireLeaderPermission()) return false;
      cancelPendingCellEdits(activeGroupRef.current?.id);
      const syncPromise = updateActiveGroup(
        (g) => {
          const preservedDrafts = preserveLegacyTodayDraftIfNeeded(g);
          const nextOffers = sortOffersByPointsDesc(
            g.campaigns.map((c) => (c.id === updated.id ? updated : c))
          );
          return {
            ...g,
            campaigns: nextOffers,
            customFolders: maybeEnsureCustomFolder(g.customFolders, updated?.folderGroup),
            dailyDrafts: preservedDrafts,
            matrix: normalizeMatrix(g.matrix, getActiveOffers(nextOffers), g.members),
          };
        },
        '',
        {
          preserveLatestMembers: true,
          auditAction: 'campaign_update',
          auditSummary: `Cập nhật offer "${updated?.code || ''} - ${updated?.name || ''}"`,
        }
      );
      void syncPromise;
      return true;
    },
    [
      cancelPendingCellEdits,
      maybeEnsureCustomFolder,
      preserveLegacyTodayDraftIfNeeded,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  const handleDeleteCampaign = useCallback(
    async (offerId) => {
      if (!requireLeaderPermission()) return false;
      const currentGroup = activeGroupRef.current;
      if (!currentGroup?.id) return false;
      cancelPendingCellEdits(currentGroup.id);

      const liveGroup = groupsRef.current.find((g) => g.id === currentGroup.id) || currentGroup;
      const liveMaster = sortOffersByPointsDesc(liveGroup.campaigns || []);
      const targetOffer = liveMaster.find((c) => c.id === offerId);
      const targetDate = distributionDateRef.current || getCapDayDateString();
      const liveMembers = liveGroup.members || [];
      const liveDateState = resolveDateDistributionState({
        dateStr: targetDate,
        todayStr: getCapDayDateString(),
        dailyDrafts: liveGroup.dailyDrafts || {},
        history: historyRef.current,
        masterCampaigns: liveMaster,
        members: liveMembers,
        legacyMatrix: liveGroup.matrix,
      });

      pushUndoSnapshot(currentGroup.id, {
        label: `Xóa offer "${targetOffer?.code || ''}"`,
        date: targetDate,
        campaigns: liveDateState.campaigns,
        masterCampaigns: liveGroup.campaigns || [],
        matrix: liveDateState.matrix,
        members: liveMembers,
      });
      const syncPromise = updateActiveGroup(
        (g) => {
          const preservedDrafts = preserveLegacyTodayDraftIfNeeded(g);
          const nextOffers = g.campaigns.filter((c) => c.id !== offerId);
          return {
            ...g,
            campaigns: nextOffers,
            dailyDrafts: preservedDrafts,
            matrix: normalizeMatrix(g.matrix, getActiveOffers(nextOffers), g.members),
          };
        },
        '',
        {
          preserveLatestMembers: true,
          auditAction: 'campaign_update',
          auditSummary: `Xóa offer "${targetOffer?.code || offerId}" khỏi Kho offer`,
        }
      );
      messageApi.success('Đã xóa offer khỏi Kho offer.');
      void syncPromise;
      return true;
    },
    [
      cancelPendingCellEdits,
      messageApi,
      preserveLegacyTodayDraftIfNeeded,
      pushUndoSnapshot,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  const handleReplaceCampaigns = useCallback(
    async (nextOffers) => {
      if (!requireLeaderPermission()) return false;
      cancelPendingCellEdits(activeGroupRef.current?.id);
      const sorted = sortOffersByPointsDesc(nextOffers);
      const syncPromise = updateActiveGroup(
        (g) => {
          const preservedDrafts = preserveLegacyTodayDraftIfNeeded(g);
          return {
            ...g,
            campaigns: sorted,
            dailyDrafts: preservedDrafts,
            matrix: normalizeMatrix(g.matrix, getActiveOffers(sorted), g.members),
          };
        },
        '',
        {
          preserveLatestMembers: true,
          auditAction: 'campaign_update',
          auditSummary: `Đồng bộ lại danh sách ${sorted.length} offer`,
        }
      );
      void syncPromise;
      return true;
    },
    [
      cancelPendingCellEdits,
      preserveLegacyTodayDraftIfNeeded,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  // Persistent per-group offer folder management
  const handleCreateOfferFolder = useCallback(
    async (folderName) => {
      if (!requireLeaderPermission()) return false;
      const cleanName = sanitizeFolderGroupName(folderName);
      if (!cleanName) return false;
      void updateActiveGroup(
        (g) => ({
          ...g,
          customFolders: addCustomFolder(g.customFolders, cleanName),
        }),
        '',
        { preserveLatestMembers: true }
      );
      return true;
    },
    [requireLeaderPermission, updateActiveGroup]
  );

  const handleMoveOffersToFolder = useCallback(
    async (offerIds, folderName) => {
      if (!requireLeaderPermission()) return false;
      cancelPendingCellEdits(activeGroupRef.current?.id);
      const cleanFolder = sanitizeFolderGroupName(folderName);
      void updateActiveGroup(
        (g) => {
          const preservedDrafts = preserveLegacyTodayDraftIfNeeded(g);
          const updatedOffers = sortOffersByPointsDesc(
            assignFolderGroupToOffers(g.campaigns, offerIds, cleanFolder)
          );
          return {
            ...g,
            campaigns: updatedOffers,
            customFolders: cleanFolder
              ? maybeEnsureCustomFolder(g.customFolders, cleanFolder)
              : sanitizeCustomFolders(g.customFolders),
            dailyDrafts: preservedDrafts,
            matrix: normalizeMatrix(g.matrix, getActiveOffers(updatedOffers), g.members),
          };
        },
        '',
        { preserveLatestMembers: true }
      );
      return true;
    },
    [
      cancelPendingCellEdits,
      maybeEnsureCustomFolder,
      preserveLegacyTodayDraftIfNeeded,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  const handleRenameOfferFolder = useCallback(
    async (oldName, newName) => {
      if (!requireLeaderPermission()) return false;
      cancelPendingCellEdits(activeGroupRef.current?.id);
      const cleanOld = sanitizeFolderGroupName(oldName);
      const cleanNew = sanitizeFolderGroupName(newName);
      if (!cleanOld || !cleanNew || cleanOld === cleanNew) return false;
      void updateActiveGroup(
        (g) => {
          const preservedDrafts = preserveLegacyTodayDraftIfNeeded(g);
          const updatedOffers = sortOffersByPointsDesc(
            renameFolderGroupInOffers(g.campaigns, cleanOld, cleanNew)
          );
          return {
            ...g,
            campaigns: updatedOffers,
            customFolders: renameCustomFolder(g.customFolders, cleanOld, cleanNew),
            dailyDrafts: preservedDrafts,
            matrix: normalizeMatrix(g.matrix, getActiveOffers(updatedOffers), g.members),
          };
        },
        '',
        { preserveLatestMembers: true }
      );
      return true;
    },
    [
      cancelPendingCellEdits,
      preserveLegacyTodayDraftIfNeeded,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  const handleDeleteOfferFolder = useCallback(
    async (folderName, mode = 'move_to_other') => {
      if (!requireLeaderPermission()) return false;
      cancelPendingCellEdits(activeGroupRef.current?.id);
      const cleanName = sanitizeFolderGroupName(folderName);
      if (!cleanName) return false;
      void updateActiveGroup(
        (g) => {
          const preservedDrafts = preserveLegacyTodayDraftIfNeeded(g);
          const { offers: nextOffersRaw, customFolders: nextCustomFolders } = deleteFolderGroup(
            g.campaigns,
            g.customFolders,
            cleanName,
            mode
          );
          const nextOffers = sortOffersByPointsDesc(nextOffersRaw);
          return {
            ...g,
            campaigns: nextOffers,
            customFolders: nextCustomFolders,
            dailyDrafts: preservedDrafts,
            matrix: normalizeMatrix(g.matrix, getActiveOffers(nextOffers), g.members),
          };
        },
        '',
        { preserveLatestMembers: true }
      );
      return true;
    },
    [
      cancelPendingCellEdits,
      preserveLegacyTodayDraftIfNeeded,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  // History actions
  const handleDeleteHistory = useCallback(
    async (historyId) => {
      if (!requireLeaderPermission()) return;
      const currentActive = activeGroupRef.current;
      if (!currentActive?.id) return;
      try {
        const res = await deleteHistoryRecordOnServer(currentActive.id, historyId);
        if (!res.ok) {
          if (res.status === 401) {
            promptLeaderReauthOn401(currentActive);
          } else {
            messageApi.error(res.error || 'Không thể xóa bản lưu lịch sử.');
          }
          return;
        }
        messageApi.success('Đã xóa bản lưu lịch sử.');
      } catch (err) {
        messageApi.error(formatSyncErrorMessage(err, 'Không thể xóa bản lưu lịch sử.'));
      }
    },
    [formatSyncErrorMessage, messageApi, promptLeaderReauthOn401, requireLeaderPermission]
  );

  // Settings & Data management
  const handleRunCronCheck = useCallback(async () => {
    const currentActive = activeGroupRef.current;
    if (!currentActive?.id || !requireLeaderPermission()) {
      return { ok: false };
    }
    if (currentActive.id !== 'group-1') {
      messageApi.error('Chỉ Leader Nhóm 1 mới có quyền chạy kiểm tra Cron chống ngủ server.');
      return { ok: false };
    }
    const res = await triggerManualCronCheck(currentActive.id);
    if (res.ok) {
      setServerAuthGroupId(currentActive.id);
      void refreshTelegramStatus(currentActive.id);
      const timeSuffix = res.serverTimeVN ? ` lúc ${res.serverTimeVN} VN` : '';
      if (res.triggeredCount > 0) {
        messageApi.success(
          `Đã quét ${res.checkedGroups} nhóm${timeSuffix} và gửi ${res.triggeredCount} thông báo đến hạn.`
        );
      } else {
        messageApi.info(
          `Đã quét ${res.checkedGroups} nhóm${timeSuffix}: chưa có lịch hẹn nào đến giờ cần gửi.`
        );
      }
    } else if (res.status === 401) {
      promptLeaderReauthOn401(
        currentActive,
        'Vui lòng xác nhận mật khẩu Leader để chạy kiểm tra lịch gửi ngay.'
      );
    } else {
      messageApi.error(res.error || 'Không thể kiểm tra lịch gửi tự động.');
    }
    return res;
  }, [messageApi, promptLeaderReauthOn401, refreshTelegramStatus, requireLeaderPermission]);

  const handleUpdateSettings = useCallback(
    async (patchOrUpdater) => {
      if (!requireLeaderPermission()) return false;
      const ok = await updateActiveGroup(
        (g) => {
          const baseSettings = g.settings || DEFAULT_SETTINGS;
          const nextSettings =
            typeof patchOrUpdater === 'function'
              ? patchOrUpdater(baseSettings)
              : { ...baseSettings, ...(patchOrUpdater || {}) };
          return { ...g, settings: nextSettings };
        },
        '',
        {
          preserveLatestMembers: true,
          preserveLatestWorkspace: true,
          settingsOnly: true,
          auditAction: 'settings_update',
          auditSummary: 'Cập nhật cấu hình nhóm',
        }
      );
      if (ok && activeGroupRef.current?.id) {
        void refreshTelegramStatus(activeGroupRef.current.id);
      }
      return ok;
    },
    [refreshTelegramStatus, requireLeaderPermission, updateActiveGroup]
  );

  const handleSyncPublicAppUrl = useCallback(
    async (nextPublicAppUrl) => {
      if (!requireLeaderPermission()) return false;
      const currentActive = activeGroupRef.current;
      if (currentActive?.id !== 'group-1') {
        messageApi.error('Chỉ Leader Nhóm 1 mới có quyền chỉnh sửa và đồng bộ link web công khai.');
        return false;
      }
      const res = await syncPublicAppUrlOnServer(nextPublicAppUrl);
      if (!res.ok) {
        if (res.status === 401) {
          promptLeaderReauthOn401(currentActive);
        } else {
          messageApi.error(res.error || 'Không thể đồng bộ link web công khai cho các nhóm.');
        }
        return false;
      }
      const syncedUrl = res.publicAppUrl || DEFAULT_PUBLIC_APP_URL;
      commitGroupsState((prev) =>
        prev.map((g) => ({
          ...g,
          settings: {
            ...(g.settings || {}),
            publicAppUrl: syncedUrl,
          },
        }))
      );
      void refreshTelegramStatus(currentActive.id);
      return res;
    },
    [
      commitGroupsState,
      messageApi,
      promptLeaderReauthOn401,
      refreshTelegramStatus,
      requireLeaderPermission,
    ]
  );

  const handleResetDefaults = useCallback(async () => {
    if (!requireLeaderPermission()) return;
    await flushPendingCellEdits();
    const currentActive = activeGroupRef.current;
    const targetGroupId = currentActive?.id;
    const nextMatrix = createEmptyMatrix([], DEFAULT_MEMBERS);
    const synced = await updateActiveGroup(
      (g) => ({
        ...g,
        members: structuredClone(DEFAULT_MEMBERS),
        campaigns: [],
        customFolders: [],
        settings: { ...DEFAULT_SETTINGS },
        matrix: nextMatrix,
        autoBackup: nextMatrix,
        dailyDrafts: {},
        completions: {},
      }),
      '',
      { preserveLatestCompletions: false }
    );
    if (!synced) return;
    if (targetGroupId) {
      pruneGroupScopedCaches(targetGroupId);
    }
    messageApi.success(`Đã khôi phục cài đặt mặc định cho ${currentActive?.name}.`);
  }, [
    flushPendingCellEdits,
    messageApi,
    pruneGroupScopedCaches,
    requireLeaderPermission,
    updateActiveGroup,
  ]);

  const handleExportBackupJson = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      activeGroup: activeGroupRef.current,
      groups: groupsRef.current,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CAP_Manager_Backup_${formatIsoToDdMmYyyy(getTodayDateString()).replace(/\//g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    messageApi.success('Đã tải file sao lưu JSON.');
  }, [messageApi]);

  const handleRestoreBackupJson = useCallback(
    async (backupGroupData, restoreSelection = null) => {
      if (!requireLeaderPermission()) return false;
      await flushPendingCellEdits();
      const currentActive = activeGroupRef.current;
      const targetGroupId = currentActive?.id;
      const preserveLatestMembers = restoreSelection?.restoreMembers === false;
      const preserveLatestCompletions = restoreSelection?.restoreDistributions === false;
      const preserveLatestWorkspace =
        preserveLatestMembers &&
        restoreSelection?.restoreCampaigns === false &&
        restoreSelection?.restoreDistributions === false;
      const synced = await updateActiveGroup(
        (g) => buildRestoredGroupState(g, backupGroupData, restoreSelection),
        '',
        {
          preserveLatestMembers,
          preserveLatestCompletions,
          preserveLatestWorkspace,
        }
      );
      if (!synced) return false;
      if (targetGroupId) {
        pruneGroupScopedCaches(targetGroupId);
      }
      messageApi.success(
        `Đã khôi phục dữ liệu đã chọn từ bản sao lưu JSON cho ${currentActive?.name}.`
      );
      return true;
    },
    [
      flushPendingCellEdits,
      messageApi,
      pruneGroupScopedCaches,
      requireLeaderPermission,
      updateActiveGroup,
    ]
  );

  const handleTabChange = useCallback(
    (nextTab) => {
      void flushPendingCellEdits();
      startTransition(() => {
        setActiveTab(nextTab);
      });
    },
    [flushPendingCellEdits]
  );

  const handleChangeDistributionDateSafe = useCallback(
    (nextDate) => {
      void flushPendingCellEdits();
      startTransition(() => {
        setDistributionDate(nextDate);
      });
    },
    [flushPendingCellEdits]
  );

  const handleChangeDashboardDateSafe = useCallback((nextDate) => {
    startTransition(() => {
      setDashboardDate(nextDate);
    });
  }, []);

  const handleOpenDistributeForDate = useCallback((dateStr) => {
    startTransition(() => {
      if (dateStr) setDistributionDate(dateStr);
      setActiveTab('distribute');
    });
  }, []);

  const handleDashboardToggleCompletion = useCallback(
    (offerId, memberId, nextDone) =>
      handleToggleCompletion(offerId, memberId, nextDone, dashboardDateRef.current),
    [handleToggleCompletion]
  );

  const handleOpenLoginForActiveGroup = useCallback(() => {
    setLoginPreselectGroup(activeGroupRef.current);
    setLoginModalOpen(true);
  }, []);

  const handleOpenLoginForGroup = useCallback((groupObj) => {
    setLoginPreselectGroup(groupObj || activeGroupRef.current);
    setLoginModalOpen(true);
  }, []);

  const handleCloseLoginModal = useCallback(() => {
    pendingTelegramActionRef.current = null;
    setLoginModalOpen(false);
  }, []);

  const handleRequestMemberReauth = useCallback(() => {
    requestTelegramReauth(null);
  }, [requestTelegramReauth]);

  const handleOpenChangePasswordModal = useCallback(() => {
    setChangePwdModalOpen(true);
  }, []);

  const handleCloseChangePwdModal = useCallback(() => {
    setChangePwdModalOpen(false);
  }, []);

  const handleNavigateMembersTab = useCallback(() => {
    void flushPendingCellEdits();
    startTransition(() => {
      setActiveTab('members');
    });
  }, [flushPendingCellEdits]);

  const handleResendCurrentDateTelegram = useCallback(
    () => handleResendDistributionTelegram(distributionDateRef.current),
    [handleResendDistributionTelegram]
  );

  const settingsTelegramStatus = useMemo(
    () => ({
      ...telegramStatus,
      ...activeGroupTelegramStatus,
    }),
    [telegramStatus, activeGroupTelegramStatus]
  );

  const publicShareBaseUrl = useMemo(
    () =>
      resolveAppBaseUrl({
        configuredPublicUrl: settings.publicAppUrl || DEFAULT_PUBLIC_APP_URL,
        clientOrigin: typeof window !== 'undefined' ? window.location.origin : '',
        env: telegramStatus.publicBaseUrl ? { APP_URL: telegramStatus.publicBaseUrl } : {},
      }),
    [settings.publicAppUrl, telegramStatus.publicBaseUrl]
  );

  const currentUndoSnap = useMemo(() => {
    if (!isDistributeTab || !activeGroup?.id) return null;
    const list = undoStacks[activeGroup.id];
    return Array.isArray(list) && list.length > 0 ? list[0] : null;
  }, [isDistributeTab, activeGroup?.id, undoStacks]);

  if (!groupsLoaded) {
    return (
      <ConfigProvider locale={viVN} theme={antdTheme} wave={{ disabled: true }}>
        {contextHolder}
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8FAFC] dark:bg-[#090F1D] gap-3">
          <Spin size="large" />
          <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
            Đang đồng bộ dữ liệu Cap Manager...
          </div>
        </div>
      </ConfigProvider>
    );
  }

  return (
    <ConfigProvider locale={viVN} theme={antdTheme} wave={{ disabled: true }}>
      {contextHolder}
      <LayoutShell
        activeTab={safeTab}
        onTabChange={handleTabChange}
        groups={groups}
        activeGroup={activeGroup}
        onSelectGroup={handleSelectGroup}
        authSession={authSession}
        canEditActiveGroup={canEditActiveGroup}
        onOpenLogin={handleOpenLoginForActiveGroup}
        onOpenChangePassword={handleOpenChangePasswordModal}
        onLogout={handleLogout}
        isDarkMode={isDarkMode}
        onToggleTheme={handleToggleTheme}
      >
        {safeTab === 'dashboard' && (
          <DashboardView
            activeGroup={activeGroup}
            canEdit={canEditActiveGroup}
            members={members}
            history={history}
            settings={settings}
            dashboardDate={dashboardDate}
            onChangeDashboardDate={handleChangeDashboardDateSafe}
            completions={activeGroup?.completions || EMPTY_OBJ}
            onToggleCompletion={handleDashboardToggleCompletion}
            onOpenDistributeForDate={handleOpenDistributeForDate}
            onNavigate={handleTabChange}
            onExportRecord={handleExportRecordToExcel}
          />
        )}

        <Suspense
          fallback={
            <div className="py-12 flex items-center justify-center">
              <Spin size="large" />
            </div>
          }
        >
          {safeTab === 'distribute' && canEditActiveGroup && (
            <DistributionView
              activeGroup={activeGroup}
              canEdit={canEditActiveGroup}
              onOpenLogin={handleOpenLoginForActiveGroup}
              members={members}
              campaigns={campaigns}
              masterCampaigns={allCampaigns}
              dateStateSource={dateStateSource}
              matrix={matrix}
              history={history}
              stats={stats}
              settings={settings}
              distributionDate={distributionDate}
              onChangeDistributionDate={handleChangeDistributionDateSafe}
              alternatives={alternativesByGroup[currentAlternativesKey] || EMPTY_ARR}
              onUpdateSettings={handleUpdateSettings}
              onAutoDistribute={handleAutoDistribute}
              onSelectAlternative={handleSelectAlternative}
              onCellChange={handleCellChange}
              onCellStep={handleCellStep}
              onApplyDailyOffers={handleApplyDailyOffers}
              onPublishDistribution={handlePublishDistribution}
              isPublishing={isPublishingDistribution}
              telegramConfigured={Boolean(activeGroupTelegramStatus?.configured)}
              isTelegramDeliveredForCurrentMatrix={isTelegramDeliveredForCurrentMatrix}
              telegramSentAtForCurrentDate={telegramSentAtForCurrentDate}
              onResendTelegram={handleResendCurrentDateTelegram}
              onSaveHistory={handleSaveHistory}
              onLookupHistoryForDate={lookupHistoryForDate}
              onExportExcel={handleExportExcel}
              lockedCells={lockedCellsByGroup[currentLockKey] || EMPTY_OBJ}
              onToggleLockCell={handleToggleLockCell}
              onUnlockAllCells={handleUnlockAllCells}
              onTransferOrSwapMemberCaps={handleTransferOrSwapMemberCaps}
              canUndo={Boolean(currentUndoSnap)}
              undoLabel={currentUndoSnap?.label || ''}
              onUndo={handleUndo}
              rolloverInfo={rolloverInfo}
              onNavigateMembers={handleNavigateMembersTab}
              onNotify={notify}
            />
          )}

          {safeTab === 'campaigns' && canEditActiveGroup && (
            <CampaignsView
              activeGroup={activeGroup}
              canEdit={canEditActiveGroup}
              onOpenLogin={handleOpenLoginForActiveGroup}
              campaigns={allCampaigns}
              customFolders={activeGroup?.customFolders || EMPTY_ARR}
              members={members}
              onAddCampaign={handleAddCampaign}
              onUpdateCampaign={handleUpdateCampaign}
              onDeleteCampaign={handleDeleteCampaign}
              onReplaceCampaigns={handleReplaceCampaigns}
              onCreateFolder={handleCreateOfferFolder}
              onRenameFolder={handleRenameOfferFolder}
              onMoveOffersToFolder={handleMoveOffersToFolder}
              onDeleteFolder={handleDeleteOfferFolder}
              onNotify={notify}
            />
          )}

          {safeTab === 'members' && (
            <MembersView
              activeGroup={activeGroup}
              canEdit={canEditActiveGroup}
              onOpenLogin={handleOpenLoginForActiveGroup}
              members={members}
              onAddMember={handleAddMember}
              onUpdateMember={handleUpdateMember}
              onUpdateMemberDateShifts={handleUpdateMemberDateShifts}
              onBatchImportShiftSchedule={handleBatchImportShiftSchedule}
              onDeleteMember={handleDeleteMember}
              onNotify={notify}
              onRequestReauth={handleRequestMemberReauth}
            />
          )}

          {safeTab === 'groups' && (
            <GroupsView
              groups={groups}
              activeGroupId={activeGroup?.id}
              authSession={authSession}
              serverAuthGroupId={serverAuthGroupId}
              telegramConfigured={telegramStatus.defaultConfigured}
              telegramStatusByGroup={telegramStatus.byGroup}
              onCreateGroup={handleCreateGroup}
              onUpdateGroup={handleUpdateGroup}
              onDeleteGroup={handleDeleteGroup}
              onTestTelegram={handleTestTelegram}
              onDeleteTelegramBotToken={handleDeleteGroupTelegramBotToken}
              onOpenLoginForGroup={handleOpenLoginForGroup}
              onReauthenticateTelegram={handleOpenLoginForGroup}
              onResetGroupPassword={handleResetGroupPassword}
              onNotify={notify}
            />
          )}

          {safeTab === 'history' && (
            <HistoryView
              canEdit={canEditActiveGroup}
              groupName={activeGroup?.name || 'Nhóm'}
              activeGroupId={activeGroup?.id || ''}
              history={history}
              hasMoreHistory={hasMoreHistory}
              historyLimit={historyLimit}
              onLoadMoreHistory={onLoadMoreHistory}
              onDeleteHistory={handleDeleteHistory}
              onNotify={notify}
            />
          )}

          {safeTab === 'notifications' && canEditActiveGroup && (
            <NotificationsView
              activeGroup={activeGroup}
              history={history}
              canEdit={canEditActiveGroup}
              settings={settings}
              telegramStatus={settingsTelegramStatus}
              telegramSessionActive={telegramSessionActive}
              onUpdateSettings={handleUpdateSettings}
              onSaveTelegramBotToken={handleSaveGroupTelegramBotToken}
              onDeleteTelegramBotToken={handleDeleteGroupTelegramBotToken}
              onTestTelegram={handleTestTelegram}
              onReauthenticateTelegram={handleOpenLoginForActiveGroup}
              onOpenLogin={handleOpenLoginForActiveGroup}
              onNotify={notify}
            />
          )}

          {safeTab === 'settings' && canEditActiveGroup && (
            <SettingsView
              activeGroup={activeGroup}
              canEdit={canEditActiveGroup}
              onOpenLogin={handleOpenLoginForActiveGroup}
              settings={settings}
              telegramStatus={settingsTelegramStatus}
              onUpdateSettings={handleUpdateSettings}
              onSyncPublicAppUrl={handleSyncPublicAppUrl}
              groupsCount={groups.length}
              onRunCronCheck={handleRunCronCheck}
              onResetDefaults={handleResetDefaults}
              onExportBackupJson={handleExportBackupJson}
              onRestoreBackupJson={handleRestoreBackupJson}
              onNotify={notify}
              publicShareBaseUrl={publicShareBaseUrl}
            />
          )}
        </Suspense>
      </LayoutShell>

      <LoginModal
        open={loginModalOpen}
        groups={groups}
        preselectedGroup={loginPreselectGroup || activeGroup}
        onClose={handleCloseLoginModal}
        onLogin={handleLogin}
      />

      <ChangePasswordModal
        open={changePwdModalOpen}
        groupName={activeGroup?.name || ''}
        username={authSession?.username || ''}
        onClose={handleCloseChangePwdModal}
        onSubmit={handleChangeLeaderPassword}
      />
    </ConfigProvider>
  );
}
