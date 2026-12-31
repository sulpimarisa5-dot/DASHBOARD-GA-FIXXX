import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  FileSpreadsheet,
  RotateCcw,
  Trash2,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  DATA_MUTATED_EVENT,
  loadLocalCollection,
  loadLocalErpDb,
  saveLocalCollection,
} from '../../utils/localErpStore';
import {
  exportParkingCardAuditExcel,
  makeCardKey,
  MOBIL_RWI_LIST,
  MOTOR_RWI_LIST,
  TOTAL_PARKING_RWI_CARDS,
  type ParkingCardAuditEntry,
} from '../../utils/parkingCardAuditExcel';
import { MAYAPADA_LOGO_URL } from '../../utils/pdfBrandLogo';

interface ParkingCardAuditWorkspaceProps {
  userName: string;
}

const OVERDUE_DAYS_THRESHOLD = 7;

function getTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function calcLoanDays(borrowIso?: string): number {
  const clean = (borrowIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 0;
  const now = new Date();
  const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const borrowMs = new Date(`${clean}T00:00:00`).getTime();
  if (Number.isNaN(borrowMs)) return 0;
  return Math.max(1, Math.round((todayMs - borrowMs) / 86_400_000) + 1);
}

function parseRmAndName(raw: string): { noRm: string; namaPasien: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { noRm: '', namaPasien: '' };
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx >= 0) {
    return {
      noRm: trimmed.slice(0, slashIdx).trim(),
      namaPasien: trimmed.slice(slashIdx + 1).trim(),
    };
  }
  const dashIdx = trimmed.indexOf(' - ');
  if (dashIdx >= 0) {
    return {
      noRm: trimmed.slice(0, dashIdx).trim(),
      namaPasien: trimmed.slice(dashIdx + 3).trim(),
    };
  }
  if (/^\d+$/.test(trimmed)) {
    return { noRm: trimmed, namaPasien: '-' };
  }
  return { noRm: '-', namaPasien: trimmed };
}

function encodeCardOption(vehicleType: 'Mobil' | 'Motor', cardNumber: string): string {
  return `${vehicleType}|${cardNumber}`;
}

function decodeCardOption(raw: string): { vehicleType: 'Mobil' | 'Motor'; cardNumber: string } {
  const [vt, num] = raw.split('|');
  return {
    vehicleType: vt === 'Motor' ? 'Motor' : 'Mobil',
    cardNumber: num || 'RWI 1',
  };
}

