import type { Request } from 'express';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Firestore,
} from 'firebase/firestore';
import {
  buildReleaseSchedulerClaimState,
  evaluateSchedulerClaim,
  findDueScheduledJobsForGroup,
  markScheduledJobCompletedInMemory,
  pruneSchedulerMemoryForDate,
  type PersistedSchedulerState,
  type SchedulerMemoryRecord,
} from './schedulerHelpers.ts';
import { normalizeMatrix, sortOffersByPointsDesc } from '../utils/capAlgorithm.js';
import { getSavedDistributionForDate } from '../utils/dashboardSchedule.js';
import {
  formatTelegramCutoffNudgeMessage,
  formatTelegramDailySummaryMessage,
} from '../utils/telegramCommands.js';
import {
  buildDashboardShareLink,
  getVietnamDateTimeParts,
  isValidTelegramChatId,
  normalizeTimeHHMM,
  shouldRunScheduledJob,
} from '../utils/telegramMessages.js';

export interface SharedGroupDoc {
  id: string;
  name?: string;
  visibility?: string;
  members?: Array<Record<string, any>>;
  campaigns?: Array<Record<string, any>>;
  matrix?: Record<string, any>;
  completions?: Record<string, any>;
  settings?: Record<string, any>;
}

export interface GroupSchedulerStateData {
  groupId: string;
  lastShiftReminderDate: string;
  lastShiftReminderSentAt: string;
  lastShiftReminderStatus: 'none' | 'sent' | 'failed';
  lastShiftReminderError: string;
  lastCutoffNudgeDate: string;
  lastCutoffNudgeTargetTime: string;
  lastCutoffNudgeSentAt: string;
  lastDailySummaryDate: string;
  lastDailySummaryTargetTime: string;
  lastDailySummarySentAt: string;
  lastDistributionSentDate: string;
  lastDistributionMatrixHash: string;
  lastDistributionSentAt: string;
}

export interface GroupTelegramStatusEntry {
  configured: boolean;
  source: string;
  botUsername: string;
  tokenMasked: string;
  encryptedAtRest: boolean;
  decryptError: boolean;
  schedulerState: GroupSchedulerStateData;
}

const DEFAULT_SCHEDULER_STATE = (groupId: string): GroupSchedulerStateData => ({
  groupId,
  lastShiftReminderDate: '',
  lastShiftReminderSentAt: '',
  lastShiftReminderStatus: 'none',
  lastShiftReminderError: '',
  lastCutoffNudgeDate: '',
  lastCutoffNudgeTargetTime: '',
  lastCutoffNudgeSentAt: '',
  lastDailySummaryDate: '',
  lastDailySummaryTargetTime: '',
  lastDailySummarySentAt: '',
  lastDistributionSentDate: '',
  lastDistributionMatrixHash: '',
  lastDistributionSentAt: '',
});

export function parseSchedulerStateDoc(
  cleanId: string,
  raw: Record<string, unknown> | undefined
): GroupSchedulerStateData {
  const base = DEFAULT_SCHEDULER_STATE(cleanId);
  if (!raw) return base;
  return {
    groupId: cleanId,
    lastShiftReminderDate: typeof raw.lastShiftReminderDate === 'string' ? raw.lastShiftReminderDate : '',
    lastShiftReminderSentAt: typeof raw.lastShiftReminderSentAt === 'string' ? raw.lastShiftReminderSentAt : '',
    lastShiftReminderStatus:
      raw.lastShiftReminderStatus === 'sent' || raw.lastShiftReminderStatus === 'failed'
        ? raw.lastShiftReminderStatus
        : 'none',
    lastShiftReminderError: typeof raw.lastShiftReminderError === 'string' ? raw.lastShiftReminderError : '',
    lastCutoffNudgeDate: typeof raw.lastCutoffNudgeDate === 'string' ? raw.lastCutoffNudgeDate : '',
    lastCutoffNudgeTargetTime:
      typeof raw.lastCutoffNudgeTargetTime === 'string' ? normalizeTimeHHMM(raw.lastCutoffNudgeTargetTime) : '',
    lastCutoffNudgeSentAt: typeof raw.lastCutoffNudgeSentAt === 'string' ? raw.lastCutoffNudgeSentAt : '',
    lastDailySummaryDate: typeof raw.lastDailySummaryDate === 'string' ? raw.lastDailySummaryDate : '',
    lastDailySummaryTargetTime:
      typeof raw.lastDailySummaryTargetTime === 'string' ? normalizeTimeHHMM(raw.lastDailySummaryTargetTime) : '',
    lastDailySummarySentAt: typeof raw.lastDailySummarySentAt === 'string' ? raw.lastDailySummarySentAt : '',
    lastDistributionSentDate: typeof raw.lastDistributionSentDate === 'string' ? raw.lastDistributionSentDate : '',
    lastDistributionMatrixHash: typeof raw.lastDistributionMatrixHash === 'string' ? raw.lastDistributionMatrixHash : '',
    lastDistributionSentAt: typeof raw.lastDistributionSentAt === 'string' ? raw.lastDistributionSentAt : '',
  };
}

