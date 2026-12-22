import {
  ArrowLeft,
  Delete,
  Lock,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Shirt,
  UserCog,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ErpAuthStatus, ErpMenuId, ErpUser, RolePermissionEntry } from '../../types/erp';
import { erpApi } from '../../utils/erpApi';
import { AnimatedMayapadaLogo } from './AnimatedMayapadaLogo';

interface ErpLoginViewProps {
  authStatus: ErpAuthStatus | null;
  onAuthenticated: (
    token: string,
    user: ErpUser,
    permissions: RolePermissionEntry[],
    recoveryKey?: string,
    targetMenu?: ErpMenuId,
  ) => void;
  onOpenPortalFmsga: () => void;
  onOpenPublicVehicleChecklist?: () => void;
  onRefreshAuthStatus: () => void;
}

const PIN_LENGTH = 4;
const OFFICER_NAME_STORAGE_PREFIX = 'mhkn_ga_officer_name_';

const ROLE_CARDS = [
  {
    pin: '1111',
    key: 'security',
    title: 'Bagian Security',
    subtitle: 'Patroli, Visitor & Pos',
    icon: ShieldCheck,
    accent: 'from-sky-500/20 to-blue-600/20 text-[#0B2C5F] dark:text-sky-200',
  },
  {
    pin: '2222',
    key: 'linen',
    title: 'Bagian Linen',
    subtitle: 'Pemilahan, Cuci & Distribusi',
    icon: Shirt,
    accent: 'from-indigo-500/20 to-violet-500/20 text-[#0B2C5F] dark:text-indigo-200',
  },
  {
    pin: '3333',
    key: 'cleaning',
    title: 'Cleaning Service',
    subtitle: 'Klinis, Sanitasi & Limbah',
    icon: Sparkles,
    accent: 'from-emerald-500/20 to-teal-500/20 text-[#0B2C5F] dark:text-emerald-200',
  },
  {
    pin: '0000',
    key: 'all_input',
    title: 'User Semua Bagian',
    subtitle: 'Hanya Isi Data · Tanpa Edit & Hapus',
    icon: Users,
    accent: 'from-cyan-500/20 to-sky-600/20 text-[#0B2C5F] dark:text-cyan-200',
  },
  {
    pin: '6666',
    key: 'admin_ga',
    title: 'Admin General Affair',
    subtitle: 'Akses Penuh 9 Bagian',
    icon: UserCog,
    accent: 'from-[#0B2C5F]/20 to-[#00A859]/25 text-[#0B2C5F] dark:text-cyan-200',
  },
] as const;

const KEYPAD_ROWS = [
  [
    { digit: '1', letters: '' },
    { digit: '2', letters: 'ABC' },
    { digit: '3', letters: 'DEF' },
  ],
  [
    { digit: '4', letters: 'GHI' },
    { digit: '5', letters: 'JKL' },
    { digit: '6', letters: 'MNO' },
  ],
  [
    { digit: '7', letters: 'PQRS' },
    { digit: '8', letters: 'TUV' },
    { digit: '9', letters: 'WXYZ' },
  ],
];

