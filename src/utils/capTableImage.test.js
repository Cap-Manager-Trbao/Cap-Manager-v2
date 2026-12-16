import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseOptimalRenderPlan,
  chooseSafeImageScale,
  computeCapTableImageLayout,
  extractBase64FromImageDataUrl,
} from './capTableImage.js';

test('chooseSafeImageScale keeps 2x for normal tables and scales down huge matrices safely', () => {
  assert.equal(chooseSafeImageScale(1268, 506, 2), 2);
  const bigScale = chooseSafeImageScale(3200, 2600, 2);
  assert.ok(bigScale < 2);
  assert.ok(Math.round(3200 * bigScale) + Math.round(2600 * bigScale) <= 8500);
  assert.ok(Math.round(3200 * bigScale) <= 4096);
  const giantScale = chooseSafeImageScale(9000, 9000, 2);
  assert.ok(giantScale < 0.5);
  assert.ok(Math.round(9000 * giantScale) * Math.round(9000 * giantScale) <= 12_000_000);
});

test('extractBase64FromImageDataUrl rejects broken Canvas data URLs and parses PNG/JPEG', () => {
  assert.equal(extractBase64FromImageDataUrl('data:,'), null);
  assert.equal(extractBase64FromImageDataUrl(''), null);
  assert.equal(extractBase64FromImageDataUrl('data:text/plain;base64,SGVsbG8='), null);
  assert.equal(extractBase64FromImageDataUrl('data:image/png;base64,iVBORw0KGgo='), 'iVBORw0KGgo=');
  assert.equal(extractBase64FromImageDataUrl('data:image/jpeg;base64,/9j/4AAQ='), '/9j/4AAQ=');
});

test('computeCapTableImageLayout computes accurate offer/member CAP & point totals and excludes hidden offers', () => {
  const members = [
    { id: 'm1', name: 'Trung Bảo', active: true, shifts: ['ca1', 'ca2', 'ca3'] },
    { id: 'm2', name: 'Uyên', active: true, shifts: ['ca1', 'ca2'] },
    { id: 'm3', name: 'Chi Hon', active: true, isNew: true, shifts: [], shiftSchedule: { '2026-11-23': [], '2026-11-24': [] } },
  ];
  const campaigns = [
    { id: 'c1', name: '22038737 - Everydayhealth', capHour: '10h', totalCap: 4, pointsPerCap: 35 },
    { id: 'c2', name: '21997905 - Diabetes Snacks', capHour: '23h', totalCap: 3, pointsPerCap: 25 },
    { id: 'c3', name: 'Hidden Offer', capHour: '23h', totalCap: 5, pointsPerCap: 20, hidden: true },
  ];
  const matrix = {
    c1: { m1: 2, m2: 2, m3: 0 },
    c2: { m1: 2, m2: 1, m3: 0 },
    c3: { m1: 5, m2: 0, m3: 0 },
  };

  const layout = computeCapTableImageLayout({
    groupName: 'Nhóm 1',
    dateStr: '2026-11-23',
    members,
    campaigns,
    matrix,
    stats: { assignedTotalCap: 7, assignedTotalPoints: 215 },
  });

  assert.equal(layout.shortDate, '23/11');
  assert.equal(layout.offerCount, 2);
  assert.equal(layout.grandTotalCap, 7);
  assert.equal(layout.grandTotalPoints, 215);
  assert.deepEqual(layout.memberTotals, [4, 3, 0]);
  assert.deepEqual(layout.memberPointTotals, [120, 95, 0]);
  assert.equal(layout.rows[0].pointsPerCap, 35);
  assert.equal(layout.rows[0].rowTotal, 4);
  assert.equal(layout.rows[0].rowTotalPoints, 140);
  assert.equal(layout.rows[1].pointsPerCap, 25);
  assert.equal(layout.rows[1].rowTotal, 3);
  assert.equal(layout.rows[1].rowTotalPoints, 75);
  assert.equal(layout.memberHeaders[2].isNew, true);
  assert.equal(layout.memberHeaders[2].shiftTag, 'Nghỉ');
  assert.equal(layout.memberHeaders[2].todayShiftLine, '23/11: Nghỉ');
  assert.equal(layout.memberHeaders[2].nextShiftLine, '24/11: Nghỉ');
  assert.equal(layout.memberHeaders[2].statusLine, 'Không chia cap');
  assert.equal(layout.tableHeaderHeight, 76);
  assert.ok(layout.canvasWidth >= 720);
  assert.ok(layout.canvasHeight > 240);
});

