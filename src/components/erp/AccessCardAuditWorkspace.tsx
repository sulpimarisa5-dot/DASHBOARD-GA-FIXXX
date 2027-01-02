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
  saveLocalErpDb,
} from '../../utils/localErpStore';
import {
  ACCESS_CARDS_BY_FLOOR,
  ALL_ACCESS_CARDS,
  exportAccessCardAuditExcel,
  FLOOR_5_CARDS,
  FLOOR_7_CARDS,
  FLOOR_8_CARDS,
  inferFloorFromCard,
  resolveAccessCardAuditState,
  TOTAL_ACCESS_CARDS,
  type AccessCardAuditEntry,
  type AccessFloor,
} from '../../utils/accessCardAuditExcel';
import { MAYAPADA_LOGO_URL } from '../../utils/pdfBrandLogo';
import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import { accessAuditDateOf } from '../../utils/accessCardAuditExcel';

interface AccessCardAuditWorkspaceProps {
  userName: string;
  variant?: 'akses' | 'visitor';
}
const VISITOR_CUTOFF = '2026-12-30';
const isVisitorCardNotes = (notes?: string) => /visitor/i.test(notes || '');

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

function isStructuredAuditEntry(x: unknown): x is AccessCardAuditEntry {
  if (!x || typeof x !== 'object') return false;
  const rec = x as Partial<AccessCardAuditEntry>;
  return (rec.kind === 'fisik' || rec.kind === 'pasien') && typeof rec.cardNumber === 'string';
}

