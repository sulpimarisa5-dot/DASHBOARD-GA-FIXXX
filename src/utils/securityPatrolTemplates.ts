import type {
  SecurityPatrolAreaCategory,
  SecurityPatrolItemEntry,
  SecurityPatrolSession,
} from '../types/erp';

export interface SecurityPatrolSessionMeta {
  code: SecurityPatrolSession;
  label: string;
  shortLabel: string;
  windowLabel: string;
  shiftGroup: 'Pagi' | 'Malam';
}

export const SECURITY_PATROL_SESSIONS: SecurityPatrolSessionMeta[] = [
  {
    code: 'P1',
    label: 'Pagi 1 (P1)',
    shortLabel: 'P1',
    windowLabel: '07:00 – 10:30',
    shiftGroup: 'Pagi',
  },
  {
    code: 'P2',
    label: 'Pagi 2 (P2)',
    shortLabel: 'P2',
    windowLabel: '10:30 – 14:00',
    shiftGroup: 'Pagi',
  },
  {
    code: 'M1',
    label: 'Malam 1 (M1)',
    shortLabel: 'M1',
    windowLabel: '19:00 – 23:00',
    shiftGroup: 'Malam',
  },
  {
    code: 'M2',
    label: 'Malam 2 (M2)',
    shortLabel: 'M2',
    windowLabel: '23:00 – 07:00',
    shiftGroup: 'Malam',
  },
];

export interface SecurityPatrolAreaDefinition {
  id: string;
  name: string;
  qrCode: string;
  floorLabel: string;
  roomsByCategory: Record<SecurityPatrolAreaCategory, string[]>;
}

