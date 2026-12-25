import {
  Activity,
  BadgeCheck,
  Biohazard,
  Building2,
  CalendarCheck2,
  Car,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  FileCheck2,
  FileText,
  HardDrive,
  HeartHandshake,
  IdCard,
  LayoutGrid,
  LogOut,
  Mail,
  Package,
  ParkingSquare,
  Pencil,
  Radio,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Shirt,
  Sparkles,
  UserCheck,
  UserCircle2,
  Video,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type {
  DashboardAccessRules,
  ErpMenuId,
  ErpRoleCode,
  ErpUser,
  RolePermissionEntry,
} from '../../types/erp';
import {
  getDefaultDashboardAccessRules,
  hasGranularModulePermission,
  hasModulePermission,
  resolveDefaultDashboardMenu,
} from '../../utils/erpLogic';

interface ErpSidebarProps {
  activeMenu: ErpMenuId;
  onSelectMenu: (menu: ErpMenuId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: ErpUser;
  userId?: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  divisionScope?: string | null;
  subDivisionScope?: string | null;
  dashboardAccessRules?: DashboardAccessRules;
  onOpenPortalFmsga: () => void;
  onOpenPdfSettings?: () => void;
  onOpenDatabaseSheets?: () => void;
  onUpdateOfficerName: (newName: string) => Promise<void> | void;
  onLogout: () => void;
}

interface SidebarNavItem {
  id: ErpMenuId;
  label: string;
  icon: ReactNode;
  matches: ErpMenuId[];
  onClickOverride?: () => void;
}

const HOSPITAL_ADDRESS =
  'Jl H. R. Rasuna Said Kav C-18 12940 Karet Kuningan Daerah Khusus Ibukota Jakarta';

export function ErpSidebar({
  activeMenu,
  onSelectMenu,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  user,
  userId = '',
  roleCode,
  permissions,
  divisionScope,
  dashboardAccessRules,
  onOpenPortalFmsga,
  onUpdateOfficerName,
  onLogout,
}: ErpSidebarProps) {
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(user.name);
  const [savingName, setSavingName] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setNameDraft(user.name);
  }, [user.name]);

  useEffect(() => {
    if (!accountModalOpen) {
      setEditingName(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [accountModalOpen]);

  const activeRules = dashboardAccessRules ?? getDefaultDashboardAccessRules();

  const normalizedScope = (divisionScope ?? user.divisionScope ?? '').toLowerCase();
  const isSecurityOnly =
    roleCode !== 'SUPER_ADMIN' &&
    (user.pinProfileKey === 'security' || normalizedScope === 'security');
  const isLinenOnly =
    roleCode !== 'SUPER_ADMIN' &&
    (user.pinProfileKey === 'linen' || normalizedScope.includes('linen'));
  const isCleaningOnly =
    roleCode !== 'SUPER_ADMIN' &&
    (user.pinProfileKey === 'cleaning' || normalizedScope.includes('cleaning'));

  const buildNavItems = (): SidebarNavItem[] => {
    // 1. Akun Security (PIN 1111) — STRICT ISOLATION & ZERO CCTV
    if (isSecurityOnly) {
      return [
        {
          id: 'div-security-patrol',
          label: 'Patroli Keamanan',
          icon: <ShieldAlert className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['div-security-patrol'],
        },
        {
          id: 'div-security-visitor',
          label: 'Visitor & Akses Tamu',
          icon: <UserCheck className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['div-security-visitor'],
        },
        {
          id: 'div-security-pos',
          label: 'Monitoring Pos (Non-CCTV)',
          icon: <Radio className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['div-security-pos'],
        },
        {
          id: 'div-security-cctv',
          label: 'Monitoring CCTV',
          icon: <Video className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['div-security-cctv'],
        },
        {
          id: 'inspection-daily',
          label: 'Inspeksi Security',
          icon: <CalendarCheck2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['inspection-daily', 'inspection-weekly', 'inspection-monthly'],
        },
        {
          id: 'access-cards-registrasi',
          label: 'Kartu Akses',
          icon: <UserCheck className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['access-cards', 'access-cards-registrasi', 'access-cards-audit'],
        },
        {
          id: 'div-security-sla',
          label: 'SLA',
          icon: <ClipboardCheck className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['div-security-sla', 'sla'],
        },
      ];
    }

    // 2. Akun Linen (PIN 2222) — STRICT ISOLATION
    if (isLinenOnly) {
      return [
        {
          id: 'div-linen-stock',
          label: 'Linen & Laundry',
          icon: <Shirt className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: [
            'div-linen-stock',
            'div-linen-cleanroom',
            'div-linen-vendor',
            'div-linen-damage',
            'div-linen-storage',
          ],
        },
        {
          id: 'inspection-daily',
          label: 'Inspeksi Linen',
          icon: <CalendarCheck2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['inspection-daily', 'inspection-weekly', 'inspection-monthly'],
        },
        {
          id: 'div-linen-sla',
          label: 'SLA',
          icon: <ClipboardCheck className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['div-linen-sla', 'sla'],
        },
      ];
    }

    // 3. Akun Cleaning Service (PIN 3333) — STRICT ISOLATION
    if (isCleaningOnly) {
      return [
        {
          id: 'div-cleaning-sweeping',
          label: 'Cleaning Service',
          icon: <Sparkles className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: [
            'div-cleaning-sweeping',
            'div-hygiene-kulkas',
            'div-hygiene-sputum',
            'div-hygiene-dispenser',
          ],
        },
        {
          id: 'inspection-daily',
          label: 'Inspeksi Cleaning',
          icon: <CalendarCheck2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['inspection-daily', 'inspection-weekly', 'inspection-monthly'],
        },
        {
          id: 'sla',
          label: 'SLA',
          icon: <ClipboardCheck className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
          matches: ['sla'],
        },
      ];
    }

    // 4. Full Access Architecture (Super Admin / Admin GA) — Flat 14-item navigation
    const canView = (k: string, fb?: string) =>
      fb
        ? hasGranularModulePermission(roleCode, permissions, k, 'view', fb)
        : hasModulePermission(roleCode, permissions, k, 'view');

    const items: SidebarNavItem[] = [
      {
        id: 'dashboard',
        label: 'Dashboard',
        icon: <LayoutGrid className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: [
          'dashboard',
          'dashboard-rapor-kendaraan',
          'dashboard-facility-tour',
          'dashboard-operational-checklist',
          'dashboard-work-program',
          'dashboard-risk-register',
          'dashboard-meeting-room',
          'dashboard-budget-monitoring',
          'dashboard-warning-list',
        ],
      },
    ];

    if (canView('mortuary')) {
      items.push({
        id: 'mortuary',
        label: 'Pengelolaan Kamar Jenazah (Mortuary)',
        icon: <Activity className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['mortuary', 'mortuary-history'],
      });
    }

    if (canView('assets')) {
      items.push({
        id: 'assets',
        label: 'Aset Non Medis',
        icon: <Package className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['assets'],
      });
    }

    if (canView('parking-cards')) {
      items.push({
        id: 'parking-cards',
        label: 'Pengelolaan Parkir',
        icon: <ParkingSquare className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['parking-cards', 'parking-cards-registrasi', 'parking-cards-realisasi', 'parking-cards-audit', 'parking-revenue', 'parking-revenue-member', 'parking-revenue-bulanan'],
      });
    }

    if (canView('sla') || canView('inspections')) {
      items.push({
        id: 'sla',
        label: 'SLA',
        icon: <ClipboardCheck className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['sla', 'inspection-daily', 'inspection-weekly', 'inspection-monthly'],
      });
    }

    if (canView('vehicle-tax', 'perizinan') || canView('driver-sim', 'perizinan')) {
      items.push({
        id: 'vehicle-tax',
        label: 'Perizinan',
        icon: <FileCheck2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['vehicle-tax', 'driver-sim', 'div-perizinan-track', 'div-perizinan-alarm', 'div-perizinan-sla'],
      });
    }

    if (canView('budget')) {
      items.push({
        id: 'div-budget-mon',
        label: 'Budget',
        icon: <Wallet className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['div-budget-mon', 'div-budget-rab', 'div-budget-verif'],
      });
    }

    if (canView('security', 'division-ops')) {
      items.push({
        id: 'div-security-patrol',
        label: 'Security',
        icon: <ShieldAlert className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['div-security-patrol', 'div-security-visitor', 'div-security-pos', 'div-security-cctv', 'div-security-sla', 'access-cards', 'access-cards-registrasi', 'access-cards-audit'],
      });
    }

    if (canView('cleaning', 'division-ops')) {
      items.push({
        id: 'div-cleaning-sweeping',
        label: 'Cleaning Service',
        icon: <Sparkles className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: [
          'div-cleaning-sweeping',
          'div-hygiene-kulkas',
          'div-hygiene-sputum',
          'div-hygiene-dispenser',
        ],
      });
    }

    if (canView('linen', 'division-ops')) {
      items.push({
        id: 'div-linen-stock',
        label: 'Linen & Laundry',
        icon: <Shirt className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: [
          'div-linen-stock',
          'div-linen-cleanroom',
          'div-linen-vendor',
          'div-linen-damage',
          'div-linen-sla',
          'div-linen-storage',
        ],
      });
    }

    if (canView('fleet', 'division-ops')) {
      items.push({
        id: 'fleet',
        label: 'Driver & Transport',
        icon: <Car className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['fleet', 'fleet-usage', 'fleet-log', 'fleet-findings', 'vehicle-maintenance', 'div-driver-ambulance'],
      });
    }

    if (canView('hygiene', 'division-ops')) {
      items.push({
        id: 'div-hygiene-kendaraan',
        label: 'Hygiene',
        icon: <Biohazard className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: [
          'div-hygiene-kendaraan',
          'div-hygiene-periodik',
          'div-hygiene-coating',
          'div-hygiene-logistik',
          'div-hygiene-sabun',
          'div-hygiene-tisu',
          'div-hygiene-probin',
          'div-hygiene-promat',
          'div-hygiene-b3',
          'div-hygiene-pest',
          'div-hygiene-audit',
        ],
      });
    }

    items.push({
      id: 'benefit-pasien',
      label: 'Benefit Pasien',
      icon: <HeartHandshake className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
      matches: ['benefit-pasien', 'benefit-pasien-parkir-rwi', 'benefit-pasien-parkir-pulang'],
    });

    if (canView('reports')) {
      items.push({
        id: 'reports',
        label: 'Report Center',
        icon: <FileText className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['reports'],
      });
    }

    items.push({
      id: 'google-drive',
      label: 'Google Drive',
      icon: <HardDrive className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
      matches: ['google-drive'],
    });

    if (roleCode === 'SUPER_ADMIN' || canView('users')) {
      items.push({
        id: 'users',
        label: 'Settings',
        icon: <Settings className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />,
        matches: ['users', 'database-worksheet', 'master-data', 'dashboard-access', 'settings'],
      });
    }

    return items;
  };

  const navItems = buildNavItems();

  const handleSaveName = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    setSavingName(true);
    try {
      await onUpdateOfficerName(trimmed);
      setEditingName(false);
    } finally {
      setSavingName(false);
    }
  };

  const handleNavItem = (item: SidebarNavItem) => {
    if (item.onClickOverride) {
      item.onClickOverride();
      onCloseMobile();
      return;
    }
    if (item.id === 'dashboard') {
      onSelectMenu(resolveDefaultDashboardMenu(roleCode, userId, activeRules, permissions));
    } else {
      onSelectMenu(item.id);
    }
    onCloseMobile();
  };

  const navContent = (isCollapsed: boolean) => (
    <div className="flex flex-col h-full bg-[#08172E] border-r border-[#182A47] text-[#D5E0EE] select-none overflow-hidden">
      {/* Top Brand Header */}
      <div
        className={`border-b border-[#182A47] shrink-0 ${
          isCollapsed ? 'px-2.5 py-4' : 'px-4 pt-4 pb-3.5'
        }`}
      >
        {isCollapsed ? (
          <div className="flex flex-col items-center gap-2.5">
            <div className="w-11 h-11 rounded-[12px] bg-white p-1.5 flex items-center justify-center shadow-sm">
              {!logoFailed ? (
                <img
                  src="/assets/aistudio/logo_mayapada_684a4f40.png"
                  alt="Logo Mayapada Hospital Kuningan"
                  referrerPolicy="no-referrer"
                  className="h-6 w-auto object-contain"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <Building2 className="w-5 h-5 text-[#0B2C5F]" />
              )}
            </div>
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Perluas sidebar"
              className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="bg-white rounded-[14px] px-2.5 py-2 shrink-0 shadow-sm flex items-center justify-center">
                  {!logoFailed ? (
                    <img
                      src="/assets/aistudio/logo_mayapada_684a4f40.png"
                      alt="Logo Mayapada Hospital Kuningan"
                      referrerPolicy="no-referrer"
                      className="h-8 w-auto object-contain select-none"
                      onError={() => setLogoFailed(true)}
                    />
                  ) : (
                    <div className="inline-flex items-center gap-1 text-[#0B2C5F] font-bold text-xs px-1">
                      <Building2 className="w-4 h-4 text-[#00A859]" />
                      <span>Mayapada</span>
                    </div>
                  )}
                </div>

                <div className="min-w-0">
                  <div className="text-[13.5px] font-bold text-white leading-[1.2] tracking-[-0.01em]">
                    Mayapada
                    <br />
                    Hospital
                    <br />
                    Kuningan
                  </div>
                  <div className="text-[12px] font-semibold text-[#10B981] mt-1 leading-tight truncate">
                    GA Operations
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Ciutkan sidebar"
                className="hidden lg:inline-flex items-center justify-center w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0 mt-0.5 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Tutup menu navigasi"
                className="lg:hidden inline-flex items-center justify-center w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0 mt-0.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="mt-3 text-[11px] leading-[1.55] text-[#8DA0BC]">
              {HOSPITAL_ADDRESS}
            </p>
          </>
        )}
      </div>

      {/* Main Flat Navigation List */}
      <nav
        aria-label="Navigasi Utama GA"
        className={`flex-1 overflow-y-auto py-3 space-y-1 ${isCollapsed ? 'px-2' : 'px-3'}`}
      >
        {navItems.map((item) => {
          const active = item.matches.includes(activeMenu);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavItem(item)}
              title={isCollapsed ? item.label : undefined}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center rounded-[14px] text-[13.5px] text-left transition-all duration-150 cursor-pointer ${
                isCollapsed ? 'justify-center px-0 py-3' : 'gap-3.5 px-3.5 py-2.5'
              } ${
                active
                  ? 'bg-gradient-to-r from-[#0C3B78] via-[#0B5A82] to-[#00946D] text-white font-bold border border-[#4AD2C5]/40 shadow-[inset_0_1px_1px_rgba(255,255,255,0.28),0_6px_18px_rgba(0,148,109,0.22)]'
                  : 'text-[#D5E0EE] font-medium border border-transparent hover:bg-[#1B2F4D] hover:text-white'
              }`}
            >
              <span className={active ? 'text-white' : 'text-[#C6D4E6]'}>{item.icon}</span>
              {!isCollapsed && <span className="leading-[1.35] flex-1">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {/* Bottom Footer: Portal FMSGA Terpadu + Profile Card */}
      <div
        className={`border-t border-[#182A47] shrink-0 space-y-2.5 ${
          isCollapsed ? 'px-2 py-3' : 'px-3 pt-3 pb-3.5'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onOpenPortalFmsga();
            onCloseMobile();
          }}
          title={isCollapsed ? 'Portal FMSGA Terpadu' : undefined}
          className={`w-full flex items-center rounded-[12px] text-[13px] font-medium text-[#D5E0EE] hover:bg-[#1B2F4D] hover:text-white transition-colors cursor-pointer ${
            isCollapsed ? 'justify-center py-2.5' : 'gap-3 px-3 py-2'
          }`}
        >
          <ExternalLink className="w-[17px] h-[17px] shrink-0 text-[#10B981]" strokeWidth={1.9} />
          {!isCollapsed && <span className="truncate">Portal FMSGA Terpadu</span>}
        </button>

        {isCollapsed ? (
          <button
            type="button"
            onClick={() => setAccountModalOpen(true)}
            title={`${user.name} (${user.roleName})`}
            aria-label={`Profil ${user.name}`}
            className="w-full flex items-center justify-center p-1.5 rounded-[16px] bg-[#112443] border border-[#45638B]/55 hover:border-[#6B90BF]/75 transition-colors cursor-pointer"
          >
            <div className="w-9 h-9 rounded-[11px] bg-white flex items-center justify-center shadow-sm">
              <UserCircle2 className="w-6 h-6 text-[#1B5EA8]" strokeWidth={1.85} />
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setAccountModalOpen(true)}
            className="w-full flex items-center gap-3 p-2.5 rounded-[20px] bg-gradient-to-r from-[#132A4E]/95 via-[#0F2342]/95 to-[#0C1D38]/95 border border-[#45638B]/55 hover:border-[#6B90BF]/75 shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.16),0_8px_20px_rgba(0,0,0,0.28)] transition-all text-left cursor-pointer"
          >
            <div className="w-11 h-11 rounded-[14px] bg-white flex items-center justify-center shrink-0 ring-2 ring-[#254572]/70 shadow-sm">
              <UserCircle2 className="w-7 h-7 text-[#1B5EA8]" strokeWidth={1.85} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-bold text-white leading-tight truncate">
                {user.name}
              </div>
              <div className="text-[12px] font-medium text-[#A1B4CE] leading-tight truncate mt-0.5">
                {user.roleName}
              </div>
            </div>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-200 ${
          collapsed ? 'w-[76px]' : 'w-[276px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{navContent(collapsed)}</div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[276px] h-full shadow-2xl">{navContent(false)}</aside>
        </div>
      )}

      {/* Account Details Modal (Detail Profil, Edit Nama Petugas, & Logout) */}
      {accountModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
        >
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-md"
            onClick={() => setAccountModalOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md liquid-glass-strong rounded-[30px] overflow-hidden text-slate-900 dark:text-slate-100">
            <div className="relative px-6 pt-6 pb-5 bg-gradient-to-br from-[#0B2C5F] via-[#0077B6] to-[#00A859] text-white">
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                aria-label="Tutup detail akun"
                className="absolute right-4 top-4 w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 inline-flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-3.5 pr-10">
                <div className="w-14 h-14 rounded-2xl bg-white/95 flex items-center justify-center shrink-0 shadow-lg">
                  <UserCircle2 className="w-9 h-9 text-[#1B5EA8]" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-white/80">Profil Petugas Aktif</p>
                  <h2 className="text-lg font-extrabold text-white truncate">{user.name}</h2>
                  <p className="text-xs text-sky-100/90 truncate">{user.roleName}</p>
                </div>
              </div>
            </div>

            {editingName ? (
              <div className="px-6 py-5 space-y-3">
                <label className="block text-xs font-bold text-[#0B2C5F] dark:text-sky-200">
                  Edit Nama Petugas Aktif
                </label>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveName();
                    if (e.key === 'Escape') {
                      setNameDraft(user.name);
                      setEditingName(false);
                    }
                  }}
                  autoFocus
                  placeholder="Ketik nama petugas..."
                  className="liquid-input w-full px-4 py-2.5 rounded-full text-sm font-semibold text-slate-900 dark:text-white"
                />
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(user.name);
                      setEditingName(false);
                    }}
                    className="px-4 py-2 rounded-full btn-liquid-glass text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={savingName}
                    onClick={handleSaveName}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full btn-fresh text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Simpan</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="px-6 py-5 divide-y divide-slate-200/60 dark:divide-slate-700/60">
                <div className="pb-3.5 flex items-start gap-3">
                  <Building2 className="w-4 h-4 text-[#0077B6] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Cakupan Bagian</div>
                    <div className="text-xs font-bold text-[#0B2C5F] dark:text-white mt-0.5">
                      {user.divisionScope || 'Semua Bagian'}
                    </div>
                  </div>
                </div>
                <div className="py-3.5 flex items-start gap-3">
                  <ShieldCheck className="w-4 h-4 text-[#00A859] shrink-0 mt-0.5" />
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Status Sesi</div>
                    <div className="text-xs font-bold text-[#008C4B] dark:text-emerald-400 inline-flex items-center gap-1.5 mt-0.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Aktif · PIN Terverifikasi</span>
                    </div>
                  </div>
                </div>
                <div className="py-3.5 flex items-start gap-3">
                  <Mail className="w-4 h-4 text-[#0077B6] shrink-0 mt-0.5" />
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Email Sistem</div>
                    <div className="text-xs font-semibold mt-0.5 break-all">{user.email || '-'}</div>
                  </div>
                </div>
                <div className="pt-3.5 flex items-start gap-3">
                  <IdCard className="w-4 h-4 text-[#0B2C5F] dark:text-sky-300 shrink-0 mt-0.5" />
                  <div className="flex-1 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">ID Pegawai</div>
                      <div className="text-xs font-mono font-bold mt-0.5">{user.employeeId || '-'}</div>
                    </div>
                    <BadgeCheck className="w-4 h-4 text-[#00A859]" />
                  </div>
                </div>
              </div>
            )}

            <div className="px-6 py-4 bg-white/40 dark:bg-slate-900/50 border-t border-white/50 dark:border-white/10 flex items-center justify-end gap-2">
              {!editingName && (
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(user.name);
                    setEditingName(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full btn-liquid-glass text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Nama</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAccountModalOpen(false);
                  onLogout();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-700 text-xs font-bold text-white cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Keluar</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
