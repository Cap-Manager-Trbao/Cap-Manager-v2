import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDashboardShareLink,
  computeDistributionDiff,
  computeDistributionMatrixHash,
  computeDistributionVisualHash,
  DEFAULT_PUBLIC_APP_URL,
  extractOfferNameCode,
  formatTelegramDiffMessage,
  formatTelegramDistributionMessage,
  formatTelegramPhotoCaption,
  formatTelegramShiftReminderMessage,
  formatTelegramTestMessage,
  getDefaultBotIcon,
  getDefaultBotLabel,
  getDefaultTelegramTemplates,
  getVietnamDateTimeParts,
  hasDistributionVisualChanges,
  isPrivateAiStudioUrl,
  isValidTelegramChatId,
  normalizeTimeHHMM,
  renderCustomTelegramTemplate,
  resolveAppBaseUrl,
  safeSliceUtf16,
  safeTruncateTelegramCaption,
  sanitizePublicAppUrl,
  sanitizeTelegramTemplates,
  shouldRunScheduledJob,
  splitTimeHHMM,
  stripLoneSurrogates,
  stripTelegramHtml,
} from './telegramMessages.js';

test('extractOfferNameCode parses numeric code from offer.name and falls back to offer.code', () => {
  assert.equal(
    extractOfferNameCode({
      code: '1551',
      name: '21997905 - EverydayHealth - Diabetes Snacks',
    }),
    '21997905'
  );
  assert.equal(
    extractOfferNameCode({
      code: '1134',
      name: "999 - Everyday Health - Men's Treatments Path",
    }),
    '999'
  );
  assert.equal(
    extractOfferNameCode({
      code: '1769',
      name: 'Everyday Health Campaign Without Digits',
    }),
    '1769'
  );
});

test('isValidTelegramChatId validates group numeric IDs and channel usernames', () => {
  assert.equal(isValidTelegramChatId('-1001234567890'), true);
  assert.equal(isValidTelegramChatId('-451234567'), true);
  assert.equal(isValidTelegramChatId('@cap_team_group'), true);
  assert.equal(isValidTelegramChatId(''), false);
  assert.equal(isValidTelegramChatId('', { allowEmpty: true }), true);
  assert.equal(isValidTelegramChatId('http://evil.com'), false);
  assert.equal(isValidTelegramChatId('abc'), false);
});

test('computeDistributionDiff detects exact per-member CAP changes using offer name codes', () => {
  const members = [
    { id: 'm1', name: 'Trung Bảo' },
    { id: 'm2', name: 'Uyên' },
    { id: 'm3', name: 'Hiếu' },
  ];
  const campaigns = [
    {
      id: 'offer-1551',
      code: '1551',
      name: '21997905 - EverydayHealth - Diabetes Snacks',
      capHour: '10h',
      pointsPerCap: 25,
    },
    {
      id: 'offer-1769',
      code: '1769',
      name: '22038737 - Everydayhealth - Diabetes Cocktail Guide',
      capHour: '10h',
      pointsPerCap: 35,
    },
  ];

  const prevRecord = {
    members,
    campaigns,
    matrix: {
      'offer-1551': { m1: 2, m2: 2, m3: 1 },
      'offer-1769': { m1: 1, m2: 0, m3: 1 },
    },
  };

  const nextSnapshot = {
    members,
    campaigns,
    matrix: {
      'offer-1551': { m1: 3, m2: 1, m3: 1 },
      'offer-1769': { m1: 1, m2: 0, m3: 1 },
    },
  };

  const diffs = computeDistributionDiff(prevRecord, nextSnapshot);
  assert.equal(diffs.length, 2);
  assert.deepEqual(
    diffs.map((d) => ({ member: d.memberName, delta: d.delta, code: d.offerCode })),
    [
      { member: 'Trung Bảo', delta: 1, code: '21997905' },
      { member: 'Uyên', delta: -1, code: '21997905' },
    ]
  );

  const msg = formatTelegramDiffMessage({
    groupId: 'group-1',
    groupName: 'Nhóm 1',
    dateStr: '2026-11-22',
    diffs,
    stats: { assignedTotalCap: 7, assignedTotalPoints: 195 },
    appLink: buildDashboardShareLink('https://app.example.com', 'group-1', '2026-11-22'),
  });

  assert.match(msg, /Quản gia xin cập nhật – Điều chỉnh CAP Ngày 22\/11 \(Nhóm 1\)/);
  assert.match(msg, /Trung Bảo<\/b> \+1 CAP \(<code>21997905<\/code>\)/);
  assert.match(msg, /Uyên<\/b> -1 CAP \(<code>21997905<\/code>\)/);
  assert.match(msg, /Tổng hiện tại: <b>7 CAP<\/b>/);
  assert.doesNotMatch(msg, /point/);
  assert.match(msg, /groupId=group-1&amp;date=2026-11-22/);
});

