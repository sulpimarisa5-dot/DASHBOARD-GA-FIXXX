import { Download, History, Plus, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AccessCardRecord,
  CardHistoryRecord,
  DepartmentRecord,
  ErpRoleCode,
  MasterItemRecord,
  ParkingCardRecord,
  RolePermissionEntry,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { hasModulePermission } from '../../../utils/erpLogic';
import { exportRowsToExcel, exportRowsToPdf } from '../../../utils/exportUtils';
import { loadLocalCollection, saveLocalCollection } from '../../../utils/localErpStore';
import { SignaturePad } from '../SignaturePad';

const PARKING_CARD_TYPE_OPTIONS = ['Kartu Parkir Karyawan', 'Kartu Parkir Pasien'] as const;

const REALISASI_COLUMNS = [
  'No. Pendaftaran',
  'Nama Pasien',
  'No. RM',
  'Jenis Kendaraan',
  'Nopol Kendaraan',
  'No. Kartu',
  'Tanggal Penyerahan',
  'Nama Petugas Regist',
  'Tanggal Penerimaan Kembali',
  'Total Hari',
  'Keterangan',
  'Nama Petugas Kasir',
  'Grand Total',
] as const;

function grandTotalParkir(r: Record<string, string>): number {
  const hari = Number(r.totalHari) || 0;
  if (/motor/i.test(r.jenisKendaraan || '')) return 1 * hari * 12000;
  const nopolCount = [r.nopol, r.nopolGanjil, r.nopolGenap].filter(Boolean).length;
  return Math.max(1, Math.min(2, nopolCount)) * hari * 17500;
}

function formatDateDdMmYyyy(iso?: string): string {
  if (!iso) return '-';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatDepositRp(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '-';
  return `Rp ${Number(digits).toLocaleString('id-ID')}`;
}

function formatNopolSummary(r: Record<string, string>): string {
  if (r.jenisKendaraan === 'Mobil' || r.nopolGanjil || r.nopolGenap) {
    const parts = [
      r.nopolGanjil ? `Ganjil: ${r.nopolGanjil}` : '',
      r.nopolGenap ? `Genap: ${r.nopolGenap}` : '',
      r.nopol ? r.nopol : '',
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' | ') : '-';
  }
  return r.nopol || '-';
}

function formatNomorKartuParkir(r: Record<string, string>): string {
  if (r.jenisKendaraan === 'Mobil' || (r.nomorKartu && r.nomorKartu2)) {
    const parts = [
      r.nomorKartu ? `Ganjil: ${r.nomorKartu}` : '',
      r.nomorKartu2 ? `Genap: ${r.nomorKartu2}` : '',
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' | ') : '-';
  }
  const parts = [r.nomorKartu, r.nomorKartu2].filter(Boolean);
  return parts.length > 0 ? parts.join(' | ') : '-';
}

function getDefaultParkingDateTime(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T23:59`;
}

function formatExpirationDisplay(value: string): string {
  if (!value) return '-';
  return value.includes('T') ? value.replace('T', ' ') : value;
}

interface CardsModuleProps {
  kind: 'parking' | 'access';
  section?: 'registrasi' | 'realisasi' | 'audit';
  variant?: 'akses' | 'visitor';
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  departments: DepartmentRecord[];
  masterItems: MasterItemRecord[];
  onChecklistChanged?: () => void | Promise<void>;
}

export function CardsModule({
  kind,
  section = 'registrasi',
  variant = 'akses',
  token,
  roleCode,
  permissions,
  userName,
  departments,
  masterItems,
  onChecklistChanged,
}: CardsModuleProps) {
  const moduleKey = kind === 'parking' ? 'parking-cards' : 'access-cards';
  const [parkingCards, setParkingCards] = useState<ParkingCardRecord[]>([]);
  const [accessCards, setAccessCards] = useState<AccessCardRecord[]>([]);
  const [history, setHistory] = useState<CardHistoryRecord[]>([]);
  const [benefitRecords, setBenefitRecords] = useState<Array<Record<string, string>>>(() =>
    loadLocalCollection<Record<string, string>>('benefitParkirForms'),
  );
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [auditMonth, setAuditMonth] = useState('');
  const [auditHistoryMonth, setAuditHistoryMonth] = useState('');
  const [auditHistoryOpen, setAuditHistoryOpen] = useState(false);
  const [auditDates, setAuditDates] = useState<string[]>(['','','','','']);
  const [auditChoice, setAuditChoice] = useState<'fisik'|'pasien'>('fisik');
  const [accessAudits, setAccessAudits] = useState<Array<Record<string,string>>>(() => loadLocalCollection<Record<string,string>>('accessCardAudits'));
  const [showHistory, setShowHistory] = useState(section === 'audit');
  useEffect(() => { setShowHistory(section === 'audit'); }, [section]);
  const [createOpen, setCreateOpen] = useState(false);
  const [choiceOpen, setChoiceOpen] = useState(false);
  const [sigView, setSigView] = useState<Record<string, string> | null>(null);
  const [registrasiMode, setRegistrasiMode] = useState<'penambahan' | 'kehilangan'>('penambahan');
  const [jenisKendaraan, setJenisKendaraan] = useState('');
  const [tanggalSerahTerima, setTanggalSerahTerima] = useState('');
  const [kehilanganList, setKehilanganList] = useState<string[]>(['']);
  const [namaSerah, setNamaSerah] = useState('');
  const [ttdSerah, setTtdSerah] = useState('');
  const [namaTerima, setNamaTerima] = useState('');
  const [ttdTerima, setTtdTerima] = useState('');
  const [actionCard, setActionCard] = useState<(ParkingCardRecord | AccessCardRecord) | null>(null);
  const [actionType, setActionType] = useState<'activate' | 'deactivate' | 'block' | 'lost' | 'return' | 'replace' | 'update_level'>('activate');
  const [actionNotes, setActionNotes] = useState('');
  const [replacementNum, setReplacementNum] = useState('');
  const [newAccessLevel, setNewAccessLevel] = useState('');
  const [newAccessLoc, setNewAccessLoc] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Create form
  const [cardNumber, setCardNumber] = useState('');
  const [holderName, setHolderName] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [unitName, setUnitName] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [cardType, setCardType] = useState<string>(PARKING_CARD_TYPE_OPTIONS[0]);
  const [accessLevel, setAccessLevel] = useState('Level 3 — Area Umum & Kantor GA');
  const [accessLocation, setAccessLocation] = useState('Gedung Utama');
  const [expirationDate, setExpirationDate] = useState(() =>
    kind === 'parking' ? getDefaultParkingDateTime() : '2027-11-30',
  );
  const [notes, setNotes] = useState('');

  const canCreate = hasModulePermission(roleCode, permissions, moduleKey, 'create');
  const canEdit = hasModulePermission(roleCode, permissions, moduleKey, 'edit');

  const accessLevelOptions = masterItems.filter((m) => m.categoryType === 'access_level');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setBenefitRecords(loadLocalCollection<Record<string, string>>('benefitParkirForms'));
      if (kind === 'parking') {
        const res = await erpApi.getParkingCards(token);
        setParkingCards(res.cards);
        setHistory(res.history);
      } else {
        const res = await erpApi.getAccessCards(token);
        setAccessCards(res.cards);
        setHistory(res.history);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data kartu.');
    } finally {
      setLoading(false);
    }
  }, [kind, token]);

  useEffect(() => {
    load();
    const syncBenefitRecords = () => {
      setBenefitRecords(loadLocalCollection<Record<string, string>>('benefitParkirForms'));
    };
    const onMutated = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (source === 'benefitParkirForms') {
        syncBenefitRecords();
        return;
      }
      if (source === 'firestore-remote' || source === 'broadcast-remote') {
        syncBenefitRecords();
        void load();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncBenefitRecords();
      }
    };
    window.addEventListener('mhkn-ga-data-mutated', onMutated);
    window.addEventListener('focus', syncBenefitRecords);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('mhkn-ga-data-mutated', onMutated);
      window.removeEventListener('focus', syncBenefitRecords);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  useEffect(() => {
    if (!departmentId && departments[0]) setDepartmentId(departments[0].id);
  }, [departments, departmentId]);

  const rows = kind === 'parking' ? parkingCards : accessCards.filter((c) => variant === 'visitor' ? (c.notes || '').includes('[Kartu Visitor]') : !(c.notes || '').includes('[Kartu Visitor]'));

  const filtered = useMemo(() => {
    return rows.filter((c) => {
      const q = search.trim().toLowerCase();
      if (
        q &&
        !c.cardNumber.toLowerCase().includes(q) &&
        !c.holderName.toLowerCase().includes(q) &&
        !c.employeeId.toLowerCase().includes(q) &&
        !c.departmentName.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      return true;
    });
  }, [rows, search, statusFilter]);

  const realisasiParkirRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return benefitRecords
      .filter(
        (r) =>
          r.section === 'pulang' &&
          (r.jenisKartu === 'Kartu Parkir' ||
            r.jenisKartu === 'Kartu Parkir dan Kartu Akses'),
      )
      .filter((r) => (!rangeStart || (r.tanggal || '') >= rangeStart) && (!rangeEnd || (r.tanggal || '') <= rangeEnd))
      .filter((r) => {
        if (!q) return true;
        return [
          r.noPendaftaran,
          r.nama,
          r.noRm,
          r.jenisKendaraan,
          r.nopol,
          r.nopolGanjil,
          r.nopolGenap,
          r.nomorKartu,
          r.nomorKartu2,
          r.noRuangan || r.noKamar,
          r.petugas,
          r.keterangan,
        ].some((val) => (val || '').toLowerCase().includes(q));
      });
  }, [benefitRecords, search, rangeStart, rangeEnd]);

  const openCreateModal = () => {
    setError(null);
    setCardNumber('');
    setHolderName('');
    setEmployeeId('');
    setUnitName('');
    setVehiclePlate('');
    setCardType(PARKING_CARD_TYPE_OPTIONS[0]);
    setExpirationDate(kind === 'parking' ? getDefaultParkingDateTime() : '2027-11-30');
    setNotes(''); setJenisKendaraan(''); setTanggalSerahTerima(''); setKehilanganList(['']); setNamaSerah(''); setTtdSerah(''); setNamaTerima(''); setTtdTerima('');
    setCreateOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (kind === 'parking') {
        const sigs = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
        saveLocalCollection('parkingCardSignatures', [{ id: `sig-${Date.now()}`, cardNumber, mode: registrasiMode, namaSerah, ttdSerah, namaTerima, ttdTerima, tanggalSerahTerima }, ...sigs]);
        await erpApi.createParkingCard(token, {
          cardNumber,
          holderName: namaTerima || holderName,
          employeeId: '-',
          departmentId: '',
          departmentName: jenisKendaraan,
          vehiclePlate: '-',
          cardType: registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan',
          expirationDate: tanggalSerahTerima ? `${tanggalSerahTerima}T23:59` : expirationDate,
          notes: [
            registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan',
            `Jenis Kendaraan: ${jenisKendaraan}`,
            `Tanggal Serah Terima: ${tanggalSerahTerima}`,
            ...(registrasiMode === 'kehilangan' ? kehilanganList.map((v, i) => `Kehilangan ${i + 1}: ${v}`) : []),
            `Pihak Serah: ${namaSerah}`,
            `Penerima: ${namaTerima}`,
          ].join(' | '),
        });
      } else {
        const sigsA = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
        saveLocalCollection('parkingCardSignatures', [{ id: `sig-${Date.now()}`, cardNumber, mode: registrasiMode, variant, namaSerah, ttdSerah, namaTerima, ttdTerima }, ...sigsA]);
        await erpApi.createAccessCard(token, {
          cardNumber,
          holderName: namaTerima || holderName,
          employeeId: '-',
          departmentId,
          accessLevel,
          accessLocation: unitName,
          expirationDate,
          notes: [variant === 'visitor' ? '[Kartu Visitor]' : '[Kartu Akses]', registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan', `Unit: ${unitName}`, ...(registrasiMode === 'kehilangan' ? kehilanganList.map((v, i) => `Kehilangan ${i + 1}: ${v}`) : []), `Pihak Serah: ${namaSerah}`, `Penerima: ${namaTerima}`].join(' | '),
        });
      }
      setCreateOpen(false);
      setCardNumber('');
      setHolderName('');
      setEmployeeId('');
      setUnitName('');
      setVehiclePlate('');
      setNotes('');
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menerbitkan kartu.');
    }
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionCard) return;
    setError(null);
    try {
      const payload = {
        action: actionType,
        notes: actionNotes,
        replacementCardNumber: replacementNum,
        accessLevel: newAccessLevel,
        accessLocation: newAccessLoc,
      };
      if (kind === 'parking') {
        await erpApi.actionParkingCard(token, actionCard.id, payload);
      } else {
        await erpApi.actionAccessCard(token, actionCard.id, payload);
      }
      setActionCard(null);
      setActionNotes('');
      setReplacementNum('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status kartu.');
    }
  };

  const statusColor = (status: string) => {
    if (status === 'Active') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300';
    if (status === 'Blocked') return 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300';
    if (status === 'Lost') return 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300';
    if (status === 'Returned') return 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300';
    return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
  };

  const handleExport = () => {
    if (kind === 'parking' && section === 'realisasi') {
      exportRowsToExcel(
        'Realisasi-Kartu-Parkir-Pasien-Pulang',
        'Realisasi Kartu Parkir (Data Pasien Pulang)',
        [...REALISASI_COLUMNS],
        realisasiParkirRecords.map((r) => ({
          'No. Pendaftaran': r.noPendaftaran || '',
          'Nama Pasien': r.nama || '',
          'No. RM': r.noRm || '',
          'Jenis Kendaraan': r.jenisKendaraan || '',
          'Nopol Kendaraan': formatNopolSummary(r) === '-' ? '' : formatNopolSummary(r),
          'No. Kartu': formatNomorKartuParkir(r) === '-' ? '' : formatNomorKartuParkir(r),
          'Tanggal Penyerahan': formatDateDdMmYyyy(r.tanggal),
          'Nama Petugas Regist': r.petugas || '',
          'Tanggal Penerimaan Kembali': formatDateDdMmYyyy(r.tanggalPenerimaanKembali),
          'Total Hari': r.totalHari || '',
          Keterangan: r.keterangan || '',
          'Nama Petugas Kasir': r.namaPetugasKasir || '',
          'Grand Total': `Rp ${grandTotalParkir(r).toLocaleString('id-ID')}`,
        })),
        { generatedBy: userName },
      );
    } else if (kind === 'parking') {
      exportRowsToExcel(
        'Laporan-Parking-Card',
        'Laporan Manajemen Kartu Parkir (Parking Card)',
        ['No Kartu', 'Pemegang', 'ID Pegawai / Ruangan', 'Unit', 'Plat Nomor', 'Tipe Kartu', 'Berlaku Sampai', 'Catatan', 'Status'],
        (filtered as ParkingCardRecord[]).map((c) => ({
          'No Kartu': c.cardNumber,
          Pemegang: c.holderName,
          'ID Pegawai / Ruangan': c.employeeId,
          Unit: c.departmentName,
          'Plat Nomor': c.vehiclePlate,
          'Tipe Kartu': c.cardType,
          'Berlaku Sampai': formatExpirationDisplay(c.expirationDate),
          Catatan: c.notes,
          Status: c.status,
        })),
        { generatedBy: userName },
      );
    } else {
      exportRowsToExcel(
        'Laporan-Access-Card',
        'Laporan Manajemen Kartu Akses (Access Card)',
        ['No Kartu', 'Pemegang', 'ID Pegawai', 'Departemen', 'Level Akses', 'Lokasi Akses', 'Masa Berlaku', 'Status'],
        (filtered as AccessCardRecord[]).map((c) => ({
          'No Kartu': c.cardNumber,
          Pemegang: c.holderName,
          'ID Pegawai': c.employeeId,
          Departemen: c.departmentName,
          'Level Akses': c.accessLevel,
          'Lokasi Akses': c.accessLocation,
          'Masa Berlaku': c.expirationDate,
          Status: c.status,
        })),
        { generatedBy: userName },
      );
    }
  };

  return (
    <div className="space-y-5">
      <div
        className={`flex flex-wrap items-center gap-3 ${
          kind === 'parking' && section === 'realisasi' ? 'justify-end' : kind === 'access' && section === 'registrasi' ? 'justify-start' : 'justify-between'
        }`}
      >
        {!(kind === 'parking' && (section === 'realisasi' || section === 'registrasi')) && !(kind === 'access' && section === 'audit') && (
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {section === 'realisasi'
                ? 'Realisasi Kartu Parkir'
                : section === 'audit'
                  ? kind === 'parking'
                    ? 'Audit Kartu Parkir'
                    : variant === 'visitor' ? 'Audit Kartu Visitor' : 'Audit Kartu Akses'
                  : kind === 'parking'
                    ? 'Registrasi Kartu Parkir'
                    : 'Registrasi Kartu Akses'}
            </h1>
            {!(kind === 'access' && section === 'registrasi') && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {kind === 'parking'
                ? 'Registrasi, aktivasi, blokir, pelaporan kartu hilang, dan penggantian kartu parkir.'
                : 'Pengelolaan kartu akses pintu ruangan, level otorisasi area, pengembalian, dan audit riwayat.'}
            </p>
            )}
          </div>
        )}
        <div className="flex items-center gap-2">
          {section !== 'realisasi' && !(kind === 'parking' && section === 'registrasi') && !(kind === 'access' && (section === 'registrasi' || section === 'audit')) && (
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
            >
              <History className="w-3.5 h-3.5" />
              {showHistory ? 'Lihat Daftar Kartu' : `Riwayat (${history.length})`}
            </button>
          )}
          {!(kind === 'parking' && (section === 'realisasi' || section === 'registrasi')) && !(kind === 'access' && (section === 'registrasi' || section === 'audit')) && (
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          )}
          {canCreate && !(kind === 'parking' && (section === 'realisasi' || section === 'registrasi')) && !(kind === 'access' && section === 'audit') && (
            <button
              type="button"
              onClick={() => kind === 'access' ? setChoiceOpen(true) : openCreateModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Registrasi Kartu
            </button>
          )}
        </div>
      </div>

      {choiceOpen && kind === 'access' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setChoiceOpen(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0B1528] p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-sm font-bold">{variant === 'visitor' ? 'Registrasi Kartu Visitor' : 'Registrasi Kartu Akses'}</h2>
            <button type="button" onClick={() => { setChoiceOpen(false); setRegistrasiMode('penambahan'); openCreateModal(); }} className="w-full px-4 py-3 rounded-xl bg-blue-600 text-white text-xs font-bold">Penambahan</button>
            <button type="button" onClick={() => { setChoiceOpen(false); setRegistrasiMode('kehilangan'); openCreateModal(); }} className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">Kehilangan</button>
            <button type="button" onClick={() => setChoiceOpen(false)} className="w-full px-4 py-2 rounded-xl text-xs font-semibold">Batal</button>
          </div>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Status summary */}
      {section === 'registrasi' && (
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          { label: 'Aktif', count: rows.filter((r) => r.status === 'Active').length },
          {
            label: 'Tidak Aktif',
            count: rows.filter((r) => r.status !== 'Active' && r.status !== 'Lost').length,
          },
          { label: 'Hilang', count: rows.filter((r) => r.status === 'Lost').length },
        ].map((item) => (
          <div key={item.label} className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-[11px] text-slate-500">{item.label}</div>
            <div className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-0.5">
              {item.count}
            </div>
          </div>
        ))}
      </div>
      )}
      {kind === 'parking' && section === 'registrasi' && canCreate && (
        <div className="flex justify-start">
          <button type="button" onClick={() => setChoiceOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
            <Plus className="w-3.5 h-3.5" /> Registrasi Kartu
          </button>
        </div>
      )}
      {choiceOpen && kind === 'parking' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setChoiceOpen(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0B1528] p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-sm font-bold">Registrasi Kartu</h2>
            <button type="button" onClick={() => { setChoiceOpen(false); setRegistrasiMode('penambahan'); openCreateModal(); }} className="w-full px-4 py-3 rounded-xl bg-blue-600 text-white text-xs font-bold">Penambahan</button>
            <button type="button" onClick={() => { setChoiceOpen(false); setRegistrasiMode('kehilangan'); openCreateModal(); }} className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">Kehilangan</button>
            <button type="button" onClick={() => setChoiceOpen(false)} className="w-full px-4 py-2 rounded-xl text-xs font-semibold">Batal</button>
          </div>
        </div>
      )}

      {kind === 'parking' && section === 'realisasi' ? (
        <div className="space-y-3">
          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nomor pendaftaran, nama pasien, no. RM, nopol, atau nomor kartu..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <span className="text-xs">-</span>
              <input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <button type="button" onClick={handleExport} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium">
                <Download className="w-3.5 h-3.5" /> Export Excel
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  {REALISASI_COLUMNS.map((col) => (
                    <th key={col} className="px-4 py-3 font-semibold whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {realisasiParkirRecords.length === 0 ? (
                  <tr>
                    <td
                      colSpan={REALISASI_COLUMNS.length}
                      className="px-4 py-8 text-center text-slate-400"
                    >
                      Belum ada data Kartu Parkir dari menu Pasien Pulang.
                    </td>
                  </tr>
                ) : (
                  realisasiParkirRecords.map((r, i) => (
                    <tr
                      key={r.id || `${r.noPendaftaran || ''}-${r.noRm || ''}-${i}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                    >
                      <td className="px-4 py-3 whitespace-nowrap font-mono">{r.noPendaftaran || '-'}</td>
                      <td className="px-4 py-3 whitespace-nowrap font-semibold text-slate-900 dark:text-white">{r.nama || '-'}</td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono">{r.noRm || '-'}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{r.jenisKendaraan || '-'}</td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono">{formatNopolSummary(r)}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{formatNomorKartuParkir(r)}</td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums">{formatDateDdMmYyyy(r.tanggal)}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{r.petugas || '-'}</td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums">{formatDateDdMmYyyy(r.tanggalPenerimaanKembali)}</td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums">{r.totalHari || '-'}</td>
                      <td className="px-4 py-3">{r.keterangan || '-'}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{r.namaPetugasKasir || '-'}</td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums font-semibold">Rp {grandTotalParkir(r).toLocaleString('id-ID')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : !showHistory ? (
        <>
          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  kind === 'parking'
                    ? 'Cari nomor kartu, pemegang, ID pegawai/ruangan, atau unit...'
                    : 'Cari nomor kartu, pemegang, ID pegawai, atau departemen...'
                }
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <select
              aria-label="Filter status kartu"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              <option value="ALL">Semua Status</option>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
              <option value="Blocked">Blocked</option>
              <option value="Lost">Lost</option>
              <option value="Returned">Returned</option>
            </select>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">No. Kartu</th>
                  <th className="px-4 py-3 font-semibold">{kind === 'parking' ? 'Pemegang & ID / Ruangan' : 'Pemegang & ID'}</th>
                  <th className="px-4 py-3 font-semibold">{kind === 'parking' ? 'Unit' : 'Departemen'}</th>
                  <th className="px-4 py-3 font-semibold">{kind === 'parking' ? 'Plat & Tipe' : 'Level & Lokasi Akses'}</th>
                  <th className="px-4 py-3 font-semibold">Berlaku s/d</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Aksi Siklus Kartu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Memuat data kartu...</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Belum ada data kartu tercatat.</td></tr>
                ) : (
                  filtered.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono font-semibold text-blue-600 dark:text-sky-400">{c.cardNumber}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{c.holderName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{c.employeeId}</div>
                      </td>
                      <td className="px-4 py-3">{c.departmentName}</td>
                      <td className="px-4 py-3">
                        {kind === 'parking' ? (
                          <>
                            <div className="font-mono font-semibold">{(c as ParkingCardRecord).vehiclePlate}</div>
                            <div className="text-[11px] text-slate-500">{(c as ParkingCardRecord).cardType}</div>
                          </>
                        ) : (
                          <>
                            <div className="font-medium text-slate-900 dark:text-white">{(c as AccessCardRecord).accessLevel}</div>
                            <div className="text-[11px] text-slate-500">{(c as AccessCardRecord).accessLocation}</div>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono">{formatExpirationDisplay(c.expirationDate)}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusColor(c.status)}`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" onClick={() => setSigView(loadLocalCollection<Record<string, string>>('parkingCardSignatures').find((x) => x.cardNumber === c.cardNumber) || { cardNumber: c.cardNumber })} className="inline-flex items-center gap-1 px-2.5 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold">Lihat TTD</button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionCard(c);
                              setActionType(c.status === 'Active' ? 'block' : 'activate');
                              if (kind === 'access') {
                                setNewAccessLevel((c as AccessCardRecord).accessLevel ?? '');
                                setNewAccessLoc((c as AccessCardRecord).accessLocation ?? '');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Kelola Status
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : kind === 'access' && section === 'audit' ? (
        <div className="space-y-3">
          <div className="flex gap-2">
            <button type="button" onClick={() => setAuditChoice('fisik')} className={`px-4 py-2 rounded-full text-xs font-bold ${auditChoice==='fisik'?'bg-blue-600 text-white':'border border-slate-200 dark:border-slate-700'}`}>Fisik Kartu</button>
            <button type="button" onClick={() => setAuditChoice('pasien')} className={`px-4 py-2 rounded-full text-xs font-bold ${auditChoice==='pasien'?'bg-blue-600 text-white':'border border-slate-200 dark:border-slate-700'}`}>Ada di Pasien</button>
            <button type="button" onClick={() => { const rooms='5001 5002 5003 5005 5006 5007 5008 5009 5010 5011-1 5011-2 5011-3 5011-5 5011-6 5012-1 5012-2 5012-3 5012-5 5012-6 5015 5016 5017 5018 5019 5020 5021 7001 7002 7003 7005 7006-1 7006-2 7007 7008-1 7008-2 7009-1 7009-2 7009-3 7010-1 7010-2 7010-3 7011-1 7011-2 7011-3 7011-5 7011-6 7012-1 7012-2 7015-1 7015-2 7015-3 7015-5 7015-6 7016-1 7016-2 7016-3 7016-5 7016-6 7017 8001 8002 8003 8004 8005 8006 8007 8008 8009 8010 8011-1 8011-2 8012-1 8012-2 8015-1 8015-2 8016-1 8016-2 8017-1 8017-2 8017-3 8018-1 8018-2 8019'.split(' '); const cols=['No.','Nama Kartu',...auditDates.map((d,i)=>`Tgl. ${d||i+1}`)]; const rows=rooms.map((room,idx)=>{ const row: Record<string,string>={'No.':String(idx+1),'Nama Kartu':room}; auditDates.forEach((d,i)=>{ row[`Tgl. ${d||i+1}`]=accessAudits.find((x)=>x.key===`${auditChoice}-${auditMonth}-${d||i+1}-${room}-${i+1}`)?.value||''; }); return row; }); exportRowsToPdf(`Audit-Kartu-Akses-${auditChoice}-${auditMonth||'bulan'}`, `KARTU AKSES — ${auditChoice==='fisik'?'Fisik Kartu':'Ada di Pasien'} — BULAN: ${auditMonth}`, cols, rows, { generatedBy: userName }); }} className="px-4 py-2 rounded-full text-xs font-bold border border-slate-200 dark:border-slate-700">Export PDF</button>
            <button type="button" onClick={() => setAuditHistoryOpen((v)=>!v)} className="px-4 py-2 rounded-full text-xs font-bold border border-slate-200 dark:border-slate-700">Riwayat Daftar Kartu</button>
          </div>
          {auditHistoryOpen && (
            <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2"><label className="text-xs font-semibold">Filter Bulan-Tahun</label><input type="text" value={auditHistoryMonth} onChange={(e)=>setAuditHistoryMonth(e.target.value)} placeholder="Ketik bulan-tahun, contoh 12-2026" className="border rounded-lg px-3 py-2 text-xs" /></div>
              <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr><th className="px-3 py-2 border">Pilihan</th><th className="px-3 py-2 border">Bulan-Tahun</th><th className="px-3 py-2 border">Nama Kartu / Paraf</th><th className="px-3 py-2 border">Tgl.</th><th className="px-3 py-2 border">Isian</th></tr></thead><tbody>
                {accessAudits.filter((x)=>!auditHistoryMonth || x.key.includes(`-${auditHistoryMonth}-`)).map((x)=>{ const parts=x.key.split('-'); return (<tr key={x.key}><td className="px-3 py-2 border">{parts[0]==='fisik'?'Fisik Kartu':'Ada di Pasien'}</td><td className="px-3 py-2 border">{auditHistoryMonth || parts.slice(1,-2).join('-')}</td><td className="px-3 py-2 border">{parts[parts.length-2]}</td><td className="px-3 py-2 border">{parts[parts.length-1]}</td><td className="px-3 py-2 border">{x.value}</td></tr>); })}
              </tbody></table></div>
            </div>
          )}
          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-center text-xs">
              <thead><tr><th colSpan={7} className="px-4 py-2 font-bold bg-orange-100 dark:bg-orange-900/40">KARTU AKSES — {auditChoice==='fisik'?'Fisik Kartu':'Ada di Pasien'}</th></tr>
              <tr className="bg-orange-50 dark:bg-orange-900/20"><th className="px-2 py-2 border">No.</th><th className="px-2 py-2 border">Nama Kartu</th><th colSpan={5} className="px-2 py-2 border">BULAN : <input type="text" value={auditMonth} onChange={(e)=>setAuditMonth(e.target.value)} placeholder="Ketik bulan-tahun, contoh 12-2026" className="border rounded px-1 py-0.5 text-xs w-56" /></th></tr>
              <tr className="bg-orange-50 dark:bg-orange-900/20"><th className="border"></th><th className="border"></th>{[1,2,3,4,5].map((n)=><th key={n} className="px-2 py-2 border text-left">Tgl. <input type="text" inputMode="numeric" value={auditDates[n-1]} onChange={(e)=>setAuditDates(auditDates.map((d,i)=>i===n-1?e.target.value.replace(/\D/g,''):d))} placeholder="Angka" className="border rounded px-1 py-0.5 text-[10px] w-16" /></th>)}</tr></thead>
              <tbody>
                {'5001 5002 5003 5005 5006 5007 5008 5009 5010 5011-1 5011-2 5011-3 5011-5 5011-6 5012-1 5012-2 5012-3 5012-5 5012-6 5015 5016 5017 5018 5019 5020 5021 7001 7002 7003 7005 7006-1 7006-2 7007 7008-1 7008-2 7009-1 7009-2 7009-3 7010-1 7010-2 7010-3 7011-1 7011-2 7011-3 7011-5 7011-6 7012-1 7012-2 7015-1 7015-2 7015-3 7015-5 7015-6 7016-1 7016-2 7016-3 7016-5 7016-6 7017 8001 8002 8003 8004 8005 8006 8007 8008 8009 8010 8011-1 8011-2 8012-1 8012-2 8015-1 8015-2 8016-1 8016-2 8017-1 8017-2 8017-3 8018-1 8018-2 8019'.split(' ').map((room, idx) => (<tr key={room}><td className="px-2 py-1 border">{idx+1}</td><td className={`px-2 py-1 border font-semibold ${room.startsWith('5')?'bg-slate-200 dark:bg-slate-700':room.startsWith('7')?'bg-sky-200 dark:bg-sky-800':'bg-red-300 dark:bg-red-800'}`}>{room}</td>{[1,2,3,4,5].map((n)=>{ const key=`${auditChoice}-${auditMonth}-${auditDates[n-1]||n}-${room}-${n}`; const val=accessAudits.find((x)=>x.key===key)?.value||''; return (<td key={n} className="border p-0"><input type="text" inputMode="numeric" value={val==='✓'?'':val} onChange={(e)=>{ const v=e.target.value.replace(/\D/g,''); const next=[...accessAudits.filter((x)=>x.key!==key), ...(v?[{key,value:v}]:[])]; setAccessAudits(next); saveLocalCollection('accessCardAudits',next); }} className="w-full h-6 px-1 text-center text-xs bg-transparent" /></td>); })}</tr>))}
                {['PARAF HK','PARAF REGIS','PARAF KASIR','PARAF KANIT. GA','PARAF KANIT. REGIS','PARAF KANIT. KASIR'].map((label)=>(<tr key={label}><td colSpan={2} className="px-2 py-1 border font-bold bg-sky-50 dark:bg-sky-900/30">{label}</td>{[1,2,3,4,5].map((n)=>{ const key=`${auditChoice}-${auditMonth}-paraf-${label}-${n}`; const val=accessAudits.find((x)=>x.key===key)?.value||''; return (<td key={n} className="border p-0"><input type="text" value={val} placeholder="Paraf" onChange={(e)=>{ const next=[...accessAudits.filter((x)=>x.key!==key),{key,value:e.target.value}]; setAccessAudits(next); saveLocalCollection('accessCardAudits',next); }} className="w-full h-6 px-1 text-center text-xs bg-transparent" /></td>); })}</tr>))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Waktu</th>
                <th className="px-4 py-3 font-semibold">Aksi</th>
                <th className="px-4 py-3 font-semibold">Petugas</th>
                <th className="px-4 py-3 font-semibold">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="px-4 py-3 font-mono">{h.createdAt.slice(0, 16).replace('T', ' ')}</td>
                  <td className="px-4 py-3 font-semibold text-blue-600">{h.action}</td>
                  <td className="px-4 py-3">{h.actor}</td>
                  <td className="px-4 py-3">{h.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sigView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setSigView(null)}>
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0B1528] p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-sm font-bold">Tanda Tangan Digital — {sigView.cardNumber}</h2>
            {sigView.ttdSerah || sigView.ttdTerima ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><div className="text-xs font-semibold mb-1">Pihak Serah: {sigView.namaSerah || '-'}</div>{sigView.ttdSerah && <img src={sigView.ttdSerah} alt="TTD Pihak Serah" className="w-full border rounded-lg bg-white" />}</div>
                <div><div className="text-xs font-semibold mb-1">Penerima: {sigView.namaTerima || '-'}</div>{sigView.ttdTerima && <img src={sigView.ttdTerima} alt="TTD Penerima" className="w-full border rounded-lg bg-white" />}</div>
              </div>
            ) : <p className="text-xs text-slate-500">Belum ada tanda tangan tersimpan untuk kartu ini.</p>}
            <button type="button" onClick={() => setSigView(null)} className="w-full px-4 py-2 rounded-xl border text-xs font-semibold">Tutup</button>
          </div>
        </div>
      )}
      {/* Create Card Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreate} className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {kind === 'parking' ? 'Registrasi Kartu Baru Parkir' : variant === 'visitor' ? 'Registrasi Kartu Visitor' : 'Registrasi Kartu Akses'}
            </h2>
            {kind === 'parking' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Jenis Kendaraan</label>
                    <select required value={jenisKendaraan} onChange={(e) => setJenisKendaraan(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                      <option value="">-- Pilih --</option><option>Motor</option><option>Mobil</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">No. Kartu</label>
                    <select required value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih No. Kartu --</option>{Array.from({length: jenisKendaraan === 'Motor' ? 30 : 85}, (_, i) => i + 1).filter((n) => n <= 85).map((n) => <option key={n} value={`RWI ${n}`}>RWI {n}</option>)}</select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tanggal Serah Terima</label>
                    <input type="date" required value={tanggalSerahTerima} onChange={(e) => setTanggalSerahTerima(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                  </div>
                </div>
                {registrasiMode === 'kehilangan' && (
                  <div className="space-y-2">
                    {kehilanganList.map((v, i) => (
                      <div key={i}>
                        <label className="block text-xs font-semibold mb-1">Kehilangan {i + 1}</label>
                        <input type="text" required value={v} onChange={(e) => setKehilanganList(kehilanganList.map((x, j) => j === i ? e.target.value : x))} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                      </div>
                    ))}
                    <button type="button" onClick={() => setKehilanganList([...kehilanganList, ''])} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold">+ Tambah Kehilangan {kehilanganList.length + 1}</button>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama dan Tanda Tangan Digital Pihak Serah</label>
                    <input type="text" required value={namaSerah} onChange={(e) => setNamaSerah(e.target.value)} placeholder="Nama Pihak Serah" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdSerah} onChange={setTtdSerah} label="Tanda Tangan Digital Pihak Serah" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama dan Tanda Tangan Penerima</label>
                    <input type="text" required value={namaTerima} onChange={(e) => setNamaTerima(e.target.value)} placeholder="Nama Penerima" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdTerima} onChange={setTtdTerima} label="Tanda Tangan Penerima" />
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">No. Kartu</label>
                    <select required value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih No. Kartu --</option><option value="5001">5001</option><option value="5002">5002</option><option value="5003">5003</option><option value="5005">5005</option><option value="5006">5006</option><option value="5007">5007</option><option value="5008">5008</option><option value="5009">5009</option><option value="5010">5010</option><option value="5011-1">5011-1</option><option value="5011-2">5011-2</option><option value="5011-3">5011-3</option><option value="5011-5">5011-5</option><option value="5011-6">5011-6</option><option value="5012-1">5012-1</option><option value="5012-2">5012-2</option><option value="5012-3">5012-3</option><option value="5012-5">5012-5</option><option value="5012-6">5012-6</option><option value="5015">5015</option><option value="5016">5016</option><option value="5017">5017</option><option value="5018">5018</option><option value="5019">5019</option><option value="5020">5020</option><option value="5021">5021</option><option value="7001">7001</option><option value="7002">7002</option><option value="7003">7003</option><option value="7005">7005</option><option value="7006-1">7006-1</option><option value="7006-2">7006-2</option><option value="7007">7007</option><option value="7008-1">7008-1</option><option value="7008-2">7008-2</option><option value="7009-1">7009-1</option><option value="7009-2">7009-2</option><option value="7009-3">7009-3</option><option value="7010-1">7010-1</option><option value="7010-2">7010-2</option><option value="7010-3">7010-3</option><option value="7011-1">7011-1</option><option value="7011-2">7011-2</option><option value="7011-3">7011-3</option><option value="7011-5">7011-5</option><option value="7011-6">7011-6</option><option value="7012-1">7012-1</option><option value="7012-2">7012-2</option><option value="7015-1">7015-1</option><option value="7015-2">7015-2</option><option value="7015-3">7015-3</option><option value="7015-5">7015-5</option><option value="7015-6">7015-6</option><option value="7016-1">7016-1</option><option value="7016-2">7016-2</option><option value="7016-3">7016-3</option><option value="7016-5">7016-5</option><option value="7016-6">7016-6</option><option value="7017">7017</option><option value="8001">8001</option><option value="8002">8002</option><option value="8003">8003</option><option value="8004">8004</option><option value="8005">8005</option><option value="8006">8006</option><option value="8007">8007</option><option value="8008">8008</option><option value="8009">8009</option><option value="8010">8010</option><option value="8011-1">8011-1</option><option value="8011-2">8011-2</option><option value="8012-1">8012-1</option><option value="8012-2">8012-2</option><option value="8015-1">8015-1</option><option value="8015-2">8015-2</option><option value="8016-1">8016-1</option><option value="8016-2">8016-2</option><option value="8017-1">8017-1</option><option value="8017-2">8017-2</option><option value="8017-3">8017-3</option><option value="8018-1">8018-1</option><option value="8018-2">8018-2</option><option value="8019">8019</option></select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Unit</label>
                    <select required value={unitName} onChange={(e) => setUnitName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih Unit --</option><option value="IPD 5">IPD 5</option><option value="IPD 7">IPD 7</option><option value="IPD 8">IPD 8</option></select>
                  </div>
                </div>
                {registrasiMode === 'kehilangan' && (
                  <div className="space-y-2">
                    {kehilanganList.map((v, i) => (
                      <div key={i}>
                        <label className="block text-xs font-semibold mb-1">Kehilangan {i + 1}</label>
                        <input type="text" required value={v} onChange={(e) => setKehilanganList(kehilanganList.map((x, j) => j === i ? e.target.value : x))} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                      </div>
                    ))}
                    <button type="button" onClick={() => setKehilanganList([...kehilanganList, ''])} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold">+ Tambah Kehilangan {kehilanganList.length + 1}</button>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama dan Tanda Tangan Digital Pihak Serah</label>
                    <input type="text" required value={namaSerah} onChange={(e) => setNamaSerah(e.target.value)} placeholder="Nama Pihak Serah" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdSerah} onChange={setTtdSerah} label="Tanda Tangan Digital Pihak Serah" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama dan Tanda Tangan Digital Penerima</label>
                    <input type="text" required value={namaTerima} onChange={(e) => setNamaTerima(e.target.value)} placeholder="Nama Penerima" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdTerima} onChange={setTtdTerima} label="Tanda Tangan Digital Penerima" />
                  </div>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Terbitkan & Aktivasi</button>
            </div>
          </form>
        </div>
      )}

      {/* Card Action Modal */}
      {actionCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleActionSubmit} className="w-full max-w-md rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-blue-600" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Tindakan Kartu {actionCard.cardNumber}
              </h2>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Pilih Tindakan</label>
              <select
                value={actionType}
                onChange={(e) => setActionType(e.target.value as typeof actionType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                <option value="activate">Aktivasi Kartu (Active)</option>
                <option value="deactivate">Nonaktifkan Kartu (Inactive)</option>
                <option value="block">Blokir Kartu (Blocked)</option>
                <option value="lost">Laporkan Hilang (Lost)</option>
                <option value="return">Pengembalian Kartu (Returned)</option>
                <option value="replace">Penggantian Kartu Baru (Replace)</option>
                {kind === 'access' && <option value="update_level">Ubah Level & Lokasi Akses</option>}
              </select>
            </div>

            {actionType === 'replace' && (
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor Kartu Pengganti</label>
                <input type="text" required value={replacementNum} onChange={(e) => setReplacementNum(e.target.value)} placeholder="PRK-2026-NEW" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              </div>
            )}

            {kind === 'access' && actionType === 'update_level' && (
              <>
                <div>
                  <label className="block text-xs font-semibold mb-1">Level Akses Baru</label>
                  <select value={newAccessLevel} onChange={(e) => setNewAccessLevel(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                    {accessLevelOptions.map((al) => <option key={al.id} value={al.name}>{al.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Lokasi Akses Baru</label>
                  <input type="text" value={newAccessLoc} onChange={(e) => setNewAccessLoc(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Alasan / Catatan Audit</label>
              <input type="text" value={actionNotes} onChange={(e) => setActionNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActionCard(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Terapkan</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
