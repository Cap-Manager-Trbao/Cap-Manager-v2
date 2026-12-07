import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { ConfigProvider, Modal, Spin, message, theme as antdThemeConfig } from 'antd';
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
  sortOffersByPointsDesc,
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
  syncCatalogFromDailySelection,
} from './utils/dailyDrafts.js';
import { reconcileSyncedGroups } from './utils/groupSync.js';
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
  fetchGroupAuditLogsOnServer,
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
import { isValidTelegramBotToken } from './utils/telegramBotConfig.js';
import {
  chooseAuthStorageTarget,
  normalizeStoredAuthSession,
  reconcileAuthWithServer,
} from './utils/authSession.js';
import { testConnection } from './firebase.js';
import {
  seedInitialGroupsIfEmpty,
  subscribeGroupHistory,
  subscribeGroups,
  toggleCapCompletionInFirestore,
  updateMemberDateShiftsInFirestore,
  updateMemberMultiDateShiftsInFirestore,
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
          fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }
      : {
          colorPrimary: '#2563EB',
          colorInfo: '#2563EB',
          colorTextBase: '#0F172A',
          colorBgContainer: '#FFFFFF',
          borderRadius: 8,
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

const VIEWER_ALLOWED_TABS = new Set(['dashboard', 'members', 'groups']);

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
    () => initialDeepLink.date || getTodayDateString()
  );
  const [dashboardDate, setDashboardDate] = useState(
    () => initialDeepLink.date || getTodayDateString()
  );

  const [groups, setGroups] = useState([]);
  const groupsRef = useRef([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [syncError, setSyncError] = useState(null);
  const [history, setHistory] = useState([]);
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
  const pendingGroupEditsRef = useRef(new Map());
  const pendingCompletionEditsRef = useRef(new Map());
  const pendingCellFlushRef = useRef(null);
  const lastKnownUpdatedAtByGroupRef = useRef(new Map());
  const cellUndoBurstRef = useRef({ key: '', atMs: 0 });
  const conflictPromptActiveRef = useRef(false);
  const [isPublishingDistribution, setIsPublishingDistribution] = useState(false);
  const [deliveredMatrixHashes, setDeliveredMatrixHashes] = useState({});
  const [auditLogsByGroup, setAuditLogsByGroup] = useState({});
  const [auditLoadingByGroup, setAuditLoadingByGroup] = useState({});
  const [auditErrorByGroup, setAuditErrorByGroup] = useState({});
  const {
    pushUndoSnapshot,
    popUndoSnapshot,
    peekUndoSnapshot,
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
  const [seedCounter, setSeedCounter] = useState(1);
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

  const handleToggleTheme = () => {
    setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const beginPendingCount = (mapRef, groupId) => {
    const key = String(groupId || 'default');
    const prevCount = mapRef.current.get(key) || 0;
    mapRef.current.set(key, prevCount + 1);
  };

  const endPendingCount = (mapRef, groupId) => {
    const key = String(groupId || 'default');
    const prevCount = mapRef.current.get(key) || 0;
    if (prevCount <= 1) {
      mapRef.current.delete(key);
    } else {
      mapRef.current.set(key, prevCount - 1);
    }
  };

  const getPendingIdsSet = (mapRef) => {
    const ids = new Set();
    for (const [key, count] of mapRef.current.entries()) {
      if (count > 0) ids.add(key);
    }
    return ids;
  };

  const commitGroupsState = (updaterOrList) => {
    const nextList =
      typeof updaterOrList === 'function' ? updaterOrList(groupsRef.current) : updaterOrList;
    groupsRef.current = nextList;
    setGroups(nextList);
    return nextList;
  };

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
            for (const sg of syncedGroups) {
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
        const preSyncToday = getTodayDateString();
        setVietnamServerTimeOffsetMs(status.serverNowMs);
        const syncedToday = getTodayDateString();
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

    let lastKnownTodayVN = getTodayDateString();
    const midnightTimer = setInterval(() => {
      const currentTodayVN = getTodayDateString();
      if (currentTodayVN !== lastKnownTodayVN) {
        const prevTodayVN = lastKnownTodayVN;
        lastKnownTodayVN = currentTodayVN;
        setDashboardDate((prev) => (prev === prevTodayVN ? currentTodayVN : prev));
        setDistributionDate((prev) => (prev === prevTodayVN ? currentTodayVN : prev));
      }
    }, 30_000);
    return () => {
      active = false;
      clearInterval(statusHeartbeatTimer);
      clearInterval(midnightTimer);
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

  const activeGroup = useMemo(() => {
    if (groups.length === 0) return null;
    return groups.find((g) => g.id === activeGroupId) || groups[0];
  }, [groups, activeGroupId]);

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

  // Subscribe to history subcollection of activeGroup
  useEffect(() => {
    if (!activeGroup?.id) {
      setHistory([]);
      return () => {};
    }
    const unsubHistory = subscribeGroupHistory(
      activeGroup.id,
      (records) => setHistory(records),
      (err) => setSyncError(err)
    );
    return () => {
      unsubHistory();
    };
  }, [activeGroup?.id]);

  const canEditActiveGroup = Boolean(
    authSession && activeGroup && authSession.groupId === activeGroup.id
  );
  const telegramSessionActive = Boolean(
    activeGroup?.id && serverAuthGroupId === activeGroup.id
  );

  // Enforce Viewer tab restrictions when not logged in as Leader of the active group
  useEffect(() => {
    if (!canEditActiveGroup && !VIEWER_ALLOWED_TABS.has(activeTab)) {
      setActiveTab('dashboard');
    }
  }, [canEditActiveGroup, activeTab]);

  useEffect(() => {
    if (activeTab === 'settings' && activeGroup?.id) {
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
    saveToStorage(STORAGE_KEYS.LOCKED_CELLS, lockedCellsByGroup);
  }, [lockedCellsByGroup]);

  const currentDistributionDate = distributionDate || getTodayDateString();
  const currentLockKey = activeGroup?.id
    ? `${activeGroup.id}:${currentDistributionDate}`
    : '';
  const currentAlternativesKey = currentLockKey;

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
        todayStr: getTodayDateString(),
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

  const stats = useMemo(
    () => computeDistributionStats(matrix, campaigns, members, currentDistributionDate),
    [matrix, campaigns, members, currentDistributionDate]
  );

  const rolloverInfo = useMemo(
    () => computeRolloverPointOffsets(history, members, currentDistributionDate),
    [history, members, currentDistributionDate]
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
      computeDistributionVisualHash({
        dateStr: currentDistributionDate,
        campaigns,
        members,
        matrix,
      }),
    [currentDistributionDate, campaigns, members, matrix]
  );

  const deliveredEntryForCurrentDate = useMemo(() => {
    if (!activeGroup?.id) return null;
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

  const refreshTelegramStatus = async (
    targetGroupId = activeGroup?.id || '',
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
  };

  const formatSyncErrorMessage = (error, fallbackMsg) => {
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
  };

  const enqueueGroupAction = (groupId, taskFn) => {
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
  };

  const flushPendingCellEdits = async () => {
    const pending = pendingCellFlushRef.current;
    if (!pending) return true;
    pendingCellFlushRef.current = null;
    clearTimeout(pending.timer);
    return pending.flush();
  };

  useEffect(() => {
    return () => {
      if (pendingCellFlushRef.current?.timer) {
        clearTimeout(pendingCellFlushRef.current.timer);
      }
    };
  }, []);

  const showVersionConflictModal = (targetId, latestMs, onForceOverwrite) => {
    if (conflictPromptActiveRef.current) return;
    conflictPromptActiveRef.current = true;
    Modal.confirm({
      title: 'Phát hiện thay đổi từ thiết bị hoặc tab khác',
      content:
        'Dữ liệu nhóm vừa được chỉnh sửa ở nơi khác trước khi bạn lưu. Bạn muốn giữ bản mới nhất từ máy chủ hay ghi đè bằng bản đang chỉnh?',
      okText: 'Vẫn ghi đè bản của tôi',
      cancelText: 'Tải bản mới nhất',
      centered: true,
      onOk: async () => {
        conflictPromptActiveRef.current = false;
        if (latestMs) {
          lastKnownUpdatedAtByGroupRef.current.set(targetId, latestMs);
        }
        await onForceOverwrite();
      },
      onCancel: () => {
        conflictPromptActiveRef.current = false;
        if (latestMs) {
          lastKnownUpdatedAtByGroupRef.current.set(targetId, latestMs);
        }
        messageApi.info('Đã tải lại dữ liệu mới nhất từ máy chủ.');
      },
    });
  };

  const updateActiveGroup = async (updater, newPassword = '', options = {}) => {
    const targetId = activeGroup?.id;
    if (!targetId) return false;
    return enqueueGroupAction(targetId, async () => {
      const currentGroup =
        groupsRef.current.find((g) => g.id === targetId) || activeGroup;
      if (!currentGroup) return false;
      const nextGroup = updater(currentGroup);
      const expectedUpdatedAtMs =
        options.expectedUpdatedAtMs ??
        (lastKnownUpdatedAtByGroupRef.current.get(targetId) || currentGroup.updatedAtMs || 0);
      const requestOptions = {
        ...options,
        expectedUpdatedAtMs,
        enforceConflictCheck: options.forceOverwrite
          ? false
          : options.enforceConflictCheck !== false,
      };

      commitGroupsState((prev) =>
        prev.map((g) => (g.id === targetId ? nextGroup : g))
      );
      const res = await updateGroupOnServer(targetId, nextGroup, newPassword, requestOptions);
      if (!res.ok) {
        commitGroupsState((prev) =>
          prev.map((g) => (g.id === targetId ? currentGroup : g))
        );
        if (res.status === 401) {
          promptLeaderReauthOn401(currentGroup);
        } else if (res.status === 409 && res.code === 'VERSION_CONFLICT') {
          showVersionConflictModal(targetId, res.latestUpdatedAtMs, () =>
            updateActiveGroup(updater, newPassword, { ...options, forceOverwrite: true })
          );
        } else {
          messageApi.error(
            res.error || 'Không thể đồng bộ thay đổi lên máy chủ. Vui lòng thử lại.'
          );
        }
        return false;
      }
      if (res.updatedAtMs) {
        lastKnownUpdatedAtByGroupRef.current.set(targetId, res.updatedAtMs);
      }
      if (res.session && authSession?.groupId === targetId) {
        setAuthSession(res.session);
      }
      return true;
    });
  };

  const notify = (type, text) => {
    if (type === 'error') messageApi.error(text);
    else if (type === 'warning') messageApi.warning(text);
    else messageApi.success(text);
  };

  const promptLeaderReauthOn401 = (targetGroup = activeGroup, customMsg = '') => {
    setServerAuthGroupId(null);
    setLoginPreselectGroup(targetGroup || activeGroup);
    setLoginModalOpen(true);
    messageApi.warning(
      customMsg ||
        'Phiên đăng nhập Leader trên máy chủ đã hết hạn. Vui lòng xác nhận lại mật khẩu Leader.'
    );
  };

  const requireLeaderPermission = () => {
    if (canEditActiveGroup) return true;
    messageApi.warning(`Vui lòng đăng nhập tài khoản Leader của ${activeGroup?.name} để chỉnh sửa.`);
    setLoginPreselectGroup(activeGroup);
    setLoginModalOpen(true);
    return false;
  };

  const requestTelegramReauth = (pendingAction, targetGroup = activeGroup) => {
    pendingTelegramActionRef.current = pendingAction || null;
    setServerAuthGroupId(null);
    setLoginPreselectGroup(targetGroup || activeGroup);
    setLoginModalOpen(true);
    messageApi.info('Vui lòng xác nhận mật khẩu Leader để kích hoạt phiên gửi Telegram.');
  };

  // Auth Handlers (verified authoritatively via server /api/auth/login)
  const handleLogin = async (username, password, rememberMe = false) => {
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

      const matchedGroup = groups.find((g) => g.id === serverRes.session.groupId);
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
                    `${getDefaultBotLabel(pending.groupId)} đã gửi ảnh bảng chia CAP vào Group Telegram.`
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
                pending.successMessage || 'Đã gửi thông báo bảng chia CAP vào Group Telegram.'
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
  };

  const handleLogout = () => {
    void logoutLeaderOnServer();
    setAuthSession(null);
    setServerAuthGroupId(null);
    pendingTelegramActionRef.current = null;
    if (!VIEWER_ALLOWED_TABS.has(activeTab)) {
      setActiveTab('dashboard');
    }
    messageApi.info('Đã chuyển sang chế độ người xem (Xem chia CAP, Quản lý ca làm & Nhóm).');
  };

  const handleChangeLeaderPassword = async (currentPassword, newPassword) => {
    if (!activeGroup || !canEditActiveGroup) {
      return { ok: false, error: 'Bạn cần đăng nhập quyền Leader của nhóm này.' };
    }
    try {
      const res = await changeLeaderPasswordOnServer(
        activeGroup.id,
        currentPassword,
        newPassword
      );
      if (res?.ok) {
        if (res.session) {
          setAuthSession(res.session);
          setServerAuthGroupId(activeGroup.id);
        }
        messageApi.success(
          `Đã đổi mật khẩu Leader cho ${activeGroup.name} và tự động đăng xuất mọi thiết bị khác.`
        );
        return { ok: true };
      }
      if (res?.status === 401) {
        promptLeaderReauthOn401(activeGroup);
      }
      return { ok: false, error: res?.error || 'Không thể đổi mật khẩu.' };
    } catch {
      return { ok: false, error: 'Lỗi hệ thống khi cập nhật mật khẩu.' };
    }
  };

  const handleResetGroupPassword = async (targetGroupId, newPassword) => {
    if (!authSession || authSession.groupId !== 'group-1') {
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
        promptLeaderReauthOn401(groupsRef.current.find((g) => g.id === 'group-1') || activeGroup);
      }
      return { ok: false, error: res?.error || 'Không thể đặt lại mật khẩu cho nhóm này.' };
    } catch {
      return { ok: false, error: 'Lỗi hệ thống khi đặt lại mật khẩu nhóm.' };
    }
  };

  const handleFetchAuditLogs = async (targetGroupId = activeGroup?.id || '') => {
    const cleanId = String(targetGroupId || '').trim();
    if (!cleanId) return;
    setAuditLoadingByGroup((prev) => ({ ...prev, [cleanId]: true }));
    setAuditErrorByGroup((prev) => ({ ...prev, [cleanId]: '' }));
    try {
      const res = await fetchGroupAuditLogsOnServer(cleanId);
      if (res.ok) {
        setAuditLogsByGroup((prev) => ({ ...prev, [cleanId]: res.logs || [] }));
      } else {
        if (res.status === 401) {
          promptLeaderReauthOn401(groupsRef.current.find((g) => g.id === cleanId) || activeGroup);
        }
        setAuditErrorByGroup((prev) => ({
          ...prev,
          [cleanId]: res.error || 'Không thể tải nhật ký thao tác.',
        }));
      }
    } finally {
      setAuditLoadingByGroup((prev) => ({ ...prev, [cleanId]: false }));
    }
  };

  // Group CRUD (persisted through authenticated server gateway -> Firestore)
  const handleCreateGroup = async ({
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
  };

  const handleUpdateGroup = async (groupId, updates, newPassword = '') => {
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

      if (authSession?.groupId === groupId && updatedSession) {
        setAuthSession(updatedSession);
        setServerAuthGroupId(groupId);
      } else if (authSession?.groupId === groupId && updates.leaderAccount) {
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
  };

  const pruneGroupScopedCaches = (groupId) => {
    if (!groupId) return;
    const prefix = `${groupId}:`;
    clearUndoForGroup(groupId);
    setAuditLogsByGroup((prev) => {
      if (!prev[groupId]) return prev;
      const next = { ...prev };
      delete next[groupId];
      return next;
    });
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
  };

  const handleSelectGroup = (nextGroupId) => {
    void flushPendingCellEdits();
    setActiveGroupId(nextGroupId);
  };

  const handleDeleteGroup = async (groupId) => {
    if (groups.length <= 1 || groupId === 'group-1') {
      messageApi.warning('Không thể xóa nhóm mặc định.');
      return;
    }
    try {
      const res = await deleteGroupOnServer(groupId);
      if (!res.ok) {
        if (res.status === 401) {
          const targetGrp = groupsRef.current.find((g) => g.id === groupId) || activeGroup;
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
      if (activeGroupId === groupId && remaining[0]) {
        setActiveGroupId(remaining[0].id);
      }
      if (authSession?.groupId === groupId || serverAuthGroupId === groupId) {
        if (serverAuthGroupId === groupId) {
          setServerAuthGroupId(null);
        }
        if (authSession?.groupId === groupId) {
          setAuthSession(null);
        }
        pendingTelegramActionRef.current = null;
      }
      messageApi.success('Đã xóa nhóm.');
    } catch (err) {
      messageApi.error(formatSyncErrorMessage(err, 'Không thể xóa nhóm trên cơ sở dữ liệu.'));
    }
  };

  const applyDateDraftUpdate = (groupObj, targetDate, nextDateOffers, nextDateMatrix) => {
    const cleanOffers = sortOffersByPointsDesc(nextDateOffers || []);
    const cleanMatrix = normalizeMatrix(nextDateMatrix, cleanOffers, groupObj.members || []);
    const nextDailyDrafts = sanitizeDailyDraftsMap(
      {
        ...(groupObj.dailyDrafts || {}),
        [targetDate]: {
          campaigns: cleanOffers,
          matrix: cleanMatrix,
          updatedAt: new Date().toISOString(),
        },
      },
      groupObj.members || []
    );
    const isToday = targetDate === getTodayDateString();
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
  const handleSaveHistory = async (
    dateStr,
    noteStr = '',
    overrideMatrix = null,
    overwriteHistoryId = null,
    customSuccessMessage = null,
    options = {}
  ) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();

    const latestGroup =
      groupsRef.current.find((g) => g.id === activeGroup?.id) || activeGroup;
    if (!latestGroup) return false;
    const targetDate = dateStr || distributionDate || getTodayDateString();
    const shouldSendTelegram = Boolean(options?.sendTelegram);
    const existingForDateBeforeSave = shouldSendTelegram
      ? getSavedDistributionForDate(history, targetDate)
      : null;

    const latestMembers = latestGroup.members || [];
    const latestMaster = sortOffersByPointsDesc(latestGroup.campaigns || []);
    const latestDateState = resolveDateDistributionState({
      dateStr: targetDate,
      todayStr: getTodayDateString(),
      dailyDrafts: latestGroup.dailyDrafts || {},
      history,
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
      messageApi.warning('Lưu ý: Bản lưu hiện có offer chưa khớp tổng CAP.');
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

    try {
      const histRes = await saveHistoryRecordOnServer(latestGroup.id, record, overwriteHistoryId);
      if (!histRes.ok) {
        if (histRes.status === 401) {
          promptLeaderReauthOn401(latestGroup);
        } else {
          messageApi.error(histRes.error || 'Không thể lưu lịch sử lên máy chủ.');
        }
        return false;
      }
      const draftSynced = await updateActiveGroup(
        (g) => applyDateDraftUpdate(g, targetDate, latestCampaigns, snapStats.matrix),
        '',
        { preserveLatestMembers: true }
      );
      if (!draftSynced) {
        return false;
      }
      messageApi.success(
        customSuccessMessage ||
          (overwriteHistoryId
            ? `Đã lưu cập nhật bảng chia CAP ngày ${formatIsoToDdMmYyyy(record.date)} vào lịch sử và Dashboard ${latestGroup.name}.`
            : `Đã lưu bảng chia CAP ngày ${formatIsoToDdMmYyyy(record.date)} vào lịch sử và hiển thị lên Dashboard ${latestGroup.name}.`)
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
  };

  const markDistributionDelivered = (groupId, targetDate, matrixHash) => {
    if (!groupId || !targetDate || !matrixHash) return;
    setDeliveredMatrixHashes((prev) => ({
      ...prev,
      [`${groupId}:${targetDate}`]: {
        matrixHash,
        sentAt: new Date().toISOString(),
      },
    }));
    void refreshTelegramStatus(groupId);
  };

  const dispatchDistributionTelegram = async ({
    targetGroup,
    targetDate,
    nextStats,
    existingForDate,
    isForceResend = false,
    membersList = null,
    campaignsList = null,
  }) => {
    const resolvedMembers = Array.isArray(membersList) ? membersList : members;
    const resolvedCampaigns = Array.isArray(campaignsList) ? campaignsList : campaigns;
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
        'Đã lưu bảng CAP, nhưng nhóm chưa cấu hình Telegram Group Chat ID hợp lệ trong Cài đặt.'
      );
      return false;
    }

    const matrixHash = computeDistributionVisualHash({
      dateStr: targetDate,
      campaigns: resolvedCampaigns,
      members: resolvedMembers,
      matrix: nextStats.matrix,
    });
    const sched = telegramStatus.byGroup?.[targetGroup.id]?.schedulerState;
    const localDelivered = deliveredMatrixHashes[`${targetGroup.id}:${targetDate}`];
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
        'Bảng chia CAP này đã được lưu và gửi lên Telegram trước đó. Bấm "Gửi lại Telegram" nếu bạn muốn gửi lại.'
      );
      return true;
    }

    const shareBaseUrl = resolveAppBaseUrl({
      configuredPublicUrl:
        groupSettings.publicAppUrl || telegramStatus.publicBaseUrl || DEFAULT_PUBLIC_APP_URL,
      clientOrigin: typeof window !== 'undefined' ? window.location.origin : '',
      env: telegramStatus.publicBaseUrl ? { APP_URL: telegramStatus.publicBaseUrl } : {},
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

    let imageBase64 = null;
    try {
      imageBase64 = renderCapTablePngBase64(imageRenderParams);
      if (!imageBase64) {
        imageBase64 = renderCapTableCompactFallbackBase64(imageRenderParams);
      }
    } catch (renderErr) {
      console.warn('[CAP Image] renderCapTablePngBase64 failed:', renderErr);
      try {
        imageBase64 = renderCapTableCompactFallbackBase64(imageRenderParams);
      } catch {
        imageBase64 = null;
      }
    }

    const meta = { distributionDate: targetDate, matrixHash };

    if (imageBase64) {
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
        ? `${botLabel} đã gửi ảnh bảng chia CAP cập nhật vào Group Telegram ${targetGroup.name}.`
        : `${botLabel} đã gửi ảnh bảng chia CAP ngày ${formatIsoToDdMmYyyy(targetDate)} vào Group Telegram ${targetGroup.name}.`;

      let tgRes = await sendTelegramPhoto(
        targetGroup.id,
        imageBase64,
        caption,
        replyMarkup,
        meta
      );
      if (!tgRes.ok && tgRes.status !== 401 && !tgRes.fatalPermission && defaultCaption && defaultCaption !== caption) {
        tgRes = await sendTelegramPhoto(
          targetGroup.id,
          imageBase64,
          defaultCaption,
          replyMarkup,
          meta
        );
      }
      if (!tgRes.ok && tgRes.status !== 401 && !tgRes.fatalPermission) {
        let compactBase64 = null;
        try {
          compactBase64 = renderCapTableCompactFallbackBase64(imageRenderParams);
        } catch {
          compactBase64 = null;
        }
        if (compactBase64 && compactBase64 !== imageBase64) {
          console.warn(
            '[Telegram sendPhoto] Primary upload failed, retrying with compact JPEG:',
            tgRes.error || tgRes.status
          );
          tgRes = await sendTelegramPhoto(
            targetGroup.id,
            compactBase64,
            defaultCaption || caption,
            replyMarkup,
            meta
          );
        }
      }
      if (tgRes.ok) {
        setServerAuthGroupId(targetGroup.id);
        markDistributionDelivered(targetGroup.id, targetDate, matrixHash);
        messageApi.success(successMsg);
        return true;
      }
      if (tgRes.status === 401) {
        let compactBase64 = null;
        try {
          compactBase64 = renderCapTableCompactFallbackBase64(imageRenderParams);
        } catch {
          compactBase64 = null;
        }
        requestTelegramReauth({
          type: 'photo',
          groupId: targetGroup.id,
          imageBase64,
          compactImageBase64: compactBase64,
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
          7
        );
        return true;
      }
      messageApi.warning(
        `Đã lưu bảng CAP, nhưng chưa gửi được Telegram: ${fallbackRes.error || photoError}`
      );
      return false;
    }

    const successMsg = isUpdate
      ? `${botLabel} đã gửi cập nhật bảng chia CAP vào Group Telegram ${targetGroup.name}.`
      : `${botLabel} đã gửi bảng chia CAP ngày ${formatIsoToDdMmYyyy(targetDate)} vào Group Telegram ${targetGroup.name}.`;

    const tgRes = await sendTelegramNotification(
      targetGroup.id,
      fallbackTextMessage,
      replyMarkup,
      meta
    );
    if (tgRes.ok) {
      setServerAuthGroupId(targetGroup.id);
      markDistributionDelivered(targetGroup.id, targetDate, matrixHash);
      messageApi.success(successMsg);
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
    messageApi.warning(`Đã lưu bảng CAP, nhưng chưa gửi được Telegram: ${tgRes.error}`);
    return false;
  };

  const handlePublishDistribution = async (dateStr) => {
    if (!requireLeaderPermission()) return false;
    if (publishingRef.current) return false;

    publishingRef.current = true;
    setIsPublishingDistribution(true);
    try {
      await flushPendingCellEdits();
      const targetDate = dateStr || distributionDate || getTodayDateString();
      const existingForDate = getSavedDistributionForDate(history, targetDate);

      return await handleSaveHistory(
        targetDate,
        existingForDate?.note || 'Bảng chia CAP chính thức',
        null,
        existingForDate?.id || null,
        `Đã lưu bảng chia CAP ngày ${formatIsoToDdMmYyyy(targetDate)} vào lịch sử và hiển thị bên Dashboard.`,
        { sendTelegram: true }
      );
    } finally {
      publishingRef.current = false;
      setIsPublishingDistribution(false);
    }
  };

  const handleResendDistributionTelegram = async (dateStr) => {
    if (!requireLeaderPermission()) return false;
    if (!activeGroup || publishingRef.current) return false;

    publishingRef.current = true;
    setIsPublishingDistribution(true);
    try {
      await flushPendingCellEdits();
      const targetDate = dateStr || distributionDate || getTodayDateString();
      const existingForDate = getSavedDistributionForDate(history, targetDate);
      const nextStats = computeDistributionStats(matrix, campaigns, members, targetDate);
      return await dispatchDistributionTelegram({
        targetGroup: activeGroup,
        targetDate,
        nextStats,
        existingForDate,
        isForceResend: true,
      });
    } finally {
      publishingRef.current = false;
      setIsPublishingDistribution(false);
    }
  };

  const handleSaveGroupTelegramBotToken = async (
    groupId,
    botToken,
    { allowReauthPrompt = true } = {}
  ) => {
    const cleanToken = String(botToken || '').trim();
    if (!isValidTelegramBotToken(cleanToken)) {
      messageApi.error(
        'Bot Token không hợp lệ. Token từ @BotFather thường có dạng 123456789:AAH...'
      );
      return { ok: false, error: 'Định dạng Bot Token không hợp lệ.' };
    }
    const res = await saveGroupTelegramBotToken(groupId, cleanToken);
    if (res.ok) {
      setServerAuthGroupId(groupId);
      if (res.groupStatus) {
        setTelegramStatus((prev) => ({
          ...prev,
          configured: groupId === activeGroup?.id ? res.groupStatus.configured : prev.configured,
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
        const targetGroup = groups.find((g) => g.id === groupId) || activeGroup;
        requestTelegramReauth({ type: 'saveToken', groupId, botToken: cleanToken }, targetGroup);
      } else {
        messageApi.warning(res.error || 'Vui lòng đăng nhập lại Leader để lưu Bot Token.');
      }
    } else {
      messageApi.error(res.error || 'Không thể lưu Bot Token riêng cho nhóm.');
    }
    return res;
  };

  const handleDeleteGroupTelegramBotToken = async (
    groupId,
    { allowReauthPrompt = true } = {}
  ) => {
    const res = await deleteGroupTelegramBotToken(groupId);
    if (res.ok) {
      setServerAuthGroupId(groupId);
      if (res.groupStatus) {
        setTelegramStatus((prev) => ({
          ...prev,
          configured: groupId === activeGroup?.id ? res.groupStatus.configured : prev.configured,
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
        const targetGroup = groups.find((g) => g.id === groupId) || activeGroup;
        requestTelegramReauth({ type: 'deleteToken', groupId }, targetGroup);
      } else {
        messageApi.warning(res.error || 'Vui lòng đăng nhập lại Leader để xóa Bot Token.');
      }
    } else {
      messageApi.error(res.error || 'Không thể xóa Bot Token riêng của nhóm.');
    }
    return res;
  };

  const handleTestTelegram = async (
    groupId,
    chatId,
    { allowReauthPrompt = true, botToken = '' } = {}
  ) => {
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
        const targetGroup = groups.find((g) => g.id === groupId) || activeGroup;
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
  };

  // Real-time CAP Completion Toggle (allowed for both Viewer & Leader)
  const handleToggleCompletion = async (offerId, memberId, nextDone, dateOverride = null) => {
    const targetId = activeGroup?.id;
    if (!targetId) return;
    const targetDate = dateOverride || dashboardDate || getTodayDateString();
    const prevCompletions = activeGroup.completions || {};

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
      commitGroupsState((prev) =>
        prev.map((g) => (g.id === targetId ? { ...g, completions: prevCompletions } : g))
      );
      messageApi.error(
        formatSyncErrorMessage(err, 'Không thể đồng bộ trạng thái hoàn thành lên máy chủ.')
      );
    } finally {
      endPendingCount(pendingCompletionEditsRef, targetId);
    }
  };

  // Distribution
  const runDistribution = async (customSeed, switchToDistribute = true) => {
    if (!requireLeaderPermission()) return;
    await flushPendingCellEdits();
    const targetDate = distributionDate || getTodayDateString();
    const groupLocked = lockedCellsByGroup[currentLockKey] || {};
    const res = autoDistributeCaps(members, campaigns, settings, customSeed, targetDate, {
      lockedCells: groupLocked,
      baseMatrix: matrix,
      rolloverOffsets: rolloverInfo.offsetsByMemberId,
    });
    if (!res.ok) {
      messageApi.error(res.error);
      return;
    }

    if (activeGroup?.id) {
      pushUndoSnapshot(activeGroup.id, {
        label: 'Chia CAP tự động',
        date: targetDate,
        campaigns,
        matrix,
        members,
      });
    }

    const synced = await updateActiveGroup(
      (g) => applyDateDraftUpdate(g, targetDate, campaigns, res.matrix),
      '',
      {
        preserveLatestMembers: true,
        auditAction: 'auto_distribute',
        auditSummary: `Tự động chia ${res.stats.assignedTotalCap} CAP (${res.stats.assignedTotalPoints.toLocaleString('vi-VN')} point)`,
        auditDate: targetDate,
      }
    );
    if (!synced) return;
    setAlternativesByGroup((prev) => ({
      ...prev,
      [currentAlternativesKey]: res.alternatives || [],
    }));

    if (switchToDistribute) {
      setActiveTab('distribute');
    }

    messageApi.success(
      `Đã chia nháp ${res.stats.assignedTotalCap} CAP (${res.stats.assignedTotalPoints.toLocaleString('vi-VN')} point). Bấm "Lưu bảng chia CAP" để lưu lịch sử và hiển thị bên Dashboard.`
    );
    if (res.missingShiftWarnings?.hasMissing) {
      const names = res.missingShiftWarnings.missingMembers.map((m) => m.name).join(', ');
      messageApi.warning(
        `Lưu ý: ${res.missingShiftWarnings.missingMembers.length} thành viên chưa có đủ lịch ca (${names}), đang tạm tính theo ca mặc định.`
      );
    }
  };

  const handleAutoDistribute = () => {
    const nextSeed = seedCounter + 101;
    setSeedCounter(nextSeed);
    runDistribution(nextSeed, true);
  };

  const handleSelectAlternative = async (altMatrix) => {
    if (!requireLeaderPermission()) return;
    await flushPendingCellEdits();
    const targetDate = distributionDate || getTodayDateString();
    if (activeGroup?.id) {
      pushUndoSnapshot(activeGroup.id, {
        label: 'Đổi phương án gợi ý',
        date: targetDate,
        campaigns,
        matrix,
        members,
      });
    }
    const normalized = normalizeMatrix(altMatrix, campaigns, members);
    const synced = await updateActiveGroup(
      (g) => applyDateDraftUpdate(g, targetDate, campaigns, normalized),
      '',
      {
        preserveLatestMembers: true,
        auditAction: 'auto_distribute',
        auditSummary: `Chọn phương án gợi ý chia CAP ngày ${formatIsoToDdMmYyyy(targetDate)}`,
        auditDate: targetDate,
      }
    );
    if (!synced) return;
    messageApi.success('Đã chuyển sang phương án phân chia được chọn.');
  };

  const handleCellChange = (campaignId, memberId, value) => {
    if (!requireLeaderPermission()) return;
    const targetGroupId = activeGroup?.id;
    if (!targetGroupId) return;
    const targetDate = distributionDate || getTodayDateString();
    const cleanVal = Math.max(0, Math.min(10000, Math.floor(Number(value) || 0)));

    const burstKey = `${targetGroupId}:${targetDate}`;
    const nowMs = Date.now();
    if (
      cellUndoBurstRef.current.key !== burstKey ||
      nowMs - cellUndoBurstRef.current.atMs > 4000
    ) {
      pushUndoSnapshot(targetGroupId, {
        label: 'Sửa ô CAP thủ công',
        date: targetDate,
        campaigns,
        matrix,
        members,
      });
    }
    cellUndoBurstRef.current = { key: burstKey, atMs: nowMs };

    // Apply optimistic state immediately on the freshest group snapshot
    commitGroupsState((prev) =>
      prev.map((g) => {
        if (g.id !== targetGroupId) return g;
        const gMaster = sortOffersByPointsDesc(g.campaigns || []);
        const gMembers = g.members || [];
        const gDateState = resolveDateDistributionState({
          dateStr: targetDate,
          todayStr: getTodayDateString(),
          dailyDrafts: g.dailyDrafts || {},
          history,
          masterCampaigns: gMaster,
          members: gMembers,
          legacyMatrix: g.matrix,
        });
        const nextDateMatrix = {
          ...gDateState.matrix,
          [campaignId]: {
            ...(gDateState.matrix[campaignId] || {}),
            [memberId]: cleanVal,
          },
        };
        return applyDateDraftUpdate(g, targetDate, gDateState.campaigns, nextDateMatrix);
      })
    );

    if (pendingCellFlushRef.current?.timer) {
      clearTimeout(pendingCellFlushRef.current.timer);
    }

    const flushFn = () => {
      const actionPromise = enqueueGroupAction(targetGroupId, async () => {
        const latestGroup = groupsRef.current.find((g) => g.id === targetGroupId);
        if (!latestGroup) return false;
        const expectedUpdatedAtMs =
          lastKnownUpdatedAtByGroupRef.current.get(targetGroupId) || latestGroup.updatedAtMs || 0;
        const sendCellPatch = async (forceOverwrite = false) =>
          updateGroupOnServer(targetGroupId, latestGroup, '', {
            preserveLatestMembers: true,
            expectedUpdatedAtMs,
            enforceConflictCheck: !forceOverwrite,
            forceOverwrite,
            auditAction: 'manual_matrix_edit',
            auditSummary: `Chỉnh sửa tay số CAP ngày ${formatIsoToDdMmYyyy(targetDate)}`,
            auditDate: targetDate,
          });
        const res = await sendCellPatch(false);
        if (!res.ok) {
          if (res.status === 401) {
            promptLeaderReauthOn401(latestGroup);
          } else if (res.status === 409 && res.code === 'VERSION_CONFLICT') {
            showVersionConflictModal(targetGroupId, res.latestUpdatedAtMs, async () => {
              const forced = await sendCellPatch(true);
              if (forced.ok && forced.updatedAtMs) {
                lastKnownUpdatedAtByGroupRef.current.set(targetGroupId, forced.updatedAtMs);
              }
            });
          } else {
            messageApi.error(
              res.error || 'Không thể đồng bộ thay đổi lên máy chủ. Vui lòng thử lại.'
            );
          }
          return false;
        }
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
    }, 280);

    pendingCellFlushRef.current = {
      groupId: targetGroupId,
      timer,
      flush: flushFn,
    };
  };

  const handleUndo = async () => {
    if (!requireLeaderPermission() || !activeGroup?.id) return false;
    await flushPendingCellEdits();
    const targetGroupId = activeGroup.id;
    const snap = popUndoSnapshot(targetGroupId);
    if (!snap) {
      messageApi.info('Không còn thao tác nào để hoàn tác.');
      return false;
    }
    const restoreDate = snap.date || distributionDate || getTodayDateString();
    if (restoreDate !== distributionDate) {
      setDistributionDate(restoreDate);
    }
    const synced = await updateActiveGroup(
      (g) => {
        const nextBase = {
          ...g,
          ...(Array.isArray(snap.members) && snap.members.length > 0 ? { members: snap.members } : {}),
          ...(Array.isArray(snap.masterCampaigns) ? { campaigns: snap.masterCampaigns } : {}),
        };
        return applyDateDraftUpdate(nextBase, restoreDate, snap.campaigns, snap.matrix);
      },
      '',
      {
        preserveLatestMembers: false,
        auditAction: 'undo_restore',
        auditSummary: `Hoàn tác: ${snap.label}`,
        auditDate: restoreDate,
      }
    );
    if (!synced) return false;
    messageApi.success(`Đã hoàn tác: ${snap.label}`);
    return true;
  };

  const handleApplyDailyOffers = async (
    dateStr,
    nextOffers,
    nextMatrix,
    selectionItems = []
  ) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    const targetDate = dateStr || distributionDate || getTodayDateString();
    const todayStr = getTodayDateString();
    if (activeGroup?.id) {
      pushUndoSnapshot(activeGroup.id, {
        label: 'Chọn offer ngày',
        date: targetDate,
        campaigns,
        masterCampaigns: activeGroup.campaigns || [],
        matrix,
        members,
      });
    }
    const synced = await updateActiveGroup(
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
    if (!synced) return false;
    setAlternativesByGroup((prev) => ({
      ...prev,
      [`${activeGroup.id}:${targetDate}`]: [],
    }));
    messageApi.success(
      `Đã cập nhật ${nextOffers.length} offer cho ngày ${formatIsoToDdMmYyyy(targetDate)}, đồng thời bật hiện và đồng bộ Số CAP sang Quản lý offer.`
    );
    return true;
  };

  const handleToggleLockCell = (campaignId, memberId) => {
    if (!activeGroup?.id || !currentLockKey) return;
    setLockedCellsByGroup((prev) => {
      const groupMap = { ...(prev[currentLockKey] || {}) };
      const campMap = { ...(groupMap[campaignId] || {}) };
      if (campMap[memberId]) {
        delete campMap[memberId];
      } else {
        campMap[memberId] = true;
      }
      groupMap[campaignId] = campMap;
      return { ...prev, [currentLockKey]: groupMap };
    });
  };

  const handleUnlockAllCells = () => {
    if (!activeGroup?.id || !currentLockKey) return;
    setLockedCellsByGroup((prev) => ({
      ...prev,
      [currentLockKey]: {},
    }));
    messageApi.info('Đã mở khóa tất cả ô CAP đã ghim.');
  };

  const handleExportRecordToExcel = async (record) => {
    if (!record) {
      messageApi.warning('Chưa có bảng chia CAP được lưu cho ngày này để xuất Excel.');
      return;
    }
    const targetDate = record.date || dashboardDate || getTodayDateString();
    const formattedDate = formatIsoToDdMmYyyy(targetDate);
    const { exportDistributionToExcel } = await import('./utils/excelService.js');
    const res = exportDistributionToExcel({
      matrix: record.matrix || {},
      campaigns: sortOffersByPointsDesc(record.campaigns || []),
      members: record.members || [],
      dateLabel: formattedDate,
      fileName: `CAP_Manager_${activeGroup?.name?.replace(/\s+/g, '_')}_${formattedDate.replace(/\//g, '-')}.xlsx`,
    });
    if (!res.ok) {
      messageApi.error(res.error);
      return;
    }
    messageApi.success(`Đã xuất file Excel: ${res.fileName}`);
  };

  const handleExportExcel = async () => {
    if (safeTab === 'dashboard') {
      const savedForDashboard = getSavedDistributionForDate(history, dashboardDate);
      await handleExportRecordToExcel(savedForDashboard);
      return;
    }
    const targetDate = distributionDate || getTodayDateString();
    const formattedDate = formatIsoToDdMmYyyy(targetDate);
    const { exportDistributionToExcel } = await import('./utils/excelService.js');
    const res = exportDistributionToExcel({
      matrix,
      campaigns,
      members,
      dateLabel: formattedDate,
      fileName: `CAP_Manager_${activeGroup?.name?.replace(/\s+/g, '_')}_${formattedDate.replace(/\//g, '-')}.xlsx`,
    });
    if (!res.ok) {
      messageApi.error(res.error);
      return;
    }
    messageApi.success(`Đã xuất file Excel: ${res.fileName}`);
  };

  // Member CRUD + Atomic Multi-Day Shift Management
  const handleAddMember = async (member) => {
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
  };

  const handleUpdateMember = async (updated) => {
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
  };

  const handleUpdateMemberMultiDateShifts = async (memberId, dateShiftsMap) => {
    const todayStr = getTodayDateString();
    const filteredMap = {};
    let blockedPast = false;

    for (const [dateStr, nextShifts] of Object.entries(dateShiftsMap || {})) {
      if (!canEditActiveGroup && dateStr < todayStr) {
        blockedPast = true;
        continue;
      }
      filteredMap[dateStr] = Array.isArray(nextShifts) ? nextShifts : [];
    }

    const entries = Object.entries(filteredMap);
    if (entries.length === 0) {
      if (blockedPast) {
        messageApi.warning('Chế độ người xem chỉ được chỉnh sửa ca làm từ hôm nay trở về sau.');
      }
      return;
    }

    const targetGroupId = activeGroup?.id;
    if (!targetGroupId) return;
    const previousMembers =
      groupsRef.current.find((g) => g.id === targetGroupId)?.members || activeGroup.members;

    // Optimistic local state update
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
      await enqueueGroupAction(targetGroupId, async () => {
        if (entries.length === 1) {
          await updateMemberDateShiftsInFirestore(
            targetGroupId,
            memberId,
            entries[0][0],
            entries[0][1]
          );
        } else {
          await updateMemberMultiDateShiftsInFirestore(targetGroupId, memberId, filteredMap);
        }
        return true;
      });
    } catch (err) {
      commitGroupsState((prev) =>
        prev.map((g) => (g.id === targetGroupId ? { ...g, members: previousMembers } : g))
      );
      messageApi.error(
        formatSyncErrorMessage(err, 'Không thể lưu thay đổi ca làm lên máy chủ.')
      );
    }
  };

  const handleUpdateMemberDateShifts = async (memberId, dateStr, nextShifts) => {
    return handleUpdateMemberMultiDateShifts(memberId, { [dateStr]: nextShifts });
  };

  const handleBatchImportShiftSchedule = async (memberDateShiftsMap) => {
    if (!requireLeaderPermission()) return false;
    if (!activeGroup?.id) return false;
    const targetGroupId = activeGroup.id;
    const previousMembers =
      groupsRef.current.find((g) => g.id === targetGroupId)?.members || activeGroup.members;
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
          promptLeaderReauthOn401(activeGroup);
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
  };

  const handleDeleteMember = async (memberId) => {
    if (!requireLeaderPermission()) return false;
    if (members.length <= 1) {
      messageApi.warning('Nhóm cần giữ lại ít nhất 1 thành viên.');
      return false;
    }
    const targetMember = members.find((m) => m.id === memberId);
    if (activeGroup?.id) {
      pushUndoSnapshot(activeGroup.id, {
        label: `Xóa thành viên "${targetMember?.name || ''}"`,
        date: distributionDate || getTodayDateString(),
        campaigns,
        matrix,
        members,
      });
    }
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
  };

  // Helper to preserve legacy unsaved today matrix as a draft before editing Master Catalog
  const preserveLegacyTodayDraftIfNeeded = (g) => {
    const todayStr = getTodayDateString();
    const existingDrafts = g.dailyDrafts || {};
    if (existingDrafts[todayStr] || getSavedDistributionForDate(history, todayStr)) {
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
  };

  const maybeEnsureCustomFolder = (existingFolders, folderName) => {
    const cleanFolder = sanitizeFolderGroupName(folderName);
    if (!cleanFolder || PRESET_OFFER_FOLDER_GROUPS.includes(cleanFolder)) {
      return sanitizeCustomFolders(existingFolders);
    }
    return addCustomFolder(existingFolders, cleanFolder);
  };

  // Master Catalog Offer CRUD (does not overwrite per-date CAP drafts or saved days)
  const handleAddCampaign = async (offer) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    return updateActiveGroup(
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
  };

  const handleUpdateCampaign = async (updated) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    return updateActiveGroup(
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
  };

  const handleDeleteCampaign = async (offerId) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    const targetOffer = allCampaigns.find((c) => c.id === offerId);
    if (activeGroup?.id) {
      pushUndoSnapshot(activeGroup.id, {
        label: `Xóa offer "${targetOffer?.code || ''}"`,
        date: distributionDate || getTodayDateString(),
        campaigns,
        masterCampaigns: activeGroup.campaigns || [],
        matrix,
        members,
      });
    }
    const synced = await updateActiveGroup(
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
    if (synced) messageApi.success('Đã xóa offer khỏi Kho offer.');
    return synced;
  };

  const handleReplaceCampaigns = async (nextOffers) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    const sorted = sortOffersByPointsDesc(nextOffers);
    return updateActiveGroup(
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
  };

  // Persistent per-group offer folder management
  const handleCreateOfferFolder = async (folderName) => {
    if (!requireLeaderPermission()) return false;
    const cleanName = sanitizeFolderGroupName(folderName);
    if (!cleanName) return false;
    return updateActiveGroup(
      (g) => ({
        ...g,
        customFolders: addCustomFolder(g.customFolders, cleanName),
      }),
      '',
      { preserveLatestMembers: true }
    );
  };

  const handleMoveOffersToFolder = async (offerIds, folderName) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    const cleanFolder = sanitizeFolderGroupName(folderName);
    return updateActiveGroup(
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
  };

  const handleRenameOfferFolder = async (oldName, newName) => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    const cleanOld = sanitizeFolderGroupName(oldName);
    const cleanNew = sanitizeFolderGroupName(newName);
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return false;
    return updateActiveGroup(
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
  };

  const handleDeleteOfferFolder = async (folderName, mode = 'move_to_other') => {
    if (!requireLeaderPermission()) return false;
    await flushPendingCellEdits();
    const cleanName = sanitizeFolderGroupName(folderName);
    if (!cleanName) return false;
    return updateActiveGroup(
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
  };

  // History actions

  const handleDeleteHistory = async (historyId) => {
    if (!requireLeaderPermission()) return;
    try {
      const res = await deleteHistoryRecordOnServer(activeGroup.id, historyId);
      if (!res.ok) {
        if (res.status === 401) {
          promptLeaderReauthOn401(activeGroup);
        } else {
          messageApi.error(res.error || 'Không thể xóa bản lưu lịch sử.');
        }
        return;
      }
      messageApi.success('Đã xóa bản lưu lịch sử.');
    } catch (err) {
      messageApi.error(formatSyncErrorMessage(err, 'Không thể xóa bản lưu lịch sử.'));
    }
  };

  // Settings & Data management
  const handleRunCronCheck = async () => {
    if (!activeGroup?.id || !requireLeaderPermission()) {
      return { ok: false };
    }
    if (activeGroup.id !== 'group-1') {
      messageApi.error('Chỉ Leader Nhóm 1 mới có quyền chạy kiểm tra Cron chống ngủ server.');
      return { ok: false };
    }
    const res = await triggerManualCronCheck(activeGroup.id);
    if (res.ok) {
      setServerAuthGroupId(activeGroup.id);
      void refreshTelegramStatus(activeGroup.id);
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
        activeGroup,
        'Vui lòng xác nhận mật khẩu Leader để chạy kiểm tra lịch gửi ngay.'
      );
    } else {
      messageApi.error(res.error || 'Không thể kiểm tra lịch gửi tự động.');
    }
    return res;
  };

  const handleUpdateSettings = async (patchOrUpdater) => {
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
        auditAction: 'settings_update',
        auditSummary: 'Cập nhật cấu hình nhóm',
      }
    );
    if (ok && activeGroup?.id) {
      void refreshTelegramStatus(activeGroup.id);
    }
    return ok;
  };

  const handleSyncPublicAppUrl = async (nextPublicAppUrl) => {
    if (!requireLeaderPermission()) return false;
    if (activeGroup?.id !== 'group-1') {
      messageApi.error('Chỉ Leader Nhóm 1 mới có quyền chỉnh sửa và đồng bộ link web công khai.');
      return false;
    }
    const res = await syncPublicAppUrlOnServer(nextPublicAppUrl);
    if (!res.ok) {
      if (res.status === 401) {
        promptLeaderReauthOn401(activeGroup);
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
    void refreshTelegramStatus(activeGroup.id);
    return res;
  };

  const handleResetDefaults = async () => {
    if (!requireLeaderPermission()) return;
    await flushPendingCellEdits();
    const targetGroupId = activeGroup?.id;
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
    messageApi.success(`Đã khôi phục cài đặt mặc định cho ${activeGroup.name}.`);
  };

  const handleExportBackupJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      activeGroup,
      groups,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CAP_Manager_Backup_${formatIsoToDdMmYyyy(getTodayDateString()).replace(/\//g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    messageApi.success('Đã tải file sao lưu JSON.');
  };

  if (!groupsLoaded) {
    return (
      <ConfigProvider locale={viVN} theme={antdTheme}>
        {contextHolder}
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8FAFC] dark:bg-[#090F1D] gap-3">
          <Spin size="large" />
          <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
            Đang đồng bộ dữ liệu CAP Manager...
          </div>
        </div>
      </ConfigProvider>
    );
  }

  const safeTab = !canEditActiveGroup && !VIEWER_ALLOWED_TABS.has(activeTab) ? 'dashboard' : activeTab;

  return (
    <ConfigProvider locale={viVN} theme={antdTheme}>
      {contextHolder}
      <LayoutShell
        activeTab={safeTab}
        onTabChange={(nextTab) => {
          void flushPendingCellEdits();
          setActiveTab(nextTab);
        }}
        groups={groups}
        activeGroup={activeGroup}
        onSelectGroup={handleSelectGroup}
        authSession={authSession}
        canEditActiveGroup={canEditActiveGroup}
        onOpenLogin={() => {
          setLoginPreselectGroup(activeGroup);
          setLoginModalOpen(true);
        }}
        onOpenChangePassword={() => setChangePwdModalOpen(true)}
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
            onChangeDashboardDate={setDashboardDate}
            completions={activeGroup?.completions || {}}
            onToggleCompletion={(offerId, memberId, nextDone) =>
              handleToggleCompletion(offerId, memberId, nextDone, dashboardDate)
            }
            onOpenDistributeForDate={(dateStr) => {
              if (dateStr) setDistributionDate(dateStr);
              setActiveTab('distribute');
            }}
            onNavigate={(nextTab) => {
              void flushPendingCellEdits();
              setActiveTab(nextTab);
            }}
            onExportRecord={handleExportRecordToExcel}
            onNotify={notify}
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
              onOpenLogin={() => {
                setLoginPreselectGroup(activeGroup);
                setLoginModalOpen(true);
              }}
              members={members}
              campaigns={campaigns}
              masterCampaigns={allCampaigns}
              dateStateSource={dateStateSource}
              matrix={matrix}
              history={history}
              stats={stats}
              settings={settings}
              distributionDate={distributionDate}
              onChangeDistributionDate={(nextDate) => {
                void flushPendingCellEdits();
                setDistributionDate(nextDate);
              }}
              alternatives={alternativesByGroup[currentAlternativesKey] || []}
              onUpdateSettings={handleUpdateSettings}
              onAutoDistribute={handleAutoDistribute}
              onSelectAlternative={handleSelectAlternative}
              onCellChange={handleCellChange}
              onApplyDailyOffers={handleApplyDailyOffers}
              onPublishDistribution={handlePublishDistribution}
              isPublishing={isPublishingDistribution}
              telegramConfigured={Boolean(activeGroupTelegramStatus?.configured)}
              isTelegramDeliveredForCurrentMatrix={isTelegramDeliveredForCurrentMatrix}
              telegramSentAtForCurrentDate={telegramSentAtForCurrentDate}
              onResendTelegram={() => handleResendDistributionTelegram(distributionDate)}
              onSaveHistory={handleSaveHistory}
              onExportExcel={handleExportExcel}
              lockedCells={lockedCellsByGroup[currentLockKey] || {}}
              onToggleLockCell={handleToggleLockCell}
              onUnlockAllCells={handleUnlockAllCells}
              canUndo={Boolean(peekUndoSnapshot(activeGroup?.id || ''))}
              undoLabel={peekUndoSnapshot(activeGroup?.id || '')?.label || ''}
              onUndo={handleUndo}
              rolloverInfo={rolloverInfo}
              onNavigateMembers={() => setActiveTab('members')}
              onNotify={notify}
            />
          )}

          {safeTab === 'campaigns' && canEditActiveGroup && (
            <CampaignsView
              activeGroup={activeGroup}
              canEdit={canEditActiveGroup}
              onOpenLogin={() => {
                setLoginPreselectGroup(activeGroup);
                setLoginModalOpen(true);
              }}
              campaigns={allCampaigns}
              customFolders={activeGroup?.customFolders || []}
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
              onOpenLogin={() => {
                setLoginPreselectGroup(activeGroup);
                setLoginModalOpen(true);
              }}
              members={members}
              stats={stats}
              onAddMember={handleAddMember}
              onUpdateMember={handleUpdateMember}
              onUpdateMemberDateShifts={handleUpdateMemberDateShifts}
              onBatchImportShiftSchedule={handleBatchImportShiftSchedule}
              onDeleteMember={handleDeleteMember}
              onNotify={notify}
              onRequestReauth={() => requestTelegramReauth(null)}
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
              onSelectGroup={handleSelectGroup}
              onCreateGroup={handleCreateGroup}
              onUpdateGroup={handleUpdateGroup}
              onDeleteGroup={handleDeleteGroup}
              onTestTelegram={handleTestTelegram}
              onDeleteTelegramBotToken={handleDeleteGroupTelegramBotToken}
              onOpenLoginForGroup={(g) => {
                setLoginPreselectGroup(g);
                setLoginModalOpen(true);
              }}
              onReauthenticateTelegram={(g) => {
                setLoginPreselectGroup(g || activeGroup);
                setLoginModalOpen(true);
              }}
              onResetGroupPassword={handleResetGroupPassword}
              onNotify={notify}
            />
          )}

          {safeTab === 'history' && canEditActiveGroup && (
            <HistoryView
              groupName={activeGroup?.name || 'Nhóm'}
              activeGroupId={activeGroup?.id || ''}
              history={history}
              canViewAuditLogs={Boolean(canEditActiveGroup || authSession?.groupId === 'group-1')}
              auditLogs={auditLogsByGroup[activeGroup?.id] || []}
              auditLoading={Boolean(auditLoadingByGroup[activeGroup?.id])}
              auditError={auditErrorByGroup[activeGroup?.id] || ''}
              onFetchAuditLogs={handleFetchAuditLogs}
              onDeleteHistory={handleDeleteHistory}
              onNotify={notify}
            />
          )}

          {safeTab === 'settings' && canEditActiveGroup && (
            <SettingsView
              activeGroup={activeGroup}
              canEdit={canEditActiveGroup}
              telegramSessionActive={telegramSessionActive}
              onOpenLogin={() => {
                setLoginPreselectGroup(activeGroup);
                setLoginModalOpen(true);
              }}
              onReauthenticateTelegram={() => {
                setLoginPreselectGroup(activeGroup);
                setLoginModalOpen(true);
              }}
              settings={settings}
              telegramStatus={{
                ...telegramStatus,
                ...activeGroupTelegramStatus,
              }}
              onUpdateSettings={handleUpdateSettings}
              onSyncPublicAppUrl={handleSyncPublicAppUrl}
              groupsCount={groups.length}
              onSaveTelegramBotToken={handleSaveGroupTelegramBotToken}
              onDeleteTelegramBotToken={handleDeleteGroupTelegramBotToken}
              onTestTelegram={handleTestTelegram}
              onRunCronCheck={handleRunCronCheck}
              onResetDefaults={handleResetDefaults}
              onExportBackupJson={handleExportBackupJson}
              onNotify={notify}
              publicShareBaseUrl={resolveAppBaseUrl({
                configuredPublicUrl: settings.publicAppUrl || DEFAULT_PUBLIC_APP_URL,
                clientOrigin: typeof window !== 'undefined' ? window.location.origin : '',
                env: telegramStatus.publicBaseUrl ? { APP_URL: telegramStatus.publicBaseUrl } : {},
              })}
            />
          )}
        </Suspense>
      </LayoutShell>

      <LoginModal
        open={loginModalOpen}
        groups={groups}
        preselectedGroup={loginPreselectGroup || activeGroup}
        onClose={() => {
          pendingTelegramActionRef.current = null;
          setLoginModalOpen(false);
        }}
        onLogin={handleLogin}
      />

      <ChangePasswordModal
        open={changePwdModalOpen}
        groupName={activeGroup?.name || ''}
        username={authSession?.username || ''}
        onClose={() => setChangePwdModalOpen(false)}
        onSubmit={handleChangeLeaderPassword}
      />
    </ConfigProvider>
  );
}
