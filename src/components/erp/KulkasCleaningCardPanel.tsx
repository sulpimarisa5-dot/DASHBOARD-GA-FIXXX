import {
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  Lock,
  MapPin,
  Save,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getLocalIsoDate } from '../../utils/erpLogic';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../utils/imageCompress';
import { getKvRecordDocMs, KV_UPDATED_EVENT, syncKvRecordsToCloud } from '../../utils/realtimeSync';
import { SignaturePad } from './SignaturePad';

interface KulkasCleaningCardPanelProps {
  userName: string;
}

type KulkasWeekSlot = 2 | 4;

interface KulkasSavedEntry {
  year: number;
  monthIndex: number;
  week: KulkasWeekSlot;
  location: string;
  dateIso: string; // YYYY-MM-DD
  notes: string;
  photo: CompressedCameraPhoto | null;
  csName: string;
  csSignature: string;
  hkName: string;
  hkSignature: string;
  savedAt: string;
}

const STORAGE_PREFIX = 'mhkn_kulkas_cleaning_card_v2_';

const YEARS = Array.from({ length: 2050 - 2027 + 1 }, (_, idx) => 2027 + idx);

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

const CLEAN_LOCATION_OPTIONS = [
  'Pantry Poliklinik Lt. 2',
  'Pantry IGD Lt. 1',
  'Pantry ICU Lt. 3',
  'Pantry Rawat Inap Lt. 5',
  'Pantry Rawat Inap Lt. 6',
  'Pantry Rawat Inap Lt. 7',
  'Pantry Kantor Manajemen Lt. 9',
  'Dapur Gizi & Nutrisi Lt. 1',
  'Ruang Dokter & Lounge Lt. 2',
  'Farmasi Sentral Lt. 1',
  'Laboratorium & Patologi Lt. 2',
];

function slotKey(monthIndex: number, week: KulkasWeekSlot): string {
  return `${monthIndex}-${week}`;
}

function formatIsoToDdMmYyyy(iso: string): string {
  if (!iso || iso.length < 10) return iso;
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function formatIsoToDdMm(iso: string): string {
  if (!iso || iso.length < 10) return '';
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
}

function loadYearEntries(year: number): Record<string, KulkasSavedEntry> {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${year}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, KulkasSavedEntry>) : {};
  } catch {
    return {};
  }
}

// Gabung per slot (Minggu 2/4 tiap bulan): versi savedAt terbaru menang.
// Mencegah isian slot lain dari perangkat lain hilang saat satu perangkat
// menyimpan berdasarkan state yang belum menerima snapshot KV terbaru.
function mergeYearEntries(
  local: Record<string, KulkasSavedEntry>,
  incoming: Record<string, KulkasSavedEntry>,
): Record<string, KulkasSavedEntry> {
  const merged: Record<string, KulkasSavedEntry> = { ...incoming };
  for (const [key, entry] of Object.entries(local)) {
    const prev = merged[key];
    if (!prev || String(entry.savedAt || '') >= String(prev.savedAt || '')) {
      merged[key] = entry;
    }
  }
  return merged;
}

function saveYearEntries(
  year: number,
  entries: Record<string, KulkasSavedEntry>,
  changedSlotKeys?: string[],
): void {
  const key = `${STORAGE_PREFIX}${year}`;
  try {
    window.localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    // Kuota lokal: versi lengkap tetap disinkronkan per slot di bawah.
  }
  // Sinkron per slot, bukan whole-year: save basi satu slot tidak
  // menimpa slot lain dari perangkat lain.
  const slots = changedSlotKeys ?? Object.keys(entries);
  const records = slots
    .filter((slot) => entries[slot])
    .map((slot) => ({ ...entries[slot], id: slot }) as unknown as Record<string, unknown>);
  // Partial: hanya slot berubah yang dikirim, slot lain bukan penghapusan.
  if (records.length > 0) syncKvRecordsToCloud(key, records, [], 'kulkas-cleaning-card', { partial: true });
}

