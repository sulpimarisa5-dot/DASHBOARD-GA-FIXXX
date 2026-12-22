import {
  AlertTriangle,
  Ambulance,
  Bike,
  Car,
  CheckCircle2,
} from 'lucide-react';
import { useMemo } from 'react';
import type { VehicleWashScheduleRecord } from '../../types/erp';
import { getLocalIsoDate } from '../../utils/erpLogic';

export type CleaningSlotKey = 'M1' | 'M2' | 'M3' | 'R';

export interface CleaningMonitorUnit {
  plateNumber: string;
  vehicleLabel: string;
  kind: 'mobil' | 'ambulance' | 'motor';
  column: 1 | 2;
}

export const CLEANING_MONITOR_UNITS: CleaningMonitorUnit[] = [
  { plateNumber: 'B 1362 CJC', vehicleLabel: 'Fortuner', kind: 'mobil', column: 1 },
  { plateNumber: 'B 7119 IE', vehicleLabel: 'Shuttle Hiace', kind: 'mobil', column: 1 },
  { plateNumber: 'B 1794 SIX', vehicleLabel: 'Ambulance Hiace', kind: 'ambulance', column: 1 },
  { plateNumber: 'B 4368 SPT', vehicleLabel: 'Motor Beat', kind: 'motor', column: 1 },
  { plateNumber: 'B 2898 SRA', vehicleLabel: 'Avanza', kind: 'mobil', column: 2 },
  { plateNumber: 'B 2683 SRB', vehicleLabel: 'Avanza', kind: 'mobil', column: 2 },
  { plateNumber: 'B 1792 SIX', vehicleLabel: 'Ambulance Luxio', kind: 'ambulance', column: 2 },
  { plateNumber: 'B 4374 SKW', vehicleLabel: 'Motor Mio', kind: 'motor', column: 2 },
];

export const CLEANING_SLOTS: Array<{
  key: CleaningSlotKey;
  label: string;
  shortDesc: string;
  washTypeLabel: 'Mingguan' | 'Rutin';
}> = [
  { key: 'M1', label: 'M1', shortDesc: 'Mingguan 1', washTypeLabel: 'Mingguan' },
  { key: 'M2', label: 'M2', shortDesc: 'Mingguan 2', washTypeLabel: 'Mingguan' },
  { key: 'M3', label: 'M3', shortDesc: 'Mingguan 3', washTypeLabel: 'Mingguan' },
  { key: 'R', label: 'R', shortDesc: 'Rutin', washTypeLabel: 'Rutin' },
];

export type CleaningSlotStatus = 'done' | 'overdue' | 'upcoming' | 'empty';

export interface UnitCleaningSlotMap {
  M1: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
  M2: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
  M3: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
  R: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
}

function getSlotStatusFromRecord(
  rec: VehicleWashScheduleRecord | undefined,
  todayIso: string,
): CleaningSlotStatus {
  if (!rec) return 'empty';
  if (rec.status === 'Selesai') return 'done';
  const washDateIso = (rec.washDate || '').slice(0, 10);
  if (washDateIso && washDateIso > todayIso) {
    return 'upcoming';
  }
  return 'overdue';
}

export function buildUnitCleaningMap(
  washRecords: VehicleWashScheduleRecord[],
  plateNumber: string,
  monthKey: string,
  todayIso: string = getLocalIsoDate(),
): UnitCleaningSlotMap {
  const normPlate = plateNumber.trim().toUpperCase();
  const unitMonthRecords = washRecords.filter(
    (w) =>
      w.plateNumber.trim().toUpperCase() === normPlate &&
      (!monthKey || (w.washDate || '').slice(0, 7) === monthKey),
  );
  // Fallback to all records for this plate if none in current month so existing schedules stay visible
  const sourceRecords =
    unitMonthRecords.length > 0
      ? unitMonthRecords
      : washRecords.filter((w) => w.plateNumber.trim().toUpperCase() === normPlate);

  const weekly = sourceRecords
    .filter((w) => /mingguan/i.test(w.washType || ''))
    .sort((a, b) => (a.washDate || '').localeCompare(b.washDate || ''));
  const rutin = sourceRecords
    .filter((w) => /rutin|bulanan/i.test(w.washType || ''))
    .sort((a, b) => (b.washDate || '').localeCompare(a.washDate || ''));

  // Prefer explicit M1/M2/M3 tag in notes if user tagged it, otherwise assign chronologically
  const remainingWeekly = [...weekly];
  const pickWeekly = (tag: 'M1' | 'M2' | 'M3'): VehicleWashScheduleRecord | undefined => {
    const tagRegex = new RegExp(`\\b${tag}\\b`, 'i');
    const explicitIdx = remainingWeekly.findIndex((r) => tagRegex.test(r.notes || ''));
    if (explicitIdx >= 0) {
      return remainingWeekly.splice(explicitIdx, 1)[0];
    }
    return undefined;
  };

  const m1Explicit = pickWeekly('M1');
  const m2Explicit = pickWeekly('M2');
  const m3Explicit = pickWeekly('M3');

  const m1 = m1Explicit ?? remainingWeekly.shift();
  const m2 = m2Explicit ?? remainingWeekly.shift();
  const m3 = m3Explicit ?? remainingWeekly.shift();
  const r = rutin[0];

  return {
    M1: { status: getSlotStatusFromRecord(m1, todayIso), record: m1 },
    M2: { status: getSlotStatusFromRecord(m2, todayIso), record: m2 },
    M3: { status: getSlotStatusFromRecord(m3, todayIso), record: m3 },
    R: { status: getSlotStatusFromRecord(r, todayIso), record: r },
  };
}

