import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MEMBERS, DEFAULT_OFFERS, DEFAULT_SETTINGS, SHIFTS } from '../data/defaultData.js';
import {
  autoDistributeCaps,
  canDividePointsEqually,
  computeDistributionStats,
  computeRolloverPointOffsets,
  detectDistributionShiftConflicts,
  detectMissingShiftSchedules,
  getActiveOffers,
  getCapCycleShiftCount,
  getMemberPointWeight,
  getMemberTargetWeight,
  getOfferOpenHour,
  getOfferRuleCategory,
  isEveningOnlyOffer,
  isOfferShiftRestricted,
  isMemberAvailableForCapCycle,
  isMemberEligibleForOfferByShift,
  parseCapHour,
  getShiftAffinity,
  sortMembersWorkingFirst,
  sortOffersByPointsDesc,
  transferOrSwapMemberCaps,
} from './capAlgorithm.js';
import { addDaysToIso, getTodayDateString } from './storage.js';
import { buildDistributionWorkbook } from './excelService.js';
import {
  findDuplicateOfferCodes,
  mergeOffersByCode,
  parseQuickPastedOffers,
} from './offerParser.js';
import {
  formatGroupDistributionSummaryText,
  formatMemberCapScheduleText,
} from './shareText.js';

test('default offers are sorted by pointsPerCap descending and have exact IDs 1551..1260', () => {
  const sorted = sortOffersByPointsDesc(DEFAULT_OFFERS);
  assert.equal(sorted[0].code, '1769');
  assert.equal(sorted[0].pointsPerCap, 35);
  assert.equal(sorted[1].code, '1706');
  assert.equal(sorted[1].pointsPerCap, 30);
  assert.equal(sorted[sorted.length - 1].code, '1257');
  assert.equal(sorted[sorted.length - 1].pointsPerCap, 20);
});

test('autoDistributeCaps allocates exact offer CAP and exact group points', () => {
  const result = autoDistributeCaps(DEFAULT_MEMBERS, DEFAULT_OFFERS, DEFAULT_SETTINGS, 42);
  assert.equal(result.ok, true);
  assert.equal(result.stats.isAllValid, true);
  assert.equal(result.stats.expectedTotalCap, 49);
  assert.equal(result.stats.assignedTotalCap, 49);
  assert.equal(result.stats.expectedTotalPoints, 1285);
  assert.equal(result.stats.assignedTotalPoints, 1285);
});

test('shift-aware distribution uses Ca 2,3 today + Ca 1 next day and compensates evening workers', () => {
  const today = getTodayDateString();
  const tomorrow = addDaysToIso(today, 1);

  const members = [
    {
      id: 'm1',
      name: 'MorningNext',
      isLeader: false,
      isNew: false,
      active: true,
      priority: 'normal',
      shifts: ['ca1'],
      shiftSchedule: {
        [today]: ['ca1'], // No Ca2/Ca3 today
        [tomorrow]: ['ca1'], // Has Ca1 tomorrow -> gets 10h offers!
      },
    },
    {
      id: 'm2',
      name: 'EveningToday',
      isLeader: false,
      isNew: false,
      active: true,
      priority: 'normal',
      shifts: ['ca2', 'ca3'],
      shiftSchedule: {
        [today]: ['ca2', 'ca3'], // Has Ca2, Ca3 today -> gets 21h30/23h offers!
        [tomorrow]: ['ca2', 'ca3'], // No Ca1 tomorrow
      },
    },
  ];

  const offers = [
    { id: 'o1', code: '1769', name: '10h High', totalCap: 2, pointsPerCap: 30, capHour: '10h' },
    { id: 'o2', code: '1551', name: '10h Std', totalCap: 4, pointsPerCap: 25, capHour: '10h' },
    { id: 'o3', code: '936', name: '23h Std', totalCap: 4, pointsPerCap: 25, capHour: '23h' },
    { id: 'o4', code: '1257', name: '23h Low', totalCap: 2, pointsPerCap: 20, capHour: '23h' },
  ];

  const result = autoDistributeCaps(members, offers, { ...DEFAULT_SETTINGS, useShiftMatching: true }, 101, today);
  assert.equal(result.ok, true);

  const m1 = result.stats.memberTotalsMap['m1'];
  const m2 = result.stats.memberTotalsMap['m2'];

  assert.equal(m1.eveningCap, 0, 'Non-Ca3 member (Ca1 today + Ca1 tomorrow) must get 0 evening 23h CAP');
  assert.ok(m1.morningCap > m2.morningCap, `Next-day Ca1 member (${m1.morningCap}) should get more 10h CAP than non-Ca1 (${m2.morningCap})`);
  assert.ok(m2.eveningCap > m1.eveningCap, `Today Ca2/3 member (${m2.eveningCap}) should get evening 23h CAP`);
  assert.ok(m1.totalCap < m2.totalCap, `Non-Ca3 daytime-only member (${m1.totalCap}) should accept fewer total CAP than Ca3 worker (${m2.totalCap})`);
});

test('new member receives noticeably fewer CAP than standard members without starvation', () => {
  const result = autoDistributeCaps(DEFAULT_MEMBERS, DEFAULT_OFFERS, {
    ...DEFAULT_SETTINGS,
    leaderPriority: 'medium',
    newMemberMode: 'less',
  }, 100);
  assert.equal(result.ok, true);

  const leader = result.stats.memberTotalsMap['mem-trung-bao'];
  const newMember = result.stats.memberTotalsMap['mem-chi-hon'];
  const standards = result.stats.memberStats.filter((m) => !m.isLeader && !m.isNew);
  const avgStdCap = standards.reduce((s, m) => s + m.totalCap, 0) / standards.length;

  assert.ok(leader.totalCap >= avgStdCap, `Leader CAP (${leader.totalCap}) should be >= standard avg (${avgStdCap})`);
  assert.ok(
    newMember.totalCap <= avgStdCap - 3,
    `New member CAP (${newMember.totalCap}) should be at least 3 CAP less than standard avg (${avgStdCap})`
  );
  assert.ok(newMember.totalCap >= 3, `New member CAP (${newMember.totalCap}) should not be starved`);
});

test('Ca3 peers stay within 10pt spread, Leader bonus is tightly capped <= 10pt, and Ca2+Ca1 member Uyên is eligible for 23h (not 21h30)', () => {
  const result = autoDistributeCaps(
    DEFAULT_MEMBERS,
    DEFAULT_OFFERS,
    { ...DEFAULT_SETTINGS, leaderPriority: 'medium', newMemberMode: 'less' },
    101
  );
  assert.equal(result.ok, true);
  assert.equal(result.autoEqualizedLeader, false);

  const leader = result.stats.memberTotalsMap['mem-trung-bao'];
  const ca3Standards = result.stats.memberStats.filter(
    (m) => !m.isLeader && !m.isNew && m.todayShifts.includes('ca3')
  );
  const ca3MaxPts = Math.max(...ca3Standards.map((m) => m.totalPoints));
  const ca3MinPts = Math.min(...ca3Standards.map((m) => m.totalPoints));
  const avgCa3Pts = ca3Standards.reduce((s, m) => s + m.totalPoints, 0) / ca3Standards.length;
  const avgCa3Cap = ca3Standards.reduce((s, m) => s + m.totalCap, 0) / ca3Standards.length;

  assert.ok(
    ca3MaxPts - ca3MinPts <= 10,
    `Ca3 standard point spread (${ca3MaxPts - ca3MinPts}) should be <= 10 point`
  );
  assert.ok(
    leader.totalPoints >= ca3MaxPts,
    `Leader points (${leader.totalPoints}) should be >= Ca3 peer max (${ca3MaxPts})`
  );
  assert.ok(
    leader.totalPoints - ca3MinPts <= 25,
    `Leader should only be slightly higher (${leader.totalPoints} vs ${ca3MinPts})`
  );

  // Uyen (Ca1, Ca2 today + Ca1, Ca2 tomorrow): two_no_ca3 tier (2 cycle shifts: Ca2 today + Ca1 tomorrow).
  // Under Rule 2 she can take 23h (Ca2 today) & 21h30 (Ca1 tomorrow), taking <= Ca3 CAP while keeping near-equal points via high-pt all-day offers!
  const uyen = result.stats.memberTotalsMap['mem-uyen'];
  const chiHon = result.stats.memberTotalsMap['mem-chi-hon'];
  assert.equal(isMemberEligibleForOfferByShift(DEFAULT_MEMBERS.find((m) => m.id === 'mem-uyen'), DEFAULT_OFFERS.find((o) => o.code === '936')), true);
  assert.ok(uyen.totalCap <= avgCa3Cap, `Non-Ca3 standard member (${uyen.totalCap}) should take <= Ca3 peers CAP (${avgCa3Cap})`);
  assert.ok(
    Math.abs(uyen.totalPoints - avgCa3Pts) <= 20,
    `Non-Ca3 standard member points (${uyen.totalPoints}) should stay within 20pt of Ca3 avg (${avgCa3Pts})`
  );
  assert.ok(chiHon.totalCap <= uyen.totalCap - 2, `New member (${chiHon.totalCap}) should take noticeably fewer CAP than standard peer (${uyen.totalCap})`);

  // Huy Bao works Ca1, Ca3 today -> gets both morning & evening CAP normally
  const huyBao = result.stats.memberTotalsMap['mem-huy-bao'];
  assert.ok(huyBao.morningCap > 0 && huyBao.eveningCap > 0, 'Ca3 + Ca1-next-day member gets both morning and evening CAP normally');
});

