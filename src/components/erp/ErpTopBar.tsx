import {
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
  const [logoFailed, setLogoFailed] = useState(false);
  void notifications;
  const isDashboardHome = !activeMenu || activeMenu === 'dashboard';
  const isMortuaryMenu = activeMenu === 'mortuary' || activeMenu === 'mortuary-history';
  const isDriverTransportMenu =
    activeMenu === 'fleet' ||
    activeMenu === 'fleet-usage' ||
    activeMenu === 'fleet-log' ||
    activeMenu === 'fleet-findings' ||
    activeMenu === 'vehicle-maintenance' ||
    activeMenu === 'div-driver-ambulance';
  const isGoogleDriveMenu = activeMenu === 'google-drive';
  const headerTitle = isMortuaryMenu
    ? 'Pengelolaan Jenazah (Mortuary)'
    : isDashboardHome
      ? 'Dashboard Operasional'
      : breadcrumb;
  const headerSubtitle = isMortuaryMenu
    ? 'Digital Logbook & Mortuary Records Management'
    : isDriverTransportMenu
      ? 'Reliable Mobility, Safe Journey, Exceptional Service'
      : isGoogleDriveMenu
        ? 'Penyimpanan & Manajemen Dokumen Cloud Google Drive'
        : 'Pusat Monitoring Operasional General Affairs';

  return (
    <header className="relative z-30 mx-2 sm:mx-3 lg:mx-6 mt-1.5 sm:mt-2.5 lg:mt-3">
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