test('formatTelegramPhotoCaption stays concise for initial publish, small diffs, and bulk re-distributions', () => {
  const appLink = 'https://cap.example.com/?groupId=group-1&date=2026-11-23';

  const initialCap = formatTelegramPhotoCaption({
    groupId: 'group-1',
    groupName: 'Nhóm 1',
    dateStr: '2026-11-23',
    stats: { assignedTotalCap: 49 },
    isUpdate: false,
    appLink,
  });
  assert.match(initialCap, /Quản gia xin thông báo – Bảng chia CAP Ngày 23\/11 \(Nhóm 1\)/);
  assert.match(initialCap, /49 CAP/);
  assert.ok(initialCap.length <= 1020);

  const smallDiffCap = formatTelegramPhotoCaption({
    groupName: 'Nhóm 1',
    dateStr: '2026-11-23',
    stats: { assignedTotalCap: 49 },
    diffs: [{ memberName: 'Trung Bảo', delta: 1, offerCode: '21997905' }],
    isUpdate: true,
    appLink,
  });
  assert.match(smallDiffCap, /Điều chỉnh: <b>Trung Bảo<\/b> \+1 CAP/);

  const bulkDiffs = Array.from({ length: 12 }, (_, idx) => ({
    memberName: `TV ${idx}`,
    delta: 1,
    offerCode: '21997905',
  }));
  const bulkCap = formatTelegramPhotoCaption({
    groupName: 'Nhóm 1',
    dateStr: '2026-11-23',
    stats: { assignedTotalCap: 49 },
    diffs: bulkDiffs,
    isUpdate: true,
    appLink,
  });
  assert.match(bulkCap, /vừa cập nhật lại bảng chia mới/);
  assert.doesNotMatch(bulkCap, /TV 0/);
});

test('formatTelegramDistributionMessage outputs Butler style grouped cleanly by offer without points/hour clutter', () => {
  const members = [
    { id: 'm1', name: 'Trung Bảo', active: true },
    { id: 'm2', name: 'Hiếu', active: true },
    { id: 'm3', name: 'Huy Bảo', active: true },
    { id: 'm4', name: 'Uyên', active: true },
    { id: 'm5', name: 'Chi Hon', active: true },
    { id: 'm6', name: 'Long', active: true },
  ];
  const campaigns = [
    {
      id: 'offer-1551',
      code: '1551',
      name: '21997905 - EverydayHealth - Diabetes Snacks',
      capHour: '10h',
      pointsPerCap: 25,
    },
    {
      id: 'offer-1769',
      code: '1769',
      name: '22038737 - Everydayhealth - Diabetes Cocktail Guide',
      capHour: '10h',
      pointsPerCap: 35,
    },
    {
      id: 'offer-1257',
      code: '1257',
      name: '21927987 - Everydayhealth - Diabetes Cocktail Guide',
      capHour: '23h',
      pointsPerCap: 20,
    },
  ];
  const matrix = {
    'offer-1551': { m1: 4, m2: 3, m3: 3, m4: 3, m5: 2, m6: 3 },
    'offer-1769': { m1: 1, m2: 1, m3: 1, m4: 1, m5: 1, m6: 1 },
    'offer-1257': { m1: 0, m2: 1, m3: 2, m4: 0, m5: 0, m6: 2 },
  };
  const stats = {
    assignedTotalCap: 29,
    assignedTotalPoints: 760,
    capSpread: 2,
  };

  const msg = formatTelegramDistributionMessage({
    groupId: 'group-1',
    groupName: 'Nhóm 1',
    dateStr: '2026-11-22',
    members,
    campaigns,
    matrix,
    stats,
    appLink: 'https://cap.example.com/?groupId=group-1&date=2026-11-22',
  });

  assert.match(msg, /Quản gia xin thông báo – Bảng chia CAP Ngày 22\/11/);
  assert.match(
    msg,
    /21997905 - EverydayHealth - Diabetes Snacks<\/b>: <b>18 CAP<\/b> — Mỗi người 3 cap \(Chi Hon 2 cap, Trung Bảo 4 cap\)/
  );
  assert.match(
    msg,
    /22038737 - Everydayhealth - Diabetes Cocktail Guide<\/b>: <b>6 CAP<\/b> — Mỗi người 1 cap/
  );
  assert.match(
    msg,
    /21927987 - Everydayhealth - Diabetes Cocktail Guide<\/b>: <b>5 CAP<\/b> — Hiếu 1 cap · Huy Bảo, Long 2 cap/
  );
  assert.doesNotMatch(msg, /point|260p|21h30:/);
  assert.match(msg, /https:\/\/cap\.example\.com\/\?groupId=group-1&amp;date=2026-11-22/);
});

