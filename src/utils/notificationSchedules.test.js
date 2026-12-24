import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEGACY_CUTOFF_SCHEDULE_ID,
  LEGACY_SUMMARY_SCHEDULE_ID,
  MAX_NOTIFICATION_SCHEDULES,
  buildLegacyMigratedSchedules,
  buildOfferScheduleSelectOptions,
  findMatchingOffersForSchedule,
  formatOfferMembersTagHtml,
  formatScheduleFrequencyLabel,
  getEffectiveNotificationSchedules,
  getPreviousIsoDate,
  getWeekdayForIsoDate,
  isScheduleMatchingDate,
  pickEffectiveOfferDayResult,
  renderCustomNotificationMessage,
  sanitizeNotificationSchedules,
  shouldAllowPreviousDayOfferFallback,
  shouldRunCustomNotificationSchedule,
  summarizeMatrixTotals,
  validateNotificationScheduleDraft,
} from './notificationSchedules.js';

test('getWeekdayForIsoDate returns exact UTC weekday independent of timezone', () => {
  assert.equal(getWeekdayForIsoDate('2026-12-21'), 1); // Monday
  assert.equal(getWeekdayForIsoDate('2026-12-22'), 2); // Tuesday
  assert.equal(getWeekdayForIsoDate('2026-12-27'), 0); // Sunday
  assert.equal(getWeekdayForIsoDate('2026-02-30'), -1); // invalid calendar date
  assert.equal(getWeekdayForIsoDate('bad-date'), -1);
});

test('sanitizeNotificationSchedules enforces limits, dedupes IDs, and cleans fields', () => {
  const raw = Array.from({ length: 20 }, (_, i) => ({
    id: i < 2 ? 'dup-id' : `id-${i}`,
    name: `  Schedule ${i}  `,
    enabled: i % 2 === 0,
    frequency: 'weekdays',
    weekdays: [0, 3, 1, 3, 9, -1],
    date: '2026-12-25',
    time: '9:05',
    kind: 'custom',
    message: 'Hello {group}',
  }));

  const clean = sanitizeNotificationSchedules(raw);
  assert.equal(clean.length, MAX_NOTIFICATION_SCHEDULES);
  assert.equal(clean[0].id, 'dup-id');
  assert.equal(clean[1].id, 'dup-id-2');
  assert.equal(clean[0].name, 'Schedule 0');
  assert.equal(clean[0].time, '09:05');
  assert.deepEqual(clean[0].weekdays, [1, 3, 0]); // Mon, Wed, Sun order
  assert.equal(clean[0].date, ''); // stripped for non-once frequency
});

test('getEffectiveNotificationSchedules migrates legacy fields only when notificationSchedules is absent', () => {
  const legacy = {
    telegramDeadlineReminderTime: '20:30',
    telegramDailySummaryTime: '22:45',
  };
  const migrated = getEffectiveNotificationSchedules(legacy);
  assert.equal(migrated.length, 2);
  assert.equal(migrated[0].id, LEGACY_CUTOFF_SCHEDULE_ID);
  assert.equal(migrated[0].kind, 'cutoff_nudge');
  assert.equal(migrated[0].time, '20:30');
  assert.equal(migrated[1].id, LEGACY_SUMMARY_SCHEDULE_ID);
  assert.equal(migrated[1].kind, 'daily_summary');
  assert.equal(migrated[1].time, '22:45');

  // Explicitly empty array means user deleted all schedules — do NOT resurrect legacy reminders
  const explicitlyCleared = getEffectiveNotificationSchedules({
    ...legacy,
    notificationSchedules: [],
  });
  assert.deepEqual(explicitlyCleared, []);
  assert.equal(buildLegacyMigratedSchedules({}).length, 0);
});

