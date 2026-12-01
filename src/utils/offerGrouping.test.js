import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addCustomFolder,
  assignFolderGroupToOffers,
  autoAssignAllOfferFolderGroups,
  collectAvailableFolderGroups,
  deleteFolderGroup,
  groupOffersByFolder,
  inferOfferFolderGroup,
  MAX_CUSTOM_FOLDERS,
  removeCustomFolder,
  renameCustomFolder,
  renameFolderGroupInOffers,
  resolveOfferFolderGroup,
  sanitizeCustomFolders,
} from './offerGrouping.js';

const SAMPLE_OFFERS = [
  { id: 'o1', code: '1769', name: '22038737 - Everydayhealth - Diabetes Cocktail Guide', totalCap: 6, pointsPerCap: 35 },
  { id: 'o2', code: '1706', name: '2288 - Everyday Health - Weight Loss', totalCap: 5, pointsPerCap: 30 },
  { id: 'o3', code: '1704', name: '22029938 - (HF) (13) Red Arrow Loans', totalCap: 50, pointsPerCap: 12 },
  { id: 'o4', code: '1917', name: '22068748 - (HF) (13)(TF) Mylending', totalCap: 20, pointsPerCap: 12 },
  { id: 'o5', code: '1781', name: '22040247 - (Treo 30s)(HF) Health Check', totalCap: 58, pointsPerCap: 10 },
  { id: 'o6', code: '1913', name: '22096944 - (20) (TF) Sweepstakes Alert', totalCap: 15, pointsPerCap: 25 },
  { id: 'o7', code: '1551', name: '21997905 - Custom Other Campaign', totalCap: 4, pointsPerCap: 20, hidden: true },
];

test('inferOfferFolderGroup classifies Everydayhealth to Group 47, Red Arrow/Mylending to Group 13, and Offer treo/Sweepstakes/others to Khác', () => {
  assert.equal(inferOfferFolderGroup(SAMPLE_OFFERS[0]), 'Group 47');
  assert.equal(inferOfferFolderGroup(SAMPLE_OFFERS[1]), 'Group 47');
  assert.equal(inferOfferFolderGroup(SAMPLE_OFFERS[2]), 'Group 13');
  assert.equal(inferOfferFolderGroup(SAMPLE_OFFERS[3]), 'Group 13');
  assert.equal(inferOfferFolderGroup(SAMPLE_OFFERS[4]), 'Khác');
  assert.equal(inferOfferFolderGroup(SAMPLE_OFFERS[5]), 'Khác');
  assert.equal(inferOfferFolderGroup(SAMPLE_OFFERS[6]), 'Khác');
});

test('resolveOfferFolderGroup respects explicit custom folderGroup and normalizes legacy Offer treo/Sweepstakes to Khác', () => {
  const overridden = { ...SAMPLE_OFFERS[0], folderGroup: 'Thư mục riêng' };
  assert.equal(resolveOfferFolderGroup(overridden), 'Thư mục riêng');
  assert.equal(resolveOfferFolderGroup({ ...SAMPLE_OFFERS[4], folderGroup: 'Offer treo' }), 'Khác');
  assert.equal(resolveOfferFolderGroup({ ...SAMPLE_OFFERS[5], folderGroup: 'Sweepstakes' }), 'Khác');
  assert.equal(resolveOfferFolderGroup(SAMPLE_OFFERS[0]), 'Group 47');
});

test('groupOffersByFolder aggregates counts, active CAP/points, and merges Offer treo + Sweepstakes into Khác', () => {
  const groups = groupOffersByFolder(SAMPLE_OFFERS);
  assert.deepEqual(
    groups.map((g) => g.folderName),
    ['Group 47', 'Group 13', 'Khác']
  );

  const g47 = groups[0];
  assert.equal(g47.totalOffers, 2);
  assert.equal(g47.activeOffers, 2);
  assert.equal(g47.totalCap, 11);
  assert.equal(g47.totalPoints, 6 * 35 + 5 * 30);

  const g13 = groups[1];
  assert.equal(g13.totalOffers, 2);
  assert.equal(g13.totalCap, 70);

  const other = groups[2];
  assert.equal(other.totalOffers, 3);
  assert.equal(other.activeOffers, 2);
  assert.equal(other.hiddenOffers, 1);
  assert.equal(other.totalCap, 73);
  assert.equal(other.totalPoints, 58 * 10 + 15 * 25);
});

