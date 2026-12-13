import React, { memo, startTransition, useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Popconfirm, Switch } from 'antd';
import SafeSelect from './SafeSelect.jsx';
import CapMatrixCellInput from './CapMatrixCellInput.jsx';
import {
  RotateCcw,
  Download,
  Upload,
  KeyRound,
  Send,
  Bell,
  Save,
  Bot,
  Trash2,
  Link2,
  Clock,
  Copy,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  CheckCircle2,
  Sliders,
  Database,
  ChevronDown,
  ChevronUp,
  MessageSquareText,
  Search,
} from 'lucide-react';
import {
  DEFAULT_PUBLIC_APP_URL,
  TELEGRAM_TEMPLATE_KEYS,
  getDefaultBotLabel,
  isPrivateAiStudioUrl,
  isValidTelegramChatId,
  normalizeTimeHHMM,
  sanitizePublicAppUrl,
  sanitizeTelegramTemplates,
  splitTimeHHMM,
} from '../utils/telegramMessages.js';
import { formatIsoToDdMmYyyy, formatVietnamTimeHHMM } from '../utils/storage.js';
import { MAX_BACKUP_JSON_BYTES, parseBackupJsonContent } from '../utils/backupJson.js';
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

function SettingsView({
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
  onSyncPublicAppUrl,
  groupsCount = 1,
  onSaveTelegramBotToken,
  onDeleteTelegramBotToken,
  onTestTelegram,
  onRunCronCheck,
  onResetDefaults,
  onExportBackupJson,
  onRestoreBackupJson,
  onNotify,
  publicShareBaseUrl = '',
}) {
  const [activeTab, setActiveTab] = useState('telegram'); // 'telegram' | 'algorithm' | 'data'
  const [showAdvancedInfra, setShowAdvancedInfra] = useState(false);
  const [showTemplateEditor, setShowTemplateEditor] = useState(false);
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
  const backupFileInputRef = useRef(null);
  const [savingScheduleField, setSavingScheduleField] = useState('');
  const [savingBotToken, setSavingBotToken] = useState(false);
  const [deletingBotToken, setDeletingBotToken] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [runningCronCheck, setRunningCronCheck] = useState(false);
  const [syncingPublicUrl, setSyncingPublicUrl] = useState(false);
  const [backupPreview, setBackupPreview] = useState(null);
  const [selectedBackupKey, setSelectedBackupKey] = useState('');
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [restoreSections, setRestoreSections] = useState({
    members: true,
    campaigns: true,
    distributions: true,
    settings: true,
    telegramConfig: false,
  });
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [selectedCampaignIds, setSelectedCampaignIds] = useState([]);
  const [expandedFilterSection, setExpandedFilterSection] = useState(null);
  const [memberFilterQuery, setMemberFilterQuery] = useState('');
  const [campaignFilterQuery, setCampaignFilterQuery] = useState('');
  const { isInstalled: isPwaInstalled } = usePWAInstall();

  const selectedBackupCandidate =
    backupPreview?.candidates?.find((c) => c.key === selectedBackupKey) ||
    backupPreview?.candidates?.[0] ||
    null;

  useEffect(() => {
    if (!backupPreview || !selectedBackupCandidate) {
      setExpandedFilterSection(null);
      setMemberFilterQuery('');
      setCampaignFilterQuery('');
      return;
    }
    setRestoreSections({
      members: true,
      campaigns: true,
      distributions: true,
      settings: true,
      telegramConfig: false,
    });
    setSelectedMemberIds((selectedBackupCandidate.memberItems || []).map((m) => m.id));
    setSelectedCampaignIds((selectedBackupCandidate.campaignItems || []).map((c) => c.id));
    setExpandedFilterSection(null);
    setMemberFilterQuery('');
    setCampaignFilterQuery('');
  }, [backupPreview, selectedBackupCandidate]);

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
  const isGroupOne = activeGroup?.id === 'group-1';
  const canEditPublicAppUrl = Boolean(canEdit && isGroupOne);
  const canManageCron = Boolean(canEdit && isGroupOne);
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

  const customTemplatesMap = sanitizeTelegramTemplates(settings?.telegramTemplates);
  const customTemplateCount = TELEGRAM_TEMPLATE_KEYS.filter(
    (k) => k !== 'shiftReminder' && Boolean(customTemplatesMap[k])
  ).length;

  const resolveValidatedPublicUrl = (overrideUrl = undefined) => {
    const rawVal = typeof overrideUrl === 'string' ? overrideUrl.trim() : trimmedPublicUrl;
    if (!rawVal) {
      return { ok: true, url: DEFAULT_PUBLIC_APP_URL, convertedFromPrivate: false, isDefault: true };
    }
    if (/aistudio\.google\.com/i.test(rawVal)) {
      onNotify?.(
        'error',
        `Không thể dùng link aistudio.google.com vì chỉ chủ tài khoản mới mở được (lỗi 403). Hãy dán link Render (mặc định: ${DEFAULT_PUBLIC_APP_URL}).`
      );
      return { ok: false };
    }
    const clean = sanitizePublicAppUrl(rawVal);
    if (!clean) {
      onNotify?.(
        'error',
        `Link web chưa hợp lệ. Hãy nhập đầy đủ https://... (mặc định: ${DEFAULT_PUBLIC_APP_URL}).`
      );
      return { ok: false };
    }
    return {
      ok: true,
      url: clean,
      convertedFromPrivate: isPrivateAiStudioUrl(rawVal),
      isDefault: false,
    };
  };

  const handleSavePublicUrl = async (overrideUrl = undefined) => {
    if (!canEditPublicAppUrl) return;
    const resolved = resolveValidatedPublicUrl(overrideUrl);
    if (!resolved.ok) return;
    await onUpdateSettings((prev) => ({ ...prev, publicAppUrl: resolved.url }));
    setPublicUrlDraft(resolved.url);
    onNotify?.(
      'success',
      resolved.isDefault
        ? `Đã đặt lại link web công khai về mặc định (${resolved.url}).`
        : resolved.convertedFromPrivate
          ? `Đã tự chuyển link riêng tư sang link Shared (${resolved.url}) và lưu cho ${activeGroup?.name || 'Nhóm 1'}.`
          : `Đã lưu link web công khai (${resolved.url}) cho ${activeGroup?.name || 'Nhóm 1'}.`
    );
  };

  const handleSyncPublicUrlAllGroups = async (overrideUrl = undefined) => {
    if (!canEditPublicAppUrl || !onSyncPublicAppUrl) return;
    const resolved = resolveValidatedPublicUrl(overrideUrl);
    if (!resolved.ok) return;
    setSyncingPublicUrl(true);
    try {
      const res = await onSyncPublicAppUrl(resolved.url);
      if (res?.ok) {
        const finalUrl = res.publicAppUrl || resolved.url;
        setPublicUrlDraft(finalUrl);
        onNotify?.(
          'success',
          `Đã đồng bộ link web công khai (${finalUrl}) cho tất cả ${res.updatedCount || groupsCount} nhóm.`
        );
      }
    } finally {
      setSyncingPublicUrl(false);
    }
  };

  const handleSaveChatId = async () => {
    if (!canEdit) return;
    if (!isValidTelegramChatId(trimmedChatId, { allowEmpty: true })) {
      onNotify?.('error', 'Telegram Group Chat ID không hợp lệ (ví dụ: -1001234567890).');
      return;
    }
    await onUpdateSettings((prev) => ({ ...prev, telegramChatId: trimmedChatId }));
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
    if (!canManageCron) return;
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
    if (!canManageCron || !onRunCronCheck) return;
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
      const ok = await onUpdateSettings((prev) => ({ ...prev, [fieldKey]: clean }));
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
    const renderSavedLine = (detailText, isWaitingNext = false) => (
      <div className="min-h-[20px] flex items-center text-[11px] leading-[18px]">
        <span className="inline-flex flex-wrap items-center gap-x-1 text-slate-400 dark:text-slate-500">
          <span
            className={`inline-flex items-center gap-1 font-medium ${
              isWaitingNext
                ? 'text-slate-600 dark:text-slate-300'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="font-tabular">Đã lưu {savedTime} VN</span>
          </span>
          <span>·</span>
          <span>{detailText}</span>
        </span>
      </div>
    );

    if (isDirty) {
      return (
        <div className="min-h-[20px] flex items-center text-[11px] leading-[18px]">
          <span className="font-medium text-amber-700 dark:text-amber-400">
            {draftTime
              ? `Chưa lưu (${draftTime} VN) — bấm "Lưu giờ".`
              : 'Chưa chọn đủ giờ và phút.'}
          </span>
        </div>
      );
    }
    if (!savedTime) {
      return (
        <div className="min-h-[20px] flex items-center text-[11px] leading-[18px]">
          <span className="text-slate-400 dark:text-slate-500">{emptyHint}</span>
        </div>
      );
    }
    const srvDate = telegramStatus.serverDateVN || '';
    const srvTime = telegramStatus.serverTimeVN || '';
    const alreadyHandledToday =
      Boolean(srvDate) &&
      lastSentDate === srvDate &&
      (!lastSentTargetTime || lastSentTargetTime === savedTime);

    if (alreadyHandledToday) {
      return renderSavedLine(`Đã gửi hôm nay lúc ${lastSentAt || `${savedTime} VN`}.`);
    }

    const savedMins = toMinutesOfDay(savedTime);
    const srvMins = toMinutesOfDay(srvTime);
    if (savedMins !== null && srvMins !== null && srvMins > savedMins + 60) {
      return renderSavedLine(`Hẹn gửi ${savedTime} ngày mai.`, true);
    }
    if (savedMins !== null && srvMins !== null && srvMins >= savedMins) {
      return renderSavedLine(`Sẽ gửi ở lượt quét tiếp theo (${srvTime} VN).`);
    }

    return renderSavedLine(`Hẹn gửi hôm nay lúc ${savedTime} VN.`);
  };

  const renderBotStatusLabel = () => {
    if (telegramStatus.source === 'custom') {
      const handle = telegramStatus.botUsername ? `@${telegramStatus.botUsername}` : 'Bot riêng';
      return (
        <span className="text-emerald-700 dark:text-emerald-400">
          {handle} {telegramStatus.tokenMasked ? `(${telegramStatus.tokenMasked})` : ''}
        </span>
      );
    }
    if (telegramStatus.source === 'env_group') {
      return (
        <span className="text-emerald-700 dark:text-emerald-400">
          Bot Secrets máy chủ {telegramStatus.tokenMasked ? `(${telegramStatus.tokenMasked})` : ''}
        </span>
      );
    }
    if (telegramStatus.source === 'env_default' || telegramStatus.configured) {
      return <span className="text-emerald-700 dark:text-emerald-400">Bot mặc định máy chủ</span>;
    }
    return <span className="text-amber-700 dark:text-amber-400">Chưa gắn Bot Token</span>;
  };

  const telegramSummaryText = !settings.telegramEnabled
    ? 'Đang tắt gửi tự động'
    : !trimmedChatId
    ? 'Thiếu Chat ID'
    : !telegramStatus.configured
    ? 'Thiếu Bot Token'
    : 'Sẵn sàng gửi thông báo';

  const envVarHint = activeGroup?.id
    ? `TELEGRAM_BOT_TOKEN_${normalizeGroupEnvKey(activeGroup.id)}`
    : 'TELEGRAM_BOT_TOKEN_GROUP_1';

  return (
    <div className="flex flex-col gap-4">
      {!canEdit && (
        <Alert
          type="info"
          showIcon
          title={`Chỉ xem cài đặt – ${activeGroup?.name}`}
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>Đăng nhập tài khoản Leader của {activeGroup?.name} để thay đổi cấu hình.</span>
              <Button size="small" type="primary" icon={<KeyRound className="w-3.5 h-3.5" />} onClick={onOpenLogin}>
                Đăng nhập Leader
              </Button>
            </div>
          }
        />
      )}

      {/* Clean Header + Section Tabs */}
      <section className="cap-card p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0 truncate">
            Cài đặt – {activeGroup?.name || 'Nhóm'}
          </h2>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-tabular truncate">
            Telegram: {telegramSummaryText}
            {savedNudgeTime ? ` · Nhắc ${savedNudgeTime}` : ''}
            {savedSummaryTime ? ` · Tổng kết ${savedSummaryTime}` : ''}
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Phân mục cài đặt"
          className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 overflow-x-auto max-w-full shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'telegram'}
            onClick={() => startTransition(() => setActiveTab('telegram'))}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'telegram'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Telegram</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'algorithm'}
            onClick={() => startTransition(() => setActiveTab('algorithm'))}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'algorithm'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Sliders className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Thuật toán</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'data'}
            onClick={() => startTransition(() => setActiveTab('data'))}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'data'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Database className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Dữ liệu &amp; App</span>
          </button>
        </div>
      </section>

      {/* TAB 1: TELEGRAM */}
      {activeTab === 'telegram' && (
        <div className="flex flex-col gap-4">
          {canEdit && telegramStatus.decryptError && (
            <Alert
              type="warning"
              showIcon
              icon={<ShieldAlert className="w-4 h-4 mt-0.5" />}
              title="Lỗi giải mã Bot Token riêng của nhóm — cần nhập lại"
              description={
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Khóa <code className="font-mono">TELEGRAM_ENCRYPTION_KEY</code> máy chủ đã đổi nên cần nhập lại Bot Token mới.
                    {telegramStatus.encryptionKeyFingerprint ? ` (Mã khóa: #${telegramStatus.encryptionKeyFingerprint})` : ''}
                  </span>
                  <Button size="small" type="primary" onClick={handleOpenBotTokenEditor}>
                    Nhập lại Bot Token
                  </Button>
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
                  ? 'Nhóm đang bật Telegram nhưng chưa gắn Bot Token hợp lệ.'
                  : 'Nhóm đang bật Telegram nhưng chưa nhập Telegram Group Chat ID.'
              }
            />
          )}

          {canEdit && !telegramSessionActive && (
            <Alert
              type="warning"
              showIcon
              title="Phiên gửi Telegram trên máy chủ chưa kích hoạt"
              description={
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>Xác nhận lại mật khẩu Leader để kích hoạt phiên gửi Telegram sau khi khởi động lại.</span>
                  <Button
                    size="small"
                    type="primary"
                    icon={<KeyRound className="w-3.5 h-3.5" />}
                    onClick={() => onReauthenticateTelegram?.()}
                  >
                    Xác nhận mật khẩu
                  </Button>
                </div>
              }
            />
          )}

          {/* Main Telegram Connection & Schedule Card */}
          <section className="cap-card divide-y divide-slate-100 dark:divide-slate-800">
            {/* Row 1: Toggle */}
            <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Gửi thông báo về Group Telegram
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {botLabel} tự gửi ảnh bảng chia cap khi lưu bảng mới hoặc chỉnh sửa ·{' '}
                  <span className="font-medium">{renderBotStatusLabel()}</span>
                </div>
              </div>
              <Switch
                disabled={!canEdit}
                checked={Boolean(settings.telegramEnabled)}
                aria-label="Bật gửi thông báo về Group Telegram"
                onChange={(checked) =>
                  onUpdateSettings((prev) => ({ ...prev, telegramEnabled: checked }))
                }
                className="shrink-0"
              />
            </div>

            {/* Row 2: Chat ID & Bot Token (evenly aligned with vertical divider on desktop) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800 items-start">
              <div className="p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
                <div className="min-h-[22px] flex items-center gap-2">
                  <label
                    htmlFor="settings-telegram-chat-id"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                  >
                    <Bell className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                    <span>Telegram Group Chat ID</span>
                  </label>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <Input
                    id="settings-telegram-chat-id"
                    size="middle"
                    disabled={!canEdit}
                    value={chatIdDraft}
                    onChange={(e) => setChatIdDraft(e.target.value)}
                    placeholder="Ví dụ: -1001234567890"
                    status={!isChatIdValid ? 'error' : ''}
                    className="w-full sm:flex-1 min-w-0 font-tabular"
                  />
                  {canEdit && (
                    <div className="grid grid-cols-2 sm:w-[216px] items-center gap-2 shrink-0">
                      <Button
                        size="middle"
                        icon={<Save className="w-3.5 h-3.5" />}
                        disabled={!isChatIdValid || !isChatIdDirty}
                        onClick={handleSaveChatId}
                        className="w-full"
                      >
                        Lưu ID
                      </Button>
                      <Button
                        size="middle"
                        type="primary"
                        ghost
                        icon={<Send className="w-3.5 h-3.5" />}
                        loading={testingTelegram}
                        disabled={!trimmedChatId || !isChatIdValid || !isBotTokenValid}
                        onClick={handleTestClick}
                        className="w-full"
                      >
                        Gửi thử
                      </Button>
                    </div>
                  )}
                </div>

                <div className="min-h-[20px] flex items-center text-[11px] leading-[18px]">
                  {!isChatIdValid ? (
                    <span className="text-red-600 dark:text-red-400">
                      Chat ID nhóm cần dạng số (vd: -1001234567890) hoặc @username.
                    </span>
                  ) : isChatIdDirty ? (
                    <span className="font-medium text-amber-700 dark:text-amber-400">
                      Chưa lưu thay đổi — bấm &quot;Lưu ID&quot; để cập nhật.
                    </span>
                  ) : trimmedChatId ? (
                    <span className="inline-flex flex-wrap items-center gap-x-1 text-slate-400 dark:text-slate-500">
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>Đã lưu Chat ID</span>
                      </span>
                      <span>·</span>
                      <span>
                        Gõ <code className="font-mono text-[11px] leading-none">/chatid</code> trong nhóm để lấy nhanh.
                      </span>
                    </span>
                  ) : (
                    <span className="text-slate-400 dark:text-slate-500">
                      Chưa nhập · Gõ <code className="font-mono text-[11px] leading-none">/chatid</code> trong nhóm Telegram để lấy nhanh ID nhóm.
                    </span>
                  )}
                </div>
              </div>

              <div className="p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
                <div className="min-h-[22px] flex items-center gap-2">
                  <label
                    htmlFor="settings-telegram-bot-token"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                  >
                    <Bot className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                    <span>Bot Token riêng (@BotFather)</span>
                  </label>
                  {telegramStatus.source !== 'custom' && (
                    <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500">
                      (tuỳ chọn)
                    </span>
                  )}
                </div>

                {!editingBotTokenField ? (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="h-8 px-[11px] flex items-center rounded-[8px] bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 w-full sm:flex-1 min-w-0">
                      <span className="text-[13px] text-slate-700 dark:text-slate-200 font-tabular truncate">
                        {telegramStatus.source === 'custom'
                          ? `${telegramStatus.botUsername ? `@${telegramStatus.botUsername}` : 'Bot riêng'} (${telegramStatus.tokenMasked || '••••'})`
                          : 'Chưa gắn Bot Token riêng'}
                      </span>
                    </div>
                    {canEdit && (
                      <div
                        className={
                          telegramStatus.source === 'custom'
                            ? 'grid grid-cols-2 sm:w-[216px] items-center gap-2 shrink-0'
                            : 'flex items-center sm:w-[104px] shrink-0'
                        }
                      >
                        <Button
                          size="middle"
                          className="w-full shrink-0"
                          onClick={handleOpenBotTokenEditor}
                        >
                          {telegramStatus.source === 'custom' ? 'Đổi Token' : 'Gắn Token'}
                        </Button>
                        {telegramStatus.source === 'custom' && (
                          <Popconfirm
                            placement="topRight"
                            title="Xóa Bot Token riêng của nhóm này?"
                            description="Nhóm sẽ chuyển về dùng Bot mặc định của máy chủ (nếu có)."
                            okText="Xóa bot"
                            cancelText="Hủy"
                            okButtonProps={{ danger: true }}
                            onConfirm={handleDeleteBotToken}
                          >
                            <Button
                              size="middle"
                              danger
                              icon={<Trash2 className="w-3.5 h-3.5" />}
                              loading={deletingBotToken}
                              className="w-full shrink-0"
                            >
                              Xóa bot
                            </Button>
                          </Popconfirm>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <Input
                      ref={botTokenInputRef}
                      id="settings-telegram-bot-token"
                      size="middle"
                      disabled={!canEdit}
                      value={botTokenDraft}
                      onChange={(e) =>
                        setBotTokenDraft(String(e.target.value || '').replace(/[\r\n]+/g, ''))
                      }
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="123456789:AAH..."
                      status={!isBotTokenValid ? 'error' : ''}
                      className="w-full sm:flex-1 min-w-0 font-tabular"
                    />
                    {canEdit && (
                      <div className="grid grid-cols-2 sm:w-[216px] items-center gap-2 shrink-0">
                        <Button
                          size="middle"
                          icon={<Save className="w-3.5 h-3.5" />}
                          loading={savingBotToken}
                          disabled={!trimmedBotToken || !isBotTokenValid}
                          onClick={handleSaveBotToken}
                          className="w-full"
                        >
                          Lưu Token
                        </Button>
                        <Button
                          size="middle"
                          onClick={() => {
                            setBotTokenDraft('');
                            setEditingBotTokenField(false);
                          }}
                          className="w-full"
                        >
                          Hủy
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="min-h-[20px] flex items-center text-[11px] leading-[18px]">
                  {editingBotTokenField && !isBotTokenValid ? (
                    <span className="text-red-600 dark:text-red-400">
                      Token chưa đúng định dạng @BotFather (vd: 123456789:AAH...).
                    </span>
                  ) : telegramStatus.source === 'custom' ? (
                    <span className="inline-flex flex-wrap items-center gap-x-1 text-slate-400 dark:text-slate-500">
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>Đã lưu Bot riêng</span>
                      </span>
                      <span>·</span>
                      <span>Xóa sẽ chuyển về bot mặc định.</span>
                    </span>
                  ) : (
                    <span className="text-slate-400 dark:text-slate-500">
                      Mã hóa trên máy chủ (hoặc biến <code className="font-mono text-[11px] leading-none">{envVarHint}</code>).
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Row 3: Scheduled Reminders */}
            <div className="p-4 sm:p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                  Hẹn giờ gửi tự động (giờ VN · 24h)
                </div>
                {telegramStatus.serverTimeVN && (
                  <span className="text-[11px] font-tabular text-slate-500 dark:text-slate-400">
                    Máy chủ VN: <strong className="text-slate-800 dark:text-slate-200">{telegramStatus.serverTimeVN}</strong>
                    {telegramStatus.serverDateVN ? ` (${formatIsoToDdMmYyyy(telegramStatus.serverDateVN)})` : ''}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-0 lg:divide-x divide-slate-100 dark:divide-slate-800 items-start">
                <div className="flex flex-col gap-1.5 min-w-0 lg:pr-5">
                  <div className="min-h-[20px] flex items-center">
                    <label htmlFor="settings-tg-deadline-hour" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Nhắc cap chưa xong
                    </label>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex items-center gap-1.5 w-full sm:w-auto shrink-0">
                      <SafeSelect
                        id="settings-tg-deadline-hour"
                        aria-label="Giờ nhắc cap chưa xong (VN)"
                        size="middle"
                        showSearch
                        optionFilterProp="label"
                        placeholder="Giờ"
                        disabled={!canEdit}
                        value={nudgeHourDraft || undefined}
                        options={HOUR_24_OPTIONS}
                        onChange={(val) => {
                          setNudgeHourDraft(val || '');
                          if (val && !nudgeMinDraft) setNudgeMinDraft('00');
                        }}
                        className="flex-1 sm:flex-none sm:w-[80px] min-w-0 font-tabular"
                      />
                      <span className="text-xs font-semibold text-slate-400 shrink-0">:</span>
                      <SafeSelect
                        id="settings-tg-deadline-minute"
                        aria-label="Phút nhắc cap chưa xong (VN)"
                        size="middle"
                        showSearch
                        optionFilterProp="label"
                        placeholder="Phút"
                        disabled={!canEdit}
                        value={nudgeMinDraft || undefined}
                        options={MINUTE_60_OPTIONS}
                        onChange={(val) => setNudgeMinDraft(val || '')}
                        className="flex-1 sm:flex-none sm:w-[80px] min-w-0 font-tabular"
                      />
                    </div>
                    {canEdit && (
                      <div className="grid grid-cols-2 sm:w-[192px] items-center gap-2 shrink-0">
                        <Button
                          size="middle"
                          type={isNudgeDirty && draftNudgeTime ? 'primary' : 'default'}
                          icon={<Save className="w-3.5 h-3.5" />}
                          loading={savingScheduleField === 'telegramDeadlineReminderTime'}
                          disabled={!draftNudgeTime || !isNudgeDirty}
                          onClick={() =>
                            handleSaveScheduleTime('telegramDeadlineReminderTime', draftNudgeTime, 'nhắc cap chưa xong')
                          }
                          className="w-full"
                        >
                          Lưu giờ
                        </Button>
                        <Button
                          size="middle"
                          disabled={!(savedNudgeTime || nudgeHourDraft || nudgeMinDraft)}
                          loading={savingScheduleField === 'telegramDeadlineReminderTime'}
                          onClick={() => {
                            setNudgeHourDraft('');
                            setNudgeMinDraft('');
                            if (savedNudgeTime) {
                              void handleSaveScheduleTime('telegramDeadlineReminderTime', '', 'nhắc cap chưa xong');
                            }
                          }}
                          className="w-full"
                        >
                          Tắt
                        </Button>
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
                    emptyHint: 'Để trống nếu không tự nhắc.',
                  })}
                </div>

                <div className="flex flex-col min-w-0 pt-4 border-t border-slate-100 dark:border-slate-800 lg:pt-0 lg:border-t-0 lg:pl-5">
                  <div className="flex flex-col gap-1.5 w-full lg:w-fit lg:max-w-[388px] lg:ml-auto">
                    <div className="min-h-[20px] flex items-center">
                      <label htmlFor="settings-tg-summary-hour" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Tổng kết cuối ngày
                      </label>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <div className="flex items-center gap-1.5 w-full sm:w-auto shrink-0">
                        <SafeSelect
                          id="settings-tg-summary-hour"
                          aria-label="Giờ tổng kết cuối ngày (VN)"
                          size="middle"
                          showSearch
                          optionFilterProp="label"
                          placeholder="Giờ"
                          disabled={!canEdit}
                          value={summaryHourDraft || undefined}
                          options={HOUR_24_OPTIONS}
                          onChange={(val) => {
                            setSummaryHourDraft(val || '');
                            if (val && !summaryMinDraft) setSummaryMinDraft('00');
                          }}
                          className="flex-1 sm:flex-none sm:w-[80px] min-w-0 font-tabular"
                        />
                        <span className="text-xs font-semibold text-slate-400 shrink-0">:</span>
                        <SafeSelect
                          id="settings-tg-summary-minute"
                          aria-label="Phút tổng kết cuối ngày (VN)"
                          size="middle"
                          showSearch
                          optionFilterProp="label"
                          placeholder="Phút"
                          disabled={!canEdit}
                          value={summaryMinDraft || undefined}
                          options={MINUTE_60_OPTIONS}
                          onChange={(val) => setSummaryMinDraft(val || '')}
                          className="flex-1 sm:flex-none sm:w-[80px] min-w-0 font-tabular"
                        />
                      </div>
                      {canEdit && (
                        <div className="grid grid-cols-2 sm:w-[192px] items-center gap-2 shrink-0">
                          <Button
                            size="middle"
                            type={isSummaryDirty && draftSummaryTime ? 'primary' : 'default'}
                            icon={<Save className="w-3.5 h-3.5" />}
                            loading={savingScheduleField === 'telegramDailySummaryTime'}
                            disabled={!draftSummaryTime || !isSummaryDirty}
                            onClick={() =>
                              handleSaveScheduleTime('telegramDailySummaryTime', draftSummaryTime, 'tổng kết cuối ngày')
                            }
                            className="w-full"
                          >
                            Lưu giờ
                          </Button>
                          <Button
                            size="middle"
                            disabled={!(savedSummaryTime || summaryHourDraft || summaryMinDraft)}
                            loading={savingScheduleField === 'telegramDailySummaryTime'}
                            onClick={() => {
                              setSummaryHourDraft('');
                              setSummaryMinDraft('');
                              if (savedSummaryTime) {
                                void handleSaveScheduleTime('telegramDailySummaryTime', '', 'tổng kết cuối ngày');
                              }
                            }}
                            className="w-full"
                          >
                            Tắt
                          </Button>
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
                      emptyHint: 'Tự gửi tiến độ & ca ngày mai.',
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Row 4: Collapsible Telegram Template Customizer */}
            <div>
              <button
                type="button"
                aria-expanded={showTemplateEditor}
                onClick={() => startTransition(() => setShowTemplateEditor((v) => !v))}
                className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <MessageSquareText className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                    <span>Tùy chỉnh mẫu tin nhắn của {botLabel}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {customTemplateCount > 0
                      ? `Đã tùy chỉnh ${customTemplateCount} mẫu tin nhắn riêng`
                      : 'Đang dùng lời nhắn mặc định'}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-blue-400 shrink-0">
                  {showTemplateEditor ? 'Thu gọn' : 'Mở trình sửa'}
                  {showTemplateEditor ? (
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  )}
                </span>
              </button>

              {showTemplateEditor && (
                <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <TelegramMessageCustomizer
                    activeGroup={activeGroup}
                    canEdit={canEdit}
                    settings={settings}
                    botUsername={telegramStatus.botUsername}
                    onUpdateSettings={onUpdateSettings}
                    onNotify={onNotify}
                  />
                </div>
              )}
            </div>

            {/* Row 5: Collapsible Link web & Cron (placed below Template Customizer; editable only by Group 1) */}
            <div>
              <button
                type="button"
                aria-expanded={
                  showAdvancedInfra || (canEditPublicAppUrl && (!isPublicUrlValid || isPublicUrlDirty))
                }
                onClick={() => startTransition(() => setShowAdvancedInfra((v) => !v))}
                className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                    <span>{canManageCron ? 'Link web công khai & Cron giữ máy chủ' : 'Link web công khai'}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-tabular truncate mt-0.5">
                    {publicShareBaseUrl || DEFAULT_PUBLIC_APP_URL}
                    {!isGroupOne ? ' · Chỉ Nhóm 1 được sửa' : ''}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-blue-400 shrink-0">
                  {showAdvancedInfra || (canEditPublicAppUrl && (!isPublicUrlValid || isPublicUrlDirty))
                    ? 'Thu gọn'
                    : 'Tùy chỉnh'}
                  {showAdvancedInfra || (canEditPublicAppUrl && (!isPublicUrlValid || isPublicUrlDirty)) ? (
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  )}
                </span>
              </button>

              {(showAdvancedInfra || (canEditPublicAppUrl && (!isPublicUrlValid || isPublicUrlDirty))) && (
                <div className="px-4 sm:px-5 pb-4 pt-2 flex flex-col gap-3.5 bg-slate-50/50 dark:bg-slate-800/30 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <label htmlFor="settings-public-app-url" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Link web công khai gắn vào tin nhắn Telegram (tránh lỗi 403)
                      </label>
                      {!isGroupOne && (
                        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          Chỉ Leader Nhóm 1 được phép sửa
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="settings-public-app-url"
                        disabled={!canEditPublicAppUrl}
                        value={publicUrlDraft}
                        onChange={(e) => setPublicUrlDraft(e.target.value)}
                        placeholder={DEFAULT_PUBLIC_APP_URL}
                        status={canEditPublicAppUrl && trimmedPublicUrl && !sanitizedPublicUrl ? 'error' : ''}
                        className="w-full sm:flex-1 font-tabular"
                      />
                      {canEditPublicAppUrl && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="small"
                            icon={<Save className="w-3.5 h-3.5" />}
                            disabled={Boolean(trimmedPublicUrl && !sanitizedPublicUrl) || !isPublicUrlDirty}
                            onClick={() => handleSavePublicUrl()}
                          >
                            Lưu link
                          </Button>
                          {onSyncPublicAppUrl && (
                            <Button
                              size="small"
                              type="primary"
                              ghost
                              icon={<RefreshCw className="w-3.5 h-3.5" />}
                              loading={syncingPublicUrl}
                              disabled={Boolean(trimmedPublicUrl && !sanitizedPublicUrl)}
                              onClick={() => handleSyncPublicUrlAllGroups()}
                            >
                              {groupsCount > 1
                                ? `Đồng bộ tất cả (${groupsCount} nhóm)`
                                : 'Đồng bộ tất cả nhóm'}
                            </Button>
                          )}
                          {savedPublicUrl !== DEFAULT_PUBLIC_APP_URL && (
                            <Button size="small" onClick={() => handleSavePublicUrl(DEFAULT_PUBLIC_APP_URL)}>
                              Về mặc định
                            </Button>
                          )}
                          {canUseCurrentOrigin && currentOrigin !== savedPublicUrl && (
                            <Button size="small" onClick={() => handleSavePublicUrl(currentOrigin)}>
                              Dùng link đang mở
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                    {!isGroupOne && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Liên hệ Leader Nhóm 1 nếu cần đổi link web công khai hoặc cấu hình Link Cron chống ngủ server (Render Free).
                      </span>
                    )}
                  </div>

                  {canManageCron && (
                    <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Link Cron chống ngủ server (Render Free)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {telegramStatus.cronSecretConfigured ? 'Đang bật CRON_SECRET' : 'Chưa đặt CRON_SECRET'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          readOnly
                          aria-label="Đường dẫn Cron giữ thức máy chủ"
                          value={cronEndpointUrl}
                          className="w-full sm:flex-1 font-mono text-xs"
                        />
                        <Button size="small" icon={<Copy className="w-3.5 h-3.5" />} onClick={handleCopyCronUrl}>
                          Copy link Cron
                        </Button>
                        {onRunCronCheck && (
                          <Button
                            size="small"
                            type="primary"
                            ghost
                            icon={<RefreshCw className="w-3.5 h-3.5" />}
                            loading={runningCronCheck}
                            onClick={handleManualCronCheck}
                          >
                            Quét lịch ngay
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: ALGORITHM */}
      {activeTab === 'algorithm' && (
        <section className="cap-card divide-y divide-slate-100 dark:divide-slate-800">
          <div className="p-4 sm:p-5">
            <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Cấu hình thuật toán chia cap ({activeGroup?.name})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-0">
              Áp dụng khi nhấn &quot;Tự động chia cap&quot;.
            </p>
          </div>

          <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Ưu tiên nhóm trưởng</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Giữ chênh lệch điểm nhóm cùng bậc tối đa 5–10 điểm</div>
            </div>
            <SafeSelect
              disabled={!canEdit}
              aria-label="Ưu tiên nhóm trưởng"
              value={settings.leaderPriority}
              onChange={(val) => onUpdateSettings((prev) => ({ ...prev, leaderPriority: val }))}
              className="w-full sm:w-44 shrink-0"
              options={[
                { value: 'normal', label: 'Bình thường' },
                { value: 'low', label: 'Thấp' },
                { value: 'medium', label: 'Vừa' },
                { value: 'high', label: 'Cao' },
              ]}
            />
          </div>

          <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Chế độ thành viên mới</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Điều chỉnh tỷ lệ nhận cap cho thành viên mới</div>
            </div>
            <SafeSelect
              disabled={!canEdit}
              aria-label="Chế độ thành viên mới"
              value={settings.newMemberMode}
              onChange={(val) => onUpdateSettings((prev) => ({ ...prev, newMemberMode: val }))}
              className="w-full sm:w-44 shrink-0"
              options={[
                { value: 'less', label: 'Ít hơn' },
                { value: 'normal', label: 'Bình thường' },
              ]}
            />
          </div>

          <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Cân bằng cap &amp; điểm</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Mức độ ưu tiên đồng đều số cap và tổng điểm</div>
            </div>
            <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
              <SafeSelect
                disabled={!canEdit}
                aria-label="Cân bằng cap"
                value={settings.capBalanceLevel}
                onChange={(val) => onUpdateSettings((prev) => ({ ...prev, capBalanceLevel: val }))}
                className="w-full sm:w-32"
                options={[
                  { value: 'high', label: 'cap: Cao' },
                  { value: 'medium', label: 'cap: Vừa' },
                ]}
              />
              <SafeSelect
                disabled={!canEdit}
                aria-label="Cân bằng điểm"
                value={settings.pointBalanceLevel}
                onChange={(val) => onUpdateSettings((prev) => ({ ...prev, pointBalanceLevel: val }))}
                className="w-full sm:w-32"
                options={[
                  { value: 'high', label: 'Điểm: Cao' },
                  { value: 'medium', label: 'Điểm: Vừa' },
                ]}
              />
            </div>
          </div>

          <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Số phương án tìm kiếm mỗi lần chia</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Chạy nhiều phương án (1–40) để chọn bản tối ưu nhất</div>
            </div>
            <CapMatrixCellInput
              disabled={!canEdit}
              ariaLabel="Số phương án tìm kiếm mỗi lần chia"
              min={1}
              max={40}
              value={settings.optimizationTrials || 15}
              onCommit={(val) =>
                onUpdateSettings((prev) => ({ ...prev, optimizationTrials: val || 15 }))
              }
              className="w-full sm:w-44 h-8 shrink-0"
            />
          </div>

          <div className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Lọc theo ca &amp; giờ cap chung</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Tự động khớp ca hôm nay và Ca 1 sáng mai theo giờ mở / giờ cap</div>
            </div>
            <Switch
              disabled={!canEdit}
              checked={settings.useShiftMatching !== false}
              aria-label="Theo ca và giờ cap chung"
              onChange={(checked) =>
                onUpdateSettings((prev) => ({ ...prev, useShiftMatching: checked }))
              }
              className="shrink-0"
            />
          </div>

          <div className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-200">Bù lệch điểm ngày trước</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Ưu tiên bù nhẹ cho thành viên bị hụt điểm ở lần lưu lịch sử gần nhất</div>
            </div>
            <Switch
              disabled={!canEdit}
              aria-label="Bù lệch điểm ngày trước"
              checked={Boolean(settings.useRolloverFairness)}
              onChange={(checked) =>
                onUpdateSettings((prev) => ({ ...prev, useRolloverFairness: checked }))
              }
              className="shrink-0"
            />
          </div>
        </section>
      )}

      {/* TAB 3: DATA & APP */}
      {activeTab === 'data' && (
        <section className="cap-card divide-y divide-slate-100 dark:divide-slate-800">
          <div className="p-4 sm:p-5">
            <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Quản lý dữ liệu &amp; Ứng dụng
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-0">
              Dữ liệu nhóm, ca làm, offer và lịch sử được đồng bộ trực tiếp qua Firebase Firestore.
            </p>
          </div>

          {canEdit && (
            <div className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                  Cài đặt App điện thoại (PWA)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Cài ra màn hình chính Android / iPhone, mở toàn màn hình và tự cập nhật.
                </div>
              </div>
              {isPwaInstalled ? (
                <span className="inline-flex items-center justify-center gap-1.5 w-full sm:w-44 shrink-0 py-1.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Đang chạy dạng App
                </span>
              ) : (
                <PWAInstallButton variant="card" alwaysShowGuideFallback className="w-full sm:w-44 shrink-0" />
              )}
            </div>
          )}

          <div className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Tải bản sao lưu JSON</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Xuất toàn bộ dữ liệu và cấu hình nhóm hiện tại ra file JSON.
              </div>
            </div>
            <Button
              icon={<Download className="w-4 h-4" />}
              onClick={onExportBackupJson}
              className="w-full sm:w-44 shrink-0"
            >
              Tải JSON
            </Button>
          </div>

          {canEdit && (
            <div className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Khôi phục từ bản sao lưu JSON</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Tải lên file sao lưu JSON đã xuất để khôi phục thành viên, offer, bảng chia và cài đặt cho nhóm này.
                </div>
              </div>
              <input
                ref={backupFileInputRef}
                type="file"
                accept=".json,application/json"
                aria-label="Chọn file sao lưu JSON"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (file.size > MAX_BACKUP_JSON_BYTES) {
                    onNotify?.('error', 'File sao lưu vượt quá giới hạn 5 MB.');
                    return;
                  }
                  try {
                    const text = await file.text();
                    const parsed = parseBackupJsonContent(text, activeGroup?.id || '');
                    if (!parsed.ok) {
                      onNotify?.('error', parsed.error);
                      return;
                    }
                    setBackupPreview({
                      fileName: file.name,
                      exportedAt: parsed.exportedAt,
                      candidates: parsed.candidates,
                    });
                    setSelectedBackupKey(parsed.defaultCandidateKey);
                  } catch {
                    onNotify?.('error', 'Không thể đọc file JSON đã chọn.');
                  }
                }}
              />
              <Button
                icon={<Upload className="w-4 h-4" />}
                onClick={() => backupFileInputRef.current?.click()}
                className="w-full sm:w-44 shrink-0"
              >
                Tải lên JSON
              </Button>
            </div>
          )}

          {canEdit && (
            <div className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Khôi phục dữ liệu mặc định</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Đưa danh sách thành viên về mặc định và làm trống danh sách offer của nhóm.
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
                  className="w-full sm:w-44 shrink-0"
                >
                  Khôi phục mặc định
                </Button>
              </Popconfirm>
            </div>
          )}
        </section>
      )}

      {(() => {
        const selectedCandidate = selectedBackupCandidate;
        const exportedDate = backupPreview?.exportedAt ? new Date(backupPreview.exportedAt) : null;
        const exportedLabel =
          exportedDate && !Number.isNaN(exportedDate.getTime())
            ? `${formatVietnamTimeHHMM(exportedDate)} · ${formatIsoToDdMmYyyy(
                exportedDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })
              )}`
            : '';

        const memberItems = selectedCandidate?.memberItems || [];
        const campaignItems = selectedCandidate?.campaignItems || [];
        const selectedMemberSet = new Set(selectedMemberIds);
        const selectedCampaignSet = new Set(selectedCampaignIds);

        const normalizedMemberQuery = memberFilterQuery.trim().toLowerCase();
        const filteredMemberItems = normalizedMemberQuery
          ? memberItems.filter((m) => m.name.toLowerCase().includes(normalizedMemberQuery))
          : memberItems;

        const normalizedCampaignQuery = campaignFilterQuery.trim().toLowerCase();
        const filteredCampaignItems = normalizedCampaignQuery
          ? campaignItems.filter(
              (c) =>
                (c.name || '').toLowerCase().includes(normalizedCampaignQuery) ||
                (c.code || '').toLowerCase().includes(normalizedCampaignQuery) ||
                (c.folderGroup || '').toLowerCase().includes(normalizedCampaignQuery)
            )
          : campaignItems;

        const isCrossGroupSource = Boolean(
          selectedCandidate?.id && activeGroup?.id && selectedCandidate.id !== activeGroup.id
        );
        const allowTelegramConfigRestore =
          !isCrossGroupSource && restoreSections.telegramConfig;

        const hasAnySection =
          restoreSections.members ||
          restoreSections.campaigns ||
          restoreSections.distributions ||
          restoreSections.settings ||
          allowTelegramConfigRestore;
        const allMainSectionsChecked =
          restoreSections.members &&
          restoreSections.campaigns &&
          restoreSections.distributions &&
          restoreSections.settings;
        const hasEmptyCheckedMembers =
          restoreSections.members && memberItems.length > 0 && selectedMemberIds.length === 0;
        const hasEmptyCheckedCampaigns =
          restoreSections.campaigns && campaignItems.length > 0 && selectedCampaignIds.length === 0;
        const isConfirmDisabled =
          !selectedCandidate ||
          !onRestoreBackupJson ||
          !hasAnySection ||
          hasEmptyCheckedMembers ||
          hasEmptyCheckedCampaigns;

        const selectedSummaryParts = [];
        if (restoreSections.members) {
          selectedSummaryParts.push(
            memberItems.length > 0
              ? `${selectedMemberIds.length}/${memberItems.length} thành viên`
              : 'Thành viên'
          );
        }
        if (restoreSections.campaigns) {
          selectedSummaryParts.push(
            campaignItems.length > 0
              ? `${selectedCampaignIds.length}/${campaignItems.length} offer`
              : 'Danh sách offer'
          );
        }
        if (restoreSections.distributions) {
          selectedSummaryParts.push('Bảng chia cap & tiến độ');
        }
        if (restoreSections.settings) {
          selectedSummaryParts.push('Cài đặt thuật toán');
        }
        if (allowTelegramConfigRestore) {
          selectedSummaryParts.push('Kết nối & Giờ hẹn Telegram');
        }

        return (
          <Modal
            title="Khôi phục từ bản sao lưu JSON"
            open={Boolean(backupPreview)}
            onCancel={() => {
              if (!restoringBackup) {
                setBackupPreview(null);
              }
            }}
            centered
            destroyOnHidden
            width={580}
            styles={{ body: { maxHeight: '78vh', overflowY: 'auto', paddingRight: 6 } }}
            footer={
              backupPreview ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    disabled={restoringBackup}
                    onClick={() => setBackupPreview(null)}
                  >
                    Hủy
                  </Button>
                  <Button
                    type="primary"
                    loading={restoringBackup}
                    disabled={isConfirmDisabled}
                    onClick={async () => {
                      if (isConfirmDisabled) return;
                      setRestoringBackup(true);
                      try {
                        const ok = await onRestoreBackupJson(selectedCandidate.groupData, {
                          restoreMembers: restoreSections.members,
                          restoreCampaigns: restoreSections.campaigns,
                          restoreDistributions: restoreSections.distributions,
                          restoreSettings: restoreSections.settings,
                          restoreTelegramConfig: allowTelegramConfigRestore,
                          selectedMemberIds: restoreSections.members ? selectedMemberIds : null,
                          selectedCampaignIds: restoreSections.campaigns ? selectedCampaignIds : null,
                        });
                        if (ok) {
                          setBackupPreview(null);
                        }
                      } finally {
                        setRestoringBackup(false);
                      }
                    }}
                  >
                    Xác nhận khôi phục
                  </Button>
                </div>
              ) : null
            }
          >
            {backupPreview && selectedCandidate && (
              <div className="flex flex-col gap-3.5 pt-1">
                <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80">
                  <span className="font-medium truncate min-w-0 sm:flex-1" title={backupPreview.fileName}>
                    File: <strong className="text-slate-900 dark:text-slate-100">{backupPreview.fileName}</strong>
                  </span>
                  {exportedLabel && (
                    <span className="font-tabular text-slate-500 dark:text-slate-400 shrink-0">
                      Xuất lúc {exportedLabel}
                    </span>
                  )}
                </div>

                {backupPreview.candidates.length > 1 && (
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Chọn nhóm dữ liệu trong file để nạp vào {activeGroup?.name}
                    </label>
                    <SafeSelect
                      value={selectedCandidate.key}
                      onChange={setSelectedBackupKey}
                      className="w-full"
                      options={backupPreview.candidates.map((c) => ({
                        value: c.key,
                        label: `${c.name} (${c.membersCount} TV · ${c.campaignsCount} offer)`,
                      }))}
                    />
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      Chọn dữ liệu muốn lưu vào{' '}
                      <strong className="text-slate-900 dark:text-white">{activeGroup?.name}</strong>
                    </span>
                    <button
                      type="button"
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      onClick={() => {
                        const nextVal = !allMainSectionsChecked;
                        setRestoreSections((prev) => ({
                          members: nextVal,
                          campaigns: nextVal,
                          distributions: nextVal,
                          settings: nextVal,
                          telegramConfig: nextVal ? prev.telegramConfig : false,
                        }));
                        if (!nextVal) {
                          setExpandedFilterSection(null);
                        }
                      }}
                    >
                      {allMainSectionsChecked ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                    </button>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-700/80 divide-y divide-slate-200 dark:divide-slate-700/80 bg-white dark:bg-slate-900/40 overflow-hidden">
                    {/* Row 1: Thành viên & Ca làm */}
                    <div className="px-3.5 py-2.5 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <Checkbox
                          checked={restoreSections.members}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setRestoreSections((prev) => ({ ...prev, members: checked }));
                            if (!checked && expandedFilterSection === 'members') {
                              setExpandedFilterSection(null);
                            }
                          }}
                        >
                          <div className="flex flex-col">
                            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                              Thành viên &amp; Ca làm
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400 font-tabular">
                              {memberItems.length > 0
                                ? `Đã chọn ${selectedMemberIds.length}/${memberItems.length} thành viên`
                                : 'Không có thành viên trong file'}
                            </span>
                          </div>
                        </Checkbox>

                        {restoreSections.members && memberItems.length > 0 && (
                          <button
                            type="button"
                            aria-expanded={expandedFilterSection === 'members'}
                            onClick={() =>
                              setExpandedFilterSection((prev) => (prev === 'members' ? null : 'members'))
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer px-1.5 py-1 rounded"
                          >
                            {expandedFilterSection === 'members' ? (
                              <>
                                Thu gọn <ChevronUp className="w-3.5 h-3.5" />
                              </>
                            ) : (
                              <>
                                Chọn lọc <ChevronDown className="w-3.5 h-3.5" />
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {restoreSections.members && expandedFilterSection === 'members' && memberItems.length > 0 && (
                        <div className="pl-6 pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                onClick={() => setSelectedMemberIds(memberItems.map((m) => m.id))}
                              >
                                Chọn tất cả
                              </button>
                              <button
                                type="button"
                                className="text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                                onClick={() => setSelectedMemberIds([])}
                              >
                                Bỏ chọn
                              </button>
                            </div>
                            {memberItems.length > 6 && (
                              <Input
                                size="small"
                                allowClear
                                value={memberFilterQuery}
                                onChange={(e) => setMemberFilterQuery(e.target.value)}
                                placeholder="Tìm thành viên..."
                                prefix={<Search className="w-3 h-3 text-slate-400" />}
                                className="w-full sm:w-44"
                              />
                            )}
                          </div>
                          <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                            {filteredMemberItems.length === 0 ? (
                              <div className="text-xs text-slate-400 py-1 col-span-full">
                                Không tìm thấy thành viên phù hợp.
                              </div>
                            ) : (
                              filteredMemberItems.map((m) => (
                                <Checkbox
                                  key={m.id}
                                  checked={selectedMemberSet.has(m.id)}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setSelectedMemberIds((prev) =>
                                      checked
                                        ? prev.includes(m.id)
                                          ? prev
                                          : [...prev, m.id]
                                        : prev.filter((id) => id !== m.id)
                                    );
                                  }}
                                >
                                  <span className="text-xs text-slate-800 dark:text-slate-200 truncate">
                                    {m.name}
                                    {m.isLeader ? (
                                      <span className="text-slate-400 dark:text-slate-500"> · Leader</span>
                                    ) : m.isNew ? (
                                      <span className="text-slate-400 dark:text-slate-500"> · Mới</span>
                                    ) : null}
                                  </span>
                                </Checkbox>
                              ))
                            )}
                          </div>
                          {hasEmptyCheckedMembers && (
                            <div className="text-xs text-amber-600 dark:text-amber-400">
                              Chọn ít nhất 1 thành viên hoặc bỏ tích mục này để giữ nguyên danh sách hiện tại.
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Row 2: Danh sách Offer & Thư mục */}
                    <div className="px-3.5 py-2.5 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <Checkbox
                          checked={restoreSections.campaigns}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setRestoreSections((prev) => ({ ...prev, campaigns: checked }));
                            if (!checked && expandedFilterSection === 'campaigns') {
                              setExpandedFilterSection(null);
                            }
                          }}
                        >
                          <div className="flex flex-col">
                            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                              Danh sách Offer &amp; Thư mục
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400 font-tabular">
                              {campaignItems.length > 0
                                ? `Đã chọn ${selectedCampaignIds.length}/${campaignItems.length} offer${
                                    selectedCandidate.foldersCount > 0
                                      ? ` · ${selectedCandidate.foldersCount} thư mục`
                                      : ''
                                  }`
                                : 'Không có offer trong file'}
                            </span>
                          </div>
                        </Checkbox>

                        {restoreSections.campaigns && campaignItems.length > 0 && (
                          <button
                            type="button"
                            aria-expanded={expandedFilterSection === 'campaigns'}
                            onClick={() =>
                              setExpandedFilterSection((prev) => (prev === 'campaigns' ? null : 'campaigns'))
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer px-1.5 py-1 rounded"
                          >
                            {expandedFilterSection === 'campaigns' ? (
                              <>
                                Thu gọn <ChevronUp className="w-3.5 h-3.5" />
                              </>
                            ) : (
                              <>
                                Chọn lọc <ChevronDown className="w-3.5 h-3.5" />
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {restoreSections.campaigns && expandedFilterSection === 'campaigns' && campaignItems.length > 0 && (
                        <div className="pl-6 pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                onClick={() => setSelectedCampaignIds(campaignItems.map((c) => c.id))}
                              >
                                Chọn tất cả
                              </button>
                              <button
                                type="button"
                                className="text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                                onClick={() => setSelectedCampaignIds([])}
                              >
                                Bỏ chọn
                              </button>
                            </div>
                            {campaignItems.length > 6 && (
                              <Input
                                size="small"
                                allowClear
                                value={campaignFilterQuery}
                                onChange={(e) => setCampaignFilterQuery(e.target.value)}
                                placeholder="Tìm offer / thư mục..."
                                prefix={<Search className="w-3 h-3 text-slate-400" />}
                                className="w-full sm:w-48"
                              />
                            )}
                          </div>
                          <div className="max-h-44 overflow-y-auto flex flex-col gap-1 pr-1">
                            {filteredCampaignItems.length === 0 ? (
                              <div className="text-xs text-slate-400 py-1">
                                Không tìm thấy offer phù hợp.
                              </div>
                            ) : (
                              filteredCampaignItems.map((c) => (
                                <Checkbox
                                  key={c.id}
                                  checked={selectedCampaignSet.has(c.id)}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setSelectedCampaignIds((prev) =>
                                      checked
                                        ? prev.includes(c.id)
                                          ? prev
                                          : [...prev, c.id]
                                        : prev.filter((id) => id !== c.id)
                                    );
                                  }}
                                >
                                  <span className="text-xs text-slate-800 dark:text-slate-200">
                                    {c.name || c.code}
                                    {c.folderGroup ? (
                                      <span className="text-slate-400 dark:text-slate-500"> · {c.folderGroup}</span>
                                    ) : null}
                                  </span>
                                </Checkbox>
                              ))
                            )}
                          </div>
                          {hasEmptyCheckedCampaigns && (
                            <div className="text-xs text-amber-600 dark:text-amber-400">
                              Chọn ít nhất 1 offer hoặc bỏ tích mục này để giữ nguyên danh sách hiện tại.
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Row 3: Bảng chia cap & Tiến độ */}
                    <div className="px-3.5 py-2.5">
                      <Checkbox
                        checked={restoreSections.distributions}
                        onChange={(e) =>
                          setRestoreSections((prev) => ({ ...prev, distributions: e.target.checked }))
                        }
                      >
                        <div className="flex flex-col">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                            Bảng chia cap &amp; Tiến độ
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400 font-tabular">
                            {selectedCandidate.draftDaysCount} ngày bảng chia · Ma trận phân chia &amp; tiến độ
                          </span>
                        </div>
                      </Checkbox>
                    </div>

                    {/* Row 4: Cài đặt thuật toán & mẫu tin */}
                    <div className="px-3.5 py-2.5">
                      <Checkbox
                        checked={restoreSections.settings}
                        onChange={(e) =>
                          setRestoreSections((prev) => ({ ...prev, settings: e.target.checked }))
                        }
                      >
                        <div className="flex flex-col">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                            Cài đặt thuật toán &amp; mẫu tin
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Tỷ lệ chia cap, ưu tiên, ca làm &amp; mẫu tin nhắn
                          </span>
                        </div>
                      </Checkbox>
                    </div>

                    {/* Row 5: Kết nối & Hẹn giờ Telegram (chỉ hiện khi khôi phục cùng nhóm, mặc định tắt) */}
                    {!isCrossGroupSource && (
                      <div className="px-3.5 py-2.5">
                        <Checkbox
                          checked={restoreSections.telegramConfig}
                          onChange={(e) =>
                            setRestoreSections((prev) => ({
                              ...prev,
                              telegramConfig: e.target.checked,
                            }))
                          }
                        >
                          <div className="flex flex-col">
                            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                              Kết nối &amp; Hẹn giờ Telegram
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              Bật/tắt gửi nhóm, Chat ID &amp; giờ hẹn tự động (mặc định giữ nguyên)
                            </span>
                          </div>
                        </Checkbox>
                      </div>
                    )}
                  </div>
                </div>

                {selectedSummaryParts.length === 0 ? (
                  <Alert
                    type="info"
                    showIcon
                    title="Chưa chọn mục nào để khôi phục"
                    description="Hãy tích ít nhất 1 mục ở trên để nạp dữ liệu từ file sao lưu vào nhóm hiện tại."
                  />
                ) : (
                  <Alert
                    type="warning"
                    showIcon
                    title="Chỉ ghi đè các mục đã chọn"
                    description={
                      isCrossGroupSource
                        ? `Sẽ nạp ${selectedSummaryParts.join(', ')} vào ${activeGroup?.name}. Kết nối gửi Telegram, Chat ID, Bot Token và giờ hẹn tự động của nhóm nguồn không bị kế thừa; mật khẩu và lịch sử đã lưu vẫn được giữ nguyên.`
                        : `Sẽ nạp ${selectedSummaryParts.join(', ')} vào ${activeGroup?.name}. Các mục không chọn, mật khẩu đăng nhập và lịch sử đã lưu vẫn được giữ nguyên.`
                    }
                  />
                )}
              </div>
            )}
          </Modal>
        );
      })()}
    </div>
  );
}

export default memo(SettingsView);
