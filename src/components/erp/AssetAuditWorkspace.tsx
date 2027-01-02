import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  AlertTriangle,
  Check,
  Database,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  AssetMaintenanceRecord,
  AssetRecord,
  AssetTransferRecord,
} from '../../types/erp';
import { exportAssetAuditPdf } from '../../utils/assetAuditPdf';
import { exportAssetAuditExcel } from '../../utils/assetReportsExcel';
import {
  DATA_MUTATED_EVENT,
  loadLocalCollection,
  saveLocalCollection,
} from '../../utils/localErpStore';
import {
  getSyncStatus,
  SYNC_STATUS_EVENT,
  type SyncStatusSnapshot,
} from '../../utils/realtimeSync';
import { MAYAPADA_LOGO_URL } from '../../utils/pdfBrandLogo';
import { SignaturePad } from './SignaturePad';

interface AssetAuditWorkspaceProps {
  assets: AssetRecord[];
  maintenance: AssetMaintenanceRecord[];
  transfers: AssetTransferRecord[];
  userName: string;
  onSyncAssets?: () => void | Promise<void>;
}

interface AuditEntry {
  id: string;
  assetCode: string;
  tanggal: string;
  hasil: 'Sesuai' | 'Tidak Sesuai';
  ditemukanDiRuang?: string;
  // Lantai/Unit/Ruang saat audit disimpan (snapshot, bukan master terkini).
  // Entri lama tanpa field ini memakai fallback data master aset.
  lantai?: string;
  unit?: string;
  ruang?: string;
  kondisi?: string;
  keterangan: string;
  auditor?: string;
  inspectorName?: string;
  inspectorSignature?: string;
  ownerName?: string;
  ownerSignature?: string;
  approverName?: string;
  approverSignature?: string;
  updatedAt?: string;
}

