import { Ambulance, Bike, Car } from 'lucide-react';
import { useMemo } from 'react';
import type { VehicleWashScheduleRecord } from '../../types/erp';
import { getLocalIsoDate } from '../../utils/erpLogic';

export type CleaningSlotKey = 'M1' | 'M2' | 'M3' | 'M4' | 'R';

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

export function formatWashTypeDisplay(washType?: string): string {
  const norm = (washType || '').trim().toUpperCase();
  if (norm === 'M1') return 'M1 (Mingguan 1)';
  if (norm === 'M2') return 'M2 (Mingguan 2)';
  if (norm === 'M3') return 'M3 (Mingguan 3)';
  if (norm === 'M4') return 'M4 (Mingguan 4)';
  if (norm === 'R' || norm === 'RUTIN') return 'R (Rutin 1x Perbulan)';
  return washType || '-';
}

export function getCleaningSlotDateRangeLabel(slot: CleaningSlotKey): string {
  if (slot === 'M1') return 'Mingguan 1';
  if (slot === 'M2') return 'Mingguan 2';
  if (slot === 'M3') return 'Mingguan 3';
  if (slot === 'M4') return 'Mingguan 4';
  return 'Rutin (1x Perbulan)';
}

/** Ikon carwash: mobil dengan semprotan air & busa sabun. */
export function CarWashIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 16.5 5.6 10a2 2 0 0 1 1.94-1.5h6.92A2 2 0 0 1 16.4 10L18 16.5" />
      <path d="M3 16.5h18" />
      <path d="M5 20v-3.5M17 20v-3.5" />
      <circle cx="7.5" cy="18.2" r="1.6" />
      <circle cx="14.5" cy="18.2" r="1.6" />
      <circle cx="18.6" cy="4.4" r="1.5" />
      <circle cx="14.8" cy="3.2" r="1.1" />
      <circle cx="20.8" cy="7.6" r="1" />
      <path d="M11.5 5.2c.8-.9 2-1.3 3.1-1" />
    </svg>
  );
}

export type CleaningSlotStatus = 'done' | 'overdue' | 'upcoming' | 'empty';

export interface UnitCleaningSlotMap {
  M1: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
  M2: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
  M3: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
  M4: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
  R: { status: CleaningSlotStatus; record?: VehicleWashScheduleRecord };
}

function getSlotStatusFromRecord(
  rec: VehicleWashScheduleRecord | undefined,
  todayIso: string,
): CleaningSlotStatus {
  if (!rec) return 'empty';
  if (rec.status === 'Selesai' || rec.realization) return 'done';
  const washDateIso = (rec.washDate || '').trim().slice(0, 10);
  // Terjadwal (biru) selama belum lewat tanggalnya; Terlewat (merah) setelahnya.
  if (washDateIso && washDateIso < todayIso) {
    return 'overdue';
  }
  return 'upcoming';
}

/**
 * Slot monitoring dibaca langsung dari pilihan Jenis Pencucian (M1/M2/M3/M4/R)
 * tanpa pembatasan rentang tanggal.
 */
export function getCleaningSlotKeyForRecord(
  record: Pick<VehicleWashScheduleRecord, 'washDate' | 'washType' | 'notes'>,
): CleaningSlotKey | null {
  const rawType = (record.washType || '').trim();
  const upperType = rawType.toUpperCase();
  if (
    upperType === 'M1' ||
    upperType === 'M2' ||
    upperType === 'M3' ||
    upperType === 'M4' ||
    upperType === 'R'
  ) {
    return upperType;
  }
  const typeSlot = upperType.match(/^(M1|M2|M3|M4|R)\b/)?.[1];
  if (typeSlot) return typeSlot as CleaningSlotKey;
  if (/rutin|bulanan/i.test(rawType)) return 'R';
  const tag = (record.notes || '').match(/\b(M1|M2|M3|M4|R)\b/i)?.[1]?.toUpperCase();
  if (tag === 'M1' || tag === 'M2' || tag === 'M3' || tag === 'M4' || tag === 'R') {
    return tag;
  }
  if (/mingguan/i.test(rawType)) return 'M1';
  return null;
}

