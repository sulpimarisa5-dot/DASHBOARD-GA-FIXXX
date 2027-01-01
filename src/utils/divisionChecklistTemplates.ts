import { syncKvValueToCloud } from './realtimeSync';

export type ChecklistDivisionId = 'security' | 'linen' | 'cleaning';
export type ChecklistShiftKey = 'pagi' | 'siang' | 'malam';
export type ChecklistComplianceStatus = 'sesuai' | 'temuan' | 'na' | '';

export interface DivisionChecklistTemplateItem {
  id: string;
  label: string;
  isCustom?: boolean;
}

export interface DivisionChecklistGroupTemplate {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  items: DivisionChecklistTemplateItem[];
}

export interface DivisionChecklistTemplate {
  divisionId: ChecklistDivisionId;
  divisionName: string;
  reportDefaultTitle: string;
  defaultAreaPlaceholder: string;
  groups: DivisionChecklistGroupTemplate[];
}

export interface ShiftItemAnswer {
  status: ChecklistComplianceStatus;
  note: string;
  photoDataUrl?: string;
  photoName?: string;
}

export interface DivisionDailyChecklistState {
  divisionId: ChecklistDivisionId;
  dateIso: string;
  areaOrUnit: string;
  officers: Record<ChecklistShiftKey, string>;
  customItems: Record<string, DivisionChecklistTemplateItem[]>;
  answers: Record<ChecklistShiftKey, Record<string, ShiftItemAnswer>>;
  updatedAt: string;
}

export const CHECKLIST_SHIFTS: Array<{
  key: ChecklistShiftKey;
  label: string;
  shortLabel: string;
  windowLabel: string;
}> = [
  { key: 'pagi', label: 'Pagi (07:00-14:00)', shortLabel: 'Pagi', windowLabel: '07:00-14:00' },
  { key: 'siang', label: 'Siang (14:00-21:00)', shortLabel: 'Siang', windowLabel: '14:00-21:00' },
  { key: 'malam', label: 'Malam (21:00-07:00)', shortLabel: 'Malam', windowLabel: '21:00-07:00' },
];

