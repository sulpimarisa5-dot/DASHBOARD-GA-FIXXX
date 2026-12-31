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
import { useEffect, useMemo, useState } from 'react';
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
  lokasi: string;
  status: 'Tersedia' | 'Hutang' | 'Retur';
  senderName: string;
  senderSignature: string;
  receiverName: string;
  receiverSignature: string;
  createdAt: string;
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
}

export interface LinenAuditRecord {
  id: string;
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
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
  const [mutKodeLinen, setMutKodeLinen] = useState('');
  const [mutJenis, setMutJenis] = useState('Linen Hutang');
  const [mutNama, setMutNama] = useState(''); const [mutUkuran, setMutUkuran] = useState(''); const [mutSpesifikasi, setMutSpesifikasi] = useState(''); const [mutKepemilikan, setMutKepemilikan] = useState(''); const [mutKondisi, setMutKondisi] = useState('');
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
  const [auditKode, setAuditKode] = useState('');
  const [auditTanggal, setAuditTanggal] = useState(() => getTodayIso());
  const [auditHasil, setAuditHasil] = useState<'Sesuai' | 'Tidak Sesuai'>('Sesuai');
  const [auditKondisi, setAuditKondisi] = useState<'Baik' | 'Rusak'>('Baik');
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

  useEffect(() => {
    const syncAll = () => {
      setLinens(loadJsonArray(LINEN_STORAGE_KEY));
      setMutations(loadJsonArray(LINEN_MUTATIONS_KEY));
      setAudits(loadJsonArray(LINEN_AUDITS_KEY));
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LINEN_STORAGE_KEY) setLinens(loadJsonArray(LINEN_STORAGE_KEY));
      if (e.key === LINEN_MUTATIONS_KEY) setMutations(loadJsonArray(LINEN_MUTATIONS_KEY));
      if (e.key === LINEN_AUDITS_KEY) setAudits(loadJsonArray(LINEN_AUDITS_KEY));
    };
    const onKvUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ keys?: string[] }>).detail;
      const keys = detail?.keys ?? [];
      if (keys.length === 0 || keys.includes(LINEN_STORAGE_KEY)) {
        setLinens(loadJsonArray(LINEN_STORAGE_KEY));
      }
      if (keys.length === 0 || keys.includes(LINEN_MUTATIONS_KEY)) {
        setMutations(loadJsonArray(LINEN_MUTATIONS_KEY));
      }
      if (keys.length === 0 || keys.includes(LINEN_AUDITS_KEY)) {
        setAudits(loadJsonArray(LINEN_AUDITS_KEY));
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

  const linenByCode = useMemo(() => {
    const map = new Map<string, LinenItemRecord>();
    for (const item of linens) {
      map.set(item.kodeLinen.trim().toUpperCase(), item);
    }
    return map;
  }, [linens]);

  const matchedMutLinen = useMemo(
    () => (mutKodeLinen.trim() ? linenByCode.get(mutKodeLinen.trim().toUpperCase()) : undefined),
    [mutKodeLinen, linenByCode],
  );

  const matchedAuditLinen = useMemo(
    () => (auditKode.trim() ? linenByCode.get(auditKode.trim().toUpperCase()) : undefined),
    [auditKode, linenByCode],
  );

  // Highlight counts (ONLY 3 cards)
  const totalSeluruhLinen = linens.length;
  const baikCount = linens.filter((x) => x.kondisi === 'Baik').length;
  const rusakCount = linens.filter((x) => x.kondisi === 'Rusak').length;
  const hutangLinens = linens.filter((x) => x.status === 'Hutang');
  const returLinens = linens.filter((x) => x.status === 'Retur');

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

  const openMutasiModal = (prefillCode = '') => {
    setError(null);
    setMutKodeLinen(prefillCode);
    setMutJenis('Linen Hutang'); setMutNama(''); setMutUkuran(''); setMutSpesifikasi(''); setMutKepemilikan(''); setMutKondisi(''); setMutSenderNik(''); setMutSenderJabatan(''); setMutReceiverNik(''); setMutReceiverJabatan(''); setMutReceiverLantai('Basement'); setMutReceiverUnit('Central');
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
    if (!tanggalPermintaan || !namaLinen.trim() || !spesifikasi.trim() || !ukuran.trim() || !kepemilikan || !kondisi || !(Number(jumlahLinen)>0)) {
      setError('Semua kolom Registrasi Linen wajib terisi, termasuk Jumlah.');
      return;
    }
    if (!senderName.trim() || !senderSignature || !receiverName.trim() || !receiverSignature) {
      setError('Nama dan Tanda Tangan yang menyerahkan serta yang menerima wajib dilengkapi.');
      return;
    }
    const nextNum = linens.length + 1;
    const kodeLinen = `LIN-${String(nextNum).padStart(3, '0')}`;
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
      jumlah: Number(jumlahLinen),
      lokasi: 'Linen Central',
      status: 'Tersedia',
      senderName: senderName.trim(),
      senderSignature,
      receiverName: receiverName.trim(),
      receiverSignature,
      createdAt: new Date().toISOString(),
    };
    const next = [newRecord, ...linens];
    setLinens(next);
    saveJsonArray(LINEN_STORAGE_KEY, next);
    setCreateOpen(false);
    setJumlahLinen(''); setNamaLinen(''); setSpesifikasi(''); setUkuran(''); setSenderName(''); setSenderSignature(''); setReceiverName(''); setReceiverSignature('');
    setTab('all');
  };

  const handleSaveMutasi = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const target = matchedMutLinen || linens.find((l)=>l.namaLinen.trim().toLowerCase()===mutNama.trim().toLowerCase());
    const qty = Math.max(1, Number(mutJumlah) || 1);
    if (!mutTanggal || !mutNama.trim() || !mutKeterangan.trim()) {
      setError('Tanggal, Nama Linen, dan Keterangan wajib terisi.');
      return;
    }
    if (!mutSenderName.trim() || !mutSenderSig || !mutReceiverName.trim() || !mutReceiverSig) {
      setError('Nama dan Tanda Tangan yang menyerahkan serta yang menerima wajib dilengkapi.');
      return;
    }
    const newMut: LinenMutationRecord = {
      id: `linmut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      linenId: target?.id || '',
      kodeLinen: target?.kodeLinen || mutKodeLinen,
      namaLinen: mutNama.trim(), ukuran: mutUkuran, spesifikasi: mutSpesifikasi, kepemilikan: mutKepemilikan, kondisi: mutKondisi, senderNik: mutSenderNik, senderJabatan: mutSenderJabatan, senderLantai: 'Basement', senderUnit: 'Central Linen', receiverNik: mutReceiverNik, receiverJabatan: mutReceiverJabatan, receiverLantai: mutReceiverLantai, receiverUnit: mutReceiverUnit,
      jenisMutasi: mutJenis,
      tanggal: mutTanggal,
      jumlah: qty,
      unitTujuan: mutReceiverUnit,
      keterangan: mutKeterangan.trim(),
      senderName: mutSenderName.trim(),
      senderSignature: mutSenderSig,
      receiverName: mutReceiverName.trim(),
      receiverSignature: mutReceiverSig, approverName: mutApproverName, approverSignature: mutApproverSig,
      createdAt: new Date().toISOString(),
    };
    const nextMutations = [newMut, ...mutations];
    setMutations(nextMutations);
    saveJsonArray(LINEN_MUTATIONS_KEY, nextMutations);

    const nextLinens: LinenItemRecord[] = linens.map((item) =>
      target && item.id === target.id
        ? { ...item, status: (mutJenis.includes('Retur') ? 'Retur' : 'Hutang') as LinenItemRecord['status'] }
        : item,
    );
    setLinens(nextLinens);
    saveJsonArray(LINEN_STORAGE_KEY, nextLinens);

    setMutasiOpen(false);
    setTab(mutJenis.includes('Retur') ? 'retur' : 'hutang');
  };

  const handleSaveAudit = (e: React.FormEvent) => {
    e.preventDefault();
    setAuditError(null);
    setAuditNotice(null);
    if (!matchedAuditLinen) {
      setAuditError('Kode Linen tidak ditemukan pada daftar Linen terdaftar.');
      return;
    }
    if (!auditTanggal || !auditKeterangan.trim() || !auditInspectorName.trim() || !auditInspectorSig || !auditOwnerName.trim() || !auditOwnerSig) { setAuditError('Semua kolom Audit Linen - Unit GA wajib terisi, termasuk Keterangan, nama, dan tanda tangan.'); return; }
    const entry: LinenAuditRecord = {
      id: `linaud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kodeLinen: matchedAuditLinen.kodeLinen,
      namaLinen: matchedAuditLinen.namaLinen,
      spesifikasi: matchedAuditLinen.spesifikasi,
      ukuran: matchedAuditLinen.ukuran,
      kepemilikan: matchedAuditLinen.kepemilikan,
      tanggal: auditTanggal,
      hasil: auditHasil,
      kondisi: auditKondisi,
      keterangan: auditKeterangan.trim(),
      inspectorName: auditInspectorName.trim(),
      inspectorSignature: auditInspectorSig,
      ownerName: auditOwnerName.trim(),
      ownerSignature: auditOwnerSig,
      createdAt: new Date().toISOString(),
    };
    const next = [entry, ...audits];
    setAudits(next);
    saveJsonArray(LINEN_AUDITS_KEY, next);
    setAuditKode(''); setAuditKeterangan(''); setAuditInspectorName(''); setAuditInspectorSig(''); setAuditOwnerName(''); setAuditOwnerSig('');
    setAuditKondisi('Baik');
    setAuditNotice(`Hasil audit ${matchedAuditLinen.kodeLinen} tersimpan.`);
    window.setTimeout(() => setAuditNotice(null), 3500);
  };

  const filteredLinens = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base =
      tab === 'hutang' ? hutangLinens : tab === 'retur' ? returLinens : linens;
    return base.filter((x) => {
      if (ownershipFilter !== 'ALL' && x.kepemilikan !== ownershipFilter) return false;
      if (conditionFilter !== 'ALL' && x.kondisi !== conditionFilter) return false;
      if (!q) return true;
      return (
        x.kodeLinen.toLowerCase().includes(q) ||
        x.namaLinen.toLowerCase().includes(q) ||
        x.spesifikasi.toLowerCase().includes(q) ||
        x.ukuran.toLowerCase().includes(q) ||
        x.kepemilikan.toLowerCase().includes(q) ||
        x.senderName.toLowerCase().includes(q) ||
        x.receiverName.toLowerCase().includes(q)
      );
    });
  }, [linens, hutangLinens, returLinens, tab, search, ownershipFilter, conditionFilter]);

  const auditKpi = useMemo(() => {
    const latestByCode = new Map<string, LinenAuditRecord>();
    for (const a of audits) {
      const k = a.kodeLinen.trim().toUpperCase();
      if (k && !latestByCode.has(k)) latestByCode.set(k, a);
    }
    let sesuai = 0;
    let tidakSesuai = 0;
    for (const a of latestByCode.values()) {
      if (a.hasil === 'Tidak Sesuai') tidakSesuai += 1;
      else sesuai += 1;
    }
    const denom = totalSeluruhLinen > 0 ? totalSeluruhLinen : sesuai + tidakSesuai;
    const pct = denom > 0 ? ((sesuai / denom) * 100).toFixed(1) : '0.0';
    return { sesuai, tidakSesuai, pct };
  }, [audits, totalSeluruhLinen]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return audits.filter((a) => {
      if (!q) return true;
      return (
        a.kodeLinen.toLowerCase().includes(q) ||
        a.namaLinen.toLowerCase().includes(q) ||
        a.spesifikasi.toLowerCase().includes(q) ||
        (a.keterangan || '').toLowerCase().includes(q)
      );
    });
  }, [audits, auditSearch, auditExportFrom, auditExportTo]);

  const linenExportColumns = [
    'Tanggal Penerimaan Linen',
    'Nama Linen',
    'Spesifikasi',
    'Ukuran',
    'Kepemilikan',
    'Kondisi',
    'Jumlah',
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
    Lantai: x.lantai,
    Lokasi: x.lokasi,
    Status: x.status,
    'Yang Menyerahkan': x.senderName,
    'Yang Menerima': x.receiverName,
  }));

  const auditExportColumns = [
    'Kode Linen',
    'Nama Linen',
    'Spesifikasi / Ukuran',
    'Kepemilikan',
    'Kondisi',
    'Tgl Audit',
    'Hasil Audit',
    'Keterangan',
  ];

  const auditExportRows = filteredAudits.filter((a)=>{const d=(a.tanggal||'').slice(0,10); return (!auditExportFrom||d>=auditExportFrom)&&(!auditExportTo||d<=auditExportTo);}).map((a) => ({
    'Kode Linen': a.kodeLinen,
    'Nama Linen': a.namaLinen,
    'Spesifikasi / Ukuran': `${a.spesifikasi} / ${a.ukuran}`,
    Kepemilikan: a.kepemilikan,
    Kondisi: a.kondisi,
    'Tgl Audit': fmtDateDisplay(a.tanggal),
    'Hasil Audit': a.hasil,
    Keterangan: a.keterangan || '-',
  }));

  const tableHeading =
    tab === 'hutang'
      ? `Daftar Linen Hutang (${filteredLinens.length})`
      : tab === 'retur'
        ? `Daftar Linen Retur (${filteredLinens.length})`
        : `Daftar Seluruh Linen (${filteredLinens.length})`;

  const detailMutations = detailTarget
    ? mutations.filter((m) => m.linenId === detailTarget.id)
    : [];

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
            onClick={() => openMutasiModal('')}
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
          onClick={() => setSubMenu('audit')}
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
                  Kode Linen
                </label>
                <input
                  type="text"
                  required
                  list="linen-codes-audit"
                  value={auditKode}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAuditKode(val);
                    setAuditError(null);
                    const found = linenByCode.get(val.trim().toUpperCase());
                    if (found) setAuditKondisi(found.kondisi);
                  }}
                  placeholder="Ketik atau pilih kode linen..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <datalist id="linen-codes-audit">
                  {linens.map((l) => (
                    <option key={l.id} value={l.kodeLinen}>
                      {l.namaLinen}
                    </option>
                  ))}
                </datalist>
              </div>

              {(
                [
                  ['Nama Linen', matchedAuditLinen?.namaLinen ?? ''],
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
                    placeholder="Otomatis terisi dari Kode Linen"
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
                <select
                  value={auditKondisi}
                  onChange={(e) => setAuditKondisi(e.target.value as 'Baik' | 'Rusak')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="Baik">Baik</option>
                  <option value="Rusak">Rusak</option>
                </select>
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
                      {totalSeluruhLinen.toLocaleString('id-ID')}
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-[#00A859] flex items-center justify-center shrink-0">
                    <Check className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Sesuai:</div>
                    <div className="text-lg font-extrabold text-[#00A859] tabular-nums">
                      {auditKpi.sesuai.toLocaleString('id-ID')}{' '}
                      <span className="text-sm font-bold">({auditKpi.pct}%)</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">Selisih/Tidak Sesuai:</div>
                    <div className="text-lg font-extrabold text-rose-600 tabular-nums">
                      {auditKpi.tidakSesuai.toLocaleString('id-ID')} Unit
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5">
                <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Daftar Hasil Audit Linen Terbaru
                </h4>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[180px] max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Cari Kode/Nama Linen..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1"><MayapadaDatePicker value={auditExportFrom} onChange={setAuditExportFrom} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><span className="text-xs">-</span><MayapadaDatePicker value={auditExportTo} onChange={setAuditExportTo} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToExcel(
                        'Hasil-Audit-Linen-GA',
                        'Laporan Hasil Audit Linen - Unit GA',
                        auditExportColumns,
                        auditExportRows,
                        { generatedBy: userName, periodLabel: `${auditExportFrom} s/d ${auditExportTo}` },
                      )
                    }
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
                        <th className="px-3 py-2.5 font-semibold">Kode Linen</th>
                        <th className="px-3 py-2.5 font-semibold">Nama Linen</th>
                        <th className="px-3 py-2.5 font-semibold">Spesifikasi / Ukuran</th>
                        <th className="px-3 py-2.5 font-semibold">Kepemilikan</th>
                        <th className="px-3 py-2.5 font-semibold">Kondisi</th>
                        <th className="px-3 py-2.5 font-semibold">Tgl Audit</th>
                        <th className="px-3 py-2.5 font-semibold">Hasil</th>
                        <th className="px-3 py-2.5 font-semibold">Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredAudits.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                            Belum ada hasil audit linen tersimpan.
                          </td>
                        </tr>
                      ) : (
                        filteredAudits.map((row) => (
                          <tr key={row.id}>
                            <td className="px-3 py-2.5 font-mono font-semibold">{row.kodeLinen}</td>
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
                sub: `${baikCount} Baik · ${rusakCount} Rusak`,
                color: 'text-[#0077B6] dark:text-sky-400',
              },
              {
                id: 'hutang' as const,
                label: 'Linen Hutang',
                value: hutangLinens.length,
                sub: 'Klik untuk melihat linen hutang',
                color: 'text-amber-600 dark:text-amber-400',
              },
              {
                id: 'retur' as const,
                label: 'Linen Retur',
                value: returLinens.length,
                sub: 'Klik untuk melihat linen retur',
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
                  {card.value}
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
                    `Rekap-Linen-GA-${tab}`,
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
                    `Rekap-Linen-GA-${tab}`,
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
                placeholder="Cari kode linen, nama, spesifikasi, ukuran, atau nama petugas..."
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
                        <td className="px-4 py-3">{item.jumlah ?? '-'}</td>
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
                              onClick={() => openMutasiModal(item.kodeLinen)}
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
              <div><label className="block text-xs font-semibold mb-1">Jumlah</label><input type="number" required min={1} value={jumlahLinen} onChange={(e)=>setJumlahLinen(e.target.value)} placeholder="Masukkan jumlah" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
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
<div className="grid grid-cols-1 sm:grid-cols-3 gap-3"><div><label className="block text-xs font-semibold mb-1">Nama Linen</label><input type="text" required list="linen-names-mutasi" value={mutNama} onChange={(e)=>{setMutNama(e.target.value); const m=linens.find((l)=>l.namaLinen.trim().toLowerCase()===e.target.value.trim().toLowerCase() && l.ukuran.trim().toLowerCase()===mutUkuran.trim().toLowerCase()); if(m){setMutKodeLinen(m.kodeLinen); setMutSpesifikasi(m.spesifikasi); setMutKepemilikan(m.kepemilikan);}else{setMutKodeLinen(''); setMutSpesifikasi(''); setMutKepemilikan('');}}} placeholder="Masukkan nama linen" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><datalist id="linen-names-mutasi">{linens.map((l)=>(<option key={l.id} value={l.namaLinen} />))}</datalist></div><div><label className="block text-xs font-semibold mb-1">Ukuran</label><input type="text" list="linen-ukuran-mutasi" value={mutUkuran} onChange={(e)=>{setMutUkuran(e.target.value); const m=linens.find((l)=>l.namaLinen.trim().toLowerCase()===mutNama.trim().toLowerCase() && l.ukuran.trim().toLowerCase()===e.target.value.trim().toLowerCase()); if(m){setMutKodeLinen(m.kodeLinen); setMutSpesifikasi(m.spesifikasi); setMutKepemilikan(m.kepemilikan);}else{setMutKodeLinen(''); setMutSpesifikasi(''); setMutKepemilikan('');}}} placeholder="Masukkan ukuran" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div><label className="block text-xs font-semibold mb-1">Spesifikasi</label><input type="text" readOnly={Boolean(mutSpesifikasi && mutKepemilikan)} value={mutSpesifikasi} onChange={(e)=>setMutSpesifikasi(e.target.value)} placeholder="Otomatis dari Nama Linen dan Ukuran" className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs ${mutSpesifikasi && mutKepemilikan ? "bg-slate-100 dark:bg-slate-800 cursor-not-allowed" : "bg-white dark:bg-slate-900"}`} /></div></div>
<div className="grid grid-cols-1 sm:grid-cols-3 gap-3"><div><label className="block text-xs font-semibold mb-1">Kepemilikan</label><input type="text" readOnly={Boolean(mutSpesifikasi && mutKepemilikan)} value={mutKepemilikan} onChange={(e)=>setMutKepemilikan(e.target.value)} placeholder="Otomatis dari Nama Linen dan Ukuran" className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs ${mutSpesifikasi && mutKepemilikan ? "bg-slate-100 dark:bg-slate-800 cursor-not-allowed" : "bg-white dark:bg-slate-900"}`} /></div><div><label className="block text-xs font-semibold mb-1">Kondisi</label><input type="text" value={mutKondisi} onChange={(e)=>setMutKondisi(e.target.value)} placeholder="Masukkan kondisi" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div><label className="block text-xs font-semibold mb-1">Keterangan</label><input type="text" required value={mutKeterangan} onChange={(e)=>setMutKeterangan(e.target.value)} placeholder="Masukkan keterangan" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div></div></div>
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
      {detailTarget && (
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
                Detail Linen {detailTarget.kodeLinen} — {detailTarget.namaLinen}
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
              <div><div className="text-slate-500">Tanggal Penerimaan Linen</div><div className="font-semibold">{fmtDateDisplay(detailTarget.tanggalPermintaan)}</div></div>
              <div><div className="text-slate-500">Spesifikasi</div><div className="font-semibold">{detailTarget.spesifikasi}</div></div>
              <div><div className="text-slate-500">Ukuran</div><div className="font-semibold">{detailTarget.ukuran}</div></div>
              <div><div className="text-slate-500">Kepemilikan</div><div className="font-semibold">{detailTarget.kepemilikan}</div></div>
              <div><div className="text-slate-500">Kondisi</div><div className="font-semibold">{detailTarget.kondisi}</div></div>
              <div><div className="text-slate-500">Jumlah</div><div className="font-semibold">{detailTarget.jumlah ?? '-'}</div></div>
              <div><div className="text-slate-500">Lantai / Lokasi</div><div className="font-semibold">{detailTarget.lantai} — {detailTarget.lokasi}</div></div>
              <div><div className="text-slate-500">Status</div><div className="font-semibold">{detailTarget.status}</div></div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 text-center">
                <div className="font-semibold mb-1">Yang Menyerahkan</div>
                {detailTarget.senderSignature && (
                  <img
                    src={detailTarget.senderSignature}
                    alt="TTD Menyerahkan"
                    className="h-16 mx-auto object-contain bg-white rounded"
                  />
                )}
                <div className="mt-1 font-medium">{detailTarget.senderName}</div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 text-center">
                <div className="font-semibold mb-1">Yang Menerima</div>
                {detailTarget.receiverSignature && (
                  <img
                    src={detailTarget.receiverSignature}
                    alt="TTD Menerima"
                    className="h-16 mx-auto object-contain bg-white rounded"
                  />
                )}
                <div className="mt-1 font-medium">{detailTarget.receiverName}</div>
              </div>
            </div>

            {detailMutations.length > 0 && (
              <div className="space-y-2">
                <div className="font-bold text-slate-900 dark:text-white">Riwayat Mutasi Linen</div>
                <div className="space-y-1.5">
                  {detailMutations.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div>
                        <span className={`font-bold ${m.jenisMutasi === 'Hutang' ? 'text-amber-600' : 'text-emerald-600'}`}>
                          {m.jenisMutasi}
                        </span>{' '}
                        · {m.jumlah} pcs · {m.unitTujuan}
                        <div className="text-[11px] text-slate-500">{m.keterangan}</div>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 shrink-0">
                        {fmtDateDisplay(m.tanggal)}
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
