import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  DoorOpen,
  ListPlus,
  LogIn,
  Plus,
  RefreshCw,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { MeetingRoomUtilizationRoom } from '../../types/erp';
import { erpApi } from '../../utils/erpApi';
import { useRemoteRefresh } from '../../utils/useRemoteRefresh';
import {
  getLocalIsoDate,
  isMeetingBookingActiveNow,
  isMeetingRoomUsedForDate,
} from '../../utils/erpLogic';

interface PublicMeetingBookingViewProps {
  initialRoomParam?: string;
  isAuthenticated?: boolean;
  onExitPublicView: () => void;
}

const DEFAULT_SLOT_PRESETS = [
  '08:00 - 10:00',
  '10:00 - 12:00',
  '13:00 - 15:00',
  '15:00 - 17:00',
];

function matchRoomParam(rooms: MeetingRoomUtilizationRoom[], param?: string): string {
  const physical = rooms.filter((r) => r.id !== 'mr-waiting');
  if (!param || physical.length === 0) return physical[0]?.id ?? 'mr-1';
  const norm = param.trim().toLowerCase();
  const exact = physical.find(
    (r) =>
      r.id.toLowerCase() === norm ||
      r.roomCode.toLowerCase() === norm ||
      r.name.toLowerCase() === norm ||
      `${r.name} ${r.floor}`.toLowerCase() === norm,
  );
  if (exact) return exact.id;
  const fuzzy = physical.find((r) =>
    `${r.name} ${r.floor}`.toLowerCase().includes(norm),
  );
  return fuzzy?.id ?? physical[0].id;
}