test('isScheduleMatchingDate handles daily, weekdays, and once frequencies', () => {
  assert.equal(isScheduleMatchingDate({ frequency: 'daily' }, '2026-12-22'), true);
  assert.equal(
    isScheduleMatchingDate({ frequency: 'weekdays', weekdays: [1, 3, 5] }, '2026-12-21'),
    true // Monday
  );
  assert.equal(
    isScheduleMatchingDate({ frequency: 'weekdays', weekdays: [1, 3, 5] }, '2026-12-22'),
    false // Tuesday
  );
  assert.equal(
    isScheduleMatchingDate({ frequency: 'once', date: '2026-12-25' }, '2026-12-25'),
    true
  );
  assert.equal(
    isScheduleMatchingDate({ frequency: 'once', date: '2026-12-25' }, '2026-12-26'),
    false
  );
});

test('shouldRunCustomNotificationSchedule checks window, dedup per schedule, and target time change', () => {
  const schedule = {
    id: 's1',
    enabled: true,
    frequency: 'daily',
    time: '09:00',
    kind: 'custom',
    message: 'Chào buổi sáng {group}',
  };

  // Before target time
  assert.equal(
    shouldRunCustomNotificationSchedule(schedule, {
      dateStr: '2026-12-22',
      curHour: 8,
      curMinute: 59,
    }),
    false
  );

  // Within catch-up window (10 minutes)
  assert.equal(
    shouldRunCustomNotificationSchedule(schedule, {
      dateStr: '2026-12-22',
      curHour: 9,
      curMinute: 7,
      catchUpMinutes: 10,
    }),
    true
  );

  // Past catch-up window
  assert.equal(
    shouldRunCustomNotificationSchedule(schedule, {
      dateStr: '2026-12-22',
      curHour: 9,
      curMinute: 11,
      catchUpMinutes: 10,
    }),
    false
  );

  // Already sent today at same target time
  assert.equal(
    shouldRunCustomNotificationSchedule(schedule, {
      dateStr: '2026-12-22',
      curHour: 9,
      curMinute: 2,
      lastSentDate: '2026-12-22',
      lastSentTargetTime: '09:00',
    }),
    false
  );

  // Target time changed on same day -> allowed to run at new time
  assert.equal(
    shouldRunCustomNotificationSchedule(
      { ...schedule, time: '10:30' },
      {
        dateStr: '2026-12-22',
        curHour: 10,
        curMinute: 31,
        lastSentDate: '2026-12-22',
        lastSentTargetTime: '09:00',
      }
    ),
    true
  );

  // Empty custom message never runs
  assert.equal(
    shouldRunCustomNotificationSchedule(
      { ...schedule, message: '   ' },
      {
        dateStr: '2026-12-22',
        curHour: 9,
        curMinute: 0,
      }
    ),
    false
  );
});

test('renderCustomNotificationMessage escapes HTML and substitutes variables safely', () => {
  const html = renderCustomNotificationMessage(
    {
      message: '**Nhắc <{group}>** ngày {date}: {totalCap} cap / {totalPoints} point <script>alert(1)</script>',
    },
    {
      groupName: 'Nhóm <A&B>',
      dateStr: '2026-12-22',
      totalCap: 42,
      totalPoints: 1250,
    }
  );
  assert.equal(
    html,
    '<b>Nhắc &lt;Nhóm &lt;A&amp;B&gt;&gt;</b> ngày 22/12: 42 cap / 1.250 point &lt;script&gt;alert(1)&lt;/script&gt;'
  );
});

test('formatScheduleFrequencyLabel and summarizeMatrixTotals work cleanly', () => {
  assert.equal(formatScheduleFrequencyLabel({ frequency: 'daily' }), 'Hằng ngày');
  assert.equal(
    formatScheduleFrequencyLabel({ frequency: 'weekdays', weekdays: [5, 1] }),
    'T2, T6'
  );
  assert.equal(
    formatScheduleFrequencyLabel({ frequency: 'once', date: '2026-12-25' }),
    'Ngày 25/12/2026'
  );

  const totals = summarizeMatrixTotals(
    [
      { id: 'c1', pointsPerCap: 25, hidden: false },
      { id: 'c2', pointsPerCap: 100, hidden: true },
    ],
    [{ id: 'm1' }, { id: 'm2' }],
    {
      c1: { m1: 3, m2: 2, unknown: 99 },
      c2: { m1: 10 },
    }
  );
  assert.deepEqual(totals, { totalCap: 5, totalPoints: 125 });
});

