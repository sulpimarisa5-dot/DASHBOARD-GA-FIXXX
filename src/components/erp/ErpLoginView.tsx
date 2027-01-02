import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  IdCard,
  Info,
  KeyRound,
  Lock,
  QrCode,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { ErpAuthStatus, ErpMenuId, ErpUser, RolePermissionEntry } from '../../types/erp';
import { erpApi } from '../../utils/erpApi';
import { normalizeFullName } from '../../utils/localErpStore';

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

type AuthTab = 'login' | 'register';

const REMEMBER_PREF_KEY = 'mhkn_ga_login_remember_v1';

const FEATURE_ITEMS = [
  'Aset Non Medis',
  'Pengelolaan Mortuary, Parkir, dan Akses',
  'Manajemen Linen, Keamanan, dan Kebersihan',
  'Driver & Transport',
] as const;

function resolveInitialTab(): AuthTab {
  if (typeof window === 'undefined') return 'register';
  try {
    const params = new URLSearchParams(window.location.search);
    const tabParam = (params.get('tab') || params.get('mode') || '').toLowerCase();
    if (tabParam === 'login' || tabParam === 'masuk') return 'login';
    if (tabParam === 'register' || tabParam === 'daftar') return 'register';
  } catch {
    // Ignore malformed query strings
  }
  return 'register';
}

function loadRememberedCredential(): { fullName: string; remember: boolean } {
  if (typeof window === 'undefined') {
    return { fullName: '', remember: false };
  }
  try {
    const raw = window.localStorage.getItem(REMEMBER_PREF_KEY);
    if (!raw) return { fullName: '', remember: false };
    const parsed = JSON.parse(raw) as { fullName?: string; remember?: boolean };
    return {
      fullName: typeof parsed.fullName === 'string' ? parsed.fullName : '',
      remember: Boolean(parsed.remember),
    };
  } catch {
    return { fullName: '', remember: false };
  }
}

