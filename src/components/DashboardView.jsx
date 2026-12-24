import React, { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Button, DatePicker, Table } from 'antd';
import dayjs from 'dayjs';
import {
  Users,
  Briefcase,
  Target,
  Award,
  SlidersHorizontal,
  FileSpreadsheet,
  Clock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  X,
  Smartphone,
  Table2,
  Check,
  CheckCircle2,
} from 'lucide-react';
import { SHIFTS, STORAGE_KEYS } from '../data/defaultData.js';
import { useIsMobileViewport } from '../hooks/useViewport.ts';
import {
  computeDistributionStats,
  detectDistributionShiftConflicts,
  getMemberEffectiveShiftsForDay,
  isMemberAvailableForCapCycle,
  normalizeMatrix,
  parseCapHour,
  sortMembersWorkingFirst,
  sortOffersByPointsDesc,
} from '../utils/capAlgorithm.js';
import {
  getSavedDistributionForDate,
  readFocusedMemberPreference,
  writeFocusedMemberPreference,
} from '../utils/dashboardSchedule.js';
import { createSliceStore } from '../utils/matrixStore.js';
import {
  addDaysToIso,
  formatCalendarDateHeader,
  formatIsoToDdMmYyyy,
  formatVietnamTimeHHMM,
  getCapDayDateString,
  loadFromStorage,
  saveToStorage,
} from '../utils/storage.js';

const SHIFT_BY_ID = new Map(SHIFTS.map((s) => [s.id, s]));

function formatCompactShifts(shiftIds) {
  if (!Array.isArray(shiftIds) || shiftIds.length === 0) return 'Nghỉ';
  return shiftIds
    .map((id) => SHIFT_BY_ID.get(id)?.label || id)
    .join(', ');
}

const DashboardMemberCell = memo(function DashboardMemberCell({
  store,
  offerId,
  offerCode,
  memberId,
  memberName,
  isFocused,
  onToggleCompletion,
}) {
  const packed = useSyncExternalStore(store.subscribe, () => {
    const s = store.getSnapshot();
    const val = s.recordMatrix[offerId]?.[memberId] ?? 0;
    const isDone = val > 0 && Boolean(s.dateCompletions?.[offerId]?.[memberId]);
    return `${val}:${isDone ? 1 : 0}`;
  });
  const sep = packed.indexOf(':');
  const val = Number(packed.slice(0, sep));
  const isDone = packed.slice(sep + 1) === '1';

  if (val <= 0) {
    return <span className="font-tabular text-slate-300 dark:text-slate-600 font-normal">0</span>;
  }

  return (
    <button
      type="button"
      onClick={() => onToggleCompletion && onToggleCompletion(offerId, memberId, !isDone)}
      aria-pressed={isDone}
      aria-label={`${isDone ? 'Bỏ đánh dấu xong' : 'Đánh dấu đã xong'} ${val} cap của ${memberName} ở offer ${offerCode}`}
      title={
        isDone
          ? 'Đã làm xong cap này (đồng bộ theo thời gian thực). Bấm để bỏ đánh dấu.'
          : 'Bấm để tích dấu đã làm xong cap này'
      }
      className={`inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-md border text-xs font-tabular cursor-pointer ${
        isDone
          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700/80 text-emerald-700 dark:text-emerald-300 font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
          : isFocused
          ? 'bg-white dark:bg-slate-900 border-blue-200 dark:border-blue-700 text-[#1D4ED8] dark:text-blue-300 font-bold hover:border-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/60'
          : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-semibold hover:border-emerald-300 dark:hover:border-emerald-700 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/40'
      }`}
    >
      <span>{val}</span>
      {isDone ? (
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
      ) : (
        <Check className="w-3 h-3 text-slate-300 dark:text-slate-500 shrink-0" aria-hidden="true" />
      )}
    </button>
  );
});

