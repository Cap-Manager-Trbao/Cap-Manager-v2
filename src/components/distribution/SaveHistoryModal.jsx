import React, { memo, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, DatePicker, Input, Modal } from 'antd';
import dayjs from 'dayjs';
import { formatIsoToDdMmYyyy, formatVietnamTimeHHMM } from '../../utils/storage.js';

const isClosedModalPropsEqual = (prev, next) =>
  !prev.open && !next.open && prev.onClose === next.onClose;

function SaveHistoryModalBody({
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
  onLookupHistoryForDate,
  savingHistory,
  setSavingHistory,
}) {
  const [saveDate, setSaveDate] = useState(targetDate);
  const [saveNote, setSaveNote] = useState('');
  const [sendTelegramOnSave, setSendTelegramOnSave] = useState(Boolean(settings?.telegramEnabled));
  const [checkingDate, setCheckingDate] = useState(false);
  const [lookedUpByDate, setLookedUpByDate] = useState({});

  const loadedSameDay = useMemo(
    () => history.find((h) => h.date === saveDate) || null,
    [history, saveDate]
  );

  useEffect(() => {
    if (!saveDate || loadedSameDay || !onLookupHistoryForDate) {
      setCheckingDate(false);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(lookedUpByDate, saveDate)) {
      setCheckingDate(false);
      return;
    }
    let active = true;
    setCheckingDate(true);
    Promise.resolve(onLookupHistoryForDate(saveDate))
      .then((found) => {
        if (!active) return;
        setLookedUpByDate((prev) => ({ ...prev, [saveDate]: found || null }));
      })
      .catch(() => {
        if (!active) return;
        setLookedUpByDate((prev) => ({ ...prev, [saveDate]: null }));
      })
      .finally(() => {
        if (!active) return;
        setCheckingDate(false);
      });
    return () => {
      active = false;
    };
  }, [saveDate, loadedSameDay, onLookupHistoryForDate, lookedUpByDate]);

  const existingSameDay = loadedSameDay || lookedUpByDate[saveDate] || null;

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

      {checkingDate && !existingSameDay && (
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Đang kiểm tra lịch sử ngày {formatIsoToDdMmYyyy(saveDate)}...
        </div>
      )}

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
            disabled={checkingDate}
            onClick={() => handleConfirmSave(null)}
          >
            Lưu kết quả
          </Button>
        )}
      </div>
    </div>
  );
}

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

export default SaveHistoryModal;
