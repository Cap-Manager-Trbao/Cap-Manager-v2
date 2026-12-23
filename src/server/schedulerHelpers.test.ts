import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReleaseCustomScheduleClaimState,
  buildReleaseSchedulerClaimState,
  buildScheduledJobKey,
  evaluateCustomScheduleClaim,
  evaluateSchedulerClaim,
  findDueCustomSchedulesForGroup,
  findDueScheduledJobsForGroup,
  markCustomScheduleCompletedInMemory,
  markScheduledJobCompletedInMemory,
  pruneSchedulerMemoryForDate,
  type CustomScheduleItem,
  type PersistedSchedulerState,
  type SchedulerMemoryRecord,
} from './schedulerHelpers.ts';

function createEmptyPersistedState(groupId = 'group-1'): PersistedSchedulerState {
  return {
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
  };
}

test('findDueScheduledJobsForGroup skips groups without configured times or outside window', () => {
  const memory = new Map<string, SchedulerMemoryRecord>();

  const noneConfigured = findDueScheduledJobsForGroup({
    groupId: 'group-1',
    settings: {},
    curHour: 11,
    curMinute: 0,
    dateStr: '2026-12-02',
    memorySentMap: memory,
  });
  assert.equal(noneConfigured.runCutoffNudge, false);
  assert.equal(noneConfigured.runDailySummary, false);

  const outsideWindow = findDueScheduledJobsForGroup({
    groupId: 'group-1',
    settings: {
      telegramDeadlineReminderTime: '17:00',
      telegramDailySummaryTime: '22:30',
    },
    curHour: 11,
    curMinute: 15,
    dateStr: '2026-12-02',
    memorySentMap: memory,
  });
  assert.equal(outsideWindow.runCutoffNudge, false);
  assert.equal(outsideWindow.runDailySummary, false);
});

test('findDueScheduledJobsForGroup triggers in window and deduplicates repeat ticks via memory cache', () => {
  const memory = new Map<string, SchedulerMemoryRecord>();
  const settings = {
    telegramDeadlineReminderTime: '17:00',
    telegramDailySummaryTime: '22:30',
  };

  const firstCheck = findDueScheduledJobsForGroup({
    groupId: 'group-1',
    settings,
    curHour: 17,
    curMinute: 1,
    dateStr: '2026-12-02',
    memorySentMap: memory,
  });
  assert.equal(firstCheck.runCutoffNudge, true);
  assert.equal(firstCheck.runDailySummary, false);
  assert.equal(firstCheck.nudgeKey, buildScheduledJobKey('2026-12-02', '17:00'));

  markScheduledJobCompletedInMemory(memory, 'group-1', 'cutoff', '2026-12-02', '17:00');

  const secondCheckSameWindow = findDueScheduledJobsForGroup({
    groupId: 'group-1',
    settings,
    curHour: 17,
    curMinute: 3,
    dateStr: '2026-12-02',
    memorySentMap: memory,
  });
  assert.equal(secondCheckSameWindow.runCutoffNudge, false);

  // Changing target time on the same day allows re-triggering at the new time
  const updatedTimeCheck = findDueScheduledJobsForGroup({
    groupId: 'group-1',
    settings: {
      ...settings,
      telegramDeadlineReminderTime: '17:04',
    },
    curHour: 17,
    curMinute: 4,
    dateStr: '2026-12-02',
    memorySentMap: memory,
  });
  assert.equal(updatedTimeCheck.runCutoffNudge, true);
});

test('pruneSchedulerMemoryForDate removes stale dates when rolling over to a new day', () => {
  const memory = new Map<string, SchedulerMemoryRecord>();
  markScheduledJobCompletedInMemory(memory, 'group-1', 'cutoff', '2026-12-01', '17:00');
  markScheduledJobCompletedInMemory(memory, 'group-2', 'summary', '2026-12-02', '22:30');

  pruneSchedulerMemoryForDate(memory, '2026-12-02');

  assert.equal(memory.has('group-1'), false);
  assert.equal(memory.get('group-2')?.summaryKey, '2026-12-02@22:30');
});

test('evaluateSchedulerClaim allows only one server instance to claim cutoff or summary slot', () => {
  const initial = createEmptyPersistedState('group-1');

  const serverA = evaluateSchedulerClaim({
    currentState: initial,
    jobType: 'cutoff',
    targetHHMM: '09:45',
    curHour: 9,
    curMinute: 45,
    dateStr: '2026-12-02',
    claimedSentAtLabel: '09:45 VN',
  });
  assert.equal(serverA.shouldClaim, true);
  assert.equal(serverA.nextState.lastCutoffNudgeDate, '2026-12-02');
  assert.equal(serverA.nextState.lastCutoffNudgeTargetTime, '09:45');

  // Second instance seeing committed claim state must NOT claim or send again
  const serverB = evaluateSchedulerClaim({
    currentState: serverA.nextState,
    jobType: 'cutoff',
    targetHHMM: '09:45',
    curHour: 9,
    curMinute: 45,
    dateStr: '2026-12-02',
    claimedSentAtLabel: '09:45 VN',
  });
  assert.equal(serverB.shouldClaim, false);

  // If Telegram delivery fails, claim can only be released if matching the exact label
  const mismatchRelease = buildReleaseSchedulerClaimState(
    serverA.nextState,
    'cutoff',
    '2026-12-02',
    '09:45',
    '09:46 VN'
  );
  assert.equal(mismatchRelease.shouldRelease, false);

  const exactRelease = buildReleaseSchedulerClaimState(
    serverA.nextState,
    'cutoff',
    '2026-12-02',
    '09:45',
    '09:45 VN'
  );
  assert.equal(exactRelease.shouldRelease, true);
  assert.equal(exactRelease.nextState.lastCutoffNudgeDate, '');
  assert.equal(exactRelease.nextState.lastCutoffNudgeTargetTime, '');
});

