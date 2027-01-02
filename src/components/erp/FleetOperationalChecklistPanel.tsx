import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  Eye,
  Gauge,
  Lock,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ChecklistItemStatus,
  FleetOperationalLogRecord,
  VehicleHygieneCategory,
  VehicleHygieneCheckState,
  VehicleHygieneShift,
  VehicleRecord,
} from '../../types/erp';
import { erpApi } from '../../utils/erpApi';
import { useRemoteRefresh } from '../../utils/useRemoteRefresh';
import {
  formatIsoToDdMmYyyy,
  getCurrentTransportationShift,
  getOperationalDateIso,
  getOperationalShiftStatus,
  getServiceOdometerIntervalKm,
  getTransportationShiftPhase,
  validateChecklistSubmission,
} from '../../utils/erpLogic';
import type { CompressedCameraPhoto } from '../../utils/imageCompress';
import {
  buildDefaultOperationalCheckItems,
  FLEET_HYGIENE_UNITS,
  formatChecklistStatusLabel,
  getOperationalStatusLabels,
  getOperationalTemplateSections,
  getVehiclePatentBarcode,
} from '../../utils/vehicleHygieneTemplates';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ChecklistBarcodeModal } from './ChecklistBarcodeModal';
import { QrCodeSvg } from './QrCodeSvg';
import { SignaturePad } from './SignaturePad';

interface FleetOperationalChecklistPanelProps {
  token: string;
  userName: string;
  mode?: 'operational' | 'ambulance';
  controlledCategory?: VehicleHygieneCategory;
  onCategoryChange?: (category: VehicleHygieneCategory) => void;
  selectedPlateNumber?: string;
  onPlateChange?: (plateNumber: string) => void;
  controlledDate?: string;
  onDateChange?: (isoDate: string) => void;
  controlledShift?: VehicleHygieneShift;
  onShiftChange?: (shift: VehicleHygieneShift) => void;
  readOnlyMode?: boolean;
  onSaved?: () => void | Promise<void>;
}

const MONTH_NAMES = [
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

const SHIFT_COLUMNS: Array<{
  key: VehicleHygieneShift;
  headerLabel: string;
  fullLabel: string;
  windowLabel: string;
}> = [
  { key: 'P', headerLabel: 'Pagi (P)', fullLabel: 'Pagi', windowLabel: '07:01 - 14:00' },
  { key: 'S', headerLabel: 'Siang (S)', fullLabel: 'Siang', windowLabel: '14:00 - 21:00' },
  { key: 'M', headerLabel: 'Malam (M)', fullLabel: 'Malam', windowLabel: '21:00 - 07:00' },
];

// Tanggal merah: libur nasional & cuti bersama 2026 (SKB 3 Menteri)
// + tanggal tetap tahun berikutnya.
const TANGGAL_MERAH = new Set([
  '2026-01-01', '2026-01-16', '2026-02-16', '2026-02-17', '2026-03-18',
  '2026-03-19', '2026-03-20', '2026-03-21', '2026-03-22', '2026-03-23',
  '2026-03-24', '2026-04-03', '2026-04-05', '2026-05-01', '2026-05-14',
  '2026-05-15', '2026-05-27', '2026-05-28', '2026-05-31', '2026-06-01',
  '2026-06-16', '2026-08-17', '2026-08-25', '2026-12-24', '2026-12-25',
  '2027-01-01', '2027-05-01', '2027-06-01', '2027-08-17', '2027-12-25',
]);

function isSundayOrTanggalMerah(isoDate: string): boolean {
  const clean = (isoDate || '').slice(0, 10);
  if (TANGGAL_MERAH.has(clean)) return true;
  const d = new Date(`${clean}T00:00:00`);
  return !Number.isNaN(d.getTime()) && d.getDay() === 0;
}

function getMonthLabel(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length < 2) return '';
  const m = Number(parts[1]) - 1;
  return `${MONTH_NAMES[m] ?? ''} ${parts[0]}`.trim();
}

function getUnitCardTitle(category: VehicleHygieneCategory): string {
  if (category === 'Motor') return 'Kartu Pemeriksaan Motor';
  if (category === 'Ambulance') return 'Kartu Pemeriksaan Ambulance';
  return 'Kartu Pemeriksaan Mobil';
}

function getUnitCategoryDisplay(category: VehicleHygieneCategory): string {
  if (category === 'Motor') return 'Motor Operasional';
  if (category === 'Ambulance') return 'Ambulance Medis';
  return 'Mobil Operasional';
}

