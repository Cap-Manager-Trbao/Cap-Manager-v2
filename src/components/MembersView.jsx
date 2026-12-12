import React, { Suspense, lazy, memo, startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  DatePicker,
  Form,
  Input,
  Modal,
  Popconfirm,
  Switch,
  Table,
} from 'antd';
import SafeSelect from './SafeSelect.jsx';
import dayjs from 'dayjs';
import {
  UserPlus,
  Pencil,
  Trash2,
  Clock,
  KeyRound,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Lock,
  Users,
  UserCheck,
  FileSpreadsheet,
  BarChart3,
  Smartphone,
  Table2,
} from 'lucide-react';
import { SHIFTS } from '../data/defaultData.js';
import { useIsMobileViewport } from '../hooks/useViewport.ts';
import MonthlyShiftSummaryPanel from './MonthlyShiftSummaryPanel.jsx';

const ShiftScheduleImportModal = lazy(() => import('./ShiftScheduleImportModal.jsx'));
import { getMemberShiftsOnDate } from '../utils/capAlgorithm.js';
import {
  addDaysToIso,
  createId,
  formatCalendarDateHeader,
  getDateRange,
  getTodayDateString,
  loadFromStorage,
  saveToStorage,
} from '../utils/storage.js';
import { normalizeTelegramUsername } from '../utils/telegramCommands.js';

const SHIFT_BY_ID = new Map(SHIFTS.map((s) => [s.id, s]));

