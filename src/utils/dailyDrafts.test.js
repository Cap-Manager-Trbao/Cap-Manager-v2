import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyQuickDailyOfferSelection,
  buildQuickDailyOfferList,
  resolveDateDistributionState,
  sanitizeDailyDraftsMap,
  sanitizeLockedCells,
  syncCatalogFromDailySelection,
  syncDateDraftFromCatalog,
  updateDailyDraftSingleDate,
} from './dailyDrafts.js';

const MEMBERS = [
  { id: 'm1', name: 'An', active: true, isLeader: true, isNew: false, shifts: ['ca1', 'ca2', 'ca3'] },
  { id: 'm2', name: 'Binh', active: true, isLeader: false, isNew: false, shifts: ['ca1', 'ca2', 'ca3'] },
];

const RED = {
  id: 'off-red',
  code: 'RED',
  name: 'Red Arrow',
  totalCap: 10,
  pointsPerCap: 40,
  capHour: '10h',
  openHour: '10h',
  hidden: false,
};

const GREEN = {
  id: 'off-green',
  code: 'GRN',
  name: 'Green Leaf',
  totalCap: 8,
  pointsPerCap: 30,
  capHour: '23h',
  openHour: '20h',
  hidden: true,
};

const BLUE = {
  id: 'off-blue',
  code: 'BLU',
  name: 'Blue Sky',
  totalCap: 6,
  pointsPerCap: 25,
  capHour: '10h',
  openHour: '10h',
  hidden: false,
};

test('resolveDateDistributionState isolates saved history on 30/11 when catalog changes for 01/12', () => {
  const history = [
    {
      id: 'h1',
      date: '2026-11-30',
      savedAt: '2026-11-30T10:00:00.000Z',
      campaigns: [RED, BLUE],
      matrix: {
        'off-red': { m1: 5, m2: 5 },
        'off-blue': { m1: 3, m2: 3 },
      },
    },
  ];

  // Leader toggles RED off and turns GREEN on in Quản lý offer for tomorrow (01/12)
  const tomorrowCatalog = [
    { ...RED, hidden: true },
    { ...GREEN, hidden: false },
    BLUE,
  ];

  const tomorrowState = resolveDateDistributionState({
    dateStr: '2026-12-01',
    todayStr: '2026-11-30',
    dailyDrafts: {},
    history,
    masterCampaigns: tomorrowCatalog,
    members: MEMBERS,
    legacyMatrix: {},
  });

  assert.equal(tomorrowState.source, 'catalog');
  assert.deepEqual(
    tomorrowState.campaigns.map((c) => c.code),
    ['GRN', 'BLU']
  );

  // Returning back to 30/11 still restores RED + BLUE and its saved matrix!
  const todayState = resolveDateDistributionState({
    dateStr: '2026-11-30',
    todayStr: '2026-11-30',
    dailyDrafts: {},
    history,
    masterCampaigns: tomorrowCatalog,
    members: MEMBERS,
    legacyMatrix: {},
  });

  assert.equal(todayState.source, 'history');
  assert.deepEqual(
    todayState.campaigns.map((c) => c.code),
    ['RED', 'BLU']
  );
  assert.deepEqual(todayState.matrix['off-red'], { m1: 5, m2: 5 });
});

test('resolveDateDistributionState prefers per-date draft over history and catalog', () => {
  const history = [
    {
      id: 'h1',
      date: '2026-11-30',
      savedAt: '2026-11-30T10:00:00.000Z',
      campaigns: [RED],
      matrix: { 'off-red': { m1: 4, m2: 6 } },
    },
  ];
  const dailyDrafts = {
    '2026-12-01': {
      campaigns: [{ ...GREEN, hidden: false, totalCap: 12 }],
      matrix: { 'off-green': { m1: 6, m2: 6 } },
      updatedAt: '2026-11-30T11:00:00.000Z',
    },
  };

  const state = resolveDateDistributionState({
    dateStr: '2026-12-01',
    todayStr: '2026-11-30',
    dailyDrafts,
    history,
    masterCampaigns: [RED, GREEN, BLUE],
    members: MEMBERS,
  });

  assert.equal(state.source, 'draft');
  assert.equal(state.campaigns.length, 1);
  assert.equal(state.campaigns[0].code, 'GRN');
  assert.equal(state.campaigns[0].totalCap, 12);
  assert.deepEqual(state.matrix['off-green'], { m1: 6, m2: 6 });
});