test('validateNotificationScheduleDraft rejects incomplete drafts and accepts valid ones', () => {
  assert.equal(validateNotificationScheduleDraft({ name: '', time: '09:00', kind: 'custom', message: 'hi' }).ok, false);
  assert.equal(validateNotificationScheduleDraft({ name: 'Test', time: '', kind: 'custom', message: 'hi' }).ok, false);
  assert.equal(validateNotificationScheduleDraft({ name: 'Test', time: '09:00', frequency: 'weekdays', weekdays: [], kind: 'custom', message: 'hi' }).ok, false);
  assert.equal(validateNotificationScheduleDraft({ name: 'Test', time: '09:00', frequency: 'once', date: '', kind: 'custom', message: 'hi' }).ok, false);
  assert.equal(validateNotificationScheduleDraft({ name: 'Test', time: '09:00', frequency: 'daily', kind: 'custom', message: '   ' }).ok, false);
  assert.equal(validateNotificationScheduleDraft({ name: 'Test', time: '09:00', frequency: 'daily', kind: 'cutoff_nudge', message: '' }).ok, true);
  assert.equal(validateNotificationScheduleDraft({ name: 'Test', time: '09:00', frequency: 'once', date: '2026-12-25', kind: 'custom', message: 'Ping!' }).ok, true);
});

test('sanitizeNotificationSchedules preserves non-empty offerMatch and strips blank offerMatch', () => {
  const cleaned = sanitizeNotificationSchedules([
    { id: 'a', name: 'A', enabled: true, frequency: 'daily', time: '09:00', kind: 'custom', message: 'Hi', offerMatch: '  1481  ' },
    { id: 'b', name: 'B', enabled: true, frequency: 'daily', time: '10:00', kind: 'custom', message: 'Hi', offerMatch: '   ' },
  ]);
  assert.equal(cleaned[0].offerMatch, '1481');
  assert.equal('offerMatch' in cleaned[1], false);
});

test('findMatchingOffersForSchedule matches active offers with cap > 0 and tracks unfinished members', () => {
  const campaigns = [
    { id: 'c1', code: '1481', name: '21979356 - Everyday Health', hidden: false },
    { id: 'c2', code: '1704', name: 'Red Arrow', hidden: false },
    { id: 'c3', code: '9999', name: 'Hidden Offer', hidden: true },
  ];
  const members = [
    { id: 'm1', name: 'Hiếu', telegramUsername: 'hieu_dev' },
    { id: 'm2', name: 'Hoài<A>', telegramUsername: '' },
    { id: 'm3', name: 'Long', telegramUsername: 'long123' },
  ];
  const matrix = {
    c1: { m1: 2, m2: 1, m3: 0 },
    c2: { m1: 0, m2: 0, m3: 0 },
    c3: { m1: 5 },
  };
  const completions = {
    c1: { m1: true },
  };

  // No filter -> always matches
  const noFilter = findMatchingOffersForSchedule(campaigns, members, matrix, completions, '');
  assert.equal(noFilter.hasFilter, false);
  assert.equal(noFilter.hasMatch, true);

  // Matches by code
  const matchCode = findMatchingOffersForSchedule(campaigns, members, matrix, completions, '1481');
  assert.equal(matchCode.hasFilter, true);
  assert.equal(matchCode.hasMatch, true);
  assert.equal(matchCode.totalCap, 3);
  assert.equal(matchCode.assignedMembers.length, 2);
  assert.deepEqual(
    matchCode.unfinishedMembers.map((e) => e.member.id),
    ['m2']
  );

  // Matches by name keyword (accent-insensitive)
  const matchName = findMatchingOffersForSchedule(campaigns, members, matrix, completions, 'everyday health');
  assert.equal(matchName.hasMatch, true);
  assert.equal(matchName.totalCap, 3);

  // Zero-cap offer does NOT trigger
  const zeroCap = findMatchingOffersForSchedule(campaigns, members, matrix, completions, '1704');
  assert.equal(zeroCap.hasMatch, false);

  // Hidden offer does NOT trigger
  const hiddenMatch = findMatchingOffersForSchedule(campaigns, members, matrix, completions, '9999');
  assert.equal(hiddenMatch.hasMatch, false);

  // Missing matrix (no saved distribution today) does NOT trigger
  const noMatrix = findMatchingOffersForSchedule(campaigns, members, null, null, '1481');
  assert.equal(noMatrix.hasMatch, false);

  // Member tag HTML safely escapes names without Telegram username
  const tagsHtml = formatOfferMembersTagHtml(matchCode.assignedMembers);
  assert.equal(tagsHtml, '@hieu_dev (2), <b>Hoài&lt;A&gt;</b> (1)');

  const msg = renderCustomNotificationMessage(
    { message: 'Nhắc **{offer}** ({offerCap} cap): {members} vào làm nhé!', offerMatch: '1481' },
    {
      groupName: 'Nhóm 1',
      dateStr: '2026-12-22',
      offerLabel: matchCode.offerLabel,
      offerCap: matchCode.totalCap,
      membersHtml: formatOfferMembersTagHtml(matchCode.unfinishedMembers),
    }
  );
  assert.equal(
    msg,
    'Nhắc <b>1481 · 21979356 - Everyday Health</b> (3 cap): <b>Hoài&lt;A&gt;</b> (1) vào làm nhé!'
  );
});

