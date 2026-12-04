import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input } from 'antd';
import { Image as ImageIcon, MessageSquareText, RotateCcw, Save, Sparkles } from 'lucide-react';
import {
  TELEGRAM_TEMPLATE_KEYS,
  TELEGRAM_TEMPLATE_META,
  formatTelegramPhotoCaption,
  formatTelegramTestMessage,
  getDefaultBotLabel,
  getDefaultTelegramTemplates,
  sanitizeTelegramTemplates,
} from '../utils/telegramMessages.js';
import { renderCapTablePngBase64 } from '../utils/capTableImage.js';
import { getTodayDateString } from '../utils/storage.js';

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function renderInlineTelegramLine(line, lineKey) {
  const tokenRegex = /(<b>[\s\S]*?<\/b>|<code>[\s\S]*?<\/code>|<a\s+href="[^"]*">[\s\S]*?<\/a>)/g;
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

function TelegramPreviewBubble({ botTitle, htmlText, previewImageBase64 = '', isPhotoEvent = false }) {
  const lines = String(htmlText || '').split('\n');
  return (
    <div className="rounded-lg bg-[#17212B] text-slate-100 p-3.5 border border-slate-700/80 shadow-xs text-[12.5px] leading-relaxed font-sans">
      <div className="text-[11px] font-semibold text-sky-300 mb-1.5">{botTitle}</div>
      {isPhotoEvent && (
        <div className="mb-2.5 rounded-md overflow-hidden border border-slate-600/80 bg-white">
          {previewImageBase64 ? (
            <img
              src={`data:image/png;base64,${previewImageBase64}`}
              alt="Ảnh bảng chia CAP gửi kèm Telegram"
              className="w-full h-auto block max-h-44 object-contain bg-white"
            />
          ) : (
            <div className="px-3 py-4 flex items-center justify-center gap-2 text-xs text-slate-600 bg-slate-100">
              <ImageIcon className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              <span>Ảnh bảng chia CAP (PNG tự động đính kèm)</span>
            </div>
          )}
        </div>
      )}
      <div className="space-y-1 break-words">
        {lines.map((line, i) =>
          line.trim() === '' ? (
            <div key={i} className="h-1.5" />
          ) : (
            <div key={i}>{renderInlineTelegramLine(line, i)}</div>
          )
        )}
      </div>
    </div>
  );
}

export default function TelegramMessageCustomizer({
  activeGroup,
  canEdit,
  settings,
  botUsername = '',
  onUpdateSettings,
  onNotify,
}) {
  const [selectedType, setSelectedType] = useState('capPublish');
  const [draftTemplates, setDraftTemplates] = useState(() =>
    sanitizeTelegramTemplates(settings?.telegramTemplates)
  );
  const [clearedKeys, setClearedKeys] = useState({});
  const [saving, setSaving] = useState(false);
  const textAreaRef = useRef(null);

  const savedTemplates = useMemo(
    () => sanitizeTelegramTemplates(settings?.telegramTemplates),
    [settings?.telegramTemplates]
  );

  useEffect(() => {
    setDraftTemplates(sanitizeTelegramTemplates(settings?.telegramTemplates));
    setClearedKeys({});
  }, [activeGroup?.id, settings?.telegramTemplates]);

  const groupId = activeGroup?.id || '';
  const botLabel = getDefaultBotLabel(groupId);
  const defaultTemplates = useMemo(() => getDefaultTelegramTemplates(groupId), [groupId]);

  const meta = TELEGRAM_TEMPLATE_META[selectedType] || TELEGRAM_TEMPLATE_META.capPublish;
  const savedVal = savedTemplates[selectedType] || '';
  const draftVal = draftTemplates[selectedType] || '';
  const defaultTemplateText = defaultTemplates[selectedType] || '';
  const isExplicitlyCleared = Boolean(clearedKeys[selectedType]);
  const editorValue = isExplicitlyCleared ? '' : draftVal || defaultTemplateText;

  const isSavedCustom = Boolean(savedVal);
  const normalizedDraftStorageVal =
    editorValue.trim() === '' || editorValue.trim() === defaultTemplateText.trim()
      ? ''
      : editorValue.trim();
  const isDirty = normalizedDraftStorageVal !== savedVal;

  const handleTextChange = (e) => {
    const nextRaw = String(e.target.value || '').slice(0, 800);
    if (nextRaw === '') {
      setClearedKeys((prev) => ({ ...prev, [selectedType]: true }));
      setDraftTemplates((prev) => ({ ...prev, [selectedType]: '' }));
      return;
    }
    setClearedKeys((prev) => ({ ...prev, [selectedType]: false }));
    const nextNormalized =
      nextRaw.trim() === defaultTemplateText.trim() ? '' : nextRaw;
    setDraftTemplates((prev) => ({
      ...prev,
      [selectedType]: nextNormalized,
    }));
  };

  const handleInsertVariable = (token) => {
    if (!canEdit) return;
    setClearedKeys((prev) => ({ ...prev, [selectedType]: false }));
    const current = editorValue;
    const nativeEl = textAreaRef.current?.resizableTextArea?.textArea;
    if (nativeEl && typeof nativeEl.selectionStart === 'number') {
      const start = nativeEl.selectionStart;
      const end = nativeEl.selectionEnd ?? start;
      const before = current.slice(0, start);
      const after = current.slice(end);
      const leadSpace = before.length > 0 && !/[\s\n]$/.test(before) ? ' ' : '';
      const trailSpace = after.length > 0 && !/^[\s\n.,!?:;)]/.test(after) ? ' ' : '';
      const insertChunk = `${leadSpace}${token}${trailSpace}`;
      const next = `${before}${insertChunk}${after}`.slice(0, 800);
      const nextNormalized =
        next.trim() === defaultTemplateText.trim() ? '' : next;
      setDraftTemplates((prev) => ({
        ...prev,
        [selectedType]: nextNormalized,
      }));
      requestAnimationFrame(() => {
        nativeEl.focus();
        const cursor = Math.min(next.length, start + insertChunk.length);
        nativeEl.setSelectionRange(cursor, cursor);
      });
      return;
    }

    const appended = `${current}${current.endsWith(' ') || current.endsWith('\n') || !current ? '' : ' '}${token}`.slice(
      0,
      800
    );
    setDraftTemplates((prev) => ({
      ...prev,
      [selectedType]: appended,
    }));
  };

  const handleSaveTemplate = async () => {
    if (!canEdit || !onUpdateSettings) return;
    const sanitizedNext = sanitizeTelegramTemplates({
      ...savedTemplates,
      [selectedType]: normalizedDraftStorageVal,
    });
    setSaving(true);
    try {
      const ok = await onUpdateSettings({
        ...settings,
        telegramTemplates: sanitizedNext,
      });
      if (ok === false) return;
      setClearedKeys((prev) => ({ ...prev, [selectedType]: false }));
      onNotify?.(
        'success',
        normalizedDraftStorageVal
          ? `Đã lưu mẫu tin nhắn "${meta.label}" cho ${activeGroup?.name || 'nhóm'}.`
          : `Đã lưu dùng mẫu mặc định cho "${meta.label}".`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async () => {
    if (!canEdit || !onUpdateSettings) return;
    setClearedKeys((prev) => ({ ...prev, [selectedType]: false }));
    const nextDrafts = sanitizeTelegramTemplates({
      ...draftTemplates,
      [selectedType]: '',
    });
    setDraftTemplates(nextDrafts);
    if (savedVal) {
      const nextSaved = sanitizeTelegramTemplates({
        ...savedTemplates,
        [selectedType]: '',
      });
      setSaving(true);
      try {
        const ok = await onUpdateSettings({
          ...settings,
          telegramTemplates: nextSaved,
        });
        if (ok === false) return;
        onNotify?.('success', `Đã khôi phục mẫu mặc định cho "${meta.label}".`);
      } finally {
        setSaving(false);
      }
    }
  };

  const isPhotoEvent = selectedType === 'capPublish' || selectedType === 'capUpdate';

  const previewImageBase64 = useMemo(() => {
    if (!isPhotoEvent) return '';
    const todayStr = getTodayDateString();
    const rawMembers = Array.isArray(activeGroup?.members) ? activeGroup.members : [];
    const sampleMembers =
      rawMembers.length > 0
        ? rawMembers.slice(0, 6)
        : [
            { id: 'm1', name: 'Trung Bảo', active: true, shifts: ['ca2', 'ca3'] },
            { id: 'm2', name: 'Uyên', active: true, shifts: ['ca2', 'ca3'] },
            { id: 'm3', name: 'Long', active: true, shifts: ['ca2', 'ca3'] },
          ];
    const rawOffers = Array.isArray(activeGroup?.campaigns)
      ? activeGroup.campaigns.filter((c) => c && !c.hidden)
      : [];
    const sampleOffers =
      rawOffers.length > 0
        ? rawOffers.slice(0, 4)
        : [
            {
              id: 'o1',
              code: '21997905',
              name: '21997905 - EverydayHealth',
              capHour: '10h',
              pointsPerCap: 25,
            },
            {
              id: 'o2',
              code: '1769',
              name: '1769 - Healthline',
              capHour: '14h',
              pointsPerCap: 30,
            },
          ];
    const sampleMatrix = {};
    let totalCap = 0;
    let totalPoints = 0;
    sampleOffers.forEach((offer, oIdx) => {
      sampleMatrix[offer.id] = {};
      sampleMembers.forEach((mem, mIdx) => {
        const qty = activeGroup?.matrix?.[offer.id]?.[mem.id];
        const val =
          typeof qty === 'number'
            ? Math.max(0, Math.floor(qty))
            : (oIdx + mIdx) % 2 === 0
            ? 2
            : 1;
        sampleMatrix[offer.id][mem.id] = val;
        totalCap += val;
        totalPoints += val * (Number(offer.pointsPerCap) || 0);
      });
    });

    try {
      return (
        renderCapTablePngBase64({
          groupName: activeGroup?.name || 'Nhóm 1',
          dateStr: todayStr,
          members: sampleMembers,
          campaigns: sampleOffers,
          matrix: sampleMatrix,
          stats: { assignedTotalCap: totalCap, assignedTotalPoints: totalPoints },
        }) || ''
      );
    } catch {
      return '';
    }
  }, [activeGroup, isPhotoEvent]);

  const previewHtml = useMemo(() => {
    const groupName = activeGroup?.name || 'Nhóm 1';
    const todayStr = getTodayDateString();
    const activeMembers = Array.isArray(activeGroup?.members) ? activeGroup.members : [];
    const sampleAppLink = `https://cap-manager.app/?groupId=${activeGroup?.id || 'group-1'}&date=${todayStr}`;
    const customTemplateToPreview = normalizedDraftStorageVal;

    if (selectedType === 'capPublish') {
      return formatTelegramPhotoCaption({
        groupId,
        groupName,
        dateStr: todayStr,
        stats: { assignedTotalCap: 49, assignedTotalPoints: 1285 },
        isUpdate: false,
        appLink: sampleAppLink,
        customTemplate: customTemplateToPreview,
      });
    }

    if (selectedType === 'capUpdate') {
      return formatTelegramPhotoCaption({
        groupId,
        groupName,
        dateStr: todayStr,
        stats: { assignedTotalCap: 49, assignedTotalPoints: 1285 },
        diffs: [
          { memberName: activeMembers[0]?.name || 'Trung Bảo', delta: 1, offerCode: '21997905' },
          { memberName: activeMembers[1]?.name || 'Uyên', delta: -1, offerCode: '21997905' },
        ],
        isUpdate: true,
        appLink: sampleAppLink,
        customTemplate: customTemplateToPreview,
      });
    }

    return formatTelegramTestMessage({
      groupId,
      groupName,
      dateStr: todayStr,
      appLink: sampleAppLink,
      customTemplate: customTemplateToPreview,
    });
  }, [activeGroup, groupId, normalizedDraftStorageVal, selectedType]);

  const botTitle = botUsername
    ? `${botLabel} (@${botUsername})`
    : `${botLabel} ${activeGroup?.name || 'Nhóm'}`;

  return (
    <div className="border-t border-slate-200/80 dark:border-slate-700/80 pt-4 mt-1 flex flex-col gap-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 m-0 flex items-center gap-2">
            <MessageSquareText className="w-4 h-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
            Tùy chỉnh nội dung tin nhắn của Bot
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-0">
            Chỉnh lời nhắn riêng của {botLabel} cho {activeGroup?.name || 'nhóm'} theo từng sự kiện. Chèn biến tự động hoặc dùng <code className="font-mono text-slate-700 dark:text-slate-200">**in đậm**</code>.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Chọn loại tin nhắn Bot Telegram"
          className="inline-flex flex-wrap gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200/80 dark:border-slate-700"
        >
          {TELEGRAM_TEMPLATE_KEYS.filter((key) => key !== 'shiftReminder').map((key) => {
            const itemMeta = TELEGRAM_TEMPLATE_META[key];
            const isActive = selectedType === key;
            const hasCustom = Boolean(savedTemplates[key]);
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedType(key)}
                className={`w-28 justify-center whitespace-nowrap px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer border ${
                  isActive
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700 shadow-xs'
                    : 'bg-transparent text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span>{itemMeta.label}</span>
                {hasCustom && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[#2563EB] dark:bg-blue-400"
                    title="Đã tùy chỉnh riêng"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Editor Column */}
        <div className="flex flex-col gap-2.5 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="telegram-template-editor"
              className="text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              Mẫu tin nhắn: {meta.label}
            </label>
            <span
              className={`text-[11px] font-medium ${
                isSavedCustom || Boolean(normalizedDraftStorageVal)
                  ? 'text-[#2563EB] dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {normalizedDraftStorageVal
                ? isDirty
                  ? 'Đang chỉnh sửa (chưa lưu)'
                  : 'Đã lưu mẫu tùy chỉnh'
                : 'Đang dùng mẫu mặc định'}
            </span>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">{meta.description}</p>

          <Input.TextArea
            ref={textAreaRef}
            id="telegram-template-editor"
            disabled={!canEdit}
            value={editorValue}
            onChange={handleTextChange}
            rows={5}
            maxLength={800}
            showCount
            placeholder={defaultTemplateText}
            className="text-xs leading-relaxed"
          />

          <div className="flex flex-col gap-1.5 pt-1">
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Bấm để chèn nhanh biến tự động:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {meta.variables.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => handleInsertVariable(v.token)}
                  title={`Chèn ${v.token} (${v.label})`}
                  className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-[#2563EB] dark:hover:border-blue-400 hover:text-[#2563EB] dark:hover:text-blue-400 disabled:opacity-50 disabled:cursor-not-allowed text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer transition-colors"
                >
                  <code className="font-mono font-semibold text-[#2563EB] dark:text-blue-400">{v.token}</code>{' '}
                  <span className="text-slate-500 dark:text-slate-400">{v.label}</span>
                </button>
              ))}
            </div>
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80 mt-1">
              <Button
                size="small"
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                disabled={!isSavedCustom && !normalizedDraftStorageVal}
                loading={saving}
                onClick={handleResetDefault}
                className="w-44 shrink-0"
              >
                Khôi phục mặc định
              </Button>
              <Button
                size="small"
                type="primary"
                icon={<Save className="w-3.5 h-3.5" />}
                disabled={!isDirty}
                loading={saving}
                onClick={handleSaveTemplate}
                className="w-44 shrink-0"
              >
                Lưu mẫu tin nhắn
              </Button>
            </div>
          )}
        </div>

        {/* Live Preview Column */}
        <div className="flex flex-col justify-between gap-2.5 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                Xem trước tin nhắn trên Telegram
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-tabular">
                {selectedType === 'capPublish' || selectedType === 'capUpdate'
                  ? `${previewHtml.length}/1020 ký tự`
                  : `${previewHtml.length} ký tự`}
              </span>
            </div>

            <TelegramPreviewBubble
              botTitle={botTitle}
              htmlText={previewHtml}
              previewImageBase64={previewImageBase64}
              isPhotoEvent={isPhotoEvent}
            />
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200/80 dark:border-slate-700/80 pt-2">
            {meta.maxPreviewHint} Nếu không chèn sẵn <code className="font-mono text-slate-700 dark:text-slate-200">{'{link}'}</code>, hệ thống tự gắn đường dẫn mở CAP Manager ở cuối tin nhắn.
          </div>
        </div>
      </div>
    </div>
  );
}