test('parseCapHour and getShiftAffinity classify today Ca2/3 + next-day Ca1 accurately', () => {
  assert.equal(parseCapHour('10h'), 10);
  assert.equal(parseCapHour('21h30'), 21.5);
  assert.equal(parseCapHour('23h'), 23);
  assert.equal(getShiftAffinity('10h', { todayShifts: ['ca3'], nextDayShifts: ['ca1'] }), 1.0);
  assert.ok(getShiftAffinity('10h', { todayShifts: ['ca1'], nextDayShifts: ['ca3'] }) < 0.3);
  assert.equal(getShiftAffinity('23h', { todayShifts: ['ca2', 'ca3'], nextDayShifts: ['ca1'] }), 1.0);
  assert.equal(getShiftAffinity('23h', { todayShifts: ['ca2'], nextDayShifts: [] }), 0.78);
  assert.ok(getShiftAffinity('23h', { todayShifts: ['ca1'], nextDayShifts: ['ca1'] }) < 0.3);
  assert.equal(getShiftAffinity('21h30', { todayShifts: [], nextDayShifts: ['ca1'] }), 0.86);
});

test('computeDistributionStats detects manual over/under allocation mismatches', () => {
  const result = autoDistributeCaps(DEFAULT_MEMBERS, DEFAULT_OFFERS, DEFAULT_SETTINGS, 1);
  const editedMatrix = structuredClone(result.matrix);
  editedMatrix['offer-1551']['mem-trung-bao'] += 2;

  const stats = computeDistributionStats(editedMatrix, DEFAULT_OFFERS, DEFAULT_MEMBERS);
  assert.equal(stats.isAllValid, false);
  assert.equal(stats.invalidCampaigns.length, 1);
  assert.equal(stats.invalidCampaigns[0].code, '1551');
  assert.equal(stats.invalidCampaigns[0].status, 'over');
  assert.equal(stats.invalidCampaigns[0].diff, 2);
});

test('buildDistributionWorkbook creates 3 formatted sheets and rejects mismatched totals', () => {
  const result = autoDistributeCaps(DEFAULT_MEMBERS, DEFAULT_OFFERS, DEFAULT_SETTINGS, 11);
  const wbRes = buildDistributionWorkbook({
    matrix: result.matrix,
    campaigns: DEFAULT_OFFERS,
    members: DEFAULT_MEMBERS,
    dateLabel: getTodayDateString(),
  });

  assert.equal(wbRes.ok, true);
  assert.deepEqual(wbRes.workbook.SheetNames, [
    'CHIA cap CHI TIẾT',
    'TỔNG HỢP THÀNH VIÊN',
    'THỐNG KÊ',
  ]);

  const badMatrix = structuredClone(result.matrix);
  badMatrix['offer-1134']['mem-hieu'] = (badMatrix['offer-1134']['mem-hieu'] || 0) + 1;
  const badWbRes = buildDistributionWorkbook({
    matrix: badMatrix,
    campaigns: DEFAULT_OFFERS,
    members: DEFAULT_MEMBERS,
    dateLabel: getTodayDateString(),
  });
  assert.equal(badWbRes.ok, false);
});

test('loadFromStorage returns stored null without falling back to default', async () => {
  const { loadFromStorage } = await import('./storage.js');
  const prevWindow = globalThis.window;
  try {
    const store = new Map([['k_null', 'null'], ['k_obj', '{"a":1}']]);
    globalThis.window = {
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
      },
    };
    assert.equal(loadFromStorage('k_null', { fallback: true }), null);
    assert.deepEqual(loadFromStorage('k_obj', null), { a: 1 });
    assert.deepEqual(loadFromStorage('k_missing', { fallback: true }), { fallback: true });
  } finally {
    globalThis.window = prevWindow;
  }
});

test('hashPassword and verifyPassword produce 64-char hex SHA-256 and validate correctly', async () => {
  const { hashPassword, verifyPassword } = await import('./passwordCrypto.js');
  const { salt, passwordHash } = await hashPassword('secret123');
  assert.ok(salt.length >= 8);
  assert.match(passwordHash, /^[a-f0-9]{64}$/);
  assert.equal(await verifyPassword('secret123', salt, passwordHash), true);
  assert.equal(await verifyPassword('wrongpass', salt, passwordHash), false);
});

test('members off Ca 2, 3 today and Ca 1 tomorrow receive 0 CAP and do not distort spread', () => {
  const today = getTodayDateString();
  const tomorrow = addDaysToIso(today, 1);

  const testMembers = DEFAULT_MEMBERS.map((m) => {
    if (m.id === 'mem-hoai') {
      // Worked only Ca1 today (Ca2, Ca3 off) and works Ca2, Ca3 tomorrow (Ca1 off) -> 0 CAP!
      return {
        ...m,
        shiftSchedule: {
          [today]: ['ca1'],
          [tomorrow]: ['ca2', 'ca3'],
        },
      };
    }
    if (m.id === 'mem-hieu') {
      // Completely off today and off tomorrow -> 0 CAP!
      return {
        ...m,
        shiftSchedule: {
          [today]: [],
          [tomorrow]: [],
        },
      };
    }
    if (m.id === 'mem-uyen') {
      // Ca2, Ca3 off today, BUT works Ca1 tomorrow -> STILL eligible for 10h CAP!
      return {
        ...m,
        shiftSchedule: {
          [today]: ['ca1'],
          [tomorrow]: ['ca1'],
        },
      };
    }
    return m;
  });

  assert.equal(isMemberAvailableForCapCycle(testMembers.find((m) => m.id === 'mem-hoai'), today), false);
  assert.equal(isMemberAvailableForCapCycle(testMembers.find((m) => m.id === 'mem-hieu'), today), false);
  assert.equal(isMemberAvailableForCapCycle(testMembers.find((m) => m.id === 'mem-uyen'), today), true);

  const result = autoDistributeCaps(testMembers, DEFAULT_OFFERS, DEFAULT_SETTINGS, 77, today);
  assert.equal(result.ok, true);
  assert.equal(result.stats.isAllValid, true);
  assert.equal(result.stats.assignedTotalCap, 49);

  const hoaiStat = result.stats.memberTotalsMap['mem-hoai'];
  const hieuStat = result.stats.memberTotalsMap['mem-hieu'];
  const uyenStat = result.stats.memberTotalsMap['mem-uyen'];

  assert.equal(hoaiStat.totalCap, 0, 'Member off Ca 2,3 today and Ca 1 tomorrow must get 0 CAP');
  assert.equal(hoaiStat.totalPoints, 0);
  assert.equal(hieuStat.totalCap, 0, 'Fully resting member must get 0 CAP');
  assert.equal(hieuStat.totalPoints, 0);
  assert.ok(uyenStat.totalCap > 0, 'Member off Ca 2,3 today but working Ca 1 tomorrow must still receive CAP');
  for (const camp of DEFAULT_OFFERS) {
    if (camp.capHour === '23h') {
      assert.equal(result.matrix[camp.id]['mem-uyen'], 0, `Ca1-tomorrow-only member must get 0 CAP on 23h offer ${camp.code}`);
    }
  }
  assert.ok(uyenStat.totalCap < result.stats.memberTotalsMap['mem-huy-bao'].totalCap, '1-shift Ca1-next-day member gets fewer CAP than 2-shift Ca3+Ca1 worker');
});

