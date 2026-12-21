import React, { memo, useEffect, useMemo, useState } from 'react';
import { Button, Modal } from 'antd';
import { ArrowLeftRight } from 'lucide-react';
import SafeSelect from '../SafeSelect.jsx';
import { transferOrSwapMemberCaps } from '../../utils/capAlgorithm.js';

const isClosedModalPropsEqual = (prev, next) =>
  !prev.open && !next.open && prev.onClose === next.onClose;

function pickInitialMemberPair(orderedMembers, stats, memberShiftMap) {
  const list = orderedMembers || [];
  const defaultFirst =
    list.find((m) => (stats?.memberTotalsMap?.[m.id]?.totalCap || 0) > 0)?.id ||
    list[0]?.id ||
    null;
  const zeroCapWorking = list.find((m) => {
    if (m.id === defaultFirst || m.active === false) return false;
    const cap = stats?.memberTotalsMap?.[m.id]?.totalCap || 0;
    const avail = memberShiftMap?.get(m.id)?.isAvailableForCycle;
    return cap === 0 && avail;
  });
  const defaultSecond =
    zeroCapWorking?.id ||
    list.find((m) => m.id !== defaultFirst && m.active !== false)?.id ||
    list.find((m) => m.id !== defaultFirst)?.id ||
    null;
  return { defaultFirst, defaultSecond };
}

