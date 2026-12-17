import {
  Bell,
  Calendar,
  Menu,
  Moon,
  Sun,
} from 'lucide-react';
import { useState } from 'react';
import type { DashboardNotification, ErpMenuId } from '../../types/erp';

export type DateRangePreset = 'all' | 'today' | '7d' | '30d' | 'month' | 'year' | 'custom';

interface ErpTopBarProps {
  breadcrumb: string;
  notifications: DashboardNotification[];
  datePreset: DateRangePreset;
  dateFrom: string;
  dateTo: string;
  onChangeDatePreset: (preset: DateRangePreset) => void;
  onChangeCustomDates: (from: string, to: string) => void;
  onNavigateMenu: (menu: ErpMenuId) => void;
  onOpenPdfSettings?: () => void;
  showDatabaseSheets?: boolean;
  onOpenDatabaseSheets?: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenMobileMenu: () => void;
}

export function ErpTopBar({
  breadcrumb,
  notifications,
  datePreset,
  dateFrom,
  dateTo,
  onChangeDatePreset,
  onChangeCustomDates,
  onNavigateMenu,
  isDark,
  onToggleTheme,
  onOpenMobileMenu,
}: ErpTopBarProps) {
  const [notifOpen, setNotifOpen] = useState(false);

  const criticalCount = notifications.filter(
    (n) => n.severity === 'critical' || n.severity === 'warning',
  ).length;

  return (
    <header className="sticky top-3 z-30 mx-3 lg:mx-6 mt-3">
      <div className="liquid-glass rounded-[28px] h-16 px-4 lg:px-5 flex items-center justify-between gap-3">
        {/* Left: mobile menu + breadcrumb */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Buka menu navigasi"
            className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full btn-liquid-glass text-[#0B2C5F] dark:text-white cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="hidden sm:inline font-extrabold text-[#008C4B] dark:text-emerald-400">
                GA Operations
              </span>
              <span className="hidden sm:inline text-slate-400">/</span>
              <span className="font-extrabold text-[#0B2C5F] dark:text-white truncate">
                {breadcrumb}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden md:block truncate max-w-xl">
              Mayapada Hospital Kuningan · Dashboard Operasional General Affairs
            </p>
          </div>
        </div>

        {/* Right: Date filter, Notifications, Theme */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Capsule Date range filter */}
          <div className="hidden xl:flex items-center gap-1.5 liquid-input rounded-full px-3.5 py-2">
            <Calendar className="w-3.5 h-3.5 text-[#008C4B] shrink-0" />
            <label htmlFor="topbar-date-filter" className="sr-only">
              Filter Rentang Tanggal
            </label>
            <select
              id="topbar-date-filter"
              value={datePreset}
              onChange={(e) => onChangeDatePreset(e.target.value as DateRangePreset)}
              className="bg-transparent text-xs font-bold text-[#0B2C5F] dark:text-slate-100 focus:outline-none cursor-pointer [&>option]:text-slate-900 [&>option]:bg-white"
            >
              <option value="all">Semua Periode</option>
              <option value="today">Hari Ini</option>
              <option value="7d">7 Hari Terakhir</option>
              <option value="30d">30 Hari Terakhir</option>
              <option value="month">Bulan Ini</option>
              <option value="year">Tahun Ini</option>
              <option value="custom">Kustom Tanggal</option>
            </select>
            {datePreset === 'custom' && (
              <div className="flex items-center gap-1 pl-1.5 border-l border-slate-300/60 dark:border-slate-700">
                <input
                  type="date"
                  aria-label="Tanggal mulai"
                  value={dateFrom}
                  onChange={(e) => onChangeCustomDates(e.target.value, dateTo)}
                  className="bg-transparent text-[11px] font-mono focus:outline-none"
                />
                <span className="text-[11px] text-slate-400">s/d</span>
                <input
                  type="date"
                  aria-label="Tanggal akhir"
                  value={dateTo}
                  onChange={(e) => onChangeCustomDates(dateFrom, e.target.value)}
                  className="bg-transparent text-[11px] font-mono focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Notifications */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label="Buka notifikasi operasional"
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-full btn-liquid-glass text-[#0B2C5F] dark:text-white cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {criticalCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 ring-2 ring-white text-white text-[10px] font-bold flex items-center justify-center font-mono tabular-nums">
                  {criticalCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2.5 w-80 liquid-glass-strong rounded-[28px] z-40 overflow-hidden text-slate-900 dark:text-slate-100">
                <div className="px-4 py-3 bg-gradient-to-r from-[#0B2C5F] via-[#0077B6] to-[#00A859] text-white flex items-center justify-between">
                  <span className="text-xs font-bold">
                    Pengingat &amp; Notifikasi GA ({notifications.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-semibold text-white cursor-pointer"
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
                          <span className="text-xs font-bold text-[#0B2C5F] dark:text-white truncate">
                            {n.title}
                          </span>
                          <span
                            className={`text-[10px] font-mono tabular-nums shrink-0 ${
                              n.severity === 'critical'
                                ? 'text-rose-600 font-bold'
                                : n.severity === 'warning'
                                ? 'text-amber-600 font-semibold'
                                : 'text-[#0077B6]'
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

          {/* Light / Dark theme toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
            className="inline-flex items-center justify-center w-10 h-10 rounded-full btn-liquid-glass text-[#0B2C5F] dark:text-amber-300 cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