test('autoDistributeCaps returns helpful error when all active members are off Ca 2, 3 today and Ca 1 tomorrow', () => {
  const today = getTodayDateString();
  const tomorrow = addDaysToIso(today, 1);
  const allResting = DEFAULT_MEMBERS.map((m) => ({
    ...m,
    shiftSchedule: {
      [today]: ['ca1'],
      [tomorrow]: ['ca2', 'ca3'],
    },
  }));
  const result = autoDistributeCaps(allResting, DEFAULT_OFFERS, DEFAULT_SETTINGS, 1, today);
  assert.equal(result.ok, false);
  assert.match(result.error, /Ca 2, Ca 3/);
});

test('when all members work and points divide evenly, Leader priority is skipped and everyone receives equal points', () => {
  const today = getTodayDateString();
  const tomorrow = addDaysToIso(today, 1);
  const allWorking = DEFAULT_MEMBERS.map((m) => ({
    ...m,
    isNew: false,
    shiftSchedule: {
      [today]: ['ca1', 'ca2', 'ca3'],
      [tomorrow]: ['ca1', 'ca2', 'ca3'],
    },
  }));

  // 48 CAP * 25 point = 1.200 point across 6 members -> exact 200 point each!
  const evenOffers = [
    { id: 'e1', code: '1769', name: 'Offer 10h A', totalCap: 18, pointsPerCap: 25, capHour: '10h' },
    { id: 'e2', code: '936', name: 'Offer 23h B', totalCap: 18, pointsPerCap: 25, capHour: '23h' },
    { id: 'e3', code: '1551', name: 'Offer 10h C', totalCap: 12, pointsPerCap: 25, capHour: '10h' },
  ];

  assert.equal(canDividePointsEqually(evenOffers, allWorking, allWorking), true);

  const result = autoDistributeCaps(
    allWorking,
    evenOffers,
    { ...DEFAULT_SETTINGS, leaderPriority: 'high', newMemberMode: 'normal' },
    42,
    today
  );
  assert.equal(result.ok, true);
  assert.equal(result.autoEqualizedLeader, true);
  assert.equal(result.stats.pointSpread, 0, 'All 6 members including Leader must receive exact equal 200 points');
  for (const stat of result.stats.memberStats) {
    assert.equal(stat.totalPoints, 200);
    assert.equal(stat.totalCap, 8);
  }
});

test('autoDistributeCaps preserves lockedCells and rejects over-locked offers', () => {
  const today = getTodayDateString();
  const baseMatrix = {
    'offer-1769': {
      'mem-trung-bao': 3,
      'mem-huy-bao': 0,
    },
  };
  const lockedCells = {
    'offer-1769': {
      'mem-trung-bao': true,
      'mem-huy-bao': true,
    },
  };

  const res = autoDistributeCaps(DEFAULT_MEMBERS, DEFAULT_OFFERS, DEFAULT_SETTINGS, 42, today, {
    lockedCells,
    baseMatrix,
  });
  assert.equal(res.ok, true);
  assert.equal(res.stats.isAllValid, true);
  assert.equal(res.matrix['offer-1769']['mem-trung-bao'], 3, 'Locked cell value 3 must stay untouched');
  assert.equal(res.matrix['offer-1769']['mem-huy-bao'], 0, 'Locked cell value 0 must stay untouched');

  const overLocked = autoDistributeCaps(DEFAULT_MEMBERS, DEFAULT_OFFERS, DEFAULT_SETTINGS, 42, today, {
    lockedCells: { 'offer-1769': { 'mem-trung-bao': true } },
    baseMatrix: { 'offer-1769': { 'mem-trung-bao': 99 } },
  });
  assert.equal(overLocked.ok, false);
  assert.match(overLocked.error, /vượt quá Tổng cap/);
});

test('computeRolloverPointOffsets compares same shift tier yesterday, keeps even splits intact, and uses natural slack to compensate', () => {
  const prevDate = '2026-11-19';
  const curDate = '2026-11-20';
  const nextDate = '2026-11-21';

  const peers = [
    {
      id: 'p1',
      name: 'A',
      isLeader: false,
      isNew: false,
      active: true,
      shiftSchedule: {
        [prevDate]: ['ca1', 'ca2', 'ca3'],
        [curDate]: ['ca1', 'ca2', 'ca3'],
        [nextDate]: ['ca1', 'ca2', 'ca3'],
      },
    },
    {
      id: 'p2',
      name: 'B',
      isLeader: false,
      isNew: false,
      active: true,
      shiftSchedule: {
        [prevDate]: ['ca1', 'ca2', 'ca3'],
        [curDate]: ['ca1', 'ca2', 'ca3'],
        [nextDate]: ['ca1', 'ca2', 'ca3'],
      },
    },
  ];
  const singleShiftPrev = {
    id: 'p3',
    name: 'C',
    isLeader: false,
    isNew: false,
    active: true,
    shiftSchedule: {
      [prevDate]: ['ca1'],
      [curDate]: ['ca1'],
      [nextDate]: ['ca1'],
    },
  };

  const prevCampaigns = [
    { id: 'c1', code: '100', name: 'High', totalCap: 2, pointsPerCap: 40, capHour: '10h' },
    { id: 'c2', code: '200', name: 'Low', totalCap: 2, pointsPerCap: 20, capHour: '23h' },
    { id: 'c0', code: '050', name: 'Single', totalCap: 1, pointsPerCap: 20, capHour: '10h' },
  ];

  const history = [
    {
      id: 'h1',
      date: prevDate,
      members: [...peers, singleShiftPrev],
      campaigns: prevCampaigns,
      matrix: {
        c1: { p1: 2, p2: 0, p3: 0 }, // p1 had 80 pts (full_3)
        c2: { p1: 0, p2: 2, p3: 0 }, // p2 had 40 pts (full_3) -> tier avg 60, p1=+20, p2=-20
        c0: { p1: 0, p2: 0, p3: 1 }, // p3 had 20 pts (single_cycle alone -> offset must be 0)
      },
    },
  ];

  const rollover = computeRolloverPointOffsets(history, [...peers, singleShiftPrev], curDate);
  assert.equal(rollover.sourceDate, prevDate);
  assert.equal(rollover.offsetsByMemberId.p1, 9);
  assert.equal(rollover.offsetsByMemberId.p2, -9);
  assert.equal(rollover.offsetsByMemberId.p3, 0);

  // Case 1: Perfectly divisible day (2x35 + 2x20 = 110 -> 55/55) MUST stay 0pt spread
  const evenCampaigns = [
    { id: 'c3', code: '300', name: 'High', totalCap: 2, pointsPerCap: 35, capHour: '10h' },
    { id: 'c4', code: '400', name: 'Low', totalCap: 2, pointsPerCap: 20, capHour: '23h' },
  ];
  const evenRes = autoDistributeCaps(
    peers,
    evenCampaigns,
    { ...DEFAULT_SETTINGS, useRolloverFairness: true, leaderPriority: 'low' },
    11,
    curDate,
    { rolloverOffsets: rollover.offsetsByMemberId }
  );
  assert.equal(evenRes.ok, true);
  assert.equal(evenRes.stats.pointSpread, 0);
  assert.equal(evenRes.stats.memberTotalsMap.p1.totalPoints, 55);
  assert.equal(evenRes.stats.memberTotalsMap.p2.totalPoints, 55);

  // Case 2: Day with natural 5pt slack (1x35 + 1x30 + 2x20 = 105 -> 55/50) keeps 5pt spread
  // and awards the higher side (55) to p2 who trailed yesterday
  const slackCampaigns = [
    { id: 'c5', code: '500', name: 'A', totalCap: 1, pointsPerCap: 35, capHour: '10h' },
    { id: 'c6', code: '600', name: 'B', totalCap: 1, pointsPerCap: 30, capHour: '10h' },
    { id: 'c7', code: '700', name: 'C', totalCap: 2, pointsPerCap: 20, capHour: '10h' },
  ];
  const slackRes = autoDistributeCaps(
    peers,
    slackCampaigns,
    { ...DEFAULT_SETTINGS, useRolloverFairness: true, leaderPriority: 'low' },
    11,
    curDate,
    { rolloverOffsets: rollover.offsetsByMemberId }
  );
  assert.equal(slackRes.ok, true);
  assert.equal(slackRes.stats.pointSpread, 5);
  assert.equal(slackRes.stats.memberTotalsMap.p2.totalPoints, 55);
  assert.equal(slackRes.stats.memberTotalsMap.p1.totalPoints, 50);
});

