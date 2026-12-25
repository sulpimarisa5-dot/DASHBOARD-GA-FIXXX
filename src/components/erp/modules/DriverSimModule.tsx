import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Edit3,
  Eye,
  ImagePlus,
  Lock,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DriverSimRecord,
  DriverSimType,
  ErpRoleCode,
  MortuaryDocumentationPhoto,
  RolePermissionEntry,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import {
  addYearsToIsoDate,
  computeDriverSimAutoStatus,
  diffDaysFromDate,
  hasGranularModulePermission,
} from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../../utils/imageCompress';
import { CameraCaptureModal } from '../CameraCaptureModal';

interface DriverSimModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  embedded?: boolean;
  openCreateTrigger?: number;
  onRecordsCountChange?: (count: number) => void;
  onChecklistChanged?: () => void | Promise<void>;
}

const SIM_TYPES: DriverSimType[] = [
  'SIM A',
  'SIM A Umum',
  'SIM B1',
  'SIM B1 Umum',
  'SIM B2',
  'SIM B2 Umum',
  'SIM C',
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function classifySimExpiry(expiryDate: string): {
  statusLabel: 'Aktif' | 'Perpanjangan' | 'Tidak Aktif';
  detailLabel: string;
  days: number;
  tone: 'overdue' | 'warning' | 'ok' | 'none';
} {
  if (!expiryDate) {
    return { statusLabel: 'Aktif', detailLabel: 'Belum diatur', days: 999, tone: 'none' };
  }
  const days = diffDaysFromDate(expiryDate);
  const statusLabel = computeDriverSimAutoStatus(expiryDate);
  if (days < 0) {
    return {
      statusLabel,
      detailLabel: `Habis ${Math.abs(days)} hari lalu`,
      days,
      tone: 'overdue',
    };
  }
  if (days <= 90) {
    return {
      statusLabel,
      detailLabel: days === 0 ? 'Habis Hari Ini' : `H-${days} Perpanjangan`,
      days,
      tone: days <= 14 ? 'overdue' : 'warning',
    };
  }
  return { statusLabel, detailLabel: `${days} hari tersisa`, days, tone: 'ok' };
}

export function DriverSimModule({
  token,
  roleCode,
  permissions,
  userName,
  embedded = false,
  openCreateTrigger = 0,
  onRecordsCountChange,
  onChecklistChanged,
}: DriverSimModuleProps) {
  const [records, setRecords] = useState<DriverSimRecord[]>([]);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | DriverSimType>('ALL');
  const [exportScope, setExportScope] = useState<'ALL' | 'YEAR'>('ALL');
  const [exportYear, setExportYear] = useState<string>(() => String(new Date().getFullYear()));
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [driverName, setDriverName] = useState('');
  const [simNumber, setSimNumber] = useState('');
  const [simType, setSimType] = useState<DriverSimType>('SIM A');
  const [issueDate, setIssueDate] = useState(() => getTodayIso());
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const lastCreateTriggerRef = useRef(openCreateTrigger);

  const computedExpiryDate = useMemo(
    () => (issueDate ? addYearsToIsoDate(issueDate, 5) : ''),
    [issueDate],
  );

  const computedAutoStatus = useMemo(
    () => computeDriverSimAutoStatus(computedExpiryDate),
    [computedExpiryDate],
  );

  const canCreate =
    hasGranularModulePermission(roleCode, permissions, 'driver-sim', 'create', 'perizinan') ||
    hasGranularModulePermission(roleCode, permissions, 'vehicle-tax', 'create', 'perizinan');
  const canEdit =
    hasGranularModulePermission(roleCode, permissions, 'driver-sim', 'edit', 'perizinan') ||
    hasGranularModulePermission(roleCode, permissions, 'vehicle-tax', 'edit', 'perizinan');

  const load = useCallback(async () => {
    try {
      const simRes = await erpApi.getDriverSims(token);
      setRecords(simRes.records);
      onRecordsCountChange?.(simRes.records.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data SIM driver.');
    }
  }, [token, onRecordsCountChange]);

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

  const openCreateModal = useCallback(() => {
    setEditingId(null);
    setDriverName('');
    setSimNumber('');
    setSimType('SIM A');
    setIssueDate(getTodayIso());
    setPhone('');
    setNotes('');
    setPhotos([]);
    setError(null);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    if (openCreateTrigger > lastCreateTriggerRef.current) {
      lastCreateTriggerRef.current = openCreateTrigger;
      openCreateModal();
    }
  }, [openCreateTrigger, openCreateModal]);

  const openEditModal = (rec: DriverSimRecord) => {
    setEditingId(rec.id);
    setDriverName(rec.driverName);
    setSimNumber(rec.simNumber);
    setSimType(rec.simType);
    setIssueDate(rec.issueDate || getTodayIso());
    setPhone(rec.phone);
    setNotes(rec.notes);
    setPhotos(rec.photos ?? []);
    setError(null);
    setModalOpen(true);
  };

  const handleCameraCapture = (photo: CompressedCameraPhoto) => {
    setPhotos((prev) => [
      ...prev,
      {
        dataUrl: photo.dataUrl,
        fileName: photo.fileName,
        sizeBytes: photo.sizeBytes,
      },
    ]);
    setCameraOpen(false);
  };

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setCompressing(true);
    setError(null);
    try {
      const nextList: MortuaryDocumentationPhoto[] = [];
      for (const file of Array.from(files)) {
        const compressed = await compressImageFileToJpeg(file, 'driver_sim');
        nextList.push({
          dataUrl: compressed.dataUrl,
          fileName: compressed.fileName,
          sizeBytes: compressed.sizeBytes,
        });
      }
      setPhotos((prev) => [...prev, ...nextList]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto SIM dari galeri.');
    } finally {
      setCompressing(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const payload = {
      driverName: driverName.trim(),
      simNumber: simNumber.trim(),
      simType,
      issueDate,
      expiryDate: computedExpiryDate,
      phone: phone.trim(),
      assignedVehicle: '',
      status: computedAutoStatus,
      notes: notes.trim(),
      photos,
    };
    try {
      if (editingId) {
        await erpApi.updateDriverSim(token, editingId, payload);
      } else {
        await erpApi.createDriverSim(token, payload);
      }
      setModalOpen(false);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan data SIM driver.');
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await erpApi.deleteDriverSim(token, id);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus data SIM.');
    }
  };

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (filterType !== 'ALL' && r.simType !== filterType) return false;
      if (!q) return true;
      return (
        r.driverName.toLowerCase().includes(q) ||
        r.simNumber.toLowerCase().includes(q) ||
        r.simCode.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q)
      );
    });
  }, [records, search, filterType]);

  const activeCount = records.filter((r) => classifySimExpiry(r.expiryDate).statusLabel === 'Aktif').length;
  const renewalCount = records.filter((r) => classifySimExpiry(r.expiryDate).statusLabel === 'Perpanjangan').length;
  const inactiveCount = records.filter((r) => classifySimExpiry(r.expiryDate).statusLabel === 'Tidak Aktif').length;

  const availableExportYears = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())]);
    for (const r of records) {
      const y1 = (r.issueDate || '').slice(0, 4);
      const y2 = (r.expiryDate || '').slice(0, 4);
      if (/^\d{4}$/.test(y1)) years.add(y1);
      if (/^\d{4}$/.test(y2)) years.add(y2);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [records]);

  const handleExportExcel = () => {
    const rowsToExport =
      exportScope === 'YEAR'
        ? filteredRecords.filter(
            (r) =>
              (r.issueDate || '').startsWith(exportYear) ||
              (r.expiryDate || '').startsWith(exportYear),
          )
        : filteredRecords;

    exportRowsToExcel(
      exportScope === 'YEAR' ? `Database-SIM-Driver-${exportYear}` : 'Database-SIM-Driver-MHKN',
      'Database SIM Driver Operasional',
      ['Nama Driver', 'No Hp', 'Nomor SIM', 'Golongan SIM', 'Tanggal Terbit', 'Berlaku Hingga', 'Status', 'Catatan'],
      rowsToExport.map((r) => {
        const exp = classifySimExpiry(r.expiryDate);
        return {
          'Nama Driver': r.driverName,
          'No Hp': r.phone,
          'Nomor SIM': r.simNumber,
          'Golongan SIM': r.simType,
          'Tanggal Terbit': r.issueDate,
          'Berlaku Hingga': r.expiryDate,
          Status: exp.statusLabel,
          Catatan: r.notes,
        };
      }),
      {
        periodLabel: exportScope === 'YEAR' ? `Tahun ${exportYear}` : 'Semua Riwayat',
        generatedBy: userName,
      },
    );
  };

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#0B2C5F] dark:text-white">
              Manajemen SIM Driver (Perizinan Kendaraan)
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Database Surat Izin Mengemudi (SIM A / B1 / B2 / C) driver operasional dengan pengingat otomatis masa berlaku (+5 tahun, notifikasi H-90).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="btn-ocean inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Data SIM Driver
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl glass-raised border border-red-300/80 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* KPI Ringkasan SIM */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total SIM Tercatat</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {records.length}
          </div>
        </div>
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Aktif (&gt; 90 Hari)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#00A859] mt-1">
            {activeCount}
          </div>
        </div>
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Perpanjangan (≤ 90 Hari)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 mt-1">
            {renewalCount}
          </div>
        </div>
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Tidak Aktif (Habis)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-rose-600 mt-1">
            {inactiveCount}
          </div>
        </div>
      </div>

      {/* Filter & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama driver, No Hp, atau nomor SIM..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter golongan SIM"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'ALL' | DriverSimType)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs font-medium"
          >
            <option value="ALL">Semua Golongan SIM</option>
            {SIM_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="Periode export SIM"
            value={exportScope}
            onChange={(e) => setExportScope(e.target.value as 'ALL' | 'YEAR')}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs font-medium"
          >
            <option value="ALL">Export: Semua</option>
            <option value="YEAR">Export: Pertahun</option>
          </select>
          {exportScope === 'YEAR' && (
            <select
              aria-label="Pilih tahun export SIM"
              value={exportYear}
              onChange={(e) => setExportYear(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs font-mono font-semibold"
            >
              {availableExportYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03]"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Tabel Data SIM */}
      <div className="glass-raised rounded-2xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
            <tr>
              <th className="px-4 py-3 font-semibold">Nama Driver &amp; No Hp</th>
              <th className="px-4 py-3 font-semibold">Nomor &amp; Golongan SIM</th>
              <th className="px-4 py-3 font-semibold">Terbit &amp; Berlaku Hingga</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Bukti Foto</th>
              <th className="px-4 py-3 font-semibold text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                  Belum ada data SIM driver tercatat. Klik &ldquo;Tambah Data SIM Driver&rdquo; untuk menambahkan.
                </td>
              </tr>
            ) : (
              filteredRecords.map((r) => {
                const exp = classifySimExpiry(r.expiryDate);
                return (
                  <tr key={r.id} className="hover:bg-white/60 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{r.driverName}</div>
                      {r.phone && <div className="text-[11px] text-slate-500 font-mono">{r.phone}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-800 dark:text-slate-100">
                        <CreditCard className="w-3.5 h-3.5 text-[#0077B6]" />
                        {r.simNumber}
                      </div>
                      <div className="text-[11px] font-bold text-[#0B2C5F] dark:text-sky-300 mt-0.5">{r.simType}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[11px] text-slate-500 font-mono">
                        Terbit: {r.issueDate || '-'}
                      </div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                        s/d {r.expiryDate || '-'}
                      </div>
                      <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                        {exp.detailLabel}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          exp.statusLabel === 'Aktif'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : exp.statusLabel === 'Perpanjangan'
                            ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                        }`}
                      >
                        {exp.statusLabel === 'Tidak Aktif' ? (
                          <AlertTriangle className="w-3 h-3" />
                        ) : exp.statusLabel === 'Perpanjangan' ? (
                          <Clock className="w-3 h-3" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        {exp.statusLabel}
                      </span>
                      {r.notes && (
                        <div className="text-[11px] text-slate-400 mt-0.5 max-w-[180px] truncate">{r.notes}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {r.photos && r.photos.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setPreviewPhoto(r.photos![0].dataUrl)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-[#0B2C5F] dark:text-sky-300 text-[11px] font-semibold hover:bg-sky-100"
                        >
                          <Eye className="w-3 h-3" />
                          {r.photos.length} Foto
                        </button>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(r)}
                              title="Edit SIM"
                              className="p-1.5 rounded-lg text-[#0B2C5F] dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(r.id)}
                              title="Hapus SIM"
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Tambah / Edit SIM Driver */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmit}
            className="w-fit min-w-[320px] max-w-md rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-4 space-y-2.5 my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                {editingId ? 'Edit Data SIM Driver' : 'Tambah Data SIM Driver'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Baris 1: Nama Driver (Kiri) & No Hp (Kanan) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nama Driver
                </label>
                <input
                  type="text"
                  required
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder="Contoh: Dedi Kurniawan"
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  No Hp
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="08xxxxxxxxxx"
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            {/* Baris 2: Nomor SIM (Kiri) & Golongan SIM (Kanan) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nomor SIM
                </label>
                <input
                  type="text"
                  required
                  value={simNumber}
                  onChange={(e) => setSimNumber(e.target.value)}
                  placeholder="Nomor Registrasi SIM"
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Golongan SIM
                </label>
                <select
                  value={simType}
                  onChange={(e) => setSimType(e.target.value as DriverSimType)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {SIM_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Baris 3: Tanggal Terbit (Kiri) & Berlaku Hingga +5 Tahun Auto Lock (Kanan) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Terbit
                </label>
                <input
                  type="date"
                  required
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Berlaku Hingga (+5 Tahun)
                  </label>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0077B6] dark:text-sky-300">
                    <Lock className="w-2.5 h-2.5" />
                    Auto Lock
                  </span>
                </div>
                <input
                  type="date"
                  readOnly
                  aria-readonly="true"
                  value={computedExpiryDate}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed"
                />
              </div>
            </div>

            {/* Preview Status Otomatis */}
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 text-[11px]">
              <span className="text-slate-600 dark:text-slate-300">
                Status Terbaca Otomatis (Perpanjangan H-90)
              </span>
              <span
                className={`inline-flex items-center gap-1 font-bold ${
                  computedAutoStatus === 'Aktif'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : computedAutoStatus === 'Perpanjangan'
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {computedAutoStatus}
              </span>
            </div>

            {/* Baris 4: Catatan / Bukti Foto SIM */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Catatan / Bukti Foto SIM
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Catatan tambahan (opsional)..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
              />

              <div className="flex flex-wrap items-center gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A]"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Ambil Foto Kamera
                </button>
                <button
                  type="button"
                  disabled={compressing}
                  onClick={() => galleryInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {compressing ? 'Mengompresi...' : 'Tambah Dari Galeri'}
                </button>
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleGalleryUpload}
                  className="hidden"
                />
                <span className="text-[11px] text-slate-500">
                  {photos.length} foto terlampir (auto-compress)
                </span>
              </div>

              {photos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-2.5">
                  {photos.map((p, idx) => (
                    <div
                      key={`${p.fileName}-${idx}`}
                      className="relative group rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 aspect-square"
                    >
                      <img
                        src={p.dataUrl}
                        alt={p.fileName}
                        onClick={() => setPreviewPhoto(p.dataUrl)}
                        className="w-full h-full object-cover cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-1 right-1 p-1 rounded-full bg-rose-600 text-white shadow hover:bg-rose-700"
                        title="Hapus foto"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
              <button type="submit" className="btn-ocean px-4 py-2 rounded-xl text-xs font-semibold">
                Simpan Data SIM
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Preview Foto Lightbox */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div className="relative max-w-2xl max-h-[85vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewPhoto(null)}
              className="absolute -top-3 -right-3 p-2 rounded-full bg-white text-slate-900 shadow-lg"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={previewPhoto}
              alt="Bukti Foto SIM"
              className="max-h-[82vh] rounded-2xl object-contain shadow-2xl"
            />
          </div>
        </div>
      )}

      <CameraCaptureModal
        open={cameraOpen}
        title="Foto Dokumen SIM Driver"
        subtitle="Ambil foto SIM langsung melalui kamera terintegrasi (auto-compress JPEG)."
        filePrefix="driver_sim"
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />
    </div>
  );
}