export function buildUnitCleaningMap(
  washRecords: VehicleWashScheduleRecord[],
  plateNumber: string,
  monthKey: string,
  todayIso: string = getLocalIsoDate(),
): UnitCleaningSlotMap {
  const normPlate = plateNumber.replace(/[^A-Z0-9]/gi,'').toUpperCase();
  const unitMonthRecords = washRecords.filter(
    (w) =>
      w.plateNumber.replace(/[^A-Z0-9]/gi,'').toUpperCase() === normPlate &&
      (!monthKey || (w.washDate || '').trim().slice(0, 7) === monthKey),
  );

  // Setiap slot M1/M2/M3/M4/R dibaca langsung dari jenis jadwalnya (bebas tanggal).
  const pickSlot = (slot: CleaningSlotKey): VehicleWashScheduleRecord | undefined => {
    const candidates = unitMonthRecords
      .filter((w) => getCleaningSlotKeyForRecord(w) === slot)
      .sort((a, b) => {
        const d = (a.washDate || '').localeCompare(b.washDate || '');
        if (d !== 0) return d;
        const doneA = a.status === 'Selesai' || Boolean(a.realization) ? 1 : 0;
        const doneB = b.status === 'Selesai' || Boolean(b.realization) ? 1 : 0;
        if (doneA !== doneB) return doneA - doneB;
        const msA = Number(a.updatedAtMs ?? a.createdAtMs ?? (a.realization?.updatedAt ? Date.parse(a.realization.updatedAt) : 0));
        const msB = Number(b.updatedAtMs ?? b.createdAtMs ?? (b.realization?.updatedAt ? Date.parse(b.realization.updatedAt) : 0));
        return msA - msB;
      });
    return candidates[candidates.length - 1];
  };

  const m1 = pickSlot('M1');
  const m2 = pickSlot('M2');
  const m3 = pickSlot('M3');
  const m4 = pickSlot('M4');
  const r = pickSlot('R');

  return {
    M1: { status: getSlotStatusFromRecord(m1, todayIso), record: m1 },
    M2: { status: getSlotStatusFromRecord(m2, todayIso), record: m2 },
    M3: { status: getSlotStatusFromRecord(m3, todayIso), record: m3 },
    M4: { status: getSlotStatusFromRecord(m4, todayIso), record: m4 },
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
    source?: 'row' | 'slot',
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
      // Plat tanpa jadwal M1/M2/M3/M4/R tidak bisa diklik.
      if (!hasAnySchedule || !preferredTarget) return;
      onSelectUnit(unit, preferredTarget.slot, preferredTarget.entry.record, 'row');
    };

    return (
      <div
        key={unit.plateNumber}
        role={hasAnySchedule ? 'button' : undefined}
        tabIndex={hasAnySchedule ? 0 : undefined}
        aria-disabled={!hasAnySchedule}
        title={
          hasAnySchedule
            ? `Klik untuk membuka Pembersihan Kendaraan ${unit.plateNumber} (Melihat / Mengisi)`
            : `Belum ada jadwal M1/M2/M3/M4/R untuk ${unit.plateNumber}`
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
            : 'cursor-not-allowed opacity-75'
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
                ? 'Selesai'
                : st === 'upcoming'
                  ? `Terjadwal (${scheduleDate})`
                  : st === 'overdue'
                    ? `Terlewat (${scheduleDate || '-'})`
                    : 'Belum Ada Jadwal';

            const badgeCls =
              st === 'done'
                ? 'bg-[#00A859] text-white border-[#00A859] hover:scale-105 cursor-pointer'
                : st === 'upcoming'
                  ? 'bg-[#0077B6] text-white border-[#0077B6] hover:scale-105 cursor-pointer'
                  : st === 'overdue'
                    ? 'bg-[#DC2626] text-white border-[#DC2626] hover:scale-105 cursor-pointer'
                    : 'bg-slate-200/80 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-slate-700 cursor-not-allowed opacity-75';

            return (
              <button
                key={sl.key}
                type="button"
                disabled={!isScheduled}
                title={
                  isScheduled
                    ? `${sl.shortDesc} (${sl.key}, ${getCleaningSlotDateRangeLabel(sl.key)}): ${statusText}`
                    : `${sl.shortDesc} (${sl.key}, ${getCleaningSlotDateRangeLabel(sl.key)}): ${statusText}`
                }
                onClick={
                  isScheduled
                    ? (e) => {
                        e.stopPropagation();
                        onSelectSlot(sl.key);
                        onSelectUnit(unit, sl.key, entry?.record, 'slot');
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
              <CarWashIcon className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white tracking-tight">
                Monitoring Pembersihan Kendaraan
              </h3>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#00A859]" />Terisi/Selesai : Hijau</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#0077B6]" />Terjadwal : Biru</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#DC2626]" />Terlewat : Merah</span>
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
