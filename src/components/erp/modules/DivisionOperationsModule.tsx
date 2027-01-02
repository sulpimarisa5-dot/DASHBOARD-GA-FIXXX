import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  History,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DivisionOpsRecord,
  ErpMenuId,
  ErpRoleCode,
  GaBudgetRecord,
  GaDivisionKey,
  GaLicenseRecord,
  RolePermissionEntry,
  DepartmentRecord,
  MasterItemRecord,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { diffDaysFromDate, formatIdr, hasGranularModulePermission } from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import type { ChecklistDivisionId } from '../../../utils/divisionChecklistTemplates';
import {
  resolvePatrolAreaByParam,
  type SecurityPatrolAreaDefinition,
} from '../../../utils/securityPatrolTemplates';
import type { SecurityPatrolSession } from '../../../types/erp';
import { DivisionChecklistWorkspace } from '../DivisionChecklistWorkspace';
import { FacilityTourHistoryPanel } from '../FacilityTourHistoryPanel';
import { MonthlyHygieneFormPanel } from '../MonthlyHygieneFormPanel';
import { OperationalChecklistPanel } from '../OperationalChecklistPanel';
import { SecurityPatrolChecklistPanel } from '../SecurityPatrolChecklistPanel';
import { SecurityPatrolFloorSelectView } from '../SecurityPatrolFloorSelectView';
import { CardsModule } from './CardsModule';

interface DivisionOperationsModuleProps {
  menuId: ErpMenuId;
  onSelectMenu: (menu: ErpMenuId) => void;
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  onOpenPdfSettings?: (defaultTitle?: string) => void;
  onChecklistChanged?: () => void | Promise<void>;
  departments?: DepartmentRecord[];
  masterItems?: MasterItemRecord[];
}

interface DivisionConfig {
  mode: 'ops' | 'perizinan' | 'budget';
  division?: GaDivisionKey;
  checklistDivision?: ChecklistDivisionId;
  checklistGroupId?: string;
  subModule: string;
  title: string;
  subtitle: string;
  tabs: Array<{ id: ErpMenuId; label: string }>;
}

const SECURITY_TABS: Array<{ id: ErpMenuId; label: string }> = [
  { id: 'div-security-patrol', label: 'Patroli Keamanan' },
  { id: 'div-security-visitor', label: 'Kartu Akses Penunggu Pasien RWI & Visitor' },
  { id: 'div-security-cctv', label: 'Monitoring CCTV' },
];

