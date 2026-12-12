import React, { memo, useEffect, useMemo, useState } from 'react';
import { Alert, Button, DatePicker, Table } from 'antd';
import dayjs from 'dayjs';
import { CalendarRange, FileSpreadsheet, Layers, Moon, Smartphone, Sun, Table2 } from 'lucide-react';
import { useIsMobileViewport } from '../hooks/useViewport.ts';
import {
  formatYearMonthLabel,
  getDefaultSummaryMonth,
  shiftYearMonth,
  summarizeGroupMonth,
} from '../utils/monthlyShiftSummary.js';
import { getTodayDateString } from '../utils/storage.js';

function MonthlyShiftSummaryPanel({
  activeGroup,
  members = [],
  onOpenImportModal,
  canEdit,
  onNotify,
}) {
  const isMobileViewport = useIsMobileViewport();
  const todayStr = getTodayDateString();
  const currentYm = todayStr.slice(0, 7);
  const prevYm = shiftYearMonth(currentYm, -1);

  const [selectedMonth, setSelectedMonth] = useState(() =>
    getDefaultSummaryMonth(todayStr, members)
  );
  const [mobileSummaryLayout, setMobileSummaryLayout] = useState('cards'); // 'cards' | 'table'
  const showMobileSummaryCards = isMobileViewport && mobileSummaryLayout === 'cards';
  const showFullSummaryTable = !isMobileViewport || mobileSummaryLayout === 'table';

  useEffect(() => {
    setSelectedMonth(getDefaultSummaryMonth(todayStr, members));
  }, [activeGroup?.id]);

  const summary = useMemo(
    () => summarizeGroupMonth(members, selectedMonth, todayStr),
    [members, selectedMonth, todayStr]
  );

  const handleExportExcel = async () => {
    try {
      const { exportMonthlyShiftSummaryToExcel } = await import('../utils/excelService.js');
      const res = exportMonthlyShiftSummaryToExcel({
        summary,
        groupName: activeGroup?.name || 'Nhóm',
      });
      if (!res.ok) {
        onNotify?.('error', res.error || 'Không thể xuất file Excel.');
      } else {
        onNotify?.('success', `Đã xuất file Excel tổng kết tháng ${summary.monthLabel}.`);
      }
    } catch {
      onNotify?.('error', 'Không thể tải module xuất Excel. Vui lòng thử lại.');
    }
  };

  const formatShortDdMm = (isoDate) => {
    const parts = String(isoDate || '').split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(isoDate || '');
  };

  const SHIFT_SHORT_MAP = { ca1: 'Ca1', ca2: 'Ca2', ca3: 'Ca3' };

  const columns = useMemo(
    () => [
    {
      title: 'STT',
      key: 'stt',
      width: 52,
      align: 'center',
      render: (_, __, idx) => (
        <span className="font-tabular text-xs font-semibold text-slate-500 dark:text-slate-400">{idx + 1}</span>
      ),
    },
    {
      title: 'Họ và Tên',
      dataIndex: 'memberName',
      key: 'memberName',
      width: 175,
      render: (name, row) => (
        <div className="leading-snug py-0.5">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-tabular mt-0.5">
            {row.isLeader ? 'Nhóm trưởng' : row.isNew ? 'TV mới' : 'Thành viên'}
            {' · '}
            <span
              className={
                row.recordedDaysCount === 0
                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                  : row.missingDaysCount > 0
                  ? 'text-slate-600 dark:text-slate-300'
                  : 'text-emerald-700 dark:text-emerald-400'
              }
            >
              {row.recordedDaysCount}/{row.daysInMonth} ngày
            </span>
          </div>
        </div>
      ),
    },
    {
      title: 'Làm 3 ca (Ca1, 2, 3)',
      dataIndex: 'threeShiftDays',
      key: 'threeShiftDays',
      width: 245,
      render: (val, row) => (
        <div className="flex flex-col gap-1.5 py-0.5">
          <div className="font-tabular flex items-baseline gap-1">
            <span className={`text-base font-bold ${val > 0 ? 'text-[#1D4ED8] dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}`}>
              {val}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">ngày</span>
          </div>
          {row.recordedDaysCount === 0 ? (
            <span className="text-xs text-slate-400 dark:text-slate-500">Chưa có lịch</span>
          ) : row.threeShiftDates.length === 0 ? (
            <span className="text-xs text-slate-400 dark:text-slate-500">Không có</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.threeShiftDates.map((d) => (
                <span
                  key={d}
                  className="px-1.5 py-0.5 rounded bg-blue-50/80 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800/80 text-[#1D4ED8] dark:text-blue-300 text-[11px] font-medium font-tabular"
                >
                  {formatShortDdMm(d)}
                </span>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Làm Ca1, Ca3',
      dataIndex: 'ca1Ca3Days',
      key: 'ca1Ca3Days',
      width: 245,
      render: (val, row) => (
        <div className="flex flex-col gap-1.5 py-0.5">
          <div className="font-tabular flex flex-wrap items-baseline gap-x-1.5">
            <span>
              <span className={`text-base font-bold ${val > 0 ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}`}>
                {val}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 ml-1">ngày</span>
            </span>
            {row.threeShiftDays > 0 && val > 0 && row.ca1Ca3OnlyDays > 0 && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                ({row.ca1Ca3OnlyDays} chỉ 1,3 + {row.threeShiftDays} 3 ca)
              </span>
            )}
          </div>
          {row.recordedDaysCount === 0 ? (
            <span className="text-xs text-slate-400 dark:text-slate-500">Chưa có lịch</span>
          ) : val === 0 ? (
            <span className="text-xs text-slate-400 dark:text-slate-500">Không có</span>
          ) : row.ca1Ca3OnlyDays === 0 ? (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Trùng {row.threeShiftDays} ngày làm 3 ca
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1">
              {row.ca1Ca3OnlyDates.map((d) => (
                <span
                  key={d}
                  className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-medium font-tabular"
                >
                  {formatShortDdMm(d)}
                </span>
              ))}
              {row.threeShiftDays > 0 && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-0.5">
                  + {row.threeShiftDays} ngày 3 ca
                </span>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Ngày nghỉ trong tháng',
      dataIndex: 'offDaysFormatted',
      key: 'offDays',
      width: 270,
      render: (formatted, row) => (
        <div className="flex flex-col gap-1.5 py-0.5">
          <div className="font-tabular flex items-baseline gap-1">
            <span
              className={`text-base font-bold ${
                row.offDays > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {formatted}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">ngày</span>
          </div>
          {row.recordedDaysCount === 0 ? (
            <span className="text-xs text-slate-400 dark:text-slate-500">Chưa có lịch</span>
          ) : row.offDayEntries.length === 0 ? (
            <span className="text-xs text-slate-400 dark:text-slate-500">Không nghỉ ngày nào</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.offDayEntries.map((entry) => {
                const ddmm = formatShortDdMm(entry.date);
                const isHalf = entry.amount === 0.5;
                const shiftLbl = isHalf
                  ? SHIFT_SHORT_MAP[entry.shifts?.[0]] || entry.shifts?.[0]
                  : '';
                return (
                  <span
                    key={entry.date}
                    title={
                      isHalf
                        ? `${ddmm}: chỉ làm ${shiftLbl} (tính nghỉ 0,5)`
                        : `${ddmm}: nghỉ cả ngày (1)`
                    }
                    className={`px-1.5 py-0.5 rounded border text-[11px] font-medium font-tabular ${
                      isHalf
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700/80 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {isHalf ? `${ddmm} · 0,5 (${shiftLbl})` : ddmm}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      ),
    },
  ],
  []
  );

  return (
    <div className="flex flex-col gap-4">
      <section className="cap-card p-4 sm:p-5 flex flex-col gap-4 min-w-0 w-full">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Tổng kết ca làm tháng {summary.monthLabel} – {activeGroup?.name}
            </h3>
          </div>

          <div className="flex flex-wrap items-center justify-between md:justify-end gap-2 min-w-0 max-w-full md:shrink-0">
            <div className="inline-flex md:hidden items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setMobileSummaryLayout('cards')}
                aria-pressed={mobileSummaryLayout === 'cards'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileSummaryLayout === 'cards'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                Thu gọn
              </button>
              <button
                type="button"
                onClick={() => setMobileSummaryLayout('table')}
                aria-pressed={mobileSummaryLayout === 'table'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileSummaryLayout === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                Bảng đầy đủ
              </button>
            </div>
            <Button
              size="middle"
              icon={<FileSpreadsheet className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />}
              onClick={handleExportExcel}
              disabled={members.length === 0}
              className="whitespace-nowrap shrink-0"
            >
              Xuất Excel
            </Button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2">
            <div className="w-full sm:w-32 shrink-0">
              <DatePicker
                picker="month"
                size="middle"
                allowClear={false}
                format="MM/YYYY"
                transitionName="cap-select-dropdown"
                aria-label="Chọn tháng tổng kết"
                value={dayjs(summary.yearMonth, 'YYYY-MM')}
                onChange={(val) => {
                  if (val) {
                    setSelectedMonth(val.format('YYYY-MM'));
                  }
                }}
                className="w-full font-tabular"
              />
            </div>
            {prevYm && (
              <Button
                size="middle"
                type={summary.yearMonth === prevYm ? 'primary' : 'default'}
                ghost={summary.yearMonth === prevYm}
                onClick={() => setSelectedMonth(prevYm)}
                className="font-tabular whitespace-nowrap w-full sm:w-auto px-2 sm:px-3"
              >
                <span className="sm:hidden">Tháng trước</span>
                <span className="hidden sm:inline">Tháng trước ({formatYearMonthLabel(prevYm)})</span>
              </Button>
            )}
            <Button
              size="middle"
              type={summary.yearMonth === currentYm ? 'primary' : 'default'}
              ghost={summary.yearMonth === currentYm}
              onClick={() => setSelectedMonth(currentYm)}
              className="font-tabular whitespace-nowrap w-full sm:w-auto px-2 sm:px-3"
            >
              <span className="sm:hidden">Tháng này</span>
              <span className="hidden sm:inline">Tháng này ({formatYearMonthLabel(currentYm)})</span>
            </Button>
          </div>

          {summary.availableMonths.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">Có dữ liệu:</span>
              {summary.availableMonths.map((ym) => {
                const active = ym === summary.yearMonth;
                return (
                  <button
                    key={ym}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedMonth(ym)}
                    className={`px-2.5 py-1 rounded-md border text-xs font-medium font-tabular cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    T{formatYearMonthLabel(ym)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Số ngày trong tháng</div>
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100 font-tabular">
                {summary.daysInMonth} ngày
              </div>
            </div>
            <CalendarRange className="w-5 h-5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
          </div>
          <div className="rounded-lg border border-blue-200 dark:border-blue-800/80 bg-blue-50/50 dark:bg-blue-950/40 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-slate-600 dark:text-slate-300">Tổng ngày làm 3 ca</div>
              <div className="text-lg font-bold text-[#1D4ED8] dark:text-blue-400 font-tabular">
                {summary.totals.threeShiftDays} ngày
              </div>
            </div>
            <Layers className="w-5 h-5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-slate-600 dark:text-slate-300">Tổng ngày Ca1, Ca3</div>
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100 font-tabular">
                {summary.totals.ca1Ca3Days} ngày
              </div>
            </div>
            <Sun className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50/50 dark:bg-amber-950/40 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-amber-800 dark:text-amber-300">Tổng ngày nghỉ</div>
              <div className="text-lg font-bold text-amber-800 dark:text-amber-300 font-tabular">
                {summary.totals.offDaysFormatted} ngày
              </div>
            </div>
            <Moon className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          </div>
        </div>

        {summary.totals.membersWithMissingDays > 0 && (
          <Alert
            type="info"
            showIcon
            title={`Có ${summary.totals.membersWithMissingDays}/${members.length} thành viên chưa đủ lịch cả ${summary.daysInMonth} ngày trong tháng ${summary.monthLabel}`}
            description={
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  Các ngày chưa nhập lịch sẽ không bị tự tính vào ngày làm hay ngày nghỉ để tránh sai số.
                </span>
                {canEdit && onOpenImportModal && (
                  <Button size="small" type="primary" ghost onClick={onOpenImportModal}>
                    Nhập lịch tháng (Sheets / Excel)
                  </Button>
                )}
              </div>
            }
          />
        )}

        {showMobileSummaryCards && (
          <div className="flex flex-col gap-2.5 md:hidden" data-testid="summary-mobile-cards">
            {summary.memberSummaries.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Chưa có thành viên nào trong nhóm.
              </div>
            ) : (
              summary.memberSummaries.map((row, idx) => (
                <div
                  key={row.memberId}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 flex flex-col gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        <span className="font-tabular text-xs text-slate-400 dark:text-slate-500 mr-1.5">
                          {idx + 1}.
                        </span>
                        {row.memberName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {row.isLeader ? 'Nhóm trưởng' : row.isNew ? 'TV mới' : 'Thành viên'}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold font-tabular whitespace-nowrap shrink-0 ${
                        row.recordedDaysCount === 0
                          ? 'text-amber-700 dark:text-amber-400'
                          : row.missingDaysCount > 0
                          ? 'text-slate-600 dark:text-slate-300'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {row.recordedDaysCount}/{row.daysInMonth} ngày
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2">
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Làm 3 ca</div>
                      <div
                        className={`text-base font-bold font-tabular ${
                          row.threeShiftDays > 0
                            ? 'text-[#1D4ED8] dark:text-blue-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {row.threeShiftDays}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Ca1, Ca3</div>
                      <div
                        className={`text-base font-bold font-tabular ${
                          row.ca1Ca3Days > 0
                            ? 'text-slate-900 dark:text-slate-100'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {row.ca1Ca3Days}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Ngày nghỉ</div>
                      <div
                        className={`text-base font-bold font-tabular ${
                          row.offDays > 0
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {row.offDaysFormatted}
                      </div>
                    </div>
                  </div>

                  {row.recordedDaysCount > 0 &&
                    (row.threeShiftDates.length > 0 ||
                      row.ca1Ca3OnlyDates.length > 0 ||
                      row.offDayEntries.length > 0) && (
                      <div className="flex flex-col gap-1 text-[11px] font-tabular text-slate-600 dark:text-slate-300">
                        {row.threeShiftDates.length > 0 && (
                          <div className="leading-relaxed">
                            <span className="font-semibold text-[#1D4ED8] dark:text-blue-400">3 ca: </span>
                            {row.threeShiftDates.map((d) => formatShortDdMm(d)).join(', ')}
                          </div>
                        )}
                        {row.ca1Ca3OnlyDates.length > 0 && (
                          <div className="leading-relaxed">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">Ca1,3: </span>
                            {row.ca1Ca3OnlyDates.map((d) => formatShortDdMm(d)).join(', ')}
                          </div>
                        )}
                        {row.offDayEntries.length > 0 && (
                          <div className="leading-relaxed">
                            <span className="font-semibold text-amber-700 dark:text-amber-400">Nghỉ: </span>
                            {row.offDayEntries
                              .map((entry) => {
                                const ddmm = formatShortDdMm(entry.date);
                                if (entry.amount === 0.5) {
                                  const shiftLbl = SHIFT_SHORT_MAP[entry.shifts?.[0]] || entry.shifts?.[0];
                                  return `${ddmm} (0,5·${shiftLbl})`;
                                }
                                return ddmm;
                              })
                              .join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                </div>
              ))
            )}
          </div>
        )}

        {showFullSummaryTable && (
          <div className={mobileSummaryLayout === 'cards' ? 'hidden md:block' : 'block'}>
            <Table
              dataSource={summary.memberSummaries}
              columns={columns}
              rowKey="memberId"
              tableLayout="fixed"
              pagination={false}
              size="middle"
              bordered
              scroll={{ x: 980 }}
              locale={{ emptyText: 'Chưa có thành viên nào trong nhóm.' }}
            />
          </div>
        )}
      </section>
    </div>
  );
}

export default memo(MonthlyShiftSummaryPanel);
