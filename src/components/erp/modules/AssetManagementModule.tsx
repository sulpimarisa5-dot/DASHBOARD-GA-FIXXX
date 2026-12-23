import {
  ArrowRightLeft,
  Camera,
  Download,
  Eye,
  FileText,
  ImagePlus,
  Plus,
  Search,
  Trash2,
  Upload,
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
  compressImageFileToJpeg,
  compressServiceEvidenceFile,
  resolveEvidenceBlobUrl,
  type CompressedCameraPhoto,
  type CompressedEvidenceFile,
} from '../../../utils/imageCompress';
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
  unit: string;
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

const emptyParty = (): SerahTerimaParty => ({ name: '', nik: '', jabatan: '', unit: '' });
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
}: AssetManagementModuleProps) {
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [transfers, setTransfers] = useState<AssetTransferRecord[]>([]);
  const [maintenance, setMaintenance] = useState<AssetMaintenanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'active' | 'transfers' | 'maintenance' | 'nonactive'>('active');

  const [search, setSearch] = useState('');
  const [floorFilter, setFloorFilter] = useState('ALL');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [wrenchChoiceTarget, setWrenchChoiceTarget] = useState<AssetRecord | null>(null);
  const [pemusnahanTarget, setPemusnahanTarget] = useState<AssetRecord | null>(null);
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
  const [responsiblePerson, setResponsiblePerson] = useState('');
  const [description, setDescription] = useState('');
  const [assetType, setAssetType] = useState('');
  const [specification, setSpecification] = useState('');
  const [supplier, setSupplier] = useState('');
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
  const [signDate, setSignDate] = useState(() => getTodayIso());
  const [savingMutasi, setSavingMutasi] = useState(false);

  // Maint form
  const [maintType, setMaintType] = useState('Perawatan Berkala');
  const [maintVendor, setMaintVendor] = useState('');
  const [maintCost, setMaintCost] = useState('1000000');
  const [maintNotes, setMaintNotes] = useState('');

  // Form Pemusnahan Aset (seluruh kolom isian dimulai kosong)
  const [pemusnahanInspectionDate, setPemusnahanInspectionDate] = useState('');
  const [pemusnahanDate, setPemusnahanDate] = useState('');
  const [pemusnahanOwnerUnit, setPemusnahanOwnerUnit] = useState('');
  const [pemusnahanLocation, setPemusnahanLocation] = useState('');
  const [pemusnahanReason, setPemusnahanReason] = useState('');
  const [pemusnahanReportNumber, setPemusnahanReportNumber] = useState('');
  const [pemusnahanReportPdf, setPemusnahanReportPdf] = useState<CompressedEvidenceFile | null>(null);
  const [compressingPemusnahanPdf, setCompressingPemusnahanPdf] = useState(false);
  const [pemusnahanPic, setPemusnahanPic] = useState('');
  const [pemusnahanSignature, setPemusnahanSignature] = useState('');
  const [savingPemusnahan, setSavingPemusnahan] = useState(false);
  const pemusnahanPdfInputRef = useRef<HTMLInputElement | null>(null);

  const canCreate = hasModulePermission(roleCode, permissions, 'assets', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'assets', 'edit');
  const canDelete = hasModulePermission(roleCode, permissions, 'assets', 'delete');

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
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);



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
    setPurchaseValue('');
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
        assetType: assetType.trim(),
        specification: specification.trim(),
        supplier: supplier.trim(),
        locationName,
        locationNote: locationNote.trim(),
        departmentName: departmentName.trim(),
        purchaseDate,
        purchaseValue: parseRupiahInput(purchaseValue),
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
      setAssetType('');
      setSpecification('');
      setSupplier('');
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

  const openPemusnahanModal = (asset: AssetRecord) => {
    setError(null);
    setPemusnahanInspectionDate('');
    setPemusnahanDate('');
    setPemusnahanOwnerUnit('');
    setPemusnahanLocation('');
    setPemusnahanReason('');
    setPemusnahanReportNumber('');
    setPemusnahanReportPdf(null);
    setPemusnahanPic('');
    setPemusnahanSignature('');
    if (pemusnahanPdfInputRef.current) pemusnahanPdfInputRef.current.value = '';
    setPemusnahanTarget(asset);
  };

  const handlePemusnahanPdfChange = async (file: File | null | undefined) => {
    if (!file) return;
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Dokumen Berita Acara wajib berformat PDF (.pdf).');
      if (pemusnahanPdfInputRef.current) pemusnahanPdfInputRef.current.value = '';
      return;
    }
    setCompressingPemusnahanPdf(true);
    setError(null);
    try {
      const compressed = await compressServiceEvidenceFile(file, 'berita_acara_pemusnahan');
      setPemusnahanReportPdf(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengompresi file PDF Berita Acara.');
    } finally {
      setCompressingPemusnahanPdf(false);
      if (pemusnahanPdfInputRef.current) pemusnahanPdfInputRef.current.value = '';
    }
  };

  const handleOpenPemusnahanPdfPreview = async () => {
    if (!pemusnahanReportPdf) return;
    try {
      const resolved = await resolveEvidenceBlobUrl(
        pemusnahanReportPdf.dataUrl,
        pemusnahanReportPdf.compression,
        pemusnahanReportPdf.mimeType || 'application/pdf',
      );
      const a = document.createElement('a');
      a.href = resolved;
      a.download = pemusnahanReportPdf.fileName || 'Berita_Acara_Pemusnahan.pdf';
      a.click();
      if (resolved.startsWith('blob:')) {
        setTimeout(() => URL.revokeObjectURL(resolved), 1500);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka file PDF.');
    }
  };

  const isPemusnahanComplete = Boolean(
    pemusnahanInspectionDate &&
      pemusnahanDate &&
      pemusnahanOwnerUnit.trim() &&
      pemusnahanLocation.trim() &&
      pemusnahanReason.trim() &&
      pemusnahanReportNumber.trim() &&
      pemusnahanReportPdf &&
      pemusnahanPic.trim() &&
      pemusnahanSignature,
  );

  const handleSavePemusnahan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pemusnahanTarget) return;
    setError(null);
    if (!isPemusnahanComplete || !pemusnahanReportPdf) {
      setError('Lengkapi seluruh kolom pemusnahan, upload PDF Berita Acara, dan bubuhkan tanda tangan digital.');
      return;
    }
    setSavingPemusnahan(true);
    try {
      const summaryNote = [
        'Pemusnahan Aset',
        `Tgl Pemeriksaan: ${pemusnahanInspectionDate}`,
        `Tgl Pemusnahan: ${pemusnahanDate}`,
        `Unit Pemilik: ${pemusnahanOwnerUnit.trim()}`,
        `Lokasi Aset: ${pemusnahanLocation.trim()}`,
        `Alasan: ${pemusnahanReason.trim()}`,
        `No. Berita Acara: ${pemusnahanReportNumber.trim()}`,
        `PJ: ${pemusnahanPic.trim()}`,
      ].join(' · ');

      await erpApi.updateAsset(token, pemusnahanTarget.id, {
        status: 'Dihapuskan',
        notes: summaryNote,
        disposalData: {
          inspectionDate: pemusnahanInspectionDate,
          disposalDate: pemusnahanDate,
          ownerUnit: pemusnahanOwnerUnit.trim(),
          assetLocation: pemusnahanLocation.trim(),
          reason: pemusnahanReason.trim(),
          reportNumber: pemusnahanReportNumber.trim(),
          reportPdfFileName: pemusnahanReportPdf.fileName,
          reportPdfMimeType: pemusnahanReportPdf.mimeType,
          reportPdfDataUrl: pemusnahanReportPdf.dataUrl,
          reportPdfCompression: pemusnahanReportPdf.compression,
          reportPdfOriginalBytes: pemusnahanReportPdf.originalBytes,
          reportPdfCompressedBytes: pemusnahanReportPdf.compressedBytes,
          responsiblePerson: pemusnahanPic.trim(),
          signatureData: pemusnahanSignature,
          submittedAt: new Date().toISOString(),
        },
      });
      setPemusnahanTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan data pemusnahan aset.');
    } finally {
      setSavingPemusnahan(false);
    }
  };

  const openMutasiModal = () => {
    setError(null);
    setSenderParty({ name: userName, nik: '', jabatan: '', unit: 'GA' });
    setReceiverParty(emptyParty());
    setSerahTerimaItem(emptySerahTerimaItem());
    setMutasiPhotos([]);
    setSerahTerimaNotes([{ no: '', text: '' }]);
    setSenderSignature('');
    setSenderSignName(userName);
    setReceiverSignature('');
    setReceiverSignName('');
    setApproverName('');
    setApproverSignature('');
    setSignDate(getTodayIso());
    setMutasiOpen(true);
  };

  const updateSerahTerimaItem = (patch: Partial<SerahTerimaItem>) => {
    setSerahTerimaItem((prev) => ({ ...prev, ...patch }));
  };

  const handleMutasiCameraCapture = (photo: CompressedCameraPhoto) => {
    setMutasiPhotos((prev) => [
      ...prev,
      { dataUrl: photo.dataUrl, fileName: photo.fileName, sizeBytes: photo.sizeBytes },
    ]);
    setMutasiCameraOpen(false);
  };

  const handleSaveMutasi = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const item = serahTerimaItem;
    if (!senderParty.name.trim() || !receiverParty.name.trim() || !receiverParty.unit.trim()) {
      setError('Nama pihak yang menyerahkan, nama penerima, dan unit penerima wajib diisi.');
      return;
    }
    if (!item.name.trim()) {
      setError('Nama aset pada rincian aset wajib diisi.');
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
      // Aset dicari dari Kode Inventaris / Nama Aset; bila belum terdaftar,
      // aset dibuat dulu dari rincian yang diinput, lalu dimutasi.
      const norm = (v: string) => v.trim().toUpperCase();
      let asset = assets.find(
        (a) =>
          (item.code.trim() && norm(a.assetCode) === norm(item.code)) ||
          norm(a.name) === norm(item.name),
      );
      if (!asset) {
        const created = await erpApi.createAsset(token, {
          assetCode: item.code.trim(),
          name: item.name.trim(),
          categoryId: '',
          categoryName: item.merk.trim(),
          assetType: item.tipe.trim(),
          serialNumber: item.serialNumber.trim(),
          locationName: ASSET_FLOOR_LOCATIONS[0],
          departmentName: senderParty.unit.trim() || 'GA',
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
          locationName: ASSET_FLOOR_LOCATIONS[0],
          departmentName: senderParty.unit.trim() || 'GA',
          photos: mutasiPhotos,
        } as AssetRecord;
      }
      const notes = [
        'Form Serah Terima Aset Non-Medis',
        `Menyerahkan: ${senderParty.name.trim()} (${senderParty.nik.trim() || '-'}, ${senderParty.jabatan.trim() || '-'}, ${senderParty.unit.trim() || '-'})`,
        `Menerima: ${receiverParty.name.trim()} (${receiverParty.nik.trim() || '-'}, ${receiverParty.jabatan.trim() || '-'}, ${receiverParty.unit.trim()})`,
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
      ]
        .filter(Boolean)
        .join(' · ');
      await erpApi.transferAsset(token, asset.id, {
        toLocation: asset.locationName,
        toDepartment: receiverParty.unit.trim(),
        transferredBy: senderParty.name.trim(),
        transferDate: signDate,
        notes,
      });
      const existingPhotos = asset.photos ?? [];
      await erpApi.updateAsset(token, asset.id, {
        name: item.name.trim(),
        categoryName: item.merk.trim() || asset.categoryName,
        assetType: item.tipe.trim(),
        serialNumber: item.serialNumber.trim(),
        condition: item.condition,
        responsiblePerson: receiverParty.name.trim(),
        photos: [...existingPhotos, ...mutasiPhotos],
        photoUrl: existingPhotos[0]?.dataUrl ?? mutasiPhotos[0]?.dataUrl ?? asset.photoUrl ?? '',
      });
      setMutasiOpen(false);
      setTab('transfers');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan mutasi aset.');
    } finally {
      setSavingMutasi(false);
    }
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
  ];
  const assetExportRows = (list: AssetRecord[]) =>
    list.map((a) => ({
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
    }));
  const transferExportColumns = [
    'Tanggal',
    'Kode Aset',
    'Nama Aset',
    'Dari Lokasi / Unit',
    'Ke Lokasi / Unit',
    'Petugas',
    'Catatan',
  ];
  const transferExportRows = transfers.map((t) => ({
    Tanggal: t.transferDate,
    'Kode Aset': t.assetCode,
    'Nama Aset': t.assetName,
    'Dari Lokasi / Unit': `${t.fromLocation} (${t.fromDepartment || '-'})`,
    'Ke Lokasi / Unit': `${t.toLocation} (${t.toDepartment || '-'})`,
    Petugas: t.transferredBy,
    Catatan: t.notes || '-',
  }));
  const maintenanceExportColumns = [
    'Tanggal',
    'Kode Aset',
    'Nama Aset',
    'Jenis Pemeliharaan',
    'Vendor',
    'Biaya',
    'Status',
    'Catatan',
  ];
  const maintenanceExportRows = maintenance.map((m) => ({
    Tanggal: m.maintenanceDate,
    'Kode Aset': m.assetCode,
    'Nama Aset': m.assetName,
    'Jenis Pemeliharaan': m.maintenanceType,
    Vendor: m.vendor || '-',
    Biaya: formatIdr(m.cost),
    Status: m.status,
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
                assetExportColumns,
                assetExportRows(filtered),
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
          {canCreate && (
            <button
              type="button"
              onClick={openMutasiModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Mutasi Aset
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Highlight: klik untuk menampilkan daftar / riwayatnya */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            id: 'active' as const,
            label: 'Total Aset Aktif',
            value: assets.filter((a) => a.status !== 'Dihapuskan').length,
            sub: `Dari ${assets.length} total aset terdaftar`,
            color: 'text-[#0077B6] dark:text-sky-400',
          },
          {
            id: 'transfers' as const,
            label: 'Riwayat Mutasi Aset',
            value: transfers.length,
            sub: 'Klik untuk melihat riwayat mutasi',
            color: 'text-emerald-600 dark:text-emerald-400',
          },
          {
            id: 'maintenance' as const,
            label: 'Riwayat Pemeliharaan Aset',
            value: maintenance.length,
            sub: 'Klik untuk melihat riwayat pemeliharaan',
            color: 'text-amber-600 dark:text-amber-400',
          },
          {
            id: 'nonactive' as const,
            label: 'Total Aset Non Aktif',
            value: assets.filter((a) => a.status === 'Dihapuskan').length,
            sub: 'Klik untuk melihat aset non aktif',
            color: 'text-rose-600 dark:text-rose-400',
          },
        ].map((h) => (
          <button
            key={h.id}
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

      {(tab === 'active' || tab === 'nonactive') && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {tab === 'active' ? 'Daftar Aset Aktif' : 'Daftar Aset Non Aktif'}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {renderFloorUnitDropdowns()}
              {renderExportButtons(
                tab === 'active' ? 'Daftar-Aset-Aktif-GA' : 'Daftar-Aset-Non-Aktif-GA',
                tab === 'active'
                  ? 'Daftar Aset Aktif Divisi GA'
                  : 'Daftar Aset Non Aktif Divisi GA',
                assetExportColumns,
                assetExportRows(filtered),
                true,
              )}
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
                    <th className="px-4 py-3 font-semibold">Kode</th>
                    <th className="px-4 py-3 font-semibold">Nama Aset</th>
                    <th className="px-4 py-3 font-semibold">Merk</th>
                    <th className="px-4 py-3 font-semibold">Lokasi &amp; Unit</th>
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
                            <div className="text-[11px] text-slate-500">
                              PIC: {a.responsiblePerson}
                              {a.assetType ? ` · Tipe: ${a.assetType}` : ''}
                              {a.supplier ? ` · Supplier: ${a.supplier}` : ''}
                            </div>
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
                                      openMutasiModal();
                                      setSerahTerimaItem({
                                        name: a.name,
                                        code: a.assetCode,
                                        merk: a.categoryName || '',
                                        tipe: a.assetType || '',
                                        serialNumber: '',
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
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Riwayat Mutasi Aset ({transfers.length})
            </h2>
            {renderExportButtons(
              'Riwayat-Mutasi-Aset-GA',
              'Riwayat Mutasi Aset Divisi GA',
              transferExportColumns,
              transferExportRows,
            )}
          </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Kode</th>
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
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    Belum ada riwayat mutasi aset.
                  </td>
                </tr>
              ) : (
                transfers.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-mono font-semibold">{t.assetCode}</td>
                    <td className="px-4 py-3 font-mono">{t.transferDate}</td>
                    <td className="px-4 py-3 font-semibold">{t.assetName}</td>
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
        </div>
      )}

      {tab === 'maintenance' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Riwayat Pemeliharaan Aset ({maintenance.length})
            </h2>
            {renderExportButtons(
              'Riwayat-Pemeliharaan-Aset-GA',
              'Riwayat Pemeliharaan Aset Divisi GA',
              maintenanceExportColumns,
              maintenanceExportRows,
            )}
          </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Kode</th>
                <th className="px-4 py-3 font-semibold">Tanggal</th>
                <th className="px-4 py-3 font-semibold">Aset</th>
                <th className="px-4 py-3 font-semibold">Jenis Pemeliharaan</th>
                <th className="px-4 py-3 font-semibold">Vendor</th>
                <th className="px-4 py-3 font-semibold">Biaya</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {maintenance.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    Belum ada riwayat pemeliharaan aset.
                  </td>
                </tr>
              ) : (
                maintenance.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3 font-mono font-semibold">{m.assetCode}</td>
                    <td className="px-4 py-3 font-mono">{m.maintenanceDate}</td>
                    <td className="px-4 py-3 font-semibold">{m.assetName}</td>
                    <td className="px-4 py-3">{m.maintenanceType}</td>
                    <td className="px-4 py-3">{m.vendor || '-'}</td>
                    <td className="px-4 py-3 font-mono">{formatIdr(m.cost)}</td>
                    <td className="px-4 py-3 font-semibold">{m.status}</td>
                    <td className="px-4 py-3 text-slate-500">{m.notes || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {/* Create Asset Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateAsset} className="w-full max-w-2xl rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3 max-h-[90vh] overflow-y-auto">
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
                  value={assetCode}
                  onChange={(e) => setAssetCode(e.target.value)}
                  placeholder="Masukkan kode aset / inventaris"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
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
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Tipe</label>
                <input
                  type="text"
                  value={assetType}
                  onChange={(e) => setAssetType(e.target.value)}
                  placeholder="Masukkan tipe aset"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Spesifikasi</label>
                <input
                  type="text"
                  value={specification}
                  onChange={(e) => setSpecification(e.target.value)}
                  placeholder="Masukkan spesifikasi aset"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Supplier</label>
                <input
                  type="text"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  placeholder="Masukkan nama supplier"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Harga Beli</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={purchaseValue}
                  onChange={(e) => setPurchaseValue(formatRupiahInput(e.target.value))}
                  placeholder="Rp 0"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Lantai</label>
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
                <label className="block text-xs font-semibold mb-1">Unit</label>
                <input
                  type="text"
                  value={departmentName}
                  onChange={(e) => setDepartmentName(e.target.value)}
                  placeholder="Masukkan nama unit"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Lokasi</label>
                <input
                  type="text"
                  value={locationNote}
                  onChange={(e) => setLocationNote(e.target.value)}
                  placeholder="Masukkan lokasi"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Kondisi</label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as AssetRecord['condition'])}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="Baru">Baru</option>
                  <option value="Baik">Baik</option>
                  <option value="Perlu Perbaikan">Perlu Perbaikan</option>
                  <option value="Rusak">Rusak</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">PIC</label>
                <input
                  type="text"
                  value={responsiblePerson}
                  onChange={(e) => setResponsiblePerson(e.target.value)}
                  placeholder="Masukkan nama PIC"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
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
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Tambah Mutasi Aset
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

            {/* A. Pihak Serah - Terima */}
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-2">
                A. Pihak Serah - Terima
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
                        ['unit', 'Unit/Departemen', 'Masukkan unit/departemen'],
                      ] as const
                    ).map(([key, label, placeholder]) => (
                      <div key={key} className="grid grid-cols-[110px_1fr] items-center gap-2">
                        <label className="text-xs font-semibold">{label}</label>
                        <input
                          type="text"
                          value={party[key]}
                          onChange={(e) => setParty({ ...party, [key]: e.target.value })}
                          placeholder={placeholder}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {/* B. Rincian Aset Non-Medis (1x input) */}
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-2">
                B. Rincian Aset Non-Medis
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ['name', 'Nama Aset', 'Masukkan nama aset'],
                    ['code', 'Kode Inventaris', 'Masukkan kode inventaris'],
                    ['merk', 'Merk', 'Masukkan merk aset'],
                    ['tipe', 'Tipe', 'Masukkan tipe aset'],
                    ['serialNumber', 'No. Seri', 'Masukkan no. seri aset'],
                  ] as const
                ).map(([key, label, placeholder]) => (
                  <div key={key}>
                    <label className="block text-xs font-semibold mb-1">{label}</label>
                    <input
                      type="text"
                      value={serahTerimaItem[key]}
                      onChange={(e) => updateSerahTerimaItem({ [key]: e.target.value })}
                      placeholder={placeholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>
                ))}
                <div>
                  <label className="block text-xs font-semibold mb-1">Kondisi</label>
                  <select
                    value={serahTerimaItem.condition}
                    onChange={(e) =>
                      updateSerahTerimaItem({
                        condition: e.target.value as SerahTerimaItem['condition'],
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="Baik">Baik</option>
                    <option value="Rusak">Rusak</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Keterangan</label>
                  <input
                    type="text"
                    value={serahTerimaItem.notes}
                    onChange={(e) => updateSerahTerimaItem({ notes: e.target.value })}
                    placeholder="Keterangan aset"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                {/* Bukti Dokumentasi di sebelah kanan Keterangan */}
                <div>
                <label className="block text-xs font-semibold mb-1.5">Bukti Dokumentasi <span className="text-rose-600">*Wajib</span></label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMutasiCameraOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A]"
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
                      </div>
                    ))}
                  </div>
                )}
                </div>
              </div>
            </div>

            {/* C. Catatan / Kelengkapan Aset */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  C. Catatan / Kelengkapan Aset
                </h3>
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
              </div>
              <div className="space-y-2">
                {serahTerimaNotes.map((note, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_2fr_auto] gap-2 items-center">
                    <input
                      type="text"
                      value={note.no}
                      onChange={(e) =>
                        setSerahTerimaNotes((prev) =>
                          prev.map((n, i) => (i === idx ? { ...n, no: e.target.value } : n)),
                        )
                      }
                      placeholder="No / Kode aset"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <input
                      type="text"
                      value={note.text}
                      onChange={(e) =>
                        setSerahTerimaNotes((prev) =>
                          prev.map((n, i) => (i === idx ? { ...n, text: e.target.value } : n)),
                        )
                      }
                      placeholder="Catatan / kelengkapan aset"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    {serahTerimaNotes.length > 1 ? (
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

            {/* E. Tanda Tangan */}
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-2">
                E. Tanda Tangan
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-2">
                  <SignaturePad
                    label="Yang Menyerahkan"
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
                    value={approverSignature}
                    onChange={setApproverSignature}
                    height={96}
                    nameValue={approverName}
                    onNameChange={setApproverName}
                    namePlaceholder="Nama GA/Atasan/Asset Management"
                  />
                </div>
              </div>
              <div className="grid grid-cols-[110px_1fr] items-center gap-2 mt-3 max-w-sm">
                <label className="text-xs font-semibold">Tanggal</label>
                <input
                  type="date"
                  value={signDate}
                  onChange={(e) => setSignDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMutasiOpen(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingMutasi}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingMutasi ? 'Menyimpan...' : 'Simpan Mutasi Aset'}
              </button>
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
              onClick={() => { setMaintTarget(wrenchChoiceTarget); setWrenchChoiceTarget(null); }}
              className="w-full px-4 py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
            >
              Pemeliharaan
            </button>
            <button
              type="button"
              onClick={() => {
                const target = wrenchChoiceTarget;
                setWrenchChoiceTarget(null);
                openPemusnahanModal(target);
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

      {/* Form Pemusnahan Aset */}
      {pemusnahanTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSavePemusnahan}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Form Pemusnahan Aset
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {pemusnahanTarget.assetCode} — {pemusnahanTarget.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPemusnahanTarget(null)}
                aria-label="Tutup form pemusnahan"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Baris 1: Tanggal Pemeriksaan | Tanggal Pemusnahan */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Pemeriksaan <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={pemusnahanInspectionDate}
                  onChange={(e) => setPemusnahanInspectionDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Pemusnahan <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={pemusnahanDate}
                  onChange={(e) => setPemusnahanDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            {/* Baris 2: Unit Pemilik Aset | Lokasi Aset */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Unit Pemilik Aset <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={pemusnahanOwnerUnit}
                  onChange={(e) => setPemusnahanOwnerUnit(e.target.value)}
                  placeholder="Masukkan unit pemilik aset"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Lokasi Aset <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={pemusnahanLocation}
                  onChange={(e) => setPemusnahanLocation(e.target.value)}
                  placeholder="Masukkan lokasi aset"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            {/* Baris 3: Alasan Pemusnahan | Nomor Berita Acara + Upload PDF */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Alasan Pemusnahan <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={pemusnahanReason}
                  onChange={(e) => setPemusnahanReason(e.target.value)}
                  placeholder="Masukkan alasan pemusnahan"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="space-y-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Nomor Berita Acara <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={pemusnahanReportNumber}
                    onChange={(e) => setPemusnahanReportNumber(e.target.value)}
                    placeholder="Masukkan nomor berita acara"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={compressingPemusnahanPdf}
                      onClick={() => pemusnahanPdfInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[#0B2C5F] dark:text-slate-100 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {compressingPemusnahanPdf
                        ? 'Mengompresi PDF...'
                        : 'Upload PDF Berita Acara (Auto-Compress)'}
                    </button>
                    <input
                      ref={pemusnahanPdfInputRef}
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={(e) => handlePemusnahanPdfChange(e.target.files?.[0])}
                      className="hidden"
                    />
                  </div>
                  {pemusnahanReportPdf && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-2.5 py-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={handleOpenPemusnahanPdfPreview}
                        className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-semibold truncate hover:underline cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{pemusnahanReportPdf.fileName}</span>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {Math.round(pemusnahanReportPdf.compressedBytes / 1024)} KB
                        </span>
                        <button
                          type="button"
                          onClick={() => setPemusnahanReportPdf(null)}
                          title="Hapus PDF"
                          className="p-0.5 rounded text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/50 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Penanggung Jawab & Tanda Tangan Digital */}
            <div className="space-y-3 pt-1 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Penanggung Jawab <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={pemusnahanPic}
                  onChange={(e) => setPemusnahanPic(e.target.value)}
                  placeholder="Masukkan nama penanggung jawab"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <SignaturePad
                  label="Tanda Tangan Digital *"
                  value={pemusnahanSignature}
                  onChange={setPemusnahanSignature}
                />
              </div>
            </div>

            {!isPemusnahanComplete && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">
                Lengkapi seluruh kolom bertanda *, upload PDF Berita Acara, dan bubuhkan tanda tangan digital untuk menyimpan.
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPemusnahanTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!isPemusnahanComplete || savingPemusnahan || compressingPemusnahanPdf}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {savingPemusnahan ? 'Menyimpan...' : 'Simpan Pemusnahan'}
              </button>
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