export const SECURITY_PATROL_AREAS: SecurityPatrolAreaDefinition[] = [
  {
    id: 'lantai-basement',
    name: 'Lantai Basement',
    qrCode: 'MHKN-SEC-B1',
    floorLabel: 'Basement (B1)',
    roomsByCategory: {
      'Area Publik': ['Parkir Pengunjung B1', 'Akses Lift Pengunjung', 'Toilet Umum Basement'],
      'Area Pelayanan': ['Area Loading Dock', 'Drop-Off Logistik & Farmasi', 'Ruang Jenazah (Mortuary)'],
      'Area Berbahaya': ['Ruang Trafo & Panel LVMDP', 'TPS Limbah B3 & Medis', 'Area Genset'],
      'Area Beresiko': ['Tangga Darurat Timur & Barat', 'Lorong Pipa Hydrant & Pump Room'],
      'Area Terbatas': ['Ruang Server IT Backup', 'Ruang Chiller & AHU Basement', 'Gudang Arsip & Aset'],
    },
  },
  {
    id: 'lantai-1',
    name: 'Lantai 1',
    qrCode: 'MHKN-SEC-L1',
    floorLabel: 'Lantai 1',
    roomsByCategory: {
      'Area Publik': ['Main Lobby & Drop-Off', 'Ruang Tunggu IGD', 'Koridor Lift Utama L1'],
      'Area Pelayanan': ['IGD & Triage', 'Front Office & Admission', 'Farmasi IGD', 'Radiologi'],
      'Area Berbahaya': ['Ruang CT-Scan / X-Ray', 'Panel Listrik Utama L1'],
      'Area Beresiko': ['Pintu Akses Ambulans', 'Jalur Evakuasi Utama L1', 'Tangga Darurat L1'],
      'Area Terbatas': ['Ruang Kontrol Boom Gate', 'Ruang Dokter Jaga IGD'],
    },
  },
  {
    id: 'lantai-2',
    name: 'Lantai 2',
    qrCode: 'MHKN-SEC-L2',
    floorLabel: 'Lantai 2',
    roomsByCategory: {
      'Area Publik': ['Ruang Tunggu Poliklinik', 'Area Registrasi Poli', 'Mushola L2'],
      'Area Pelayanan': ['Poli Spesialis', 'Laboratorium', 'Farmasi Rawat Jalan', 'Rehab Medik'],
      'Area Berbahaya': ['Penyimpanan Reagen Lab', 'Panel Listrik L2'],
      'Area Beresiko': ['Koridor Lift Bed L2', 'Pintu Darurat Barat & Timur'],
      'Area Terbatas': ['Ruang Rekam Medis Aktif', 'Nurse Station Internal L2'],
    },
  },
  {
    id: 'lantai-3',
    name: 'Lantai 3',
    qrCode: 'MHKN-SEC-L3',
    floorLabel: 'Lantai 3',
    roomsByCategory: {
      'Area Publik': ['Lobby Lift Rawat Inap L3', 'Ruang Tunggu Keluarga L3'],
      'Area Pelayanan': ['Kamar Rawat Inap L3', 'Nurse Station L3', 'Pantry Pasien'],
      'Area Berbahaya': ['Outlet Gas Medis Zone L3', 'Janitor Room (Bahan Kimia)'],
      'Area Beresiko': ['Pintu Tangga Darurat L3', 'Akses Lift Bed Darurat L3'],
      'Area Terbatas': ['Gudang Linen Bersih & Kotor', 'Ruang Panel & Shaft Mekanikal L3'],
    },
  },
  {
    id: 'lantai-5',
    name: 'Lantai 5',
    qrCode: 'MHKN-SEC-L5',
    floorLabel: 'Lantai 5',
    roomsByCategory: {
      'Area Publik': ['Ruang Tunggu Keluarga ICU/OT', 'Koridor Lift L5'],
      'Area Pelayanan': ['ICU / HCU', 'Ruang Operasi (OT)', 'Recovery Room', 'CSSD'],
      'Area Berbahaya': ['Ruang Autoclave & Sterilisasi', 'Gas Medis Tekanan Tinggi'],
      'Area Beresiko': ['Airlock Pintu Steril', 'Jalur Evakuasi L5'],
      'Area Terbatas': ['Akses Kartu Khusus OT', 'Ruang UPS & Panel Medis L5'],
    },
  },
  {
    id: 'lantai-6',
    name: 'Lantai 6',
    qrCode: 'MHKN-SEC-L6',
    floorLabel: 'Lantai 6',
    roomsByCategory: {
      'Area Publik': ['Lobby Lift L6', 'Ruang Tunggu Pengunjung L6'],
      'Area Pelayanan': ['Rawat Inap Bedah & Penyakit Dalam', 'Nurse Station L6'],
      'Area Berbahaya': ['Panel Listrik & AHU L6', 'Ruang Spoel Hoek'],
      'Area Beresiko': ['Pintu Tangga Darurat Barat & Timur', 'Jalur Transfer Bed L6'],
      'Area Terbatas': ['Ruang Obat & Farmasi Satelit L6', 'Gudang Alat Medis L6'],
    },
  },
  {
    id: 'lantai-7',
    name: 'Lantai 7',
    qrCode: 'MHKN-SEC-L7',
    floorLabel: 'Lantai 7',
    roomsByCategory: {
      'Area Publik': ['Lobby Lift L7', 'Area Tunggu Keluarga L7'],
      'Area Pelayanan': ['Rawat Inap Ibu & Anak', 'Nurse Station L7', 'Ruang Laktasi'],
      'Area Berbahaya': ['Panel Listrik L7', 'Ruang Penyimpanan Cairan Desinfektan'],
      'Area Beresiko': ['Akses Lift Darurat L7', 'Pintu Darurat Sayap Timur & Barat'],
      'Area Terbatas': ['Ruang Bayi (Akses Terbatas)', 'Ruang Mekanikal L7'],
    },
  },
  {
    id: 'lantai-8',
    name: 'Lantai 8',
    qrCode: 'MHKN-SEC-L8',
    floorLabel: 'Lantai 8',
    roomsByCategory: {
      'Area Publik': ['Lobby Lift L8', 'Lounge Keluarga VIP L8'],
      'Area Pelayanan': ['Kamar Rawat Inap VIP', 'Nurse Station L8', 'Pantry VIP'],
      'Area Berbahaya': ['Panel Distribusi L8', 'Janitor & Limbah Transit L8'],
      'Area Beresiko': ['Tangga Darurat Utara & Selatan', 'Koridor Hidrant L8'],
      'Area Terbatas': ['Gudang Linen & Amenity VIP', 'Ruang Kontrol Akses L8'],
    },
  },
  {
    id: 'lantai-9',
    name: 'Lantai 9',
    qrCode: 'MHKN-SEC-L9',
    floorLabel: 'Lantai 9',
    roomsByCategory: {
      'Area Publik': ['Lobby Lift L9', 'Executive Waiting Lounge'],
      'Area Pelayanan': ['Suite & Junior Suite', 'Nurse Station L9', 'Ruang Konsultasi'],
      'Area Berbahaya': ['Panel Utilitas L9', 'Area Gas Medis L9'],
      'Area Beresiko': ['Pintu Darurat Barat & Timur', 'Jalur Evakuasi Koridor L9'],
      'Area Terbatas': ['Ruang Server Mini / Rack IT L9', 'Back Office Perawatan L9'],
    },
  },
  {
    id: 'lantai-10',
    name: 'Lantai 10',
    qrCode: 'MHKN-SEC-L10',
    floorLabel: 'Lantai 10',
    roomsByCategory: {
      'Area Publik': ['Lobby Lift L10', 'Foyer Ruang Meeting Manajemen'],
      'Area Pelayanan': ['Kantor Manajemen & GA', 'Ruang Rapat Direksi', 'Auditorium'],
      'Area Berbahaya': ['Panel Listrik & AHU L10', 'Akses Tangga Utilitas Roof Top'],
      'Area Beresiko': ['Perimeter Jendela & Balkon L10', 'Pintu Tangga Darurat L10'],
      'Area Terbatas': ['Ruang Arsip Direksi', 'Ruang Mesin Lift / Server Utama'],
    },
  },
];

