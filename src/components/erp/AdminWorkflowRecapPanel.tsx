import {
  Activity,
  ArrowRight,
  Biohazard,
  CalendarCheck2,
  Car,
  ClipboardCheck,
  FileCheck2,
  FileText,
  Package,
  PenTool,
  ShieldAlert,
  Shirt,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useMemo } from 'react';
import type { ErpMenuId } from '../../types/erp';
import {
  computeChecklistStats,
  DIVISION_CHECKLIST_TEMPLATES,
  loadDivisionChecklistState,
  type ChecklistDivisionId,
} from '../../utils/divisionChecklistTemplates';
import { AnimatedMayapadaLogo } from './AnimatedMayapadaLogo';

interface AdminWorkflowRecapPanelProps {
  userName: string;
  onNavigate: (menu: ErpMenuId) => void;
  onOpenPdfSettings?: () => void;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AdminWorkflowRecapPanel({
  userName,
  onNavigate,
  onOpenPdfSettings,
}: AdminWorkflowRecapPanelProps) {
  const todayIso = getTodayIso();

  const liveChecklistRecap = useMemo(() => {
    const ids: ChecklistDivisionId[] = ['security', 'linen', 'cleaning'];
    return ids.map((id) => {
      const tpl = DIVISION_CHECKLIST_TEMPLATES[id];
      const state = loadDivisionChecklistState(id, todayIso, userName);
      const allItems = tpl.groups.flatMap((g) => [...g.items, ...(state.customItems[g.id] ?? [])]);
      const pagi = computeChecklistStats(allItems, state.answers.pagi ?? {});
      const siang = computeChecklistStats(allItems, state.answers.siang ?? {});
      const malam = computeChecklistStats(allItems, state.answers.malam ?? {});
      const filledTotal = pagi.filled + siang.filled + malam.filled;
      const bestStats =
        malam.filled > 0 ? malam : siang.filled > 0 ? siang : pagi;
      return {
        id,
        name: tpl.divisionName,
        targetMenu:
          id === 'security'
            ? ('div-security-patrol' as ErpMenuId)
            : id === 'linen'
              ? ('div-linen-stock' as ErpMenuId)
              : ('div-cleaning-sweeping' as ErpMenuId),
        compliancePct: bestStats.compliancePct,
        filled: bestStats.filled,
        total: bestStats.total,
        temuan: pagi.temuan + siang.temuan + malam.temuan,
        hasInputToday: filledTotal > 0,
      };
    });
  }, [todayIso, userName]);

  const operationalDivisions: Array<{ label: string; menu: ErpMenuId; desc: string; icon: typeof ShieldAlert }> = [
    { label: 'Security', menu: 'div-security-patrol', desc: 'Patroli, Visitor & Pos (Non-CCTV)', icon: ShieldAlert },
    { label: 'Cleaning Service', menu: 'div-cleaning-sweeping', desc: 'Klinis, Toilet & Limbah Awal', icon: Sparkles },
    { label: 'Linen & Laundry', menu: 'div-linen-stock', desc: 'Penerimaan, Cuci & Distribusi', icon: Shirt },
    { label: 'Driver', menu: 'fleet', desc: 'Armada, Ambulans & Perawatan', icon: Car },
    { label: 'Hygiene', menu: 'div-hygiene-kendaraan', desc: 'Sanitasi, Limbah B3 & Pest', icon: Biohazard },
  ];

  const adminDivisions: Array<{ label: string; menu: ErpMenuId; desc: string; icon: typeof Activity }> = [
    { label: 'Pengelolaan Jenazah (Mortuary)', menu: 'mortuary', desc: 'Logbook & APD Kamar Jenazah', icon: Activity },
    { label: 'Aset', menu: 'assets', desc: 'Inventaris Aset Non Medis', icon: Package },
    { label: 'Ijin / Perizinan', menu: 'vehicle-tax', desc: 'Kendaraan, Outsource & Tenant', icon: FileCheck2 },
    { label: 'Budget', menu: 'div-budget-mon', desc: 'Alokasi, RAB & Verifikasi', icon: Wallet },
  ];

  return (
    <section className="liquid-glass rounded-[34px] p-5 lg:p-6 space-y-5">
      {/* Header + 3 Pilar Utama */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <AnimatedMayapadaLogo size="md" />
          <div className="min-w-0">
            <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#0077B6]/12 dark:bg-sky-500/20 text-[11px] font-extrabold text-[#0B2C5F] dark:text-sky-200">
              Admin General Affair · Akses Penuh 9 Bagian &amp; 3 Pilar
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-[#0B2C5F] dark:text-white tracking-tight mt-1">
              Arsitektur Operasional &amp; Rekapitulasi Lintas Bagian
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('sla')}
            className="btn-ocean inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>1. SLA → Periode</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
          >
            <FileText className="w-4 h-4 text-[#0077B6]" />
            <span>2. Pelaporan → Bagian</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('inspection-daily')}
            className="btn-fresh inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer"
          >
            <CalendarCheck2 className="w-4 h-4" />
            <span>3. Inspeksi (D/W/M)</span>
          </button>
          {onOpenPdfSettings && (
            <button
              type="button"
              onClick={onOpenPdfSettings}
              className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
            >
              <PenTool className="w-4 h-4 text-[#0077B6]" />
              <span>Setting PDF &amp; TTD</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Daily Compliance Summary for Security, Linen, Cleaning Service */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {liveChecklistRecap.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.targetMenu)}
            className="text-left rounded-[26px] p-4 bg-white/50 dark:bg-slate-900/50 border-[1.5px] border-white/75 dark:border-white/12 hover:bg-white/75 dark:hover:bg-slate-800/70 transition-all cursor-pointer space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#0B2C5F] dark:text-white">
                Checklist {item.name}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono text-[11px] font-extrabold">
                {item.hasInputToday ? `${item.compliancePct}% Patuh` : 'Siap Diisi'}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-white/70 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#0077B6] to-[#00A859] transition-all"
                style={{ width: `${item.total > 0 ? Math.round((item.filled / item.total) * 100) : 0}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
              <span>
                Terisi: <strong className="font-mono">{item.filled}/{item.total}</strong> item ·{' '}
                {item.temuan > 0 ? (
                  <span className="text-rose-600 font-bold">{item.temuan} Temuan</span>
                ) : (
                  <span>0 Temuan</span>
                )}
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#0077B6]" />
            </div>
          </button>
        ))}
      </div>

      {/* 2 Kelompok Besar: 5 Operasional + 4 Administrasi */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-[28px] p-4 bg-white/40 dark:bg-slate-900/40 border border-white/70 dark:border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#0077B6] dark:text-sky-300">
              Kelompok Operasional (5 Bagian)
            </h3>
            <span className="px-2.5 py-0.5 rounded-full bg-[#0077B6]/12 text-[#0B2C5F] dark:text-sky-200 text-[10px] font-bold">
              SLA · Pelaporan · Inspeksi
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {operationalDivisions.map((div) => {
              const Icon = div.icon;
              return (
                <button
                  key={div.label}
                  type="button"
                  onClick={() => onNavigate(div.menu)}
                  className="flex items-center gap-2.5 p-3 rounded-[22px] btn-liquid-glass text-left cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-full bg-[#0077B6]/12 dark:bg-sky-500/20 text-[#0077B6] dark:text-sky-300 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[#0B2C5F] dark:text-white truncate">{div.label}</div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">{div.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-[28px] p-4 bg-white/40 dark:bg-slate-900/40 border border-white/70 dark:border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#008C4B] dark:text-emerald-400">
              Kelompok Administrasi (4 Bagian)
            </h3>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
              Tata Kelola &amp; Anggaran
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {adminDivisions.map((div) => {
              const Icon = div.icon;
              return (
                <button
                  key={div.label}
                  type="button"
                  onClick={() => onNavigate(div.menu)}
                  className="flex items-center gap-2.5 p-3 rounded-[22px] btn-liquid-glass text-left cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-full bg-emerald-500/15 text-[#008C4B] dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[#0B2C5F] dark:text-white truncate">{div.label}</div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">{div.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
