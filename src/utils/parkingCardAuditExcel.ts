import ExcelJS from 'exceljs';

export interface ParkingCardAuditEntry {
  id: string;
  kind: 'fisik' | 'pasien' | 'hasil';
  vehicleType: 'Mobil' | 'Motor';
  cardNumber: string; // e.g. 'RWI 1'
  // Fisik fields
  statusFisik?: 'Ada' | 'Rusak' | 'Hilang';
  // Pasien fields
  noRm?: string;
  namaPasien?: string;
  ruang?: string;
  tanggalPeminjaman?: string;
  returned?: string; // 'true' when completed/returned
  tanggalKembali?: string;
  // Hasil audit fields (snapshot saat Sesuai/Tidak Sesuai diklik)
  hasilAudit?: 'Sesuai' | 'Tidak Sesuai';
  totalAudit?: string;
  adaDiRegist?: string;
  adaDiPasien?: string;
  // Shared metadata
  tanggalAudit?: string;
  petugas?: string;
  namaPetugasRegist?: string;
  namaPetugasKasir?: string;
  petugasKasir?: string;
  keterangan?: string;
  updatedAt?: string;
}

export const MOBIL_RWI_LIST = Array.from({ length: 85 }, (_, i) => `RWI ${i + 1}`);
export const MOTOR_RWI_LIST = Array.from({ length: 30 }, (_, i) => `RWI ${i + 1}`);
export const TOTAL_PARKING_RWI_CARDS = MOBIL_RWI_LIST.length + MOTOR_RWI_LIST.length; // 115

export function makeCardKey(vehicleType: 'Mobil' | 'Motor', cardNumber: string): string {
  return `${vehicleType.toUpperCase()}::${cardNumber.trim().toUpperCase()}`;
}

function fmtDdMmYy(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
  }
  return clean || '-';
}

// TANGGAL AUDIT is always the audit date (legacy fallback: updatedAt), never Tanggal Peminjaman.
export function parkingAuditDateOf(e: ParkingCardAuditEntry): string {
  return (e.tanggalAudit || e.updatedAt || '').slice(0, 10);
}

function fmtNowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function calcLoanDays(borrowIso?: string): number {
  const clean = (borrowIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 0;
  const now = new Date();
  const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const borrowMs = new Date(`${clean}T00:00:00`).getTime();
  if (Number.isNaN(borrowMs)) return 0;
  return Math.max(1, Math.round((todayMs - borrowMs) / 86_400_000) + 1);
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const NO_BORDER: Partial<ExcelJS.Borders> = {};
const WHITE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFFFFF' },
};

const NAVY_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0A366C' },
};

