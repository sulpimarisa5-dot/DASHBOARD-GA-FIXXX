import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SecurityPatrolLogRecord, SecurityPatrolSession } from '../../types/erp';
import { erpApi } from '../../utils/erpApi';
import { getOperationalDateIso } from '../../utils/erpLogic';
import {
  getSyncStatus,
  SYNC_STATUS_EVENT,
  type SyncStatusSnapshot,
} from '../../utils/realtimeSync';
import {
  getActivePatrolSession,
  getPatrolSessionStatus,
  SECURITY_PATROL_AREAS,
  SECURITY_PATROL_FLOOR_ROWS,
  SECURITY_PATROL_SESSIONS,
  type PatrolSessionCardStatus,
  type SecurityPatrolAreaDefinition,
} from '../../utils/securityPatrolTemplates';
import { useRemoteRefresh } from '../../utils/useRemoteRefresh';

interface SecurityPatrolFloorSelectViewProps {
  token: string;
  onSelectFloor: (area: SecurityPatrolAreaDefinition, initialSession?: SecurityPatrolSession) => void;
  onResetPatrolMenu?: () => void;
}

const SESSION_ORDER: SecurityPatrolSession[] = ['P1', 'P2', 'M1', 'M2'];

function getRoomSummary(area: SecurityPatrolAreaDefinition): { count: number; preview: string } {
  const allRooms = Object.values(area.roomsByCategory).flat().filter(Boolean);
  const preview = allRooms.slice(0, 3).join(', ');
  return {
    count: allRooms.length,
    preview: allRooms.length > 3 ? `${preview}, +${allRooms.length - 3} titik` : preview,
  };
}

function formatWibTime(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return 'Belum ada pembaruan';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return '—';
  const datePart = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
  const timePart = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(parsed)
    .replace('.', ':');
  return `${datePart}, ${timePart} WIB`;
}

function getStatusBadgeClasses(status: PatrolSessionCardStatus): {
  wrapper: string;
  dot: string;
  label: string;
} {
  if (status === 'filled') {
    return {
      wrapper:
        'bg-sky-500/14 border-sky-500/40 text-sky-900 dark:bg-sky-500/20 dark:border-sky-400/40 dark:text-sky-200 shadow-[inset_0_1px_1px_rgba(255,255,255,0.65)]',
      dot: 'bg-sky-600 dark:bg-sky-400',
      label: 'Terisi',
    };
  }
  if (status === 'missed') {
    return {
      wrapper:
        'bg-rose-500/12 border-rose-500/40 text-rose-800 dark:bg-rose-500/20 dark:border-rose-400/40 dark:text-rose-200 shadow-[inset_0_1px_1px_rgba(255,255,255,0.55)]',
      dot: 'bg-rose-600 dark:bg-rose-400',
      label: 'Terlewat',
    };
  }
  return {
    wrapper:
      'bg-emerald-500/12 border-emerald-500/40 text-emerald-900 dark:bg-emerald-500/20 dark:border-emerald-400/40 dark:text-emerald-200 shadow-[inset_0_1px_1px_rgba(255,255,255,0.65)]',
    dot: 'bg-[#00A859] dark:bg-emerald-400',
    label: 'Belum Isi',
  };
}

