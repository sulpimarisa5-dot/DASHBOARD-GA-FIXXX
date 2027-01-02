import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import {
  ArrowRightLeft,
  Camera,
  Download,
  Eye,
  ImagePlus,
  Lock,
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
import { exportRowsToExcel, exportRowsToPdf } from '../../../utils/exportUtils';
import {
  exportActiveAssetsExcel,
  exportAllAssetsExcel,
  exportAssetTransfersExcel,
  exportDisposedAssetsExcel,
  type AssetAuditLiteRecord,
} from '../../../utils/assetReportsExcel';
import { exportAssetMaintenancePdf } from '../../../utils/assetMaintenancePdf';
import { exportAssetDisposalPdf } from '../../../utils/assetDisposalPdf';
import {
  DATA_MUTATED_EVENT,
  loadLocalCollection,
  loadLocalErpDb,
  saveLocalCollection,
  saveLocalErpDb,
} from '../../../utils/localErpStore';
import { REMOTE_SYNC_EVENT } from '../../../utils/realtimeSync';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../../utils/imageCompress';
import { AssetAuditWorkspace } from '../AssetAuditWorkspace';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { ConfirmDialog } from '../ConfirmDialog';
import { FacilityTourHistoryPanel } from '../FacilityTourHistoryPanel';
import { SignaturePad } from '../SignaturePad';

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

interface SerahTerimaParty {
  name: string;
  nik: string;
  jabatan: string;
  lantai: string;
  unit: string;
  // Ruang tujuan (khusus Pihak Yang Menerima, opsional): dipakai memperbarui
  // locationNote aset saat mutasi agar Ruang audit berikutnya tidak basi.
  ruang?: string;
}

interface SerahTerimaItem {
  name: string;
  code: string;
  merk: string;
  tipe: string;
  serialNumber: string;
  condition: 'Baik' | 'Rusak';
  notes: string;
}

interface SerahTerimaNoteRow {
  no: string;
  text: string;
}

const emptyParty = (): SerahTerimaParty => ({ name: '', nik: '', jabatan: '', lantai: '', unit: '', ruang: '' });
const emptySerahTerimaItem = (): SerahTerimaItem => ({
  name: '',
  code: '',
  merk: '',
  tipe: '',
  serialNumber: '',
  condition: 'Baik',
  notes: '',
});

/** Format kolom Harga Beli sebagai Rupiah, mis. 1500000 -> "Rp 1.500.000". */
function formatRupiahInput(raw: string | number): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return '';
  return `Rp ${Number(digits).toLocaleString('id-ID')}`;
}

function parseRupiahInput(raw: string): number {
  return Number(String(raw ?? '').replace(/[^0-9]/g, '')) || 0;
}

