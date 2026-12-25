import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Download,
  History,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ErpMenuId,
  ErpRoleCode,
  RolePermissionEntry,
  SecuritySlaEvaluationRecord,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { formatIdr, hasGranularModulePermission } from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';

interface SecuritySlaModuleProps {
  onSelectMenu: (menu: ErpMenuId) => void;
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  onChecklistChanged?: () => void | Promise<void>;
}

const SECURITY_SUB_TABS: Array<{ id: ErpMenuId; label: string }> = [
  { id: 'div-security-patrol', label: 'Patroli Keamanan' },
  { id: 'div-security-visitor', label: 'Visitor & Akses Tamu' },
  { id: 'div-security-pos', label: 'Monitoring Pos (Non-CCTV)' },
  { id: 'div-security-cctv', label: 'Monitoring CCTV' },
  { id: 'div-security-sla', label: 'SLA' },
];

interface SecuritySlaKpiDef {
  no: number;
  section: 'A. Sumber Daya Manusia' | 'B. Mekanisme Kerja' | 'C. Kualitas Kerja';
  targetStrategis: string;
  kpi: string;
  kriteria: string;
  target: string;
  bobot: number;
  keterangan: string;
  isTieredResponseTime?: boolean;
}

const SECURITY_SLA_KPI_ITEMS: SecuritySlaKpiDef[] = [
  // A. Sumber Daya Manusia (27%)
  {
    no: 1,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Sikap dan Perilaku',
    kpi: 'Tidak ada kekosongan pos penjagaan',
    kriteria:
      'Ketersediaan petugas pada setiap pos jaga (tetap melakukan backup pada MP yang telat hadir/ijin), maksimal karyawan yang telat hadir 30 menit 3x kejadian/hari',
    target: '0 (nol) kejadian setiap bulan',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 2,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Sikap dan Perilaku',
    kpi: 'Pelanggaran hukum seperti : berjudi, mabuk-mabukan, tindakan asusila dan tindakan lainnya yang berdampak terhadap kerugian materil dan pencemaran nama baik PIHAK PERTAMA',
    kriteria: 'Jumlah pelanggaran berat dalam sebulan',
    target: '0 (nol) kejadian setiap bulan',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 3,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Sikap dan Perilaku',
    kpi: 'Berperilaku yang tidak baik seperti merokok di area Mayapada Hospital, tidur pada saat tugas jaga, berbicara tidak sopan, meminta atau menerima uang / barang dari pihak ketiga, menggunakan HP, dilarang merokok saat menggunakan seragam, dilarang berkumpul kecuali saat serah terima jaga, beristirahat pada saat jam yang telah ditentukan, tidak bercanda atau bergurau saat bertugas',
    kriteria: 'Jumlah pelanggaran ringan dalam sebulan',
    target: '0 (nol) kejadian setiap bulan',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 4,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Sikap dan Perilaku',
    kpi: 'Penampilan, seragam, atribut dan perlengkapan personil jaga sesuai dengan standar yang sudah ditentukan ( standar grooming )',
    kriteria: 'Sesuai dengan standar performance petugas yang sudah ditetapkan',
    target: '0 (nol) kejadian setiap bulan',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 5,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Sikap dan Perilaku',
    kpi: 'Staff pengganti yang disediakan memiliki jabatan / kualifikasi minimum sama dengan staf yang digantikan dan tidak digantikan oleh staf yang bekerja pada shift sebelumnya ( tidak melebihi 12 jam kerja )',
    kriteria: 'Petugas pengganti sesuai dengan jabatan / kualifikasi, minimum sama dengan yang digantikan',
    target: '0 (nol) kejadian setiap bulan',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 6,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Pelatihan & Pengembangan SDM',
    kpi: 'Kunjungan dan Pelatihan dari HO secara internal yang berkaitan dengan SOP',
    kriteria: 'Visit dan Training dari HO setiap 1 bulan / 1x untuk semua MP',
    target: 'Wajib',
    bobot: 3,
    keterangan: 'Wajib',
  },
  {
    no: 7,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Pelatihan & Pengembangan SDM',
    kpi: 'Pelatihan Keselamatan dan Kesehatan Kerja seperti kebakaran, gempa bumi, banjir, penculikan bayi dan ancaman bom',
    kriteria: 'Training dari HO setiap 1 tahun / 2 X untuk semua MP (menunjukan timeline proker tahunan)',
    target: 'Wajib',
    bobot: 3,
    keterangan: 'Wajib',
  },
  {
    no: 8,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Pelatihan & Pengembangan SDM',
    kpi: 'Batas waktu penggantian manpower yang resign',
    kriteria:
      'Batas waktu penggantian manpower yang resign 3 hari dan tetap melakukan backup selama manpower belum terpenuhi (selevel jabatan MP yang kosong tersebut)',
    target: 'Wajib',
    bobot: 3,
    keterangan: 'Wajib',
  },
  {
    no: 9,
    section: 'A. Sumber Daya Manusia',
    targetStrategis: 'Pelaporan visit',
    kpi: 'Melakukan patroli sidak malam hari minimal 1 bulan 1x',
    kriteria: 'Memberikan laporan patroli sidak 1 bulan 1 x (diluar kunjungan HO untuk monitoring dan training)',
    target: 'Wajib',
    bobot: 3,
    keterangan: 'Wajib',
  },

  // B. Mekanisme Kerja (44%)
  {
    no: 10,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Pengendalian dan Pengamanan Lingkungan',
    kpi: 'Melakukan penjagaan, pengaturan dan patroli sesuai dengan SOP yang berlaku',
    kriteria: 'Penjagaan dan patroli sesuai dengan waktu yang sudah ditentukan',
    target: '0 Kejadian',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 11,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Pengendalian dan Pengamanan Lingkungan',
    kpi: 'Memasukkan orang maupun kendaraan yang tidak berkepentingan / tidak di izinkan ke area PIHAK PERTAMA',
    kriteria:
      'Pengunjung yang datang ke lingkungan Rumah Sakit wajib menggunakan kartu visitor dan penunggu pasien yang keluar masuk wajib terlaporkan',
    target: '100% terpenuhi',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 12,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Pengendalian dan Pengamanan Lingkungan',
    kpi: 'Kehilangan properti maupun asset ( yang dibuatkan ceklis) di area public PIHAK PERTAMA yang menjadi obyek pengamanan PIHAK KEDUA',
    kriteria: 'Tidak ada kehilangan asset di public area',
    target: '0 (nol) Kejadian',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 13,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Pengendalian dan Pengamanan Lingkungan',
    kpi: 'Pelaporan kejadian dan kronologis pada shift yang sama (1x12 jam ), kecuali kejadian darurat harus segera mungkin',
    kriteria: 'Kejadian / insiden dilaporkan pada waktu yang bersamaan',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 14,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Pengendalian dan Pengamanan Lingkungan',
    kpi: 'Laporan hasil investigasi kejadian tidak lebih dari 3 hari atau ( 3x24 jam )',
    kriteria: 'Kecepatan dalam proses investigasi kejadian',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 15,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Pengendalian dan Pengamanan Lingkungan',
    kpi: 'Tertib administrasi termasuk tersedianya dokumen kerja dan pencatatan laporan harian kerja (melakukan guardtour setiap hari dan dilaporkan sebagai indikator mutu)',
    kriteria: 'Tidak adanya kekosongan dokumen kerja dan laporan harian kerja real sesuai kondisi dan waktu di lapangan',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 16,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Perlengkapan & Kelengkapan Peralatan Kerja',
    kpi: 'Sistem monitoring patroli terpenuhi dalam setiap shift sesuai dengan titik poin yang telah disepakati',
    kriteria:
      'Tidak ada kerusakan / masalah pada alat guard tour, sesuai dengan jumlah titik poin yang ditentukan dan tidak ada missing GT',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 17,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Perlengkapan & Kelengkapan Peralatan Kerja',
    kpi: 'HT selalu siap pakai setiap saat, harus dijaga dengan baik dan dipergunakan sebagaimana mestinya',
    kriteria: 'HT selalu dalam keadaan baik dan siap pakai',
    target: '0 Kejadian kerusakan HT',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 18,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Perlengkapan & Kelengkapan Peralatan Kerja',
    kpi: 'Tidak ada inventaris yang rusak dan layak pakai',
    kriteria: 'Melakukan penggantian inventaris yang rusak sebelum dikomplain',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 19,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Perlengkapan & Kelengkapan Peralatan Kerja',
    kpi: 'Tersedianya inventaris seperti stok ATK termasuk penyediaan form ceklis seperti form audit perokok dan puntung rokok, penitipan dan serah terima barang dll',
    kriteria:
      'Tersedianya inventaris seperti stok ATK termasuk penyediaan form ceklis seperti form audit perokok dan puntung rokok, penitipan dan serah terima barang dll',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 20,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Perlengkapan & Kelengkapan Peralatan Kerja',
    kpi: 'Seragam security lengkap yang layak digunakan, bersih dan rapi sesuai dengan ketentuan yang berlaku',
    kriteria: 'Sesuai dengan standar performance petugas yang sudah ditetapkan',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 21,
    section: 'B. Mekanisme Kerja',
    targetStrategis: 'Perlengkapan & Kelengkapan Peralatan Kerja',
    kpi: 'Setiap anggota security harus memiliki sertifikat keterangan sehat, memiliki sertifikat gada pratama, garda madya (Danru), garda utama (chief) dan KTA tidak expired',
    kriteria: 'Setiap anggota security harus memiliki sertifikat keterangan sehat, memiliki sertifikat gada pratama dan KTA tidak expired',
    target: '100% terpenuhi',
    bobot: 3,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },

  // C. Kualitas Kerja (29%)
  {
    no: 22,
    section: 'C. Kualitas Kerja',
    targetStrategis: 'Pencegahan Kecelakaan & Keselamatan',
    kpi: 'Respon time terhadap instruksi user (Pihak MH)',
    kriteria: 'Respon time terhadap instruksi user (Pihak MH) maksimal 10 menit',
    target: 'Maksimal 5x keterlambatan',
    bobot: 5,
    keterangan: '1 kejadian: 4% · 2 kejadian: 3% · 3 kejadian: 2% · 4 kejadian: 1% · 5 kejadian: 0%',
    isTieredResponseTime: true,
  },
  {
    no: 23,
    section: 'C. Kualitas Kerja',
    targetStrategis: 'Pencegahan Kecelakaan & Keselamatan',
    kpi: 'Mampu memadamkan api skala kecil dengan APAR dan Hydrant pada saat terjadi kebakaran',
    kriteria: 'Petugas terampil di dalam tindakan penanganan kebakaran (tau cara menggunakan apar dan hydrant)',
    target: '100% terpenuhi',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 24,
    section: 'C. Kualitas Kerja',
    targetStrategis: 'Pencegahan Kecelakaan & Keselamatan',
    kpi: 'Bertindak secara terencana dalam penanggulangan keadaan dan situasi darurat meliputi : pelaporan, tindakan dan koordinasi sesuai dengan SOP yang berlaku',
    kriteria: 'Petugas memahami alur saat terjadinya bencana / situasi darurat dan mengetahui 8 code darurat serta penanganannya.',
    target: '100% terpenuhi',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 25,
    section: 'C. Kualitas Kerja',
    targetStrategis: 'Pencegahan Kecelakaan & Keselamatan',
    kpi: 'Melakukan monitoring pengecekkan CCTV dan mengisi form indikator mutu',
    kriteria: 'Petugas wajib memastikan seluruh CCTV berfungsi dan melakukan pemantauan',
    target: '100% terpenuhi',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
  {
    no: 26,
    section: 'C. Kualitas Kerja',
    targetStrategis: 'Pencegahan Kecelakaan & Keselamatan',
    kpi: 'Melakukan pengecekkan emergency call',
    kriteria: 'Membuat laporan kondisi hasil pengecekkan berkala emergency call',
    target: '100% terpenuhi',
    bobot: 4,
    keterangan: 'Wajib',
  },
  {
    no: 27,
    section: 'C. Kualitas Kerja',
    targetStrategis: 'Pencegahan Kecelakaan & Keselamatan',
    kpi: 'Security wajib melakukan pengecekan terhadap APAR, Hydrant, Emergency Exit, area terpencil, kepatuhan larangan merokok di lingkungan Rumah Sakit ( secara acak yang dilakukan tiap hari )',
    kriteria:
      'Checking asset seluruh area sesuai jadwal yang ditentukan, melakukan audit rokok sesuai jadwal patroli dan bertanggung jawab di dalam serah terima barang / dokumen milik RS, karyawan, pasien atau pengunjung',
    target: '100% terpenuhi',
    bobot: 5,
    keterangan: 'Tidak boleh ada sama sekali kejadian',
  },
];

const TARGET_MONTHLY_PCT = 90;

function getCurrentMonthIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function buildDefaultFullScores(): Record<number, number> {
  const map: Record<number, number> = {};
  for (const item of SECURITY_SLA_KPI_ITEMS) {
    map[item.no] = item.bobot;
  }
  return map;
}

function getRecommendationMeta(totalScore: number): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose';
} {
  if (totalScore >= 90) {
    return {
      label: 'Nilai ≥ 90% — Direkomendasikan untuk diperpanjang',
      tone: 'emerald',
    };
  }
  if (totalScore >= 70) {
    return {
      label: 'Nilai 70% - 89% — Direkomendasikan untuk diperpanjang akan tetapi dalam monitoring ketat oleh Kanit GA',
      tone: 'amber',
    };
  }
  return {
    label: 'Nilai < 70% — Tidak direkomendasikan untuk diperpanjang',
    tone: 'rose',
  };
}

