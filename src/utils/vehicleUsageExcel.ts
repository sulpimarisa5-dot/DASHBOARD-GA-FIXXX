import ExcelJS from 'exceljs';
import { formatJakartaLongDate } from './jakartaDate';
import type { VehicleCardUsageRecord } from '../types/erp';

const COLORS = {
  navy: 'FF0D3B7A',
  ocean: 'FF1D63B8',
  emerald: 'FF16803C',
  emeraldSoft: 'FFECFDF5',
  white: 'FFFFFFFF',
  lightBlueBg: 'FFEFF6FF',
  zebraBg: 'FFF8FAFC',
  subHeaderBg: 'FFE2E8F0',
  border: 'FFCBD5E1',
  textDark: 'FF0F172A',
  textMuted: 'FF475569',
  accentBlueText: 'FF0D3B7A',
} as const;

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: COLORS.border } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'thin', color: { argb: COLORS.border } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'double', color: { argb: COLORS.navy } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'medium', color: { argb: COLORS.navy } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

const KPI_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: COLORS.navy } },
  left: { style: 'thin', color: { argb: COLORS.navy } },
  bottom: { style: 'thin', color: { argb: COLORS.navy } },
  right: { style: 'thin', color: { argb: COLORS.navy } },
};

function solidFill(argb: string): ExcelJS.Fill {
  return {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb },
  };
}

export function normalizeUsageDateIso(raw?: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmyMatch) {
    const [, d, m, yRaw] = dmyMatch;
    const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return '';
}

function getUsageDateSortKey(raw?: string): number {
  const iso = normalizeUsageDateIso(raw);
  if (!iso) return Number.POSITIVE_INFINITY;
  const numeric = Number(iso.replace(/-/g, ''));
  return Number.isFinite(numeric) ? numeric : Number.POSITIVE_INFINITY;
}

export function compareUsageChronological(
  a: VehicleCardUsageRecord,
  b: VehicleCardUsageRecord,
): number {
  const dateA = getUsageDateSortKey(a.usageDate);
  const dateB = getUsageDateSortKey(b.usageDate);
  if (dateA !== dateB) return dateA - dateB;
  const rawCmp = (a.usageDate || '').trim().localeCompare((b.usageDate || '').trim());
  if (dateA === Number.POSITIVE_INFINITY && rawCmp !== 0) return rawCmp;
  const msA = Number(a.createdAtMs ?? a.updatedAtMs ?? 0);
  const msB = Number(b.createdAtMs ?? b.updatedAtMs ?? 0);
  if (msA !== msB) return msA - msB;
  return (a.recordCode || a.id || '').localeCompare(b.recordCode || b.id || '');
}

function parseIsoDateToExcelDate(iso: string): Date | string {
  const normalized = normalizeUsageDateIso(iso);
  const m = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso || '-';
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function getSpendAmount(r: VehicleCardUsageRecord): number {
  if (r.tollEntries && r.tollEntries.length > 0) {
    const tollSum = r.tollEntries.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0);
    if (tollSum > 0) return tollSum;
  }
  if (typeof r.fuelCost === 'number' && r.fuelCost > 0) {
    return r.fuelCost;
  }
  const initial = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
  if (initial > r.balanceAfter) return initial - r.balanceAfter;
  return r.amount;
}

function formatLocationDisplay(r: VehicleCardUsageRecord): string {
  if (r.tollEntries && r.tollEntries.length > 0) {
    return r.tollEntries
      .map((t) => {
        const loc = t.location || '-';
        return t.amount > 0 ? `${loc} (Rp ${t.amount.toLocaleString('id-ID')})` : loc;
      })
      .join('; ');
  }
  if (r.locations && r.locations.length > 0) {
    return r.locations.join('; ');
  }
  return r.location || '-';
}

function sanitizeFileSegment(segment: string): string {
  return (segment || 'Semua_Periode')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Semua_Periode';
}

function applyLetterhead(
  ws: ExcelJS.Worksheet,
  lastColLetter: string,
  periodLabel: string,
  sheetTag: string,
): void {
  // Baris 1: Judul Utama
  ws.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = ws.getCell('A1');
  titleCell.value = 'REKAP PEMAKAIAN KENDARAAN OPERASIONAL & AMBULANS';
  titleCell.fill = solidFill(COLORS.navy);
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: COLORS.white } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 30;

  // Baris 2: Sub-judul Periode
  ws.mergeCells(`A2:${lastColLetter}2`);
  const subCell = ws.getCell('A2');
  subCell.value = `MAYAPADA HOSPITAL KUNINGAN — PERIODE: ${periodLabel.toUpperCase()} (${sheetTag})`;
  subCell.fill = solidFill(COLORS.ocean);
  subCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.white } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(2).height = 20;

  // Baris 3: Keterangan Alamat & Unit
  ws.mergeCells(`A3:${lastColLetter}3`);
  const metaCell = ws.getCell('A3');
  metaCell.value = 'Jl. H. R. Rasuna Said Kav C-18, Jakarta Selatan • Unit: General Affairs';
  metaCell.fill = solidFill(COLORS.lightBlueBg);
  metaCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: COLORS.textMuted } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(3).height = 18;
  metaCell.border = {
    bottom: { style: 'thin', color: { argb: COLORS.navy } },
  };

  // Baris 4: Spacer
  ws.getRow(4).height = 8;
}

