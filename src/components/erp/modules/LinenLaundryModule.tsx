import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  ImagePlus,
  Package,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import type {
  ErpMenuId,
  ErpRoleCode,
  LinenCheckMark,
  LinenCleanroomChecklistRecord,
  LinenFindingRecord,
  LinenSlaEvaluationRecord,
  LinenStockCardRecord,
  LinenVendorChecklistRecord,
  MortuaryDocumentationPhoto,
  RolePermissionEntry,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { formatIdr, getLocalIsoDate, hasGranularModulePermission } from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import { compressImageFileToJpeg, type CompressedCameraPhoto } from '../../../utils/imageCompress';
import { CameraCaptureModal } from '../CameraCaptureModal';

interface LinenLaundryModuleProps {
  menuId: ErpMenuId;
  onSelectMenu: (menu: ErpMenuId) => void;
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  onChecklistChanged?: () => void;
}

const LINEN_TABS: Array<{ id: ErpMenuId; label: string; icon: React.ReactNode }> = [
  { id: 'div-linen-stock', label: 'Kartu Stok Linen', icon: <Package className="w-3.5 h-3.5" /> },
  {
    id: 'div-linen-cleanroom',
    label: 'Checklist Kebersihan Ruang Linen Bersih',
    icon: <Sparkles className="w-3.5 h-3.5" />,
  },
  {
    id: 'div-linen-vendor',
    label: 'Checklist Vendor Laundry',
    icon: <Truck className="w-3.5 h-3.5" />,
  },
  {
    id: 'div-linen-damage',
    label: 'Temuan Linen',
    icon: <AlertTriangle className="w-3.5 h-3.5" />,
  },
  { id: 'div-linen-sla', label: 'SLA', icon: <ClipboardCheck className="w-3.5 h-3.5" /> },
];

const CLEANROOM_FIELDS: Array<{
  key: keyof Pick<
    LinenCleanroomChecklistRecord,
    'dinding' | 'lantai' | 'plafond' | 'pintu' | 'mejaKursi' | 'tempatSampah' | 'lemariRak'
  >;
  label: string;
}> = [
  { key: 'dinding', label: 'Dinding' },
  { key: 'lantai', label: 'Lantai' },
  { key: 'plafond', label: 'Plafond' },
  { key: 'pintu', label: 'Pintu' },
  { key: 'mejaKursi', label: 'Meja dan Kursi' },
  { key: 'tempatSampah', label: 'Tempat Sampah' },
  { key: 'lemariRak', label: 'Lemari dan Rak' },
];

const VENDOR_APD_FIELDS: Array<{
  key: keyof Pick<
    LinenVendorChecklistRecord,
    'apdApron' | 'apdMasker' | 'apdHandscoon' | 'apdAlasKaki'
  >;
  label: string;
}> = [
  { key: 'apdApron', label: 'Apron' },
  { key: 'apdMasker', label: 'Masker' },
  { key: 'apdHandscoon', label: 'Handscoon' },
  { key: 'apdAlasKaki', label: 'Alas Kaki Tertutup' },
];

const FINDING_CATEGORIES: Array<LinenFindingRecord['category']> = [
  'Linen Rusak / Robek',
  'Noda / Spotting / Rambut',
  'Lembab / Berbau',
  'Lecek / Lipatan Tidak Rapi',
  'Kekurangan Pengiriman',
  'Lainnya',
];

interface LinenSlaKpiDef {
  id: string;
  groupNo: number;
  targetStrategis: string;
  targetStrategisDesc: string;
  kpi: string;
  subLabel?: string;
  target: string;
  weight: number;
  keterangan: string;
}

const LINEN_SLA_KPIS: LinenSlaKpiDef[] = [
  {
    id: 'sla-1a',
    groupNo: 1,
    targetStrategis: 'Safety & Accident',
    targetStrategisDesc:
      'Petugas laundry dari Rekanan selalu memakai APD (alat pelindung diri) sesuai dengan ketentuan yang sudah ditetapkan.',
    kpi: 'Saat pengantaran menggunakan masker',
    target: 'Maks 0 kejadian',
    weight: 10,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-1b',
    groupNo: 1,
    targetStrategis: 'Safety & Accident',
    targetStrategisDesc:
      'Petugas laundry dari Rekanan selalu memakai APD (alat pelindung diri) sesuai dengan ketentuan yang sudah ditetapkan.',
    kpi: 'Saat pengambilan menggunakan masker dan sarung tangan',
    target: 'Maks 0 kejadian',
    weight: 10,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-2a',
    groupNo: 2,
    targetStrategis: 'Ketepatan Pengiriman',
    targetStrategisDesc:
      'Pengiriman linen bersih dan penjemputan linen kotor datang tepat waktu sesuai kesepakatan',
    kpi: 'Tidak lebih dari 30 menit',
    target: 'Maks 0 kejadian',
    weight: 20,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-3a',
    groupNo: 3,
    targetStrategis: 'Kualitas Pencucian',
    targetStrategisDesc: 'Kondisi Linen bersih, tidak lecek dan layak pakai',
    kpi: 'Tidak ada linen yang lembab / berbau',
    target: 'Maks 0 kejadian',
    weight: 15,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-3b',
    groupNo: 3,
    targetStrategis: 'Kualitas Pencucian',
    targetStrategisDesc: 'Kondisi Linen bersih, tidak lecek dan layak pakai',
    kpi: 'Tidak ada linen rusak/robek',
    target: 'Maks 0 kejadian',
    weight: 15,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-3c',
    groupNo: 3,
    targetStrategis: 'Kualitas Pencucian',
    targetStrategisDesc: 'Kondisi Linen bersih, tidak lecek dan layak pakai',
    kpi: 'Tidak ada linen lecek/lipatan tidak rapih',
    target: 'Maks 0 kejadian',
    weight: 10,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-3d',
    groupNo: 3,
    targetStrategis: 'Kualitas Pencucian',
    targetStrategisDesc: 'Kondisi Linen bersih, tidak lecek dan layak pakai',
    kpi: 'Tidak ada linen menyisakan noda / akibat spoting / rambut',
    target: 'Maks 0 kejadian',
    weight: 10,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-3e',
    groupNo: 3,
    targetStrategis: 'Kualitas Pencucian',
    targetStrategisDesc: 'Kondisi Linen bersih, tidak lecek dan layak pakai',
    subLabel: 'Penggantian linen rusak',
    kpi: 'Maksimal penggantian linen rusak 3 hari (agar tidak ada linen yang terpending dan mengganggu jumlah operasional)',
    target: 'Maks 0 kejadian',
    weight: 5,
    keterangan: 'Tidak boleh ada kejadian',
  },
  {
    id: 'sla-4a',
    groupNo: 4,
    targetStrategis: 'Pemenuhan Kuantitas',
    targetStrategisDesc:
      'Pemenuhan Jumlah Pengiriman linen bersih sesuai dengan saat pengiriman linen kotor',
    kpi: 'Tidak ditemukan kekurangan pengiriman linen dan maksimal pendingan spotting darah 1x24 jam',
    target: 'Maks 0 kejadian',
    weight: 5,
    keterangan: 'Tidak boleh ada kejadian',
  },
];

function buildDefaultLinenAchievements(): Record<string, number> {
  const map: Record<string, number> = {};
  for (const item of LINEN_SLA_KPIS) {
    map[item.id] = item.weight;
  }
  return map;
}

function getCurrentMonthIso(): string {
  return getLocalIsoDate().slice(0, 7);
}

function formatMonthLabel(ym: string): string {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '-';
  const [y, m] = ym.split('-');
  const names = [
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
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${names[idx]} ${y}`;
}

function CheckMarkToggle({
  value,
  onChange,
  disabled,
  compact,
}: {
  value: LinenCheckMark;
  onChange: (next: LinenCheckMark) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(value === '✓' ? '' : '✓')}
        className={`${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        } rounded-lg font-bold border transition ${
          value === '✓'
            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
            : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-300 dark:border-slate-700 hover:border-emerald-400'
        }`}
      >
        ✓
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(value === 'X' ? '' : 'X')}
        className={`${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        } rounded-lg font-bold border transition ${
          value === 'X'
            ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
            : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-300 dark:border-slate-700 hover:border-rose-400'
        }`}
      >
        X
      </button>
    </div>
  );
}

export function LinenLaundryModule({
  menuId,
  onSelectMenu,
  token,
  roleCode,
  permissions,
  userName,
  onChecklistChanged,
}: LinenLaundryModuleProps) {
  const activeTab: ErpMenuId =
    menuId === 'div-linen-storage'
      ? 'div-linen-cleanroom'
      : LINEN_TABS.some((t) => t.id === menuId)
        ? menuId
        : 'div-linen-stock';

  const canCreate = hasGranularModulePermission(roleCode, permissions, 'linen', 'create', 'division-ops');
  const canEdit = hasGranularModulePermission(roleCode, permissions, 'linen', 'edit', 'division-ops');
  const canDelete = hasGranularModulePermission(roleCode, permissions, 'linen', 'delete', 'division-ops');

  // Data collections
  const [stockCards, setStockCards] = useState<LinenStockCardRecord[]>([]);
  const [cleanroomRecords, setCleanroomRecords] = useState<LinenCleanroomChecklistRecord[]>([]);
  const [vendorRecords, setVendorRecords] = useState<LinenVendorChecklistRecord[]>([]);
  const [findingRecords, setFindingRecords] = useState<LinenFindingRecord[]>([]);
  const [slaRecords, setSlaRecords] = useState<LinenSlaEvaluationRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, cRes, vRes, fRes, slaRes] = await Promise.all([
        erpApi.getLinenStockCards(token),
        erpApi.getLinenCleanroomChecklists(token),
        erpApi.getLinenVendorChecklists(token),
        erpApi.getLinenFindings(token),
        erpApi.getLinenSlaEvaluations(token),
      ]);
      setStockCards(sRes.records);
      setCleanroomRecords(cRes.records);
      setVendorRecords(vRes.records);
      setFindingRecords(fRes.records);
      setSlaRecords(slaRes.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Linen & Laundry.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadAll();
    const onRemote = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (source === 'firestore-remote' || source === 'broadcast-remote') {
        void loadAll();
      }
    };
    window.addEventListener('mhkn-ga-data-mutated', onRemote);
    return () => window.removeEventListener('mhkn-ga-data-mutated', onRemote);
  }, [loadAll]);

  const flashFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 3200);
  };

  // =========================================================================
  // TAB 1: KARTU STOK LINEN
  // =========================================================================
  const [stockLinenFilter, setStockLinenFilter] = useState('ALL');
  const [stockSearch, setStockSearch] = useState('');
  const [editingStockId, setEditingStockId] = useState<string | null>(null);

  const [stLinenName, setStLinenName] = useState('');
  const [stSubstoreName, setStSubstoreName] = useState('Linen Central MHKN');
  const [stRack, setStRack] = useState('');
  const [stDrawer, setStDrawer] = useState('');
  const [stEntryDate, setStEntryDate] = useState(() => getLocalIsoDate());
  const [stFromTo, setStFromTo] = useState('');
  const [stQtyIn, setStQtyIn] = useState('');
  const [stQtyOut, setStQtyOut] = useState('');
  const [stBalanceManual, setStBalanceManual] = useState('');
  const [stBatch, setStBatch] = useState('');
  const [stExpiredDate, setStExpiredDate] = useState('');
  const [stPicParaf, setStPicParaf] = useState(userName);

  const uniqueLinenNames = useMemo(() => {
    const set = new Set<string>();
    for (const r of stockCards) {
      if (r.linenName.trim()) set.add(r.linenName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [stockCards]);

  const latestBalanceByLinen = useMemo(() => {
    const map = new Map<string, LinenStockCardRecord>();
    for (const r of stockCards) {
      const key = r.linenName.trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, r);
      }
    }
    return map;
  }, [stockCards]);

  const computedSuggestedBalance = useMemo(() => {
    const key = stLinenName.trim().toLowerCase();
    const prev = key ? latestBalanceByLinen.get(key) : undefined;
    const prevBal = prev ? Number(prev.balance) || 0 : 0;
    const masuk = Number(stQtyIn) || 0;
    const keluar = Number(stQtyOut) || 0;
    return Math.max(0, prevBal + masuk - keluar);
  }, [stLinenName, stQtyIn, stQtyOut, latestBalanceByLinen]);

  const filteredStockCards = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return stockCards.filter((r) => {
      if (stockLinenFilter !== 'ALL' && r.linenName.trim() !== stockLinenFilter) return false;
      if (
        q &&
        !r.linenName.toLowerCase().includes(q) &&
        !r.fromTo.toLowerCase().includes(q) &&
        !r.substoreName.toLowerCase().includes(q) &&
        !r.batch.toLowerCase().includes(q) &&
        !r.picParaf.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [stockCards, stockLinenFilter, stockSearch]);

  const resetStockForm = (keepHeader = false) => {
    setEditingStockId(null);
    if (!keepHeader) {
      setStLinenName('');
      setStSubstoreName('Linen Central MHKN');
      setStRack('');
      setStDrawer('');
    }
    setStEntryDate(getLocalIsoDate());
    setStFromTo('');
    setStQtyIn('');
    setStQtyOut('');
    setStBalanceManual('');
    setStBatch('');
    setStExpiredDate('');
    setStPicParaf(userName);
  };

  const handleSaveStockCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!stLinenName.trim()) {
      setError('Nama Linen wajib diisi.');
      return;
    }
    const finalBalance =
      stBalanceManual.trim() !== '' ? Number(stBalanceManual) || 0 : computedSuggestedBalance;

    const payload: Omit<LinenStockCardRecord, 'id' | 'createdAt'> = {
      linenName: stLinenName.trim(),
      substoreName: stSubstoreName.trim(),
      rack: stRack.trim(),
      drawer: stDrawer.trim(),
      entryDate: stEntryDate,
      fromTo: stFromTo.trim(),
      qtyIn: Number(stQtyIn) || 0,
      qtyOut: Number(stQtyOut) || 0,
      balance: finalBalance,
      batch: stBatch.trim(),
      expiredDate: stExpiredDate.trim(),
      picParaf: stPicParaf.trim() || userName,
    };

    try {
      if (editingStockId) {
        await erpApi.updateLinenStockCard(token, editingStockId, payload);
        flashFeedback('Baris Kartu Stok Linen berhasil diperbarui.');
        resetStockForm(false);
      } else {
        await erpApi.createLinenStockCard(token, payload);
        flashFeedback('Mutasi Kartu Stok Linen berhasil dicatat.');
        resetStockForm(true);
      }
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Kartu Stok Linen.');
    }
  };

  const handleEditStock = (r: LinenStockCardRecord) => {
    setEditingStockId(r.id);
    setStLinenName(r.linenName);
    setStSubstoreName(r.substoreName);
    setStRack(r.rack);
    setStDrawer(r.drawer);
    setStEntryDate(r.entryDate);
    setStFromTo(r.fromTo);
    setStQtyIn(r.qtyIn ? String(r.qtyIn) : '');
    setStQtyOut(r.qtyOut ? String(r.qtyOut) : '');
    setStBalanceManual(String(r.balance));
    setStBatch(r.batch);
    setStExpiredDate(r.expiredDate);
    setStPicParaf(r.picParaf);
  };

  const handleDeleteStock = async (id: string) => {
    try {
      await erpApi.deleteLinenStockCard(token, id);
      if (editingStockId === id) resetStockForm(false);
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus baris Kartu Stok.');
    }
  };

  // =========================================================================
  // TAB 2: CHECKLIST KEBERSIHAN RUANG LINEN BERSIH
  // =========================================================================
  const [crMonthFilter, setCrMonthFilter] = useState(() => getCurrentMonthIso());
  const [crShiftFilter, setCrShiftFilter] = useState<'ALL' | 'Shift I' | 'Shift II'>('ALL');
  const [editingCleanroomId, setEditingCleanroomId] = useState<string | null>(null);

  const [crMonth, setCrMonth] = useState(() => getCurrentMonthIso());
  const [crShift, setCrShift] = useState<'Shift I' | 'Shift II'>('Shift I');
  const [crDate, setCrDate] = useState(() => getLocalIsoDate());
  const [crTime, setCrTime] = useState('07:30');
  const [crChecks, setCrChecks] = useState<
    Record<
      'dinding' | 'lantai' | 'plafond' | 'pintu' | 'mejaKursi' | 'tempatSampah' | 'lemariRak',
      LinenCheckMark
    >
  >({
    dinding: '✓',
    lantai: '✓',
    plafond: '✓',
    pintu: '✓',
    mejaKursi: '✓',
    tempatSampah: '✓',
    lemariRak: '✓',
  });
  const [crOperative, setCrOperative] = useState(userName);
  const [crPengawas, setCrPengawas] = useState('');
  const [crUnit, setCrUnit] = useState('');

  const filteredCleanroom = useMemo(() => {
    return cleanroomRecords.filter((r) => {
      if (crMonthFilter && r.month !== crMonthFilter) return false;
      if (crShiftFilter !== 'ALL' && r.shift !== crShiftFilter) return false;
      return true;
    });
  }, [cleanroomRecords, crMonthFilter, crShiftFilter]);

  const resetCleanroomForm = () => {
    setEditingCleanroomId(null);
    setCrDate(getLocalIsoDate());
    setCrTime('07:30');
    setCrChecks({
      dinding: '✓',
      lantai: '✓',
      plafond: '✓',
      pintu: '✓',
      mejaKursi: '✓',
      tempatSampah: '✓',
      lemariRak: '✓',
    });
    setCrOperative(userName);
    setCrPengawas('');
    setCrUnit('');
  };

  const handleSaveCleanroom = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const derivedMonth = crDate ? crDate.slice(0, 7) : crMonth;
    const payload: Omit<LinenCleanroomChecklistRecord, 'id' | 'createdAt'> = {
      month: derivedMonth,
      shift: crShift,
      date: crDate,
      cleaningTime: crTime,
      dinding: crChecks.dinding,
      lantai: crChecks.lantai,
      plafond: crChecks.plafond,
      pintu: crChecks.pintu,
      mejaKursi: crChecks.mejaKursi,
      tempatSampah: crChecks.tempatSampah,
      lemariRak: crChecks.lemariRak,
      operativeParaf: crOperative.trim(),
      pengawasParaf: crPengawas.trim(),
      unitParaf: crUnit.trim(),
    };

    try {
      if (editingCleanroomId) {
        await erpApi.updateLinenCleanroomChecklist(token, editingCleanroomId, payload);
        flashFeedback('Checklist Kebersihan Ruang Linen Bersih berhasil diperbarui.');
      } else {
        await erpApi.createLinenCleanroomChecklist(token, payload);
        flashFeedback('Checklist Kebersihan Ruang Linen Bersih berhasil disimpan.');
      }
      setCrMonthFilter(derivedMonth);
      resetCleanroomForm();
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Checklist Kebersihan.');
    }
  };

  const handleEditCleanroom = (r: LinenCleanroomChecklistRecord) => {
    setEditingCleanroomId(r.id);
    setCrMonth(r.month);
    setCrShift(r.shift);
    setCrDate(r.date);
    setCrTime(r.cleaningTime);
    setCrChecks({
      dinding: r.dinding,
      lantai: r.lantai,
      plafond: r.plafond,
      pintu: r.pintu,
      mejaKursi: r.mejaKursi,
      tempatSampah: r.tempatSampah,
      lemariRak: r.lemariRak,
    });
    setCrOperative(r.operativeParaf);
    setCrPengawas(r.pengawasParaf);
    setCrUnit(r.unitParaf);
  };

  const handleDeleteCleanroom = async (id: string) => {
    try {
      await erpApi.deleteLinenCleanroomChecklist(token, id);
      if (editingCleanroomId === id) resetCleanroomForm();
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus checklist kebersihan.');
    }
  };

  // =========================================================================
  // TAB 3: CHECKLIST VENDOR LAUNDRY
  // =========================================================================
  const [vcMonthFilter, setVcMonthFilter] = useState(() => getCurrentMonthIso());
  const [editingVendorId, setEditingVendorId] = useState<string | null>(null);

  const [vcDate, setVcDate] = useState(() => getLocalIsoDate());
  const [vcArrival, setVcArrival] = useState('09:00');
  const [vcApd, setVcApd] = useState<
    Record<'apdApron' | 'apdMasker' | 'apdHandscoon' | 'apdAlasKaki', LinenCheckMark>
  >({
    apdApron: '✓',
    apdMasker: '✓',
    apdHandscoon: '✓',
    apdAlasKaki: '✓',
  });
  const [vcDebtQty, setVcDebtQty] = useState('0');
  const [vcReturnQty, setVcReturnQty] = useState('0');
  const [vcDeparture, setVcDeparture] = useState('11:00');
  const [vcParafLinen, setVcParafLinen] = useState(userName);
  const [vcParafVendor, setVcParafVendor] = useState('');
  const [vcNotes, setVcNotes] = useState('');

  const filteredVendorRecords = useMemo(() => {
    return vendorRecords.filter((r) => (!vcMonthFilter ? true : r.month === vcMonthFilter));
  }, [vendorRecords, vcMonthFilter]);

  const vendorStats = useMemo(() => {
    const total = filteredVendorRecords.length;
    const totalDebt = filteredVendorRecords.reduce((acc, r) => acc + (Number(r.debtQty) || 0), 0);
    const totalRetur = filteredVendorRecords.reduce((acc, r) => acc + (Number(r.returnQty) || 0), 0);
    let totalChecks = 0;
    let passedChecks = 0;
    for (const r of filteredVendorRecords) {
      for (const f of VENDOR_APD_FIELDS) {
        if (r[f.key] === '✓' || r[f.key] === 'X') {
          totalChecks += 1;
          if (r[f.key] === '✓') passedChecks += 1;
        }
      }
    }
    const apdRate = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 100;
    return { total, totalDebt, totalRetur, apdRate };
  }, [filteredVendorRecords]);

  const resetVendorForm = () => {
    setEditingVendorId(null);
    setVcDate(getLocalIsoDate());
    setVcArrival('09:00');
    setVcApd({
      apdApron: '✓',
      apdMasker: '✓',
      apdHandscoon: '✓',
      apdAlasKaki: '✓',
    });
    setVcDebtQty('0');
    setVcReturnQty('0');
    setVcDeparture('11:00');
    setVcParafLinen(userName);
    setVcParafVendor('');
    setVcNotes('');
  };

  const handleSaveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const month = vcDate ? vcDate.slice(0, 7) : getCurrentMonthIso();
    const payload: Omit<LinenVendorChecklistRecord, 'id' | 'createdAt'> = {
      month,
      date: vcDate,
      arrivalTime: vcArrival,
      apdApron: vcApd.apdApron,
      apdMasker: vcApd.apdMasker,
      apdHandscoon: vcApd.apdHandscoon,
      apdAlasKaki: vcApd.apdAlasKaki,
      debtQty: Number(vcDebtQty) || 0,
      returnQty: Number(vcReturnQty) || 0,
      departureTime: vcDeparture,
      parafLinenCentral: vcParafLinen.trim(),
      parafVendor: vcParafVendor.trim(),
      notes: vcNotes.trim(),
    };

    try {
      if (editingVendorId) {
        await erpApi.updateLinenVendorChecklist(token, editingVendorId, payload);
        flashFeedback('Data Checklist Vendor Laundry berhasil diperbarui.');
      } else {
        await erpApi.createLinenVendorChecklist(token, payload);
        flashFeedback('Data Checklist Vendor Laundry berhasil disimpan.');
      }
      setVcMonthFilter(month);
      resetVendorForm();
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Checklist Vendor Laundry.');
    }
  };

  const handleEditVendor = (r: LinenVendorChecklistRecord) => {
    setEditingVendorId(r.id);
    setVcDate(r.date);
    setVcArrival(r.arrivalTime);
    setVcApd({
      apdApron: r.apdApron,
      apdMasker: r.apdMasker,
      apdHandscoon: r.apdHandscoon,
      apdAlasKaki: r.apdAlasKaki,
    });
    setVcDebtQty(String(r.debtQty));
    setVcReturnQty(String(r.returnQty));
    setVcDeparture(r.departureTime);
    setVcParafLinen(r.parafLinenCentral);
    setVcParafVendor(r.parafVendor);
    setVcNotes(r.notes);
  };

  const handleDeleteVendor = async (id: string) => {
    try {
      await erpApi.deleteLinenVendorChecklist(token, id);
      if (editingVendorId === id) resetVendorForm();
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus Checklist Vendor.');
    }
  };

  // =========================================================================
  // TAB 4: TEMUAN LINEN
  // =========================================================================
  const [findingSearch, setFindingSearch] = useState('');
  const [findingStatusFilter, setFindingStatusFilter] = useState<string>('ALL');
  const [editingFindingId, setEditingFindingId] = useState<string | null>(null);

  const [fnDate, setFnDate] = useState(() => getLocalIsoDate());
  const [fnUnitRoom, setFnUnitRoom] = useState('');
  const [fnLinenType, setFnLinenType] = useState('');
  const [fnCategory, setFnCategory] = useState<LinenFindingRecord['category']>('Linen Rusak / Robek');
  const [fnQty, setFnQty] = useState('1');
  const [fnActionTaken, setFnActionTaken] = useState('');
  const [fnStatus, setFnStatus] = useState<LinenFindingRecord['status']>('Open');
  const [fnNotes, setFnNotes] = useState('');
  const [fnPhotos, setFnPhotos] = useState<MortuaryDocumentationPhoto[]>([]);
  const [fnCameraOpen, setFnCameraOpen] = useState(false);
  const [fnCompressing, setFnCompressing] = useState(false);
  const [photoViewer, setPhotoViewer] = useState<MortuaryDocumentationPhoto[] | null>(null);
  const fnGalleryRef = useRef<HTMLInputElement | null>(null);

  const filteredFindings = useMemo(() => {
    const q = findingSearch.trim().toLowerCase();
    return findingRecords.filter((r) => {
      if (findingStatusFilter !== 'ALL' && r.status !== findingStatusFilter) return false;
      if (
        q &&
        !r.findingCode.toLowerCase().includes(q) &&
        !r.unitRoom.toLowerCase().includes(q) &&
        !r.linenType.toLowerCase().includes(q) &&
        !r.category.toLowerCase().includes(q) &&
        !r.notes.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [findingRecords, findingSearch, findingStatusFilter]);

  const handleFindingCameraCapture = (photo: CompressedCameraPhoto) => {
    setFnPhotos((prev) => [
      ...prev,
      { dataUrl: photo.dataUrl, fileName: photo.fileName, sizeBytes: photo.sizeBytes },
    ]);
    setFnCameraOpen(false);
  };

  const handleFindingGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setFnCompressing(true);
    setError(null);
    try {
      const list: MortuaryDocumentationPhoto[] = [];
      for (const f of Array.from(files)) {
        const compressed = await compressImageFileToJpeg(f, 'temuan_linen');
        list.push({
          dataUrl: compressed.dataUrl,
          fileName: compressed.fileName,
          sizeBytes: compressed.sizeBytes,
        });
      }
      setFnPhotos((prev) => [...prev, ...list]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto galeri.');
    } finally {
      setFnCompressing(false);
      if (fnGalleryRef.current) fnGalleryRef.current.value = '';
    }
  };

  const resetFindingForm = () => {
    setEditingFindingId(null);
    setFnDate(getLocalIsoDate());
    setFnUnitRoom('');
    setFnLinenType('');
    setFnCategory('Linen Rusak / Robek');
    setFnQty('1');
    setFnActionTaken('');
    setFnStatus('Open');
    setFnNotes('');
    setFnPhotos([]);
  };

  const handleSaveFinding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fnUnitRoom.trim() || !fnLinenType.trim()) {
      setError('Unit / Ruangan dan Jenis Linen wajib diisi.');
      return;
    }
    const payload: Omit<LinenFindingRecord, 'id' | 'findingCode' | 'createdAt'> = {
      findingDate: fnDate,
      unitRoom: fnUnitRoom.trim(),
      linenType: fnLinenType.trim(),
      category: fnCategory,
      qty: Math.max(1, Number(fnQty) || 1),
      actionTaken: fnActionTaken.trim(),
      status: fnStatus,
      photos: fnPhotos,
      notes: fnNotes.trim(),
      reportedBy: userName,
    };

    try {
      if (editingFindingId) {
        await erpApi.updateLinenFinding(token, editingFindingId, payload);
        flashFeedback('Data Temuan Linen berhasil diperbarui.');
      } else {
        await erpApi.createLinenFinding(token, payload);
        flashFeedback('Temuan Linen berhasil dicatat.');
      }
      resetFindingForm();
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Temuan Linen.');
    }
  };

  const handleEditFinding = (r: LinenFindingRecord) => {
    setEditingFindingId(r.id);
    setFnDate(r.findingDate);
    setFnUnitRoom(r.unitRoom);
    setFnLinenType(r.linenType);
    setFnCategory(r.category);
    setFnQty(String(r.qty));
    setFnActionTaken(r.actionTaken);
    setFnStatus(r.status);
    setFnNotes(r.notes);
    setFnPhotos(r.photos || []);
  };

  const handleDeleteFinding = async (id: string) => {
    try {
      await erpApi.deleteLinenFinding(token, id);
      if (editingFindingId === id) resetFindingForm();
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus Temuan Linen.');
    }
  };

  // =========================================================================
  // TAB 5: SERVICE LEVEL AGREEMENT LAUNDRY (SLA)
  // =========================================================================
  const [editingSlaId, setEditingSlaId] = useState<string | null>(null);
  const [slaArea, setSlaArea] = useState('MHKN');
  const [slaVendor, setSlaVendor] = useState('');
  const [slaPeriod, setSlaPeriod] = useState(() => getCurrentMonthIso());
  const [slaFee, setSlaFee] = useState('');
  const [slaAchievements, setSlaAchievements] = useState<Record<string, number>>(
    buildDefaultLinenAchievements,
  );
  const [slaNotes, setSlaNotes] = useState('');
  const [slaPreparedBy, setSlaPreparedBy] = useState(userName);
  const [slaVendorRep, setSlaVendorRep] = useState('');
  const [slaKaDept, setSlaKaDept] = useState('');
  const [slaKaDiv, setSlaKaDiv] = useState('');
  const [slaKetuaMutu, setSlaKetuaMutu] = useState('');
  const [slaDirektur, setSlaDirektur] = useState('');

  const slaSummary = useMemo(() => {
    const totalWeight = LINEN_SLA_KPIS.reduce((sum, k) => sum + k.weight, 0);
    const totalScore = Number(
      LINEN_SLA_KPIS.reduce((sum, k) => sum + (Number(slaAchievements[k.id]) || 0), 0).toFixed(2),
    );
    const targetScore = 90;
    const penaltyPercent = Number(Math.max(0, targetScore - totalScore).toFixed(2));
    const feeVal = Number(slaFee) || 0;
    const penaltyAmount = Math.round((penaltyPercent / 100) * feeVal);
    const recommendation =
      totalScore >= 90
        ? 'Nilai KPI ≥ 90%: Kontrak / kerjasama dapat dilanjutkan tanpa potongan pinalti.'
        : totalScore >= 70
          ? 'Nilai KPI 70% – 89%: Dikenakan potongan pinalti sesuai selisih dari target 90% dan diberikan pembinaan / evaluasi perbaikan.'
          : 'Nilai KPI < 70%: Rekomendasi evaluasi berat / pemutusan kontrak kerja sama apabila tidak membaik pasca surat teguran.';
    return { totalWeight, totalScore, targetScore, penaltyPercent, penaltyAmount, recommendation };
  }, [slaAchievements, slaFee]);

  const resetSlaForm = () => {
    setEditingSlaId(null);
    setSlaArea('MHKN');
    setSlaVendor('');
    setSlaPeriod(getCurrentMonthIso());
    setSlaFee('');
    setSlaAchievements(buildDefaultLinenAchievements());
    setSlaNotes('');
    setSlaPreparedBy(userName);
    setSlaVendorRep('');
    setSlaKaDept('');
    setSlaKaDiv('');
    setSlaKetuaMutu('');
    setSlaDirektur('');
  };

  const handleSaveSla = async () => {
    setError(null);
    try {
      await erpApi.saveLinenSlaEvaluation(token, {
        id: editingSlaId ?? undefined,
        area: slaArea.trim() || 'MHKN',
        outsourceVendor: slaVendor.trim() || 'Vendor Laundry',
        period: slaPeriod,
        managementFee: Number(slaFee) || 0,
        achievements: slaAchievements,
        totalScore: slaSummary.totalScore,
        penaltyPercent: slaSummary.penaltyPercent,
        penaltyAmount: slaSummary.penaltyAmount,
        notes: slaNotes.trim(),
        preparedBy: slaPreparedBy.trim() || userName,
        vendorRepName: slaVendorRep.trim(),
        kaDeptName: slaKaDept.trim(),
        kaDivName: slaKaDiv.trim(),
        ketuaMutuName: slaKetuaMutu.trim(),
        direkturName: slaDirektur.trim(),
      });
      flashFeedback(`Evaluasi SLA Laundry periode ${formatMonthLabel(slaPeriod)} berhasil disimpan.`);
      setEditingSlaId(null);
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan evaluasi SLA Laundry.');
    }
  };

  const handleLoadSlaRecord = (rec: LinenSlaEvaluationRecord) => {
    setEditingSlaId(rec.id);
    setSlaArea(rec.area);
    setSlaVendor(rec.outsourceVendor);
    setSlaPeriod(rec.period);
    setSlaFee(rec.managementFee ? String(rec.managementFee) : '');
    setSlaAchievements({ ...buildDefaultLinenAchievements(), ...(rec.achievements || {}) });
    setSlaNotes(rec.notes || '');
    setSlaPreparedBy(rec.preparedBy || userName);
    setSlaVendorRep(rec.vendorRepName || '');
    setSlaKaDept(rec.kaDeptName || '');
    setSlaKaDiv(rec.kaDivName || '');
    setSlaKetuaMutu(rec.ketuaMutuName || '');
    setSlaDirektur(rec.direkturName || '');
  };

  const handleDeleteSlaRecord = async (id: string) => {
    try {
      await erpApi.deleteLinenSlaEvaluation(token, id);
      if (editingSlaId === id) resetSlaForm();
      await loadAll();
      onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus evaluasi SLA Laundry.');
    }
  };

  const handleExportSlaExcel = () => {
    const rows: Array<Record<string, string | number>> = LINEN_SLA_KPIS.map((item) => ({
      No: item.groupNo,
      'Target Strategis': `${item.targetStrategis} — ${item.targetStrategisDesc}`,
      'Key Performance Indicator': item.subLabel ? `${item.subLabel}: ${item.kpi}` : item.kpi,
      Target: item.target,
      'Bobot (%)': `${item.weight}%`,
      Keterangan: item.keterangan,
      'Pencapaian (%)': `${Number(slaAchievements[item.id]) || 0}%`,
    }));
    rows.push({
      No: '',
      'Target Strategis': 'TOTAL',
      'Key Performance Indicator': `Target pekerjaan perbulan: ${slaSummary.targetScore}%`,
      Target: `Pinalty: ${slaSummary.penaltyPercent}%`,
      'Bobot (%)': `${slaSummary.totalWeight}%`,
      Keterangan: slaSummary.penaltyAmount > 0 ? formatIdr(slaSummary.penaltyAmount) : 'Rp 0',
      'Pencapaian (%)': `${slaSummary.totalScore}%`,
    });
    exportRowsToExcel(
      `SLA-Laundry-${slaPeriod}`,
      `SERVICE LEVEL AGREEMENT LAUNDRY (SLA) — ${slaArea} · ${slaVendor || 'Vendor Laundry'} (${formatMonthLabel(slaPeriod)})`,
      [
        'No',
        'Target Strategis',
        'Key Performance Indicator',
        'Target',
        'Bobot (%)',
        'Keterangan',
        'Pencapaian (%)',
      ],
      rows,
      { generatedBy: userName },
    );
  };

  // Group counts for SLA rowspan rendering
  const slaGroupRowSpans = useMemo(() => {
    const counts = new Map<number, number>();
    for (const k of LINEN_SLA_KPIS) {
      counts.set(k.groupNo, (counts.get(k.groupNo) ?? 0) + 1);
    }
    return counts;
  }, []);

  return (
    <div className="space-y-5">
      {/* Header + 5 Sub Menu Tabs */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#0B2C5F] dark:text-white">Linen &amp; Laundry</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Kartu Stok Linen, Checklist Kebersihan Ruang Linen Bersih, Checklist Vendor Laundry, Temuan Linen, dan Evaluasi SLA Laundry.
            </p>
          </div>
        </div>

        <div className="glass-sunken rounded-2xl p-1.5 flex flex-wrap gap-1.5">
          {LINEN_TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectMenu(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                  active
                    ? 'glass-pill-active text-white shadow-sm'
                    : 'text-[#0B2C5F] dark:text-slate-200 hover:bg-white/60 dark:hover:bg-slate-800/60'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB MENU 1: KARTU STOK LINEN                                          */}
      {/* ===================================================================== */}
      {activeTab === 'div-linen-stock' && (
        <div className="space-y-5">
          {/* Stock Summary Badges */}
          {latestBalanceByLinen.size > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {Array.from(latestBalanceByLinen.values()).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    setStockLinenFilter((cur) => (cur === item.linenName ? 'ALL' : item.linenName))
                  }
                  className={`text-left rounded-xl p-3 border transition ${
                    stockLinenFilter === item.linenName
                      ? 'bg-[#0B2C5F] text-white border-[#0B2C5F]'
                      : 'bg-white dark:bg-[#0B1528] border-slate-200 dark:border-slate-800 hover:border-blue-400'
                  }`}
                >
                  <div className="text-[11px] opacity-75 truncate">
                    {item.substoreName || 'Kartu Stok'} {item.rack ? `· Rak ${item.rack}` : ''}
                  </div>
                  <div className="text-xs font-bold truncate mt-0.5">{item.linenName}</div>
                  <div className="text-xl font-bold font-mono tabular-nums mt-1">
                    {item.balance} <span className="text-[10px] font-normal opacity-75">Saldo</span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Form Input Kartu Stok */}
          {canCreate && (
            <form
              onSubmit={handleSaveStockCard}
              className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                    {editingStockId ? 'Edit Baris Kartu Stok Linen' : 'Form Kartu Stok Linen'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Format MHKN/APT/01/2019-00 · Saldo otomatis dihitung dari mutasi masuk/keluar terakhir item yang sama.
                  </p>
                </div>
                {editingStockId && (
                  <button
                    type="button"
                    onClick={() => resetStockForm(false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Batal Edit
                  </button>
                )}
              </div>

              {/* Header Kartu Stok: Nama Linen, Nama Substore, Rak, Laci */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-900/50 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Nama Linen *</label>
                  <input
                    type="text"
                    list="linen-stock-names"
                    required
                    value={stLinenName}
                    onChange={(e) => setStLinenName(e.target.value)}
                    placeholder="Contoh: C. Biru L"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <datalist id="linen-stock-names">
                    {uniqueLinenNames.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Nama Substore</label>
                  <input
                    type="text"
                    value={stSubstoreName}
                    onChange={(e) => setStSubstoreName(e.target.value)}
                    placeholder="Contoh: Linen Central MHKN"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Rak</label>
                  <input
                    type="text"
                    value={stRack}
                    onChange={(e) => setStRack(e.target.value)}
                    placeholder="Nomor / kode rak"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Laci</label>
                  <input
                    type="text"
                    value={stDrawer}
                    onChange={(e) => setStDrawer(e.target.value)}
                    placeholder="Nomor / kode laci"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              {/* Detail Baris Mutasi */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Tgl *</label>
                  <input
                    type="date"
                    required
                    value={stEntryDate}
                    onChange={(e) => setStEntryDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Dari / Ke *</label>
                  <input
                    type="text"
                    required
                    value={stFromTo}
                    onChange={(e) => setStFromTo(e.target.value)}
                    placeholder="Contoh: CU, IGD, ICU, Cathlab"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Mutasi — Masuk</label>
                  <input
                    type="number"
                    min={0}
                    value={stQtyIn}
                    onChange={(e) => setStQtyIn(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Mutasi — Keluar</label>
                  <input
                    type="number"
                    min={0}
                    value={stQtyOut}
                    onChange={(e) => setStQtyOut(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">
                    Saldo <span className="text-slate-400 font-normal">(Auto: {computedSuggestedBalance})</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={stBalanceManual}
                    onChange={(e) => setStBalanceManual(e.target.value)}
                    placeholder={String(computedSuggestedBalance)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold text-[#0B2C5F] dark:text-sky-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Batch</label>
                  <input
                    type="text"
                    value={stBatch}
                    onChange={(e) => setStBatch(e.target.value)}
                    placeholder="Nomor batch (opsional)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Expired Date</label>
                  <input
                    type="date"
                    value={stExpiredDate}
                    onChange={(e) => setStExpiredDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Nama &amp; Paraf PIC</label>
                  <input
                    type="text"
                    value={stPicParaf}
                    onChange={(e) => setStPicParaf(e.target.value)}
                    placeholder="Nama petugas / PIC"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2C5F] hover:bg-[#14438A] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {editingStockId ? 'Simpan Perubahan' : 'Catat Mutasi Stok'}
                </button>
              </div>
            </form>
          )}

          {/* Filter & Tabel Kartu Stok */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[200px] flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={stockSearch}
                    onChange={(e) => setStockSearch(e.target.value)}
                    placeholder="Cari nama linen, Dari/Ke, batch, PIC..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                </div>
                <select
                  value={stockLinenFilter}
                  onChange={(e) => setStockLinenFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                >
                  <option value="ALL">Semua Nama Linen</option>
                  {uniqueLinenNames.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Kartu-Stok-Linen',
                    'KARTU STOK LINEN (MHKN/APT/01/2019-00)',
                    [
                      'Nama Linen',
                      'Nama Substore',
                      'Rak',
                      'Laci',
                      'Tgl',
                      'Dari/Ke',
                      'Masuk',
                      'Keluar',
                      'Saldo',
                      'Batch',
                      'Expired Date',
                      'Nama & Paraf PIC',
                    ],
                    filteredStockCards.map((r) => ({
                      'Nama Linen': r.linenName,
                      'Nama Substore': r.substoreName || '-',
                      Rak: r.rack || '-',
                      Laci: r.drawer || '-',
                      Tgl: r.entryDate,
                      'Dari/Ke': r.fromTo,
                      Masuk: r.qtyIn,
                      Keluar: r.qtyOut,
                      Saldo: r.balance,
                      Batch: r.batch || '-',
                      'Expired Date': r.expiredDate || '-',
                      'Nama & Paraf PIC': r.picParaf || '-',
                    })),
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" /> Export Excel
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Nama Linen / Substore
                    </th>
                    <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Tgl
                    </th>
                    <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Dari/Ke
                    </th>
                    <th colSpan={2} className="px-3 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      Mutasi
                    </th>
                    <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      Saldo
                    </th>
                    <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Batch
                    </th>
                    <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Expired Date
                    </th>
                    <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Nama &amp; Paraf PIC
                    </th>
                    {(canEdit || canDelete) && (
                      <th rowSpan={2} className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold text-right">
                        Aksi
                      </th>
                    )}
                  </tr>
                  <tr>
                    <th className="px-3 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center text-emerald-700 dark:text-emerald-400">
                      Masuk
                    </th>
                    <th className="px-3 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center text-rose-700 dark:text-rose-400">
                      Keluar
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                        Memuat data Kartu Stok Linen...
                      </td>
                    </tr>
                  ) : filteredStockCards.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                        Belum ada catatan Kartu Stok Linen.
                      </td>
                    </tr>
                  ) : (
                    filteredStockCards.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.linenName}</div>
                          <div className="text-[10px] text-slate-500">
                            {r.substoreName || '-'}
                            {r.rack ? ` · Rak ${r.rack}` : ''}
                            {r.drawer ? ` · Laci ${r.drawer}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800 font-mono whitespace-nowrap">
                          {r.entryDate}
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800 font-medium">
                          {r.fromTo}
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800 text-center font-mono font-semibold text-emerald-600">
                          {r.qtyIn > 0 ? `+${r.qtyIn}` : '-'}
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800 text-center font-mono font-semibold text-rose-600">
                          {r.qtyOut > 0 ? `-${r.qtyOut}` : '-'}
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800 text-center font-mono font-bold text-[#0B2C5F] dark:text-sky-400">
                          {r.balance}
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800">
                          {r.batch || '-'}
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800 font-mono">
                          {r.expiredDate || '-'}
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800">
                          {r.picParaf || '-'}
                        </td>
                        {(canEdit || canDelete) && (
                          <td className="px-3 py-2.5 border border-slate-200/80 dark:border-slate-800 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleEditStock(r)}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  title="Edit"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteStock(r.id)}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                  title="Hapus"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2 text-[11px] text-slate-500 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <span>Kode Dokumen: MHKN/APT/01/2019-00</span>
              <span>Total: {filteredStockCards.length} mutasi</span>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB MENU 2: CHECKLIST KEBERSIHAN RUANG LINEN BERSIH                   */}
      {/* ===================================================================== */}
      {activeTab === 'div-linen-cleanroom' && (
        <div className="space-y-5">
          {canCreate && (
            <form
              onSubmit={handleSaveCleanroom}
              className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                    {editingCleanroomId
                      ? 'Edit Checklist Kebersihan Ruang Linen Bersih'
                      : 'CHECKLIST KEBERSIHAN RUANG LINEN BERSIH'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Dokumen MHKN/FMS-GA/027/2024/00 · Beri tanda ✓ (Bersih) atau X (Kotor) pada setiap area.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCrChecks({
                        dinding: '✓',
                        lantai: '✓',
                        plafond: '✓',
                        pintu: '✓',
                        mejaKursi: '✓',
                        tempatSampah: '✓',
                        lemariRak: '✓',
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold"
                  >
                    <Check className="w-3.5 h-3.5" /> Semua Bersih (✓)
                  </button>
                  {editingCleanroomId && (
                    <button
                      type="button"
                      onClick={resetCleanroomForm}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Batal
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Tanggal *</label>
                  <input
                    type="date"
                    required
                    value={crDate}
                    onChange={(e) => {
                      setCrDate(e.target.value);
                      if (e.target.value) setCrMonth(e.target.value.slice(0, 7));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Shift *</label>
                  <select
                    value={crShift}
                    onChange={(e) => setCrShift(e.target.value as 'Shift I' | 'Shift II')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="Shift I">Shift I</option>
                    <option value="Shift II">Shift II</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Waktu Pembersihan *</label>
                  <input
                    type="time"
                    required
                    value={crTime}
                    onChange={(e) => setCrTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                {CLEANROOM_FIELDS.map((field) => (
                  <div
                    key={field.key}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-2.5 flex flex-col items-center justify-between gap-2 text-center"
                  >
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 leading-tight">
                      {field.label}
                    </span>
                    <CheckMarkToggle
                      compact
                      value={crChecks[field.key]}
                      onChange={(val) => setCrChecks((prev) => ({ ...prev, [field.key]: val }))}
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Nama &amp; Paraf Operative</label>
                  <input
                    type="text"
                    value={crOperative}
                    onChange={(e) => setCrOperative(e.target.value)}
                    placeholder="Nama petugas pembersihan"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Nama &amp; Paraf Pengawas</label>
                  <input
                    type="text"
                    value={crPengawas}
                    onChange={(e) => setCrPengawas(e.target.value)}
                    placeholder="Nama pengawas"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Nama &amp; Paraf Unit</label>
                  <input
                    type="text"
                    value={crUnit}
                    onChange={(e) => setCrUnit(e.target.value)}
                    placeholder="Nama perwakilan unit"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2C5F] hover:bg-[#14438A] text-white text-xs font-semibold"
                >
                  <Save className="w-3.5 h-3.5" />
                  {editingCleanroomId ? 'Simpan Perubahan' : 'Simpan Checklist Kebersihan'}
                </button>
              </div>
            </form>
          )}

          {/* Tabel Checklist Kebersihan Ruang Linen Bersih */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Bulan:</label>
                <input
                  type="month"
                  value={crMonthFilter}
                  onChange={(e) => setCrMonthFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
                <select
                  value={crShiftFilter}
                  onChange={(e) => setCrShiftFilter(e.target.value as 'ALL' | 'Shift I' | 'Shift II')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                >
                  <option value="ALL">Semua Shift</option>
                  <option value="Shift I">Shift I</option>
                  <option value="Shift II">Shift II</option>
                </select>
                {crMonthFilter && (
                  <button
                    type="button"
                    onClick={() => setCrMonthFilter('')}
                    className="text-[11px] text-blue-600 hover:underline"
                  >
                    Tampilkan Semua Bulan
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Checklist-Kebersihan-Ruang-Linen-${crMonthFilter || 'Semua'}`,
                    `CHECKLIST KEBERSIHAN RUANG LINEN BERSIH (${crMonthFilter ? formatMonthLabel(crMonthFilter) : 'Semua Bulan'})`,
                    [
                      'Tanggal',
                      'Shift',
                      'Waktu Pembersihan',
                      'Dinding',
                      'Lantai',
                      'Plafond',
                      'Pintu',
                      'Meja dan Kursi',
                      'Tempat Sampah',
                      'Lemari dan Rak',
                      'Nama & Paraf Operative',
                      'Nama & Paraf Pengawas',
                      'Nama & Paraf Unit',
                    ],
                    filteredCleanroom.map((r) => ({
                      Tanggal: r.date,
                      Shift: r.shift,
                      'Waktu Pembersihan': r.cleaningTime,
                      Dinding: r.dinding || '-',
                      Lantai: r.lantai || '-',
                      Plafond: r.plafond || '-',
                      Pintu: r.pintu || '-',
                      'Meja dan Kursi': r.mejaKursi || '-',
                      'Tempat Sampah': r.tempatSampah || '-',
                      'Lemari dan Rak': r.lemariRak || '-',
                      'Nama & Paraf Operative': r.operativeParaf || '-',
                      'Nama & Paraf Pengawas': r.pengawasParaf || '-',
                      'Nama & Paraf Unit': r.unitParaf || '-',
                    })),
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" /> Export Excel
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">Tanggal</th>
                    <th className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">Shift</th>
                    <th className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">Waktu Pembersihan</th>
                    {CLEANROOM_FIELDS.map((f) => (
                      <th
                        key={f.key}
                        className="px-2 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold text-center"
                      >
                        {f.label}
                      </th>
                    ))}
                    <th className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Nama &amp; Paraf Operative
                    </th>
                    <th className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Nama &amp; Paraf Pengawas
                    </th>
                    <th className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold">
                      Nama &amp; Paraf Unit
                    </th>
                    {(canEdit || canDelete) && (
                      <th className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 font-semibold text-right">
                        Aksi
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {filteredCleanroom.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="px-4 py-8 text-center text-slate-400">
                        Belum ada data Checklist Kebersihan Ruang Linen Bersih untuk periode ini.
                      </td>
                    </tr>
                  ) : (
                    filteredCleanroom.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 font-mono whitespace-nowrap">
                          {r.date}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 whitespace-nowrap font-medium">
                          {r.shift}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 font-mono">
                          {r.cleaningTime || '-'}
                        </td>
                        {CLEANROOM_FIELDS.map((f) => (
                          <td
                            key={f.key}
                            className={`px-2 py-2 border border-slate-200/80 dark:border-slate-800 text-center font-bold ${
                              r[f.key] === '✓'
                                ? 'text-emerald-600'
                                : r[f.key] === 'X'
                                  ? 'text-rose-600 bg-rose-50/60 dark:bg-rose-950/20'
                                  : 'text-slate-400'
                            }`}
                          >
                            {r[f.key] || '-'}
                          </td>
                        ))}
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800">
                          {r.operativeParaf || '-'}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800">
                          {r.pengawasParaf || '-'}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800">
                          {r.unitParaf || '-'}
                        </td>
                        {(canEdit || canDelete) && (
                          <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleEditCleanroom(r)}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCleanroom(r.id)}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer Keterangan sesuai Form MHKN/FMS-GA/027/2024/00 */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 grid grid-cols-1 md:grid-cols-3 gap-4 text-[11px] text-slate-600 dark:text-slate-300">
              <div className="md:col-span-2 space-y-1">
                <div className="font-bold text-slate-800 dark:text-slate-100">Keterangan:</div>
                <div className="flex items-center gap-4">
                  <span>
                    <strong className="text-emerald-600">✓</strong> = Bersih
                  </span>
                  <span>
                    <strong className="text-rose-600">X</strong> = Kotor
                  </span>
                </div>
                <ol className="list-decimal list-inside space-y-0.5 pt-1">
                  <li>Pembersihan dan pengecekan ruangan dilakukan setiap hari pada setiap shift.</li>
                  <li>
                    Operative memberi tanda (✓) atau (X) setelah melakukan pembersihan dan pengawas memberi paraf setelah selesai dicek.
                  </li>
                  <li>
                    Jika ruangan kotor harus segera dibersihkan dan setelah bersih langsung diberi tanda (✓).
                  </li>
                </ol>
              </div>
              <div className="flex flex-col justify-between md:items-end text-left md:text-right">
                <div className="space-y-6">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">Mengetahui,</div>
                  <div className="border-b border-slate-400 w-44 md:ml-auto" />
                </div>
                <div className="font-mono text-[10px] text-slate-400 mt-3">
                  MHKN/FMS-GA/027/2024/00
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB MENU 3: CHECKLIST VENDOR LAUNDRY                                  */}
      {/* ===================================================================== */}
      {activeTab === 'div-linen-vendor' && (
        <div className="space-y-5">
          {/* KPI Ringkas Vendor Laundry */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Kunjungan Vendor</div>
              <div className="text-2xl font-bold font-mono text-[#0B2C5F] dark:text-white mt-1">
                {vendorStats.total}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Kepatuhan APD Vendor</div>
              <div className="text-2xl font-bold font-mono text-emerald-600 mt-1">
                {vendorStats.apdRate}%
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Total Jumlah Hutang</div>
              <div className="text-2xl font-bold font-mono text-amber-600 mt-1">
                {vendorStats.totalDebt}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Total Jumlah Retur</div>
              <div className="text-2xl font-bold font-mono text-rose-600 mt-1">
                {vendorStats.totalRetur}
              </div>
            </div>
          </div>

          {canCreate && (
            <form
              onSubmit={handleSaveVendor}
              className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                    {editingVendorId ? 'Edit Ceklis Vendor Laundry' : 'CEKLIS VENDOR LAUNDRY'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Catat kedatangan, kelengkapan APD vendor, jumlah hutang &amp; retur, jam pulang, serta paraf serah terima.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setVcApd({
                        apdApron: '✓',
                        apdMasker: '✓',
                        apdHandscoon: '✓',
                        apdAlasKaki: '✓',
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold"
                  >
                    <Check className="w-3.5 h-3.5" /> Semua APD Sesuai (✓)
                  </button>
                  {editingVendorId && (
                    <button
                      type="button"
                      onClick={resetVendorForm}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Batal
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Tanggal *</label>
                  <input
                    type="date"
                    required
                    value={vcDate}
                    onChange={(e) => setVcDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Jam Kedatangan</label>
                  <input
                    type="time"
                    value={vcArrival}
                    onChange={(e) => setVcArrival(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Jam Pulang</label>
                  <input
                    type="time"
                    value={vcDeparture}
                    onChange={(e) => setVcDeparture(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Jumlah Hutang</label>
                  <input
                    type="number"
                    min={0}
                    value={vcDebtQty}
                    onChange={(e) => setVcDebtQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Jumlah Retur</label>
                  <input
                    type="number"
                    min={0}
                    value={vcReturnQty}
                    onChange={(e) => setVcReturnQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>

              {/* APD Group */}
              <div>
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2">
                  Pemeriksaan APD Petugas Vendor
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {VENDOR_APD_FIELDS.map((f) => (
                    <div
                      key={f.key}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {f.label}
                      </span>
                      <CheckMarkToggle
                        compact
                        value={vcApd[f.key]}
                        onChange={(val) => setVcApd((prev) => ({ ...prev, [f.key]: val }))}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Paraf — Linen Central MHKN</label>
                  <input
                    type="text"
                    value={vcParafLinen}
                    onChange={(e) => setVcParafLinen(e.target.value)}
                    placeholder="Nama / paraf petugas Linen Central"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Paraf — Vendor Laundry</label>
                  <input
                    type="text"
                    value={vcParafVendor}
                    onChange={(e) => setVcParafVendor(e.target.value)}
                    placeholder="Nama / paraf petugas Vendor"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Keterangan</label>
                  <input
                    type="text"
                    value={vcNotes}
                    onChange={(e) => setVcNotes(e.target.value)}
                    placeholder="Catatan tambahan (opsional)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2C5F] hover:bg-[#14438A] text-white text-xs font-semibold"
                >
                  <Save className="w-3.5 h-3.5" />
                  {editingVendorId ? 'Simpan Perubahan' : 'Simpan Ceklis Vendor'}
                </button>
              </div>
            </form>
          )}

          {/* Tabel Checklist Vendor Laundry */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Bulan:</label>
                <input
                  type="month"
                  value={vcMonthFilter}
                  onChange={(e) => setVcMonthFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
                {vcMonthFilter && (
                  <button
                    type="button"
                    onClick={() => setVcMonthFilter('')}
                    className="text-[11px] text-blue-600 hover:underline"
                  >
                    Tampilkan Semua Bulan
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Ceklis-Vendor-Laundry-${vcMonthFilter || 'Semua'}`,
                    `CEKLIS VENDOR LAUNDRY (${vcMonthFilter ? formatMonthLabel(vcMonthFilter) : 'Semua Bulan'})`,
                    [
                      'Tanggal',
                      'Jam Kedatangan',
                      'APD - Apron',
                      'APD - Masker',
                      'APD - Handscoon',
                      'APD - Alas Kaki Tertutup',
                      'Jumlah Hutang',
                      'Jumlah Retur',
                      'Jam Pulang',
                      'Paraf Linen Central MHKN',
                      'Paraf Vendor Laundry',
                      'Keterangan',
                    ],
                    filteredVendorRecords.map((r) => ({
                      Tanggal: r.date,
                      'Jam Kedatangan': r.arrivalTime || '-',
                      'APD - Apron': r.apdApron || '-',
                      'APD - Masker': r.apdMasker || '-',
                      'APD - Handscoon': r.apdHandscoon || '-',
                      'APD - Alas Kaki Tertutup': r.apdAlasKaki || '-',
                      'Jumlah Hutang': r.debtQty,
                      'Jumlah Retur': r.returnQty,
                      'Jam Pulang': r.departureTime || '-',
                      'Paraf Linen Central MHKN': r.parafLinenCentral || '-',
                      'Paraf Vendor Laundry': r.parafVendor || '-',
                      Keterangan: r.notes || '-',
                    })),
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" /> Export Excel
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th rowSpan={2} className="px-2.5 py-2 border border-slate-200 dark:border-slate-800 font-semibold">
                      Tanggal
                    </th>
                    <th rowSpan={2} className="px-2.5 py-2 border border-slate-200 dark:border-slate-800 font-semibold">
                      Jam Kedatangan
                    </th>
                    <th colSpan={4} className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      APD
                    </th>
                    <th rowSpan={2} className="px-2.5 py-2 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      Jumlah Hutang
                    </th>
                    <th rowSpan={2} className="px-2.5 py-2 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      Jumlah Retur
                    </th>
                    <th rowSpan={2} className="px-2.5 py-2 border border-slate-200 dark:border-slate-800 font-semibold">
                      Jam Pulang
                    </th>
                    <th colSpan={2} className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      Paraf
                    </th>
                    <th rowSpan={2} className="px-2.5 py-2 border border-slate-200 dark:border-slate-800 font-semibold">
                      Keterangan
                    </th>
                    {(canEdit || canDelete) && (
                      <th rowSpan={2} className="px-2.5 py-2 border border-slate-200 dark:border-slate-800 font-semibold text-right">
                        Aksi
                      </th>
                    )}
                  </tr>
                  <tr>
                    {VENDOR_APD_FIELDS.map((f) => (
                      <th
                        key={f.key}
                        className="px-2 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center"
                      >
                        {f.label}
                      </th>
                    ))}
                    <th className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      Linen Central MHKN
                    </th>
                    <th className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-800 font-semibold text-center">
                      Vendor Laundry
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredVendorRecords.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="px-4 py-8 text-center text-slate-400">
                        Belum ada data Ceklis Vendor Laundry untuk periode ini.
                      </td>
                    </tr>
                  ) : (
                    filteredVendorRecords.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 font-mono whitespace-nowrap">
                          {r.date}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 font-mono">
                          {r.arrivalTime || '-'}
                        </td>
                        {VENDOR_APD_FIELDS.map((f) => (
                          <td
                            key={f.key}
                            className={`px-2 py-2 border border-slate-200/80 dark:border-slate-800 text-center font-bold ${
                              r[f.key] === '✓'
                                ? 'text-emerald-600'
                                : r[f.key] === 'X'
                                  ? 'text-rose-600 bg-rose-50/60 dark:bg-rose-950/20'
                                  : 'text-slate-400'
                            }`}
                          >
                            {r[f.key] || '-'}
                          </td>
                        ))}
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 text-center font-mono">
                          {r.debtQty}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 text-center font-mono">
                          {r.returnQty}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 font-mono">
                          {r.departureTime || '-'}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800">
                          {r.parafLinenCentral || '-'}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800">
                          {r.parafVendor || '-'}
                        </td>
                        <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                          {r.notes || '-'}
                        </td>
                        {(canEdit || canDelete) && (
                          <td className="px-2.5 py-2 border border-slate-200/80 dark:border-slate-800 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleEditVendor(r)}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteVendor(r.id)}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center gap-5 text-[11px] text-slate-600 dark:text-slate-300">
              <span>
                <strong className="text-emerald-600">✓</strong> Jika APD yang di pakai sesuai
              </span>
              <span>
                <strong className="text-rose-600">X</strong> Jika APD yang di pakai tidak sesuai
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB MENU 4: TEMUAN LINEN                                              */}
      {/* ===================================================================== */}
      {activeTab === 'div-linen-damage' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Total Temuan Linen</div>
              <div className="text-2xl font-bold font-mono text-[#0B2C5F] dark:text-white mt-1">
                {findingRecords.length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Status Open</div>
              <div className="text-2xl font-bold font-mono text-rose-600 mt-1">
                {findingRecords.filter((f) => f.status === 'Open').length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Proses Penggantian</div>
              <div className="text-2xl font-bold font-mono text-amber-600 mt-1">
                {findingRecords.filter((f) => f.status === 'Proses Penggantian').length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">Selesai</div>
              <div className="text-2xl font-bold font-mono text-emerald-600 mt-1">
                {findingRecords.filter((f) => f.status === 'Selesai').length}
              </div>
            </div>
          </div>

          {canCreate && (
            <form
              onSubmit={handleSaveFinding}
              className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                    {editingFindingId ? 'Edit Temuan Linen' : 'Form Pencatatan Temuan Linen'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Catat temuan kerusakan, noda/spotting, lembab/berbau, lecek, atau kekurangan pengiriman linen beserta foto bukti.
                  </p>
                </div>
                {editingFindingId && (
                  <button
                    type="button"
                    onClick={resetFindingForm}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Batal
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Tanggal Temuan *</label>
                  <input
                    type="date"
                    required
                    value={fnDate}
                    onChange={(e) => setFnDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Unit / Ruangan *</label>
                  <input
                    type="text"
                    required
                    value={fnUnitRoom}
                    onChange={(e) => setFnUnitRoom(e.target.value)}
                    placeholder="Contoh: ICU, IGD, Rawat Inap Lt.6"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Jenis Linen *</label>
                  <input
                    type="text"
                    required
                    value={fnLinenType}
                    onChange={(e) => setFnLinenType(e.target.value)}
                    placeholder="Contoh: Sprei, Sarung Bantal, Selimut, C. Biru L"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Kategori Temuan</label>
                  <select
                    value={fnCategory}
                    onChange={(e) => setFnCategory(e.target.value as LinenFindingRecord['category'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {FINDING_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Jumlah (Pcs)</label>
                  <input
                    type="number"
                    min={1}
                    value={fnQty}
                    onChange={(e) => setFnQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Tindakan / Penggantian</label>
                  <input
                    type="text"
                    value={fnActionTaken}
                    onChange={(e) => setFnActionTaken(e.target.value)}
                    placeholder="Contoh: Retur vendor / ganti linen baru"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Status</label>
                  <select
                    value={fnStatus}
                    onChange={(e) => setFnStatus(e.target.value as LinenFindingRecord['status'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="Open">Open</option>
                    <option value="Proses Penggantian">Proses Penggantian</option>
                    <option value="Selesai">Selesai</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Keterangan</label>
                  <input
                    type="text"
                    value={fnNotes}
                    onChange={(e) => setFnNotes(e.target.value)}
                    placeholder="Detail temuan tambahan"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              {/* Foto Bukti Temuan */}
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold">Foto Bukti Temuan</label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFnCameraOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#14438A]"
                  >
                    <Camera className="w-3.5 h-3.5" /> Ambil Foto Kamera
                  </button>
                  <button
                    type="button"
                    disabled={fnCompressing}
                    onClick={() => fnGalleryRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    {fnCompressing ? 'Mengompresi...' : 'Pilih Dari Galeri'}
                  </button>
                  <input
                    ref={fnGalleryRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleFindingGalleryUpload}
                    className="hidden"
                  />
                  <span className="text-[11px] text-slate-500">
                    {fnPhotos.length} foto terlampir (auto-compress)
                  </span>
                </div>
                {fnPhotos.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
                    {fnPhotos.map((p, idx) => (
                      <div
                        key={`${p.fileName}-${idx}`}
                        className="relative aspect-square rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
                      >
                        <img
                          src={p.dataUrl}
                          alt={p.fileName}
                          onClick={() => setPhotoViewer([p])}
                          className="w-full h-full object-cover cursor-pointer"
                        />
                        <button
                          type="button"
                          onClick={() => setFnPhotos((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute top-1 right-1 p-1 rounded-full bg-rose-600 text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2C5F] hover:bg-[#14438A] text-white text-xs font-semibold"
                >
                  <Save className="w-3.5 h-3.5" />
                  {editingFindingId ? 'Simpan Perubahan' : 'Simpan Temuan Linen'}
                </button>
              </div>
            </form>
          )}

          {/* Tabel Temuan Linen */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[200px] flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={findingSearch}
                    onChange={(e) => setFindingSearch(e.target.value)}
                    placeholder="Cari kode, unit, jenis linen, kategori..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                </div>
                <select
                  value={findingStatusFilter}
                  onChange={(e) => setFindingStatusFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                >
                  <option value="ALL">Semua Status</option>
                  <option value="Open">Open</option>
                  <option value="Proses Penggantian">Proses Penggantian</option>
                  <option value="Selesai">Selesai</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Temuan-Linen',
                    'REKAP TEMUAN LINEN & LAUNDRY MHKN',
                    [
                      'Kode',
                      'Tanggal',
                      'Unit / Ruangan',
                      'Jenis Linen',
                      'Kategori Temuan',
                      'Jumlah (Pcs)',
                      'Tindakan / Penggantian',
                      'Status',
                      'Keterangan',
                      'Pelapor',
                    ],
                    filteredFindings.map((r) => ({
                      Kode: r.findingCode,
                      Tanggal: r.findingDate,
                      'Unit / Ruangan': r.unitRoom,
                      'Jenis Linen': r.linenType,
                      'Kategori Temuan': r.category,
                      'Jumlah (Pcs)': r.qty,
                      'Tindakan / Penggantian': r.actionTaken || '-',
                      Status: r.status,
                      Keterangan: r.notes || '-',
                      Pelapor: r.reportedBy,
                    })),
                    { generatedBy: userName },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" /> Export Excel
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Kode &amp; Tanggal</th>
                    <th className="px-3 py-2.5 font-semibold">Unit / Ruangan</th>
                    <th className="px-3 py-2.5 font-semibold">Jenis Linen &amp; Kategori</th>
                    <th className="px-3 py-2.5 font-semibold text-center">Qty</th>
                    <th className="px-3 py-2.5 font-semibold">Tindakan / Keterangan</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredFindings.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        Belum ada data Temuan Linen.
                      </td>
                    </tr>
                  ) : (
                    filteredFindings.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-3 py-2.5">
                          <div className="font-mono font-bold text-[#0B2C5F] dark:text-sky-400">
                            {r.findingCode}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">{r.findingDate}</div>
                        </td>
                        <td className="px-3 py-2.5 font-medium">{r.unitRoom}</td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-white">{r.linenType}</div>
                          <div className="text-[11px] text-slate-500">{r.category}</div>
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono font-bold">{r.qty}</td>
                        <td className="px-3 py-2.5">
                          <div>{r.actionTaken || '-'}</div>
                          {r.notes && <div className="text-[11px] text-slate-500">{r.notes}</div>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              r.status === 'Selesai'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : r.status === 'Proses Penggantian'
                                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {r.photos?.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setPhotoViewer(r.photos)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold"
                                title="Lihat Foto Bukti"
                              >
                                <Eye className="w-3.5 h-3.5" /> {r.photos.length}
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleEditFinding(r)}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteFinding(r.id)}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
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
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB MENU 5: SERVICE LEVEL AGREEMENT LAUNDRY (SLA)                     */}
      {/* ===================================================================== */}
      {activeTab === 'div-linen-sla' && (
        <div className="space-y-5">
          {/* Header Metadata & Action Bar */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                  SERVICE LEVEL AGREEMENT LAUNDRY (SLA)
                </h2>
                <p className="text-[11px] text-slate-500">
                  Evaluasi 4 Target Strategis (9 KPI · Bobot Total 100% · Target Bulanan 90%).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportSlaExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
                </button>
                <button
                  type="button"
                  onClick={resetSlaForm}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset 100%
                </button>
                {canCreate && (
                  <button
                    type="button"
                    onClick={handleSaveSla}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2C5F] hover:bg-[#14438A] text-white text-xs font-semibold"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {editingSlaId ? 'Perbarui Evaluasi SLA' : 'Simpan Evaluasi SLA'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">AREA</label>
                <input
                  type="text"
                  value={slaArea}
                  onChange={(e) => setSlaArea(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">OUTSOURCE / VENDOR</label>
                <input
                  type="text"
                  value={slaVendor}
                  onChange={(e) => setSlaVendor(e.target.value)}
                  placeholder="Nama PT / Vendor Laundry"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Periode</label>
                <input
                  type="month"
                  value={slaPeriod}
                  onChange={(e) => setSlaPeriod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Management Fee / Tagihan (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={slaFee}
                  onChange={(e) => setSlaFee(e.target.value)}
                  placeholder="Opsional untuk hitung nominal pinalti"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            {/* Ringkasan Skor & Pinalti */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">Total Pencapaian</div>
                <div
                  className={`text-2xl font-bold font-mono mt-0.5 ${
                    slaSummary.totalScore >= 90
                      ? 'text-emerald-600'
                      : slaSummary.totalScore >= 70
                        ? 'text-amber-600'
                        : 'text-rose-600'
                  }`}
                >
                  {slaSummary.totalScore}%{' '}
                  <span className="text-xs font-normal text-slate-400">/ {slaSummary.totalWeight}%</span>
                </div>
              </div>
              <div className="rounded-xl p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">Target Pekerjaan Per Bulan</div>
                <div className="text-2xl font-bold font-mono text-[#0B2C5F] dark:text-sky-400 mt-0.5">
                  {slaSummary.targetScore}%
                </div>
              </div>
              <div className="rounded-xl p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500">Pinalty</div>
                <div
                  className={`text-2xl font-bold font-mono mt-0.5 ${
                    slaSummary.penaltyPercent > 0 ? 'text-rose-600' : 'text-emerald-600'
                  }`}
                >
                  {slaSummary.penaltyPercent}%
                  {slaSummary.penaltyAmount > 0 && (
                    <span className="block text-xs font-semibold text-rose-600">
                      {formatIdr(slaSummary.penaltyAmount)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Tabel KPI SLA Laundry */}
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-lime-500/85 dark:bg-emerald-900/70 text-slate-900 dark:text-white">
                  <tr>
                    <th className="px-2.5 py-2.5 border border-slate-300 dark:border-slate-700 font-bold text-center w-10">
                      NO
                    </th>
                    <th className="px-3 py-2.5 border border-slate-300 dark:border-slate-700 font-bold w-64">
                      TARGET STRATEGIS
                    </th>
                    <th className="px-3 py-2.5 border border-slate-300 dark:border-slate-700 font-bold">
                      KEY PERFORMANCE INDICATOR
                    </th>
                    <th className="px-3 py-2.5 border border-slate-300 dark:border-slate-700 font-bold text-center w-36">
                      TARGET
                    </th>
                    <th className="px-2.5 py-2.5 border border-slate-300 dark:border-slate-700 font-bold text-center w-20">
                      BOBOT %
                    </th>
                    <th className="px-3 py-2.5 border border-slate-300 dark:border-slate-700 font-bold text-center w-36">
                      KETERANGAN
                    </th>
                    <th className="px-3 py-2.5 border border-slate-300 dark:border-slate-700 font-bold text-center w-32">
                      PENCAPAIAN (%)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {LINEN_SLA_KPIS.map((item, idx) => {
                    const isFirstInGroup =
                      idx === 0 || LINEN_SLA_KPIS[idx - 1].groupNo !== item.groupNo;
                    const rowSpan = slaGroupRowSpans.get(item.groupNo) ?? 1;
                    const val = slaAchievements[item.id] ?? 0;

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        {isFirstInGroup && (
                          <td
                            rowSpan={rowSpan}
                            className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 text-center font-bold align-middle"
                          >
                            {item.groupNo}
                          </td>
                        )}
                        {isFirstInGroup && (
                          <td
                            rowSpan={rowSpan}
                            className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 align-top"
                          >
                            <div className="font-bold text-slate-900 dark:text-white">
                              {item.targetStrategis}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                              {item.targetStrategisDesc}
                            </p>
                          </td>
                        )}
                        <td className="px-3 py-2.5 border border-slate-200 dark:border-slate-800">
                          {item.subLabel && (
                            <div className="text-[11px] font-bold text-[#0B2C5F] dark:text-sky-400 mb-0.5">
                              {item.subLabel}
                            </div>
                          )}
                          <div>{item.kpi}</div>
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center">
                          {item.target}
                        </td>
                        <td className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 text-center font-mono font-bold">
                          {item.weight}%
                        </td>
                        <td className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center text-[11px] text-slate-600 dark:text-slate-300">
                          {item.keterangan}
                        </td>
                        <td className="px-3 py-2 border border-slate-200 dark:border-slate-800 text-center">
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={item.weight}
                              step={0.5}
                              disabled={!canCreate}
                              value={val}
                              onChange={(e) => {
                                const raw = Number(e.target.value);
                                const clamped = Number.isNaN(raw)
                                  ? 0
                                  : Math.max(0, Math.min(item.weight, raw));
                                setSlaAchievements((prev) => ({ ...prev, [item.id]: clamped }));
                              }}
                              className="w-16 px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-center font-bold"
                            />
                            <span className="text-[11px] text-slate-500">%</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-100/90 dark:bg-slate-900/90 font-bold">
                  <tr>
                    <td
                      colSpan={4}
                      className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center"
                    >
                      TOTAL
                    </td>
                    <td className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 text-center font-mono">
                      {slaSummary.totalWeight}%
                    </td>
                    <td className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center">
                      Pencapaian
                    </td>
                    <td className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center font-mono text-[#0B2C5F] dark:text-sky-400">
                      {slaSummary.totalScore}%
                    </td>
                  </tr>
                  <tr>
                    <td
                      colSpan={4}
                      className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center"
                    >
                      Target pekerjaan perbulan :
                    </td>
                    <td className="px-2.5 py-2.5 border border-slate-200 dark:border-slate-800 text-center font-mono">
                      {slaSummary.targetScore}%
                    </td>
                    <td className="px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center">
                      Pinalty
                    </td>
                    <td
                      className={`px-3 py-2.5 border border-slate-200 dark:border-slate-800 text-center font-mono ${
                        slaSummary.penaltyPercent > 0 ? 'text-rose-600' : 'text-emerald-600'
                      }`}
                    >
                      {slaSummary.penaltyPercent}%
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Catatan & Rekomendasi Otomatis */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold mb-1">Catatan :</label>
                <textarea
                  rows={3}
                  value={slaNotes}
                  onChange={(e) => setSlaNotes(e.target.value)}
                  placeholder="Catatan evaluasi bulanan vendor laundry..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <div className="font-bold text-[#0B2C5F] dark:text-sky-300">
                  Rekomendasi Evaluasi Otomatis
                </div>
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  {slaSummary.recommendation}
                </p>
                <ul className="list-disc list-inside space-y-0.5 pt-1 text-[10.5px] text-slate-500">
                  <li>Skor ≥ 90%: Kontrak berlanjut tanpa penalti.</li>
                  <li>Skor 70% – 89%: Potongan pinalti sesuai selisih dari target 90% &amp; pembinaan.</li>
                  <li>Skor &lt; 70%: Surat teguran &amp; rekomendasi evaluasi/pemutusan kerja sama.</li>
                </ul>
              </div>
            </div>

            {/* Blok Tanda Tangan sesuai Form SLA Laundry */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
              <div className="text-xs font-bold text-[#0B2C5F] dark:text-white">
                Pengesahan Dokumen SLA Laundry
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Dibuat Oleh — Ka. Unit GA</label>
                  <input
                    type="text"
                    value={slaPreparedBy}
                    onChange={(e) => setSlaPreparedBy(e.target.value)}
                    placeholder="Nama Ka. Unit GA"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">PT. / Perwakilan Vendor</label>
                  <input
                    type="text"
                    value={slaVendorRep}
                    onChange={(e) => setSlaVendorRep(e.target.value)}
                    placeholder="Nama perwakilan PT vendor"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Disetujui — Ka. Dept. FMS GA</label>
                  <input
                    type="text"
                    value={slaKaDept}
                    onChange={(e) => setSlaKaDept(e.target.value)}
                    placeholder="Nama Ka. Dept. FMS GA"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Disetujui — Ka. Div. FMS GA</label>
                  <input
                    type="text"
                    value={slaKaDiv}
                    onChange={(e) => setSlaKaDiv(e.target.value)}
                    placeholder="Nama Ka. Div. FMS GA"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Disetujui — Ketua Komite Mutu</label>
                  <input
                    type="text"
                    value={slaKetuaMutu}
                    onChange={(e) => setSlaKetuaMutu(e.target.value)}
                    placeholder="Nama Ketua Komite Mutu"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Disetujui — Direktur MHKN</label>
                  <input
                    type="text"
                    value={slaDirektur}
                    onChange={(e) => setSlaDirektur(e.target.value)}
                    placeholder="Nama Direktur MHKN"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Riwayat Evaluasi SLA Laundry */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-[#0B2C5F] dark:text-sky-400" />
                <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                  Riwayat Evaluasi SLA Laundry ({slaRecords.length})
                </h3>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Periode</th>
                    <th className="px-4 py-2.5 font-semibold">Area &amp; Vendor</th>
                    <th className="px-4 py-2.5 font-semibold text-center">Pencapaian</th>
                    <th className="px-4 py-2.5 font-semibold text-center">Pinalty</th>
                    <th className="px-4 py-2.5 font-semibold">Catatan</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {slaRecords.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        Belum ada riwayat evaluasi SLA Laundry tersimpan.
                      </td>
                    </tr>
                  ) : (
                    slaRecords.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-2.5 font-semibold">{formatMonthLabel(rec.period)}</td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {rec.outsourceVendor || '-'}
                          </div>
                          <div className="text-[11px] text-slate-500">Area: {rec.area}</div>
                        </td>
                        <td className="px-4 py-2.5 text-center font-mono font-bold text-[#0B2C5F] dark:text-sky-400">
                          {rec.totalScore}%
                        </td>
                        <td className="px-4 py-2.5 text-center font-mono font-bold">
                          <span className={rec.penaltyPercent > 0 ? 'text-rose-600' : 'text-emerald-600'}>
                            {rec.penaltyPercent}%
                          </span>
                          {rec.penaltyAmount > 0 && (
                            <div className="text-[10px] text-rose-500">{formatIdr(rec.penaltyAmount)}</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                          {rec.notes || '-'}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleLoadSlaRecord(rec)}
                              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Muat / Edit
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSlaRecord(rec.id)}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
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
          </div>
        </div>
      )}

      {/* Camera Modal untuk Temuan Linen */}
      <CameraCaptureModal
        open={fnCameraOpen}
        title="Foto Bukti Temuan Linen"
        subtitle="Ambil foto bukti temuan linen langsung melalui kamera terintegrasi (auto-compress)."
        filePrefix="temuan_linen"
        onClose={() => setFnCameraOpen(false)}
        onCapture={handleFindingCameraCapture}
      />

      {/* Photo Lightbox Viewer */}
      {photoViewer && photoViewer.length > 0 && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setPhotoViewer(null)}
        >
          <div
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-[#0B1528] p-5 space-y-3 shadow-2xl my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                Foto Bukti Temuan Linen ({photoViewer.length})
              </h3>
              <button
                type="button"
                onClick={() => setPhotoViewer(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[75vh] overflow-y-auto">
              {photoViewer.map((p, idx) => (
                <div
                  key={`${p.fileName}-${idx}`}
                  className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700"
                >
                  <img
                    src={p.dataUrl}
                    alt={p.fileName}
                    className="w-full h-64 object-contain bg-slate-950/90"
                  />
                  <div className="px-3 py-1.5 text-[11px] text-slate-500 flex items-center justify-between bg-slate-50 dark:bg-slate-900">
                    <span className="truncate">{p.fileName}</span>
                    {p.sizeBytes > 0 && (
                      <span className="font-mono shrink-0 ml-2">{Math.round(p.sizeBytes / 1024)} KB</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
