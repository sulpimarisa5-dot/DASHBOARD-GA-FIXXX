import ExcelJS from 'exceljs';

export interface RealisasiKartuParkirExcelRow {
  noPendaftaran: string;
  namaPasien: string;
  noRm: string;
  jenisKendaraan: string;
  nopolKendaraan: string;
  noKartu: string;
  tanggalPenyerahan: string; // ISO YYYY-MM-DD or display text
  namaPetugasRegist: string;
  tanggalPenerimaanKembali: string; // ISO YYYY-MM-DD or display text
  totalHari: number;
  keterangan: string;
  namaPetugasKasir: string;
  grandTotal: number;
}

export interface ExportRealisasiKartuParkirOptions {
  rows: RealisasiKartuParkirExcelRow[];
  userName?: string;
  rangeStart?: string;
  rangeEnd?: string;
}

const HEADERS = [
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

const COL_LIMITS: Array<{ min: number; max: number }> = [
  { min: 14, max: 20 }, // A: No. Pendaftaran
  { min: 18, max: 32 }, // B: Nama Pasien
  { min: 12, max: 18 }, // C: No. RM
  { min: 13, max: 18 }, // D: Jenis Kendaraan
  { min: 18, max: 30 }, // E: Nopol Kendaraan
  { min: 16, max: 28 }, // F: No. Kartu
  { min: 13, max: 17 }, // G: Tanggal Penyerahan
  { min: 16, max: 24 }, // H: Nama Petugas Regist
  { min: 14, max: 19 }, // I: Tanggal Penerimaan Kembali
  { min: 10, max: 13 }, // J: Total Hari
  { min: 18, max: 36 }, // K: Keterangan
  { min: 16, max: 24 }, // L: Nama Petugas Kasir
  { min: 16, max: 22 }, // M: Grand Total
];

const NAVY_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0A366C' },
};

const LIGHT_SLATE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};

const ZEBRA_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
};

const WHITE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFFFFF' },
};

const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFEFF6FF' },
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'double', color: { argb: 'FF0A366C' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'medium', color: { argb: 'FF0A366C' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const NO_BORDER: Partial<ExcelJS.Borders> = {};

function fmtNowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtIsoShort(iso?: string): string {
  const clean = (iso || '').trim().slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : clean;
}

function parseExcelDate(raw?: string): Date | string {
  const clean = (raw || '').trim().slice(0, 10);
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }
  const dmy = clean.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmy) {
    return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
  }
  return (raw || '').trim() || '-';
}

function formatRupiahPreview(value: number): string {
  return `Rp ${Math.round(value || 0).toLocaleString('id-ID')}`;
}

function estimateWrappedLines(text: string, colWidth: number): number {
  const safeWidth = Math.max(6, Math.floor(colWidth - 2));
  if (!text) return 1;
  const paragraphs = text.split(/\r?\n/);
  let total = 0;
  for (const p of paragraphs) {
    if (!p.length) {
      total += 1;
      continue;
    }
    const words = p.split(/\s+/);
    let currentLineLen = 0;
    let lines = 1;
    for (const w of words) {
      if (w.length > safeWidth) {
        if (currentLineLen > 0) {
          lines += 1;
          currentLineLen = 0;
        }
        lines += Math.floor((w.length - 1) / safeWidth);
        currentLineLen = w.length % safeWidth || safeWidth;
      } else if (currentLineLen === 0) {
        currentLineLen = w.length;
      } else if (currentLineLen + 1 + w.length <= safeWidth) {
        currentLineLen += 1 + w.length;
      } else {
        lines += 1;
        currentLineLen = w.length;
      }
    }
    total += lines;
  }
  return Math.max(1, total);
}

