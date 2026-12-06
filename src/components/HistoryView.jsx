import React, { useMemo, useState } from 'react';
import { Button, Empty, Modal, Popconfirm, Table } from 'antd';
import {
  Eye,
  Copy,
  FileSpreadsheet,
  Trash2,
  Smartphone,
  Table2,
  Briefcase,
  Users,
} from 'lucide-react';
import { computeDistributionStats, sortOffersByPointsDesc } from '../utils/capAlgorithm.js';
import { formatGroupDistributionSummaryText } from '../utils/shareText.js';
import { formatIsoToDdMmYyyy, formatVietnamTimeHHMM } from '../utils/storage.js';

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
  history,
  onDeleteHistory,
  onNotify,
}) {
  const [inspectRecord, setInspectRecord] = useState(null);
  const [mobileHistoryLayout, setMobileHistoryLayout] = useState('cards');
  const [mobileShowAll, setMobileShowAll] = useState(false);
  const [mobileInspectLayout, setMobileInspectLayout] = useState('compact');
  const [mobileInspectGroupBy, setMobileInspectGroupBy] = useState('offer');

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

  const visibleMobileHistory = useMemo(
    () => (mobileShowAll ? history : history.slice(0, 10)),
    [history, mobileShowAll]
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

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <section className="cap-card p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
            Lịch sử phân chia CAP theo ngày
          </h2>

          {history.length > 0 && (
            <div className="inline-flex md:hidden items-center self-start p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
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

        {history.length > 0 ? (
          <>
            {mobileHistoryLayout === 'cards' && (
              <div
                className="flex flex-col divide-y divide-slate-100 dark:divide-slate-800 md:hidden"
                data-testid="history-mobile-cards"
              >
                {visibleMobileHistory.map((rec) => {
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

                {history.length > 10 && (
                  <div className="pt-3 flex justify-center">
                    <Button
                      size="middle"
                      onClick={() => setMobileShowAll((prev) => !prev)}
                      className="w-full"
                    >
                      {mobileShowAll
                        ? 'Thu gọn danh sách (10 ngày gần nhất)'
                        : `Xem tất cả (${history.length} ngày)`}
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className={mobileHistoryLayout === 'table' ? 'block' : 'hidden md:block'}>
              <Table
                dataSource={history}
                columns={columns}
                rowKey="id"
                pagination={{ pageSize: 10, hideOnSinglePage: true }}
                size="middle"
                scroll={{ x: 1040 }}
              />
            </div>
          </>
        ) : (
          <Empty
            description='Chưa có lịch sử nào được lưu. Vào mục "Chia CAP" và nhấn "Lưu vào lịch sử" sau khi phân chia.'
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
