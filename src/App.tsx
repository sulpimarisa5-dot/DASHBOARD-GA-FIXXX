/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AnimatePresence, motion } from 'framer-motion';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { PortalFmsgaView } from './components/PortalFmsgaView';
import { ErpLoginView } from './components/erp/ErpLoginView';
import { ErpSidebar } from './components/erp/ErpSidebar';
import { ErpTopBar, type DateRangePreset } from './components/erp/ErpTopBar';
import { GaAiAssistantModal } from './components/erp/GaAiAssistantModal';
import { GoogleSheetsSyncModal } from './components/erp/GoogleSheetsSyncModal';
import { PdfSignatureSettingsModal } from './components/erp/PdfSignatureSettingsModal';
import { PublicMeetingBookingView } from './components/erp/PublicMeetingBookingView';
import { PublicVehicleChecklistView } from './components/erp/PublicVehicleChecklistView';
const AssetManagementModule = lazy(() => import('./components/erp/modules/AssetManagementModule').then(m => ({ default: m.AssetManagementModule })));
const AuditCenterModule = lazy(() => import('./components/erp/modules/AuditCenterModule').then(m => ({ default: m.AuditCenterModule })));
const CardsModule = lazy(() => import('./components/erp/modules/CardsModule').then(m => ({ default: m.CardsModule })));
const DashboardModule = lazy(() => import('./components/erp/modules/DashboardModule').then(m => ({ default: m.DashboardModule })));
const DatabaseWorksheetModule = lazy(() => import('./components/erp/modules/DatabaseWorksheetModule').then(m => ({ default: m.DatabaseWorksheetModule })));
const DivisionOperationsModule = lazy(() => import('./components/erp/modules/DivisionOperationsModule').then(m => ({ default: m.DivisionOperationsModule })));
const FleetManagementModule = lazy(() => import('./components/erp/modules/FleetManagementModule').then(m => ({ default: m.FleetManagementModule })));
const BenefitPasienModule = lazy(() => import('./components/erp/modules/BenefitPasienModule').then(m => ({ default: m.BenefitPasienModule })));
const HygieneModule = lazy(() => import('./components/erp/modules/HygieneModule').then(m => ({ default: m.HygieneModule })));
const LinenModule = lazy(() => import('./components/erp/modules/LinenModule').then(m => ({ default: m.LinenModule })));
const DashboardAccessSettingsModule = lazy(() => import('./components/erp/modules/MasterDataUsersSettingsModule').then(m => ({ default: m.DashboardAccessSettingsModule })));
const MasterDataModule = lazy(() => import('./components/erp/modules/MasterDataUsersSettingsModule').then(m => ({ default: m.MasterDataModule })));
const SettingsModule = lazy(() => import('./components/erp/modules/MasterDataUsersSettingsModule').then(m => ({ default: m.SettingsModule })));
const UserManagementModule = lazy(() => import('./components/erp/modules/MasterDataUsersSettingsModule').then(m => ({ default: m.UserManagementModule })));
const MortuaryModule = lazy(() => import('./components/erp/modules/MortuaryModule').then(m => ({ default: m.MortuaryModule })));
const ParkingRevenueModule = lazy(() => import('./components/erp/modules/ParkingRevenueModule').then(m => ({ default: m.ParkingRevenueModule })));
const ReportCenterModule = lazy(() => import('./components/erp/modules/ReportCenterModule').then(m => ({ default: m.ReportCenterModule })));
const SecurityCctvModule = lazy(() => import('./components/erp/modules/SecurityCctvModule').then(m => ({ default: m.SecurityCctvModule })));
const SecuritySlaModule = lazy(() => import('./components/erp/modules/SecuritySlaModule').then(m => ({ default: m.SecuritySlaModule })));
const SlaInspectionModule = lazy(() => import('./components/erp/modules/SlaInspectionModule').then(m => ({ default: m.SlaInspectionModule })));
const VehicleMaintenanceModule = lazy(() => import('./components/erp/modules/VehicleMaintenanceTaxModule').then(m => ({ default: m.VehicleMaintenanceModule })));
const VehicleTaxModule = lazy(() => import('./components/erp/modules/VehicleMaintenanceTaxModule').then(m => ({ default: m.VehicleTaxModule })));
import type {
  AssetCategoryRecord,
  DashboardAccessRules,
  DashboardSubMenuId,
  DepartmentRecord,
  ErpAuthStatus,
  ErpDashboardSummary,
  ErpMenuId,
  ErpUser,
  LocationRecord,
  MasterItemRecord,
  RolePermissionEntry,
  SelectedChecklistVehicle,
} from './types/erp';
import type { PublicPortalSummary } from './types/ga';
import { gaApi } from './utils/api';
import { erpApi } from './utils/erpApi';
import {
  canAccessDashboardSubMenu,
  getCurrentTransportationShift,
  getDefaultDashboardAccessRules,
  hasGranularModulePermission,
  hasModulePermission,
  resolveDefaultDashboardMenu,
} from './utils/erpLogic';
import { signOutGoogle } from './utils/googleAuth';
import {
  isValidAppsScriptUrl,
  loadGoogleSheetsConfig,
  pullAllDataFromGoogleSheets,
  pushAllDataToGoogleSheets,
} from './utils/googleSheetsSync';
import {
  clearActiveSession,
  DATA_MUTATED_EVENT,
  hasEverHadUsers,
  invalidateLocalErpDbCache,
  loadActiveSession,
  loadLocalErpDb,
  saveActiveSession,
} from './utils/localErpStore';
import {
  acknowledgeSyncFailures,
  getSyncStatus,
  KV_UPDATED_EVENT,
  REMOTE_SYNC_EVENT,
  startRealtimeSync,
  stopRealtimeSync,
  SYNC_STATUS_EVENT,
  waitForInitialSync,
  type SyncStatusSnapshot,
} from './utils/realtimeSync';
import { startFleetPendingSync } from './utils/fleetFirestoreSync';
import { jakartaTodayIso } from './utils/jakartaDate';
import { isRemoteStorageKey } from './utils/useRemoteRefresh';