test('60-minute catch-up triggers missed schedule after server sleep without double-sending', () => {
  const memory = new Map<string, SchedulerMemoryRecord>();
  const settings = { telegramDeadlineReminderTime: '21:45' };

  // Server wakes up 38 mins later at 22:23 -> must catch up when catchUpMinutes = 60
  const lateWake = findDueScheduledJobsForGroup({
    groupId: 'group-1',
    settings,
    curHour: 22,
    curMinute: 23,
    dateStr: '2026-12-04',
    catchUpMinutes: 60,
    memorySentMap: memory,
  });
  assert.equal(lateWake.runCutoffNudge, true);

  // Claim atomically in Firestore
  const claimed = evaluateSchedulerClaim({
    currentState: createEmptyPersistedState('group-1'),
    jobType: 'cutoff',
    targetHHMM: '21:45',
    curHour: 22,
    curMinute: 23,
    dateStr: '2026-12-04',
    catchUpMinutes: 60,
    claimedSentAtLabel: '22:23 VN',
  });
  assert.equal(claimed.shouldClaim, true);

  // Second instance checking 1 minute later must NOT send again
  const duplicateCheck = evaluateSchedulerClaim({
    currentState: claimed.nextState,
    jobType: 'cutoff',
    targetHHMM: '21:45',
    curHour: 22,
    curMinute: 24,
    dateStr: '2026-12-04',
    catchUpMinutes: 60,
    claimedSentAtLabel: '22:24 VN',
  });
  assert.equal(duplicateCheck.shouldClaim, false);

  // Past 60 mins (e.g. 22:46) stays skipped
  const tooLate = findDueScheduledJobsForGroup({
    groupId: 'group-1',
    settings,
    curHour: 22,
    curMinute: 46,
    dateStr: '2026-12-04',
    catchUpMinutes: 60,
    memorySentMap: memory,
  });
  assert.equal(tooLate.runCutoffNudge, false);
});

test('custom schedule helpers dedup per schedule ID, support 10-min catch-up, and prune stale dates', () => {
  const memory = new Map<string, SchedulerMemoryRecord>();
  const s1: CustomScheduleItem = {
    id: 'morning-ping',
    name: 'Nhắc sáng',
    enabled: true,
    frequency: 'daily',
    weekdays: [],
    date: '',
    time: '09:00',
    kind: 'custom',
    message: 'Chào {group}',
  };
  const s2: CustomScheduleItem = {
    id: 'evening-summary',
    name: 'Tổng kết tối',
    enabled: true,
    frequency: 'daily',
    weekdays: [],
    date: '',
    time: '09:05',
    kind: 'daily_summary',
    message: '',
  };

  const due = findDueCustomSchedulesForGroup({
    groupId: 'group-1',
    settings: { notificationSchedules: [s1, s2] },
    curHour: 9,
    curMinute: 6,
    dateStr: '2026-12-22',
    catchUpMinutes: 10,
    memorySentMap: memory,
  });
  assert.deepEqual(due.map((s) => s.id), ['morning-ping', 'evening-summary']);

  markCustomScheduleCompletedInMemory(memory, 'group-1', 'morning-ping', '2026-12-22', '09:00');

  const afterFirstSent = findDueCustomSchedulesForGroup({
    groupId: 'group-1',
    settings: { notificationSchedules: [s1, s2] },
    curHour: 9,
    curMinute: 7,
    dateStr: '2026-12-22',
    catchUpMinutes: 10,
    memorySentMap: memory,
  });
  assert.deepEqual(afterFirstSent.map((s) => s.id), ['evening-summary']);

  const claimed = evaluateCustomScheduleClaim({
    currentState: createEmptyPersistedState('group-1'),
    schedule: s1,
    curHour: 9,
    curMinute: 6,
    dateStr: '2026-12-22',
    catchUpMinutes: 10,
    claimedSentAtLabel: '09:06 VN',
  });
  assert.equal(claimed.shouldClaim, true);

  const dupClaim = evaluateCustomScheduleClaim({
    currentState: claimed.nextState,
    schedule: s1,
    curHour: 9,
    curMinute: 7,
    dateStr: '2026-12-22',
    catchUpMinutes: 10,
    claimedSentAtLabel: '09:07 VN',
  });
  assert.equal(dupClaim.shouldClaim, false);

  const released = buildReleaseCustomScheduleClaimState(
    claimed.nextState,
    'morning-ping',
    '2026-12-22',
    '09:00',
    '09:06 VN'
  );
  assert.equal(released.shouldRelease, true);
  assert.equal(released.nextState.customScheduleStates?.['morning-ping'], undefined);

  pruneSchedulerMemoryForDate(memory, '2026-12-23');
  assert.equal(memory.has('group-1'), false);
});


