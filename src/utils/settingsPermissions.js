/**
 * Computes visibility and interaction permissions for the
 * "Link web công khai & Cron giữ máy chủ" settings section.
 *
 * Every group can open and inspect both Public App URL and Cron settings,
 * while only Group 1 ("group-1") Leaders may edit or trigger actions.
 *
 * @param {boolean} canEdit
 * @param {string | undefined | null} groupId
 */
export function getPublicInfraPermissions(canEdit, groupId) {
  const isGroupOne = String(groupId || '').trim() === 'group-1';
  const canOperate = Boolean(canEdit && isGroupOne);
  return {
    isGroupOne,
    canViewInfraSection: true,
    canViewCronSection: true,
    canEditPublicAppUrl: canOperate,
    canManageCron: canOperate,
  };
}
