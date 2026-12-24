import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Popconfirm, Switch } from 'antd';
import {
  Bell,
  Bot,
  CalendarDays,
  CheckCircle2,
  Copy,
  KeyRound,
  MessageSquareText,
  Pencil,
  Plus,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import SafeSelect from './SafeSelect.jsx';
import TelegramMessageCustomizer from './TelegramMessageCustomizer.jsx';
import { getSavedDistributionForDate } from '../utils/dashboardSchedule.js';
import {
  DEFAULT_CUSTOM_SCHEDULE_MESSAGE,
  DEFAULT_OFFER_SCHEDULE_MESSAGE,
  MAX_NOTIFICATION_SCHEDULES,
  MAX_SCHEDULE_MESSAGE_LENGTH,
  MAX_SCHEDULE_NAME_LENGTH,
  MORNING_PREV_DAY_FALLBACK_END_HOUR,
  NOTIFICATION_KIND_OPTIONS,
  OFFER_MESSAGE_VARIABLES,
  SCHEDULE_MESSAGE_VARIABLES,
  WEEKDAY_OPTIONS,
  buildOfferScheduleSelectOptions,
  createDefaultScheduleDraft,
  createScheduleId,
  findMatchingOffersForSchedule,
  formatOfferMembersTagHtml,
  formatScheduleFrequencyLabel,
  formatScheduleKindLabel,
  getEffectiveNotificationSchedules,
  getPreviousIsoDate,
  normalizeOfferSearchText,
  renderCustomNotificationMessage,
  sanitizeNotificationSchedules,
  sanitizeOfferMatch,
  shouldAllowPreviousDayOfferFallback,
  summarizeMatrixTotals,
  validateNotificationScheduleDraft,
} from '../utils/notificationSchedules.js';
import { formatIsoToDdMmYyyy, getTodayDateString } from '../utils/storage.js';
import {
  TELEGRAM_TEMPLATE_KEYS,
  getDefaultBotLabel,
  isValidTelegramChatId,
  normalizeTimeHHMM,
  sanitizeTelegramTemplates,
  splitTimeHHMM,
} from '../utils/telegramMessages.js';
import { isValidTelegramBotToken, normalizeGroupEnvKey } from '../utils/telegramBotConfig.js';
import { sendTelegramScheduleTest } from '../utils/telegramClient.js';

const HOUR_24_OPTIONS = Array.from({ length: 24 }, (_, h) => {
  const val = String(h).padStart(2, '0');
  return { value: val, label: `${val}h` };
});

const MINUTE_60_OPTIONS = Array.from({ length: 60 }, (_, m) => {
  const val = String(m).padStart(2, '0');
  return { value: val, label: val };
});

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function renderInlineTelegramLine(line, lineKey) {
  const tokenRegex =
    /(<b>[\s\S]*?<\/b>|<i>[\s\S]*?<\/i>|<code>[\s\S]*?<\/code>|<a\s+href="[^"]*">[\s\S]*?<\/a>)/g;
  const parts = String(line || '').split(tokenRegex);
  return parts.map((part, idx) => {
    const key = `${lineKey}-${idx}`;
    if (part.startsWith('<b>') && part.endsWith('</b>')) {
      return (
        <strong key={key} className="font-semibold text-white">
          {decodeHtmlEntities(part.slice(3, -4))}
        </strong>
      );
    }
    if (part.startsWith('<i>') && part.endsWith('</i>')) {
      return (
        <em key={key} className="italic text-slate-300">
          {decodeHtmlEntities(part.slice(3, -4))}
        </em>
      );
    }
    if (part.startsWith('<code>') && part.endsWith('</code>')) {
      return (
        <code
          key={key}
          className="px-1 py-0.5 rounded bg-slate-700/90 text-sky-200 font-mono text-[11px]"
        >
          {decodeHtmlEntities(part.slice(6, -7))}
        </code>
      );
    }
    const linkMatch = part.match(/^<a\s+href="([^"]*)">([\s\S]*?)<\/a>$/);
    if (linkMatch) {
      return (
        <span key={key} className="text-sky-300 underline underline-offset-2">
          {decodeHtmlEntities(linkMatch[2])}
        </span>
      );
    }
    return <React.Fragment key={key}>{decodeHtmlEntities(part)}</React.Fragment>;
  });
}

