import {
  BarChart3,
  Camera,
  CreditCard,
  Download,
  Eye,
  ImagePlus,
  Lock,
  Plus,
  Radio,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DashboardFleetDailyChecklistSummary,
  DepartmentRecord,
  ErpMenuId,
  ErpRoleCode,
  MortuaryDocumentationPhoto,
  RolePermissionEntry,
  SelectedChecklistVehicle,
  VehicleCardUsageRecord,
  VehicleRecord,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import {
  formatIdr,
  getCurrentTransportationShift,
  hasModulePermission,
} from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../../utils/imageCompress';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { HorizontalBarBreakdown } from '../ErpCharts';
import { TransportationChecklistMonitorCard } from '../TransportationChecklistMonitorCard';

interface FleetManagementModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  departments: DepartmentRecord[];
  fleetDailyStatus?: DashboardFleetDailyChecklistSummary;
  selectedShift?: 'P' | 'S' | 'M';
  onSelectShift?: (shift: 'P' | 'S' | 'M') => void;
  sectionMode?: 'checklist' | 'usage';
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
];

function normalizePlate(plate: string): string {
  return (plate || '').replace(/\s+/g, '').toUpperCase();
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
  const [cLocations, setCLocations] = useState<string[]>(['']);
  const [cPurpose, setCPurpose] = useState('');
  const [cFuelLiters, setCFuelLiters] = useState('0');
  const [cInitialBalance, setCInitialBalance] = useState('0');
  const [cBalanceAfter, setCBalanceAfter] = useState('0');
  const [cPortal, setCPortal] = useState('');
  const [cNotes, setCNotes] = useState('');
  const [cEvidencePhotos, setCEvidencePhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [compressingGallery, setCompressingGallery] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [galleryViewerPhotos, setGalleryViewerPhotos] = useState<MortuaryDocumentationPhoto[] | null>(null);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Analitik Penggunaan Kendaraan Filters
  const [fltVeh, setFltVeh] = useState('ALL');
  const [fltDriver, setFltDriver] = useState('ALL');
  const [fltCardType, setFltCardType] = useState<'ALL' | 'RFID' | 'Elektronik'>('ALL');

  const canCreate = hasModulePermission(roleCode, permissions, 'fleet', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'fleet', 'edit');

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

  const selectedVehicleOption = useMemo(
    () => cardVehicleOptions.find((o) => o.id === cVehicleId),
    [cardVehicleOptions, cVehicleId],
  );

  const isCardNumberLocked = Boolean(selectedVehicleOption?.preset);

  const load = useCallback(async () => {
    try {
      const [fleetRes, cardRes] = await Promise.all([
        erpApi.getFleet(token),
        erpApi.getVehicleCardUsage(token).catch(() => ({ records: [] })),
      ]);
      setVehicles(fleetRes.vehicles);
      setCardRecords(cardRes.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data armada.');
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const resolveCardNumberForOption = (
    opt: { preset?: PresetVehicleCard } | undefined,
    tab: 'RFID' | 'Elektronik',
  ): string => {
    if (!opt?.preset) return '';
    return tab === 'RFID' ? opt.preset.rfidCard : opt.preset.electronicCard;
  };

  const openCardForm = () => {
    setError(null);
    const defaultOpt = cardVehicleOptions[0];
    if (defaultOpt) {
      setCVehicleId(defaultOpt.id);
      setCDriver(defaultOpt.driver || '');
      setCCardNumber(resolveCardNumberForOption(defaultOpt, cardTab));
    } else {
      setCVehicleId('');
      setCDriver('');
      setCCardNumber('');
    }
    setCUser('');
    setCDate(getTodayIso());
    setCLocation('');
    setCLocations(['']);
    setCPurpose('');
    setCFuelLiters('0');
    setCInitialBalance('0');
    setCBalanceAfter('0');
    setCPortal('');
    setCNotes('');
    setCEvidencePhotos([]);
    setCardModalOpen(true);
  };

  const handleCardVehicleChange = (vid: string) => {
    setCVehicleId(vid);
    const opt = cardVehicleOptions.find((x) => x.id === vid);
    if (opt?.driver) setCDriver(opt.driver);
    if (opt?.preset) {
      setCCardNumber(resolveCardNumberForOption(opt, cardTab));
    } else {
      setCCardNumber('');
    }
  };

  const handleAddLocationRow = () => {
    setCLocations((prev) => [...prev, '']);
  };

  const handleChangeLocationRow = (index: number, value: string) => {
    setCLocations((prev) => prev.map((item, i) => (i === index ? value : item)));
  };

  const handleRemoveLocationRow = (index: number) => {
    setCLocations((prev) => (prev.length <= 1 ? [''] : prev.filter((_, i) => i !== index)));
  };

  const handleCameraCapture = (photo: CompressedCameraPhoto) => {
    setCEvidencePhotos((prev) => [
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
        const compressed = await compressImageFileToJpeg(file, `kartu_${cardTab.toLowerCase()}`);
        compressedList.push({
          dataUrl: compressed.dataUrl,
          fileName: compressed.fileName,
          sizeBytes: compressed.sizeBytes,
        });
      }
      setCEvidencePhotos((prev) => [...prev, ...compressedList]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto dari galeri.');
    } finally {
      setCompressingGallery(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleSaveCardUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const initialBal = Number(cInitialBalance) || 0;
    const endBal = Number(cBalanceAfter) || 0;
    const usedCost = initialBal > endBal ? initialBal - endBal : initialBal;
    const cleanLocations =
      cardTab === 'Elektronik'
        ? cLocations.map((x) => x.trim()).filter(Boolean)
        : cLocation.trim()
        ? [cLocation.trim()]
        : [];
    const locationString = cleanLocations.join(' • ');

    try {
      await erpApi.createVehicleCardUsage(token, {
        cardType: cardTab,
        cardNumber: cCardNumber.trim(),
        vehicleId: cVehicleId,
        vehicleName: selectedVehicleOption?.displayName ?? '',
        plateNumber: selectedVehicleOption?.plateNumber ?? '',
        driver: cDriver.trim(),
        user: cUser.trim(),
        usageDate: cDate,
        location: locationString,
        locations: cleanLocations,
        purpose: cPurpose.trim(),
        fuelLiters: cardTab === 'RFID' ? Number(cFuelLiters) || 0 : 0,
        amount: usedCost,
        initialBalance: initialBal,
        balanceAfter: endBal,
        portal: cPortal.trim(),
        status: 'Selesai',
        notes: cNotes.trim(),
        evidencePhotos: cEvidencePhotos,
      });
      setCardModalOpen(false);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan rekap pemakaian kartu.');
    }
  };

  const handleDeleteCardUsage = async (id: string) => {
    setError(null);
    try {
      await erpApi.deleteVehicleCardUsage(token, id);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus catatan pemakaian kartu.');
    }
  };

  const rfidRecords = useMemo(() => cardRecords.filter((r) => r.cardType === 'RFID'), [cardRecords]);
  const electronicRecords = useMemo(() => cardRecords.filter((r) => r.cardType === 'Elektronik'), [cardRecords]);
  const activeCardRecords = cardTab === 'RFID' ? rfidRecords : electronicRecords;

  const activeTabInitialTotal = activeCardRecords.reduce(
    (s, r) => s + (typeof r.initialBalance === 'number' ? r.initialBalance : r.amount),
    0,
  );
  const activeTabBalanceAfterTotal = activeCardRecords.reduce((s, r) => s + r.balanceAfter, 0);
  const activeTabFuel = activeCardRecords.reduce((s, r) => s + r.fuelLiters, 0);
  const activeTabPhotosCount = activeCardRecords.reduce((s, r) => s + (r.evidencePhotos?.length ?? 0), 0);

  // Analitik Penggunaan Kendaraan (dari seluruh rekap Kartu RFID & Elektronik)
  const filteredAnalyticsRecords = useMemo(() => {
    return cardRecords.filter((r) => {
      if (fltVeh !== 'ALL' && r.vehicleId !== fltVeh) return false;
      if (fltDriver !== 'ALL' && r.driver !== fltDriver) return false;
      if (fltCardType !== 'ALL' && r.cardType !== fltCardType) return false;
      return true;
    });
  }, [cardRecords, fltVeh, fltDriver, fltCardType]);

  const analyticsByVehicle = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of filteredAnalyticsRecords) {
      const label = `${r.plateNumber} — ${r.vehicleName}`;
      map.set(label, (map.get(label) ?? 0) + getUsageSpendAmount(r));
    }
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [filteredAnalyticsRecords]);

  const analyticsTotalCost = filteredAnalyticsRecords.reduce((s, r) => s + getUsageSpendAmount(r), 0);
  const analyticsTotalFuel = filteredAnalyticsRecords.reduce((s, r) => s + r.fuelLiters, 0);
  const driverFilterOptions = useMemo(
    () => Array.from(new Set(cardRecords.map((r) => r.driver).filter(Boolean))),
    [cardRecords],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B2C5F] dark:text-white">
            {sectionMode === 'usage'
              ? 'Rekap Pemakaian Kendaraan'
              : `Ceklist Kendaraan Operasional (${vehicles.length} Unit)`}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {sectionMode === 'usage'
              ? 'Rekapitulasi pemakaian Kartu RFID, Kartu Elektronik (E-Toll / Parkir), serta analitik penggunaan kendaraan operasional.'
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

      {/* ==================== MODE 2: REKAP PEMAKAIAN KENDARAAN ==================== */}
      {sectionMode === 'usage' && (
        <div className="space-y-6">
          {/* Toolbar: Export Excel + Catat Pemakaian (di bawah Export Excel) & Sub-sub-menu Kartu RFID / Elektronik di samping Export Excel */}
          <div className="flex flex-wrap items-start gap-3">
            <div className="flex flex-col items-start gap-2">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    cardTab === 'RFID' ? 'Rekap-Kartu-RFID-Kendaraan' : 'Rekap-Kartu-Elektronik-Kendaraan',
                    cardTab === 'RFID'
                      ? 'Rekap Pemakaian Kartu RFID Kendaraan Operasional'
                      : 'Rekap Pemakaian Kartu Elektronik Kendaraan Operasional',
                    cardTab === 'RFID'
                      ? [
                          'Kode',
                          'Plat Nomor',
                          'Kendaraan',
                          'Nomor Kartu',
                          'Driver',
                          'User',
                          'Tanggal',
                          'Lokasi / SPBU',
                          'Keperluan',
                          'Liter BBM',
                          'Saldo Awal (Rp)',
                          'Saldo Akhir (Rp)',
                          'Portal',
                          'Catatan / Bukti Dokumentasi',
                        ]
                      : [
                          'Kode',
                          'Plat Nomor',
                          'Kendaraan',
                          'Nomor Kartu',
                          'Driver',
                          'User',
                          'Tanggal',
                          'Lokasi Gerbang Tol / Parkir',
                          'Keperluan',
                          'Saldo Awal (Rp)',
                          'Saldo Akhir (Rp)',
                          'Portal',
                          'Catatan / Bukti Dokumentasi',
                        ],
                    activeCardRecords.map((r): Record<string, string | number> => {
                      const saldoAwal = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
                      const lokasiDisplay = r.locations?.length ? r.locations.join(', ') : r.location;
                      const fotoInfo =
                        r.evidencePhotos && r.evidencePhotos.length > 0
                          ? ` (${r.evidencePhotos.length} foto)`
                          : '';
                      return cardTab === 'RFID'
                        ? {
                            Kode: r.recordCode,
                            'Plat Nomor': r.plateNumber,
                            Kendaraan: r.vehicleName,
                            'Nomor Kartu': r.cardNumber,
                            Driver: r.driver,
                            User: r.user || '-',
                            Tanggal: r.usageDate,
                            'Lokasi / SPBU': lokasiDisplay,
                            Keperluan: r.purpose,
                            'Liter BBM': r.fuelLiters,
                            'Saldo Awal (Rp)': saldoAwal,
                            'Saldo Akhir (Rp)': r.balanceAfter,
                            Portal: r.portal || '-',
                            'Catatan / Bukti Dokumentasi': `${r.notes || '-'}${fotoInfo}`,
                          }
                        : {
                            Kode: r.recordCode,
                            'Plat Nomor': r.plateNumber,
                            Kendaraan: r.vehicleName,
                            'Nomor Kartu': r.cardNumber,
                            Driver: r.driver,
                            User: r.user || '-',
                            Tanggal: r.usageDate,
                            'Lokasi Gerbang Tol / Parkir': lokasiDisplay,
                            Keperluan: r.purpose,
                            'Saldo Awal (Rp)': saldoAwal,
                            'Saldo Akhir (Rp)': r.balanceAfter,
                            Portal: r.portal || '-',
                            'Catatan / Bukti Dokumentasi': `${r.notes || '-'}${fotoInfo}`,
                          };
                    }),
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold hover:brightness-[1.03]"
              >
                <Download className="w-3.5 h-3.5" />
                Export Excel
              </button>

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
            </div>

            <div className="glass-sunken p-1.5 rounded-2xl inline-flex flex-wrap gap-1.5 border border-white/80 dark:border-slate-700/60">
              <button
                type="button"
                onClick={() => setCardTab('RFID')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  cardTab === 'RFID'
                    ? 'btn-ocean shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                Pemakaian Kartu RFID ({rfidRecords.length})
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
                Pemakaian Kartu Elektronik ({electronicRecords.length})
              </button>
            </div>
          </div>

          {/* Ringkasan KPI untuk Sub-Sub-Menu Kartu Aktif */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Total Transaksi Kartu {cardTab}
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {activeCardRecords.length}
              </div>
            </div>
            {cardTab === 'RFID' ? (
              <div className="glass-raised rounded-2xl p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total BBM (RFID)</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#0077B6] dark:text-sky-400 mt-1">
                  {activeTabFuel.toLocaleString('id-ID')} L
                </div>
              </div>
            ) : (
              <div className="glass-raised rounded-2xl p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Saldo Akhir</div>
                <div className="text-xl font-bold font-mono tabular-nums text-[#0077B6] dark:text-sky-400 mt-1">
                  {formatIdr(activeTabBalanceAfterTotal)}
                </div>
              </div>
            )}
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Total Saldo Awal Kartu {cardTab}
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#00A859] mt-1">
                {formatIdr(activeTabInitialTotal)}
              </div>
            </div>
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Bukti Dokumentasi Foto</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#0B2C5F] dark:text-sky-300 mt-1">
                {activeTabPhotosCount} Foto
              </div>
            </div>
          </div>

          {/* Tabel Rekap Kartu RFID / Kartu Elektronik */}
          <div className="glass-raised rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Kode</th>
                  <th className="px-4 py-3 font-semibold">Kendaraan</th>
                  <th className="px-4 py-3 font-semibold">Nomor Kartu, Driver &amp; User</th>
                  <th className="px-4 py-3 font-semibold">
                    {cardTab === 'RFID' ? 'Tanggal & Lokasi SPBU' : 'Tanggal & Gerbang Tol / Parkir'}
                  </th>
                  <th className="px-4 py-3 font-semibold">Keperluan &amp; Catatan/Bukti</th>
                  <th className="px-4 py-3 font-semibold">
                    {cardTab === 'RFID' ? 'BBM & Saldo Awal/Akhir' : 'Saldo Awal & Akhir'}
                  </th>
                  <th className="px-4 py-3 font-semibold">Portal</th>
                  <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeCardRecords.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                      Belum ada catatan pemakaian Kartu {cardTab}. Klik tombol &ldquo;Catat Pemakaian Kartu {cardTab}&rdquo; untuk menambahkan data.
                    </td>
                  </tr>
                ) : (
                  activeCardRecords.map((r) => {
                    const saldoAwal = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
                    const locList =
                      r.locations && r.locations.length > 0
                        ? r.locations
                        : r.location
                        ? [r.location]
                        : [];
                    return (
                      <tr key={r.id} className="hover:bg-white/60 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono font-semibold text-[#1D63B8] dark:text-sky-400">
                          {r.recordCode}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.plateNumber}</div>
                          <div className="text-[11px] text-slate-500">{r.vehicleName}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                            {r.cardNumber || '-'}
                          </div>
                          <div className="text-[11px] text-slate-500">Driver: {r.driver || '-'}</div>
                          {r.user && <div className="text-[11px] text-slate-500">User: {r.user}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono text-slate-800 dark:text-slate-100">{r.usageDate}</div>
                          {locList.length === 0 ? (
                            <div className="text-[11px] text-slate-500">-</div>
                          ) : (
                            <div className="mt-0.5 space-y-0.5">
                              {locList.map((loc, idx) => (
                                <div key={idx} className="text-[11px] text-slate-600 dark:text-slate-300">
                                  {locList.length > 1 ? `${idx + 1}. ${loc}` : loc}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <div className="text-slate-800 dark:text-slate-100">{r.purpose || '-'}</div>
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
                        <td className="px-4 py-3 font-mono">
                          {cardTab === 'RFID' && (
                            <div className="text-[#0077B6] dark:text-sky-400 font-semibold">
                              {r.fuelLiters} L
                            </div>
                          )}
                          <div className="font-semibold text-slate-900 dark:text-white">
                            Awal: {formatIdr(saldoAwal)}
                          </div>
                          <div className="text-[11px] text-slate-500">Akhir: {formatIdr(r.balanceAfter)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                            {r.portal || '-'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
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
                          </div>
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl glass-ocean-header flex items-center justify-center text-white shadow-sm">
                  <BarChart3 className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                    Analitik Penggunaan Kendaraan
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ringkasan akumulasi pemakaian Kartu RFID &amp; Kartu Elektronik seluruh armada operasional.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter kendaraan"
                  value={fltVeh}
                  onChange={(e) => setFltVeh(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs font-medium"
                >
                  <option value="ALL">Semua Kendaraan</option>
                  {cardVehicleOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plateNumber} — {v.displayName}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter driver"
                  value={fltDriver}
                  onChange={(e) => setFltDriver(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs font-medium"
                >
                  <option value="ALL">Semua Pengemudi</option>
                  {driverFilterOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter jenis kartu"
                  value={fltCardType}
                  onChange={(e) => setFltCardType(e.target.value as 'ALL' | 'RFID' | 'Elektronik')}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs font-medium"
                >
                  <option value="ALL">Semua Jenis Kartu</option>
                  <option value="RFID">Kartu RFID</option>
                  <option value="Elektronik">Kartu Elektronik</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="glass-raised rounded-2xl p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Transaksi Pemakaian</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                  {filteredAnalyticsRecords.length} Transaksi
                </div>
              </div>
              <div className="glass-raised rounded-2xl p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Volume BBM (RFID)</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#0077B6] dark:text-sky-400 mt-1">
                  {analyticsTotalFuel.toLocaleString('id-ID')} Liter
                </div>
              </div>
              <div className="glass-raised rounded-2xl p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Biaya Pemakaian Kartu</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#00A859] mt-1">
                  {formatIdr(analyticsTotalCost)}
                </div>
              </div>
            </div>

            <div className="glass-raised rounded-2xl p-5">
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white mb-3">
                Biaya Pemakaian per Kendaraan
              </h3>
              {analyticsByVehicle.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500 py-6 text-center">
                  Belum ada data pemakaian kendaraan pada filter aktif.
                </p>
              ) : (
                <HorizontalBarBreakdown rows={analyticsByVehicle} valueFormatter={formatIdr} />
              )}
            </div>
          </section>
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
            className="w-full max-w-xl rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto"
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
                  {cardVehicleOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plateNumber} — {v.displayName}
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
                  value={cDate}
                  onChange={(e) => setCDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Portal
                </label>
                <input
                  type="text"
                  value={cPortal}
                  onChange={(e) => setCPortal(e.target.value)}
                  placeholder="Nama / referensi portal"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {cardTab === 'RFID' ? 'Lokasi SPBU / Pengisian' : 'Lokasi Gerbang Tol / Parkir'}
                  </label>
                  {cardTab === 'Elektronik' && (
                    <button
                      type="button"
                      onClick={handleAddLocationRow}
                      title="Tambah Lokasi Gerbang Tol / Parkir"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#0B2C5F] text-white text-[11px] font-bold hover:bg-[#14438A]"
                    >
                      <Plus className="w-3 h-3" />
                      Tambah
                    </button>
                  )}
                </div>

                {cardTab === 'RFID' ? (
                  <input
                    type="text"
                    value={cLocation}
                    onChange={(e) => setCLocation(e.target.value)}
                    placeholder="SPBU Pertamina Kuningan"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                ) : (
                  <div className="space-y-1.5">
                    {cLocations.map((loc, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={loc}
                          onChange={(e) => handleChangeLocationRow(idx, e.target.value)}
                          placeholder={`Lokasi ${idx + 1}: Gerbang Tol / Parkir`}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                        {idx === cLocations.length - 1 && (
                          <button
                            type="button"
                            onClick={handleAddLocationRow}
                            title="Tambah lokasi gerbang tol / parkir"
                            className="shrink-0 p-2 rounded-xl bg-sky-50 dark:bg-sky-950/50 text-[#0B2C5F] dark:text-sky-300 border border-sky-200 dark:border-sky-800 hover:bg-sky-100"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {cLocations.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveLocationRow(idx)}
                            title="Hapus baris lokasi"
                            className="shrink-0 p-2 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Keperluan / Tujuan
                </label>
                <input
                  type="text"
                  required
                  value={cPurpose}
                  onChange={(e) => setCPurpose(e.target.value)}
                  placeholder="Operasional pengantaran / rujukan pasien"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            <div className={`grid gap-2.5 ${cardTab === 'RFID' ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {cardTab === 'RFID' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    BBM (Liter)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={cFuelLiters}
                    onChange={(e) => setCFuelLiters(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Saldo Awal (Rp)
                </label>
                <input
                  type="number"
                  value={cInitialBalance}
                  onChange={(e) => setCInitialBalance(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Saldo Akhir (Rp)
                </label>
                <input
                  type="number"
                  value={cBalanceAfter}
                  onChange={(e) => setCBalanceAfter(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Catatan/Bukti Dokumentasi
              </label>
              <textarea
                rows={2}
                value={cNotes}
                onChange={(e) => setCNotes(e.target.value)}
                placeholder="Catatan Tambahan"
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
                  disabled={compressingGallery}
                  onClick={() => galleryInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-raised text-[#0B2C5F] dark:text-slate-100 text-xs font-semibold"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {compressingGallery ? 'Mengompresi...' : 'Tambah Dari Galeri'}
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
                  {cEvidencePhotos.length} foto terlampir · Tanpa batas jumlah · Auto-compress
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
              <button type="submit" className="btn-ocean px-4 py-2 rounded-xl text-xs font-semibold">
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
