import React, { memo, useEffect, useMemo, useState } from 'react';
import { Button, Drawer } from 'antd';
import SafeSelect from './SafeSelect.jsx';
import {
  LayoutDashboard,
  SlidersHorizontal,
  Briefcase,
  Users,
  FolderKanban,
  History,
  Settings,
  Menu,
  KeyRound,
  LogOut,
  ShieldCheck,
  Eye,
  Sun,
  Moon,
  Clock,
  MoreHorizontal,
  Bell,
} from 'lucide-react';
import { formatVietnamRealtimeClock } from '../utils/storage.js';
import { useMediaQuery } from '../hooks/useViewport.ts';
import { OfflineIndicator } from './PWAInstallButton.jsx';

const RealtimeHeaderClock = memo(function RealtimeHeaderClock({ mobile = false }) {
  const [clock, setClock] = useState(() => formatVietnamRealtimeClock());

  useEffect(() => {
    const timer = setInterval(() => {
      setClock(formatVietnamRealtimeClock());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  if (mobile) {
    return (
      <div
        className="sm:hidden flex items-center gap-1.5 text-[11px] leading-tight whitespace-nowrap select-none text-slate-500 dark:text-slate-400"
        aria-label="Thời gian thực"
        data-testid="header-realtime-clock-mobile"
      >
        <time
          dateTime={clock.isoDateTime}
          className="font-tabular font-semibold text-slate-700 dark:text-slate-200"
        >
          {clock.timeStr}
        </time>
        <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
        <span className="font-tabular truncate">{clock.shortDate}</span>
      </div>
    );
  }

  return (
    <div
      className="hidden sm:flex items-center gap-2 justify-self-center whitespace-nowrap select-none"
      aria-label="Thời gian thực"
      data-testid="header-realtime-clock"
    >
      <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
      <time
        dateTime={clock.isoDateTime}
        className="font-tabular text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100"
      >
        {clock.timeStr}
      </time>
      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 hidden md:inline">
        {clock.fullDateLabel}
      </span>
      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden font-tabular">
        {clock.shortDate}
      </span>
    </div>
  );
});

const LEADER_MENU_ITEMS = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'distribute', label: 'Chia cap', icon: SlidersHorizontal },
  { key: 'campaigns', label: 'Quản lý offer', icon: Briefcase },
  { key: 'members', label: 'Thành viên & Ca làm', icon: Users },
  { key: 'groups', label: 'Nhóm & Leader', icon: FolderKanban },
  { key: 'history', label: 'Lịch sử', icon: History },
  { key: 'notifications', label: 'Bot & Thông báo', icon: Bell },
  { key: 'settings', label: 'Cài đặt', icon: Settings },
];

const VIEWER_MENU_ITEMS = [
  { key: 'dashboard', label: 'Xem chia cap', icon: LayoutDashboard },
  { key: 'members', label: 'Lịch làm việc', icon: Users },
  { key: 'groups', label: 'Nhóm & Leader', icon: FolderKanban },
  { key: 'history', label: 'Lịch sử', icon: History },
];

function LayoutShell({
  activeTab,
  onTabChange,
  groups,
  activeGroup,
  onSelectGroup,
  authSession,
  canEditActiveGroup,
  onOpenLogin,
  onOpenChangePassword,
  onLogout,
  isDarkMode = false,
  onToggleTheme,
  children,
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isSmallClockViewport = useMediaQuery('(max-width: 639px)', false);

  const menuItems = canEditActiveGroup ? LEADER_MENU_ITEMS : VIEWER_MENU_ITEMS;
  const activeItem = menuItems.find((item) => item.key === activeTab) || menuItems[0];
  const groupOptions = useMemo(
    () =>
      groups.map((g) => ({
        value: g.id,
        label: `${g.name} (${g.members?.length || 0} TV)`,
      })),
    [groups]
  );

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full">
      {/* Group Selector */}
      <div className="relative z-20 px-3.5 pt-4 pb-3 border-b border-slate-800/80">
        <label htmlFor={isMobile ? 'group-select-mobile' : 'group-select-desktop'} className="block text-[11px] font-medium text-slate-400 mb-1.5">
          Nhóm đang xem
        </label>
        <SafeSelect
          id={isMobile ? 'group-select-mobile' : 'group-select-desktop'}
          value={activeGroup?.id}
          onChange={(val) => {
            onSelectGroup(val);
            if (isMobile) setMobileMenuOpen(false);
          }}
          getPopupContainer={(trigger) => trigger.parentElement}
          popupMatchSelectWidth={true}
          className="w-full"
          size="middle"
          options={groupOptions}
        />
      </div>

      {/* Navigation */}
      <nav aria-label="Menu chính" className="flex-1 flex flex-col gap-1 px-3 py-3 overflow-y-auto cap-sidebar-scroll">
        {menuItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                onTabChange(item.key);
                if (isMobile) setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 text-left cursor-pointer ${
                isActive
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-300 hover:bg-[#13223D] hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Account / Leader Permission Footer */}
      <div className="p-3 border-t border-slate-800/80 bg-[#070E1A]/60">
        {authSession ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-start gap-2 text-xs">
              <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <div className="font-semibold text-white truncate">{authSession.displayName}</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {canEditActiveGroup
                    ? `Quyền Nhóm trưởng: ${activeGroup?.name}`
                    : `Chế độ người xem (${activeGroup?.name})`}
                </div>
              </div>
            </div>
            {!canEditActiveGroup && (
              <button
                type="button"
                onClick={() => {
                  onSelectGroup(authSession.groupId);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className="w-full px-2.5 py-1.5 rounded text-xs font-medium bg-[#1D4ED8]/40 text-blue-200 hover:bg-[#1D4ED8]/60 cursor-pointer whitespace-nowrap"
              >
                Về nhóm của tôi
              </button>
            )}
            {canEditActiveGroup && onOpenChangePassword && (
              <button
                type="button"
                onClick={() => {
                  onOpenChangePassword();
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-[#13223D] text-slate-200 hover:bg-[#1D3257] hover:text-white cursor-pointer whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Đổi mật khẩu</span>
              </button>
            )}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onOpenLogin();
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className="flex-1 px-2.5 py-1.5 rounded text-xs font-medium bg-[#13223D] text-slate-200 hover:bg-[#1D3257] cursor-pointer whitespace-nowrap"
              >
                Đổi tài khoản
              </button>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Đăng xuất về chế độ người xem"
                title="Đăng xuất"
                className="px-2.5 py-1.5 rounded text-xs font-medium bg-[#13223D] text-slate-300 hover:text-white hover:bg-[#1D3257] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-300">
              <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <span>Chế độ người xem (chỉ xem)</span>
            </div>
            <button
              type="button"
              onClick={() => {
                onOpenLogin();
                if (isMobile) setMobileMenuOpen(false);
              }}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] text-white hover:bg-[#1D4ED8] cursor-pointer whitespace-nowrap min-h-[40px]"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Đăng nhập Leader</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-slate-900 dark:bg-[#090F1D] dark:text-slate-100 transition-colors duration-150">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#0B1528] text-white border-r border-slate-800/80 z-30">
        <div className="h-16 flex flex-col justify-center px-5 border-b border-slate-800/80 shrink-0">
          <span className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 leading-tight">
            Cap Manager
          </span>
          <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap leading-tight mt-0.5">
            Design by Trung Bảo
          </span>
        </div>
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer Navigation */}
      <Drawer
        placement="left"
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        size={260}
        styles={{
          body: { padding: 0, backgroundColor: '#0B1528' },
          header: { backgroundColor: '#0B1528', borderBottom: '1px solid #1E293B', color: '#FFFFFF' },
        }}
        title={
          <div className="flex flex-col leading-tight">
            <span className="text-white font-bold">Cap Manager</span>
            <span className="text-[11px] font-normal text-slate-400">Design by Trung Bảo</span>
          </div>
        }
        closeIcon={<span className="text-slate-300 text-base">✕</span>}
      >
        {renderSidebarContent(true)}
      </Drawer>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64 overflow-x-clip pt-[calc(3.5rem+1px+env(safe-area-inset-top,0px))] sm:pt-[calc(4rem+1px+env(safe-area-inset-top,0px))]">
        <header className="fixed top-0 left-0 right-0 lg:left-64 z-20 pt-safe bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          <div className="h-14 sm:h-16 px-3 sm:px-6 flex items-center justify-between gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-3">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 justify-self-start">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Mở menu điều hướng"
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
              <div className="flex flex-col sm:flex-row sm:items-center sm:gap-2 min-w-0">
                <div className="flex items-center gap-2 text-sm min-w-0">
                  <span className="hidden md:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">{activeGroup?.name || 'Nhóm 1'}</span>
                  <span className="hidden md:inline text-slate-300 dark:text-slate-700" aria-hidden="true">/</span>
                  <h1 className="text-sm sm:text-lg font-semibold text-slate-900 dark:text-slate-100 m-0 truncate leading-tight">
                    {activeItem.label}
                  </h1>
                </div>
                {isSmallClockViewport && <RealtimeHeaderClock mobile />}
              </div>
            </div>

            {!isSmallClockViewport && <RealtimeHeaderClock />}

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0 justify-self-end">
              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label={isDarkMode ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối'}
                  title={isDarkMode ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối'}
                  className="inline-flex items-center justify-center gap-1.5 h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-xs font-medium cursor-pointer transition-colors shrink-0"
                >
                  {isDarkMode ? (
                    <>
                      <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                      <span className="hidden md:inline">Sáng</span>
                    </>
                  ) : (
                    <>
                      <Moon className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                      <span className="hidden md:inline">Tối</span>
                    </>
                  )}
                </button>
              )}
              {canEditActiveGroup ? (
                <Button
                  type="primary"
                  onClick={() => onTabChange('distribute')}
                  icon={<SlidersHorizontal className="w-4 h-4" />}
                  className="inline-flex items-center font-semibold whitespace-nowrap shrink-0"
                >
                  <span className="sm:hidden">Chia cap</span>
                  <span className="hidden sm:inline">Vào chia cap</span>
                </Button>
              ) : (
                <Button
                  type="primary"
                  onClick={onOpenLogin}
                  icon={<KeyRound className="w-4 h-4" />}
                  className="inline-flex items-center font-semibold whitespace-nowrap shrink-0"
                >
                  <span className="sm:hidden">Leader</span>
                  <span className="hidden sm:inline">Đăng nhập Leader</span>
                </Button>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-3 sm:p-6 pb-20 lg:pb-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
        <footer className="lg:hidden px-4 sm:px-6 pt-3 pb-20 border-t border-slate-200/80 dark:border-slate-800 text-center text-xs text-slate-400 dark:text-slate-500">
          Design by <span className="font-medium text-slate-600 dark:text-slate-300">Trung Bảo</span>
        </footer>
      </div>

      {/* Fixed Mobile Bottom Tab Bar (< lg) */}
      <nav
        aria-label="Điều hướng nhanh điện thoại"
        data-testid="mobile-bottom-nav"
        className={`lg:hidden fixed bottom-0 left-0 right-0 z-30 pb-safe bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid ${
          canEditActiveGroup ? 'grid-cols-5' : 'grid-cols-4'
        }`}
      >
        {(canEditActiveGroup
          ? [
              { key: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard },
              { key: 'distribute', label: 'Chia cap', icon: SlidersHorizontal },
              { key: 'campaigns', label: 'Offer', icon: Briefcase },
              { key: 'members', label: 'Ca làm', icon: Users },
            ]
          : [
              { key: 'dashboard', label: 'Xem cap', icon: LayoutDashboard },
              { key: 'members', label: 'Lịch làm', icon: Users },
              { key: 'groups', label: 'Nhóm', icon: FolderKanban },
            ]
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onTabChange(tab.key)}
              aria-current={isActive ? 'page' : undefined}
              className={`h-[54px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
                isActive
                  ? 'text-[#2563EB] dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span className="text-[10px] tracking-tight truncate max-w-full">{tab.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label={canEditActiveGroup ? 'Mở thêm chức năng' : 'Mở menu nhóm và tài khoản'}
          className={`h-[54px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
            (canEditActiveGroup && ['groups', 'history', 'notifications', 'settings'].includes(activeTab)) ||
            (!canEditActiveGroup && activeTab === 'history')
              ? 'text-[#2563EB] dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
          }`}
        >
          <MoreHorizontal className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span className="text-[10px] tracking-tight truncate max-w-full">
            {canEditActiveGroup ? 'Khác' : 'Menu'}
          </span>
        </button>
      </nav>

      <OfflineIndicator />
    </div>
  );
}

export default memo(LayoutShell);