function setupPrintA4Landscape(ws: ExcelJS.Worksheet, titleRows = '1:8'): void {
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    margins: {
      left: 0.35,
      right: 0.35,
      top: 0.45,
      bottom: 0.45,
      header: 0.25,
      footer: 0.25,
    },
    printTitlesRow: titleRows,
  };
  ws.views = [{ state: 'frozen', ySplit: 8, showGridLines: true }];
}

export interface ExportVehicleUsageExcelOptions {
  rfidRecords: VehicleCardUsageRecord[];
  electronicRecords: VehicleCardUsageRecord[];
  periodLabel: string;
  periodFileToken?: string;
  /** Worksheet yang dicetak hanya tab aktif (RFID saja / Elektronik saja). */
  onlyTab?: 'RFID' | 'Elektronik';
}

function formatPurposeAndNotes(r: VehicleCardUsageRecord, includeLocation = false): string {
  const parts: string[] = [];
  if (r.purpose?.trim()) parts.push(r.purpose.trim());
  if (includeLocation) {
    const loc = formatLocationDisplay(r);
    if (loc && loc !== '-') parts.push(loc);
  }
  if (r.fuelType?.trim()) parts.push(`BBM: ${r.fuelType.trim()}`);
  if (r.notes?.trim()) parts.push(r.notes.trim());
  return parts.join(' • ') || '-';
}

function applySignatureFooter(
  ws: ExcelJS.Worksheet,
  startRow: number,
): void {
  const dateRow = startRow + 2;
  ws.mergeCells(`A${dateRow}:C${dateRow}`);
  const dateCell = ws.getCell(`A${dateRow}`);
  dateCell.value = `Jakarta, ${formatJakartaLongDate()}`;
  dateCell.font = { name: 'Calibri', size: 10, color: { argb: COLORS.textDark } };
  dateCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(dateRow).height = 18;

  const labelRow = dateRow + 1;
  ws.getRow(labelRow).height = 18;
  const blocks = [
    { cols: 'A:C', label: 'Membuat', name: 'Diah Novita Sari', title: 'Staff GA' },
    { cols: 'D:G', label: 'Mengetahui,', name: 'Uly Puspita Sari', title: 'Kanit GA' },
    { cols: 'H:K', label: 'Menyetujui,', name: 'Suwari', title: 'KADEPT FMSGA' },
  ];
  for (let r = labelRow + 1; r <= labelRow + 3; r++) {
    ws.getRow(r).height = 20;
  }
  const nameRow = labelRow + 4;
  ws.getRow(nameRow).height = 18;
  ws.getRow(nameRow + 1).height = 18;

  for (const b of blocks) {
    const [c1, c2] = b.cols.split(':');
    ws.mergeCells(`${c1}${labelRow}:${c2}${labelRow}`);
    const lc = ws.getCell(`${c1}${labelRow}`);
    lc.value = b.label;
    lc.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.textDark } };
    lc.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.mergeCells(`${c1}${nameRow}:${c2}${nameRow}`);
    const nc = ws.getCell(`${c1}${nameRow}`);
    nc.value = b.name;
    nc.font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: COLORS.textDark } };
    nc.alignment = { vertical: 'middle', horizontal: 'center' };

    ws.mergeCells(`${c1}${nameRow + 1}:${c2}${nameRow + 1}`);
    const tc = ws.getCell(`${c1}${nameRow + 1}`);
    tc.value = b.title;
    tc.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.textDark } };
    tc.alignment = { vertical: 'middle', horizontal: 'center' };
  }
}

/**
 * Menghasilkan file Excel (.xlsx) resmi dengan TEPAT 2 SHEET:
 *  - Sheet 1: "Rekap Pemakaian RFID" (Khusus BBM)
 *  - Sheet 2: "Rekap Kartu Elektronik" (E-Toll / Parkir)
 */