export const SECURITY_PATROL_FLOOR_ROWS: string[][] = [
  ['lantai-basement', 'lantai-1', 'lantai-2', 'lantai-3'],
  ['lantai-5', 'lantai-6', 'lantai-7'],
  ['lantai-8', 'lantai-9', 'lantai-10'],
];

export function resolvePatrolAreaByParam(param: string | null | undefined): SecurityPatrolAreaDefinition | null {
  if (!param) return null;
  const cleaned = param.trim().toLowerCase();
  if (!cleaned) return null;
  return (
    SECURITY_PATROL_AREAS.find(
      (a) => a.id.toLowerCase() === cleaned || a.qrCode.toLowerCase() === cleaned,
    ) ?? null
  );
}

export type PatrolSessionCardStatus = 'filled' | 'pending' | 'missed';

function getJakartaClockParts(now: Date = new Date()): { dateIso: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = Number(map.hour === '24' ? '0' : map.hour);
  const minute = Number(map.minute || '0');
  return {
    dateIso: `${map.year}-${map.month}-${map.day}`,
    minutes: hour * 60 + minute,
  };
}

/**
 * Determine active session code based on Asia/Jakarta (WIB) time:
 * - P1: 07:00 – 10:30 (420 – 630)
 * - P2: 10:30 – 14:00 (630 – 840)
 * - M1: 19:00 – 23:00 (1140 – 1380)
 * - M2: 23:00 – 07:00 (1380 – 1440 / 0 – 420)
 */
export function getActivePatrolSession(now: Date = new Date()): SecurityPatrolSession {
  const { minutes } = getJakartaClockParts(now);
  if (minutes >= 420 && minutes < 630) return 'P1';
  if (minutes >= 630 && minutes < 1140) return 'P2';
  if (minutes >= 1140 && minutes < 1380) return 'M1';
  return 'M2';
}

