import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import { Eye, Wrench, Download, History, Plus, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { buildParkingCardHistoryPdf, downloadParkingCardHistoryPdf } from '../../../utils/parkingCardHistoryPdf';
import { ParkingCardAuditWorkspace } from '../ParkingCardAuditWorkspace';
import { AccessCardAuditWorkspace } from '../AccessCardAuditWorkspace';
import { exportRealisasiKartuParkirExcel } from '../../../utils/realisasiKartuParkirExcel';

const localTodayJakarta=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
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
  const parts = [...new Set([r.nomorKartu, r.nomorKartu2].filter(Boolean))];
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

function parseNoteValue(notes: string | undefined, label: string): string {
  const m = (notes || '').match(new RegExp(label + ': ([^|]+)'));
  return m ? m[1].replace(/¦/g, '|').trim() : '';
}

function cardJenisKendaraan(c: { notes?: string; departmentName?: string }): string {
  return parseNoteValue(c.notes, 'Jenis Kendaraan') || c.departmentName || '';
}

function matchesVehicleFilter(
  c: { notes?: string; departmentName?: string },
  filter: string,
): boolean {
  return filter === 'ALL' || cardJenisKendaraan(c) === filter;
}

function cardLantai(c: { notes?: string; departmentName?: string; accessLocation?: string; cardNumber?: string }): string {
  const unit = parseNoteValue(c.notes, 'Unit') || c.accessLocation || c.departmentName || '';
  const m = unit.match(/(?:IPD|Lantai)\s*([5-8])/i);
  if (m) return m[1];
  const first = (c.cardNumber || '').trim().charAt(0);
  return ['5','6','7','8'].includes(first) ? first : '';
}
function matchesLantaiFilter(c: Parameters<typeof cardLantai>[0], filter: string): boolean {
  return filter === 'ALL' || cardLantai(c) === filter;
}

function collectKehilanganEntries(text: string | undefined, into: Map<number, string>): void {
  // Only a whole notes segment counts. Free text inside a Kehilangan value
  // that merely mentions "Kehilangan 2: ..." must not create a locked
  // Kehilangan 2 entry. '¦' encodes a literal '|' inside a value.
  for (const segment of (text || '').split(' | ')) {
    const m = segment.trim().match(/^Kehilangan (\d+): (.+)$/);
    if (!m) continue;
    const value = m[2].replace(/¦/g, '|').trim();
    if (value) into.set(Number(m[1]), value);
  }
}
const encodeNoteValue = (v: string) => String(v || '').replace(/\|/g, '¦');
const decodeNoteValue = (v: string) => String(v || '').replace(/¦/g, '|');
export function cardStatusLabel(status?: string): string {
  return status === 'Lost' ? 'Hilang' : status === 'Active' ? 'Aktif' : status === 'Blocked' ? 'Diblokir' : status === 'Returned' ? 'Dikembalikan' : 'Tidak Aktif';
}
function sigEventTime(sig: Record<string, string>): string {
  if (sig.tanggal) return sig.tanggal;
  const ms = String(sig.id || '').match(/sig-(?:action-)?(\d{12,})/);
  if (ms) return new Date(Number(ms[1])).toISOString();
  return sig.tanggalSerahTerima || '';
}
function sigStatus(sig: Record<string, string>): string {
  if (sig.mode === 'tindakan') return sig.action === 'lost' ? 'Lost' : sig.action === 'deactivate' ? 'Inactive' : 'Active';
  if (sig.mode === 'kehilangan') return 'Lost';
  return 'Active';
}

function collectKehilanganFromSignature(
  sig: Record<string, string>,
  into: Map<number, string>,
): void {
  if (sig.kehilangan) {
    try {
      const parsed = JSON.parse(sig.kehilangan) as unknown;
      if (Array.isArray(parsed)) {
        parsed.forEach((value, i) => {
          const text = String(value || '').trim();
          if (text) into.set(i + 1, text);
        });
        return; // JSON is authoritative; notes free text adds nothing.
      }
    } catch {
      // Abaikan data lama yang bukan JSON; catatan teks di bawah tetap dibaca.
    }
  }
  collectKehilanganEntries(sig.notes, into);
}

const VISITOR_CUTOFF = '2026-12-30';
function isVisitorCard(c: { notes?: string; cardType?: string }): boolean {
  return /visitor/i.test(c.notes || '') || /visitor/i.test(c.cardType || '');
}
function sigVariant(sig: Record<string, string>): 'visitor' | 'akses' {
  if (sig.variant === 'visitor' || /visitor/i.test(sig.notes || '')) return 'visitor';
  return 'akses';
}
function sigJenisKendaraan(sig: Record<string, string>): string {
  return sig.jenisKendaraan || parseNoteValue(sig.notes, 'Jenis Kendaraan');
}
function cardEventTime(c: { notes?: string; registrationDate?: string }): string {
  return parseNoteValue(c.notes, 'Tanggal Serah Terima') || (c.registrationDate || '').slice(0, 10);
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
  const [cardSignatures, setCardSignatures] = useState<Array<Record<string, string>>>(() =>
    loadLocalCollection<Record<string, string>>('parkingCardSignatures'),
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
  const [historyView,setHistoryView]=useState<any>(null);
  const [registrasiMode, setRegistrasiMode] = useState<'penambahan' | 'kehilangan'>('penambahan');
  const [jenisKendaraan, setJenisKendaraan] = useState('');
  const [tanggalSerahTerima, setTanggalSerahTerima] = useState('');
  const [kehilanganList, setKehilanganList] = useState<string[]>(['']);
  const [kehilanganLockedCount, setKehilanganLockedCount] = useState(0);
  const [kehilanganTargetId, setKehilanganTargetId] = useState('');
  // Tanda tangan tersimpan dicocokkan per jenis kartu; untuk parkir juga per
  // Jenis Kendaraan agar Motor RWI 1 dan Mobil RWI 1 tidak tercampur.
  const sigMatchesCardNumber = (sig: Record<string, string>, num: string, jenis?: string) => {
    if (!num || sig.cardNumber !== num) return false;
    if (sig.kind && sig.kind !== kind) return false;
    if (kind === 'parking') {
      const sigJenis = sigJenisKendaraan(sig);
      if (sigJenis) return !jenis || sigJenis === jenis;
      // Data lama tanpa Jenis Kendaraan: hanya dipakai bila tidak ambigu
      // (Motor RWI 1 dan Mobil RWI 1 tidak boleh tercampur).
      const sameNumber = parkingCards.filter((c) => c.cardNumber === num);
      if (sameNumber.length === 0) return false;
      return Boolean(jenis) && sameNumber.every((c) => cardJenisKendaraan(c) === jenis);
    }
    // Visitor dan Akses terpisah; sig lama tanpa variant = Akses.
    return sigVariant(sig) === variant;
  };
  const applyKehilanganHistory = (num: string, jenisOverride?: string) => {
    const jenis = jenisOverride ?? jenisKendaraan;
    if (!num || (kind === 'parking' && !jenis)) {
      setKehilanganLockedCount(0);
      setKehilanganList(['']);
      return;
    }
    const all = kind === 'parking' ? parkingCards : accessCards;
    const matching = all.filter(
      (c) =>
        c.cardNumber === num &&
        (kind === 'parking'
          ? cardJenisKendaraan(c) === jenis
          : isVisitorCard(c) === (variant === 'visitor')),
    );
    const entries = new Map<number, string>();
    // Deterministic: oldest first, newest overwrites per index.
    [...matching].sort((a, b) => `${cardEventTime(a)}|${a.id}`.localeCompare(`${cardEventTime(b)}|${b.id}`)).forEach((c) => collectKehilanganEntries(c.notes, entries));
    const matchingIds = new Set(matching.map((c) => c.id));
    [...history]
      .filter((h) => matchingIds.has(h.cardId))
      .sort((a, b) => `${a.createdAt || ''}|${a.id}`.localeCompare(`${b.createdAt || ''}|${b.id}`))
      .forEach((h) => collectKehilanganEntries(h.notes, entries));
    [...cardSignatures]
      .filter((sig) => sigMatchesCardNumber(sig, num, jenis))
      .sort((a, b) => `${a.tanggalSerahTerima || a.tanggal || ''}|${a.id || ''}`.localeCompare(`${b.tanggalSerahTerima || b.tanggal || ''}|${b.id || ''}`))
      .forEach((sig) => collectKehilanganFromSignature(sig, entries));
    const maxIndex = entries.size ? Math.max(...entries.keys()) : 0;
    const locked = Array.from({ length: maxIndex }, (_, i) => entries.get(i + 1) || '');
    setKehilanganLockedCount(maxIndex);
    setKehilanganList([...locked, '']);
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
  const submittingRef = useRef(false);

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
      setCardSignatures(loadLocalCollection<Record<string, string>>('parkingCardSignatures'));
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
      setCardSignatures(loadLocalCollection<Record<string, string>>('parkingCardSignatures'));
    };
    const onMutated = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (source === 'benefitParkirForms' || source === 'parkingCardSignatures') {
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

  const rows = kind === 'parking' ? parkingCards : accessCards.filter((c) => isVisitorCard(c) === (variant === 'visitor') && (variant !== 'visitor' || !cardEventTime(c) || cardEventTime(c) >= VISITOR_CUTOFF));

  const cardGroupKey = (c: ParkingCardRecord | AccessCardRecord) =>
    kind === 'parking' ? `${cardJenisKendaraan(c)}|${c.cardNumber}` : `${variant}|${c.cardNumber}`;
  const cardSortTime = (c: ParkingCardRecord | AccessCardRecord) => {
    const sigTime = cardSignatures
      .filter((sig) => sigMatchesCardNumber(sig, c.cardNumber, kind === 'parking' ? cardJenisKendaraan(c) : undefined))
      .map((sig) => sigEventTime(sig))
      .sort()
      .pop() || '';
    const histTime = history.filter((h) => h.cardId === c.id).map((h) => h.createdAt || '').sort().pop() || '';
    return [sigTime, histTime, cardEventTime(c)].sort().pop() || '';
  };
  const canonicalStatus = (group: Array<ParkingCardRecord | AccessCardRecord>, sigs: Array<Record<string, string>> = cardSignatures) => {
    const rep = group[0];
    const events = sigs
      .filter((sig) => sigMatchesCardNumber(sig, rep.cardNumber, kind === 'parking' ? cardJenisKendaraan(rep) : undefined))
      .sort((a, b) => `${sigEventTime(a)}|${a.id || ''}`.localeCompare(`${sigEventTime(b)}|${b.id || ''}`));
    const latestEvent = events[events.length - 1];
    const statuses = [...new Set(group.map((c) => c.status))];
    // Unanimous row status wins over an older registration event (e.g. an
    // audit Hilang with no signature event). Conflicting duplicate rows
    // (stale sync resurrecting an old owner row) follow the latest event.
    if (statuses.length === 1) return statuses[0];
    if (latestEvent) return sigStatus(latestEvent);
    const latestCard = [...group].sort((a, b) => `${cardSortTime(a)}|${a.id}`.localeCompare(`${cardSortTime(b)}|${b.id}`)).pop();
    return latestCard?.status || rep.status;
  };
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups = new Map<string, Array<ParkingCardRecord | AccessCardRecord>>();
    for (const c of rows as Array<ParkingCardRecord | AccessCardRecord>) {
      if (kind === 'parking' ? !matchesVehicleFilter(c, statusFilter) : !matchesLantaiFilter(c as AccessCardRecord, statusFilter)) continue;
      const key = cardGroupKey(c);
      groups.set(key, [...(groups.get(key) || []), c]);
    }
    const out: Array<ParkingCardRecord | AccessCardRecord> = [];
    for (const group of groups.values()) {
      const sortedGroup = [...group].sort((a, b) => `${cardSortTime(a)}|${a.id}`.localeCompare(`${cardSortTime(b)}|${b.id}`));
      const rep = sortedGroup[sortedGroup.length - 1];
      if (q) {
        const matches = (c: ParkingCardRecord | AccessCardRecord) => [
          c.cardNumber, c.holderName, c.employeeId, c.departmentName, c.notes, c.status,
          c.status === 'Lost' ? 'Hilang' : c.status === 'Active' ? 'Aktif' : 'Tidak Aktif',
          (c as AccessCardRecord).accessLocation || '',
          parseNoteValue(c.notes, 'Unit'), parseNoteValue(c.notes, 'Pihak Serah'),
          parseNoteValue(c.notes, 'Penerima'), parseNoteValue(c.notes, 'Jenis Kendaraan'),
          ...cardSignatures.filter((sig) => sigMatchesCardNumber(sig, c.cardNumber, kind === 'parking' ? cardJenisKendaraan(c) : undefined))
            .flatMap((sig) => [sig.namaSerah, sig.namaTerima, sig.namaPetugasGA, sig.namaPetugasRegist, sig.catatan, sig.unit, sig.jenisKendaraan, sig.mode]),
        ].join(' ').toLowerCase().includes(q);
        const matching = sortedGroup.filter(matches);
        if (!matching.length) continue;
        // Old owner is searchable, but the row always shows the current
        // owner; the old owner's history is in the PDF timeline.
      }
      out.push({ ...rep, status: canonicalStatus(sortedGroup) } as ParkingCardRecord | AccessCardRecord);
    }
    return out.sort((a, b) =>
      `${kind === 'parking' ? cardJenisKendaraan(a) : parseNoteValue(a.notes, 'Unit')}|${a.cardNumber}`.localeCompare(
        `${kind === 'parking' ? cardJenisKendaraan(b) : parseNoteValue(b.notes, 'Unit')}|${b.cardNumber}`,
        undefined, { numeric: true },
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, statusFilter, kind, cardSignatures, history, variant]);

  // Highlight = same per-card set as the list (search + dropdown filter).
  const highlightRows = filtered;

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
    setNotes(''); setJenisKendaraan(''); setTanggalSerahTerima(''); setKehilanganList(['']); setKehilanganLockedCount(0); setKehilanganTargetId(''); setNamaSerah(''); setTtdSerah(''); setNamaTerima(''); setTtdTerima('');
    setCreateOpen(true);
  };

  const closeCreateModal = () => {
    setCreateOpen(false);
    setCardNumber('');
    setHolderName('');
    setEmployeeId('');
    setUnitName('');
    setVehiclePlate('');
    setNotes('');
    setJenisKendaraan('');
    setTanggalSerahTerima('');
    setKehilanganList(['']);
    setKehilanganLockedCount(0);
    setKehilanganTargetId('');
    setNamaSerah('');
    setTtdSerah('');
    setNamaTerima('');
    setTtdTerima('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    try { await handleCreateInner(); } finally { submittingRef.current = false; }
  };
  const handleCreateInner = async () => {
    setError(null);
    if (!namaSerah.trim() || !ttdSerah || !namaTerima.trim() || !ttdTerima) {
      setError('Nama dan tanda tangan Pihak Serah serta Pihak Penerima wajib dilengkapi.');
      return;
    }
    // Cek ulang data terbaru saat Simpan (bukan hanya saat form dibuka).
    const freshParkingRes = kind === 'parking' ? await erpApi.getParkingCards(token) : null;
    const freshAccessRes = kind === 'access' ? await erpApi.getAccessCards(token) : null;
    const freshParking = freshParkingRes ? freshParkingRes.cards : parkingCards;
    const freshAccess = freshAccessRes ? freshAccessRes.cards : accessCards;
    const freshHistory = freshParkingRes?.history || freshAccessRes?.history || history;
    const freshSigs = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
    if (registrasiMode === 'penambahan') {
      const dupGroup = (kind === 'parking'
        ? freshParking.filter((c) => c.cardNumber === cardNumber && cardJenisKendaraan(c) === jenisKendaraan)
        : freshAccess.filter((c) => c.cardNumber === cardNumber && isVisitorCard(c) === (variant === 'visitor'))) as Array<ParkingCardRecord | AccessCardRecord>;
      const duplicate = dupGroup.length > 0 && canonicalStatus(dupGroup, freshSigs) === 'Active';
      if (duplicate) {
        setError(`Nomor kartu ${cardNumber} sudah terdaftar aktif, tidak bisa diregistrasi ulang sebagai Penambahan.`);
        await load();
        return;
      }
    } else {
      const entries = new Map<number, string>();
      const allFresh = kind === 'parking' ? freshParking : freshAccess;
      const matchingFresh = allFresh.filter((c) => c.cardNumber === cardNumber && (kind === 'parking' ? cardJenisKendaraan(c) === jenisKendaraan : isVisitorCard(c) === (variant === 'visitor')));
      [...matchingFresh].sort((a, b) => `${cardEventTime(a)}|${a.id}`.localeCompare(`${cardEventTime(b)}|${b.id}`)).forEach((c) => collectKehilanganEntries(c.notes, entries));
      // Old history counts too (kehilangan may only live in card history).
      const matchingIds = new Set(matchingFresh.map((c) => c.id));
      [...freshHistory].filter((h) => matchingIds.has(h.cardId))
        .sort((a, b) => `${a.createdAt || ''}|${a.id}`.localeCompare(`${b.createdAt || ''}|${b.id}`))
        .forEach((h) => collectKehilanganEntries(h.notes, entries));
      [...freshSigs]
        .filter((sig) => sig.cardNumber === cardNumber && (!sig.kind || sig.kind === kind) && (kind === 'parking' ? (!sigJenisKendaraan(sig) ? matchingFresh.length > 0 && matchingFresh.every((c) => cardJenisKendaraan(c) === jenisKendaraan) : sigJenisKendaraan(sig) === jenisKendaraan) : sigVariant(sig) === variant))
        .sort((a, b) => `${a.tanggalSerahTerima || a.tanggal || ''}|${a.id || ''}`.localeCompare(`${b.tanggalSerahTerima || b.tanggal || ''}|${b.id || ''}`))
        .forEach((sig) => collectKehilanganFromSignature(sig, entries));
      const maxIndex = entries.size ? Math.max(...entries.keys()) : 0;
      const lockedMismatch = Array.from({ length: kehilanganLockedCount }, (_, i) => (entries.get(i + 1) || '') !== (kehilanganList[i] || ''));
      if (maxIndex !== kehilanganLockedCount || lockedMismatch.some(Boolean)) {
        setCardSignatures(freshSigs);
        setKehilanganLockedCount(maxIndex);
        setKehilanganList([...Array.from({ length: maxIndex }, (_, i) => entries.get(i + 1) || ''), '']);
        setError('Riwayat kehilangan berubah di perangkat lain. Periksa kolom Kehilangan terbaru lalu Simpan lagi.');
        await load();
        return;
      }
    }
    try {
      const today = localTodayJakarta();
      const kehilanganEntries = kehilanganList
        .map((value, i) => ({ index: i + 1, value: value.trim() }))
        .filter((entry) => entry.value);
      const kehilanganJson = JSON.stringify(
        Array.from(
          { length: kehilanganEntries.length ? Math.max(...kehilanganEntries.map((entry) => entry.index)) : 0 },
          (_, i) => kehilanganEntries.find((entry) => entry.index === i + 1)?.value || '',
        ),
      );
      if (kind === 'parking') {
        const notes = [
          registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan',
          `Jenis Kendaraan: ${jenisKendaraan}`,
          `Tanggal Serah Terima: ${today}`,
          ...(registrasiMode === 'kehilangan'
            ? kehilanganEntries.map((entry) => `Kehilangan ${entry.index}: ${encodeNoteValue(entry.value)}`)
            : []),
          `Pihak Serah: ${encodeNoteValue(namaSerah)}`,
          `Penerima: ${encodeNoteValue(namaTerima)}`,
        ].join(' | ');
        // Kehilangan memakai ulang baris kartu asal (Jenis Kendaraan + No. Kartu
        // yang sama) dan mengubah statusnya menjadi Hilang, bukan membuat
        // baris kartu aktif duplikat.
        const sameCard = (c: ParkingCardRecord) =>
          c.cardNumber === cardNumber && cardJenisKendaraan(c) === jenisKendaraan;
        const existing =
          registrasiMode === 'kehilangan'
            ? freshParking.find((c) => c.id === kehilanganTargetId && sameCard(c)) ||
              freshParking.find((c) => sameCard(c) && c.status !== 'Lost') ||
              freshParking.find(sameCard)
            : freshParking.find(sameCard);
        if (existing) {
          for (const dup of freshParking.filter(sameCard)) await erpApi.actionParkingCard(token, dup.id, { action: registrasiMode === 'kehilangan' ? 'lost' : 'activate', notes });
        } else {
          await erpApi.createParkingCard(token, {
            cardNumber,
            holderName: namaTerima || holderName,
            employeeId: '-',
            departmentId: '',
            departmentName: jenisKendaraan,
            vehiclePlate: '-',
            cardType: registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan',
            expirationDate: `${today}T23:59`,
            status: registrasiMode === 'kehilangan' ? 'Lost' : 'Active',
            notes,
          });
        }
        const sigs = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
        saveLocalCollection('parkingCardSignatures', [
          {
            id: `sig-${Date.now()}`,
            kind: 'parking',
            cardNumber,
            jenisKendaraan,
            mode: registrasiMode,
            namaSerah,
            ttdSerah,
            namaTerima,
            ttdTerima,
            tanggalSerahTerima: today,
            kehilangan: kehilanganJson,
            notes,
          },
          ...sigs,
        ]);
      } else {
        const notes = [
          variant === 'visitor' ? '[Kartu Visitor]' : '[Kartu Akses]',
          registrasiMode === 'kehilangan' ? 'Kehilangan' : 'Penambahan',
          `Unit: ${unitName}`,
          `Tanggal Serah Terima: ${today}`,
          ...(registrasiMode === 'kehilangan'
            ? kehilanganEntries.map((entry) => `Kehilangan ${entry.index}: ${encodeNoteValue(entry.value)}`)
            : []),
          `Pihak Serah: ${encodeNoteValue(namaSerah)}`,
          `Penerima: ${encodeNoteValue(namaTerima)}`,
        ].join(' | ');
        const sameCard = (c: AccessCardRecord) =>
          c.cardNumber === cardNumber && isVisitorCard(c) === (variant === 'visitor');
        const existing =
          registrasiMode === 'kehilangan'
            ? freshAccess.find((c) => c.id === kehilanganTargetId && sameCard(c)) ||
              freshAccess.find((c) => sameCard(c) && c.status !== 'Lost') ||
              freshAccess.find(sameCard)
            : freshAccess.find(sameCard);
        if (existing) {
          for (const dup of freshAccess.filter(sameCard)) await erpApi.actionAccessCard(token, dup.id, { action: registrasiMode === 'kehilangan' ? 'lost' : 'activate', notes });
        } else {
          await erpApi.createAccessCard(token, {
            cardNumber,
            holderName: namaTerima || holderName,
            employeeId: '-',
            departmentId,
            accessLevel,
            accessLocation: unitName,
            expirationDate,
            status: registrasiMode === 'kehilangan' ? 'Lost' : 'Active',
            notes,
          });
        }
        const sigsA = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
        saveLocalCollection('parkingCardSignatures', [
          {
            id: `sig-${Date.now()}`,
            kind: 'access',
            cardNumber,
            variant,
            unit: unitName,
            mode: registrasiMode,
            namaSerah,
            ttdSerah,
            namaTerima,
            ttdTerima,
            tanggalSerahTerima: today,
            kehilangan: kehilanganJson,
            notes,
          },
          ...sigsA,
        ]);
      }
      setCardSignatures(loadLocalCollection<Record<string, string>>('parkingCardSignatures'));
      closeCreateModal();
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menerbitkan kartu.');
    }
  };

  // Default tindakan harus selalu salah satu opsi dropdown
  // (Aktif/Tidak Aktif/Hilang) mengikuti status kartu saat ini,
  // tidak pernah menjadi Blocked secara default.
  const defaultActionForStatus = (status: string): typeof actionType =>
    status === 'Lost' ? 'lost' : status === 'Active' ? 'activate' : 'deactivate';

  const clearActionForm = () => {
    setActionNotes('');
    setActionGaName('');
    setActionGaSig('');
    setActionRegistName('');
    setActionRegistSig('');
    setReplacementNum('');
    setNewAccessLevel('');
    setNewAccessLoc('');
  };

  const openActionModal = (c: ParkingCardRecord | AccessCardRecord) => {
    clearActionForm();
    setActionCard(c);
    setActionType(defaultActionForStatus(c.status));
    if (kind === 'access') {
      setNewAccessLevel((c as AccessCardRecord).accessLevel ?? '');
      setNewAccessLoc((c as AccessCardRecord).accessLocation ?? '');
    }
  };

  const closeActionModal = () => {
    setActionCard(null);
    clearActionForm();
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionCard || submittingRef.current) return;
    submittingRef.current = true;
    try { await handleActionInner(); } finally { submittingRef.current = false; }
  };
  const handleActionInner = async () => {
    if (!actionCard) return;
    setError(null);
    let pendingSigId = '';
    try {
      const safeAction: typeof actionType = ['activate', 'deactivate', 'lost'].includes(actionType)
        ? actionType
        : defaultActionForStatus(actionCard.status);
      const payload = {
        action: safeAction,
        notes: [actionNotes, `Petugas GA: ${actionGaName}`, `Petugas Regist: ${actionRegistName}`].join(' | '),
        replacementCardNumber: replacementNum,
        accessLevel: newAccessLevel,
        accessLocation: newAccessLoc,
      };
      // Nama + tanda tangan Petugas GA/Regist disimpan ke koleksi tersinkron
      // agar tetap terlihat dan tidak hanya hidup di form ini.
      const sigs = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
      saveLocalCollection('parkingCardSignatures', [
        {
          id: (pendingSigId = `sig-action-${Date.now()}`),
          kind,
          cardNumber: actionCard.cardNumber,
          jenisKendaraan: kind === 'parking' ? cardJenisKendaraan(actionCard) : '',
          variant: kind === 'access' ? variant : '',
          mode: 'tindakan',
          action: safeAction,
          catatan: actionNotes,
          namaPetugasGA: actionGaName,
          ttdPetugasGA: actionGaSig,
          namaPetugasRegist: actionRegistName,
          ttdPetugasRegist: actionRegistSig,
          tanggal: `${localTodayJakarta()}T${new Date().toTimeString().slice(0, 8)}`,
        },
        ...sigs,
      ]);
      if (kind === 'parking') {
        const fresh = (await erpApi.getParkingCards(token)).cards;
        const targets = fresh.filter((c) => c.cardNumber === actionCard.cardNumber && cardJenisKendaraan(c) === cardJenisKendaraan(actionCard));
        for (const t of targets.length ? targets : [actionCard as ParkingCardRecord]) await erpApi.actionParkingCard(token, t.id, payload);
      } else {
        const fresh = (await erpApi.getAccessCards(token)).cards;
        const targets = fresh.filter((c) => c.cardNumber === actionCard.cardNumber && isVisitorCard(c) === (variant === 'visitor'));
        for (const t of targets.length ? targets : [actionCard as AccessCardRecord]) await erpApi.actionAccessCard(token, t.id, payload);
      }
      setCardSignatures(loadLocalCollection<Record<string, string>>('parkingCardSignatures'));
      closeActionModal();
      await load();
    } catch (err) {
      if (pendingSigId) {
        try { saveLocalCollection('parkingCardSignatures', loadLocalCollection<Record<string, string>>('parkingCardSignatures').filter((sig) => sig.id !== pendingSigId)); } catch {}
      }
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status kartu.');
    }
  };

  const statusColor = (status: string) => {
    if (status === 'Active') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300';
    if (status === 'Blocked') return 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300';
    if (status === 'Lost') return 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300';
    if (status === 'Returned') return 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300';
    return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
  };



  const fmtDdMmYyyy = (iso: string) => { const [y,m,d]=(iso||'').slice(0,10).split('-'); return y&&m&&d ? `${d}/${m}/${y}` : iso || '-'; };
  const parseNote = (notes: string | undefined, label: string) => {
    const m = (notes || '').match(new RegExp(label + ': ([^|]+)'));
    return m ? m[1].trim() : '';
  };
  const sigMatchesCard = (sig: Record<string, string>, c: ParkingCardRecord | AccessCardRecord) =>
    sigMatchesCardNumber(sig, c.cardNumber, kind === 'parking' ? cardJenisKendaraan(c) : undefined);
  const latestCardSig = (
    c: ParkingCardRecord | AccessCardRecord,
    predicate: (sig: Record<string, string>) => boolean,
  ) => [...currentOwnerSigs(c)].reverse().find(predicate);
  const cardSigsSorted = (c: ParkingCardRecord | AccessCardRecord) =>
    cardSignatures.filter((sig) => sigMatchesCard(sig, c)).sort((a, b) => `${sigEventTime(a)}|${a.id || ''}`.localeCompare(`${sigEventTime(b)}|${b.id || ''}`));
  // Current owner = latest Penambahan event (reused card), not the first.
  const currentRegSig = (c: ParkingCardRecord | AccessCardRecord) => {
    const sigs = cardSigsSorted(c);
    return [...sigs].reverse().find((sig) => sig.mode !== 'tindakan' && sig.mode !== 'kehilangan') ||
      [...sigs].reverse().find((sig) => sig.mode !== 'tindakan');
  };
  const displayTanggalSerahTerima = (c: ParkingCardRecord | AccessCardRecord) =>
    currentRegSig(c)?.tanggalSerahTerima ||
    parseNote(c.notes, 'Tanggal Serah Terima') ||
    (c as ParkingCardRecord).registrationDate ||
    c.expirationDate;
  const displayNamaSerah = (c: ParkingCardRecord | AccessCardRecord) =>
    currentRegSig(c)?.namaSerah ||
    parseNote(c.notes, 'Pihak Serah') ||
    '-';
  const displayNamaTerima = (c: ParkingCardRecord | AccessCardRecord) =>
    currentRegSig(c)?.namaTerima ||
    parseNote(c.notes, 'Penerima') ||
    c.holderName ||
    '-';
  const currentOwnerSigs = (c: ParkingCardRecord | AccessCardRecord) => {
    const sigs = cardSigsSorted(c);
    const reg = currentRegSig(c);
    if (!reg) return sigs;
    const idx = sigs.indexOf(reg);
    return idx >= 0 ? sigs.slice(idx) : sigs;
  };
  const displayKehilangan = (c: ParkingCardRecord | AccessCardRecord) => {
    const entries = new Map<number, string>();
    // Only kehilangan of the current owner period, not a previous owner.
    currentOwnerSigs(c).forEach((sig) => collectKehilanganFromSignature(sig, entries));
    if (!entries.size && !currentRegSig(c)) {
      collectKehilanganEntries(c.notes, entries);
      [...history].reverse().filter((h) => h.cardId === c.id).forEach((h) => collectKehilanganEntries(h.notes, entries));
    }
    if (!entries.size) return '-';
    return [...entries.entries()].sort((a, b) => a[0] - b[0]).map(([index, value]) => `Kehilangan ${index}: ${value}`).join(', ');
  };
  const displayCatatan = (c: ParkingCardRecord | AccessCardRecord) => {
    const kehilangan = displayKehilangan(c);
    const tindakan = [...currentOwnerSigs(c)].reverse().find((sig) => sig.mode === 'tindakan' && sig.catatan);
    const parts = [kehilangan !== '-' ? kehilangan : '', tindakan?.catatan || ''].filter(Boolean);
    return parts.length ? parts.join(' | ') : '-';
  };
  const openHistoryView=(c:any)=>{
    const isAccess=kind!=='parking';
    const jenis=isAccess?(parseNote(c.notes,'Unit')||c.accessLocation||'-'):cardJenisKendaraan(c);
    const sigs=cardSignatures.filter((sig)=>sigMatchesCard(sig,c)).slice().sort((a,b)=>`${a.tanggalSerahTerima||a.tanggal||''}|${a.id||''}`.localeCompare(`${b.tanggalSerahTerima||b.tanggal||''}|${b.id||''}`));
    const statusForSig=(sig:Record<string,string>,idx:number)=>{
      if(sig.mode==='tindakan') return sig.action==='lost'?'Lost':sig.action==='deactivate'?'Inactive':'Active';
      if(sig.mode==='kehilangan') return 'Lost';
      return 'Active'; void idx;
    };
    let rowsH=sigs.map((sig,idx)=>{
      const iso=sig.tanggalSerahTerima||sig.tanggal||'';
      const kehilanganEntries=new Map<number,string>();
      collectKehilanganFromSignature(sig,kehilanganEntries);
      const catatan=sig.mode==='tindakan' ? (sig.catatan||'-') : (kehilanganEntries.size?[...kehilanganEntries.entries()].sort((a,b)=>a[0]-b[0]).map(([i,v])=>`Kehilangan ${i}: ${v}`).join(', '):'-');
      return {
        tanggal:fmtDdMmYyyy(iso||displayTanggalSerahTerima(c)),
        sortKey: sigEventTime(sig) || `${iso}|${sig.id||idx}`,
        jenis:isAccess?(sig.unit||jenis):jenis,
        unit:isAccess?(sig.unit||jenis):undefined,
        noKartu:c.cardNumber,
        serah:sig.mode==='tindakan'?(sig.namaPetugasGA||'-'):(sig.namaSerah||displayNamaSerah(c)),
        terima:sig.mode==='tindakan'?(sig.namaPetugasRegist||'-'):(sig.namaTerima||displayNamaTerima(c)),
        status:statusForSig(sig,idx),
        catatan, kehilanganEntries:[...kehilanganEntries.entries()].map(([index,value])=>({index,value})), eventOrder:sig.mode==='tindakan'?3:sig.mode==='kehilangan'?2:1, currentStatus:c.status, currentCatatan:displayCatatan(c),
        ttdSerah:sig.mode==='tindakan'?(sig.ttdPetugasGA||''):(sig.ttdSerah||''),
        ttdTerima:sig.mode==='tindakan'?(sig.ttdPetugasRegist||''):(sig.ttdTerima||''),
        mode:sig.mode==='kehilangan'?'Kehilangan':sig.mode==='tindakan'?'Tindakan':'Penambahan',
        variant:isAccess?(variant==='visitor'?'visitor' as const:'akses' as const):undefined,
      };
    });
    if(!rowsH.some((r)=>r.mode==='Penambahan')){
      const hist=[...history].reverse().find((h)=>h.cardId===c.id);
      const awalIso=parseNote(c.notes,'Tanggal Serah Terima')||(c as ParkingCardRecord).registrationDate||hist?.createdAt?.slice(0,10)||displayTanggalSerahTerima(c);
      rowsH.unshift({tanggal:fmtDdMmYyyy(awalIso),sortKey:awalIso,jenis,unit:isAccess?jenis:undefined,noKartu:c.cardNumber,serah:displayNamaSerah(c),terima:displayNamaTerima(c),status:'Active',currentStatus:c.status,currentCatatan:displayCatatan(c),catatan:'-',kehilanganEntries:[],eventOrder:0,ttdSerah:'',ttdTerima:'',mode:'Penambahan',variant:isAccess?(variant==='visitor'?'visitor' as const:'akses' as const):undefined} as any);
    }
    // Old owners: duplicate registration rows without a signature event
    // still appear, so their history stays accessible from the card.
    const dupRows = (kind === 'parking' ? parkingCards : accessCards).filter((x: any) => x.cardNumber === c.cardNumber && (kind === 'parking' ? cardJenisKendaraan(x) === cardJenisKendaraan(c) : isVisitorCard(x) === (variant === 'visitor')));
    for (const dup of dupRows) {
      const dupDate = parseNote(dup.notes, 'Tanggal Serah Terima') || dup.registrationDate || '';
      const dupSerah = parseNote(dup.notes, 'Pihak Serah');
      const dupTerima = parseNote(dup.notes, 'Penerima') || dup.holderName || '';
      const already = rowsH.some((r: any) => r.mode === 'Penambahan' && r.tanggal === fmtDdMmYyyy(dupDate) && (r.terima === dupTerima || r.serah === dupSerah));
      if (!already && (dupSerah || dupTerima)) {
        rowsH.push({ tanggal: fmtDdMmYyyy(dupDate), sortKey: dupDate, jenis, unit: isAccess ? jenis : undefined, noKartu: c.cardNumber, serah: dupSerah || '-', terima: dupTerima || '-', status: dup.status || 'Active', currentStatus: c.status, currentCatatan: displayCatatan(c), catatan: '-', kehilanganEntries: [], eventOrder: 0, ttdSerah: '', ttdTerima: '', mode: 'Penambahan', variant: isAccess ? (variant === 'visitor' ? 'visitor' as const : 'akses' as const) : undefined } as any);
      }
    }
    setHistoryView({jenis,noKartu:c.cardNumber,rows:rowsH,isAccess,isVisitor:variant==='visitor'});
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
          'Tanggal Serah Terima': fmtDdMmYyyy(displayTanggalSerahTerima(c)),
          'Jenis Kendaraan': parseNote(c.notes, 'Jenis Kendaraan') || c.departmentName,
          'No. Kartu': c.cardNumber,
          'Nama Pihak Serah': displayNamaSerah(c) === '-' ? '' : displayNamaSerah(c),
          'Nama Pihak Penerima': displayNamaTerima(c) === '-' ? '' : displayNamaTerima(c),
          Status: cardStatusLabel(c.status),
          Catatan: displayCatatan(c),
        })),
        { generatedBy: userName },
      );
    } else {
      exportRowsToExcel(
        'Laporan-Access-Card',
        'Laporan Manajemen Kartu Akses (Access Card)',
        ['Tanggal Serah Terima', 'Unit', 'No. Kartu', 'Nama Pihak Serah', 'Nama Pihak Penerima', 'Status', 'Catatan'],
        (filtered as AccessCardRecord[]).map((c) => ({
          'Tanggal Serah Terima': fmtDdMmYyyy(displayTanggalSerahTerima(c)),
          Unit: parseNote(c.notes, 'Unit') || c.accessLocation,
          'No. Kartu': c.cardNumber,
          'Nama Pihak Serah': displayNamaSerah(c) === '-' ? '' : displayNamaSerah(c),
          'Nama Pihak Penerima': displayNamaTerima(c) === '-' ? '' : displayNamaTerima(c),
          Status: cardStatusLabel(c.status),
          Catatan: displayCatatan(c),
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
              onClick={() => { setRegistrasiMode('penambahan'); openCreateModal(); }}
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
          { label: 'Aktif', count: highlightRows.filter((r) => r.status === 'Active').length },
          {
            label: 'Tidak Aktif',
            count: highlightRows.filter((r) => r.status !== 'Active' && r.status !== 'Lost').length,
          },
          { label: 'Hilang', count: highlightRows.filter((r) => r.status === 'Lost').length },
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
              aria-label={kind === 'parking' ? 'Filter kendaraan' : 'Filter lantai'}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
{kind==='parking' ? (<><option value="ALL">Semua Kendaraan</option><option value="Motor">Motor</option><option value="Mobil">Mobil</option></>) : (<><option value="ALL">Semua Lantai</option><option value="5">Lantai 5</option><option value="6">Lantai 6</option><option value="7">Lantai 7</option><option value="8">Lantai 8</option></>)}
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
                      <td className="px-4 py-3">{fmtDdMmYyyy(displayTanggalSerahTerima(c))}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Jenis Kendaraan') || c.departmentName || '-'}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-blue-600 dark:text-sky-400">{c.cardNumber}</td>
                      <td className="px-4 py-3">{displayNamaSerah(c)}</td>
                      <td className="px-4 py-3">{displayNamaTerima(c)}</td>
                      <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusColor(c.status)}`}>{cardStatusLabel(c.status)}</span></td>
                      <td className="px-4 py-3">{displayCatatan(c)}</td>
                      </>) : (<>
                      <td className="px-4 py-3">{fmtDdMmYyyy(displayTanggalSerahTerima(c))}</td>
                      <td className="px-4 py-3">{parseNote(c.notes, 'Unit') || (c as AccessCardRecord).accessLocation || '-'}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-blue-600 dark:text-sky-400">{c.cardNumber}</td>
                      <td className="px-4 py-3">{displayNamaSerah(c)}</td>
                      <td className="px-4 py-3">{displayNamaTerima(c)}</td>
                      <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusColor(c.status)}`}>{cardStatusLabel(c.status)}</span></td>
                      <td className="px-4 py-3">{displayCatatan(c)}</td>
                      </>)}
                      <td className="px-4 py-3 text-center">
                        {(<button type="button" title="Riwayat Registrasi Kartu" aria-label="Riwayat Registrasi Kartu" onClick={()=>openHistoryView(c)} className="inline-flex items-center px-2 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-black dark:text-white"><Eye className="w-3.5 h-3.5" /></button>)}
                        {kind === 'parking' && canEdit && (<button type="button" title="Registrasi Kehilangan" aria-label="Registrasi Kehilangan" onClick={() => { const jenis = cardJenisKendaraan(c); setRegistrasiMode('kehilangan'); openCreateModal(); setKehilanganTargetId(c.id); setJenisKendaraan(jenis); setCardNumber(c.cardNumber); applyKehilanganHistory(c.cardNumber, jenis); }} className="inline-flex items-center px-2 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-black dark:text-white"><Wrench className="w-3.5 h-3.5" /></button>)}
                        {kind !== 'parking' && canEdit && (<button type="button" title="Registrasi Kehilangan" aria-label="Registrasi Kehilangan" onClick={() => { setRegistrasiMode('kehilangan'); openCreateModal(); setKehilanganTargetId(c.id); setUnitName(parseNote(c.notes, 'Unit') || (c as AccessCardRecord).accessLocation || ''); setCardNumber(c.cardNumber); applyKehilanganHistory(c.cardNumber); }} className="inline-flex items-center px-2 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-black dark:text-white"><Wrench className="w-3.5 h-3.5" /></button>)}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openActionModal(c)}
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
        <AccessCardAuditWorkspace userName={userName} variant={variant} />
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

      {historyView && (<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={()=>setHistoryView(null)}><div className="w-full max-w-5xl max-h-[92vh] overflow-auto rounded-xl bg-white p-5 space-y-3" onClick={e=>e.stopPropagation()}><div className="flex justify-between items-center"><h2 className="text-sm font-bold">{historyView.isVisitor ? 'Riwayat Registrasi Kartu Visitor' : historyView.isAccess ? 'Riwayat Registrasi Kartu Akses' : 'Riwayat Registrasi Kartu Parkir'} — {historyView.jenis} {historyView.noKartu}</h2><div className="flex gap-2"><button type="button" onClick={()=>downloadParkingCardHistoryPdf(historyView.jenis,historyView.noKartu,historyView.rows)} className="px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold">Download PDF</button><button type="button" onClick={()=>setHistoryView(null)} className="px-3 py-2 rounded-lg border text-xs font-bold">Tutup</button></div></div><iframe title="Preview PDF A4" className="w-full h-[70vh] border" src={buildParkingCardHistoryPdf(historyView.jenis,historyView.noKartu,historyView.rows).output('datauristring')} /></div></div>)}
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
                    <select required value={jenisKendaraan} onChange={(e) => { setJenisKendaraan(e.target.value); if (registrasiMode === 'kehilangan' && cardNumber) applyKehilanganHistory(cardNumber, e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                      <option value="">-- Pilih --</option><option>Motor</option><option>Mobil</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">No. Kartu</label>
                    <select required value={cardNumber} onChange={(e) => { setCardNumber(e.target.value); if (registrasiMode === 'kehilangan') applyKehilanganHistory(e.target.value, jenisKendaraan); }} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih No. Kartu --</option>{Array.from({length: jenisKendaraan === 'Motor' ? 30 : 85}, (_, i) => i + 1).filter((n) => n <= 85).map((n) => <option key={n} value={`RWI ${n}`}>RWI {n}</option>)}</select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tanggal Serah Terima</label>
                    <MayapadaDatePicker required value={localTodayJakarta()} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs cursor-not-allowed" disabled clearable={false} onChange={() => {}} />
                  </div>
                </div>
                {registrasiMode === 'kehilangan' && (
                  <div className="space-y-2">
                    {kehilanganList.map((v, i) => (
                      <div key={i}>
                        <label className="block text-xs font-semibold mb-1">Kehilangan {i + 1}</label>
                        <div className="flex gap-2">
                          <input type="text" required disabled={i < kehilanganLockedCount} value={v} onChange={(e) => setKehilanganList(kehilanganList.map((x, j) => j === i ? e.target.value : x))} className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                          {i >= kehilanganLockedCount && kehilanganList.length > kehilanganLockedCount + 1 && (
                            <button type="button" onClick={() => setKehilanganList(kehilanganList.filter((_, j) => j !== i))} className="px-3 py-2 rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-300 text-xs font-semibold">Hapus</button>
                          )}
                        </div>
                      </div>
                    ))}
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
                    <select required value={unitName} onChange={(e) => { setUnitName(e.target.value); setCardNumber(''); setKehilanganList(['']); setKehilanganLockedCount(0); setKehilanganTargetId(''); }} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih Unit --</option><option value="IPD 5">IPD 5</option><option value="IPD 7">IPD 7</option><option value="IPD 8">IPD 8</option>{unitName && !['IPD 5','IPD 7','IPD 8'].includes(unitName) && <option value={unitName}>{unitName}</option>}</select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">No. Kartu</label>
                    <select required value={cardNumber} onChange={(e) => { setCardNumber(e.target.value); if (registrasiMode === 'kehilangan') applyKehilanganHistory(e.target.value); }} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="">-- Pilih No. Kartu --</option>{['5001','5002','5003','5005','5006','5007','5008','5009','5010','5011-1','5011-2','5011-3','5011-5','5011-6','5012-1','5012-2','5012-3','5012-5','5012-6','5015','5016','5017','5018','5019','5020','5021','7001','7002','7003','7005','7006-1','7006-2','7007','7008-1','7008-2','7009-1','7009-2','7009-3','7010-1','7010-2','7010-3','7011-1','7011-2','7011-3','7011-5','7011-6','7012-1','7012-2','7015-1','7015-2','7015-3','7015-5','7015-6','7016-1','7016-2','7016-3','7016-5','7016-6','7017','8001','8002','8003','8004','8005','8006','8007','8008','8009','8010','8011-1','8011-2','8012-1','8012-2','8015-1','8015-2','8016-1','8016-2','8017-1','8017-2','8017-3','8018-1','8018-2','8019'].filter((r) => !unitName || r.startsWith(unitName.replace('IPD ',''))).map((r) => <option key={r} value={r}>{r}</option>)}{cardNumber && !['5001','5002','5003','5005','5006','5007','5008','5009','5010','5011-1','5011-2','5011-3','5011-5','5011-6','5012-1','5012-2','5012-3','5012-5','5012-6','5015','5016','5017','5018','5019','5020','5021','7001','7002','7003','7005','7006-1','7006-2','7007','7008-1','7008-2','7009-1','7009-2','7009-3','7010-1','7010-2','7010-3','7011-1','7011-2','7011-3','7011-5','7011-6','7012-1','7012-2','7015-1','7015-2','7015-3','7015-5','7015-6','7016-1','7016-2','7016-3','7016-5','7016-6','7017','8001','8002','8003','8004','8005','8006','8007','8008','8009','8010','8011-1','8011-2','8012-1','8012-2','8015-1','8015-2','8016-1','8016-2','8017-1','8017-2','8017-3','8018-1','8018-2','8019'].includes(cardNumber) && <option value={cardNumber}>{cardNumber}</option>}</select>
                  </div>
                </div>
                {registrasiMode === 'kehilangan' && (
                  <div className="space-y-2">
                    {kehilanganList.map((v, i) => (
                      <div key={i}>
                        <label className="block text-xs font-semibold mb-1">Kehilangan {i + 1}</label>
                        <div className="flex gap-2">
                          <input type="text" required disabled={i < kehilanganLockedCount} value={v} onChange={(e) => setKehilanganList(kehilanganList.map((x, j) => j === i ? e.target.value : x))} className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                          {i >= kehilanganLockedCount && kehilanganList.length > kehilanganLockedCount + 1 && (
                            <button type="button" onClick={() => setKehilanganList(kehilanganList.filter((_, j) => j !== i))} className="px-3 py-2 rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-300 text-xs font-semibold">Hapus</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <input type="text" required value={namaSerah} onChange={(e) => setNamaSerah(e.target.value)} placeholder="Nama Pihak Serah" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdSerah} onChange={setTtdSerah} label="Tanda Tangan Digital Pihak Serah" />
                  </div>
                  <div>
                    <input type="text" required value={namaTerima} onChange={(e) => setNamaTerima(e.target.value)} placeholder="Nama Penerima" className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    <SignaturePad value={ttdTerima} onChange={setTtdTerima} label="Tanda Tangan Digital Penerima" />
                  </div>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={closeCreateModal} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" disabled={!namaSerah.trim()||!ttdSerah||!namaTerima.trim()||!ttdTerima} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">Terbitkan & Aktivasi</button>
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

            {(()=>{const t=latestCardSig(actionCard,(sig)=>sig.mode==='tindakan'); return t ? (<div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 space-y-2"><div className="text-xs font-semibold">Tindakan Terakhir{t.tanggal?` — ${fmtDdMmYyyy(t.tanggal)}`:''} · {t.action==='lost'?'Hilang':t.action==='deactivate'?'Tidak Aktif':'Aktif'}{t.catatan?`: ${t.catatan}`:''}</div><div className="grid grid-cols-2 gap-3"><div><div className="text-[11px] font-semibold mb-1">Petugas GA: {t.namaPetugasGA||'-'}</div>{t.ttdPetugasGA && <img src={t.ttdPetugasGA} alt="TTD Petugas GA" className="w-full border rounded-lg bg-white" />}</div><div><div className="text-[11px] font-semibold mb-1">Petugas Regist: {t.namaPetugasRegist||'-'}</div>{t.ttdPetugasRegist && <img src={t.ttdPetugasRegist} alt="TTD Petugas Regist" className="w-full border rounded-lg bg-white" />}</div></div></div>) : null;})()}
            <div>
              <label className="block text-xs font-semibold mb-1">Catatan</label>
              <input type="text" required value={actionNotes} onChange={(e) => setActionNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label className="block text-xs font-semibold mb-1">Nama Petugas GA</label><SignaturePad value={actionGaSig} onChange={setActionGaSig} nameValue={actionGaName} onNameChange={setActionGaName} label={kind === 'parking' ? '' : 'Tanda Tangan'} /></div>
              <div><label className="block text-xs font-semibold mb-1">Nama Petugas Regist</label><SignaturePad value={actionRegistSig} onChange={setActionRegistSig} nameValue={actionRegistName} onNameChange={setActionRegistName} label={kind === 'parking' ? '' : 'Tanda Tangan'} /></div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={closeActionModal} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" disabled={!actionNotes.trim()||!actionGaName.trim()||!actionGaSig||!actionRegistName.trim()||!actionRegistSig} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">Terapkan</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