export function ErpLoginView({
  onAuthenticated,
  onOpenPortalFmsga,
  onOpenPublicVehicleChecklist,
  onRefreshAuthStatus,
}: ErpLoginViewProps) {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000 * 15);
    return () => window.clearInterval(timer);
  }, []);

  const triggerErrorShake = useCallback((message: string) => {
    setError(message);
    setShaking(true);
    window.setTimeout(() => {
      setShaking(false);
      setPin('');
    }, 460);
  }, []);

  const submitPin = useCallback(
    async (enteredPin: string) => {
      if (submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        const matchedRole = ROLE_CARDS.find((r) => r.pin === enteredPin);
        const savedName = matchedRole
          ? localStorage.getItem(`${OFFICER_NAME_STORAGE_PREFIX}${matchedRole.key}`) || undefined
          : undefined;
        const res = await erpApi.pinLogin({
          pin: enteredPin,
          officerName: savedName,
        });
        onRefreshAuthStatus();
        onAuthenticated(
          res.token,
          res.user,
          res.permissions,
          undefined,
          res.targetMenu as ErpMenuId | undefined,
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'PIN 4-digit tidak sesuai. Silakan coba kembali.';
        triggerErrorShake(msg);
      } finally {
        setSubmitting(false);
      }
    },
    [onAuthenticated, onRefreshAuthStatus, submitting, triggerErrorShake],
  );

  const handleDigitPress = useCallback(
    (digit: string) => {
      if (submitting || shaking) return;
      setError(null);
      setPin((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + digit;
        if (next.length === PIN_LENGTH) {
          window.setTimeout(() => {
            void submitPin(next);
          }, 120);
        }
        return next;
      });
    },
    [shaking, submitPin, submitting],
  );

  const handleBackspace = useCallback(() => {
    if (submitting || shaking) return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, [shaking, submitting]);

  const handleClear = useCallback(() => {
    if (submitting || shaking) return;
    setError(null);
    setPin('');
  }, [shaking, submitting]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigitPress(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleBackspace, handleClear, handleDigitPress]);

  const timeText = now.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const dateText = now.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="relative min-h-screen w-full overflow-hidden flex flex-col items-center justify-center px-4 py-8 glass-canvas text-slate-900 dark:text-slate-100">
      {/* Ambient Soft Mesh Orbs for True Liquid Glass Refraction */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-24 -left-24 h-96 w-96 rounded-full bg-sky-300/45 dark:bg-sky-500/20 blur-3xl animate-ambient-drift"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-1/4 -right-24 h-80 w-80 rounded-full bg-cyan-300/45 dark:bg-cyan-500/20 blur-3xl animate-ambient-drift"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -bottom-24 left-1/3 h-96 w-96 rounded-full bg-violet-300/40 dark:bg-indigo-500/20 blur-3xl animate-ambient-drift"
      />

      {/* iOS 26 Lockscreen Top Time & Animated Brand */}
      <div className="relative z-10 w-full max-w-4xl flex flex-col items-center text-center mb-6 space-y-2.5">
        <div className="text-xs font-medium tracking-wide text-[#0B2C5F]/75 dark:text-sky-200/80">
          {dateText}
        </div>
        <div className="text-5xl sm:text-6xl font-bold tracking-tight font-mono tabular-nums text-[#0B2C5F] dark:text-white drop-shadow-[0_4px_14px_rgba(255,255,255,0.65)]">
          {timeText}
        </div>

        <div className="pt-1">
          <AnimatedMayapadaLogo size="lg" />
        </div>

        <div className="space-y-0.5 pt-1">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#0B2C5F] dark:text-white">
            Mayapada Hospital Kuningan
          </h1>
          <p className="text-xs sm:text-sm font-semibold text-[#0B4F8A] dark:text-sky-300">
            Dashboard GA Operations · Akses PIN 4-Digit Berbasis Bagian
          </p>
        </div>
      </div>

      {/* Main iOS 26 Liquid Glass Lockscreen Container */}
      <div className="relative z-10 w-full max-w-[820px] grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
        {/* Left: PIN Keypad Panel */}
        <div className="md:col-span-7 liquid-glass rounded-[34px] p-6 sm:p-7 flex flex-col items-center justify-between">
          <div className="w-full text-center space-y-3">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#0B2C5F] dark:text-sky-100">
              <Lock className="w-3.5 h-3.5 text-[#00A859]" />
              <span>Masukkan 4-Digit PIN Bagian Anda</span>
            </div>

            {/* 4 Animated PIN Dots */}
            <div
              className={`flex items-center justify-center gap-4 py-2 ${shaking ? 'animate-pin-shake' : ''}`}
              role="status"
              aria-label={`PIN terisi ${pin.length} dari 4 digit`}
            >
              {Array.from({ length: PIN_LENGTH }).map((_, idx) => {
                const filled = idx < pin.length;
                return (
                  <span
                    key={idx}
                    className={`w-4 h-4 rounded-full transition-all duration-150 border-[1.5px] ${
                      shaking
                        ? 'bg-rose-500 border-rose-400 scale-110 shadow-[0_0_12px_rgba(244,63,94,0.6)]'
                        : filled
                          ? 'bg-gradient-to-br from-[#0B2C5F] to-[#00A859] border-white scale-115 shadow-[0_0_14px_rgba(0,168,89,0.5)]'
                          : 'bg-white/45 dark:bg-white/15 border-[#0B2C5F]/35 dark:border-sky-200/40'
                    }`}
                  />
                );
              })}
            </div>

            <div className="min-h-[22px]">
              {error ? (
                <p className="text-xs font-semibold text-rose-600 dark:text-rose-300">
                  {error}
                </p>
              ) : submitting ? (
                <p className="text-xs font-semibold text-[#00A859]">
                  Memverifikasi akses bagian...
                </p>
              ) : (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Ketuk keypad kaca di bawah atau ketik angka melalui keyboard
                </p>
              )}
            </div>
          </div>

          {/* Full-Circle Liquid Glass Numeric Keypad */}
          <div className="mt-4 w-full max-w-[276px] space-y-3">
            {KEYPAD_ROWS.map((row, rIdx) => (
              <div key={rIdx} className="grid grid-cols-3 gap-3.5 justify-items-center">
                {row.map((key) => (
                  <button
                    key={key.digit}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleDigitPress(key.digit)}
                    aria-label={`Angka ${key.digit}`}
                    className="btn-liquid-glass w-[74px] h-[74px] rounded-full flex flex-col items-center justify-center select-none cursor-pointer active:scale-95 disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A859]"
                  >
                    <span className="text-2xl font-bold font-mono tabular-nums text-[#0B2C5F] dark:text-white leading-none">
                      {key.digit}
                    </span>
                    {key.letters && (
                      <span className="text-[9px] font-semibold tracking-widest text-slate-500 dark:text-sky-200/70 mt-1">
                        {key.letters}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}

            {/* Bottom Row: Reset / 0 / Backspace */}
            <div className="grid grid-cols-3 gap-3.5 justify-items-center">
              <button
                type="button"
                disabled={submitting || pin.length === 0}
                onClick={handleClear}
                aria-label="Ulangi PIN"
                className="btn-liquid-glass w-[74px] h-[74px] rounded-full flex flex-col items-center justify-center text-slate-600 dark:text-slate-200 select-none cursor-pointer active:scale-95 disabled:opacity-40"
              >
                <RotateCcw className="w-5 h-5" />
                <span className="text-[9px] font-semibold mt-1">Reset</span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDigitPress('0')}
                aria-label="Angka 0"
                className="btn-liquid-glass w-[74px] h-[74px] rounded-full flex flex-col items-center justify-center select-none cursor-pointer active:scale-95 disabled:opacity-55"
              >
                <span className="text-2xl font-bold font-mono tabular-nums text-[#0B2C5F] dark:text-white leading-none">
                  0
                </span>
              </button>

              <button
                type="button"
                disabled={submitting || pin.length === 0}
                onClick={handleBackspace}
                aria-label="Hapus satu digit PIN"
                className="btn-liquid-glass w-[74px] h-[74px] rounded-full flex flex-col items-center justify-center text-slate-600 dark:text-slate-200 select-none cursor-pointer active:scale-95 disabled:opacity-40"
              >
                <Delete className="w-5 h-5" />
                <span className="text-[9px] font-semibold mt-1">Hapus</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right: 4 Role Access Guide Cards */}
        <div className="md:col-span-5 liquid-glass rounded-[34px] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
              5 Role Akses Terpisah
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Setiap kode PIN membuka ruang kerja terisolasi sesuai bagian operasional masing-masing.
            </p>
          </div>

          <div className="space-y-2.5">
            {ROLE_CARDS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.pin}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setPin(item.pin);
                    void submitPin(item.pin);
                  }}
                  className="w-full text-left p-3.5 rounded-[24px] glass-sunken hover:bg-white/65 dark:hover:bg-white/10 transition-all flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-full bg-gradient-to-br ${item.accent} flex items-center justify-center shrink-0 border border-white/60`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#0B2C5F] dark:text-white truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-white/75 dark:bg-slate-900/70 border border-white/80 dark:border-white/15 font-mono tabular-nums text-xs font-bold text-[#0B2C5F] dark:text-sky-300 shrink-0">
                    {item.pin}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-white/50 dark:border-white/10 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            Jl. H. R. Rasuna Said Kav. C-18, Karet Kuningan, Jakarta Selatan 12940
          </div>
        </div>
      </div>

      {/* Bottom Capsule Utility Links */}
      <div className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-3">
        {onOpenPublicVehicleChecklist && (
          <button
            type="button"
            onClick={onOpenPublicVehicleChecklist}
            className="btn-liquid-glass inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#0B2C5F] dark:text-emerald-200 cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5 text-[#00A859]" />
            <span>Viewer Ceklist Kendaraan (Tanpa Login)</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenPortalFmsga}
          className="btn-liquid-glass inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[#0B4F8A] dark:text-sky-300" />
          <span>Buka Portal Publik FMSGA</span>
        </button>
      </div>
    </div>
  );
}
