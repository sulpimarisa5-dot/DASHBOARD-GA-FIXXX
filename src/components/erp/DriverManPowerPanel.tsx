import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  CalendarDays,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { exportRowsToExcel } from '../../utils/exportUtils';
import { loadLocalCollection, saveLocalCollection } from '../../utils/localErpStore';

type ManPowerSubTab = 'jadwal-dinas' | 'sertifikasi-wajib';

type ShiftType = 'Pagi' | 'Siang' | 'Malam' | 'Libur' | 'Cuti';

interface DriverScheduleRecord {
  id: string;
  driverName: string;
  unitRole: string;
  dutyDate: string;
  shift: ShiftType;
  notes: string;
  updatedAt: string;
}

interface DriverCertificationRecord {
  id: string;
  driverName: string;
  certType: string;
  certNumber: string;
  issueDate: string;
  expiryDate: string;
  notes: string;
  updatedAt: string;
}

interface DriverManPowerPanelProps {
  userName: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

const SCHEDULES_KEY = 'mhkn_driver_manpower_schedules_v1';
const CERTS_KEY = 'mhkn_driver_manpower_certs_v1';

const UNIT_ROLE_OPTIONS = [
  'Driver Operasional',
  'Driver Ambulance',
  'Kurir',
  'Koordinator Driver',
  'Lainnya',
] as const;

const SHIFT_OPTIONS: Array<{ value: ShiftType; label: string }> = [
  { value: 'Pagi', label: 'Pagi (07.00 - 14.00)' },
  { value: 'Siang', label: 'Siang (14.00 - 21.00)' },
  { value: 'Malam', label: 'Malam (21.00 - 07.00)' },
  { value: 'Libur', label: 'Libur' },
  { value: 'Cuti', label: 'Cuti' },
];

const CERT_TYPE_OPTIONS = [
  'SIM A',
  'SIM B1',
  'SIM B2',
  'SIM C',
  'BTCLS',
  'Pelatihan Ambulans',
  'Defensive Driving',
  'APAR / K3',
  'Lainnya',
] as const;

function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatDateDdMmYy(iso: string): string {
  const parts = (iso || '').slice(0, 10).split('-');
  if (parts.length !== 3) return iso || '-';
  return `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}`;
}

function getDaysUntil(isoDate: string): number | null {
  const clean = (isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const today = new Date(`${getTodayIso()}T00:00:00`);
  const target = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function getCertStatus(expiryDate: string): 'Aktif' | 'Segera Habis' | 'Kedaluwarsa' {
  const days = getDaysUntil(expiryDate);
  if (days === null) return 'Aktif';
  if (days < 0) return 'Kedaluwarsa';
  if (days <= 30) return 'Segera Habis';
  return 'Aktif';
}

function loadList<T>(key: string): T[] {
  const coll = key === SCHEDULES_KEY ? loadLocalCollection<T>('manpowerSchedules') : loadLocalCollection<T>('manpowerCerts');
  if (coll.length) return coll;
  // Koleksi kosong bisa berarti semua dihapus / pengosongan 30 Des:
  // legacy localStorage hanya dipakai bila belum pernah ada penanda migrasi.
  try {
    if (window.localStorage.getItem(`${key}__migrated`)) return [];
  } catch {}
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function saveList<T>(key: string, items: T[], deletedIds: string[] = []): void {
  saveLocalCollection(key === SCHEDULES_KEY ? 'manpowerSchedules' : 'manpowerCerts', items, deletedIds);
  try {
    // Legacy localStorage tidak ditulis ulang dari state panel yang bisa
    // basi; sumber kebenaran adalah koleksi DB yang tersinkronisasi.
    window.localStorage.setItem(`${key}__migrated`, '1');
  } catch { /* ignore */ }
}

export function DriverManPowerPanel({
  userName,
  canCreate,
  canEdit,
  canDelete,
}: DriverManPowerPanelProps) {
  const [activeTab, setActiveTab] = useState<ManPowerSubTab>('jadwal-dinas');

  // Jadwal Dinas state
  const [schedules, setSchedules] = useState<DriverScheduleRecord[]>(() =>
    loadList<DriverScheduleRecord>(SCHEDULES_KEY),
  );
  const [scheduleSearch, setScheduleSearch] = useState('');
  const [scheduleMonthFilter, setScheduleMonthFilter] = useState('');
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [sDriverName, setSDriverName] = useState('');
  const [sUnitRole, setSUnitRole] = useState<string>(UNIT_ROLE_OPTIONS[0]);
  const [sDutyDate, setSDutyDate] = useState(() => getTodayIso());
  const [sShift, setSShift] = useState<ShiftType>('Pagi');
  const [sNotes, setSNotes] = useState('');
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  // Sertifikasi Wajib state
  const [certs, setCerts] = useState<DriverCertificationRecord[]>(() =>
    loadList<DriverCertificationRecord>(CERTS_KEY),
  );
  const [certSearch, setCertSearch] = useState('');
  const [certStatusFilter, setCertStatusFilter] = useState<
    'ALL' | 'Aktif' | 'Segera Habis' | 'Kedaluwarsa'
  >('ALL');
  const [certModalOpen, setCertModalOpen] = useState(false);
  const [editingCertId, setEditingCertId] = useState<string | null>(null);
  const [cDriverName, setCDriverName] = useState('');
  const [cCertType, setCCertType] = useState<string>(CERT_TYPE_OPTIONS[0]);
  const [cCertTypeOther, setCCertTypeOther] = useState('');
  const [cCertNumber, setCCertNumber] = useState('');
  const [cIssueDate, setCIssueDate] = useState(() => getTodayIso());
  const [cExpiryDate, setCExpiryDate] = useState('');
  const [cNotes, setCNotes] = useState('');
  const [certError, setCertError] = useState<string | null>(null);

  const modalOpenRef = useRef(false);
  modalOpenRef.current = scheduleModalOpen || certModalOpen;
  useEffect(() => {
    const refresh = () => {
      if (modalOpenRef.current) return; // form terbuka tidak ditimpa
      setSchedules(loadList<DriverScheduleRecord>(SCHEDULES_KEY));
      setCerts(loadList<DriverCertificationRecord>(CERTS_KEY));
    };
    const onMutated = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (source === 'firestore-remote' || source === 'broadcast-remote' || source === 'storage-remote') refresh();
    };
    window.addEventListener('mhkn-ga-data-mutated', onMutated);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('mhkn-ga-data-mutated', onMutated);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const filteredSchedules = useMemo(() => {
    const q = scheduleSearch.trim().toLowerCase();
    return [...schedules]
      .filter((item) => {
        if (scheduleMonthFilter && (item.dutyDate || '').slice(0, 7) !== scheduleMonthFilter) {
          return false;
        }
        if (!q) return true;
        return (
          item.driverName.toLowerCase().includes(q) ||
          item.unitRole.toLowerCase().includes(q) ||
          item.shift.toLowerCase().includes(q) ||
          (item.notes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.dutyDate || '').localeCompare(a.dutyDate || ''));
  }, [schedules, scheduleSearch, scheduleMonthFilter]);

  const certSummary = useMemo(() => {
    let aktif = 0;
    let segera = 0;
    let expired = 0;
    for (const c of certs) {
      const st = getCertStatus(c.expiryDate);
      if (st === 'Aktif') aktif += 1;
      else if (st === 'Segera Habis') segera += 1;
      else expired += 1;
    }
    return { aktif, segera, expired };
  }, [certs]);

  const filteredCerts = useMemo(() => {
    const q = certSearch.trim().toLowerCase();
    return [...certs]
      .filter((item) => {
        const st = getCertStatus(item.expiryDate);
        if (certStatusFilter !== 'ALL' && st !== certStatusFilter) return false;
        if (!q) return true;
        return (
          item.driverName.toLowerCase().includes(q) ||
          item.certType.toLowerCase().includes(q) ||
          (item.certNumber || '').toLowerCase().includes(q) ||
          (item.notes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''));
  }, [certs, certSearch, certStatusFilter]);

  const openAddSchedule = () => {
    setScheduleError(null);
    setEditingScheduleId(null);
    setSDriverName('');
    setSUnitRole(UNIT_ROLE_OPTIONS[0]);
    setSDutyDate(getTodayIso());
    setSShift('Pagi');
    setSNotes('');
    setScheduleModalOpen(true);
  };

  const openEditSchedule = (rec: DriverScheduleRecord) => {
    setScheduleError(null);
    setEditingScheduleId(rec.id);
    setSDriverName(rec.driverName);
    setSUnitRole(rec.unitRole);
    setSDutyDate(rec.dutyDate);
    setSShift(rec.shift);
    setSNotes(rec.notes || '');
    setScheduleModalOpen(true);
  };

  const handleSaveSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    setScheduleError(null);
    if (!sDriverName.trim()) {
      setScheduleError('Nama Driver wajib diisi.');
      return;
    }
    if (!sDutyDate) {
      setScheduleError('Tanggal Dinas wajib diisi.');
      return;
    }
    const nowIso = new Date().toISOString();
    let next: DriverScheduleRecord[];
    if (editingScheduleId) {
      next = schedules.map((item) =>
        item.id === editingScheduleId
          ? {
              ...item,
              driverName: sDriverName.trim(),
              unitRole: sUnitRole,
              dutyDate: sDutyDate,
              shift: sShift,
              notes: sNotes.trim(),
              updatedAt: nowIso,
            }
          : item,
      );
    } else {
      const created: DriverScheduleRecord = {
        id: `mp-sch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        driverName: sDriverName.trim(),
        unitRole: sUnitRole,
        dutyDate: sDutyDate,
        shift: sShift,
        notes: sNotes.trim(),
        updatedAt: nowIso,
      };
      next = [created, ...schedules];
    }
    setSchedules(next);
    saveList(SCHEDULES_KEY, next);
    setScheduleModalOpen(false);
  };

  const handleDeleteSchedule = (id: string) => {
    const next = schedules.filter((item) => item.id !== id);
    setSchedules(next);
    saveList(SCHEDULES_KEY, next, [id]);
  };

  const handleExportSchedulesExcel = () => {
    exportRowsToExcel(
      `Man-Power-Jadwal-Dinas-${scheduleMonthFilter || 'semua'}`,
      'Jadwal Dinas Driver & Transport MHKN',
      ['Tanggal', 'Nama Driver', 'Jabatan / Unit', 'Shift', 'Catatan'],
      filteredSchedules.map((r) => ({
        Tanggal: formatDateDdMmYy(r.dutyDate),
        'Nama Driver': r.driverName,
        'Jabatan / Unit': r.unitRole,
        Shift: r.shift,
        Catatan: r.notes || '-',
      })),
      { generatedBy: userName, periodLabel: scheduleMonthFilter || 'Semua Periode' },
    );
  };

  const openAddCert = () => {
    setCertError(null);
    setEditingCertId(null);
    setCDriverName('');
    setCCertType(CERT_TYPE_OPTIONS[0]);
    setCCertTypeOther('');
    setCCertNumber('');
    setCIssueDate(getTodayIso());
    setCExpiryDate('');
    setCNotes('');
    setCertModalOpen(true);
  };

  const openEditCert = (rec: DriverCertificationRecord) => {
    setCertError(null);
    setEditingCertId(rec.id);
    setCDriverName(rec.driverName);
    const isPreset = (CERT_TYPE_OPTIONS as readonly string[]).includes(rec.certType);
    setCCertType(isPreset ? rec.certType : 'Lainnya');
    setCCertTypeOther(isPreset ? '' : rec.certType);
    setCCertNumber(rec.certNumber || '');
    setCIssueDate(rec.issueDate || '');
    setCExpiryDate(rec.expiryDate || '');
    setCNotes(rec.notes || '');
    setCertModalOpen(true);
  };

  const handleSaveCert = (e: React.FormEvent) => {
    e.preventDefault();
    setCertError(null);
    if (!cDriverName.trim()) {
      setCertError('Nama Driver wajib diisi.');
      return;
    }
    const finalCertType = cCertType === 'Lainnya' ? cCertTypeOther.trim() : cCertType;
    if (!finalCertType) {
      setCertError('Jenis Sertifikasi wajib diisi.');
      return;
    }
    if (!cExpiryDate) {
      setCertError('Tanggal Kedaluwarsa wajib diisi.');
      return;
    }
    const nowIso = new Date().toISOString();
    let next: DriverCertificationRecord[];
    if (editingCertId) {
      next = certs.map((item) =>
        item.id === editingCertId
          ? {
              ...item,
              driverName: cDriverName.trim(),
              certType: finalCertType,
              certNumber: cCertNumber.trim(),
              issueDate: cIssueDate,
              expiryDate: cExpiryDate,
              notes: cNotes.trim(),
              updatedAt: nowIso,
            }
          : item,
      );
    } else {
      const created: DriverCertificationRecord = {
        id: `mp-cert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        driverName: cDriverName.trim(),
        certType: finalCertType,
        certNumber: cCertNumber.trim(),
        issueDate: cIssueDate,
        expiryDate: cExpiryDate,
        notes: cNotes.trim(),
        updatedAt: nowIso,
      };
      next = [created, ...certs];
    }
    setCerts(next);
    saveList(CERTS_KEY, next);
    setCertModalOpen(false);
  };

  const handleDeleteCert = (id: string) => {
    const next = certs.filter((item) => item.id !== id);
    setCerts(next);
    saveList(CERTS_KEY, next, [id]);
  };

  const handleExportCertsExcel = () => {
    exportRowsToExcel(
      `Man-Power-Sertifikasi-Wajib-${getTodayIso()}`,
      'Daftar Sertifikasi Wajib Driver & Transport MHKN',
      [
        'Nama Driver',
        'Jenis Sertifikasi',
        'Nomor Sertifikat / SIM',
        'Tanggal Terbit',
        'Tanggal Kedaluwarsa',
        'Status',
        'Catatan',
      ],
      filteredCerts.map((r) => ({
        'Nama Driver': r.driverName,
        'Jenis Sertifikasi': r.certType,
        'Nomor Sertifikat / SIM': r.certNumber || '-',
        'Tanggal Terbit': r.issueDate ? formatDateDdMmYy(r.issueDate) : '-',
        'Tanggal Kedaluwarsa': r.expiryDate ? formatDateDdMmYy(r.expiryDate) : '-',
        Status: getCertStatus(r.expiryDate),
        Catatan: r.notes || '-',
      })),
      { generatedBy: userName, periodLabel: certStatusFilter === 'ALL' ? 'Semua Status' : certStatusFilter },
    );
  };

  const shiftBadgeClass = (shift: ShiftType) => {
    switch (shift) {
      case 'Pagi':
        return 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300';
      case 'Siang':
        return 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300';
      case 'Malam':
        return 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300';
      case 'Cuti':
        return 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300';
      default:
        return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-sub menu switcher: Jadwal Dinas | Sertifikasi Wajib */}
      <div className="glass-sunken p-1.5 rounded-2xl inline-flex flex-wrap gap-1.5 border border-white/80 dark:border-slate-700/60">
        <button
          type="button"
          onClick={() => setActiveTab('jadwal-dinas')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'jadwal-dinas'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          Jadwal Dinas
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sertifikasi-wajib')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'sertifikasi-wajib'
              ? 'btn-ocean shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/60'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          Sertifikasi Wajib
        </button>
      </div>

      {/* ==================== TAB 1: JADWAL DINAS ==================== */}
      {activeTab === 'jadwal-dinas' && (
        <div className="glass-raised rounded-2xl overflow-hidden border border-white/80 dark:border-slate-700/70">
          <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/70 dark:border-slate-700/60">
            <div>
              <h3 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
                Jadwal Dinas Man Power
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pengaturan jadwal dinas shift driver operasional, ambulance, dan kurir.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="glass-sunken rounded-xl inline-flex items-center gap-1.5 px-2.5 py-1.5">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={scheduleSearch}
                  onChange={(e) => setScheduleSearch(e.target.value)}
                  placeholder="Cari driver / shift..."
                  className="bg-transparent text-xs text-slate-700 dark:text-slate-200 outline-none w-36"
                />
              </div>
              <div className="glass-sunken rounded-xl inline-flex items-center gap-1 px-2.5 py-1.5">
                <input
                  type="month"
                  aria-label="Filter bulan jadwal dinas"
                  value={scheduleMonthFilter}
                  onChange={(e) => setScheduleMonthFilter(e.target.value)}
                  className="bg-transparent text-xs font-mono text-slate-700 dark:text-slate-200 outline-none"
                />
                {scheduleMonthFilter && (
                  <button
                    type="button"
                    onClick={() => setScheduleMonthFilter('')}
                    title="Tampilkan semua bulan"
                    className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={handleExportSchedulesExcel}
                className="btn-fresh inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export Excel
              </button>
              {canCreate && (
                <button
                  type="button"
                  onClick={openAddSchedule}
                  className="btn-ocean inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Jadwal Dinas
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tanggal</th>
                  <th className="px-4 py-3 font-semibold">Nama Driver</th>
                  <th className="px-4 py-3 font-semibold">Jabatan / Unit</th>
                  <th className="px-4 py-3 font-semibold">Shift</th>
                  <th className="px-4 py-3 font-semibold">Catatan</th>
                  {(canEdit || canDelete) && (
                    <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSchedules.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canEdit || canDelete ? 6 : 5}
                      className="px-4 py-10 text-center text-slate-400 dark:text-slate-500"
                    >
                      Belum ada data jadwal dinas. Klik &ldquo;Tambah Jadwal Dinas&rdquo; untuk menambahkan.
                    </td>
                  </tr>
                ) : (
                  filteredSchedules.map((rec) => (
                    <tr
                      key={rec.id}
                      className="hover:bg-sky-50/60 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-semibold whitespace-nowrap">
                        {formatDateDdMmYy(rec.dutyDate)}
                      </td>
                      <td className="px-4 py-3 font-bold text-[#0D3B7A] dark:text-white">
                        {rec.driverName}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                        {rec.unitRole}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-bold ${shiftBadgeClass(rec.shift)}`}
                        >
                          {rec.shift}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {rec.notes || '-'}
                      </td>
                      {(canEdit || canDelete) && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditSchedule(rec)}
                                title="Edit jadwal"
                                className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[#0D3B7A] dark:text-sky-300 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSchedule(rec.id)}
                                title="Hapus jadwal"
                                className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-rose-200 dark:border-rose-800/60 text-rose-600 cursor-pointer"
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
        </div>
      )}

      {/* ==================== TAB 2: SERTIFIKASI WAJIB ==================== */}
      {activeTab === 'sertifikasi-wajib' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Sertifikasi Aktif</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#00A859] mt-1">
                {certSummary.aktif}
              </div>
            </div>
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Segera Habis (&le; 30 Hari)
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
                {certSummary.segera}
              </div>
            </div>
            <div className="glass-raised rounded-2xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Kedaluwarsa</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-1">
                {certSummary.expired}
              </div>
            </div>
          </div>

          <div className="glass-raised rounded-2xl overflow-hidden border border-white/80 dark:border-slate-700/70">
            <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/70 dark:border-slate-700/60">
              <div>
                <h3 className="text-sm font-extrabold text-[#0D3B7A] dark:text-white">
                  Sertifikasi Wajib Driver &amp; Transport
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Monitoring masa berlaku SIM, pelatihan ambulans, BTCLS, defensive driving, dan sertifikasi wajib lainnya.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="glass-sunken rounded-xl inline-flex items-center gap-1.5 px-2.5 py-1.5">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={certSearch}
                    onChange={(e) => setCertSearch(e.target.value)}
                    placeholder="Cari driver / sertifikat..."
                    className="bg-transparent text-xs text-slate-700 dark:text-slate-200 outline-none w-36"
                  />
                </div>
                <select
                  aria-label="Filter status sertifikasi"
                  value={certStatusFilter}
                  onChange={(e) =>
                    setCertStatusFilter(
                      e.target.value as 'ALL' | 'Aktif' | 'Segera Habis' | 'Kedaluwarsa',
                    )
                  }
                  className="glass-sunken rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <option value="ALL">Semua Status</option>
                  <option value="Aktif">Aktif</option>
                  <option value="Segera Habis">Segera Habis</option>
                  <option value="Kedaluwarsa">Kedaluwarsa</option>
                </select>
                <button
                  type="button"
                  onClick={handleExportCertsExcel}
                  className="btn-fresh inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Export Excel
                </button>
                {canCreate && (
                  <button
                    type="button"
                    onClick={openAddCert}
                    className="btn-ocean inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Sertifikasi
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Nama Driver</th>
                    <th className="px-4 py-3 font-semibold">Jenis Sertifikasi</th>
                    <th className="px-4 py-3 font-semibold">No. Sertifikat / SIM</th>
                    <th className="px-4 py-3 font-semibold">Tanggal Terbit</th>
                    <th className="px-4 py-3 font-semibold">Kedaluwarsa</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Catatan</th>
                    {(canEdit || canDelete) && (
                      <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCerts.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit || canDelete ? 8 : 7}
                        className="px-4 py-10 text-center text-slate-400 dark:text-slate-500"
                      >
                        Belum ada data sertifikasi wajib. Klik &ldquo;Tambah Sertifikasi&rdquo; untuk menambahkan.
                      </td>
                    </tr>
                  ) : (
                    filteredCerts.map((rec) => {
                      const status = getCertStatus(rec.expiryDate);
                      const daysLeft = getDaysUntil(rec.expiryDate);
                      return (
                        <tr
                          key={rec.id}
                          className="hover:bg-sky-50/60 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-3 font-bold text-[#0D3B7A] dark:text-white">
                            {rec.driverName}
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-200">
                            {rec.certType}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">
                            {rec.certNumber || '-'}
                          </td>
                          <td className="px-4 py-3 font-mono whitespace-nowrap">
                            {rec.issueDate ? formatDateDdMmYy(rec.issueDate) : '-'}
                          </td>
                          <td className="px-4 py-3 font-mono whitespace-nowrap">
                            <div>{rec.expiryDate ? formatDateDdMmYy(rec.expiryDate) : '-'}</div>
                            {daysLeft !== null && (
                              <div className="text-[10.5px] text-slate-500">
                                {daysLeft < 0
                                  ? `Lewat ${Math.abs(daysLeft)} hari`
                                  : daysLeft === 0
                                    ? 'Berakhir hari ini'
                                    : `${daysLeft} hari lagi`}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[10.5px] font-bold ${
                                status === 'Aktif'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : status === 'Segera Habis'
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                                    : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                              }`}
                            >
                              {status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            {rec.notes || '-'}
                          </td>
                          {(canEdit || canDelete) && (
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => openEditCert(rec)}
                                    title="Edit sertifikasi"
                                    className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[#0D3B7A] dark:text-sky-300 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCert(rec.id)}
                                    title="Hapus sertifikasi"
                                    className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-900 border border-rose-200 dark:border-rose-800/60 text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TAMBAH / EDIT JADWAL DINAS ==================== */}
      {scheduleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveSchedule}
            className="w-full max-w-lg rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                {editingScheduleId ? 'Edit Jadwal Dinas' : 'Tambah Jadwal Dinas'}
              </h2>
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {scheduleError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {scheduleError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nama Driver
                </label>
                <input
                  type="text"
                  required
                  value={sDriverName}
                  onChange={(e) => setSDriverName(e.target.value)}
                  placeholder="Nama lengkap driver"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Jabatan / Unit
                </label>
                <select
                  value={sUnitRole}
                  onChange={(e) => setSUnitRole(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {UNIT_ROLE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Dinas
                </label>
                <MayapadaDatePicker required value={sDutyDate} onChange={(val) => setSDutyDate(val)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Shift
                </label>
                <select
                  value={sShift}
                  onChange={(e) => setSShift(e.target.value as ShiftType)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {SHIFT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Catatan
              </label>
              <input
                type="text"
                value={sNotes}
                onChange={(e) => setSNotes(e.target.value)}
                placeholder="Catatan tambahan (opsional)"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                className="px-4 py-2 rounded-xl glass-raised text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="btn-ocean px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: TAMBAH / EDIT SERTIFIKASI WAJIB ==================== */}
      {certModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveCert}
            className="w-full max-w-lg rounded-2xl glass-raised bg-white/95 dark:bg-[#0B1528]/95 border border-white/80 dark:border-slate-700 p-5 space-y-3.5 my-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0B2C5F] dark:text-white">
                {editingCertId ? 'Edit Sertifikasi Wajib' : 'Tambah Sertifikasi Wajib'}
              </h2>
              <button
                type="button"
                onClick={() => setCertModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {certError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {certError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nama Driver
                </label>
                <input
                  type="text"
                  required
                  value={cDriverName}
                  onChange={(e) => setCDriverName(e.target.value)}
                  placeholder="Nama lengkap driver"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Jenis Sertifikasi
                </label>
                <select
                  value={cCertType}
                  onChange={(e) => setCCertType(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {CERT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              {cCertType === 'Lainnya' && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Sebutkan Jenis Sertifikasi
                  </label>
                  <input
                    type="text"
                    required
                    value={cCertTypeOther}
                    onChange={(e) => setCCertTypeOther(e.target.value)}
                    placeholder="Contoh: Sertifikat P3K"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              )}
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nomor Sertifikat / SIM
                </label>
                <input
                  type="text"
                  value={cCertNumber}
                  onChange={(e) => setCCertNumber(e.target.value)}
                  placeholder="Nomor dokumen (opsional)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Terbit
                </label>
                <MayapadaDatePicker value={cIssueDate} onChange={(val) => setCIssueDate(val)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tanggal Kedaluwarsa
                </label>
                <MayapadaDatePicker required value={cExpiryDate} onChange={(val) => setCExpiryDate(val)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Catatan
              </label>
              <input
                type="text"
                value={cNotes}
                onChange={(e) => setCNotes(e.target.value)}
                placeholder="Catatan tambahan (opsional)"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCertModalOpen(false)}
                className="px-4 py-2 rounded-xl glass-raised text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="btn-ocean px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
