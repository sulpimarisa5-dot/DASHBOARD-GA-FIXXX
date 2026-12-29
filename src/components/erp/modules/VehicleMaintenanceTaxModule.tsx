import {
  AlertTriangle,
  BellRing,
  Camera,
  CheckCircle2,
  CreditCard,
  Download,
  Droplets,
  Eye,
  FileText,
  ImagePlus,
  Lock,
  MapPin,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ErpMenuId,
  ErpRoleCode,
  FleetOperationalLogRecord,
  MasterItemRecord,
  RolePermissionEntry,
  VehicleMaintenanceRecord,
  VehicleRecord,
  VehicleTaxRecord,
  VehicleWashRealizationData,
  VehicleWashRealizationPhoto,
  VehicleWashScheduleRecord,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import {
  deleteVehicleWashRecord,
  saveVehicleWashRecord,
  sortVehicleWashRecords,
  subscribeVehicleWashRecords,
} from '../../../utils/fleetFirestoreSync';
import {
  classifyTaxReminder,
  formatIdr,
  formatIndonesianMonthYear,
  getCurrentTransportationShift,
  getLocalIsoDate,
  getServiceOdometerAlertThresholdKm,
  getServiceOdometerIntervalKm,
  hasModulePermission,
  isMaintenanceCompletedStatus,
  isMaintenanceDueActiveStatus,
  isServiceReminderActive,
} from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import { exportWashRiwayatPdf } from '../../../utils/washRiwayatPdf';
import {
  compressImageFileToJpeg,
  compressServiceEvidenceFile,
  resolveEvidenceBlobUrl,
  type CompressedCameraPhoto,
  type CompressedEvidenceFile,
} from '../../../utils/imageCompress';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { SignaturePad } from '../SignaturePad';
import {
  CLEANING_SLOTS,
  formatWashTypeDisplay,
  getCleaningSlotKeyForRecord,
  VehicleCleaningMonitorCard,
  type CleaningMonitorUnit,
  type CleaningSlotKey,
} from '../VehicleCleaningMonitorCard';
import { DriverSimModule } from './DriverSimModule';

const WASH_REALIZATION_PAIRED_SLOTS = [
  [
    { key: 'frontSeat', label: 'Bangku Penumpang Bagian Depan' },
    { key: 'frontDoor', label: 'Pintu Penumpang Bagian Depan' },
  ],
  [
    { key: 'middleSeat', label: 'Bangku Penumpang Bagian Tengah' },
    { key: 'middleDoorPocketRight', label: 'Saku Pintu Penumpang Bagian Tengah (Kanan)' },
  ],
  [
    { key: 'middlePocketLeft', label: 'Saku Penumpang Bagian Tengah (Kiri)' },
    { key: 'rearSeat', label: 'Bangku Penumpang Bagian Belakang' },
  ],
  [
    { key: 'rearDoorPocketRight', label: 'Saku Pintu Penumpang Belakang (Kanan)' },
    { key: 'rearDoorPocketLeft', label: 'Saku Pintu Penumpang Belakang (Kiri)' },
  ],
  [
    { key: 'exteriorRight', label: 'Area Luar Sisi Kanan' },
    { key: 'glassRight', label: 'Kaca Sisi Kanan' },
  ],
  [
    { key: 'exteriorLeft', label: 'Area Luar Sisi Kiri' },
    { key: 'glassLeft', label: 'Kaca Sisi Kiri' },
  ],
  [
    { key: 'exteriorFront', label: 'Area Luar Bagian Depan' },
    { key: 'glassFront', label: 'Kaca Bagian Depan' },
  ],
  [
    { key: 'exteriorRear', label: 'Area Luar Bagian Belakang' },
    { key: 'glassRear', label: 'Kaca Bagian Belakang' },
  ],
] as const;

const WASH_ROOF_SLOT = { key: 'exteriorRoof', label: 'Area Luar Atap Kendaraan' } as const;

const ALL_WASH_PHOTO_SLOTS = [
  ...WASH_REALIZATION_PAIRED_SLOTS.flat(),
  WASH_ROOF_SLOT,
];

const MOTOR_WASH_TOP_SLOTS = [
  { key: 'motorLeft', label: 'Sisi Kiri' },
  { key: 'motorRight', label: 'Sisi Kanan' },
  { key: 'motorFront', label: 'Sisi Depan' },
] as const;

const MOTOR_WASH_BOTTOM_SLOTS = [
  { key: 'motorBack', label: 'Sisi Belakang' },
  { key: 'motorTrunk', label: 'Bagasi Jok Motor' },
] as const;

const MOTOR_WASH_PHOTO_SLOTS = [
  ...MOTOR_WASH_TOP_SLOTS,
  ...MOTOR_WASH_BOTTOM_SLOTS,
];

const ALL_KNOWN_WASH_PHOTO_SLOTS = [
  ...ALL_WASH_PHOTO_SLOTS,
  ...MOTOR_WASH_PHOTO_SLOTS,
];

function isMotorWashRecord(w: VehicleWashScheduleRecord, vehicles: VehicleRecord[]): boolean {
  const linked = vehicles.find((v) => v.id === w.vehicleId || v.plateNumber === w.plateNumber);
  if (linked) {
    if (/motor/i.test(linked.vehicleType || '')) return true;
    if (/mobil|ambulance|hiace|luxio|avanza|fortuner|innova/i.test(linked.vehicleType || '')) return false;
  }
  const combined = `${w.vehicleName || ''} ${w.plateNumber || ''}`;
  return /\bmotor\b|\bmio\b|\bbeat\b|\bvario\b|\bscoopy\b|\bpcx\b|\bnmax\b|\bmtr-/i.test(combined);
}

interface MaintTaxProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  masterItems: MasterItemRecord[];
  initialTab?: 'pajak' | 'kir' | 'gps' | 'sim';
  onNavigate?: (menu: ErpMenuId) => void;
  onChecklistChanged?: () => void | Promise<void>;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Format kolom Biaya sebagai Rupiah, mis. 1500000 -> "Rp 1.500.000". */
function formatRupiahInput(raw: string | number): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return '';
  return `Rp ${Number(digits).toLocaleString('id-ID')}`;
}

function parseRupiahInput(raw: string): number {
  return Number(String(raw ?? '').replace(/[^0-9]/g, '')) || 0;
}

/**
 * Status riwayat pencucian dibaca otomatis sistem:
 * Selesai (sudah dilaksanakan), Terjadwal (belum lewat tanggalnya),
 * Terlewat (sudah lewat tanggalnya dan belum dilaksanakan).
 */