export async function exportParkingCardAuditExcel(opts: {
  entries: ParkingCardAuditEntry[];
  userName?: string;
  from?: string;
  to?: string;
}): Promise<void> {
  const { entries: allEntries, userName, from, to } = opts;
  if (from && to && from > to) {
    throw new Error('Rentang tanggal audit terbalik: tanggal awal tidak boleh setelah tanggal akhir.');
  }
  // Filter strictly by TANGGAL AUDIT so an old-range export still contains
  // audits performed in that range, even if a newer audit exists outside it.
  const entries = allEntries.filter((e) => {
    const d = parkingAuditDateOf(e);
    return Boolean(d) && (!from || d >= from) && (!to || d <= to);
  });
  const byNewest = [...entries].sort((a, b) =>
    `${parkingAuditDateOf(b)}|${b.updatedAt || ''}`.localeCompare(
      `${parkingAuditDateOf(a)}|${a.updatedAt || ''}`,
    ),
  );

  // Latest state per card within the filtered range, for KPI counts only.
  // Export rows below keep every audit entry in range (history is not collapsed).
  const fisikMap = new Map<string, ParkingCardAuditEntry>();
  const pasienMap = new Map<string, ParkingCardAuditEntry>(); // status Ada only
  const pasienRusakHilang = new Set<string>();
  for (const e of byNewest) {
    const key = makeCardKey(e.vehicleType, e.cardNumber);
    if (e.kind === 'fisik') {
      if (!fisikMap.has(key)) fisikMap.set(key, e);
    } else if (e.kind === 'pasien' && e.returned !== 'true') {
      if (e.statusFisik === 'Rusak' || e.statusFisik === 'Hilang') {
        if (!pasienMap.has(key)) pasienRusakHilang.add(key);
      } else if (!pasienMap.has(key)) {
        pasienMap.set(key, e);
        pasienRusakHilang.delete(key);
      }
    }
  }
  // A newer Ada-di-Pasien entry supersedes an older Rusak/Hilang for that card,
  // and vice versa: resolve by comparing the newest pasien entry per card.
  const newestPasien = new Map<string, ParkingCardAuditEntry>();
  for (const e of byNewest) {
    if (e.kind !== 'pasien' || e.returned === 'true') continue;
    const key = makeCardKey(e.vehicleType, e.cardNumber);
    if (!newestPasien.has(key)) newestPasien.set(key, e);
  }
  pasienMap.clear();
  pasienRusakHilang.clear();
  for (const [key, e] of newestPasien) {
    if (e.statusFisik === 'Rusak' || e.statusFisik === 'Hilang') pasienRusakHilang.add(key);
    else pasienMap.set(key, e);
  }

  const rusakHilangKeys = new Set<string>(pasienRusakHilang);
  for (const [key, f] of fisikMap) {
    if ((f.statusFisik === 'Rusak' || f.statusFisik === 'Hilang') && !pasienMap.has(key)) {
      rusakHilangKeys.add(key);
    }
  }
  const adaDiPosCount = [...fisikMap.entries()].filter(
    ([key, f]) => f.statusFisik === 'Ada' && !pasienMap.has(key) && !rusakHilangKeys.has(key),
  ).length;
  const diPasienCount = pasienMap.size;
  const rusakHilangCount = rusakHilangKeys.size;

  const hasilAudit = entries.find((e) => e.kind === 'hasil');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mayapada Hospital Kuningan - General Affairs Operations';
  wb.created = new Date();

  const ws = wb.addWorksheet('Rekap Audit Kartu Parkir RWI', {
    views: [{ showGridLines: true }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: {
        left: 0.3,
        right: 0.3,
        top: 0.35,
        bottom: 0.35,
        header: 0.15,
        footer: 0.15,
      },
      printTitlesRow: '8:8',
    },
  });

  // Column widths A..M (13 columns) balanced for A4 Landscape
  ws.columns = [
    { width: 5.5 },  // A: NO
    { width: 12 },   // B: JENIS KENDARAAN
    { width: 12 },   // C: NAMA KARTU
    { width: 16 },   // D: LOKASI / RUANG
    { width: 12.5 }, // E: TANGGAL AUDIT
    { width: 16 },   // F: PETUGAS PEMERIKSA
    { width: 16 },   // G: STATUS FISIK KARTU (STOK DI POS/GA)
    { width: 13 },   // H: KONDISI FISIK KARTU
    { width: 15 },   // I: STATUS KARTU DI PASIEN
    { width: 13 },   // J: NO. RM PASIEN
    { width: 22 },   // K: NAMA PASIEN / RUANGAN
    { width: 22 },   // L: KETERANGAN / TEMUAN
    { width: 20 },   // M: PARAF VERIFIKASI
  ];

  // Row 1: Banner Title 1 (#0A366C)
  ws.mergeCells('A1:M1');
  const r1 = ws.getCell('A1');
  r1.value = 'MAYAPADA HOSPITAL KUNINGAN — GENERAL AFFAIRS OPERATIONS';
  r1.fill = NAVY_FILL;
  r1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  r1.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Row 2: Banner Title 2 (#0A366C + thick bottom green line #00A859)
  ws.mergeCells('A2:M2');
  const r2 = ws.getCell('A2');
  r2.value = 'REKAPITULASI AUDIT KARTU PARKIR RWI (MOBIL & MOTOR)';
  r2.fill = NAVY_FILL;
  r2.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  r2.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 22;
  for (let col = 1; col <= 13; col += 1) {
    ws.getCell(2, col).border = {
      bottom: { style: 'thick', color: { argb: 'FF00A859' } },
    };
  }

  // Row 3: Meta subtitle strip
  ws.mergeCells('A3:M3');
  const r3 = ws.getCell('A3');
  r3.value = `Dicetak: ${fmtNowTimestamp()}   |   Petugas: ${userName || 'GA Operations'}   |   Periode Audit: ${from ? fmtDdMmYy(from) : '-'} - ${to ? fmtDdMmYy(to) : '-'}   |   Hasil Audit: ${hasilAudit?.hasilAudit || '-'}`;
  r3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  r3.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };
  r3.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 17;

  // Row 4: Spacer
  ws.getRow(4).height = 8;

  // Rows 5-6: 4 KPI Cards across A:M
  const kpiCards: Array<{
    range: string;
    valRange: string;
    label: string;
    value: number;
    bg: string;
    accent: string;
    valColor: string;
  }> = [
    {
      range: 'A5:C5',
      valRange: 'A6:C6',
      label: 'TOTAL ADA (REGIST + PASIEN)',
      value: adaDiPosCount + diPasienCount,
      bg: 'FFEFF6FF',
      accent: 'FF0A366C',
      valColor: 'FF0A366C',
    },
    {
      range: 'D5:F5',
      valRange: 'D6:F6',
      label: 'ADA DI REGIST',
      value: adaDiPosCount,
      bg: 'FFECFDF5',
      accent: 'FF00A859',
      valColor: 'FF047857',
    },
    {
      range: 'G5:J5',
      valRange: 'G6:J6',
      label: 'ADA DI PASIEN',
      value: diPasienCount,
      bg: 'FFF0F9FF',
      accent: 'FF0284C7',
      valColor: 'FF0369A1',
    },
    {
      range: 'K5:M5',
      valRange: 'K6:M6',
      label: 'KARTU RUSAK / HILANG',
      value: rusakHilangCount,
      bg: 'FFFFF1F2',
      accent: 'FFE11D48',
      valColor: 'FFBE123C',
    },
  ];

  ws.getRow(5).height = 17;
  ws.getRow(6).height = 24;

  for (const card of kpiCards) {
    ws.mergeCells(card.range);
    ws.mergeCells(card.valRange);
    const labelCell = ws.getCell(card.range.split(':')[0]);
    const valCell = ws.getCell(card.valRange.split(':')[0]);

    labelCell.value = card.label;
    labelCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF475569' } };
    labelCell.alignment = { horizontal: 'center', vertical: 'bottom' };

    valCell.value = card.value;
    valCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: card.valColor } };
    valCell.alignment = { horizontal: 'center', vertical: 'top' };

    // Apply unified card fill & crisp top accent border across merged range bounds
    const startCol = ws.getCell(card.range.split(':')[0]).col as unknown as number;
    const endCol = ws.getCell(card.range.split(':')[1]).col as unknown as number;
    for (let c = startCol; c <= endCol; c += 1) {
      const topC = ws.getCell(5, c);
      const botC = ws.getCell(6, c);
      topC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: card.bg } };
      botC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: card.bg } };
      topC.border = {
        top: { style: 'medium', color: { argb: card.accent } },
        left: c === startCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
        right: c === endCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
      };
      botC.border = {
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: c === startCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
        right: c === endCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
      };
    }
  }

  // Row 7: Spacer
  ws.getRow(7).height = 10;

  // Row 8: Table Header (13 columns A..M)
  const headers = ['NO','TANGGAL AUDIT','JENIS KENDARAAN','NOMOR KARTU','STATUS KARTU (ADA DI REGIST)','STATUS KARTU (ADA DI PASIEN)','NO. RM PASIEN','NAMA PASIEN','RUANGAN','KONDISI FISIK KARTU','PETUGAS PEMERIKSA'];

  const headerRow = ws.getRow(8);
  headerRow.height = 38;
  headers.forEach((title, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = title;
    cell.fill = NAVY_FILL;
    cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF0A366C' } },
      left: { style: 'thin', color: { argb: 'FF3B5F8C' } },
      right: { style: 'thin', color: { argb: 'FF3B5F8C' } },
      bottom: { style: 'medium', color: { argb: 'FF00A859' } },
    };
  });

  // One row per audit entry in the filtered range (fisik and pasien),
  // chronological, so older audits in the range are never collapsed away
  // by a newer audit of the same card.
  const rowEntries = entries
    .filter((e) => e.kind === 'fisik' || e.kind === 'pasien')
    .sort((a, b) =>
      `${parkingAuditDateOf(a)}|${a.vehicleType}|${a.cardNumber}|${a.kind}|${a.updatedAt || ''}`.localeCompare(
        `${parkingAuditDateOf(b)}|${b.vehicleType}|${b.cardNumber}|${b.kind}|${b.updatedAt || ''}`,
      ),
    );
  let rowIdx = 9;
  for (const e of rowEntries) {
    const f = e.kind === 'fisik' ? e : undefined;
    const p = e.kind === 'pasien' ? e : undefined;
    const pasienAda = Boolean(p && p.statusFisik !== 'Rusak' && p.statusFisik !== 'Hilang');
    const loanDays = p ? calcLoanDays(p.tanggalPeminjaman) : 0;
    const isOverdue = Boolean(pasienAda && loanDays > 7);
    const tanggalAudit = fmtDdMmYy(parkingAuditDateOf(e));
    const kasir = e.namaPetugasKasir || e.petugasKasir || '';
    const petugas = kasir
      ? `Regist: ${e.namaPetugasRegist || e.petugas || '-'} | Kasir: ${kasir}`
      : e.petugas || userName || '-';
    const row = ws.getRow(rowIdx);
    row.height = 18;
    const values = [
      rowIdx - 8,
      tanggalAudit,
      e.vehicleType,
      e.cardNumber,
      f?.statusFisik === 'Ada' ? 'Ada' : '',
      pasienAda ? 'Ada di Pasien' : '',
      p?.noRm || '',
      p?.namaPasien || '',
      p?.ruang || '',
      e.statusFisik || (p ? 'Ada' : ''),
      petugas,
    ];
    const isAlt = (rowIdx - 8) % 2 === 0;
    values.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9, color: { argb: 'FF1E293B' } };
      cell.alignment = {
        horizontal: cIdx <= 6 || cIdx === 8 || cIdx === 9 ? 'center' : 'left',
        vertical: 'middle',
        wrapText: true,
      };
      if (isAlt) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
    });
    // Semantic tints: KONDISI FISIK (col J) and ADA DI PASIEN (col F)
    const kondisiCell = row.getCell(10);
    if (e.statusFisik === 'Rusak') {
      kondisiCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      kondisiCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF92400E' } };
    } else if (e.statusFisik === 'Hilang') {
      kondisiCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      kondisiCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF991B1B' } };
    }
    if (pasienAda) {
      const statusPasienCell = row.getCell(6);
      statusPasienCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isOverdue ? 'FFFEE2E2' : 'FFE0F2FE' },
      };
      statusPasienCell.font = {
        name: 'Calibri',
        size: 9,
        bold: true,
        color: { argb: isOverdue ? 'FF991B1B' : 'FF075985' },
      };
    }
    rowIdx += 1;
  }

  // 2. Footer Pengesahan & Paraf Tanpa Kotak (Sejajar Kolom A–M)
  // Sisakan 2 baris kosong setelah baris terakhir tabel (tanpa border, tanpa warna latar)
  for (let i = 0; i < 2; i += 1) {
    const blankRow = ws.getRow(rowIdx++);
    blankRow.height = 16;
    for (let c = 1; c <= 13; c += 1) {
      const cell = blankRow.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Helper to style borderless plain-white signature label row
  const applySignatoryRow = (
    rNum: number,
    leadText: string,
    col1Text: string,
    col2Text: string,
    col3Text: string,
  ) => {
    const row = ws.getRow(rNum);
    row.height = 20;
    for (let c = 1; c <= 13; c += 1) {
      const cell = row.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
    ws.mergeCells(`A${rNum}:B${rNum}`);
    ws.mergeCells(`D${rNum}:F${rNum}`);
    ws.mergeCells(`H${rNum}:J${rNum}`);
    ws.mergeCells(`L${rNum}:M${rNum}`);

    const lead = ws.getCell(`A${rNum}`);
    lead.value = leadText;
    lead.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lead.alignment = { horizontal: 'left', vertical: 'middle' };

    const c1 = ws.getCell(`D${rNum}`);
    c1.value = col1Text;
    c1.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c1.alignment = { horizontal: 'center', vertical: 'middle' };

    const c2 = ws.getCell(`H${rNum}`);
    c2.value = col2Text;
    c2.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c2.alignment = { horizontal: 'center', vertical: 'middle' };

    const c3 = ws.getCell(`L${rNum}`);
    c3.value = col3Text;
    c3.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c3.alignment = { horizontal: 'center', vertical: 'middle' };
  };

  // Baris Pertama (MEMBUAT)
  applySignatoryRow(rowIdx++, '', 'PARAF HK', 'PARAF REGIS', 'PARAF KASIR');

  // Sisakan 3 baris kosong dengan tinggi cukup untuk ruang tanda tangan/paraf
  for (let i = 0; i < 3; i += 1) {
    const sigSpace = ws.getRow(rowIdx++);
    sigSpace.height = 24;
    for (let c = 1; c <= 13; c += 1) {
      const cell = sigSpace.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Baris Kedua (MENGETAHUI)
  applySignatoryRow(rowIdx++, '', 'PARAF KANIT GA', 'PARAF KANIT REGIS', 'PARAF KANIT KASIR');

  // 3 baris kosong tambahan untuk ruang tanda tangan baris kedua
  for (let i = 0; i < 3; i += 1) {
    const sigSpace = ws.getRow(rowIdx++);
    sigSpace.height = 24;
    for (let c = 1; c <= 13; c += 1) {
      const cell = sigSpace.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Download .xlsx
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const todayStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Rekapitulasi-Audit-Kartu-Parkir-RWI-${todayStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
