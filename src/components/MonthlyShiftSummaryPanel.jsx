import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Input, Table } from 'antd';
import { CalendarRange, Copy, FileSpreadsheet, Layers, Moon, Sun } from 'lucide-react';
import {
  formatMonthlyShiftSummaryText,
  formatYearMonthLabel,
  getDefaultSummaryMonth,
  shiftYearMonth,
  summarizeGroupMonth,
} from '../utils/monthlyShiftSummary.js';
import { exportMonthlyShiftSummaryToExcel } from '../utils/excelService.js';
import { getTodayDateString } from '../utils/storage.js';

async function copyTextSafe(text) {
  if (!text) return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function MonthlyShiftSummaryPanel({
  activeGroup,
  members = [],
  onOpenImportModal,
  canEdit,
  onNotify,
}) {
  const todayStr = getTodayDateString();
  const currentYm = todayStr.slice(0, 7);
  const prevYm = shiftYearMonth(currentYm, -1);

  const [selectedMonth, setSelectedMonth] = useState(() =>
    getDefaultSummaryMonth(todayStr, members)
  );

  useEffect(() => {
    setSelectedMonth(getDefaultSummaryMonth(todayStr, members));
  }, [activeGroup?.id]);

  const summary = useMemo(
    () => summarizeGroupMonth(members, selectedMonth, todayStr),
    [members, selectedMonth, todayStr]
  );

  const handleCopyAll = async () => {
    const text = formatMonthlyShiftSummaryText(summary, activeGroup?.name || 'Nhóm');
    const ok = await copyTextSafe(text);
    onNotify?.(
      ok ? 'success' : 'error',
      ok
        ? `Đã sao chép tổng kết tháng ${summary.monthLabel}.`
        : 'Trình duyệt chặn tự động sao chép. Vui lòng thử lại.'
    );
  };

  const handleCopyMember = async (row) => {
    const lines = [
      `${row.memberName} – Tháng ${summary.monthLabel} (${row.recordedDaysCount}/${row.daysInMonth} ngày có lịch):`,
      `- Làm 3 ca: ${row.threeShiftDays} ngày${row.threeShiftNote ? ` (${row.threeShiftNote})` : ''}`,
      `- Làm Ca1, Ca3: ${row.ca1Ca3Days} ngày${row.ca1Ca3Note ? ` (${row.ca1Ca3Note})` : ''}`,
      `- Ngày nghỉ: ${row.offDaysFormatted} ngày${row.offNote ? ` (${row.offNote})` : ''}`,
    ];
    const ok = await copyTextSafe(lines.join('\n'));
    onNotify?.(
      ok ? 'success' : 'error',
      ok ? `Đã sao chép tổng kết của ${row.memberName}.` : 'Không thể sao chép.'
    );
  };

  const handleExportExcel = () => {
    const res = exportMonthlyShiftSummaryToExcel({
      summary,
      groupName: activeGroup?.name || 'Nhóm',
    });
    if (!res.ok) {
      onNotify?.('error', res.error || 'Không thể xuất file Excel.');
    } else {
      onNotify?.('success', `Đã xuất file Excel tổng kết tháng ${summary.monthLabel}.`);
    }
  };

  const formatShortDdMm = (isoDate) => {
    const parts = String(isoDate || '').split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(isoDate || '');
  };

  const SHIFT_SHORT_MAP = { ca1: 'Ca1', ca2: 'Ca2', ca3: 'Ca3' };

  const columns = [
    {
      title: 'STT',
      key: 'stt',
      width: 52,
      align: 'center',
      render: (_, __, idx) => (
        <span className="font-tabular text-xs font-semibold text-slate-500">{idx + 1}</span>
      ),
    },
    {
      title: 'Họ và Tên',
      dataIndex: 'memberName',
      key: 'memberName',
      width: 175,
      render: (name, row) => (
        <div className="leading-snug py-0.5">
          <div className="text-sm font-semibold text-slate-900">{name}</div>
          <div className="text-xs text-slate-500 font-tabular mt-0.5">
            {row.isLeader ? 'Nhóm trưởng' : row.isNew ? 'TV mới' : 'Thành viên'}
            {' · '}
            <span
              className={
                row.recordedDaysCount === 0
                  ? 'text-amber-700 font-medium'
                  : row.missingDaysCount > 0
                  ? 'text-slate-600'
                  : 'text-emerald-700'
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
            <span className={`text-base font-bold ${val > 0 ? 'text-[#1D4ED8]' : 'text-slate-400'}`}>
              {val}
            </span>
            <span className="text-xs text-slate-500">ngày</span>
          </div>
          {row.recordedDaysCount === 0 ? (
            <span className="text-xs text-slate-400">Chưa có lịch</span>
          ) : row.threeShiftDates.length === 0 ? (
            <span className="text-xs text-slate-400">Không có</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.threeShiftDates.map((d) => (
                <span
                  key={d}
                  className="px-1.5 py-0.5 rounded bg-blue-50/80 border border-blue-200/80 text-[#1D4ED8] text-[11px] font-medium font-tabular"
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
              <span className={`text-base font-bold ${val > 0 ? 'text-slate-900' : 'text-slate-400'}`}>
                {val}
              </span>
              <span className="text-xs text-slate-500 ml-1">ngày</span>
            </span>
            {row.threeShiftDays > 0 && val > 0 && row.ca1Ca3OnlyDays > 0 && (
              <span className="text-[11px] text-slate-500">
                ({row.ca1Ca3OnlyDays} chỉ 1,3 + {row.threeShiftDays} 3 ca)
              </span>
            )}
          </div>
          {row.recordedDaysCount === 0 ? (
            <span className="text-xs text-slate-400">Chưa có lịch</span>
          ) : val === 0 ? (
            <span className="text-xs text-slate-400">Không có</span>
          ) : row.ca1Ca3OnlyDays === 0 ? (
            <span className="text-xs text-slate-500">
              Trùng {row.threeShiftDays} ngày làm 3 ca
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1">
              {row.ca1Ca3OnlyDates.map((d) => (
                <span
                  key={d}
                  className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-800 text-[11px] font-medium font-tabular"
                >
                  {formatShortDdMm(d)}
                </span>
              ))}
              {row.threeShiftDays > 0 && (
                <span className="text-[11px] text-slate-500 ml-0.5">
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
                row.offDays > 0 ? 'text-amber-700' : 'text-slate-400'
              }`}
            >
              {formatted}
            </span>
            <span className="text-xs text-slate-500">ngày</span>
          </div>
          {row.recordedDaysCount === 0 ? (
            <span className="text-xs text-slate-400">Chưa có lịch</span>
          ) : row.offDayEntries.length === 0 ? (
            <span className="text-xs text-slate-400">Không nghỉ ngày nào</span>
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
                        ? 'bg-amber-50 border-amber-300 text-amber-800'
                        : 'bg-slate-100 border-slate-200 text-slate-700'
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
    {
      title: 'Copy',
      key: 'copy',
      width: 58,
      align: 'center',
      render: (_, row) => (
        <Button
          type="text"
          size="small"
          aria-label={`Sao chép tổng kết tháng của ${row.memberName}`}
          icon={<Copy className="w-4 h-4 text-slate-600" />}
          onClick={() => handleCopyMember(row)}
        />
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <section className="cap-card p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900 m-0">
              Tổng kết ca làm tháng {summary.monthLabel} – {activeGroup?.name}
            </h3>
            <p className="text-xs text-slate-500 mt-1 mb-0">
              Làm 3 ca: đủ Ca1 + Ca2 + Ca3 · Làm Ca1, Ca3: gồm ngày làm Ca1 + Ca3 và ngày 3 ca · Nghỉ: nghỉ cả ngày = 1, chỉ làm 1 ca = 0,5.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              size="middle"
              icon={<Copy className="w-4 h-4" />}
              onClick={handleCopyAll}
              disabled={members.length === 0}
              className="whitespace-nowrap shrink-0"
            >
              Copy tổng kết
            </Button>
            <Button
              size="middle"
              icon={<FileSpreadsheet className="w-4 h-4 text-[#2563EB]" />}
              onClick={handleExportExcel}
              disabled={members.length === 0}
              className="whitespace-nowrap shrink-0"
            >
              Xuất Excel
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-40 shrink-0">
              <Input
                type="month"
                size="middle"
                aria-label="Chọn tháng tổng kết"
                value={summary.yearMonth}
                onChange={(e) => {
                  if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                    setSelectedMonth(e.target.value);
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
                className="font-tabular whitespace-nowrap shrink-0"
              >
                Tháng trước ({formatYearMonthLabel(prevYm)})
              </Button>
            )}
            <Button
              size="middle"
              type={summary.yearMonth === currentYm ? 'primary' : 'default'}
              ghost={summary.yearMonth === currentYm}
              onClick={() => setSelectedMonth(currentYm)}
              className="font-tabular whitespace-nowrap shrink-0"
            >
              Tháng này ({formatYearMonthLabel(currentYm)})
            </Button>
          </div>

          {summary.availableMonths.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-slate-500 mr-1">Tháng có dữ liệu:</span>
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
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Tháng {formatYearMonthLabel(ym)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-slate-500">Số ngày trong tháng</div>
              <div className="text-lg font-bold text-slate-900 font-tabular">
                {summary.daysInMonth} ngày
              </div>
            </div>
            <CalendarRange className="w-5 h-5 text-slate-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-slate-600">Tổng ngày làm 3 ca</div>
              <div className="text-lg font-bold text-[#1D4ED8] font-tabular">
                {summary.totals.threeShiftDays} ngày
              </div>
            </div>
            <Layers className="w-5 h-5 text-[#2563EB] shrink-0" aria-hidden="true" />
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-slate-600">Tổng ngày Ca1, Ca3</div>
              <div className="text-lg font-bold text-slate-900 font-tabular">
                {summary.totals.ca1Ca3Days} ngày
              </div>
            </div>
            <Sun className="w-5 h-5 text-slate-500 shrink-0" aria-hidden="true" />
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs text-amber-800">Tổng ngày nghỉ</div>
              <div className="text-lg font-bold text-amber-800 font-tabular">
                {summary.totals.offDaysFormatted} ngày
              </div>
            </div>
            <Moon className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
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

        <Table
          dataSource={summary.memberSummaries}
          columns={columns}
          rowKey="memberId"
          pagination={false}
          size="middle"
          bordered
          scroll={{ x: 980 }}
          locale={{ emptyText: 'Chưa có thành viên nào trong nhóm.' }}
        />
      </section>
    </div>
  );
}