function getEffectiveRecordForDate(group: SharedGroupDoc, savedRecord: Record<string, any> | null) {
  const members: any[] =
    Array.isArray(savedRecord?.members) && savedRecord.members.length > 0
      ? savedRecord.members.map((m: any) => (group.members || []).find((lm) => lm.id === m.id) || m)
      : group.members || [];
  const campaigns: any[] = sortOffersByPointsDesc(
    Array.isArray(savedRecord?.campaigns) && savedRecord.campaigns.length > 0
      ? savedRecord.campaigns
      : group.campaigns || []
  );
  const matrix: Record<string, Record<string, number>> | null = savedRecord?.matrix
    ? (normalizeMatrix(savedRecord.matrix, campaigns, members) as Record<string, Record<string, number>>)
    : null;
  return { members, campaigns, matrix, hasSavedRecord: Boolean(savedRecord && matrix) };
}

const SCHEDULE_CATCHUP_MINUTES = 60;
const TELEGRAM_STATUS_CACHE_TTL_MS = 15_000;

export function createTelegramScheduler({
  db,
  isTest,
  getAppBaseUrl,
  resolveGroupTelegramConfig,
  sendTelegramMessage,
}: {
  db: Firestore;
  isTest: boolean;
  getAppBaseUrl: (req?: Request, groupSettings?: Record<string, unknown>) => string;
  resolveGroupTelegramConfig: (
    groupId: string,
    groupName?: string
  ) => Promise<{
    configured: boolean;
    token: string;
    source: string;
    botUsername?: string;
    tokenMasked: string;
    encryptedAtRest: boolean;
    decryptError: boolean;
  }>;
  sendTelegramMessage: (
    chatId: string,
    text: string,
    botToken?: string,
    replyMarkup?: unknown,
    replyToMessageId?: number
  ) => Promise<{ ok: boolean; configured: boolean; error?: string; messageId?: number }>;
}) {
  const schedulerFailureCooldown = new Map<string, number>();
  const schedulerMemorySentMap = new Map<string, SchedulerMemoryRecord>();
  let schedulerRunInFlight = false;
  let lastThrottledSchedulerTriggerMs = 0;
  let telegramStatusCache: {
    fetchedAtMs: number;
    byGroup: Record<string, GroupTelegramStatusEntry>;
  } | null = null;

  function invalidateTelegramStatusCache(): void {
    telegramStatusCache = null;
  }

  function pruneExpiredSchedulerCooldowns(nowMs = Date.now()): void {
    for (const [k, expiresAt] of schedulerFailureCooldown.entries()) {
      if (nowMs >= expiresAt) {
        schedulerFailureCooldown.delete(k);
      }
    }
  }

  async function fetchSharedGroupDoc(groupId: string): Promise<SharedGroupDoc | null> {
    const cleanId = String(groupId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return null;
    const snap = await getDoc(doc(db, 'groups', cleanId));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<SharedGroupDoc, 'id'> & { id?: string };
    if (data?.visibility !== 'shared') return null;
    return { ...data, id: data.id || snap.id };
  }

  async function fetchGroupSavedDistributionForDate(groupId: string, dateStr: string) {
    const histSnap = await getDocs(
      query(collection(db, 'groups', groupId, 'history'), where('groupId', '==', groupId))
    );
    const records = histSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
    return getSavedDistributionForDate(records, dateStr);
  }

  async function getGroupSchedulerState(groupId: string): Promise<GroupSchedulerStateData> {
    const cleanId = String(groupId || '').trim();
    const base = DEFAULT_SCHEDULER_STATE(cleanId);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return base;
    try {
      const snap = await getDoc(doc(db, 'groupSchedulerState', cleanId));
      if (!snap.exists()) return base;
      return parseSchedulerStateDoc(cleanId, snap.data() as Record<string, unknown>);
    } catch {
      return base;
    }
  }

  async function upsertGroupSchedulerState(
    groupId: string,
    patch: Partial<Omit<GroupSchedulerStateData, 'groupId'>>
  ): Promise<void> {
    const cleanId = String(groupId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
    try {
      const stateRef = doc(db, 'groupSchedulerState', cleanId);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stateRef);
        const current = snap.exists()
          ? parseSchedulerStateDoc(cleanId, snap.data() as Record<string, unknown>)
          : DEFAULT_SCHEDULER_STATE(cleanId);
        const merged: Record<string, unknown> = {
          groupId: cleanId,
          lastShiftReminderDate: (patch.lastShiftReminderDate ?? current.lastShiftReminderDate).slice(0, 10),
          lastShiftReminderSentAt: (patch.lastShiftReminderSentAt ?? current.lastShiftReminderSentAt).slice(0, 40),
          lastShiftReminderStatus: patch.lastShiftReminderStatus ?? current.lastShiftReminderStatus,
          lastShiftReminderError: (patch.lastShiftReminderError ?? current.lastShiftReminderError).slice(0, 300),
          lastCutoffNudgeDate: (patch.lastCutoffNudgeDate ?? current.lastCutoffNudgeDate).slice(0, 10),
          lastCutoffNudgeTargetTime: normalizeTimeHHMM(
            patch.lastCutoffNudgeTargetTime ?? current.lastCutoffNudgeTargetTime
          ),
          lastCutoffNudgeSentAt: (patch.lastCutoffNudgeSentAt ?? current.lastCutoffNudgeSentAt).slice(0, 40),
          lastDailySummaryDate: (patch.lastDailySummaryDate ?? current.lastDailySummaryDate).slice(0, 10),
          lastDailySummaryTargetTime: normalizeTimeHHMM(
            patch.lastDailySummaryTargetTime ?? current.lastDailySummaryTargetTime
          ),
          lastDailySummarySentAt: (patch.lastDailySummarySentAt ?? current.lastDailySummarySentAt).slice(0, 40),
          lastDistributionSentDate: (patch.lastDistributionSentDate ?? current.lastDistributionSentDate).slice(0, 10),
          lastDistributionMatrixHash: (patch.lastDistributionMatrixHash ?? current.lastDistributionMatrixHash).slice(0, 128),
          lastDistributionSentAt: (patch.lastDistributionSentAt ?? current.lastDistributionSentAt).slice(0, 40),
          updatedAt: serverTimestamp(),
        };
        tx.set(stateRef, merged);
      });
      invalidateTelegramStatusCache();
    } catch (err) {
      console.warn(`[Telegram Scheduler] Không lưu được trạng thái scheduler cho ${cleanId}:`, err);
    }
  }

  async function claimScheduledJobInFirestore(
    groupId: string,
    jobType: 'cutoff' | 'summary',
    params: {
      targetHHMM: string;
      curHour: number;
      curMinute: number;
      dateStr: string;
      catchUpMinutes?: number;
      claimedSentAtLabel: string;
    }
  ): Promise<{ claimed: boolean; alreadyClaimed: boolean }> {
    const cleanId = String(groupId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) {
      return { claimed: false, alreadyClaimed: false };
    }
    try {
      const stateRef = doc(db, 'groupSchedulerState', cleanId);
      const claimed = await runTransaction(db, async (tx) => {
        const snap = await tx.get(stateRef);
        const current = (
          snap.exists()
            ? parseSchedulerStateDoc(cleanId, snap.data() as Record<string, unknown>)
            : DEFAULT_SCHEDULER_STATE(cleanId)
        ) as PersistedSchedulerState;

        const plan = evaluateSchedulerClaim({
          currentState: current,
          jobType,
          targetHHMM: params.targetHHMM,
          curHour: params.curHour,
          curMinute: params.curMinute,
          dateStr: params.dateStr,
          catchUpMinutes: params.catchUpMinutes ?? 5,
          claimedSentAtLabel: params.claimedSentAtLabel,
        });

        if (!plan.shouldClaim) {
          return false;
        }

        tx.set(stateRef, {
          ...plan.nextState,
          updatedAt: serverTimestamp(),
        });
        return true;
      });
      if (claimed) {
        invalidateTelegramStatusCache();
      }
      return { claimed, alreadyClaimed: !claimed };
    } catch (err) {
      console.warn(`[Telegram Scheduler] Không giữ được khóa gửi tin cho ${cleanId} (${jobType}):`, err);
      return { claimed: false, alreadyClaimed: false };
    }
  }

  async function releaseScheduledJobClaimInFirestore(
    groupId: string,
    jobType: 'cutoff' | 'summary',
    dateStr: string,
    targetHHMM: string,
    claimedSentAtLabel: string
  ): Promise<void> {
    const cleanId = String(groupId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
    try {
      const stateRef = doc(db, 'groupSchedulerState', cleanId);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(stateRef);
        if (!snap.exists()) return;
        const current = parseSchedulerStateDoc(
          cleanId,
          snap.data() as Record<string, unknown>
        ) as PersistedSchedulerState;
        const plan = buildReleaseSchedulerClaimState(
          current,
          jobType,
          dateStr,
          targetHHMM,
          claimedSentAtLabel
        );
        if (!plan.shouldRelease) return;
        tx.set(stateRef, {
          ...plan.nextState,
          updatedAt: serverTimestamp(),
        });
      });
      invalidateTelegramStatusCache();
    } catch (err) {
      console.warn(`[Telegram Scheduler] Không hoàn trả được khóa gửi tin cho ${cleanId} (${jobType}):`, err);
    }
  }

  async function getCachedGroupStatuses(): Promise<Record<string, GroupTelegramStatusEntry>> {
    const nowMs = Date.now();
    if (telegramStatusCache && nowMs - telegramStatusCache.fetchedAtMs < TELEGRAM_STATUS_CACHE_TTL_MS) {
      return telegramStatusCache.byGroup;
    }
    const byGroup: Record<string, GroupTelegramStatusEntry> = {};
    try {
      const groupsSnap = await getDocs(
        query(collection(db, 'groups'), where('visibility', '==', 'shared'))
      );
      await Promise.all(
        groupsSnap.docs.map(async (gDoc) => {
          const data = gDoc.data();
          const gid = String(data.id || gDoc.id);
          const gName = String(data.name || gid);
          const [resolved, schedState] = await Promise.all([
            resolveGroupTelegramConfig(gid, gName),
            getGroupSchedulerState(gid),
          ]);
          byGroup[gid] = {
            configured: resolved.configured,
            source: String(resolved.source || 'none'),
            botUsername: resolved.botUsername || '',
            tokenMasked: resolved.tokenMasked,
            encryptedAtRest: resolved.encryptedAtRest,
            decryptError: resolved.decryptError,
            schedulerState: schedState,
          };
        })
      );
      telegramStatusCache = { fetchedAtMs: nowMs, byGroup };
    } catch {
      // ignore transient status lookup errors
    }
    return byGroup;
  }

  async function runScheduledTelegramJobs(): Promise<{
    checkedGroups: number;
    triggeredCount: number;
  }> {
    if (isTest || schedulerRunInFlight) {
      return { checkedGroups: 0, triggeredCount: 0 };
    }
    schedulerRunInFlight = true;
    const { dateStr, hour, minute } = getVietnamDateTimeParts(new Date());
    pruneSchedulerMemoryForDate(schedulerMemorySentMap, dateStr);
    let checkedGroups = 0;
    let triggeredCount = 0;

    try {
      const groupsSnap = await getDocs(
        query(collection(db, 'groups'), where('visibility', '==', 'shared'))
      );
      const baseUrl = getAppBaseUrl();

      for (const groupDoc of groupsSnap.docs) {
        const groupData = { ...(groupDoc.data() as Record<string, any>), id: groupDoc.id } as SharedGroupDoc;
        const groupId = groupData.id;
        const groupName = String(groupData.name || groupId);
        const settings = (groupData.settings || {}) as Record<string, any>;
        const groupBaseUrl = getAppBaseUrl(undefined, settings) || baseUrl;
        const telegramEnabled = Boolean(settings.telegramEnabled);
        const chatId = String(settings.telegramChatId || '').trim();

        if (!telegramEnabled || !isValidTelegramChatId(chatId)) {
          continue;
        }

        checkedGroups += 1;

        const due = findDueScheduledJobsForGroup({
          groupId,
          settings,
          curHour: hour,
          curMinute: minute,
          dateStr,
          catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
          memorySentMap: schedulerMemorySentMap,
        });

        if (!due.runCutoffNudge && !due.runDailySummary) {
          continue;
        }

        const [schedState, botCfg] = await Promise.all([
          getGroupSchedulerState(groupId),
          resolveGroupTelegramConfig(groupId, groupName),
        ]);

        if (!botCfg.token) {
          continue;
        }

        const sentTimeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} VN`;
        let cachedSavedRecord: Record<string, any> | null | undefined;
        let cachedDailyCompletions: Record<string, any> | null = null;
        const loadEffectiveRecord = async () => {
          if (cachedSavedRecord === undefined) {
            cachedSavedRecord = await fetchGroupSavedDistributionForDate(groupId, dateStr);
          }
          return getEffectiveRecordForDate(groupData, cachedSavedRecord ?? null);
        };
        const loadCompletionsForDate = async (): Promise<Record<string, any>> => {
          if (cachedDailyCompletions !== null) return cachedDailyCompletions;
          const fallback: Record<string, any> = (groupData.completions || {})[dateStr] || {};
          try {
            const dsSnap = await getDoc(doc(db, 'groups', groupId, 'dailyStates', dateStr));
            if (dsSnap.exists()) {
              const dsData = dsSnap.data() as Record<string, any>;
              const dsCompletions = dsData?.completions;
              if (dsCompletions && typeof dsCompletions === 'object' && !Array.isArray(dsCompletions)) {
                cachedDailyCompletions = dsCompletions as Record<string, any>;
                return cachedDailyCompletions;
              }
            }
          } catch {
            // fallback to parent group completions
          }
          cachedDailyCompletions = fallback;
          return fallback;
        };

        if (due.runCutoffNudge) {
          const shouldSendNudge = shouldRunScheduledJob({
            targetHHMM: due.nudgeTime,
            curHour: hour,
            curMinute: minute,
            dateStr,
            lastSentDate: schedState.lastCutoffNudgeDate,
            lastSentTargetTime: schedState.lastCutoffNudgeTargetTime,
            catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
          });
          if (!shouldSendNudge) {
            markScheduledJobCompletedInMemory(
              schedulerMemorySentMap,
              groupId,
              'cutoff',
              dateStr,
              due.nudgeTime
            );
          } else {
            const cooldownKey = `nudge:${groupId}:${dateStr}:${due.nudgeTime}`;
            if (Date.now() >= (schedulerFailureCooldown.get(cooldownKey) || 0)) {
              const eff = await loadEffectiveRecord();
              if (eff.hasSavedRecord && eff.matrix) {
                const completionsForDate = await loadCompletionsForDate();
                const nudgeText = formatTelegramCutoffNudgeMessage({
                  groupId,
                  groupName,
                  dateStr,
                  members: eff.members,
                  campaigns: eff.campaigns,
                  matrix: eff.matrix,
                  completionsForDate,
                  appLink: buildDashboardShareLink(groupBaseUrl, groupId, dateStr),
                });
                const claimedLabel = nudgeText ? sentTimeLabel : `${sentTimeLabel} (đã xong 100%)`;
                const { claimed, alreadyClaimed } = await claimScheduledJobInFirestore(groupId, 'cutoff', {
                  targetHHMM: due.nudgeTime,
                  curHour: hour,
                  curMinute: minute,
                  dateStr,
                  catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
                  claimedSentAtLabel: claimedLabel,
                });
                if (alreadyClaimed || (claimed && !nudgeText)) {
                  markScheduledJobCompletedInMemory(
                    schedulerMemorySentMap,
                    groupId,
                    'cutoff',
                    dateStr,
                    due.nudgeTime
                  );
                }
                if (claimed && nudgeText) {
                  const sendRes = await sendTelegramMessage(chatId, nudgeText, botCfg.token);
                  if (sendRes.ok) {
                    triggeredCount += 1;
                    markScheduledJobCompletedInMemory(
                      schedulerMemorySentMap,
                      groupId,
                      'cutoff',
                      dateStr,
                      due.nudgeTime
                    );
                    console.info(
                      `[Telegram Scheduler] Đã gửi nhắc cap chưa xong (hẹn ${due.nudgeTime}, gửi lúc ${sentTimeLabel}) cho ${groupId}.`
                    );
                  } else {
                    await releaseScheduledJobClaimInFirestore(
                      groupId,
                      'cutoff',
                      dateStr,
                      due.nudgeTime,
                      claimedLabel
                    );
                    schedulerFailureCooldown.set(cooldownKey, Date.now() + 5 * 60_000);
                  }
                }
              }
            }
          }
        }

        if (due.runDailySummary) {
          const shouldSendSummary = shouldRunScheduledJob({
            targetHHMM: due.summaryTime,
            curHour: hour,
            curMinute: minute,
            dateStr,
            lastSentDate: schedState.lastDailySummaryDate,
            lastSentTargetTime: schedState.lastDailySummaryTargetTime,
            catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
          });
          if (!shouldSendSummary) {
            markScheduledJobCompletedInMemory(
              schedulerMemorySentMap,
              groupId,
              'summary',
              dateStr,
              due.summaryTime
            );
          } else {
            const cooldownKey = `summary:${groupId}:${dateStr}:${due.summaryTime}`;
            if (Date.now() >= (schedulerFailureCooldown.get(cooldownKey) || 0)) {
              const eff = await loadEffectiveRecord();
              if (eff.hasSavedRecord && eff.matrix) {
                const completionsForDate = await loadCompletionsForDate();
                const summaryText = formatTelegramDailySummaryMessage({
                  groupName,
                  dateStr,
                  members: eff.members,
                  campaigns: eff.campaigns,
                  matrix: eff.matrix,
                  completionsForDate,
                });
                if (summaryText) {
                  const { claimed, alreadyClaimed } = await claimScheduledJobInFirestore(
                    groupId,
                    'summary',
                    {
                      targetHHMM: due.summaryTime,
                      curHour: hour,
                      curMinute: minute,
                      dateStr,
                      catchUpMinutes: SCHEDULE_CATCHUP_MINUTES,
                      claimedSentAtLabel: sentTimeLabel,
                    }
                  );
                  if (alreadyClaimed) {
                    markScheduledJobCompletedInMemory(
                      schedulerMemorySentMap,
                      groupId,
                      'summary',
                      dateStr,
                      due.summaryTime
                    );
                  }
                  if (claimed) {
                    const sendRes = await sendTelegramMessage(chatId, summaryText, botCfg.token);
                    if (sendRes.ok) {
                      triggeredCount += 1;
                      markScheduledJobCompletedInMemory(
                        schedulerMemorySentMap,
                        groupId,
                        'summary',
                        dateStr,
                        due.summaryTime
                      );
                      console.info(
                        `[Telegram Scheduler] Đã gửi tổng kết cuối ngày (hẹn ${due.summaryTime}, gửi lúc ${sentTimeLabel}) cho ${groupId}.`
                      );
                    } else {
                      await releaseScheduledJobClaimInFirestore(
                        groupId,
                        'summary',
                        dateStr,
                        due.summaryTime,
                        sentTimeLabel
                      );
                      schedulerFailureCooldown.set(cooldownKey, Date.now() + 5 * 60_000);
                    }
                  }
                }
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn('[Telegram Scheduler] Lỗi khi chạy tác vụ định kỳ:', err);
    } finally {
      schedulerRunInFlight = false;
    }

    return { checkedGroups, triggeredCount };
  }

  function triggerScheduledTelegramJobsThrottled(minIntervalMs = 45_000): void {
    if (isTest) return;
    const now = Date.now();
    if (now - lastThrottledSchedulerTriggerMs < minIntervalMs) return;
    lastThrottledSchedulerTriggerMs = now;
    void runScheduledTelegramJobs();
  }

  return {
    fetchSharedGroupDoc,
    getGroupSchedulerState,
    upsertGroupSchedulerState,
    getCachedGroupStatuses,
    invalidateTelegramStatusCache,
    pruneExpiredSchedulerCooldowns,
    runScheduledTelegramJobs,
    triggerScheduledTelegramJobsThrottled,
  };
}
