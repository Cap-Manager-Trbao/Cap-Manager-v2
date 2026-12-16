import React, { memo, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Input,
  Modal,
  Table,
  Tooltip,
} from 'antd';
import dayjs from 'dayjs';
import SafeSelect from './SafeSelect.jsx';
import CapMatrixCellInput from './CapMatrixCellInput.jsx';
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
  RefreshCw,
  Search,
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
  transferOrSwapMemberCaps,
} from '../utils/capAlgorithm.js';
import {
  getSavedDistributionForDate,
  hasMatrixChangesSinceSaved,
} from '../utils/dashboardSchedule.js';
import {
  applyQuickDailyOfferSelection,
  buildQuickDailyOfferList,
} from '../utils/dailyDrafts.js';
import { createSliceStore, stabilizeArrayByElementRef } from '../utils/matrixStore.js';
import {
  addDaysToIso,
  formatCalendarDateHeader,
  formatIsoToDdMmYyyy,
  formatVietnamTimeHHMM,
  getTodayDateString,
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

const isClosedModalPropsEqual = (prev, next) =>
  !prev.open && !next.open && prev.onClose === next.onClose;

const SaveHistoryModalBody = function SaveHistoryModalBody({
  onClose,
  targetDate,
  history,
  settings,
  telegramConfigured,
  sortedOffersCount,
  stats,
  matrix,
  campaigns,
  onSaveHistory,
  savingHistory,
  setSavingHistory,
}) {
  const [saveDate, setSaveDate] = useState(targetDate);
  const [saveNote, setSaveNote] = useState('');
  const [sendTelegramOnSave, setSendTelegramOnSave] = useState(Boolean(settings?.telegramEnabled));

  useEffect(() => {
    setSaveDate(targetDate);
    setSaveNote('');
    setSendTelegramOnSave(Boolean(settings?.telegramEnabled));
  }, [targetDate, settings?.telegramEnabled]);

  const existingSameDay = useMemo(
    () => history.find((h) => h.date === saveDate) || null,
    [history, saveDate]
  );

  const handleConfirmSave = async (overwriteHistoryId = null) => {
    if (!saveDate || savingHistory) return;
    setSavingHistory(true);
    try {
      const shouldSendTelegram = Boolean(settings?.telegramEnabled && sendTelegramOnSave);
      const ok = await onSaveHistory(
        saveDate,
        saveNote,
        matrix,
        overwriteHistoryId,
        null,
        {
          sendTelegram: shouldSendTelegram,
          overrideCampaigns: campaigns,
        }
      );
      if (ok !== false) {
        onClose();
        setSaveNote('');
      }
    } finally {
      setSavingHistory(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 py-2">
      <div>
        <label htmlFor="history-save-date" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
          Ngày thực hiện
        </label>
        <DatePicker
          id="history-save-date"
          allowClear={false}
          format="DD/MM/YYYY"
          transitionName="cap-select-dropdown"
          value={dayjs(saveDate || targetDate, 'YYYY-MM-DD')}
          onChange={(val) => val && setSaveDate(val.format('YYYY-MM-DD'))}
          className="w-full font-tabular"
        />
      </div>

      {existingSameDay && (
        <Alert
          type="warning"
          showIcon
          title={`Đã có bản lưu lịch sử cho ngày ${formatIsoToDdMmYyyy(saveDate)}`}
          description={
            <span className="text-xs">
              Bản trước đó lưu lúc{' '}
              <strong className="font-tabular">
                {formatVietnamTimeHHMM(existingSameDay.savedAt)}
              </strong>{' '}
              ({existingSameDay.stats?.assignedTotalCap ?? 0} cap
              {existingSameDay.note ? ` · "${existingSameDay.note}"` : ''}). Bạn có thể ghi đè bản cũ để tránh trùng hoặc lưu thêm bản mới.
            </span>
          }
        />
      )}

      <div>
        <label htmlFor="history-save-note" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
          Ghi chú (không bắt buộc)
        </label>
        <Input
          id="history-save-note"
          placeholder="Ví dụ: Chia ca tối ngày 20/11"
          value={saveNote}
          onChange={(e) => setSaveNote(e.target.value)}
        />
      </div>
      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 font-tabular">
        Tổng offer: {sortedOffersCount} · Tổng cap: {stats.assignedTotalCap}/{stats.expectedTotalCap} · Tổng điểm: {stats.assignedTotalPoints.toLocaleString('vi-VN')} point
      </div>
      {settings?.telegramEnabled && (
        <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60">
          <Checkbox
            checked={sendTelegramOnSave}
            onChange={(e) => setSendTelegramOnSave(e.target.checked)}
          >
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
              Gửi ảnh bảng chia cap về Group Telegram
            </span>
          </Checkbox>
          <div className="text-xs text-slate-500 dark:text-slate-400 pl-6 mt-1">
            {!telegramConfigured
              ? 'Nhóm chưa cấu hình đủ Bot/Chat ID trong Cài đặt.'
              : existingSameDay
              ? 'Sẽ gửi kèm ảnh bảng mới cùng thông báo Cập nhật cap vào Group Telegram.'
              : 'Sẽ gửi kèm ảnh bảng chia cap mới vào Group Telegram.'}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
        <Button disabled={savingHistory} onClick={onClose}>
          Hủy
        </Button>
        {existingSameDay ? (
          <>
            <Button disabled={savingHistory} onClick={() => handleConfirmSave(null)}>
              Lưu thêm bản mới
            </Button>
            <Button
              type="primary"
              loading={savingHistory}
              onClick={() => handleConfirmSave(existingSameDay.id)}
            >
              Ghi đè bản ngày này
            </Button>
          </>
        ) : (
          <Button
            type="primary"
            loading={savingHistory}
            onClick={() => handleConfirmSave(null)}
          >
            Lưu kết quả
          </Button>
        )}
      </div>
    </div>
  );
};

const SaveHistoryModal = memo(function SaveHistoryModal(props) {
  const [savingHistory, setSavingHistory] = useState(false);

  return (
    <Modal
      title="Lưu kết quả chia cap vào lịch sử"
      open={props.open}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
      onCancel={() => {
        if (!savingHistory) props.onClose();
      }}
      footer={null}
    >
      {props.open ? (
        <SaveHistoryModalBody
          {...props}
          savingHistory={savingHistory}
          setSavingHistory={setSavingHistory}
        />
      ) : null}
    </Modal>
  );
}, isClosedModalPropsEqual);

function getCatalogSyncDiffParts(row) {
  if (!row?.inCatalog || !row?.checked) return [];
  const parts = [];
  if (row.catalogTotalCap !== undefined && row.totalCap !== row.catalogTotalCap) {
    parts.push(`Cap ${row.catalogTotalCap} → ${row.totalCap}`);
  }
  if (row.catalogPointsPerCap !== undefined && row.pointsPerCap !== row.catalogPointsPerCap) {
    parts.push(`Điểm ${row.catalogPointsPerCap} → ${row.pointsPerCap}`);
  }
  const effectiveOpenHour = String(row.openHour || '').trim() || row.catalogOpenHour;
  if (row.catalogOpenHour !== undefined && effectiveOpenHour !== row.catalogOpenHour) {
    parts.push(`Mở ${row.catalogOpenHour} → ${effectiveOpenHour}`);
  }
  const effectiveCapHour = String(row.capHour || '').trim() || row.catalogCapHour;
  if (row.catalogCapHour !== undefined && effectiveCapHour !== row.catalogCapHour) {
    parts.push(`Giờ cap ${row.catalogCapHour} → ${effectiveCapHour}`);
  }
  return parts;
}

const DailyOfferPickerModalBody = function DailyOfferPickerModalBody({
  onClose,
  targetDate,
  targetDateDisplay,
  todayLabel,
  masterCampaigns,
  campaigns,
  matrix,
  members,
  validationByCampId,
  onApplyDailyOffers,
  dailyOfferSaving,
  setDailyOfferSaving,
}) {
  const isMobile = useIsMobileViewport();
  const [dailyOfferItems, setDailyOfferItems] = useState(() => {
    const catalog = masterCampaigns.length > 0 ? masterCampaigns : campaigns;
    return buildQuickDailyOfferList(catalog, campaigns);
  });
  const dailyOfferItemsRef = useRef(dailyOfferItems);
  dailyOfferItemsRef.current = dailyOfferItems;
  const [dailyOfferSearch, setDailyOfferSearch] = useState('');
  const deferredSearch = useDeferredValue(dailyOfferSearch);

  useEffect(() => {
    const catalog = masterCampaigns.length > 0 ? masterCampaigns : campaigns;
    const nextList = buildQuickDailyOfferList(catalog, campaigns);
    dailyOfferItemsRef.current = nextList;
    setDailyOfferItems(nextList);
    setDailyOfferSearch('');
  }, [masterCampaigns, campaigns]);

  const updateDailyOfferItems = useCallback((updater) => {
    setDailyOfferItems((prev) => {
      const next = updater(prev);
      dailyOfferItemsRef.current = next;
      return next;
    });
  }, []);

  const updateRowField = useCallback(
    (rowId, patch) => {
      updateDailyOfferItems((prev) =>
        prev.map((it) => (it.id === rowId ? { ...it, ...patch } : it))
      );
    },
    [updateDailyOfferItems]
  );

  const commitRowCapHourBlur = useCallback(
    (row) => {
      const cleaned = String(row.capHour || '').trim().slice(0, 20) || '10h';
      if (cleaned !== row.capHour) {
        updateRowField(row.id, { capHour: cleaned });
      }
    },
    [updateRowField]
  );

  const commitRowOpenHourBlur = useCallback(
    (row) => {
      const raw = String(row.openHour || '').trim().slice(0, 20);
      const fallback =
        getOfferOpenHour({
          capHour: String(row.capHour || '').trim() || '10h',
          timeWindow: row.timeWindow,
        }) || 'Cả ngày';
      const cleaned = raw || fallback;
      if (cleaned !== row.openHour) {
        updateRowField(row.id, { openHour: cleaned });
      }
    },
    [updateRowField]
  );

  const filteredDailyOfferItems = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return dailyOfferItems;
    return dailyOfferItems.filter(
      (item) =>
        String(item.code || '').toLowerCase().includes(q) ||
        String(item.name || '').toLowerCase().includes(q)
    );
  }, [dailyOfferItems, deferredSearch]);

  const dailyOfferSummary = useMemo(() => {
    let selectedCount = 0;
    let totalCap = 0;
    let totalPoints = 0;
    for (const item of dailyOfferItems) {
      if (!item.checked) continue;
      selectedCount++;
      const cap = Math.max(0, Number(item.totalCap) || 0);
      totalCap += cap;
      totalPoints += cap * (Number(item.pointsPerCap) || 0);
    }
    return { selectedCount, totalCap, totalPoints };
  }, [dailyOfferItems]);

  const handleApplyDailyOfferModal = async () => {
    if (!onApplyDailyOffers || dailyOfferSaving) return;
    setDailyOfferSaving(true);
    try {
      const latestItems = dailyOfferItemsRef.current;
      const catalog = masterCampaigns.length > 0 ? masterCampaigns : campaigns;
      const next = applyQuickDailyOfferSelection({
        catalogCampaigns: catalog,
        currentDateCampaigns: campaigns,
        currentDateMatrix: matrix,
        members,
        selectionItems: latestItems,
      });
      const ok = await onApplyDailyOffers(
        targetDate,
        next.campaigns,
        next.matrix,
        latestItems
      );
      if (ok !== false) {
        onClose();
      }
    } finally {
      setDailyOfferSaving(false);
    }
  };

  const modalColumns = useMemo(
    () => [
      {
        title: 'Chọn',
        key: 'checked',
        width: 52,
        align: 'center',
        render: (_, row) => (
          <Checkbox
            checked={row.checked}
            aria-label={`Chọn offer ${row.code}`}
            onChange={(e) => updateRowField(row.id, { checked: e.target.checked })}
          />
        ),
      },
      {
        title: 'ID',
        dataIndex: 'code',
        key: 'code',
        width: 74,
        render: (code) => (
          <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100 text-xs">{code}</span>
        ),
      },
      {
        title: 'Tên offer',
        dataIndex: 'name',
        key: 'name',
        render: (name, row) => {
          const currentAssigned = validationByCampId[row.id]?.assignedCap || 0;
          const syncDiffParts = getCatalogSyncDiffParts(row);
          return (
            <div className="min-w-0">
              <div
                className={`text-xs font-medium truncate ${
                  row.checked ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'
                }`}
                title={name}
              >
                {name}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                {row.catalogHidden && (
                  <span
                    className={
                      row.checked
                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                        : undefined
                    }
                  >
                    {row.checked
                      ? 'Sẽ bật hiện bên Quản lý offer'
                      : 'Đang ẩn ở Quản lý offer'}
                  </span>
                )}
                {syncDiffParts.length > 0 && (
                  <span className="text-amber-600 dark:text-amber-400 font-tabular font-medium">
                    Đồng bộ Quản lý offer: {syncDiffParts.join(' · ')}
                  </span>
                )}
                {!row.inCatalog && <span>Offer riêng của ngày này</span>}
                {currentAssigned > 0 && (
                  <span className="text-[#2563EB] dark:text-blue-400 font-tabular">
                    Đang chia {currentAssigned} cap trên bảng
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        title: 'Giờ mở',
        key: 'openHour',
        width: 112,
        align: 'center',
        render: (_, row) => (
          <Input
            size="small"
            maxLength={20}
            disabled={!row.checked}
            value={row.openHour}
            placeholder="Cả ngày"
            aria-label={`Giờ mở offer cho ${row.code}`}
            onChange={(e) => updateRowField(row.id, { openHour: e.target.value })}
            onBlur={() => commitRowOpenHourBlur(row)}
            className="text-center font-tabular text-xs"
          />
        ),
      },
      {
        title: 'Giờ cap chung',
        key: 'capHour',
        width: 108,
        align: 'center',
        render: (_, row) => (
          <Input
            size="small"
            maxLength={20}
            disabled={!row.checked}
            value={row.capHour}
            placeholder="10h"
            aria-label={`Giờ cap chung cho ${row.code}`}
            onChange={(e) => updateRowField(row.id, { capHour: e.target.value })}
            onBlur={() => commitRowCapHourBlur(row)}
            className="text-center font-tabular text-xs"
          />
        ),
      },
      {
        title: 'Điểm/cap',
        key: 'pointsPerCap',
        width: 108,
        align: 'right',
        render: (_, row) => (
          <CapMatrixCellInput
            min={0}
            max={100000}
            disabled={!row.checked}
            ariaLabel={`Điểm/cap cho ${row.code}`}
            value={row.pointsPerCap}
            onCommit={(nextPoints) => updateRowField(row.id, { pointsPerCap: nextPoints })}
            className="w-20"
          />
        ),
      },
      {
        title: `Số cap (${todayLabel})`,
        key: 'totalCap',
        width: 112,
        align: 'right',
        render: (_, row) => (
          <CapMatrixCellInput
            min={0}
            max={10000}
            disabled={!row.checked}
            ariaLabel={`Số cap ngày ${todayLabel} cho ${row.code}`}
            value={row.totalCap}
            onCommit={(nextCap) => updateRowField(row.id, { totalCap: nextCap })}
            className="w-20"
          />
        ),
      },
    ],
    [validationByCampId, todayLabel, updateRowField, commitRowOpenHourBlur, commitRowCapHourBlur]
  );

  return (
    <div className={`flex flex-col gap-2.5 sm:gap-3 pt-1 ${isMobile ? 'max-h-[76vh] min-h-0' : ''}`}>
      <p className="text-xs text-slate-600 dark:text-slate-300 m-0">
        Tick chọn các offer chạy trong ngày <strong>{targetDateDisplay}</strong> và chỉnh nhanh{' '}
        <strong>Số cap, Điểm/cap, Giờ mở, Giờ cap chung</strong>. Các offer được chọn sẽ tự động{' '}
        <strong>bật hiện và đồng bộ thông tin sang Quản lý offer</strong> (không ảnh hưởng các ngày đã lưu khác).
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          value={dailyOfferSearch}
          onChange={(e) => setDailyOfferSearch(e.target.value)}
          placeholder="Tìm theo mã ID hoặc tên offer..."
          prefix={<Search className="w-3.5 h-3.5 text-slate-400" />}
          allowClear
          className="w-full sm:flex-1 sm:min-w-[220px]"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="small"
            onClick={() =>
              updateDailyOfferItems((prev) => prev.map((it) => ({ ...it, checked: true })))
            }
          >
            Chọn tất cả
          </Button>
          <Button
            size="small"
            onClick={() =>
              updateDailyOfferItems((prev) => prev.map((it) => ({ ...it, checked: false })))
            }
          >
            Bỏ chọn hết
          </Button>
          <Button
            size="small"
            icon={<RefreshCw className="w-3 h-3" />}
            onClick={() => {
              const catalogMap = new Map(
                (masterCampaigns || []).map((c) => [c.id, c])
              );
              updateDailyOfferItems((prev) =>
                prev.map((it) => {
                  const cat = catalogMap.get(it.id);
                  if (!cat) return { ...it, checked: false };
                  const catCapHour = String(cat.capHour || '').trim() || '10h';
                  const catOpenHour =
                    String(cat.openHour || '').trim() ||
                    getOfferOpenHour({ ...cat, capHour: catCapHour });
                  return {
                    ...it,
                    checked: !cat.hidden,
                    totalCap: Number(cat.totalCap) || 0,
                    pointsPerCap: Number(cat.pointsPerCap) || 0,
                    capHour: catCapHour,
                    openHour: catOpenHour,
                  };
                })
              );
            }}
          >
            Lấy theo Kho đang bật
          </Button>
        </div>
      </div>

      {isMobile ? (
        <div className="flex-1 min-h-[160px] flex flex-col gap-2 overflow-y-auto pr-0.5">
          {filteredDailyOfferItems.length === 0 ? (
            <div className="text-center text-xs text-slate-400 dark:text-slate-500 py-6 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
              Không tìm thấy offer phù hợp.
            </div>
          ) : (
            filteredDailyOfferItems.map((row) => {
              const currentAssigned = validationByCampId[row.id]?.assignedCap || 0;
              const syncDiffParts = getCatalogSyncDiffParts(row);
              return (
                <div
                  key={row.id}
                  className={`rounded-lg border p-2.5 transition-colors ${
                    row.checked
                      ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                      : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 opacity-75'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <Checkbox
                      checked={row.checked}
                      aria-label={`Chọn offer ${row.code}`}
                      onChange={(e) => updateRowField(row.id, { checked: e.target.checked })}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-tabular font-semibold text-xs text-slate-900 dark:text-slate-100 shrink-0">
                          {row.code}
                        </span>
                        <span
                          className={`text-xs font-medium truncate ${
                            row.checked
                              ? 'text-slate-900 dark:text-slate-100'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                          title={row.name}
                        >
                          {row.name}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                        {row.catalogHidden && (
                          <span
                            className={
                              row.checked
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : undefined
                            }
                          >
                            {row.checked
                              ? 'Sẽ bật hiện bên Quản lý offer'
                              : 'Đang ẩn ở Quản lý offer'}
                          </span>
                        )}
                        {syncDiffParts.length > 0 && (
                          <span className="text-amber-600 dark:text-amber-400 font-tabular font-medium">
                            Đồng bộ Quản lý offer: {syncDiffParts.join(' · ')}
                          </span>
                        )}
                        {!row.inCatalog && <span>Offer riêng của ngày này</span>}
                        {currentAssigned > 0 && (
                          <span className="text-[#2563EB] dark:text-blue-400 font-tabular">
                            Đang chia {currentAssigned} cap trên bảng
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <label className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Giờ mở offer</span>
                      <Input
                        size="small"
                        maxLength={20}
                        disabled={!row.checked}
                        value={row.openHour}
                        placeholder="Cả ngày"
                        aria-label={`Giờ mở offer cho ${row.code}`}
                        onChange={(e) => updateRowField(row.id, { openHour: e.target.value })}
                        onBlur={() => commitRowOpenHourBlur(row)}
                        className="font-tabular text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Giờ cap chung</span>
                      <Input
                        size="small"
                        maxLength={20}
                        disabled={!row.checked}
                        value={row.capHour}
                        placeholder="10h"
                        aria-label={`Giờ cap chung cho ${row.code}`}
                        onChange={(e) => updateRowField(row.id, { capHour: e.target.value })}
                        onBlur={() => commitRowCapHourBlur(row)}
                        className="font-tabular text-xs"
                      />
                    </label>
                    <div className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Điểm/cap</span>
                      <CapMatrixCellInput
                        min={0}
                        max={100000}
                        disabled={!row.checked}
                        ariaLabel={`Điểm/cap cho ${row.code}`}
                        value={row.pointsPerCap}
                        onCommit={(nextPoints) =>
                          updateRowField(row.id, { pointsPerCap: nextPoints })
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Số cap ({todayLabel})</span>
                      <CapMatrixCellInput
                        min={0}
                        max={10000}
                        disabled={!row.checked}
                        ariaLabel={`Số cap ngày ${todayLabel} cho ${row.code}`}
                        value={row.totalCap}
                        onCommit={(nextCap) => updateRowField(row.id, { totalCap: nextCap })}
                        className="w-full"
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <Table
          dataSource={filteredDailyOfferItems}
          rowKey="id"
          tableLayout="fixed"
          pagination={false}
          size="small"
          bordered
          scroll={{ y: 360, x: 780 }}
          locale={{ emptyText: 'Không tìm thấy offer phù hợp.' }}
          columns={modalColumns}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 font-tabular">
        <span>
          Đã chọn <strong>{dailyOfferSummary.selectedCount}</strong> / {dailyOfferItems.length}{' '}
          offer cho ngày {todayLabel}
        </span>
        <span>
          Tổng mục tiêu: <strong>{dailyOfferSummary.totalCap} cap</strong> ·{' '}
          <strong className="text-[#2563EB] dark:text-blue-400">
            {dailyOfferSummary.totalPoints.toLocaleString('vi-VN')} point
          </strong>
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
        <Button disabled={dailyOfferSaving} onClick={onClose}>
          Hủy
        </Button>
        <Button
          type="primary"
          loading={dailyOfferSaving}
          onClick={handleApplyDailyOfferModal}
        >
          Áp dụng cho ngày {targetDateDisplay}
        </Button>
      </div>
    </div>
  );
};

const DailyOfferPickerModal = memo(function DailyOfferPickerModal(props) {
  const [dailyOfferSaving, setDailyOfferSaving] = useState(false);

  return (
    <Modal
      title={`Chọn nhanh offer cho ngày ${props.targetDateDisplay}`}
      open={props.open}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '82vh', overflowY: 'auto', paddingRight: 6 } }}
      onCancel={() => {
        if (!dailyOfferSaving) props.onClose();
      }}
      width="min(980px, 96vw)"
      footer={null}
    >
      {props.open ? (
        <DailyOfferPickerModalBody
          {...props}
          dailyOfferSaving={dailyOfferSaving}
          setDailyOfferSaving={setDailyOfferSaving}
        />
      ) : null}
    </Modal>
  );
}, isClosedModalPropsEqual);

const MemberCapTransferModalBody = function MemberCapTransferModalBody({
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
  const [firstMemberId, setFirstMemberId] = useState(null);
  const [secondMemberId, setSecondMemberId] = useState(null);

  const memberById = useMemo(
    () => new Map((orderedMembers || []).map((m) => [m.id, m])),
    [orderedMembers]
  );

  useEffect(() => {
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
    setFirstMemberId(defaultFirst);
    setSecondMemberId(defaultSecond);
  }, [orderedMembers, stats, memberShiftMap]);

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
};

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
  const targetDate = distributionDate || getTodayDateString();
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
              <label htmlFor="cfg-dist-date" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Ngày chia cap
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
                  'Chưa có offer nào được chọn cho ngày này. Bấm "Chọn offer ngày này" hoặc bật offer bên Quản lý offer.',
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
