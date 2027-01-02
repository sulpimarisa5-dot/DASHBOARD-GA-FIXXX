import {
  ROLE_MATRIX_ALL_KEYS,
  type AccessCardRecord,
  type ActivityLogRecord,
  type AppSettings,
  type AssetCategoryRecord,
  type AssetMaintenanceRecord,
  type AssetRecord,
  type AssetTransferRecord,
  type AuditRecord,
  type CardHistoryRecord,
  type DashboardAccessRules,
  type DashboardFleetDailyUnitStatus,
  type DashboardNotification,
  type DashboardWarningItem,
  type DepartmentRecord,
  type DivisionOpsRecord,
  type DriverSimRecord,
  type ErpDashboardSummary,
  type ErpMenuId,
  type ErpRole,
  type ErpRoleCode,
  type ErpUser,
  type FacilityTourRecord,
  type FleetComplianceAlertItem,
  type FleetFindingItem,
  type FleetOperationalLogRecord,
  type GaBudgetRecord,
  type GaLicenseRecord,
  type GoogleAccountRequestRecord,
  type HygieneDispenserItemRecord,
  type HygieneLogisticsRecord,
  type HygieneMonthlyCleaningRecord,
  type HygieneRefillLogRecord,
  type InspectionRecord,
  type LinenCleanroomChecklistRecord,
  type LinenFindingRecord,
  type LinenSlaEvaluationRecord,
  type LinenStockCardRecord,
  type LinenVendorChecklistRecord,
  type LocationRecord,
  type MasterItemRecord,
  type MeetingRoomBookingItem,
  type MonthlyRiskRecord,
  type MonthlyWorkProgramRecord,
  type MortuaryApdChecklistRecord,
  type MortuaryApdFindingItem,
  type MortuaryRecord,
  type OperationalChecklistMonitorRecord,
  type OperasionalKendaraanNotificationItem,
  type ParkingCardRecord,
  type ParkingTransactionRecord,
  type PinRoleProfileKey,
  type ReportHistoryRecord,
  type RolePermissionEntry,
  type SecurityCctvComplianceRecord,
  type SecurityCctvOpeningRecord,
  type SecuritySlaEvaluationRecord,
  type SecurityPatrolLogRecord,
  type SimRenewalAlertItem,
  type SlaRecord,
  type VehicleCardUsageRecord,
  type VehicleHygieneCategory,
  type VehicleHygieneLogRecord,
  type VehicleMaintenanceRecord,
  type VehicleRecord,
  type VehicleTaxRecord,
  type VehicleUsageRecord,
  type VehicleWashScheduleRecord,
} from '../types/erp';
import type { PublicPortalSummary } from '../types/ga';
import {
  calculateAuditSummary,
  deriveSlaStatus,
  diffDaysFromDate,
  filterActiveFacilityTours,
  filterActiveWorkPrograms,
  getCurrentTransportationShift,
  getOperationalDateIso,
  getDefaultDashboardAccessRules,
  getDefaultPermissionForRoleModule,
  getLocalIsoDate,
  getMonthTurnoverInfo,
  getMortuaryMissingFields,
  getServiceDateAlertWindowDays,
  getServiceOdometerAlertThresholdKm,
  getServiceOdometerIntervalKm,
  getTransportationShiftPhase,
  isMaintenanceCompletedStatus,
  isMaintenanceDueActiveStatus,
  isMeetingRoomUsedForDate,
  syncDerivedModulePermissions,
  TRANSPORTATION_SHIFT_WINDOWS,
} from './erpLogic';
import {
  ASSET_CLEAR_CUTOFF_MS,
  collectRichByPath,
  DATA_CLEAR_CUTOFF_MS,
  getRemoteRecordArrivalMs,
  hasEverHadUsersFlag,
  isPreClearRecord,
  loadStrippedRecordKeys,
  markEverHadUsers,
  notifyLocalDbSaved,
  recordOwnTimestampMs,
  recordSyncFailure,
  registerLocalDbAdapter,
  saveStrippedRecordKeys,
} from './realtimeSync';

// Slice master/config: tidak dikosongkan pengosongan 30 Des 2026 dan
// penghapusannya tidak dihidupkan lagi oleh union save tab basi.
const CONFIG_SLICE_KEYS = new Set([
  'users', 'roles', 'departments', 'locations', 'assetCategories',
  'masterItems', 'meetingRooms', 'rolePermissions',
]);
const MASTER_SLICE_KEYS = new Set([...CONFIG_SLICE_KEYS, 'vehicles']);
const ASSET_SLICE_KEYS = new Set(['assets', 'assetTransfers', 'assetMaintenance', 'assetAudits']);
const SEED_USER_IDS = new Set(['usr-admin-ga', 'usr-security', 'usr-linen', 'usr-cleaning', 'usr-all-input']);
const SEED_USER_NAMES: Record<string, string> = {
  'usr-admin-ga': 'Admin General Affair',
  'usr-security': 'Petugas Bagian Security',
  'usr-linen': 'Petugas Bagian Linen',
  'usr-cleaning': 'Petugas Cleaning Service',
  'usr-all-input': 'User Semua Bagian',
};
/** Pengguna di luar seed persis = master pernah dikelola/diisi nyata. */
export function usersLookManaged(users: ErpUser[] | undefined): boolean {
  if (!Array.isArray(users)) return false;
  return users.some((u) => {
    if (!u || typeof u !== 'object') return false;
    if (!SEED_USER_IDS.has(u.id)) return true;
    if (u.status === 'Nonaktif') return true;
    if (SEED_USER_NAMES[u.id] && u.name !== SEED_USER_NAMES[u.id]) return true;
    const secret = String((u as unknown as Record<string, unknown>).password
      ?? (u as unknown as Record<string, unknown>).pin ?? '');
    const defaults: Record<string, string> = {
      'usr-admin-ga': '6666', 'usr-security': '1111', 'usr-linen': '2222',
      'usr-cleaning': '3333', 'usr-all-input': '0000',
    };
    return Boolean(secret && defaults[u.id] && secret !== defaults[u.id]);
  });
}
export function hasEverHadUsers(db?: LocalErpDatabase | null): boolean {
  return Boolean(
    db?.everHadUsers === true
    || hasEverHadUsersFlag()
    || usersLookManaged(db?.users),
  );
}

function cutoffForSlice(key: string): number {
  return ASSET_SLICE_KEYS.has(key) ? ASSET_CLEAR_CUTOFF_MS : DATA_CLEAR_CUTOFF_MS;
}
/** Terbukti lahir/diubah setelah pengosongan 30 Des 2026. */
function isPostCutoffRecord(key: string, rec: unknown): boolean {
  return Boolean(
    rec && typeof rec === 'object' && !Array.isArray(rec)
    && recordOwnTimestampMs(rec as Record<string, unknown>) > cutoffForSlice(key),
  );
}
function keepPostCutoffRecords<T>(key: string, arr: T[] | undefined): T[] {
  return (Array.isArray(arr) ? arr : []).filter((rec) => isPostCutoffRecord(key, rec));
}
function keepPostCutoffAttachments(
  attachments: Record<string, StoredAttachment> | undefined,
): Record<string, StoredAttachment> {
  const out: Record<string, StoredAttachment> = {};
  for (const [id, att] of Object.entries(attachments ?? {})) {
    if (isPostCutoffRecord('attachments', att)) out[id] = att;
  }
  return out;
}
/**
 * DB yang version-nya hilang/tertinggal tetapi berisi record post-cutoff
 * adalah DB terkini (mis. raw dipulihkan dari backup), bukan DB lama yang
 * harus dikosongkan migrasi v6/v9/v10.
 */
function hasPostCutoffRecords(db: LocalErpDatabase): boolean {
  for (const [key, value] of Object.entries(db as unknown as Record<string, unknown>)) {
    if (CONFIG_SLICE_KEYS.has(key)) continue;
    if (Array.isArray(value) && value.some((rec) => isPostCutoffRecord(key, rec))) return true;
  }
  return Object.values(db.attachments ?? {}).some((att) => isPostCutoffRecord('attachments', att));
}
/**
 * Buang entri null/bukan-objek dari semua slice record. Satu record null
 * tidak boleh membuat load gagal lalu jatuh ke seed kosong (refresh 0),
 * dan tidak boleh ikut ter-persist untuk meng-crash render berikutnya.
 */
function sanitizeDbRecords(db: LocalErpDatabase): void {
  const obj = db as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(obj)) {
    if (Array.isArray(value)) {
      obj[key] = value.filter((rec) => rec && typeof rec === 'object' && !Array.isArray(rec));
    }
  }
  if (db.rolePermissions && typeof db.rolePermissions === 'object') {
    for (const [roleId, entries] of Object.entries(db.rolePermissions)) {
      if (Array.isArray(entries)) {
        db.rolePermissions[roleId] = entries.filter(
          (rec) => rec && typeof rec === 'object' && !Array.isArray(rec),
        );
      }
    }
  }
  if (!db.attachments || typeof db.attachments !== 'object' || Array.isArray(db.attachments)) {
    db.attachments = {};
  } else {
    for (const [id, att] of Object.entries(db.attachments)) {
      if (!att || typeof att !== 'object' || Array.isArray(att)) delete db.attachments[id];
    }
  }
}

