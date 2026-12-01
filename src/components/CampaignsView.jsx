import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Switch,
  Table,
} from 'antd';
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  Clock,
  KeyRound,
  ClipboardPaste,
  Sparkles,
  ImagePlus,
  X,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderInput,
  ChevronDown,
  ChevronRight,
  LayoutList,
} from 'lucide-react';
import { getOfferOpenHour, sortOffersByPointsDesc } from '../utils/capAlgorithm.js';
import {
  findDuplicateOfferCodes,
  mergeOffersByCode,
  parseQuickPastedOffers,
} from '../utils/offerParser.js';
import {
  collectAvailableFolderGroups,
  groupOffersByFolder,
  resolveOfferFolderGroup,
  sanitizeCustomFolders,
  sanitizeFolderGroupName,
} from '../utils/offerGrouping.js';
import { normalizeAiParsedOffers } from '../utils/aiHelpers.js';
import { aiParseOffers } from '../utils/aiClient.js';
import { createId } from '../utils/storage.js';

export default function CampaignsView({
  activeGroup,
  canEdit,
  onOpenLogin,
  onRequestReauth,
  campaigns,
  customFolders = [],
  members,
  onAddCampaign,
  onUpdateCampaign,
  onDeleteCampaign,
  onReplaceCampaigns,
  onCreateFolder,
  onRenameFolder,
  onMoveOffersToFolder,
  onDeleteFolder,
  onNotify,
}) {
  const [searchText, setSearchText] = useState('');
  const [viewMode, setViewMode] = useState('grouped'); // 'grouped' | 'flat'
  const [activeFolderFilter, setActiveFolderFilter] = useState('all');
  const [expandedFolders, setExpandedFolders] = useState({});
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderModalMode, setFolderModalMode] = useState('create'); // 'create' | 'move'
  const [targetFolderValue, setTargetFolderValue] = useState('');
  const [renameModalFolder, setRenameModalFolder] = useState(null);
  const [renameTargetValue, setRenameTargetValue] = useState('');
  const [deleteFolderTarget, setDeleteFolderTarget] = useState(null);
  const [folderSaving, setFolderSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState(null);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiInputText, setAiInputText] = useState('');
  const [aiImageDataUrl, setAiImageDataUrl] = useState('');
  const [aiImageMime, setAiImageMime] = useState('image/png');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiSummary, setAiSummary] = useState('');
  const [aiExtractedOffers, setAiExtractedOffers] = useState([]);
  const [aiSelectedRowIds, setAiSelectedRowIds] = useState([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [bulkHourModalOpen, setBulkHourModalOpen] = useState(false);
  const [bulkOpenHour, setBulkOpenHour] = useState('');
  const [bulkCapHour, setBulkCapHour] = useState('10h');
  const [form] = Form.useForm();
  const aiImageInputRef = useRef(null);

  useEffect(() => {
    setExpandedFolders({});
    setActiveFolderFilter('all');
    setSearchText('');
  }, [activeGroup?.id]);

  useEffect(() => {
    const validIds = new Set(campaigns.map((c) => c.id));
    setSelectedRowKeys((prev) => prev.filter((id) => validIds.has(id)));
  }, [campaigns]);

  const persistedCustomFolders = useMemo(
    () => sanitizeCustomFolders(customFolders),
    [customFolders]
  );

  const duplicateCodes = useMemo(() => findDuplicateOfferCodes(campaigns), [campaigns]);

  const pastePreview = useMemo(() => {
    if (!pasteText.trim()) return null;
    return parseQuickPastedOffers(pasteText, campaigns);
  }, [pasteText, campaigns]);

  const eligibilityTypeValue = Form.useWatch('eligibilityType', form);
  const formFolderGroupValue = Form.useWatch('folderGroup', form);

  const sortedOffers = useMemo(() => sortOffersByPointsDesc(campaigns), [campaigns]);

  const allFolderGroups = useMemo(
    () => groupOffersByFolder(sortedOffers, persistedCustomFolders),
    [sortedOffers, persistedCustomFolders]
  );

  const availableFolderNames = useMemo(
    () => collectAvailableFolderGroups(campaigns, persistedCustomFolders),
    [campaigns, persistedCustomFolders]
  );

  useEffect(() => {
    if (
      activeFolderFilter !== 'all' &&
      !allFolderGroups.some((g) => g.folderName === activeFolderFilter)
    ) {
      setActiveFolderFilter('all');
    }
  }, [allFolderGroups, activeFolderFilter]);

  const filteredOffers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return sortedOffers.filter((c) => {
      const folderName = resolveOfferFolderGroup(c);
      if (activeFolderFilter !== 'all' && folderName !== activeFolderFilter) {
        return false;
      }
      if (!q) return true;
      return (
        String(c.code || '').toLowerCase().includes(q) ||
        String(c.name || '').toLowerCase().includes(q) ||
        String(folderName).toLowerCase().includes(q) ||
        String(c.openHour || getOfferOpenHour(c)).toLowerCase().includes(q) ||
        String(c.capHour || '').toLowerCase().includes(q) ||
        String(c.timeWindow || '').toLowerCase().includes(q)
      );
    });
  }, [sortedOffers, activeFolderFilter, searchText]);

  const displayedFolderGroups = useMemo(() => {
    const q = searchText.trim();
    const extra = !q
      ? activeFolderFilter === 'all'
        ? persistedCustomFolders
        : persistedCustomFolders.filter((f) => f === activeFolderFilter)
      : [];
    return groupOffersByFolder(filteredOffers, extra);
  }, [filteredOffers, persistedCustomFolders, searchText, activeFolderFilter]);

  const totalCap = filteredOffers
    .filter((c) => !c.hidden)
    .reduce((s, c) => s + (Number(c.totalCap) || 0), 0);
  const totalPoints = filteredOffers
    .filter((c) => !c.hidden)
    .reduce((s, c) => s + (Number(c.totalCap) || 0) * (Number(c.pointsPerCap) || 0), 0);
  const activeOfferCount = campaigns.filter((c) => !c.hidden).length;
  const hiddenOfferCount = campaigns.length - activeOfferCount;

  const openAddModal = (presetFolder = '') => {
    setEditingOffer(null);
    form.resetFields();
    form.setFieldsValue({
      code: '',
      name: '',
      folderGroup: presetFolder || (activeFolderFilter !== 'all' ? activeFolderFilter : ''),
      openHour: 'Cả ngày',
      capHour: '10h',
      totalCap: 5,
      pointsPerCap: 25,
      timeWindow: '10h (Cả ngày)',
      eligibilityType: 'all',
      eligibleMemberIds: [],
      condition: 'Tất cả thành viên',
      note: '',
      hidden: false,
    });
    setModalOpen(true);
  };

  const openEditModal = (offer) => {
    setEditingOffer(offer);
    form.setFieldsValue({
      code: offer.code,
      name: offer.name,
      folderGroup: sanitizeFolderGroupName(offer.folderGroup),
      openHour: offer.openHour || getOfferOpenHour(offer),
      capHour: offer.capHour || '10h',
      totalCap: offer.totalCap,
      pointsPerCap: offer.pointsPerCap,
      timeWindow: offer.timeWindow || 'Cả ngày',
      eligibilityType: offer.eligibilityType || 'all',
      eligibleMemberIds: offer.eligibleMemberIds || [],
      condition: offer.condition || 'Tất cả thành viên',
      note: offer.note || '',
      hidden: Boolean(offer.hidden),
    });
    setModalOpen(true);
  };

  const handleSaveForm = async () => {
    try {
      const values = await form.validateFields();
      const condLabel =
        values.eligibilityType === 'exclude_new'
          ? 'Không áp dụng cho thành viên mới'
          : values.eligibilityType === 'custom'
          ? `Chỉ định ${values.eligibleMemberIds?.length || 0} thành viên`
          : values.condition?.trim() || 'Tất cả thành viên';

      const cleanCapHour = values.capHour?.trim() || '10h';
      const cleanTimeWindow = values.timeWindow?.trim() || 'Cả ngày';
      const cleanOpenHour =
        values.openHour?.trim() ||
        getOfferOpenHour({ capHour: cleanCapHour, timeWindow: cleanTimeWindow });

      const cleanFolderGroup = sanitizeFolderGroupName(values.folderGroup);

      const payload = {
        code: values.code.trim(),
        name: values.name.trim(),
        openHour: cleanOpenHour,
        capHour: cleanCapHour,
        totalCap: Math.max(0, Math.round(Number(values.totalCap ?? 0))),
        pointsPerCap: Math.round(Number(values.pointsPerCap)),
        timeWindow: cleanTimeWindow,
        eligibilityType: values.eligibilityType || 'all',
        eligibleMemberIds: values.eligibilityType === 'custom' ? values.eligibleMemberIds || [] : [],
        condition: condLabel,
        note: values.note?.trim() || '',
        hidden: Boolean(values.hidden),
        ...(cleanFolderGroup ? { folderGroup: cleanFolderGroup } : {}),
      };

      const normalizedCode = payload.code.trim().toLowerCase();
      const conflict = campaigns.find(
        (c) =>
          c.id !== editingOffer?.id &&
          String(c.code || '').trim().toLowerCase() === normalizedCode
      );
      if (conflict) {
        onNotify('warning', `ID offer "${payload.code}" đã tồn tại (${conflict.name}). Vui lòng sửa offer cũ hoặc dùng ID khác.`);
        return;
      }

      if (editingOffer) {
        const { folderGroup: _removedFolder, ...editingBase } = editingOffer;
        const ok = await onUpdateCampaign({ ...editingBase, ...payload });
        if (!ok) return;
        onNotify('success', `Đã cập nhật offer ID ${payload.code}`);
      } else {
        const ok = await onAddCampaign({ id: createId('offer'), ...payload });
        if (!ok) return;
        onNotify('success', `Đã thêm offer ID ${payload.code}`);
      }
      setModalOpen(false);
    } catch {
      // inline validation
    }
  };

  const handleDeduplicateExisting = async () => {
    const { merged } = mergeOffersByCode([], campaigns);
    const removed = campaigns.length - merged.length;
    const ok = await onReplaceCampaigns(sortOffersByPointsDesc(merged));
    if (!ok) return;
    onNotify('success', `Đã gộp xong ${removed} offer trùng ID, giữ lại ${merged.length} offer duy nhất.`);
  };

  const handleBulkDelete = async () => {
    if (selectedRowKeys.length === 0) return;
    const selectedSet = new Set(selectedRowKeys);
    const remaining = campaigns.filter((c) => !selectedSet.has(c.id));
    const count = campaigns.length - remaining.length;
    const ok = await onReplaceCampaigns(remaining);
    if (!ok) return;
    setSelectedRowKeys([]);
    onNotify('success', `Đã xóa ${count} offer đã chọn.`);
  };

  const handleToggleHideOffer = async (offer, nextHidden) => {
    const ok = await onUpdateCampaign({ ...offer, hidden: Boolean(nextHidden) });
    if (!ok) return;
    onNotify(
      'success',
      nextHidden
        ? `Đã ẩn offer ID ${offer.code} khỏi bảng Chia CAP.`
        : `Đã hiện lại offer ID ${offer.code} bên Chia CAP.`
    );
  };

  const handleBulkToggleHidden = async (nextHidden) => {
    if (selectedRowKeys.length === 0) return;
    const selectedSet = new Set(selectedRowKeys);
    const updated = campaigns.map((c) =>
      selectedSet.has(c.id) ? { ...c, hidden: Boolean(nextHidden) } : c
    );
    const ok = await onReplaceCampaigns(updated);
    if (!ok) return;
    onNotify(
      'success',
      nextHidden
        ? `Đã ẩn ${selectedRowKeys.length} offer khỏi bảng Chia CAP.`
        : `Đã hiện lại ${selectedRowKeys.length} offer bên Chia CAP.`
    );
    setSelectedRowKeys([]);
  };

  const handleBulkUpdateCapHour = async () => {
    const nextHour = bulkCapHour.trim();
    const nextOpen = bulkOpenHour.trim();
    if (!nextHour || selectedRowKeys.length === 0) {
      onNotify('warning', 'Vui lòng nhập giờ CAP chung cần áp dụng.');
      return;
    }
    const selectedSet = new Set(selectedRowKeys);
    const updated = campaigns.map((c) =>
      selectedSet.has(c.id)
        ? {
            ...c,
            capHour: nextHour,
            ...(nextOpen ? { openHour: nextOpen } : {}),
          }
        : c
    );
    const ok = await onReplaceCampaigns(updated);
    if (!ok) return;
    onNotify(
      'success',
      `Đã đổi giờ CAP chung thành "${nextHour}"${nextOpen ? ` (mở: ${nextOpen})` : ''} cho ${selectedRowKeys.length} offer.`
    );
    setBulkHourModalOpen(false);
    setSelectedRowKeys([]);
  };

  const toggleFolderExpanded = (folderName) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderName]: !prev[folderName],
    }));
  };

  const handleToggleFolderSelection = (folderOffers) => {
    const folderIds = folderOffers.map((o) => o.id);
    const allSelected = folderIds.length > 0 && folderIds.every((id) => selectedRowKeys.includes(id));
    if (allSelected) {
      const folderSet = new Set(folderIds);
      setSelectedRowKeys((prev) => prev.filter((id) => !folderSet.has(id)));
    } else {
      setSelectedRowKeys((prev) => Array.from(new Set([...prev, ...folderIds])));
    }
  };

  const openCreateFolderModal = () => {
    setFolderModalMode('create');
    setTargetFolderValue('');
    setFolderModalOpen(true);
  };

  const openBulkMoveFolderModal = () => {
    setFolderModalMode('move');
    setTargetFolderValue(
      activeFolderFilter !== 'all' ? activeFolderFilter : availableFolderNames[0] || ''
    );
    setFolderModalOpen(true);
  };

  const handleConfirmFolderModal = async () => {
    if (folderSaving) return;
    const cleanName = sanitizeFolderGroupName(targetFolderValue);
    if (folderModalMode === 'create') {
      if (!cleanName) {
        onNotify('warning', 'Vui lòng nhập tên thư mục muốn tạo.');
        return;
      }
      const existingMatch = availableFolderNames.find(
        (n) => n.toLowerCase() === cleanName.toLowerCase()
      );
      const alreadyCustomPersisted = persistedCustomFolders.some(
        (n) => n.toLowerCase() === cleanName.toLowerCase()
      );
      const finalName = existingMatch || cleanName;
      if (!alreadyCustomPersisted) {
        setFolderSaving(true);
        const ok = await onCreateFolder?.(finalName);
        setFolderSaving(false);
        if (!ok) return;
      }
      setViewMode('grouped');
      setActiveFolderFilter(finalName);
      setExpandedFolders((prev) => ({ ...prev, [finalName]: true }));
      setFolderModalOpen(false);
      onNotify('success', `Đã lưu thư mục "${finalName}" cho ${activeGroup?.name || 'nhóm'}.`);
      return;
    }

    if (selectedRowKeys.length === 0) return;
    setFolderSaving(true);
    const ok = await onMoveOffersToFolder?.(selectedRowKeys, cleanName);
    setFolderSaving(false);
    if (!ok) return;
    setFolderModalOpen(false);
    setSelectedRowKeys([]);
    onNotify(
      'success',
      cleanName
        ? `Đã chuyển ${selectedRowKeys.length} offer vào thư mục "${cleanName}".`
        : `Đã đặt lại ${selectedRowKeys.length} offer về chế độ tự phân nhóm theo tên.`
    );
  };

  const handleOpenRenameFolder = (folderName) => {
    setRenameModalFolder(folderName);
    setRenameTargetValue(folderName);
  };

  const handleConfirmRenameFolder = async () => {
    if (folderSaving) return;
    const oldName = sanitizeFolderGroupName(renameModalFolder);
    const nextName = sanitizeFolderGroupName(renameTargetValue);
    if (!oldName || !nextName) {
      onNotify('warning', 'Vui lòng nhập tên thư mục hợp lệ.');
      return;
    }
    if (oldName === nextName) {
      setRenameModalFolder(null);
      return;
    }
    setFolderSaving(true);
    const ok = await onRenameFolder?.(oldName, nextName);
    setFolderSaving(false);
    if (!ok) return;
    if (activeFolderFilter === oldName) {
      setActiveFolderFilter(nextName);
    }
    setRenameModalFolder(null);
    onNotify('success', `Đã đổi tên thư mục "${oldName}" thành "${nextName}".`);
  };

  const handleDeleteEmptyFolder = async (folderName) => {
    const cleanName = sanitizeFolderGroupName(folderName);
    if (!cleanName) return;
    const ok = await onDeleteFolder?.(cleanName, 'move_to_other');
    if (!ok) return;
    if (activeFolderFilter === cleanName) {
      setActiveFolderFilter('all');
    }
    onNotify('success', `Đã xóa thư mục trống "${cleanName}".`);
  };

  const handleConfirmDeleteNonEmptyFolder = async (mode) => {
    if (folderSaving || !deleteFolderTarget?.folderName) return;
    const targetName = sanitizeFolderGroupName(deleteFolderTarget.folderName);
    if (!targetName) return;
    const offerCount = deleteFolderTarget.totalOffers || 0;
    const isOtherFolder = targetName.toLowerCase() === 'khác';
    const effectiveMode = isOtherFolder ? 'delete_offers' : mode;

    setFolderSaving(true);
    const ok = await onDeleteFolder?.(targetName, effectiveMode);
    setFolderSaving(false);
    if (!ok) return;

    if (activeFolderFilter === targetName) {
      setActiveFolderFilter('all');
    }
    setDeleteFolderTarget(null);
    onNotify(
      'success',
      effectiveMode === 'delete_offers'
        ? `Đã xóa thư mục "${targetName}" cùng ${offerCount} offer bên trong.`
        : `Đã xóa thư mục "${targetName}" và chuyển ${offerCount} offer sang "Khác".`
    );
  };

  const handleApplyQuickPaste = async (mode) => {
    if (!pastePreview || !pastePreview.ok) {
      onNotify('warning', pastePreview?.error || 'Vui lòng dán danh sách offer hợp lệ.');
      return;
    }

    const cleaned = pastePreview.offers.map(({ isExistingMatch, ...rest }) => rest);

    if (mode === 'replace') {
      const { merged } = mergeOffersByCode([], cleaned);
      const ok = await onReplaceCampaigns(sortOffersByPointsDesc(merged));
      if (!ok) return;
      setPasteModalOpen(false);
      setPasteText('');
      onNotify('success', `Đã thay thế toàn bộ bằng ${merged.length} offer vừa dán.`);
      return;
    }

    const { merged, updatedCount, addedCount } = mergeOffersByCode(campaigns, cleaned);
    const ok = await onReplaceCampaigns(sortOffersByPointsDesc(merged));
    if (!ok) return;
    setPasteModalOpen(false);
    setPasteText('');
    onNotify(
      'success',
      `Đã cập nhật ${updatedCount} offer và thêm mới ${addedCount} offer.`
    );
  };

  const readImageFileToDataUrl = (file) => {
    if (!file || !file.type?.startsWith('image/')) {
      onNotify('warning', 'Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP).');
      return;
    }
    if (file.size > 3.5 * 1024 * 1024) {
      onNotify('warning', 'Ảnh vượt quá giới hạn 3.5MB. Vui lòng cắt nhỏ hoặc nén nhẹ trước.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setAiImageDataUrl(String(reader.result || ''));
      setAiImageMime(file.type || 'image/png');
      setAiError('');
    };
    reader.readAsDataURL(file);
  };

  const handleAiPasteEvent = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          readImageFileToDataUrl(blob);
          return;
        }
      }
    }
  };

  const handleRunAiExtract = async () => {
    if (!activeGroup?.id) return;
    if (!aiInputText.trim() && !aiImageDataUrl) {
      setAiError('Vui lòng dán tin nhắn giao kèo hoặc tải/dán ảnh bảng Offer trước khi phân tích.');
      return;
    }
    setAiLoading(true);
    setAiError('');
    setAiSummary('');
    try {
      const res = await aiParseOffers({
        groupId: activeGroup.id,
        text: aiInputText,
        imageBase64: aiImageDataUrl,
        mimeType: aiImageMime,
        existingOffers: campaigns.map((c) => ({
          code: c.code,
          name: c.name,
          openHour: c.openHour || getOfferOpenHour(c),
          capHour: c.capHour,
          pointsPerCap: c.pointsPerCap,
        })),
      });
      if (!res.ok) {
        if (res.status === 401) {
          onRequestReauth?.();
        }
        setAiError(res.error || 'AI không thể phân tích dữ liệu Offer.');
        return;
      }

      const normalized = normalizeAiParsedOffers(res.data?.offers || [], campaigns);
      if (normalized.offers.length === 0) {
        setAiError('AI chưa trích xuất được Offer nào từ nội dung trên. Hãy bổ sung rõ hơn mã Offer và số CAP.');
        setAiExtractedOffers([]);
        setAiSelectedRowIds([]);
        return;
      }

      setAiSummary(String(res.data?.summary || ''));
      setAiExtractedOffers(normalized.offers);
      setAiSelectedRowIds(normalized.offers.map((o) => o.id));
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAiExtracted = async (mode) => {
    const picked = aiExtractedOffers
      .filter((o) => aiSelectedRowIds.includes(o.id))
      .map(({ isExistingMatch, ...rest }) => rest);
    if (picked.length === 0) {
      onNotify('warning', 'Vui lòng tích chọn ít nhất 1 Offer để lưu.');
      return;
    }

    if (mode === 'replace') {
      const { merged } = mergeOffersByCode([], picked);
      const ok = await onReplaceCampaigns(sortOffersByPointsDesc(merged));
      if (!ok) return;
      setAiModalOpen(false);
      onNotify('success', `Đã thay thế toàn bộ bằng ${merged.length} offer từ AI.`);
      return;
    }

    const { merged, updatedCount, addedCount } = mergeOffersByCode(campaigns, picked);
    const ok = await onReplaceCampaigns(sortOffersByPointsDesc(merged));
    if (!ok) return;
    setAiModalOpen(false);
    onNotify('success', `AI đã cập nhật ${updatedCount} offer và thêm mới ${addedCount} offer.`);
  };

  const columns = [
    {
      title: 'ID',
      dataIndex: 'code',
      key: 'code',
      width: 76,
      render: (code) => <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">{code}</span>,
    },
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      width: 220,
      render: (name, offer) => (
        <div>
          <div className={`font-medium ${offer.hidden ? 'text-slate-400 dark:text-slate-500 line-through' : 'text-slate-900 dark:text-slate-100'}`}>
            {name}
          </div>
          {offer.hidden && (
            <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400 mt-0.5">
              Đang ẩn khỏi bảng Chia CAP
            </div>
          )}
          {offer.note && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{offer.note}</div>}
        </div>
      ),
    },
    {
      title: 'Giờ mở',
      dataIndex: 'openHour',
      key: 'openHour',
      align: 'center',
      width: 96,
      render: (openHour, offer) => (
        <span className="font-tabular font-medium text-slate-700 dark:text-slate-300 text-xs whitespace-nowrap">
          {openHour || getOfferOpenHour(offer)}
        </span>
      ),
    },
    {
      title: 'Giờ CAP chung',
      dataIndex: 'capHour',
      key: 'capHour',
      align: 'center',
      width: 112,
      render: (capHour) => (
        <span className="inline-flex items-center gap-1 font-tabular font-semibold text-slate-800 dark:text-slate-200 text-xs whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
          {capHour || '-'}
        </span>
      ),
    },
    {
      title: 'Số CAP',
      dataIndex: 'totalCap',
      key: 'totalCap',
      align: 'right',
      width: 78,
      render: (val) => <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">{val}</span>,
    },
    {
      title: 'Điểm/CAP',
      dataIndex: 'pointsPerCap',
      key: 'pointsPerCap',
      align: 'right',
      width: 96,
      render: (val) => (
        <span className="font-tabular font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
          {val} point
        </span>
      ),
    },
    {
      title: 'Tổng điểm',
      key: 'totalPoints',
      align: 'right',
      width: 106,
      render: (_, offer) => (
        <span className="font-tabular font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
          {(Number(offer.totalCap) * Number(offer.pointsPerCap)).toLocaleString('vi-VN')} point
        </span>
      ),
    },
    {
      title: 'Điều kiện tham gia',
      dataIndex: 'condition',
      key: 'condition',
      width: 145,
      render: (cond, offer) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {offer.eligibilityType === 'exclude_new'
            ? 'Trừ thành viên mới'
            : offer.eligibilityType === 'custom'
            ? `Chỉ định (${offer.eligibleMemberIds?.length || 0} người)`
            : cond || 'Tất cả thành viên'}
        </span>
      ),
    },
    {
      title: 'Hiển thị',
      dataIndex: 'hidden',
      key: 'hidden',
      align: 'center',
      width: 112,
      render: (isHidden, offer) => {
        const isVisible = !isHidden;
        return (
          <div className="inline-flex items-center justify-center gap-1.5">
            {canEdit && (
              <Switch
                size="small"
                checked={isVisible}
                aria-label={`${isVisible ? 'Ẩn' : 'Hiện'} offer ${offer.code} khỏi chia CAP`}
                onChange={(checked) => handleToggleHideOffer(offer, !checked)}
              />
            )}
            <span
              className={`text-xs font-medium whitespace-nowrap ${
                isVisible ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {isVisible ? 'Đang bật' : 'Đang ẩn'}
            </span>
          </div>
        );
      },
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'right',
      width: 86,
      render: (_, offer) =>
        canEdit ? (
          <div className="flex items-center justify-end gap-1">
            <Button
              type="text"
              size="small"
              aria-label={`Sửa offer ${offer.code}`}
              icon={<Pencil className="w-4 h-4 text-slate-600 dark:text-slate-300" />}
              onClick={() => openEditModal(offer)}
            />
            <Popconfirm
              title="Xóa offer này?"
              description={`Bạn có chắc muốn xóa offer ID ${offer.code}?`}
              okText="Xóa"
              cancelText="Hủy"
              okButtonProps={{ danger: true }}
              onConfirm={() => onDeleteCampaign(offer.id)}
            >
              <Button
                type="text"
                size="small"
                danger
                aria-label={`Xóa offer ${offer.code}`}
                icon={<Trash2 className="w-4 h-4" />}
              />
            </Popconfirm>
          </div>
        ) : (
          <span className="text-xs text-slate-400 dark:text-slate-500">Chỉ xem</span>
        ),
    },
  ];

  const flatColumns = useMemo(
    () => [
      ...columns.slice(0, 2),
      {
        title: 'Thư mục',
        key: 'folderGroup',
        width: 126,
        render: (_, offer) => (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
            <Folder className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
            {resolveOfferFolderGroup(offer)}
          </span>
        ),
      },
      ...columns.slice(2),
    ],
    [columns]
  );

  return (
    <div className="flex flex-col gap-5">
      {!canEdit && (
        <Alert
          type="info"
          showIcon
          title={`Chế độ xem offer – ${activeGroup?.name}`}
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>Đăng nhập tài khoản Leader của nhóm để thêm, sửa, xóa hoặc sắp xếp thư mục offer.</span>
              <Button size="small" type="primary" icon={<KeyRound className="w-3.5 h-3.5" />} onClick={onOpenLogin}>
                Đăng nhập Leader
              </Button>
            </div>
          }
        />
      )}

      {/* Toolbar */}
      <section className="cap-card p-4 flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              placeholder="Tìm theo ID, Name, thư mục, giờ CAP chung..."
              prefix={<Search className="w-4 h-4 text-slate-400" />}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              allowClear
              className="w-full sm:w-80"
            />
            <div className="text-xs text-slate-500 dark:text-slate-400 font-tabular flex flex-wrap items-center gap-2">
              <span>
                {hiddenOfferCount > 0
                  ? `${activeOfferCount}/${campaigns.length} offer đang bật (${hiddenOfferCount} đang ẩn) · ${totalCap} CAP · ${totalPoints.toLocaleString('vi-VN')} point`
                  : `${filteredOffers.length} offer · ${allFolderGroups.length} thư mục · ${totalCap} CAP · ${totalPoints.toLocaleString('vi-VN')} point`}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Chế độ hiển thị offer"
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'grouped'}
                onClick={() => setViewMode('grouped')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'grouped'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                <span>Theo thư mục</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'flat'}
                onClick={() => setViewMode('flat')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'flat'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Danh sách</span>
              </button>
            </div>

            {canEdit && (
              <>
                <Button
                  icon={<FolderPlus className="w-4 h-4" />}
                  onClick={openCreateFolderModal}
                  className="whitespace-nowrap shrink-0"
                >
                  Tạo thư mục
                </Button>
                <Button
                  icon={<Sparkles className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />}
                  onClick={() => {
                    setAiError('');
                    setAiSummary('');
                    setAiExtractedOffers([]);
                    setAiSelectedRowIds([]);
                    setAiModalOpen(true);
                  }}
                  className="whitespace-nowrap shrink-0"
                >
                  AI Nhập từ Ảnh / Tin nhắn
                </Button>
                <Button
                  icon={<ClipboardPaste className="w-4 h-4" />}
                  onClick={() => {
                    setPasteText('');
                    setPasteModalOpen(true);
                  }}
                  className="whitespace-nowrap shrink-0"
                >
                  Dán từ Sheet
                </Button>
                <Button
                  type="primary"
                  icon={<Plus className="w-4 h-4" />}
                  onClick={() => openAddModal()}
                  className="font-medium whitespace-nowrap shrink-0"
                >
                  Thêm offer
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Folder Group Filter Strip */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1 whitespace-nowrap">
            Thư mục:
          </span>
          <button
            type="button"
            aria-pressed={activeFolderFilter === 'all'}
            onClick={() => setActiveFolderFilter('all')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer font-tabular ${
              activeFolderFilter === 'all'
                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <span>Tất cả</span>
            <span className={activeFolderFilter === 'all' ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'}>
              {campaigns.length}
            </span>
          </button>
          {allFolderGroups.map((group) => {
            const isActive = activeFolderFilter === group.folderName;
            return (
              <button
                key={group.folderName}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveFolderFilter(isActive ? 'all' : group.folderName)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer font-tabular ${
                  isActive
                    ? 'bg-[#EFF6FF] dark:bg-blue-950/60 text-[#1D4ED8] dark:text-blue-300 border-[#2563EB] dark:border-blue-500 font-semibold'
                    : 'bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Folder className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#2563EB] dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}`} aria-hidden="true" />
                <span>{group.folderName}</span>
                <span className={isActive ? 'text-[#2563EB] dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}>
                  {group.totalOffers}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {canEdit && duplicateCodes.length > 0 && (
        <Alert
          type="warning"
          showIcon
          title={`Phát hiện ${duplicateCodes.length} ID offer bị trùng (${duplicateCodes
            .slice(0, 5)
            .map((d) => `${d.code} (×${d.count})`)
            .join(', ')}${duplicateCodes.length > 5 ? '...' : ''})`}
          description={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span>Nhấn "Gộp ID trùng" để giữ lại bản mới nhất cho từng ID và tránh chia trùng CAP.</span>
              <Button size="small" type="primary" onClick={handleDeduplicateExisting}>
                Gộp ID trùng
              </Button>
            </div>
          }
        />
      )}

      {/* Bulk Selection Bar */}
      {canEdit && selectedRowKeys.length > 0 && (
        <section className="px-4 py-2.5 rounded-xl bg-[#EFF6FF] dark:bg-blue-950/45 border border-blue-200 dark:border-blue-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 font-tabular">
            Đã chọn <strong className="text-[#1D4ED8] dark:text-blue-400">{selectedRowKeys.length}</strong> offer
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="small" onClick={() => setSelectedRowKeys([])}>
              Bỏ chọn
            </Button>
            <Button
              size="small"
              icon={<FolderInput className="w-3.5 h-3.5" />}
              onClick={openBulkMoveFolderModal}
            >
              Chuyển thư mục ({selectedRowKeys.length})
            </Button>
            <Button
              size="small"
              icon={<EyeOff className="w-3.5 h-3.5" />}
              onClick={() => handleBulkToggleHidden(true)}
            >
              Ẩn đã chọn ({selectedRowKeys.length})
            </Button>
            <Button
              size="small"
              icon={<Eye className="w-3.5 h-3.5" />}
              onClick={() => handleBulkToggleHidden(false)}
            >
              Hiện đã chọn ({selectedRowKeys.length})
            </Button>
            <Button
              size="small"
              icon={<Clock className="w-3.5 h-3.5" />}
              onClick={() => {
                setBulkOpenHour('');
                setBulkCapHour('10h');
                setBulkHourModalOpen(true);
              }}
            >
              Đổi giờ CAP chung ({selectedRowKeys.length})
            </Button>
            <Popconfirm
              title={`Xóa ${selectedRowKeys.length} offer đã chọn?`}
              description="Thao tác này sẽ xóa toàn bộ các offer đang tích chọn."
              okText="Xóa"
              cancelText="Hủy"
              okButtonProps={{ danger: true }}
              onConfirm={handleBulkDelete}
            >
              <Button size="small" danger icon={<Trash2 className="w-3.5 h-3.5" />}>
                Xóa đã chọn ({selectedRowKeys.length})
              </Button>
            </Popconfirm>
          </div>
        </section>
      )}

      {/* Offers List: Grouped by Folder OR Flat Table */}
      {viewMode === 'grouped' ? (
        displayedFolderGroups.length === 0 ? (
          <section className="cap-card px-5 py-12 text-center flex flex-col items-center justify-center gap-2.5">
            <FolderOpen className="w-8 h-8 text-slate-300 dark:text-slate-600" aria-hidden="true" />
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {campaigns.length === 0
                ? 'Chưa có offer nào. Nhấn "Thêm offer" hoặc "Dán từ Sheet" để bắt đầu.'
                : 'Không tìm thấy offer phù hợp trong thư mục hoặc từ khóa đang lọc.'}
            </div>
            {(searchText.trim() || activeFolderFilter !== 'all') && (
              <Button
                size="small"
                onClick={() => {
                  setSearchText('');
                  setActiveFolderFilter('all');
                }}
              >
                Xóa bộ lọc
              </Button>
            )}
          </section>
        ) : (
          <div className="flex flex-col gap-4">
            {displayedFolderGroups.map((group) => {
              const isCollapsed =
                !expandedFolders[group.folderName] &&
                !searchText.trim() &&
                activeFolderFilter === 'all';
              const folderOfferIds = group.offers.map((o) => o.id);
              const allFolderSelected =
                folderOfferIds.length > 0 &&
                folderOfferIds.every((id) => selectedRowKeys.includes(id));

              return (
                <section key={group.folderName} className="cap-card overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleFolderExpanded(group.folderName)}
                      className="flex items-center gap-2.5 text-left cursor-pointer group min-w-0"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                      )}
                      {isCollapsed ? (
                        <Folder className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                      ) : (
                        <FolderOpen className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" aria-hidden="true" />
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#1D4ED8] dark:group-hover:text-blue-400 truncate">
                        {group.folderName}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-tabular whitespace-nowrap">
                        {group.activeOffers}/{group.totalOffers} offer đang bật · {group.totalCap} CAP ·{' '}
                        {group.totalPoints.toLocaleString('vi-VN')} point
                      </span>
                    </button>

                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {group.offers.length > 0 && (
                          <Button
                            size="small"
                            onClick={() => handleToggleFolderSelection(group.offers)}
                            className="whitespace-nowrap"
                          >
                            {allFolderSelected ? 'Bỏ chọn nhóm' : 'Chọn cả nhóm'}
                          </Button>
                        )}
                        {(group.offers.length > 0 ||
                          persistedCustomFolders.some(
                            (f) => f.toLowerCase() === group.folderName.toLowerCase()
                          )) && (
                          <Button
                            size="small"
                            icon={<Pencil className="w-3.5 h-3.5" />}
                            onClick={() => handleOpenRenameFolder(group.folderName)}
                            className="whitespace-nowrap"
                          >
                            Đổi tên
                          </Button>
                        )}
                        {group.offers.length === 0 ? (
                          <Popconfirm
                            title={`Xóa thư mục "${group.folderName}"?`}
                            description="Thư mục này đang trống và sẽ bị xóa khỏi danh sách."
                            okText="Xóa"
                            cancelText="Hủy"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => handleDeleteEmptyFolder(group.folderName)}
                          >
                            <Button
                              size="small"
                              danger
                              icon={<Trash2 className="w-3.5 h-3.5" />}
                              className="whitespace-nowrap"
                            >
                              Xóa thư mục
                            </Button>
                          </Popconfirm>
                        ) : (
                          <Button
                            size="small"
                            danger
                            icon={<Trash2 className="w-3.5 h-3.5" />}
                            onClick={() =>
                              setDeleteFolderTarget({
                                folderName: group.folderName,
                                totalOffers: group.totalOffers,
                              })
                            }
                            className="whitespace-nowrap"
                          >
                            Xóa thư mục
                          </Button>
                        )}
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          icon={<Plus className="w-3.5 h-3.5" />}
                          onClick={() => openAddModal(group.folderName)}
                          className="whitespace-nowrap"
                        >
                          Thêm vào nhóm
                        </Button>
                      </div>
                    )}
                  </div>

                  {!isCollapsed && (
                    group.offers.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        Thư mục "{group.folderName}" chưa có offer nào. Bạn có thể tích chọn offer ở thư mục khác rồi bấm "Chuyển thư mục" hoặc bấm "Thêm vào nhóm".
                      </div>
                    ) : (
                      <div className="p-2 sm:p-3">
                        <Table
                          dataSource={group.offers}
                          columns={columns}
                          rowKey="id"
                          rowClassName={(record) => (record.hidden ? 'bg-slate-50/90 dark:bg-slate-800/40 opacity-65' : '')}
                          rowSelection={
                            canEdit
                              ? {
                                  selectedRowKeys,
                                  preserveSelectedRowKeys: true,
                                  onChange: (keys) => setSelectedRowKeys(keys),
                                }
                              : undefined
                          }
                          pagination={false}
                          size="middle"
                          scroll={{ x: 980 }}
                        />
                      </div>
                    )
                  )}
                </section>
              );
            })}
          </div>
        )
      ) : (
        <section className="cap-card p-4">
          <Table
            dataSource={filteredOffers}
            columns={flatColumns}
            rowKey="id"
            rowClassName={(record) => (record.hidden ? 'bg-slate-50/90 dark:bg-slate-800/40 opacity-65' : '')}
            rowSelection={
              canEdit
                ? {
                    selectedRowKeys,
                    preserveSelectedRowKeys: true,
                    onChange: (keys) => setSelectedRowKeys(keys),
                  }
                : undefined
            }
            pagination={false}
            size="middle"
            scroll={{ x: 1080 }}
            locale={{ emptyText: 'Chưa có offer nào. Nhấn "Thêm offer" để bắt đầu.' }}
          />
        </section>
      )}

      {/* Add/Edit Offer Modal */}
      <Modal
        title={editingOffer ? `Sửa offer ID ${editingOffer.code}` : 'Thêm offer mới'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSaveForm}
        okText={editingOffer ? 'Lưu thay đổi' : 'Thêm offer'}
        cancelText="Hủy"
        width={600}
      >
        <Form form={form} layout="vertical" className="mt-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item
              name="code"
              label="ID"
              rules={[{ required: true, message: 'Vui lòng nhập ID offer' }]}
            >
              <Input placeholder="Ví dụ: 1551" />
            </Form.Item>
            <Form.Item
              name="timeWindow"
              label="Thời gian thực hiện"
            >
              <Input placeholder="Ví dụ: 10h (Cả ngày)" />
            </Form.Item>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item
              name="openHour"
              label="Giờ mở offer"
              rules={[{ required: true, message: 'Nhập giờ mở offer (vd: Cả ngày, 20h)' }]}
            >
              <Input placeholder="Ví dụ: Cả ngày, 20h" />
            </Form.Item>
            <Form.Item
              name="capHour"
              label="Giờ CAP chung"
              rules={[{ required: true, message: 'Nhập giờ CAP chung (vd: 10h, 23h)' }]}
            >
              <Input placeholder="Ví dụ: 10h, 21h30, 23h" />
            </Form.Item>
          </div>

          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: 'Vui lòng nhập Name offer' }]}
          >
            <Input placeholder="Ví dụ: 21997905 - EverydayHealth - Diabetes Snacks" />
          </Form.Item>

          <Form.Item
            name="folderGroup"
            label="Thư mục (Group offer)"
            className="mb-2"
          >
            <Input placeholder="Để trống để tự động phân nhóm (vd: Group 47, Group 13, Khác)" />
          </Form.Item>
          <div className="flex flex-wrap items-center gap-1.5 mb-4">
            <button
              type="button"
              onClick={() => form.setFieldValue('folderGroup', '')}
              className={`px-2 py-0.5 rounded border text-xs cursor-pointer transition-colors ${
                !sanitizeFolderGroupName(formFolderGroupValue)
                  ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300 font-semibold'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              Tự động theo tên
            </button>
            {availableFolderNames.map((folderName) => {
              const active = sanitizeFolderGroupName(formFolderGroupValue) === folderName;
              return (
                <button
                  key={folderName}
                  type="button"
                  onClick={() => form.setFieldValue('folderGroup', folderName)}
                  className={`px-2 py-0.5 rounded border text-xs cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300 font-semibold'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {folderName}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item
              name="totalCap"
              label="Số CAP của cả nhóm"
              rules={[
                { required: true, message: 'Nhập số CAP' },
                { type: 'number', min: 0, message: 'Số CAP không được âm' },
              ]}
            >
              <InputNumber min={0} max={1000} precision={0} className="w-full" />
            </Form.Item>

            <Form.Item
              name="pointsPerCap"
              label="Điểm cho mỗi CAP (point)"
              rules={[
                { required: true, message: 'Nhập point/CAP' },
                { type: 'number', min: 1, message: 'Point/CAP phải lớn hơn 0' },
              ]}
            >
              <InputNumber min={1} max={10000} precision={0} className="w-full" />
            </Form.Item>
          </div>

          <Form.Item name="eligibilityType" label="Điều kiện tham gia">
            <Select
              options={[
                { value: 'all', label: 'Tất cả thành viên đang hoạt động' },
                { value: 'exclude_new', label: 'Không áp dụng cho thành viên mới' },
                { value: 'custom', label: 'Chọn thành viên đủ điều kiện cụ thể' },
              ]}
            />
          </Form.Item>

          {eligibilityTypeValue === 'custom' && (
            <Form.Item
              name="eligibleMemberIds"
              label="Danh sách thành viên đủ điều kiện"
              rules={[
                {
                  required: true,
                  type: 'array',
                  min: 1,
                  message: 'Vui lòng chọn ít nhất 1 thành viên',
                },
              ]}
            >
              <Select
                mode="multiple"
                placeholder="Chọn thành viên..."
                options={members.map((m) => ({
                  value: m.id,
                  label: `${m.name}${m.active === false ? ' (Tạm nghỉ)' : ''}`,
                }))}
              />
            </Form.Item>
          )}

          {eligibilityTypeValue === 'all' && (
            <Form.Item name="condition" label="Mô tả điều kiện (nếu có)">
              <Input placeholder="Ví dụ: Tất cả thành viên" />
            </Form.Item>
          )}

          <Form.Item name="note" label="Ghi chú">
            <Input.TextArea rows={2} placeholder="Ghi chú thêm cho offer..." />
          </Form.Item>

          <Form.Item
            name="hidden"
            label="Ẩn khỏi bảng Chia CAP (vẫn giữ lại trong Quản lý offer)"
            valuePropName="checked"
            className="mb-0"
          >
            <Switch checkedChildren="Đang ẩn" unCheckedChildren="Đang bật" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Create / Move Folder Modal */}
      <Modal
        title={
          folderModalMode === 'create'
            ? 'Tạo thư mục offer mới'
            : `Chuyển ${selectedRowKeys.length} offer vào thư mục`
        }
        open={folderModalOpen}
        onCancel={() => {
          if (!folderSaving) setFolderModalOpen(false);
        }}
        onOk={handleConfirmFolderModal}
        confirmLoading={folderSaving}
        okText={folderModalMode === 'create' ? 'Tạo thư mục' : 'Chuyển thư mục'}
        cancelText="Hủy"
        width={460}
      >
        <div className="py-2 flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="offer-folder-name-input" className="text-xs font-medium text-slate-700 dark:text-slate-200">
              {folderModalMode === 'create'
                ? 'Nhập tên thư mục mới (vd: Group 47, Group 13, Khác):'
                : 'Chọn thư mục có sẵn hoặc nhập tên thư mục mới:'}
            </label>
            <Input
              id="offer-folder-name-input"
              value={targetFolderValue}
              onChange={(e) => setTargetFolderValue(e.target.value)}
              onPressEnter={handleConfirmFolderModal}
              maxLength={60}
              placeholder="Ví dụ: Group 47"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {folderModalMode === 'move' && (
              <button
                type="button"
                onClick={() => setTargetFolderValue('')}
                className={`px-2.5 py-1 text-xs rounded border cursor-pointer transition-colors ${
                  !sanitizeFolderGroupName(targetFolderValue)
                    ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300 font-semibold'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                Tự phân loại theo tên offer
              </button>
            )}
            {availableFolderNames.map((folderName) => {
              const active = sanitizeFolderGroupName(targetFolderValue) === folderName;
              return (
                <button
                  key={folderName}
                  type="button"
                  onClick={() => setTargetFolderValue(folderName)}
                  className={`px-2.5 py-1 text-xs rounded border cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300 font-semibold'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {folderName}
                </button>
              );
            })}
          </div>
        </div>
      </Modal>

      {/* Rename Folder Modal */}
      <Modal
        title={`Đổi tên thư mục "${renameModalFolder || ''}"`}
        open={Boolean(renameModalFolder)}
        onCancel={() => {
          if (!folderSaving) setRenameModalFolder(null);
        }}
        onOk={handleConfirmRenameFolder}
        confirmLoading={folderSaving}
        okText="Lưu tên mới"
        cancelText="Hủy"
        width={420}
      >
        <div className="py-2 flex flex-col gap-2">
          <label htmlFor="rename-folder-input" className="text-xs font-medium text-slate-700 dark:text-slate-200">
            Tên thư mục mới (nếu trùng tên thư mục đã có, các offer sẽ được gộp chung):
          </label>
          <Input
            id="rename-folder-input"
            value={renameTargetValue}
            onChange={(e) => setRenameTargetValue(e.target.value)}
            onPressEnter={handleConfirmRenameFolder}
            maxLength={60}
            placeholder="Nhập tên thư mục mới..."
          />
        </div>
      </Modal>

      {/* Delete Non-Empty Folder Modal */}
      <Modal
        title={`Xóa thư mục "${deleteFolderTarget?.folderName || ''}"`}
        open={Boolean(deleteFolderTarget)}
        onCancel={() => {
          if (!folderSaving) setDeleteFolderTarget(null);
        }}
        footer={[
          <Button
            key="cancel"
            disabled={folderSaving}
            onClick={() => setDeleteFolderTarget(null)}
          >
            Hủy
          </Button>,
          ...(deleteFolderTarget?.folderName?.toLowerCase() !== 'khác'
            ? [
                <Button
                  key="move"
                  loading={folderSaving}
                  onClick={() => handleConfirmDeleteNonEmptyFolder('move_to_other')}
                >
                  Chỉ xóa thư mục (chuyển sang "Khác")
                </Button>,
              ]
            : []),
          <Button
            key="delete_all"
            type="primary"
            danger
            loading={folderSaving}
            onClick={() => handleConfirmDeleteNonEmptyFolder('delete_offers')}
          >
            Xóa thư mục &amp; {deleteFolderTarget?.totalOffers || 0} offer
          </Button>,
        ]}
        width={520}
      >
        <div className="py-2 flex flex-col gap-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          <p className="m-0">
            Thư mục <strong className="text-slate-900 dark:text-slate-100">{deleteFolderTarget?.folderName}</strong> hiện đang chứa{' '}
            <strong className="font-tabular text-slate-900 dark:text-slate-100">{deleteFolderTarget?.totalOffers || 0}</strong> offer.
          </p>
          <p className="m-0">
            {deleteFolderTarget?.folderName?.toLowerCase() === 'khác'
              ? 'Xác nhận sẽ xóa toàn bộ các offer đang nằm trong thư mục "Khác" khỏi Kho offer.'
              : 'Bạn có thể chỉ xóa thư mục (các offer sẽ được chuyển về nhóm "Khác") hoặc xóa luôn cả thư mục lẫn toàn bộ offer bên trong.'}
          </p>
        </div>
      </Modal>

      {/* Quick Paste Offers Modal */}
      <Modal
        title="Dán nhanh offer từ Google Sheets / Excel"
        open={pasteModalOpen}
        onCancel={() => setPasteModalOpen(false)}
        width={760}
        footer={[
          <Button key="cancel" onClick={() => setPasteModalOpen(false)}>
            Hủy
          </Button>,
          <Button
            key="replace"
            danger
            disabled={!pastePreview?.ok}
            onClick={() => handleApplyQuickPaste('replace')}
          >
            Thay thế toàn bộ
          </Button>,
          <Button
            key="merge"
            type="primary"
            disabled={!pastePreview?.ok}
            onClick={() => handleApplyQuickPaste('merge')}
          >
            Cập nhật &amp; Thêm mới
          </Button>,
        ]}
      >
        <div className="flex flex-col gap-3 py-1">
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 m-0">
            Copy trực tiếp các dòng từ Google Sheets hoặc Excel theo thứ tự cột:{' '}
            <strong className="text-slate-900 dark:text-slate-100">ID | Name | Giờ CAP chung | Tổng CAP | Điểm/CAP</strong>{' '}
            (hoặc chỉ 2 cột ID | Name, các thông số khác sẽ giữ theo offer cũ hoặc mặc định).
          </p>

          <Input.TextArea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={`Ví dụ (copy từ Sheet hoặc ngăn cách bởi Tab / dấu | ):\n1769\t21997905 - EverydayHealth\t10h\t8\t35\n2045\tNew Offer Campaign\t23h\t6\t25`}
            className="font-mono text-xs"
          />

          {pastePreview && !pastePreview.ok && (
            <Alert type="warning" showIcon title={pastePreview.error} />
          )}

          {pastePreview?.ok && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 font-tabular">
                <span>
                  Nhận diện <strong className="text-slate-900 dark:text-slate-100">{pastePreview.offers.length}</strong> offer hợp lệ
                  {' · '}
                  <strong className="text-[#2563EB] dark:text-blue-400">{pastePreview.matchedCount}</strong> trùng ID (sẽ cập nhật)
                  {' · '}
                  <strong className="text-emerald-700 dark:text-emerald-400">{pastePreview.newCount}</strong> thêm mới
                </span>
                {pastePreview.skippedCount > 0 && (
                  <span className="text-amber-700 dark:text-amber-400">Bỏ qua {pastePreview.skippedCount} dòng thiếu dữ liệu</span>
                )}
              </div>

              <Table
                dataSource={pastePreview.offers}
                rowKey="id"
                size="small"
                pagination={false}
                scroll={{ y: 210, x: 640 }}
                columns={[
                  {
                    title: 'ID',
                    dataIndex: 'code',
                    width: 80,
                    render: (v) => <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">{v}</span>,
                  },
                  {
                    title: 'Name',
                    dataIndex: 'name',
                    ellipsis: true,
                  },
                  {
                    title: 'Giờ mở',
                    dataIndex: 'openHour',
                    width: 84,
                    align: 'center',
                    render: (v, row) => <span className="font-tabular text-xs">{v || getOfferOpenHour(row)}</span>,
                  },
                  {
                    title: 'Giờ CAP chung',
                    dataIndex: 'capHour',
                    width: 108,
                    align: 'center',
                    render: (v) => <span className="font-tabular font-medium">{v}</span>,
                  },
                  {
                    title: 'CAP',
                    dataIndex: 'totalCap',
                    width: 66,
                    align: 'right',
                    render: (v) => <span className="font-tabular font-semibold">{v}</span>,
                  },
                  {
                    title: 'Điểm/CAP',
                    dataIndex: 'pointsPerCap',
                    width: 86,
                    align: 'right',
                    render: (v) => <span className="font-tabular">{v} point</span>,
                  },
                  {
                    title: 'Xử lý',
                    key: 'mode',
                    width: 96,
                    align: 'right',
                    render: (_, row) => (
                      <span
                        className={`text-xs font-semibold ${
                          row.isExistingMatch ? 'text-[#2563EB] dark:text-blue-400' : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {row.isExistingMatch ? 'Cập nhật' : 'Thêm mới'}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          )}
        </div>
      </Modal>

      {/* Bulk Change CAP Hour Modal */}
      <Modal
        title={`Đổi giờ mở & giờ CAP chung (${selectedRowKeys.length} offer)`}
        open={bulkHourModalOpen}
        onCancel={() => setBulkHourModalOpen(false)}
        onOk={handleBulkUpdateCapHour}
        okText="Áp dụng giờ mới"
        cancelText="Hủy"
        width={420}
      >
        <div className="py-2 flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Giờ mở offer (để trống nếu giữ nguyên từng offer):
            </span>
            <Input
              value={bulkOpenHour}
              onChange={(e) => setBulkOpenHour(e.target.value)}
              placeholder="Ví dụ: Cả ngày, 20h"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {['Cả ngày', '20h'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setBulkOpenHour(preset)}
                  className={`px-2.5 py-1 text-xs font-tabular font-medium rounded border cursor-pointer transition-colors ${
                    bulkOpenHour === preset
                      ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Giờ CAP chung áp dụng cho{' '}
              <strong className="font-tabular text-slate-900 dark:text-slate-100">{selectedRowKeys.length}</strong> offer đã chọn:
            </span>
            <Input
              value={bulkCapHour}
              onChange={(e) => setBulkCapHour(e.target.value)}
              placeholder="Ví dụ: 10h, 21h30, 23h"
              onPressEnter={handleBulkUpdateCapHour}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {['10h', '21h30', '23h'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setBulkCapHour(preset)}
                  className={`px-2.5 py-1 text-xs font-tabular font-medium rounded border cursor-pointer transition-colors ${
                    bulkCapHour === preset
                      ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* AI Offer Extraction Modal */}
      <Modal
        title="AI Trích xuất Offer từ Ảnh & Tin nhắn tiếng Việt"
        open={aiModalOpen}
        onCancel={() => setAiModalOpen(false)}
        width={860}
        footer={[
          <Button key="cancel" onClick={() => setAiModalOpen(false)}>
            Đóng
          </Button>,
          <Button
            key="replace"
            danger
            disabled={aiSelectedRowIds.length === 0 || aiLoading}
            onClick={() => handleApplyAiExtracted('replace')}
          >
            Thay thế toàn bộ ({aiSelectedRowIds.length})
          </Button>,
          <Button
            key="merge"
            type="primary"
            disabled={aiSelectedRowIds.length === 0 || aiLoading}
            onClick={() => handleApplyAiExtracted('merge')}
          >
            Cập nhật &amp; Thêm mới ({aiSelectedRowIds.length})
          </Button>,
        ]}
      >
        <div className="flex flex-col gap-3.5 py-1" onPaste={handleAiPasteEvent}>
          <input
            ref={aiImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) readImageFileToDataUrl(f);
            }}
          />

          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 m-0">
            Dán trực tiếp tin nhắn giao kèo bằng tiếng Việt và/hoặc dán ảnh (<kbd className="px-1 py-0.5 bg-slate-100 dark:bg-slate-800 rounded border border-slate-300 dark:border-slate-600 text-[11px]">Ctrl+V</kbd>) hoặc chọn ảnh chụp bảng Offer để AI tự tách mã, số CAP, điểm và điều kiện cho bạn kiểm tra trước khi lưu.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2 flex flex-col gap-1.5">
              <label htmlFor="ai-offer-text-input" className="text-xs font-medium text-slate-700 dark:text-slate-200">
                Tin nhắn / mô tả Offer (không bắt buộc nếu có ảnh)
              </label>
              <Input.TextArea
                id="ai-offer-text-input"
                rows={5}
                value={aiInputText}
                onChange={(e) => setAiInputText(e.target.value)}
                placeholder="Ví dụ: Nay chạy 1769 8 cap 35p giờ 10h; thêm con 936 6 cap 25p chốt 23h, không cho newbie..."
                className="text-xs"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">Ảnh chụp bảng Offer</span>
              {aiImageDataUrl ? (
                <div className="relative rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-1.5 flex flex-col items-center gap-1.5">
                  <img
                    src={aiImageDataUrl}
                    alt="Ảnh bảng Offer"
                    className="max-h-28 w-auto rounded object-contain"
                  />
                  <Button
                    size="small"
                    danger
                    type="text"
                    icon={<X className="w-3.5 h-3.5" />}
                    onClick={() => setAiImageDataUrl('')}
                  >
                    Bỏ ảnh
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => aiImageInputRef.current?.click()}
                  className="h-full min-h-[112px] rounded-lg border border-dashed border-slate-300 dark:border-slate-600 hover:border-[#2563EB] dark:hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/40 bg-slate-50 dark:bg-slate-800/60 flex flex-col items-center justify-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer transition-colors p-3 text-center"
                >
                  <ImagePlus className="w-5 h-5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                  <span className="font-medium">Chọn ảnh hoặc Ctrl+V</span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">PNG / JPG / WebP (&le; 3.5MB)</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <Button
              type="primary"
              icon={<Sparkles className="w-4 h-4" />}
              loading={aiLoading}
              onClick={handleRunAiExtract}
            >
              Phân tích bằng AI
            </Button>
            {aiSummary && (
              <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">{aiSummary}</span>
            )}
          </div>

          {aiError && <Alert type="error" showIcon title={aiError} />}

          {aiExtractedOffers.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="text-xs text-slate-600 dark:text-slate-300 font-tabular">
                AI nhận diện <strong className="text-slate-900 dark:text-slate-100">{aiExtractedOffers.length}</strong> offer — kiểm tra và chỉnh lại nhanh nếu cần trước khi lưu:
              </div>
              <Table
                dataSource={aiExtractedOffers}
                rowKey="id"
                size="small"
                pagination={false}
                rowSelection={{
                  selectedRowKeys: aiSelectedRowIds,
                  onChange: (keys) => setAiSelectedRowIds(keys),
                }}
                scroll={{ y: 230, x: 720 }}
                columns={[
                  {
                    title: 'Mã',
                    dataIndex: 'code',
                    width: 90,
                    render: (val, row, idx) => (
                      <Input
                        size="small"
                        value={val}
                        className="font-tabular font-semibold"
                        onChange={(e) => {
                          const v = e.target.value;
                          setAiExtractedOffers((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, code: v } : item))
                          );
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Tên Offer',
                    dataIndex: 'name',
                    render: (val, _row, idx) => (
                      <Input
                        size="small"
                        value={val}
                        onChange={(e) => {
                          const v = e.target.value;
                          setAiExtractedOffers((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, name: v } : item))
                          );
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Giờ mở',
                    dataIndex: 'openHour',
                    width: 90,
                    render: (val, _row, idx) => (
                      <Input
                        size="small"
                        value={val}
                        className="font-tabular"
                        onChange={(e) => {
                          const v = e.target.value;
                          setAiExtractedOffers((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, openHour: v } : item))
                          );
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Giờ CAP chung',
                    dataIndex: 'capHour',
                    width: 108,
                    render: (val, _row, idx) => (
                      <Input
                        size="small"
                        value={val}
                        className="font-tabular"
                        onChange={(e) => {
                          const v = e.target.value;
                          setAiExtractedOffers((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, capHour: v } : item))
                          );
                        }}
                      />
                    ),
                  },
                  {
                    title: 'CAP',
                    dataIndex: 'totalCap',
                    width: 78,
                    render: (val, _row, idx) => (
                      <InputNumber
                        size="small"
                        min={0}
                        max={1000}
                        value={val}
                        className="w-full font-tabular"
                        onChange={(v) => {
                          const parsed = Number(v);
                          const safeCap = Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
                          setAiExtractedOffers((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, totalCap: safeCap } : item))
                          );
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Điểm/CAP',
                    dataIndex: 'pointsPerCap',
                    width: 88,
                    render: (val, _row, idx) => (
                      <InputNumber
                        size="small"
                        min={1}
                        max={10000}
                        value={val}
                        className="w-full font-tabular"
                        onChange={(v) => {
                          setAiExtractedOffers((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, pointsPerCap: Number(v) || 1 } : item))
                          );
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Trạng thái',
                    key: 'mode',
                    width: 96,
                    render: (_, row) => (
                      <span
                        className={`text-xs font-semibold ${
                          row.isExistingMatch ? 'text-[#2563EB] dark:text-blue-400' : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {row.isExistingMatch ? 'Cập nhật' : 'Thêm mới'}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