const BREADCRUMBS: Record<ErpMenuId, string> = {
  dashboard: 'Dashboard',
  'dashboard-rapor-kendaraan': 'Dashboard · Rapor Kendaraan',
  'dashboard-facility-tour': 'Dashboard · Facility Tour Monitoring',
  'dashboard-operational-checklist': 'Dashboard · Operational Checklist Monitoring',
  'dashboard-work-program': 'Dashboard · Monthly Work Program',
  'dashboard-risk-register': 'Dashboard · Monthly Risk Register',
  'dashboard-meeting-room': 'Dashboard · Meeting Room Utilization',
  'dashboard-budget-monitoring': 'Dashboard · Budget Monitoring',
  'dashboard-warning-list': 'Dashboard · Warning List',
  mortuary: 'Pengelolaan Jenazah (Mortuary) · Form Logbook & Informasi Petugas',
  'mortuary-history': 'Pengelolaan Jenazah (Mortuary) · Riwayat Pencatatan Mortuary',
  assets: 'Aset Non Medis',
  'parking-cards': 'Pengelolaan Parkir · Member Parkir Pasien',
  'parking-cards-registrasi': 'Pengelolaan Parkir · Member Parkir Pasien · Registrasi Kartu',
  'parking-cards-realisasi': 'Pengelolaan Parkir · Member Parkir Pasien · Realisasi Kartu',
  'parking-cards-audit': 'Pengelolaan Parkir · Member Parkir Pasien · Audit Kartu',
  'access-cards': 'Security · Kartu Akses',
  'access-cards-registrasi': 'Security · Kartu Akses · Registrasi Kartu',
  'access-cards-audit': 'Security · Kartu Akses · Audit Kartu',
  'parking-revenue': 'Pengelolaan Parkir · Member Parkir Karyawan',
  'parking-revenue-member': 'Pengelolaan Parkir · Member Parkir Karyawan · Registrasi Kartu',
  'parking-revenue-bulanan': 'Pengelolaan Parkir · Member Parkir Karyawan · Rekap Bulanan',
  'audit-parking': 'Pengelolaan Parkir · Audit Parkir',
  'audit-registration': 'Pengelolaan Parkir · Audit Registrasi',
  'audit-cashier': 'Pengelolaan Parkir · Audit Kasir',
  sla: 'SLA · Rekap SLA & Periode',
  'inspection-daily': 'Inspeksi · Daily Inspection',
  'inspection-weekly': 'Inspeksi · Weekly Inspection',
  'inspection-monthly': 'Inspeksi · Monthly Inspection',
  'div-perizinan-track': 'Perizinan · Perizinan Outsource',
  'div-perizinan-alarm': 'Perizinan · Perizinan Tenant',
  'div-perizinan-sla': 'Perizinan · Perizinan Outsource',
  'div-budget-mon': 'Budget · Alokasi vs Realisasi',
  'div-budget-rab': 'Budget · Pengajuan RAB Perbaikan',
  'div-budget-verif': 'Budget · Verifikasi Mingguan/Bulan',
  'div-security-patrol': 'Security · Patroli Keamanan',
  'div-security-visitor': 'Security · Kartu Akses Penunggu Pasien RWI & Visitor',
  'div-security-pos': 'Security · Monitoring Pos & Akses (Non-CCTV)',
  'div-security-cctv': 'Security · Monitoring CCTV',
  'div-security-sla': 'Security · Service Level Agreement (SLA)',
  'div-cleaning-sweeping': 'Cleaning Service · Checklist & Pelaporan',
  'div-linen-stock': 'Stok Linen', 'div-linen-cleanroom': 'Ruang Linen Bersih', 'div-linen-vendor': 'Vendor Laundry', 'div-linen-damage': 'Linen Rusak', 'div-linen-storage': 'Penyimpanan Linen', 'div-linen-sla': 'SLA Linen', 'google-drive': 'Google Drive',
  linen: 'Linen · Linen Unit GA',
  fleet: 'Driver & Transport · Ceklist Kendaraan Operasional',
  'fleet-usage': 'Driver & Transport · Rekap Pemakaian Kendaraan',
  'fleet-log': 'Driver & Transport · Log Kendaraan',
  'fleet-findings': 'Driver & Transport · Temuan',
  'fleet-manpower': 'Driver & Transport · Man Power',
  'driver-sim': 'Perizinan · Perizinan Kendaraan · SIM Driver',
  'vehicle-maintenance': 'Driver & Transport · Perawatan Kendaraan',
  'vehicle-tax': 'Perizinan · Perizinan Kendaraan',
  'div-driver-ambulance': 'Driver & Transport · SLA Ambulance',
  'div-hygiene-kendaraan': 'Hygiene · Kebersihan Kendaraan Operasional',
  'div-hygiene-periodik': 'Hygiene · Kebersihan Periodik',
  'div-hygiene-coating': 'Hygiene · Coating & Kristal Periodik',
  'div-hygiene-kulkas': 'Cleaning Service · Ceklist Pembersihan Kulkas',
  'div-hygiene-sputum': 'Cleaning Service · Ceklist Pembersihan Wastafel Sputum',
  'div-hygiene-dispenser': 'Cleaning Service · Ceklist Pembersihan Dispenser',
  'div-hygiene-logistik': 'Hygiene · Laporan Logistik',
  'div-hygiene-sabun': 'Hygiene · Sabun & Sanitizer',
  'div-hygiene-tisu': 'Hygiene · Tisu',
  'div-hygiene-probin': 'Hygiene · Pro bin',
  'div-hygiene-promat': 'Hygiene · Pro Mat',
  'div-hygiene-b3': 'Hygiene · Limbah B3 & Medis',
  'div-hygiene-pest': 'Hygiene · Pest Control & Uji Lab',
  'div-hygiene-audit': 'Hygiene · Audit Hygiene RS',
  'benefit-pasien': 'Benefit Pasien · Parkir · Form Pasien RWI',
  'benefit-pasien-parkir-rwi': 'Benefit Pasien · Parkir · Form Pasien RWI',
  'benefit-pasien-parkir-pulang': 'Benefit Pasien · Parkir · Form Pasien Pulang',
  reports: 'Report Center',
  settings: 'Settings · Pengaturan & Audit Log',
  users: 'Settings · User Management',
  'master-data': 'Settings · Master Data',
  'dashboard-access': 'Settings · Hak Akses Dashboard',
  'database-worksheet': 'Settings · Database',
};

// Sesi tersimpan bisa basi/rusak (versi lama, storage terpotong): bentuk
// permissions dan target menu divalidasi sebelum dipakai, agar refresh
// tidak membuka menu tidak dikenal atau menganggap semua modul terlarang
// hanya karena entri permissions rusak. Permissions kosong yang valid
// tetap kosong di sini; refreshSession saat mount mengisinya ulang untuk
// user non-PIN.
function sanitizePermissions(raw: unknown): RolePermissionEntry[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, RolePermissionEntry>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<RolePermissionEntry>;
    if (typeof e.moduleKey !== 'string' || !e.moduleKey.trim()) continue;
    byKey.set(e.moduleKey, {
      moduleKey: e.moduleKey,
      canView: e.canView === true,
      canCreate: e.canCreate === true,
      canEdit: e.canEdit === true,
      canDelete: e.canDelete === true,
      canApprove: e.canApprove === true,
    });
  }
  return Array.from(byKey.values());
}

function isValidMenuId(value: unknown): value is ErpMenuId {
  return typeof value === 'string' && value in BREADCRUMBS;
}

function validateRestoredSession(
  session: ReturnType<typeof loadActiveSession>,
): ReturnType<typeof loadActiveSession> {
  if (!session) return null;
  if (typeof session.token !== 'string' || !session.token.trim()) return null;
  const user = session.user as Partial<ErpUser> | null;
  if (
    !user ||
    typeof user.id !== 'string' ||
    !user.id.trim() ||
    typeof user.roleCode !== 'string' ||
    !user.roleCode.trim()
  ) {
    return null;
  }
  if ((user as ErpUser).status==='Nonaktif') { clearActiveSession(); return null; }
  return {
    ...session,
    permissions: sanitizePermissions(session.permissions),
    targetMenu: isValidMenuId(session.targetMenu) ? session.targetMenu : 'dashboard',
  };
}

function resolveQrVehicleFromLocation(): SelectedChecklistVehicle | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const plate = params.get('plate');
  if (!plate) return null;
  const rawCat = params.get('cat');
  const category =
    rawCat === 'Motor' || rawCat === 'Ambulance' || rawCat === 'Mobil'
      ? rawCat
      : params.get('qrChecklist') === 'operasional-ambulance'
        ? 'Ambulance'
        : 'Mobil';
  return { plateNumber: plate, category };
}

function resolveQrMenuFromLocation(): ErpMenuId | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const slug = params.get('qrChecklist');
  if (
    slug === 'patroli-keamanan' ||
    params.get('patrolArea') ||
    params.get('floorCode')
  ) {
    return 'div-security-patrol';
  }
  switch (slug) {
    case 'operasional-kendaraan':
    case 'operasional-ambulance':
      return 'dashboard-operational-checklist';
    case 'kebersihan-kendaraan':
    case 'kebersihan-ambulance':
      return 'div-hygiene-kendaraan';
    case 'hygiene-kulkas':
      return 'div-hygiene-kulkas';
    case 'hygiene-sputum':
      return 'div-hygiene-sputum';
    case 'hygiene-dispenser':
      return 'div-hygiene-dispenser';
    default:
      return null;
  }
}

interface PublicVehicleQrTarget {
  plateNumber?: string;
  barcode?: string;
  category?: 'Mobil' | 'Ambulance' | 'Motor';
  initialTab: 'operational' | 'hygiene';
}

function resolvePublicVehicleQrFromLocation(): PublicVehicleQrTarget | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const slug = params.get('qrChecklist') || '';
  const plate = params.get('plate')?.trim() || '';
  const barcode = params.get('barcode')?.trim() || '';
  const rawCat = params.get('cat') || '';
  const isVehicleQrSlug =
    slug === 'operasional-kendaraan' ||
    slug === 'operasional-ambulance' ||
    slug === 'kebersihan-kendaraan' ||
    slug === 'kebersihan-ambulance';
  if (!isVehicleQrSlug && !plate && !barcode) return null;

  const category: 'Mobil' | 'Ambulance' | 'Motor' | undefined =
    rawCat === 'Motor' || rawCat === 'Ambulance' || rawCat === 'Mobil'
      ? rawCat
      : slug === 'operasional-ambulance' || slug === 'kebersihan-ambulance'
        ? 'Ambulance'
        : undefined;
  const initialTab: 'operational' | 'hygiene' =
    slug === 'kebersihan-kendaraan' || slug === 'kebersihan-ambulance'
      ? 'hygiene'
      : 'operational';
  return {
    plateNumber: plate || undefined,
    barcode: barcode || undefined,
    category,
    initialTab,
  };
}

function resolvePublicMeetingBookingFromLocation(): { roomParam: string } | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get('publicBooking') === '1') {
    return { roomParam: params.get('room')?.trim() || 'mr-1' };
  }
  return null;
}

function resolvePresetDates(preset: DateRangePreset): { from: string; to: string } {
  const ref = new Date('2026-11-30T00:00:00Z');
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (preset === 'today') return { from: iso(ref), to: iso(ref) };
  if (preset === '7d') {
    const start = new Date(ref);
    start.setUTCDate(start.getUTCDate() - 6);
    return { from: iso(start), to: iso(ref) };
  }
  if (preset === '30d') {
    const start = new Date(ref);
    start.setUTCDate(start.getUTCDate() - 29);
    return { from: iso(start), to: iso(ref) };
  }
  if (preset === 'month') return { from: '2026-11-01', to: '2026-11-30' };
  if (preset === 'year') return { from: '2026-01-01', to: '2026-12-31' };
  return { from: '', to: '' };
}

