import {
  BAGIAN_LIST,
  type AsetRecord,
  type AuthStatus,
  type AuthUser,
  type BagianId,
  type BudgetRecord,
  type CctvCamera,
  type GaDashboardData,
  type IjinRecord,
  type InspeksiCheckItem,
  type InspeksiRecord,
  type PatroliRecord,
  type PelaporanRecord,
  type PublicPortalSummary,
  type Role,
  type SlaRecord,
  type VisitorRecord,
} from '../types/ga';
import { getLocalIsoDate } from './erpLogic';
import {
  buildPublicPortalSummaryLocal,
  loadLocalErpDb,
  saveLocalErpDb,
  uid,
} from './localErpStore';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export const gaApi = {
  getPublicSummary(): Promise<PublicPortalSummary> {
    return Promise.resolve(buildPublicPortalSummaryLocal());
  },

  getAuthStatus(): Promise<AuthStatus> {
    const db = loadLocalErpDb();
    return Promise.resolve({
      adminClaimed: true,
      envAdminConfigured: true,
      userCount: db.users.length,
    });
  },

  claimAdmin(payload: { name: string; email: string; password: string }): Promise<{ token: string; user: AuthUser }> {
    return Promise.resolve({
      token: 'local-portal-admin',
      user: {
        id: 'usr-admin-ga',
        name: payload.name || 'Admin General Affair',
        email: payload.email || 'admin.ga@mhkn.local',
        role: 'ADMIN',
        assignedBagian: 'all',
      },
    });
  },

  registerUser(payload: {
    name: string;
    email: string;
    password: string;
    assignedBagian: BagianId;
  }): Promise<{ token: string; user: AuthUser }> {
    return Promise.resolve({
      token: `local-portal-${payload.assignedBagian}`,
      user: {
        id: uid('ga-u'),
        name: payload.name,
        email: payload.email,
        role: 'USER',
        assignedBagian: payload.assignedBagian,
      },
    });
  },

  login(payload: { email: string; password: string; role: Role }): Promise<{ token: string; user: AuthUser }> {
    return Promise.resolve({
      token: 'local-portal-session',
      user: {
        id: 'usr-admin-ga',
        name: payload.role === 'ADMIN' ? 'Admin General Affair' : 'Petugas GA',
        email: payload.email,
        role: payload.role,
        assignedBagian: payload.role === 'ADMIN' ? 'all' : 'security',
      },
    });
  },

  getDashboard(_token: string): Promise<GaDashboardData> {
    const db = loadLocalErpDb();
    const sla: SlaRecord[] = db.slas.map((s) => ({
      id: s.id,
      periode: s.targetDate.slice(0, 7),
      bagian: (s.category.toLowerCase().includes('security')
        ? 'security'
        : s.category.toLowerCase().includes('clean')
          ? 'cleaning'
          : s.category.toLowerCase().includes('linen')
            ? 'linen'
            : s.category.toLowerCase().includes('driver')
              ? 'driver'
              : 'hygiene') as BagianId,
      indikator: s.notes || s.category,
      vendor: s.departmentName,
      target: 95,
      capaian: s.status === 'Tercapai' ? 98 : s.status === 'Menunggu' ? 92 : 82,
      status: s.status === 'Tercapai' ? 'Tercapai' : s.status === 'Menunggu' ? 'Mendekati Batas' : 'Di Bawah Target',
      updatedAt: s.targetDate,
    }));

    const pelaporan: PelaporanRecord[] = db.divisionOps.map((d) => ({
      id: d.id,
      bagian: (d.division as BagianId) || 'security',
      judul: d.title,
      kategori: 'Operasional',
      prioritas: d.status === 'Urgent' ? 'Tinggi' : d.status === 'Perlu Tindak Lanjut' ? 'Sedang' : 'Rendah',
      lokasi: d.area,
      pelapor: d.pic,
      status: d.status === 'Selesai' || d.status === 'Normal' ? 'Selesai' : 'Dalam Proses',
      tanggal: d.recordDate,
      deskripsi: d.notes,
    }));

    const inspeksi: InspeksiRecord[] = db.inspections.map((i) => ({
      id: i.id,
      bagian: 'security',
      frekuensi: i.inspectionType === 'Monthly' ? 'Bulanan' : i.inspectionType,
      area: i.location,
      checklist: i.checklist,
      skor: i.score,
      status: i.score >= 90 ? 'Memenuhi' : i.score >= 70 ? 'Perlu Perhatian' : 'Kritis',
      petugas: i.inspector,
      tanggal: i.inspectionDate,
    }));

    const aset: AsetRecord[] = db.assets.map((a) => ({
      id: a.id,
      kode: a.assetCode,
      nama: a.name,
      bagian: 'aset',
      lokasi: a.locationName,
      kondisi: a.condition === 'Perlu Perbaikan' ? 'Perlu Servis' : a.condition,
      tanggalAudit: a.purchaseDate,
    }));

    const ijin: IjinRecord[] = db.licenses.map((l) => ({
      id: l.id,
      namaIjin: l.licenseName,
      instansiPenerbit: l.issuer,
      nomorDokumen: l.licenseCode,
      berlakuHingga: l.expiryDate,
      status: l.renewalStatus === 'Aktif' ? 'Aktif' : 'Segera Perpanjang',
    }));

    const budget: BudgetRecord[] = db.budgets.map((b) => ({
      id: b.id,
      bagian: 'budget',
      posAnggaran: b.title,
      periode: b.period,
      pagu: b.allocatedAmount,
      realisasi: b.realizedAmount,
      status: b.verificationStatus === 'Disetujui' ? 'Disetujui' : 'Menunggu Persetujuan',
    }));

    return Promise.resolve({
      bagianList: BAGIAN_LIST,
      sla,
      pelaporan,
      inspeksi,
      patroli: [],
      visitor: [],
      cctv: [],
      aset,
      ijin,
      budget,
    });
  },

  createSla(
    _token: string,
    payload: { periode: string; bagian: BagianId; indikator: string; vendor: string; target: number; capaian: number },
  ): Promise<SlaRecord> {
    const status =
      payload.capaian >= payload.target
        ? 'Tercapai'
        : payload.capaian >= payload.target - 5
          ? 'Mendekati Batas'
          : 'Di Bawah Target';
    return Promise.resolve({
      id: uid('sla'),
      ...payload,
      status,
      updatedAt: getLocalIsoDate(),
    });
  },

  updateSla(_token: string, id: string, payload: { target?: number; capaian?: number }): Promise<SlaRecord> {
    return Promise.resolve({
      id,
      periode: getLocalIsoDate().slice(0, 7),
      bagian: 'security',
      indikator: 'Indikator SLA',
      vendor: 'GA MHKN',
      target: payload.target ?? 95,
      capaian: payload.capaian ?? 95,
      status: 'Tercapai',
      updatedAt: getLocalIsoDate(),
    });
  },

  createPelaporan(
    _token: string,
    payload: {
      bagian: BagianId;
      judul: string;
      kategori: PelaporanRecord['kategori'];
      prioritas: PelaporanRecord['prioritas'];
      lokasi: string;
      deskripsi: string;
    },
  ): Promise<PelaporanRecord> {
    const db = loadLocalErpDb();
    const id = uid('pel');
    db.divisionOps.unshift({
      id,
      recordCode: `LAP-${String(db.divisionOps.length + 1).padStart(3, '0')}`,
      division: (['security', 'cleaning', 'linen', 'driver', 'hygiene'].includes(payload.bagian)
        ? payload.bagian
        : 'security') as 'security' | 'cleaning' | 'linen' | 'driver' | 'hygiene',
      subModule: payload.kategori,
      recordDate: getLocalIsoDate(),
      shift: 'Pagi',
      area: payload.lokasi,
      title: payload.judul,
      pic: 'Petugas GA',
      metricValue: payload.prioritas,
      status: 'Normal',
      notes: payload.deskripsi,
      createdAt: new Date().toISOString(),
    });
    saveLocalErpDb(db, 'ga-pelaporan-create');
    return Promise.resolve({
      id,
      ...payload,
      pelapor: 'Petugas GA',
      status: 'Menunggu Verifikasi',
      tanggal: getLocalIsoDate(),
    });
  },

  updatePelaporan(
    _token: string,
    id: string,
    payload: { status?: PelaporanRecord['status']; catatanAdmin?: string },
  ): Promise<PelaporanRecord> {
    return Promise.resolve({
      id,
      bagian: 'security',
      judul: 'Laporan Diperbarui',
      kategori: 'Operasional',
      prioritas: 'Sedang',
      lokasi: 'MHKN',
      pelapor: 'Petugas GA',
      status: payload.status ?? 'Selesai',
      tanggal: getLocalIsoDate(),
      deskripsi: '',
      catatanAdmin: payload.catatanAdmin,
    });
  },

  deletePelaporan(_token: string, id: string): Promise<{ deleted: boolean }> {
    const db = loadLocalErpDb();
    db.divisionOps = db.divisionOps.filter((d) => d.id !== id);
    saveLocalErpDb(db, 'ga-pelaporan-delete');
    return Promise.resolve({ deleted: true });
  },

  createInspeksi(
    _token: string,
    payload: { bagian: BagianId; frekuensi: 'Daily' | 'Weekly' | 'Bulanan'; area: string; checklist: InspeksiCheckItem[] },
  ): Promise<InspeksiRecord> {
    const passed = payload.checklist.filter((c) => c.passed).length;
    const skor = payload.checklist.length > 0 ? Math.round((passed / payload.checklist.length) * 100) : 100;
    return Promise.resolve({
      id: uid('ins'),
      ...payload,
      skor,
      status: skor >= 90 ? 'Memenuhi' : 'Perlu Perhatian',
      petugas: 'Petugas GA',
      tanggal: getLocalIsoDate(),
    });
  },

  createPatroli(
    _token: string,
    payload: { checkpoint: string; zona: string; shift: PatroliRecord['shift']; kondisi: PatroliRecord['kondisi']; temuan: string },
  ): Promise<PatroliRecord> {
    return Promise.resolve({
      id: uid('pat'),
      ...payload,
      petugas: 'Petugas Security',
      waktu: new Date().toTimeString().slice(0, 5),
    });
  },

  createVisitor(
    _token: string,
    payload: { nama: string; instansi: string; keperluan: string; tujuanUnit: string; nomorKartu: string },
  ): Promise<VisitorRecord> {
    return Promise.resolve({
      id: uid('vis'),
      ...payload,
      jamMasuk: new Date().toTimeString().slice(0, 5),
      jamKeluar: null,
      status: 'Aktif di Area',
    });
  },

  checkoutVisitor(_token: string, id: string): Promise<VisitorRecord> {
    return Promise.resolve({
      id,
      nama: 'Visitor',
      instansi: '-',
      keperluan: '-',
      tujuanUnit: '-',
      nomorKartu: '-',
      jamMasuk: '08:00',
      jamKeluar: new Date().toTimeString().slice(0, 5),
      status: 'Sudah Keluar',
    });
  },

  updateCctv(_token: string, id: string, payload: { status?: CctvCamera['status']; catatan?: string }): Promise<CctvCamera> {
    return Promise.resolve({
      id,
      kode: 'CAM-01',
      nama: 'Unit IT',
      zona: '-',
      lantai: '-',
      status: payload.status ?? 'Online',
      feedImage: '',
      lastChecked: new Date().toISOString(),
      recording: true,
      catatan: payload.catatan,
    });
  },

  createAset(
    _token: string,
    payload: { kode: string; nama: string; bagian: BagianId; lokasi: string; kondisi: AsetRecord['kondisi'] },
  ): Promise<AsetRecord> {
    return Promise.resolve({ id: uid('ast'), ...payload, tanggalAudit: getLocalIsoDate() });
  },

  createIjin(
    _token: string,
    payload: { namaIjin: string; instansiPenerbit: string; nomorDokumen: string; berlakuHingga: string; status: IjinRecord['status'] },
  ): Promise<IjinRecord> {
    return Promise.resolve({ id: uid('ijn'), ...payload });
  },

  createBudget(
    _token: string,
    payload: { bagian: BagianId; posAnggaran: string; periode: string; pagu: number; realisasi: number },
  ): Promise<BudgetRecord> {
    return Promise.resolve({ id: uid('bdg'), ...payload, status: 'Disetujui' });
  },

  updateBudget(
    _token: string,
    id: string,
    payload: { status?: BudgetRecord['status']; realisasi?: number },
  ): Promise<BudgetRecord> {
    return Promise.resolve({
      id,
      bagian: 'budget',
      posAnggaran: 'Anggaran GA',
      periode: getLocalIsoDate().slice(0, 7),
      pagu: 100_000_000,
      realisasi: payload.realisasi ?? 0,
      status: payload.status ?? 'Disetujui',
    });
  },
};
