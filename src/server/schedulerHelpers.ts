import {
  SCHEDULE_CATCHUP_WINDOW_MINUTES,
  sanitizeNotificationSchedules,
  shouldRunCustomNotificationSchedule,
} from '../utils/notificationSchedules.js';
import { normalizeTimeHHMM, shouldRunScheduledJob } from '../utils/telegramMessages.js';

export interface CustomScheduleRunState {
  lastSentDate: string;
  lastSentTargetTime: string;
  lastSentAt: string;
}

export interface CustomScheduleItem {
  id: string;
  name: string;
  enabled: boolean;
  frequency: 'daily' | 'weekdays' | 'once';
  weekdays: number[];
  date: string;
  time: string;
  kind: 'custom' | 'cutoff_nudge' | 'daily_summary';
  message: string;
  offerMatch?: string;
}

export interface SchedulerMemoryRecord {
  cutoffKey?: string;
  summaryKey?: string;
  customKeys?: Record<string, string>;
}

export interface DueScheduledJobs {
  nudgeTime: string;
  nudgeKey: string;
  runCutoffNudge: boolean;
  summaryTime: string;
  summaryKey: string;
  runDailySummary: boolean;
}

export function buildScheduledJobKey(dateStr: string, targetHHMM: string): string {
  const cleanDate = String(dateStr || '').trim();
  const cleanTime = normalizeTimeHHMM(targetHHMM);
  if (!cleanDate || !cleanTime) return '';
  return `${cleanDate}@${cleanTime}`;
}

/**
 * Pure pre-filter run on every scheduler tick using in-memory group settings + sent cache
 * BEFORE hitting Firestore `groupSchedulerState`, `groupTelegramBots`, or `history`.
 */
export function findDueScheduledJobsForGroup({
  groupId,
  settings = {},
  curHour,
  curMinute,
  dateStr,
  catchUpMinutes = 5,
  memorySentMap,
}: {
  groupId: string;
  settings?: Record<string, unknown>;
  curHour: number;
  curMinute: number;
  dateStr: string;
  catchUpMinutes?: number;
  memorySentMap?: Map<string, SchedulerMemoryRecord>;
}): DueScheduledJobs {
  const memEntry = memorySentMap?.get(groupId);

  const nudgeTime = normalizeTimeHHMM(settings?.telegramDeadlineReminderTime);
  const nudgeKey = buildScheduledJobKey(dateStr, nudgeTime);
  const nudgeAlreadyDoneInMemory = Boolean(nudgeKey && memEntry?.cutoffKey === nudgeKey);
  const runCutoffNudge =
    Boolean(nudgeTime) &&
    !nudgeAlreadyDoneInMemory &&
    shouldRunScheduledJob({
      targetHHMM: nudgeTime,
      curHour,
      curMinute,
      dateStr,
      catchUpMinutes,
    });

  const summaryTime = normalizeTimeHHMM(settings?.telegramDailySummaryTime);
  const summaryKey = buildScheduledJobKey(dateStr, summaryTime);
  const summaryAlreadyDoneInMemory = Boolean(summaryKey && memEntry?.summaryKey === summaryKey);
  const runDailySummary =
    Boolean(summaryTime) &&
    !summaryAlreadyDoneInMemory &&
    shouldRunScheduledJob({
      targetHHMM: summaryTime,
      curHour,
      curMinute,
      dateStr,
      catchUpMinutes,
    });

  return {
    nudgeTime,
    nudgeKey,
    runCutoffNudge,
    summaryTime,
    summaryKey,
    runDailySummary,
  };
}

export function markScheduledJobCompletedInMemory(
  memorySentMap: Map<string, SchedulerMemoryRecord>,
  groupId: string,
  jobType: 'cutoff' | 'summary',
  dateStr: string,
  targetHHMM: string
): void {
  const key = buildScheduledJobKey(dateStr, targetHHMM);
  if (!groupId || !key) return;
  const current = memorySentMap.get(groupId) || {};
  const next: SchedulerMemoryRecord = { ...current };
  if (jobType === 'cutoff') {
    next.cutoffKey = key;
  } else {
    next.summaryKey = key;
  }
  memorySentMap.set(groupId, next);
}

export interface PersistedSchedulerState {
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
  customScheduleStates?: Record<string, CustomScheduleRunState>;
}

export function parseCustomScheduleStates(raw: unknown): Record<string, CustomScheduleRunState> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, CustomScheduleRunState> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 30);
  for (const [id, val] of entries) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) continue;
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const lastSentDate =
      typeof obj.lastSentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.lastSentDate)
        ? obj.lastSentDate
        : '';
    const lastSentTargetTime =
      typeof obj.lastSentTargetTime === 'string' ? normalizeTimeHHMM(obj.lastSentTargetTime) : '';
    const lastSentAt = typeof obj.lastSentAt === 'string' ? obj.lastSentAt.slice(0, 40) : '';
    out[id] = { lastSentDate, lastSentTargetTime, lastSentAt };
  }
  return out;
}