export function FleetOperationalChecklistPanel({
  token,
  userName,
  mode = 'operational',
  controlledCategory,
  onCategoryChange,
  selectedPlateNumber,
  onPlateChange,
  controlledDate,
  onDateChange,
  controlledShift,
  onShiftChange,
  readOnlyMode = false,
  onSaved,
}: FleetOperationalChecklistPanelProps) {
  const [internalCategory, setInternalCategory] = useState<VehicleHygieneCategory>(
    mode === 'ambulance' ? 'Ambulance' : 'Mobil',
  );
  const category = controlledCategory ?? internalCategory;

  const [internalDate, setInternalDate] = useState<string>(() => getOperationalDateIso());
  const logDate = controlledDate ?? internalDate;

  const setLogDateSafe = useCallback(
    (nextDate: string) => {
      if (onDateChange) onDateChange(nextDate);
      else setInternalDate(nextDate);
    },
    [onDateChange],
  );
  void onCategoryChange;

  useEffect(() => {
    if (controlledCategory) return;
    setInternalCategory(mode === 'ambulance' ? 'Ambulance' : 'Mobil');
  }, [mode, controlledCategory]);

  const unitsForCategory = useMemo(() => FLEET_HYGIENE_UNITS[category] ?? [], [category]);
  const [selectedPlate, setSelectedPlate] = useState<string>(
    () => selectedPlateNumber || unitsForCategory[0]?.plateNumber || 'B 1362 CJC',
  );

  useEffect(() => {
    if (selectedPlateNumber && unitsForCategory.some((u) => u.plateNumber === selectedPlateNumber)) {
      setSelectedPlate(selectedPlateNumber);
      return;
    }
    if (!unitsForCategory.some((u) => u.plateNumber === selectedPlate)) {
      setSelectedPlate(unitsForCategory[0]?.plateNumber ?? '');
    }
  }, [unitsForCategory, selectedPlate, selectedPlateNumber]);

  useEffect(() => {
    if (selectedPlate) {
      onPlateChange?.(selectedPlate);
    }
  }, [selectedPlate, onPlateChange]);

  const selectedUnit = useMemo(
    () => unitsForCategory.find((u) => u.plateNumber === selectedPlate) ?? unitsForCategory[0],
    [unitsForCategory, selectedPlate],
  );

  // Default active shift follows real-time operational shift (07:01-14:00 P, 14:00-21:00 S, 21:00-07:00 M)
  const [internalShift, setInternalShift] = useState<VehicleHygieneShift>(
    () => controlledShift ?? getCurrentTransportationShift(),
  );
  const selectedShift = controlledShift ?? internalShift;
  const setSelectedShift = useCallback(
    (nextShift: VehicleHygieneShift) => {
      setInternalShift(nextShift);
      onShiftChange?.(nextShift);
    },
    [onShiftChange],
  );
  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  const [lastOpDate, setLastOpDate] = useState<string>(() => getOperationalDateIso());
  const [lastActiveShift, setLastActiveShift] = useState<VehicleHygieneShift>(() =>
    getCurrentTransportationShift(),
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      const currentNow = new Date();
      setNowTick(currentNow);
      const nextOpDate = getOperationalDateIso(currentNow);
      const nextShift = getCurrentTransportationShift(currentNow);
      if (nextOpDate !== lastOpDate) {
        setLastOpDate(nextOpDate);
        setLogDateSafe(nextOpDate);
        setSelectedShift(nextShift);
        setLastActiveShift(nextShift);
      } else if (nextShift !== lastActiveShift) {
        setLastActiveShift(nextShift);
        if (logDate === nextOpDate) {
          setSelectedShift(nextShift);
        }
      }
    }, 30_000);
    return () => window.clearInterval(id);
  }, [lastOpDate, lastActiveShift, logDate, setLogDateSafe, setSelectedShift]);

  const [logs, setLogs] = useState<FleetOperationalLogRecord[]>([]);
  const [fleetVehicles, setFleetVehicles] = useState<VehicleRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [items, setItems] = useState<VehicleHygieneCheckState[]>(() => buildDefaultOperationalCheckItems(category));
  const [odometerTerbaru, setOdometerTerbaru] = useState<string>('');
  const [generalNotes, setGeneralNotes] = useState<string>('');
  const [driverName, setDriverName] = useState('');
  const [staffGaName, setStaffGaName] = useState('');
  const [igdName, setIgdName] = useState('');
  const [driverSignature, setDriverSignature] = useState('');
  const [staffGaSignature, setStaffGaSignature] = useState('');
  const [igdSignature, setIgdSignature] = useState('');

  // Local dataUrl preview cache by attachmentId for instant visual display after camera capture
  const [photoPreviews, setPhotoPreviews] = useState<Record<string, string>>({});
  const [cameraTargetKey, setCameraTargetKey] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{ src: string; label: string } | null>(null);
  const [barcodeModalOpen, setBarcodeModalOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [dirtyAfterSave, setDirtyAfterSave] = useState(false);
  const [justSavedKey, setJustSavedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const patentBarcodeId = useMemo(
    () => selectedUnit?.barcodeId || getVehiclePatentBarcode(selectedPlate),
    [selectedUnit, selectedPlate],
  );

  const loadLogs = useCallback(async (silent = false) => {
    if (!selectedPlate) return;
    if (!silent) setLoading(true);
    try {
      const res = await erpApi.getFleetOperationalLogs(token, {
        logDate,
        category,
        plateNumber: selectedPlate,
      });
      setLogs(res.logs);
    } catch {
      if (!silent) setLogs([]);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token, logDate, category, selectedPlate]);

  const loadFleetVehicles = useCallback(async () => {
    try {
      const res = await erpApi.getFleet(token);
      setFleetVehicles(res.vehicles ?? []);
    } catch {
      setFleetVehicles([]);
    }
  }, [token]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    void loadFleetVehicles();
  }, [loadFleetVehicles]);

  const matchedFleetVehicle = useMemo(() => {
    const norm = (selectedPlate || '').trim().toUpperCase();
    return fleetVehicles.find((v) => v.plateNumber.trim().toUpperCase() === norm) ?? null;
  }, [fleetVehicles, selectedPlate]);

  const previousOdometer = useMemo(() => {
    const fromLogs = logs
      .filter((l) => l.plateNumber === selectedPlate && typeof l.odometer === 'number')
      .reduce((max, l) => Math.max(max, l.odometer || 0), 0);
    return Math.max(matchedFleetVehicle?.currentOdometer || 0, fromLogs);
  }, [logs, selectedPlate, matchedFleetVehicle]);
  const odometerCycleInfo = useMemo(() => {
    const intervalKm = getServiceOdometerIntervalKm(
      matchedFleetVehicle?.vehicleType || category,
    );
    const baselineOdo =
      matchedFleetVehicle?.lastServiceOdometer ?? matchedFleetVehicle?.currentOdometer ?? 0;
    const targetOdo =
      matchedFleetVehicle?.targetServiceOdometer &&
      matchedFleetVehicle.targetServiceOdometer > baselineOdo
        ? matchedFleetVehicle.targetServiceOdometer
        : baselineOdo + intervalKm;
    const currentReading = Number(odometerTerbaru) || 0;
    const deltaKm = Math.max(0, currentReading - baselineOdo);
    const reachedTarget = currentReading > 0 && (currentReading >= targetOdo || deltaKm >= intervalKm);
    return {
      intervalKm,
      baselineOdo,
      targetOdo,
      currentReading,
      deltaKm,
      reachedTarget,
    };
  }, [matchedFleetVehicle, category, odometerTerbaru]);

  const logByShift = useMemo(() => {
    const map: Partial<Record<VehicleHygieneShift, FleetOperationalLogRecord>> = {};
    for (const log of logs) {
      if (log.plateNumber === selectedPlate && log.vehicleCategory === category) {
        map[log.shift] = log;
      }
    }
    return map;
  }, [logs, selectedPlate, category]);

  // Hydrate active shift editor whenever saved log / shift / plate / category changes
  useEffect(() => {
    const baseItems = buildDefaultOperationalCheckItems(category);
    const activeLog = logByShift[selectedShift];
    if (activeLog) {
      const savedByKey = new Map(activeLog.items.map((it) => [it.key, it]));
      setItems(
        baseItems.map((b) => {
          const match = savedByKey.get(b.key);
          const resolvedStatus: ChecklistItemStatus | undefined =
            match?.status ?? (match?.checked ? 'B' : undefined);
          return {
            ...b,
            checked: resolvedStatus === 'B',
            status: resolvedStatus,
            findingNote: match?.findingNote ?? '',
            findingPhotoId: match?.findingPhotoId ?? '',
            findingPhotoName: match?.findingPhotoName ?? '',
          };
        }),
      );
      setOdometerTerbaru(
        typeof activeLog.odometer === 'number' && activeLog.odometer > 0
          ? String(activeLog.odometer)
          : matchedFleetVehicle?.currentOdometer
            ? String(matchedFleetVehicle.currentOdometer)
            : '',
      );
      setGeneralNotes(activeLog.generalNotes ?? '');
      setDriverName(activeLog.driverParaf || activeLog.picName || '');
      setStaffGaName(activeLog.staffGaParaf || '');
      setIgdName(activeLog.igdParaf || '');
      setDriverSignature(activeLog.signatureData || '');
      setStaffGaSignature(activeLog.staffGaSignatureData || '');
      setIgdSignature(activeLog.igdSignatureData || '');
    } else {
      setItems(baseItems);
      setOdometerTerbaru(
        matchedFleetVehicle?.currentOdometer ? String(matchedFleetVehicle.currentOdometer) : '',
      );
      setGeneralNotes('');
      setDriverName('');
      setStaffGaName('');
      setIgdName('');
      setDriverSignature('');
      setStaffGaSignature('');
      setIgdSignature('');
    }
    setDirtyAfterSave(false);
    setDirtyAfterSave(false);
    setFeedback(null);
  }, [logByShift, selectedShift, category, selectedPlate, userName, matchedFleetVehicle?.currentOdometer]);

  const sections = useMemo(() => getOperationalTemplateSections(category), [category]);
  const activeShiftStatus = useMemo(
    () => getOperationalShiftStatus(selectedShift, logDate, nowTick),
    [selectedShift, logDate, nowTick],
  );
  const isAmbulance = category === 'Ambulance';
  // Ambulance semua shift P/S/M: TTD Kanit/PJ IGD tidak wajib saat Simpan. Jika ceklist
  // sudah tersimpan tetapi TTD Kanit/PJ IGD belum terisi, mode edit hanya
  // untuk bagian TTD Kanit/PJ IGD; kolom pemeriksaan A-C terlock.
  const savedActiveLog = logByShift[selectedShift];
  const isIgdEditOnly = Boolean(
    isAmbulance && savedActiveLog && !savedActiveLog.igdSignatureData,
  );
  const isStaffGaEditOnly = Boolean(savedActiveLog && selectedShift === 'P' && !isSundayOrTanggalMerah(logDate) && !savedActiveLog.staffGaSignatureData);
  const isLocked = activeShiftStatus.locked || readOnlyMode || isIgdEditOnly || isStaffGaEditOnly || Boolean(savedActiveLog);
  const isIgdLocked = activeShiftStatus.locked || readOnlyMode;
  const isStaffGaLocked = activeShiftStatus.locked || readOnlyMode;
  // Aturan TTD Dokumentasi & Validasi Pemeriksaan:
  // Senin-Sabtu: Driver (Pagi/Siang/Malam) + HK/Staff GA (Pagi saja);
  // Ambulance ditambah Kanit/PJ IGD (Pagi/Siang/Malam).
  // Minggu/tanggal merah: tanpa HK/Staff GA.
  const staffGaRequired = !isSundayOrTanggalMerah(logDate) && selectedShift === 'P';

  // Log shift dari perangkat/tab lain langsung tampil. Refresh ditunda
  // selama editor berisi editan belum tersimpan (item/TTD/nama/catatan/
  // odometer berbeda dari log tersimpan) karena hydrate editor menimpa
  // isian dari log aktif.
  const editorDirty =
    dirtyAfterSave ||
    items.some((it) => it.status || it.findingNote || it.findingPhotoId) !==
      Boolean(savedActiveLog?.items?.some((it) => it.status || it.checked || it.findingNote || it.findingPhotoId)) ||
    driverSignature !== (savedActiveLog?.signatureData || '') ||
    staffGaSignature !== (savedActiveLog?.staffGaSignatureData || '') ||
    igdSignature !== (savedActiveLog?.igdSignatureData || '') ||
    driverName !== (savedActiveLog?.driverParaf || savedActiveLog?.picName || '') ||
    staffGaName !== (savedActiveLog?.staffGaParaf || '') ||
    igdName !== (savedActiveLog?.igdParaf || '') ||
    generalNotes !== (savedActiveLog?.generalNotes ?? '') ||
    odometerTerbaru !==
      (savedActiveLog?.odometer && savedActiveLog.odometer > 0
        ? String(savedActiveLog.odometer)
        : matchedFleetVehicle?.currentOdometer
          ? String(matchedFleetVehicle.currentOdometer)
          : '');
  useRemoteRefresh(
    async () => {
      await loadLogs(true);
      await loadFleetVehicles();
    },
    { canRefresh: () => !saving && !cameraTargetKey && !editorDirty },
  );

  const validation = useMemo(
    () =>
      validateChecklistSubmission(
        items,
        driverSignature,
        staffGaSignature,
        isAmbulance && isIgdEditOnly,
        igdSignature,
        staffGaRequired && isStaffGaEditOnly,
      ),
    [items, driverSignature, staffGaSignature, isAmbulance, igdSignature, staffGaRequired, selectedShift, isIgdEditOnly, isStaffGaEditOnly],
  );

  const itemByKey = useMemo(() => {
    const map = new Map<string, VehicleHygieneCheckState>();
    for (const it of items) map.set(it.key, it);
    return map;
  }, [items]);

  const setItemStatus = (key: string, nextStatus: ChecklistItemStatus) => {
    if (isLocked) return;
    setItems((prev) =>
      prev.map((it) => {
        if (it.key !== key) return it;
        const isPositive = nextStatus === 'B';
        return {
          ...it,
          status: nextStatus,
          checked: isPositive,
          ...(isPositive
            ? { findingNote: '', findingPhotoId: '', findingPhotoName: '' }
            : {}),
        };
      }),
    );
    setDirtyAfterSave(true);
    setFeedback(null);
  };

  const setItemFindingNote = (key: string, note: string) => {
    if (isLocked) return;
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, findingNote: note } : it)));
    setDirtyAfterSave(true);
    setFeedback(null);
  };

  const clearItemFindingPhoto = (key: string) => {
    if (isLocked) return;
    setItems((prev) =>
      prev.map((it) =>
        it.key === key ? { ...it, findingPhotoId: '', findingPhotoName: '' } : it,
      ),
    );
    setDirtyAfterSave(true);
    setFeedback(null);
  };

  // Hydrate persisted finding photo thumbnails via authenticated getAttachment API
  useEffect(() => {
    const missingIds = items
      .map((it) => it.findingPhotoId)
      .filter((id): id is string => Boolean(id && !photoPreviews[id]));
    if (missingIds.length === 0) return;

    let cancelled = false;
    const loadMissing = async () => {
      for (const attId of missingIds) {
        try {
          const att = await erpApi.getAttachment(token, attId);
          if (!cancelled && att.dataBase64) {
            const src = att.dataBase64.startsWith('data:')
              ? att.dataBase64
              : `data:${att.mimeType || 'image/jpeg'};base64,${att.dataBase64}`;
            setPhotoPreviews((prev) => ({ ...prev, [attId]: src }));
          }
        } catch {
          // ignore unavailable attachment
        }
      }
    };
    void loadMissing();
    return () => {
      cancelled = true;
    };
  }, [items, photoPreviews, token]);

  const handleCameraPhotoCaptured = async (photo: CompressedCameraPhoto) => {
    if (!cameraTargetKey) return;
    const targetKey = cameraTargetKey;
    const uploaded = await erpApi.uploadAttachment(token, {
      entityType: 'fleet_operational',
      entityId: `${selectedPlate}-${logDate}-${selectedShift}-${targetKey}`,
      fileName: photo.fileName,
      mimeType: photo.mimeType,
      dataBase64: photo.base64,
    });
    setPhotoPreviews((prev) => ({ ...prev, [uploaded.id]: photo.dataUrl }));
    setItems((prev) =>
      prev.map((it) =>
        it.key === targetKey
          ? {
              ...it,
              findingPhotoId: uploaded.id,
              findingPhotoName: uploaded.fileName,
            }
          : it,
      ),
    );
    setDirtyAfterSave(true);
    setFeedback(null);
  };

  const resolvePhotoUrl = (attachmentId: string): string => {
    return photoPreviews[attachmentId] ?? '';
  };

  const currentShiftKey = `${selectedPlate}|${logDate}|${selectedShift}`;

  const handleSave = async () => {
    if (isIgdEditOnly ? isIgdLocked : isStaffGaEditOnly ? isStaffGaLocked : isLocked) {
      setFeedback({
        type: 'err',
        text: activeShiftStatus.reason || `Shift ${selectedShift} (${formatIsoToDdMmYyyy(logDate)}) terkunci otomatis.`,
      });
      return;
    }

    if (!validation.valid) {
      setFeedback({
        type: 'err',
        text:
          validation.errorMessage ??
          'Status tetap "Belum Melakukan Ceklist": lengkapi seluruh item pemeriksaan, keterangan & foto temuan, serta tanda tangan digital.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const findingPhotos = items
        .filter((it) => (it.status === 'R' || it.status === 'T/A') && it.findingPhotoId)
        .slice(0, 2)
        .map((it) => ({
          attachmentId: it.findingPhotoId!,
          fileName: it.findingPhotoName || `Temuan ${it.label}`,
        }));

      const findingSummary = items
        .filter((it) => (it.status === 'R' || it.status === 'T/A') && it.findingNote?.trim())
        .map((it) => `${it.label}: ${it.findingNote?.trim()}`)
        .join(' | ')
        .slice(0, 500);

      const parsedOdo = Number(odometerTerbaru);
      if (parsedOdo > 0 && previousOdometer > 0 && parsedOdo < previousOdometer) {
        setFeedback({ type: 'err', text: `Odometer KM tidak boleh kurang dari odometer KM sebelumnya (${previousOdometer.toLocaleString('id-ID')} km).` });
        return;
      }
      const saveRes = await erpApi.saveFleetOperationalLog(token, {
        logDate,
        vehicleCategory: category,
        plateNumber: selectedPlate,
        vehicleBrand: selectedUnit?.brandModel ?? '',
        manufactureYear: selectedUnit?.year ?? '',
        monthLabel: getMonthLabel(logDate),
        shift: selectedShift,
        items,
        driverParaf: driverName.trim() || userName,
        staffGaParaf: staffGaRequired ? staffGaName.trim() : '',
        staffGaSignatureData: staffGaRequired ? staffGaSignature : '',
        igdParaf: isAmbulance ? igdName.trim() : '',
        igdSignatureData: isAmbulance ? igdSignature : '',
        picName: driverName.trim() || userName,
        signatureData: driverSignature,
        odometer: Number.isFinite(parsedOdo) && parsedOdo > 0 ? Math.round(parsedOdo) : undefined,
        notes: findingSummary,
        generalNotes: generalNotes.trim(),
        photoAttachments: findingPhotos,
      });

      const autoAction = saveRes.serviceAutomation?.action;
      const autoNote =
        autoAction === 'created'
          ? ' Odometer mencapai target servis — 1 jadwal "Jatuh Tempo / Perlu Servis" & notifikasi lonceng otomatis dibuat.'
          : autoAction === 'updated'
            ? ' Nilai KM Saat Ini & notifikasi "Jatuh Tempo / Perlu Servis" aktif berhasil diperbarui tanpa duplikasi.'
            : '';

      setJustSavedKey(currentShiftKey);
      setDirtyAfterSave(false);
      setFeedback({
        type: 'ok',
        text: `Checklist ${selectedPlate} Shift ${selectedShift} (${formatIsoToDdMmYyyy(logDate)}) berhasil disimpan dan tervalidasi.${autoNote}`,
      });
      await Promise.all([loadLogs(), loadFleetVehicles()]);
      await onSaved?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan checklist operasional.',
      });
    } finally {
      setSaving(false);
    }
  };

  const activeShiftSaved = Boolean(logByShift[selectedShift]);
  const isButtonShowingSaved = (activeShiftSaved || justSavedKey === currentShiftKey) && !dirtyAfterSave;
  const activeCameraItem = cameraTargetKey ? itemByKey.get(cameraTargetKey) : null;
  const displayOfficer = driverName.trim() || logByShift[selectedShift]?.driverParaf || '-';

  const keteranganOptionalRow = (
  <tr className="bg-slate-50/75 dark:bg-slate-800/50">
    <td className="px-4 py-3 align-middle">
      <label
        htmlFor="checklist-keterangan-optional"
        className="text-xs font-extrabold text-slate-900 dark:text-white"
      >
        Keterangan (Optional)
      </label>
      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
        Catatan tambahan pemeriksaan {category.toLowerCase()}
      </div>
    </td>
    <td colSpan={4} className="px-3 py-2.5 align-middle">
      <textarea
        id="checklist-keterangan-optional"
        rows={2}
        disabled={isLocked}
        value={generalNotes}
        onChange={(e) => {
          setGeneralNotes(e.target.value);
          setDirtyAfterSave(true);
          setFeedback(null);
        }}
        placeholder="Tambahkan keterangan tambahan jika diperlukan (opsional)..."
        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300/85 dark:border-slate-600 text-xs font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40 disabled:opacity-60 resize-y"
      />
    </td>
  </tr>
  );

  return (
    <div className="space-y-5">
      {/* ==================== BANNER HEADER + METADATA "KARTU PEMERIKSAAN MOBIL" ==================== */}
      <div className="rounded-3xl overflow-hidden bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-white/70 dark:border-slate-700/70 shadow-[0_12px_36px_-12px_rgba(13,59,122,0.18)]">
        {/* Mayapada Blue Navy -> Ocean Blue -> Bright Green Gradient Banner + Square QR Barcode at Right Corner */}
        <div className="bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#00A859] px-5 sm:px-6 py-4 text-white">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-white/95 shadow-md flex items-center justify-center p-1.5 shrink-0">
                <img
                  src="/assets/aistudio/logo_mayapada_684a4f40.png"
                  alt="Mayapada Hospital"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <h3 className="text-lg sm:text-xl font-extrabold tracking-tight leading-tight">
                  {getUnitCardTitle(category)}
                </h3>
                <p className="text-xs sm:text-[13px] text-white/90 font-medium mt-0.5">
                  Rekap Kesiapan &amp; Fungsi Armada Harian
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setBarcodeModalOpen(true)}
              data-testid="patent-barcode-badge"
              title={`Barcode Paten ${patentBarcodeId} — Klik untuk melihat & mencetak Stiker Barcode`}
              aria-label={`Barcode ${patentBarcodeId}`}
              className="w-16 h-16 aspect-square p-1.5 rounded-xl bg-white/95 hover:bg-white shadow-md hover:shadow-lg border border-white/85 flex items-center justify-center shrink-0 transition-transform hover:scale-[1.03] cursor-pointer"
            >
              <QrCodeSvg
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/?qrChecklist=${category === 'Ambulance' ? 'operasional-ambulance' : 'operasional-kendaraan'}&plate=${encodeURIComponent(selectedPlate)}&cat=${encodeURIComponent(category)}`}
                size={52}
              />
            </button>
          </div>
        </div>

        {/* 2-Column Frosted Glass Metadata Grid */}
        <div className="p-4 sm:p-5 bg-gradient-to-b from-slate-50/75 to-white/70 dark:from-slate-900/70 dark:to-slate-950/60">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Left Column */}
            <div className="rounded-2xl bg-white/75 dark:bg-slate-800/60 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/70 p-4 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Nomor Polisi</span>
                <span
                  data-testid="kartu-nomor-polisi"
                  className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-wide tabular-nums"
                >
                  {selectedPlate || '-'}
                </span>
              </div>

              <div className="h-px bg-slate-200/70 dark:bg-slate-700/60" />

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Kategori Unit</span>
                <span className="text-xs sm:text-sm font-bold text-[#0D3B7A] dark:text-sky-300">
                  {getUnitCategoryDisplay(category)}
                </span>
              </div>

              <div className="h-px bg-slate-200/70 dark:bg-slate-700/60" />

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Petugas Shift {selectedShift}
                </span>
                <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[200px]">
                  {displayOfficer}
                </span>
              </div>
            </div>

            {/* Right Column */}
            <div className="rounded-2xl bg-white/75 dark:bg-slate-800/60 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/70 p-4 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  Jenis / Merek
                  <Lock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                </span>
                <input
                  type="text"
                  readOnly
                  aria-label="Jenis / Merek (Terkunci otomatis)"
                  value={selectedUnit?.brandModel ?? '-'}
                  className="text-right text-xs sm:text-sm font-bold text-slate-900 dark:text-white bg-slate-100/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700 rounded-lg px-2.5 py-1 w-44 sm:w-52 cursor-not-allowed select-none"
                />
              </div>

              <div className="h-px bg-slate-200/70 dark:bg-slate-700/60" />

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  Tahun Pembuatan
                  <Lock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                </span>
                <input
                  type="text"
                  readOnly
                  aria-label="Tahun Pembuatan (Terkunci otomatis)"
                  value={selectedUnit?.year ?? '-'}
                  className="text-right text-xs sm:text-sm font-bold text-slate-900 dark:text-white bg-slate-100/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700 rounded-lg px-2.5 py-1 w-28 cursor-not-allowed select-none tabular-nums"
                />
              </div>

              <div className="h-px bg-slate-200/70 dark:bg-slate-700/60" />

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#1D63B8]" />
                  Tanggal
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
                    {formatIsoToDdMmYyyy(logDate)}
                  </span>
                  <MayapadaDatePicker aria-label="Pilih Tanggal Pemeriksaan" value={logDate} onChange={(val) => {
                      if (val) setLogDateSafe(val);
                    }} className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300/80 dark:border-slate-600 text-[11px] font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40" />
                </div>
              </div>
            </div>
          </div>

          {/* Active Shift Selector Bar + Completion Status (NO "Set Semua Baik (B)" button) */}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {activeShiftSaved ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Shift {selectedShift} Sudah Diceklis
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Belum Melakukan Ceklist
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ==================== AUTOLOCK BANNER (SEMUA ROLE: SUPER ADMIN, ADMIN, USER) ==================== */}
      {activeShiftStatus.locked && (
        <div className="rounded-2xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-700/60 px-4 py-3 text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2.5 shadow-sm">
          <Lock className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>Autolock Aktif:</strong> {activeShiftStatus.reason}. Pengisian ceklist (Super Admin, Admin, dan User) hanya dapat dilakukan saat shift yang sedang berlangsung.
          </span>
        </div>
      )}

      {/* ==================== 5-COLUMN 3-SHIFT INTERACTIVE CHECKLIST TABLE ==================== */}
      <div className="rounded-3xl overflow-hidden bg-white/82 dark:bg-slate-900/82 backdrop-blur-xl border border-white/70 dark:border-slate-700/70 shadow-[0_12px_36px_-14px_rgba(13,59,122,0.16)]">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[920px]">
            <thead>
              <tr className="bg-gradient-to-r from-[#0D3B7A] via-[#154F9C] to-[#1D63B8] text-white">
                <th className="px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider w-[28%]">
                  ITEM CHECK
                </th>
                {SHIFT_COLUMNS.map((sc) => {
                  const isActiveCol = selectedShift === sc.key;
                  const isSaved = Boolean(logByShift[sc.key]);
                  const colStatus = getOperationalShiftStatus(sc.key, logDate, nowTick);
                  const opTodayStr = getOperationalDateIso(nowTick);
                  const colPhase =
                    logDate < opTodayStr
                      ? 'elapsed'
                      : logDate > opTodayStr
                        ? 'upcoming'
                        : getTransportationShiftPhase(sc.key, nowTick);

                  const isDraft = Boolean(logByShift[sc.key] && sc.key === 'P' && !logByShift[sc.key]?.staffGaSignatureData);
                  const headerColorCls = isDraft
                    ? 'bg-blue-600 text-white'
                    : isSaved
                    ? 'bg-[#00A859] text-white'
                    : colPhase === 'elapsed' || colPhase === 'active'
                      ? 'bg-[#DC2626] text-white'
                      : 'bg-slate-500/90 text-slate-100';

                  return (
                    <th
                      key={sc.key}
                      onClick={() => setSelectedShift(sc.key)}
                      title={`${sc.headerLabel} (${sc.windowLabel}) — ${isSaved ? 'Sudah Terisi' : colPhase === 'upcoming' ? 'Belum Masuk Waktu Shift' : 'Belum Terisi'} ${colStatus.locked ? '(Terkunci Otomatis)' : '(Aktif)'}`}
                      className={`px-3 py-3 text-center cursor-pointer transition-all w-[15%] border-l border-white/20 ${headerColorCls} ${
                        isActiveCol ? 'ring-2 ring-inset ring-white/80' : 'hover:brightness-110'
                      }`}
                    >
                      <div className="text-xs font-extrabold tracking-wide whitespace-nowrap inline-flex items-center justify-center gap-1">
                        {colStatus.locked && <Lock className="w-3 h-3 shrink-0 opacity-90" />}
                        <span>{sc.headerLabel}</span>
                      </div>
                      <div className="text-[10px] text-white/90 font-medium mt-0.5 whitespace-nowrap">
                        {sc.windowLabel} {isDraft ? '· Draft' : isSaved ? '· ✓' : colPhase === 'upcoming' ? '· Belum' : '· Belum Isi'}
                      </div>
                    </th>
                  );
                })}
                <th className="px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider w-[27%]">
                  Keterangan &amp; Bukti Foto (Temuan)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {loading && logs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                    Memuat data pemeriksaan armada...
                  </td>
                </tr>
              )}

              {sections.map((sectionGroup, secIdx) => {
                const labels = getOperationalStatusLabels(sectionGroup.section);
                const odometerAfterSectionIdx = category === 'Motor' ? 2 : sections.length - 1;
                return (
                  <Fragment key={sectionGroup.section}>
                    <SectionTableRows
                      groupIndex={secIdx + 1}
                      sectionTitle={sectionGroup.section}
                      templateItems={sectionGroup.items}
                      itemByKey={itemByKey}
                      selectedShift={selectedShift}
                      logByShift={logByShift}
                      positiveLabel={labels.positiveLabel}
                      positiveCode={labels.positiveCode}
                      negativeLabel={labels.negativeLabel}
                      negativeCode={labels.negativeCode}
                      isLocked={isLocked}
                      onSelectStatus={setItemStatus}
                      onChangeFindingNote={setItemFindingNote}
                      onOpenCamera={(key) => setCameraTargetKey(key)}
                      onClearPhoto={clearItemFindingPhoto}
                      resolvePhotoUrl={resolvePhotoUrl}
                      onPreviewPhoto={(src, label) => setLightboxPhoto({ src, label })}
                    />
                    {secIdx === odometerAfterSectionIdx && (
                      <>
                        <tr className="bg-slate-50/90 dark:bg-slate-800/65">
                          <td className="px-4 py-3 align-middle">
                            <label
                              htmlFor="checklist-odometer-terbaru"
                              className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white"
                            >
                              <Gauge className="w-4 h-4 text-[#0D3B7A] dark:text-sky-300 shrink-0" />
                              <span>Odometer Terbaru Saat Ceklist (KM)</span>
                            </label>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Servis Terakhir:{' '}
                              <strong className="font-mono text-slate-700 dark:text-slate-200">
                                {odometerCycleInfo.baselineOdo.toLocaleString('id-ID')} km
                              </strong>{' '}
                              · Target Odo Servis:{' '}
                              <strong className="font-mono text-[#0D3B7A] dark:text-sky-300">
                                {odometerCycleInfo.targetOdo.toLocaleString('id-ID')} km
                              </strong>{' '}
                              (+{odometerCycleInfo.intervalKm.toLocaleString('id-ID')} km)
                            </div>
                          </td>
                          <td colSpan={3} className="px-3 py-2.5 align-middle">
                            <div className="flex items-center justify-center gap-2">
                              <input
                                id="checklist-odometer-terbaru"
                                type="number"
                                disabled={isLocked}
                                value={odometerTerbaru}
                                onChange={(e) => {
                                  setOdometerTerbaru(e.target.value);
                                  setDirtyAfterSave(true);
                                  setFeedback(null);
                                }}
                                placeholder="Masukkan KM terbaru"
                                min={previousOdometer || 0}
                                className="w-40 sm:w-44 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300/85 dark:border-slate-600 text-right font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40 disabled:opacity-60"
                              />
                              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">KM</span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 align-middle">
                            {odometerCycleInfo.reachedTarget ? (
                              <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Odometer mencapai/melewati target servis — status &ldquo;Jatuh Tempo / Perlu Servis&rdquo; akan diperbarui otomatis.
                                </span>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                Interval servis +{odometerCycleInfo.intervalKm.toLocaleString('id-ID')} km
                              </span>
                            )}
                          </td>
                        </tr>
                        {category !== 'Motor' && keteranganOptionalRow}
                      </>
                    )}
                    {category === 'Motor' && secIdx === sections.length - 1 && keteranganOptionalRow}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ==================== DOKUMENTASI & VALIDASI PEMERIKSAAN — SHIFT X ==================== */}
      <div className="rounded-3xl bg-white/82 dark:bg-slate-900/82 backdrop-blur-xl border border-white/70 dark:border-slate-700/70 shadow-[0_10px_30px_-12px_rgba(13,59,122,0.16)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm sm:text-base font-extrabold text-[#0D3B7A] dark:text-white">
              Dokumentasi &amp; Validasi Pemeriksaan — Shift {selectedShift}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Seluruh item wajib terisi 100%, setiap temuan wajib disertai keterangan + foto kamera langsung, serta tanda tangan digital{' '}
              {isAmbulance
                ? staffGaRequired
                  ? 'Driver, HK/Staff GA (Pagi), dan Kanit/PJ IGD'
                  : 'Driver dan Kanit/PJ IGD'
                : staffGaRequired
                  ? 'Driver dan HK/Staff GA (Pagi)'
                  : 'Driver'}
              .
            </p>
          </div>
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-xl bg-[#1D63B8]/10 text-[#0D3B7A] dark:text-sky-300 border border-[#1D63B8]/20">
            {selectedPlate} · {formatIsoToDdMmYyyy(logDate)}
          </span>
        </div>

        <div
          className={`grid grid-cols-1 gap-4 ${
            isAmbulance
              ? staffGaRequired
                ? 'md:grid-cols-3'
                : 'md:grid-cols-2'
              : staffGaRequired
                ? 'md:grid-cols-2'
                : 'md:grid-cols-1 max-w-xl'
          }`}
        >
          {/* Card 1: TTD DIGITAL DRIVER */}
          <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#0D3B7A] dark:text-sky-300">
                TTD DIGITAL DRIVER
              </span>
              {driverSignature ? (
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Terisi</span>
              ) : (
                <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">Wajib</span>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Nama Driver / Petugas
              </label>
              <input
                type="text"
                disabled={isLocked}
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder="Nama lengkap driver"
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/35 disabled:opacity-60"
              />
            </div>
            <SignaturePad
              label="Tanda Tangan Digital"
              value={driverSignature}
              onChange={setDriverSignature}
              disabled={isLocked}
            />
          </div>

          {/* Card 2: TTD STAFF GA (Senin-Sabtu, Pagi saja) */}
          {staffGaRequired && (
          <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#00A859] dark:text-emerald-400">
                TTD STAFF GA
              </span>
              {staffGaSignature ? (
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Terisi</span>
              ) : isStaffGaEditOnly ? (
                <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">Wajib</span>
              ) : (
                <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">Wajib</span>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Nama Staff GA Pemeriksa
              </label>
              <input
                type="text"
                disabled={isStaffGaEditOnly ? isStaffGaLocked : isLocked}
                value={staffGaName}
                onChange={(e) => setStaffGaName(e.target.value)}
                placeholder="Nama staff GA"
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#00A859]/35 disabled:opacity-60"
              />
            </div>
            <SignaturePad
              label="Tanda Tangan Digital"
              value={staffGaSignature}
              onChange={setStaffGaSignature}
              disabled={isStaffGaEditOnly ? isStaffGaLocked : isLocked}
            />
          </div>
          )}

          {isAmbulance && (
            <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#0D3B7A] dark:text-sky-300">
                  TTD DIGITAL KANIT/PJ IGD
                </span>
                {igdSignature ? (
                  <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Terisi</span>
                ) : !isIgdEditOnly ? (
                  <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">Tidak Wajib</span>
                ) : (
                  <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">Wajib</span>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Nama Kanit / PJ IGD
                </label>
                <input
                  type="text"
                  disabled={isIgdLocked}
                  value={igdName}
                  onChange={(e) => setIgdName(e.target.value)}
                  placeholder="Nama Kanit / PJ IGD"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/35 disabled:opacity-60"
                />
              </div>
              <SignaturePad
                label="Tanda Tangan Digital"
                value={igdSignature}
                onChange={setIgdSignature}
                disabled={isIgdLocked}
              />
            </div>
          )}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-start gap-2.5 border ${
              feedback.type === 'ok'
                ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Save Bar */}
        {readOnlyMode ? (
          <div className="flex items-center justify-between gap-2 pt-1 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 rounded-2xl px-4 py-2.5">
            <span>Mode Melihat aktif — tampilan hanya baca (read-only).</span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {validation.valid ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  Semua persyaratan terpenuhi — siap disimpan untuk Shift {selectedShift}.
                </span>
              ) : (
                <span>
                  Lengkapi <strong>{validation.unfilledKeys.length}</strong> item belum diisi,{' '}
                  <strong>{validation.missingFindingNoteKeys.length}</strong> keterangan temuan,{' '}
                  <strong>{validation.missingFindingPhotoKeys.length}</strong> foto temuan, dan TTD digital yang wajib.
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={saving || (isIgdEditOnly ? isIgdLocked : isStaffGaEditOnly ? isStaffGaLocked : isLocked)}
              onClick={handleSave}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl text-white text-xs sm:text-sm font-bold shadow-lg transition-all disabled:opacity-50 ${
                isButtonShowingSaved
                  ? 'bg-[#00A859] shadow-[#00A859]/25'
                  : 'bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#00A859] hover:brightness-105 shadow-[#0D3B7A]/20'
              }`}
            >
              {isButtonShowingSaved ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              {saving ? 'Menyimpan...' : isButtonShowingSaved ? 'Disimpan' : `Simpan Checklist Shift ${selectedShift}`}
            </button>
          </div>
        )}
      </div>

      {/* ==================== CAMERA-ONLY MODAL (AUTO-COMPRESS, NO GALLERY) ==================== */}
      <CameraCaptureModal
        open={Boolean(cameraTargetKey)}
        title={activeCameraItem ? `Foto Temuan — ${activeCameraItem.label}` : 'Ambil Foto Bukti Temuan'}
        subtitle={`${selectedPlate} · Shift ${selectedShift} · Kamera Langsung + Auto-Compress`}
        filePrefix={`temuan_${selectedPlate}_${selectedShift}`}
        onClose={() => setCameraTargetKey(null)}
        onCapture={handleCameraPhotoCaptured}
      />

      {/* ==================== PHOTO LIGHTBOX PREVIEW ==================== */}
      {lightboxPhoto && lightboxPhoto.src && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-md p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="max-w-2xl w-full rounded-3xl overflow-hidden bg-white dark:bg-slate-900 border border-white/30 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#0D3B7A] text-white flex items-center justify-between gap-2">
              <span className="text-xs font-bold truncate">{lightboxPhoto.label}</span>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center"
                aria-label="Tutup pratinjau"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-950 flex items-center justify-center">
              <img
                src={lightboxPhoto.src}
                alt={lightboxPhoto.label}
                className="max-h-[75vh] w-auto object-contain rounded-xl"
              />
            </div>
          </div>
        </div>
      )}
      {/* ==================== STIKER BARCODE PATEN KENDARAAN ==================== */}
      <ChecklistBarcodeModal
        open={barcodeModalOpen}
        title={`${selectedPlate} — ${selectedUnit?.brandModel ?? getUnitCategoryDisplay(category)}`}
        qrPath={`/?qrChecklist=${category === 'Ambulance' ? 'operasional-ambulance' : 'operasional-kendaraan'}&plate=${encodeURIComponent(selectedPlate)}&cat=${encodeURIComponent(category)}`}
        codeBadge={selectedPlate}
        categoryBadge={`OPS ${category.toUpperCase()} · ${selectedUnit?.year || '2025'}`}
        locationLabel={selectedUnit?.brandModel ?? getUnitCategoryDisplay(category)}
        subLocationLabel="DRIVER & TRANSPORT MAYAPADA HOSPITAL KUNINGAN"
        metaLine={`Bulan: ${getMonthLabel(logDate) || 'Desember 2026'} · Shift P / S / M`}
        barcodeValue={patentBarcodeId}
        directButtonLabel={`Buka Kartu ${selectedPlate}`}
        onClose={() => setBarcodeModalOpen(false)}
        onOpenDirect={() => setBarcodeModalOpen(false)}
      />
    </div>
  );
}