function renderScheduleStatusBadge(schedule, telegramStatus) {
  if (!schedule.enabled) {
    return <span className="text-slate-400 dark:text-slate-500">Đang tắt</span>;
  }
  const srvDate = telegramStatus?.serverDateVN || '';
  const customStates = telegramStatus?.schedulerState?.customScheduleStates || {};
  const runState = customStates[schedule.id];
  const handledToday =
    Boolean(srvDate) &&
    runState?.lastSentDate === srvDate &&
    (!runState?.lastSentTargetTime || runState.lastSentTargetTime === schedule.time);

  if (handledToday) {
    const sentLabel = String(runState.lastSentAt || '').trim();
    if (sentLabel.includes('đã xong 100%')) {
      return (
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
          <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Bỏ qua hôm nay · Đã xong 100%</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Đã gửi hôm nay ({sentLabel || `${schedule.time} VN`})</span>
      </span>
    );
  }
  if (schedule.frequency === 'once' && schedule.date && srvDate && schedule.date < srvDate) {
    return <span className="text-slate-400 dark:text-slate-500">Đã qua ngày gửi</span>;
  }
  return <span className="text-[#2563EB] dark:text-blue-400 font-medium">Chờ đến giờ gửi</span>;
}

export default function NotificationsView({
  activeGroup,
  canEdit,
  settings,
  history = [],
  telegramStatus = {},
  telegramSessionActive = false,
  onUpdateSettings,
  onSaveTelegramBotToken,
  onDeleteTelegramBotToken,
  onTestTelegram,
  onReauthenticateTelegram,
  onOpenLogin,
  onNotify,
}) {
  const todayStr = getTodayDateString();
  const [activeTab, setActiveTab] = useState('bot'); // 'bot' | 'templates' | 'schedules'
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [presetMode, setPresetMode] = useState('offer'); // 'offer' | 'cutoff' | 'summary' | 'custom'
  const [showMessageEditor, setShowMessageEditor] = useState(false);
  const [showVars, setShowVars] = useState(false);
  const [showNameInput, setShowNameInput] = useState(false);
  const [draft, setDraft] = useState(() => createDefaultScheduleDraft({ todayDateStr: todayStr }));
  const [offerSearchText, setOfferSearchText] = useState('');
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [testingId, setTestingId] = useState('');
  const [modalTesting, setModalTesting] = useState(false);
  const messageInputRef = useRef(null);

  // Bot Connection State (moved from SettingsView)
  const [chatIdDraft, setChatIdDraft] = useState(settings?.telegramChatId || '');
  const [botTokenDraft, setBotTokenDraft] = useState('');
  const [editingBotTokenField, setEditingBotTokenField] = useState(false);
  const [savingBotToken, setSavingBotToken] = useState(false);
  const [deletingBotToken, setDeletingBotToken] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const botTokenInputRef = useRef(null);

  useEffect(() => {
    setChatIdDraft(settings?.telegramChatId || '');
    setBotTokenDraft('');
    setEditingBotTokenField(false);
  }, [activeGroup?.id, settings?.telegramChatId]);

  const botLabel = getDefaultBotLabel(activeGroup?.id);
  const trimmedChatId = String(chatIdDraft || '').trim();
  const isChatIdValid = isValidTelegramChatId(trimmedChatId, { allowEmpty: true });
  const isChatIdDirty = trimmedChatId !== String(settings?.telegramChatId || '').trim();
  const trimmedBotToken = String(botTokenDraft || '').trim();
  const isBotTokenValid = isValidTelegramBotToken(trimmedBotToken, { allowEmpty: true });
  const envVarHint = activeGroup?.id
    ? `TELEGRAM_BOT_TOKEN_${normalizeGroupEnvKey(activeGroup.id)}`
    : 'TELEGRAM_BOT_TOKEN_GROUP_1';

  const schedules = useMemo(
    () => getEffectiveNotificationSchedules(settings),
    [settings]
  );

  const customTemplatesMap = useMemo(
    () => sanitizeTelegramTemplates(settings?.telegramTemplates),
    [settings?.telegramTemplates]
  );
  const customTemplateCount = useMemo(
    () =>
      TELEGRAM_TEMPLATE_KEYS.filter(
        (k) => k !== 'shiftReminder' && Boolean(customTemplatesMap[k])
      ).length,
    [customTemplatesMap]
  );

  const telegramReady = Boolean(
    settings?.telegramEnabled &&
      isValidTelegramChatId(settings?.telegramChatId || '') &&
      telegramStatus?.configured
  );

  const groupTotals = useMemo(
    () => summarizeMatrixTotals(activeGroup?.campaigns, activeGroup?.members, activeGroup?.matrix),
    [activeGroup?.campaigns, activeGroup?.members, activeGroup?.matrix]
  );

  const enabledCount = useMemo(
    () => schedules.filter((s) => s.enabled).length,
    [schedules]
  );

  const telegramSummaryText = !settings?.telegramEnabled
    ? 'Đang tắt'
    : !isValidTelegramChatId(settings?.telegramChatId || '')
      ? 'Thiếu Chat ID'
      : !telegramStatus?.configured
        ? 'Thiếu Bot Token'
        : 'Sẵn sàng';

  const summaryText = useMemo(() => {
    const parts = [
      `Bot: ${telegramSummaryText}`,
      `${enabledCount}/${schedules.length} lịch đang bật`,
      customTemplateCount > 0 ? `${customTemplateCount} mẫu tùy chỉnh` : 'mẫu mặc định',
    ];
    if (telegramStatus?.serverTimeVN) {
      const dateSuffix = telegramStatus.serverDateVN
        ? ` (${formatIsoToDdMmYyyy(telegramStatus.serverDateVN)})`
        : '';
      parts.push(`VN: ${telegramStatus.serverTimeVN}${dateSuffix}`);
    }
    return parts.join(' · ');
  }, [
    customTemplateCount,
    enabledCount,
    schedules.length,
    telegramStatus?.serverDateVN,
    telegramStatus?.serverTimeVN,
    telegramSummaryText,
  ]);

  const draftTimeParts = splitTimeHHMM(draft.time);
  const draftHourNum = Number(draftTimeParts.hour);
  const isDraftMorningSlot =
    Number.isInteger(draftHourNum) &&
    draftHourNum >= 0 &&
    draftHourNum < MORNING_PREV_DAY_FALLBACK_END_HOUR;
  const prevDateStr = useMemo(() => getPreviousIsoDate(todayStr), [todayStr]);

  const offerSelectOptions = useMemo(
    () =>
      buildOfferScheduleSelectOptions({
        campaigns: activeGroup?.campaigns,
        dailyDrafts: activeGroup?.dailyDrafts,
        history,
        currentValue: draft.offerMatch,
        searchText: offerSearchText,
      }),
    [activeGroup?.campaigns, activeGroup?.dailyDrafts, draft.offerMatch, history, offerSearchText]
  );

  const draftOfferPreview = useMemo(() => {
    const todayMatch = findMatchingOffersForSchedule(
      activeGroup?.campaigns,
      activeGroup?.members,
      activeGroup?.matrix,
      null,
      draft.offerMatch
    );
    if (
      todayMatch.hasFilter &&
      !todayMatch.hasMatch &&
      shouldAllowPreviousDayOfferFallback(draft) &&
      prevDateStr
    ) {
      const prevHist = getSavedDistributionForDate(history, prevDateStr);
      const prevDraft = activeGroup?.dailyDrafts?.[prevDateStr];
      const prevSource = prevHist?.matrix ? prevHist : prevDraft?.matrix ? prevDraft : null;
      if (prevSource) {
        const prevCamps =
          Array.isArray(prevSource.campaigns) && prevSource.campaigns.length > 0
            ? prevSource.campaigns
            : activeGroup?.campaigns;
        const prevMembers =
          Array.isArray(prevSource.members) && prevSource.members.length > 0
            ? prevSource.members
            : activeGroup?.members;
        const prevMatch = findMatchingOffersForSchedule(
          prevCamps,
          prevMembers,
          prevSource.matrix,
          null,
          draft.offerMatch
        );
        if (prevMatch.hasMatch) {
          return { ...prevMatch, fromDateStr: prevDateStr, usedPreviousDay: true };
        }
      }
    }
    return { ...todayMatch, fromDateStr: todayStr, usedPreviousDay: false };
  }, [
    activeGroup?.campaigns,
    activeGroup?.dailyDrafts,
    activeGroup?.matrix,
    activeGroup?.members,
    draft,
    history,
    prevDateStr,
    todayStr,
  ]);

  const previewHtml = useMemo(() => {
    if (draft.kind !== 'custom') return '';
    const effectivePreviewDate = draftOfferPreview.usedPreviousDay
      ? draftOfferPreview.fromDateStr
      : draft.frequency === 'once' && draft.date
        ? draft.date
        : todayStr;
    return renderCustomNotificationMessage(draft, {
      groupName: activeGroup?.name || 'Nhóm',
      dateStr: effectivePreviewDate,
      totalCap: groupTotals.totalCap,
      totalPoints: groupTotals.totalPoints,
      offerLabel: draftOfferPreview.offerLabel,
      offerCap: draftOfferPreview.hasMatch ? draftOfferPreview.totalCap : 0,
      membersHtml: draftOfferPreview.hasFilter
        ? draftOfferPreview.hasMatch
          ? formatOfferMembersTagHtml(draftOfferPreview.assignedMembers)
          : '<i>(mọi người được chia offer này)</i>'
        : '',
    });
  }, [
    activeGroup?.name,
    draft,
    draftOfferPreview.assignedMembers,
    draftOfferPreview.fromDateStr,
    draftOfferPreview.hasFilter,
    draftOfferPreview.hasMatch,
    draftOfferPreview.offerLabel,
    draftOfferPreview.totalCap,
    draftOfferPreview.usedPreviousDay,
    groupTotals.totalCap,
    groupTotals.totalPoints,
    todayStr,
  ]);

  // Bot Connection Handlers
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

  const handleTestBotClick = async () => {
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
        document.getElementById('notif-telegram-bot-token')?.focus();
      }
    }, 50);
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

  // Schedule Handlers
  const persistSchedules = async (nextSchedules, successMsg) => {
    if (!canEdit || !onUpdateSettings) return false;
    const sanitized = sanitizeNotificationSchedules(nextSchedules);
    const ok = await onUpdateSettings((prev) => ({
      ...prev,
      notificationSchedules: sanitized,
      telegramDeadlineReminderTime: '',
      telegramDailySummaryTime: '',
    }));
    if (ok !== false && successMsg) {
      onNotify?.('success', successMsg);
    }
    return ok !== false;
  };

  const buildDraftForPreset = (mode, prevDraft = null) => {
    const base = prevDraft || createDefaultScheduleDraft({ todayDateStr: todayStr });
    if (mode === 'cutoff') {
      return {
        ...base,
        kind: 'cutoff_nudge',
        offerMatch: '',
        name: '',
        message: '',
      };
    }
    if (mode === 'summary') {
      return {
        ...base,
        kind: 'daily_summary',
        offerMatch: '',
        name: '',
        message: '',
      };
    }
    if (mode === 'custom') {
      const curMsg = String(base.message || '').trim();
      return {
        ...base,
        kind: 'custom',
        offerMatch: '',
        name: '',
        message: curMsg === DEFAULT_OFFER_SCHEDULE_MESSAGE ? '' : base.message,
      };
    }
    // 'offer'
    const curMsg = String(base.message || '').trim();
    return {
      ...base,
      kind: 'custom',
      frequency: 'daily',
      weekdays: [],
      date: '',
      name: base.offerMatch ? `Nhắc offer ${base.offerMatch}`.slice(0, MAX_SCHEDULE_NAME_LENGTH) : '',
      message:
        !curMsg || curMsg === DEFAULT_CUSTOM_SCHEDULE_MESSAGE
          ? DEFAULT_OFFER_SCHEDULE_MESSAGE
          : base.message,
    };
  };

  const handleOpenCreate = (initialMode = 'offer') => {
    if (schedules.length >= MAX_NOTIFICATION_SCHEDULES) {
      onNotify?.('warning', `Mỗi nhóm tối đa ${MAX_NOTIFICATION_SCHEDULES} lịch thông báo.`);
      return;
    }
    const mode = ['offer', 'cutoff', 'summary', 'custom'].includes(initialMode)
      ? initialMode
      : 'offer';
    setEditingId(null);
    setOfferSearchText('');
    setPresetMode(mode);
    setShowMessageEditor(mode === 'custom');
    setShowVars(false);
    setShowNameInput(false);
    setDraft(buildDraftForPreset(mode, createDefaultScheduleDraft({ todayDateStr: todayStr })));
    setModalOpen(true);
  };

  const handleSelectPresetMode = (mode) => {
    setPresetMode(mode);
    setOfferSearchText('');
    setShowMessageEditor(mode === 'custom');
    setShowVars(false);
    setDraft((prev) => buildDraftForPreset(mode, prev));
  };

  const handleOpenEdit = (item) => {
    setEditingId(item.id);
    setOfferSearchText('');
    const detectedMode =
      item.kind === 'cutoff_nudge'
        ? 'cutoff'
        : item.kind === 'daily_summary'
          ? 'summary'
          : item.offerMatch
            ? 'offer'
            : 'custom';
    setPresetMode(detectedMode);
    setShowMessageEditor(detectedMode === 'custom');
    setShowVars(false);
    setShowNameInput(false);
    setDraft({
      ...item,
      offerMatch: item.offerMatch || '',
      weekdays: Array.isArray(item.weekdays) ? [...item.weekdays] : [],
      date: item.date || todayStr,
    });
    setModalOpen(true);
  };

  const handleDuplicateSchedule = (item) => {
    if (schedules.length >= MAX_NOTIFICATION_SCHEDULES) {
      onNotify?.('warning', `Tối đa ${MAX_NOTIFICATION_SCHEDULES} lịch thông báo mỗi nhóm.`);
      return;
    }
    setEditingId(null);
    setOfferSearchText('');
    const detectedMode =
      item.kind === 'cutoff_nudge'
        ? 'cutoff'
        : item.kind === 'daily_summary'
          ? 'summary'
          : item.offerMatch
            ? 'offer'
            : 'custom';
    const origHour = Number(splitTimeHHMM(item.time).hour);
    const suggestedTime =
      Number.isInteger(origHour) && origHour >= MORNING_PREV_DAY_FALLBACK_END_HOUR
        ? '10:00'
        : '22:00';
    setPresetMode(detectedMode);
    setShowMessageEditor(detectedMode === 'custom');
    setShowVars(false);
    setShowNameInput(false);
    setDraft({
      ...item,
      id: createScheduleId(),
      name: '',
      time: suggestedTime,
      offerMatch: item.offerMatch || '',
      weekdays: Array.isArray(item.weekdays) ? [...item.weekdays] : [],
      date: item.date || todayStr,
      enabled: true,
    });
    setModalOpen(true);
  };

  const handleOfferMatchChange = (val) => {
    const clean = sanitizeOfferMatch(val);
    setOfferSearchText('');
    setDraft((prev) => {
      const nextName = clean
        ? !prev.name.trim() || prev.name.trim().startsWith('Nhắc offer ')
          ? `Nhắc offer ${clean}`.slice(0, MAX_SCHEDULE_NAME_LENGTH)
          : prev.name
        : prev.name.trim().startsWith('Nhắc offer ')
          ? ''
          : prev.name;
      let nextMessage = prev.message;
      if (prev.kind === 'custom') {
        const curMsg = String(prev.message || '').trim();
        if (clean && (!curMsg || curMsg === DEFAULT_CUSTOM_SCHEDULE_MESSAGE)) {
          nextMessage = DEFAULT_OFFER_SCHEDULE_MESSAGE;
        } else if (!clean && presetMode !== 'offer' && curMsg === DEFAULT_OFFER_SCHEDULE_MESSAGE) {
          nextMessage = DEFAULT_CUSTOM_SCHEDULE_MESSAGE;
        }
      }
      return {
        ...prev,
        offerMatch: clean,
        name: nextName,
        message: nextMessage,
      };
    });
  };

  const handleToggleWeekday = (dayVal) => {
    setDraft((prev) => {
      const current = Array.isArray(prev.weekdays) ? prev.weekdays : [];
      const exists = current.includes(dayVal);
      return {
        ...prev,
        weekdays: exists ? current.filter((d) => d !== dayVal) : [...current, dayVal],
      };
    });
  };

  const handleInsertVariable = (token) => {
    const current = String(draft.message || '');
    const nativeEl = messageInputRef.current?.resizableTextArea?.textArea;
    if (nativeEl && typeof nativeEl.selectionStart === 'number') {
      const start = nativeEl.selectionStart;
      const end = nativeEl.selectionEnd ?? start;
      const before = current.slice(0, start);
      const after = current.slice(end);
      const leadSpace = before.length > 0 && !/[\s\n]$/.test(before) ? ' ' : '';
      const trailSpace = after.length > 0 && !/^[\s\n.,!?:;)]/.test(after) ? ' ' : '';
      const chunk = `${leadSpace}${token}${trailSpace}`;
      const next = `${before}${chunk}${after}`.slice(0, MAX_SCHEDULE_MESSAGE_LENGTH);
      setDraft((prev) => ({ ...prev, message: next }));
      requestAnimationFrame(() => {
        nativeEl.focus();
        const cursor = Math.min(next.length, start + chunk.length);
        nativeEl.setSelectionRange(cursor, cursor);
      });
      return;
    }
    const appended = `${current}${current && !current.endsWith(' ') && !current.endsWith('\n') ? ' ' : ''}${token}`.slice(
      0,
      MAX_SCHEDULE_MESSAGE_LENGTH
    );
    setDraft((prev) => ({ ...prev, message: appended }));
  };

  const handleSaveDraft = async () => {
    const cleanOffer = sanitizeOfferMatch(draft.offerMatch);
    const cleanTime = normalizeTimeHHMM(draft.time);
    if (presetMode === 'offer' && !cleanOffer) {
      onNotify?.('error', 'Vui lòng chọn hoặc nhập mã offer cần nhắc.');
      return;
    }
    const autoName =
      draft.kind === 'cutoff_nudge'
        ? 'Nhắc cap chưa xong'
        : draft.kind === 'daily_summary'
          ? 'Tổng kết cuối ngày'
          : presetMode === 'offer' && cleanOffer
            ? `Nhắc offer ${cleanOffer}`.slice(0, MAX_SCHEDULE_NAME_LENGTH)
            : `Nhắc nhở ${cleanTime || '09:00'}`;
    const preparedDraft = {
      ...draft,
      name: draft.name.trim() || autoName,
      frequency: presetMode === 'offer' ? 'daily' : draft.frequency,
      weekdays: presetMode === 'offer' ? [] : draft.weekdays,
      date: presetMode === 'offer' ? '' : draft.date,
      time: cleanTime,
      message:
        draft.kind === 'custom'
          ? String(draft.message || '').trim() || (presetMode === 'offer' ? DEFAULT_OFFER_SCHEDULE_MESSAGE : '')
          : '',
      offerMatch: draft.kind === 'daily_summary' ? '' : cleanOffer,
    };

    const validation = validateNotificationScheduleDraft(preparedDraft);
    if (!validation.ok) {
      onNotify?.('error', validation.error);
      return;
    }
    setSaving(true);
    try {
      const nextList = editingId
        ? schedules.map((item) => (item.id === editingId ? preparedDraft : item))
        : [...schedules, preparedDraft];
      const ok = await persistSchedules(
        nextList,
        editingId
          ? `Đã cập nhật "${preparedDraft.name}".`
          : `Đã thêm lịch "${preparedDraft.name}".`
      );
      if (ok) {
        setModalOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (item, nextEnabled) => {
    setTogglingId(item.id);
    try {
      const nextList = schedules.map((s) =>
        s.id === item.id ? { ...s, enabled: nextEnabled } : s
      );
      await persistSchedules(
        nextList,
        nextEnabled
          ? `Đã bật lịch "${item.name}" (${item.time} VN).`
          : `Đã tắt lịch "${item.name}".`
      );
    } finally {
      setTogglingId('');
    }
  };

  const handleDeleteSchedule = async (item) => {
    setDeletingId(item.id);
    try {
      const nextList = schedules.filter((s) => s.id !== item.id);
      await persistSchedules(nextList, `Đã xóa lịch "${item.name}".`);
    } finally {
      setDeletingId('');
    }
  };

  const runSendTest = async (scheduleItem, setBusy) => {
    if (!activeGroup?.id) return;
    if (!isValidTelegramChatId(settings?.telegramChatId || '')) {
      onNotify?.('warning', 'Chưa có Telegram Group Chat ID hợp lệ. Vui lòng thiết lập trong tab Kết nối Bot.');
      setActiveTab('bot');
      return;
    }
    if (!telegramStatus?.configured) {
      onNotify?.('warning', 'Chưa kết nối Bot Token Telegram. Vui lòng thiết lập trong tab Kết nối Bot.');
      setActiveTab('bot');
      return;
    }
    if (scheduleItem.kind === 'custom' && !String(scheduleItem.message || '').trim()) {
      onNotify?.('error', 'Vui lòng nhập nội dung tin nhắn trước khi gửi thử.');
      return;
    }
    setBusy(true);
    try {
      const res = await sendTelegramScheduleTest(activeGroup.id, scheduleItem);
      if (res.ok) {
        onNotify?.('success', `Đã gửi thử thông báo "${scheduleItem.name || 'Nhắc nhở'}" lên nhóm Telegram.`);
      } else if (res.status === 401) {
        onNotify?.('warning', 'Phiên đăng nhập Leader đã hết hạn. Vui lòng xác nhận lại để gửi thử.');
        (onReauthenticateTelegram || onOpenLogin)?.();
      } else {
        onNotify?.('error', res.error || 'Không gửi thử được thông báo Telegram.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Clean Header + Section Tabs (exact match with SettingsView) */}
      <section className="cap-card p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0 truncate">
            Bot &amp; Thông báo – {activeGroup?.name || 'Nhóm'}
          </h2>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-tabular truncate">
            {summaryText}
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Phân mục Bot và Thông báo"
          className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 overflow-x-auto max-w-full shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bot'}
            onClick={() => startTransition(() => setActiveTab('bot'))}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'bot'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Kết nối Bot</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'templates'}
            onClick={() => startTransition(() => setActiveTab('templates'))}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'templates'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Mẫu tin nhắn</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'schedules'}
            onClick={() => startTransition(() => setActiveTab('schedules'))}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'schedules'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Lịch hẹn giờ</span>
          </button>
        </div>
      </section>

      {/* Shared Alerts */}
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
              <Button
                size="small"
                type="primary"
                onClick={() => {
                  setActiveTab('bot');
                  handleOpenBotTokenEditor();
                }}
              >
                Nhập lại Bot Token
              </Button>
            </div>
          }
        />
      )}

      {!telegramReady && activeTab !== 'bot' && (
        <Alert
          type="warning"
          showIcon
          title={
            !settings?.telegramEnabled
              ? 'Thông báo Telegram đang tắt'
              : !isValidTelegramChatId(settings?.telegramChatId || '')
                ? 'Chưa nhập Telegram Group Chat ID'
                : 'Chưa kết nối Bot Token Telegram'
          }
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Bạn vẫn có thể soạn sẵn lịch hẹn và mẫu tin nhắn ở đây. Để bot tự động gửi tin, hãy bật và kết nối Telegram ở mục Kết nối Bot.
              </span>
              <Button
                size="small"
                type="primary"
                icon={<Bot className="w-3.5 h-3.5" />}
                onClick={() => startTransition(() => setActiveTab('bot'))}
              >
                Kết nối Bot
              </Button>
            </div>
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
                onClick={() => (onReauthenticateTelegram || onOpenLogin)?.()}
              >
                Xác nhận mật khẩu
              </Button>
            </div>
          }
        />
      )}

      {/* TAB 3: SCHEDULED NOTIFICATIONS */}
      {activeTab === 'schedules' && (
        <section className="cap-card divide-y divide-slate-100 dark:divide-slate-800">
          <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Lịch hẹn giờ nhắc nhở
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Bot tự gửi tin nhắn theo giờ Việt Nam.
              </div>
            </div>
            {canEdit && (
              <Button
                size="middle"
                type="primary"
                icon={<Plus className="w-4 h-4" />}
                disabled={schedules.length >= MAX_NOTIFICATION_SCHEDULES}
                onClick={() => handleOpenCreate('offer')}
                className="self-start sm:self-center shrink-0 font-semibold"
              >
                Thêm lịch
              </Button>
            )}
          </div>

          {schedules.length === 0 ? (
            <div className="px-4 py-10 text-center flex flex-col items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                <Bell className="w-5 h-5 text-slate-400" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  Chưa có lịch nhắc tự động
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 m-0">
                  Chọn nhanh một kiểu nhắc bên dưới để tạo trong vài giây:
                </p>
              </div>
              {canEdit && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button
                    type="primary"
                    icon={<Sparkles className="w-3.5 h-3.5" />}
                    onClick={() => handleOpenCreate('offer')}
                    className="font-semibold"
                  >
                    Nhắc làm offer
                  </Button>
                  <Button
                    icon={<Bell className="w-3.5 h-3.5" />}
                    onClick={() => handleOpenCreate('cutoff')}
                  >
                    Nhắc cap chưa xong
                  </Button>
                  <Button
                    icon={<MessageSquareText className="w-3.5 h-3.5" />}
                    onClick={() => handleOpenCreate('custom')}
                  >
                    Tin nhắn riêng
                  </Button>
                </div>
              )}
            </div>
          ) : (
            schedules.map((item) => (
              <div
                key={item.id}
                className={`p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  item.enabled ? '' : 'bg-slate-50/70 dark:bg-slate-800/30 opacity-80'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="shrink-0 w-16 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 py-1.5 text-center">
                    <div className="text-sm font-semibold font-tabular text-slate-900 dark:text-slate-100 leading-tight">
                      {item.time || '--:--'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5">
                      VN
                    </div>
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                      {item.offerMatch && item.frequency === 'daily' ? (
                        <span className="text-[#2563EB] dark:text-blue-400 font-medium">
                          Khi có offer {item.offerMatch}
                        </span>
                      ) : (
                        <>
                          <span>{formatScheduleFrequencyLabel(item)}</span>
                          <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                          {item.offerMatch ? (
                            <span className="text-[#2563EB] dark:text-blue-400 font-medium">
                              Khi có offer {item.offerMatch}
                            </span>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">
                              {formatScheduleKindLabel(item.kind)}
                            </span>
                          )}
                        </>
                      )}
                      <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                      {renderScheduleStatusBadge(item, telegramStatus)}
                    </div>
                  </div>
                </div>

                {canEdit && (
                  <div className="flex items-center justify-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
                    <Button
                      size="small"
                      icon={<Send className="w-3.5 h-3.5" />}
                      loading={testingId === item.id}
                      disabled={!telegramReady || (item.kind === 'custom' && !item.message?.trim())}
                      title={
                        !telegramReady
                          ? 'Hãy bật và cấu hình Bot Telegram ở mục Kết nối Bot trước'
                          : 'Gửi thử thông báo này ngay lên nhóm Telegram'
                      }
                      onClick={() =>
                        void runSendTest(item, (busy) => setTestingId(busy ? item.id : ''))
                      }
                    >
                      Gửi thử
                    </Button>
                    <Button
                      size="small"
                      icon={<Copy className="w-3.5 h-3.5" />}
                      title="Nhân bản lịch (ví dụ tạo thêm khung giờ 10:00 sáng hôm sau)"
                      aria-label={`Nhân bản lịch ${item.name}`}
                      disabled={schedules.length >= MAX_NOTIFICATION_SCHEDULES}
                      onClick={() => handleDuplicateSchedule(item)}
                    />
                    <Button
                      size="small"
                      icon={<Pencil className="w-3.5 h-3.5" />}
                      aria-label={`Sửa lịch ${item.name}`}
                      onClick={() => handleOpenEdit(item)}
                    />
                    <Popconfirm
                      title="Xóa lịch thông báo này?"
                      description={`"${item.name}" sẽ không còn tự gửi nữa.`}
                      okText="Xóa"
                      cancelText="Hủy"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => handleDeleteSchedule(item)}
                    >
                      <Button
                        size="small"
                        danger
                        icon={<Trash2 className="w-3.5 h-3.5" />}
                        loading={deletingId === item.id}
                        aria-label={`Xóa lịch ${item.name}`}
                      />
                    </Popconfirm>
                    <Switch
                      size="small"
                      checked={item.enabled}
                      loading={togglingId === item.id}
                      aria-label={`${item.enabled ? 'Tắt' : 'Bật'} lịch ${item.name}`}
                      onChange={(checked) => void handleToggleEnabled(item, checked)}
                      className="ml-1"
                    />
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* TAB 2: MESSAGE TEMPLATES */}
      {activeTab === 'templates' && (
        <section className="cap-card p-4 sm:p-5 flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Mẫu tin nhắn gửi bảng chia cap
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Tùy chỉnh nội dung kèm ảnh khi gửi bảng cap lần đầu, cập nhật bảng cap hoặc gửi tin nhắn thử nghiệm.
            </div>
          </div>
          <TelegramMessageCustomizer
            activeGroup={activeGroup}
            canEdit={canEdit}
            settings={settings}
            botUsername={telegramStatus?.botUsername || ''}
            onUpdateSettings={onUpdateSettings}
            onNotify={onNotify}
          />
        </section>
      )}

      {/* TAB 3: BOT CONNECTION (moved cleanly from SettingsView) */}
      {activeTab === 'bot' && (
        <section className="cap-card divide-y divide-slate-100 dark:divide-slate-800">
          {/* Toggle */}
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
              checked={Boolean(settings?.telegramEnabled)}
              aria-label="Bật gửi thông báo về Group Telegram"
              onChange={(checked) =>
                onUpdateSettings((prev) => ({ ...prev, telegramEnabled: checked }))
              }
              className="shrink-0"
            />
          </div>

          {/* Chat ID & Bot Token */}
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800 items-start">
            <div className="p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
              <div className="min-h-[22px] flex items-center gap-2">
                <label
                  htmlFor="notif-telegram-chat-id"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                >
                  <Bell className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                  <span>Telegram Group Chat ID</span>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <Input
                  id="notif-telegram-chat-id"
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
                      onClick={handleTestBotClick}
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
                  htmlFor="notif-telegram-bot-token"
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
                    id="notif-telegram-bot-token"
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
        </section>
      )}

      {/* Add / Edit Schedule Modal (Simple 3-step layout) */}
      <Modal
        open={modalOpen}
        title={editingId ? 'Sửa lịch nhắc' : 'Thêm lịch nhắc mới'}
        onCancel={() => setModalOpen(false)}
        width={520}
        destroyOnHidden
        footer={
          <div className="flex items-center justify-between gap-2 pt-2">
            <Button
              size="middle"
              icon={<Send className="w-3.5 h-3.5" />}
              loading={modalTesting}
              disabled={
                !telegramReady ||
                (presetMode === 'offer' && !sanitizeOfferMatch(draft.offerMatch)) ||
                (draft.kind === 'custom' && !String(draft.message || '').trim())
              }
              title={
                presetMode === 'offer' && !sanitizeOfferMatch(draft.offerMatch)
                  ? 'Hãy chọn hoặc nhập mã offer trước khi gửi thử'
                  : undefined
              }
              onClick={() => {
                const cleanOffer = sanitizeOfferMatch(draft.offerMatch);
                const cleanTime = normalizeTimeHHMM(draft.time) || '09:00';
                const autoName =
                  draft.kind === 'cutoff_nudge'
                    ? 'Nhắc cap chưa xong'
                    : draft.kind === 'daily_summary'
                      ? 'Tổng kết cuối ngày'
                      : presetMode === 'offer' && cleanOffer
                        ? `Nhắc offer ${cleanOffer}`.slice(0, MAX_SCHEDULE_NAME_LENGTH)
                        : `Nhắc nhở ${cleanTime}`;
                void runSendTest(
                  { ...draft, name: draft.name.trim() || autoName, offerMatch: cleanOffer },
                  setModalTesting
                );
              }}
            >
              Gửi thử
            </Button>
            <div className="flex items-center gap-2">
              <Button size="middle" onClick={() => setModalOpen(false)}>
                Hủy
              </Button>
              <Button size="middle" type="primary" loading={saving} onClick={() => void handleSaveDraft()}>
                {editingId ? 'Lưu lại' : 'Lưu lịch'}
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-4 pt-2">
          {/* 1. What to remind */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              1. Bạn muốn bot nhắc gì?
            </span>
            <div className="grid grid-cols-2 gap-2">
              {[
                { value: 'offer', label: 'Nhắc làm offer', icon: Sparkles },
                { value: 'cutoff', label: 'Cap chưa xong', icon: Bell },
                { value: 'summary', label: 'Tổng kết ngày', icon: CalendarDays },
                { value: 'custom', label: 'Tin nhắn riêng', icon: MessageSquareText },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = presetMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelectPresetMode(opt.value)}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-left text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Offer picker (only for Nhắc làm offer) */}
          {presetMode === 'offer' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="notif-schedule-offer" className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Chọn offer cần nhắc
              </label>
              <SafeSelect
                id="notif-schedule-offer"
                size="middle"
                showSearch
                allowClear
                listHeight={320}
                filterOption={(input, option) =>
                  normalizeOfferSearchText(option?.label || '').includes(normalizeOfferSearchText(input)) ||
                  normalizeOfferSearchText(option?.value || '').includes(normalizeOfferSearchText(input))
                }
                placeholder="Chọn hoặc gõ mã offer..."
                value={draft.offerMatch || undefined}
                options={offerSelectOptions}
                onSearch={(text) => setOfferSearchText(text)}
                onChange={(val) => handleOfferMatchChange(val)}
                onClear={() => handleOfferMatchChange('')}
                className="w-full"
              />
              {draftOfferPreview.hasFilter ? (
                draftOfferPreview.hasMatch ? (
                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    {draftOfferPreview.usedPreviousDay
                      ? `Hôm qua (${formatIsoToDdMmYyyy(draftOfferPreview.fromDateStr).slice(0, 5)}) có`
                      : 'Hôm nay có'}
                    : {draftOfferPreview.totalCap} cap ·{' '}
                    {draftOfferPreview.assignedMembers
                      .slice(0, 5)
                      .map((e) => `${e.member?.name || 'TV'} (${e.qty})`)
                      .join(', ')}
                    {draftOfferPreview.assignedMembers.length > 5
                      ? ` +${draftOfferPreview.assignedMembers.length - 5} người`
                      : ''}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isDraftMorningSlot
                      ? 'Hôm nay và hôm qua chưa thấy offer này — bot sẽ tự chờ.'
                      : 'Hôm nay chưa thấy offer này trong bảng cap — bot sẽ tự chờ ngày có.'}
                  </span>
                )
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ngày nào bảng cap có offer này, bot sẽ tự tag người được chia cap. Không có thì bỏ qua.
                </span>
              )}
            </div>
          )}

          {/* Legacy offer filter note if editing an old cutoff_nudge with offerMatch */}
          {presetMode === 'cutoff' && draft.offerMatch && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
              <span className="text-slate-600 dark:text-slate-300">
                Đang chỉ nhắc offer: <strong className="text-slate-900 dark:text-slate-100">{draft.offerMatch}</strong>
              </span>
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, offerMatch: '' }))}
                className="text-[#2563EB] dark:text-blue-400 font-medium cursor-pointer"
              >
                Bỏ lọc
              </button>
            </div>
          )}

          {/* 2. When to send */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              2. Gửi lúc mấy giờ? (giờ VN)
            </span>
            <div className={presetMode === 'offer' ? 'flex flex-col gap-1.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'}>
              <div className={presetMode === 'offer' ? 'flex items-center gap-1.5 max-w-[240px]' : 'flex items-center gap-1.5'}>
                <SafeSelect
                  aria-label="Giờ gửi (VN)"
                  size="middle"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Giờ"
                  value={draftTimeParts.hour || undefined}
                  options={HOUR_24_OPTIONS}
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      time: `${val || '09'}:${splitTimeHHMM(prev.time).minute || '00'}`,
                    }))
                  }
                  className="flex-1 font-tabular"
                />
                <span className="text-xs font-semibold text-slate-400">:</span>
                <SafeSelect
                  aria-label="Phút gửi (VN)"
                  size="middle"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Phút"
                  value={draftTimeParts.minute || undefined}
                  options={MINUTE_60_OPTIONS}
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      time: `${splitTimeHHMM(prev.time).hour || '09'}:${val || '00'}`,
                    }))
                  }
                  className="flex-1 font-tabular"
                />
              </div>

              {presetMode === 'offer' ? (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isDraftMorningSlot
                    ? 'Khung giờ sáng (00:00–14:59): nếu hôm nay chưa có offer này, bot tự kiểm tra bảng cap hôm qua.'
                    : 'Offer mở qua đêm (vd: 18h→12h hôm sau)? Bấm nút Nhân bản trên lịch để tạo thêm khung 10:00 — bot sẽ tự lấy bảng hôm qua.'}
                </span>
              ) : (
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  {[
                    { value: 'daily', label: 'Hằng ngày' },
                    { value: 'weekdays', label: 'Theo thứ' },
                    { value: 'once', label: '1 ngày' },
                  ].map((opt) => {
                    const active = draft.frequency === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, frequency: opt.value }))}
                        className={`py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2563EB] text-white shadow-xs'
                            : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {presetMode !== 'offer' && draft.frequency === 'weekdays' && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {WEEKDAY_OPTIONS.map((w) => {
                  const selected = Array.isArray(draft.weekdays) && draft.weekdays.includes(w.value);
                  return (
                    <button
                      key={w.value}
                      type="button"
                      onClick={() => handleToggleWeekday(w.value)}
                      className={`px-3 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {w.short}
                    </button>
                  );
                })}
              </div>
            )}

            {presetMode !== 'offer' && draft.frequency === 'once' && (
              <div className="max-w-xs pt-1">
                <Input
                  id="notif-schedule-date"
                  aria-label="Chọn ngày gửi"
                  size="middle"
                  type="date"
                  value={draft.date || ''}
                  onChange={(e) => setDraft((prev) => ({ ...prev, date: e.target.value }))}
                  className="font-tabular"
                />
              </div>
            )}
          </div>

          {/* 3. Message area — dead simple by default */}
          {presetMode === 'cutoff' && (
            <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 text-xs text-slate-600 dark:text-slate-300">
              Bot tự lấy danh sách thành viên chưa tích hoàn thành cap hôm đó — bạn không cần nhập gì thêm.
            </div>
          )}

          {presetMode === 'summary' && (
            <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 text-xs text-slate-600 dark:text-slate-300">
              Bot tự gửi tiến độ hoàn thành trong ngày và lịch ca ngày mai — bạn không cần nhập gì thêm.
            </div>
          )}

          {draft.kind === 'custom' && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {presetMode === 'offer' ? '3. Tin nhắn bot sẽ gửi' : '3. Nội dung tin nhắn'}
                </span>
                <div className="flex items-center gap-3">
                  {presetMode === 'offer' && (
                    <button
                      type="button"
                      onClick={() => setShowMessageEditor((v) => !v)}
                      className="text-xs font-medium text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {showMessageEditor ? 'Xong' : 'Sửa lời nhắn'}
                    </button>
                  )}
                  {(showMessageEditor || presetMode === 'custom') && (
                    <button
                      type="button"
                      onClick={() => setShowVars((v) => !v)}
                      className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showVars ? 'Ẩn mã' : 'Chèn tự động'}
                    </button>
                  )}
                </div>
              </div>

              {(showMessageEditor || presetMode === 'custom') && (
                <>
                  <Input.TextArea
                    ref={messageInputRef}
                    id="notif-schedule-message"
                    value={draft.message}
                    rows={3}
                    maxLength={MAX_SCHEDULE_MESSAGE_LENGTH}
                    placeholder="Ví dụ: Mọi người nhớ làm xong cap trước 21h nhé!"
                    onChange={(e) => setDraft((prev) => ({ ...prev, message: e.target.value }))}
                    className="text-xs leading-relaxed"
                  />
                  {showVars && (
                    <div className="flex flex-wrap gap-1.5">
                      {(presetMode === 'offer' || draft.offerMatch
                        ? [...OFFER_MESSAGE_VARIABLES, ...SCHEDULE_MESSAGE_VARIABLES]
                        : SCHEDULE_MESSAGE_VARIABLES
                      ).map((v) => (
                        <button
                          key={v.token}
                          type="button"
                          onClick={() => handleInsertVariable(v.token)}
                          className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-[#2563EB] dark:hover:border-blue-400 text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer transition-colors"
                        >
                          <code className="font-mono font-semibold text-[#2563EB] dark:text-blue-400">{v.token}</code>{' '}
                          <span className="text-slate-500 dark:text-slate-400">{v.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}

              {previewHtml && (
                <div className="rounded-lg bg-[#17212B] text-slate-100 px-3 py-2.5 border border-slate-700/80 text-xs leading-relaxed space-y-1 break-words">
                  {previewHtml.split('\n').map((line, i) =>
                    line.trim() === '' ? (
                      <div key={i} className="h-1" />
                    ) : (
                      <div key={i}>{renderInlineTelegramLine(line, i)}</div>
                    )
                  )}
                </div>
              )}
            </div>
          )}

          {/* Optional rename + enable toggle (kept super quiet) */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Switch
                size="small"
                checked={draft.enabled}
                onChange={(checked) => setDraft((prev) => ({ ...prev, enabled: checked }))}
              />
              <span className="text-xs text-slate-600 dark:text-slate-300">
                {draft.enabled ? 'Bật ngay sau khi lưu' : 'Tạm tắt'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowNameInput((v) => !v)}
              className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              {showNameInput ? 'Ẩn tên lịch' : 'Đổi tên lịch'}
            </button>
          </div>

          {showNameInput && (
            <Input
              id="notif-schedule-name"
              size="middle"
              value={draft.name}
              maxLength={MAX_SCHEDULE_NAME_LENGTH}
              placeholder="Để trống sẽ tự đặt tên"
              onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
            />
          )}
        </div>
      </Modal>
    </div>
  );
}
