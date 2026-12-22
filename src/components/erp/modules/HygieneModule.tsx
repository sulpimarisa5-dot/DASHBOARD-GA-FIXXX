import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Droplets,
  FileSpreadsheet,
  FileText,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  DashboardFleetDailyChecklistSummary,
  ErpMenuId,
  ErpRoleCode,
  HygieneCategoryKey,
  HygieneDispenserItemRecord,
  HygieneRefillLogRecord,
  RolePermissionEntry,
  SelectedChecklistVehicle,
  VehicleHygieneCategory,
  VehicleHygieneLogRecord,
  VehicleHygieneShift,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import {
  canUseChecklistInputMode,
  getCurrentTransportationShift,
  getLocalIsoDate,
  hasGranularModulePermission,
  resolveChecklistInteractionMode,
} from '../../../utils/erpLogic';
import { exportChecklistDailyPdf } from '../../../utils/exportUtils';
import {
  exportOperationalMonthlyFormExcel,
  exportOperationalMonthlyFormPdf,
} from '../../../utils/operationalChecklistFormExport';
import { FacilityTourHistoryPanel } from '../FacilityTourHistoryPanel';
import { HygieneLogisticsPanel } from '../HygieneLogisticsPanel';
import { MonthlyHygieneFormPanel } from '../MonthlyHygieneFormPanel';
import { TransportationChecklistMonitorCard } from '../TransportationChecklistMonitorCard';
import { VehicleHygieneChecklistPanel } from '../VehicleHygieneChecklistPanel';
import { DivisionOperationsModule } from './DivisionOperationsModule';

interface HygieneModuleProps {
  menuId: ErpMenuId;
  onSelectMenu: (menu: ErpMenuId) => void;
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  onChecklistChanged?: () => void | Promise<void>;
}

const HYGIENE_TABS: Array<{ id: ErpMenuId; label: string; categoryKey?: HygieneCategoryKey }> = [
  { id: 'div-hygiene-kendaraan', label: 'Kebersihan Kendaraan Operasional' },
  { id: 'div-hygiene-periodik', label: 'Kebersihan Periodik', categoryKey: 'kebersihan-periodik' },
  { id: 'div-hygiene-coating', label: 'Coating & Kristal Periodik', categoryKey: 'coating-kristal' },
  { id: 'div-hygiene-logistik', label: 'Laporan Logistik' },
  { id: 'div-hygiene-sabun', label: 'Sabun & Sanitizer', categoryKey: 'sabun-sanitizer' },
  { id: 'div-hygiene-tisu', label: 'Tisu', categoryKey: 'tisu' },
  { id: 'div-hygiene-probin', label: 'Pro bin', categoryKey: 'pro-bin' },
  { id: 'div-hygiene-promat', label: 'Pro Mat', categoryKey: 'pro-mat' },
  { id: 'div-hygiene-b3', label: 'Limbah B3 & Medis' },
  { id: 'div-hygiene-pest', label: 'Pest Control & Uji Lab' },
  { id: 'div-hygiene-audit', label: 'Audit Hygiene RS' },
];

const DISPENSER_MENUS = new Set<ErpMenuId>([
  'div-hygiene-sabun',
  'div-hygiene-tisu',
  'div-hygiene-probin',
  'div-hygiene-promat',
  'div-hygiene-periodik',
  'div-hygiene-coating',
]);

const SABUN_PRODUCT_FILTERS = ['Semua', 'Hand Soap Spray', 'Hand Sanitizer', 'Sanitizer SOS'] as const;

