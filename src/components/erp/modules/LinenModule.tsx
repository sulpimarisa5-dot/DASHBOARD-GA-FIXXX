import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  Plus,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { exportRowsToExcel, exportRowsToPdf } from '../../../utils/exportUtils';
import { MAYAPADA_LOGO_URL } from '../../../utils/pdfBrandLogo';
import {
  KV_UPDATED_EVENT,
  REMOTE_SYNC_EVENT,
  syncKvValueToCloud,
} from '../../../utils/realtimeSync';
import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import { SignaturePad } from '../SignaturePad';

export interface LinenItemRecord {
  id: string;
  kodeLinen: string;
  tanggalPermintaan: string;
  namaLinen: string;
  spesifikasi: string;
  ukuran: string;
  kepemilikan: 'Vendor' | 'MHKN';
  kondisi: 'Baik' | 'Rusak';
  lantai: string;
  jumlah?: number;
  // Jumlah awal saat registrasi (tidak berubah oleh mutasi). Stok efektif
  // dihitung dari jumlahAwal - hutang tersisa hasil gabungan riwayat mutasi,
  // sehingga mutasi bersamaan dari dua perangkat tidak saling menimpa stok.
  jumlahAwal?: number;
  // Hutang tersisa (pcs) hasil rekonsiliasi mutasi Hutang - Retur.
  hutangJumlah?: number;
  lokasi: string;
  status: 'Tersedia' | 'Hutang' | 'Retur';
  senderName: string;
  senderSignature: string;
  receiverName: string;
  receiverSignature: string;
  createdAt: string;
  updatedAt?: string;
}

export interface LinenMutationRecord {
  id: string;
  linenId: string;
  kodeLinen: string;
  namaLinen: string;
  jenisMutasi: string;
  ukuran?: string; spesifikasi?: string; kepemilikan?: string; kondisi?: string;
  senderNik?: string; senderJabatan?: string; senderLantai?: string; senderUnit?: string;
  approverName?: string; approverSignature?: string; receiverNik?: string; receiverJabatan?: string; receiverLantai?: string; receiverUnit?: string;
  tanggal: string;
  jumlah: number;
  unitTujuan: string;
  keterangan: string;
  senderName: string;
  senderSignature: string;
  receiverName: string;
  receiverSignature: string;
  createdAt: string;
  updatedAt?: string;
}

export interface LinenAuditRecord {
  id: string;
  linenId?: string;
  kodeLinen: string;
  namaLinen: string;
  spesifikasi: string;
  ukuran: string;
  kepemilikan: string;
  tanggal: string;
  hasil: 'Sesuai' | 'Tidak Sesuai';
  kondisi: 'Baik' | 'Rusak';
  keterangan: string;
  inspectorName: string;
  inspectorSignature: string;
  ownerName: string;
  ownerSignature: string;
  createdAt: string;
  updatedAt?: string;
}

interface LinenModuleProps {
  userName: string;
}

const LINEN_STORAGE_KEY = 'mhkn_linen_records_v1';
const LINEN_MUTATIONS_KEY = 'mhkn_linen_mutations_v1';
const LINEN_AUDITS_KEY = 'mhkn_linen_audits_v1';

const LINEN_RECEIVER_FLOOR_UNITS: Record<string, string[]> = {
  Basement: ['Central', 'CSSD'],
  'Lantai 1': ['IGD', 'OT', 'ICCU'],
  'Lantai 2': ['RADIOLOGI', 'MCU'],
  'Lantai 3': ['POLI 3', 'FISIO'],
  'Lantai 5': ['IPD'],
  'Lantai 6': ['IPD', 'CATHLAB', 'HD', 'ENDOS', 'ICU'],
  'Lantai 7': ['LDR'],
  'Lantai 8': ['IPD'],
  'Lantai 9': ['POLI 9'],
  'Lantai 15 Binakarsa': ['SITPEC'],
};

const LINEN_RECEIVER_FLOORS = Object.keys(LINEN_RECEIVER_FLOOR_UNITS);

function getTodayIso(): string {
  // Selalu tanggal Asia/Jakarta (WIB), bukan timezone perangkat/UTC,
  // agar tanggal form, rentang audit, dan export tidak bergeser dini hari.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function fmtDateDisplay(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return iso || '-';
}