export const LOCAL_ERP_DB_STORAGE_KEY = 'mhkn_ga_standalone_db_v1';
const LOCAL_ERP_DB_BACKUP_KEY = 'mhkn_ga_standalone_db_backup_v1';
const LOCAL_ERP_DB_CORRUPT_KEY = 'mhkn_ga_standalone_db_corrupt_v1';
// DB lokal ada tetapi tidak terbaca: jangan timpa raw-nya dengan seed
// kosong; hanya patch remote (cloud) yang boleh menulis ulang.
let localDbLoadError = false;
function quarantineRawDb(raw: string | null): void {
  if (!raw) return;
  try {
    if (!window.localStorage.getItem(LOCAL_ERP_DB_CORRUPT_KEY) && raw.length < 2_000_000) {
      window.localStorage.setItem(LOCAL_ERP_DB_CORRUPT_KEY, raw);
    }
  } catch { /* abaikan */ }
}
function collectRichStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > 100) out.push(value);
    return out;
  }
  if (Array.isArray(value)) { value.forEach((v) => collectRichStrings(v, out)); return out; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // Lampiran menyimpan base64 polos di dataBase64, bukan data: URL.
      if (k === 'dataBase64' && typeof v === 'string' && v.length > 100) out.push(v);
      else collectRichStrings(v, out);
    }
  }
  return out;
}
function richMissing(full: unknown, slim: unknown): boolean {
  // Parsial pun terhitung: satu foto hilang walau foto lain masih ada
  // tetap harus ditandai stripped, bukan lolos karena masih ada data:.
  const slimRich = collectRichStrings(slim);
  const counts = new Map<string, number>();
  for (const r of slimRich) counts.set(r, (counts.get(r) ?? 0) + 1);
  for (const r of collectRichStrings(full)) {
    const c = counts.get(r) ?? 0;
    if (c === 0) return true;
    counts.set(r, c - 1);
  }
  return false;
}
function collectStrippedKeys(full: LocalErpDatabase, slim: LocalErpDatabase): Set<string> {
  const stripped = new Set<string>();
  for (const [key, value] of Object.entries(full as unknown as Record<string, unknown>)) {
    const slimValue = (slim as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value) && Array.isArray(slimValue)) {
      const slimById = new Map(slimValue.map((r: any) => [String(r?.id || ''), r]));
      for (const rec of value as Array<Record<string, unknown>>) {
        const id = String(rec?.id || '');
        if (id && richMissing(rec, slimById.get(id))) stripped.add(`${key}:${id}`);
      }
    } else if (key === 'attachments' && value && typeof value === 'object') {
      for (const [id, att] of Object.entries(value as Record<string, unknown>)) {
        const slimAtt = (slimValue as Record<string, unknown> | undefined)?.[id];
        if (richMissing(att, slimAtt)) stripped.add(`attachments:${id}`);
      }
    } else if (richMissing(value, slimValue)) {
      stripped.add(`slice:${key}`);
    }
  }
  return stripped;
}
const STRIPPED_RICH_META_KEY = 'mhkn_ga_stripped_rich_meta_v1';
function richHash(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${value.length}:${(h >>> 0).toString(36)}`;
}
interface StrippedRichMetaEntry { hashes: string[]; paths: Record<string, string> }
function loadStrippedRichMeta(): Record<string, StrippedRichMetaEntry> {
  const out: Record<string, StrippedRichMetaEntry> = {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STRIPPED_RICH_META_KEY) || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return out;
    for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(entry)) {
        out[key] = { hashes: entry.filter((x): x is string => typeof x === 'string'), paths: {} };
      } else if (entry && typeof entry === 'object') {
        const e = entry as { hashes?: unknown; paths?: unknown };
        out[key] = {
          hashes: Array.isArray(e.hashes) ? e.hashes.filter((x): x is string => typeof x === 'string') : [],
          paths: e.paths && typeof e.paths === 'object' ? (e.paths as Record<string, string>) : {},
        };
      }
    }
  } catch { /* abaikan */ }
  return out;
}
// Marker yang foto/TTD lengkapnya pernah terlihat di sesi ini: penghapusan
// atau penggantian di sesi yang sama adalah niat pengguna, bukan versi
// slim hasil refresh. Dibersihkan tiap load segar dari storage.
const richSeenThisSession = new Set<string>();
let lastClearedStrippedMarkers = new Set<string>();
function targetForMarkerKey(key: string, candidate: LocalErpDatabase): { found: boolean; target: unknown } {
  const dbObj = candidate as unknown as Record<string, unknown>;
  if (key.startsWith('slice:')) {
    const sliceKey = key.slice('slice:'.length);
    return sliceKey in dbObj ? { found: true, target: dbObj[sliceKey] } : { found: false, target: undefined };
  }
  const sep = key.indexOf(':');
  if (sep <= 0) return { found: false, target: undefined };
  const sliceKey = key.slice(0, sep);
  const recId = key.slice(sep + 1);
  if (sliceKey === 'attachments') {
    const target = (candidate.attachments ?? {})[recId];
    return { found: Boolean(target), target };
  }
  const arr = dbObj[sliceKey];
  if (!Array.isArray(arr)) return { found: false, target: undefined };
  const target = arr.find((r: any) => String(r?.id || '') === recId);
  return { found: Boolean(target), target };
}
function persistLocalDb(
  db: LocalErpDatabase,
  allowOverwriteCorrupt = false,
  fromRemotePatch = false,
  localIntent = false,
): boolean {
  lastClearedStrippedMarkers = new Set();
  if (localDbLoadError && !allowOverwriteCorrupt) {
    try {
      if (window.localStorage.getItem(LOCAL_ERP_DB_STORAGE_KEY)) {
        console.error('DB lokal tidak terbaca; penulisan lokal ditahan agar data lama tidak tertimpa.');
        return false;
      }
    } catch { /* lanjut */ }
    localDbLoadError = false;
  }
  try {
    const prevRaw = window.localStorage.getItem(LOCAL_ERP_DB_STORAGE_KEY);
    if (prevRaw && prevRaw.length < 2_000_000) {
      try { JSON.parse(prevRaw); window.localStorage.setItem(LOCAL_ERP_DB_BACKUP_KEY, prevRaw); } catch { quarantineRawDb(prevRaw); }
    }
  } catch { /* abaikan */ }
  const stripRichStrings = (value: any, maxLen: number, key = ''): any => {
    if (typeof value === 'string') {
      if (value.length > maxLen && (value.startsWith('data:') || key === 'dataBase64')) return '';
      return value;
    }
    if (Array.isArray(value)) return value.map((v) => stripRichStrings(v, maxLen));
    if (value && typeof value === 'object') {
      for (const k of Object.keys(value)) value[k] = stripRichStrings(value[k], maxLen, k);
    }
    return value;
  };
  const attempts: Array<() => LocalErpDatabase> = [
    () => db,
    () => { const slim = JSON.parse(JSON.stringify(db)); slim.attachments = {}; return slim; },
    () => { const slim = JSON.parse(JSON.stringify(db)); slim.attachments = {}; return stripRichStrings(slim, 200000); },
    () => { const slim = JSON.parse(JSON.stringify(db)); slim.attachments = {}; return stripRichStrings(slim, 30000); },
    () => { const slim = JSON.parse(JSON.stringify(db)); slim.attachments = {}; return stripRichStrings(slim, 0); },
  ];
  const richMeta = loadStrippedRichMeta();
  const previousMarkers = loadStrippedRecordKeys();
  const markerStillNeeded = (key: string, candidate: LocalErpDatabase, fullPersist: boolean): boolean => {
    if (key.startsWith('kv:')) return true;
    const { found, target } = targetForMarkerKey(key, candidate);
    if (!found) return false; // record terhapus: marker tidak bocor
    if (!fullPersist) return true;
    const expected = richMeta[key];
    const currentHashes = collectRichStrings(target).map(richHash);
    const currentHashSet = new Set(currentHashes);
    const currentPaths = collectRichByPath(target);
    if (expected && expected.hashes.length > 0) {
      // Semua foto/TTD lama kembali (rehidrasi): bersih.
      if (expected.hashes.every((h) => currentHashSet.has(h))) return false;
      // Setiap slot foto terisi lagi (diganti baru): bersih.
      const expectedPaths = Object.keys(expected.paths);
      if (expectedPaths.length > 0 && expectedPaths.every((path) => Boolean(currentPaths[path]))) {
        return false;
      }
      // Sesi ini pernah melihat versi lengkap lalu pengguna mengganti/
      // menghapusnya dan persist penuh berhasil (storage bebas): bersih,
      // versi baru di-upload ulang oleh pemanggil.
      if (localIntent && richSeenThisSession.has(key)) return false;
      return true;
    }
    // Marker lama tanpa meta: patch remote berfoto atau penggantian
    // lokal berfoto membersihkan; versi slim kosong tidak.
    if (currentHashes.length > 0 && (fromRemotePatch || localIntent)) return false;
    return true;
  };
  for (const makeDb of attempts) {
    const candidate = makeDb();
    const fullPersist = candidate === db;
    const stripped = fullPersist ? new Set<string>() : collectStrippedKeys(db, candidate);
    const markers = new Set<string>();
    for (const k of previousMarkers) {
      if (markerStillNeeded(k, candidate, fullPersist)) markers.add(k);
    }
    for (const k of stripped) {
      markers.add(k);
      richSeenThisSession.add(k);
      const { target } = targetForMarkerKey(k, db);
      const hashes = collectRichStrings(target).map(richHash);
      if (hashes.length > 0) richMeta[k] = { hashes, paths: collectRichByPath(target) };
    }
    for (const k of Object.keys(richMeta)) if (!markers.has(k)) delete richMeta[k];
    try { window.localStorage.setItem(STRIPPED_RICH_META_KEY, JSON.stringify(richMeta)); } catch { /* marker tetap pengaman utama */ }
    if (!saveStrippedRecordKeys(markers)) {
      try { window.localStorage.removeItem(LOCAL_ERP_DB_BACKUP_KEY); } catch { /* abaikan */ }
      if (!saveStrippedRecordKeys(markers)) continue;
    }
    const writeCandidate = (): boolean => {
      try {
        window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(candidate));
        try { window.localStorage.removeItem('mhkn_ga_local_persist_error_v1'); } catch {}
        try { window.dispatchEvent(new CustomEvent('mhkn-ga-local-persist-ok')); } catch {}
        if (allowOverwriteCorrupt) localDbLoadError = false;
        lastClearedStrippedMarkers = new Set(
          Array.from(previousMarkers).filter((k) => !markers.has(k)),
        );
        return true;
      } catch { return false; }
    };
    if (writeCandidate()) return true;
    try {
      if (window.localStorage.getItem(LOCAL_ERP_DB_BACKUP_KEY)) {
        window.localStorage.removeItem(LOCAL_ERP_DB_BACKUP_KEY);
        if (writeCandidate()) return true;
      }
    } catch { /* coba versi lebih ramping */ }
  }
  console.error('Penyimpanan lokal penuh: data hanya di memori dan antrean sync.');
  try {
    window.localStorage.setItem('mhkn_ga_local_persist_error_v1', new Date().toISOString());
    window.dispatchEvent(new CustomEvent('mhkn-ga-local-persist-error',{detail:{message:'Penyimpanan perangkat penuh: perubahan belum tersimpan lokal dan ditahan di antrean sinkronisasi.'}}));
  } catch { /* status sync tetap menampilkan antrean */ }
  return false;
}
export const ACTIVE_SESSION_STORAGE_KEY = 'mhkn_ga_active_session_v1';
export const OFFICER_NAME_STORAGE_PREFIX = 'mhkn_ga_officer_name_';
export const DATA_MUTATED_EVENT = 'mhkn-ga-data-mutated';

export interface StoredAttachment {
  id: string;
  entityType: string;
  entityId: string;
  fileName: string;
  mimeType: string;
  dataBase64: string;
  fileSize: number;
  createdAt: string;
}

export interface MeetingRoomDef {
  id: string;
  roomCode: string;
  name: string;
  floor: string;
  capacity: number;
}

export interface LocalErpDatabase {
  version: number;
  updatedAt: string;
  settings: AppSettings;
  externalWorksheetUrl: string;
  externalWorksheetName: string;
  dashboardAccessRules: DashboardAccessRules;
  /** Master pengguna pernah terisi (monotonik, tersinkron). */
  everHadUsers: boolean;
  roles: ErpRole[];
  rolePermissions: Record<string, RolePermissionEntry[]>;
  users: ErpUser[];
  departments: DepartmentRecord[];
  locations: LocationRecord[];
  assetCategories: AssetCategoryRecord[];
  masterItems: MasterItemRecord[];
  divisionOps: DivisionOpsRecord[];
  slas: SlaRecord[];
  inspections: InspectionRecord[];
  facilityTours: FacilityTourRecord[];
  operationalChecklists: OperationalChecklistMonitorRecord[];
  workPrograms: MonthlyWorkProgramRecord[];
  risks: MonthlyRiskRecord[];
  meetingRooms: MeetingRoomDef[];
  meetingBookings: Array<MeetingRoomBookingItem & { roomId: string }>;
  vehicles: VehicleRecord[];
  vehicleUsage: VehicleUsageRecord[];
  vehicleMaintenance: VehicleMaintenanceRecord[];
  vehicleTax: VehicleTaxRecord[];
  vehicleWash: VehicleWashScheduleRecord[];
  vehicleCardUsage: VehicleCardUsageRecord[];
  driverSims: DriverSimRecord[];
  securityCctvOpenings: SecurityCctvOpeningRecord[];
  securityCctvCompliance: SecurityCctvComplianceRecord[];
  securitySlaEvaluations: SecuritySlaEvaluationRecord[];
  securityPatrolLogs: SecurityPatrolLogRecord[];
  linenStockCards: LinenStockCardRecord[];
  linenCleanroomChecklists: LinenCleanroomChecklistRecord[];
  linenVendorChecklists: LinenVendorChecklistRecord[];
  linenFindings: LinenFindingRecord[];
  linenSlaEvaluations: LinenSlaEvaluationRecord[];
  fleetOperationalLogs: FleetOperationalLogRecord[];
  vehicleHygieneLogs: VehicleHygieneLogRecord[];
  mortuary: MortuaryRecord[];
  mortuaryApdChecklists: MortuaryApdChecklistRecord[];
  assets: AssetRecord[];
  assetTransfers: AssetTransferRecord[];
  assetMaintenance: AssetMaintenanceRecord[];
  parkingCards: ParkingCardRecord[];
  accessCards: AccessCardRecord[];
  cardHistory: CardHistoryRecord[];
  parkingTransactions: ParkingTransactionRecord[];
  audits: AuditRecord[];
  licenses: GaLicenseRecord[];
  budgets: GaBudgetRecord[];
  hygieneMonthlyLogs: HygieneMonthlyCleaningRecord[];
  hygieneLogistics: HygieneLogisticsRecord[];
  hygieneItems: HygieneDispenserItemRecord[];
  hygieneRefillLogs: HygieneRefillLogRecord[];
  attachments: Record<string, StoredAttachment>;
  reportHistory: ReportHistoryRecord[];
  activityLogs: ActivityLogRecord[];
  googleRequests: GoogleAccountRequestRecord[];
  benefitParkirForms: Array<Record<string, string>>;
  manpowerSchedules: Array<Record<string, unknown>>;
  manpowerCerts: Array<Record<string, unknown>>;
  parkingMembers: Array<Record<string, string>>;
  parkingCardSignatures: Array<Record<string, string>>;
  assetAudits: Array<Record<string, string>>;
  accessCardAudits: Array<Record<string, string>>;
  parkingCardAudits: Array<Record<string, string>>;
}

export interface ActiveSessionPayload {
  token: string;
  user: ErpUser;
  permissions: RolePermissionEntry[];
  targetMenu?: ErpMenuId;
  savedAt: string;
}

let inMemoryDbCache: LocalErpDatabase | null = null;

export function invalidateLocalErpDbCache(): void {
  inMemoryDbCache = null;
}

export function notifyLocalDataMutated(source: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(DATA_MUTATED_EVENT, {
        detail: { source, at: Date.now() },
      }),
    );
  } catch {
    // ignore event dispatch errors
  }
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function addDaysIso(baseIso: string, deltaDays: number): string {
  const d = new Date(`${baseIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

const EXTRA_SIDEBAR_PERMISSION_KEYS = ['sla', 'security', 'cleaning', 'linen', 'hygiene'] as const;

export function buildPermissionsForRole(roleCode: ErpRoleCode): RolePermissionEntry[] {
  const allKeys = Array.from(new Set([...ROLE_MATRIX_ALL_KEYS, ...EXTRA_SIDEBAR_PERMISSION_KEYS]));
  const base = allKeys.map((k) => getDefaultPermissionForRoleModule(roleCode, k));
  return syncDerivedModulePermissions(roleCode, base);
}

export function buildScopedPermissions(
  allowedKeys: string[],
  canEdit = true,
): RolePermissionEntry[] {
  const allowSet = new Set(allowedKeys);
  const allKeys = Array.from(new Set([...ROLE_MATRIX_ALL_KEYS, ...EXTRA_SIDEBAR_PERMISSION_KEYS]));
  const entries: RolePermissionEntry[] = allKeys.map((moduleKey) => {
    const allowed = allowSet.has(moduleKey);
    return {
      moduleKey,
      canView: allowed,
      canCreate: allowed,
      canEdit: allowed && canEdit,
      canDelete: false,
      canApprove: false,
    };
  });
  return syncDerivedModulePermissions('USER', entries);
}

export function buildAllInputOnlyPermissions(): RolePermissionEntry[] {
  const superAdminOnly = new Set(['users', 'settings', 'master-data']);
  const allKeys = Array.from(
    new Set([...ROLE_MATRIX_ALL_KEYS, ...EXTRA_SIDEBAR_PERMISSION_KEYS, 'fleet-findings']),
  );
  const entries: RolePermissionEntry[] = allKeys.map((moduleKey) => {
    const allowed = !superAdminOnly.has(moduleKey);
    return {
      moduleKey,
      canView: allowed,
      canCreate: allowed,
      canEdit: false,
      canDelete: false,
      canApprove: false,
    };
  });
  return syncDerivedModulePermissions('USER', entries);
}

export function createSeedLocalErpDatabase(): LocalErpDatabase {
  const today = getLocalIsoDate();
  const monthPeriod = today.slice(0, 7);
  const nowIso = new Date().toISOString();

  const roles: ErpRole[] = [
    { id: 'role-super-admin', code: 'SUPER_ADMIN', name: 'Admin General Affair', description: 'Akses penuh seluruh 9 bagian, SLA, Inspeksi, PDF & Database Google Sheets.' },
    { id: 'role-admin', code: 'ADMIN', name: 'Koordinator GA', description: 'Pengelola operasional divisi General Affairs.' },
    { id: 'role-user', code: 'USER', name: 'Petugas Operasional Bagian', description: 'Pelaksana operasional lapangan sesuai bagian (Security, Linen, Cleaning).' },
    { id: 'role-viewer', code: 'VIEWER', name: 'Auditor / Viewer', description: 'Akses baca laporan operasional.' },
  ];

  const rolePermissions: Record<string, RolePermissionEntry[]> = {
    'role-super-admin': buildPermissionsForRole('SUPER_ADMIN'),
    'role-admin': buildPermissionsForRole('ADMIN'),
    'role-user': buildPermissionsForRole('USER'),
    'role-viewer': buildPermissionsForRole('VIEWER'),
  };

  const departments: DepartmentRecord[] = [
    { id: 'dept-ga', code: 'GA', name: 'General Affairs', headName: 'Koordinator General Affairs' },
    { id: 'dept-sec', code: 'SEC', name: 'Security', headName: 'Komandan Regu Security' },
    { id: 'dept-cs', code: 'CS', name: 'Cleaning Service', headName: 'Supervisor Cleaning Service' },
    { id: 'dept-lin', code: 'LIN', name: 'Linen & Laundry', headName: 'Koordinator Linen & Laundry' },
    { id: 'dept-drv', code: 'DRV', name: 'Driver & Transport', headName: 'Koordinator Transport' },
    { id: 'dept-hyg', code: 'HYG', name: 'Hygiene', headName: 'PJ Hygiene & Sanitasi' },
    { id: 'dept-mrt', code: 'MRT', name: 'Mortuary', headName: 'PJ Kamar Jenazah' },
    { id: 'dept-ast', code: 'AST', name: 'Aset Non Medis', headName: 'Staff Aset GA' },
  ];

  const locations: LocationRecord[] = [
    { id: 'loc-b1', code: 'B1', name: 'Basement & Area Parkir', floor: 'Basement', building: 'Gedung Utama MHKN' },
    { id: 'loc-l1', code: 'LT1', name: 'Lobby Utama & IGD', floor: 'Lantai 1', building: 'Gedung Utama MHKN' },
    { id: 'loc-l2', code: 'LT2', name: 'Poliklinik Rawat Jalan', floor: 'Lantai 2', building: 'Gedung Utama MHKN' },
    { id: 'loc-l3', code: 'LT3', name: 'Ruang Linen & Laundry', floor: 'Lantai 3', building: 'Gedung Utama MHKN' },
    { id: 'loc-l5', code: 'LT5', name: 'Rawat Inap Paviliun A', floor: 'Lantai 5', building: 'Gedung Utama MHKN' },
    { id: 'loc-l8', code: 'LT8', name: 'Kantor Manajemen & Meeting Room', floor: 'Lantai 8', building: 'Gedung Utama MHKN' },
  ];

  const assetCategories: AssetCategoryRecord[] = [
    { id: 'cat-fn', code: 'FRN', name: 'Furnitur & Sarana Ruang', description: 'Meja, kursi, rak linen, lemari.' },
    { id: 'cat-sec', code: 'SEC', name: 'Peralatan Keamanan', description: 'HT, metal detector, boom gate.' },
    { id: 'cat-cs', code: 'CS', name: 'Peralatan Kebersihan', description: 'Polisher, vacuum, janitor trolley.' },
  ];

  const masterItems: MasterItemRecord[] = [
    { id: 'mi-1', categoryType: 'sla_category', code: 'SLA-SEC', name: 'Security', description: 'Respon patroli & akses pos', isActive: true },
    { id: 'mi-2', categoryType: 'sla_category', code: 'SLA-CS', name: 'Cleaning Service', description: 'Kebersihan klinis & publik', isActive: true },
    { id: 'mi-3', categoryType: 'sla_category', code: 'SLA-LIN', name: 'Linen & Laundry', description: 'Distribusi & mutu linen', isActive: true },
    { id: 'mi-4', categoryType: 'sla_category', code: 'SLA-DRV', name: 'Driver', description: 'Respon ambulans & armada', isActive: true },
    { id: 'mi-5', categoryType: 'sla_category', code: 'SLA-HYG', name: 'Hygiene', description: 'Sanitasi, sabun, tisu, pest control', isActive: true },
    { id: 'mi-6', categoryType: 'parking_type', code: 'PRK-MBL', name: 'Mobil Umum & Pasien', description: 'Tarif standar mobil', isActive: true },
    { id: 'mi-7', categoryType: 'card_type', code: 'CRD-KRY', name: 'Kartu Parkir Karyawan', description: 'Kartu parkir karyawan MHKN', isActive: true },
    { id: 'mi-7b', categoryType: 'card_type', code: 'CRD-PSN', name: 'Kartu Parkir Pasien', description: 'Kartu parkir pasien & keluarga MHKN', isActive: true },
    { id: 'mi-8', categoryType: 'access_level', code: 'ACS-ALL', name: 'Akses Gedung Utama Lt.1-10', description: 'Kartu akses lift & koridor', isActive: true },
    { id: 'mi-9', categoryType: 'service_type', code: 'SRV-BER', name: 'Servis Berkala 10.000 KM', description: 'Ganti oli, filter, rem', isActive: true },
    { id: 'mi-10', categoryType: 'tax_type', code: 'TAX-STNK', name: 'Pajak Tahunan STNK', description: 'Pengesahan STNK tahunan', isActive: true },
  ];

  const users: ErpUser[] = [
    {
      id: 'usr-admin-ga',
      name: 'Admin General Affair',
      email: 'admin.ga@mhkn.local',
      employeeId: 'GA-6666',
      roleId: 'role-super-admin',
      roleCode: 'SUPER_ADMIN',
      roleName: 'Admin General Affair',
      departmentId: 'dept-ga',
      departmentName: 'General Affairs',
      divisionScope: 'Semua Bagian',
      subDivisionScope: 'Seluruh Sub-Bagian',
      pinProfileKey: 'admin_ga',
      pin: '6666',
      password: '6666',
      status: 'Aktif',
      createdAt: nowIso,
    },
    {
      id: 'usr-security',
      name: 'Petugas Bagian Security',
      email: 'security.ga@mhkn.local',
      employeeId: 'SEC-1111',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Bagian Security',
      departmentId: 'dept-sec',
      departmentName: 'Security',
      divisionScope: 'Security',
      subDivisionScope: 'Patroli, Visitor & Pos',
      pinProfileKey: 'security',
      pin: '1111',
      password: '1111',
      status: 'Aktif',
      createdAt: nowIso,
    },
    {
      id: 'usr-linen',
      name: 'Petugas Bagian Linen',
      email: 'linen.ga@mhkn.local',
      employeeId: 'LIN-2222',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Bagian Linen',
      departmentId: 'dept-lin',
      departmentName: 'Linen & Laundry',
      divisionScope: 'Linen & Laundry',
      subDivisionScope: 'Pemilahan, Cuci & Distribusi',
      pinProfileKey: 'linen',
      pin: '2222',
      password: '2222',
      status: 'Aktif',
      createdAt: nowIso,
    },
    {
      id: 'usr-cleaning',
      name: 'Petugas Cleaning Service',
      email: 'cleaning.ga@mhkn.local',
      employeeId: 'CS-3333',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Cleaning Service',
      departmentId: 'dept-cs',
      departmentName: 'Cleaning Service',
      divisionScope: 'Cleaning Service',
      subDivisionScope: 'Kebersihan & Sweeping',
      pinProfileKey: 'cleaning',
      pin: '3333',
      password: '3333',
      status: 'Aktif',
      createdAt: nowIso,
    },
    {
      id: 'usr-all-input',
      name: 'User Semua Bagian',
      email: 'user.ga@mhkn.local',
      employeeId: 'GA-0000',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Semua Bagian (Input Saja)',
      departmentId: 'dept-ga',
      departmentName: 'General Affairs',
      divisionScope: 'Semua Bagian',
      subDivisionScope: 'Hanya Isi Data (Tanpa Edit & Hapus)',
      pinProfileKey: 'all_input',
      pin: '0000',
      password: '0000',
      status: 'Aktif',
      createdAt: nowIso,
    },
  ];

  const vehicles: VehicleRecord[] = [
    { id: 'veh-1', vehicleCode: 'VH-001', name: 'Fortuner', plateNumber: 'B 1362 CJC', brand: 'Toyota', model: 'Fortuner VRZ', vehicleType: 'Mobil', year: 2023, driver: 'Dedi Kurniawan', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Solar Dex', currentOdometer: 28450, lastServiceOdometer: 28450, targetServiceOdometer: 38450, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'All Risk 2026', notes: 'Unit operasional direksi & manajemen' },
    { id: 'veh-3', vehicleCode: 'VH-003', name: 'Shuttle Hiace', plateNumber: 'B 7119 IE', brand: 'Toyota', model: 'Hiace Commuter', vehicleType: 'Mobil', year: 2023, driver: 'Agus Santoso', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Solar Dex', currentOdometer: 36100, lastServiceOdometer: 36100, targetServiceOdometer: 46100, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'All Risk 2026', notes: 'Shuttle pasien & staf MHKN' },
    { id: 'veh-5', vehicleCode: 'AMB-001', name: 'Ambulance Hiace', plateNumber: 'B 1794 SIX', brand: 'Hyundai', model: 'H-1 Ambulance', vehicleType: 'Ambulance', year: 2023, driver: 'Surya Pratama', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Solar Dex', currentOdometer: 22600, lastServiceOdometer: 22600, targetServiceOdometer: 32600, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'All Risk Medis', notes: 'Siaga IGD 24 jam · Tabung O2 penuh' },
    { id: 'veh-7', vehicleCode: 'MTR-001', name: 'Motor Beat', plateNumber: 'B 4368 SPT', brand: 'Honda', model: 'Beat', vehicleType: 'Motor', year: 2023, driver: 'Rizky Ramadhan', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Pertamax', currentOdometer: 14200, lastServiceOdometer: 14200, targetServiceOdometer: 16200, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'TLO 2026', notes: 'Kurir dokumen & farmasi cepat' },
    { id: 'veh-2', vehicleCode: 'VH-002', name: 'Avanza', plateNumber: 'B 2898 SRA', brand: 'Toyota', model: 'Avanza Veloz', vehicleType: 'Mobil', year: 2022, driver: 'Rahmat Hidayat', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Pertamax', currentOdometer: 41200, lastServiceOdometer: 41200, targetServiceOdometer: 51200, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'All Risk 2026', notes: 'Operasional logistik & antar dokumen' },
    { id: 'veh-4', vehicleCode: 'VH-004', name: 'Avanza', plateNumber: 'B 2683 SRB', brand: 'Toyota', model: 'Avanza G', vehicleType: 'Mobil', year: 2022, driver: 'Bambang Tri', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Pertamax', currentOdometer: 38900, lastServiceOdometer: 38900, targetServiceOdometer: 48900, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'All Risk 2026', notes: 'Operasional harian GA' },
    { id: 'veh-6', vehicleCode: 'AMB-002', name: 'Ambulance Luxio', plateNumber: 'B 1792 SIX', brand: 'Daihatsu', model: 'Luxio Ambulance', vehicleType: 'Ambulance', year: 2024, driver: 'Fajar Nugroho', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Solar Dex', currentOdometer: 15800, lastServiceOdometer: 15800, targetServiceOdometer: 25800, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'All Risk Medis', notes: 'Unit rujukan ICU & evakuasi' },
    { id: 'veh-8', vehicleCode: 'MTR-002', name: 'Motor Mio', plateNumber: 'B 4374 SKW', brand: 'Yamaha', model: 'Mio', vehicleType: 'Motor', year: 2022, driver: 'Yusuf Maulana', departmentId: 'dept-drv', departmentName: 'Driver & Transport', fuelType: 'Pertamax', currentOdometer: 19800, lastServiceOdometer: 19800, targetServiceOdometer: 21800, status: 'Available', taxDueDate: '', serviceDueDate: '', insurance: 'TLO 2026', notes: 'Operasional lapangan perizinan' },
  ];

  const divisionOps: DivisionOpsRecord[] = [
    {
      id: 'div-sec-1',
      recordCode: 'SEC-2026-001',
      division: 'security',
      subModule: 'Patroli',
      recordDate: today,
      shift: 'Pagi',
      area: 'Emergency Exit Lt.1-10 & Ruang Genset',
      title: 'Patroli Rutin Area Utilitas Vital & Pintu Darurat',
      pic: 'A. Pratama',
      metricValue: '100% Titik Aman',
      status: 'Normal',
      notes: 'Seluruh akses tangga darurat bebas hambatan, segel APAR & tekanan normal.',
      createdAt: nowIso,
    },
    {
      id: 'div-sec-2',
      recordCode: 'SEC-2026-002',
      division: 'security',
      subModule: 'Visitor',
      recordDate: today,
      shift: 'Pagi',
      area: 'Lobby Utama & Pos Vendor',
      title: 'Verifikasi Work Permit Vendor AC & Penukaran Kartu Tamu',
      pic: 'M. Ridwan',
      metricValue: '14 Tamu / 3 Vendor',
      status: 'Normal',
      notes: 'Seluruh vendor memiliki Work Permit valid dan telah menukar kartu identitas.',
      createdAt: nowIso,
    },
    {
      id: 'div-sec-3',
      recordCode: 'SEC-2026-003',
      division: 'security',
      subModule: 'Monitoring Pos & Akses Operasional',
      recordDate: today,
      shift: 'Siang',
      area: 'Pos Utama, Pos IGD & Jalur Ambulans',
      title: 'Sterilisasi Jalur Drop-Off IGD & Uji Komunikasi HT',
      pic: 'R. Wibowo',
      metricValue: '6 HT Aktif · Jalur Steril',
      status: 'Normal',
      notes: 'Jalur ambulans steril 100%, boom gate berfungsi normal (Non-CCTV).',
      createdAt: nowIso,
    },
    {
      id: 'div-cs-1',
      recordCode: 'CS-2026-001',
      division: 'cleaning',
      subModule: 'Kebersihan & Sweeping',
      recordDate: today,
      shift: 'Pagi',
      area: 'IGD, Poliklinik Lt.2 & Toilet Umum',
      title: 'Damp Mopping Disinfektan & High-Touch Surfaces',
      pic: 'Rina Kartika',
      metricValue: '98% Kepatuhan',
      status: 'Normal',
      notes: 'Gagang pintu, nurse station, handrail, dan tombol lift sudah didisinfeksi.',
      createdAt: nowIso,
    },
    {
      id: 'div-cs-2',
      recordCode: 'CS-2026-002',
      division: 'cleaning',
      subModule: 'Kebersihan & Sweeping',
      recordDate: today,
      shift: 'Siang',
      area: 'Koridor Lt.5 & TPS Sementara',
      title: 'Pengangkutan Sampah Medis & Domestik (2/3 Kapasitas)',
      pic: 'Siti Aminah',
      metricValue: '12 Kantong Terangkut',
      status: 'Selesai',
      notes: 'Pemilahan kantong kuning infeksius dan hitam domestik sesuai standar K3RS.',
      createdAt: nowIso,
    },
    {
      id: 'div-lin-1',
      recordCode: 'LIN-2026-001',
      division: 'linen',
      subModule: 'Stok Linen & Wash',
      recordDate: today,
      shift: 'Pagi',
      area: 'Laundry Sentral & Gudang Linen Bersih',
      title: 'Distribusi Linen Bersih Paviliun Rawat Inap & OK',
      pic: 'Hendra Wijaya',
      metricValue: '420 pcs Tersalurkan',
      status: 'Normal',
      notes: 'Suhu termal disinfeksi 75°C terpenuhi, rotasi FIFO berjalan baik.',
      createdAt: nowIso,
    },
    {
      id: 'div-lin-2',
      recordCode: 'LIN-2026-002',
      division: 'linen',
      subModule: 'Kerusakan Kain',
      recordDate: addDaysIso(today, -1),
      shift: 'Siang',
      area: 'Ruang Sortir Linen',
      title: 'Rekap Linen Aphkir (Noda Permanen / Robek)',
      pic: 'Hendra Wijaya',
      metricValue: '6 pcs Aphkir',
      status: 'Perlu Tindak Lanjut',
      notes: '4 sprei & 2 selimut diajukan penggantian stok bulanan.',
      createdAt: nowIso,
    },
    {
      id: 'div-drv-1',
      recordCode: 'DRV-2026-001',
      division: 'driver',
      subModule: 'SLA Ambulance',
      recordDate: today,
      shift: 'Pagi',
      area: 'IGD Mayapada Hospital Kuningan',
      title: 'Respon Dispatch Ambulans Rujukan Pasien',
      pic: 'Surya Pratama',
      metricValue: '4 Menit Respon',
      status: 'Selesai',
      notes: 'Respon di bawah target SLA 5 menit, peralatan medis dan oksigen lengkap.',
      createdAt: nowIso,
    },
    {
      id: 'div-hyg-1',
      recordCode: 'HYG-2026-001',
      division: 'hygiene',
      subModule: 'Limbah B3 & Medis',
      recordDate: today,
      shift: 'Pagi',
      area: 'TPS Limbah B3 MHKN',
      title: 'Penimbangan & Manifest Transporter Resmi Limbah B3',
      pic: 'N. Sari',
      metricValue: '84.5 kg Terangkut',
      status: 'Selesai',
      notes: 'Manifest elektronik Festronik terverifikasi lengkap.',
      createdAt: nowIso,
    },
  ];

  const slas: SlaRecord[] = [
    { id: 'sla-1', slaCode: 'SLA-2026-001', category: 'Security', departmentId: 'dept-sec', departmentName: 'Security', requestDate: addDaysIso(today, -2), targetDate: today, actualDate: today, responsiblePerson: 'A. Pratama', status: 'Tercapai', notes: '[Harian] Kepatuhan patroli 3 shift & sterilisasi jalur IGD 100%.' },
    { id: 'sla-2', slaCode: 'SLA-2026-002', category: 'Cleaning Service', departmentId: 'dept-cs', departmentName: 'Cleaning Service', requestDate: addDaysIso(today, -3), targetDate: today, actualDate: today, responsiblePerson: 'Rina Kartika', status: 'Tercapai', notes: '[Harian] Respon pembersihan tumpahan klinis < 10 menit.' },
    { id: 'sla-3', slaCode: 'SLA-2026-003', category: 'Linen & Laundry', departmentId: 'dept-lin', departmentName: 'Linen & Laundry', requestDate: addDaysIso(today, -5), targetDate: addDaysIso(today, -1), actualDate: addDaysIso(today, -1), responsiblePerson: 'Hendra Wijaya', status: 'Tercapai', notes: '[Mingguan] Ketepatan distribusi linen bersih sebelum pukul 08:30 WIB.' },
    { id: 'sla-4', slaCode: 'SLA-2026-004', category: 'Driver', departmentId: 'dept-drv', departmentName: 'Driver & Transport', requestDate: addDaysIso(today, -4), targetDate: addDaysIso(today, 2), actualDate: null, responsiblePerson: 'Dedi Kurniawan', status: 'Menunggu', notes: '[Bulanan] Evaluasi kesiapan armada ambulans & servis berkala.' },
    { id: 'sla-5', slaCode: 'SLA-2026-005', category: 'Hygiene', departmentId: 'dept-hyg', departmentName: 'Hygiene', requestDate: addDaysIso(today, -7), targetDate: addDaysIso(today, -1), actualDate: addDaysIso(today, -1), responsiblePerson: 'N. Sari', status: 'Tercapai', notes: '[Bulanan] Pest control & pengecekan isi ulang sabun/tisu seluruh lantai.' },
    { id: 'sla-6', slaCode: 'SLA-2026-006', category: 'Aset Non Medis', departmentId: 'dept-ast', departmentName: 'Aset Non Medis', requestDate: addDaysIso(today, -10), targetDate: addDaysIso(today, 5), actualDate: null, responsiblePerson: 'T. Maharani', status: 'Menunggu', notes: '[Tahunan] Stock opname aset non-medis & penempelan QR asset tag.' },
  ];

  const inspections: InspectionRecord[] = [
    {
      id: 'insp-1',
      inspectionCode: 'INSP-D-001',
      inspectionType: 'Daily',
      inspectionDate: today,
      inspector: 'Rina Kartika',
      location: 'Area Operasional Cleaning Service — Lt. 1, 2 & IGD',
      checklist: [
        { item: 'Pengepelan damp mopping disinfektan area klinis & koridor publik', passed: true },
        { item: 'Disinfeksi high-touch surfaces (gagang pintu, nurse station, lift)', passed: true },
        { item: 'Sanitasi toilet umum/pasien & pemasangan Wet Floor Sign', passed: true },
        { item: 'Pengosongan tempat sampah maksimal 2/3 kapasitas', passed: true },
      ],
      findings: 'Seluruh area klinis dan toilet umum bersih, kering, dan wangi.',
      evidenceRef: 'Checklist Harian CS',
      correctiveAction: 'Pertahankan jadwal pengecekan tiap 2 jam di jam puncak poliklinik.',
      pic: 'Rina Kartika',
      dueDate: today,
      status: 'Closed',
      score: 100,
    },
    {
      id: 'insp-2',
      inspectionCode: 'INSP-D-002',
      inspectionType: 'Daily',
      inspectionDate: today,
      inspector: 'A. Pratama',
      location: 'Area Operasional Security — Pos Utama, Pos IGD & Basement',
      checklist: [
        { item: 'Kelengkapan personel jaga Pos Utama, Pos IGD & Pos Parkir', passed: true },
        { item: 'Pemeriksaan akses Emergency Exit & jalur ambulans steril', passed: true },
        { item: 'Verifikasi log Visitor, Work Permit & pengembalian kartu akses', passed: true },
        { item: 'Uji fungsi HT komunikasi & boom gate (Non-CCTV)', passed: true },
      ],
      findings: 'Pos jaga lengkap dan komunikasi HT jernih.',
      evidenceRef: 'Log Patroli Security',
      correctiveAction: 'Lanjutkan monitoring rutin saat jam besuk sore.',
      pic: 'A. Pratama',
      dueDate: today,
      status: 'Closed',
      score: 100,
    },
    {
      id: 'insp-3',
      inspectionCode: 'INSP-W-001',
      inspectionType: 'Weekly',
      inspectionDate: addDaysIso(today, -2),
      inspector: 'Hendra Wijaya',
      location: 'Area Operasional Linen & Laundry — Gudang Linen Lt.3',
      checklist: [
        { item: 'Audit kebersihan rak, suhu & kelembapan gudang linen bersih (FIFO)', passed: true },
        { item: 'Rekapitulasi linen rusak/noda permanen & pengajuan aphkir', passed: true },
        { item: 'Pemeriksaan performa mesin cuci, dryer & setrika laundry', passed: true },
        { item: 'Evaluasi ketepatan waktu distribusi linen antar ruangan', passed: false, note: '1 troli paviliun Lt.6 terlambat 15 menit' },
      ],
      findings: 'Suhu & kelembapan gudang sesuai standar; distribusi Lt.6 perlu penyesuaian jadwal lift barang.',
      evidenceRef: 'Audit Mingguan Linen',
      correctiveAction: 'Koordinasi slot lift servis pukul 07:30 WIB.',
      pic: 'Hendra Wijaya',
      dueDate: addDaysIso(today, 3),
      status: 'Closed',
      score: 100,
    },
    {
      id: 'insp-4',
      inspectionCode: 'INSP-M-001',
      inspectionType: 'Monthly',
      inspectionDate: addDaysIso(today, -5),
      inspector: 'Admin General Affair',
      location: 'Gedung Utama Mayapada Hospital Kuningan (9 Bagian GA)',
      checklist: [
        { item: 'Rekapitulasi bulanan kepatuhan SLA lintas 9 Bagian General Affairs', passed: true },
        { item: 'Audit menyeluruh fasilitas gedung, utilitas vital & program kerja bulanan', passed: true },
        { item: 'Stock opname aset non-medis, stok linen & perlengkapan operasional', passed: true },
        { item: 'Review kepuasan unit layanan RS & rencana perbaikan bulan berikutnya', passed: true },
      ],
      findings: 'Skor kepatuhan rata-rata 9 Bagian mencapai 96,4% pada evaluasi bulanan.',
      evidenceRef: 'Laporan Evaluasi Bulanan GA',
      correctiveAction: 'Lanjutkan digitalisasi checklist & sinkronisasi Google Sheets.',
      pic: 'Koordinator GA',
      dueDate: addDaysIso(today, 10),
      status: 'Closed',
      score: 100,
    },
  ];

  const facilityTours: FacilityTourRecord[] = [];

  const operationalChecklists: OperationalChecklistMonitorRecord[] = [
    {
      id: 'oc-1',
      checklistCode: 'CHK-H-001',
      cadence: 'Harian',
      divisionScope: 'Security',
      subDivisionScope: 'Patroli',
      title: 'Patroli Keamanan & Akses Darurat 3 Shift',
      pic: 'A. Pratama',
      dueDate: today,
      completedItems: 6,
      totalItems: 6,
      completionRate: 100,
      status: 'Selesai',
      items: [
        { item: 'Pengecekan pintu darurat & tangga darurat', checked: true },
        { item: 'Pemeriksaan ruang genset & utilitas vital', checked: true },
        { item: 'Pengecekan segel APAR & kotak Hydrant', checked: true },
        { item: 'Kontrol perimeter luar & penerangan malam', checked: true },
        { item: 'Pemeriksaan keamanan area parkir basement', checked: true },
        { item: 'Penguncian ruang farmasi & arsip luar jam kerja', checked: true },
      ],
    },
    {
      id: 'oc-2',
      checklistCode: 'CHK-H-002',
      cadence: 'Harian',
      divisionScope: 'Cleaning Service',
      subDivisionScope: 'Kebersihan & Sweeping',
      title: 'Kebersihan Area Klinis, Toilet & Limbah Awal',
      pic: 'Rina Kartika',
      dueDate: today,
      completedItems: 5,
      totalItems: 5,
      completionRate: 100,
      status: 'Selesai',
      items: [
        { item: 'Damp mopping disinfektan area klinis & IGD', checked: true },
        { item: 'Disinfeksi high-touch surfaces tiap shift', checked: true },
        { item: 'Sanitasi toilet umum & pengisian sabun/tisu', checked: true },
        { item: 'Pengangkutan sampah 2/3 kapasitas ke TPS', checked: true },
        { item: 'Serah terima area tugas shift malam', checked: true },
      ],
    },
    {
      id: 'oc-3',
      checklistCode: 'CHK-H-003',
      cadence: 'Harian',
      divisionScope: 'Linen & Laundry',
      subDivisionScope: 'Stok Linen & Wash',
      title: 'Siklus Penerimaan, Pencucian & Distribusi Linen',
      pic: 'Hendra Wijaya',
      dueDate: today,
      completedItems: 3,
      totalItems: 3,
      completionRate: 100,
      status: 'Selesai',
      items: [
        { item: 'Pemilahan kantong linen infeksius & non-infeksius', checked: true },
        { item: 'Pemantauan suhu termal disinfeksi laundry', checked: true },
        { item: 'Pencatatan stok akhir & distribusi linen bersih FIFO', checked: true },
      ],
    },
  ];

  const workPrograms: MonthlyWorkProgramRecord[] = [];

  const risks: MonthlyRiskRecord[] = [];

  const meetingRooms: MeetingRoomDef[] = [
    { id: 'mr-1', roomCode: 'MR-01', name: 'ROOM MEETING MHKN', floor: 'LANTAI 9', capacity: 0 },
    { id: 'mr-2', roomCode: 'MR-02', name: 'ROOM MEETING MEDIUM BINAKARSA', floor: 'LANTAI 6', capacity: 0 },
    { id: 'mr-3', roomCode: 'MR-03', name: 'ROOM MEETING SMALL', floor: 'LANTAI 6', capacity: 0 },
    { id: 'mr-4', roomCode: 'MR-04', name: 'ROOM MEETING BIG', floor: 'LANTAI 6', capacity: 0 },
  ];

  const meetingBookings: Array<MeetingRoomBookingItem & { roomId: string }> = [];

  const licenses: GaLicenseRecord[] = [
    { id: 'lic-1', licenseCode: 'IZN-2026-001', licenseName: 'Izin Operasional Pengelolaan Parkir RS', issuer: 'Dinas Perhubungan DKI Jakarta', category: 'Outsource', issueDate: '2025-01-15', expiryDate: addDaysIso(today, 90), pic: 'Legal & GA', renewalStatus: 'Aktif', slaDays: 30, notes: 'Dokumen lengkap dan aktif.', createdAt: nowIso },
    { id: 'lic-2', licenseCode: 'IZN-2026-002', licenseName: 'Izin TPS Limbah B3 & Kontrak Transporter', issuer: 'DLH DKI Jakarta', category: 'Outsource', issueDate: '2025-03-01', expiryDate: addDaysIso(today, 25), pic: 'PJ Hygiene', renewalStatus: 'Proses Perpanjangan', slaDays: 21, notes: 'Berkas perpanjangan sudah diunggah.', createdAt: nowIso },
    { id: 'lic-3', licenseCode: 'IZN-2026-003', licenseName: 'Perizinan Operasional Tenant Kafetaria Lobby', issuer: 'Manajemen MHKN', category: 'Tenant', issueDate: '2025-06-01', expiryDate: addDaysIso(today, 120), pic: 'Admin GA', renewalStatus: 'Aktif', slaDays: 14, notes: 'Sertifikat laik hygiene berlaku.', createdAt: nowIso },
  ];

  const budgets: GaBudgetRecord[] = [];

  const assets: AssetRecord[] = [];

  const parkingCards: ParkingCardRecord[] = [];

  const accessCards: AccessCardRecord[] = [
    { id: 'ac-1', cardNumber: 'ACS-001', holderName: 'Hendra Wijaya', employeeId: 'LIN-2222', departmentId: 'dept-lin', departmentName: 'Linen & Laundry', accessLevel: 'Akses Gedung Utama Lt.1-10', accessLocation: 'Lift Servis & Gudang Linen Lt.3', registrationDate: '2025-01-15', activationDate: '2025-01-15', expirationDate: '2026-12-31', status: 'Active', responsibleStaff: 'Admin GA', notes: 'Aktif penuh' },
  ];

  const parkingTransactions: ParkingTransactionRecord[] = [
    { id: 'pt-1', txCode: 'PTX-001', txDate: today, shift: 'Pagi', cashier: 'Kasir Pos B1', parkingType: 'Mobil Umum & Pasien', transactionCount: 285, grossRevenue: 4_850_000, discount: 250_000, refund: 0, netRevenue: 4_600_000, cashPayment: 1_100_000, nonCashPayment: 3_500_000, settlementStatus: 'Settled', notes: 'Rekonsiliasi QRIS & e-Money cocok.' },
    { id: 'pt-2', txCode: 'PTX-002', txDate: addDaysIso(today, -1), shift: 'Siang', cashier: 'Kasir Pos B1', parkingType: 'Mobil Umum & Pasien', transactionCount: 312, grossRevenue: 5_240_000, discount: 180_000, refund: 20_000, netRevenue: 5_040_000, cashPayment: 1_240_000, nonCashPayment: 3_800_000, settlementStatus: 'Settled', notes: 'Normal' },
  ];

  const audits: AuditRecord[] = [
    {
      id: 'aud-1',
      auditCode: 'AUD-PRK-001',
      auditType: 'Parking Audit',
      auditDate: addDaysIso(today, -3),
      auditor: 'Admin General Affair',
      location: 'Pos Parkir B1 & Gate Utama',
      shift: 'Pagi',
      correctiveAction: 'Kalibrasi sensor palang parkir gate keluar.',
      pic: 'Koordinator Parkir',
      dueDate: addDaysIso(today, 4),
      status: 'Closed',
      closingDate: addDaysIso(today, -1),
      evidenceRef: 'BA Audit Parkir',
      checklists: [
        { id: 'ac-c1', auditId: 'aud-1', itemText: 'Kesesuaian jumlah tiket & transaksi non-tunai', checked: true, remarks: 'Cocok 100%' },
        { id: 'ac-c2', auditId: 'aud-1', itemText: 'Fungsi boom gate & mesin dispenser karcis', checked: true, remarks: 'Normal' },
      ],
      findings: [],
    },
  ];

  const vehicleMaintenance: VehicleMaintenanceRecord[] = [];

  const vehicleTax: VehicleTaxRecord[] = [];

  const mortuary: MortuaryRecord[] = [
    { id: 'mrt-1', registrationId: 'MRT-2026-001', recordDate: addDaysIso(today, -1), recordTime: '14:20', referenceNumber: 'REF-MRT-01', unit: 'Kamar Jenazah MHKN', status: 'Selesai', responsibleStaff: 'B. Santoso', notes: 'Serah terima keluarga berjalan tertib & lengkap.', attachmentId: null, completionStatus: 'Selesai', createdAt: nowIso },
  ];

  const hygieneItems: HygieneDispenserItemRecord[] = [
    { id: 'hyg-i1', categoryKey: 'sabun-sanitizer', code: 'HYG-SB-01', area: 'Lobby Utama & Poliklinik Lt.1', productType: 'Hand Sanitizer Gel 500ml', vendor: 'Calmic Indonesia', statusIsi: 'Terisi Baik', stockQty: 24, stockUnit: 'Botol', minStock: 8, lastCheckedAt: nowIso, officerName: 'N. Sari', notes: 'Sensor dispenser normal', updatedAt: nowIso },
    { id: 'hyg-i2', categoryKey: 'tisu', code: 'HYG-TS-01', area: 'Toilet Umum Lt.1 - Lt.5', productType: 'Hand Towel Tissue', vendor: 'Gudang Umum MHKN', statusIsi: 'Terisi Baik', stockQty: 42, stockUnit: 'Pack', minStock: 15, lastCheckedAt: nowIso, officerName: 'N. Sari', notes: 'Stok mencukupi', updatedAt: nowIso },
  ];

  const activityLogs: ActivityLogRecord[] = [
    { id: 'act-1', userId: 'usr-admin-ga', userName: 'Admin General Affair', userRole: 'SUPER_ADMIN', moduleKey: 'dashboard', action: 'INIT', entityType: 'system', entityId: 'seed', details: 'Database lokal DASHBOARD GA MHKN siap digunakan (100% Standalone Client-Side).', createdAt: nowIso },
  ];

  return {
    version: 10, // harus = versi migrasi terakhir; seed lama (6) memicu migrasi pengosongan v9 saat refresh
    updatedAt: nowIso,
    settings: {
      companyName: 'Mayapada Hospital Kuningan',
      divisionName: 'General Affairs Operations',
      hospitalAddress: 'Jl. H. R. Rasuna Said Kav. C-18, Karet Kuningan, Jakarta Selatan 12940',
      city: 'Jakarta Selatan',
      approvalTitle: 'Koordinator General Affairs',
      approverName: 'Koordinator General Affairs',
    },
    externalWorksheetUrl: '',
    externalWorksheetName: 'MASTER_DASHBOARD_GA_MHKN',
    dashboardAccessRules: getDefaultDashboardAccessRules(),
    everHadUsers: false,
    roles,
    rolePermissions,
    users,
    departments,
    locations,
    assetCategories,
    masterItems,
    divisionOps: [],
    slas: [],
    inspections: [],
    facilityTours: [],
    operationalChecklists: [],
    workPrograms: [],
    risks: [],
    meetingRooms,
    meetingBookings: [],
    vehicles,
    vehicleUsage: [],
    vehicleMaintenance: [],
    vehicleTax: [],
    vehicleWash: [],
    vehicleCardUsage: [],
    driverSims: [],
    securityCctvOpenings: [],
    securityCctvCompliance: [],
    securitySlaEvaluations: [],
    securityPatrolLogs: [],
    linenStockCards: [],
    linenCleanroomChecklists: [],
    linenVendorChecklists: [],
    linenFindings: [],
    linenSlaEvaluations: [],
    fleetOperationalLogs: [],
    vehicleHygieneLogs: [],
    mortuary: [],
    mortuaryApdChecklists: [],
    assets: [],
    assetTransfers: [],
    assetMaintenance: [],
    parkingCards: [],
    accessCards: [],
    cardHistory: [],
    parkingTransactions: [],
    audits: [],
    licenses: [],
    budgets: [],
    hygieneMonthlyLogs: [],
    hygieneLogistics: [],
    hygieneItems: [],
    hygieneRefillLogs: [],
    attachments: {},
    reportHistory: [],
    activityLogs: [],
    googleRequests: [],
    benefitParkirForms: [],
    manpowerSchedules: [],
    manpowerCerts: [],
    parkingMembers: [],
    parkingCardSignatures: [],
    assetAudits: [],
    accessCardAudits: [],
    parkingCardAudits: [],
  };
}

export function loadLocalErpDb(): LocalErpDatabase {
  if (inMemoryDbCache) return inMemoryDbCache;
  richSeenThisSession.clear();
  if (typeof window === 'undefined') {
    inMemoryDbCache = createSeedLocalErpDatabase();
    captureDbBaseline(inMemoryDbCache);
    return inMemoryDbCache;
  }
  try {
    let raw = window.localStorage.getItem(LOCAL_ERP_DB_STORAGE_KEY);
    const tryParseDb = (candidate: string | null): Partial<LocalErpDatabase> | null => {
      if (!candidate) return null;
      try {
        const value = JSON.parse(candidate) as unknown;
        return value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Partial<LocalErpDatabase>) : null;
      } catch { return null; }
    };
    let parsed = tryParseDb(raw);
    if (!parsed && raw) {
      // DB utama korup: karantina salinannya (jangan ditimpa seed kosong),
      // lalu pulihkan dari backup.
      quarantineRawDb(raw);
      const backupRaw = window.localStorage.getItem(LOCAL_ERP_DB_BACKUP_KEY);
      parsed = tryParseDb(backupRaw);
      if (!parsed && backupRaw) quarantineRawDb(backupRaw);
      raw = parsed ? backupRaw : null;
    }
    if (!parsed) {
      const backupRaw = window.localStorage.getItem(LOCAL_ERP_DB_BACKUP_KEY);
      parsed = tryParseDb(backupRaw);
      raw = parsed ? backupRaw : null;
    }
    if (!raw || !parsed) {
      // Ada raw tetapi tidak terbaca (dan backup gagal): tandai load-error
      // agar seed tidak menimpa raw lama; snapshot cloud akan memulihkan.
      const hadRaw = Boolean(window.localStorage.getItem(LOCAL_ERP_DB_STORAGE_KEY));
      if (hadRaw) localDbLoadError = true;
      const seeded = createSeedLocalErpDatabase();
      if (!hadRaw) {
        try { window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(seeded)); } catch {}
      }
      inMemoryDbCache = seeded;
      captureDbBaseline(seeded);
      return seeded;
    }
    const defaults = createSeedLocalErpDatabase();
    const merged: LocalErpDatabase = {
      ...defaults,
      ...parsed,
      // Settings yang sengaja dikosongkan setelah master terisi tidak
      // dihidupkan lagi oleh default seed.
      settings: parsed.settings && typeof parsed.settings === 'object'
        && Object.keys(parsed.settings).length === 0
        && (parsed.everHadUsers === true || hasEverHadUsersFlag())
        ? ({} as LocalErpDatabase['settings'])
        : { ...defaults.settings, ...(parsed.settings ?? {}) },
      everHadUsers: parsed.everHadUsers === true
        || hasEverHadUsersFlag()
        || usersLookManaged(Array.isArray(parsed.users) ? parsed.users : undefined),
      dashboardAccessRules: parsed.dashboardAccessRules ?? defaults.dashboardAccessRules,
      roles: Array.isArray(parsed.roles) ? parsed.roles : defaults.roles,
      rolePermissions: parsed.rolePermissions && typeof parsed.rolePermissions==='object' ? parsed.rolePermissions : defaults.rolePermissions,
      users: Array.isArray(parsed.users) ? parsed.users : defaults.users,
      departments: Array.isArray(parsed.departments) ? parsed.departments : defaults.departments,
      locations: Array.isArray(parsed.locations) ? parsed.locations : defaults.locations,
      assetCategories: Array.isArray(parsed.assetCategories) ? parsed.assetCategories : defaults.assetCategories,
      masterItems: Array.isArray(parsed.masterItems) ? parsed.masterItems : defaults.masterItems,
      meetingRooms: Array.isArray(parsed.meetingRooms) ? parsed.meetingRooms : defaults.meetingRooms,
      vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : defaults.vehicles,
      driverSims: Array.isArray(parsed.driverSims) ? parsed.driverSims : [],
      securityCctvOpenings: Array.isArray(parsed.securityCctvOpenings) ? parsed.securityCctvOpenings : [],
      securityCctvCompliance: Array.isArray(parsed.securityCctvCompliance) ? parsed.securityCctvCompliance : [],
      securitySlaEvaluations: Array.isArray(parsed.securitySlaEvaluations) ? parsed.securitySlaEvaluations : [],
      securityPatrolLogs: Array.isArray(parsed.securityPatrolLogs) ? parsed.securityPatrolLogs : [],
      linenStockCards: Array.isArray(parsed.linenStockCards) ? parsed.linenStockCards : [],
      linenCleanroomChecklists: Array.isArray(parsed.linenCleanroomChecklists) ? parsed.linenCleanroomChecklists : [],
      linenVendorChecklists: Array.isArray(parsed.linenVendorChecklists) ? parsed.linenVendorChecklists : [],
      linenFindings: Array.isArray(parsed.linenFindings) ? parsed.linenFindings : [],
      linenSlaEvaluations: Array.isArray(parsed.linenSlaEvaluations) ? parsed.linenSlaEvaluations : [],
      attachments: parsed.attachments ?? {},
    };

    // Field array yang korup/tipe salah tidak boleh membuat load gagal -> seed kosong.
    for (const [key, value] of Object.entries(defaults as unknown as Record<string, unknown>)) {
      const current = (merged as unknown as Record<string, unknown>)[key];
      if (Array.isArray(value) && !Array.isArray(current)) {
        (merged as unknown as Record<string, unknown>)[key] = [];
      }
    }
    if (!merged.attachments || typeof merged.attachments !== 'object' || Array.isArray(merged.attachments)) {
      merged.attachments = {};
    }
    // Record null/rusak dibuang sebelum migrasi menyentuh .id-nya.
    sanitizeDbRecords(merged);

    // Migrate v1 dummy seed records cleanly without touching any user-created data
    if (!parsed.version || parsed.version < 2) {
      const legacyTourIds = new Set(['ft-1', 'ft-2']);
      const legacyProgIds = new Set(['wp-1', 'wp-2', 'wp-3']);
      const legacyRiskIds = new Set(['rsk-1', 'rsk-2']);
      const legacyBookingIds = new Set(['mb-1', 'mb-2']);
      const legacyBudgetIds = new Set(['bdg-1', 'bdg-2', 'bdg-3', 'bdg-4', 'bdg-5']);
      const legacyMaintIds = new Set(['vm-1']);
      const legacyTaxIds = new Set(['vt-1']);

      merged.facilityTours = merged.facilityTours.filter((x) => !legacyTourIds.has(x.id));
      merged.workPrograms = merged.workPrograms.filter((x) => !legacyProgIds.has(x.id));
      merged.risks = merged.risks.filter((x) => !legacyRiskIds.has(x.id));
      merged.meetingBookings = merged.meetingBookings.filter((x) => !legacyBookingIds.has(x.id));
      merged.budgets = merged.budgets.filter((x) => !legacyBudgetIds.has(x.id));
      merged.vehicleMaintenance = merged.vehicleMaintenance.filter((x) => !legacyMaintIds.has(x.id));
      merged.vehicleTax = merged.vehicleTax.filter((x) => !legacyTaxIds.has(x.id));
      merged.inspections = merged.inspections.map((ins) =>
        ins.id === 'insp-3' ? { ...ins, status: 'Closed', score: 100 } : ins,
      );
      if (!merged.meetingRooms.some((r) => r.id === 'mr-4')) {
        merged.meetingRooms = defaults.meetingRooms;
      }
      // Hanya armada seed persis yang diganti defaults; kendaraan custom
      // ber-id veh-* (uid) tidak boleh ikut ter-reset migrasi lama.
      const defaultVehicleIds = new Set(defaults.vehicles.map((v) => v.id));
      const isDefaultFleetIds = merged.vehicles.length > 0
        && merged.vehicles.every((v) => defaultVehicleIds.has(v.id));
      if (isDefaultFleetIds) {
        merged.vehicles = defaults.vehicles;
      }
      merged.version = 2;
      try { window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(merged)); } catch { /* kuota: migrasi tetap di memori */ }
    }

    // Migrate v3: clear legacy dummy non-medical assets and remove Elektronik & Utilitas category
    if (!merged.version || merged.version < 3) {
      const legacyAssetIds = new Set(['ast-1', 'ast-2', 'ast-3']);
      merged.assets = merged.assets.filter((x) => !legacyAssetIds.has(x.id));
      merged.assetCategories = merged.assetCategories.filter(
        (c) => c.id !== 'cat-el' && !/elektronik\s*&\s*utilitas/i.test(c.name),
      );
      merged.version = 3;
      try { window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(merged)); } catch { /* kuota: migrasi tetap di memori */ }
    }

    // Migrate v4: clear legacy dummy parking cards (pc-1, pc-2) while keeping user-created records
    if (!merged.version || merged.version < 4) {
      const legacyParkingCardIds = new Set(['pc-1', 'pc-2']);
      merged.parkingCards = merged.parkingCards.filter((x) => !legacyParkingCardIds.has(x.id));
      merged.version = 4;
      try { window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(merged)); } catch { /* kuota: migrasi tetap di memori */ }
    }

    // Migrate v5: update 4 Meeting Room names and floors (MHKN Lt.9 & Binakarsa/Small/Big Lt.6)
    if (!merged.version || merged.version < 5) {
      const preservedCustomRooms = merged.meetingRooms.filter(
        (r) => !['mr-1', 'mr-2', 'mr-3', 'mr-4'].includes(r.id),
      );
      merged.meetingRooms = [...defaults.meetingRooms, ...preservedCustomRooms];
      merged.version = 5;
      try { window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(merged)); } catch { /* kuota: migrasi tetap di memori */ }
    }

    // Migrate v6: clear all user-inputted portal data once (preserve master catalogs, auth/session, settings, and PDF signature config)
    // Record post-cutoff TIDAK ikut dikosongkan: version hilang/tertinggal
    // pada DB terkini bukan alasan menghapus data setelah 30 Des 2026.
    if (!merged.version || merged.version < 6) {
      const hasPostCutoff = hasPostCutoffRecords(merged);
      merged.divisionOps = keepPostCutoffRecords('divisionOps', merged.divisionOps);
      merged.slas = keepPostCutoffRecords('slas', merged.slas);
      merged.inspections = keepPostCutoffRecords('inspections', merged.inspections);
      merged.facilityTours = keepPostCutoffRecords('facilityTours', merged.facilityTours);
      merged.operationalChecklists = keepPostCutoffRecords('operationalChecklists', merged.operationalChecklists);
      merged.workPrograms = keepPostCutoffRecords('workPrograms', merged.workPrograms);
      merged.risks = keepPostCutoffRecords('risks', merged.risks);
      merged.meetingBookings = keepPostCutoffRecords('meetingBookings', merged.meetingBookings);
      if (!hasPostCutoff && !(Array.isArray(parsed.vehicles)&&parsed.vehicles.length===0)) merged.vehicles = defaults.vehicles;
      merged.vehicleUsage = keepPostCutoffRecords('vehicleUsage', merged.vehicleUsage);
      merged.vehicleMaintenance = keepPostCutoffRecords('vehicleMaintenance', merged.vehicleMaintenance);
      merged.vehicleTax = keepPostCutoffRecords('vehicleTax', merged.vehicleTax);
      merged.vehicleWash = keepPostCutoffRecords('vehicleWash', merged.vehicleWash);
      merged.vehicleCardUsage = keepPostCutoffRecords('vehicleCardUsage', merged.vehicleCardUsage);
      merged.driverSims = keepPostCutoffRecords('driverSims', merged.driverSims);
      merged.securityCctvOpenings = keepPostCutoffRecords('securityCctvOpenings', merged.securityCctvOpenings);
      merged.securityCctvCompliance = keepPostCutoffRecords('securityCctvCompliance', merged.securityCctvCompliance);
      merged.securitySlaEvaluations = keepPostCutoffRecords('securitySlaEvaluations', merged.securitySlaEvaluations);
      merged.securityPatrolLogs = keepPostCutoffRecords('securityPatrolLogs', merged.securityPatrolLogs);
      merged.linenStockCards = keepPostCutoffRecords('linenStockCards', merged.linenStockCards);
      merged.linenCleanroomChecklists = keepPostCutoffRecords('linenCleanroomChecklists', merged.linenCleanroomChecklists);
      merged.linenVendorChecklists = keepPostCutoffRecords('linenVendorChecklists', merged.linenVendorChecklists);
      merged.linenFindings = keepPostCutoffRecords('linenFindings', merged.linenFindings);
      merged.linenSlaEvaluations = keepPostCutoffRecords('linenSlaEvaluations', merged.linenSlaEvaluations);
      merged.fleetOperationalLogs = keepPostCutoffRecords('fleetOperationalLogs', merged.fleetOperationalLogs);
      merged.vehicleHygieneLogs = keepPostCutoffRecords('vehicleHygieneLogs', merged.vehicleHygieneLogs);
      merged.mortuary = keepPostCutoffRecords('mortuary', merged.mortuary);
      merged.mortuaryApdChecklists = keepPostCutoffRecords('mortuaryApdChecklists', merged.mortuaryApdChecklists);
      merged.assets = keepPostCutoffRecords('assets', merged.assets);
      merged.assetTransfers = keepPostCutoffRecords('assetTransfers', merged.assetTransfers);
      merged.assetMaintenance = keepPostCutoffRecords('assetMaintenance', merged.assetMaintenance);
      merged.parkingCards = keepPostCutoffRecords('parkingCards', merged.parkingCards);
      merged.accessCards = keepPostCutoffRecords('accessCards', merged.accessCards);
      merged.cardHistory = keepPostCutoffRecords('cardHistory', merged.cardHistory);
      merged.parkingTransactions = keepPostCutoffRecords('parkingTransactions', merged.parkingTransactions);
      merged.audits = keepPostCutoffRecords('audits', merged.audits);
      merged.licenses = keepPostCutoffRecords('licenses', merged.licenses);
      merged.budgets = keepPostCutoffRecords('budgets', merged.budgets);
      merged.hygieneMonthlyLogs = keepPostCutoffRecords('hygieneMonthlyLogs', merged.hygieneMonthlyLogs);
      merged.hygieneLogistics = keepPostCutoffRecords('hygieneLogistics', merged.hygieneLogistics);
      merged.hygieneItems = keepPostCutoffRecords('hygieneItems', merged.hygieneItems);
      merged.hygieneRefillLogs = keepPostCutoffRecords('hygieneRefillLogs', merged.hygieneRefillLogs);
      merged.attachments = keepPostCutoffAttachments(merged.attachments);
      merged.reportHistory = keepPostCutoffRecords('reportHistory', merged.reportHistory);
      merged.activityLogs = keepPostCutoffRecords('activityLogs', merged.activityLogs);
      merged.googleRequests = keepPostCutoffRecords('googleRequests', merged.googleRequests);
      merged.version = 6;
      merged.updatedAt = new Date().toISOString();

      // Data eksternal tanpa bukti pra-cutoff dipertahankan (Log/Linen/antrean).
      if ((globalThis as {__mhknRemoveLegacyExternal?:boolean}).__mhknRemoveLegacyExternal) try {
        const keysToRemove: string[] = [
          'mhkn_vehicle_in_out_logs_v1',
          'mhkn_driver_manpower_schedules_v1',
          'mhkn_driver_manpower_certs_v1',
          'mhkn_dismissed_mortuary_apd_findings_v1',
          'mhkn_ga_dismissed_fleet_findings_v1',
          'mhkn_ga_gsheets_logs_v1',
        ];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (!k) continue;
          if (
            k.startsWith('mhkn_kulkas_cleaning_card_v2_') ||
            k.startsWith('mhkn_ga_div_checklist_v1_')
          ) {
            keysToRemove.push(k);
          }
        }
        for (const k of keysToRemove) {
          window.localStorage.removeItem(k);
        }
      } catch {
        // Ignore storage errors
      }

      try { window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(merged)); } catch { /* kuota: migrasi tetap di memori */ }
    }

    // Migrate v7: kosongkan semua isian data menu Aset Non Medis (27 Des 2026)
    if (!merged.version || merged.version < 7) {
      merged.assets = keepPostCutoffRecords('assets', merged.assets);
      merged.assetTransfers = keepPostCutoffRecords('assetTransfers', merged.assetTransfers);
      merged.assetMaintenance = keepPostCutoffRecords('assetMaintenance', merged.assetMaintenance);
      merged.assetAudits = keepPostCutoffRecords('assetAudits', merged.assetAudits);
      merged.version = 7;
      merged.updatedAt = new Date().toISOString();
      try { window.localStorage.setItem(LOCAL_ERP_DB_STORAGE_KEY, JSON.stringify(merged)); } catch { /* kuota: migrasi tetap di memori */ }
    }

    // Kosongkan jadwal & realisasi Monitoring Pembersihan (29 Des 2026)
    merged.vehicleWash = (merged.vehicleWash || []).filter((w:any)=> { const ts=recordOwnTimestampMs(w); return !ts || ts > 1798534025290; });
    if (!merged.version || merged.version < 8) { merged.version = 8; merged.updatedAt = new Date().toISOString(); persistLocalDb(merged); }

    // Kosongkan semua isian data dashboard (30 Des 2026); record
    // post-cutoff dipertahankan (lihat catatan migrasi v6).
    if (!merged.version || merged.version < 9) {
      const hasPostCutoff = hasPostCutoffRecords(merged);
      merged.divisionOps = keepPostCutoffRecords('divisionOps', merged.divisionOps);
      merged.slas = keepPostCutoffRecords('slas', merged.slas);
      merged.inspections = keepPostCutoffRecords('inspections', merged.inspections);
      merged.facilityTours = keepPostCutoffRecords('facilityTours', merged.facilityTours);
      merged.operationalChecklists = keepPostCutoffRecords('operationalChecklists', merged.operationalChecklists);
      merged.workPrograms = keepPostCutoffRecords('workPrograms', merged.workPrograms);
      merged.risks = keepPostCutoffRecords('risks', merged.risks);
      merged.meetingBookings = keepPostCutoffRecords('meetingBookings', merged.meetingBookings);
      merged.vehicleUsage = keepPostCutoffRecords('vehicleUsage', merged.vehicleUsage);
      merged.vehicleMaintenance = keepPostCutoffRecords('vehicleMaintenance', merged.vehicleMaintenance);
      merged.vehicleTax = keepPostCutoffRecords('vehicleTax', merged.vehicleTax);
      merged.vehicleWash = keepPostCutoffRecords('vehicleWash', merged.vehicleWash);
      merged.vehicleCardUsage = keepPostCutoffRecords('vehicleCardUsage', merged.vehicleCardUsage);
      merged.driverSims = keepPostCutoffRecords('driverSims', merged.driverSims);
      merged.securityCctvOpenings = keepPostCutoffRecords('securityCctvOpenings', merged.securityCctvOpenings);
      merged.securityCctvCompliance = keepPostCutoffRecords('securityCctvCompliance', merged.securityCctvCompliance);
      merged.securitySlaEvaluations = keepPostCutoffRecords('securitySlaEvaluations', merged.securitySlaEvaluations);
      merged.securityPatrolLogs = keepPostCutoffRecords('securityPatrolLogs', merged.securityPatrolLogs);
      merged.linenStockCards = keepPostCutoffRecords('linenStockCards', merged.linenStockCards);
      merged.linenCleanroomChecklists = keepPostCutoffRecords('linenCleanroomChecklists', merged.linenCleanroomChecklists);
      merged.linenVendorChecklists = keepPostCutoffRecords('linenVendorChecklists', merged.linenVendorChecklists);
      merged.linenFindings = keepPostCutoffRecords('linenFindings', merged.linenFindings);
      merged.linenSlaEvaluations = keepPostCutoffRecords('linenSlaEvaluations', merged.linenSlaEvaluations);
      merged.fleetOperationalLogs = keepPostCutoffRecords('fleetOperationalLogs', merged.fleetOperationalLogs);
      merged.vehicleHygieneLogs = keepPostCutoffRecords('vehicleHygieneLogs', merged.vehicleHygieneLogs);
      merged.mortuary = keepPostCutoffRecords('mortuary', merged.mortuary);
      merged.mortuaryApdChecklists = keepPostCutoffRecords('mortuaryApdChecklists', merged.mortuaryApdChecklists);
      merged.assets = keepPostCutoffRecords('assets', merged.assets);
      merged.assetTransfers = keepPostCutoffRecords('assetTransfers', merged.assetTransfers);
      merged.assetMaintenance = keepPostCutoffRecords('assetMaintenance', merged.assetMaintenance);
      merged.parkingCards = keepPostCutoffRecords('parkingCards', merged.parkingCards);
      merged.accessCards = keepPostCutoffRecords('accessCards', merged.accessCards);
      merged.cardHistory = keepPostCutoffRecords('cardHistory', merged.cardHistory);
      merged.parkingTransactions = keepPostCutoffRecords('parkingTransactions', merged.parkingTransactions);
      merged.audits = keepPostCutoffRecords('audits', merged.audits);
      merged.licenses = keepPostCutoffRecords('licenses', merged.licenses);
      merged.budgets = keepPostCutoffRecords('budgets', merged.budgets);
      merged.hygieneMonthlyLogs = keepPostCutoffRecords('hygieneMonthlyLogs', merged.hygieneMonthlyLogs);
      merged.hygieneLogistics = keepPostCutoffRecords('hygieneLogistics', merged.hygieneLogistics);
      merged.hygieneItems = keepPostCutoffRecords('hygieneItems', merged.hygieneItems);
      merged.hygieneRefillLogs = keepPostCutoffRecords('hygieneRefillLogs', merged.hygieneRefillLogs);
      merged.reportHistory = keepPostCutoffRecords('reportHistory', merged.reportHistory);
      merged.activityLogs = keepPostCutoffRecords('activityLogs', merged.activityLogs);
      merged.googleRequests = keepPostCutoffRecords('googleRequests', merged.googleRequests);
      merged.benefitParkirForms = keepPostCutoffRecords('benefitParkirForms', merged.benefitParkirForms);
      merged.manpowerSchedules = keepPostCutoffRecords('manpowerSchedules', merged.manpowerSchedules);
      merged.manpowerCerts = keepPostCutoffRecords('manpowerCerts', merged.manpowerCerts);
      merged.parkingMembers = keepPostCutoffRecords('parkingMembers', merged.parkingMembers);
      merged.parkingCardSignatures = keepPostCutoffRecords('parkingCardSignatures', merged.parkingCardSignatures);
      merged.assetAudits = keepPostCutoffRecords('assetAudits', merged.assetAudits);
      merged.accessCardAudits = keepPostCutoffRecords('accessCardAudits', merged.accessCardAudits);
      merged.parkingCardAudits = keepPostCutoffRecords('parkingCardAudits', merged.parkingCardAudits);
      merged.attachments = keepPostCutoffAttachments(merged.attachments);
      if (!hasPostCutoff && !(Array.isArray(parsed.vehicles)&&parsed.vehicles.length===0)) merged.vehicles = defaults.vehicles;
      merged.version = 9;
      merged.updatedAt = new Date().toISOString();
      persistLocalDb(merged);
      // Jangan hapus Log/Linen/antrean offline: main kosong bukan bukti data eksternal lama.
    }

    if (!merged.version || merged.version < 10) {
      merged.assets=keepPostCutoffRecords('assets', merged.assets);
      merged.assetTransfers=keepPostCutoffRecords('assetTransfers', merged.assetTransfers);
      merged.assetMaintenance=keepPostCutoffRecords('assetMaintenance', merged.assetMaintenance);
      merged.assetAudits=keepPostCutoffRecords('assetAudits', merged.assetAudits);
      merged.version=10; merged.updatedAt=new Date().toISOString(); persistLocalDb(merged);
    }
    // Hilangkan data aset MH03NMAA2666 (30 Des 2026)
    merged.assets=(merged.assets||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666');
    merged.assetTransfers=(merged.assetTransfers||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666');
    merged.assetMaintenance=(merged.assetMaintenance||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666');
    merged.assetAudits=(merged.assetAudits||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666');
    // Bersihkan sisa data sebelum pengosongan 30 Des yang sempat terunduh
    // ulang device lama (record yang diedit setelahnya tetap dipertahankan).
    if ((merged.version ?? 0) >= 9) {
      for (const [key, value] of Object.entries(merged as unknown as Record<string, unknown>)) {
        // Slice master/config tidak dikosongkan 30 Des, jangan difilter.
        if (!Array.isArray(value) || ['vehicles','users','roles','departments','locations','assetCategories','masterItems','meetingRooms','rolePermissions'].includes(key)) continue;
        (merged as unknown as Record<string, unknown>)[key] = value.filter(
          (rec: any) => rec && typeof rec === 'object' && !isPreClearRecord(key, rec),
        );
      }
      for (const [id, att] of Object.entries(merged.attachments)) {
        if (isPreClearRecord('attachments', att as unknown as Record<string, unknown>)) {
          delete merged.attachments[id];
        }
      }
    }
    // Ensure every vehicle has odometer service cycle baseline fields
    merged.vehicles = merged.vehicles.map((v) => {
      const intervalKm = getServiceOdometerIntervalKm(v.vehicleType);
      const lastSvc = typeof v.lastServiceOdometer === 'number' ? v.lastServiceOdometer : v.currentOdometer || 0;
      const targetSvc =
        typeof v.targetServiceOdometer === 'number' && v.targetServiceOdometer > lastSvc
          ? v.targetServiceOdometer
          : lastSvc + intervalKm;
      return {
        ...v,
        lastServiceOdometer: lastSvc,
        targetServiceOdometer: targetSvc,
      };
    });

    // Versi lengkap yang terbukti ada saat load boleh dihapus/diganti
    // di sesi ini; versi slim hasil kuota tidak.
    try {
      const meta = loadStrippedRichMeta();
      for (const markerKey of loadStrippedRecordKeys()) {
        const expected = meta[markerKey];
        if (!expected || expected.hashes.length === 0) continue;
        const { found, target } = targetForMarkerKey(markerKey, merged);
        if (!found) continue;
        const current = new Set(collectRichStrings(target).map(richHash));
        if (expected.hashes.every((h) => current.has(h))) richSeenThisSession.add(markerKey);
      }
    } catch { /* abaikan */ }
    inMemoryDbCache = merged;
    captureDbBaseline(merged);
    return merged;
  } catch (error) {
    console.error('Gagal memuat DB lokal, mencoba backup:', error);
    try {
      const rawMain = window.localStorage.getItem(LOCAL_ERP_DB_STORAGE_KEY);
      quarantineRawDb(rawMain);
      const backupRaw = window.localStorage.getItem(LOCAL_ERP_DB_BACKUP_KEY);
      const backup = backupRaw ? (JSON.parse(backupRaw) as Partial<LocalErpDatabase>) : null;
      if (backup && typeof backup === 'object' && !Array.isArray(backup)) {
        const defaults = createSeedLocalErpDatabase();
        const restored = { ...defaults, ...backup, everHadUsers: backup.everHadUsers === true || hasEverHadUsersFlag() || usersLookManaged(backup.users) } as LocalErpDatabase;
        sanitizeDbRecords(restored);
        inMemoryDbCache = restored;
        captureDbBaseline(restored);
        return restored;
      }
      if (rawMain) localDbLoadError = true;
    } catch { localDbLoadError = true; }
    const seeded = createSeedLocalErpDatabase();
    inMemoryDbCache = seeded;
    captureDbBaseline(seeded);
    return seeded;
  }
}

/**
 * Benefit/TTD kartu tanpa timestamp dianggap pra-pengosongan, sehingga
 * notifyLocalDbSaved melewatinya tanpa stempel. Record slice itu yang
 * baru/berubah dibanding isi tersimpan adalah input lokal terkini:
 * stempel sekarang agar ikut ter-persist dan tidak hilang saat refresh.
 * Record lama yang tidak berubah tetap tanpa stempel (tetap tersembunyi).
 */
function stampChangedBenefitAndSignatureRecords(db: LocalErpDatabase): void {
  if (typeof window === 'undefined') return;
  let stored: Partial<LocalErpDatabase> | null = null;
  try {
    const raw = window.localStorage.getItem(LOCAL_ERP_DB_STORAGE_KEY);
    stored = raw ? (JSON.parse(raw) as Partial<LocalErpDatabase>) : null;
  } catch { return; }
  if (!stored) return;
  const stripTs = (r: Record<string, unknown>) => {
    const c = { ...r };
    delete c.updatedAtMs;
    delete c.createdAtMs;
    return JSON.stringify(c);
  };
  for (const key of ['benefitParkirForms', 'parkingCardSignatures'] as const) {
    const storedById = new Map(
      (Array.isArray(stored[key]) ? stored[key] : [])
        .filter((r: any) => r && typeof r === 'object')
        .map((r: any) => [String(r.id || ''), r]),
    );
    for (const rec of db[key] as Array<Record<string, unknown>>) {
      const id = String(rec?.id || '');
      if (!id || recordOwnTimestampMs(rec) > DATA_CLEAR_CUTOFF_MS) continue;
      const prev = storedById.get(id) as Record<string, unknown> | undefined;
      if (!prev || stripTs(prev) !== stripTs(rec)) {
        if (!Number(rec.createdAtMs)) rec.createdAtMs = Date.now();
        rec.updatedAtMs = Date.now();
      }
    }
  }
}


// --- Baseline tiga-arah untuk save tab basi ---------------------------------
// Hash isi DB saat load/save terakhir menjadi basis: perubahan yang hanya
// ada di storage (tab/device lain) menang atas salinan basi, perubahan
// yang hanya ada di save ini adalah niat pengguna, dan perubahan dua sisi
// pada config/user/settings/permissions dimenangkan versi tersimpan
// (yang dulu masuk) dengan kegagalan terlihat, bukan revert diam-diam.
const CONFIG_VALUE_KEYS = new Set([
  'settings', 'externalWorksheetUrl', 'externalWorksheetName',
  'dashboardAccessRules', 'everHadUsers', 'roles', 'rolePermissions',
  'users', 'departments', 'locations', 'assetCategories', 'masterItems',
  'meetingRooms', 'vehicles',
]);
function canonicalForBaseline(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalForBaseline).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalForBaseline(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
function baselineHash(value: unknown): string {
  const text = canonicalForBaseline(value);
  let h = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h ^= c; h = Math.imul(h, 16777619);
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
  }
  return `${text.length}:${(h >>> 0).toString(36)}:${h2.toString(36)}`;
}
const dbBaselines = new WeakMap<LocalErpDatabase, Map<string, string>>();
function captureDbBaseline(db: LocalErpDatabase): void {
  const map = new Map<string, string>();
  map.set('__updatedAtMs', String(Date.parse(String(db.updatedAt || '')) || 0));
  for (const [key, value] of Object.entries(db as unknown as Record<string, unknown>)) {
    if (key === 'updatedAt') continue;
    map.set(key, baselineHash(value ?? null));
    if (Array.isArray(value)) {
      for (const rec of value as Array<Record<string, unknown>>) {
        const id = String(rec?.id || '');
        if (id) map.set(`${key}:${id}`, baselineHash(rec));
      }
    } else if (key === 'attachments' && value && typeof value === 'object') {
      for (const [id, att] of Object.entries(value as Record<string, unknown>)) {
        map.set(`attachments:${id}`, baselineHash(att));
      }
    }
  }
  dbBaselines.set(db, map);
}
function mergeStaleSaveWithBaseline(
  db: LocalErpDatabase,
  stored: Partial<LocalErpDatabase>,
): boolean {
  const baseline = dbBaselines.get(db);
  if (!baseline) return false;
  const dbObj = db as unknown as Record<string, unknown>;
  const storedObj = stored as Record<string, unknown>;
  const conflicts: string[] = [];
  const keys = new Set([...Object.keys(dbObj), ...Object.keys(storedObj)]);
  for (const key of keys) {
    if (key === 'updatedAt' || key === 'version') continue;
    const current = dbObj[key];
    const storedValue = storedObj[key];
    if (key === 'everHadUsers') {
      dbObj[key] = current === true || storedValue === true || hasEverHadUsersFlag();
      continue;
    }
    if (Array.isArray(current) && Array.isArray(storedValue)) {
      const isConfig = CONFIG_VALUE_KEYS.has(key);
      const currentById = new Map<string, Record<string, unknown>>();
      const storedById = new Map<string, Record<string, unknown>>();
      for (const rec of current as Array<Record<string, unknown>>) {
        const id = String(rec?.id || '');
        if (id) currentById.set(id, rec);
      }
      for (const rec of storedValue as Array<Record<string, unknown>>) {
        const id = String(rec?.id || '');
        if (id) storedById.set(id, rec);
      }
      const baselineIds = new Set<string>();
      for (const baseKey of baseline.keys()) {
        if (baseKey.startsWith(`${key}:`)) baselineIds.add(baseKey.slice(key.length + 1));
      }
      const result: Array<Record<string, unknown>> = [];
      const seen = new Set<string>();
      const decide = (id: string): Record<string, unknown> | null => {
        const cur = currentById.get(id);
        const sto = storedById.get(id);
        const baseHash = baseline.get(`${key}:${id}`);
        if (cur && sto) {
          const curHash = baselineHash(cur);
          const stoHash = baselineHash(sto);
          if (curHash === stoHash) return cur;
          if (baseHash && curHash === baseHash) return sto;
          if (baseHash && stoHash === baseHash) return cur;
          if (isConfig) { conflicts.push(key); return sto; }
          const curMs = Math.min(recordOwnTimestampMs(cur), Date.now() + 5 * 60_000);
          const stoMs = Math.min(recordOwnTimestampMs(sto), Date.now() + 5 * 60_000);
          return stoMs >= curMs ? sto : cur;
        }
        if (cur && !sto) {
          if (!baseHash) return cur;
          if (baselineHash(cur) === baseHash) return null; // dihapus di storage
          if (isConfig) { conflicts.push(key); return null; }
          return cur;
        }
        if (sto && !cur) {
          if (!baseHash) return isConfig ? null : sto;
          // Dihapus di save ini: config/master tetap terhapus,
          // operasional dipertahankan seperti union lama.
          return isConfig ? null : sto;
        }
        return null;
      };
      for (const rec of current as Array<Record<string, unknown>>) {
        const id = String(rec?.id || '');
        if (!id) { result.push(rec); continue; }
        if (seen.has(id)) continue;
        seen.add(id);
        const chosen = decide(id);
        if (chosen) result.push(chosen);
      }
      for (const rec of storedValue as Array<Record<string, unknown>>) {
        const id = String(rec?.id || '');
        if (!id) {
          if (!result.some((r) => baselineHash(r) === baselineHash(rec))) result.push(rec);
          continue;
        }
        if (seen.has(id)) continue;
        seen.add(id);
        const chosen = decide(id);
        if (chosen) result.push(chosen);
      }
      void baselineIds;
      dbObj[key] = result;
      continue;
    }
    if (key === 'attachments'
      && current && typeof current === 'object' && !Array.isArray(current)
      && storedValue && typeof storedValue === 'object' && !Array.isArray(storedValue)) {
      const result: Record<string, unknown> = {};
      const ids = new Set([
        ...Object.keys(current as Record<string, unknown>),
        ...Object.keys(storedValue as Record<string, unknown>),
      ]);
      for (const id of ids) {
        const cur = (current as Record<string, unknown>)[id];
        const sto = (storedValue as Record<string, unknown>)[id];
        const baseHash = baseline.get(`attachments:${id}`);
        if (cur !== undefined && sto !== undefined) {
          if (baselineHash(cur) === baselineHash(sto)) result[id] = cur;
          else if (baseHash && baselineHash(cur) === baseHash) result[id] = sto;
          else result[id] = cur;
        } else if (cur !== undefined) {
          if (!baseHash || baselineHash(cur) !== baseHash) result[id] = cur;
        } else if (sto !== undefined && !baseHash) {
          result[id] = sto;
        }
      }
      dbObj[key] = result;
      continue;
    }
    const curHash = baselineHash(current ?? null);
    const stoHash = baselineHash(storedValue ?? null);
    if (curHash === stoHash) continue;
    const baseHash = baseline.get(key);
    if (baseHash && curHash === baseHash) {
      dbObj[key] = storedValue;
    } else if (baseHash && stoHash === baseHash) {
      // Hanya save ini yang berubah: niat pengguna dipertahankan.
    } else {
      dbObj[key] = storedValue;
      if (CONFIG_VALUE_KEYS.has(key)) conflicts.push(key);
    }
  }
  if (conflicts.length > 0) {
    recordSyncFailure(
      `stale:${Array.from(new Set(conflicts)).join(',')}`,
      'Sebagian perubahan dari tab lama tidak disimpan karena pengaturan/pengguna sudah diperbarui dari perangkat lain.',
      'stale',
    );
  }
  return true;
}

export function saveLocalErpDb(db: LocalErpDatabase, source = 'local-erp', emitEvent = true): void {
  sanitizeDbRecords(db);
  if (typeof db.everHadUsers !== 'boolean') db.everHadUsers = hasEverHadUsers(db);
  if (db.everHadUsers || hasEverHadUsersFlag() || usersLookManaged(db.users)) {
    db.everHadUsers = true;
    markEverHadUsers();
  }
  // Save basi antar-tab: bila localStorage sudah lebih baru dari snapshot
  // yang disimpan, gabungkan record yang hanya ada di versi tersimpan
  // (union per id) agar save tab lama tidak menghapus data tab/device lain.
  if (typeof window !== 'undefined' && source !== 'firestore-remote') {
    try {
      const storedRaw = window.localStorage.getItem(LOCAL_ERP_DB_STORAGE_KEY);
      const stored = storedRaw ? (JSON.parse(storedRaw) as Partial<LocalErpDatabase>) : null;
      // Jam tab lain yang jauh di depan tidak boleh menang selamanya.
      const storedMs = Math.min(Date.parse(String(stored?.updatedAt || '')) || 0, Date.now() + 5 * 60_000);
      const dbMs = Date.parse(String(db.updatedAt || '')) || 0;
      // Transisi master terisi -> dikosongkan/dikurangi: flag monotonik.
      if (stored && Array.isArray(stored.users) && stored.users.length > 0
        && db.users.length < stored.users.length
        && (usersLookManaged(stored.users) || db.users.length === 0 || hasEverHadUsersFlag())) {
        db.everHadUsers = true;
        markEverHadUsers();
      }
      if (stored?.everHadUsers === true) { db.everHadUsers = true; markEverHadUsers(); }
      const baselineMs = Number(dbBaselines.get(db)?.get('__updatedAtMs') || 0);
      if (stored && storedMs > dbMs && mergeStaleSaveWithBaseline(db, stored)) {
        // Merge tiga-arah selesai (settings/permissions/user tidak revert).
      } else if (stored && storedMs > dbMs) {
        // Penghapusan di versi tersimpan yang lebih baru berlaku: record/
        // lampiran lama yang absen di stored tidak dihidupkan save basi.
        // Record yang lahir setelah snapshot db (ownMs>dbMs) dipertahankan.
        for (const [key, current] of Object.entries(db as unknown as Record<string, unknown>)) {
          const storedValue = (stored as Record<string, unknown>)[key];
          if (Array.isArray(current) && Array.isArray(storedValue)) {
            const storedIds = new Set(storedValue.map((r:any)=>String(r?.id||'')));
            (db as unknown as Record<string, unknown>)[key] = current.filter((rec:any)=>{
              const id=String(rec?.id||''); if(!id||storedIds.has(id)) return true;
              const own=Math.min(recordOwnTimestampMs(rec),Date.now()+5*60_000);
              return own>dbMs;
            });
          }
        }
        if (db.attachments && stored.attachments && typeof stored.attachments==='object') {
          for (const [id,att] of Object.entries(db.attachments)) {
            if (!(id in stored.attachments)) {
              const own=Math.min(recordOwnTimestampMs(att as unknown as Record<string,unknown>),Date.now()+5*60_000);
              if (own<=dbMs) delete db.attachments[id];
            }
          }
        }
        for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
          const current = (db as unknown as Record<string, unknown>)[key];
          if (Array.isArray(value) && Array.isArray(current)) {
            const indexById = new Map(current.map((r: any, i: number) => [String(r?.id || ''), i]));
            for (const rec of value as Array<Record<string, unknown>>) {
              const id = String(rec?.id || '');
              if (!id || isPreClearRecord(key, rec)) continue;
              const idx = indexById.get(id);
              if (idx === undefined) {
                // Record yang lahir setelah snapshot db ini digabungkan.
                // Record tanpa timestamp sendiri tidak bisa dibuktikan
                // lama/terhapus: untuk slice operasional ia dipertahankan
                // (data hilang tidak bisa dipulihkan, penghapusan bisa
                // diulang), sedangkan master/config tetap tidak
                // dihidupkan lagi agar penghapusannya berlaku.
                const recMs = Math.min(recordOwnTimestampMs(rec), Date.now() + 5 * 60_000);
                if (recMs > dbMs || (recMs === 0 && !MASTER_SLICE_KEYS.has(key))) {
                  indexById.set(id, current.length);
                  current.push(rec);
                }
              } else {
                // Save tab basi tidak menimpa edit record yang sama dari
                // tab lain: versi tersimpan yang lebih baru menang.
                const storedOwnMs = Math.min(recordOwnTimestampMs(rec), Date.now() + 5 * 60_000);
                const currentOwnMs = recordOwnTimestampMs(current[idx] as Record<string, unknown>);
                if (storedOwnMs > currentOwnMs) current[idx] = rec;
              }
            }
          } else if (key === 'attachments' && value && typeof value === 'object' && current && typeof current === 'object') {
            for (const [id, att] of Object.entries(value as Record<string, unknown>)) {
              if (!(id in (current as Record<string, unknown>))) {
                (current as Record<string, unknown>)[id] = att;
              }
            }
          }
        }
      }
    } catch { /* abaikan, lanjut save biasa */ }
  }
  stampChangedBenefitAndSignatureRecords(db);
  db.updatedAt = new Date().toISOString();
  inMemoryDbCache = db;
  // notify SEBELUM persist: notifyLocalDbSaved menstempel updatedAtMs pada
  // record baru/berubah. Persist lebih dulu membuat stempel hanya ada di
  // memori; setelah refresh record tanpa timestamp dianggap pra-pengosongan
  // dan hilang. Urutan ini aman: antrean sync menerima versi lengkap,
  // persist sesudahnya yang menulis marker stripped bila kuota memaksa
  // versi ramping, dan event data-mutated tetap disiarkan setelah persist
  // agar pembaca localStorage melihat isi terbaru. Kegagalan notify tidak
  // boleh menggagalkan persist lokal.
  if (source !== 'firestore-remote' && source !== 'firestore-optimistic') {
    try {
      notifyLocalDbSaved(db, source);
    } catch (error) {
      console.error('Gagal mengantre sinkronisasi, data tetap disimpan lokal:', error);
    }
  }
  if (typeof window !== 'undefined') {
    persistLocalDb(db, false, false, true);
    if (lastClearedStrippedMarkers.size > 0
      && source !== 'firestore-remote' && source !== 'firestore-optimistic') {
      // Marker kuota bersih (foto diganti/dihapus/terhidrasi/storage
      // bebas): antre ulang versi sekarang, jangan menunggu edit lain.
      try { notifyLocalDbSaved(db, 'stripped-retry'); } catch { /* abaikan */ }
      persistLocalDb(db, false, false, true);
    }
  }
  captureDbBaseline(db);
  if (emitEvent) {
    notifyLocalDataMutated(source);
  }
}

export function applyRemoteDbPatch(
  mutator: (db: LocalErpDatabase) => boolean,
  source = 'firestore-remote',
): boolean {
  const current = loadLocalErpDb();
  const changed = mutator(current);
  sanitizeDbRecords(current);
  current.assets=(current.assets||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666'); current.assetTransfers=(current.assetTransfers||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666'); current.assetMaintenance=(current.assetMaintenance||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666'); current.assetAudits=(current.assetAudits||[]).filter((a:any)=>a.assetCode!=='MH03NMAA2666');
  if (!changed) return true;
  current.updatedAt = new Date().toISOString();
  inMemoryDbCache = current;
  if (typeof window !== 'undefined') {
    // Patch remote = cloud authoritative: boleh menulis ulang DB korup
    // dan membersihkan marker stripped yang terbukti pulih.
    const persisted = persistLocalDb(current, true, true);
    if (lastClearedStrippedMarkers.size > 0) {
      try { notifyLocalDbSaved(current, 'stripped-retry'); } catch { /* abaikan */ }
      persistLocalDb(current, true, true);
    }
    captureDbBaseline(current);
    notifyLocalDataMutated(source);
    return persisted;
  }
  captureDbBaseline(current);
  notifyLocalDataMutated(source);
  return true;
}

export function appendActivityLog(
  db: LocalErpDatabase,
  user: ErpUser | null,
  moduleKey: string,
  action: string,
  entityType: string,
  entityId: string,
  details: string,
): void {
  db.activityLogs.unshift({
    id: uid('act'),
    userId: user?.id ?? 'system',
    userName: user?.name ?? 'Petugas GA',
    userRole: user?.roleCode ?? 'USER',
    moduleKey,
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString(),
  });
  if (db.activityLogs.length > 500) {
    db.activityLogs = db.activityLogs.slice(0, 500);
  }
}

export function saveActiveSession(payload: ActiveSessionPayload): void {
  if (typeof window === 'undefined') return;
  if (payload.user?.status === 'Nonaktif') { clearActiveSession(); return; }
  try {
    window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

export function loadActiveSession(): ActiveSessionPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveSessionPayload;
    if (!parsed?.token || !parsed?.user?.id) return null;
    if (parsed.user.status === 'Nonaktif') { clearActiveSession(); return null; }
    return parsed;
  } catch {
    return null;
  }
}

export function clearActiveSession(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
}

export const DEFAULT_PIN_BY_PROFILE_KEY: Record<PinRoleProfileKey, string> = {
  admin_ga: '6666',
  security: '1111',
  linen: '2222',
  cleaning: '3333',
  all_input: '0000',
};

export function normalizeFullName(raw: string): string {
  return (raw || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((word) => {
      if (/^[A-Z0-9]{2,4}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

export function normalizeFullNameKey(raw: string): string {
  return (raw || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('id-ID');
}

export function resolvePinProfile(
  pin: string,
  officerName?: string,
  options: { allowChangedSecret?: boolean } = {},
): {
  token: string;
  user: ErpUser;
  permissions: RolePermissionEntry[];
  targetMenu: ErpMenuId;
} | null {
  const cleanPin = (pin || '').trim();
  const db = loadLocalErpDb();
  const nowIso = new Date().toISOString();

  const pinProfileByPin: Record<string, PinRoleProfileKey> = {
    '1111': 'security', '2222': 'linen', '3333': 'cleaning',
    '0000': 'all_input', '6666': 'admin_ga',
  };
  const profileKey = pinProfileByPin[cleanPin];
  if (!profileKey) return null;
  const pinUserId: Record<string,string>={'1111':'usr-security','2222':'usr-linen','3333':'usr-cleaning','0000':'usr-all-input','6666':'usr-admin-ga'};
  const pinRec = db.users.find((u) => u.pinProfileKey === profileKey)
    ?? db.users.find((u) => u.id === pinUserId[cleanPin])
    ?? (cleanPin === '6666' ? db.users.find((u) => u.roleCode === 'SUPER_ADMIN') : undefined);
  if (pinRec) {
    if (pinRec.status === 'Nonaktif') return null;
    const secret = String(
      (pinRec as unknown as Record<string, unknown>).password
      ?? (pinRec as unknown as Record<string, unknown>).pin ?? '',
    ).trim();
    // PIN bawaan yang sudah diganti tidak hidup lagi lewat fallback.
    if (secret && secret !== cleanPin && !options.allowChangedSecret) return null;
    markEverHadUsers();
    if (!db.everHadUsers) db.everHadUsers = true;
  } else if (db.users.length > 0 || hasEverHadUsers(db)) {
    // Profil dihapus atau master pernah terisi lalu dikosongkan:
    // PIN bawaan (termasuk 6666) tidak hidup lagi.
    return null;
  }
  // Master kosong dan belum pernah terisi: bootstrap login awal saja.
  const savedCustomName = (profileKey: PinRoleProfileKey, fallback: string) => {
    if (officerName && officerName.trim()) return officerName.trim();
    if (typeof window !== 'undefined') {
      const stored = window.localStorage.getItem(`${OFFICER_NAME_STORAGE_PREFIX}${profileKey}`);
      if (stored && stored.trim()) return stored.trim();
    }
    return fallback;
  };

  if (cleanPin === '1111') {
    const name = savedCustomName('security', 'Petugas Bagian Security');
    const user: ErpUser = {
      id: 'usr-security',
      name,
      email: 'security.ga@mhkn.local',
      employeeId: 'SEC-1111',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Bagian Security',
      departmentId: 'dept-sec',
      departmentName: 'Security',
      divisionScope: 'Security',
      subDivisionScope: 'Patroli, Visitor & Monitoring Pos (Non-CCTV)',
      pinProfileKey: 'security',
      status: 'Aktif',
      createdAt: nowIso,
    };
    const permissions = buildScopedPermissions(['security', 'division-ops', 'sla', 'inspections']);
    return { token: 'local-pin-security-1111', user, permissions, targetMenu: 'div-security-patrol' };
  }

  if (cleanPin === '2222') {
    const name = savedCustomName('linen', 'Petugas Bagian Linen');
    const user: ErpUser = {
      id: 'usr-linen',
      name,
      email: 'linen.ga@mhkn.local',
      employeeId: 'LIN-2222',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Bagian Linen',
      departmentId: 'dept-lin',
      departmentName: 'Linen & Laundry',
      divisionScope: 'Linen & Laundry',
      subDivisionScope: 'Pemilahan, Pencucian & Distribusi Linen',
      pinProfileKey: 'linen',
      status: 'Aktif',
      createdAt: nowIso,
    };
    const permissions = buildScopedPermissions(['linen', 'division-ops', 'sla', 'inspections']);
    return { token: 'local-pin-linen-2222', user, permissions, targetMenu: 'linen' };
  }

  if (cleanPin === '3333') {
    const name = savedCustomName('cleaning', 'Petugas Cleaning Service');
    const user: ErpUser = {
      id: 'usr-cleaning',
      name,
      email: 'cleaning.ga@mhkn.local',
      employeeId: 'CS-3333',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Bagian Cleaning Service',
      departmentId: 'dept-cs',
      departmentName: 'Cleaning Service',
      divisionScope: 'Cleaning Service',
      subDivisionScope: 'Area Klinis, Toilet & Limbah Awal',
      pinProfileKey: 'cleaning',
      status: 'Aktif',
      createdAt: nowIso,
    };
    const permissions = buildScopedPermissions(['cleaning', 'division-ops', 'sla', 'inspections']);
    return { token: 'local-pin-cleaning-3333', user, permissions, targetMenu: 'div-cleaning-sweeping' };
  }

  if (cleanPin === '0000') {
    const name = savedCustomName('all_input', 'User Semua Bagian');
    const user: ErpUser = {
      id: 'usr-all-input',
      name,
      email: 'user.ga@mhkn.local',
      employeeId: 'GA-0000',
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'User Semua Bagian (Input Saja)',
      departmentId: 'dept-ga',
      departmentName: 'General Affairs',
      divisionScope: 'Semua Bagian',
      subDivisionScope: 'Hanya Isi Data (Tanpa Edit & Hapus)',
      pinProfileKey: 'all_input',
      status: 'Aktif',
      createdAt: nowIso,
    };
    const permissions = buildAllInputOnlyPermissions();
    return { token: 'local-pin-all-input-0000', user, permissions, targetMenu: 'dashboard' };
  }

  if (cleanPin === '6666') {
    const name = savedCustomName('admin_ga', 'Admin General Affair');
    const adminRec = db.users.find((u) => u.roleCode === 'SUPER_ADMIN');
    const user: ErpUser = {
      ...(adminRec ?? {
        id: 'usr-admin-ga',
        email: 'admin.ga@mhkn.local',
        employeeId: 'GA-6666',
        roleId: 'role-super-admin',
        roleCode: 'SUPER_ADMIN',
        roleName: 'Admin General Affair',
        departmentId: 'dept-ga',
        departmentName: 'General Affairs',
        divisionScope: 'Semua Bagian',
        subDivisionScope: 'Seluruh Sub-Bagian',
        status: 'Aktif',
        createdAt: nowIso,
      }),
      name,
      pinProfileKey: 'admin_ga',
    };
    const permissions = buildPermissionsForRole('SUPER_ADMIN');
    return { token: 'local-pin-admin-6666', user, permissions, targetMenu: 'dashboard' };
  }

  return null;
}

export function buildDashboardSummaryFromLocalDb(
  db: LocalErpDatabase,
  meetingDate?: string,
): ErpDashboardSummary {
  const today = getLocalIsoDate();
  const selMeetingDate = (meetingDate || today).slice(0, 10);
  const turnover = getMonthTurnoverInfo();

  const totalAssets = db.assets.length;
  const totalAssetValue = db.assets.reduce((acc, a) => acc + (Number(a.purchaseValue) || 0), 0);
  const totalVehicles = db.vehicles.length;
  const availableVehicles = db.vehicles.filter((v) => v.status === 'Available').length;
  const parkingRevenueNet = db.parkingTransactions.reduce((acc, t) => acc + (Number(t.netRevenue) || 0), 0);
  const auditSum = calculateAuditSummary(
    db.audits,
    db.audits.flatMap((a) => a.findings),
  );

  let upcomingServicesCount = 0;
  let overdueServicesCount = 0;
  let upcomingTaxesCount = 0;
  let overdueTaxesCount = 0;

  const fleetAlerts: FleetComplianceAlertItem[] = [];
  const notifications: DashboardNotification[] = [];
  const warningList: DashboardWarningItem[] = [];

  // 1. Scheduled Servis, Uji KIR, and Pajak Kendaraan (derived strictly from recorded schedules)
  const pendingMaintSchedules = db.vehicleMaintenance
    .filter((m) => !isMaintenanceCompletedStatus(m.status))
    .map((m) => {
      const dueDate = m.nextServiceDate || m.serviceDate || '';
      const isDueActive = isMaintenanceDueActiveStatus(m.status);
      return {
        id: m.id,
        vehicleId: m.vehicleId,
        vehicleCode: m.vehicleCode,
        vehicleName: m.vehicleName,
        plateNumber: m.plateNumber,
        odometer: m.odometer,
        nextServiceOdometer: m.nextServiceOdometer,
        lastChecklistDate: m.lastChecklistDate || m.serviceDate,
        dueDate,
        isDueActive,
        daysRemaining: isDueActive ? -1 : dueDate ? diffDaysFromDate(dueDate) : 999,
      };
    })
    .sort((a, b) => (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31'));

  const pendingKirSchedules = db.vehicleTax
    .filter((t) => t.paymentStatus !== 'Lunas' && Boolean(t.dueDate) && /kir/i.test(t.taxType))
    .map((t) => ({
      id: t.id,
      vehicleCode: t.vehicleCode,
      vehicleName: t.vehicleName,
      plateNumber: t.plateNumber,
      dueDate: t.dueDate,
      daysRemaining: diffDaysFromDate(t.dueDate),
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const pendingTaxOnlySchedules = db.vehicleTax
    .filter((t) => t.paymentStatus !== 'Lunas' && Boolean(t.dueDate) && !/kir/i.test(t.taxType) && !/gps/i.test(t.taxType))
    .map((t) => ({
      id: t.id,
      vehicleCode: t.vehicleCode,
      vehicleName: t.vehicleName,
      plateNumber: t.plateNumber,
      dueDate: t.dueDate,
      daysRemaining: diffDaysFromDate(t.dueDate),
      isGps: false,
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const pendingGpsSchedules = db.vehicleTax
    .filter((t) => t.paymentStatus !== 'Lunas' && Boolean(t.dueDate) && /gps/i.test(t.taxType))
    .map((t) => ({
      id: t.id,
      vehicleCode: t.vehicleCode,
      vehicleName: t.vehicleName,
      plateNumber: t.plateNumber,
      dueDate: t.dueDate,
      daysRemaining: diffDaysFromDate(t.dueDate),
      isGps: true,
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const notifiedDueServiceIds = new Set<string>();
  const seenDueVehicleKeys = new Set<string>();

  for (const srv of pendingMaintSchedules) {
    if (srv.daysRemaining < 0 || srv.isDueActive) overdueServicesCount += 1;
    else if (srv.daysRemaining <= 30) upcomingServicesCount += 1;

    if (srv.isDueActive) {
      const vehKey = srv.vehicleId || srv.plateNumber || srv.id;
      if (!seenDueVehicleKeys.has(vehKey)) {
        seenDueVehicleKeys.add(vehKey);
        notifiedDueServiceIds.add(`srv-${srv.id}`);
        const odoText = srv.odometer > 0 ? `${srv.odometer.toLocaleString('id-ID')} km` : '-';
        const targetText =
          srv.nextServiceOdometer > 0 ? `${srv.nextServiceOdometer.toLocaleString('id-ID')} km` : '-';
        const notifId = `srv-due-${vehKey}`;
        const notifTitle = `Jatuh Tempo / Perlu Servis — ${srv.plateNumber} (${srv.vehicleName})`;
        const notifSubtitle = `KM Saat Ini: ${odoText} · Target Odo: ${targetText} · Ceklist: ${srv.lastChecklistDate}`;
        notifications.push({
          id: notifId,
          type: 'service',
          severity: 'critical',
          title: notifTitle,
          subtitle: notifSubtitle,
          dueDate: srv.lastChecklistDate || srv.dueDate,
          targetMenu: 'vehicle-maintenance',
        });
        warningList.push({
          id: `warn-${notifId}`,
          title: notifTitle,
          detail: `${notifSubtitle} — Status: Jatuh Tempo / Perlu Servis.`,
          category: 'Servis',
          ruleLabel: 'Jatuh Tempo / Perlu Servis',
          severity: 'critical',
          dueDate: srv.lastChecklistDate || srv.dueDate,
          plateNumber: srv.plateNumber,
          targetMenu: 'vehicle-maintenance',
        });
      }
    }

    if (srv.daysRemaining <= 30 || srv.isDueActive) {
      fleetAlerts.push({
        id: `srv-${srv.id}`,
        kind: 'Servis',
        vehicleCode: srv.vehicleCode,
        vehicleName: srv.vehicleName,
        plateNumber: srv.plateNumber,
        title: srv.isDueActive
          ? `Jatuh Tempo Servis ${srv.vehicleName} (${srv.plateNumber}) · ${srv.odometer.toLocaleString('id-ID')} km`
          : `Jadwal Servis ${srv.vehicleName} (${srv.plateNumber})`,
        dueDate: srv.dueDate,
        daysRemaining: srv.daysRemaining,
        tier: srv.isDueActive || srv.daysRemaining < 0 ? 'Overdue' : srv.daysRemaining <= 7 ? '7 Hari' : srv.daysRemaining <= 14 ? '14 Hari' : '30 Hari',
        targetMenu: 'vehicle-maintenance',
      });
    }
  }

  const pendingWashSchedules = (db.vehicleWash ?? [])
    .filter((w) => w.status !== 'Selesai' && Boolean(w.washDate))
    .map((w) => ({
      id: w.id,
      vehicleCode: w.vehicleCode,
      vehicleName: w.vehicleName,
      plateNumber: w.plateNumber,
      washType: w.washType,
      dueDate: w.washDate,
      daysRemaining: diffDaysFromDate(w.washDate),
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  for (const w of pendingWashSchedules) {
    fleetAlerts.push({
      id: `wash-${w.id}`,
      kind: 'Pencucian',
      vehicleCode: w.vehicleCode,
      vehicleName: w.vehicleName,
      plateNumber: w.plateNumber,
      title: `Pencucian ${w.vehicleName || w.plateNumber} — ${w.washType}`,
      dueDate: w.dueDate,
      daysRemaining: w.daysRemaining,
      tier: w.daysRemaining < 0 ? 'Overdue' : w.daysRemaining <= 7 ? '7 Hari' : w.daysRemaining <= 14 ? '14 Hari' : '30 Hari',
      targetMenu: 'vehicle-maintenance',
    });
  }

  for (const tax of [...pendingKirSchedules, ...pendingTaxOnlySchedules, ...pendingGpsSchedules]) {
    if (tax.daysRemaining < 0) overdueTaxesCount += 1;
    else if (tax.daysRemaining <= 30) upcomingTaxesCount += 1;

    if (tax.daysRemaining <= 30) {
      const isKir = pendingKirSchedules.some((k) => k.id === tax.id);
      const isGps = 'isGps' in tax && Boolean(tax.isGps);
      fleetAlerts.push({
        id: `tax-${tax.id}`,
        kind: isKir ? 'KIR' : isGps ? 'GPS' : 'Pajak',
        vehicleCode: tax.vehicleCode,
        vehicleName: tax.vehicleName,
        plateNumber: tax.plateNumber,
        title: `${isKir ? 'Uji KIR' : isGps ? 'Perizinan GPS' : 'Pajak Kendaraan'} ${tax.vehicleName} (${tax.plateNumber})`,
        dueDate: tax.dueDate,
        daysRemaining: tax.daysRemaining,
        tier: tax.daysRemaining < 0 ? 'Overdue' : tax.daysRemaining <= 7 ? '7 Hari' : tax.daysRemaining <= 14 ? '14 Hari' : '30 Hari',
        targetMenu: 'vehicle-tax',
      });
    }
  }

  const simRenewalAlerts: SimRenewalAlertItem[] = [];
  for (const sim of db.driverSims ?? []) {
    if (!sim.expiryDate) continue;
    const days = diffDaysFromDate(sim.expiryDate);
    if (days <= 90) {
      const statusLabel: 'Perpanjangan' | 'Tidak Aktif' = days < 0 ? 'Tidak Aktif' : 'Perpanjangan';
      simRenewalAlerts.push({
        id: sim.id,
        driverName: sim.driverName,
        simType: sim.simType,
        simNumber: sim.simNumber,
        expiryDate: sim.expiryDate,
        daysRemaining: days,
        statusLabel,
      });
      const sev = days < 0 ? 'critical' : days <= 30 ? 'warning' : 'info';
      const titleText =
        days < 0
          ? `SIM Driver Tidak Aktif (${sim.simType}) — ${sim.driverName}`
          : `Perpanjangan ${sim.simType} — ${sim.driverName}`;
      const subtitleText =
        days < 0
          ? `SIM ${sim.simNumber} habis masa berlaku ${Math.abs(days)} hari lalu (${sim.expiryDate})`
          : `SIM ${sim.simNumber} masa berlaku berakhir dalam ${days} hari (${sim.expiryDate})`;
      notifications.push({
        id: `sim-${sim.id}`,
        type: 'tax',
        severity: sev,
        title: titleText,
        subtitle: subtitleText,
        dueDate: sim.expiryDate,
        targetMenu: 'driver-sim',
      });
      if (days <= 90) {
        warningList.push({
          id: `warn-sim-${sim.id}`,
          title: titleText,
          detail: subtitleText,
          category: 'SIM Driver',
          ruleLabel: statusLabel,
          severity: days < 0 ? 'critical' : 'warning',
          dueDate: sim.expiryDate,
          targetMenu: 'driver-sim',
        });
      }
    }
  }
  simRenewalAlerts.sort((a, b) => a.daysRemaining - b.daysRemaining);

  for (const a of fleetAlerts.slice(0, 6)) {
    if (notifiedDueServiceIds.has(a.id)) continue;
    const sev = a.daysRemaining < 0 ? 'critical' : a.daysRemaining <= 14 ? 'warning' : 'info';
    notifications.push({
      id: a.id,
      type: a.kind === 'Servis' ? 'service' : 'tax',
      severity: sev,
      title: a.title,
      subtitle: `${a.kind} · Sisa ${a.daysRemaining} hari`,
      dueDate: a.dueDate,
      targetMenu: a.targetMenu,
    });
    if (sev === 'critical' || sev === 'warning') {
      warningList.push({
        id: `warn-${a.id}`,
        title: a.title,
        detail: `${a.kind} jatuh tempo ${a.dueDate} (${a.daysRemaining < 0 ? `terlambat ${Math.abs(a.daysRemaining)} hari` : `${a.daysRemaining} hari lagi`})`,
        category: a.kind,
        ruleLabel: a.daysRemaining < 0 ? 'Terlambat' : 'Belum Terlaksana',
        severity: sev,
        dueDate: a.dueDate,
        plateNumber: a.plateNumber,
        targetMenu: a.targetMenu,
      });
    }
  }

  const activeTours = filterActiveFacilityTours(db.facilityTours);
  const completedTours = db.facilityTours.filter((t) => t.status === 'Selesai');
  for (const t of activeTours.slice(0, 4)) {
    notifications.push({
      id: `ft-${t.id}`,
      type: 'facility-tour',
      severity: t.priority === 'Tinggi' ? 'warning' : 'info',
      title: t.findingTitle,
      subtitle: `${t.area} · ${t.divisionScope}`,
      dueDate: t.dueDate,
      targetMenu: 'dashboard-facility-tour',
    });
    const tourDays = t.dueDate ? diffDaysFromDate(t.dueDate) : 999;
    warningList.push({
      id: `warn-tour-${t.id}`,
      title: `Facility Tour Belum Selesai — ${t.findingTitle}`,
      detail: `${t.area} · ${t.responsibleUnit || t.divisionScope} · Due ${t.dueDate}`,
      category: 'Facility Tour',
      ruleLabel: tourDays < 0 ? 'Terlambat' : 'Belum Terlaksana',
      severity: tourDays < 0 || t.priority === 'Tinggi' ? 'critical' : 'warning',
      dueDate: t.dueDate,
      targetMenu: 'dashboard-facility-tour',
    });
  }

  // Active overdue or unfinished work programs appear in Warning List until completed ('Selesai')
  const activeWorkProgramsList = filterActiveWorkPrograms(db.workPrograms);
  for (const wp of activeWorkProgramsList) {
    if (wp.targetDate && diffDaysFromDate(wp.targetDate) < 0) {
      warningList.push({
        id: `warn-prog-${wp.id}`,
        title: `Program Kerja Melewati Target — ${wp.title}`,
        detail: `${wp.divisionScope} · Target ${wp.targetDate} (${wp.progressPct}%)`,
        category: 'Monthly Work Program',
        ruleLabel: 'Belum Terlaksana',
        severity: 'warning',
        dueDate: wp.targetDate,
        targetMenu: 'dashboard-work-program',
      });
    }
  }

  // Open non-compliant inspections (< 100%) appear in Warning List until Closed
  for (const ins of db.inspections) {
    if (ins.status !== 'Closed' && ins.score < 100) {
      warningList.push({
        id: `warn-insp-${ins.id}`,
        title: `Temuan Inspeksi ${ins.inspectionType} Belum Ditutup (${ins.score}%)`,
        detail: `${ins.location} · ${ins.findings || 'Perlu tindak lanjut perbaikan'}`,
        category: 'Inspeksi GA',
        ruleLabel: 'Tidak Sesuai',
        severity: 'warning',
        dueDate: ins.dueDate,
        targetMenu:
          ins.inspectionType === 'Daily'
            ? 'inspection-daily'
            : ins.inspectionType === 'Monthly'
              ? 'inspection-monthly'
              : 'inspection-weekly',
      });
    }
  }

  // Incomplete Mortuary Form Logbook & Informasi Petugas records appear in Dashboard Warning List until all required fields are completed
  const legacyMortuarySeedIds = new Set(['mor-01', 'mor-02', 'mor-03', 'mrt-1']);
  for (const mrt of db.mortuary) {
    const hasDetails = Boolean(mrt.details && Object.keys(mrt.details).length > 0);
    if (legacyMortuarySeedIds.has(mrt.id) && !hasDetails && mrt.completionStatus === 'Selesai') {
      continue;
    }
    const missing = getMortuaryMissingFields(
      mrt.details,
      hasDetails
        ? undefined
        : {
            referenceNumber: mrt.referenceNumber,
            unit: mrt.unit,
            responsibleStaff: mrt.responsibleStaff,
          },
    );
    if (missing.length > 0) {
      const patientName = mrt.details?.patientName?.trim() || '';
      const roomLabel = mrt.details?.fromRoom?.trim() || mrt.unit || 'Kamar Jenazah MHKN';
      const previewMissing = missing.slice(0, 5).join(', ');
      const suffix = missing.length > 5 ? `, +${missing.length - 5} kolom lainnya` : '';
      warningList.push({
        id: `warn-mrt-${mrt.id}`,
        title: `Form Logbook & Informasi Petugas ${mrt.registrationId}${patientName ? ` (${patientName})` : ''} Belum Lengkap`,
        detail: `${missing.length} kolom belum dilengkapi: ${previewMissing}${suffix} · Ruangan: ${roomLabel}`,
        category: 'Pengelolaan Kamar Jenazah (Mortuary)',
        ruleLabel: `Belum Lengkap (${missing.length})`,
        severity: 'critical',
        dueDate: mrt.recordDate || today,
        targetMenu: 'mortuary-history',
      });
    }
  }

  // Division daily checklists marked 'tidak_sesuai' today appear in Warning List until fixed to 'sesuai'
  if (typeof window !== 'undefined') {
    const divTargets: Array<{ key: 'security' | 'linen' | 'cleaning'; label: string; menu: ErpMenuId }> = [
      { key: 'security', label: 'Security', menu: 'div-security-patrol' },
      { key: 'linen', label: 'Linen & Laundry', menu: 'linen' },
      { key: 'cleaning', label: 'Cleaning Service', menu: 'div-cleaning-sweeping' },
    ];
    for (const div of divTargets) {
      try {
        const raw = window.localStorage.getItem(`mhkn_ga_div_checklist_v1_${div.key}_${today}`);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as {
          answers?: Record<string, Record<string, { status?: string; note?: string }>>;
        };
        let nonCompliantCount = 0;
        const answersByShift = parsed.answers ?? {};
        for (const shiftMap of Object.values(answersByShift)) {
          for (const ans of Object.values(shiftMap ?? {})) {
            if (ans?.status === 'tidak_sesuai') nonCompliantCount += 1;
          }
        }
        if (nonCompliantCount > 0) {
          warningList.push({
            id: `warn-div-chk-${div.key}-${today}`,
            title: `${nonCompliantCount} Item Checklist ${div.label} Tidak Sesuai`,
            detail: `Ditemukan ${nonCompliantCount} item berstatus "Tidak Sesuai" pada checklist harian ${today}. Segera tindak lanjuti agar hilang dari daftar peringatan.`,
            category: `Checklist ${div.label}`,
            ruleLabel: 'Tidak Sesuai',
            severity: 'warning',
            dueDate: today,
            targetMenu: div.menu,
          });
        }
      } catch {
        // ignore storage parse error
      }
    }
  }

  const operationalToday = getOperationalDateIso();
  const fleetDailyUnits: DashboardFleetDailyUnitStatus[] = db.vehicles.map((v, idx) => {
    const kind: 'mobil' | 'ambulance' | 'motor' =
      v.vehicleType === 'Ambulance' ? 'ambulance' : v.vehicleType === 'Motor' ? 'motor' : 'mobil';
    const logsToday = db.fleetOperationalLogs.filter(
      (l) => l.logDate === operationalToday && l.plateNumber === v.plateNumber,
    );
    return {
      plateNumber: v.plateNumber,
      vehicleLabel: v.name,
      kind,
      column: idx < 4 ? 1 : 2,
      shifts: {
        P: logsToday.some((l) => l.shift === 'P'),
        S: logsToday.some((l) => l.shift === 'S'),
        M: logsToday.some((l) => l.shift === 'M'),
      },
    };
  });

  const pCount = fleetDailyUnits.filter((u) => u.shifts.P).length;
  const sCount = fleetDailyUnits.filter((u) => u.shifts.S).length;
  const mCount = fleetDailyUnits.filter((u) => u.shifts.M).length;
  const activeShiftKey = getCurrentTransportationShift();
  const activeShiftWindow =
    TRANSPORTATION_SHIFT_WINDOWS.find((w) => w.key === activeShiftKey) ?? TRANSPORTATION_SHIFT_WINDOWS[2];
  const uncheckedActiveShiftUnits = fleetDailyUnits.filter((u) => !u.shifts[activeShiftKey]);
  const pendingVehicleCount = uncheckedActiveShiftUnits.length;

  // Real-time Warning List entry for unchecked operational vehicles on active shift
  // Automatically removed as soon as all vehicles for the active shift are checked!
  if (uncheckedActiveShiftUnits.length > 0) {
    const previewPlates = uncheckedActiveShiftUnits
      .slice(0, 4)
      .map((u) => u.plateNumber)
      .join(', ');
    const extraCount = uncheckedActiveShiftUnits.length - 4;
    const plateDetail =
      extraCount > 0 ? `${previewPlates} +${extraCount} unit lainnya` : previewPlates;

    warningList.unshift({
      id: `warn-fleet-shift-${activeShiftKey}-${today}`,
      title: `${uncheckedActiveShiftUnits.length} Kendaraan Belum Diceklis — Shift ${activeShiftWindow.label} (${activeShiftWindow.windowText})`,
      detail: plateDetail,
      category: 'Operational Checklist',
      ruleLabel: 'Belum Terlaksana',
      severity: 'critical',
      dueDate: today,
      targetMenu: 'dashboard-operational-checklist',
    });

    notifications.unshift({
      id: `notif-fleet-shift-${activeShiftKey}-${today}`,
      type: 'service',
      severity: 'critical',
      title: `${uncheckedActiveShiftUnits.length} Kendaraan Belum Diceklis`,
      subtitle: `Shift ${activeShiftWindow.label} (${activeShiftWindow.windowText}) · ${plateDetail}`,
      dueDate: today,
      targetMenu: 'dashboard-operational-checklist',
    });
  }

  const physicalRoomDefs = db.meetingRooms.filter((rm) => rm.id !== 'mr-waiting');
  const waitingRoomDef: MeetingRoomDef = db.meetingRooms.find((rm) => rm.id === 'mr-waiting') ?? {
    id: 'mr-waiting',
    roomCode: 'MR-WAIT',
    name: 'Waiting Meeting Room',
    floor: 'List Waiting Meeting Room',
    capacity: 0,
  };

  const buildRoomWithSchedule = (rm: MeetingRoomDef) => {
    const rmBookings = db.meetingBookings.filter(
      (b) => b.roomId === rm.id && b.bookingDate === selMeetingDate,
    );
    const defaultSlots = ['08:00 - 10:00', '10:00 - 12:00', '13:00 - 15:00', '15:00 - 17:00'];
    const slots = defaultSlots.map((slotLabel) => {
      const matched = rmBookings.find((b) => b.slotLabel === slotLabel);
      if (matched) {
        return {
          slotLabel,
          bookingId: matched.id,
          status: 'Terpakai' as const,
          title: matched.title,
          organizer: matched.organizer,
          divisionScope: matched.divisionScope,
          notes: matched.notes,
          targetRoomName: matched.targetRoomName,
        };
      }
      return {
        slotLabel,
        bookingId: null,
        status: 'Tersedia' as const,
        title: '',
        organizer: '',
        divisionScope: '',
      };
    });
    return {
      ...rm,
      slots,
      bookings: rmBookings,
    };
  };

  const physicalRooms = physicalRoomDefs.map(buildRoomWithSchedule);
  const waitingRoomEntry = buildRoomWithSchedule(waitingRoomDef);
  const rooms = [...physicalRooms, waitingRoomEntry];

  const usedRooms = physicalRooms.filter((r) => isMeetingRoomUsedForDate(r.bookings ?? [], selMeetingDate)).length;
  const totalSlots = physicalRooms.reduce((sum, r) => sum + r.slots.length, 0);
  const usedSlots = physicalRooms.reduce((sum, r) => sum + r.slots.filter((s) => s.status === 'Terpakai').length, 0);

  const budgetByDiv = new Map<string, { allocated: number; realized: number }>();
  for (const b of db.budgets) {
    const cur = budgetByDiv.get(b.divisionName) ?? { allocated: 0, realized: 0 };
    cur.allocated += Number(b.allocatedAmount) || 0;
    cur.realized += Number(b.realizedAmount) || 0;
    budgetByDiv.set(b.divisionName, cur);
  }
  const budgetDivisions = Array.from(budgetByDiv.entries()).map(([divisionName, val]) => ({
    divisionName,
    allocatedAmount: val.allocated,
    realizedAmount: val.realized,
    remainingAmount: Math.max(0, val.allocated - val.realized),
    utilizationRate: val.allocated > 0 ? Math.round((val.realized / val.allocated) * 100) : 0,
  }));
  const totalBudget = budgetDivisions.reduce((s, d) => s + d.allocatedAmount, 0);
  const totalActual = budgetDivisions.reduce((s, d) => s + d.realizedAmount, 0);

  const nearestSrv = pendingMaintSchedules[0] ?? null;
  const nearestWash = pendingWashSchedules[0] ?? null;
  const nearestKir = pendingKirSchedules[0] ?? null;
  const nearestTax = pendingTaxOnlySchedules[0] ?? null;
  const nearestGps = pendingGpsSchedules[0] ?? null;

  // ==================== OPERASIONAL KENDARAAN UNIFIED NOTIFICATION HUB ====================
  // Hanya menampilkan notifikasi dari menu Driver & Transport:
  // 1) Ceklist Kendaraan Operasional (jadwal 1 hari pada harinya)
  // 2) Servis Kendaraan (+9.000 km / 3 bulan untuk Mobil & Ambulance; +1.000 km / 1 bulan untuk Motor)
  // 3) Pembersihan Kendaraan (Mingguan jam 21.00 pada tanggal pelaksanaan; Rutin 1x/Bulan H-1)
  const nowRef = new Date();
  const currentHour = nowRef.getHours();
  const isWashNightWindow = currentHour >= 21 || currentHour < 6;
  const operasionalKendaraanNotifications: OperasionalKendaraanNotificationItem[] = [];
  const formatDdMmYyLocal = (iso: string | undefined): string => {
    if (!iso) return '-';
    const parts = iso.slice(0, 10).split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}` : iso;
  };
  const formatDayCountText = (daysRemaining: number): string => {
    if (daysRemaining === 0) return 'Hari ini';
    if (daysRemaining < 0) return `Terlambat ${Math.abs(daysRemaining)} hari`;
    return `${daysRemaining} hari lagi`;
  };

  // 1. Ceklist Kendaraan Operasional (jadwal 1 hari pada harinya — shift berjalan atau sudah lewat hari ini, hilang bila selesai semua)
  for (const win of TRANSPORTATION_SHIFT_WINDOWS) {
    const phase = getTransportationShiftPhase(win.key, nowRef);
    if (phase !== 'active' && phase !== 'elapsed') continue;
    const unchecked = fleetDailyUnits.filter((u) => !u.shifts[win.key]);
    if (unchecked.length === 0) continue;
    operasionalKendaraanNotifications.push({
      id: `ok-chk-${win.key}-${today}`,
      category: 'Checklist',
      title: `Checklist ${win.label} (${win.windowText})`,
      subtitle: `${formatDdMmYyLocal(today)} · ${unchecked.length}/${totalVehicles} belum diceklis`,
      badgeText: `${unchecked.length} Belum`,
      severity: 'critical',
      dueDate: today,
      daysRemaining: 0,
      targetMenu: 'dashboard-operational-checklist',
      shiftKey: win.key,
    });
  }

  // 2. Servis Kendaraan:
  //    - Mobil & Ambulance: sync odometer >= +9.000 km dari servis sebelumnya ATAU jadwal servis <= 3 bulan (90 hari)
  //    - Motor: sync odometer >= +1.000 km dari servis sebelumnya ATAU jadwal servis <= 1 bulan (30 hari)
  const maxChecklistOdoByPlate = new Map<string, number>();
  for (const log of db.fleetOperationalLogs ?? []) {
    const odo = Number(log.odometer) || 0;
    if (odo <= 0) continue;
    const normPlate = log.plateNumber.trim().toUpperCase();
    const prev = maxChecklistOdoByPlate.get(normPlate) ?? 0;
    if (odo > prev) maxChecklistOdoByPlate.set(normPlate, odo);
  }

  const latestCompletedOdoByPlate = new Map<string, number>();
  for (const m of db.vehicleMaintenance) {
    if (!isMaintenanceCompletedStatus(m.status)) continue;
    const odo = Number(m.odometer) || 0;
    if (odo <= 0) continue;
    const normPlate = m.plateNumber.trim().toUpperCase();
    const prev = latestCompletedOdoByPlate.get(normPlate) ?? 0;
    if (odo > prev) latestCompletedOdoByPlate.set(normPlate, odo);
  }

  const notifiedServiceVehicleKeys = new Set<string>();
  for (const v of db.vehicles) {
    const normPlate = v.plateNumber.trim().toUpperCase();
    const thresholdKm = getServiceOdometerAlertThresholdKm(`${v.vehicleType || ''} ${v.name || ''}`);
    const baselineOdo = Math.max(
      typeof v.lastServiceOdometer === 'number' ? v.lastServiceOdometer : 0,
      latestCompletedOdoByPlate.get(normPlate) ?? 0,
    );
    const currentOdo = Math.max(
      Number(v.currentOdometer) || 0,
      maxChecklistOdoByPlate.get(normPlate) ?? 0,
    );
    const deltaKm = Math.max(0, currentOdo - baselineOdo);
    const hasCompletedLatest = db.vehicleMaintenance.some(
      (m) =>
        (m.vehicleId === v.id || m.plateNumber.trim().toUpperCase() === normPlate) &&
        isMaintenanceCompletedStatus(m.status) &&
        m.odometer >= currentOdo &&
        currentOdo > 0,
    );
    if (baselineOdo > 0 && deltaKm >= thresholdKm && !hasCompletedLatest) {
      const vKey = v.id || normPlate;
      notifiedServiceVehicleKeys.add(vKey);
      notifiedServiceVehicleKeys.add(normPlate);
      operasionalKendaraanNotifications.push({
        id: `ok-srv-odo-${vKey}`,
        category: 'Servis',
        title: `Servis ${v.name} (${v.plateNumber})`,
        subtitle: `KM +${deltaKm.toLocaleString('id-ID')} / ${thresholdKm.toLocaleString('id-ID')} km`,
        badgeText: `${deltaKm.toLocaleString('id-ID')} KM`,
        severity: 'critical',
        plateNumber: v.plateNumber,
        targetMenu: 'vehicle-maintenance',
      });
    }
  }

  for (const srv of pendingMaintSchedules) {
    const normSrvPlate = srv.plateNumber.trim().toUpperCase();
    const vObj = db.vehicles.find(
      (v) => v.id === srv.vehicleId || v.plateNumber.trim().toUpperCase() === normSrvPlate,
    );
    const vKey = srv.vehicleId || normSrvPlate;
    if (notifiedServiceVehicleKeys.has(vKey) || notifiedServiceVehicleKeys.has(normSrvPlate)) continue;

    const typeOrName = vObj?.vehicleType || srv.vehicleName || '';
    const thresholdKm = getServiceOdometerAlertThresholdKm(typeOrName);
    const intervalKm = getServiceOdometerIntervalKm(typeOrName);
    const remainingKmTrigger = Math.max(0, intervalKm - thresholdKm);
    const windowDays = getServiceDateAlertWindowDays(typeOrName);
    const baselineOdo = Math.max(
      typeof vObj?.lastServiceOdometer === 'number' ? vObj.lastServiceOdometer : 0,
      latestCompletedOdoByPlate.get(normSrvPlate) ?? 0,
    );
    const curOdo = Math.max(
      Number(vObj?.currentOdometer ?? srv.odometer) || 0,
      maxChecklistOdoByPlate.get(normSrvPlate) ?? 0,
    );
    const deltaKm = Math.max(0, curOdo - baselineOdo);
    const nextOdo = Number(srv.nextServiceOdometer) || 0;
    const odoTriggered =
      (baselineOdo > 0 && deltaKm >= thresholdKm) ||
      (nextOdo > 0 && curOdo > 0 && nextOdo - curOdo <= remainingKmTrigger);
    const dateTriggered = Boolean(srv.dueDate) && srv.daysRemaining <= windowDays;

    if (!srv.isDueActive && !odoTriggered && !dateTriggered) continue;

    const isCritical =
      srv.isDueActive || (Boolean(srv.dueDate) && srv.daysRemaining <= 0) || odoTriggered;

    notifiedServiceVehicleKeys.add(vKey);
    notifiedServiceVehicleKeys.add(normSrvPlate);

    const subtitle = srv.isDueActive
      ? `Jatuh tempo servis · ${curOdo.toLocaleString('id-ID')} km`
      : odoTriggered && (!srv.dueDate || srv.daysRemaining > windowDays)
        ? nextOdo > 0
          ? `KM ${curOdo.toLocaleString('id-ID')} / ${nextOdo.toLocaleString('id-ID')} km`
          : `KM +${deltaKm.toLocaleString('id-ID')} / ${thresholdKm.toLocaleString('id-ID')} km`
        : `${formatDdMmYyLocal(srv.dueDate)} · ${formatDayCountText(srv.daysRemaining)}`;

    operasionalKendaraanNotifications.push({
      id: `ok-srv-date-${srv.id}`,
      category: 'Servis',
      title: `Servis ${srv.vehicleName} (${srv.plateNumber})`,
      subtitle,
      badgeText: srv.isDueActive
        ? 'Jatuh Tempo'
        : odoTriggered && (!srv.dueDate || srv.daysRemaining > windowDays)
          ? nextOdo > 0
            ? `Sisa ${Math.max(0, nextOdo - curOdo).toLocaleString('id-ID')} KM`
            : `+${deltaKm.toLocaleString('id-ID')} KM`
          : srv.daysRemaining === 0
            ? 'Hari Ini'
            : srv.daysRemaining < 0
              ? `Terlambat ${Math.abs(srv.daysRemaining)} hr`
              : `H-${srv.daysRemaining}`,
      severity: isCritical ? 'critical' : 'info',
      ...(srv.dueDate ? { dueDate: srv.dueDate } : {}),
      daysRemaining: srv.isDueActive ? -1 : srv.dueDate ? srv.daysRemaining : 0,
      plateNumber: srv.plateNumber,
      targetMenu: 'vehicle-maintenance',
    });
  }

  // 3. Pembersihan Kendaraan di notifikasi Operasional Kendaraan (menu Dashboard):
  //    - Mingguan: muncul pukul 21.00 pada hari tanggal pelaksanaan (s.d. 06.00 esoknya jika belum selesai)
  //    - Rutin (1x/Bulan): muncul 1 hari sebelumnya (H-1) dari tanggal pelaksanaan (tetap tampil s.d. terlaksana)
  const dailyFindings: FleetFindingItem[] = [];
  const weeklyFindings: FleetFindingItem[] = [];
  const periodikFindings: FleetFindingItem[] = [];

  for (const w of pendingWashSchedules) {
    const rawType = (w.washType || '').trim();
    const isWeekly = /minggu|weekly|^m[1-4]$/i.test(rawType);
    if (isWeekly) {
      const inWeeklyWindow =
        isWashNightWindow &&
        (w.daysRemaining === 0 || (currentHour < 6 && w.daysRemaining === -1));
      if (inWeeklyWindow) {
        operasionalKendaraanNotifications.push({
          id: `ok-wash-w-${w.id}`,
          category: 'Pencucian',
          title: `Cuci ${w.vehicleName || w.plateNumber} (${w.plateNumber})`,
          subtitle: `${formatDdMmYyLocal(w.dueDate)} · Pencucian ${/^m([1-3])$/i.test(rawType) ? `Minggu ${rawType.slice(1)}` : 'Mingguan'} · 21.00 · Hari ini`,
          badgeText: 'Malam Ini',
          severity: 'critical',
          dueDate: w.dueDate,
          daysRemaining: w.daysRemaining,
          plateNumber: w.plateNumber,
          targetMenu: 'vehicle-maintenance',
        });
      }
      // Jika tidak dilaksanakan & sudah lewat hari -> masuk Temuan Weekly
      if (w.daysRemaining < 0 && !(currentHour < 6 && w.daysRemaining === -1)) {
        weeklyFindings.push({
          id: `find-w-wash-${w.id}`,
          period: 'weekly',
          category: 'Pencucian Kendaraan',
          date: w.dueDate,
          plateNumber: w.plateNumber,
          vehicleLabel: w.vehicleName || w.plateNumber,
          detail: `Jadwal pencucian ${w.washType} belum dilaksanakan (terlewat ${Math.abs(w.daysRemaining)} hari).`,
          targetMenu: 'vehicle-maintenance',
        });
      }
    } else {
      // Temuan monthly (Rutin 1x Perbulan) masuk kolom Periodik.
      if (w.daysRemaining < 0) {
        periodikFindings.push({
          id: `find-p-wash-${w.id}`,
          period: 'periodik',
          category: 'Pencucian Kendaraan',
          date: w.dueDate,
          plateNumber: w.plateNumber,
          vehicleLabel: w.vehicleName || w.plateNumber,
          detail: `Jadwal pencucian ${w.washType} belum dilaksanakan (terlewat ${Math.abs(w.daysRemaining)} hari).`,
          targetMenu: 'vehicle-maintenance',
        });
      }
      if (w.daysRemaining <= 1) {
        // Rutin/Bulanan: tampil mulai H-1 (1 hari sebelum tanggal pelaksanaan), tetap tampil bila terlewat.
        operasionalKendaraanNotifications.push({
          id: `ok-wash-m-${w.id}`,
          category: 'Pencucian',
          title: `Cuci ${w.vehicleName || w.plateNumber} (${w.plateNumber})`,
          subtitle: `${formatDdMmYyLocal(w.dueDate)} · Pencucian Rutinitas · ${formatDayCountText(w.daysRemaining)}`,
          badgeText:
            w.daysRemaining < 0
              ? 'Terlewat'
              : w.daysRemaining === 0
                ? 'Hari Ini'
                : `H-${w.daysRemaining}`,
          severity: w.daysRemaining <= 0 ? 'critical' : 'info',
          dueDate: w.dueDate,
          daysRemaining: w.daysRemaining,
          plateNumber: w.plateNumber,
          targetMenu: 'vehicle-maintenance',
        });
      }
    }
  }

  // Kartu pemeriksaan Ambulance belum lengkap: TTD Kanit/PJ IGD belum terisi.
  // Selama shift belum terlewat -> notifikasi Dashboard Operasional Kendaraan;
  // jika waktu shift sudah terlewat -> masuk Temuan Daily.
  for (const log of [...(db.fleetOperationalLogs ?? []), ...(db.vehicleHygieneLogs ?? [])]) {
    if (log.vehicleCategory !== 'Ambulance' || log.igdSignatureData) continue;
    const win = TRANSPORTATION_SHIFT_WINDOWS.find((w) => w.key === log.shift);
    const shiftPassed =
      log.logDate < operationalToday ||
      (log.logDate === operationalToday &&
        getTransportationShiftPhase(log.shift, nowRef) === 'elapsed');
    if (shiftPassed) {
      dailyFindings.push({
        id: `find-d-igd-${log.id}`,
        period: 'daily',
        category: 'Checklist Monitoring',
        date: log.logDate,
        plateNumber: log.plateNumber,
        vehicleLabel: log.vehicleBrand || log.plateNumber,
        detail: `Kartu pemeriksaan Ambulance Shift ${win?.label ?? log.shift} (${win?.windowText ?? ''}) belum lengkap: Kanit/PJ IGD belum melakukan tanda tangan digital.`,
        shiftKey: log.shift,
        targetMenu: 'dashboard-operational-checklist',
      });
    } else {
      operasionalKendaraanNotifications.push({
        id: `ok-igd-${log.id}`,
        category: 'Checklist',
        title: `Kartu Pemeriksaan Ambulance Belum Lengkap (${log.plateNumber})`,
        subtitle: `${formatDdMmYyLocal(log.logDate)} · Shift ${win?.label ?? log.shift} · Kanit/PJ IGD belum melakukan tanda tangan`,
        badgeText: 'Belum Lengkap',
        severity: 'critical',
        dueDate: log.logDate,
        daysRemaining: 0,
        plateNumber: log.plateNumber,
        targetMenu: 'dashboard-operational-checklist',
        shiftKey: log.shift,
      });
    }
  }

  // Temuan Daily: Checklist Monitoring Kendaraan yang terlewat (kemarin + tanggal sebelumnya s/d H-7 yang punya aktivitas log)
  const loggedDatesSet = new Set(db.fleetOperationalLogs.map((l) => l.logDate));
  const checkDatesForFindings: string[] = [];
  for (let delta = 1; delta <= 7; delta++) {
    const dStr = addDaysIso(today, -delta);
    if (delta === 1 || loggedDatesSet.has(dStr)) {
      checkDatesForFindings.push(dStr);
    }
  }
  for (const fDate of checkDatesForFindings) {
    for (const v of db.vehicles) {
      for (const win of TRANSPORTATION_SHIFT_WINDOWS) {
        const done = db.fleetOperationalLogs.some(
          (l) => l.logDate === fDate && l.plateNumber === v.plateNumber && l.shift === win.key,
        );
        if (!done) {
          dailyFindings.push({
            id: `find-d-${fDate}-${v.plateNumber}-${win.key}`,
            period: 'daily',
            category: 'Checklist Monitoring',
            date: fDate,
            plateNumber: v.plateNumber,
            vehicleLabel: v.name,
            detail: `Checklist Shift ${win.label} (${win.windowText}) tidak dilaksanakan pada tanggal ${fDate}.`,
            shiftKey: win.key,
            targetMenu: 'dashboard-operational-checklist',
          });
        }
      }
    }
  }

  // Temuan Periodik (pekerjaan bulanan/periodik seluruh menu Driver & Transport):
  // pencucian Rutin (di atas), servis kendaraan, pajak, uji KIR, dan GPS yang terlewat.
  for (const srv of pendingMaintSchedules) {
    if (srv.daysRemaining < 0 || srv.isDueActive) {
      periodikFindings.push({
        id: `find-p-servis-${srv.id}`,
        period: 'periodik',
        category: 'Servis Kendaraan',
        date: srv.dueDate || today,
        plateNumber: srv.plateNumber,
        vehicleLabel: srv.vehicleName || srv.plateNumber,
        detail: srv.isDueActive
          ? 'Servis kendaraan jatuh tempo dan belum dilaksanakan.'
          : `Jadwal servis kendaraan belum dilaksanakan (terlewat ${Math.abs(srv.daysRemaining)} hari).`,
        targetMenu: 'vehicle-maintenance',
      });
    }
  }
  for (const t of [...pendingTaxOnlySchedules, ...pendingKirSchedules, ...pendingGpsSchedules]) {
    if (t.daysRemaining < 0) {
      const kind = pendingKirSchedules.some((x) => x.id === t.id)
        ? 'Uji KIR'
        : pendingGpsSchedules.some((x) => x.id === t.id)
          ? 'GPS'
          : 'Pajak Kendaraan';
      periodikFindings.push({
        id: `find-p-tax-${t.id}`,
        period: 'periodik',
        category: kind,
        date: t.dueDate,
        plateNumber: t.plateNumber,
        vehicleLabel: t.vehicleName || t.plateNumber,
        detail: `${kind} belum dilaksanakan (terlewat ${Math.abs(t.daysRemaining)} hari).`,
        targetMenu: 'vehicle-maintenance',
      });
    }
  }

  const sevRank: Record<'critical' | 'warning' | 'info', number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  operasionalKendaraanNotifications.sort((a, b) => {
    const sr = sevRank[a.severity] - sevRank[b.severity];
    if (sr !== 0) return sr;
    return (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999);
  });

  return {
    kpis: {
      totalAssets,
      totalAssetValue,
      totalVehicles,
      availableVehicles,
      parkingRevenueNet,
      parkingRevenuePrev: Math.round(parkingRevenueNet * 0.94),
      auditCompletionRate: auditSum.completionRate,
      completedAudits: auditSum.completedAudits,
      totalAudits: auditSum.totalAudits,
      upcomingServicesCount,
      overdueServicesCount,
      upcomingTaxesCount,
      overdueTaxesCount,
    },
    charts: {
      parkingMonthly: [
        { label: 'Sep', net: 118_500_000, gross: 124_000_000, transactions: 7420 },
        { label: 'Okt', net: 126_200_000, gross: 131_800_000, transactions: 7910 },
        { label: 'Nov', net: 132_400_000, gross: 138_000_000, transactions: 8240 },
        { label: 'Des', net: Math.max(parkingRevenueNet, 129_800_000), gross: Math.max(parkingRevenueNet + 5_000_000, 135_200_000), transactions: 8100 },
      ],
      parkingDaily: db.parkingTransactions.slice(0, 7).map((t) => ({
        label: t.txDate.slice(5),
        net: t.netRevenue,
        cash: t.cashPayment,
        nonCash: t.nonCashPayment,
      })),
      vehicleStatus: [
        { label: 'Available', count: db.vehicles.filter((v) => v.status === 'Available').length, color: '#10b981' },
        { label: 'In Use', count: db.vehicles.filter((v) => v.status === 'In Use').length, color: '#3b82f6' },
        { label: 'Maintenance', count: db.vehicles.filter((v) => v.status === 'Maintenance').length, color: '#f59e0b' },
      ],
      parkingCardStatus: [
        { label: 'Active', count: db.parkingCards.filter((c) => c.status === 'Active').length, color: '#10b981' },
        { label: 'Inactive', count: db.parkingCards.filter((c) => c.status !== 'Active').length, color: '#94a3b8' },
      ],
      accessCardStatus: [
        { label: 'Active', count: db.accessCards.filter((c) => c.status === 'Active').length, color: '#0ea5e9' },
        { label: 'Other', count: db.accessCards.filter((c) => c.status !== 'Active').length, color: '#94a3b8' },
      ],
      auditOverview: {
        completed: auditSum.completedAudits,
        open: auditSum.openAudits,
        overdue: auditSum.overdueAudits,
        inProgress: auditSum.inProgressAudits,
        progressPercentage: auditSum.completionRate,
      },
    },
    vehicles: db.vehicles,
    upcomingActivities: notifications.map((n) => ({
      id: n.id,
      category:
        n.type === 'service'
          ? 'Servis Kendaraan'
          : n.type === 'tax'
            ? 'Pajak Kendaraan'
            : n.type === 'facility-tour'
              ? 'Facility Tour'
              : 'Batas SLA',
      title: n.title,
      subtitle: n.subtitle,
      dueDate: n.dueDate,
      severity: n.severity,
      targetMenu: n.targetMenu,
    })),
    recentActivities: db.activityLogs.slice(0, 15),
    notifications,
    facilityTours: {
      activeItems: activeTours,
      completedItems: completedTours,
      totalCount: db.facilityTours.length,
      completedCount: completedTours.length,
    },
    operationalChecklistMonitor: {
      items: db.operationalChecklists,
      fleetAlerts,
      fleetComplianceSummary: {
        servis: {
          kind: 'Servis',
          title: 'Servis Kendaraan',
          vehicleLabel: nearestSrv?.vehicleName ?? '',
          plateNumber: nearestSrv?.plateNumber ?? '',
          dueDate: nearestSrv?.dueDate ?? '',
          daysRemaining: nearestSrv?.daysRemaining ?? 999,
          scheduledCount: pendingMaintSchedules.length,
          statusLabel:
            pendingMaintSchedules.length === 0
              ? 'Kosong'
              : nearestSrv && nearestSrv.daysRemaining < 0
                ? 'Terlambat'
                : `${pendingMaintSchedules.length} Jadwal`,
          targetMenu: 'vehicle-maintenance',
        },
        pencucian: {
          kind: 'Pencucian',
          title: 'Pencucian Kendaraan',
          vehicleLabel: nearestWash?.vehicleName ?? '',
          plateNumber: nearestWash?.plateNumber ?? '',
          dueDate: nearestWash?.dueDate ?? '',
          daysRemaining: nearestWash?.daysRemaining ?? 999,
          scheduledCount: pendingWashSchedules.length,
          statusLabel:
            pendingWashSchedules.length === 0
              ? 'Kosong'
              : nearestWash && nearestWash.daysRemaining < 0
                ? 'Terlambat'
                : `${pendingWashSchedules.length} Jadwal`,
          targetMenu: 'vehicle-maintenance',
        },
        kir: {
          kind: 'KIR',
          title: 'Uji KIR',
          vehicleLabel: nearestKir?.vehicleName ?? '',
          plateNumber: nearestKir?.plateNumber ?? '',
          dueDate: nearestKir?.dueDate ?? '',
          daysRemaining: nearestKir?.daysRemaining ?? 999,
          scheduledCount: pendingKirSchedules.length,
          statusLabel:
            pendingKirSchedules.length === 0
              ? 'Kosong'
              : nearestKir && nearestKir.daysRemaining < 0
                ? 'Terlambat'
                : `${pendingKirSchedules.length} Jadwal`,
          targetMenu: 'vehicle-tax',
        },
        pajak: {
          kind: 'Pajak',
          title: 'Pajak',
          vehicleLabel: nearestTax?.vehicleName ?? '',
          plateNumber: nearestTax?.plateNumber ?? '',
          dueDate: nearestTax?.dueDate ?? '',
          daysRemaining: nearestTax?.daysRemaining ?? 999,
          scheduledCount: pendingTaxOnlySchedules.length,
          statusLabel:
            pendingTaxOnlySchedules.length === 0
              ? 'Kosong'
              : nearestTax && nearestTax.daysRemaining < 0
                ? 'Terlambat'
                : `${pendingTaxOnlySchedules.length} Jadwal`,
          targetMenu: 'vehicle-tax',
        },
        gps: {
          kind: 'GPS',
          title: 'GPS',
          vehicleLabel: nearestGps?.vehicleName ?? '',
          plateNumber: nearestGps?.plateNumber ?? '',
          dueDate: nearestGps?.dueDate ?? '',
          daysRemaining: nearestGps?.daysRemaining ?? 999,
          scheduledCount: pendingGpsSchedules.length,
          statusLabel:
            pendingGpsSchedules.length === 0
              ? 'Aktif'
              : nearestGps && nearestGps.daysRemaining < 0
                ? 'Terlambat'
                : `${pendingGpsSchedules.length} Jadwal`,
          targetMenu: 'vehicle-tax',
        },
        simRenewalAlerts,
      },
      fleetDailyStatus: {
        date: today,
        pendingVehicleCount,
        totalVehicles,
        shifts: {
          P: { checkedCount: pCount, totalCount: totalVehicles, completed: pCount === totalVehicles && totalVehicles > 0 },
          S: { checkedCount: sCount, totalCount: totalVehicles, completed: sCount === totalVehicles && totalVehicles > 0 },
          M: { checkedCount: mCount, totalCount: totalVehicles, completed: mCount === totalVehicles && totalVehicles > 0 },
        },
        units: fleetDailyUnits,
      },
      operasionalKendaraanNotifications,
      fleetFindings: {
        daily: dailyFindings,
        weekly: weeklyFindings,
        periodik: periodikFindings,
      },
      mortuaryApdFindings: (() => {
        const list: MortuaryApdFindingItem[] = [];
        for (const rec of db.mortuary ?? []) {
          const apdItems = rec.details?.apdItems ?? [];
          for (const it of apdItems) {
            if (it.checked) continue;
            const slug = it.item.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
            list.push({
              id: `mort-log-${rec.id}-${slug}`,
              source: 'logbook',
              recordId: rec.id,
              registrationId: rec.registrationId,
              patientName: rec.details?.patientName?.trim() || '-',
              noRm: rec.details?.noRm?.trim() || rec.referenceNumber || '-',
              date: rec.recordDate || '',
              diseaseType: rec.details?.diseaseType?.trim() || '-',
              itemName: it.item,
              officerName: rec.details?.mortuaryOfficerName?.trim() || rec.responsibleStaff || '-',
            });
          }
        }
        for (const chk of db.mortuaryApdChecklists ?? []) {
          for (const it of chk.items ?? []) {
            if (it.checked) continue;
            const slug = it.item.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
            list.push({
              id: `mort-chk-${chk.id}-${slug}`,
              source: 'checklist',
              recordId: chk.id,
              registrationId: chk.checklistCode,
              patientName: `Shift ${chk.shift}`,
              noRm: chk.checklistCode,
              date: chk.checkDate || '',
              diseaseType: '-',
              itemName: it.item,
              officerName: chk.officerName || chk.inspector || '-',
            });
          }
        }
        return list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      })(),
    },
    workPrograms: {
      currentMonth: turnover.currentMonth,
      nextMonth: turnover.nextMonth,
      isH7Window: turnover.isH7Window,
      daysToNextMonth: turnover.daysToNextMonth,
      activeItems: activeWorkProgramsList,
      allItems: db.workPrograms,
      completedCount: db.workPrograms.filter((w) => w.status === 'Selesai' || w.progressPct >= 100).length,
      nextMonthItems: db.workPrograms.filter((w) => w.monthPeriod === turnover.nextMonth),
    },
    riskRegister: db.risks,
    meetingRooms: {
      selectedDate: selMeetingDate,
      totalSlots,
      usedSlots,
      availableSlots: Math.max(0, totalSlots - usedSlots),
      totalRooms: rooms.length,
      usedRooms,
      availableRooms: Math.max(0, rooms.length - usedRooms),
      rooms,
    },
    budgetMonitoring: {
      currentMonth: turnover.currentMonth,
      totalBudget,
      totalActual,
      remainingBudget: Math.max(0, totalBudget - totalActual),
      utilizationRate: totalBudget > 0 ? Math.round((totalActual / totalBudget) * 100) : 0,
      divisions: budgetDivisions,
    },
    dashboardAccessRules: db.dashboardAccessRules,
    warningList,
  };
}

export function buildPublicPortalSummaryLocal(): PublicPortalSummary {
  const now = new Date();
  const dateLabel = now.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return {
    hospitalName: 'Mayapada Hospital Kuningan',
    address: 'Jl. H. R. Rasuna Said Kav. C-18, Karet Kuningan, Jakarta Selatan 12940',
    dateLabel,
    weather: {
      lokasi: 'Karet Kuningan, Jakarta Selatan',
      kondisi: 'Cerah Berawan',
      suhuC: 30,
      kelembapan: 68,
      angin: '11 km/j',
      peringatan: 'Kondisi operasional lapangan aman & kondusif.',
    },
    divisions: [
      { code: 'GA', title: 'General Affairs (GA)', subtitle: 'Security, Cleaning, Linen, Driver, Hygiene & Aset', kpiLabel: 'Kepatuhan SLA', kpiValue: '96.4%', requiresLogin: true },
      { code: 'FMS', title: 'Facility Management (FMS)', subtitle: 'Utilitas gedung, MEP, HVAC & kelistrikan RS', kpiLabel: 'Uptime Utilitas', kpiValue: '99.8%', requiresLogin: false },
      { code: 'K3L', title: 'K3L & Kesehatan Lingkungan', subtitle: 'Keselamatan kerja, limbah B3 & kesiapan darurat', kpiLabel: 'Zero Incident', kpiValue: '100%', requiresLogin: false },
    ],
    jadwalHarian: [
      { waktu: '07:00 WIB', unit: 'Security & Driver', agenda: 'Serah terima shift pagi, patroli akses darurat & ceklist armada', pic: 'Regu Shift Pagi' },
      { waktu: '08:00 WIB', unit: 'Cleaning & Linen', agenda: 'Distribusi linen bersih paviliun & damp mopping poliklinik', pic: 'Tim Operasional GA' },
      { waktu: '14:00 WIB', unit: 'All Bagian GA', agenda: 'Operan shift siang & verifikasi logbook harian', pic: 'Koordinator GA' },
    ],
    pengumuman: [
      { id: 'ann-1', tanggal: getLocalIsoDate(), unit: 'General Affairs', judul: 'Optimalisasi Checklist Digital 3 Shift & Sinkronisasi Google Sheets', ringkasan: 'Seluruh bagian Security, Linen, dan Cleaning Service kini menggunakan formulir digital terintegrasi PDF & Google Sheets.' },
    ],
  };
}

export function getPublicVehicleCatalog(db: LocalErpDatabase) {
  return db.vehicles.map((v) => ({
    plateNumber: v.plateNumber,
    brandModel: v.name,
    year: String(v.year),
    category: (v.vehicleType === 'Ambulance' ? 'Ambulance' : v.vehicleType === 'Motor' ? 'Motor' : 'Mobil') as VehicleHygieneCategory,
    barcodeId: `MHKN-${v.vehicleCode}`,
  }));
}

export function createSlaRecordLocal(db: LocalErpDatabase, body: Record<string, unknown>, actor: ErpUser | null): SlaRecord {
  const deptId = String(body.departmentId || db.departments[0]?.id || 'dept-ga');
  const deptName =
    String(body.departmentName || '') ||
    db.departments.find((d) => d.id === deptId)?.name ||
    String(body.category || 'General Affairs');
  const reqDate = String(body.requestDate || getLocalIsoDate());
  const targetDate = String(body.targetDate || reqDate);
  const actualDate = body.actualDate ? String(body.actualDate) : null;
  const status = deriveSlaStatus(reqDate, targetDate, actualDate);
  const rec: SlaRecord = {
    id: uid('sla'),
    slaCode: `SLA-${new Date().getFullYear()}-${String(db.slas.length + 1).padStart(3, '0')}`,
    category: String(body.category || 'General Affairs'),
    departmentId: deptId,
    departmentName: deptName,
    requestDate: reqDate,
    targetDate,
    actualDate,
    responsiblePerson: String(body.responsiblePerson || actor?.name || 'Petugas GA'),
    status,
    notes: String(body.notes || ''),
  };
  db.slas.unshift(rec);
  appendActivityLog(db, actor, 'sla', 'CREATE', 'sla', rec.id, `Tambah SLA ${rec.slaCode} (${rec.category})`);
  return rec;
}

export type LocalCollectionKey = 'benefitParkirForms' | 'manpowerSchedules' | 'manpowerCerts' | 'parkingMembers' | 'parkingCardSignatures' | 'assetAudits' | 'accessCardAudits' | 'parkingCardAudits';
const collectionLoadedAtMs = new Map<string, number>();
const collectionLoadedIds = new Map<string, Set<string>>();
export function loadLocalCollection<T>(key: LocalCollectionKey): T[] {
  if (!collectionLoadedAtMs.has(key)) collectionLoadedAtMs.set(key, Date.now());
  const db = loadLocalErpDb();
  const list = (db[key] as unknown as T[]) ?? [];
  const ids = new Set(list.map((r: any) => String(r?.id || '')).filter(Boolean));
  const prev = collectionLoadedIds.get(key);
  // Irisan antar-load: record yang baru tiba setelah load pertama tidak
  // dianggap "sudah terlihat" hanya karena komponen lain memuat ulang.
  collectionLoadedIds.set(key, prev ? new Set(Array.from(prev).filter((id) => ids.has(id))) : ids);
  return list;
}
export function saveLocalCollection<T>(key: LocalCollectionKey, items: T[], deletedIds: string[] = []): void {
  items = (Array.isArray(items) ? items : []).filter(
    (item) => item && typeof item === 'object' && !Array.isArray(item),
  );
  const db = loadLocalErpDb();
  const current = ((db as unknown as Record<string, unknown>)[key] as Array<Record<string, unknown>>) ?? [];
  const itemIds = new Set(items.map((r: any) => String(r?.id || '')));
  const loadedAt = collectionLoadedAtMs.get(key) ?? 0;
  const loadedIds = collectionLoadedIds.get(key);
  const currentById = new Map(current.map((rec) => [String(rec?.id || ''), rec]));
  // Edit basi (Manpower/Log-like array) tidak menimpa versi lebih baru
  // yang sudah ada di DB dari device/tab lain.
  const mergedItems = items.map((item: any) => {
    const id = String(item?.id || '');
    const existing = id ? currentById.get(id) : undefined;
    // Benefit/TTD kartu: stempel tanggal simpan hanya record baru/berubah.
    // Record lama tanpa timestamp yang tidak berubah tetap tanpa stempel,
    // sehingga cutoff 30 Des menyembunyikannya dan tidak meng-upload ulang.
    if ((key === 'benefitParkirForms' || key === 'parkingCardSignatures') && item && typeof item === 'object') {
      const stripTs = (r: any) => { const c = { ...(r || {}) }; delete c.updatedAtMs; delete c.createdAtMs; return JSON.stringify(c); };
      if (!existing || stripTs(existing) !== stripTs(item)) {
        return { ...item, createdAtMs: Number(item.createdAtMs) || Number(existing?.createdAtMs) || Date.now(), updatedAtMs: Date.now() };
      }
      return item;
    }
    if (!existing || deletedIds.includes(id)) return item;
    const existingMs = Math.min(recordOwnTimestampMs(existing), Date.now() + 5 * 60_000);
    const itemMs = recordOwnTimestampMs(item as Record<string, unknown>);
    return existingMs > itemMs && itemMs > 0 ? existing : item;
  });
  // Record yang baru tiba dari device lain setelah panel memuat daftar
  // tidak ikut terhapus oleh save array basi; penghapusan eksplisit dan
  // record yang sudah terlihat saat load tetap terhapus seperti biasa.
  const preserved = current.filter((rec) => {
    const id = String(rec?.id || '');
    if (!id || itemIds.has(id) || deletedIds.includes(id)) return false;
    // Belum pernah load koleksi ini: penyimpan tidak pernah melihat record
    // yang ada, jadi ketiadaannya di items bukan niat menghapus. Hanya
    // deletedIds eksplisit yang menghapus.
    if (!loadedIds) return true;
    if (!loadedIds.has(id)) return true;
    return getRemoteRecordArrivalMs(key, id) > loadedAt && loadedAt > 0;
  });
  (db as unknown as Record<string, unknown>)[key] = [...mergedItems, ...preserved];
  collectionLoadedAtMs.set(key, Date.now());
  collectionLoadedIds.set(key, new Set([...itemIds, ...preserved.map((r) => String(r.id || ''))].filter(Boolean)));
  saveLocalErpDb(db, key);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    // e.key === null berarti tab lain meng-clear seluruh localStorage.
    if (e.key === null || e.key === LOCAL_ERP_DB_STORAGE_KEY) {
      // Tab lain menyimpan DB: cache tab ini basi, muat ulang saat dibaca.
      inMemoryDbCache = null;
      notifyLocalDataMutated('storage-remote');
    }
  });
  registerLocalDbAdapter({
    getDb: loadLocalErpDb,
    applyRemoteDbPatch,
    notifyLocalMutated: notifyLocalDataMutated,
    invalidateCache: invalidateLocalErpDbCache,
  });
  // Storage bebas saat tab kembali terlihat/online: marker kuota yang
  // versi lengkapnya ada di memori dibersihkan dan di-upload ulang,
  // tidak menunggu edit berikutnya.
  const retryStrippedMarkers = () => {
    try {
      if (loadStrippedRecordKeys().size === 0) return;
      const db = loadLocalErpDb();
      persistLocalDb(db, false, false, true);
      if (lastClearedStrippedMarkers.size > 0) {
        try { notifyLocalDbSaved(db, 'stripped-retry'); } catch { /* abaikan */ }
        persistLocalDb(db, false, false, true);
        captureDbBaseline(db);
        notifyLocalDataMutated('stripped-retry');
      }
    } catch { /* abaikan */ }
  };
  window.addEventListener('online', retryStrippedMarkers);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') retryStrippedMarkers();
    });
  }
}

export function syncOverdueWashWeeklySlaToDb(_source = 'vehicle-wash-monitor'): void {
  // Temuan Weekly dihitung langsung dari jadwal terlewat; tidak ada salinan terpisah.
}
