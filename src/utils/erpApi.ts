import type {
  AccessCardRecord,
  ActivityLogRecord,
  AppSettings,
  AssetCategoryRecord,
  AssetMaintenanceRecord,
  AssetRecord,
  AssetTransferRecord,
  AuditRecord,
  CardHistoryRecord,
  ChecklistDetailItem,
  DashboardAccessRules,
  DatabaseWorksheetOverview,
  DatabaseWorksheetTableData,
  DepartmentRecord,
  DivisionOpsRecord,
  DriverSimRecord,
  DriverSimType,
  ErpAuthStatus,
  ErpDashboardSummary,
  ErpRole,
  ErpRoleCode,
  ErpUser,
  FacilityTourPhotoAttachment,
  FacilityTourRecord,
  FleetOperationalLogRecord,
  GaBudgetRecord,
  GaDivisionKey,
  GaLicenseRecord,
  GeneratedReportPayload,
  GoogleAccountRequestRecord,
  HygieneCategoryKey,
  HygieneDispenserItemRecord,
  HygieneLogisticsRecord,
  HygieneLogisticsSource,
  HygieneMonthlyCleaningRecord,
  HygieneMonthlyFormType,
  HygieneRefillLogRecord,
  InspectionCheckItem,
  InspectionRecord,
  LinenCheckMark,
  LinenCleanroomChecklistRecord,
  LinenFindingRecord,
  LinenSlaEvaluationRecord,
  LinenStockCardRecord,
  LinenVendorChecklistRecord,
  LocationRecord,
  MasterItemRecord,
  MonthlyRiskRecord,
  MortuaryApdChecklistRecord,
  MortuaryApdItem,
  MortuaryDocumentationPhoto,
  MortuaryRecord,
  OperationalChecklistMonitorRecord,
  ParkingCardRecord,
  ParkingTransactionRecord,
  ReportCategory,
  ReportHistoryRecord,
  RolePermissionEntry,
  SecurityCctvComplianceRecord,
  SecurityCctvOpeningRecord,
  SecuritySlaEvaluationRecord,
  SecurityPatrolLogRecord,
  SlaRecord,
  VehicleCardUsageRecord,
  VehicleHygieneCategory,
  VehicleHygieneCheckState,
  VehicleHygieneLogRecord,
  VehicleHygieneShift,
  VehicleMaintenanceRecord,
  VehicleRecord,
  VehicleTaxRecord,
  VehicleUsageRecord,
  VehicleWashScheduleRecord,
} from '../types/erp';
import {
  addYearsToIsoDate,
  applyChecklistOdometerServiceAutomation,
  calculateDistance,
  calculateNetRevenue,
  completeVehicleServiceCycle,
  computeDriverSimAutoStatus,
  deriveSlaStatus,
  getLocalIsoDate,
  getMortuaryMissingFields,
  getServiceOdometerIntervalKm,
  isMaintenanceCompletedStatus,
  isMaintenanceDueActiveStatus,
  normalizeDashboardAccessRules,
  normalizeFacilityTourDivisionScope,
} from './erpLogic';
import {
  DEFAULT_PIN_BY_PROFILE_KEY,
  appendActivityLog,
  buildDashboardSummaryFromLocalDb,
  buildPermissionsForRole,
  createSlaRecordLocal,
  getPublicVehicleCatalog,
  hasEverHadUsers,
  loadActiveSession,
  loadLocalErpDb,
  normalizeFullName,
  normalizeFullNameKey,
  resolvePinProfile,
  saveLocalErpDb,
  uid,
  type LocalErpDatabase,
} from './localErpStore';

export class ErpApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function getActorFromToken(db: LocalErpDatabase, token?: string | null): ErpUser | null {
  const session = loadActiveSession();
  const validate = (candidate: ErpUser | null | undefined): ErpUser | null => {
    if (!candidate) return null;
    const fresh = db.users.find((u) => u.id === candidate.id)
      ?? (candidate.pinProfileKey
        ? db.users.find((u) => u.pinProfileKey === candidate.pinProfileKey)
        : undefined);
    if (fresh) return fresh.status === 'Nonaktif' ? null : fresh;
    // Pengguna dihapus / master dikosongkan setelah pernah terisi:
    // sesi lama tidak lagi menjadi aktor. Bootstrap PIN hanya bila
    // master kosong dan belum pernah terisi.
    if (candidate.pinProfileKey && db.users.length === 0 && !hasEverHadUsers(db)) {
      return candidate.status === 'Nonaktif' ? null : candidate;
    }
    return null;
  };
  if (session && (!token || session.token === token)) {
    return validate(session.user);
  }
  if (!token) return null;
  if (token.startsWith('local-user-')) {
    const uidPart = token.slice('local-user-'.length);
    const found = db.users.find((u) => u.id === uidPart) ?? null;
    return found && found.status !== 'Nonaktif' ? found : null;
  }
  const profileByToken: Array<[string, string]> = [
    ['admin', 'admin_ga'], ['security', 'security'], ['linen', 'linen'],
    ['cleaning', 'cleaning'], ['all-input', 'all_input'],
  ];
  for (const [needle, profileKey] of profileByToken) {
    if (token.includes(needle)) {
      const found = db.users.find((u) => u.pinProfileKey === profileKey)
        ?? (profileKey === 'admin_ga' ? db.users.find((u) => u.roleCode === 'SUPER_ADMIN') : undefined)
        ?? null;
      if (found) return found.status === 'Nonaktif' ? null : found;
      if (db.users.length === 0 && !hasEverHadUsers(db)) {
        const resolved = resolvePinProfile(
          profileKey === 'admin_ga' ? '6666'
            : profileKey === 'security' ? '1111'
            : profileKey === 'linen' ? '2222'
            : profileKey === 'cleaning' ? '3333' : '0000',
        );
        return resolved?.user ?? null;
      }
      return null;
    }
  }
  return null;
}

function isAdminRole(actor: ErpUser | null): boolean {
  return actor?.roleCode === 'SUPER_ADMIN' || actor?.roleCode === 'ADMIN';
}

function resolveUserSecret(u: ErpUser): string {
  const explicit = (u.password ?? u.pin ?? '').trim();
  if (explicit) return explicit;
  if (u.pinProfileKey && DEFAULT_PIN_BY_PROFILE_KEY[u.pinProfileKey]) {
    return DEFAULT_PIN_BY_PROFILE_KEY[u.pinProfileKey];
  }
  return '';
}

function sanitizeUserForCaller(u: ErpUser, includeSecrets: boolean): ErpUser {
  if (includeSecrets) {
    const secret = resolveUserSecret(u);
    return secret ? { ...u, password: secret, pin: secret } : { ...u };
  }
  const { password: _pw, pin: _pin, ...safe } = u;
  return safe;
}

function sanitizeRequestForCaller(
  r: GoogleAccountRequestRecord,
  includeSecrets: boolean,
): GoogleAccountRequestRecord {
  if (includeSecrets) return { ...r };
  const { rawPassword: _raw, pin: _pin, ...safe } = r;
  return safe;
}

function ok<T>(value: T): Promise<T> {
  return Promise.resolve(value);
}

