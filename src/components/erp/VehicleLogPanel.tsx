import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  Camera,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  ImagePlus,
  Link2,
  Lock,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { exportRowsToExcel } from '../../utils/exportUtils';
import {
  DATA_CLEAR_CUTOFF_MS,
  KV_UPDATED_EVENT,
  loadStrippedRecordKeys,
  saveStrippedRecordKeys,
  syncKvRecordsToCloud,
} from '../../utils/realtimeSync';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../utils/imageCompress';
import { CameraCaptureModal } from './CameraCaptureModal';
import { SignaturePad } from './SignaturePad';

export interface VehicleLogOption {
  id: string;
  plateNumber: string;
  displayName: string;
  driver: string;
}

type TripDetailType = 'Berangkat' | 'Selesai Perjalanan' | 'Isi Bahan Bakar Kendaraan';

interface VehicleInOutLogRecord {
  id: string;
  vehicleId: string;
  plateNumber: string;
  vehicleName: string;
  tripDate: string;
  driverName: string;
  portal: string;
  tripDetail: TripDetailType;
  linkedDepartureId?: string;
  fuelLiters: number | null;
  destination: string;
  user: string;
  kmStart: number;
  kmEnd: number | null;
  photos: CompressedCameraPhoto[];
  signerName: string;
  signatureData: string;
  createdAt: string;
  updatedAtMs?: number;
}

interface VehicleLogPanelProps {
  vehicles: VehicleLogOption[];
  userName: string;
}

const STORAGE_KEY = 'mhkn_vehicle_in_out_logs_v1';

const TRIP_DETAIL_OPTIONS: TripDetailType[] = [
  'Berangkat',
  'Selesai Perjalanan',
  'Isi Bahan Bakar Kendaraan',
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateDdMmYy(iso: string): string {
  const parts = (iso || '').slice(0, 10).split('-');
  if (parts.length !== 3) return iso || '-';
  return `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}`;
}

function normalizePlate(plate: string): string {
  return (plate || '').replace(/\s+/g, '').toUpperCase();
}

function parseKmDigits(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.replace(/^0+(?=\d)/, '');
}

function formatKmInput(raw: string): string {
  const digits = parseKmDigits(raw);
  if (!digits) return '';
  return Number(digits).toLocaleString('id-ID');
}

function getLatestKmEndByPlate(
  plateNumber: string,
  source: VehicleInOutLogRecord[],
): string | null {
  const target = normalizePlate(plateNumber);
  if (!target) return null;
  // Ambil KM Akhir terakhir dari perjalanan yang sudah selesai (lewati catatan Berangkat tanpa KM Akhir)
  const prev = source.find((item) => {
    if (normalizePlate(item.plateNumber) !== target) return false;
    if (item.tripDetail === 'Berangkat' && (item.kmEnd === null || item.kmEnd === undefined || item.kmEnd <= 0)) {
      return false;
    }
    return item.kmEnd !== null && item.kmEnd !== undefined && Number(item.kmEnd) > 0;
  });
  if (!prev || prev.kmEnd === null || prev.kmEnd === undefined) return null;
  return String(Math.max(0, Math.round(Number(prev.kmEnd) || 0)));
}

/**
 * Cari catatan Berangkat yang belum memiliki pasangan Selesai Perjalanan
 * untuk nomor polisi tertentu (berdasarkan linkedDepartureId atau pasangan plate+portal).
 */
function findOpenDepartureByPlate(
  plateNumber: string,
  source: VehicleInOutLogRecord[],
): VehicleInOutLogRecord | null {
  const target = normalizePlate(plateNumber);
  if (!target) return null;

  const completedDepartureIds = new Set<string>();
  const completedPortalKeys = new Set<string>();

  for (const rec of source) {
    if (normalizePlate(rec.plateNumber) !== target) continue;
    if (rec.tripDetail === 'Selesai Perjalanan') {
      if (rec.linkedDepartureId) {
        completedDepartureIds.add(rec.linkedDepartureId);
      }
      const p = (rec.portal || '').trim();
      if (p) {
        completedPortalKeys.add(`${target}|${p}`);
      }
    }
  }

  // source diurutkan terbaru -> terlama; jika ada beberapa, ambil yang terbaru belum selesai
  for (const rec of source) {
    if (normalizePlate(rec.plateNumber) !== target) continue;
    if (rec.tripDetail !== 'Berangkat') continue;
    const p = (rec.portal || '').trim();
    if (completedDepartureIds.has(rec.id)) continue;
    if (p && completedPortalKeys.has(`${target}|${p}`)) continue;
    return rec;
  }

  return null;
}

function getCompletedDepartureIds(source: VehicleInOutLogRecord[]): Set<string> {
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const rec of source) {
    if (rec.tripDetail === 'Selesai Perjalanan') {
      if (rec.linkedDepartureId) ids.add(rec.linkedDepartureId);
      const p = (rec.portal || '').trim();
      if (p) keys.add(`${normalizePlate(rec.plateNumber)}|${p}`);
    }
  }
  const resolved = new Set<string>();
  for (const rec of source) {
    if (rec.tripDetail !== 'Berangkat') continue;
    const p = (rec.portal || '').trim();
    if (ids.has(rec.id) || (p && keys.has(`${normalizePlate(rec.plateNumber)}|${p}`))) {
      resolved.add(rec.id);
    }
  }
  return resolved;
}