test('buildQuickDailyOfferList & applyQuickDailyOfferSelection change offers only for selected date and preserve matrix', () => {
  const masterCatalog = [RED, GREEN, BLUE];
  const currentDateCampaigns = [RED, BLUE];
  const currentDateMatrix = {
    'off-red': { m1: 5, m2: 5 },
    'off-blue': { m1: 3, m2: 3 },
  };

  const list = buildQuickDailyOfferList(masterCatalog, currentDateCampaigns);
  assert.equal(list.length, 3);
  assert.equal(list.find((x) => x.id === 'off-red').checked, true);
  assert.equal(list.find((x) => x.id === 'off-green').checked, false);
  assert.equal(list.find((x) => x.id === 'off-blue').checked, true);

  // User unchecks RED, keeps BLUE with updated totalCap=10, checks GREEN with totalCap=4
  const selectionItems = list.map((item) => {
    if (item.id === 'off-red') return { ...item, checked: false };
    if (item.id === 'off-green') return { ...item, checked: true, totalCap: 4 };
    if (item.id === 'off-blue') return { ...item, checked: true, totalCap: 10 };
    return item;
  });

  const next = applyQuickDailyOfferSelection({
    catalogCampaigns: masterCatalog,
    currentDateCampaigns,
    currentDateMatrix,
    members: MEMBERS,
    selectionItems,
  });

  assert.deepEqual(
    next.campaigns.map((c) => c.code),
    ['GRN', 'BLU']
  );
  assert.equal(next.campaigns.find((c) => c.code === 'GRN').totalCap, 4);
  assert.equal(next.campaigns.find((c) => c.code === 'BLU').totalCap, 10);
  // Existing BLUE allocations preserved, RED removed, GREEN initialized to 0
  assert.deepEqual(next.matrix['off-blue'], { m1: 3, m2: 3 });
  assert.deepEqual(next.matrix['off-green'], { m1: 0, m2: 0 });
  assert.equal(next.matrix['off-red'], undefined);
  // Master catalog untouched
  assert.equal(RED.hidden, false);
  assert.equal(GREEN.hidden, true);
});

test('buildQuickDailyOfferList retains date-only offers deleted from Master Catalog', () => {
  const deletedPastOffer = {
    id: 'off-old',
    code: 'OLD',
    name: 'Legacy Offer',
    totalCap: 5,
    pointsPerCap: 50,
    capHour: '10h',
    openHour: '10h',
    hidden: false,
  };
  const list = buildQuickDailyOfferList([BLUE], [deletedPastOffer, BLUE]);
  const oldRow = list.find((x) => x.id === 'off-old');
  assert.ok(oldRow);
  assert.equal(oldRow.checked, true);
  assert.equal(oldRow.inCatalog, false);
});

test('syncDateDraftFromCatalog refreshes enabled catalog offers while keeping matching allocations', () => {
  const next = syncDateDraftFromCatalog({
    catalogCampaigns: [{ ...RED, hidden: true }, { ...GREEN, hidden: false }, { ...BLUE, totalCap: 9 }],
    currentDateMatrix: {
      'off-red': { m1: 5, m2: 5 },
      'off-blue': { m1: 2, m2: 4 },
    },
    members: MEMBERS,
  });

  assert.deepEqual(
    next.campaigns.map((c) => c.code),
    ['GRN', 'BLU']
  );
  assert.deepEqual(next.matrix['off-blue'], { m1: 2, m2: 4 });
  assert.deepEqual(next.matrix['off-green'], { m1: 0, m2: 0 });
});

