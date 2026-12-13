import React, { memo, startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Switch,
  Table,
  Tooltip,
} from 'antd';
import {
  Plus,
  KeyRound,
  LogIn,
  Pencil,
  Trash2,
  CheckCircle2,
  Send,
  Bell,
  Bot,
  ShieldAlert,
  Smartphone,
  Table2,
} from 'lucide-react';
import { useIsMobileViewport } from '../hooks/useViewport.ts';
import { isValidTelegramChatId } from '../utils/telegramMessages.js';
import { isValidTelegramBotToken } from '../utils/telegramBotConfig.js';
import ResetGroupPasswordModal from './ResetGroupPasswordModal.jsx';

const GroupEditorModal = memo(function GroupEditorModal({
  open,
  editingGroup,
  groups,
  authSession,
  serverAuthGroupId,
  telegramConfigured,
  telegramStatusByGroup,
  onClose,
  onCreateGroup,
  onUpdateGroup,
  onTestTelegram,
  onDeleteTelegramBotToken,
  onReauthenticateTelegram,
  onNotify,
}) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [deletingToken, setDeletingToken] = useState(false);
  const [editingBotTokenField, setEditingBotTokenField] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEditingBotTokenField(false);
    form.resetFields();
    if (editingGroup) {
      form.setFieldsValue({
        name: editingGroup.name,
        description: editingGroup.description || '',
        leaderDisplayName: editingGroup.leaderAccount?.displayName || '',
        leaderUsername: editingGroup.leaderAccount?.username || '',
        telegramEnabled: Boolean(editingGroup.settings?.telegramEnabled),
        telegramChatId: editingGroup.settings?.telegramChatId || '',
        telegramBotToken: '',
      });
    } else {
      const nextIdx = groups.length + 1;
      form.setFieldsValue({
        name: `Nhóm ${nextIdx}`,
        description: '',
        leaderDisplayName: `Leader Nhóm ${nextIdx}`,
        leaderUsername: `leader${nextIdx}`,
        leaderPassword: '',
        confirmLeaderPassword: '',
        telegramEnabled: false,
        telegramChatId: '',
        telegramBotToken: '',
      });
    }
  }, [open, editingGroup, groups.length, form]);

  const handleTestTelegramClick = async () => {
    if (!editingGroup || !onTestTelegram) return;
    const chatId = String(form.getFieldValue('telegramChatId') || '').trim();
    const draftBotToken = String(form.getFieldValue('telegramBotToken') || '').trim();
    if (!isValidTelegramChatId(chatId)) {
      onNotify('error', 'Vui lòng nhập Telegram Group Chat ID hợp lệ (ví dụ: -1001234567890).');
      return;
    }
    if (draftBotToken && !isValidTelegramBotToken(draftBotToken)) {
      onNotify('error', 'Bot Token vừa nhập chưa đúng định dạng @BotFather (vd: 123456789:AAH...).');
      return;
    }
    setTestingTelegram(true);
    try {
      await onTestTelegram(editingGroup.id, chatId, { botToken: draftBotToken });
    } finally {
      setTestingTelegram(false);
    }
  };

  const handleDeleteCustomBotClick = async () => {
    if (!editingGroup || !onDeleteTelegramBotToken) return;
    setDeletingToken(true);
    try {
      await onDeleteTelegramBotToken(editingGroup.id);
    } finally {
      setDeletingToken(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    try {
      const values = await form.validateFields();
      const username = values.leaderUsername.trim().toLowerCase();
      const cleanChatId = String(values.telegramChatId || '').trim();
      const cleanBotToken = String(values.telegramBotToken || '').trim();

      const duplicate = groups.find(
        (g) =>
          g.id !== editingGroup?.id &&
          g.leaderAccount?.username?.toLowerCase() === username
      );
      if (duplicate) {
        onNotify('error', `Tài khoản "${username}" đã thuộc về ${duplicate.name}. Vui lòng chọn tên khác.`);
        return;
      }

      setSaving(true);
      if (editingGroup) {
        const ok = await onUpdateGroup(
          editingGroup.id,
          {
            name: values.name.trim(),
            description: values.description?.trim() || '',
            leaderAccount: {
              username,
              displayName: values.leaderDisplayName.trim(),
            },
            settings: {
              telegramEnabled: Boolean(values.telegramEnabled),
              telegramChatId: cleanChatId,
            },
            telegramBotToken: cleanBotToken,
          },
          ''
        );
        if (ok !== false) {
          onNotify('success', `Đã cập nhật thông tin ${values.name.trim()}`);
          onClose();
        }
      } else {
        const ok = await onCreateGroup({
          name: values.name.trim(),
          description: values.description?.trim() || '',
          leaderDisplayName: values.leaderDisplayName.trim(),
          leaderUsername: username,
          leaderPassword: values.leaderPassword,
          telegramEnabled: Boolean(values.telegramEnabled),
          telegramChatId: cleanChatId,
          telegramBotToken: cleanBotToken,
        });
        if (ok !== false) {
          onNotify('success', `Đã tạo nhóm mới "${values.name.trim()}" và tài khoản Leader "${username}"`);
          onClose();
        }
      }
    } catch {
      // inline form validation
    } finally {
      setSaving(false);
    }
  };

  const editingBotStatus = editingGroup ? telegramStatusByGroup?.[editingGroup.id] : null;
  const hasCustomBot = editingBotStatus?.source === 'custom';
  const isBotReady = Boolean(editingBotStatus?.configured || telegramConfigured);
  const botStatusText = hasCustomBot
    ? `Bot riêng${editingBotStatus.botUsername ? ` (@${editingBotStatus.botUsername})` : ''}`
    : editingBotStatus?.source === 'env_group'
      ? 'Bot riêng (Secrets)'
      : isBotReady
        ? 'Bot mặc định máy chủ'
        : 'Chưa gắn Bot Token';

  return (
    <Modal
      title={editingGroup ? `Chỉnh sửa ${editingGroup.name}` : 'Tạo nhóm mới & Tài khoản Leader'}
      open={open}
      onCancel={() => {
        if (!saving) onClose();
      }}
      onOk={handleSave}
      confirmLoading={saving}
      okText={editingGroup ? 'Lưu thay đổi' : 'Tạo nhóm'}
      cancelText="Hủy"
      width={580}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
    >
      <Form form={form} layout="vertical" className="mt-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 items-start">
          <Form.Item
            name="name"
            label="Tên nhóm"
            style={{ marginBottom: 12 }}
            rules={[{ required: true, message: 'Vui lòng nhập tên nhóm (vd: Nhóm 2)' }]}
          >
            <Input placeholder="Ví dụ: Nhóm 2" />
          </Form.Item>

          <Form.Item
            name="description"
            label="Mô tả nhóm (không bắt buộc)"
            style={{ marginBottom: 12 }}
          >
            <Input placeholder="Ví dụ: Team ca tối & cuối tuần" />
          </Form.Item>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 items-start">
          <Form.Item
            name="leaderDisplayName"
            label="Tên hiển thị Leader"
            style={{ marginBottom: 12 }}
            rules={[{ required: true, message: 'Vui lòng nhập tên Leader' }]}
          >
            <Input placeholder="Ví dụ: Minh Anh (Leader Nhóm 2)" />
          </Form.Item>

          <Form.Item
            name="leaderUsername"
            label="Tên đăng nhập Leader"
            style={{ marginBottom: 12 }}
            rules={[
              { required: true, message: 'Nhập tên đăng nhập' },
              { min: 3, message: 'Tối thiểu 3 ký tự' },
              { max: 64, message: 'Tối đa 64 ký tự' },
              {
                pattern: /^[a-zA-Z0-9_.-]+$/,
                message: 'Chỉ dùng chữ không dấu, số và ký tự _ . -',
              },
            ]}
          >
            <Input placeholder="Ví dụ: leader2" autoComplete="off" />
          </Form.Item>
        </div>

        {!editingGroup && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 items-start">
            <Form.Item
              name="leaderPassword"
              label="Mật khẩu Leader"
              style={{ marginBottom: 14 }}
              rules={[
                { required: true, message: 'Nhập mật khẩu' },
                { min: 6, message: 'Mật khẩu cần tối thiểu 6 ký tự' },
              ]}
            >
              <Input.Password
                placeholder="Tối thiểu 6 ký tự"
                autoComplete="new-password"
              />
            </Form.Item>

            <Form.Item
              name="confirmLeaderPassword"
              label="Xác nhận mật khẩu"
              style={{ marginBottom: 14 }}
              dependencies={['leaderPassword']}
              rules={[
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    const pwd = getFieldValue('leaderPassword');
                    if (!pwd && !value) return Promise.resolve();
                    if (pwd && !value) {
                      return Promise.reject(new Error('Vui lòng xác nhận mật khẩu'));
                    }
                    if (pwd === value) return Promise.resolve();
                    return Promise.reject(new Error('Mật khẩu xác nhận không khớp'));
                  },
                }),
              ]}
            >
              <Input.Password
                placeholder="Nhập lại mật khẩu"
                autoComplete="new-password"
              />
            </Form.Item>
          </div>
        )}

        <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col gap-3 mb-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Thông báo Group Telegram
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Mỗi nhóm dùng Bot riêng (từ @BotFather) và Group Chat ID riêng.
              </div>
            </div>
            <span
              className={`text-xs font-medium whitespace-nowrap shrink-0 pt-0.5 ${
                isBotReady ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {botStatusText}
            </span>
          </div>

          <div className="border-t border-slate-200/80 dark:border-slate-700/80 pt-3 flex flex-col gap-3">
            {editingGroup && editingBotStatus?.decryptError && (
              <Alert
                type="warning"
                showIcon
                title="Không giải mã được Bot Token đã lưu"
                description={
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      Khóa mã hóa giữa các môi trường khác nhau hoặc đã đổi. Hãy đồng bộ <code className="font-mono">TELEGRAM_ENCRYPTION_KEY</code> hoặc nhập lại Bot Token.
                    </span>
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => {
                        form.setFieldValue('telegramBotToken', '');
                        setEditingBotTokenField(true);
                        setTimeout(() => {
                          document.getElementById('groups-telegram-bot-token')?.focus();
                        }, 50);
                      }}
                    >
                      Nhập lại ngay
                    </Button>
                  </div>
                }
              />
            )}
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Tự động gửi thông báo vào Group Telegram
              </span>
              <Form.Item
                name="telegramEnabled"
                valuePropName="checked"
                style={{ marginBottom: 0 }}
              >
                <Switch size="small" aria-label="Bật thông báo Group Telegram" />
              </Form.Item>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="groups-telegram-bot-token"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Bot Token riêng của nhóm (tuỳ chọn)
                </label>
                <div className="flex items-center gap-2">
                  {editingBotTokenField && (
                    <Button
                      size="small"
                      type="text"
                      style={{ paddingInline: 4, height: 'auto', fontSize: 11 }}
                      onClick={() => {
                        form.setFieldValue('telegramBotToken', '');
                        setEditingBotTokenField(false);
                      }}
                    >
                      Hủy nhập
                    </Button>
                  )}
                  {hasCustomBot && editingGroup && authSession?.groupId === editingGroup.id && (
                    <Popconfirm
                      title="Xóa Bot Token riêng của nhóm?"
                      okText="Xóa"
                      cancelText="Hủy"
                      okButtonProps={{ danger: true }}
                      onConfirm={handleDeleteCustomBotClick}
                    >
                      <Button
                        size="small"
                        type="text"
                        danger
                        loading={deletingToken}
                        style={{ paddingInline: 4, height: 'auto', fontSize: 11 }}
                      >
                        Xóa Bot riêng
                      </Button>
                    </Popconfirm>
                  )}
                </div>
              </div>

              {!editingBotTokenField ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <span className="text-xs text-slate-600 dark:text-slate-300 font-tabular">
                    {hasCustomBot
                      ? `Đã gắn Bot riêng (${editingBotStatus?.tokenMasked || '••••'})`
                      : 'Chưa gắn Bot riêng (đang dùng Bot mặc định máy chủ nếu có)'}
                  </span>
                  <Button
                    size="small"
                    onClick={() => {
                      form.setFieldValue('telegramBotToken', '');
                      setEditingBotTokenField(true);
                    }}
                  >
                    {hasCustomBot ? 'Đổi Bot Token' : 'Gắn Bot Token riêng'}
                  </Button>
                </div>
              ) : (
                <Form.Item
                  name="telegramBotToken"
                  style={{ marginBottom: 0 }}
                  getValueFromEvent={(e) => String(e?.target?.value || '').replace(/[\r\n]+/g, '')}
                  rules={[
                    {
                      validator: (_, val) => {
                        if (isValidTelegramBotToken(val, { allowEmpty: true })) {
                          return Promise.resolve();
                        }
                        return Promise.reject(
                          new Error('Bot Token không hợp lệ (vd: 123456789:AAH...)')
                        );
                      },
                    },
                  ]}
                >
                  <Input.TextArea
                    id="groups-telegram-bot-token"
                    autoSize={{ minRows: 1, maxRows: 2 }}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={
                      hasCustomBot
                        ? `Dán token mới từ @BotFather để thay thế ${editingBotStatus?.tokenMasked || 'Bot riêng'}`
                        : 'Dán token từ @BotFather (vd: 123456789:AAH...)'
                    }
                    className="font-tabular"
                  />
                </Form.Item>
              )}
            </div>

            <div>
              <label
                htmlFor="groups-telegram-chat-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Telegram Group Chat ID
              </label>
              <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-start">
                <Form.Item
                  name="telegramChatId"
                  style={{ marginBottom: 0 }}
                  className="flex-1"
                  rules={[
                    {
                      validator: (_, val) => {
                        if (isValidTelegramChatId(val, { allowEmpty: true })) {
                          return Promise.resolve();
                        }
                        return Promise.reject(
                          new Error('Chat ID nhóm thường bắt đầu bằng dấu - (vd: -1001234567890)')
                        );
                      },
                    },
                  ]}
                >
                  <Input
                    id="groups-telegram-chat-id"
                    placeholder="Ví dụ: -1001234567890"
                    className="font-tabular"
                  />
                </Form.Item>

                {editingGroup && authSession?.groupId === editingGroup.id && (
                  <Button
                    icon={<Send className="w-3.5 h-3.5" />}
                    loading={testingTelegram}
                    onClick={handleTestTelegramClick}
                    className="shrink-0 whitespace-nowrap"
                  >
                    Gửi thử tin nhắn
                  </Button>
                )}
              </div>
            </div>
          </div>

          {editingGroup &&
            authSession?.groupId === editingGroup.id &&
            serverAuthGroupId !== editingGroup.id && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/80 dark:border-slate-700/80 text-xs text-amber-800 dark:text-amber-300">
                <span>Phiên gửi Telegram chưa kích hoạt sau khi tải lại trang.</span>
                <Button
                  size="small"
                  icon={<KeyRound className="w-3.5 h-3.5" />}
                  onClick={() => {
                    onClose();
                    onReauthenticateTelegram?.(editingGroup);
                  }}
                >
                  Xác nhận lại Leader
                </Button>
              </div>
            )}
        </div>
      </Form>
    </Modal>
  );
});

function GroupsView({
  groups,
  activeGroupId,
  authSession,
  serverAuthGroupId = null,
  telegramConfigured = false,
  telegramStatusByGroup = {},
  onCreateGroup,
  onUpdateGroup,
  onDeleteGroup,
  onTestTelegram,
  onDeleteTelegramBotToken,
  onOpenLoginForGroup,
  onReauthenticateTelegram,
  onResetGroupPassword,
  onNotify,
}) {
  const isMobileViewport = useIsMobileViewport();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState(null);
  const [resetPwdTargetGroup, setResetPwdTargetGroup] = useState(null);
  const [mobileGroupsLayout, setMobileGroupsLayout] = useState('cards');
  const showMobileGroupCards = isMobileViewport && mobileGroupsLayout === 'cards';
  const showFullGroupTable = !isMobileViewport || mobileGroupsLayout === 'table';
  const isGroupOneLeader = authSession?.groupId === 'group-1';

  const openCreateModal = useCallback(() => {
    setEditingGroup(null);
    setModalOpen(true);
  }, []);

  const openEditModal = useCallback((group) => {
    setEditingGroup(group);
    setModalOpen(true);
  }, []);

  const closeEditorModal = useCallback(() => setModalOpen(false), []);

  const columns = useMemo(
    () => [
    {
      title: 'Tên nhóm',
      dataIndex: 'name',
      key: 'name',
      width: 260,
      render: (name, g) => {
        const isCurrent = g.id === activeGroupId;
        const hasTg = Boolean(g.settings?.telegramEnabled && g.settings?.telegramChatId);
        const botStatus = telegramStatusByGroup?.[g.id];
        const botInfoText =
          botStatus?.source === 'custom'
            ? botStatus.botUsername
              ? `@${botStatus.botUsername}`
              : 'Bot riêng'
            : botStatus?.source === 'env_group'
              ? 'Bot riêng (Secrets)'
              : '';
        return (
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold text-slate-900 dark:text-slate-100">{name}</span>
              {isCurrent && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Đang mở
                </span>
              )}
            </div>
            {g.description && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{g.description}</div>}
            <div className="mt-1.5 flex flex-col gap-0.5 text-[11px]">
              <div className={`flex items-center gap-1.5 whitespace-nowrap ${hasTg ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}>
                <Bell className="w-3 h-3 shrink-0" aria-hidden="true" />
                {hasTg ? (
                  <span>
                    Telegram: <span className="font-tabular">{g.settings.telegramChatId}</span>
                  </span>
                ) : (
                  <span>Chưa gắn Group Telegram</span>
                )}
              </div>
              {botInfoText && (
                <div className="flex items-center gap-1.5 whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                  <Bot className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="font-tabular truncate">{botInfoText}</span>
                </div>
              )}
            </div>
            {botStatus?.decryptError && (
              <div className="flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 mt-1">
                <ShieldAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Lỗi giải mã Bot Token — cần nhập lại</span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Tài khoản Leader',
      key: 'leaderAccount',
      width: 210,
      render: (_, g) => {
        const isLoggedIn = authSession?.groupId === g.id;
        return (
          <div>
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {g.leaderAccount?.displayName || 'Leader'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-tabular">
              Tài khoản: <strong className="text-slate-700 dark:text-slate-200">{g.leaderAccount?.username}</strong>
              {isLoggedIn ? ' · Đang đăng nhập' : ''}
            </div>
          </div>
        );
      },
    },
    {
      title: 'Thành viên',
      key: 'memberCount',
      align: 'right',
      width: 96,
      render: (_, g) => <span className="font-tabular text-slate-700 dark:text-slate-300">{g.members?.length || 0}</span>,
    },
    {
      title: 'Offer',
      key: 'campaignCount',
      align: 'right',
      width: 80,
      render: (_, g) => <span className="font-tabular text-slate-700 dark:text-slate-300">{g.campaigns?.length || 0}</span>,
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'right',
      width: 240,
      render: (_, g) => {
        const isThisLeader = authSession?.groupId === g.id;

        return (
          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
            {!isThisLeader && (
              <Tooltip title={`Đăng nhập quyền Leader ${g.name}`}>
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<LogIn className="w-3.5 h-3.5" />}
                  onClick={() => onOpenLoginForGroup(g)}
                  className="whitespace-nowrap"
                >
                  Đăng nhập
                </Button>
              </Tooltip>
            )}
            {isThisLeader && (
              <Button
                size="small"
                aria-label={`Sửa nhóm ${g.name}`}
                icon={<Pencil className="w-3.5 h-3.5" />}
                onClick={() => openEditModal(g)}
                className="whitespace-nowrap"
              >
                Sửa
              </Button>
            )}
            {isGroupOneLeader && g.id !== 'group-1' && onResetGroupPassword && (
              <Tooltip title={`Đặt lại mật khẩu Leader ${g.name}`}>
                <Button
                  size="small"
                  aria-label={`Đặt lại mật khẩu ${g.name}`}
                  icon={<KeyRound className="w-3.5 h-3.5" />}
                  onClick={() => setResetPwdTargetGroup(g)}
                  className="whitespace-nowrap"
                >
                  Đặt lại MK
                </Button>
              </Tooltip>
            )}
            {groups.length > 1 && isThisLeader && (
              <Popconfirm
                title={`Xóa ${g.name}?`}
                description="Toàn bộ thành viên, offer và lịch sử của nhóm này sẽ bị xóa."
                okText="Xóa"
                cancelText="Hủy"
                okButtonProps={{ danger: true }}
                onConfirm={() => onDeleteGroup(g.id)}
              >
                <Button
                  size="small"
                  danger
                  aria-label={`Xóa nhóm ${g.name}`}
                  icon={<Trash2 className="w-3.5 h-3.5" />}
                />
              </Popconfirm>
            )}
          </div>
        );
      },
    },
  ],
  [
    activeGroupId,
    authSession?.groupId,
    telegramStatusByGroup,
    isGroupOneLeader,
    groups.length,
    onOpenLoginForGroup,
    openEditModal,
    onResetGroupPassword,
    onDeleteGroup,
  ]
  );

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <section className="cap-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
            Quản lý Nhóm &amp; Tài khoản Leader ({groups.length} nhóm)
          </h2>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
          <div className="inline-flex md:hidden items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => startTransition(() => setMobileGroupsLayout('cards'))}
              aria-pressed={mobileGroupsLayout === 'cards'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                mobileGroupsLayout === 'cards'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              Thu gọn
            </button>
            <button
              type="button"
              onClick={() => startTransition(() => setMobileGroupsLayout('table'))}
              aria-pressed={mobileGroupsLayout === 'table'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                mobileGroupsLayout === 'table'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
              Bảng đầy đủ
            </button>
          </div>

          <Button
            type="primary"
            icon={<Plus className="w-4 h-4" />}
            onClick={openCreateModal}
            className="font-medium whitespace-nowrap shrink-0"
          >
            Tạo nhóm mới
          </Button>
        </div>
      </section>

      {showMobileGroupCards && (
        <div className="flex flex-col gap-3 md:hidden" data-testid="groups-mobile-cards">
          {groups.map((g) => {
            const isCurrent = g.id === activeGroupId;
            const isThisLeader = authSession?.groupId === g.id;
            const hasTg = Boolean(g.settings?.telegramEnabled && g.settings?.telegramChatId);
            const botStatus = telegramStatusByGroup?.[g.id];
            const botInfoText =
              botStatus?.source === 'custom'
                ? botStatus.botUsername
                  ? `@${botStatus.botUsername}`
                  : 'Bot riêng'
                : botStatus?.source === 'env_group'
                  ? 'Bot riêng (Secrets)'
                  : '';

            return (
              <article
                key={g.id}
                className={`cap-card p-4 flex flex-col gap-3 ${
                  isCurrent ? 'ring-1 ring-blue-500/40 dark:ring-blue-400/40' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
                        {g.name}
                      </h3>
                      {isCurrent && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          Đang mở
                        </span>
                      )}
                    </div>
                    {g.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-0">
                        {g.description}
                      </p>
                    )}
                  </div>

                  <div className="text-xs font-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0 text-right">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {g.members?.length || 0}
                    </span>{' '}
                    TV ·{' '}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {g.campaigns?.length || 0}
                    </span>{' '}
                    Offer
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-slate-500 dark:text-slate-400">
                      Leader:{' '}
                      <strong className="font-medium text-slate-800 dark:text-slate-200">
                        {g.leaderAccount?.displayName || 'Leader'}
                      </strong>
                    </span>
                    <span className="font-tabular text-slate-600 dark:text-slate-300">
                      @{g.leaderAccount?.username}
                      {isThisLeader ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          {' '}· Đang đăng nhập
                        </span>
                      ) : null}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1">
                    <div
                      className={`flex items-center gap-1.5 ${
                        hasTg
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {hasTg ? (
                        <span className="truncate">
                          Telegram: <span className="font-tabular">{g.settings.telegramChatId}</span>
                        </span>
                      ) : (
                        <span>Chưa gắn Group Telegram</span>
                      )}
                    </div>
                    {botInfoText && (
                      <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                        <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="font-tabular truncate">{botInfoText}</span>
                      </div>
                    )}
                  </div>

                  {botStatus?.decryptError && (
                    <div className="flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Lỗi giải mã Bot Token — cần nhập lại</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                  {!isThisLeader && (
                    <Button
                      size="middle"
                      type="primary"
                      ghost
                      icon={<LogIn className="w-3.5 h-3.5" />}
                      onClick={() => onOpenLoginForGroup(g)}
                      className="flex-1 min-w-[116px] whitespace-nowrap"
                    >
                      Đăng nhập
                    </Button>
                  )}
                  {isThisLeader && (
                    <Button
                      size="middle"
                      aria-label={`Sửa nhóm ${g.name}`}
                      icon={<Pencil className="w-3.5 h-3.5" />}
                      onClick={() => openEditModal(g)}
                      className="flex-1 min-w-[96px] whitespace-nowrap"
                    >
                      Sửa nhóm
                    </Button>
                  )}
                  {isGroupOneLeader && g.id !== 'group-1' && onResetGroupPassword && (
                    <Button
                      size="middle"
                      aria-label={`Đặt lại mật khẩu ${g.name}`}
                      icon={<KeyRound className="w-3.5 h-3.5" />}
                      onClick={() => setResetPwdTargetGroup(g)}
                      className="flex-1 min-w-[116px] whitespace-nowrap"
                    >
                      Đặt lại MK
                    </Button>
                  )}
                  {groups.length > 1 && isThisLeader && (
                    <Popconfirm
                      title={`Xóa ${g.name}?`}
                      description="Toàn bộ thành viên, offer và lịch sử của nhóm này sẽ bị xóa."
                      okText="Xóa"
                      cancelText="Hủy"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => onDeleteGroup(g.id)}
                    >
                      <Button
                        size="middle"
                        danger
                        aria-label={`Xóa nhóm ${g.name}`}
                        icon={<Trash2 className="w-3.5 h-3.5" />}
                      />
                    </Popconfirm>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {showFullGroupTable && (
        <section
          className={`cap-card p-4 ${
            mobileGroupsLayout === 'table' ? 'block' : 'hidden md:block'
          }`}
        >
          <Table
            dataSource={groups}
            columns={columns}
            rowKey="id"
            tableLayout="fixed"
            pagination={false}
            size="middle"
            scroll={{ x: 846 }}
          />
        </section>
      )}

      <GroupEditorModal
        open={modalOpen}
        editingGroup={editingGroup}
        groups={groups}
        authSession={authSession}
        serverAuthGroupId={serverAuthGroupId}
        telegramConfigured={telegramConfigured}
        telegramStatusByGroup={telegramStatusByGroup}
        onClose={closeEditorModal}
        onCreateGroup={onCreateGroup}
        onUpdateGroup={onUpdateGroup}
        onTestTelegram={onTestTelegram}
        onDeleteTelegramBotToken={onDeleteTelegramBotToken}
        onReauthenticateTelegram={onReauthenticateTelegram}
        onNotify={onNotify}
      />

      <ResetGroupPasswordModal
        open={Boolean(resetPwdTargetGroup)}
        targetGroup={resetPwdTargetGroup}
        onClose={() => setResetPwdTargetGroup(null)}
        onSubmit={onResetGroupPassword}
      />
    </div>
  );
}

export default memo(GroupsView);
