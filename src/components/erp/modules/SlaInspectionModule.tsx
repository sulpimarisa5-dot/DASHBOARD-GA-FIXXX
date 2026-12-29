import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import {
  Calendar,
  CheckCircle2,
  Download,
  FileDown,
  Plus,
  Settings2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DepartmentRecord,
  ErpRoleCode,
  InspectionRecord,
  MasterItemRecord,
  RolePermissionEntry,
  SlaRecord,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { calculateSlaCompliance, hasModulePermission, SLA_SIX_UNITS } from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import {
  exportDivisionChecklistToPdf,
  loadPdfSignatureConfig,
} from '../../../utils/pdfSignatureSettings';
import { AnimatedMayapadaLogo } from '../AnimatedMayapadaLogo';

type SlaInspectionMode = 'sla' | 'Daily' | 'Weekly' | 'Monthly';
type SlaPeriodFilter = 'ALL' | 'Harian' | 'Mingguan' | 'Bulanan' | 'Tahunan';

const DEFAULT_DAILY_CHECKLIST: Record<string, string[]> = {
  Security: [
    'Pengecekan kelengkapan personel jaga Pos Utama, Pos IGD & Pos Parkir sesuai jadwal shift',
    'Pemeriksaan buku mutasi patroli, akses Emergency Exit, dan jalur ambulans steril',
    'Verifikasi kelengkapan log Visitor, Work Permit vendor, dan pengembalian kartu akses',
    'Uji fungsi HT komunikasi lapangan & palang parkir (boom gate) — Non-CCTV',
  ],
  'Linen & Laundry': [
    'Pemisahan kantong linen infeksius (kuning) dan non-infeksius di area penerimaan',
    'Monitoring takaran chemical laundry & suhu air termal disinfeksi',
    'Pengecekan stok akhir linen bersih harian dan ketepatan distribusi ke paviliun',
    'Verifikasi pemisahan troli linen bersih & kotor dalam kondisi tertutup',
  ],
  'Cleaning Service': [
    'Pengepelan damp mopping disinfektan area klinis, poliklinik & koridor publik',
    'Disinfeksi high-touch surfaces (gagang pintu, nurse station, tombol lift, handrail)',
    'Sanitasi toilet umum/pasien, ketersediaan sabun/tisu & pemasangan Wet Floor Sign',
    'Pengosongan tempat sampah maksimal 2/3 kapasitas dan pengangkutan ke TPS B3/Domestik',
  ],
  DEFAULT: [
    'Kebersihan lantai Pagi (Lt. 1, 2, 3, 9) & Middle (Lt. B, 5-8, 10, Outdoor)',
    'Kesiapan pos jaga Security, akses ambulans & buku tamu Visitor (Non-CCTV)',
    'Ceklis kendaraan operasional & ambulans siap pakai',
    'Retur + stok linen bersih & kebersihan ruang penyimpanan',
  ],
};

const DEFAULT_WEEKLY_CHECKLIST: Record<string, string[]> = {
  Security: [
    'Audit kelengkapan APAR & kotak Hydrant di seluruh lantai gedung',
    'Evaluasi mingguan log tamu/vendor eksternal & izin kerja (Work Permit)',
    'Pengecekan berkala penerangan perimeter gedung, pagar & area basement',
    'Review kedisiplinan serah terima shift & kesiapan perlengkapan pos jaga',
  ],
  'Linen & Laundry': [
    'Audit kebersihan rak, suhu & kelembapan gudang penyimpanan linen bersih (FIFO)',
    'Rekapitulasi linen rusak/noda permanen & pengajuan aphkir mingguan',
    'Pemeriksaan performa mesin cuci, dryer, dan mesin setrika laundry',
    'Evaluasi ketepatan waktu distribusi linen antar ruangan rawat inap',
  ],
  'Cleaning Service': [
    'Deep cleaning & scrubbing lantai lobi, koridor utama, serta tangga darurat',
    'Pembersihan kaca tinggi, partisi pendaftaran, dan langit-langit area publik',
    'Audit kelengkapan APD petugas & kondisi peralatan janitor trolley',
    'Evaluasi mingguan respon keluhan kebersihan dari unit rawat inap & poliklinik',
  ],
  DEFAULT: [
    'Audit kebersihan mendalam area publik, kulkas unit & sanitasi toilet',
    'Kelengkapan isi janitor trolley, stok chemical, sabun & tisu',
    'Audit rotasi stok linen FIFO & kelayakan kain siap pakai',
    'Review mingguan kepatuhan pos Security, akses darurat & kelancaran armada',
  ],
};

const DEFAULT_MONTHLY_CHECKLIST: Record<string, string[]> = {
  Security: [
    'Evaluasi bulanan kepatuhan SLA respon darurat & insiden keamanan area RS',
    'Audit menyeluruh sistem penguncian ruangan vital (Farmasi, Rekam Medis, Utilitas)',
    'Review daftar izin akses vendor/outsource dan pembaruan SOP patroli bulanan',
    'Evaluasi performa & kelengkapan seragam/alat komunikasi seluruh regu Security',
  ],
  'Linen & Laundry': [
    'Stock opname bulanan total inventaris linen RS vs pemakaian aktual',
    'Audit hasil uji mikrobiologi / kualitas air & kepatuhan termal disinfeksi bulanan',
    'Evaluasi biaya pemakaian chemical laundry dan rasio pengadaan linen baru',
    'Review kepuasan unit keperawatan terhadap ketersediaan & kualitas linen bersih',
  ],
  'Cleaning Service': [
    'Audit kepatuhan mutu kebersihan bulanan seluruh lantai & zona risiko tinggi',
    'Evaluasi pemakaian bahan kimia pembersih, tisu, sabun & perlengkapan sanitasi',
    'Verifikasi manifest pengangkutan limbah B3/domestik bulanan bersama tim Hygiene',
    'Penilaian kinerja tim Cleaning Service & jadwal pelatihan ulang SOP K3RS',
  ],
  DEFAULT: [
    'Rekapitulasi bulanan kepatuhan SLA lintas 9 Bagian General Affairs',
    'Audit menyeluruh fasilitas gedung, utilitas vital, dan program kerja bulanan',
    'Stock opname aset non-medis, stok linen, dan perlengkapan operasional',
    'Review kepuasan unit layanan RS & penetapan rencana perbaikan bulan berikutnya',
  ],
};

interface SlaInspectionModuleProps {
  mode: SlaInspectionMode;
  onSwitchMode: (m: SlaInspectionMode) => void;
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  divisionScope?: string | null;
  departments: DepartmentRecord[];
  masterItems: MasterItemRecord[];
  onOpenPdfSettings: (defaultTitle?: string) => void;
  onChecklistChanged?: () => void | Promise<void>;
}

function resolveScopeUnit(divisionScope?: string | null, roleCode?: ErpRoleCode): string | null {
  if (roleCode === 'SUPER_ADMIN') return null;
  const s = (divisionScope ?? '').toLowerCase();
  if (s === 'security') return 'Security';
  if (s.includes('linen')) return 'Linen & Laundry';
  if (s.includes('cleaning')) return 'Cleaning Service';
  return null;
}

export function SlaInspectionModule({
  mode,
  onSwitchMode,
  token,
  roleCode,
  permissions,
  userName,
  divisionScope,
  departments,
  onOpenPdfSettings,
  onChecklistChanged,
}: SlaInspectionModuleProps) {
  const lockedScope = resolveScopeUnit(divisionScope, roleCode);
  const todayIso = new Date().toISOString().slice(0, 10);

  const [slas, setSlas] = useState<SlaRecord[]>([]);
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [openSla, setOpenSla] = useState(false);
  const [openInsp, setOpenInsp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unitFilter, setUnitFilter] = useState<string>(lockedScope ?? 'ALL');
  const [periodFilter, setPeriodFilter] = useState<SlaPeriodFilter>('ALL');

  const availableUnits = useMemo(() => {
    if (lockedScope) return [lockedScope];
    return [...SLA_SIX_UNITS, 'Mortuary', 'Aset', 'Perizinan', 'Budget'];
  }, [lockedScope]);

  // SLA form
  const [slaCat, setSlaCat] = useState<string>(lockedScope ?? SLA_SIX_UNITS[0]);
  const [slaDeptId, setSlaDeptId] = useState('');
  const [slaReqDate, setSlaReqDate] = useState(todayIso);
  const [slaTargetDate, setSlaTargetDate] = useState(todayIso);
  const [slaPic, setSlaPic] = useState(userName ?? '');
  const [slaPeriodTag, setSlaPeriodTag] = useState<'Harian' | 'Mingguan' | 'Bulanan' | 'Tahunan'>('Bulanan');
  const [slaNotes, setSlaNotes] = useState('');

  // Inspection form
  const [inspDate, setInspDate] = useState(todayIso);
  const [inspector, setInspector] = useState(userName ?? '');
  const [inspLocation, setInspLocation] = useState(
    lockedScope ? `Area Operasional ${lockedScope}` : 'Gedung Utama & Basement',
  );
  const [inspFindings, setInspFindings] = useState('');
  const [inspAction, setInspAction] = useState('');
  const [inspPic, setInspPic] = useState(userName ?? '');
  const [inspDue, setInspDue] = useState(todayIso);
  const [inspChecks, setInspChecks] = useState<boolean[]>([true, true, true, true]);

  const canCreateSla = hasModulePermission(roleCode, permissions, 'sla', 'create');
  const canEditSla = hasModulePermission(roleCode, permissions, 'sla', 'edit');
  const canCreateInsp = hasModulePermission(roleCode, permissions, 'inspections', 'create');
  const canEditInsp = hasModulePermission(roleCode, permissions, 'inspections', 'edit');

  useEffect(() => {
    if (lockedScope) {
      setUnitFilter(lockedScope);
      setSlaCat(lockedScope);
      setInspLocation(`Area Operasional ${lockedScope}`);
    }
  }, [lockedScope]);

  const load = useCallback(async () => {
    try {
      const [sRes, iRes] = await Promise.all([
        hasModulePermission(roleCode, permissions, 'sla', 'view')
          ? erpApi.getSla(token)
          : Promise.resolve({ records: [] }),
        hasModulePermission(roleCode, permissions, 'inspections', 'view')
          ? erpApi.getInspections(token)
          : Promise.resolve({ records: [] }),
      ]);
      setSlas(sRes.records);
      setInspections(iRes.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data SLA & Inspeksi.');
    }
  }, [token, roleCode, permissions]);

  useEffect(() => {
    load();
    const onRemote = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (source === 'firestore-remote' || source === 'broadcast-remote') {
        void load();
      }
    };
    window.addEventListener('mhkn-ga-data-mutated', onRemote);
    return () => window.removeEventListener('mhkn-ga-data-mutated', onRemote);
  }, [load]);

  useEffect(() => {
    if (!slaDeptId && departments[0]) setSlaDeptId(departments[0].id);
  }, [departments, slaDeptId]);

  const matchesScopeText = useCallback((text: string, scope: string) => {
    const low = text.toLowerCase();
    const s = scope.toLowerCase();
    if (s.includes('linen')) return low.includes('linen') || low.includes('laundry');
    if (s.includes('cleaning')) return low.includes('cleaning') || low.includes('cs') || low.includes('kebersihan');
    if (s.includes('security')) return low.includes('security') || low.includes('keamanan') || low.includes('pos');
    return low.includes(s);
  }, []);

  const filteredSlas = useMemo(() => {
    let base = slas;
    if (lockedScope) {
      base = base.filter(
        (s) =>
          matchesScopeText(s.category || '', lockedScope) ||
          matchesScopeText(s.departmentName || '', lockedScope) ||
          matchesScopeText(s.notes || '', lockedScope),
      );
    } else if (unitFilter !== 'ALL') {
      base = base.filter(
        (s) =>
          matchesScopeText(s.category || '', unitFilter) ||
          matchesScopeText(s.departmentName || '', unitFilter),
      );
    }

    if (periodFilter !== 'ALL') {
      base = base.filter((s) => {
        const noteText = (s.notes || '').toLowerCase();
        if (noteText.includes(periodFilter.toLowerCase())) return true;
        // Fallback date diff heuristic
        const req = new Date(s.requestDate).getTime();
        const tgt = new Date(s.targetDate).getTime();
        const diffDays = Number.isFinite(req) && Number.isFinite(tgt) ? Math.round((tgt - req) / 86400000) : 1;
        if (periodFilter === 'Harian') return diffDays <= 1;
        if (periodFilter === 'Mingguan') return diffDays > 1 && diffDays <= 7;
        if (periodFilter === 'Bulanan') return diffDays > 7 && diffDays <= 35;
        return diffDays > 35;
      });
    }
    return base;
  }, [slas, lockedScope, unitFilter, periodFilter, matchesScopeText]);

  const unitSummaries = useMemo(() => {
    const units = lockedScope ? [lockedScope] : SLA_SIX_UNITS;
    return units.map((unit) => {
      const rows = slas.filter(
        (s) =>
          matchesScopeText(s.category || '', unit) ||
          matchesScopeText(s.departmentName || '', unit),
      );
      return { unit, ...calculateSlaCompliance(rows) };
    });
  }, [slas, lockedScope, matchesScopeText]);

  const slaMetrics = useMemo(() => calculateSlaCompliance(filteredSlas), [filteredSlas]);

  const activeChecklist = useMemo(() => {
    const key = lockedScope ?? 'DEFAULT';
    if (mode === 'Weekly') return DEFAULT_WEEKLY_CHECKLIST[key] ?? DEFAULT_WEEKLY_CHECKLIST.DEFAULT;
    if (mode === 'Monthly') return DEFAULT_MONTHLY_CHECKLIST[key] ?? DEFAULT_MONTHLY_CHECKLIST.DEFAULT;
    return DEFAULT_DAILY_CHECKLIST[key] ?? DEFAULT_DAILY_CHECKLIST.DEFAULT;
  }, [mode, lockedScope]);

  const filteredInsp = useMemo(() => {
    const byType = inspections.filter(
      (i) =>
        i.inspectionType ===
        (mode === 'Weekly' ? 'Weekly' : mode === 'Monthly' ? 'Monthly' : 'Daily'),
    );
    if (!lockedScope) return byType;
    return byType.filter(
      (i) =>
        matchesScopeText(i.location || '', lockedScope) ||
        matchesScopeText(i.findings || '', lockedScope) ||
        matchesScopeText(i.inspector || '', lockedScope) ||
        i.checklist.some((c) => matchesScopeText(c.item || '', lockedScope)),
    );
  }, [inspections, mode, lockedScope, matchesScopeText]);

  const handleCreateSla = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const taggedNotes = slaNotes.toLowerCase().includes(slaPeriodTag.toLowerCase())
        ? slaNotes
        : `[Periode: ${slaPeriodTag}] ${slaNotes}`.trim();
      await erpApi.createSla(token, {
        category: lockedScope ?? slaCat,
        departmentId: slaDeptId,
        requestDate: slaReqDate,
        targetDate: slaTargetDate,
        responsiblePerson: slaPic,
        notes: taggedNotes,
      });
      setOpenSla(false);
      setSlaNotes('');
      await load();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat SLA.');
    }
  };

  const handleCompleteSla = async (id: string) => {
    try {
      await erpApi.updateSla(token, id, { actualDate: todayIso });
      await load();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyelesaikan SLA.');
    }
  };

  const handleCreateInsp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const targetType = mode === 'Weekly' ? 'Weekly' : mode === 'Monthly' ? 'Monthly' : 'Daily';
      const scopedLoc =
        lockedScope && !inspLocation.toLowerCase().includes(lockedScope.toLowerCase())
          ? `${lockedScope} — ${inspLocation}`
          : inspLocation;
      await erpApi.createInspection(token, {
        inspectionType: targetType,
        inspectionDate: inspDate,
        inspector,
        location: scopedLoc,
        checklist: activeChecklist.map((item, idx) => ({ item, passed: inspChecks[idx] ?? true })),
        findings: inspFindings,
        correctiveAction: inspAction,
        pic: inspPic,
        dueDate: inspDue,
      });
      setOpenInsp(false);
      setInspFindings('');
      setInspAction('');
      await load();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan inspeksi.');
    }
  };

  const handleCloseInsp = async (id: string) => {
    try {
      await erpApi.updateInspection(token, id, { status: 'Closed' });
      await load();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menutup inspeksi.');
    }
  };

  const reportTitle =
    mode === 'sla'
      ? `Laporan SLA ${lockedScope ?? 'General Affairs'} (${periodFilter === 'ALL' ? 'Semua Periode' : periodFilter})`
      : `Laporan ${mode} Inspection ${lockedScope ?? 'General Affairs'}`;

  const handleExportPdf = async () => {
    const cfg = loadPdfSignatureConfig();
    if (mode === 'sla') {
      await exportDivisionChecklistToPdf({
        divisionLabel: lockedScope ?? 'General Affairs',
        defaultTitle: reportTitle,
        dateIso: todayIso,
        areaOrUnit: lockedScope ? `Bagian ${lockedScope}` : 'Seluruh Unit GA',
        officerPagi: userName,
        officerSiang: '-',
        officerMalam: '-',
        compliancePct: slaMetrics.percentage,
        totalItems: slaMetrics.total,
        sesuaiCount: slaMetrics.achieved,
        temuanCount: slaMetrics.missed,
        naCount: slaMetrics.pending,
        rows: filteredSlas.map((s, i) => ({
          groupTitle: s.category,
          itemNumber: String(i + 1),
          itemLabel: `${s.slaCode} · ${s.departmentName} (${s.requestDate} → ${s.targetDate})`,
          pagiStatus: s.status,
          siangStatus: s.actualDate ?? '-',
          malamStatus: s.responsiblePerson,
          notes: s.notes || '-',
          photos: [],
        })),
        config: cfg,
      });
    } else {
      const avgScore =
        filteredInsp.length > 0
          ? Math.round(filteredInsp.reduce((a, b) => a + b.score, 0) / filteredInsp.length)
          : 100;
      await exportDivisionChecklistToPdf({
        divisionLabel: lockedScope ?? 'General Affairs',
        defaultTitle: reportTitle,
        dateIso: todayIso,
        areaOrUnit: lockedScope ? `Inspeksi ${mode} — ${lockedScope}` : `Inspeksi ${mode} GA`,
        officerPagi: userName,
        officerSiang: '-',
        officerMalam: '-',
        compliancePct: avgScore,
        totalItems: filteredInsp.length,
        sesuaiCount: filteredInsp.filter((i) => i.status === 'Closed').length,
        temuanCount: filteredInsp.filter((i) => i.status !== 'Closed').length,
        naCount: 0,
        rows: filteredInsp.map((ins, i) => ({
          groupTitle: `${ins.inspectionCode} (${ins.inspectionDate})`,
          itemNumber: String(i + 1),
          itemLabel: `${ins.location} · Inspektor: ${ins.inspector}`,
          pagiStatus: `${ins.score}%`,
          siangStatus: ins.status,
          malamStatus: ins.pic,
          notes: [ins.findings, ins.correctiveAction ? `Aksi: ${ins.correctiveAction}` : ''].filter(Boolean).join(' | ') || 'Nihil',
          photos: [],
        })),
        config: cfg,
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Liquid Glass Header Card with Animated Logo + PDF & TTD Settings */}
      <div className="liquid-glass rounded-[32px] p-5 lg:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <AnimatedMayapadaLogo size="sm" />
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-extrabold text-[#0B2C5F] dark:text-white truncate">
              {mode === 'sla'
                ? `SLA → Periode (${lockedScope ?? 'Seluruh Bagian GA'})`
                : `Inspeksi ${mode} · ${lockedScope ?? 'General Affairs'}`}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {lockedScope
                ? `Pemantauan SLA & Inspeksi (Daily, Weekly, Monthly) khusus Bagian ${lockedScope}.`
                : 'Pemantauan pencapaian target SLA per periode serta Inspeksi Daily, Weekly, dan Monthly lintas bagian.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPdf}
            className="btn-ocean inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer"
          >
            <FileDown className="w-4 h-4" />
            <span>Export to PDF</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenPdfSettings(reportTitle)}
            className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
          >
            <Settings2 className="w-4 h-4 text-[#0077B6]" />
            <span>Setting PDF &amp; TTD</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (mode === 'sla') {
                exportRowsToExcel(
                  'Laporan-SLA-GA',
                  reportTitle,
                  ['Kode SLA', 'Unit SLA', 'Departemen', 'Tgl Permintaan', 'Target', 'Aktual', 'PIC', 'Status'],
                  filteredSlas.map((s) => ({
                    'Kode SLA': s.slaCode,
                    'Unit SLA': s.category,
                    Departemen: s.departmentName,
                    'Tgl Permintaan': s.requestDate,
                    Target: s.targetDate,
                    Aktual: s.actualDate ?? '-',
                    PIC: s.responsiblePerson,
                    Status: s.status,
                  })),
                  { generatedBy: userName },
                );
              } else {
                exportRowsToExcel(
                  `Laporan-Inspeksi-${mode}`,
                  reportTitle,
                  ['Kode', 'Tanggal', 'Inspektor', 'Lokasi', 'Temuan', 'Skor (%)', 'PIC', 'Status'],
                  filteredInsp.map((i) => ({
                    Kode: i.inspectionCode,
                    Tanggal: i.inspectionDate,
                    Inspektor: i.inspector,
                    Lokasi: i.location,
                    Temuan: i.findings,
                    'Skor (%)': i.score,
                    PIC: i.pic,
                    Status: i.status,
                  })),
                  { generatedBy: userName },
                );
              }
            }}
            className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#00A859]" />
            <span>Excel</span>
          </button>

          {mode === 'sla' && canCreateSla && (
            <button
              type="button"
              onClick={() => setOpenSla(true)}
              className="btn-fresh inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah SLA</span>
            </button>
          )}
          {mode !== 'sla' && canCreateInsp && (
            <button
              type="button"
              onClick={() => {
                setInspChecks(activeChecklist.map(() => true));
                setOpenInsp(true);
              }}
              className="btn-fresh inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Catat {mode} Inspection</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="px-5 py-3 rounded-full bg-rose-500/15 border border-rose-300 text-xs font-semibold text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* 4 Capsule Mode Switcher: SLA -> Periode | Daily | Weekly | Monthly */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-full">
          {[
            { id: 'sla', label: 'SLA → Periode' },
            { id: 'Daily', label: 'Inspeksi Daily' },
            { id: 'Weekly', label: 'Inspeksi Weekly' },
            { id: 'Monthly', label: 'Inspeksi Monthly' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSwitchMode(t.id as SlaInspectionMode)}
              className={`px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer ${
                mode === t.id
                  ? 'glass-pill-active text-white'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-white/60 dark:hover:bg-white/10'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {mode === 'sla' && (
          <div className="inline-flex flex-wrap items-center gap-1.5 glass-sunken p-1.5 rounded-full">
            <Calendar className="w-3.5 h-3.5 text-[#0077B6] ml-2.5 mr-1" />
            {(['ALL', 'Harian', 'Mingguan', 'Bulanan', 'Tahunan'] as SlaPeriodFilter[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriodFilter(p)}
                className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                  periodFilter === p
                    ? 'glass-pill-active text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60'
                }`}
              >
                {p === 'ALL' ? 'Semua Periode' : p}
              </button>
            ))}
          </div>
        )}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={`${mode}-${periodFilter}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-4"
        >
      {mode === 'sla' ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="liquid-glass rounded-[28px] p-5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Kepatuhan SLA</div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-[#0077B6] dark:text-sky-400 mt-1">
                {slaMetrics.percentage}%
              </div>
            </div>
            <div className="liquid-glass rounded-[28px] p-5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Tercapai</div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-[#00A859] mt-1">
                {slaMetrics.achieved}
              </div>
            </div>
            <div className="liquid-glass rounded-[28px] p-5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Terlewat</div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 mt-1">
                {slaMetrics.missed}
              </div>
            </div>
            <div className="liquid-glass rounded-[28px] p-5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Menunggu</div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-amber-600 mt-1">
                {slaMetrics.pending}
              </div>
            </div>
          </div>

          {/* Unit Breakdown (Scoped for Division Users, All 6+ Units for Admin GA) */}
          {!lockedScope && (
            <div className="liquid-glass rounded-[30px] p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-[#0B2C5F] dark:text-white">
                  Filter Unit SLA Lintas Bagian
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setUnitFilter('ALL')}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      unitFilter === 'ALL'
                        ? 'glass-pill-active text-white'
                        : 'btn-liquid-glass text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Semua Unit
                  </button>
                  {SLA_SIX_UNITS.map((unit) => (
                    <button
                      key={unit}
                      type="button"
                      onClick={() => setUnitFilter(unit)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                        unitFilter === unit
                          ? 'glass-pill-active text-white'
                          : 'btn-liquid-glass text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {unit}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {unitSummaries.map((u) => {
                  const selected = unitFilter === u.unit;
                  return (
                    <button
                      key={u.unit}
                      type="button"
                      onClick={() => setUnitFilter(selected ? 'ALL' : u.unit)}
                      className={`text-left p-3.5 rounded-[24px] transition-all cursor-pointer ${
                        selected
                          ? 'glass-pill-active text-white'
                          : 'bg-white/45 dark:bg-slate-900/45 border border-white/70 dark:border-white/10 hover:bg-white/70'
                      }`}
                    >
                      <div className={`text-[11px] font-bold truncate ${selected ? 'text-white' : 'text-[#0B2C5F] dark:text-white'}`}>
                        {u.unit}
                      </div>
                      <div className={`text-lg font-extrabold font-mono tabular-nums mt-0.5 ${selected ? 'text-white' : 'text-[#0077B6] dark:text-sky-400'}`}>
                        {u.total > 0 ? `${u.percentage}%` : '-'}
                      </div>
                      <div className={`text-[10px] ${selected ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'}`}>
                        {u.total} SLA · {u.achieved} Tercapai
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* SLA Table */}
          <div className="liquid-glass rounded-[30px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/45 dark:bg-slate-900/55 border-b border-white/60 dark:border-white/10">
                  <tr>
                    <th className="px-4 py-3.5 font-bold">Kode SLA</th>
                    <th className="px-4 py-3.5 font-bold">Unit SLA &amp; Departemen</th>
                    <th className="px-4 py-3.5 font-bold">Permintaan / Target</th>
                    <th className="px-4 py-3.5 font-bold">Aktual Selesai</th>
                    <th className="px-4 py-3.5 font-bold">PIC</th>
                    <th className="px-4 py-3.5 font-bold">Status</th>
                    <th className="px-4 py-3.5 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/45 dark:divide-white/10">
                  {filteredSlas.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        Belum ada data SLA untuk unit/periode yang dipilih.
                      </td>
                    </tr>
                  ) : (
                    filteredSlas.map((s) => (
                      <tr key={s.id} className="hover:bg-white/35 dark:hover:bg-white/5 transition-colors">
                        <td className="px-4 py-3 font-mono font-bold text-[#0077B6] dark:text-sky-400">{s.slaCode}</td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#0B2C5F] dark:text-white">{s.category}</div>
                          <div className="text-[11px] text-slate-500">{s.departmentName}</div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">{s.requestDate} → {s.targetDate}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">{s.actualDate ?? '-'}</td>
                        <td className="px-4 py-3">{s.responsiblePerson}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-3 py-1 rounded-full text-[11px] font-bold ${
                              s.status === 'Tercapai'
                                ? 'bg-emerald-500/15 text-emerald-700'
                                : s.status === 'Terlewat'
                                ? 'bg-rose-500/15 text-rose-700'
                                : 'bg-amber-500/15 text-amber-700'
                            }`}
                          >
                            {s.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canEditSla && !s.actualDate && (
                            <button
                              type="button"
                              onClick={() => handleCompleteSla(s.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full btn-fresh text-[11px] font-bold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Selesaikan</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="liquid-glass rounded-[30px] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/45 dark:bg-slate-900/55 border-b border-white/60 dark:border-white/10">
                <tr>
                  <th className="px-4 py-3.5 font-bold">Kode &amp; Tanggal</th>
                  <th className="px-4 py-3.5 font-bold">Lokasi &amp; Inspektor</th>
                  <th className="px-4 py-3.5 font-bold">Skor Kepatuhan</th>
                  <th className="px-4 py-3.5 font-bold">Temuan &amp; Tindakan</th>
                  <th className="px-4 py-3.5 font-bold">PIC / Batas</th>
                  <th className="px-4 py-3.5 font-bold">Status</th>
                  <th className="px-4 py-3.5 font-bold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/45 dark:divide-white/10">
                {filteredInsp.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Belum ada catatan {mode} Inspection{lockedScope ? ` untuk ${lockedScope}` : ''}. Klik &ldquo;Catat {mode} Inspection&rdquo; untuk memulai.
                    </td>
                  </tr>
                ) : (
                  filteredInsp.map((ins) => (
                    <tr key={ins.id} className="hover:bg-white/35 dark:hover:bg-white/5 transition-colors">
                      <td className="px-4 py-3 font-mono">
                        <div className="font-bold text-[#0077B6] dark:text-sky-400">{ins.inspectionCode}</div>
                        <div className="text-[11px] text-slate-500">{ins.inspectionDate}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#0B2C5F] dark:text-white">{ins.location}</div>
                        <div className="text-[11px] text-slate-500">Inspektor: {ins.inspector}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-3 py-1 rounded-full bg-[#0077B6]/12 text-[#0B2C5F] dark:text-sky-300 font-mono font-extrabold">
                          {ins.score}%
                        </span>
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <div>{ins.findings || 'Nihil'}</div>
                        {ins.correctiveAction && (
                          <div className="text-[11px] text-slate-500">Aksi: {ins.correctiveAction}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div>{ins.pic}</div>
                        <div className="text-[11px] font-mono text-slate-500">{ins.dueDate}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-3 py-1 rounded-full text-[11px] font-bold ${
                            ins.status === 'Closed'
                              ? 'bg-emerald-500/15 text-emerald-700'
                              : 'bg-amber-500/15 text-amber-700'
                          }`}
                        >
                          {ins.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canEditInsp && ins.status !== 'Closed' && (
                          <button
                            type="button"
                            onClick={() => handleCloseInsp(ins.id)}
                            className="px-3 py-1.5 rounded-full btn-fresh text-[11px] font-bold cursor-pointer"
                          >
                            Tutup
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </motion.div>
      </AnimatePresence>

      {/* SLA Create Liquid Glass Modal */}
      {openSla && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-md p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateSla} className="w-full max-w-md liquid-glass-strong rounded-[32px] p-6 space-y-3.5">
            <h2 className="text-base font-extrabold text-[#0B2C5F] dark:text-white">Catat Target SLA Baru</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Unit SLA</label>
                <select
                  value={lockedScope ?? slaCat}
                  disabled={Boolean(lockedScope)}
                  onChange={(e) => setSlaCat(e.target.value)}
                  className="liquid-input w-full px-4 py-2.5 rounded-full text-xs"
                >
                  {availableUnits.map((unit) => (
                    <option key={unit} value={unit}>{unit}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Periode SLA</label>
                <select
                  value={slaPeriodTag}
                  onChange={(e) => setSlaPeriodTag(e.target.value as typeof slaPeriodTag)}
                  className="liquid-input w-full px-4 py-2.5 rounded-full text-xs"
                >
                  <option value="Harian">Harian</option>
                  <option value="Mingguan">Mingguan</option>
                  <option value="Bulanan">Bulanan</option>
                  <option value="Tahunan">Tahunan</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1.5 pl-2">Departemen</label>
              <select value={slaDeptId} onChange={(e) => setSlaDeptId(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs">
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Tgl Permintaan</label>
                <MayapadaDatePicker value={slaReqDate} onChange={(val) => setSlaReqDate(val)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Target Selesai</label>
                <MayapadaDatePicker value={slaTargetDate} onChange={(val) => setSlaTargetDate(val)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1.5 pl-2">Penanggung Jawab</label>
              <input type="text" value={slaPic} onChange={(e) => setSlaPic(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1.5 pl-2">Catatan</label>
              <input type="text" value={slaNotes} onChange={(e) => setSlaNotes(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpenSla(false)} className="btn-liquid-glass px-4 py-2.5 rounded-full text-xs font-semibold cursor-pointer">Batal</button>
              <button type="submit" className="btn-ocean px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer">Simpan SLA</button>
            </div>
          </form>
        </div>
      )}

      {/* Inspection Create Liquid Glass Modal */}
      {openInsp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-md p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateInsp} className="w-full max-w-lg liquid-glass-strong rounded-[32px] p-6 space-y-3.5 max-h-[90vh] overflow-y-auto">
            <h2 className="text-base font-extrabold text-[#0B2C5F] dark:text-white">
              Input {mode} Inspection {lockedScope ? `— ${lockedScope}` : ''}
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Tanggal Inspeksi</label>
                <MayapadaDatePicker value={inspDate} onChange={(val) => setInspDate(val)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Inspektor</label>
                <input type="text" value={inspector} onChange={(e) => setInspector(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1.5 pl-2">Lokasi Inspeksi</label>
              <input type="text" required value={inspLocation} onChange={(e) => setInspLocation(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1.5 pl-2">Checklist ({mode})</label>
              <div className="space-y-2 rounded-[24px] bg-white/45 dark:bg-slate-900/45 border border-white/70 dark:border-white/10 p-3.5">
                {activeChecklist.map((item, idx) => (
                  <label key={item} className="flex items-start gap-2.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inspChecks[idx] ?? true}
                      onChange={(e) => {
                        const c = [...inspChecks];
                        c[idx] = e.target.checked;
                        setInspChecks(c);
                      }}
                      className="mt-0.5 rounded"
                    />
                    <span className="leading-relaxed">{item}</span>
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1.5 pl-2">Temuan</label>
              <input type="text" value={inspFindings} onChange={(e) => setInspFindings(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block text-xs font-bold mb-1.5 pl-2">Tindakan Perbaikan</label>
                <input type="text" value={inspAction} onChange={(e) => setInspAction(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Batas Waktu</label>
                <MayapadaDatePicker value={inspDue} onChange={(val) => setInspDue(val)} className="liquid-input w-full px-3 py-2.5 rounded-full text-xs font-mono" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1.5 pl-2">PIC</label>
              <input type="text" value={inspPic} onChange={(e) => setInspPic(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpenInsp(false)} className="btn-liquid-glass px-4 py-2.5 rounded-full text-xs font-semibold cursor-pointer">Batal</button>
              <button type="submit" className="btn-ocean px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer">Simpan Inspeksi</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
