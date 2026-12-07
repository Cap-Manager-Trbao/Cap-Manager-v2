import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, Modal, Pagination, Popconfirm, Table } from 'antd';
import {
  Eye,
  Copy,
  FileSpreadsheet,
  Trash2,
  Smartphone,
  Table2,
  Briefcase,
  Users,
  Search,
  History as HistoryIcon,
  ClipboardList,
  RefreshCw,
} from 'lucide-react';
import SafeSelect from './SafeSelect.jsx';
import { computeDistributionStats, sortOffersByPointsDesc } from '../utils/capAlgorithm.js';
import { formatGroupDistributionSummaryText } from '../utils/shareText.js';
import { formatIsoToDdMmYyyy, formatVietnamTimeHHMM } from '../utils/storage.js';

const PAGE_SIZE_OPTIONS = [
  { value: 10, label: '10 / trang' },
  { value: 20, label: '20 / trang' },
  { value: 50, label: '50 / trang' },
];

const AUDIT_ACTION_TEXT = {
  auto_distribute: 'Chia CAP tự động',
  manual_matrix_edit: 'Sửa CAP thủ công',
  daily_offers_update: 'Cập nhật offer ngày',
  undo_restore: 'Hoàn tác thao tác',
  save_history: 'Lưu lịch sử CAP',
  delete_history: 'Xóa bản lịch sử',
  member_update: 'Cập nhật thành viên / ca',
  member_delete: 'Xóa thành viên',
  shifts_batch: 'Nhập lịch ca hàng loạt',
  campaign_update: 'Cập nhật Kho offer',
  settings_update: 'Cập nhật cài đặt',
  public_url_sync: 'Đồng bộ link công khai',
  change_password: 'Đổi mật khẩu Leader',
  reset_password: 'Đặt lại mật khẩu nhóm',
  telegram_send: 'Gửi Telegram',
  bot_token_update: 'Cấu hình Bot Token',
  group_update: 'Cập nhật thông tin nhóm',
};

const AUDIT_FILTER_OPTIONS = [
  { value: 'all', label: 'Tất cả thao tác' },
  { value: 'cap', label: 'Chia CAP & Offer ngày' },
  { value: 'history', label: 'Lưu / Xóa lịch sử' },
  { value: 'members', label: 'Thành viên & Ca làm' },
  { value: 'telegram', label: 'Telegram & Cài đặt' },
  { value: 'security', label: 'Tài khoản & Mật khẩu' },
];

function getAuditCategory(action) {
  if (['auto_distribute', 'manual_matrix_edit', 'daily_offers_update', 'undo_restore'].includes(action)) {
    return 'cap';
  }
  if (['save_history', 'delete_history'].includes(action)) {
    return 'history';
  }
  if (['member_update', 'member_delete', 'shifts_batch'].includes(action)) {
    return 'members';
  }
  if (['telegram_send', 'bot_token_update', 'settings_update', 'public_url_sync'].includes(action)) {
    return 'telegram';
  }
  if (['change_password', 'reset_password', 'group_update'].includes(action)) {
    return 'security';
  }
  return 'cap';
}

function formatAuditDateTime(timestampMs) {
  if (!timestampMs) return '—';
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return `${get('day')}/${get('month')}/${get('year')} · ${get('hour')}:${get('minute')}`;
}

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