test('formatTelegramShiftReminderMessage uses Butler tone to remind members to register shifts', () => {
  const dateStr = '2026-11-22';
  const nextDateStr = '2026-11-23';
  const members = [
    { id: 'm1', name: 'Trung Bảo', active: true, shifts: ['ca1', 'ca2'], shiftSchedule: { [nextDateStr]: ['ca1', 'ca3'] } },
    { id: 'm2', name: 'Uyên', active: true, shifts: ['ca2'], shiftSchedule: { [dateStr]: ['ca1', 'ca2'] } },
    { id: 'm3', name: 'Long', active: true, shifts: ['ca1'], shiftSchedule: { [nextDateStr]: [] } },
    { id: 'm4', name: 'Nghỉ', active: false, shifts: ['ca1'], shiftSchedule: { [nextDateStr]: ['ca1'] } },
  ];

  const appLink = buildDashboardShareLink('https://cap.example.com', 'group-1', dateStr, 'members');
  const msg = formatTelegramShiftReminderMessage({
    groupId: 'group-1',
    groupName: 'Nhóm 1',
    dateStr,
    members,
    appLink,
  });

  assert.match(msg, /Quản gia xin nhắc nhẹ – Đăng ký ca làm \(22\/11\)/);
  assert.match(msg, /đăng ký \/ cập nhật lịch ca của mình/);
  assert.match(msg, /Chưa cập nhật ca ngày mai \(23\/11\): Uyên/);
  assert.match(msg, /Đã đăng ký ngày mai \(23\/11\): Trung Bảo \(Ca 1, Ca 3\) · Long \(Nghỉ\)/);
  assert.match(msg, /tab=members/);
  assert.doesNotMatch(msg, /Nghỉ</);

  // 2026-11-22T04:00:00Z is 11:00:00 Asia/Ho_Chi_Minh (UTC+7)
  const vn = getVietnamDateTimeParts(new Date('2026-11-22T04:05:00Z'));
  assert.equal(vn.dateStr, '2026-11-22');
  assert.equal(vn.hour, 11);
  assert.equal(vn.minute, 5);
});

test('sanitizeTelegramTemplates enforces allowed keys and 800-char bounds', () => {
  const longStr = 'a'.repeat(900);
  const res = sanitizeTelegramTemplates({
    capPublish: `  **Chào {group}**\r\n${longStr}`,
    capUpdate: '  Cập nhật {changes}  ',
    shiftReminder: '',
    testMessage: 'OK',
    rogueKey: 'should be stripped',
  });
  assert.equal(Object.keys(res).length, 4);
  assert.equal('rogueKey' in res, false);
  assert.equal(res.capPublish.length, 800);
  assert.equal(res.capPublish.includes('\r'), false);
  assert.equal(res.capUpdate, 'Cập nhật {changes}');
  assert.equal(res.shiftReminder, '');
  assert.equal(res.testMessage, 'OK');
});

