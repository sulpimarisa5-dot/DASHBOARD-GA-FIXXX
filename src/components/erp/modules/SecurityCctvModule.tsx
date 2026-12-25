import {
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Edit3,
  Eye,
  ImagePlus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ErpMenuId,
  ErpRoleCode,
  MortuaryDocumentationPhoto,
  RolePermissionEntry,
  SecurityCctvComplianceRecord,
  SecurityCctvOpeningRecord,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { hasGranularModulePermission } from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../../utils/imageCompress';
import { CameraCaptureModal } from '../CameraCaptureModal';

interface SecurityCctvModuleProps {
  onSelectMenu: (menu: ErpMenuId) => void;
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  onChecklistChanged?: () => void | Promise<void>;
}

type PhotoSlot = 'identity' | 'foundItem' | 'handover';
type CctvFormTab = 'opening' | 'compliance';

const SECURITY_SUB_TABS: Array<{ id: ErpMenuId; label: string }> = [
  { id: 'div-security-patrol', label: 'Patroli Keamanan' },
  { id: 'div-security-visitor', label: 'Visitor & Akses Tamu' },
  { id: 'div-security-pos', label: 'Monitoring Pos (Non-CCTV)' },
  { id: 'div-security-cctv', label: 'Monitoring CCTV' },
  { id: 'div-security-sla', label: 'SLA' },
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentMonthIso(): string {
  return getTodayIso().slice(0, 7);
}

function getCurrentTimeHm(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function formatMonthLabel(ym: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  if (!match) return ym || '-';
  const months = [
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
  const idx = Number(match[2]) - 1;
  return `${months[idx] ?? match[2]} ${match[1]}`;
}

const PHOTO_SLOT_META: Record<PhotoSlot, { title: string; subtitle: string; prefix: string }> = {
  identity: {
    title: 'Bukti Identitas Pemohon',
    subtitle: 'Foto KTP / kartu identitas pemohon pembukaan CCTV',
    prefix: 'cctv_identitas',
  },
  foundItem: {
    title: 'Barang yang Ditemukan',
    subtitle: 'Dokumentasi barang yang ditemukan berdasarkan rekaman CCTV',
    prefix: 'cctv_barang',
  },
  handover: {
    title: 'Bukti Serah Terima',
    subtitle: 'Foto serah terima barang / berita acara pembukaan CCTV',
    prefix: 'cctv_serah_terima',
  },
};

export function SecurityCctvModule({
  onSelectMenu,
  token,
  roleCode,
  permissions,
  userName,
  onChecklistChanged,
}: SecurityCctvModuleProps) {
  const [activeSubTab, setActiveSubTab] = useState<CctvFormTab>('opening');

  // --- Form Pembukaan CCTV state ---
  const [records, setRecords] = useState<SecurityCctvOpeningRecord[]>([]);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const [applicantName, setApplicantName] = useState('');
  const [applicantNote, setApplicantNote] = useState('');
  const [applicantIdentityPhotos, setApplicantIdentityPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [openingRequestTime, setOpeningRequestTime] = useState(() => getCurrentTimeHm());
  const [foundItemPhotos, setFoundItemPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [itemCondition, setItemCondition] = useState('');
  const [handoverProofPhotos, setHandoverProofPhotos] = useState<MortuaryDocumentationPhoto[]>([]);

  const [cameraSlot, setCameraSlot] = useState<PhotoSlot | null>(null);
  const [compressingSlot, setCompressingSlot] = useState<PhotoSlot | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{ dataUrl: string; title: string } | null>(null);

  // --- Form Pencatatan Kepatuhan Monitoring CCTV (FRM/MHKN/GA/018-00) state ---
  const [complianceRecords, setComplianceRecords] = useState<SecurityCctvComplianceRecord[]>([]);
  const [compliancePeriodFilter, setCompliancePeriodFilter] = useState<string>(() => getCurrentMonthIso());
  const [complianceSearch, setComplianceSearch] = useState('');
  const [editingComplianceId, setEditingComplianceId] = useState<string | null>(null);

  const [monitoringDate, setMonitoringDate] = useState(() => getTodayIso());
  const [recorderMachineNumber, setRecorderMachineNumber] = useState('');
  const [cctvNumber, setCctvNumber] = useState('');
  const [area, setArea] = useState('');
  const [location, setLocation] = useState('');
  const [incidentType, setIncidentType] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [itPortalNumber, setItPortalNumber] = useState('');
  const [restoredDate, setRestoredDate] = useState('');
  const [resultText, setResultText] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const identityGalleryRef = useRef<HTMLInputElement | null>(null);
  const foundItemGalleryRef = useRef<HTMLInputElement | null>(null);
  const handoverGalleryRef = useRef<HTMLInputElement | null>(null);

  const canCreate = hasGranularModulePermission(roleCode, permissions, 'security', 'create', 'division-ops');
  const canEdit = hasGranularModulePermission(roleCode, permissions, 'security', 'edit', 'division-ops');

  const load = useCallback(async () => {
    try {
      const [openRes, compRes] = await Promise.all([
        erpApi.getSecurityCctvOpenings(token),
        erpApi.getSecurityCctvCompliance(token),
      ]);
      setRecords(openRes.records);
      setComplianceRecords(compRes.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Monitoring CCTV.');
    }
  }, [token]);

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

  const resetForm = () => {
    setEditingId(null);
    setApplicantName('');
    setApplicantNote('');
    setApplicantIdentityPhotos([]);
    setOpeningRequestTime(getCurrentTimeHm());
    setFoundItemPhotos([]);
    setItemCondition('');
    setHandoverProofPhotos([]);
    setError(null);
  };

  const resetComplianceForm = () => {
    setEditingComplianceId(null);
    setMonitoringDate(getTodayIso());
    setRecorderMachineNumber('');
    setCctvNumber('');
    setArea('');
    setLocation('');
    setIncidentType('');
    setActionTaken('');
    setItPortalNumber('');
    setRestoredDate('');
    setResultText('');
    setError(null);
  };

  const appendPhotosToSlot = (slot: PhotoSlot, nextPhotos: MortuaryDocumentationPhoto[]) => {
    if (slot === 'identity') {
      setApplicantIdentityPhotos((prev) => [...prev, ...nextPhotos]);
    } else if (slot === 'foundItem') {
      setFoundItemPhotos((prev) => [...prev, ...nextPhotos]);
    } else {
      setHandoverProofPhotos((prev) => [...prev, ...nextPhotos]);
    }
  };

  const removePhotoFromSlot = (slot: PhotoSlot, index: number) => {
    if (slot === 'identity') {
      setApplicantIdentityPhotos((prev) => prev.filter((_, idx) => idx !== index));
    } else if (slot === 'foundItem') {
      setFoundItemPhotos((prev) => prev.filter((_, idx) => idx !== index));
    } else {
      setHandoverProofPhotos((prev) => prev.filter((_, idx) => idx !== index));
    }
  };

  const handleCameraCapture = (photo: CompressedCameraPhoto) => {
    if (!cameraSlot) return;
    appendPhotosToSlot(cameraSlot, [
      {
        dataUrl: photo.dataUrl,
        fileName: photo.fileName,
        sizeBytes: photo.sizeBytes,
      },
    ]);
    setCameraSlot(null);
  };

  const handleGalleryUpload = async (slot: PhotoSlot, e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setCompressingSlot(slot);
    setError(null);
    try {
      const compressedList: MortuaryDocumentationPhoto[] = [];
      const prefix = PHOTO_SLOT_META[slot].prefix;
      for (const file of Array.from(files)) {
        const compressed = await compressImageFileToJpeg(file, prefix);
        compressedList.push({
          dataUrl: compressed.dataUrl,
          fileName: compressed.fileName,
          sizeBytes: compressed.sizeBytes,
        });
      }
      appendPhotosToSlot(slot, compressedList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto dari galeri.');
    } finally {
      setCompressingSlot(null);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      requestDate: getTodayIso(),
      applicantName: applicantName.trim(),
      applicantNote: applicantNote.trim(),
      applicantIdentityPhotos,
      openingRequestTime: openingRequestTime.trim(),
      foundItemPhotos,
      itemCondition: itemCondition.trim(),
      handoverProofPhotos,
      recordedBy: userName,
    };

    try {
      if (editingId) {
        await erpApi.updateSecurityCctvOpening(token, editingId, payload);
        setNotice('Data Form Pembukaan CCTV berhasil diperbarui.');
      } else {
        await erpApi.createSecurityCctvOpening(token, payload);
        setNotice('Data Form Pembukaan CCTV berhasil disimpan.');
      }
      resetForm();
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Form Pembukaan CCTV.');
    }
  };

  const handleEdit = (rec: SecurityCctvOpeningRecord) => {
    setActiveSubTab('opening');
    setEditingId(rec.id);
    setApplicantName(rec.applicantName);
    setApplicantNote(rec.applicantNote ?? '');
    setApplicantIdentityPhotos(rec.applicantIdentityPhotos ?? []);
    setOpeningRequestTime(rec.openingRequestTime || getCurrentTimeHm());
    setFoundItemPhotos(rec.foundItemPhotos ?? []);
    setItemCondition(rec.itemCondition);
    setHandoverProofPhotos(rec.handoverProofPhotos ?? []);
    setError(null);
    setNotice(null);
    document.getElementById('erp-main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await erpApi.deleteSecurityCctvOpening(token, id);
      if (editingId === id) resetForm();
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus data pembukaan CCTV.');
    }
  };

  const handleComplianceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      periodMonth: monitoringDate ? monitoringDate.slice(0, 7) : compliancePeriodFilter || getCurrentMonthIso(),
      monitoringDate,
      recorderMachineNumber: recorderMachineNumber.trim(),
      cctvNumber: cctvNumber.trim(),
      area: area.trim(),
      location: location.trim(),
      incidentType: incidentType.trim(),
      actionTaken: actionTaken.trim(),
      itPortalNumber: itPortalNumber.trim(),
      restoredDate: restoredDate.trim(),
      result: resultText.trim(),
      recordedBy: userName,
    };

    try {
      if (editingComplianceId) {
        await erpApi.updateSecurityCctvCompliance(token, editingComplianceId, payload);
        setNotice('Catatan Kepatuhan Monitoring CCTV berhasil diperbarui.');
      } else {
        await erpApi.createSecurityCctvCompliance(token, payload);
        setNotice('Catatan Kepatuhan Monitoring CCTV berhasil ditambahkan.');
      }
      if (monitoringDate) {
        setCompliancePeriodFilter(monitoringDate.slice(0, 7));
      }
      resetComplianceForm();
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Form Pencatatan Kepatuhan Monitoring CCTV.');
    }
  };

  const handleEditCompliance = (rec: SecurityCctvComplianceRecord) => {
    setActiveSubTab('compliance');
    setEditingComplianceId(rec.id);
    setMonitoringDate(rec.monitoringDate || getTodayIso());
    setRecorderMachineNumber(rec.recorderMachineNumber);
    setCctvNumber(rec.cctvNumber);
    setArea(rec.area);
    setLocation(rec.location);
    setIncidentType(rec.incidentType);
    setActionTaken(rec.actionTaken);
    setItPortalNumber(rec.itPortalNumber);
    setRestoredDate(rec.restoredDate);
    setResultText(rec.result);
    setError(null);
    setNotice(null);
    document.getElementById('erp-main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteCompliance = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await erpApi.deleteSecurityCctvCompliance(token, id);
      if (editingComplianceId === id) resetComplianceForm();
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus catatan kepatuhan CCTV.');
    }
  };

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        r.requestCode.toLowerCase().includes(q) ||
        r.applicantName.toLowerCase().includes(q) ||
        (r.applicantNote ?? '').toLowerCase().includes(q) ||
        r.itemCondition.toLowerCase().includes(q) ||
        r.openingRequestTime.toLowerCase().includes(q) ||
        r.recordedBy.toLowerCase().includes(q),
    );
  }, [records, search]);

  const filteredComplianceRecords = useMemo(() => {
    const q = complianceSearch.trim().toLowerCase();
    return complianceRecords.filter((r) => {
      if (compliancePeriodFilter && r.periodMonth && r.periodMonth !== compliancePeriodFilter) {
        return false;
      }
      if (!q) return true;
      return (
        r.monitoringDate.toLowerCase().includes(q) ||
        r.recorderMachineNumber.toLowerCase().includes(q) ||
        r.cctvNumber.toLowerCase().includes(q) ||
        r.area.toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q) ||
        r.incidentType.toLowerCase().includes(q) ||
        r.actionTaken.toLowerCase().includes(q) ||
        r.itPortalNumber.toLowerCase().includes(q) ||
        r.restoredDate.toLowerCase().includes(q) ||
        r.result.toLowerCase().includes(q)
      );
    });
  }, [complianceRecords, compliancePeriodFilter, complianceSearch]);

  const handleExport = () => {
    if (activeSubTab === 'opening') {
      exportRowsToExcel(
        'Laporan-Form-Pembukaan-CCTV-Security',
        'Laporan Form Pembukaan CCTV — Security MHKN',
        [
          'Kode',
          'Tanggal',
          'Nama Identitas Pemohon',
          'Keterangan',
          'Waktu Permintaan Pembukaan',
          'Jumlah Foto Bukti Identitas',
          'Jumlah Foto Barang Ditemukan',
          'Kondisi Barang',
          'Jumlah Foto Bukti Serah Terima',
          'Petugas',
        ],
        filteredRecords.map((r) => ({
          Kode: r.requestCode,
          Tanggal: r.requestDate,
          'Nama Identitas Pemohon': r.applicantName,
          Keterangan: r.applicantNote || '-',
          'Waktu Permintaan Pembukaan': r.openingRequestTime,
          'Jumlah Foto Bukti Identitas': r.applicantIdentityPhotos.length,
          'Jumlah Foto Barang Ditemukan': r.foundItemPhotos.length,
          'Kondisi Barang': r.itemCondition,
          'Jumlah Foto Bukti Serah Terima': r.handoverProofPhotos.length,
          Petugas: r.recordedBy,
        })),
        { generatedBy: userName },
      );
    } else {
      exportRowsToExcel(
        `Formulir-Pencatatan-Kepatuhan-Monitoring-CCTV-${compliancePeriodFilter || 'Semua'}`,
        `FORMULIR PENCATATAN KEPATUHAN MONITORING CCTV (FRM/MHKN/GA/018-00) — Bulan: ${compliancePeriodFilter ? formatMonthLabel(compliancePeriodFilter) : 'Semua Periode'}`,
        [
          'Tgl Pemantauan',
          'Nomor Mesin Rekam',
          'Nomor CCTV',
          'Area',
          'Lokasi',
          'Jenis Kejadian/Kerusakan',
          'Tindakan yang Dilakukan',
          'Nomor Portal IT',
          'Tgl Kembali Menyala',
          'Result',
        ],
        filteredComplianceRecords.map((r) => ({
          'Tgl Pemantauan': r.monitoringDate,
          'Nomor Mesin Rekam': r.recorderMachineNumber,
          'Nomor CCTV': r.cctvNumber,
          Area: r.area,
          Lokasi: r.location,
          'Jenis Kejadian/Kerusakan': r.incidentType,
          'Tindakan yang Dilakukan': r.actionTaken,
          'Nomor Portal IT': r.itPortalNumber,
          'Tgl Kembali Menyala': r.restoredDate,
          Result: r.result,
        })),
        { generatedBy: userName },
      );
    }
  };

  const renderPhotoUploadSection = (
    slot: PhotoSlot,
    photos: MortuaryDocumentationPhoto[],
    inputRef: React.RefObject<HTMLInputElement | null>,
  ) => {
    const meta = PHOTO_SLOT_META[slot];
    const isCompressing = compressingSlot === slot;
    return (
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/70 dark:bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <label className="block text-xs font-bold text-[#0B2C5F] dark:text-white">
              {meta.title}
            </label>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{meta.subtitle}</p>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {photos.length} foto
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCameraSlot(slot)}
            disabled={isCompressing}
            className="btn-ocean inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Ambil Foto Kamera</span>
          </button>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={isCompressing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#00A859]" />
            <span>{isCompressing ? 'Mengompresi...' : 'Pilih Dari Galeri'}</span>
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => handleGalleryUpload(slot, e)}
            className="hidden"
          />
        </div>

        {photos.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-1">
            {photos.map((photo, idx) => (
              <div
                key={`${photo.fileName}-${idx}`}
                className="group relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
              >
                <button
                  type="button"
                  onClick={() => setPreviewPhoto({ dataUrl: photo.dataUrl, title: `${meta.title} #${idx + 1}` })}
                  className="block w-full aspect-[4/3] overflow-hidden cursor-pointer"
                >
                  <img
                    src={photo.dataUrl}
                    alt={`${meta.title} ${idx + 1}`}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                </button>
                <div className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-slate-950/70 text-[10px] font-mono text-white">
                  {Math.max(1, Math.round(photo.sizeBytes / 1024))} KB
                </div>
                <button
                  type="button"
                  onClick={() => removePhotoFromSlot(slot, idx)}
                  aria-label={`Hapus foto ${meta.title}`}
                  className="absolute top-1 right-1 w-6 h-6 rounded-full bg-red-600/90 hover:bg-red-700 text-white flex items-center justify-center shadow cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-[11px] text-slate-400 dark:text-slate-500 italic">
            Belum ada foto diunggah. Foto kamera maupun galeri akan otomatis dikompresi.
          </div>
        )}
      </div>
    );
  };

  const renderTablePhotoThumbs = (photos: MortuaryDocumentationPhoto[], label: string) => {
    if (!photos || photos.length === 0) {
      return <span className="text-[11px] text-slate-400">-</span>;
    }
    return (
      <div className="flex items-center gap-1.5 flex-wrap">
        {photos.slice(0, 3).map((p, idx) => (
          <button
            key={`${p.fileName}-${idx}`}
            type="button"
            onClick={() => setPreviewPhoto({ dataUrl: p.dataUrl, title: `${label} #${idx + 1}` })}
            className="relative w-10 h-10 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:ring-2 hover:ring-sky-500 transition cursor-pointer"
            title={`Lihat ${label}`}
          >
            <img src={p.dataUrl} alt={label} className="w-full h-full object-cover" />
            <span className="absolute inset-0 bg-slate-950/0 hover:bg-slate-950/30 flex items-center justify-center transition">
              <Eye className="w-3 h-3 text-white opacity-0 hover:opacity-100" />
            </span>
          </button>
        ))}
        {photos.length > 3 && (
          <span className="text-[10px] font-mono font-semibold text-slate-500">
            +{photos.length - 3}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Security Sub-Menu Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-full">
          {SECURITY_SUB_TABS.map((tab) => {
            const active = tab.id === 'div-security-cctv';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectMenu(tab.id)}
                className={`px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer ${
                  active
                    ? 'glass-pill-active text-white'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-white/60 dark:hover:bg-white/10'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Header */}
      <div className="liquid-glass rounded-[30px] p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#0B2C5F]/10 dark:bg-sky-500/15 text-[#0B2C5F] dark:text-sky-300 flex items-center justify-center shrink-0">
            <Video className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-[#0B2C5F] dark:text-white">
              Security — Monitoring CCTV
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Form Pembukaan CCTV serta Formulir Pencatatan Kepatuhan Monitoring CCTV (FRM/MHKN/GA/018-00).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#00A859]" />
          <span>Export Excel</span>
        </button>
      </div>

      {/* Sub-form Switcher: Form Pembukaan CCTV | Form Pencatatan Kepatuhan Monitoring CCTV */}
      <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-2xl border border-white/80 dark:border-slate-700/60">
        <button
          type="button"
          onClick={() => {
            setActiveSubTab('opening');
            setError(null);
            setNotice(null);
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeSubTab === 'opening'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <Video className="w-3.5 h-3.5" />
          <span>Form Pembukaan CCTV ({records.length})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveSubTab('compliance');
            setError(null);
            setNotice(null);
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeSubTab === 'compliance'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <ClipboardCheck className="w-3.5 h-3.5" />
          <span>Form Pencatatan Kepatuhan Monitoring CCTV ({complianceRecords.length})</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {activeSubTab === 'opening' ? (
        <>
          {/* Form Pembukaan CCTV */}
          {(canCreate || (editingId && canEdit)) && (
            <form
              onSubmit={handleSubmit}
              className="glass-raised rounded-2xl p-5 space-y-4 border border-white/80 dark:border-slate-700/70"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                    {editingId ? 'Edit Form Pembukaan CCTV' : 'Form Pembukaan CCTV'}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Lengkapi data pemohon, keterangan, waktu permintaan pembukaan, serta dokumentasi foto kamera atau galeri (auto-compress).
                  </p>
                </div>
                {editingId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Batal Edit</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Nama Identitas Pemohon
                    </label>
                    <input
                      type="text"
                      required
                      value={applicantName}
                      onChange={(e) => setApplicantName(e.target.value)}
                      placeholder="Masukkan nama lengkap pemohon"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Keterangan
                    </label>
                    <input
                      type="text"
                      value={applicantNote}
                      onChange={(e) => setApplicantNote(e.target.value)}
                      placeholder="Keterangan identitas pemohon / keperluan pembukaan"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Waktu Permintaan Pembukaan
                  </label>
                  <div className="relative">
                    <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="time"
                      required
                      value={openingRequestTime}
                      onChange={(e) => setOpeningRequestTime(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Kondisi Barang
                  </label>
                  <input
                    type="text"
                    required
                    value={itemCondition}
                    onChange={(e) => setItemCondition(e.target.value)}
                    placeholder="Contoh: Baik, lengkap, tidak rusak"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {renderPhotoUploadSection('identity', applicantIdentityPhotos, identityGalleryRef)}
                {renderPhotoUploadSection('foundItem', foundItemPhotos, foundItemGalleryRef)}
                {renderPhotoUploadSection('handover', handoverProofPhotos, handoverGalleryRef)}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
                <button
                  type="submit"
                  disabled={compressingSlot !== null}
                  className="btn-ocean inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{editingId ? 'Simpan Perubahan' : 'Simpan Form Pembukaan CCTV'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Riwayat Pembukaan CCTV */}
          <div className="glass-raised rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                  Riwayat Pembukaan CCTV ({records.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Klik thumbnail foto untuk memperbesar dokumentasi identitas, barang ditemukan, dan serah terima.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama pemohon, keterangan, kode, atau kondisi..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Kode &amp; Tanggal</th>
                    <th className="px-4 py-3 font-semibold">Nama Identitas Pemohon &amp; Keterangan</th>
                    <th className="px-4 py-3 font-semibold">Waktu Permintaan</th>
                    <th className="px-4 py-3 font-semibold">Bukti Identitas</th>
                    <th className="px-4 py-3 font-semibold">Barang Ditemukan</th>
                    <th className="px-4 py-3 font-semibold">Kondisi Barang</th>
                    <th className="px-4 py-3 font-semibold">Bukti Serah Terima</th>
                    <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                        Belum ada data Form Pembukaan CCTV tercatat.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 align-top">
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-[#1D63B8] dark:text-sky-400">
                            {rec.requestCode}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">{rec.requestDate}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{rec.applicantName}</div>
                          {rec.applicantNote && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                              Ket: {rec.applicantNote}
                            </div>
                          )}
                          <div className="text-[11px] text-slate-500 mt-0.5">Petugas: {rec.recordedBy}</div>
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-800 dark:text-slate-200">
                          {rec.openingRequestTime || '-'}
                        </td>
                        <td className="px-4 py-3">
                          {renderTablePhotoThumbs(rec.applicantIdentityPhotos, 'Bukti Identitas Pemohon')}
                        </td>
                        <td className="px-4 py-3">
                          {renderTablePhotoThumbs(rec.foundItemPhotos, 'Barang yang Ditemukan')}
                        </td>
                        <td className="px-4 py-3 text-slate-700 dark:text-slate-200 max-w-[200px]">
                          {rec.itemCondition || '-'}
                        </td>
                        <td className="px-4 py-3">
                          {renderTablePhotoThumbs(rec.handoverProofPhotos, 'Bukti Serah Terima')}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canEdit && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleEdit(rec)}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                                title="Edit data"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(rec.id)}
                                className="p-1.5 rounded-lg border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 cursor-pointer"
                                title="Hapus data"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Form Pencatatan Kepatuhan Monitoring CCTV (FRM/MHKN/GA/018-00) */}
          {(canCreate || (editingComplianceId && canEdit)) && (
            <form
              onSubmit={handleComplianceSubmit}
              className="glass-raised rounded-2xl p-5 space-y-4 border border-white/80 dark:border-slate-700/70"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                      {editingComplianceId
                        ? 'Edit Pencatatan Kepatuhan Monitoring CCTV'
                        : 'Formulir Pencatatan Kepatuhan Monitoring CCTV'}
                    </h2>
                    <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-[10px] font-mono font-bold text-[#0077B6] dark:text-sky-300">
                      FRM/MHKN/GA/018-00
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Catat pemantauan harian mesin rekam, nomor CCTV, area, lokasi, kejadian/kerusakan, tindakan, nomor portal IT, tanggal kembali menyala, dan hasil akhir.
                  </p>
                </div>
                {editingComplianceId && (
                  <button
                    type="button"
                    onClick={resetComplianceForm}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Batal Edit</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Tgl Pemantauan
                  </label>
                  <input
                    type="date"
                    required
                    value={monitoringDate}
                    onChange={(e) => setMonitoringDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Nomor Mesin Rekam
                  </label>
                  <input
                    type="text"
                    required
                    value={recorderMachineNumber}
                    onChange={(e) => setRecorderMachineNumber(e.target.value)}
                    placeholder="Contoh: M2, M5, M6"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Nomor CCTV
                  </label>
                  <input
                    type="text"
                    required
                    value={cctvNumber}
                    onChange={(e) => setCctvNumber(e.target.value)}
                    placeholder="Contoh: D1, D2, D3, D5, D8"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Area
                  </label>
                  <input
                    type="text"
                    required
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="Contoh: Koridor TNC, Lift C"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Lokasi
                  </label>
                  <input
                    type="text"
                    required
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Contoh: Lt. 1, Lt. 9, Lift"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Jenis Kejadian / Kerusakan
                  </label>
                  <input
                    type="text"
                    required
                    value={incidentType}
                    onChange={(e) => setIncidentType(e.target.value)}
                    placeholder="Contoh: Dilepas IT, CCTV Mati"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Tindakan yang Dilakukan
                  </label>
                  <input
                    type="text"
                    required
                    value={actionTaken}
                    onChange={(e) => setActionTaken(e.target.value)}
                    placeholder="Contoh: Koordinasi IT"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Nomor Portal IT
                  </label>
                  <input
                    type="text"
                    value={itPortalNumber}
                    onChange={(e) => setItPortalNumber(e.target.value)}
                    placeholder="Contoh: 260921-082075 / Dilepas IT"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Tgl Kembali Menyala
                  </label>
                  <input
                    type="text"
                    value={restoredDate}
                    onChange={(e) => setRestoredDate(e.target.value)}
                    placeholder="Contoh: Belum dipasang / 2026-11-04"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Result
                  </label>
                  <input
                    type="text"
                    value={resultText}
                    onChange={(e) => setResultText(e.target.value)}
                    placeholder="Contoh: Karena ada proyek / Belum diperbaiki"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                <button
                  type="button"
                  onClick={resetComplianceForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
                <button
                  type="submit"
                  className="btn-ocean inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{editingComplianceId ? 'Simpan Perubahan' : 'Simpan Catatan Kepatuhan'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Tabel Pencatatan Kepatuhan Monitoring CCTV */}
          <div className="glass-raised rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                  Daftar Pencatatan Kepatuhan Monitoring CCTV
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Bulan: <span className="font-semibold text-slate-700 dark:text-slate-200">{compliancePeriodFilter ? formatMonthLabel(compliancePeriodFilter) : 'Semua Periode'}</span> · Total {filteredComplianceRecords.length} baris
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Bulan:
                  </label>
                  <input
                    type="month"
                    value={compliancePeriodFilter}
                    onChange={(e) => setCompliancePeriodFilter(e.target.value)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 text-xs font-mono"
                  />
                  {compliancePeriodFilter && (
                    <button
                      type="button"
                      onClick={() => setCompliancePeriodFilter('')}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Semua
                    </button>
                  )}
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={complianceSearch}
                    onChange={(e) => setComplianceSearch(e.target.value)}
                    placeholder="Cari mesin, CCTV, area, portal IT..."
                    className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#5b9bd5]/20 dark:bg-sky-950/60 border-b border-slate-200/80 dark:border-slate-800 text-[#0B2C5F] dark:text-sky-200">
                  <tr>
                    <th className="px-3 py-3 font-bold">Tgl Pemantauan</th>
                    <th className="px-3 py-3 font-bold">Nomor Mesin Rekam</th>
                    <th className="px-3 py-3 font-bold">Nomor CCTV</th>
                    <th className="px-3 py-3 font-bold">Area</th>
                    <th className="px-3 py-3 font-bold">Lokasi</th>
                    <th className="px-3 py-3 font-bold">Jenis Kejadian/Kerusakan</th>
                    <th className="px-3 py-3 font-bold">Tindakan yang Dilakukan</th>
                    <th className="px-3 py-3 font-bold">Nomor Portal IT</th>
                    <th className="px-3 py-3 font-bold">Tgl Kembali Menyala</th>
                    <th className="px-3 py-3 font-bold">Result</th>
                    <th className="px-3 py-3 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredComplianceRecords.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                        Belum ada data pencatatan kepatuhan monitoring CCTV pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    filteredComplianceRecords.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">{rec.monitoringDate}</td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-[#0B2C5F] dark:text-sky-300">
                          {rec.recorderMachineNumber}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-semibold">{rec.cctvNumber}</td>
                        <td className="px-3 py-2.5">{rec.area}</td>
                        <td className="px-3 py-2.5">{rec.location}</td>
                        <td className="px-3 py-2.5">{rec.incidentType}</td>
                        <td className="px-3 py-2.5">{rec.actionTaken}</td>
                        <td className="px-3 py-2.5 font-mono">{rec.itPortalNumber || '-'}</td>
                        <td className="px-3 py-2.5">{rec.restoredDate || '-'}</td>
                        <td className="px-3 py-2.5">{rec.result || '-'}</td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {canEdit && (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleEditCompliance(rec)}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                                title="Edit catatan"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCompliance(rec.id)}
                                className="p-1.5 rounded-lg border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 cursor-pointer"
                                title="Hapus catatan"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer Pengesahan FRM/MHKN/GA/018-00 */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200/70 dark:border-slate-800 text-center text-[11px] text-slate-600 dark:text-slate-300">
              <div className="rounded-xl bg-white/60 dark:bg-slate-900/40 border border-slate-200/70 dark:border-slate-800 p-3">
                <div className="text-slate-500">Melaporkan,</div>
                <div className="h-8" />
                <div className="font-bold text-[#0B2C5F] dark:text-white">Chief Security</div>
              </div>
              <div className="rounded-xl bg-white/60 dark:bg-slate-900/40 border border-slate-200/70 dark:border-slate-800 p-3">
                <div className="text-slate-500">Menyetujui,</div>
                <div className="h-8" />
                <div className="font-bold text-[#0B2C5F] dark:text-white">Kanit GA</div>
              </div>
              <div className="rounded-xl bg-white/60 dark:bg-slate-900/40 border border-slate-200/70 dark:border-slate-800 p-3">
                <div className="text-slate-500">Mengetahui,</div>
                <div className="h-8" />
                <div className="font-bold text-[#0B2C5F] dark:text-white">Kadep FMSGA</div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Camera Capture Modal (Shared across all 3 photo sections) */}
      <CameraCaptureModal
        open={cameraSlot !== null}
        title={cameraSlot ? `Ambil Foto — ${PHOTO_SLOT_META[cameraSlot].title}` : 'Ambil Foto Kamera'}
        subtitle="Foto akan otomatis dikompresi agar penyimpanan tetap ringan dan cepat."
        filePrefix={cameraSlot ? PHOTO_SLOT_META[cameraSlot].prefix : 'cctv_foto'}
        onClose={() => setCameraSlot(null)}
        onCapture={handleCameraCapture}
      />

      {/* Fullscreen Photo Preview Lightbox */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="relative max-w-3xl w-full rounded-2xl overflow-hidden bg-slate-900 border border-slate-700 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 bg-slate-900/95 border-b border-slate-800">
              <span className="text-xs font-bold text-white">{previewPhoto.title}</span>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[80vh] flex items-center justify-center bg-black p-2">
              <img
                src={previewPhoto.dataUrl}
                alt={previewPhoto.title}
                className="max-h-[75vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
