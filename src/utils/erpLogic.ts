import {
  DASHBOARD_MATRIX_KEYS,
  DASHBOARD_SUB_MENU_CATALOG,
  ROLE_MATRIX_ALL_KEYS,
  type AuditFindingRow,
  type AuditRecord,
  type DashboardAccessRules,
  type DashboardOperationalSubMenuId,
  type DashboardSubMenuId,
  type ErpRoleCode,
  type MortuaryFormDetails,
  type PermissionAction,
  type PermissionFlagKey,
  type RolePermissionEntry,
  type SlaRecord,
  type VehicleMaintenanceRecord,
  type VehicleRecord,
} from '../types/erp';

export function calculateDistance(initialOdometer: number, finalOdometer: number): number {
  if (!Number.isFinite(initialOdometer) || !Number.isFinite(finalOdometer)) return 0;
  return Math.max(0, Math.round(finalOdometer - initialOdometer));
}

export function calculateNetRevenue(
  grossRevenue: number,
  discount: number,
  refund: number,
): number {
  const gross = Number.isFinite(grossRevenue) ? grossRevenue : 0;
  const disc = Number.isFinite(discount) ? discount : 0;
  const ref = Number.isFinite(refund) ? refund : 0;
  return Math.max(0, Math.round(gross - disc - ref));
}

export function diffDaysFromDate(targetIsoDate: string, referenceDate: Date = new Date()): number {
  const target = new Date(`${targetIsoDate.slice(0, 10)}T00:00:00Z`);
  const ref = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate()),
  );
  return Math.round((target.getTime() - ref.getTime()) / (1000 * 60 * 60 * 24));
}