test('custom bot message templates escape raw HTML, convert **bold**, and support placeholders across publish/update/reminder/test', () => {
  const safeCustom = renderCustomTelegramTemplate('**Chào <team> & {group}**\nXem tại: {link}', {
    plainVars: { group: 'Nhóm <1>' },
    linkHtml: '<a href="https://app.example.com/?a=1&amp;b=2">Mở App</a>',
  });
  assert.equal(
    safeCustom,
    '<b>Chào &lt;team&gt; &amp; Nhóm &lt;1&gt;</b>\nXem tại: <a href="https://app.example.com/?a=1&amp;b=2">Mở App</a>'
  );

  const customPublishCap = formatTelegramPhotoCaption({
    groupName: 'Nhóm 2',
    dateStr: '2026-11-23',
    stats: { assignedTotalCap: 32, assignedTotalPoints: 890 },
    isUpdate: false,
    appLink: 'https://cap.example.com/?groupId=group-2',
    customTemplate: '**Bảng CAP {group} ({date})**\nTổng: {totalCap} CAP ({totalPoints} điểm)',
  });
  assert.match(customPublishCap, /<b>Bảng CAP Nhóm 2 \(23\/11\)<\/b>/);
  assert.match(customPublishCap, /Tổng: 32 CAP \(890 điểm\)/);
  assert.match(customPublishCap, /<a href="https:\/\/cap\.example\.com\/\?groupId=group-2">/);

  const customUpdateCap = formatTelegramPhotoCaption({
    groupName: 'Nhóm 2',
    dateStr: '2026-11-23',
    stats: { assignedTotalCap: 32 },
    diffs: [{ memberName: 'Hiếu', delta: 2, offerCode: '1769' }],
    isUpdate: true,
    appLink: 'https://cap.example.com/?groupId=group-2',
    customTemplate: '**{group} đổi CAP {date}**\n{changes}',
  });
  assert.match(customUpdateCap, /<b>Nhóm 2 đổi CAP 23\/11<\/b>/);
  assert.match(customUpdateCap, /Điều chỉnh: <b>Hiếu<\/b> \+2 CAP \(<code>1769<\/code>\)/);

  const customReminder = formatTelegramShiftReminderMessage({
    groupName: 'Nhóm 2',
    dateStr: '2026-11-23',
    members: [
      { id: 'm1', name: 'An', active: true, shifts: ['ca1'], shiftSchedule: {} },
    ],
    appLink: 'https://cap.example.com/?tab=members',
    customTemplate: 'Nhắc {group} ({pendingCount} người chưa đăng ký):\n{shiftSummary}',
  });
  assert.match(customReminder, /Nhắc Nhóm 2 \(1 người chưa đăng ký\):/);
  assert.match(customReminder, /Chưa cập nhật ca ngày mai \(24\/11\): An/);

  const customTest = formatTelegramTestMessage({
    groupName: 'Nhóm 2',
    dateStr: '2026-11-23',
    appLink: 'https://cap.example.com/',
    customTemplate: '**Test Bot {group}** ngày {date} thành công!',
  });
  assert.match(customTest, /<b>Test Bot Nhóm 2<\/b> ngày 23\/11 thành công!/);
  assert.match(customTest, /Mở CAP Manager/);
});

test('shouldRunScheduledJob supports 180-min catch-up and deduplicates by VN date', () => {
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '11:00',
      curHour: 10,
      curMinute: 59,
      dateStr: '2026-11-24',
      lastSentDate: '',
      catchUpMinutes: 180,
    }),
    false
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '11:00',
      curHour: 11,
      curMinute: 0,
      dateStr: '2026-11-24',
      lastSentDate: '',
      catchUpMinutes: 180,
    }),
    true
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '11:00',
      curHour: 13,
      curMinute: 45,
      dateStr: '2026-11-24',
      lastSentDate: '',
      catchUpMinutes: 180,
    }),
    true
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '11:00',
      curHour: 14,
      curMinute: 1,
      dateStr: '2026-11-24',
      lastSentDate: '',
      catchUpMinutes: 180,
    }),
    false
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '11:00',
      curHour: 11,
      curMinute: 15,
      dateStr: '2026-11-24',
      lastSentDate: '2026-11-24',
      catchUpMinutes: 180,
    }),
    false
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '99:00',
      curHour: 11,
      curMinute: 0,
      dateStr: '2026-11-24',
    }),
    false
  );
});