export const DIVISION_CHECKLIST_TEMPLATES: Record<ChecklistDivisionId, DivisionChecklistTemplate> = {
  security: {
    divisionId: 'security',
    divisionName: 'Security',
    reportDefaultTitle: 'Laporan Checklist Operasional Bagian Security (Non-CCTV)',
    defaultAreaPlaceholder: 'Contoh: Pos Utama, Pos IGD, Basement & Perimeter Gedung',
    groups: [
      {
        id: 'sec-patroli',
        code: 'Sub-Modul A',
        title: 'Checklist Patroli Keamanan',
        subtitle: 'Pengecekan rutin rute patroli, akses darurat, area utilitas vital, APAR/Hydrant, dan perimeter gedung.',
        items: [
          {
            id: 'sec-a-1',
            label: 'Pengecekan akses pintu darurat (Emergency Exit) dan tangga darurat bebas hambatan serta tidak terkunci dari dalam.',
          },
          {
            id: 'sec-a-2',
            label: 'Pemeriksaan keamanan area utilitas vital (Ruang Genset, Powerhouse, Panel Listrik Utama, Ruang Pompa, dan Sentral Gas Medis/Oksigen).',
          },
          {
            id: 'sec-a-3',
            label: 'Pengecekan segel pengaman, pin, tekanan jarum APAR, serta kelengkapan kotak Hydrant di sepanjang rute patroli.',
          },
          {
            id: 'sec-a-4',
            label: 'Kontrol perimeter luar gedung, pagar pembatas, pos belakang, dan fungsi lampu penerangan area luar pada malam hari.',
          },
          {
            id: 'sec-a-5',
            label: 'Pemeriksaan keamanan area parkir gedung dan basement (kondisi kendaraan terparkir aman, bebas barang mencurigakan).',
          },
          {
            id: 'sec-a-6',
            label: 'Pengecekan penguncian ruang farmasi, ruang rekam medis/arsip, dan koridor poliklinik di luar jam operasional.',
          },
        ],
      },
      {
        id: 'sec-visitor',
        code: 'Sub-Modul B',
        title: 'Checklist Pengelolaan Visitor & Akses Tamu',
        subtitle: 'Verifikasi identitas tamu/vendor, buku tamu digital, Work Permit, jam besuk, dan check-out kartu akses.',
        items: [
          {
            id: 'sec-b-1',
            label: 'Verifikasi kartu identitas (KTP/SIM) dan penukaran kartu akses Visitor bagi seluruh tamu maupun vendor eksternal.',
          },
          {
            id: 'sec-b-2',
            label: 'Pencatatan log buku tamu digital (Nama Lengkap, Instansi, Unit/PIC Tujuan, Keperluan, Jam Masuk).',
          },
          {
            id: 'sec-b-3',
            label: 'Pemeriksaan surat izin kerja (Work Permit) sebelum teknisi atau vendor eksternal memasuki area teknis maupun area klinis.',
          },
          {
            id: 'sec-b-4',
            label: 'Penertiban jam besuk pasien rawat inap dan pembatasan jumlah pengunjung per pasien sesuai tata tertib rumah sakit.',
          },
          {
            id: 'sec-b-5',
            label: 'Verifikasi pengembalian kartu akses Visitor dan pencatatan waktu keluar (Check-Out) saat tamu meninggalkan area gedung.',
          },
        ],
      },
      {
        id: 'sec-pos',
        code: 'Sub-Modul C',
        title: 'Checklist Monitoring Pos & Akses Operasional (Non-CCTV)',
        subtitle: 'Sterilisasi jalur ambulans, kesiapan personel pos, HT komunikasi, perlengkapan jaga, dan boom gate. (Pemantauan CCTV merupakan wewenang Unit IT).',
        items: [
          {
            id: 'sec-c-1',
            label: 'Kelancaran dan sterilisasi jalur akses ambulans di gerbang utama serta area drop-off IGD.',
          },
          {
            id: 'sec-c-2',
            label: 'Kesiapan dan kelengkapan personel jaga pada Pos Utama, Pos IGD, dan Pos Parkir sesuai jadwal shift berjalan.',
          },
          {
            id: 'sec-c-3',
            label: 'Uji fungsi alat komunikasi lapangan (Handy Talky / HT, baterai cadangan, dan jalur frekuensi darurat).',
          },
          {
            id: 'sec-c-4',
            label: 'Kelengkapan perlengkapan jaga pos (buku mutasi shift, senter, tongkat, payung, dan rompi lalu lintas).',
          },
          {
            id: 'sec-c-5',
            label: 'Pengecekan fungsi palang parkir (boom gate) dan kelancaran arus kendaraan pasien/pengunjung.',
          },
        ],
      },
    ],
  },

  linen: {
    divisionId: 'linen',
    divisionName: 'Linen & Laundry',
    reportDefaultTitle: 'Laporan Checklist Operasional Bagian Linen & Laundry',
    defaultAreaPlaceholder: 'Contoh: Ruang Laundry, Gudang Linen Bersih & Unit Rawat Inap',
    groups: [
      {
        id: 'lin-penerimaan',
        code: 'Kelompok A',
        title: 'Penerimaan & Pemilahan Linen Kotor',
        subtitle: 'Pemisahan kantong infeksius & non-infeksius, pemeriksaan benda tajam, serta penimbangan masuk.',
        items: [
          {
            id: 'lin-a-1',
            label: 'Pemisahan kantong linen infeksius (kantong kuning) dan linen non-infeksius (kantong hitam/putih) dari unit rawat inap, IGD, dan OK.',
          },
          {
            id: 'lin-a-2',
            label: 'Pemeriksaan awal linen kotor untuk memastikan bebas dari benda tajam/jarum suntik maupun limbah medis yang tertinggal.',
          },
          {
            id: 'lin-a-3',
            label: 'Penimbangan berat dan pencatatan jumlah (pcs) linen kotor masuk per unit/ruangan sebelum pencucian.',
          },
        ],
      },
      {
        id: 'lin-pencucian',
        code: 'Kelompok B',
        title: 'Proses Pencucian, Pengeringan & Penyetrikaan',
        subtitle: 'Takaran chemical laundry, suhu air termal disinfeksi, serta kualitas setrika dan kelayakan pakai.',
        items: [
          {
            id: 'lin-b-4',
            label: 'Pengecekan takaran chemical laundry (detergen, disinfektan, pelembut, penetral) sesuai standar mutu pencucian RS.',
          },
          {
            id: 'lin-b-5',
            label: 'Pemantauan suhu air pencucian (termal disinfeksi untuk linen infeksius) serta siklus mesin cuci dan pengering.',
          },
          {
            id: 'lin-b-6',
            label: 'Pemeriksaan kualitas hasil setrika, kerapian lipatan, dan kelayakan pakai (bebas robek, noda permanen, atau benang terurai).',
          },
        ],
      },
      {
        id: 'lin-distribusi',
        code: 'Kelompok C',
        title: 'Penyimpanan & Distribusi Linen Bersih',
        subtitle: 'Kebersihan rak & rotasi FIFO, pencatatan stok akhir harian, jadwal distribusi, serta pemisahan troli.',
        items: [
          {
            id: 'lin-c-7',
            label: 'Pengecekan kebersihan rak, suhu/kelembapan ruang penyimpanan linen bersih, dan penerapan sistem rotasi FIFO.',
          },
          {
            id: 'lin-c-8',
            label: 'Pencatatan stok akhir linen bersih harian (Sprei, Sarung Bantal, Selimut, Baju Pasien, Linen Tindakan/OK).',
          },
          {
            id: 'lin-c-9',
            label: 'Ketepatan jumlah dan jadwal distribusi linen bersih ke masing-masing paviliun rawat inap, poliklinik, dan IGD.',
          },
          {
            id: 'lin-c-10',
            label: 'Pemisahan penggunaan troli linen bersih dan troli linen kotor dalam kondisi tertutup serta terdisinfeksi setelah dipakai.',
          },
        ],
      },
    ],
  },

  cleaning: {
    divisionId: 'cleaning',
    divisionName: 'Cleaning Service',
    reportDefaultTitle: 'Laporan Checklist Operasional Bagian Cleaning Service',
    defaultAreaPlaceholder: 'Contoh: Lantai 1-10, Poliklinik, IGD, Toilet Umum & Koridor',
    groups: [
      {
        id: 'cs-klinis',
        code: 'Kelompok A',
        title: 'Area Klinis, Poliklinik & Ruang Publik',
        subtitle: 'Damp mopping disinfektan, disinfeksi high-touch surfaces, dan kebersihan kaca serta dinding koridor.',
        items: [
          {
            id: 'cs-a-1',
            label: 'Penyapuan dan pengepelan lantai menggunakan cairan disinfektan standar RS dengan metode damp mopping.',
          },
          {
            id: 'cs-a-2',
            label: 'Pembersihan dan disinfeksi permukaan yang sering disentuh (high-touch surfaces: gagang pintu, meja nurse station, kursi tunggu, tombol lift, handrail).',
          },
          {
            id: 'cs-a-3',
            label: 'Pembersihan kaca pintu masuk, partisi loket/pendaftaran, dan dinding koridor bebas debu maupun bercak.',
          },
        ],
      },
      {
        id: 'cs-toilet',
        code: 'Kelompok B',
        title: 'Sanitasi Toilet Umum & Toilet Pasien',
        subtitle: 'Disinfeksi sanitair & lantai kering, pengisian sabun/tisu/pengharum, serta pemasangan Wet Floor Sign.',
        items: [
          {
            id: 'cs-b-4',
            label: 'Pembersihan dan disinfeksi kloset, urinoir, wastafel, cermin, serta lantai toilet agar selalu kering dan tidak licin.',
          },
          {
            id: 'cs-b-5',
            label: 'Pengecekan dan pengisian ulang persediaan sabun cuci tangan, tisu, dan pengharum ruangan toilet.',
          },
          {
            id: 'cs-b-6',
            label: 'Pemasangan papan peringatan lantai basah (Wet Floor Sign) selama proses pembersihan berlangsung.',
          },
        ],
      },
      {
        id: 'cs-limbah',
        code: 'Kelompok C',
        title: 'Pengelolaan Limbah Awal & Kesiapan Petugas',
        subtitle: 'Pemilahan sampah 2/3 kapasitas, pengangkutan TPS B3/Domestik, kelengkapan APD, dan serah terima shift.',
        items: [
          {
            id: 'cs-c-7',
            label: 'Pengosongan tempat sampah saat terisi maksimal 2/3 bagian dengan pemilahan kantong kuning (medis/infeksius) dan kantong hitam (domestik).',
          },
          {
            id: 'cs-c-8',
            label: 'Pengikatan rapat kantong limbah dan pengangkutan ke TPS B3 / TPS Domestik sesuai jalur dan jam pengangkutan.',
          },
          {
            id: 'cs-c-9',
            label: 'Kelengkapan penggunaan APD petugas (sarung tangan karet, masker, apron, sepatu anti-slip) dan kerapian janitor trolley.',
          },
          {
            id: 'cs-c-10',
            label: 'Pengecekan ulang seluruh area tugas sebelum serah terima shift berikutnya.',
          },
        ],
      },
    ],
  },
};

