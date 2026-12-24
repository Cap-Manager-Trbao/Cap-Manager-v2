import React, { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  Button,
  DatePicker,
  Table,
  Tooltip,
} from 'antd';
import dayjs from 'dayjs';
import SafeSelect from './SafeSelect.jsx';
import CapMatrixCellInput from './CapMatrixCellInput.jsx';
import SaveHistoryModal from './distribution/SaveHistoryModal.jsx';
import DailyOfferPickerModal from './distribution/DailyOfferPickerModal.jsx';
import MemberCapTransferModal from './distribution/MemberCapTransferModal.jsx';
import {
  Sparkles,
  Save,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  Calendar,
  Lock,
  Unlock,
  Send,
  ListChecks,
  Smartphone,
  Table2,
  ChevronDown,
  ChevronUp,
  Undo2,
  ArrowLeftRight,
} from 'lucide-react';
import { SHIFTS } from '../data/defaultData.js';
import { useIsMobileViewport } from '../hooks/useViewport.ts';
import {
  detectDistributionShiftConflicts,
  detectMissingShiftSchedules,
  getEligibleMembersForCampaign,
  getMemberEffectiveShiftsForDay,
  getOfferOpenHour,
  getOfferRuleCategory,
  isOfferShiftRestricted,
  isMemberAvailableForCapCycle,
  isMemberEligibleForOfferByShift,
  sortMembersWorkingFirst,
  sortOffersByPointsDesc,
} from '../utils/capAlgorithm.js';
import {
  getSavedDistributionForDate,
  hasMatrixChangesSinceSaved,
} from '../utils/dashboardSchedule.js';
import { createSliceStore, stabilizeArrayByElementRef } from '../utils/matrixStore.js';
import {
  addDaysToIso,
  formatCalendarDateHeader,
  formatIsoToDdMmYyyy,
  formatVietnamTimeHHMM,
  getCapDayDateString,
} from '../utils/storage.js';

const SHIFT_BY_ID = new Map(SHIFTS.map((s) => [s.id, s]));

function formatShiftShort(shifts) {
  if (!Array.isArray(shifts) || shifts.length === 0) return 'Nghỉ';
  return shifts.map((id) => SHIFT_BY_ID.get(id)?.label || id).join(', ');
}

const OfferAssignedTotalCell = memo(function OfferAssignedTotalCell({
  store,
  offerId,
  targetCap,
}) {
  const packed = useSyncExternalStore(store.subscribe, () => {
    const val = store.getSnapshot().validationByCampId[offerId];
    if (!val) return '0:0:none';
    return `${val.assignedCap}:${val.diff}:${val.status}`;
  });
  const [assignedStr, diffStr, status] = packed.split(':');
  const assignedCap = Number(assignedStr) || 0;
  const diff = Number(diffStr) || 0;
  const hasVal = status !== 'none';
  const isOk = hasVal && status === 'valid';

  return (
    <div className="min-h-[34px] flex flex-col justify-center font-tabular text-right whitespace-nowrap text-xs leading-tight">
      <div>
        <span
          className={`font-semibold ${
            isOk ? 'text-slate-900 dark:text-slate-100' : 'text-red-600 dark:text-red-400'
          }`}
        >
          {assignedCap}
        </span>
        <span className="text-slate-400 dark:text-slate-500"> / {targetCap}</span>
      </div>
      <div
        aria-hidden={isOk || !hasVal}
        className={`text-[11px] font-medium h-[15px] leading-[15px] ${
          !isOk && hasVal ? 'text-red-600 dark:text-red-400' : 'invisible select-none'
        }`}
      >
        {!isOk && hasVal ? (diff > 0 ? `Vượt +${diff}` : `Thiếu ${diff}`) : '\u00A0'}
      </div>
    </div>
  );
});