export async function exportVehicleCardUsageExcel({
  rfidRecords,
  electronicRecords,
  periodLabel,
  periodFileToken,
  onlyTab,
}: ExportVehicleUsageExcelOptions): Promise<string> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GA Operations — Mayapada Hospital Kuningan';
  wb.created = new Date();
  wb.modified = new Date();

  // Sort strictly chronological ascending (tanggal 1-31) with deterministic tie-breaker
  const sortedRfid = [...rfidRecords].sort(compareUsageChronological);
  const sortedElec = [...electronicRecords].sort(compareUsageChronological);

  // =========================================================================
  // SHEET 1: "Rekap Pemakaian RFID" (Khusus BBM)
  // =========================================================================
  const wsRfid = wb.addWorksheet('Rekap Pemakaian RFID', {
    properties: { tabColor: { argb: COLORS.navy } },
  });

  wsRfid.columns = [
    { key: 'date', width: 13 },
    { key: 'vehicle', width: 28 },
    { key: 'kredit', width: 18 },
    { key: 'debit', width: 18 },
    { key: 'balanceAfter', width: 18 },
    { key: 'fuelLiters', width: 12 },
    { key: 'driver', width: 16 },
    { key: 'user', width: 16 },
    { key: 'purposeNotes', width: 28 },
    { key: 'portal', width: 12 },
  ];

  applyLetterhead(wsRfid, 'J', periodLabel, 'Kartu RFID / BBM');

  const rfidDataStart = 9;
  const rfidDataEnd = sortedRfid.length > 0 ? rfidDataStart + sortedRfid.length - 1 : rfidDataStart;
  const getRfidFuelCost = (r: VehicleCardUsageRecord) =>
    typeof r.fuelCost === 'number' ? r.fuelCost : getSpendAmount(r);

  // Baris 5-6: 3 Kartu KPI Dinamis
  wsRfid.mergeCells('A5:C5');
  wsRfid.mergeCells('A6:C6');
  wsRfid.mergeCells('D5:G5');
  wsRfid.mergeCells('D6:G6');
  wsRfid.mergeCells('H5:J5');
  wsRfid.mergeCells('H6:J6');

  const rfidKpis = [
    {
      labelCell: 'A5',
      valueCell: 'A6',
      label: 'TOTAL TRANSAKSI RFID',
      color: COLORS.navy,
      formula: `=COUNTA(B${rfidDataStart}:B${rfidDataEnd})`,
      result: sortedRfid.length,
      numFmt: '#,##0 "Transaksi"',
    },
    {
      labelCell: 'D5',
      valueCell: 'D6',
      label: 'TOTAL VOLUME BBM',
      color: COLORS.ocean,
      formula: `=SUM(F${rfidDataStart}:F${rfidDataEnd})`,
      result: sortedRfid.reduce((s, r) => s + (Number(r.fuelLiters) || 0), 0),
      numFmt: '0.00 "L"',
    },
    {
      labelCell: 'H5',
      valueCell: 'H6',
      label: 'TOTAL BIAYA RFID (BBM)',
      color: COLORS.emerald,
      formula: `=SUM(D${rfidDataStart}:D${rfidDataEnd})`,
      result: sortedRfid.reduce((s, r) => s + getRfidFuelCost(r), 0),
      numFmt: '"Rp "#,##0',
    },
  ];

  wsRfid.getRow(5).height = 19;
  wsRfid.getRow(6).height = 28;
  wsRfid.getRow(7).height = 10;

  for (const kpi of rfidKpis) {
    const lCell = wsRfid.getCell(kpi.labelCell);
    lCell.value = kpi.label;
    lCell.fill = solidFill(kpi.color);
    lCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: COLORS.white } };
    lCell.alignment = { vertical: 'middle', horizontal: 'center' };
    lCell.border = KPI_BORDER;

    const vCell = wsRfid.getCell(kpi.valueCell);
    vCell.value = { formula: kpi.formula, result: kpi.result };
    vCell.numFmt = kpi.numFmt;
    vCell.fill = solidFill(COLORS.white);
    vCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: kpi.color } };
    vCell.alignment = { vertical: 'middle', horizontal: 'center' };
    vCell.border = KPI_BORDER;
  }

  // Baris 8: Header Tabel Utama
  const rfidHeaders = [
    'Tanggal',
    'Kendaraan',
    'Kredit',
    'Debit',
    'Saldo Akhir',
    'BBM (L)',
    'Driver',
    'User',
    'Keperluan & Catatan',
    'Portal',
  ];
  const rfidHeaderRow = wsRfid.getRow(8);
  rfidHeaderRow.height = 26;
  rfidHeaders.forEach((title, idx) => {
    const cell = rfidHeaderRow.getCell(idx + 1);
    cell.value = title;
    cell.fill = solidFill(COLORS.navy);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.white } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });

  // Baris Data Utama
  if (sortedRfid.length === 0) {
    const emptyRow = wsRfid.getRow(rfidDataStart);
    emptyRow.height = 22;
    emptyRow.getCell(1).value = '-';
    emptyRow.getCell(2).value = 'Belum ada transaksi Kartu RFID pada periode ini';
    emptyRow.getCell(3).value = 0;
    emptyRow.getCell(4).value = 0;
    emptyRow.getCell(5).value = 0;
    emptyRow.getCell(6).value = 0;
    emptyRow.getCell(3).numFmt = '"Rp "#,##0';
    emptyRow.getCell(4).numFmt = '"Rp "#,##0';
    emptyRow.getCell(5).numFmt = '"Rp "#,##0';
    emptyRow.getCell(6).numFmt = '0.00';
    for (let c = 1; c <= 10; c++) {
      const cell = emptyRow.getCell(c);
      cell.fill = solidFill(COLORS.zebraBg);
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: COLORS.textMuted } };
      cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'center' };
    }
  } else {
    sortedRfid.forEach((r, i) => {
      const rowNum = rfidDataStart + i;
      const row = wsRfid.getRow(rowNum);
      row.height = 22;
      const isZebra = i % 2 === 1;
      const rowFill = solidFill(isZebra ? COLORS.zebraBg : COLORS.white);
      const vehicleLabel = [r.plateNumber, r.vehicleName].filter(Boolean).join(' - ') || '-';
      const fuelL = Number(r.fuelLiters) || 0;
      const saldoAwal = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
      const fuelRp = getRfidFuelCost(r);
      const saldoAkhir = (Number(r.topUp) || 0) > 0 ? saldoAwal + (Number(r.topUp) || 0) : Number(r.balanceAfter) || 0;

      row.getCell(1).value = parseIsoDateToExcelDate(r.usageDate);
      row.getCell(2).value = vehicleLabel;
      row.getCell(3).value = (Number(r.topUp) || 0) > 0 ? Number(r.topUp) : '';
      row.getCell(4).value = fuelRp;
      row.getCell(5).value = saldoAkhir;
      row.getCell(6).value = fuelL;
      row.getCell(7).value = r.driver || '-';
      row.getCell(8).value = r.user || '-';
      row.getCell(9).value = formatPurposeAndNotes(r, true);
      row.getCell(10).value = r.portal || '-';

      for (let c = 1; c <= 10; c++) {
        const cell = row.getCell(c);
        cell.border = THIN_BORDER;
        cell.fill = rowFill;
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: COLORS.textDark } };
        if (c === 1 || c === 10) {
          cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        } else if (c >= 3 && c <= 6) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: c === 2 || c === 9 };
        }
      }

      row.getCell(1).numFmt = 'dd/mm/yyyy';
      row.getCell(3).numFmt = '"Rp "#,##0';
      row.getCell(4).numFmt = '"Rp "#,##0';
      row.getCell(5).numFmt = '"Rp "#,##0';
      row.getCell(6).numFmt = '0.00';
    });
  }

  // Baris Footer TOTAL
  const rfidTotalRowNum = rfidDataEnd + 1;
  const rfidTotalRow = wsRfid.getRow(rfidTotalRowNum);
  rfidTotalRow.height = 24;
  wsRfid.mergeCells(`A${rfidTotalRowNum}:B${rfidTotalRowNum}`);
  rfidTotalRow.getCell(1).value = 'TOTAL';
  rfidTotalRow.getCell(3).value = {
    formula: `=SUM(C${rfidDataStart}:C${rfidDataEnd})`,
    result: sortedRfid.reduce((s, r) => s + (Number(r.topUp) || 0), 0),
  };
  rfidTotalRow.getCell(4).value = {
    formula: `=SUM(D${rfidDataStart}:D${rfidDataEnd})`,
    result: sortedRfid.reduce((s, r) => s + getRfidFuelCost(r), 0),
  };
  rfidTotalRow.getCell(5).value = '';
  rfidTotalRow.getCell(6).value = {
    formula: `=SUM(F${rfidDataStart}:F${rfidDataEnd})`,
    result: sortedRfid.reduce((s, r) => s + (Number(r.fuelLiters) || 0), 0),
  };
  for (let c = 7; c <= 10; c++) rfidTotalRow.getCell(c).value = '';
  for (let c = 1; c <= 10; c++) {
    const cell = rfidTotalRow.getCell(c);
    cell.fill = solidFill(COLORS.lightBlueBg);
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.accentBlueText } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: (c >= 3 && c <= 6) || c === 1 ? 'right' : 'center',
    };
  }
  rfidTotalRow.getCell(3).numFmt = '"Rp "#,##0';
  rfidTotalRow.getCell(4).numFmt = '"Rp "#,##0';
  rfidTotalRow.getCell(5).numFmt = '"Rp "#,##0';
  rfidTotalRow.getCell(6).numFmt = '0.00';

  // AutoFilter & Freeze Panes
  wsRfid.autoFilter = `A8:J${rfidDataEnd}`;
  setupPrintA4Landscape(wsRfid, '1:8');

  // Mini-tabel Bawah: "Rekap per Nomor Kartu RFID" (=SUMIF)
  const rfidSummaryTitleRowNum = rfidTotalRowNum + 2;
  wsRfid.mergeCells(`A${rfidSummaryTitleRowNum}:F${rfidSummaryTitleRowNum}`);
  const rfidSumTitle = wsRfid.getCell(`A${rfidSummaryTitleRowNum}`);
  rfidSumTitle.value = 'REKAP PER NOMOR KARTU RFID';
  rfidSumTitle.fill = solidFill(COLORS.ocean);
  rfidSumTitle.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.white } };
  rfidSumTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsRfid.getRow(rfidSummaryTitleRowNum).height = 22;

  const rfidSumHeaderRowNum = rfidSummaryTitleRowNum + 1;
  const rSumHdr = wsRfid.getRow(rfidSumHeaderRowNum);
  rSumHdr.height = 22;
  ['NO', 'NO. KARTU RFID', 'KENDARAAN', 'JML TRANSAKSI', 'TOTAL BBM (L)', 'TOTAL BBM (Rp)'].forEach(
    (label, idx) => {
      const cell = rSumHdr.getCell(idx + 1);
      cell.value = label;
      cell.fill = solidFill(COLORS.navy);
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: COLORS.white } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = THIN_BORDER;
    },
  );

  const rfidCardMap = new Map<string, { vehicle: string; count: number; liters: number; cost: number }>();
  for (const r of sortedRfid) {
    const key = r.cardNumber || '-';
    const vehicleLabel = [r.plateNumber, r.vehicleName].filter(Boolean).join(' - ') || '-';
    const liters = Number(r.fuelLiters) || 0;
    const cost = getRfidFuelCost(r);
    const prev = rfidCardMap.get(key);
    if (prev) {
      prev.count += 1;
      prev.liters += liters;
      prev.cost += cost;
    } else {
      rfidCardMap.set(key, { vehicle: vehicleLabel, count: 1, liters, cost });
    }
  }

  const rfidCardEntries = Array.from(rfidCardMap.entries());
  const rfidSumStart = rfidSumHeaderRowNum + 1;
  const rfidSumEnd = rfidCardEntries.length > 0 ? rfidSumStart + rfidCardEntries.length - 1 : rfidSumStart;

  if (rfidCardEntries.length === 0) {
    const row = wsRfid.getRow(rfidSumStart);
    row.height = 20;
    row.getCell(1).value = '-';
    row.getCell(2).value = '-';
    row.getCell(3).value = 'Belum ada data kartu RFID';
    row.getCell(4).value = 0;
    row.getCell(5).value = 0;
    row.getCell(6).value = 0;
    for (let c = 1; c <= 6; c++) {
      const cell = row.getCell(c);
      cell.fill = solidFill(COLORS.zebraBg);
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: COLORS.textMuted } };
      cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'left' : c >= 4 ? 'right' : 'center' };
    }
    row.getCell(5).numFmt = '0.00';
    row.getCell(6).numFmt = '"Rp "#,##0';
  } else {
    rfidCardEntries.forEach(([cardNo, stats], idx) => {
      const rowNum = rfidSumStart + idx;
      const row = wsRfid.getRow(rowNum);
      row.height = 20;
      const fill = solidFill(idx % 2 === 1 ? COLORS.zebraBg : COLORS.white);

      row.getCell(1).value = idx + 1;
      row.getCell(2).value = cardNo;
      row.getCell(3).value = stats.vehicle;
      row.getCell(4).value = stats.count;
      row.getCell(5).value = stats.liters;
      row.getCell(6).value = stats.cost;

      for (let c = 1; c <= 6; c++) {
        const cell = row.getCell(c);
        cell.fill = fill;
        cell.border = THIN_BORDER;
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: COLORS.textDark } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: c >= 4 ? 'right' : c === 3 ? 'left' : 'center',
        };
      }
      row.getCell(2).numFmt = '@';
      row.getCell(4).numFmt = '#,##0';
      row.getCell(5).numFmt = '0.00';
      row.getCell(6).numFmt = '"Rp "#,##0';
    });
  }

  const rfidSumTotalRowNum = rfidSumEnd + 1;
  const rSumTot = wsRfid.getRow(rfidSumTotalRowNum);
  rSumTot.height = 22;
  wsRfid.mergeCells(`A${rfidSumTotalRowNum}:C${rfidSumTotalRowNum}`);
  rSumTot.getCell(1).value = 'TOTAL REKAP';
  rSumTot.getCell(4).value = {
    formula: `=SUM(D${rfidSumStart}:D${rfidSumEnd})`,
    result: sortedRfid.length,
  };
  rSumTot.getCell(5).value = {
    formula: `=SUM(E${rfidSumStart}:E${rfidSumEnd})`,
    result: sortedRfid.reduce((s, r) => s + (Number(r.fuelLiters) || 0), 0),
  };
  rSumTot.getCell(6).value = {
    formula: `=SUM(F${rfidSumStart}:F${rfidSumEnd})`,
    result: sortedRfid.reduce((s, r) => s + getRfidFuelCost(r), 0),
  };
  for (let c = 1; c <= 6; c++) {
    const cell = rSumTot.getCell(c);
    cell.fill = solidFill(COLORS.lightBlueBg);
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: COLORS.accentBlueText } };
    cell.alignment = { vertical: 'middle', horizontal: 'right' };
  }
  rSumTot.getCell(4).numFmt = '#,##0';
  rSumTot.getCell(5).numFmt = '0.00';
  rSumTot.getCell(6).numFmt = '"Rp "#,##0';

  applySignatureFooter(wsRfid, rfidSumTotalRowNum);

  if (onlyTab === 'RFID') {
    const fileToken = sanitizeFileSegment(periodFileToken || periodLabel);
    const fileName = `Rekap_Pemakaian_Kartu_RFID_MHKN_${fileToken}.xlsx`;
    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return fileName;
  }

  // =========================================================================
  // SHEET 2: "Rekap Kartu Elektronik"
  // =========================================================================
  const wsElec = wb.addWorksheet('Rekap Kartu Elektronik', {
    properties: { tabColor: { argb: COLORS.emerald } },
  });

  wsElec.columns = [
    { key: 'date', width: 13 },
    { key: 'vehicle', width: 26 },
    { key: 'cardNumber', width: 21 },
    { key: 'purpose', width: 28 },
    { key: 'location', width: 32 },
    { key: 'initialBalance', width: 16 },
    { key: 'nominal', width: 16 },
    { key: 'balanceAfter', width: 16 },
    { key: 'driver', width: 16 },
    { key: 'user', width: 16 },
    { key: 'portal', width: 12 },
    // Kolom bantu tersembunyi: nomor kartu di SETIAP baris gerbang
    // (kolom C hanya terisi baris pertama) agar SUMIF rekonsiliasi
    // menghitung semua gerbang, bukan hanya gerbang pertama.
    { key: 'cardKey', width: 2, hidden: true },
  ];
  wsElec.getColumn(12).hidden = true;

  applyLetterhead(wsElec, 'K', periodLabel, 'Kartu Elektronik / E-Toll & Parkir');

  const elecDataStart = 9;
  // Inputan Gerbang Tol/Parkir lebih dari 1 masuk baris bawah berikutnya.
  const elecDisplayRows: Array<{
    record: VehicleCardUsageRecord;
    entryIndex: number;
    location: string;
    nominal: number;
  }> = [];
  for (const r of sortedElec) {
    if (r.tollEntries && r.tollEntries.length > 0) {
      r.tollEntries.forEach((entry, entryIndex) => {
        elecDisplayRows.push({
          record: r,
          entryIndex,
          location: entry.location || '-',
          nominal: Number(entry.amount) || 0,
        });
      });
    } else {
      elecDisplayRows.push({
        record: r,
        entryIndex: 0,
        location: formatLocationDisplay(r),
        nominal: getSpendAmount(r),
      });
    }
  }
  const elecDataEnd =
    elecDisplayRows.length > 0 ? elecDataStart + elecDisplayRows.length - 1 : elecDataStart;

  const elecTotalNominal = sortedElec.reduce((s, r) => s + getSpendAmount(r), 0);
  const elecTotalInitial = sortedElec.reduce(
    (s, r) => s + (typeof r.initialBalance === 'number' ? r.initialBalance : r.amount),
    0,
  );
  // Rekap per kartu dihitung di awal: KPI Saldo Akhir menunjuk total
  // Rekonsiliasi (saldo akhir TERBARU per kartu), bukan SUM kolom H
  // yang menjumlah saldo berjalan tiap baris gerbang/record.
  const elecCardMap = new Map<
    string,
    { vehicle: string; count: number; initialBalance: number; nominal: number; topUp: number; lastBalance: number }
  >();
  for (const r of sortedElec) {
    const key = r.cardNumber || '-';
    const vehicleLabel = [r.plateNumber, r.vehicleName].filter(Boolean).join(' - ') || '-';
    const nominal = getSpendAmount(r);
    const topUp = Number(r.topUp) || 0;
    const initBal = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
    const balAfter = Number(r.balanceAfter) || 0;
    const prev = elecCardMap.get(key);
    if (prev) {
      prev.count += 1;
      prev.nominal += nominal;
      prev.topUp += topUp;
      prev.lastBalance = balAfter;
    } else {
      elecCardMap.set(key, {
        vehicle: vehicleLabel,
        count: 1,
        initialBalance: initBal,
        nominal,
        topUp,
        lastBalance: balAfter,
      });
    }
  }
  const elecCardEntries = Array.from(elecCardMap.entries());
  const elecTotalBalanceAfter = elecCardEntries.reduce((s, [, v]) => s + v.lastBalance, 0);
  // Baris total Rekonsiliasi: TOTAL(1) + kosong/judul/header + baris kartu.
  const elecSumTotalRowNumPre =
    elecDataEnd + 1 + 4 + Math.max(elecCardEntries.length, 1);

  // Baris 5-6: 4 Kartu KPI Dinamis (Total Transaksi, Total Pemakaian, Total Saldo Awal, Total Saldo Akhir)
  wsElec.mergeCells('A5:C5');
  wsElec.mergeCells('A6:C6');
  wsElec.mergeCells('D5:F5');
  wsElec.mergeCells('D6:F6');
  wsElec.mergeCells('G5:H5');
  wsElec.mergeCells('G6:H6');
  wsElec.mergeCells('I5:K5');
  wsElec.mergeCells('I6:K6');

  wsElec.getRow(5).height = 19;
  wsElec.getRow(6).height = 28;
  wsElec.getRow(7).height = 10;

  const elecKpis = [
    {
      labelCell: 'A5',
      valueCell: 'A6',
      label: 'TOTAL TRANSAKSI ELEKTRONIK',
      color: COLORS.navy,
      formula: `=COUNTA(C${elecDataStart}:C${elecDataEnd})`,
      result: sortedElec.length,
      numFmt: '#,##0 "Transaksi"',
    },
    {
      labelCell: 'D5',
      valueCell: 'D6',
      label: 'TOTAL PEMAKAIAN (Rp)',
      color: COLORS.ocean,
      formula: `=SUM(F${elecDataStart}:F${elecDataEnd})`,
      result: elecTotalNominal,
      numFmt: '"Rp "#,##0',
    },
    {
      labelCell: 'G5',
      valueCell: 'G6',
      label: 'TOTAL SALDO AWAL (Rp)',
      color: COLORS.emerald,
      // Hanya baris pertama tiap record (kolom C terisi): kolom G baris
      // gerbang lanjutan adalah saldo berjalan, bukan saldo awal baru.
      formula: `=SUMPRODUCT(--($C$${elecDataStart}:$C$${elecDataEnd}<>""),$G$${elecDataStart}:$G$${elecDataEnd})`,
      result: elecTotalInitial,
      numFmt: '"Rp "#,##0',
    },
    {
      labelCell: 'I5',
      valueCell: 'I6',
      label: 'TOTAL SALDO AKHIR GABUNGAN (Rp)',
      color: COLORS.emerald,
      // Total Rekonsiliasi = saldo akhir terbaru per kartu. SUM(H data)
      // menjumlah saldo berjalan setiap baris gerbang (multi-gerbang
      // terhitung berulang) sehingga berubah salah saat recalculate.
      formula: `=H${elecSumTotalRowNumPre}`,
      result: elecTotalBalanceAfter,
      numFmt: '"Rp "#,##0',
    },
  ];

  for (const kpi of elecKpis) {
    const lCell = wsElec.getCell(kpi.labelCell);
    lCell.value = kpi.label;
    lCell.fill = solidFill(kpi.color);
    lCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: COLORS.white } };
    lCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    lCell.border = KPI_BORDER;

    const vCell = wsElec.getCell(kpi.valueCell);
    vCell.value = kpi.formula ? { formula: kpi.formula, result: kpi.result } : kpi.result;
    vCell.numFmt = kpi.numFmt;
    vCell.fill = solidFill(COLORS.white);
    vCell.font = { name: 'Calibri', size: 12, bold: true, color: { argb: kpi.color } };
    vCell.alignment = { vertical: 'middle', horizontal: 'center' };
    vCell.border = KPI_BORDER;
  }

  // Baris 8: Header Tabel Utama
  const elecHeaders = [
    'Tanggal',
    'Kendaraan',
    'Nomor Kartu',
    'Keperluan/Tujuan',
    'Gerbang Tol/Parkir',
    'Pemakaian (Rp)',
    'Saldo Awal',
    'Saldo Akhir',
    'Driver',
    'User',
    'Portal',
  ];
  const elecHeaderRow = wsElec.getRow(8);
  elecHeaderRow.height = 28;
  elecHeaders.forEach((title, idx) => {
    const cell = elecHeaderRow.getCell(idx + 1);
    cell.value = title;
    cell.fill = solidFill(COLORS.navy);
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: COLORS.white } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });

  // Baris Data Utama
  if (sortedElec.length === 0) {
    const emptyRow = wsElec.getRow(elecDataStart);
    emptyRow.height = 22;
    emptyRow.getCell(1).value = '-';
    emptyRow.getCell(2).value = 'Belum ada transaksi Kartu Elektronik pada periode ini';
    emptyRow.getCell(6).value = 0;
    emptyRow.getCell(7).value = 0;
    emptyRow.getCell(8).value = 0;
    emptyRow.getCell(6).numFmt = '"Rp "#,##0';
    emptyRow.getCell(7).numFmt = '"Rp "#,##0';
    emptyRow.getCell(8).numFmt = '"Rp "#,##0';
    for (let c = 1; c <= 11; c++) {
      const cell = emptyRow.getCell(c);
      cell.fill = solidFill(COLORS.zebraBg);
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: COLORS.textMuted } };
      cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'center' };
    }
  } else {
    elecDisplayRows.forEach((display, i) => {
      const r = display.record;
      const rowNum = elecDataStart + i;
      const row = wsElec.getRow(rowNum);
      row.height = 22;
      const isZebra = i % 2 === 1;
      const rowFill = solidFill(isZebra ? COLORS.zebraBg : COLORS.white);
      const vehicleLabel = [r.plateNumber, r.vehicleName].filter(Boolean).join(' - ') || '-';
      const nominal = display.nominal;
      const isFirstEntry = display.entryIndex === 0;
      const saldoAwalRecord = typeof r.initialBalance === 'number' ? r.initialBalance : r.amount;
      // Saldo berjalan per baris Gerbang Tol/Parkir: Saldo Akhir terisi di
      // semua baris sesuai pengurangan Pemakaian (Rp) baris tersebut.
      const spentBefore = (r.tollEntries ?? [])
        .slice(0, display.entryIndex)
        .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const saldoAwal = saldoAwalRecord - spentBefore;
      const balAfter = (Number(r.topUp) || 0) > 0 ? saldoAwalRecord + (Number(r.topUp) || 0) : saldoAwal - nominal;

      row.getCell(1).value = isFirstEntry ? parseIsoDateToExcelDate(r.usageDate) : '';
      row.getCell(2).value = isFirstEntry ? vehicleLabel : '';
      row.getCell(3).value = isFirstEntry ? r.cardNumber || '-' : '';
      row.getCell(4).value = isFirstEntry ? formatPurposeAndNotes(r, false) : '';
      row.getCell(5).value = display.location;
      row.getCell(6).value = nominal;
      row.getCell(7).value = saldoAwal;
      row.getCell(8).value = balAfter;
      row.getCell(9).value = isFirstEntry ? r.driver || '-' : '';
      row.getCell(10).value = r.user || '-';
      row.getCell(11).value = isFirstEntry ? r.portal || '-' : '';
      row.getCell(12).value = r.cardNumber || '-';

      for (let c = 1; c <= 11; c++) {
        const cell = row.getCell(c);
        cell.border = THIN_BORDER;
        cell.fill = rowFill;
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: COLORS.textDark } };
        if (c === 1 || c === 3 || c === 11) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (c >= 6 && c <= 8) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: c === 2 || c === 4 || c === 5 };
        }
      }

      row.getCell(1).numFmt = 'dd/mm/yyyy';
      row.getCell(3).numFmt = '@';
      row.getCell(6).numFmt = '"Rp "#,##0';
      row.getCell(7).numFmt = '"Rp "#,##0';
      row.getCell(8).numFmt = '"Rp "#,##0';
    });
  }

  // Baris Footer TOTAL
  const elecTotalTopUp = sortedElec.reduce((s, r) => s + (Number(r.topUp) || 0), 0);
  const elecTotalRowNum = elecDataEnd + 1;
  const elecTotalRow = wsElec.getRow(elecTotalRowNum);
  elecTotalRow.height = 24;
  wsElec.mergeCells(`A${elecTotalRowNum}:E${elecTotalRowNum}`);
  elecTotalRow.getCell(1).value = 'TOTAL';
  elecTotalRow.getCell(7).value = '';
  elecTotalRow.getCell(6).value = {
    formula: `=SUM(F${elecDataStart}:F${elecDataEnd})`,
    result: elecTotalNominal,
  };
  for (let c = 8; c <= 11; c++) elecTotalRow.getCell(c).value = '';
  for (let c = 1; c <= 11; c++) {
    const cell = elecTotalRow.getCell(c);
    cell.fill = solidFill(COLORS.lightBlueBg);
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.accentBlueText } };
    cell.alignment = { vertical: 'middle', horizontal: 'right' };
  }
  elecTotalRow.getCell(6).numFmt = '"Rp "#,##0';

  wsElec.autoFilter = `A8:K${elecDataEnd}`;
  setupPrintA4Landscape(wsElec, '1:8');

  // Mini-tabel Bawah: "Rekonsiliasi per Kartu Elektronik" (=SUMIF)
  const elecSumTitleRowNum = elecTotalRowNum + 2;
  wsElec.mergeCells(`A${elecSumTitleRowNum}:H${elecSumTitleRowNum}`);
  const elecSumTitle = wsElec.getCell(`A${elecSumTitleRowNum}`);
  elecSumTitle.value = 'REKONSILIASI PER KARTU ELEKTRONIK';
  elecSumTitle.fill = solidFill(COLORS.emerald);
  elecSumTitle.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.white } };
  elecSumTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  wsElec.getRow(elecSumTitleRowNum).height = 22;

  const elecSumHeaderRowNum = elecSumTitleRowNum + 1;
  const eSumHdr = wsElec.getRow(elecSumHeaderRowNum);
  eSumHdr.height = 24;
  [
    'NO',
    'NO. KARTU ELEKTRONIK',
    'KENDARAAN',
    'JML TRANSAKSI',
    'SALDO AWAL (Rp)',
    'TOTAL NOMINAL (Rp)',
    'TOTAL TOP-UP (Rp)',
    'SALDO AKHIR TERBARU (Rp)',
  ].forEach((label, idx) => {
    const cell = eSumHdr.getCell(idx + 1);
    cell.value = label;
    cell.fill = solidFill(COLORS.navy);
    cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: COLORS.white } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });

  const elecSumStart = elecSumHeaderRowNum + 1;
  const elecSumEnd = elecCardEntries.length > 0 ? elecSumStart + elecCardEntries.length - 1 : elecSumStart;

  if (elecCardEntries.length === 0) {
    const row = wsElec.getRow(elecSumStart);
    row.height = 20;
    row.getCell(1).value = '-';
    row.getCell(2).value = '-';
    row.getCell(3).value = 'Belum ada data kartu elektronik';
    for (let c = 4; c <= 8; c++) row.getCell(c).value = 0;
    for (let c = 1; c <= 8; c++) {
      const cell = row.getCell(c);
      cell.fill = solidFill(COLORS.zebraBg);
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: COLORS.textMuted } };
      cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'left' : c >= 4 ? 'right' : 'center' };
    }
    for (let c = 5; c <= 8; c++) row.getCell(c).numFmt = '"Rp "#,##0';
  } else {
    elecCardEntries.forEach(([cardNo, stats], idx) => {
      const rowNum = elecSumStart + idx;
      const row = wsElec.getRow(rowNum);
      row.height = 20;
      const fill = solidFill(idx % 2 === 1 ? COLORS.zebraBg : COLORS.white);

      row.getCell(1).value = idx + 1;
      row.getCell(2).value = cardNo;
      row.getCell(3).value = stats.vehicle;
      row.getCell(4).value = {
        formula: `=COUNTIF($C$${elecDataStart}:$C$${elecDataEnd},B${rowNum})`,
        result: stats.count,
      };
      row.getCell(5).value = stats.initialBalance;
      row.getCell(6).value = {
        // Pemakaian (F) semua baris gerbang kartu ini via kolom bantu L;
        // SUMIF kolom C/G lama menjumlah Saldo Awal gerbang pertama saja.
        formula: `=SUMIF($L$${elecDataStart}:$L$${elecDataEnd},B${rowNum},$F$${elecDataStart}:$F$${elecDataEnd})`,
        result: stats.nominal,
      };
      row.getCell(7).value = stats.topUp;
      row.getCell(8).value = stats.lastBalance;

      for (let c = 1; c <= 8; c++) {
        const cell = row.getCell(c);
        cell.fill = fill;
        cell.border = THIN_BORDER;
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: COLORS.textDark } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: c >= 4 ? 'right' : c === 3 ? 'left' : 'center',
        };
      }
      row.getCell(2).numFmt = '@';
      row.getCell(4).numFmt = '#,##0';
      for (let c = 5; c <= 8; c++) row.getCell(c).numFmt = '"Rp "#,##0';
    });
  }

  const elecSumTotalRowNum = elecSumEnd + 1;
  const eSumTot = wsElec.getRow(elecSumTotalRowNum);
  eSumTot.height = 22;
  wsElec.mergeCells(`A${elecSumTotalRowNum}:C${elecSumTotalRowNum}`);
  eSumTot.getCell(1).value = 'TOTAL REKONSILIASI';
  eSumTot.getCell(4).value = {
    formula: `=SUM(D${elecSumStart}:D${elecSumEnd})`,
    result: sortedElec.length,
  };
  eSumTot.getCell(5).value = {
    formula: `=SUM(E${elecSumStart}:E${elecSumEnd})`,
    result: elecCardEntries.reduce((s, [, v]) => s + v.initialBalance, 0),
  };
  eSumTot.getCell(6).value = {
    formula: `=SUM(F${elecSumStart}:F${elecSumEnd})`,
    result: elecTotalNominal,
  };
  eSumTot.getCell(7).value = {
    formula: `=SUM(G${elecSumStart}:G${elecSumEnd})`,
    result: elecTotalTopUp,
  };
  eSumTot.getCell(8).value = {
    formula: `=SUM(H${elecSumStart}:H${elecSumEnd})`,
    result: elecCardEntries.reduce((s, [, v]) => s + v.lastBalance, 0),
  };
  for (let c = 1; c <= 8; c++) {
    const cell = eSumTot.getCell(c);
    cell.fill = solidFill(COLORS.lightBlueBg);
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: COLORS.accentBlueText } };
    cell.alignment = { vertical: 'middle', horizontal: 'right' };
  }
  eSumTot.getCell(4).numFmt = '#,##0';
  for (let c = 5; c <= 8; c++) eSumTot.getCell(c).numFmt = '"Rp "#,##0';

  applySignatureFooter(wsElec, elecSumTotalRowNum);

  if (onlyTab === 'Elektronik') {
    wb.removeWorksheet(wsRfid.id);
  }

  // Generate buffer and trigger download
  const fileToken = sanitizeFileSegment(periodFileToken || periodLabel);
  const fileName = `Rekap_Pemakaian_Kendaraan_MHKN_${fileToken}.xlsx`;
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return fileName;
}
