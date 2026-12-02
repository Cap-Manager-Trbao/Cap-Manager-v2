import { normalizeTimeHHMM, shouldRunScheduledJob } from '../utils/telegramMessages.js';

export interface SchedulerMemoryRecord {
  cutoffKey?: string;
  summaryKey?: string;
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
    if (!nextCutoff && !nextSummary) {
      memorySentMap.delete(gid);
    } else if (nextCutoff !== entry.cutoffKey || nextSummary !== entry.summaryKey) {
      memorySentMap.set(gid, {
        ...(nextCutoff ? { cutoffKey: nextCutoff } : {}),
        ...(nextSummary ? { summaryKey: nextSummary } : {}),
      });
    }
  }
}