const STORAGE_PREFIX = 'mhkn_ga_div_checklist_v1_';

export function getDivisionChecklistStorageKey(divisionId: ChecklistDivisionId, dateIso: string): string {
  return `${STORAGE_PREFIX}${divisionId}_${dateIso}`;
}

export function createEmptyDivisionChecklistState(
  divisionId: ChecklistDivisionId,
  dateIso: string,
  defaultOfficerName: string,
): DivisionDailyChecklistState {
  const tpl = DIVISION_CHECKLIST_TEMPLATES[divisionId];
  return {
    divisionId,
    dateIso,
    areaOrUnit: tpl.defaultAreaPlaceholder.replace(/^Contoh:\s*/i, ''),
    officers: {
      pagi: defaultOfficerName,
      siang: '',
      malam: '',
    },
    customItems: {},
    answers: {
      pagi: {},
      siang: {},
      malam: {},
    },
    updatedAt: new Date().toISOString(),
  };
}

export function loadDivisionChecklistState(
  divisionId: ChecklistDivisionId,
  dateIso: string,
  defaultOfficerName: string,
): DivisionDailyChecklistState {
  const fallback = createEmptyDivisionChecklistState(divisionId, dateIso, defaultOfficerName);
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(getDivisionChecklistStorageKey(divisionId, dateIso));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DivisionDailyChecklistState>;
    return {
      ...fallback,
      ...parsed,
      officers: { ...fallback.officers, ...(parsed.officers ?? {}) },
      customItems: parsed.customItems ?? {},
      answers: {
        pagi: parsed.answers?.pagi ?? {},
        siang: parsed.answers?.siang ?? {},
        malam: parsed.answers?.malam ?? {},
      },
    };
  } catch {
    return fallback;
  }
}

