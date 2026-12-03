import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Modal,
  Select,
  Table,
  Tooltip,
} from 'antd';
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
  Bot,
  ShieldCheck,
  Wand2,
  Send,
  ListChecks,
  RefreshCw,
  Search,
} from 'lucide-react';
import { SHIFTS } from '../data/defaultData.js';
import {
  detectDistributionShiftConflicts,
  detectMissingShiftSchedules,
  getEligibleMembersForCampaign,
  getMemberEffectiveShiftsForDay,
  getOfferOpenHour,
  getOfferRuleCategory,
  isEveningOnlyOffer,
  isMemberAvailableForCapCycle,
  isMemberEligibleForOfferByShift,
  sortOffersByPointsDesc,
} from '../utils/capAlgorithm.js';
import {
  getSavedDistributionForDate,
  hasMatrixChangesSinceSaved,
} from '../utils/dashboardSchedule.js';
import {
  applyQuickDailyOfferSelection,
  buildQuickDailyOfferList,
} from '../utils/dailyDrafts.js';
import { aiAuditDistribution, aiDistributionCommand } from '../utils/aiClient.js';
import { computeAnalyticsDataset } from '../utils/aiHelpers.js';
import { addDaysToIso, formatCalendarDateHeader, getTodayDateString } from '../utils/storage.js';

function formatShiftShort(shifts) {
  if (!Array.isArray(shifts) || shifts.length === 0) return 'Nghỉ';
  return shifts.map((id) => SHIFTS.find((s) => s.id === id)?.label || id).join(', ');
}