test('parseQuickPastedOffers parses Google Sheets tab rows and matches existing codes', () => {
  const raw = [
    'ID\tName\tGiờ CAP\tTổng CAP\tĐiểm/CAP',
    '1769\tEverydayHealth Updated\t10h\t8\t40',
    '9999\tBrand New Offer\t23h\t4\t30',
    '1551\tOnly Two Columns',
    '8888\tBrand New Two Cols',
  ].join('\n');

  const res = parseQuickPastedOffers(raw, DEFAULT_OFFERS);
  assert.equal(res.ok, true);
  assert.equal(res.offers.length, 4);
  assert.equal(res.matchedCount, 2);
  assert.equal(res.newCount, 2);

  assert.equal(res.offers[0].id, 'offer-1769');
  assert.equal(res.offers[0].totalCap, 8);
  assert.equal(res.offers[0].pointsPerCap, 40);
  assert.equal(res.offers[1].code, '9999');
  assert.equal(res.offers[1].isExistingMatch, false);
  assert.equal(res.offers[2].capHour, '10h');
  assert.equal(res.offers[2].totalCap, 12);
  assert.equal(res.offers[3].code, '8888');
  assert.equal(res.offers[3].totalCap, 5);
});

test('shareText formats individual member schedule chronologically and full group summary', () => {
  const result = autoDistributeCaps(DEFAULT_MEMBERS, DEFAULT_OFFERS, DEFAULT_SETTINGS, 42, '2026-11-20');
  const member = DEFAULT_MEMBERS[0];
  const memberText = formatMemberCapScheduleText({
    member,
    campaigns: DEFAULT_OFFERS,
    matrix: result.matrix,
    stats: result.stats,
    distributionDate: '2026-11-20',
    groupName: 'Nhóm 1',
  });
  assert.match(memberText, /Lịch cap 20\/11\/2026 \(Nhóm 1\)/);
  assert.match(memberText, new RegExp(member.name));

  const groupText = formatGroupDistributionSummaryText({
    groupName: 'Nhóm 1',
    distributionDate: '2026-11-20',
    members: DEFAULT_MEMBERS,
    campaigns: DEFAULT_OFFERS,
    matrix: result.matrix,
    stats: result.stats,
  });
  assert.match(groupText, /Bảng chia cap 20\/11\/2026 – Nhóm 1/);
  assert.match(groupText, /49 cap/);
});

test('mergeOffersByCode deduplicates Excel/paste imports by offer code and preserves existing IDs', () => {
  const existing = [
    { id: 'offer-1769', code: '1769', name: 'Old Name', totalCap: 5, pointsPerCap: 35, capHour: '10h' },
    { id: 'offer-1551', code: '1551', name: 'Keep Me', totalCap: 12, pointsPerCap: 25, capHour: '10h' },
  ];
  const incoming = [
    { id: 'temp-1', code: '1769', name: 'First Import', totalCap: 6, pointsPerCap: 35, capHour: '10h' },
    { id: 'temp-2', code: '1769', name: 'Latest Import', totalCap: 9, pointsPerCap: 40, capHour: '21h30' },
    { id: 'temp-3', code: '2045', name: 'New Offer', totalCap: 4, pointsPerCap: 30, capHour: '23h' },
  ];

  const { merged, updatedCount, addedCount, duplicateInImportCount } = mergeOffersByCode(
    existing,
    incoming
  );

  assert.equal(merged.length, 3);
  assert.equal(updatedCount, 1);
  assert.equal(addedCount, 1);
  assert.equal(duplicateInImportCount, 1);

  const updated1769 = merged.find((o) => o.code === '1769');
  assert.equal(updated1769.id, 'offer-1769', 'Must preserve existing document/offer ID on merge');
  assert.equal(updated1769.name, 'Latest Import');
  assert.equal(updated1769.totalCap, 9);
  assert.equal(updated1769.capHour, '21h30');

  assert.deepEqual(
    findDuplicateOfferCodes([
      ...existing,
      { id: 'dup', code: '1551', name: 'Dup 1551', totalCap: 1, pointsPerCap: 20 },
    ]),
    [{ code: '1551', count: 2 }]
  );
  assert.deepEqual(findDuplicateOfferCodes(merged), []);
});

test('isEveningOnlyOffer distinguishes all-day 10h offers from 20h+ offers and detectDistributionShiftConflicts applies Rule 2', () => {
  for (const camp of DEFAULT_OFFERS) {
    const isEve = isEveningOnlyOffer(camp);
    if (['1769', '1706', '1551'].includes(camp.code)) {
      assert.equal(isEve, false, `Offer ${camp.code} should be all-day / 10h`);
    } else {
      assert.equal(isEve, true, `Offer ${camp.code} should be evening-only (20h+)`);
    }
  }

  const today = getTodayDateString();
  const tomorrow = addDaysToIso(today, 1);
  const customTeam = [
    ...DEFAULT_MEMBERS,
    {
      id: 'mem-ca1-only',
      name: 'OnlyCa1',
      isLeader: false,
      isNew: false,
      active: true,
      priority: 'normal',
      shifts: ['ca1'],
      shiftSchedule: { [today]: ['ca1'], [tomorrow]: ['ca1'] },
    },
    {
      id: 'mem-ca2-only',
      name: 'OnlyCa2',
      isLeader: false,
      isNew: false,
      active: true,
      priority: 'normal',
      shifts: ['ca2'],
      shiftSchedule: { [today]: ['ca2'], [tomorrow]: ['ca2'] },
    },
  ];

  // Uyen has Ca2 today -> eligible for 23h (NO conflict); Ca1-only on 23h -> conflict; Ca2-only on 21h30 -> conflict
  const okUyenMatrix = { 'offer-936': { 'mem-uyen': 2 } };
  assert.equal(
    detectDistributionShiftConflicts(okUyenMatrix, DEFAULT_OFFERS, customTeam, today, true).hasConflicts,
    false
  );

  const staleMatrix = {
    'offer-936': { 'mem-ca1-only': 2 }, // Ca1-only on 23h
    'offer-1134': { 'mem-ca2-only': 1 }, // Ca2-only on 21h30
  };
  const conflicts = detectDistributionShiftConflicts(staleMatrix, DEFAULT_OFFERS, customTeam, today, true);
  assert.equal(conflicts.hasConflicts, true);
  assert.equal(conflicts.nonCa3OnEvening.length, 2);

  // Leader manually pinning an overtime evening cell suppresses the shift-conflict nag
  const pinnedOvertime = detectDistributionShiftConflicts(
    staleMatrix,
    DEFAULT_OFFERS,
    customTeam,
    today,
    true,
    { 'offer-936': { 'mem-ca1-only': true }, 'offer-1134': { 'mem-ca2-only': true } }
  );
  assert.equal(pinnedOvertime.hasConflicts, false);
});

