import React, { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Switch,
  Table,
} from 'antd';
import SafeSelect from './SafeSelect.jsx';
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  Clock,
  KeyRound,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderInput,
  ChevronDown,
  ChevronRight,
  LayoutList,
  Smartphone,
  Table2,
} from 'lucide-react';
import { useIsMobileViewport } from '../hooks/useViewport.ts';
import { getOfferOpenHour, sortOffersByPointsDesc } from '../utils/capAlgorithm.js';
import {
  findDuplicateOfferCodes,
  mergeOffersByCode,
} from '../utils/offerParser.js';
import {
  collectAvailableFolderGroups,
  groupOffersByFolder,
  resolveOfferFolderGroup,
  sanitizeCustomFolders,
  sanitizeFolderGroupName,
} from '../utils/offerGrouping.js';
import { createId } from '../utils/storage.js';

const OfferEditorModal = memo(function OfferEditorModal({
  open,
  editingOffer,
  presetFolder,
  activeFolderFilter,
  campaigns,
  members,
  availableFolderNames,
  onClose,
  onAddCampaign,
  onUpdateCampaign,
  onNotify,
}) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const eligibilityTypeValue = Form.useWatch('eligibilityType', form);
  const formFolderGroupValue = Form.useWatch('folderGroup', form);

  const initialValues = useMemo(() => {
    if (editingOffer) {
      return {
        code: editingOffer.code,
        name: editingOffer.name,
        folderGroup: sanitizeFolderGroupName(editingOffer.folderGroup),
        openHour: editingOffer.openHour || getOfferOpenHour(editingOffer),
        capHour: editingOffer.capHour || '10h',
        totalCap: editingOffer.totalCap,
        pointsPerCap: editingOffer.pointsPerCap,
        eligibilityType: editingOffer.eligibilityType || 'all',
        eligibleMemberIds: editingOffer.eligibleMemberIds || [],
        condition: editingOffer.condition || 'Tất cả thành viên',
        note: editingOffer.note || '',
        hidden: Boolean(editingOffer.hidden),
      };
    }
    return {
      code: '',
      name: '',
      folderGroup: presetFolder || (activeFolderFilter !== 'all' ? activeFolderFilter : ''),
      openHour: 'Cả ngày',
      capHour: '10h',
      totalCap: 5,
      pointsPerCap: 25,
      eligibilityType: 'all',
      eligibleMemberIds: [],
      condition: 'Tất cả thành viên',
      note: '',
      hidden: false,
    };
  }, [editingOffer, presetFolder, activeFolderFilter]);

  const effectiveEligibilityType = eligibilityTypeValue ?? initialValues.eligibilityType;
  const effectiveFolderGroup = formFolderGroupValue ?? initialValues.folderGroup;

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue(initialValues);
  }, [open, initialValues, form]);

  const handleSaveForm = async () => {
    if (saving) return;
    try {
      const values = await form.validateFields();
      const condLabel =
        values.eligibilityType === 'exclude_new'
          ? 'Không áp dụng cho thành viên mới'
          : values.eligibilityType === 'custom'
          ? `Chỉ định ${values.eligibleMemberIds?.length || 0} thành viên`
          : values.condition?.trim() || 'Tất cả thành viên';

      const cleanCapHour = values.capHour?.trim() || '10h';
      const cleanOpenHour =
        values.openHour?.trim() ||
        getOfferOpenHour({ capHour: cleanCapHour, timeWindow: editingOffer?.timeWindow || '' });
      const cleanTimeWindow = editingOffer?.timeWindow?.trim() || `${cleanCapHour} (${cleanOpenHour})`;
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

      setSaving(true);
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
      onClose();
    } catch {
      // inline validation
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editingOffer ? `Sửa offer ID ${editingOffer.code}` : 'Thêm offer mới'}
      open={open}
      centered
      destroyOnHidden
      confirmLoading={saving}
      onCancel={() => {
        if (!saving) onClose();
      }}
      onOk={handleSaveForm}
      okText={editingOffer ? 'Lưu thay đổi' : 'Thêm offer'}
      cancelText="Hủy"
      width={600}
      styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
    >
      <Form form={form} layout="vertical" initialValues={initialValues} className="mt-1 [&_.ant-form-item]:mb-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4">
          <Form.Item
            name="code"
            label="ID"
            rules={[{ required: true, message: 'Vui lòng nhập ID offer' }]}
          >
            <Input placeholder="Ví dụ: 1551" />
          </Form.Item>
          <Form.Item
            name="name"
            label="Name"
            className="sm:col-span-2"
            rules={[{ required: true, message: 'Vui lòng nhập Name offer' }]}
          >
            <Input placeholder="Ví dụ: 21997905 - EverydayHealth - Diabetes Snacks" />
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
            label="Giờ cap chung"
            rules={[{ required: true, message: 'Nhập giờ cap chung (vd: 10h, 23h)' }]}
          >
            <Input placeholder="Ví dụ: 10h, 21h30, 23h" />
          </Form.Item>
        </div>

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
              !sanitizeFolderGroupName(effectiveFolderGroup)
                ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] dark:border-blue-500 text-[#1D4ED8] dark:text-blue-300 font-semibold'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            Tự động theo tên
          </button>
          {availableFolderNames.map((folderName) => {
            const active = sanitizeFolderGroupName(effectiveFolderGroup) === folderName;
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
            label="Số cap của cả nhóm"
            rules={[
              { required: true, message: 'Nhập số cap' },
              { type: 'number', min: 0, message: 'Số cap không được âm' },
            ]}
          >
            <InputNumber min={0} max={1000} precision={0} className="w-full" style={{ width: '100%' }} />
          </Form.Item>

          <Form.Item
            name="pointsPerCap"
            label="Điểm cho mỗi cap (point)"
            rules={[
              { required: true, message: 'Nhập point/cap' },
              { type: 'number', min: 1, message: 'Point/cap phải lớn hơn 0' },
            ]}
          >
            <InputNumber min={1} max={10000} precision={0} className="w-full" style={{ width: '100%' }} />
          </Form.Item>
        </div>

        <Form.Item name="eligibilityType" label="Điều kiện tham gia">
          <SafeSelect
            className="w-full"
            options={[
              { value: 'all', label: 'Tất cả thành viên đang hoạt động' },
              { value: 'exclude_new', label: 'Không áp dụng cho thành viên mới' },
              { value: 'custom', label: 'Chọn thành viên đủ điều kiện cụ thể' },
            ]}
          />
        </Form.Item>

        {effectiveEligibilityType === 'custom' && (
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
            <SafeSelect
              mode="multiple"
              className="w-full"
              placeholder="Chọn thành viên..."
              options={members.map((m) => ({
                value: m.id,
                label: `${m.name}${m.active === false ? ' (Tạm nghỉ)' : ''}`,
              }))}
            />
          </Form.Item>
        )}

        {effectiveEligibilityType === 'all' && (
          <Form.Item name="condition" label="Mô tả điều kiện (nếu có)">
            <Input placeholder="Ví dụ: Tất cả thành viên" />
          </Form.Item>
        )}

        <Form.Item name="note" label="Ghi chú">
          <Input.TextArea rows={2} placeholder="Ghi chú thêm cho offer..." />
        </Form.Item>

        <Form.Item
          name="hidden"
          label="Ẩn khỏi bảng Chia cap (vẫn giữ lại trong Quản lý offer)"
          valuePropName="checked"
          className="mb-0"
        >
          <Switch checkedChildren="Đang ẩn" unCheckedChildren="Đang bật" />
        </Form.Item>
      </Form>
    </Modal>
  );
});

const FolderActionModal = memo(function FolderActionModal({
  open,
  mode,
  initialValue,
  selectedCount,
  availableFolderNames,
  onClose,
  onSubmit,
}) {
  const [targetFolderValue, setTargetFolderValue] = useState(initialValue || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTargetFolderValue(initialValue || '');
  }, [open, initialValue]);

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const done = await onSubmit(mode, targetFolderValue);
      if (done) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={
        mode === 'create'
          ? 'Tạo thư mục offer mới'
          : `Chuyển ${selectedCount} offer vào thư mục`
      }
      open={open}
      centered
      destroyOnHidden
      onCancel={() => {
        if (!saving) onClose();
      }}
      onOk={handleConfirm}
      confirmLoading={saving}
      okText={mode === 'create' ? 'Tạo thư mục' : 'Chuyển thư mục'}
      cancelText="Hủy"
      width={460}
    >
      <div className="py-2 flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="offer-folder-name-input" className="text-xs font-medium text-slate-700 dark:text-slate-200">
            {mode === 'create'
              ? 'Nhập tên thư mục mới (vd: Group 47, Group 13, Khác):'
              : 'Chọn thư mục có sẵn hoặc nhập tên thư mục mới:'}
          </label>
          <Input
            id="offer-folder-name-input"
            value={targetFolderValue}
            onChange={(e) => setTargetFolderValue(e.target.value)}
            onPressEnter={handleConfirm}
            maxLength={60}
            placeholder="Ví dụ: Group 47"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {mode === 'move' && (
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
  );
});

const RenameFolderModal = memo(function RenameFolderModal({
  folderName,
  onClose,
  onSubmit,
}) {
  const [renameTargetValue, setRenameTargetValue] = useState(folderName || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!folderName) return;
    setRenameTargetValue(folderName);
  }, [folderName]);

  const handleConfirm = async () => {
    if (saving || !folderName) return;
    setSaving(true);
    try {
      const done = await onSubmit(folderName, renameTargetValue);
      if (done) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Đổi tên thư mục "${folderName || ''}"`}
      open={Boolean(folderName)}
      centered
      destroyOnHidden
      onCancel={() => {
        if (!saving) onClose();
      }}
      onOk={handleConfirm}
      confirmLoading={saving}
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
          onPressEnter={handleConfirm}
          maxLength={60}
          placeholder="Nhập tên thư mục mới..."
        />
      </div>
    </Modal>
  );
});

const BulkHourModal = memo(function BulkHourModal({
  open,
  selectedCount,
  onClose,
  onSubmit,
}) {
  const [bulkOpenHour, setBulkOpenHour] = useState('');
  const [bulkCapHour, setBulkCapHour] = useState('10h');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBulkOpenHour('');
    setBulkCapHour('10h');
  }, [open]);

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const done = await onSubmit(bulkOpenHour, bulkCapHour);
      if (done) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Đổi giờ mở & giờ cap chung (${selectedCount} offer)`}
      open={open}
      centered
      destroyOnHidden
      confirmLoading={saving}
      onCancel={() => {
        if (!saving) onClose();
      }}
      onOk={handleConfirm}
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
            Giờ cap chung áp dụng cho{' '}
            <strong className="font-tabular text-slate-900 dark:text-slate-100">{selectedCount}</strong> offer đã chọn:
          </span>
          <Input
            value={bulkCapHour}
            onChange={(e) => setBulkCapHour(e.target.value)}
            placeholder="Ví dụ: 10h, 21h30, 23h"
            onPressEnter={handleConfirm}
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
  );
});