function normalizePlate(raw?: string): string {
  return (raw || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
}

function getWashStatusLabel(
  record: Pick<VehicleWashScheduleRecord, 'status' | 'washDate' | 'realization'>,
  todayIso: string = getTodayIso(),
): 'Selesai' | 'Terjadwal' | 'Terlewat' {
  if (record.status === 'Selesai' || record.realization) return 'Selesai';
  const washDateIso = (record.washDate || '').trim().slice(0, 10);
  if (washDateIso && washDateIso < todayIso) return 'Terlewat';
  return 'Terjadwal';
}

function getWashBadgeClass(status: 'Selesai' | 'Terjadwal' | 'Terlewat'): string {
  if (status === 'Selesai') {
    return 'bg-[#00A859] text-white border-[#00A859]';
  }
  if (status === 'Terlewat') {
    return 'bg-[#DC2626] text-white border-[#DC2626]';
  }
  return 'bg-[#0077B6] text-white border-[#0077B6]';
}

function formatDdMmYy(iso: string): string {
  const parts = (iso || '').slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}` : iso;
}

/** Rentang Senin-Minggu pada minggu berjalan (untuk highlight 1 minggu). */
function getCurrentWeekRangeIso(reference = new Date()): { startIso: string; endIso: string } {
  const start = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate());
  const day = start.getDay(); // 0=Minggu
  const diffToMonday = day === 0 ? -6 : 1 - day;
  start.setDate(start.getDate() + diffToMonday);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const toIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { startIso: toIso(start), endIso: toIso(end) };
}

export function VehicleMaintenanceModule({
  token,
  roleCode,
  permissions,
  userName,
  onChecklistChanged,
}: MaintTaxProps) {
  const [subTab, setSubTab] = useState<'servis' | 'pencucian'>('servis');
  const [selectedCleaningSlot, setSelectedCleaningSlot] = useState<CleaningSlotKey>('M1');
  const [washPlateFilter, setWashPlateFilter] = useState<string | null>(null);
  // Sub menu Pembersihan Kendaraan per plat: Melihat (riwayat) / Mengisi (realisasi).
  const [washExportFrom, setWashExportFrom] = useState('');
  const [washExportTo, setWashExportTo] = useState('');
  const [washStatusFilter, setWashStatusFilter] = useState<
    'Semua' | 'Terjadwal' | 'Terlewat' | 'Selesai'
  >('Semua');
  const [cleaningUnit, setCleaningUnit] = useState<{
    plateNumber: string;
    vehicleLabel: string;
    mode: 'melihat' | 'mengisi';
  } | null>(null);
  const autoOpenedCleaningRef = useRef<string>('');
  const [records, setRecords] = useState<VehicleMaintenanceRecord[]>([]);
  const [washRecords, setWashRecords] = useState<VehicleWashScheduleRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [operationalLogs, setOperationalLogs] = useState<FleetOperationalLogRecord[]>([]);
  const [openServisModal, setOpenServisModal] = useState(false);
  const [openDahisModal, setOpenDahisModal] = useState(false);
  const [openWashModal, setOpenWashModal] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'Jadwal' | 'Dahis'>('Jadwal');
  const [showUpcomingWash, setShowUpcomingWash] = useState(false);
  const [upcomingWashMonth, setUpcomingWashMonth] = useState(() => getTodayIso().slice(0, 7));
  const [pendingDahisScheduleId, setPendingDahisScheduleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Form Tambah Jadwal Servis Kendaraan (Service Rutin Auto Lock, tanpa Biaya & tanpa Bengkel)
  const [vehicleId, setVehicleId] = useState('');
  const [serviceDate, setServiceDate] = useState('');
  const [odometer, setOdometer] = useState('0');
  const [odometerSourceInfo, setOdometerSourceInfo] = useState('');
  const [nextServiceDate, setNextServiceDate] = useState('');
  const [nextServiceOdometer, setNextServiceOdometer] = useState('0');
  const [notes, setNotes] = useState('');

  // Form Tambah Dahis Servis Kendaraan
  const [dahisVehicleId, setDahisVehicleId] = useState('');
  const [dahisServiceDate, setDahisServiceDate] = useState(() => getTodayIso());
  const [dahisOdometer, setDahisOdometer] = useState('0');
  const [dahisWorkshop, setDahisWorkshop] = useState('');
  const [dahisServiceType, setDahisServiceType] = useState('');
  const [dahisCost, setDahisCost] = useState('');
  const [dahisEvidence, setDahisEvidence] = useState<CompressedEvidenceFile | null>(null);
  const [compressingPdf, setCompressingPdf] = useState(false);
  const [dahisNotes, setDahisNotes] = useState('');
  const dahisFileRef = useRef<HTMLInputElement | null>(null);

  // Evidence preview modal
  const [previewEvidence, setPreviewEvidence] = useState<{
    url: string;
    fileName: string;
    mimeType: string;
    isObjectUrl: boolean;
  } | null>(null);

  // Form Jadwal Pencucian Kendaraan
  const [washVehicleId, setWashVehicleId] = useState('');
  const [washDate, setWashDate] = useState(() => getTodayIso());
  const [washType, setWashType] = useState('');
  const [washLocation, setWashLocation] = useState('');
  const [washPic, setWashPic] = useState('');
  const [washNotes, setWashNotes] = useState('');

  // Modal Realisasi Pembersihan Kendaraan (Khusus Jenis Pencucian Mingguan)
  const [activeWashRealization, setActiveWashRealization] = useState<VehicleWashScheduleRecord | null>(null);
  const [realizationDriverName, setRealizationDriverName] = useState('');
  const [realizationPhotos, setRealizationPhotos] = useState<Record<string, VehicleWashRealizationPhoto>>({});
  const [realizationOfficerName, setRealizationOfficerName] = useState('');
  const [realizationOfficerSignature, setRealizationOfficerSignature] = useState('');
  const [realizationNotes, setRealizationNotes] = useState('');
  const [savingRealization, setSavingRealization] = useState(false);
  const [washCameraSlotKey, setWashCameraSlotKey] = useState<string | null>(null);
  const [compressingSlotKey, setCompressingSlotKey] = useState<string | null>(null);
  const [realizationPhotoPreview, setRealizationPhotoPreview] = useState<{
    label: string;
    photo: VehicleWashRealizationPhoto;
  } | null>(null);

  const canCreate = hasModulePermission(roleCode, permissions, 'vehicle-maintenance', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'vehicle-maintenance', 'edit');

  const load = useCallback(async () => {
    try {
      const [mRes, fRes, opsRes] = await Promise.all([
        erpApi.getVehicleMaintenance(token),
        erpApi.getFleet(token),
        erpApi.getFleetOperationalLogs(token).catch(() => ({ logs: [] as FleetOperationalLogRecord[] })),
      ]);
      setRecords(mRes.records);
      setVehicles(fRes.vehicles);
      setOperationalLogs(opsRes.logs ?? []);
      if (fRes.vehicles[0]) {
        setVehicleId((prev) => prev || fRes.vehicles[0].id);
        setDahisVehicleId((prev) => prev || fRes.vehicles[0].id);
        setWashVehicleId((prev) => prev || fRes.vehicles[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data perawatan kendaraan.');
    }
  }, [token]);

  // Firestore onSnapshot sebagai satu-satunya sumber data Monitoring Pembersihan Kendaraan
  useEffect(() => {
    const unsubscribe = subscribeVehicleWashRecords(
      (records) => {
        setWashRecords(records);
      },
      (msg) => setError(msg),
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    load();
    const onMutated = (e: Event) => {
      const src = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (src.startsWith('vehicle-wash') || src === 'firestore-optimistic') return;
      void load();
    };
    window.addEventListener('mhkn-ga-data-mutated', onMutated);
    return () => {
      window.removeEventListener('mhkn-ga-data-mutated', onMutated);
    };
  }, [load]);

  const computeNextServiceDate = useCallback(
    (dateValue: string, targetVehId: string): string => {
      const clean = (dateValue || '').trim().slice(0, 10);
      if (!clean) return '';
      const veh = vehicles.find((v) => v.id === targetVehId);
      const isMotor = /motor/i.test(`${veh?.vehicleType || ''} ${veh?.name || ''}`);
      return addMonthsToIsoDate(clean, isMotor ? 1 : 6);
    },
    [vehicles],
  );

  const resolveConnectedChecklistOdometer = useCallback(
    (
      targetVehId: string,
      vehList: VehicleRecord[] = vehicles,
      logsList: FleetOperationalLogRecord[] = operationalLogs,
    ): { odo: number; nextTargetOdo: number; sourceLabel: string } => {
      const veh = vehList.find((v) => v.id === targetVehId);
      if (!veh) return { odo: 0, nextTargetOdo: 0, sourceLabel: '' };
      const activeShift = getCurrentTransportationShift();
      const today = getTodayIso();
      const normPlate = (veh.plateNumber || '').trim().toUpperCase();
      const vehLogs = logsList.filter(
        (l) =>
          (l.plateNumber || '').trim().toUpperCase() === normPlate &&
          typeof l.odometer === 'number' &&
          l.odometer > 0,
      );
      const exactTodayShift = vehLogs.find((l) => l.logDate === today && l.shift === activeShift);
      const todayLatest = vehLogs
        .filter((l) => l.logDate === today)
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0];
      const latestOverall = [...vehLogs].sort(
        (a, b) => b.logDate.localeCompare(a.logDate) || (b.updatedAt || '').localeCompare(a.updatedAt || ''),
      )[0];

      const chosenLog = exactTodayShift ?? todayLatest ?? latestOverall;
      const odo = chosenLog?.odometer ?? (veh.currentOdometer || 0);
      const intervalKm = getServiceOdometerIntervalKm(`${veh.vehicleType || ''} ${veh.name || ''}`);
      const nextTargetOdo = odo > 0 ? odo + intervalKm : 0;

      const sourceLabel = exactTodayShift
        ? `Terkoneksi Ceklist Hari Ini (Shift ${activeShift})`
        : todayLatest
          ? `Terkoneksi Ceklist Hari Ini (Shift ${todayLatest.shift})`
          : latestOverall
            ? `Terkoneksi Ceklist Terakhir (${latestOverall.logDate} Shift ${latestOverall.shift})`
            : `Master Armada (Shift ${activeShift} belum mengisi KM ceklist)`;

      return { odo, nextTargetOdo, sourceLabel };
    },
    [vehicles, operationalLogs],
  );

  const handleOpenServisModal = async () => {
    setError(null);
    const targetVehId = vehicleId || vehicles[0]?.id || '';
    if (!vehicleId && targetVehId) setVehicleId(targetVehId);
    setServiceDate('');
    setNextServiceDate('');
    setNotes('');
    setOpenServisModal(true);

    let freshLogs = operationalLogs;
    try {
      const opsRes = await erpApi.getFleetOperationalLogs(token);
      freshLogs = opsRes.logs ?? operationalLogs;
      setOperationalLogs(freshLogs);
    } catch {
      // Fallback to cached logs
    }
    const { odo, nextTargetOdo, sourceLabel } = resolveConnectedChecklistOdometer(targetVehId, vehicles, freshLogs);
    setOdometer(String(odo));
    setNextServiceOdometer(String(nextTargetOdo));
    setOdometerSourceInfo(sourceLabel);
  };

  const handleServisVehicleChange = (nextVehId: string) => {
    setVehicleId(nextVehId);
    const { odo, nextTargetOdo, sourceLabel } = resolveConnectedChecklistOdometer(nextVehId);
    setOdometer(String(odo));
    setNextServiceOdometer(String(nextTargetOdo));
    setOdometerSourceInfo(sourceLabel);
    if (serviceDate) {
      setNextServiceDate(computeNextServiceDate(serviceDate, nextVehId));
    }
  };

  const handleServisDateChange = (nextDate: string) => {
    setServiceDate(nextDate);
    if (nextDate.trim()) {
      setNextServiceDate(computeNextServiceDate(nextDate, vehicleId));
    } else {
      setNextServiceDate('');
    }
  };

  // Kartu Tambah Dahis dibuka dari riwayat servis berstatus "Selesai".
  const handleOpenDahisModal = (record?: VehicleMaintenanceRecord) => {
    setError(null);
    setPendingDahisScheduleId(record && record.serviceCategory !== 'Dahis' ? record.id : null);
    if (record) {
      const linkedVehicle =
        vehicles.find((v) => v.id === record.vehicleId) ??
        vehicles.find(
          (v) => v.plateNumber.trim().toUpperCase() === record.plateNumber.trim().toUpperCase(),
        );
      setDahisVehicleId(linkedVehicle?.id ?? record.vehicleId ?? dahisVehicleId);
      setDahisServiceDate((record.serviceDate || '').slice(0, 10) || getTodayIso());
      setDahisOdometer(String(record.odometer || 0));
      setDahisWorkshop(record.workshop || '');
      setDahisServiceType(record.serviceType || '');
      setDahisCost(record.serviceCost > 0 ? formatRupiahInput(record.serviceCost) : '');
      setDahisNotes(record.notes || '');
    } else {
      if (!dahisVehicleId && vehicles[0]) setDahisVehicleId(vehicles[0].id);
      setDahisServiceDate(getTodayIso());
      setDahisOdometer('0');
      setDahisWorkshop('');
      setDahisServiceType('');
      setDahisCost('');
      setDahisNotes('');
    }
    setDahisEvidence(null);
    setOpenDahisModal(true);
  };

  const handleOpenWashModal = () => {
    setError(null);
    const todayIso = getTodayIso();
    const matchedFromUnit = cleaningUnit
      ? vehicles.find((v) => normalizePlate(v.plateNumber) === normalizePlate(cleaningUnit.plateNumber))
      : undefined;
    const targetVehId = matchedFromUnit?.id || washVehicleId || vehicles[0]?.id || '';
    if (targetVehId) setWashVehicleId(targetVehId);
    const startDate = findNextAvailableWashDateForVehicle(targetVehId, todayIso);
    setWashDate(startDate);
    const nextSlot = findFirstUnlockedSlot(targetVehId, startDate);
    setWashType(nextSlot);
    setWashLocation(nextSlot === 'R' ? 'Car Wash' : nextSlot ? 'Cuci RS' : '');
    setWashPic('');
    setWashNotes('');
    setOpenWashModal(true);
  };

  const handleOpenWashRealization = (w: VehicleWashScheduleRecord) => {
    setError(null);
    setActiveWashRealization(w);
    setRealizationDriverName(w.realization?.driverName ?? '');
    setRealizationPhotos(w.realization?.photos ? { ...w.realization.photos } : {});
    setRealizationOfficerName(w.realization?.officerName ?? '');
    setRealizationOfficerSignature(w.realization?.officerSignatureData ?? '');
    // Kolom Keterangan kosong saat pengisian baru (tidak mengambil catatan jadwal).
    setRealizationNotes(w.realization?.notes ?? '');
    setWashCameraSlotKey(null);
    setCompressingSlotKey(null);
    setRealizationPhotoPreview(null);
  };

  const handleSelectCleaningUnit = (
    unit: CleaningMonitorUnit,
    slot: CleaningSlotKey,
    existingRecord?: VehicleWashScheduleRecord,
    source: 'row' | 'slot' = 'row',
  ) => {
    setError(null);
    setSelectedCleaningSlot(slot);
    setSubTab('pencucian');
    setWashPlateFilter(unit.plateNumber);
    if (source === 'slot' && existingRecord) {
      // Klik badge M1/M2/M3/R: muncul halaman Pembersihan Kendaraan per plat (Melihat/Mengisi).
      setCleaningUnit({
        plateNumber: unit.plateNumber,
        vehicleLabel: unit.vehicleLabel,
        mode: 'melihat',
      });
      return;
    }
    // Klik plat kendaraan: tampilkan sub menu Melihat / Mengisi.
    setCleaningUnit({
      plateNumber: unit.plateNumber,
      vehicleLabel: unit.vehicleLabel,
      mode: 'melihat',
    });
  };

  const handleWashCameraCapture = (photo: CompressedCameraPhoto) => {
    if (!washCameraSlotKey) return;
    setRealizationPhotos((prev) => ({
      ...prev,
      [washCameraSlotKey]: {
        dataUrl: photo.dataUrl,
        fileName: photo.fileName,
        sizeBytes: photo.sizeBytes,
      },
    }));
    setWashCameraSlotKey(null);
  };

  const handleSaveWashRealization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWashRealization || activeWashRealization.realization) return;
    setError(null);
    if (!realizationDriverName.trim()) {
      setError('Nama Driver wajib diisi.');
      return;
    }
    if (!realizationOfficerName.trim()) {
      setError('Nama Petugas wajib diisi.');
      return;
    }
    if (!realizationOfficerSignature) {
      setError('Paraf Digital Petugas wajib dibubuhkan terlebih dahulu.');
      return;
    }
    setSavingRealization(true);
    const prevSnapshot = washRecords;
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const todayIso = getTodayIso();
    const scheduledIso = (activeWashRealization.washDate || '').slice(0, 10);
    const isLate = Boolean(scheduledIso && todayIso > scheduledIso);
    const lateDays = isLate
      ? Math.max(
          1,
          Math.round(
            (new Date(`${todayIso}T00:00:00`).getTime() -
              new Date(`${scheduledIso}T00:00:00`).getTime()) /
              86400000,
          ),
        )
      : 0;
    const realizationPayload: VehicleWashRealizationData = {
      driverName: realizationDriverName.trim(),
      photos: realizationPhotos,
      officerName: realizationOfficerName.trim() || userName || '',
      officerSignatureData: realizationOfficerSignature,
      notes: realizationNotes.trim(),
      updatedAt: nowIso,
      realizedLate: isLate,
      realizedDate: todayIso,
      lateDays,
    };
    const optimisticUpdated: VehicleWashScheduleRecord = {
      ...activeWashRealization,
      status: 'Selesai',
      pic: realizationDriverName.trim(),
      realization: realizationPayload,
      updatedAtMs: nowMs,
    };
    // Optimistic UI: badge M1/M2/M3/R, KPI, riwayat, Export Excel & PDF langsung berubah
    setWashRecords((prev) =>
      sortVehicleWashRecords(
        prev.map((w) => (w.id === optimisticUpdated.id ? optimisticUpdated : w)),
      ),
    );
    setActiveWashRealization(null);
    setWashStatusFilter('Semua');
    if (cleaningUnit) setCleaningUnit({ ...cleaningUnit, mode: 'melihat' });
    try {
      await saveVehicleWashRecord(optimisticUpdated, 'vehicle-wash-realization');
      await onChecklistChanged?.();
    } catch (err) {
      setWashRecords(prevSnapshot);
      setError(err instanceof Error ? err.message : 'Gagal menyimpan realisasi pembersihan kendaraan.');
    } finally {
      setSavingRealization(false);
    }
  };

  const handleCreateServis = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await erpApi.createVehicleMaintenance(token, {
        serviceCategory: 'Jadwal',
        vehicleId,
        serviceType: 'Service Rutin',
        serviceDate,
        odometer: Number(odometer) || 0,
        workshop: '',
        serviceCost: 0,
        nextServiceDate,
        nextServiceOdometer: Number(nextServiceOdometer) || 0,
        status: 'Planned',
        notes: notes.trim(),
      });
      setOpenServisModal(false);
      setCategoryFilter('Jadwal');
      // Data langsung masuk riwayat tanpa refresh.
      const veh = vehicles.find((v) => v.id === vehicleId);
      setRecords((prev) => [
        {
          id: `tmp-${Date.now()}`,
          serviceCategory: 'Jadwal',
          vehicleId,
          plateNumber: veh?.plateNumber ?? '',
          vehicleName: veh?.name ?? '',
          serviceType: 'Service Rutin',
          serviceDate,
          odometer: Number(odometer) || 0,
          workshop: '',
          serviceCost: 0,
          nextServiceDate,
          nextServiceOdometer: Number(nextServiceOdometer) || 0,
          status: 'Planned',
          notes: notes.trim(),
        } as VehicleMaintenanceRecord,
        ...prev,
      ]);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan jadwal servis.');
    }
  };

  const handleDahisFileSelect = async (file: File | null | undefined) => {
    if (!file) return;
    setCompressingPdf(true);
    setError(null);
    try {
      const compressed = await compressServiceEvidenceFile(file, 'dahis_servis');
      setDahisEvidence(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses & mengompresi file dokumentasi.');
    } finally {
      setCompressingPdf(false);
      if (dahisFileRef.current) dahisFileRef.current.value = '';
    }
  };

  const handleCreateDahis = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!dahisServiceType.trim()) {
      setError('Jenis Service wajib diisi.');
      return;
    }
    if (!dahisEvidence) {
      setError('Bukti Dokumentasi wajib diisi. Upload file/foto terlebih dahulu sebelum menyimpan.');
      return;
    }
    try {
      await erpApi.createVehicleMaintenance(token, {
        serviceCategory: 'Dahis',
        vehicleId: dahisVehicleId,
        serviceType: dahisServiceType.trim(),
        serviceDate: dahisServiceDate,
        odometer: Number(dahisOdometer) || 0,
        workshop: dahisWorkshop.trim(),
        serviceCost: parseRupiahInput(dahisCost),
        nextServiceDate: '',
        nextServiceOdometer: 0,
        status: 'Completed',
        evidenceFileName: dahisEvidence?.fileName,
        evidenceMimeType: dahisEvidence?.mimeType,
        evidenceDataUrl: dahisEvidence?.dataUrl,
        evidenceCompression: dahisEvidence?.compression,
        evidenceOriginalBytes: dahisEvidence?.originalBytes,
        evidenceCompressedBytes: dahisEvidence?.compressedBytes,
        notes: dahisNotes.trim(),
      });
      if (pendingDahisScheduleId) {
        await erpApi.updateVehicleMaintenance(token, pendingDahisScheduleId, { status: 'Sudah Servis' });
        setPendingDahisScheduleId(null);
      }
      setOpenDahisModal(false);
      setCategoryFilter('Dahis');
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan data Dahis Servis.');
    }
  };

  const handleOpenEvidence = async (r: VehicleMaintenanceRecord) => {
    if (!r.evidenceDataUrl) return;
    try {
      const mimeType = r.evidenceMimeType || 'application/pdf';
      const resolved = await resolveEvidenceBlobUrl(r.evidenceDataUrl, r.evidenceCompression, mimeType);
      setPreviewEvidence({
        url: resolved,
        fileName: r.evidenceFileName || 'Bukti_Servis.pdf',
        mimeType,
        isObjectUrl: resolved.startsWith('blob:'),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka dokumen bukti servis.');
    }
  };

  const closePreviewEvidence = () => {
    if (previewEvidence?.isObjectUrl) {
      URL.revokeObjectURL(previewEvidence.url);
    }
    setPreviewEvidence(null);
  };

  const handleMarkServisDone = async (id: string) => {
    setError(null);
    try {
      await erpApi.updateVehicleMaintenance(token, id, { status: 'Sudah Servis' });
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status servis.');
    }
  };

  const handleDeleteServis = async (id: string) => {
    setError(null);
    try {
      await erpApi.deleteVehicleMaintenance(token, id);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus jadwal servis.');
    }
  };

  const washModalMonthKey = (washDate || getTodayIso()).trim().slice(0, 7);
  const selectedWashVehicle = useMemo(
    () => vehicles.find((v) => v.id === washVehicleId),
    [vehicles, washVehicleId],
  );
  const washModalVehicleMonthRecords = useMemo(() => {
    const normPlate = normalizePlate(selectedWashVehicle?.plateNumber);
    return washRecords.filter((w) => {
      const sameVehicle =
        (washVehicleId && w.vehicleId === washVehicleId) ||
        (normPlate && normalizePlate(w.plateNumber) === normPlate);
      return sameVehicle && (w.washDate || '').trim().slice(0, 7) === washModalMonthKey;
    });
  }, [washRecords, washVehicleId, selectedWashVehicle, washModalMonthKey]);

  const washModalLockedSlots = useMemo(() => {
    const map = new Map<CleaningSlotKey, VehicleWashScheduleRecord>();
    for (const rec of washModalVehicleMonthRecords) {
      const s = getCleaningSlotKeyForRecord(rec);
      if (s && !map.has(s)) map.set(s, rec);
    }
    return map;
  }, [washModalVehicleMonthRecords]);

  const getLatestOccupiedDateForVehicleMonth = useCallback(
    (targetVehicleId: string, monthKey: string): string => {
      if (!monthKey) return '';
      const veh = vehicles.find((v) => v.id === targetVehicleId);
      const normPlate = normalizePlate(veh?.plateNumber);
      let latest = '';
      for (const w of washRecords) {
        const sameVehicle =
          (targetVehicleId && w.vehicleId === targetVehicleId) ||
          (normPlate && normalizePlate(w.plateNumber) === normPlate);
        if (!sameVehicle) continue;
        const d = (w.washDate || '').trim().slice(0, 10);
        if (d.slice(0, 7) === monthKey && d > latest) {
          latest = d;
        }
      }
      return latest;
    },
    [vehicles, washRecords],
  );

  const washVehicleAllMonthOccupiedMap = useMemo(() => {
    const map = new Map<string, CleaningSlotKey | 'TERISI'>();
    const normPlate = normalizePlate(selectedWashVehicle?.plateNumber);
    for (const w of washRecords) {
      const sameVehicle =
        (washVehicleId && w.vehicleId === washVehicleId) ||
        (normPlate && normalizePlate(w.plateNumber) === normPlate);
      if (!sameVehicle) continue;
      const d = (w.washDate || '').trim().slice(0, 10);
      if (!d) continue;
      const s = getCleaningSlotKeyForRecord(w);
      map.set(d, s || 'TERISI');
    }
    return map;
  }, [washRecords, washVehicleId, selectedWashVehicle]);

  const isSlotLockedForVehicleMonth = (
    slot: CleaningSlotKey,
    targetVehicleId: string,
    targetDateIso: string,
  ): VehicleWashScheduleRecord | undefined => {
    const veh = vehicles.find((v) => v.id === targetVehicleId);
    const normPlate = normalizePlate(veh?.plateNumber);
    const targetMonth = (targetDateIso || '').trim().slice(0, 7);
    return washRecords.find((w) => {
      const sameVehicle =
        (targetVehicleId && w.vehicleId === targetVehicleId) ||
        (normPlate && normalizePlate(w.plateNumber) === normPlate);
      if (!sameVehicle) return false;
      if ((w.washDate || '').trim().slice(0, 7) !== targetMonth) return false;
      return getCleaningSlotKeyForRecord(w) === slot;
    });
  };

  const findFirstUnlockedSlot = (targetVehicleId: string, targetDateIso: string): CleaningSlotKey | '' => {
    for (const sl of CLEANING_SLOTS) {
      if (!isSlotLockedForVehicleMonth(sl.key, targetVehicleId, targetDateIso)) {
        return sl.key;
      }
    }
    return '';
  };

  const getWashDateLockReason = (targetVehicleId: string, candidateIso: string): string | null => {
    const d = (candidateIso || '').trim().slice(0, 10);
    if (!d) return null;
    const todayIso = getTodayIso();
    if (d < todayIso) return 'Tidak dapat memilih tanggal yang sudah lewat.';
    const veh = vehicles.find((v) => v.id === targetVehicleId);
    const normPlate = normalizePlate(veh?.plateNumber);
    const monthKey = d.slice(0, 7);
    const exactMatch = washRecords.find((w) => {
      const same =
        (targetVehicleId && w.vehicleId === targetVehicleId) ||
        (normPlate && normalizePlate(w.plateNumber) === normPlate);
      return same && (w.washDate || '').trim().slice(0, 10) === d;
    });
    if (exactMatch) {
      const s = getCleaningSlotKeyForRecord(exactMatch);
      return `Tanggal ini sudah terisi jadwal ${s || 'pencucian'}. Pilih tanggal berikutnya.`;
    }
    const latestInMonth = getLatestOccupiedDateForVehicleMonth(targetVehicleId, monthKey);
    if (latestInMonth && d <= latestInMonth) {
      return `Hanya bisa memilih tanggal setelah ${formatDdMmYy(latestInMonth)} pada bulan ini.`;
    }
    if (!findFirstUnlockedSlot(targetVehicleId, d)) {
      return 'Semua slot jadwal bulan ini sudah terisi penuh. Pilih bulan berikutnya.';
    }
    return null;
  };

  const findNextAvailableWashDateForVehicle = (targetVehicleId: string, startIso: string): string => {
    let candidate = startIso;
    for (let i = 0; i < 370; i += 1) {
      if (!getWashDateLockReason(targetVehicleId, candidate)) return candidate;
      const dt = new Date(`${candidate}T00:00:00`);
      dt.setDate(dt.getDate() + 1);
      candidate = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    }
    return startIso;
  };

  const washModalOccupiedByDate = useMemo(() => {
    const targetDate = (washDate || '').trim().slice(0, 10);
    if (!targetDate) return undefined;
    return washModalVehicleMonthRecords.find(
      (w) => (w.washDate || '').trim().slice(0, 10) === targetDate,
    );
  }, [washModalVehicleMonthRecords, washDate]);

  const washModalLatestDateInMonth = useMemo(
    () => getLatestOccupiedDateForVehicleMonth(washVehicleId, washModalMonthKey),
    [getLatestOccupiedDateForVehicleMonth, washVehicleId, washModalMonthKey],
  );

  const washModalDateLockReason = washDate
    ? getWashDateLockReason(washVehicleId, washDate)
    : null;

  const washModalSelectedSlotLocked = washType
    ? washModalLockedSlots.get(washType as CleaningSlotKey)
    : undefined;
  const washModalIsAutoLocked = Boolean(washModalSelectedSlotLocked);

  const handleWashVehicleChange = (nextVehId: string) => {
    setWashVehicleId(nextVehId);
    setError(null);
    const nextValidDate = getWashDateLockReason(nextVehId, washDate)
      ? findNextAvailableWashDateForVehicle(nextVehId, getTodayIso())
      : washDate;
    if (nextValidDate !== washDate) setWashDate(nextValidDate);
    if (
      !washType ||
      isSlotLockedForVehicleMonth(washType as CleaningSlotKey, nextVehId, nextValidDate)
    ) {
      const nextSlot = findFirstUnlockedSlot(nextVehId, nextValidDate);
      setWashType(nextSlot);
      setWashLocation(nextSlot === 'R' ? 'Car Wash' : nextSlot ? 'Cuci RS' : '');
    }
  };

  const handleWashDateChange = (nextDate: string) => {
    const cleaned = (nextDate || '').slice(0, 10);
    setWashDate(cleaned);
    setError(null);
    if (
      !washType ||
      isSlotLockedForVehicleMonth(washType as CleaningSlotKey, washVehicleId, cleaned)
    ) {
      const nextSlot = findFirstUnlockedSlot(washVehicleId, cleaned);
      setWashType(nextSlot);
      setWashLocation(nextSlot === 'R' ? 'Car Wash' : nextSlot ? 'Cuci RS' : '');
    }
  };

  const handleWashTypeChange = (nextType: string) => {
    setError(null);
    if (nextType && washModalLockedSlots.has(nextType as CleaningSlotKey)) {
      return;
    }
    setWashType(nextType);
    if (nextType === 'R') {
      setWashLocation('Car Wash');
    } else if (nextType === 'M1' || nextType === 'M2' || nextType === 'M3' || nextType === 'M4') {
      setWashLocation('Cuci RS');
    } else {
      setWashLocation('');
    }
  };

  const handleCreateWash = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const slot = washType.trim().toUpperCase() as CleaningSlotKey;
    if (!['M1', 'M2', 'M3', 'M4', 'R'].includes(slot)) {
      setError('Jenis pencucian wajib dipilih (M1, M2, M3, M4, atau R).');
      return;
    }
    if (!washDate) {
      setError('Tanggal pencucian wajib diisi.');
      return;
    }
    const cleanDateCheck = washDate.slice(0, 10);
    if (cleanDateCheck < getTodayIso()) {
      setError('Tanggal pencucian tidak bisa tanggal sebelumnya, hanya hari ini dan tanggal berikutnya.');
      return;
    }
    const lockReason = getWashDateLockReason(washVehicleId, cleanDateCheck);
    if (lockReason) {
      setError(lockReason);
      return;
    }
    // Cegah double input: autolock jika jenis pencucian atau tanggal sudah terisi untuk kendaraan tersebut.
    const existingSlot = isSlotLockedForVehicleMonth(slot, washVehicleId, washDate);
    if (existingSlot) {
      setError(
        `Jadwal ${slot} untuk kendaraan ini pada bulan ini sudah terisi (${formatDdMmYy((existingSlot.washDate || '').slice(0, 10))}). Sistem mengunci agar tidak terjadi double input.`,
      );
      return;
    }
    const derivedLocation =
      washLocation.trim() || (slot === 'R' ? 'Car Wash' : 'Cuci RS');
    const cleanNotes = washNotes.trim();
    const taggedNotes = new RegExp(`\\b${slot}\\b`, 'i').test(cleanNotes)
      ? cleanNotes
      : `[${slot}]${cleanNotes ? ` ${cleanNotes}` : ''}`;
    const prevSnapshot = washRecords;
    const nowMs = Date.now();
    const createdId = `vw-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const createdVehicle = vehicles.find((v) => v.id === washVehicleId);
    if (!createdVehicle || !createdVehicle.plateNumber.trim()) {
      setError('Kendaraan belum dipilih atau data plat kendaraan tidak ditemukan.');
      return;
    }
    const cleanWashDate = washDate.trim().slice(0, 10);
    const createdRecord: VehicleWashScheduleRecord = {
      id: createdId,
      washCode: `WSH-${String(washRecords.length + 1).padStart(3, '0')}`,
      vehicleId: washVehicleId,
      vehicleCode: createdVehicle.vehicleCode ?? '',
      vehicleName: createdVehicle.name ?? '',
      plateNumber: createdVehicle.plateNumber.trim(),
      washDate: cleanWashDate,
      washType: slot,
      location: derivedLocation,
      pic: washPic.trim(),
      status: 'Terjadwal',
      notes: taggedNotes,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    // Optimistic UI: langsung tampil di badge M1/M2/M3/R, KPI, riwayat, Excel & PDF
    setWashRecords((prev) =>
      sortVehicleWashRecords([createdRecord, ...prev.filter((w) => w.id !== createdRecord.id)]),
    );
    setSelectedCleaningSlot(slot);
    setOpenWashModal(false);
    setWashStatusFilter('Semua');
    const createdMonthKey = cleanWashDate.slice(0, 7);
    setUpcomingWashMonth(createdMonthKey);
    const stayOnUnitView =
      Boolean(cleaningUnit) &&
      normalizePlate(cleaningUnit?.plateNumber) === normalizePlate(createdRecord.plateNumber) &&
      createdMonthKey === getLocalIsoDate(new Date()).slice(0, 7);
    if (stayOnUnitView && cleaningUnit) {
      setCleaningUnit({ ...cleaningUnit, mode: 'melihat' });
      setWashPlateFilter(cleaningUnit.plateNumber);
    } else {
      setCleaningUnit(null);
      setWashPlateFilter(null);
      setShowUpcomingWash(true);
    }
    autoOpenedCleaningRef.current = '';
    setSubTab('pencucian');
    try {
      await saveVehicleWashRecord(createdRecord, 'vehicle-wash-create');
      await onChecklistChanged?.();
    } catch (err) {
      setWashRecords(prevSnapshot);
      setError(err instanceof Error ? err.message : 'Gagal menyimpan jadwal pencucian kendaraan.');
    }
  };


  const handleDeleteWash = async (id: string) => {
    setError(null);
    const prevSnapshot = washRecords;
    // Optimistic UI: langsung hilang dari badge M1/M2/M3/R, KPI, riwayat, Excel & PDF
    setWashRecords((prev) => prev.filter((w) => w.id !== id));
    try {
      await deleteVehicleWashRecord(id, 'vehicle-wash-delete');
      await onChecklistChanged?.();
    } catch (err) {
      setWashRecords(prevSnapshot);
      setError(err instanceof Error ? err.message : 'Gagal menghapus jadwal pencucian.');
    }
  };

  const refDate = new Date();
  const currentMonthKey = getLocalIsoDate(refDate).slice(0, 7);
  const currentMonthLabel = formatIndonesianMonthYear(currentMonthKey);
  const vehMap = new Map(vehicles.map((v) => [v.id, v]));
  const vehByPlate = new Map(
    vehicles.map((v) => [v.plateNumber.trim().toUpperCase(), v]),
  );
  const filteredServiceRecords = useMemo(() => {
    return records.filter((r) => (r.serviceCategory ?? 'Jadwal') === categoryFilter);
  }, [records, categoryFilter]);
  const monthlyServiceCount = useMemo(
    () =>
      records.filter(
        (r) => (r.serviceDate || r.nextServiceDate || '').slice(0, 7) === currentMonthKey,
      ).length,
    [records, currentMonthKey],
  );
  const maxChecklistOdoByPlate = useMemo(() => {
    const map = new Map<string, number>();
    for (const log of operationalLogs) {
      const odo = Number(log.odometer) || 0;
      if (odo <= 0) continue;
      const normPlate = log.plateNumber.trim().toUpperCase();
      const prev = map.get(normPlate) ?? 0;
      if (odo > prev) map.set(normPlate, odo);
    }
    return map;
  }, [operationalLogs]);
  const activeServiceReminderCount = useMemo(() => {
    const activePlates = new Set<string>();
    const activeIds = new Set<string>();
    // 1. Belum terjadwal servis, tetapi target odometer KM tersinkronisasi ceklist harian sudah terpenuhi
    for (const v of vehicles) {
      const normPlate = v.plateNumber.trim().toUpperCase();
      const thresholdKm = getServiceOdometerAlertThresholdKm(v.vehicleType || '');
      const baselineOdo = typeof v.lastServiceOdometer === 'number' ? v.lastServiceOdometer : 0;
      const currentOdo = Math.max(
        Number(v.currentOdometer) || 0,
        maxChecklistOdoByPlate.get(normPlate) ?? 0,
      );
      const deltaKm = Math.max(0, currentOdo - baselineOdo);
      const hasCompletedLatest = records.some(
        (m) =>
          (m.vehicleId === v.id || m.plateNumber.trim().toUpperCase() === normPlate) &&
          isMaintenanceCompletedStatus(m.status) &&
          m.odometer >= currentOdo &&
          currentOdo > 0,
      );
      if (deltaKm >= thresholdKm && !hasCompletedLatest) {
        activePlates.add(normPlate);
        if (v.id) activeIds.add(v.id);
      }
    }
    // 2. Sudah dijadwalkan servis (belum selesai) meskipun odo belum memenuhi target
    for (const r of records) {
      const normPlate = r.plateNumber.trim().toUpperCase();
      if (activePlates.has(normPlate) || (r.vehicleId && activeIds.has(r.vehicleId))) continue;
      const vObj = vehMap.get(r.vehicleId) ?? vehByPlate.get(normPlate);
      const syncedOdo = Math.max(
        Number(vObj?.currentOdometer ?? r.odometer) || 0,
        maxChecklistOdoByPlate.get(normPlate) ?? 0,
      );
      const ev = isServiceReminderActive({
        vehicleTypeOrName: vObj?.vehicleType || r.vehicleName || '',
        nextServiceDate: r.nextServiceDate,
        serviceDate: r.serviceDate,
        currentOdometer: syncedOdo,
        lastServiceOdometer: vObj?.lastServiceOdometer,
        nextServiceOdometer: r.nextServiceOdometer,
        status: r.status,
        referenceDate: refDate,
      });
      if (ev.active) {
        activePlates.add(normPlate);
        if (r.vehicleId) activeIds.add(r.vehicleId);
      }
    }
    return activePlates.size;
  }, [vehicles, records, maxChecklistOdoByPlate, currentMonthKey]);
  const dahisCount = records.filter((r) => r.serviceCategory === 'Dahis').length;

  // Riwayat Pencucian menampilkan list 1 bulan berjalan; masuk bulan
  // berikutnya, riwayat otomatis diperbarui untuk bulan tersebut.
  const filteredWashRecords = useMemo(() => {
    const currentMonth = washRecords.filter(
      (w) => (w.washDate || '').trim().slice(0, 7) === currentMonthKey,
    );
    if (!washPlateFilter) return currentMonth;
    const norm = normalizePlate(washPlateFilter);
    return currentMonth.filter((w) => normalizePlate(w.plateNumber) === norm);
  }, [washRecords, washPlateFilter, currentMonthKey]);

  // Mengisi selalu menampilkan halaman kartu jadwal pembersihan (tidak pernah auto-open modal realisasi).
  // Jadwal Selesai/sudah terisi hanya tampil di tab Melihat (Riwayat Pencucian).

  const formatDdMmYyTime = (iso?: string) => {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
  };
  const handleExportWashExcel = () =>
    exportRowsToExcel(
      'Jadwal-Pencucian-Kendaraan',
      'Laporan Jadwal Pencucian Kendaraan Operasional',
      ['Plat Nomor', 'Kendaraan', 'Tanggal Jadwal', 'Tanggal dan Jam Pencucian', 'Jenis Pencucian', 'Lokasi Pencucian', 'PIC / Driver', 'Status', 'Catatan'],
      washRecords.map((w) => ({
        'Plat Nomor': w.plateNumber,
        Kendaraan: w.vehicleName,
        'Tanggal Jadwal': formatDdMmYy((w.washDate || '').slice(0, 10)),
        'Tanggal dan Jam Pencucian': formatDdMmYyTime(w.realization?.updatedAt),
        'Jenis Pencucian': w.washType,
        'Lokasi Pencucian': w.location,
        'PIC / Driver': w.pic,
        Status: getWashStatusLabel(w),
        Catatan: w.notes,
      })),
      { generatedBy: userName },
    );

  // Highlight "Terjadwal": total jadwal keseluruhan dalam 1 bulan berjalan
  // (termasuk belum berjalan, sedang berjalan, terlewat, dan sudah selesai).
  const currentMonthStartIso = `${getTodayIso().slice(0, 7)}-01`;
  const currentMonthEndIso = (() => {
    const [y, m] = getTodayIso().split('-').map(Number);
    return getLocalIsoDate(new Date(y, m, 0));
  })();
  const washPendingCount = washRecords.filter((w) => {
    const d = (w.washDate || '').slice(0, 10);
    return d >= currentMonthStartIso && d <= currentMonthEndIso;
  }).length;
  const upcomingWashRecords = (() => {
    return washRecords
      .filter((w) => {
        const d = (w.washDate || '').trim().slice(0, 10);
        if (!d) return false;
        if (upcomingWashMonth && d.slice(0, 7) !== upcomingWashMonth) return false;
        return true;
      })
      .sort((a, b) => {
        const dateCmp = (a.washDate || '').localeCompare(b.washDate || '');
        if (dateCmp !== 0) return dateCmp;
        const msA = Number(a.updatedAtMs ?? a.createdAtMs ?? 0);
        const msB = Number(b.updatedAtMs ?? b.createdAtMs ?? 0);
        if (msB !== msA) return msB - msA;
        return (b.id || '').localeCompare(a.id || '');
      });
  })();
  // Highlight Terlewat & Selesai: total akumulasi dalam 1 bulan berjalan.
  const inCurrentMonth = (w: (typeof washRecords)[number]) => {
    const d = (w.washDate || '').slice(0, 10);
    return d >= currentMonthStartIso && d <= currentMonthEndIso;
  };
  const washNonCompliantCount = washRecords.filter(
    (w) => inCurrentMonth(w) && getWashStatusLabel(w) === 'Terlewat',
  ).length;
  const washDoneCount = washRecords.filter(
    (w) => inCurrentMonth(w) && getWashStatusLabel(w) === 'Selesai',
  ).length;
  const currentWeekRange = getCurrentWeekRangeIso();
  const washWeeklyTotalCount = washRecords.filter((w) => {
    const d = (w.washDate || '').slice(0, 10);
    return d >= currentWeekRange.startIso && d <= currentWeekRange.endIso;
  }).length;

  return (
    <div className="space-y-5">
      {!cleaningUnit && (
        <>
      {/* Sub-sub-menu switcher: Servis Kendaraan | Pembersihan Kendaraan */}
      <div className="glass-sunken p-1.5 rounded-2xl inline-flex flex-wrap gap-1.5 border border-white/80 dark:border-slate-700/60">
        <button
          type="button"
          onClick={() => setSubTab('servis')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            subTab === 'servis'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <Wrench className="w-3.5 h-3.5" />
          Servis Kendaraan
        </button>
        <button
          type="button"
          onClick={() => setSubTab('pencucian')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            subTab === 'pencucian'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <Droplets className="w-3.5 h-3.5" />
          Pembersihan Kendaraan
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {null}
        </div>
      </div>

        </>
      )}

      {error && (
        <div className="p-3 rounded-xl glass-raised border border-red-300/80 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* ==================== SUB-SUB-MENU 1: SERVIS KENDARAAN ==================== */}
      {subTab === 'servis' && (
        <div className="space-y-4">
          {/* Filter Kategori Riwayat Servis */}
          <div className="flex flex-wrap items-center justify-start gap-2 px-1">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-sunken border border-slate-200/80 dark:border-slate-700/70">
              {(['Jadwal', 'Dahis'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setCategoryFilter(opt)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    categoryFilter === opt
                      ? 'btn-ocean shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
            <>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Laporan-Servis-Kendaraan',
                    'Laporan Servis Kendaraan Operasional',
                    ['Kategori', 'Plat Nomor', 'Nama Kendaraan', 'Tanggal Servis', 'Jenis Servis', 'Bengkel', 'Odometer', 'Jadwal Berikutnya', 'Status'],
                    filteredServiceRecords.map((r) => ({
                      Kategori: r.serviceCategory ?? 'Jadwal',
                      'Plat Nomor': r.plateNumber,
                      'Nama Kendaraan': r.vehicleName,
                      'Tanggal Servis': r.serviceDate,
                      'Jenis Servis': r.serviceType,
                      Bengkel: r.workshop,
                      Odometer: r.odometer,
                      'Jadwal Berikutnya': r.nextServiceDate || '-',
                      Status: r.status,
                    })),
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export Excel
              </button>
              {canCreate && categoryFilter === 'Jadwal' && (
                <>
                  <button
                    type="button"
                    onClick={handleOpenServisModal}
                    className="btn-ocean inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Jadwalkan Servis
                  </button>
                </>
              )}
</>
          </div>

          <div className="glass-raised rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Kategori</th>
                  <th className="px-4 py-3 font-semibold">Kendaraan</th>
                  <th className="px-4 py-3 font-semibold">Tgl Terdeteksi &amp; KM Saat Ini</th>
                  <th className="px-4 py-3 font-semibold">Jenis Servis &amp; Bengkel</th>
                  <th className="px-4 py-3 font-semibold">Target Odo Berikutnya</th>
                  <th className="px-4 py-3 font-semibold">Pengingat</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Lihat</th>
                  <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredServiceRecords.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                      Belum ada data servis kendaraan. Klik &ldquo;+ Jadwalkan Servis&rdquo; untuk menambahkan data baru. Kartu Dahis dibuka dari riwayat servis berstatus Selesai.
                    </td>
                  </tr>
                ) : (
                  filteredServiceRecords.map((r) => {
                    const rowCat: 'Jadwal' | 'Dahis' = r.serviceCategory === 'Dahis' ? 'Dahis' : 'Jadwal';
                    const isCompleted = isMaintenanceCompletedStatus(r.status);
                    const isDueActive = isMaintenanceDueActiveStatus(r.status);
                    const normRowPlate = r.plateNumber.trim().toUpperCase();
                    const vObj = vehMap.get(r.vehicleId) ?? vehByPlate.get(normRowPlate);
                    const curOdo = Math.max(
                      Number(vObj?.currentOdometer ?? r.odometer) || 0,
                      maxChecklistOdoByPlate.get(normRowPlate) ?? 0,
                    );
                    const remEval = isServiceReminderActive({
                      vehicleTypeOrName: vObj?.vehicleType || r.vehicleName || '',
                      nextServiceDate: r.nextServiceDate,
                      serviceDate: r.serviceDate,
                      currentOdometer: curOdo,
                      lastServiceOdometer: vObj?.lastServiceOdometer,
                      nextServiceOdometer: r.nextServiceOdometer,
                      status: r.status,
                      referenceDate: refDate,
                    });
                    return (
                      <tr key={r.id} className="hover:bg-white/60 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                              rowCat === 'Dahis'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'bg-sky-50 text-[#0D3B7A] dark:bg-sky-950/40 dark:text-sky-300'
                            }`}
                          >
                            {rowCat}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.plateNumber}</div>
                          <div className="text-[11px] text-slate-500">{r.vehicleName}</div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div className="text-slate-800 dark:text-slate-100 font-semibold">
                            {r.serviceDate ? formatDdMmYy(r.serviceDate.slice(0, 10)) : '-'}
                          </div>
                          <div className="text-[11px] font-semibold text-[#0D3B7A] dark:text-sky-300">
                            {r.odometer > 0 ? `KM Saat Ini: ${r.odometer.toLocaleString('id-ID')} km` : '-'}
                          </div>
                          {r.lastChecklistDate && (
                            <div className="text-[10px] text-slate-500">
                              Ceklist terakhir: {formatDdMmYy(r.lastChecklistDate.slice(0, 10))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <div className="whitespace-pre-wrap font-medium text-slate-800 dark:text-slate-100">
                            {r.serviceType}
                          </div>
                          {r.workshop && <div className="text-[11px] text-slate-500 mt-0.5">{r.workshop}</div>}
                          {r.serviceCost > 0 && (
                            <div className="text-[11px] font-mono font-semibold text-[#00A859] mt-0.5">
                              Biaya: {formatIdr(r.serviceCost)}
                            </div>
                          )}
                          {r.notes && <div className="text-[11px] text-slate-400 mt-0.5">Catatan: {r.notes}</div>}
                          {r.evidenceDataUrl && (
                            <button
                              type="button"
                              onClick={() => handleOpenEvidence(r)}
                              className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1D63B8]/10 text-[#1D63B8] dark:text-sky-300 text-[11px] font-semibold hover:bg-[#1D63B8]/20 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>{r.evidenceFileName || 'Lihat Bukti PDF'}</span>
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div>{r.nextServiceDate ? formatDdMmYy(r.nextServiceDate.slice(0, 10)) : '-'}</div>
                          {r.nextServiceOdometer > 0 && (
                            <div className="text-[11px] text-slate-500">
                              Target {r.nextServiceOdometer.toLocaleString('id-ID')} km
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                              remEval.reason === 'overdue'
                                ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                : remEval.reason === 'odometer'
                                ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                                : remEval.reason === 'date'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                                : isCompleted
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                            }`}
                          >
                            <BellRing className="w-3 h-3" />
                            {remEval.label}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {isCompleted && canCreate ? (
                            <button
                              type="button"
                              onClick={() => handleOpenDahisModal(r)}
                              title="Klik untuk membuka kartu Tambah Dahis Servis Kendaraan"
                              className="px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer"
                            >
                              Selesai
                            </button>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                                isCompleted
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : isDueActive
                                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                              }`}
                            >
                              {isCompleted
                                ? 'Selesai'
                                : isDueActive
                                ? 'Jatuh Tempo / Perlu Servis'
                                : 'Belum Terlaksana'}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canEdit && !isCompleted && (
                              <button
                                type="button"
                                onClick={() => handleOpenDahisModal(r)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-[11px] font-semibold hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Sudah Servis
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleDeleteServis(r.id)}
                                title="Hapus data servis"
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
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
        </div>
      )}

      {/* ==================== SUB-SUB-MENU 2: PEMBERSIHAN KENDARAAN ==================== */}
      {subTab === 'pencucian' && (
        <div className="space-y-4">
          {!cleaningUnit && (
            <>
          {/* Highlight di atas */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
            <button
              type="button"
              onClick={() => {
                setUpcomingWashMonth(getTodayIso().slice(0, 7));
                setShowUpcomingWash((v) => !v);
              }}
              title="Klik untuk melihat seluruh jadwal pencucian dalam 1 bulan"
              className="glass-raised rounded-2xl p-3 h-full text-left cursor-pointer hover:ring-2 hover:ring-[#0077B6]/50 transition"
            >
              <div className="text-xs text-slate-500 dark:text-slate-400">Terjadwal</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#0077B6] dark:text-sky-400 mt-1">
                {washPendingCount}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                {formatDdMmYy(currentMonthStartIso)}-{formatDdMmYy(currentMonthEndIso)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                Klik untuk seluruh jadwal 1 bulan
              </div>
            </button>
            <div className="glass-raised rounded-2xl p-3 h-full">
              <div className="text-xs text-slate-500 dark:text-slate-400">Terlewat</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-rose-600 mt-1">
                {washNonCompliantCount}
              </div>
            </div>
            <div className="glass-raised rounded-2xl p-3 h-full">
              <div className="text-xs text-slate-500 dark:text-slate-400">Selesai</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#00A859] mt-1">
                {washDoneCount}
              </div>
            </div>
          </div>

          {/* Header Monitoring Pembersihan Kendaraan (seperti Checklist Operasional GA) */}
          <div className="glass-raised rounded-3xl p-4 h-fit">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-xl sm:text-2xl font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                  Monitoring Pembersihan Kendaraan
                </h2>
                {canCreate && (
                  <button
                    type="button"
                    onClick={handleOpenWashModal}
                    className="btn-fresh inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Jadwal General Pembersihan
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Terintegrasi langsung dengan jadwal pencucian M1/M2/M3/R dan kartu realisasi
                pembersihan kendaraan.
              </p>
            </div>
          </div>

          {showUpcomingWash && (
            <div className="glass-raised rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Seluruh Jadwal Pencucian 1 Bulan ({upcomingWashRecords.length})
                </h3>
                <div className="flex items-center gap-2">
                  <input
                    type="month"
                    aria-label="Filter bulan jadwal (mm/yy)"
                    value={upcomingWashMonth}
                    onChange={(e) => setUpcomingWashMonth(e.target.value)}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUpcomingWash(false)}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Tanggal Jadwal</th>
                      <th className="px-4 py-3 font-semibold">Kendaraan</th>
                      <th className="px-4 py-3 font-semibold">Jenis Pencucian</th>
                      <th className="px-4 py-3 font-semibold">Lokasi</th>
                      <th className="px-4 py-3 font-semibold">PIC / Driver</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {upcomingWashRecords.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                          Belum ada jadwal pencucian pada bulan yang dipilih.
                        </td>
                      </tr>
                    ) : (
                      upcomingWashRecords.map((w) => {
                        const st = getWashStatusLabel(w);
                        const slot = getCleaningSlotKeyForRecord(w);
                        const badgeCls = getWashBadgeClass(st);
                        return (
                          <tr key={w.id}>
                            <td className="px-4 py-3 font-mono">{formatDdMmYy((w.washDate || '').slice(0, 10))}</td>
                            <td className="px-4 py-3 font-semibold">{w.plateNumber} · {w.vehicleName}</td>
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-1.5">
                                {slot && (
                                  <span className={`min-w-[24px] h-5 px-1 inline-flex items-center justify-center rounded-md border text-[10px] font-mono font-bold ${badgeCls}`}>
                                    {slot}
                                  </span>
                                )}
                                <span>{formatWashTypeDisplay(w.washType)}</span>
                              </span>
                            </td>
                            <td className="px-4 py-3">{w.location || '-'}</td>
                            <td className="px-4 py-3">{w.realization?.driverName || w.pic || '-'}</td>
                            <td className="px-4 py-3">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold ${badgeCls}`}>
                                {st}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => handleDeleteWash(w.id)}
                                title="Hapus Jadwal Pencucian"
                                aria-label="Hapus Jadwal Pencucian"
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
          )}

          {/* Monitoring Pembersihan Kendaraan di bawah highlight */}
          <VehicleCleaningMonitorCard
            washRecords={washRecords}
            selectedSlot={selectedCleaningSlot}
            onSelectSlot={setSelectedCleaningSlot}
            onSelectUnit={handleSelectCleaningUnit}
          />

            </>
          )}

          {/* Halaman baru sub-sub menu Pembersihan Kendaraan per plat
              (logika & tampilan sama seperti Checklist Operasional GA) */}
          {cleaningUnit && (
            <div className="space-y-4">
              <div className="glass-raised rounded-3xl p-5 space-y-4">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setCleaningUnit(null);
                      setWashPlateFilter(null);
                      autoOpenedCleaningRef.current = '';
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold text-[#0D3B7A] dark:text-sky-300 shadow-sm hover:brightness-[1.03] cursor-pointer"
                  >
                    ← Back
                  </button>
                  <span className="text-slate-500 dark:text-slate-400 font-medium inline-flex flex-wrap items-center">
                    <button
                      type="button"
                      onClick={() => {
                        setCleaningUnit(null);
                        setWashPlateFilter(null);
                        autoOpenedCleaningRef.current = '';
                        setSubTab('servis');
                      }}
                      className="hover:text-[#0D3B7A] dark:hover:text-sky-300 hover:underline cursor-pointer"
                    >
                      GA Operations
                    </button>
                    <span className="mx-1">›</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCleaningUnit(null);
                        setWashPlateFilter(null);
                        autoOpenedCleaningRef.current = '';
                      }}
                      className="hover:text-[#0D3B7A] dark:hover:text-sky-300 hover:underline cursor-pointer"
                    >
                      Perawatan Kendaraan
                    </button>
                    <span className="mx-1">›</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCleaningUnit(null);
                        setWashPlateFilter(null);
                        autoOpenedCleaningRef.current = '';
                        setSubTab('pencucian');
                      }}
                      className="font-bold text-[#0D3B7A] dark:text-sky-300 hover:underline cursor-pointer"
                    >
                      Pembersihan Kendaraan
                    </button>
                  </span>
                </div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-xl sm:text-2xl font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                  Pembersihan Kendaraan — {cleaningUnit.vehicleLabel}{' '}
                  <span className="font-mono">{cleaningUnit.plateNumber}</span>
                </h2>
                <div
                  role="group"
                  aria-label="Mode Pembersihan Kendaraan"
                  className="inline-flex p-[1.5px] rounded-2xl bg-gradient-to-r from-[#1D63B8]/65 via-[#0D3B7A]/40 to-[#00A859]/70 shadow-sm shrink-0"
                >
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-[14.5px] bg-white/85 dark:bg-slate-900/85 backdrop-blur-md">
                    <button
                      type="button"
                      aria-pressed={cleaningUnit.mode === 'melihat'}
                      onClick={() => setCleaningUnit({ ...cleaningUnit, mode: 'melihat' })}
                      className={`px-3 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                        cleaningUnit.mode === 'melihat'
                          ? 'bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#00A859] text-white shadow-sm'
                          : 'text-[#0D3B7A] dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      Melihat
                    </button>
                    <button
                      type="button"
                      aria-pressed={cleaningUnit.mode === 'mengisi'}
                      onClick={() => {
                        autoOpenedCleaningRef.current = '';
                        setActiveWashRealization(null);
                        setCleaningUnit({ ...cleaningUnit, mode: 'mengisi' });
                      }}
                      className={`px-3 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                        cleaningUnit.mode === 'mengisi'
                          ? 'bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#00A859] text-white shadow-sm'
                          : 'text-[#0D3B7A] dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      Mengisi
                    </button>
                  </div>
                </div>
              </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {cleaningUnit.mode === 'melihat'
                    ? `Riwayat pencucian ${cleaningUnit.plateNumber} jadwal 1 bulan (${currentMonthLabel}).`
                    : 'Kartu realisasi pembersihan terbaca otomatis sesuai tanggal dan jadwal M1/M2/M3/M4/R.'}
                </p>
              </div>

              {cleaningUnit.mode === 'melihat' ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="text-xs font-bold text-[#0B2C5F] dark:text-white">
                      Riwayat Pencucian {cleaningUnit.plateNumber} — {currentMonthLabel} (
                      {filteredWashRecords.length})
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900">
                        <MayapadaDatePicker
                          aria-label="Tanggal mulai export riwayat pencucian"
                          value={washExportFrom}
                          onChange={(val) => setWashExportFrom(val)}
                          hideIcon
                          placeholder="Dari"
                          className="bg-transparent text-[11px] font-mono text-slate-700 dark:text-slate-200 outline-none"
                        />
                        <span className="text-[10px] text-slate-400">-</span>
                        <MayapadaDatePicker
                          aria-label="Tanggal akhir export riwayat pencucian"
                          value={washExportTo}
                          onChange={(val) => setWashExportTo(val)}
                          hideIcon
                          placeholder="Sampai"
                          className="bg-transparent text-[11px] font-mono text-slate-700 dark:text-slate-200 outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          exportWashRiwayatPdf(
                            cleaningUnit.plateNumber,
                            filteredWashRecords.filter((w) => {
                              const d = (w.washDate || '').slice(0, 10);
                              if (washExportFrom && d < washExportFrom) return false;
                              if (washExportTo && d > washExportTo) return false;
                              return true;
                            }),
                            getWashStatusLabel,
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03] cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export to PDF
                      </button>
                    </div>
                  </div>
          <div className="glass-raised rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tanggal</th>
                  <th className="px-4 py-3 font-semibold">Kendaraan</th>
                  <th className="px-4 py-3 font-semibold">Jenis Pencucian</th>
                  <th className="px-4 py-3 font-semibold">Lokasi</th>
                  <th className="px-4 py-3 font-semibold">Driver</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredWashRecords.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                      {`Belum ada riwayat pencucian ${cleaningUnit.plateNumber} pada ${currentMonthLabel}.`}
                    </td>
                  </tr>
                ) : (
                  filteredWashRecords
                    .filter(
                      (w) =>
                        washStatusFilter === 'Semua' ||
                        getWashStatusLabel(w) === washStatusFilter,
                    )
                    .map((w) => {
                    const washSlot = getCleaningSlotKeyForRecord(w);
                    const washStatusLabel = getWashStatusLabel(w);
                    const isMotor = isMotorWashRecord(w, vehicles);
                    const totalSlots = isMotor
                      ? MOTOR_WASH_PHOTO_SLOTS.length
                      : ALL_WASH_PHOTO_SLOTS.length;
                    const uploadedCount = w.realization?.photos
                      ? Object.keys(w.realization.photos).length
                      : 0;
                    return (
                      <tr key={w.id} className="hover:bg-sky-50/70 dark:hover:bg-slate-800/60 transition-colors">
                        <td className="px-4 py-3 font-mono">{`${w.washDate.slice(8, 10)}/${w.washDate.slice(5, 7)}/${w.washDate.slice(2, 4)}`}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{w.plateNumber}</div>
                          <div className="text-[11px] text-slate-500">{w.vehicleName}</div>
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <div className="text-slate-800 dark:text-slate-100 font-medium inline-flex items-center gap-2">
                            {washSlot && (
                              <span className={`min-w-[24px] h-5 px-1 inline-flex items-center justify-center rounded-md border font-mono text-[10px] font-bold ${getWashBadgeClass(washStatusLabel)}`}>
                                {washSlot}
                              </span>
                            )}
                            <span>{formatWashTypeDisplay(w.washType)}</span>
                          </div>
                          {w.realization && (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {uploadedCount}/{totalSlots} foto tersimpan
                            </div>
                          )}
                          {w.notes && <div className="text-[11px] text-slate-400 mt-0.5">Catatan: {w.notes}</div>}
                        </td>
                        <td className="px-4 py-3">{w.location || '-'}</td>
                        <td className="px-4 py-3">{w.realization?.driverName || w.pic || '-'}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${getWashBadgeClass(washStatusLabel)}`}
                          >
                            {washStatusLabel}
                          </span>
                          {w.realization?.realizedLate && (
                            <div className="mt-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                              Terlambat {w.realization.lateDays || 1} hr
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <button type="button" onClick={() => handleOpenWashRealization(w)} title="Lihat hasil realisasi" className="p-1.5 rounded-lg text-[#0D3B7A] hover:bg-sky-50 dark:hover:bg-sky-950/40"><Eye className="w-4 h-4" /></button>
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1.5">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleDeleteWash(w.id)}
                                title="Hapus jadwal pencucian"
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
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
                </>
              ) : (
                <div className="glass-raised rounded-2xl p-4 space-y-3">
                  <div className="text-xs font-bold text-[#0B2C5F] dark:text-white">
                    Kartu Realisasi Jadwal Pembersihan {cleaningUnit.plateNumber} —{' '}
                    {currentMonthLabel}
                  </div>
                  {filteredWashRecords.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400 space-y-2">
                      <p>
                        Belum ada jadwal pembersihan untuk unit ini pada {currentMonthLabel}.
                        Tambahkan jadwal terlebih dahulu, sistem akan langsung membacanya tanpa
                        refresh portal.
                      </p>
                      {canCreate && (
                        <button
                          type="button"
                          onClick={handleOpenWashModal}
                          className="btn-fresh inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Tambah Jadwal General Pembersihan
                        </button>
                      )}
                    </div>
                  ) : (() => {
                    const openCards = filteredWashRecords.filter(
                      (w) => getWashStatusLabel(w) !== 'Selesai' && !w.realization,
                    );
                    if (openCards.length === 0) {
                      return (
                        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-white/75 dark:bg-slate-900/50 px-4 py-4 text-xs text-slate-600 dark:text-slate-300 space-y-2.5">
                          <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                            Semua jadwal pembersihan pada {currentMonthLabel} sudah selesai diisi. Lihat riwayat lengkap di tab Melihat.
                          </div>
                          {canCreate && (
                            <button
                              type="button"
                              onClick={handleOpenWashModal}
                              className="btn-fresh inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Tambah Jadwal General Pembersihan
                            </button>
                          )}
                        </div>
                      );
                    }
                    return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {openCards.map((w) => {
                        const slot = getCleaningSlotKeyForRecord(w);
                        const status = getWashStatusLabel(w);
                        const todayIso = getTodayIso();
                        const schedIso = (w.washDate || '').slice(0, 10);
                        const isFutureSchedule = schedIso > todayIso;
                        const isOverdue = status === 'Terlewat' || schedIso < todayIso;
                        const isLocked = isFutureSchedule;
                        return (
                          <button
                            key={w.id}
                            type="button"
                            disabled={isLocked}
                            title={
                              isFutureSchedule
                                ? 'Kartu belum bisa dibuka sebelum tanggal jadwal berlangsung'
                                : isOverdue
                                  ? 'Jadwal terlewat — tetap bisa diisi. Pengisian terlambat masuk notifikasi & Temuan Weekly.'
                                  : 'Buka kartu realisasi pembersihan'
                            }
                            onClick={() => handleOpenWashRealization(w)}
                            className={`text-left rounded-2xl border px-3.5 py-3 transition-all ${
                              isLocked
                                ? 'border-slate-200/80 dark:border-slate-700/70 bg-white/65 dark:bg-slate-900/45 opacity-65 cursor-not-allowed'
                                : isOverdue
                                  ? 'border-rose-300/90 dark:border-rose-700/70 bg-rose-50/75 dark:bg-rose-950/35 hover:-translate-y-[1px] hover:shadow-md cursor-pointer'
                                  : 'border-emerald-300/80 dark:border-emerald-700/70 bg-white/90 dark:bg-slate-900/65 hover:-translate-y-[1px] hover:shadow-md cursor-pointer'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`min-w-[26px] h-6 px-1.5 inline-flex items-center justify-center rounded-lg border font-mono text-[11px] font-bold ${getWashBadgeClass(status)}`}
                              >
                                {slot ?? '-'}
                              </span>
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${getWashBadgeClass(status)}`}
                              >
                                {status}
                              </span>
                            </div>
                            <div className="mt-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                              {formatWashTypeDisplay(w.washType)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                              {formatDdMmYy(w.washDate)}
                              {w.location ? ` · ${w.location}` : ''}
                            </div>
                            {isFutureSchedule ? (
                              <div className="mt-2 text-[11px] font-bold text-slate-400 dark:text-slate-500 inline-flex items-center gap-1">
                                <Lock className="w-3 h-3" /> Belum Masuk Tanggal Jadwal
                              </div>
                            ) : isOverdue ? (
                              <div className="mt-2 space-y-0.5">
                                <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3" /> Terlewat · Tetap Bisa Diisi
                                </div>
                                <div className="text-[10px] text-rose-700/85 dark:text-rose-300/85 font-medium">
                                  Masuk notifikasi & Temuan Weekly
                                </div>
                              </div>
                            ) : (
                              <div className="mt-2 text-[11px] font-bold text-[#00A859]">
                                Buka Kartu Realisasi
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== MODAL: TAMBAH JADWAL SERVIS KENDARAAN ==================== */}
      {openServisModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateServis}
            className="w-full max-w-lg rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto [&_input]:box-border [&_input]:w-full [&_input]:max-w-full [&_input]:min-w-0 [&_select]:box-border [&_select]:w-full [&_select]:max-w-full [&_select]:min-w-0 [&_textarea]:box-border [&_textarea]:w-full [&_textarea]:max-w-full [&_textarea]:min-w-0"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                Tambah Jadwal Servis Kendaraan
              </h2>
              <span className="text-[11px] font-bold text-[#1D63B8] dark:text-sky-300">
                Kategori: Jadwal
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Kendaraan
              </label>
              <select
                value={vehicleId}
                onChange={(e) => handleServisVehicleChange(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} — {v.name}
                  </option>
                ))}
              </select>
            </div>

            {(() => {
              const selectedVeh = vehicles.find((v) => v.id === vehicleId);
              const isMotorSelected = /motor/i.test(`${selectedVeh?.vehicleType || ''} ${selectedVeh?.name || ''}`);
              const hasPickedServiceDate = Boolean(serviceDate.trim());
              return (
                <div className={`grid gap-2.5 ${hasPickedServiceDate ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Tanggal Servis
                    </label>
                    <MayapadaDatePicker
                      value={serviceDate}
                      onChange={(val) => handleServisDateChange(val)}
                      required
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>
                  {hasPickedServiceDate && (
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Jadwal Berikutnya
                        </label>
                        <span className="text-[10px] font-bold text-[#00A859] dark:text-emerald-400">
                          Otomatis +{isMotorSelected ? '1' : '6'} Bulan
                        </span>
                      </div>
                      <MayapadaDatePicker
                        required
                        value={nextServiceDate}
                        onChange={(val) => setNextServiceDate(val)}
                        className="w-full px-2.5 py-2 rounded-xl border border-emerald-300/80 dark:border-emerald-700 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs font-semibold"
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Odometer (KM)
                  </label>
                  <span className="text-[10px] font-bold text-[#1D63B8] dark:text-sky-300">
                    Sync Ceklist
                  </span>
                </div>
                <input
                  type="number"
                  required
                  min="1"
                  value={odometer}
                  onChange={(e) => {
                    const val = e.target.value;
                    setOdometer(val);
                    const num = Number(val) || 0;
                    const veh = vehicles.find((v) => v.id === vehicleId);
                    const intervalKm = getServiceOdometerIntervalKm(`${veh?.vehicleType || ''} ${veh?.name || ''}`);
                    setNextServiceOdometer(String(num > 0 ? num + intervalKm : 0));
                  }}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
                {odometerSourceInfo && (
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">{odometerSourceInfo}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Target Odo Berikutnya (KM)
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  value={nextServiceOdometer}
                  onChange={(e) => setNextServiceOdometer(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            {/* Jenis Servis: Auto Lock "Service Rutin" */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Jenis Servis
                </label>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0D3B7A] dark:text-sky-300">
                  <Lock className="w-3 h-3" />
                  Auto Lock
                </span>
              </div>
              <div className="relative">
                <input
                  type="text"
                  readOnly
                  aria-readonly="true"
                  tabIndex={-1}
                  value="Service Rutin"
                  className="w-full px-3 py-2.5 pr-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-not-allowed select-none"
                />
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Catatan
              </label>
              <textarea
                rows={2}
                required
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Catatan tambahan..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setOpenServisModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="btn-ocean px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Simpan Jadwal
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: TAMBAH DAHIS SERVIS KENDARAAN ==================== */}
      {openDahisModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateDahis}
            className="w-full max-w-lg rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                Tambah Dahis Servis Kendaraan
              </h2>
              <span className="text-[11px] font-bold text-[#00A859] dark:text-emerald-400">
                Kategori: Dahis
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Kendaraan
              </label>
              <select
                value={dahisVehicleId}
                onChange={(e) => setDahisVehicleId(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} — {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Servis
                </label>
                <MayapadaDatePicker
                  value={dahisServiceDate}
                  onChange={(val) => setDahisServiceDate(val)}
                  required
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Odometer (km)
                </label>
                <input
                  type="number"
                  value={dahisOdometer}
                  onChange={(e) => setDahisOdometer(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Bengkel
              </label>
              <input
                type="text"
                value={dahisWorkshop}
                onChange={(e) => setDahisWorkshop(e.target.value)}
                placeholder="Nama bengkel / vendor servis"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Jenis Service *
              </label>
              <textarea
                rows={3}
                required
                value={dahisServiceType}
                onChange={(e) => setDahisServiceType(e.target.value)}
                placeholder="Uraikan jenis service atau perbaikan kendaraan..."
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Biaya (Rp)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={dahisCost}
                onChange={(e) => setDahisCost(formatRupiahInput(e.target.value))}
                placeholder="Rp 0"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
              />
            </div>

            {/* Bukti Dokumentasi Service (PDF, Auto Compress) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Bukti Dokumentasi Service (File PDF) <span className="text-rose-600">*Wajib</span>
                </label>
                <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  PDF / Foto · Auto-Compress
                </span>
              </div>

              <input
                ref={dahisFileRef}
                type="file"
                accept="application/pdf,.pdf,image/*"
                className="hidden"
                onChange={(e) => handleDahisFileSelect(e.target.files?.[0])}
              />

              <button
                type="button"
                disabled={compressingPdf}
                onClick={() => dahisFileRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-[#1D63B8]/60 bg-[#1D63B8]/5 hover:bg-[#1D63B8]/10 text-[#0D3B7A] dark:text-sky-300 text-xs font-bold transition cursor-pointer disabled:opacity-60"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>
                  {compressingPdf
                    ? 'Mengompresi file secara otomatis...'
                    : dahisEvidence
                      ? 'Ganti File PDF / Bukti Service'
                      : 'Pilih File PDF Bukti Service (Auto Compress)'}
                </span>
              </button>

              {dahisEvidence && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300/80 dark:border-emerald-700/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-[#00A859] shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {dahisEvidence.fileName}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {Math.max(1, Math.round(dahisEvidence.originalBytes / 1024))} KB →{' '}
                        {Math.max(1, Math.round(dahisEvidence.compressedBytes / 1024))} KB (
                        {dahisEvidence.compression === 'gzip'
                          ? 'PDF Terkompresi'
                          : dahisEvidence.compression === 'jpeg'
                            ? 'Foto Terkompresi'
                            : 'PDF Tersimpan'}
                        )
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDahisEvidence(null)}
                    className="p-1 rounded-lg text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/50 shrink-0 cursor-pointer"
                    title="Hapus file"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Catatan (Optional)
              </label>
              <textarea
                rows={2}
                value={dahisNotes}
                onChange={(e) => setDahisNotes(e.target.value)}
                placeholder="Catatan tambahan (opsional)..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setOpenDahisModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={compressingPdf}
                className="btn-fresh px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Simpan Dahis Servis
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: PREVIEW BUKTI PDF / FOTO SERVIS ==================== */}
      {previewEvidence && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4"
          role="dialog"
          aria-modal="true"
          onClick={closePreviewEvidence}
        >
          <div
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-[#1D63B8] shrink-0" />
                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {previewEvidence.fileName}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewEvidence.url}
                  download={previewEvidence.fileName}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0D3B7A] text-white text-xs font-semibold hover:bg-[#1D63B8]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh File
                </a>
                <button
                  type="button"
                  onClick={closePreviewEvidence}
                  className="p-1.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="bg-slate-100 dark:bg-slate-950 h-[72vh]">
              {previewEvidence.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewEvidence.url}
                  title={previewEvidence.fileName}
                  className="w-full h-full border-0"
                />
              ) : (
                <img
                  src={previewEvidence.url}
                  alt={previewEvidence.fileName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TAMBAH JADWAL PENCUCIAN KENDARAAN ==================== */}
      {openWashModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateWash}
            className="w-full max-w-lg rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto"
          >
            <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
              Tambah Jadwal Pencucian Kendaraan
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Kendaraan
              </label>
              <select
                value={washVehicleId}
                onChange={(e) => handleWashVehicleChange(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} — {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Pencucian
                </label>
                <MayapadaDatePicker
                  value={washDate}
                  min={getTodayIso()}
                  required
                  clearable={false}
                  onChange={(val) => handleWashDateChange(val)}
                  isDateDisabled={(iso) => Boolean(getWashDateLockReason(washVehicleId, iso))}
                  getDayTitle={(iso) => {
                    const badge = washVehicleAllMonthOccupiedMap.get(iso);
                    if (badge) return `Sudah terisi jadwal ${badge}`;
                    return getWashDateLockReason(washVehicleId, iso) || undefined;
                  }}
                  renderDayBadge={(iso) => {
                    const badge = washVehicleAllMonthOccupiedMap.get(iso);
                    if (!badge) return null;
                    return (
                      <span className="px-1 rounded bg-[#0A366C]/12 dark:bg-sky-400/20 text-[8px] font-extrabold text-[#0A366C] dark:text-sky-300">
                        {badge}
                      </span>
                    );
                  }}
                  className="w-full min-w-0 max-w-full box-border px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs transition-all focus-visible:ring-2 focus-visible:ring-[#0D3B7A]/40 hover:border-[#0D3B7A]"
                />
                {washModalDateLockReason ? (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600">
                    {washModalDateLockReason}
                  </p>
                ) : washModalLatestDateInMonth ? (
                  <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                    Jadwal terakhir bulan ini: <span className="font-mono font-bold">{formatDdMmYy(washModalLatestDateInMonth)}</span>. Pilih tanggal setelahnya atau bulan berikutnya.
                  </p>
                ) : null}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  PIC / Driver
                </label>
                <input
                  type="text"
                  required
                  value={washPic}
                  onChange={(e) => setWashPic(e.target.value)}
                  placeholder="Nama petugas / driver"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            <div className={`grid gap-3 ${washType ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Jenis Pencucian
                </label>
                <select
                  required
                  value={washType}
                  onChange={(e) => handleWashTypeChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {CLEANING_SLOTS.map((sl) => {
                    const lockedRec = washModalLockedSlots.get(sl.key);
                    const lockedDateLabel = lockedRec
                      ? formatDdMmYy((lockedRec.washDate || '').slice(0, 10))
                      : '';
                    return (
                      <option
                        key={sl.key}
                        value={sl.key}
                        disabled={Boolean(lockedRec)}
                      >
                        {formatWashTypeDisplay(sl.key)}
                        {lockedRec ? ` — Sudah Terjadwal (${lockedDateLabel}) · Terkunci` : ''}
                      </option>
                    );
                  })}
                </select>
                {!washType && washModalLockedSlots.size >= CLEANING_SLOTS.length && (
                  <div className="mt-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300 flex items-center gap-1">
                    <Lock className="w-3 h-3 shrink-0" />
                    M1/M2/M3/R bulan ini sudah terisi semua dan autolock. Pilih tanggal bulan berikutnya yang belum terisi.
                  </div>
                )}
                {washModalSelectedSlotLocked && (
                  <div className="mt-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300 flex items-center gap-1">
                    <Lock className="w-3 h-3 shrink-0" />
                    Jenis pencucian {washType} sudah terisi dan dikunci otomatis.
                  </div>
                )}
              </div>
              {washType && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Lokasi Pencucian ({washType === 'R' ? 'Car Wash' : 'Cuci RS'})
                  </label>
                  <input
                    type="text"
                    required
                    value={washLocation}
                    onChange={(e) => setWashLocation(e.target.value)}
                    placeholder={washType === 'R' ? 'Car Wash' : 'Cuci RS'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Catatan
              </label>
              <textarea
                rows={2}
                required
                value={washNotes}
                onChange={(e) => setWashNotes(e.target.value)}
                placeholder=""
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setOpenWashModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!washType || washModalIsAutoLocked || Boolean(washModalDateLockReason) || Boolean(washModalOccupiedByDate)}
                className="btn-fresh px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Simpan Jadwal Pencucian
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: REALISASI PEMBERSIHAN KENDARAAN ==================== */}
      {activeWashRealization && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveWashRealization}
            className="w-full max-w-4xl rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-4 my-auto max-h-[92vh] overflow-y-auto"
          >
            {/* Banner seperti Kartu Pemeriksaan Mobil */}
            <div className="rounded-2xl bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#00A859] text-white px-5 py-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                  Realisasi Pembersihan Kendaraan
                </h2>
                <p className="text-[11px] text-white/85 mt-0.5">
                  {formatWashTypeDisplay(activeWashRealization.washType)}{' '}
                  · Kolom {getCleaningSlotKeyForRecord(activeWashRealization) ?? '-'} · Jadwal{' '}
                  {formatDdMmYy(activeWashRealization.washDate)}
                  {activeWashRealization.location ? ` · ${activeWashRealization.location}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveWashRealization(null)}
                className="p-1.5 rounded-xl text-white/85 hover:bg-white/15 cursor-pointer"
                aria-label="Tutup form pembersihan"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!activeWashRealization.realization &&
              (activeWashRealization.washDate || '').slice(0, 10) < getTodayIso() && (
                <div className="rounded-xl border border-rose-300/90 dark:border-rose-700/70 bg-rose-50/90 dark:bg-rose-950/45 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                  <div>
                    <div className="font-bold">Pengisian Melewati Tanggal Jadwal (Terlewat)</div>
                    <div className="text-[11px] opacity-90">
                      Jadwal ini tetap bisa diisi sekarang, namun akan tercatat sebagai keterlambatan, memunculkan notifikasi di Dashboard Kartu Operasional Kendaraan, dan masuk ke Daftar Temuan Weekly.
                    </div>
                  </div>
                </div>
              )}

            {/* Info kendaraan seperti Kartu Pemeriksaan Mobil */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-white/80 dark:bg-slate-900/55 px-4 py-3 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Nomor Polisi</span>
                  <span className="font-mono text-sm font-extrabold text-slate-900 dark:text-white">
                    {activeWashRealization.plateNumber}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Kategori Unit</span>
                  <span className="text-xs font-bold text-[#0D3B7A] dark:text-sky-300">
                    {isMotorWashRecord(activeWashRealization, vehicles)
                      ? 'Motor Operasional'
                      : /ambulance/i.test(activeWashRealization.vehicleName)
                        ? 'Ambulance Medis'
                        : 'Mobil Operasional'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Jadwal Pembersihan</span>
                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                    {formatDdMmYy(activeWashRealization.washDate)} · {getCleaningSlotKeyForRecord(activeWashRealization) ?? '-'}
                  </span>
                </div>
              </div>
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-white/80 dark:bg-slate-900/55 px-4 py-3 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Jenis / Merek <Lock className="inline w-3 h-3" />
                  </span>
                  <span className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white">
                    {activeWashRealization.vehicleName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Jenis Pencucian</span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {formatWashTypeDisplay(activeWashRealization.washType)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Lokasi Pencucian</span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {activeWashRealization.location || '-'}
                  </span>
                </div>
              </div>
            </div>

            {/* Baris 1: Sisi kiri Kendaraan (terisi), sisi kanan Nama Driver */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kendaraan
                  </label>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0D3B7A] dark:text-sky-300">
                    <Lock className="w-3 h-3" />
                    Terisi Otomatis
                  </span>
                </div>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  value={`${activeWashRealization.plateNumber} — ${activeWashRealization.vehicleName}`}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 cursor-not-allowed select-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nama Driver
                </label>
                <input
                  type="text"
                  required
                  disabled={Boolean(activeWashRealization.realization)}
                  value={realizationDriverName}
                  onChange={(e) => { setRealizationDriverName(e.target.value); setRealizationOfficerName(e.target.value); }}
                  placeholder="Masukkan nama driver"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            {/* Keterangan (Rutin & Mingguan sama) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Keterangan
              </label>
              <textarea
                rows={2}
                disabled={Boolean(activeWashRealization.realization)}
                value={realizationNotes}
                onChange={(e) => setRealizationNotes(e.target.value)}
                placeholder=""
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
              />
            </div>

            {/* Slot Foto Area Pembersihan M1/M2/M3/R: Motor (3+2) vs Mobil/Ambulance (17 slot) */}
            {(() => {
              const isActiveMotor = isMotorWashRecord(activeWashRealization, vehicles);
              const renderPhotoSlotCard = (slot: { key: string; label: string }) => {
                const savedPhoto = realizationPhotos[slot.key];
                const isBusy = compressingSlotKey === slot.key;
                return (
                  <div
                    key={slot.key}
                    className="rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {slot.label}
                      </span>
                      {savedPhoto && (
                        <span className="text-[10px] font-mono font-semibold text-[#00A859] shrink-0">
                          {Math.max(1, Math.round((savedPhoto.sizeBytes || 0) / 1024))} KB
                        </span>
                      )}
                    </div>

                    {savedPhoto && (
                      <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950/90 h-32">
                        <img
                          src={savedPhoto.dataUrl}
                          alt={slot.label}
                          onClick={() =>
                            setRealizationPhotoPreview({ label: slot.label, photo: savedPhoto })
                          }
                          className="w-full h-full object-cover cursor-pointer"
                        />
                        {!Boolean(activeWashRealization.realization) && (
                        <button
                          type="button"
                          onClick={() =>
                            setRealizationPhotos((prev) => {
                              const next = { ...prev };
                              delete next[slot.key];
                              return next;
                            })
                          }
                          title="Hapus foto"
                          className="absolute top-1.5 right-1.5 p-1 rounded-full bg-rose-600 text-white shadow hover:bg-rose-700 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                        )}
                      </div>
                    )}

                    {!Boolean(activeWashRealization.realization) && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setWashCameraSlotKey(slot.key)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D3B7A] hover:bg-[#1D63B8] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        {savedPhoto ? 'Foto Ulang (Kamera)' : 'Ambil Foto (Kamera)'}
                      </button>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        Auto-compress aktif
                      </span>
                    </div>
                    )}
                  </div>
                );
              };

              if (isActiveMotor) {
                return (
                  <div className="space-y-3">
                    {/* Baris Atas Motor: 3 Kolom (Sisi Kiri, Sisi Kanan, Sisi Depan) */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {MOTOR_WASH_TOP_SLOTS.map((slot) => renderPhotoSlotCard(slot))}
                    </div>

                    {/* Baris Bawah Motor: 2 Kolom (Sisi Belakang, Bagasi Jok Motor) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {MOTOR_WASH_BOTTOM_SLOTS.map((slot) => renderPhotoSlotCard(slot))}
                    </div>

                    {/* Nama & Paraf Digital Petugas */}
                    <div className="rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                          Nama Petugas
                        </label>
                        <input
                          type="text"
                          required
                          disabled={Boolean(activeWashRealization.realization)}
                          value={realizationOfficerName}
                          onChange={(e) => setRealizationOfficerName(e.target.value)}
                          placeholder="Masukkan nama petugas pemeriksa"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <SignaturePad
                        label="Paraf Digital Petugas"
                        disabled={Boolean(activeWashRealization.realization)}
                        value={realizationOfficerSignature}
                        onChange={setRealizationOfficerSignature}
                        height={112}
                      />
                    </div>
                  </div>
                );
              }

              return (
                <div className="space-y-3">
                  {WASH_REALIZATION_PAIRED_SLOTS.map((pair, pairIdx) => (
                    <div key={pairIdx} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {pair.map((slot) => renderPhotoSlotCard(slot))}
                    </div>
                  ))}

                  {/* Baris 10: Sisi kiri Area Luar Atap Kendaraan, sisi kanan Nama dan Paraf Digital Petugas */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                    {renderPhotoSlotCard(WASH_ROOF_SLOT)}

                    <div className="rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                          Nama Petugas
                        </label>
                        <input
                          type="text"
                          required
                          disabled={Boolean(activeWashRealization.realization)}
                          value={realizationOfficerName}
                          onChange={(e) => setRealizationOfficerName(e.target.value)}
                          placeholder="Masukkan nama petugas pemeriksa"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>
                      <SignaturePad
                        label="Paraf Digital Petugas"
                        disabled={Boolean(activeWashRealization.realization)}
                        value={realizationOfficerSignature}
                        onChange={setRealizationOfficerSignature}
                        height={112}
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/70 dark:border-slate-800">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Foto terunggah: {Object.keys(realizationPhotos).length} /{' '}
                {isMotorWashRecord(activeWashRealization, vehicles)
                  ? MOTOR_WASH_PHOTO_SLOTS.length
                  : ALL_WASH_PHOTO_SLOTS.length}{' '}
                area · Auto-compress JPEG
              </span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => exportWashRiwayatPdf(activeWashRealization.plateNumber, [activeWashRealization], getWashStatusLabel)} className="px-3.5 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-semibold cursor-pointer">Print PDF</button>
                <button
                  type="button"
                  onClick={() => setActiveWashRealization(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                >
                  {Boolean(activeWashRealization.realization) ? 'Tutup' : 'Batal'}
                </button>
                {!Boolean(activeWashRealization.realization) && (
                <button
                  type="submit"
                  disabled={savingRealization || Boolean(compressingSlotKey)}
                  className="btn-fresh px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingRealization ? 'Menyimpan...' : 'Simpan Pembersihan'}
                </button>
                )}
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL PREVIEW FOTO REALISASI PEMBERSIHAN ==================== */}
      {realizationPhotoPreview && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          onClick={() => setRealizationPhotoPreview(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0B1528] p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                {realizationPhotoPreview.label}
              </h3>
              <button
                type="button"
                onClick={() => setRealizationPhotoPreview(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-slate-950 max-h-[70vh] flex items-center justify-center">
              <img
                src={realizationPhotoPreview.photo.dataUrl}
                alt={realizationPhotoPreview.label}
                className="max-h-[70vh] w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* ==================== CAMERA CAPTURE MODAL REALISASI PENCUCIAN ==================== */}
      <CameraCaptureModal
        open={Boolean(washCameraSlotKey)}
        title={
          washCameraSlotKey === 'documentation'
            ? 'Bukti Dokumentasi'
            : ALL_KNOWN_WASH_PHOTO_SLOTS.find((s) => s.key === washCameraSlotKey)?.label ||
              'Ambil Foto Area Pembersihan'
        }
        subtitle="Foto otomatis dikompresi ke JPEG hemat ruang."
        filePrefix={`cuci_${washCameraSlotKey || 'area'}`}
        maxDimension={900}
        maxBytes={90_000}
        onClose={() => setWashCameraSlotKey(null)}
        onCapture={handleWashCameraCapture}
      />
    </div>
  );
}

type VehicleLicenseCategory = 'pajak' | 'kir' | 'gps';
type VehicleLicenseTabKey = VehicleLicenseCategory | 'sim';

function formatIsoToDdMmYy(iso: string | null | undefined): string {
  if (!iso) return '-';
  const clean = iso.trim().slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}`;
}

function classifyVehicleLicenseCategory(taxType: string): VehicleLicenseCategory {
  const normalized = (taxType || '').toLowerCase();
  if (normalized.includes('gps')) return 'gps';
  if (normalized.includes('kir')) return 'kir';
  return 'pajak';
}

function addMonthsToIsoDate(isoDate: string, monthsToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  if (!match) return '';
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const totalMonths = year * 12 + monthIndex + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const maxDayInTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const clampedDay = Math.min(day, maxDayInTargetMonth);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function computeNextLicenseSchedule(
  dueDate: string,
  category: VehicleLicenseCategory,
  taxType: string,
): { nextDate: string; cycleMonths: number; cycleLabel: string } {
  if (category === 'pajak') {
    const isFiveYear = /5\s*tahun/i.test(taxType);
    const cycleMonths = isFiveYear ? 60 : 12;
    return {
      nextDate: addMonthsToIsoDate(dueDate, cycleMonths),
      cycleMonths,
      cycleLabel: isFiveYear ? '+5 Tahun' : '+1 Tahun',
    };
  }
  return {
    nextDate: addMonthsToIsoDate(dueDate, 6),
    cycleMonths: 6,
    cycleLabel: '+6 Bulan',
  };
}

function normalizePlateKey(plate: string): string {
  return (plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

interface LicenseVehicleOption {
  id: string;
  plateNumber: string;
  vehicleName: string;
  label: string;
}

const KIR_ALLOWED_VEHICLES = [
  { matchPlates: ['B1792SIX'], fallbackId: 'veh-6', plateNumber: 'B 1792 SIX', vehicleName: 'Ambulance Luxio', label: 'B 1792 SIX - Ambulance Luxio' },
  { matchPlates: ['B1794SIX', 'B1794'], fallbackId: 'veh-5', plateNumber: 'B 1794 SIX', vehicleName: 'Ambulance Hiace', label: 'B 1794 - Ambulance Hiace' },
  { matchPlates: ['B7119IE'], fallbackId: 'veh-3', plateNumber: 'B 7119 IE', vehicleName: 'Shuttle Hiace', label: 'B 7119 IE - Shuttle Hiace' },
] as const;

const GPS_ALLOWED_VEHICLES = [
  { matchPlates: ['B1792SIX'], fallbackId: 'veh-6', plateNumber: 'B 1792 SIX', vehicleName: 'Ambulance Luxio', label: 'B 1792 SIX - Ambulance Luxio' },
  { matchPlates: ['B1794SIX', 'B1794'], fallbackId: 'veh-5', plateNumber: 'B 1794 SIX', vehicleName: 'Ambulance Hiace', label: 'B 1794 - Ambulance Hiace' },
] as const;

const PAJAK_TYPE_OPTIONS = ['Pajak Tahunan STNK', 'Pajak 5 Tahunan Kendaraan'] as const;

const LOCKED_LICENSE_TYPES: Record<'kir' | 'gps', string> = {
  kir: 'Uji KIR Berkala',
  gps: 'Perpanjangan Langganan GPS',
};

const VEHICLE_LICENSE_TAB_META: Record<
  VehicleLicenseCategory,
  { label: string; buttonLabel: string; emptyText: string; exportFile: string; exportTitle: string }
> = {
  pajak: {
    label: 'Pajak',
    buttonLabel: 'Tambah Jadwal Pajak',
    emptyText: 'Belum ada jadwal Pajak kendaraan tercatat.',
    exportFile: 'Laporan-Pajak-Kendaraan',
    exportTitle: 'Laporan Pajak Kendaraan Operasional',
  },
  kir: {
    label: 'Uji KIR',
    buttonLabel: 'Tambah Jadwal Uji KIR',
    emptyText: 'Belum ada jadwal Uji KIR kendaraan tercatat.',
    exportFile: 'Laporan-Uji-KIR-Kendaraan',
    exportTitle: 'Laporan Uji KIR Kendaraan Operasional',
  },
  gps: {
    label: 'GPS',
    buttonLabel: 'Tambah Jadwal GPS',
    emptyText: 'Belum ada jadwal perizinan / langganan GPS kendaraan tercatat.',
    exportFile: 'Laporan-GPS-Kendaraan',
    exportTitle: 'Laporan Perizinan & Langganan GPS Kendaraan Operasional',
  },
};

export function VehicleTaxModule({
  token,
  roleCode,
  permissions,
  userName,
  initialTab,
  onChecklistChanged,
}: MaintTaxProps) {
  const [records, setRecords] = useState<VehicleTaxRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [simCount, setSimCount] = useState(0);
  const [simCreateTrigger, setSimCreateTrigger] = useState(0);
  const [activeTab, setActiveTab] = useState<VehicleLicenseTabKey>(initialTab ?? 'pajak');
  const [open, setOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Lunas' | 'Belum Bayar'>('ALL');
  const [exportScope, setExportScope] = useState<'ALL' | 'YEAR'>('ALL');
  const [exportYear, setExportYear] = useState<string>(() => String(new Date().getFullYear()));

  const [payTarget, setPayTarget] = useState<VehicleTaxRecord | null>(null);
  const [payAmountDigits, setPayAmountDigits] = useState('');
  const [payAttachments, setPayAttachments] = useState<CompressedEvidenceFile[]>([]);
  const [payCameraOpen, setPayCameraOpen] = useState(false);
  const [payCompressing, setPayCompressing] = useState(false);
  const [payModalError, setPayModalError] = useState<string | null>(null);
  const [payPreview, setPayPreview] = useState<{
    url: string;
    fileName: string;
    mimeType: string;
    isObjectUrl: boolean;
  } | null>(null);
  const payGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const payPdfInputRef = useRef<HTMLInputElement | null>(null);

  const [error, setError] = useState<string | null>(null);

  const [vehicleId, setVehicleId] = useState('');
  const [taxType, setTaxType] = useState<string>(PAJAK_TYPE_OPTIONS[0]);
  const [dueDate, setDueDate] = useState(() => getTodayIso());
  const [pic, setPic] = useState(userName ?? '');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    setStatusFilter('ALL');
  }, [activeTab]);

  const canCreate = hasModulePermission(roleCode, permissions, 'vehicle-tax', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'vehicle-tax', 'edit');
  const canCreateSim =
    hasModulePermission(roleCode, permissions, 'driver-sim', 'create') || canCreate;

  const activeCategory: VehicleLicenseCategory =
    activeTab === 'sim' ? 'pajak' : activeTab;

  const modalVehicleOptions = useMemo<LicenseVehicleOption[]>(() => {
    const resolveAllowed = (
      allowedList: ReadonlyArray<{
        matchPlates: readonly string[];
        fallbackId: string;
        plateNumber: string;
        vehicleName: string;
        label: string;
      }>,
    ): LicenseVehicleOption[] =>
      allowedList.map((item) => {
        const matched = vehicles.find((v) =>
          item.matchPlates.includes(normalizePlateKey(v.plateNumber)),
        );
        return {
          id: matched?.id ?? item.fallbackId,
          plateNumber: matched?.plateNumber ?? item.plateNumber,
          vehicleName: matched?.name ?? item.vehicleName,
          label: item.label,
        };
      });

    if (activeCategory === 'kir') {
      return resolveAllowed(KIR_ALLOWED_VEHICLES);
    }
    if (activeCategory === 'gps') {
      return resolveAllowed(GPS_ALLOWED_VEHICLES);
    }
    return vehicles.map((v) => ({
      id: v.id,
      plateNumber: v.plateNumber,
      vehicleName: v.name,
      label: `${v.plateNumber} — ${v.name}`,
    }));
  }, [activeCategory, vehicles]);

  const nextSchedulePreview = useMemo(
    () => computeNextLicenseSchedule(dueDate, activeCategory, taxType),
    [dueDate, activeCategory, taxType],
  );

  const pajakRecords = useMemo(
    () => records.filter((r) => classifyVehicleLicenseCategory(r.taxType) === 'pajak'),
    [records],
  );
  const kirRecords = useMemo(
    () => records.filter((r) => classifyVehicleLicenseCategory(r.taxType) === 'kir'),
    [records],
  );
  const gpsRecords = useMemo(
    () => records.filter((r) => classifyVehicleLicenseCategory(r.taxType) === 'gps'),
    [records],
  );
  const activeRecords = useMemo(() => {
    const base =
      activeCategory === 'pajak' ? pajakRecords : activeCategory === 'kir' ? kirRecords : gpsRecords;
    if (statusFilter === 'Lunas') return base.filter((r) => r.paymentStatus === 'Lunas');
    if (statusFilter === 'Belum Bayar') return base.filter((r) => r.paymentStatus !== 'Lunas');
    return base;
  }, [activeCategory, pajakRecords, kirRecords, gpsRecords, statusFilter]);

  const availableExportYears = useMemo(() => {
    const base =
      activeCategory === 'pajak' ? pajakRecords : activeCategory === 'kir' ? kirRecords : gpsRecords;
    const years = new Set<string>([String(new Date().getFullYear())]);
    for (const r of base) {
      const y1 = (r.dueDate || '').slice(0, 4);
      const y2 = (r.paymentDate || '').slice(0, 4);
      if (/^\d{4}$/.test(y1)) years.add(y1);
      if (/^\d{4}$/.test(y2)) years.add(y2);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [activeCategory, pajakRecords, kirRecords, gpsRecords]);

  const activeMeta = VEHICLE_LICENSE_TAB_META[activeCategory];

  const load = useCallback(async () => {
    try {
      const [tRes, fRes, simRes] = await Promise.all([
        erpApi.getVehicleTax(token),
        erpApi.getFleet(token),
        erpApi.getDriverSims(token),
      ]);
      setRecords(tRes.records);
      setVehicles(fRes.vehicles);
      setSimCount(simRes.records.length);
      if (fRes.vehicles[0]) {
        setVehicleId((prev) => prev || fRes.vehicles[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat perizinan kendaraan.');
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const handleDeleteTax = async (id: string) => {
    setError(null);
    try {
      await erpApi.deleteVehicleTax(token, id);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus data perizinan kendaraan.');
    }
  };

  const openCreateModal = () => {
    const firstVeh = modalVehicleOptions[0];
    setVehicleId(firstVeh?.id ?? '');
    if (activeCategory === 'kir') {
      setTaxType(LOCKED_LICENSE_TYPES.kir);
    } else if (activeCategory === 'gps') {
      setTaxType(LOCKED_LICENSE_TYPES.gps);
    } else {
      setTaxType(PAJAK_TYPE_OPTIONS[0]);
    }
    setDueDate(getTodayIso());
    setNotes('');
    setError(null);
    setOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const selectedOption = modalVehicleOptions.find((v) => v.id === vehicleId) ?? modalVehicleOptions[0];
      const finalTaxType =
        activeCategory === 'kir'
          ? LOCKED_LICENSE_TYPES.kir
          : activeCategory === 'gps'
          ? LOCKED_LICENSE_TYPES.gps
          : taxType;
      const nextCalc = computeNextLicenseSchedule(dueDate, activeCategory, finalTaxType);
      await erpApi.createVehicleTax(token, {
        vehicleId: selectedOption?.id ?? vehicleId,
        plateNumber: selectedOption?.plateNumber ?? '',
        vehicleName: selectedOption?.vehicleName ?? '',
        taxType: finalTaxType,
        dueDate,
        nextDueDate: nextCalc.nextDate,
        amount: 0,
        pic,
        notes,
      });
      setOpen(false);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal menambah jadwal ${activeMeta.label}.`);
    }
  };

  const openPayModal = (rec: VehicleTaxRecord) => {
    setPayTarget(rec);
    setPayAmountDigits(rec.amount > 0 ? String(Math.round(rec.amount)) : '');
    setPayAttachments(
      (rec.paymentEvidenceAttachments ?? []).map((att) => ({
        fileName: att.fileName,
        mimeType: att.mimeType,
        dataUrl: att.dataUrl,
        compression: att.compression ?? 'raw',
        originalBytes: att.originalBytes ?? 0,
        compressedBytes: att.compressedBytes ?? 0,
      })),
    );
    setPayModalError(null);
  };

  const handlePayCameraCapture = (photo: CompressedCameraPhoto) => {
    setPayAttachments((prev) => [
      ...prev,
      {
        fileName: photo.fileName,
        mimeType: photo.mimeType,
        dataUrl: photo.dataUrl,
        compression: 'jpeg',
        originalBytes: photo.sizeBytes,
        compressedBytes: photo.sizeBytes,
      },
    ]);
    setPayCameraOpen(false);
  };

  const handlePayFilesSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setPayCompressing(true);
    setPayModalError(null);
    try {
      const nextList: CompressedEvidenceFile[] = [];
      for (const file of Array.from(files)) {
        const compressed = await compressServiceEvidenceFile(file, 'bukti_pelunasan');
        nextList.push(compressed);
      }
      setPayAttachments((prev) => [...prev, ...nextList]);
    } catch (err) {
      setPayModalError(err instanceof Error ? err.message : 'Gagal memproses file bukti pelunasan.');
    } finally {
      setPayCompressing(false);
      if (payGalleryInputRef.current) payGalleryInputRef.current.value = '';
      if (payPdfInputRef.current) payPdfInputRef.current.value = '';
    }
  };

  const handleOpenTaxAttachment = async (att: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
    compression?: 'gzip' | 'jpeg' | 'raw';
  }) => {
    try {
      const mimeType = att.mimeType || 'application/pdf';
      const resolved = await resolveEvidenceBlobUrl(att.dataUrl, att.compression, mimeType);
      setPayPreview({
        url: resolved,
        fileName: att.fileName || 'Bukti_Pelunasan',
        mimeType,
        isObjectUrl: resolved.startsWith('blob:'),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka dokumen bukti pelunasan.');
    }
  };

  const closePayPreview = () => {
    if (payPreview?.isObjectUrl) {
      URL.revokeObjectURL(payPreview.url);
    }
    setPayPreview(null);
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setError(null);
    setPayModalError(null);
    const parsedAmount = Number(payAmountDigits.replace(/\D/g, '')) || 0;
    if (parsedAmount <= 0) {
      setPayModalError('Masukkan nominal pembayaran terlebih dahulu.');
      return;
    }
    if (payAttachments.length === 0) {
      setPayModalError('Lampirkan minimal 1 bukti pelunasan (Foto Kamera/Galeri atau PDF).');
      return;
    }
    try {
      const targetCategory = classifyVehicleLicenseCategory(payTarget.taxType);
      const nextCalc = computeNextLicenseSchedule(payTarget.dueDate, targetCategory, payTarget.taxType);
      const targetNextDueDate = payTarget.nextDueDate || nextCalc.nextDate;
      const evidenceSummary = payAttachments.map((a) => a.fileName).join(', ');

      await erpApi.updateVehicleTax(token, payTarget.id, {
        amount: parsedAmount,
        paymentStatus: 'Lunas',
        paymentDate: getTodayIso(),
        paymentEvidence: evidenceSummary,
        paymentEvidenceAttachments: payAttachments,
        nextDueDate: targetNextDueDate,
      });

      // Automatically generate the next recurring schedule (+1 tahun / +5 tahun / +6 bulan) if not already scheduled
      if (targetNextDueDate) {
        const alreadyScheduled = records.some(
          (r) =>
            r.id !== payTarget.id &&
            r.vehicleId === payTarget.vehicleId &&
            r.taxType === payTarget.taxType &&
            r.dueDate === targetNextDueDate,
        );
        if (!alreadyScheduled) {
          const followingCalc = computeNextLicenseSchedule(targetNextDueDate, targetCategory, payTarget.taxType);
          await erpApi.createVehicleTax(token, {
            vehicleId: payTarget.vehicleId,
            vehicleCode: payTarget.vehicleCode,
            vehicleName: payTarget.vehicleName,
            plateNumber: payTarget.plateNumber,
            taxType: payTarget.taxType,
            dueDate: targetNextDueDate,
            nextDueDate: followingCalc.nextDate,
            amount: 0,
            pic: payTarget.pic,
            notes: `Jadwal otomatis lanjutan (${nextCalc.cycleLabel})`,
          });
        }
      }

      setPayTarget(null);
      setPayAmountDigits('');
      setPayAttachments([]);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setPayModalError(err instanceof Error ? err.message : 'Gagal mencatat pelunasan perizinan kendaraan.');
    }
  };

  const refDate = new Date();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B2C5F] dark:text-white">
            Perizinan Kendaraan (Pajak, Uji KIR, GPS &amp; SIM Driver)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Pemantauan STNK/PKB, Uji KIR, perizinan/langganan GPS kendaraan, serta masa berlaku SIM Driver (+5 tahun, notifikasi perpanjangan H-90).
          </p>
        </div>
        <div className="flex items-center gap-2">
          {activeTab === 'sim' ? (
            canCreateSim && (
              <button
                type="button"
                onClick={() => setSimCreateTrigger((n) => n + 1)}
                className="btn-ocean inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Data SIM Driver
              </button>
            )
          ) : (
            canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="btn-ocean inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                {activeMeta.buttonLabel}
              </button>
            )
          )}
        </div>
      </div>

      {/* Pilihan Menu Perizinan Kendaraan: Pajak | Uji KIR | GPS | SIM Driver */}
      <div className="glass-sunken p-1.5 rounded-2xl inline-flex flex-wrap gap-1.5 border border-white/80 dark:border-slate-700/60">
        <button
          type="button"
          onClick={() => setActiveTab('pajak')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'pajak'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Pajak ({pajakRecords.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('kir')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'kir'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          Uji KIR ({kirRecords.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('gps')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'gps'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          GPS ({gpsRecords.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sim')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'sim'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          SIM Driver ({simCount})
        </button>
      </div>

      {activeTab === 'sim' ? (
        <DriverSimModule
          token={token}
          roleCode={roleCode}
          permissions={permissions}
          userName={userName}
          embedded
          openCreateTrigger={simCreateTrigger}
          onRecordsCountChange={setSimCount}
          onChecklistChanged={onChecklistChanged}
        />
      ) : (
        <>
          {error && (
            <div className="p-3 rounded-xl glass-raised border border-red-300/80 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500">Pajak Aktif (PKB / STNK)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#0077B6] mt-1">
                {pajakRecords.filter((r) => r.paymentStatus !== 'Lunas').length}
              </div>
            </div>
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500">Uji KIR Aktif</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 mt-1">
                {kirRecords.filter((r) => r.paymentStatus !== 'Lunas').length}
              </div>
            </div>
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500">GPS Aktif</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-indigo-600 mt-1">
                {gpsRecords.filter((r) => r.paymentStatus !== 'Lunas').length}
              </div>
            </div>
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500">Sudah Lunas (Semua)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#00A859] mt-1">
                {records.filter((r) => r.paymentStatus === 'Lunas').length}
              </div>
            </div>
          </div>

          <div className="glass-raised rounded-2xl overflow-hidden">
            {/* Toolbar Riwayat + Export Excel (Semua / Pertahun) */}
            <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white/50 dark:bg-slate-900/40">
              <div className="text-xs font-bold text-[#0B2C5F] dark:text-white">
                Riwayat {activeMeta.label} ({activeRecords.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Periode export ${activeMeta.label}`}
                  value={exportScope}
                  onChange={(e) => setExportScope(e.target.value as 'ALL' | 'YEAR')}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                >
                  <option value="ALL">Export: Semua</option>
                  <option value="YEAR">Export: Pertahun</option>
                </select>
                {exportScope === 'YEAR' && (
                  <select
                    aria-label={`Pilih tahun export ${activeMeta.label}`}
                    value={exportYear}
                    onChange={(e) => setExportYear(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-semibold"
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
                  onClick={() => {
                    const rowsToExport =
                      exportScope === 'YEAR'
                        ? activeRecords.filter(
                            (r) =>
                              (r.dueDate || '').startsWith(exportYear) ||
                              (r.paymentDate || '').startsWith(exportYear),
                          )
                        : activeRecords;
                    exportRowsToExcel(
                      exportScope === 'YEAR'
                        ? `${activeMeta.exportFile}-${exportYear}`
                        : activeMeta.exportFile,
                      activeMeta.exportTitle,
                      [
                        'Plat Nomor',
                        'Nama Kendaraan',
                        'Kategori',
                        'Jenis Perizinan',
                        'Jatuh Tempo',
                        'Jadwal Berikutnya',
                        'Nominal',
                        'Status Bayar',
                        'Bukti',
                        'PIC',
                      ],
                      rowsToExport.map((r) => {
                        const nextInfo = computeNextLicenseSchedule(r.dueDate, activeCategory, r.taxType);
                        return {
                          'Plat Nomor': r.plateNumber,
                          'Nama Kendaraan': r.vehicleName,
                          Kategori: activeMeta.label,
                          'Jenis Perizinan': r.taxType,
                          'Jatuh Tempo': formatIsoToDdMmYy(r.dueDate),
                          'Jadwal Berikutnya': formatIsoToDdMmYy(r.nextDueDate || nextInfo.nextDate),
                          Nominal: r.amount || 0,
                          'Status Bayar': r.paymentStatus,
                          Bukti: r.paymentEvidence || '-',
                          PIC: r.pic,
                        };
                      }),
                      {
                        periodLabel: exportScope === 'YEAR' ? `Tahun ${exportYear}` : 'Semua Riwayat',
                        generatedBy: userName,
                      },
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Excel
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Kendaraan &amp; Plat</th>
                    <th className="px-4 py-3 font-semibold">Jenis {activeMeta.label}</th>
                    <th className="px-4 py-3 font-semibold">Jatuh Tempo</th>
                    <th className="px-4 py-3 font-semibold">Jadwal Berikutnya</th>
                    <th className="px-4 py-3 font-semibold">Pengingat</th>
                    <th className="px-4 py-3 font-semibold">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>Status &amp; Bukti</span>
                        <select
                          aria-label={`Filter status bukti ${activeMeta.label}`}
                          value={statusFilter}
                          onChange={(e) =>
                            setStatusFilter(e.target.value as 'ALL' | 'Lunas' | 'Belum Bayar')
                          }
                          className="px-2 py-0.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium"
                        >
                          <option value="ALL">Semua</option>
                          <option value="Lunas">Lunas</option>
                          <option value="Belum Bayar">Belum Bayar</option>
                        </select>
                      </div>
                    </th>
                    <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                        {activeMeta.emptyText}
                      </td>
                    </tr>
                  ) : (
                    activeRecords.map((r) => {
                      const rem = classifyTaxReminder(r.dueDate, r.paymentStatus, refDate);
                      const nextCalc = computeNextLicenseSchedule(r.dueDate, activeCategory, r.taxType);
                      const nextDate = r.nextDueDate || nextCalc.nextDate;
                      const attachments = r.paymentEvidenceAttachments ?? [];
                      return (
                        <tr key={r.id}>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{r.plateNumber}</div>
                            <div className="text-[11px] text-slate-500">{r.vehicleName}</div>
                          </td>
                          <td className="px-4 py-3">{r.taxType}</td>
                          <td className="px-4 py-3 font-mono tabular-nums">{formatIsoToDdMmYy(r.dueDate)}</td>
                          <td className="px-4 py-3">
                            <div className="font-mono tabular-nums font-semibold text-[#0B2C5F] dark:text-sky-300">
                              {formatIsoToDdMmYy(nextDate)}
                            </div>
                            <div className="text-[11px] text-slate-500">Siklus {nextCalc.cycleLabel}</div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                rem.tier === 'Overdue'
                                  ? 'bg-red-50 text-red-700'
                                  : rem.tier === '7 Hari' || rem.tier === '14 Hari'
                                  ? 'bg-amber-50 text-amber-700'
                                  : rem.tier === 'Lunas'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-blue-50 text-blue-700'
                              }`}
                            >
                              {rem.tier}
                            </span>
                          </td>
                          <td className="px-4 py-3 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  r.paymentStatus === 'Lunas'
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                                }`}
                              >
                                {r.paymentStatus}
                              </span>
                              {r.amount > 0 && (
                                <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                                  {formatIdr(r.amount)}
                                </span>
                              )}
                            </div>
                            {attachments.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {attachments.map((att, idx) => (
                                  <button
                                    key={`${att.fileName}-${idx}`}
                                    type="button"
                                    onClick={() => handleOpenTaxAttachment(att)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/40 text-[#0B2C5F] dark:text-sky-300 text-[10px] font-semibold hover:bg-sky-100 cursor-pointer"
                                  >
                                    <Eye className="w-2.5 h-2.5" />
                                    <span className="max-w-[120px] truncate">{att.fileName}</span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              r.paymentEvidence && (
                                <div className="text-[11px] text-slate-500 font-mono">{r.paymentEvidence}</div>
                              )
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canEdit && r.paymentStatus !== 'Lunas' && (
                                <button
                                  type="button"
                                  onClick={() => openPayModal(r)}
                                  className="btn-ocean px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  Catat Pelunasan
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTax(r.id)}
                                  title="Hapus data"
                                  aria-label={`Hapus ${r.taxType} ${r.plateNumber}`}
                                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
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
          </div>
        </>
      )}

      {open && activeTab !== 'sim' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-sm rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">{activeMeta.buttonLabel}</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Kendaraan</label>
              <select
                required
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {modalVehicleOptions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-[11px] font-semibold">Jenis {activeMeta.label}</label>
                {activeCategory !== 'pajak' && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0077B6] dark:text-sky-300">
                    <Lock className="w-2.5 h-2.5" />
                    Auto Lock
                  </span>
                )}
              </div>
              {activeCategory === 'pajak' ? (
                <select
                  required
                  value={taxType}
                  onChange={(e) => setTaxType(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {PAJAK_TYPE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  readOnly
                  aria-readonly="true"
                  value={activeCategory === 'kir' ? LOCKED_LICENSE_TYPES.kir : LOCKED_LICENSE_TYPES.gps}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-semibold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed"
                />
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Jatuh Tempo</label>
              <MayapadaDatePicker
                required
                value={dueDate}
                onChange={(val) => setDueDate(val)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              />
            </div>
            {nextSchedulePreview.nextDate && (
              <div className="rounded-xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/70 px-3 py-2 text-xs flex items-center justify-between gap-2">
                <span className="font-semibold text-[#0B2C5F] dark:text-sky-200">
                  Jadwal Berikutnya ({nextSchedulePreview.cycleLabel})
                </span>
                <span className="font-mono tabular-nums font-bold text-[#0077B6] dark:text-sky-300">
                  {formatIsoToDdMmYy(nextSchedulePreview.nextDate)}
                </span>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold mb-1">PIC</label>
                <input
                  type="text"
                  required
                  value={pic}
                  onChange={(e) => setPic(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Catatan</label>
                <input
                  type="text"
                  required
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Catatan..."
                  className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
              <button type="submit" className="btn-ocean px-3.5 py-1.5 rounded-xl text-xs font-semibold">
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {payTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handlePaySubmit}
            className="w-full max-w-md rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3 my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                Pelunasan {payTarget.plateNumber}
                {payTarget.vehicleName ? ` (${payTarget.vehicleName})` : ''}
              </h2>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {payModalError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                {payModalError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Nominal (Rp)</label>
              <input
                type="text"
                inputMode="numeric"
                required
                value={
                  payAmountDigits
                    ? `Rp ${Number(payAmountDigits).toLocaleString('id-ID')}`
                    : ''
                }
                onChange={(e) => setPayAmountDigits(e.target.value.replace(/\D/g, ''))}
                placeholder="Rp 0"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-semibold"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold">Bukti Pelunasan</label>
                <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Foto / PDF · Auto-Compress
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPayCameraOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A] cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Ambil Foto Kamera
                </button>
                <button
                  type="button"
                  disabled={payCompressing}
                  onClick={() => payGalleryInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {payCompressing ? 'Mengompresi...' : 'Pilih dari Galeri'}
                </button>
                <button
                  type="button"
                  disabled={payCompressing}
                  onClick={() => payPdfInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#1D63B8]/50 bg-[#1D63B8]/5 hover:bg-[#1D63B8]/10 text-[#0D3B7A] dark:text-sky-300 text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Tambah File PDF
                </button>
              </div>

              <input
                ref={payGalleryInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => handlePayFilesSelect(e.target.files)}
                className="hidden"
              />
              <input
                ref={payPdfInputRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                onChange={(e) => handlePayFilesSelect(e.target.files)}
                className="hidden"
              />

              {payAttachments.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {payAttachments.map((att, idx) => (
                    <div
                      key={`${att.fileName}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300/80 dark:border-emerald-700/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenTaxAttachment(att)}
                        className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                      >
                        <FileText className="w-4 h-4 text-[#00A859] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {att.fileName}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {Math.max(1, Math.round(att.compressedBytes / 1024))} KB (
                            {att.compression === 'gzip'
                              ? 'PDF Terkompresi'
                              : att.compression === 'jpeg'
                                ? 'Foto Terkompresi'
                                : 'Tersimpan'}
                            )
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPayAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1 rounded-lg text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/50 shrink-0 cursor-pointer"
                        title="Hapus lampiran"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button type="submit" className="btn-fresh px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer">
                Tandai Lunas
              </button>
            </div>
          </form>
        </div>
      )}

      {payPreview && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          onClick={closePayPreview}
        >
          <div
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#0B1528] p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white truncate">
                {payPreview.fileName}
              </h3>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={payPreview.url}
                  download={payPreview.fileName}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0D3B7A] text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh
                </a>
                <button
                  type="button"
                  onClick={closePayPreview}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-900 max-h-[75vh] flex items-center justify-center">
              {payPreview.mimeType === 'application/pdf' ? (
                <iframe
                  src={payPreview.url}
                  title={payPreview.fileName}
                  className="w-full h-[70vh] border-0"
                />
              ) : (
                <img
                  src={payPreview.url}
                  alt={payPreview.fileName}
                  className="max-h-[72vh] w-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}

      <CameraCaptureModal
        open={payCameraOpen}
        title="Foto Bukti Pelunasan"
        subtitle="Ambil foto bukti pembayaran / STNK / KIR / GPS (auto-compress JPEG)."
        filePrefix="bukti_pelunasan"
        onClose={() => setPayCameraOpen(false)}
        onCapture={handlePayCameraCapture}
      />
    </div>
  );
}