function DashboardView({
  activeGroup,
  canEdit,
  members = [],
  history = [],
  settings = {},
  dashboardDate,
  onChangeDashboardDate,
  completions = {},
  onToggleCompletion,
  onOpenDistributeForDate,
  onNavigate,
  onExportRecord,
}) {
  const [focusedMemberId, setFocusedMemberId] = useState(() => {
    const prefs = loadFromStorage(STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER, {});
    return readFocusedMemberPreference(prefs, activeGroup?.id);
  });
  const [onlyAssignedOffers, setOnlyAssignedOffers] = useState(false);
  const [mobileLayout, setMobileLayout] = useState('cards'); // 'cards' | 'table'
  const isMobileViewport = useIsMobileViewport();
  const tableContainerRef = useRef(null);

  const todayStr = getCapDayDateString();
  const tomorrowStr = addDaysToIso(todayStr, 1);
  const selectedDate = dashboardDate || todayStr;
  const selectedDateDisplay = formatIsoToDdMmYyyy(selectedDate);
  const dateHeaderInfo = formatCalendarDateHeader(selectedDate);
  const nextDateHeaderInfo = formatCalendarDateHeader(addDaysToIso(selectedDate, 1));
  const capCycleLabel = `12h ${dateHeaderInfo.shortDate} → 12h ${nextDateHeaderInfo.shortDate}`;

  const savedRecord = useMemo(
    () => getSavedDistributionForDate(history, selectedDate),
    [history, selectedDate]
  );

  const liveMemberById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members]
  );

  const recordMembers = useMemo(() => {
    if (!savedRecord) return members;
    const snapMembers = Array.isArray(savedRecord.members) && savedRecord.members.length > 0
      ? savedRecord.members
      : members;
    return snapMembers.map((m) => liveMemberById.get(m.id) || m);
  }, [savedRecord, members, liveMemberById]);

  const sortedOffers = useMemo(
    () => (savedRecord ? sortOffersByPointsDesc(savedRecord.campaigns || []) : []),
    [savedRecord]
  );

  const recordMatrix = useMemo(
    () =>
      savedRecord
        ? normalizeMatrix(savedRecord.matrix || {}, sortedOffers, recordMembers)
        : {},
    [savedRecord, sortedOffers, recordMembers]
  );

  const recordStats = useMemo(
    () => computeDistributionStats(recordMatrix, sortedOffers, recordMembers, selectedDate),
    [recordMatrix, sortedOffers, recordMembers, selectedDate]
  );

  const orderedMembers = useMemo(
    () => sortMembersWorkingFirst(recordMembers, selectedDate, recordMatrix),
    [recordMembers, selectedDate, recordMatrix]
  );

  // Restore saved focus preference when switching active group
  useEffect(() => {
    const prefs = loadFromStorage(STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER, {});
    const savedFocus = readFocusedMemberPreference(prefs, activeGroup?.id);
    setFocusedMemberId(savedFocus);
    if (!savedFocus) {
      setOnlyAssignedOffers(false);
    }
  }, [activeGroup?.id]);

  // Prune persisted focus only if that member was removed from the live group roster
  useEffect(() => {
    if (!focusedMemberId || !activeGroup?.id || members.length === 0) return;
    const existsInLiveRoster = members.some((m) => m.id === focusedMemberId);
    const existsInRecord = recordMembers.some((m) => m.id === focusedMemberId);
    if (!existsInLiveRoster && !existsInRecord) {
      setFocusedMemberId(null);
      setOnlyAssignedOffers(false);
      const prefs = loadFromStorage(STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER, {});
      saveToStorage(
        STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER,
        writeFocusedMemberPreference(prefs, activeGroup.id, null)
      );
    }
  }, [activeGroup?.id, members, recordMembers, focusedMemberId]);

  // Scroll focused member column horizontally inside the table container only (avoid vertical page jump)
  useEffect(() => {
    if (!focusedMemberId || !tableContainerRef.current) return;
    const headerBtn = tableContainerRef.current.querySelector(
      `button[data-member-col="${focusedMemberId}"]`
    );
    const scroller = tableContainerRef.current.querySelector(
      '.ant-table-content, .ant-table-body'
    );
    if (headerBtn && scroller) {
      const th = headerBtn.closest('th');
      if (th) {
        const containerRect = scroller.getBoundingClientRect();
        const thRect = th.getBoundingClientRect();
        if (thRect.left < containerRect.left) {
          scroller.scrollLeft -= containerRect.left - thRect.left + 8;
        } else if (thRect.right > containerRect.right) {
          scroller.scrollLeft += thRect.right - containerRect.right + 8;
        }
      }
    }
  }, [focusedMemberId]);

  const focusedMember = useMemo(
    () => recordMembers.find((m) => m.id === focusedMemberId) || null,
    [recordMembers, focusedMemberId]
  );

  const toggleFocusMember = useCallback(
    (memberId) => {
      startTransition(() => {
        setFocusedMemberId((prev) => {
          const next = prev === memberId ? null : memberId;
          if (!next) setOnlyAssignedOffers(false);
          if (activeGroup?.id) {
            const prefs = loadFromStorage(STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER, {});
            saveToStorage(
              STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER,
              writeFocusedMemberPreference(prefs, activeGroup.id, next)
            );
          }
          return next;
        });
      });
    },
    [activeGroup?.id]
  );

  const clearFocus = useCallback(() => {
    startTransition(() => {
      setFocusedMemberId(null);
      setOnlyAssignedOffers(false);
      if (activeGroup?.id) {
        const prefs = loadFromStorage(STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER, {});
        saveToStorage(
          STORAGE_KEYS.DASHBOARD_FOCUS_MEMBER,
          writeFocusedMemberPreference(prefs, activeGroup.id, null)
        );
      }
    });
  }, [activeGroup?.id]);

  const handleToggleOnlyAssigned = useCallback(() => {
    startTransition(() => setOnlyAssignedOffers((prev) => !prev));
  }, []);

  const handleSwitchMobileLayout = useCallback((layout) => {
    startTransition(() => setMobileLayout(layout));
  }, []);

  const handlePrevDate = useCallback(() => {
    onChangeDashboardDate && onChangeDashboardDate(addDaysToIso(selectedDate, -1));
  }, [onChangeDashboardDate, selectedDate]);

  const handleNextDate = useCallback(() => {
    onChangeDashboardDate && onChangeDashboardDate(addDaysToIso(selectedDate, 1));
  }, [onChangeDashboardDate, selectedDate]);

  const handleDatePickerChange = useCallback(
    (val) => {
      if (val && onChangeDashboardDate) {
        onChangeDashboardDate(val.format('YYYY-MM-DD'));
      }
    },
    [onChangeDashboardDate]
  );

  const handleSelectToday = useCallback(() => {
    onChangeDashboardDate && onChangeDashboardDate(todayStr);
  }, [onChangeDashboardDate, todayStr]);

  const handleSelectTomorrow = useCallback(() => {
    onChangeDashboardDate && onChangeDashboardDate(tomorrowStr);
  }, [onChangeDashboardDate, tomorrowStr]);

  const handleOpenDistributeSelectedDate = useCallback(() => {
    if (onOpenDistributeForDate) {
      onOpenDistributeForDate(selectedDate);
    } else if (onNavigate) {
      onNavigate('distribute');
    }
  }, [onOpenDistributeForDate, onNavigate, selectedDate]);

  const handleGoMembers = useCallback(() => {
    onNavigate && onNavigate('members');
  }, [onNavigate]);

  const handleExportSaved = useCallback(() => {
    onExportRecord && onExportRecord(savedRecord);
  }, [onExportRecord, savedRecord]);

  const activeCount = useMemo(
    () => members.filter((m) => m.active !== false).length,
    [members]
  );
  const participatingCount = useMemo(
    () => members.filter((m) => isMemberAvailableForCapCycle(m, selectedDate)).length,
    [members, selectedDate]
  );
  const shiftConflicts = useMemo(
    () =>
      savedRecord
        ? detectDistributionShiftConflicts(
            recordMatrix,
            sortedOffers,
            recordMembers,
            selectedDate,
            settings?.useShiftMatching !== false
          )
        : { hasConflicts: false, unavailableWithCap: [], nonCa3OnEvening: [] },
    [savedRecord, recordMatrix, sortedOffers, recordMembers, selectedDate, settings?.useShiftMatching]
  );
  const dateCompletions = useMemo(
    () => completions?.[selectedDate] || {},
    [completions, selectedDate]
  );

  const cellStoreRef = useRef(null);
  if (!cellStoreRef.current) {
    cellStoreRef.current = createSliceStore({
      recordMatrix,
      dateCompletions,
    });
  }
  useLayoutEffect(() => {
    cellStoreRef.current.setState({
      recordMatrix,
      dateCompletions,
    });
  }, [recordMatrix, dateCompletions]);

  const completionStats = useMemo(() => {
    let totalCap = 0;
    let completedCap = 0;
    let totalSlots = 0;
    let doneSlots = 0;
    if (!savedRecord) return { totalCap, completedCap, totalSlots, doneSlots };
    for (const camp of sortedOffers) {
      for (const mem of recordMembers) {
        const qty = Number(recordMatrix[camp.id]?.[mem.id] ?? 0);
        if (qty > 0) {
          totalCap += qty;
          totalSlots += 1;
          if (dateCompletions?.[camp.id]?.[mem.id]) {
            completedCap += qty;
            doneSlots += 1;
          }
        }
      }
    }
    return { totalCap, completedCap, totalSlots, doneSlots };
  }, [savedRecord, sortedOffers, recordMembers, recordMatrix, dateCompletions]);

  const focusedSummary = useMemo(() => {
    if (!focusedMember || !savedRecord) return null;
    const mStat = recordStats.memberTotalsMap[focusedMember.id];
    const assignedOffers = sortedOffers.filter(
      (camp) => (recordMatrix[camp.id]?.[focusedMember.id] ?? 0) > 0
    );
    let completedCap = 0;
    for (const camp of assignedOffers) {
      if (dateCompletions?.[camp.id]?.[focusedMember.id]) {
        completedCap += Number(recordMatrix[camp.id]?.[focusedMember.id] ?? 0);
      }
    }
    return {
      totalCap: mStat ? mStat.totalCap : 0,
      totalPoints: mStat ? mStat.totalPoints : 0,
      offerCount: assignedOffers.length,
      completedCap,
    };
  }, [focusedMember, savedRecord, recordStats.memberTotalsMap, sortedOffers, recordMatrix, dateCompletions]);

  const displayedOffers = useMemo(() => {
    if (!savedRecord) return [];
    if (!focusedMember || !onlyAssignedOffers) return sortedOffers;
    return sortedOffers.filter(
      (camp) => (recordMatrix[camp.id]?.[focusedMember.id] ?? 0) > 0
    );
  }, [savedRecord, focusedMember, onlyAssignedOffers, sortedOffers, recordMatrix]);

  const mobileGroupedByHour = useMemo(() => {
    if (!savedRecord) return [];
    const source = focusedMember
      ? sortedOffers.filter((camp) => (recordMatrix[camp.id]?.[focusedMember.id] ?? 0) > 0)
      : sortedOffers;
    const groupsMap = new Map();
    for (const offer of source) {
      const hour = offer.capHour || 'Khác';
      if (!groupsMap.has(hour)) groupsMap.set(hour, []);
      groupsMap.get(hour).push(offer);
    }
    return [...groupsMap.entries()].sort(([ha], [hb]) => {
      const pa = parseCapHour(ha);
      const pb = parseCapHour(hb);
      if (pa === null && pb === null) return ha.localeCompare(hb);
      if (pa === null) return 1;
      if (pb === null) return -1;
      return pa - pb;
    });
  }, [savedRecord, focusedMember, sortedOffers, recordMatrix]);

  const kpis = useMemo(
    () => [
      {
        label: activeGroup?.name || 'Nhóm hiện tại',
        value: `${activeCount}/${members.length}`,
        sub:
          participatingCount < activeCount
            ? `${participatingCount} TV có ca chia cap`
            : 'Thành viên hoạt động',
        icon: Users,
      },
      {
        label: `Offer ngày ${dateHeaderInfo.shortDate}`,
        value: savedRecord ? sortedOffers.length : 0,
        sub: savedRecord
          ? `Tổng ${recordStats.expectedTotalCap} cap`
          : 'Nhóm trưởng chưa chia cap',
        icon: Briefcase,
      },
      {
        label: 'Tổng điểm nhóm',
        value: savedRecord
          ? `${recordStats.expectedTotalPoints.toLocaleString('vi-VN')} point`
          : '0 point',
        sub: savedRecord
          ? `Độ lệch: ${recordStats.pointSpread} point`
          : 'Chưa lưu bảng chia cap',
        icon: Award,
      },
      {
        label: 'Nhiều điểm cap nhất',
        value: (() => {
          const topList =
            recordStats.maxPointsMembers && recordStats.maxPointsMembers.length > 0
              ? recordStats.maxPointsMembers
              : recordStats.maxPointsMember
                ? [recordStats.maxPointsMember]
                : [];
          const top = topList[0];
          if (!savedRecord || !top || (top.totalPoints <= 0 && top.totalCap <= 0)) {
            return '—';
          }
          if (topList.length > 2) {
            return `${topList[0].name}, ${topList[1].name} +${topList.length - 2}`;
          }
          return topList.map((m) => m.name).join(', ');
        })(),
        sub: (() => {
          const top = recordStats.maxPointsMember;
          if (!savedRecord || !top || (top.totalPoints <= 0 && top.totalCap <= 0)) {
            return 'Nhóm trưởng chưa chia cap';
          }
          return `${top.totalPoints.toLocaleString('vi-VN')} point · ${top.totalCap} cap`;
        })(),
        icon: Target,
      },
    ],
    [
      activeGroup?.name,
      activeCount,
      members.length,
      participatingCount,
      dateHeaderInfo.shortDate,
      savedRecord,
      sortedOffers.length,
      recordStats.expectedTotalCap,
      recordStats.expectedTotalPoints,
      recordStats.pointSpread,
      recordStats.maxPointsMembers,
      recordStats.maxPointsMember,
    ]
  );

  const columns = useMemo(
    () => [
    {
      title: 'ID',
      dataIndex: 'code',
      key: 'code',
      fixed: 'left',
      width: 60,
      render: (code, camp) => {
        const isAssigned = focusedMember
          ? (recordMatrix[camp.id]?.[focusedMember.id] ?? 0) > 0
          : false;
        return (
          <span
            className={`font-tabular text-xs sm:text-sm ${
              isAssigned ? 'font-bold text-[#1D4ED8] dark:text-blue-400' : 'font-semibold text-slate-900 dark:text-slate-100'
            }`}
          >
            {code}
          </span>
        );
      },
    },
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      fixed: 'left',
      width: 172,
      render: (name, camp) => {
        const isAssigned = focusedMember
          ? (recordMatrix[camp.id]?.[focusedMember.id] ?? 0) > 0
          : false;
        return (
          <div
            className={`text-xs truncate max-w-[154px] ${
              isAssigned ? 'font-semibold text-slate-950 dark:text-white' : 'font-medium text-slate-800 dark:text-slate-200'
            }`}
            title={name}
          >
            {name}
          </div>
        );
      },
    },
    {
      title: 'Giờ cap chung',
      dataIndex: 'capHour',
      key: 'capHour',
      fixed: 'left',
      align: 'center',
      width: 108,
      render: (capHour, camp) => {
        const isAssigned = focusedMember
          ? (recordMatrix[camp.id]?.[focusedMember.id] ?? 0) > 0
          : false;
        return (
          <span
            className={`inline-flex items-center gap-1 font-tabular text-xs whitespace-nowrap ${
              isAssigned ? 'font-bold text-[#1D4ED8] dark:text-blue-400' : 'font-semibold text-slate-800 dark:text-slate-200'
            }`}
          >
            <Clock className="w-3 h-3 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
            {capHour || '-'}
          </span>
        );
      },
    },
    {
      title: 'Tổng cap',
      dataIndex: 'totalCap',
      key: 'totalCap',
      align: 'right',
      width: 112,
      render: (val) => (
        <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">{val}</span>
      ),
    },
    {
      title: 'Điểm/cap',
      dataIndex: 'pointsPerCap',
      key: 'pointsPerCap',
      align: 'right',
      width: 88,
      render: (val) => (
        <span className="font-tabular font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap text-xs">
          {val} point
        </span>
      ),
    },
    ...orderedMembers.map((mem) => {
      const eff = getMemberEffectiveShiftsForDay(mem, selectedDate);
      const hasNextCa1 = eff.nextDayShifts.includes('ca1');
      const isAvailable = isMemberAvailableForCapCycle(mem, selectedDate);
      const isFocused = focusedMember?.id === mem.id;
      const isDimmed = Boolean(focusedMember) && !isFocused;

      return {
        title: (
          <button
            type="button"
            data-member-col={mem.id}
            onClick={() => toggleFocusMember(mem.id)}
            aria-pressed={isFocused}
            aria-label={`Xem cap của ${mem.name}`}
            title={
              isFocused
                ? `Đang làm nổi bật cap của ${mem.name}. Bấm lại để xem tất cả.`
                : `Bấm để xem nhanh các cap của ${mem.name}`
            }
            className={`w-full min-h-[58px] flex flex-col justify-center px-1 py-1 rounded-md text-center leading-tight cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[#2563EB] ${
              isFocused
                ? 'bg-[#2563EB]/10 dark:bg-blue-500/20 text-[#1D4ED8] dark:text-blue-300'
                : 'hover:bg-blue-50/70 dark:hover:bg-slate-800/80'
            }`}
          >
            <div
              className={`font-semibold whitespace-nowrap text-xs ${
                isFocused ? 'text-[#1D4ED8] dark:text-blue-300' : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {mem.name}
            </div>
            <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400 whitespace-nowrap mt-0.5">
              Nay: {formatCompactShifts(eff.todayShifts)}
            </div>
            <div
              className={`text-[10px] font-normal whitespace-nowrap ${
                hasNextCa1 ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              Mai: {hasNextCa1 ? 'Ca1' : formatCompactShifts(eff.nextDayShifts)}
            </div>
            {!isAvailable && mem.active !== false && (
              <div className="text-[10px] font-semibold text-red-500 dark:text-red-400 whitespace-nowrap">
                Không chia cap
              </div>
            )}
          </button>
        ),
        key: mem.id,
        align: 'center',
        width: 108,
        onHeaderCell: () => ({
          className: `cap-col-interactive ${
            isFocused ? 'cap-col-focused' : isDimmed ? 'cap-col-dimmed' : ''
          }`,
        }),
        onCell: () => ({
          className: isFocused
            ? 'cap-col-focused'
            : isDimmed
            ? 'cap-col-dimmed'
            : '',
        }),
        render: (_, camp) => (
          <DashboardMemberCell
            store={cellStoreRef.current}
            offerId={camp.id}
            offerCode={camp.code}
            memberId={mem.id}
            memberName={mem.name}
            isFocused={isFocused}
            onToggleCompletion={onToggleCompletion}
          />
        ),
      };
    }),
  ],
  [
    focusedMember,
    recordMatrix,
    orderedMembers,
    selectedDate,
    onToggleCompletion,
    toggleFocusMember,
  ]
  );

  const getRowClassName = useCallback(
    (camp) => {
      if (!focusedMember) return '';
      const myCap = recordMatrix[camp.id]?.[focusedMember.id] ?? 0;
      return myCap > 0 ? 'cap-row-active' : 'cap-row-dimmed';
    },
    [focusedMember, recordMatrix]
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
            {recordStats.assignedTotalCap}
          </Table.Summary.Cell>
          <Table.Summary.Cell index={4} align="right" className="text-slate-400 dark:text-slate-500">
            -
          </Table.Summary.Cell>
          {orderedMembers.map((mem, idx) => {
            const mStat = recordStats.memberTotalsMap[mem.id];
            const isFocused = focusedMember?.id === mem.id;
            const isDimmed = Boolean(focusedMember) && !isFocused;
            return (
              <Table.Summary.Cell
                key={mem.id}
                index={5 + idx}
                align="center"
                className={`font-tabular font-bold ${
                  isFocused
                    ? 'cap-col-focused text-[#1D4ED8] dark:text-blue-300'
                    : isDimmed
                    ? 'cap-col-dimmed text-[#0F172A] dark:text-slate-100'
                    : 'text-[#0F172A] dark:text-slate-100'
                }`}
              >
                <span>{mStat ? mStat.totalCap : 0}</span>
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
            {recordStats.assignedTotalPoints.toLocaleString('vi-VN')} point
          </Table.Summary.Cell>
          <Table.Summary.Cell index={4} align="right" className="text-slate-400 dark:text-slate-500">
            -
          </Table.Summary.Cell>
          {orderedMembers.map((mem, idx) => {
            const mStat = recordStats.memberTotalsMap[mem.id];
            const isFocused = focusedMember?.id === mem.id;
            const isDimmed = Boolean(focusedMember) && !isFocused;
            return (
              <Table.Summary.Cell
                key={mem.id}
                index={5 + idx}
                align="center"
                className={`font-tabular font-semibold whitespace-nowrap ${
                  isFocused
                    ? 'cap-col-focused text-[#1D4ED8] dark:text-blue-300'
                    : isDimmed
                    ? 'cap-col-dimmed text-[#2563EB] dark:text-blue-400'
                    : 'text-[#2563EB] dark:text-blue-400'
                }`}
              >
                <span>{(mStat ? mStat.totalPoints : 0).toLocaleString('vi-VN')} point</span>
              </Table.Summary.Cell>
            );
          })}
        </Table.Summary.Row>
      </Table.Summary>
    ),
    [orderedMembers, recordStats, focusedMember]
  );

  return (
    <div className="flex flex-col gap-5">
      {/* Date Filter Bar for Dashboard */}
      <section className="cap-card p-3.5 sm:px-5 sm:py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="dashboard-date-picker"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
          >
            <CalendarDays className="w-4 h-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
            Xem cap theo ngày:
          </label>
          <div className="inline-flex items-center gap-1">
            <Button
              size="small"
              aria-label="Xem ngày trước"
              icon={<ChevronLeft className="w-3.5 h-3.5" />}
              onClick={handlePrevDate}
            />
            <DatePicker
              id="dashboard-date-picker"
              size="small"
              allowClear={false}
              format="DD/MM/YYYY"
              transitionName="cap-select-dropdown"
              value={dayjs(selectedDate, 'YYYY-MM-DD')}
              onChange={handleDatePickerChange}
              className="w-36 font-tabular"
            />
            <Button
              size="small"
              aria-label="Xem ngày tiếp theo"
              icon={<ChevronRight className="w-3.5 h-3.5" />}
              onClick={handleNextDate}
            />
          </div>
          <div className="inline-flex items-center gap-1">
            <Button
              size="small"
              type={selectedDate === todayStr ? 'primary' : 'default'}
              ghost={selectedDate === todayStr}
              onClick={handleSelectToday}
            >
              Hôm nay
            </Button>
            <Button
              size="small"
              type={selectedDate === tomorrowStr ? 'primary' : 'default'}
              ghost={selectedDate === tomorrowStr}
              onClick={handleSelectTomorrow}
            >
              Ngày mai
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium">
          <span className="text-slate-500 dark:text-slate-400 font-tabular whitespace-nowrap">
            {capCycleLabel}
          </span>
          <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
          {savedRecord ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Đã lưu lúc{' '}
              <span className="font-tabular">
                {formatVietnamTimeHHMM(savedRecord.savedAt)}
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Nhóm trưởng chưa chia cap
            </span>
          )}
        </div>
      </section>

      {/* Compact 4-KPI Row (2x2 on phone, 4-col on desktop) */}
      <section aria-label="Thống kê nhanh" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="cap-card p-3 sm:p-4 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                  <Icon className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0 sm:hidden" aria-hidden="true" />
                  <span className="truncate">{kpi.label}</span>
                </div>
                <div className="text-base sm:text-xl font-bold text-slate-900 dark:text-slate-100 font-tabular mt-0.5 sm:mt-1 truncate">
                  {kpi.value}
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-tabular leading-tight sm:truncate">{kpi.sub}</div>
              </div>
              <div className="hidden sm:flex w-10 h-10 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-400 items-center justify-center shrink-0">
                <Icon className="w-5 h-5" aria-hidden="true" />
              </div>
            </div>
          );
        })}
      </section>

      {/* Shift Conflict Alert when member shifts changed since saved distribution */}
      {canEdit && savedRecord && shiftConflicts.hasConflicts && (
        <Alert
          type="warning"
          showIcon
          title="Lịch ca làm vừa thay đổi so với bảng chia cap đã lưu"
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>
                {shiftConflicts.unavailableWithCap.length > 0 &&
                  `Có thành viên đang nghỉ chu kỳ vẫn giữ cap (${shiftConflicts.unavailableWithCap.map((x) => `${x.name}: ${x.cap}`).join(', ')}). `}
                {shiftConflicts.nonCa3OnEvening.length > 0 &&
                  `Có thành viên chưa khớp điều kiện ca cho offer mở 20h+ (${shiftConflicts.nonCa3OnEvening.slice(0, 3).map((x) => `${x.name} - ${x.offerCode}`).join(', ')}).`}
              </span>
              {onOpenDistributeForDate && (
                <Button size="small" type="primary" onClick={handleOpenDistributeSelectedDate}>
                  Mở Chia cap ngày {dateHeaderInfo.shortDate}
                </Button>
              )}
            </div>
          }
        />
      )}

      {/* Main Daily CAP Distribution Table OR Empty State */}
      {!savedRecord ? (
        <section className="cap-card px-5 py-12 text-center flex flex-col items-center justify-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Clock className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="max-w-md">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 m-0">
              Nhóm trưởng chưa chia cap
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1.5 mb-0">
              {canEdit
                ? `Ngày ${selectedDateDisplay} chưa có bảng chia cap nào được lưu lên Dashboard. Hãy vào mục Chia cap, điều chỉnh và bấm nút "Lưu bảng chia cap" để hiển thị tại đây.`
                : `Ngày ${selectedDateDisplay} chưa được Nhóm trưởng chia và lưu bảng cap. Vui lòng quay lại sau hoặc chọn ngày khác để xem lại.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
            {canEdit ? (
              <Button
                type="primary"
                icon={<SlidersHorizontal className="w-4 h-4" />}
                onClick={handleOpenDistributeSelectedDate}
              >
                Chia cap ngày {dateHeaderInfo.shortDate}
              </Button>
            ) : (
              <Button
                type="primary"
                icon={<CalendarDays className="w-4 h-4" />}
                onClick={handleGoMembers}
              >
                Xem lịch làm
              </Button>
            )}
            {selectedDate !== todayStr && (
              <Button onClick={handleSelectToday}>
                Về ngày hôm nay
              </Button>
            )}
          </div>
        </section>
      ) : (
      <section className="cap-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Bảng chia cap ngày {selectedDateDisplay} – {activeGroup?.name || 'Nhóm 1'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-0">
              {recordStats.isAllValid
                ? `Khớp ${recordStats.assignedTotalCap}/${recordStats.expectedTotalCap} cap · Tiến độ: ${completionStats.completedCap}/${completionStats.totalCap} cap xong · Tổng ${recordStats.assignedTotalPoints.toLocaleString('vi-VN')} point · Lệch cap: ${recordStats.capSpread}`
                : `Cảnh báo: Có ${recordStats.invalidCampaigns.length} offer chưa khớp tổng cap`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit ? (
              <Button
                icon={<SlidersHorizontal className="w-4 h-4" />}
                onClick={handleOpenDistributeSelectedDate}
              >
                Điều chỉnh chia cap
              </Button>
            ) : (
              <Button
                icon={<CalendarDays className="w-4 h-4" />}
                onClick={handleGoMembers}
              >
                Xem lịch làm
              </Button>
            )}
            <Button
              type="primary"
              ghost
              icon={<FileSpreadsheet className="w-4 h-4" />}
              onClick={handleExportSaved}
            >
              Xuất Excel
            </Button>
          </div>
        </div>

        {/* Quick Personal CAP Focus Bar */}
        {recordMembers.length > 0 && (
          <div className="flex flex-col gap-2 mb-3.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 min-w-0 max-w-full">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 mr-1 whitespace-nowrap shrink-0">
                <Eye className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                Xem nhanh cap của:
              </span>
              <div
                role="group"
                aria-label="Chọn thành viên để làm nổi bật cap"
                className="flex flex-nowrap sm:flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg overflow-x-auto max-w-full"
              >
                <button
                  type="button"
                  onClick={clearFocus}
                  aria-pressed={!focusedMember}
                  className={`px-3 py-1.5 sm:px-2.5 sm:py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    !focusedMember
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Tất cả
                </button>
                {orderedMembers.map((mem) => {
                  const isActive = focusedMember?.id === mem.id;
                  const isResting =
                    mem.active === false || !isMemberAvailableForCapCycle(mem, selectedDate);
                  return (
                    <button
                      key={mem.id}
                      type="button"
                      onClick={() => toggleFocusMember(mem.id)}
                      aria-pressed={isActive}
                      className={`px-3 py-1.5 sm:px-2.5 sm:py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-[#2563EB] text-white shadow-sm'
                          : isResting
                            ? 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-700/70'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-700/70'
                      }`}
                    >
                      {mem.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="min-h-[30px] flex flex-wrap items-center justify-between gap-2">
              <div
                aria-live="polite"
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-300 min-w-0"
              >
                {focusedMember && focusedSummary ? (
                  <>
                    <span>
                      Đang xem cap của{' '}
                      <strong className="font-semibold text-[#1D4ED8] dark:text-blue-400">{focusedMember.name}</strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">
                      {focusedSummary.totalCap} cap
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="font-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                      Đã xong {focusedSummary.completedCap}/{focusedSummary.totalCap} cap
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="font-tabular font-semibold text-[#2563EB] dark:text-blue-400">
                      {focusedSummary.totalPoints.toLocaleString('vi-VN')} point
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="font-tabular text-slate-700 dark:text-slate-300">
                      {focusedSummary.offerCount} offer cần làm
                    </span>
                  </>
                ) : (
                  <span className="text-slate-400 dark:text-slate-500">
                    Bấm tên thành viên hoặc tiêu đề cột để làm nổi bật tiến độ cá nhân.
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!focusedMember}
                  onClick={handleToggleOnlyAssigned}
                  aria-pressed={Boolean(focusedMember && onlyAssignedOffers)}
                  className={`px-2.5 py-1 min-w-[164px] text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    !focusedMember
                      ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-300 dark:text-slate-600 cursor-not-allowed'
                      : onlyAssignedOffers
                        ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300 cursor-pointer'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer'
                  }`}
                >
                  {focusedMember && onlyAssignedOffers ? 'Đang lọc offer cần làm' : 'Chỉ hiện offer cần làm'}
                </button>
                <button
                  type="button"
                  disabled={!focusedMember}
                  onClick={clearFocus}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    !focusedMember
                      ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-300 dark:text-slate-600 cursor-not-allowed'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer'
                  }`}
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  Xem tất cả
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile View Switcher (< md only) */}
        <div className="flex md:hidden items-center justify-between gap-2 mb-3">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Hiển thị trên điện thoại:</span>
          <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => handleSwitchMobileLayout('cards')}
              aria-pressed={mobileLayout === 'cards'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                mobileLayout === 'cards' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              Thẻ gọn
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMobileLayout('table')}
              aria-pressed={mobileLayout === 'table'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                mobileLayout === 'table' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
              Bảng đầy đủ
            </button>
          </div>
        </div>

        {/* Mobile Compact Cards Grouped by Giờ CAP chung */}
        {isMobileViewport && mobileLayout === 'cards' && (
          <div className="flex flex-col gap-3 md:hidden">
            {mobileGroupedByHour.length === 0 ? (
              <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                {focusedMember
                  ? `${focusedMember.name} chưa được chia cap nào hôm nay.`
                  : 'Chưa có offer nào cho nhóm này.'}
              </div>
            ) : (
              mobileGroupedByHour.map(([hour, hourOffers]) => (
                <div key={hour} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 px-1 pt-1">
                    <span className="inline-flex items-center gap-1.5 text-[#1D4ED8] dark:text-blue-400 font-tabular">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      Giờ cap chung: {hour}
                    </span>
                    <span className="font-tabular text-slate-400 dark:text-slate-500">{hourOffers.length} offer</span>
                  </div>
                  <div className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 overflow-hidden">
                    {hourOffers.map((offer) => {
                      const focusedQty = focusedMember
                        ? Number(recordMatrix[offer.id]?.[focusedMember.id] ?? 0)
                        : null;
                      const focusedDone = focusedMember
                        ? Boolean(dateCompletions?.[offer.id]?.[focusedMember.id])
                        : false;
                      const assignedMembers = !focusedMember
                        ? orderedMembers
                            .map((m) => ({
                              id: m.id,
                              name: m.name,
                              qty: Number(recordMatrix[offer.id]?.[m.id] ?? 0),
                              done: Boolean(dateCompletions?.[offer.id]?.[m.id]),
                            }))
                            .filter((x) => x.qty > 0)
                        : [];

                      return (
                        <div key={offer.id} className="px-3 py-2.5 flex items-start justify-between gap-2.5 min-w-0">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-tabular font-bold text-[#1D4ED8] dark:text-blue-400">{offer.code}</span>
                              <span className="font-tabular text-slate-500 dark:text-slate-400">· {offer.pointsPerCap} point</span>
                            </div>
                            <div className="text-xs font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-words">
                              {offer.name}
                            </div>
                            {!focusedMember && assignedMembers.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 mt-2 min-w-0 max-w-full">
                                {assignedMembers.map((x) => (
                                  <button
                                    key={x.id}
                                    type="button"
                                    onClick={() =>
                                      onToggleCompletion && onToggleCompletion(offer.id, x.id, !x.done)
                                    }
                                    aria-pressed={x.done}
                                    className={`inline-flex items-center gap-1 px-2 py-1 min-h-[32px] rounded-md border text-xs font-tabular cursor-pointer transition-colors ${
                                      x.done
                                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700/80 text-emerald-700 dark:text-emerald-300 font-semibold'
                                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-emerald-700'
                                    }`}
                                  >
                                    <span>{x.name} ({x.qty})</span>
                                    {x.done && (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                    )}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="shrink-0 flex flex-col items-end gap-1.5">
                            <div className="text-right">
                              <div className="font-tabular text-base font-bold text-[#1D4ED8] dark:text-blue-400 leading-tight">
                                {focusedMember ? focusedQty : offer.totalCap}
                              </div>
                              <div className="text-[10px] text-slate-400 dark:text-slate-500 font-tabular">cap</div>
                            </div>
                            {focusedMember && focusedQty > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  onToggleCompletion &&
                                  onToggleCompletion(offer.id, focusedMember.id, !focusedDone)
                                }
                                aria-pressed={focusedDone}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-md border text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                                  focusedDone
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700/80 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300'
                                }`}
                              >
                                {focusedDone ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                    <span>Đã xong</span>
                                  </>
                                ) : (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
                                    <span>Xong</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Full Matrix Table (Always visible on md+, or when toggled to table on mobile) */}
        {(!isMobileViewport || mobileLayout === 'table') && (
          <div
            ref={tableContainerRef}
            className={mobileLayout === 'cards' ? 'hidden md:block' : 'block'}
          >
            <Table
            dataSource={displayedOffers}
            columns={columns}
            rowKey="id"
            tableLayout="fixed"
            pagination={false}
            size="small"
            bordered
            scroll={{ x: Math.max(940, 561 + orderedMembers.length * 108) }}
            rowClassName={getRowClassName}
            locale={{
              emptyText:
                focusedMember && onlyAssignedOffers
                  ? `${focusedMember.name} chưa được chia cap nào ngày ${dateHeaderInfo.shortDate}.`
                  : 'Chưa có offer nào trong bảng chia này.',
            }}
            summary={renderTableSummary}
          />
          </div>
        )}
      </section>
      )}
    </div>
  );
}

export default memo(DashboardView);