export const erpApi = {
  getAuthStatus: (): Promise<ErpAuthStatus> => {
    const db = loadLocalErpDb();
    return ok({
      superAdminClaimed: hasEverHadUsers(db),
      envAdminConfigured: true,
      hasDbSuperAdmin: db.users.some((u) => u.roleCode === 'SUPER_ADMIN' && u.status !== 'Nonaktif'),
      totalUsers: db.users.length,
    });
  },

  getAuthDepartments: () => {
    const db = loadLocalErpDb();
    return ok({
      departments: db.departments.map((d) => ({ id: d.id, code: d.code, name: d.name })),
    });
  },

  claimSuperAdmin: (body: { name: string; email: string; password: string }) => {
    const res = resolvePinProfile('6666', body.name);
    if (!res) return Promise.reject(new ErpApiError('Gagal mengaktifkan Super Admin lokal.', 400));
    return ok({ ...res, recoveryKey: 'MHKN-GA-LOCAL-6666' });
  },

  registerStaff: (body: { name: string; email: string; employeeId?: string; departmentId?: string; password: string }) => {
    const db = loadLocalErpDb();
    const dept = db.departments.find((d) => d.id === body.departmentId) ?? db.departments[0];
    const newUser: ErpUser = {
      id: uid('usr'),
      name: body.name.trim() || 'Staff GA',
      email: body.email.trim() || 'staff.ga@mhkn.local',
      employeeId: body.employeeId?.trim() || `GA-${Math.floor(1000 + Math.random() * 9000)}`,
      roleId: 'role-user',
      roleCode: 'USER',
      roleName: 'Petugas Operasional Bagian',
      departmentId: dept?.id ?? null,
      departmentName: dept?.name ?? null,
      divisionScope: dept?.name ?? 'General Affairs',
      subDivisionScope: 'Operasional',
      status: 'Aktif',
      createdAt: new Date().toISOString(),
    };
    db.users.push(newUser);
    saveLocalErpDb(db, 'register-staff');
    return ok({
      token: `local-user-${newUser.id}`,
      user: newUser,
      permissions: buildPermissionsForRole('USER'),
    });
  },

  login: (body: { email: string; password: string; portalScope?: 'admin' | 'user'; loginRole?: ErpRoleCode }) => {
    const pin = body.password.trim();
    const resolved = resolvePinProfile(pin);
    if (!resolved) {
      return Promise.reject(new ErpApiError('Kredensial tidak valid.', 401));
    }
    return ok({ token: resolved.token, user: resolved.user, permissions: resolved.permissions });
  },

  pinLogin: (body: { pin: string; officerName?: string }) => {
    const cleanPin = (body.pin || '').trim();
    const db = loadLocalErpDb();
    // 1. Check custom credentials / reset passwords stored on active users (prefer exact normalized name match first)
    const cleanOfficerKey = normalizeFullNameKey(body.officerName || '');
    const matchedUserByName = cleanOfficerKey
      ? db.users.find((u) => {
          if (u.status === 'Nonaktif') return false;
          if (normalizeFullNameKey(u.name) !== cleanOfficerKey) return false;
          const secret = resolveUserSecret(u);
          return Boolean(secret) && secret === cleanPin;
        })
      : undefined;
    const matchedUser =
      matchedUserByName ??
      db.users.find((u) => {
        if (u.status === 'Nonaktif') return false;
        const secret = resolveUserSecret(u);
        return Boolean(secret) && secret === cleanPin;
      });
    if (matchedUser && !matchedUser.pinProfileKey) {
      const permissions = db.rolePermissions[matchedUser.roleId]
        ?? (hasEverHadUsers(db) ? [] : buildPermissionsForRole(matchedUser.roleCode));
      const userWithName = body.officerName?.trim()
        ? { ...matchedUser, name: normalizeFullName(body.officerName) }
        : matchedUser;
      return ok({
        token: `local-user-${matchedUser.id}`,
        user: sanitizeUserForCaller(userWithName, false),
        permissions,
        targetMenu: 'dashboard',
      });
    }
    if (matchedUser && matchedUser.pinProfileKey) {
      const fallbackDefault = DEFAULT_PIN_BY_PROFILE_KEY[matchedUser.pinProfileKey];
      const baseResolved = resolvePinProfile(fallbackDefault, body.officerName, { allowChangedSecret: true });
      if (baseResolved) {
        return ok({
          token: baseResolved.token,
          user: sanitizeUserForCaller({ ...baseResolved.user, name: body.officerName?.trim() ? normalizeFullName(body.officerName) : matchedUser.name }, false),
          permissions: baseResolved.permissions,
          targetMenu: baseResolved.targetMenu,
        });
      }
    }
    const resolved = resolvePinProfile(cleanPin, body.officerName);
    // Block old default PIN if the seeded account's password/PIN was explicitly changed
    if (resolved) {
      const profileRec = db.users.find((u) => u.pinProfileKey === resolved.user.pinProfileKey);
      const activeSecret = profileRec ? resolveUserSecret(profileRec) : '';
      if (profileRec && activeSecret && activeSecret !== cleanPin) {
        return Promise.reject(
          new ErpApiError('Password / PIN sudah diperbarui oleh Admin. Silakan gunakan kredensial terbaru.', 401),
        );
      }
      return ok({
        token: resolved.token,
        user: sanitizeUserForCaller(resolved.user, false),
        permissions: resolved.permissions,
        targetMenu: resolved.targetMenu,
      });
    }
    return Promise.reject(
      new ErpApiError(
        'PIN / Password tidak sesuai. Gunakan kredensial resmi unit Anda atau hubungi Admin GA.',
        401,
      ),
    );
  },

  updateProfileName: (token: string, name: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const trimmed = name.trim();
    if (actor && trimmed) {
      const idx = db.users.findIndex((u) => u.id === actor.id);
      if (idx >= 0) {
        db.users[idx] = { ...db.users[idx], name: trimmed };
      }
      appendActivityLog(db, { ...actor, name: trimmed }, 'profile', 'UPDATE', 'user', actor.id, `Perbarui nama petugas menjadi ${trimmed}`);
      saveLocalErpDb(db, 'profile-name');
    }
    return ok({ updated: true, name: trimmed });
  },

  manualAccess: (body: { username: string; pin: string; loginRole?: ErpRoleCode }) => {
    const resolved = resolvePinProfile(body.pin, body.username);
    if (!resolved) {
      return Promise.reject(new ErpApiError('PIN tidak dikenali.', 401));
    }
    return ok({
      token: resolved.token,
      user: resolved.user,
      permissions: resolved.permissions,
      created: false,
    });
  },

  recoverSuperAdmin: (body: { username: string; newPin: string; recoveryKey?: string }) => {
    const res = resolvePinProfile('6666', body.username);
    if (!res) return Promise.reject(new ErpApiError('Akun Super Admin tidak aktif atau sudah dihapus.', 401));
    return ok({ ...res, recoveryKey: 'MHKN-GA-LOCAL-6666' });
  },

  verifyRecoveryKey: (_body: { recoveryKey: string }) => {
    const res = resolvePinProfile('6666');
    if (!res) return Promise.reject(new ErpApiError('Akun Super Admin tidak aktif atau sudah dihapus.', 401));
    return ok({ token: res.token, user: res.user, permissions: res.permissions });
  },

  googleRegister: (body: { name: string; email?: string; pin: string; departmentId?: string }) => {
    const db = loadLocalErpDb();
    const displayName = normalizeFullName(body.name);
    const nameKey = normalizeFullNameKey(body.name);
    const rawPassword = String(body.pin || '').trim();

    if (!displayName || !nameKey) {
      return Promise.reject(
        new ErpApiError('Silakan masukkan Nama Lengkap Anda terlebih dahulu.', 400),
      );
    }
    if (displayName.length < 3) {
      return Promise.reject(
        new ErpApiError('Nama Lengkap minimal 3 karakter.', 400),
      );
    }
    if (!rawPassword || rawPassword.length < 4) {
      return Promise.reject(
        new ErpApiError('Password / PIN Akun minimal 4 karakter.', 400),
      );
    }

    const existsInUsers = db.users.some((u) => normalizeFullNameKey(u.name) === nameKey);
    const existsInRequests = db.googleRequests.some(
      (r) =>
        normalizeFullNameKey(r.name) === nameKey &&
        r.adminStatus !== 'Ditolak',
    );
    if (existsInUsers || existsInRequests) {
      return Promise.reject(
        new ErpApiError(
          'Nama lengkap ini sudah terdaftar atau sedang menunggu persetujuan Admin.',
          409,
        ),
      );
    }

    const generatedSlug =
      nameKey
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 40) || 'petugas';
    const resolvedEmail = body.email?.trim()
      ? body.email.trim().toLowerCase()
      : `${generatedSlug}@mhkn.local`;

    const reqRec: GoogleAccountRequestRecord = {
      id: uid('greq'),
      name: displayName,
      email: resolvedEmail,
      rawPassword,
      pin: rawPassword,
      departmentId: body.departmentId ?? null,
      departmentName: db.departments.find((d) => d.id === body.departmentId)?.name ?? null,
      adminStatus: 'Menunggu Persetujuan',
      otpVerified: false,
      otpExpiresAt: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date().toISOString(),
    };
    db.googleRequests.unshift(reqRec);
    saveLocalErpDb(db, 'google-register');
    return ok({
      registered: true,
      requestId: reqRec.id,
      name: displayName,
      email: resolvedEmail,
      adminStatus: reqRec.adminStatus,
      message:
        'Pendaftaran berhasil dikirim dan masuk ke antrean persetujuan Admin/Super Admin.',
    });
  },

  googleLogin: (body: { email: string; otp?: string; pin?: string }) => {
    const res = body.pin ? resolvePinProfile(body.pin) : null;
    if (!res) return Promise.reject(new ErpApiError('PIN tidak sesuai atau akun tidak aktif.', 401));
    return ok({ token: res.token, user: res.user, permissions: res.permissions, firstActivation: false });
  },

  googleSso: (_body: { accessToken: string }) => {
    const res = resolvePinProfile('6666');
    if (!res) return Promise.reject(new ErpApiError('Akun Super Admin tidak aktif atau sudah dihapus.', 401));
    return ok({ token: res.token, user: res.user, permissions: res.permissions, autoProvisioned: false });
  },

  getDashboard: (_token: string, _dateFrom?: string, _dateTo?: string, meetingDate?: string): Promise<ErpDashboardSummary> => {
    const db = loadLocalErpDb();
    return ok(buildDashboardSummaryFromLocalDb(db, meetingDate));
  },

  createFacilityTour: (
    token: string,
    body: {
      area: string;
      divisionScope?: string;
      subDivisionScope?: string;
      responsibleUnit?: string;
      findingTitle: string;
      pic?: string;
      dueDate?: string;
      priority?: 'Rendah' | 'Sedang' | 'Tinggi';
      followUpAction?: string;
      photoAttachmentId?: string | null;
      photoName?: string | null;
      photoAttachments?: FacilityTourPhotoAttachment[];
      signatureData?: string | null;
    },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const nowIso = new Date().toISOString();
    const id = uid('ft');
    const tourCode = `FT-${new Date().getFullYear()}-${String(db.facilityTours.length + 1).padStart(3, '0')}`;
    const divisionScope =
      body.divisionScope ||
      (body.responsibleUnit ? normalizeFacilityTourDivisionScope(body.responsibleUnit) : 'General Affairs');
    const rec: FacilityTourRecord = {
      id,
      tourCode,
      tourDate: getLocalIsoDate(),
      dueDate: body.dueDate || getLocalIsoDate(),
      area: body.area,
      divisionScope,
      subDivisionScope: body.subDivisionScope || 'Umum',
      responsibleUnit: body.responsibleUnit,
      findingTitle: body.findingTitle,
      pic: body.pic || actor?.name || 'Petugas GA',
      priority: body.priority || 'Sedang',
      followUpAction: body.followUpAction || '',
      photoAttachmentId: body.photoAttachmentId ?? null,
      photoName: body.photoName ?? null,
      photoAttachments: body.photoAttachments,
      signatureData: body.signatureData ?? null,
      status: 'Temuan Baru',
      updatedAt: nowIso,
    };
    db.facilityTours.unshift(rec);
    appendActivityLog(db, actor, 'dashboard-facility-tour', 'CREATE', 'facility_tour', id, `Temuan baru ${tourCode}: ${rec.findingTitle}`);
    saveLocalErpDb(db, 'facility-tour-create');
    return ok({ id, tourCode });
  },

  getFacilityTourHistory: (
    _token: string,
    options?: { division?: string; status?: 'Selesai' | 'Aktif' | 'Semua' },
  ) => {
    const db = loadLocalErpDb();
    let items = [...db.facilityTours];
    if (options?.division && options.division !== 'Semua Bagian') {
      const target = options.division.toLowerCase();
      items = items.filter(
        (t) =>
          (t.divisionScope || '').toLowerCase() === target ||
          (t.responsibleUnit || '').toLowerCase().includes(target),
      );
    }
    if (options?.status === 'Selesai') {
      items = items.filter((t) => t.status === 'Selesai');
    } else if (options?.status === 'Aktif') {
      items = items.filter((t) => t.status !== 'Selesai');
    }
    return ok({ items });
  },

  updateFacilityTour: (
    token: string,
    id: string,
    body: { status?: 'Temuan Baru' | 'Dalam Proses' | 'Selesai'; followUpAction?: string; dueDate?: string },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.facilityTours.findIndex((t) => t.id === id);
    if (idx >= 0) {
      const nowIso = new Date().toISOString();
      db.facilityTours[idx] = {
        ...db.facilityTours[idx],
        ...body,
        completedAt: body.status === 'Selesai' ? nowIso : db.facilityTours[idx].completedAt,
        completedBy: body.status === 'Selesai' ? actor?.name || 'Petugas GA' : db.facilityTours[idx].completedBy,
        updatedAt: nowIso,
      };
      appendActivityLog(db, actor, 'dashboard-facility-tour', 'UPDATE', 'facility_tour', id, `Update status Facility Tour ${db.facilityTours[idx].tourCode}`);
      saveLocalErpDb(db, 'facility-tour-update');
    }
    return ok({ updated: true });
  },

  getOperationalChecklists: (_token: string, division?: string, cadence?: string) => {
    const db = loadLocalErpDb();
    let items = [...db.operationalChecklists];
    if (division && division !== 'Semua Bagian') {
      items = items.filter((i) => i.divisionScope.toLowerCase() === division.toLowerCase());
    }
    if (cadence) {
      items = items.filter((i) => i.cadence.toLowerCase() === cadence.toLowerCase());
    }
    return ok({ items });
  },

  createOperationalChecklist: (
    token: string,
    body: {
      cadence: 'Harian' | 'Mingguan' | 'Bulanan';
      divisionScope: string;
      subDivisionScope?: string;
      title: string;
      pic?: string;
      dueDate?: string;
      items: ChecklistDetailItem[];
    },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('oc');
    const checklistCode = `CHK-${body.cadence[0]}-${String(db.operationalChecklists.length + 1).padStart(3, '0')}`;
    const totalItems = body.items.length;
    const completedItems = body.items.filter((i) => i.checked).length;
    const completionRate = totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;
    const status: OperationalChecklistMonitorRecord['status'] =
      completedItems === 0 ? 'Belum Mulai' : completedItems >= totalItems ? 'Selesai' : 'Berjalan';
    const rec: OperationalChecklistMonitorRecord = {
      id,
      checklistCode,
      cadence: body.cadence,
      divisionScope: body.divisionScope,
      subDivisionScope: body.subDivisionScope || 'Umum',
      title: body.title,
      pic: body.pic || actor?.name || 'Petugas GA',
      dueDate: body.dueDate || getLocalIsoDate(),
      completedItems,
      totalItems,
      completionRate,
      status,
      items: body.items,
    };
    db.operationalChecklists.unshift(rec);
    appendActivityLog(db, actor, 'dashboard-operational-checklist', 'CREATE', 'operational_checklist', id, `Buat checklist ${checklistCode}`);
    saveLocalErpDb(db, 'op-checklist-create');
    return ok({ id, checklistCode, status });
  },

  updateOperationalChecklist: (
    token: string,
    id: string,
    body: { status?: 'Belum Mulai' | 'Berjalan' | 'Selesai'; completedItems?: number; items?: ChecklistDetailItem[]; pic?: string; dueDate?: string },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.operationalChecklists.findIndex((i) => i.id === id);
    if (idx >= 0) {
      const cur = db.operationalChecklists[idx];
      const items = body.items ?? cur.items ?? [];
      const totalItems = items.length || cur.totalItems;
      const completedItems =
        body.items !== undefined
          ? body.items.filter((x) => x.checked).length
          : body.completedItems ?? cur.completedItems;
      const completionRate = totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;
      const status =
        body.status ??
        (completedItems === 0 ? 'Belum Mulai' : completedItems >= totalItems ? 'Selesai' : 'Berjalan');
      db.operationalChecklists[idx] = {
        ...cur,
        ...body,
        items,
        totalItems,
        completedItems,
        completionRate,
        status,
      };
      appendActivityLog(db, actor, 'dashboard-operational-checklist', 'UPDATE', 'operational_checklist', id, `Update checklist ${cur.checklistCode}`);
      saveLocalErpDb(db, 'op-checklist-update');
    }
    return ok({ updated: true });
  },

  createWorkProgram: (
    token: string,
    body: { title: string; divisionScope?: string; monthPeriod?: string; pic?: string; targetDate?: string; notes?: string },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('wp');
    const programCode = `PRG-${new Date().getFullYear()}-${String(db.workPrograms.length + 1).padStart(2, '0')}`;
    db.workPrograms.unshift({
      id,
      programCode,
      monthPeriod: body.monthPeriod || getLocalIsoDate().slice(0, 7),
      divisionScope: body.divisionScope || 'General Affairs',
      title: body.title,
      pic: body.pic || actor?.name || 'Admin GA',
      targetDate: body.targetDate || getLocalIsoDate(),
      progressPct: 0,
      status: 'Belum Mulai',
      notes: body.notes || '',
    });
    saveLocalErpDb(db, 'work-program-create');
    return ok({ id, programCode });
  },

  updateWorkProgram: (
    _token: string,
    id: string,
    body: { progressPct?: number; status?: 'Belum Mulai' | 'Berjalan' | 'Selesai'; notes?: string },
  ) => {
    const db = loadLocalErpDb();
    const idx = db.workPrograms.findIndex((w) => w.id === id);
    if (idx >= 0) {
      db.workPrograms[idx] = { ...db.workPrograms[idx], ...body };
      saveLocalErpDb(db, 'work-program-update');
    }
    return ok({ updated: true });
  },

  getRisks: (_token: string, monthPeriod?: string) => {
    const db = loadLocalErpDb();
    const targetPeriod = monthPeriod || getLocalIsoDate().slice(0, 7);
    const risks = monthPeriod ? db.risks.filter((r) => r.monthPeriod === targetPeriod) : db.risks;
    return ok({ monthPeriod: targetPeriod, risks });
  },

  createRisk: (
    token: string,
    body: {
      divisionScope?: string;
      riskTitle: string;
      riskLevel?: 'Rendah' | 'Sedang' | 'Tinggi' | 'Kritis';
      impact?: string;
      mitigationPlan?: string;
      followUp?: string;
      pic?: string;
      monthPeriod?: string;
    },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('rsk');
    const riskCode = `RSK-${new Date().getFullYear()}-${String(db.risks.length + 1).padStart(2, '0')}`;
    const mp = body.monthPeriod || getLocalIsoDate().slice(0, 7);
    db.risks.unshift({
      id,
      riskCode,
      monthPeriod: mp,
      divisionScope: body.divisionScope || 'General Affairs',
      riskTitle: body.riskTitle,
      riskLevel: body.riskLevel || 'Sedang',
      impact: body.impact || '',
      mitigationPlan: body.mitigationPlan || '',
      mitigationStatus: 'Terbuka',
      followUp: body.followUp || '',
      pic: body.pic || actor?.name || 'Admin GA',
    });
    saveLocalErpDb(db, 'risk-create');
    return ok({ id, riskCode, monthPeriod: mp });
  },

  updateRisk: (
    _token: string,
    id: string,
    body: {
      mitigationStatus?: 'Terbuka' | 'Dalam Mitigasi' | 'Terkendali';
      followUp?: string;
      riskLevel?: 'Rendah' | 'Sedang' | 'Tinggi' | 'Kritis';
    },
  ) => {
    const db = loadLocalErpDb();
    const idx = db.risks.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.risks[idx] = { ...db.risks[idx], ...body };
      saveLocalErpDb(db, 'risk-update');
    }
    return ok({ updated: true });
  },

  createMeetingBooking: (
    token: string,
    body: {
      roomId: string;
      bookingDate: string;
      slotLabel: string;
      title?: string;
      organizer?: string;
      divisionScope?: string;
      notes?: string;
      targetRoomName?: string;
    },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('mb');
    db.meetingBookings.push({
      id,
      roomId: body.roomId,
      bookingDate: body.bookingDate,
      slotLabel: body.slotLabel,
      title: body.title || 'Rapat Operasional GA',
      organizer: body.organizer || actor?.name || 'Admin GA',
      divisionScope: body.divisionScope || 'General Affairs',
      notes: body.notes,
      targetRoomName: body.targetRoomName,
    });
    saveLocalErpDb(db, 'meeting-booking-create');
    return ok({ id });
  },

  deleteMeetingBooking: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.meetingBookings = db.meetingBookings.filter((b) => b.id !== id);
    saveLocalErpDb(db, 'meeting-booking-delete');
    return ok({ deleted: true });
  },

  getPublicMeetingRoomSchedule: (date?: string) => {
    const db = loadLocalErpDb();
    const selectedDate = (date || getLocalIsoDate()).slice(0, 10);
    const summary = buildDashboardSummaryFromLocalDb(db, selectedDate);
    return ok({
      selectedDate,
      rooms: summary.meetingRooms.rooms,
      allBookings: db.meetingBookings,
    });
  },

  createPublicMeetingBooking: (body: {
    roomId: string;
    bookingDate: string;
    slotLabel: string;
    title: string;
    organizer: string;
    divisionScope: string;
    notes?: string;
    targetRoomName?: string;
  }) => {
    const db = loadLocalErpDb();
    const id = uid('mb');
    db.meetingBookings.push({
      id,
      roomId: body.roomId,
      bookingDate: body.bookingDate || getLocalIsoDate(),
      slotLabel: body.slotLabel,
      title: body.title.trim() || 'Pemesanan Ruang Meeting',
      organizer: body.organizer.trim() || 'Tamu / Unit MHKN',
      divisionScope: body.divisionScope.trim() || 'Unit MHKN',
      notes: body.notes?.trim() || '',
      targetRoomName: body.targetRoomName,
    });
    saveLocalErpDb(db, 'meeting-booking-public-create');
    return ok({ id });
  },

  uploadAttachment: (
    _token: string,
    body: { entityType: string; entityId?: string; fileName: string; mimeType: string; dataBase64: string },
  ) => {
    const db = loadLocalErpDb();
    const id = uid('att');
    const fileSize = Math.round((body.dataBase64.length * 3) / 4);
    db.attachments[id] = {
      id,
      entityType: body.entityType,
      entityId: body.entityId || '',
      fileName: body.fileName,
      mimeType: body.mimeType,
      dataBase64: body.dataBase64,
      fileSize,
      createdAt: new Date().toISOString(),
    };
    saveLocalErpDb(db, 'attachment-upload', false);
    return ok({ id, fileName: body.fileName, fileSize });
  },

  getAttachment: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    const att = db.attachments[id];
    if (!att) {
      return Promise.reject(new ErpApiError('Lampiran tidak ditemukan di penyimpanan lokal.', 404));
    }
    return ok({ id: att.id, fileName: att.fileName, mimeType: att.mimeType, dataBase64: att.dataBase64 });
  },

  // Mortuary
  getMortuary: (_token: string) => ok({ records: loadLocalErpDb().mortuary }),

  createMortuary: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('mrt');
    const registrationId = `MRT-${new Date().getFullYear()}-${String(db.mortuary.length + 1).padStart(3, '0')}`;
    const details = body.details as MortuaryRecord['details'];
    const referenceNumber = String(body.referenceNumber || '');
    const unit = String(body.unit || 'Kamar Jenazah MHKN');
    const responsibleStaff = String(body.responsibleStaff || actor?.name || 'Petugas Mortuary');
    const hasDetailsObj = Boolean(details && Object.keys(details).length > 0);
    const missingFields = getMortuaryMissingFields(
      details,
      hasDetailsObj ? undefined : { referenceNumber, unit, responsibleStaff: '' },
    );
    const isComplete = missingFields.length === 0;
    const rec: MortuaryRecord = {
      id,
      registrationId,
      recordDate: String(body.recordDate || getLocalIsoDate()),
      recordTime: String(body.recordTime || new Date().toTimeString().slice(0, 5)),
      referenceNumber: referenceNumber || registrationId,
      unit,
      status: isComplete
        ? 'Selesai'
        : ((body.status as MortuaryRecord['status']) && body.status !== 'Selesai'
            ? (body.status as MortuaryRecord['status'])
            : 'Dalam Penanganan'),
      responsibleStaff,
      notes: String(body.notes || ''),
      attachmentId: (body.attachmentId as string | null) ?? null,
      attachmentName: (body.attachmentName as string | null) ?? null,
      completionStatus: isComplete ? 'Selesai' : 'Belum Selesai',
      details,
      createdAt: new Date().toISOString(),
    };
    db.mortuary.unshift(rec);
    saveLocalErpDb(db, 'mortuary-create');
    return ok({ id, registrationId, isComplete, missingFields });
  },

  updateMortuary: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.mortuary.findIndex((r) => r.id === id);
    let isComplete = true;
    let missingFields: string[] = [];
    if (idx >= 0) {
      const existing = db.mortuary[idx];
      const mergedDetails =
        body.details !== undefined
          ? (body.details as MortuaryRecord['details'])
          : existing.details;
      const hasDetailObj = Boolean(mergedDetails && Object.keys(mergedDetails).length > 0);
      if (hasDetailObj) {
        missingFields = getMortuaryMissingFields(mergedDetails);
        isComplete = missingFields.length === 0;
      } else {
        isComplete =
          (body.completionStatus ?? existing.completionStatus) === 'Selesai';
      }
      const requestedStatus = (body.status as MortuaryRecord['status']) ?? existing.status;
      db.mortuary[idx] = {
        ...existing,
        ...body,
        details: mergedDetails,
        completionStatus: isComplete ? 'Selesai' : 'Belum Selesai',
        status: isComplete
          ? 'Selesai'
          : requestedStatus === 'Selesai'
            ? 'Dalam Penanganan'
            : requestedStatus,
      } as MortuaryRecord;
      saveLocalErpDb(db, 'mortuary-update');
    }
    return ok({ updated: true, isComplete, missingFields });
  },

  deleteMortuary: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.mortuary = db.mortuary.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'mortuary-delete');
    return ok({ deleted: true });
  },

  getMortuaryApdChecklists: (_token: string) => ok({ records: loadLocalErpDb().mortuaryApdChecklists }),

  createMortuaryApdChecklist: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('mapd');
    const checklistCode = `APD-${String(db.mortuaryApdChecklists.length + 1).padStart(3, '0')}`;
    const items = (Array.isArray(body.items) ? body.items : []) as MortuaryApdItem[];
    const checked = items.filter((i) => i.checked).length;
    const score = items.length > 0 ? Math.round((checked / items.length) * 100) : 100;
    const status: MortuaryApdChecklistRecord['status'] =
      score >= 90 ? 'Lengkap' : score >= 60 ? 'Perlu Penggantian' : 'Tidak Lengkap';
    db.mortuaryApdChecklists.unshift({
      id,
      checklistCode,
      checkDate: String(body.checkDate || getLocalIsoDate()),
      shift: (body.shift as 'Pagi' | 'Siang' | 'Malam') || 'Pagi',
      inspector: String(body.inspector || actor?.name || 'Petugas GA'),
      officerName: String(body.officerName || actor?.name || 'Petugas Mortuary'),
      items,
      score,
      status,
      notes: String(body.notes || ''),
      createdAt: new Date().toISOString(),
    });
    saveLocalErpDb(db, 'mortuary-apd-create');
    return ok({ id, checklistCode, score, status });
  },

  updateMortuaryApdChecklist: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.mortuaryApdChecklists.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.mortuaryApdChecklists[idx] = { ...db.mortuaryApdChecklists[idx], ...body } as MortuaryApdChecklistRecord;
      saveLocalErpDb(db, 'mortuary-apd-update');
    }
    return ok({ updated: true });
  },

  deleteMortuaryApdChecklist: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.mortuaryApdChecklists = db.mortuaryApdChecklists.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'mortuary-apd-delete');
    return ok({ deleted: true });
  },

  // Assets
  getAssets: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ assets: db.assets, transfers: db.assetTransfers, maintenance: db.assetMaintenance });
  },

  createAsset: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('ast');
    const assetCode = String(body.assetCode || '').trim() || `AST-GA-${String(db.assets.length + 1).padStart(3, '0')}`;
    const qrCode = `QR-${assetCode}`;
    const cat = db.assetCategories.find((c) => c.id === body.categoryId);
    const loc = db.locations.find((l) => l.id === body.locationId);
    const dept = db.departments.find((d) => d.id === body.departmentId);
    const photos = Array.isArray(body.photos) ? (body.photos as MortuaryDocumentationPhoto[]) : [];
    const primaryPhotoUrl = String(body.photoUrl || '') || photos[0]?.dataUrl || '';
    const rec: AssetRecord = {
      id,
      assetCode,
      name: String(body.name || 'Aset Non Medis'),
      categoryId: String(body.categoryId || cat?.id || ''),
      categoryName: String(body.categoryName ?? '').trim() || cat?.name || '',
      assetType: String(body.assetType || '').trim(),
      specification: String(body.specification || '').trim(),
      supplier: String(body.supplier || '').trim(),
      serialNumber: String(body.serialNumber || '').trim(),
      quantity: Math.max(1, Number(body.quantity) || 1),
      senderName: String(body.senderName || '').trim(),
      senderSignature: String(body.senderSignature || ''),
      receiverName: String(body.receiverName || '').trim(),
      receiverSignature: String(body.receiverSignature || ''),
      description: String(body.description || ''),
      locationId: String(body.locationId || loc?.id || ''),
      locationName: String(body.locationName || loc?.name || 'Basement'),
      locationNote: String(body.locationNote || '').trim(),
      departmentId: String(body.departmentId || dept?.id || ''),
      departmentName: String(body.departmentName ?? '').trim() || dept?.name || '',
      purchaseDate: String(body.purchaseDate || getLocalIsoDate()),
      purchaseValue: Number(body.purchaseValue) || 0,
      condition: (body.condition as AssetRecord['condition']) || 'Baik',
      responsiblePerson: String(body.responsiblePerson || actor?.name || 'Admin GA'),
      status: (body.status as AssetRecord['status']) || 'Aktif',
      photoUrl: primaryPhotoUrl,
      photos,
      qrCode,
      notes: String(body.notes || ''),
      createdAt: new Date().toISOString(),
    };
    db.assets.unshift(rec);
    saveLocalErpDb(db, 'asset-create');
    return ok({ id, assetCode, qrCode });
  },

  updateAsset: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.assets.findIndex((a) => a.id === id);
    if (idx >= 0) {
      db.assets[idx] = { ...db.assets[idx], ...body } as AssetRecord;
      saveLocalErpDb(db, 'asset-update');
    }
    return ok({ updated: true });
  },

  transferAsset: (token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const asset = db.assets.find((a) => a.id === id);
    const trId = uid('atr');
    if (asset) {
      const toLoc =
        String(body.toLocation || '').trim() ||
        db.locations.find((l) => l.id === body.toLocationId)?.name ||
        asset.locationName;
      const toDept =
        String(body.toDepartment || '').trim() ||
        db.departments.find((d) => d.id === body.toDepartmentId)?.name ||
        asset.departmentName;
      const fromLoc = String(body.fromLocation || '').trim() || asset.locationName;
      const fromDept = String(body.fromDepartment || '').trim() || asset.departmentName;
      const tr: AssetTransferRecord = {
        id: trId,
        assetId: asset.id,
        assetCode: asset.assetCode,
        assetName: asset.name,
        fromLocation: fromLoc,
        toLocation: toLoc,
        fromDepartment: fromDept,
        toDepartment: toDept,
        transferDate: String(body.transferDate || getLocalIsoDate()),
        transferredBy: String(body.transferredBy || actor?.name || 'Admin GA'),
        notes: String(body.notes || ''),
        photos: Array.isArray(body.photos) ? (body.photos as MortuaryDocumentationPhoto[]) : undefined,
      };
      db.assetTransfers.unshift(tr);
      asset.locationName = toLoc;
      asset.departmentName = toDept;
      saveLocalErpDb(db, 'asset-transfer');
    }
    return ok({ id: trId });
  },

  addAssetMaintenance: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const asset = db.assets.find((a) => a.id === id);
    const mId = uid('amnt');
    if (asset) {
      const rec: AssetMaintenanceRecord = {
        id: mId,
        assetId: asset.id,
        assetCode: asset.assetCode,
        assetName: asset.name,
        maintenanceDate: String(body.maintenanceDate || getLocalIsoDate()),
        maintenanceType: String(body.maintenanceType || 'Perawatan Berkala'),
        vendor: String(body.vendor || 'Teknisi Internal'),
        cost: Number(body.cost) || 0,
        status: (body.status as AssetMaintenanceRecord['status']) || 'Selesai',
        notes: String(body.notes || ''),
        photos: Array.isArray(body.photos) ? (body.photos as MortuaryDocumentationPhoto[]) : undefined,
      };
      db.assetMaintenance.unshift(rec);
      saveLocalErpDb(db, 'asset-maintenance');
    }
    return ok({ id: mId });
  },

  // Parking & Access Cards
  getParkingCards: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ cards: db.parkingCards, history: db.cardHistory.filter((h) => h.cardKind === 'parking') });
  },

  createParkingCard: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('pc');
    const cardNumber = String(body.cardNumber || '').trim() || `PRK-${String(db.parkingCards.length + 1).padStart(3, '0')}`;
    const dept = db.departments.find((d) => d.id === body.departmentId);
    const customUnit = String(body.departmentName || '').trim();
    const rec: ParkingCardRecord = {
      id,
      cardNumber,
      holderName: String(body.holderName || '').trim(),
      employeeId: String(body.employeeId || '').trim(),
      departmentId: String(body.departmentId || dept?.id || ''),
      departmentName: customUnit || dept?.name || '',
      vehiclePlate: String(body.vehiclePlate || '').trim(),
      cardType: String(body.cardType || 'Kartu Parkir Karyawan'),
      registrationDate: String(body.registrationDate || getLocalIsoDate()),
      activationDate: String(body.activationDate || getLocalIsoDate()),
      expirationDate: String(body.expirationDate || ''),
      status: (body.status as ParkingCardRecord['status']) || 'Active',
      responsibleStaff: String(body.responsibleStaff || actor?.name || 'Admin GA'),
      notes: String(body.notes || '').trim(),
    };
    db.parkingCards.unshift(rec);
    saveLocalErpDb(db, 'parking-card-create');
    return ok({ id, cardNumber });
  },

  actionParkingCard: (token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const card = db.parkingCards.find((c) => c.id === id);
    if (card) {
      const statusMap: Record<string,string> = { activate:'Active', deactivate:'Inactive', lost:'Lost', block:'Blocked', return:'Returned' }; if (body.status || statusMap[String(body.action)]) card.status = (body.status || statusMap[String(body.action)]) as ParkingCardRecord['status'];
      db.cardHistory.unshift({
        id: uid('ch'),
        cardKind: 'parking',
        cardId: id,
        action: String(body.action || body.status || 'Update'),
        actor: actor?.name || 'Admin GA',
        notes: String(body.notes || ''),
        createdAt: new Date().toISOString(),
      });
      saveLocalErpDb(db, 'parking-card-action');
    }
    return ok({ updated: true });
  },

  getAccessCards: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ cards: db.accessCards, history: db.cardHistory.filter((h) => h.cardKind === 'access') });
  },

  createAccessCard: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('ac');
    const cardNumber = String(body.cardNumber || `ACS-${String(db.accessCards.length + 1).padStart(3, '0')}`);
    const dept = db.departments.find((d) => d.id === body.departmentId);
    const rec: AccessCardRecord = {
      id,
      cardNumber,
      holderName: String(body.holderName || ''),
      employeeId: String(body.employeeId || ''),
      departmentId: String(body.departmentId || dept?.id || ''),
      departmentName: String(body.departmentName || dept?.name || 'General Affairs'),
      accessLevel: String(body.accessLevel || 'Akses Gedung Utama'),
      accessLocation: String(body.accessLocation || 'Gedung Utama MHKN'),
      registrationDate: String(body.registrationDate || getLocalIsoDate()),
      activationDate: String(body.activationDate || getLocalIsoDate()),
      expirationDate: String(body.expirationDate || '2026-12-31'),
      status: (body.status as AccessCardRecord['status']) || 'Active',
      responsibleStaff: String(body.responsibleStaff || actor?.name || 'Admin GA'),
      notes: String(body.notes || ''),
    };
    db.accessCards.unshift(rec);
    saveLocalErpDb(db, 'access-card-create');
    return ok({ id, cardNumber });
  },

  actionAccessCard: (token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const card = db.accessCards.find((c) => c.id === id);
    if (card) {
      const statusMap: Record<string,string> = { activate:'Active', deactivate:'Inactive', lost:'Lost', block:'Blocked', return:'Returned' }; if (body.status || statusMap[String(body.action)]) card.status = (body.status || statusMap[String(body.action)]) as AccessCardRecord['status'];
      db.cardHistory.unshift({
        id: uid('ch'),
        cardKind: 'access',
        cardId: id,
        action: String(body.action || body.status || 'Update'),
        actor: actor?.name || 'Admin GA',
        notes: String(body.notes || ''),
        createdAt: new Date().toISOString(),
      });
      saveLocalErpDb(db, 'access-card-action');
    }
    return ok({ updated: true });
  },

  // Fleet
  getFleet: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ vehicles: db.vehicles, usage: db.vehicleUsage });
  },

  updateVehicle: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.vehicles.findIndex((v) => v.id === id);
    if (idx >= 0) {
      db.vehicles[idx] = { ...db.vehicles[idx], ...body } as VehicleRecord;
      saveLocalErpDb(db, 'vehicle-update');
    }
    return ok({ updated: true });
  },

  createVehicleUsage: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('vu');
    const usageCode = `USG-${String(db.vehicleUsage.length + 1).padStart(3, '0')}`;
    const veh = db.vehicles.find((v) => v.id === body.vehicleId) ?? db.vehicles[0];
    const initialOdometer = Number(body.initialOdometer) || veh?.currentOdometer || 0;
    const finalOdometer = Number(body.finalOdometer) || initialOdometer;
    const distance = calculateDistance(initialOdometer, finalOdometer);
    const dept = db.departments.find((d) => d.id === body.departmentId);
    db.vehicleUsage.unshift({
      id,
      usageCode,
      vehicleId: veh?.id || '',
      vehicleCode: veh?.vehicleCode || '',
      vehicleName: veh?.name || '',
      plateNumber: veh?.plateNumber || '',
      driver: String(body.driver || veh?.driver || ''),
      requester: String(body.requester || actor?.name || ''),
      departmentId: String(body.departmentId || dept?.id || ''),
      departmentName: String(body.departmentName || dept?.name || 'General Affairs'),
      destination: String(body.destination || ''),
      purpose: String(body.purpose || ''),
      usageDate: String(body.usageDate || getLocalIsoDate()),
      departureTime: String(body.departureTime || '08:00'),
      returnTime: String(body.returnTime || '12:00'),
      initialOdometer,
      finalOdometer,
      distance,
      fuelLiters: Number(body.fuelLiters) || 0,
      cost: Number(body.cost) || 0,
      approvalStatus: 'Disetujui',
      remarks: String(body.remarks || ''),
    });
    saveLocalErpDb(db, 'vehicle-usage-create');
    return ok({ id, usageCode, distance });
  },

  approveVehicleUsage: (_token: string, id: string, approvalStatus: string) => {
    const db = loadLocalErpDb();
    const idx = db.vehicleUsage.findIndex((u) => u.id === id);
    if (idx >= 0) {
      db.vehicleUsage[idx].approvalStatus = approvalStatus as VehicleUsageRecord['approvalStatus'];
      saveLocalErpDb(db, 'vehicle-usage-approve');
    }
    return ok({ updated: true });
  },

  // Maintenance & Tax
  getVehicleMaintenance: (_token: string) => ok({ records: loadLocalErpDb().vehicleMaintenance }),

  createVehicleMaintenance: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const id = uid('vm');
    const maintenanceCode = `SRV-${new Date().getFullYear()}-${String(db.vehicleMaintenance.length + 1).padStart(3, '0')}`;
    const vehIdx = db.vehicles.findIndex((v) => v.id === body.vehicleId);
    const veh = vehIdx >= 0 ? db.vehicles[vehIdx] : undefined;
    const serviceCategory: 'Jadwal' | 'Dahis' =
      body.serviceCategory === 'Dahis' ? 'Dahis' : 'Jadwal';
    const rawStatus = (body.status as VehicleMaintenanceRecord['status']) || 'Planned';
    const isCompleted = isMaintenanceCompletedStatus(rawStatus);
    const finalStatus: VehicleMaintenanceRecord['status'] = isCompleted ? 'Sudah Servis' : rawStatus;
    const odoVal = Number(body.odometer) || 0;
    const intervalKm = getServiceOdometerIntervalKm(veh?.vehicleType || String(body.vehicleName || ''));
    const nextServiceOdo =
      Number(body.nextServiceOdometer) || (odoVal > 0 ? odoVal + intervalKm : 0);

    // If Admin saves a completed service realization (e.g. Dahis Servis), resolve any active "Jatuh Tempo / Perlu Servis" row for this vehicle and reset its cycle
    if (isCompleted && vehIdx >= 0 && veh) {
      const settledOdo = odoVal > 0 ? odoVal : veh.currentOdometer || 0;
      const nextTargetOdo = settledOdo + intervalKm;
      db.vehicles[vehIdx] = {
        ...veh,
        currentOdometer: Math.max(veh.currentOdometer || 0, settledOdo),
        lastServiceOdometer: settledOdo,
        targetServiceOdometer: nextTargetOdo,
      };
      const normalizedPlate = (veh.plateNumber || '').trim().toUpperCase();
      db.vehicleMaintenance = db.vehicleMaintenance.map((rec) => {
        if (
          isMaintenanceDueActiveStatus(rec.status) &&
          (rec.vehicleId === veh.id ||
            (normalizedPlate && rec.plateNumber.trim().toUpperCase() === normalizedPlate))
        ) {
          return {
            ...rec,
            status: 'Sudah Servis',
            odometer: settledOdo,
            nextServiceOdometer: nextTargetOdo,
          };
        }
        return rec;
      });
    }

    // Berlaku sebaliknya: jadwal servis manual yang diinput menggantikan
    // jadwal otomatis odometer (Jatuh Tempo) kendaraan yang sama.
    if (serviceCategory === 'Jadwal' && !isCompleted && veh) {
      const normalizedPlate = (veh.plateNumber || '').trim().toUpperCase();
      db.vehicleMaintenance = db.vehicleMaintenance.filter(
        (rec) =>
          !(
            isMaintenanceDueActiveStatus(rec.status) &&
            (rec.vehicleId === veh.id ||
              (normalizedPlate && rec.plateNumber.trim().toUpperCase() === normalizedPlate))
          ),
      );
    }
    db.vehicleMaintenance.unshift({
      id,
      maintenanceCode,
      serviceCategory,
      vehicleId: String(body.vehicleId || veh?.id || ''),
      vehicleCode: veh?.vehicleCode || '',
      vehicleName: veh?.name || String(body.vehicleName || ''),
      plateNumber: veh?.plateNumber || String(body.plateNumber || ''),
      serviceType: String(body.serviceType || 'Service Rutin'),
      serviceDate: String(body.serviceDate || getLocalIsoDate()),
      odometer: odoVal,
      workshop: String(body.workshop || ''),
      serviceCost: Number(body.serviceCost) || 0,
      nextServiceDate: String(body.nextServiceDate || ''),
      nextServiceOdometer: nextServiceOdo,
      status: finalStatus,
      invoiceRef: String(body.invoiceRef || ''),
      evidenceFileName: body.evidenceFileName ? String(body.evidenceFileName) : undefined,
      evidenceMimeType: body.evidenceMimeType ? String(body.evidenceMimeType) : undefined,
      evidenceDataUrl: body.evidenceDataUrl ? String(body.evidenceDataUrl) : undefined,
      evidenceCompression:
        body.evidenceCompression === 'gzip' ||
        body.evidenceCompression === 'jpeg' ||
        body.evidenceCompression === 'raw'
          ? body.evidenceCompression
          : undefined,
      evidenceOriginalBytes:
        typeof body.evidenceOriginalBytes === 'number' ? body.evidenceOriginalBytes : undefined,
      evidenceCompressedBytes:
        typeof body.evidenceCompressedBytes === 'number' ? body.evidenceCompressedBytes : undefined,
      notes: String(body.notes || ''),
    });
    saveLocalErpDb(db, 'vehicle-maintenance-create');
    return ok({ id, maintenanceCode });
  },

  updateVehicleMaintenance: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.vehicleMaintenance.findIndex((r) => r.id === id);
    if (idx >= 0) {
      const existing = db.vehicleMaintenance[idx];
      const nextStatus = (body.status as VehicleMaintenanceRecord['status']) ?? existing.status;
      if (isMaintenanceCompletedStatus(nextStatus)) {
        const vehIdx = db.vehicles.findIndex(
          (v) =>
            v.id === existing.vehicleId ||
            (existing.plateNumber &&
              v.plateNumber.trim().toUpperCase() === existing.plateNumber.trim().toUpperCase()),
        );
        const veh = vehIdx >= 0 ? db.vehicles[vehIdx] : undefined;
        const { updatedVehicle, updatedRecord } = completeVehicleServiceCycle({
          vehicle: veh,
          record: { ...existing, ...body } as VehicleMaintenanceRecord,
          realizedOdometer: typeof body.odometer === 'number' ? body.odometer : undefined,
        });
        db.vehicleMaintenance[idx] = updatedRecord;
        if (updatedVehicle && vehIdx >= 0) {
          db.vehicles[vehIdx] = updatedVehicle;
        }
      } else {
        db.vehicleMaintenance[idx] = { ...existing, ...body } as VehicleMaintenanceRecord;
      }
      saveLocalErpDb(db, 'vehicle-maintenance-update');
    }
    return ok({ updated: true });
  },

  deleteVehicleMaintenance: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.vehicleMaintenance = db.vehicleMaintenance.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'vehicle-maintenance-delete');
    return ok({ deleted: true });
  },

  // Vehicle Wash
  getVehicleWash: (_token: string) => ok({ records: loadLocalErpDb().vehicleWash }),

  createVehicleWash: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const id = uid('vw');
    const washCode = `WSH-${String(db.vehicleWash.length + 1).padStart(3, '0')}`;
    const veh = db.vehicles.find((v) => v.id === body.vehicleId);
    db.vehicleWash.unshift({
      id,
      washCode,
      vehicleId: String(body.vehicleId || veh?.id || ''),
      vehicleCode: veh?.vehicleCode || '',
      vehicleName: veh?.name || '',
      plateNumber: veh?.plateNumber || String(body.plateNumber || ''),
      washDate: String(body.washDate || getLocalIsoDate()),
      washType: String(body.washType || 'Cuci Eksterior & Interior'),
      location: String(body.location || 'Area Parkir MHKN'),
      pic: String(body.pic || 'Driver GA'),
      status: (body.status as VehicleWashScheduleRecord['status']) || 'Terjadwal',
      notes: String(body.notes || ''),
    });
    saveLocalErpDb(db, 'vehicle-wash-create');
    return ok({ id, washCode });
  },

  updateVehicleWash: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.vehicleWash.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.vehicleWash[idx] = { ...db.vehicleWash[idx], ...body } as VehicleWashScheduleRecord;
      saveLocalErpDb(db, 'vehicle-wash-update');
    }
    return ok({ updated: true });
  },

  deleteVehicleWash: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.vehicleWash = db.vehicleWash.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'vehicle-wash-delete');
    return ok({ deleted: true });
  },

  // Vehicle Card Usage
  getVehicleCardUsage: (_token: string, cardType?: 'RFID' | 'Elektronik') => {
    const db = loadLocalErpDb();
    const records = cardType ? db.vehicleCardUsage.filter((r) => r.cardType === cardType) : db.vehicleCardUsage;
    return ok({ records });
  },

  createVehicleCardUsage: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const id = uid('vcu');
    const recordCode = `CRD-${String(db.vehicleCardUsage.length + 1).padStart(3, '0')}`;
    const veh = db.vehicles.find((v) => v.id === body.vehicleId);
    const locations = Array.isArray(body.locations)
      ? (body.locations as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const locationStr = String(body.location || '').trim() || locations.join(' • ');
    const initialBalance = Number(body.initialBalance ?? body.amount) || 0;
    const topUpAmount = Number(body.topUp) || 0;
    const balanceAfter = topUpAmount > 0 ? initialBalance + topUpAmount : Number(body.balanceAfter) || 0;
    const computedAmount =
      body.amount !== undefined
        ? Number(body.amount) || 0
        : initialBalance > balanceAfter
        ? initialBalance - balanceAfter
        : initialBalance;
    const tollEntries = Array.isArray(body.tollEntries)
      ? (body.tollEntries as Array<{ location?: unknown; amount?: unknown }>)
          .map((e) => ({
            location: String(e?.location || '').trim(),
            amount: Number(e?.amount) || 0,
          }))
          .filter((e) => e.location || e.amount > 0)
      : [];
    const fuelCost = Number(body.fuelCost) || 0;
    const evidencePhotos = Array.isArray(body.evidencePhotos)
      ? (body.evidencePhotos as MortuaryDocumentationPhoto[])
      : [];
    db.vehicleCardUsage.unshift({
      id,
      recordCode,
      cardType: (body.cardType as 'RFID' | 'Elektronik') || 'RFID',
      cardNumber: String(body.cardNumber || ''),
      vehicleId: String(body.vehicleId || veh?.id || ''),
      vehicleCode: veh?.vehicleCode || '',
      vehicleName: String(body.vehicleName || veh?.name || ''),
      plateNumber: String(body.plateNumber || veh?.plateNumber || ''),
      driver: String(body.driver || ''),
      user: String(body.user || '').trim(),
      usageDate: String(body.usageDate || getLocalIsoDate()),
      location: locationStr,
      locations: locations.length > 0 ? locations : locationStr ? [locationStr] : [],
      purpose: String(body.purpose || ''),
      fuelLiters: Number(body.fuelLiters) || 0,
      fuelCost: fuelCost > 0 ? fuelCost : undefined,
      fuelType: typeof body.fuelType === 'string' && body.fuelType.trim() ? body.fuelType.trim() : undefined,
      amount: computedAmount,
      initialBalance,
      topUp: Number(body.topUp) > 0 ? Number(body.topUp) : undefined,
      balanceAfter,
      tollEntries: tollEntries.length > 0 ? tollEntries : undefined,
      portal: String(body.portal || ''),
      status: (body.status as VehicleCardUsageRecord['status']) || 'Selesai',
      notes: String(body.notes || ''),
      evidencePhotos,
    });
    saveLocalErpDb(db, 'vehicle-card-usage-create');
    return ok({ id, recordCode });
  },

  updateVehicleCardUsage: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.vehicleCardUsage.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.vehicleCardUsage[idx] = { ...db.vehicleCardUsage[idx], ...body } as VehicleCardUsageRecord;
      saveLocalErpDb(db, 'vehicle-card-usage-update');
    }
    return ok({ updated: true });
  },

  deleteVehicleCardUsage: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.vehicleCardUsage = db.vehicleCardUsage.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'vehicle-card-usage-delete');
    return ok({ deleted: true });
  },

  // Driver SIM
  getDriverSims: (_token: string) => {
    const db = loadLocalErpDb();
    const records = (db.driverSims ?? []).map((r) => {
      const effectiveExpiry = r.expiryDate || (r.issueDate ? addYearsToIsoDate(r.issueDate, 5) : '');
      return {
        ...r,
        expiryDate: effectiveExpiry,
        status: computeDriverSimAutoStatus(effectiveExpiry),
      };
    });
    return ok({ records });
  },

  createDriverSim: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    if (!Array.isArray(db.driverSims)) db.driverSims = [];
    const id = uid('sim');
    const simCode = `SIM-${new Date().getFullYear()}-${String(db.driverSims.length + 1).padStart(3, '0')}`;
    const photos = Array.isArray(body.photos) ? (body.photos as MortuaryDocumentationPhoto[]) : [];
    const issueDate = String(body.issueDate || '');
    const rawExpiry = String(body.expiryDate || '');
    const expiryDate = issueDate ? addYearsToIsoDate(issueDate, 5) : rawExpiry;
    const autoStatus = computeDriverSimAutoStatus(expiryDate);
    const record: DriverSimRecord = {
      id,
      simCode,
      driverName: String(body.driverName || '').trim(),
      simNumber: String(body.simNumber || '').trim(),
      simType: ((body.simType as DriverSimType) || 'SIM A'),
      issueDate,
      expiryDate,
      phone: String(body.phone || '').trim(),
      assignedVehicle: String(body.assignedVehicle || '').trim(),
      status: autoStatus,
      notes: String(body.notes || '').trim(),
      photos,
      createdAt: new Date().toISOString(),
    };
    db.driverSims.unshift(record);
    saveLocalErpDb(db, 'driver-sim-create');
    return ok({ id, simCode, record });
  },

  updateDriverSim: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    if (!Array.isArray(db.driverSims)) db.driverSims = [];
    const idx = db.driverSims.findIndex((r) => r.id === id);
    if (idx >= 0) {
      const merged = { ...db.driverSims[idx], ...body } as DriverSimRecord;
      const effectiveExpiry = merged.issueDate
        ? addYearsToIsoDate(merged.issueDate, 5)
        : merged.expiryDate;
      merged.expiryDate = effectiveExpiry;
      merged.status = computeDriverSimAutoStatus(effectiveExpiry);
      db.driverSims[idx] = merged;
      saveLocalErpDb(db, 'driver-sim-update');
    }
    return ok({ updated: true });
  },

  deleteDriverSim: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.driverSims = (db.driverSims ?? []).filter((r) => r.id !== id);
    saveLocalErpDb(db, 'driver-sim-delete');
    return ok({ deleted: true });
  },

  // Security Monitoring CCTV — Form Pembukaan CCTV
  getSecurityCctvOpenings: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.securityCctvOpenings ?? [] });
  },

  createSecurityCctvOpening: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!Array.isArray(db.securityCctvOpenings)) db.securityCctvOpenings = [];
    const id = uid('cctv');
    const requestCode = `CCTV-${new Date().getFullYear()}-${String(db.securityCctvOpenings.length + 1).padStart(3, '0')}`;
    const record: SecurityCctvOpeningRecord = {
      id,
      requestCode,
      requestDate: String(body.requestDate || getLocalIsoDate()),
      applicantName: String(body.applicantName || '').trim(),
      applicantNote: String(body.applicantNote || '').trim(),
      applicantIdentityPhotos: Array.isArray(body.applicantIdentityPhotos)
        ? (body.applicantIdentityPhotos as MortuaryDocumentationPhoto[])
        : [],
      openingRequestTime: String(body.openingRequestTime || '').trim(),
      foundItemPhotos: Array.isArray(body.foundItemPhotos)
        ? (body.foundItemPhotos as MortuaryDocumentationPhoto[])
        : [],
      itemCondition: String(body.itemCondition || '').trim(),
      handoverProofPhotos: Array.isArray(body.handoverProofPhotos)
        ? (body.handoverProofPhotos as MortuaryDocumentationPhoto[])
        : [],
      recordedBy: String(body.recordedBy || actor?.name || 'Petugas Security'),
      createdAt: new Date().toISOString(),
    };
    db.securityCctvOpenings.unshift(record);
    saveLocalErpDb(db, 'security-cctv-create');
    return ok({ id, requestCode, record });
  },

  updateSecurityCctvOpening: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    if (!Array.isArray(db.securityCctvOpenings)) db.securityCctvOpenings = [];
    const idx = db.securityCctvOpenings.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.securityCctvOpenings[idx] = {
        ...db.securityCctvOpenings[idx],
        ...body,
      } as SecurityCctvOpeningRecord;
      saveLocalErpDb(db, 'security-cctv-update');
    }
    return ok({ updated: true });
  },

  deleteSecurityCctvOpening: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.securityCctvOpenings = (db.securityCctvOpenings ?? []).filter((r) => r.id !== id);
    saveLocalErpDb(db, 'security-cctv-delete');
    return ok({ deleted: true });
  },

  // Security Monitoring CCTV — Form Pencatatan Kepatuhan Monitoring CCTV (FRM/MHKN/GA/018-00)
  getSecurityCctvCompliance: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.securityCctvCompliance ?? [] });
  },

  createSecurityCctvCompliance: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!Array.isArray(db.securityCctvCompliance)) db.securityCctvCompliance = [];
    const id = uid('cctvc');
    const monitoringDate = String(body.monitoringDate || getLocalIsoDate());
    const periodMonth = String(body.periodMonth || monitoringDate.slice(0, 7));
    const complianceCode = `KPT-CCTV-${new Date().getFullYear()}-${String(db.securityCctvCompliance.length + 1).padStart(3, '0')}`;
    const record: SecurityCctvComplianceRecord = {
      id,
      complianceCode,
      periodMonth,
      monitoringDate,
      recorderMachineNumber: String(body.recorderMachineNumber || '').trim(),
      cctvNumber: String(body.cctvNumber || '').trim(),
      area: String(body.area || '').trim(),
      location: String(body.location || '').trim(),
      incidentType: String(body.incidentType || '').trim(),
      actionTaken: String(body.actionTaken || '').trim(),
      itPortalNumber: String(body.itPortalNumber || '').trim(),
      restoredDate: String(body.restoredDate || '').trim(),
      result: String(body.result || '').trim(),
      recordedBy: String(body.recordedBy || actor?.name || 'Petugas Security'),
      createdAt: new Date().toISOString(),
    };
    db.securityCctvCompliance.unshift(record);
    saveLocalErpDb(db, 'security-cctv-compliance-create');
    return ok({ id, complianceCode, record });
  },

  updateSecurityCctvCompliance: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    if (!Array.isArray(db.securityCctvCompliance)) db.securityCctvCompliance = [];
    const idx = db.securityCctvCompliance.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.securityCctvCompliance[idx] = {
        ...db.securityCctvCompliance[idx],
        ...body,
      } as SecurityCctvComplianceRecord;
      saveLocalErpDb(db, 'security-cctv-compliance-update');
    }
    return ok({ updated: true });
  },

  deleteSecurityCctvCompliance: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.securityCctvCompliance = (db.securityCctvCompliance ?? []).filter((r) => r.id !== id);
    saveLocalErpDb(db, 'security-cctv-compliance-delete');
    return ok({ deleted: true });
  },

  // Security SLA — Service Level Agreement Security (27 KPI)
  getSecuritySlaEvaluations: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.securitySlaEvaluations ?? [] });
  },

  saveSecuritySlaEvaluation: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!Array.isArray(db.securitySlaEvaluations)) db.securitySlaEvaluations = [];
    const existingId = typeof body.id === 'string' && body.id ? body.id : null;
    const nowIso = new Date().toISOString();
    const periodMonth = String(body.periodMonth || getLocalIsoDate().slice(0, 7));

    const existingIdx = existingId
      ? db.securitySlaEvaluations.findIndex((r) => r.id === existingId)
      : db.securitySlaEvaluations.findIndex(
          (r) =>
            r.periodMonth === periodMonth &&
            r.outsource.toLowerCase() === String(body.outsource || 'PT. ROYAL').trim().toLowerCase(),
        );

    const record: SecuritySlaEvaluationRecord = {
      id: existingIdx >= 0 ? db.securitySlaEvaluations[existingIdx].id : uid('secsla'),
      slaCode:
        existingIdx >= 0
          ? db.securitySlaEvaluations[existingIdx].slaCode
          : `SLA-SEC-${periodMonth.replace('-', '')}-${String(db.securitySlaEvaluations.length + 1).padStart(2, '0')}`,
      area: String(body.area || 'MHKN').trim(),
      outsource: String(body.outsource || 'PT. ROYAL').trim(),
      periodMonth,
      targetPct: Number(body.targetPct ?? 90),
      managementFee: Number(body.managementFee ?? 0) || 0,
      scores: (body.scores as Record<number, number>) ?? {},
      notesByNo: (body.notesByNo as Record<number, string>) ?? {},
      totalScore: Number(body.totalScore ?? 0),
      penaltyPct: Number(body.penaltyPct ?? 0),
      penaltyAmount: Number(body.penaltyAmount ?? 0),
      recommendation: String(body.recommendation || ''),
      preparedBy: String(body.preparedBy || 'Ka. Unit GA').trim(),
      approvedBy: String(body.approvedBy || 'Ka. Dept. FMS GA / Ka. Div. FMS GA / Ketua Komite Mutu / Direktur MHKN').trim(),
      recordedBy: String(body.recordedBy || actor?.name || 'Admin GA'),
      updatedAt: nowIso,
      createdAt: existingIdx >= 0 ? db.securitySlaEvaluations[existingIdx].createdAt : nowIso,
    };

    if (existingIdx >= 0) {
      db.securitySlaEvaluations[existingIdx] = record;
    } else {
      db.securitySlaEvaluations.unshift(record);
    }
    saveLocalErpDb(db, 'security-sla-save');
    return ok({ id: record.id, record });
  },

  deleteSecuritySlaEvaluation: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.securitySlaEvaluations = (db.securitySlaEvaluations ?? []).filter((r) => r.id !== id);
    saveLocalErpDb(db, 'security-sla-delete');
    return ok({ deleted: true });
  },

  // Security — Patroli Keamanan (P1, P2, M1, M2 terpisah per tanggal + area + sesi)
  getSecurityPatrolLogs: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.securityPatrolLogs ?? [] });
  },

  saveSecurityPatrolLog: (token: string, record: SecurityPatrolLogRecord) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!Array.isArray(db.securityPatrolLogs)) db.securityPatrolLogs = [];
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const nextRecord: SecurityPatrolLogRecord = {
      ...record,
      officerName: (record.officerName || actor?.name || 'Petugas Security').trim(),
      updatedAt: nowIso,
      updatedAtMs: nowMs,
      createdAt: record.createdAt || nowIso,
    };
    const idx = db.securityPatrolLogs.findIndex((r) => r.id === nextRecord.id);
    if (idx >= 0) {
      db.securityPatrolLogs[idx] = nextRecord;
    } else {
      db.securityPatrolLogs.unshift(nextRecord);
    }
    appendActivityLog(
      db,
      actor,
      'security_patrol',
      idx >= 0 ? 'UPDATE' : 'CREATE',
      'security_patrol_log',
      nextRecord.id,
      `Checklist Patroli Keamanan ${nextRecord.areaName} (${nextRecord.logDate} · Sesi ${nextRecord.sessionCode}) — ${nextRecord.status}`,
    );
    saveLocalErpDb(db, 'security-patrol-save');
    return ok({ saved: true, record: nextRecord });
  },

  deleteSecurityPatrolLog: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!isAdminRole(actor)) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat menghapus log patroli.', 403));
    }
    db.securityPatrolLogs = (db.securityPatrolLogs ?? []).filter((r) => r.id !== id);
    saveLocalErpDb(db, 'security-patrol-delete');
    return ok({ deleted: true });
  },

  // Vehicle Tax
  getVehicleTax: (_token: string) => ok({ records: loadLocalErpDb().vehicleTax }),

  createVehicleTax: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const id = uid('vt');
    const taxCode = `TAX-${new Date().getFullYear()}-${String(db.vehicleTax.length + 1).padStart(3, '0')}`;
    const veh = db.vehicles.find((v) => v.id === body.vehicleId);
    db.vehicleTax.unshift({
      id,
      taxCode,
      vehicleId: String(body.vehicleId || veh?.id || ''),
      vehicleCode: veh?.vehicleCode || String(body.vehicleCode || ''),
      vehicleName: String(body.vehicleName || veh?.name || ''),
      plateNumber: String(body.plateNumber || veh?.plateNumber || ''),
      taxType: String(body.taxType || 'Pajak Tahunan STNK'),
      dueDate: String(body.dueDate || getLocalIsoDate()),
      nextDueDate: body.nextDueDate ? String(body.nextDueDate) : undefined,
      amount: Number(body.amount) || 0,
      paymentStatus: (body.paymentStatus as VehicleTaxRecord['paymentStatus']) || 'Belum Bayar',
      paymentDate: (body.paymentDate as string | null) ?? null,
      paymentEvidence: String(body.paymentEvidence || ''),
      pic: String(body.pic || 'Admin GA'),
      notes: String(body.notes || ''),
    });
    saveLocalErpDb(db, 'vehicle-tax-create');
    return ok({ id, taxCode });
  },

  updateVehicleTax: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.vehicleTax.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.vehicleTax[idx] = { ...db.vehicleTax[idx], ...body } as VehicleTaxRecord;
      saveLocalErpDb(db, 'vehicle-tax-update');
    }
    return ok({ updated: true });
  },

  deleteVehicleTax: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    const before = db.vehicleTax.length;
    db.vehicleTax = db.vehicleTax.filter((r) => r.id !== id);
    if (db.vehicleTax.length !== before) {
      saveLocalErpDb(db, 'vehicle-tax-delete');
    }
    return ok({ deleted: true });
  },

  // Parking Revenue
  getParkingRevenue: (_token: string) => ok({ transactions: loadLocalErpDb().parkingTransactions }),

  createParkingTransaction: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const id = uid('pt');
    const txCode = `PTX-${String(db.parkingTransactions.length + 1).padStart(3, '0')}`;
    const grossRevenue = Number(body.grossRevenue) || 0;
    const discount = Number(body.discount) || 0;
    const refund = Number(body.refund) || 0;
    const netRevenue = calculateNetRevenue(grossRevenue, discount, refund);
    db.parkingTransactions.unshift({
      id,
      txCode,
      txDate: String(body.txDate || getLocalIsoDate()),
      shift: (body.shift as 'Pagi' | 'Siang' | 'Malam') || 'Pagi',
      cashier: String(body.cashier || 'Kasir Parkir'),
      parkingType: String(body.parkingType || 'Mobil Umum & Pasien'),
      transactionCount: Number(body.transactionCount) || 0,
      grossRevenue,
      discount,
      refund,
      netRevenue,
      cashPayment: Number(body.cashPayment) || 0,
      nonCashPayment: Number(body.nonCashPayment) || netRevenue,
      settlementStatus: (body.settlementStatus as ParkingTransactionRecord['settlementStatus']) || 'Settled',
      notes: String(body.notes || ''),
    });
    saveLocalErpDb(db, 'parking-tx-create');
    return ok({ id, txCode, netRevenue });
  },

  updateParkingTransaction: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.parkingTransactions.findIndex((t) => t.id === id);
    if (idx >= 0) {
      db.parkingTransactions[idx] = { ...db.parkingTransactions[idx], ...body } as ParkingTransactionRecord;
      saveLocalErpDb(db, 'parking-tx-update');
    }
    return ok({ updated: true });
  },

  // Audits
  getAudits: (_token: string) => ok({ audits: loadLocalErpDb().audits }),

  createAudit: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('aud');
    const auditCode = `AUD-${String(db.audits.length + 1).padStart(3, '0')}`;
    db.audits.unshift({
      id,
      auditCode,
      auditType: (body.auditType as AuditRecord['auditType']) || 'Parking Audit',
      auditDate: String(body.auditDate || getLocalIsoDate()),
      auditor: String(body.auditor || actor?.name || 'Admin GA'),
      location: String(body.location || 'Gedung Utama MHKN'),
      shift: String(body.shift || 'Pagi'),
      correctiveAction: String(body.correctiveAction || ''),
      pic: String(body.pic || 'Koordinator GA'),
      dueDate: String(body.dueDate || getLocalIsoDate()),
      status: (body.status as AuditRecord['status']) || 'Open',
      closingDate: null,
      evidenceRef: String(body.evidenceRef || ''),
      checklists: Array.isArray(body.checklists) ? (body.checklists as AuditRecord['checklists']) : [],
      findings: Array.isArray(body.findings) ? (body.findings as AuditRecord['findings']) : [],
    });
    saveLocalErpDb(db, 'audit-create');
    return ok({ id, auditCode });
  },

  updateAudit: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.audits.findIndex((a) => a.id === id);
    if (idx >= 0) {
      db.audits[idx] = { ...db.audits[idx], ...body } as AuditRecord;
      saveLocalErpDb(db, 'audit-update');
    }
    return ok({ updated: true });
  },

  // SLA & Inspections
  getSla: (_token: string) => ok({ records: loadLocalErpDb().slas }),

  createSla: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const rec = createSlaRecordLocal(db, body, actor);
    saveLocalErpDb(db, 'sla-create');
    return ok({ id: rec.id, slaCode: rec.slaCode, status: rec.status });
  },

  updateSla: (token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.slas.findIndex((s) => s.id === id);
    let status = 'Menunggu';
    if (idx >= 0) {
      const merged = { ...db.slas[idx], ...body } as SlaRecord;
      merged.status = deriveSlaStatus(merged.requestDate, merged.targetDate, merged.actualDate);
      db.slas[idx] = merged;
      status = merged.status;
      appendActivityLog(db, actor, 'sla', 'UPDATE', 'sla', id, `Update SLA ${merged.slaCode} → ${status}`);
      saveLocalErpDb(db, 'sla-update');
    }
    return ok({ updated: true, status });
  },

  getInspections: (_token: string) => ok({ records: loadLocalErpDb().inspections }),

  createInspection: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('insp');
    const inspType = (body.inspectionType as 'Daily' | 'Weekly' | 'Monthly') || 'Daily';
    const inspectionCode = `INSP-${inspType[0]}-${String(db.inspections.length + 1).padStart(3, '0')}`;
    const checklist = (Array.isArray(body.checklist) ? body.checklist : []) as InspectionCheckItem[];
    const passed = checklist.filter((c) => c.passed).length;
    const score = checklist.length > 0 ? Math.round((passed / checklist.length) * 100) : 100;
    db.inspections.unshift({
      id,
      inspectionCode,
      inspectionType: inspType,
      inspectionDate: String(body.inspectionDate || getLocalIsoDate()),
      inspector: String(body.inspector || actor?.name || 'Petugas GA'),
      location: String(body.location || 'Gedung Utama MHKN'),
      checklist,
      findings: String(body.findings || ''),
      evidenceRef: String(body.evidenceRef || ''),
      correctiveAction: String(body.correctiveAction || ''),
      pic: String(body.pic || actor?.name || 'Petugas GA'),
      dueDate: String(body.dueDate || getLocalIsoDate()),
      status: (body.status as InspectionRecord['status']) || (score === 100 ? 'Closed' : 'Open'),
      score,
    });
    appendActivityLog(db, actor, 'inspections', 'CREATE', 'inspection', id, `Tambah inspeksi ${inspType} ${inspectionCode} (Skor ${score}%)`);
    saveLocalErpDb(db, 'inspection-create');
    return ok({ id, inspectionCode, score });
  },

  updateInspection: (token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.inspections.findIndex((i) => i.id === id);
    if (idx >= 0) {
      db.inspections[idx] = { ...db.inspections[idx], ...body } as InspectionRecord;
      appendActivityLog(db, actor, 'inspections', 'UPDATE', 'inspection', id, `Update inspeksi ${db.inspections[idx].inspectionCode}`);
      saveLocalErpDb(db, 'inspection-update');
    }
    return ok({ updated: true });
  },

  // Reports
  getReportHistory: (_token: string) => ok({ history: loadLocalErpDb().reportHistory }),

  generateReport: (token: string, body: Record<string, unknown>): Promise<GeneratedReportPayload> => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const category = (body.category as ReportCategory) || 'SLA';
    const periodType = (body.periodType as GeneratedReportPayload['periodType']) || 'Monthly';
    const dateFrom = String(body.dateFrom || getLocalIsoDate());
    const dateTo = String(body.dateTo || getLocalIsoDate());
    const reportCode = `RPT-${Date.now().toString().slice(-6)}`;

    let columns = ['Kode', 'Tanggal', 'Unit / Area', 'Deskripsi', 'Status'];
    let rows: Array<Record<string, string | number>> = [];

    if (category === 'SLA') {
      columns = ['Kode SLA', 'Bagian', 'Tanggal Target', 'Aktual', 'PIC', 'Status'];
      rows = db.slas.map((s) => ({
        'Kode SLA': s.slaCode,
        Bagian: s.category,
        'Tanggal Target': s.targetDate,
        Aktual: s.actualDate || '-',
        PIC: s.responsiblePerson,
        Status: s.status,
      }));
    } else if (category === 'Daily Inspection' || category === 'Weekly Inspection') {
      const targetType = category === 'Daily Inspection' ? 'Daily' : 'Weekly';
      columns = ['Kode', 'Tanggal', 'Lokasi', 'Inspektor', 'Skor (%)', 'Status'];
      rows = db.inspections
        .filter((i) => i.inspectionType === targetType)
        .map((i) => ({
          Kode: i.inspectionCode,
          Tanggal: i.inspectionDate,
          Lokasi: i.location,
          Inspektor: i.inspector,
          'Skor (%)': i.score,
          Status: i.status,
        }));
    } else if (category === 'Asset') {
      columns = ['Kode Aset', 'Nama Aset', 'Lokasi', 'Departemen', 'Kondisi', 'Status'];
      rows = db.assets.map((a) => ({
        'Kode Aset': a.assetCode,
        'Nama Aset': a.name,
        Lokasi: a.locationName,
        Departemen: a.departmentName,
        Kondisi: a.condition,
        Status: a.status,
      }));
    } else {
      rows = db.divisionOps.map((d) => ({
        Kode: d.recordCode,
        Tanggal: d.recordDate,
        'Unit / Area': `${d.division.toUpperCase()} · ${d.area}`,
        Deskripsi: d.title,
        Status: d.status,
      }));
    }

    const payload: GeneratedReportPayload = {
      reportCode,
      category,
      periodType,
      dateFrom,
      dateTo,
      generatedAt: new Date().toISOString(),
      generatedBy: actor?.name || 'Admin General Affair',
      companyName: db.settings.companyName,
      hospitalAddress: db.settings.hospitalAddress,
      kpis: [
        { label: 'Total Baris Data', value: String(rows.length) },
        { label: 'Periode Laporan', value: periodType },
      ],
      chartSeries: [
        { label: 'Total Data', value: rows.length },
      ],
      columns,
      rows,
      remarks: `Laporan ${category} dibuat secara lokal (Standalone Client-Side).`,
      approval: {
        preparedBy: actor?.name || 'Admin General Affair',
        approverTitle: db.settings.approvalTitle,
        approverName: db.settings.approverName,
      },
    };

    db.reportHistory.unshift({
      id: uid('rpt'),
      reportCode,
      category,
      periodType,
      dateFrom,
      dateTo,
      generatedBy: payload.generatedBy,
      createdAt: payload.generatedAt,
      summaryJson: JSON.stringify({ rowCount: rows.length }),
    });
    saveLocalErpDb(db, 'report-generate');
    return ok(payload);
  },

  // Master Data
  getMasterData: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({
      departments: db.departments,
      locations: db.locations,
      assetCategories: db.assetCategories,
      masterItems: db.masterItems,
    });
  },

  createDepartment: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const rec: DepartmentRecord = {
      id: uid('dept'),
      code: String(body.code || 'NEW'),
      name: String(body.name || 'Bagian Baru'),
      headName: String(body.headName || '-'),
    };
    db.departments.push(rec);
    saveLocalErpDb(db, 'department-create');
    return ok(rec);
  },

  deleteDepartment: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.departments = db.departments.filter((d) => d.id !== id);
    saveLocalErpDb(db, 'department-delete');
    return ok({ deleted: true });
  },

  createLocation: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const rec: LocationRecord = {
      id: uid('loc'),
      code: String(body.code || 'LOC'),
      name: String(body.name || 'Lokasi Baru'),
      floor: String(body.floor || 'Lantai 1'),
      building: String(body.building || 'Gedung Utama MHKN'),
    };
    db.locations.push(rec);
    saveLocalErpDb(db, 'location-create');
    return ok(rec);
  },

  createAssetCategory: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const rec: AssetCategoryRecord = {
      id: uid('cat'),
      code: String(body.code || 'CAT'),
      name: String(body.name || 'Kategori Baru'),
      description: String(body.description || ''),
    };
    db.assetCategories.push(rec);
    saveLocalErpDb(db, 'asset-category-create');
    return ok(rec);
  },

  createMasterItem: (_token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const rec: MasterItemRecord = {
      id: uid('mi'),
      categoryType: (body.categoryType as MasterItemRecord['categoryType']) || 'sla_category',
      code: String(body.code || 'ITEM'),
      name: String(body.name || 'Master Item'),
      description: String(body.description || ''),
      isActive: true,
    };
    db.masterItems.push(rec);
    saveLocalErpDb(db, 'master-item-create');
    return ok(rec);
  },

  updateMasterItem: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.masterItems.findIndex((i) => i.id === id);
    if (idx >= 0) {
      db.masterItems[idx] = { ...db.masterItems[idx], ...body } as MasterItemRecord;
      saveLocalErpDb(db, 'master-item-update');
    }
    return ok({ updated: true });
  },

  deleteMasterItem: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.masterItems = db.masterItems.filter((i) => i.id !== id);
    saveLocalErpDb(db, 'master-item-delete');
    return ok({ deleted: true });
  },

  // Users & RBAC
  getUsersAndRoles: (token: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const includeSecrets = isAdminRole(actor);
    return ok({
      users: db.users.map((u) => sanitizeUserForCaller(u, includeSecrets)),
      roles: db.roles,
    });
  },

  createUser: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!isAdminRole(actor)) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat menambahkan pengguna.', 403));
    }
    const id = uid('usr');
    const role = db.roles.find((r) => r.id === body.roleId || r.code === body.roleCode) ?? db.roles[2];
    const requestedBagian = String(body.departmentName || body.divisionScope || body.bagian || '').trim();
    const dept = db.departments.find(
      (d) => d.id === body.departmentId || (requestedBagian && d.name.toLowerCase() === requestedBagian.toLowerCase()),
    );
    const savedBagian = requestedBagian || dept?.name || null;
    const normalizedName = normalizeFullName(String(body.name || 'User Baru')) || 'User Baru';
    const rawCredential = String(body.password ?? body.pin ?? '').trim();
    if (!rawCredential) {
      return Promise.reject(new ErpApiError('Password / PIN wajib diisi.', 400));
    }
    const slug = normalizedName.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '') || 'user';
    const empSuffix = String(Math.floor(1000 + Math.random() * 9000));
    const employeeId = String(body.employeeId || '').trim() || `GA-${empSuffix}`;
    const email = String(body.email || '').trim() || `${slug}@mhkn.local`;
    db.users.push({
      id,
      name: normalizedName,
      email,
      employeeId,
      roleId: role.id,
      roleCode: role.code,
      roleName: role.name,
      departmentId: dept?.id ?? null,
      departmentName: savedBagian,
      divisionScope: String(body.divisionScope || savedBagian || 'Semua Bagian'),
      subDivisionScope: String(body.subDivisionScope || 'Seluruh Sub-Bagian'),
      password: rawCredential,
      pin: rawCredential,
      status: 'Aktif',
      createdAt: new Date().toISOString(),
    });
    appendActivityLog(db, actor, 'users', 'CREATE', 'user', id, `Menambahkan akun pengguna ${normalizedName}`);
    saveLocalErpDb(db, 'user-create');
    return ok({ id });
  },

  updateUser: (token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!isAdminRole(actor)) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat mengubah data pengguna.', 403));
    }
    const idx = db.users.findIndex((u) => u.id === id);
    if (idx >= 0) {
      const nextPatch: Record<string, unknown> = { ...body };
      if (typeof body.roleId === 'string') {
        const role = db.roles.find((r) => r.id === body.roleId);
        if (role) {
          nextPatch.roleCode = role.code;
          nextPatch.roleName = role.name;
        }
      }
      db.users[idx] = { ...db.users[idx], ...nextPatch } as ErpUser;
      saveLocalErpDb(db, 'user-update');
    }
    return ok({ updated: true });
  },

  rotateSuperAdminRecoveryKey: (_token: string) =>
    ok({ recoveryKey: `MHKN-GA-${Math.random().toString(36).slice(2, 8).toUpperCase()}` }),

  getGoogleRequests: (token: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const includeSecrets = isAdminRole(actor);
    return ok({
      requests: db.googleRequests.map((r) => sanitizeRequestForCaller(r, includeSecrets)),
    });
  },

  approveGoogleRequest: (
    token: string,
    id: string,
    assignment?: { roleId?: string; divisionScope?: string; subDivisionScope?: string },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!isAdminRole(actor)) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat menyetujui pendaftaran.', 403));
    }
    const rec = db.googleRequests.find((r) => r.id === id);
    if (rec) {
      rec.adminStatus = 'Disetujui';
      rec.reviewedBy = actor?.name ?? 'Admin GA';
      rec.reviewedAt = new Date().toISOString();

      const role =
        db.roles.find((r) => r.id === assignment?.roleId) ??
        db.roles.find((r) => r.code === 'USER') ??
        db.roles[2];
      const divScope = assignment?.divisionScope || rec.departmentName || 'General Affairs';
      const subScope = assignment?.subDivisionScope || 'Seluruh Sub-Bagian';
      const credential = (rec.rawPassword || rec.pin || '').trim();
      const normalizedName = normalizeFullName(rec.name) || rec.name;

      const existing = db.users.find(
        (u) => u.email.toLowerCase() === rec.email.toLowerCase() || u.name.toLowerCase() === normalizedName.toLowerCase(),
      );
      if (!existing && credential) {
        db.users.push({
          id: uid('usr'),
          name: normalizedName,
          email: rec.email,
          employeeId: `GA-${Math.floor(1000 + Math.random() * 9000)}`,
          roleId: role.id,
          roleCode: role.code,
          roleName: role.name,
          departmentId: rec.departmentId,
          departmentName: divScope,
          divisionScope: divScope,
          subDivisionScope: subScope,
          password: credential,
          pin: credential,
          status: 'Aktif',
          createdAt: new Date().toISOString(),
        });
      } else if (existing) {
        existing.roleId = role.id;
        existing.roleCode = role.code;
        existing.roleName = role.name;
        existing.divisionScope = divScope;
        existing.subDivisionScope = subScope;
        existing.status = 'Aktif';
        if (credential) {
          existing.password = credential;
          existing.pin = credential;
        }
      }
      appendActivityLog(db, actor, 'users', 'APPROVE', 'user_request', id, `Menyetujui pendaftaran ${normalizedName} (${divScope})`);
      saveLocalErpDb(db, 'google-req-approve');
    }
    return ok({
      approved: true,
      otp: String(Math.floor(100000 + Math.random() * 900000)),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      email: rec?.email || '',
      name: rec?.name || '',
    });
  },

  rejectGoogleRequest: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!isAdminRole(actor)) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat menolak pendaftaran.', 403));
    }
    const rec = db.googleRequests.find((r) => r.id === id);
    if (rec) {
      rec.adminStatus = 'Ditolak';
      rec.reviewedBy = actor?.name ?? 'Admin GA';
      rec.reviewedAt = new Date().toISOString();
      appendActivityLog(db, actor, 'users', 'REJECT', 'user_request', id, `Menolak pendaftaran ${rec.name}`);
      saveLocalErpDb(db, 'google-req-reject');
    }
    return ok({ rejected: true });
  },

  getRolePermissions: (_token: string, roleId: string) => {
    const db = loadLocalErpDb();
    const role = db.roles.find((r) => r.id === roleId);
    const stored = db.rolePermissions[roleId];
    if (stored) return ok({ permissions: stored });
    // Master pernah terisi lalu permissions/role dikosongkan: jangan
    // hidupkan permissions default. Default hanya bootstrap awal.
    if (hasEverHadUsers(db) || db.users.length > 0) return ok({ permissions: [] });
    return ok({ permissions: buildPermissionsForRole(role?.code ?? 'USER') });
  },

  saveRolePermissions: (token: string, roleId: string, permissions: RolePermissionEntry[]) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!isAdminRole(actor)) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat mengubah matriks hak akses role.', 403));
    }
    const role = db.roles.find((r) => r.id === roleId);
    db.rolePermissions[roleId] = permissions;
    appendActivityLog(
      db,
      actor,
      'users',
      'UPDATE',
      'role_permissions',
      roleId,
      `Memperbarui matriks hak akses role ${role?.name ?? roleId}`,
    );
    saveLocalErpDb(db, 'role-permissions-save');
    return ok({ updated: true, permissions });
  },

  // Settings, Dashboard Access Rules & Logs
  getDashboardAccessRules: (_token: string) => ok({ rules: loadLocalErpDb().dashboardAccessRules }),

  updateDashboardAccessRules: (token: string, rules: DashboardAccessRules) => {
    const db = loadLocalErpDb();
    if (!isAdminRole(getActorFromToken(db, token))) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat mengubah hak akses dashboard.', 403));
    }
    const normalized = normalizeDashboardAccessRules(rules);
    db.dashboardAccessRules = normalized;
    saveLocalErpDb(db, 'dashboard-access-rules');
    return ok({ updated: true, rules: normalized });
  },

  getSettings: (_token: string) => ok({ settings: loadLocalErpDb().settings }),

  updateSettings: (token: string, body: Partial<AppSettings>) => {
    const db = loadLocalErpDb();
    if (!isAdminRole(getActorFromToken(db, token))) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat mengubah pengaturan.', 403));
    }
    db.settings = { ...db.settings, ...body };
    saveLocalErpDb(db, 'settings-update');
    return ok({ updated: true });
  },

  getActivityLogs: (_token: string, limit = 60) => {
    const db = loadLocalErpDb();
    return ok({ logs: db.activityLogs.slice(0, limit) });
  },

  // Divisi Operasional GA
  getDivisionOps: (_token: string, division?: string, subModule?: string) => {
    const db = loadLocalErpDb();
    let records = [...db.divisionOps];
    if (division) {
      records = records.filter((r) => r.division.toLowerCase() === division.toLowerCase());
    }
    if (subModule) {
      records = records.filter((r) => r.subModule.toLowerCase() === subModule.toLowerCase());
    }
    return ok({ records });
  },

  createDivisionOps: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('div');
    const division = (body.division as GaDivisionKey) || 'security';
    const recordCode = `${division.slice(0, 3).toUpperCase()}-${new Date().getFullYear()}-${String(db.divisionOps.length + 1).padStart(3, '0')}`;
    const rec: DivisionOpsRecord = {
      id,
      recordCode,
      division,
      subModule: String(body.subModule || 'Operasional'),
      recordDate: String(body.recordDate || getLocalIsoDate()),
      shift: String(body.shift || 'Pagi'),
      area: String(body.area || 'Area RS MHKN'),
      title: String(body.title || 'Laporan Operasional'),
      pic: String(body.pic || actor?.name || 'Petugas GA'),
      metricValue: String(body.metricValue || '-'),
      status: (body.status as DivisionOpsRecord['status']) || 'Normal',
      notes: String(body.notes || ''),
      createdAt: new Date().toISOString(),
    };
    db.divisionOps.unshift(rec);
    appendActivityLog(db, actor, `div-${division}`, 'CREATE', 'division_ops', id, `Tambah laporan ${recordCode}: ${rec.title}`);
    saveLocalErpDb(db, 'division-ops-create');
    return ok({ id, recordCode });
  },

  updateDivisionOps: (token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.divisionOps.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.divisionOps[idx] = { ...db.divisionOps[idx], ...body } as DivisionOpsRecord;
      appendActivityLog(db, actor, 'division-ops', 'UPDATE', 'division_ops', id, `Update laporan ${db.divisionOps[idx].recordCode}`);
      saveLocalErpDb(db, 'division-ops-update');
    }
    return ok({ updated: true });
  },

  deleteDivisionOps: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    db.divisionOps = db.divisionOps.filter((r) => r.id !== id);
    appendActivityLog(db, actor, 'division-ops', 'DELETE', 'division_ops', id, `Hapus laporan divisi ${id}`);
    saveLocalErpDb(db, 'division-ops-delete');
    return ok({ deleted: true });
  },

  // Perizinan
  getLicenses: (_token: string) => ok({ records: loadLocalErpDb().licenses }),

  createLicense: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('lic');
    const licenseCode = `IZN-${new Date().getFullYear()}-${String(db.licenses.length + 1).padStart(3, '0')}`;
    db.licenses.unshift({
      id,
      licenseCode,
      licenseName: String(body.licenseName || 'Dokumen Perizinan'),
      issuer: String(body.issuer || 'Instansi Terkait'),
      category: String(body.category || 'Outsource'),
      issueDate: String(body.issueDate || getLocalIsoDate()),
      expiryDate: String(body.expiryDate || getLocalIsoDate()),
      pic: String(body.pic || actor?.name || 'Admin GA'),
      renewalStatus: (body.renewalStatus as GaLicenseRecord['renewalStatus']) || 'Aktif',
      slaDays: Number(body.slaDays) || 30,
      notes: String(body.notes || ''),
      createdAt: new Date().toISOString(),
    });
    saveLocalErpDb(db, 'license-create');
    return ok({ id, licenseCode });
  },

  updateLicense: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.licenses.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.licenses[idx] = { ...db.licenses[idx], ...body } as GaLicenseRecord;
      saveLocalErpDb(db, 'license-update');
    }
    return ok({ updated: true });
  },

  deleteLicense: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.licenses = db.licenses.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'license-delete');
    return ok({ deleted: true });
  },

  // Budget
  getBudgets: (_token: string) => ok({ records: loadLocalErpDb().budgets }),

  createBudget: (token: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const id = uid('bdg');
    const budgetCode = `BDG-${new Date().getFullYear()}-${String(db.budgets.length + 1).padStart(2, '0')}`;
    db.budgets.unshift({
      id,
      budgetCode,
      divisionName: String(body.divisionName || 'General Affairs'),
      period: String(body.period || getLocalIsoDate().slice(0, 7)),
      category: (body.category as GaBudgetRecord['category']) || 'Alokasi Rutin',
      title: String(body.title || 'Pos Anggaran GA'),
      allocatedAmount: Number(body.allocatedAmount) || 0,
      realizedAmount: Number(body.realizedAmount) || 0,
      requester: String(body.requester || actor?.name || 'Admin GA'),
      verificationStatus: (body.verificationStatus as GaBudgetRecord['verificationStatus']) || 'Draft',
      notes: String(body.notes || ''),
      createdAt: new Date().toISOString(),
    });
    saveLocalErpDb(db, 'budget-create');
    return ok({ id, budgetCode });
  },

  updateBudget: (_token: string, id: string, body: Record<string, unknown>) => {
    const db = loadLocalErpDb();
    const idx = db.budgets.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.budgets[idx] = { ...db.budgets[idx], ...body } as GaBudgetRecord;
      saveLocalErpDb(db, 'budget-update');
    }
    return ok({ updated: true });
  },

  deleteBudget: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.budgets = db.budgets.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'budget-delete');
    return ok({ deleted: true });
  },

  // Super Admin Database Worksheet Explorer (LocalStorage)
  resetUserPassword: (token: string, id: string, newPin: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    if (!isAdminRole(actor)) {
      return Promise.reject(new ErpApiError('Hanya Admin yang dapat me-reset Password/PIN pengguna.', 403));
    }
    const clean = (newPin || '').trim();
    if (!clean) {
      return Promise.reject(new ErpApiError('Password / PIN baru tidak boleh kosong.', 400));
    }
    const idx = db.users.findIndex((u) => u.id === id);
    if (idx < 0) {
      return Promise.reject(new ErpApiError('Pengguna tidak ditemukan.', 404));
    }
    db.users[idx] = { ...db.users[idx], password: clean, pin: clean };
    appendActivityLog(db, actor, 'users', 'UPDATE', 'user', id, `Reset Password/PIN untuk ${db.users[idx].name}`);
    saveLocalErpDb(db, 'user-reset-password');
    return ok({ updated: true });
  },

  getDatabaseWorksheetOverview: (_token: string): Promise<DatabaseWorksheetOverview> => {
    const db = loadLocalErpDb();
    return ok({
      databaseName: 'DASHBOARD_GA_MHKN_LOCAL',
      engine: 'Browser LocalStorage + Google Sheets Sync',
      externalWorksheetUrl: db.externalWorksheetUrl,
      externalWorksheetName: db.externalWorksheetName,
      tables: [
        { tableName: 'division_ops', label: 'Pelaporan 9 Bagian', sheetName: 'Pelaporan_Bagian', rowCount: db.divisionOps.length },
        { tableName: 'slas', label: 'SLA Periode', sheetName: 'SLA_Periode', rowCount: db.slas.length },
        { tableName: 'inspections', label: 'Inspeksi GA (D/W/M)', sheetName: 'Inspeksi_GA', rowCount: db.inspections.length },
        { tableName: 'assets', label: 'Aset Non Medis', sheetName: 'Aset_Non_Medis', rowCount: db.assets.length },
        { tableName: 'licenses', label: 'Perizinan GA', sheetName: 'Perizinan_GA', rowCount: db.licenses.length },
        { tableName: 'budgets', label: 'Budget GA', sheetName: 'Budget_GA', rowCount: db.budgets.length },
      ],
    });
  },

  getDatabaseWorksheetTable: (_token: string, tableName: string): Promise<DatabaseWorksheetTableData> => {
    const db = loadLocalErpDb();
    if (tableName === 'slas') {
      return ok({
        tableName,
        label: 'SLA Periode',
        sheetName: 'SLA_Periode',
        columns: ['Kode', 'Bagian', 'Target', 'Aktual', 'PIC', 'Status', 'Catatan'],
        rows: db.slas.map((s) => ({
          Kode: s.slaCode,
          Bagian: s.category,
          Target: s.targetDate,
          Aktual: s.actualDate || '-',
          PIC: s.responsiblePerson,
          Status: s.status,
          Catatan: s.notes,
        })),
      });
    }
    if (tableName === 'inspections') {
      return ok({
        tableName,
        label: 'Inspeksi GA',
        sheetName: 'Inspeksi_GA',
        columns: ['Kode', 'Tipe', 'Tanggal', 'Lokasi', 'Inspektor', 'Skor', 'Status'],
        rows: db.inspections.map((i) => ({
          Kode: i.inspectionCode,
          Tipe: i.inspectionType,
          Tanggal: i.inspectionDate,
          Lokasi: i.location,
          Inspektor: i.inspector,
          Skor: i.score,
          Status: i.status,
        })),
      });
    }
    return ok({
      tableName,
      label: 'Pelaporan Bagian',
      sheetName: 'Pelaporan_Bagian',
      columns: ['Kode', 'Bagian', 'Sub-Modul', 'Tanggal', 'Shift', 'Area', 'Judul', 'Status'],
      rows: db.divisionOps.map((d) => ({
        Kode: d.recordCode,
        Bagian: d.division,
        'Sub-Modul': d.subModule,
        Tanggal: d.recordDate,
        Shift: d.shift,
        Area: d.area,
        Judul: d.title,
        Status: d.status,
      })),
    });
  },

  exportAllDatabaseWorksheets: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({
      sheets: [
        {
          sheetName: 'Pelaporan_Bagian',
          columns: ['Kode', 'Bagian', 'SubModul', 'Tanggal', 'Shift', 'Area', 'Judul', 'PIC', 'Status'],
          rows: db.divisionOps.map((d) => ({
            Kode: d.recordCode,
            Bagian: d.division,
            SubModul: d.subModule,
            Tanggal: d.recordDate,
            Shift: d.shift,
            Area: d.area,
            Judul: d.title,
            PIC: d.pic,
            Status: d.status,
          })),
        },
        {
          sheetName: 'SLA_Periode',
          columns: ['Kode', 'Bagian', 'Target', 'Aktual', 'PIC', 'Status', 'Catatan'],
          rows: db.slas.map((s) => ({
            Kode: s.slaCode,
            Bagian: s.category,
            Target: s.targetDate,
            Aktual: s.actualDate || '-',
            PIC: s.responsiblePerson,
            Status: s.status,
            Catatan: s.notes,
          })),
        },
        {
          sheetName: 'Inspeksi_GA',
          columns: ['Kode', 'Tipe', 'Tanggal', 'Lokasi', 'Inspektor', 'Skor', 'Status'],
          rows: db.inspections.map((i) => ({
            Kode: i.inspectionCode,
            Tipe: i.inspectionType,
            Tanggal: i.inspectionDate,
            Lokasi: i.location,
            Inspektor: i.inspector,
            Skor: i.score,
            Status: i.status,
          })),
        },
      ],
    });
  },

  saveExternalWorksheetLink: (_token: string, body: { url: string; name: string }) => {
    const db = loadLocalErpDb();
    db.externalWorksheetUrl = body.url;
    db.externalWorksheetName = body.name;
    saveLocalErpDb(db, 'external-worksheet-link');
    return ok({ updated: true, externalWorksheetUrl: body.url, externalWorksheetName: body.name });
  },

  // Vehicle Hygiene Logs
  getVehicleHygieneLogs: (
    _token: string,
    params?: { logDate?: string; month?: string; category?: VehicleHygieneCategory; plateNumber?: string },
  ) => {
    const db = loadLocalErpDb();
    let logs = [...db.vehicleHygieneLogs];
    if (params?.month) logs = logs.filter((l) => l.logDate.startsWith(params.month!));
    else if (params?.logDate) logs = logs.filter((l) => l.logDate === params.logDate);
    if (params?.category) logs = logs.filter((l) => l.vehicleCategory === params.category);
    if (params?.plateNumber) logs = logs.filter((l) => l.plateNumber === params.plateNumber);
    return ok({ logs });
  },

  saveVehicleHygieneLog: (
    _token: string,
    body: {
      logDate: string;
      vehicleCategory: VehicleHygieneCategory;
      plateNumber: string;
      vehicleBrand: string;
      manufactureYear: string;
      monthLabel: string;
      shift: VehicleHygieneShift;
      items: VehicleHygieneCheckState[];
      photoAttachmentId?: string | null;
      photoName?: string;
      signatureData?: string;
      driverParaf?: string;
      staffGaName?: string;
      staffGaSignatureData?: string;
      igdParaf?: string;
      igdSignatureData?: string;
      picName?: string;
      notes?: string;
    },
  ) => {
    const db = loadLocalErpDb();
    const existingIdx = db.vehicleHygieneLogs.findIndex(
      (l) => l.logDate === body.logDate && l.plateNumber === body.plateNumber && l.shift === body.shift,
    );
    const id = existingIdx >= 0 ? db.vehicleHygieneLogs[existingIdx].id : uid('vhl');
    const rec: VehicleHygieneLogRecord = {
      id,
      logDate: body.logDate,
      vehicleCategory: body.vehicleCategory,
      plateNumber: body.plateNumber,
      vehicleBrand: body.vehicleBrand,
      manufactureYear: body.manufactureYear,
      monthLabel: body.monthLabel,
      shift: body.shift,
      items: body.items,
      photoAttachmentId: body.photoAttachmentId ?? null,
      photoName: body.photoName ?? '',
      signatureData: body.signatureData ?? '',
      driverParaf: body.driverParaf,
      staffGaName: body.staffGaName,
      staffGaSignatureData: body.staffGaSignatureData,
      igdParaf: body.igdParaf,
      igdSignatureData: body.igdSignatureData,
      picName: body.picName ?? '',
      notes: body.notes,
      updatedAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) db.vehicleHygieneLogs[existingIdx] = rec;
    else db.vehicleHygieneLogs.unshift(rec);
    saveLocalErpDb(db, 'vehicle-hygiene-save');
    return ok({ id, saved: true });
  },

  // Fleet Operational Logs
  getFleetOperationalLogs: (
    _token: string,
    params?: { logDate?: string; month?: string; category?: VehicleHygieneCategory; plateNumber?: string },
  ) => {
    const db = loadLocalErpDb();
    let logs = [...db.fleetOperationalLogs];
    if (params?.month) logs = logs.filter((l) => l.logDate.startsWith(params.month!));
    else if (params?.logDate) logs = logs.filter((l) => l.logDate === params.logDate);
    if (params?.category) logs = logs.filter((l) => l.vehicleCategory === params.category);
    if (params?.plateNumber) logs = logs.filter((l) => l.plateNumber === params.plateNumber);
    return ok({ logs });
  },

  saveFleetOperationalLog: (
    _token: string,
    body: {
      logDate: string;
      vehicleCategory: VehicleHygieneCategory;
      plateNumber: string;
      vehicleBrand: string;
      manufactureYear: string;
      monthLabel: string;
      shift: VehicleHygieneShift;
      items: VehicleHygieneCheckState[];
      driverParaf?: string;
      staffGaParaf?: string;
      staffGaSignatureData?: string;
      igdParaf?: string;
      igdSignatureData?: string;
      picName?: string;
      signatureData?: string;
      odometer?: number;
      notes?: string;
      generalNotes?: string;
      photoAttachments?: Array<{ attachmentId: string; fileName: string }>;
    },
  ) => {
    const db = loadLocalErpDb();
    const existingIdx = db.fleetOperationalLogs.findIndex(
      (l) => l.logDate === body.logDate && l.plateNumber === body.plateNumber && l.shift === body.shift,
    );
    const id = existingIdx >= 0 ? db.fleetOperationalLogs[existingIdx].id : uid('fol');
    const cleanOdo =
      typeof body.odometer === 'number' && Number.isFinite(body.odometer) && body.odometer > 0
        ? Math.round(body.odometer)
        : undefined;
    const rec: FleetOperationalLogRecord = {
      id,
      logDate: body.logDate,
      vehicleCategory: body.vehicleCategory,
      plateNumber: body.plateNumber,
      vehicleBrand: body.vehicleBrand,
      manufactureYear: body.manufactureYear,
      monthLabel: body.monthLabel,
      shift: body.shift,
      items: body.items,
      driverParaf: body.driverParaf ?? '',
      staffGaParaf: body.staffGaParaf ?? '',
      staffGaSignatureData: body.staffGaSignatureData,
      igdParaf: body.igdParaf ?? '',
      igdSignatureData: body.igdSignatureData,
      picName: body.picName ?? '',
      signatureData: body.signatureData ?? '',
      odometer: cleanOdo,
      notes: body.notes ?? '',
      generalNotes: body.generalNotes ?? '',
      photoAttachments: body.photoAttachments,
      updatedAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) db.fleetOperationalLogs[existingIdx] = rec;
    else db.fleetOperationalLogs.unshift(rec);

    let serviceAutomationAction: 'created' | 'updated' | 'none' = 'none';
    let serviceTargetOdo = 0;

    if (cleanOdo && cleanOdo > 0) {
      const normalizedPlate = (body.plateNumber || '').trim().toUpperCase();
      const vehIdx = db.vehicles.findIndex(
        (v) => v.plateNumber.trim().toUpperCase() === normalizedPlate,
      );
      if (vehIdx >= 0) {
        const autoRes = applyChecklistOdometerServiceAutomation({
          vehicle: db.vehicles[vehIdx],
          maintenanceRecords: db.vehicleMaintenance,
          odometerTerbaru: cleanOdo,
          checklistDate: body.logDate,
          generateId: () => uid('vm'),
        });
        db.vehicles[vehIdx] = autoRes.updatedVehicle;
        db.vehicleMaintenance = autoRes.updatedRecords;
        serviceAutomationAction = autoRes.action;
        serviceTargetOdo = autoRes.targetOdo;
      }
    }

    saveLocalErpDb(db, 'fleet-op-log-save');
    return ok({
      id,
      saved: true,
      serviceAutomation: {
        action: serviceAutomationAction,
        targetOdo: serviceTargetOdo,
      },
    });
  },

  // Hygiene Monthly Cleaning
  getHygieneMonthlyLogs: (_token: string, formType?: HygieneMonthlyFormType) => {
    const db = loadLocalErpDb();
    const logs = formType ? db.hygieneMonthlyLogs.filter((l) => l.formType === formType) : db.hygieneMonthlyLogs;
    return ok({ logs });
  },

  createHygieneMonthlyLog: (
    _token: string,
    body: {
      formType: HygieneMonthlyFormType;
      location: string;
      cleanDate: string;
      officerName: string;
      signatureData?: string;
      csOfficerName?: string;
      csSignatureData?: string;
      hkOfficerName?: string;
      hkSignatureData?: string;
      photoDataUrl?: string;
      photoFileName?: string;
      monthIndex?: number;
      recordYear?: string;
      notes?: string;
    },
  ) => {
    const db = loadLocalErpDb();
    const id = uid('hml');
    db.hygieneMonthlyLogs.unshift({
      id,
      formType: body.formType,
      location: body.location,
      cleanDate: body.cleanDate,
      officerName: body.officerName,
      signatureData: body.signatureData ?? body.csSignatureData ?? '',
      csOfficerName: body.csOfficerName,
      csSignatureData: body.csSignatureData,
      hkOfficerName: body.hkOfficerName,
      hkSignatureData: body.hkSignatureData,
      photoDataUrl: body.photoDataUrl,
      photoFileName: body.photoFileName,
      monthIndex: body.monthIndex,
      recordYear: body.recordYear,
      notes: body.notes ?? '',
      createdAt: new Date().toISOString(),
    });
    saveLocalErpDb(db, 'hygiene-monthly-create');
    return ok({ id });
  },

  deleteHygieneMonthlyLog: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.hygieneMonthlyLogs = db.hygieneMonthlyLogs.filter((l) => l.id !== id);
    saveLocalErpDb(db, 'hygiene-monthly-delete');
    return ok({ deleted: true });
  },

  // Hygiene Logistics
  getHygieneLogistics: (_token: string, sourceGroup?: HygieneLogisticsSource) => {
    const db = loadLocalErpDb();
    const records = sourceGroup ? db.hygieneLogistics.filter((r) => r.sourceGroup === sourceGroup) : db.hygieneLogistics;
    return ok({ records });
  },

  createHygieneLogistics: (
    _token: string,
    body: {
      sourceGroup: HygieneLogisticsSource;
      itemName: string;
      qty: number;
      unit: string;
      area: string;
      reportDate: string;
      officerName: string;
      status?: 'Tersedia' | 'Permintaan' | 'Dikirim' | 'Selesai';
      notes?: string;
    },
  ) => {
    const db = loadLocalErpDb();
    const id = uid('hlog');
    const recordCode = `LOG-${String(db.hygieneLogistics.length + 1).padStart(3, '0')}`;
    db.hygieneLogistics.unshift({
      id,
      recordCode,
      sourceGroup: body.sourceGroup,
      itemName: body.itemName,
      qty: body.qty,
      unit: body.unit,
      area: body.area,
      reportDate: body.reportDate,
      officerName: body.officerName,
      status: body.status ?? 'Tersedia',
      notes: body.notes ?? '',
      createdAt: new Date().toISOString(),
    });
    saveLocalErpDb(db, 'hygiene-logistics-create');
    return ok({ id, recordCode });
  },

  updateHygieneLogistics: (
    _token: string,
    id: string,
    body: { status?: 'Tersedia' | 'Permintaan' | 'Dikirim' | 'Selesai'; qty?: number; notes?: string },
  ) => {
    const db = loadLocalErpDb();
    const idx = db.hygieneLogistics.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.hygieneLogistics[idx] = { ...db.hygieneLogistics[idx], ...body };
      saveLocalErpDb(db, 'hygiene-logistics-update');
    }
    return ok({ updated: true });
  },

  deleteHygieneLogistics: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.hygieneLogistics = db.hygieneLogistics.filter((r) => r.id !== id);
    saveLocalErpDb(db, 'hygiene-logistics-delete');
    return ok({ deleted: true });
  },

  // Hygiene Monitoring
  getHygieneMonitoring: (_token: string, category?: HygieneCategoryKey) => {
    const db = loadLocalErpDb();
    const items = category ? db.hygieneItems.filter((i) => i.categoryKey === category) : db.hygieneItems;
    const refillLogs = category ? db.hygieneRefillLogs.filter((l) => l.categoryKey === category) : db.hygieneRefillLogs;
    return ok({ items, refillLogs });
  },

  createHygieneMonitoringItem: (
    _token: string,
    body: {
      categoryKey: HygieneCategoryKey;
      area: string;
      productType: string;
      vendor?: string;
      statusIsi: 'Terisi Baik' | 'Hampir Habis' | 'Perlu Isi Ulang';
      stockQty?: number;
      stockUnit?: string;
      minStock?: number;
      officerName?: string;
      notes?: string;
    },
  ) => {
    const db = loadLocalErpDb();
    const id = uid('hitem');
    const code = `HYG-${String(db.hygieneItems.length + 1).padStart(3, '0')}`;
    const nowIso = new Date().toISOString();
    db.hygieneItems.unshift({
      id,
      categoryKey: body.categoryKey,
      code,
      area: body.area,
      productType: body.productType,
      vendor: body.vendor ?? '-',
      statusIsi: body.statusIsi,
      stockQty: body.stockQty ?? 10,
      stockUnit: body.stockUnit ?? 'Unit',
      minStock: body.minStock ?? 3,
      lastCheckedAt: nowIso,
      officerName: body.officerName ?? 'PJ Hygiene',
      notes: body.notes ?? '',
      updatedAt: nowIso,
    });
    saveLocalErpDb(db, 'hygiene-item-create');
    return ok({ id, code });
  },

  updateHygieneMonitoringItem: (
    _token: string,
    id: string,
    body: { statusIsi?: 'Terisi Baik' | 'Hampir Habis' | 'Perlu Isi Ulang'; stockQty?: number; officerName?: string; notes?: string },
  ) => {
    const db = loadLocalErpDb();
    const idx = db.hygieneItems.findIndex((i) => i.id === id);
    if (idx >= 0) {
      const nowIso = new Date().toISOString();
      db.hygieneItems[idx] = { ...db.hygieneItems[idx], ...body, lastCheckedAt: nowIso, updatedAt: nowIso };
      saveLocalErpDb(db, 'hygiene-item-update');
    }
    return ok({ updated: true });
  },

  refillHygieneMonitoringItem: (
    _token: string,
    id: string,
    body: { qtyAdded: number; officerName?: string; notes?: string },
  ) => {
    const db = loadLocalErpDb();
    const item = db.hygieneItems.find((i) => i.id === id);
    const logId = uid('hrfl');
    let stockQty = body.qtyAdded;
    if (item) {
      item.stockQty = (item.stockQty || 0) + (Number(body.qtyAdded) || 0);
      item.statusIsi = 'Terisi Baik';
      item.updatedAt = new Date().toISOString();
      stockQty = item.stockQty;
      db.hygieneRefillLogs.unshift({
        id: logId,
        itemId: item.id,
        categoryKey: item.categoryKey,
        refillDate: getLocalIsoDate(),
        refillTime: new Date().toTimeString().slice(0, 5),
        area: item.area,
        productType: item.productType,
        vendor: item.vendor,
        qtyAdded: body.qtyAdded,
        unit: item.stockUnit,
        officerName: body.officerName ?? 'PJ Hygiene',
        notes: body.notes ?? '',
        createdAt: new Date().toISOString(),
      });
      saveLocalErpDb(db, 'hygiene-item-refill');
    }
    return ok({ id: logId, stockQty });
  },

  deleteHygieneMonitoringItem: (_token: string, id: string) => {
    const db = loadLocalErpDb();
    db.hygieneItems = db.hygieneItems.filter((i) => i.id !== id);
    saveLocalErpDb(db, 'hygiene-item-delete');
    return ok({ deleted: true });
  },

  // Public Barcode / QR Scan Vehicle Operational & Hygiene Checklist (100% Client-Side)
  getPublicVehicleChecklist: (params: {
    plate?: string;
    barcode?: string;
    category?: string;
    date?: string;
  }) => {
    const db = loadLocalErpDb();
    const units = getPublicVehicleCatalog(db);
    const selectedUnit =
      units.find((u) => (params.plate && u.plateNumber === params.plate) || (params.barcode && u.barcodeId === params.barcode)) ??
      units.find((u) => params.category && u.category === params.category) ??
      units[0];
    const logDate = params.date || getLocalIsoDate();
    const operationalLogs = db.fleetOperationalLogs.filter(
      (l) => l.plateNumber === selectedUnit.plateNumber && l.logDate === logDate,
    );
    const hygieneLogs = db.vehicleHygieneLogs.filter(
      (l) => l.plateNumber === selectedUnit.plateNumber && l.logDate === logDate,
    );
    const photoPreviews: Record<string, string> = {};
    for (const [k, att] of Object.entries(db.attachments)) {
      photoPreviews[k] = att.dataBase64.startsWith('data:')
        ? att.dataBase64
        : `data:${att.mimeType};base64,${att.dataBase64}`;
    }
    return ok({
      logDate,
      selectedUnit,
      units,
      recentDates: [logDate],
      operationalLogs,
      hygieneLogs,
      photoPreviews,
    });
  },

  // Linen & Laundry — 1. Kartu Stok Linen
  getLinenStockCards: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.linenStockCards });
  },

  createLinenStockCard: (token: string, body: Omit<LinenStockCardRecord, 'id' | 'createdAt'>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const rec: LinenStockCardRecord = {
      id: uid('lsc'),
      linenName: String(body.linenName || '').trim(),
      substoreName: String(body.substoreName || '').trim(),
      rack: String(body.rack || '').trim(),
      drawer: String(body.drawer || '').trim(),
      entryDate: String(body.entryDate || getLocalIsoDate()),
      fromTo: String(body.fromTo || '').trim(),
      qtyIn: Number(body.qtyIn) || 0,
      qtyOut: Number(body.qtyOut) || 0,
      balance: Number(body.balance) || 0,
      batch: String(body.batch || '').trim(),
      expiredDate: String(body.expiredDate || '').trim(),
      picParaf: String(body.picParaf || actor?.name || '').trim(),
      createdAt: new Date().toISOString(),
    };
    db.linenStockCards.unshift(rec);
    appendActivityLog(db, actor, 'linen', 'CREATE', 'linen_stock_card', rec.id, `Catat Kartu Stok Linen: ${rec.linenName} (${rec.fromTo})`);
    saveLocalErpDb(db, 'linen-stock-create');
    return ok({ id: rec.id, record: rec });
  },

  updateLinenStockCard: (token: string, id: string, body: Partial<Omit<LinenStockCardRecord, 'id' | 'createdAt'>>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.linenStockCards.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.linenStockCards[idx] = { ...db.linenStockCards[idx], ...body };
      appendActivityLog(db, actor, 'linen', 'UPDATE', 'linen_stock_card', id, `Ubah Kartu Stok Linen: ${db.linenStockCards[idx].linenName}`);
      saveLocalErpDb(db, 'linen-stock-update');
    }
    return ok({ updated: true });
  },

  deleteLinenStockCard: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    db.linenStockCards = db.linenStockCards.filter((r) => r.id !== id);
    appendActivityLog(db, actor, 'linen', 'DELETE', 'linen_stock_card', id, 'Hapus baris Kartu Stok Linen');
    saveLocalErpDb(db, 'linen-stock-delete');
    return ok({ deleted: true });
  },

  // Linen & Laundry — 2. Checklist Kebersihan Ruang Linen Bersih
  getLinenCleanroomChecklists: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.linenCleanroomChecklists });
  },

  createLinenCleanroomChecklist: (token: string, body: Omit<LinenCleanroomChecklistRecord, 'id' | 'createdAt'>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const rec: LinenCleanroomChecklistRecord = {
      id: uid('lcr'),
      month: String(body.month || getLocalIsoDate().slice(0, 7)),
      shift: body.shift === 'Shift II' ? 'Shift II' : 'Shift I',
      date: String(body.date || getLocalIsoDate()),
      cleaningTime: String(body.cleaningTime || ''),
      dinding: (body.dinding as LinenCheckMark) || '',
      lantai: (body.lantai as LinenCheckMark) || '',
      plafond: (body.plafond as LinenCheckMark) || '',
      pintu: (body.pintu as LinenCheckMark) || '',
      mejaKursi: (body.mejaKursi as LinenCheckMark) || '',
      tempatSampah: (body.tempatSampah as LinenCheckMark) || '',
      lemariRak: (body.lemariRak as LinenCheckMark) || '',
      operativeParaf: String(body.operativeParaf || '').trim(),
      pengawasParaf: String(body.pengawasParaf || '').trim(),
      unitParaf: String(body.unitParaf || '').trim(),
      createdAt: new Date().toISOString(),
    };
    db.linenCleanroomChecklists.unshift(rec);
    appendActivityLog(db, actor, 'linen', 'CREATE', 'linen_cleanroom', rec.id, `Checklist Kebersihan Ruang Linen Bersih (${rec.date} · ${rec.shift})`);
    saveLocalErpDb(db, 'linen-cleanroom-create');
    return ok({ id: rec.id, record: rec });
  },

  updateLinenCleanroomChecklist: (
    token: string,
    id: string,
    body: Partial<Omit<LinenCleanroomChecklistRecord, 'id' | 'createdAt'>>,
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.linenCleanroomChecklists.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.linenCleanroomChecklists[idx] = { ...db.linenCleanroomChecklists[idx], ...body };
      appendActivityLog(db, actor, 'linen', 'UPDATE', 'linen_cleanroom', id, 'Ubah Checklist Kebersihan Ruang Linen Bersih');
      saveLocalErpDb(db, 'linen-cleanroom-update');
    }
    return ok({ updated: true });
  },

  deleteLinenCleanroomChecklist: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    db.linenCleanroomChecklists = db.linenCleanroomChecklists.filter((r) => r.id !== id);
    appendActivityLog(db, actor, 'linen', 'DELETE', 'linen_cleanroom', id, 'Hapus Checklist Kebersihan Ruang Linen Bersih');
    saveLocalErpDb(db, 'linen-cleanroom-delete');
    return ok({ deleted: true });
  },

  // Linen & Laundry — 3. Checklist Vendor Laundry
  getLinenVendorChecklists: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.linenVendorChecklists });
  },

  createLinenVendorChecklist: (token: string, body: Omit<LinenVendorChecklistRecord, 'id' | 'createdAt'>) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const rec: LinenVendorChecklistRecord = {
      id: uid('lvc'),
      month: String(body.month || getLocalIsoDate().slice(0, 7)),
      date: String(body.date || getLocalIsoDate()),
      arrivalTime: String(body.arrivalTime || ''),
      apdApron: (body.apdApron as LinenCheckMark) || '',
      apdMasker: (body.apdMasker as LinenCheckMark) || '',
      apdHandscoon: (body.apdHandscoon as LinenCheckMark) || '',
      apdAlasKaki: (body.apdAlasKaki as LinenCheckMark) || '',
      debtQty: Number(body.debtQty) || 0,
      returnQty: Number(body.returnQty) || 0,
      departureTime: String(body.departureTime || ''),
      parafLinenCentral: String(body.parafLinenCentral || '').trim(),
      parafVendor: String(body.parafVendor || '').trim(),
      notes: String(body.notes || '').trim(),
      createdAt: new Date().toISOString(),
    };
    db.linenVendorChecklists.unshift(rec);
    appendActivityLog(db, actor, 'linen', 'CREATE', 'linen_vendor', rec.id, `Ceklis Vendor Laundry (${rec.date})`);
    saveLocalErpDb(db, 'linen-vendor-create');
    return ok({ id: rec.id, record: rec });
  },

  updateLinenVendorChecklist: (
    token: string,
    id: string,
    body: Partial<Omit<LinenVendorChecklistRecord, 'id' | 'createdAt'>>,
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.linenVendorChecklists.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.linenVendorChecklists[idx] = { ...db.linenVendorChecklists[idx], ...body };
      appendActivityLog(db, actor, 'linen', 'UPDATE', 'linen_vendor', id, 'Ubah Ceklis Vendor Laundry');
      saveLocalErpDb(db, 'linen-vendor-update');
    }
    return ok({ updated: true });
  },

  deleteLinenVendorChecklist: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    db.linenVendorChecklists = db.linenVendorChecklists.filter((r) => r.id !== id);
    appendActivityLog(db, actor, 'linen', 'DELETE', 'linen_vendor', id, 'Hapus Ceklis Vendor Laundry');
    saveLocalErpDb(db, 'linen-vendor-delete');
    return ok({ deleted: true });
  },

  // Linen & Laundry — 4. Temuan Linen
  getLinenFindings: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.linenFindings });
  },

  createLinenFinding: (
    token: string,
    body: Omit<LinenFindingRecord, 'id' | 'findingCode' | 'createdAt'>,
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const code = `TMN-LIN-${String(db.linenFindings.length + 1).padStart(3, '0')}`;
    const rec: LinenFindingRecord = {
      id: uid('lfn'),
      findingCode: code,
      findingDate: String(body.findingDate || getLocalIsoDate()),
      unitRoom: String(body.unitRoom || '').trim(),
      linenType: String(body.linenType || '').trim(),
      category: body.category || 'Linen Rusak / Robek',
      qty: Number(body.qty) || 1,
      actionTaken: String(body.actionTaken || '').trim(),
      status: body.status || 'Open',
      photos: Array.isArray(body.photos) ? body.photos : [],
      notes: String(body.notes || '').trim(),
      reportedBy: String(body.reportedBy || actor?.name || 'Petugas Linen').trim(),
      createdAt: new Date().toISOString(),
    };
    db.linenFindings.unshift(rec);
    appendActivityLog(db, actor, 'linen', 'CREATE', 'linen_finding', rec.id, `Catat Temuan Linen ${code}: ${rec.linenType} (${rec.category})`);
    saveLocalErpDb(db, 'linen-finding-create');
    return ok({ id: rec.id, record: rec });
  },

  updateLinenFinding: (
    token: string,
    id: string,
    body: Partial<Omit<LinenFindingRecord, 'id' | 'findingCode' | 'createdAt'>>,
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const idx = db.linenFindings.findIndex((r) => r.id === id);
    if (idx >= 0) {
      db.linenFindings[idx] = { ...db.linenFindings[idx], ...body };
      appendActivityLog(db, actor, 'linen', 'UPDATE', 'linen_finding', id, `Ubah Temuan Linen ${db.linenFindings[idx].findingCode}`);
      saveLocalErpDb(db, 'linen-finding-update');
    }
    return ok({ updated: true });
  },

  deleteLinenFinding: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    db.linenFindings = db.linenFindings.filter((r) => r.id !== id);
    appendActivityLog(db, actor, 'linen', 'DELETE', 'linen_finding', id, 'Hapus Temuan Linen');
    saveLocalErpDb(db, 'linen-finding-delete');
    return ok({ deleted: true });
  },

  // Linen & Laundry — 5. SLA Laundry
  getLinenSlaEvaluations: (_token: string) => {
    const db = loadLocalErpDb();
    return ok({ records: db.linenSlaEvaluations });
  },

  saveLinenSlaEvaluation: (
    token: string,
    body: Omit<LinenSlaEvaluationRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    const nowIso = new Date().toISOString();
    const existingIdx = body.id
      ? db.linenSlaEvaluations.findIndex((r) => r.id === body.id)
      : db.linenSlaEvaluations.findIndex(
          (r) =>
            r.period === body.period &&
            r.outsourceVendor.trim().toLowerCase() === body.outsourceVendor.trim().toLowerCase(),
        );

    if (existingIdx >= 0) {
      const updated: LinenSlaEvaluationRecord = {
        ...db.linenSlaEvaluations[existingIdx],
        ...body,
        id: db.linenSlaEvaluations[existingIdx].id,
        updatedAt: nowIso,
      };
      db.linenSlaEvaluations[existingIdx] = updated;
      appendActivityLog(db, actor, 'linen', 'UPDATE', 'linen_sla', updated.id, `Perbarui SLA Laundry ${updated.period} (Skor ${updated.totalScore}%)`);
      saveLocalErpDb(db, 'linen-sla-update');
      return ok({ id: updated.id, record: updated });
    }

    const created: LinenSlaEvaluationRecord = {
      id: uid('lsla'),
      area: String(body.area || 'MHKN').trim() || 'MHKN',
      outsourceVendor: String(body.outsourceVendor || '').trim(),
      period: String(body.period || getLocalIsoDate().slice(0, 7)),
      managementFee: Number(body.managementFee) || 0,
      achievements: body.achievements || {},
      totalScore: Number(body.totalScore) || 0,
      penaltyPercent: Number(body.penaltyPercent) || 0,
      penaltyAmount: Number(body.penaltyAmount) || 0,
      notes: String(body.notes || ''),
      preparedBy: String(body.preparedBy || actor?.name || 'Ka. Unit GA'),
      vendorRepName: String(body.vendorRepName || ''),
      kaDeptName: String(body.kaDeptName || ''),
      kaDivName: String(body.kaDivName || ''),
      ketuaMutuName: String(body.ketuaMutuName || ''),
      direkturName: String(body.direkturName || ''),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.linenSlaEvaluations.unshift(created);
    appendActivityLog(db, actor, 'linen', 'CREATE', 'linen_sla', created.id, `Simpan SLA Laundry ${created.period} (Skor ${created.totalScore}%)`);
    saveLocalErpDb(db, 'linen-sla-create');
    return ok({ id: created.id, record: created });
  },

  deleteLinenSlaEvaluation: (token: string, id: string) => {
    const db = loadLocalErpDb();
    const actor = getActorFromToken(db, token);
    db.linenSlaEvaluations = db.linenSlaEvaluations.filter((r) => r.id !== id);
    appendActivityLog(db, actor, 'linen', 'DELETE', 'linen_sla', id, 'Hapus evaluasi SLA Laundry');
    saveLocalErpDb(db, 'linen-sla-delete');
    return ok({ deleted: true });
  },
};

