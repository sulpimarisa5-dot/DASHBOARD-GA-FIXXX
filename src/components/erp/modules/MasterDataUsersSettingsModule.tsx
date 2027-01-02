import { Check, CheckCircle2, Copy, Eye, EyeOff, Info, KeyRound, Lock, Plus, RotateCcw, Save, Search, Shield, ShieldCheck, Trash2, UserPlus, X, XCircle } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActivityLogRecord,
  AppSettings,
  AssetCategoryRecord,
  DashboardAccessRules,
  DashboardOperationalSubMenuId,
  DepartmentRecord,
  ErpMenuId,
  ErpRole,
  ErpRoleCode,
  ErpUser,
  GoogleAccountRequestRecord,
  LocationRecord,
  MasterItemRecord,
  PermissionFlagKey,
  RoleMatrixSubItem,
  RolePermissionEntry,
} from '../../../types/erp';
import {
  DASHBOARD_SUB_MENU_CATALOG,
  GA_DIVISION_CATALOG,
  ROLE_MATRIX_ALL_KEYS,
  ROLE_MATRIX_TREE,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { normalizeFullName } from '../../../utils/localErpStore';
import { useRemoteRefresh } from '../../../utils/useRemoteRefresh';
import {
  ROLE_MATRIX_LOGIC_RULES,
  applyPermissionToggle,
  getDefaultDashboardAccessRules,
  getDefaultPermissionForRoleModule,
  hasModulePermission,
  isFlagEditableForRole,
  syncDerivedModulePermissions,
} from '../../../utils/erpLogic';

// ==================== MASTER DATA MODULE ====================
interface MasterDataModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  departments: DepartmentRecord[];
  locations: LocationRecord[];
  assetCategories: AssetCategoryRecord[];
  masterItems: MasterItemRecord[];
  onRefreshMasterData: () => Promise<void>;
  onNavigateFleet: (menu: ErpMenuId) => void;
}

const MASTER_TABS: Array<{ id: string; label: string }> = [
  { id: 'departments', label: 'Departemen' },
  { id: 'locations', label: 'Lokasi' },
  { id: 'asset_categories', label: 'Kategori Aset' },
  { id: 'staff', label: 'Staf GA' },
  { id: 'asset_location', label: 'Lokasi Aset' },
  { id: 'parking_type', label: 'Tipe Parkir' },
  { id: 'card_type', label: 'Tipe Kartu' },
  { id: 'access_level', label: 'Level Akses' },
  { id: 'audit_checklist', label: 'Checklist Audit' },
  { id: 'inspection_checklist', label: 'Checklist Inspeksi' },
  { id: 'sla_category', label: 'Kategori SLA' },
  { id: 'service_type', label: 'Jenis Servis' },
  { id: 'tax_type', label: 'Jenis Pajak' },
];