export function KulkasCleaningCardPanel({ userName }: KulkasCleaningCardPanelProps) {
  const initialYear = Math.min(2050, Math.max(2027, new Date().getFullYear()));
  const [selectedYear, setSelectedYear] = useState<number>(initialYear);
  const [entries, setEntries] = useState<Record<string, KulkasSavedEntry>>(() => loadYearEntries(initialYear));
  const [activeSlot, setActiveSlot] = useState<{ monthIndex: number; week: KulkasWeekSlot }>({
    monthIndex: 0,
    week: 2,
  });

  // Real-time auto-locked date
  const [todayIso, setTodayIso] = useState<string>(() => getLocalIsoDate(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = getLocalIsoDate(new Date());
      setTodayIso((prev) => (prev !== next ? next : prev));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Form states
  const [location, setLocation] = useState('');
  const [locationDropdownOpen, setLocationDropdownOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState<CompressedCameraPhoto | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [csName, setCsName] = useState(userName || '');
  const [csSignature, setCsSignature] = useState('');
  const [hkName, setHkName] = useState('');
  const [hkSignature, setHkSignature] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  const entriesRef = useRef(entries);
  useEffect(() => { entriesRef.current = entries; }, [entries]);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const locationBoxRef = useRef<HTMLDivElement | null>(null);

  // Sync entries when year changes
  useEffect(() => {
    const loaded = loadYearEntries(selectedYear);
    setEntries(loaded);
    setFeedback(null);
    const existing = loaded[slotKey(activeSlot.monthIndex, activeSlot.week)];
    if (existing) {
      setLocation(existing.location);
      setNotes(existing.notes);
      setPhoto(existing.photo);
      setCsName(existing.csName);
      setCsSignature(existing.csSignature);
      setHkName(existing.hkName);
      setHkSignature(existing.hkSignature);
    } else {
      setNotes('');
      setPhoto(null);
      setCsSignature('');
      setHkSignature('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedYear]);

  useEffect(() => {
    const targetKey = `${STORAGE_PREFIX}${selectedYear}`;
    const onKvUpdated = (e: Event) => {
      const keys = (e as CustomEvent<{ keys?: string[] }>).detail?.keys ?? [];
      if (!keys.includes(targetKey)) return;
      const stored = loadYearEntries(selectedYear);
      const merged = mergeYearEntries(entriesRef.current, stored);
      setEntries(merged);
      // Tidak ada echo-save: meng-upload ulang gabungan bisa menimpa
      // slot yang lebih baru dari perangkat lain.
      // Segarkan form slot aktif dari perangkat lain hanya bila pengguna
      // belum mengubah form, agar ketikan yang sedang berjalan tidak hilang.
      const form = formStateRef.current;
      const key = slotKey(form.activeSlot.monthIndex, form.activeSlot.week);
      const previous = entriesRef.current[key];
      const next = merged[key];
      const unchangedForm = !previous
        ? !form.notes.trim() && !form.photo && !form.csSignature && !form.hkSignature
        : form.location === previous.location &&
          form.notes === previous.notes &&
          JSON.stringify(form.photo) === JSON.stringify(previous.photo) &&
          form.csName === previous.csName &&
          form.csSignature === previous.csSignature &&
          form.hkName === previous.hkName &&
          form.hkSignature === previous.hkSignature;
      if (unchangedForm && JSON.stringify(previous) !== JSON.stringify(next)) {
        if (next) {
          setLocation(next.location);
          setNotes(next.notes);
          setPhoto(next.photo);
          setCsName(next.csName);
          setCsSignature(next.csSignature);
          setHkName(next.hkName);
          setHkSignature(next.hkSignature);
        } else {
          setNotes('');
          setPhoto(null);
          setCsSignature('');
          setHkSignature('');
        }
      }
    };
    // Fallback antar-tab: KV ditulis tab lain ke localStorage memicu event
    // storage (bukan KV_UPDATED) di tab ini; fokus juga menyegarkan.
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === targetKey) {
        onKvUpdated(new CustomEvent(KV_UPDATED_EVENT, { detail: { keys: [targetKey] } }));
      }
    };
    const onFocus = () =>
      onKvUpdated(new CustomEvent(KV_UPDATED_EVENT, { detail: { keys: [targetKey] } }));
    window.addEventListener(KV_UPDATED_EVENT, onKvUpdated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(KV_UPDATED_EVENT, onKvUpdated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
    };
  }, [selectedYear]);

  // Close location dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (locationBoxRef.current && !locationBoxRef.current.contains(e.target as Node)) {
        setLocationDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const formStateRef = useRef({ location, notes, photo, csName, csSignature, hkName, hkSignature, activeSlot });
  formStateRef.current = { location, notes, photo, csName, csSignature, hkName, hkSignature, activeSlot };

  const handleSelectSlot = (monthIndex: number, week: KulkasWeekSlot) => {
    setActiveSlot({ monthIndex, week });
    setFeedback(null);
    const existing = entries[slotKey(monthIndex, week)];
    if (existing) {
      setLocation(existing.location);
      setNotes(existing.notes);
      setPhoto(existing.photo);
      setCsName(existing.csName);
      setCsSignature(existing.csSignature);
      setHkName(existing.hkName);
      setHkSignature(existing.hkSignature);
    } else {
      setNotes('');
      setPhoto(null);
      setCsName(userName || '');
      setCsSignature('');
      setHkName('');
      setHkSignature('');
    }
  };

  const handlePhotoFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setFeedback({ type: 'err', text: 'Bukti dokumentasi harus berupa file gambar.' });
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'Ukuran foto asli melebihi 15 MB. Gunakan foto dengan ukuran lebih kecil.' });
      return;
    }
    setCompressing(true);
    setFeedback(null);
    try {
      const compressed = await compressImageFileToJpeg(file, 'kulkas_doc', 900, 90_000);
      setPhoto(compressed);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memproses dan mengompresi foto.',
      });
    } finally {
      setCompressing(false);
      if (cameraRef.current) cameraRef.current.value = '';
      if (galleryRef.current) galleryRef.current.value = '';
    }
  };

  const filteredLocations = useMemo(() => {
    const q = location.trim().toLowerCase();
    if (!q) return CLEAN_LOCATION_OPTIONS;
    return CLEAN_LOCATION_OPTIONS.filter((opt) => opt.toLowerCase().includes(q));
  }, [location]);

  const completedCount = useMemo(() => {
    let count = 0;
    for (let m = 0; m < 12; m += 1) {
      if (entries[slotKey(m, 2)]) count += 1;
      if (entries[slotKey(m, 4)]) count += 1;
    }
    return count;
  }, [entries]);

  const pct = Math.round((completedCount / 24) * 100);
  const circleRadius = 21;
  const circleCircumference = 2 * Math.PI * circleRadius;
  const strokeOffset = circleCircumference - (pct / 100) * circleCircumference;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!location.trim()) {
      setFeedback({ type: 'err', text: 'Lokasi Unit / Area wajib diisi.' });
      return;
    }
    if (!notes.trim()) {
      setFeedback({ type: 'err', text: 'Catatan / Keterangan Kondisi wajib diisi.' });
      return;
    }
    if (!csName.trim() || !csSignature) {
      setFeedback({ type: 'err', text: 'Nama dan Paraf Digital Petugas CS wajib dilengkapi.' });
      return;
    }
    if (!hkName.trim() || !hkSignature) {
      setFeedback({ type: 'err', text: 'Nama dan Paraf Digital Petugas HK wajib dilengkapi.' });
      return;
    }

    const key = slotKey(activeSlot.monthIndex, activeSlot.week);
    // Slot yang sama sudah disimpan perangkat lain setelah form dibuka:
    // save basi tidak menimpa foto/TTD terbaru.
    const baseSavedMs = Date.parse(entries[key]?.savedAt || '') || 0;
    const remoteDocMs = getKvRecordDocMs(`${STORAGE_PREFIX}${selectedYear}`, key);
    const storedSlot = loadYearEntries(selectedYear)[key];
    const storedSavedMs = Date.parse(storedSlot?.savedAt || '') || 0;
    if ((remoteDocMs > baseSavedMs + 5 * 60_000 && storedSavedMs <= baseSavedMs) ||
        storedSavedMs > baseSavedMs + 5 * 60_000) {
      setFeedback({ type: 'err', text: 'Slot ini baru disimpan dari perangkat lain. Muat ulang slot sebelum menyimpan.' });
      if (storedSlot) setEntries(mergeYearEntries(entries, loadYearEntries(selectedYear)));
      return;
    }
    const payload: KulkasSavedEntry = {
      year: selectedYear,
      monthIndex: activeSlot.monthIndex,
      week: activeSlot.week,
      location: location.trim(),
      dateIso: todayIso,
      notes: notes.trim(),
      photo,
      csName: csName.trim(),
      csSignature,
      hkName: hkName.trim(),
      hkSignature,
      savedAt: new Date().toISOString(),
    };

    const nextEntries = mergeYearEntries(
      { ...entries, [key]: payload },
      loadYearEntries(selectedYear),
    );
    // Payload yang baru disimpan selalu menang untuk slot ini.
    nextEntries[key] = payload;
    setEntries(nextEntries);
    saveYearEntries(selectedYear, nextEntries, [key]);
    setFeedback({
      type: 'ok',
      text: `Catatan ${MONTH_NAMES[activeSlot.monthIndex]} Minggu ${activeSlot.week} (${selectedYear}) berhasil disimpan.`,
    });
  };

  return (
    <div className="space-y-4">
      {/* ==================== HEADER BANNER #MHKN-HYG-KULKAS ==================== */}
      <div className="glass-raised rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 min-w-0">
          <div className="bg-white/95 rounded-xl px-3 py-2 header-logo-emboss shrink-0 inline-flex items-center justify-center self-start sm:self-center">
            {!logoFailed ? (
              <img
                src="/assets/aistudio/logo_mayapada_684a4f40.png"
                alt="Mayapada Hospital"
                referrerPolicy="no-referrer"
                className="h-9 sm:h-10 w-auto object-contain select-none"
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <span className="text-xs font-extrabold text-[#0D3B7A]">mayapada hospital</span>
            )}
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                Kartu Pembersihan Kulkas
              </h2>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#16803C] text-white text-[10.5px] font-mono font-bold shadow-xs">
                #MHKN-HYG-KULKAS
              </span>
            </div>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Rekap Pembersihan Bulanan (Setiap 2 Minggu) &bull; Mayapada Hospital Kuningan
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Jl. H. R. Rasuna Said Kav C-18, Jakarta Selatan
            </p>
          </div>
        </div>

        {/* Right Controls: Year Dropdown + Active Badge + Circular Progress */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="kulkas-year-select"
              className="text-[10.5px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400"
            >
              Tahun Kontrol:
            </label>
            <select
              id="kulkas-year-select"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="glass-sunken rounded-xl px-3 py-1.5 text-xs font-bold text-[#0D3B7A] dark:text-white font-mono cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            >
              {YEARS.map((y) => (
                <option key={y} value={y} className="text-slate-900 bg-white">
                  {y}
                </option>
              ))}
            </select>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#16803C]/12 border border-[#16803C]/35 text-[#16803C] dark:text-emerald-300 text-xs font-bold">
            <span className="w-2 h-2 rounded-full bg-[#16803C]" />
            Status: Aktif
          </span>

          <div className="glass-sunken rounded-2xl px-3 py-2 flex items-center gap-2.5">
            <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
              <svg className="w-12 h-12 -rotate-90" viewBox="0 0 50 50">
                <circle
                  cx="25"
                  cy="25"
                  r={circleRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4.5"
                  className="text-slate-200 dark:text-slate-700"
                />
                <circle
                  cx="25"
                  cy="25"
                  r={circleRadius}
                  fill="none"
                  stroke="#16803C"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={circleCircumference}
                  strokeDashoffset={strokeOffset}
                  className="transition-all duration-300"
                />
              </svg>
              <span className="absolute text-[10.5px] font-extrabold font-mono text-[#0D3B7A] dark:text-white tabular-nums">
                {pct}%
              </span>
            </div>
            <div className="leading-tight">
              <div className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                Penyelesaian:
              </div>
              <div className="text-xs font-extrabold text-[#0D3B7A] dark:text-white font-mono tabular-nums">
                {completedCount}/24 Slot ({pct}%)
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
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

      {/* ==================== 3-COLUMN DESKTOP LAYOUT ==================== */}
      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* KOLOM 1 (KIRI): LEMBAR REKAP 12 BULAN */}
        <section className="lg:col-span-4 glass-raised rounded-2xl p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70 dark:border-slate-700/60">
            <div>
              <h3 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
                Lembar Rekap 12 Bulan
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Periode Tahun {selectedYear} &bull; Pilih slot Minggu 2 / Minggu 4
              </p>
            </div>
            <span className="text-[10.5px] font-bold font-mono px-2 py-0.5 rounded-lg bg-[#1D63B8]/12 text-[#1D63B8] dark:text-sky-300">
              {completedCount}/24
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {MONTH_NAMES.map((monthName, monthIdx) => (
              <div
                key={monthName}
                className="glass-sunken rounded-xl p-1.5 space-y-1.5"
              >
                <div className="text-[11px] font-bold text-[#0D3B7A] dark:text-slate-100 text-center truncate">
                  {monthName}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {([2, 4] as KulkasWeekSlot[]).map((wk) => {
                    const entry = entries[slotKey(monthIdx, wk)];
                    const isActive =
                      activeSlot.monthIndex === monthIdx && activeSlot.week === wk;
                    const isDone = Boolean(entry);

                    let boxClass =
                      'bg-slate-200/75 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 border border-slate-300/60 dark:border-slate-700/60 hover:border-[#1D63B8]/50';
                    let subText = '—';

                    if (isActive) {
                      boxClass =
                        'bg-[#1D63B8] text-white border border-[#1D63B8] shadow-[inset_0_1.5px_2px_rgba(255,255,255,0.35),0_4px_10px_-3px_rgba(29,99,184,0.5)]';
                      subText = isDone ? `✓ ${formatIsoToDdMm(entry.dateIso)}` : '● Diisi';
                    } else if (isDone) {
                      boxClass =
                        'bg-[#16803C] text-white border border-[#16803C] shadow-[inset_0_1.5px_2px_rgba(255,255,255,0.3),0_4px_10px_-3px_rgba(22,128,60,0.45)]';
                      subText = `✓ ${formatIsoToDdMm(entry.dateIso)}`;
                    }

                    return (
                      <button
                        key={wk}
                        type="button"
                        onClick={() => handleSelectSlot(monthIdx, wk)}
                        className={`rounded-lg px-1 py-1.5 flex flex-col items-center justify-center leading-tight transition-all cursor-pointer ${boxClass}`}
                        title={`${monthName} Minggu ${wk}${isDone ? ` — Selesai ${formatIsoToDdMmYyyy(entry.dateIso)}` : ''}`}
                      >
                        <span className="text-[8.5px] font-bold whitespace-nowrap">
                          Minggu {wk}
                        </span>
                        <span className="text-[8.5px] font-extrabold font-mono mt-0.5 whitespace-nowrap">
                          {subText}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Horizontal Progress Bar + Legend */}
          <div className="pt-2 space-y-2 border-t border-slate-200/70 dark:border-slate-700/60">
            <div className="flex items-center justify-between text-[11px] font-bold text-[#0D3B7A] dark:text-slate-100">
              <span>Capaian Tahunan: {completedCount} dari 24 Pengisian</span>
              <span className="font-mono text-[#16803C] dark:text-emerald-400">({pct}%)</span>
            </div>
            <div className="w-full h-2.5 rounded-full glass-sunken overflow-hidden">
              <div
                className="h-full rounded-full bg-[#16803C] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
              <span className="text-[#16803C] font-bold">■</span> Full Hijau = Selesai &bull;{' '}
              <span className="text-[#1D63B8] font-bold">■</span> Full Biru = Sedang Diisi &bull;{' '}
              <span className="text-slate-400 font-bold">□</span> Abu-abu = Belum Terjadwal
            </p>
          </div>
        </section>

        {/* KOLOM 2 (TENGAH): DATA PEMBERSIHAN & DOKUMENTASI */}
        <section className="lg:col-span-4 glass-raised rounded-2xl p-4 space-y-4">
          <div className="pb-2.5 border-b border-slate-200/70 dark:border-slate-700/60">
            <h3 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
              Data Pembersihan &amp; Dokumentasi
            </h3>
            <p className="text-[11px] text-[#1D63B8] dark:text-sky-300 font-semibold mt-0.5">
              Slot Aktif: {MONTH_NAMES[activeSlot.monthIndex]} &bull; Minggu {activeSlot.week} ({selectedYear})
            </p>
          </div>

          {/* Lokasi Unit / Area (Searchable, no unit codes) */}
          <div ref={locationBoxRef} className="relative space-y-1.5">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
              Lokasi Unit / Area <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <MapPin className="w-3.5 h-3.5 text-[#1D63B8] dark:text-sky-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={location}
                onFocus={() => setLocationDropdownOpen(true)}
                onChange={(e) => {
                  setLocation(e.target.value);
                  setLocationDropdownOpen(true);
                }}
                placeholder="Pilih atau ketik area (contoh: Pantry Poliklinik Lt. 2)"
                className="w-full pl-8 pr-3 py-2.5 rounded-xl glass-sunken text-xs font-medium text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
              />
            </div>
            {locationDropdownOpen && (
              <div className="absolute left-0 right-0 top-full mt-1 z-30 max-h-48 overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
                {filteredLocations.length === 0 ? (
                  <div className="px-3 py-2 text-[11px] text-slate-500">
                    Tekan simpan untuk menggunakan area &ldquo;{location}&rdquo;
                  </div>
                ) : (
                  filteredLocations.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setLocation(opt);
                        setLocationDropdownOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-sky-50 dark:hover:bg-slate-800 cursor-pointer flex items-center justify-between"
                    >
                      <span>{opt}</span>
                      {location === opt && <Check className="w-3.5 h-3.5 text-[#16803C]" />}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Tanggal Pembersihan (Auto Lock Real-time) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                Tanggal Pembersihan <span className="text-rose-500">*</span>
              </label>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#1D63B8] dark:text-sky-300">
                <Lock className="w-3 h-3" />
                Terkunci Otomatis Real-time
              </span>
            </div>
            <div className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-300/80 dark:border-slate-700 text-xs font-mono font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between cursor-not-allowed select-none">
              <span>{formatIsoToDdMmYyyy(todayIso)} &bull; Auto Lock</span>
              <Lock className="w-3.5 h-3.5 text-slate-400" />
            </div>
          </div>

          {/* Catatan / Keterangan Kondisi */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
              Catatan / Keterangan Kondisi <span className="text-rose-500">*</span>
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Tuliskan catatan kondisi kebersihan kulkas, rak, pintu, atau tindakan tambahan..."
              className="w-full px-3.5 py-2.5 rounded-xl glass-sunken text-xs text-slate-800 dark:text-white resize-y focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/40"
            />
          </div>

          {/* Bukti Dokumentasi / Foto Kulkas (Max 1 auto-compressed photo) */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
              Bukti Dokumentasi / Foto Kulkas
            </label>

            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => void handlePhotoFile(e.target.files?.[0])}
            />
            <input
              ref={galleryRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handlePhotoFile(e.target.files?.[0])}
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={compressing}
                onClick={() => cameraRef.current?.click()}
                className="btn-ocean inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>{compressing ? 'Memproses...' : 'Ambil Foto Kamera'}</span>
              </button>
              <button
                type="button"
                disabled={compressing}
                onClick={() => galleryRef.current?.click()}
                className="btn-liquid-glass inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold text-[#0D3B7A] dark:text-sky-200 cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                <span>Pilih Dari Galeri</span>
              </button>
            </div>

            {photo ? (
              <div className="rounded-xl glass-sunken p-2.5 flex items-center gap-3">
                <img
                  src={photo.dataUrl}
                  alt="Bukti Dokumentasi Kulkas"
                  className="w-16 h-16 rounded-lg object-cover border border-white/80 dark:border-slate-700 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-[11px] font-bold text-slate-800 dark:text-slate-100 truncate">
                    {photo.fileName}
                  </div>
                  <div className="text-[10.5px] font-mono text-[#16803C] dark:text-emerald-400">
                    {Math.max(1, Math.round(photo.sizeBytes / 1024))} KB
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPhoto(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-bold cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                  Hapus
                </button>
              </div>
            ) : (
              <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                Foto otomatis dikompresi &bull; Maksimal 1 foto
              </p>
            )}
          </div>
        </section>

        {/* KOLOM 3 (KANAN): OTORISASI & PARAF DIGITAL */}
        <section className="lg:col-span-4 glass-raised rounded-2xl p-4 space-y-4">
          <div className="pb-2.5 border-b border-slate-200/70 dark:border-slate-700/60">
            <h3 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
              Otorisasi &amp; Paraf Digital
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Wajib dilengkapi oleh Petugas CS dan Housekeeping (HK)
            </p>
          </div>

          {/* Blok 1: Petugas Cleaning Service (CS) */}
          <div className="glass-sunken rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#0D3B7A] dark:text-sky-200">
                Petugas Cleaning Service (CS)
              </span>
              {csSignature && (
                <button
                  type="button"
                  onClick={() => setCsSignature('')}
                  className="text-[10.5px] font-bold text-[#1D63B8] hover:underline cursor-pointer"
                >
                  Ulangi
                </button>
              )}
            </div>
            <input
              type="text"
              value={csName}
              onChange={(e) => setCsName(e.target.value)}
              placeholder="Nama Petugas CS"
              className="w-full px-3 py-2 rounded-xl bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium"
            />
            <SignaturePad
              label="Paraf Digital CS"
              value={csSignature}
              onChange={setCsSignature}
              height={108}
            />
            {csSignature && (
              <div className="text-[10.5px] font-bold text-[#16803C] dark:text-emerald-400">
                ✓ Paraf Tersimpan
              </div>
            )}
          </div>

          {/* Blok 2: Petugas Housekeeping (HK) */}
          <div className="glass-sunken rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#0D3B7A] dark:text-sky-200">
                Petugas Housekeeping (HK)
              </span>
              {hkSignature && (
                <button
                  type="button"
                  onClick={() => setHkSignature('')}
                  className="text-[10.5px] font-bold text-[#1D63B8] hover:underline cursor-pointer"
                >
                  Ulangi
                </button>
              )}
            </div>
            <input
              type="text"
              value={hkName}
              onChange={(e) => setHkName(e.target.value)}
              placeholder="Nama Petugas HK / Pengawas"
              className="w-full px-3 py-2 rounded-xl bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium"
            />
            <SignaturePad
              label="Paraf Digital HK"
              value={hkSignature}
              onChange={setHkSignature}
              height={108}
            />
            {hkSignature && (
              <div className="text-[10.5px] font-bold text-[#16803C] dark:text-emerald-400">
                ✓ Paraf Terverifikasi
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={compressing}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#1D63B8] hover:bg-[#1552A0] active:translate-y-px text-white text-xs font-extrabold shadow-[0_10px_20px_-6px_rgba(29,99,184,0.55),inset_0_1.5px_1px_rgba(255,255,255,0.35),inset_0_-2.5px_5px_rgba(4,18,40,0.28)] transition cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            Simpan Catatan Pembersihan
          </button>
        </section>
      </form>
    </div>
  );
}