test('findMatchingOffersForSchedule matches short numeric tokens strictly on boundaries', () => {
  const campaigns = [
    { id: 'c1', code: '1470', name: '2010 - Offer A', hidden: false },
    { id: 'c2', code: '1481', name: '21979356 - (47) Everyday Health', hidden: false },
  ];
  const members = [{ id: 'm1', name: 'Hiếu' }];
  const matrix = { c1: { m1: 2 }, c2: { m1: 3 } };

  // "10" must NOT match "2010"
  const ten = findMatchingOffersForSchedule(campaigns, members, matrix, null, '10');
  assert.equal(ten.hasMatch, false);

  // "47" must match "(47)" in c2, NOT "1470" in c1
  const fortySeven = findMatchingOffersForSchedule(campaigns, members, matrix, null, '47');
  assert.equal(fortySeven.hasMatch, true);
  assert.deepEqual(
    fortySeven.matchedOffers.map((c) => c.id),
    ['c2']
  );

  // Exact code "1470" matches c1 cleanly
  const exact = findMatchingOffersForSchedule(campaigns, members, matrix, null, '1470');
  assert.equal(exact.hasMatch, true);
  assert.deepEqual(
    exact.matchedOffers.map((c) => c.id),
    ['c1']
  );
});

test('buildOfferScheduleSelectOptions includes visible, hidden, dailyDrafts, and history offers deduplicated', () => {
  const options = buildOfferScheduleSelectOptions({
    campaigns: [
      { id: 'c1', code: '1481', name: 'Offer Visible', hidden: false },
      { id: 'c2', code: '1781', name: 'Found Money Guide', hidden: true },
    ],
    dailyDrafts: {
      '2026-12-20': {
        campaigns: [
          { id: 'c1', code: '1481', name: 'Offer Visible Duplicate', hidden: false },
          { id: 'c3', code: '1999', name: 'Draft Only Offer', hidden: true },
        ],
      },
    },
    history: [
      {
        date: '2026-12-10',
        campaigns: [
          { id: 'c4', code: '2001', name: 'History Only Offer', hidden: false },
          { id: 'c2', code: '1781', name: 'Found Money Guide Old', hidden: false },
        ],
      },
    ],
    currentValue: 'CUSTOM99',
    searchText: 'newcode',
  });

  assert.deepEqual(
    options.map((o) => o.value),
    ['newcode', 'CUSTOM99', '1481', '1781', '1999', '2001']
  );
  assert.equal(options[0].label, 'Dùng từ khóa: "newcode"');
  assert.equal(options[1].label, 'Từ khóa offer: "CUSTOM99"');
  assert.equal(options[2].label, '1481 · Offer Visible');
  assert.equal(options[3].label, '1781 · Found Money Guide (đang ẩn)');
  assert.equal(options[4].label, '1999 · Draft Only Offer (cũ)');
  assert.equal(options[5].label, '2001 · History Only Offer (lịch sử)');
});