export default function HistoryView({
  groupName = 'Nhóm',
  activeGroupId = '',
  history,
  canViewAuditLogs = false,
  auditLogs = [],
  auditLoading = false,
  auditError = '',
  onFetchAuditLogs,
  onDeleteHistory,
  onNotify,
}) {
  const [subTab, setSubTab] = useState('history'); // 'history' | 'audit'
  const [inspectRecord, setInspectRecord] = useState(null);
  const [mobileHistoryLayout, setMobileHistoryLayout] = useState('cards');
  const [historySearch, setHistorySearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [auditFilter, setAuditFilter] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(10);

  const [mobileInspectLayout, setMobileInspectLayout] = useState('compact');
  const [mobileInspectGroupBy, setMobileInspectGroupBy] = useState('offer');

  useEffect(() => {
    setCurrentPage(1);
    setAuditPage(1);
    if (!canViewAuditLogs) {
      setSubTab('history');
    }
  }, [activeGroupId, canViewAuditLogs]);

  useEffect(() => {
    if (subTab === 'audit' && canViewAuditLogs && onFetchAuditLogs) {
      onFetchAuditLogs(activeGroupId);
    }
  }, [subTab, activeGroupId, canViewAuditLogs]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter((rec) => {
      const iso = String(rec.date || '').toLowerCase();
      const ddmmyyyy = formatIsoToDdMmYyyy(rec.date || '').toLowerCase();
      const note = String(rec.note || '').toLowerCase();
      return iso.includes(q) || ddmmyyyy.includes(q) || note.includes(q);
    });
  }, [history, historySearch]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(filteredHistory.length / pageSize));
    if (currentPage > maxPage) {
      setCurrentPage(maxPage);
    }
  }, [filteredHistory.length, pageSize, currentPage]);

  const pagedMobileHistory = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredHistory.slice(start, start + pageSize);
  }, [filteredHistory, currentPage, pageSize]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditFilter !== 'all' && getAuditCategory(log.action) !== auditFilter) {
        return false;
      }
      if (!q) return true;
      const label = (AUDIT_ACTION_TEXT[log.action] || log.action || '').toLowerCase();
      const summary = String(log.summary || '').toLowerCase();
      const actor = `${log.actorDisplayName || ''} ${log.actorUsername || ''}`.toLowerCase();
      const targetDate = formatIsoToDdMmYyyy(log.targetDate || '').toLowerCase();
      return (
        label.includes(q) ||
        summary.includes(q) ||
        actor.includes(q) ||
        targetDate.includes(q)
      );
    });
  }, [auditLogs, auditFilter, auditSearch]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(filteredAuditLogs.length / auditPageSize));
    if (auditPage > maxPage) {
      setAuditPage(maxPage);
    }
  }, [filteredAuditLogs.length, auditPageSize, auditPage]);

  const pagedMobileAuditLogs = useMemo(() => {
    const start = (auditPage - 1) * auditPageSize;
    return filteredAuditLogs.slice(start, start + auditPageSize);
  }, [filteredAuditLogs, auditPage, auditPageSize]);

  const inspectStats = useMemo(() => {
    if (!inspectRecord) return null;
    return computeDistributionStats(
      inspectRecord.matrix || {},
      inspectRecord.campaigns || [],
      inspectRecord.members || [],
      inspectRecord.date
    );
  }, [inspectRecord]);

  const sortedInspectCampaigns = useMemo(
    () => (inspectRecord ? sortOffersByPointsDesc(inspectRecord.campaigns || []) : []),
    [inspectRecord]
  );

  const handleCopyInspectSummary = async () => {
    if (!inspectRecord || !inspectStats) return;
    const text = formatGroupDistributionSummaryText({
      groupName,
      distributionDate: inspectRecord.date,
      members: inspectRecord.members || [],
      campaigns: sortOffersByPointsDesc(inspectRecord.campaigns || []),
      matrix: inspectRecord.matrix || {},
      stats: inspectStats,
    });
    const formattedDate = formatIsoToDdMmYyyy(inspectRecord.date);
    const ok = await copyTextSafe(text);
    onNotify(
      ok ? 'success' : 'error',
      ok
        ? `Đã sao chép tóm tắt lịch sử ngày ${formattedDate}.`
        : 'Trình duyệt chặn tự động sao chép. Vui lòng thử lại.'
    );
  };

  const handleExportRecord = async (record) => {
    try {
      const formattedDate = formatIsoToDdMmYyyy(record.date);
      const { exportDistributionToExcel } = await import('../utils/excelService.js');
      const res = exportDistributionToExcel({
        matrix: record.matrix,
        campaigns: record.campaigns,
        members: record.members,
        dateLabel: formattedDate,
        fileName: `CAP_Manager_${formattedDate.replace(/\//g, '-')}.xlsx`,
      });
      if (!res.ok) {
        onNotify('error', res.error);
      } else {
        onNotify('success', `Đã xuất file Excel lịch sử ngày ${formattedDate}`);
      }
    } catch {
      onNotify('error', 'Không thể tải module xuất Excel. Vui lòng thử lại.');
    }
  };

  const columns = useMemo(
    () => [
    {
      title: 'Ngày lưu',
      dataIndex: 'date',
      key: 'date',
      width: 130,
      render: (date, rec) => (
        <div>
          <div className="font-tabular font-semibold text-slate-900 dark:text-slate-100">
            {formatIsoToDdMmYyyy(date)}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 font-tabular">
            {formatVietnamTimeHHMM(rec.savedAt)}
          </div>
        </div>
      ),
    },
    {
      title: 'Ghi chú',
      dataIndex: 'note',
      key: 'note',
      minWidth: 180,
      render: (note) => <span className="text-slate-700 dark:text-slate-300 text-sm">{note || '—'}</span>,
    },
    {
      title: 'Offer',
      key: 'campaignCount',
      align: 'right',
      width: 90,
      render: (_, rec) => (
        <span className="font-tabular text-slate-700 dark:text-slate-300">{rec.campaigns?.length || 0}</span>
      ),
    },
    {
      title: 'Tổng CAP',
      key: 'totalCap',
      align: 'right',
      width: 100,
      render: (_, rec) => (
        <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">
          {rec.stats?.assignedTotalCap || 0}
        </span>
      ),
    },
    {
      title: 'Tổng điểm',
      key: 'totalPoints',
      align: 'right',
      width: 135,
      render: (_, rec) => (
        <span className="font-tabular font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
          {(rec.stats?.assignedTotalPoints || 0).toLocaleString('vi-VN')} point
        </span>
      ),
    },
    {
      title: 'Chênh lệch',
      key: 'spread',
      align: 'right',
      width: 175,
      render: (_, rec) => (
        <span className="font-tabular text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
          CAP: {rec.stats?.capSpread ?? 0} · {rec.stats?.pointSpread ?? 0} point
        </span>
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'right',
      width: 220,
      render: (_, rec) => (
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Button
            size="small"
            icon={<Eye className="w-3.5 h-3.5" />}
            onClick={() => setInspectRecord(rec)}
          >
            Xem
          </Button>
          <Button
            size="small"
            icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
            onClick={() => handleExportRecord(rec)}
          >
            Excel
          </Button>
          <Popconfirm
            title="Xóa bản lưu này?"
            okText="Xóa"
            cancelText="Hủy"
            okButtonProps={{ danger: true }}
            onConfirm={() => onDeleteHistory(rec.id)}
          >
            <Button
              size="small"
              danger
              aria-label={`Xóa lịch sử ngày ${formatIsoToDdMmYyyy(rec.date)}`}
              icon={<Trash2 className="w-3.5 h-3.5" />}
            />
          </Popconfirm>
        </div>
      ),
    },
  ],
  [onDeleteHistory]
  );

  const auditColumns = useMemo(
    () => [
      {
        title: 'Thời gian',
        dataIndex: 'timestampMs',
        key: 'timestampMs',
        width: 155,
        render: (ts) => (
          <span className="font-tabular text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
            {formatAuditDateTime(ts)}
          </span>
        ),
      },
      {
        title: 'Người thực hiện',
        key: 'actor',
        width: 175,
        render: (_, log) => (
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {log.actorDisplayName || log.actorUsername || 'Leader'}
            </div>
            <div className="text-[11px] font-tabular text-slate-400 dark:text-slate-500">
              @{log.actorUsername || 'leader'}
            </div>
          </div>
        ),
      },
      {
        title: 'Loại thao tác',
        dataIndex: 'action',
        key: 'action',
        width: 170,
        render: (action) => (
          <span className="inline-block text-xs font-semibold text-[#2563EB] dark:text-blue-400">
            {AUDIT_ACTION_TEXT[action] || action}
          </span>
        ),
      },
      {
        title: 'Chi tiết thay đổi',
        dataIndex: 'summary',
        key: 'summary',
        minWidth: 260,
        render: (summary, log) => (
          <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 break-words">
            {summary || '—'}
            {log.targetDate && (
              <span className="ml-1.5 text-[11px] font-tabular text-slate-400 dark:text-slate-500">
                (Ngày {formatIsoToDdMmYyyy(log.targetDate)})
              </span>
            )}
          </div>
        ),
      },
    ],
    []
  );

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <section className="cap-card p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              {subTab === 'audit' ? 'Nhật ký thao tác Leader' : 'Lịch sử phân chia CAP theo ngày'}
            </h2>

            {canViewAuditLogs && (
              <div
                role="tablist"
                aria-label="Chế độ xem lịch sử"
                className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={subTab === 'history'}
                  onClick={() => setSubTab('history')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    subTab === 'history'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <HistoryIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  Bảng chia CAP ({history.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={subTab === 'audit'}
                  onClick={() => setSubTab('audit')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    subTab === 'audit'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
                  Nhật ký thao tác
                </button>
              </div>
            )}
          </div>

          {subTab === 'history' ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={historySearch}
                onChange={(e) => {
                  setHistorySearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Tìm theo ngày (vd: 07/12) hoặc ghi chú..."
                prefix={<Search className="w-3.5 h-3.5 text-slate-400" />}
                allowClear
                className="w-full sm:w-64"
              />

              {history.length > 0 && (
                <div className="inline-flex md:hidden items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setMobileHistoryLayout('cards')}
                    aria-pressed={mobileHistoryLayout === 'cards'}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                      mobileHistoryLayout === 'cards'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                    Thu gọn
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileHistoryLayout('table')}
                    aria-pressed={mobileHistoryLayout === 'table'}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                      mobileHistoryLayout === 'table'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Bảng đầy đủ
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={auditSearch}
                onChange={(e) => {
                  setAuditSearch(e.target.value);
                  setAuditPage(1);
                }}
                placeholder="Tìm trong nhật ký..."
                prefix={<Search className="w-3.5 h-3.5 text-slate-400" />}
                allowClear
                className="w-full sm:w-52"
              />
              <SafeSelect
                aria-label="Lọc theo loại thao tác"
                value={auditFilter}
                onChange={(val) => {
                  setAuditFilter(val);
                  setAuditPage(1);
                }}
                options={AUDIT_FILTER_OPTIONS}
                className="w-44"
              />
              {onFetchAuditLogs && (
                <Button
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  loading={auditLoading}
                  onClick={() => onFetchAuditLogs(activeGroupId)}
                >
                  Làm mới
                </Button>
              )}
            </div>
          )}
        </div>

        {subTab === 'history' ? (
          filteredHistory.length > 0 ? (
            <>
              {mobileHistoryLayout === 'cards' && (
                <div
                  className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800 md:hidden"
                  data-testid="history-mobile-cards"
                >
                  {pagedMobileHistory.map((rec) => {
                    const formattedDate = formatIsoToDdMmYyyy(rec.date);
                    const savedTime = formatVietnamTimeHHMM(rec.savedAt);
                    const totalPts = (rec.stats?.assignedTotalPoints || 0).toLocaleString('vi-VN');
                    return (
                      <div key={rec.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col gap-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-baseline gap-1.5 font-tabular">
                              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                {formattedDate}
                              </span>
                              <span className="text-xs text-slate-400 dark:text-slate-500">
                                · {savedTime}
                              </span>
                            </div>
                            {rec.note && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 mb-0 break-words">
                                {rec.note}
                              </p>
                            )}
                          </div>

                          <div className="text-right font-tabular whitespace-nowrap shrink-0">
                            <div className="text-sm font-bold text-[#2563EB] dark:text-blue-400">
                              {totalPts} pt
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 px-2.5 py-2 text-xs font-tabular">
                          <div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">Offer</div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {rec.campaigns?.length || 0}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">Tổng CAP</div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {rec.stats?.assignedTotalCap || 0}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">Lệch CAP/Điểm</div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {rec.stats?.capSpread ?? 0} / {rec.stats?.pointSpread ?? 0}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            size="middle"
                            type="primary"
                            ghost
                            icon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => setInspectRecord(rec)}
                            className="flex-1"
                          >
                            Xem chi tiết
                          </Button>
                          <Button
                            size="middle"
                            icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
                            onClick={() => handleExportRecord(rec)}
                          >
                            Excel
                          </Button>
                          <Popconfirm
                            title="Xóa bản lưu này?"
                            okText="Xóa"
                            cancelText="Hủy"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => onDeleteHistory(rec.id)}
                          >
                            <Button
                              size="middle"
                              danger
                              aria-label={`Xóa lịch sử ngày ${formattedDate}`}
                              icon={<Trash2 className="w-3.5 h-3.5" />}
                            />
                          </Popconfirm>
                        </div>
                      </div>
                    );
                  })}

                  <div className="pt-3 flex flex-col items-center gap-2.5">
                    <div className="w-full flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-tabular">
                      <span>Tổng: {filteredHistory.length} bản</span>
                      <SafeSelect
                        aria-label="Số bản mỗi trang"
                        size="small"
                        value={pageSize}
                        options={PAGE_SIZE_OPTIONS}
                        onChange={(nextSize) => {
                          setPageSize(Number(nextSize) || 10);
                          setCurrentPage(1);
                        }}
                        className="w-28"
                      />
                    </div>
                    <Pagination
                      size="small"
                      current={currentPage}
                      pageSize={pageSize}
                      total={filteredHistory.length}
                      showSizeChanger={false}
                      onChange={(page) => setCurrentPage(page)}
                    />
                  </div>
                </div>
              )}

              <div className={mobileHistoryLayout === 'table' ? 'block' : 'hidden md:block'}>
                <Table
                  dataSource={filteredHistory}
                  columns={columns}
                  rowKey="id"
                  pagination={{
                    current: currentPage,
                    pageSize,
                    showSizeChanger: true,
                    pageSizeOptions: ['10', '20', '50'],
                    showTotal: (total, range) => `${range[0]}–${range[1]} / ${total} bản lưu`,
                    onChange: (page, nextSize) => {
                      setCurrentPage(page);
                      if (nextSize && nextSize !== pageSize) {
                        setPageSize(nextSize);
                      }
                    },
                  }}
                  size="middle"
                  scroll={{ x: 1040 }}
                />
              </div>
            </>
          ) : (
            <Empty
              description={
                history.length > 0
                  ? 'Không tìm thấy bản lưu lịch sử khớp với từ khóa tìm kiếm.'
                  : 'Chưa có lịch sử nào được lưu. Vào mục "Chia CAP" và nhấn "Lưu bảng chia CAP" sau khi phân chia.'
              }
              className="py-12"
            />
          )
        ) : (
          <div className="flex flex-col gap-3">
            {auditError && <Alert type="warning" showIcon title={auditError} />}

            {filteredAuditLogs.length > 0 ? (
              <>
                <div className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800 md:hidden" data-testid="audit-mobile-cards">
                  {pagedMobileAuditLogs.map((log) => (
                    <div key={log.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#2563EB] dark:text-blue-400">
                          {AUDIT_ACTION_TEXT[log.action] || log.action}
                        </span>
                        <span className="font-tabular text-slate-400 dark:text-slate-500">
                          {formatAuditDateTime(log.timestampMs)}
                        </span>
                      </div>
                      <div className="text-xs text-slate-800 dark:text-slate-200 break-words">
                        {log.summary}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-tabular">
                        Bởi {log.actorDisplayName || log.actorUsername} (@{log.actorUsername})
                      </div>
                    </div>
                  ))}
                  <div className="pt-3 flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-tabular">
                      Tổng: {filteredAuditLogs.length} mục
                    </span>
                    <Pagination
                      size="small"
                      current={auditPage}
                      pageSize={auditPageSize}
                      total={filteredAuditLogs.length}
                      showSizeChanger={false}
                      onChange={(p) => setAuditPage(p)}
                    />
                  </div>
                </div>

                <div className="hidden md:block">
                  <Table
                    dataSource={filteredAuditLogs}
                    columns={auditColumns}
                    rowKey="id"
                    loading={auditLoading}
                    size="small"
                    pagination={{
                      current: auditPage,
                      pageSize: auditPageSize,
                      showSizeChanger: true,
                      pageSizeOptions: ['10', '20', '50'],
                      showTotal: (total, range) => `${range[0]}–${range[1]} / ${total} thao tác`,
                      onChange: (page, nextSize) => {
                        setAuditPage(page);
                        if (nextSize && nextSize !== auditPageSize) {
                          setAuditPageSize(nextSize);
                        }
                      },
                    }}
                    scroll={{ x: 780 }}
                  />
                </div>
              </>
            ) : (
              <Empty
                description={
                  auditLoading
                    ? 'Đang tải nhật ký thao tác...'
                    : 'Chưa có nhật ký thao tác nào được ghi nhận cho nhóm này.'
                }
                className="py-12"
              />
            )}
          </div>
        )}
      </section>

      {/* Inspect History Detail Modal */}
      <Modal
        title={inspectRecord ? `Chi tiết phân chia ngày ${formatIsoToDdMmYyyy(inspectRecord.date)}` : ''}
        open={Boolean(inspectRecord)}
        onCancel={() => setInspectRecord(null)}
        width={980}
        centered
        styles={{ body: { maxHeight: '78vh', overflowY: 'auto', paddingRight: 4 } }}
        footer={
          inspectRecord ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button onClick={() => setInspectRecord(null)}>
                Đóng
              </Button>
              <Button
                icon={<Copy className="w-4 h-4" />}
                onClick={handleCopyInspectSummary}
              >
                Copy tóm tắt
              </Button>
              <Button
                type="primary"
                icon={<FileSpreadsheet className="w-4 h-4" />}
                onClick={() => handleExportRecord(inspectRecord)}
              >
                Xuất Excel
              </Button>
            </div>
          ) : null
        }
      >
        {inspectRecord && (
          <div className="flex flex-col gap-4 pt-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Tổng offer</div>
                <div className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                  {inspectRecord.campaigns?.length || 0}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Tổng CAP</div>
                <div className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                  {inspectRecord.stats?.assignedTotalCap || 0}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Tổng điểm</div>
                <div className="font-tabular font-bold text-sm text-[#2563EB] dark:text-blue-400 mt-0.5">
                  {(inspectRecord.stats?.assignedTotalPoints || 0).toLocaleString('vi-VN')} point
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Chênh lệch CAP / Điểm</div>
                <div className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                  {inspectRecord.stats?.capSpread ?? 0} / {inspectRecord.stats?.pointSpread ?? 0} point
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 md:hidden">
              <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setMobileInspectLayout('compact')}
                  aria-pressed={mobileInspectLayout === 'compact'}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                    mobileInspectLayout === 'compact'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                  Thu gọn
                </button>
                <button
                  type="button"
                  onClick={() => setMobileInspectLayout('table')}
                  aria-pressed={mobileInspectLayout === 'table'}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                    mobileInspectLayout === 'table'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Bảng đầy đủ
                </button>
              </div>

              {mobileInspectLayout === 'compact' && (
                <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setMobileInspectGroupBy('offer')}
                    aria-pressed={mobileInspectGroupBy === 'offer'}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                      mobileInspectGroupBy === 'offer'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />
                    Theo Offer
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileInspectGroupBy('member')}
                    aria-pressed={mobileInspectGroupBy === 'member'}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                      mobileInspectGroupBy === 'member'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    Theo TV
                  </button>
                </div>
              )}
            </div>

            {mobileInspectLayout === 'compact' && (
              <div
                className="flex flex-col divide-y divide-slate-200 dark:divide-slate-700/80 md:hidden"
                data-testid="history-inspect-mobile-compact"
              >
                {mobileInspectGroupBy === 'offer' ? (
                  sortedInspectCampaigns.map((camp) => {
                    const assignedMembers = (inspectRecord.members || [])
                      .map((m) => ({
                        member: m,
                        count: inspectRecord.matrix?.[camp.id]?.[m.id] ?? 0,
                      }))
                      .filter((item) => item.count > 0);
                    return (
                      <div key={camp.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-tabular">
                              <span className="font-semibold text-[#2563EB] dark:text-blue-400">
                                {camp.code}
                              </span>
                              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                              <span className="text-slate-500 dark:text-slate-400">
                                {camp.pointsPerCap} point/CAP
                              </span>
                            </div>
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-words">
                              {camp.name}
                            </div>
                          </div>
                          <div className="text-right font-tabular shrink-0">
                            <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {camp.totalCap} CAP
                            </div>
                          </div>
                        </div>

                        {assignedMembers.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {assignedMembers.map(({ member, count }) => (
                              <span
                                key={member.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-tabular text-slate-800 dark:text-slate-200"
                              >
                                <span className="font-medium">{member.name}:</span>
                                <strong className="text-[#1D4ED8] dark:text-blue-400">{count}</strong>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400 dark:text-slate-500">
                            Chưa chia cho thành viên nào
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  (inspectRecord.members || []).map((m) => {
                    const mStat = inspectStats?.memberTotalsMap?.[m.id];
                    const memberOffers = sortedInspectCampaigns
                      .map((camp) => ({
                        camp,
                        count: inspectRecord.matrix?.[camp.id]?.[m.id] ?? 0,
                      }))
                      .filter((item) => item.count > 0);
                    return (
                      <div key={m.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {m.name}
                          </span>
                          <span className="text-xs font-tabular font-semibold text-[#2563EB] dark:text-blue-400">
                            {mStat ? mStat.totalCap : 0} CAP ·{' '}
                            {(mStat ? mStat.totalPoints : 0).toLocaleString('vi-VN')} pt
                          </span>
                        </div>
                        {memberOffers.length > 0 ? (
                          <div className="flex flex-col gap-1">
                            {memberOffers.map(({ camp, count }) => (
                              <div
                                key={camp.id}
                                className="flex items-center justify-between gap-2 text-xs rounded-md bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5"
                              >
                                <span className="text-slate-700 dark:text-slate-200 truncate">
                                  <strong className="font-tabular text-[#2563EB] dark:text-blue-400">
                                    {camp.code}
                                  </strong>{' '}
                                  {camp.name}
                                </span>
                                <span className="font-tabular font-bold text-slate-900 dark:text-slate-100 shrink-0">
                                  {count} CAP
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400 dark:text-slate-500">
                            Không có CAP trong ngày này
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            <div className={mobileInspectLayout === 'table' ? 'block' : 'hidden md:block'}>
              <Table
                dataSource={sortedInspectCampaigns}
                rowKey="id"
                pagination={false}
                size="small"
                bordered
                scroll={{ x: 820 }}
                columns={[
                  {
                    title: 'ID',
                    dataIndex: 'code',
                    key: 'code',
                    width: 85,
                    render: (code) => <span className="font-tabular font-semibold">{code}</span>,
                  },
                  {
                    title: 'Name',
                    dataIndex: 'name',
                    key: 'name',
                    width: 210,
                    render: (name) => <span className="text-xs">{name}</span>,
                  },
                  {
                    title: 'CAP',
                    dataIndex: 'totalCap',
                    key: 'totalCap',
                    align: 'right',
                    width: 65,
                    render: (v) => <span className="font-tabular">{v}</span>,
                  },
                  {
                    title: 'Điểm/CAP',
                    dataIndex: 'pointsPerCap',
                    key: 'pointsPerCap',
                    align: 'right',
                    width: 92,
                    render: (v) => <span className="font-tabular whitespace-nowrap">{v} point</span>,
                  },
                  ...(inspectRecord.members || []).map((m) => ({
                    title: m.name,
                    key: m.id,
                    align: 'center',
                    width: 95,
                    render: (_, camp) => {
                      const val = inspectRecord.matrix?.[camp.id]?.[m.id] ?? 0;
                      return (
                        <span
                          className={`font-tabular ${
                            val > 0 ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-300 dark:text-slate-600'
                          }`}
                        >
                          {val}
                        </span>
                      );
                    },
                  })),
                ]}
                summary={() =>
                  inspectStats ? (
                    <Table.Summary>
                      <Table.Summary.Row className="bg-[#EFF6FF] dark:bg-blue-950/35 font-semibold">
                        <Table.Summary.Cell index={0} colSpan={2} className="font-semibold text-[#0F172A] dark:text-slate-100">
                          TỔNG CAP
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={2} align="right" className="font-tabular font-bold text-[#0F172A] dark:text-slate-100">
                          {inspectStats.assignedTotalCap}
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={3} align="right" className="text-slate-400 dark:text-slate-500">
                          -
                        </Table.Summary.Cell>
                        {(inspectRecord.members || []).map((m, idx) => {
                          const mStat = inspectStats.memberTotalsMap[m.id];
                          return (
                            <Table.Summary.Cell
                              key={m.id}
                              index={4 + idx}
                              align="center"
                              className="font-tabular font-bold text-[#0F172A] dark:text-slate-100"
                            >
                              {mStat ? mStat.totalCap : 0}
                            </Table.Summary.Cell>
                          );
                        })}
                      </Table.Summary.Row>
                      <Table.Summary.Row className="bg-slate-50 dark:bg-slate-800/70 font-semibold">
                        <Table.Summary.Cell index={0} colSpan={2} className="font-semibold text-slate-700 dark:text-slate-300">
                          TỔNG ĐIỂM
                        </Table.Summary.Cell>
                        <Table.Summary.Cell
                          index={2}
                          align="right"
                          className="font-tabular font-bold text-[#2563EB] dark:text-blue-400 whitespace-nowrap"
                        >
                          {inspectStats.assignedTotalPoints.toLocaleString('vi-VN')} point
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={3} align="right" className="text-slate-400 dark:text-slate-500">
                          -
                        </Table.Summary.Cell>
                        {(inspectRecord.members || []).map((m, idx) => {
                          const mStat = inspectStats.memberTotalsMap[m.id];
                          return (
                            <Table.Summary.Cell
                              key={m.id}
                              index={4 + idx}
                              align="center"
                              className="font-tabular font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap"
                            >
                              {(mStat ? mStat.totalPoints : 0).toLocaleString('vi-VN')} point
                            </Table.Summary.Cell>
                          );
                        })}
                      </Table.Summary.Row>
                    </Table.Summary>
                  ) : null
                }
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