test('normalizeTimeHHMM, splitTimeHHMM, and shouldRunScheduledJob enforce strict 24h VN timing without late 30-min triggers', () => {
  assert.equal(normalizeTimeHHMM('21:45'), '21:45');
  assert.equal(normalizeTimeHHMM('9:05'), '09:05');
  assert.equal(normalizeTimeHHMM('00:00'), '00:00');
  assert.equal(normalizeTimeHHMM('24:00'), '');
  assert.equal(normalizeTimeHHMM('21:60'), '');
  assert.deepEqual(splitTimeHHMM('22:40'), { hour: '22', minute: '40' });
  assert.deepEqual(splitTimeHHMM(''), { hour: '', minute: '' });

  // Verify UTC -> Asia/Ho_Chi_Minh 24h conversion across evening & midnight
  const ev = getVietnamDateTimeParts(new Date('2026-12-01T14:45:03Z'));
  assert.equal(ev.dateStr, '2026-12-01');
  assert.equal(ev.hour, 21);
  assert.equal(ev.minute, 45);
  assert.equal(ev.second, 3);

  const mid = getVietnamDateTimeParts(new Date('2026-12-01T17:00:05Z'));
  assert.equal(mid.dateStr, '2026-12-02');
  assert.equal(mid.hour, 0);
  assert.equal(mid.minute, 0);

  // Default tight 5-minute window: 21:45 runs at 21:45..21:50, NOT 30 mins late at 22:15!
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '21:45',
      curHour: 21,
      curMinute: 45,
      dateStr: '2026-12-01',
    }),
    true
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '21:45',
      curHour: 21,
      curMinute: 50,
      dateStr: '2026-12-01',
    }),
    true
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '21:45',
      curHour: 22,
      curMinute: 15,
      dateStr: '2026-12-01',
    }),
    false
  );

  // Deduplicates when same target time already ran today, OR legacy empty lastSentTargetTime
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '21:45',
      curHour: 21,
      curMinute: 46,
      dateStr: '2026-12-01',
      lastSentDate: '2026-12-01',
      lastSentTargetTime: '21:45',
    }),
    false
  );
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '21:45',
      curHour: 21,
      curMinute: 46,
      dateStr: '2026-12-01',
      lastSentDate: '2026-12-01',
      lastSentTargetTime: '',
    }),
    false
  );

  // Re-scheduling to a NEW target time later the same day (e.g. fixing 09:45 -> 21:45) still runs at 21:45
  assert.equal(
    shouldRunScheduledJob({
      targetHHMM: '21:45',
      curHour: 21,
      curMinute: 45,
      dateStr: '2026-12-01',
      lastSentDate: '2026-12-01',
      lastSentTargetTime: '09:45',
    }),
    true
  );
});

test('computeDistributionMatrixHash is order-independent and detects single-CAP mutations', () => {
  const campaigns = [{ id: 'o2' }, { id: 'o1' }];
  const members = [{ id: 'm2' }, { id: 'm1' }];
  const mA = { o1: { m1: 2, m2: 1 }, o2: { m1: 0, m2: 3 } };
  const mB = { o2: { m2: 3 }, o1: { m2: 1, m1: 2 } };
  const mC = { o1: { m1: 2, m2: 2 }, o2: { m1: 0, m2: 2 } };

  const hashA = computeDistributionMatrixHash(campaigns, members, mA);
  const hashB = computeDistributionMatrixHash([...campaigns].reverse(), [...members].reverse(), mB);
  const hashC = computeDistributionMatrixHash(campaigns, members, mC);

  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashC);
});

test('formatTelegramPhotoCaption truncates safely without leaving unclosed HTML tags and stripTelegramHtml cleans tags', () => {
  const repeatedTags = Array.from({ length: 45 }, (_, i) => `**Mục số ${i} siêu dài cho thành viên**`).join(' ');
  const cap = formatTelegramPhotoCaption({
    groupName: 'Nhóm 1',
    dateStr: '2026-11-24',
    stats: { assignedTotalCap: 40 },
    appLink: 'https://cap.example.com/?groupId=group-1&date=2026-11-24',
    customTemplate: `${repeatedTags}\n{link}`,
  });

  assert.ok(cap.length <= 1020);
  const openBold = (cap.match(/<b>/g) || []).length;
  const closeBold = (cap.match(/<\/b>/g) || []).length;
  assert.equal(openBold, closeBold);
  assert.doesNotMatch(cap, /<[^>]*$/);

  const plain = stripTelegramHtml('<b>Xin chào</b> &amp; <a href="https://example.com">Mở</a>');
  assert.equal(plain, 'Xin chào & Mở (https://example.com)');
});