function logTimestampMs(item: VehicleInOutLogRecord): number {
  return Math.max(
    Number(item.updatedAtMs) || 0,
    Date.parse(item.createdAt || '') || 0,
  );
}
function readDeletedLogIds(): Record<string, number> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(`${STORAGE_KEY}__deletedIds`) || '{}') as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch { return {}; }
}
function normalizeLogs(items: VehicleInOutLogRecord[]): VehicleInOutLogRecord[] {
  const deleted = readDeletedLogIds();
  const byId = new Map<string, VehicleInOutLogRecord>();
  for (const item of items) {
    if (!item?.id || deleted[item.id]) continue;
    // Log sebelum pengosongan 30 Des tidak hidup lagi; tanpa timestamp
    // tidak bisa dibuktikan lama, tetap dipertahankan.
    const ts = logTimestampMs(item);
    if (ts > 0 && ts <= DATA_CLEAR_CUTOFF_MS) continue;
    const normalized = {
      ...item,
      photos: Array.isArray(item.photos) ? item.photos : [],
      kmEnd:
        item.kmEnd === null || item.kmEnd === undefined
          ? null
          : item.tripDetail === 'Berangkat' && Number(item.kmEnd) === 0
            ? null
            : Number(item.kmEnd),
    };
    const existing = byId.get(item.id);
    // Versi lebih baru menang; seri: versi berfoto/TTD menang atas slim,
    // lalu versi pertama (tersimpan) menang atas salinan basi.
    const rich = (r: VehicleInOutLogRecord) => (r.photos?.length || r.signatureData ? 1 : 0);
    if (!existing || logTimestampMs(normalized) > logTimestampMs(existing) ||
      (logTimestampMs(normalized) === logTimestampMs(existing) && rich(normalized) > rich(existing))) {
      byId.set(item.id, normalized);
    }
  }
  return Array.from(byId.values()).sort((a, b) => logTimestampMs(b) - logTimestampMs(a));
}
function loadLogs(): VehicleInOutLogRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return normalizeLogs(parsed as VehicleInOutLogRecord[]);
  } catch {
    return [];
  }
}

function persistLogs(logs: VehicleInOutLogRecord[], deletedIds: string[] = []): VehicleInOutLogRecord[] {
  // Merge per-record dengan isi localStorage terkini: save dari state basi
  // (tab/device lain baru menambah log) tidak menghapus log tersebut.
  // Penghapusan hanya lewat deletedIds eksplisit + tombstone persisten.
  const deleted = readDeletedLogIds();
  for (const id of deletedIds) deleted[id] = Date.now();
  try { window.localStorage.setItem(`${STORAGE_KEY}__deletedIds`, JSON.stringify(deleted)); } catch {}
  const merged = normalizeLogs([...loadLogs(), ...logs]);
  let stored = merged;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    // Marker hanya dibersihkan untuk record yang kini tersimpan lengkap
    // atau sudah dihapus; marker record lain tidak bocor/dihapus paksa.
    const stripped = loadStrippedRecordKeys();
    let changed = false;
    const mergedIds = new Set(merged.map((l) => l.id));
    for (const k of Array.from(stripped)) {
      if (!k.startsWith(`kv:${STORAGE_KEY}:`)) continue;
      const recId = k.slice(`kv:${STORAGE_KEY}:`.length);
      if (mergedIds.has(recId) || deletedIds.includes(recId) || deleted[recId]) {
        stripped.delete(k); changed = true;
      }
    }
    if (changed) saveStrippedRecordKeys(stripped);
  } catch {
    // Kuota penuh: simpan slim HANYA lokal dan tandai stripped agar versi
    // tanpa foto/TTD ini tidak menimpa cloud. Backup DB tidak dihapus.
    try {
      stored = merged.map((l) => ({ ...l, photos: [], signatureData: '' }));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
      const stripped = loadStrippedRecordKeys();
      for (const l of merged) {
        if (l.photos.length > 0 || l.signatureData) stripped.add(`kv:${STORAGE_KEY}:${l.id}`);
        else stripped.delete(`kv:${STORAGE_KEY}:${l.id}`);
      }
      for (const id of deletedIds) stripped.delete(`kv:${STORAGE_KEY}:${id}`);
      saveStrippedRecordKeys(stripped);
    } catch { /* data tetap di state + antrean sync */ }
  }
  try {
    syncKvRecordsToCloud(
      STORAGE_KEY,
      merged as unknown as Array<Record<string, unknown>>,
      deletedIds,
      'vehicle-log',
    );
  } catch {}
  return stored;
}