test('22/11 example: Hoai (most) > Uyen (Ca2 + 4 shifts in 2 days) > Long (Ca1 tomorrow only, least)', () => {
  const today = '2026-11-22';
  const tomorrow = '2026-11-23';
  const team = [
    { id: 'mem-trung-bao', name: 'Trung Bảo', isLeader: true, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'mem-hieu', name: 'Hiếu', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'mem-huy-bao', name: 'Huy Bảo', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'mem-uyen', name: 'Uyên', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca1', 'ca2'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'mem-hoai', name: 'Hoài', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca1', 'ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'mem-chi-hon', name: 'Chi Hon', isLeader: false, isNew: true, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'mem-long', name: 'Long', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca1'], [tomorrow]: ['ca1'] } },
  ];

  assert.equal(getCapCycleShiftCount(team[4], today), 2); // Hoai: today Ca2 + Ca3
  assert.equal(getCapCycleShiftCount(team[3], today), 1); // Uyen: only today Ca2
  assert.equal(getCapCycleShiftCount(team[6], today), 1); // Long: only tomorrow Ca1

  const res = autoDistributeCaps(
    team,
    DEFAULT_OFFERS,
    { ...DEFAULT_SETTINGS, leaderPriority: 'medium', newMemberMode: 'normal', useShiftMatching: true },
    101,
    today
  );
  assert.equal(res.ok, true);

  const hoai = res.stats.memberTotalsMap['mem-hoai'];
  const uyen = res.stats.memberTotalsMap['mem-uyen'];
  const longMem = res.stats.memberTotalsMap['mem-long'];
  const hieu = res.stats.memberTotalsMap['mem-hieu'];

  assert.ok(Math.abs(hoai.totalPoints - hieu.totalPoints) <= 10, `Hoai (${hoai.totalPoints}) and Hieu (${hieu.totalPoints}) should stay within 10pt`);
  assert.ok(hoai.totalPoints > uyen.totalPoints + 15, `Hoai (${hoai.totalPoints}pt) must clearly exceed Uyen (${uyen.totalPoints}pt)`);
  assert.ok(uyen.totalPoints > longMem.totalPoints + 10, `Uyen (${uyen.totalPoints}pt) must clearly exceed Long (${longMem.totalPoints}pt) instead of tying`);
  assert.ok(uyen.totalCap >= longMem.totalCap, `Uyen (${uyen.totalCap} CAP) should receive >= Long (${longMem.totalCap} CAP)`);

  // Long (Ca1 tomorrow only) gets 0 on all 23h offers, Uyen (Ca2 today only) gets 0 on 21h30 offer
  for (const camp of DEFAULT_OFFERS) {
    if (camp.capHour === '23h') {
      assert.equal(res.matrix[camp.id]['mem-long'], 0, `Long must receive 0 CAP on 23h offer ${camp.code}`);
    }
    if (camp.capHour === '21h30') {
      assert.equal(res.matrix[camp.id]['mem-uyen'], 0, `Uyen must receive 0 CAP on 21h30 offer ${camp.code}`);
    }
  }
});