export default function App() {
  const [surface, setSurface] = useState<'erp' | 'portal'>('erp');
  const [portalSubView, setPortalSubView] = useState<'portal-fmsga' | 'fms-view' | 'k3l-view'>('portal-fmsga');
  const [publicSummary, setPublicSummary] = useState<PublicPortalSummary | null>(null);
  const [publicLoading, setPublicLoading] = useState(false);

  const [isDark, setIsDark] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [transportMonitorShift, setTransportMonitorShift] = useState<'P' | 'S' | 'M'>(() =>
    getCurrentTransportationShift(),
  );

  // 100% Client-side persistent session (restored from localStorage on refresh)
  const initialSessionRef = useRef<ReturnType<typeof loadActiveSession> | undefined>(undefined);
  if (initialSessionRef.current === undefined) {
    initialSessionRef.current = validateRestoredSession(loadActiveSession());
  }
  const initialSession = initialSessionRef.current;

  const [authStatus, setAuthStatus] = useState<ErpAuthStatus | null>(null);
  const [token, setToken] = useState<string | null>(() => initialSession?.token ?? null);
  const [user, setUser] = useState<ErpUser | null>(() => initialSession?.user ?? null);
  const [permissions, setPermissions] = useState<RolePermissionEntry[]>(
    () => initialSession?.permissions ?? [],
  );
  const [recoveryKeyBanner, setRecoveryKeyBanner] = useState<string | null>(null);

  const [activeMenu, setActiveMenu] = useState<ErpMenuId>(() => {
    const deepLink = resolveQrMenuFromLocation();
    if (deepLink === 'div-security-patrol') return 'div-security-patrol';
    return initialSession?.targetMenu ?? 'dashboard';
  });
  const [menuHistory, setMenuHistory] = useState<ErpMenuId[]>([]);
  const [selectedChecklistVehicle, setSelectedChecklistVehicle] =
    useState<SelectedChecklistVehicle | null>(() => resolveQrVehicleFromLocation());
  const [publicQrTarget, setPublicQrTarget] = useState<PublicVehicleQrTarget | null>(() =>
    resolvePublicVehicleQrFromLocation(),
  );
  const [publicMeetingTarget, setPublicMeetingTarget] = useState<{ roomParam: string } | null>(() =>
    resolvePublicMeetingBookingFromLocation(),
  );
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [dashboardData, setDashboardData] = useState<ErpDashboardSummary | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardAccessRules, setDashboardAccessRules] = useState<DashboardAccessRules>(() =>
    getDefaultDashboardAccessRules(),
  );

  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [assetCategories, setAssetCategories] = useState<AssetCategoryRecord[]>([]);
  const [masterItems, setMasterItems] = useState<MasterItemRecord[]>([]);
  const [pdfSettingsOpen, setPdfSettingsOpen] = useState(false);
  const [pdfSettingsDefaultTitle, setPdfSettingsDefaultTitle] = useState<string | undefined>(undefined);
  const [sheetsModalOpen, setSheetsModalOpen] = useState(false);
  const [gaAiOpen, setGaAiOpen] = useState(false);
  const [syncRefreshKey, setSyncRefreshKey] = useState(0);
  const [newVersionAvailable, setNewVersionAvailable] = useState(false);
  const [versionSnoozeUntil, setVersionSnoozeUntil] = useState<number>(() => {
    try { return Number(window.localStorage.getItem('mhkn_ga_version_banner_snooze_until_v1') || 0); } catch { return 0; }
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(() => getSyncStatus());
  const [localPersistWarning, setLocalPersistWarning] = useState<string | null>(()=>{try{return window.localStorage.getItem('mhkn_ga_local_persist_error_v1')?'Penyimpanan perangkat penuh: perubahan belum tersimpan lokal dan ditahan di antrean sinkronisasi.':null;}catch{return null;}});
  const autoPullAttemptedRef = useRef(false);
  const sessionRefreshMountRef = useRef<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  const refreshAuthStatus = useCallback(() => {
    erpApi.getAuthStatus().then(setAuthStatus).catch(() => {});
  }, []);

  useEffect(() => {
    refreshAuthStatus();
  }, [refreshAuthStatus]);

  const loadMasterData = useCallback(async (authToken: string) => {
    try {
      const m = await erpApi.getMasterData(authToken);
      setDepartments(m.departments);
      setLocations(m.locations);
      setAssetCategories(m.assetCategories);
      setMasterItems(m.masterItems);
    } catch {
      // ignore
    }
  }, []);

  const [meetingDate, setMeetingDate] = useState(() => jakartaTodayIso());

  const loadDashboard = useCallback(
    async (authToken: string, from: string, to: string, mDate?: string, silent = false) => {
      if (!silent) setDashboardLoading(true);
      try {
        const d = await erpApi.getDashboard(authToken, from || undefined, to || undefined, mDate);
        setDashboardData(d);
        if (d.dashboardAccessRules) {
          setDashboardAccessRules(d.dashboardAccessRules);
        }
      } catch {
        // handled gracefully
      } finally {
        if (!silent) setDashboardLoading(false);
      }
    },
    [],
  );

  // Seluruh database portal tersinkronisasi otomatis saat penginputan,
  // pengguna tidak perlu refresh: setiap perubahan data langsung dibaca
  // ulang, perubahan dari tab lain langsung dimuat, dan ada refresh
  // berkala diam-diam sebagai pengaman.
  useEffect(() => {
    if (!token || !user) return;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    // User/permissions/aturan akses dashboard mengikuti perubahan admin di
    // perangkat lain tanpa login ulang. Profil PIN memakai permissions
    // scoped hasil builder login (bukan rolePermissions), jadi hanya user
    // non-PIN yang permissions-nya dibaca ulang dari role-nya; nama
    // petugas profil PIN dipertahankan dari sesi lokal.
    const refreshSession = async () => {
      try {
        const [usersRes, rulesRes] = await Promise.all([
          erpApi.getUsersAndRoles(token),
          erpApi.getDashboardAccessRules(token).catch(() => null),
        ]);
        if (rulesRes?.rules) {
          setDashboardAccessRules((prev) =>
            JSON.stringify(prev) === JSON.stringify(rulesRes.rules) ? prev : rulesRes.rules,
          );
        }
        if (!Array.isArray(usersRes.users)) return;
        const fresh = usersRes.users.find((u) => u.id === user.id)
          ?? (user.pinProfileKey
            ? usersRes.users.find((u) => u.pinProfileKey === user.pinProfileKey)
            : undefined);
        const bootstrapPinSession = Boolean(
          user.pinProfileKey && usersRes.users.length === 0 && !hasEverHadUsers(loadLocalErpDb()),
        );
        if ((!fresh && !bootstrapPinSession) || fresh?.status === 'Nonaktif') {
          clearActiveSession(); setToken(null); setUser(null); setPermissions([]); return;
        }
        if (!fresh || typeof fresh.roleCode !== 'string' || !fresh.roleCode.trim()) return;
        const nextUser: ErpUser = {
          ...fresh,
          pinProfileKey: user.pinProfileKey ?? fresh.pinProfileKey,
          name: user.pinProfileKey ? user.name : fresh.name,
        };
        setUser((prev) =>
          prev && JSON.stringify(prev) === JSON.stringify(nextUser) ? prev : nextUser,
        );
        if (!user.pinProfileKey) {
          const permRes = await erpApi
            .getRolePermissions(token, fresh.roleId)
            .catch(() => null);
          const freshPermissions = sanitizePermissions(permRes?.permissions);
          // Permissions yang sengaja dikosongkan berlaku: sesi tidak
          // mempertahankan hak lama. Respons gagal (null) tetap diabaikan.
          if (permRes && Array.isArray(permRes.permissions)) {
            setPermissions((prev) =>
              JSON.stringify(prev) === JSON.stringify(freshPermissions)
                ? prev
                : freshPermissions,
            );
          }
        }
      } catch {
        // sesi lokal tetap dipakai bila baca ulang gagal
      }
    };
    const refreshSilent = () => {
      void loadDashboard(token, dateFrom, dateTo, meetingDate, true);
      loadMasterData(token);
      void refreshSession();
    };
    // Mount sesi hasil restore: permissions/user langsung dibaca ulang,
    // tidak menunggu event mutasi, fokus, atau interval 15 detik.
    const sessionKey = `${token}|${user.id}`;
    if (sessionRefreshMountRef.current !== sessionKey) {
      sessionRefreshMountRef.current = sessionKey;
      void refreshSession();
    }
    const onMutated = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(refreshSilent, 300);
    };
    const onStorage = (e: StorageEvent) => {
      // Perubahan database dari tab/jendela lain. Key antrean/marker/
      // baseline tidak me-remount modul (form/TTD yang sedang diisi
      // tidak hilang); hanya perubahan DB utama yang me-refresh modul.
      if (!isRemoteStorageKey(e.key)) return;
      invalidateLocalErpDbCache();
      refreshSilent();
      if (e.key === 'mhkn_ga_standalone_db_v1') setSyncRefreshKey((k) => k + 1);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshSilent();
    };
    const timer = window.setInterval(refreshSilent, 15_000);
    window.addEventListener(DATA_MUTATED_EVENT, onMutated);
    window.addEventListener(REMOTE_SYNC_EVENT, onMutated);
    window.addEventListener(KV_UPDATED_EVENT, onMutated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refreshSilent);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (debounce) clearTimeout(debounce);
      window.clearInterval(timer);
      window.removeEventListener(DATA_MUTATED_EVENT, onMutated);
      window.removeEventListener(REMOTE_SYNC_EVENT, onMutated);
      window.removeEventListener(KV_UPDATED_EVENT, onMutated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refreshSilent);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, user, dateFrom, dateTo, meetingDate, loadDashboard, loadMasterData]);

  const handleDataSynced = useCallback(() => {
    setSyncRefreshKey((k) => k + 1);
    if (token) {
      loadDashboard(token, dateFrom, dateTo, meetingDate);
      loadMasterData(token);
    }
  }, [token, dateFrom, dateTo, meetingDate, loadDashboard, loadMasterData]);

  // Start global Firestore onSnapshot + BroadcastChannel realtime sync once on mount
  useEffect(() => {
    startRealtimeSync();
    startFleetPendingSync();
    const onPersistError=(e:Event)=>setLocalPersistWarning((e as CustomEvent<{message?:string}>).detail?.message||'Penyimpanan perangkat penuh.');
    const onPersistOk=()=>setLocalPersistWarning(null);
    const onSyncStatus=(e:Event)=>setSyncStatus((e as CustomEvent<SyncStatusSnapshot>).detail ?? getSyncStatus());
    window.addEventListener('mhkn-ga-local-persist-error',onPersistError);
    window.addEventListener('mhkn-ga-local-persist-ok',onPersistOk);
    window.addEventListener(SYNC_STATUS_EVENT,onSyncStatus);
    setSyncStatus(getSyncStatus());
    return () => {
      window.removeEventListener('mhkn-ga-local-persist-error',onPersistError);
      window.removeEventListener('mhkn-ga-local-persist-ok',onPersistOk);
      window.removeEventListener(SYNC_STATUS_EVENT,onSyncStatus);
      stopRealtimeSync();
    };
  }, []);

  // Perangkat dengan index.html/bundle lama di cache menjalankan kode sync
  // lama dan tampak tidak tersinkron. Bandingkan asset JS yang sedang
  // berjalan dengan index terbaru (no-store); bila beda, tawarkan muat
  // ulang lewat banner (tidak reload paksa agar form tidak hilang).
  useEffect(() => {
    let cancelled = false;
    const checkVersion = async () => {
      try {
        const current = Array.from(document.querySelectorAll('script[src]'))
          .map((el) => el.getAttribute('src') || '')
          .filter((src) => src.includes('/assets/'));
        if (current.length === 0) return;
        const res = await fetch(`${window.location.pathname}?__version_check=${Date.now()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (!res.ok) return;
        const html = await res.text();
        const next = Array.from(html.matchAll(/src="([^"]*\/assets\/[^"]+\.js)"/g)).map((m) => m[1]);
        if (!cancelled && next.length > 0 && next.some((src) => !current.includes(src))) {
          let snoozeUntil = 0;
          try { snoozeUntil = Number(window.localStorage.getItem('mhkn_ga_version_banner_snooze_until_v1') || 0); } catch { /* abaikan */ }
          setNewVersionAvailable(Date.now() >= snoozeUntil);
        }
      } catch {
        // offline/gagal cek versi: abaikan, cek lagi berkala
      }
    };
    void checkVersion();
    const interval = setInterval(() => void checkVersion(), 5 * 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkVersion();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    const delay = versionSnoozeUntil - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setNewVersionAvailable(true), delay);
    return () => clearTimeout(timer);
  }, [versionSnoozeUntil]);

  // Hydrate dashboard & master data on initial mount if session was restored from localStorage
  useEffect(() => {
    if (!token || !user) return;
    loadDashboard(token, dateFrom, dateTo, meetingDate);
    loadMasterData(token);
    erpApi
      .getDashboardAccessRules(token)
      .then((res) => setDashboardAccessRules(res.rules))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist active session whenever user, permissions, token, or activeMenu updates
  useEffect(() => {
    if (!token || !user) return;
    saveActiveSession({
      token,
      user,
      permissions,
      targetMenu: activeMenu,
      savedAt: new Date().toISOString(),
    });
  }, [token, user, permissions, activeMenu]);

  // Global Auto-Sync (1500ms debounce) for ALL roles (Admin 6666 + User 1111/2222/3333)
  useEffect(() => {
    if (!token || !user) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const handleDataMutated = () => {
      const cfg = loadGoogleSheetsConfig();
      if (!cfg.autoSync || !isValidAppsScriptUrl(cfg.scriptUrl)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const latestCfg = loadGoogleSheetsConfig();
        if (!latestCfg.autoSync || !isValidAppsScriptUrl(latestCfg.scriptUrl)) return;
        // [Sheets G1/G3] autoPush: ditahan sampai snapshot cloud lengkap
        // dan versi Sheets terbukti sudah dimuat perangkat ini.
        pushAllDataToGoogleSheets(
          latestCfg.scriptUrl,
          `Auto-Sync (${user.roleName || user.roleCode})`,
          { autoPush: true },
        ).catch(() => {});
      }, 1500);
    };

    window.addEventListener(DATA_MUTATED_EVENT, handleDataMutated);
    return () => {
      window.removeEventListener(DATA_MUTATED_EVENT, handleDataMutated);
      if (timer) clearTimeout(timer);
    };
  }, [token, user]);

  // Background startup Auto-Pull from Google Sheets when enabled
  useEffect(() => {
    if (!token || !user || autoPullAttemptedRef.current) return;
    const cfg = loadGoogleSheetsConfig();
    if (!cfg.autoSync || !isValidAppsScriptUrl(cfg.scriptUrl)) return;
    autoPullAttemptedRef.current = true;
    void waitForInitialSync().then(() => pullAllDataFromGoogleSheets(cfg.scriptUrl, {
      forceAntiCache: false,
      actionTitle: 'Auto-Pull Awal Sesi',
      autoPull: true,
    }))
      .then((res) => {
        if (res.ok) {
          handleDataSynced();
        }
      })
      .catch(() => {});
  }, [token, user, handleDataSynced]);

  useEffect(() => {
    if (!user) return;
    // Strict role scope isolation for Security (1111) and Cleaning Service (3333)
    const scope = (user.divisionScope ?? '').toLowerCase();
    const isSecurityScoped =
      user.roleCode !== 'SUPER_ADMIN' && (user.pinProfileKey === 'security' || scope === 'security');
    const isCleaningScoped =
      user.roleCode !== 'SUPER_ADMIN' && (user.pinProfileKey === 'cleaning' || scope.includes('cleaning'));

    if (isSecurityScoped) {
      const allowedSecurity: ErpMenuId[] = [
        'div-security-patrol',
        'div-security-visitor',
        'div-security-pos',
        'div-security-cctv',
        'div-security-sla',
        'sla',
        'inspection-daily',
        'inspection-weekly',
        'inspection-monthly',
      ];
      if (!allowedSecurity.includes(activeMenu)) {
        setActiveMenu('div-security-patrol');
      }
      return;
    }

    if (isCleaningScoped) {
      const allowedCleaning: ErpMenuId[] = [
        'div-cleaning-sweeping',
        'div-hygiene-kulkas',
        'div-hygiene-sputum',
        'div-hygiene-dispenser',
        'sla',
        'inspection-daily',
        'inspection-weekly',
        'inspection-monthly',
      ];
      if (!allowedCleaning.includes(activeMenu)) {
        setActiveMenu('div-cleaning-sweeping');
      }
      return;
    }

    if (activeMenu.startsWith('dashboard')) {
      const currentSub = activeMenu as DashboardSubMenuId;
      if (!canAccessDashboardSubMenu(user.roleCode, user.id, currentSub, dashboardAccessRules, permissions)) {
        setActiveMenu(resolveDefaultDashboardMenu(user.roleCode, user.id, dashboardAccessRules, permissions));
      }
    }
  }, [user, activeMenu, dashboardAccessRules, permissions]);

  const handleAuthenticated = (
    newToken: string,
    newUser: ErpUser,
    newPerms: RolePermissionEntry[],
    recoveryKey?: string,
    targetMenu?: ErpMenuId,
  ) => {
    const qrTarget = resolveQrMenuFromLocation();
    const candidateTarget = targetMenu ?? qrTarget;
    const resolvedTarget = isValidMenuId(candidateTarget) ? candidateTarget : null;
    const cleanPerms = sanitizePermissions(newPerms);
    const initialMenu =
      resolvedTarget ??
      resolveDefaultDashboardMenu(newUser.roleCode, newUser.id, dashboardAccessRules, cleanPerms);
    sessionRefreshMountRef.current = null;
    setToken(newToken);
    setUser(newUser);
    setPermissions(cleanPerms);
    setRecoveryKeyBanner(recoveryKey ?? null);
    setSurface('erp');
    setActiveMenu(initialMenu);
    autoPullAttemptedRef.current = false;
    saveActiveSession({
      token: newToken,
      user: newUser,
      permissions: cleanPerms,
      targetMenu: initialMenu,
      savedAt: new Date().toISOString(),
    });
    erpApi
      .getDashboardAccessRules(newToken)
      .then((res) => {
        setDashboardAccessRules(res.rules);
        if (!resolvedTarget) {
          setActiveMenu(resolveDefaultDashboardMenu(newUser.roleCode, newUser.id, res.rules, cleanPerms));
        }
      })
      .catch(() => {});
    loadDashboard(newToken, dateFrom, dateTo, meetingDate);
    loadMasterData(newToken);
  };

  const handleLogout = () => {
    clearActiveSession();
    autoPullAttemptedRef.current = false;
    sessionRefreshMountRef.current = null;
    setToken(null);
    setUser(null);
    setPermissions([]);
    setRecoveryKeyBanner(null);
    setDashboardData(null);
    setDashboardAccessRules(getDefaultDashboardAccessRules());
    setActiveMenu('dashboard');
    setMenuHistory([]);
    setSheetsModalOpen(false);
    signOutGoogle().catch(() => {});
    refreshAuthStatus();
  };

  const handleOpenPdfSettings = (defaultTitle?: string) => {
    setPdfSettingsDefaultTitle(defaultTitle);
    setPdfSettingsOpen(true);
  };

  const handleUpdateOfficerName = async (newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || !user) return;
    setUser((prev) => (prev ? { ...prev, name: trimmed } : prev));
    if (typeof window !== 'undefined') {
      const profileKey =
        user.pinProfileKey ||
        (user.roleCode === 'SUPER_ADMIN'
          ? 'admin_ga'
          : (user.divisionScope || '').toLowerCase().includes('semua')
            ? 'all_input'
            : (user.divisionScope || '').toLowerCase().includes('cleaning')
              ? 'cleaning'
              : 'security');
      window.localStorage.setItem(`mhkn_ga_officer_name_${profileKey}`, trimmed);
    }
    if (token) {
      try {
        await erpApi.updateProfileName(token, trimmed);
      } catch {
        // local state & localStorage remain updated smoothly
      }
    }
  };

  const handleOpenPortalFmsga = () => {
    setSurface('portal');
    if (!publicSummary) {
      setPublicLoading(true);
      gaApi
        .getPublicSummary()
        .then(setPublicSummary)
        .catch(() => {})
        .finally(() => setPublicLoading(false));
    }
  };

  const handleChangeDatePreset = (preset: DateRangePreset) => {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const { from, to } = resolvePresetDates(preset);
    setDateFrom(from);
    setDateTo(to);
    if (token) loadDashboard(token, from, to, meetingDate);
  };

  const handleChangeCustomDates = (from: string, to: string) => {
    setDateFrom(from);
    setDateTo(to);
    if (token && from && to) loadDashboard(token, from, to, meetingDate);
  };

  const scrollMainToTop = () => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    const el = document.getElementById('erp-main-scroll');
    if (el) el.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleSelectMenu = (menu: ErpMenuId) => {
    setActiveMenu((prev) => {
      if (prev !== menu) {
        setMenuHistory((hist) => [...hist.slice(-19), prev]);
      }
      return menu;
    });
    scrollMainToTop();
    if (menu.startsWith('dashboard') && token) {
      loadDashboard(token, dateFrom, dateTo, meetingDate);
    }
  };

  const handleNavigateBack = () => {
    setMenuHistory((hist) => {
      if (hist.length === 0) {
        setActiveMenu('dashboard');
        if (token) loadDashboard(token, dateFrom, dateTo, meetingDate);
        return [];
      }
      const previousMenu = hist[hist.length - 1];
      setActiveMenu(previousMenu);
      if (previousMenu.startsWith('dashboard') && token) {
        loadDashboard(token, dateFrom, dateTo, meetingDate);
      }
      return hist.slice(0, -1);
    });
    scrollMainToTop();
  };

  const handleOpenVehicleChecklist = (vehicle: SelectedChecklistVehicle) => {
    setSelectedChecklistVehicle(vehicle);
    handleSelectMenu('dashboard-operational-checklist');
  };

  const handleSnoozeVersionBanner = () => {
    const until = Date.now() + 60 * 60_000;
    setVersionSnoozeUntil(until);
    setNewVersionAvailable(false);
    try { window.localStorage.setItem('mhkn_ga_version_banner_snooze_until_v1', String(until)); } catch { /* abaikan */ }
  };
  const showSyncFailureBanner = syncStatus.failedCount > 0
    || syncStatus.queuePersistError || syncStatus.quotaExceeded;
  const renderGlobalBanners = (fixed: boolean) => (
    <>
      {newVersionAvailable && Date.now() >= versionSnoozeUntil && (
        <div className={`${fixed ? 'fixed top-3 left-3 right-3 z-50 shadow-lg ' : ''}p-4 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-700 flex flex-wrap items-center justify-between gap-3`}>
          <div className="text-xs text-blue-950 dark:text-blue-100 space-y-0.5">
            <p className="font-bold">Versi baru dashboard tersedia</p>
            <p className="text-[11px] text-blue-800 dark:text-blue-300">
              Perangkat ini masih menjalankan versi lama sehingga data bisa tampak tidak tersinkron. Simpan pekerjaan Anda, lalu muat ulang.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-1.5 rounded-lg bg-blue-600 text-[11px] font-bold text-white hover:bg-blue-700"
            >
              Muat Ulang Sekarang
            </button>
            <button
              type="button"
              onClick={handleSnoozeVersionBanner}
              className="px-2.5 py-1.5 rounded-lg border border-blue-300 text-[11px] font-semibold text-blue-900 dark:text-blue-100 hover:bg-blue-100 dark:hover:bg-blue-900"
            >
              Nanti
            </button>
          </div>
        </div>
      )}
      {(showSyncFailureBanner || localPersistWarning) && (
        <div className={`${fixed ? 'fixed bottom-3 left-3 right-3 z-50 shadow-lg ' : ''}p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-3`}>
          <div className="space-y-0.5">
            <p className="font-bold">Sinkronisasi belum bersih</p>
            <p className="text-[11px]">
              {localPersistWarning
                || syncStatus.lastError
                || 'Sebagian perubahan gagal atau ditahan dan belum ter-upload.'}
              {syncStatus.failedCount > 0 ? ` (${syncStatus.failedCount} gagal/ditahan${syncStatus.pendingCount > 0 ? `, ${syncStatus.pendingCount} menunggu` : ''})` : ''}
            </p>
          </div>
          {syncStatus.unresolvedFailureCount > 0 && (
            <button
              type="button"
              onClick={() => { acknowledgeSyncFailures(); setSyncStatus(getSyncStatus()); }}
              className="px-2.5 py-1.5 rounded-lg border border-amber-400 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900"
            >
              Tandai Sudah Dibaca
            </button>
          )}
        </div>
      )}
    </>
  );

  // Legacy Portal FMSGA view when requested from Login or Sidebar footer
  if (surface === 'portal') {
    return (
      <div className="min-h-screen bg-[#F4F6FA] dark:bg-[#060D1A] text-slate-900 dark:text-slate-100">
        <div className="sticky top-0 z-30 h-14 px-4 lg:px-6 bg-[#0B162C] text-white flex items-center justify-between border-b border-slate-800">
          <div className="text-sm font-bold">Portal Publik FMSGA — Mayapada Hospital Kuningan</div>
          <button
            type="button"
            onClick={() => setSurface('erp')}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white"
          >
            {token ? 'Kembali ke GA Operations' : 'Masuk ke GA Operations'}
          </button>
        </div>
        {renderGlobalBanners(true)}
        <PortalFmsgaView
          summary={publicSummary}
          loading={publicLoading}
          activeView={portalSubView}
          searchQuery=""
          onNavigate={(route) => {
            if (route === 'ga-login' || route === 'ga-dashboard') {
              setSurface('erp');
            } else {
              setPortalSubView(route);
            }
          }}
          onOpenGaPortal={() => setSurface('erp')}
        />
      </div>
    );
  }

  // Public Barcode / QR Scan View for Meeting Room Booking (?room=...&publicBooking=1) — Tanpa Login
  if (publicMeetingTarget) {
    return (
      <>
      {renderGlobalBanners(true)}
      <PublicMeetingBookingView
        initialRoomParam={publicMeetingTarget.roomParam}
        isAuthenticated={Boolean(token && user)}
        onExitPublicView={() => {
          setPublicMeetingTarget(null);
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.delete('publicBooking');
            url.searchParams.delete('room');
            window.history.replaceState({}, '', url.pathname + (url.search ? url.search : ''));
          }
          if (token) {
            void loadDashboard(token, dateFrom, dateTo, meetingDate);
          }
        }}
      />
      </>
    );
  }

  // Public Barcode / QR Scan View for Vehicle Operational & Hygiene Checklists (Tanpa Login)
  if (!token || !user) {
    if (publicQrTarget) {
      return (
        <>
        {renderGlobalBanners(true)}
        <PublicVehicleChecklistView
          initialPlate={publicQrTarget.plateNumber}
          initialBarcode={publicQrTarget.barcode}
          initialCategory={publicQrTarget.category}
          initialTab={publicQrTarget.initialTab}
          onRequestLogin={() => setPublicQrTarget(null)}
        />
        </>
      );
    }
    return (
      <>
      {renderGlobalBanners(true)}
      <ErpLoginView
        authStatus={authStatus}
        onAuthenticated={handleAuthenticated}
        onOpenPortalFmsga={handleOpenPortalFmsga}
        onOpenPublicVehicleChecklist={() => setPublicQrTarget({ initialTab: 'operational' })}
        onRefreshAuthStatus={refreshAuthStatus}
      />
      </>
    );
  }

  const checkAccess = (moduleKey: string) =>
    hasModulePermission(user.roleCode, permissions, moduleKey, 'view');

  const checkGranularAccess = (moduleKey: string, fallbackKey?: string) =>
    hasGranularModulePermission(user.roleCode, permissions, moduleKey, 'view', fallbackKey);

  const renderActiveModule = () => {
    switch (activeMenu) {
      case 'dashboard':
      case 'dashboard-rapor-kendaraan':
      case 'dashboard-facility-tour':
      case 'dashboard-operational-checklist':
      case 'dashboard-work-program':
      case 'dashboard-risk-register':
      case 'dashboard-meeting-room':
      case 'dashboard-budget-monitoring':
      case 'dashboard-warning-list':
        return (
          <DashboardModule
            subMenu={activeMenu === 'dashboard-warning-list' ? 'dashboard' : (activeMenu as DashboardSubMenuId)}
            data={dashboardData}
            loading={dashboardLoading}
            token={token}
            userId={user.id}
            roleCode={user.roleCode}
            permissions={permissions}
            divisionScope={user.divisionScope}
            subDivisionScope={user.subDivisionScope}
            userName={user.name}
            dashboardAccessRules={dashboardAccessRules}
            transportShift={transportMonitorShift}
            onChangeTransportShift={setTransportMonitorShift}
            selectedChecklistVehicle={selectedChecklistVehicle}
            onSelectChecklistVehicle={setSelectedChecklistVehicle}
            onNavigate={handleSelectMenu}
            onBack={handleNavigateBack}
            onOpenPdfSettings={() => handleOpenPdfSettings()}
            onOpenPublicMeetingBooking={(roomId) => {
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                url.searchParams.set('room', roomId);
                url.searchParams.set('publicBooking', '1');
                window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
              }
              setPublicMeetingTarget({ roomParam: roomId });
            }}
            onRefreshDashboard={async (nextMeetingDate?: string) => {
              const targetDate = nextMeetingDate ?? meetingDate;
              if (nextMeetingDate) setMeetingDate(nextMeetingDate);
              await loadDashboard(token, dateFrom, dateTo, targetDate);
            }}
          />
        );
      case 'mortuary':
      case 'mortuary-history':
        return (
          activeMenu === 'mortuary-history'
            ? checkGranularAccess('mortuary-history', 'mortuary')
            : checkAccess('mortuary')
        ) ? (
          <MortuaryModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            sectionMode={activeMenu === 'mortuary-history' ? 'history' : 'form'}
            onNavigate={handleSelectMenu}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'assets':
        return checkAccess('assets') ? (
          <AssetManagementModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            departments={departments}
            locations={locations}
            assetCategories={assetCategories}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'linen':
        return checkAccess('division-ops') ? (
          <LinenModule userName={user.name} />
        ) : (
          <AccessDenied />
        );
      case 'parking-cards':
      case 'parking-cards-registrasi':
      case 'parking-cards-realisasi':
      case 'parking-cards-audit':
        return checkAccess('parking-cards') ? (
          <CardsModule
            kind="parking"
            section={activeMenu === 'parking-cards-realisasi' ? 'realisasi' : activeMenu === 'parking-cards-audit' ? 'audit' : 'registrasi'}
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            departments={departments}
            masterItems={masterItems}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'access-cards':
      case 'access-cards-registrasi':
      case 'access-cards-audit':
        return checkAccess('access-cards') ? (
          <CardsModule
            kind="access"
            section={activeMenu === 'access-cards-audit' ? 'audit' : 'registrasi'}
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            departments={departments}
            masterItems={masterItems}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'fleet':
      case 'fleet-usage':
      case 'fleet-log':
      case 'fleet-findings':
      case 'fleet-manpower':
        return (
          activeMenu === 'fleet-usage'
            ? checkGranularAccess('fleet-usage', 'fleet')
            : activeMenu === 'fleet-log'
              ? checkGranularAccess('fleet-log', 'fleet')
              : activeMenu === 'fleet-findings'
                ? checkGranularAccess('fleet-findings', 'fleet')
                : checkAccess('fleet')
        ) ? (
          <FleetManagementModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            departments={departments}
            fleetDailyStatus={dashboardData?.operationalChecklistMonitor?.fleetDailyStatus}
            fleetFindings={dashboardData?.operationalChecklistMonitor?.fleetFindings}
            selectedShift={transportMonitorShift}
            onSelectShift={setTransportMonitorShift}
            sectionMode={
              activeMenu === 'fleet-usage'
                ? 'usage'
                : activeMenu === 'fleet-log'
                  ? 'log'
                  : activeMenu === 'fleet-findings'
                    ? 'findings'
                    : activeMenu === 'fleet-manpower'
                      ? 'manpower'
                      : 'checklist'
            }
            onSelectVehicle={handleOpenVehicleChecklist}
            onNavigate={handleSelectMenu}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'parking-revenue':
      case 'parking-revenue-member':
      case 'parking-revenue-bulanan':
        return checkAccess('parking-revenue') ? (
          <ParkingRevenueModule
            section={activeMenu === 'parking-revenue-member' ? 'member' : 'bulanan'}
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            masterItems={masterItems}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'vehicle-maintenance':
        return checkAccess('vehicle-maintenance') ? (
          <VehicleMaintenanceModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            masterItems={masterItems}
            onNavigate={handleSelectMenu}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'vehicle-tax':
      case 'driver-sim':
        return checkGranularAccess('vehicle-tax', 'perizinan') || checkGranularAccess('driver-sim', 'perizinan') ? (
          <VehicleTaxModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            masterItems={masterItems}
            initialTab={activeMenu === 'driver-sim' ? 'sim' : undefined}
            onNavigate={handleSelectMenu}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'audit-parking':
      case 'audit-registration':
      case 'audit-cashier':
        return checkAccess('audits') ? (
          <AuditCenterModule
            auditType={
              activeMenu === 'audit-parking'
                ? 'Parking Audit'
                : activeMenu === 'audit-registration'
                ? 'Registration Audit'
                : 'Cashier Audit'
            }
            onSwitchAuditType={(t) =>
              handleSelectMenu(
                t === 'Parking Audit'
                  ? 'audit-parking'
                  : t === 'Registration Audit'
                  ? 'audit-registration'
                  : 'audit-cashier',
              )
            }
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'sla':
      case 'inspection-daily':
      case 'inspection-weekly':
      case 'inspection-monthly':
        return (
          <SlaInspectionModule
            mode={
              activeMenu === 'sla'
                ? 'sla'
                : activeMenu === 'inspection-daily'
                ? 'Daily'
                : activeMenu === 'inspection-monthly'
                ? 'Monthly'
                : 'Weekly'
            }
            onSwitchMode={(m) =>
              handleSelectMenu(
                m === 'sla'
                  ? 'sla'
                  : m === 'Daily'
                  ? 'inspection-daily'
                  : m === 'Monthly'
                  ? 'inspection-monthly'
                  : 'inspection-weekly',
              )
            }
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            divisionScope={user.divisionScope}
            departments={departments}
            masterItems={masterItems}
            onOpenPdfSettings={handleOpenPdfSettings}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        );
      case 'reports':
        return checkAccess('reports') ? (
          <ReportCenterModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
          />
        ) : (
          <AccessDenied />
        );
      case 'master-data':
        return checkAccess('master-data') ? (
          <MasterDataModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            departments={departments}
            locations={locations}
            assetCategories={assetCategories}
            masterItems={masterItems}
            onRefreshMasterData={() => loadMasterData(token)}
            onNavigateFleet={handleSelectMenu}
          />
        ) : (
          <AccessDenied />
        );
      case 'users':
        return checkAccess('users') ? (
          <UserManagementModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            departments={departments}
          />
        ) : (
          <AccessDenied />
        );
      case 'settings':
        return checkAccess('settings') ? (
          <SettingsModule
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
          />
        ) : (
          <AccessDenied />
        );
      case 'dashboard-access':
        return user.roleCode === 'SUPER_ADMIN' ? (
          <DashboardAccessSettingsModule
            token={token}
            roleCode={user.roleCode}
            onRulesUpdated={(nextRules) => {
              setDashboardAccessRules(nextRules);
              loadDashboard(token, dateFrom, dateTo, meetingDate);
            }}
          />
        ) : (
          <AccessDenied />
        );
      case 'database-worksheet':
        return user.roleCode === 'SUPER_ADMIN' ? (
          <DatabaseWorksheetModule
            token={token}
            roleCode={user.roleCode}
            userName={user.name}
            onOpenDatabaseSheets={() => setSheetsModalOpen(true)}
          />
        ) : (
          <AccessDenied />
        );
      case 'benefit-pasien':
      case 'benefit-pasien-parkir-rwi':
      case 'benefit-pasien-parkir-pulang':
        return <BenefitPasienModule section={activeMenu === 'benefit-pasien-parkir-pulang' ? 'pulang' : 'rwi'} />;
      case 'div-hygiene-kendaraan':
      case 'div-hygiene-periodik':
      case 'div-hygiene-coating':
      case 'div-hygiene-logistik':
      case 'div-hygiene-sabun':
      case 'div-hygiene-tisu':
      case 'div-hygiene-probin':
      case 'div-hygiene-promat':
      case 'div-hygiene-b3':
      case 'div-hygiene-pest':
      case 'div-hygiene-audit':
        return checkGranularAccess('hygiene', 'division-ops') ? (
          <HygieneModule
            menuId={activeMenu}
            onSelectMenu={handleSelectMenu}
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'div-security-cctv':
        return checkGranularAccess('security', 'division-ops') ? (
          <SecurityCctvModule
            onSelectMenu={handleSelectMenu}
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'div-security-sla':
        return checkGranularAccess('security', 'division-ops') ? (
          <SecuritySlaModule
            onSelectMenu={handleSelectMenu}
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
          />
        ) : (
          <AccessDenied />
        );
      case 'div-security-patrol':
      case 'div-security-visitor':
      case 'div-security-pos':
      case 'div-cleaning-sweeping':
      case 'div-hygiene-kulkas':
      case 'div-hygiene-sputum':
      case 'div-hygiene-dispenser':
      case 'div-driver-ambulance':
      case 'div-perizinan-track':
      case 'div-perizinan-alarm':
      case 'div-perizinan-sla':
      case 'div-budget-mon':
      case 'div-budget-rab':
      case 'div-budget-verif': {
        const safeMenuId = activeMenu;
        const hasRouteAccess =
          safeMenuId === 'div-perizinan-track' || safeMenuId === 'div-perizinan-sla'
            ? checkGranularAccess('perizinan-outsource', 'perizinan')
            : safeMenuId === 'div-perizinan-alarm'
              ? checkGranularAccess('perizinan-tenant', 'perizinan')
              : safeMenuId.startsWith('div-budget')
            ? checkAccess('budget')
            : safeMenuId.startsWith('div-security')
              ? checkGranularAccess('security', 'division-ops')
              : safeMenuId.startsWith('div-cleaning') ||
                  safeMenuId === 'div-hygiene-kulkas' ||
                  safeMenuId === 'div-hygiene-sputum' ||
                  safeMenuId === 'div-hygiene-dispenser'
                ? checkGranularAccess('cleaning', 'division-ops')
                : safeMenuId.startsWith('div-driver')
                  ? checkGranularAccess('fleet', 'division-ops')
                  : checkAccess('division-ops');
        return hasRouteAccess ? (
          <DivisionOperationsModule
            menuId={safeMenuId}
            onSelectMenu={handleSelectMenu}
            token={token}
            roleCode={user.roleCode}
            permissions={permissions}
            userName={user.name}
            onOpenPdfSettings={handleOpenPdfSettings}
            onChecklistChanged={() => loadDashboard(token, dateFrom, dateTo, meetingDate)}
            departments={departments}
            masterItems={masterItems}
          />
        ) : (
          <AccessDenied />
        );
      }
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen flex glass-canvas text-slate-900 dark:text-slate-100">
      <ErpSidebar
        activeMenu={activeMenu}
        onSelectMenu={handleSelectMenu}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        user={user}
        userId={user.id}
        roleCode={user.roleCode}
        permissions={permissions}
        divisionScope={user.divisionScope}
        subDivisionScope={user.subDivisionScope}
        dashboardAccessRules={dashboardAccessRules}
        onOpenPortalFmsga={handleOpenPortalFmsga}
        onOpenPdfSettings={() => handleOpenPdfSettings()}
        onOpenDatabaseSheets={
          user.roleCode === 'SUPER_ADMIN' ? () => setSheetsModalOpen(true) : undefined
        }
        onUpdateOfficerName={handleUpdateOfficerName}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <ErpTopBar
          activeMenu={activeMenu}
          breadcrumb={BREADCRUMBS[activeMenu] ?? 'Dashboard'}
          notifications={dashboardData?.notifications ?? []}
          datePreset={datePreset}
          dateFrom={dateFrom}
          dateTo={dateTo}
          onChangeDatePreset={handleChangeDatePreset}
          onChangeCustomDates={handleChangeCustomDates}
          onNavigateMenu={handleSelectMenu}
          onOpenGaAi={() => setGaAiOpen(true)}
          onOpenPdfSettings={() => handleOpenPdfSettings()}
          showDatabaseSheets={user.roleCode === 'SUPER_ADMIN'}
          onOpenDatabaseSheets={() => setSheetsModalOpen(true)}
          isDark={isDark}
          onToggleTheme={() => setIsDark((d) => !d)}
          onOpenMobileMenu={() => setMobileOpen(true)}
        />

        <main
          id="erp-main-scroll"
          className="flex-1 w-full max-w-full p-2.5 sm:p-4 lg:p-6 overflow-x-clip space-y-3.5 sm:space-y-4"
        >
          {renderGlobalBanners(false)}
          {recoveryKeyBanner && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-amber-950 dark:text-amber-100 space-y-0.5">
                <p className="font-bold">
                  Simpan Kode Pemulihan Darurat Super Admin Anda
                </p>
                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                  Gunakan kode ini pada menu &ldquo;Lupa Akun Super Admin?&rdquo; di halaman login jika suatu saat Anda lupa Nama Pengguna atau Pin Super Admin.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  data-testid="superadmin-recovery-key"
                  className="px-3.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 font-mono text-sm font-bold tracking-wider text-amber-900 dark:text-amber-200"
                >
                  {recoveryKeyBanner}
                </span>
                <button
                  type="button"
                  onClick={() => setRecoveryKeyBanner(null)}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-300 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Sudah Disimpan
                </button>
              </div>
            </div>
          )}
          {(() => {
            const parkingTabs: Array<{ id: ErpMenuId; label: string; visible: boolean; activeFor: ErpMenuId[]; row?: number }> = [
              { id: 'parking-cards-registrasi', label: 'Member Parkir Pasien', visible: checkAccess('parking-cards'), activeFor: ['parking-cards', 'parking-cards-registrasi', 'parking-cards-realisasi', 'parking-cards-audit'] },
              { id: 'parking-revenue-member', label: 'Member Parkir Karyawan', visible: checkAccess('parking-revenue'), activeFor: ['parking-revenue', 'parking-revenue-member', 'parking-revenue-bulanan'] },
              ...(activeMenu.startsWith('parking-cards')
                ? [
                    { id: 'parking-cards-registrasi' as ErpMenuId, label: 'Registrasi Kartu', visible: true, row: 2, activeFor: ['parking-cards', 'parking-cards-registrasi'] as ErpMenuId[] },
                    { id: 'parking-cards-realisasi' as ErpMenuId, label: 'Realisasi Kartu', visible: true, row: 2, activeFor: ['parking-cards-realisasi'] as ErpMenuId[] },
                    { id: 'parking-cards-audit' as ErpMenuId, label: 'Audit Kartu', visible: true, row: 2, activeFor: ['parking-cards-audit'] as ErpMenuId[] },
                  ]
                : activeMenu.startsWith('parking-revenue')
                  ? [
                      { id: 'parking-revenue-member' as ErpMenuId, label: 'Registrasi Kartu', visible: true, row: 2, activeFor: ['parking-revenue-member'] as ErpMenuId[] },
                      { id: 'parking-revenue-bulanan' as ErpMenuId, label: 'Rekap Bulanan', visible: true, row: 2, activeFor: ['parking-revenue', 'parking-revenue-bulanan'] as ErpMenuId[] },
                    ]
                  : []),
            ];
            const securityAccessTabs: Array<{ id: ErpMenuId; label: string; visible: boolean; activeFor: ErpMenuId[]; row?: number }> = [
              { id: 'access-cards-registrasi', label: 'Kartu Akses', visible: checkAccess('access-cards'), activeFor: ['access-cards', 'access-cards-registrasi', 'access-cards-audit'] },
              { id: 'access-cards-registrasi', label: 'Registrasi Kartu', visible: checkAccess('access-cards'), row: 2, activeFor: ['access-cards', 'access-cards-registrasi'] },
              { id: 'access-cards-audit', label: 'Audit Kartu', visible: checkAccess('access-cards'), row: 2, activeFor: ['access-cards-audit'] },
            ];
            const mortuaryTabs: Array<{ id: ErpMenuId; label: string; visible: boolean; activeFor: ErpMenuId[] }> = [
              {
                id: 'mortuary',
                label: 'Form Logbook & Informasi Petugas',
                visible: checkAccess('mortuary'),
                activeFor: ['mortuary'],
              },
              {
                id: 'mortuary-history',
                label: 'Riwayat Pencatatan Mortuary',
                visible: checkGranularAccess('mortuary-history', 'mortuary'),
                activeFor: ['mortuary-history'],
              },
            ];
            const driverTabs: Array<{ id: ErpMenuId; label: string; visible: boolean; activeFor: ErpMenuId[] }> = [
              {
                id: 'fleet',
                label: 'Ceklist Kendaraan Operasional',
                visible: checkAccess('fleet'),
                activeFor: ['fleet'],
              },
              {
                id: 'vehicle-maintenance',
                label: 'Perawatan Kendaraan',
                visible: checkAccess('vehicle-maintenance'),
                activeFor: ['vehicle-maintenance'],
              },
              {
                id: 'fleet-usage',
                label: 'Rekap Pemakaian Kendaraan',
                visible: checkGranularAccess('fleet-usage', 'fleet'),
                activeFor: ['fleet-usage'],
              },
              {
                id: 'fleet-log',
                label: 'Log Kendaraan',
                visible: checkGranularAccess('fleet-log', 'fleet'),
                activeFor: ['fleet-log'],
              },
              {
                id: 'fleet-findings',
                label: 'Temuan',
                visible: checkGranularAccess('fleet-findings', 'fleet'),
                activeFor: ['fleet-findings'],
              },
              {
                id: 'fleet-manpower',
                label: 'Manpower',
                visible: checkGranularAccess('fleet-manpower', 'fleet'),
                activeFor: ['fleet-manpower'],
              },
            ];
            const perizinanTabs: Array<{ id: ErpMenuId; label: string; visible: boolean; activeFor: ErpMenuId[] }> = [
              {
                id: 'vehicle-tax',
                label: 'Perizinan Kendaraan',
                visible: checkGranularAccess('vehicle-tax', 'perizinan') || checkGranularAccess('driver-sim', 'perizinan'),
                activeFor: ['vehicle-tax', 'driver-sim'],
              },
              {
                id: 'div-perizinan-track',
                label: 'Perizinan Outsource',
                visible: checkGranularAccess('perizinan-outsource', 'perizinan'),
                activeFor: ['div-perizinan-track', 'div-perizinan-sla'],
              },
              {
                id: 'div-perizinan-alarm',
                label: 'Perizinan Tenant',
                visible: checkGranularAccess('perizinan-tenant', 'perizinan'),
                activeFor: ['div-perizinan-alarm'],
              },
            ];
            const benefitTabs: Array<{ id: ErpMenuId; label: string; visible: boolean; activeFor: ErpMenuId[]; row?: number }> = [
              { id: 'benefit-pasien-parkir-rwi', label: 'Form Pasien RWI', visible: true, activeFor: ['benefit-pasien', 'benefit-pasien-parkir-rwi'] },
              { id: 'benefit-pasien-parkir-pulang', label: 'Form Pasien Pulang', visible: true, activeFor: ['benefit-pasien-parkir-pulang'] },
            ];
            const settingsTabs: Array<{ id: ErpMenuId; label: string; visible: boolean; activeFor: ErpMenuId[] }> = [
              { id: 'users', label: 'User Management', visible: checkAccess('users'), activeFor: ['users'] },
              {
                id: 'database-worksheet',
                label: 'Database',
                visible: user.roleCode === 'SUPER_ADMIN',
                activeFor: ['database-worksheet'],
              },
            ];

            const activeHubTabs = benefitTabs.some((t) => t.activeFor.includes(activeMenu))
              ? benefitTabs.filter((t) => t.visible)
              : mortuaryTabs.some((t) => t.activeFor.includes(activeMenu))
              ? mortuaryTabs.filter((t) => t.visible)
              : securityAccessTabs.some((t) => t.activeFor.includes(activeMenu))
              ? securityAccessTabs.filter((t) => t.visible)
              : parkingTabs.some((t) => t.activeFor.includes(activeMenu))
              ? parkingTabs.filter((t) => t.visible)
              : perizinanTabs.some((t) => t.activeFor.includes(activeMenu))
              ? perizinanTabs.filter((t) => t.visible)
              : driverTabs.some((t) => t.activeFor.includes(activeMenu))
              ? driverTabs.filter((t) => t.visible)
              : settingsTabs.some((t) => t.activeFor.includes(activeMenu))
              ? settingsTabs.filter((t) => t.visible)
              : null;

            if (!activeHubTabs || activeHubTabs.length === 0) return null;

            const hubRows = [1, 2]
              .map((row) => activeHubTabs.filter((t) => ((t as { row?: number }).row ?? 1) === row))
              .filter((rowTabs) => rowTabs.length > 0);
            return (
              <div className="space-y-2">
                {hubRows.map((rowTabs, rowIdx) => (
              <div key={rowIdx} className="max-w-full overflow-x-auto no-scrollbar pb-0.5">
                <div className="inline-flex flex-nowrap items-center gap-1 glass-sunken p-1 sm:p-1.5 rounded-full w-fit min-w-max">
                  {rowTabs.map((tab) => {
                    const isActive = tab.activeFor.includes(activeMenu);
                    return (
                      <button
                        key={`${tab.id}-${tab.label}`}
                        type="button"
                        onClick={() => handleSelectMenu(tab.id)}
                        className={`px-2.5 sm:px-3 lg:px-3.5 py-1.5 rounded-full text-[11px] sm:text-[11.5px] lg:text-xs font-bold whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                          isActive
                            ? 'glass-pill-active text-white'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-white/60 dark:hover:bg-white/10'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
                ))}
              </div>
            );
          })()}
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeMenu}-${syncRefreshKey}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-4"
            >
              <Suspense fallback={<div className="p-6 text-xs text-slate-500">Memuat...</div>}>{renderActiveModule()}</Suspense>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Global Modal: Pengaturan PDF & Tanda Tangan Digital */}
      <PdfSignatureSettingsModal
        open={pdfSettingsOpen}
        onClose={() => setPdfSettingsOpen(false)}
        activeDivisionTitle={pdfSettingsDefaultTitle}
        activeOfficerName={user.name}
      />

      {/* Global Modal: Pengaturan Admin & Database Google Sheets (Khusus Admin GA 6666) */}
      {user.roleCode === 'SUPER_ADMIN' && (
        <GoogleSheetsSyncModal
          open={sheetsModalOpen}
          onClose={() => setSheetsModalOpen(false)}
          onDataSynced={handleDataSynced}
        />
      )}

      {/* Global Modal: Asisten Operasional GA AI */}
      <GaAiAssistantModal
        open={gaAiOpen}
        onClose={() => setGaAiOpen(false)}
        userName={user.name}
        contextSummary={(() => {
          const lines: string[] = [
            `Menu aktif: ${BREADCRUMBS[activeMenu] ?? 'Dashboard'}`,
            `Pengguna: ${user.name} (${user.roleName || user.roleCode})`,
          ];
          const notifs = dashboardData?.notifications ?? [];
          lines.push(`Total notifikasi/pengingat aktif: ${notifs.length}`);
          if (notifs.length > 0) {
            lines.push(
              `Pengingat teratas:\n${notifs
                .slice(0, 8)
                .map((n) => `- [${n.severity}] ${n.title}: ${n.subtitle} (${n.dueDate})`)
                .join('\n')}`,
            );
          }
          const fleetAlerts = dashboardData?.operationalChecklistMonitor?.fleetAlerts ?? [];
          if (fleetAlerts.length > 0) {
            lines.push(
              `Rapor Kendaraan (${fleetAlerts.length} item):\n${fleetAlerts
                .slice(0, 8)
                .map((a) => `- ${a.kind}: ${a.vehicleName} ${a.plateNumber} (${a.tier}, ${a.dueDate}, sisa ${a.daysRemaining} hari)`)
                .join('\n')}`,
            );
          }
          return lines.join('\n');
        })()}
      />
    </div>
  );
}

function AccessDenied() {
  return (
    <div className="liquid-glass rounded-[32px] p-8 text-center space-y-2">
      <div className="text-base font-extrabold text-rose-600">Akses Modul Dibatasi</div>
      <p className="text-xs text-slate-600 dark:text-slate-300">
        Role akun Anda tidak memiliki izin melihat modul ini. Gunakan PIN sesuai bagian Anda atau hubungi Admin General Affair.
      </p>
    </div>
  );
}
