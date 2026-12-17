import {
  ArrowRightLeft,
  Camera,
  Download,
  Eye,
  ImagePlus,
  Plus,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AssetCategoryRecord,
  AssetMaintenanceRecord,
  AssetRecord,
  AssetTransferRecord,
  DepartmentRecord,
  ErpRoleCode,
  LocationRecord,
  MortuaryDocumentationPhoto,
  RolePermissionEntry,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { formatIdr, hasModulePermission } from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../../utils/imageCompress';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { ConfirmDialog } from '../ConfirmDialog';
import { HorizontalBarBreakdown } from '../ErpCharts';
import { FacilityTourHistoryPanel } from '../FacilityTourHistoryPanel';

interface AssetManagementModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  departments: DepartmentRecord[];
  locations: LocationRecord[];
  assetCategories: AssetCategoryRecord[];
  onChecklistChanged?: () => void | Promise<void>;
}

const ASSET_FLOOR_LOCATIONS = [
  'Basement',
  'Lantai 1',
  'Lantai 2',
  'Lantai 3',
  'Lantai 5',
  'Lantai 6',
  'Lantai 7',
  'Lantai 8',
  'Lantai 9',
  'Lantai 10',
] as const;

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AssetManagementModule({
  token,
  roleCode,
  permissions,
  userName,
}: AssetManagementModuleProps) {
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [transfers, setTransfers] = useState<AssetTransferRecord[]>([]);
  const [maintenance, setMaintenance] = useState<AssetMaintenanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'list' | 'transfers' | 'maintenance'>('list');

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [photoViewerPhotos, setPhotoViewerPhotos] = useState<MortuaryDocumentationPhoto[] | null>(null);
  const [transferTarget, setTransferTarget] = useState<AssetRecord | null>(null);
  const [maintTarget, setMaintTarget] = useState<AssetRecord | null>(null);
  const [disposeTarget, setDisposeTarget] = useState<AssetRecord | null>(null);

  // Create form
  const [assetCode, setAssetCode] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [locationName, setLocationName] = useState<string>(ASSET_FLOOR_LOCATIONS[0]);
  const [locationNote, setLocationNote] = useState('');
  const [departmentName, setDepartmentName] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => getTodayIso());
  const [condition, setCondition] = useState<AssetRecord['condition']>('Baik');
  const [responsiblePerson, setResponsiblePerson] = useState(userName);
  const [description, setDescription] = useState('');
  const [assetPhotos, setAssetPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [compressingGallery, setCompressingGallery] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Transfer form
  const [toLocation, setToLocation] = useState<string>(ASSET_FLOOR_LOCATIONS[0]);
  const [toDepartment, setToDepartment] = useState('');
  const [transferNotes, setTransferNotes] = useState('');

  // Maint form
  const [maintType, setMaintType] = useState('Perawatan Berkala');
  const [maintVendor, setMaintVendor] = useState('');
  const [maintCost, setMaintCost] = useState('1000000');
  const [maintNotes, setMaintNotes] = useState('');

  const canCreate = hasModulePermission(roleCode, permissions, 'assets', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'assets', 'edit');
  const canDelete = hasModulePermission(roleCode, permissions, 'assets', 'delete');

  const brandOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of assets) {
      const m = (a.categoryName || '').trim();
      if (m) set.add(m);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [assets]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await erpApi.getAssets(token);
      setAssets(res.assets);
      setTransfers(res.transfers);
      setMaintenance(res.maintenance);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data aset.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    return assets.filter((a) => {
      const q = search.trim().toLowerCase();
      if (
        q &&
        !a.assetCode.toLowerCase().includes(q) &&
        !a.name.toLowerCase().includes(q) &&
        !(a.categoryName || '').toLowerCase().includes(q) &&
        !a.locationName.toLowerCase().includes(q) &&
        !(a.locationNote || '').toLowerCase().includes(q) &&
        !(a.departmentName || '').toLowerCase().includes(q) &&
        !a.responsiblePerson.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (catFilter !== 'ALL' && (a.categoryName || '').trim() !== catFilter) return false;
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      return true;
    });
  }, [assets, search, catFilter, statusFilter]);

  const pageSize = 8;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const byBrand = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assets.filter((x) => x.status !== 'Dihapuskan')) {
      const label = (a.categoryName || '').trim() || 'Tanpa Merk';
      map.set(label, (map.get(label) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [assets]);

  const byCondition = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assets) {
      map.set(a.condition, (map.get(a.condition) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [assets]);

  const handleCameraCapture = (photo: CompressedCameraPhoto) => {
    setAssetPhotos((prev) => [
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
    setCompressingGallery(true);
    setError(null);
    try {
      const compressedList: MortuaryDocumentationPhoto[] = [];
      for (const file of Array.from(files)) {
        const compressed = await compressImageFileToJpeg(file, 'aset_non_medis');
        compressedList.push({
          dataUrl: compressed.dataUrl,
          fileName: compressed.fileName,
          sizeBytes: compressed.sizeBytes,
        });
      }
      setAssetPhotos((prev) => [...prev, ...compressedList]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto aset dari galeri.');
    } finally {
      setCompressingGallery(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const openCreateModal = () => {
    setError(null);
    setAssetCode('');
    setName('');
    setBrand('');
    setLocationName(ASSET_FLOOR_LOCATIONS[0]);
    setLocationNote('');
    setDepartmentName('');
    setPurchaseDate(getTodayIso());
    setCondition('Baik');
    setResponsiblePerson(userName);
    setDescription('');
    setAssetPhotos([]);
    setCreateOpen(true);
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await erpApi.createAsset(token, {
        assetCode: assetCode.trim(),
        name: name.trim(),
        categoryId: '',
        categoryName: brand.trim(),
        locationName,
        locationNote: locationNote.trim(),
        departmentName: departmentName.trim(),
        purchaseDate,
        purchaseValue: 0,
        condition,
        responsiblePerson: responsiblePerson.trim(),
        description: description.trim(),
        photoUrl: assetPhotos[0]?.dataUrl ?? '',
        photos: assetPhotos,
      });
      setCreateOpen(false);
      setAssetCode('');
      setName('');
      setBrand('');
      setLocationNote('');
      setDepartmentName('');
      setDescription('');
      setAssetPhotos([]);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mendaftarkan aset.');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget) return;
    try {
      await erpApi.transferAsset(token, transferTarget.id, {
        toLocation: toLocation || ASSET_FLOOR_LOCATIONS[0],
        toDepartment: toDepartment.trim() || transferTarget.departmentName,
        notes: transferNotes,
      });
      setTransferTarget(null);
      setTransferNotes('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memindahkan aset.');
    }
  };

  const handleMaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintTarget) return;
    try {
      await erpApi.addAssetMaintenance(token, maintTarget.id, {
        maintenanceType: maintType,
        vendor: maintVendor,
        cost: Number(maintCost) || 0,
        status: 'Proses',
        notes: maintNotes,
      });
      setMaintTarget(null);
      setMaintVendor('');
      setMaintNotes('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat pemeliharaan.');
    }
  };

  const handleDispose = async () => {
    if (!disposeTarget) return;
    try {
      await erpApi.updateAsset(token, disposeTarget.id, { status: 'Dihapuskan' });
      setDisposeTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapuskan aset.');
    }
  };

  const getAssetPhotoList = (a: AssetRecord): MortuaryDocumentationPhoto[] => {
    if (a.photos && a.photos.length > 0) return a.photos;
    if (a.photoUrl) {
      return [{ dataUrl: a.photoUrl, fileName: `${a.assetCode}.jpg`, sizeBytes: 0 }];
    }
    return [];
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Aset Non Medis Divisi GA
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Inventarisasi aset, mutasi antar unit, pemeliharaan, dan penghapusan aset.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                'Daftar-Aset-GA',
                'Laporan Inventaris Aset Divisi GA',
                ['Kode Aset', 'Nama Aset', 'Merk', 'Lokasi', 'Keterangan Lokasi', 'User', 'Kondisi', 'Status', 'PIC'],
                filtered.map((a) => ({
                  'Kode Aset': a.assetCode,
                  'Nama Aset': a.name,
                  Merk: a.categoryName || '-',
                  Lokasi: a.locationName,
                  'Keterangan Lokasi': a.locationNote || '-',
                  User: a.departmentName || '-',
                  Kondisi: a.condition,
                  Status: a.status,
                  PIC: a.responsiblePerson,
                })),
                { generatedBy: userName },
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Aset
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* KPIs + Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="glass-raised rounded-2xl p-4 flex flex-col justify-center space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Aset Aktif</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-[#0077B6] dark:text-sky-400">
            {assets.filter((a) => a.status !== 'Dihapuskan').length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Dari {assets.length} total aset terdaftar
          </div>
        </div>

        <div className="lg:col-span-2 rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <h2 className="text-xs font-bold text-slate-900 dark:text-white mb-2.5">Aset per Merk</h2>
          <HorizontalBarBreakdown rows={byBrand} valueFormatter={(v) => `${v} unit`} />
        </div>

        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <h2 className="text-xs font-bold text-slate-900 dark:text-white mb-2.5">Kondisi Aset</h2>
          <HorizontalBarBreakdown rows={byCondition} valueFormatter={(v) => `${v} unit`} />
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        {[
          { id: 'list', label: `Daftar Aset (${assets.length})` },
          { id: 'transfers', label: `Riwayat Mutasi (${transfers.length})` },
          { id: 'maintenance', label: `Riwayat Pemeliharaan (${maintenance.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === t.id
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'list' && (
        <>
          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari kode aset, nama, merk, lokasi, user, atau penanggung jawab..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <select
              aria-label="Filter merk aset"
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              <option value="ALL">Semua Merk</option>
              {brandOptions.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <select
              aria-label="Filter status aset"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              <option value="ALL">Semua Status</option>
              <option value="Aktif">Aktif</option>
              <option value="Pemeliharaan">Pemeliharaan</option>
              <option value="Dipindahkan">Dipindahkan</option>
              <option value="Dihapuskan">Dihapuskan</option>
            </select>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Kode</th>
                    <th className="px-4 py-3 font-semibold">Nama Aset</th>
                    <th className="px-4 py-3 font-semibold">Merk</th>
                    <th className="px-4 py-3 font-semibold">Lokasi &amp; User</th>
                    <th className="px-4 py-3 font-semibold">Kondisi / Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {loading ? (
                    <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">Memuat aset...</td></tr>
                  ) : paged.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">Belum ada data aset terdaftar.</td></tr>
                  ) : (
                    paged.map((a) => {
                      const photos = getAssetPhotoList(a);
                      return (
                        <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="px-4 py-3 font-mono font-semibold text-blue-600 dark:text-sky-400">
                            {a.assetCode}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{a.name}</div>
                            <div className="text-[11px] text-slate-500">PIC: {a.responsiblePerson}</div>
                          </td>
                          <td className="px-4 py-3">{a.categoryName || '-'}</td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-800 dark:text-slate-100">
                              {a.locationName}
                              {a.locationNote ? ` — ${a.locationNote}` : ''}
                            </div>
                            <div className="text-[11px] text-slate-500">{a.departmentName || '-'}</div>
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{a.condition}</span>
                            <span className="text-slate-400"> · </span>
                            <span
                              className={`font-semibold ${
                                a.status === 'Aktif'
                                  ? 'text-emerald-600'
                                  : a.status === 'Pemeliharaan'
                                  ? 'text-amber-600'
                                  : a.status === 'Dihapuskan'
                                  ? 'text-red-600'
                                  : 'text-blue-600'
                              }`}
                            >
                              {a.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {photos.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setPhotoViewerPhotos(photos)}
                                  title="Lihat Foto Aset"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  {photos.length}
                                </button>
                              )}
                              {canEdit && a.status !== 'Dihapuskan' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTransferTarget(a);
                                      setToLocation(
                                        ASSET_FLOOR_LOCATIONS.includes(a.locationName as (typeof ASSET_FLOOR_LOCATIONS)[number])
                                          ? a.locationName
                                          : ASSET_FLOOR_LOCATIONS[0],
                                      );
                                      setToDepartment(a.departmentName ?? '');
                                    }}
                                    title="Mutasi / Transfer Aset"
                                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <ArrowRightLeft className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setMaintTarget(a)}
                                    title="Catat Pemeliharaan Aset"
                                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Wrench className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              {canDelete && a.status !== 'Dihapuskan' && (
                                <button
                                  type="button"
                                  onClick={() => setDisposeTarget(a)}
                                  title="Hapuskan Aset (Disposal)"
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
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
            <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
              <span>{filtered.length} total aset</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="font-mono">{page} / {totalPages}</span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'transfers' && (
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Tanggal</th>
                <th className="px-4 py-3 font-semibold">Aset</th>
                <th className="px-4 py-3 font-semibold">Dari Lokasi / Unit</th>
                <th className="px-4 py-3 font-semibold">Ke Lokasi / Unit</th>
                <th className="px-4 py-3 font-semibold">Petugas</th>
                <th className="px-4 py-3 font-semibold">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {transfers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Belum ada riwayat mutasi aset.
                  </td>
                </tr>
              ) : (
                transfers.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-mono">{t.transferDate}</td>
                    <td className="px-4 py-3 font-semibold">{t.assetCode} · {t.assetName}</td>
                    <td className="px-4 py-3">{t.fromLocation} ({t.fromDepartment})</td>
                    <td className="px-4 py-3 font-medium text-blue-600">{t.toLocation} ({t.toDepartment})</td>
                    <td className="px-4 py-3">{t.transferredBy}</td>
                    <td className="px-4 py-3 text-slate-500">{t.notes || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'maintenance' && (
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Tanggal</th>
                <th className="px-4 py-3 font-semibold">Aset</th>
                <th className="px-4 py-3 font-semibold">Jenis Pemeliharaan</th>
                <th className="px-4 py-3 font-semibold">Vendor</th>
                <th className="px-4 py-3 font-semibold">Biaya</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {maintenance.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Belum ada riwayat pemeliharaan aset.
                  </td>
                </tr>
              ) : (
                maintenance.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3 font-mono">{m.maintenanceDate}</td>
                    <td className="px-4 py-3 font-semibold">{m.assetCode} · {m.assetName}</td>
                    <td className="px-4 py-3">{m.maintenanceType}</td>
                    <td className="px-4 py-3">{m.vendor || '-'}</td>
                    <td className="px-4 py-3 font-mono">{formatIdr(m.cost)}</td>
                    <td className="px-4 py-3 font-semibold">{m.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <FacilityTourHistoryPanel
        token={token}
        divisionFilter="Aset Non Medis"
        userName={userName}
        title="Riwayat Penyelesaian Facility Tour — Aset Non Medis"
      />

      {/* Create Asset Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateAsset} className="w-full max-w-lg rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Registrasi Aset Baru</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Kode Aset</label>
                <input
                  type="text"
                  value={assetCode}
                  onChange={(e) => setAssetCode(e.target.value)}
                  placeholder="Masukkan kode aset"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Tanggal Perolehan</label>
                <input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Nama Aset</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nama aset non medis"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Merk</label>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Masukkan merk aset"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">User</label>
                <input
                  type="text"
                  value={departmentName}
                  onChange={(e) => setDepartmentName(e.target.value)}
                  placeholder="Masukkan nama user"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div className="space-y-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Lokasi</label>
                <select
                  value={locationName}
                  onChange={(e) => setLocationName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {ASSET_FLOOR_LOCATIONS.map((floor) => (
                    <option key={floor} value={floor}>{floor}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Keterangan</label>
                <input
                  type="text"
                  value={locationNote}
                  onChange={(e) => setLocationNote(e.target.value)}
                  placeholder="Keterangan detail ruangan / titik lokasi"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Kondisi</label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as AssetRecord['condition'])}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="Baik">Baik</option>
                  <option value="Perlu Perbaikan">Perlu Perbaikan</option>
                  <option value="Rusak">Rusak</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Penanggung Jawab</label>
                <input
                  type="text"
                  value={responsiblePerson}
                  onChange={(e) => setResponsiblePerson(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Deskripsi / Spesifikasi</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Foto Aset</label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A]"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Ambil Foto Kamera
                </button>
                <button
                  type="button"
                  disabled={compressingGallery}
                  onClick={() => galleryInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {compressingGallery ? 'Mengompresi...' : 'Pilih Dari Galeri'}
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
                  {assetPhotos.length} foto terlampir (auto-compress)
                </span>
              </div>
              {assetPhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-2.5 max-h-40 overflow-y-auto pr-1">
                  {assetPhotos.map((photo, idx) => (
                    <div
                      key={`${photo.fileName}-${idx}`}
                      className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 aspect-square bg-slate-100 dark:bg-slate-900"
                    >
                      <img
                        src={photo.dataUrl}
                        alt={photo.fileName}
                        onClick={() => setPhotoViewerPhotos([photo])}
                        className="w-full h-full object-cover cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => setAssetPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        title="Hapus foto"
                        className="absolute top-1 right-1 p-1 rounded-full bg-rose-600 text-white shadow hover:bg-rose-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Simpan Aset</button>
            </div>
          </form>
        </div>
      )}

      {/* Photo Viewer Modal */}
      {photoViewerPhotos && photoViewerPhotos.length > 0 && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setPhotoViewerPhotos(null)}
        >
          <div
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#0B1528] p-5 space-y-3 shadow-2xl my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                Foto Aset ({photoViewerPhotos.length} Foto)
              </h3>
              <button
                type="button"
                onClick={() => setPhotoViewerPhotos(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[75vh] overflow-y-auto">
              {photoViewerPhotos.map((p, idx) => (
                <div key={`${p.fileName}-${idx}`} className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
                  <img src={p.dataUrl} alt={p.fileName} className="w-full h-64 object-contain bg-slate-950/90" />
                  <div className="px-3 py-1.5 text-[11px] text-slate-500 flex items-center justify-between bg-slate-50 dark:bg-slate-900">
                    <span className="truncate">{p.fileName}</span>
                    {p.sizeBytes > 0 && (
                      <span className="font-mono shrink-0 ml-2">{Math.round(p.sizeBytes / 1024)} KB</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Transfer Modal */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleTransfer} className="w-full max-w-md rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Mutasi Aset {transferTarget.assetCode}</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">Lokasi Tujuan</label>
              <select
                value={toLocation}
                onChange={(e) => setToLocation(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {ASSET_FLOOR_LOCATIONS.map((floor) => (
                  <option key={floor} value={floor}>{floor}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">User Tujuan</label>
              <input
                type="text"
                value={toDepartment}
                onChange={(e) => setToDepartment(e.target.value)}
                placeholder="Masukkan nama user tujuan"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Keterangan Mutasi</label>
              <input
                type="text"
                value={transferNotes}
                onChange={(e) => setTransferNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setTransferTarget(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Proses Mutasi</button>
            </div>
          </form>
        </div>
      )}

      {/* Maintenance Modal */}
      {maintTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleMaint} className="w-full max-w-md rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Pemeliharaan {maintTarget.assetCode}</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">Jenis Perbaikan / Servis</label>
              <input type="text" required value={maintType} onChange={(e) => setMaintType(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Vendor</label>
                <input type="text" value={maintVendor} onChange={(e) => setMaintVendor(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Estimasi Biaya (Rp)</label>
                <input type="number" value={maintCost} onChange={(e) => setMaintCost(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Catatan</label>
              <input type="text" value={maintNotes} onChange={(e) => setMaintNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setMaintTarget(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Simpan Pemeliharaan</button>
            </div>
          </form>
        </div>
      )}

      {/* Camera Capture Modal (Integrated, Auto-Compress) */}
      <CameraCaptureModal
        open={cameraOpen}
        title="Foto Aset Non Medis"
        subtitle="Ambil foto aset langsung melalui kamera terintegrasi (auto-compress JPEG)."
        filePrefix="aset_non_medis"
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />

      <ConfirmDialog
        open={Boolean(disposeTarget)}
        title="Penghapusan Aset (Disposal)"
        description={`Aset ${disposeTarget?.assetCode} (${disposeTarget?.name}) akan ditandai berstatus Dihapuskan dan tetap tersimpan dalam arsip audit.`}
        confirmLabel="Ya, Hapuskan Aset"
        danger
        onConfirm={handleDispose}
        onCancel={() => setDisposeTarget(null)}
      />
    </div>
  );
}