test('non-group-1 groups default to Bot / 🤖 instead of Quản gia / 🎩 while group-1 preserves Quản gia', () => {
  assert.equal(getDefaultBotLabel('group-1'), 'Quản gia');
  assert.equal(getDefaultBotIcon('group-1'), '🎩');
  assert.equal(getDefaultBotLabel('group-2'), 'Bot');
  assert.equal(getDefaultBotIcon('group-2'), '🤖');
  assert.equal(getDefaultBotLabel(''), 'Bot');

  const g1Templates = getDefaultTelegramTemplates('group-1');
  const g2Templates = getDefaultTelegramTemplates('group-2');
  assert.match(g1Templates.capPublish, /Quản gia/);
  assert.match(g2Templates.capPublish, /Bot/);
  assert.doesNotMatch(g2Templates.capPublish, /Quản gia/);
  assert.doesNotMatch(g2Templates.shiftReminder, /Quản gia/);

  const msg = formatTelegramDistributionMessage({
    groupId: 'group-2',
    groupName: 'Nhóm 2',
    dateStr: '2026-11-24',
    members: [{ id: 'm1', name: 'An', active: true }],
    campaigns: [{ id: 'o1', code: '100', name: '100 - Test', capHour: '10h', pointsPerCap: 20 }],
    matrix: { o1: { m1: 2 } },
    stats: { assignedTotalCap: 2 },
    appLink: 'https://cap.example.com/?groupId=group-2',
  });
  assert.match(msg, /🤖 <b>Bot xin thông báo/);
  assert.doesNotMatch(msg, /Quản gia/);

  const testMsg = formatTelegramTestMessage({
    groupId: 'group-2',
    groupName: 'Nhóm 2',
    dateStr: '2026-11-24',
    appLink: 'https://cap.example.com/?groupId=group-2',
  });
  assert.match(testMsg, /🤖 <b>Bot đã sẵn sàng phục vụ Nhóm 2!/);
  assert.doesNotMatch(testMsg, /Quản gia/);
});

test('resolveAppBaseUrl resolves APP_URL, RENDER_EXTERNAL_URL, KOYEB_PUBLIC_DOMAIN, headers, and localhost', () => {
  assert.equal(
    resolveAppBaseUrl({
      env: {
        APP_URL: 'https://custom.example.com/',
        RENDER_EXTERNAL_URL: 'https://cap-manager.onrender.com',
      },
    }),
    'https://custom.example.com'
  );

  assert.equal(
    resolveAppBaseUrl({
      env: {
        APP_URL: 'MY_APP_URL',
        RENDER_EXTERNAL_URL: 'https://cap-manager.onrender.com/',
      },
    }),
    'https://cap-manager.onrender.com'
  );

  assert.equal(
    resolveAppBaseUrl({
      env: {
        KOYEB_PUBLIC_DOMAIN: 'cap-manager-team.koyeb.app',
      },
    }),
    'https://cap-manager-team.koyeb.app'
  );

  assert.equal(
    resolveAppBaseUrl({
      env: {},
      protocol: 'https, http',
      host: 'proxy.example.com',
      port: 3000,
    }),
    'https://proxy.example.com'
  );

  assert.equal(
    resolveAppBaseUrl({
      env: {},
      port: 3099,
    }),
    'http://localhost:3099'
  );
});

