import {
  Bell,
  Building2,
  Menu,
  Moon,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useState } from 'react';
import type { DashboardNotification, ErpMenuId } from '../../types/erp';
import { DashboardWeatherWidget } from './DashboardWeatherWidget';

export type DateRangePreset = 'all' | 'today' | '7d' | '30d' | 'month' | 'year' | 'custom';

interface ErpTopBarProps {
  activeMenu?: ErpMenuId;
  breadcrumb: string;
  notifications: DashboardNotification[];
  datePreset: DateRangePreset;
  dateFrom: string;
  dateTo: string;
  onChangeDatePreset: (preset: DateRangePreset) => void;
  onChangeCustomDates: (from: string, to: string) => void;
  onNavigateMenu: (menu: ErpMenuId) => void;
  onOpenGaAi?: () => void;
  onOpenPdfSettings?: () => void;
  showDatabaseSheets?: boolean;
  onOpenDatabaseSheets?: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenMobileMenu: () => void;
}

export function ErpTopBar({
  activeMenu,
  breadcrumb,
  notifications,
  onNavigateMenu,
  onOpenGaAi,
  isDark,
  onToggleTheme,
  onOpenMobileMenu,
}: ErpTopBarProps) {
  const [notifOpen, setNotifOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const badgeCount = notifications.length;
  const isDashboardHome = !activeMenu || activeMenu === 'dashboard';
  const isMortuaryMenu = activeMenu === 'mortuary' || activeMenu === 'mortuary-history';
  const isDriverTransportMenu =
    activeMenu === 'fleet' ||
    activeMenu === 'fleet-usage' ||
    activeMenu === 'fleet-log' ||
    activeMenu === 'vehicle-maintenance' ||
    activeMenu === 'div-driver-ambulance';
  const headerTitle = isMortuaryMenu
    ? 'Pengelolaan Jenazah (Mortuary)'
    : isDashboardHome
      ? 'Dashboard Operasional'
      : breadcrumb;
  const headerSubtitle = isMortuaryMenu
    ? 'Digital Logbook & Mortuary Records Management'
    : isDriverTransportMenu
      ? 'Reliable Mobility, Safe Journey, Exceptional Service'
      : 'Pusat Monitoring Operasional General Affairs';

  return (
    <header className="sticky top-1.5 sm:top-2.5 lg:top-3 z-30 mx-2 sm:mx-3 lg:mx-6 mt-1.5 sm:mt-2.5 lg:mt-3">
      <div
        className="relative overflow-visible rounded-[18px] sm:rounded-[22px] border border-white/30 dark:border-white/20 backdrop-blur-xl px-2 sm:px-3.5 lg:px-5 py-1.5 sm:py-2 lg:py-2.5 flex flex-nowrap items-center justify-between gap-1.5 sm:gap-3 lg:gap-4 header-emboss-raised min-h-[58px] sm:min-h-[68px] lg:min-h-[78px]"
        style={{
          background: isDark
            ? 'linear-gradient(108deg, rgba(8, 31, 62, 0.97) 0%, rgba(18, 74, 143, 0.95) 50%, rgba(17, 94, 52, 0.96) 100%)'
            : 'linear-gradient(108deg, #0D3B7A 0%, #15559E 50%, #146939 100%)',
        }}
      >
        {/* Inner Top Highlight + Soft Radial Depth Sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[18px] sm:rounded-[22px] overflow-hidden bg-[radial-gradient(ellipse_at_top_right,rgba(34,197,94,0.28),transparent_56%),radial-gradient(ellipse_at_top_left,rgba(255,255,255,0.22),transparent_48%),linear-gradient(180deg,rgba(255,255,255,0.12)_0%,transparent_42%,rgba(4,18,40,0.2)_100%)]"
        />

        {/* LEFT: Menu Toggle (Mobile) + Logo Emblem + Engraved Groove Divider + 3-Line Identity Block */}
        <div className="relative z-10 flex items-center gap-1.5 sm:gap-3 lg:gap-4 min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Buka menu navigasi"
            className="lg:hidden inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-xl header-btn-tactile text-white shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>

          {/* Seamless White Embossed Logo Plate matching reference proportions */}
          <button
            type="button"
            onClick={() => onNavigateMenu('dashboard')}
            title="Mayapada Hospital Kuningan — Kembali ke Dashboard"
            className="bg-white/95 rounded-xl px-1.5 sm:px-2.5 lg:px-3 py-1 sm:py-1.5 header-logo-emboss shrink-0 flex items-center justify-center hover:brightness-[1.02] active:translate-y-px transition cursor-pointer"
          >
            {!logoFailed ? (
              <img
                src="/assets/aistudio/logo_mayapada_684a4f40.png"
                alt="Mayapada Hospital — Experience Better Care"
                referrerPolicy="no-referrer"
                className="h-6 sm:h-8 lg:h-10 w-auto object-contain select-none"
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <div className="inline-flex items-center gap-1 text-[#0D3B7A] px-0.5">
                <Building2 className="w-4 h-4 text-[#16803C]" />
                <div className="text-left leading-none hidden sm:block">
                  <div className="text-[10px] font-extrabold lowercase tracking-tight">
                    mayapada hospital
                  </div>
                  <div className="text-[7px] font-semibold text-[#16803C] mt-0.5">
                    Experience Better Care
                  </div>
                </div>
              </div>
            )}
          </button>

          {/* Recessed Engraved Vertical Divider Groove */}
          <div aria-hidden="true" className="hidden sm:block h-9 lg:h-11 header-groove-divider shrink-0" />

          {/* 3-Line Corporate Hierarchy matching attached reference image */}
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[8px] sm:text-[9.5px] lg:text-[10.5px] font-extrabold uppercase tracking-[0.09em] text-cyan-200/95 truncate drop-shadow-[0_1px_1px_rgba(4,18,40,0.45)]">
              Mayapada Hospital Kuningan
            </div>
            <h1 className="text-[12.5px] sm:text-[15.5px] lg:text-[19px] font-extrabold text-white tracking-[-0.01em] truncate mt-0.5 drop-shadow-[0_1.5px_2px_rgba(4,18,40,0.5)]">
              {headerTitle}
            </h1>
            <p className="text-[9px] sm:text-[10.5px] lg:text-[11.5px] font-medium text-sky-100/90 truncate mt-0.5">
              {headerSubtitle}
            </p>
          </div>
        </div>

        {/* RIGHT: Single-Row Desktop Layout Autofit for Mobile, Tablet & Desktop */}
        <div className="relative z-10 flex flex-nowrap items-center justify-end gap-1 sm:gap-1.5 lg:gap-2 shrink-0">
          {/* Recessed Weather Capsule */}
          <div className="flex min-w-0 max-w-full overflow-hidden">
            <DashboardWeatherWidget variant="header-capsule" />
          </div>

          {/* Raised GA AI Pill Button */}
          <button
            type="button"
            onClick={onOpenGaAi}
            aria-label="Buka asisten GA AI"
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 lg:px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#0EA5E9] via-[#06B6D4] to-[#10B981] hover:brightness-110 hover:-translate-y-px active:translate-y-px border border-white/35 text-white text-[10px] sm:text-[11px] lg:text-xs font-bold shadow-[0_6px_16px_-3px_rgba(6,182,212,0.55),inset_0_1.5px_1px_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(4,18,40,0.22)] transition whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-cyan-50 shrink-0" />
            <span>GA AI</span>
          </button>

          {/* Tactile Notifications Bell */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label="Buka notifikasi operasional"
              className="relative inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full header-btn-tactile text-white cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              {badgeCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] sm:min-w-[18px] h-[16px] sm:h-[18px] px-1 rounded-full bg-rose-600 ring-2 ring-[#0D3B7A] shadow-sm text-white text-[9px] sm:text-[10px] font-bold flex items-center justify-center font-mono tabular-nums">
                  {badgeCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="fixed sm:absolute right-2 sm:right-0 top-[68px] sm:top-auto sm:mt-2.5 w-[min(320px,calc(100vw-1rem))] liquid-glass-strong rounded-2xl z-50 overflow-hidden text-slate-900 dark:text-slate-100 shadow-2xl">
                <div className="px-4 py-3 bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#16803C] text-white flex items-center justify-between">
                  <span className="text-xs font-bold">
                    Pengingat &amp; Notifikasi GA ({notifications.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="px-2.5 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[11px] font-semibold text-white cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-700/60">
                  {notifications.length === 0 ? (
                    <p className="p-4 text-xs text-slate-500 text-center">
                      Tidak ada pengingat mendesak saat ini.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onNavigateMenu(n.targetMenu);
                        }}
                        className="w-full text-left px-4 py-3 hover:bg-white/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#0D3B7A] dark:text-white truncate">
                            {n.title}
                          </span>
                          <span
                            className={`text-[10px] font-mono tabular-nums shrink-0 ${
                              n.severity === 'critical'
                                ? 'text-rose-600 font-bold'
                                : n.severity === 'warning'
                                  ? 'text-amber-600 font-semibold'
                                  : 'text-[#1D63B8]'
                            }`}
                          >
                            {n.dueDate}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {n.subtitle}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Tactile Dark / Light Theme Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
            className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full header-btn-tactile text-white dark:text-amber-300 shrink-0 cursor-pointer"
          >
            {isDark ? <Sun className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Moon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
