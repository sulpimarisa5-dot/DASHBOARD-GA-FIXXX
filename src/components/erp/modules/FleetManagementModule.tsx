import {
  AlertTriangle,
  BarChart3,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Download,
  Droplets,
  Eye,
  ImagePlus,
  Lock,
  Plus,
  Radio,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  DashboardFleetDailyChecklistSummary,
  DepartmentRecord,
  ErpMenuId,
  ErpRoleCode,
  FleetFindingItem,
  MortuaryDocumentationPhoto,
  RolePermissionEntry,
  SelectedChecklistVehicle,
  VehicleCardUsageRecord,
  VehicleRecord,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import {
  deleteVehicleCardUsageRecord,
  saveVehicleCardUsageRecord,
  sortVehicleCardUsageRecords,
  subscribeVehicleCardUsageRecords,
} from '../../../utils/fleetFirestoreSync';
import {
  formatIdr,
  formatShortIdr,
  getCurrentTransportationShift,
  hasModulePermission,
} from '../../../utils/erpLogic';
import { exportRowsToExcel, exportRowsToPdf } from '../../../utils/exportUtils';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../../utils/imageCompress';
import { exportVehicleCardUsageExcel } from '../../../utils/vehicleUsageExcel';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { DriverManPowerPanel } from '../DriverManPowerPanel';
import { TransportationChecklistMonitorCard } from '../TransportationChecklistMonitorCard';
import { VehicleLogPanel } from '../VehicleLogPanel';

interface FleetManagementModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  departments: DepartmentRecord[];
  fleetDailyStatus?: DashboardFleetDailyChecklistSummary;
  fleetFindings?: { daily: FleetFindingItem[]; weekly: FleetFindingItem[]; periodik: FleetFindingItem[] };
  selectedShift?: 'P' | 'S' | 'M';
  onSelectShift?: (shift: 'P' | 'S' | 'M') => void;
  sectionMode?: 'checklist' | 'usage' | 'log' | 'findings' | 'manpower';
  onSelectVehicle?: (vehicle: SelectedChecklistVehicle) => void;
  onNavigate?: (menu: ErpMenuId) => void;
  onChecklistChanged?: () => void | Promise<void>;
}

interface PresetVehicleCard {
  plateNumber: string;
  electronicCard: string;
  rfidCard: string;
  vehicleName: string;
}

const PRESET_VEHICLE_CARDS: PresetVehicleCard[] = [
  { plateNumber: 'B 7119 IE', electronicCard: '0145014700028225', rfidCard: 'D2CBF932', vehicleName: 'TOYOTA HIACE' },
  { plateNumber: 'B 1362 CJC', electronicCard: '0145014700028241', rfidCard: 'D2B65222', vehicleName: 'TOYOTA FORTUNER' },
  { plateNumber: 'B 2683 SRB', electronicCard: '0145200310202439', rfidCard: 'D2CB4BC2', vehicleName: 'AVANZA' },
  { plateNumber: 'B 4374 SKW', electronicCard: '0145014700028258', rfidCard: 'D2B6D482', vehicleName: 'YAMAHA MIO' },
  { plateNumber: 'B 2898 SRA', electronicCard: '0145014700010538', rfidCard: 'D2E8C262', vehicleName: 'AVANZA' },
  { plateNumber: 'B 4368 SPT', electronicCard: '0145014700010512', rfidCard: 'D2D96502', vehicleName: 'HONDA BEAT' },
  { plateNumber: 'B 1792 SIX', electronicCard: '0145014700028233', rfidCard: 'D2D08F82', vehicleName: 'AMBULANCE LUXIO' },
  { plateNumber: 'B 1794 SIX', electronicCard: '0145014700035519', rfidCard: 'D2D5C212', vehicleName: 'AMBULANCE HIACE' },
  { plateNumber: 'Kurir', electronicCard: '0145014700035501', rfidCard: '', vehicleName: 'Kurir' },
];

const PURPOSE_OPTIONS: Record<'Mobil' | 'Ambulance' | 'Motor', string[]> = {
  Mobil: [
    'Standby RS',
    'Operasional Lab',
    'Operasional Farmasi',
    'Pengantaran Marketing/Visit',
    'Pengantaran Event',
    'Pengantaran Management',
    'Pengantaran Pasien',
    'Penjemputan Pasien',
    'Lainnya',
  ],
  Ambulance: [
    'Standby RS',
    'Operasional Lab',
    'Operasional Farmasi',
    'Pengantaran Pasien',
    'Penjemputan Pasien',
    'Lainnya',
  ],
  Motor: ['Standby RS', 'Operasional Lab', 'Operasional Farmasi', 'Lainnya'],
};

function vehicleCategoryOf(name: string): 'Mobil' | 'Ambulance' | 'Motor' {
  const n = (name || '').toUpperCase();
  if (n.includes('AMBULANCE') || n.includes('AMBULANS')) return 'Ambulance';
  if (/(MIO|BEAT|VARIO|MOTOR|NMAX|PCX|SCOOPY|SUPRA|REVO)/.test(n)) return 'Motor';
  return 'Mobil';
}

const RFID_FUEL_TYPE_OPTIONS = [
  'Pertamax',
  'Pertalite',
  'Pertamina Dex',
  'Pertamax Turbo',
] as const;

function formatCurrencyInputValue(rawNumericString: string): string {
  const num = Number(rawNumericString) || 0;
  return num > 0 ? formatIdr(num) : '';
}

function parseCurrencyInputDigits(input: string): string {
  const digits = input.replace(/\D/g, '');
  return digits.replace(/^0+(?=\d)/, '');
}