test('computeCapTableImageLayout accurately reflects CAP-cycle shifts across today and tomorrow Ca 1', () => {
  const members = [
    {
      id: 'm1',
      name: 'Uyên',
      active: true,
      shifts: ['ca1', 'ca2'],
      shiftSchedule: { '2026-11-30': [], '2026-12-01': ['ca1'] },
    },
    {
      id: 'm2',
      name: 'Hiếu',
      active: true,
      shifts: ['ca2', 'ca3'],
      shiftSchedule: { '2026-11-30': ['ca2', 'ca3'], '2026-12-01': ['ca1', 'ca2'] },
    },
    {
      id: 'm3',
      name: 'Trọng',
      active: true,
      shifts: ['ca1'],
      shiftSchedule: { '2026-11-30': ['ca1'], '2026-12-01': [] },
    },
    {
      id: 'm4',
      name: 'Bảo',
      active: false,
      shifts: ['ca1', 'ca2', 'ca3'],
      shiftSchedule: { '2026-11-30': ['ca1', 'ca2', 'ca3'], '2026-12-01': ['ca1'] },
    },
  ];
  const campaigns = [
    { id: 'c1', name: '1769 - Diabetes', capHour: '10h', totalCap: 3, pointsPerCap: 30 },
  ];
  const matrix = {
    c1: { m1: 1, m2: 2, m3: 0, m4: 0 },
  };

  const layout = computeCapTableImageLayout({
    groupName: 'Nhóm 1',
    dateStr: '2026-11-30',
    members,
    campaigns,
    matrix,
    stats: { assignedTotalCap: 3, assignedTotalPoints: 90 },
  });

  // Off today, Ca 1 tomorrow => STILL eligible & receives CAP, must NOT show 'Nghỉ' only
  assert.equal(layout.memberHeaders[0].isAvailableForCycle, true);
  assert.equal(layout.memberHeaders[0].hasNextCa1, true);
  assert.equal(layout.memberHeaders[0].todayShiftLine, '30/11: Nghỉ');
  assert.equal(layout.memberHeaders[0].nextShiftLine, '01/12: Ca1');
  assert.equal(layout.memberHeaders[0].statusLine, '');
  assert.equal(layout.memberHeaders[0].shiftTag, '30/11: Nghỉ | 01/12: Ca1');

  // Ca 2,3 today + Ca 1,2 tomorrow => tomorrow only shows Ca1 (cycle shift)
  assert.equal(layout.memberHeaders[1].isAvailableForCycle, true);
  assert.equal(layout.memberHeaders[1].todayShiftLine, '30/11: Ca2,3');
  assert.equal(layout.memberHeaders[1].nextShiftLine, '01/12: Ca1');

  // Ca 1 today only, off tomorrow => NOT in cycle ('Không chia cap')
  assert.equal(layout.memberHeaders[2].isAvailableForCycle, false);
  assert.equal(layout.memberHeaders[2].todayShiftLine, '30/11: Ca1');
  assert.equal(layout.memberHeaders[2].nextShiftLine, '01/12: Nghỉ');
  assert.equal(layout.memberHeaders[2].statusLine, 'Không chia cap');
  assert.equal(layout.memberHeaders[2].shiftTag, 'Nghỉ');

  // Inactive member => Tạm nghỉ
  assert.equal(layout.memberHeaders[3].isActive, false);
  assert.equal(layout.memberHeaders[3].todayShiftLine, 'Tạm nghỉ');
  assert.equal(layout.memberHeaders[3].shiftTag, 'Nghỉ');
});

test('computeCapTableImageLayout moves resting and inactive members to the rightmost columns', () => {
  const members = [
    { id: 'm1', name: 'Trung Bảo', active: true, shiftSchedule: { '2026-12-10': ['ca2'], '2026-12-11': ['ca2'] } },
    { id: 'm2', name: 'Hiếu', active: true, shiftSchedule: { '2026-12-10': [], '2026-12-11': ['ca2', 'ca3'] } },
    { id: 'm3', name: 'Chi Hon', active: false, shiftSchedule: { '2026-12-10': [], '2026-12-11': [] } },
    { id: 'm4', name: 'Long', active: true, shiftSchedule: { '2026-12-10': ['ca1', 'ca2'], '2026-12-11': ['ca1'] } },
  ];
  const campaigns = [
    { id: 'c1', name: '1769 - Diabetes', capHour: '10h', totalCap: 4, pointsPerCap: 35 },
  ];
  const matrix = {
    c1: { m1: 2, m2: 0, m3: 0, m4: 2 },
  };

  const layout = computeCapTableImageLayout({
    groupName: 'Nhóm 1',
    dateStr: '2026-12-10',
    members,
    campaigns,
    matrix,
    stats: { assignedTotalCap: 4, assignedTotalPoints: 140 },
  });

  assert.deepEqual(
    layout.memberHeaders.map((mh) => mh.name),
    ['Trung Bảo', 'Long', 'Hiếu', 'Chi Hon']
  );
  assert.deepEqual(layout.memberTotals, [2, 2, 0, 0]);
  assert.deepEqual(layout.rows[0].values, [2, 2, 0, 0]);
});

test('chooseOptimalRenderPlan uses PNG for small tables and single-pass high-DPI JPEG for dense multi-offer tables', () => {
  const smallPlan = chooseOptimalRenderPlan({
    offerCount: 5,
    canvasWidth: 960,
    canvasHeight: 450,
  });
  assert.equal(smallPlan.mimeType, 'image/png');
  assert.equal(smallPlan.scale, 2);
  assert.equal(smallPlan.fastPath, 'png_compact');

  const mediumDensePlan = chooseOptimalRenderPlan({
    offerCount: 16,
    canvasWidth: 1120,
    canvasHeight: 900,
  });
  assert.equal(mediumDensePlan.mimeType, 'image/jpeg');
  assert.equal(mediumDensePlan.scale, 1.5);
  assert.equal(mediumDensePlan.quality, 0.9);
  assert.equal(mediumDensePlan.fastPath, 'jpeg_dense');

  const veryDensePlan = chooseOptimalRenderPlan({
    offerCount: 32,
    canvasWidth: 1200,
    canvasHeight: 1550,
  });
  assert.equal(veryDensePlan.mimeType, 'image/jpeg');
  assert.equal(veryDensePlan.scale, 1.35);
  assert.equal(veryDensePlan.fastPath, 'jpeg_dense');

  const explicitPng = chooseOptimalRenderPlan(
    { offerCount: 30, canvasWidth: 1200, canvasHeight: 1500 },
    { mimeType: 'image/png', scale: 1 }
  );
  assert.equal(explicitPng.mimeType, 'image/png');
  assert.equal(explicitPng.scale, 1);
  assert.equal(explicitPng.fastPath, 'explicit_png');
});



