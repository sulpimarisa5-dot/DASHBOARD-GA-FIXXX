import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  Camera,
  Check,
  CheckCircle2,
  Download,
  ImagePlus,
  Lock,
  MapPin,
  Plus,
  QrCode,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  HygieneMonthlyCleaningRecord,
  HygieneMonthlyFormType,
} from '../../types/erp';
import { erpApi } from '../../utils/erpApi';
import { useRemoteRefresh } from '../../utils/useRemoteRefresh';
import { getLocalIsoDate } from '../../utils/erpLogic';
import { exportRowsToExcel } from '../../utils/exportUtils';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../utils/imageCompress';
import { ChecklistBarcodeModal } from './ChecklistBarcodeModal';
import { KulkasCleaningCardPanel } from './KulkasCleaningCardPanel';
import { SignaturePad } from './SignaturePad';

interface MonthlyHygieneFormPanelProps {
  token: string;
  userName: string;
  formType: HygieneMonthlyFormType;
  canDelete?: boolean;
}

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const MONTH_FULL = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const LOCATION_PRESETS: Record<HygieneMonthlyFormType, string[]> = {
  kulkas: [
    'Pantry Poliklinik Lt. 2',
    'Pantry IGD Lt. 1',
    'Pantry ICU Lt. 3',
    'Pantry Rawat Inap Lt. 5',
    'Pantry Rawat Inap Lt. 6',
    'Pantry Rawat Inap Lt. 7',
    'Pantry Kantor Manajemen Lt. 9',
    'Dapur Gizi & Nutrisi Lt. 1',
    'Ruang Dokter & Lounge Lt. 2',
  ],
  dispenser: [
    'Lobby Utama Lt. 1',
    'Ruang Tunggu Poliklinik Lt. 2',
    'Ruang Tunggu IGD Lt. 1',
    'Koridor MCU & Diagnostik Lt. 3',
    'Area Rawat Inap Lt. 5',
    'Area Rawat Inap Lt. 6',
    'Ruang Tunggu Farmasi Lt. 1',
    'Pantry Kantor Manajemen Lt. 9',
    'Area Ruang Meeting Lt. 6',
  ],
  'wastafel-sputum': [
    'Ruang Isolasi IGD Lt. 1',
    'Poli Paru Lt. 2',
    'Ruang Isolasi Rawat Inap Lt. 5',
    'Ruang Bronkoskopi & Diagnostik Lt. 3',
    'Ruang Isolasi ICU Lt. 3',
    'Ruang TB / DOTs Poliklinik Lt. 2',
  ],
};

const FORM_CONFIG: Record<
  HygieneMonthlyFormType,
  {
    headerTitle: string;
    cardTitle: string;
    codeBadge: string;
    dateColumnLabel: string;
    hasLocationHeader: boolean;
    subtitle: string;
    qrSlug: string;
    excelName: string;
    photoLabel: string;
    notesPlaceholder: string;
    unitNoun: string;
  }
> = {
  kulkas: {
    headerTitle: 'FORM PEMBERSIHAN KULKAS',
    cardTitle: 'Kartu Pembersihan Kulkas',
    codeBadge: 'MHKN-CS-KULKAS',
    dateColumnLabel: 'TANGGAL PEMBERSIHAN',
    hasLocationHeader: true,
    subtitle: 'Checklist Bulanan Kebersihan Kulkas · Divisi Cleaning Service Mayapada Hospital Kuningan',
    qrSlug: 'hygiene-kulkas',
    excelName: 'Form_Pembersihan_Kulkas.xlsx',
    photoLabel: 'Bukti Dokumentasi / Foto Kulkas',
    notesPlaceholder: 'Catat kondisi rak, suhu/kebersihan freezer, bau, atau tindakan pembersihan tambahan...',
    unitNoun: 'kulkas',
  },
  'wastafel-sputum': {
    headerTitle: 'FORM PEMBERSIHAN WASTAFEL SPUTUM',
    cardTitle: 'Kartu Pembersihan Wastafel Sputum',
    codeBadge: 'MHKN-CS-SPUTUM',
    dateColumnLabel: 'TANGGAL PEMBERSIHAN',
    hasLocationHeader: true,
    subtitle: 'Checklist Bulanan Kebersihan Wastafel Sputum · Divisi Cleaning Service Mayapada Hospital Kuningan',
    qrSlug: 'hygiene-sputum',
    excelName: 'Form_Pembersihan_Wastafel_Sputum.xlsx',
    photoLabel: 'Bukti Dokumentasi / Foto Wastafel Sputum',
    notesPlaceholder: 'Catat kondisi bak wastafel sputum, saluran pembuangan, disinfeksi, atau tindakan tambahan...',
    unitNoun: 'wastafel sputum',
  },
  dispenser: {
    headerTitle: 'FORM PEMBERSIHAN DISPENSER',
    cardTitle: 'Kartu Pembersihan Dispenser',
    codeBadge: 'MHKN-CS-DISPENSER',
    dateColumnLabel: 'TANGGAL PEMBERSIHAN',
    hasLocationHeader: true,
    subtitle: 'Checklist Bulanan Kebersihan Dispenser Air · Divisi Cleaning Service Mayapada Hospital Kuningan',
    qrSlug: 'hygiene-dispenser',
    excelName: 'Form_Pembersihan_Dispenser.xlsx',
    photoLabel: 'Bukti Dokumentasi / Foto Dispenser',
    notesPlaceholder: 'Catat kondisi tangki air panas/dingin, keran, baki tetesan, atau sanitasi tambahan...',
    unitNoun: 'dispenser',
  },
};