export async function exportRealisasiKartuParkirExcel({
  rows,
  userName,
  rangeStart,
  rangeEnd,
}: ExportRealisasiKartuParkirOptions): Promise<string> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mayapada Hospital Kuningan - General Affairs Operations';
  wb.created = new Date();
  wb.modified = new Date();

  const ws = wb.addWorksheet('Realisasi Kartu Parkir', {
    views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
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
      printTitlesRow: '5:5',
    },
  });

  // Compute auto-fit column widths across headers, rows, and TOTAL value
  const totalGrand = rows.reduce((sum, r) => sum + (Number(r.grandTotal) || 0), 0);
  const totalHari = rows.reduce((sum, r) => sum + (Number(r.totalHari) || 0), 0);

  const previewRowStrings = rows.map((r) => [
    r.noPendaftaran || '-',
    r.namaPasien || '-',
    r.noRm || '-',
    r.jenisKendaraan || '-',
    r.nopolKendaraan || '-',
    r.noKartu || '-',
    fmtIsoShort(r.tanggalPenyerahan) || '-',
    r.namaPetugasRegist || '-',
    fmtIsoShort(r.tanggalPenerimaanKembali) || '-',
    String(Number(r.totalHari) || 0),
    r.keterangan || '-',
    r.namaPetugasKasir || '-',
    formatRupiahPreview(r.grandTotal),
  ]);

  const computedWidths = HEADERS.map((header, idx) => {
    const longestHeader = Math.max(...header.split(' ').map((w) => w.length), Math.ceil(header.length * 0.72));
    let maxLen = Math.max(longestHeader, idx === 12 ? formatRupiahPreview(totalGrand).length : 0);
    for (const rowStrs of previewRowStrings) {
      const val = rowStrs[idx] || '';
      const longestLine = Math.max(...val.split(/\r?\n/).map((line) => line.length));
      if (longestLine > maxLen) maxLen = longestLine;
    }
    const { min, max } = COL_LIMITS[idx];
    return Math.min(max, Math.max(min, maxLen + 3));
  });

  ws.columns = computedWidths.map((width) => ({ width }));

  // Row 1: Banner Title 1 (#0A366C)
  ws.mergeCells('A1:M1');
  const r1 = ws.getCell('A1');
  r1.value = 'MAYAPADA HOSPITAL KUNINGAN — GENERAL AFFAIRS OPERATIONS';
  r1.fill = NAVY_FILL;
  r1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  r1.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Row 2: Banner Title 2 (#0A366C + thick green bottom accent #00A859)
  ws.mergeCells('A2:M2');
  const r2 = ws.getCell('A2');
  r2.value = 'REALISASI KARTU PARKIR (DATA PASIEN PULANG)';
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
  const periodLabel =
    rangeStart || rangeEnd
      ? `${rangeStart ? fmtIsoShort(rangeStart) : 'Awal'} s.d. ${rangeEnd ? fmtIsoShort(rangeEnd) : 'Sekarang'}`
      : 'Semua Periode';
  ws.mergeCells('A3:M3');
  const r3 = ws.getCell('A3');
  r3.value = `Periode: ${periodLabel}   |   Dicetak: ${fmtNowTimestamp()}   |   Petugas: ${userName || 'GA Operations'}   |   Total Transaksi: ${rows.length}   |   Grand Total: ${formatRupiahPreview(totalGrand)}`;
  r3.fill = LIGHT_SLATE_FILL;
  r3.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };
  r3.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(3).height = 19;

  // Row 4: Spacer
  ws.getRow(4).height = 8;

  // Row 5: Table headers A–M
  const headerRow = ws.getRow(5);
  headerRow.height = 30;
  HEADERS.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.fill = NAVY_FILL;
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  // Rows 6+: Data rows
  const dataStartRow = 6;
  if (rows.length === 0) {
    const emptyRow = ws.getRow(dataStartRow);
    emptyRow.height = 24;
    ws.mergeCells(`A${dataStartRow}:M${dataStartRow}`);
    const cell = emptyRow.getCell(1);
    cell.value = 'Belum ada data Realisasi Kartu Parkir (Pasien Pulang) pada periode ini.';
    cell.fill = ZEBRA_FILL;
    cell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF64748B' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 1; c <= 13; c += 1) {
      emptyRow.getCell(c).border = THIN_BORDER;
      emptyRow.getCell(c).fill = ZEBRA_FILL;
    }
  } else {
    rows.forEach((r, idx) => {
      const rowNum = dataStartRow + idx;
      const row = ws.getRow(rowNum);
      const fill = idx % 2 === 1 ? ZEBRA_FILL : WHITE_FILL;
      const hariVal = Number(r.totalHari) || 0;
      const grandVal = Number(r.grandTotal) || 0;

      row.getCell(1).value = r.noPendaftaran || '-';
      row.getCell(2).value = r.namaPasien || '-';
      row.getCell(3).value = r.noRm || '-';
      row.getCell(4).value = r.jenisKendaraan || '-';
      row.getCell(5).value = r.nopolKendaraan || '-';
      row.getCell(6).value = r.noKartu || '-';
      row.getCell(7).value = parseExcelDate(r.tanggalPenyerahan);
      row.getCell(8).value = r.namaPetugasRegist || '-';
      row.getCell(9).value = parseExcelDate(r.tanggalPenerimaanKembali);
      row.getCell(10).value = hariVal;
      row.getCell(11).value = r.keterangan || '-';
      row.getCell(12).value = r.namaPetugasKasir || '-';
      row.getCell(13).value = grandVal;

      let maxLines = 1;
      for (let c = 1; c <= 13; c += 1) {
        const cell = row.getCell(c);
        cell.fill = fill;
        cell.border = THIN_BORDER;
        cell.font = {
          name: 'Calibri',
          size: 9.5,
          bold: c === 2 || c === 13,
          color: { argb: c === 13 ? 'FF0A366C' : 'FF0F172A' },
        };

        let horizontal: ExcelJS.Alignment['horizontal'] = 'left';
        if (c === 3 || c === 4 || c === 7 || c === 9 || c === 10) {
          horizontal = 'center';
        } else if (c === 13) {
          horizontal = 'right';
        }

        cell.alignment = { horizontal, vertical: 'middle', wrapText: true };

        const previewText = previewRowStrings[idx][c - 1] || '';
        const est = estimateWrappedLines(previewText, computedWidths[c - 1]);
        if (est > maxLines) maxLines = est;
      }

      row.getCell(1).numFmt = '@';
      row.getCell(3).numFmt = '@';
      row.getCell(6).numFmt = '@';
      row.getCell(7).numFmt = 'dd/mm/yyyy';
      row.getCell(9).numFmt = 'dd/mm/yyyy';
      row.getCell(10).numFmt = '#,##0';
      row.getCell(13).numFmt = '"Rp "#,##0';

      row.height = Math.max(22, maxLines * 14 + 8);
    });
  }

  const dataEndRow = rows.length > 0 ? dataStartRow + rows.length - 1 : dataStartRow;
  ws.autoFilter = `A5:M${dataEndRow}`;

  // TOTAL Row immediately below table
  const totalRowNum = dataEndRow + 1;
  const totalRow = ws.getRow(totalRowNum);
  totalRow.height = 25;

  ws.mergeCells(`A${totalRowNum}:I${totalRowNum}`);
  totalRow.getCell(1).value = 'TOTAL';
  totalRow.getCell(10).value =
    rows.length > 0
      ? { formula: `=SUM(J${dataStartRow}:J${dataEndRow})`, result: totalHari }
      : 0;
  ws.mergeCells(`K${totalRowNum}:L${totalRowNum}`);
  totalRow.getCell(11).value = '';
  totalRow.getCell(13).value =
    rows.length > 0
      ? { formula: `=SUM(M${dataStartRow}:M${dataEndRow})`, result: totalGrand }
      : 0;

  for (let c = 1; c <= 13; c += 1) {
    const cell = totalRow.getCell(c);
    cell.fill = TOTAL_FILL;
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0A366C' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: c === 1 || c === 13 ? 'right' : 'center',
      wrapText: true,
    };
  }
  totalRow.getCell(10).numFmt = '#,##0';
  totalRow.getCell(13).numFmt = '"Rp "#,##0';

  // Spacer before borderless paraf block
  let rowIdx = totalRowNum + 2;
  const spacer = ws.getRow(totalRowNum + 1);
  spacer.height = 14;
  for (let c = 1; c <= 13; c += 1) {
    spacer.getCell(c).fill = WHITE_FILL;
    spacer.getCell(c).border = NO_BORDER;
  }

  const applyParafRow = (
    rNum: number,
    leadText: string,
    col1Text: string,
    col2Text: string,
  ) => {
    const row = ws.getRow(rNum);
    row.height = 20;
    for (let c = 1; c <= 13; c += 1) {
      const cell = row.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
    ws.mergeCells(`A${rNum}:C${rNum}`);
    ws.mergeCells(`E${rNum}:H${rNum}`);
    ws.mergeCells(`J${rNum}:M${rNum}`);

    const lead = ws.getCell(`A${rNum}`);
    lead.value = leadText;
    lead.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lead.alignment = { horizontal: 'left', vertical: 'middle' };

    const c1 = ws.getCell(`E${rNum}`);
    c1.value = col1Text;
    c1.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c1.alignment = { horizontal: 'center', vertical: 'middle' };

    const c2 = ws.getCell(`J${rNum}`);
    c2.value = col2Text;
    c2.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c2.alignment = { horizontal: 'center', vertical: 'middle' };
  };

  const addSignatureSpace = (count: number) => {
    for (let i = 0; i < count; i += 1) {
      const sigSpace = ws.getRow(rowIdx++);
      sigSpace.height = 24;
      for (let c = 1; c <= 13; c += 1) {
        const cell = sigSpace.getCell(c);
        cell.fill = WHITE_FILL;
        cell.border = NO_BORDER;
      }
    }
  };

  // Blok Paraf Baris 1 (Tanpa Kotak)
  applyParafRow(rowIdx++, 'MEMBUAT,', 'PARAF REGIS', 'PARAF KASIR');
  addSignatureSpace(3);

  // Blok Paraf Baris 2 (Tanpa Kotak)
  applyParafRow(rowIdx++, 'MENGETAHUI,', 'PARAF KANIT GA', 'PARAF KANIT KASIR');
  addSignatureSpace(3);

  // Generate buffer & trigger download
  const todayStr = new Date().toISOString().slice(0, 10);
  const fileName = `Realisasi-Kartu-Parkir-Pasien-Pulang-${todayStr}.xlsx`;
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return fileName;
}