function loadJsonArray<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function saveJsonArray<T>(key: string, items: T[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
  syncKvValueToCloud(key, items, 'linen-module');
}

// Sinkronisasi merge per record (bukan timpa seluruh array): union berdasarkan
// id, versi dengan updatedAt/createdAt terbaru menang. Tidak ada fitur hapus
// linen/mutasi/audit, jadi union aman tanpa tombstone. Ini mencegah data yang
// baru dibuat di perangkat ini hilang saat snapshot KV dari perangkat lain
// menimpa localStorage secara utuh.
type MergeableRecord = { id: string; createdAt?: string; updatedAt?: string };

function recordUpdatedMs(r: MergeableRecord): number {
  return Date.parse(r.updatedAt || r.createdAt || '') || 0;
}

function mergeRecordsById<T extends MergeableRecord>(local: T[], incoming: T[]): T[] {
  const byId = new Map<string, T>();
  const withoutId: T[] = [];
  for (const r of [...incoming, ...local]) {
    if (!r || typeof r !== 'object') continue;
    if (!r.id) {
      withoutId.push(r);
      continue;
    }
    const prev = byId.get(r.id);
    if (!prev || recordUpdatedMs(r) >= recordUpdatedMs(prev)) byId.set(r.id, r);
  }
  return [...Array.from(byId.values()), ...withoutId].sort(
    (a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
      recordUpdatedMs(b) - recordUpdatedMs(a),
  );
}

// Simpan dengan merge terhadap isi localStorage terkini (tab/perangkat lain
// bisa saja baru menambah record), lalu sinkronkan hasil merge ke cloud.
function persistMerged<T extends MergeableRecord>(key: string, next: T[]): T[] {
  const merged = mergeRecordsById(next, loadJsonArray<T>(key));
  saveJsonArray(key, merged);
  return merged;
}

// Kode internal unik: nomor urut setelah kode terbesar yang ada + sufiks
// unik antar-perangkat, supaya dua perangkat yang membuat linen bersamaan
// tidak menghasilkan kode yang sama saat data di-merge. Kode tidak ditampilkan.
function nextUniqueKodeLinen(existing: LinenItemRecord[]): string {
  const used = new Set(existing.map((l) => (l.kodeLinen || '').trim().toUpperCase()));
  let max = 0;
  for (const l of existing) {
    const m = /^LIN-(\d+)/i.exec((l.kodeLinen || '').trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  let n = max + 1;
  while (used.has(`LIN-${String(n).padStart(3, '0')}`)) n += 1;
  const suffix = `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  return `LIN-${String(n).padStart(3, '0')}-${suffix}`;
}

function linenPcs(item: LinenItemRecord): number {
  const n = Number(item.jumlah);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function mutationQty(m: LinenMutationRecord): number {
  const n = Number(m.jumlah);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

const isHutangJenis = (jenis: string) => jenis.includes('Hutang');
const isReturJenis = (jenis: string) => jenis.includes('Retur');

interface LinenDebtInfo {
  /** Hutang - Retur mentah (bisa negatif pada data lama yang retur berlebih). */
  rawNet: number;
  /** Hutang tersisa yang masih wajib diretur (>= 0). */
  outstanding: number;
  hasRetur: boolean;
  hasHutang: boolean;
}

// Hutang tersisa per linen dari SELURUH riwayat mutasi (union antar
// perangkat). Serah Terima Harian dan Peminjaman tidak mengubah stok/hutang.
function debtInfoByLinen(mutations: LinenMutationRecord[]): Map<string, LinenDebtInfo> {
  const map = new Map<string, LinenDebtInfo>();
  for (const m of mutations) {
    if (!m.linenId) continue;
    const hutang = isHutangJenis(m.jenisMutasi || '');
    const retur = isReturJenis(m.jenisMutasi || '');
    if (!hutang && !retur) continue;
    const info = map.get(m.linenId) ?? { rawNet: 0, outstanding: 0, hasRetur: false, hasHutang: false };
    info.rawNet += hutang ? mutationQty(m) : -mutationQty(m);
    info.hasHutang = info.hasHutang || hutang;
    info.hasRetur = info.hasRetur || retur;
    info.outstanding = Math.max(0, info.rawNet);
    map.set(m.linenId, info);
  }
  return map;
}

// Rekonsiliasi stok/status dari riwayat mutasi gabungan. Record linen yang
// menang saat merge antar-perangkat bisa saja membawa jumlah basi (mutasi
// perangkat lain belum termasuk), jadi jumlah/status/hutangJumlah selalu
// diturunkan ulang: stok = jumlahAwal - hutang tersisa. Data lama tanpa
// jumlahAwal: jumlahAwal diturunkan sekali dari jumlah tersimpan + net
// mutasi saat itu (retur berlebih lama ikut terkoreksi, stok tidak menggelembung).
// Retur sebagian -> hutang tersisa > 0 -> status tetap Hutang.
function reconcileLinens(
  items: LinenItemRecord[],
  mutations: LinenMutationRecord[],
): LinenItemRecord[] {
  const debts = debtInfoByLinen(mutations);
  return items.map((item) => {
    const info = debts.get(item.id);
    const outstanding = info?.outstanding ?? 0;
    const base =
      item.jumlahAwal !== undefined && Number.isFinite(Number(item.jumlahAwal))
        ? Math.trunc(Number(item.jumlahAwal))
        : item.jumlah !== undefined && Number.isFinite(Number(item.jumlah))
          ? Math.trunc(Number(item.jumlah)) + (info?.rawNet ?? 0)
          : undefined;
    const jumlah = base !== undefined ? Math.max(0, base - outstanding) : item.jumlah;
    const status: LinenItemRecord['status'] =
      outstanding > 0
        ? 'Hutang'
        : info?.hasRetur && (item.status === 'Hutang' || item.status === 'Retur')
          ? 'Retur'
          : item.status;
    if (
      item.jumlah === jumlah &&
      item.jumlahAwal === base &&
      item.hutangJumlah === outstanding &&
      item.status === status
    ) {
      return item;
    }
    return { ...item, jumlah, jumlahAwal: base, hutangJumlah: outstanding, status };
  });
}

function linenDebtPcs(item: LinenItemRecord): number {
  const n = Number(item.hutangJumlah);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

// Label pembeda record terdaftar untuk selektor nama sama (tanpa Kode Linen).
// Ordinal pilihan memastikan record yang semua atributnya identik pun tetap
// bisa dibedakan saat dipilih.
function linenSelectorLabel(item: LinenItemRecord, index?: number, total?: number): string {
  const ordinal =
    index !== undefined && total !== undefined && total > 1
      ? ` — Pilihan ${index + 1} dari ${total}`
      : '';
  return `${item.namaLinen} — Ukuran ${item.ukuran} — ${item.spesifikasi} — ${item.kepemilikan} — Kondisi ${item.kondisi} — Jumlah ${item.jumlah ?? '-'} pcs — Hutang tersisa ${linenDebtPcs(item)} pcs — Terdaftar ${fmtDateDisplay(item.tanggalPermintaan)} — ${item.lantai} / ${item.lokasi} — Status ${item.status}${ordinal}`;
}

export function LinenModule({ userName }: LinenModuleProps) {
  const [linens, setLinens] = useState<LinenItemRecord[]>(() =>
    loadJsonArray<LinenItemRecord>(LINEN_STORAGE_KEY),
  );
  const [mutations, setMutations] = useState<LinenMutationRecord[]>(() =>
    loadJsonArray<LinenMutationRecord>(LINEN_MUTATIONS_KEY),
  );
  const [audits, setAudits] = useState<LinenAuditRecord[]>(() =>
    loadJsonArray<LinenAuditRecord>(LINEN_AUDITS_KEY),
  );

  const [subMenu, setSubMenu] = useState<'rekap' | 'audit'>('rekap');
  const [tab, setTab] = useState<'all' | 'hutang' | 'retur'>('all');
  const [search, setSearch] = useState('');
  const [ownershipFilter, setOwnershipFilter] = useState<'ALL' | 'Vendor' | 'MHKN'>('ALL');
  const [conditionFilter, setConditionFilter] = useState<'ALL' | 'Baik' | 'Rusak'>('ALL');
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [mutasiOpen, setMutasiOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<LinenItemRecord | null>(null);

  // Form + Tambah Linen
  const [tanggalPermintaan, setTanggalPermintaan] = useState(() => getTodayIso());
  const [namaLinen, setNamaLinen] = useState('');
  const [spesifikasi, setSpesifikasi] = useState('');
  const [ukuran, setUkuran] = useState(''); const [jumlahLinen,setJumlahLinen]=useState('');
  const [kepemilikan, setKepemilikan] = useState<'Vendor' | 'MHKN'>('MHKN');
  const [kondisi, setKondisi] = useState<'Baik' | 'Rusak'>('Baik');
  const [senderName, setSenderName] = useState('');
  const [senderSignature, setSenderSignature] = useState('');
  const [receiverName, setReceiverName] = useState('');
  const [receiverSignature, setReceiverSignature] = useState('');

  // Form + Mutasi Linen
  const [mutLinenId, setMutLinenId] = useState('');
  const [mutJenis, setMutJenis] = useState('Linen Hutang');
  const [mutNama, setMutNama] = useState(''); const [mutUkuran, setMutUkuran] = useState('');
  const [mutSenderNik,setMutSenderNik]=useState(''); const [mutSenderJabatan,setMutSenderJabatan]=useState('');
  const [mutReceiverNik,setMutReceiverNik]=useState(''); const [mutReceiverJabatan,setMutReceiverJabatan]=useState(''); const [mutReceiverLantai,setMutReceiverLantai]=useState('Basement'); const [mutReceiverUnit,setMutReceiverUnit]=useState('Central');
  const [mutTanggal, setMutTanggal] = useState(() => getTodayIso());
  const [mutJumlah, setMutJumlah] = useState('1');
  const [mutUnitTujuan, setMutUnitTujuan] = useState('');
  const [mutKeterangan, setMutKeterangan] = useState('');
  const [mutSenderName, setMutSenderName] = useState('');
  const [mutSenderSig, setMutSenderSig] = useState('');
  const [mutReceiverName, setMutReceiverName] = useState('');
  const [mutReceiverSig, setMutReceiverSig] = useState('');
  const [mutApproverName, setMutApproverName] = useState(''); const [mutApproverSig, setMutApproverSig] = useState('');

  // Audit Linen form
  const [auditNama, setAuditNama] = useState('');
  const [auditLinenId, setAuditLinenId] = useState('');
  const [auditTanggal, setAuditTanggal] = useState(() => getTodayIso());
  const [auditHasil, setAuditHasil] = useState<'Sesuai' | 'Tidak Sesuai'>('Sesuai');
  const [auditKeterangan, setAuditKeterangan] = useState('');
  const [auditInspectorName, setAuditInspectorName] = useState('');
  const [auditInspectorSig, setAuditInspectorSig] = useState('');
  const [auditOwnerName, setAuditOwnerName] = useState('');
  const [auditOwnerSig, setAuditOwnerSig] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditExportFrom, setAuditExportFrom] = useState(()=>getTodayIso().slice(0,8)+'01');
  const [auditExportTo, setAuditExportTo] = useState(getTodayIso());
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditNotice, setAuditNotice] = useState<string | null>(null);

  const auditExportRangeTouchedRef = useRef(false);
  const linensRef = useRef(linens);
  const mutationsRef = useRef(mutations);
  const auditsRef = useRef(audits);
  useEffect(() => { linensRef.current = linens; }, [linens]);
  useEffect(() => { mutationsRef.current = mutations; }, [mutations]);
  useEffect(() => { auditsRef.current = audits; }, [audits]);

  // Tampilan selalu memakai hasil rekonsiliasi stok/hutang dari gabungan
  // riwayat mutasi, walau record linen tersimpan masih membawa jumlah basi
  // dari perangkat lain (mutasi bersamaan tidak saling menimpa stok).
  const effectiveLinens = useMemo(
    () => reconcileLinens(linens, mutations),
    [linens, mutations],
  );

  useEffect(() => {
    // Merge isi storage (yang mungkin baru ditimpa snapshot perangkat lain)
    // dengan state lokal per id; bila hasil merge berbeda dari storage,
    // tulis balik + sinkronkan agar record lokal tidak hilang.
    const applyMerged = <T extends MergeableRecord>(
      key: string,
      current: T[],
      set: (items: T[]) => void,
    ) => {
      const stored = loadJsonArray<T>(key);
      const merged = mergeRecordsById(current, stored);
      set(merged);
      if (JSON.stringify(merged) !== JSON.stringify(stored)) {
        saveJsonArray(key, merged);
      }
    };
    const applyLinensMerged = () => {
      const stored = loadJsonArray<LinenItemRecord>(LINEN_STORAGE_KEY);
      const mergedMutations = mergeRecordsById(
        mutationsRef.current,
        loadJsonArray<LinenMutationRecord>(LINEN_MUTATIONS_KEY),
      );
      const merged = reconcileLinens(
        mergeRecordsById(linensRef.current, stored),
        mergedMutations,
      );
      setLinens(merged);
      if (JSON.stringify(merged) !== JSON.stringify(stored)) {
        saveJsonArray(LINEN_STORAGE_KEY, merged);
      }
    };
    const syncAll = () => {
      applyMerged(LINEN_MUTATIONS_KEY, mutationsRef.current, setMutations);
      applyLinensMerged();
      applyMerged(LINEN_AUDITS_KEY, auditsRef.current, setAudits);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LINEN_STORAGE_KEY) applyLinensMerged();
      if (e.key === LINEN_MUTATIONS_KEY) { applyMerged(LINEN_MUTATIONS_KEY, mutationsRef.current, setMutations); applyLinensMerged(); }
      if (e.key === LINEN_AUDITS_KEY) applyMerged(LINEN_AUDITS_KEY, auditsRef.current, setAudits);
    };
    const onKvUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ keys?: string[] }>).detail;
      const keys = detail?.keys ?? [];
      if (keys.length === 0 || keys.includes(LINEN_MUTATIONS_KEY)) {
        applyMerged(LINEN_MUTATIONS_KEY, mutationsRef.current, setMutations);
      }
      if (keys.length === 0 || keys.includes(LINEN_STORAGE_KEY) || keys.includes(LINEN_MUTATIONS_KEY)) {
        applyLinensMerged();
      }
      if (keys.length === 0 || keys.includes(LINEN_AUDITS_KEY)) {
        applyMerged(LINEN_AUDITS_KEY, auditsRef.current, setAudits);
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(KV_UPDATED_EVENT, onKvUpdated);
    window.addEventListener(REMOTE_SYNC_EVENT, syncAll);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(KV_UPDATED_EVENT, onKvUpdated);
      window.removeEventListener(REMOTE_SYNC_EVENT, syncAll);
    };
  }, []);

  // Kandidat mutasi: Nama + Ukuran harus sama persis dengan record terdaftar.
  // Nama saja tidak pernah menempel ke record duplikat pertama.
  const mutCandidates = useMemo(() => {
    const nama = mutNama.trim().toLowerCase();
    const ukuran = mutUkuran.trim().toLowerCase();
    if (!nama || !ukuran) return [];
    return effectiveLinens.filter(
      (l) => l.namaLinen.trim().toLowerCase() === nama && l.ukuran.trim().toLowerCase() === ukuran,
    );
  }, [mutNama, mutUkuran, effectiveLinens]);

  const matchedMutLinen = useMemo(
    () =>
      mutCandidates.find((l) => l.id === mutLinenId) ??
      (mutCandidates.length === 1 ? mutCandidates[0] : undefined),
    [mutCandidates, mutLinenId],
  );

  const mutNamaOptions = useMemo(
    () => Array.from(new Set(effectiveLinens.map((l) => l.namaLinen.trim()).filter(Boolean))),
    [effectiveLinens],
  );
  const mutUkuranOptions = useMemo(() => {
    const nama = mutNama.trim().toLowerCase();
    const byNama = nama
      ? effectiveLinens.filter((l) => l.namaLinen.trim().toLowerCase() === nama)
      : effectiveLinens;
    const source = byNama.length > 0 ? byNama : effectiveLinens;
    return Array.from(new Set(source.map((l) => l.ukuran.trim()).filter(Boolean)));
  }, [mutNama, effectiveLinens]);

  // Kandidat audit: semua record dengan nama sama; bila lebih dari satu,
  // pengguna memilih record spesifik lewat selektor pembeda.
  const auditCandidates = useMemo(() => {
    const nama = auditNama.trim().toLowerCase();
    if (!nama) return [];
    return effectiveLinens.filter((l) => l.namaLinen.trim().toLowerCase() === nama);
  }, [auditNama, effectiveLinens]);

  const matchedAuditLinen = useMemo(
    () =>
      auditCandidates.find((l) => l.id === auditLinenId) ??
      (auditCandidates.length === 1 ? auditCandidates[0] : undefined),
    [auditCandidates, auditLinenId],
  );
  const auditNamaOptions = useMemo(() => Array.from(new Set(effectiveLinens.map((l) => l.namaLinen.trim()).filter(Boolean))), [effectiveLinens]);

  // Highlight counts (ONLY 3 cards). Total Linen = total pcs (jumlah Jumlah),
  // bukan jumlah record; rincian Baik/Rusak juga dalam pcs.
  const totalSeluruhLinen = effectiveLinens.reduce((sum, x) => sum + linenPcs(x), 0);
  const baikCount = effectiveLinens.filter((x) => x.kondisi === 'Baik').reduce((sum, x) => sum + linenPcs(x), 0);
  const rusakCount = effectiveLinens.filter((x) => x.kondisi === 'Rusak').reduce((sum, x) => sum + linenPcs(x), 0);
  // Daftar Hutang = masih ada hutang tersisa (termasuk retur sebagian);
  // record lama berstatus Hutang tanpa riwayat mutasi tetap ditampilkan.
  const hutangLinens = effectiveLinens.filter((x) => linenDebtPcs(x) > 0 || x.status === 'Hutang');
  const returLinens = effectiveLinens.filter((x) => x.status === 'Retur' && linenDebtPcs(x) === 0);
  // Highlight Hutang = total hutang tersisa (pcs yang wajib diretur), BUKAN
  // stok yang tersisa pada record hutang. Highlight Retur = stok pcs record
  // yang hutangnya sudah lunas diretur.
  const hutangPcs = hutangLinens.reduce((sum, x) => sum + linenDebtPcs(x), 0);
  const returPcs = returLinens.reduce((sum, x) => sum + linenPcs(x), 0);

  const openCreateModal = () => {
    setError(null);
    setTanggalPermintaan(getTodayIso());
    setNamaLinen('');
    setSpesifikasi('');
    setUkuran(''); setJumlahLinen('');
    setKepemilikan('MHKN');
    setKondisi('Baik');
    setSenderName('');
    setSenderSignature('');
    setReceiverName('');
    setReceiverSignature('');
    setCreateOpen(true);
  };

  const openMutasiModal = (prefill?: LinenItemRecord) => {
    setError(null);
    setMutLinenId(prefill?.id ?? '');
    setMutJenis('Linen Hutang'); setMutNama(prefill?.namaLinen ?? ''); setMutUkuran(prefill?.ukuran ?? ''); setMutSenderNik(''); setMutSenderJabatan(''); setMutReceiverNik(''); setMutReceiverJabatan(''); setMutReceiverLantai('Basement'); setMutReceiverUnit('Central');
    setMutTanggal(getTodayIso());
    setMutJumlah('1');
    setMutUnitTujuan('');
    setMutKeterangan('');
    setMutSenderName('');
    setMutSenderSig('');
    setMutReceiverName('');
    setMutReceiverSig(''); setMutApproverName(''); setMutApproverSig('');
    setMutasiOpen(true);
  };

  const handleSaveLinen = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const jumlahPcs = Number(jumlahLinen);
    if (!tanggalPermintaan || !namaLinen.trim() || !spesifikasi.trim() || !ukuran.trim() || !kepemilikan || !kondisi || !Number.isInteger(jumlahPcs) || jumlahPcs <= 0) {
      setError('Semua kolom Registrasi Linen wajib terisi, termasuk Jumlah (bilangan bulat lebih dari 0).');
      return;
    }
    if (!senderName.trim() || !senderSignature || !receiverName.trim() || !receiverSignature) {
      setError('Nama dan Tanda Tangan yang menyerahkan serta yang menerima wajib dilengkapi.');
      return;
    }
    const freshLinens = mergeRecordsById(linens, loadJsonArray<LinenItemRecord>(LINEN_STORAGE_KEY));
    const kodeLinen = nextUniqueKodeLinen(freshLinens);
    const newRecord: LinenItemRecord = {
      id: `linen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kodeLinen,
      tanggalPermintaan,
      namaLinen: namaLinen.trim(),
      spesifikasi: spesifikasi.trim(),
      ukuran: ukuran.trim(),
      kepemilikan,
      kondisi,
      lantai: 'Basement',
      jumlah: jumlahPcs,
      jumlahAwal: jumlahPcs,
      hutangJumlah: 0,
      lokasi: 'Linen Central',
      status: 'Tersedia',
      senderName: senderName.trim(),
      senderSignature,
      receiverName: receiverName.trim(),
      receiverSignature,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const mergedMutations = mergeRecordsById(mutations, loadJsonArray<LinenMutationRecord>(LINEN_MUTATIONS_KEY));
    setLinens(persistMerged(LINEN_STORAGE_KEY, reconcileLinens([newRecord, ...freshLinens], mergedMutations)));
    setCreateOpen(false);
    setJumlahLinen(''); setNamaLinen(''); setSpesifikasi(''); setUkuran(''); setSenderName(''); setSenderSignature(''); setReceiverName(''); setReceiverSignature('');
    // Data baru tidak boleh tersembunyi filter lama.
    setSubMenu('rekap'); setTab('all'); setSearch(''); setOwnershipFilter('ALL'); setConditionFilter('ALL');
  };

  const handleSaveMutasi = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    // Wajib record terdaftar yang spesifik (Nama + Ukuran, dan selektor bila
    // duplikat). Nama tidak terdaftar tidak bisa tersimpan sebagai orphan,
    // dan nama tanpa ukuran yang cocok tidak menempel ke duplikat mana pun.
    const target = matchedMutLinen;
    if (!target) {
      setError(
        mutCandidates.length > 1
          ? 'Ada lebih dari satu linen terdaftar dengan Nama dan Ukuran yang sama. Pilih salah satu linen terdaftar pada kolom Pilihan Linen Terdaftar.'
          : 'Nama Linen dan Ukuran tidak ditemukan pada daftar Linen terdaftar. Mutasi hanya bisa untuk linen yang sudah terdaftar.',
      );
      return;
    }
    const qty = Number(mutJumlah);
    if (!Number.isInteger(qty) || qty <= 0) {
      setError('Jumlah Mutasi wajib bilangan bulat lebih dari 0.');
      return;
    }
    if (!mutTanggal || !mutNama.trim() || !mutKeterangan.trim()) {
      setError('Tanggal, Nama Linen, dan Keterangan wajib terisi.');
      return;
    }
    if (!mutSenderName.trim() || !mutSenderSig || !mutReceiverName.trim() || !mutReceiverSig) {
      setError('Nama dan Tanda Tangan yang menyerahkan serta yang menerima wajib dilengkapi.');
      return;
    }
    // Semantik stok Jumlah registrasi: hanya Linen Hutang mengurangi stok
    // dan mengubah status menjadi Hutang; Linen Retur memulihkan stok sebatas
    // hutang tersisa — retur sebagian statusnya tetap Hutang, lunas baru
    // berstatus Retur. Serah Terima Harian dan Peminjaman hanya dicatat
    // sebagai riwayat mutasi — stok dan status (termasuk Hutang) tidak berubah.
    const isRetur = isReturJenis(mutJenis);
    const isHutang = isHutangJenis(mutJenis);
    // Baca ulang storage terkini + rekonsiliasi gabungan mutasi, agar batas
    // stok/hutang memakai keadaan terbaru (tab/perangkat lain bisa saja baru
    // menyimpan mutasi untuk linen yang sama).
    const freshMutations = mergeRecordsById(mutations, loadJsonArray<LinenMutationRecord>(LINEN_MUTATIONS_KEY));
    const freshLinens = reconcileLinens(
      mergeRecordsById(linens, loadJsonArray<LinenItemRecord>(LINEN_STORAGE_KEY)),
      freshMutations,
    );
    const freshTarget = freshLinens.find((l) => l.id === target.id) ?? target;
    const debtBefore = linenDebtPcs(freshTarget);
    if (isHutang && freshTarget.jumlah !== undefined && qty > freshTarget.jumlah) {
      setError(
        `Jumlah Mutasi (${qty} pcs) melebihi stok Jumlah linen terdaftar (${freshTarget.jumlah} pcs). Stok tidak boleh di bawah 0.`,
      );
      return;
    }
    if (isRetur && qty > debtBefore) {
      setError(
        debtBefore > 0
          ? `Jumlah Retur (${qty} pcs) melebihi hutang tersisa (${debtBefore} pcs). Retur maksimal ${debtBefore} pcs.`
          : 'Linen ini tidak mempunyai hutang tersisa, sehingga tidak bisa diretur.',
      );
      return;
    }
    const nowIso = new Date().toISOString();
    const newMut: LinenMutationRecord = {
      id: `linmut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      linenId: freshTarget.id,
      kodeLinen: freshTarget.kodeLinen,
      namaLinen: freshTarget.namaLinen, ukuran: freshTarget.ukuran, spesifikasi: freshTarget.spesifikasi, kepemilikan: freshTarget.kepemilikan, kondisi: freshTarget.kondisi, senderNik: mutSenderNik, senderJabatan: mutSenderJabatan, senderLantai: 'Basement', senderUnit: 'Central Linen', receiverNik: mutReceiverNik, receiverJabatan: mutReceiverJabatan, receiverLantai: mutReceiverLantai, receiverUnit: mutReceiverUnit,
      jenisMutasi: mutJenis,
      tanggal: mutTanggal,
      jumlah: qty,
      unitTujuan: mutReceiverUnit,
      keterangan: mutKeterangan.trim(),
      senderName: mutSenderName.trim(),
      senderSignature: mutSenderSig,
      receiverName: mutReceiverName.trim(),
      receiverSignature: mutReceiverSig, approverName: mutApproverName, approverSignature: mutApproverSig,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const mergedMutations = persistMerged(LINEN_MUTATIONS_KEY, [newMut, ...freshMutations]);
    setMutations(mergedMutations);

    // Stok/status/hutang tersisa diturunkan dari gabungan mutasi (termasuk
    // mutasi bersamaan perangkat lain), bukan ditambah/dikurang dari jumlah
    // basi. Serah Terima Harian/Peminjaman tidak mengubah ketiganya.
    const reconciled = reconcileLinens(freshLinens, mergedMutations).map((item) =>
      item.id === freshTarget.id && (isHutang || isRetur)
        ? { ...item, updatedAt: nowIso }
        : item,
    );
    setLinens(persistMerged(LINEN_STORAGE_KEY, reconciled));

    setMutasiOpen(false);
    // Data baru tidak boleh tersembunyi filter lama; retur sebagian tetap
    // tampil di daftar Hutang karena hutangnya belum lunas.
    const debtAfter = isHutang ? debtBefore + qty : isRetur ? debtBefore - qty : debtBefore;
    setSubMenu('rekap');
    setSearch(''); setOwnershipFilter('ALL'); setConditionFilter('ALL');
    setTab(debtAfter > 0 ? 'hutang' : isRetur ? 'retur' : 'all');
  };

  const handleSaveAudit = (e: React.FormEvent) => {
    e.preventDefault();
    setAuditError(null);
    setAuditNotice(null);
    if (!matchedAuditLinen) {
      setAuditError(
        auditCandidates.length > 1
          ? 'Ada lebih dari satu linen terdaftar dengan nama yang sama. Pilih salah satu linen terdaftar pada kolom Pilihan Linen Terdaftar.'
          : 'Nama Linen tidak ditemukan pada daftar Linen terdaftar. Pilih Nama Linen yang terdaftar.',
      );
      return;
    }
    if (!auditTanggal || !auditKeterangan.trim() || !auditInspectorName.trim() || !auditInspectorSig || !auditOwnerName.trim() || !auditOwnerSig) { setAuditError('Semua kolom Audit Linen - Unit GA wajib terisi, termasuk Keterangan, nama, dan tanda tangan.'); return; }
    const entry: LinenAuditRecord = {
      id: `linaud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      linenId: matchedAuditLinen.id,
      kodeLinen: matchedAuditLinen.kodeLinen,
      namaLinen: matchedAuditLinen.namaLinen,
      spesifikasi: matchedAuditLinen.spesifikasi,
      ukuran: matchedAuditLinen.ukuran,
      kepemilikan: matchedAuditLinen.kepemilikan,
      tanggal: auditTanggal,
      hasil: auditHasil,
      // Kondisi autolock mengikuti record terdaftar yang dipilih.
      kondisi: matchedAuditLinen.kondisi,
      keterangan: auditKeterangan.trim(),
      inspectorName: auditInspectorName.trim(),
      inspectorSignature: auditInspectorSig,
      ownerName: auditOwnerName.trim(),
      ownerSignature: auditOwnerSig,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setAudits(persistMerged(LINEN_AUDITS_KEY, [entry, ...mergeRecordsById(audits, loadJsonArray<LinenAuditRecord>(LINEN_AUDITS_KEY))]));
    // Hasil audit baru tidak boleh tersembunyi pencarian/rentang lama:
    // pencarian dibersihkan dan rentang diperluas mencakup tanggal audit ini.
    setAuditSearch('');
    auditExportRangeTouchedRef.current = true;
    setAuditExportFrom((prev) => (prev && prev < entry.tanggal ? prev : entry.tanggal));
    setAuditExportTo((prev) => (prev && prev > entry.tanggal ? prev : entry.tanggal));
    // Entri audit berikutnya mulai dari default: Hasil Sesuai, Tanggal hari ini.
    setAuditNama(''); setAuditLinenId(''); setAuditKeterangan(''); setAuditInspectorName(''); setAuditInspectorSig(''); setAuditOwnerName(''); setAuditOwnerSig('');
    setAuditHasil('Sesuai');
    setAuditTanggal(getTodayIso());
    setAuditNotice(`Hasil audit ${matchedAuditLinen.namaLinen} tersimpan.`);
    window.setTimeout(() => setAuditNotice(null), 3500);
  };

  const filteredLinens = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base =
      tab === 'hutang' ? hutangLinens : tab === 'retur' ? returLinens : effectiveLinens;
    return base.filter((x) => {
      if (ownershipFilter !== 'ALL' && x.kepemilikan !== ownershipFilter) return false;
      if (conditionFilter !== 'ALL' && x.kondisi !== conditionFilter) return false;
      if (!q) return true;
      return (
        x.namaLinen.toLowerCase().includes(q) ||
        x.spesifikasi.toLowerCase().includes(q) ||
        x.ukuran.toLowerCase().includes(q) ||
        x.kepemilikan.toLowerCase().includes(q) ||
        x.kondisi.toLowerCase().includes(q) ||
        x.status.toLowerCase().includes(q) ||
        x.senderName.toLowerCase().includes(q) ||
        x.receiverName.toLowerCase().includes(q)
      );
    });
  }, [effectiveLinens, hutangLinens, returLinens, tab, search, ownershipFilter, conditionFilter]);

  // Satu sumber untuk tabel, KPI, dan Export Excel audit: pencarian +
  // rentang tanggal yang sama (default bulan berjalan s/d hari ini),
  // terurut tanggal audit terbaru lalu waktu simpan terbaru. Dengan begitu
  // baris yang terlihat di tabel persis baris yang diekspor.
  const displayedAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    const from = auditExportFrom && auditExportTo && auditExportFrom > auditExportTo ? auditExportTo : auditExportFrom;
    const to = auditExportFrom && auditExportTo && auditExportFrom > auditExportTo ? auditExportFrom : auditExportTo;
    return audits
      .filter((a) => {
        const d = (a.tanggal || '').slice(0, 10);
        if ((from && d < from) || (to && d > to)) return false;
        if (!q) return true;
        return (
          a.namaLinen.toLowerCase().includes(q) ||
          a.spesifikasi.toLowerCase().includes(q) ||
          (a.ukuran || '').toLowerCase().includes(q) ||
          (a.kepemilikan || '').toLowerCase().includes(q) ||
          (a.inspectorName || '').toLowerCase().includes(q) ||
          (a.ownerName || '').toLowerCase().includes(q) ||
          (a.keterangan || '').toLowerCase().includes(q) ||
          (a.hasil || '').toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          String(b.tanggal || '').localeCompare(String(a.tanggal || '')) ||
          String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
      );
  }, [audits, auditSearch, auditExportFrom, auditExportTo]);

  const auditKpi = useMemo(() => {
    // Hasil audit paling mutakhir (tanggal audit terbaru, lalu simpan
    // terbaru) per record terdaftar yang unik, di dalam rentang/pencarian
    // yang sama dengan tabel & export. Persen Sesuai dihitung dari record
    // unik yang sudah diaudit pada periode itu, sehingga bisa mencapai
    // 100% bila semua hasil terakhir Sesuai — termasuk record bernama sama
    // yang masing-masing diaudit. Satuan KPI adalah record, bukan pcs.
    const latestByRecord = new Map<string, LinenAuditRecord>();
    for (const a of displayedAudits) {
      const k =
        a.linenId ||
        (a.kodeLinen || '').trim().toUpperCase() ||
        `${a.namaLinen}|${a.ukuran}|${a.spesifikasi}|${a.kepemilikan}`.toLowerCase();
      // displayedAudits sudah terurut terbaru dulu, jadi entri pertama
      // per record adalah hasil paling mutakhirnya.
      if (k && !latestByRecord.has(k)) latestByRecord.set(k, a);
    }
    let sesuai = 0;
    let tidakSesuai = 0;
    for (const a of latestByRecord.values()) {
      if (a.hasil === 'Tidak Sesuai') tidakSesuai += 1;
      else sesuai += 1;
    }
    const denom = sesuai + tidakSesuai;
    const pct = denom > 0 ? ((sesuai / denom) * 100).toFixed(1) : '0.0';
    return { sesuai, tidakSesuai, pct };
  }, [displayedAudits]);

  const linenExportColumns = [
    'Tanggal Penerimaan Linen',
    'Nama Linen',
    'Spesifikasi',
    'Ukuran',
    'Kepemilikan',
    'Kondisi',
    'Jumlah',
    'Hutang Tersisa',
    'Lantai',
    'Lokasi',
    'Status',
    'Yang Menyerahkan',
    'Yang Menerima',
  ];

  const linenExportRows = filteredLinens.map((x) => ({
    'Tanggal Penerimaan Linen': fmtDateDisplay(x.tanggalPermintaan),
    'Nama Linen': x.namaLinen,
    Spesifikasi: x.spesifikasi,
    Ukuran: x.ukuran,
    Kepemilikan: x.kepemilikan,
    Kondisi: x.kondisi,
    Jumlah: x.jumlah ?? '-',
    'Hutang Tersisa': linenDebtPcs(x),
    Lantai: x.lantai,
    Lokasi: x.lokasi,
    Status: x.status,
    'Yang Menyerahkan': x.senderName,
    'Yang Menerima': x.receiverName,
  }));

  const auditExportList = displayedAudits;
  const auditRangeFrom = auditExportFrom && auditExportTo && auditExportFrom > auditExportTo ? auditExportTo : auditExportFrom;
  const auditRangeTo = auditExportFrom && auditExportTo && auditExportFrom > auditExportTo ? auditExportFrom : auditExportTo;

  const handleExportAuditExcel = async () => {
    const { buildCorporateExcelReport } = await import('../../../utils/assetReportsExcel');
    const columns = [
      { header: 'Nama Linen', key: 'namaLinen', minWidth: 20, maxWidth: 32 },
      { header: 'Spesifikasi / Ukuran', key: 'spesUkuran', minWidth: 20, maxWidth: 32 },
      { header: 'Kepemilikan', key: 'kepemilikan', minWidth: 13, maxWidth: 18, align: 'center' as const },
      { header: 'Kondisi', key: 'kondisi', minWidth: 12, maxWidth: 16, align: 'center' as const },
      { header: 'Tgl Audit', key: 'tglAudit', minWidth: 13, maxWidth: 16, align: 'center' as const },
      { header: 'Hasil Audit', key: 'hasil', minWidth: 14, maxWidth: 18, align: 'center' as const, isAuditResult: true },
      { header: 'Keterangan', key: 'keterangan', minWidth: 24, maxWidth: 40 },
      { header: 'Petugas Inspeksi', key: 'inspectorName', minWidth: 18, maxWidth: 26 },
      { header: 'Tanda Tangan Petugas Inspeksi', key: 'inspectorSig', minWidth: 20, maxWidth: 26, align: 'center' as const },
      { header: 'Unit Linen Central', key: 'ownerName', minWidth: 18, maxWidth: 26 },
      { header: 'Tanda Tangan Unit Linen Central', key: 'ownerSig', minWidth: 20, maxWidth: 26, align: 'center' as const },
    ];
    await buildCorporateExcelReport({
      filenameBase: 'Hasil-Audit-Linen-GA',
      sheetName: 'Laporan Hasil Audit Linen',
      reportTitle: 'LAPORAN HASIL AUDIT LINEN - UNIT GA',
      periodLabel: `${fmtDateDisplay(auditRangeFrom)} s/d ${fmtDateDisplay(auditRangeTo)}`,
      generatedBy: userName,
      columns,
      rows: auditExportList.map((a) => ({
        namaLinen: a.namaLinen,
        spesUkuran: `${a.spesifikasi} / ${a.ukuran}`,
        kepemilikan: a.kepemilikan,
        kondisi: a.kondisi,
        tglAudit: fmtDateDisplay(a.tanggal),
        hasil: a.hasil,
        keterangan: a.keterangan || '-',
        inspectorName: a.inspectorName || '-',
        inspectorSig: a.inspectorSignature ? '' : '-',
        ownerName: a.ownerName || '-',
        ownerSig: a.ownerSignature ? '' : '-',
      })),
      rowImages: auditExportList.flatMap((a, rowIndex) => [
        ...(a.inspectorSignature
          ? [{ rowIndex, colIndex: columns.findIndex((c) => c.key === 'inspectorSig'), dataUrl: a.inspectorSignature }]
          : []),
        ...(a.ownerSignature
          ? [{ rowIndex, colIndex: columns.findIndex((c) => c.key === 'ownerSig'), dataUrl: a.ownerSignature }]
          : []),
      ]),
      totalLabel: 'TOTAL AUDIT',
      // Footer Excel sama persis dengan KPI layar: hasil terakhir per record
      // unik pada pencarian/periode yang sama (bukan hitungan semua baris).
      totalDetailText: `${auditKpi.sesuai + auditKpi.tidakSesuai} Record Terakhir (Sesuai: ${auditKpi.sesuai} | Tidak Sesuai: ${auditKpi.tidakSesuai}) dari ${auditExportList.length} Baris Audit`,
    });
  };

  const isRekapFiltered =
    tab !== 'all' || Boolean(search.trim()) || ownershipFilter !== 'ALL' || conditionFilter !== 'ALL';
  const rekapScopeLabel = isRekapFiltered ? 'Terfilter' : 'Semua';
  const tableHeading =
    tab === 'hutang'
      ? `Daftar Linen Hutang (${rekapScopeLabel}) (${filteredLinens.length} record)`
      : tab === 'retur'
        ? `Daftar Linen Retur (${rekapScopeLabel}) (${filteredLinens.length} record)`
        : `Daftar Seluruh Linen (${rekapScopeLabel}) (${filteredLinens.length} record)`;

  const detailRecord = detailTarget
    ? (effectiveLinens.find((l) => l.id === detailTarget.id) ?? detailTarget)
    : null;
  const detailMutations = detailRecord
    ? mutations
        .filter((m) => m.linenId === detailRecord.id)
        .sort(
          (a, b) =>
            String(b.tanggal || '').localeCompare(String(a.tanggal || '')) ||
            String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
        )
    : [];
  // Penanda record bernama/atribut sama pada daftar, agar baris duplikat
  // tetap bisa dibedakan (ordinal stabil mengikuti urutan data terdaftar).
  const duplicateOrdinal = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const item of effectiveLinens) {
      const key = [item.namaLinen, item.ukuran, item.spesifikasi, item.kepemilikan, item.kondisi]
        .join('|')
        .toLowerCase();
      groups.set(key, [...(groups.get(key) ?? []), item.id]);
    }
    const map = new Map<string, { index: number; total: number }>();
    for (const ids of groups.values()) {
      if (ids.length > 1) ids.forEach((id, index) => map.set(id, { index, total: ids.length }));
    }
    return map;
  }, [effectiveLinens]);

  return (
    <div className="space-y-5">
      {/* Header matching Aset Non Medis Unit GA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Linen Unit GA</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Inventarisasi linen, mutasi, linen hutang, linen retur, dan audit linen.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Linen
          </button>
          <button
            type="button"
            onClick={() => openMutasiModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Mutasi Linen
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Sub-Menu Pills */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setSubMenu('rekap')}
          className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer transition-colors ${
            subMenu === 'rekap'
              ? 'bg-blue-600 text-white'
              : 'border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-[#0B1528] text-slate-700 dark:text-slate-200'
          }`}
        >
          Rekap Linen
        </button>
        <button
          type="button"
          onClick={() => {
            if (!auditExportRangeTouchedRef.current) {
              setAuditExportFrom(getTodayIso().slice(0, 8) + '01');
              setAuditExportTo(getTodayIso());
            }
            if (!auditNama && !auditKeterangan) setAuditTanggal(getTodayIso());
            setSubMenu('audit');
          }}
          className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer transition-colors ${
            subMenu === 'audit'
              ? 'bg-blue-600 text-white'
              : 'border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-[#0B1528] text-slate-700 dark:text-slate-200'
          }`}
        >
          Audit Linen
        </button>
      </div>

      {subMenu === 'audit' ? (
        <div className="space-y-4">
          {/* Banner Header */}
          <div className="rounded-2xl overflow-hidden shadow-md border border-[#0A366C]/20">
            <div className="bg-[#0A366C] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="bg-white rounded-xl px-3 py-1.5 shadow-sm shrink-0">
                  <img
                    src={MAYAPADA_LOGO_URL}
                    alt="Mayapada Hospital Kuningan"
                    className="h-9 sm:h-10 w-auto object-contain"
                  />
                </div>
                <div>
                  <div className="text-[11px] font-bold tracking-[0.06em] uppercase text-white/85">
                    Mayapada Hospital Kuningan
                  </div>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight leading-tight">
                    Audit Linen
                  </h2>
                  <p className="text-xs text-white/80">
                    Linen Unit GA - Audit &amp; Inspeksi Lapangan
                  </p>
                </div>
              </div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <span className="w-5 h-5 rounded-full border border-white/60 flex items-center justify-center">
                  <UserRound className="w-3 h-3" />
                </span>
                <span>GA Operations</span>
              </div>
            </div>
            <div className="h-1.5 bg-[#00A859]" />
          </div>

          <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white tracking-tight px-0.5">
            Audit Linen - Unit GA
          </h3>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left Audit Form */}
            <form
              onSubmit={handleSaveAudit}
              className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nama Linen
                </label>
                <input
                  type="text"
                  required
                  list="linen-names-audit"
                  value={auditNama}
                  onChange={(e) => {
                    setAuditNama(e.target.value);
                    setAuditLinenId('');
                    setAuditError(null);
                  }}
                  placeholder="Ketik atau pilih nama linen..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <datalist id="linen-names-audit">
                  {auditNamaOptions.map((nama) => (
                    <option key={nama} value={nama} />
                  ))}
                </datalist>
              </div>

              {auditCandidates.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pilihan Linen Terdaftar (nama sama, {auditCandidates.length} record)
                  </label>
                  <select
                    required
                    value={auditLinenId}
                    onChange={(e) => { setAuditLinenId(e.target.value); setAuditError(null); }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="">Pilih salah satu linen terdaftar...</option>
                    {auditCandidates.map((item, idx) => (
                      <option key={item.id} value={item.id}>
                        {linenSelectorLabel(item, idx, auditCandidates.length)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(
                [
                  ['Spesifikasi', matchedAuditLinen?.spesifikasi ?? ''],
                  ['Ukuran', matchedAuditLinen?.ukuran ?? ''],
                  ['Kepemilikan', matchedAuditLinen?.kepemilikan ?? ''],
                ] as const
              ).map(([label, val]) => (
                <div key={label}>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {label}
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={val}
                    placeholder="Otomatis terisi dari Nama Linen"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 cursor-not-allowed"
                  />
                </div>
              ))}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tanggal Audit
                </label>
                <MayapadaDatePicker
                  required
                  value={auditTanggal}
                  onChange={setAuditTanggal}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Status Kesesuaian
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAuditHasil('Sesuai')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                      auditHasil === 'Sesuai'
                        ? 'bg-[#00A859] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    Sesuai
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuditHasil('Tidak Sesuai')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                      auditHasil === 'Tidak Sesuai'
                        ? 'bg-rose-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                    Tidak Sesuai
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Kondisi Linen
                </label>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  value={matchedAuditLinen?.kondisi ?? ''}
                  placeholder="Otomatis terisi dari linen terdaftar (autolock)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Keterangan Audit
                </label>
                <textarea required
                  rows={2}
                  value={auditKeterangan}
                  onChange={(e) => setAuditKeterangan(e.target.value)}
                  placeholder="Catatan hasil pemeriksaan fisik linen..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SignaturePad
                  label="Petugas Inspeksi"
                  value={auditInspectorSig}
                  onChange={setAuditInspectorSig}
                  nameValue={auditInspectorName}
                  onNameChange={setAuditInspectorName}
                  namePlaceholder="Nama petugas"
                  height={80}
                />
                <SignaturePad
                  label="Unit Linen Central"
                  value={auditOwnerSig}
                  onChange={setAuditOwnerSig}
                  nameValue={auditOwnerName}
                  onNameChange={setAuditOwnerName}
                  namePlaceholder="Nama penerima"
                  height={80}
                />
              </div>

              {auditError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] font-semibold text-rose-700">
                  {auditError}
                </div>
              )}
              {auditNotice && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] font-semibold text-emerald-700">
                  {auditNotice}
                </div>
              )}

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#0066B3] hover:bg-[#0A366C] text-white text-xs font-bold cursor-pointer"
              >
                Simpan Hasil Audit
              </button>
            </form>

            {/* Right KPIs + Audit History */}
            <div className="lg:col-span-8 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-sky-50 text-[#0066B3] flex items-center justify-center shrink-0">
                    <Database className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Total Linen:</div>
                    <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {totalSeluruhLinen.toLocaleString('id-ID')}{' '}
                      <span className="text-xs font-bold text-slate-500">pcs</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-[#00A859] flex items-center justify-center shrink-0">
                    <Check className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Sesuai (record terakhir):</div>
                    <div className="text-lg font-extrabold text-[#00A859] tabular-nums">
                      {auditKpi.sesuai.toLocaleString('id-ID')}{' '}
                      <span className="text-xs font-bold">record</span>{' '}
                      <span className="text-sm font-bold">({auditKpi.pct}%)</span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Periode {fmtDateDisplay(auditRangeFrom)} s/d {fmtDateDisplay(auditRangeTo)}
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Selisih/Tidak Sesuai (record terakhir):</div>
                    <div className="text-lg font-extrabold text-rose-600 tabular-nums">
                      {auditKpi.tidakSesuai.toLocaleString('id-ID')}{' '}
                      <span className="text-xs font-bold">record</span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Periode {fmtDateDisplay(auditRangeFrom)} s/d {fmtDateDisplay(auditRangeTo)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5">
                <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Daftar Hasil Audit Linen Terbaru ({displayedAudits.length} record)
                </h4>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[180px] max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Cari nama linen, spesifikasi, ukuran, kepemilikan, petugas..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1"><MayapadaDatePicker value={auditExportFrom} onChange={(val) => { auditExportRangeTouchedRef.current = true; setAuditExportFrom(val); }} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><span className="text-xs">-</span><MayapadaDatePicker value={auditExportTo} onChange={(val) => { auditExportRangeTouchedRef.current = true; setAuditExportTo(val); }} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
                  <button
                    type="button"
                    onClick={() => void handleExportAuditExcel()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[#00A859]" />
                    Export Excel
                  </button>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-[#0A366C] text-white">
                        <th className="px-3 py-2.5 font-semibold">Nama Linen</th>
                        <th className="px-3 py-2.5 font-semibold">Spesifikasi / Ukuran</th>
                        <th className="px-3 py-2.5 font-semibold">Kepemilikan</th>
                        <th className="px-3 py-2.5 font-semibold">Kondisi</th>
                        <th className="px-3 py-2.5 font-semibold">Tgl Audit</th>
                        <th className="px-3 py-2.5 font-semibold">Hasil</th>
                        <th className="px-3 py-2.5 font-semibold">Keterangan</th>
                        <th className="px-3 py-2.5 font-semibold">Petugas Inspeksi</th>
                        <th className="px-3 py-2.5 font-semibold">Unit Linen Central</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {displayedAudits.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                            Belum ada hasil audit linen pada pencarian/periode ini.
                          </td>
                        </tr>
                      ) : (
                        displayedAudits.map((row) => (
                          <tr key={row.id}>
                            <td className="px-3 py-2.5 font-medium">{row.namaLinen}</td>
                            <td className="px-3 py-2.5">
                              {row.spesifikasi} / {row.ukuran}
                            </td>
                            <td className="px-3 py-2.5">{row.kepemilikan}</td>
                            <td className="px-3 py-2.5">{row.kondisi}</td>
                            <td className="px-3 py-2.5 font-mono">{fmtDateDisplay(row.tanggal)}</td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                  row.hasil === 'Sesuai'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-rose-100 text-rose-700'
                                }`}
                              >
                                {row.hasil}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-slate-500">{row.keterangan || '-'}</td>
                            <td className="px-3 py-2.5">
                              {row.inspectorSignature && (
                                <img src={row.inspectorSignature} alt="TTD Petugas Inspeksi" className="h-10 w-auto object-contain bg-white rounded" />
                              )}
                              <div className="font-medium">{row.inspectorName || '-'}</div>
                            </td>
                            <td className="px-3 py-2.5">
                              {row.ownerSignature && (
                                <img src={row.ownerSignature} alt="TTD Unit Linen Central" className="h-10 w-auto object-contain bg-white rounded" />
                              )}
                              <div className="font-medium">{row.ownerName || '-'}</div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Strictly 3 Highlight Cards: Total Seluruh Linen, Linen Hutang, Linen Retur */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              {
                id: 'all' as const,
                label: 'Total Seluruh Linen',
                value: totalSeluruhLinen,
                sub: `${effectiveLinens.length} record · ${baikCount} pcs Baik · ${rusakCount} pcs Rusak`,
                color: 'text-[#0077B6] dark:text-sky-400',
              },
              {
                id: 'hutang' as const,
                label: 'Linen Hutang',
                value: hutangPcs,
                sub: `${hutangLinens.length} record · hutang tersisa wajib diretur`,
                color: 'text-amber-600 dark:text-amber-400',
              },
              {
                id: 'retur' as const,
                label: 'Linen Retur',
                value: returPcs,
                sub: `${returLinens.length} record · stok pcs hutang sudah lunas diretur`,
                color: 'text-emerald-600 dark:text-emerald-400',
              },
            ].map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => setTab(card.id)}
                aria-pressed={tab === card.id}
                className={`glass-raised rounded-2xl p-4 text-left cursor-pointer transition-all hover:brightness-[1.02] ${
                  tab === card.id ? 'ring-2 ring-blue-500 dark:ring-sky-400' : ''
                }`}
              >
                <div className="text-xs text-slate-500 dark:text-slate-400">{card.label}</div>
                <div className={`text-3xl font-bold font-mono tabular-nums mt-1 ${card.color}`}>
                  {card.value.toLocaleString('id-ID')}{' '}
                  <span className="text-sm font-bold">pcs</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {card.sub}
                </div>
              </button>
            ))}
          </div>

          {/* Table Header & Export Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">{tableHeading}</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Rekap-Linen-GA-${tab}-${rekapScopeLabel.toLowerCase()}`,
                    tableHeading,
                    linenExportColumns,
                    linenExportRows,
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToPdf(
                    `Rekap-Linen-GA-${tab}-${rekapScopeLabel.toLowerCase()}`,
                    tableHeading,
                    linenExportColumns,
                    linenExportRows,
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export PDF
              </button>
            </div>
          </div>

          {/* Search & Filter Row */}
          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, spesifikasi, ukuran, kepemilikan, kondisi, status, atau nama petugas..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <select
              aria-label="Filter Kepemilikan"
              value={ownershipFilter}
              onChange={(e) => setOwnershipFilter(e.target.value as 'ALL' | 'Vendor' | 'MHKN')}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="ALL">Semua Kepemilikan</option>
              <option value="Vendor">Vendor</option>
              <option value="MHKN">MHKN</option>
            </select>
            <select
              aria-label="Filter Kondisi"
              value={conditionFilter}
              onChange={(e) => setConditionFilter(e.target.value as 'ALL' | 'Baik' | 'Rusak')}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="ALL">Semua Kondisi</option>
              <option value="Baik">Baik</option>
              <option value="Rusak">Rusak</option>
            </select>
          </div>

          {/* Data Table */}
          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Tanggal Penerimaan Linen</th>
                    <th className="px-4 py-3 font-semibold">Nama Linen</th>
                    <th className="px-4 py-3 font-semibold">Spesifikasi</th>
                    <th className="px-4 py-3 font-semibold">Ukuran</th>
                    <th className="px-4 py-3 font-semibold">Kepemilikan</th>
                    <th className="px-4 py-3 font-semibold">Kondisi</th>
                    <th className="px-4 py-3 font-semibold">Jumlah</th>
                    <th className="px-4 py-3 font-semibold">Lantai / Lokasi</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLinens.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                        Belum ada data linen terdaftar.
                      </td>
                    </tr>
                  ) : (
                    filteredLinens.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-3 font-mono">
                          {fmtDateDisplay(item.tanggalPermintaan)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                          {item.namaLinen}
                          {duplicateOrdinal.has(item.id) && (
                            <div className="text-[11px] font-normal text-slate-500">
                              Pilihan {duplicateOrdinal.get(item.id)!.index + 1} dari {duplicateOrdinal.get(item.id)!.total} record sama · Terdaftar {fmtDateDisplay(item.tanggalPermintaan)} · {item.senderName} → {item.receiverName}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">{item.spesifikasi}</td>
                        <td className="px-4 py-3">{item.ukuran}</td>
                        <td className="px-4 py-3">{item.kepemilikan}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-semibold ${
                              item.kondisi === 'Baik' ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {item.kondisi}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {item.jumlah ?? '-'}
                          {linenDebtPcs(item) > 0 && (
                            <div className="text-[11px] font-semibold text-amber-600">Hutang tersisa {linenDebtPcs(item)} pcs</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {item.lantai} — {item.lokasi}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-semibold ${
                              item.status === 'Hutang'
                                ? 'text-amber-600'
                                : item.status === 'Retur'
                                  ? 'text-emerald-600'
                                  : 'text-blue-600'
                            }`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              title="Lihat Detail"
                              onClick={() => setDetailTarget(item)}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Mutasi Linen"
                              onClick={() => openMutasiModal(item)}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modal + Tambah Linen (exact requested layout) */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveLinen}
            className="w-full max-w-3xl rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Registrasi Linen
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Baris 1: Kiri Tanggal Penerimaan Linen, Tengah Nama Linen, Kanan Spesifikasi */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Tanggal Penerimaan Linen</label>
                <MayapadaDatePicker
                  required
                  value={tanggalPermintaan}
                  onChange={setTanggalPermintaan}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nama Linen</label>
                <input
                  type="text"
                  required
                  value={namaLinen}
                  onChange={(e) => setNamaLinen(e.target.value)}
                  placeholder="Masukkan nama linen"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Spesifikasi</label>
                <input
                  type="text"
                  required
                  value={spesifikasi}
                  onChange={(e) => setSpesifikasi(e.target.value)}
                  placeholder="Masukkan spesifikasi"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            {/* Baris 2: Kiri Kepemilikan, Tengah Ukuran, Kanan Kondisi */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Kepemilikan</label><select required value={kepemilikan} onChange={(e) => setKepemilikan(e.target.value as 'Vendor' | 'MHKN')} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="Vendor">Vendor</option><option value="MHKN">MHKN</option></select></div>
              <div><label className="block text-xs font-semibold mb-1">Ukuran</label><input type="text" required value={ukuran} onChange={(e) => setUkuran(e.target.value)} placeholder="Masukkan ukuran" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div><label className="block text-xs font-semibold mb-1">Kondisi</label><select required value={kondisi} onChange={(e) => setKondisi(e.target.value as 'Baik' | 'Rusak')} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="Baik">Baik</option><option value="Rusak">Rusak</option></select></div>
            </div>

            {/* Baris 3: Kiri Lantai (Basement autolock), Kanan Lokasi (Linen Central autolock) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Jumlah (pcs)</label><input type="number" required min={1} step={1} inputMode="numeric" value={jumlahLinen} onChange={(e)=>setJumlahLinen(e.target.value.replace(/[^0-9]/g,''))} placeholder="Masukkan jumlah" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold">Lantai</label>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500">
                    <Lock className="w-2.5 h-2.5" /> Auto-Lock
                  </span>
                </div>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  value="Basement"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-xs font-semibold cursor-not-allowed select-none"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold">Lokasi</label>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500">
                    <Lock className="w-2.5 h-2.5" /> Auto-Lock
                  </span>
                </div>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  value="Linen Central"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-xs font-semibold cursor-not-allowed select-none"
                />
              </div>
            </div>

            {/* Baris 4: Nama & Tanda Tangan yang menyerahkan (kiri) | Nama & Tanda Tangan yang menerima (kanan) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <SignaturePad
                label="Tanda Tangan yang menyerahkan"
                value={senderSignature}
                onChange={setSenderSignature}
                height={100}
                nameValue={senderName}
                onNameChange={setSenderName}
                namePlaceholder="Nama yang menyerahkan"
              />
              <SignaturePad
                label="Tanda Tangan yang menerima"
                value={receiverSignature}
                onChange={setReceiverSignature}
                height={100}
                nameValue={receiverName}
                onNameChange={setReceiverName}
                namePlaceholder="Nama yang menerima"
              />
            </div>

            {error && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                Simpan Linen
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal + Mutasi Linen */}
      {mutasiOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveMutasi}
            className="w-full max-w-3xl rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Mutasi Linen
              </h2>
              <button
                type="button"
                onClick={() => setMutasiOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3"><h3 className="text-xs font-bold">A. Rincian Linen</h3>
<div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label className="block text-xs font-semibold mb-1">Tanggal</label><MayapadaDatePicker required value={mutTanggal} onChange={setMutTanggal} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div><label className="block text-xs font-semibold mb-1">Jenis Mutasi</label><select value={mutJenis} onChange={(e)=>setMutJenis(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="Linen Hutang">Linen Hutang</option><option value="Linen Retur">Linen Retur</option><option value="Linen Serah Terima Harian">Linen Serah Terima Harian</option><option value="Peminjaman Linen">Peminjaman Linen</option></select></div></div>
<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
<div><label className="block text-xs font-semibold mb-1">Nama Linen</label><input type="text" required list="linen-names-mutasi" value={mutNama} onChange={(e)=>{setMutNama(e.target.value); setMutLinenId(''); setError(null);}} placeholder="Masukkan nama linen" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><datalist id="linen-names-mutasi">{mutNamaOptions.map((nama)=>(<option key={nama} value={nama} />))}</datalist></div>
<div><label className="block text-xs font-semibold mb-1">Ukuran</label><input type="text" required list="linen-ukuran-mutasi" value={mutUkuran} onChange={(e)=>{setMutUkuran(e.target.value); setMutLinenId(''); setError(null);}} placeholder="Masukkan ukuran" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><datalist id="linen-ukuran-mutasi">{mutUkuranOptions.map((ukuran)=>(<option key={ukuran} value={ukuran} />))}</datalist></div>
<div><label className="block text-xs font-semibold mb-1">Spesifikasi</label><input type="text" readOnly tabIndex={-1} value={matchedMutLinen?.spesifikasi ?? ''} placeholder="Otomatis dari Nama Linen dan Ukuran" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed" /></div>
</div>
{mutCandidates.length > 1 && (
<div><label className="block text-xs font-semibold mb-1">Pilihan Linen Terdaftar (Nama dan Ukuran sama, {mutCandidates.length} record)</label><select required value={mutLinenId} onChange={(e)=>{setMutLinenId(e.target.value); setError(null);}} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">Pilih salah satu linen terdaftar...</option>{mutCandidates.map((item,idx)=>(<option key={item.id} value={item.id}>{linenSelectorLabel(item, idx, mutCandidates.length)}</option>))}</select></div>
)}
<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
<div><label className="block text-xs font-semibold mb-1">Kepemilikan</label><input type="text" readOnly tabIndex={-1} value={matchedMutLinen?.kepemilikan ?? ''} placeholder="Otomatis dari Nama Linen dan Ukuran" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed" /></div>
<div><label className="block text-xs font-semibold mb-1">Kondisi</label><input type="text" readOnly tabIndex={-1} value={matchedMutLinen?.kondisi ?? ''} placeholder="Otomatis dari linen terdaftar" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed" /></div>
<div><label className="block text-xs font-semibold mb-1">Jumlah Mutasi (pcs)</label><input type="number" required min={1} step={1} inputMode="numeric" max={matchedMutLinen ? (isReturJenis(mutJenis) ? linenDebtPcs(matchedMutLinen) : isHutangJenis(mutJenis) ? matchedMutLinen.jumlah : undefined) : undefined} value={mutJumlah} onChange={(e)=>setMutJumlah(e.target.value.replace(/[^0-9]/g,''))} placeholder="Masukkan jumlah" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />{matchedMutLinen && (<div className="text-[11px] text-slate-500 mt-1">Stok tersedia {matchedMutLinen.jumlah ?? '-'} pcs · Hutang tersisa {linenDebtPcs(matchedMutLinen)} pcs{isReturJenis(mutJenis) ? ` · Retur maksimal ${linenDebtPcs(matchedMutLinen)} pcs` : ''}</div>)}</div>
<div><label className="block text-xs font-semibold mb-1">Keterangan</label><input type="text" required value={mutKeterangan} onChange={(e)=>setMutKeterangan(e.target.value)} placeholder="Masukkan keterangan" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
</div></div>
<div className="space-y-3"><h3 className="text-xs font-bold">B. Pihak Serah - Terima</h3><div className="grid grid-cols-1 md:grid-cols-2 gap-3"><div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2"><div className="text-xs font-bold text-center">Pihak Yang Menyerahkan</div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Nama</label><input type="text" required value={mutSenderName} onChange={(e)=>setMutSenderName(e.target.value)} placeholder="Masukkan nama" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">NIK/NIP</label><input type="text" value={mutSenderNik} onChange={(e)=>setMutSenderNik(e.target.value)} placeholder="Masukkan NIK/NIP" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Jabatan</label><input type="text" value={mutSenderJabatan} onChange={(e)=>setMutSenderJabatan(e.target.value)} placeholder="Masukkan jabatan" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Lantai</label><input type="text" readOnly value="Basement" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed" /></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Unit</label><input type="text" readOnly value="Central Linen" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed" /></div></div><div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2"><div className="text-xs font-bold text-center">Pihak Yang Menerima</div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Nama</label><input type="text" required value={mutReceiverName} onChange={(e)=>setMutReceiverName(e.target.value)} placeholder="Masukkan nama" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">NIK/NIP</label><input type="text" value={mutReceiverNik} onChange={(e)=>setMutReceiverNik(e.target.value)} placeholder="Masukkan NIK/NIP" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Jabatan</label><input type="text" value={mutReceiverJabatan} onChange={(e)=>setMutReceiverJabatan(e.target.value)} placeholder="Masukkan jabatan" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Lantai</label><select value={mutReceiverLantai} onChange={(e)=>{const nextLantai=e.target.value;setMutReceiverLantai(nextLantai);const allowedUnits=LINEN_RECEIVER_FLOOR_UNITS[nextLantai]??[];setMutReceiverUnit(allowedUnits[0]??'');}} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">{LINEN_RECEIVER_FLOORS.map((floor)=>(<option key={floor} value={floor}>{floor}</option>))}</select></div><div className="grid grid-cols-[72px_1fr] items-center gap-2"><label className="text-xs font-semibold">Unit</label><select value={mutReceiverUnit} onChange={(e)=>setMutReceiverUnit(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">{(LINEN_RECEIVER_FLOOR_UNITS[mutReceiverLantai]??[]).map((unit)=>(<option key={unit} value={unit}>{unit}</option>))}</select></div></div></div></div>

            <div className="space-y-2"><h3 className="text-xs font-bold">C. Tanda Tangan</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <SignaturePad label="Yang Menyerahkan" value={mutSenderSig} onChange={setMutSenderSig} height={96} nameValue={mutSenderName} onNameChange={setMutSenderName} namePlaceholder="Nama yang menyerahkan linen" />
              <SignaturePad label="Yang Menerima" value={mutReceiverSig} onChange={setMutReceiverSig} height={96} nameValue={mutReceiverName} onNameChange={setMutReceiverName} namePlaceholder="Nama yang menerima linen" />
              <SignaturePad label="Mengetahui" value={mutApproverSig} onChange={setMutApproverSig} height={96} nameValue={mutApproverName} onNameChange={setMutApproverName} namePlaceholder="Nama GA/Atasan/Central Linen" />
            </div></div>

            {error && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMutasiOpen(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                Simpan Mutasi Linen
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detail Modal */}
      {detailRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => setDetailTarget(null)}
        >
          <div
            className="w-full max-w-2xl rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Detail Linen — {detailRecord.namaLinen} ({detailRecord.ukuran}) · Terdaftar {fmtDateDisplay(detailRecord.tanggalPermintaan)}
              </h2>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 p-3">
              <div><div className="text-slate-500">Tanggal Penerimaan Linen</div><div className="font-semibold">{fmtDateDisplay(detailRecord.tanggalPermintaan)}</div></div>
              <div><div className="text-slate-500">Spesifikasi</div><div className="font-semibold">{detailRecord.spesifikasi}</div></div>
              <div><div className="text-slate-500">Ukuran</div><div className="font-semibold">{detailRecord.ukuran}</div></div>
              <div><div className="text-slate-500">Kepemilikan</div><div className="font-semibold">{detailRecord.kepemilikan}</div></div>
              <div><div className="text-slate-500">Kondisi</div><div className="font-semibold">{detailRecord.kondisi}</div></div>
              <div><div className="text-slate-500">Jumlah (stok tersedia)</div><div className="font-semibold">{detailRecord.jumlah ?? '-'}</div></div>
              <div><div className="text-slate-500">Hutang Tersisa</div><div className="font-semibold">{linenDebtPcs(detailRecord)} pcs</div></div>
              <div><div className="text-slate-500">Jumlah Awal Registrasi</div><div className="font-semibold">{detailRecord.jumlahAwal ?? '-'}</div></div>
              <div><div className="text-slate-500">Lantai / Lokasi</div><div className="font-semibold">{detailRecord.lantai} — {detailRecord.lokasi}</div></div>
              <div><div className="text-slate-500">Status</div><div className="font-semibold">{detailRecord.status}</div></div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 text-center">
                <div className="font-semibold mb-1">Yang Menyerahkan</div>
                {detailRecord.senderSignature && (
                  <img
                    src={detailRecord.senderSignature}
                    alt="TTD Menyerahkan"
                    className="h-16 mx-auto object-contain bg-white rounded"
                  />
                )}
                <div className="mt-1 font-medium">{detailRecord.senderName}</div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 text-center">
                <div className="font-semibold mb-1">Yang Menerima</div>
                {detailRecord.receiverSignature && (
                  <img
                    src={detailRecord.receiverSignature}
                    alt="TTD Menerima"
                    className="h-16 mx-auto object-contain bg-white rounded"
                  />
                )}
                <div className="mt-1 font-medium">{detailRecord.receiverName}</div>
              </div>
            </div>

            {detailMutations.length > 0 && (
              <div className="space-y-2">
                <div className="font-bold text-slate-900 dark:text-white">Riwayat Mutasi Linen</div>
                <div className="space-y-2">
                  {detailMutations.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className={`font-bold ${m.jenisMutasi.includes('Hutang') ? 'text-amber-600' : m.jenisMutasi.includes('Retur') ? 'text-emerald-600' : 'text-blue-600'}`}>
                            {m.jenisMutasi}
                          </span>{' '}
                          · {m.jumlah} pcs · {m.receiverUnit || m.unitTujuan || '-'}
                          <div className="text-[11px] text-slate-500">{m.keterangan || '-'}</div>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 shrink-0">
                          {fmtDateDisplay(m.tanggal)}
                        </div>
                      </div>
                      {/* Data pihak serah-terima yang tersimpan, dibaca kembali */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {([
                          ['Pihak Yang Menyerahkan', m.senderName, m.senderNik, m.senderJabatan, m.senderLantai, m.senderUnit, m.senderSignature],
                          ['Pihak Yang Menerima', m.receiverName, m.receiverNik, m.receiverJabatan, m.receiverLantai, m.receiverUnit || m.unitTujuan, m.receiverSignature],
                          ['Mengetahui', m.approverName, undefined, undefined, undefined, undefined, m.approverSignature],
                        ] as const).map(([label, nama, nik, jabatan, lantai, unit, sig]) => (
                          <div key={label} className="rounded-lg bg-slate-50 dark:bg-slate-900 px-2.5 py-2">
                            <div className="font-semibold text-slate-500">{label}</div>
                            <div className="font-semibold">{nama || '-'}</div>
                            {(nik || jabatan || lantai || unit) && (
                              <div className="text-[11px] text-slate-500">
                                {[nik ? `NIK/NIP ${nik}` : '', jabatan || '', lantai || '', unit || '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                            {sig && (
                              <img src={sig} alt={`TTD ${label}`} className="h-12 mt-1 object-contain bg-white rounded" />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