test('sanitizeDailyDraftsMap bounds dates to 14 most recent valid YYYY-MM-DD entries', () => {
  const raw = {
    'invalid-date': { campaigns: [RED], matrix: {} },
  };
  for (let day = 1; day <= 20; day++) {
    const d = `2026-11-${String(day).padStart(2, '0')}`;
    raw[d] = {
      campaigns: [RED],
      matrix: { 'off-red': { m1: day, m2: 0 } },
    };
  }
  const clean = sanitizeDailyDraftsMap(raw, MEMBERS);
  const keys = Object.keys(clean);
  assert.equal(keys.length, 14);
  assert.equal(clean['invalid-date'], undefined);
  assert.equal(clean['2026-11-20'].matrix['off-red'].m1, 20);
  assert.equal(clean['2026-11-01'], undefined);
});

test('syncCatalogFromDailySelection unhides checked offers and syncs totalCap, pointsPerCap, capHour, openHour back to Master Catalog', () => {
  const masterCatalog = [
    { ...RED, hidden: false, totalCap: 10, pointsPerCap: 40, capHour: '10h', openHour: '10h' },
    { ...GREEN, hidden: true, totalCap: 8, pointsPerCap: 30, capHour: '23h', openHour: '20h' },
    { ...BLUE, hidden: false, totalCap: 6, pointsPerCap: 25, capHour: '10h', openHour: '10h' },
  ];
  const selectionItems = [
    {
      id: RED.id,
      checked: false,
      totalCap: 99,
      pointsPerCap: 999,
      capHour: '23h',
      openHour: '20h',
    }, // unchecked: catalog stays untouched
    {
      id: GREEN.id,
      checked: true,
      totalCap: 14,
      pointsPerCap: 55,
      capHour: '21h30',
      openHour: 'Cả ngày',
    }, // hidden -> visible + cap/points/hours synced + moves to top by pointsPerCap
    {
      id: BLUE.id,
      checked: true,
      totalCap: 9,
      pointsPerCap: 35,
      capHour: '23h',
      openHour: '20h',
    },
    { id: 'off-date-only', checked: true, totalCap: 3, pointsPerCap: 10 }, // date-only offer ignored safely
  ];

  const nextCatalog = syncCatalogFromDailySelection(masterCatalog, selectionItems);
  const red = nextCatalog.find((o) => o.id === RED.id);
  const green = nextCatalog.find((o) => o.id === GREEN.id);
  const blue = nextCatalog.find((o) => o.id === BLUE.id);

  assert.equal(nextCatalog.length, 3);
  assert.deepEqual(
    nextCatalog.map((o) => o.id),
    [GREEN.id, RED.id, BLUE.id]
  );
  assert.equal(red.hidden, false);
  assert.equal(red.totalCap, 10);
  assert.equal(red.pointsPerCap, 40);
  assert.equal(red.capHour, '10h');
  assert.equal(red.openHour, '10h');

  assert.equal(green.hidden, false);
  assert.equal(green.totalCap, 14);
  assert.equal(green.pointsPerCap, 55);
  assert.equal(green.capHour, '21h30');
  assert.equal(green.openHour, 'Cả ngày');

  assert.equal(blue.hidden, false);
  assert.equal(blue.totalCap, 9);
  assert.equal(blue.pointsPerCap, 35);
  assert.equal(blue.capHour, '23h');
  assert.equal(blue.openHour, '20h');
});

test('applyQuickDailyOfferSelection syncs edited pointsPerCap, capHour, openHour, and totalCap for the selected date', () => {
  const masterCatalog = [RED, GREEN, BLUE];
  const list = buildQuickDailyOfferList(masterCatalog, [RED, BLUE]);
  assert.equal(list[0].catalogPointsPerCap, 40);
  assert.equal(list[0].catalogCapHour, '10h');
  assert.equal(list[0].catalogOpenHour, '10h');

  const selectionItems = list.map((item) => {
    if (item.id === BLUE.id) {
      return {
        ...item,
        checked: true,
        totalCap: 12,
        pointsPerCap: 60,
        capHour: '23h',
        openHour: '20h',
      };
    }
    return item;
  });

  const next = applyQuickDailyOfferSelection({
    catalogCampaigns: masterCatalog,
    currentDateCampaigns: [RED, BLUE],
    currentDateMatrix: {
      'off-red': { m1: 5, m2: 5 },
      'off-blue': { m1: 3, m2: 3 },
    },
    members: MEMBERS,
    selectionItems,
  });

  // BLUE should now sort ahead of RED because pointsPerCap updated from 25 -> 60
  assert.deepEqual(
    next.campaigns.map((c) => c.code),
    ['BLU', 'RED']
  );
  const blueDate = next.campaigns.find((c) => c.id === BLUE.id);
  assert.equal(blueDate.totalCap, 12);
  assert.equal(blueDate.pointsPerCap, 60);
  assert.equal(blueDate.capHour, '23h');
  assert.equal(blueDate.openHour, '20h');
});