export function saveDivisionChecklistState(
  state: DivisionDailyChecklistState,
  emitSyncEvent = true,
): void {
  if (typeof window === 'undefined') return;
  const key = getDivisionChecklistStorageKey(state.divisionId, state.dateIso);
  const payload = { ...state, updatedAt: new Date().toISOString() };
  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Kuota lokal penuh (foto bukti): tetap sinkronkan ke cloud di bawah,
    // jangan sampai simpan checklist gagal total.
  }
  if (emitSyncEvent) {
    syncKvValueToCloud(key, payload, `checklist-${state.divisionId}`);
    window.dispatchEvent(
      new CustomEvent('mhkn-ga-data-mutated', {
        detail: { source: `checklist-${state.divisionId}`, at: Date.now() },
      }),
    );
  }
}

export function computeChecklistStats(
  items: DivisionChecklistTemplateItem[],
  answers: Record<string, ShiftItemAnswer>,
): {
  total: number;
  filled: number;
  sesuai: number;
  temuan: number;
  na: number;
  fillPct: number;
  compliancePct: number;
} {
  const total = items.length;
  let sesuai = 0;
  let temuan = 0;
  let na = 0;

  for (const item of items) {
    const st = answers[item.id]?.status;
    if (st === 'sesuai') sesuai += 1;
    else if (st === 'temuan') temuan += 1;
    else if (st === 'na') na += 1;
  }

  const filled = sesuai + temuan + na;
  const applicable = sesuai + temuan;
  const fillPct = total > 0 ? Math.round((filled / total) * 100) : 0;
  const compliancePct = applicable > 0 ? Math.round((sesuai / applicable) * 100) : filled > 0 ? 100 : 0;
  return { total, filled, sesuai, temuan, na, fillPct, compliancePct };
}