function normalizePlate(plate: string): string {
  return (plate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
}

function findPresetCardByPlate(plateNumber: string): PresetVehicleCard | undefined {
  const norm = normalizePlate(plateNumber);
  return PRESET_VEHICLE_CARDS.find((p) => normalizePlate(p.plateNumber) === norm);
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getUsageSpendAmount(r: VehicleCardUsageRecord): number {
  if (r.tollEntries && r.tollEntries.length > 0) {
    const tollSum = r.tollEntries.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0);
    if (tollSum > 0) return tollSum;
  }
  if (typeof r.fuelCost === 'number' && r.fuelCost > 0) {
    return r.fuelCost;
  }
  const initial = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
  if (initial > r.balanceAfter) return initial - r.balanceAfter;
  return r.amount;
}

export function FleetManagementModule({
  token,
  roleCode,
  permissions,
  userName,
  fleetDailyStatus,
  fleetFindings,
  selectedShift,
  onSelectShift,
  sectionMode = 'checklist',
  onSelectVehicle,
  onNavigate,
  onChecklistChanged,
}: FleetManagementModuleProps) {
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [cardRecords, setCardRecords] = useState<VehicleCardUsageRecord[]>([]);
  const [cardTab, setCardTab] = useState<'RFID' | 'Elektronik'>('RFID');
  const [cardVehicleFilter, setCardVehicleFilter] = useState<string>('ALL');
  const [riwayatMonthKey, setRiwayatMonthKey] = useState<string>(() => getTodayIso().slice(0, 7));
  const [localShift, setLocalShift] = useState<'P' | 'S' | 'M'>(() => getCurrentTransportationShift());
  const activeMonitorShift = selectedShift ?? localShift;
  const handleSelectMonitorShift = (shift: 'P' | 'S' | 'M') => {
    setLocalShift(shift);
    onSelectShift?.(shift);
  };
  const [error, setError] = useState<string | null>(null);

  // Modal Tambah Pemakaian Kartu (RFID / Elektronik)
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [cVehicleId, setCVehicleId] = useState('');
  const [cCardNumber, setCCardNumber] = useState('');
  const [cDriver, setCDriver] = useState('');
  const [cUser, setCUser] = useState('');
  const [cDate, setCDate] = useState(() => getTodayIso());
  const [cLocation, setCLocation] = useState('');
  const [cTollEntries, setCTollEntries] = useState<Array<{ location: string; amount: string; kind?: string }>>([
    { location: '', amount: '' },
  ]);
  const [cPurpose, setCPurpose] = useState('');
  const [cPurposeNote, setCPurposeNote] = useState('');
  const [cTujuan, setCTujuan] = useState('');
  const [cFuelLiters, setCFuelLiters] = useState('0');
  const [cFuelCost, setCFuelCost] = useState('0');
  const [cFuelType, setCFuelType] = useState<string>(RFID_FUEL_TYPE_OPTIONS[0]);
  const [cInitialBalance, setCInitialBalance] = useState('0');
  const [cBalanceAfter, setCBalanceAfter] = useState('0');
  const [cPortal, setCPortal] = useState('');
  const [cNotes, setCNotes] = useState('');
  const [cKeterangan, setCKeterangan] = useState('');
  const [usageSaveAttempted, setUsageSaveAttempted] = useState(false);
  const [topUpSaveAttempted, setTopUpSaveAttempted] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [cEvidencePhotos, setCEvidencePhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  // Modal Catat Pengisian Kartu (RFID / Elektronik)
  const [topUpModalOpen, setTopUpModalOpen] = useState(false);
  const [tVehicleId, setTVehicleId] = useState('');
  const [tCardNumber, setTCardNumber] = useState('');
  const [tDate, setTDate] = useState(() => getTodayIso());
  const [tInitialBalance, setTInitialBalance] = useState('0');
  const [tTopUpAmount, setTTopUpAmount] = useState('');
  const [tNotes, setTNotes] = useState('');
  const [tEvidencePhotos, setTEvidencePhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [cameraTarget, setCameraTarget] = useState<'usage' | 'topup'>('usage');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [galleryViewerPhotos, setGalleryViewerPhotos] = useState<MortuaryDocumentationPhoto[] | null>(null);


  // Analitik Penggunaan Kendaraan Filters
  const [fltVeh, setFltVeh] = useState('ALL');
  const [fltDriver, setFltDriver] = useState('ALL');
  const [fltCardType, setFltCardType] = useState<'ALL' | 'RFID' | 'Elektronik'>('ALL');
  const [fltDateFrom, setFltDateFrom] = useState('');
  const [fltDateTo, setFltDateTo] = useState('');
  const [costPeriodMode, setCostPeriodMode] = useState<
    'Perkendaraan' | 'Perhari' | 'Perminggu' | 'Perbulan' | 'Pertahun'
  >('Perhari');

  // Periode Export Excel Rekap Pemakaian Kartu (RFID & Elektronik)
  const [usageExportFrom, setUsageExportFrom] = useState('');
  const [usageExportTo, setUsageExportTo] = useState('');

  const canCreate = hasModulePermission(roleCode, permissions, 'fleet', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'fleet', 'edit');
  const canDelete = hasModulePermission(roleCode, permissions, 'fleet', 'delete');

  // Build ordered vehicle dropdown options ensuring all 6 preset vehicles from the card table are always listed first
  const cardVehicleOptions = useMemo(() => {
    const usedIds = new Set<string>();
    const options: Array<{
      id: string;
      plateNumber: string;
      displayName: string;
      driver: string;
      preset?: PresetVehicleCard;
    }> = [];

    for (const preset of PRESET_VEHICLE_CARDS) {
      const match = vehicles.find((v) => normalizePlate(v.plateNumber) === normalizePlate(preset.plateNumber));
      const id = match?.id ?? `preset-${normalizePlate(preset.plateNumber)}`;
      if (match) usedIds.add(match.id);
      options.push({
        id,
        plateNumber: preset.plateNumber,
        displayName: preset.vehicleName,
        driver: match?.driver ?? '',
        preset,
      });
    }

    for (const v of vehicles) {
      if (usedIds.has(v.id)) continue;
      options.push({
        id: v.id,
        plateNumber: v.plateNumber,
        displayName: v.name,
        driver: v.driver,
        preset: findPresetCardByPlate(v.plateNumber),
      });
    }

    return options;
  }, [vehicles]);

  // Plat "Kurir" hanya untuk Kartu Elektronik: disembunyikan pada Catat
  // Pemakaian Kartu RFID dan sub menu Log Kendaraan.
  const visibleCardVehicleOptions =
    cardTab === 'RFID'
      ? cardVehicleOptions.filter((o) => o.plateNumber !== 'Kurir')
      : cardVehicleOptions;

  const selectedVehicleOption = useMemo(
    () => cardVehicleOptions.find((o) => o.id === cVehicleId),
    [cardVehicleOptions, cVehicleId],
  );

  const isCardNumberLocked = Boolean(selectedVehicleOption?.preset);

  const loadVehicles = useCallback(async () => {
    try {
      const fleetRes = await erpApi.getFleet(token);
      setVehicles(fleetRes.vehicles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data armada.');
    }
  }, [token]);

  useEffect(() => {
    void loadVehicles();
  }, [loadVehicles]);

  // Firestore onSnapshot sebagai satu-satunya sumber data Rekap Pemakaian Kendaraan (RFID & Elektronik)
  useEffect(() => {
    const unsubscribe = subscribeVehicleCardUsageRecords(
      (records) => {
        setCardRecords(records);
      },
      (msg) => setError(msg),
    );
    return unsubscribe;
  }, []);

  const isNewerUsageRecord = (a: VehicleCardUsageRecord, b: VehicleCardUsageRecord): boolean => {
    const dCmp = (a.usageDate || '').trim().localeCompare((b.usageDate || '').trim());
    if (dCmp !== 0) return dCmp > 0;
    const msA = Number(a.createdAtMs ?? a.updatedAtMs ?? 0);
    const msB = Number(b.createdAtMs ?? b.updatedAtMs ?? 0);
    if (msA !== msB) return msA > msB;
    return (a.recordCode || a.id || '').localeCompare(b.recordCode || b.id || '') > 0;
  };

  const resolveCardNumberForOption = (
    opt: { preset?: PresetVehicleCard } | undefined,
    tab: 'RFID' | 'Elektronik',
  ): string => {
    if (!opt?.preset) return '';
    return tab === 'RFID' ? opt.preset.rfidCard : opt.preset.electronicCard;
  };

  // Kartu RFID memakai 1 saldo bersama untuk semua kendaraan & nomor kartu:
  // saldo akhir transaksi RFID terakhir (top up/pemakaian kendaraan mana pun).
  const rfidPoolBalance = (): number => {
    let latest: VehicleCardUsageRecord | undefined;
    for (const r of cardRecords) {
      if (r.cardType !== 'RFID') continue;
      if (!latest || isNewerUsageRecord(r, latest)) {
        latest = r;
      }
    }
    return latest ? latest.balanceAfter || 0 : 0;
  };

  // Sisa saldo terakhir untuk tab kartu aktif (saldo akhir transaksi terakhir).
  const latestBalanceForPlate = (plateNumber: string): number => {
    if (cardTab === 'RFID') return rfidPoolBalance();
    let latest: VehicleCardUsageRecord | undefined;
    for (const r of cardRecords) {
      if (
        r.cardType !== cardTab ||
        normalizePlate(r.plateNumber) !== normalizePlate(plateNumber)
      ) {
        continue;
      }
      if (!latest || isNewerUsageRecord(r, latest)) {
        latest = r;
      }
    }
    return latest ? latest.balanceAfter || 0 : 0;
  };

  const openCardForm = () => {
    setError(null);
    const filteredOpt =
      cardVehicleFilter !== 'ALL'
        ? visibleCardVehicleOptions.find(
            (o) => normalizePlate(o.plateNumber) === normalizePlate(cardVehicleFilter),
          )
        : undefined;
    const defaultOpt = filteredOpt ?? visibleCardVehicleOptions[0];
    if (defaultOpt) {
      setCVehicleId(defaultOpt.id);
      setCDriver('');
      setCCardNumber(resolveCardNumberForOption(defaultOpt, cardTab));
      // Saldo Awal terisi otomatis dari Sisa Saldo kendaraan tersebut.
      setCInitialBalance(String(latestBalanceForPlate(defaultOpt.plateNumber)));
    } else {
      setCVehicleId('');
      setCDriver('');
      setCCardNumber('');
      setCInitialBalance('0');
    }
    setCUser('');
    setCDate(getTodayIso());
    setCLocation('');
    setCTollEntries([{ location: '', amount: '' }]);
    setCPurpose('');
    setCTujuan('');
    setCPurposeNote('');
    setCFuelLiters('');
    setCFuelCost('0');
    setCFuelType(RFID_FUEL_TYPE_OPTIONS[0]);
    setCBalanceAfter('0');
    setCPortal('');
    setCNotes('');
    setCKeterangan('');
    setCEvidencePhotos([]);
    setCardModalOpen(true);
  };

  const handleCardVehicleChange = (vid: string) => {
    setCVehicleId(vid);
    const opt = cardVehicleOptions.find((x) => x.id === vid);
    setCDriver('');
    if (opt?.preset) {
      setCCardNumber(resolveCardNumberForOption(opt, cardTab));
    } else {
      setCCardNumber('');
    }
    if (opt) {
      setCInitialBalance(String(latestBalanceForPlate(opt.plateNumber)));
    }
  };

  const electronicTotalUsed = useMemo(
    () => cTollEntries.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
    [cTollEntries],
  );
  // Jumlah foto bukti mengikuti jumlah inputan Gerbang Tol/Parkir yang terisi:
  // 1 lokasi = maksimal 1 foto, 2 lokasi = maksimal 2 foto, dan seterusnya.
  const filledTollEntryCount = cTollEntries.filter(
    (x) => x.kind && x.location.trim() && (Number(x.amount) || 0) > 0,
  ).length;
  const maxEvidencePhotos = cardTab === 'Elektronik' ? Math.max(1, filledTollEntryCount) : Infinity;

  const rfidEndBalance = useMemo(() => {
    const initVal = Number(cInitialBalance) || 0;
    const fuelCostVal = Number(cFuelCost) || 0;
    return Math.max(0, initVal - fuelCostVal);
  }, [cInitialBalance, cFuelCost]);

  const electronicEndBalance = useMemo(() => {
    const initVal = Number(cInitialBalance) || 0;
    return Math.max(0, initVal - electronicTotalUsed);
  }, [cInitialBalance, electronicTotalUsed]);

  useEffect(() => {
    if (!cardModalOpen) return;
    if (cardTab === 'RFID') {
      setCBalanceAfter(String(rfidEndBalance));
    } else {
      setCBalanceAfter(String(electronicEndBalance));
    }
  }, [cardModalOpen, cardTab, rfidEndBalance, electronicEndBalance]);

  const handleAddTollRow = () => {
    setCTollEntries((prev) => [...prev, { location: '', amount: '' }]);
  };

  const handleChangeTollLocation = (index: number, value: string) => {
    setCTollEntries((prev) =>
      prev.map((item, i) => (i === index ? { ...item, location: value } : item)),
    );
  };

  const handleChangeTollKind = (index: number, kind: string) => {
    setCTollEntries((prev) =>
      prev.map((item, i) => (i === index ? { ...item, kind } : item)),
    );
  };

  const handleChangeTollAmount = (index: number, value: string) => {
    // Terpakai (Rp) tidak bisa diinput melebihi Saldo Awal (Saldo Akhir >= 0).
    const saldoAwal = Number(cInitialBalance) || 0;
    const otherTotal = cTollEntries.reduce(
      (sum, item, i) => (i === index ? sum : sum + (Number(item.amount) || 0)),
      0,
    );
    if (otherTotal + (Number(value) || 0) > saldoAwal) return;
    setCTollEntries((prev) =>
      prev.map((item, i) => (i === index ? { ...item, amount: value } : item)),
    );
  };

  const handleRemoveTollRow = (index: number) => {
    setCTollEntries((prev) => {
      const next =
        prev.length <= 1 ? [{ location: '', amount: '' }] : prev.filter((_, i) => i !== index);
      const filled = next.filter(
        (x) => x.kind && x.location.trim() && (Number(x.amount) || 0) > 0,
      ).length;
      setCEvidencePhotos((photos) => photos.slice(0, Math.max(1, filled)));
      return next;
    });
  };

  const handleCameraCapture = (photo: CompressedCameraPhoto) => {
    if (cameraTarget === 'topup') {
      setTEvidencePhotos((prev) => [
        ...prev,
        {
          dataUrl: photo.dataUrl,
          fileName: photo.fileName,
          sizeBytes: photo.sizeBytes,
        },
      ]);
      setCameraOpen(false);
      return;
    }
    setCEvidencePhotos((prev) =>
      prev.length >= maxEvidencePhotos
        ? prev
        : [
            ...prev,
            {
              dataUrl: photo.dataUrl,
              fileName: photo.fileName,
              sizeBytes: photo.sizeBytes,
            },
          ],
    );
    setCameraOpen(false);
  };

  const handleTopUpGalleryUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      for (const file of Array.from(files)) {
        const compressed = await compressImageFileToJpeg(file, 'bukti_topup_kartu');
        setTEvidencePhotos((prev) => [
          ...prev,
          { dataUrl: compressed.dataUrl, fileName: compressed.fileName, sizeBytes: compressed.sizeBytes },
        ]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah foto dari galeri.');
    }
  };

  const getMissingUsageFields = (): string[] => {
    const missing: string[] = [];
    if (!cVehicleId) missing.push('Kendaraan');
    if (!cCardNumber.trim()) missing.push('Nomor Kartu');
    if (!cDriver.trim()) missing.push('Driver');
    if (!cUser.trim()) missing.push('User');
    if (!cDate) missing.push('Tanggal');
    if (!cPortal.trim()) missing.push('Portal');
    if (!cPurpose) missing.push('Keperluan');
    if (!cTujuan.trim()) missing.push('Tujuan');
    if (cardTab === 'RFID') {
      if (!cFuelType) missing.push('Jenis BBM');
      if (!((Number(String(cFuelLiters).replace(',', '.')) || 0) > 0)) missing.push('BBM (L)');
      if (!((Number(cFuelCost) || 0) > 0)) missing.push('BBM (Rp)');
    } else if (
      cTollEntries.length === 0 ||
      cTollEntries.some((x) => !x.kind || !x.location.trim() || !((Number(x.amount) || 0) > 0))
    ) {
      missing.push('Lokasi Gerbang Tol/Parkir dan Terpakai (Rp)');
    }
    if (cEvidencePhotos.length === 0) missing.push('Foto Bukti Dokumentasi');
    if (cardTab === 'Elektronik' && cEvidencePhotos.length < filledTollEntryCount)
      missing.push(`Foto Bukti Dokumentasi (${filledTollEntryCount} foto sesuai jumlah Gerbang Tol/Parkir)`);
    return missing;
  };
  const getMissingTopUpFields = (): string[] => {
    const missing: string[] = [];
    if (cardTab === 'Elektronik') {
      if (!tVehicleId) missing.push('Kendaraan');
      if (!tCardNumber.trim()) missing.push('Nomor Kartu');
    }
    if (!tDate) missing.push('Tanggal');
    if (!((Number(tTopUpAmount) || 0) > 0)) missing.push('Nominal Top Up');
    if (tEvidencePhotos.length === 0) missing.push('Foto Bukti Dokumentasi');
    return missing;
  };
  // Kolom belum lengkap berwarna merah setelah klik Simpan.
  const invalidFormClass =
    '[&_input:placeholder-shown]:!border-rose-500 [&_input:placeholder-shown]:ring-2 [&_input:placeholder-shown]:ring-rose-300 [&_textarea:placeholder-shown:not([data-optional])]:!border-rose-500 [&_textarea:placeholder-shown:not([data-optional])]:ring-2 [&_textarea:placeholder-shown:not([data-optional])]:ring-rose-300 [&_select:invalid]:!border-rose-500 [&_select:invalid]:ring-2 [&_select:invalid]:ring-rose-300';

  const handleSaveCardUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const missingUsage = getMissingUsageFields();
    if (missingUsage.length > 0) {
      setUsageSaveAttempted(true);
      return;
    }
    if (cPurpose === 'Lainnya' && !cPurposeNote.trim()) {
      setError('Keterangan Keperluan Lainnya wajib diisi.');
      return;
    }
    if (cardTab === 'RFID' && (Number(cFuelCost) || 0) > (Number(cInitialBalance) || 0)) {
      setError('BBM (Rp) tidak boleh lebih besar dari Saldo Awal (Rp).');
      return;
    }
    if (cardTab === 'Elektronik' && electronicTotalUsed > (Number(cInitialBalance) || 0)) {
      setError('Total Terpakai (Rp) tidak boleh melebihi Saldo Awal (Rp).');
      return;
    }
    const initialBal = Number(cInitialBalance) || 0;
    const endBal = Number(cBalanceAfter) || 0;
    const fuelCostNum = cardTab === 'RFID' ? Number(cFuelCost) || 0 : 0;
    const normalizedTollEntries =
      cardTab === 'Elektronik'
        ? cTollEntries
            .map((x) => ({
              location: x.kind ? `${x.kind}: ${x.location.trim()}` : x.location.trim(),
              amount: Number(x.amount) || 0,
            }))
            .filter((x) => x.location || x.amount > 0)
        : [];
    const usedCost =
      cardTab === 'Elektronik'
        ? electronicTotalUsed > 0
          ? electronicTotalUsed
          : initialBal > endBal
            ? initialBal - endBal
            : initialBal
        : fuelCostNum > 0
          ? fuelCostNum
          : initialBal > endBal
            ? initialBal - endBal
            : initialBal;

    const cleanLocations =
      cardTab === 'Elektronik'
        ? normalizedTollEntries.map((x) => x.location).filter(Boolean)
        : cLocation.trim()
          ? [cLocation.trim()]
          : [];
    const locationString = cleanLocations.join(' • ');

    const prevSnapshot = cardRecords;
    const nowMs = Date.now();
    const matchedVeh = vehicles.find((v) => v.id === cVehicleId);
    const newRecord: VehicleCardUsageRecord = {
      id: `vcu-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      recordCode: `CRD-${String(cardRecords.length + 1).padStart(3, '0')}`,
      cardType: cardTab,
      cardNumber: cCardNumber.trim(),
      vehicleId: cVehicleId,
      vehicleCode: matchedVeh?.vehicleCode ?? '',
      vehicleName: selectedVehicleOption?.displayName ?? matchedVeh?.name ?? '',
      plateNumber: selectedVehicleOption?.plateNumber ?? matchedVeh?.plateNumber ?? '',
      driver: cDriver.trim(),
      user: cUser.trim(),
      usageDate: cDate,
      location: locationString,
      locations: cleanLocations,
      purpose: `${cPurpose === 'Lainnya' ? `Lainnya: ${cPurposeNote.trim()}` : cPurpose} — Tujuan: ${cTujuan.trim()}`,
      fuelLiters:
        cardTab === 'RFID'
          ? Math.max(0, Number(cFuelLiters.trim().replace(',', '.')) || 0)
          : 0,
      fuelCost: fuelCostNum > 0 ? fuelCostNum : undefined,
      fuelType: cardTab === 'RFID' ? cFuelType : undefined,
      amount: usedCost,
      initialBalance: initialBal,
      balanceAfter: endBal,
      tollEntries: normalizedTollEntries.length > 0 ? normalizedTollEntries : undefined,
      portal: cPortal.trim(),
      status: 'Selesai',
      notes: [cKeterangan.trim(), cNotes.trim()].filter(Boolean).join(' • '),
      evidencePhotos: cEvidencePhotos,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    // Optimistic UI: langsung mengubah KPI, riwayat, analitik, Export Excel & Export PDF
    const cleanDate = (cDate || '').trim().slice(0, 10);
    const normalizedRecord: VehicleCardUsageRecord = {
      ...newRecord,
      usageDate: cleanDate || newRecord.usageDate,
    };
    setCardRecords((prev) =>
      sortVehicleCardUsageRecords([
        normalizedRecord,
        ...prev.filter((r) => r.id !== normalizedRecord.id),
      ]),
    );
    setCardVehicleFilter('ALL');
    if (cleanDate) {
      setRiwayatMonthKey(cleanDate.slice(0, 7));
      if (usageExportFrom && cleanDate < usageExportFrom) setUsageExportFrom('');
      if (usageExportTo && cleanDate > usageExportTo) setUsageExportTo('');
    }
    setCardModalOpen(false);
    setUsageSaveAttempted(false);

    try {
      await saveVehicleCardUsageRecord(normalizedRecord, 'vehicle-card-usage-create');
      await onChecklistChanged?.();
    } catch (err) {
      setCardRecords(prevSnapshot);
      setError(err instanceof Error ? err.message : 'Gagal menyimpan rekap pemakaian kartu.');
    }
  };

  const handleDeleteCardUsage = async (id: string) => {
    setError(null);
    const prevSnapshot = cardRecords;
    // Optimistic UI: langsung terhapus dari KPI, riwayat, analitik, Export Excel & Export PDF
    setCardRecords((prev) => prev.filter((r) => r.id !== id));
    try {
      await deleteVehicleCardUsageRecord(id, 'vehicle-card-usage-delete');
      await onChecklistChanged?.();
    } catch (err) {
      setCardRecords(prevSnapshot);
      setError(err instanceof Error ? err.message : 'Gagal menghapus catatan pemakaian kartu.');
    }
  };

  const openTopUpForm = () => {
    setError(null);
    if (cardTab === 'RFID') {
      // Top Up RFID: 1 saldo untuk semua kendaraan & nomor kartu RFID.
      setTVehicleId('');
      setTCardNumber('');
      setTInitialBalance(String(rfidPoolBalance()));
      setTDate(getTodayIso());
      setTTopUpAmount('');
      setTNotes('');
      setTEvidencePhotos([]);
      setTopUpModalOpen(true);
      return;
    }
    const filteredOpt =
      cardVehicleFilter !== 'ALL'
        ? cardVehicleOptions.find(
            (o) => normalizePlate(o.plateNumber) === normalizePlate(cardVehicleFilter),
          )
        : undefined;
    const defaultOpt = filteredOpt ?? cardVehicleOptions[0];
    if (defaultOpt) {
      setTVehicleId(defaultOpt.id);
      setTCardNumber(resolveCardNumberForOption(defaultOpt, cardTab));
      setTInitialBalance(String(latestBalanceForPlate(defaultOpt.plateNumber)));
    } else {
      setTVehicleId('');
      setTCardNumber('');
      setTInitialBalance('0');
    }
    setTDate(getTodayIso());
    setTTopUpAmount('');
    setTNotes('');
    setTEvidencePhotos([]);
    setTopUpModalOpen(true);
  };

  const handleTopUpVehicleChange = (vid: string) => {
    setTVehicleId(vid);
    const opt = cardVehicleOptions.find((x) => x.id === vid);
    setTCardNumber(opt?.preset ? resolveCardNumberForOption(opt, cardTab) : '');
    if (opt) setTInitialBalance(String(latestBalanceForPlate(opt.plateNumber)));
  };

  const topUpEndBalance = (Number(tInitialBalance) || 0) + (Number(tTopUpAmount) || 0);

  const handleSaveTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const topUpNum = Number(tTopUpAmount) || 0;
    const missingTopUp = getMissingTopUpFields();
    if (missingTopUp.length > 0) {
      setTopUpSaveAttempted(true);
      return;
    }
    if (tEvidencePhotos.length === 0) {
      setError('Bukti Dokumentasi wajib diisi. Upload foto terlebih dahulu sebelum menyimpan.');
      return;
    }
    const opt = cardVehicleOptions.find((x) => x.id === tVehicleId);
    const isRfidPool = cardTab === 'RFID';
    const prevSnapshot = cardRecords;
    const nowMs = Date.now();
    const matchedVeh = vehicles.find((v) => v.id === tVehicleId);
    const newRecord: VehicleCardUsageRecord = {
      id: `vcu-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      recordCode: `CRD-${String(cardRecords.length + 1).padStart(3, '0')}`,
      cardType: cardTab,
      cardNumber: isRfidPool ? 'Semua Kartu RFID' : tCardNumber.trim(),
      vehicleId: isRfidPool ? '' : tVehicleId,
      vehicleCode: isRfidPool ? '' : (matchedVeh?.vehicleCode ?? ''),
      vehicleName: isRfidPool ? 'Semua Kendaraan' : (opt?.displayName ?? matchedVeh?.name ?? ''),
      plateNumber: isRfidPool ? 'SEMUA KENDARAAN' : (opt?.plateNumber ?? matchedVeh?.plateNumber ?? ''),
      driver: 'GA',
      user: '',
      usageDate: tDate,
      location: '',
      locations: [],
      purpose: `Top Up Kartu ${cardTab}`,
      fuelLiters: 0,
      amount: 0,
      initialBalance: Number(tInitialBalance) || 0,
      topUp: topUpNum,
      balanceAfter: topUpEndBalance,
      portal: '',
      status: 'Selesai',
      notes: tNotes.trim(),
      evidencePhotos: tEvidencePhotos,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    // Optimistic UI: saldo, KPI, riwayat, Export Excel & Export PDF langsung berubah
    const cleanTopUpDate = (tDate || '').trim().slice(0, 10);
    const normalizedTopUp: VehicleCardUsageRecord = {
      ...newRecord,
      usageDate: cleanTopUpDate || newRecord.usageDate,
    };
    setCardRecords((prev) =>
      sortVehicleCardUsageRecords([
        normalizedTopUp,
        ...prev.filter((r) => r.id !== normalizedTopUp.id),
      ]),
    );
    setCardVehicleFilter('ALL');
    if (cleanTopUpDate) {
      setRiwayatMonthKey(cleanTopUpDate.slice(0, 7));
      if (usageExportFrom && cleanTopUpDate < usageExportFrom) setUsageExportFrom('');
      if (usageExportTo && cleanTopUpDate > usageExportTo) setUsageExportTo('');
    }
    setTopUpModalOpen(false);
    setTopUpSaveAttempted(false);

    try {
      await saveVehicleCardUsageRecord(normalizedTopUp, 'vehicle-card-topup-create');
      await onChecklistChanged?.();
    } catch (err) {
      setCardRecords(prevSnapshot);
      setError(err instanceof Error ? err.message : 'Gagal menyimpan top up kartu.');
    }
  };

  const rfidRecords = useMemo(() => cardRecords.filter((r) => r.cardType === 'RFID'), [cardRecords]);
  const electronicRecords = useMemo(() => cardRecords.filter((r) => r.cardType === 'Elektronik'), [cardRecords]);
  const allActiveCardRecords = cardTab === 'RFID' ? rfidRecords : electronicRecords;
  // Highlight & daftar menampilkan per kendaraan sesuai dropdown kendaraan.
  const activeCardRecords =
    cardVehicleFilter === 'ALL'
      ? allActiveCardRecords
      : allActiveCardRecords.filter(
          (r) => normalizePlate(r.plateNumber) === normalizePlate(cardVehicleFilter),
        );

  // Riwayat yang ditampilkan: data tanggal 1-akhir bulan berjalan
  // (angka tanggal mengikuti keseluruhan 1 bulan Januari-Desember).
  const displayCardRecords = activeCardRecords.filter((r) => {
    const clean = (r.usageDate || '').trim();
    return !clean || clean.slice(0, 7) === riwayatMonthKey;
  });

  const activeTabSpendTotal = activeCardRecords.reduce(
    (s, r) => s + getUsageSpendAmount(r),
    0,
  );
  const activeTabFuel = activeCardRecords.reduce((s, r) => s + r.fuelLiters, 0);
  // Sisa Saldo: saldo akhir transaksi terakhir per kendaraan
  // (untuk Semua Kendaraan dijumlahkan dari sisa saldo tiap kendaraan).
  const activeTabRemainingBalance = (() => {
    if (cardTab === 'RFID') return rfidPoolBalance();
    const latestByPlate = new Map<string, VehicleCardUsageRecord>();
    for (const r of activeCardRecords) {
      const key = normalizePlate(r.plateNumber);
      const prev = latestByPlate.get(key);
      if (!prev || isNewerUsageRecord(r, prev)) {
        latestByPlate.set(key, r);
      }
    }
    return Array.from(latestByPlate.values()).reduce((s, r) => s + (r.balanceAfter || 0), 0);
  })();

  const availableUsageYears = useMemo(() => {
    const years = new Set<string>([getTodayIso().slice(0, 4)]);
    for (const r of cardRecords) {
      const y = (r.usageDate || '').slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [cardRecords]);

  // Analitik Penggunaan Kendaraan (dari seluruh rekap Kartu RFID & Elektronik)
  const filteredAnalyticsRecords = useMemo(() => {
    return cardRecords.filter((r) => {
      if (r.cardType !== cardTab) return false;
      const d = (r.usageDate || '').slice(0, 10);
      if (fltDateFrom && d && d < fltDateFrom) return false;
      if (fltDateTo && d && d > fltDateTo) return false;
      return true;
    });
  }, [cardRecords, cardTab, fltDateFrom, fltDateTo]);

  const getWeekBucket = (isoDate: string): { key: string; label: string } => {
    const clean = (isoDate || '').slice(0, 10);
    const parsed = new Date(`${clean}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return { key: clean || 'unknown', label: clean || '-' };
    const day = parsed.getDay();
    const diffToMon = (day + 6) % 7;
    const monday = new Date(parsed);
    monday.setDate(parsed.getDate() - diffToMon);
    const key = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
    const label = `Mg ${String(monday.getDate()).padStart(2, '0')}/${String(monday.getMonth() + 1).padStart(2, '0')}`;
    return { key, label };
  };

  const formatShortDayLabel = (isoDate: string): string => {
    const m = (isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return isoDate || '-';
    return `${m[3]}/${m[2]}`;
  };

  const formatMonthShortLabel = (ym: string): string => {
    const m = (ym || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return ym || '-';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return `${months[Math.max(0, Math.min(11, Number(m[2]) - 1))]} ${m[1].slice(2)}`;
  };

  const costChartData = useMemo(() => {
    const map = new Map<
      string,
      {
        sortKey: string;
        label: string;
        fullLabel: string;
        elektronik: number;
        rfid: number;
        txCount: number;
      }
    >();

    const todayIso = getTodayIso();
    for (const r of filteredAnalyticsRecords) {
      const spend = getUsageSpendAmount(r);
      const iso = (r.usageDate || todayIso).slice(0, 10);
      // Periode memilih rentang berjalan; diagram batang selalu per plat kendaraan.
      const inPeriod =
        costPeriodMode === 'Perhari'
          ? iso === todayIso
          : costPeriodMode === 'Perminggu'
            ? getWeekBucket(iso).key === getWeekBucket(todayIso).key
            : costPeriodMode === 'Perbulan'
              ? iso.slice(0, 7) === todayIso.slice(0, 7)
              : costPeriodMode === 'Pertahun'
                ? iso.slice(0, 4) === todayIso.slice(0, 4)
                : true;
      if (!inPeriod) continue;
      const sortKey = r.plateNumber || r.vehicleName || r.vehicleId;
      const label = r.plateNumber || '-';
      const fullLabel = `${r.plateNumber} — ${r.vehicleName} · ${costPeriodMode}`;
      const isRfid = r.cardType === 'RFID';
      const prev = map.get(sortKey);
      if (prev) {
        if (isRfid) prev.rfid += spend; else prev.elektronik += spend;
        prev.txCount += 1;
      } else {
        map.set(sortKey, { sortKey, label, fullLabel, elektronik: isRfid ? 0 : spend, rfid: isRfid ? spend : 0, txCount: 1 });
      }
    }

    const list = Array.from(map.values());
    list.sort((a, b) => b.elektronik + b.rfid - (a.elektronik + a.rfid));
    return list;
  }, [filteredAnalyticsRecords, costPeriodMode]);

  const analyticsTotalCost = filteredAnalyticsRecords.reduce((s, r) => s + getUsageSpendAmount(r), 0);
  const analyticsTotalFuel = filteredAnalyticsRecords.reduce((s, r) => s + r.fuelLiters, 0);
  const driverFilterOptions = useMemo(
    () => Array.from(new Set(cardRecords.map((r) => r.driver).filter(Boolean))),
    [cardRecords],
  );

  const purposeOptions =
    PURPOSE_OPTIONS[vehicleCategoryOf(selectedVehicleOption?.displayName ?? '')];
  const purposeField = (
    <>
      <div>
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
          Keperluan
        </label>
        <select
          required
          value={cPurpose}
          onChange={(e) => setCPurpose(e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#0D3B7A] dark:text-slate-100"
        >
          <option value="">Pilih Keperluan</option>
          {purposeOptions.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
        {cPurpose === 'Lainnya' && (
          <input
            type="text"
            required
            value={cPurposeNote}
            onChange={(e) => setCPurposeNote(e.target.value)}
            placeholder="Keterangan (wajib diisi)"
            className="mt-2 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
          />
        )}
      </div>
      {cPurpose && (
      <div>
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
          Tujuan
        </label>
        <input
          type="text"
          required
          value={cTujuan}
          onChange={(e) => setCTujuan(e.target.value)}
          placeholder=""
          className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
        />
      </div>
      )}
    </>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B2C5F] dark:text-white">
            {sectionMode === 'usage'
              ? 'Rekap Pemakaian Kendaraan'
              : sectionMode === 'log'
                ? 'Log Kendaraan'
                : sectionMode === 'findings'
                  ? 'Temuan'
                  : sectionMode === 'manpower'
                    ? 'Man Power'
                    : `Ceklist Kendaraan Operasional (${vehicles.length} Unit)`}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {sectionMode === 'usage'
              ? 'Rekapitulasi pemakaian Kartu RFID, Kartu Elektronik (E-Toll / Parkir), serta analitik penggunaan kendaraan operasional.'
              : sectionMode === 'log'
                ? 'Pencatatan keluar-masuk kendaraan operasional, kilometer perjalanan, dokumentasi foto, dan paraf digital.'
                : sectionMode === 'findings'
                  ? 'Daily: temuan pekerjaan harian/per shift. Weekly: temuan pekerjaan mingguan. Periodik: temuan pekerjaan bulanan. Berlaku untuk seluruh pekerjaan pada menu Driver & Transport.'
                  : sectionMode === 'manpower'
                    ? 'Pengelolaan Jadwal Dinas dan Sertifikasi Wajib driver & operasional transportasi.'
                    : 'Pemantauan ceklis operasional 3 shift armada Mayapada Hospital Kuningan — klik kendaraan untuk membuka Kartu Pemeriksaan.'}
          </p>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl glass-raised border-red-300/80 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* ==================== MODE 1: CEKLIST KENDARAAN OPERASIONAL ==================== */}
      {sectionMode === 'checklist' && (
        <TransportationChecklistMonitorCard
          variant="driver-transport"
          fleetDaily={fleetDailyStatus}
          selectedShift={activeMonitorShift}
          onSelectShift={handleSelectMonitorShift}
          onSelectVehicle={(veh) => {
            if (onSelectVehicle) {
              onSelectVehicle(veh);
            } else if (onNavigate) {
              onNavigate('dashboard-operational-checklist');
            }
          }}
          onOpenChecklist={() => {
            if (onNavigate) {
              onNavigate('dashboard-operational-checklist');
            }
          }}
        />
      )}

      {/* ==================== MODE 3: LOG KENDARAAN ==================== */}
      {sectionMode === 'log' && (
        <VehicleLogPanel vehicles={cardVehicleOptions.filter((o) => o.plateNumber !== 'Kurir')} userName={userName} />
      )}

      {/* ==================== MODE 4: TEMUAN (DAILY & WEEKLY) ==================== */}
      {sectionMode === 'findings' && (
        <FleetFindingsSection
          dailyFindings={fleetFindings?.daily ?? []}
          weeklyFindings={fleetFindings?.weekly ?? []}
          periodikFindings={fleetFindings?.periodik ?? []}
          canDelete={canDelete}
          onNavigate={onNavigate}
        />
      )}

      {/* ==================== MODE 5: MAN POWER ==================== */}
      {sectionMode === 'manpower' && (
        <DriverManPowerPanel
          userName={userName}
          canCreate={canCreate}
          canEdit={canEdit}
          canDelete={canDelete}
        />
      )}

      {/* ==================== MODE 2: REKAP PEMAKAIAN KENDARAAN ==================== */}
      {sectionMode === 'usage' && (
        <div className="space-y-6">
          {/* Tab Pemakaian Kartu RFID / Elektronik di atas sebelah kiri */}
            <div className="glass-sunken p-1.5 rounded-2xl inline-flex flex-wrap gap-1.5 border border-white/80 dark:border-slate-700/60">
              <button
                type="button"
                onClick={() => {
                  setCardTab('RFID');
                  if (normalizePlate(cardVehicleFilter) === 'KURIR') {
                    setCardVehicleFilter('ALL');
                  }
                }}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  cardTab === 'RFID'
                    ? 'btn-ocean shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                Pemakaian Kartu RFID
              </button>
              <button
                type="button"
                onClick={() => setCardTab('Elektronik')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  cardTab === 'Elektronik'
                    ? 'btn-ocean shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                Pemakaian Kartu Elektronik
              </button>
            </div>

          {/* Baris aksi: Top Up (kiri), Catat Pemakaian (kanan), dropdown Kendaraan */}
          <div className="flex flex-wrap items-center gap-2">
            {canCreate && (
              <button
                type="button"
                onClick={openTopUpForm}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00A859] hover:bg-[#008A49] text-white text-xs font-semibold shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                {cardTab === 'RFID' ? 'Top Up Kartu RFID' : 'Top Up Kartu Elektronik'}
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={openCardForm}
                className="btn-ocean inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                {cardTab === 'RFID' ? 'Catat Pemakaian Kartu RFID' : 'Catat Pemakaian Kartu Elektronik'}
              </button>
            )}
            <select
              aria-label="Pilih kendaraan"
              value={cardVehicleFilter}
              onChange={(e) => setCardVehicleFilter(e.target.value)}
              className="ml-auto px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs font-semibold text-[#0B2C5F] dark:text-slate-100"
            >
              <option value="ALL">Semua Kendaraan</option>
              {visibleCardVehicleOptions.map((opt) => (
                <option key={opt.id} value={opt.plateNumber}>
                  {opt.plateNumber === opt.displayName ? opt.plateNumber : `${opt.plateNumber} — ${opt.displayName}`}
                </option>
              ))}
            </select>
          </div>

          {/* Ringkasan KPI untuk Sub-Sub-Menu Kartu Aktif (per kendaraan) */}
          <div className={`grid grid-cols-1 gap-3 ${cardTab === 'RFID' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Sisa Saldo</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {formatIdr(activeTabRemainingBalance)}
              </div>
            </div>
            {cardTab === 'RFID' && (
              <div className="glass-raised rounded-2xl p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Total Pemakaian BBM (RFID)
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#0077B6] dark:text-sky-400 mt-1">
                  {activeTabFuel.toLocaleString('id-ID')} L
                </div>
              </div>
            )}
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {cardTab === 'RFID' ? 'Total Pemakaian BBM (Rp)' : 'Total Pemakaian Kartu Elektronik'}
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#00A859] mt-1">
                {formatIdr(activeTabSpendTotal)}
              </div>
            </div>
          </div>

          {/* Export di atas riwayat */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900">
                <Calendar className="w-3.5 h-3.5 text-[#1D63B8] dark:text-sky-400 shrink-0" />
                <input
                  type="date"
                  aria-label="Tanggal mulai export (dd/mm/yy)"
                  value={usageExportFrom}
                  onChange={(e) => setUsageExportFrom(e.target.value)}
                  className="bg-transparent text-[11px] font-mono text-slate-700 dark:text-slate-200 outline-none"
                />
                <span className="text-[10px] text-slate-400">-</span>
                <input
                  type="date"
                  aria-label="Tanggal akhir export (dd/mm/yy)"
                  value={usageExportTo}
                  onChange={(e) => setUsageExportTo(e.target.value)}
                  className="bg-transparent text-[11px] font-mono text-slate-700 dark:text-slate-200 outline-none"
                />
              </div>
              <button
                type="button"
                disabled={exportingExcel}
                onClick={async () => {
                  const fmtDdMmYy = (iso: string) => {
                    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                    return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : iso;
                  };
                  const matchPeriod = (r: VehicleCardUsageRecord) => {
                    const d = (r.usageDate || '').trim().slice(0, 10);
                    if (usageExportFrom && d < usageExportFrom) return false;
                    if (usageExportTo && d > usageExportTo) return false;
                    return true;
                  };

                  // Tarikan Excel berurutan dari pertama input dan seterusnya (deterministik per timestamp).
                  const chronological = (list: VehicleCardUsageRecord[]) =>
                    [...list].sort((a, b) => {
                      const d = (a.usageDate || '').localeCompare(b.usageDate || '');
                      if (d !== 0) return d;
                      const msA = Number(a.createdAtMs ?? a.updatedAtMs ?? 0);
                      const msB = Number(b.createdAtMs ?? b.updatedAtMs ?? 0);
                      if (msA !== msB) return msA - msB;
                      return (a.recordCode || a.id || '').localeCompare(b.recordCode || b.id || '');
                    });
                  const filteredRfid = chronological(rfidRecords.filter(matchPeriod));
                  const filteredElec = chronological(electronicRecords.filter(matchPeriod));

                  const periodLabel =
                    usageExportFrom || usageExportTo
                      ? `${usageExportFrom ? fmtDdMmYy(usageExportFrom) : 'Awal'}-${usageExportTo ? fmtDdMmYy(usageExportTo) : 'Sekarang'}`
                      : 'Semua Periode';
                  const periodFileToken =
                    usageExportFrom || usageExportTo
                      ? `${usageExportFrom || 'awal'}_${usageExportTo || 'sekarang'}`
                      : 'Semua_Periode';

                  setExportingExcel(true);
                  setError(null);
                  try {
                    await exportVehicleCardUsageExcel({
                      rfidRecords: filteredRfid,
                      electronicRecords: filteredElec,
                      periodLabel,
                      periodFileToken,
                      onlyTab: cardTab,
                    });
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : 'Gagal membuat file Excel rekap pemakaian kendaraan.',
                    );
                  } finally {
                    setExportingExcel(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03] cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                {exportingExcel ? 'Membuat Excel...' : 'Export Excel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const matchPeriod = (r: VehicleCardUsageRecord) => {
                    const d = (r.usageDate || '').trim().slice(0, 10);
                    if (usageExportFrom && d < usageExportFrom) return false;
                    if (usageExportTo && d > usageExportTo) return false;
                    return true;
                  };
                  const chronological = (list: VehicleCardUsageRecord[]) =>
                    [...list].sort((a, b) => {
                      const d = (a.usageDate || '').localeCompare(b.usageDate || '');
                      if (d !== 0) return d;
                      const msA = Number(a.createdAtMs ?? a.updatedAtMs ?? 0);
                      const msB = Number(b.createdAtMs ?? b.updatedAtMs ?? 0);
                      if (msA !== msB) return msA - msB;
                      return (a.recordCode || a.id || '').localeCompare(b.recordCode || b.id || '');
                    });
                  const fmtDate = (iso: string) => {
                    const m = (iso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
                    return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : iso || '-';
                  };
                  if (cardTab === 'Elektronik') {
                    const rows: Array<Record<string, string | number>> = [];
                    for (const r of chronological(electronicRecords.filter(matchPeriod))) {
                      const saldoAwalRecord = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
                      const entries = r.tollEntries && r.tollEntries.length > 0
                        ? r.tollEntries
                        : [{ location: r.location || '-', amount: r.amount || 0 }];
                      let running = saldoAwalRecord;
                      entries.forEach((entry, idx) => {
                        const nominal = Number(entry.amount) || 0;
                        const saldoAwal = running;
                        running = (Number(r.topUp) || 0) > 0 ? saldoAwalRecord + (Number(r.topUp) || 0) : saldoAwal - nominal;
                        rows.push({
                          Tanggal: idx === 0 ? fmtDate(r.usageDate) : '',
                          Kendaraan: idx === 0 ? `${r.plateNumber} - ${r.vehicleName}` : '',
                          'Nomor Kartu': idx === 0 ? r.cardNumber : '',
                          Keperluan: idx === 0 ? r.purpose || '-' : '',
                          'Gerbang Tol/Parkir': entry.location || '-',
                          'Saldo Awal': formatIdr(saldoAwal),
                          'Pemakaian (Rp)': formatIdr(nominal),
                          'Saldo Akhir': formatIdr(running),
                          Driver: idx === 0 ? r.driver || '-' : '',
                          User: r.user || '-',
                          Portal: idx === 0 ? r.portal || '-' : '',
                        });
                      });
                    }
                    exportRowsToPdf(
                      'Rekap_Pemakaian_Kartu_Elektronik',
                      'Rekap Pemakaian Kartu Elektronik',
                      ['Tanggal', 'Kendaraan', 'Nomor Kartu', 'Keperluan', 'Gerbang Tol/Parkir', 'Saldo Awal', 'Pemakaian (Rp)', 'Saldo Akhir', 'Driver', 'User', 'Portal'],
                      rows,
                      { generatedBy: userName },
                    );
                  } else {
                    exportRowsToPdf(
                      'Rekap_Pemakaian_Kartu_RFID',
                      'Rekap Pemakaian Kartu RFID',
                      ['Tanggal', 'Kendaraan', 'Kredit', 'Debit', 'Saldo Akhir', 'BBM (L)', 'Driver', 'User', 'Keperluan & Catatan', 'Portal'],
                      chronological(rfidRecords.filter(matchPeriod)).map((r) => ({
                        Tanggal: fmtDate(r.usageDate),
                        Kendaraan: `${r.plateNumber} - ${r.vehicleName}`,
                        Kredit: (Number(r.topUp) || 0) > 0 ? formatIdr(Number(r.topUp)) : '',
                        Debit: formatIdr(r.fuelCost || getUsageSpendAmount(r) || 0),
                        'Saldo Akhir': formatIdr((Number(r.topUp) || 0) > 0 ? (Number(r.initialBalance) || 0) + (Number(r.topUp) || 0) : Number(r.balanceAfter) || 0),
                        'BBM (L)': Number(r.fuelLiters) || 0,
                        Driver: r.driver || '-',
                        User: r.user || '-',
                        'Keperluan & Catatan': [r.purpose, r.notes].filter(Boolean).join(' • ') || '-',
                        Portal: r.portal || '-',
                      })),
                      { generatedBy: userName },
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export PDF
              </button>
            </div>
          </div>

          {/* Tabel Rekap Kartu RFID / Kartu Elektronik */}
          <div className="glass-raised rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tanggal</th>
                  <th className="px-4 py-3 font-semibold">Kendaraan</th>
                  <th className="px-4 py-3 font-semibold">Nomor Kartu</th>
                  {cardTab === 'RFID' ? (
                    <>
                      <th className="px-4 py-3 font-semibold">Keperluan &amp; Catatan/Bukti</th>
                      <th className="px-4 py-3 font-semibold">BBM (L)</th>
                      <th className="px-4 py-3 font-semibold">Saldo Awal</th>
                      <th className="px-4 py-3 font-semibold">Pemakaian (Rp)</th>
                      <th className="px-4 py-3 font-semibold">Saldo Akhir</th>
                      <th className="px-4 py-3 font-semibold">User</th>
                      <th className="px-4 py-3 font-semibold">Portal</th>
                      <th className="px-4 py-3 font-semibold">Driver</th>
                    </>
                  ) : (
                    <>
                      <th className="px-4 py-3 font-semibold">Keperluan/Tujuan</th>
                      <th className="px-4 py-3 font-semibold">Gerbang Tol/Parkir</th>
                      <th className="px-4 py-3 font-semibold">Pemakaian (Rp)</th>
                      <th className="px-4 py-3 font-semibold">Saldo Awal</th>
                      <th className="px-4 py-3 font-semibold">Saldo Akhir</th>
                      <th className="px-4 py-3 font-semibold">Driver</th>
                      <th className="px-4 py-3 font-semibold">User</th>
                      <th className="px-4 py-3 font-semibold">Portal</th>
                    </>
                  )}
                  <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {displayCardRecords.length === 0 ? (
                  <tr>
                    <td colSpan={cardTab === 'RFID' ? 12 : 12} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                      Belum ada catatan pemakaian Kartu {cardTab}. Klik tombol &ldquo;Catat Pemakaian Kartu {cardTab}&rdquo; untuk menambahkan data.
                    </td>
                  </tr>
                ) : (
                  displayCardRecords.map((r) => {
                    const saldoAwal = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
                    const dm = (r.usageDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
                    const tanggal = dm ? `${dm[3]}/${dm[2]}/${dm[1].slice(2)}` : r.usageDate || '-';
                    const locList =
                      r.tollEntries && r.tollEntries.length > 0
                        ? r.tollEntries.map((e) => e.location).filter(Boolean)
                        : r.locations && r.locations.length > 0
                          ? r.locations
                          : r.location
                            ? [r.location]
                            : [];
                    return (
                      <tr key={r.id} className="hover:bg-white/60 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono text-slate-800 dark:text-slate-100">{tanggal}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.plateNumber}</div>
                          <div className="text-[11px] text-slate-500">{r.vehicleName}</div>
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-800 dark:text-slate-100">
                          {r.cardNumber || '-'}
                        </td>
                        {cardTab === 'RFID' ? (
                          <>
                            <td className="px-4 py-3 max-w-xs">
                              <div className="flex flex-wrap items-center gap-1.5 text-slate-800 dark:text-slate-100">
                                {(Number(r.topUp) || 0) > 0 && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#00A859] text-white text-[10px] font-bold">
                                    + Top Up {formatIdr(Number(r.topUp))}
                                  </span>
                                )}
                                <span>{r.purpose || '-'}</span>
                              </div>
                              {locList.length > 0 && (
                                <div className="text-[11px] text-slate-500 mt-0.5">{locList.join(' • ')}</div>
                              )}
                              {r.notes && <div className="text-[11px] text-slate-500 mt-0.5">{r.notes}</div>}
                              {r.evidencePhotos && r.evidencePhotos.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setGalleryViewerPhotos(r.evidencePhotos ?? [])}
                                  className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-[#0B2C5F] dark:text-sky-300 text-[11px] font-semibold hover:bg-sky-100"
                                >
                                  <Eye className="w-3 h-3" />
                                  Lihat {r.evidencePhotos.length} Foto Dokumentasi
                                </button>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#0077B6] dark:text-sky-400">
                              {r.fuelLiters} L
                              {r.fuelType ? (
                                <div className="text-[10px] font-sans font-bold text-[#16803C] dark:text-emerald-300">
                                  {r.fuelType}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#0D3B7A] dark:text-sky-300">
                              {formatIdr(saldoAwal)}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#0077B6] dark:text-sky-400">
                              {formatIdr(getUsageSpendAmount(r))}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#0D3B7A] dark:text-sky-300">
                              {formatIdr(r.balanceAfter)}
                            </td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{r.user || '-'}</td>
                            <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">{r.portal || '-'}</td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{r.driver || '-'}</td>
                          </>
                        ) : (
                          <>
                            <td className="px-4 py-3 max-w-xs">
                              <div className="flex flex-wrap items-center gap-1.5 text-slate-800 dark:text-slate-100">
                                {(Number(r.topUp) || 0) > 0 && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#00A859] text-white text-[10px] font-bold">
                                    + Top Up {formatIdr(Number(r.topUp))}
                                  </span>
                                )}
                                <span>{r.purpose || '-'}</span>
                              </div>
                              {r.notes && <div className="text-[11px] text-slate-500 mt-0.5">{r.notes}</div>}
                              {r.evidencePhotos && r.evidencePhotos.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setGalleryViewerPhotos(r.evidencePhotos ?? [])}
                                  className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-[#0B2C5F] dark:text-sky-300 text-[11px] font-semibold hover:bg-sky-100"
                                >
                                  <Eye className="w-3 h-3" />
                                  Lihat {r.evidencePhotos.length} Foto Dokumentasi
                                </button>
                              )}
                            </td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                              {locList.length > 0 ? (
                                <div className="space-y-1">
                                  {locList.map((loc, idx) => (
                                    <div key={idx}>{loc}</div>
                                  ))}
                                </div>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#0077B6] dark:text-sky-400">
                              {formatIdr(getUsageSpendAmount(r))}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#0D3B7A] dark:text-sky-300">
                              {formatIdr(saldoAwal)}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#0D3B7A] dark:text-sky-300">
                              {formatIdr(r.balanceAfter)}
                            </td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{r.driver || '-'}</td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{r.user || '-'}</td>
                            <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">{r.portal || '-'}</td>
                          </>
                        )}
                        <td className="px-4 py-3 text-right">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCardUsage(r.id)}
                              title="Hapus catatan"
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* ==================== ANALITIK PENGGUNAAN KENDARAAN ==================== */}
          <section className="space-y-4 pt-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0D3B7A] to-[#1D63B8] flex items-center justify-center text-white shadow-sm">
                  <BarChart3 className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#0D3B7A] dark:text-white">
                    Analitik Penggunaan Kendaraan
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ringkasan akumulasi pemakaian Kartu {cardTab} seluruh armada operasional.
                  </p>
                </div>
              </div>

              {/* Filter Dropdowns + Kontrol Tanggal & Unduh Laporan */}
              <div className="flex flex-wrap items-center gap-2">
              </div>
            </div>

            {/* 1 Tab Grafik Batang Gabungan: Pemakaian Kartu Elektronik (Biru) vs Kartu RFID (Hijau) */}
            <div className="glass-raised rounded-2xl p-5 border border-white/80 dark:border-slate-800 flex flex-col justify-between gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0D3B7A] dark:text-white">
                    Pemakaian Kartu {cardTab}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Akumulasi pemakaian (Rp) berdasarkan tampilan{' '}
                    <span className="font-semibold text-[#1D63B8] dark:text-sky-400">
                      {costPeriodMode}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex items-center gap-0.5 p-1 rounded-full bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 shadow-inner">
                    {(['Perhari', 'Perminggu', 'Perbulan', 'Pertahun'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setCostPeriodMode(mode)}
                        className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer transition ${
                          costPeriodMode === mode
                            ? 'bg-white dark:bg-slate-900 text-[#0D3B7A] dark:text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400 hover:text-[#0D3B7A] dark:hover:text-white'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const { exportAnalyticsChartPdf } = await import('../../../utils/analyticsChartPdf');
                      exportAnalyticsChartPdf({
                        title: `Analitik Penggunaan Kendaraan — Pemakaian Kartu ${cardTab}`,
                        subtitle: `Akumulasi pemakaian (Rp) berdasarkan tampilan ${costPeriodMode}`,
                        items: costChartData.map((d) => ({
                          label: d.label,
                          value: cardTab === 'RFID' ? d.rfid : d.elektronik,
                        })),
                        fileName: `Analitik-Penggunaan-Kendaraan-Kartu-${cardTab}-${costPeriodMode}.pdf`,
                        color: cardTab === 'RFID' ? [34, 197, 94] : [37, 99, 235],
                      });
                    }}
                    className="px-3 py-1 rounded-full text-[11px] font-bold bg-[#00A859] hover:bg-[#008F4C] text-white cursor-pointer"
                  >
                    Export to PDF
                  </button>
                </div>
              </div>

              {costChartData.length === 0 ? (
                <div className="h-[300px] flex flex-col items-center justify-center text-center rounded-xl bg-white/50 dark:bg-slate-900/40 border border-dashed border-slate-200 dark:border-slate-800 px-4">
                  <BarChart3 className="w-7 h-7 text-slate-300 dark:text-slate-600 mb-2" />
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Belum ada data pemakaian kartu pada filter aktif.
                  </p>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                    Catat transaksi Kartu Elektronik atau Kartu RFID untuk melihat perbandingan grafik.
                  </p>
                </div>
              ) : (
                <div className="h-[300px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={costChartData}
                      margin={{ top: 16, right: 16, left: 6, bottom: 8 }}
                      barGap={6}
                    >
                      <defs>
                        <linearGradient id="mhknElektronikBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#2563EB" stopOpacity={0.98} />
                          <stop offset="100%" stopColor="#1D63B8" stopOpacity={0.95} />
                        </linearGradient>
                        <linearGradient id="mhknRfidBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#22C55E" stopOpacity={0.98} />
                          <stop offset="100%" stopColor="#16803C" stopOpacity={0.95} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="rgba(148, 163, 184, 0.25)"
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={{ stroke: 'rgba(148, 163, 184, 0.35)' }}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={(v: number) => formatShortIdr(v)}
                        tick={{ fontSize: 10, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                        width={76}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(29, 99, 184, 0.07)' }}
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid rgba(203, 213, 225, 0.7)',
                          backgroundColor: 'rgba(255, 255, 255, 0.96)',
                          fontSize: '12px',
                          boxShadow: '0 10px 25px -8px rgba(13, 59, 122, 0.2)',
                        }}
                        formatter={(value: unknown, name: unknown) => [
                          formatIdr(Number(value) || 0),
                          String(name ?? ''),
                        ]}
                        labelFormatter={(_label, payload) => {
                          const item = payload?.[0]?.payload as { fullLabel?: string; txCount?: number } | undefined;
                          return item?.fullLabel
                            ? `${item.fullLabel} (${item.txCount ?? 0} transaksi)`
                            : String(_label ?? '');
                        }}
                      />
                      {cardTab === 'Elektronik' && (
                      <Bar
                        dataKey="elektronik"
                        name="Pemakaian Kartu Elektronik"
                        fill="url(#mhknElektronikBarGrad)"
                        radius={[8, 8, 0, 0]}
                        maxBarSize={38}
                      />
                      )}
                      {cardTab === 'RFID' && (
                      <Bar
                        dataKey="rfid"
                        name="Pemakaian Kartu RFID"
                        fill="url(#mhknRfidBarGrad)"
                        radius={[8, 8, 0, 0]}
                        maxBarSize={38}
                      />
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ==================== MODAL: TOP UP KARTU RFID / ELEKTRONIK ==================== */}
      {topUpModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveTopUp}
            noValidate
            className={`w-full max-w-xl rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto ${topUpSaveAttempted ? invalidFormClass : ''}`}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                Top Up Kartu {cardTab}
              </h2>
              <button
                type="button"
                onClick={() => setTopUpModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {cardTab !== 'RFID' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Kendaraan
                </label>
                <select
                  value={tVehicleId}
                  onChange={(e) => handleTopUpVehicleChange(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {visibleCardVehicleOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plateNumber === v.displayName ? v.plateNumber : `${v.plateNumber} — ${v.displayName}`}
                    </option>
                  ))}
                </select>
              </div>
              )}
              {cardTab !== 'RFID' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nomor Kartu {cardTab}
                </label>
                <input
                  type="text"
                  value={tCardNumber}
                  onChange={(e) => setTCardNumber(e.target.value)}
                  placeholder="Contoh: 0145014700028225"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Top Up
                </label>
                <input
                  type="date"
                  required
                  value={tDate}
                  onChange={(e) => setTDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Saldo Awal (Rp)
                  </label>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-[#00A859] dark:text-emerald-300 text-[10px] font-bold">
                  <Lock className="w-2.5 h-2.5" />
                  Auto-Lock
                    </span>
                </div>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  value={formatIdr(Number(tInitialBalance) || 0)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nominal Top Up (Rp)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={formatCurrencyInputValue(tTopUpAmount)}
                  onChange={(e) => setTTopUpAmount(parseCurrencyInputDigits(e.target.value))}
                  placeholder="Rp 0"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Saldo Akhir (Rp)
                </label>
                <input
                  type="text"
                  readOnly
                  value={formatIdr(topUpEndBalance)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs font-mono font-bold text-[#00A859]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Keterangan (Optional)
              </label>
              <input
                type="text"
                value={tNotes}
                onChange={(e) => setTNotes(e.target.value)}
                placeholder={cardTab === 'RFID' ? '' : 'Keterangan top up'}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Bukti Dokumentasi <span className="text-rose-600">*Wajib</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A] cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  Tambah Foto dari Galeri
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleTopUpGalleryUpload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
                <span className="text-[11px] text-slate-500">
                  {tEvidencePhotos.length} foto terlampir · Hanya dari galeri · Auto-compress
                </span>
              </div>
              {tEvidencePhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-2.5 max-h-40 overflow-y-auto pr-1">
                  {tEvidencePhotos.map((photo, idx) => (
                    <div
                      key={`${photo.fileName}-${idx}`}
                      className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 aspect-square bg-slate-100 dark:bg-slate-900"
                    >
                      <img src={photo.dataUrl} alt={photo.fileName} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setTEvidencePhotos((prev) => prev.filter((_, i) => i !== idx))}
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

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTopUpModalOpen(false)}
                className="px-4 py-2 rounded-xl glass-raised text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={topUpSaveAttempted && getMissingTopUpFields().length > 0}
                className="px-4 py-2 rounded-xl bg-[#00A859] hover:bg-[#008A49] text-white text-xs font-semibold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Simpan Top Up
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: CATAT PEMAKAIAN KARTU RFID / ELEKTRONIK ==================== */}
      {cardModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveCardUsage}
            noValidate
            className={`w-full max-w-xl rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto ${usageSaveAttempted ? invalidFormClass : ''}`}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                Catat Pemakaian Kartu {cardTab}
              </h2>
              <button
                type="button"
                onClick={() => setCardModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Kendaraan
                </label>
                <select
                  value={cVehicleId}
                  onChange={(e) => handleCardVehicleChange(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {visibleCardVehicleOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plateNumber === v.displayName ? v.plateNumber : `${v.plateNumber} — ${v.displayName}`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nomor Kartu {cardTab}
                  </label>
                  {isCardNumberLocked && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-[#00A859] dark:text-emerald-300 text-[10px] font-bold">
                      <Lock className="w-2.5 h-2.5" />
                      Auto-Lock
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type="text"
                    required
                    readOnly={isCardNumberLocked}
                    value={cCardNumber}
                    onChange={(e) => {
                      if (!isCardNumberLocked) setCCardNumber(e.target.value);
                    }}
                    placeholder={cardTab === 'RFID' ? 'Contoh: D2CBF932' : 'Contoh: 0145014700028225'}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-mono ${
                      isCardNumberLocked
                        ? 'border-emerald-300/80 dark:border-emerald-800 bg-slate-100/90 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 cursor-not-allowed pr-8'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                    }`}
                  />
                  {isCardNumberLocked && (
                    <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Driver
                </label>
                <input
                  type="text"
                  required
                  value={cDriver}
                  onChange={(e) => setCDriver(e.target.value)}
                  placeholder="Nama pengemudi"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  User
                </label>
                <input
                  type="text"
                  value={cUser}
                  onChange={(e) => setCUser(e.target.value)}
                  placeholder="Nama user / penumpang / pemohon"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal
                </label>
                <input
                  type="date"
                  required
                  readOnly
                  value={getTodayIso()}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Portal
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  value={cPortal}
                  onChange={(e) => setCPortal(e.target.value.replace(/\D/g, ''))}
                  placeholder="Nomor portal"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            {cardTab === 'RFID' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {purposeField}
                  <div>
                    <label
                      htmlFor="rfid-fuel-type-select"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
                    >
                      Jenis BBM
                    </label>
                    <select
                      id="rfid-fuel-type-select"
                      value={cFuelType}
                      onChange={(e) => setCFuelType(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#0D3B7A] dark:text-slate-100"
                    >
                      {RFID_FUEL_TYPE_OPTIONS.map((fuel) => (
                        <option key={fuel} value={fuel}>
                          {fuel}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Baris BBM (L) di kiri & BBM (Rp) di kanan */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      BBM (L)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      onFocus={(e) => e.target.select()}
                      value={cFuelLiters}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9.,]/g, '');
                        const parts = raw.split(/[.,]/);
                        const sep = raw.match(/[.,]/)?.[0] ?? '.';
                        const normalized =
                          parts.length > 2
                            ? `${parts[0]}${sep}${parts.slice(1).join('')}`
                            : raw;
                        setCFuelLiters(normalized);
                      }}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      BBM (Rp)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatCurrencyInputValue(cFuelCost)}
                      onChange={(e) => {
                        const next = parseCurrencyInputDigits(e.target.value);
                        if ((Number(next) || 0) > (Number(cInitialBalance) || 0)) return;
                        setCFuelCost(next);
                      }}
                      placeholder="Rp 0"
                      className="w-full px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300"
                    />
                  </div>
                </div>

                {/* Saldo Awal & Saldo Akhir (otomatis: Saldo Awal - BBM = Saldo Akhir) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Saldo Awal (Rp)
                      </label>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-[#00A859] dark:text-emerald-300 text-[10px] font-bold">
                      <Lock className="w-2.5 h-2.5" />
                      Auto-Lock
                    </span>
                    </div>
                    <input
                      type="text"
                      readOnly
                      tabIndex={-1}
                      value={formatIdr(Number(cInitialBalance) || 0)}
                      className="w-full px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Saldo Akhir (Rp)
                      </label>
                      <span className="text-[10px] font-bold text-[#0077B6] dark:text-sky-300">
                        Otomatis
                      </span>
                    </div>
                    <input
                      type="text"
                      readOnly
                      tabIndex={-1}
                      value={formatIdr(rfidEndBalance)}
                      className="w-full px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none"
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* Kartu Elektronik: Keperluan, Tujuan & Saldo Awal (Rp) di atas Lokasi Gerbang Tol / Parkir */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {purposeField}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Saldo Awal (Rp)
                      </label>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-[#00A859] dark:text-emerald-300 text-[10px] font-bold">
                      <Lock className="w-2.5 h-2.5" />
                      Auto-Lock
                    </span>
                    </div>
                    <input
                      type="text"
                      readOnly
                      tabIndex={-1}
                      value={formatIdr(Number(cInitialBalance) || 0)}
                      className="w-full px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none"
                    />
                  </div>
                </div>

                {/* Lokasi Gerbang Tol / Parkir (tanpa tombol +Tambah di sub-judul, fitur + di samping input) + Terpakai (Rp) di kanan */}
                <div className="space-y-1.5">
                  <div className="grid grid-cols-12 gap-2.5">
                    <div className="col-span-7">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Lokasi Gerbang Tol / Parkir
                      </label>
                    </div>
                    <div className="col-span-5">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Terpakai (Rp)
                      </label>
                    </div>
                  </div>

                  {cTollEntries.map((entry, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2.5 items-center">
                      <div className="col-span-7 flex items-center gap-1.5">
                        {!entry.kind ? (
                          <select
                            aria-label={`Pilih Gerbang Tol atau Parkir lokasi ${idx + 1}`}
                            value=""
                            onChange={(e) => handleChangeTollKind(idx, e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#0D3B7A] dark:text-slate-100"
                          >
                            <option value="">Pilih Gerbang Tol / Parkir</option>
                            <option value="Gerbang Tol">Gerbang Tol</option>
                            <option value="Parkir">Parkir</option>
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={entry.location}
                            onChange={(e) => handleChangeTollLocation(idx, e.target.value)}
                            placeholder={
                              entry.kind === 'Gerbang Tol'
                                ? `Lokasi ${idx + 1}: Nama Gerbang Tol`
                                : `Lokasi ${idx + 1}: Nama Parkir`
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        )}
                        {idx === cTollEntries.length - 1 && (
                          <button
                            type="button"
                            onClick={handleAddTollRow}
                            title="Tambah lokasi gerbang tol / parkir"
                            className="shrink-0 p-2 rounded-xl bg-sky-50 dark:bg-sky-950/50 text-[#0B2C5F] dark:text-sky-300 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {cTollEntries.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveTollRow(idx)}
                            title="Hapus baris lokasi"
                            className="shrink-0 p-2 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="col-span-5">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={formatCurrencyInputValue(entry.amount)}
                          onChange={(e) => handleChangeTollAmount(idx, parseCurrencyInputDigits(e.target.value))}
                          placeholder="Rp 0"
                          className="w-full px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Total Saldo Terpakai (otomatis terjumlah, Kiri) & Saldo Akhir (otomatis, Kanan) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Total Saldo Terpakai (Rp)
                      </label>
                      <span className="text-[10px] font-bold text-[#0077B6] dark:text-sky-300">
                        Otomatis
                      </span>
                    </div>
                    <input
                      type="text"
                      readOnly
                      tabIndex={-1}
                      value={formatIdr(electronicTotalUsed)}
                      className="w-full px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Saldo Akhir (Rp)
                      </label>
                      <span className="text-[10px] font-bold text-[#0077B6] dark:text-sky-300">
                        Otomatis
                      </span>
                    </div>
                    <input
                      type="text"
                      readOnly
                      tabIndex={-1}
                      value={formatIdr(electronicEndBalance)}
                      className="w-full px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              {cardTab === 'RFID' ? (
                <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Catatan Tambahan (Optional)
                    </label>
                    <textarea
                      rows={2}
                      value={cNotes}
                      onChange={(e) => setCNotes(e.target.value)}
                      placeholder="Catatan Tambahan" data-optional="true"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
                    />
                </div>
              ) : (
                <>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Catatan Tambahan (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={cNotes}
                    onChange={(e) => setCNotes(e.target.value)}
                    placeholder="Catatan Tambahan" data-optional="true"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs resize-y"
                  />
                </>
              )}

              <div className="mt-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Bukti Dokumentasi (Upload Foto) <span className="text-rose-600">*Wajib Ambil Foto dari Kamera</span></label>
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <button
                  type="button"
                  disabled={cEvidencePhotos.length >= maxEvidencePhotos}
                  onClick={() => {
                    setCameraTarget('usage');
                    setCameraOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Ambil Foto Kamera
                </button>
                <span className="text-[11px] text-slate-500">
                  Lampirkan foto sesuai dengan jumlah inputan terpakai (wajib)
                </span>
              </div>

              {cEvidencePhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-2.5 max-h-44 overflow-y-auto pr-1">
                  {cEvidencePhotos.map((photo, idx) => (
                    <div
                      key={`${photo.fileName}-${idx}`}
                      className="relative group rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 aspect-square"
                    >
                      <img
                        src={photo.dataUrl}
                        alt={photo.fileName}
                        onClick={() => setGalleryViewerPhotos([photo])}
                        className="w-full h-full object-cover cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => setCEvidencePhotos((prev) => prev.filter((_, i) => i !== idx))}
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
                onClick={() => setCardModalOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={usageSaveAttempted && getMissingUsageFields().length > 0}
                title={
                  cEvidencePhotos.length === 0
                    ? 'Ambil foto dari kamera terlebih dahulu (wajib) sebelum menyimpan'
                    : 'Simpan pemakaian'
                }
                className="btn-ocean px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Simpan Pemakaian
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL VIEWER BUKTI DOKUMENTASI ==================== */}
      {galleryViewerPhotos && galleryViewerPhotos.length > 0 && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setGalleryViewerPhotos(null)}
        >
          <div
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#0B1528] p-5 space-y-3 shadow-2xl my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                Bukti Dokumentasi ({galleryViewerPhotos.length} Foto)
              </h3>
              <button
                type="button"
                onClick={() => setGalleryViewerPhotos(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[75vh] overflow-y-auto">
              {galleryViewerPhotos.map((p, idx) => (
                <div key={`${p.fileName}-${idx}`} className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
                  <img src={p.dataUrl} alt={p.fileName} className="w-full h-64 object-contain bg-slate-950/90" />
                  <div className="px-3 py-1.5 text-[11px] text-slate-500 flex items-center justify-between bg-slate-50 dark:bg-slate-900">
                    <span className="truncate">{p.fileName}</span>
                    <span className="font-mono shrink-0 ml-2">{Math.round((p.sizeBytes || 0) / 1024)} KB</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== CAMERA CAPTURE MODAL (INTEGRATED, AUTO-COMPRESS) ==================== */}
      <CameraCaptureModal
        open={cameraOpen}
        title={`Bukti Dokumentasi Kartu ${cardTab}`}
        subtitle="Ambil foto langsung dari kamera terintegrasi dengan kompresi otomatis (auto-compress JPEG)."
        filePrefix={`kartu_${cardTab.toLowerCase()}`}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />
    </div>
  );
}

const DISMISSED_FINDINGS_STORAGE_KEY = 'mhkn_ga_dismissed_fleet_findings_v1';

function loadDismissedFindingIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(DISMISSED_FINDINGS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissedFindingIds(ids: Set<string>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISMISSED_FINDINGS_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore storage quota errors
  }
}

function FleetFindingsSection({
  dailyFindings,
  weeklyFindings,
  periodikFindings,
  canDelete,
  onNavigate,
}: {
  dailyFindings: FleetFindingItem[];
  weeklyFindings: FleetFindingItem[];
  periodikFindings: FleetFindingItem[];
  canDelete: boolean;
  onNavigate?: (menu: ErpMenuId) => void;
}) {
  const [tab, setTab] = useState<'daily' | 'weekly' | 'periodik'>('daily');
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => loadDismissedFindingIds());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const nowForFindings = new Date();
  const [findingStart, setFindingStart] = useState(
    `${nowForFindings.getFullYear()}-${String(nowForFindings.getMonth() + 1).padStart(2, '0')}-01`,
  );
  const [findingEnd, setFindingEnd] = useState(
    `${nowForFindings.getFullYear()}-${String(nowForFindings.getMonth() + 1).padStart(2, '0')}-${String(new Date(nowForFindings.getFullYear(), nowForFindings.getMonth() + 1, 0).getDate()).padStart(2, '0')}`,
  );

  const visibleDaily = useMemo(
    () => dailyFindings.filter((item) => !dismissedIds.has(item.id)),
    [dailyFindings, dismissedIds],
  );
  const visibleWeekly = useMemo(
    () => weeklyFindings.filter((item) => !dismissedIds.has(item.id)),
    [weeklyFindings, dismissedIds],
  );
  const visiblePeriodik = useMemo(
    () => periodikFindings.filter((item) => !dismissedIds.has(item.id)),
    [periodikFindings, dismissedIds],
  );
  const activeListAll = tab === 'daily' ? visibleDaily : tab === 'weekly' ? visibleWeekly : visiblePeriodik;
  const activeList = activeListAll.filter((item) => {
    const d = (item.date || '').slice(0, 10);
    return d >= findingStart && d <= findingEnd;
  });
  const handleExportFindingsPdf = () => {
    const periodLabel = `${formatDdMmYy(findingStart)}-${formatDdMmYy(findingEnd)}`;
    exportRowsToPdf(
      `Riwayat_Temuan_${tab === 'daily' ? 'Daily' : tab === 'weekly' ? 'Weekly' : 'Periodik'}_${findingStart}_${findingEnd}`,
      `Riwayat Temuan ${tab === 'daily' ? 'Daily — Checklist Monitoring Kendaraan' : tab === 'weekly' ? 'Weekly — Pencucian Kendaraan' : 'Periodik — Temuan Monthly Driver & Transport'}`,
      ['Tanggal', 'Kendaraan & Plat', 'Kategori', 'Keterangan'],
      activeList.map((item) => ({
        Tanggal: formatDdMmYy(item.date),
        'Kendaraan & Plat': `${item.vehicleLabel} (${item.plateNumber})`,
        Kategori: item.category,
        Keterangan: item.detail,
      })),
      { subtitle: `Periode: ${periodLabel} · ${activeList.length} riwayat` },
    );
  };

  const handleDeleteFinding = (id: string) => {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      saveDismissedFindingIds(next);
      return next;
    });
    setConfirmDeleteId(null);
  };

  const formatDdMmYy = (iso: string) => {
    const parts = (iso || '').slice(0, 10).split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}` : iso || '-';
  };

  return (
    <div className="space-y-4">
      {/* Sub-sub-menu Pills: Daily & Weekly */}
      <div className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl glass-sunken border border-white/75 dark:border-slate-700/70">
        <button
          type="button"
          onClick={() => {
            setTab('daily');
            setConfirmDeleteId(null);
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-2 cursor-pointer ${
            tab === 'daily'
              ? 'bg-[#0D3B7A] text-white shadow-sm'
              : 'text-slate-700 dark:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-800/70'
          }`}
        >
          <span>Daily</span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold ${
              tab === 'daily'
                ? 'bg-white/20 text-white'
                : visibleDaily.length > 0
                  ? 'bg-[#DC2626] text-white'
                  : 'bg-emerald-500/15 text-[#00A859]'
            }`}
          >
            {visibleDaily.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setTab('weekly');
            setConfirmDeleteId(null);
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-2 cursor-pointer ${
            tab === 'weekly'
              ? 'bg-[#0D3B7A] text-white shadow-sm'
              : 'text-slate-700 dark:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-800/70'
          }`}
        >
          <span>Weekly</span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold ${
              tab === 'weekly'
                ? 'bg-white/20 text-white'
                : visibleWeekly.length > 0
                  ? 'bg-[#DC2626] text-white'
                  : 'bg-emerald-500/15 text-[#00A859]'
            }`}
          >
            {visibleWeekly.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setTab('periodik');
            setConfirmDeleteId(null);
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-2 cursor-pointer ${
            tab === 'periodik'
              ? 'bg-[#0D3B7A] text-white shadow-sm'
              : 'text-slate-700 dark:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-800/70'
          }`}
        >
          <span>Periodik</span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold ${
              tab === 'periodik'
                ? 'bg-white/20 text-white'
                : visiblePeriodik.length > 0
                  ? 'bg-[#DC2626] text-white'
                  : 'bg-emerald-500/15 text-[#00A859]'
            }`}
          >
            {visiblePeriodik.length}
          </span>
        </button>
      </div>

      {(() => {
        const monthKey = findingStart.slice(0, 7);
        const inMonth = (list: FleetFindingItem[]) => list.filter((i) => (i.date || '').startsWith(monthKey)).length;
        const d = inMonth(visibleDaily), w = inMonth(visibleWeekly), pr = inMonth(visiblePeriodik);
        const total = d + w + pr;
        const pct = (n: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);
        const dDeg = total ? (d / total) * 360 : 0;
        const wDeg = total ? (w / total) * 360 : 0;
        return (
          <section className="glass-raised rounded-2xl border border-white/90 dark:border-sky-400/20 p-5 flex flex-wrap items-center gap-6">
            <div className="w-40 h-40 rounded-full shrink-0 flex items-center justify-center" style={{ background: total ? `conic-gradient(#DC2626 0deg ${dDeg}deg, #F59E0B ${dDeg}deg ${dDeg + wDeg}deg, #0077B6 ${dDeg + wDeg}deg 360deg)` : '#E2E8F0' }}>
              <div className="w-24 h-24 rounded-full bg-white dark:bg-slate-900 flex flex-col items-center justify-center">
                <span className="text-xl font-extrabold">{total}</span><span className="text-[10px]">Temuan / SLA</span>
              </div>
            </div>
            <div className="space-y-2 text-sm font-bold">
              <p className="text-[#0D3B7A] dark:text-white">Pie Chart Temuan SLA — 1 Bulan ({monthKey})</p>
              <p><span className="inline-block w-3 h-3 rounded-full bg-[#DC2626] mr-2" />Daily: {d} ({pct(d)}%)</p>
              <p><span className="inline-block w-3 h-3 rounded-full bg-[#F59E0B] mr-2" />Weekly: {w} ({pct(w)}%)</p>
              <p><span className="inline-block w-3 h-3 rounded-full bg-[#0077B6] mr-2" />Periodik: {pr} ({pct(pr)}%)</p>
            </div>
          </section>
        );
      })()}

      {/* History Table Card */}
      <section className="glass-raised rounded-2xl overflow-hidden border border-white/90 dark:border-sky-400/20">
        <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-700/70">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                activeList.length > 0
                  ? 'bg-rose-500/12 text-[#DC2626] border border-rose-300/60'
                  : 'bg-emerald-500/12 text-[#00A859] border border-emerald-300/60'
              }`}
            >
              {activeList.length > 0 ? (
                <AlertTriangle className="w-4 h-4" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#0D3B7A] dark:text-white">
                {tab === 'daily'
                  ? 'Riwayat Temuan Daily — Pekerjaan Harian/Per Shift'
                  : tab === 'weekly'
                    ? 'Riwayat Temuan Weekly — Pekerjaan Mingguan'
                    : 'Riwayat Temuan Periodik — Pekerjaan Bulanan'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {tab === 'daily'
                  ? 'Keseluruhan temuan pekerjaan yang sifatnya harian/per shift pada menu Driver & Transport.'
                  : tab === 'weekly'
                    ? 'Keseluruhan temuan pekerjaan yang sifatnya mingguan pada menu Driver & Transport.'
                    : 'Keseluruhan temuan pekerjaan yang sifatnya bulanan pada menu Driver & Transport.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900">
              <input type="date" aria-label="Tanggal awal temuan" value={findingStart} onChange={(e) => setFindingStart(e.target.value)} className="bg-transparent text-xs font-mono font-semibold text-[#0B2C5F] dark:text-slate-100" />
              <span className="text-xs font-bold text-slate-400">-</span>
              <input type="date" aria-label="Tanggal akhir temuan" value={findingEnd} onChange={(e) => setFindingEnd(e.target.value)} className="bg-transparent text-xs font-mono font-semibold text-[#0B2C5F] dark:text-slate-100" />
              <span className="text-[11px] font-mono font-bold text-[#0D3B7A] dark:text-sky-300">{formatDdMmYy(findingStart)}-{formatDdMmYy(findingEnd)}</span>
            </div>
            <button
              type="button"
              onClick={handleExportFindingsPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export PDF
            </button>
            <span
              className={`px-3 py-1 rounded-full text-xs font-mono font-bold ${
                activeList.length > 0
                  ? 'bg-[#DC2626] text-white'
                  : 'bg-[#00A859]/15 text-[#00A859] dark:text-emerald-300'
              }`}
            >
              {activeList.length} Riwayat
            </span>
          </div>
        </div>

        {activeList.length === 0 ? (
          <div className="p-5">
            <div className="rounded-2xl glass-sunken p-5 border border-emerald-500/25 bg-emerald-50/45 dark:bg-emerald-950/20 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#00A859]/15 text-[#00A859] dark:text-emerald-300 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-[#007F43] dark:text-emerald-300">
                  Tidak ada riwayat temuan {tab === 'daily' ? 'Daily' : tab === 'weekly' ? 'Weekly' : 'Periodik'}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  {tab === 'daily'
                    ? 'Seluruh checklist kendaraan harian sudah terpenuhi tepat waktu atau telah dibersihkan dari riwayat.'
                    : 'Seluruh jadwal pencucian kendaraan mingguan sudah dilaksanakan atau telah dibersihkan dari riwayat.'}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="bg-gradient-to-r from-[#0D3B7A] via-[#154F9C] to-[#007F43] text-white text-[11px] font-bold uppercase tracking-wide">
                  <th className="px-4 py-3 w-[100px]">Tanggal</th>
                  <th className="px-4 py-3 w-[190px]">Kendaraan &amp; Plat</th>
                  <th className="px-4 py-3 w-[150px]">Kategori</th>
                  <th className="px-4 py-3">Keterangan</th>
                  <th className="px-4 py-3 text-right w-[210px]">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/70 text-xs">
                {activeList.map((item) => {
                  const isConfirming = confirmDeleteId === item.id;
                  return (
                    <tr
                      key={item.id}
                      className="bg-white/75 dark:bg-slate-900/55 hover:bg-sky-50/70 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatDdMmYy(item.date)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {item.vehicleLabel}
                        </div>
                        <div className="text-[11px] font-mono text-[#0D3B7A] dark:text-sky-300">
                          {item.plateNumber}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                          {item.category === 'Pencucian Kendaraan' ? (
                            <Droplets className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{item.category}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {item.detail}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canDelete && (
                            isConfirming ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFinding(item.id)}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                title="Hapus dari riwayat temuan"
                                aria-label="Hapus temuan"
                                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-[#DC2626] dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