const DistributionGridCell = memo(function DistributionGridCell({
  store,
  offerId,
  offerCode,
  memberId,
  memberName,
  memActive,
  isBaseEligible,
  isAvailableForCycle,
  isShiftAutoExcluded,
  excludedCategory,
  canEdit,
  onCellChange,
  onCellStep,
  onToggleLockCell,
}) {
  const packed = useSyncExternalStore(store.subscribe, () => {
    const s = store.getSnapshot();
    const val = s.matrix[offerId]?.[memberId] ?? 0;
    const locked = s.lockedCells?.[offerId]?.[memberId] ? 1 : 0;
    return `${val}:${locked}`;
  });
  const sep = packed.indexOf(':');
  const cellVal = Number(packed.slice(0, sep));
  const isLocked = packed.slice(sep + 1) === '1';

  const handleCommit = useCallback(
    (nextVal) => onCellChange(offerId, memberId, nextVal),
    [onCellChange, offerId, memberId]
  );

  const handleStep = useMemo(
    () => (onCellStep ? (delta) => onCellStep(offerId, memberId, delta) : null),
    [onCellStep, offerId, memberId]
  );

  if (!isBaseEligible && cellVal === 0 && !isLocked) {
    const reason = !memActive
      ? 'Thành viên tạm nghỉ'
      : !isAvailableForCycle
        ? 'Nghỉ Ca 2, 3 hôm nay & Ca 1 sáng mai (không chia cap)'
        : 'Không thuộc điều kiện offer';
    return (
      <span
        title={reason}
        className="text-xs text-slate-300 dark:text-slate-600 font-tabular select-none"
      >
        —
      </span>
    );
  }

  if (!canEdit) {
    return (
      <span
        className={`font-tabular ${
          cellVal > 0
            ? 'font-semibold text-slate-900 dark:text-slate-100'
            : 'text-slate-300 dark:text-slate-600'
        }`}
      >
        {cellVal}
      </span>
    );
  }

  const excludedTooltip =
    isShiftAutoExcluded && !isLocked && cellVal === 0
      ? excludedCategory === 'evening_20h_cap23h' || excludedCategory === 'all_day_cap23h'
        ? 'Chỉ làm Ca 1 mai (không có Ca 2, Ca 3 hôm nay — máy tự chia 0 cap offer 23h; vẫn mở ô để chỉnh tay nếu tăng ca)'
        : 'Không có Ca 3 hôm nay hoặc Ca 1 mai (máy tự chia 0 cap offer mở 20h khác 23h; vẫn mở ô để chỉnh tay nếu tăng ca)'
      : undefined;

  return (
    <div
      title={excludedTooltip}
      className={`inline-flex items-center justify-center gap-1 rounded-md px-1 py-0.5 border ${
        isLocked
          ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700/80'
          : isShiftAutoExcluded && cellVal === 0
            ? 'bg-slate-50/70 dark:bg-slate-800/60 border-dashed border-slate-200 dark:border-slate-700'
            : 'border-transparent'
      }`}
    >
      <CapMatrixCellInput
        showStepper
        stepperLayout="vertical"
        min={0}
        max={999}
        value={cellVal}
        ariaLabel={`Cap của ${memberName} cho offer ${offerCode}`}
        decrementAriaLabel={`Giảm 1 cap của ${memberName} cho offer ${offerCode}`}
        incrementAriaLabel={`Tăng 1 cap của ${memberName} cho offer ${offerCode}`}
        onCommit={handleCommit}
        onStep={handleStep}
        className="cap-matrix-cell-input"
      />
      <button
        type="button"
        onClick={() => onToggleLockCell && onToggleLockCell(offerId, memberId)}
        aria-pressed={isLocked}
        aria-label={`${isLocked ? 'Mở khóa' : 'Ghim'} cap của ${memberName} cho offer ${offerCode}`}
        title={
          isLocked
            ? 'Đang ghim ô này (giữ nguyên khi chia tự động / xác nhận tăng ca). Bấm để mở khóa.'
            : 'Ghim cố định số cap ô này trước khi tự động chia'
        }
        className={`p-1 rounded cursor-pointer shrink-0 ${
          isLocked
            ? 'text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/60'
            : 'text-slate-400 dark:text-slate-500 hover:text-[#2563EB] dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        {isLocked ? (
          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
        ) : (
          <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
        )}
      </button>
    </div>
  );
});

const DistributionFooterAssignedCapCell = memo(function DistributionFooterAssignedCapCell({ store }) {
  const packed = useSyncExternalStore(store.subscribe, () => {
    const s = store.getSnapshot();
    return `${s.assignedTotalCap}:${s.expectedTotalCap}`;
  });
  const [assignedStr, expectedStr] = packed.split(':');
  const assignedTotalCap = Number(assignedStr) || 0;
  const expectedTotalCap = Number(expectedStr) || 0;
  return (
    <>
      <span
        className={
          assignedTotalCap === expectedTotalCap
            ? 'text-[#0F172A] dark:text-slate-100'
            : 'text-red-600 dark:text-red-400'
        }
      >
        {assignedTotalCap}
      </span>
      <span className="text-slate-500 dark:text-slate-400 font-normal"> / {expectedTotalCap}</span>
    </>
  );
});

const DistributionFooterTotalPointsCell = memo(function DistributionFooterTotalPointsCell({ store }) {
  const assignedTotalPoints = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().assignedTotalPoints
  );
  return <>{(assignedTotalPoints || 0).toLocaleString('vi-VN')} point</>;
});

const DistributionMemberCapCell = memo(function DistributionMemberCapCell({ store, memberId }) {
  const totalCap = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().memberTotalsMap[memberId]?.totalCap ?? 0
  );
  return <>{totalCap}</>;
});

const DistributionMemberPointsCell = memo(function DistributionMemberPointsCell({ store, memberId }) {
  const totalPoints = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().memberTotalsMap[memberId]?.totalPoints ?? 0
  );
  return <>{(totalPoints || 0).toLocaleString('vi-VN')} point</>;
});

function DistributionView({
  activeGroup,
  canEdit,
  onOpenLogin,
  members,
  campaigns,
  masterCampaigns = [],
  dateStateSource = 'catalog',
  matrix,
  history = [],
  stats,
  settings,
  distributionDate,
  onChangeDistributionDate,
  alternatives,
  onUpdateSettings,
  onAutoDistribute,
  onSelectAlternative,
  onCellChange,
  onCellStep = null,
  onApplyDailyOffers,
  onPublishDistribution,
  isPublishing = false,
  telegramConfigured = false,
  isTelegramDeliveredForCurrentMatrix = false,
  telegramSentAtForCurrentDate = '',
  onResendTelegram,
  onSaveHistory,
  onLookupHistoryForDate,
  onExportExcel,
  lockedCells = {},
  onToggleLockCell,
  onUnlockAllCells,
  onTransferOrSwapMemberCaps,
  canUndo = false,
  undoLabel = '',
  onUndo,
  rolloverInfo = null,
  onNavigateMembers,
  onNotify,
}) {
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [dailyOffersModalOpen, setDailyOffersModalOpen] = useState(false);
  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [mobileDistLayout, setMobileDistLayout] = useState('compact'); // 'compact' | 'table'
  const [mobileCompactGroupBy, setMobileCompactGroupBy] = useState('offer'); // 'offer' | 'member'
  const [expandedMobileKeys, setExpandedMobileKeys] = useState({});
  const isMobileViewport = useIsMobileViewport();
  const showMobileCompact = isMobileViewport && mobileDistLayout === 'compact';
  const showFullTable = !isMobileViewport || mobileDistLayout === 'table';

  const lockedCount = useMemo(() => {
    let count = 0;
    for (const camp of campaigns) {
      const row = lockedCells?.[camp.id];
      if (!row) continue;
      for (const mem of members) {
        if (row[mem.id]) count++;
      }
    }
    return count;
  }, [lockedCells, campaigns, members]);

  const sortedOffers = useMemo(() => sortOffersByPointsDesc(campaigns), [campaigns]);
  const targetDate = distributionDate || getCapDayDateString();
  const targetDateDisplay = formatIsoToDdMmYyyy(targetDate);
  const nextDate = addDaysToIso(targetDate, 1);
  const todayLabel = formatCalendarDateHeader(targetDate).shortDate;
  const nextDayLabel = formatCalendarDateHeader(nextDate).shortDate;

  const prevOrderedMembersRef = useRef([]);
  const orderedMembers = useMemo(() => {
    const next = sortMembersWorkingFirst(members, targetDate, matrix);
    const stabilized = stabilizeArrayByElementRef(prevOrderedMembersRef.current, next);
    prevOrderedMembersRef.current = stabilized;
    return stabilized;
  }, [members, targetDate, matrix]);

  const shiftConflicts = useMemo(
    () =>
      detectDistributionShiftConflicts(
        matrix,
        campaigns,
        members,
        targetDate,
        settings.useShiftMatching !== false,
        lockedCells
      ),
    [matrix, campaigns, members, targetDate, settings.useShiftMatching, lockedCells]
  );

  const missingShiftSchedules = useMemo(
    () => detectMissingShiftSchedules(members, targetDate),
    [members, targetDate]
  );

  const savedForTargetDate = useMemo(
    () => getSavedDistributionForDate(history, targetDate),
    [history, targetDate]
  );

  const hasUnsavedChanges = useMemo(
    () => hasMatrixChangesSinceSaved(savedForTargetDate, matrix, campaigns, members),
    [savedForTargetDate, matrix, campaigns, members]
  );

  const handleOpenSaveModal = useCallback(() => setSaveModalOpen(true), []);
  const handleCloseSaveModal = useCallback(() => setSaveModalOpen(false), []);
  const handleOpenDailyOffersModal = useCallback(() => setDailyOffersModalOpen(true), []);
  const handleCloseDailyOffersModal = useCallback(() => setDailyOffersModalOpen(false), []);
  const handleOpenSwapModal = useCallback(() => setSwapModalOpen(true), []);
  const handleCloseSwapModal = useCallback(() => setSwapModalOpen(false), []);
  const handleSwitchMobileLayout = useCallback((layout) => {
    startTransition(() => setMobileDistLayout(layout));
  }, []);
  const handleSwitchMobileGroupBy = useCallback((groupBy) => {
    startTransition(() => setMobileCompactGroupBy(groupBy));
  }, []);
  const toggleMobileExpandedKey = useCallback((key, defaultExpanded = false) => {
    setExpandedMobileKeys((prev) => {
      const current = prev[key] ?? defaultExpanded;
      return { ...prev, [key]: !current };
    });
  }, []);

  const validationByCampId = useMemo(() => {
    const map = {};
    for (const row of stats.campaignValidation) {
      map[row.campaignId] = row;
    }
    return map;
  }, [stats.campaignValidation]);

  const distStoreRef = useRef(null);
  if (!distStoreRef.current) {
    distStoreRef.current = createSliceStore({
      matrix,
      lockedCells,
      validationByCampId,
      memberTotalsMap: stats.memberTotalsMap,
      assignedTotalCap: stats.assignedTotalCap,
      expectedTotalCap: stats.expectedTotalCap,
      assignedTotalPoints: stats.assignedTotalPoints,
    });
  }
  useLayoutEffect(() => {
    distStoreRef.current.setState({
      matrix,
      lockedCells,
      validationByCampId,
      memberTotalsMap: stats.memberTotalsMap,
      assignedTotalCap: stats.assignedTotalCap,
      expectedTotalCap: stats.expectedTotalCap,
      assignedTotalPoints: stats.assignedTotalPoints,
    });
  }, [
    matrix,
    lockedCells,
    validationByCampId,
    stats.memberTotalsMap,
    stats.assignedTotalCap,
    stats.expectedTotalCap,
    stats.assignedTotalPoints,
  ]);

  const memberShiftMap = useMemo(() => {
    const map = new Map();
    for (const mem of members) {
      const eff = getMemberEffectiveShiftsForDay(mem, targetDate);
      map.set(mem.id, {
        eff,
        hasNextCa1: eff.nextDayShifts.includes('ca1'),
        isAvailableForCycle: isMemberAvailableForCapCycle(mem, targetDate),
      });
    }
    return map;
  }, [members, targetDate]);

  const offerEligibilityMap = useMemo(() => {
    const map = new Map();
    const useShift = settings.useShiftMatching !== false;
    for (const offer of sortedOffers) {
      const baseEligibleList = getEligibleMembersForCampaign(offer, members, targetDate, {
        useShiftMatching: false,
      });
      const baseEligibleIds = new Set(baseEligibleList.map((m) => m.id));
      const eveningOnly = useShift && isOfferShiftRestricted(offer);
      const anyEligibleHasEveningShift = eveningOnly
        ? baseEligibleList.some((m) => isMemberEligibleForOfferByShift(m, offer, targetDate))
        : false;
      const autoExcludedMemberIds = new Set();
      if (eveningOnly && anyEligibleHasEveningShift) {
        for (const mem of baseEligibleList) {
          if (!isMemberEligibleForOfferByShift(mem, offer, targetDate)) {
            autoExcludedMemberIds.add(mem.id);
          }
        }
      }
      map.set(offer.id, {
        baseEligibleIds,
        autoExcludedMemberIds,
        excludedCategory: getOfferRuleCategory(offer),
      });
    }
    return map;
  }, [sortedOffers, members, targetDate, settings.useShiftMatching]);

  const columns = useMemo(
    () => [
      {
        title: 'ID',
        dataIndex: 'code',
        key: 'code',
        fixed: 'left',
        width: 64,
        render: (code) => (
          <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
            {code}
          </span>
        ),
      },
      {
        title: 'Name',
        dataIndex: 'name',
        key: 'name',
        fixed: 'left',
        width: 175,
        render: (name, offer) => (
          <div className="min-w-0">
            <div
              className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate max-w-[158px]"
              title={name}
            >
              {name}
            </div>
            {offer.eligibilityType && offer.eligibilityType !== 'all' && (
              <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                Có điều kiện riêng
              </div>
            )}
          </div>
        ),
      },
      {
        title: 'Giờ cap chung',
        dataIndex: 'capHour',
        key: 'capHour',
        align: 'center',
        width: 112,
        render: (capHour, offer) => {
          const openHour = getOfferOpenHour(offer);
          return (
            <div className="leading-tight">
              <span className="inline-flex items-center gap-1 font-tabular font-semibold text-slate-800 dark:text-slate-200 text-xs">
                <Clock className="w-3 h-3 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                {capHour || '-'}
              </span>
              <div className="text-[10px] text-slate-400 dark:text-slate-500 font-tabular mt-0.5">
                Mở: {openHour}
              </div>
            </div>
          );
        },
      },
      {
        title: 'Tổng cap',
        dataIndex: 'totalCap',
        key: 'totalCap',
        align: 'right',
        width: 96,
        render: (targetCap, offer) => (
          <OfferAssignedTotalCell
            store={distStoreRef.current}
            offerId={offer.id}
            targetCap={targetCap}
          />
        ),
      },
      {
        title: 'Điểm/cap',
        dataIndex: 'pointsPerCap',
        key: 'pointsPerCap',
        align: 'right',
        width: 82,
        render: (pts) => (
          <span className="font-tabular font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap text-xs">
            {pts} point
          </span>
        ),
      },
      ...orderedMembers.map((mem) => {
        const shiftMeta = memberShiftMap.get(mem.id) || {
          eff: getMemberEffectiveShiftsForDay(mem, targetDate),
          hasNextCa1: false,
          isAvailableForCycle: isMemberAvailableForCapCycle(mem, targetDate),
        };
        const { eff, hasNextCa1, isAvailableForCycle } = shiftMeta;
        return {
          title: (
            <div className="min-h-[58px] flex flex-col justify-center text-center leading-tight">
              <div className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap text-xs">
                {mem.name}
                {mem.isNew ? (
                  <span className="text-[10px] font-normal text-amber-600 dark:text-amber-400 ml-0.5">
                    (Mới)
                  </span>
                ) : null}
              </div>
              <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400 whitespace-nowrap mt-0.5">
                {todayLabel}: {formatShiftShort(eff.todayShifts)}
              </div>
              <div
                className={`text-[10px] font-normal whitespace-nowrap ${
                  hasNextCa1 ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {nextDayLabel}: {hasNextCa1 ? 'Ca1' : formatShiftShort(eff.nextDayShifts)}
              </div>
              {!isAvailableForCycle && mem.active !== false && (
                <div className="text-[10px] font-semibold text-red-500 dark:text-red-400 whitespace-nowrap">
                  Không chia cap
                </div>
              )}
            </div>
          ),
          key: mem.id,
          align: 'center',
          width: canEdit ? 112 : 96,
          render: (_, offer) => {
            const eligMeta = offerEligibilityMap.get(offer.id);
            const isBaseEligible =
              mem.active !== false && Boolean(eligMeta?.baseEligibleIds.has(mem.id));
            const isShiftAutoExcluded =
              isBaseEligible && Boolean(eligMeta?.autoExcludedMemberIds.has(mem.id));
            return (
              <DistributionGridCell
                store={distStoreRef.current}
                offerId={offer.id}
                offerCode={offer.code}
                memberId={mem.id}
                memberName={mem.name}
                memActive={mem.active !== false}
                isBaseEligible={isBaseEligible}
                isAvailableForCycle={isAvailableForCycle}
                isShiftAutoExcluded={isShiftAutoExcluded}
                excludedCategory={eligMeta?.excludedCategory}
                canEdit={canEdit}
                onCellChange={onCellChange}
                onCellStep={onCellStep}
                onToggleLockCell={onToggleLockCell}
              />
            );
          },
        };
      }),
    ],
    [
      orderedMembers,
      memberShiftMap,
      targetDate,
      todayLabel,
      nextDayLabel,
      offerEligibilityMap,
      canEdit,
      onCellChange,
      onCellStep,
      onToggleLockCell,
    ]
  );

  const renderTableSummary = useCallback(
    () => (
      <Table.Summary>
        <Table.Summary.Row className="bg-[#EFF6FF] dark:bg-blue-950/50 font-semibold">
          <Table.Summary.Cell index={0} colSpan={2} className="font-semibold text-[#0F172A] dark:text-slate-100">
            Tổng cap
          </Table.Summary.Cell>
          <Table.Summary.Cell index={2} align="center" className="text-slate-400 dark:text-slate-500">
            -
          </Table.Summary.Cell>
          <Table.Summary.Cell index={3} align="right" className="font-tabular font-bold text-[#0F172A] dark:text-slate-100">
            <DistributionFooterAssignedCapCell store={distStoreRef.current} />
          </Table.Summary.Cell>
          <Table.Summary.Cell index={4} align="right" className="font-tabular text-slate-500 dark:text-slate-400">
            -
          </Table.Summary.Cell>
          {orderedMembers.map((mem, idx) => (
            <Table.Summary.Cell
              key={mem.id}
              index={5 + idx}
              align="center"
              className="font-tabular font-bold text-[#0F172A] dark:text-slate-100"
            >
              <DistributionMemberCapCell store={distStoreRef.current} memberId={mem.id} />
            </Table.Summary.Cell>
          ))}
        </Table.Summary.Row>
        <Table.Summary.Row className="bg-slate-50 dark:bg-slate-800/80 font-semibold">
          <Table.Summary.Cell index={0} colSpan={2} className="font-semibold text-slate-700 dark:text-slate-200">
            TỔNG ĐIỂM
          </Table.Summary.Cell>
          <Table.Summary.Cell index={2} align="center" className="text-slate-400 dark:text-slate-500">
            -
          </Table.Summary.Cell>
          <Table.Summary.Cell index={3} align="right" className="font-tabular font-bold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
            <DistributionFooterTotalPointsCell store={distStoreRef.current} />
          </Table.Summary.Cell>
          <Table.Summary.Cell index={4} align="right" className="font-tabular text-slate-500 dark:text-slate-400">
            -
          </Table.Summary.Cell>
          {orderedMembers.map((mem, idx) => (
            <Table.Summary.Cell
              key={mem.id}
              index={5 + idx}
              align="center"
              className="font-tabular font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap"
            >
              <DistributionMemberPointsCell store={distStoreRef.current} memberId={mem.id} />
            </Table.Summary.Cell>
          ))}
        </Table.Summary.Row>
      </Table.Summary>
    ),
    [orderedMembers]
  );

  const handlePublishClick = useCallback(() => {
    if (onPublishDistribution) {
      onPublishDistribution(targetDate);
    }
  }, [onPublishDistribution, targetDate]);

  return (
    <div className="flex flex-col gap-5 min-w-0 w-full">
      {!canEdit && (
        <Alert
          type="info"
          showIcon
          title={`Bạn đang xem ${activeGroup?.name || 'nhóm này'} ở chế độ người xem`}
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>
                Chỉ tài khoản Leader của {activeGroup?.name} mới có quyền chạy tự động chia cap và chỉnh sửa số cap trực tiếp.
              </span>
              <Button size="small" type="primary" icon={<KeyRound className="w-3.5 h-3.5" />} onClick={onOpenLogin}>
                Đăng nhập Leader
              </Button>
            </div>
          }
        />
      )}

      {/* Algorithm Configuration & Actions Bar */}
      <section className="cap-card p-4 sm:p-5 min-w-0 w-full">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            <div>
              <label htmlFor="cfg-dist-date" className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                <span>Ngày chia cap</span>
                <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500 font-tabular">
                  12h {todayLabel} → 12h {nextDayLabel}
                </span>
              </label>
              <DatePicker
                id="cfg-dist-date"
                allowClear={false}
                format="DD/MM/YYYY"
                transitionName="cap-select-dropdown"
                value={dayjs(targetDate, 'YYYY-MM-DD')}
                onChange={(val) => val && onChangeDistributionDate(val.format('YYYY-MM-DD'))}
                className="w-full font-tabular"
              />
            </div>

            <div>
              <label htmlFor="cfg-leader-priority" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Ưu tiên nhóm trưởng
              </label>
              <SafeSelect
                id="cfg-leader-priority"
                disabled={!canEdit}
                value={settings.leaderPriority}
                onChange={(val) => onUpdateSettings((prev) => ({ ...prev, leaderPriority: val }))}
                className="w-full"
                options={[
                  { value: 'normal', label: 'Bình thường' },
                  { value: 'low', label: 'Thấp' },
                  { value: 'medium', label: 'Vừa' },
                  { value: 'high', label: 'Cao' },
                ]}
              />
            </div>

            <div>
              <label htmlFor="cfg-new-member" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Thành viên mới
              </label>
              <SafeSelect
                id="cfg-new-member"
                disabled={!canEdit}
                value={settings.newMemberMode}
                onChange={(val) => onUpdateSettings((prev) => ({ ...prev, newMemberMode: val }))}
                className="w-full"
                options={[
                  { value: 'less', label: 'Ít hơn' },
                  { value: 'normal', label: 'Bình thường' },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:shrink-0">
            <Button
              type="primary"
              size="large"
              disabled={!canEdit}
              icon={<Sparkles className="w-4 h-4" />}
              onClick={onAutoDistribute}
              className="font-semibold whitespace-nowrap flex-1 sm:flex-initial"
            >
              Tự động chia cap
            </Button>
            {canEdit && onUndo && (
              <Tooltip title={canUndo ? `Hoàn tác: ${undoLabel}` : 'Chưa có thao tác nào để hoàn tác'}>
                <Button
                  size="large"
                  disabled={!canUndo}
                  icon={<Undo2 className="w-4 h-4" />}
                  onClick={onUndo}
                  className="whitespace-nowrap"
                >
                  Hoàn tác
                </Button>
              </Tooltip>
            )}
            {canEdit && onTransferOrSwapMemberCaps && (
              <Tooltip title="Đổi toàn bộ cap giữa 2 thành viên">
                <Button
                  size="large"
                  disabled={campaigns.length === 0 || orderedMembers.length < 2}
                  icon={<ArrowLeftRight className="w-4 h-4" />}
                  onClick={handleOpenSwapModal}
                  className="whitespace-nowrap"
                >
                  Đổi cap
                </Button>
              </Tooltip>
            )}
            {canEdit && onUnlockAllCells && (
              <Tooltip title={lockedCount > 0 ? 'Bấm để mở khóa tất cả ô đang ghim' : 'Chưa có ô nào đang ghim'}>
                <Button
                  size="large"
                  disabled={lockedCount === 0}
                  icon={<Unlock className="w-4 h-4" />}
                  onClick={onUnlockAllCells}
                  className="whitespace-nowrap min-w-[140px]"
                >
                  Mở khóa ({lockedCount} ô)
                </Button>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Alternative Candidate Switcher */}
        {canEdit && alternatives && alternatives.length > 1 && (
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Phương án gợi ý:</span>
            {alternatives.map((alt, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSelectAlternative(alt.matrix)}
                className="px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:border-blue-300 dark:hover:border-blue-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer font-tabular"
              >
                Phương án {idx + 1} · Lệch cap: {alt.stats.capSpread} · Lệch điểm: {alt.stats.pointSpread} point
              </button>
            ))}
          </div>
        )}
      </section>

      {missingShiftSchedules.hasMissing && (
        <Alert
          type="warning"
          showIcon
          title={`Có ${missingShiftSchedules.missingMembers.length} thành viên chưa có lịch ca cho ${todayLabel} hoặc ${nextDayLabel}`}
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>
                Thiếu lịch ca:{' '}
                {missingShiftSchedules.missingMembers
                  .slice(0, 5)
                  .map((m) => {
                    const parts = [];
                    if (m.missingToday) parts.push(todayLabel);
                    if (m.missingTomorrow) parts.push(nextDayLabel);
                    return `${m.name} (thiếu ${parts.join(' & ')})`;
                  })
                  .join(', ')}
                {missingShiftSchedules.missingMembers.length > 5 ? '...' : ''}. Hệ thống đang tạm dùng ca mặc định của thành viên thay vì mặc định đủ 3 ca — nên cập nhật lịch trước khi lưu.
              </span>
              {onNavigateMembers && (
                <Button size="small" onClick={onNavigateMembers}>
                  Cập nhật lịch ca
                </Button>
              )}
            </div>
          }
        />
      )}

      {canEdit && shiftConflicts.hasConflicts && (
        <Alert
          type="warning"
          showIcon
          title="Lịch ca làm vừa thay đổi so với bảng chia cap hiện tại"
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>
                {shiftConflicts.unavailableWithCap.length > 0 &&
                  `Có thành viên đang nghỉ chu kỳ nhưng vẫn giữ cap (${shiftConflicts.unavailableWithCap.map((x) => `${x.name}: ${x.cap}`).join(', ')}). `}
                {shiftConflicts.nonCa3OnEvening.length > 0 &&
                  `Có thành viên chưa khớp điều kiện ca cho offer mở 20h+ (${shiftConflicts.nonCa3OnEvening.slice(0, 3).map((x) => `${x.name} - ${x.offerCode}`).join(', ')}). Nếu tự bù tăng ca, hãy bấm biểu tượng Ghim trên ô đó để giữ nguyên.`}
              </span>
              <Button size="small" type="primary" onClick={onAutoDistribute}>
                Chia lại cho khớp ca
              </Button>
            </div>
          }
        />
      )}

      {/* Distribution Matrix Table */}
      <section className="cap-card p-4 sm:p-5 min-w-0 w-full">
        <div className="flex flex-col gap-2.5 mb-4">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
                Bảng kết quả phân chia cap ngày {targetDateDisplay} – {activeGroup?.name}
              </h2>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full xl:w-auto xl:shrink-0">
              {canEdit && (
                <>
                  <Button
                    icon={<ListChecks className="w-4 h-4" />}
                    disabled={isPublishing}
                    onClick={handleOpenDailyOffersModal}
                    className="whitespace-nowrap w-full sm:w-auto"
                  >
                    Chọn offer ngày
                  </Button>
                  <Button
                    type="primary"
                    icon={<Save className="w-4 h-4" />}
                    loading={isPublishing}
                    disabled={isPublishing}
                    onClick={handlePublishClick}
                    className="font-semibold whitespace-nowrap w-full sm:w-auto"
                  >
                    Lưu bảng chia cap
                  </Button>
                  {settings.telegramEnabled && onResendTelegram && (
                    <Button
                      icon={<Send className="w-3.5 h-3.5" />}
                      loading={isPublishing}
                      disabled={isPublishing}
                      onClick={onResendTelegram}
                      className="whitespace-nowrap w-full sm:w-auto sm:min-w-[144px]"
                    >
                      {isTelegramDeliveredForCurrentMatrix ? 'Gửi lại Telegram' : 'Gửi Telegram'}
                    </Button>
                  )}
                  <Button
                    disabled={isPublishing}
                    onClick={handleOpenSaveModal}
                    className="whitespace-nowrap w-full sm:w-auto"
                  >
                    Lưu kèm ghi chú
                  </Button>
                </>
              )}
              <Button
                type="primary"
                ghost
                icon={<FileSpreadsheet className="w-4 h-4" />}
                onClick={onExportExcel}
                className="w-full sm:w-auto"
              >
                Xuất Excel
              </Button>
            </div>
          </div>

          <div className="min-h-[22px] flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
            <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
              <ListChecks className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
              {dateStateSource === 'draft'
                ? `Bộ offer riêng ngày ${todayLabel} (${sortedOffers.length} offer)`
                : dateStateSource === 'history'
                ? `Theo bản đã lưu ngày ${todayLabel} (${sortedOffers.length} offer)`
                : `Khởi tạo từ Kho offer (${sortedOffers.length} offer)`}
            </span>

            {!savedForTargetDate ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Bản nháp ngày {todayLabel} chưa lưu — bấm &quot;Lưu bảng chia cap&quot; để lưu vào lịch sử và hiển thị bên Dashboard.
              </span>
            ) : hasUnsavedChanges ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Đang có thay đổi mới chưa lưu — bấm &quot;Lưu bảng chia cap&quot; để cập nhật lịch sử và Dashboard.
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Đã lưu vào lịch sử &amp; hiển thị bên Dashboard lúc{' '}
                {formatVietnamTimeHHMM(savedForTargetDate.savedAt)}.
              </span>
            )}

            {settings.telegramEnabled && (
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  isTelegramDeliveredForCurrentMatrix
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                <Send className="w-3 h-3 shrink-0" aria-hidden="true" />
                {!telegramConfigured
                  ? 'Telegram chưa đủ Bot/Chat ID'
                  : isTelegramDeliveredForCurrentMatrix
                  ? `Đã gửi Telegram${
                      telegramSentAtForCurrentDate
                        ? ` lúc ${formatVietnamTimeHHMM(telegramSentAtForCurrentDate)}`
                        : ''
                    }`
                  : 'Chưa gửi Telegram cho bản này'}
              </span>
            )}
          </div>

          {/* Mobile Layout Switcher (< md only) */}
          <div className="flex flex-wrap md:hidden items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => handleSwitchMobileLayout('compact')}
                aria-pressed={mobileDistLayout === 'compact'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileDistLayout === 'compact'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                Thu gọn
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMobileLayout('table')}
                aria-pressed={mobileDistLayout === 'table'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileDistLayout === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                Bảng đầy đủ
              </button>
            </div>

            {mobileDistLayout === 'compact' && (
              <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => handleSwitchMobileGroupBy('offer')}
                  aria-pressed={mobileCompactGroupBy === 'offer'}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                    mobileCompactGroupBy === 'offer'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Theo Offer
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMobileGroupBy('member')}
                  aria-pressed={mobileCompactGroupBy === 'member'}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                    mobileCompactGroupBy === 'member'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Theo Thành viên
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mobile Compact View (< md when mobileDistLayout === 'compact') */}
        {showMobileCompact && (
          <div className="flex flex-col gap-3 md:hidden" data-testid="distribution-mobile-compact">
            {/* Compact Totals Banner */}
            <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-center font-tabular">
              <div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Tổng cap</div>
                <div
                  className={`text-sm font-bold ${
                    stats.assignedTotalCap === stats.expectedTotalCap
                      ? 'text-slate-900 dark:text-slate-100'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {stats.assignedTotalCap}/{stats.expectedTotalCap}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Tổng điểm</div>
                <div className="text-sm font-bold text-[#2563EB] dark:text-blue-400">
                  {stats.assignedTotalPoints.toLocaleString('vi-VN')} pt
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Độ lệch</div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                  {stats.capSpread} cap · {stats.pointSpread} pt
                </div>
              </div>
            </div>

            {sortedOffers.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Chưa có offer nào được chọn cho ngày này.
              </div>
            ) : mobileCompactGroupBy === 'offer' ? (
              <div className="flex flex-col gap-2.5">
                {sortedOffers.map((offer) => {
                  const val = validationByCampId[offer.id];
                  const isOk = val && val.status === 'valid';
                  const openHour = getOfferOpenHour(offer);
                  const eligMeta = offerEligibilityMap.get(offer.id);
                  const isExpanded = expandedMobileKeys[`offer-${offer.id}`] ?? true;

                  const visibleMembers = orderedMembers.filter((mem) => {
                    const cellVal = matrix[offer.id]?.[mem.id] ?? 0;
                    const isLocked = Boolean(lockedCells?.[offer.id]?.[mem.id]);
                    const isBaseEligible =
                      mem.active !== false && Boolean(eligMeta?.baseEligibleIds.has(mem.id));
                    return canEdit ? isBaseEligible || cellVal > 0 || isLocked : cellVal > 0;
                  });

                  return (
                    <div
                      key={offer.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleMobileExpandedKey(`offer-${offer.id}`, true)}
                        className="w-full p-3 text-left flex items-start justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/50 cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100">
                              {offer.code}
                            </span>
                            <span className="text-[11px] font-tabular text-slate-500 dark:text-slate-400">
                              Mở: {openHour} · Cap: {offer.capHour || '-'} · {offer.pointsPerCap} pt
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-0.5 line-clamp-1">
                            {offer.name}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="text-right font-tabular">
                            <div
                              className={`text-sm font-bold ${
                                isOk ? 'text-slate-900 dark:text-slate-100' : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {val ? val.assignedCap : 0}/{offer.totalCap}
                            </div>
                            {!isOk && val && (
                              <div className="text-[10px] font-semibold text-red-600 dark:text-red-400">
                                {val.diff > 0 ? `+${val.diff}` : val.diff}
                              </div>
                            )}
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="p-2.5 divide-y divide-slate-100 dark:divide-slate-800">
                          {visibleMembers.length === 0 ? (
                            <div className="py-2 text-center text-xs text-slate-400 dark:text-slate-500">
                              Chưa chia cap cho thành viên nào.
                            </div>
                          ) : (
                            visibleMembers.map((mem) => {
                              const cellVal = matrix[offer.id]?.[mem.id] ?? 0;
                              const isLocked = Boolean(lockedCells?.[offer.id]?.[mem.id]);
                              const shiftMeta = memberShiftMap.get(mem.id);
                              const isShiftAutoExcluded = Boolean(eligMeta?.autoExcludedMemberIds.has(mem.id));

                              return (
                                <div
                                  key={mem.id}
                                  className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                                      {mem.name}
                                      {mem.isNew ? (
                                        <span className="text-[10px] font-normal text-amber-600 dark:text-amber-400 ml-1">
                                          (Mới)
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="text-[10px] text-slate-400 dark:text-slate-500 font-tabular truncate">
                                      {todayLabel}: {formatShiftShort(shiftMeta?.eff?.todayShifts)} · {nextDayLabel}:{' '}
                                      {shiftMeta?.hasNextCa1 ? 'Ca1' : formatShiftShort(shiftMeta?.eff?.nextDayShifts)}
                                      {isShiftAutoExcluded && cellVal === 0 ? ' · Nghỉ ca hợp lệ' : ''}
                                    </div>
                                  </div>

                                  {canEdit ? (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <CapMatrixCellInput
                                        compact
                                        showStepper
                                        min={0}
                                        max={999}
                                        value={cellVal}
                                        ariaLabel={`Cap của ${mem.name} cho offer ${offer.code}`}
                                        decrementAriaLabel={`Giảm cap ${mem.name}`}
                                        incrementAriaLabel={`Tăng cap ${mem.name}`}
                                        onCommit={(nextVal) => onCellChange(offer.id, mem.id, nextVal)}
                                        onStep={
                                          onCellStep
                                            ? (delta) => onCellStep(offer.id, mem.id, delta)
                                            : null
                                        }
                                      />
                                      <button
                                        type="button"
                                        onClick={() => onToggleLockCell && onToggleLockCell(offer.id, mem.id)}
                                        aria-pressed={isLocked}
                                        aria-label={`${isLocked ? 'Mở khóa' : 'Ghim'} cap của ${mem.name}`}
                                        className={`w-7 h-7 rounded-md border flex items-center justify-center cursor-pointer ${
                                          isLocked
                                            ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400'
                                            : 'border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                                        }`}
                                      >
                                        {isLocked ? (
                                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                        ) : (
                                          <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                                        )}
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="font-tabular text-sm font-bold text-[#1D4ED8] dark:text-blue-400 shrink-0">
                                      {cellVal} cap
                                    </span>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {orderedMembers.map((mem) => {
                  const mStat = stats.memberTotalsMap[mem.id] || { totalCap: 0, totalPoints: 0 };
                  const shiftMeta = memberShiftMap.get(mem.id);
                  const isExpanded = Boolean(expandedMobileKeys[`mem-${mem.id}`]);
                  const memberOffers = sortedOffers.filter((offer) => {
                    const cellVal = matrix[offer.id]?.[mem.id] ?? 0;
                    const isLocked = Boolean(lockedCells?.[offer.id]?.[mem.id]);
                    const eligMeta = offerEligibilityMap.get(offer.id);
                    const isBaseEligible =
                      mem.active !== false && Boolean(eligMeta?.baseEligibleIds.has(mem.id));
                    return canEdit ? isBaseEligible || cellVal > 0 || isLocked : cellVal > 0;
                  });

                  return (
                    <div
                      key={mem.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleMobileExpandedKey(`mem-${mem.id}`, false)}
                        className="w-full p-3 text-left flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/50 cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {mem.name}
                            {mem.isNew ? (
                              <span className="text-[11px] font-normal text-amber-600 dark:text-amber-400 ml-1">
                                (Mới)
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-tabular truncate mt-0.5">
                            {todayLabel}: {formatShiftShort(shiftMeta?.eff?.todayShifts)} · {nextDayLabel}:{' '}
                            {shiftMeta?.hasNextCa1 ? 'Ca1' : formatShiftShort(shiftMeta?.eff?.nextDayShifts)}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right font-tabular">
                            <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {mStat.totalCap} cap
                            </div>
                            <div className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400">
                              {mStat.totalPoints.toLocaleString('vi-VN')} pt
                            </div>
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="p-2.5 divide-y divide-slate-100 dark:divide-slate-800">
                          {memberOffers.length === 0 ? (
                            <div className="py-2 text-center text-xs text-slate-400 dark:text-slate-500">
                              Không có offer khả dụng cho thành viên này.
                            </div>
                          ) : (
                            memberOffers.map((offer) => {
                              const cellVal = matrix[offer.id]?.[mem.id] ?? 0;
                              const isLocked = Boolean(lockedCells?.[offer.id]?.[mem.id]);
                              return (
                                <div
                                  key={offer.id}
                                  className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 font-tabular truncate">
                                      {offer.code} · {offer.capHour || '-'} ({offer.pointsPerCap} pt)
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {offer.name}
                                    </div>
                                  </div>

                                  {canEdit ? (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <CapMatrixCellInput
                                        compact
                                        showStepper
                                        min={0}
                                        max={999}
                                        value={cellVal}
                                        ariaLabel={`Cap của ${mem.name} cho offer ${offer.code}`}
                                        decrementAriaLabel={`Giảm cap ${offer.code}`}
                                        incrementAriaLabel={`Tăng cap ${offer.code}`}
                                        onCommit={(nextVal) => onCellChange(offer.id, mem.id, nextVal)}
                                        onStep={
                                          onCellStep
                                            ? (delta) => onCellStep(offer.id, mem.id, delta)
                                            : null
                                        }
                                      />
                                      <button
                                        type="button"
                                        onClick={() => onToggleLockCell && onToggleLockCell(offer.id, mem.id)}
                                        aria-pressed={isLocked}
                                        aria-label={`${isLocked ? 'Mở khóa' : 'Ghim'} cap ${offer.code}`}
                                        className={`w-7 h-7 rounded-md border flex items-center justify-center cursor-pointer ${
                                          isLocked
                                            ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400'
                                            : 'border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                                        }`}
                                      >
                                        {isLocked ? (
                                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                        ) : (
                                          <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                                        )}
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="font-tabular text-sm font-bold text-[#1D4ED8] dark:text-blue-400 shrink-0">
                                      {cellVal} cap
                                    </span>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {showFullTable && (
          <div className={mobileDistLayout === 'compact' ? 'hidden md:block' : 'block'}>
            <Table
              dataSource={sortedOffers}
              columns={columns}
              rowKey="id"
              tableLayout="fixed"
              pagination={false}
              size="small"
              bordered
              scroll={{ x: Math.max(990, 600 + orderedMembers.length * 112) }}
              locale={{
                emptyText:
                  'Chưa có offer nào được chọn cho ngày này. Bấm "Chọn offer ngày" hoặc bật offer bên Quản lý offer.',
              }}
              summary={renderTableSummary}
            />
          </div>
        )}
      </section>

      <SaveHistoryModal
        open={saveModalOpen}
        onClose={handleCloseSaveModal}
        targetDate={targetDate}
        history={history}
        settings={settings}
        telegramConfigured={telegramConfigured}
        sortedOffersCount={sortedOffers.length}
        stats={stats}
        matrix={matrix}
        campaigns={campaigns}
        onSaveHistory={onSaveHistory}
        onLookupHistoryForDate={onLookupHistoryForDate}
      />

      <DailyOfferPickerModal
        open={dailyOffersModalOpen}
        onClose={handleCloseDailyOffersModal}
        targetDate={targetDate}
        targetDateDisplay={targetDateDisplay}
        todayLabel={todayLabel}
        masterCampaigns={masterCampaigns}
        campaigns={campaigns}
        matrix={matrix}
        members={members}
        validationByCampId={validationByCampId}
        onApplyDailyOffers={onApplyDailyOffers}
      />

      <MemberCapTransferModal
        open={swapModalOpen}
        onClose={handleCloseSwapModal}
        orderedMembers={orderedMembers}
        campaigns={campaigns}
        matrix={matrix}
        stats={stats}
        todayLabel={todayLabel}
        memberShiftMap={memberShiftMap}
        onConfirm={onTransferOrSwapMemberCaps}
      />
    </div>
  );
}

export default memo(DistributionView);