function resolveRecordMonth(rec: HygieneMonthlyCleaningRecord): { year: string; monthIdx: number } {
  const year = rec.recordYear || rec.cleanDate.slice(0, 4) || String(new Date().getFullYear());
  if (typeof rec.monthIndex === 'number' && rec.monthIndex >= 0 && rec.monthIndex <= 11) {
    return { year, monthIdx: rec.monthIndex };
  }
  const parsed = Number(rec.cleanDate.slice(5, 7)) - 1;
  const monthIdx = Number.isFinite(parsed) && parsed >= 0 && parsed <= 11 ? parsed : 0;
  return { year, monthIdx };
}

function formatShortDateId(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate || '-';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  const mIdx = Number(m) - 1;
  const abbr = MONTH_ABBR[mIdx] ?? m;
  return `${d} ${abbr} ${y}`;
}

export function MonthlyHygieneFormPanel(props: MonthlyHygieneFormPanelProps) {
  if (props.formType === 'kulkas') {
    return <KulkasCleaningCardPanel userName={props.userName} />;
  }
  return <MonthlyHygieneFormPanelInner {...props} />;
}

function MonthlyHygieneFormPanelInner({
  token,
  userName,
  formType,
  canDelete = false,
}: MonthlyHygieneFormPanelProps) {
  const cfg = FORM_CONFIG[formType];
  const isThreeColCleaningCard =
    formType === 'kulkas' || formType === 'wastafel-sputum' || formType === 'dispenser';

  const [logs, setLogs] = useState<HygieneMonthlyCleaningRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  // Real-time auto-locked system date
  const [todayIso, setTodayIso] = useState(() => getLocalIsoDate(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = getLocalIsoDate(new Date());
      setTodayIso((prev) => (prev !== next ? next : prev));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const currentSystemYear = todayIso.slice(0, 4) || String(new Date().getFullYear());
  const currentSystemMonthIdx = Math.max(0, Math.min(11, Number(todayIso.slice(5, 7) || 1) - 1));

  // Active year & month for the 12-month sheet
  const [selectedYear, setSelectedYear] = useState<string>(currentSystemYear);
  const [selectedMonthIdx, setSelectedMonthIdx] = useState<number>(currentSystemMonthIdx);

  // Legacy date input for wastafel-sputum only
  const [legacyCleanDate, setLegacyCleanDate] = useState(() => getLocalIsoDate(new Date()));
  const [legacyOfficerName, setLegacyOfficerName] = useState(userName || '');
  const [legacySignatureData, setLegacySignatureData] = useState('');

  // 3-Column Cleaning Card form state (Kulkas & Dispenser)
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState<CompressedCameraPhoto | null>(null);
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [csOfficerName, setCsOfficerName] = useState(userName || '');
  const [csSignatureData, setCsSignatureData] = useState('');
  const [hkOfficerName, setHkOfficerName] = useState('');
  const [hkSignatureData, setHkSignatureData] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Reset form highlights when switching between Kulkas / Dispenser tabs
  useEffect(() => {
    setBanner(null);
    setPhoto(null);
    setNotes('');
    setCsSignatureData('');
    setHkSignatureData('');
    setSelectedYear(currentSystemYear);
    setSelectedMonthIdx(currentSystemMonthIdx);
  }, [formType, currentSystemYear, currentSystemMonthIdx]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await erpApi.getHygieneMonthlyLogs(token, formType);
      setLogs(res.logs);
    } catch {
      if (!silent) setLogs([]);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token, formType]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Riwayat bulanan dari perangkat lain; refresh hanya mengganti daftar
  // log, field form inline tidak disentuh.
  useRemoteRefresh(() => loadData(true), { canRefresh: () => !submitting });

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (r) =>
        r.officerName.toLowerCase().includes(q) ||
        (r.csOfficerName ?? '').toLowerCase().includes(q) ||
        (r.hkOfficerName ?? '').toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q) ||
        r.cleanDate.includes(q) ||
        r.notes.toLowerCase().includes(q),
    );
  }, [logs, search]);

  const activeYear = isThreeColCleaningCard
    ? selectedYear
    : legacyCleanDate.slice(0, 4) || currentSystemYear;

  const activeMonthIndex = isThreeColCleaningCard
    ? selectedMonthIdx
    : Math.max(0, Math.min(11, Number(legacyCleanDate.slice(5, 7) || 1) - 1));

  // Monthly coverage map for active year (latest record per month)
  const monthlyStatusMap = useMemo(() => {
    const map = new Map<number, HygieneMonthlyCleaningRecord>();
    for (const r of logs) {
      const { year, monthIdx } = resolveRecordMonth(r);
      if (year === activeYear && !map.has(monthIdx)) {
        map.set(monthIdx, r);
      }
    }
    return map;
  }, [logs, activeYear]);

  const completedMonthsCount = monthlyStatusMap.size;
  const completionPct = Math.round((completedMonthsCount / 12) * 100);

  const yearOptions = useMemo(() => {
    const yNum = Number(currentSystemYear) || new Date().getFullYear();
    const set = new Set<string>([String(yNum - 1), String(yNum), String(yNum + 1)]);
    for (const r of logs) {
      const { year } = resolveRecordMonth(r);
      if (year) set.add(year);
    }
    return Array.from(set).sort();
  }, [currentSystemYear, logs]);

  const handlePhotoFileSelected = async (file: File | null | undefined) => {
    if (!file) return;
    setCompressingPhoto(true);
    setBanner(null);
    try {
      const prefix =
        formType === 'kulkas'
          ? 'pembersihan_kulkas'
          : formType === 'wastafel-sputum'
            ? 'pembersihan_wastafel_sputum'
            : 'pembersihan_dispenser';
      const compressed = await compressImageFileToJpeg(file, prefix, 1280);
      // Max 1 photo rule: replace any previous photo automatically
      setPhoto(compressed);
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memproses dan mengompresi foto.',
      });
    } finally {
      setCompressingPhoto(false);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleSubmitThreeCol = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);

    if (!location.trim()) {
      setBanner({ type: 'err', text: 'Lokasi Unit / Area wajib diisi terlebih dahulu.' });
      return;
    }
    if (!csOfficerName.trim()) {
      setBanner({ type: 'err', text: 'Nama Lengkap Petugas CS wajib diisi.' });
      return;
    }
    if (!csSignatureData) {
      setBanner({ type: 'err', text: 'Paraf Digital Petugas CS wajib dibubuhkan sebelum menyimpan.' });
      return;
    }
    if (!hkOfficerName.trim()) {
      setBanner({ type: 'err', text: 'Nama Lengkap Petugas HK / Pengawas wajib diisi.' });
      return;
    }
    if (!hkSignatureData) {
      setBanner({ type: 'err', text: 'Paraf Digital Petugas HK wajib dibubuhkan sebelum menyimpan.' });
      return;
    }

    setSubmitting(true);
    try {
      const liveDate = getLocalIsoDate(new Date());
      setTodayIso(liveDate);
      await erpApi.createHygieneMonthlyLog(token, {
        formType,
        location: location.trim(),
        cleanDate: liveDate,
        officerName: `${csOfficerName.trim()} (CS) · ${hkOfficerName.trim()} (HK)`,
        signatureData: csSignatureData,
        csOfficerName: csOfficerName.trim(),
        csSignatureData,
        hkOfficerName: hkOfficerName.trim(),
        hkSignatureData,
        photoDataUrl: photo?.dataUrl,
        photoFileName: photo?.fileName,
        monthIndex: selectedMonthIdx,
        recordYear: selectedYear,
        notes: notes.trim(),
      });
      setBanner({
        type: 'ok',
        text: `Catatan pembersihan ${cfg.unitNoun} bulan ${MONTH_FULL[selectedMonthIdx]} ${selectedYear} berhasil disimpan (Status: Sudah Dibersihkan).`,
      });
      setNotes('');
      setPhoto(null);
      setCsSignatureData('');
      setHkSignatureData('');
      await loadData();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan catatan pembersihan.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLegacySelectMonthTile = (monthIdx: number) => {
    const mm = String(monthIdx + 1).padStart(2, '0');
    const dd = legacyCleanDate.slice(8, 10) || '01';
    setLegacyCleanDate(`${activeYear}-${mm}-${dd}`);
  };

  const handleLegacySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cfg.hasLocationHeader && !location.trim()) {
      setBanner({ type: 'err', text: 'Kolom LOKASI wajib diisi.' });
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      await erpApi.createHygieneMonthlyLog(token, {
        formType,
        location: cfg.hasLocationHeader ? location.trim() : location.trim() || 'Ruang Isolasi / Poli',
        cleanDate: legacyCleanDate,
        officerName: legacyOfficerName.trim() || userName,
        signatureData: legacySignatureData,
        notes: notes.trim(),
      });
      setBanner({ type: 'ok', text: `Catatan ${cfg.headerTitle} berhasil ditambahkan.` });
      setNotes('');
      setLegacySignatureData('');
      await loadData();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan data.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await erpApi.deleteHygieneMonthlyLog(token, id);
      await loadData();
    } catch {
      // ignore
    }
  };

  const handleExport = () => {
    if (isThreeColCleaningCard) {
      const columns = [
        'NO',
        'BULAN',
        'TAHUN',
        cfg.dateColumnLabel,
        'LOKASI UNIT / AREA',
        'PETUGAS CS',
        'PETUGAS HK / PENGAWAS',
        'CATATAN KONDISI',
        'DOKUMENTASI FOTO',
      ];
      const rows = filteredLogs.map((r, idx) => {
        const { year, monthIdx } = resolveRecordMonth(r);
        return {
          NO: idx + 1,
          BULAN: MONTH_FULL[monthIdx] ?? '-',
          TAHUN: year,
          [cfg.dateColumnLabel]: r.cleanDate,
          'LOKASI UNIT / AREA': r.location || '-',
          'PETUGAS CS': r.csOfficerName || r.officerName || '-',
          'PETUGAS HK / PENGAWAS': r.hkOfficerName || '-',
          'CATATAN KONDISI': r.notes || '-',
          'DOKUMENTASI FOTO': r.photoDataUrl ? 'Tersedia (Auto-Compress)' : 'Tidak ada',
        };
      });
      exportRowsToExcel(cfg.qrSlug, cfg.headerTitle, columns, rows, { generatedBy: userName });
      return;
    }

    const columns = ['NO', 'LOKASI', cfg.dateColumnLabel, 'NAMA DAN PARAF PETUGAS', 'CATATAN'];
    const rows = filteredLogs.map((r, idx) => ({
      NO: idx + 1,
      LOKASI: r.location || '-',
      [cfg.dateColumnLabel]: r.cleanDate,
      'NAMA DAN PARAF PETUGAS': r.officerName,
      CATATAN: r.notes || '-',
    }));
    exportRowsToExcel(cfg.qrSlug, cfg.headerTitle, columns, rows, { generatedBy: userName });
  };

  const activeLocationHeader =
    location.trim() || filteredLogs[0]?.location || 'Unit / Area Pelayanan';

  // =========================================================================
  // 3-COLUMN LAYOUT FOR KARTU PEMBERSIHAN KULKAS & KARTU PEMBERSIHAN DISPENSER
  // =========================================================================
  if (isThreeColCleaningCard) {
    const presetLocations = LOCATION_PRESETS[formType];
    const datalistId = `lokasi-presets-${formType}`;
    const selectedMonthRecord = monthlyStatusMap.get(selectedMonthIdx);

    return (
      <div className="space-y-5">
        {/* Top Action Bar */}
        <div className="glass-raised rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-[#0D3B7A] dark:text-white">{cfg.headerTitle}</h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{cfg.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search ?? ''}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari lokasi / petugas..."
                className="pl-8 pr-3 py-1.5 rounded-xl glass-sunken text-xs text-slate-800 dark:text-white focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setBarcodeOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl btn-ocean text-xs font-bold whitespace-nowrap cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              Buatkan Barcode
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </button>
          </div>
        </div>

        {/* Main 3-Column Kartu Pembersihan Workspace */}
        <form
          onSubmit={handleSubmitThreeCol}
          className="glass-raised rounded-3xl overflow-hidden border border-white/80 dark:border-slate-700/80 shadow-sm"
        >
          {/* Card Header Banner */}
          <div
            className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-white"
            style={{
              background: 'linear-gradient(125deg, #0D3B7A 0%, #1D63B8 62%, #00A859 100%)',
            }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/assets/aistudio/logo_mayapada_684a4f40.png"
                alt="Mayapada Hospital Kuningan"
                referrerPolicy="no-referrer"
                className="h-9 w-auto object-contain bg-white rounded-xl px-2 py-1 shadow-xs shrink-0"
              />
              <div className="min-w-0">
                <h5 className="text-base font-extrabold tracking-tight leading-snug truncate">
                  {cfg.cardTitle} {selectedYear}
                </h5>
                <p className="text-[11px] text-white/85 font-medium truncate">
                  Cleaning Service · Mayapada Hospital Kuningan · Bulan Aktif: {MONTH_FULL[selectedMonthIdx]} {selectedYear}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <select
                aria-label="Pilih tahun rekap"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/20 text-white font-mono text-xs font-bold border border-white/30 focus:outline-none cursor-pointer [&>option]:text-slate-900"
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={yr}>
                    Tahun {yr}
                  </option>
                ))}
              </select>
              <span className="px-3 py-1.5 rounded-xl bg-white/15 backdrop-blur-md border border-white/25 font-mono text-xs font-bold tracking-wide">
                {cfg.codeBadge}
              </span>
            </div>
          </div>

          {/* 3-Column Body */}
          <div className="p-5 bg-white/85 dark:bg-[#0B162C]/88">
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
              {/* KOLOM 1 (KIRI): Lembar Rekap 12 Bulan (Januari - Desember) */}
              <div className="xl:col-span-4 flex flex-col justify-between rounded-2xl border border-slate-200/85 dark:border-slate-700/75 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-700/70">
                    <div>
                      <h6 className="text-xs font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                        1. Lembar Rekap 12 Bulan
                      </h6>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Klik bulan untuk memilih periode pencatatan
                      </p>
                    </div>
                    <span className="text-[11px] font-mono font-bold text-[#1D63B8] dark:text-sky-300 tabular-nums">
                      {completedMonthsCount}/12
                    </span>
                  </div>

                  {/* 12 Month Cards Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-2">
                    {MONTH_FULL.map((monthName, idx) => {
                      const rec = monthlyStatusMap.get(idx);
                      const isDone = Boolean(rec);
                      const isActive = idx === selectedMonthIdx;
                      const isCurrentRealMonth =
                        selectedYear === currentSystemYear && idx === currentSystemMonthIdx;

                      return (
                        <button
                          key={monthName}
                          type="button"
                          onClick={() => setSelectedMonthIdx(idx)}
                          className={`text-left rounded-xl p-2.5 border transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D63B8] ${
                            isDone && isActive
                              ? 'bg-emerald-50 dark:bg-emerald-950/45 border-[#1D63B8] ring-2 ring-[#1D63B8]/35 shadow-sm'
                              : isDone
                                ? 'bg-emerald-50/90 dark:bg-emerald-950/35 border-emerald-300/90 dark:border-emerald-700/70 hover:border-emerald-400'
                                : isActive
                                  ? 'bg-[#1D63B8]/10 dark:bg-[#1D63B8]/25 border-[#1D63B8] ring-2 ring-[#1D63B8]/30 shadow-xs'
                                  : 'bg-white/85 dark:bg-slate-900/70 border-slate-200/85 dark:border-slate-700/75 hover:border-[#1D63B8]/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-xs font-bold truncate ${
                                isActive && !isDone
                                  ? 'text-[#0D3B7A] dark:text-sky-200'
                                  : isDone
                                    ? 'text-emerald-900 dark:text-emerald-200'
                                    : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {monthName}
                            </span>
                            {isDone ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0">
                                <Check className="w-3 h-3 stroke-[2.75]" />
                                Selesai
                              </span>
                            ) : isActive ? (
                              <span className="text-[10px] font-bold text-[#1D63B8] dark:text-sky-300 whitespace-nowrap shrink-0">
                                Aktif
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                                Belum
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                            {rec ? (
                              <span className="font-mono font-semibold text-emerald-700/90 dark:text-emerald-300/90 tabular-nums truncate">
                                {formatShortDateId(rec.cleanDate)}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500 truncate">
                                {isCurrentRealMonth ? 'Bulan berjalan' : 'Belum dilaksanakan'}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Progress Bar Penyelesaian Tahunan */}
                <div className="pt-3 border-t border-slate-200/80 dark:border-slate-700/70 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700 dark:text-slate-200">
                      Penyelesaian Tahun {selectedYear}
                    </span>
                    <span className="font-mono font-extrabold text-[#00A859] dark:text-emerald-400 tabular-nums">
                      {completionPct}% ({completedMonthsCount}/12)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-200/90 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${completionPct}%`,
                        background: 'linear-gradient(90deg, #1D63B8 0%, #00A859 100%)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                    <span>Hijau: Sudah Dibersihkan · Biru: Aktif Dipilih</span>
                    {selectedMonthRecord && (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        {MONTH_ABBR[selectedMonthIdx]} sudah terisi
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* KOLOM 2 (TENGAH): Data Pembersihan & Dokumentasi */}
              <div className="xl:col-span-4 flex flex-col justify-between rounded-2xl border border-slate-200/85 dark:border-slate-700/75 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-4">
                <div className="space-y-4">
                  <div className="pb-2.5 border-b border-slate-200/80 dark:border-slate-700/70">
                    <h6 className="text-xs font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                      2. Data Pembersihan &amp; Dokumentasi
                    </h6>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Periode dipilih: {MONTH_FULL[selectedMonthIdx]} {selectedYear}
                    </p>
                  </div>

                  {/* Lokasi Unit / Area (Preset + Input Bebas) */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`location-input-${formType}`}
                      className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200"
                    >
                      <MapPin className="w-3.5 h-3.5 text-[#1D63B8]" />
                      <span>Lokasi Unit / Area *</span>
                    </label>
                    <input
                      id={`location-input-${formType}`}
                      type="text"
                      list={datalistId}
                      required
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder={
                        formType === 'kulkas'
                          ? 'Pilih pantry / ketik lokasi unit kulkas...'
                          : formType === 'wastafel-sputum'
                            ? 'Pilih ruang isolasi / ketik lokasi wastafel sputum...'
                            : 'Pilih area / ketik lokasi unit dispenser...'
                      }
                      className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
                    />
                    <datalist id={datalistId}>
                      {presetLocations.map((loc) => (
                        <option key={loc} value={loc} />
                      ))}
                    </datalist>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {presetLocations.slice(0, 4).map((loc) => (
                        <button
                          key={loc}
                          type="button"
                          onClick={() => setLocation(loc)}
                          className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                            location === loc
                              ? 'bg-[#1D63B8] text-white border-[#1D63B8]'
                              : 'bg-white/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-[#1D63B8]/60'
                          }`}
                        >
                          {loc}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Tanggal Pembersihan (Real-Time Auto Lock) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`date-lock-${formType}`}
                        className="text-xs font-bold text-slate-700 dark:text-slate-200"
                      >
                        Tanggal Pembersihan
                      </label>
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0D3B7A] dark:text-sky-300">
                        <Lock className="w-3 h-3" />
                        Auto Lock · Real-Time
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        id={`date-lock-${formType}`}
                        type="text"
                        readOnly
                        aria-readonly="true"
                        tabIndex={-1}
                        value={`${formatShortDateId(todayIso)} (${todayIso})`}
                        className="w-full px-3 py-2.5 pr-9 rounded-xl bg-slate-100/95 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-700 dark:text-slate-200 cursor-not-allowed select-none tabular-nums"
                      />
                      <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Terkunci otomatis mengikuti tanggal sistem hari ini dan tidak dapat diubah manual.
                    </p>
                  </div>

                  {/* Catatan / Keterangan Kondisi */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`notes-input-${formType}`}
                      className="block text-xs font-bold text-slate-700 dark:text-slate-200"
                    >
                      Catatan / Keterangan Kondisi
                    </label>
                    <textarea
                      id={`notes-input-${formType}`}
                      rows={3}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={cfg.notesPlaceholder}
                      className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40 resize-none"
                    />
                  </div>

                  {/* Bukti Dokumentasi / Foto Kulkas atau Dispenser (Auto-Compress, Maks. 1 Foto) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        {cfg.photoLabel}
                      </span>
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        Auto-compress · Maks. 1 foto
                      </span>
                    </div>

                    {/* Hidden File Inputs */}
                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => handlePhotoFileSelected(e.target.files?.[0])}
                    />
                    <input
                      ref={galleryInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handlePhotoFileSelected(e.target.files?.[0])}
                    />

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={compressingPhoto}
                        onClick={() => cameraInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#0D3B7A] hover:bg-[#1D63B8] text-white text-xs font-bold transition whitespace-nowrap cursor-pointer disabled:opacity-60"
                      >
                        <Camera className="w-3.5 h-3.5 shrink-0" />
                        <span>Ambil Foto Kamera</span>
                      </button>
                      <button
                        type="button"
                        disabled={compressingPhoto}
                        onClick={() => galleryInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#1D63B8] text-slate-700 dark:text-slate-200 text-xs font-bold transition whitespace-nowrap cursor-pointer disabled:opacity-60"
                      >
                        <ImagePlus className="w-3.5 h-3.5 shrink-0 text-[#1D63B8] dark:text-sky-400" />
                        <span>Pilih Dari Galeri</span>
                      </button>
                    </div>

                    {compressingPhoto ? (
                      <div className="rounded-xl border border-dashed border-[#1D63B8]/50 bg-[#1D63B8]/5 p-4 text-center text-xs font-semibold text-[#1D63B8] dark:text-sky-300">
                        Mengompresi foto secara otomatis...
                      </div>
                    ) : photo ? (
                      <div className="rounded-xl border border-emerald-300/80 dark:border-emerald-700/70 bg-white dark:bg-slate-900 p-2.5 space-y-2">
                        <div className="relative rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 aspect-[16/10]">
                          <img
                            src={photo.dataUrl}
                            alt={cfg.photoLabel}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover cursor-pointer"
                            onClick={() => setPreviewPhotoUrl(photo.dataUrl)}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-600 dark:text-slate-300 font-mono truncate tabular-nums">
                            {photo.fileName} ({Math.max(1, Math.round(photo.sizeBytes / 1024))} KB)
                          </span>
                          <button
                            type="button"
                            onClick={() => setPhoto(null)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Hapus
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 px-3 py-4 text-center text-[11px] text-slate-500 dark:text-slate-400">
                        Belum ada foto diunggah. Foto baru akan menggantikan foto sebelumnya secara otomatis.
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* KOLOM 3 (KANAN): Nama dan Paraf Digital (CS & HK) */}
              <div className="xl:col-span-4 flex flex-col justify-between rounded-2xl border border-slate-200/85 dark:border-slate-700/75 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-4">
                <div className="space-y-4">
                  <div className="pb-2.5 border-b border-slate-200/80 dark:border-slate-700/70">
                    <h6 className="text-xs font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                      3. Nama dan Paraf Digital
                    </h6>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Verifikasi pelaksana Cleaning Service &amp; pengawas Housekeeping
                    </p>
                  </div>

                  {/* Blok Petugas Cleaning Service (CS) */}
                  <div className="space-y-2.5 pb-3.5 border-b border-slate-200/80 dark:border-slate-700/70">
                    <div className="text-xs font-extrabold text-[#1D63B8] dark:text-sky-300">
                      Petugas Cleaning Service (CS)
                    </div>
                    <div>
                      <label
                        htmlFor={`cs-name-${formType}`}
                        className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1"
                      >
                        Nama Lengkap Petugas CS *
                      </label>
                      <input
                        id={`cs-name-${formType}`}
                        type="text"
                        required
                        value={csOfficerName}
                        onChange={(e) => setCsOfficerName(e.target.value)}
                        placeholder="Masukkan nama lengkap petugas CS"
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
                      />
                    </div>
                    <SignaturePad
                      value={csSignatureData}
                      onChange={setCsSignatureData}
                      label="Paraf Digital Petugas CS *"
                      height={104}
                    />
                  </div>

                  {/* Blok Petugas Housekeeping (HK) */}
                  <div className="space-y-2.5">
                    <div className="text-xs font-extrabold text-[#00A859] dark:text-emerald-400">
                      Petugas Housekeeping (HK)
                    </div>
                    <div>
                      <label
                        htmlFor={`hk-name-${formType}`}
                        className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1"
                      >
                        Nama Lengkap Petugas HK / Pengawas *
                      </label>
                      <input
                        id={`hk-name-${formType}`}
                        type="text"
                        required
                        value={hkOfficerName}
                        onChange={(e) => setHkOfficerName(e.target.value)}
                        placeholder="Masukkan nama lengkap petugas HK / pengawas"
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00A859]/40"
                      />
                    </div>
                    <SignaturePad
                      value={hkSignatureData}
                      onChange={setHkSignatureData}
                      label="Paraf Digital Petugas HK *"
                      height={104}
                    />
                  </div>
                </div>

                {/* Validation Feedback & Primary Save Action */}
                <div className="pt-2 space-y-2.5">
                  {banner && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs font-semibold flex items-start gap-2 ${
                        banner.type === 'ok'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                          : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                      }`}
                    >
                      {banner.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                      <span>{banner.text}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-white text-xs font-extrabold shadow-sm transition hover:brightness-110 disabled:opacity-55 cursor-pointer"
                    style={{
                      background: 'linear-gradient(125deg, #0D3B7A 0%, #1D63B8 55%, #00A859 100%)',
                    }}
                  >
                    <Save className="w-4 h-4" />
                    <span>{submitting ? 'Menyimpan Catatan...' : 'Simpan Catatan Pembersihan'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </form>

        {/* Riwayat Catatan Pembersihan Tersimpan (Tabel Kronologis) */}
        <div className="glass-raised rounded-3xl p-5 space-y-3 border border-white/80 dark:border-slate-700/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h5 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
                Riwayat Catatan {cfg.cardTitle}
              </h5>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tersimpan otomatis di penyimpanan lokal · Total {filteredLogs.length} catatan
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
                    <th className="px-3.5 py-2.5 w-12 text-center">No</th>
                    <th className="px-3.5 py-2.5">Periode &amp; Tanggal</th>
                    <th className="px-3.5 py-2.5">Lokasi Unit / Area</th>
                    <th className="px-3.5 py-2.5">Dokumentasi</th>
                    <th className="px-3.5 py-2.5">Petugas CS &amp; Paraf</th>
                    <th className="px-3.5 py-2.5">Petugas HK &amp; Paraf</th>
                    {canDelete && <th className="px-3 py-2.5 w-14 text-center">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/75 dark:divide-slate-800">
                  {loading ? (
                    <tr>
                      <td colSpan={canDelete ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                        Memuat riwayat pembersihan...
                      </td>
                    </tr>
                  ) : filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={canDelete ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                        Belum ada catatan pembersihan {cfg.unitNoun} tersimpan. Lengkapi form 3 kolom di atas untuk mencatat.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((row, idx) => {
                      const { year, monthIdx } = resolveRecordMonth(row);
                      const csName = row.csOfficerName || row.officerName;
                      const csSig = row.csSignatureData || row.signatureData;
                      const hkName = row.hkOfficerName || '-';
                      const hkSig = row.hkSignatureData || '';
                      return (
                        <tr
                          key={row.id}
                          className="bg-white/75 dark:bg-slate-900/35 hover:bg-sky-50/50 dark:hover:bg-slate-800/50"
                        >
                          <td className="px-3.5 py-2.5 text-center font-mono font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-bold text-[#0D3B7A] dark:text-sky-300">
                              {MONTH_FULL[monthIdx]} {year}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {row.cleanDate}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {row.location}
                            </div>
                            {row.notes && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                                {row.notes}
                              </p>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5">
                            {row.photoDataUrl ? (
                              <button
                                type="button"
                                onClick={() => setPreviewPhotoUrl(row.photoDataUrl ?? null)}
                                className="block rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:border-[#1D63B8] transition cursor-pointer"
                                title="Klik untuk memperbesar foto"
                              >
                                <img
                                  src={row.photoDataUrl}
                                  alt={`Foto ${row.location}`}
                                  referrerPolicy="no-referrer"
                                  className="h-11 w-16 object-cover"
                                />
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Tidak ada</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-800 dark:text-slate-100">
                                {csName}
                              </span>
                              {csSig && (
                                <img
                                  src={csSig}
                                  alt={`Paraf CS ${csName}`}
                                  referrerPolicy="no-referrer"
                                  className="h-7 w-16 object-contain bg-white rounded border border-slate-200 px-1 shrink-0"
                                />
                              )}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-800 dark:text-slate-100">
                                {hkName}
                              </span>
                              {hkSig && (
                                <img
                                  src={hkSig}
                                  alt={`Paraf HK ${hkName}`}
                                  referrerPolicy="no-referrer"
                                  className="h-7 w-16 object-contain bg-white rounded border border-slate-200 px-1 shrink-0"
                                />
                              )}
                            </div>
                          </td>
                          {canDelete && (
                            <td className="px-3 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleDelete(row.id)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                title="Hapus catatan"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Lightbox Preview Modal for Documentation Photo */}
        {previewPhotoUrl && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
            onClick={() => setPreviewPhotoUrl(null)}
          >
            <div
              className="relative max-w-2xl w-full rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-white/20 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label="Tutup pratinjau foto"
                onClick={() => setPreviewPhotoUrl(null)}
                className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-slate-900/70 text-white inline-flex items-center justify-center hover:bg-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={previewPhotoUrl}
                alt={cfg.photoLabel}
                referrerPolicy="no-referrer"
                className="w-full max-h-[80vh] object-contain bg-slate-950"
              />
            </div>
          </div>
        )}

        <ChecklistBarcodeModal
          open={barcodeOpen}
          title={`QR Barcode · ${cfg.headerTitle}`}
          subtitle="Pindai QR untuk membuka kartu pembersihan bulanan Cleaning Service"
          codeBadge={cfg.codeBadge}
          categoryBadge={`BULANAN · ${selectedYear}`}
          locationLabel={activeLocationHeader}
          subLocationLabel="CLEANING SERVICE MAYAPADA HOSPITAL KUNINGAN"
          metaLine={`Periode: ${MONTH_FULL[selectedMonthIdx]} ${selectedYear}`}
          barcodeValue={cfg.codeBadge}
          qrPath={`/?qrChecklist=${cfg.qrSlug}`}
          onClose={() => setBarcodeOpen(false)}
        />
      </div>
    );
  }

  // =========================================================================
  // EXISTING LAYOUT PRESERVED FOR WASTAFEL SPUTUM (HYGIENE)
  // =========================================================================
  const latestLog = filteredLogs[0];

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="glass-raised rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">{cfg.headerTitle}</h4>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{cfg.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search ?? ''}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari lokasi / petugas..."
              className="pl-8 pr-3 py-1.5 rounded-xl glass-sunken text-xs text-slate-800 dark:text-white focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setBarcodeOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl btn-ocean text-xs font-bold"
          >
            <QrCode className="w-3.5 h-3.5" />
            Buatkan Barcode
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
        </div>
      </div>

      {/* 1. TOP KARTU PEMBERSIHAN SHEET */}
      <div className="glass-raised rounded-3xl overflow-hidden border border-white/75 dark:border-slate-700/80">
        <div
          className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-white"
          style={{
            background: 'linear-gradient(125deg, #0066B2 0%, #0284C7 62%, #00A859 100%)',
          }}
        >
          <div>
            <h5 className="text-base font-extrabold tracking-tight leading-snug">
              {cfg.cardTitle} {activeYear}
            </h5>
            <p className="text-[11px] text-white/85 font-medium">
              Rekap Pembersihan Bulanan · Mayapada Hospital Kuningan
            </p>
          </div>
          <span className="px-3 py-1.5 rounded-xl bg-white/15 backdrop-blur-md border border-white/25 font-mono text-xs font-bold tracking-wide">
            {cfg.codeBadge}
          </span>
        </div>

        <div className="p-5 space-y-5 bg-white/80 dark:bg-[#0B162C]/85">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <img
              src="/assets/aistudio/logo_mayapada_684a4f40.png"
              alt="Mayapada Hospital Kuningan"
              referrerPolicy="no-referrer"
              className="h-10 w-auto object-contain bg-white rounded-lg px-2 py-1 border border-slate-100 shadow-xs"
            />
            <span className="text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              Total Catatan: {filteredLogs.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2 text-xs border-y border-slate-200/70 dark:border-slate-700/60 py-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Jenis Formulir</span>
              <span className="font-bold text-[#0066B2] dark:text-sky-300">{cfg.headerTitle}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Lokasi Terpilih</span>
              <span className="font-bold text-slate-900 dark:text-white truncate">
                {activeLocationHeader}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Tahun Kontrol</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">{activeYear}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Petugas Terakhir</span>
              <span className="font-bold text-slate-900 dark:text-white truncate">
                {latestLog?.officerName || userName}
              </span>
            </div>
          </div>

          {/* 12-Month Recap Strip */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-center border-collapse text-[11px]">
                <thead>
                  <tr className="bg-slate-100/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold">
                    <th className="px-3 py-2 text-left min-w-[110px]">REKAP {activeYear}</th>
                    {MONTH_ABBR.map((m, i) => (
                      <th
                        key={m}
                        className={`px-2 py-2 ${
                          i === activeMonthIndex ? 'bg-[#0066B2] text-white' : ''
                        }`}
                      >
                        {m}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-white/75 dark:bg-slate-900/35">
                    <td className="px-3 py-2 text-left font-semibold text-slate-600 dark:text-slate-300">
                      Status
                    </td>
                    {MONTH_ABBR.map((m, i) => {
                      const rec = monthlyStatusMap.get(i);
                      return (
                        <td key={m} className="px-2 py-2 font-mono font-extrabold">
                          {rec ? (
                            <span className="text-[#00A859]" title={`${rec.cleanDate} · ${rec.officerName}`}>
                              B
                            </span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Chronological Official Cleaning Table */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold tracking-wider text-slate-700 dark:text-slate-200">
                    <th className="px-4 py-2.5 w-14 border-r border-slate-200 dark:border-slate-700 text-center">
                      NO
                    </th>
                    <th className="px-4 py-2.5 border-r border-slate-200 dark:border-slate-700">
                      {cfg.dateColumnLabel}
                    </th>
                    <th className="px-4 py-2.5">NAMA DAN PARAF PETUGAS</th>
                    {canDelete && <th className="px-3 py-2.5 w-14 text-center">AKSI</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {loading ? (
                    <tr>
                      <td colSpan={canDelete ? 4 : 3} className="px-4 py-8 text-center text-slate-500">
                        Memuat formulir...
                      </td>
                    </tr>
                  ) : filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={canDelete ? 4 : 3} className="px-4 py-8 text-center text-slate-500">
                        Belum ada catatan pembersihan tercatat.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((row, idx) => (
                      <tr key={row.id} className="hover:bg-sky-50/40 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 text-center font-mono font-bold text-slate-700 dark:text-slate-300 border-r border-slate-200/70 dark:border-slate-700/70 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-800 dark:text-slate-200 border-r border-slate-200/70 dark:border-slate-700/70 tabular-nums">
                          {row.cleanDate}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-3">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {row.officerName}
                            </span>
                            {row.signatureData && (
                              <img
                                src={row.signatureData}
                                alt={`Paraf ${row.officerName}`}
                                referrerPolicy="no-referrer"
                                className="h-7 w-20 object-contain bg-white rounded border border-slate-200 px-1"
                              />
                            )}
                          </div>
                          {row.notes && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {row.notes}
                            </p>
                          )}
                        </td>
                        {canDelete && (
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => handleDelete(row.id)}
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="Hapus baris"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-2 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-center">
            <div className="py-1.5 bg-[#00A859] text-white">B = Sudah Dibersihkan</div>
            <div className="py-1.5 bg-slate-100 dark:bg-slate-800 text-[#0F2942] dark:text-slate-200">
              — = Belum Terjadwal / Kosong
            </div>
          </div>
        </div>
      </div>

      {/* 2. BOTTOM INPUT PEMBERSIHAN CARD */}
      <form
        onSubmit={handleLegacySubmit}
        className="glass-raised rounded-3xl p-5 space-y-4 border border-white/75 dark:border-slate-700/80"
      >
        <div>
          <p className="text-[11px] font-extrabold text-[#0077B6] dark:text-sky-300">
            Input Pembersihan Bulanan · {cfg.codeBadge}
          </p>
          <h4 className="text-base font-extrabold text-slate-900 dark:text-white leading-snug">
            Pembersihan Bulan {MONTH_ABBR[activeMonthIndex]} {activeYear}
          </h4>
        </div>

        <div className="grid grid-cols-6 gap-1.5">
          {MONTH_ABBR.map((m, idx) => {
            const active = idx === activeMonthIndex;
            const hasDone = monthlyStatusMap.has(idx);
            return (
              <button
                key={m}
                type="button"
                onClick={() => handleLegacySelectMonthTile(idx)}
                className={`py-2 rounded-xl text-xs font-bold transition-all ${
                  active
                    ? 'bg-[#0066B2] text-white shadow-sm'
                    : hasDone
                      ? 'bg-emerald-500/15 border border-emerald-500/35 text-[#008F4B] dark:text-emerald-300'
                      : 'glass-sunken text-slate-600 dark:text-slate-300 hover:border-[#0077B6]/50'
                }`}
              >
                {m}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
              Area / Lokasi (Opsional)
            </label>
            <input
              type="text"
              value={location ?? ''}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Cth: Ruang Isolasi IGD"
              className="w-full px-3 py-2.5 rounded-xl glass-sunken text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0077B6]/40"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
              {cfg.dateColumnLabel}
            </label>
            <MayapadaDatePicker value={legacyCleanDate ?? ''} onChange={(val) => setLegacyCleanDate(val)} className="w-full px-3 py-2.5 rounded-xl glass-sunken text-xs font-mono font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0077B6]/40" />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
              Nama Lengkap Petugas *
            </label>
            <input
              type="text"
              required
              value={legacyOfficerName ?? ''}
              onChange={(e) => setLegacyOfficerName(e.target.value)}
              placeholder="Nama petugas"
              className="w-full px-3 py-2.5 rounded-xl glass-sunken text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0077B6]/40"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
              Catatan Kondisi
            </label>
            <input
              type="text"
              value={notes ?? ''}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Kondisi / tindakan..."
              className="w-full px-3 py-2.5 rounded-xl glass-sunken text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0077B6]/40"
            />
          </div>
        </div>

        <SignaturePad
          value={legacySignatureData}
          onChange={setLegacySignatureData}
          label="Coretan Paraf / Tanda Tangan Digital *"
          height={110}
        />

        {banner && (
          <div
            className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
              banner.type === 'ok'
                ? 'bg-emerald-50/90 text-emerald-700 border border-emerald-200'
                : 'bg-red-50/90 text-red-700 border border-red-200'
            }`}
          >
            {banner.text}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-[#00A859]" />
            <span>Tercatat di Modul Hygiene &amp; Operational Checklist Monitoring</span>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl btn-fresh text-xs font-extrabold disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            {submitting ? 'Menyimpan...' : 'Simpan ke Kartu'}
          </button>
        </div>
      </form>

      <ChecklistBarcodeModal
        open={barcodeOpen}
        title={`QR Barcode · ${cfg.headerTitle}`}
        subtitle="Pindai QR untuk membuka formulir pembersihan bulanan"
        codeBadge={cfg.codeBadge}
        categoryBadge={`BULANAN · ${activeYear}`}
        locationLabel={activeLocationHeader}
        subLocationLabel="HYGIENE & SANITASI MAYAPADA HOSPITAL KUNINGAN"
        metaLine={`Periode: ${MONTH_ABBR[activeMonthIndex]} ${activeYear}`}
        barcodeValue={cfg.codeBadge}
        qrPath={`/?qrChecklist=${cfg.qrSlug}`}
        onClose={() => setBarcodeOpen(false)}
      />
    </div>
  );
}
