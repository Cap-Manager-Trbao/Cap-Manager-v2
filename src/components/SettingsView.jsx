import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, InputNumber, Popconfirm, Select, Switch } from 'antd';
import { RotateCcw, Download, KeyRound, Send, Bell, Save, Bot, Trash2, Link2, Clock, Copy, RefreshCw, ShieldAlert, Smartphone, CheckCircle2 } from 'lucide-react';
import {
  DEFAULT_PUBLIC_APP_URL,
  getDefaultBotLabel,
  isPrivateAiStudioUrl,
  isValidTelegramChatId,
  normalizeTimeHHMM,
  sanitizePublicAppUrl,
  splitTimeHHMM,
} from '../utils/telegramMessages.js';
import { formatIsoToDdMmYyyy } from '../utils/storage.js';
import { isValidTelegramBotToken, normalizeGroupEnvKey } from '../utils/telegramBotConfig.js';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { PWAInstallButton } from './PWAInstallButton.jsx';
import TelegramMessageCustomizer from './TelegramMessageCustomizer.jsx';

const HOUR_24_OPTIONS = Array.from({ length: 24 }, (_, idx) => {
  const val = String(idx).padStart(2, '0');
  return { value: val, label: `${val}h` };
});

const MINUTE_60_OPTIONS = Array.from({ length: 60 }, (_, idx) => {
  const val = String(idx).padStart(2, '0');
  return { value: val, label: val };
});

function toMinutesOfDay(hhmm) {
  const clean = normalizeTimeHHMM(hhmm);
  if (!clean) return null;
  const [h, m] = clean.split(':').map(Number);
  return h * 60 + m;
}