export function addYearsToIsoDate(isoDate: string, yearsToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  if (!match) return '';
  const targetYear = Number(match[1]) + yearsToAdd;
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const maxDayInMonth = new Date(targetYear, monthIndex + 1, 0).getDate();
  const clampedDay = Math.min(day, maxDayInMonth);
  return `${targetYear}-${String(monthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function computeDriverSimAutoStatus(
  expiryDate: string,
  referenceDate: Date = new Date(),
): 'Aktif' | 'Perpanjangan' | 'Tidak Aktif' {
  if (!expiryDate || expiryDate.trim().length < 10) return 'Aktif';
  const days = diffDaysFromDate(expiryDate, referenceDate);
  if (days < 0) return 'Tidak Aktif';
  if (days <= 90) return 'Perpanjangan';
  return 'Aktif';
}

export type MaintenanceReminderTier = 'Selesai' | 'Overdue' | '7 Hari' | '14 Hari' | '30 Hari' | 'Normal';

export function isMaintenanceCompletedStatus(status: VehicleMaintenanceRecord['status']): boolean {
  return status === 'Completed' || status === 'Sudah Servis';
}

export function isMaintenanceDueActiveStatus(status: VehicleMaintenanceRecord['status']): boolean {
  return status === 'Jatuh Tempo / Perlu Servis';
}

export function getServiceOdometerIntervalKm(vehicleCategoryOrType: string): number {
  return /motor/i.test(vehicleCategoryOrType || '') ? 2000 : 10000;
}

export function getServiceOdometerAlertThresholdKm(vehicleCategoryOrType: string): number {
  return /motor/i.test(vehicleCategoryOrType || '') ? 1000 : 9000;
}

export function getServiceDateAlertWindowDays(vehicleCategoryOrType: string): number {
  return /motor/i.test(vehicleCategoryOrType || '') ? 14 : 90;
}

export interface ServiceReminderEvaluation {
  active: boolean;
  reason: 'overdue' | 'odometer' | 'date' | 'none';
  windowDays: number;
  thresholdKm: number;
  daysRemaining: number;
  deltaKm: number;
  kmRemaining: number;
  label: string;
}

export function isServiceReminderActive(params: {
  vehicleTypeOrName: string;
  nextServiceDate?: string;
  serviceDate?: string;
  currentOdometer: number;
  lastServiceOdometer?: number;
  nextServiceOdometer?: number;
  status: VehicleMaintenanceRecord['status'];
  referenceDate?: Date;
}): ServiceReminderEvaluation {
  const {
    vehicleTypeOrName,
    nextServiceDate,
    serviceDate,
    currentOdometer,
    lastServiceOdometer,
    nextServiceOdometer = 0,
    status,
    referenceDate = new Date(),
  } = params;
  const windowDays = getServiceDateAlertWindowDays(vehicleTypeOrName);
  const thresholdKm = getServiceOdometerAlertThresholdKm(vehicleTypeOrName);
  const intervalKm = getServiceOdometerIntervalKm(vehicleTypeOrName);
  const remainingKmTrigger = Math.max(0, intervalKm - thresholdKm);
  const dueDate = nextServiceDate || serviceDate || '';
  const daysRemaining = dueDate ? diffDaysFromDate(dueDate, referenceDate) : 999;
  const curOdo = Number(currentOdometer) || 0;
  const baseOdo = typeof lastServiceOdometer === 'number' ? lastServiceOdometer : 0;
  const deltaKm = baseOdo > 0 ? Math.max(0, curOdo - baseOdo) : 0;
  const kmRemaining = nextServiceOdometer > 0 ? Math.round(nextServiceOdometer - curOdo) : 999999;

  if (isMaintenanceCompletedStatus(status)) {
    return {
      active: false,
      reason: 'none',
      windowDays,
      thresholdKm,
      daysRemaining,
      deltaKm,
      kmRemaining,
      label: 'Selesai',
    };
  }
  if (isMaintenanceDueActiveStatus(status) || status === 'Overdue' || daysRemaining < 0) {
    return {
      active: true,
      reason: 'overdue',
      windowDays,
      thresholdKm,
      daysRemaining,
      deltaKm,
      kmRemaining,
      label: 'Jatuh Tempo',
    };
  }
  if (
    (baseOdo > 0 && deltaKm >= thresholdKm) ||
    (nextServiceOdometer > 0 && curOdo > 0 && kmRemaining <= remainingKmTrigger)
  ) {
    return {
      active: true,
      reason: 'odometer',
      windowDays,
      thresholdKm,
      daysRemaining,
      deltaKm,
      kmRemaining,
      label: deltaKm >= thresholdKm ? `${deltaKm.toLocaleString('id-ID')} KM` : `Sisa ${Math.max(0, kmRemaining).toLocaleString('id-ID')} KM`,
    };
  }
  if (dueDate && daysRemaining <= windowDays) {
    return {
      active: true,
      reason: 'date',
      windowDays,
      thresholdKm,
      daysRemaining,
      deltaKm,
      kmRemaining,
      label: daysRemaining === 0 ? 'Hari Ini' : `H-${daysRemaining}`,
    };
  }
  // Sudah dijadwalkan servis (belum selesai) meskipun odo belum memenuhi target / tanggal masih jauh -> tetap Pengingat Aktif
  return {
    active: true,
    reason: 'date',
    windowDays,
    thresholdKm,
    daysRemaining,
    deltaKm,
    kmRemaining,
    label: !dueDate ? 'Terjadwal' : `H-${daysRemaining}`,
  };
}

export function classifyMaintenanceReminder(
  nextServiceDate: string,
  currentOdometer: number,
  nextServiceOdometer: number,
  status: VehicleMaintenanceRecord['status'],
  referenceDate: Date = new Date(),
): { tier: MaintenanceReminderTier; daysRemaining: number; kmRemaining: number } {
  const daysRemaining = nextServiceDate ? diffDaysFromDate(nextServiceDate, referenceDate) : 999;
  const kmRemaining = Math.round((nextServiceOdometer || 0) - (currentOdometer || 0));

  if (isMaintenanceCompletedStatus(status)) {
    return { tier: 'Selesai', daysRemaining, kmRemaining };
  }
  if (
    status === 'Overdue' ||
    isMaintenanceDueActiveStatus(status) ||
    daysRemaining < 0 ||
    (nextServiceOdometer > 0 && kmRemaining <= 0)
  ) {
    return { tier: 'Overdue', daysRemaining, kmRemaining };
  }
  if (daysRemaining <= 7 || (nextServiceOdometer > 0 && kmRemaining <= 500)) {
    return { tier: '7 Hari', daysRemaining, kmRemaining };
  }
  if (daysRemaining <= 14 || (nextServiceOdometer > 0 && kmRemaining <= 1000)) {
    return { tier: '14 Hari', daysRemaining, kmRemaining };
  }
  if (daysRemaining <= 30 || (nextServiceOdometer > 0 && kmRemaining <= 2000)) {
    return { tier: '30 Hari', daysRemaining, kmRemaining };
  }
  return { tier: 'Normal', daysRemaining, kmRemaining };
}

export interface ChecklistOdometerAutomationResult {
  action: 'created' | 'updated' | 'none';
  updatedVehicle: VehicleRecord;
  updatedRecords: VehicleMaintenanceRecord[];
  activeRecord: VehicleMaintenanceRecord | null;
  intervalKm: number;
  targetOdo: number;
}

export function applyChecklistOdometerServiceAutomation(params: {
  vehicle: VehicleRecord;
  maintenanceRecords: VehicleMaintenanceRecord[];
  odometerTerbaru: number;
  checklistDate: string;
  generateId: () => string;
}): ChecklistOdometerAutomationResult {
  const { vehicle, maintenanceRecords, odometerTerbaru, checklistDate, generateId } = params;
  const cleanOdo = Number.isFinite(odometerTerbaru) && odometerTerbaru > 0 ? Math.round(odometerTerbaru) : 0;
  const intervalKm = getServiceOdometerIntervalKm(vehicle.vehicleType);
  const baselineOdo =
    typeof vehicle.lastServiceOdometer === 'number'
      ? vehicle.lastServiceOdometer
      : vehicle.currentOdometer || 0;
  const targetOdo =
    typeof vehicle.targetServiceOdometer === 'number' && vehicle.targetServiceOdometer > baselineOdo
      ? vehicle.targetServiceOdometer
      : baselineOdo + intervalKm;

  const updatedVehicle: VehicleRecord = {
    ...vehicle,
    currentOdometer: cleanOdo > 0 ? Math.max(vehicle.currentOdometer || 0, cleanOdo) : vehicle.currentOdometer,
    lastServiceOdometer: baselineOdo,
    targetServiceOdometer: targetOdo,
    lastChecklistDate: checklistDate,
  };

  if (cleanOdo <= 0) {
    return {
      action: 'none',
      updatedVehicle,
      updatedRecords: maintenanceRecords,
      activeRecord: null,
      intervalKm,
      targetOdo,
    };
  }

  const normalizedPlate = (vehicle.plateNumber || '').trim().toUpperCase();
  const activeIdx = maintenanceRecords.findIndex(
    (r) =>
      isMaintenanceDueActiveStatus(r.status) &&
      (r.vehicleId === vehicle.id || (normalizedPlate && r.plateNumber.trim().toUpperCase() === normalizedPlate)),
  );

  const reachedTarget = cleanOdo >= targetOdo || cleanOdo - baselineOdo >= intervalKm;

  // 3. JIKA SUDAH ADA record aktif "Jatuh Tempo / Perlu Servis":
  // Jangan buat baris baru; update KM Saat Ini & tanggal ceklist terakhir, pertahankan status & target siklus sampai Admin reset "Sudah Servis".
  if (activeIdx >= 0) {
    const existing = maintenanceRecords[activeIdx];
    const updatedRow: VehicleMaintenanceRecord = {
      ...existing,
      odometer: cleanOdo,
      lastChecklistDate: checklistDate,
      status: 'Jatuh Tempo / Perlu Servis',
    };
    const nextRecords = [...maintenanceRecords];
    nextRecords[activeIdx] = updatedRow;
    return {
      action: 'updated',
      updatedVehicle,
      updatedRecords: nextRecords,
      activeRecord: updatedRow,
      intervalKm,
      targetOdo: existing.nextServiceOdometer || targetOdo,
    };
  }

  // 2. JIKA BELUM ADA record aktif "Jatuh Tempo / Perlu Servis" DAN odometerTerbaru >= targetOdo:
  // Buat 1 baris baru dengan status "Jatuh Tempo / Perlu Servis", KM Saat Ini = odometerTerbaru,
  // Tgl Terdeteksi = checklistDate, dan Target Odo Berikutnya = odometerTerbaru + intervalKm.
  if (reachedTarget) {
    const nextTargetOdo = cleanOdo + intervalKm;
    const year = (checklistDate || '').slice(0, 4) || String(new Date().getFullYear());
    const maintenanceCode = `SRV-${year}-${String(maintenanceRecords.length + 1).padStart(3, '0')}`;
    const newRow: VehicleMaintenanceRecord = {
      id: generateId(),
      maintenanceCode,
      serviceCategory: 'Jadwal',
      vehicleId: vehicle.id,
      vehicleCode: vehicle.vehicleCode,
      vehicleName: vehicle.name,
      plateNumber: vehicle.plateNumber,
      serviceType: `Service Rutin Otomatis (+${intervalKm.toLocaleString('id-ID')} KM)`,
      serviceDate: checklistDate,
      lastChecklistDate: checklistDate,
      odometer: cleanOdo,
      workshop: '',
      serviceCost: 0,
      nextServiceDate: checklistDate,
      nextServiceOdometer: nextTargetOdo,
      status: 'Jatuh Tempo / Perlu Servis',
      autoTriggeredByChecklist: true,
      invoiceRef: '',
      notes: `Terdeteksi otomatis dari ceklist odometer ${cleanOdo.toLocaleString('id-ID')} km (Target: ${targetOdo.toLocaleString('id-ID')} km).`,
    };
    // Jadwal servis manual yang tanggalnya belum tercapai otomatis
    // tergantikan jadwal odometer yang telah mencapai target.
    const replaced = maintenanceRecords.filter(
      (r) =>
        !(
          (r.serviceCategory ?? 'Jadwal') === 'Jadwal' &&
          !isMaintenanceCompletedStatus(r.status) &&
          (r.vehicleId === vehicle.id ||
            (normalizedPlate && r.plateNumber.trim().toUpperCase() === normalizedPlate)) &&
          (r.serviceDate || '').slice(0, 10) > checklistDate
        ),
    );
    return {
      action: 'created',
      updatedVehicle,
      updatedRecords: [newRow, ...replaced],
      activeRecord: newRow,
      intervalKm,
      targetOdo: nextTargetOdo,
    };
  }

  return {
    action: 'none',
    updatedVehicle,
    updatedRecords: maintenanceRecords,
    activeRecord: null,
    intervalKm,
    targetOdo,
  };
}

export function completeVehicleServiceCycle(params: {
  vehicle?: VehicleRecord;
  record: VehicleMaintenanceRecord;
  realizedOdometer?: number;
}): { updatedVehicle?: VehicleRecord; updatedRecord: VehicleMaintenanceRecord } {
  const { vehicle, record, realizedOdometer } = params;
  const intervalKm = getServiceOdometerIntervalKm(vehicle?.vehicleType || record.vehicleName || '');
  const settledOdo =
    typeof realizedOdometer === 'number' && realizedOdometer > 0
      ? Math.round(realizedOdometer)
      : Math.max(record.odometer || 0, vehicle?.currentOdometer || 0);
  const nextTargetOdo = settledOdo + intervalKm;

  const updatedRecord: VehicleMaintenanceRecord = {
    ...record,
    odometer: settledOdo,
    nextServiceOdometer: nextTargetOdo,
    status: 'Sudah Servis',
  };

  const updatedVehicle: VehicleRecord | undefined = vehicle
    ? {
        ...vehicle,
        currentOdometer: Math.max(vehicle.currentOdometer || 0, settledOdo),
        lastServiceOdometer: settledOdo,
        targetServiceOdometer: nextTargetOdo,
      }
    : undefined;

  return { updatedVehicle, updatedRecord };
}

export type TaxReminderTier =
  | 'Lunas'
  | 'Overdue'
  | '7 Hari'
  | '14 Hari'
  | '30 Hari'
  | '60 Hari'
  | '90 Hari'
  | 'Aman';

export function classifyTaxReminder(
  dueDate: string,
  paymentStatus: 'Belum Bayar' | 'Diproses' | 'Lunas',
  referenceDate: Date = new Date(),
): { tier: TaxReminderTier; daysRemaining: number } {
  const daysRemaining = diffDaysFromDate(dueDate, referenceDate);
  if (paymentStatus === 'Lunas') {
    return { tier: 'Lunas', daysRemaining };
  }
  if (daysRemaining < 0) return { tier: 'Overdue', daysRemaining };
  if (daysRemaining <= 7) return { tier: '7 Hari', daysRemaining };
  if (daysRemaining <= 14) return { tier: '14 Hari', daysRemaining };
  if (daysRemaining <= 30) return { tier: '30 Hari', daysRemaining };
  if (daysRemaining <= 60) return { tier: '60 Hari', daysRemaining };
  if (daysRemaining <= 90) return { tier: '90 Hari', daysRemaining };
  return { tier: 'Aman', daysRemaining };
}

export function deriveSlaStatus(
  requestDate: string,
  targetDate: string,
  actualDate: string | null,
  referenceDate: Date = new Date(),
): SlaRecord['status'] {
  if (actualDate && actualDate.trim().length >= 10) {
    return actualDate.slice(0, 10) <= targetDate.slice(0, 10) ? 'Tercapai' : 'Terlewat';
  }
  const daysLeft = diffDaysFromDate(targetDate, referenceDate);
  if (daysLeft < 0 || targetDate < requestDate) {
    return 'Terlewat';
  }
  return 'Menunggu';
}

export function calculateSlaCompliance(rows: SlaRecord[]): {
  total: number;
  achieved: number;
  missed: number;
  pending: number;
  percentage: number;
} {
  const total = rows.length;
  const achieved = rows.filter((r) => r.status === 'Tercapai').length;
  const missed = rows.filter((r) => r.status === 'Terlewat').length;
  const pending = rows.filter((r) => r.status === 'Menunggu').length;
  const evaluated = achieved + missed;
  const percentage = evaluated > 0 ? Math.round((achieved / evaluated) * 1000) / 10 : total > 0 ? 100 : 0;
  return { total, achieved, missed, pending, percentage };
}

export function calculateAuditSummary(
  audits: Array<Pick<AuditRecord, 'status'>>,
  findings: Array<Pick<AuditFindingRow, 'status'>>,
): {
  totalAudits: number;
  completedAudits: number;
  openAudits: number;
  inProgressAudits: number;
  overdueAudits: number;
  completionRate: number;
  totalFindings: number;
  openFindings: number;
  closedFindings: number;
  correctiveProgress: number;
} {
  const totalAudits = audits.length;
  const completedAudits = audits.filter((a) => a.status === 'Closed').length;
  const openAudits = audits.filter((a) => a.status === 'Open').length;
  const inProgressAudits = audits.filter((a) => a.status === 'In Progress').length;
  const overdueAudits = audits.filter((a) => a.status === 'Overdue').length;
  const completionRate = totalAudits > 0 ? Math.round((completedAudits / totalAudits) * 100) : 0;

  const totalFindings = findings.length;
  const closedFindings = findings.filter((f) => f.status === 'Closed').length;
  const openFindings = totalFindings - closedFindings;
  const correctiveProgress =
    totalFindings > 0 ? Math.round((closedFindings / totalFindings) * 100) : 100;

  return {
    totalAudits,
    completedAudits,
    openAudits,
    inProgressAudits,
    overdueAudits,
    completionRate,
    totalFindings,
    openFindings,
    closedFindings,
    correctiveProgress,
  };
}

export interface RoleMatrixLogicMeta {
  code: ErpRoleCode;
  label: string;
  badgeClass: string;
  summary: string;
  allowedFlags: PermissionFlagKey[];
  lockedFullAccess: boolean;
}

export const ROLE_MATRIX_LOGIC_RULES: Record<ErpRoleCode, RoleMatrixLogicMeta> = {
  SUPER_ADMIN: {
    code: 'SUPER_ADMIN',
    label: 'Super Admin',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-sky-300 dark:border-sky-800',
    summary:
      'Akses penuh terkunci aktif (View, Create, Edit, Delete, Approval) pada seluruh 12 modul & sub-modul untuk mencegah lockout sistem.',
    allowedFlags: ['canView', 'canCreate', 'canEdit', 'canDelete', 'canApprove'],
    lockedFullAccess: true,
  },
  ADMIN: {
    code: 'ADMIN',
    label: 'Admin',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
    summary:
      'Pengelola operasional divisi: seluruh izin (View, Create, Edit, Delete, Approval) dapat diatur per modul. Aksi Create/Edit/Delete/Approval otomatis mengaktifkan View.',
    allowedFlags: ['canView', 'canCreate', 'canEdit', 'canDelete', 'canApprove'],
    lockedFullAccess: false,
  },
  USER: {
    code: 'USER',
    label: 'User',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
    summary:
      'Pelaksana operasional lapangan: izin View, Create, dan Edit dapat diatur per modul. Delete dan Approval dikunci nonaktif (khusus Admin / Super Admin).',
    allowedFlags: ['canView', 'canCreate', 'canEdit'],
    lockedFullAccess: false,
  },
  VIEWER: {
    code: 'VIEWER',
    label: 'Viewer',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    summary:
      'Akses baca saja (Read-Only): hanya izin View yang dapat diaktifkan per modul. Create, Edit, Delete, dan Approval otomatis dikunci nonaktif.',
    allowedFlags: ['canView'],
    lockedFullAccess: false,
  },
};

export function isFlagEditableForRole(roleCode: ErpRoleCode, flag: PermissionFlagKey): boolean {
  const rule = ROLE_MATRIX_LOGIC_RULES[roleCode];
  if (!rule || rule.lockedFullAccess) return false;
  return rule.allowedFlags.includes(flag);
}

export function normalizePermissionEntryForRole(
  roleCode: ErpRoleCode,
  entry: RolePermissionEntry,
): RolePermissionEntry {
  if (roleCode === 'SUPER_ADMIN') {
    return {
      moduleKey: entry.moduleKey,
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canApprove: true,
    };
  }
  if (roleCode === 'VIEWER') {
    return {
      moduleKey: entry.moduleKey,
      canView: Boolean(entry.canView),
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canApprove: false,
    };
  }
  const canCreate = Boolean(entry.canCreate);
  const canEdit = Boolean(entry.canEdit);
  const canDelete = roleCode === 'ADMIN' ? Boolean(entry.canDelete) : false;
  const canApprove = roleCode === 'ADMIN' ? Boolean(entry.canApprove) : false;
  const hasAnyAction = canCreate || canEdit || canDelete || canApprove;
  const canView = Boolean(entry.canView) || hasAnyAction;
  return {
    moduleKey: entry.moduleKey,
    canView,
    canCreate: canView ? canCreate : false,
    canEdit: canView ? canEdit : false,
    canDelete: canView ? canDelete : false,
    canApprove: canView ? canApprove : false,
  };
}

export function applyPermissionToggle(
  roleCode: ErpRoleCode,
  entry: RolePermissionEntry,
  flag: PermissionFlagKey,
  forcedValue?: boolean,
): RolePermissionEntry {
  if (!isFlagEditableForRole(roleCode, flag)) {
    return normalizePermissionEntryForRole(roleCode, entry);
  }
  const current = normalizePermissionEntryForRole(roleCode, entry);
  const nextVal = typeof forcedValue === 'boolean' ? forcedValue : !current[flag];

  if (flag === 'canView' && !nextVal) {
    return {
      moduleKey: current.moduleKey,
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canApprove: false,
    };
  }

  const updated: RolePermissionEntry = {
    ...current,
    [flag]: nextVal,
    canView: flag !== 'canView' && nextVal ? true : flag === 'canView' ? nextVal : current.canView,
  };
  return normalizePermissionEntryForRole(roleCode, updated);
}

export function getDefaultPermissionForRoleModule(
  roleCode: ErpRoleCode,
  moduleKey: string,
): RolePermissionEntry {
  if (roleCode === 'SUPER_ADMIN') {
    return {
      moduleKey,
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canApprove: true,
    };
  }

  if (roleCode === 'VIEWER') {
    const restricted = ['users', 'settings', 'master-data'].includes(moduleKey);
    return {
      moduleKey,
      canView: !restricted,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canApprove: false,
    };
  }

  if (roleCode === 'ADMIN') {
    const isSuperOnly = ['users', 'settings', 'master-data'].includes(moduleKey);
    return normalizePermissionEntryForRole('ADMIN', {
      moduleKey,
      canView: !isSuperOnly,
      canCreate: !isSuperOnly,
      canEdit: !isSuperOnly,
      canDelete: false,
      canApprove: !isSuperOnly,
    });
  }

  // USER defaults
  const isRestricted = ['users', 'settings', 'master-data', 'audits'].includes(moduleKey);
  const canCreateDefault = [
    'dashboard-operational-checklist',
    'dashboard-facility-tour',
    'dashboard-meeting-room',
    'mortuary',
    'mortuary-history',
    'assets',
    'parking-cards',
    'access-cards',
    'parking-revenue',
    'fleet',
    'fleet-usage',
    'fleet-log',
    'driver-sim',
    'vehicle-maintenance',
    'vehicle-tax',
    'vehicle-tax-pajak',
    'vehicle-tax-kir',
    'vehicle-tax-gps',
    'sla',
    'inspections',
    'security',
    'cleaning',
    'linen',
    'hygiene',
    'division-ops',
    'perizinan',
    'perizinan-outsource',
    'perizinan-tenant',
    'budget',
  ].includes(moduleKey);

  return normalizePermissionEntryForRole('USER', {
    moduleKey,
    canView: !isRestricted,
    canCreate: canCreateDefault,
    canEdit: false,
    canDelete: false,
    canApprove: false,
  });
}

export function syncDerivedModulePermissions(
  roleCode: ErpRoleCode,
  entries: RolePermissionEntry[],
): RolePermissionEntry[] {
  const map = new Map<string, RolePermissionEntry>();
  for (const raw of entries) {
    if (!raw || typeof raw.moduleKey !== 'string') continue;
    map.set(raw.moduleKey, normalizePermissionEntryForRole(roleCode, raw));
  }

  // Ensure every matrix key exists
  for (const key of ROLE_MATRIX_ALL_KEYS) {
    if (!map.has(key)) {
      map.set(key, getDefaultPermissionForRoleModule(roleCode, key));
    }
  }

  const combineOr = (targetKey: string, sourceKeys: readonly string[]): RolePermissionEntry => {
    const sources = sourceKeys
      .map((k) => map.get(k))
      .filter((x): x is RolePermissionEntry => Boolean(x));
    if (sources.length === 0) {
      return map.get(targetKey) ?? getDefaultPermissionForRoleModule(roleCode, targetKey);
    }
    return normalizePermissionEntryForRole(roleCode, {
      moduleKey: targetKey,
      canView: sources.some((s) => s.canView),
      canCreate: sources.some((s) => s.canCreate),
      canEdit: sources.some((s) => s.canEdit),
      canDelete: sources.some((s) => s.canDelete),
      canApprove: sources.some((s) => s.canApprove),
    });
  };

  map.set('dashboard', combineOr('dashboard', DASHBOARD_MATRIX_KEYS));
  map.set(
    'vehicle-tax',
    combineOr('vehicle-tax', ['vehicle-tax-pajak', 'vehicle-tax-kir', 'vehicle-tax-gps']),
  );
  map.set(
    'perizinan',
    combineOr('perizinan', [
      'vehicle-tax',
      'vehicle-tax-pajak',
      'vehicle-tax-kir',
      'vehicle-tax-gps',
      'driver-sim',
      'perizinan-outsource',
      'perizinan-tenant',
    ]),
  );
  const slaEntry = map.get('sla');
  if (slaEntry) {
    map.set(
      'inspections',
      normalizePermissionEntryForRole(roleCode, {
        ...slaEntry,
        moduleKey: 'inspections',
      }),
    );
  }
  map.set('division-ops', combineOr('division-ops', ['security', 'cleaning', 'linen', 'hygiene', 'fleet', 'fleet-usage', 'fleet-log']));

  return Array.from(map.values());
}

export function hasModulePermission(
  roleCode: ErpRoleCode,
  permissions: RolePermissionEntry[],
  moduleKey: string,
  action: PermissionAction,
): boolean {
  if (roleCode === 'SUPER_ADMIN') return true;
  if (roleCode === 'VIEWER' && action !== 'view') return false;
  if (roleCode === 'USER' && (action === 'delete' || action === 'approve')) return false;
  const entry = permissions.find((p) => p.moduleKey === moduleKey);
  if (!entry) return false;
  switch (action) {
    case 'view':
      return entry.canView;
    case 'create':
      return entry.canView && entry.canCreate;
    case 'edit':
      return entry.canView && entry.canEdit;
    case 'delete':
      return entry.canView && entry.canDelete;
    case 'approve':
      return entry.canView && entry.canApprove;
    default:
      return false;
  }
}

export function hasGranularModulePermission(
  roleCode: ErpRoleCode,
  permissions: RolePermissionEntry[],
  moduleKey: string,
  action: PermissionAction,
  fallbackModuleKey?: string,
): boolean {
  if (roleCode === 'SUPER_ADMIN') return true;
  const hasDirect = permissions.some((p) => p.moduleKey === moduleKey);
  if (hasDirect) {
    return hasModulePermission(roleCode, permissions, moduleKey, action);
  }
  if (fallbackModuleKey) {
    return hasModulePermission(roleCode, permissions, fallbackModuleKey, action);
  }
  return false;
}

export function formatIdr(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatShortIdr(amount: number): string {
  if (amount >= 1_000_000_000) return `Rp ${(amount / 1_000_000_000).toFixed(1)} M`;
  if (amount >= 1_000_000) return `Rp ${(amount / 1_000_000).toFixed(1)} Jt`;
  return formatIdr(amount);
}

export function getMonthTurnoverInfo(referenceDate: Date = new Date()): {
  currentMonth: string;
  nextMonth: string;
  daysToNextMonth: number;
  isH7Window: boolean;
} {
  const year = referenceDate.getUTCFullYear();
  const monthIdx = referenceDate.getUTCMonth();
  const day = referenceDate.getUTCDate();

  const nextMonthStart = new Date(Date.UTC(year, monthIdx + 1, 1));
  const todayUtc = new Date(Date.UTC(year, monthIdx, day));
  const daysToNextMonth = Math.max(
    0,
    Math.round((nextMonthStart.getTime() - todayUtc.getTime()) / (1000 * 60 * 60 * 24)),
  );

  const currentMonth = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
  const nextMonth = `${nextMonthStart.getUTCFullYear()}-${String(nextMonthStart.getUTCMonth() + 1).padStart(2, '0')}`;

  return {
    currentMonth,
    nextMonth,
    daysToNextMonth,
    isH7Window: daysToNextMonth <= 7,
  };
}

export function filterActiveFacilityTours<T extends { status: string }>(items: T[]): T[] {
  return items.filter((item) => item.status !== 'Selesai' && item.status !== 'Done');
}

export function filterActiveWorkPrograms<T extends { status: string; progressPct?: number }>(items: T[]): T[] {
  return items.filter(
    (item) => item.status !== 'Selesai' && item.status !== 'Done' && (item.progressPct ?? 0) < 100,
  );
}

export function matchesDivisionOrSubScope(
  roleCode: ErpRoleCode,
  userDivisionScope: string | null | undefined,
  userSubDivisionScope: string | null | undefined,
  targetDivisionScope: string | null | undefined,
  targetSubDivisionScope?: string | null | undefined,
): boolean {
  if (roleCode === 'SUPER_ADMIN') return true;
  if (roleCode === 'ADMIN' || roleCode === 'VIEWER') {
    if (!userDivisionScope || userDivisionScope === 'Semua Bagian') return true;
    if (!targetDivisionScope || targetDivisionScope === 'Semua Bagian') return true;
    return userDivisionScope.toLowerCase() === targetDivisionScope.toLowerCase();
  }
  // USER: scoped to their sub-division (if assigned), or division if sub-division not specified on target
  if (userSubDivisionScope && userSubDivisionScope !== 'Seluruh Sub-Bagian') {
    if (targetSubDivisionScope && targetSubDivisionScope !== 'Seluruh Sub-Bagian') {
      return userSubDivisionScope.toLowerCase() === targetSubDivisionScope.toLowerCase();
    }
  }
  if (userDivisionScope && userDivisionScope !== 'Semua Bagian' && targetDivisionScope) {
    return userDivisionScope.toLowerCase() === targetDivisionScope.toLowerCase();
  }
  return true;
}

const VALID_SUBMENU_IDS = new Set<DashboardOperationalSubMenuId>(
  DASHBOARD_SUB_MENU_CATALOG.map((c) => c.id),
);

export function getDefaultDashboardAccessRules(): DashboardAccessRules {
  return {
    enforceAdminDivisionScope: true,
    enforceUserSingleDivision: true,
    userDefaultDivisionScope: 'Driver & Transport',
    userDefaultSubMenu: 'dashboard-operational-checklist',
    subMenus: DASHBOARD_SUB_MENU_CATALOG.map((item) => ({
      subMenuId: item.id,
      label: item.label,
      adminAllowed: true,
      adminCanCreate: true,
      adminCanUpdate: true,
      userAllowed: true,
      userCanInput:
        item.id === 'dashboard-facility-tour' ||
        item.id === 'dashboard-operational-checklist' ||
        item.id === 'dashboard-meeting-room',
    })),
    userOverrides: {},
  };
}

export function normalizeDashboardAccessRules(raw: unknown): DashboardAccessRules {
  const defaults = getDefaultDashboardAccessRules();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Partial<DashboardAccessRules>;

  const rawSubMenus = Array.isArray(obj.subMenus) ? obj.subMenus : [];
  const subMenus = defaults.subMenus.map((def) => {
    const match = rawSubMenus.find((s) => s && s.subMenuId === def.subMenuId);
    if (!match) return def;
    return {
      subMenuId: def.subMenuId,
      label: def.label,
      adminAllowed: typeof match.adminAllowed === 'boolean' ? match.adminAllowed : def.adminAllowed,
      adminCanCreate: typeof match.adminCanCreate === 'boolean' ? match.adminCanCreate : def.adminCanCreate,
      adminCanUpdate: typeof match.adminCanUpdate === 'boolean' ? match.adminCanUpdate : def.adminCanUpdate,
      userAllowed: typeof match.userAllowed === 'boolean' ? match.userAllowed : def.userAllowed,
      userCanInput: typeof match.userCanInput === 'boolean' ? match.userCanInput : def.userCanInput,
    };
  });

  const userDefaultSubMenu =
    typeof obj.userDefaultSubMenu === 'string' && VALID_SUBMENU_IDS.has(obj.userDefaultSubMenu as DashboardOperationalSubMenuId)
      ? (obj.userDefaultSubMenu as DashboardOperationalSubMenuId)
      : defaults.userDefaultSubMenu;

  const userDefaultDivisionScope =
    typeof obj.userDefaultDivisionScope === 'string' &&
    obj.userDefaultDivisionScope.trim() &&
    obj.userDefaultDivisionScope !== 'Semua Bagian'
      ? obj.userDefaultDivisionScope.trim()
      : defaults.userDefaultDivisionScope;

  const rawOverrides = obj.userOverrides && typeof obj.userOverrides === 'object' ? obj.userOverrides : {};
  const userOverrides: DashboardAccessRules['userOverrides'] = {};
  for (const [uid, ov] of Object.entries(rawOverrides)) {
    if (!ov || typeof ov !== 'object') continue;
    const allowedSubMenu =
      typeof ov.allowedSubMenu === 'string' && VALID_SUBMENU_IDS.has(ov.allowedSubMenu as DashboardOperationalSubMenuId)
        ? (ov.allowedSubMenu as DashboardOperationalSubMenuId)
        : undefined;
    const allowedSubMenus = Array.isArray(ov.allowedSubMenus)
      ? ov.allowedSubMenus.filter((id): id is DashboardOperationalSubMenuId => VALID_SUBMENU_IDS.has(id))
      : undefined;
    if (allowedSubMenu || (allowedSubMenus && allowedSubMenus.length > 0)) {
      userOverrides[uid] = { allowedSubMenu, allowedSubMenus };
    }
  }

  return {
    enforceAdminDivisionScope:
      typeof obj.enforceAdminDivisionScope === 'boolean'
        ? obj.enforceAdminDivisionScope
        : defaults.enforceAdminDivisionScope,
    enforceUserSingleDivision:
      typeof obj.enforceUserSingleDivision === 'boolean'
        ? obj.enforceUserSingleDivision
        : defaults.enforceUserSingleDivision,
    userDefaultDivisionScope,
    userDefaultSubMenu,
    subMenus,
    userOverrides,
  };
}

export function resolveEffectiveUserDivision(
  roleCode: ErpRoleCode,
  userDivisionScope: string | null | undefined,
  rules: DashboardAccessRules = getDefaultDashboardAccessRules(),
): string {
  if (roleCode === 'SUPER_ADMIN') return 'Semua Bagian';
  if (roleCode === 'VIEWER') {
    return userDivisionScope && userDivisionScope.trim() ? userDivisionScope : 'Semua Bagian';
  }
  if (roleCode === 'ADMIN') {
    if (!rules.enforceAdminDivisionScope) return 'Semua Bagian';
    return userDivisionScope && userDivisionScope.trim() ? userDivisionScope : 'Semua Bagian';
  }
  // USER: strictly 1 Bagian saja
  if (rules.enforceUserSingleDivision) {
    if (userDivisionScope && userDivisionScope.trim() && userDivisionScope !== 'Semua Bagian') {
      return userDivisionScope;
    }
    return rules.userDefaultDivisionScope || 'Driver & Transport';
  }
  return userDivisionScope && userDivisionScope.trim() ? userDivisionScope : 'Semua Bagian';
}

function isDashboardSubMenuPermittedByMatrix(
  roleCode: ErpRoleCode,
  subMenu: DashboardSubMenuId,
  permissions?: RolePermissionEntry[],
): boolean {
  if (roleCode === 'SUPER_ADMIN') return true;
  if (!permissions || permissions.length === 0) return true;
  if (subMenu === 'dashboard') {
    const anySubPresent = DASHBOARD_MATRIX_KEYS.some((k) =>
      permissions.some((p) => p.moduleKey === k),
    );
    if (anySubPresent) {
      return DASHBOARD_MATRIX_KEYS.some((k) => hasModulePermission(roleCode, permissions, k, 'view'));
    }
    return hasModulePermission(roleCode, permissions, 'dashboard', 'view');
  }
  const hasEntry = permissions.some((p) => p.moduleKey === subMenu);
  if (!hasEntry) return true;
  return hasModulePermission(roleCode, permissions, subMenu, 'view');
}

export function getAllowedDashboardMenus(
  roleCode: ErpRoleCode,
  userId: string,
  rules: DashboardAccessRules = getDefaultDashboardAccessRules(),
  permissions?: RolePermissionEntry[],
): DashboardSubMenuId[] {
  if (roleCode === 'SUPER_ADMIN') {
    return [
      'dashboard',
      'dashboard-rapor-kendaraan',
      'dashboard-warning-list',
      ...DASHBOARD_SUB_MENU_CATALOG.map((c) => c.id),
    ];
  }

  if (roleCode === 'VIEWER') {
    const allowedSubs = DASHBOARD_MATRIX_KEYS.filter((k) =>
      isDashboardSubMenuPermittedByMatrix(roleCode, k, permissions),
    );
    return allowedSubs.length > 0 ? ['dashboard', ...allowedSubs] : [];
  }

  if (roleCode === 'ADMIN') {
    const overrideList = rules.userOverrides[userId]?.allowedSubMenus;
    const enabled = (
      overrideList && overrideList.length > 0
        ? overrideList
        : rules.subMenus.filter((s) => s.adminAllowed).map((s) => s.subMenuId)
    ).filter((id) => isDashboardSubMenuPermittedByMatrix(roleCode, id, permissions));
    const raporAllowed = isDashboardSubMenuPermittedByMatrix(
      roleCode,
      'dashboard-rapor-kendaraan',
      permissions,
    );
    const warningListAllowed = isDashboardSubMenuPermittedByMatrix(
      roleCode,
      'dashboard-warning-list',
      permissions,
    );
    const result: DashboardSubMenuId[] = [];
    if (enabled.length > 0 || raporAllowed || warningListAllowed) result.push('dashboard');
    if (raporAllowed) result.push('dashboard-rapor-kendaraan');
    if (warningListAllowed) result.push('dashboard-warning-list');
    result.push(...enabled);
    return result;
  }

  // USER
  const overrideSingle = rules.userOverrides[userId]?.allowedSubMenu;
  if (rules.enforceUserSingleDivision) {
    if (
      overrideSingle &&
      VALID_SUBMENU_IDS.has(overrideSingle) &&
      isDashboardSubMenuPermittedByMatrix(roleCode, overrideSingle, permissions)
    ) {
      return [overrideSingle];
    }
    const defaultRule = rules.subMenus.find(
      (s) =>
        s.subMenuId === rules.userDefaultSubMenu &&
        s.userAllowed &&
        isDashboardSubMenuPermittedByMatrix(roleCode, s.subMenuId, permissions),
    );
    if (defaultRule) {
      return [defaultRule.subMenuId];
    }
    const firstAllowed = rules.subMenus.find(
      (s) => s.userAllowed && isDashboardSubMenuPermittedByMatrix(roleCode, s.subMenuId, permissions),
    );
    if (firstAllowed) return [firstAllowed.subMenuId];
    if (isDashboardSubMenuPermittedByMatrix(roleCode, 'dashboard-rapor-kendaraan', permissions)) {
      return ['dashboard-rapor-kendaraan'];
    }
    if (isDashboardSubMenuPermittedByMatrix(roleCode, 'dashboard-warning-list', permissions)) {
      return ['dashboard-warning-list'];
    }
    return permissions && permissions.length > 0 ? [] : [rules.userDefaultSubMenu];
  }

  const multiUserMenus = rules.subMenus
    .filter((s) => s.userAllowed && isDashboardSubMenuPermittedByMatrix(roleCode, s.subMenuId, permissions))
    .map((s) => s.subMenuId);
  if (
    overrideSingle &&
    !multiUserMenus.includes(overrideSingle) &&
    isDashboardSubMenuPermittedByMatrix(roleCode, overrideSingle, permissions)
  ) {
    multiUserMenus.unshift(overrideSingle);
  }
  const raporAllowed = isDashboardSubMenuPermittedByMatrix(
    roleCode,
    'dashboard-rapor-kendaraan',
    permissions,
  );
  const warningListAllowed = isDashboardSubMenuPermittedByMatrix(
    roleCode,
    'dashboard-warning-list',
    permissions,
  );
  const result: DashboardSubMenuId[] = [];
  if (multiUserMenus.length > 0 || raporAllowed || warningListAllowed) result.push('dashboard');
  if (raporAllowed) result.push('dashboard-rapor-kendaraan');
  if (warningListAllowed) result.push('dashboard-warning-list');
  result.push(...multiUserMenus);
  return result;
}

export function canAccessDashboardSubMenu(
  roleCode: ErpRoleCode,
  userId: string,
  subMenu: DashboardSubMenuId,
  rules: DashboardAccessRules = getDefaultDashboardAccessRules(),
  permissions?: RolePermissionEntry[],
): boolean {
  const allowed = getAllowedDashboardMenus(roleCode, userId, rules, permissions);
  if (subMenu === 'dashboard-rapor-kendaraan') {
    if (permissions && permissions.some((p) => p.moduleKey === 'dashboard-rapor-kendaraan')) {
      return hasModulePermission(roleCode, permissions, 'dashboard-rapor-kendaraan', 'view');
    }
    return (
      allowed.includes('dashboard-rapor-kendaraan') ||
      allowed.includes('dashboard') ||
      allowed.includes('dashboard-operational-checklist')
    );
  }
  if (subMenu === 'dashboard-warning-list') {
    if (permissions && permissions.some((p) => p.moduleKey === 'dashboard-warning-list')) {
      return hasModulePermission(roleCode, permissions, 'dashboard-warning-list', 'view');
    }
    return allowed.includes('dashboard-warning-list') || allowed.includes('dashboard');
  }
  return allowed.includes(subMenu);
}

export function resolveDefaultDashboardMenu(
  roleCode: ErpRoleCode,
  userId: string,
  rules: DashboardAccessRules = getDefaultDashboardAccessRules(),
  permissions?: RolePermissionEntry[],
): DashboardSubMenuId {
  const allowed = getAllowedDashboardMenus(roleCode, userId, rules, permissions);
  if (roleCode === 'USER' && rules.enforceUserSingleDivision) {
    return allowed[0] ?? rules.userDefaultSubMenu;
  }
  if (allowed.includes('dashboard')) return 'dashboard';
  return allowed[0] ?? 'dashboard';
}

export function canMutateDashboardSubMenu(
  roleCode: ErpRoleCode,
  userId: string,
  subMenu: DashboardOperationalSubMenuId,
  action: 'create' | 'update',
  rules: DashboardAccessRules = getDefaultDashboardAccessRules(),
  permissions?: RolePermissionEntry[],
): boolean {
  if (roleCode === 'SUPER_ADMIN') return true;
  if (roleCode === 'VIEWER') return false;
  if (!canAccessDashboardSubMenu(roleCode, userId, subMenu, rules, permissions)) return false;
  if (permissions && permissions.some((p) => p.moduleKey === subMenu)) {
    const permAction: PermissionAction = action === 'create' ? 'create' : 'edit';
    if (!hasModulePermission(roleCode, permissions, subMenu, permAction)) {
      return false;
    }
  }
  const entry = rules.subMenus.find((s) => s.subMenuId === subMenu);
  if (!entry) return false;
  if (roleCode === 'ADMIN') {
    return action === 'create' ? entry.adminCanCreate : entry.adminCanUpdate;
  }
  return entry.userCanInput;
}

export interface VehicleHygieneShiftStatus {
  shift: 'P' | 'S' | 'M';
  label: string;
  windowLabel: string;
  locked: boolean;
  isActive: boolean;
  reason: string;
}

export function getLocalIsoDate(d: Date = new Date()): string {
  const yr = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const dy = String(d.getDate()).padStart(2, '0');
  return `${yr}-${mo}-${dy}`;
}

export function getVehicleHygieneShiftStatus(
  shift: 'P' | 'S' | 'M',
  targetDate: string,
  now: Date = new Date(),
): VehicleHygieneShiftStatus {
  const todayStr = getLocalIsoDate(now);
  const cleanTarget = (targetDate || todayStr).slice(0, 10);
  const mins = now.getHours() * 60 + now.getMinutes();

  const meta: Record<'P' | 'S' | 'M', { label: string; windowLabel: string }> = {
    P: { label: 'Pagi', windowLabel: '06:00 - 12:00' },
    S: { label: 'Siang', windowLabel: '12:00 - 17:00' },
    M: { label: 'Malam', windowLabel: '17:00 - 06:00' },
  };

  if (cleanTarget < todayStr) {
    return {
      shift,
      label: meta[shift].label,
      windowLabel: meta[shift].windowLabel,
      locked: true,
      isActive: false,
      reason: 'Tanggal sudah terlewat (Terkunci)',
    };
  }

  if (cleanTarget > todayStr) {
    return {
      shift,
      label: meta[shift].label,
      windowLabel: meta[shift].windowLabel,
      locked: false,
      isActive: false,
      reason: 'Jadwal mendatang',
    };
  }

  // Current local date
  if (shift === 'P') {
    const isActive = mins >= 360 && mins < 720;
    const locked = mins >= 720;
    return {
      shift,
      label: meta.P.label,
      windowLabel: meta.P.windowLabel,
      locked,
      isActive,
      reason: locked ? 'Waktu Shift Pagi (06:00-12:00) sudah terlewat' : isActive ? 'Shift Aktif' : 'Belum dimulai',
    };
  }

  if (shift === 'S') {
    const isActive = mins >= 720 && mins < 1020;
    const locked = mins >= 1020;
    return {
      shift,
      label: meta.S.label,
      windowLabel: meta.S.windowLabel,
      locked,
      isActive,
      reason: locked ? 'Waktu Shift Siang (12:00-17:00) sudah terlewat' : isActive ? 'Shift Aktif' : 'Menunggu jam 12:00',
    };
  }

  // Shift M: 17:00 - 06:00
  const isActive = mins >= 1020 || mins < 360;
  return {
    shift,
    label: meta.M.label,
    windowLabel: meta.M.windowLabel,
    locked: false,
    isActive,
    reason: isActive ? 'Shift Aktif' : 'Mulai pukul 17:00',
  };
}

export const SLA_SIX_UNITS = [
  'Cleaning Service',
  'Security',
  'Driver',
  'Hygiene',
  'Linen',
  'Aset Non Medis',
] as const;

export type SlaSixUnit = (typeof SLA_SIX_UNITS)[number];

export interface ShiftReminderItem {
  shift: 'P' | 'S' | 'M';
  label: string;
  windowLabel: string;
  submitted: boolean;
  needsRedAlert: boolean;
  alertText: string;
}

export function getPendingShiftReminders(
  submittedShifts: Array<'P' | 'S' | 'M'>,
  targetDate: string,
  now: Date = new Date(),
): ShiftReminderItem[] {
  const submittedSet = new Set(submittedShifts);
  return (['P', 'S', 'M'] as const).map((shift) => {
    const st = getVehicleHygieneShiftStatus(shift, targetDate, now);
    const submitted = submittedSet.has(shift);
    const needsRedAlert = !submitted;
    let alertText = 'Sudah Terisi';
    if (!submitted) {
      if (st.locked) {
        alertText = `Shift ${st.label} (${st.windowLabel}) Belum Diisi / Terlewat`;
      } else if (st.isActive) {
        alertText = `Pengingat Aktif: Shift ${st.label} (${st.windowLabel}) Belum Diisi`;
      } else {
        alertText = `Belum Diisi · Jadwal Shift ${st.label} (${st.windowLabel})`;
      }
    }
    return {
      shift,
      label: st.label,
      windowLabel: st.windowLabel,
      submitted,
      needsRedAlert,
      alertText,
    };
  });
}

const ID_SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const ID_FULL_MONTHS = [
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

export function formatIndonesianMonthYear(yearMonth: string | null | undefined): string {
  if (!yearMonth || !/^\d{4}-\d{2}/.test(yearMonth.trim())) return yearMonth || '-';
  const [yr, mo] = yearMonth.trim().slice(0, 7).split('-');
  const mIdx = Number(mo) - 1;
  if (Number.isNaN(mIdx) || mIdx < 0 || mIdx > 11) return yearMonth;
  return `${ID_FULL_MONTHS[mIdx]} ${yr}`;
}

export function formatIdShortDate(isoDate: string | null | undefined): string {
  if (!isoDate || isoDate.trim().length < 10) return '-';
  const clean = isoDate.trim().slice(0, 10);
  const [yr, mo, dy] = clean.split('-');
  const mIdx = Number(mo) - 1;
  const dayNum = Number(dy);
  if (!yr || Number.isNaN(mIdx) || mIdx < 0 || mIdx > 11 || Number.isNaN(dayNum)) {
    return clean;
  }
  return `${dayNum} ${ID_SHORT_MONTHS[mIdx]} ${yr}`;
}

export function normalizeFacilityTourDivisionScope(responsibleUnit: string): string {
  const key = (responsibleUnit || '').trim().toLowerCase();
  if (key === 'security' || key === 'hk - security') return 'Security';
  if (key === 'cleaning service' || key === 'hk - staff kebersihan') return 'Cleaning Service';
  if (key === 'hk - linen' || key === 'linen & laundry') return 'Linen & Laundry';
  if (key === 'hk - asset' || key === 'aset non medis') return 'Aset Non Medis';
  if (key === 'driver operasional' || key === 'driver ambulance' || key === 'driver & transport') {
    return 'Driver & Transport';
  }
  if (key === 'hk - staff ga' || key === 'general affairs') return 'General Affairs';
  if (key === 'hygiene') return 'Hygiene';
  return responsibleUnit.trim() || 'General Affairs';
}

export function matchesFacilityTourDivisionMenu(
  tour: { divisionScope?: string; responsibleUnit?: string },
  menuDivision: string,
): boolean {
  const target = (menuDivision || '').trim().toLowerCase();
  if (!target || target === 'semua bagian' || target === 'dashboard') return true;
  const tourDiv = (tour.divisionScope || '').trim().toLowerCase();
  const tourUnit = (tour.responsibleUnit || '').trim().toLowerCase();
  const normalizedFromUnit = tourUnit ? normalizeFacilityTourDivisionScope(tourUnit).toLowerCase() : '';

  if (tourDiv === target || normalizedFromUnit === target) return true;
  if (target === 'hygiene') {
    return (
      tourDiv === 'hygiene' ||
      tourDiv === 'cleaning service' ||
      tourUnit === 'hk - staff kebersihan' ||
      tourUnit === 'cleaning service'
    );
  }
  if (target === 'cleaning service') {
    return tourDiv === 'cleaning service' || tourUnit === 'hk - staff kebersihan' || tourUnit === 'cleaning service';
  }
  if (target === 'sla' || target === 'general affairs') {
    return tourDiv === 'general affairs' || tourUnit === 'hk - staff ga';
  }
  return false;
}

export function parseTimeRangeMinutes(
  slotLabel: string,
): { startMinutes: number; endMinutes: number } | null {
  if (!slotLabel || typeof slotLabel !== 'string') return null;
  const matches = Array.from(slotLabel.matchAll(/(\d{1,2})[.:](\d{2})/g));
  if (matches.length < 2) return null;
  const sh = Number(matches[0][1]);
  const sm = Number(matches[0][2]);
  const eh = Number(matches[1][1]);
  const em = Number(matches[1][2]);
  if (
    Number.isNaN(sh) ||
    Number.isNaN(sm) ||
    Number.isNaN(eh) ||
    Number.isNaN(em) ||
    sh < 0 ||
    sh > 23 ||
    eh < 0 ||
    eh > 23 ||
    sm < 0 ||
    sm > 59 ||
    em < 0 ||
    em > 59
  ) {
    return null;
  }
  const startMinutes = sh * 60 + sm;
  const endMinutes = eh * 60 + em;
  if (endMinutes < startMinutes) return null;
  return { startMinutes, endMinutes };
}

export function isMeetingBookingActiveNow(
  bookingDate: string,
  slotLabel: string,
  now: Date = new Date(),
): boolean {
  const cleanDate = (bookingDate || '').trim().slice(0, 10);
  if (!cleanDate || cleanDate !== getLocalIsoDate(now)) return false;
  const parsed = parseTimeRangeMinutes(slotLabel);
  if (!parsed) return true;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return nowMinutes >= parsed.startMinutes && nowMinutes <= parsed.endMinutes;
}

export function isMeetingRoomUsedForDate(
  bookings: Array<{ bookingDate: string; slotLabel: string }>,
  selectedDate: string,
  now: Date = new Date(),
): boolean {
  if (!bookings || bookings.length === 0) return false;
  const targetDate = (selectedDate || '').trim().slice(0, 10);
  const todayIso = getLocalIsoDate(now);
  if (!targetDate || targetDate === todayIso) {
    return bookings.some((b) => isMeetingBookingActiveNow(b.bookingDate || todayIso, b.slotLabel, now));
  }
  return bookings.length > 0;
}

export const TRANSPORTATION_SHIFT_WINDOWS: ReadonlyArray<{
  key: 'P' | 'S' | 'M';
  label: string;
  windowText: string;
}> = [
  { key: 'P', label: 'Pagi', windowText: '07.00-14.00' },
  { key: 'S', label: 'Siang', windowText: '14.00-21.00' },
  { key: 'M', label: 'Malam', windowText: '21.00-07.00' },
];

/**
 * Operational day cutoff: 07:01 local time.
 * From 00:00 through 07:00 inclusive (before 07:01), the operational day is
 * still the previous calendar day so Dinas Malam stays visible until it ends.
 */
export function getOperationalDateIso(now: Date = new Date()): string {
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins < 421) {
    const prev = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return getLocalIsoDate(prev);
  }
  return getLocalIsoDate(now);
}

export function getCurrentTransportationShift(now: Date = new Date()): 'P' | 'S' | 'M' {
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins >= 421 && mins < 840) return 'P'; // 07:01 - 13:59
  if (mins >= 840 && mins < 1260) return 'S'; // 14:00 - 20:59
  return 'M'; // 21:00 - 07:00 (refreshes to next day Pagi at 07:01)
}

export function getTransportationShiftPhase(
  shiftKey: 'P' | 'S' | 'M',
  now: Date = new Date(),
): 'elapsed' | 'active' | 'upcoming' {
  const mins = now.getHours() * 60 + now.getMinutes();
  // Operational day cycle: P (07:01-14:00) -> S (14:00-21:00) -> M (21:00-07:00)
  if (mins >= 421 && mins < 840) {
    if (shiftKey === 'P') return 'active';
    return 'upcoming';
  }
  if (mins >= 840 && mins < 1260) {
    if (shiftKey === 'P') return 'elapsed';
    if (shiftKey === 'S') return 'active';
    return 'upcoming';
  }
  if (mins >= 1260) {
    if (shiftKey === 'M') return 'active';
    return 'elapsed';
  }
  // 00:00 - 07:00: still showing previous operational day (P & S elapsed, M active)
  if (shiftKey === 'M') return 'active';
  return 'elapsed';
}

export function getTransportationShiftBadgeState(
  shiftKey: 'P' | 'S' | 'M',
  isChecked: boolean,
  _selectedShift: 'P' | 'S' | 'M',
  now: Date = new Date(),
): 'done' | 'pending' | 'upcoming' {
  if (isChecked) return 'done';
  const phase = getTransportationShiftPhase(shiftKey, now);
  if (phase === 'active' || phase === 'elapsed') {
    return 'pending';
  }
  return 'upcoming';
}

export function formatIsoToDdMmYyyy(isoDate: string | null | undefined): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate.trim())) return '-';
  const [yr, mo, dy] = isoDate.trim().slice(0, 10).split('-');
  return `${dy}/${mo}/${yr}`;
}

export function getOperationalShiftStatus(
  shift: 'P' | 'S' | 'M',
  targetDate: string,
  now: Date = new Date(),
): VehicleHygieneShiftStatus {
  const opTodayStr = getOperationalDateIso(now);
  const cleanTarget = (targetDate || opTodayStr).slice(0, 10);
  const activeShift = getCurrentTransportationShift(now);
  const phase = getTransportationShiftPhase(shift, now);

  const meta: Record<'P' | 'S' | 'M', { label: string; windowLabel: string }> = {
    P: { label: 'Pagi', windowLabel: '07:01 - 14:00' },
    S: { label: 'Siang', windowLabel: '14:00 - 21:00' },
    M: { label: 'Malam', windowLabel: '21:00 - 07:00' },
  };

  if (cleanTarget < opTodayStr) {
    return {
      shift,
      label: meta[shift].label,
      windowLabel: meta[shift].windowLabel,
      locked: true,
      isActive: false,
      reason: 'Tanggal sudah terlewat (Terkunci otomatis)',
    };
  }

  if (cleanTarget > opTodayStr) {
    return {
      shift,
      label: meta[shift].label,
      windowLabel: meta[shift].windowLabel,
      locked: true,
      isActive: false,
      reason: 'Belum masuk jadwal pengisian (Terkunci otomatis)',
    };
  }

  const isActive = shift === activeShift;
  return {
    shift,
    label: meta[shift].label,
    windowLabel: meta[shift].windowLabel,
    locked: !isActive,
    isActive,
    reason: isActive
      ? 'Shift Aktif'
      : phase === 'elapsed'
        ? `Waktu Shift ${meta[shift].label} sudah terlewat (Terkunci otomatis)`
        : `Belum masuk waktu Shift ${meta[shift].label} (Terkunci otomatis)`,
  };
}

export function getOperationalPendingShiftReminders(
  submittedShifts: Array<'P' | 'S' | 'M'>,
  targetDate: string,
  now: Date = new Date(),
): ShiftReminderItem[] {
  const submittedSet = new Set(submittedShifts);
  return (['P', 'S', 'M'] as const).map((shift) => {
    const st = getOperationalShiftStatus(shift, targetDate, now);
    const submitted = submittedSet.has(shift);
    const needsRedAlert = !submitted;
    let alertText = 'Sudah Terisi';
    if (!submitted) {
      if (st.locked) {
        alertText = `Shift ${st.label} (${st.windowLabel}) Belum Diisi`;
      } else if (st.isActive) {
        alertText = `Shift Aktif: ${st.label} (${st.windowLabel}) Belum Diisi`;
      } else {
        alertText = `Belum Diisi · ${st.label} (${st.windowLabel})`;
      }
    }
    return {
      shift,
      label: st.label,
      windowLabel: st.windowLabel,
      submitted,
      needsRedAlert,
      alertText,
    };
  });
}

export interface ChecklistValidationResult {
  valid: boolean;
  totalItems: number;
  filledItems: number;
  unfilledKeys: string[];
  missingFindingNoteKeys: string[];
  missingFindingPhotoKeys: string[];
  missingDriverSignature: boolean;
  missingStaffGaSignature: boolean;
  missingIgdSignature?: boolean;
  errorMessage: string | null;
}

export function validateChecklistSubmission(
  items: Array<{
    key: string;
    label?: string;
    status?: 'B' | 'R' | 'T/A';
    findingNote?: string;
    findingPhotoId?: string;
  }>,
  driverSignature: string,
  staffGaSignature: string,
  requireIgdSignature = false,
  igdSignature = '',
  requireStaffGaSignature = true,
): ChecklistValidationResult {
  const unfilledKeys: string[] = [];
  const missingFindingNoteKeys: string[] = [];
  const missingFindingPhotoKeys: string[] = [];

  for (const item of items) {
    if (item.status !== 'B' && item.status !== 'R' && item.status !== 'T/A') {
      unfilledKeys.push(item.key);
      continue;
    }
    if (item.status === 'R' || item.status === 'T/A') {
      if (!item.findingNote || !item.findingNote.trim()) {
        missingFindingNoteKeys.push(item.key);
      }
      if (!item.findingPhotoId || !item.findingPhotoId.trim()) {
        missingFindingPhotoKeys.push(item.key);
      }
    }
  }

  const missingDriverSignature = !driverSignature || !driverSignature.trim();
  const missingStaffGaSignature =
    requireStaffGaSignature && (!staffGaSignature || !staffGaSignature.trim());
  const missingIgdSignature = requireIgdSignature && (!igdSignature || !igdSignature.trim());
  const filledItems = items.length - unfilledKeys.length;

  const reasons: string[] = [];
  if (unfilledKeys.length > 0) {
    reasons.push(`${unfilledKeys.length} item pemeriksaan belum diisi (semua item wajib terisi 100%)`);
  }
  if (missingFindingNoteKeys.length > 0) {
    reasons.push(`${missingFindingNoteKeys.length} temuan Tidak Baik/Tidak Ada belum memiliki keterangan`);
  }
  if (missingFindingPhotoKeys.length > 0) {
    reasons.push(`${missingFindingPhotoKeys.length} temuan Tidak Baik/Tidak Ada belum melampirkan bukti foto kamera`);
  }
  if (missingDriverSignature) {
    reasons.push('Tanda tangan digital Driver wajib diisi');
  }
  if (missingStaffGaSignature) {
    reasons.push('Tanda tangan digital Staff GA wajib diisi');
  }
  if (missingIgdSignature) {
    reasons.push('Tanda tangan digital Kanit/PJ IGD wajib diisi');
  }

  return {
    valid: reasons.length === 0 && items.length > 0,
    totalItems: items.length,
    filledItems,
    unfilledKeys,
    missingFindingNoteKeys,
    missingFindingPhotoKeys,
    missingDriverSignature,
    missingStaffGaSignature,
    missingIgdSignature,
    errorMessage:
      reasons.length > 0
        ? `Status tetap "Belum Melakukan Ceklist" karena: ${reasons.join('; ')}.`
        : null,
  };
}

export function canUseChecklistInputMode(roleCode: ErpRoleCode): boolean {
  return roleCode === 'SUPER_ADMIN' || roleCode === 'ADMIN' || roleCode === 'USER';
}

export function resolveChecklistInteractionMode(
  roleCode: ErpRoleCode,
  requested: 'view' | 'edit',
): 'view' | 'edit' {
  if (!canUseChecklistInputMode(roleCode)) return 'view';
  return requested;
}

export function mapFleetKindToCategory(
  kind: 'mobil' | 'ambulance' | 'motor',
): 'Mobil' | 'Ambulance' | 'Motor' {
  if (kind === 'motor') return 'Motor';
  if (kind === 'ambulance') return 'Ambulance';
  return 'Mobil';
}

export function getMortuaryMissingFields(
  details: Partial<MortuaryFormDetails> | null | undefined,
  fallback?: {
    referenceNumber?: string | null;
    unit?: string | null;
    responsibleStaff?: string | null;
  },
): string[] {
  const d = details ?? {};
  const missing: string[] = [];
  const hasText = (val: unknown): boolean => typeof val === 'string' && val.trim().length > 0;

  // Slide 1 — Informasi Pasien & Serah Terima
  if (!hasText(d.patientName)) missing.push('Nama Pasien');
  if (!hasText(d.noRm) && !hasText(fallback?.referenceNumber)) missing.push('No. RM');
  if (!hasText(d.birthPlace)) missing.push('Tempat Lahir');
  if (!hasText(d.birthDate)) missing.push('Tanggal Lahir');
  if (!hasText(d.fromRoom) && !hasText(fallback?.unit)) missing.push('Dari Ruangan');
  if (!hasText(d.deathTime)) missing.push('Waktu Meninggal');
  if (!hasText(d.downTime)) missing.push('Jam Turun Ke Ruang Mortuary');
  if (!hasText(d.ambulanceService)) {
    missing.push('Pelayanan Ambulance');
  } else if (d.ambulanceService === 'Ambulance Luar' && !hasText(d.ambulanceNote)) {
    missing.push('Keterangan Ambulance Luar');
  }
  if (d.ambulanceService !== 'Tidak Menggunakan Ambulance' && !hasText(d.deliveryAddress)) {
    missing.push('Alamat Pengantaran');
  }
  if (!hasText(d.mortuaryOfficerName) && !hasText(fallback?.responsibleStaff)) {
    missing.push('Nama Petugas Mortuary');
  }
  if (!hasText(d.mortuaryOfficerSignature)) missing.push('TTD Petugas Mortuary');
  if (!hasText(d.familyName)) missing.push('Nama Keluarga Pasien');
  if (!hasText(d.familySignature)) missing.push('TTD Keluarga Pasien');

  // Slide 2 — Informasi Petugas Kamar Jenazah, Ceklist APD & Pengesahan Security
  if (!hasText(d.officerCallTime)) missing.push('Jam Pemanggilan Petugas');
  if (!hasText(d.mobilInArea)) missing.push('Mobil in Area');
  if (!hasText(d.mobilOutArea)) missing.push('Mobil Out Area');
  if (!hasText(d.diseaseDiagnosis)) missing.push('Diagnosa Penyakit');
  if (!hasText(d.diseaseType)) {
    missing.push('Jenis Penyakit & Ceklist APD');
  } else {
    const apdItems = Array.isArray(d.apdItems) ? d.apdItems : [];
    const mandatoryItems = apdItems.filter(
      (it) => !it.optional && !String(it.item || '').toLowerCase().includes('opsional'),
    );
    if (mandatoryItems.length === 0) {
      missing.push('Ceklist APD');
    } else {
      const uncheckedCount = mandatoryItems.filter((it) => !it.checked).length;
      if (uncheckedCount > 0) {
        missing.push(`Ceklist APD (${uncheckedCount} wajib belum diceklis)`);
      }
    }
  }
  const photos = Array.isArray(d.documentationPhotos) ? d.documentationPhotos : [];
  if (photos.length === 0) missing.push('Bukti Dokumentasi Foto');
  if (!hasText(d.securityOfficerName)) missing.push('Nama Petugas Security');
  if (!hasText(d.securityOfficerSignature)) missing.push('TTD Petugas Security');

  return missing;
}