interface SectionTableRowsProps {
  groupIndex: number;
  sectionTitle: string;
  templateItems: Array<{ key: string; label: string }>;
  itemByKey: Map<string, VehicleHygieneCheckState>;
  selectedShift: VehicleHygieneShift;
  logByShift: Partial<Record<VehicleHygieneShift, FleetOperationalLogRecord>>;
  positiveLabel: string;
  positiveCode: 'B';
  negativeLabel: string;
  negativeCode: 'R' | 'T/A';
  isLocked: boolean;
  onSelectStatus: (key: string, status: ChecklistItemStatus) => void;
  onChangeFindingNote: (key: string, note: string) => void;
  onOpenCamera: (key: string) => void;
  onClearPhoto: (key: string) => void;
  resolvePhotoUrl: (attachmentId: string) => string;
  onPreviewPhoto: (src: string, label: string) => void;
}

function SectionTableRows({
  groupIndex,
  sectionTitle,
  templateItems,
  itemByKey,
  selectedShift,
  logByShift,
  positiveLabel,
  positiveCode,
  negativeLabel,
  negativeCode,
  isLocked,
  onSelectStatus,
  onChangeFindingNote,
  onOpenCamera,
  onClearPhoto,
  resolvePhotoUrl,
  onPreviewPhoto,
}: SectionTableRowsProps) {
  return (
    <>
      <tr className="bg-[#0D3B7A]/[0.07] dark:bg-sky-950/40">
        <td
          colSpan={5}
          className="px-4 py-2.5 text-xs font-extrabold uppercase tracking-wider text-[#0D3B7A] dark:text-sky-300"
        >
          {(['A', 'B', 'C', 'D'][groupIndex - 1] ?? String(groupIndex))}. {sectionTitle}
        </td>
      </tr>

      {templateItems.map((tpl) => {
        const activeState = itemByKey.get(tpl.key);
        const activeStatus = activeState?.status;
        const isNegativeActive = activeStatus === 'R' || activeStatus === 'T/A';
        const missingNote = isNegativeActive && !(activeState?.findingNote ?? '').trim();
        const missingPhoto = isNegativeActive && !(activeState?.findingPhotoId ?? '').trim();

        return (
          <tr
            key={tpl.key}
            className={`transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
              !activeStatus ? 'bg-amber-50/20 dark:bg-amber-950/10' : ''
            }`}
          >
            {/* Column 1: ITEM CHECK */}
            <td className="px-4 py-2.5 align-middle">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                {tpl.label}
              </div>
              {!activeStatus && (
                <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                  Wajib dipilih
                </div>
              )}
            </td>

            {/* Columns 2, 3, 4: Pagi (P), Siang (S), Malam (M) */}
            {SHIFT_COLUMNS.map((sc) => {
              const isActiveCol = sc.key === selectedShift;
              if (isActiveCol) {
                return (
                  <td
                    key={sc.key}
                    className="px-2 py-2 align-middle bg-emerald-50/80 dark:bg-emerald-950/35 border-x border-emerald-200/70 dark:border-emerald-800/50"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => onSelectStatus(tpl.key, positiveCode)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap ${
                          activeStatus === positiveCode
                            ? 'bg-[#1D63B8] text-white shadow-sm ring-2 ring-[#1D63B8]/30'
                            : 'bg-white/90 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-[#1D63B8]/50 hover:text-[#1D63B8]'
                        } disabled:opacity-50`}
                      >
                        {positiveLabel}
                      </button>
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => onSelectStatus(tpl.key, negativeCode)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap ${
                          activeStatus === negativeCode
                            ? 'bg-rose-600 text-white shadow-sm ring-2 ring-rose-500/30'
                            : 'bg-white/90 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-rose-400 hover:text-rose-600'
                        } disabled:opacity-50`}
                      >
                        {negativeLabel}
                      </button>
                    </div>
                  </td>
                );
              }

              // Inactive shift column: display saved shift record summary
              const savedShiftLog = logByShift[sc.key];
              const savedItem = savedShiftLog?.items.find((it) => it.key === tpl.key);
              const savedStatus = savedItem?.status ?? (savedItem?.checked ? 'B' : undefined);
              const statusText = formatChecklistStatusLabel(sectionTitle, savedStatus);

              return (
                <td key={sc.key} className="px-2 py-2 text-center align-middle">
                  {savedStatus ? (
                    <span
                      className={`inline-flex items-center justify-center px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap ${
                        savedStatus === 'B'
                          ? 'bg-[#1D63B8]/12 text-[#0D3B7A] dark:bg-sky-900/40 dark:text-sky-300'
                          : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                      }`}
                    >
                      {statusText}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-300 dark:text-slate-600 font-medium">—</span>
                  )}
                </td>
              );
            })}

            {/* Column 5: Keterangan & Bukti Foto (Temuan) — Compact combined frosted-glass container ONLY when negative */}
            <td className="px-3 py-2 align-middle">
              {isNegativeActive ? (
                <div className="rounded-xl bg-rose-50/75 dark:bg-rose-950/35 backdrop-blur-md border border-rose-200/90 dark:border-rose-800/70 p-2 space-y-1.5 shadow-sm">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      disabled={isLocked}
                      value={activeState?.findingNote ?? ''}
                      onChange={(e) => onChangeFindingNote(tpl.key, e.target.value)}
                      placeholder="Keterangan temuan wajib diisi..."
                      className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-slate-900 text-[11px] font-medium text-slate-800 dark:text-slate-100 border focus:outline-none focus:ring-2 ${
                        missingNote
                          ? 'border-rose-400 focus:ring-rose-400/40'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-[#1D63B8]/35'
                      }`}
                    />
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => onOpenCamera(tpl.key)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors shrink-0 ${
                        activeState?.findingPhotoId
                          ? 'bg-[#1D63B8] hover:bg-[#0D3B7A] text-white'
                          : 'bg-rose-600 hover:bg-rose-700 text-white'
                      } disabled:opacity-50`}
                      title="Ambil bukti foto langsung dari kamera (auto-compress)"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {activeState?.findingPhotoId ? 'Ganti' : '+ Foto'}
                    </button>
                  </div>

                  {activeState?.findingPhotoId ? (() => {
                    const thumbSrc = resolvePhotoUrl(activeState.findingPhotoId);
                    return (
                    <div className="flex items-center justify-between gap-2 bg-white/85 dark:bg-slate-900/75 rounded-lg px-2 py-1 border border-slate-200/80 dark:border-slate-700">
                      <div className="flex items-center gap-2 min-w-0">
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={activeState.findingPhotoName || 'Bukti foto temuan'}
                            className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                            <Camera className="w-3.5 h-3.5 text-slate-400" />
                          </div>
                        )}
                        <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                          {activeState.findingPhotoName || 'Foto kamera terlampir'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={!thumbSrc}
                          onClick={() => {
                            if (thumbSrc) {
                              onPreviewPhoto(
                                thumbSrc,
                                `${tpl.label} — ${activeState.findingNote || 'Bukti Temuan'}`,
                              );
                            }
                          }}
                          className="p-1 rounded-md text-[#1D63B8] hover:bg-sky-50 dark:hover:bg-slate-800 disabled:opacity-40"
                          aria-label="Lihat foto bukti"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => onClearPhoto(tpl.key)}
                            className="p-1 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60"
                            aria-label="Hapus foto bukti"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    );
                  })() : (
                    <div className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                      {missingNote && missingPhoto
                        ? 'Wajib isi keterangan & ambil foto kamera'
                        : missingPhoto
                          ? 'Wajib ambil bukti foto langsung dari kamera'
                          : 'Wajib isi keterangan temuan'}
                    </div>
                  )}
                </div>
              ) : (
                <span className="text-[11px] text-slate-400 dark:text-slate-600">—</span>
              )}
            </td>
          </tr>
        );
      })}
    </>
  );
}