export function findDueCustomSchedulesForGroup({
  groupId,
  settings = {},
  curHour,
  curMinute,
  dateStr,
  catchUpMinutes = SCHEDULE_CATCHUP_WINDOW_MINUTES,
  memorySentMap,
}: {
  groupId: string;
  settings?: Record<string, unknown>;
  curHour: number;
  curMinute: number;
  dateStr: string;
  catchUpMinutes?: number;
  memorySentMap?: Map<string, SchedulerMemoryRecord>;
}): CustomScheduleItem[] {
  if (!Array.isArray(settings?.notificationSchedules)) return [];
  const schedules = sanitizeNotificationSchedules(settings.notificationSchedules) as CustomScheduleItem[];
  const customKeys = memorySentMap?.get(groupId)?.customKeys || {};
  return schedules.filter((schedule) => {
    const key = buildScheduledJobKey(dateStr, schedule.time);
    if (key && customKeys[schedule.id] === key) {
      return false;
    }
    return shouldRunCustomNotificationSchedule(schedule, {
      dateStr,
      curHour,
      curMinute,
      catchUpMinutes,
    });
  });
}

export function markCustomScheduleCompletedInMemory(
  memorySentMap: Map<string, SchedulerMemoryRecord>,
  groupId: string,
  scheduleId: string,
  dateStr: string,
  targetHHMM: string
): void {
  const key = buildScheduledJobKey(dateStr, targetHHMM);
  if (!groupId || !scheduleId || !key) return;
  const current = memorySentMap.get(groupId) || {};
  memorySentMap.set(groupId, {
    ...current,
    customKeys: {
      ...(current.customKeys || {}),
      [scheduleId]: key,
    },
  });
}

export function evaluateCustomScheduleClaim<T extends PersistedSchedulerState>({
  currentState,
  schedule,
  curHour,
  curMinute,
  dateStr,
  catchUpMinutes = SCHEDULE_CATCHUP_WINDOW_MINUTES,
  claimedSentAtLabel,
}: {
  currentState: T;
  schedule: CustomScheduleItem;
  curHour: number;
  curMinute: number;
  dateStr: string;
  catchUpMinutes?: number;
  claimedSentAtLabel: string;
}): { shouldClaim: boolean; nextState: T } {
  const states = { ...(currentState.customScheduleStates || {}) };
  const prev = states[schedule.id];
  const canRun = shouldRunCustomNotificationSchedule(schedule, {
    dateStr,
    curHour,
    curMinute,
    lastSentDate: prev?.lastSentDate || '',
    lastSentTargetTime: prev?.lastSentTargetTime || '',
    catchUpMinutes,
  });
  if (!canRun) {
    return { shouldClaim: false, nextState: currentState };
  }
  const cleanDate = String(dateStr || '').slice(0, 10);
  states[schedule.id] = {
    lastSentDate: cleanDate,
    lastSentTargetTime: normalizeTimeHHMM(schedule.time),
    lastSentAt: String(claimedSentAtLabel || '').slice(0, 40),
  };
  // Bound map size to <= 30 entries by dropping oldest dates first
  const keys = Object.keys(states);
  if (keys.length > 30) {
    keys
      .sort((a, b) => (states[a]?.lastSentDate || '').localeCompare(states[b]?.lastSentDate || ''))
      .slice(0, keys.length - 30)
      .forEach((k) => {
        delete states[k];
      });
  }
  return {
    shouldClaim: true,
    nextState: {
      ...currentState,
      customScheduleStates: states,
    },
  };
}

export function buildReleaseCustomScheduleClaimState<T extends PersistedSchedulerState>(
  currentState: T,
  scheduleId: string,
  dateStr: string,
  targetHHMM: string,
  claimedSentAtLabel: string
): { shouldRelease: boolean; nextState: T } {
  const states = { ...(currentState.customScheduleStates || {}) };
  const entry = states[scheduleId];
  if (
    !entry ||
    entry.lastSentDate !== String(dateStr || '').slice(0, 10) ||
    entry.lastSentTargetTime !== normalizeTimeHHMM(targetHHMM) ||
    entry.lastSentAt !== String(claimedSentAtLabel || '').slice(0, 40)
  ) {
    return { shouldRelease: false, nextState: currentState };
  }
  delete states[scheduleId];
  return {
    shouldRelease: true,
    nextState: {
      ...currentState,
      customScheduleStates: states,
    },
  };
}