const ScheduleShiftCell = memo(function ScheduleShiftCell({
  member,
  dateStr,
  shortDate,
  isPast,
  canEdit,
  selectedViewerMemberId,
  onToggleDateShift,
}) {
  const selectedShifts = getMemberShiftsOnDate(member, dateStr);
  const isRowEditable = canEdit || (member.id === selectedViewerMemberId && !isPast);

  if (!isRowEditable) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-1.5 py-1">
        {selectedShifts.length > 0 ? (
          selectedShifts.map((shiftId) => {
            const info = SHIFT_BY_ID.get(shiftId);
            return (
              <span
                key={shiftId}
                className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium font-tabular select-none"
              >
                {info?.label || shiftId}
              </span>
            );
          })
        ) : (
          <span className="text-xs font-medium text-slate-400 dark:text-slate-500">Nghỉ</span>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center gap-1.5 py-0.5">
      {SHIFTS.map((shift) => {
        const active = selectedShifts.includes(shift.id);
        return (
          <button
            key={shift.id}
            type="button"
            onClick={() => onToggleDateShift(member, dateStr, shift.id)}
            title={`${member.name} (${shortDate}): ${shift.shortLabel}`}
            aria-pressed={active}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer font-tabular whitespace-nowrap ${
              active
                ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs hover:bg-[#1D4ED8]'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-[#2563EB] dark:hover:border-blue-500 hover:text-[#2563EB] dark:hover:text-blue-400'
            }`}
          >
            {shift.label}
          </button>
        );
      })}
    </div>
  );
});

const MemberEditorModal = memo(function MemberEditorModal({
  open,
  editingMember,
  activeGroupName,
  todayStr,
  onClose,
  onAddMember,
  onUpdateMember,
  onNotify,
}) {
  const [form] = Form.useForm();
  const [savingMember, setSavingMember] = useState(false);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    if (editingMember) {
      form.setFieldsValue({
        name: editingMember.name,
        telegramUsername: editingMember.telegramUsername || '',
        isLeader: Boolean(editingMember.isLeader),
        isNew: Boolean(editingMember.isNew),
        active: editingMember.active !== false,
        priority: editingMember.priority || 'normal',
        shifts:
          Array.isArray(editingMember.shifts) && editingMember.shifts.length > 0
            ? editingMember.shifts
            : ['ca1', 'ca2', 'ca3'],
      });
    } else {
      form.setFieldsValue({
        name: '',
        telegramUsername: '',
        isLeader: false,
        isNew: false,
        active: true,
        priority: 'normal',
        shifts: ['ca1', 'ca2', 'ca3'],
      });
    }
  }, [open, editingMember, form]);

  const handleSave = async () => {
    if (savingMember) return;
    try {
      const values = await form.validateFields();
      const defaultShifts = Array.isArray(values.shifts) && values.shifts.length > 0 ? values.shifts : ['ca1'];
      const cleanTgUsername = normalizeTelegramUsername(values.telegramUsername);
      const payload = {
        name: values.name.trim(),
        telegramUsername: cleanTgUsername,
        isLeader: Boolean(values.isLeader),
        isNew: Boolean(values.isNew),
        active: Boolean(values.active),
        priority: values.priority || 'normal',
        shifts: defaultShifts,
        ...(editingMember?.telegramUserId ? { telegramUserId: editingMember.telegramUserId } : {}),
      };

      setSavingMember(true);
      if (editingMember) {
        const ok = await onUpdateMember({ ...editingMember, ...payload });
        if (ok === false) return;
        onNotify('success', `Đã cập nhật thành viên ${payload.name}`);
      } else {
        const schedule = {};
        for (let offset = 0; offset <= 10; offset++) {
          schedule[addDaysToIso(todayStr, offset)] = [...defaultShifts];
        }
        const ok = await onAddMember({ id: createId('mem'), ...payload, shiftSchedule: schedule });
        if (ok === false) return;
        onNotify('success', `Đã thêm thành viên ${payload.name} vào ${activeGroupName || 'nhóm'}`);
      }
      onClose();
    } catch {
      // inline validation
    } finally {
      setSavingMember(false);
    }
  };

  return (
    <Modal
      title={editingMember ? `Chỉnh sửa thành viên: ${editingMember.name}` : `Thêm thành viên mới vào ${activeGroupName || 'nhóm'}`}
      open={open}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
      confirmLoading={savingMember}
      onCancel={() => {
        if (!savingMember) onClose();
      }}
      onOk={handleSave}
      okText={editingMember ? 'Lưu thay đổi' : 'Thêm thành viên'}
      cancelText="Hủy"
    >
      <Form form={form} layout="vertical" className="mt-3">
        <Form.Item
          name="name"
          label="Họ và Tên"
          rules={[{ required: true, message: 'Vui lòng nhập họ và tên' }]}
        >
          <Input placeholder="Ví dụ: Minh Anh" />
        </Form.Item>

        <Form.Item
          name="telegramUsername"
          label="Telegram @username (tuỳ chọn)"
          extra="Dùng để Bot tag nhắc khi chưa xong cap trên Group Telegram."
        >
          <Input prefix="@" placeholder="Ví dụ: minhanh_99" />
        </Form.Item>

        <Form.Item
          name="shifts"
          label="Ca làm mặc định"
          rules={[{ required: true, type: 'array', min: 1, message: 'Chọn ít nhất 1 ca làm' }]}
        >
          <Checkbox.Group
            options={SHIFTS.map((s) => ({
              value: s.id,
              label: s.shortLabel,
            }))}
          />
        </Form.Item>

        <Form.Item name="priority" label="Mức ưu tiên phân chia cap">
          <SafeSelect
            options={[
              { value: 'low', label: 'Thấp (-8%)' },
              { value: 'normal', label: 'Bình thường' },
              { value: 'high', label: 'Ưu tiên (+8%)' },
            ]}
          />
        </Form.Item>

        <div className="grid grid-cols-3 gap-3 pt-1">
          <Form.Item name="isLeader" label="Nhóm trưởng" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="isNew" label="Thành viên mới" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="active" label="Hoạt động" valuePropName="checked">
            <Switch />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  );
});

function MembersView({
  activeGroup,
  canEdit,
  onOpenLogin,
  members,
  onAddMember,
  onUpdateMember,
  onUpdateMemberDateShifts,
  onBatchImportShiftSchedule,
  onDeleteMember,
  onNotify,
  onRequestReauth,
}) {
  const todayStr = getTodayDateString();
  const isMobileViewport = useIsMobileViewport();
  const [leaderSubView, setLeaderSubView] = useState('schedule');
  const [scheduleStartDate, setScheduleStartDate] = useState(todayStr);
  const [mobileSelectedDate, setMobileSelectedDate] = useState(todayStr);
  const [mobileScheduleLayout, setMobileScheduleLayout] = useState('cards'); // 'cards' | 'table'
  const [mobileMembersLayout, setMobileMembersLayout] = useState('cards'); // 'cards' | 'table'
  const [modalOpen, setModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const showMobileScheduleCards = isMobileViewport && mobileScheduleLayout === 'cards';
  const showFullScheduleTable = !isMobileViewport || mobileScheduleLayout === 'table';
  const showMobileMemberCards = isMobileViewport && mobileMembersLayout === 'cards';
  const showFullMemberTable = !isMobileViewport || mobileMembersLayout === 'table';

  const viewerStorageKey = `cap_manager_viewer_member_${activeGroup?.id || 'default'}`;
  const [selectedViewerMemberId, setSelectedViewerMemberId] = useState(() => {
    const saved = loadFromStorage(viewerStorageKey, null);
    if (saved && members.some((m) => m.id === saved)) return saved;
    const nonLeader = members.find((m) => !m.isLeader) || members[0];
    return nonLeader?.id || null;
  });

  useEffect(() => {
    const saved = loadFromStorage(viewerStorageKey, null);
    if (saved && members.some((m) => m.id === saved)) {
      setSelectedViewerMemberId(saved);
    } else if (!members.some((m) => m.id === selectedViewerMemberId)) {
      const nonLeader = members.find((m) => !m.isLeader) || members[0];
      setSelectedViewerMemberId(nonLeader?.id || null);
    }
  }, [activeGroup?.id, members]);

  const handleSelectViewerMember = useCallback(
    (memId) => {
      setSelectedViewerMemberId(memId);
      saveToStorage(viewerStorageKey, memId);
    },
    [viewerStorageKey]
  );

  const openAddModal = useCallback(() => {
    setEditingMember(null);
    setModalOpen(true);
  }, []);

  const openEditModal = useCallback((member) => {
    setEditingMember(member);
    setModalOpen(true);
  }, []);

  const closeEditorModal = useCallback(() => setModalOpen(false), []);

  const handleToggleDateShift = useCallback(
    (member, dateStr, shiftId) => {
      const isPast = dateStr < todayStr;
      if (!canEdit) {
        if (member.id !== selectedViewerMemberId) {
          onNotify('warning', 'Bạn chỉ có thể chỉnh sửa ca làm của chính mình.');
          return;
        }
        if (isPast) {
          onNotify('warning', 'Không thể chỉnh sửa ca làm của ngày đã qua.');
          return;
        }
      }

      const current = getMemberShiftsOnDate(member, dateStr);
      const exists = current.includes(shiftId);
      let next;
      if (exists) {
        next = current.filter((s) => s !== shiftId);
      } else {
        next = [...current, shiftId];
        next.sort((a, b) => a.localeCompare(b));
      }
      onUpdateMemberDateShifts(member.id, dateStr, next);
    },
    [canEdit, selectedViewerMemberId, todayStr, onNotify, onUpdateMemberDateShifts]
  );

  const handleOpenImportModal = useCallback(() => setImportModalOpen(true), []);

  const visibleDates = useMemo(() => getDateRange(scheduleStartDate, 6), [scheduleStartDate]);
  const tomorrowStr = addDaysToIso(todayStr, 1);
  const selectedViewerMember = useMemo(
    () => members.find((m) => m.id === selectedViewerMemberId) || null,
    [members, selectedViewerMemberId]
  );
  const activeMobileDate = visibleDates.includes(mobileSelectedDate)
    ? mobileSelectedDate
    : visibleDates[0] || todayStr;
  const activeMobileDateMeta = formatCalendarDateHeader(activeMobileDate);
  const mobileOrderedMembers = useMemo(
    () =>
      !canEdit && selectedViewerMemberId
        ? [
            ...members.filter((m) => m.id === selectedViewerMemberId),
            ...members.filter((m) => m.id !== selectedViewerMemberId),
          ]
        : members,
    [canEdit, selectedViewerMemberId, members]
  );

  const scheduleColumns = useMemo(
    () => [
      {
        title: 'STT',
        key: 'stt',
        fixed: 'left',
        width: 52,
        align: 'center',
        render: (_, __, index) => (
          <span className="font-tabular text-xs font-semibold text-slate-600 dark:text-slate-300">{index + 1}</span>
        ),
      },
      {
        title: 'Họ và Tên',
        dataIndex: 'name',
        key: 'name',
        fixed: 'left',
        width: 175,
        render: (name, m) => {
          const isSelfViewer = !canEdit && m.id === selectedViewerMemberId;
          return (
            <div className="leading-snug py-0.5">
              <div className={`text-sm font-semibold ${isSelfViewer ? 'text-[#1D4ED8] dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
                {name}
                {isSelfViewer && <span className="ml-1.5 text-xs font-bold text-[#2563EB] dark:text-blue-400">(Tôi)</span>}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {m.isLeader ? 'Nhóm trưởng' : m.isNew ? 'TV mới' : 'Thành viên'}
                {m.active === false ? ' · Nghỉ' : ''}
                {m.telegramUsername ? ` · @${m.telegramUsername}` : ''}
              </div>
            </div>
          );
        },
      },
      ...visibleDates.map((dateStr) => {
        const { shortDate, weekday } = formatCalendarDateHeader(dateStr);
        const isToday = dateStr === todayStr;
        const isTomorrow = dateStr === tomorrowStr;
        const isPast = dateStr < todayStr;
        return {
          title: (
            <div className={`text-center leading-tight py-0.5 rounded ${isToday ? 'text-[#1D4ED8] dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
              <div className="text-xs font-bold font-tabular">
                {shortDate}
                {isToday && <span className="ml-1 text-[11px] font-bold text-[#2563EB] dark:text-blue-400">(Nay)</span>}
                {isTomorrow && <span className="ml-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">(Mai)</span>}
              </div>
            </div>
          ),
          key: `col-group-${dateStr}`,
          children: [
            {
              title: (
                <div className={`text-center text-xs font-medium ${isToday ? 'text-[#1D4ED8] dark:text-blue-400' : isPast ? 'text-slate-400 dark:text-slate-500' : 'text-slate-600 dark:text-slate-300'}`}>
                  {weekday}
                </div>
              ),
              key: `col-${dateStr}`,
              align: 'center',
              width: 158,
              onCell: () => ({
                className: isToday ? 'bg-blue-50/35 dark:bg-blue-950/25' : '',
              }),
              render: (_, mem) => (
                <ScheduleShiftCell
                  member={mem}
                  dateStr={dateStr}
                  shortDate={shortDate}
                  isPast={isPast}
                  canEdit={canEdit}
                  selectedViewerMemberId={selectedViewerMemberId}
                  onToggleDateShift={handleToggleDateShift}
                />
              ),
            },
          ],
        };
      }),
    ],
    [canEdit, selectedViewerMemberId, visibleDates, todayStr, tomorrowStr, handleToggleDateShift]
  );

  const memberCrudColumns = useMemo(
    () => [
      {
        title: 'STT',
        key: 'stt',
        width: 60,
        align: 'center',
        render: (_, __, idx) => <span className="font-tabular text-sm font-medium text-slate-600 dark:text-slate-300">{idx + 1}</span>,
      },
      {
        title: 'Họ và Tên',
        dataIndex: 'name',
        key: 'name',
        width: 220,
        render: (name, m) => (
          <div className="py-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{name}</span>
              {m.telegramUserId && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold whitespace-nowrap">
                  Đã liên kết Bot
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {m.isLeader ? 'Nhóm trưởng' : m.isNew ? 'Thành viên mới' : 'Thành viên chính thức'}
              {m.telegramUsername ? ` · @${m.telegramUsername}` : ''}
            </div>
          </div>
        ),
      },
      {
        title: 'Nhóm trưởng',
        dataIndex: 'isLeader',
        key: 'isLeader',
        align: 'center',
        width: 120,
        render: (isLeader, m) => (
          <Switch
            disabled={!canEdit}
            checked={Boolean(isLeader)}
            aria-label={`Đánh dấu nhóm trưởng cho ${m.name}`}
            onChange={(checked) => onUpdateMember({ ...m, isLeader: checked })}
          />
        ),
      },
      {
        title: 'TV mới',
        dataIndex: 'isNew',
        key: 'isNew',
        align: 'center',
        width: 100,
        render: (isNew, m) => (
          <Switch
            disabled={!canEdit}
            checked={Boolean(isNew)}
            aria-label={`Đánh dấu thành viên mới cho ${m.name}`}
            onChange={(checked) => onUpdateMember({ ...m, isNew: checked })}
          />
        ),
      },
      {
        title: 'Hoạt động',
        dataIndex: 'active',
        key: 'active',
        align: 'center',
        width: 105,
        render: (active, m) => (
          <Switch
            disabled={!canEdit}
            checked={active !== false}
            aria-label={`Bật tắt hoạt động cho ${m.name}`}
            onChange={(checked) => onUpdateMember({ ...m, active: checked })}
          />
        ),
      },
      {
        title: 'Ưu tiên cap',
        dataIndex: 'priority',
        key: 'priority',
        width: 165,
        render: (priority, m) => (
          <SafeSelect
            disabled={!canEdit}
            value={priority || 'normal'}
            size="middle"
            className="w-36"
            aria-label={`Mức ưu tiên cap cho ${m.name}`}
            onChange={(val) => onUpdateMember({ ...m, priority: val })}
            options={[
              { value: 'low', label: 'Thấp (-8%)' },
              { value: 'normal', label: 'Bình thường' },
              { value: 'high', label: 'Ưu tiên (+8%)' },
            ]}
          />
        ),
      },
      {
        title: 'Thao tác',
        key: 'actions',
        align: 'right',
        width: 105,
        render: (_, m) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              type="text"
              size="small"
              aria-label={`Sửa thành viên ${m.name}`}
              icon={<Pencil className="w-4 h-4 text-slate-600 dark:text-slate-300" />}
              onClick={() => openEditModal(m)}
            />
            <Popconfirm
              title="Xóa thành viên này?"
              description={`Xác nhận xóa ${m.name} khỏi ${activeGroup?.name}?`}
              okText="Xóa"
              cancelText="Hủy"
              okButtonProps={{ danger: true }}
              onConfirm={() => onDeleteMember(m.id)}
            >
              <Button
                type="text"
                size="small"
                danger
                aria-label={`Xóa thành viên ${m.name}`}
                icon={<Trash2 className="w-4 h-4" />}
              />
            </Popconfirm>
          </div>
        ),
      },
    ],
    [canEdit, activeGroup?.name, onUpdateMember, openEditModal, onDeleteMember]
  );

  const activeCount = members.filter((m) => m.active !== false).length;

  const scheduleTableCard = (
    <section className="cap-card p-4 sm:p-5 flex flex-col gap-4 min-w-0 w-full">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-tabular">
            <span className="inline-flex items-center gap-1.5 text-slate-900 dark:text-slate-100 font-semibold">
              <Clock className="w-4 h-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
              Khung giờ ca:
            </span>
            {SHIFTS.map((s) => (
              <span key={s.id}>
                <strong className="text-slate-900 dark:text-slate-100">{s.label}:</strong> {s.timeRange}
              </span>
            ))}
          </div>
          {!canEdit && (
            <p className="text-xs text-slate-500 dark:text-slate-400 m-0">
              Bấm trực tiếp Ca1 / Ca2 / Ca3 trên dòng có chữ (Tôi) để đăng ký hoặc chỉnh sửa ca từ hôm nay.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 min-w-0 max-w-full lg:shrink-0">
          <DatePicker
            picker="month"
            size="middle"
            allowClear={false}
            format="MM/YYYY"
            transitionName="cap-select-dropdown"
            aria-label="Chọn tháng cần xem lịch"
            value={dayjs(scheduleStartDate.slice(0, 7), 'YYYY-MM')}
            onChange={(val) => {
              if (!val) return;
              const ym = val.format('YYYY-MM');
              setScheduleStartDate(ym === todayStr.slice(0, 7) ? todayStr : `${ym}-01`);
            }}
            className="w-full sm:w-32 font-tabular"
          />
          <Button
            size="middle"
            icon={<CalendarDays className="w-4 h-4" />}
            onClick={() => startTransition(() => setScheduleStartDate(todayStr))}
            className="w-full sm:w-auto"
          >
            Từ hôm nay
          </Button>
          <Button
            size="middle"
            icon={<ChevronLeft className="w-4 h-4" />}
            onClick={() => startTransition(() => setScheduleStartDate(addDaysToIso(scheduleStartDate, -6)))}
            className="w-full sm:w-auto"
          >
            6 ngày trước
          </Button>
          <Button
            size="middle"
            onClick={() => startTransition(() => setScheduleStartDate(addDaysToIso(scheduleStartDate, 6)))}
            className="w-full sm:w-auto"
          >
            6 ngày sau
            <ChevronRight className="w-4 h-4 inline ml-0.5" />
          </Button>
        </div>
      </div>

      {/* Mobile View Switcher (< md only) */}
      <div className="flex md:hidden items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Hiển thị:</span>
        <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => startTransition(() => setMobileScheduleLayout('cards'))}
            aria-pressed={mobileScheduleLayout === 'cards'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
              mobileScheduleLayout === 'cards'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
            Thẻ gọn
          </button>
          <button
            type="button"
            onClick={() => startTransition(() => setMobileScheduleLayout('table'))}
            aria-pressed={mobileScheduleLayout === 'table'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
              mobileScheduleLayout === 'table'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
            Bảng đầy đủ
          </button>
        </div>
      </div>

      {/* Mobile Compact Shift Cards (< md when mobileScheduleLayout === 'cards') */}
      {showMobileScheduleCards && (
        <div className="flex flex-col gap-3 md:hidden" data-testid="members-mobile-cards">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
            {visibleDates.map((d) => {
              const { shortDate, weekday } = formatCalendarDateHeader(d);
              const isSelected = d === activeMobileDate;
              const isToday = d === todayStr;
              const isTomorrow = d === tomorrowStr;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => startTransition(() => setMobileSelectedDate(d))}
                  aria-pressed={isSelected}
                  className={`shrink-0 px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer min-h-[44px] ${
                    isSelected
                      ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-bold font-tabular whitespace-nowrap">
                    {shortDate}
                    {isToday ? ' (Nay)' : isTomorrow ? ' (Mai)' : ''}
                  </div>
                  <div className={`text-[10px] whitespace-nowrap ${isSelected ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'}`}>
                    {weekday}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2.5">
            {mobileOrderedMembers.map((mem) => {
              const selectedShifts = getMemberShiftsOnDate(mem, activeMobileDate);
              const isPast = activeMobileDate < todayStr;
              const isSelfViewer = !canEdit && mem.id === selectedViewerMemberId;
              const isRowEditable = canEdit || (isSelfViewer && !isPast);

              return (
                <div
                  key={mem.id}
                  className={`p-3 rounded-xl border transition-colors ${
                    isSelfViewer
                      ? 'bg-blue-50/70 dark:bg-blue-950/35 border-blue-200 dark:border-blue-800'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div className="min-w-0">
                      <div className={`text-sm font-semibold truncate ${isSelfViewer ? 'text-[#1D4ED8] dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
                        {mem.name}
                        {isSelfViewer && <span className="ml-1.5 text-xs font-bold">(Tôi)</span>}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {mem.isLeader ? 'Nhóm trưởng' : mem.isNew ? 'TV mới' : 'Thành viên'}
                        {mem.active === false ? ' · Nghỉ' : ''}
                        {' · '}
                        {activeMobileDateMeta.shortDate}
                      </div>
                    </div>
                    {!isRowEditable && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        Chỉ xem
                      </span>
                    )}
                  </div>

                  {isRowEditable ? (
                    <div className="grid grid-cols-3 gap-2">
                      {SHIFTS.map((shift) => {
                        const active = selectedShifts.includes(shift.id);
                        return (
                          <button
                            key={shift.id}
                            type="button"
                            onClick={() => handleToggleDateShift(mem, activeMobileDate, shift.id)}
                            aria-pressed={active}
                            className={`min-h-[44px] px-2 py-1.5 rounded-lg border text-center transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            <div className="text-xs font-bold font-tabular">{shift.label}</div>
                            <div className={`text-[10px] font-tabular ${active ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'}`}>
                              {shift.timeRange}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedShifts.length > 0 ? (
                        selectedShifts.map((shiftId) => {
                          const info = SHIFT_BY_ID.get(shiftId);
                          return (
                            <span
                              key={shiftId}
                              className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium font-tabular"
                            >
                              {info?.shortLabel || shiftId}
                            </span>
                          );
                        })
                      ) : (
                        <span className="text-xs font-medium text-slate-400 dark:text-slate-500">Nghỉ ngày này</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showFullScheduleTable && (
        <div className={mobileScheduleLayout === 'cards' ? 'hidden md:block' : 'block'}>
          <Table
            dataSource={members}
            columns={scheduleColumns}
            rowKey="id"
            tableLayout="fixed"
            pagination={false}
            size="middle"
            bordered
            rowClassName={(mem) =>
              !canEdit && mem.id === selectedViewerMemberId ? 'bg-blue-50/75 dark:bg-blue-950/35' : ''
            }
            scroll={{ x: Math.max(960, 227 + visibleDates.length * 158) }}
            locale={{ emptyText: 'Chưa có thành viên nào trong nhóm.' }}
          />
        </div>
      )}

      {!canEdit && (
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 pt-1">
          <Lock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
          <span>Các ngày đã qua và dòng của thành viên khác được khóa chỉ xem.</span>
        </div>
      )}
    </section>
  );

  // Viewer mode: Clear, high-contrast "Tôi là" member selector + editable shift table + monthly summary tab
  if (!canEdit) {
    return (
      <div className="flex flex-col gap-5">
        <section className="cap-card p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 m-0">
                Quản lý ca làm – {activeGroup?.name}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 mb-0">
                Chọn đúng tên của bạn ở bên dưới để tự bật/tắt ca làm từ hôm nay cho các ngày sắp tới.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full sm:shrink-0">
              <div
                role="tablist"
                aria-label="Chế độ xem ca làm"
                className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 max-w-full overflow-x-auto"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={leaderSubView !== 'summary'}
                  onClick={() => startTransition(() => setLeaderSubView('schedule'))}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    leaderSubView !== 'summary'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-700/70'
                  }`}
                >
                  <CalendarDays className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Lịch phân ca</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leaderSubView === 'summary'}
                  onClick={() => startTransition(() => setLeaderSubView('summary'))}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    leaderSubView === 'summary'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-700/70'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Tổng kết tháng</span>
                </button>
              </div>
              <div className="hidden sm:inline-flex">
                <Button
                  type="default"
                  icon={<KeyRound className="w-4 h-4" />}
                  onClick={onOpenLogin}
                  className="whitespace-nowrap shrink-0"
                >
                  Đăng nhập Leader
                </Button>
              </div>
            </div>
          </div>

          {leaderSubView !== 'summary' && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3">
                <label
                  htmlFor="viewer-member-select"
                  className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap"
                >
                  <UserCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                  Tôi là:
                </label>
                <SafeSelect
                  id="viewer-member-select"
                  size="large"
                  showSearch
                  optionFilterProp="label"
                  value={selectedViewerMemberId}
                  onChange={handleSelectViewerMember}
                  className="w-full sm:w-72"
                  aria-label="Chọn tên của bạn để chỉnh sửa ca làm"
                  options={members.map((m) => ({
                    value: m.id,
                    label: `${m.name} (${m.isLeader ? 'Nhóm trưởng' : m.isNew ? 'TV mới' : 'Thành viên'})`,
                  }))}
                />
              </div>

              {selectedViewerMember && (
                <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Đang chỉnh sửa dòng của:{' '}
                  <strong className="text-[#1D4ED8] dark:text-blue-400 font-semibold">
                    {selectedViewerMember.name}
                  </strong>
                </div>
              )}
            </div>
          )}
        </section>

        {leaderSubView === 'summary' ? (
          <MonthlyShiftSummaryPanel
            activeGroup={activeGroup}
            members={members}
            canEdit={false}
            onNotify={onNotify}
          />
        ) : (
          scheduleTableCard
        )}
      </div>
    );
  }

  // Leader mode: High-contrast segmented view switcher (Schedule vs Member List) without nested cards
  return (
    <div className="flex flex-col gap-5">
      <section className="cap-card p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 m-0">
            Thành viên & Ca làm – {activeGroup?.name}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5 mb-0 font-tabular">
            {activeCount}/{members.length} thành viên đang hoạt động
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
          <div
            role="tablist"
            aria-label="Chế độ xem thành viên và ca làm"
            className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 overflow-x-auto max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={leaderSubView === 'schedule'}
              onClick={() => startTransition(() => setLeaderSubView('schedule'))}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                leaderSubView === 'schedule'
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-700/70'
              }`}
            >
              <CalendarDays className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Lịch phân ca theo ngày</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leaderSubView === 'summary'}
              onClick={() => startTransition(() => setLeaderSubView('summary'))}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                leaderSubView === 'summary'
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-700/70'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Tổng kết tháng</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leaderSubView === 'members'}
              onClick={() => startTransition(() => setLeaderSubView('members'))}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                leaderSubView === 'members'
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-700/70'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Danh sách thành viên ({members.length})</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
            <Button
              type="default"
              size="middle"
              icon={<FileSpreadsheet className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />}
              onClick={handleOpenImportModal}
              className="font-semibold whitespace-nowrap w-full sm:w-auto"
            >
              Nhập lịch tháng
            </Button>

            <Button
              type="primary"
              size="middle"
              icon={<UserPlus className="w-4 h-4" />}
              onClick={openAddModal}
              className="font-semibold whitespace-nowrap w-full sm:w-auto"
            >
              Thêm thành viên
            </Button>
          </div>
        </div>
      </section>

      {leaderSubView === 'schedule' ? (
        scheduleTableCard
      ) : leaderSubView === 'summary' ? (
        <MonthlyShiftSummaryPanel
          activeGroup={activeGroup}
          members={members}
          canEdit={canEdit}
          onOpenImportModal={handleOpenImportModal}
          onNotify={onNotify}
        />
      ) : (
        <section className="cap-card p-4 sm:p-5 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Danh sách thành viên ({members.length})
            </h3>
            <div className="inline-flex md:hidden items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => startTransition(() => setMobileMembersLayout('cards'))}
                aria-pressed={mobileMembersLayout === 'cards'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileMembersLayout === 'cards'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                Thu gọn
              </button>
              <button
                type="button"
                onClick={() => startTransition(() => setMobileMembersLayout('table'))}
                aria-pressed={mobileMembersLayout === 'table'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileMembersLayout === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                Bảng đầy đủ
              </button>
            </div>
          </div>

          {showMobileMemberCards && (
            <div className="flex flex-col gap-2.5 md:hidden" data-testid="members-list-mobile-cards">
              {members.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Chưa có thành viên nào trong nhóm.
                </div>
              ) : (
                members.map((m, idx) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-xl border transition-colors ${
                      m.active === false
                        ? 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-75'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-tabular text-xs text-slate-400 dark:text-slate-500">
                            {idx + 1}.
                          </span>
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {m.name}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {m.isLeader ? 'Nhóm trưởng' : m.isNew ? 'Thành viên mới' : 'Thành viên'}
                          {m.telegramUsername ? ` · @${m.telegramUsername}` : ''}
                          {m.telegramUserId ? ' · Đã liên kết Bot' : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="text"
                          size="small"
                          aria-label={`Sửa thành viên ${m.name}`}
                          icon={<Pencil className="w-4 h-4 text-slate-600 dark:text-slate-300" />}
                          onClick={() => openEditModal(m)}
                        />
                        <Popconfirm
                          title="Xóa thành viên này?"
                          description={`Xác nhận xóa ${m.name} khỏi ${activeGroup?.name}?`}
                          okText="Xóa"
                          cancelText="Hủy"
                          okButtonProps={{ danger: true }}
                          onConfirm={() => onDeleteMember(m.id)}
                        >
                          <Button
                            type="text"
                            size="small"
                            danger
                            aria-label={`Xóa thành viên ${m.name}`}
                            icon={<Trash2 className="w-4 h-4" />}
                          />
                        </Popconfirm>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2.5 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Nhóm trưởng</span>
                        <Switch
                          size="small"
                          disabled={!canEdit}
                          checked={Boolean(m.isLeader)}
                          aria-label={`Đánh dấu nhóm trưởng cho ${m.name}`}
                          onChange={(checked) => onUpdateMember({ ...m, isLeader: checked })}
                        />
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">TV mới</span>
                        <Switch
                          size="small"
                          disabled={!canEdit}
                          checked={Boolean(m.isNew)}
                          aria-label={`Đánh dấu thành viên mới cho ${m.name}`}
                          onChange={(checked) => onUpdateMember({ ...m, isNew: checked })}
                        />
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Hoạt động</span>
                        <Switch
                          size="small"
                          disabled={!canEdit}
                          checked={m.active !== false}
                          aria-label={`Bật tắt hoạt động cho ${m.name}`}
                          onChange={(checked) => onUpdateMember({ ...m, active: checked })}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5 mt-2.5 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-xs text-slate-500 dark:text-slate-400">Ưu tiên cap</span>
                      <SafeSelect
                        disabled={!canEdit}
                        value={m.priority || 'normal'}
                        size="small"
                        className="w-36"
                        aria-label={`Mức ưu tiên cap cho ${m.name}`}
                        onChange={(val) => onUpdateMember({ ...m, priority: val })}
                        options={[
                          { value: 'low', label: 'Thấp (-8%)' },
                          { value: 'normal', label: 'Bình thường' },
                          { value: 'high', label: 'Ưu tiên (+8%)' },
                        ]}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {showFullMemberTable && (
            <div className={mobileMembersLayout === 'cards' ? 'hidden md:block' : 'block'}>
              <Table
                dataSource={members}
                columns={memberCrudColumns}
                rowKey="id"
                tableLayout="fixed"
                pagination={false}
                size="middle"
                bordered
                scroll={{ x: 900 }}
                locale={{ emptyText: 'Chưa có thành viên nào trong nhóm.' }}
              />
            </div>
          )}
        </section>
      )}

      <MemberEditorModal
        open={modalOpen}
        editingMember={editingMember}
        activeGroupName={activeGroup?.name}
        todayStr={todayStr}
        onClose={closeEditorModal}
        onAddMember={onAddMember}
        onUpdateMember={onUpdateMember}
        onNotify={onNotify}
      />

      {importModalOpen && (
        <Suspense fallback={null}>
          <ShiftScheduleImportModal
            open={importModalOpen}
            onClose={() => setImportModalOpen(false)}
            activeGroup={activeGroup}
            members={members}
            onBatchImportShiftSchedule={onBatchImportShiftSchedule}
            onImportedJumpToDate={(isoDate) => {
              if (isoDate) setScheduleStartDate(isoDate);
            }}
            onNotify={onNotify}
            onRequestReauth={onRequestReauth}
          />
        </Suspense>
      )}
    </div>
  );
}

export default memo(MembersView);