export function ErpLoginView({
  authStatus,
  onAuthenticated,
  onOpenPortalFmsga,
  onOpenPublicVehicleChecklist,
  onRefreshAuthStatus,
}: ErpLoginViewProps) {
  const initialRemembered = loadRememberedCredential();

  const [activeTab, setActiveTab] = useState<AuthTab>(resolveInitialTab);
  const [logoFailed, setLogoFailed] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  // Tab: Masuk (Login) state
  const [fullName, setFullName] = useState(initialRemembered.fullName);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberAccount, setRememberAccount] = useState(initialRemembered.remember);
  const [showForgotHelp, setShowForgotHelp] = useState(false);

  // Tab: Daftar Akun Baru (Register) state — only 2 inputs: Nama Lengkap & Password/PIN
  const [regName, setRegName] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [regConfirmed, setRegConfirmed] = useState(false);
  const [regSuccessName, setRegSuccessName] = useState<string | null>(null);

  // Shared submission & error state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const persistRememberedPreference = useCallback(
    (nameVal: string, shouldRemember: boolean) => {
      if (typeof window === 'undefined') return;
      try {
        if (shouldRemember && nameVal.trim()) {
          window.localStorage.setItem(
            REMEMBER_PREF_KEY,
            JSON.stringify({ fullName: nameVal.trim(), remember: true }),
          );
        } else {
          window.localStorage.removeItem(REMEMBER_PREF_KEY);
        }
      } catch {
        // Ignore storage quota errors
      }
    },
    [],
  );

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const cleanName = normalizeFullName(fullName);
    const cleanPassword = password.trim();
    if (!cleanName) {
      setError('Silakan masukkan Nama Lengkap Anda.');
      return;
    }
    if (!cleanPassword) {
      setError('Silakan masukkan Password / PIN Akun Anda.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      setFullName(cleanName);
      const res = await erpApi.pinLogin({
        pin: cleanPassword,
        officerName: cleanName,
      });
      persistRememberedPreference(cleanName, rememberAccount);
      onRefreshAuthStatus();
      onAuthenticated(
        res.token,
        res.user,
        res.permissions,
        undefined,
        res.targetMenu as ErpMenuId | undefined,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Nama Lengkap atau Password / PIN tidak sesuai. Silakan periksa kembali.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const normalizedName = normalizeFullName(regName);
    const cleanPassword = regPassword.trim();
    if (!normalizedName) {
      setError('Silakan masukkan Nama Lengkap Anda.');
      return;
    }
    if (normalizedName.length < 3) {
      setError('Nama Lengkap minimal 3 karakter.');
      return;
    }
    if (!cleanPassword || cleanPassword.length < 4) {
      setError('Password / PIN Akun minimal 4 karakter.');
      return;
    }
    if (!regConfirmed) {
      setError('Silakan centang pernyataan kebenaran nama sebelum mendaftar.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      setRegName(normalizedName);
      const res = await erpApi.googleRegister({
        name: normalizedName,
        pin: cleanPassword,
      });
      setRegSuccessName(res.name || normalizedName);
      setRegName('');
      setRegPassword('');
      setRegConfirmed(false);
      onRefreshAuthStatus();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Pendaftaran gagal dikirim. Silakan periksa kembali data Anda.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const switchTab = (tab: AuthTab) => {
    setActiveTab(tab);
    setError(null);
    setShowForgotHelp(false);
    if (tab === 'register') {
      setRegSuccessName(null);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden flex flex-col justify-center items-center px-4 sm:px-6 lg:px-10 py-8 lg:py-10 login-atrium-bg select-none sm:select-auto">
      {/* Pure CSS/SVG Hospital Atrium Reflections & Ambient Refraction Layers (Zero External APIs) */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        {/* Soft luminous light shafts */}
        <div
          className="absolute -top-24 -left-16 w-[56vw] h-[72vh] rounded-full blur-3xl opacity-35"
          style={{
            background:
              'radial-gradient(circle at 35% 35%, rgba(165, 224, 255, 0.45) 0%, rgba(10, 54, 108, 0) 70%)',
          }}
        />
        <div
          className="absolute -bottom-32 right-0 w-[52vw] h-[68vh] rounded-full blur-3xl opacity-45"
          style={{
            background:
              'radial-gradient(circle at 60% 60%, rgba(56, 239, 152, 0.45) 0%, rgba(0, 168, 89, 0) 72%)',
          }}
        />

        {/* Blurred Architectural Atrium Glass Curtain Wall (Left Side Perspective) */}
        <svg
          className="absolute inset-0 w-full h-full opacity-[0.22]"
          viewBox="0 0 1600 900"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <linearGradient id="atriumGlass" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#d8f0ff" stopOpacity="0.45" />
              <stop offset="50%" stopColor="#8ed4f0" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#0a366c" stopOpacity="0.05" />
            </linearGradient>
            <linearGradient id="atriumBeam" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#062348" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#062348" stopOpacity="0.2" />
            </linearGradient>
            <filter id="atriumBlur">
              <feGaussianBlur stdDeviation="5" />
            </filter>
          </defs>

          <g filter="url(#atriumBlur)">
            {/* Left atrium window grid */}
            <polygon points="-20,0 440,120 440,680 -20,860" fill="url(#atriumGlass)" />
            <polygon points="480,145 780,240 780,565 480,660" fill="url(#atriumGlass)" />
            <line x1="95" y1="30" x2="95" y2="815" stroke="url(#atriumBeam)" strokeWidth="14" />
            <line x1="255" y1="72" x2="255" y2="755" stroke="url(#atriumBeam)" strokeWidth="12" />
            <line x1="455" y1="115" x2="455" y2="690" stroke="url(#atriumBeam)" strokeWidth="18" />
            <line x1="630" y1="190" x2="630" y2="610" stroke="url(#atriumBeam)" strokeWidth="12" />
            <line x1="-20" y1="240" x2="780" y2="335" stroke="url(#atriumBeam)" strokeWidth="12" />
            <line x1="-20" y1="455" x2="780" y2="450" stroke="url(#atriumBeam)" strokeWidth="12" />
            <line x1="-20" y1="670" x2="780" y2="555" stroke="url(#atriumBeam)" strokeWidth="14" />
            {/* Right subtle glass reflection */}
            <polygon points="1080,0 1620,0 1620,520 1160,340" fill="url(#atriumGlass)" opacity="0.28" />
          </g>
        </svg>

        {/* Subtle Translucent Medical Crosses */}
        <svg
          className="absolute top-6 right-10 w-36 h-36 sm:w-44 sm:h-44 text-white/15"
          viewBox="0 0 120 120"
          fill="currentColor"
        >
          <path d="M44 10h32v34h34v32H76v34H44V76H10V44h34z" />
        </svg>
        <svg
          className="absolute top-36 right-2 w-16 h-16 sm:w-20 sm:h-20 text-white/15"
          viewBox="0 0 120 120"
          fill="currentColor"
        >
          <path d="M44 10h32v34h34v32H76v34H44V76H10V44h34z" />
        </svg>
        <svg
          className="hidden md:block absolute top-[46%] left-8 w-16 h-16 text-white/15"
          viewBox="0 0 120 120"
          fill="currentColor"
        >
          <path d="M44 10h32v34h34v32H76v34H44V76H10V44h34z" />
        </svg>
        <svg
          className="hidden md:block absolute -bottom-8 left-20 w-32 h-32 text-white/12"
          viewBox="0 0 120 120"
          fill="currentColor"
        >
          <path d="M44 10h32v34h34v32H76v34H44V76H10V44h34z" />
        </svg>

        {/* Soft Glowing ECG Heartbeat Accent Lines */}
        <svg
          className="hidden sm:block absolute bottom-20 -left-4 w-72 h-28 text-cyan-200/28"
          viewBox="0 0 320 110"
          fill="none"
          stroke="currentColor"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M0 64 H62 L78 44 L96 86 L122 14 L144 96 L160 56 L176 64 H210 L226 48 L244 80 L262 64 H320" />
        </svg>
        <svg
          className="hidden sm:block absolute top-[34%] -right-4 w-80 h-32 text-emerald-100/28"
          viewBox="0 0 340 120"
          fill="none"
          stroke="currentColor"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M0 70 H54 L72 48 L92 94 L120 12 L144 102 L162 58 L178 70 H218 L236 52 L254 84 L274 70 H340" />
        </svg>
      </div>

      {/* Main Split-Screen Asymmetric 2-Panel Container (40% Left / 60% Right) */}
      <div className="relative z-10 w-full max-w-[1160px] grid grid-cols-1 lg:grid-cols-[40fr_60fr] gap-6 lg:gap-9 items-stretch">
        {/* ==================== LEFT PANEL (40%) — Floating Frosted Glass Card ==================== */}
        <section
          aria-label="Informasi Mayapada Hospital Kuningan GA Operations"
          className="login-glass-panel-left rounded-[30px] p-6 sm:p-8 flex flex-col justify-between gap-7 text-white"
        >
          <div className="space-y-6">
            {/* Logo Badge — Embossed / Muncul Thick Frosted White Plaque */}
            <div className="login-emboss-plaque inline-flex flex-col overflow-hidden rounded-[20px] w-fit max-w-full">
              <div className="px-5 pt-4 pb-3 flex items-center justify-center bg-white/80">
                {!logoFailed ? (
                  <img
                    src="/assets/aistudio/logo_mayapada_684a4f40.png"
                    alt="Mayapada Hospital — Experience Better Care"
                    referrerPolicy="no-referrer"
                    onError={() => setLogoFailed(true)}
                    className="h-12 sm:h-[54px] w-auto object-contain select-none"
                  />
                ) : (
                  <div className="flex items-center gap-2.5 text-[#0A366C]">
                    <Building2 className="w-8 h-8 text-[#00A859]" />
                    <div className="leading-tight">
                      <div className="text-lg font-extrabold tracking-tight">mayapada hospital</div>
                      <div className="text-[10px] font-semibold italic text-[#00A859]">
                        Experience Better Care
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <div className="login-emboss-plaque-sub px-5 py-2 text-center">
                <span className="text-[11px] font-bold tracking-[0.12em] text-[#0A366C] uppercase whitespace-nowrap">
                  GA Operations Center
                </span>
              </div>
            </div>

            {/* Heading & Subtitle */}
            <div className="space-y-2.5">
              <h1 className="font-display text-3xl sm:text-[34px] font-extrabold leading-[1.15] tracking-tight text-white [text-wrap:balance] drop-shadow-[0_2px_10px_rgba(4,24,52,0.3)]">
                General Affairs Operations
              </h1>
              <p className="text-sm sm:text-[15px] text-white/88 leading-relaxed max-w-[34ch]">
                Sistem Operasional Terpadu Unit General Affair
              </p>
            </div>

            {/* 4 Raised Frosted Glass Feature Pills (Muncul) */}
            <ul className="space-y-2.5" aria-label="Cakupan Layanan General Affairs">
              {FEATURE_ITEMS.map((label) => (
                <li
                  key={label}
                  className="login-emboss-pill rounded-[14px] px-4 py-2.5 flex items-center gap-3 text-[13px] font-semibold text-white/95"
                >
                  <span className="w-5 h-5 rounded-full bg-[#00A859]/90 border border-white/40 shadow-[inset_0_1px_1px_rgba(255,255,255,0.6)] flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3 text-white stroke-[3]" />
                  </span>
                  <span className="leading-snug">{label}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Bottom Inset Translucent Status Badge */}
          <div className="pt-2">
            <div className="login-status-inset inline-flex flex-col gap-0.5 rounded-[14px] px-4 py-2.5">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isOnline
                      ? 'bg-[#22c55e] shadow-[0_0_8px_rgba(34,197,94,0.8)]'
                      : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]'
                  }`}
                />
                <span>{isOnline ? 'Live Sync Connected' : 'Offline Local Mode'}</span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-white/75 pl-4">
                gamhkn.my.id · V2.4
              </span>
            </div>
          </div>
        </section>

        {/* ==================== RIGHT PANEL (60%) — High-Gloss iOS Glass Container ==================== */}
        <section
          aria-label={activeTab === 'register' ? 'Formulir Daftar Akun Baru' : 'Formulir Masuk Portal GA'}
          className="login-glass-panel-right rounded-[30px] p-6 sm:p-9 lg:p-10 flex flex-col justify-between gap-6 text-slate-900"
        >
          <div className="w-full max-w-[490px] mx-auto space-y-5">
            {/* Heading */}
            <header className="text-center space-y-1.5">
              <h2 className="font-display text-2xl sm:text-[30px] font-extrabold tracking-tight text-[#0A366C]">
                {activeTab === 'register' ? 'Daftar Akun Baru' : 'Masuk Portal GA'}
              </h2>
              <p className="text-sm text-slate-600">
                {activeTab === 'register'
                  ? 'Daftarkan Nama Lengkap dan Password / PIN akun Anda'
                  : 'Silakan masukkan Nama Lengkap dan Password Anda'}
              </p>
            </header>

            {/* Tab Switcher: Debossed Tray + Embossed Active Pill */}
            <div
              role="tablist"
              aria-label="Autentikasi portal GA"
              className="login-deboss-tray grid grid-cols-2 gap-1.5 p-1.5 rounded-[16px]"
            >
              <button
                type="button"
                role="tab"
                id="tab-login"
                aria-selected={activeTab === 'login'}
                aria-controls="panel-login"
                onClick={() => switchTab('login')}
                className={`py-2.5 px-3 rounded-[12px] text-xs sm:text-[13px] font-bold whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A859] ${
                  activeTab === 'login'
                    ? 'login-emboss-tab-active'
                    : 'text-[#0A366C]/75 hover:text-[#0A366C]'
                }`}
              >
                Masuk
              </button>
              <button
                type="button"
                role="tab"
                id="tab-register"
                aria-selected={activeTab === 'register'}
                aria-controls="panel-register"
                onClick={() => switchTab('register')}
                className={`py-2.5 px-3 rounded-[12px] text-xs sm:text-[13px] font-bold whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A859] ${
                  activeTab === 'register'
                    ? 'login-emboss-tab-active'
                    : 'text-[#0A366C]/75 hover:text-[#0A366C]'
                }`}
              >
                Daftar Akun Baru
              </button>
            </div>

            {authStatus && authStatus.totalUsers === 0 && authStatus.superAdminClaimed && (
              <div role="alert" className="rounded-[14px] px-4 py-2.5 text-xs font-semibold text-amber-700 bg-amber-50/90 border border-amber-200/90">
                Data pengguna kosong setelah sebelumnya terisi. PIN bawaan tidak berlaku lagi; hubungi Admin General Affair.
              </div>
            )}

            {/* Inline Error Message */}
            {error && (
              <div
                role="alert"
                className="rounded-[14px] px-4 py-2.5 text-xs font-semibold text-rose-700 bg-rose-50/90 border border-rose-200/90 shadow-[inset_0_1px_2px_rgba(225,29,72,0.08)]"
              >
                {error}
              </div>
            )}

            {/* TAB 1: Daftar Akun Baru (Hanya 2 Input Utama: Nama Lengkap + Password/PIN) */}
            {activeTab === 'register' ? (
              <div
                id="panel-register"
                role="tabpanel"
                aria-labelledby="tab-register"
                className="space-y-4"
              >
                {regSuccessName ? (
                  <div className="rounded-[20px] p-6 bg-emerald-50/85 border border-[#00A859]/30 shadow-[inset_0_1px_2px_rgba(255,255,255,0.85),0_10px_24px_-12px_rgba(0,168,89,0.28)] text-center space-y-4">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#0A366C] to-[#00A859] text-white flex items-center justify-center mx-auto shadow-[0_8px_18px_-6px_rgba(0,168,89,0.5)]">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-base font-extrabold text-[#0A366C]">
                        Pendaftaran Berhasil Dikirim
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed max-w-[36ch] mx-auto">
                        Akun atas nama{' '}
                        <strong className="text-[#0A366C]">{regSuccessName}</strong> telah masuk
                        ke antrean persetujuan Admin/Super Admin secara real-time.
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 bg-amber-100/90 border border-amber-300/70 text-[11px] font-bold text-amber-800">
                      <Clock className="w-3.5 h-3.5" />
                      Status: Menunggu Persetujuan Admin
                    </div>
                    <div className="pt-1 flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => switchTab('login')}
                        className="login-emboss-btn w-full h-[48px] rounded-[14px] text-xs font-extrabold tracking-[0.05em] uppercase inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A859] focus-visible:ring-offset-2"
                      >
                        <span className="relative z-10">Kembali ke Halaman Masuk</span>
                        <ArrowRight className="relative z-10 w-4 h-4 stroke-[2.5]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRegSuccessName(null);
                          setError(null);
                        }}
                        className="text-xs font-semibold text-[#0B4F8A] hover:text-[#00A859] transition-colors cursor-pointer py-1"
                      >
                        Daftarkan akun petugas lainnya
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleRegisterSubmit} className="space-y-4" noValidate>
                    {/* Input 1: Nama Lengkap * */}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="register-fullname"
                        className="block text-[13px] font-bold text-[#0A366C]"
                      >
                        Nama Lengkap <span className="text-rose-600">*</span>
                      </label>
                      <div className="login-deboss-input rounded-[14px] flex items-center gap-3 px-3.5 h-[48px]">
                        <IdCard
                          className="w-[18px] h-[18px] text-[#0A366C]/55 shrink-0"
                          aria-hidden="true"
                        />
                        <input
                          id="register-fullname"
                          name="registerFullName"
                          type="text"
                          autoComplete="name"
                          required
                          value={regName}
                          onChange={(e) => {
                            setRegName(e.target.value);
                            if (error) setError(null);
                          }}
                          onBlur={() => {
                            if (regName.trim()) {
                              setRegName(normalizeFullName(regName));
                            }
                          }}
                          placeholder="Masukkan nama lengkap resmi Anda"
                          className="w-full h-full bg-transparent text-sm font-medium text-[#0A366C] placeholder:text-slate-500/80 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Input 2: Password / PIN Akun * */}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="register-password"
                        className="block text-[13px] font-bold text-[#0A366C]"
                      >
                        Password / PIN Akun <span className="text-rose-600">*</span>
                      </label>
                      <div className="login-deboss-input rounded-[14px] flex items-center gap-3 px-3.5 h-[48px]">
                        <Lock
                          className="w-[18px] h-[18px] text-[#0A366C]/55 shrink-0"
                          aria-hidden="true"
                        />
                        <input
                          id="register-password"
                          name="registerPassword"
                          type={showRegPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          value={regPassword}
                          onChange={(e) => {
                            setRegPassword(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="Buat Password / PIN (minimal 4 karakter)"
                          className="w-full h-full bg-transparent text-sm font-medium text-[#0A366C] placeholder:text-slate-500/80 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword((prev) => !prev)}
                          aria-label={
                            showRegPassword
                              ? 'Sembunyikan password / PIN'
                              : 'Lihat password / PIN'
                          }
                          className="p-1.5 rounded-lg text-[#0A366C]/55 hover:text-[#0A366C] transition-colors cursor-pointer shrink-0"
                        >
                          {showRegPassword ? (
                            <EyeOff className="w-[18px] h-[18px]" />
                          ) : (
                            <Eye className="w-[18px] h-[18px]" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Info Persetujuan Admin */}
                    <div className="rounded-[14px] px-3.5 py-3 bg-amber-500/12 border border-amber-500/35 text-amber-900 shadow-[inset_0_1px_2px_rgba(255,255,255,0.55)] flex items-start gap-2.5">
                      <Info
                        className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <p className="text-xs leading-relaxed font-medium">
                        Akun baru akan masuk ke antrean{' '}
                        <strong>Persetujuan Admin / Super Admin</strong> di menu{' '}
                        <strong>Settings &gt; User Management</strong> sebelum dapat digunakan
                        untuk masuk portal.
                      </p>
                    </div>

                    {/* Checkbox Pernyataan Kebenaran Nama (Debossed) */}
                    <label className="flex items-start gap-3 pt-0.5 cursor-pointer select-none group">
                      <span className="relative flex items-center justify-center mt-0.5 shrink-0">
                        <input
                          type="checkbox"
                          checked={regConfirmed}
                          onChange={(e) => {
                            setRegConfirmed(e.target.checked);
                            if (error) setError(null);
                          }}
                          className="peer sr-only"
                        />
                        <span
                          className={`w-[20px] h-[20px] rounded-[6px] flex items-center justify-center peer-focus-visible:ring-2 peer-focus-visible:ring-[#00A859] peer-focus-visible:ring-offset-1 ${
                            regConfirmed
                              ? 'login-deboss-checkbox-checked text-white'
                              : 'login-deboss-checkbox text-transparent group-hover:border-[#0A366C]/30'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                      </span>
                      <span className="text-[12px] leading-relaxed font-medium text-slate-700">
                        Saya menyatakan bahwa nama lengkap yang didaftarkan adalah benar identitas
                        resmi saya sebagai staf Mayapada Hospital Kuningan.
                      </span>
                    </label>

                    {/* Primary Button — Embossed / Muncul */}
                    <div className="pt-1.5">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="login-emboss-btn w-full h-[52px] rounded-[16px] text-sm font-extrabold tracking-[0.05em] uppercase inline-flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A859] focus-visible:ring-offset-2"
                      >
                        <UserPlus className="relative z-10 w-4 h-4 stroke-[2.5]" />
                        <span className="relative z-10">
                          {submitting ? 'Mendaftarkan...' : 'Daftarkan Akun Saya'}
                        </span>
                        {!submitting && (
                          <ArrowRight className="relative z-10 w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    </div>

                    {/* Back Link */}
                    <p className="text-center text-xs font-medium text-slate-600 pt-0.5">
                      Sudah punya akun?{' '}
                      <button
                        type="button"
                        onClick={() => switchTab('login')}
                        className="font-bold text-[#0A366C] hover:text-[#00A859] underline underline-offset-2 cursor-pointer transition-colors"
                      >
                        Masuk di sini
                      </button>
                    </p>
                  </form>
                )}
              </div>
            ) : (
              /* TAB 2: Masuk Form */
              <form
                id="panel-login"
                role="tabpanel"
                aria-labelledby="tab-login"
                onSubmit={handleLoginSubmit}
                className="space-y-4"
                noValidate
              >
                {/* Inline Forgot Password Helper */}
                {showForgotHelp && (
                  <div className="rounded-[16px] p-4 bg-white/75 border border-[#0A366C]/15 shadow-[inset_0_1px_2px_rgba(255,255,255,0.9),0_8px_20px_-8px_rgba(10,54,108,0.16)] space-y-2 text-xs text-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#0A366C]">
                        <KeyRound className="w-3.5 h-3.5 text-[#00A859]" />
                        Bantuan Reset Password / PIN
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowForgotHelp(false)}
                        aria-label="Tutup bantuan"
                        className="p-1 rounded-md text-slate-500 hover:text-[#0A366C] hover:bg-slate-200/60 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="leading-relaxed text-slate-600">
                      Untuk alasan keamanan, silakan hubungi{' '}
                      <strong>Admin / Super Admin General Affairs</strong> untuk melihat atau
                      mengatur ulang Password / PIN akun Anda melalui menu{' '}
                      <strong>Settings &gt; User Management</strong>.
                    </p>
                  </div>
                )}

                {/* Nama Lengkap * */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-fullname"
                    className="block text-[13px] font-bold text-[#0A366C]"
                  >
                    Nama Lengkap <span className="text-rose-600">*</span>
                  </label>
                  <div className="login-deboss-input rounded-[14px] flex items-center gap-3 px-3.5 h-[48px]">
                    <IdCard
                      className="w-[18px] h-[18px] text-[#0A366C]/55 shrink-0"
                      aria-hidden="true"
                    />
                    <input
                      id="login-fullname"
                      name="fullName"
                      type="text"
                      autoComplete="name"
                      required
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (error) setError(null);
                      }}
                      onBlur={() => {
                        if (fullName.trim()) {
                          setFullName(normalizeFullName(fullName));
                        }
                      }}
                      placeholder="Nama lengkap resmi Anda"
                      className="w-full h-full bg-transparent text-sm font-medium text-[#0A366C] placeholder:text-slate-500/80 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Password * */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="login-password"
                      className="block text-[13px] font-bold text-[#0A366C]"
                    >
                      Password / PIN <span className="text-rose-600">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowForgotHelp((prev) => !prev)}
                      className="text-xs font-semibold text-[#0B4F8A] hover:text-[#00A859] transition-colors cursor-pointer"
                    >
                      Lupa Password?
                    </button>
                  </div>
                  <div className="login-deboss-input rounded-[14px] flex items-center gap-3 px-3.5 h-[48px]">
                    <Lock
                      className="w-[18px] h-[18px] text-[#0A366C]/55 shrink-0"
                      aria-hidden="true"
                    />
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Masukkan Password / PIN akun Anda"
                      className="w-full h-full bg-transparent text-sm font-medium text-[#0A366C] placeholder:text-slate-500/80 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                      className="p-1.5 rounded-lg text-[#0A366C]/55 hover:text-[#0A366C] transition-colors cursor-pointer shrink-0"
                    >
                      {showPassword ? (
                        <EyeOff className="w-[18px] h-[18px]" />
                      ) : (
                        <Eye className="w-[18px] h-[18px]" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Recessed Checkbox */}
                <label className="flex items-center gap-3 pt-1 cursor-pointer select-none w-fit group">
                  <span className="relative flex items-center justify-center">
                    <input
                      type="checkbox"
                      checked={rememberAccount}
                      onChange={(e) => setRememberAccount(e.target.checked)}
                      className="peer sr-only"
                    />
                    <span
                      className={`w-[20px] h-[20px] rounded-[6px] flex items-center justify-center peer-focus-visible:ring-2 peer-focus-visible:ring-[#00A859] peer-focus-visible:ring-offset-1 ${
                        rememberAccount
                          ? 'login-deboss-checkbox-checked text-white'
                          : 'login-deboss-checkbox text-transparent group-hover:border-[#0A366C]/30'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </span>
                  </span>
                  <span className="text-[13px] font-medium text-slate-700">
                    Ingat akun saya di komputer ini
                  </span>
                </label>

                {/* Primary Button — Embossed / Muncul */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="login-emboss-btn w-full h-[52px] rounded-[16px] text-sm font-extrabold tracking-[0.06em] uppercase inline-flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A859] focus-visible:ring-offset-2"
                  >
                    <span className="relative z-10">
                      {submitting ? 'Memverifikasi...' : 'Masuk Portal'}
                    </span>
                    {!submitting && <ArrowRight className="relative z-10 w-4 h-4 stroke-[2.5]" />}
                  </button>
                </div>

                {/* Register Link */}
                <p className="text-center text-xs font-medium text-slate-600 pt-0.5">
                  Belum punya akun?{' '}
                  <button
                    type="button"
                    onClick={() => switchTab('register')}
                    className="font-bold text-[#0A366C] hover:text-[#00A859] underline underline-offset-2 cursor-pointer transition-colors"
                  >
                    Daftar Akun Baru
                  </button>
                </p>
              </form>
            )}

            {/* Restricted access footer */}
            <p className="text-center text-xs font-medium text-slate-500 pt-1">
              Akses terbatas khusus staf Mayapada Hospital Kuningan
            </p>
          </div>
        </section>
      </div>

      {/* Bottom Utility Links (Preserves Existing Portal Navigation) */}
      <div className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-3">
        {onOpenPublicVehicleChecklist && (
          <button
            type="button"
            onClick={onOpenPublicVehicleChecklist}
            className="login-emboss-pill rounded-full inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white cursor-pointer active:translate-y-0.5 active:shadow-inner"
          >
            <QrCode className="w-3.5 h-3.5 text-emerald-300" />
            <span>Viewer Ceklist Kendaraan (Tanpa Login)</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenPortalFmsga}
          className="login-emboss-pill rounded-full inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white cursor-pointer active:translate-y-0.5 active:shadow-inner"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-sky-200" />
          <span>Buka Portal Publik FMSGA</span>
        </button>
      </div>
    </div>
  );
}