export function AccessCardAuditWorkspace({ userName, variant = 'akses' }: AccessCardAuditWorkspaceProps) {
  const isVisitor = variant === 'visitor';
  const cardLabel = isVisitor ? 'Visitor' : 'Akses';
  const [mode, setMode] = useState<'fisik' | 'pasien'>('fisik');
  const [rawAll, setRawAll] = useState<Array<Record<string, string>>>(() =>
    loadLocalCollection<Record<string, string>>('accessCardAudits'),
  );
  const [exporting, setExporting] = useState(false);
  const [exportFrom,setExportFrom]=useState(()=>getTodayIso().slice(0,8)+'01'); const [exportTo,setExportTo]=useState(getTodayIso());

  // Mode 1: Fisik Kartu 1-row input
  const [selectedFloor, setSelectedFloor] = useState<AccessFloor>('5');
  const [selectedCard, setSelectedCard] = useState<string>(FLOOR_5_CARDS[0]);
  const [statusFisik, setStatusFisik] = useState<'Ada' | 'Rusak' | 'Hilang'>('Ada');

  // Mode 2: Ada di Pasien / User 1-row input
  const [pasienCard, setPasienCard] = useState<string>(FLOOR_5_CARDS[0]);
  const [pasienRmNama, setPasienRmNama] = useState('');
  const [pasienRuang, setPasienRuang] = useState('');
  const [pasienTanggal, setPasienTanggal] = useState(() => getTodayIso());
  const [pasienStatusFisik, setPasienStatusFisik] = useState<'Ada' | 'Rusak' | 'Hilang'>('Ada');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Real-time auto-sync via Firestore onSnapshot + BroadcastChannel without refresh
  useEffect(() => {
    const syncEntries = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (
        source === 'firestore-remote' ||
        source === 'broadcast-remote' ||
        source === 'storage-remote' ||
        source === 'accessCardAudits' ||
        source === ''
      ) {
        setRawAll(loadLocalCollection<Record<string, string>>('accessCardAudits'));
        setRegistrationCards(loadLocalErpDb().accessCards || []);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('mhkn_')) {
        setRawAll(loadLocalCollection<Record<string, string>>('accessCardAudits'));
        setRegistrationCards(loadLocalErpDb().accessCards || []);
      }
    };
    window.addEventListener(DATA_MUTATED_EVENT, syncEntries);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(DATA_MUTATED_EVENT, syncEntries);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const [registrationCards, setRegistrationCards] = useState<any[]>(() => loadLocalErpDb().accessCards || []);
  const entries = useMemo<AccessCardAuditEntry[]>(() => {
    // Audit Visitor has its own data: only variant='visitor' entries.
    // Legacy entries without variant belong to Akses. Visitor entries
    // before 30 Dec 2026 stay hidden.
    const own = rawAll.filter(
      (row): row is Record<string, string> & AccessCardAuditEntry =>
        isStructuredAuditEntry(row) &&
        (isVisitor ? row.variant === 'visitor' : row.variant !== 'visitor') &&
        (!isVisitor || (row.tanggalAudit || row.updatedAt || '').slice(0, 10) >= VISITOR_CUTOFF),
    );
    // Tindakan/Registrasi Hilang appears in Rusak/Hilang until a newer Ada
    // audit. Latest registration event decides: Penambahan/Aktif latest
    // means Lost came from an audit entry, which determines the card itself.
    const sigs = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
    const synthetic: AccessCardAuditEntry[] = [];
    const sigTime = (sig: Record<string, string>) => {
      const ms = String(sig.id || '').match(/sig-(?:action-)?(\d{12,})/);
      return sig.tanggal || (ms ? new Date(Number(ms[1])).toISOString() : sig.tanggalSerahTerima || '');
    };
    const seenCards = new Set<string>();
    for (const c of registrationCards) {
      if (c.status !== 'Lost') continue;
      if (isVisitorCardNotes(c.notes) !== isVisitor) continue;
      if (seenCards.has(c.cardNumber)) continue;
      seenCards.add(c.cardNumber);
      const regDate = String(c.notes?.match(/Tanggal Serah Terima: ([^|]+)/)?.[1]?.trim() || c.registrationDate || '').slice(0, 10);
      if (isVisitor && regDate && regDate < VISITOR_CUTOFF) continue;
      const cardSigs = sigs
        .filter((sig) => sig.kind === 'access' && sig.cardNumber === c.cardNumber && (isVisitor ? sig.variant === 'visitor' || /visitor/i.test(sig.notes || '') : sig.variant !== 'visitor'))
        .sort((a, b) => `${sigTime(a)}|${a.id || ''}`.localeCompare(`${sigTime(b)}|${b.id || ''}`));
      const latestSig = cardSigs[cardSigs.length - 1];
      const latestIsLost = latestSig && (latestSig.mode === 'kehilangan' || (latestSig.mode === 'tindakan' && latestSig.action === 'lost'));
      if (latestSig && !latestIsLost) continue;
      const tanggal = String((latestIsLost ? sigTime(latestSig) : '') || regDate || '').slice(0, 10);
      if (isVisitor && tanggal && tanggal < VISITOR_CUTOFF) continue;
      synthetic.push({
        id: `synthetic-lost-${variant}-${c.cardNumber}`,
        kind: 'fisik', floor: inferFloorFromCard(c.cardNumber), cardNumber: c.cardNumber,
        statusFisik: 'Hilang', tanggalAudit: tanggal || getTodayIso(),
        petugas: latestSig?.namaPetugasGA || 'Tindakan Kartu', updatedAt: latestIsLost ? sigTime(latestSig) : tanggal,
        variant, keterangan: latestSig?.catatan || 'Registrasi kartu Hilang',
      });
    }
    return [...own, ...synthetic];
  }, [rawAll, registrationCards, isVisitor, variant]);

  // Period state as of exportTo: prior unreturned/rusak/hilang stays
  // visible despite the period start, same as Excel.
  const auditState = useMemo(() => resolveAccessCardAuditState(entries.filter((e) => { const d = accessAuditDateOf(e); return d && (!exportTo || d <= exportTo); }), { asOf: exportTo }), [entries, exportTo]);
  const { activeLoans } = auditState;
  const fisikKpi = { total: TOTAL_ACCESS_CARDS, ada: auditState.adaDiPos, rusakHilang: auditState.rusakHilang };
  const pasienKpi = useMemo(() => {
    let sesuaiCount = 0; let overdueCount = 0;
    for (const l of activeLoans) {
      if (l.statusFisik === 'Rusak' || l.statusFisik === 'Hilang') continue;
      if (calcLoanDays(l.tanggalPeminjaman) > OVERDUE_DAYS_THRESHOLD) overdueCount += 1; else sesuaiCount += 1;
    }
    return { aktif: auditState.diPasien, sesuai: sesuaiCount, overdue: overdueCount };
  }, [activeLoans, auditState.diPasien]);

  const showNotice = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2800);
  };

  const freshOwnEntries = (): AccessCardAuditEntry[] =>
    loadLocalCollection<Record<string, string>>('accessCardAudits').filter(
      (row): row is Record<string, string> & AccessCardAuditEntry =>
        isStructuredAuditEntry(row) && (isVisitor ? row.variant === 'visitor' : row.variant !== 'visitor'),
    );
  const persistStructured = (nextEntries: AccessCardAuditEntry[]) => {
    const freshRaw = loadLocalCollection<Record<string, string>>('accessCardAudits');
    const keep = freshRaw.filter(
      (r) => !isStructuredAuditEntry(r) || (isVisitor ? r.variant !== 'visitor' : r.variant === 'visitor'),
    );
    const combined = [
      ...(nextEntries.map((e) => ({ ...e, variant })) as unknown as Array<Record<string, string>>),
      ...keep,
    ];
    setRawAll(combined);
    saveLocalCollection('accessCardAudits', combined);
  };
  // Audit Hilang sets the registration card Hilang (own variant only).
  const setRegistrationStatus = (cardNumber: string, status: string) => {
    const db = loadLocalErpDb();
    let changed = false;
    db.accessCards = (db.accessCards || []).map((c: any) => {
      if (c.cardNumber === cardNumber && isVisitorCardNotes(c.notes) === isVisitor && c.status !== status) {
        changed = true;
        return { ...c, status };
      }
      return c;
    });
    if (changed) { saveLocalErpDb(db, 'access-card-audit-status'); setRegistrationCards(db.accessCards); }
  };
  const setRegistrationLost = (cardNumber: string) => setRegistrationStatus(cardNumber, 'Lost');

  const handleFloorChange = (floor: AccessFloor) => {
    setSelectedFloor(floor);
    const list = ACCESS_CARDS_BY_FLOOR[floor];
    setSelectedCard(list[0]);
  };

  const handleSaveFisik = (e: React.FormEvent) => {
    e.preventDefault();
    const record: AccessCardAuditEntry = {
      id: `aca-f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'fisik',
      floor: selectedFloor,
      cardNumber: selectedCard,
      statusFisik,
      tanggalAudit: getTodayIso(),
      petugas: userName || 'GA Operations',
      updatedAt: new Date().toISOString(),
    };
    // Keep fisik history (newest determines category); save on fresh data.
    persistStructured([record, ...freshOwnEntries()]);
    if (statusFisik === 'Hilang') setRegistrationLost(selectedCard); else if (statusFisik === 'Ada') setRegistrationStatus(selectedCard, 'Active');
    showNotice(`Status kartu ${selectedCard} (Lantai ${selectedFloor}) disimpan: ${statusFisik}`);
  };

  const handleSavePasien = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasienRmNama.trim() || !pasienRuang.trim() || !pasienTanggal) return;
    const { noRm, namaPasien } = parseRmAndName(pasienRmNama);
    const freshForDedupe = freshOwnEntries();
    const duplicate = freshForDedupe.some((x) => x.kind === 'pasien' && x.cardNumber === pasienCard && x.returned !== 'true' && String(x.noRm || '').trim().toLowerCase() === noRm.trim().toLowerCase() && (x.tanggalPeminjaman || '').slice(0, 10) === pasienTanggal && (x.statusFisik || 'Ada') === pasienStatusFisik);
    if (duplicate) { showNotice('Kartu pasien ini sudah tercatat, tidak disimpan dobel.'); return; }
    const record: AccessCardAuditEntry = {
      id: `aca-p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'pasien',
      floor: inferFloorFromCard(pasienCard),
      cardNumber: pasienCard,
      noRm,
      namaPasien,
      ruang: pasienRuang.trim(),
      tanggalPeminjaman: pasienTanggal,
      tanggalAudit: getTodayIso(),
      returned: 'false',
      statusFisik: pasienStatusFisik,
      petugas: userName || 'GA Operations',
      updatedAt: new Date().toISOString(),
    };
    persistStructured([record, ...freshOwnEntries().map((x) => x.kind === 'pasien' && x.cardNumber === pasienCard && x.returned !== 'true' ? { ...x, returned: 'true', tanggalKembali: pasienTanggal, updatedAt: new Date().toISOString() } : x)]);
    if (pasienStatusFisik === 'Hilang') setRegistrationLost(pasienCard); else if (pasienStatusFisik === 'Ada') setRegistrationStatus(pasienCard, 'Active');
    setPasienRmNama('');
    setPasienRuang('');
    showNotice(`Kartu ${cardLabel.toLowerCase()} ${pasienCard} dicatat berada di pasien/user.`);
  };

  const handleReturnLoan = (id: string) => {
    const fresh = freshOwnEntries();
    const target = fresh.find((x) => x.id === id) || entries.find((x) => x.id === id);
    const next = fresh.map((x) =>
      x.kind === 'pasien' && target && x.cardNumber === target.cardNumber && x.returned !== 'true'
        ? {
            ...x,
            returned: 'true',
            tanggalKembali: getTodayIso(),
            updatedAt: new Date().toISOString(),
          }
        : x,
    );
    persistStructured(next);
    showNotice(`Kartu ${cardLabel.toLowerCase()} ditandai sudah dikembalikan.`);
  };

  const handleDeleteLoan = (id: string) => {
    persistStructured(freshOwnEntries().filter((x) => x.id !== id));
  };

  const exportRangeReversed = Boolean(exportFrom && exportTo && exportFrom > exportTo);
  const handleExportExcel = async () => {
    if (exportRangeReversed) { showNotice('Rentang tanggal audit terbalik: tanggal awal tidak boleh setelah tanggal akhir.'); return; }
    setExporting(true);
    try {
      await exportAccessCardAuditExcel({ entries, userName, variant, from: exportFrom, to: exportTo });
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Export Excel gagal.');
    } finally {
      setExporting(false);
    }
  };
  const renderExportControls = () => (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Filter tanggal (dd/mm/yy)</span>
      <MayapadaDatePicker value={exportFrom} onChange={setExportFrom} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
      <span className="text-xs">-</span>
      <MayapadaDatePicker value={exportTo} onChange={setExportTo} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
      {exportRangeReversed && <span className="text-[11px] font-semibold text-rose-600">Rentang tanggal terbalik</span>}
      <button type="button" disabled={exporting || exportRangeReversed} onClick={handleExportExcel} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60">
        <FileSpreadsheet className="w-4 h-4 text-[#00A859]" />
        <span>{exporting ? 'Menyiapkan...' : 'Export Excel'}</span>
      </button>
    </div>
  );

  const floorCardOptions = ACCESS_CARDS_BY_FLOOR[selectedFloor];

  const renderCardTile = (floor: AccessFloor, cardNumber: string) => {
    const category = auditState.categoryMap.get(cardNumber);
    const determining = auditState.determiningMap.get(cardNumber);
    const fisik = category === 'regist' || category === 'rusakHilang' ? determining : undefined;
    const loaned = category === 'pasien';
    const isSelected = selectedCard === cardNumber;

    let styleCls =
      'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300';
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
        key={cardNumber}
        type="button"
        onClick={() => {
          setSelectedFloor(floor);
          setSelectedCard(cardNumber);
          setStatusFisik(determining?.kind === 'fisik' ? determining.statusFisik || 'Ada' : 'Ada');
        }}
        className={`rounded-lg border px-2 py-1.5 text-center transition-all cursor-pointer hover:brightness-95 ${styleCls} ${
          isSelected ? 'ring-2 ring-[#0A366C] dark:ring-sky-400 scale-[1.03]' : ''
        }`}
      >
        <div className="text-[11px] font-bold leading-tight whitespace-nowrap">{cardNumber}</div>
        <div className="text-[9px] font-semibold opacity-80 leading-tight mt-0.5">{subLabel}</div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Biru Navy (#0A366C) + Garis Hijau (#00A859) + Logo Mayapada di Kotak Putih Kiri */}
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
                Audit Kartu {cardLabel} — Unit GA
              </h1>
              <p className="text-xs text-white/75">
                Pengelolaan Parkir · Kartu {cardLabel} Lantai 5, 7, 8 ({ALL_ACCESS_CARDS.length} Kartu)
              </p>
            </div>
          </div>

          <div className="inline-flex rounded-xl bg-white/10 p-1 gap-1 border border-white/15">
            <button
              type="button"
              onClick={() => setMode('fisik')}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === 'fisik'
                  ? 'bg-[#00A859] text-white shadow-sm'
                  : 'text-white/85 hover:bg-white/10'
              }`}
            >
              Fisik Kartu
            </button>
            <button
              type="button"
              onClick={() => setMode('pasien')}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === 'pasien'
                  ? 'bg-[#00A859] text-white shadow-sm'
                  : 'text-white/85 hover:bg-white/10'
              }`}
            >
              Ada di Pasien / User
            </button>
          </div>
        </div>
        <div className="h-1.5 bg-[#00A859]" />
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {mode === 'fisik' ? (
        <div className="space-y-4">
          {/* 3 KPI: Total 83, Ada di Pos, Rusak/Hilang */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0A366C] dark:text-sky-400 flex items-center justify-center shrink-0">
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Total
                </div>
                <div className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums leading-tight">
                  {fisikKpi.total}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-[#00A859] dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Ada di Pos
                </div>
                <div className="text-xl font-extrabold text-[#00A859] dark:text-emerald-400 tabular-nums leading-tight">
                  {fisikKpi.ada}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Rusak / Hilang
                </div>
                <div className="text-xl font-extrabold text-rose-600 dark:text-rose-400 tabular-nums leading-tight">
                  {fisikKpi.rusakHilang}
                </div>
              </div>
            </div>
          </div>

          {/* 1 Baris Input: Lantai (5/7/8), No Kartu (terfilter sesuai lantai), Ada/Rusak/Hilang, Simpan */}
          <form
            onSubmit={handleSaveFisik}
            className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Lantai
                </label>
                <div className="grid grid-cols-3 gap-1">
                  {(['5', '7', '8'] as const).map((fl) => (
                    <button
                      key={fl}
                      type="button"
                      onClick={() => handleFloorChange(fl)}
                      className={`py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                        selectedFloor === fl
                          ? 'bg-[#0A366C] border-[#0A366C] text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      Lt. {fl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  No Kartu (Lantai {selectedFloor})
                </label>
                <select
                  value={selectedCard}
                  onChange={(e) => setSelectedCard(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {floorCardOptions.map((num) => (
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
                  value={statusFisik}
                  onChange={(e) => setStatusFisik(e.target.value as 'Ada' | 'Rusak' | 'Hilang')}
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

          {/* Grid Warna Seluruh Kartu Akses (Lantai 5, 7, 8) + Export Excel */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Ada di Pos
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
              {renderExportControls()}
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0A366C] dark:text-sky-300">
                Lantai 5 ({FLOOR_5_CARDS.length} Kartu)
              </h2>
              <div className="grid grid-cols-4 sm:grid-cols-8 md:grid-cols-10 xl:grid-cols-13 gap-1.5">
                {FLOOR_5_CARDS.map((num) => renderCardTile('5', num))}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0A366C] dark:text-sky-300">
                Lantai 7 ({FLOOR_7_CARDS.length} Kartu)
              </h2>
              <div className="grid grid-cols-4 sm:grid-cols-8 md:grid-cols-10 xl:grid-cols-11 gap-1.5">
                {FLOOR_7_CARDS.map((num) => renderCardTile('7', num))}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0A366C] dark:text-sky-300">
                Lantai 8 ({FLOOR_8_CARDS.length} Kartu)
              </h2>
              <div className="grid grid-cols-4 sm:grid-cols-8 md:grid-cols-10 xl:grid-cols-12 gap-1.5">
                {FLOOR_8_CARDS.map((num) => renderCardTile('8', num))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 3 KPI: Aktif, Sesuai, Overdue */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0A366C] dark:text-sky-400 flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Aktif
                </div>
                <div className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums leading-tight">
                  {pasienKpi.aktif}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-[#00A859] dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Sesuai
                </div>
                <div className="text-xl font-extrabold text-[#00A859] dark:text-emerald-400 tabular-nums leading-tight">
                  {pasienKpi.sesuai}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Overdue (&gt;{OVERDUE_DAYS_THRESHOLD} Hari)
                </div>
                <div className="text-xl font-extrabold text-rose-600 dark:text-rose-400 tabular-nums leading-tight">
                  {pasienKpi.overdue}
                </div>
              </div>
            </div>
          </div>

          {/* 1 Baris Input: No Kartu, No RM / Nama Pasien, Ruang, Tanggal Peminjaman, Simpan */}
          <form
            onSubmit={handleSavePasien}
            className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  No Kartu
                </label>
                <select
                  value={pasienCard}
                  onChange={(e) => setPasienCard(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <optgroup label="Lantai 5">
                    {FLOOR_5_CARDS.map((num) => (
                      <option key={num} value={num}>
                        {num}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Lantai 7">
                    {FLOOR_7_CARDS.map((num) => (
                      <option key={num} value={num}>
                        {num}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Lantai 8">
                    {FLOOR_8_CARDS.map((num) => (
                      <option key={num} value={num}>
                        {num}
                      </option>
                    ))}
                  </optgroup>
                  {[...new Set(registrationCards.filter((c: any) => isVisitorCardNotes(c.notes) === isVisitor).map((c: any) => String(c.cardNumber || '')).filter(Boolean))]
                    .filter((num) => !(ALL_ACCESS_CARDS as any[]).some((c) => c.cardNumber === num))
                    .map((num) => (<option key={num} value={num}>{num}</option>))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  No RM / Nama Pasien
                </label>
                <input
                  type="text"
                  required
                  value={pasienRmNama}
                  onChange={(e) => setPasienRmNama(e.target.value)}
                  placeholder="Contoh: 00123456 / Nama Pasien"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Ruang
                </label>
                <input
                  type="text"
                  required
                  value={pasienRuang}
                  onChange={(e) => setPasienRuang(e.target.value)}
                  placeholder="Mis. 5011-1"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Tanggal Peminjaman
                </label>
                <input
                  type="date"
                  required
                  value={pasienTanggal}
                  onChange={(e) => setPasienTanggal(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Status Fisik</label>
                <select value={pasienStatusFisik} onChange={(e) => setPasienStatusFisik(e.target.value as 'Ada' | 'Rusak' | 'Hilang')} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                  <option>Ada</option><option>Rusak</option><option>Hilang</option>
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

          {/* Tabel Ringkas + Export Excel */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Daftar Kartu {cardLabel} Berada di Pasien / User ({activeLoans.length})
              </h2>
              {renderExportControls()}
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-[#0A366C] text-white">
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">No Kartu</th>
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
                        Belum ada kartu {cardLabel.toLowerCase()} yang tercatat berada di pasien / user.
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
                            {loan.cardNumber}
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
                              {loan.statusFisik === 'Rusak' || loan.statusFisik === 'Hilang' ? loan.statusFisik : isOverdue ? 'Overdue' : 'Sesuai'}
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