export function getPatrolSessionStatus(
  logDate: string,
  sessionCode: SecurityPatrolSession,
  hasRecord: boolean,
  now: Date = new Date(),
): PatrolSessionCardStatus {
  if (hasRecord) return 'filled';
  const { dateIso: todayIso, minutes } = getJakartaClockParts(now);
  if (logDate > todayIso) return 'pending';
  if (logDate < todayIso) return 'missed';
  // Same day (Asia/Jakarta):
  if (sessionCode === 'P1') return minutes >= 630 ? 'missed' : 'pending';
  if (sessionCode === 'P2') return minutes >= 840 ? 'missed' : 'pending';
  if (sessionCode === 'M1') return minutes >= 1380 ? 'missed' : 'pending';
  // M2 runs 23:00 -> 07:00 next day; only mark missed if past 07:00 when checking previous day (handled above)
  return 'pending';
}

export const SECURITY_PATROL_AREA_CATEGORIES: SecurityPatrolAreaCategory[] = [
  'Area Publik',
  'Area Pelayanan',
  'Area Berbahaya',
  'Area Beresiko',
  'Area Terbatas',
];

export type SecurityPatrolInputKind = 'choice' | 'text' | 'photo';

export interface SecurityPatrolTemplateItem {
  key: string;
  section: 'A' | 'B';
  label: string;
  kind: SecurityPatrolInputKind;
  options?: Array<{ value: string; label: string; isFinding?: boolean }>;
  required?: boolean;
  placeholder?: string;
}

const STANDARD_OK_TEMUAN_OPTIONS: Array<{ value: string; label: string; isFinding?: boolean }> = [
  { value: 'Baik', label: 'Baik / Aman', isFinding: false },
  { value: 'Temuan', label: 'Temuan', isFinding: true },
];