export function SecuritySlaModule({
  onSelectMenu,
  token,
  roleCode,
  permissions,
  userName,
  onChecklistChanged,
}: SecuritySlaModuleProps) {
  const [savedList, setSavedList] = useState<SecuritySlaEvaluationRecord[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [area, setArea] = useState('MHKN');
  const [outsource, setOutsource] = useState('PT. ROYAL');
  const [periodMonth, setPeriodMonth] = useState(() => getCurrentMonthIso());
  const [managementFee, setManagementFee] = useState('');
  const [scores, setScores] = useState<Record<number, number>>(() => buildDefaultFullScores());

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canCreate = hasGranularModulePermission(roleCode, permissions, 'security', 'create', 'division-ops');
  const canEdit = hasGranularModulePermission(roleCode, permissions, 'security', 'edit', 'division-ops');

  const load = useCallback(async () => {
    try {
      const res = await erpApi.getSecuritySlaEvaluations(token);
      setSavedList(res.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data SLA Security.');
    }
  }, [token]);

  useEffect(() => {
    load();
    const onRemote = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (source === 'firestore-remote' || source === 'broadcast-remote') {
        void load();
      }
    };
    window.addEventListener('mhkn-ga-data-mutated', onRemote);
    return () => window.removeEventListener('mhkn-ga-data-mutated', onRemote);
  }, [load]);

  const totalBobot = useMemo(
    () => SECURITY_SLA_KPI_ITEMS.reduce((sum, item) => sum + item.bobot, 0),
    [],
  );

  const totalPencapaian = useMemo(() => {
    const raw = SECURITY_SLA_KPI_ITEMS.reduce((sum, item) => sum + (Number(scores[item.no]) || 0), 0);
    return Math.round(raw * 100) / 100;
  }, [scores]);

  const penaltyPct = useMemo(
    () => Math.max(0, Math.round((TARGET_MONTHLY_PCT - totalPencapaian) * 100) / 100),
    [totalPencapaian],
  );

  const feeNumber = Number(managementFee) || 0;
  const penaltyAmount = useMemo(
    () => Math.round((penaltyPct / 100) * feeNumber),
    [penaltyPct, feeNumber],
  );

  const recommendation = useMemo(
    () => getRecommendationMeta(totalPencapaian),
    [totalPencapaian],
  );

  const setItemScore = (no: number, maxBobot: number, rawValue: number) => {
    const clamped = Number.isNaN(rawValue) ? 0 : Math.min(maxBobot, Math.max(0, rawValue));
    setScores((prev) => ({ ...prev, [no]: clamped }));
  };

  const resetForm = () => {
    setEditingId(null);
    setArea('MHKN');
    setOutsource('PT. ROYAL');
    setPeriodMonth(getCurrentMonthIso());
    setManagementFee('');
    setScores(buildDefaultFullScores());
    setError(null);
    setNotice(null);
  };

  const handleLoadSaved = (rec: SecuritySlaEvaluationRecord) => {
    setEditingId(rec.id);
    setArea(rec.area || 'MHKN');
    setOutsource(rec.outsource || 'PT. ROYAL');
    setPeriodMonth(rec.periodMonth || getCurrentMonthIso());
    setManagementFee(rec.managementFee ? String(rec.managementFee) : '');
    const mergedScores = buildDefaultFullScores();
    for (const item of SECURITY_SLA_KPI_ITEMS) {
      if (typeof rec.scores?.[item.no] === 'number') {
        mergedScores[item.no] = rec.scores[item.no];
      }
    }
    setScores(mergedScores);
    setError(null);
    setNotice(`Memuat evaluasi SLA periode ${rec.periodMonth} (${rec.outsource}).`);
    document.getElementById('erp-main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await erpApi.saveSecuritySlaEvaluation(token, {
        id: editingId ?? undefined,
        area: area.trim() || 'MHKN',
        outsource: outsource.trim() || 'PT. ROYAL',
        periodMonth,
        targetPct: TARGET_MONTHLY_PCT,
        managementFee: feeNumber,
        scores,
        totalScore: totalPencapaian,
        penaltyPct,
        penaltyAmount,
        recommendation: recommendation.label,
        recordedBy: userName,
      });
      setNotice(`Penilaian SLA Security periode ${periodMonth} berhasil disimpan (${totalPencapaian}%).`);
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan penilaian SLA Security.');
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await erpApi.deleteSecuritySlaEvaluation(token, id);
      if (editingId === id) resetForm();
      await load();
      await onChecklistChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus riwayat SLA Security.');
    }
  };

  const handleExport = () => {
    const rows: Array<Record<string, string | number>> = SECURITY_SLA_KPI_ITEMS.map((item) => ({
      NO: item.no,
      BAGIAN: item.section,
      'TARGET STRATEGIS': item.targetStrategis,
      'KEY PERFORMANCE INDICATOR': item.kpi,
      'KRITERIA PENGUKURAN': item.kriteria,
      TARGET: item.target,
      'BOBOT %': `${item.bobot}%`,
      KETERANGAN: item.keterangan,
      'PENCAPAIAN %': `${scores[item.no] ?? 0}%`,
    }));
    rows.push({
      NO: '-',
      BAGIAN: 'RINGKASAN',
      'TARGET STRATEGIS': 'TOTAL',
      'KEY PERFORMANCE INDICATOR': `Target pekerjaan perbulan: ${TARGET_MONTHLY_PCT}%`,
      'KRITERIA PENGUKURAN': recommendation.label,
      TARGET: `${TARGET_MONTHLY_PCT}%`,
      'BOBOT %': `${totalBobot}%`,
      KETERANGAN: `Pinalty: ${penaltyPct}%${feeNumber > 0 ? ` (${formatIdr(penaltyAmount)})` : ''}`,
      'PENCAPAIAN %': `${totalPencapaian}%`,
    });

    exportRowsToExcel(
      `SLA-Security-${outsource.replace(/\s+/g, '-')}-${periodMonth}`,
      `SERVICE LEVEL AGREEMENT SECURITY (SLA) — AREA: ${area} | OUTSOURCE: ${outsource} | PERIODE: ${periodMonth}`,
      [
        'NO',
        'BAGIAN',
        'TARGET STRATEGIS',
        'KEY PERFORMANCE INDICATOR',
        'KRITERIA PENGUKURAN',
        'TARGET',
        'BOBOT %',
        'KETERANGAN',
        'PENCAPAIAN %',
      ],
      rows,
      { generatedBy: userName },
    );
  };

  const sections = ['A. Sumber Daya Manusia', 'B. Mekanisme Kerja', 'C. Kualitas Kerja'] as const;

  return (
    <div className="space-y-5">
      {/* Security Sub-Menu Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-full">
          {SECURITY_SUB_TABS.map((tab) => {
            const active = tab.id === 'div-security-sla';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectMenu(tab.id)}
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
      </div>

      {/* Header */}
      <div className="liquid-glass rounded-[30px] p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#0B2C5F]/10 dark:bg-sky-500/15 text-[#0B2C5F] dark:text-sky-300 flex items-center justify-center shrink-0">
            <ClipboardCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-[#0B2C5F] dark:text-white">
              SERVICE LEVEL AGREEMENT SECURITY (SLA)
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Evaluasi bulanan 27 indikator kinerja utama (KPI) Security Outsource dengan perhitungan pencapaian, pinalty, dan rekomendasi perpanjangan otomatis.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#00A859]" />
          <span>Export Excel</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-[11px] font-semibold text-slate-500">Total Pencapaian</div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#0B2C5F] dark:text-white mt-1">
            {totalPencapaian}%
          </div>
          <div className="text-[11px] text-slate-500">dari Bobot Total {totalBobot}%</div>
        </div>
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-[11px] font-semibold text-slate-500">Target Pekerjaan Perbulan</div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#0077B6] mt-1">
            {TARGET_MONTHLY_PCT}%
          </div>
          <div className="text-[11px] text-slate-500">Standar minimum tanpa pinalty</div>
        </div>
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-[11px] font-semibold text-slate-500">Pinalty (%)</div>
          <div
            className={`text-2xl font-extrabold font-mono tabular-nums mt-1 ${
              penaltyPct > 0 ? 'text-rose-600' : 'text-[#00A859]'
            }`}
          >
            {penaltyPct}%
          </div>
          <div className="text-[11px] text-slate-500">
            {feeNumber > 0 ? `Potongan: ${formatIdr(penaltyAmount)}` : 'Target - Pencapaian'}
          </div>
        </div>
        <div className="glass-raised rounded-2xl p-4">
          <div className="text-[11px] font-semibold text-slate-500">Rekomendasi</div>
          <div
            className={`mt-1 text-xs font-bold leading-snug ${
              recommendation.tone === 'emerald'
                ? 'text-emerald-700 dark:text-emerald-300'
                : recommendation.tone === 'amber'
                ? 'text-amber-700 dark:text-amber-300'
                : 'text-rose-700 dark:text-rose-300'
            }`}
          >
            {recommendation.label}
          </div>
        </div>
      </div>

      {/* Main SLA Evaluation Form */}
      <form onSubmit={handleSave} className="glass-raised rounded-2xl p-5 space-y-4">
        {/* Metadata Header */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              AREA
            </label>
            <input
              type="text"
              required
              value={area}
              onChange={(e) => setArea(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              OUTSOURCE
            </label>
            <input
              type="text"
              required
              value={outsource}
              onChange={(e) => setOutsource(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Periode
            </label>
            <input
              type="month"
              required
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Management Fee (Rp · Opsional u/ Hitung Pinalty)
            </label>
            <input
              type="number"
              min={0}
              value={managementFee}
              onChange={(e) => setManagementFee(e.target.value)}
              placeholder="Contoh: 25000000"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
            />
          </div>
        </div>

        {/* Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Isi nilai pencapaian (%) pada kolom paling kanan untuk masing-masing dari 27 KPI (atau gunakan tombol cepat Penuh / 0%).
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setScores(buildDefaultFullScores())}
              className="px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold cursor-pointer"
            >
              Set Semua 100% Terpenuhi
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* 27-KPI SLA Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#92d050]/35 dark:bg-emerald-950/60 border-b border-slate-300 dark:border-slate-700 text-[#0B2C5F] dark:text-emerald-200">
              <tr>
                <th className="px-3 py-3 font-bold text-center w-10">NO</th>
                <th className="px-3 py-3 font-bold min-w-[140px]">TARGET STRATEGIS</th>
                <th className="px-3 py-3 font-bold min-w-[260px]">KEY PERFORMANCE INDICATOR</th>
                <th className="px-3 py-3 font-bold min-w-[220px]">Kriteria Pengukuran</th>
                <th className="px-3 py-3 font-bold min-w-[120px]">TARGET</th>
                <th className="px-3 py-3 font-bold text-center w-20">BOBOT %</th>
                <th className="px-3 py-3 font-bold min-w-[150px]">KETERANGAN</th>
                <th className="px-3 py-3 font-bold text-center min-w-[165px]">PENCAPAIAN (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {sections.map((sectionName) => {
                const sectionItems = SECURITY_SLA_KPI_ITEMS.filter((i) => i.section === sectionName);
                const sectionBobot = sectionItems.reduce((s, i) => s + i.bobot, 0);
                const sectionScore = Math.round(
                  sectionItems.reduce((s, i) => s + (Number(scores[i.no]) || 0), 0) * 100,
                ) / 100;
                return (
                  <Fragment key={sectionName}>
                    <tr className="bg-slate-100/90 dark:bg-slate-900/90">
                      <td colSpan={5} className="px-3 py-2 font-extrabold text-[#0B2C5F] dark:text-sky-300">
                        {sectionName}
                      </td>
                      <td className="px-3 py-2 text-center font-mono font-bold text-[#0B2C5F] dark:text-sky-300">
                        {sectionBobot}%
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-500">Subtotal Bagian</td>
                      <td className="px-3 py-2 text-center font-mono font-bold text-[#0077B6] dark:text-sky-300">
                        {sectionScore}%
                      </td>
                    </tr>
                    {sectionItems.map((item) => {
                      const val = Number(scores[item.no]) || 0;
                      const isFull = val >= item.bobot;
                      return (
                        <tr
                          key={item.no}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 align-top"
                        >
                          <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-700 dark:text-slate-300">
                            {item.no}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-800 dark:text-slate-200">
                            {item.targetStrategis}
                          </td>
                          <td className="px-3 py-2.5 text-slate-800 dark:text-slate-100 leading-relaxed">
                            {item.kpi}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                            {item.kriteria}
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-700 dark:text-slate-200">
                            {item.target}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-800 dark:text-slate-100">
                            {item.bobot}%
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                            {item.keterangan}
                          </td>
                          <td className="px-3 py-2.5">
                            {item.isTieredResponseTime ? (
                              <select
                                aria-label={`Pencapaian KPI ${item.no}`}
                                value={val}
                                onChange={(e) => setItemScore(item.no, item.bobot, Number(e.target.value))}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-semibold"
                              >
                                <option value={5}>0 kejadian (5%)</option>
                                <option value={4}>1 kejadian (4%)</option>
                                <option value={3}>2 kejadian (3%)</option>
                                <option value={2}>3 kejadian (2%)</option>
                                <option value={1}>4 kejadian (1%)</option>
                                <option value={0}>≥5 kejadian (0%)</option>
                              </select>
                            ) : (
                              <div className="flex items-center justify-center gap-1.5">
                                <input
                                  type="number"
                                  step="0.5"
                                  min={0}
                                  max={item.bobot}
                                  aria-label={`Pencapaian KPI ${item.no}`}
                                  value={val}
                                  onChange={(e) => setItemScore(item.no, item.bobot, Number(e.target.value))}
                                  className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold text-center"
                                />
                                <button
                                  type="button"
                                  onClick={() => setItemScore(item.no, item.bobot, isFull ? 0 : item.bobot)}
                                  className={`px-2 py-1.5 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                                    isFull
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                      : 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                                  }`}
                                  title={isFull ? 'Klik untuk ubah ke 0%' : `Klik untuk set penuh (${item.bobot}%)`}
                                >
                                  {isFull ? 'OK' : '0%'}
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}

              {/* Footer Totals Rows */}
              <tr className="bg-slate-100 dark:bg-slate-900 font-bold border-t-2 border-slate-300 dark:border-slate-700">
                <td colSpan={5} className="px-3 py-3 text-[#0B2C5F] dark:text-white">
                  TOTAL
                </td>
                <td className="px-3 py-3 text-center font-mono text-[#0B2C5F] dark:text-white">
                  {totalBobot}%
                </td>
                <td className="px-3 py-3 font-bold text-[#0B2C5F] dark:text-white">Pencapaian</td>
                <td className="px-3 py-3 text-center font-mono text-base font-extrabold text-[#0077B6] dark:text-sky-300">
                  {totalPencapaian}%
                </td>
              </tr>
              <tr className="bg-slate-50 dark:bg-slate-900/70 font-bold">
                <td colSpan={5} className="px-3 py-3 text-slate-700 dark:text-slate-200">
                  Target pekerjaan perbulan
                </td>
                <td className="px-3 py-3 text-center font-mono text-slate-800 dark:text-slate-100">
                  {TARGET_MONTHLY_PCT}%
                </td>
                <td className="px-3 py-3 font-bold text-slate-700 dark:text-slate-200">Pinalty</td>
                <td
                  className={`px-3 py-3 text-center font-mono text-base font-extrabold ${
                    penaltyPct > 0 ? 'text-rose-600' : 'text-[#00A859]'
                  }`}
                >
                  {penaltyPct}%
                  {feeNumber > 0 && penaltyAmount > 0 && (
                    <div className="text-[11px] font-semibold">{formatIdr(penaltyAmount)}</div>
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Ketentuan Pinalty & Rekomendasi + Blok Tanda Tangan */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-2">
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 text-center text-[11px]">
            <div className="rounded-xl bg-white/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col justify-between">
              <div className="font-bold text-slate-600 dark:text-slate-300">Dibuat Oleh,</div>
              <div className="h-12" />
              <div className="font-extrabold text-[#0B2C5F] dark:text-white">Ka. Unit GA</div>
            </div>
            <div className="rounded-xl bg-white/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col justify-between">
              <div className="font-bold text-slate-600 dark:text-slate-300">PT.</div>
              <div className="h-12" />
              <div className="font-extrabold text-[#0B2C5F] dark:text-white">{outsource || 'PT. ROYAL'}</div>
            </div>
            <div className="rounded-xl bg-white/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col justify-between">
              <div className="font-bold text-slate-600 dark:text-slate-300">Disetujui oleh,</div>
              <div className="h-12" />
              <div className="font-extrabold text-[#0B2C5F] dark:text-white leading-snug">
                Ka. Dept. FMS GA · Ka. Div. FMS GA · Ketua Komite Mutu · Direktur MHKN
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50/90 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5 text-[11px] text-slate-700 dark:text-slate-300">
            <div className="font-bold text-[#0B2C5F] dark:text-white flex items-center gap-1.5">
              {recommendation.tone === 'emerald' ? (
                <Award className="w-3.5 h-3.5 text-emerald-600" />
              ) : recommendation.tone === 'amber' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
              )}
              <span>Keterangan &amp; Perhitungan Pinalty</span>
            </div>
            <p>
              • Perhitungan Penalty atas tidak tercapainya target adalah: <strong>Target dikurangi Pencapaian = (Hasil) dikalikan dengan management fee</strong>.
            </p>
            <p>• Nilai ≥ 90%: direkomendasikan untuk diperpanjang.</p>
            <p>• Nilai 70% - 89%: direkomendasikan untuk diperpanjang akan tetapi dalam monitoring ketat oleh Kanit GA.</p>
            <p>• &lt; 70%: tidak direkomendasikan untuk diperpanjang.</p>
            <p>
              • Apabila ada kejadian yang menjadi catatan/keluhan terulang di bulan berikutnya maka user berhak mengeluarkan surat teguran.
            </p>
          </div>
        </div>

        {(canCreate || canEdit) && (
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200/80 dark:border-slate-800">
            <button
              type="submit"
              className="btn-ocean inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Simpan Evaluasi SLA Security</span>
            </button>
          </div>
        )}
      </form>

      {/* Riwayat Evaluasi SLA Security Tersimpan */}
      <div className="glass-raised rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-[#0077B6]" />
          <h2 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
            Riwayat Penilaian SLA Security ({savedList.length})
          </h2>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Kode</th>
                <th className="px-4 py-3 font-semibold">Periode</th>
                <th className="px-4 py-3 font-semibold">Area &amp; Outsource</th>
                <th className="px-4 py-3 font-semibold text-center">Pencapaian</th>
                <th className="px-4 py-3 font-semibold text-center">Pinalty</th>
                <th className="px-4 py-3 font-semibold">Rekomendasi</th>
                <th className="px-4 py-3 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {savedList.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400 dark:text-slate-500">
                    Belum ada evaluasi SLA Security tersimpan.
                  </td>
                </tr>
              ) : (
                savedList.map((rec) => {
                  const recMeta = getRecommendationMeta(rec.totalScore);
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono font-semibold text-[#1D63B8] dark:text-sky-400">
                        {rec.slaCode}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold">{rec.periodMonth}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{rec.outsource}</div>
                        <div className="text-[11px] text-slate-500">Area: {rec.area}</div>
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-extrabold text-[#0B2C5F] dark:text-sky-300">
                        {rec.totalScore}%
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold">
                        <span className={rec.penaltyPct > 0 ? 'text-rose-600' : 'text-[#00A859]'}>
                          {rec.penaltyPct}%
                        </span>
                        {rec.penaltyAmount > 0 && (
                          <div className="text-[10px] text-slate-500">{formatIdr(rec.penaltyAmount)}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            recMeta.tone === 'emerald'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : recMeta.tone === 'amber'
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                              : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                          }`}
                        >
                          {recMeta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleLoadSaved(rec)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold cursor-pointer"
                          >
                            Buka / Edit
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleDelete(rec.id)}
                              className="p-1.5 rounded-lg border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 cursor-pointer"
                              title="Hapus"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