test('resolveAppBaseUrl avoids private AI Studio dev/console URLs and prioritizes configuredPublicUrl / Render', () => {
  assert.equal(
    isPrivateAiStudioUrl('https://ais-dev-abc123.asia-east1.run.app'),
    true
  );
  assert.equal(
    isPrivateAiStudioUrl('https://aistudio.google.com/apps/9c5cb1a7'),
    true
  );
  assert.equal(
    isPrivateAiStudioUrl('https://ais-pre-abc123.asia-east1.run.app'),
    false
  );

  // Configured public Render URL beats private AI Studio dev APP_URL and clientOrigin
  assert.equal(
    resolveAppBaseUrl({
      configuredPublicUrl: 'https://cap-manager.onrender.com/',
      clientOrigin: 'https://ais-dev-abc123.asia-east1.run.app',
      env: { APP_URL: 'https://ais-dev-abc123.asia-east1.run.app' },
    }),
    'https://cap-manager.onrender.com'
  );

  // RENDER_EXTERNAL_URL beats private AI Studio dev APP_URL
  assert.equal(
    resolveAppBaseUrl({
      env: {
        APP_URL: 'https://ais-dev-abc123.asia-east1.run.app',
        RENDER_EXTERNAL_URL: 'https://cap-manager-prod.onrender.com',
      },
    }),
    'https://cap-manager-prod.onrender.com'
  );

  // When only ais-dev-* exists, automatically converts to ais-pre-* Shared App URL
  assert.equal(
    resolveAppBaseUrl({
      clientOrigin: 'https://ais-dev-nzjwf2gq55h54biwnebruq-84310619174.asia-east1.run.app',
      env: {
        APP_URL: 'https://ais-dev-nzjwf2gq55h54biwnebruq-84310619174.asia-east1.run.app',
      },
    }),
    'https://ais-pre-nzjwf2gq55h54biwnebruq-84310619174.asia-east1.run.app'
  );

  // Rejects aistudio.google.com and normalizes pasted ais-dev-* in sanitizePublicAppUrl
  assert.equal(
    sanitizePublicAppUrl('https://aistudio.google.com/apps/9c5cb1a7'),
    ''
  );
  assert.equal(
    sanitizePublicAppUrl('https://ais-dev-xyz.asia-east1.run.app/?groupId=group-1'),
    'https://ais-pre-xyz.asia-east1.run.app'
  );
  assert.equal(
    sanitizePublicAppUrl('https://cap-manager.onrender.com/?groupId=group-1'),
    'https://cap-manager.onrender.com'
  );

  // Localhost request host does not shadow APP_URL -> ais-pre-* fallback
  assert.equal(
    resolveAppBaseUrl({
      env: {
        APP_URL: 'https://ais-dev-nzjwf2gq55h54biwnebruq-84310619174.asia-east1.run.app',
      },
      protocol: 'http',
      host: 'localhost:3000',
    }),
    'https://ais-pre-nzjwf2gq55h54biwnebruq-84310619174.asia-east1.run.app'
  );

  // Default public share URL resolves to https://cap-manager-v2.onrender.com
  assert.equal(DEFAULT_PUBLIC_APP_URL, 'https://cap-manager-v2.onrender.com');
  assert.equal(
    buildDashboardShareLink('', 'group-1', '2026-11-29'),
    'https://cap-manager-v2.onrender.com/?groupId=group-1&date=2026-11-29'
  );
  assert.equal(
    resolveAppBaseUrl({
      configuredPublicUrl: DEFAULT_PUBLIC_APP_URL,
      clientOrigin: 'https://ais-dev-nzjwf2gq55h54biwnebruq-84310619174.asia-east1.run.app',
      env: {
        APP_URL: 'https://ais-dev-nzjwf2gq55h54biwnebruq-84310619174.asia-east1.run.app',
      },
    }),
    'https://cap-manager-v2.onrender.com'
  );
});

test('formatTelegramPhotoCaption preserves valid UTF-16 surrogates, HTML tags, and <=1020 limit for long custom capPublish templates', () => {
  const hasLoneSurrogate = (s) => {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        if (next < 0xdc00 || next > 0xdfff) return true;
        i++;
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        return true;
      }
    }
    return false;
  };

  // Emoji-dense custom capPublish template hitting near 800-char max + expanded variables & link
  const emojiChunk = '**🔥 Chốt bảng & <chi tiết> ngày {date} tại {group} 📊** ';
  const longCustom = `${emojiChunk.repeat(16)}\n**{link}**`.slice(0, 800);
  const caption = formatTelegramPhotoCaption({
    groupId: 'group-1',
    groupName: 'Nhóm 1 & Team',
    dateStr: '2026-12-02',
    stats: { assignedTotalCap: 55, assignedTotalPoints: 1450 },
    isUpdate: false,
    appLink: 'https://cap-manager-v2.onrender.com/?groupId=group-1&date=2026-12-02',
    customTemplate: longCustom,
  });

  assert.ok(caption.length <= 1020);
  assert.equal(hasLoneSurrogate(caption), false);
  assert.equal((caption.match(/<b>/g) || []).length, (caption.match(/<\/b>/g) || []).length);
  assert.equal((caption.match(/<a /g) || []).length, (caption.match(/<\/a>/g) || []).length);
  assert.doesNotMatch(caption, /<b>\s*<\/b>/);
  assert.doesNotMatch(caption, /&(?:amp|lt|gt|quot)$/);
  assert.match(caption, /https:\/\/cap-manager-v2\.onrender\.com\/\?groupId=group-1/);

  // safeSliceUtf16 and safeTruncateTelegramCaption never leave lone surrogates
  const withSurrogates = '🎩🤖🔥'.repeat(10);
  const slicedOdd = safeSliceUtf16(withSurrogates, 3);
  assert.equal(hasLoneSurrogate(slicedOdd), false);
  assert.equal(slicedOdd, '🎩');
  assert.equal(stripLoneSurrogates('abc\uD83Ddef'), 'abcdef');

  const truncated = safeTruncateTelegramCaption('<b>Xin chào &amp; 🎉🔥</b>', 16);
  assert.ok(truncated.length <= 16);
  assert.equal(hasLoneSurrogate(truncated), false);
  assert.equal((truncated.match(/<b>/g) || []).length, (truncated.match(/<\/b>/g) || []).length);
});

