import {
  AlertTriangle,
  Ambulance,
  Bike,
  Car,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DashboardFleetDailyChecklistSummary, SelectedChecklistVehicle } from '../../types/erp';
import {
  getCurrentTransportationShift,
  getTransportationShiftBadgeState,
  getTransportationShiftPhase,
  mapFleetKindToCategory,
  TRANSPORTATION_SHIFT_WINDOWS,
} from '../../utils/erpLogic';

const DEFAULT_FLEET_UNITS: DashboardFleetDailyChecklistSummary['units'] = [
  { plateNumber: 'B 1362 CJC', vehicleLabel: 'Fortuner', kind: 'mobil', column: 1, shifts: { P: false, S: false, M: false } },
  { plateNumber: 'B 7119 IE', vehicleLabel: 'Shuttle Hiace', kind: 'mobil', column: 1, shifts: { P: false, S: false, M: false } },
  { plateNumber: 'B 1794 SIX', vehicleLabel: 'Ambulance Hiace', kind: 'ambulance', column: 1, shifts: { P: false, S: false, M: false } },
  { plateNumber: 'B 4368 SPT', vehicleLabel: 'Motor Beat', kind: 'motor', column: 1, shifts: { P: false, S: false, M: false } },
  { plateNumber: 'B 2898 SRA', vehicleLabel: 'Avanza', kind: 'mobil', column: 2, shifts: { P: false, S: false, M: false } },
  { plateNumber: 'B 2683 SRB', vehicleLabel: 'Avanza', kind: 'mobil', column: 2, shifts: { P: false, S: false, M: false } },
  { plateNumber: 'B 1792 SIX', vehicleLabel: 'Ambulance Luxio', kind: 'ambulance', column: 2, shifts: { P: false, S: false, M: false } },
  { plateNumber: 'B 4374 SKW', vehicleLabel: 'Motor Mio', kind: 'motor', column: 2, shifts: { P: false, S: false, M: false } },
];

interface TransportationChecklistMonitorCardProps {
  variant: 'dashboard' | 'driver-transport';
  fleetDaily?: DashboardFleetDailyChecklistSummary;
  selectedShift: 'P' | 'S' | 'M';
  onSelectShift: (shift: 'P' | 'S' | 'M') => void;
  onOpenChecklist: () => void;
  onSelectVehicle?: (vehicle: SelectedChecklistVehicle) => void;
}