interface VehicleCleaningMonitorCardProps {
  washRecords: VehicleWashScheduleRecord[];
  selectedSlot: CleaningSlotKey;
  onSelectSlot: (slot: CleaningSlotKey) => void;
  onSelectUnit: (
    unit: CleaningMonitorUnit,
    slot: CleaningSlotKey,
    record?: VehicleWashScheduleRecord,
  ) => void;
}

export function VehicleCleaningMonitorCard({
  washRecords,
  selectedSlot,
  onSelectSlot,
  onSelectUnit,
}: VehicleCleaningMonitorCardProps) {
  const todayIso = useMemo(() => getLocalIsoDate(), []);
  const currentMonthKey = todayIso.slice(0, 7);

  const unitSlotMaps = useMemo(() => {
    const map = new Map<string, UnitCleaningSlotMap>();
    for (const unit of CLEANING_MONITOR_UNITS) {
      map.set(
        unit.plateNumber,
        buildUnitCleaningMap(washRecords, unit.plateNumber, currentMonthKey, todayIso),
      );
    }
    return map;
  }, [washRecords, currentMonthKey, todayIso]);

  const col1Units = CLEANING_MONITOR_UNITS.filter((u) => u.column === 1);
  const col2Units = CLEANING_MONITOR_UNITS.filter((u) => u.column === 2);

  const hasOverdueAny = useMemo(() => {
    for (const unit of CLEANING_MONITOR_UNITS) {
      const slotMap = unitSlotMaps.get(unit.plateNumber);
      if (!slotMap) continue;
      if (CLEANING_SLOTS.some((sl) => slotMap[sl.key].status === 'overdue')) {
        return true;
      }
    }
    return false;
  }, [unitSlotMaps]);

  const renderVehicleIcon = (kind: CleaningMonitorUnit['kind']) => {
    if (kind === 'motor') {
      return <Bike className="w-4 h-4 text-[#00A859] dark:text-emerald-400 shrink-0" />;
    }
    if (kind === 'ambulance') {
      return <Ambulance className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />;
    }
    return <Car className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />;
  };

  const renderVehicleRow = (unit: CleaningMonitorUnit) => {
    const slotMap = unitSlotMaps.get(unit.plateNumber);
    const scheduledEntries = CLEANING_SLOTS.map((sl) => ({
      slot: sl.key,
      entry: slotMap?.[sl.key],
    })).filter(
      (
        item,
      ): item is {
        slot: CleaningSlotKey;
        entry: { status: CleaningSlotStatus; record: VehicleWashScheduleRecord };
      } => Boolean(item.entry?.record),
    );

    const hasAnySchedule = scheduledEntries.length > 0;
    const hasOverdue = scheduledEntries.some((s) => s.entry.status === 'overdue');
    const hasUpcoming = scheduledEntries.some((s) => s.entry.status === 'upcoming');
    const allScheduledDone =
      hasAnySchedule && scheduledEntries.every((s) => s.entry.status === 'done');

    const preferredTarget =
      scheduledEntries.find((s) => s.slot === selectedSlot) ??
      scheduledEntries.find((s) => s.entry.status === 'overdue') ??
      scheduledEntries.find((s) => s.entry.status === 'upcoming') ??
      scheduledEntries[0];

    const rowBorderCls = hasOverdue
      ? 'border-red-400/35 bg-white/80 dark:bg-slate-900/55 dark:border-red-500/35'
      : hasUpcoming
        ? 'border-[#0077B6]/40 bg-[#0077B6]/[0.04] dark:bg-sky-950/25 dark:border-sky-500/40'
        : allScheduledDone
          ? 'border-[#00A859]/50 bg-[#00A859]/[0.05] dark:bg-emerald-950/25 dark:border-emerald-500/45'
          : 'border-slate-200/80 bg-white/75 dark:bg-slate-900/50 dark:border-slate-700/70';

    const handleRowActivate = () => {
      if (!hasAnySchedule || !preferredTarget) return;
      onSelectUnit(unit, preferredTarget.slot, preferredTarget.entry.record);
    };

    return (
      <div
        key={unit.plateNumber}
        role={hasAnySchedule ? 'button' : undefined}
        tabIndex={hasAnySchedule ? 0 : undefined}
        aria-disabled={!hasAnySchedule}
        title={
          hasAnySchedule
            ? `Klik untuk membuka Realisasi Pembersihan ${unit.plateNumber}`
            : `Belum ada jadwal pembersihan untuk ${unit.plateNumber}`
        }
        onClick={hasAnySchedule ? handleRowActivate : undefined}
        onKeyDown={
          hasAnySchedule
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleRowActivate();
                }
              }
            : undefined
        }
        className={`w-full text-left rounded-2xl px-3.5 py-2.5 backdrop-blur-md transition-all duration-150 flex items-center justify-between gap-2.5 border shadow-[0_4px_14px_-6px_rgba(11,44,95,0.12)] ${
          hasAnySchedule
            ? 'hover:-translate-y-[1px] hover:shadow-md cursor-pointer'
            : 'cursor-default opacity-90'
        } ${rowBorderCls}`}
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
          {CLEANING_SLOTS.map((sl) => {
            const entry = slotMap?.[sl.key];
            const st = entry?.status ?? 'empty';
            const isScheduled = Boolean(entry?.record);
            const scheduleDate = (entry?.record?.washDate || '').slice(0, 10);

            const statusText =
              st === 'done'
                ? 'Selesai Dilaksanakan'
                : st === 'upcoming'
                  ? `Terjadwal (${scheduleDate}) — Belum Waktunya`
                  : st === 'overdue'
                    ? `Belum Dilaksanakan pada Waktunya (${scheduleDate || '-'})`
                    : 'Belum Ada Jadwal';

            const badgeCls =
              st === 'done'
                ? 'bg-[#00A859]/18 text-[#00A859] dark:text-emerald-300 border-[#00A859]/45 hover:scale-105 cursor-pointer'
                : st === 'upcoming'
                  ? 'bg-[#0077B6]/15 text-[#0077B6] dark:bg-sky-500/20 dark:text-sky-300 border-[#0077B6]/45 dark:border-sky-400/45 hover:scale-105 cursor-pointer'
                  : st === 'overdue'
                    ? 'bg-[#FF0000]/14 text-[#DC2626] dark:text-red-300 border-[#FF0000]/40 hover:scale-105 cursor-pointer'
                    : 'bg-slate-200/80 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-slate-700 cursor-not-allowed opacity-75';

            return (
              <button
                key={sl.key}
                type="button"
                disabled={!isScheduled}
                title={
                  isScheduled
                    ? `${sl.shortDesc} (${sl.key}): ${statusText} — Klik untuk membuka Realisasi`
                    : `${sl.shortDesc} (${sl.key}): ${statusText}`
                }
                onClick={
                  isScheduled
                    ? (e) => {
                        e.stopPropagation();
                        onSelectSlot(sl.key);
                        onSelectUnit(unit, sl.key, entry?.record);
                      }
                    : undefined
                }
                className={`min-w-[26px] h-6 px-1 inline-flex items-center justify-center rounded-lg text-[10px] font-mono font-bold border transition-transform ${badgeCls}`}
              >
                {sl.key}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <section
      className={`glass-raised rounded-2xl p-5 flex flex-col justify-between gap-4 border ${
        hasOverdueAny
          ? 'border-[#FF0000]/30 dark:border-red-500/40 shadow-[0_14px_34px_-12px_rgba(220,38,38,0.12)]'
          : 'border-[#00A859]/35 dark:border-emerald-500/40 shadow-[0_14px_34px_-12px_rgba(0,168,89,0.14)]'
      }`}
    >
      <div className="space-y-4">
        {/* A. HEADER KARTU */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 border backdrop-blur-md ${
                hasOverdueAny
                  ? 'bg-gradient-to-br from-amber-400/25 via-orange-500/15 to-rose-500/20 text-[#DC2626] dark:text-amber-300 border-amber-400/50 dark:border-rose-400/40'
                  : 'bg-[#00A859]/14 text-[#00A859] dark:text-emerald-300 border-[#00A859]/30'
              }`}
            >
              {hasOverdueAny ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white tracking-tight">
                Pembersihan Kendaraan Monitoring
              </h3>
            </div>
          </div>
        </div>

        {/* C. GRID 2 KOLOM DAFTAR 8 KENDARAAN OPERASIONAL */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-0.5">
          <div className="space-y-2">
            {col1Units.map((unit) => renderVehicleRow(unit))}
          </div>
          <div className="space-y-2">
            {col2Units.map((unit) => renderVehicleRow(unit))}
          </div>
        </div>
      </div>
    </section>
  );
}