const MENU_CONFIG: Record<string, DivisionConfig> = {
  'div-security-patrol': {
    mode: 'ops',
    division: 'security',
    checklistDivision: 'security',
    checklistGroupId: 'sec-patroli',
    subModule: 'Patroli',
    title: 'Security — Patroli Keamanan',
    subtitle: 'Checklist patroli pos keamanan, pintu darurat, utilitas vital, APAR/Hydrant, dan perimeter gedung.',
    tabs: SECURITY_TABS,
  },
  'div-security-visitor': {
    mode: 'ops',
    division: 'security',
    checklistDivision: 'security',
    checklistGroupId: 'sec-visitor',
    subModule: 'Visitor',
    title: 'Security — Pengelolaan Kartu Akses Penunggu Pasien RWI & Visitor',
    subtitle: 'Verifikasi identitas tamu/vendor, buku tamu digital, Work Permit, jam besuk, dan check-out kartu akses.',
    tabs: SECURITY_TABS,
  },
  'div-security-pos': {
    mode: 'ops',
    division: 'security',
    checklistDivision: 'security',
    checklistGroupId: 'sec-pos',
    subModule: 'Monitoring Pos & Akses Operasional',
    title: 'Security — Monitoring Pos & Akses Operasional (Non-CCTV)',
    subtitle: 'Sterilisasi jalur ambulans, kesiapan personel pos, HT komunikasi, perlengkapan jaga, dan boom gate. (CCTV wewenang Unit IT).',
    tabs: SECURITY_TABS,
  },
  'div-cleaning-sweeping': {
    mode: 'ops',
    division: 'cleaning',
    checklistDivision: 'cleaning',
    subModule: 'Kebersihan & Sweeping',
    title: 'Cleaning Service — Checklist & Pelaporan Operasional',
    subtitle: 'Area klinis & publik, sanitasi toilet umum/pasien, pengelolaan limbah awal, dan kesiapan petugas.',
    tabs: [
      { id: 'div-cleaning-sweeping', label: 'Checklist & Pelaporan CS' },
      { id: 'div-hygiene-kulkas', label: 'Ceklist Pembersihan Kulkas' },
      { id: 'div-hygiene-sputum', label: 'Ceklist Pembersihan Wastafel Sputum' },
      { id: 'div-hygiene-dispenser', label: 'Ceklist Pembersihan Dispenser' },
      { id: 'inspection-daily', label: 'Inspeksi CS (Daily/Weekly/Monthly)' },
      { id: 'sla', label: 'SLA Cleaning Service' },
    ],
  },
  'div-hygiene-kulkas': {
    mode: 'ops',
    division: 'cleaning',
    subModule: 'Ceklist Pembersihan Kulkas',
    title: 'Cleaning Service — Ceklist Pembersihan Kulkas',
    subtitle: 'Kartu pembersihan bulanan kulkas unit/pantry lengkap dengan rekap 12 bulan, dokumentasi foto, dan paraf digital CS & HK.',
    tabs: [
      { id: 'div-cleaning-sweeping', label: 'Checklist & Pelaporan CS' },
      { id: 'div-hygiene-kulkas', label: 'Ceklist Pembersihan Kulkas' },
      { id: 'div-hygiene-sputum', label: 'Ceklist Pembersihan Wastafel Sputum' },
      { id: 'div-hygiene-dispenser', label: 'Ceklist Pembersihan Dispenser' },
      { id: 'inspection-daily', label: 'Inspeksi CS (Daily/Weekly/Monthly)' },
      { id: 'sla', label: 'SLA Cleaning Service' },
    ],
  },
  'div-hygiene-sputum': {
    mode: 'ops',
    division: 'cleaning',
    subModule: 'Ceklist Pembersihan Wastafel Sputum',
    title: 'Cleaning Service — Ceklist Pembersihan Wastafel Sputum',
    subtitle: 'Kartu pembersihan bulanan wastafel sputum lengkap dengan rekap 12 bulan, dokumentasi foto, dan paraf digital CS & HK.',
    tabs: [
      { id: 'div-cleaning-sweeping', label: 'Checklist & Pelaporan CS' },
      { id: 'div-hygiene-kulkas', label: 'Ceklist Pembersihan Kulkas' },
      { id: 'div-hygiene-sputum', label: 'Ceklist Pembersihan Wastafel Sputum' },
      { id: 'div-hygiene-dispenser', label: 'Ceklist Pembersihan Dispenser' },
      { id: 'inspection-daily', label: 'Inspeksi CS (Daily/Weekly/Monthly)' },
      { id: 'sla', label: 'SLA Cleaning Service' },
    ],
  },
  'div-hygiene-dispenser': {
    mode: 'ops',
    division: 'cleaning',
    subModule: 'Ceklist Pembersihan Dispenser',
    title: 'Cleaning Service — Ceklist Pembersihan Dispenser',
    subtitle: 'Kartu pembersihan bulanan dispenser air lengkap dengan rekap 12 bulan, dokumentasi foto, dan paraf digital CS & HK.',
    tabs: [
      { id: 'div-cleaning-sweeping', label: 'Checklist & Pelaporan CS' },
      { id: 'div-hygiene-kulkas', label: 'Ceklist Pembersihan Kulkas' },
      { id: 'div-hygiene-sputum', label: 'Ceklist Pembersihan Wastafel Sputum' },
      { id: 'div-hygiene-dispenser', label: 'Ceklist Pembersihan Dispenser' },
      { id: 'inspection-daily', label: 'Inspeksi CS (Daily/Weekly/Monthly)' },
      { id: 'sla', label: 'SLA Cleaning Service' },
    ],
  },
  'div-driver-ambulance': {
    mode: 'ops',
    division: 'driver',
    subModule: 'SLA Ambulance',
    title: 'Driver & Transport — SLA Ambulance',
    subtitle: 'Pemantauan kecepatan respon dispatch darurat ambulans Mayapada Hospital Kuningan.',
    tabs: [],
  },
  'div-hygiene-b3': {
    mode: 'ops',
    division: 'hygiene',
    subModule: 'Limbah B3 & Medis',
    title: 'Hygiene — Limbah B3 & Medis',
    subtitle: 'Manifest penimbangan limbah infeksius, benda tajam, dan pengangkutan transporter resmi.',
    tabs: [
      { id: 'div-hygiene-b3', label: 'Limbah B3 & Medis' },
      { id: 'div-hygiene-pest', label: 'Pest Control & Uji Lab' },
      { id: 'div-hygiene-audit', label: 'Audit Hygiene RS' },
    ],
  },
  'div-hygiene-pest': {
    mode: 'ops',
    division: 'hygiene',
    subModule: 'Pest Control & Uji Lab',
    title: 'Hygiene — Pest Control & Uji Lab',
    subtitle: 'Pemantauan pengendalian hama, uji swab permukaan, dan kualitas udara ruangan.',
    tabs: [
      { id: 'div-hygiene-b3', label: 'Limbah B3 & Medis' },
      { id: 'div-hygiene-pest', label: 'Pest Control & Uji Lab' },
      { id: 'div-hygiene-audit', label: 'Audit Hygiene RS' },
    ],
  },
  'div-hygiene-audit': {
    mode: 'ops',
    division: 'hygiene',
    subModule: 'Audit Hygiene RS',
    title: 'Hygiene — Audit Hygiene RS',
    subtitle: 'Inspeksi berkala dapur gizi, air bersih, dan fasilitas sanitasi lingkungan RS.',
    tabs: [
      { id: 'div-hygiene-b3', label: 'Limbah B3 & Medis' },
      { id: 'div-hygiene-pest', label: 'Pest Control & Uji Lab' },
      { id: 'div-hygiene-audit', label: 'Audit Hygiene RS' },
    ],
  },
  'div-perizinan-track': {
    mode: 'perizinan',
    subModule: 'Perizinan Outsource',
    title: 'Perizinan — Perizinan Outsource',
    subtitle: 'Database dan pemantauan masa berlaku izin operasional vendor outsource, K3, listrik, B3, dan fasilitas RS.',
    tabs: [],
  },
  'div-perizinan-alarm': {
    mode: 'perizinan',
    subModule: 'Perizinan Tenant',
    title: 'Perizinan — Perizinan Tenant',
    subtitle: 'Database dan pemantauan izin operasional, kontrak, serta masa berlaku perizinan tenant Mayapada Hospital Kuningan.',
    tabs: [],
  },
  'div-perizinan-sla': {
    mode: 'perizinan',
    subModule: 'Perizinan Outsource',
    title: 'Perizinan — Perizinan Outsource',
    subtitle: 'Pelacakan target hari pengurusan perpanjangan dokumen perizinan outsource di instansi terkait.',
    tabs: [],
  },
  'div-budget-mon': {
    mode: 'budget',
    subModule: 'Alokasi vs Realisasi',
    title: 'Budget — Alokasi vs Realisasi',
    subtitle: 'Transparansi penyerapan anggaran operasional General Affairs per divisi.',
    tabs: [
      { id: 'div-budget-mon', label: 'Alokasi vs Realisasi' },
      { id: 'div-budget-rab', label: 'Pengajuan RAB Perbaikan' },
      { id: 'div-budget-verif', label: 'Verifikasi Mingguan/Bulan' },
    ],
  },
  'div-budget-rab': {
    mode: 'budget',
    subModule: 'Pengajuan RAB Perbaikan',
    title: 'Budget — Pengajuan RAB Perbaikan',
    subtitle: 'Pengajuan Rencana Anggaran Biaya perbaikan dan pengadaan sarana rumah sakit.',
    tabs: [
      { id: 'div-budget-mon', label: 'Alokasi vs Realisasi' },
      { id: 'div-budget-rab', label: 'Pengajuan RAB Perbaikan' },
      { id: 'div-budget-verif', label: 'Verifikasi Mingguan/Bulan' },
    ],
  },
  'div-budget-verif': {
    mode: 'budget',
    subModule: 'Verifikasi Mingguan/Bulan',
    title: 'Budget — Verifikasi Mingguan/Bulan',
    subtitle: 'Persetujuan pimpinan divisi terhadap pengajuan RAB dan klaim realisasi anggaran.',
    tabs: [
      { id: 'div-budget-mon', label: 'Alokasi vs Realisasi' },
      { id: 'div-budget-rab', label: 'Pengajuan RAB Perbaikan' },
      { id: 'div-budget-verif', label: 'Verifikasi Mingguan/Bulan' },
    ],
  },
};

