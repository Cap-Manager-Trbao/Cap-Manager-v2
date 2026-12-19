import test from 'node:test';
import assert from 'node:assert/strict';
import { getPublicInfraPermissions } from './settingsPermissions.js';

test('Group 1 Leader can view, edit public URL, and operate Cron', () => {
  const perms = getPublicInfraPermissions(true, 'group-1');
  assert.deepEqual(perms, {
    isGroupOne: true,
    canViewInfraSection: true,
    canViewCronSection: true,
    canEditPublicAppUrl: true,
    canManageCron: true,
  });
});

test('Secondary group Leaders can view both Public URL and Cron sections but cannot edit or operate them', () => {
  for (const gid of ['group-2', 'group-3', 'custom-team']) {
    const perms = getPublicInfraPermissions(true, gid);
    assert.deepEqual(perms, {
      isGroupOne: false,
      canViewInfraSection: true,
      canViewCronSection: true,
      canEditPublicAppUrl: false,
      canManageCron: false,
    });
  }
});

test('Non-editing viewers retain read-only visibility without edit or Cron operation rights', () => {
  const g1Viewer = getPublicInfraPermissions(false, 'group-1');
  assert.equal(g1Viewer.isGroupOne, true);
  assert.equal(g1Viewer.canViewInfraSection, true);
  assert.equal(g1Viewer.canViewCronSection, true);
  assert.equal(g1Viewer.canEditPublicAppUrl, false);
  assert.equal(g1Viewer.canManageCron, false);

  const g2Viewer = getPublicInfraPermissions(false, 'group-2');
  assert.equal(g2Viewer.isGroupOne, false);
  assert.equal(g2Viewer.canViewInfraSection, true);
  assert.equal(g2Viewer.canViewCronSection, true);
  assert.equal(g2Viewer.canEditPublicAppUrl, false);
  assert.equal(g2Viewer.canManageCron, false);
});