test('assignFolderGroupToOffers, renameFolderGroupInOffers, and autoAssignAllOfferFolderGroups mutate immutably', () => {
  const moved = assignFolderGroupToOffers(SAMPLE_OFFERS, ['o6', 'o7'], 'Group VIP');
  assert.equal(resolveOfferFolderGroup(moved[5]), 'Group VIP');
  assert.equal(resolveOfferFolderGroup(moved[6]), 'Group VIP');
  assert.equal(resolveOfferFolderGroup(SAMPLE_OFFERS[5]), 'Khác');

  const available = collectAvailableFolderGroups(moved);
  assert.ok(available.includes('Group VIP'));
  assert.equal(available[available.length - 1], 'Khác');

  const renamed = renameFolderGroupInOffers(moved, 'Group VIP', 'Group 20');
  assert.equal(resolveOfferFolderGroup(renamed[5]), 'Group 20');
  assert.equal(resolveOfferFolderGroup(renamed[6]), 'Group 20');

  const reset = autoAssignAllOfferFolderGroups(renamed, true);
  assert.equal(resolveOfferFolderGroup(reset[5]), 'Khác');
  assert.equal(resolveOfferFolderGroup(reset[6]), 'Khác');
});

test('sanitizeCustomFolders, addCustomFolder, renameCustomFolder, and removeCustomFolder preserve bounded deduplicated folders', () => {
  const sanitized = sanitizeCustomFolders([
    '  Offer   VIP ',
    'offer vip',
    '',
    '   ',
    'Team B',
    'X'.repeat(80),
  ]);
  assert.deepEqual(sanitized, ['Offer VIP', 'Team B', 'X'.repeat(60)]);

  const tooMany = Array.from({ length: 70 }, (_, idx) => `Folder ${idx + 1}`);
  assert.equal(sanitizeCustomFolders(tooMany).length, MAX_CUSTOM_FOLDERS);

  const added = addCustomFolder(['Team A'], 'Team B');
  assert.deepEqual(added, ['Team A', 'Team B']);
  assert.deepEqual(addCustomFolder(added, 'team a'), ['Team A', 'Team B']);

  const renamed = renameCustomFolder(added, 'team a', 'Team Alpha');
  assert.deepEqual(renamed, ['Team Alpha', 'Team B']);
  assert.deepEqual(renameCustomFolder(renamed, 'Group 13', 'Team 13'), [
    'Team Alpha',
    'Team B',
    'Team 13',
  ]);

  const removed = removeCustomFolder(renamed, 'team b');
  assert.deepEqual(removed, ['Team Alpha']);

  const emptyGroupView = groupOffersByFolder([], removed);
  assert.equal(emptyGroupView.length, 1);
  assert.equal(emptyGroupView[0].folderName, 'Team Alpha');
  assert.equal(emptyGroupView[0].totalOffers, 0);
});

test('deleteFolderGroup supports moving offers to Khác or deleting offers across preset and custom folders', () => {
  const movedOut = deleteFolderGroup(SAMPLE_OFFERS, ['Group 47', 'Team VIP'], 'Group 47', 'move_to_other');
  assert.equal(movedOut.movedOfferCount, 2);
  assert.equal(movedOut.removedOfferCount, 0);
  assert.equal(movedOut.offers.length, SAMPLE_OFFERS.length);
  assert.deepEqual(movedOut.customFolders, ['Team VIP']);
  assert.equal(resolveOfferFolderGroup(movedOut.offers[0]), 'Khác');
  assert.equal(resolveOfferFolderGroup(movedOut.offers[1]), 'Khác');
  assert.equal(
    groupOffersByFolder(movedOut.offers, movedOut.customFolders).some((g) => g.folderName === 'Group 47'),
    false
  );

  const wiped = deleteFolderGroup(SAMPLE_OFFERS, ['Group 13', 'Team VIP'], 'Group 13', 'delete_offers');
  assert.equal(wiped.removedOfferCount, 2);
  assert.equal(wiped.movedOfferCount, 0);
  assert.equal(wiped.offers.length, SAMPLE_OFFERS.length - 2);
  assert.deepEqual(wiped.customFolders, ['Team VIP']);
  assert.equal(
    groupOffersByFolder(wiped.offers, wiped.customFolders).some((g) => g.folderName === 'Group 13'),
    false
  );

  const wipedOther = deleteFolderGroup(SAMPLE_OFFERS, ['Khác'], 'Khác', 'move_to_other');
  assert.equal(wipedOther.removedOfferCount, 3);
  assert.equal(wipedOther.offers.length, 4);
  assert.deepEqual(wipedOther.customFolders, []);
});