export function SecurityPatrolFloorSelectView({
  token,
  onSelectFloor,
  onResetPatrolMenu,
}: SecurityPatrolFloorSelectViewProps) {
  const [allLogs, setAllLogs] = useState<SecurityPatrolLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(() => getSyncStatus());

  const todayIso = useMemo(() => getOperationalDateIso(), [nowTick]);
  const activeSession = useMemo(() => getActivePatrolSession(nowTick), [nowTick]);
  const activeSessionMeta = useMemo(
    () => SECURITY_PATROL_SESSIONS.find((s) => s.code === activeSession),
    [activeSession],
  );

  const loadLogs = useCallback(async () => {
    try {
      const res = await erpApi.getSecurityPatrolLogs(token);
      setAllLogs(res.records ?? []);
    } catch {
      // Retain last cached/optimistic state on transient error
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  // Keep Jakarta clock fresh every minute so session statuses update automatically
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Listen to real-time sync status (Firestore onSnapshot + BroadcastChannel + offline queue)
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<SyncStatusSnapshot>).detail;
      if (detail) setSyncStatus(detail);
    };
    window.addEventListener(SYNC_STATUS_EVENT, handler);
    setSyncStatus(getSyncStatus());
    return () => window.removeEventListener(SYNC_STATUS_EVENT, handler);
  }, []);

  // Refresh immediately when another tab/device updates patrol records
  useRemoteRefresh(() => {
    void loadLogs();
  });

  // Lookup map: `${areaId}__${sessionCode}` -> latest record for today
  const todayLogsMap = useMemo(() => {
    const map = new Map<string, SecurityPatrolLogRecord>();
    for (const rec of allLogs) {
      if (rec.logDate !== todayIso) continue;
      const key = `${rec.areaId}__${rec.sessionCode}`;
      const existing = map.get(key);
      if (!existing || (rec.updatedAt || '') > (existing.updatedAt || '')) {
        map.set(key, rec);
      }
    }
    return map;
  }, [allLogs, todayIso]);

  const areaById = useMemo(() => {
    const map = new Map<string, SecurityPatrolAreaDefinition>();
    for (const a of SECURITY_PATROL_AREAS) map.set(a.id, a);
    return map;
  }, []);

  // Summary metrics for footer
  const { filledActiveCount, lastUpdatedIso } = useMemo(() => {
    let filled = 0;
    let latest: string | null = null;
    for (const area of SECURITY_PATROL_AREAS) {
      if (todayLogsMap.has(`${area.id}__${activeSession}`)) {
        filled += 1;
      }
      for (const s of SESSION_ORDER) {
        const rec = todayLogsMap.get(`${area.id}__${s}`);
        if (rec?.updatedAt && (!latest || rec.updatedAt > latest)) {
          latest = rec.updatedAt;
        }
      }
    }
    if (!latest && syncStatus.lastSyncedAt) {
      latest = syncStatus.lastSyncedAt;
    }
    return { filledActiveCount: filled, lastUpdatedIso: latest };
  }, [todayLogsMap, activeSession, syncStatus.lastSyncedAt]);

  const isOnlineSynced =
    syncStatus.online &&
    syncStatus.initialSyncComplete &&
    syncStatus.pendingCount === 0 &&
    !syncStatus.lastError;

  const renderFloorCard = (area: SecurityPatrolAreaDefinition) => {
    const roomSummary = getRoomSummary(area);
    const sessionStatuses = SESSION_ORDER.map((sess) => {
      const rec = todayLogsMap.get(`${area.id}__${sess}`);
      const status = getPatrolSessionStatus(todayIso, sess, Boolean(rec), nowTick);
      return { sess, status, rec };
    });
    const filledCount = sessionStatuses.filter((s) => s.status === 'filled').length;

    return (
      <div
        key={area.id}
        role="button"
        tabIndex={0}
        onClick={() => onSelectFloor(area, activeSession)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectFloor(area, activeSession);
          }
        }}
        className="group relative flex flex-col justify-between rounded-3xl p-4 sm:p-5 bg-gradient-to-br from-white/92 via-white/82 to-sky-50/75 dark:from-slate-900/90 dark:via-slate-900/80 dark:to-slate-800/75 backdrop-blur-xl border border-white/85 dark:border-white/15 shadow-[0_14px_30px_-14px_rgba(10,54,108,0.28),0_4px_10px_-4px_rgba(10,54,108,0.12),inset_0_1.5px_1px_rgba(255,255,255,0.95)] hover:shadow-[0_18px_36px_-12px_rgba(0,168,89,0.26),0_6px_16px_-6px_rgba(10,54,108,0.2),inset_0_1.5px_1px_rgba(255,255,255,1)] hover:-translate-y-0.5 active:translate-y-0 active:shadow-[inset_0_4px_10px_rgba(10,54,108,0.18)] transition-all duration-200 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#00A859]"
      >
        {/* Top Accent Rim */}
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#0A366C] to-[#00A859] text-white flex items-center justify-center shrink-0 shadow-[0_8px_18px_-6px_rgba(10,54,108,0.5),inset_0_1px_1px_rgba(255,255,255,0.45)]">
                <Building2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base font-extrabold text-[#0A366C] dark:text-white tracking-tight truncate">
                  {area.name}
                </h2>
                <span className="inline-flex items-center mt-0.5 px-2 py-0.5 rounded-md bg-[#0A366C]/8 dark:bg-sky-500/15 border border-[#0A366C]/15 dark:border-sky-400/25 font-mono text-[10px] font-bold text-[#0A366C] dark:text-sky-300 tracking-wide">
                  {area.qrCode}
                </span>
              </div>
            </div>

            <span className="shrink-0 text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 tabular-nums shadow-[inset_0_1px_2px_rgba(10,54,108,0.08)]">
              {filledCount}/4 sesi
            </span>
          </div>

          {/* Room / Checkpoint Summary (Debossed subtle panel) */}
          <div className="rounded-2xl px-3 py-2.5 bg-slate-100/70 dark:bg-slate-950/55 border border-slate-200/75 dark:border-slate-800 shadow-[inset_0_2px_5px_rgba(10,54,108,0.07)]">
            <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <span>Titik Pemeriksaan</span>
              <span className="font-mono text-[#0A366C] dark:text-emerald-300">
                {roomSummary.count} area
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-slate-700 dark:text-slate-300 line-clamp-2">
              {roomSummary.preview}
            </p>
          </div>

          {/* Multi-Session Status Tray (Debossed / Tenggelam) */}
          <div className="rounded-2xl p-2 bg-slate-100/80 dark:bg-slate-950/65 border border-slate-200/80 dark:border-slate-800 shadow-[inset_0_2px_6px_rgba(10,54,108,0.09)]">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-1.5">
              {sessionStatuses.map(({ sess, status }) => {
                const style = getStatusBadgeClasses(status);
                const isCurrent = sess === activeSession;
                return (
                  <div
                    key={sess}
                    title={`Sesi ${sess}: ${style.label}${isCurrent ? ' (Sesi Aktif)' : ''}`}
                    className={`flex flex-col items-center justify-center rounded-xl px-1.5 py-1.5 border text-center transition-colors ${style.wrapper} ${
                      isCurrent ? 'ring-1 ring-offset-1 ring-[#0A366C]/35 dark:ring-emerald-400/50 ring-offset-transparent' : ''
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
                      <span className="text-[10px] font-extrabold leading-none">{sess}</span>
                    </div>
                    <span className="mt-1 text-[9px] font-bold leading-none opacity-95">
                      {style.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Action Button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectFloor(area, activeSession);
          }}
          className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#0A366C] via-[#0B547A] to-[#00A859] hover:brightness-110 text-white text-xs font-extrabold tracking-wide shadow-[0_10px_20px_-8px_rgba(10,54,108,0.5),inset_0_1px_1px_rgba(255,255,255,0.45)] group-active:shadow-[inset_0_3px_8px_rgba(0,0,0,0.28)] transition-all cursor-pointer"
        >
          <span>Mulai Ceklist</span>
          <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* ==================== HEADER & BREADCRUMB (Tanpa QR Scanner & Tanpa Export) ==================== */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-white/90 via-white/80 to-emerald-50/65 dark:from-slate-900/90 dark:via-slate-900/80 dark:to-emerald-950/35 backdrop-blur-xl border border-white/85 dark:border-white/15 shadow-[0_16px_36px_-14px_rgba(10,54,108,0.22),inset_0_1.5px_1px_rgba(255,255,255,0.95)] p-5 sm:p-6">
        <div className="pointer-events-none absolute -top-12 -right-12 w-48 h-48 rounded-full bg-gradient-to-br from-[#00A859]/20 to-[#0A366C]/15 blur-2xl" />

        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            {/* Clickable Breadcrumb */}
            <nav
              aria-label="Breadcrumb Patroli Keamanan"
              className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400"
            >
              <button
                type="button"
                onClick={() => onResetPatrolMenu?.()}
                className="hover:text-[#0A366C] dark:hover:text-emerald-300 underline-offset-2 hover:underline transition-colors cursor-pointer"
              >
                Security
              </button>
              <ChevronRight className="w-3 h-3 shrink-0" />
              <button
                type="button"
                onClick={() => onResetPatrolMenu?.()}
                className="text-[#0A366C] dark:text-emerald-300 font-extrabold hover:underline underline-offset-2 cursor-pointer"
              >
                Patroli Keamanan
              </button>
            </nav>

            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#0A366C] to-[#00A859] text-white flex items-center justify-center shrink-0 shadow-[0_8px_18px_-6px_rgba(10,54,108,0.45),inset_0_1px_1px_rgba(255,255,255,0.45)]">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-display text-xl sm:text-2xl font-extrabold text-[#0A366C] dark:text-white tracking-tight leading-tight">
                  Pilih Lantai Patroli Keamanan
                </h1>
                <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 mt-0.5">
                  Pilih lantai patroli untuk membuka formulir pemeriksaan multi-sesi (P1, P2, M1, M2) secara real-time.
                </p>
              </div>
            </div>
          </div>

          {/* Compact Status Legend (Debossed Tray) */}
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-2xl bg-slate-100/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 shadow-[inset_0_2px_5px_rgba(10,54,108,0.08)]">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-800 dark:text-sky-300">
              <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              Terisi
            </span>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
              <Clock className="w-3.5 h-3.5 text-[#00A859] dark:text-emerald-400" />
              Belum Isi
            </span>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-800 dark:text-rose-300">
              <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              Terlewat
            </span>
          </div>
        </div>
      </div>

      {/* ==================== GRID KARTU LANTAI (3 BARIS) ==================== */}
      {loading && allLogs.length === 0 ? (
        <div className="rounded-3xl bg-white/75 dark:bg-slate-900/75 border border-white/80 dark:border-white/15 p-10 text-center text-xs font-semibold text-slate-500 dark:text-slate-400 shadow-sm">
          Memuat status patroli seluruh lantai secara real-time...
        </div>
      ) : (
        <div className="space-y-4">
          {SECURITY_PATROL_FLOOR_ROWS.map((rowIds, rowIdx) => {
            const areas = rowIds
              .map((id) => areaById.get(id))
              .filter((a): a is SecurityPatrolAreaDefinition => Boolean(a));
            const gridColsClass =
              rowIdx === 0
                ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'
                : 'grid-cols-1 md:grid-cols-3';
            return (
              <div key={`floor-row-${rowIdx}`} className={`grid ${gridColsClass} gap-4`}>
                {areas.map((area) => renderFloorCard(area))}
              </div>
            );
          })}
        </div>
      )}

      {/* ==================== FOOTER RINGKAS STATUS PATROLI HARI INI ==================== */}
      <div className="rounded-2xl bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-white/80 dark:border-white/15 shadow-[0_10px_24px_-12px_rgba(10,54,108,0.18),inset_0_1px_1px_rgba(255,255,255,0.85)] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-gradient-to-r from-[#0A366C]/10 to-[#00A859]/10 border border-[#0A366C]/15 dark:border-emerald-400/25">
            <span className="font-bold text-[#0A366C] dark:text-white">
              Sesi Aktif {activeSession}
              {activeSessionMeta ? ` (${activeSessionMeta.windowLabel} WIB)` : ''}
            </span>
            <span className="text-slate-300 dark:text-slate-600">•</span>
            <span className="font-extrabold text-[#00A859] dark:text-emerald-300 tabular-nums">
              {filledActiveCount}/{SECURITY_PATROL_AREAS.length} lantai terisi
            </span>
          </div>

          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            Update terakhir:{' '}
            <strong className="font-bold text-[#0A366C] dark:text-white">
              {formatWibTime(lastUpdatedIso)}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {!syncStatus.online ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-200 text-[11px] font-bold">
              <WifiOff className="w-3.5 h-3.5" />
              Mode Offline ({syncStatus.pendingCount} antrean)
            </span>
          ) : syncStatus.pendingCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-500/35 text-sky-800 dark:text-sky-200 text-[11px] font-bold">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              Menyinkronkan {syncStatus.pendingCount} perubahan...
            </span>
          ) : isOnlineSynced ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold">
              <span className="w-2 h-2 rounded-full bg-[#00A859] animate-pulse" />
              <Wifi className="w-3.5 h-3.5" />
              Live Sync Connected
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold">
              <span className="w-2 h-2 rounded-full bg-[#00A859]" />
              Sinkronisasi Aktif
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