export default function SettingsView({
  activeGroup,
  canEdit,
  telegramSessionActive = false,
  onOpenLogin,
  onReauthenticateTelegram,
  settings,
  telegramStatus = {
    checked: false,
    configured: false,
    source: 'none',
    botUsername: '',
    tokenMasked: '',
    decryptError: false,
    encryptionEnvConfigured: false,
    encryptionKeySource: 'none',
    encryptionKeyFingerprint: '',
    cronSecretConfigured: false,
    serverDateVN: '',
    serverTimeVN: '',
    schedulerState: null,
  },
  onUpdateSettings,
  onSaveTelegramBotToken,
  onDeleteTelegramBotToken,
  onTestTelegram,
  onRunCronCheck,
  onResetDefaults,
  onExportBackupJson,
  onNotify,
  publicShareBaseUrl = '',
}) {
  const [chatIdDraft, setChatIdDraft] = useState(settings.telegramChatId || '');
  const [publicUrlDraft, setPublicUrlDraft] = useState(
    settings.publicAppUrl || DEFAULT_PUBLIC_APP_URL
  );
  const [botTokenDraft, setBotTokenDraft] = useState('');
  const [editingBotTokenField, setEditingBotTokenField] = useState(false);
  const [nudgeHourDraft, setNudgeHourDraft] = useState(
    () => splitTimeHHMM(settings.telegramDeadlineReminderTime).hour
  );
  const [nudgeMinDraft, setNudgeMinDraft] = useState(
    () => splitTimeHHMM(settings.telegramDeadlineReminderTime).minute
  );
  const [summaryHourDraft, setSummaryHourDraft] = useState(
    () => splitTimeHHMM(settings.telegramDailySummaryTime).hour
  );
  const [summaryMinDraft, setSummaryMinDraft] = useState(
    () => splitTimeHHMM(settings.telegramDailySummaryTime).minute
  );
  const botTokenInputRef = useRef(null);
  const [savingScheduleField, setSavingScheduleField] = useState('');
  const [savingBotToken, setSavingBotToken] = useState(false);
  const [deletingBotToken, setDeletingBotToken] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [runningCronCheck, setRunningCronCheck] = useState(false);
  const { isInstalled: isPwaInstalled } = usePWAInstall();

  useEffect(() => {
    setChatIdDraft(settings.telegramChatId || '');
    setPublicUrlDraft(settings.publicAppUrl || DEFAULT_PUBLIC_APP_URL);
    setBotTokenDraft('');
    setEditingBotTokenField(false);
  }, [activeGroup?.id, settings.telegramChatId, settings.publicAppUrl]);

  useEffect(() => {
    const nudgeParts = splitTimeHHMM(settings.telegramDeadlineReminderTime);
    setNudgeHourDraft(nudgeParts.hour);
    setNudgeMinDraft(nudgeParts.minute);
    const summaryParts = splitTimeHHMM(settings.telegramDailySummaryTime);
    setSummaryHourDraft(summaryParts.hour);
    setSummaryMinDraft(summaryParts.minute);
  }, [activeGroup?.id, settings.telegramDeadlineReminderTime, settings.telegramDailySummaryTime]);

  const botLabel = getDefaultBotLabel(activeGroup?.id);
  const trimmedChatId = String(chatIdDraft || '').trim();
  const isChatIdValid = isValidTelegramChatId(trimmedChatId, { allowEmpty: true });
  const isChatIdDirty = trimmedChatId !== String(settings.telegramChatId || '').trim();

  const savedPublicUrl = String(settings.publicAppUrl || DEFAULT_PUBLIC_APP_URL).trim();
  const trimmedPublicUrl = String(publicUrlDraft || '').trim();
  const sanitizedPublicUrl = sanitizePublicAppUrl(trimmedPublicUrl);
  const isPublicUrlValid =
    !trimmedPublicUrl || (Boolean(sanitizedPublicUrl) && !isPrivateAiStudioUrl(trimmedPublicUrl));
  const isPublicUrlDirty =
    (trimmedPublicUrl ? sanitizedPublicUrl : DEFAULT_PUBLIC_APP_URL) !== savedPublicUrl;

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const isOpenedFromPrivatePreview = isPrivateAiStudioUrl(currentOrigin);
  const canUseCurrentOrigin =
    Boolean(currentOrigin) &&
    !isOpenedFromPrivatePreview &&
    !/^https?:\/\/localhost(?::\d+)?$/i.test(currentOrigin);

  const trimmedBotToken = String(botTokenDraft || '').trim();
  const isBotTokenValid = isValidTelegramBotToken(trimmedBotToken, { allowEmpty: true });

  const handleSavePublicUrl = async (overrideUrl = undefined) => {
    if (!canEdit) return;
    const rawVal = typeof overrideUrl === 'string' ? overrideUrl.trim() : trimmedPublicUrl;
    if (!rawVal) {
      await onUpdateSettings({ ...settings, publicAppUrl: DEFAULT_PUBLIC_APP_URL });
      setPublicUrlDraft(DEFAULT_PUBLIC_APP_URL);
      onNotify?.(
        'success',
        `Đã đặt lại link web công khai về mặc định (${DEFAULT_PUBLIC_APP_URL}).`
      );
      return;
    }
    if (/aistudio\.google\.com/i.test(rawVal)) {
      onNotify?.(
        'error',
        `Không thể dùng link aistudio.google.com vì chỉ chủ tài khoản mới mở được (lỗi 403). Hãy dán link Render (mặc định: ${DEFAULT_PUBLIC_APP_URL}).`
      );
      return;
    }
    const clean = sanitizePublicAppUrl(rawVal);
    if (!clean) {
      onNotify?.(
        'error',
        `Link web chưa hợp lệ. Hãy nhập đầy đủ https://... (mặc định: ${DEFAULT_PUBLIC_APP_URL}).`
      );
      return;
    }
    await onUpdateSettings({ ...settings, publicAppUrl: clean });
    setPublicUrlDraft(clean);
    onNotify?.(
      'success',
      isPrivateAiStudioUrl(rawVal)
        ? `Đã tự chuyển link riêng tư sang link Shared (${clean}) và lưu cho ${activeGroup?.name || 'nhóm'}.`
        : `Đã lưu link web công khai (${clean}) cho ${activeGroup?.name || 'nhóm'}.`
    );
  };

  const handleSaveChatId = async () => {
    if (!canEdit) return;
    if (!isValidTelegramChatId(trimmedChatId, { allowEmpty: true })) {
      onNotify?.('error', 'Telegram Group Chat ID không hợp lệ (ví dụ: -1001234567890).');
      return;
    }
    await onUpdateSettings({ ...settings, telegramChatId: trimmedChatId });
    onNotify?.('success', `Đã lưu Telegram Group Chat ID cho ${activeGroup?.name || 'nhóm'}.`);
  };

  const handleSaveBotToken = async () => {
    if (!canEdit || !activeGroup?.id || !onSaveTelegramBotToken) return;
    if (!isValidTelegramBotToken(trimmedBotToken)) {
      onNotify?.('error', 'Bot Token không hợp lệ. Token từ @BotFather có dạng 123456789:AAH...');
      return;
    }
    setSavingBotToken(true);
    try {
      const res = await onSaveTelegramBotToken(activeGroup.id, trimmedBotToken);
      if (res?.ok) {
        setBotTokenDraft('');
        setEditingBotTokenField(false);
      }
    } finally {
      setSavingBotToken(false);
    }
  };

  const handleDeleteBotToken = async () => {
    if (!canEdit || !activeGroup?.id || !onDeleteTelegramBotToken) return;
    setDeletingBotToken(true);
    try {
      await onDeleteTelegramBotToken(activeGroup.id);
    } finally {
      setDeletingBotToken(false);
    }
  };

  const handleTestClick = async () => {
    if (!activeGroup?.id || !onTestTelegram) return;
    if (!isValidTelegramChatId(trimmedChatId)) {
      onNotify?.('error', 'Vui lòng nhập Telegram Group Chat ID hợp lệ (ví dụ: -1001234567890).');
      return;
    }
    if (trimmedBotToken && !isValidTelegramBotToken(trimmedBotToken)) {
      onNotify?.('error', 'Bot Token vừa nhập chưa đúng định dạng @BotFather (vd: 123456789:AAH...).');
      return;
    }
    setTestingTelegram(true);
    try {
      await onTestTelegram(activeGroup.id, trimmedChatId, { botToken: trimmedBotToken });
    } finally {
      setTestingTelegram(false);
    }
  };

  const handleOpenBotTokenEditor = () => {
    setBotTokenDraft('');
    setEditingBotTokenField(true);
    setTimeout(() => {
      const target = botTokenInputRef.current;
      if (target?.focus) {
        target.focus();
      } else {
        document.getElementById('settings-telegram-bot-token')?.focus();
      }
    }, 50);
  };

  const cronBaseUrl = (sanitizePublicAppUrl(publicShareBaseUrl) || DEFAULT_PUBLIC_APP_URL).replace(
    /\/+$/,
    ''
  );
  const cronEndpointUrl = telegramStatus.cronSecretConfigured
    ? `${cronBaseUrl}/api/telegram/cron?secret=CRON_SECRET_CUA_BAN`
    : `${cronBaseUrl}/api/telegram/cron`;

  const handleCopyCronUrl = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(cronEndpointUrl);
        onNotify?.('success', 'Đã sao chép link Cron giữ thức máy chủ.');
        return;
      }
    } catch {
      // fall through
    }
    onNotify?.('info', `Link Cron: ${cronEndpointUrl}`);
  };

  const handleManualCronCheck = async () => {
    if (!canEdit || !onRunCronCheck) return;
    setRunningCronCheck(true);
    try {
      await onRunCronCheck();
    } finally {
      setRunningCronCheck(false);
    }
  };

  const savedNudgeTime = normalizeTimeHHMM(settings.telegramDeadlineReminderTime);
  const draftNudgeTime =
    nudgeHourDraft && nudgeMinDraft ? normalizeTimeHHMM(`${nudgeHourDraft}:${nudgeMinDraft}`) : '';
  const isNudgeDirty = draftNudgeTime !== savedNudgeTime;

  const savedSummaryTime = normalizeTimeHHMM(settings.telegramDailySummaryTime);
  const draftSummaryTime =
    summaryHourDraft && summaryMinDraft
      ? normalizeTimeHHMM(`${summaryHourDraft}:${summaryMinDraft}`)
      : '';
  const isSummaryDirty = draftSummaryTime !== savedSummaryTime;

  const handleSaveScheduleTime = async (fieldKey, targetValue, label) => {
    if (!canEdit) return;
    const clean = targetValue ? normalizeTimeHHMM(targetValue) : '';
    if (targetValue && !clean) {
      onNotify?.('error', 'Vui lòng chọn đầy đủ cả Giờ (00–23) và Phút (00–59).');
      return;
    }
    setSavingScheduleField(fieldKey);
    try {
      const ok = await onUpdateSettings({ ...settings, [fieldKey]: clean });
      if (ok) {
        if (clean) {
          onNotify?.('success', `Đã lưu lịch ${label} lúc ${clean} (giờ VN).`);
        } else {
          onNotify?.('info', `Đã tắt lịch ${label} tự động.`);
        }
      }
    } finally {
      setSavingScheduleField('');
    }
  };

  const renderScheduleStatusHint = ({
    savedTime,
    draftTime,
    isDirty,
    lastSentDate,
    lastSentTargetTime,
    lastSentAt,
    emptyHint,
  }) => {
    if (isDirty) {
      return (
        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
          {draftTime
            ? `Chưa lưu (${draftTime} VN) — bấm "Lưu giờ" để áp dụng.`
            : 'Chưa chọn đủ giờ và phút (hoặc bấm "Tắt" để xóa lịch).'}
        </span>
      );
    }
    if (!savedTime) {
      return <span className="text-[11px] text-slate-500 dark:text-slate-400">{emptyHint}</span>;
    }
    const srvDate = telegramStatus.serverDateVN || '';
    const srvTime = telegramStatus.serverTimeVN || '';
    const alreadyHandledToday =
      Boolean(srvDate) &&
      lastSentDate === srvDate &&
      (!lastSentTargetTime || lastSentTargetTime === savedTime);

    if (alreadyHandledToday) {
      return (
        <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
          Đã lưu <strong>{savedTime} VN</strong> · Hôm nay đã xử lý lúc {lastSentAt || `${savedTime} VN`}.
        </span>
      );
    }

    const savedMins = toMinutesOfDay(savedTime);
    const srvMins = toMinutesOfDay(srvTime);
    if (savedMins !== null && srvMins !== null && srvMins > savedMins + 60) {
      return (
        <span className="text-[11px] text-slate-600 dark:text-slate-300">
          Đã lưu <strong>{savedTime} VN</strong> · Đã qua khung giờ hôm nay ({srvTime} VN), sẽ tự gửi lúc {savedTime} ngày mai.
        </span>
      );
    }
    if (savedMins !== null && srvMins !== null && srvMins >= savedMins) {
      return (
        <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
          Đã lưu <strong>{savedTime} VN</strong> · Đang đến khung giờ gửi hôm nay ({srvTime} VN), hệ thống sẽ tự gửi ở lượt quét tiếp theo.
        </span>
      );
    }

    return (
      <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
        Đã lưu <strong>{savedTime} VN</strong> · Hẹn tự gửi hôm nay lúc {savedTime} (giờ VN).
      </span>
    );
  };

  const renderBotStatusLabel = () => {
    if (telegramStatus.source === 'custom') {
      const handle = telegramStatus.botUsername ? `@${telegramStatus.botUsername}` : 'Bot riêng';
      return (
        <span className="text-emerald-700 dark:text-emerald-400">
          Bot riêng nhóm: {handle} {telegramStatus.tokenMasked ? `(${telegramStatus.tokenMasked})` : ''}
        </span>
      );
    }
    if (telegramStatus.source === 'env_group') {
      return (
        <span className="text-emerald-700 dark:text-emerald-400">
          Bot riêng từ Secrets máy chủ {telegramStatus.tokenMasked ? `(${telegramStatus.tokenMasked})` : ''}
        </span>
      );
    }
    if (telegramStatus.source === 'env_default' || telegramStatus.configured) {
      return <span className="text-emerald-700 dark:text-emerald-400">Đang dùng Bot mặc định máy chủ</span>;
    }
    return <span className="text-amber-700 dark:text-amber-400">Chưa gắn Bot Token cho nhóm này</span>;
  };

  const envVarHint = activeGroup?.id
    ? `TELEGRAM_BOT_TOKEN_${normalizeGroupEnvKey(activeGroup.id)}`
    : 'TELEGRAM_BOT_TOKEN_GROUP_1';

  return (
    <div className="flex flex-col gap-5">
      {!canEdit && (
        <Alert
          type="info"
          showIcon
          title={`Chỉ xem cài đặt – ${activeGroup?.name}`}
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>Đăng nhập tài khoản Leader của {activeGroup?.name} để thay đổi cấu hình thuật toán, thông báo Telegram hoặc khôi phục dữ liệu nhóm.</span>
              <Button size="small" type="primary" icon={<KeyRound className="w-3.5 h-3.5" />} onClick={onOpenLogin}>
                Đăng nhập Leader
              </Button>
            </div>
          }
        />
      )}

      {/* Telegram Group Notification Settings Card */}
      <section className="cap-card p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0 flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
              Thông báo Telegram nhóm ({activeGroup?.name})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-0">
              Mỗi nhóm có thể gắn Bot Telegram riêng (từ @BotFather) và Group Chat ID riêng. {botLabel} gửi thẳng vào nhóm chat chung, không cần kết nối từng thành viên.
            </p>
          </div>
          <div className="text-xs font-medium">{renderBotStatusLabel()}</div>
        </div>

        {canEdit && telegramStatus.decryptError && (
          <Alert
            type="warning"
            showIcon
            icon={<ShieldAlert className="w-4 h-4 mt-0.5" />}
            title="Lỗi giải mã Bot Token riêng của nhóm — cần đồng bộ khóa hoặc nhập lại"
            description={
              <div className="flex flex-col gap-2 text-xs">
                <span>
                  Khóa mã hóa giữa các môi trường (Render &amp; AI Studio) đang khác nhau hoặc đã đổi nên máy chủ hiện tại không giải mã được Bot Token lưu trước đó. Hãy đặt biến{' '}
                  <code className="font-mono text-slate-800 dark:text-slate-100">TELEGRAM_ENCRYPTION_KEY</code> giống nhau giữa Render và AI Studio Secrets, hoặc nhập lại Bot Token mới ngay bên dưới.
                </span>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {telegramStatus.encryptionKeyFingerprint && (
                    <span className="font-tabular text-[11px] text-amber-900 dark:text-amber-300">
                      Mã nhận diện khóa máy chủ hiện tại:{' '}
                      <strong>#{telegramStatus.encryptionKeyFingerprint}</strong> (
                      {telegramStatus.encryptionKeySource === 'dedicated'
                        ? 'TELEGRAM_ENCRYPTION_KEY'
                        : 'SESSION_SECRET'}
                      )
                    </span>
                  )}
                  <Button
                    size="small"
                    type="primary"
                    onClick={handleOpenBotTokenEditor}
                    className="w-44 shrink-0"
                  >
                    Nhập lại Bot Token ngay
                  </Button>
                </div>
              </div>
            }
          />
        )}

        {canEdit && settings.telegramEnabled && (!trimmedChatId || !telegramStatus.configured) && (
          <Alert
            type="warning"
            showIcon
            title="Chưa thể gửi thông báo Telegram cho nhóm này"
            description={
              !telegramStatus.configured
                ? 'Nhóm đang bật Telegram nhưng chưa gắn Bot Token hợp lệ (Bot riêng nhóm hoặc Bot mặc định máy chủ).'
                : 'Nhóm đang bật Telegram nhưng chưa nhập Telegram Group Chat ID. Vui lòng nhập Chat ID bên dưới và bấm "Lưu Chat ID".'
            }
          />
        )}

        {canEdit && !telegramSessionActive && (
          <Alert
            type="warning"
            showIcon
            title="Phiên xác thực gửi Telegram trên máy chủ chưa kích hoạt"
            description={
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  Sau khi tải lại trang hoặc khởi động lại máy chủ, hãy xác nhận lại mật khẩu Leader (hoặc bấm &quot;Gửi thử tin nhắn&quot;) để kích hoạt phiên gửi Telegram.
                </span>
                <Button
                  size="small"
                  type="primary"
                  icon={<KeyRound className="w-3.5 h-3.5" />}
                  onClick={() => onReauthenticateTelegram?.()}
                >
                  Xác nhận mật khẩu Leader
                </Button>
              </div>
            }
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <div className="flex flex-col gap-3.5 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Bật gửi thông báo về Group Telegram
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Tự động chụp gửi ảnh bảng chia CAP khi bấm &quot;Lưu bảng chia CAP&quot;
                </div>
              </div>
              <Switch
                disabled={!canEdit}
                checked={Boolean(settings.telegramEnabled)}
                aria-label="Bật gửi thông báo về Group Telegram"
                onChange={(checked) =>
                  onUpdateSettings({ ...settings, telegramEnabled: checked })
                }
              />
            </div>

            <div className="flex flex-col gap-1.5 border-t border-slate-200/80 dark:border-slate-700/80 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="settings-telegram-bot-token"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5"
                >
                  <Bot className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                  Bot Token riêng của {activeGroup?.name} (từ @BotFather)
                </label>
                {telegramStatus.source === 'custom' && canEdit && (
                  <Popconfirm
                    title="Xóa Bot Token riêng của nhóm này?"
                    description="Nhóm sẽ chuyển về dùng Bot mặc định của máy chủ (nếu có)."
                    okText="Xóa"
                    cancelText="Hủy"
                    okButtonProps={{ danger: true }}
                    onConfirm={handleDeleteBotToken}
                  >
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                      loading={deletingBotToken}
                    >
                      Xóa Bot riêng
                    </Button>
                  </Popconfirm>
                )}
              </div>

              {!editingBotTokenField ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <span className="text-xs text-slate-600 dark:text-slate-300 font-tabular">
                    {telegramStatus.source === 'custom'
                      ? `Đã lưu ${telegramStatus.botUsername ? `@${telegramStatus.botUsername}` : 'Bot riêng'} (${telegramStatus.tokenMasked || '••••'})`
                      : 'Chưa gắn Bot Token riêng cho nhóm này'}
                  </span>
                  {canEdit && (
                    <Button
                      size="small"
                      className="w-40 shrink-0 justify-center"
                      onClick={() => {
                        setBotTokenDraft('');
                        setEditingBotTokenField(true);
                      }}
                    >
                      {telegramStatus.source === 'custom' ? 'Đổi Bot Token' : 'Gắn Bot Token riêng'}
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-start gap-2">
                  <Input.TextArea
                    ref={botTokenInputRef}
                    id="settings-telegram-bot-token"
                    autoSize={{ minRows: 1, maxRows: 2 }}
                    disabled={!canEdit}
                    value={botTokenDraft}
                    onChange={(e) =>
                      setBotTokenDraft(String(e.target.value || '').replace(/[\r\n]+/g, ''))
                    }
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={
                      telegramStatus.source === 'custom'
                        ? `Dán token mới từ @BotFather để thay ${telegramStatus.tokenMasked || 'token riêng'}`
                        : 'Dán token từ @BotFather (vd: 123456789:AAH...)'
                    }
                    status={!isBotTokenValid ? 'error' : ''}
                    className="w-full sm:flex-1 sm:min-w-[200px] font-tabular"
                  />
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full sm:shrink-0">
                      <Button
                        icon={<Save className="w-3.5 h-3.5" />}
                        loading={savingBotToken}
                        disabled={!trimmedBotToken || !isBotTokenValid}
                        onClick={handleSaveBotToken}
                        className="w-36 shrink-0"
                      >
                        Lưu Bot Token
                      </Button>
                      <Button
                        className="w-24 shrink-0"
                        onClick={() => {
                          setBotTokenDraft('');
                          setEditingBotTokenField(false);
                        }}
                      >
                        Hủy
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {editingBotTokenField && !isBotTokenValid ? (
                <span className="text-xs text-red-600 dark:text-red-400">
                  Bot Token chưa đúng định dạng @BotFather (gồm mã số bot, dấu hai chấm và chuỗi ký tự, vd: 123456789:AAH...).
                </span>
              ) : (
                <div className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    Token chỉ gửi lên máy chủ để xác minh &amp; mã hóa lưu trữ riêng cho nhóm này, không hiển thị lại ra trình duyệt. Hoặc đặt <code className="font-mono text-slate-700 dark:text-slate-200">{envVarHint}</code> trong Secrets.
                  </span>
                  {telegramStatus.encryptionKeyFingerprint && (
                    <span className="font-tabular">
                      Khóa mã hóa Bot đang dùng:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">
                        #{telegramStatus.encryptionKeyFingerprint}
                      </strong>{' '}
                      (
                      {telegramStatus.encryptionKeySource === 'dedicated'
                        ? 'TELEGRAM_ENCRYPTION_KEY riêng'
                        : 'SESSION_SECRET dự phòng — nên đặt TELEGRAM_ENCRYPTION_KEY giống nhau giữa Render & AI Studio'}
                      )
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5 border-t border-slate-200/80 dark:border-slate-700/80 pt-3">
              <label htmlFor="settings-telegram-chat-id" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Telegram Group Chat ID của {activeGroup?.name}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="settings-telegram-chat-id"
                  disabled={!canEdit}
                  value={chatIdDraft}
                  onChange={(e) => setChatIdDraft(e.target.value)}
                  placeholder="Ví dụ: -1001234567890"
                  status={!isChatIdValid ? 'error' : ''}
                  className="w-full sm:flex-1 sm:min-w-[200px] font-tabular"
                />
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full lg:shrink-0">
                    <Button
                      icon={<Save className="w-3.5 h-3.5" />}
                      disabled={!isChatIdValid || !isChatIdDirty}
                      onClick={handleSaveChatId}
                      className="w-40 shrink-0"
                    >
                      Lưu Chat ID
                    </Button>
                    <Button
                      type="primary"
                      ghost
                      icon={<Send className="w-3.5 h-3.5" />}
                      loading={testingTelegram}
                      disabled={!trimmedChatId || !isChatIdValid || !isBotTokenValid}
                      onClick={handleTestClick}
                      className="w-40 shrink-0"
                    >
                      Gửi thử tin nhắn
                    </Button>
                  </div>
                )}
              </div>
              {!isChatIdValid ? (
                <span className="text-xs text-red-600 dark:text-red-400">
                  Chat ID nhóm Telegram cần là dãy số (vd: -1001234567890) hoặc @username nhóm công khai.
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Mẹo lấy Chat ID: Thêm Bot riêng của nhóm vào Group Telegram cùng @userinfobot hoặc @RawDataBot để xem ID nhóm (thường có dấu trừ phía trước).
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
            <div className="flex flex-col gap-2.5">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                Thông báo Telegram tự động của {botLabel}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
                <div>• <strong>Khi bấm &quot;Lưu bảng chia CAP&quot;:</strong> {botLabel} chụp gửi ảnh bảng chia CAP kèm tổng điểm và link mở nhanh.</div>
                <div>• <strong>Khi chỉnh sửa &amp; lưu lại:</strong> Gửi ảnh bảng mới nhất và tự ghi chú đúng ô thay đổi.</div>
                <div>• <strong>Nhắc tiến độ &amp; tổng kết ngày:</strong> Tự động gửi theo hai khung giờ tùy chỉnh bên dưới (nếu có đặt giờ).</div>
              </div>
            </div>
            <div className="text-xs rounded-md bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700 px-3 py-2 text-slate-600 dark:text-slate-300">
              {!settings.telegramEnabled ? (
                <span>Đang tắt gửi thông báo Telegram chung.</span>
              ) : !trimmedChatId ? (
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  Chưa có Group Chat ID nên chưa thể gửi thông báo vào nhóm.
                </span>
              ) : !telegramStatus.configured ? (
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  Chưa gắn Bot Token hợp lệ cho nhóm này.
                </span>
              ) : (
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  Đã sẵn sàng gửi thông báo chia CAP cho {activeGroup?.name || 'nhóm'}.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Public Share Link Configuration (prevents 403 when sharing from AI Studio Dev Preview) */}
        <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="settings-public-app-url"
              className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
            >
              <Link2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
              Link web công khai gửi cho thành viên (Render / Shared URL — tránh lỗi 403)
            </label>
            {publicShareBaseUrl && (
              <span className="text-[11px] font-tabular text-slate-500 dark:text-slate-400 truncate max-w-full">
                Link đang gắn vào tin nhắn: <strong className="text-slate-700 dark:text-slate-200">{publicShareBaseUrl}</strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="settings-public-app-url"
              disabled={!canEdit}
              value={publicUrlDraft}
              onChange={(e) => setPublicUrlDraft(e.target.value)}
              placeholder={DEFAULT_PUBLIC_APP_URL}
              status={trimmedPublicUrl && !sanitizedPublicUrl ? 'error' : ''}
              className="w-full sm:flex-1 sm:min-w-[240px]"
            />
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full lg:shrink-0">
                <Button
                  icon={<Save className="w-3.5 h-3.5" />}
                  disabled={Boolean(trimmedPublicUrl && !sanitizedPublicUrl) || !isPublicUrlDirty}
                  onClick={() => handleSavePublicUrl()}
                  className="w-40 shrink-0"
                >
                  Lưu link web
                </Button>
                {savedPublicUrl !== DEFAULT_PUBLIC_APP_URL && (
                  <Button
                    className="w-40 shrink-0"
                    onClick={() => handleSavePublicUrl(DEFAULT_PUBLIC_APP_URL)}
                  >
                    Về mặc định
                  </Button>
                )}
                {canUseCurrentOrigin && currentOrigin !== savedPublicUrl && (
                  <Button
                    className="w-40 shrink-0"
                    onClick={() => handleSavePublicUrl(currentOrigin)}
                  >
                    Dùng link đang mở
                  </Button>
                )}
              </div>
            )}
          </div>
          {trimmedPublicUrl && !sanitizedPublicUrl ? (
            <span className="text-xs text-red-600 dark:text-red-400">
              Vui lòng nhập đường dẫn hợp lệ bắt đầu bằng https:// (không dùng link aistudio.google.com).
            </span>
          ) : !isPublicUrlValid ? (
            <span className="text-xs text-amber-700 dark:text-amber-400">
              Link ais-dev-... chỉ mở được bằng tài khoản chủ app — khi lưu hệ thống sẽ tự chuyển sang ais-pre-... (mặc định dùng {DEFAULT_PUBLIC_APP_URL}).
            </span>
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Mặc định dùng <code className="font-mono text-slate-700 dark:text-slate-200">{DEFAULT_PUBLIC_APP_URL}</code> cho mọi tin nhắn Telegram và nút Copy link xem CAP. Để trống rồi bấm Lưu để khôi phục mặc định.
            </span>
          )}
        </div>

        {/* Scheduled CAP Nudge & Daily Summary (Outbound-only, strict 24h VN time) */}
        <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80 dark:border-slate-700/80">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
              Hẹn giờ gửi tự động theo giờ Việt Nam (định dạng 24h)
            </div>
            {telegramStatus.serverTimeVN && (
              <span className="text-[11px] font-tabular text-slate-600 dark:text-slate-300">
                Giờ VN máy chủ hiện tại:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {telegramStatus.serverTimeVN}
                </strong>
                {telegramStatus.serverDateVN
                  ? ` (${formatIsoToDdMmYyyy(telegramStatus.serverDateVN)})`
                  : ''}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-tg-deadline-hour"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Nhắc CAP chưa xong lúc (VN · 24h)
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <Select
                  id="settings-tg-deadline-hour"
                  aria-label="Giờ nhắc CAP chưa xong (VN)"
                  size="small"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Giờ"
                  disabled={!canEdit}
                  value={nudgeHourDraft || undefined}
                  options={HOUR_24_OPTIONS}
                  onChange={(val) => {
                    setNudgeHourDraft(val || '');
                    if (val && !nudgeMinDraft) {
                      setNudgeMinDraft('00');
                    }
                  }}
                  className="w-[74px] font-tabular"
                />
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">:</span>
                <Select
                  id="settings-tg-deadline-minute"
                  aria-label="Phút nhắc CAP chưa xong (VN)"
                  size="small"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Phút"
                  disabled={!canEdit}
                  value={nudgeMinDraft || undefined}
                  options={MINUTE_60_OPTIONS}
                  onChange={(val) => setNudgeMinDraft(val || '')}
                  className="w-[70px] font-tabular"
                />
                {canEdit && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="small"
                      type={isNudgeDirty && draftNudgeTime ? 'primary' : 'default'}
                      icon={<Save className="w-3.5 h-3.5" />}
                      loading={savingScheduleField === 'telegramDeadlineReminderTime'}
                      disabled={!draftNudgeTime || !isNudgeDirty}
                      className="w-24 shrink-0"
                      onClick={() =>
                        handleSaveScheduleTime(
                          'telegramDeadlineReminderTime',
                          draftNudgeTime,
                          'nhắc CAP chưa xong'
                        )
                      }
                    >
                      Lưu giờ
                    </Button>
                    {(savedNudgeTime || nudgeHourDraft || nudgeMinDraft) && (
                      <Button
                        size="small"
                        className="w-24 shrink-0"
                        loading={savingScheduleField === 'telegramDeadlineReminderTime'}
                        onClick={() => {
                          setNudgeHourDraft('');
                          setNudgeMinDraft('');
                          if (savedNudgeTime) {
                            void handleSaveScheduleTime(
                              'telegramDeadlineReminderTime',
                              '',
                              'nhắc CAP chưa xong'
                            );
                          }
                        }}
                      >
                        Tắt
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {renderScheduleStatusHint({
                savedTime: savedNudgeTime,
                draftTime: draftNudgeTime,
                isDirty: isNudgeDirty,
                lastSentDate: telegramStatus.schedulerState?.lastCutoffNudgeDate || '',
                lastSentTargetTime: telegramStatus.schedulerState?.lastCutoffNudgeTargetTime || '',
                lastSentAt: telegramStatus.schedulerState?.lastCutoffNudgeSentAt || '',
                emptyHint: 'Để tắt nếu không tự động nhắc trước giờ chốt.',
              })}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-tg-summary-hour"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Tổng kết cuối ngày lúc (VN · 24h)
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <Select
                  id="settings-tg-summary-hour"
                  aria-label="Giờ tổng kết cuối ngày (VN)"
                  size="small"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Giờ"
                  disabled={!canEdit}
                  value={summaryHourDraft || undefined}
                  options={HOUR_24_OPTIONS}
                  onChange={(val) => {
                    setSummaryHourDraft(val || '');
                    if (val && !summaryMinDraft) {
                      setSummaryMinDraft('00');
                    }
                  }}
                  className="w-[74px] font-tabular"
                />
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">:</span>
                <Select
                  id="settings-tg-summary-minute"
                  aria-label="Phút tổng kết cuối ngày (VN)"
                  size="small"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Phút"
                  disabled={!canEdit}
                  value={summaryMinDraft || undefined}
                  options={MINUTE_60_OPTIONS}
                  onChange={(val) => setSummaryMinDraft(val || '')}
                  className="w-[70px] font-tabular"
                />
                {canEdit && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="small"
                      type={isSummaryDirty && draftSummaryTime ? 'primary' : 'default'}
                      icon={<Save className="w-3.5 h-3.5" />}
                      loading={savingScheduleField === 'telegramDailySummaryTime'}
                      disabled={!draftSummaryTime || !isSummaryDirty}
                      className="w-24 shrink-0"
                      onClick={() =>
                        handleSaveScheduleTime(
                          'telegramDailySummaryTime',
                          draftSummaryTime,
                          'tổng kết cuối ngày'
                        )
                      }
                    >
                      Lưu giờ
                    </Button>
                    {(savedSummaryTime || summaryHourDraft || summaryMinDraft) && (
                      <Button
                        size="small"
                        className="w-24 shrink-0"
                        loading={savingScheduleField === 'telegramDailySummaryTime'}
                        onClick={() => {
                          setSummaryHourDraft('');
                          setSummaryMinDraft('');
                          if (savedSummaryTime) {
                            void handleSaveScheduleTime(
                              'telegramDailySummaryTime',
                              '',
                              'tổng kết cuối ngày'
                            );
                          }
                        }}
                      >
                        Tắt
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {renderScheduleStatusHint({
                savedTime: savedSummaryTime,
                draftTime: draftSummaryTime,
                isDirty: isSummaryDirty,
                lastSentDate: telegramStatus.schedulerState?.lastDailySummaryDate || '',
                lastSentTargetTime: telegramStatus.schedulerState?.lastDailySummaryTargetTime || '',
                lastSentAt: telegramStatus.schedulerState?.lastDailySummarySentAt || '',
                emptyHint: 'Tự gửi tỷ lệ hoàn thành & lịch ca ngày mai.',
              })}
            </div>
          </div>

          <div className="mt-1 pt-3 border-t border-slate-200/80 dark:border-slate-700/80 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Chống ngủ server &amp; Hẹn giờ tự động (Cron cho Render Free)
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {telegramStatus.cronSecretConfigured
                  ? 'Đang bật CRON_SECRET bảo vệ endpoint'
                  : 'Mẹo: có thể thêm CRON_SECRET trong Secrets máy chủ'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                readOnly
                aria-label="Đường dẫn Cron giữ thức máy chủ"
                value={cronEndpointUrl}
                className="w-full sm:flex-1 sm:min-w-[240px] font-mono text-xs"
              />
              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full lg:shrink-0">
                <Button
                  icon={<Copy className="w-3.5 h-3.5" />}
                  onClick={handleCopyCronUrl}
                  className="w-44 shrink-0"
                >
                  Copy link Cron
                </Button>
                {canEdit && onRunCronCheck && (
                  <Button
                    type="primary"
                    ghost
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    loading={runningCronCheck}
                    onClick={handleManualCronCheck}
                    className="w-44 shrink-0"
                  >
                    Kiểm tra lịch gửi ngay
                  </Button>
                )}
              </div>
            </div>

            <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
              <div>1. Gói Render Free sẽ tự ngủ sau 15 phút không có truy cập, khiến lịch gửi Telegram bị trễ hoặc lỡ giờ.</div>
              <div>2. Đăng ký miễn phí trên <strong>UptimeRobot</strong> hoặc <strong>cron-job.org</strong>, tạo job HTTP GET gọi link trên mỗi <strong>5–10 phút</strong> để giữ server luôn thức và quét lịch đúng giờ VN.</div>
              {telegramStatus.cronSecretConfigured && (
                <div>3. Thay chữ <code className="font-mono text-slate-800 dark:text-slate-100">CRON_SECRET_CUA_BAN</code> (hoặc gửi header <code className="font-mono text-slate-800 dark:text-slate-100">x-cron-secret</code>) bằng giá trị CRON_SECRET đã cài trên Render.</div>
              )}
            </div>
          </div>
        </div>

        <TelegramMessageCustomizer
          activeGroup={activeGroup}
          canEdit={canEdit}
          settings={settings}
          botUsername={telegramStatus.botUsername}
          onUpdateSettings={onUpdateSettings}
          onNotify={onNotify}
        />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Algorithm Settings Card */}
        <section className="cap-card p-5 flex flex-col gap-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Cấu hình thuật toán chia CAP ({activeGroup?.name})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-0">
              Tùy chỉnh trọng số ưu tiên, khớp ca làm và số vòng lặp tối ưu khi chạy &quot;TỰ ĐỘNG CHIA CAP&quot;.
            </p>
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Ưu tiên nhóm trưởng</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Nếu tổng điểm chia đều tuyệt đối thì bỏ qua ưu tiên; khi có ưu tiên chỉ hơn nhẹ tối đa 5–10 điểm</div>
              </div>
              <Select
                disabled={!canEdit}
                aria-label="Ưu tiên nhóm trưởng"
                value={settings.leaderPriority}
                onChange={(val) => onUpdateSettings({ ...settings, leaderPriority: val })}
                className="w-full sm:w-44 shrink-0"
                options={[
                  { value: 'normal', label: 'Bình thường' },
                  { value: 'low', label: 'Thấp' },
                  { value: 'medium', label: 'Vừa' },
                  { value: 'high', label: 'Cao' },
                ]}
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Chế độ thành viên mới</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Điều chỉnh tỷ lệ nhận CAP cho thành viên mới</div>
              </div>
              <Select
                disabled={!canEdit}
                aria-label="Chế độ thành viên mới"
                value={settings.newMemberMode}
                onChange={(val) => onUpdateSettings({ ...settings, newMemberMode: val })}
                className="w-full sm:w-44 shrink-0"
                options={[
                  { value: 'less', label: 'Ít hơn' },
                  { value: 'normal', label: 'Bình thường' },
                ]}
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Cân bằng CAP</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Ưu tiên đồng đều số lượng CAP giữa các thành viên</div>
              </div>
              <Select
                disabled={!canEdit}
                aria-label="Cân bằng CAP"
                value={settings.capBalanceLevel}
                onChange={(val) => onUpdateSettings({ ...settings, capBalanceLevel: val })}
                className="w-full sm:w-44 shrink-0"
                options={[
                  { value: 'high', label: 'Cao' },
                  { value: 'medium', label: 'Trung bình' },
                ]}
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Cân bằng điểm</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Ưu tiên giảm chênh lệch tổng điểm thưởng</div>
              </div>
              <Select
                disabled={!canEdit}
                aria-label="Cân bằng điểm"
                value={settings.pointBalanceLevel}
                onChange={(val) => onUpdateSettings({ ...settings, pointBalanceLevel: val })}
                className="w-full sm:w-44 shrink-0"
                options={[
                  { value: 'high', label: 'Cao' },
                  { value: 'medium', label: 'Trung bình' },
                ]}
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Số phương án tìm kiếm mỗi lần chia</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Chạy nhiều phương án và chọn phương án tối ưu nhất</div>
              </div>
              <InputNumber
                disabled={!canEdit}
                aria-label="Số phương án tìm kiếm mỗi lần chia"
                min={1}
                max={40}
                precision={0}
                value={settings.optimizationTrials || 15}
                onChange={(val) =>
                  onUpdateSettings({ ...settings, optimizationTrials: val || 15 })
                }
                className="w-full sm:w-44 shrink-0"
              />
            </div>

            <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Theo ca &amp; giờ CAP chung</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Cả ngày / 10h chia cả 3 ca (ưu tiên Ca 1 mai); mở 20h – CAP 23h chia Ca 2 &amp; Ca 3; mở 20h khác 23h chia Ca 3 &amp; Ca 1 mai</div>
              </div>
              <Switch
                disabled={!canEdit}
                checked={settings.useShiftMatching !== false}
                aria-label="Theo ca và giờ CAP chung"
                onChange={(checked) =>
                  onUpdateSettings({ ...settings, useShiftMatching: checked })
                }
                className="shrink-0"
              />
            </div>

            <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Bù lệch điểm ngày trước</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Ưu tiên bù nhẹ cho thành viên bị hụt điểm ở lần lưu lịch sử gần nhất</div>
              </div>
              <Switch
                disabled={!canEdit}
                aria-label="Bù lệch điểm ngày trước"
                checked={Boolean(settings.useRolloverFairness)}
                onChange={(checked) =>
                  onUpdateSettings({ ...settings, useRolloverFairness: checked })
                }
                className="shrink-0"
              />
            </div>
          </div>
        </section>

        {/* Data Management Card */}
        <section className="cap-card p-5 flex flex-col justify-between gap-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Quản lý dữ liệu &amp; Sao lưu
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-0">
              Dữ liệu tất cả các nhóm, ca làm, offer, lịch sử và tài khoản Leader được lưu trữ trên cơ sở dữ liệu đám mây (Firebase Firestore) và đồng bộ trực tiếp giữa các thiết bị.
            </p>

            <div className="mt-5 flex flex-col gap-3">
              {canEdit && activeGroup?.id === 'group-1' && (
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Smartphone className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                      Cài đặt App điện thoại (PWA — 0đ)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Cài trực tiếp ra màn hình chính Android / iPhone (miễn phí 100%, mở toàn màn hình, tự cập nhật).
                    </div>
                  </div>
                  {isPwaInstalled ? (
                    <span className="inline-flex items-center justify-center gap-1.5 w-44 shrink-0 py-1.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Đang chạy dạng App
                    </span>
                  ) : (
                    <PWAInstallButton variant="card" alwaysShowGuideFallback className="w-44 shrink-0" />
                  )}
                </div>
              )}

              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Tải bản sao lưu JSON</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Xuất toàn bộ dữ liệu nhóm hiện tại và cấu hình ra file JSON.
                  </div>
                </div>
                <Button
                  icon={<Download className="w-4 h-4" />}
                  onClick={onExportBackupJson}
                  className="w-44 shrink-0"
                >
                  Tải JSON
                </Button>
              </div>

              {canEdit && (
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Khôi phục dữ liệu mặc định</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Đưa danh sách thành viên (6 người) về mặc định và làm trống danh sách offer của nhóm.
                    </div>
                  </div>
                  <Popconfirm
                    title="Khôi phục dữ liệu mặc định cho nhóm này?"
                    description="Danh sách thành viên sẽ trở về mặc định và danh sách offer / bảng chia của nhóm sẽ được làm trống."
                    okText="Khôi phục"
                    cancelText="Hủy"
                    okButtonProps={{ danger: true }}
                    onConfirm={onResetDefaults}
                  >
                    <Button
                      danger
                      icon={<RotateCcw className="w-4 h-4" />}
                      className="w-44 shrink-0"
                    >
                      Khôi phục mặc định
                    </Button>
                  </Popconfirm>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