export function ParkingCardAuditWorkspace({ userName }: ParkingCardAuditWorkspaceProps) {
  const [mode, setMode] = useState<'total' | 'fisik' | 'pasien'>('total');
  const [entries, setEntries] = useState<ParkingCardAuditEntry[]>(() =>
    loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits'),
  );
  const [exporting, setExporting] = useState(false);

  // Mode 1: Fisik Kartu 1-row input
  const [fisikType, setFisikType] = useState<'Mobil' | 'Motor'>('Mobil');
  const [fisikCard, setFisikCard] = useState('RWI 1');
  const [fisikStatus, setFisikStatus] = useState<'Ada' | 'Rusak' | 'Hilang'>('Ada');

  // Mode 2: Ada di Pasien 1-row input
  const [pasienCardOption, setPasienCardOption] = useState(encodeCardOption('Mobil', 'RWI 1'));
  const [pasienRmNama, setPasienRmNama] = useState('');
  const [pasienRuang, setPasienRuang] = useState('');
  const [pasienTanggal, setPasienTanggal] = useState(() => getTodayIso());
  const [pasienNoRm, setPasienNoRm] = useState('');
  const [pasienStatusFisik, setPasienStatusFisik] = useState<'Ada'|'Hilang'|'Rusak'>('Ada');
  const [pasienPetugasRegist, setPasienPetugasRegist] = useState('');
  const [pasienPetugasKasir, setPasienPetugasKasir] = useState('');
  const benefitRwi = useMemo(()=> loadLocalCollection<any>('benefitParkirForms').filter((r:any)=>r.section!=='pulang'),[entries]);
  const matchedBenefit = benefitRwi.find((r:any)=> String(r.noRm||'')===pasienNoRm.trim() && pasienNoRm.trim());
  const activeRegistered = useMemo(()=>{ const db=loadLocalErpDb(); const used=new Set(benefitRwi.flatMap((r:any)=>[r.nomorKartuMotor,r.nomorKartuGanjil,r.nomorKartuGenap].filter(Boolean).map((x:string)=>`${r.jenisKendaraan}|${x}`))); return db.parkingCards.filter((c:any)=>c.status==='Active').map((c:any)=>{ const jenis=(c.notes||'').match(/Jenis Kendaraan: ([^|]+)/)?.[1]?.trim()||c.departmentName; return {jenis, num:c.cardNumber};}).filter((x:any)=>(x.jenis==='Mobil'||x.jenis==='Motor') && !used.has(`${x.jenis}|${x.num}`)); },[benefitRwi]);
  const fisikOptions = activeRegistered.filter((x:any)=>x.jenis===fisikType).map((x:any)=>x.num);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Auto-sync live via Firestore onSnapshot / BroadcastChannel without refresh
  useEffect(() => {
    const syncEntries = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (
        source === 'firestore-remote' ||
        source === 'broadcast-remote' ||
        source === 'parkingCardAudits' ||
        source === ''
      ) {
        setEntries(loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits'));
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes('mhkn-ga')) {
        setEntries(loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits'));
      }
    };
    window.addEventListener(DATA_MUTATED_EVENT, syncEntries);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(DATA_MUTATED_EVENT, syncEntries);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Build latest fisik map & active pasien list
  const { fisikMap, pasienMap, activeLoans, fisikKpi, pasienKpi, hasilAudit } = useMemo(() => {
    const fMap = new Map<string, ParkingCardAuditEntry>();
    const pMap = new Map<string, ParkingCardAuditEntry>();
    const loans: ParkingCardAuditEntry[] = [];

    for (const e of entries) {
      const key = makeCardKey(e.vehicleType, e.cardNumber);
      if (e.kind === 'fisik') {
        if (!fMap.has(key)) fMap.set(key, e);
      } else if (e.kind === 'pasien' && e.returned !== 'true') {
        if (!pMap.has(key)) pMap.set(key, e);
        loans.push(e);
      }
    }

    let adaCount = 0;
    let rusakHilangCount = 0;
    for (const [key, f] of fMap.entries()) {
      // Kartu yang sedang di pasien tidak dihitung dobel di Regist.
      if (f.statusFisik === 'Ada' && !pMap.has(key)) adaCount += 1;
      else if (f.statusFisik === 'Rusak' || f.statusFisik === 'Hilang') rusakHilangCount += 1;
    }

    let aktifCount = 0;
    let overdueCount = 0;
    for (const l of loans) {
      if (calcLoanDays(l.tanggalPeminjaman) > OVERDUE_DAYS_THRESHOLD) overdueCount += 1;
      else aktifCount += 1;
    }

    return {
      fisikMap: fMap,
      pasienMap: pMap,
      activeLoans: loans,
      fisikKpi: {
        total: TOTAL_PARKING_RWI_CARDS,
        ada: adaCount,
        rusakHilang: rusakHilangCount,
      },
      pasienKpi: {
        aktif: aktifCount,
        overdue: overdueCount,
        total: loans.length,
      },
      hasilAudit: entries.find((e) => e.kind === 'hasil') || null,
    };
  }, [entries]);

  const showNotice = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2800);
  };

  const handleSaveFisik = (e: React.FormEvent) => {
    e.preventDefault();
    if(!fisikCardOptions.includes(fisikCard)) return;
    const record: ParkingCardAuditEntry = {
      id: `pca-f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'fisik',
      vehicleType: fisikType,
      cardNumber: fisikCard,
      statusFisik: fisikStatus,
      tanggalAudit: getTodayIso(),
      petugas: userName || 'GA Operations',
      updatedAt: new Date().toISOString(),
    };
    // Keep only the latest fisik record per card so grid & sync stay lean
    const key = makeCardKey(fisikType, fisikCard);
    const next = [
      record,
      ...entries.filter(
        (x) => !(x.kind === 'fisik' && makeCardKey(x.vehicleType, x.cardNumber) === key),
      ),
    ];
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    showNotice(`Status ${fisikType} ${fisikCard} disimpan: ${fisikStatus}`);
  };

  const handleSavePasien = (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedBenefit || !pasienPetugasRegist.trim() || !pasienPetugasKasir.trim()) return;
    const vehicleType = matchedBenefit.jenisKendaraan as 'Mobil'|'Motor'; const cardNumber = matchedBenefit.nomorKartuMotor||matchedBenefit.nomorKartuGanjil||matchedBenefit.nomorKartuGenap||''; const noRm = matchedBenefit.noRm; const namaPasien = matchedBenefit.nama;
    const record: ParkingCardAuditEntry = {
      id: `pca-p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'pasien',
      vehicleType,
      cardNumber,
      noRm,
      namaPasien,
      ruang: matchedBenefit.noKamar||'',
      tanggalPeminjaman: matchedBenefit.tanggal||pasienTanggal,
      tanggalAudit: getTodayIso(),
      returned: 'false',
      petugas: pasienPetugasRegist.trim(),
      statusFisik: pasienStatusFisik,
      updatedAt: new Date().toISOString(),
    };
    const next = [record, ...entries];
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    setPasienRmNama('');
    setPasienRuang('');
    showNotice(`Kartu ${vehicleType} ${cardNumber} dicatat di pasien.`);
  };

  const handleReturnLoan = (id: string) => {
    const next = entries.map((x) =>
      x.id === id
        ? {
            ...x,
            returned: 'true',
            tanggalKembali: getTodayIso(),
            updatedAt: new Date().toISOString(),
          }
        : x,
    );
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    showNotice('Kartu ditandai sudah dikembalikan.');
  };

  const handleDeleteLoan = (id: string) => {
    const next = entries.filter((x) => x.id !== id);
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
  };

  const adaDiRegist = fisikKpi.ada;
  const adaDiPasien = pasienMap.size;
  const totalAudit = adaDiRegist + adaDiPasien;

  const handleSaveHasilAudit = (hasil: 'Sesuai' | 'Tidak Sesuai') => {
    const record: ParkingCardAuditEntry = {
      id: `pca-h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'hasil',
      vehicleType: 'Mobil',
      cardNumber: 'RWI 1',
      hasilAudit: hasil,
      totalAudit: String(totalAudit),
      adaDiRegist: String(adaDiRegist),
      adaDiPasien: String(adaDiPasien),
      tanggalAudit: getTodayIso(),
      petugas: userName || 'GA Operations',
      updatedAt: new Date().toISOString(),
    };
    // Satu hasil audit terakhir saja, tersimpan & sinkron bersama data audit kartu.
    const next = [record, ...entries.filter((x) => x.kind !== 'hasil')];
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    showNotice(`Hasil audit disimpan: ${hasil} (Total ${totalAudit} = Regist ${adaDiRegist} + Pasien ${adaDiPasien}).`);
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      await exportParkingCardAuditExcel({ entries, userName });
    } finally {
      setExporting(false);
    }
  };

  const fisikCardOptions = fisikOptions;

  const renderCardTile = (vehicleType: 'Mobil' | 'Motor', num: string) => {
    const key = makeCardKey(vehicleType, num);
    const fisik = fisikMap.get(key);
    const loaned = pasienMap.has(key);
    const isSelected = fisikType === vehicleType && fisikCard === num;

    let styleCls =
      'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300';
    let subLabel = loaned ? 'Pasien' : '-';

    if (fisik?.statusFisik === 'Ada') {
      styleCls =
        'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200';
      subLabel = loaned ? 'Pasien' : 'Ada';
    } else if (fisik?.statusFisik === 'Rusak') {
      styleCls =
        'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200';
      subLabel = 'Rusak';
    } else if (fisik?.statusFisik === 'Hilang') {
      styleCls =
        'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200';
      subLabel = 'Hilang';
    } else if (loaned) {
      styleCls =
        'bg-sky-50 dark:bg-sky-950/50 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-200';
    }

    return (
      <button
        key={key}
        type="button"
        onClick={() => {
          setFisikType(vehicleType);
          setFisikCard(num);
          setFisikStatus(fisik?.statusFisik || 'Ada');
        }}
        className={`rounded-lg border px-1.5 py-1.5 text-center transition-all cursor-pointer hover:brightness-95 ${styleCls} ${
          isSelected ? 'ring-2 ring-[#0A366C] dark:ring-sky-400 scale-[1.03]' : ''
        }`}
      >
        <div className="text-[11px] font-bold leading-tight whitespace-nowrap">{num}</div>
        <div className="text-[9px] font-semibold opacity-80 leading-tight mt-0.5">{subLabel}</div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Biru Navy (#0A366C) + Garis Hijau (#00A859) + Toggle Tab di Atas */}
      <div className="rounded-2xl overflow-hidden shadow-md border border-[#0A366C]/20">
        <div className="bg-[#0A366C] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="bg-white rounded-xl px-2.5 py-1.5 shadow-sm shrink-0">
              <img
                src={MAYAPADA_LOGO_URL}
                alt="Mayapada Hospital Kuningan"
                className="h-8 sm:h-9 w-auto object-contain"
              />
            </div>
            <div>
              <div className="text-[10px] font-bold tracking-[0.06em] uppercase text-white/80">
                Mayapada Hospital Kuningan
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-white tracking-tight leading-tight">
                Audit Kartu Parkir — Unit GA
              </h1>
              <p className="text-xs text-white/75">
                Pengelolaan Parkir · Kartu Parkir RWI (Mobil 1–85 &amp; Motor 1–30)
              </p>
            </div>
          </div>

        </div>
        <div className="h-1.5 bg-[#00A859]" />
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {/* 3 Kartu: TOTAL = ADA DI REGIST + ADA DI PASIEN (klik untuk membuka bagiannya) */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => setMode('total')}
          className={`rounded-2xl bg-white dark:bg-[#0B1528] border shadow-sm px-3 sm:px-4 py-3.5 flex items-center gap-2.5 sm:gap-3 text-left cursor-pointer transition-all hover:brightness-[0.98] ${mode === 'total' ? 'border-[#0A366C] ring-2 ring-[#0A366C]/30 dark:border-sky-400 dark:ring-sky-400/30' : 'border-slate-200 dark:border-slate-800'}`}
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0A366C] dark:text-sky-400 flex items-center justify-center shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Total</div>
            <div className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums leading-tight">{totalAudit}</div>
            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              {hasilAudit?.hasilAudit ? `Hasil: ${hasilAudit.hasilAudit}` : 'Regist + Pasien'}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMode('fisik')}
          className={`rounded-2xl bg-white dark:bg-[#0B1528] border shadow-sm px-3 sm:px-4 py-3.5 flex items-center gap-2.5 sm:gap-3 text-left cursor-pointer transition-all hover:brightness-[0.98] ${mode === 'fisik' ? 'border-[#00A859] ring-2 ring-[#00A859]/30' : 'border-slate-200 dark:border-slate-800'}`}
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-[#00A859] dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Ada di Regist</div>
            <div className="text-xl sm:text-2xl font-extrabold text-[#00A859] dark:text-emerald-400 tabular-nums leading-tight">{adaDiRegist}</div>
            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">Fisik Kartu</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMode('pasien')}
          className={`rounded-2xl bg-white dark:bg-[#0B1528] border shadow-sm px-3 sm:px-4 py-3.5 flex items-center gap-2.5 sm:gap-3 text-left cursor-pointer transition-all hover:brightness-[0.98] ${mode === 'pasien' ? 'border-[#00A859] ring-2 ring-[#00A859]/30' : 'border-slate-200 dark:border-slate-800'}`}
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0A366C] dark:text-sky-400 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Ada di Pasien</div>
            <div className="text-xl sm:text-2xl font-extrabold text-[#0A366C] dark:text-sky-400 tabular-nums leading-tight">{adaDiPasien}</div>
            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">Kartu di pasien</div>
          </div>
        </button>
      </div>

      {mode === 'total' ? (
        <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">Hasil Audit Kartu Parkir</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Total <b className="text-slate-800 dark:text-slate-100 tabular-nums">{totalAudit}</b> = Ada di Regist{' '}
                <b className="text-[#00A859] tabular-nums">{adaDiRegist}</b> + Ada di Pasien{' '}
                <b className="text-[#0A366C] dark:text-sky-400 tabular-nums">{adaDiPasien}</b>
                {' '}dari {TOTAL_PARKING_RWI_CARDS} kartu terdaftar
                {totalAudit === TOTAL_PARKING_RWI_CARDS ? ' — jumlah lengkap.' : ` — selisih ${TOTAL_PARKING_RWI_CARDS - totalAudit} kartu.`}
              </p>
            </div>
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60"
            >
              <FileSpreadsheet className="w-4 h-4 text-[#00A859]" />
              <span>{exporting ? 'Menyiapkan...' : 'Export Excel'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleSaveHasilAudit('Sesuai')}
              className={`py-3 rounded-xl text-sm font-extrabold cursor-pointer transition-colors ${hasilAudit?.hasilAudit === 'Sesuai' ? 'bg-[#00A859] text-white shadow-sm' : 'bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950'}`}
            >
              ✓ Sesuai
            </button>
            <button
              type="button"
              onClick={() => handleSaveHasilAudit('Tidak Sesuai')}
              className={`py-3 rounded-xl text-sm font-extrabold cursor-pointer transition-colors ${hasilAudit?.hasilAudit === 'Tidak Sesuai' ? 'bg-rose-600 text-white shadow-sm' : 'bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950'}`}
            >
              ✕ Tidak Sesuai
            </button>
          </div>

          {hasilAudit?.hasilAudit && (
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Terakhir: <span className={hasilAudit.hasilAudit === 'Sesuai' ? 'text-[#00A859]' : 'text-rose-600'}>{hasilAudit.hasilAudit}</span>
              {' '}· Total {hasilAudit.totalAudit || '-'} (Regist {hasilAudit.adaDiRegist || '-'} + Pasien {hasilAudit.adaDiPasien || '-'})
              {hasilAudit.petugas ? ` · ${hasilAudit.petugas}` : ''}
              {hasilAudit.tanggalAudit ? ` · ${hasilAudit.tanggalAudit}` : ''}
            </p>
          )}

          <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300">
              <AlertTriangle className="w-3.5 h-3.5" /> Rusak / Hilang: {fisikKpi.rusakHilang}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" /> Aktif di Pasien: {pasienKpi.aktif}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300">
              <Clock className="w-3.5 h-3.5" /> Overdue (&gt;{OVERDUE_DAYS_THRESHOLD} Hari): {pasienKpi.overdue}
            </span>
          </div>
        </div>
      ) : mode === 'fisik' ? (
        <div className="space-y-4">
          {/* 1 Baris Input (Jenis, No. RWI, Ada/Rusak/Hilang, Simpan) */}
          <form
            onSubmit={handleSaveFisik}
            className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Jenis
                </label>
                <select
                  value={fisikType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'Mobil' | 'Motor';
                    setFisikType(nextType);
                    setFisikCard('RWI 1');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="Mobil">Mobil</option>
                  <option value="Motor">Motor</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  No. RWI
                </label>
                <select
                  value={fisikCard}
                  onChange={(e) => setFisikCard(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {fisikCardOptions.map((num) => (
                    <option key={num} value={num}>
                      {num}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Status Fisik
                </label>
                <select
                  value={fisikStatus}
                  onChange={(e) => setFisikStatus(e.target.value as 'Ada' | 'Rusak' | 'Hilang')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="Ada">Ada</option>
                  <option value="Rusak">Rusak</option>
                  <option value="Hilang">Hilang</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-[#0A366C] hover:bg-[#082B56] text-white text-xs font-bold cursor-pointer"
                >
                  Simpan
                </button>
              </div>
            </div>
          </form>

          {/* Grid Nomor RWI (Mobil 1-85 & Motor 1-30) + Tombol Export Excel */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Ada di Regist
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Rusak
                </span>
                <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> Hilang
                </span>
                <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" /> Di Pasien
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-300 dark:bg-slate-600" /> Belum Diaudit
                </span>
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#00A859]" />
                <span>{exporting ? 'Menyiapkan...' : 'Export Excel'}</span>
              </button>
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0A366C] dark:text-sky-300">
                Mobil (RWI 1–85)
              </h2>
              <div className="grid grid-cols-5 sm:grid-cols-10 md:grid-cols-12 xl:grid-cols-[repeat(17,minmax(0,1fr))] gap-1.5">
                {MOBIL_RWI_LIST.map((num) => renderCardTile('Mobil', num))}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0A366C] dark:text-sky-300">
                Motor (RWI 1–30)
              </h2>
              <div className="grid grid-cols-5 sm:grid-cols-10 md:grid-cols-12 xl:grid-cols-[repeat(15,minmax(0,1fr))] gap-1.5">
                {MOTOR_RWI_LIST.map((num) => renderCardTile('Motor', num))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 1 Baris Input (No. RWI, No. RM / Nama Pasien, Ruang, Tanggal Peminjaman, Simpan) */}
          <form
            onSubmit={handleSavePasien}
            className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              {[['No. RM',pasienNoRm],['Nama Pasien',matchedBenefit?.nama||''],['Jenis Kendaraan',matchedBenefit?.jenisKendaraan||''],['No. RWI',matchedBenefit?(matchedBenefit.nomorKartuMotor||matchedBenefit.nomorKartuGanjil||matchedBenefit.nomorKartuGenap||''):'' ],['Ruang',matchedBenefit?.noKamar||''],['Tanggal Peminjaman',matchedBenefit?.tanggal||'']].map(([label,val],i)=>(
              <div key={label} className="sm:col-span-2"><label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">{label}</label><input type="text" required readOnly={i>0} value={val} onChange={i===0?(e)=>setPasienNoRm(e.target.value):undefined} placeholder={i===0?'Input No. RM pasien':'Otomatis terisi'} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>))}
              <div className="sm:col-span-2"><label className="block text-[11px] font-semibold mb-1">Status Fisik</label><select required value={pasienStatusFisik} onChange={(e)=>setPasienStatusFisik(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option>Ada</option><option>Hilang</option><option>Rusak</option></select></div>
              <div className="sm:col-span-2"><label className="block text-[11px] font-semibold mb-1">Nama Petugas Regist</label><input required value={pasienPetugasRegist} onChange={(e)=>setPasienPetugasRegist(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div className="sm:col-span-2"><label className="block text-[11px] font-semibold mb-1">Nama Petugas Kasir</label><input required value={pasienPetugasKasir} onChange={(e)=>setPasienPetugasKasir(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div className="sm:col-span-2"><button type="submit" className="w-full py-2 rounded-lg bg-[#0A366C] hover:bg-[#082B56] text-white text-xs font-bold cursor-pointer">Simpan</button></div>
            </div>
          </form>

          {/* Tabel Ringkas + Tombol Export Excel */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Daftar Kartu Parkir Berada di Pasien ({activeLoans.length})
              </h2>
              <button
                type="button"
                disabled={exporting}
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#00A859]" />
                <span>{exporting ? 'Menyiapkan...' : 'Export Excel'}</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-[#0A366C] text-white">
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">No. RWI</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">No. RM</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Nama Pasien</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Ruang</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Lama</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Status</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeLoans.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        Belum ada kartu parkir yang tercatat berada di pasien.
                      </td>
                    </tr>
                  ) : (
                    activeLoans.map((loan) => {
                      const days = calcLoanDays(loan.tanggalPeminjaman);
                      const isOverdue = days > OVERDUE_DAYS_THRESHOLD;
                      return (
                        <tr
                          key={loan.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {loan.vehicleType} · {loan.cardNumber}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {loan.noRm || '-'}
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-slate-100">
                            {loan.namaPasien || '-'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {loan.ruang || '-'}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
                            {days} Hari
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                isOverdue
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                              }`}
                            >
                              {isOverdue ? 'Overdue' : 'Aktif'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleReturnLoan(loan.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Kembali</span>
                              </button>
                              <button
                                type="button"
                                aria-label="Hapus"
                                onClick={() => handleDeleteLoan(loan.id)}
                                className="inline-flex items-center justify-center p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