export const SECURITY_PATROL_TEMPLATE: SecurityPatrolTemplateItem[] = [
  // A. Pemeriksaan Fasilitas & Lingkungan
  { key: 'a_dinding', section: 'A', label: 'Dinding', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'a_plafon', section: 'A', label: 'Plafon', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'a_pintu_emergency', section: 'A', label: 'Pintu Emergency', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'a_pintu_lift_bed', section: 'A', label: 'Pintu Lift Bed', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'a_pintu_tangga_darurat', section: 'A', label: 'Pintu Tangga Darurat', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  {
    key: 'a_smoke_detector',
    section: 'A',
    label: 'Smoke Detector',
    kind: 'choice',
    options: [
      { value: 'Indikator Menyala', label: 'Indikator Menyala', isFinding: false },
      { value: 'Rusak', label: 'Rusak', isFinding: true },
    ],
    required: true,
  },
  { key: 'a_sprinkler', section: 'A', label: 'Sprinkler', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  {
    key: 'a_genangan_air',
    section: 'A',
    label: 'Terdapat Genangan Air',
    kind: 'choice',
    options: [
      { value: 'Tidak Ada', label: 'Tidak Ada', isFinding: false },
      { value: 'Ada', label: 'Ada', isFinding: true },
    ],
    required: true,
  },
  {
    key: 'a_area_bersih',
    section: 'A',
    label: 'Area Bersih',
    kind: 'choice',
    options: [
      { value: 'Ya', label: 'Ya', isFinding: false },
      { value: 'Tidak', label: 'Tidak', isFinding: true },
    ],
    required: true,
  },
  {
    key: 'a_catatan_temuan',
    section: 'A',
    label: 'Catatan Temuan',
    kind: 'text',
    required: false,
    placeholder: 'Tuliskan catatan temuan fasilitas & lingkungan (bila ada)...',
  },
  {
    key: 'a_tindak_lanjut',
    section: 'A',
    label: 'Tindak Lanjut Temuan',
    kind: 'text',
    required: false,
    placeholder: 'Tuliskan langkah tindak lanjut / eskalasi (bila ada)...',
  },

  // B. Pemeriksaan Keamanan
  { key: 'b_cctv_berfungsi', section: 'B', label: 'CCTV Berfungsi', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_orang_mencurigakan', section: 'B', label: 'Tidak ada orang mencurigakan', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_barang_mencurigakan', section: 'B', label: 'Tidak ada barang mencurigakan', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_lampu_penerangan', section: 'B', label: 'Lampu Penerangan Berfungsi', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_pintu_akses_aktif', section: 'B', label: 'Semua Pintu Akses Aktif', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_pintu_emergency_tutup', section: 'B', label: 'Pintu Emergency Tertutup', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_pintu_lift_bed_tutup', section: 'B', label: 'Pintu Lift Bed Tertutup', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_pintu_tangga_tutup', section: 'B', label: 'Pintu Tangga Darurat Tertutup', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_jalur_evakuasi', section: 'B', label: 'Jalur Evakuasi Tidak Terhalang Aman Bersih', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  { key: 'b_apar_tersedia', section: 'B', label: 'APAR Tersedia', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  {
    key: 'b_apar_terhalang',
    section: 'B',
    label: 'APAR Terhalang',
    kind: 'choice',
    options: [
      { value: 'Tidak', label: 'Tidak', isFinding: false },
      { value: 'Ada', label: 'Ada', isFinding: true },
    ],
    required: true,
  },
  { key: 'b_hidrant_tersedia', section: 'B', label: 'Hidrant Tersedia', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  {
    key: 'b_hidrant_terhalang',
    section: 'B',
    label: 'Hidrant Terhalang',
    kind: 'choice',
    options: [
      { value: 'Tidak', label: 'Tidak', isFinding: false },
      { value: 'Ada', label: 'Ada', isFinding: true },
    ],
    required: true,
  },
  { key: 'b_id_card', section: 'B', label: 'Staff/Vendor/Pihak Ketiga menggunakan Identitas (ID Card)', kind: 'choice', options: STANDARD_OK_TEMUAN_OPTIONS, required: true },
  {
    key: 'b_catatan_temuan',
    section: 'B',
    label: 'Catatan Temuan',
    kind: 'text',
    required: false,
    placeholder: 'Tuliskan catatan temuan keamanan (bila ada)...',
  },
  {
    key: 'b_tindak_lanjut',
    section: 'B',
    label: 'Tindak Lanjut Temuan',
    kind: 'text',
    required: false,
    placeholder: 'Tuliskan tindakan pengamanan / pelaporan (bila ada)...',
  },
  {
    key: 'b_dokumentasi',
    section: 'B',
    label: 'Dokumentasi',
    kind: 'photo',
    required: false,
    placeholder: 'Unggah foto dokumentasi patroli atau bukti temuan (kompresi otomatis)',
  },
];

export const SECURITY_PATROL_REQUIRED_KEYS = SECURITY_PATROL_TEMPLATE.filter((t) => t.required).map(
  (t) => t.key,
);

export function buildPatrolDocId(
  logDate: string,
  areaId: string,
  sessionCode: SecurityPatrolSession,
): string {
  const safeArea = areaId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  const safeDate = logDate.replace(/[^0-9-]/g, '');
  return `secpat_${safeDate}_${safeArea}_${sessionCode}`;
}

export function isPatrolValueFinding(itemKey: string, value: string): boolean {
  if (!value) return false;
  const tpl = SECURITY_PATROL_TEMPLATE.find((t) => t.key === itemKey);
  if (!tpl?.options) return false;
  return Boolean(tpl.options.find((o) => o.value === value)?.isFinding);
}

export function createEmptyPatrolItems(): SecurityPatrolItemEntry[] {
  return SECURITY_PATROL_TEMPLATE.map((tpl) => ({
    key: tpl.key,
    section: tpl.section,
    label: tpl.label,
    value: '',
    isFinding: false,
    note: '',
    followUp: '',
    photos: [],
  }));
}