const KONDISI_OPTIONS = ['Baik', 'Rusak'] as const;

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function fmtDateDisplay(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  if (!clean) return '-';
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function normalizeKondisiOption(raw?: string): 'Baik' | 'Rusak' {
  return (raw || '').toLowerCase().includes('rusak') ? 'Rusak' : 'Baik';
}

export function AssetAuditWorkspace({
  assets,
  maintenance,
  transfers,
  userName,
  onSyncAssets,
}: AssetAuditWorkspaceProps) {
  const [audits, setAudits] = useState<AuditEntry[]>(() =>
    loadLocalCollection<AuditEntry>('assetAudits'),
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(() => getSyncStatus());

  // Left panel input states
  const [assetCode, setAssetCode] = useState('');
  const [tanggal, setTanggal] = useState(() => getTodayIso());
  const [hasil, setHasil] = useState<'Sesuai' | 'Tidak Sesuai'>('Sesuai');
  const [ditemukanDiRuang, setDitemukanDiRuang] = useState('');
  const [kondisi, setKondisi] = useState<'Baik' | 'Rusak'>('Baik');
  const [keterangan, setKeterangan] = useState('');
  const [inspectorName, setInspectorName] = useState('');
  const [inspectorSignature, setInspectorSignature] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerSignature, setOwnerSignature] = useState('');
  const [approverName, setApproverName] = useState('');
  const [approverSignature, setApproverSignature] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Right panel filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [exportFrom, setExportFrom] = useState(()=>getTodayIso().slice(0,8)+'01');
  const [exportTo, setExportTo] = useState(getTodayIso());
  const [locationFilter, setLocationFilter] = useState('ALL');

  // Real-time auto-sync across devices & tabs (Firestore onSnapshot + BroadcastChannel) without refresh
  useEffect(() => {
    const refreshFromStore = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (
        source === 'firestore-remote' ||
        source === 'broadcast-remote' ||
        source === 'storage-remote' ||
        source === 'assetAudits' ||
        source === 'assets' ||
        source === ''
      ) {
        setAudits(loadLocalCollection<AuditEntry>('assetAudits'));
        if (
          onSyncAssets &&
          (source === 'firestore-remote' || source === 'broadcast-remote' ||
        source === 'storage-remote' || source === 'assets')
        ) {
          void onSyncAssets();
        }
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('mhkn_')) {
        setAudits(loadLocalCollection<AuditEntry>('assetAudits'));
      }
    };

    const onSyncStatus = (e: Event) => {
      const detail = (e as CustomEvent<SyncStatusSnapshot>).detail;
      if (detail) setSyncStatus(detail);
    };

    window.addEventListener(DATA_MUTATED_EVENT, refreshFromStore);
    window.addEventListener('storage', onStorage);
    window.addEventListener(SYNC_STATUS_EVENT, onSyncStatus);
    return () => {
      window.removeEventListener(DATA_MUTATED_EVENT, refreshFromStore);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SYNC_STATUS_EVENT, onSyncStatus);
    };
  }, [onSyncAssets]);

  const assetByCode = useMemo(() => {
    const map = new Map<string, AssetRecord>();
    for (const a of assets) {
      map.set(a.assetCode.trim().toUpperCase(), a);
    }
    return map;
  }, [assets]);

  const rawMatchedAsset = useMemo(() => {
    const key = assetCode.trim().toUpperCase();
    return key ? assetByCode.get(key) : undefined;
  }, [assetCode, assetByCode]);

  const isInactiveAsset = Boolean(rawMatchedAsset && rawMatchedAsset.status === 'Dihapuskan');

  // Hanya aset aktif (status !== 'Dihapuskan') yang datanya boleh muncul & diaudit
  const matchedAsset = useMemo(() => {
    if (!rawMatchedAsset || rawMatchedAsset.status === 'Dihapuskan') return undefined;
    return rawMatchedAsset;
  }, [rawMatchedAsset]);

  // Unique location options for right panel dropdown
  const locationOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of assets) {
      if (a.locationName) set.add(a.locationName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [assets]);

  // Keep KPI counts synced based on latest audit record per asset
  const kpi = useMemo(() => {
    const latestByCode = new Map<string, AuditEntry>();
    for (const entry of audits) {
      const key = (entry.assetCode || '').trim().toUpperCase();
      if (!key) continue;
      if (!latestByCode.has(key)) {
        latestByCode.set(key, entry);
      }
    }
    let sesuai = 0;
    let tidakSesuai = 0;
    for (const entry of latestByCode.values()) {
      if (entry.hasil === 'Tidak Sesuai') tidakSesuai += 1;
      else sesuai += 1;
    }
    const activeAssets = assets.filter((a) => a.status !== 'Dihapuskan');
    const totalAssets = activeAssets.length;
    const denom = totalAssets > 0 ? totalAssets : sesuai + tidakSesuai;
    const pct = denom > 0 ? ((sesuai / denom) * 100).toFixed(1) : '0.0';
    return { totalAssets, sesuai, tidakSesuai, pct };
  }, [assets, audits]);

  const handleKodeChange = (raw: string) => {
    setAssetCode(raw);
    setFormError(null);
    const found = assetByCode.get(raw.trim().toUpperCase());
    if (found && found.status !== 'Dihapuskan') {
      setKondisi(normalizeKondisiOption(found.condition));
    } else {
      setKondisi('Baik');
      setDitemukanDiRuang('');
    }
  };

  const handleSaveAudit = (e: React.FormEvent) => {
    e.preventDefault();
    setSaveNotice(null);
    setFormError(null);
    const rawCode = assetCode.trim();
    if (!rawCode) {
      setFormError('Kode Inventaris wajib diisi.');
      return;
    }
    if (isInactiveAsset) {
      setFormError(
        `Kode Inventaris "${rawCode}" berstatus Nonaktif (Dihapuskan) dan tidak dapat diinput pada Audit Aset.`,
      );
      return;
    }
    if (!matchedAsset) {
      setFormError(`Kode Inventaris "${rawCode}" tidak ditemukan pada daftar aset aktif.`);
      return;
    }
    if (!tanggal) {
      setFormError('Tanggal Audit wajib diisi.');
      return;
    }
    if (hasil === 'Tidak Sesuai' && !ditemukanDiRuang.trim()) {
      setFormError('Kolom "Ditemukan Di Ruang" wajib diisi jika status kesesuaian Tidak Sesuai.');
      return;
    }
    if (!kondisi) {
      setFormError('Kondisi Aset wajib dipilih.');
      return;
    }
    if (!keterangan.trim()) {
      setFormError('Keterangan Audit wajib diisi.');
      return;
    }
    if (!inspectorName.trim() || !inspectorSignature) {
      setFormError('Nama dan Tanda Tangan Petugas Inspeksi wajib dilengkapi.');
      return;
    }
    if (!ownerName.trim() || !ownerSignature) {
      setFormError('Nama dan Tanda Tangan Unit Pemilik Aset wajib dilengkapi.');
      return;
    }

    const newRecord: AuditEntry = {
      id: `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      assetCode: matchedAsset.assetCode,
      tanggal,
      hasil,
      ditemukanDiRuang: hasil === 'Tidak Sesuai' ? ditemukanDiRuang.trim() : undefined,
      lantai: matchedAsset.locationName || '',
      unit: matchedAsset.departmentName || '',
      ruang: matchedAsset.locationNote || '',
      kondisi,
      keterangan: keterangan.trim(),
      auditor: userName || 'GA Operations',
      inspectorName: inspectorName.trim(),
      inspectorSignature,
      ownerName: ownerName.trim(),
      ownerSignature,
      approverName: approverName.trim(),
      approverSignature,
      updatedAt: new Date().toISOString(),
    };

    const next = [newRecord, ...audits];
    setAudits(next);
    saveLocalCollection('assetAudits', next);
    setAssetCode('');
    setHasil('Sesuai');
    setDitemukanDiRuang('');
    setKeterangan('');
    setKondisi('Baik');
    setInspectorName(''); setInspectorSignature(''); setOwnerName(''); setOwnerSignature(''); setApproverName(''); setApproverSignature(''); setSaveNotice(`Hasil audit ${matchedAsset.assetCode} tersimpan & tersinkronisasi.`);
    window.setTimeout(() => setSaveNotice(null), 3500);
  };

  // Enrich & filter audit history rows for the right-hand table
  const enrichedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return audits
      .map((entry) => {
        const asset = assetByCode.get((entry.assetCode || '').trim().toUpperCase());
        const merk = asset?.categoryName || '-';
        const tipe = asset?.assetType || '-';
        // Baca snapshot Lantai/Unit/Ruang yang tersimpan saat audit; entri lama
        // (field belum ada) fallback ke master. Unit selalu ditampilkan walau
        // Ruang terisi.
        const savedLantai = entry.lantai !== undefined ? entry.lantai : asset?.locationName || '';
        const savedUnit = entry.unit !== undefined ? entry.unit : asset?.departmentName || '';
        const savedRuang = entry.ruang !== undefined ? entry.ruang : asset?.locationNote || '';
        const lokasiUnit =
          [savedLantai, savedUnit, savedRuang].filter(Boolean).join(' - ') || '-';
        return {
          ...entry,
          asset,
          namaAset: asset?.name || entry.assetCode,
          merkTipe: `${merk} / ${tipe}`,
          locationName: savedLantai,
          lokasiUnit,
          kondisiLabel: entry.kondisi || asset?.condition || '-',
        };
      })
      .filter((row) => {
        if (locationFilter !== 'ALL' && row.locationName !== locationFilter) return false;
        if (!q) return true;
        return (
          row.assetCode.toLowerCase().includes(q) ||
          row.namaAset.toLowerCase().includes(q) ||
          row.merkTipe.toLowerCase().includes(q) ||
          row.lokasiUnit.toLowerCase().includes(q) ||
          (row.approverName || '').toLowerCase().includes(q) ||
          (row.keterangan || '').toLowerCase().includes(q)
        );
      });
  }, [audits, assetByCode, searchQuery, locationFilter, exportFrom, exportTo]);

  const exportColumns = [
    'Kode Inventaris',
    'Nama Aset',
    'Merk / Tipe',
    'Lokasi / Unit',
    'Kondisi',
    'Tgl Audit',
    'Hasil Audit',
    'Ditemukan Di Ruang',
    'Keterangan',
    'Mengetahui',
  ];

  const exportRows = enrichedRows.filter((row)=>{const d=(row.tanggal||'').slice(0,10); return (!exportFrom||d>=exportFrom)&&(!exportTo||d<=exportTo);}).map((row) => ({
    'Kode Inventaris': row.assetCode,
    'Nama Aset': row.namaAset,
    'Merk / Tipe': row.merkTipe,
    'Lokasi / Unit': row.lokasiUnit,
    Kondisi: row.kondisiLabel,
    'Tgl Audit': fmtDateDisplay(row.tanggal),
    'Hasil Audit': row.hasil,
    'Ditemukan Di Ruang': row.hasil === 'Tidak Sesuai' ? row.ditemukanDiRuang || '-' : '-',
    Keterangan: row.keterangan || '-',
    Mengetahui: row.approverName || '-',
  }));

  const handleExportAssetPdf = (entry: AuditEntry) => {
    const normCode = entry.assetCode.trim().toUpperCase();
    const asset = assetByCode.get(normCode);
    exportAssetAuditPdf({
      auditEntry: entry,
      auditHistory: audits.filter((a) => a.assetCode.trim().toUpperCase() === normCode),
      asset,
      transferList: transfers.filter((t) => t.assetCode.trim().toUpperCase() === normCode),
      maintenanceList: maintenance.filter((m) => m.assetCode.trim().toUpperCase() === normCode),
      generatedBy: userName,
    });
  };

  const isLiveOnline = syncStatus.online;
  const syncLabel = !isLiveOnline
    ? 'Offline Queue Active'
    : syncStatus.syncing
      ? 'Syncing...'
      : 'Live Sync Connected';

  return (
    <div className="space-y-4">
      {/* Header Banner: Biru Tua #0A366C + Garis Hijau #00A859 + Badge Live Sync Connected */}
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
                Aset Non Medis
              </h2>
              <p className="text-xs text-white/80">
                Aset Non Medis - Audit &amp; Inspeksi Lapangan
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
              <span className="w-5 h-5 rounded-full border border-white/60 flex items-center justify-center">
                <UserRound className="w-3 h-3" />
              </span>
              <span>GA Operations</span>
            </div>
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                !isLiveOnline
                  ? 'bg-amber-500/20 border-amber-300/40 text-amber-100'
                  : 'bg-[#00A859]/20 border-[#00A859]/45 text-emerald-100'
              }`}
            >
              <RefreshCw
                className={`w-3 h-3 ${syncStatus.syncing ? 'animate-spin' : ''}`}
              />
              <span>{syncLabel}</span>
            </div>
          </div>
        </div>
        <div className="h-1.5 bg-[#00A859]" />
      </div>

      {/* Section Title */}
      <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white tracking-tight px-0.5">
        Audit Aset Non Medis - Unit GA
      </h3>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Panel: Form Input Audit */}
        <form
          onSubmit={handleSaveAudit}
          className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5"
        >
          {/* Kode Inventaris (hanya aset aktif) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Kode Inventaris <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              required
              value={assetCode}
              onChange={(e) => handleKodeChange(e.target.value)}
              placeholder="Ketik kode inventaris aset aktif..."
              className={`w-full px-3 py-2 rounded-lg border bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 ${
                isInactiveAsset
                  ? 'border-rose-500 focus:ring-rose-500/30'
                  : 'border-slate-300 dark:border-slate-700 focus:ring-[#0066B3]/30'
              }`}
            />
            {isInactiveAsset && (
              <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                Aset berstatus Nonaktif (Dihapuskan) tidak dapat diinput pada Audit Aset.
              </p>
            )}
          </div>

          {/* Nama Aset (auto-filled & autolock dari Kode Inventaris) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Nama Aset
            </label>
            <input
              type="text"
              readOnly
              value={matchedAsset?.name ?? ''}
              placeholder="Otomatis terisi dari Kode Inventaris"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 cursor-not-allowed"
            />
          </div>

          {([
            ['Merk', matchedAsset?.categoryName ?? ''],
            ['Tipe', matchedAsset?.assetType ?? ''],
            ['No. Seri', (matchedAsset as any)?.serialNumber ?? ''],
            ['Lantai', matchedAsset?.locationName ?? ''],
            ['Unit', matchedAsset?.departmentName ?? ''],
            ['Ruang', matchedAsset?.locationNote ?? ''],
          ] as const).map(([label, value]) => (
            <div key={label}>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">{label}</label>
              <input type="text" readOnly value={value} placeholder="Otomatis terisi dari Kode Inventaris" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 cursor-not-allowed" />
            </div>
          ))}

          {/* Tanggal Audit */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Tanggal Audit
            </label>
            <MayapadaDatePicker required value={tanggal} onChange={(val) => setTanggal(val)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100" />
          </div>

          {/* Status Kesesuaian */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Status Kesesuaian <span className="text-rose-600">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setHasil('Sesuai');
                  setDitemukanDiRuang('');
                }}
                className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  hasil === 'Sesuai'
                    ? 'bg-[#00A859] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>Sesuai</span>
              </button>
              <button
                type="button"
                onClick={() => setHasil('Tidak Sesuai')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  hasil === 'Tidak Sesuai'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <X className="w-3.5 h-3.5" />
                <span>Tidak Sesuai</span>
              </button>
            </div>
          </div>

          {/* Ditemukan Di Ruang (muncul saat aset aktif & Tidak Sesuai) */}
          {matchedAsset && hasil === 'Tidak Sesuai' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Ditemukan Di Ruang <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                value={ditemukanDiRuang}
                onChange={(e) => setDitemukanDiRuang(e.target.value)}
                placeholder="Masukkan ruang tempat aset ditemukan..."
                className="w-full px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
              />
            </div>
          )}

          {/* Kondisi Aset (hanya Baik & Rusak) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Kondisi Aset <span className="text-rose-600">*</span>
            </label>
            <select
              required
              value={kondisi}
              onChange={(e) => setKondisi(e.target.value as 'Baik' | 'Rusak')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
            >
              {KONDISI_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>

          {/* Keterangan Audit */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Keterangan Audit <span className="text-rose-600">*</span>
            </label>
            <textarea
              required
              rows={2}
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              placeholder="Catatan hasil pencocokan fisik aset..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Petugas Inspeksi</label>
              <SignaturePad value={inspectorSignature} onChange={setInspectorSignature} nameValue={inspectorName} onNameChange={setInspectorName} label="" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Unit Pemilik Aset</label>
              <SignaturePad value={ownerSignature} onChange={setOwnerSignature} nameValue={ownerName} onNameChange={setOwnerName} label="" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Mengetahui</label>
            <SignaturePad value={approverSignature} onChange={setApproverSignature} nameValue={approverName} onNameChange={setApproverName} label="" />
          </div>
          {formError && (
            <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          {saveNotice && (
            <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              {saveNotice}
            </div>
          )}

          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-[#0066B3] hover:bg-[#0A366C] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
          >
            Simpan Hasil Audit
          </button>
        </form>

        {/* Right Panel: 3 KPI Cards + Daftar Hasil Audit Aset Terbaru */}
        <div className="lg:col-span-8 space-y-4">
          {/* 3 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0066B3] dark:text-sky-400 flex items-center justify-center shrink-0">
                <Database className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Total Aset:
                </div>
                <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums leading-tight">
                  {kpi.totalAssets.toLocaleString('id-ID')}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-[#00A859] dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Check className="w-5 h-5 stroke-[2.5]" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Sesuai:
                </div>
                <div className="text-lg font-extrabold text-[#00A859] dark:text-emerald-400 tabular-nums leading-tight">
                  {kpi.sesuai.toLocaleString('id-ID')}{' '}
                  <span className="text-sm font-bold">({kpi.pct}%)</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-500 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Selisih/Tidak Sesuai:
                </div>
                <div className="text-lg font-extrabold text-rose-600 dark:text-rose-400 tabular-nums leading-tight">
                  {kpi.tidakSesuai.toLocaleString('id-ID')} Unit
                </div>
              </div>
            </div>
          </div>

          {/* Right Table Card */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5">
            <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              Daftar Hasil Audit Aset Terbaru
            </h4>

            {/* Filter & Export Excel Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                <div className="relative flex-1 min-w-[170px] max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari Kode/Nama Aset..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                </div>
                <select
                  aria-label="Filter Lokasi Audit"
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
                >
                  <option value="ALL">Semua Lokasi</option>
                  {locationOptions.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1"><MayapadaDatePicker value={exportFrom} onChange={setExportFrom} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><span className="text-xs">-</span><MayapadaDatePicker value={exportTo} onChange={setExportTo} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <button
                type="button"
                onClick={() => {
                  const dateFiltered = enrichedRows.filter((row) => {
                    const d = (row.tanggal || '').slice(0, 10);
                    return (!exportFrom || d >= exportFrom) && (!exportTo || d <= exportTo);
                  });
                  const parts = [
                    `${exportFrom || 'Awal'} s/d ${exportTo || 'Sekarang'}`,
                    locationFilter !== 'ALL' ? `Lokasi: ${locationFilter}` : null,
                    searchQuery.trim() ? `Cari: "${searchQuery.trim()}"` : null,
                  ].filter(Boolean);
                  void exportAssetAuditExcel({
                    rows: dateFiltered.map((row) => ({
                      assetCode: row.assetCode,
                      namaAset: row.namaAset,
                      merkTipe: row.merkTipe,
                      lokasiUnit: row.lokasiUnit,
                      kondisiLabel: row.kondisiLabel,
                      tanggal: row.tanggal,
                      hasil: row.hasil,
                      ditemukanDiRuang: row.ditemukanDiRuang,
                      keterangan: row.keterangan,
                      approverName: row.approverName,
                      approverSignature: row.approverSignature,
                    })),
                    generatedBy: userName,
                    periodLabel: parts.join(' · '),
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#00A859]" />
                <span>Export Excel</span>
              </button>
            </div>

            {/* Data Table */}
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-[#0A366C] text-white">
                    <th className="px-3 py-2.5 font-semibold leading-tight">
                      Kode
                      <br />
                      Inventaris
                    </th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Nama Aset</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Merk / Tipe</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Lokasi / Unit</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Kondisi</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Tgl Audit</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Hasil Audit</th>
                    <th className="px-3 py-2.5 font-semibold">Keterangan</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Mengetahui</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap text-right">
                      Export PDF
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {enrichedRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        Belum ada hasil audit aset tersimpan.
                      </td>
                    </tr>
                  ) : (
                    enrichedRows.map((row) => {
                      const isMatch = row.hasil !== 'Tidak Sesuai';
                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {row.assetCode}
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-slate-100">
                            {row.namaAset}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                            {row.merkTipe}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                            {row.lokasiUnit}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {row.kondisiLabel}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap tabular-nums">
                            {fmtDateDisplay(row.tanggal)}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                isMatch
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                              }`}
                            >
                              {row.hasil}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 max-w-[220px]">
                            {row.hasil === 'Tidak Sesuai' && row.ditemukanDiRuang && (
                              <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 mb-0.5">
                                Ditemukan di: {row.ditemukanDiRuang}
                              </div>
                            )}
                            <div>{row.keterangan || '-'}</div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            <div>{row.approverName || '-'}</div>
                            {row.approverSignature && (
                              <img
                                src={row.approverSignature}
                                alt={`Tanda tangan Mengetahui ${row.approverName || ''}`}
                                className="mt-1 h-8 w-auto max-w-[110px] object-contain"
                              />
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleExportAssetPdf(row)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              <FileText className="w-3 h-3 text-rose-600" />
                              <span>Export PDF</span>
                            </button>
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
      </div>
    </div>
  );
}