function CampaignsView({
  activeGroup,
  canEdit,
  onOpenLogin,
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
  const isMobileViewport = useIsMobileViewport();
  const [searchText, setSearchText] = useState('');
  const deferredSearchText = useDeferredValue(searchText);
  const [viewMode, setViewMode] = useState('grouped'); // 'grouped' | 'flat'
  const [mobileOffersLayout, setMobileOffersLayout] = useState('cards'); // 'cards' | 'table'
  const showMobileOfferCards = isMobileViewport && mobileOffersLayout === 'cards';
  const showFullOfferTable = !isMobileViewport || mobileOffersLayout === 'table';
  const [activeFolderFilter, setActiveFolderFilter] = useState('all');
  const [expandedFolders, setExpandedFolders] = useState({});
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderModalMode, setFolderModalMode] = useState('create'); // 'create' | 'move'
  const [folderModalInitialValue, setFolderModalInitialValue] = useState('');
  const [renameModalFolder, setRenameModalFolder] = useState(null);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState(null);
  const [folderSaving, setFolderSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState(null);
  const [modalPresetFolder, setModalPresetFolder] = useState('');
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [bulkHourModalOpen, setBulkHourModalOpen] = useState(false);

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
    const q = deferredSearchText.trim().toLowerCase();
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
  }, [sortedOffers, activeFolderFilter, deferredSearchText]);

  const displayedFolderGroups = useMemo(() => {
    const q = deferredSearchText.trim();
    const extra = !q
      ? activeFolderFilter === 'all'
        ? persistedCustomFolders
        : persistedCustomFolders.filter((f) => f === activeFolderFilter)
      : [];
    return groupOffersByFolder(filteredOffers, extra);
  }, [filteredOffers, persistedCustomFolders, deferredSearchText, activeFolderFilter]);

  const { totalCap, totalPoints } = useMemo(() => {
    let capSum = 0;
    let ptSum = 0;
    for (const c of filteredOffers) {
      if (c.hidden) continue;
      const cap = Number(c.totalCap) || 0;
      capSum += cap;
      ptSum += cap * (Number(c.pointsPerCap) || 0);
    }
    return { totalCap: capSum, totalPoints: ptSum };
  }, [filteredOffers]);
  const activeOfferCount = useMemo(
    () => campaigns.filter((c) => !c.hidden).length,
    [campaigns]
  );
  const hiddenOfferCount = campaigns.length - activeOfferCount;

  const openAddModal = useCallback((presetFolder = '') => {
    setEditingOffer(null);
    setModalPresetFolder(typeof presetFolder === 'string' ? presetFolder : '');
    setModalOpen(true);
  }, []);

  const openEditModal = useCallback((offer) => {
    setEditingOffer(offer);
    setModalPresetFolder('');
    setModalOpen(true);
  }, []);

  const closeEditorModal = useCallback(() => setModalOpen(false), []);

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

  const handleToggleHideOffer = useCallback(
    async (offer, nextHidden) => {
      const ok = await onUpdateCampaign({ ...offer, hidden: Boolean(nextHidden) });
      if (!ok) return;
      onNotify(
        'success',
        nextHidden
          ? `Đã ẩn offer ID ${offer.code} khỏi bảng Chia cap.`
          : `Đã hiện lại offer ID ${offer.code} bên Chia cap.`
      );
    },
    [onUpdateCampaign, onNotify]
  );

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
        ? `Đã ẩn ${selectedRowKeys.length} offer khỏi bảng Chia cap.`
        : `Đã hiện lại ${selectedRowKeys.length} offer bên Chia cap.`
    );
    setSelectedRowKeys([]);
  };

  const handleBulkUpdateCapHour = useCallback(
    async (rawOpenHour, rawCapHour) => {
      const nextHour = String(rawCapHour || '').trim();
      const nextOpen = String(rawOpenHour || '').trim();
      if (!nextHour || selectedRowKeys.length === 0) {
        onNotify('warning', 'Vui lòng nhập giờ cap chung cần áp dụng.');
        return false;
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
      if (!ok) return false;
      onNotify(
        'success',
        `Đã đổi giờ cap chung thành "${nextHour}"${nextOpen ? ` (mở: ${nextOpen})` : ''} cho ${selectedRowKeys.length} offer.`
      );
      setSelectedRowKeys([]);
      return true;
    },
    [campaigns, selectedRowKeys, onReplaceCampaigns, onNotify]
  );

  const toggleFolderExpanded = useCallback((folderName) => {
    startTransition(() => {
      setExpandedFolders((prev) => ({
        ...prev,
        [folderName]: !prev[folderName],
      }));
    });
  }, []);

  const handleToggleFolderSelection = useCallback(
    (folderOffers) => {
      const folderIds = folderOffers.map((o) => o.id);
      setSelectedRowKeys((prev) => {
        const allSelected = folderIds.length > 0 && folderIds.every((id) => prev.includes(id));
        if (allSelected) {
          const folderSet = new Set(folderIds);
          return prev.filter((id) => !folderSet.has(id));
        }
        return Array.from(new Set([...prev, ...folderIds]));
      });
    },
    []
  );

  const openCreateFolderModal = useCallback(() => {
    setFolderModalMode('create');
    setFolderModalInitialValue('');
    setFolderModalOpen(true);
  }, []);

  const openBulkMoveFolderModal = useCallback(() => {
    setFolderModalMode('move');
    setFolderModalInitialValue(
      activeFolderFilter !== 'all' ? activeFolderFilter : availableFolderNames[0] || ''
    );
    setFolderModalOpen(true);
  }, [activeFolderFilter, availableFolderNames]);

  const closeFolderModal = useCallback(() => setFolderModalOpen(false), []);
  const closeRenameModal = useCallback(() => setRenameModalFolder(null), []);
  const closeBulkHourModal = useCallback(() => setBulkHourModalOpen(false), []);

  const handleConfirmFolderModal = useCallback(
    async (mode, rawValue) => {
      const cleanName = sanitizeFolderGroupName(rawValue);
      if (mode === 'create') {
        if (!cleanName) {
          onNotify('warning', 'Vui lòng nhập tên thư mục muốn tạo.');
          return false;
        }
        const existingMatch = availableFolderNames.find(
          (n) => n.toLowerCase() === cleanName.toLowerCase()
        );
        const alreadyCustomPersisted = persistedCustomFolders.some(
          (n) => n.toLowerCase() === cleanName.toLowerCase()
        );
        const finalName = existingMatch || cleanName;
        if (!alreadyCustomPersisted) {
          const ok = await onCreateFolder?.(finalName);
          if (!ok) return false;
        }
        startTransition(() => {
          setViewMode('grouped');
          setActiveFolderFilter(finalName);
          setExpandedFolders((prev) => ({ ...prev, [finalName]: true }));
        });
        onNotify('success', `Đã lưu thư mục "${finalName}" cho ${activeGroup?.name || 'nhóm'}.`);
        return true;
      }

      if (selectedRowKeys.length === 0) return false;
      const ok = await onMoveOffersToFolder?.(selectedRowKeys, cleanName);
      if (!ok) return false;
      const movedCount = selectedRowKeys.length;
      setSelectedRowKeys([]);
      onNotify(
        'success',
        cleanName
          ? `Đã chuyển ${movedCount} offer vào thư mục "${cleanName}".`
          : `Đã đặt lại ${movedCount} offer về chế độ tự phân nhóm theo tên.`
      );
      return true;
    },
    [availableFolderNames, persistedCustomFolders, onCreateFolder, activeGroup?.name, selectedRowKeys, onMoveOffersToFolder, onNotify]
  );

  const handleOpenRenameFolder = useCallback((folderName) => {
    setRenameModalFolder(folderName);
  }, []);

  const handleConfirmRenameFolder = useCallback(
    async (rawOldName, rawNextName) => {
      const oldName = sanitizeFolderGroupName(rawOldName);
      const nextName = sanitizeFolderGroupName(rawNextName);
      if (!oldName || !nextName) {
        onNotify('warning', 'Vui lòng nhập tên thư mục hợp lệ.');
        return false;
      }
      if (oldName === nextName) {
        return true;
      }
      const ok = await onRenameFolder?.(oldName, nextName);
      if (!ok) return false;
      if (activeFolderFilter === oldName) {
        setActiveFolderFilter(nextName);
      }
      onNotify('success', `Đã đổi tên thư mục "${oldName}" thành "${nextName}".`);
      return true;
    },
    [onRenameFolder, activeFolderFilter, onNotify]
  );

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

  const rowSelection = useMemo(
    () =>
      canEdit
        ? {
            selectedRowKeys,
            preserveSelectedRowKeys: true,
            onChange: (keys) => setSelectedRowKeys(keys),
          }
        : undefined,
    [canEdit, selectedRowKeys]
  );

  const columns = useMemo(
    () => [
    {
      title: 'ID',
      dataIndex: 'code',
      key: 'code',
      width: 70,
      render: (code) => <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">{code}</span>,
    },
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      width: 205,
      render: (name, offer) => (
        <div title={offer.hidden ? `${name} (Đang ẩn khỏi bảng Chia cap)` : name}>
          <div className={`font-medium ${offer.hidden ? 'text-slate-400 dark:text-slate-500 line-through' : 'text-slate-900 dark:text-slate-100'}`}>
            {name}
          </div>
          {offer.note && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{offer.note}</div>}
        </div>
      ),
    },
    {
      title: 'Giờ mở',
      dataIndex: 'openHour',
      key: 'openHour',
      align: 'center',
      width: 84,
      render: (openHour, offer) => (
        <span className="font-tabular font-medium text-slate-700 dark:text-slate-300 text-xs whitespace-nowrap">
          {openHour || getOfferOpenHour(offer)}
        </span>
      ),
    },
    {
      title: 'Giờ cap chung',
      dataIndex: 'capHour',
      key: 'capHour',
      align: 'center',
      width: 98,
      render: (capHour) => (
        <span className="inline-flex items-center gap-1 font-tabular font-semibold text-slate-800 dark:text-slate-200 text-xs whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
          {capHour || '-'}
        </span>
      ),
    },
    {
      title: 'Số cap',
      dataIndex: 'totalCap',
      key: 'totalCap',
      align: 'right',
      width: 70,
      render: (val) => <span className="font-tabular font-semibold text-slate-900 dark:text-slate-100">{val}</span>,
    },
    {
      title: 'Điểm/cap',
      dataIndex: 'pointsPerCap',
      key: 'pointsPerCap',
      align: 'right',
      width: 86,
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
      width: 98,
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
      width: 132,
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
                aria-label={`${isVisible ? 'Ẩn' : 'Hiện'} offer ${offer.code} khỏi chia cap`}
                onChange={(checked) => handleToggleHideOffer(offer, !checked)}
              />
            )}
            <span
              className={`inline-block w-[56px] text-left text-xs font-medium whitespace-nowrap ${
                isVisible ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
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
      width: 80,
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
  ],
  [canEdit, onDeleteCampaign, openEditModal, handleToggleHideOffer]
  );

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
    <div className={`flex flex-col gap-5 ${canEdit && selectedRowKeys.length > 0 ? 'pb-24 lg:pb-20' : ''}`}>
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
      <section className="cap-card p-4 flex flex-col gap-3 min-w-0 w-full">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 m-0">
              Kho Offer ({activeGroup?.name || 'Nhóm'})
            </h2>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-tabular mt-0.5">
              {hiddenOfferCount > 0
                ? `${activeOfferCount}/${campaigns.length} offer đang bật (${hiddenOfferCount} đang ẩn) · ${totalCap} cap · ${totalPoints.toLocaleString('vi-VN')} point`
                : `${filteredOffers.length} offer · ${allFolderGroups.length} thư mục · ${totalCap} cap · ${totalPoints.toLocaleString('vi-VN')} point`}
            </div>
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                icon={<FolderPlus className="w-4 h-4" />}
                onClick={openCreateFolderModal}
                className="whitespace-nowrap shrink-0"
              >
                Tạo thư mục
              </Button>
              <Button
                type="primary"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => openAddModal()}
                className="font-medium whitespace-nowrap shrink-0"
              >
                Thêm offer
              </Button>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <Input
            placeholder="Tìm theo ID, Name, thư mục, giờ cap chung..."
            prefix={<Search className="w-4 h-4 text-slate-400" />}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            allowClear
            className="w-full sm:w-80"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Chế độ hiển thị offer"
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'grouped'}
                onClick={() => startTransition(() => setViewMode('grouped'))}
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
                onClick={() => startTransition(() => setViewMode('flat'))}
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

            <div className="inline-flex md:hidden items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => startTransition(() => setMobileOffersLayout('cards'))}
                aria-pressed={mobileOffersLayout === 'cards'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileOffersLayout === 'cards'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                Thu gọn
              </button>
              <button
                type="button"
                onClick={() => startTransition(() => setMobileOffersLayout('table'))}
                aria-pressed={mobileOffersLayout === 'table'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mobileOffersLayout === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                Bảng đầy đủ
              </button>
            </div>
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
            onClick={() => startTransition(() => setActiveFolderFilter('all'))}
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
                onClick={() => startTransition(() => setActiveFolderFilter(isActive ? 'all' : group.folderName))}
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
              <span>Nhấn "Gộp ID trùng" để giữ lại bản mới nhất cho từng ID và tránh chia trùng cap.</span>
              <Button size="small" type="primary" onClick={handleDeduplicateExisting}>
                Gộp ID trùng
              </Button>
            </div>
          }
        />
      )}

      {/* Floating Bulk Selection Bar (does not shift folder list vertically) */}
      {canEdit && selectedRowKeys.length > 0 && (
        <section
          aria-label="Thao tác hàng loạt với offer đã chọn"
          data-testid="offers-bulk-bar"
          className="fixed bottom-[64px] lg:bottom-5 left-1/2 -translate-x-1/2 lg:left-[calc(50%+128px)] z-40 w-[min(calc(100vw-24px),880px)] px-3.5 sm:px-4 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-blue-200 dark:border-blue-700/80 shadow-xl flex flex-wrap items-center justify-between gap-2"
        >
          <div className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 font-tabular whitespace-nowrap">
            Đã chọn <strong className="text-[#1D4ED8] dark:text-blue-400">{selectedRowKeys.length}</strong> offer
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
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
              onClick={() => setBulkHourModalOpen(true)}
            >
              Đổi giờ cap chung ({selectedRowKeys.length})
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
                ? 'Chưa có offer nào. Nhấn "Thêm offer" để bắt đầu.'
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
                !deferredSearchText.trim() &&
                activeFolderFilter === 'all';
              const folderOfferIds = group.offers.map((o) => o.id);
              const allFolderSelected =
                folderOfferIds.length > 0 &&
                folderOfferIds.every((id) => selectedRowKeys.includes(id));

              return (
                <section key={group.folderName} className="cap-card overflow-hidden min-w-0 w-full">
                  <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 lg:gap-3">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleFolderExpanded(group.folderName)}
                      className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2.5 text-left cursor-pointer group min-w-0 flex-1"
                    >
                      <div className="flex items-center gap-2 min-w-0">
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
                      </div>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-tabular pl-6 sm:pl-0 sm:whitespace-nowrap">
                        {group.activeOffers}/{group.totalOffers} offer đang bật · {group.totalCap} cap ·{' '}
                        {group.totalPoints.toLocaleString('vi-VN')} point
                      </span>
                    </button>

                    {canEdit && (
                      <div className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 shrink-0">
                        {group.offers.length > 0 && (
                          <Button
                            size="small"
                            onClick={() => handleToggleFolderSelection(group.offers)}
                            className="whitespace-nowrap min-w-[116px]"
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
                        {showMobileOfferCards && (
                          <div className="flex flex-col gap-2 md:hidden" data-testid="offers-mobile-cards">
                            {group.offers.map((offer) => {
                              const isSelected = selectedRowKeys.includes(offer.id);
                              const isVisible = !offer.hidden;
                              const openHour = offer.openHour || getOfferOpenHour(offer);
                              const offerPts = Number(offer.totalCap) * Number(offer.pointsPerCap);
                              const condLabel =
                                offer.eligibilityType === 'exclude_new'
                                  ? 'Trừ thành viên mới'
                                  : offer.eligibilityType === 'custom'
                                  ? `Chỉ định (${offer.eligibleMemberIds?.length || 0} người)`
                                  : '';

                              return (
                                <div
                                  key={offer.id}
                                  className={`p-3 rounded-xl border transition-colors ${
                                    offer.hidden
                                      ? 'bg-slate-50/80 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-70'
                                      : isSelected
                                      ? 'bg-blue-50/60 dark:bg-blue-950/30 border-blue-300 dark:border-blue-700'
                                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                                    <div className="flex items-center gap-2 min-w-0">
                                      {canEdit && (
                                        <Checkbox
                                          checked={isSelected}
                                          aria-label={`Chọn offer ${offer.code}`}
                                          onChange={(e) => {
                                            if (e.target.checked) {
                                              setSelectedRowKeys((prev) =>
                                                prev.includes(offer.id) ? prev : [...prev, offer.id]
                                              );
                                            } else {
                                              setSelectedRowKeys((prev) => prev.filter((id) => id !== offer.id));
                                            }
                                          }}
                                        />
                                      )}
                                      <span className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100">
                                        {offer.code}
                                      </span>
                                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-tabular truncate">
                                        · Mở: {openHour} · cap: {offer.capHour || '-'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {canEdit && (
                                        <Switch
                                          size="small"
                                          checked={isVisible}
                                          aria-label={`${isVisible ? 'Ẩn' : 'Hiện'} offer ${offer.code}`}
                                          onChange={(checked) => handleToggleHideOffer(offer, !checked)}
                                        />
                                      )}
                                      <span
                                        className={`text-[11px] font-medium ${
                                          isVisible
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-slate-400 dark:text-slate-500'
                                        }`}
                                      >
                                        {isVisible ? 'Bật' : 'Ẩn'}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="py-2">
                                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 leading-snug break-words">
                                      {offer.name}
                                    </div>
                                    {condLabel && (
                                      <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                                        {condLabel}
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                                    <div className="font-tabular text-xs">
                                      <strong className="text-slate-900 dark:text-slate-100">{offer.totalCap} cap</strong>
                                      <span className="text-slate-400 dark:text-slate-500"> · {offer.pointsPerCap} pt/cap · </span>
                                      <strong className="text-[#2563EB] dark:text-blue-400">
                                        {offerPts.toLocaleString('vi-VN')} pt
                                      </strong>
                                    </div>
                                    {canEdit && (
                                      <div className="flex items-center gap-1 shrink-0">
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
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {showFullOfferTable && (
                          <div className={mobileOffersLayout === 'cards' ? 'hidden md:block' : 'block'}>
                            <Table
                              dataSource={group.offers}
                              columns={columns}
                              rowKey="id"
                              tableLayout="fixed"
                              rowClassName={(record) => (record.hidden ? 'bg-slate-50/90 dark:bg-slate-800/40 opacity-65' : '')}
                              rowSelection={rowSelection}
                              pagination={false}
                              size="middle"
                              scroll={{ x: 1080 }}
                            />
                          </div>
                        )}
                      </div>
                    )
                  )}
                </section>
              );
            })}
          </div>
        )
      ) : (
        <section className="cap-card p-3 sm:p-4">
          {showMobileOfferCards && (
            <div className="flex flex-col gap-2 md:hidden" data-testid="offers-mobile-flat-cards">
              {filteredOffers.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Chưa có offer nào. Nhấn &quot;Thêm offer&quot; để bắt đầu.
                </div>
              ) : (
                filteredOffers.map((offer) => {
                  const isSelected = selectedRowKeys.includes(offer.id);
                  const isVisible = !offer.hidden;
                  const openHour = offer.openHour || getOfferOpenHour(offer);
                  const offerPts = Number(offer.totalCap) * Number(offer.pointsPerCap);
                  const folderName = resolveOfferFolderGroup(offer);
                  const condLabel =
                    offer.eligibilityType === 'exclude_new'
                      ? 'Trừ thành viên mới'
                      : offer.eligibilityType === 'custom'
                      ? `Chỉ định (${offer.eligibleMemberIds?.length || 0} người)`
                      : '';

                  return (
                    <div
                      key={offer.id}
                      className={`p-3 rounded-xl border transition-colors ${
                        offer.hidden
                          ? 'bg-slate-50/80 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-70'
                          : isSelected
                          ? 'bg-blue-50/60 dark:bg-blue-950/30 border-blue-300 dark:border-blue-700'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-2 min-w-0">
                          {canEdit && (
                            <Checkbox
                              checked={isSelected}
                              aria-label={`Chọn offer ${offer.code}`}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRowKeys((prev) =>
                                    prev.includes(offer.id) ? prev : [...prev, offer.id]
                                  );
                                } else {
                                  setSelectedRowKeys((prev) => prev.filter((id) => id !== offer.id));
                                }
                              }}
                            />
                          )}
                          <span className="font-tabular font-bold text-sm text-slate-900 dark:text-slate-100">
                            {offer.code}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-tabular truncate">
                            · Mở: {openHour} · cap: {offer.capHour || '-'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {canEdit && (
                            <Switch
                              size="small"
                              checked={isVisible}
                              aria-label={`${isVisible ? 'Ẩn' : 'Hiện'} offer ${offer.code}`}
                              onChange={(checked) => handleToggleHideOffer(offer, !checked)}
                            />
                          )}
                          <span
                            className={`text-[11px] font-medium ${
                              isVisible
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {isVisible ? 'Bật' : 'Ẩn'}
                          </span>
                        </div>
                      </div>

                      <div className="py-2">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 leading-snug break-words">
                          {offer.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                          <span>Thư mục: {folderName}</span>
                          {condLabel && (
                            <span className="text-amber-700 dark:text-amber-400">· {condLabel}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="font-tabular text-xs">
                          <strong className="text-slate-900 dark:text-slate-100">{offer.totalCap} cap</strong>
                          <span className="text-slate-400 dark:text-slate-500"> · {offer.pointsPerCap} pt/cap · </span>
                          <strong className="text-[#2563EB] dark:text-blue-400">
                            {offerPts.toLocaleString('vi-VN')} pt
                          </strong>
                        </div>
                        {canEdit && (
                          <div className="flex items-center gap-1 shrink-0">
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
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {showFullOfferTable && (
            <div className={mobileOffersLayout === 'cards' ? 'hidden md:block' : 'block'}>
              <Table
                dataSource={filteredOffers}
                columns={flatColumns}
                rowKey="id"
                tableLayout="fixed"
                rowClassName={(record) => (record.hidden ? 'bg-slate-50/90 dark:bg-slate-800/40 opacity-65' : '')}
                rowSelection={rowSelection}
                pagination={false}
                size="middle"
                scroll={{ x: 1206 }}
                locale={{ emptyText: 'Chưa có offer nào. Nhấn "Thêm offer" để bắt đầu.' }}
              />
            </div>
          )}
        </section>
      )}

      <OfferEditorModal
        open={modalOpen}
        editingOffer={editingOffer}
        presetFolder={modalPresetFolder}
        activeFolderFilter={activeFolderFilter}
        campaigns={campaigns}
        members={members}
        availableFolderNames={availableFolderNames}
        onClose={closeEditorModal}
        onAddCampaign={onAddCampaign}
        onUpdateCampaign={onUpdateCampaign}
        onNotify={onNotify}
      />

      <FolderActionModal
        open={folderModalOpen}
        mode={folderModalMode}
        initialValue={folderModalInitialValue}
        selectedCount={selectedRowKeys.length}
        availableFolderNames={availableFolderNames}
        onClose={closeFolderModal}
        onSubmit={handleConfirmFolderModal}
      />

      <RenameFolderModal
        folderName={renameModalFolder}
        onClose={closeRenameModal}
        onSubmit={handleConfirmRenameFolder}
      />

      {/* Delete Non-Empty Folder Modal */}
      <Modal
        title={`Xóa thư mục "${deleteFolderTarget?.folderName || ''}"`}
        open={Boolean(deleteFolderTarget)}
        centered
        destroyOnHidden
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

      <BulkHourModal
        open={bulkHourModalOpen}
        selectedCount={selectedRowKeys.length}
        onClose={closeBulkHourModal}
        onSubmit={handleBulkUpdateCapHour}
      />
    </div>
  );
}

export default memo(CampaignsView);