test('updateDailyDraftSingleDate updates target date without cloning sibling dates and enforces 14-day cap', () => {
  const siblingEntry = {
    campaigns: [RED],
    matrix: { 'off-red': { m1: 2, m2: 3 } },
    updatedAt: '2026-11-29T08:00:00.000Z',
  };
  const existing = { '2026-11-29': siblingEntry };

  const next = updateDailyDraftSingleDate(
    existing,
    '2026-11-30',
    [BLUE],
    { 'off-blue': { m1: 4, m2: 2 } },
    '2026-11-30T09:00:00.000Z'
  );

  // Sibling entry stays identical by reference (no re-sanitization cost)
  assert.equal(next['2026-11-29'], siblingEntry);
  assert.deepEqual(next['2026-11-30'].matrix['off-blue'], { m1: 4, m2: 2 });
  assert.equal(next['2026-11-30'].updatedAt, '2026-11-30T09:00:00.000Z');

  // Adding beyond 14 dates keeps only the 14 most recent ISO keys
  let rolling = { ...next };
  for (let day = 1; day <= 15; day++) {
    const d = `2026-12-${String(day).padStart(2, '0')}`;
    rolling = updateDailyDraftSingleDate(rolling, d, [RED], { 'off-red': { m1: day, m2: 0 } });
  }
  const keys = Object.keys(rolling).sort();
  assert.equal(keys.length, 14);
  assert.equal(rolling['2026-11-29'], undefined);
  assert.equal(rolling['2026-12-01'], undefined);
  assert.equal(rolling['2026-12-15'].matrix['off-red'].m1, 15);
});

test('sanitizeLockedCells and updateDailyDraftSingleDate preserve, sanitize, and clear lockedCells cleanly', () => {
  assert.deepEqual(
    sanitizeLockedCells({
      'off-red': { m1: true, m2: false, m3: 'yes' },
      'off-empty': { m1: false },
      bad: null,
    }),
    { 'off-red': { m1: true } }
  );

  const initial = updateDailyDraftSingleDate(
    {},
    '2026-12-20',
    [RED],
    { 'off-red': { m1: 3, m2: 2 } },
    '2026-12-20T08:00:00.000Z',
    { 'off-red': { m1: true, m2: false } }
  );
  assert.deepEqual(initial['2026-12-20'].lockedCells, { 'off-red': { m1: true } });

  // Omitting lockedCells preserves existing locks
  const afterMatrixEdit = updateDailyDraftSingleDate(
    initial,
    '2026-12-20',
    [RED],
    { 'off-red': { m1: 4, m2: 1 } },
    '2026-12-20T08:05:00.000Z'
  );
  assert.deepEqual(afterMatrixEdit['2026-12-20'].lockedCells, { 'off-red': { m1: true } });

  // sanitizeDailyDraftsMap keeps valid lockedCells
  const sanitized = sanitizeDailyDraftsMap(afterMatrixEdit, MEMBERS);
  assert.deepEqual(sanitized['2026-12-20'].lockedCells, { 'off-red': { m1: true } });

  // Passing explicit empty object clears lockedCells
  const unlocked = updateDailyDraftSingleDate(
    afterMatrixEdit,
    '2026-12-20',
    [RED],
    { 'off-red': { m1: 4, m2: 1 } },
    '2026-12-20T08:10:00.000Z',
    {}
  );
  assert.equal(unlocked['2026-12-20'].lockedCells, undefined);
});
