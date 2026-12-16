import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Empty, Input, Modal, Pagination, Popconfirm, Table } from 'antd';
import {
  Eye,
  FileSpreadsheet,
  Trash2,
  Smartphone,
  Table2,
  Briefcase,
  Users,
  Search,
} from 'lucide-react';
import SafeSelect from './SafeSelect.jsx';
import { useIsMobileViewport } from '../hooks/useViewport.ts';
import { computeDistributionStats, sortMembersWorkingFirst, sortOffersByPointsDesc } from '../utils/capAlgorithm.js';
import { countWorkingMembersForRecord, sortHistoryRecordsDesc } from '../utils/historyHelpers.js';
import { formatIsoToDdMmYyyy, formatVietnamTimeHHMM } from '../utils/storage.js';

const PAGE_SIZE_OPTIONS = [
  { value: 10, label: '10 / trang' },
  { value: 20, label: '20 / trang' },
  { value: 50, label: '50 / trang' },
];

function HistoryView({
  canEdit = true,
  activeGroupId = '',
  history,
  hasMoreHistory = false,
  historyLimit = 15,
  onLoadMoreHistory,
  onDeleteHistory,
  onNotify,
}) {
  const isMobileViewport = useIsMobileViewport();
  const [inspectRecord, setInspectRecord] = useState(null);
  const [mobileHistoryLayout, setMobileHistoryLayout] = useState('cards');
  const [historySearch, setHistorySearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [mobileInspectLayout, setMobileInspectLayout] = useState('compact');
  const [mobileInspectGroupBy, setMobileInspectGroupBy] = useState('offer');

  const showMobileHistoryCards = isMobileViewport && mobileHistoryLayout === 'cards';
  const showFullHistoryTable = !isMobileViewport || mobileHistoryLayout === 'table';
  const showMobileInspectCompact = isMobileViewport && mobileInspectLayout === 'compact';
  const showFullInspectTable = !isMobileViewport || mobileInspectLayout === 'table';

  useEffect(() => {
    setCurrentPage(1);
  }, [activeGroupId]);

  const filteredHistory = useMemo(() => {
    const ordered = sortHistoryRecordsDesc(history);
    const q = historySearch.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter((rec) => {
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

  const workingCountByRecordId = useMemo(() => {
    const map = new Map();
    for (const rec of filteredHistory) {
      map.set(rec.id, countWorkingMembersForRecord(rec));
    }
    return map;
  }, [filteredHistory]);

  const inspectStats = useMemo(() => {
    if (!inspectRecord) return null;
    return computeDistributionStats(
      inspectRecord.matrix || {},
      inspectRecord.campaigns || [],
      inspectRecord.members || [],
      inspectRecord.date
    );
  }, [inspectRecord]);

  const inspectWorkingCount = useMemo(
    () => countWorkingMembersForRecord(inspectRecord),
    [inspectRecord]
  );

  const sortedInspectCampaigns = useMemo(
    () => (inspectRecord ? sortOffersByPointsDesc(inspectRecord.campaigns || []) : []),
    [inspectRecord]
  );

  const orderedInspectMembers = useMemo(
    () =>
      inspectRecord
        ? sortMembersWorkingFirst(
            inspectRecord.members || [],
            inspectRecord.date,
            inspectRecord.matrix || {}
          )
        : [],
    [inspectRecord]
  );

  const handleExportRecord = useCallback(
    async (record) => {
      try {
        const formattedDate = formatIsoToDdMmYyyy(record.date);
        const { exportDistributionToExcel } = await import('../utils/excelService.js');
        const res = exportDistributionToExcel({
          matrix: record.matrix,
          campaigns: record.campaigns,
          members: sortMembersWorkingFirst(record.members || [], record.date, record.matrix || {}),
          dateLabel: formattedDate,
          fileName: `Cap_Manager_${formattedDate.replace(/\//g, '-')}.xlsx`,
        });
        if (!res.ok) {
          onNotify('error', res.error);
        } else {
          onNotify('success', `Đã xuất file Excel lịch sử ngày ${formattedDate}`);
        }
      } catch {
        onNotify('error', 'Không thể tải module xuất Excel. Vui lòng thử lại.');
      }
    },
    [onNotify]
  );

  const columns = useMemo(
    () => [
      {
        title: 'Ngày lưu',
        dataIndex: 'date',
        key: 'date',
        width: 105,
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
        width: 165,
        render: (note) => <span className="text-slate-700 dark:text-slate-300 text-sm">{note || '—'}</span>,
      },
      {
        title: 'Người làm',
        key: 'workingMembers',
        align: 'right',
        width: 92,
        render: (_, rec) => {
          const { workingCount, totalMembersCount } =
            workingCountByRecordId.get(rec.id) || { workingCount: 0, totalMembersCount: 0 };
          return (
            <span className="font-tabular whitespace-nowrap text-slate-900 dark:text-slate-100">
              <strong className="font-semibold">{workingCount}</strong>
              {totalMembersCount > 0 && (
                <span className="text-xs text-slate-400 dark:text-slate-500"> / {totalMembersCount}</span>
              )}
            </span>
          );
        },
      },
      {
        title: 'Offer',
        key: 'campaignCount',
        align: 'right',
        width: 68,
        render: (_, rec) => (
          <span className="font-tabular text-slate-700 dark:text-slate-300">{rec.campaigns?.length || 0}</span>
        ),
      },
      {
        title: 'Tổng cap',
        key: 'totalCap',
        align: 'right',
        width: 84,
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
        width: 118,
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
        width: 148,
        render: (_, rec) => (
          <span className="font-tabular text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
            Cap: {rec.stats?.capSpread ?? 0} · {rec.stats?.pointSpread ?? 0} point
          </span>
        ),
      },
      {
        title: 'Thao tác',
        key: 'actions',
        align: 'right',
        fixed: 'right',
        width: canEdit ? 176 : 138,
        render: (_, rec) => (
          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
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
            {canEdit && (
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
            )}
          </div>
        ),
      },
    ],
    [canEdit, onDeleteHistory, handleExportRecord, workingCountByRecordId]
  );

  const inspectTableColumns = useMemo(() => {
    if (!inspectRecord) return [];
    return [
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
        title: 'cap',
        dataIndex: 'totalCap',
        key: 'totalCap',
        align: 'right',
        width: 65,
        render: (v) => <span className="font-tabular">{v}</span>,
      },
      {
        title: 'Điểm/cap',
        dataIndex: 'pointsPerCap',
        key: 'pointsPerCap',
        align: 'right',
        width: 92,
        render: (v) => <span className="font-tabular whitespace-nowrap">{v} point</span>,
      },
      ...orderedInspectMembers.map((m) => ({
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
    ];
  }, [inspectRecord, orderedInspectMembers]);

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <section className="cap-card p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Lịch sử phân chia cap theo ngày ({history.length} bản)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 m-0 mt-0.5">
              {hasMoreHistory
                ? `Mặc định tải ${historyLimit} bản gần nhất để tối ưu tốc độ.`
                : `Đang hiển thị tất cả ${history.length} bản lưu.`}
            </p>
          </div>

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
        </div>

        {filteredHistory.length > 0 ? (
          <>
            {showMobileHistoryCards && (
              <div
                className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800 md:hidden"
                data-testid="history-mobile-cards"
              >
                {pagedMobileHistory.map((rec) => {
                  const formattedDate = formatIsoToDdMmYyyy(rec.date);
                  const savedTime = formatVietnamTimeHHMM(rec.savedAt);
                  const totalPts = (rec.stats?.assignedTotalPoints || 0).toLocaleString('vi-VN');
                  const { workingCount, totalMembersCount } =
                    workingCountByRecordId.get(rec.id) || { workingCount: 0, totalMembersCount: 0 };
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

                      <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 px-2.5 py-2 text-xs font-tabular">
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Người làm</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {workingCount}
                            {totalMembersCount > 0 ? ` / ${totalMembersCount} người` : ' người'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Offer</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {rec.campaigns?.length || 0}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Tổng cap</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {rec.stats?.assignedTotalCap || 0}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Lệch cap / Điểm</div>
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
                        {canEdit && (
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
                        )}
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
                  {hasMoreHistory && onLoadMoreHistory && (
                    <Button
                      size="small"
                      onClick={onLoadMoreHistory}
                      data-testid="history-load-more-mobile"
                    >
                      Tải thêm lịch sử (+20)
                    </Button>
                  )}
                </div>
              </div>
            )}

            {showFullHistoryTable && (
              <div className={mobileHistoryLayout === 'table' ? 'block' : 'hidden md:block'}>
                <Table
                  dataSource={filteredHistory}
                  columns={columns}
                  rowKey="id"
                  tableLayout="fixed"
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
                  scroll={{ x: canEdit ? 956 : 918 }}
                />
                {hasMoreHistory && onLoadMoreHistory && (
                  <div className="mt-3 flex justify-center">
                    <Button
                      onClick={onLoadMoreHistory}
                      data-testid="history-load-more-desktop"
                    >
                      Tải thêm lịch sử (+20 bản cũ hơn)
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <Empty
            description={
              history.length > 0
                ? 'Không tìm thấy bản lưu lịch sử khớp với từ khóa tìm kiếm.'
                : canEdit
                ? 'Chưa có lịch sử nào được lưu. Vào mục "Chia cap" và nhấn "Lưu bảng chia cap" sau khi phân chia.'
                : 'Chưa có bản lưu lịch sử nào trong nhóm này.'
            }
            className="py-12"
          />
        )}
      </section>

      {/* Inspect History Detail Modal */}
      <Modal
        title={inspectRecord ? `Chi tiết phân chia ngày ${formatIsoToDdMmYyyy(inspectRecord.date)}` : ''}
        open={Boolean(inspectRecord)}
        onCancel={() => setInspectRecord(null)}
        width={980}
        centered
        destroyOnHidden
        styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
        footer={
          inspectRecord ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button onClick={() => setInspectRecord(null)}>
                Đóng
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
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Số người đi làm</div>
                <div className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                  {inspectWorkingCount.workingCount}
                  {inspectWorkingCount.totalMembersCount > 0 ? ` / ${inspectWorkingCount.totalMembersCount}` : ''}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Tổng offer</div>
                <div className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                  {inspectRecord.campaigns?.length || 0}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Tổng cap</div>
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
                <div className="text-slate-500 dark:text-slate-400">Chênh lệch cap / Điểm</div>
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

            {showMobileInspectCompact && (
              <div className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800 md:hidden">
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
                                {camp.pointsPerCap} point/cap
                              </span>
                            </div>
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-words">
                              {camp.name}
                            </div>
                          </div>
                          <div className="text-right font-tabular shrink-0">
                            <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {camp.totalCap} cap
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
                  orderedInspectMembers.map((m) => {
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
                            {mStat ? mStat.totalCap : 0} cap ·{' '}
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
                                  {count} cap
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400 dark:text-slate-500">
                            Không có cap trong ngày này
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {showFullInspectTable && (
              <div className={mobileInspectLayout === 'table' ? 'block' : 'hidden md:block'}>
                <Table
                  dataSource={sortedInspectCampaigns}
                  rowKey="id"
                  tableLayout="fixed"
                  pagination={false}
                  size="small"
                  bordered
                  scroll={{ x: Math.max(820, 452 + orderedInspectMembers.length * 95) }}
                  columns={inspectTableColumns}
                  summary={() =>
                    inspectStats ? (
                      <Table.Summary>
                        <Table.Summary.Row className="bg-[#EFF6FF] dark:bg-blue-950/35 font-semibold">
                          <Table.Summary.Cell index={0} colSpan={2} className="font-semibold text-[#0F172A] dark:text-slate-100">
                            Tổng cap
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={2} align="right" className="font-tabular font-bold text-[#0F172A] dark:text-slate-100">
                            {inspectStats.assignedTotalCap}
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={3} align="right" className="text-slate-400 dark:text-slate-500">
                            -
                          </Table.Summary.Cell>
                          {orderedInspectMembers.map((m, idx) => {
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
                          {orderedInspectMembers.map((m, idx) => {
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
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

export default memo(HistoryView);