export function HygieneModule({
  menuId,
  onSelectMenu,
  token,
  roleCode,
  permissions,
  userName,
  onChecklistChanged,
}: HygieneModuleProps) {
  const canCreate = hasGranularModulePermission(roleCode, permissions, 'hygiene', 'create', 'division-ops');
  const canEdit = hasGranularModulePermission(roleCode, permissions, 'hygiene', 'edit', 'division-ops');
  const canDelete = hasGranularModulePermission(roleCode, permissions, 'hygiene', 'delete', 'division-ops');

  // Vehicle Hygiene state (synced 2-way via DB)
  const [selectedVehCategory, setSelectedVehCategory] = useState<VehicleHygieneCategory>('Mobil');
  const [selectedHygieneVehicle, setSelectedHygieneVehicle] = useState<SelectedChecklistVehicle | null>(null);
  const [hygieneMonitorShift, setHygieneMonitorShift] = useState<VehicleHygieneShift>(() =>
    getCurrentTransportationShift(),
  );
  const [hygieneTodayLogs, setHygieneTodayLogs] = useState<VehicleHygieneLogRecord[]>([]);
  const canEditHygieneChecklistMode = canUseChecklistInputMode(roleCode) && (canCreate || canEdit);
  const [requestedHygieneMode, setRequestedHygieneMode] = useState<'view' | 'edit'>(() =>
    canUseChecklistInputMode(roleCode) && (canCreate || canEdit) ? 'edit' : 'view',
  );
  const activeHygieneMode = resolveChecklistInteractionMode(
    roleCode,
    canEditHygieneChecklistMode ? requestedHygieneMode : 'view',
  );
  const [hygienePdfDate, setHygienePdfDate] = useState<string>(() => getLocalIsoDate());
  const [hygienePdfPeriod, setHygienePdfPeriod] = useState<'daily' | 'monthly'>('daily');
  const [hygieneExcelMonth, setHygieneExcelMonth] = useState<string>(() => getLocalIsoDate().slice(0, 7));
  const [hygieneExporting, setHygieneExporting] = useState<'pdf' | 'excel' | null>(null);
  const [hygieneExportError, setHygieneExportError] = useState<string | null>(null);

  const loadHygieneTodayLogs = useCallback(async () => {
    try {
      const targetDate = hygienePdfDate || getLocalIsoDate();
      const res = await erpApi.getVehicleHygieneLogs(token, { logDate: targetDate });
      setHygieneTodayLogs(res.logs ?? []);
    } catch {
      setHygieneTodayLogs([]);
    }
  }, [token, hygienePdfDate]);

  useEffect(() => {
    if (menuId !== 'div-hygiene-kendaraan') {
      setSelectedHygieneVehicle(null);
      return;
    }
    void loadHygieneTodayLogs();
  }, [menuId, loadHygieneTodayLogs]);

  const hygieneDailySummary = useMemo<DashboardFleetDailyChecklistSummary>(() => {
    const baseUnits: DashboardFleetDailyChecklistSummary['units'] = [
      { plateNumber: 'B 1362 CJC', vehicleLabel: 'Fortuner', kind: 'mobil', column: 1, shifts: { P: false, S: false, M: false } },
      { plateNumber: 'B 7119 IE', vehicleLabel: 'Shuttle Hiace', kind: 'mobil', column: 1, shifts: { P: false, S: false, M: false } },
      { plateNumber: 'B 1794 SIX', vehicleLabel: 'Ambulance Hiace', kind: 'ambulance', column: 1, shifts: { P: false, S: false, M: false } },
      { plateNumber: 'B 4368 SPT', vehicleLabel: 'Motor Beat', kind: 'motor', column: 1, shifts: { P: false, S: false, M: false } },
      { plateNumber: 'B 2898 SRA', vehicleLabel: 'Avanza', kind: 'mobil', column: 2, shifts: { P: false, S: false, M: false } },
      { plateNumber: 'B 2683 SRB', vehicleLabel: 'Avanza', kind: 'mobil', column: 2, shifts: { P: false, S: false, M: false } },
      { plateNumber: 'B 1792 SIX', vehicleLabel: 'Ambulance Luxio', kind: 'ambulance', column: 2, shifts: { P: false, S: false, M: false } },
      { plateNumber: 'B 4374 SKW', vehicleLabel: 'Motor Mio', kind: 'motor', column: 2, shifts: { P: false, S: false, M: false } },
    ];
    const logMap = new Map<string, { P: boolean; S: boolean; M: boolean }>();
    for (const log of hygieneTodayLogs) {
      const key = log.plateNumber.trim().toUpperCase();
      const entry = logMap.get(key) ?? { P: false, S: false, M: false };
      if (log.shift === 'P' || log.shift === 'S' || log.shift === 'M') {
        entry[log.shift] = true;
      }
      logMap.set(key, entry);
    }
    const units = baseUnits.map((u) => {
      const shifts = logMap.get(u.plateNumber.trim().toUpperCase()) ?? { P: false, S: false, M: false };
      return { ...u, shifts };
    });
    const totalVehicles = units.length;
    const countShift = (s: 'P' | 'S' | 'M') => {
      const checkedCount = units.filter((u) => u.shifts[s]).length;
      return { checkedCount, totalCount: totalVehicles, completed: totalVehicles > 0 && checkedCount === totalVehicles };
    };
    const activeShift = hygieneMonitorShift;
    const pendingVehicleCount = units.filter((u) => !u.shifts[activeShift]).length;
    return {
      date: hygienePdfDate || getLocalIsoDate(),
      pendingVehicleCount,
      totalVehicles,
      shifts: {
        P: countShift('P'),
        S: countShift('S'),
        M: countShift('M'),
      },
      units,
    };
  }, [hygieneTodayLogs, hygienePdfDate, hygieneMonitorShift]);

  const handleExportHygienePdf = async () => {
    setHygieneExporting('pdf');
    setHygieneExportError(null);
    try {
      if (hygienePdfPeriod === 'monthly') {
        const targetMonth = hygieneExcelMonth || getLocalIsoDate().slice(0, 7);
        const clickedPlate = selectedHygieneVehicle?.plateNumber;
        const res = await erpApi.getVehicleHygieneLogs(token, {
          month: targetMonth,
          ...(clickedPlate ? { plateNumber: clickedPlate } : { category: selectedVehCategory }),
        });
        exportOperationalMonthlyFormPdf({
          monthIso: targetMonth,
          selectedPlate: clickedPlate ?? 'ALL',
          category: selectedVehCategory,
          logs: res.logs,
          kind: 'hygiene',
        });
        return;
      }
      const targetDate = hygienePdfDate || getLocalIsoDate();
      const res = await erpApi.getVehicleHygieneLogs(token, {
        logDate: targetDate,
        category: selectedVehCategory,
      });
      exportChecklistDailyPdf({
        title: 'Checklist Kebersihan Kendaraan Operasional',
        categoryLabel: selectedVehCategory,
        dateIso: targetDate,
        generatedBy: userName,
        logs: res.logs,
      });
    } catch (err) {
      setHygieneExportError(err instanceof Error ? err.message : 'Gagal mengekspor laporan PDF harian.');
    } finally {
      setHygieneExporting(null);
    }
  };

  const handleExportHygieneExcel = async () => {
    setHygieneExporting('excel');
    setHygieneExportError(null);
    try {
      const targetMonth = hygieneExcelMonth || getLocalIsoDate().slice(0, 7);
      // Export hanya plat kendaraan yang diklik/dibuka kartunya.
      const clickedPlate = selectedHygieneVehicle?.plateNumber;
      const res = await erpApi.getVehicleHygieneLogs(token, {
        month: targetMonth,
        ...(clickedPlate ? { plateNumber: clickedPlate } : { category: selectedVehCategory }),
      });
      await exportOperationalMonthlyFormExcel({
        monthIso: targetMonth,
        selectedPlate: clickedPlate ?? 'ALL',
        category: selectedVehCategory,
        logs: res.logs,
        kind: 'hygiene',
      });
    } catch (err) {
      setHygieneExportError(err instanceof Error ? err.message : 'Gagal mengekspor laporan Excel bulanan.');
    } finally {
      setHygieneExporting(null);
    }
  };

  // Dispenser / Monitoring state
  const activeTabMeta = HYGIENE_TABS.find((t) => t.id === menuId) ?? HYGIENE_TABS[0];
  const categoryKey = activeTabMeta.categoryKey;
  const isDispenserView = DISPENSER_MENUS.has(menuId) && Boolean(categoryKey);

  const [subTab, setSubTab] = useState<'monitoring' | 'refill' | 'stock'>('monitoring');
  const [items, setItems] = useState<HygieneDispenserItemRecord[]>([]);
  const [refillLogs, setRefillLogs] = useState<HygieneRefillLogRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Filters
  const [productFilter, setProductFilter] = useState<string>('Semua');
  const [vendorFilter, setVendorFilter] = useState<string>('Semua');
  const [areaFilter, setAreaFilter] = useState<string>('Semua');

  // Add Monitoring Check Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newArea, setNewArea] = useState('');
  const [newProductType, setNewProductType] = useState('Hand Soap Spray');
  const [newVendor, setNewVendor] = useState('Hoffman');
  const [newStatusIsi, setNewStatusIsi] = useState<'Terisi Baik' | 'Hampir Habis' | 'Perlu Isi Ulang'>('Terisi Baik');
  const [newStockQty, setNewStockQty] = useState('10');
  const [newStockUnit, setNewStockUnit] = useState('Botol');
  const [newMinStock, setNewMinStock] = useState('4');
  const [newOfficer, setNewOfficer] = useState(userName ?? '');
  const [newNotes, setNewNotes] = useState('');

  // Quick Refill Modal
  const [refillTarget, setRefillTarget] = useState<HygieneDispenserItemRecord | null>(null);
  const [refillQty, setRefillQty] = useState('5');
  const [refillOfficer, setRefillOfficer] = useState(userName ?? '');
  const [refillNotes, setRefillNotes] = useState('');

  const loadMonitoring = useCallback(async () => {
    if (!categoryKey) return;
    setLoading(true);
    setError(null);
    try {
      const res = await erpApi.getHygieneMonitoring(token, categoryKey);
      setItems(res.items);
      setRefillLogs(res.refillLogs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data monitoring Hygiene.');
    } finally {
      setLoading(false);
    }
  }, [token, categoryKey]);

  useEffect(() => {
    setProductFilter('Semua');
    setVendorFilter('Semua');
    setAreaFilter('Semua');
    setSubTab('monitoring');
    if (isDispenserView) {
      loadMonitoring();
    }
  }, [menuId, isDispenserView, loadMonitoring]);

  const vendorOptions = useMemo(() => {
    const set = new Set<string>(items.map((i) => i.vendor).filter(Boolean));
    if (categoryKey === 'sabun-sanitizer') set.add('Hoffman');
    return ['Semua', ...Array.from(set)];
  }, [items, categoryKey]);

  const areaOptions = useMemo(() => {
    const set = new Set<string>(items.map((i) => i.area).filter(Boolean));
    return ['Semua', ...Array.from(set)];
  }, [items]);

  const productOptions = useMemo(() => {
    if (categoryKey === 'sabun-sanitizer') return [...SABUN_PRODUCT_FILTERS];
    const set = new Set<string>(items.map((i) => i.productType).filter(Boolean));
    return ['Semua', ...Array.from(set)];
  }, [items, categoryKey]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (productFilter !== 'Semua' && item.productType !== productFilter) return false;
      if (vendorFilter !== 'Semua' && item.vendor !== vendorFilter) return false;
      if (areaFilter !== 'Semua' && item.area !== areaFilter) return false;
      return true;
    });
  }, [items, productFilter, vendorFilter, areaFilter]);

  const kpis = useMemo(() => {
    const total = filteredItems.length;
    const good = filteredItems.filter((i) => i.statusIsi === 'Terisi Baik').length;
    const low = filteredItems.filter((i) => i.statusIsi === 'Hampir Habis').length;
    const refill = filteredItems.filter((i) => i.statusIsi === 'Perlu Isi Ulang').length;
    return { total, good, low, refill };
  }, [filteredItems]);

  const openAddModal = () => {
    setNewArea('');
    setNewProductType(
      categoryKey === 'sabun-sanitizer'
        ? 'Hand Soap Spray'
        : categoryKey === 'tisu'
          ? 'Tisu Towel Lipat'
          : categoryKey === 'pro-bin'
            ? 'Pro Bin Medis & Sanitary'
            : categoryKey === 'pro-mat'
              ? 'Pro Mat Lobby'
              : categoryKey === 'coating-kristal'
                ? 'Coating & Kristalisasi Marmer'
                : 'General Cleaning Periodik',
    );
    setNewVendor('Hoffman');
    setNewStatusIsi('Terisi Baik');
    setNewStockQty('10');
    setNewStockUnit(categoryKey === 'sabun-sanitizer' ? 'Pouch / Botol' : 'Unit');
    setNewMinStock('4');
    setNewOfficer(userName ?? '');
    setNewNotes('');
    setAddModalOpen(true);
  };

  const handleCreateItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!categoryKey || !newArea.trim()) return;
    setBusyId('create-hygiene');
    setError(null);
    try {
      await erpApi.createHygieneMonitoringItem(token, {
        categoryKey,
        area: newArea.trim(),
        productType: newProductType.trim(),
        vendor: newVendor.trim(),
        statusIsi: newStatusIsi,
        stockQty: Number(newStockQty) || 0,
        stockUnit: newStockUnit.trim() || 'Unit',
        minStock: Number(newMinStock) || 0,
        officerName: newOfficer.trim() || userName,
        notes: newNotes.trim(),
      });
      setAddModalOpen(false);
      await loadMonitoring();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah pengecekan hygiene.');
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (
    item: HygieneDispenserItemRecord,
    nextStatus: 'Terisi Baik' | 'Hampir Habis' | 'Perlu Isi Ulang',
  ) => {
    setBusyId(item.id);
    setError(null);
    try {
      await erpApi.updateHygieneMonitoringItem(token, item.id, {
        statusIsi: nextStatus,
        officerName: userName,
      });
      await loadMonitoring();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status isi.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRefillSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!refillTarget) return;
    setBusyId(refillTarget.id);
    setError(null);
    try {
      await erpApi.refillHygieneMonitoringItem(token, refillTarget.id, {
        qtyAdded: Math.max(1, Number(refillQty) || 1),
        officerName: refillOfficer.trim() || userName,
        notes: refillNotes.trim(),
      });
      setRefillTarget(null);
      setRefillNotes('');
      await loadMonitoring();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat pengisian ulang.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteItem = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await erpApi.deleteHygieneMonitoringItem(token, id);
      await loadMonitoring();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus data monitoring.');
    } finally {
      setBusyId(null);
    }
  };

  // Delegate legacy Hygiene sub-menus directly to DivisionOperationsModule
  if (
    menuId === 'div-hygiene-b3' ||
    menuId === 'div-hygiene-pest' ||
    menuId === 'div-hygiene-audit'
  ) {
    return (
      <div className="space-y-4">
        <HygieneTabBar activeMenu={menuId} onSelectMenu={onSelectMenu} />
        <DivisionOperationsModule
          menuId={menuId}
          onSelectMenu={onSelectMenu}
          token={token}
          roleCode={roleCode}
          permissions={permissions}
          userName={userName}
          onChecklistChanged={onChecklistChanged}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <HygieneTabBar activeMenu={menuId} onSelectMenu={onSelectMenu} />

      {/* Glass Header for Kebersihan Kendaraan Operasional vs Ocean Blue Banner for other tabs */}
      {menuId === 'div-hygiene-kendaraan' ? (
        <div className="rounded-3xl bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-white/75 dark:border-slate-700/70 shadow-[0_12px_36px_-14px_rgba(13,59,122,0.16)] p-5 space-y-4">
          {/* Top Row: Back + Interactive Breadcrumb */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  if (selectedHygieneVehicle) {
                    setSelectedHygieneVehicle(null);
                  } else {
                    onSelectMenu('dashboard');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/90 dark:bg-slate-800/80 border border-slate-200/90 dark:border-slate-700 text-xs font-bold text-[#0D3B7A] dark:text-sky-300 hover:bg-slate-50 dark:hover:bg-slate-700 shadow-sm transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>

              <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => onSelectMenu('dashboard')}
                  className="text-slate-500 dark:text-slate-400 hover:text-[#1D63B8] dark:hover:text-sky-300 transition-colors cursor-pointer"
                >
                  GA Operations
                </button>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <button
                  type="button"
                  onClick={() => onSelectMenu('div-hygiene-periodik')}
                  className="text-slate-500 dark:text-slate-400 hover:text-[#1D63B8] dark:hover:text-sky-300 transition-colors cursor-pointer"
                >
                  Hygiene
                </button>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                {selectedHygieneVehicle ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setSelectedHygieneVehicle(null)}
                      className="text-slate-500 dark:text-slate-400 hover:text-[#1D63B8] dark:hover:text-sky-300 transition-colors cursor-pointer"
                    >
                      Checklist Kebersihan Kendaraan Operasional
                    </button>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-[#0D3B7A] dark:text-white font-extrabold font-mono">
                      {selectedHygieneVehicle.plateNumber}
                    </span>
                  </>
                ) : (
                  <span className="text-[#0D3B7A] dark:text-white font-extrabold">
                    Checklist Kebersihan Kendaraan Operasional
                  </span>
                )}
              </nav>
            </div>
          </div>

          {/* Title + Compact Segmented Switcher ("Melihat" | "Mengisi") + Export Controls */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-1">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-xl sm:text-2xl font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                  Checklist Kebersihan Kendaraan Operasional
                </h1>

                <div
                  role="group"
                  aria-label="Mode Checklist Kebersihan Kendaraan Operasional"
                  className="inline-flex p-[1.5px] rounded-2xl bg-gradient-to-r from-[#1D63B8]/65 via-[#0D3B7A]/40 to-[#00A859]/70 shadow-sm shrink-0"
                >
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-[14.5px] bg-white/85 dark:bg-slate-900/85 backdrop-blur-md">
                    <button
                      type="button"
                      aria-pressed={activeHygieneMode === 'view'}
                      onClick={() => setRequestedHygieneMode('view')}
                      className={`px-3 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                        activeHygieneMode === 'view'
                          ? 'bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#00A859] text-white shadow-sm'
                          : 'text-[#0D3B7A] dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      Melihat
                    </button>
                    <button
                      type="button"
                      disabled={!canEditHygieneChecklistMode}
                      aria-pressed={activeHygieneMode === 'edit'}
                      onClick={() => {
                        if (canEditHygieneChecklistMode) setRequestedHygieneMode('edit');
                      }}
                      className={`px-3 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                        activeHygieneMode === 'edit'
                          ? 'bg-gradient-to-r from-[#0D3B7A] via-[#1D63B8] to-[#00A859] text-white shadow-sm cursor-pointer'
                          : canEditHygieneChecklistMode
                            ? 'text-[#0D3B7A] dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 cursor-pointer'
                            : 'text-slate-400 dark:text-slate-600 cursor-not-allowed opacity-55'
                      }`}
                    >
                      Mengisi
                    </button>
                  </div>
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Terintegrasi langsung dengan Kartu Kebersihan Kendaraan &amp; menu Hygiene.
              </p>
            </div>

            {/* Export Panel */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center gap-1.5 p-1.5 rounded-2xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 shadow-sm">
                <div
                  role="group"
                  aria-label="Periode Export PDF Kebersihan"
                  className="inline-flex items-center rounded-xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 p-0.5 text-[11px] font-bold"
                >
                  <button
                    type="button"
                    onClick={() => setHygienePdfPeriod('daily')}
                    className={`px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                      hygienePdfPeriod === 'daily'
                        ? 'bg-[#0D3B7A] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Harian
                  </button>
                  <button
                    type="button"
                    onClick={() => setHygienePdfPeriod('monthly')}
                    className={`px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                      hygienePdfPeriod === 'monthly'
                        ? 'bg-[#0D3B7A] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Bulanan
                  </button>
                </div>
                {hygienePdfPeriod === 'monthly' ? (
                  <input
                    type="month"
                    aria-label="Bulan Export PDF Kebersihan"
                    value={hygieneExcelMonth}
                    onChange={(e) => {
                      if (e.target.value) setHygieneExcelMonth(e.target.value);
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/35"
                  />
                ) : (
                  <input
                    type="date"
                    aria-label="Tanggal Harian Export PDF"
                    value={hygienePdfDate}
                    onChange={(e) => {
                      if (e.target.value) setHygienePdfDate(e.target.value);
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1D63B8]/35"
                  />
                )}
                <button
                  type="button"
                  disabled={hygieneExporting !== null}
                  onClick={handleExportHygienePdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#0D3B7A] to-[#1D63B8] hover:brightness-105 text-white text-xs font-bold shadow-sm whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  title="Ekspor kartu kebersihan kendaraan ke PDF (harian/bulanan)"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {hygieneExporting === 'pdf' ? 'Menyiapkan PDF...' : 'Export to PDF'}
                </button>
              </div>

              <div className="inline-flex items-center gap-1.5 p-1.5 rounded-2xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 shadow-sm">
                <input
                  type="month"
                  aria-label="Bulan Export Excel"
                  value={hygieneExcelMonth}
                  onChange={(e) => {
                    if (e.target.value) setHygieneExcelMonth(e.target.value);
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#00A859]/35"
                />
                <button
                  type="button"
                  disabled={hygieneExporting !== null}
                  onClick={handleExportHygieneExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#00A859] to-[#059669] hover:brightness-105 text-white text-xs font-bold shadow-sm whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  title="Ekspor kartu pembersihan bulanan ke Excel"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  {hygieneExporting === 'excel' ? 'Menyiapkan Excel...' : 'Export to Excel'}
                </button>
              </div>
            </div>
          </div>

          {hygieneExportError && (
            <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50/80 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
              <span>{hygieneExportError}</span>
              <button
                type="button"
                onClick={() => setHygieneExportError(null)}
                className="font-semibold hover:underline cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="glass-ocean-header rounded-2xl p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-100">
              Divisi General Affairs · Modul Hygiene
            </div>
            <h1 className="text-xl font-bold tracking-tight">{activeTabMeta.label}</h1>
            <p className="text-xs text-sky-100/90">
              {menuId === 'div-hygiene-logistik'
                ? 'Laporan permintaan, pengiriman & pemakaian logistik Gudang Umum, Gudang Farmasi, dan Vendor.'
                : menuId === 'div-hygiene-periodik' || menuId === 'div-hygiene-coating'
                  ? 'Pemantauan jadwal pengerjaan kebersihan periodik & perawatan lantai gedung.'
                  : 'Monitoring real-time kondisi dispenser, pencatatan pengisian ulang, dan kontrol stok unit area RS.'}
            </p>
          </div>

          {isDispenserView && canCreate && (
            <button
              type="button"
              onClick={openAddModal}
              className="btn-fresh inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Tambah Pengecekan
            </button>
          )}
        </div>
      )}

      {/* VIEW 1: Kebersihan Kendaraan Operasional */}
      {menuId === 'div-hygiene-kendaraan' &&
        (selectedHygieneVehicle ? (
          <VehicleHygieneChecklistPanel
            token={token}
            userName={userName}
            controlledCategory={selectedHygieneVehicle.category}
            onCategoryChange={setSelectedVehCategory}
            selectedPlateNumber={selectedHygieneVehicle.plateNumber}
            controlledDate={hygienePdfDate}
            onDateChange={setHygienePdfDate}
            controlledShift={hygieneMonitorShift}
            onShiftChange={setHygieneMonitorShift}
            readOnlyMode={activeHygieneMode === 'view'}
            onSaved={async () => {
              await loadHygieneTodayLogs();
              await onChecklistChanged?.();
            }}
          />
        ) : (
          <TransportationChecklistMonitorCard
            variant="driver-transport"
            fleetDaily={hygieneDailySummary}
            selectedShift={hygieneMonitorShift}
            onSelectShift={setHygieneMonitorShift}
            onSelectVehicle={(veh) => {
              setSelectedVehCategory(veh.category);
              setSelectedHygieneVehicle(veh);
            }}
            onOpenChecklist={() => {
              setSelectedVehCategory('Mobil');
              setSelectedHygieneVehicle({ plateNumber: 'B 1362 CJC', category: 'Mobil' });
            }}
          />
        ))}

      {/* VIEW 1C: Laporan Logistik Hygiene */}
      {menuId === 'div-hygiene-logistik' && (
        <HygieneLogisticsPanel
          token={token}
          userName={userName}
          canDelete={canDelete}
        />
      )}

      {/* VIEW 2: Dispenser, Stok & Periodik Views */}
      {isDispenserView && categoryKey && (
        <div className="space-y-4">
          {error && (
            <div className="glass-raised rounded-xl border-red-300 dark:border-red-800 p-3 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="font-semibold hover:underline">
                Tutup
              </button>
            </div>
          )}

          {/* 3 Sub-Tabs for Sabun & Sanitizer, Tisu, Pro Bin, Pro Mat */}
          {categoryKey !== 'kebersihan-periodik' && categoryKey !== 'coating-kristal' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex glass-sunken p-1 rounded-xl gap-1">
                <button
                  type="button"
                  onClick={() => setSubTab('monitoring')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                    subTab === 'monitoring'
                      ? 'glass-pill-active'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Monitoring Dispenser
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('refill')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                    subTab === 'refill'
                      ? 'glass-pill-active'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Pengisian Ulang ({refillLogs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('stock')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                    subTab === 'stock'
                      ? 'glass-pill-active'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Stok &amp; Pemakaian
                </button>
              </div>
            </div>
          )}

          {/* Empty State for Kebersihan Periodik & Coating Kristal when no items */}
          {(categoryKey === 'kebersihan-periodik' || categoryKey === 'coating-kristal') &&
          !loading &&
          items.length === 0 ? (
            <div className="glass-raised rounded-2xl py-14 px-6 text-center space-y-3">
              <Sparkles className="w-9 h-9 text-[#0077B6] mx-auto opacity-85" />
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {categoryKey === 'kebersihan-periodik'
                    ? 'Belum ada item Kebersihan Periodik'
                    : 'Belum ada item Coating & Kristal Periodik'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Klik tombol &ldquo;+ Tambah Pengecekan&rdquo; untuk menambahkan jadwal atau hasil pengecekan berkala.
                </p>
              </div>
              {canCreate && (
                <button
                  type="button"
                  onClick={openAddModal}
                  className="btn-ocean inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Pengecekan
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Filter Bar */}
              <div className="glass-raised rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
                    Jenis Produk:
                  </span>
                  {productOptions.map((prod) => (
                    <button
                      key={prod}
                      type="button"
                      onClick={() => setProductFilter(prod)}
                      className={`px-3 py-1 rounded-xl text-xs font-semibold transition-all ${
                        productFilter === prod
                          ? 'glass-pill-active'
                          : 'glass-sunken text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {prod}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter vendor"
                    value={vendorFilter}
                    onChange={(e) => setVendorFilter(e.target.value)}
                    className="px-3 py-1.5 rounded-xl glass-sunken text-xs font-medium"
                  >
                    {vendorOptions.map((v) => (
                      <option key={v} value={v}>
                        {v === 'Semua' ? 'Vendor: Semua' : `Vendor: ${v}`}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter lokasi"
                    value={areaFilter}
                    onChange={(e) => setAreaFilter(e.target.value)}
                    className="px-3 py-1.5 rounded-xl glass-sunken text-xs font-medium"
                  >
                    {areaOptions.map((a) => (
                      <option key={a} value={a}>
                        {a === 'Semua' ? 'Lokasi: Semua' : a}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="glass-raised rounded-2xl p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Total Titik Dispenser</span>
                    <Droplets className="w-4 h-4 text-[#0077B6]" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {kpis.total}
                  </div>
                </div>
                <div className="glass-raised rounded-2xl p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Terisi Baik</span>
                    <CheckCircle2 className="w-4 h-4 text-[#00A859]" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#00A859]">
                    {kpis.good}
                  </div>
                </div>
                <div className="glass-raised rounded-2xl p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Hampir Habis</span>
                    <AlertCircle className="w-4 h-4 text-amber-500" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {kpis.low}
                  </div>
                </div>
                <div className="glass-raised rounded-2xl p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>Perlu Isi Ulang</span>
                    <RefreshCw className="w-4 h-4 text-red-500" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
                    {kpis.refill}
                  </div>
                </div>
              </div>

              {/* SUB-TAB 1: Monitoring Dispenser Table */}
              {subTab === 'monitoring' && (
                <div className="glass-raised rounded-2xl p-5 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 pr-3 font-semibold">Lokasi / Area</th>
                        <th className="py-2.5 px-2 font-semibold">Jenis Produk</th>
                        <th className="py-2.5 px-2 font-semibold">Vendor</th>
                        <th className="py-2.5 px-2 font-semibold">Status Isi</th>
                        <th className="py-2.5 px-2 font-semibold">Terakhir Dicek</th>
                        <th className="py-2.5 px-2 font-semibold">Petugas</th>
                        <th className="py-2.5 pl-2 font-semibold text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {loading ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400">
                            Memuat data monitoring...
                          </td>
                        </tr>
                      ) : filteredItems.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400">
                            Tidak ada data titik dispenser pada filter aktif.
                          </td>
                        </tr>
                      ) : (
                        filteredItems.map((item) => (
                          <tr key={item.id}>
                            <td className="py-3 pr-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{item.area}</div>
                              <div className="text-[10px] font-mono text-slate-500">{item.code}</div>
                            </td>
                            <td className="py-3 px-2 font-medium text-slate-700 dark:text-slate-200">
                              {item.productType}
                            </td>
                            <td className="py-3 px-2 text-slate-600 dark:text-slate-300">
                              {item.vendor || '-'}
                            </td>
                            <td className="py-3 px-2">
                              {canEdit ? (
                                <select
                                  aria-label={`Status isi ${item.code}`}
                                  disabled={busyId === item.id}
                                  value={item.statusIsi}
                                  onChange={(e) =>
                                    handleStatusChange(
                                      item,
                                      e.target.value as 'Terisi Baik' | 'Hampir Habis' | 'Perlu Isi Ulang',
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                                    item.statusIsi === 'Terisi Baik'
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                                      : item.statusIsi === 'Hampir Habis'
                                        ? 'border-amber-300 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                                        : 'border-red-300 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
                                  }`}
                                >
                                  <option value="Terisi Baik">Terisi Baik</option>
                                  <option value="Hampir Habis">Hampir Habis</option>
                                  <option value="Perlu Isi Ulang">Perlu Isi Ulang</option>
                                </select>
                              ) : (
                                <span
                                  className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                                    item.statusIsi === 'Terisi Baik'
                                      ? 'bg-emerald-100 text-emerald-700'
                                      : item.statusIsi === 'Hampir Habis'
                                        ? 'bg-amber-100 text-amber-700'
                                        : 'bg-red-100 text-red-700'
                                  }`}
                                >
                                  {item.statusIsi}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {item.lastCheckedAt || '-'}
                            </td>
                            <td className="py-3 px-2 text-slate-700 dark:text-slate-300">
                              {item.officerName || '-'}
                            </td>
                            <td className="py-3 pl-2 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRefillTarget(item);
                                      setRefillQty('5');
                                      setRefillOfficer(userName ?? '');
                                      setRefillNotes('');
                                    }}
                                    className="btn-ocean px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap"
                                  >
                                    Isi Ulang
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    aria-label={`Hapus ${item.code}`}
                                    disabled={busyId === item.id}
                                    onClick={() => handleDeleteItem(item.id)}
                                    className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* SUB-TAB 2: Pengisian Ulang History */}
              {subTab === 'refill' && (
                <div className="glass-raised rounded-2xl p-5 space-y-3 overflow-x-auto">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Riwayat Pengisian Ulang ({activeTabMeta.label})
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 pr-3 font-semibold">Tanggal &amp; Jam</th>
                        <th className="py-2.5 px-2 font-semibold">Lokasi / Area</th>
                        <th className="py-2.5 px-2 font-semibold">Produk &amp; Vendor</th>
                        <th className="py-2.5 px-2 font-semibold text-right">Jumlah Isi</th>
                        <th className="py-2.5 px-2 font-semibold">Petugas</th>
                        <th className="py-2.5 pl-2 font-semibold">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {refillLogs.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400">
                            Belum ada log pengisian ulang tercatat.
                          </td>
                        </tr>
                      ) : (
                        refillLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {log.refillDate} {log.refillTime}
                            </td>
                            <td className="py-2.5 px-2 font-semibold text-slate-900 dark:text-white">{log.area}</td>
                            <td className="py-2.5 px-2 text-slate-600 dark:text-slate-300">
                              {log.productType} · {log.vendor || '-'}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono font-bold text-[#00A859]">
                              +{log.qtyAdded} {log.unit}
                            </td>
                            <td className="py-2.5 px-2 text-slate-700 dark:text-slate-300">{log.officerName}</td>
                            <td className="py-2.5 pl-2 text-slate-500 dark:text-slate-400">{log.notes || '-'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* SUB-TAB 3: Stok & Pemakaian */}
              {subTab === 'stock' && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredItems.map((item) => {
                    const isBelowMin = item.stockQty <= item.minStock;
                    const ratio = item.minStock > 0 ? Math.min(100, Math.round((item.stockQty / (item.minStock * 3)) * 100)) : 100;
                    return (
                      <div key={item.id} className="glass-raised rounded-2xl p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white">{item.area}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.productType} · Vendor: {item.vendor || '-'}
                            </div>
                          </div>
                          <Package className={`w-4 h-4 shrink-0 ${isBelowMin ? 'text-red-500' : 'text-[#00A859]'}`} />
                        </div>
                        <div className="flex items-baseline justify-between">
                          <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                            {item.stockQty} <span className="text-xs font-normal text-slate-500">{item.stockUnit}</span>
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">Min: {item.minStock}</span>
                        </div>
                        <div className="h-2 rounded-full glass-sunken overflow-hidden">
                          <div
                            className={`h-full rounded-full ${isBelowMin ? 'bg-red-500' : 'bg-[#00A859]'}`}
                            style={{ width: `${ratio}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <FacilityTourHistoryPanel
        token={token}
        divisionFilter="Hygiene"
        userName={userName}
        title="Riwayat Penyelesaian Facility Tour — Hygiene"
      />

      {/* Modal: Tambah Pengecekan Hygiene */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 overflow-y-auto" role="dialog" aria-modal="true">
          <form
            onSubmit={handleCreateItem}
            className="w-full max-w-md rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 p-5 space-y-3 my-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Tambah Pengecekan · {activeTabMeta.label}
              </h3>
              <button type="button" onClick={() => setAddModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Lokasi / Area</label>
              <input
                type="text"
                required
                value={newArea ?? ''}
                onChange={(e) => setNewArea(e.target.value)}
                placeholder="Contoh: Toilet Poli Lantai 2"
                className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Jenis Produk</label>
                {categoryKey === 'sabun-sanitizer' ? (
                  <select
                    value={newProductType}
                    onChange={(e) => setNewProductType(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
                  >
                    <option value="Hand Soap Spray">Hand Soap Spray</option>
                    <option value="Hand Sanitizer">Hand Sanitizer</option>
                    <option value="Sanitizer SOS">Sanitizer SOS</option>
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={newProductType ?? ''}
                    onChange={(e) => setNewProductType(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Vendor</label>
                <input
                  type="text"
                  value={newVendor ?? ''}
                  onChange={(e) => setNewVendor(e.target.value)}
                  placeholder="Contoh: Hoffman"
                  className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Status Isi</label>
                <select
                  value={newStatusIsi}
                  onChange={(e) =>
                    setNewStatusIsi(e.target.value as 'Terisi Baik' | 'Hampir Habis' | 'Perlu Isi Ulang')
                  }
                  className="w-full px-2.5 py-2 rounded-xl glass-sunken text-xs"
                >
                  <option value="Terisi Baik">Terisi Baik</option>
                  <option value="Hampir Habis">Hampir Habis</option>
                  <option value="Perlu Isi Ulang">Perlu Isi Ulang</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Stok</label>
                <input
                  type="number"
                  min={0}
                  value={newStockQty ?? ''}
                  onChange={(e) => setNewStockQty(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl glass-sunken text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Min. Stok</label>
                <input
                  type="number"
                  min={0}
                  value={newMinStock ?? ''}
                  onChange={(e) => setNewMinStock(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl glass-sunken text-xs font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Petugas</label>
                <input
                  type="text"
                  value={newOfficer ?? ''}
                  onChange={(e) => setNewOfficer(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Satuan</label>
                <input
                  type="text"
                  value={newStockUnit ?? ''}
                  onChange={(e) => setNewStockUnit(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Catatan</label>
              <input
                type="text"
                value={newNotes ?? ''}
                onChange={(e) => setNewNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddModalOpen(false)} className="px-3.5 py-2 rounded-xl glass-raised text-xs font-semibold">
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId === 'create-hygiene'}
                className="btn-ocean px-4 py-2 rounded-xl text-xs font-semibold"
              >
                Simpan Pengecekan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Pengisian Ulang Cepat */}
      {refillTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleRefillSubmit}
            className="w-full max-w-sm rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#00A859]" />
                Isi Ulang · {refillTarget.code}
              </h3>
              <button type="button" onClick={() => setRefillTarget(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {refillTarget.area} · {refillTarget.productType} ({refillTarget.vendor})
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">Jumlah Pengisian ({refillTarget.stockUnit})</label>
              <input
                type="number"
                min={1}
                required
                value={refillQty ?? ''}
                onChange={(e) => setRefillQty(e.target.value)}
                className="w-full px-3 py-2 rounded-xl glass-sunken text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Petugas Pengisi</label>
              <input
                type="text"
                required
                value={refillOfficer ?? ''}
                onChange={(e) => setRefillOfficer(e.target.value)}
                className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Catatan</label>
              <input
                type="text"
                value={refillNotes ?? ''}
                onChange={(e) => setRefillNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl glass-sunken text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRefillTarget(null)} className="px-3.5 py-2 rounded-xl glass-raised text-xs font-semibold">
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId === refillTarget.id}
                className="btn-fresh px-4 py-2 rounded-xl text-xs font-semibold"
              >
                Konfirmasi Isi Ulang
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function HygieneTabBar({
  activeMenu,
  onSelectMenu,
}: {
  activeMenu: ErpMenuId;
  onSelectMenu: (menu: ErpMenuId) => void;
}) {
  return (
    <div className="glass-sunken p-1.5 rounded-2xl flex flex-wrap gap-1.5">
      {HYGIENE_TABS.map((tab) => {
        const isActive = activeMenu === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelectMenu(tab.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
              isActive
                ? 'glass-pill-active'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
