import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import { Wrench, Download, History, Plus, RefreshCw, Search, ShieldAlert } from 'lucide-react';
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
import { ParkingCardAuditWorkspace } from '../ParkingCardAuditWorkspace';
import { AccessCardAuditWorkspace } from '../AccessCardAuditWorkspace';
import { exportRealisasiKartuParkirExcel } from '../../../utils/realisasiKartuParkirExcel';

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
  const [kehilanganLockedCount, setKehilanganLockedCount] = useState(0);
  const applyKehilanganHistory = (num: string) => {
    const all = kind === 'parking' ? parkingCards : accessCards;
    const prev: string[] = [];
    all.filter((c) => c.cardNumber === num).forEach((c) => {
      const matches = (c.notes || '').matchAll(/Kehilangan (\d+): ([^|]+)/g);
      for (const m of matches) prev[Number(m[1]) - 1] = m[2].trim();
    });
    const filled = prev.filter(Boolean);
    setKehilanganLockedCount(filled.length);
    setKehilanganList(filled.length ? [...filled, ''] : ['']);
  };
  const [namaSerah, setNamaSerah] = useState('');
  const [ttdSerah, setTtdSerah] = useState('');
  const [namaTerima, setNamaTerima] = useState('');
  const [ttdTerima, setTtdTerima] = useState('');
  const [actionCard, setActionCard] = useState<(ParkingCardRecord | AccessCardRecord) | null>(null);
  const [actionType, setActionType] = useState<'activate' | 'deactivate' | 'block' | 'lost' | 'return' | 'replace' | 'update_level'>('activate');
  const [actionNotes, setActionNotes] = useState('');
  const [actionGaName,setActionGaName]=useState(''); const [actionGaSig,setActionGaSig]=useState(''); const [actionRegistName,setActionRegistName]=useState(''); const [actionRegistSig,setActionRegistSig]=useState('');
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
      if (kind==='parking') { if(statusFilter!=='ALL' && !(c.notes||'').includes(`Jenis Kendaraan: ${statusFilter}`) && c.departmentName!==statusFilter) return false; } else if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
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
        saveLocalCollection('parkingCardSignatures', [{ id: `sig-${Date.now()}`, cardNumber, mode: registrasiMode, namaSerah, ttdSerah, namaTerima, ttdTerima, tanggalSerahTerima: new Date().toISOString().slice(0,10) }, ...sigs]);
        await erpApi.createParkingCard(token, {
          cardNumber,
          holderName: namaTerima || holderName,
          employeeId: '-',
          departmentId: '',
          departmentName: jenisKendaraan,
          vehiclePlate: '-',
          cardType: registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan',
          expirationDate: `${new Date().toISOString().slice(0,10)}T23:59`,
          notes: [
            registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan',
            `Jenis Kendaraan: ${jenisKendaraan}`,
            `Tanggal Serah Terima: ${new Date().toISOString().slice(0,10)}`,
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
          notes: [variant === 'visitor' ? '[Kartu Visitor]' : '[Kartu Akses]', registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan', `Unit: ${unitName}`, `Tanggal Serah Terima: ${new Date().toISOString().slice(0,10)}`, ...(registrasiMode === 'kehilangan' ? kehilanganList.map((v, i) => `Kehilangan ${i + 1}: ${v}`) : []), `Pihak Serah: ${namaSerah}`, `Penerima: ${namaTerima}`].join(' | '),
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
        notes: [actionNotes, `Petugas GA: ${actionGaName}`, `Petugas Regist: ${actionRegistName}`].join(' | '),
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
      setActionNotes(''); setActionGaName(''); setActionGaSig(''); setActionRegistName(''); setActionRegistSig('');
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



  const fmtDdMmYyyy = (iso: string) => { const [y,m,d]=(iso||'').slice(0,10).split('-'); return y&&m&&d ? `${d}/${m}/${y}` : iso || '-'; };
  const parseNote = (notes: string | undefined, label: string) => {
    const m = (notes || '').match(new RegExp(label + ': ([^|]+)'));
    return m ? m[1].trim() : '';
  };
  const kehilanganNotes = (notes: string | undefined) => {
    const matches = (notes || '').match(/Kehilangan \d+: [^|]+/g);
    return matches ? matches.map((x) => x.trim()).join(', ') : '-';
  };
  const handleExport = () => {
    if (kind === 'parking' && section === 'realisasi') {
      void exportRealisasiKartuParkirExcel({
        rows: realisasiParkirRecords.map((r) => ({
          noPendaftaran: r.noPendaftaran || '',
          namaPasien: r.nama || '',
          noRm: r.noRm || '',
          jenisKendaraan: r.jenisKendaraan || '',
          nopolKendaraan: formatNopolSummary(r) === '-' ? '' : formatNopolSummary(r),
          noKartu: formatNomorKartuParkir(r) === '-' ? '' : formatNomorKartuParkir(r),
          tanggalPenyerahan: r.tanggal || '',
          namaPetugasRegist: r.petugas || '',
          tanggalPenerimaanKembali: r.tanggalPenerimaanKembali || '',
          totalHari: Number(r.totalHari) || 0,
          keterangan: r.keterangan || '',
          namaPetugasKasir: r.namaPetugasKasir || '',
          grandTotal: grandTotalParkir(r),
        })),
        userName,
        rangeStart,
        rangeEnd,
      }).catch((err) => {
        setError(err instanceof Error ? err.message : 'Gagal membuat file Excel Realisasi Kartu Parkir.');
      });
    } else if (kind === 'parking') {
      exportRowsToExcel(
        'Laporan-Parking-Card',
        'Laporan Manajemen Kartu Parkir (Parking Card)',
        ['Tanggal Serah Terima', 'Jenis Kendaraan', 'No. Kartu', 'Nama Pihak Serah', 'Nama Pihak Penerima', 'Status', 'Catatan'],
        (filtered as ParkingCardRecord[]).map((c) => ({
          'Tanggal Serah Terima': fmtDdMmYyyy(parseNote(c.notes, 'Tanggal Serah Terima') || c.expirationDate),
          'Jenis Kendaraan': parseNote(c.notes, 'Jenis Kendaraan') || c.departmentName,
          'No. Kartu': c.cardNumber,
          'Nama Pihak Serah': parseNote(c.notes, 'Pihak Serah'),
          'Nama Pihak Penerima': parseNote(c.notes, 'Penerima') || c.holderName,
          Status: c.status,
          Catatan: kehilanganNotes(c.notes),
        })),
        { generatedBy: userName },
      );
    } else {
      exportRowsToExcel(
        'Laporan-Access-Card',
        'Laporan Manajemen Kartu Akses (Access Card)',
        ['Tanggal Serah Terima', 'Unit', 'No. Kartu', 'Nama Pihak Serah', 'Nama Pihak Penerima', 'Status', 'Catatan'],
        (filtered as AccessCardRecord[]).map((c) => ({
          'Tanggal Serah Terima': fmtDdMmYyyy(parseNote(c.notes, 'Tanggal Serah Terima') || c.expirationDate),
          Unit: parseNote(c.notes, 'Unit') || c.accessLocation,
          'No. Kartu': c.cardNumber,
          'Nama Pihak Serah': parseNote(c.notes, 'Pihak Serah'),
          'Nama Pihak Penerima': parseNote(c.notes, 'Penerima') || c.holderName,
          Status: c.status,
          Catatan: kehilanganNotes(c.notes),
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
        {!(kind === 'parking' && (section === 'realisasi' || section === 'registrasi' || section === 'audit')) && !(kind === 'access' && section === 'audit') && (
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
          {section !== 'realisasi' && !(kind === 'parking' && (section === 'registrasi' || section === 'audit')) && !(kind === 'access' && (section === 'registrasi' || section === 'audit')) && (
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
            >
              <History className="w-3.5 h-3.5" />
              {showHistory ? 'Lihat Daftar Kartu' : `Riwayat (${history.length})`}
            </button>
          )}
          {!(kind === 'parking' && (section === 'realisasi' || section === 'registrasi' || section === 'audit')) && !(kind === 'access' && (section === 'registrasi' || section === 'audit')) && (
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          )}
          {canCreate && !(kind === 'parking' && (section === 'realisasi' || section === 'registrasi' || section === 'audit')) && !(kind === 'access' && section === 'audit') && (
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
          <button type="button" onClick={() => { setRegistrasiMode('penambahan'); openCreateModal(); }} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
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
              <MayapadaDatePicker value={rangeStart} onChange={(val) => setRangeStart(val)} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
              <span className="text-xs">-</span>
              <MayapadaDatePicker value={rangeEnd} onChange={(val) => setRangeEnd(val)} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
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
      ) : !showHistory && !((kind === 'parking' || kind === 'access') && section === 'audit') ? (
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
{kind==='parking' ? (<><option value="ALL">Semua Kendaraan</option><option value="Motor">Motor</option><option value="Mobil">Mobil</option></>) : (<><option value="ALL">Semua Status</option><option value="Active">Active</option><option value="Inactive">Inactive</option><option value="Blocked">Blocked</option><option value="Lost">Lost</option><option value="Returned">Returned</option></>)}
            </select>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  {kind === 'parking' ? (<>
                  <th className="px-4 py-3 font-semibold">Tanggal Serah Terima</th>
                  <th className="px-4 py-3 font-semibold">Jenis Kendaraan</th>
                  <th className="px-4 py-3 font-semibold">No. Kartu</th>
                  <th className="px-4 py-3 font-semibold">Nama Pihak Serah</th>
                  <th className="px-4 py-3 font-semibold">Nama Pihak Penerima</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Catatan</th>
                  </>) : (<>
                  <th className="px-4 py-3 font-semibold">Tanggal Serah Terima</th>
                  <th className="px-4 py-3 font-semibold">Unit</th>
                  <th className="px-4 py-3 font-semibold">No. Kartu</th>
                  <th className="px-4 py-3 font-semibold">Nama Pihak Serah</th>
                  <th className="px-4 py-3 font-semibold">Nama Pihak Penerima</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Catatan</th>
                  </>)}
                  <th className="px-4 py-3 font-semibold text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">Memuat data kartu...</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">Belum ada data kartu tercatat.</td></tr>
                ) : (
                  filtered.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      {kind === 'parking' ? (<>
                      <td className="px-4 py-3">{fmtDdMmYyyy(parseNote(c.notes, 'Tanggal Serah Terima') || c.expirationDate)}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Jenis Kendaraan') || c.departmentName || '-'}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-blue-600 dark:text-sky-400">{c.cardNumber}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Pihak Serah') || '-'}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Penerima') || c.holderName || '-'}</td>
                      <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusColor(c.status)}`}>{c.status}</span></td>
                      <td className="px-4 py-3">{kehilanganNotes(c.notes)}</td>
                      </>) : (<>
                      <td className="px-4 py-3">{fmtDdMmYyyy(parseNote(c.notes, 'Tanggal Serah Terima') || c.expirationDate)}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Unit') || (c as AccessCardRecord).accessLocation || '-'}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-blue-600 dark:text-sky-400">{c.cardNumber}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Pihak Serah') || '-'}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Penerima') || c.holderName || '-'}</td>
                      <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusColor(c.status)}`}>{c.status}</span></td>
                      <td className="px-4 py-3">{kehilanganNotes(c.notes)}</td>
                      </>)}
                      <td className="px-4 py-3 text-center">
                        {kind==='parking' && (<button type="button" title="Registrasi Kehilangan" aria-label="Registrasi Kehilangan" onClick={() => { setRegistrasiMode('kehilangan'); openCreateModal(); setJenisKendaraan(parseNote(c.notes,'Jenis Kendaraan')||c.departmentName||''); setCardNumber(c.cardNumber); applyKehilanganHistory(c.cardNumber); }} className="inline-flex items-center px-2 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-black dark:text-white"><Wrench className="w-3.5 h-3.5" /></button>)}
                        {kind !== 'parking' && (<button type="button" onClick={() => setSigView(loadLocalCollection<Record<string, string>>('parkingCardSignatures').find((x) => x.cardNumber === c.cardNumber) || { cardNumber: c.cardNumber })} className="inline-flex items-center gap-1 px-2.5 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold">Lihat TTD</button>)}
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
        <AccessCardAuditWorkspace userName={userName} />
      ) : kind === 'parking' && section === 'audit' ? (
        <ParkingCardAuditWorkspace userName={userName} />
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
                    <select required value={cardNumber} onChange={(e) => { setCardNumber(e.target.value); if (registrasiMode === 'kehilangan') applyKehilanganHistory(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih No. Kartu --</option>{Array.from({length: jenisKendaraan === 'Motor' ? 30 : 85}, (_, i) => i + 1).filter((n) => n <= 85).map((n) => <option key={n} value={`RWI ${n}`}>RWI {n}</option>)}</select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tanggal Serah Terima</label>
                    <MayapadaDatePicker required value={new Date().toISOString().slice(0,10)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed" disabled clearable={false} onChange={() => {}} />
                  </div>
                </div>
                {registrasiMode === 'kehilangan' && (
                  <div className="space-y-2">
                    {kehilanganList.map((v, i) => (
                      <div key={i}>
                        <label className="block text-xs font-semibold mb-1">Kehilangan {i + 1}</label>
                        <input type="text" required disabled={i < kehilanganLockedCount} value={v} onChange={(e) => setKehilanganList(kehilanganList.map((x, j) => j === i ? e.target.value : x))} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                      </div>
                    ))}
                    {kehilanganLockedCount > 0 && (<button type="button" onClick={() => setKehilanganList([...kehilanganList, ''])} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold">+ Tambah Kehilangan {kehilanganList.length + 1}</button>)}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Pihak Serah</label>
                    <input type="text" required value={namaSerah} onChange={(e) => setNamaSerah(e.target.value)} placeholder="Nama Pihak Serah" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdSerah} onChange={setTtdSerah} label="Tanda Tangan Digital Pihak Serah" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Penerima</label>
                    <input type="text" required value={namaTerima} onChange={(e) => setNamaTerima(e.target.value)} placeholder="Nama Penerima" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdTerima} onChange={setTtdTerima} label="Tanda Tangan Penerima" />
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Unit</label>
                    <select required value={unitName} onChange={(e) => { setUnitName(e.target.value); setCardNumber(''); }} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih Unit --</option><option value="IPD 5">IPD 5</option><option value="IPD 7">IPD 7</option><option value="IPD 8">IPD 8</option></select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">No. Kartu</label>
                    <select required value={cardNumber} onChange={(e) => { setCardNumber(e.target.value); if (registrasiMode === 'kehilangan') applyKehilanganHistory(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih No. Kartu --</option>{['5001','5002','5003','5005','5006','5007','5008','5009','5010','5011-1','5011-2','5011-3','5011-5','5011-6','5012-1','5012-2','5012-3','5012-5','5012-6','5015','5016','5017','5018','5019','5020','5021','7001','7002','7003','7005','7006-1','7006-2','7007','7008-1','7008-2','7009-1','7009-2','7009-3','7010-1','7010-2','7010-3','7011-1','7011-2','7011-3','7011-5','7011-6','7012-1','7012-2','7015-1','7015-2','7015-3','7015-5','7015-6','7016-1','7016-2','7016-3','7016-5','7016-6','7017','8001','8002','8003','8004','8005','8006','8007','8008','8009','8010','8011-1','8011-2','8012-1','8012-2','8015-1','8015-2','8016-1','8016-2','8017-1','8017-2','8017-3','8018-1','8018-2','8019'].filter((r) => !unitName || r.startsWith(unitName.replace('IPD ',''))).map((r) => <option key={r} value={r}>{r}</option>)}</select>
                  </div>
                </div>
                {registrasiMode === 'kehilangan' && (
                  <div className="space-y-2">
                    {kehilanganList.map((v, i) => (
                      <div key={i}>
                        <label className="block text-xs font-semibold mb-1">Kehilangan {i + 1}</label>
                        <input type="text" required disabled={i < kehilanganLockedCount} value={v} onChange={(e) => setKehilanganList(kehilanganList.map((x, j) => j === i ? e.target.value : x))} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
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
                <option value="activate">Aktif</option>
                <option value="deactivate">Tidak Aktif</option>
                <option value="lost">Hilang</option>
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
              <label className="block text-xs font-semibold mb-1">Catatan</label>
              <input type="text" required value={actionNotes} onChange={(e) => setActionNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Nama Petugas GA</label><SignaturePad value={actionGaSig} onChange={setActionGaSig} nameValue={actionGaName} onNameChange={setActionGaName} label="Tanda Tangan" /></div>
              <div><label className="block text-xs font-semibold mb-1">Nama Petugas Regist</label><SignaturePad value={actionRegistSig} onChange={setActionRegistSig} nameValue={actionRegistName} onNameChange={setActionRegistName} label="Tanda Tangan" /></div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActionCard(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" disabled={!actionNotes.trim()||!actionGaName.trim()||!actionGaSig||!actionRegistName.trim()||!actionRegistSig} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">Terapkan</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