export function MasterDataModule({
  token,
  roleCode,
  permissions,
  departments,
  locations,
  assetCategories,
  masterItems,
  onRefreshMasterData,
  onNavigateFleet,
}: MasterDataModuleProps) {
  const [activeTab, setActiveTab] = useState('departments');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Daftar master dari perangkat/tab lain; ditunda selama form tambah terisi.
  useRemoteRefresh(() => onRefreshMasterData(), {
    canRefresh: () => !code && !name && !extra,
  });

  const canCreate = hasModulePermission(roleCode, permissions, 'master-data', 'create');
  const canDelete = hasModulePermission(roleCode, permissions, 'master-data', 'delete');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (activeTab === 'departments') {
        await erpApi.createDepartment(token, { code, name, headName: extra });
      } else if (activeTab === 'locations') {
        await erpApi.createLocation(token, { code, name, floor: extra, building: 'Gedung Utama' });
      } else if (activeTab === 'asset_categories') {
        await erpApi.createAssetCategory(token, { code, name, description: extra });
      } else {
        await erpApi.createMasterItem(token, { categoryType: activeTab, code, name, description: extra });
      }
      setCode('');
      setName('');
      setExtra('');
      await onRefreshMasterData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah master data.');
    }
  };

  const handleDeleteDept = async (id: string) => {
    try {
      await erpApi.deleteDepartment(token, id);
      await onRefreshMasterData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Departemen tidak dapat dihapus.');
    }
  };

  const handleDeleteItem = async (id: string) => {
    try {
      await erpApi.deleteMasterItem(token, id);
      await onRefreshMasterData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus master item.');
    }
  };

  const currentItems = masterItems.filter((m) => m.categoryType === activeTab);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Master Data Referensi GA</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Kelola seluruh parameter referensi sistem: Departemen, Lokasi, Kategori, Tipe Kartu, Checklist, SLA, Servis & Pajak.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateFleet('fleet')}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-semibold text-blue-600"
        >
          Kelola 9 Master Kendaraan →
        </button>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

      <div className="flex flex-wrap gap-1.5">
        {MASTER_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              activeTab === t.id
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {canCreate && (
        <form onSubmit={handleAdd} className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold mb-1">Kode</label>
            <input type="text" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="KODE-01" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Nama / Label</label>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Keterangan / Lantai / Kepala</label>
            <input type="text" value={extra} onChange={(e) => setExtra(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
          <button type="submit" className="py-2 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            Tambah Data
          </button>
        </form>
      )}

      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="px-4 py-3 font-semibold">Kode</th>
              <th className="px-4 py-3 font-semibold">Nama</th>
              <th className="px-4 py-3 font-semibold">Detail / Deskripsi</th>
              <th className="px-4 py-3 font-semibold text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {activeTab === 'departments' &&
              departments.map((d) => (
                <tr key={d.id}>
                  <td className="px-4 py-3 font-mono font-semibold text-blue-600">{d.code}</td>
                  <td className="px-4 py-3 font-semibold">{d.name}</td>
                  <td className="px-4 py-3 text-slate-500">Kepala Unit: {d.headName || '-'}</td>
                  <td className="px-4 py-3 text-right">
                    {canDelete && (
                      <button type="button" onClick={() => handleDeleteDept(d.id)} className="p-1.5 rounded text-red-600 hover:bg-red-50">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            {activeTab === 'locations' &&
              locations.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-mono font-semibold text-blue-600">{l.code}</td>
                  <td className="px-4 py-3 font-semibold">{l.name}</td>
                  <td className="px-4 py-3 text-slate-500">{l.floor} · {l.building}</td>
                  <td className="px-4 py-3 text-right text-slate-400">Aktif</td>
                </tr>
              ))}
            {activeTab === 'asset_categories' &&
              assetCategories.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-mono font-semibold text-blue-600">{c.code}</td>
                  <td className="px-4 py-3 font-semibold">{c.name}</td>
                  <td className="px-4 py-3 text-slate-500">{c.description}</td>
                  <td className="px-4 py-3 text-right text-slate-400">Aktif</td>
                </tr>
              ))}
            {!['departments', 'locations', 'asset_categories'].includes(activeTab) &&
              currentItems.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3 font-mono font-semibold text-blue-600">{m.code}</td>
                  <td className="px-4 py-3 font-semibold">{m.name}</td>
                  <td className="px-4 py-3 text-slate-500">{m.description}</td>
                  <td className="px-4 py-3 text-right">
                    {canDelete && (
                      <button type="button" onClick={() => handleDeleteItem(m.id)} className="p-1.5 rounded text-red-600 hover:bg-red-50">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==================== USER MANAGEMENT & RBAC MODULE ====================
interface UserManagementModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  departments: DepartmentRecord[];
}

const PERMISSION_COLUMNS: Array<{ key: PermissionFlagKey; label: string }> = [
  { key: 'canView', label: 'View' },
  { key: 'canCreate', label: 'Create' },
  { key: 'canEdit', label: 'Edit' },
  { key: 'canDelete', label: 'Delete' },
  { key: 'canApprove', label: 'Approval' },
];

const FALLBACK_ROLES: ErpRole[] = [
  { id: 'role-super-admin', code: 'SUPER_ADMIN', name: 'Super Admin', description: 'Akses penuh seluruh sistem' },
  { id: 'role-admin', code: 'ADMIN', name: 'Admin', description: 'Pengelola operasional divisi' },
  { id: 'role-user', code: 'USER', name: 'User', description: 'Pelaksana operasional lapangan' },
  { id: 'role-viewer', code: 'VIEWER', name: 'Viewer', description: 'Akses baca saja (Read-Only)' },
];

const ROLE_DISPLAY_LABEL: Record<ErpRoleCode, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  USER: 'User',
  VIEWER: 'Viewer',
};

function collectSubItemLeafKeys(items: RoleMatrixSubItem[]): string[] {
  return items.flatMap((item) =>
    item.subItems && item.subItems.length > 0 ? collectSubItemLeafKeys(item.subItems) : [item.key],
  );
}

function IndeterminateCheckbox({
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  title,
  ariaLabel,
  className = '',
}: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: () => void;
  title?: string;
  ariaLabel: string;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate && !checked;
    }
  }, [indeterminate, checked]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      title={title}
      aria-label={ariaLabel}
      className={`h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
      } ${className}`}
    />
  );
}

function RoleMatrixRuleBanner({ activeRoleRule }: { activeRoleRule: (typeof ROLE_MATRIX_LOGIC_RULES)[ErpRoleCode] }) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 p-3.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${activeRoleRule.badgeClass}`}
          >
            {activeRoleRule.lockedFullAccess ? (
              <Lock className="w-3 h-3" />
            ) : (
              <ShieldCheck className="w-3 h-3" />
            )}
            Role Aktif: {activeRoleRule.label}
          </span>
          <span className="text-[11px] text-slate-600 dark:text-slate-300">
            {activeRoleRule.summary}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/80 dark:border-slate-800">
        <span className="inline-flex items-center gap-1">
          <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <strong className="text-slate-700 dark:text-slate-200">Aturan Otomatis:</strong> Mengaktifkan{' '}
          <em>Create / Edit / Delete / Approval</em> otomatis mengaktifkan <em>View</em>; menonaktifkan{' '}
          <em>View</em> menonaktifkan seluruh aksi pada modul tersebut.
        </span>
      </div>
    </div>
  );
}

function RolePermissionMatrixTable({
  roleCode,
  activeRoleRule,
  permByKey,
  canModify,
  onTogglePerm,
  onToggleGroup,
  onToggleColumn,
}: {
  roleCode: ErpRoleCode;
  activeRoleRule: (typeof ROLE_MATRIX_LOGIC_RULES)[ErpRoleCode];
  permByKey: Map<string, RolePermissionEntry>;
  canModify: boolean;
  onTogglePerm: (moduleKey: string, flag: PermissionFlagKey) => void;
  onToggleGroup: (childKeys: string[], flag: PermissionFlagKey) => void;
  onToggleColumn: (flag: PermissionFlagKey) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
          <tr>
            <th className="px-4 py-3 font-bold text-slate-800 dark:text-slate-100 min-w-[280px]">
              Modul &amp; Sub-Modul ({ROLE_MATRIX_TREE.length} Grup)
            </th>
            {PERMISSION_COLUMNS.map((col) => {
              const editable = canModify && isFlagEditableForRole(roleCode, col.key);
              const checkedCount = ROLE_MATRIX_ALL_KEYS.filter((k) => Boolean(permByKey.get(k)?.[col.key])).length;
              const allChecked = checkedCount === ROLE_MATRIX_ALL_KEYS.length;
              const someChecked = checkedCount > 0 && !allChecked;
              const lockedOff = !activeRoleRule.lockedFullAccess && !isFlagEditableForRole(roleCode, col.key);

              return (
                <th key={col.key} className="px-3 py-2.5 font-bold text-center min-w-[92px]">
                  <div className="flex flex-col items-center gap-1">
                    <span className="inline-flex items-center gap-1 text-slate-800 dark:text-slate-100">
                      {col.label}
                      {(activeRoleRule.lockedFullAccess || lockedOff) && (
                        <Lock
                          className="w-3 h-3 text-slate-400"
                          aria-label={`Kolom ${col.label} terkunci untuk ${activeRoleRule.label}`}
                        />
                      )}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <IndeterminateCheckbox
                        checked={allChecked}
                        indeterminate={someChecked}
                        disabled={!editable}
                        onChange={() => onToggleColumn(col.key)}
                        ariaLabel={`Pilih semua ${col.label} untuk role ${activeRoleRule.label}`}
                        title={
                          activeRoleRule.lockedFullAccess
                            ? 'Super Admin selalu memiliki akses penuh.'
                            : lockedOff
                              ? `Izin ${col.label} dikunci nonaktif untuk role ${activeRoleRule.label}.`
                              : `Pilih / batalkan semua ${col.label}`
                        }
                      />
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {checkedCount}/{ROLE_MATRIX_ALL_KEYS.length}
                      </span>
                    </div>
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {ROLE_MATRIX_TREE.map((group) => {
            if (group.children && group.children.length > 0) {
              const childKeys = collectSubItemLeafKeys(group.children);
              return (
                <Fragment key={group.id}>
                  <tr className="bg-slate-50/90 dark:bg-slate-900/50">
                    <td className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-sky-300 text-[11px] font-bold shrink-0">
                          {group.number}
                        </span>
                        <span>{group.label}</span>
                        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          ({group.children.length} sub-modul)
                        </span>
                      </div>
                    </td>
                    {PERMISSION_COLUMNS.map((col) => {
                      const editable = canModify && isFlagEditableForRole(roleCode, col.key);
                      const count = childKeys.filter((k) => Boolean(permByKey.get(k)?.[col.key])).length;
                      const allChecked = count === childKeys.length;
                      const someChecked = count > 0 && !allChecked;
                      const lockedOff =
                        !activeRoleRule.lockedFullAccess && !isFlagEditableForRole(roleCode, col.key);

                      return (
                        <td key={col.key} className="px-3 py-2.5 text-center">
                          <IndeterminateCheckbox
                            checked={allChecked}
                            indeterminate={someChecked}
                            disabled={!editable}
                            onChange={() => onToggleGroup(childKeys, col.key)}
                            ariaLabel={`Toggle ${col.label} untuk seluruh grup ${group.label}`}
                            title={
                              activeRoleRule.lockedFullAccess
                                ? 'Super Admin selalu memiliki akses penuh.'
                                : lockedOff
                                  ? `Izin ${col.label} dikunci nonaktif untuk role ${activeRoleRule.label}.`
                                  : `Aktifkan / nonaktifkan ${col.label} untuk seluruh ${group.label}`
                            }
                          />
                        </td>
                      );
                    })}
                  </tr>

                  {group.children.map((child) => {
                    if (child.subItems && child.subItems.length > 0) {
                      const subKeys = collectSubItemLeafKeys(child.subItems);
                      return (
                        <Fragment key={child.key}>
                          <tr className="bg-slate-50/50 dark:bg-slate-900/30 hover:bg-blue-50/40 dark:hover:bg-slate-800/40 transition-colors">
                            <td className="pl-11 pr-4 py-2 text-slate-800 dark:text-slate-100 font-semibold">
                              <div className="flex items-center gap-2">
                                <span className="text-slate-400 select-none">·</span>
                                <span>{child.label}</span>
                                <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  ({child.subItems.length} item)
                                </span>
                              </div>
                            </td>
                            {PERMISSION_COLUMNS.map((col) => {
                              const editable = canModify && isFlagEditableForRole(roleCode, col.key);
                              const count = subKeys.filter((k) => Boolean(permByKey.get(k)?.[col.key])).length;
                              const allChecked = count === subKeys.length;
                              const someChecked = count > 0 && !allChecked;
                              const lockedOff =
                                !activeRoleRule.lockedFullAccess && !isFlagEditableForRole(roleCode, col.key);

                              return (
                                <td key={col.key} className="px-3 py-2 text-center">
                                  <IndeterminateCheckbox
                                    checked={allChecked}
                                    indeterminate={someChecked}
                                    disabled={!editable}
                                    onChange={() => onToggleGroup(subKeys, col.key)}
                                    ariaLabel={`Toggle ${col.label} untuk seluruh ${child.label}`}
                                    title={
                                      activeRoleRule.lockedFullAccess
                                        ? 'Super Admin selalu memiliki akses penuh.'
                                        : lockedOff
                                          ? `Izin ${col.label} dikunci nonaktif untuk role ${activeRoleRule.label}.`
                                          : `Aktifkan / nonaktifkan ${col.label} untuk seluruh ${child.label}`
                                    }
                                  />
                                </td>
                              );
                            })}
                          </tr>
                          {child.subItems.map((sub) => {
                            const subEntry =
                              permByKey.get(sub.key) ?? getDefaultPermissionForRoleModule(roleCode, sub.key);
                            return (
                              <tr
                                key={sub.key}
                                className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 transition-colors"
                              >
                                <td className="pl-16 pr-4 py-1.5 text-slate-600 dark:text-slate-300 font-medium">
                                  <div className="flex items-center gap-2">
                                    <span className="text-slate-400 select-none">-</span>
                                    <span>{sub.label}</span>
                                  </div>
                                </td>
                                {PERMISSION_COLUMNS.map((col) => {
                                  const editable = canModify && isFlagEditableForRole(roleCode, col.key);
                                  const lockedOff =
                                    !activeRoleRule.lockedFullAccess && !isFlagEditableForRole(roleCode, col.key);

                                  return (
                                    <td key={col.key} className="px-3 py-1.5 text-center">
                                      <IndeterminateCheckbox
                                        checked={Boolean(subEntry[col.key])}
                                        disabled={!editable}
                                        onChange={() => onTogglePerm(sub.key, col.key)}
                                        ariaLabel={`${col.label} untuk ${child.label} - ${sub.label}`}
                                        title={
                                          activeRoleRule.lockedFullAccess
                                            ? 'Super Admin selalu memiliki akses penuh.'
                                            : lockedOff
                                              ? `Izin ${col.label} dikunci nonaktif untuk role ${activeRoleRule.label}.`
                                              : `${col.label} · ${sub.label}`
                                        }
                                      />
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </Fragment>
                      );
                    }

                    const entry = permByKey.get(child.key) ?? getDefaultPermissionForRoleModule(roleCode, child.key);
                    return (
                      <tr
                        key={child.key}
                        className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="pl-11 pr-4 py-2 text-slate-700 dark:text-slate-200 font-medium">
                          <div className="flex items-center gap-2">
                            <span className="text-slate-400 select-none">
                              {group.number === 1 ? '–' : '·'}
                            </span>
                            <span>{child.label}</span>
                          </div>
                        </td>
                        {PERMISSION_COLUMNS.map((col) => {
                          const editable = canModify && isFlagEditableForRole(roleCode, col.key);
                          const lockedOff =
                            !activeRoleRule.lockedFullAccess && !isFlagEditableForRole(roleCode, col.key);

                          return (
                            <td key={col.key} className="px-3 py-2 text-center">
                              <IndeterminateCheckbox
                                checked={Boolean(entry[col.key])}
                                disabled={!editable}
                                onChange={() => onTogglePerm(child.key, col.key)}
                                ariaLabel={`${col.label} untuk ${group.label} - ${child.label}`}
                                title={
                                  activeRoleRule.lockedFullAccess
                                    ? 'Super Admin selalu memiliki akses penuh.'
                                    : lockedOff
                                      ? `Izin ${col.label} dikunci nonaktif untuk role ${activeRoleRule.label}.`
                                      : `${col.label} · ${child.label}`
                                }
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </Fragment>
              );
            }

            const mKey = group.moduleKey ?? group.id;
            const entry = permByKey.get(mKey) ?? getDefaultPermissionForRoleModule(roleCode, mKey);

            return (
              <tr key={group.id} className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 transition-colors">
                <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold shrink-0">
                      {group.number}
                    </span>
                    <span>{group.label}</span>
                  </div>
                </td>
                {PERMISSION_COLUMNS.map((col) => {
                  const editable = canModify && isFlagEditableForRole(roleCode, col.key);
                  const lockedOff =
                    !activeRoleRule.lockedFullAccess && !isFlagEditableForRole(roleCode, col.key);

                  return (
                    <td key={col.key} className="px-3 py-2.5 text-center">
                      <IndeterminateCheckbox
                        checked={Boolean(entry[col.key])}
                        disabled={!editable}
                        onChange={() => onTogglePerm(mKey, col.key)}
                        ariaLabel={`${col.label} untuk ${group.label}`}
                        title={
                          activeRoleRule.lockedFullAccess
                            ? 'Super Admin selalu memiliki akses penuh.'
                            : lockedOff
                              ? `Izin ${col.label} dikunci nonaktif untuk role ${activeRoleRule.label}.`
                              : `${col.label} · ${group.label}`
                        }
                      />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function UserManagementModule({
  token,
  roleCode,
  permissions,
  departments,
}: UserManagementModuleProps) {
  const [users, setUsers] = useState<ErpUser[]>([]);
  const [roles, setRoles] = useState<ErpRole[]>([]);
  const [googleRequests, setGoogleRequests] = useState<GoogleAccountRequestRecord[]>([]);
  const [issuedOtpBanner, setIssuedOtpBanner] = useState<{ email: string; name: string; otp: string } | null>(null);
  const [rotatedRecoveryKey, setRotatedRecoveryKey] = useState<string | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState('role-admin');
  const [rolePerms, setRolePerms] = useState<RolePermissionEntry[]>([]);
  const [savingPerms, setSavingPerms] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Admin View: Password/PIN visibility, copy feedback, search & filter
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});
  const [revealedPending, setRevealedPending] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [divisionFilter, setDivisionFilter] = useState('Semua Bagian');

  // Reset Password / PIN modal
  const [resetTarget, setResetTarget] = useState<ErpUser | null>(null);
  const [resetValue, setResetValue] = useState('');
  const [resetShowValue, setResetShowValue] = useState(true);
  const [resetSaving, setResetSaving] = useState(false);

  // Approve & assign unit modal with Role Permission Matrix popup
  const [approveTarget, setApproveTarget] = useState<GoogleAccountRequestRecord | null>(null);
  const [approveRoleId, setApproveRoleId] = useState('role-user');
  const [approveDivScope, setApproveDivScope] = useState('Driver & Transport');
  const [approveSubScope, setApproveSubScope] = useState('Seluruh Sub-Bagian');
  const [approveRolePerms, setApproveRolePerms] = useState<RolePermissionEntry[]>([]);
  const [approvePermsLoading, setApprovePermsLoading] = useState(false);
  const [approveSaving, setApproveSaving] = useState(false);

  // Minimalist Create User state (Nama Lengkap, Password/PIN, Role, Bagian, Sub-Bagian)
  const [uName, setUName] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uShowPassword, setUShowPassword] = useState(false);
  const [uRoleId, setURoleId] = useState('role-user');
  const [uDivScope, setUDivScope] = useState('Driver & Transport');
  const [uSubDivScope, setUSubDivScope] = useState('Seluruh Sub-Bagian');

  const isAdminViewer = roleCode === 'SUPER_ADMIN' || roleCode === 'ADMIN';
  const canCreate = hasModulePermission(roleCode, permissions, 'users', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'users', 'edit');

  const load = useCallback(async () => {
    try {
      const [res, gRes] = await Promise.all([
        erpApi.getUsersAndRoles(token),
        erpApi.getGoogleRequests(token).catch(() => ({ requests: [] as GoogleAccountRequestRecord[] })),
      ]);
      setUsers(res.users);
      setRoles(res.roles);
      setGoogleRequests(gRes.requests);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar pengguna.');
    }
  }, [token]);

  const rolePermsBaselineRef = useRef<string>('');
  const loadPerms = useCallback(
    async (rid: string) => {
      try {
        const res = await erpApi.getRolePermissions(token, rid);
        setRolePerms(res.permissions);
        rolePermsBaselineRef.current = JSON.stringify(res.permissions);
      } catch {
        // ignore
      }
    },
    [token],
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadPerms(selectedRoleId);
  }, [selectedRoleId, loadPerms]);

  useEffect(() => {
    if (!approveTarget) return;
    let cancelled = false;
    setApprovePermsLoading(true);
    erpApi
      .getRolePermissions(token, approveRoleId)
      .then((res) => {
        if (!cancelled) {
          setApproveRolePerms(res.permissions);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setApproveRolePerms([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setApprovePermsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [approveTarget, approveRoleId, token]);

  // User/role/permintaan Google/hak akses dari perangkat lain; ditunda
  // selama form buat user terbuka atau editan hak akses belum disimpan.
  useRemoteRefresh(
    async () => {
      await load();
      await loadPerms(selectedRoleId);
    },
    {
      canRefresh: () =>
        !createOpen &&
        !resetTarget &&
        !approveTarget &&
        !savingPerms &&
        JSON.stringify(rolePerms) === rolePermsBaselineRef.current,
    },
  );

  const handleCopyText = async (keyId: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(keyId);
      window.setTimeout(() => setCopiedId((prev) => (prev === keyId ? null : prev)), 1600);
    } catch {
      // Fallback ignored if clipboard denied
    }
  };

  const toggleRevealPassword = (userId: string) => {
    setRevealedPasswords((prev) => ({ ...prev, [userId]: !prev[userId] }));
  };

  const toggleRevealPending = (reqId: string) => {
    setRevealedPending((prev) => ({ ...prev, [reqId]: !prev[reqId] }));
  };

  const formatWibTimestamp = (iso: string) => {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const yyyy = dt.getFullYear();
    const hh = String(dt.getHours()).padStart(2, '0');
    const mi = String(dt.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi} WIB`;
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    const normalizedName = normalizeFullName(uName);
    const cleanCred = uPassword.trim();
    if (!normalizedName) {
      setError('Nama Lengkap wajib diisi.');
      return;
    }
    if (!cleanCred) {
      setError('Password / PIN wajib diisi.');
      return;
    }
    const resolvedScope =
      uRoleId === 'role-user' && uDivScope === 'Semua Bagian' ? 'Driver & Transport' : uDivScope;
    const matchedDept = departments.find((d) => d.name.toLowerCase() === resolvedScope.toLowerCase());
    try {
      await erpApi.createUser(token, {
        name: normalizedName,
        roleId: uRoleId,
        departmentId: matchedDept?.id ?? '',
        departmentName: resolvedScope,
        bagian: resolvedScope,
        divisionScope: resolvedScope,
        subDivisionScope: uSubDivScope || 'Seluruh Sub-Bagian',
        pin: cleanCred,
        password: cleanCred,
      });
      setCreateOpen(false);
      setUName('');
      setUPassword('');
      setUShowPassword(false);
      setURoleId('role-user');
      setUDivScope('Driver & Transport');
      setUSubDivScope('Seluruh Sub-Bagian');
      setSavedMsg(`Pengguna ${normalizedName} berhasil ditambahkan.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan pengguna.');
    }
  };

  const handleOpenResetModal = (u: ErpUser) => {
    setResetTarget(u);
    setResetValue(u.password ?? u.pin ?? '');
    setResetShowValue(true);
    setError(null);
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    const clean = resetValue.trim();
    if (!clean) {
      setError('Password / PIN baru tidak boleh kosong.');
      return;
    }
    setResetSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      await erpApi.resetUserPassword(token, resetTarget.id, clean);
      setSavedMsg(`Password / PIN untuk ${resetTarget.name} berhasil diperbarui.`);
      setResetTarget(null);
      setResetValue('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal me-reset Password / PIN.');
    } finally {
      setResetSaving(false);
    }
  };

  const handleToggleUserStatus = async (u: ErpUser) => {
    try {
      await erpApi.updateUser(token, u.id, { status: u.status === 'Aktif' ? 'Nonaktif' : 'Aktif' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah status pengguna.');
    }
  };

  const handleChangeUserRole = async (u: ErpUser, nextRoleId: string) => {
    try {
      await erpApi.updateUser(token, u.id, { roleId: nextRoleId });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah role pengguna.');
    }
  };

  const handleChangeUserDivisionScope = async (u: ErpUser, nextDiv: string) => {
    const subs = GA_DIVISION_CATALOG.find((d) => d.division === nextDiv)?.subDivisions ?? ['Seluruh Sub-Bagian'];
    try {
      await erpApi.updateUser(token, u.id, {
        divisionScope: nextDiv,
        subDivisionScope: nextDiv === 'Semua Bagian' ? 'Seluruh Sub-Bagian' : subs[0] ?? 'Seluruh Sub-Bagian',
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah cakupan bagian pengguna.');
    }
  };

  const handleChangeUserSubDivisionScope = async (u: ErpUser, nextSub: string) => {
    try {
      await erpApi.updateUser(token, u.id, { subDivisionScope: nextSub });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah cakupan sub-bagian pengguna.');
    }
  };

  const availableRoles = roles.length > 0 ? roles : FALLBACK_ROLES;

  const selectedRoleCode: ErpRoleCode = useMemo(() => {
    const found = availableRoles.find((r) => r.id === selectedRoleId);
    if (found) return found.code;
    if (selectedRoleId === 'role-super-admin') return 'SUPER_ADMIN';
    if (selectedRoleId === 'role-user') return 'USER';
    if (selectedRoleId === 'role-viewer') return 'VIEWER';
    return 'ADMIN';
  }, [availableRoles, selectedRoleId]);

  const activeRoleRule = ROLE_MATRIX_LOGIC_RULES[selectedRoleCode];
  const canModifySelectedRole =
    canEdit &&
    !activeRoleRule.lockedFullAccess &&
    (selectedRoleCode !== 'SUPER_ADMIN' || roleCode === 'SUPER_ADMIN');

  const permByKey = useMemo(() => {
    const map = new Map<string, RolePermissionEntry>();
    for (const p of rolePerms) {
      map.set(p.moduleKey, p);
    }
    for (const key of ROLE_MATRIX_ALL_KEYS) {
      if (!map.has(key)) {
        map.set(key, getDefaultPermissionForRoleModule(selectedRoleCode, key));
      }
    }
    return map;
  }, [rolePerms, selectedRoleCode]);

  const updateMatrixEntries = (updater: (currentMap: Map<string, RolePermissionEntry>) => void) => {
    setRolePerms((prev) => {
      const map = new Map<string, RolePermissionEntry>();
      for (const p of prev) map.set(p.moduleKey, p);
      for (const key of ROLE_MATRIX_ALL_KEYS) {
        if (!map.has(key)) {
          map.set(key, getDefaultPermissionForRoleModule(selectedRoleCode, key));
        }
      }
      updater(map);
      return syncDerivedModulePermissions(selectedRoleCode, Array.from(map.values()));
    });
  };

  const togglePermFlag = (moduleKey: string, flag: PermissionFlagKey) => {
    if (!canModifySelectedRole || !isFlagEditableForRole(selectedRoleCode, flag)) return;
    setSavedMsg(null);
    updateMatrixEntries((map) => {
      const current = map.get(moduleKey) ?? getDefaultPermissionForRoleModule(selectedRoleCode, moduleKey);
      map.set(moduleKey, applyPermissionToggle(selectedRoleCode, current, flag));
    });
  };

  const toggleGroupFlag = (childKeys: string[], flag: PermissionFlagKey) => {
    if (!canModifySelectedRole || !isFlagEditableForRole(selectedRoleCode, flag)) return;
    setSavedMsg(null);
    const allChecked = childKeys.every((k) => Boolean(permByKey.get(k)?.[flag]));
    const nextVal = !allChecked;
    updateMatrixEntries((map) => {
      for (const k of childKeys) {
        const current = map.get(k) ?? getDefaultPermissionForRoleModule(selectedRoleCode, k);
        map.set(k, applyPermissionToggle(selectedRoleCode, current, flag, nextVal));
      }
    });
  };

  const toggleColumnFlag = (flag: PermissionFlagKey) => {
    if (!canModifySelectedRole || !isFlagEditableForRole(selectedRoleCode, flag)) return;
    setSavedMsg(null);
    const allChecked = ROLE_MATRIX_ALL_KEYS.every((k) => Boolean(permByKey.get(k)?.[flag]));
    const nextVal = !allChecked;
    updateMatrixEntries((map) => {
      for (const k of ROLE_MATRIX_ALL_KEYS) {
        const current = map.get(k) ?? getDefaultPermissionForRoleModule(selectedRoleCode, k);
        map.set(k, applyPermissionToggle(selectedRoleCode, current, flag, nextVal));
      }
    });
  };

  const handleResetRoleDefaults = () => {
    if (!canModifySelectedRole) return;
    setError(null);
    setRolePerms((prev) => {
      const map = new Map<string, RolePermissionEntry>();
      for (const p of prev) map.set(p.moduleKey, p);
      for (const key of ROLE_MATRIX_ALL_KEYS) {
        map.set(key, getDefaultPermissionForRoleModule(selectedRoleCode, key));
      }
      return syncDerivedModulePermissions(selectedRoleCode, Array.from(map.values()));
    });
    setSavedMsg(`Matriks ${activeRoleRule.label} dikembalikan ke pengaturan standar. Klik "Simpan Hak Akses" untuk menerapkan.`);
  };

  const handleSavePermissions = async () => {
    if (!canModifySelectedRole) return;
    setError(null);
    setSavedMsg(null);
    setSavingPerms(true);
    try {
      const normalizedPayload = syncDerivedModulePermissions(
        selectedRoleCode,
        Array.from(permByKey.values()),
      );
      const res = await erpApi.saveRolePermissions(token, selectedRoleId, normalizedPayload);
      if (res.permissions) {
        setRolePerms(res.permissions);
        rolePermsBaselineRef.current = JSON.stringify(res.permissions);
      }
      setSavedMsg(`Matriks hak akses role ${activeRoleRule.label} berhasil disimpan.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan hak akses.');
    } finally {
      setSavingPerms(false);
    }
  };

  const approveSelectedRoleCode: ErpRoleCode = useMemo(() => {
    const found = availableRoles.find((r) => r.id === approveRoleId);
    if (found) return found.code;
    if (approveRoleId === 'role-super-admin') return 'SUPER_ADMIN';
    if (approveRoleId === 'role-user') return 'USER';
    if (approveRoleId === 'role-viewer') return 'VIEWER';
    return 'ADMIN';
  }, [availableRoles, approveRoleId]);

  const approveActiveRoleRule = ROLE_MATRIX_LOGIC_RULES[approveSelectedRoleCode];
  const canModifyApproveRole =
    canEdit &&
    !approveActiveRoleRule.lockedFullAccess &&
    (approveSelectedRoleCode !== 'SUPER_ADMIN' || roleCode === 'SUPER_ADMIN');

  const approvePermByKey = useMemo(() => {
    const map = new Map<string, RolePermissionEntry>();
    for (const p of approveRolePerms) {
      map.set(p.moduleKey, p);
    }
    for (const key of ROLE_MATRIX_ALL_KEYS) {
      if (!map.has(key)) {
        map.set(key, getDefaultPermissionForRoleModule(approveSelectedRoleCode, key));
      }
    }
    return map;
  }, [approveRolePerms, approveSelectedRoleCode]);

  const updateApproveMatrixEntries = (updater: (currentMap: Map<string, RolePermissionEntry>) => void) => {
    setApproveRolePerms((prev) => {
      const map = new Map<string, RolePermissionEntry>();
      for (const p of prev) map.set(p.moduleKey, p);
      for (const key of ROLE_MATRIX_ALL_KEYS) {
        if (!map.has(key)) {
          map.set(key, getDefaultPermissionForRoleModule(approveSelectedRoleCode, key));
        }
      }
      updater(map);
      return syncDerivedModulePermissions(approveSelectedRoleCode, Array.from(map.values()));
    });
  };

  const toggleApprovePermFlag = (moduleKey: string, flag: PermissionFlagKey) => {
    if (!canModifyApproveRole || !isFlagEditableForRole(approveSelectedRoleCode, flag)) return;
    updateApproveMatrixEntries((map) => {
      const current = map.get(moduleKey) ?? getDefaultPermissionForRoleModule(approveSelectedRoleCode, moduleKey);
      map.set(moduleKey, applyPermissionToggle(approveSelectedRoleCode, current, flag));
    });
  };

  const toggleApproveGroupFlag = (childKeys: string[], flag: PermissionFlagKey) => {
    if (!canModifyApproveRole || !isFlagEditableForRole(approveSelectedRoleCode, flag)) return;
    const allChecked = childKeys.every((k) => Boolean(approvePermByKey.get(k)?.[flag]));
    const nextVal = !allChecked;
    updateApproveMatrixEntries((map) => {
      for (const k of childKeys) {
        const current = map.get(k) ?? getDefaultPermissionForRoleModule(approveSelectedRoleCode, k);
        map.set(k, applyPermissionToggle(approveSelectedRoleCode, current, flag, nextVal));
      }
    });
  };

  const toggleApproveColumnFlag = (flag: PermissionFlagKey) => {
    if (!canModifyApproveRole || !isFlagEditableForRole(approveSelectedRoleCode, flag)) return;
    const allChecked = ROLE_MATRIX_ALL_KEYS.every((k) => Boolean(approvePermByKey.get(k)?.[flag]));
    const nextVal = !allChecked;
    updateApproveMatrixEntries((map) => {
      for (const k of ROLE_MATRIX_ALL_KEYS) {
        const current = map.get(k) ?? getDefaultPermissionForRoleModule(approveSelectedRoleCode, k);
        map.set(k, applyPermissionToggle(approveSelectedRoleCode, current, flag, nextVal));
      }
    });
  };

  const handleResetApproveRoleDefaults = () => {
    if (!canModifyApproveRole) return;
    setApproveRolePerms((prev) => {
      const map = new Map<string, RolePermissionEntry>();
      for (const p of prev) map.set(p.moduleKey, p);
      for (const key of ROLE_MATRIX_ALL_KEYS) {
        map.set(key, getDefaultPermissionForRoleModule(approveSelectedRoleCode, key));
      }
      return syncDerivedModulePermissions(approveSelectedRoleCode, Array.from(map.values()));
    });
  };

  const openApproveModal = (reqItem: GoogleAccountRequestRecord) => {
    setApproveTarget(reqItem);
    setApproveRoleId('role-user');
    setApproveDivScope('Semua Bagian');
    setApproveSubScope('Seluruh Sub-Bagian');
    setError(null);
  };

  const handleConfirmApproveRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget) return;
    setApproveSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      if (canModifyApproveRole) {
        const normalizedPayload = syncDerivedModulePermissions(
          approveSelectedRoleCode,
          Array.from(approvePermByKey.values()),
        );
        await erpApi.saveRolePermissions(token, approveRoleId, normalizedPayload);
      }
      const res = await erpApi.approveGoogleRequest(token, approveTarget.id, {
        roleId: approveRoleId,
        divisionScope: approveDivScope,
        subDivisionScope: approveSubScope,
      });
      setIssuedOtpBanner({ email: res.email, name: res.name, otp: res.otp });
      setSavedMsg(
        `Matriks akses role ${approveActiveRoleRule.label} disimpan dan pendaftaran ${approveTarget.name} disetujui (${approveDivScope}).`,
      );
      const approvedRoleId = approveRoleId;
      setApproveTarget(null);
      await load();
      if (selectedRoleId === approvedRoleId) {
        await loadPerms(approvedRoleId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan matriks akses dan menyetujui pengajuan.');
    } finally {
      setApproveSaving(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const div = u.divisionScope || 'Semua Bagian';
      if (divisionFilter !== 'Semua Bagian' && div !== divisionFilter) return false;
      if (!q) return true;
      return [u.name, u.employeeId, u.email, u.roleName, div, u.subDivisionScope || '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [users, userSearch, divisionFilter]);

  const pendingQueueCount = googleRequests.filter((r) => r.adminStatus === 'Menunggu Persetujuan').length;

  const footerNow = useMemo(() => {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${hh}:${mi} | ${dd}/${mm}/${yyyy}`;
  }, [users.length, googleRequests.length]);

  const handleRejectGoogleRequest = async (reqItem: GoogleAccountRequestRecord) => {
    setError(null);
    setSavedMsg(null);
    try {
      await erpApi.rejectGoogleRequest(token, reqItem.id);
      setSavedMsg(`Pengajuan ${reqItem.email} ditolak.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menolak pengajuan akun Google.');
    }
  };

  const handleRotateRecoveryKey = async () => {
    setError(null);
    setSavedMsg(null);
    try {
      const res = await erpApi.rotateSuperAdminRecoveryKey(token);
      setRotatedRecoveryKey(res.recoveryKey);
      setSavedMsg('Kode Pemulihan Darurat Super Admin baru telah diterbitkan.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menerbitkan kode pemulihan.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Title & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-[#0A366C] dark:text-white">
            User Management &amp; Hak Akses
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            Kelola akun pengguna, persetujuan pendaftaran, dan akses kredensial/PIN
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {roleCode === 'SUPER_ADMIN' && (
            <button
              type="button"
              onClick={handleRotateRecoveryKey}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 backdrop-blur-md text-amber-900 dark:text-amber-200 text-xs font-semibold shadow-sm transition-all cursor-pointer active:translate-y-0.5"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Kode Pemulihan Super Admin
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0A366C] to-[#00A859] hover:brightness-110 text-white text-xs font-bold shadow-[0_8px_18px_-6px_rgba(10,54,108,0.45),inset_0_1px_1px_rgba(255,255,255,0.55)] transition-all cursor-pointer active:translate-y-0.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Tambah Pengguna
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 backdrop-blur-md text-xs font-semibold text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-500/30 backdrop-blur-md text-xs font-semibold text-emerald-800 dark:text-emerald-200">
          {savedMsg}
        </div>
      )}

      {rotatedRecoveryKey && (
        <div className="p-4 rounded-2xl bg-amber-500/12 dark:bg-amber-950/40 backdrop-blur-md border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="text-xs text-amber-950 dark:text-amber-100">
            <p className="font-bold">Kode Pemulihan Darurat Super Admin</p>
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              Simpan kode ini untuk memulihkan akun Super Admin jika akses lupa.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-3.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-900 border border-amber-300 font-mono tabular-nums text-sm font-bold text-amber-900 dark:text-amber-200">
              {rotatedRecoveryKey}
            </span>
            <button
              type="button"
              onClick={() => setRotatedRecoveryKey(null)}
              className="px-2.5 py-1.5 rounded-lg border border-amber-300 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100/50 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {issuedOtpBanner && (
        <div className="p-4 rounded-2xl bg-sky-500/10 dark:bg-blue-950/40 backdrop-blur-md border border-sky-400/30 flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="flex items-start gap-2.5">
            <KeyRound className="w-4 h-4 text-[#0A366C] dark:text-sky-300 mt-0.5 shrink-0" />
            <div className="text-xs text-slate-900 dark:text-blue-100 space-y-0.5">
              <p className="font-bold">
                Pendaftaran Disetujui untuk {issuedOtpBanner.name} ({issuedOtpBanner.email})
              </p>
              <p className="text-[11px] text-slate-600 dark:text-blue-300">
                Kode verifikasi 6 digit diterbitkan sebagai referensi aktivasi akun.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              data-testid="issued-google-otp"
              className="px-3.5 py-1.5 rounded-lg bg-white/90 dark:bg-slate-900 border border-sky-300 font-mono tabular-nums text-base font-bold tracking-[0.22em] text-[#0A366C] dark:text-sky-300"
            >
              {issuedOtpBanner.otp}
            </span>
            <button
              type="button"
              onClick={() => setIssuedOtpBanner(null)}
              className="px-2.5 py-1.5 rounded-lg border border-sky-300 text-[11px] font-semibold text-[#0A366C] dark:text-sky-200 hover:bg-sky-100/60 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* Upper Card — Persetujuan Pendaftaran Akun Baru (Nama & Password/PIN) */}
      <div className="rounded-2xl bg-white/80 dark:bg-white/10 backdrop-blur-xl border border-white/70 dark:border-white/25 shadow-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display text-sm sm:text-base font-bold text-[#0A366C] dark:text-white">
              Persetujuan Pendaftaran Akun Baru (Nama &amp; Password/PIN)
            </h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              Pendaftar baru hanya mengisi Nama Lengkap &amp; Password. Password/PIN hanya terlihat oleh Admin untuk verifikasi sebelum disetujui.
            </p>
          </div>
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-[11px] font-bold text-rose-700 dark:text-rose-200 whitespace-nowrap shrink-0">
            Menunggu Persetujuan: {pendingQueueCount} Antrean
          </span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200/70 dark:border-white/15 bg-white/55 dark:bg-slate-950/35 shadow-[inset_0_2px_5px_rgba(10,54,108,0.1)]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0A366C]/6 dark:bg-white/10 border-b border-slate-200/80 dark:border-white/15 text-[#0A366C] dark:text-slate-100">
              <tr>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">Nama Pendaftar</th>
                {isAdminViewer && (
                  <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">
                    Kredensial / Password Terdaftar (Khusus Admin)
                  </th>
                )}
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">Tanggal Daftar</th>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">Status Persetujuan</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">Aksi Admin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
              {googleRequests.length === 0 ? (
                <tr>
                  <td colSpan={isAdminViewer ? 5 : 4} className="px-3.5 py-6 text-center text-slate-500 dark:text-slate-400">
                    Belum ada antrean pendaftaran akun baru saat ini.
                  </td>
                </tr>
              ) : (
                googleRequests.map((reqItem) => {
                  const rawCred = reqItem.rawPassword ?? reqItem.pin ?? '';
                  const isRevealed = Boolean(revealedPending[reqItem.id]);
                  const isCopied = copiedId === `req-${reqItem.id}`;
                  return (
                    <tr key={reqItem.id} className="hover:bg-white/60 dark:hover:bg-white/5 transition-colors">
                      <td className="px-3.5 py-3">
                        <div className="font-bold text-[#0A366C] dark:text-white">{reqItem.name}</div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{reqItem.email}</div>
                      </td>
                      {isAdminViewer && (
                        <td className="px-3.5 py-3">
                          {rawCred ? (
                            <div className="inline-flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0A366C]/6 dark:bg-slate-900/70 border border-[#0A366C]/15 dark:border-white/20 shadow-[inset_0_1px_3px_rgba(10,54,108,0.14)] font-mono tabular-nums text-[11px] font-bold text-[#0A366C] dark:text-amber-200">
                                <KeyRound className="w-3 h-3 text-[#00A859] shrink-0" />
                                {isRevealed ? rawCred : '••••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleRevealPending(reqItem.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/75 dark:bg-white/10 border border-slate-200/80 dark:border-white/20 text-[11px] font-semibold text-[#0A366C] dark:text-slate-100 hover:bg-white cursor-pointer"
                              >
                                {isRevealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                {isRevealed ? 'Tutup' : 'Lihat'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyText(`req-${reqItem.id}`, rawCred)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/75 dark:bg-white/10 border border-slate-200/80 dark:border-white/20 text-[11px] font-semibold text-[#0A366C] dark:text-slate-100 hover:bg-white cursor-pointer"
                              >
                                {isCopied ? <Check className="w-3 h-3 text-[#00A859]" /> : <Copy className="w-3 h-3" />}
                                {isCopied ? 'Disalin' : 'Salin'}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Tidak tersedia</span>
                          )}
                        </td>
                      )}
                      <td className="px-3.5 py-3 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatWibTimestamp(reqItem.createdAt)}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
                            reqItem.adminStatus === 'Disetujui'
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                              : reqItem.adminStatus === 'Ditolak'
                                ? 'bg-rose-500/15 border-rose-500/30 text-rose-700 dark:text-rose-200'
                                : 'bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-200'
                          }`}
                        >
                          {reqItem.adminStatus}
                        </span>
                      </td>
                      <td className="px-3.5 py-3 text-right whitespace-nowrap space-x-1.5">
                        {canEdit && reqItem.adminStatus === 'Menunggu Persetujuan' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openApproveModal(reqItem)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#00A859] hover:bg-emerald-600 text-white text-[11px] font-bold shadow-sm cursor-pointer transition-colors"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Setujui &amp; Atur Unit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRejectGoogleRequest(reqItem)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-400/60 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 text-[11px] font-semibold cursor-pointer transition-colors"
                            >
                              <XCircle className="w-3 h-3" />
                              Tolak
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Lower Card — Daftar Pengguna Terdaftar & Manajemen Kredensial */}
      <div className="rounded-2xl bg-white/80 dark:bg-white/10 backdrop-blur-xl border border-white/70 dark:border-white/25 shadow-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm sm:text-base font-bold text-[#0A366C] dark:text-white">
              Daftar Pengguna Terdaftar &amp; Manajemen Kredensial
            </h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              {filteredUsers.length} dari {users.length} akun terdaftar
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Cari Pengguna..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-white/75 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/20 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#00A859]/40 w-48 sm:w-56"
              />
            </div>
            <select
              aria-label="Filter bagian pengguna"
              value={divisionFilter}
              onChange={(e) => setDivisionFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-white/75 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/20 text-xs font-semibold text-[#0A366C] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#00A859]/40 cursor-pointer"
            >
              <option value="Semua Bagian">Semua Bagian</option>
              {GA_DIVISION_CATALOG.filter((d) => d.division !== 'Semua Bagian').map((d) => (
                <option key={d.division} value={d.division}>
                  {d.division}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Amber Lock Notice — Admin Only */}
        {isAdminViewer && (
          <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-amber-500/10 text-amber-900 dark:text-amber-200 border border-amber-500/25 text-xs font-medium">
            <Lock className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
            <span>
              <strong>Hak Akses Admin:</strong> Hanya Admin yang dapat melihat dan me-reset Password/PIN pengguna demi kebutuhan verifikasi operasional lapangan.
            </span>
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-slate-200/70 dark:border-white/15 bg-white/55 dark:bg-slate-950/35">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0A366C]/6 dark:bg-white/10 border-b border-slate-200/80 dark:border-white/15 text-[#0A366C] dark:text-slate-100">
              <tr>
                <th className="px-4 py-3 font-bold whitespace-nowrap">Nama &amp; ID</th>
                {isAdminViewer && (
                  <th className="px-4 py-3 font-bold whitespace-nowrap">
                    Password / PIN (Khusus Admin)
                  </th>
                )}
                <th className="px-4 py-3 font-bold whitespace-nowrap">Role</th>
                <th className="px-4 py-3 font-bold whitespace-nowrap">Bagian (Division)</th>
                <th className="px-4 py-3 font-bold whitespace-nowrap">Sub-Bagian</th>
                <th className="px-4 py-3 font-bold whitespace-nowrap">Status</th>
                <th className="px-4 py-3 font-bold text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
              {filteredUsers.map((u) => {
                const curDiv = u.divisionScope || 'Semua Bagian';
                const subOpts =
                  GA_DIVISION_CATALOG.find((d) => d.division === curDiv)?.subDivisions ?? [
                    'Seluruh Sub-Bagian',
                  ];
                const secret = (u.password ?? u.pin ?? '').trim();
                const showPass = Boolean(revealedPasswords[u.id]);
                const isCopied = copiedId === `usr-${u.id}`;

                return (
                  <tr key={u.id} className="hover:bg-white/60 dark:hover:bg-white/5 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#0A366C] dark:text-white">{u.name}</div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {u.employeeId}
                      </div>
                    </td>

                    {isAdminViewer && (
                      <td className="px-4 py-3 whitespace-nowrap">
                        {secret ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono tabular-nums font-bold ${
                                showPass
                                  ? 'bg-amber-500/12 border-amber-500/30 text-amber-900 dark:text-amber-200'
                                  : 'bg-[#0A366C]/6 dark:bg-slate-900/70 border-[#0A366C]/15 dark:border-white/20 text-[#0A366C] dark:text-slate-200'
                              }`}
                            >
                              <Lock className="w-3 h-3 shrink-0 opacity-75" />
                              {showPass ? `Lihat: ${secret}` : '••••••••'}
                            </span>
                            <button
                              type="button"
                              aria-label={showPass ? `Sembunyikan password ${u.name}` : `Lihat password ${u.name}`}
                              onClick={() => toggleRevealPassword(u.id)}
                              className="p-1.5 rounded-lg bg-white/75 dark:bg-white/10 border border-slate-200/80 dark:border-white/20 text-[#0A366C] dark:text-slate-200 hover:bg-white cursor-pointer"
                            >
                              {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              aria-label={`Salin password ${u.name}`}
                              onClick={() => handleCopyText(`usr-${u.id}`, secret)}
                              className="p-1.5 rounded-lg bg-white/75 dark:bg-white/10 border border-slate-200/80 dark:border-white/20 text-[#0A366C] dark:text-slate-200 hover:bg-white cursor-pointer"
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5 text-[#00A859]" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Belum diatur</span>
                        )}
                      </td>
                    )}

                    <td className="px-4 py-3">
                      {canEdit ? (
                        <select
                          aria-label={`Role ${u.name}`}
                          value={u.roleId ?? ''}
                          onChange={(e) => handleChangeUserRole(u, e.target.value)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200/90 dark:border-white/20 bg-white/80 dark:bg-slate-900/70 text-xs font-medium text-[#0A366C] dark:text-white cursor-pointer"
                        >
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        u.roleName
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {canEdit && u.roleCode !== 'SUPER_ADMIN' ? (
                        <select
                          aria-label={`Bagian ${u.name}`}
                          value={
                            u.roleCode === 'USER' && curDiv === 'Semua Bagian'
                              ? 'Driver & Transport'
                              : curDiv
                          }
                          onChange={(e) => handleChangeUserDivisionScope(u, e.target.value)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200/90 dark:border-white/20 bg-white/80 dark:bg-slate-900/70 text-xs text-slate-800 dark:text-white max-w-[190px] cursor-pointer"
                        >
                          {GA_DIVISION_CATALOG.filter(
                            (d) => u.roleCode !== 'USER' || d.division !== 'Semua Bagian',
                          ).map((d) => (
                            <option key={d.division} value={d.division}>
                              {d.division}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-700 dark:text-slate-200 font-medium">
                          {u.roleCode === 'SUPER_ADMIN' ? 'Semua Bagian' : curDiv}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {canEdit && u.roleCode === 'USER' ? (
                        <select
                          aria-label={`Sub-Bagian ${u.name}`}
                          value={u.subDivisionScope || 'Seluruh Sub-Bagian'}
                          onChange={(e) => handleChangeUserSubDivisionScope(u, e.target.value)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200/90 dark:border-white/20 bg-white/80 dark:bg-slate-900/70 text-xs text-slate-800 dark:text-white max-w-[190px] cursor-pointer"
                        >
                          <option value="Seluruh Sub-Bagian">Seluruh Sub-Bagian</option>
                          {subOpts
                            .filter((s) => s !== 'Seluruh Sub-Bagian')
                            .map((sub) => (
                              <option key={sub} value={sub}>
                                {sub}
                              </option>
                            ))}
                        </select>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400">
                          {u.roleCode === 'SUPER_ADMIN'
                            ? 'Seluruh Sub-Bagian'
                            : u.roleCode === 'ADMIN'
                              ? 'Semua Sub-Bagian di Bagiannya'
                              : u.roleCode === 'VIEWER'
                                ? 'Seluruh Sub-Bagian (Read-Only)'
                                : u.subDivisionScope || 'Seluruh Sub-Bagian'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${
                          u.status === 'Aktif'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full ${
                            u.status === 'Aktif' ? 'bg-[#00A859]' : 'bg-rose-500'
                          }`}
                        />
                        {u.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      {isAdminViewer && (
                        <button
                          type="button"
                          onClick={() => handleOpenResetModal(u)}
                          className="px-2.5 py-1 rounded-lg border border-amber-400/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 text-[11px] font-semibold cursor-pointer transition-colors"
                        >
                          Reset
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleToggleUserStatus(u)}
                          className="px-2.5 py-1 rounded-lg border border-slate-300/80 dark:border-white/20 bg-white/75 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/15 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition-colors"
                        >
                          {u.status === 'Aktif' ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredUsers.length === 0 && (
                <tr>
                  <td
                    colSpan={isAdminViewer ? 7 : 6}
                    className="px-4 py-6 text-center text-slate-500 dark:text-slate-400"
                  >
                    Tidak ada pengguna yang sesuai dengan pencarian atau filter bagian.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Role Permission Matrix */}
      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-blue-600 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
                ATURAN LOGIKA MATRIKS AKSES PER ROLE
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Pilih role (Super Admin, Admin, User, Viewer) dan atur ceklist izin View, Create, Edit, Delete, serta Approval untuk {ROLE_MATRIX_TREE.length} modul utama &amp; sub-modul.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>Role:</span>
              <select
                aria-label="Pilih role untuk edit hak akses"
                value={selectedRoleId}
                onChange={(e) => {
                  setSavedMsg(null);
                  setError(null);
                  setSelectedRoleId(e.target.value);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
              >
                {availableRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            {canModifySelectedRole && (
              <button
                type="button"
                onClick={handleResetRoleDefaults}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Standar
              </button>
            )}
            {canModifySelectedRole && (
              <button
                type="button"
                disabled={savingPerms}
                onClick={handleSavePermissions}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                <Save className="w-3.5 h-3.5" />
                {savingPerms ? 'Menyimpan...' : 'Simpan Hak Akses'}
              </button>
            )}
          </div>
        </div>

        <RoleMatrixRuleBanner activeRoleRule={activeRoleRule} />

        <RolePermissionMatrixTable
          roleCode={selectedRoleCode}
          activeRoleRule={activeRoleRule}
          permByKey={permByKey}
          canModify={canModifySelectedRole}
          onTogglePerm={togglePermFlag}
          onToggleGroup={toggleGroupFlag}
          onToggleColumn={toggleColumnFlag}
        />
      </div>

      {/* Footer Metadata */}
      <div className="flex justify-end text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
        {footerNow} · Mayapada Hospital Kuningan · GA Operations Center
      </div>

      {/* Minimalist Create User Modal (Nama Lengkap, Password/PIN, Role, Bagian, Sub-Bagian) */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Tambah Akun Pengguna GA"
        >
          <form
            onSubmit={handleCreateUser}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white/95 dark:bg-[#0B1528]/95 backdrop-blur-xl border border-white/60 dark:border-white/20 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-extrabold text-[#0A366C] dark:text-white">
                  Tambah Pengguna Baru
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Isi Nama Lengkap, Password/PIN, serta penugasan Role dan Unit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Tutup modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-[#0A366C] dark:text-slate-200 mb-1">
                  Nama Lengkap
                </label>
                <input
                  type="text"
                  required
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  onBlur={() => setUName((prev) => normalizeFullName(prev))}
                  placeholder="Contoh: Ahmad Subagja"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300/80 dark:border-white/20 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00A859]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#0A366C] dark:text-slate-200 mb-1">
                  Password / PIN
                </label>
                <div className="relative">
                  <input
                    type={uShowPassword ? 'text' : 'password'}
                    required
                    value={uPassword}
                    onChange={(e) => setUPassword(e.target.value)}
                    placeholder="Masukkan Password atau PIN"
                    className="w-full pl-3 pr-10 py-2.5 rounded-xl border border-slate-300/80 dark:border-white/20 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00A859]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setUShowPassword((prev) => !prev)}
                    aria-label={uShowPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-[#0A366C] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    {uShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#0A366C] dark:text-slate-200 mb-1">
                  Role
                </label>
                <select
                  value={uRoleId}
                  onChange={(e) => {
                    const nextRole = e.target.value;
                    setURoleId(nextRole);
                    if (nextRole === 'role-user' && uDivScope === 'Semua Bagian') {
                      setUDivScope('Driver & Transport');
                      setUSubDivScope('Seluruh Sub-Bagian');
                    }
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300/80 dark:border-white/20 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                >
                  {availableRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {ROLE_DISPLAY_LABEL[r.code] ?? r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#0A366C] dark:text-slate-200 mb-1">
                    Bagian (Division)
                  </label>
                  <select
                    value={
                      uRoleId === 'role-user' && uDivScope === 'Semua Bagian'
                        ? 'Driver & Transport'
                        : uDivScope
                    }
                    onChange={(e) => {
                      setUDivScope(e.target.value);
                      setUSubDivScope('Seluruh Sub-Bagian');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300/80 dark:border-white/20 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  >
                    {GA_DIVISION_CATALOG.filter(
                      (d) => uRoleId !== 'role-user' || d.division !== 'Semua Bagian',
                    ).map((d) => (
                      <option key={d.division} value={d.division}>
                        {d.division}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#0A366C] dark:text-slate-200 mb-1">
                    Sub-Bagian
                  </label>
                  <select
                    value={uSubDivScope}
                    onChange={(e) => setUSubDivScope(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300/80 dark:border-white/20 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="Seluruh Sub-Bagian">Seluruh Sub-Bagian</option>
                    {(GA_DIVISION_CATALOG.find((d) => d.division === uDivScope)?.subDivisions ?? [])
                      .filter((s) => s !== 'Seluruh Sub-Bagian')
                      .map((sub) => (
                        <option key={sub} value={sub}>
                          {sub}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-white/20 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#0A366C] to-[#00A859] hover:brightness-110 text-white text-xs font-bold shadow-md cursor-pointer"
              >
                Simpan Pengguna
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password / PIN Modal (Admin Only) */}
      {resetTarget && isAdminViewer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reset Password atau PIN Pengguna"
        >
          <form
            onSubmit={handleConfirmResetPassword}
            className="w-full max-w-md rounded-2xl bg-white/95 dark:bg-[#0B1528]/95 backdrop-blur-xl border border-white/60 dark:border-white/20 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-extrabold text-[#0A366C] dark:text-white">
                  Reset Password / PIN
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {resetTarget.name} · <span className="font-mono">{resetTarget.employeeId}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Tutup modal reset"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-bold text-[#0A366C] dark:text-slate-200 mb-1">
                Password / PIN Baru
              </label>
              <div className="relative">
                <input
                  type={resetShowValue ? 'text' : 'password'}
                  required
                  value={resetValue}
                  onChange={(e) => setResetValue(e.target.value)}
                  placeholder="Masukkan Password / PIN baru"
                  className="w-full pl-3 pr-10 py-2.5 rounded-xl border border-slate-300/80 dark:border-white/20 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00A859]/40"
                />
                <button
                  type="button"
                  onClick={() => setResetShowValue((prev) => !prev)}
                  aria-label={resetShowValue ? 'Sembunyikan' : 'Tampilkan'}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#0A366C] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  {resetShowValue ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-white/20 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={resetSaving}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#0A366C] to-[#00A859] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {resetSaving ? 'Menyimpan...' : 'Simpan Password/PIN'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Approve & Assign Unit — Pop Up Kartu ATURAN LOGIKA MATRIKS AKSES PER ROLE */}
      {approveTarget && isAdminViewer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-2.5 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Aturan Logika Matriks Akses Per Role"
        >
          <form
            onSubmit={handleConfirmApproveRequest}
            className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-white/95 dark:bg-[#0B1528]/95 backdrop-blur-xl border border-white/70 dark:border-white/20 shadow-2xl overflow-hidden"
          >
            {/* Sticky Modal Header */}
            <div className="shrink-0 flex flex-wrap items-start justify-between gap-3 px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-gradient-to-r from-[#0A366C]/6 via-white to-[#00A859]/6 dark:from-slate-900 dark:via-[#0B1528] dark:to-slate-900">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-blue-600 shrink-0" />
                  <h2 className="text-sm sm:text-base font-extrabold text-[#0A366C] dark:text-white tracking-tight">
                    ATURAN LOGIKA MATRIKS AKSES PER ROLE
                  </h2>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Persetujuan akun pendaftar{' '}
                  <strong className="text-[#0A366C] dark:text-white">{approveTarget.name}</strong>{' '}
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    ({approveTarget.email})
                  </span>{' '}
                  — atur role, unit, serta ceklist izin akses lalu klik <strong>Simpan</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                aria-label="Tutup pop up matriks akses"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {(approveTarget.rawPassword || approveTarget.pin) && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
                    <KeyRound className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300" />
                    Kredensial Pendaftar (Khusus Admin):
                  </span>
                  <span className="font-mono font-bold text-[#0A366C] dark:text-amber-100">
                    {approveTarget.rawPassword ?? approveTarget.pin}
                  </span>
                </div>
              )}

              {/* Role Switcher Tabs moved directly above Modul & Sub-Modul card */}
              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-3.5 space-y-3 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <span className="block text-[11px] font-extrabold uppercase tracking-wider text-[#0A366C] dark:text-sky-300">
                      Pilih Role Matriks Akses
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {approvePermsLoading
                        ? 'Memuat matriks hak akses role...'
                        : `Atur ceklist izin View, Create, Edit, Delete, serta Approval untuk ${ROLE_MATRIX_TREE.length} modul utama & sub-modul.`}
                    </p>
                  </div>
                  {canModifyApproveRole && (
                    <button
                      type="button"
                      onClick={handleResetApproveRoleDefaults}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Standar
                    </button>
                  )}
                </div>

                {/* Role Tabs: Admin GA | Koordinator GA | Pengguna Operasional Bagian */}
                <div
                  role="tablist"
                  aria-label="Pilih role akses untuk persetujuan"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1.5 rounded-xl bg-slate-100/90 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 shadow-[inset_0_2px_4px_rgba(10,54,108,0.08)]"
                >
                  {(
                    [
                      { id: 'role-admin', label: 'Admin GA', desc: 'Pengelola operasional GA' },
                      { id: 'role-user', label: 'Koordinator GA', desc: 'Koordinasi & input laporan' },
                      { id: 'role-viewer', label: 'Pengguna Operasional Bagian', desc: 'Akses pantau operasional' },
                    ] as const
                  ).map((roleTab) => {
                    const isActive = approveRoleId === roleTab.id;
                    return (
                      <button
                        key={roleTab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => {
                          setApproveRoleId(roleTab.id);
                          setApproveDivScope('Semua Bagian');
                          setApproveSubScope('Seluruh Sub-Bagian');
                        }}
                        className={`px-3.5 py-2.5 rounded-lg text-left transition-all cursor-pointer ${
                          isActive
                            ? 'bg-gradient-to-r from-[#0A366C] to-[#00A859] text-white shadow-[0_6px_14px_-4px_rgba(10,54,108,0.45),inset_0_1px_1px_rgba(255,255,255,0.45)]'
                            : 'text-[#0A366C] dark:text-slate-200 hover:bg-white/80 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="text-xs font-extrabold leading-tight">{roleTab.label}</div>
                        <div
                          className={`text-[10px] mt-0.5 leading-tight ${
                            isActive ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {roleTab.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Full Hierarchical Matrix Table */}
                <RolePermissionMatrixTable
                  roleCode={approveSelectedRoleCode}
                  activeRoleRule={approveActiveRoleRule}
                  permByKey={approvePermByKey}
                  canModify={canModifyApproveRole && !approvePermsLoading}
                  onTogglePerm={toggleApprovePermFlag}
                  onToggleGroup={toggleApproveGroupFlag}
                  onToggleColumn={toggleApproveColumnFlag}
                />
              </div>
            </div>

            {/* Sticky Footer with Simpan Button */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Menyimpan aturan matriks akses role{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  {approveRoleId === 'role-admin'
                    ? 'Admin GA'
                    : approveRoleId === 'role-user'
                      ? 'Koordinator GA'
                      : approveRoleId === 'role-viewer'
                        ? 'Pengguna Operasional Bagian'
                        : approveActiveRoleRule.label}
                </strong>{' '}
                sekaligus menyetujui &amp; mengaktifkan akun{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  {approveTarget.name}
                </strong>
                .
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setApproveTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-white/20 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={approveSaving || approvePermsLoading}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-gradient-to-r from-[#0A366C] to-[#00A859] hover:brightness-110 disabled:opacity-60 text-white text-xs font-bold shadow-[0_6px_16px_-6px_rgba(10,54,108,0.45)] cursor-pointer transition-all"
                >
                  <Save className="w-3.5 h-3.5" />
                  {approveSaving ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ==================== SETTINGS & AUDIT TRAIL MODULE ====================
interface SettingsModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
}

export function SettingsModule({ token, roleCode, permissions }: SettingsModuleProps) {
  const [settings, setSettings] = useState<AppSettings>({
    companyName: '',
    divisionName: '',
    hospitalAddress: '',
    city: '',
    approvalTitle: '',
    approverName: '',
  });
  const [logs, setLogs] = useState<ActivityLogRecord[]>([]);
  const [saved, setSaved] = useState(false);
  const canEdit = hasModulePermission(roleCode, permissions, 'settings', 'edit');
  const settingsBaselineRef = useRef<string>('');

  const loadSettings = useCallback(async () => {
    try {
      const r = await erpApi.getSettings(token);
      setSettings((prev) => {
        const next = {
          ...prev,
          ...(r.settings ?? {}),
          companyName: r.settings?.companyName ?? prev.companyName ?? '',
          divisionName: r.settings?.divisionName ?? prev.divisionName ?? '',
          hospitalAddress: r.settings?.hospitalAddress ?? prev.hospitalAddress ?? '',
          city: r.settings?.city ?? prev.city ?? '',
          approvalTitle: r.settings?.approvalTitle ?? prev.approvalTitle ?? '',
          approverName: r.settings?.approverName ?? prev.approverName ?? '',
        };
        settingsBaselineRef.current = JSON.stringify(next);
        return next;
      });
    } catch {
      // ignore
    }
    erpApi.getActivityLogs(token, 60).then((r) => setLogs(r.logs ?? [])).catch(() => {});
  }, [token]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // Pengaturan/log dari perangkat lain; ditunda selama form pengaturan
  // berisi editan yang belum disimpan.
  useRemoteRefresh(loadSettings, {
    canRefresh: () =>
      !settingsBaselineRef.current ||
      JSON.stringify(settings) === settingsBaselineRef.current,
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(false);
    await erpApi.updateSettings(token, settings);
    settingsBaselineRef.current = JSON.stringify(settings);
    setSaved(true);
    const refreshed = await erpApi.getActivityLogs(token, 60);
    setLogs(refreshed.logs);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Pengaturan Sistem & Jejak Audit</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Konfigurasi profil rumah sakit untuk kop laporan resmi serta log aktivitas seluruh pengguna.
        </p>
      </div>

      {saved && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
          Pengaturan organisasi dan format pengesahan laporan berhasil disimpan.
        </div>
      )}

      <form onSubmit={handleSave} className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Nama Organisasi / Rumah Sakit</label>
            <input type="text" disabled={!canEdit} value={settings.companyName ?? ''} onChange={(e) => setSettings({ ...settings, companyName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Nama Divisi</label>
            <input type="text" disabled={!canEdit} value={settings.divisionName ?? ''} onChange={(e) => setSettings({ ...settings, divisionName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold mb-1">Alamat Lengkap</label>
            <input type="text" disabled={!canEdit} value={settings.hospitalAddress ?? ''} onChange={(e) => setSettings({ ...settings, hospitalAddress: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Jabatan Penyetuju Laporan</label>
            <input type="text" disabled={!canEdit} value={settings.approvalTitle ?? ''} onChange={(e) => setSettings({ ...settings, approvalTitle: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Nama Penyetuju Laporan</label>
            <input type="text" disabled={!canEdit} value={settings.approverName ?? ''} onChange={(e) => setSettings({ ...settings, approverName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
          </div>
        </div>
        {canEdit && (
          <div className="flex justify-end">
            <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">
              <Save className="w-3.5 h-3.5" />
              Simpan Pengaturan
            </button>
          </div>
        )}
      </form>

      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
          Activity Log / Audit Trail ({logs.length} Entri Terbaru)
        </h2>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-3 py-2 font-semibold">Waktu</th>
                <th className="px-3 py-2 font-semibold">Pengguna & Role</th>
                <th className="px-3 py-2 font-semibold">Modul & Aksi</th>
                <th className="px-3 py-2 font-semibold">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap">{l.createdAt.slice(0, 19).replace('T', ' ')}</td>
                  <td className="px-3 py-2">{l.userName} ({l.userRole})</td>
                  <td className="px-3 py-2 font-mono text-blue-600">{l.moduleKey} · {l.action}</td>
                  <td className="px-3 py-2">{l.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==================== DASHBOARD ACCESS RULES SETTINGS (SUPER ADMIN ONLY) ====================
interface DashboardAccessSettingsModuleProps {
  token: string;
  roleCode: ErpRoleCode;
  onRulesUpdated: (rules: DashboardAccessRules) => void;
}

const SINGLE_DIVISION_CHOICES = GA_DIVISION_CATALOG.filter((d) => d.division !== 'Semua Bagian').map(
  (d) => d.division,
);

export function DashboardAccessSettingsModule({
  token,
  roleCode,
  onRulesUpdated,
}: DashboardAccessSettingsModuleProps) {
  const [rules, setRules] = useState<DashboardAccessRules>(() => getDefaultDashboardAccessRules());
  const [users, setUsers] = useState<ErpUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rulesBaselineRef = useRef<string>('');
  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [rulesRes, usersRes] = await Promise.all([
        erpApi.getDashboardAccessRules(token),
        erpApi.getUsersAndRoles(token),
      ]);
      setRules(rulesRes.rules);
      rulesBaselineRef.current = JSON.stringify(rulesRes.rules);
      setUsers(usersRes.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat pengaturan hak akses dashboard.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (roleCode === 'SUPER_ADMIN') {
      loadData();
    }
  }, [roleCode, loadData]);

  // Aturan hak akses/user dari perangkat lain; ditunda selama ada editan
  // aturan yang belum disimpan.
  useRemoteRefresh(
    async () => {
      if (roleCode === 'SUPER_ADMIN') await loadData(true);
    },
    {
      canRefresh: () =>
        !saving &&
        (!rulesBaselineRef.current ||
          JSON.stringify(rules) === rulesBaselineRef.current),
    },
  );

  if (roleCode !== 'SUPER_ADMIN') {
    return (
      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-red-200 dark:border-red-900/50 p-8 text-center space-y-2">
        <div className="text-base font-bold text-red-600">Akses Terbatas</div>
        <p className="text-xs text-slate-500">
          Hanya Super Admin yang dapat mengubah aturan hak akses sub-menu Dashboard.
        </p>
      </div>
    );
  }

  const handleToggleSubMenuFlag = (
    subMenuId: DashboardOperationalSubMenuId,
    field: 'adminAllowed' | 'adminCanCreate' | 'adminCanUpdate' | 'userAllowed' | 'userCanInput',
  ) => {
    setRules((prev) => ({
      ...prev,
      subMenus: prev.subMenus.map((entry) =>
        entry.subMenuId === subMenuId ? { ...entry, [field]: !entry[field] } : entry,
      ),
    }));
  };

  const handleUserSingleSubMenuChange = (userId: string, value: string) => {
    setRules((prev) => {
      const nextOverrides = { ...prev.userOverrides };
      if (!value) {
        delete nextOverrides[userId];
      } else {
        nextOverrides[userId] = {
          ...(nextOverrides[userId] ?? {}),
          allowedSubMenu: value as DashboardOperationalSubMenuId,
        };
      }
      return { ...prev, userOverrides: nextOverrides };
    });
  };

  const handleAdminSubMenusToggle = (userId: string, subMenuId: DashboardOperationalSubMenuId) => {
    setRules((prev) => {
      const nextOverrides = { ...prev.userOverrides };
      const current = nextOverrides[userId]?.allowedSubMenus ?? [];
      const updated = current.includes(subMenuId)
        ? current.filter((id) => id !== subMenuId)
        : [...current, subMenuId];
      if (updated.length === 0) {
        const rest = { ...(nextOverrides[userId] ?? {}) };
        delete rest.allowedSubMenus;
        if (!rest.allowedSubMenu) delete nextOverrides[userId];
        else nextOverrides[userId] = rest;
      } else {
        nextOverrides[userId] = { ...(nextOverrides[userId] ?? {}), allowedSubMenus: updated };
      }
      return { ...prev, userOverrides: nextOverrides };
    });
  };

  const handleChangeAccountDivision = async (u: ErpUser, nextDivision: string) => {
    setError(null);
    setNotice(null);
    try {
      const subs =
        GA_DIVISION_CATALOG.find((d) => d.division === nextDivision)?.subDivisions ?? ['Seluruh Sub-Bagian'];
      await erpApi.updateUser(token, u.id, {
        divisionScope: nextDivision,
        subDivisionScope: nextDivision === 'Semua Bagian' ? 'Seluruh Sub-Bagian' : subs[0] ?? 'Seluruh Sub-Bagian',
      });
      await loadData();
      setNotice(`Bagian untuk ${u.name} diperbarui ke ${nextDivision}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui bagian akun.');
    }
  };

  const handleSaveRules = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await erpApi.updateDashboardAccessRules(token, rules);
      setRules(res.rules);
      rulesBaselineRef.current = JSON.stringify(res.rules);
      onRulesUpdated(res.rules);
      setNotice('Aturan hak akses sub-menu Dashboard berhasil disimpan & langsung diterapkan.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan aturan hak akses Dashboard.');
    } finally {
      setSaving(false);
    }
  };

  const nonSuperUsers = users.filter((u) => u.roleCode !== 'SUPER_ADMIN');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-sky-400" />
            Aturan Hak Akses Sub-Menu Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Atur izin akses seluruh sub-menu Dashboard untuk Super Admin, Admin (sesuai Bagian), dan User (hanya 1 Bagian &amp; 1 Sub-Menu).
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => {
              setRules(getDefaultDashboardAccessRules());
              setNotice('Draf direset ke pengaturan standar. Klik Simpan untuk menerapkan.');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Standar
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={handleSaveRules}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Menyimpan...' : 'Simpan Aturan Akses'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Ringkasan 3 Aturan Peran */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-blue-200 dark:border-sky-900 p-4 space-y-1">
          <div className="text-xs font-bold text-blue-700 dark:text-sky-400">Super Admin</div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300">
            Mengakses seluruh 6 sub-menu Dashboard dan semua Bagian secara penuh (tidak dapat dibatasi).
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 space-y-1">
          <div className="text-xs font-bold text-slate-900 dark:text-white">Admin Bagian</div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300">
            Mengakses sub-menu Dashboard yang diaktifkan di bawah, tersaring otomatis sesuai Bagian masing-masing.
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 space-y-1">
          <div className="text-xs font-bold text-slate-900 dark:text-white">User</div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300">
            Dibatasi pada 1 Bagian saja dan 1 Sub-Menu Dashboard yang ditugaskan oleh Super Admin.
          </p>
        </div>
      </div>

      {/* Kebijakan Pembatasan Umum */}
      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">Kebijakan Umum Pembatasan Bagian &amp; Sub-Menu</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(rules.enforceAdminDivisionScope)}
              onChange={(e) =>
                setRules((prev) => ({ ...prev, enforceAdminDivisionScope: e.target.checked }))
              }
              className="mt-0.5 rounded border-slate-300 text-blue-600"
            />
            <div className="text-xs space-y-0.5">
              <div className="font-semibold text-slate-900 dark:text-white">
                Batasi Admin sesuai Bagian masing-masing
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Admin hanya dapat melihat, menginput, dan mengubah data Dashboard milik Bagian yang ditetapkan pada akunnya.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(rules.enforceUserSingleDivision)}
              onChange={(e) =>
                setRules((prev) => ({ ...prev, enforceUserSingleDivision: e.target.checked }))
              }
              className="mt-0.5 rounded border-slate-300 text-blue-600"
            />
            <div className="text-xs space-y-0.5">
              <div className="font-semibold text-slate-900 dark:text-white">
                Batasi User pada 1 Sub-Menu &amp; 1 Bagian saja
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                User otomatis diarahkan ke 1 sub-menu Dashboard dan hanya melihat data 1 Bagian yang ditugaskan.
              </p>
            </div>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div>
            <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
              Sub-Menu Dashboard Default untuk User (1 Sub-Menu)
            </label>
            <select
              value={rules.userDefaultSubMenu ?? 'dashboard-facility-tour'}
              onChange={(e) =>
                setRules((prev) => ({
                  ...prev,
                  userDefaultSubMenu: e.target.value as DashboardOperationalSubMenuId,
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              {DASHBOARD_SUB_MENU_CATALOG.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
              Bagian Fallback Default untuk User (Jika Akun Belum Dipilih Bagian)
            </label>
            <select
              value={rules.userDefaultDivisionScope ?? 'Driver & Transport'}
              onChange={(e) =>
                setRules((prev) => ({ ...prev, userDefaultDivisionScope: e.target.value }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              {SINGLE_DIVISION_CHOICES.map((div) => (
                <option key={div} value={div}>
                  {div}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Matriks Hak Akses 6 Sub-Menu Dashboard */}
      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Matriks Izin 6 Sub-Menu Dashboard (Admin &amp; User)
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Super Admin selalu memiliki izin penuh pada keenam sub-menu.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Sub-Menu Dashboard</th>
                <th className="px-3 py-2.5 font-semibold text-center">Admin: Lihat</th>
                <th className="px-3 py-2.5 font-semibold text-center">Admin: Input</th>
                <th className="px-3 py-2.5 font-semibold text-center">Admin: Ubah Status</th>
                <th className="px-3 py-2.5 font-semibold text-center">User: Akses Sub-Menu</th>
                <th className="px-3 py-2.5 font-semibold text-center">User: Input Terbatas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rules.subMenus.map((row) => (
                <tr key={row.subMenuId}>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-white">{row.label}</div>
                    <div className="text-[10px] font-mono text-slate-400">{row.subMenuId}</div>
                  </td>
                  {(['adminAllowed', 'adminCanCreate', 'adminCanUpdate', 'userAllowed', 'userCanInput'] as const).map(
                    (field) => (
                      <td key={field} className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${row.label} ${field}`}
                          checked={Boolean(row[field])}
                          onChange={() => handleToggleSubMenuFlag(row.subMenuId, field)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Penetapan Bagian & Sub-Menu Khusus per Akun */}
      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Penetapan Bagian &amp; Sub-Menu Dashboard per Akun (Admin &amp; User)
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Tentukan Bagian (1 Bagian untuk User, atau Bagian kelolaan Admin) dan sub-menu Dashboard khusus per pengguna.
          </p>
        </div>

        {loading ? (
          <p className="text-xs text-slate-400 py-4">Memuat daftar akun pengguna...</p>
        ) : nonSuperUsers.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">
            Belum ada akun Admin atau User terdaftar. Tambahkan akun melalui tab User Management.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Pengguna</th>
                  <th className="px-3 py-2.5 font-semibold">Peran</th>
                  <th className="px-3 py-2.5 font-semibold">Bagian (Division)</th>
                  <th className="px-3 py-2.5 font-semibold">Sub-Menu Dashboard yang Diizinkan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {nonSuperUsers.map((u) => {
                  const ov = rules.userOverrides[u.id] ?? {};
                  const curDiv =
                    u.roleCode === 'USER' && (!u.divisionScope || u.divisionScope === 'Semua Bagian')
                      ? rules.userDefaultDivisionScope
                      : u.divisionScope || 'Semua Bagian';
                  return (
                    <tr key={u.id}>
                      <td className="px-3 py-3 align-top">
                        <div className="font-semibold text-slate-900 dark:text-white">{u.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">{u.email}</div>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                          {u.roleName}
                        </span>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <select
                          aria-label={`Tetapkan bagian ${u.name}`}
                          value={curDiv}
                          onChange={(e) => handleChangeAccountDivision(u, e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs max-w-[200px]"
                        >
                          {GA_DIVISION_CATALOG.filter(
                            (d) =>
                              u.roleCode !== 'USER' ||
                              !rules.enforceUserSingleDivision ||
                              d.division !== 'Semua Bagian',
                          ).map((d) => (
                            <option key={d.division} value={d.division}>
                              {d.division}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-3 align-top">
                        {u.roleCode === 'USER' ? (
                          <select
                            aria-label={`Sub-menu dashboard ${u.name}`}
                            value={ov.allowedSubMenu ?? ''}
                            onChange={(e) => handleUserSingleSubMenuChange(u.id, e.target.value)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs w-full max-w-[260px]"
                          >
                            <option value="">
                              Ikuti Default ({DASHBOARD_SUB_MENU_CATALOG.find((c) => c.id === rules.userDefaultSubMenu)?.label})
                            </option>
                            {DASHBOARD_SUB_MENU_CATALOG.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.label} (1 Sub-Menu)
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="space-y-1">
                            <div className="text-[10px] text-slate-400">
                              {(ov.allowedSubMenus?.length ?? 0) === 0
                                ? 'Mengikuti Matriks Global Admin (centang di bawah untuk khusus)'
                                : `Khusus ${ov.allowedSubMenus!.length} sub-menu terpilih:`}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {DASHBOARD_SUB_MENU_CATALOG.map((item) => {
                                const checked = ov.allowedSubMenus?.includes(item.id) ?? false;
                                return (
                                  <label
                                    key={item.id}
                                    className="inline-flex items-center gap-1 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => handleAdminSubMenusToggle(u.id, item.id)}
                                      className="rounded border-slate-300 text-blue-600"
                                    />
                                    <span>{item.label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

