import React, { useState } from 'react';
import { Button, Modal } from 'antd';
import { Download, MoreVertical, Share, Smartphone, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';

export function PWAInstallButton({
  variant = 'header',
  alwaysShowGuideFallback = false,
  className = '',
  onInstalled,
}) {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isInAppWebView,
    installAction,
    install,
  } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  // Automatically suppress button when running in installed standalone mode
  if (isInstalled) {
    return null;
  }

  const canTrigger =
    installAction === 'prompt' ||
    installAction === 'ios_guide' ||
    installAction === 'browser_guide' ||
    alwaysShowGuideFallback;

  if (!canTrigger) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted && onInstalled) {
        onInstalled();
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleClick}
          data-testid="pwa-install-btn-sidebar"
          className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600/90 text-white hover:bg-emerald-500 transition-colors cursor-pointer whitespace-nowrap min-h-[40px] ${className}`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Cài App về điện thoại</span>
        </button>
      ) : variant === 'card' ? (
        <Button
          type="primary"
          icon={<Download className="w-4 h-4" />}
          onClick={handleClick}
          data-testid="pwa-install-btn-settings"
          className={`font-semibold whitespace-nowrap ${className}`}
        >
          {isInstallable ? 'Cài đặt App ngay' : 'Hướng dẫn cài App'}
        </Button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          data-testid="pwa-install-btn-header"
          aria-label="Cài ứng dụng Cap Manager về thiết bị"
          title="Cài ứng dụng Cap Manager về màn hình chính"
          className={`inline-flex items-center justify-center gap-1.5 h-8 sm:h-9 px-2.5 rounded-lg border border-emerald-200 dark:border-emerald-700/80 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${className}`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Cài App</span>
        </button>
      )}

      <Modal
        open={guideOpen}
        onCancel={() => setGuideOpen(false)}
        centered
        destroyOnHidden
        width="min(420px, 94vw)"
        styles={{ body: { maxHeight: '76vh', overflowY: 'auto', paddingRight: 6 } }}
        title={
          <span className="inline-flex items-center gap-2 text-base font-semibold">
            <Smartphone className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
            {isIOS ? 'Cài App trên iPhone / iPad' : 'Cài App Cap Manager miễn phí'}
          </span>
        }
        footer={[
          <Button key="close" type="primary" onClick={() => setGuideOpen(false)} block>
            Đã hiểu
          </Button>,
        ]}
      >
        <div className="flex flex-col gap-3 pt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          {isInAppWebView && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
              Bạn đang mở link bên trong ứng dụng chat (Zalo / Telegram / Facebook). Hãy bấm nút menu góc trên phải và chọn{' '}
              <strong>Mở bằng {isIOS ? 'Safari' : 'Chrome'}</strong> rồi thực hiện các bước bên dưới.
            </div>
          )}

          {isIOS ? (
            <ol className="m-0 pl-5 flex flex-col gap-2.5 leading-relaxed">
              <li>
                Mở trang web này bằng trình duyệt <strong>Safari</strong>.
              </li>
              <li>
                Chạm vào nút{' '}
                <strong className="inline-flex items-center gap-1 text-slate-900 dark:text-slate-100">
                  <Share className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" /> Chia sẻ (Share)
                </strong>{' '}
                ở thanh công cụ Safari.
              </li>
              <li>
                Cuộn xuống chọn <strong>Thêm vào MH chính (Add to Home Screen)</strong> rồi bấm{' '}
                <strong>Thêm</strong>.
              </li>
            </ol>
          ) : (
            <div className="flex flex-col gap-3 leading-relaxed">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  Trên điện thoại Android (Chrome / Edge):
                </div>
                <ol className="m-0 pl-4 flex flex-col gap-1">
                  <li>
                    Bấm biểu tượng{' '}
                    <MoreVertical className="w-3.5 h-3.5 inline text-slate-700 dark:text-slate-300" aria-hidden="true" />{' '}
                    ở góc trên bên phải Chrome.
                  </li>
                  <li>
                    Chọn <strong>Cài đặt ứng dụng</strong> hoặc <strong>Thêm vào màn hình chính</strong>.
                  </li>
                </ol>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  Trên iPhone / iPad (Safari):
                </div>
                <ol className="m-0 pl-4 flex flex-col gap-1">
                  <li>
                    Bấm nút <strong>Chia sẻ (Share)</strong> ở thanh dưới của Safari.
                  </li>
                  <li>
                    Chọn <strong>Thêm vào MH chính (Add to Home Screen)</strong> → <strong>Thêm</strong>.
                  </li>
                </ol>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-offline-indicator"
      className="fixed bottom-16 lg:bottom-4 left-3 right-3 sm:left-4 sm:right-auto z-50 flex items-center justify-center sm:justify-start gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Đang mất kết nối mạng — Đang hiển thị dữ liệu đã lưu</span>
    </div>
  );
}
