import React, { useEffect, useState } from 'react';
import { Alert, Form, Input, Modal } from 'antd';
import { KeyRound } from 'lucide-react';

export default function ResetGroupPasswordModal({
  open,
  targetGroup,
  onClose,
  onSubmit,
}) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState('');

  useEffect(() => {
    if (open) {
      form.resetFields();
      setErrorText('');
    }
  }, [open, form, targetGroup?.id]);

  const handleOk = async () => {
    try {
      const values = await form.validateFields();
      setErrorText('');
      setLoading(true);
      const res = await onSubmit(targetGroup.id, values.newPassword);
      if (res?.ok) {
        form.resetFields();
        onClose();
      } else {
        setErrorText(res?.error || 'Không thể đặt lại mật khẩu cho nhóm này.');
      }
    } catch {
      // inline validation
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title={
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
          <span>Đặt lại mật khẩu Leader — {targetGroup?.name || 'Nhóm'}</span>
        </div>
      }
      open={open}
      onCancel={onClose}
      onOk={handleOk}
      confirmLoading={loading}
      okText="Đặt lại mật khẩu"
      cancelText="Hủy"
      destroyOnHidden
      centered
      width={440}
      styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
    >
      <div className="flex flex-col gap-3 pt-2">
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
          Tài khoản Leader:{' '}
          <strong className="text-slate-900 dark:text-slate-100 font-tabular">
            {targetGroup?.leaderAccount?.username || '—'}
          </strong>
          . Sau khi đặt lại mật khẩu, phiên đăng nhập cũ của nhóm này trên các thiết bị khác sẽ tự động đăng xuất.
        </div>

        {errorText && <Alert type="error" showIcon title={errorText} />}

        <Form form={form} layout="vertical">
          <Form.Item
            name="newPassword"
            label="Mật khẩu mới"
            rules={[
              { required: true, message: 'Vui lòng nhập mật khẩu mới' },
              { min: 6, message: 'Mật khẩu mới cần tối thiểu 6 ký tự' },
              { max: 128, message: 'Mật khẩu tối đa 128 ký tự' },
            ]}
          >
            <Input.Password
              placeholder="Tối thiểu 6 ký tự"
              autoComplete="new-password"
              onPressEnter={handleOk}
            />
          </Form.Item>

          <Form.Item
            name="confirmPassword"
            label="Xác nhận mật khẩu mới"
            dependencies={['newPassword']}
            style={{ marginBottom: 4 }}
            rules={[
              { required: true, message: 'Vui lòng xác nhận mật khẩu mới' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('newPassword') === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error('Mật khẩu xác nhận không khớp'));
                },
              }),
            ]}
          >
            <Input.Password
              placeholder="Nhập lại mật khẩu mới"
              autoComplete="new-password"
              onPressEnter={handleOk}
            />
          </Form.Item>
        </Form>
      </div>
    </Modal>
  );
}
