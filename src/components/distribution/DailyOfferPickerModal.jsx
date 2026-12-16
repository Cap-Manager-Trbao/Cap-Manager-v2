import React, { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Input, Modal, Table } from 'antd';
import { RefreshCw, Search } from 'lucide-react';
import CapMatrixCellInput from '../CapMatrixCellInput.jsx';
import { useIsMobileViewport } from '../../hooks/useViewport.ts';
import { getOfferOpenHour } from '../../utils/capAlgorithm.js';
import {
  applyQuickDailyOfferSelection,
  buildQuickDailyOfferList,
} from '../../utils/dailyDrafts.js';

const isClosedModalPropsEqual = (prev, next) =>
  !prev.open && !next.open && prev.onClose === next.onClose;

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

function DailyOfferPickerModalBody({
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
}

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

export default DailyOfferPickerModal;