function MemberCapTransferModalBody({
  onClose,
  orderedMembers,
  campaigns,
  matrix,
  stats,
  todayLabel,
  memberShiftMap,
  onConfirm,
  submitting,
  setSubmitting,
}) {
  const [firstMemberId, setFirstMemberId] = useState(
    () => pickInitialMemberPair(orderedMembers, stats, memberShiftMap).defaultFirst
  );
  const [secondMemberId, setSecondMemberId] = useState(
    () => pickInitialMemberPair(orderedMembers, stats, memberShiftMap).defaultSecond
  );

  const memberById = useMemo(
    () => new Map((orderedMembers || []).map((m) => [m.id, m])),
    [orderedMembers]
  );

  useEffect(() => {
    const list = orderedMembers || [];
    const validIds = new Set(list.map((m) => m.id));
    const hasFirst = Boolean(firstMemberId && validIds.has(firstMemberId));
    const hasSecond = Boolean(secondMemberId && validIds.has(secondMemberId));
    if (hasFirst && hasSecond && firstMemberId !== secondMemberId) {
      return;
    }
    const { defaultFirst, defaultSecond } = pickInitialMemberPair(list, stats, memberShiftMap);
    const nextFirst = hasFirst ? firstMemberId : defaultFirst;
    const nextSecond =
      hasSecond && secondMemberId !== nextFirst
        ? secondMemberId
        : list.find((m) => m.id !== nextFirst && m.active !== false)?.id ||
          list.find((m) => m.id !== nextFirst)?.id ||
          defaultSecond;
    if (nextFirst !== firstMemberId) setFirstMemberId(nextFirst);
    if (nextSecond !== secondMemberId) setSecondMemberId(nextSecond);
  }, [orderedMembers, stats, memberShiftMap, firstMemberId, secondMemberId]);

  const memberOptions = useMemo(
    () =>
      (orderedMembers || []).map((mem) => {
        const tot = stats?.memberTotalsMap?.[mem.id] || { totalCap: 0, totalPoints: 0 };
        return {
          value: mem.id,
          label: `${mem.name} (${tot.totalCap} cap · ${tot.totalPoints.toLocaleString('vi-VN')} pt)`,
        };
      }),
    [orderedMembers, stats]
  );

  const secondOptions = useMemo(
    () => memberOptions.filter((opt) => opt.value !== firstMemberId),
    [memberOptions, firstMemberId]
  );

  const preview = useMemo(
    () => transferOrSwapMemberCaps(matrix, campaigns, firstMemberId, secondMemberId, 'swap'),
    [matrix, campaigns, firstMemberId, secondMemberId]
  );

  const offCycleNote = useMemo(() => {
    if (!preview.ok || !firstMemberId || !secondMemberId) return '';
    const notes = [];
    for (const [id, afterCap] of [
      [firstMemberId, preview.fromAfterCap],
      [secondMemberId, preview.toAfterCap],
    ]) {
      if (afterCap <= 0) continue;
      const mem = memberById.get(id);
      if (!mem) continue;
      const shiftMeta = memberShiftMap?.get(id);
      if (mem.active === false) {
        notes.push(`${mem.name} đang ngưng hoạt động`);
      } else if (shiftMeta && !shiftMeta.isAvailableForCycle) {
        notes.push(`${mem.name} đang nghỉ chu kỳ ${todayLabel}`);
      }
    }
    return notes.join(' · ');
  }, [preview.ok, preview.fromAfterCap, preview.toAfterCap, firstMemberId, secondMemberId, memberById, memberShiftMap, todayLabel]);

  const firstMem = memberById.get(firstMemberId);
  const secondMem = memberById.get(secondMemberId);

  const handleConfirm = async () => {
    if (!preview.ok || !onConfirm || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onConfirm(firstMemberId, secondMemberId, 'swap');
      if (ok) onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="pt-2 flex flex-col gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="swap-first-member"
            className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
          >
            Thành viên 1
          </label>
          <SafeSelect
            id="swap-first-member"
            value={firstMemberId}
            onChange={(val) => {
              if (val === secondMemberId) {
                setSecondMemberId(firstMemberId);
              }
              setFirstMemberId(val);
            }}
            className="w-full"
            options={memberOptions}
          />
        </div>

        <div>
          <label
            htmlFor="swap-second-member"
            className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
          >
            Thành viên 2
          </label>
          <SafeSelect
            id="swap-second-member"
            value={secondMemberId}
            onChange={setSecondMemberId}
            className="w-full"
            options={secondOptions}
          />
        </div>
      </div>

      {preview.ok && firstMem && secondMem ? (
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs flex flex-col gap-1.5 font-tabular">
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans font-medium text-slate-700 dark:text-slate-200">{firstMem.name}</span>
            <span>
              {preview.fromBeforeCap} cap →{' '}
              <strong className="text-[#2563EB] dark:text-blue-400">
                {preview.fromAfterCap} cap ({preview.fromAfterPoints.toLocaleString('vi-VN')} pt)
              </strong>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans font-medium text-slate-700 dark:text-slate-200">{secondMem.name}</span>
            <span>
              {preview.toBeforeCap} cap →{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {preview.toAfterCap} cap ({preview.toAfterPoints.toLocaleString('vi-VN')} pt)
              </strong>
            </span>
          </div>
        </div>
      ) : (
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {preview.error || 'Chọn 2 thành viên để đổi cap.'}
        </div>
      )}

      {offCycleNote && (
        <div className="text-xs text-amber-700 dark:text-amber-400">
          Lưu ý: {offCycleNote}.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
        <Button disabled={submitting} onClick={onClose}>
          Hủy
        </Button>
        <Button
          type="primary"
          loading={submitting}
          disabled={!preview.ok}
          onClick={handleConfirm}
        >
          Đổi cap
        </Button>
      </div>
    </div>
  );
}

const MemberCapTransferModal = memo(function MemberCapTransferModal(props) {
  const [submitting, setSubmitting] = useState(false);

  return (
    <Modal
      title={
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
          <span>Đổi cap 2 bên</span>
        </div>
      }
      open={props.open}
      centered
      destroyOnHidden
      onCancel={() => {
        if (!submitting) props.onClose();
      }}
      width={460}
      footer={null}
    >
      {props.open ? (
        <MemberCapTransferModalBody
          {...props}
          submitting={submitting}
          setSubmitting={setSubmitting}
        />
      ) : null}
    </Modal>
  );
}, isClosedModalPropsEqual);

export default MemberCapTransferModal;