export function evaluateSchedulerClaim<T extends PersistedSchedulerState>({
  currentState,
  jobType,
  targetHHMM,
  curHour,
  curMinute,
  dateStr,
  catchUpMinutes = 5,
  claimedSentAtLabel,
}: {
  currentState: T;
  jobType: 'cutoff' | 'summary';
  targetHHMM: string;
  curHour: number;
  curMinute: number;
  dateStr: string;
  catchUpMinutes?: number;
  claimedSentAtLabel: string;
}): { shouldClaim: boolean; nextState: T } {
  const cleanTarget = normalizeTimeHHMM(targetHHMM);
  const lastSentDate =
    jobType === 'cutoff'
      ? currentState.lastCutoffNudgeDate
      : currentState.lastDailySummaryDate;
  const lastSentTargetTime =
    jobType === 'cutoff'
      ? currentState.lastCutoffNudgeTargetTime
      : currentState.lastDailySummaryTargetTime;

  const canRun = shouldRunScheduledJob({
    targetHHMM: cleanTarget,
    curHour,
    curMinute,
    dateStr,
    lastSentDate,
    lastSentTargetTime,
    catchUpMinutes,
  });

  if (!canRun) {
    return { shouldClaim: false, nextState: currentState };
  }

  const nextSentAt = String(claimedSentAtLabel || '').slice(0, 40);
  if (jobType === 'cutoff') {
    return {
      shouldClaim: true,
      nextState: {
        ...currentState,
        lastCutoffNudgeDate: dateStr.slice(0, 10),
        lastCutoffNudgeTargetTime: cleanTarget,
        lastCutoffNudgeSentAt: nextSentAt,
      },
    };
  }

  return {
    shouldClaim: true,
    nextState: {
      ...currentState,
      lastDailySummaryDate: dateStr.slice(0, 10),
      lastDailySummaryTargetTime: cleanTarget,
      lastDailySummarySentAt: nextSentAt,
    },
  };
}

export function buildReleaseSchedulerClaimState<T extends PersistedSchedulerState>(
  currentState: T,
  jobType: 'cutoff' | 'summary',
  dateStr: string,
  targetHHMM: string,
  claimedSentAtLabel: string
): { shouldRelease: boolean; nextState: T } {
  const cleanDate = String(dateStr || '').slice(0, 10);
  const cleanTarget = normalizeTimeHHMM(targetHHMM);
  const cleanLabel = String(claimedSentAtLabel || '').slice(0, 40);

  if (jobType === 'cutoff') {
    if (
      currentState.lastCutoffNudgeDate !== cleanDate ||
      currentState.lastCutoffNudgeTargetTime !== cleanTarget ||
      currentState.lastCutoffNudgeSentAt !== cleanLabel
    ) {
      return { shouldRelease: false, nextState: currentState };
    }
    return {
      shouldRelease: true,
      nextState: {
        ...currentState,
        lastCutoffNudgeDate: '',
        lastCutoffNudgeTargetTime: '',
        lastCutoffNudgeSentAt: '',
      },
    };
  }

  if (
    currentState.lastDailySummaryDate !== cleanDate ||
    currentState.lastDailySummaryTargetTime !== cleanTarget ||
    currentState.lastDailySummarySentAt !== cleanLabel
  ) {
    return { shouldRelease: false, nextState: currentState };
  }
  return {
    shouldRelease: true,
    nextState: {
      ...currentState,
      lastDailySummaryDate: '',
      lastDailySummaryTargetTime: '',
      lastDailySummarySentAt: '',
    },
  };
}

export function pruneSchedulerMemoryForDate(
  memorySentMap: Map<string, SchedulerMemoryRecord>,
  dateStr: string
): void {
  const prefix = `${String(dateStr || '').trim()}@`;
  for (const [gid, entry] of memorySentMap.entries()) {
    const nextCutoff = entry.cutoffKey?.startsWith(prefix) ? entry.cutoffKey : undefined;
    const nextSummary = entry.summaryKey?.startsWith(prefix) ? entry.summaryKey : undefined;
    let nextCustomKeys: Record<string, string> | undefined;
    let customChanged = false;
    if (entry.customKeys) {
      const kept: Record<string, string> = {};
      for (const [sid, val] of Object.entries(entry.customKeys)) {
        if (val.startsWith(prefix)) {
          kept[sid] = val;
        } else {
          customChanged = true;
        }
      }
      if (Object.keys(kept).length > 0) {
        nextCustomKeys = kept;
      }
    }
    if (!nextCutoff && !nextSummary && !nextCustomKeys) {
      memorySentMap.delete(gid);
    } else if (nextCutoff !== entry.cutoffKey || nextSummary !== entry.summaryKey || customChanged) {
      memorySentMap.set(gid, {
        ...(nextCutoff ? { cutoffKey: nextCutoff } : {}),
        ...(nextSummary ? { summaryKey: nextSummary } : {}),
        ...(nextCustomKeys ? { customKeys: nextCustomKeys } : {}),
      });
    }
  }
}