test('computeDistributionVisualHash & hasDistributionVisualChanges detect offer metadata and member shift edits even without cell count changes', () => {
  const members = [
    { id: 'm1', name: 'An', active: true, shifts: ['ca2'], shiftSchedule: { '2026-12-02': ['ca2'] } },
    { id: 'm2', name: 'Bình', active: true, shifts: ['ca3'], shiftSchedule: { '2026-12-02': ['ca3'] } },
  ];
  const campaigns = [
    { id: 'c1', name: '21997905 - Offer A', capHour: '14:00', pointsPerCap: 25, totalCap: 4 },
  ];
  const matrix = { c1: { m1: 2, m2: 2 } };

  const baseHash = computeDistributionVisualHash({
    dateStr: '2026-12-02',
    campaigns,
    members,
    matrix,
  });

  // Changing offer capHour or pointsPerCap alters visual hash
  const capHourChangedHash = computeDistributionVisualHash({
    dateStr: '2026-12-02',
    campaigns: [{ ...campaigns[0], capHour: '19:00' }],
    members,
    matrix,
  });
  assert.notEqual(capHourChangedHash, baseHash);

  // Changing member shiftSchedule alters visual hash
  const shiftChangedMembers = [
    { ...members[0], shiftSchedule: { '2026-12-02': ['ca2', 'ca3'] } },
    members[1],
  ];
  assert.equal(
    hasDistributionVisualChanges(
      { date: '2026-12-02', campaigns, members, matrix },
      { campaigns, members: shiftChangedMembers, matrix },
      '2026-12-02'
    ),
    true
  );

  // Identical state keeps visual hash & hasDistributionVisualChanges=false
  assert.equal(
    hasDistributionVisualChanges(
      { date: '2026-12-02', campaigns, members, matrix },
      { campaigns, members, matrix },
      '2026-12-02'
    ),
    false
  );
});

test('renderCustomTelegramTemplate & formatTelegramPhotoCaption flatten nested bold tags around {changes} and handle metadata-only updates', () => {
  const captionWithBoldChanges = formatTelegramPhotoCaption({
    groupId: 'group-2',
    groupName: 'Nhóm 2',
    dateStr: '2026-12-02',
    stats: { assignedTotalCap: 10, assignedTotalPoints: 300 },
    diffs: [{ memberName: 'An', delta: 1, offerCode: '2199' }],
    isUpdate: true,
    appLink: 'https://cap-manager-v2.onrender.com/?groupId=group-2&date=2026-12-02',
    customTemplate: '**Cập nhật CAP**\n**{changes}**',
  });

  assert.ok(captionWithBoldChanges.length <= 1020);
  // Must have balanced <b> tags and ZERO nested <b><b>
  assert.doesNotMatch(captionWithBoldChanges, /<b>(?:(?!<\/b>).)*<b>/);
  assert.equal(
    (captionWithBoldChanges.match(/<b>/g) || []).length,
    (captionWithBoldChanges.match(/<\/b>/g) || []).length
  );
  assert.match(captionWithBoldChanges, /<code>2199<\/code>/);

  // Metadata-only update (isUpdate=true, diffs=[]) falls back to clear summary caption
  const metadataUpdateCaption = formatTelegramPhotoCaption({
    groupId: 'group-1',
    groupName: 'Nhóm 1',
    dateStr: '2026-12-02',
    stats: { assignedTotalCap: 12, assignedTotalPoints: 400 },
    diffs: [],
    isUpdate: true,
    appLink: 'https://cap-manager-v2.onrender.com/?groupId=group-1&date=2026-12-02',
  });
  assert.match(metadataUpdateCaption, /cập nhật lại bảng chia mới/);
  assert.ok(metadataUpdateCaption.length <= 1020);
});