export default function DistributionView({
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
  rolloverInfo = null,
  onApplyAiDirectives,
  onRequestReauth,
  onNavigateMembers,
  onNotify,
}) {
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveDate, setSaveDate] = useState(distributionDate || getTodayDateString());
  const [saveNote, setSaveNote] = useState('');
  const [savingHistory, setSavingHistory] = useState(false);
  const [sendTelegramOnSave, setSendTelegramOnSave] = useState(true);
  const [dailyOffersModalOpen, setDailyOffersModalOpen] = useState(false);
  const [dailyOfferItems, setDailyOfferItems] = useState([]);
  const [dailyOfferSearch, setDailyOfferSearch] = useState('');
  const [dailyOfferSaving, setDailyOfferSaving] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiCommandLoading, setAiCommandLoading] = useState(false);
  const [aiCommandError, setAiCommandError] = useState('');
  const [aiCommandSummary, setAiCommandSummary] = useState('');
  const [aiMemberDiffs, setAiMemberDiffs] = useState([]);
  const [aiAuditLoading, setAiAuditLoading] = useState(false);
  const [aiAuditError, setAiAuditError] = useState('');
  const [aiAuditResult, setAiAuditResult] = useState(null);

  const existingSameDay = useMemo(
    () => history.find((h) => h.date === saveDate) || null,
    [history, saveDate]
  );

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
  const nextDate = addDaysToIso(targetDate, 1);
  const todayLabel = formatCalendarDateHeader(targetDate).shortDate;
  const nextDayLabel = formatCalendarDateHeader(nextDate).shortDate;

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

  const handleConfirmSave = async (overwriteHistoryId = null) => {
    if (!saveDate || savingHistory) return;
    setSavingHistory(true);
    try {
      const shouldSendTelegram = Boolean(settings.telegramEnabled && sendTelegramOnSave);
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
        setSaveModalOpen(false);
        setSaveNote('');
      }
    } finally {
      setSavingHistory(false);
    }
  };

  const handleOpenDailyOffersModal = () => {
    const catalog = masterCampaigns.length > 0 ? masterCampaigns : campaigns;
    setDailyOfferItems(buildQuickDailyOfferList(catalog, campaigns));
    setDailyOfferSearch('');
    setDailyOffersModalOpen(true);
  };

  const filteredDailyOfferItems = useMemo(() => {
    const q = dailyOfferSearch.trim().toLowerCase();
    if (!q) return dailyOfferItems;
    return dailyOfferItems.filter(
      (item) =>
        String(item.code || '').toLowerCase().includes(q) ||
        String(item.name || '').toLowerCase().includes(q)
    );
  }, [dailyOfferItems, dailyOfferSearch]);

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
      const catalog = masterCampaigns.length > 0 ? masterCampaigns : campaigns;
      const next = applyQuickDailyOfferSelection({
        catalogCampaigns: catalog,
        currentDateCampaigns: campaigns,
        currentDateMatrix: matrix,
        members,
        selectionItems: dailyOfferItems,
      });
      const ok = await onApplyDailyOffers(
        targetDate,
        next.campaigns,
        next.matrix,
        dailyOfferItems
      );
      if (ok !== false) {
        setDailyOffersModalOpen(false);
      }
    } finally {
      setDailyOfferSaving(false);
    }
  };

  const handleRunAiCommand = async (overridePrompt) => {
    if (aiCommandLoading) return;
    const promptText = String(overridePrompt ?? aiPrompt).trim();
    if (!promptText) {
      setAiCommandError('Vui lòng nhập yêu cầu điều chỉnh bảng chia CAP bằng tiếng Việt.');
      return;
    }
    if (!activeGroup?.id) return;

    setAiCommandLoading(true);
    setAiCommandError('');
    setAiCommandSummary('');
    setAiMemberDiffs([]);

    const res = await aiDistributionCommand({
      groupId: activeGroup.id,
      prompt: promptText,
      members,
      campaigns,
      matrix,
      lockedCells,
      dateStr: targetDate,
      settings,
    });
    setAiCommandLoading(false);

    if (!res.ok) {
      if (res.status === 401) {
        setAiCommandError('Phiên Leader trên máy chủ đã hết hạn. Vui lòng đăng nhập lại.');
        onRequestReauth?.();
        return;
      }
      setAiCommandError(res.error || 'Không thể phân tích yêu cầu AI.');
      return;
    }

    const directives = res.data?.directives;
    if (!directives) {
      setAiCommandError('AI chưa trả về chỉ thị điều chỉnh hợp lệ.');
      return;
    }

    const applied = await onApplyAiDirectives?.(directives);
    if (applied?.ok) {
      setAiCommandSummary(
        applied.appliedSummary || directives.summary || 'Đã áp dụng điều chỉnh theo yêu cầu AI.'
      );
      setAiMemberDiffs(Array.isArray(applied.memberDiffs) ? applied.memberDiffs : []);
      setAiAuditResult(null);
    } else if (applied?.error) {
      setAiCommandError(applied.error);
    }
  };

  const handleRunAiAudit = async () => {
    if (aiAuditLoading || !activeGroup?.id) return;
    setAiAuditLoading(true);
    setAiAuditError('');

    const analyticsDataset = computeAnalyticsDataset(
      history,
      activeGroup?.completions || {},
      members,
      campaigns
    );

    const res = await aiAuditDistribution({
      groupId: activeGroup.id,
      members,
      campaigns,
      matrix,
      analyticsDataset,
      dateStr: targetDate,
    });
    setAiAuditLoading(false);

    if (!res.ok) {
      if (res.status === 401) {
        setAiAuditError('Phiên Leader trên máy chủ đã hết hạn. Vui lòng đăng nhập lại.');
        onRequestReauth?.();
        return;
      }
      setAiAuditError(res.error || 'Không thể kiểm tra bảng chia bằng AI.');
      return;
    }

    setAiAuditResult(res.data?.audit || null);
  };

  const handleApplyAuditSuggestion = async () => {
    const suggested = aiAuditResult?.suggestedDirectives;
    if (!suggested) return;
    const applied = await onApplyAiDirectives?.(suggested);
    if (applied?.ok) {
      setAiCommandSummary(
        applied.appliedSummary || suggested.summary || 'Đã áp dụng đề xuất cân bằng từ AI.'
      );
      setAiMemberDiffs(Array.isArray(applied.memberDiffs) ? applied.memberDiffs : []);
      setAiAuditResult(null);
      onNotify?.('success', 'Đã áp dụng đề xuất cân bằng bảng chia CAP từ AI.');
    } else if (applied?.error) {
      setAiAuditError(applied.error);
    }
  };

  const hasSuggestedAction = useMemo(() => {
    const sd = aiAuditResult?.suggestedDirectives;
    if (!aiAuditResult?.hasSuggestion || !sd) return false;
    return Boolean(
      (sd.boostMemberIds && sd.boostMemberIds.length > 0) ||
        (sd.reduceMemberIds && sd.reduceMemberIds.length > 0) ||
        (sd.excludeMemberFromHourBuckets && sd.excludeMemberFromHourBuckets.length > 0) ||
        (sd.excludeCells && sd.excludeCells.length > 0) ||
        (sd.pinCells && sd.pinCells.length > 0) ||
        (sd.transfers && sd.transfers.length > 0) ||
        (sd.lockMemberIds && sd.lockMemberIds.length > 0) ||
        (sd.lockOfferIds && sd.lockOfferIds.length > 0) ||
        (sd.excludeMemberIds && sd.excludeMemberIds.length > 0) ||
        (sd.onlyIncludeMemberIds && sd.onlyIncludeMemberIds.length > 0) ||
        (sd.overrideMemberShifts && sd.overrideMemberShifts.length > 0) ||
        (sd.memberTargetAdjustments && sd.memberTargetAdjustments.length > 0)
    );
  }, [aiAuditResult]);

  const validationByCampId = useMemo(() => {
    const map = {};
    for (const row of stats.campaignValidation) {
      map[row.campaignId] = row;
    }
    return map;
  }, [stats.campaignValidation]);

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
      const eveningOnly = useShift && isEveningOnlyOffer(offer);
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
        title: 'Giờ CAP chung',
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
        title: 'Tổng CAP',
        dataIndex: 'totalCap',
        key: 'totalCap',
        align: 'right',
        width: 96,
        render: (targetCap, offer) => {
          const val = validationByCampId[offer.id];
          const isOk = val && val.status === 'valid';
          return (
            <div className="font-tabular text-right whitespace-nowrap text-xs">
              <span
                className={`font-semibold ${
                  isOk ? 'text-slate-900 dark:text-slate-100' : 'text-red-600 dark:text-red-400'
                }`}
              >
                {val ? val.assignedCap : 0}
              </span>
              <span className="text-slate-400 dark:text-slate-500"> / {targetCap}</span>
              {!isOk && val && (
                <div className="text-[11px] font-medium text-red-600 dark:text-red-400">
                  {val.diff > 0 ? `Vượt +${val.diff}` : `Thiếu ${val.diff}`}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: 'Điểm/CAP',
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
      ...members.map((mem) => {
        const shiftMeta = memberShiftMap.get(mem.id) || {
          eff: getMemberEffectiveShiftsForDay(mem, targetDate),
          hasNextCa1: false,
          isAvailableForCycle: isMemberAvailableForCapCycle(mem, targetDate),
        };
        const { eff, hasNextCa1, isAvailableForCycle } = shiftMeta;
        return {
          title: (
            <div className="text-center leading-tight">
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
                  Không chia CAP
                </div>
              )}
            </div>
          ),
          key: mem.id,
          align: 'center',
          width: 108,
          render: (_, offer) => {
            const eligMeta = offerEligibilityMap.get(offer.id);
            const isBaseEligible =
              mem.active !== false && Boolean(eligMeta?.baseEligibleIds.has(mem.id));
            const cellVal = matrix[offer.id]?.[mem.id] ?? 0;
            const isLocked = Boolean(lockedCells?.[offer.id]?.[mem.id]);
            const isShiftAutoExcluded =
              isBaseEligible && Boolean(eligMeta?.autoExcludedMemberIds.has(mem.id));

            if (!isBaseEligible && cellVal === 0 && !isLocked) {
              const reason = !mem.active
                ? 'Thành viên tạm nghỉ'
                : !isAvailableForCycle
                  ? 'Nghỉ Ca 2, 3 hôm nay & Ca 1 sáng mai (không chia CAP)'
                  : 'Không thuộc điều kiện offer';
              return (
                <Tooltip title={reason}>
                  <span className="text-xs text-slate-300 dark:text-slate-600 font-tabular select-none">
                    —
                  </span>
                </Tooltip>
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

            const cellEditor = (
              <div
                className={`inline-flex items-center justify-center gap-1 rounded-md px-1 py-0.5 transition-colors ${
                  isLocked
                    ? 'bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/80'
                    : isShiftAutoExcluded && cellVal === 0
                      ? 'bg-slate-50/70 dark:bg-slate-800/60 border border-dashed border-slate-200 dark:border-slate-700'
                      : ''
                }`}
              >
                <InputNumber
                  min={0}
                  max={999}
                  precision={0}
                  value={cellVal}
                  aria-label={`CAP của ${mem.name} cho offer ${offer.code}`}
                  onChange={(nextVal) => onCellChange(offer.id, mem.id, nextVal ?? 0)}
                  className="w-12 cap-matrix-cell-input"
                  size="small"
                />
                <button
                  type="button"
                  onClick={() => onToggleLockCell && onToggleLockCell(offer.id, mem.id)}
                  aria-pressed={isLocked}
                  aria-label={`${isLocked ? 'Mở khóa' : 'Ghim'} CAP của ${mem.name} cho offer ${offer.code}`}
                  title={
                    isLocked
                      ? 'Đang ghim ô này (giữ nguyên khi chia tự động / xác nhận tăng ca). Bấm để mở khóa.'
                      : 'Ghim cố định số CAP ô này trước khi tự động chia'
                  }
                  className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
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

            if (isShiftAutoExcluded && !isLocked && cellVal === 0) {
              const excludedCategory = getOfferRuleCategory(offer);
              const excludedTooltip =
                excludedCategory === 'evening_20h_cap23h'
                  ? 'Chỉ làm Ca 1 mai (không có Ca 2, Ca 3 hôm nay — máy tự chia 0 CAP offer 23h; vẫn mở ô để chỉnh tay nếu tăng ca)'
                  : 'Không có Ca 3 hôm nay hoặc Ca 1 mai (máy tự chia 0 CAP offer mở 20h khác 23h; vẫn mở ô để chỉnh tay nếu tăng ca)';
              return <Tooltip title={excludedTooltip}>{cellEditor}</Tooltip>;
            }

            return cellEditor;
          },
        };
      }),
    ],
    [
      validationByCampId,
      members,
      memberShiftMap,
      targetDate,
      todayLabel,
      nextDayLabel,
      offerEligibilityMap,
      matrix,
      lockedCells,
      canEdit,
      onCellChange,
      onToggleLockCell,
    ]
  );

  return (
    <div className="flex flex-col gap-5">
      {!canEdit && (
        <Alert
          type="info"
          showIcon
          title={`Bạn đang xem ${activeGroup?.name || 'nhóm này'} ở chế độ người xem`}
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>
                Chỉ tài khoản Leader của {activeGroup?.name} mới có quyền chạy tự động chia CAP và chỉnh sửa số CAP trực tiếp.
              </span>
              <Button size="small" type="primary" icon={<KeyRound className="w-3.5 h-3.5" />} onClick={onOpenLogin}>
                Đăng nhập Leader
              </Button>
            </div>
          }
        />
      )}

      {/* Algorithm Configuration & Actions Bar */}
      <section className="cap-card p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            <div>
              <label htmlFor="cfg-dist-date" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Ngày chia CAP
              </label>
              <Input
                id="cfg-dist-date"
                type="date"
                value={targetDate}
                onChange={(e) => e.target.value && onChangeDistributionDate(e.target.value)}
                prefix={<Calendar className="w-3.5 h-3.5 text-slate-400" />}
              />
            </div>

            <div>
              <label htmlFor="cfg-leader-priority" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Ưu tiên nhóm trưởng
              </label>
              <Select
                id="cfg-leader-priority"
                disabled={!canEdit}
                value={settings.leaderPriority}
                onChange={(val) => onUpdateSettings({ ...settings, leaderPriority: val })}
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
              <Select
                id="cfg-new-member"
                disabled={!canEdit}
                value={settings.newMemberMode}
                onChange={(val) => onUpdateSettings({ ...settings, newMemberMode: val })}
                className="w-full"
                options={[
                  { value: 'less', label: 'Ít hơn' },
                  { value: 'normal', label: 'Bình thường' },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="primary"
              size="large"
              disabled={!canEdit}
              icon={<Sparkles className="w-4 h-4" />}
              onClick={onAutoDistribute}
              className="font-semibold whitespace-nowrap"
            >
              TỰ ĐỘNG CHIA CAP
            </Button>
            {canEdit && lockedCount > 0 && (
              <Button
                size="large"
                icon={<Unlock className="w-4 h-4" />}
                onClick={onUnlockAllCells}
                className="whitespace-nowrap"
              >
                Mở khóa ({lockedCount} ô)
              </Button>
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
                Phương án {idx + 1} · Lệch CAP: {alt.stats.capSpread} · Lệch điểm: {alt.stats.pointSpread} point
              </button>
            ))}
          </div>
        )}

        {/* AI Assistant Bar (Natural-Language Adjustment & 7-Day Fairness Audit) */}
        {canEdit && (
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Bot className="w-4 h-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                Trợ lý AI Chia CAP (Giữ nguyên các ô đã ghim)
              </div>
              <Button
                size="small"
                icon={<ShieldCheck className="w-3.5 h-3.5" />}
                loading={aiAuditLoading}
                onClick={handleRunAiAudit}
              >
                AI Kiểm tra bảng chia
              </Button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onPressEnter={() => handleRunAiCommand()}
                placeholder='Nhập yêu cầu tiếng Việt, vd: "Không chia offer 23h cho Huy Bảo, ưu tiên bù thêm điểm cho Trọng"'
                aria-label="Yêu cầu AI điều chỉnh bảng chia CAP"
                disabled={aiCommandLoading}
              />
              <Button
                type="primary"
                icon={<Wand2 className="w-4 h-4" />}
                loading={aiCommandLoading}
                onClick={() => handleRunAiCommand()}
                className="shrink-0 whitespace-nowrap"
              >
                AI Áp dụng
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400 dark:text-slate-500 mr-1">Gợi ý nhanh:</span>
              {[
                'Chuyển 1 CAP từ người nhiều nhất sang người ít nhất',
                'Không chia 23h cho thành viên nghỉ Ca 3',
                'Bù thêm CAP cho thành viên ít điểm nhất rồi chia đều lại',
              ].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setAiPrompt(sample)}
                  className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:border-blue-300 dark:hover:border-blue-700 text-[11px] text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                >
                  {sample}
                </button>
              ))}
            </div>

            {aiCommandError && (
              <Alert
                type="error"
                showIcon
                closable
                onClose={() => setAiCommandError('')}
                title={aiCommandError}
              />
            )}

            {aiCommandSummary && (
              <Alert
                type="success"
                showIcon
                closable
                onClose={() => {
                  setAiCommandSummary('');
                  setAiMemberDiffs([]);
                }}
                title={`AI đã điều chỉnh: ${aiCommandSummary}`}
                description={
                  aiMemberDiffs.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {aiMemberDiffs.map((d) => (
                        <span
                          key={d.memberId}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-tabular ${
                            d.deltaCap > 0
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                              : d.deltaCap < 0
                              ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                              : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <strong>{d.name}:</strong>
                          <span>
                            {d.prevCap}→{d.nextCap} CAP ({d.deltaCap >= 0 ? `+${d.deltaCap}` : d.deltaCap})
                          </span>
                          {d.deltaPoints !== 0 && (
                            <span className="text-slate-500 dark:text-slate-400">
                              · {d.deltaPoints >= 0 ? `+${d.deltaPoints}` : d.deltaPoints}đ
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  ) : undefined
                }
              />
            )}

            {aiAuditError && (
              <Alert
                type="error"
                showIcon
                closable
                onClose={() => setAiAuditError('')}
                title={aiAuditError}
              />
            )}

            {aiAuditResult && (
              <div className="rounded-xl border border-blue-200 dark:border-blue-800/80 bg-[#EFF6FF]/60 dark:bg-blue-950/35 p-3.5 sm:p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-bold font-tabular bg-[#2563EB] text-white">
                      Điểm công bằng: {aiAuditResult.overallScore}/100
                    </span>
                    <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {aiAuditResult.headline}
                    </span>
                  </div>
                  <Button size="small" type="text" onClick={() => setAiAuditResult(null)}>
                    Đóng
                  </Button>
                </div>

                {Array.isArray(aiAuditResult.findings) && aiAuditResult.findings.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    {aiAuditResult.findings.map((f, idx) => {
                      const badgeCls =
                        f.severity === 'high'
                          ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                          : f.severity === 'medium'
                          ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
                      return (
                        <div
                          key={idx}
                          className="flex flex-wrap items-start gap-2 text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2"
                        >
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase shrink-0 ${badgeCls}`}>
                            {f.severity === 'high' ? 'Cao' : f.severity === 'medium' ? 'Lưu ý' : 'Nhẹ'}
                          </span>
                          {f.memberName && (
                            <strong className="text-slate-900 dark:text-slate-100 shrink-0">{f.memberName}:</strong>
                          )}
                          <span className="flex-1 min-w-[180px]">{f.detail}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {Array.isArray(aiAuditResult.recommendations) && aiAuditResult.recommendations.length > 0 && (
                  <ul className="m-0 pl-4 text-xs text-slate-600 dark:text-slate-300 flex flex-col gap-1">
                    {aiAuditResult.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                )}

                {hasSuggestedAction && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-blue-200 dark:border-blue-800/80">
                    <span className="text-xs text-slate-700 dark:text-slate-300">
                      <strong>Đề xuất áp dụng:</strong> {aiAuditResult.suggestedDirectives?.summary}
                    </span>
                    <Button
                      type="primary"
                      size="small"
                      icon={<Wand2 className="w-3.5 h-3.5" />}
                      onClick={handleApplyAuditSuggestion}
                    >
                      Áp dụng đề xuất AI (1 lần bấm)
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Validation Status Alert */}
      {!stats.isAllValid ? (
        <Alert
          type="error"
          showIcon
          icon={<AlertTriangle className="w-4 h-4" />}
          title="Cảnh báo sai lệch số lượng CAP offer"
          description={
            <div className="text-xs sm:text-sm">
              Các offer sau có tổng CAP phân bổ chưa khớp:{' '}
              {stats.invalidCampaigns
                .map(
                  (c) =>
                    `ID ${c.code} (đã chia ${c.assignedCap}/${c.targetCap}, ${
                      c.diff > 0 ? `vượt +${c.diff}` : `thiếu ${Math.abs(c.diff)}`
                    })`
                )
                .join('; ')}
              . Hãy điều chỉnh lại ô hoặc nhấn "TỰ ĐỘNG CHIA CAP".
            </div>
          }
        />
      ) : (
        <Alert
          type="success"
          showIcon
          icon={<CheckCircle2 className="w-4 h-4" />}
          title={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>
                Đã phân chia khớp <strong className="font-tabular">{stats.assignedTotalCap}/{stats.expectedTotalCap} CAP</strong> và{' '}
                <strong className="font-tabular">{stats.assignedTotalPoints.toLocaleString('vi-VN')} point</strong>
                {' · '}Chênh lệch CAP: <strong className="font-tabular">{stats.capSpread}</strong>
                {' · '}Chênh lệch điểm: <strong className="font-tabular">{stats.pointSpread} point</strong>
              </span>
            </div>
          }
        />
      )}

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
          title="Lịch ca làm vừa thay đổi so với bảng chia CAP hiện tại"
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>
                {shiftConflicts.unavailableWithCap.length > 0 &&
                  `Có thành viên đang nghỉ chu kỳ nhưng vẫn giữ CAP (${shiftConflicts.unavailableWithCap.map((x) => `${x.name}: ${x.cap}`).join(', ')}). `}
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
      <section className="cap-card p-4 sm:p-5">
        <div className="flex flex-col gap-3 mb-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Bảng kết quả phân chia CAP ({todayLabel}) – {activeGroup?.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-0">
              Offer mở cả ngày / 10h chia cả 3 ca (ưu tiên Ca 1 {nextDayLabel}); mở 20h – CAP 23h chia Ca 2 &amp; Ca 3 (ưu tiên Ca 3); mở 20h khác 23h (vd 21h30) chia Ca 3 &amp; Ca 1 {nextDayLabel}. Nhóm cùng bậc giữ chênh lệch điểm trong biên 5–10 điểm.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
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
                  Bản nháp ngày {todayLabel} chưa lưu — bấm &quot;Lưu bảng chia CAP&quot; để lưu vào lịch sử và hiển thị bên Dashboard.
                </span>
              ) : hasUnsavedChanges ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Đang có thay đổi mới chưa lưu — bấm &quot;Lưu bảng chia CAP&quot; để cập nhật lịch sử và Dashboard.
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Đã lưu vào lịch sử &amp; hiển thị bên Dashboard lúc{' '}
                  {new Date(savedForTargetDate.savedAt).toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  .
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
                          ? ` lúc ${new Date(telegramSentAtForCurrentDate).toLocaleTimeString('vi-VN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : ''
                      }`
                    : 'Chưa gửi Telegram cho bản này'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEdit && (
              <>
                <Button
                  icon={<ListChecks className="w-4 h-4" />}
                  disabled={isPublishing}
                  onClick={handleOpenDailyOffersModal}
                  className="whitespace-nowrap"
                >
                  Chọn offer ngày này
                </Button>
                <Button
                  type="primary"
                  icon={<Save className="w-4 h-4" />}
                  loading={isPublishing}
                  disabled={isPublishing}
                  onClick={() => onPublishDistribution && onPublishDistribution(targetDate)}
                  className="font-semibold whitespace-nowrap"
                >
                  Lưu bảng chia CAP
                </Button>
                {settings.telegramEnabled && onResendTelegram && (
                  <Button
                    icon={<Send className="w-3.5 h-3.5" />}
                    loading={isPublishing}
                    disabled={isPublishing}
                    onClick={onResendTelegram}
                    className="whitespace-nowrap"
                  >
                    {isTelegramDeliveredForCurrentMatrix ? 'Gửi lại Telegram' : 'Gửi lên Telegram'}
                  </Button>
                )}
                <Button
                  disabled={isPublishing}
                  onClick={() => {
                    setSaveDate(targetDate);
                    setSendTelegramOnSave(Boolean(settings.telegramEnabled));
                    setSaveModalOpen(true);
                  }}
                  className="whitespace-nowrap"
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
            >
              Xuất Excel
            </Button>
            </div>
          </div>
        </div>

        <Table
          dataSource={sortedOffers}
          columns={columns}
          rowKey="id"
          pagination={false}
          size="small"
          bordered
          scroll={{ x: Math.max(990, 600 + members.length * 112) }}
          locale={{
            emptyText:
              'Chưa có offer nào được chọn cho ngày này. Bấm "Chọn offer ngày này" hoặc bật offer bên Quản lý offer.',
          }}
          summary={() => (
            <Table.Summary>
              <Table.Summary.Row className="bg-[#EFF6FF] dark:bg-blue-950/50 font-semibold">
                <Table.Summary.Cell index={0} colSpan={2} className="font-semibold text-[#0F172A] dark:text-slate-100">
                  TỔNG CAP
                </Table.Summary.Cell>
                <Table.Summary.Cell index={2} align="center" className="text-slate-400 dark:text-slate-500">
                  -
                </Table.Summary.Cell>
                <Table.Summary.Cell index={3} align="right" className="font-tabular font-bold text-[#0F172A] dark:text-slate-100">
                  <span className={stats.assignedTotalCap === stats.expectedTotalCap ? 'text-[#0F172A] dark:text-slate-100' : 'text-red-600 dark:text-red-400'}>
                    {stats.assignedTotalCap}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 font-normal"> / {stats.expectedTotalCap}</span>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={4} align="right" className="font-tabular text-slate-500 dark:text-slate-400">
                  -
                </Table.Summary.Cell>
                {members.map((mem, idx) => {
                  const mStat = stats.memberTotalsMap[mem.id];
                  return (
                    <Table.Summary.Cell key={mem.id} index={5 + idx} align="center" className="font-tabular font-bold text-[#0F172A] dark:text-slate-100">
                      {mStat ? mStat.totalCap : 0}
                    </Table.Summary.Cell>
                  );
                })}
              </Table.Summary.Row>
              <Table.Summary.Row className="bg-slate-50 dark:bg-slate-800/80 font-semibold">
                <Table.Summary.Cell index={0} colSpan={2} className="font-semibold text-slate-700 dark:text-slate-200">
                  TỔNG ĐIỂM
                </Table.Summary.Cell>
                <Table.Summary.Cell index={2} align="center" className="text-slate-400 dark:text-slate-500">
                  -
                </Table.Summary.Cell>
                <Table.Summary.Cell index={3} align="right" className="font-tabular font-bold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                  {stats.assignedTotalPoints.toLocaleString('vi-VN')} point
                </Table.Summary.Cell>
                <Table.Summary.Cell index={4} align="right" className="font-tabular text-slate-500 dark:text-slate-400">
                  -
                </Table.Summary.Cell>
                {members.map((mem, idx) => {
                  const mStat = stats.memberTotalsMap[mem.id];
                  return (
                    <Table.Summary.Cell key={mem.id} index={5 + idx} align="center" className="font-tabular font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                      {(mStat ? mStat.totalPoints : 0).toLocaleString('vi-VN')} point
                    </Table.Summary.Cell>
                  );
                })}
              </Table.Summary.Row>
            </Table.Summary>
          )}
        />
      </section>

      {/* Save History Modal */}
      <Modal
        title="Lưu kết quả chia CAP vào lịch sử"
        open={saveModalOpen}
        onCancel={() => {
          if (!savingHistory) setSaveModalOpen(false);
        }}
        footer={
          existingSameDay
            ? [
                <Button
                  key="cancel"
                  disabled={savingHistory}
                  onClick={() => setSaveModalOpen(false)}
                >
                  Hủy
                </Button>,
                <Button
                  key="new"
                  disabled={savingHistory}
                  onClick={() => handleConfirmSave(null)}
                >
                  Lưu thêm bản mới
                </Button>,
                <Button
                  key="overwrite"
                  type="primary"
                  loading={savingHistory}
                  onClick={() => handleConfirmSave(existingSameDay.id)}
                >
                  Ghi đè bản ngày này
                </Button>,
              ]
            : [
                <Button
                  key="cancel"
                  disabled={savingHistory}
                  onClick={() => setSaveModalOpen(false)}
                >
                  Hủy
                </Button>,
                <Button
                  key="save"
                  type="primary"
                  loading={savingHistory}
                  onClick={() => handleConfirmSave(null)}
                >
                  Lưu kết quả
                </Button>,
              ]
        }
      >
        <div className="flex flex-col gap-4 py-2">
          <div>
            <label htmlFor="history-save-date" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              Ngày thực hiện
            </label>
            <Input
              id="history-save-date"
              type="date"
              value={saveDate}
              onChange={(e) => setSaveDate(e.target.value)}
            />
          </div>

          {existingSameDay && (
            <Alert
              type="warning"
              showIcon
              title={`Đã có bản lưu lịch sử cho ngày ${saveDate}`}
              description={
                <span className="text-xs">
                  Bản trước đó lưu lúc{' '}
                  <strong className="font-tabular">
                    {new Date(existingSameDay.savedAt).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </strong>{' '}
                  ({existingSameDay.stats?.assignedTotalCap ?? 0} CAP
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
            Tổng offer: {sortedOffers.length} · Tổng CAP: {stats.assignedTotalCap}/{stats.expectedTotalCap} · Tổng điểm: {stats.assignedTotalPoints.toLocaleString('vi-VN')} point
          </div>
          {settings.telegramEnabled && (
            <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60">
              <Checkbox
                checked={sendTelegramOnSave}
                onChange={(e) => setSendTelegramOnSave(e.target.checked)}
              >
                <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  Gửi ảnh bảng chia CAP về Group Telegram
                </span>
              </Checkbox>
              <div className="text-xs text-slate-500 dark:text-slate-400 pl-6 mt-1">
                {!telegramConfigured
                  ? 'Nhóm chưa cấu hình đủ Bot/Chat ID trong Cài đặt.'
                  : existingSameDay
                  ? 'Sẽ gửi kèm ảnh bảng mới cùng thông báo Cập nhật CAP vào Group Telegram.'
                  : 'Sẽ gửi kèm ảnh bảng chia CAP mới vào Group Telegram.'}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Quick Per-Day Offer Picker Modal */}
      <Modal
        title={`Chọn nhanh offer cho ngày ${todayLabel} (${targetDate})`}
        open={dailyOffersModalOpen}
        onCancel={() => setDailyOffersModalOpen(false)}
        width={860}
        footer={[
          <Button key="cancel" onClick={() => setDailyOffersModalOpen(false)}>
            Hủy
          </Button>,
          <Button
            key="apply"
            type="primary"
            loading={dailyOfferSaving}
            onClick={handleApplyDailyOfferModal}
          >
            Áp dụng cho ngày {todayLabel}
          </Button>,
        ]}
      >
        <div className="flex flex-col gap-3 pt-1">
          <p className="text-xs text-slate-600 dark:text-slate-300 m-0">
            Tick chọn các offer chạy trong ngày <strong>{todayLabel}</strong> và chỉnh nhanh{' '}
            <strong>Số CAP</strong>. Các offer được chọn sẽ tự động{' '}
            <strong>bật hiện và đồng bộ Số CAP sang Quản lý offer</strong> (không ảnh hưởng các ngày đã lưu khác).
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input
              value={dailyOfferSearch}
              onChange={(e) => setDailyOfferSearch(e.target.value)}
              placeholder="Tìm theo mã ID hoặc tên offer..."
              prefix={<Search className="w-3.5 h-3.5 text-slate-400" />}
              allowClear
              className="flex-1 min-w-[220px]"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="small"
                onClick={() =>
                  setDailyOfferItems((prev) => prev.map((it) => ({ ...it, checked: true })))
                }
              >
                Chọn tất cả
              </Button>
              <Button
                size="small"
                onClick={() =>
                  setDailyOfferItems((prev) => prev.map((it) => ({ ...it, checked: false })))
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
                  setDailyOfferItems((prev) =>
                    prev.map((it) => {
                      const cat = catalogMap.get(it.id);
                      if (!cat) return { ...it, checked: false };
                      return {
                        ...it,
                        checked: !cat.hidden,
                        totalCap: Number(cat.totalCap) || 0,
                      };
                    })
                  );
                }}
              >
                Lấy theo Kho đang bật
              </Button>
            </div>
          </div>

          <Table
            dataSource={filteredDailyOfferItems}
            rowKey="id"
            pagination={false}
            size="small"
            bordered
            scroll={{ y: 360, x: 640 }}
            locale={{ emptyText: 'Không tìm thấy offer phù hợp.' }}
            columns={[
              {
                title: 'Chọn',
                key: 'checked',
                width: 60,
                align: 'center',
                render: (_, row) => (
                  <Checkbox
                    checked={row.checked}
                    aria-label={`Chọn offer ${row.code}`}
                    onChange={(e) => {
                      const nextChecked = e.target.checked;
                      setDailyOfferItems((prev) =>
                        prev.map((it) =>
                          it.id === row.id ? { ...it, checked: nextChecked } : it
                        )
                      );
                    }}
                  />
                ),
              },
              {
                title: 'ID',
                dataIndex: 'code',
                key: 'code',
                width: 80,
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
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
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
                        {row.inCatalog &&
                          row.checked &&
                          row.catalogTotalCap !== undefined &&
                          row.totalCap !== row.catalogTotalCap && (
                            <span className="text-amber-600 dark:text-amber-400 font-tabular font-medium">
                              Đồng bộ CAP Quản lý offer: {row.catalogTotalCap} → {row.totalCap}
                            </span>
                          )}
                        {!row.inCatalog && <span>Offer riêng của ngày này</span>}
                        {currentAssigned > 0 && (
                          <span className="text-[#2563EB] dark:text-blue-400 font-tabular">
                            Đang chia {currentAssigned} CAP trên bảng
                          </span>
                        )}
                      </div>
                    </div>
                  );
                },
              },
              {
                title: 'Giờ CAP',
                key: 'capHour',
                width: 96,
                align: 'center',
                render: (_, row) => (
                  <div className="text-xs font-tabular leading-tight">
                    <div className="font-semibold text-slate-700 dark:text-slate-200">{row.capHour || '-'}</div>
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">Mở: {row.openHour}</div>
                  </div>
                ),
              },
              {
                title: 'Điểm/CAP',
                dataIndex: 'pointsPerCap',
                key: 'pointsPerCap',
                width: 92,
                align: 'right',
                render: (pts) => (
                  <span className="font-tabular text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {pts} point
                  </span>
                ),
              },
              {
                title: `Số CAP (${todayLabel})`,
                key: 'totalCap',
                width: 118,
                align: 'right',
                render: (_, row) => (
                  <InputNumber
                    min={0}
                    max={9999}
                    precision={0}
                    size="small"
                    disabled={!row.checked}
                    aria-label={`Số CAP ngày ${todayLabel} cho ${row.code}`}
                    value={row.totalCap}
                    onChange={(val) => {
                      const nextCap = Math.max(0, Math.round(Number(val) || 0));
                      setDailyOfferItems((prev) =>
                        prev.map((it) =>
                          it.id === row.id ? { ...it, totalCap: nextCap } : it
                        )
                      );
                    }}
                    className="w-20"
                  />
                ),
              },
            ]}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 font-tabular">
            <span>
              Đã chọn <strong>{dailyOfferSummary.selectedCount}</strong> / {dailyOfferItems.length}{' '}
              offer cho ngày {todayLabel}
            </span>
            <span>
              Tổng mục tiêu: <strong>{dailyOfferSummary.totalCap} CAP</strong> ·{' '}
              <strong className="text-[#2563EB] dark:text-blue-400">
                {dailyOfferSummary.totalPoints.toLocaleString('vi-VN')} point
              </strong>
            </span>
          </div>
        </div>
      </Modal>
    </div>
  );
}