export function AssetManagementModule({
  token,
  roleCode,
  permissions,
  userName,
  onChecklistChanged,
}: AssetManagementModuleProps) {
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [transfers, setTransfers] = useState<AssetTransferRecord[]>([]);
  const [maintenance, setMaintenance] = useState<AssetMaintenanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [subMenu, setSubMenu] = useState<'rekap'|'audit'>('rekap');
  const [tab, setTab] = useState<'all' | 'active' | 'transfers' | 'maintenance' | 'nonactive' | null>(null);

  const [search, setSearch] = useState('');
  const [floorFilter, setFloorFilter] = useState('ALL');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [wrenchChoiceTarget, setWrenchChoiceTarget] = useState<AssetRecord | null>(null);
  const [pemusnahanTarget, setPemusnahanTarget] = useState<AssetRecord | null>(null);
  const [pemusnahan, setPemusnahan] = useState({
    keterangan: '',
    tanggalPemeriksaan: '',
    tanggalPemusnahan: '',
    unitPemilik: '',
    lokasi: '',
    penanggungJawab: '',
    nomorBeritaAcara: '',
    alasan: '',
    beritaAcaraPdf: '',
    senderSignName: '',
    senderSignature: '',
    receiverSignName: '',
    receiverSignature: '',
  });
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
  const [jenisAset, setJenisAset] = useState('Moving');
  const [condition, setCondition] = useState<AssetRecord['condition']>('Baik');
  const [responsiblePerson, setResponsiblePerson] = useState('');
  const [description, setDescription] = useState('');
  const [assetType, setAssetType] = useState('');
  const [specification, setSpecification] = useState('');
  const [supplier, setSupplier] = useState('');
  const [serialNumberNew, setSerialNumberNew] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [regSenderName, setRegSenderName] = useState('');
  const [regSenderSignature, setRegSenderSignature] = useState('');
  const [regReceiverName, setRegReceiverName] = useState('');
  const [regReceiverSignature, setRegReceiverSignature] = useState('');
  const [disposalView, setDisposalView] = useState<AssetRecord | null>(null);
  const [purchaseValue, setPurchaseValue] = useState('');
  const [assetPhotos, setAssetPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [compressingGallery, setCompressingGallery] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Transfer form
  const [toLocation, setToLocation] = useState<string>(ASSET_FLOOR_LOCATIONS[0]);
  const [toDepartment, setToDepartment] = useState('');
  const [transferNotes, setTransferNotes] = useState('');

  // Form Tambah Mutasi Aset (Form Serah Terima Aset Non-Medis)
  const [mutasiOpen, setMutasiOpen] = useState(false);
  const [senderParty, setSenderParty] = useState<SerahTerimaParty>(emptyParty);
  const [receiverParty, setReceiverParty] = useState<SerahTerimaParty>(emptyParty);
  const [serahTerimaItem, setSerahTerimaItem] = useState<SerahTerimaItem>(
    emptySerahTerimaItem(),
  );
  const [mutasiPhotos, setMutasiPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [mutasiCameraOpen, setMutasiCameraOpen] = useState(false);
  const [serahTerimaNotes, setSerahTerimaNotes] = useState<SerahTerimaNoteRow[]>([
    { no: '', text: '' },
  ]);
  const [senderSignature, setSenderSignature] = useState('');
  const [senderSignName, setSenderSignName] = useState('');
  const [receiverSignature, setReceiverSignature] = useState('');
  const [receiverSignName, setReceiverSignName] = useState('');
  const [approverName, setApproverName] = useState('');
  const [approverSignature, setApproverSignature] = useState('');
  const [mutasiLocked, setMutasiLocked] = useState(false);
  // Kunci per kolom: Lantai/Unit pengirim hanya terkunci bila nilai aset sumbernya terisi;
  // bila kosong kolom tetap bisa diisi manual (dan wajib terisi saat Simpan).
  const [senderAutoLocked, setSenderAutoLocked] = useState<{ lantai: boolean; unit: boolean }>({ lantai: false, unit: false });
  const [mutasiFullyLocked, setMutasiFullyLocked] = useState(false);
  const [mutasiSnapshotId, setMutasiSnapshotId] = useState('');
  const [signDate, setSignDate] = useState(() => getTodayIso());
  const [savingMutasi, setSavingMutasi] = useState(false);

  // Maint form
  const [maintType, setMaintType] = useState('');
  const [maintVendor, setMaintVendor] = useState('');
  const [maintCost, setMaintCost] = useState('');
  const [maintNotes, setMaintNotes] = useState('');
  const [maintPhotos, setMaintPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [maintCameraOpen, setMaintCameraOpen] = useState(false);

  // In-app PDF preview (supports merged Berita Acara draft pages)
  const [pdfPreview, setPdfPreview] = useState<{ url: string; fileName: string } | null>(null);
  const closePdfPreview = () => {
    setPdfPreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const canCreate = hasModulePermission(roleCode, permissions, 'assets', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'assets', 'edit');

  const unitOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of assets) {
      const u = (a.departmentName || '').trim();
      if (u) set.add(u);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [assets]);

  const renderFloorUnitDropdowns = () => (
    <>
      <select
        aria-label="Dropdown Lantai"
        value={floorFilter}
        onChange={(e) => { setFloorFilter(e.target.value); setPage(1); }}
        className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
      >
        <option value="ALL">Semua Lantai</option>
        {ASSET_FLOOR_LOCATIONS.map((floor) => (
          <option key={floor} value={floor}>{floor}</option>
        ))}
      </select>
      <select
        aria-label="Dropdown Unit"
        value={unitFilter}
        onChange={(e) => { setUnitFilter(e.target.value); setPage(1); }}
        className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
      >
        <option value="ALL">Semua Unit</option>
        {unitOptions.map((u) => (
          <option key={u} value={u}>{u}</option>
        ))}
      </select>
    </>
  );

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
    const handleLiveRefresh = () => {
      void load();
    };
    window.addEventListener(DATA_MUTATED_EVENT, handleLiveRefresh);
    window.addEventListener(REMOTE_SYNC_EVENT, handleLiveRefresh);
    return () => {
      window.removeEventListener(DATA_MUTATED_EVENT, handleLiveRefresh);
      window.removeEventListener(REMOTE_SYNC_EVENT, handleLiveRefresh);
    };
  }, [load]);

  const filtered = useMemo(() => {
    return assets.filter((a) => {
      if (tab === 'active' && a.status === 'Dihapuskan') return false;
      if (tab === 'nonactive' && a.status !== 'Dihapuskan') return false;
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
      if (floorFilter !== 'ALL' && a.locationName !== floorFilter) return false;
      if (unitFilter !== 'ALL' && (a.departmentName || '').trim() !== unitFilter) return false;
      return true;
    });
  }, [assets, search, floorFilter, unitFilter, tab]);

  const pageSize = 8;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const assetByCode = useMemo(() => new Map(assets.map((a) => [a.assetCode, a])), [assets]);
  const matchesAssetFilters = (assetCode: string, assetName: string) => {
    const a = assetByCode.get(assetCode);
    if (floorFilter !== 'ALL' && a?.locationName !== floorFilter) return false;
    if (unitFilter !== 'ALL' && a?.departmentName !== unitFilter) return false;
    const q = search.trim().toLowerCase();
    return !q || assetCode.toLowerCase().includes(q) || assetName.toLowerCase().includes(q);
  };
  const filteredTransfers = transfers.filter((t) => matchesAssetFilters(t.assetCode, t.assetName));
  const filteredMaintenance = maintenance.filter((m) => matchesAssetFilters(m.assetCode, m.assetName));
  const formatMutasiCatatan = (t: { assetName?: string; notes?: string }) => {
    const notes = t.notes || '';
    const grab = (label: string) => { const m = notes.match(new RegExp(label + ': ([^·]+)')); return m ? m[1].trim() : ''; };
    const parts = [
      t.assetName ? `Nama Aset: ${t.assetName}` : '',
      grab('Merk') ? `Merk: ${grab('Merk')}` : '',
      grab('Tipe') ? `Tipe: ${grab('Tipe')}` : '',
      grab('No\\. Seri') ? `No. Seri: ${grab('No\\. Seri')}` : '',
      grab('Kondisi') ? `Kondisi: ${grab('Kondisi')}` : '',
      grab('Catatan/Kelengkapan') ? `Catatan Kelengkapan Aset: ${grab('Catatan/Kelengkapan')}` : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : '-';
  };
  const parseParty = (notes: string, label: string) =>
    notes.match(new RegExp(`${label}: ([^·(]+)`))?.[1]?.trim() || '-';
  const renderSearchRow = () => (
    <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3">
      <div className="relative flex-1 min-w-[200px]">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input type="text" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Cari kode aset, nama, merk, lokasi, unit, atau PIC..." className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
      </div>
      {renderFloorUnitDropdowns()}
    </div>
  );

  // Data menyusut (hapus/filter/remote) tidak meninggalkan halaman kosong:
  // halaman efektif di-clamp ke totalPages dan state diselaraskan.
  const safePage = Math.min(Math.max(1, page), totalPages);
  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);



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
    setResponsiblePerson('');
    setDescription('');
    setAssetType('');
    setSpecification('');
    setSupplier('');
    setSerialNumberNew('');
    setQuantity('1');
    setRegSenderName('');
    setRegSenderSignature('');
    setRegReceiverName('');
    setRegReceiverSignature('');
    setPurchaseValue('');
    setAssetPhotos([]);
    setCreateOpen(true);
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedQty = Math.floor(Number(quantity));
    if (
      ![
        name,
        assetCode,
        brand,
        assetType,
        specification,
        supplier,
        purchaseValue,
        locationName,
        departmentName,
        locationNote,
        responsiblePerson,
        serialNumberNew,
        regSenderName,
        regReceiverName,
      ].every((v) => v.trim()) ||
      assetPhotos.length === 0 ||
      !regSenderSignature ||
      !regReceiverSignature
    ) {
      setError(
        'Semua kolom Registrasi Aset wajib terisi, termasuk Foto Aset, serta Nama dan Tanda Tangan Pihak Serah & Pihak Penerima.',
      );
      return;
    }
    try {
      await erpApi.createAsset(token, {
        assetCode: assetCode.trim(),
        name: name.trim(),
        categoryId: '',
        categoryName: brand.trim(),
        assetType: assetType.trim(),
        specification: specification.trim(),
        supplier: supplier.trim(),
        serialNumber: serialNumberNew.trim(),
        quantity: parsedQty,
        senderName: regSenderName.trim(),
        senderSignature: regSenderSignature,
        receiverName: regReceiverName.trim(),
        receiverSignature: regReceiverSignature,
        locationName,
        locationNote: locationNote.trim(),
        departmentName: departmentName.trim(),
        purchaseDate,
        purchaseValue: parseRupiahInput(purchaseValue),
        condition,
        responsiblePerson: responsiblePerson.trim(),
        description: `Jenis Aset: ${jenisAset}${description.trim() ? ` | ${description.trim()}` : ''}`,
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
      setAssetType('');
      setSpecification('');
      setSupplier('');
      setSerialNumberNew('');
      setQuantity('1');
      setRegSenderName('');
      setRegSenderSignature('');
      setRegReceiverName('');
      setRegReceiverSignature('');
      setPurchaseValue('');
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
      // Ruang lama tidak berlaku di lokasi tujuan; kosongkan agar tidak basi di audit.
      await erpApi.updateAsset(token, transferTarget.id, { locationNote: '' });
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
    setError(null);
    const parsedCost = parseRupiahInput(maintCost);
    if (!maintType.trim() || !maintVendor.trim() || !maintCost.trim() || parsedCost <= 0 || !maintNotes.trim()) {
      setError('Semua kolom Pemeliharaan Aset Non Medis wajib terisi.');
      return;
    }
    try {
      await erpApi.addAssetMaintenance(token, maintTarget.id, {
        maintenanceType: maintType.trim(),
        vendor: maintVendor.trim(),
        cost: parsedCost,
        status: 'Proses',
        notes: maintNotes.trim(),
        photos: maintPhotos,
      });
      setMaintTarget(null);
      setMaintType('');
      setMaintVendor('');
      setMaintCost('');
      setMaintNotes('');
      setMaintPhotos([]);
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

  const openMutasiModal = () => {
    setError(null);
    setSenderParty(emptyParty());
    setReceiverParty(emptyParty());
    setSerahTerimaItem(emptySerahTerimaItem());
    setMutasiPhotos([]);
    setSerahTerimaNotes([{ no: '', text: '' }]);
    setSenderSignature('');
    setSenderSignName('');
    setReceiverSignature('');
    setReceiverSignName('');
    setApproverName('');
    setApproverSignature('');
    setMutasiLocked(false); setSenderAutoLocked({ lantai: false, unit: false });
    setMutasiFullyLocked(false);
    setMutasiSnapshotId('');
    setSignDate(getTodayIso());
    setMutasiOpen(true);
  };

  const openMutasiFromTransfer = (t: AssetTransferRecord) => {
    setError(null);
    setSenderAutoLocked({ lantai: false, unit: false });
    const safeParse = <T,>(raw: string | undefined, fallback: T): T => {
      if (!raw) return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    };
    const notesStr = t.notes || '';
    const extractField = (label: string): string => {
      const re = new RegExp(`${label}:\\s*([^·]+)`, 'i');
      const hit = notesStr.match(re);
      return hit?.[1]?.trim() || '';
    };
    const parsePartyDetail = (
      label: string,
      fallbackName: string,
      fallbackFloor: string,
      fallbackUnit: string,
    ): SerahTerimaParty => {
      const raw = extractField(label);
      const paren = raw.match(/^(.+?)\s*\(([^)]*)\)\s*$/);
      if (paren) {
        const parts = paren[2].split(',').map((p) => p.trim());
        return {
          name: paren[1].trim() || fallbackName,
          nik: parts[0] && parts[0] !== '-' ? parts[0] : '',
          jabatan: parts[1] && parts[1] !== '-' ? parts[1] : '',
          lantai: fallbackFloor,
          unit: (parts[2] && parts[2] !== '-' ? parts[2] : '') || fallbackUnit,
        };
      }
      return {
        name: raw || fallbackName,
        nik: '',
        jabatan: '',
        lantai: fallbackFloor,
        unit: fallbackUnit,
      };
    };

    const m = notesStr.match(/Snapshot:\s*([^·\s]+)/i);
    const snapshotIdFromNote = m?.[1]?.trim() || '';
    const allSnaps = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
    const matchedAsset = assets.find(
      (a) => a.assetCode.trim().toUpperCase() === (t.assetCode || '').trim().toUpperCase(),
    );

    const snap =
      (snapshotIdFromNote ? allSnaps.find((x) => x.id === snapshotIdFromNote) : undefined) ||
      allSnaps.find((x) => {
        if (x.kind !== 'mutasi') return false;
        const parsedItem = safeParse<Partial<SerahTerimaItem>>(x.item, {});
        return (
          (parsedItem.code || '').trim().toUpperCase() === (t.assetCode || '').trim().toUpperCase() &&
          (x.signDate || '') === (t.transferDate || '')
        );
      });

    if (snap) {
      const parsedItem = safeParse<Partial<SerahTerimaItem>>(snap.item, {});
      const parsedNotes = safeParse<Array<{ no: string; text: string }>>(snap.notesList, []);
      const parsedPhotos = safeParse<MortuaryDocumentationPhoto[]>(snap.photos, []);
      const nextSender = {
        ...emptyParty(),
        ...safeParse<Partial<SerahTerimaParty>>(snap.senderParty, {}),
      };
      const nextReceiver = {
        ...emptyParty(),
        ...safeParse<Partial<SerahTerimaParty>>(snap.receiverParty, {}),
      };
      setSenderParty(nextSender);
      setReceiverParty(nextReceiver);
      setSerahTerimaItem({
        ...emptySerahTerimaItem(),
        ...parsedItem,
        code: parsedItem.code || t.assetCode || '',
        name: parsedItem.name || t.assetName || matchedAsset?.name || '',
      });
      setSerahTerimaNotes(parsedNotes.length > 0 ? parsedNotes : [{ no: '', text: '' }]);
      setSignDate(snap.signDate || t.transferDate || getTodayIso());
      setSenderSignName(snap.senderSignName || nextSender.name || '');
      setSenderSignature(snap.senderSignature || '');
      setReceiverSignName(snap.receiverSignName || nextReceiver.name || '');
      setReceiverSignature(snap.receiverSignature || '');
      setApproverName(snap.approverName || '');
      setApproverSignature(snap.approverSignature || '');
      setMutasiPhotos(
        parsedPhotos.length > 0
          ? parsedPhotos
          : Array.isArray(t.photos)
            ? t.photos
            : [],
      );
      setMutasiSnapshotId(snap.id);
      const isFullyComplete = Boolean(
        (snap.senderSignName || '').trim() &&
          (snap.senderSignature || '').trim() &&
          (snap.receiverSignName || '').trim() &&
          (snap.receiverSignature || '').trim() &&
          (snap.approverName || '').trim() &&
          (snap.approverSignature || '').trim(),
      );
      setMutasiLocked(true);
      setMutasiFullyLocked(isFullyComplete);
      setMutasiOpen(true);
      return;
    }

    // Fallback: reconstruct form directly from transfer row + asset master data
    const senderInfo = parsePartyDetail(
      'Menyerahkan',
      t.transferredBy || '',
      t.fromLocation || '',
      t.fromDepartment || '',
    );
    const receiverInfo = parsePartyDetail(
      'Menerima',
      '',
      t.toLocation || '',
      t.toDepartment || '',
    );
    const rawCatatan = extractField('Catatan/Kelengkapan');
    const parsedNotesList = rawCatatan
      ? rawCatatan.split(';').map((entry) => {
          const idx = entry.indexOf(':');
          if (idx >= 0) {
            const no = entry.slice(0, idx).trim();
            return { no: no === '-' ? '' : no, text: entry.slice(idx + 1).trim() };
          }
          return { no: '', text: entry.trim() };
        })
      : [{ no: '', text: '' }];
    const kondisiRaw = extractField('Kondisi');
    const conditionVal: SerahTerimaItem['condition'] =
      kondisiRaw === 'Rusak' || matchedAsset?.condition === 'Rusak' ? 'Rusak' : 'Baik';

    setSenderParty(senderInfo);
    setReceiverParty(receiverInfo);
    setSerahTerimaItem({
      code: t.assetCode || '',
      name: t.assetName || matchedAsset?.name || '',
      merk: extractField('Merk') || matchedAsset?.categoryName || '',
      tipe: extractField('Tipe') || matchedAsset?.assetType || '',
      serialNumber: extractField('No\\. Seri') || matchedAsset?.serialNumber || '',
      condition: conditionVal,
      notes: extractField('Keterangan') || '',
    });
    setSerahTerimaNotes(parsedNotesList.length > 0 ? parsedNotesList : [{ no: '', text: '' }]);
    setSignDate(t.transferDate || getTodayIso());
    setSenderSignName(extractField('TTD Yang Menyerahkan') || senderInfo.name || '');
    setSenderSignature('');
    setReceiverSignName(extractField('TTD Yang Menerima') || receiverInfo.name || '');
    setReceiverSignature('');
    setApproverName(extractField('Mengetahui') || '');
    setApproverSignature('');
    setMutasiPhotos(Array.isArray(t.photos) ? t.photos : []);
    setMutasiSnapshotId(snapshotIdFromNote || `mutasi-${t.id}`);
    setMutasiLocked(true);
    setMutasiFullyLocked(false);
    setMutasiOpen(true);
  };

  const updateSerahTerimaItem = (patch: Partial<SerahTerimaItem>) => {
    if (patch.code !== undefined) {
      const found = assets.find((a) => a.assetCode.trim().toUpperCase() === patch.code!.trim().toUpperCase());
      if (found) {
        // Hanya kolom yang nilainya ada di aset sumber yang dikunci; yang kosong
        // (Lantai/Unit) tetap editable agar bisa dilengkapi manual.
        setSenderAutoLocked({
          lantai: Boolean((found.locationName || '').trim()),
          unit: Boolean((found.departmentName || '').trim()),
        });
        setSenderParty((prev) => ({ ...prev, unit: found.departmentName || '', lantai: found.locationName || '' }));
        setSerahTerimaItem((prev) => ({ ...prev, ...patch, name: found.name || '', merk: (found as any).brand || found.categoryName || '', tipe: (found as any).model || found.assetType || '', serialNumber: found.serialNumber || '', condition: found.condition === 'Rusak' ? 'Rusak' : 'Baik' }));
        return;
      }
      // Kode diubah/dikosongkan setelah sebelumnya ter-autofill dari aset terdaftar:
      // bersihkan & buka kunci rincian hasil autofill + Lantai/Unit pengirim agar
      // tidak ada data aset lama yang tertinggal/terkunci saat koreksi kode.
      const prevCode = serahTerimaItem.code.trim().toUpperCase();
      const wasAutofilled =
        Boolean(prevCode) &&
        prevCode !== patch.code.trim().toUpperCase() &&
        (assets.some((a) => a.assetCode.trim().toUpperCase() === prevCode) ||
          senderAutoLocked.lantai ||
          senderAutoLocked.unit);
      if (wasAutofilled) {
        setSenderAutoLocked({ lantai: false, unit: false });
        setSenderParty((prev) => ({ ...prev, lantai: '', unit: '' }));
        setSerahTerimaItem((prev) => ({
          ...prev,
          ...patch,
          name: '',
          merk: '',
          tipe: '',
          serialNumber: '',
          condition: 'Baik',
        }));
        return;
      }
    }
    setSerahTerimaItem((prev) => ({ ...prev, ...patch }));
  };

  const handleMutasiCameraCapture = (photo: CompressedCameraPhoto) => {
    setMutasiPhotos((prev) => [
      ...prev,
      { dataUrl: photo.dataUrl, fileName: photo.fileName, sizeBytes: photo.sizeBytes },
    ]);
    setMutasiCameraOpen(false);
  };

  const bAutolock = (() => { const f = assets.find((a)=>a.assetCode.trim().toUpperCase()===serahTerimaItem.code.trim().toUpperCase()); return Boolean(f && serahTerimaItem.name && serahTerimaItem.merk && serahTerimaItem.tipe && serahTerimaItem.serialNumber); })();
  const handleSaveMutasi = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mutasiFullyLocked) return;
    if (mutasiLocked) {
      if (!approverName.trim() || !approverSignature) {
        setError('Nama dan Tanda Tangan Mengetahui wajib dilengkapi untuk mengunci draft mutasi.');
        return;
      }
      setSavingMutasi(true);
      try {
        const all = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
        const targetId = mutasiSnapshotId || `mutasi-${Date.now()}`;
        const trimmedApprover = approverName.trim();
        const normalizedCode = (serahTerimaItem.code || '').trim().toUpperCase();
        const matchesDraftSnap = (x: Record<string, string>) => {
          if (x.id === targetId) return true;
          if (x.kind !== 'mutasi' || !normalizedCode) return false;
          try {
            const parsed = JSON.parse(x.item || '{}') as { code?: string };
            return (
              (parsed.code || '').trim().toUpperCase() === normalizedCode &&
              (x.signDate || '') === (signDate || '') &&
              (!(x.approverName || '').trim() || !(x.approverSignature || '').trim())
            );
          } catch {
            return false;
          }
        };
        const exists = all.some(matchesDraftSnap);
        const next = exists
          ? all.map((x) =>
              matchesDraftSnap(x)
                ? { ...x, approverName: trimmedApprover, approverSignature }
                : x,
            )
          : [
              {
                id: targetId,
                kind: 'mutasi',
                senderParty: JSON.stringify(senderParty),
                receiverParty: JSON.stringify(receiverParty),
                item: JSON.stringify(serahTerimaItem),
                notesList: JSON.stringify(serahTerimaNotes),
                signDate,
                senderSignName,
                senderSignature,
                receiverSignName,
                receiverSignature,
                approverName: trimmedApprover,
                approverSignature,
                photos: JSON.stringify(mutasiPhotos),
              },
              ...all,
            ];
        saveLocalCollection('parkingCardSignatures', next);
        const db = loadLocalErpDb();
        const allTransfers = Array.isArray(db.assetTransfers) ? db.assetTransfers : [];
        let transferUpdated = false;
        const nextTransfers = allTransfers.map((tr) => {
          const noteStr = tr.notes || '';
          const matchesSnap = targetId && noteStr.includes(`Snapshot: ${targetId}`);
          const matchesAssetDate =
            (tr.assetCode || '').trim().toUpperCase() ===
              (serahTerimaItem.code || '').trim().toUpperCase() &&
            (tr.transferDate || '') === (signDate || '');
          if (!matchesSnap && !matchesAssetDate) return tr;
          if (noteStr.includes(`Mengetahui: ${trimmedApprover}`) && noteStr.includes(`Snapshot: ${targetId}`)) return tr;
          transferUpdated = true;
          const cleaned = noteStr
            .split(' · ')
            .filter((part) => !/^Mengetahui:/i.test(part.trim()) && !/^Snapshot:/i.test(part.trim()));
          cleaned.push(`Mengetahui: ${trimmedApprover}`);
          cleaned.push(`Snapshot: ${targetId}`);
          return { ...tr, notes: cleaned.filter(Boolean).join(' · ') };
        });
        if (transferUpdated) {
          db.assetTransfers = nextTransfers;
          saveLocalErpDb(db, 'asset-transfer-approver');
        }
        setMutasiFullyLocked(true);
        setMutasiOpen(false);
        await load();
        await onChecklistChanged?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal menyimpan tanda tangan Mengetahui.');
      } finally {
        setSavingMutasi(false);
      }
      return;
    }
    const item = serahTerimaItem;
    if (!signDate || !item.name.trim() || !item.code.trim() || !item.merk.trim() || !item.tipe.trim() || !item.serialNumber.trim() || !item.notes.trim()) {
      setError('Kolom A. Rincian Aset Non-Medis wajib terisi semuanya.');
      return;
    }
    const partyFields = [senderParty, receiverParty].flatMap((pt) => [pt.name, pt.nik, pt.jabatan, pt.lantai, pt.unit]);
    if (partyFields.some((v) => !v.trim())) {
      setError('Kolom B. Pihak Serah - Terima wajib terisi semuanya (termasuk Lantai dan Unit).');
      return;
    }
    if (!senderSignName.trim() || !senderSignature || !receiverSignName.trim() || !receiverSignature) {
      setError('Kolom D. Tanda Tangan Yang Menerima dan Yang Menyerahkan wajib terisi.');
      return;
    }
    if (mutasiPhotos.length === 0) {
      setError('Bukti Dokumentasi wajib diisi. Upload foto terlebih dahulu sebelum menyimpan.');
      return;
    }
    const catatanText = serahTerimaNotes
      .filter((n) => n.no.trim() || n.text.trim())
      .map((n) => `${n.no.trim() || '-'}: ${n.text.trim()}`)
      .join('; ');
    setSavingMutasi(true);
    try {
      const snapshotId = `mutasi-${Date.now()}`;
      const snap = { id: snapshotId, kind:'mutasi', senderParty: JSON.stringify(senderParty), receiverParty: JSON.stringify(receiverParty), item: JSON.stringify(serahTerimaItem), notesList: JSON.stringify(serahTerimaNotes), signDate, senderSignName, senderSignature, receiverSignName, receiverSignature, approverName, approverSignature, photos: JSON.stringify(mutasiPhotos) };
      saveLocalCollection('parkingCardSignatures', [snap, ...loadLocalCollection<Record<string,string>>('parkingCardSignatures')]);
      // Aset dicari HANYA dari Kode Inventaris (bukan Nama Aset, agar nama lama
      // hasil autofill tidak menemukan aset lama setelah kode dikoreksi); bila
      // belum terdaftar, aset dibuat dulu dari rincian yang diinput, lalu dimutasi.
      const norm = (v: string) => v.trim().toUpperCase();
      let asset = assets.find(
        (a) => item.code.trim() && norm(a.assetCode) === norm(item.code),
      );
      const senderFloor = senderParty.lantai.trim();
      const senderUnit = senderParty.unit.trim();
      const receiverFloor = receiverParty.lantai.trim();
      const receiverUnit = receiverParty.unit.trim();
      if (!asset) {
        const created = await erpApi.createAsset(token, {
          assetCode: item.code.trim(),
          name: item.name.trim(),
          categoryId: '',
          categoryName: item.merk.trim(),
          assetType: item.tipe.trim(),
          serialNumber: item.serialNumber.trim(),
          locationName: senderFloor || ASSET_FLOOR_LOCATIONS[0],
          departmentName: senderUnit || 'GA',
          purchaseDate: signDate,
          purchaseValue: 0,
          condition: item.condition,
          responsiblePerson: senderParty.name.trim(),
          description: '',
          photoUrl: mutasiPhotos[0]?.dataUrl ?? '',
          photos: mutasiPhotos,
        });
        asset = {
          id: created.id,
          assetCode: created.assetCode,
          name: item.name.trim(),
          locationName: senderFloor || ASSET_FLOOR_LOCATIONS[0],
          departmentName: senderUnit || 'GA',
          photos: mutasiPhotos,
        } as AssetRecord;
      }
      const notes = [
        'Form Serah Terima Aset Non-Medis',
        `Menyerahkan: ${senderParty.name.trim()} (${senderParty.nik.trim() || '-'}, ${senderParty.jabatan.trim() || '-'}, ${senderUnit || '-'})`,
        `Menerima: ${receiverParty.name.trim()} (${receiverParty.nik.trim() || '-'}, ${receiverParty.jabatan.trim() || '-'}, ${receiverUnit})`,
        receiverParty.ruang?.trim() ? `Ruang Penerima: ${receiverParty.ruang.trim()}` : '',
        item.merk.trim() ? `Merk: ${item.merk.trim()}` : '',
        item.tipe.trim() ? `Tipe: ${item.tipe.trim()}` : '',
        item.serialNumber.trim() ? `No. Seri: ${item.serialNumber.trim()}` : '',
        `Kondisi: ${item.condition}`,
        item.notes.trim() ? `Keterangan: ${item.notes.trim()}` : '',
        catatanText ? `Catatan/Kelengkapan: ${catatanText}` : '',
        mutasiPhotos.length > 0 ? `Bukti dokumentasi: ${mutasiPhotos.length} foto` : '',
        senderSignName.trim() ? `TTD Yang Menyerahkan: ${senderSignName.trim()}` : '',
        receiverSignName.trim() ? `TTD Yang Menerima: ${receiverSignName.trim()}` : '',
        approverName.trim() ? `Mengetahui: ${approverName.trim()}` : '',
        `Tanggal tanda tangan: ${signDate}`,
        `Snapshot: ${snapshotId}`,
      ]
        .filter(Boolean)
        .join(' · ');
      await erpApi.transferAsset(token, asset.id, {
        fromLocation: senderFloor || asset.locationName,
        fromDepartment: senderUnit || asset.departmentName,
        toLocation: receiverFloor || asset.locationName,
        toDepartment: receiverUnit,
        transferredBy: senderParty.name.trim(),
        transferDate: signDate,
        notes,
        photos: mutasiPhotos,
      });
      const existingPhotos = asset.photos ?? [];
      await erpApi.updateAsset(token, asset.id, {
        name: item.name.trim(),
        categoryName: item.merk.trim() || asset.categoryName,
        assetType: item.tipe.trim(),
        serialNumber: item.serialNumber.trim(),
        condition: item.condition,
        locationName: receiverFloor || asset.locationName,
        departmentName: receiverUnit || asset.departmentName,
        // Ruang mengikuti ruang penerima bila diisi; bila tidak, dikosongkan agar
        // Ruang lama tidak tampil terkunci/basi pada Audit Aset berikutnya.
        locationNote: receiverParty.ruang?.trim() || '',
        responsiblePerson: receiverParty.name.trim(),
        photos: [...existingPhotos, ...mutasiPhotos],
        photoUrl: existingPhotos[0]?.dataUrl ?? mutasiPhotos[0]?.dataUrl ?? asset.photoUrl ?? '',
      });
      setMutasiOpen(false);
      setTab('transfers');
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan mutasi aset.');
    } finally {
      setSavingMutasi(false);
    }
  };

  const normalizeCode = (v?: string) => (v || '').trim().toUpperCase();
  const resolveTransferWithParties = (t: AssetTransferRecord): AssetTransferRecord => {
    const snapMatch = (t.notes || '').match(/Snapshot:\s*([^·\s]+)/i);
    const snapId = snapMatch?.[1]?.trim() || '';
    const snaps = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
    const codeKey = normalizeCode(t.assetCode);
    const snap =
      (snapId ? snaps.find((x) => x.id === snapId) : undefined) ||
      snaps.find((x) => {
        if (x.kind !== 'mutasi') return false;
        try {
          const parsedItem = JSON.parse(x.item || '{}') as { code?: string };
          return (
            normalizeCode(parsedItem.code) === codeKey &&
            (x.signDate || '') === (t.transferDate || '')
          );
        } catch {
          return false;
        }
      });
    if (!snap) return t;
    let sParty: Partial<SerahTerimaParty> = {};
    let rParty: Partial<SerahTerimaParty> = {};
    try {
      sParty = JSON.parse(snap.senderParty || '{}') as Partial<SerahTerimaParty>;
    } catch {
      // ignore
    }
    try {
      rParty = JSON.parse(snap.receiverParty || '{}') as Partial<SerahTerimaParty>;
    } catch {
      // ignore
    }
    return {
      ...t,
      fromLocation: (sParty.lantai || '').trim() || t.fromLocation,
      fromDepartment: (sParty.unit || '').trim() || t.fromDepartment,
      toLocation: (rParty.lantai || '').trim() || t.toLocation,
      toDepartment: (rParty.unit || '').trim() || t.toDepartment,
    };
  };
  const assetExportColumns = [
    'Kode Aset',
    'Nama Aset',
    'Merk',
    'Tipe',
    'Spesifikasi',
    'Supplier',
    'Harga Beli',
    'Unit',
    'Lokasi',
    'Kondisi',
    'Status',
    'PIC',
    'Jumlah Mutasi',
    'Riwayat Mutasi',
    'Keterangan Pemusnahan',
    'Tanggal Pemeriksaan',
    'Tanggal Pemusnahan',
    'Unit Pemilik Aset',
    'Lokasi Pemusnahan',
    'Penanggung Jawab Pemusnahan',
    'Alasan Pemusnahan',
    'Nomor Berita Acara',
  ];
  const assetExportRows = (list: AssetRecord[]) => {
    const dbTransfers = loadLocalErpDb().assetTransfers ?? [];
    const sourceTransfers = dbTransfers.length >= transfers.length ? dbTransfers : transfers;
    return list.map((a) => {
      const codeKey = normalizeCode(a.assetCode);
      const history = sourceTransfers
        .filter((t) => normalizeCode(t.assetCode) === codeKey)
        .map(resolveTransferWithParties);
      const historySummary =
        history.length > 0
          ? history
              .map(
                (t) =>
                  `${fmtDdMmYyyy(t.transferDate)}: ${t.fromLocation || '-'} (${t.fromDepartment || '-'}) -> ${t.toLocation || '-'} (${t.toDepartment || '-'})`,
              )
              .join(' | ')
          : '-';
      return {
        'Kode Aset': a.assetCode,
        'Nama Aset': a.name,
        Merk: a.categoryName || '-',
        Tipe: a.assetType || '-',
        Spesifikasi: a.specification || a.description || '-',
        Supplier: a.supplier || '-',
        'Harga Beli': a.purchaseValue ? formatIdr(a.purchaseValue) : '-',
        Unit: a.departmentName || '-',
        Lokasi: a.locationNote ? `${a.locationName} — ${a.locationNote}` : a.locationName,
        Kondisi: a.condition,
        Status: a.status,
        PIC: a.responsiblePerson,
        'Jumlah Mutasi': String(history.length),
        'Riwayat Mutasi': historySummary,
        'Keterangan Pemusnahan': (a as any).disposalData?.keterangan || '-',
        'Tanggal Pemeriksaan': (a as any).disposalData?.tanggalPemeriksaan ? fmtDdMmYyyy((a as any).disposalData.tanggalPemeriksaan) : '-',
        'Tanggal Pemusnahan': (a as any).disposalData?.tanggalPemusnahan ? fmtDdMmYyyy((a as any).disposalData.tanggalPemusnahan) : '-',
        'Unit Pemilik Aset': (a as any).disposalData?.unitPemilik || '-',
        'Lokasi Pemusnahan': (a as any).disposalData?.lokasi || '-',
        'Penanggung Jawab Pemusnahan': (a as any).disposalData?.penanggungJawab || '-',
        'Alasan Pemusnahan': (a as any).disposalData?.alasan || '-',
        'Nomor Berita Acara': (a as any).disposalData?.nomorBeritaAcara || '-',
      };
    });
  };
  const fmtDdMmYyyy = (iso: string) => { const [y,m,d] = (iso||'').slice(0,10).split('-'); return y&&m&&d ? `${d}/${m}/${y}` : iso || '-'; };
  const exportAssetPdf = (code: string, mode: 'download' | 'view' = 'download') => {
    const db = loadLocalErpDb();
    const codeKey = normalizeCode(code);
    const dbAssets = Array.isArray(db.assets) ? db.assets : [];
    const dbTransfers = Array.isArray(db.assetTransfers) ? db.assetTransfers : [];
    const dbMaintenance = Array.isArray(db.assetMaintenance) ? db.assetMaintenance : [];
    const a =
      dbAssets.find((x) => normalizeCode(x.assetCode) === codeKey) ||
      assets.find((x) => normalizeCode(x.assetCode) === codeKey);
    const allTransferRecords = dbTransfers.length >= transfers.length ? dbTransfers : transfers;
    const allMaintenanceRecords =
      dbMaintenance.length >= maintenance.length ? dbMaintenance : maintenance;
    const hasDisposal =
      a?.status === 'Dihapuskan' ||
      Boolean((a as unknown as { disposalData?: Record<string, string> } | undefined)?.disposalData && Object.keys((a as unknown as { disposalData: Record<string, string> }).disposalData).length > 0);
    const commonInput = {
      assetCode: code,
      asset: a,
      maintenanceList: allMaintenanceRecords.filter((m) => normalizeCode(m.assetCode) === codeKey),
      transferList: allTransferRecords
        .filter((t) => normalizeCode(t.assetCode) === codeKey)
        .map(resolveTransferWithParties),
      generatedBy: userName,
      mode,
      onPreviewPdf: (blobUrl: string, fileName: string) => {
        setPdfPreview((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return { url: blobUrl, fileName };
        });
      },
    };
    if (hasDisposal) {
      exportAssetDisposalPdf(commonInput);
    } else {
      exportAssetMaintenancePdf(commonInput);
    }
  };
  const transferExportColumns = [
    'Kode Inventaris',
    'Tanggal',
    'Nama Aset',
    'Dari Lantai',
    'Ke Lantai',
    'Dari Unit',
    'Ke Unit',
    'Pihak Serah',
    'Pihak Terima',
    'Catatan',
  ];
  const transferExportRows = filteredTransfers.map((raw) => {
    const t = resolveTransferWithParties(raw);
    return {
      'Kode Inventaris': t.assetCode,
      Tanggal: t.transferDate,
      'Nama Aset': t.assetName,
      'Dari Lantai': t.fromLocation,
      'Ke Lantai': t.toLocation,
      'Dari Unit': t.fromDepartment || '-',
      'Ke Unit': t.toDepartment || '-',
      'Pihak Serah': t.transferredBy || parseParty(t.notes || '', 'Menyerahkan'),
      'Pihak Terima': parseParty(t.notes || '', 'Menerima'),
      Catatan: formatMutasiCatatan(t),
    };
  });
  const maintenanceExportColumns = [
    'Tanggal',
    'Kode Inventaris',
    'Nama Aset',
    'Jenis Pemeliharaan',
    'Vendor',
    'Biaya',
    'Status',
    'Catatan',
  ];
  const maintenanceExportRows = filteredMaintenance.map((m) => ({
    Tanggal: fmtDdMmYyyy(m.maintenanceDate),
    'Kode Inventaris': m.assetCode,
    'Nama Aset': m.assetName,
    'Jenis Pemeliharaan': m.maintenanceType,
    Vendor: m.vendor || '-',
    Biaya: formatIdr(m.cost),
    Status: 'Selesai',
    Catatan: m.notes || '-',
  }));

  const renderExportButtons = (
    filenameBase: string,
    title: string,
    columns: string[],
    rows: Array<Record<string, string | number>>,
    excelOnly = false,
  ) => (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() =>
          exportRowsToExcel(filenameBase, title, columns, rows, { generatedBy: userName })
        }
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
      >
        <Download className="w-3.5 h-3.5" />
        Export Excel
      </button>
      {!excelOnly && (
      <button
        type="button"
        onClick={() =>
          exportRowsToPdf(filenameBase, title, columns, rows, { generatedBy: userName })
        }
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
      >
        <Download className="w-3.5 h-3.5" />
        Export PDF
      </button>
      )}
    </div>
  );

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
            Aset Non Medis Unit GA
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Inventarisasi aset, mutasi antar unit, pemeliharaan, dan pemusnahan aset non medis.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Aset
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={openMutasiModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Mutasi Aset
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={() => setSubMenu('rekap')} className={`px-4 py-2 rounded-full text-xs font-bold ${subMenu==='rekap'?'bg-blue-600 text-white':'border border-slate-200 dark:border-slate-700'}`}>Rekap Aset Non Medis</button>
        <button type="button" onClick={() => setSubMenu('audit')} className={`px-4 py-2 rounded-full text-xs font-bold ${subMenu==='audit'?'bg-blue-600 text-white':'border border-slate-200 dark:border-slate-700'}`}>Audit Aset</button>
      </div>
      {subMenu === 'audit' ? (
        <AssetAuditWorkspace
          assets={assets}
          maintenance={maintenance}
          transfers={transfers}
          userName={userName}
          onSyncAssets={load}
        />
      ) : (<>
      {/* Highlight: klik untuk menampilkan daftar / riwayatnya */}
      {(() => {
        const activeAssetCount = assets.filter((a) => a.status !== 'Dihapuskan').length;
        const nonActiveAssetCount = assets.filter((a) => a.status === 'Dihapuskan').length;
        return (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              {
                id: 'all' as const,
                label: 'Total Seluruh Aset',
                value: assets.length,
                sub: `${activeAssetCount} Aktif · ${nonActiveAssetCount} Nonaktif`,
                color: 'text-[#0077B6] dark:text-sky-400',
              },
              {
                id: 'active' as const,
                label: 'Total Aset Aktif',
                value: activeAssetCount,
                sub: `Dari ${assets.length} total aset terdaftar`,
                color: 'text-[#0077B6] dark:text-sky-400',
              },
              {
                id: 'nonactive' as const,
                label: 'Total Aset Nonaktif',
                value: nonActiveAssetCount,
                sub: 'Total aset non aktif',
                color: 'text-rose-600 dark:text-rose-400',
              },
              {
                id: 'transfers' as const,
                label: 'Riwayat Mutasi Aset',
                value: transfers.filter((t) => (t.transferDate || '').startsWith(getTodayIso().slice(0, 7))).length,
                sub: 'Klik untuk melihat riwayat mutasi',
                color: 'text-emerald-600 dark:text-emerald-400',
              },
              {
                id: 'maintenance' as const,
                label: 'Riwayat Pemeliharaan Aset',
                value: maintenance.filter((m) => (m.maintenanceDate || '').startsWith(getTodayIso().slice(0, 7))).length,
                sub: 'Klik untuk melihat riwayat pemeliharaan',
                color: 'text-amber-600 dark:text-amber-400',
              },
            ].map((h) => (
              <button
                key={h.label}
                type="button"
                onClick={() => {
                  setTab(h.id);
                  setPage(1);
                }}
                aria-pressed={tab === h.id}
                className={`glass-raised rounded-2xl p-4 text-left cursor-pointer transition-all hover:brightness-[1.02] ${
                  tab === h.id ? 'ring-2 ring-blue-500 dark:ring-sky-400' : ''
                }`}
              >
                <div className="text-xs text-slate-500 dark:text-slate-400">{h.label}</div>
                <div className={`text-3xl font-bold font-mono tabular-nums mt-1 ${h.color}`}>
                  {h.value}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{h.sub}</div>
              </button>
            ))}
          </div>
        );
      })()}

      {(tab === 'all' || tab === 'active' || tab === 'nonactive') && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {tab === 'all'
                ? `Daftar Seluruh Aset (${assets.filter((a) => a.status !== 'Dihapuskan').length} Aktif · ${assets.filter((a) => a.status === 'Dihapuskan').length} Nonaktif)`
                : tab === 'active'
                  ? 'Daftar Aset Aktif'
                  : 'Daftar Aset Non Aktif'}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {renderFloorUnitDropdowns()}
              <button
                type="button"
                onClick={() => {
                  const filterParts = [
                    floorFilter !== 'ALL' ? `Lantai: ${floorFilter}` : null,
                    unitFilter !== 'ALL' ? `Unit: ${unitFilter}` : null,
                    search.trim() ? `Cari: "${search.trim()}"` : null,
                  ].filter(Boolean);
                  const periodLabel =
                    filterParts.length > 0 ? filterParts.join(' · ') : 'Semua Data';
                  if (tab === 'all') {
                    const liveAudits = loadLocalCollection<AssetAuditLiteRecord>('assetAudits');
                    void exportAllAssetsExcel({
                      assets: filtered,
                      transfers,
                      audits: liveAudits,
                      resolveTransfer: resolveTransferWithParties,
                      generatedBy: userName,
                      periodLabel,
                    });
                  } else if (tab === 'active') {
                    void exportActiveAssetsExcel({
                      assets: filtered,
                      generatedBy: userName,
                      periodLabel,
                    });
                  } else {
                    void exportDisposedAssetsExcel({
                      assets: filtered,
                      transfers,
                      resolveTransfer: resolveTransferWithParties,
                      generatedBy: userName,
                      periodLabel,
                    });
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#00A859]" />
                Export Excel
              </button>
            </div>
          </div>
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
                placeholder="Cari kode aset, nama, merk, lokasi, unit, atau PIC..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            {renderFloorUnitDropdowns()}
          </div>

          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Kode Inventaris</th>
                    <th className="px-4 py-3 font-semibold">Nama Aset</th>
                    <th className="px-4 py-3 font-semibold">Merk</th>
                    <th className="px-4 py-3 font-semibold">Tipe</th>
                    <th className="px-4 py-3 font-semibold">No. Seri</th>
                    <th className="px-4 py-3 font-semibold">Lokasi</th>
                    <th className="px-4 py-3 font-semibold">Unit</th>
                    <th className="px-4 py-3 font-semibold">Kondisi</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Export PDF</th>
                    <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {loading ? (
                    <tr><td colSpan={11} className="px-4 py-8 text-center text-slate-400">Memuat aset...</td></tr>
                  ) : paged.length === 0 ? (
                    <tr><td colSpan={11} className="px-4 py-8 text-center text-slate-400">Belum ada data aset terdaftar.</td></tr>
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
                            <div className="text-[11px] text-slate-500">
                              PIC: {a.responsiblePerson}
                              {a.assetType ? ` · Tipe: ${a.assetType}` : ''}
                              {a.supplier ? ` · Supplier: ${a.supplier}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3">{a.categoryName || '-'}</td>
                          <td className="px-4 py-3">{a.assetType || '-'}</td>
                          <td className="px-4 py-3">{(a as any).serialNumber || '-'}</td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-800 dark:text-slate-100">
                              {a.locationName}
                              {a.locationNote ? ` — ${a.locationNote}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3">{a.departmentName || '-'}</td>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{a.condition}</span>
                          </td>
                          <td className="px-4 py-3">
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
                          <td className="px-4 py-3">
                            <div className="inline-flex items-center gap-1">
                              <button type="button" title="Lihat PDF" onClick={() => exportAssetPdf(a.assetCode, 'view')} className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"><Eye className="w-3.5 h-3.5" /></button>
                              <button type="button" title="Download PDF" onClick={() => exportAssetPdf(a.assetCode, 'download')} className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"><Download className="w-3.5 h-3.5" /></button>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {a.status === 'Dihapuskan' && (a as any).disposalData && (
                                <button type="button" onClick={() => setDisposalView(a)} className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold">Lihat Pemusnahan</button>
                              )}
                              {canEdit && a.status !== 'Dihapuskan' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      openMutasiModal(); setSenderAutoLocked({ lantai: Boolean((a.locationName || '').trim()), unit: Boolean((a.departmentName || '').trim()) });
                                      setSenderParty((prev) => ({
                                        ...prev,
                                        unit: a.departmentName || '',
                                        lantai: a.locationName || '',
                                      }));
                                      setSerahTerimaItem({
                                        name: a.name,
                                        code: a.assetCode,
                                        merk: a.categoryName || '',
                                        tipe: a.assetType || '',
                                        serialNumber: (a as any).serialNumber || '',
                                        condition: a.condition === 'Rusak' ? 'Rusak' : 'Baik',
                                        notes: '',
                                      });
                                    }}
                                    title="Mutasi Aset"
                                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <ArrowRightLeft className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setWrenchChoiceTarget(a)}
                                    title="Pemeliharaan / Pemusnahan Aset"
                                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Wrench className="w-3.5 h-3.5" />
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
            <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
              <span>{filtered.length} total aset</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="font-mono">{safePage} / {totalPages}</span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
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
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Riwayat Mutasi Aset ({transfers.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {renderFloorUnitDropdowns()}
              <button
                type="button"
                onClick={() => {
                  const filterParts = [
                    floorFilter !== 'ALL' ? `Lantai: ${floorFilter}` : null,
                    unitFilter !== 'ALL' ? `Unit: ${unitFilter}` : null,
                    search.trim() ? `Cari: "${search.trim()}"` : null,
                  ].filter(Boolean);
                  void exportAssetTransfersExcel({
                    transfers: filteredTransfers,
                    resolveTransfer: resolveTransferWithParties,
                    getSenderParty: (t) => t.transferredBy || parseParty(t.notes || '', 'Menyerahkan'),
                    getReceiverParty: (t) => parseParty(t.notes || '', 'Menerima'),
                    getNotesText: formatMutasiCatatan,
                    generatedBy: userName,
                    periodLabel:
                      filterParts.length > 0 ? filterParts.join(' · ') : 'Semua Riwayat Mutasi',
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#00A859]" />
                Export Excel
              </button>
            </div>
          </div>
          {renderSearchRow()}
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Kode Inventaris</th>
                <th className="px-4 py-3 font-semibold">Tanggal</th>
                <th className="px-4 py-3 font-semibold">Nama Aset</th>
                <th className="px-4 py-3 font-semibold">Dari Lantai</th>
                <th className="px-4 py-3 font-semibold">Ke Lantai</th>
                <th className="px-4 py-3 font-semibold">Dari Unit</th>
                <th className="px-4 py-3 font-semibold">Ke Unit</th>
                <th className="px-4 py-3 font-semibold">Pihak Serah</th>
                <th className="px-4 py-3 font-semibold">Pihak Terima</th>
                <th className="px-4 py-3 font-semibold">Catatan</th><th className="px-4 py-3 font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredTransfers.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                    Belum ada riwayat mutasi aset.
                  </td>
                </tr>
              ) : (
                filteredTransfers.map((raw) => {
                  const t = resolveTransferWithParties(raw);
                  return (
                    <tr key={t.id}>
                      <td className="px-4 py-3 font-mono font-semibold">{t.assetCode}</td>
                      <td className="px-4 py-3 font-mono">{t.transferDate}</td>
                      <td className="px-4 py-3 font-semibold">{t.assetName}</td>
                      <td className="px-4 py-3">{t.fromLocation}</td>
                      <td className="px-4 py-3 font-medium text-blue-600">{t.toLocation}</td>
                      <td className="px-4 py-3">{t.fromDepartment}</td>
                      <td className="px-4 py-3 font-medium text-blue-600">{t.toDepartment}</td>
                      <td className="px-4 py-3">{t.transferredBy || parseParty(t.notes || '', 'Menyerahkan')}</td>
                      <td className="px-4 py-3">{parseParty(t.notes || '', 'Menerima')}</td>
                      <td className="px-4 py-3 text-slate-500">{formatMutasiCatatan(t)}</td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => openMutasiFromTransfer(t)} className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold whitespace-nowrap cursor-pointer">Buka</button>
                          <button type="button" onClick={() => exportAssetPdf(t.assetCode, 'download')} className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold whitespace-nowrap cursor-pointer">Export PDF</button>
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
      )}

      {tab === 'maintenance' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Riwayat Pemeliharaan Aset ({maintenance.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {renderFloorUnitDropdowns()}
              {renderExportButtons(
                'Riwayat-Pemeliharaan-Aset-GA',
                'Riwayat Pemeliharaan Aset Unit GA',
                maintenanceExportColumns,
                maintenanceExportRows,
                true,
              )}
            </div>
          </div>
          {renderSearchRow()}
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Tanggal</th>
                <th className="px-4 py-3 font-semibold">Kode Inventaris</th>
                <th className="px-4 py-3 font-semibold">Nama Aset</th>
                <th className="px-4 py-3 font-semibold">Jenis Pemeliharaan</th>
                <th className="px-4 py-3 font-semibold">Vendor</th>
                <th className="px-4 py-3 font-semibold">Biaya</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Catatan</th>
                <th className="px-4 py-3 font-semibold">Export PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredMaintenance.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Belum ada riwayat pemeliharaan aset.
                  </td>
                </tr>
              ) : (
                filteredMaintenance.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3 font-mono">{fmtDdMmYyyy(m.maintenanceDate)}</td>
                    <td className="px-4 py-3 font-mono font-semibold">{m.assetCode}</td>
                    <td className="px-4 py-3 font-semibold">{m.assetName}</td>
                    <td className="px-4 py-3">{m.maintenanceType}</td>
                    <td className="px-4 py-3">{m.vendor || '-'}</td>
                    <td className="px-4 py-3 font-mono">{formatIdr(m.cost)}</td>
                    <td className="px-4 py-3 font-semibold">Selesai</td>
                    <td className="px-4 py-3 text-slate-500">{m.notes || '-'}</td>
                    <td className="px-4 py-3"><button type="button" onClick={() => exportAssetPdf(m.assetCode)} className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold">Export PDF</button></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        </div>
      )}

      </>)}
      {/* Create Asset Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateAsset} className="w-full max-w-3xl rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3.5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Registrasi Aset</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {/* Baris 1: Nama Aset, Kode Aset, Merk */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Nama Aset</label>
                <input
                  type="text" required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nama aset non medis"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Kode Aset</label>
                <input
                  type="text"
                  required value={assetCode}
                  onChange={(e) => setAssetCode(e.target.value)}
                  placeholder="Masukkan kode aset / inventaris"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Merk</label>
                <input
                  type="text"
                  required value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Masukkan merk aset"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            {/* Baris 2: Tipe, Spesifikasi, No. Seri */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Tipe</label><input type="text" required value={assetType} onChange={(e) => setAssetType(e.target.value)} placeholder="Masukkan tipe aset" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div><label className="block text-xs font-semibold mb-1">Spesifikasi</label><input type="text" required value={specification} onChange={(e) => setSpecification(e.target.value)} placeholder="Masukkan spesifikasi aset" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div><label className="block text-xs font-semibold mb-1">No. Seri</label><input type="text" required value={serialNumberNew} onChange={(e) => setSerialNumberNew(e.target.value)} placeholder="Masukkan no. seri" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            </div>
            {/* Baris 3: Supplier, Harga Beli, Jenis Aset */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Supplier</label><input type="text" required value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Masukkan nama supplier" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div><label className="block text-xs font-semibold mb-1">Harga Beli</label><input type="text" required inputMode="numeric" value={purchaseValue} onChange={(e) => setPurchaseValue(formatRupiahInput(e.target.value))} placeholder="Rp 0" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div><label className="block text-xs font-semibold mb-1">Jenis Aset</label><select required value={jenisAset} onChange={(e) => setJenisAset(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="Moving">Moving</option><option value="Permanen">Permanen</option></select></div>
            </div>
            {/* Baris 4: Kondisi, Jumlah, Lantai, Unit Ruang */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Kondisi</label><select required value={condition} onChange={(e) => setCondition(e.target.value as AssetRecord['condition'])} className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="Baik">Baik</option><option value="Rusak">Rusak</option></select></div>
              <div><label className="block text-xs font-semibold mb-1">Lantai</label><select required value={locationName} onChange={(e) => setLocationName(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">{ASSET_FLOOR_LOCATIONS.map((floor) => (<option key={floor} value={floor}>{floor}</option>))}</select></div>
              <div><label className="block text-xs font-semibold mb-1">Unit Ruang</label><input type="text" required value={departmentName} onChange={(e) => setDepartmentName(e.target.value)} placeholder="Masukkan unit ruang" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            </div>
            {/* Baris 5: Lokasi, PIC, Foto Aset */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                <div><label className="block text-xs font-semibold mb-1">Lokasi</label><input type="text" required value={locationNote} onChange={(e) => setLocationNote(e.target.value)} placeholder="Masukkan lokasi" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
                <div><label className="block text-xs font-semibold mb-1">PIC</label><input type="text" required value={responsiblePerson} onChange={(e) => setResponsiblePerson(e.target.value)} placeholder="Masukkan nama PIC" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Foto Aset</label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCameraOpen(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-[#0B2C5F] text-white text-[11px] font-semibold hover:bg-[#14438A] whitespace-nowrap"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Kamera
                    </button>
                    <button
                      type="button"
                      disabled={compressingGallery}
                      onClick={() => galleryInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[#0B2C5F] dark:text-slate-100 text-[11px] font-semibold whitespace-nowrap"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {compressingGallery ? 'Mengompresi...' : 'Galeri'}
                    </button>
                    <input
                      ref={galleryInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleGalleryUpload}
                      className="hidden"
                    />
                  </div>
                  <div className="mt-1 text-[10px] text-slate-500">
                    {assetPhotos.length} foto terlampir (auto-compress)
                  </div>
                </div>
              </div>
              {assetPhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto pr-1">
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
            {/* Baris 6 & 7: Nama & Tanda Tangan Pihak Serah dan Pihak Penerima */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <SignaturePad
                label="Tanda Tangan Pihak Serah"
                value={regSenderSignature}
                onChange={setRegSenderSignature}
                nameValue={regSenderName}
                onNameChange={setRegSenderName}
                namePlaceholder="Nama pihak serah"
                height={108}
              />
              <SignaturePad
                label="Tanda Tangan Pihak Penerima"
                value={regReceiverSignature}
                onChange={setRegReceiverSignature}
                nameValue={regReceiverName}
                onNameChange={setRegReceiverName}
                namePlaceholder="Nama pihak penerima"
                height={108}
              />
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

      {/* Tambah Mutasi Aset: Form Serah Terima Aset Non-Medis */}
      {mutasiOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveMutasi}
            className="w-full max-w-4xl rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Tambah Mutasi Aset</span>
                  {mutasiFullyLocked && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      <Lock className="w-3 h-3" /> Auto-Lock Lengkap
                    </span>
                  )}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Form Serah Terima Aset Non-Medis
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMutasiOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {mutasiFullyLocked && (
              <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 font-semibold flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0" />
                Seluruh tanda tangan (Yang Menyerahkan, Yang Menerima, dan Mengetahui) sudah lengkap. Data telah terkunci otomatis dan tidak dapat diubah kembali.
              </div>
            )}

            {/* A. Rincian Aset Non-Medis (dipindahkan ke baris pertama) */}
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-2">
                A. Rincian Aset Non-Medis
              </h3>
              <div className="grid grid-cols-[110px_1fr] items-center gap-2 mb-3 max-w-sm">
                <label className="text-xs font-semibold">Tanggal</label>
                <MayapadaDatePicker required disabled={mutasiLocked || mutasiFullyLocked} value={signDate} onChange={(val) => setSignDate(val)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ['code', 'Kode Inventaris', 'Masukkan kode inventaris'],
                    ['name', 'Nama Aset', 'Masukkan nama aset'],
                    ['merk', 'Merk', 'Masukkan merk aset'],
                    ['tipe', 'Tipe', 'Masukkan tipe aset'],
                    ['serialNumber', 'No. Seri', 'Masukkan no. seri aset'],
                  ] as const
                ).map(([key, label, placeholder]) => (
                  <div key={key}>
                    <label className="block text-xs font-semibold mb-1">{label}</label>
                    <input
                      type="text"
                      required
                      disabled={mutasiLocked || mutasiFullyLocked || (bAutolock && key !== 'code')}
                      value={serahTerimaItem[key]}
                      onChange={(e) => updateSerahTerimaItem({ [key]: e.target.value })}
                      placeholder={placeholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs disabled:bg-slate-100 dark:disabled:bg-slate-800/80 disabled:cursor-not-allowed"
                    />
                  </div>
                ))}
                <div>
                  <label className="block text-xs font-semibold mb-1">Kondisi</label>
                  <select
                    disabled={mutasiLocked || mutasiFullyLocked}
                    value={serahTerimaItem.condition}
                    onChange={(e) =>
                      updateSerahTerimaItem({
                        condition: e.target.value as SerahTerimaItem['condition'],
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs disabled:bg-slate-100 dark:disabled:bg-slate-800/80 disabled:cursor-not-allowed"
                  >
                    <option value="Baik">Baik</option>
                    <option value="Rusak">Rusak</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Keterangan</label>
                  <input
                    type="text"
                    required
                    disabled={mutasiLocked || mutasiFullyLocked}
                    value={serahTerimaItem.notes}
                    onChange={(e) => updateSerahTerimaItem({ notes: e.target.value })}
                    placeholder="Keterangan aset"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs disabled:bg-slate-100 dark:disabled:bg-slate-800/80 disabled:cursor-not-allowed"
                  />
                </div>
                {/* Bukti Dokumentasi di sebelah kanan Keterangan */}
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Bukti Dokumentasi <span className="text-rose-600">*Wajib</span></label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={mutasiLocked || mutasiFullyLocked}
                      onClick={() => setMutasiCameraOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Tambah Foto (Kamera)
                    </button>
                    <span className="text-[11px] text-slate-500">
                      {mutasiPhotos.length} foto terlampir (auto-compress)
                    </span>
                  </div>
                  {mutasiPhotos.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-2.5 max-h-40 overflow-y-auto pr-1">
                      {mutasiPhotos.map((photo, idx) => (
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
                          {!mutasiLocked && !mutasiFullyLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                setMutasiPhotos((prev) => prev.filter((_, i) => i !== idx))
                              }
                              title="Hapus foto"
                              className="absolute top-1 right-1 p-1 rounded-full bg-rose-600 text-white shadow hover:bg-rose-700"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* B. Pihak Serah - Terima (dipindahkan ke baris kedua) */}
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-2">
                B. Pihak Serah - Terima
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(
                  [
                    {
                      title: 'Pihak Yang Menyerahkan',
                      party: senderParty,
                      setParty: setSenderParty,
                    },
                    {
                      title: 'Pihak Yang Menerima',
                      party: receiverParty,
                      setParty: setReceiverParty,
                    },
                  ] as const
                ).map(({ title, party, setParty }) => (
                  <div
                    key={title}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2"
                  >
                    <div className="text-xs font-bold text-center text-slate-800 dark:text-slate-100">
                      {title}
                    </div>
                    {(
                      [
                        ['name', 'Nama', 'Masukkan nama'],
                        ['nik', 'NIK/NIP', 'Masukkan NIK/NIP'],
                        ['jabatan', 'Jabatan', 'Masukkan jabatan'],
                        ['lantai', 'Lantai', 'Masukkan lantai'],
                        ['unit', 'Unit', 'Masukkan unit'],
                        ...(title === 'Pihak Yang Menerima'
                          ? [['ruang', 'Ruang', 'Masukkan ruang penerima (opsional)']]
                          : []),
                      ] as Array<[keyof SerahTerimaParty, string, string]>
                    ).map(([key, label, placeholder]) => (
                      <div key={key} className="grid grid-cols-[110px_1fr] items-center gap-2">
                        <label className="text-xs font-semibold">{label}</label>
                        <input
                          type="text"
                          required={key !== 'ruang'}
                          disabled={mutasiLocked || mutasiFullyLocked || (title==='Pihak Yang Menyerahkan' && ((key==='lantai' && senderAutoLocked.lantai) || (key==='unit' && senderAutoLocked.unit)))}
                          readOnly={title==='Pihak Yang Menyerahkan' && ((key==='lantai' && senderAutoLocked.lantai) || (key==='unit' && senderAutoLocked.unit))}
                          value={party[key] ?? ''}
                          onChange={(e) => { setParty({ ...party, [key]: e.target.value }); if (title === 'Pihak Yang Menyerahkan' && key === 'name') setSenderSignName(e.target.value); if (title === 'Pihak Yang Menerima' && key === 'name') setReceiverSignName(e.target.value); }}
                          placeholder={placeholder}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs disabled:bg-slate-100 dark:disabled:bg-slate-800/80 disabled:cursor-not-allowed"
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {/* C. Catatan / Kelengkapan Aset */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  C. Catatan / Kelengkapan Aset
                </h3>
                {!mutasiLocked && !mutasiFullyLocked && (
                  <button
                    type="button"
                    onClick={() =>
                      setSerahTerimaNotes((prev) => [...prev, { no: '', text: '' }])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold"
                  >
                    <Plus className="w-3 h-3" />
                    Tambah Baris
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {serahTerimaNotes.map((note, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_auto] gap-2 items-center">
                    <input
                      type="text"
                      disabled={mutasiLocked || mutasiFullyLocked}
                      value={note.text}
                      onChange={(e) =>
                        setSerahTerimaNotes((prev) =>
                          prev.map((n, i) => (i === idx ? { ...n, text: e.target.value } : n)),
                        )
                      }
                      placeholder="Catatan / kelengkapan aset"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs disabled:bg-slate-100 dark:disabled:bg-slate-800/80 disabled:cursor-not-allowed"
                    />
                    {serahTerimaNotes.length > 1 && !mutasiLocked && !mutasiFullyLocked ? (
                      <button
                        type="button"
                        title="Hapus baris"
                        onClick={() =>
                          setSerahTerimaNotes((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1.5 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <span className="w-7" />
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* D. Tanda Tangan */}
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-2">
                D. Tanda Tangan
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-2">
                  <SignaturePad
                    label="Yang Menyerahkan"
                    disabled={mutasiLocked || mutasiFullyLocked}
                    value={senderSignature}
                    onChange={setSenderSignature}
                    height={96}
                    nameValue={senderSignName}
                    onNameChange={setSenderSignName}
                    namePlaceholder="Nama yang menyerahkan"
                  />
                </div>
                <div className="space-y-2">
                  <SignaturePad
                    label="Yang Menerima"
                    disabled={mutasiLocked || mutasiFullyLocked}
                    value={receiverSignature}
                    onChange={setReceiverSignature}
                    height={96}
                    nameValue={receiverSignName}
                    onNameChange={setReceiverSignName}
                    namePlaceholder="Nama yang menerima"
                  />
                </div>
                <div className="space-y-2">
                  <SignaturePad
                    label="Mengetahui"
                    disabled={mutasiFullyLocked}
                    value={approverSignature}
                    onChange={setApproverSignature}
                    height={96}
                    nameValue={approverName}
                    onNameChange={setApproverName}
                    namePlaceholder="Nama GA/Atasan/Asset Management"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMutasiOpen(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                {mutasiFullyLocked ? 'Tutup' : 'Batal'}
              </button>
              {!mutasiFullyLocked && (
                <button
                  type="submit"
                  disabled={savingMutasi}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {savingMutasi ? 'Menyimpan...' : mutasiLocked ? 'Simpan Tanda Tangan Mengetahui' : 'Simpan Mutasi Aset'}
                </button>
              )}
            </div>
          </form>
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
              <label className="block text-xs font-semibold mb-1">Unit Tujuan</label>
              <input
                type="text"
                value={toDepartment}
                onChange={(e) => setToDepartment(e.target.value)}
                placeholder="Masukkan nama unit tujuan"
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

      {/* Pilihan icon kunci: Pemeliharaan / Pemusnahan */}
      {wrenchChoiceTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-xs rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{wrenchChoiceTarget.assetCode}</h2>
            <button
              type="button"
              onClick={() => {
                setMaintType('');
                setMaintVendor('');
                setMaintCost('');
                setMaintNotes('');
                setMaintPhotos([]);
                setError(null);
                setMaintTarget(wrenchChoiceTarget);
                setWrenchChoiceTarget(null);
              }}
              className="w-full px-4 py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
            >
              Pemeliharaan
            </button>
            <button
              type="button"
              onClick={() => {
                const target = wrenchChoiceTarget;
                const lokasiAuto = [target.locationName, target.locationNote].filter(Boolean).join(' — ');
                setPemusnahan({
                  keterangan: '',
                  tanggalPemeriksaan: '',
                  tanggalPemusnahan: '',
                  unitPemilik: target.departmentName || '',
                  lokasi: lokasiAuto,
                  penanggungJawab: target.responsiblePerson || '',
                  nomorBeritaAcara: '',
                  alasan: '',
                  beritaAcaraPdf: '',
                  senderSignName: '',
                  senderSignature: '',
                  receiverSignName: '',
                  receiverSignature: '',
                });
                setError(null);
                setPemusnahanTarget(target);
                setWrenchChoiceTarget(null);
              }}
              className="w-full px-4 py-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
            >
              Pemusnahan
            </button>
            <button
              type="button"
              onClick={() => setWrenchChoiceTarget(null)}
              className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* Form Pemusnahan */}
      {pemusnahanTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto" role="dialog" aria-modal="true">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              if (!pemusnahan.beritaAcaraPdf) {
                setError('Upload PDF Berita Acara wajib dilengkapi.');
                return;
              }
              if (pemusnahan.beritaAcaraPdf.length > 3_100_000) {
                setError('Ukuran PDF Berita Acara setelah kompresi melebihi 2,2 MB. Upload ulang PDF dengan ukuran lebih kecil.');
                return;
              }
              if (
                !pemusnahan.senderSignName.trim() ||
                !pemusnahan.senderSignature ||
                !pemusnahan.receiverSignName.trim() ||
                !pemusnahan.receiverSignature
              ) {
                setError('Nama dan Tanda Tangan Yang Menyerahkan serta Yang Menerima wajib dilengkapi.');
                return;
              }
              await erpApi.updateAsset(token, pemusnahanTarget.id, { status: 'Dihapuskan', disposalData: pemusnahan });
              setPemusnahanTarget(null);
              await load();
            }}
            className="w-full max-w-2xl rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3 max-h-[92vh] overflow-y-auto my-auto"
          >
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Pemusnahan {pemusnahanTarget.assetCode}</h2>
            <h3 className="text-xs font-bold">A. IDENTITAS PEMUSNAHAN</h3>
            <div><label className="block text-xs font-semibold mb-1">Keterangan</label><input type="text" required value={pemusnahan.keterangan} onChange={(e)=>setPemusnahan({...pemusnahan,keterangan:e.target.value})} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Tanggal pemeriksaan</label><MayapadaDatePicker required value={pemusnahan.tanggalPemeriksaan} onChange={(val) => setPemusnahan({...pemusnahan,tanggalPemeriksaan:val})} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div><label className="block text-xs font-semibold mb-1">Tanggal pemusnahan</label><MayapadaDatePicker required value={pemusnahan.tanggalPemusnahan} onChange={(val) => setPemusnahan({...pemusnahan,tanggalPemusnahan:val})} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold">Unit pemilik aset</label>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500"><Lock className="w-2.5 h-2.5" /> Auto-Lock</span>
              </div>
              <input type="text" required readOnly tabIndex={-1} value={pemusnahan.unitPemilik} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-xs font-semibold cursor-not-allowed select-none" />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold">Lokasi aset</label>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500"><Lock className="w-2.5 h-2.5" /> Auto-Lock</span>
              </div>
              <input type="text" required readOnly tabIndex={-1} value={pemusnahan.lokasi} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-xs font-semibold cursor-not-allowed select-none" />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold">Penanggung jawab</label>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500"><Lock className="w-2.5 h-2.5" /> Auto-Lock</span>
              </div>
              <input type="text" required readOnly tabIndex={-1} value={pemusnahan.penanggungJawab} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-xs font-semibold cursor-not-allowed select-none" />
            </div>
            <div><label className="block text-xs font-semibold mb-1">Alasan pemusnahan</label><input type="text" required value={pemusnahan.alasan} onChange={(e)=>setPemusnahan({...pemusnahan,alasan:e.target.value})} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            <div><label className="block text-xs font-semibold mb-1">Nomor Berita Acara (Upload PDF autocompress)</label>
              <input type="text" required value={pemusnahan.nomorBeritaAcara} onChange={(e)=>setPemusnahan({...pemusnahan,nomorBeritaAcara:e.target.value})} placeholder="Nomor berita acara" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              <input
                type="file"
                accept="application/pdf"
                className="w-full mt-2 text-xs"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  setError(null);
                  const MAX_BA_ORIGINAL_BYTES = 15 * 1024 * 1024;
                  const MAX_BA_COMPRESSED_BYTES = 2_200_000;
                  const MAX_BA_PAGES = 20;
                  try {
                    if (!(f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))) {
                      throw new Error('Lampiran Berita Acara harus berupa file PDF.');
                    }
                    if (f.size > MAX_BA_ORIGINAL_BYTES) {
                      throw new Error('Ukuran PDF Berita Acara asli melebihi 15 MB. Gunakan PDF dengan ukuran lebih kecil.');
                    }
                    const { PDFDocument } = await import('pdf-lib');
                    const bytes = new Uint8Array(await f.arrayBuffer());
                    let compressed: Uint8Array | null = null;
                    try {
                      const pdfjs: any = await import('pdfjs-dist');
                      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
                      const src = await pdfjs.getDocument({ data: bytes.slice() }).promise;
                      if (src.numPages > MAX_BA_PAGES) {
                        throw new Error(`PDF Berita Acara maksimal ${MAX_BA_PAGES} halaman (file ini ${src.numPages} halaman).`);
                      }
                      // Turunkan skala/kualitas bertahap sampai hasil
                      // kompresi muat batas, bukan menyimpan scan mentah
                      // tanpa batas ke data aset.
                      for (const [scale, quality] of [[1.5, 0.65], [1.2, 0.55], [1.0, 0.5], [0.8, 0.42]] as const) {
                        const outPdf = await PDFDocument.create();
                        for (let i=1;i<=src.numPages;i++) {
                          const page = await src.getPage(i);
                          const viewport = page.getViewport({ scale });
                          const canvas = document.createElement('canvas'); canvas.width=viewport.width; canvas.height=viewport.height;
                          const ctx = canvas.getContext('2d')!;
                          await page.render({ canvasContext: ctx, viewport }).promise;
                          const jpg = await new Promise<Blob>((res, rej)=>canvas.toBlob((b)=>(b ? res(b) : rej(new Error('Gagal mengompresi halaman PDF.'))),'image/jpeg',quality));
                          const img = await outPdf.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
                          const pg = outPdf.addPage([viewport.width/scale, viewport.height/scale]);
                          pg.drawImage(img,{x:0,y:0,width:pg.getWidth(),height:pg.getHeight()});
                        }
                        compressed = await outPdf.save({ useObjectStreams: true });
                        if (compressed.length <= MAX_BA_COMPRESSED_BYTES) break;
                      }
                    } catch (err) {
                      if (err instanceof Error && err.message.includes('maksimal')) throw err;
                      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
                      if (pdf.getPageCount() > MAX_BA_PAGES) {
                        throw new Error(`PDF Berita Acara maksimal ${MAX_BA_PAGES} halaman (file ini ${pdf.getPageCount()} halaman).`);
                      }
                      pdf.setTitle(''); pdf.setAuthor(''); pdf.setSubject(''); pdf.setKeywords([]); pdf.setProducer(''); pdf.setCreator('');
                      compressed = await pdf.save({ useObjectStreams: true });
                    }
                    const out = compressed && compressed.length < bytes.length ? compressed : bytes;
                    if (out.length > MAX_BA_COMPRESSED_BYTES) {
                      throw new Error('Ukuran PDF Berita Acara setelah kompresi melebihi 2,2 MB. Gunakan PDF scan dengan resolusi/ukuran lebih kecil.');
                    }
                    let binary='';
                    for (let i=0;i<out.length;i+=0x8000) {
                      binary += String.fromCharCode(...out.subarray(i, i + 0x8000));
                    }
                    setPemusnahan((prev) => ({ ...prev, beritaAcaraPdf: `data:application/pdf;base64,${btoa(binary)}` }));
                  } catch (err) {
                    setPemusnahan((prev) => ({ ...prev, beritaAcaraPdf: '' }));
                    setError(err instanceof Error ? err.message : 'Gagal memproses PDF Berita Acara.');
                  }
                }}
              />
              <span className="text-[11px] text-slate-500">PDF maks. 15 MB / 20 halaman, dikompresi otomatis maks. hasil 2,2 MB.</span>
              {pemusnahan.beritaAcaraPdf && <span className="block text-[11px] text-emerald-600">PDF Berita Acara terlampir (akan otomatis digabung ke hasil Export PDF)</span>}
              {error && <span className="block text-[11px] font-semibold text-rose-600">{error}</span>}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <SignaturePad
                label="Yang Menyerahkan"
                value={pemusnahan.senderSignature}
                onChange={(sig) => setPemusnahan((prev) => ({ ...prev, senderSignature: sig }))}
                height={96}
                nameValue={pemusnahan.senderSignName}
                onNameChange={(nm) => setPemusnahan((prev) => ({ ...prev, senderSignName: nm }))}
                namePlaceholder="Nama yang menyerahkan"
              />
              <SignaturePad
                label="Yang Menerima"
                value={pemusnahan.receiverSignature}
                onChange={(sig) => setPemusnahan((prev) => ({ ...prev, receiverSignature: sig }))}
                height={96}
                nameValue={pemusnahan.receiverSignName}
                onNameChange={(nm) => setPemusnahan((prev) => ({ ...prev, receiverSignName: nm }))}
                namePlaceholder="Nama yang menerima"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPemusnahanTarget(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold">Simpan</button>
            </div>
          </form>
        </div>
      )}

      {disposalView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" onClick={() => setDisposalView(null)}>
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-[#0B1528] p-5 space-y-2 text-xs max-h-[90vh] overflow-y-auto" onClick={(e)=>e.stopPropagation()}>
            <h2 className="text-base font-bold">Pemusnahan {disposalView.assetCode} — {disposalView.name}</h2>
            {Object.entries(((disposalView as any).disposalData || {}) as Record<string,string>).filter(([k])=>!['beritaAcaraPdf','senderSignature','receiverSignature'].includes(k)).map(([k,v])=>(<div key={k} className="flex gap-2"><span className="w-40 font-semibold capitalize">{k}</span><span>{v}</span></div>))}
            {(((disposalView as any).disposalData?.senderSignature) || ((disposalView as any).disposalData?.receiverSignature)) && (
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-center">
                  <div className="font-semibold mb-1">Yang Menyerahkan</div>
                  {(disposalView as any).disposalData?.senderSignature && <img src={(disposalView as any).disposalData.senderSignature} alt="TTD Menyerahkan" className="h-16 mx-auto object-contain bg-white rounded" />}
                  <div className="mt-1 font-medium">{(disposalView as any).disposalData?.senderSignName || '-'}</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-center">
                  <div className="font-semibold mb-1">Yang Menerima</div>
                  {(disposalView as any).disposalData?.receiverSignature && <img src={(disposalView as any).disposalData.receiverSignature} alt="TTD Menerima" className="h-16 mx-auto object-contain bg-white rounded" />}
                  <div className="mt-1 font-medium">{(disposalView as any).disposalData?.receiverSignName || '-'}</div>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button type="button" onClick={() => exportAssetPdf(disposalView.assetCode, 'view')} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0A366C] text-white font-semibold"><Eye className="w-3.5 h-3.5" /> Lihat PDF Pemusnahan</button>
              <button type="button" onClick={() => exportAssetPdf(disposalView.assetCode, 'download')} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white font-semibold"><Download className="w-3.5 h-3.5" /> Export PDF Pemusnahan</button>
              {(disposalView as any).disposalData?.beritaAcaraPdf && <a href={(disposalView as any).disposalData.beritaAcaraPdf} download={`Berita-Acara-${disposalView.assetCode}.pdf`} className="inline-block px-3 py-2 rounded-lg bg-blue-600 text-white font-semibold">Unduh Draft BA Asli</a>}
            </div>
            <div className="flex justify-end"><button type="button" onClick={()=>setDisposalView(null)} className="px-3 py-2 rounded-lg border">Tutup</button></div>
          </div>
        </div>
      )}
      {/* Maintenance Modal */}
      {maintTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleMaint} className="w-full max-w-md rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Pemeliharaan Aset Non Medis</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">Jenis Perbaikan / Servis</label>
              <input
                type="text"
                required
                value={maintType}
                onChange={(e) => setMaintType(e.target.value)}
                placeholder="Masukkan jenis perbaikan / servis"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Vendor</label>
                <input
                  type="text"
                  required
                  value={maintVendor}
                  onChange={(e) => setMaintVendor(e.target.value)}
                  placeholder="Masukkan nama vendor"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Estimasi Biaya (Rp)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={maintCost}
                  onChange={(e) => setMaintCost(formatRupiahInput(e.target.value))}
                  placeholder="Rp 0"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Catatan</label>
              <input
                type="text"
                required
                value={maintNotes}
                onChange={(e) => setMaintNotes(e.target.value)}
                placeholder="Masukkan catatan"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Lampiran Foto Pemeliharaan (Opsional)</label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMaintCameraOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0A366C] text-white text-xs font-semibold"
                >
                  <Camera className="w-3.5 h-3.5" /> Ambil Foto
                </button>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" /> Upload Foto
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      const loaded: MortuaryDocumentationPhoto[] = [];
                      for (const f of files) {
                        try {
                          const c = await compressImageFileToJpeg(f);
                          loaded.push({ dataUrl: c.dataUrl, fileName: c.fileName, sizeBytes: c.sizeBytes });
                        } catch {
                          // ignore unreadable file
                        }
                      }
                      if (loaded.length > 0) setMaintPhotos((prev) => [...prev, ...loaded]);
                    }}
                  />
                </label>
                <span className="text-[11px] text-slate-500">{maintPhotos.length} foto terlampir</span>
              </div>
              {maintPhotos.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {maintPhotos.map((p, idx) => (
                    <div key={`${p.fileName}-${idx}`} className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
                      <img src={p.dataUrl} alt={p.fileName} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setMaintPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/75 text-white flex items-center justify-center"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setMaintTarget(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Simpan Pemeliharaan</button>
            </div>
          </form>
        </div>
      )}

      {/* Camera Capture Modal Lampiran Foto Pemeliharaan */}
      <CameraCaptureModal
        open={maintCameraOpen}
        title="Foto Pemeliharaan Aset Non Medis"
        subtitle="Ambil foto bukti pemeliharaan langsung melalui kamera (auto-compress JPEG)."
        filePrefix="pemeliharaan_aset"
        onClose={() => setMaintCameraOpen(false)}
        onCapture={(photo) => {
          setMaintPhotos((prev) => [...prev, { dataUrl: photo.dataUrl, fileName: photo.fileName, sizeBytes: photo.sizeBytes }]);
          setMaintCameraOpen(false);
        }}
      />

      {/* In-App PDF Preview Modal (termasuk halaman draft PDF Berita Acara) */}
      {pdfPreview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-3 sm:p-5" role="dialog" aria-modal="true" onClick={closePdfPreview}>
          <div className="w-full max-w-6xl h-[90vh] rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{pdfPreview.fileName}</div>
              <div className="flex items-center gap-2">
                <a
                  href={pdfPreview.url}
                  download={pdfPreview.fileName}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0A366C] text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh PDF
                </a>
                <button type="button" onClick={closePdfPreview} className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              src={pdfPreview.url}
              title={pdfPreview.fileName}
              className="w-full flex-1 bg-slate-200 dark:bg-slate-950"
            />
          </div>
        </div>
      )}

      {/* Camera Capture Modal Bukti Dokumentasi Mutasi Aset */}
      <CameraCaptureModal
        open={mutasiCameraOpen}
        title="Bukti Dokumentasi Mutasi Aset"
        subtitle="Ambil foto bukti dokumentasi langsung melalui kamera (auto-compress JPEG)."
        filePrefix="mutasi_aset"
        onClose={() => setMutasiCameraOpen(false)}
        onCapture={handleMutasiCameraCapture}
      />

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