export function TransportationChecklistMonitorCard({
  variant,
  fleetDaily,
  selectedShift,
  onSelectShift,
  onOpenChecklist,
  onSelectVehicle,
}: TransportationChecklistMonitorCardProps) {
  const [nowTick, setNowTick] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const fleetUnits = fleetDaily?.units && fleetDaily.units.length > 0 ? fleetDaily.units : DEFAULT_FLEET_UNITS;
  const col1Units = fleetUnits.filter((u) => u.column === 1);
  const col2Units = fleetUnits.filter((u) => u.column === 2);

  const activeCurrentShift = getCurrentTransportationShift(nowTick);
  const effectiveDisplayShift = variant === 'dashboard' ? activeCurrentShift : selectedShift;
  const pendingCountForSelectedShift = fleetUnits.filter((u) => !u.shifts[effectiveDisplayShift]).length;
  const totalVehicles = fleetUnits.length;

  const shiftPills = TRANSPORTATION_SHIFT_WINDOWS.map((win) => {
    const checkedCount = fleetUnits.filter((u) => u.shifts[win.key]).length;
    return {
      ...win,
      checkedCount,
      totalCount: totalVehicles,
      completed: totalVehicles > 0 && checkedCount === totalVehicles,
    };
  });

  const title = variant === 'driver-transport' ? 'Vehicle Hygiene Checklist Monitoring' : 'Operational Checklist Monitoring';

  const renderVehicleIcon = (kind: 'mobil' | 'ambulance' | 'motor') => {
    if (kind === 'motor') {
      return <Bike className="w-4 h-4 text-[#00A859] dark:text-emerald-400 shrink-0" />;
    }
    if (kind === 'ambulance') {
      return <Ambulance className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />;
    }
    return <Car className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />;
  };

  const renderVehicleRow = (unit: DashboardFleetDailyChecklistSummary['units'][number]) => {
    const selectedState = getTransportationShiftBadgeState(
      selectedShift,
      unit.shifts[selectedShift],
      selectedShift,
      nowTick,
    );

    const rowBorderCls =
      selectedState === 'done'
        ? 'border-[#00A859]/50 bg-[#00A859]/[0.05] dark:bg-emerald-950/25 dark:border-emerald-500/45'
        : selectedState === 'pending'
          ? 'border-red-400/35 bg-white/75 dark:bg-slate-900/55 dark:border-red-500/35'
          : 'border-slate-200/80 bg-white/70 dark:bg-slate-900/50 dark:border-slate-700/70';

    return (
      <button
        key={unit.plateNumber}
        type="button"
        onClick={() => {
          if (onSelectVehicle) {
            onSelectVehicle({
              plateNumber: unit.plateNumber,
              category: mapFleetKindToCategory(unit.kind),
            });
          } else {
            onOpenChecklist();
          }
        }}
        className={`w-full text-left rounded-2xl px-3.5 py-2.5 backdrop-blur-md transition-all duration-150 hover:-translate-y-[1px] hover:shadow-md flex items-center justify-between gap-2.5 border shadow-[0_4px_14px_-6px_rgba(11,44,95,0.12)] ${rowBorderCls}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
              unit.kind === 'motor'
                ? 'bg-[#00A859]/14 border-[#00A859]/25'
                : 'bg-sky-500/14 border-sky-500/25'
            }`}
          >
            {renderVehicleIcon(unit.kind)}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
              {unit.vehicleLabel}{' '}
              <span className="font-mono font-bold text-[#0B2C5F] dark:text-sky-300">
                {unit.plateNumber}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {(['P', 'S', 'M'] as const).map((sk) => {
            const badgeState = getTransportationShiftBadgeState(sk, unit.shifts[sk], selectedShift, nowTick);
            const badgeTitle =
              sk === 'P' ? 'Shift Pagi (07.00-14.00)' : sk === 'S' ? 'Shift Siang (14.00-21.00)' : 'Shift Malam (21.00-07.00)';
            const statusText =
              badgeState === 'done'
                ? 'Sudah Diceklis'
                : badgeState === 'pending'
                  ? 'Belum Diceklis / Melewati Waktu Shift'
                  : 'Belum Masuk Waktu Shift';

            const badgeCls =
              badgeState === 'done'
                ? 'bg-[#00A859]/18 text-[#00A859] dark:text-emerald-300 border-[#00A859]/45'
                : badgeState === 'pending'
                  ? 'bg-[#FF0000]/14 text-[#DC2626] dark:text-red-300 border-[#FF0000]/40'
                  : 'bg-slate-200/80 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-slate-700';

            return (
              <span
                key={sk}
                title={`${badgeTitle}: ${statusText}`}
                className={`w-6 h-6 inline-flex items-center justify-center rounded-lg text-[10px] font-mono font-bold border transition-colors ${badgeCls}`}
              >
                {sk}
              </span>
            );
          })}
        </div>
      </button>
    );
  };

  return (
    <section
      className={`glass-raised rounded-2xl p-5 flex flex-col justify-between gap-4 border ${
        pendingCountForSelectedShift > 0
          ? 'border-[#FF0000]/30 dark:border-red-500/40 shadow-[0_14px_34px_-12px_rgba(220,38,38,0.12)]'
          : 'border-[#00A859]/35 dark:border-emerald-500/40 shadow-[0_14px_34px_-12px_rgba(0,168,89,0.14)]'
      }`}
    >
      <div className="space-y-4">
        {/* A. HEADER KARTU */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 border backdrop-blur-md ${
                pendingCountForSelectedShift > 0
                  ? 'bg-gradient-to-br from-amber-400/25 via-orange-500/15 to-rose-500/20 text-[#DC2626] dark:text-amber-300 border-amber-400/50 dark:border-rose-400/40'
                  : 'bg-[#00A859]/14 text-[#00A859] dark:text-emerald-300 border-[#00A859]/30'
              }`}
            >
              {pendingCountForSelectedShift > 0 ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white tracking-tight">
                {title}
              </h3>
              <div
                className={`text-lg font-bold font-mono tabular-nums leading-tight mt-0.5 ${
                  pendingCountForSelectedShift > 0
                    ? 'text-[#DC2626] dark:text-red-400'
                    : 'text-[#00A859] dark:text-emerald-400'
                }`}
              >
                {pendingCountForSelectedShift > 0
                  ? `${pendingCountForSelectedShift} Kendaraan Belum Diceklis`
                  : `Semua ${totalVehicles} Kendaraan Sudah Diceklis`}
              </div>
            </div>
          </div>
        </div>

        {/* B. TIGA PILL STATUS SHIFT SEJAJAR (Di Dashboard hanya shift berjalan yang dapat diklik) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
          {shiftPills.map((sp) => {
            const isActiveRealTimeShift = sp.key === activeCurrentShift;
            const shiftPhase = getTransportationShiftPhase(sp.key, nowTick);
            const isDisabled = variant === 'dashboard' && !isActiveRealTimeShift;
            const isSelected = variant === 'dashboard' ? isActiveRealTimeShift : selectedShift === sp.key;
            const badgeText =
              shiftPhase === 'upcoming'
                ? sp.checkedCount > 0
                  ? `${sp.checkedCount}/${sp.totalCount}`
                  : 'Not Yet'
                : `${sp.checkedCount}/${sp.totalCount}`;

            return (
              <button
                key={sp.key}
                type="button"
                disabled={isDisabled}
                onClick={() => {
                  if (isDisabled) return;
                  onSelectShift(sp.key);
                }}
                title={
                  variant === 'dashboard'
                    ? isActiveRealTimeShift
                      ? `Buka Kartu Pemeriksaan Mobil — ${sp.label} (${sp.windowText})`
                      : `${sp.label} (${sp.windowText}) terkunci — hanya dapat diakses pada jam shift berlangsung`
                    : `Pilih ${sp.label} (${sp.windowText})`
                }
                className={`px-3.5 py-2.5 rounded-2xl border text-left backdrop-blur-md transition-all duration-150 flex items-center justify-between gap-2 ${
                  isDisabled
                    ? 'cursor-not-allowed opacity-65 bg-gradient-to-br from-white/90 via-rose-50/65 to-rose-100/45 dark:from-rose-950/40 dark:to-rose-900/25 border-rose-300/75 text-[#B91C1C] dark:text-rose-300'
                    : isActiveRealTimeShift
                      ? `cursor-pointer bg-gradient-to-r from-[#0077B6] to-[#1D63B8] border-[#0077B6] text-white dark:from-[#0077B6] dark:to-[#1D63B8] dark:border-sky-400/60 dark:text-white shadow-[0_8px_20px_-8px_rgba(0,119,182,0.5)] hover:brightness-110 ${
                          isSelected ? 'ring-2 ring-[#0077B6]/35' : ''
                        }`
                      : isSelected
                        ? 'cursor-pointer bg-gradient-to-br from-white/95 via-rose-50/85 to-rose-100/65 dark:from-rose-950/60 dark:to-rose-900/40 border-rose-400 text-[#B91C1C] dark:text-rose-200 shadow-[0_8px_20px_-8px_rgba(220,38,38,0.28)] hover:-translate-y-[1px]'
                        : 'cursor-pointer bg-gradient-to-br from-white/90 via-rose-50/65 to-rose-100/45 dark:from-rose-950/40 dark:to-rose-900/25 border-rose-300/75 text-[#B91C1C] dark:text-rose-300 shadow-[0_6px_16px_-8px_rgba(220,38,38,0.16)] hover:border-rose-400/90'
                }`}
              >
                <div className="min-w-0 flex items-center gap-1.5">
                  {isDisabled && <Lock className="w-3 h-3 shrink-0 opacity-75" />}
                  <div className="text-[11px] font-bold truncate">
                    {sp.label}{' '}
                    <span className="font-mono font-medium opacity-85">({sp.windowText})</span>
                  </div>
                </div>
                <span
                  className={`text-[10px] font-mono font-extrabold px-2 py-0.5 rounded-lg shrink-0 transition-colors ${
                    isActiveRealTimeShift && !isDisabled
                      ? sp.completed
                        ? 'bg-[#00A859] text-white border border-white/30'
                        : 'bg-white/20 text-white border border-white/30'
                      : sp.completed
                        ? 'bg-[#00A859] text-white shadow-xs'
                        : 'bg-rose-500/14 text-[#DC2626] dark:bg-rose-500/25 dark:text-rose-200 border border-rose-300/60 dark:border-rose-500/30'
                  }`}
                >
                  [{badgeText}]
                </span>
              </button>
            );
          })}
        </div>

        {/* C. GRID 2 KOLOM DAFTAR 8 KENDARAAN OPERASIONAL (Khusus Menu Driver & Transport) */}
        {variant === 'driver-transport' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-0.5">
            <div className="space-y-2">
              {col1Units.map((unit) => renderVehicleRow(unit))}
            </div>
            <div className="space-y-2">
              {col2Units.map((unit) => renderVehicleRow(unit))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