test('getPreviousIsoDate handles month, year, and invalid date boundaries in UTC', () => {
  assert.equal(getPreviousIsoDate('2026-12-25'), '2026-12-24');
  assert.equal(getPreviousIsoDate('2026-01-01'), '2025-12-31');
  assert.equal(getPreviousIsoDate('2024-03-01'), '2024-02-29'); // leap year
  assert.equal(getPreviousIsoDate('2026-02-30'), '');
  assert.equal(getPreviousIsoDate('bad-date'), '');
});

test('shouldAllowPreviousDayOfferFallback enables yesterday lookup only for morning offer schedules', () => {
  assert.equal(shouldAllowPreviousDayOfferFallback({ offerMatch: '1781', time: '10:00' }), true);
  assert.equal(shouldAllowPreviousDayOfferFallback({ offerMatch: '1781', time: '00:30' }), true);
  assert.equal(shouldAllowPreviousDayOfferFallback({ offerMatch: '1781', time: '14:59' }), true);
  assert.equal(shouldAllowPreviousDayOfferFallback({ offerMatch: '1781', time: '15:00' }), false);
  assert.equal(shouldAllowPreviousDayOfferFallback({ offerMatch: '1781', time: '22:00' }), false);
  assert.equal(shouldAllowPreviousDayOfferFallback({ offerMatch: '', time: '10:00' }), false);
});

test('pickEffectiveOfferDayResult prefers today, falls back to yesterday at 10:00, and skips expired offer at 22:00', () => {
  const todayEmpty = { hasSavedRecord: false, matrix: null };
  const todayNoMatch = { hasFilter: true, hasMatch: false };
  const todayMatchedCtx = { hasSavedRecord: true, matrix: { c1: { m1: 1 } } };
  const todayMatched = { hasFilter: true, hasMatch: true, totalCap: 1 };
  const prevCtx = { hasSavedRecord: true, matrix: { c1: { m1: 3 } } };
  const prevMatched = { hasFilter: true, hasMatch: true, totalCap: 3 };

  // 10:00 next morning: today has no match -> uses yesterday's table and date
  const morningFallback = pickEffectiveOfferDayResult({
    schedule: { offerMatch: '1781', time: '10:00' },
    dateStr: '2026-12-25',
    todayCtx: todayEmpty,
    todayMatch: todayNoMatch,
    prevDateStr: '2026-12-24',
    prevCtx,
    prevMatch: prevMatched,
  });
  assert.equal(morningFallback.usedPreviousDay, true);
  assert.equal(morningFallback.effectiveDateStr, '2026-12-24');
  assert.equal(morningFallback.offerMatchResult.totalCap, 3);

  // 10:00 next morning when today ALSO has the offer -> prefers today
  const morningTodayWins = pickEffectiveOfferDayResult({
    schedule: { offerMatch: '1781', time: '10:00' },
    dateStr: '2026-12-25',
    todayCtx: todayMatchedCtx,
    todayMatch: todayMatched,
    prevDateStr: '2026-12-24',
    prevCtx,
    prevMatch: prevMatched,
  });
  assert.equal(morningTodayWins.usedPreviousDay, false);
  assert.equal(morningTodayWins.effectiveDateStr, '2026-12-25');
  assert.equal(morningTodayWins.offerMatchResult.totalCap, 1);

  // 22:00 next night when today does NOT have the offer -> must NOT re-send yesterday's expired offer
  const eveningNoFallback = pickEffectiveOfferDayResult({
    schedule: { offerMatch: '1781', time: '22:00' },
    dateStr: '2026-12-25',
    todayCtx: todayEmpty,
    todayMatch: todayNoMatch,
    prevDateStr: '2026-12-24',
    prevCtx,
    prevMatch: prevMatched,
  });
  assert.equal(eveningNoFallback.usedPreviousDay, false);
  assert.equal(eveningNoFallback.effectiveDateStr, '2026-12-25');
  assert.equal(eveningNoFallback.offerMatchResult.hasMatch, false);
});
