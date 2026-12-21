import {
  ChevronDown,
  DoorOpen,
  ExternalLink,
  Printer,
  QrCode,
  RotateCcw,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { QrCodeSvg } from './QrCodeSvg';

export interface QrMeetingRoomOption {
  id: string;
  name: string;
  floor: string;
}

const DEFAULT_MEETING_ROOMS: QrMeetingRoomOption[] = [
  { id: 'mr-1', name: 'ROOM MEETING MHKN', floor: 'LANTAI 9' },
  { id: 'mr-2', name: 'ROOM MEETING MEDIUM BINAKARSA', floor: 'LANTAI 6' },
  { id: 'mr-3', name: 'ROOM MEETING SMALL', floor: 'LANTAI 6' },
  { id: 'mr-4', name: 'ROOM MEETING BIG', floor: 'LANTAI 6' },
];

interface MeetingRoomQrDropdownProps {
  rooms?: QrMeetingRoomOption[];
  onOpenPublicBooking: (roomId: string) => void;
}

export function MeetingRoomQrDropdown({
  rooms,
  onOpenPublicBooking,
}: MeetingRoomQrDropdownProps) {
  const roomOptions = rooms && rooms.length > 0 ? rooms : DEFAULT_MEETING_ROOMS;
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState<QrMeetingRoomOption | null>(null);
  const [downloading, setDownloading] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [dropdownOpen]);

  const buildBookingUrl = (roomId: string) => {
    if (typeof window === 'undefined') {
      return `?room=${encodeURIComponent(roomId)}&publicBooking=1`;
    }
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('room', roomId);
    url.searchParams.set('publicBooking', '1');
    return url.toString();
  };

  const handleDownloadPoster = async (room: QrMeetingRoomOption) => {
    setDownloading(true);
    try {
      const bookingUrl = buildBookingUrl(room.id);
      const qrDataUrl = await QRCode.toDataURL(bookingUrl, {
        width: 520,
        margin: 2,
        color: { dark: '#0D3B7A', light: '#FFFFFF' },
      });

      const canvas = document.createElement('canvas');
      canvas.width = 760;
      canvas.height = 980;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Background
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Navy Header Band
      const grad = ctx.createLinearGradient(0, 0, canvas.width, 160);
      grad.addColorStop(0, '#0D3B7A');
      grad.addColorStop(1, '#1D63B8');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, 165);

      ctx.fillStyle = '#E0F2FE';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('MAYAPADA HOSPITAL KUNINGAN · GA OPERATIONS', canvas.width / 2, 62);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('BARCODE / QR PEMESANAN RUANG MEETING', canvas.width / 2, 118);

      // Room Title
      ctx.fillStyle = '#0D3B7A';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(`${room.name}`, canvas.width / 2, 232);

      ctx.fillStyle = '#16803C';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText(`${room.floor}`, canvas.width / 2, 268);

      // QR Code Image
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const qrSize = 440;
          const x = (canvas.width - qrSize) / 2;
          const y = 305;
          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 3;
          ctx.strokeRect(x - 16, y - 16, qrSize + 32, qrSize + 32);
          ctx.drawImage(img, x, y, qrSize, qrSize);
          resolve();
        };
        img.onerror = () => resolve();
        img.src = qrDataUrl;
      });

      // Helper Text
      ctx.fillStyle = '#334155';
      ctx.font = '600 20px sans-serif';
      ctx.fillText('Scan QR Code ini tanpa login untuk melihat status', canvas.width / 2, 815);
      ctx.fillText('ruangan terbooking / sedang dipakai & mengisi form pemesanan.', canvas.width / 2, 848);

      ctx.fillStyle = '#64748B';
      ctx.font = '15px monospace';
      ctx.fillText(`?room=${room.id}&publicBooking=1`, canvas.width / 2, 912);

      const link = document.createElement('a');
      const safeName = `${room.name}-${room.floor}`.replace(/[^a-zA-Z0-9]+/g, '-').toUpperCase();
      link.download = `QR-${safeName}.png`;
      link.href = canvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div ref={wrapperRef} className="relative">
      {/* Kondisi Awal: Hanya Tombol Dropdown "Barcode / QR Pemesanan" */}
      <button
        type="button"
        onClick={() => setDropdownOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#0D3B7A] to-[#1D63B8] hover:brightness-110 text-white text-xs font-semibold shadow-sm transition whitespace-nowrap"
      >
        <QrCode className="w-3.5 h-3.5" />
        <span>Barcode / QR Pemesanan</span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform ${dropdownOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Langkah 1: Menu Dropdown Daftar 4 Ruangan (Belum Menampilkan Barcode/QR) */}
      {dropdownOpen && (
        <div className="absolute right-0 mt-2 w-80 z-40 rounded-2xl bg-white/95 dark:bg-[#0B1528]/95 backdrop-blur-xl border border-slate-200/90 dark:border-slate-700 shadow-xl p-2 space-y-1">
          <div className="px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800">
            <div className="text-[11px] font-bold text-[#0D3B7A] dark:text-white">
              Pilih Ruangan untuk Menampilkan QR
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Klik salah satu ruangan di bawah ini
            </div>
          </div>

          {roomOptions.map((rm) => (
            <button
              key={rm.id}
              type="button"
              onClick={() => {
                setSelectedRoom(rm);
                setDropdownOpen(false);
              }}
              className="w-full text-left flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl hover:bg-[#1D63B8]/10 dark:hover:bg-sky-500/15 transition group"
            >
              <div className="flex items-center gap-2 min-w-0">
                <DoorOpen className="w-3.5 h-3.5 text-[#1D63B8] dark:text-sky-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 group-hover:text-[#0D3B7A] dark:group-hover:text-white truncate">
                  {rm.name} {rm.floor}
                </span>
              </div>
              <QrCode className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#1D63B8] shrink-0" />
            </button>
          ))}
        </div>
      )}

      {/* Langkah 2: Modal Barcode / QR Khusus Ruangan yang Diklik */}
      {selectedRoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedRoom(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white/95 dark:bg-[#0B1528]/95 backdrop-blur-xl border border-white/80 dark:border-slate-700 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#1D63B8] dark:text-sky-400">
                  Barcode / QR Pemesanan Ruang Meeting
                </div>
                <h3 className="text-base font-bold text-[#0D3B7A] dark:text-white mt-0.5">
                  {selectedRoom.name} {selectedRoom.floor}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRoom(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl bg-gradient-to-b from-slate-50 to-white dark:from-slate-900/70 dark:to-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 gap-3">
              <div className="p-3 bg-white rounded-2xl shadow-sm border border-slate-200">
                <QrCodeSvg value={buildBookingUrl(selectedRoom.id)} size={196} />
              </div>
              <p className="text-[11px] text-center text-slate-600 dark:text-slate-300 leading-relaxed max-w-xs">
                Pengguna dapat melakukan <strong className="text-[#0D3B7A] dark:text-sky-300">scan tanpa login</strong> untuk melihat ruangan yang sudah terbooking / sedang dipakai serta langsung memesan ruangan atau masuk antrean waiting list.
              </p>
              <div className="w-full rounded-lg bg-slate-100 dark:bg-slate-800/80 px-2.5 py-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate text-center">
                ?room={selectedRoom.id}&amp;publicBooking=1
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedRoom(null);
                  setDropdownOpen(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Ganti Ruangan
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={downloading}
                  onClick={() => handleDownloadPoster(selectedRoom)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#1D63B8]/35 bg-[#1D63B8]/10 hover:bg-[#1D63B8]/20 text-[#0D3B7A] dark:text-sky-300 text-xs font-semibold transition"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {downloading ? 'Menyiapkan...' : 'Unduh / Cetak'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetId = selectedRoom.id;
                    setSelectedRoom(null);
                    onOpenPublicBooking(targetId);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#0D3B7A] to-[#1D63B8] hover:brightness-110 text-white text-xs font-semibold shadow-sm transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Isi Form
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