export function PublicMeetingBookingView({
  initialRoomParam,
  isAuthenticated = false,
  onExitPublicView,
}: PublicMeetingBookingViewProps) {
  const [selectedDate, setSelectedDate] = useState(() => getLocalIsoDate());
  const [rooms, setRooms] = useState<MeetingRoomUtilizationRoom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [bookingMode, setBookingMode] = useState<'direct' | 'waiting'>('direct');
  const [nowTick, setNowTick] = useState(() => new Date());

  // Form fields
  const [slotLabel, setSlotLabel] = useState('08:00 - 10:00');
  const [title, setTitle] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [divisionScope, setDivisionScope] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSchedule = useCallback(
    async (dateStr: string) => {
      try {
        const res = await erpApi.getPublicMeetingRoomSchedule(dateStr);
        setRooms(res.rooms);
        setSelectedRoomId((prev) => {
          if (prev && res.rooms.some((r) => r.id === prev && r.id !== 'mr-waiting')) {
            return prev;
          }
          return matchRoomParam(res.rooms, initialRoomParam);
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal memuat jadwal ruang meeting.');
      }
    },
    [initialRoomParam],
  );

  useEffect(() => {
    loadSchedule(selectedDate);
  }, [loadSchedule, selectedDate]);

  // Jadwal ruang dari pemesan/perangkat lain; field form tidak disentuh.
  useRemoteRefresh(() => loadSchedule(selectedDate), {
    canRefresh: () => !submitting,
  });

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const physicalRooms = useMemo(
    () => rooms.filter((r) => r.id !== 'mr-waiting'),
    [rooms],
  );
  const waitingRoom = useMemo(
    () => rooms.find((r) => r.id === 'mr-waiting'),
    [rooms],
  );
  const activeRoom = useMemo(
    () => physicalRooms.find((r) => r.id === selectedRoomId) ?? physicalRooms[0],
    [physicalRooms, selectedRoomId],
  );

  const activeRoomBookings = activeRoom?.bookings ?? [];
  const isActiveRoomUsedNow = activeRoom
    ? isMeetingRoomUsedForDate(activeRoomBookings, selectedDate, nowTick)
    : false;
  const activeRoomLabel = activeRoom ? `${activeRoom.name} ${activeRoom.floor}` : 'Ruang Meeting';

  const waitingForSelectedRoom = useMemo(() => {
    const allWait = waitingRoom?.bookings ?? [];
    if (!activeRoom) return allWait;
    return allWait.filter(
      (b) =>
        !b.targetRoomName ||
        b.targetRoomName.toLowerCase().includes(activeRoom.name.toLowerCase()),
    );
  }, [waitingRoom, activeRoom]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (!activeRoom) return;
    if (!slotLabel.trim() || !organizer.trim() || !divisionScope.trim()) {
      setError('Mohon lengkapi Jam, Nama Penyelenggara, dan Bagian / Unit.');
      return;
    }

    setSubmitting(true);
    try {
      const targetId = bookingMode === 'waiting' ? 'mr-waiting' : activeRoom.id;
      await erpApi.createPublicMeetingBooking({
        roomId: targetId,
        bookingDate: selectedDate,
        slotLabel: slotLabel.trim(),
        title: title.trim() || (bookingMode === 'waiting' ? 'Antrean Ruang Meeting' : 'Rapat Unit'),
        organizer: organizer.trim(),
        divisionScope: divisionScope.trim(),
        notes: notes.trim(),
        targetRoomName: bookingMode === 'waiting' ? `${activeRoom.name} - ${activeRoom.floor}` : undefined,
      });
      setFeedback(
        bookingMode === 'waiting'
          ? `Antrean Waiting List untuk ${activeRoomLabel} (${selectedDate}, ${slotLabel}) berhasil dicatat.`
          : `Pemesanan ${activeRoomLabel} (${selectedDate}, ${slotLabel}) berhasil disimpan.`,
      );
      setTitle('');
      setNotes('');
      await loadSchedule(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pemesanan ruang meeting.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#EDF5FF] via-[#F7FBFF] to-[#E9F7F0] dark:from-[#061224] dark:via-[#091A33] dark:to-[#071D1E] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Top Navigation Bar */}
        <div className="glass-raised rounded-2xl p-4 sm:p-5 border border-white/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#0D3B7A] to-[#1D63B8] text-white flex items-center justify-center shadow-sm shrink-0">
              <DoorOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#1D63B8] dark:text-sky-400">
                Mayapada Hospital Kuningan · GA Operations
              </div>
              <h1 className="text-base sm:text-lg font-bold text-[#0D3B7A] dark:text-white leading-tight">
                Pemesanan &amp; Status Ruang Meeting (Akses QR Tanpa Login)
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={onExitPublicView}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-xs font-semibold text-[#0D3B7A] dark:text-slate-100 hover:bg-white transition"
          >
            {isAuthenticated ? (
              <>
                <ArrowLeft className="w-3.5 h-3.5" />
                Kembali ke Dashboard
              </>
            ) : (
              <>
                <LogIn className="w-3.5 h-3.5" />
                Masuk Dashboard GA
              </>
            )}
          </button>
        </div>

        {/* Room Selector Pills + Date Picker */}
        <div className="glass-raised rounded-2xl p-4 border border-white/80 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0D3B7A] dark:text-white">
              Pilih Ruang Meeting
            </span>
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#1D63B8] dark:text-sky-400" />
              <MayapadaDatePicker aria-label="Tanggal pemesanan ruang meeting" value={selectedDate} onChange={(val) => setSelectedDate(val)} className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs font-mono" />
              <button
                type="button"
                onClick={() => loadSchedule(selectedDate)}
                title="Muat ulang jadwal"
                className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#1D63B8]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {physicalRooms.map((rm) => {
              const selected = rm.id === activeRoom?.id;
              const usedNow = isMeetingRoomUsedForDate(rm.bookings ?? [], selectedDate, nowTick);
              const count = rm.bookings?.length ?? 0;
              return (
                <button
                  key={rm.id}
                  type="button"
                  onClick={() => setSelectedRoomId(rm.id)}
                  className={`text-left rounded-xl p-3 border transition ${
                    selected
                      ? 'bg-gradient-to-br from-[#0D3B7A] to-[#1D63B8] text-white border-[#0D3B7A] shadow-md'
                      : 'bg-white/80 dark:bg-slate-900/70 border-slate-200/90 dark:border-slate-800 hover:border-[#1D63B8]/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-bold truncate">{rm.name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold shrink-0 ${
                        selected
                          ? usedNow
                            ? 'bg-rose-500/30 text-white'
                            : 'bg-emerald-400/25 text-white'
                          : usedNow
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      }`}
                    >
                      {usedNow ? 'Dipakai' : 'Tersedia'}
                    </span>
                  </div>
                  <div className={`text-[10px] mt-1 ${selected ? 'text-sky-100' : 'text-slate-500'}`}>
                    {rm.floor} · {count} jadwal
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Room Live Status + Schedule List */}
        {activeRoom && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
            {/* Left: Status & Jadwal Terbooking */}
            <div className="lg:col-span-2 glass-raised rounded-2xl p-5 border border-white/80 dark:border-slate-800 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0D3B7A] dark:text-white">
                    {activeRoom.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{activeRoom.floor}</p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                    isActiveRoomUsedNow
                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-400/40'
                      : 'bg-[#16803C]/15 text-[#16803C] dark:text-emerald-300 border-[#16803C]/30'
                  }`}
                >
                  {isActiveRoomUsedNow ? 'Sedang Dipakai' : 'Tersedia'}
                </span>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#1D63B8]" />
                  Jadwal Terbooking ({selectedDate})
                </div>
                {activeRoomBookings.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 text-center text-xs text-emerald-700 dark:text-emerald-300">
                    Ruangan masih kosong pada tanggal ini. Silakan isi form pemesanan di samping.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {activeRoomBookings.map((bk) => {
                      const live = isMeetingBookingActiveNow(bk.bookingDate || selectedDate, bk.slotLabel, nowTick);
                      return (
                        <div
                          key={bk.id}
                          className={`rounded-xl p-3 border bg-white/85 dark:bg-slate-900/70 space-y-1 ${
                            live
                              ? 'border-rose-400/60 dark:border-rose-500/50'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-bold text-[#0D3B7A] dark:text-sky-400">
                              {bk.slotLabel}
                            </span>
                            {live && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                                Sedang Dipakai
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-slate-800 dark:text-white">
                            {bk.title}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                            <Users className="w-3 h-3" />
                            <span>
                              {bk.organizer} · {bk.divisionScope}
                            </span>
                          </div>
                          {bk.notes && (
                            <div className="text-[11px] text-slate-500 italic">{bk.notes}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Waiting list ringkas untuk ruangan ini */}
              {waitingForSelectedRoom.length > 0 && (
                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                  <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <ListPlus className="w-3.5 h-3.5" />
                    Antrean Waiting List ({waitingForSelectedRoom.length})
                  </div>
                  <div className="space-y-1.5">
                    {waitingForSelectedRoom.map((w) => (
                      <div
                        key={w.id}
                        className="rounded-lg bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 px-2.5 py-2 text-[11px]"
                      >
                        <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                          {w.slotLabel}
                        </span>{' '}
                        · {w.organizer} ({w.divisionScope})
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Form Pemesanan Langsung / Waiting List */}
            <form
              onSubmit={handleSubmit}
              className="lg:col-span-3 glass-raised rounded-2xl p-5 border border-white/80 dark:border-slate-800 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0D3B7A] dark:text-white">
                    Form Pemesanan Ruang Meeting
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Ruangan terpilih: <strong className="text-[#1D63B8] dark:text-sky-400">{activeRoomLabel}</strong>
                  </p>
                </div>

                {/* Mode Switcher: Pemesanan Langsung vs Waiting List */}
                <div className="inline-flex p-1 rounded-xl glass-sunken gap-1">
                  <button
                    type="button"
                    onClick={() => setBookingMode('direct')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                      bookingMode === 'direct'
                        ? 'bg-gradient-to-r from-[#0D3B7A] to-[#1D63B8] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Booking Langsung
                  </button>
                  <button
                    type="button"
                    onClick={() => setBookingMode('waiting')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                      bookingMode === 'waiting'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Waiting List
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}
              {feedback && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{feedback}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Tanggal *</label>
                  <MayapadaDatePicker required value={selectedDate} onChange={(val) => setSelectedDate(val)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Jam Pemakaian *</label>
                  <input
                    type="text"
                    required
                    list="public-slot-presets"
                    value={slotLabel}
                    onChange={(e) => setSlotLabel(e.target.value)}
                    placeholder="Contoh: 09:00 - 11:00"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs font-mono"
                  />
                  <datalist id="public-slot-presets">
                    {DEFAULT_SLOT_PRESETS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold mb-1">Agenda / Nama Kegiatan</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Contoh: Rapat Koordinasi Mutu & GA"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Nama Penyelenggara / PIC *</label>
                  <input
                    type="text"
                    required
                    value={organizer}
                    onChange={(e) => setOrganizer(e.target.value)}
                    placeholder="Masukkan nama pemesan"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Bagian / Unit *</label>
                  <input
                    type="text"
                    required
                    value={divisionScope}
                    onChange={(e) => setDivisionScope(e.target.value)}
                    placeholder="Contoh: General Affairs / Keperawatan"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold mb-1">Catatan Tambahan</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Kebutuhan proyektor, konsumsi, atau catatan khusus (opsional)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs resize-none"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-white text-xs font-bold shadow-sm transition ${
                    bookingMode === 'waiting'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-gradient-to-r from-[#0D3B7A] to-[#1D63B8] hover:brightness-110'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  {submitting
                    ? 'Menyimpan...'
                    : bookingMode === 'waiting'
                      ? 'Daftar ke Waiting List'
                      : 'Simpan Pemesanan Ruang'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
