import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScheduledJobKey,
  findDueScheduledJobsForGroup,
  markScheduledJobCompletedInMemory,
  pruneSchedulerMemoryForDate,
  type SchedulerMemoryRecord,
} from './schedulerHelpers.ts';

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