export function DivisionOperationsModule({
  menuId,
  onSelectMenu,
  token,
  roleCode,
  permissions,
  userName,
  onOpenPdfSettings,
  onChecklistChanged,
  departments = [],
  masterItems = [],
}: DivisionOperationsModuleProps) {
  const cfg = MENU_CONFIG[menuId] ?? MENU_CONFIG['div-security-patrol'];
  const hasRichChecklist = Boolean(cfg.checklistDivision);

  const [viewMode, setViewMode] = useState<'checklist' | 'logs'>('checklist');
  const [kartuAksesSection, setKartuAksesSection] = useState<'registrasi' | 'audit'>('registrasi');
  const [visitorCardTab, setVisitorCardTab] = useState<'akses' | 'visitor'>('akses');
  const [selectedPatrolFloor, setSelectedPatrolFloor] = useState<{
    areaId: string;
    floorCode: string;
    initialSession?: SecurityPatrolSession;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const areaParam =
      params.get('patrolArea') || params.get('floorCode') || params.get('areaId') || params.get('floor');
    const resolved = resolvePatrolAreaByParam(areaParam);
    if (!resolved) return null;
    const sessParam = (params.get('session') || '').toUpperCase();
    const validSess: SecurityPatrolSession | undefined =
      sessParam === 'P1' || sessParam === 'P2' || sessParam === 'M1' || sessParam === 'M2'
        ? sessParam
        : undefined;
    return { areaId: resolved.id, floorCode: resolved.qrCode, initialSession: validSess };
  });

  const handleSelectPatrolFloor = useCallback(
    (area: SecurityPatrolAreaDefinition, initialSession?: SecurityPatrolSession) => {
      setSelectedPatrolFloor({ areaId: area.id, floorCode: area.qrCode, initialSession });
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.set('patrolArea', area.id);
        url.searchParams.set('floorCode', area.qrCode);
        if (initialSession) url.searchParams.set('session', initialSession);
        window.history.replaceState({}, '', url.toString());
      }
    },
    [],
  );

  const handleResetPatrolFloor = useCallback(() => {
    setSelectedPatrolFloor(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('patrolArea');
      url.searchParams.delete('floorCode');
      url.searchParams.delete('areaId');
      url.searchParams.delete('floor');
      url.searchParams.delete('session');
      if (url.searchParams.get('qrChecklist') === 'patroli-keamanan') {
        url.searchParams.delete('qrChecklist');
      }
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const checklistDivisionScope =
    cfg.mode === 'perizinan'
      ? 'Perizinan'
      : cfg.mode === 'budget'
      ? 'Budget'
      : cfg.division === 'security'
      ? 'Security'
      : cfg.division === 'cleaning'
      ? 'Cleaning Service'
      : cfg.division === 'linen'
      ? 'Linen & Laundry'
      : cfg.division === 'driver'
      ? 'Driver & Transport'
      : 'Hygiene';

  const [opsRecords, setOpsRecords] = useState<DivisionOpsRecord[]>([]);
  const [licenses, setLicenses] = useState<GaLicenseRecord[]>([]);
  const [budgets, setBudgets] = useState<GaBudgetRecord[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const todayStr = new Date().toISOString().slice(0, 10);

  // Ops form state
  const [opsDate, setOpsDate] = useState(todayStr);
  const [opsShift, setOpsShift] = useState('Pagi');
  const [opsArea, setOpsArea] = useState('');
  const [opsTitle, setOpsTitle] = useState('');
  const [opsMetric, setOpsMetric] = useState('');
  const [opsPic, setOpsPic] = useState(userName ?? '');
  const [opsStatus, setOpsStatus] = useState<DivisionOpsRecord['status']>('Normal');
  const [opsNotes, setOpsNotes] = useState('');

  // License form state
  const [licName, setLicName] = useState('');
  const [licIssuer, setLicIssuer] = useState('');
  const [licCategory, setLicCategory] = useState('K3 & Utilitas');
  const [licIssueDate, setLicIssueDate] = useState('2026-01-01');
  const [licExpiryDate, setLicExpiryDate] = useState('2027-01-15');
  const [licPic, setLicPic] = useState(userName ?? '');
  const [licSlaDays, setLicSlaDays] = useState(30);
  const [licNotes, setLicNotes] = useState('');

  // Budget form state
  const [bdgDiv, setBdgDiv] = useState('Security');
  const [bdgPeriod, setBdgPeriod] = useState('2026-12');
  const [bdgCat, setBdgCat] = useState<GaBudgetRecord['category']>('Pengajuan RAB Perbaikan');
  const [bdgTitle, setBdgTitle] = useState('');
  const [bdgAllocated, setBdgAllocated] = useState('');
  const [bdgRealized, setBdgRealized] = useState('0');
  const [bdgNotes, setBdgNotes] = useState('');

  const permModule =
    cfg.mode === 'perizinan'
      ? 'perizinan'
      : cfg.mode === 'budget'
        ? 'budget'
        : cfg.division === 'driver'
          ? 'fleet'
          : cfg.division ?? 'division-ops';
  const permFallback = cfg.mode === 'ops' ? 'division-ops' : undefined;
  const canCreate = hasGranularModulePermission(roleCode, permissions, permModule, 'create', permFallback);
  const canEdit = hasGranularModulePermission(roleCode, permissions, permModule, 'edit', permFallback);
  const canDelete = hasGranularModulePermission(roleCode, permissions, permModule, 'delete', permFallback);
  const canApprove = hasGranularModulePermission(roleCode, permissions, permModule, 'approve', permFallback);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (cfg.mode === 'ops') {
        const res = await erpApi.getDivisionOps(token, cfg.division, cfg.subModule);
        setOpsRecords(res.records);
      } else if (cfg.mode === 'perizinan') {
        const res = await erpApi.getLicenses(token);
        setLicenses(res.records);
      } else {
        const res = await erpApi.getBudgets(token);
        setBudgets(res.records);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data modul.');
    } finally {
      setLoading(false);
    }
  }, [token, cfg.mode, cfg.division, cfg.subModule]);

  useEffect(() => {
    setFormOpen(false);
    setSearch('');
    setViewMode(cfg.checklistDivision ? 'checklist' : 'logs');
    if (menuId === 'div-perizinan-alarm') {
      setLicCategory('Perizinan Tenant');
    } else if (menuId === 'div-perizinan-track' || menuId === 'div-perizinan-sla') {
      setLicCategory('Perizinan Outsource');
    }
    loadData();
  }, [loadData, menuId, cfg.checklistDivision]);

  useEffect(() => {
    const onRemote = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (source === 'firestore-remote' || source === 'broadcast-remote' || source === 'storage-remote') {
        void loadData();
      }
    };
    window.addEventListener('mhkn-ga-data-mutated', onRemote);
    return () => window.removeEventListener('mhkn-ga-data-mutated', onRemote);
  }, [loadData]);

  const filteredOps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return opsRecords;
    return opsRecords.filter(
      (r) =>
        r.recordCode.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.area.toLowerCase().includes(q) ||
        r.pic.toLowerCase().includes(q),
    );
  }, [opsRecords, search]);

  const scopedLicenses = useMemo(() => {
    if (menuId === 'div-perizinan-alarm') {
      return licenses.filter((l) => (l.category || '').toLowerCase().includes('tenant'));
    }
    if (menuId === 'div-perizinan-track' || menuId === 'div-perizinan-sla') {
      return licenses.filter((l) => !(l.category || '').toLowerCase().includes('tenant'));
    }
    return licenses;
  }, [licenses, menuId]);

  const filteredLicenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return scopedLicenses;
    return scopedLicenses.filter(
      (l) =>
        l.licenseCode.toLowerCase().includes(q) ||
        l.licenseName.toLowerCase().includes(q) ||
        l.issuer.toLowerCase().includes(q),
    );
  }, [scopedLicenses, search]);

  const filteredBudgets = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = budgets;
    if (menuId === 'div-budget-rab') {
      list = budgets.filter((b) => b.category !== 'Alokasi Rutin');
    } else if (menuId === 'div-budget-verif') {
      list = budgets.filter((b) => b.verificationStatus === 'Menunggu Verifikasi' || b.verificationStatus === 'Disetujui');
    }
    if (!q) return list;
    return list.filter(
      (b) =>
        b.budgetCode.toLowerCase().includes(q) ||
        b.divisionName.toLowerCase().includes(q) ||
        b.title.toLowerCase().includes(q),
    );
  }, [budgets, search, menuId]);

  const handleCreateOps = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await erpApi.createDivisionOps(token, {
        division: cfg.division,
        subModule: cfg.subModule,
        recordDate: opsDate,
        shift: opsShift,
        area: opsArea,
        title: opsTitle,
        pic: opsPic,
        metricValue: opsMetric || '-',
        status: opsStatus,
        notes: opsNotes,
      });
      setFormOpen(false);
      setOpsArea('');
      setOpsTitle('');
      setOpsMetric('');
      setOpsNotes('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan data.');
    }
  };

  const handleCreateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await erpApi.createLicense(token, {
        licenseName: licName,
        issuer: licIssuer,
        category: licCategory,
        issueDate: licIssueDate,
        expiryDate: licExpiryDate,
        pic: licPic,
        renewalStatus: 'Aktif',
        slaDays: Number(licSlaDays) || 30,
        notes: licNotes,
      });
      setFormOpen(false);
      setLicName('');
      setLicIssuer('');
      setLicNotes('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan dokumen perizinan.');
    }
  };

  const handleCreateBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await erpApi.createBudget(token, {
        divisionName: bdgDiv,
        period: bdgPeriod,
        category: bdgCat,
        title: bdgTitle,
        allocatedAmount: Number(bdgAllocated) || 0,
        realizedAmount: Number(bdgRealized) || 0,
        requester: userName,
        notes: bdgNotes,
      });
      setFormOpen(false);
      setBdgTitle('');
      setBdgAllocated('');
      setBdgRealized('0');
      setBdgNotes('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengajukan anggaran.');
    }
  };

  const totalAllocated = budgets.reduce((a, b) => a + b.allocatedAmount, 0);
  const totalRealized = budgets.reduce((a, b) => a + b.realizedAmount, 0);
  const absorptionPct = totalAllocated > 0 ? Math.round((totalRealized / totalAllocated) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* Sub-module Tabs + Checklist/Logs Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {cfg.tabs.length > 0 ? (
          <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-full">
            {cfg.tabs.map((tab) => {
              const active = tab.id === menuId;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (tab.id === 'div-security-patrol' && menuId === 'div-security-patrol') {
                      handleResetPatrolFloor();
                    }
                    onSelectMenu(tab.id);
                  }}
                  className={`px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    active
                      ? 'glass-pill-active text-white'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/60 dark:hover:bg-white/10'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        ) : (
          <div />
        )}

        {hasRichChecklist && menuId !== 'div-security-visitor' && menuId !== 'div-security-patrol' && (
          <div className="inline-flex items-center gap-1.5 glass-sunken p-1.5 rounded-full">
            <button
              type="button"
              onClick={() => setViewMode('checklist')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'checklist'
                  ? 'glass-pill-active text-white'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-white/60'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Checklist Operasional</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('logs')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'logs'
                  ? 'glass-pill-active text-white'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-white/60'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Log Aktivitas ({opsRecords.length})</span>
            </button>
          </div>
        )}
      </div>

      {menuId === 'div-security-visitor' && (
        <div className="flex flex-col items-start gap-3">
          <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-full">
            <button type="button" onClick={() => setVisitorCardTab('akses')} className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer ${visitorCardTab === 'akses' ? 'glass-pill-active text-white' : 'text-slate-700 dark:text-slate-200'}`}>Kartu Akses</button>
            <button type="button" onClick={() => setVisitorCardTab('visitor')} className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer ${visitorCardTab === 'visitor' ? 'glass-pill-active text-white' : 'text-slate-700 dark:text-slate-200'}`}>Kartu Visitor</button>
          </div>
          <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-full">
            <button type="button" onClick={() => setKartuAksesSection('registrasi')} className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer ${kartuAksesSection === 'registrasi' ? 'glass-pill-active text-white' : 'text-slate-700 dark:text-slate-200'}`}>{visitorCardTab === 'visitor' ? 'Registrasi Kartu Visitor' : 'Registrasi Kartu Akses'}</button>
            <button type="button" onClick={() => setKartuAksesSection('audit')} className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer ${kartuAksesSection === 'audit' ? 'glass-pill-active text-white' : 'text-slate-700 dark:text-slate-200'}`}>{visitorCardTab === 'visitor' ? 'Audit Kartu Visitor' : 'Audit Kartu Akses'}</button>
          </div>
        </div>
      )}

      {/* Rich Operational Checklist Workspace / Activity Logs with Smooth Framer Motion Transition */}
      <AnimatePresence mode="wait">
        <motion.div
          key={`${menuId}-${viewMode}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-4"
        >
      {menuId === 'div-security-patrol' ? (
        selectedPatrolFloor ? (
          <SecurityPatrolChecklistPanel
            token={token}
            userName={userName}
            onSaved={onChecklistChanged}
            lockedAreaId={selectedPatrolFloor.areaId}
            lockedFloorCode={selectedPatrolFloor.floorCode}
            initialSession={selectedPatrolFloor.initialSession}
            onBackToFloors={handleResetPatrolFloor}
          />
        ) : (
          <SecurityPatrolFloorSelectView
            token={token}
            onSelectFloor={handleSelectPatrolFloor}
            onResetPatrolMenu={handleResetPatrolFloor}
          />
        )
      ) : menuId === 'div-security-visitor' ? (
        <CardsModule kind="access" variant={visitorCardTab} section={kartuAksesSection} token={token} roleCode={roleCode} permissions={permissions} userName={userName} departments={departments} masterItems={masterItems} onChecklistChanged={onChecklistChanged} />
      ) : menuId === 'div-hygiene-kulkas' ||
      menuId === 'div-hygiene-sputum' ||
      menuId === 'div-hygiene-dispenser' ? (
        <MonthlyHygieneFormPanel
          key={menuId}
          token={token}
          userName={userName}
          formType={
            menuId === 'div-hygiene-kulkas'
              ? 'kulkas'
              : menuId === 'div-hygiene-sputum'
                ? 'wastafel-sputum'
                : 'dispenser'
          }
          canDelete={canDelete}
        />
      ) : hasRichChecklist && cfg.checklistDivision && viewMode === 'checklist' ? (
        <DivisionChecklistWorkspace
          divisionId={cfg.checklistDivision}
          activeGroupId={cfg.checklistGroupId}
          userName={userName}
          onOpenPdfSettings={onOpenPdfSettings ?? (() => {})}
          onSaved={onChecklistChanged}
        />
      ) : (
        <>
          {/* Header */}
          <div className="liquid-glass rounded-[30px] p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-extrabold text-[#0B2C5F] dark:text-white">{cfg.title}</h1>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{cfg.subtitle}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (cfg.mode === 'ops') {
                    exportRowsToExcel(
                      `divisi-${cfg.division}`,
                      cfg.title,
                      ['Kode', 'Tanggal', 'Shift', 'Area', 'Aktivitas', 'Metrik', 'PIC', 'Status'],
                      filteredOps.map((r) => ({
                        Kode: r.recordCode,
                        Tanggal: r.recordDate,
                        Shift: r.shift,
                        Area: r.area,
                        Aktivitas: r.title,
                        Metrik: r.metricValue,
                        PIC: r.pic,
                        Status: r.status,
                      })),
                    );
                  } else if (cfg.mode === 'perizinan') {
                    exportRowsToExcel(
                      'perizinan-ga',
                      cfg.title,
                      ['Kode', 'Nama Izin', 'Instansi', 'Kategori', 'Berlaku s/d', 'Sisa Hari', 'Status'],
                      filteredLicenses.map((l) => ({
                        Kode: l.licenseCode,
                        'Nama Izin': l.licenseName,
                        Instansi: l.issuer,
                        Kategori: l.category,
                        'Berlaku s/d': l.expiryDate,
                        'Sisa Hari': diffDaysFromDate(l.expiryDate),
                        Status: l.renewalStatus,
                      })),
                    );
                  } else {
                    exportRowsToExcel(
                      'budget-ga',
                      cfg.title,
                      ['Kode', 'Bagian', 'Periode', 'Kategori', 'Uraian', 'Alokasi', 'Realisasi', 'Status'],
                      filteredBudgets.map((b) => ({
                        Kode: b.budgetCode,
                        Bagian: b.divisionName,
                        Periode: b.period,
                        Kategori: b.category,
                        Uraian: b.title,
                        Alokasi: b.allocatedAmount,
                        Realisasi: b.realizedAmount,
                        Status: b.verificationStatus,
                      })),
                    );
                  }
                }}
                className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#00A859]" />
                <span>Export Excel</span>
              </button>

              {canCreate && (
                <button
                  type="button"
                  onClick={() => setFormOpen((v) => !v)}
                  className="btn-ocean inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {cfg.mode === 'perizinan'
                      ? 'Tambah Perizinan'
                      : cfg.mode === 'budget'
                      ? 'Ajukan RAB / Anggaran'
                      : 'Catat Aktivitas'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3.5 rounded-full bg-rose-500/15 border border-rose-300 text-xs font-semibold text-rose-700 dark:text-rose-200 px-5">
              {error}
            </div>
          )}

          {/* Summary KPI strip */}
          {cfg.mode === 'perizinan' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="liquid-glass rounded-[28px] p-5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Dokumen {cfg.subModule}</div>
                <div className="text-2xl font-extrabold font-mono text-[#0B2C5F] dark:text-white mt-1">
                  {scopedLicenses.length}
                </div>
              </div>
              <div className="liquid-glass rounded-[28px] p-5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Alarm H-90 / Perlu Perpanjangan</div>
                <div className="text-2xl font-extrabold font-mono text-amber-600 mt-1">
                  {scopedLicenses.filter((l) => diffDaysFromDate(l.expiryDate) <= 90).length}
                </div>
              </div>
              <div className="liquid-glass rounded-[28px] p-5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Kritis (≤ 30 Hari / Kadaluarsa)</div>
                <div className="text-2xl font-extrabold font-mono text-rose-600 mt-1">
                  {scopedLicenses.filter((l) => diffDaysFromDate(l.expiryDate) <= 30).length}
                </div>
              </div>
            </div>
          )}

          {cfg.mode === 'budget' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="liquid-glass rounded-[28px] p-5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Alokasi Anggaran</div>
                <div className="text-xl font-extrabold font-mono text-[#0B2C5F] dark:text-white mt-1">
                  {formatIdr(totalAllocated)}
                </div>
              </div>
              <div className="liquid-glass rounded-[28px] p-5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Realisasi Penyerapan ({absorptionPct}%)</div>
                <div className="text-xl font-extrabold font-mono text-[#0077B6] mt-1">
                  {formatIdr(totalRealized)}
                </div>
              </div>
              <div className="liquid-glass rounded-[28px] p-5">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Sisa Anggaran Tersedia</div>
                <div className="text-xl font-extrabold font-mono text-[#00A859] mt-1">
                  {formatIdr(Math.max(0, totalAllocated - totalRealized))}
                </div>
              </div>
            </div>
          )}

          {/* Create Forms */}
          {formOpen && cfg.mode === 'ops' && (
            <form
              onSubmit={handleCreateOps}
              className="liquid-glass rounded-[30px] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
            >
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Tanggal</label>
                <MayapadaDatePicker required value={opsDate} onChange={(val) => setOpsDate(val)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Shift</label>
                <select value={opsShift} onChange={(e) => setOpsShift(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs">
                  <option value="Pagi">Pagi</option>
                  <option value="Siang">Siang</option>
                  <option value="Malam">Malam</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Area / Lokasi</label>
                <input type="text" required value={opsArea} onChange={(e) => setOpsArea(e.target.value)} placeholder="Contoh: Pos 02 / Ruang Linen" className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Hasil / Metrik</label>
                <input type="text" value={opsMetric} onChange={(e) => setOpsMetric(e.target.value)} placeholder="Contoh: 120 Kg / Aman" className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold mb-1.5 pl-2">Judul Aktivitas / Temuan</label>
                <input type="text" required value={opsTitle} onChange={(e) => setOpsTitle(e.target.value)} placeholder={`Catatan ${cfg.subModule}...`} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">PIC / Petugas</label>
                <input type="text" value={opsPic} onChange={(e) => setOpsPic(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Status</label>
                <select value={opsStatus} onChange={(e) => setOpsStatus(e.target.value as DivisionOpsRecord['status'])} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs">
                  <option value="Normal">Normal</option>
                  <option value="Perlu Tindak Lanjut">Perlu Tindak Lanjut</option>
                  <option value="Urgent">Urgent</option>
                  <option value="Selesai">Selesai</option>
                </select>
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-xs font-bold mb-1.5 pl-2">Keterangan</label>
                <input type="text" value={opsNotes} onChange={(e) => setOpsNotes(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div className="flex items-end gap-2">
                <button type="submit" className="btn-ocean flex-1 py-2.5 px-4 rounded-full text-xs font-bold cursor-pointer">Simpan</button>
                <button type="button" onClick={() => setFormOpen(false)} className="btn-liquid-glass py-2.5 px-4 rounded-full text-xs font-semibold cursor-pointer">Batal</button>
              </div>
            </form>
          )}

          {formOpen && cfg.mode === 'perizinan' && (
            <form
              onSubmit={handleCreateLicense}
              className="liquid-glass rounded-[30px] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
            >
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold mb-1.5 pl-2">Nama Dokumen Perizinan</label>
                <input type="text" required value={licName} onChange={(e) => setLicName(e.target.value)} placeholder="Contoh: Izin Operasional Lift & Eskalator" className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Instansi Penerbit</label>
                <input type="text" required value={licIssuer} onChange={(e) => setLicIssuer(e.target.value)} placeholder="Disnaker / DLH / DPMPTSP" className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Kategori</label>
                <input type="text" value={licCategory} onChange={(e) => setLicCategory(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Tanggal Terbit</label>
                <MayapadaDatePicker value={licIssueDate} onChange={(val) => setLicIssueDate(val)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Berlaku Sampai</label>
                <MayapadaDatePicker required value={licExpiryDate} onChange={(val) => setLicExpiryDate(val)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Target SLA Pengurusan (Hari)</label>
                <input type="number" min={1} value={licSlaDays} onChange={(e) => setLicSlaDays(Number(e.target.value))} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">PIC</label>
                <input type="text" value={licPic} onChange={(e) => setLicPic(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-xs font-bold mb-1.5 pl-2">Catatan</label>
                <input type="text" value={licNotes} onChange={(e) => setLicNotes(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div className="flex items-end gap-2">
                <button type="submit" className="btn-ocean flex-1 py-2.5 px-4 rounded-full text-xs font-bold cursor-pointer">Simpan Izin</button>
                <button type="button" onClick={() => setFormOpen(false)} className="btn-liquid-glass py-2.5 px-4 rounded-full text-xs font-semibold cursor-pointer">Batal</button>
              </div>
            </form>
          )}

          {formOpen && cfg.mode === 'budget' && (
            <form
              onSubmit={handleCreateBudget}
              className="liquid-glass rounded-[30px] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
            >
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Bagian / Divisi GA</label>
                <input type="text" required value={bdgDiv} onChange={(e) => setBdgDiv(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Periode</label>
                <input type="text" required value={bdgPeriod} onChange={(e) => setBdgPeriod(e.target.value)} placeholder="2026-12 / 2026-Q4" className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Kategori</label>
                <select value={bdgCat} onChange={(e) => setBdgCat(e.target.value as GaBudgetRecord['category'])} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs">
                  <option value="Alokasi Rutin">Alokasi Rutin</option>
                  <option value="Pengajuan RAB Perbaikan">Pengajuan RAB Perbaikan</option>
                  <option value="Pengadaan Sarana">Pengadaan Sarana</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Nominal Alokasi / RAB (Rp)</label>
                <input type="number" min={0} required value={bdgAllocated} onChange={(e) => setBdgAllocated(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold mb-1.5 pl-2">Uraian Pengajuan / Anggaran</label>
                <input type="text" required value={bdgTitle} onChange={(e) => setBdgTitle(e.target.value)} placeholder="Uraian pekerjaan atau pengadaan..." className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Realisasi Awal (Rp)</label>
                <input type="number" min={0} value={bdgRealized} onChange={(e) => setBdgRealized(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1.5 pl-2">Catatan</label>
                <input type="text" value={bdgNotes} onChange={(e) => setBdgNotes(e.target.value)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs" />
              </div>
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
                <button type="button" onClick={() => setFormOpen(false)} className="btn-liquid-glass py-2.5 px-4 rounded-full text-xs font-semibold cursor-pointer">Batal</button>
                <button type="submit" className="btn-ocean py-2.5 px-5 rounded-full text-xs font-bold cursor-pointer">Simpan Pengajuan</button>
              </div>
            </form>
          )}

          {/* Search bar */}
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode, nama, area, atau PIC..."
              className="liquid-input w-full pl-10 pr-4 py-2.5 rounded-full text-xs"
            />
          </div>

          {/* Data Tables */}
          <div className="liquid-glass rounded-[30px] overflow-hidden">
            <div className="overflow-x-auto">
              {loading ? (
                <div className="p-8 text-center text-xs text-slate-500">Memuat data operasional...</div>
              ) : cfg.mode === 'ops' ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-white/45 dark:bg-slate-900/55 border-b border-white/60 dark:border-white/10">
                    <tr>
                      <th className="px-4 py-3.5 font-bold">Kode &amp; Tanggal</th>
                      <th className="px-4 py-3.5 font-bold">Area &amp; Shift</th>
                      <th className="px-4 py-3.5 font-bold">Aktivitas / Temuan</th>
                      <th className="px-4 py-3.5 font-bold">Metrik</th>
                      <th className="px-4 py-3.5 font-bold">PIC</th>
                      <th className="px-4 py-3.5 font-bold">Status</th>
                      <th className="px-4 py-3.5 font-bold text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/45 dark:divide-white/10">
                    {filteredOps.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          Belum ada catatan untuk {cfg.subModule}. Klik &ldquo;Catat Aktivitas&rdquo; untuk menambahkan.
                        </td>
                      </tr>
                    ) : (
                      filteredOps.map((r) => (
                        <tr key={r.id} className="hover:bg-white/35 dark:hover:bg-white/5 transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-mono font-bold text-[#0077B6] dark:text-sky-400">{r.recordCode}</div>
                            <div className="text-[11px] font-mono text-slate-500">{r.recordDate}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{r.area}</div>
                            <div className="text-[11px] text-slate-500">Shift {r.shift}</div>
                          </td>
                          <td className="px-4 py-3 max-w-xs">
                            <div className="font-semibold text-slate-800 dark:text-slate-100">{r.title}</div>
                            {r.notes && <div className="text-[11px] text-slate-500 truncate">{r.notes}</div>}
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold">{r.metricValue}</td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{r.pic}</td>
                          <td className="px-4 py-3">
                            {canEdit ? (
                              <select
                                value={r.status ?? 'Normal'}
                                onChange={async (e) => {
                                  await erpApi.updateDivisionOps(token, r.id, { status: e.target.value });
                                  await loadData();
                                }}
                                className="liquid-input px-3 py-1.5 rounded-full text-[11px] font-bold"
                              >
                                <option value="Normal">Normal</option>
                                <option value="Perlu Tindak Lanjut">Perlu Tindak Lanjut</option>
                                <option value="Urgent">Urgent</option>
                                <option value="Selesai">Selesai</option>
                              </select>
                            ) : (
                              <span className="px-3 py-1 rounded-full bg-white/60 text-[11px] font-bold">{r.status}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {canDelete && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await erpApi.deleteDivisionOps(token, r.id);
                                  await loadData();
                                }}
                                className="p-2 rounded-full text-rose-600 hover:bg-rose-500/15 cursor-pointer"
                                title="Hapus"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              ) : cfg.mode === 'perizinan' ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-white/45 dark:bg-slate-900/55 border-b border-white/60 dark:border-white/10">
                    <tr>
                      <th className="px-4 py-3.5 font-bold">Kode &amp; Kategori</th>
                      <th className="px-4 py-3.5 font-bold">Nama Izin &amp; Instansi</th>
                      <th className="px-4 py-3.5 font-bold">Berlaku s/d</th>
                      <th className="px-4 py-3.5 font-bold">Sisa Hari / Alarm</th>
                      <th className="px-4 py-3.5 font-bold">SLA &amp; PIC</th>
                      <th className="px-4 py-3.5 font-bold">Status</th>
                      <th className="px-4 py-3.5 font-bold text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/45 dark:divide-white/10">
                    {filteredLicenses.map((l) => {
                      const daysLeft = diffDaysFromDate(l.expiryDate);
                      return (
                        <tr key={l.id} className="hover:bg-white/35 dark:hover:bg-white/5 transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-mono font-bold text-[#0077B6] dark:text-sky-400">{l.licenseCode}</div>
                            <div className="text-[11px] text-slate-500">{l.category}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{l.licenseName}</div>
                            <div className="text-[11px] text-slate-500">{l.issuer}</div>
                          </td>
                          <td className="px-4 py-3 font-mono">{l.expiryDate}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 px-3 py-1 rounded-full font-mono font-bold text-[11px] ${
                                daysLeft <= 30
                                  ? 'bg-rose-500/15 text-rose-700'
                                  : daysLeft <= 90
                                  ? 'bg-amber-500/15 text-amber-700'
                                  : 'bg-emerald-500/15 text-emerald-700'
                              }`}
                            >
                              {daysLeft <= 30 && <AlertTriangle className="w-3.5 h-3.5" />}
                              {daysLeft} hari
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-mono text-[11px]">Target SLA: {l.slaDays} hari</div>
                            <div className="text-[11px] text-slate-500">{l.pic}</div>
                          </td>
                          <td className="px-4 py-3">
                            {canEdit ? (
                              <select
                                value={l.renewalStatus ?? 'Aktif'}
                                onChange={async (e) => {
                                  await erpApi.updateLicense(token, l.id, { renewalStatus: e.target.value });
                                  await loadData();
                                }}
                                className="liquid-input px-3 py-1.5 rounded-full text-[11px] font-bold"
                              >
                                <option value="Aktif">Aktif</option>
                                <option value="Proses Perpanjangan">Proses Perpanjangan</option>
                                <option value="Menunggu Verifikasi">Menunggu Verifikasi</option>
                                <option value="Kadaluarsa">Kadaluarsa</option>
                              </select>
                            ) : (
                              <span className="px-3 py-1 rounded-full bg-white/60 text-[11px] font-bold">{l.renewalStatus}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {canDelete && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await erpApi.deleteLicense(token, l.id);
                                  await loadData();
                                }}
                                className="p-2 rounded-full text-rose-600 hover:bg-rose-500/15 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-white/45 dark:bg-slate-900/55 border-b border-white/60 dark:border-white/10">
                    <tr>
                      <th className="px-4 py-3.5 font-bold">Kode &amp; Periode</th>
                      <th className="px-4 py-3.5 font-bold">Bagian &amp; Uraian</th>
                      <th className="px-4 py-3.5 font-bold text-right">Alokasi</th>
                      <th className="px-4 py-3.5 font-bold text-right">Realisasi</th>
                      <th className="px-4 py-3.5 font-bold">Verifikasi</th>
                      <th className="px-4 py-3.5 font-bold text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/45 dark:divide-white/10">
                    {filteredBudgets.map((b) => (
                      <tr key={b.id} className="hover:bg-white/35 dark:hover:bg-white/5 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-[#0077B6] dark:text-sky-400">{b.budgetCode}</div>
                          <div className="text-[11px] font-mono text-slate-500">{b.period} · {b.category}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{b.divisionName}</div>
                          <div className="text-[11px] text-slate-500">{b.title}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold">{formatIdr(b.allocatedAmount)}</td>
                        <td className="px-4 py-3 text-right font-mono text-[#0077B6] font-semibold">{formatIdr(b.realizedAmount)}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-bold ${
                              b.verificationStatus === 'Disetujui'
                                ? 'bg-emerald-500/15 text-emerald-700'
                                : b.verificationStatus === 'Ditolak'
                                ? 'bg-rose-500/15 text-rose-700'
                                : 'bg-amber-500/15 text-amber-700'
                            }`}
                          >
                            {b.verificationStatus === 'Disetujui' && <CheckCircle2 className="w-3 h-3" />}
                            {b.verificationStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right space-x-1">
                          {canApprove && b.verificationStatus !== 'Disetujui' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await erpApi.updateBudget(token, b.id, { verificationStatus: 'Disetujui' });
                                await loadData();
                              }}
                              className="px-3 py-1.5 rounded-full btn-fresh text-[11px] font-bold cursor-pointer"
                            >
                              Setujui
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={async () => {
                                await erpApi.deleteBudget(token, b.id);
                                await loadData();
                              }}
                              className="p-2 rounded-full text-rose-600 hover:bg-rose-500/15 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {cfg.mode !== 'budget' && cfg.mode !== 'perizinan' && !hasRichChecklist && (
            <OperationalChecklistPanel
              token={token}
              userName={userName}
              roleCode={roleCode}
              divisionScope={checklistDivisionScope}
              subDivisionScope={cfg.subModule}
              showDriverCategories={cfg.division === 'driver'}
              canCreate={canCreate}
              canEdit={canEdit || (roleCode === 'USER' && canCreate)}
              onChanged={onChecklistChanged}
            />
          )}

          {cfg.mode === 'ops' && !hasRichChecklist && (
            <FacilityTourHistoryPanel
              token={token}
              divisionFilter={checklistDivisionScope}
              userName={userName}
              title={`Riwayat Penyelesaian Facility Tour — ${checklistDivisionScope}`}
            />
          )}
        </>
      )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