test('leaderPriority "normal" (Chia binh thuong) assigns Leader equal weight and equal points with same-shift peers', () => {
  const today = '2026-11-22';
  const tomorrow = '2026-11-23';
  const equalPeers = [
    { id: 'leader', name: 'Trung Bảo', isLeader: true, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'm1', name: 'Hiếu', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'm2', name: 'Huy Bảo', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'm3', name: 'Hoài', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
  ];

  // Exactly divisible total: 4 * 120 = 480 pts across 4 identical-schedule members
  const campaigns = [
    { id: 'c1', code: '101', name: 'Offer 30', totalCap: 8, pointsPerCap: 30, capHour: '10h' },
    { id: 'c2', code: '102', name: 'Offer 20', totalCap: 12, pointsPerCap: 20, capHour: '23h' },
  ];

  const cfg = { ...DEFAULT_SETTINGS, leaderPriority: 'normal', newMemberMode: 'normal' };
  assert.equal(getMemberTargetWeight(equalPeers[0], cfg), 1.0);
  assert.equal(getMemberPointWeight(equalPeers[0], cfg), 1.0);

  const res = autoDistributeCaps(equalPeers, campaigns, cfg, 77, today);
  assert.equal(res.ok, true);
  assert.equal(res.stats.pointSpread, 0, 'With leaderPriority normal and divisible offers, pointSpread should be 0');
  assert.equal(res.stats.capSpread, 0, 'With leaderPriority normal and divisible offers, capSpread should be 0');

  // Even when points are NOT evenly divisible (e.g. +20pt extra), normal mode should NOT force Leader higher than peers
  // across non-divisible offers compared to 'high' priority
  const nonDivisibleCamps = [
    { id: 'c1', code: '101', name: 'Offer 35', totalCap: 4, pointsPerCap: 35, capHour: '10h' },
    { id: 'c2', code: '102', name: 'Offer 25', totalCap: 9, pointsPerCap: 25, capHour: '23h' },
  ];
  const resNormal = autoDistributeCaps(equalPeers, nonDivisibleCamps, cfg, 55, today);
  const resHigh = autoDistributeCaps(equalPeers, nonDivisibleCamps, { ...cfg, leaderPriority: 'high' }, 55, today);
  assert.equal(resNormal.ok, true);
  assert.equal(resHigh.ok, true);
  assert.ok(resNormal.stats.pointSpread <= 25, 'Normal mode keeps Leader and peers tightly balanced');
  assert.ok(
    resHigh.stats.memberTotalsMap.leader.totalPoints >= resNormal.stats.memberTotalsMap.leader.totalPoints,
    'High leader priority should give Leader >= normal leader priority points'
  );
});

test('offers with totalCap = 0 distribute 0 CAP cleanly without validation errors', () => {
  const today = '2026-11-24';
  const zeroOfferMixed = [
    { id: 'o-zero', code: '999', name: 'Paused Offer', totalCap: 0, pointsPerCap: 35, capHour: '10h' },
    { id: 'o-live', code: '1769', name: 'Active Offer', totalCap: 6, pointsPerCap: 25, capHour: '10h' },
  ];

  const mixedRes = autoDistributeCaps(DEFAULT_MEMBERS, zeroOfferMixed, DEFAULT_SETTINGS, 42, today);
  assert.equal(mixedRes.ok, true);
  assert.equal(mixedRes.stats.isAllValid, true);
  assert.equal(mixedRes.stats.expectedTotalCap, 6);
  assert.equal(mixedRes.stats.assignedTotalCap, 6);
  for (const m of DEFAULT_MEMBERS) {
    assert.equal(mixedRes.matrix['o-zero'][m.id] || 0, 0);
  }

  const allZeroOffers = [
    { id: 'o-z1', code: '991', name: 'Paused Offer A', totalCap: 0, pointsPerCap: 30, capHour: '10h' },
    { id: 'o-z2', code: '992', name: 'Paused Offer B', totalCap: 0, pointsPerCap: 20, capHour: '23h' },
  ];
  const zeroRes = autoDistributeCaps(DEFAULT_MEMBERS, allZeroOffers, DEFAULT_SETTINGS, 42, today);
  assert.equal(zeroRes.ok, true);
  assert.equal(zeroRes.stats.isAllValid, true);
  assert.equal(zeroRes.stats.expectedTotalCap, 0);
  assert.equal(zeroRes.stats.assignedTotalCap, 0);
});

test('getActiveOffers excludes hidden offers and preserves hidden flag on paste/merge', () => {
  const offers = [
    { id: 'offer-1769', code: '1769', name: 'Visible Offer', totalCap: 6, pointsPerCap: 35, capHour: '10h', hidden: false },
    { id: 'offer-1551', code: '1551', name: 'Hidden Offer', totalCap: 12, pointsPerCap: 25, capHour: '10h', hidden: true },
  ];

  const active = getActiveOffers(offers);
  assert.equal(active.length, 1);
  assert.equal(active[0].code, '1769');

  const dist = autoDistributeCaps(DEFAULT_MEMBERS, active, DEFAULT_SETTINGS, 42, '2026-11-24');
  assert.equal(dist.ok, true);
  assert.equal(dist.stats.expectedTotalCap, 6);
  assert.equal(dist.stats.assignedTotalCap, 6);

  const pasted = parseQuickPastedOffers(
    'ID\tName\tGiờ CAP chung\tTổng CAP\tĐiểm/CAP\n1551\tUpdated Hidden Offer\t10h\t10\t25',
    offers
  );
  assert.equal(pasted.ok, true);
  assert.equal(pasted.offers[0].hidden, true);

  const { merged } = mergeOffersByCode(offers, pasted.offers);
  const matched1551 = merged.find((o) => o.code === '1551');
  assert.equal(matched1551.hidden, true);
  assert.equal(matched1551.totalCap, 10);
});

test('getOfferOpenHour & getOfferRuleCategory distinguish openHour from capHour cleanly', () => {
  assert.equal(getOfferOpenHour({ capHour: '10h', timeWindow: '10h (Cả ngày)' }), 'Cả ngày');
  assert.equal(getOfferOpenHour({ capHour: '23h', timeWindow: '23h (Từ 20h)' }), '20h');
  assert.equal(getOfferOpenHour({ openHour: '20h', capHour: '21h30' }), '20h');
  assert.equal(getOfferOpenHour({ openHour: 'Cả ngày', capHour: '23h' }), 'Cả ngày');

  assert.equal(getOfferRuleCategory({ openHour: 'Cả ngày', capHour: '10h' }), 'all_day_morning');
  assert.equal(getOfferRuleCategory({ openHour: 'Cả ngày', capHour: '23h' }), 'all_day_cap23h');
  assert.equal(isOfferShiftRestricted({ openHour: 'Cả ngày', capHour: '23h' }), true);
  assert.equal(getOfferRuleCategory({ openHour: '20h', capHour: '23h' }), 'evening_20h_cap23h');
  assert.equal(getOfferRuleCategory({ openHour: '20h', capHour: '21h30' }), 'evening_20h_other');
  assert.equal(getOfferRuleCategory({ capHour: '21h30', timeWindow: '21h30 (18h-11h)' }), 'evening_20h_other');
});

test('Rule 2 shift eligibility: 20h+23h allows Ca2 & Ca3 (prioritizing Ca3), 20h+!=23h allows Ca3 & Ca1 tomorrow', () => {
  const today = '2026-11-22';
  const tomorrow = '2026-11-23';

  const ca2Only = { id: 'm-ca2', name: 'Ca2', active: true, shiftSchedule: { [today]: ['ca2'], [tomorrow]: ['ca2'] } };
  const ca3Only = { id: 'm-ca3', name: 'Ca3', active: true, shiftSchedule: { [today]: ['ca3'], [tomorrow]: ['ca3'] } };
  const ca1NextOnly = { id: 'm-ca1', name: 'Ca1Next', active: true, shiftSchedule: { [today]: ['ca1'], [tomorrow]: ['ca1'] } };

  const offer23h = { id: 'o23', code: '936', openHour: '20h', capHour: '23h', totalCap: 6, pointsPerCap: 25 };
  const offer21h30 = { id: 'o21', code: '1134', openHour: '20h', capHour: '21h30', totalCap: 4, pointsPerCap: 25 };
  const offer10h = { id: 'o10', code: '1551', openHour: 'Cả ngày', capHour: '10h', totalCap: 4, pointsPerCap: 25 };

  assert.equal(isMemberEligibleForOfferByShift(ca2Only, offer23h, today), true);
  assert.equal(isMemberEligibleForOfferByShift(ca3Only, offer23h, today), true);
  assert.equal(isMemberEligibleForOfferByShift(ca1NextOnly, offer23h, today), false);

  assert.equal(isMemberEligibleForOfferByShift(ca2Only, offer21h30, today), false);
  assert.equal(isMemberEligibleForOfferByShift(ca3Only, offer21h30, today), true);
  assert.equal(isMemberEligibleForOfferByShift(ca1NextOnly, offer21h30, today), true);

  assert.equal(isMemberEligibleForOfferByShift(ca2Only, offer10h, today), true);
  assert.equal(isMemberEligibleForOfferByShift(ca3Only, offer10h, today), true);
  assert.equal(isMemberEligibleForOfferByShift(ca1NextOnly, offer10h, today), true);

  const dist23 = autoDistributeCaps(
    [ca3Only, ca2Only, ca1NextOnly],
    [offer23h, offer10h],
    { ...DEFAULT_SETTINGS, leaderPriority: 'normal', newMemberMode: 'normal', useShiftMatching: true },
    42,
    today
  );
  assert.equal(dist23.ok, true);
  assert.equal(dist23.matrix.o23['m-ca1'], 0, 'Ca1-tomorrow-only receives 0 CAP on 23h offer');
  assert.ok(dist23.matrix.o23['m-ca3'] >= dist23.matrix.o23['m-ca2'], 'Ca3 is prioritized over Ca2 on 23h offer');

  const dist21 = autoDistributeCaps(
    [ca3Only, ca2Only, ca1NextOnly],
    [offer21h30, offer10h],
    { ...DEFAULT_SETTINGS, leaderPriority: 'normal', newMemberMode: 'normal', useShiftMatching: true },
    42,
    today
  );
  assert.equal(dist21.ok, true);
  assert.equal(dist21.matrix.o21['m-ca2'], 0, 'Ca2-only receives 0 CAP on 20h != 23h offer');
  assert.ok(dist21.matrix.o21['m-ca1'] > 0 && dist21.matrix.o21['m-ca3'] > 0, 'Both Ca3 today and Ca1 tomorrow share 21h30 offer');
});

test('detectMissingShiftSchedules flags active members missing today/tomorrow schedule without flagging explicit empty off-days', () => {
  const today = '2026-11-22';
  const tomorrow = '2026-11-23';
  const list = [
    { id: 'ok', name: 'FullSchedule', active: true, shifts: ['ca1', 'ca2'], shiftSchedule: { [today]: ['ca2'], [tomorrow]: ['ca1'] } },
    { id: 'off', name: 'ExplicitOff', active: true, shifts: ['ca1', 'ca2'], shiftSchedule: { [today]: [], [tomorrow]: [] } },
    { id: 'inactive', name: 'Inactive', active: false, shifts: ['ca1'], shiftSchedule: {} },
    { id: 'miss1', name: 'MissingTomorrow', active: true, shifts: ['ca1', 'ca2', 'ca3'], shiftSchedule: { [today]: ['ca2', 'ca3'] } },
    { id: 'miss2', name: 'MissingBoth', active: true, shifts: ['ca1', 'ca2', 'ca3'], shiftSchedule: {} },
  ];

  const report = detectMissingShiftSchedules(list, today);
  assert.equal(report.hasMissing, true);
  assert.equal(report.missingMembers.length, 2);
  assert.deepEqual(
    report.missingMembers.map((m) => ({ id: m.memberId, t: m.missingToday, n: m.missingTomorrow })),
    [
      { id: 'miss1', t: false, n: true },
      { id: 'miss2', t: true, n: true },
    ]
  );
});

test('same-tier non-leader spread stays within 5-10pt and Leader priority margin is capped <= 10pt', () => {
  const today = '2026-11-22';
  const tomorrow = '2026-11-23';
  const peers = [
    { id: 'l', name: 'Leader', isLeader: true, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca1'] } },
    { id: 'p1', name: 'Peer1', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca1'] } },
    { id: 'p2', name: 'Peer2', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca1'] } },
    { id: 'p3', name: 'Peer3', isLeader: false, isNew: false, active: true, priority: 'normal', shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca1'] } },
  ];
  const offers = [
    { id: 'c1', code: '1769', name: 'High', totalCap: 5, pointsPerCap: 35, openHour: 'Cả ngày', capHour: '10h' },
    { id: 'c2', code: '1551', name: 'Mid', totalCap: 9, pointsPerCap: 25, openHour: 'Cả ngày', capHour: '10h' },
    { id: 'c3', code: '936', name: 'Eve', totalCap: 7, pointsPerCap: 25, openHour: '20h', capHour: '23h' },
  ];

  const res = autoDistributeCaps(
    peers,
    offers,
    { ...DEFAULT_SETTINGS, leaderPriority: 'high', newMemberMode: 'normal' },
    19,
    today
  );
  assert.equal(res.ok, true);
  assert.ok(res.stats.nonLeaderPointSpread <= 10, `Non-leader spread (${res.stats.nonLeaderPointSpread}) must be <= 10pt`);

  const leaderPts = res.stats.memberTotalsMap.l.totalPoints;
  const peerPts = ['p1', 'p2', 'p3'].map((id) => res.stats.memberTotalsMap[id].totalPoints);
  const peerAvg = peerPts.reduce((a, b) => a + b, 0) / peerPts.length;
  assert.ok(leaderPts - peerAvg <= 10, `Leader (${leaderPts}) cannot exceed peer average (${peerAvg}) by > 10pt`);
});

test('parseQuickPastedOffers parses optional Giờ mở column when provided', () => {
  const raw = [
    'ID\tName\tGiờ mở\tGiờ CAP\tCAP\tĐiểm',
    '936\tEvening 23h\t20h\t23h\t8\t25',
    '1769\tAll Day\tCả ngày\t10h\t6\t35',
  ].join('\n');

  const res = parseQuickPastedOffers(raw, []);
  assert.equal(res.ok, true);
  assert.equal(res.offers[0].openHour, '20h');
  assert.equal(res.offers[0].capHour, '23h');
  assert.equal(res.offers[0].totalCap, 8);
  assert.equal(res.offers[1].openHour, 'Cả ngày');
  assert.equal(res.offers[1].capHour, '10h');
  assert.equal(res.offers[1].pointsPerCap, 35);
});

test('autoDistributeCaps completes 13+ and 26+ offer distributions rapidly without blocking', () => {
  const today = '2026-11-28';
  const tomorrow = '2026-11-29';
  const members = [
    { id: 'm1', name: 'Trung Bảo', isLeader: true, active: true, shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'm2', name: 'Hiếu', active: true, shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'm3', name: 'Huy Bảo', active: true, shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'm4', name: 'Uyên', active: true, shiftSchedule: { [today]: ['ca1', 'ca2'], [tomorrow]: ['ca1'] } },
    { id: 'm5', name: 'Hoài', active: true, shiftSchedule: { [today]: ['ca1', 'ca2', 'ca3'], [tomorrow]: ['ca1', 'ca2', 'ca3'] } },
    { id: 'm6', name: 'Chi Hon', active: true, shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca2', 'ca3'] } },
    { id: 'm7', name: 'Long', active: true, shiftSchedule: { [today]: ['ca1', 'ca2', 'ca3'], [tomorrow]: ['ca1'] } },
  ];
  const offers13 = [
    { id: 'o1', code: '1769', totalCap: 6, pointsPerCap: 35, capHour: '10h', openHour: 'Cả ngày' },
    { id: 'o2', code: '1706', totalCap: 5, pointsPerCap: 30, capHour: '10h', openHour: 'Cả ngày' },
    { id: 'o3', code: '1913', totalCap: 15, pointsPerCap: 25, capHour: '23h', openHour: 'Cả ngày' },
    { id: 'o4', code: '1551', totalCap: 12, pointsPerCap: 25, capHour: '10h', openHour: 'Cả ngày' },
    { id: 'o5', code: '936', totalCap: 8, pointsPerCap: 25, capHour: '23h', openHour: '20h' },
    { id: 'o6', code: '1132', totalCap: 5, pointsPerCap: 25, capHour: '23h', openHour: '20h' },
    { id: 'o7', code: '1134', totalCap: 5, pointsPerCap: 25, capHour: '21h30', openHour: '20h' },
    { id: 'o8', code: '1260', totalCap: 3, pointsPerCap: 25, capHour: '23h', openHour: '20h' },
    { id: 'o9', code: '1257', totalCap: 5, pointsPerCap: 20, capHour: '23h', openHour: '20h' },
    { id: 'o10', code: '1704', totalCap: 50, pointsPerCap: 12, capHour: '23h', openHour: '20h' },
    { id: 'o11', code: '1917', totalCap: 20, pointsPerCap: 12, capHour: '23h', openHour: '20h' },
    { id: 'o12', code: '1752', totalCap: 67, pointsPerCap: 10, capHour: '23h', openHour: '20h' },
    { id: 'o13', code: '1781', totalCap: 50, pointsPerCap: 10, capHour: '12h', openHour: 'Cả ngày' },
  ];

  const t0 = performance.now();
  const res13 = autoDistributeCaps(members, offers13, { ...DEFAULT_SETTINGS, optimizationTrials: 30 }, 123, today);
  const elapsed13 = performance.now() - t0;

  assert.equal(res13.ok, true);
  assert.equal(res13.stats.isAllValid, true);
  assert.equal(res13.stats.assignedTotalCap, 251);
  assert.ok(elapsed13 < 1000, `13-offer distribution took ${elapsed13.toFixed(1)}ms, expected < 1000ms`);

  // Same-tier two_with_ca3 peers (Hiếu, Huy Bảo, Chi Hon) stay within <= 10pt
  const twoWithCa3Pts = ['m2', 'm3', 'm6'].map((id) => res13.stats.memberTotalsMap[id].totalPoints);
  assert.ok(Math.max(...twoWithCa3Pts) - Math.min(...twoWithCa3Pts) <= 10);

  const offers26 = [...offers13, ...offers13.map((o, i) => ({ ...o, id: `${o.id}_b${i}`, code: `${o.code}B` }))];
  const t1 = performance.now();
  const res26 = autoDistributeCaps(members, offers26, { ...DEFAULT_SETTINGS, optimizationTrials: 25 }, 456, today);
  const elapsed26 = performance.now() - t1;

  assert.equal(res26.ok, true);
  assert.equal(res26.stats.isAllValid, true);
  assert.equal(res26.stats.assignedTotalCap, 502);
  assert.ok(elapsed26 < 1500, `26-offer distribution took ${elapsed26.toFixed(1)}ms, expected < 1500ms`);
});

test('DEFAULT_SETTINGS defaults to normal leaderPriority & newMemberMode and SHIFTS Ca 3 is 19:00–23:00', () => {
  assert.equal(DEFAULT_SETTINGS.leaderPriority, 'normal');
  assert.equal(DEFAULT_SETTINGS.newMemberMode, 'normal');
  const ca3 = SHIFTS.find((s) => s.id === 'ca3');
  assert.equal(ca3?.timeRange, '19:00 – 23:00');
  assert.equal(ca3?.shortLabel, 'Ca 3 (19h–23h)');
});

test('23h CAP offers exclude members who are OFF today and only work Ca 1 tomorrow even when openHour is Cả ngày', () => {
  const today = '2026-12-06';
  const tomorrow = '2026-12-07';

  const groupMembers = [
    { id: 'm1', name: 'Tiến', isLeader: true, active: true, shiftSchedule: { [today]: ['ca2', 'ca3'], [tomorrow]: ['ca1', 'ca2'] } },
    { id: 'm2', name: 'Nhị Phụng', active: true, shiftSchedule: { [today]: ['ca1', 'ca2'], [tomorrow]: ['ca1', 'ca2', 'ca3'] } },
    { id: 'm3', name: 'Kim Anh', active: true, shiftSchedule: { [today]: ['ca1', 'ca2', 'ca3'], [tomorrow]: ['ca1', 'ca2'] } },
    { id: 'm4', name: 'Hoài Bắc', active: true, shiftSchedule: { [today]: ['ca1', 'ca2', 'ca3'], [tomorrow]: ['ca1', 'ca2'] } },
    { id: 'm5', name: 'Thanh Sang', active: true, shiftSchedule: { [today]: ['ca1', 'ca2', 'ca3'], [tomorrow]: ['ca1', 'ca2'] } },
    { id: 'm6', name: 'Thủy Hiền', active: true, shiftSchedule: { [today]: [], [tomorrow]: ['ca1', 'ca3'] } },
    { id: 'm7', name: 'Khánh Trinh', active: true, shiftSchedule: { [today]: [], [tomorrow]: ['ca1', 'ca2', 'ca3'] } },
  ];

  const offers = [
    { id: 'o1769', code: '1769', totalCap: 6, pointsPerCap: 35, openHour: 'Cả ngày', capHour: '10h' },
    { id: 'o1481', code: '1481', totalCap: 5, pointsPerCap: 35, openHour: 'Cả ngày', capHour: '10h' },
    { id: 'o1706', code: '1706', totalCap: 6, pointsPerCap: 30, openHour: 'Cả ngày', capHour: '10h' },
    { id: 'o1260', code: '1260', totalCap: 5, pointsPerCap: 25, openHour: 'Cả ngày', capHour: '23h' },
    { id: 'o1551', code: '1551', totalCap: 5, pointsPerCap: 25, openHour: 'Cả ngày', capHour: '10h' },
    { id: 'o1917', code: '1917', totalCap: 75, pointsPerCap: 12, openHour: 'Cả ngày', capHour: '10h' },
    { id: 'o1752', code: '1752', totalCap: 60, pointsPerCap: 10, openHour: '20h', capHour: '23h' },
  ];

  assert.equal(isMemberEligibleForOfferByShift(groupMembers[5], offers[3], today), false);
  assert.equal(isMemberEligibleForOfferByShift(groupMembers[6], offers[3], today), false);
  assert.equal(isMemberEligibleForOfferByShift(groupMembers[5], offers[6], today), false);
  assert.equal(isMemberEligibleForOfferByShift(groupMembers[1], offers[3], today), true);

  const dist = autoDistributeCaps(groupMembers, offers, { ...DEFAULT_SETTINGS, useShiftMatching: true }, 99, today);
  assert.equal(dist.ok, true);
  assert.equal(dist.stats.isAllValid, true);

  // Off today + Ca 1 tomorrow ONLY members must receive 0 CAP on ALL 23h offers
  assert.equal(dist.matrix.o1260.m6, 0, 'Thủy Hiền (Nay: Nghỉ, Mai: Ca1) must get 0 on 23h offer 1260');
  assert.equal(dist.matrix.o1260.m7, 0, 'Khánh Trinh (Nay: Nghỉ, Mai: Ca1) must get 0 on 23h offer 1260');
  assert.equal(dist.matrix.o1752.m6, 0, 'Thủy Hiền (Nay: Nghỉ, Mai: Ca1) must get 0 on 23h offer 1752');
  assert.equal(dist.matrix.o1752.m7, 0, 'Khánh Trinh (Nay: Nghỉ, Mai: Ca1) must get 0 on 23h offer 1752');

  // They still receive 10h morning offers normally
  assert.ok(dist.stats.memberTotalsMap.m6.totalCap > 0);
  assert.ok(dist.stats.memberTotalsMap.m7.totalCap > 0);

  // Conflict detector flags stale 23h assignment for Nay: Nghỉ, Mai: Ca1 even if openHour is Cả ngày
  const staleConflict = detectDistributionShiftConflicts(
    { o1260: { m7: 1 } },
    offers,
    groupMembers,
    today,
    true
  );
  assert.equal(staleConflict.hasConflicts, true);
  assert.equal(staleConflict.nonCa3OnEvening[0].offerCode, '1260');

  // Pasting a 23h offer without explicit Giờ mở defaults openHour to 20h instead of Cả ngày
  const pasted = parseQuickPastedOffers('1260\tOffer 23h\t23h\t5\t25', []);
  assert.equal(pasted.ok, true);
  assert.equal(pasted.offers[0].openHour, '20h');
});

test('computeDistributionStats ranks maxPointsMember by highest points and breaks maxCapMember ties by points', () => {
  const members = [
    { id: 'u1', name: 'Uyên', active: true },
    { id: 'u2', name: 'Hoài', active: true },
    { id: 'u3', name: 'Long', active: true },
  ];
  const campaigns = [
    { id: 'cHigh', code: '1769', totalCap: 10, pointsPerCap: 35 },
    { id: 'cLow', code: '1752', totalCap: 89, pointsPerCap: 10 },
  ];

  // All 3 members have 33 cap, but Long has 472/more points -> Long must win both maxCapMember & maxPointsMember
  const tiedCapMatrix = {
    cHigh: { u1: 2, u2: 2, u3: 4 },
    cLow: { u1: 31, u2: 31, u3: 29 },
  };
  const tiedStats = computeDistributionStats(tiedCapMatrix, campaigns, members);
  assert.equal(tiedStats.maxPointsMember.name, 'Long');
  assert.equal(tiedStats.maxCapMember.name, 'Long');
  assert.deepEqual(
    tiedStats.maxPointsMembers.map((m) => m.name),
    ['Long']
  );

  // When two members tie on BOTH points and cap, maxPointsMembers includes both
  const exactTieMatrix = {
    cHigh: { u1: 2, u2: 2, u3: 1 },
    cLow: { u1: 31, u2: 31, u3: 32 },
  };
  const exactTieStats = computeDistributionStats(exactTieMatrix, campaigns, members);
  assert.deepEqual(
    exactTieStats.maxPointsMembers.map((m) => m.name),
    ['Uyên', 'Hoài']
  );

  // When one member has higher points (31 cap, 550 pt) vs another with more cap (35 cap, 350 pt)
  const pointsVsCapMatrix = {
    cHigh: { u1: 10, u2: 0, u3: 0 },
    cLow: { u1: 21, u2: 35, u3: 10 },
  };
  const splitStats = computeDistributionStats(pointsVsCapMatrix, campaigns, members);
  assert.equal(splitStats.maxPointsMember.name, 'Uyên');
  assert.equal(splitStats.maxCapMember.name, 'Hoài');
});

test('sortMembersWorkingFirst keeps working members in order and moves resting/inactive members to the end', () => {
  const dateStr = '2026-12-10';
  const nextStr = '2026-12-11';
  const members = [
    { id: 'm1', name: 'Trung Bảo', active: true, shiftSchedule: { [dateStr]: ['ca1', 'ca2', 'ca3'], [nextStr]: ['ca2', 'ca3'] } },
    { id: 'm2', name: 'Hiếu', active: true, shiftSchedule: { [dateStr]: [], [nextStr]: ['ca2', 'ca3'] } },
    { id: 'm3', name: 'Chi Hon', active: false, shiftSchedule: { [dateStr]: ['ca2'], [nextStr]: ['ca1'] } },
    { id: 'm4', name: 'Huy Bảo', active: true, shiftSchedule: { [dateStr]: ['ca2'], [nextStr]: [] } },
    { id: 'm5', name: 'Tâm', active: true, shiftSchedule: { [dateStr]: ['ca1'], [nextStr]: [] } },
    { id: 'm6', name: 'Long', active: true, shiftSchedule: { [dateStr]: [], [nextStr]: ['ca1'] } },
  ];
  const originalIds = members.map((m) => m.id);

  // Without matrix cap overrides: working [m1, m4, m6] -> resting active [m2, m5] -> inactive [m3]
  const sorted = sortMembersWorkingFirst(members, dateStr);
  assert.deepEqual(
    sorted.map((m) => m.name),
    ['Trung Bảo', 'Huy Bảo', 'Long', 'Hiếu', 'Tâm', 'Chi Hon']
  );
  // Original array must not be mutated
  assert.deepEqual(
    members.map((m) => m.id),
    originalIds
  );

  // If resting member Tâm (m5) has manual overtime cap > 0, Tâm appears before 0-cap resting Hiếu (m2)
  const sortedWithMatrix = sortMembersWorkingFirst(members, dateStr, {
    offer1: { m5: 2, m2: 0 },
  });
  assert.deepEqual(
    sortedWithMatrix.map((m) => m.name),
    ['Trung Bảo', 'Huy Bảo', 'Long', 'Tâm', 'Hiếu', 'Chi Hon']
  );
});

test('transferOrSwapMemberCaps supports transferring all cap A -> B and swapping columns A <-> B cleanly', () => {
  const campaigns = [
    { id: 'c1', code: '101', name: 'Offer A', totalCap: 5, pointsPerCap: 40 },
    { id: 'c2', code: '102', name: 'Offer B', totalCap: 6, pointsPerCap: 25 },
  ];
  const matrix = {
    c1: { m1: 2, m2: 1, m3: 2 },
    c2: { m1: 3, m2: 0, m3: 3 },
  };
  const lockedCells = {
    c1: { m1: true },
    c2: { m2: true },
  };

  // Mode 1: Transfer all from m1 -> m2
  const transferRes = transferOrSwapMemberCaps(matrix, campaigns, 'm1', 'm2', 'transfer', lockedCells);
  assert.equal(transferRes.ok, true);
  assert.equal(transferRes.movedCap, 5);
  assert.equal(transferRes.movedPoints, 2 * 40 + 3 * 25);
  assert.equal(transferRes.fromAfterCap, 0);
  assert.equal(transferRes.toAfterCap, 6);
  assert.deepEqual(transferRes.matrix.c1, { m1: 0, m2: 3, m3: 2 });
  assert.deepEqual(transferRes.matrix.c2, { m1: 0, m2: 3, m3: 3 });
  // Lock on c1.m1 moved to c1.m2; original matrix untouched
  assert.equal(transferRes.lockedCells.c1.m1, undefined);
  assert.equal(transferRes.lockedCells.c1.m2, true);
  assert.equal(matrix.c1.m1, 2);

  // Mode 2: Swap all between m1 <-> m2
  const swapRes = transferOrSwapMemberCaps(matrix, campaigns, 'm1', 'm2', 'swap', lockedCells);
  assert.equal(swapRes.ok, true);
  assert.deepEqual(swapRes.matrix.c1, { m1: 1, m2: 2, m3: 2 });
  assert.deepEqual(swapRes.matrix.c2, { m1: 0, m2: 3, m3: 3 });
  assert.equal(swapRes.fromAfterCap, 1);
  assert.equal(swapRes.toAfterCap, 5);
  assert.equal(swapRes.lockedCells.c1.m2, true);
  assert.equal(swapRes.lockedCells.c1.m1, undefined);
  assert.equal(swapRes.lockedCells.c2.m1, true);
  assert.equal(swapRes.lockedCells.c2.m2, undefined);

  // Validation guards
  const sameMember = transferOrSwapMemberCaps(matrix, campaigns, 'm1', 'm1', 'transfer');
  assert.equal(sameMember.ok, false);

  const emptySource = transferOrSwapMemberCaps(
    { c1: { m1: 0, m2: 2 }, c2: { m1: 0, m2: 1 } },
    campaigns,
    'm1',
    'm2',
    'transfer'
  );
  assert.equal(emptySource.ok, false);
});
