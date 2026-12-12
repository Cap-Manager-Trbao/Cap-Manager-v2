import React, { useEffect, useRef, useState } from 'react';
import { Checkbox, Form, Input, Modal } from 'antd';
import { KeyRound } from 'lucide-react';

export default function LoginModal({
  open,
  groups,
  preselectedGroup,
  onClose,
  onLogin,
}) {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const passwordInputRef = useRef(null);

  useEffect(() => {
    if (open) {
      form.resetFields();
      setRememberMe(false);
      if (preselectedGroup?.leaderAccount?.username) {
        form.setFieldsValue({
          username: preselectedGroup.leaderAccount.username,
          password: '',
        });
        const focusTimer = setTimeout(() => {
          passwordInputRef.current?.focus?.();
        }, 80);
        return () => clearTimeout(focusTimer);
      }
    }
    return undefined;
  }, [open, preselectedGroup, form]);

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const ok = await onLogin(values.username.trim(), values.password, rememberMe);
      if (ok) {
        onClose();
      }
    } catch {
      // validation error shown inline
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
          <span>Đăng nhập tài khoản Leader nhóm</span>
        </div>
      }
      open={open}
      centered
      destroyOnHidden
      onCancel={onClose}
      onOk={handleSubmit}
      confirmLoading={submitting}
      okText="Đăng nhập"
      cancelText="Hủy"
      width={440}
      styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
    >
      <div className="pt-2 flex flex-col gap-3">
        <Form form={form} layout="vertical" onFinish={handleSubmit}>
          <Form.Item
            name="username"
            label="Tên đăng nhập Leader"
            rules={[{ required: true, message: 'Vui lòng nhập tên đăng nhập' }]}
          >
            <Input placeholder="Ví dụ: leader1" autoComplete="username" />
          </Form.Item>

          <Form.Item
            name="password"
            label="Mật khẩu"
            rules={[{ required: true, message: 'Vui lòng nhập mật khẩu' }]}
            className="mb-2"
          >
            <Input.Password
              ref={passwordInputRef}
              placeholder="Nhập mật khẩu"
              autoComplete="current-password"
            />
          </Form.Item>

          <div className="mb-1">
            <Checkbox
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Ghi nhớ đăng nhập
            </Checkbox>
          </div>
        </Form>

        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 text-xs text-slate-600 dark:text-slate-300">
          <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">Các nhóm hiện có:</div>
          <div className="flex flex-col gap-1">
            {groups.map((g) => (
              <div key={g.id} className="flex items-center justify-between gap-2 font-tabular">
                <span>
                  {g.name}: <strong className="text-slate-700 dark:text-slate-200">{g.leaderAccount?.username}</strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    form.setFieldsValue({
                      username: g.leaderAccount?.username || '',
                      password: '',
                    })
                  }
                  className="text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer font-sans"
                >
                  Chọn tài khoản
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