export function VehicleLogPanel({ vehicles, userName }: VehicleLogPanelProps) {
  const [logs, setLogs] = useState<VehicleInOutLogRecord[]>(() => loadLogs());
  const [vehicleId, setVehicleId] = useState<string>(() => vehicles[0]?.id ?? '');
  const [tripDate, setTripDate] = useState<string>(() => getTodayIso());
  const [driverName, setDriverName] = useState<string>('');
  const [portal, setPortal] = useState<string>('');
  const [tripDetail, setTripDetail] = useState<TripDetailType>('Berangkat');
  const [fuelLiters, setFuelLiters] = useState<string>('');
  const [destination, setDestination] = useState<string>('');
  const [tripUser, setTripUser] = useState<string>('');
  const [kmStart, setKmStart] = useState<string>(() => {
    const initialPlate = vehicles[0]?.plateNumber ?? '';
    return getLatestKmEndByPlate(initialPlate, loadLogs()) ?? '';
  });
  const [kmEnd, setKmEnd] = useState<string>('');
  const [photos, setPhotos] = useState<CompressedCameraPhoto[]>([]);
  const [signerName, setSignerName] = useState<string>('');
  const [signatureData, setSignatureData] = useState<string>('');

  const [cameraOpen, setCameraOpen] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [previewRecord, setPreviewRecord] = useState<VehicleInOutLogRecord | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<CompressedCameraPhoto | null>(null);
  const [filterVehicleId, setFilterVehicleId] = useState<string>('ALL');

  // Rentang tanggal Export Excel (dd/mm/yy - dd/mm/yy)
  const [exportDateFrom, setExportDateFrom] = useState<string>('');
  const [exportDateTo, setExportDateTo] = useState<string>('');

  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === vehicleId) ?? vehicles[0],
    [vehicles, vehicleId],
  );

  // Deteksi perjalanan Berangkat yang masih aktif (belum Selesai Perjalanan) untuk kendaraan terpilih
  const activeDeparture = useMemo(() => {
    if (!selectedVehicle) return null;
    return findOpenDepartureByPlate(selectedVehicle.plateNumber, logs);
  }, [selectedVehicle, logs]);

  const completedDepartureIds = useMemo(() => getCompletedDepartureIds(logs), [logs]);

  const isCompletionMode = Boolean(activeDeparture);
  const isDepartureMode = !isCompletionMode && tripDetail === 'Berangkat';

  // KM Awal sebelumnya dari perjalanan selesai terakhir per plat kendaraan
  const previousCompletedKmEnd = useMemo(() => {
    if (!selectedVehicle) return null;
    return getLatestKmEndByPlate(selectedVehicle.plateNumber, logs);
  }, [selectedVehicle, logs]);

  // KM Awal otomatis terkunci jika:
  // - sedang mode Selesai Perjalanan (mengambil KM Awal dari catatan Berangkat aktif), ATAU
  // - sudah ada riwayat KM Akhir sebelumnya pada kendaraan ini.
  const isKmStartLocked = isCompletionMode || previousCompletedKmEnd !== null;
  // KM Akhir kosong & terkunci otomatis saat Detail Perjalanan = Berangkat
  const isKmEndLocked = isDepartureMode;

  // Autosync antar-tab jika localStorage diperbarui
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setLogs(loadLogs());
      }
    };
    window.addEventListener('storage', onStorage);
    const onKv = (e: Event) => {
      const keys = (e as CustomEvent).detail?.keys as string[] | undefined;
      if (!keys || keys.includes(STORAGE_KEY)) setLogs(loadLogs());
    };
    window.addEventListener(KV_UPDATED_EVENT, onKv);
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(KV_UPDATED_EVENT, onKv); };
  }, []);

  // Sinkronkan form secara otomatis saat berpindah kendaraan atau saat status Berangkat aktif berubah
  useEffect(() => {
    if (!selectedVehicle) return;
    if (activeDeparture) {
      setTripDate(activeDeparture.tripDate || getTodayIso());
      setDriverName(activeDeparture.driverName || '');
      setPortal(activeDeparture.portal || '');
      setTripDetail('Selesai Perjalanan');
      setDestination(activeDeparture.destination || '');
      setTripUser(activeDeparture.user || '');
      setKmStart(String(Math.max(0, Math.round(Number(activeDeparture.kmStart) || 0))));
      setKmEnd('');
      setSignerName(activeDeparture.driverName || '');
      setPhotos([]);
      setSignatureData('');
    } else {
      // Tidak ada perjalanan aktif: pastikan mode Selesai Perjalanan tidak bisa terpilih
      setTripDetail((prev) => (prev === 'Selesai Perjalanan' ? 'Berangkat' : prev));
      setKmStart(previousCompletedKmEnd ?? '');
      if (tripDetail === 'Berangkat') {
        setKmEnd('');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVehicle?.id, activeDeparture?.id, previousCompletedKmEnd]);

  // Jika user memilih Berangkat pada mode input baru, kosongkan & kunci KM Akhir
  useEffect(() => {
    if (!isCompletionMode && tripDetail === 'Berangkat' && kmEnd !== '') {
      setKmEnd('');
    }
  }, [isCompletionMode, tripDetail, kmEnd]);

  useEffect(() => {
    if (!vehicleId && vehicles[0]?.id) {
      setVehicleId(vehicles[0].id);
    }
  }, [vehicleId, vehicles]);

  const filteredLogs = useMemo(() => {
    return logs.filter((item) => {
      if (filterVehicleId !== 'ALL') {
        const filterVeh = vehicles.find((v) => v.id === filterVehicleId);
        const matchId = item.vehicleId === filterVehicleId;
        const matchPlate = filterVeh
          ? normalizePlate(item.plateNumber) === normalizePlate(filterVeh.plateNumber)
          : false;
        if (!matchId && !matchPlate) return false;
      }
      const d = (item.tripDate || '').slice(0, 10);
      if (exportDateFrom && d < exportDateFrom) return false;
      if (exportDateTo && d > exportDateTo) return false;
      return true;
    });
  }, [logs, filterVehicleId, vehicles, exportDateFrom, exportDateTo]);

  const handleVehicleChange = (nextId: string) => {
    setFeedback(null);
    setVehicleId(nextId);
    const match = vehicles.find((v) => v.id === nextId);
    const openDep = match ? findOpenDepartureByPlate(match.plateNumber, logs) : null;
    if (openDep) {
      setTripDate(openDep.tripDate || getTodayIso());
      setDriverName(openDep.driverName || '');
      setPortal(openDep.portal || '');
      setTripDetail('Selesai Perjalanan');
      setDestination(openDep.destination || '');
      setTripUser(openDep.user || '');
      setKmStart(String(Math.max(0, Math.round(Number(openDep.kmStart) || 0))));
      setKmEnd('');
      setSignerName(openDep.driverName || '');
    } else {
      const locked = match ? getLatestKmEndByPlate(match.plateNumber, logs) : null;
      setTripDate(getTodayIso());
      setDriverName('');
      setPortal('');
      setTripDetail('Berangkat');
      setDestination('');
      setTripUser('');
      setKmStart(locked ?? '');
      setKmEnd('');
      setSignerName('');
    }
    setFuelLiters('');
    setPhotos([]);
    setSignatureData('');
  };

  const handleCameraCapture = (photo: CompressedCameraPhoto) => {
    if (photos.length >= 10) {
      setFeedback({ type: 'err', text: 'Maksimal 10 foto dokumentasi per catatan.' });
    } else if ((photo.dataUrl?.length ?? 0) > 900_000) {
      setFeedback({ type: 'err', text: 'Foto terlalu besar, ambil ulang dengan jarak/resolusi lebih kecil.' });
    } else {
      setPhotos((prev) => [...prev, photo]);
    }
    setCameraOpen(false);
  };

  const handleGalleryUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setCompressing(true);
    setFeedback(null);
    try {
      const nextPhotos: CompressedCameraPhoto[] = [];
      for (const file of Array.from(files).slice(0, 10)) {
        const compressed = await compressImageFileToJpeg(file, 'log_kendaraan', 1000, 120_000);
        if ((compressed.dataUrl?.length ?? 0) <= 900_000) nextPhotos.push(compressed);
      }
      setPhotos((prev) => [...prev, ...nextPhotos].slice(0, 10));
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memproses dan mengompresi foto.',
      });
    } finally {
      setCompressing(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!selectedVehicle) {
      setFeedback({ type: 'err', text: 'Pilih kendaraan terlebih dahulu.' });
      return;
    }

    const effectiveDetail: TripDetailType = activeDeparture ? 'Selesai Perjalanan' : tripDetail;

    if (!activeDeparture && effectiveDetail === 'Selesai Perjalanan') {
      setFeedback({
        type: 'err',
        text: 'Belum ada inputan Detail Perjalanan Berangkat untuk kendaraan ini.',
      });
      return;
    }
    if (!tripDate) {
      setFeedback({ type: 'err', text: 'Tanggal Perjalanan wajib diisi.' });
      return;
    }
    if (!driverName.trim()) {
      setFeedback({ type: 'err', text: 'Nama Driver wajib diisi.' });
      return;
    }
    if (!portal.trim()) {
      setFeedback({ type: 'err', text: 'Nomor Portal wajib diisi.' });
      return;
    }
    if (!destination.trim() || !tripUser.trim()) {
      setFeedback({ type: 'err', text: 'Tujuan Kendaraan dan User wajib diisi.' });
      return;
    }
    if (!kmStart.trim()) {
      setFeedback({ type: 'err', text: 'KM Awal wajib diisi.' });
      return;
    }

    const parsedKmStart = Number(parseKmDigits(kmStart)) || 0;
    let parsedKmEnd: number | null = null;

    if (effectiveDetail === 'Berangkat') {
      // Cegah duplikasi nomor portal terbuka pada kendaraan yang sama
      const duplicatePortal = logs.some(
        (item) =>
          normalizePlate(item.plateNumber) === normalizePlate(selectedVehicle.plateNumber) &&
          (item.portal || '').trim() === portal.trim() &&
          item.tripDetail === 'Berangkat' &&
          !completedDepartureIds.has(item.id),
      );
      if (duplicatePortal) {
        setFeedback({
          type: 'err',
          text: `Nomor Portal ${portal.trim()} masih aktif (Berangkat). Selesaikan perjalanan tersebut terlebih dahulu.`,
        });
        return;
      }
      // KM Akhir dikosongkan otomatis saat Berangkat
      parsedKmEnd = null;
    } else {
      if (!kmEnd.trim()) {
        setFeedback({ type: 'err', text: 'KM Akhir wajib diisi untuk menyelesaikan perjalanan.' });
        return;
      }
      parsedKmEnd = Number(parseKmDigits(kmEnd)) || 0;
      if (parsedKmEnd < parsedKmStart) {
        setFeedback({ type: 'err', text: 'KM Akhir tidak boleh kurang dari KM Awal.' });
        return;
      }
    }

    if (photos.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Dokumentasi wajib diisi. Ambil foto terlebih dahulu sebelum menyimpan.',
      });
      return;
    }
    if (!signerName.trim() || !signatureData) {
      setFeedback({ type: 'err', text: 'Nama dan Paraf Digital wajib dilengkapi.' });
      return;
    }

    const parsedFuel =
      fuelLiters.trim() !== ''
        ? Math.max(0, Number(fuelLiters.trim().replace(',', '.')) || 0)
        : null;

    const newRecord: VehicleInOutLogRecord = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      vehicleId: selectedVehicle.id,
      plateNumber: selectedVehicle.plateNumber,
      vehicleName: selectedVehicle.displayName,
      tripDate,
      driverName: driverName.trim(),
      portal: portal.trim(),
      tripDetail: effectiveDetail,
      linkedDepartureId: effectiveDetail === 'Selesai Perjalanan' ? activeDeparture?.id : undefined,
      fuelLiters: parsedFuel,
      destination: destination.trim(),
      user: tripUser.trim(),
      kmStart: parsedKmStart,
      kmEnd: parsedKmEnd,
      photos,
      signerName: signerName.trim(),
      signatureData,
      createdAt: new Date().toISOString(),
      updatedAtMs: Date.now(),
    };

    const nextLogs = [newRecord, ...logs];
    setLogs(persistLogs(nextLogs));

    if (effectiveDetail === 'Berangkat') {
      setFeedback({
        type: 'ok',
        text: `Keberangkatan ${selectedVehicle.plateNumber} (Portal ${portal.trim()}) tersimpan & langsung masuk riwayat. Form kini terkunci otomatis pada mode Selesai Perjalanan.`,
      });
      // Form akan langsung otomatis berpindah ke Step 2 (Selesai Perjalanan) via activeDeparture
    } else if (effectiveDetail === 'Selesai Perjalanan') {
      setFeedback({
        type: 'ok',
        text: `Perjalanan ${selectedVehicle.plateNumber} (Portal ${portal.trim()}) selesai & tersimpan ke riwayat. Form kembali kosong untuk nomor portal baru.`,
      });
      // Reset semua kolom kembali kosong untuk input nomor portal baru
      setTripDate(getTodayIso());
      setDriverName('');
      setPortal('');
      setTripDetail('Berangkat');
      setFuelLiters('');
      setDestination('');
      setTripUser('');
      setKmStart(String(parsedKmEnd ?? parsedKmStart));
      setKmEnd('');
      setPhotos([]);
      setSignerName('');
      setSignatureData('');
    } else {
      setFeedback({
        type: 'ok',
        text: `Catatan In Out ${selectedVehicle.plateNumber} (${effectiveDetail}) berhasil disimpan.`,
      });
      setTripDate(getTodayIso());
      setDriverName('');
      setPortal('');
      setTripDetail('Berangkat');
      setFuelLiters('');
      setDestination('');
      setTripUser('');
      setKmStart(String(parsedKmEnd ?? parsedKmStart));
      setKmEnd('');
      setPhotos([]);
      setSignerName('');
      setSignatureData('');
    }
  };

  const handleDeleteLog = (id: string) => {
    const nextLogs = logs.filter((item) => item.id !== id);
    setLogs(persistLogs(nextLogs, [id]));
    if (previewRecord?.id === id) setPreviewRecord(null);
  };

  const handleExportExcel = () => {
    const exportList = filteredLogs;
    const periodLabel =
      exportDateFrom || exportDateTo
        ? `${exportDateFrom ? formatDateDdMmYy(exportDateFrom) : 'Awal'} - ${exportDateTo ? formatDateDdMmYy(exportDateTo) : 'Sekarang'}`
        : 'Semua Periode';
    const fileRange =
      exportDateFrom || exportDateTo
        ? `${exportDateFrom || 'awal'}_sd_${exportDateTo || 'sekarang'}`
        : 'semua-periode';

    exportRowsToExcel(
      `Log-Kendaraan-${fileRange}`,
      'Laporan Log In Out Kendaraan Operasional MHKN',
      [
        'Tanggal',
        'Plat Nomor',
        'Kendaraan',
        'Nama Driver',
        'Portal',
        'Detail Perjalanan',
        'Tujuan Kendaraan',
        'User',
        'KM Awal',
        'KM Akhir',
        'Nama Paraf',
        'Jumlah Foto',
      ],
      exportList.map((r) => ({
        Tanggal: formatDateDdMmYy(r.tripDate),
        'Plat Nomor': r.plateNumber,
        Kendaraan: r.vehicleName,
        'Nama Driver': r.driverName,
        Portal: r.portal || '-',
        'Detail Perjalanan': r.tripDetail,
        'Tujuan Kendaraan': r.destination || '-',
        User: r.user || '-',
        'KM Awal': r.kmStart,
        'KM Akhir': r.kmEnd !== null && r.kmEnd !== undefined ? r.kmEnd : '-',
        'Nama Paraf': r.signerName,
        'Jumlah Foto': r.photos.length,
      })),
      { generatedBy: userName, periodLabel },
    );
  };

  return (
    <div className="space-y-5">
      {/* ==================== FORM TAB KARTU: CATATAN IN OUT KENDARAAN ==================== */}
      <form
        onSubmit={handleSubmit}
        className="glass-raised rounded-2xl p-5 sm:p-6 space-y-5 border border-white/80 dark:border-slate-700/70"
      >
        {/* Header Kartu: Judul + Dropdown Kendaraan di samping teks */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-200/70 dark:border-slate-700/60">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-[#0D3B7A] dark:text-white whitespace-nowrap">
              Catatan In Out Kendaraan
            </h2>
            <select
              aria-label="Pilih kendaraan"
              value={selectedVehicle?.id ?? ''}
              onChange={(e) => handleVehicleChange(e.target.value)}
              className="glass-sunken rounded-xl px-3.5 py-2 text-xs font-bold text-[#0D3B7A] dark:text-white min-w-[220px] max-w-full cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id} className="text-slate-900 bg-white">
                  {v.plateNumber} — {v.displayName}
                </option>
              ))}
            </select>
          </div>
          {activeDeparture && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-300/80 dark:border-sky-700 text-[11px] font-bold text-[#0A366C] dark:text-sky-200">
              <Link2 className="w-3.5 h-3.5 text-[#0066B2]" />
              Portal #{activeDeparture.portal} · Menunggu Selesai Perjalanan
            </span>
          )}
        </div>

        {activeDeparture && (
          <div className="rounded-xl px-4 py-2.5 text-xs font-semibold flex items-start gap-2.5 border bg-sky-50/90 border-sky-300/90 text-[#0A366C] dark:bg-sky-950/45 dark:border-sky-700 dark:text-sky-200">
            <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#0066B2]" />
            <span>
              Terdapat perjalanan <strong>Berangkat</strong> aktif pada{' '}
              <strong>{selectedVehicle?.plateNumber}</strong> (Portal{' '}
              <span className="font-mono font-bold">#{activeDeparture.portal}</span>,{' '}
              {formatDateDdMmYy(activeDeparture.tripDate)}). Semua kolom keberangkatan otomatis
              terisi &amp; terkunci; isi <strong>KM Akhir</strong>, foto dokumentasi, dan paraf
              digital untuk menyimpan <strong>Selesai Perjalanan</strong>.
            </span>
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border ${
              feedback.type === 'ok'
                ? 'bg-emerald-50/90 border-emerald-300 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-700 dark:text-emerald-200'
                : 'bg-rose-50/90 border-rose-300 text-rose-800 dark:bg-rose-950/50 dark:border-rose-700 dark:text-rose-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Baris 1: Tanggal Perjalanan | Nama Driver | Portal */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                Tanggal Perjalanan
              </label>
              {isCompletionMode && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0066B2] dark:text-sky-300">
                  <Lock className="w-2.5 h-2.5" /> Auto-Lock
                </span>
              )}
            </div>
            <MayapadaDatePicker
              required
              disabled={isCompletionMode}
              clearable={!isCompletionMode}
              value={tripDate}
              onChange={(val) => {
                if (!isCompletionMode) setTripDate(val);
              }}
              className={`block w-full max-w-full min-w-0 box-border appearance-none px-3.5 py-2.5 rounded-xl text-xs font-mono ${
                isCompletionMode
                  ? 'border border-sky-300/80 dark:border-sky-800 bg-slate-100/90 dark:bg-slate-800/80 font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed'
                  : 'glass-sunken text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40'
              }`}
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                Nama Driver
              </label>
              {isCompletionMode && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0066B2] dark:text-sky-300">
                  <Lock className="w-2.5 h-2.5" /> Auto-Lock
                </span>
              )}
            </div>
            <input
              type="text"
              required
              readOnly={isCompletionMode}
              tabIndex={isCompletionMode ? -1 : undefined}
              value={driverName}
              onChange={(e) => {
                if (isCompletionMode) return;
                const next = e.target.value;
                setDriverName(next);
                setSignerName(next);
              }}
              placeholder="Masukkan nama driver"
              className={`w-full px-3.5 py-2.5 rounded-xl text-xs focus:outline-none ${
                isCompletionMode
                  ? 'border border-sky-300/80 dark:border-sky-800 bg-slate-100/90 dark:bg-slate-800/80 font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none'
                  : 'glass-sunken text-slate-800 dark:text-white focus:ring-2 focus:ring-[#1D63B8]/40'
              }`}
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                Portal
              </label>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0066B2] dark:text-sky-300">
                <Link2 className="w-2.5 h-2.5" />
                {isCompletionMode ? 'Terkoneksi · Selesai' : 'Terkoneksi Detail'}
              </span>
            </div>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                required
                readOnly={isCompletionMode}
                tabIndex={isCompletionMode ? -1 : undefined}
                value={portal}
                onChange={(e) => {
                  if (!isCompletionMode) setPortal(e.target.value.replace(/\D/g, ''));
                }}
                placeholder="Nomor portal"
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-mono focus:outline-none ${
                  isCompletionMode
                    ? 'border border-sky-300/80 dark:border-sky-800 bg-slate-100/90 dark:bg-slate-800/80 font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none pr-8'
                    : 'glass-sunken text-slate-800 dark:text-white focus:ring-2 focus:ring-[#1D63B8]/40'
                }`}
              />
              {isCompletionMode && (
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>
          </div>
        </div>

        {/* Baris 2: Detail Perjalanan | Tujuan Kendaraan | User */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                Detail Perjalanan
              </label>
              {isCompletionMode && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/40 text-[#0066B2] dark:text-sky-300 text-[10px] font-bold">
                  <Lock className="w-2.5 h-2.5" /> Auto-Lock
                </span>
              )}
            </div>
            <div className="relative">
              <select
                value={isCompletionMode ? 'Selesai Perjalanan' : tripDetail}
                disabled={isCompletionMode}
                onChange={(e) => {
                  const nextVal = e.target.value as TripDetailType;
                  if (!isCompletionMode && nextVal === 'Selesai Perjalanan') return;
                  setTripDetail(nextVal);
                }}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold focus:outline-none ${
                  isCompletionMode
                    ? 'border border-sky-300/80 dark:border-sky-800 bg-slate-100/90 dark:bg-slate-800/80 font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed appearance-none pr-8'
                    : 'glass-sunken text-slate-800 dark:text-white cursor-pointer focus:ring-2 focus:ring-[#1D63B8]/40'
                }`}
              >
                {TRIP_DETAIL_OPTIONS.map((opt) => {
                  const optionDisabled =
                    !isCompletionMode && opt === 'Selesai Perjalanan';
                  return (
                    <option
                      key={opt}
                      value={opt}
                      disabled={optionDisabled}
                      className="text-slate-900 bg-white"
                    >
                      {optionDisabled
                        ? 'Selesai Perjalanan (Belum ada data Berangkat)'
                        : opt}
                    </option>
                  );
                })}
              </select>
              {isCompletionMode && (
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                Tujuan Kendaraan
              </label>
              {isCompletionMode && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0066B2] dark:text-sky-300">
                  <Lock className="w-2.5 h-2.5" /> Auto-Lock
                </span>
              )}
            </div>
            <input
              type="text"
              required
              readOnly={isCompletionMode}
              tabIndex={isCompletionMode ? -1 : undefined}
              value={destination}
              onChange={(e) => {
                if (!isCompletionMode) setDestination(e.target.value);
              }}
              placeholder="Masukkan tujuan perjalanan"
              className={`w-full px-3.5 py-2.5 rounded-xl text-xs focus:outline-none ${
                isCompletionMode
                  ? 'border border-sky-300/80 dark:border-sky-800 bg-slate-100/90 dark:bg-slate-800/80 font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none'
                  : 'glass-sunken text-slate-800 dark:text-white focus:ring-2 focus:ring-[#1D63B8]/40'
              }`}
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                User
              </label>
              {isCompletionMode && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0066B2] dark:text-sky-300">
                  <Lock className="w-2.5 h-2.5" /> Auto-Lock
                </span>
              )}
            </div>
            <input
              type="text"
              required
              readOnly={isCompletionMode}
              tabIndex={isCompletionMode ? -1 : undefined}
              value={tripUser}
              onChange={(e) => {
                if (!isCompletionMode) setTripUser(e.target.value);
              }}
              placeholder="Nama pengguna / unit pemohon"
              className={`w-full px-3.5 py-2.5 rounded-xl text-xs focus:outline-none ${
                isCompletionMode
                  ? 'border border-sky-300/80 dark:border-sky-800 bg-slate-100/90 dark:bg-slate-800/80 font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none'
                  : 'glass-sunken text-slate-800 dark:text-white focus:ring-2 focus:ring-[#1D63B8]/40'
              }`}
            />
          </div>
        </div>

        {/* Baris 3: KM Awal | KM Akhir */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                KM Awal
              </label>
              {isKmStartLocked && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-[#00A859] dark:text-emerald-300 text-[10px] font-bold">
                  <Lock className="w-2.5 h-2.5" />
                  Auto-Lock
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                required
                readOnly={isKmStartLocked}
                tabIndex={isKmStartLocked ? -1 : undefined}
                value={formatKmInput(kmStart)}
                onChange={(e) => {
                  if (!isKmStartLocked) setKmStart(parseKmDigits(e.target.value));
                }}
                placeholder="0"
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-mono focus:outline-none ${
                  isKmStartLocked
                    ? 'border border-emerald-300/80 dark:border-emerald-800 bg-slate-100/90 dark:bg-slate-800/80 font-bold text-[#0D3B7A] dark:text-sky-300 cursor-not-allowed select-none pr-8'
                    : 'glass-sunken text-slate-800 dark:text-white focus:ring-2 focus:ring-[#1D63B8]/40'
                }`}
              />
              {isKmStartLocked && (
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                KM Akhir
              </label>
              {isKmEndLocked ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-bold">
                  <Lock className="w-2.5 h-2.5" />
                  Kosong &amp; Auto-Lock (Berangkat)
                </span>
              ) : (
                <span className="text-[10px] font-bold text-[#00A859] dark:text-emerald-400">
                  Wajib Diisi
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                required={!isKmEndLocked}
                readOnly={isKmEndLocked}
                tabIndex={isKmEndLocked ? -1 : undefined}
                value={isKmEndLocked ? '' : formatKmInput(kmEnd)}
                onChange={(e) => {
                  if (!isKmEndLocked) setKmEnd(parseKmDigits(e.target.value));
                }}
                placeholder={isKmEndLocked ? 'Diisi saat Selesai Perjalanan' : 'Masukkan KM akhir'}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-mono focus:outline-none ${
                  isKmEndLocked
                    ? 'border border-slate-300/80 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 cursor-not-allowed select-none pr-8'
                    : `glass-sunken text-slate-800 dark:text-white focus:ring-2 focus:ring-[#1D63B8]/40 ${
                        kmEnd !== '' &&
                        (Number(parseKmDigits(kmEnd)) || 0) < (Number(parseKmDigits(kmStart)) || 0)
                          ? '!border-rose-500 ring-2 ring-rose-300'
                          : ''
                      }`
                }`}
              />
              {isKmEndLocked && (
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>
            {!isKmEndLocked &&
              kmEnd !== '' &&
              (Number(parseKmDigits(kmEnd)) || 0) < (Number(parseKmDigits(kmStart)) || 0) && (
                <p className="mt-1 text-[11px] font-semibold text-rose-600">
                  KM Akhir tidak boleh kurang dari KM Awal.
                </p>
              )}
          </div>
        </div>

        {/* Baris 4: Dokumentasi (Kamera/Galeri auto-compress) | Nama dan Paraf Digital */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start pt-1">
          <div className="glass-sunken rounded-2xl p-4 space-y-3">
            <div>
              <label className="block text-xs font-bold text-[#0D3B7A] dark:text-sky-200">
                Dokumentasi
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Ambil foto langsung dari kamera atau pilih dari galeri (auto-compress JPEG).
              </p>
            </div>

            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => void handleGalleryUpload(e.target.files)}
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={compressing}
                onClick={() => setCameraOpen(true)}
                className="btn-ocean inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5" />
                Ambil Foto Kamera
              </button>
              <button
                type="button"
                disabled={compressing}
                onClick={() => galleryInputRef.current?.click()}
                className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-[#0D3B7A] dark:text-sky-200 cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                {compressing ? 'Mengompresi...' : 'Pilih Dari Galeri'}
              </button>
            </div>

            {photos.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                {photos.map((ph, idx) => (
                  <div
                    key={`${ph.fileName}-${idx}`}
                    className="relative rounded-xl overflow-hidden border border-white/80 dark:border-slate-700 bg-slate-900/90 group"
                  >
                    <img
                      src={ph.dataUrl}
                      alt={`Dokumentasi ${idx + 1}`}
                      onClick={() => setPreviewPhoto(ph)}
                      className="w-full h-24 object-cover cursor-pointer"
                    />
                    <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-white text-[9.5px] font-mono">
                      {Math.max(1, Math.round(ph.sizeBytes / 1024))} KB
                    </span>
                    <button
                      type="button"
                      onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      title="Hapus foto"
                      className="absolute top-1 right-1 p-1 rounded-full bg-rose-600 text-white shadow hover:bg-rose-700 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-sunken rounded-2xl p-4 space-y-3">
            <div>
              <label className="block text-xs font-bold text-[#0D3B7A] dark:text-sky-200 mb-1.5">
                Nama dan Paraf Digital
              </label>
              <input
                type="text"
                required
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder="Nama lengkap petugas / driver"
                className="w-full px-3.5 py-2 rounded-xl bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium"
              />
            </div>
            <SignaturePad
              label="Paraf Digital"
              value={signatureData}
              onChange={setSignatureData}
              height={120}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/60">
          <button
            type="submit"
            disabled={compressing}
            className="btn-fresh inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {isCompletionMode
              ? 'Simpan Selesai Perjalanan'
              : tripDetail === 'Berangkat'
                ? 'Simpan Berangkat'
                : 'Simpan Log Kendaraan'}
          </button>
        </div>
      </form>

      {/* ==================== TABEL RIWAYAT CATATAN IN OUT KENDARAAN ==================== */}
      <div className="glass-raised rounded-2xl overflow-hidden border border-white/80 dark:border-slate-700/70">
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/70 dark:border-slate-700/60">
          <div>
            <h3 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
              Riwayat Catatan In Out Kendaraan
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Arsip pergerakan masuk/keluar, pengisian BBM, kilometer, foto dokumentasi, dan paraf digital.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter riwayat kendaraan"
              value={filterVehicleId}
              onChange={(e) => setFilterVehicleId(e.target.value)}
              className="glass-sunken rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <option value="ALL">Semua Kendaraan</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} — {v.displayName}
                </option>
              ))}
            </select>

            <div className="glass-sunken rounded-xl inline-flex items-center gap-1.5 px-2.5 py-1.5">
              <MayapadaDatePicker aria-label="Tanggal mulai export log (dd/mm/yy)" value={exportDateFrom} onChange={(val) => setExportDateFrom(val)} className="bg-transparent text-xs font-mono text-slate-700 dark:text-slate-200 outline-none" hideIcon />
              <span className="text-[11px] font-bold text-slate-400">-</span>
              <MayapadaDatePicker aria-label="Tanggal akhir export log (dd/mm/yy)" value={exportDateTo} onChange={(val) => setExportDateTo(val)} className="bg-transparent text-xs font-mono text-slate-700 dark:text-slate-200 outline-none" hideIcon />
              {(exportDateFrom || exportDateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setExportDateFrom('');
                    setExportDateTo('');
                  }}
                  title="Reset rentang tanggal"
                  className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleExportExcel}
              className="btn-fresh inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Tanggal</th>
                <th className="px-4 py-3 font-semibold">Kendaraan</th>
                <th className="px-4 py-3 font-semibold">Portal</th>
                <th className="px-4 py-3 font-semibold">Driver</th>
                <th className="px-4 py-3 font-semibold">Detail Perjalanan</th>
                <th className="px-4 py-3 font-semibold">Tujuan &amp; User</th>
                <th className="px-4 py-3 font-semibold">KM Awal / Akhir</th>
                <th className="px-4 py-3 font-semibold">Paraf</th>
                <th className="px-4 py-3 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                    Belum ada catatan in out kendaraan. Isi formulir di atas untuk menyimpan log baru.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((rec) => {
                  const isActiveDepartureRow =
                    rec.tripDetail === 'Berangkat' && !completedDepartureIds.has(rec.id);
                  return (
                    <tr key={rec.id} className="hover:bg-sky-50/60 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-4 py-3 font-mono font-semibold whitespace-nowrap">
                        {formatDateDdMmYy(rec.tripDate)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#0D3B7A] dark:text-white">{rec.plateNumber}</div>
                        <div className="text-[11px] text-slate-500">{rec.vehicleName}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-800 dark:text-slate-100">
                        {rec.portal || '-'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{rec.driverName}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-bold ${
                            rec.tripDetail === 'Isi Bahan Bakar Kendaraan'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : rec.tripDetail === 'Selesai Perjalanan'
                                ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                                : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                          }`}
                        >
                          {rec.tripDetail}
                        </span>
                        {isActiveDepartureRow && (
                          <div className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                            Belum Selesai
                          </div>
                        )}
                        {rec.fuelLiters !== null && rec.fuelLiters > 0 && (
                          <div className="text-[11px] font-mono font-bold text-[#16803C] dark:text-emerald-400 mt-0.5">
                            {rec.fuelLiters.toLocaleString('id-ID')} L
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-slate-800 dark:text-slate-100">{rec.destination || '-'}</div>
                        <div className="text-[11px] text-slate-500">User: {rec.user || '-'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        <div>{rec.kmStart.toLocaleString('id-ID')} KM</div>
                        <div className="text-[11px] text-[#1D63B8] dark:text-sky-400">
                          {rec.kmEnd !== null && rec.kmEnd !== undefined
                            ? `s/d ${rec.kmEnd.toLocaleString('id-ID')} KM`
                            : 's/d -'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          {rec.signerName}
                        </div>
                        <div className="text-[10.5px] text-slate-500">
                          {rec.photos.length} foto
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewRecord(rec)}
                            title="Lihat detail"
                            className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[#0D3B7A] dark:text-sky-300 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteLog(rec.id)}
                            title="Hapus catatan"
                            className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-rose-200 dark:border-rose-800/60 text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

      {/* Modal Camera Capture */}
      <CameraCaptureModal
        open={cameraOpen}
        title="Ambil Foto Dokumentasi Log Kendaraan"
        subtitle="Foto otomatis dikompresi ke JPEG hemat ruang."
        filePrefix="log_kendaraan"
        maxDimension={1000}
        maxBytes={120_000}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />

      {/* Modal Preview Foto Tunggal */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0B1528] p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#0D3B7A] dark:text-white truncate">
                {previewPhoto.fileName}
              </span>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewPhoto.dataUrl}
              alt="Preview Dokumentasi"
              className="max-h-[70vh] w-full object-contain rounded-xl bg-slate-950"
            />
          </div>
        </div>
      )}

      {/* Modal Detail Log Kendaraan */}
      {previewRecord && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setPreviewRecord(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-700 p-5 space-y-4 my-auto shadow-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-extrabold text-[#0D3B7A] dark:text-white">
                  Detail Catatan In Out — {previewRecord.plateNumber}
                </h3>
                <p className="text-xs text-slate-500">{previewRecord.vehicleName}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewRecord(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-slate-500">Tanggal</div>
                <div className="font-mono font-bold">{formatDateDdMmYy(previewRecord.tripDate)}</div>
              </div>
              <div>
                <div className="text-slate-500">Nama Driver</div>
                <div className="font-bold">{previewRecord.driverName}</div>
              </div>
              <div>
                <div className="text-slate-500">Portal</div>
                <div className="font-mono font-bold">{previewRecord.portal || '-'}</div>
              </div>
              <div>
                <div className="text-slate-500">Detail Perjalanan</div>
                <div className="font-bold">{previewRecord.tripDetail}</div>
              </div>
              {previewRecord.fuelLiters !== null && (
                <div>
                  <div className="text-slate-500">Jumlah Liter Bensin</div>
                  <div className="font-mono font-bold text-[#16803C]">
                    {previewRecord.fuelLiters.toLocaleString('id-ID')} L
                  </div>
                </div>
              )}
              <div>
                <div className="text-slate-500">Tujuan</div>
                <div className="font-bold">{previewRecord.destination || '-'}</div>
              </div>
              <div>
                <div className="text-slate-500">User</div>
                <div className="font-bold">{previewRecord.user || '-'}</div>
              </div>
              <div>
                <div className="text-slate-500">KM Awal</div>
                <div className="font-mono font-bold">{previewRecord.kmStart.toLocaleString('id-ID')} KM</div>
              </div>
              <div>
                <div className="text-slate-500">KM Akhir</div>
                <div className="font-mono font-bold">
                  {previewRecord.kmEnd !== null && previewRecord.kmEnd !== undefined
                    ? `${previewRecord.kmEnd.toLocaleString('id-ID')} KM`
                    : '-'}
                </div>
              </div>
            </div>

            {previewRecord.photos.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-[#0D3B7A] dark:text-sky-200">
                  Foto Dokumentasi ({previewRecord.photos.length})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {previewRecord.photos.map((ph, idx) => (
                    <img
                      key={`${ph.fileName}-${idx}`}
                      src={ph.dataUrl}
                      alt={`Foto ${idx + 1}`}
                      onClick={() => setPreviewPhoto(ph)}
                      className="w-full h-28 object-cover rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer"
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl glass-sunken p-3 text-center space-y-1.5">
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                Paraf Digital — {previewRecord.signerName}
              </div>
              {previewRecord.signatureData && (
                <img
                  src={previewRecord.signatureData}
                  alt="Paraf Digital"
                  className="h-20 mx-auto object-contain bg-white rounded-lg px-2 py-1"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
