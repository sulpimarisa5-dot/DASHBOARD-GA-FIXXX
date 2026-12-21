import {
  Camera,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Fuel,
  ImagePlus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { exportRowsToExcel } from '../../utils/exportUtils';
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
  fuelLiters: number | null;
  destination: string;
  user: string;
  kmStart: number;
  kmEnd: number;
  photos: CompressedCameraPhoto[];
  signerName: string;
  signatureData: string;
  createdAt: string;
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

function getWeekBucketKey(isoDate: string): string {
  const clean = (isoDate || '').slice(0, 10);
  const parsed = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return clean;
  const day = parsed.getDay();
  const diffToMon = (day + 6) % 7;
  const monday = new Date(parsed);
  monday.setDate(parsed.getDate() - diffToMon);
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
}

function loadLogs(): VehicleInOutLogRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as VehicleInOutLogRecord[]) : [];
  } catch {
    return [];
  }
}

function persistLogs(logs: VehicleInOutLogRecord[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
  } catch {
    // Handle storage quota silently
  }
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
  const [kmStart, setKmStart] = useState<string>('');
  const [kmEnd, setKmEnd] = useState<string>('');
  const [photos, setPhotos] = useState<CompressedCameraPhoto[]>([]);
  const [signerName, setSignerName] = useState<string>(userName || '');
  const [signatureData, setSignatureData] = useState<string>('');

  const [cameraOpen, setCameraOpen] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [previewRecord, setPreviewRecord] = useState<VehicleInOutLogRecord | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<CompressedCameraPhoto | null>(null);
  const [filterVehicleId, setFilterVehicleId] = useState<string>('ALL');

  // Export Excel filter state
  const [exportScope, setExportScope] = useState<'WEEK' | 'MONTH' | 'YEAR'>('MONTH');
  const [exportDate, setExportDate] = useState<string>(() => getTodayIso());
  const [exportMonth, setExportMonth] = useState<string>(() => getTodayIso().slice(0, 7));
  const [exportYear, setExportYear] = useState<string>(() => getTodayIso().slice(0, 4));

  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const availableExportYears = useMemo(() => {
    const years = new Set<string>([getTodayIso().slice(0, 4)]);
    for (const item of logs) {
      const yr = (item.tripDate || '').slice(0, 4);
      if (/^\d{4}$/.test(yr)) years.add(yr);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [logs]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === vehicleId) ?? vehicles[0],
    [vehicles, vehicleId],
  );

  const filteredLogs = useMemo(() => {
    if (filterVehicleId === 'ALL') return logs;
    return logs.filter((item) => item.vehicleId === filterVehicleId);
  }, [logs, filterVehicleId]);

  const handleVehicleChange = (nextId: string) => {
    setVehicleId(nextId);
    const match = vehicles.find((v) => v.id === nextId);
    if (match?.driver && !driverName.trim()) {
      setDriverName(match.driver);
    }
  };

  const handleCameraCapture = (photo: CompressedCameraPhoto) => {
    setPhotos((prev) => [...prev, photo]);
    setCameraOpen(false);
  };

  const handleGalleryUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setCompressing(true);
    setFeedback(null);
    try {
      const nextPhotos: CompressedCameraPhoto[] = [];
      for (const file of Array.from(files)) {
        const compressed = await compressImageFileToJpeg(file, 'log_kendaraan', 1000, 120_000);
        nextPhotos.push(compressed);
      }
      setPhotos((prev) => [...prev, ...nextPhotos]);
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
    if (!tripDate) {
      setFeedback({ type: 'err', text: 'Tanggal Perjalanan wajib diisi.' });
      return;
    }
    if (!driverName.trim()) {
      setFeedback({ type: 'err', text: 'Nama Driver wajib diisi.' });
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
      tripDetail,
      fuelLiters: parsedFuel,
      destination: destination.trim(),
      user: tripUser.trim(),
      kmStart: Number(kmStart) || 0,
      kmEnd: Number(kmEnd) || 0,
      photos,
      signerName: signerName.trim(),
      signatureData,
      createdAt: new Date().toISOString(),
    };

    const nextLogs = [newRecord, ...logs];
    setLogs(nextLogs);
    persistLogs(nextLogs);

    setFeedback({
      type: 'ok',
      text: `Catatan In Out ${selectedVehicle.plateNumber} (${tripDetail}) berhasil disimpan.`,
    });

    // Reset form fields while keeping selected vehicle & date
    setDriverName('');
    setPortal('');
    setTripDetail('Berangkat');
    setFuelLiters('');
    setDestination('');
    setTripUser('');
    setKmStart('');
    setKmEnd('');
    setPhotos([]);
    setSignatureData('');
  };

  const handleDeleteLog = (id: string) => {
    const nextLogs = logs.filter((item) => item.id !== id);
    setLogs(nextLogs);
    persistLogs(nextLogs);
    if (previewRecord?.id === id) setPreviewRecord(null);
  };

  const handleExportExcel = () => {
    const targetWeekKey = getWeekBucketKey(exportDate);
    const exportList = filteredLogs.filter((rec) => {
      const d = (rec.tripDate || '').slice(0, 10);
      if (exportScope === 'WEEK') return getWeekBucketKey(d) === targetWeekKey;
      if (exportScope === 'MONTH') return d.slice(0, 7) === exportMonth;
      return d.slice(0, 4) === exportYear;
    });

    const periodLabel =
      exportScope === 'WEEK'
        ? `Minggu ${formatDateDdMmYy(targetWeekKey)}`
        : exportScope === 'MONTH'
          ? `Bulan ${exportMonth}`
          : `Tahun ${exportYear}`;

    exportRowsToExcel(
      `Log-Kendaraan-${exportScope === 'WEEK' ? targetWeekKey : exportScope === 'MONTH' ? exportMonth : exportYear}`,
      'Laporan Log In Out Kendaraan Operasional MHKN',
      [
        'Tanggal',
        'Plat Nomor',
        'Kendaraan',
        'Nama Driver',
        'Portal',
        'Detail Perjalanan',
        'Jumlah Liter Bensin (L)',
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
        'Jumlah Liter Bensin (L)': r.fuelLiters ?? 0,
        'Tujuan Kendaraan': r.destination || '-',
        User: r.user || '-',
        'KM Awal': r.kmStart,
        'KM Akhir': r.kmEnd,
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
        </div>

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
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              Tanggal Perjalanan
            </label>
            <input
              type="date"
              required
              value={tripDate}
              onChange={(e) => setTripDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs font-mono text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              Nama Driver
            </label>
            <input
              type="text"
              required
              value={driverName}
              onChange={(e) => setDriverName(e.target.value)}
              placeholder="Masukkan nama driver"
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              Portal
            </label>
            <input
              type="text"
              value={portal}
              onChange={(e) => setPortal(e.target.value)}
              placeholder="Contoh: Portal Utama / IGD"
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>
        </div>

        {/* Baris 2: Detail Perjalanan | Jumlah Liter Bensin (selalu tampil) | Tujuan Kendaraan */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              Detail Perjalanan
            </label>
            <select
              value={tripDetail}
              onChange={(e) => setTripDetail(e.target.value as TripDetailType)}
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs font-semibold text-slate-800 dark:text-white cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            >
              {TRIP_DETAIL_OPTIONS.map((opt) => (
                <option key={opt} value={opt} className="text-slate-900 bg-white">
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              <Fuel className="w-3.5 h-3.5 text-[#16803C] dark:text-emerald-400" />
              Jumlah Liter Bensin
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={fuelLiters}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9.,]/g, '');
                const parts = raw.split(/[.,]/);
                const sep = raw.match(/[.,]/)?.[0] ?? '.';
                const normalized =
                  parts.length > 2
                    ? `${parts[0]}${sep}${parts.slice(1).join('')}`
                    : raw;
                setFuelLiters(normalized);
              }}
              placeholder="Contoh: 24,596"
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs font-mono text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              Tujuan Kendaraan
            </label>
            <input
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Masukkan tujuan perjalanan"
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>
        </div>

        {/* Baris 3: User | KM Awal | KM Akhir */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              User
            </label>
            <input
              type="text"
              value={tripUser}
              onChange={(e) => setTripUser(e.target.value)}
              placeholder="Nama pengguna / unit pemohon"
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              KM Awal
            </label>
            <input
              type="number"
              step="any"
              min={0}
              value={kmStart}
              onChange={(e) => setKmStart(e.target.value)}
              placeholder="0"
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs font-mono text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              KM Akhir
            </label>
            <input
              type="number"
              step="any"
              min={0}
              value={kmEnd}
              onChange={(e) => setKmEnd(e.target.value)}
              placeholder="0"
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs font-mono text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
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
            Simpan Log Kendaraan
          </button>
        </div>
      </form>

      {/* ==================== TABEL RIWAYAT CATATAN IN OUT KENDARAAN ==================== */}
      <div className="glass-raised rounded-2xl overflow-hidden border border-white/80 dark:border-slate-700/70">
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/70 dark:border-slate-700/60">
          <div>
            <h3 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
              Riwayat Catatan In Out Kendaraan ({filteredLogs.length})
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

            <select
              aria-label="Periode export Excel log kendaraan"
              value={exportScope}
              onChange={(e) => setExportScope(e.target.value as 'WEEK' | 'MONTH' | 'YEAR')}
              className="glass-sunken rounded-xl px-3 py-1.5 text-xs font-semibold text-[#0D3B7A] dark:text-slate-100 cursor-pointer"
            >
              <option value="WEEK">Minggu</option>
              <option value="MONTH">Bulan</option>
              <option value="YEAR">Tahun</option>
            </select>

            {exportScope === 'WEEK' && (
              <input
                type="date"
                aria-label="Pilih tanggal minggu export log"
                value={exportDate}
                onChange={(e) => setExportDate(e.target.value)}
                className="glass-sunken rounded-xl px-2.5 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200"
              />
            )}
            {exportScope === 'MONTH' && (
              <input
                type="month"
                aria-label="Pilih bulan export log"
                value={exportMonth}
                onChange={(e) => setExportMonth(e.target.value)}
                className="glass-sunken rounded-xl px-2.5 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200"
              />
            )}
            {exportScope === 'YEAR' && (
              <select
                aria-label="Pilih tahun export log"
                value={exportYear}
                onChange={(e) => setExportYear(e.target.value)}
                className="glass-sunken rounded-xl px-3 py-1.5 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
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
                <th className="px-4 py-3 font-semibold">Driver &amp; Portal</th>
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
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                    Belum ada catatan in out kendaraan. Isi formulir di atas untuk menyimpan log baru.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((rec) => (
                  <tr key={rec.id} className="hover:bg-sky-50/60 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="px-4 py-3 font-mono font-semibold whitespace-nowrap">
                      {formatDateDdMmYy(rec.tripDate)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#0D3B7A] dark:text-white">{rec.plateNumber}</div>
                      <div className="text-[11px] text-slate-500">{rec.vehicleName}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">{rec.driverName}</div>
                      <div className="text-[11px] text-slate-500">{rec.portal || '-'}</div>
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
                        s/d {rec.kmEnd.toLocaleString('id-ID')} KM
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
                ))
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
                <div className="font-bold">{previewRecord.portal || '-'}</div>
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
                <div className="font-mono font-bold">{previewRecord.kmEnd.toLocaleString('id-ID')} KM</div>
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
