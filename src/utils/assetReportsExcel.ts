import ExcelJS from 'exceljs';
import type { AssetRecord, AssetTransferRecord } from '../types/erp';
import { loadMayapadaLogoDataUrl, MAYAPADA_LOGO_ASPECT } from './pdfBrandLogo';

export interface AssetAuditLiteRecord {
  id?: string;
  assetCode: string;
  tanggal: string;
  hasil: 'Sesuai' | 'Tidak Sesuai';
  ditemukanDiRuang?: string;
  lantai?: string;
  unit?: string;
  ruang?: string;
  kondisi?: string;
  keterangan?: string;
  auditor?: string;
  approverName?: string;
  approverSignature?: string;
}

export interface CorporateExcelColumn {
  header: string;
  key: string;
  minWidth: number;
  maxWidth: number;
  align?: 'left' | 'center' | 'right';
  isCurrency?: boolean;
  isInteger?: boolean;
  isStatus?: boolean;
  isAuditResult?: boolean;
}

export interface CorporateExcelGroupHeader {
  title: string;
  startCol: number; // 1-based inclusive
  endCol: number; // 1-based inclusive
  fillArgb: string;
}

const NAVY_HEX = 'FF0A366C';
const NAVY_MID_HEX = 'FF124A8F';
const GREEN_HEX = 'FF00A859';
const GREEN_DARK_HEX = 'FF047857';
const GREEN_SOFT_HEX = 'FFECFDF5';
const ROSE_DARK_HEX = 'FFBE123C';
const ROSE_SOFT_HEX = 'FFFFF1F2';
const AMBER_DARK_HEX = 'FFB45309';
const AMBER_SOFT_HEX = 'FFFFFBEB';
const SLATE_900_HEX = 'FF0F172A';
const SLATE_700_HEX = 'FF334155';
const SLATE_500_HEX = 'FF64748B';
const SLATE_200_HEX = 'FFE2E8F0';
const SLATE_100_HEX = 'FFF1F5F9';
const SLATE_50_HEX = 'FFF8FAFC';
const TOTAL_BG_HEX = 'FFEFF6FF';
const WHITE_HEX = 'FFFFFFFF';
const GROUP_DISPOSAL_HEX = 'FF7F1D1D';
const GROUP_MUTASI_HEX = 'FF0E7490';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: SLATE_200_HEX } },
  left: { style: 'thin', color: { argb: SLATE_200_HEX } },
  bottom: { style: 'thin', color: { argb: SLATE_200_HEX } },
  right: { style: 'thin', color: { argb: SLATE_200_HEX } },
};

const HEADER_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF1E4E8C' } },
  left: { style: 'thin', color: { argb: 'FF1E4E8C' } },
  bottom: { style: 'medium', color: { argb: GREEN_HEX } },
  right: { style: 'thin', color: { argb: 'FF1E4E8C' } },
};

const NO_BORDER: Partial<ExcelJS.Borders> = {};
const NO_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'none' };

function fmtDdMmYyyy(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean || '-';
}

// Tanggal/waktu export selalu Asia/Jakarta (WIB), bukan timezone perangkat
// atau UTC, agar tanggal cetak & nama file tidak bergeser pada dini hari WIB.
function jakartaParts(): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  return Object.fromEntries(parts.map((x) => [x.type, x.value]));
}

function jakartaDateStamp(): string {
  const p = jakartaParts();
  return `${p.year}-${p.month}-${p.day}`;
}

function fmtNowTimestamp(): string {
  const p = jakartaParts();
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute} WIB`;
}

function normalizeCode(raw?: string): string {
  return String(raw || '').trim().toUpperCase();
}

function parseNumericMoney(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const digits = String(raw ?? '').replace(/[^\d-]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? n : 0;
}

function extractBase64Payload(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function colLetter(colIdx: number): string {
  let n = colIdx;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function estimateRowHeight(
  rowValues: Array<string | number>,
  colWidths: number[],
  minHeight = 20,
): number {
  let maxLines = 1;
  for (let i = 0; i < rowValues.length; i += 1) {
    const text = String(rowValues[i] ?? '');
    if (!text) continue;
    const widthChars = Math.max(8, (colWidths[i] ?? 14) - 2.5);
    const segments = text.split(/\r?\n/);
    let totalLines = 0;
    for (const seg of segments) {
      totalLines += Math.max(1, Math.ceil(seg.length / widthChars));
    }
    if (totalLines > maxLines) maxLines = totalLines;
  }
  return Math.max(minHeight, Math.min(180, maxLines * 14.5 + 7));
}

function computeAutoFitWidths(
  columns: CorporateExcelColumn[],
  rows: Array<Record<string, string | number>>,
): number[] {
  return columns.map((col) => {
    let maxLen = col.header.length;
    for (const row of rows) {
      const val = row[col.key];
      const text =
        col.isCurrency && typeof val === 'number'
          ? `Rp ${val.toLocaleString('id-ID')}`
          : String(val ?? '');
      for (const line of text.split(/\r?\n/)) {
        // Long narrative columns wrap instead of blowing out sheet width
        const capped = Math.min(line.length, col.maxWidth);
        if (capped > maxLen) maxLen = capped;
      }
    }
    return Math.max(col.minWidth, Math.min(col.maxWidth, Math.ceil(maxLen + 3.5)));
  });
}

function triggerDownload(buffer: ArrayBuffer | Uint8Array, filename: string): void {
  const blob = new Blob([buffer as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export interface BuildCorporateExcelOptions {
  filenameBase: string;
  sheetName: string;
  reportTitle: string;
  periodLabel?: string;
  generatedBy?: string;
  columns: CorporateExcelColumn[];
  rows: Array<Record<string, string | number>>;
  groupHeaders?: CorporateExcelGroupHeader[];
  totalLabel: string;
  totalDetailText?: string;
  currencyTotalKey?: string;
  integerTotalKey?: string;
  // Gambar per baris data (mis. tanda tangan Mengetahui audit), 0-based.
  rowImages?: Array<{ rowIndex: number; colIndex: number; dataUrl: string }>;
}

export async function buildCorporateExcelReport(opts: BuildCorporateExcelOptions): Promise<void> {
  const {
    filenameBase,
    sheetName,
    reportTitle,
    periodLabel,
    generatedBy,
    columns,
    rows,
    groupHeaders,
    totalLabel,
    totalDetailText,
    currencyTotalKey,
    integerTotalKey,
    rowImages,
  } = opts;

  const totalCols = columns.length;
  const lastColLetter = colLetter(totalCols);
  const hasGroups = Boolean(groupHeaders && groupHeaders.length > 0);
  const headerRowNum = hasGroups ? 6 : 5;
  const dataStartRowNum = headerRowNum + 1;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mayapada Hospital Kuningan — GA Operations Center';
  wb.created = new Date();

  const safeSheet = sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Laporan GA';
  const ws = wb.addWorksheet(safeSheet, {
    views: [{ state: 'frozen', ySplit: headerRowNum, showGridLines: true }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: {
        left: 0.28,
        right: 0.28,
        top: 0.35,
        bottom: 0.35,
        header: 0.15,
        footer: 0.15,
      },
      printTitlesRow: hasGroups ? `5:${headerRowNum}` : `${headerRowNum}:${headerRowNum}`,
    },
  });

  // Auto-fit column widths balanced for wrapping
  const colWidths = computeAutoFitWidths(columns, rows);
  ws.columns = colWidths.map((w) => ({ width: w }));

  // Row 1-2: Corporate Navy Banner (#0A366C) with Logo box on left + Green accent line (#00A859)
  const logoColsEnd = Math.min(2, totalCols);
  const titleStartCol = logoColsEnd + 1 <= totalCols ? logoColsEnd + 1 : 1;

  // Fill entire banner navy first
  for (let r = 1; r <= 2; r += 1) {
    for (let c = 1; c <= totalCols; c += 1) {
      const cell = ws.getCell(r, c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY_HEX } };
      if (r === 2) {
        cell.border = { bottom: { style: 'thick', color: { argb: GREEN_HEX } } };
      }
    }
  }
  ws.getRow(1).height = 29;
  ws.getRow(2).height = 23;

  // White logo container box on top-left (cols A..B, rows 1..2)
  if (logoColsEnd < titleStartCol) {
    ws.mergeCells(1, 1, 2, logoColsEnd);
    const logoBox = ws.getCell(1, 1);
    logoBox.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: WHITE_HEX } };
    logoBox.border = {
      top: { style: 'medium', color: { argb: NAVY_HEX } },
      left: { style: 'medium', color: { argb: NAVY_HEX } },
      right: { style: 'medium', color: { argb: NAVY_HEX } },
      bottom: { style: 'thick', color: { argb: GREEN_HEX } },
    };
    logoBox.alignment = { horizontal: 'center', vertical: 'middle' };

    const logoDataUrl = await loadMayapadaLogoDataUrl();
    if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
      try {
        const imgId = wb.addImage({
          base64: extractBase64Payload(logoDataUrl),
          extension: 'png',
        });
        const logoH = 44;
        const logoW = Math.round(logoH * MAYAPADA_LOGO_ASPECT);
        ws.addImage(imgId, {
          tl: { col: 0.14, row: 0.34 },
          ext: { width: logoW, height: logoH },
          editAs: 'oneCell',
        });
      } catch {
        logoBox.value = 'MAYAPADA HOSPITAL';
        logoBox.font = { name: 'Calibri', size: 10, bold: true, color: { argb: NAVY_HEX } };
      }
    } else {
      logoBox.value = 'MAYAPADA HOSPITAL';
      logoBox.font = { name: 'Calibri', size: 10, bold: true, color: { argb: NAVY_HEX } };
    }
  }

  // Banner text
  ws.mergeCells(1, titleStartCol, 1, totalCols);
  const titleCell = ws.getCell(1, titleStartCol);
  titleCell.value = 'MAYAPADA HOSPITAL KUNINGAN — GA OPERATIONS CENTER';
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: WHITE_HEX } };
  titleCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };

  ws.mergeCells(2, titleStartCol, 2, totalCols);
  const subCell = ws.getCell(2, titleStartCol);
  subCell.value = `${reportTitle}  |  https://www.gamhkn.my.id/`;
  subCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFD1FAE5' } };
  subCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };

  // Row 3: Metadata bar
  ws.mergeCells(`A3:${lastColLetter}3`);
  const metaCell = ws.getCell('A3');
  metaCell.value = [
    `Tanggal Cetak: ${fmtNowTimestamp()}`,
    `Periode / Filter: ${periodLabel || 'Semua Data Aktif'}`,
    `Dibuat Oleh: ${generatedBy || 'GA Operations'}`,
    `Jumlah Baris: ${rows.length} data`,
    'Sumber: State Live Firestore (onSnapshot)',
  ].join('   |   ');
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_100_HEX } };
  metaCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: SLATE_700_HEX } };
  metaCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true };
  metaCell.border = { bottom: { style: 'thin', color: { argb: SLATE_200_HEX } } };
  ws.getRow(3).height = 18;

  // Row 4: Spacer
  ws.getRow(4).height = 8;

  // Optional Group Header Row (Row 5)
  if (hasGroups && groupHeaders) {
    ws.getRow(5).height = 22;
    for (const grp of groupHeaders) {
      ws.mergeCells(5, grp.startCol, 5, grp.endCol);
      for (let c = grp.startCol; c <= grp.endCol; c += 1) {
        const cell = ws.getCell(5, c);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grp.fillArgb } };
        cell.border = {
          top: { style: 'thin', color: { argb: WHITE_HEX } },
          left: { style: 'medium', color: { argb: WHITE_HEX } },
          bottom: { style: 'thin', color: { argb: WHITE_HEX } },
          right: { style: 'medium', color: { argb: WHITE_HEX } },
        };
      }
      const gCell = ws.getCell(5, grp.startCol);
      gCell.value = grp.title;
      gCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: WHITE_HEX } };
      gCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    }
  }

  // Table Column Header Row
  const headerRow = ws.getRow(headerRowNum);
  headerRow.height = 28;
  columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY_HEX } };
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: WHITE_HEX } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = HEADER_BORDER;
  });

  // Data Rows
  if (rows.length === 0) {
    const emptyRow = ws.getRow(dataStartRowNum);
    ws.mergeCells(dataStartRowNum, 1, dataStartRowNum, totalCols);
    const ec = emptyRow.getCell(1);
    ec.value = 'Belum ada data tersedia untuk diekspor pada filter/periode ini.';
    ec.font = { name: 'Calibri', size: 10, italic: true, color: { argb: SLATE_500_HEX } };
    ec.alignment = { horizontal: 'center', vertical: 'middle' };
    ec.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_50_HEX } };
    ec.border = THIN_BORDER;
    emptyRow.height = 26;
  } else {
    rows.forEach((rowData, rIdx) => {
      const excelRow = ws.getRow(dataStartRowNum + rIdx);
      const isEven = rIdx % 2 === 1;
      const baseBg = isEven ? SLATE_50_HEX : WHITE_HEX;
      const rawVals = columns.map((c) => rowData[c.key] ?? '-');

      columns.forEach((col, cIdx) => {
        const cell = excelRow.getCell(cIdx + 1);
        const val = rowData[col.key];
        cell.value = val ?? '-';
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: SLATE_900_HEX } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseBg } };
        cell.border = THIN_BORDER;

        const align =
          col.align ?? (col.isCurrency ? 'right' : col.isInteger ? 'center' : 'left');
        cell.alignment = { horizontal: align, vertical: 'middle', wrapText: true };

        if (col.isCurrency) {
          cell.numFmt = '"Rp "#,##0';
          cell.font = { name: 'Calibri', size: 9.5, bold: false, color: { argb: NAVY_HEX } };
        } else if (col.isInteger) {
          cell.numFmt = '#,##0';
        }

        const textUpper = String(val ?? '').trim().toUpperCase();
        if (col.isStatus) {
          if (textUpper === 'AKTIF') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN_SOFT_HEX } };
            cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: GREEN_DARK_HEX } };
          } else if (textUpper === 'DIHAPUSKAN' || textUpper === 'NONAKTIF' || textUpper === 'NON-AKTIF') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ROSE_SOFT_HEX } };
            cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: ROSE_DARK_HEX } };
          } else if (textUpper === 'PEMELIHARAAN') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AMBER_SOFT_HEX } };
            cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: AMBER_DARK_HEX } };
          }
        }
        if (col.isAuditResult) {
          if (textUpper === 'SESUAI') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN_SOFT_HEX } };
            cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: GREEN_DARK_HEX } };
          } else if (textUpper === 'TIDAK SESUAI') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ROSE_SOFT_HEX } };
            cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: ROSE_DARK_HEX } };
          }
        }
      });

      const hasRowImage = (rowImages ?? []).some((img) => img.rowIndex === rIdx);
      excelRow.height = Math.max(
        estimateRowHeight(rawVals, colWidths, 20),
        hasRowImage ? 38 : 0,
      );
    });
    // Tempel gambar tanda tangan pada sel baris/kolom yang ditentukan.
    for (const img of rowImages ?? []) {
      const dataUrl = (img.dataUrl || '').trim();
      if (!/^data:image\/(png|jpeg|jpg);base64,/i.test(dataUrl)) continue;
      try {
        const imgId = wb.addImage({
          base64: extractBase64Payload(dataUrl),
          extension: /data:image\/png/i.test(dataUrl) ? 'png' : 'jpeg',
        });
        ws.addImage(imgId, {
          tl: { col: img.colIndex + 0.08, row: dataStartRowNum + img.rowIndex - 1 + 0.08 },
          ext: { width: 92, height: 34 },
          editAs: 'oneCell',
        });
      } catch {
        // Abaikan gambar tanda tangan yang tidak valid.
      }
    }
  }

  // Automatic TOTAL Row
  const effectiveDataCount = Math.max(1, rows.length);
  const totalRowNum = dataStartRowNum + effectiveDataCount;
  const totalRow = ws.getRow(totalRowNum);
  totalRow.height = 24;

  const currencyColIdx = currencyTotalKey
    ? columns.findIndex((c) => c.key === currencyTotalKey) + 1
    : 0;
  const integerColIdx = integerTotalKey
    ? columns.findIndex((c) => c.key === integerTotalKey) + 1
    : 0;

  for (let c = 1; c <= totalCols; c += 1) {
    const cell = totalRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_BG_HEX } };
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: NAVY_HEX } };
    cell.border = {
      top: { style: 'medium', color: { argb: NAVY_HEX } },
      bottom: { style: 'double', color: { argb: NAVY_HEX } },
      left: { style: 'thin', color: { argb: SLATE_200_HEX } },
      right: { style: 'thin', color: { argb: SLATE_200_HEX } },
    };
    cell.alignment = { vertical: 'middle', wrapText: true };
  }

  // Label in first block before first formula column
  const firstFormulaCol = [currencyColIdx, integerColIdx]
    .filter((n) => n > 0)
    .sort((a, b) => a - b)[0];
  // Tanpa kolom formula (mis. Export Audit Linen), label total membentang
  // penuh sejak awal; menggabung 1-4 lalu 1-totalCols akan error
  // "Cannot merge already merged cells" dan export gagal total.
  const labelEndCol = !firstFormulaCol
    ? totalCols
    : firstFormulaCol > 1
      ? firstFormulaCol - 1
      : Math.min(totalCols, 4);
  if (labelEndCol >= 1) {
    if (labelEndCol > 1) ws.mergeCells(totalRowNum, 1, totalRowNum, labelEndCol);
    const lbl = totalRow.getCell(1);
    lbl.value = totalDetailText ? `${totalLabel} — ${totalDetailText}` : totalLabel;
    lbl.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true };
  }

  if (currencyColIdx > 0) {
    const letter = colLetter(currencyColIdx);
    const cell = totalRow.getCell(currencyColIdx);
    if (rows.length > 0) {
      cell.value = {
        formula: `SUM(${letter}${dataStartRowNum}:${letter}${dataStartRowNum + rows.length - 1})`,
      };
    } else {
      cell.value = 0;
    }
    cell.numFmt = '"Rp "#,##0';
    cell.alignment = { horizontal: 'right', vertical: 'middle' };
  }

  if (integerColIdx > 0) {
    const letter = colLetter(integerColIdx);
    const cell = totalRow.getCell(integerColIdx);
    if (rows.length > 0) {
      cell.value = {
        formula: `SUM(${letter}${dataStartRowNum}:${letter}${dataStartRowNum + rows.length - 1})`,
      };
    } else {
      cell.value = 0;
    }
    cell.numFmt = '#,##0';
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  }

  // Ensure label is still shown prominently if no formula cols exist
  if (!currencyColIdx && !integerColIdx && totalCols > labelEndCol) {
    ws.mergeCells(totalRowNum, 1, totalRowNum, totalCols);
    totalRow.getCell(1).value = totalDetailText ? `${totalLabel} — ${totalDetailText}` : totalLabel;
    totalRow.getCell(1).alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  }

  // Spacer rows before signature block
  let signRow = totalRowNum + 2;
  ws.getRow(totalRowNum + 1).height = 14;

  // Date location line (borderless, no fill, no box)
  const dateRow = ws.getRow(signRow);
  dateRow.height = 18;
  ws.mergeCells(signRow, 1, signRow, totalCols);
  const dateCell = dateRow.getCell(1);
  const todayLong = new Date().toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  dateCell.value = `Jakarta, ${todayLong}`;
  dateCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: SLATE_700_HEX } };
  dateCell.alignment = { horizontal: 'left', vertical: 'middle' };
  dateCell.fill = NO_FILL;
  dateCell.border = NO_BORDER;
  signRow += 1;

  // Helper: split totalCols into 3 balanced spans with NO border, NO fill, NO box
  const span = Math.max(1, Math.floor(totalCols / 3));
  const sigSpans: Array<{ start: number; end: number; title: string; role: string }> = [
    { start: 1, end: span, title: 'PARAF YANG MEMBUAT', role: 'Staff GA' },
    { start: span + 1, end: span * 2, title: 'PARAF MENGETAHUI', role: 'Kanit GA' },
    { start: span * 2 + 1, end: totalCols, title: 'PARAF MENYETUJUI', role: 'KADEPT FMSGA' },
  ];

  // Signature titles row
  const sigTitleRow = ws.getRow(signRow);
  sigTitleRow.height = 20;
  for (let c = 1; c <= totalCols; c += 1) {
    const cell = sigTitleRow.getCell(c);
    cell.fill = NO_FILL;
    cell.border = NO_BORDER;
  }
  for (const s of sigSpans) {
    if (s.end >= s.start) {
      if (s.end > s.start) ws.mergeCells(signRow, s.start, signRow, s.end);
      const cell = sigTitleRow.getCell(s.start);
      cell.value = s.title;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: SLATE_900_HEX } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = NO_FILL;
      cell.border = NO_BORDER;
    }
  }
  signRow += 1;

  // 3 blank rows for wet paraf / signature (NO border, NO fill, NO box)
  for (let i = 0; i < 3; i += 1) {
    const blankRow = ws.getRow(signRow);
    blankRow.height = 24;
    for (let c = 1; c <= totalCols; c += 1) {
      const cell = blankRow.getCell(c);
      cell.fill = NO_FILL;
      cell.border = NO_BORDER;
    }
    signRow += 1;
  }

  // Name placeholder underline row (NO box/border/shading)
  const nameRow = ws.getRow(signRow);
  nameRow.height = 18;
  for (let c = 1; c <= totalCols; c += 1) {
    const cell = nameRow.getCell(c);
    cell.fill = NO_FILL;
    cell.border = NO_BORDER;
  }
  for (const s of sigSpans) {
    if (s.end >= s.start) {
      if (s.end > s.start) ws.mergeCells(signRow, s.start, signRow, s.end);
      const cell = nameRow.getCell(s.start);
      cell.value = '( _________________________ )';
      cell.font = { name: 'Calibri', size: 9.5, color: { argb: SLATE_700_HEX } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = NO_FILL;
      cell.border = NO_BORDER;
    }
  }
  signRow += 1;

  // Role caption row (NO box/border/shading)
  const roleRow = ws.getRow(signRow);
  roleRow.height = 17;
  for (let c = 1; c <= totalCols; c += 1) {
    const cell = roleRow.getCell(c);
    cell.fill = NO_FILL;
    cell.border = NO_BORDER;
  }
  for (const s of sigSpans) {
    if (s.end >= s.start) {
      if (s.end > s.start) ws.mergeCells(signRow, s.start, signRow, s.end);
      const cell = roleRow.getCell(s.start);
      cell.value = s.role;
      cell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: SLATE_500_HEX } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = NO_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Write .xlsx & download
  const buffer = await wb.xlsx.writeBuffer();
  const dateStamp = jakartaDateStamp();
  triggerDownload(buffer, `${filenameBase}-${dateStamp}.xlsx`);
}

function getLatestAuditMap(audits: AssetAuditLiteRecord[]): Map<string, AssetAuditLiteRecord> {
  const map = new Map<string, AssetAuditLiteRecord>();
  const sorted = [...audits].sort((a, b) => (b.tanggal || '').localeCompare(a.tanggal || ''));
  for (const entry of sorted) {
    const key = normalizeCode(entry.assetCode);
    if (key && !map.has(key)) {
      map.set(key, entry);
    }
  }
  return map;
}

function getTransferHistoryForAsset(
  assetCode: string,
  transfers: AssetTransferRecord[],
  resolveTransfer: (t: AssetTransferRecord) => AssetTransferRecord,
): AssetTransferRecord[] {
  const codeKey = normalizeCode(assetCode);
  return transfers.filter((t) => normalizeCode(t.assetCode) === codeKey).map(resolveTransfer);
}

function buildTransferSummaryText(history: AssetTransferRecord[]): string {
  if (history.length === 0) return '-';
  return history
    .map(
      (t) =>
        `${fmtDdMmYyyy(t.transferDate)}: ${t.fromLocation || '-'} (${t.fromDepartment || '-'}) -> ${t.toLocation || '-'} (${t.toDepartment || '-'})`,
    )
    .join('\n');
}

function getDisposalField(asset: AssetRecord, field: string): string {
  const d = (asset as unknown as { disposalData?: Record<string, string> }).disposalData;
  return String(d?.[field] ?? '').trim();
}

// ==================== 1. DAFTAR SELURUH ASET (AKTIF & NONAKTIF) ====================
export async function exportAllAssetsExcel(params: {
  assets: AssetRecord[];
  transfers: AssetTransferRecord[];
  audits: AssetAuditLiteRecord[];
  resolveTransfer?: (t: AssetTransferRecord) => AssetTransferRecord;
  generatedBy?: string;
  periodLabel?: string;
}): Promise<void> {
  const resolveTransfer = params.resolveTransfer ?? ((t) => t);
  const auditMap = getLatestAuditMap(params.audits);
  const activeCount = params.assets.filter((a) => a.status !== 'Dihapuskan').length;
  const nonActiveCount = params.assets.length - activeCount;

  const columns: CorporateExcelColumn[] = [
    { header: 'Kode Aset', key: 'kodeAset', minWidth: 14, maxWidth: 20, align: 'center' },
    { header: 'Nama Aset', key: 'namaAset', minWidth: 18, maxWidth: 30 },
    { header: 'Merk', key: 'merk', minWidth: 12, maxWidth: 20 },
    { header: 'Tipe', key: 'tipe', minWidth: 12, maxWidth: 20 },
    { header: 'Spesifikasi', key: 'spesifikasi', minWidth: 18, maxWidth: 30 },
    { header: 'Supplier', key: 'supplier', minWidth: 14, maxWidth: 22 },
    { header: 'Harga Beli', key: 'hargaBeli', minWidth: 15, maxWidth: 20, isCurrency: true },
    { header: 'Unit', key: 'unit', minWidth: 13, maxWidth: 20 },
    { header: 'Lokasi', key: 'lokasi', minWidth: 16, maxWidth: 26 },
    { header: 'Kondisi', key: 'kondisi', minWidth: 11, maxWidth: 16, align: 'center' },
    { header: 'Status', key: 'status', minWidth: 13, maxWidth: 17, align: 'center', isStatus: true },
    { header: 'PIC', key: 'pic', minWidth: 14, maxWidth: 22 },
    { header: 'Jumlah Mutasi', key: 'jumlahMutasi', minWidth: 11, maxWidth: 14, isInteger: true },
    { header: 'Riwayat Mutasi', key: 'riwayatMutasi', minWidth: 24, maxWidth: 38 },
    { header: 'Keterangan Pemusnahan', key: 'ketPemusnahan', minWidth: 18, maxWidth: 28 },
    { header: 'Tanggal Pemeriksaan', key: 'tglPemeriksaan', minWidth: 14, maxWidth: 18, align: 'center' },
    { header: 'Tanggal Pemusnahan', key: 'tglPemusnahan', minWidth: 14, maxWidth: 18, align: 'center' },
    { header: 'Unit Pemilik Aset', key: 'unitPemilik', minWidth: 15, maxWidth: 22 },
    { header: 'Lokasi Pemusnahan', key: 'lokasiPemusnahan', minWidth: 15, maxWidth: 24 },
    { header: 'Penanggung Jawab Pemusnahan', key: 'pjPemusnahan', minWidth: 17, maxWidth: 25 },
    { header: 'Alasan Pemusnahan', key: 'alasanPemusnahan', minWidth: 18, maxWidth: 28 },
    { header: 'Nomor Berita Acara', key: 'nomorBa', minWidth: 16, maxWidth: 24, align: 'center' },
    { header: 'Hasil Audit', key: 'hasilAudit', minWidth: 14, maxWidth: 18, align: 'center', isAuditResult: true },
  ];

  const groupHeaders: CorporateExcelGroupHeader[] = [
    { title: 'INFORMASI DASAR & STATUS ASET', startCol: 1, endCol: 12, fillArgb: NAVY_MID_HEX },
    { title: 'MUTASI', startCol: 13, endCol: 14, fillArgb: GROUP_MUTASI_HEX },
    {
      title: 'REKAPITULASI PEMUSNAHAN & BERITA ACARA (NON-AKTIF)',
      startCol: 15,
      endCol: 23,
      fillArgb: GROUP_DISPOSAL_HEX,
    },
  ];

  const rows = params.assets.map((a) => {
    const history = getTransferHistoryForAsset(a.assetCode, params.transfers, resolveTransfer);
    const latestAudit = auditMap.get(normalizeCode(a.assetCode));
    const tglPeriksa = getDisposalField(a, 'tanggalPemeriksaan');
    const tglMusnah = getDisposalField(a, 'tanggalPemusnahan');
    return {
      kodeAset: a.assetCode,
      namaAset: a.name || '-',
      merk: a.categoryName || '-',
      tipe: a.assetType || '-',
      spesifikasi: a.specification || a.description || '-',
      supplier: a.supplier || '-',
      hargaBeli: parseNumericMoney(a.purchaseValue),
      unit: a.departmentName || '-',
      lokasi: a.locationNote ? `${a.locationName} — ${a.locationNote}` : a.locationName || '-',
      kondisi: a.condition || '-',
      status: a.status || '-',
      pic: a.responsiblePerson || '-',
      jumlahMutasi: history.length,
      riwayatMutasi: buildTransferSummaryText(history),
      ketPemusnahan: getDisposalField(a, 'keterangan') || '-',
      tglPemeriksaan: tglPeriksa ? fmtDdMmYyyy(tglPeriksa) : '-',
      tglPemusnahan: tglMusnah ? fmtDdMmYyyy(tglMusnah) : '-',
      unitPemilik: getDisposalField(a, 'unitPemilik') || '-',
      lokasiPemusnahan: getDisposalField(a, 'lokasi') || '-',
      pjPemusnahan: getDisposalField(a, 'penanggungJawab') || '-',
      alasanPemusnahan: getDisposalField(a, 'alasan') || '-',
      nomorBa: getDisposalField(a, 'nomorBeritaAcara') || '-',
      hasilAudit: latestAudit?.hasil || 'Belum Diaudit',
    };
  });

  await buildCorporateExcelReport({
    filenameBase: 'Daftar-Seluruh-Aset-GA',
    sheetName: 'Daftar Seluruh Aset',
    reportTitle: 'DAFTAR SELURUH ASET (AKTIF & NONAKTIF)',
    periodLabel: params.periodLabel ?? 'Semua Data Aset (Aktif & Nonaktif)',
    generatedBy: params.generatedBy,
    columns,
    groupHeaders,
    rows,
    totalLabel: 'TOTAL SELURUH ASET',
    totalDetailText: `${params.assets.length} Unit (${activeCount} Aktif · ${nonActiveCount} Non-Aktif)`,
    currencyTotalKey: 'hargaBeli',
    integerTotalKey: 'jumlahMutasi',
  });
}

// ==================== 2. DAFTAR ASET AKTIF ====================
export async function exportActiveAssetsExcel(params: {
  assets: AssetRecord[];
  generatedBy?: string;
  periodLabel?: string;
}): Promise<void> {
  const activeAssets = params.assets.filter((a) => a.status !== 'Dihapuskan');

  const columns: CorporateExcelColumn[] = [
    { header: 'Kode Aset', key: 'kodeAset', minWidth: 14, maxWidth: 20, align: 'center' },
    { header: 'Nama Aset', key: 'namaAset', minWidth: 20, maxWidth: 32 },
    { header: 'Merk', key: 'merk', minWidth: 13, maxWidth: 22 },
    { header: 'Tipe', key: 'tipe', minWidth: 13, maxWidth: 22 },
    { header: 'Spesifikasi', key: 'spesifikasi', minWidth: 20, maxWidth: 34 },
    { header: 'Supplier', key: 'supplier', minWidth: 15, maxWidth: 24 },
    { header: 'Harga Beli', key: 'hargaBeli', minWidth: 16, maxWidth: 22, isCurrency: true },
    { header: 'Unit', key: 'unit', minWidth: 14, maxWidth: 22 },
    { header: 'Lokasi', key: 'lokasi', minWidth: 18, maxWidth: 28 },
    { header: 'Kondisi', key: 'kondisi', minWidth: 12, maxWidth: 16, align: 'center' },
    { header: 'Status', key: 'status', minWidth: 13, maxWidth: 18, align: 'center', isStatus: true },
    { header: 'PIC', key: 'pic', minWidth: 15, maxWidth: 24 },
  ];

  const rows = activeAssets.map((a) => ({
    kodeAset: a.assetCode,
    namaAset: a.name || '-',
    merk: a.categoryName || '-',
    tipe: a.assetType || '-',
    spesifikasi: a.specification || a.description || '-',
    supplier: a.supplier || '-',
    hargaBeli: parseNumericMoney(a.purchaseValue),
    unit: a.departmentName || '-',
    lokasi: a.locationNote ? `${a.locationName} — ${a.locationNote}` : a.locationName || '-',
    kondisi: a.condition || '-',
    status: a.status || '-',
    pic: a.responsiblePerson || '-',
  }));

  await buildCorporateExcelReport({
    filenameBase: 'Daftar-Aset-Aktif-GA',
    sheetName: 'Aset Aktif',
    reportTitle: 'DAFTAR ASET AKTIF — UNIT GA',
    periodLabel: params.periodLabel ?? 'Data Aset Aktif',
    generatedBy: params.generatedBy,
    columns,
    rows,
    totalLabel: 'TOTAL ASET AKTIF',
    totalDetailText: `${activeAssets.length} Unit`,
    currencyTotalKey: 'hargaBeli',
  });
}

// ==================== 3. DAFTAR ASET NON-AKTIF (DIMUSNAHKAN) ====================
export async function exportDisposedAssetsExcel(params: {
  assets: AssetRecord[];
  transfers: AssetTransferRecord[];
  resolveTransfer?: (t: AssetTransferRecord) => AssetTransferRecord;
  generatedBy?: string;
  periodLabel?: string;
}): Promise<void> {
  const resolveTransfer = params.resolveTransfer ?? ((t) => t);
  const disposedAssets = params.assets.filter((a) => a.status === 'Dihapuskan');

  const columns: CorporateExcelColumn[] = [
    { header: 'Kode Aset', key: 'kodeAset', minWidth: 14, maxWidth: 20, align: 'center' },
    { header: 'Nama Aset', key: 'namaAset', minWidth: 18, maxWidth: 30 },
    { header: 'Merk', key: 'merk', minWidth: 12, maxWidth: 20 },
    { header: 'Tipe', key: 'tipe', minWidth: 12, maxWidth: 20 },
    { header: 'Spesifikasi', key: 'spesifikasi', minWidth: 18, maxWidth: 30 },
    { header: 'Supplier', key: 'supplier', minWidth: 14, maxWidth: 22 },
    { header: 'Harga Beli', key: 'hargaBeli', minWidth: 15, maxWidth: 20, isCurrency: true },
    { header: 'Unit', key: 'unit', minWidth: 13, maxWidth: 20 },
    { header: 'Lokasi', key: 'lokasi', minWidth: 16, maxWidth: 26 },
    { header: 'Jumlah Mutasi', key: 'jumlahMutasi', minWidth: 11, maxWidth: 14, isInteger: true },
    { header: 'Keterangan Pemusnahan', key: 'ketPemusnahan', minWidth: 18, maxWidth: 28 },
    { header: 'Tanggal Pemeriksaan', key: 'tglPemeriksaan', minWidth: 14, maxWidth: 18, align: 'center' },
    { header: 'Tanggal Pemusnahan', key: 'tglPemusnahan', minWidth: 14, maxWidth: 18, align: 'center' },
    { header: 'Unit Pemilik Aset', key: 'unitPemilik', minWidth: 15, maxWidth: 22 },
    { header: 'Lokasi Pemusnahan', key: 'lokasiPemusnahan', minWidth: 15, maxWidth: 24 },
    { header: 'Penanggung Jawab Pemusnahan', key: 'pjPemusnahan', minWidth: 17, maxWidth: 25 },
    { header: 'Alasan Pemusnahan', key: 'alasanPemusnahan', minWidth: 18, maxWidth: 28 },
    { header: 'Nomor Berita Acara', key: 'nomorBa', minWidth: 16, maxWidth: 24, align: 'center' },
    { header: 'Status', key: 'status', minWidth: 13, maxWidth: 17, align: 'center', isStatus: true },
  ];

  const rows = disposedAssets.map((a) => {
    const history = getTransferHistoryForAsset(a.assetCode, params.transfers, resolveTransfer);
    const tglPeriksa = getDisposalField(a, 'tanggalPemeriksaan');
    const tglMusnah = getDisposalField(a, 'tanggalPemusnahan');
    return {
      kodeAset: a.assetCode,
      namaAset: a.name || '-',
      merk: a.categoryName || '-',
      tipe: a.assetType || '-',
      spesifikasi: a.specification || a.description || '-',
      supplier: a.supplier || '-',
      hargaBeli: parseNumericMoney(a.purchaseValue),
      unit: a.departmentName || '-',
      lokasi: a.locationNote ? `${a.locationName} — ${a.locationNote}` : a.locationName || '-',
      jumlahMutasi: history.length,
      ketPemusnahan: getDisposalField(a, 'keterangan') || '-',
      tglPemeriksaan: tglPeriksa ? fmtDdMmYyyy(tglPeriksa) : '-',
      tglPemusnahan: tglMusnah ? fmtDdMmYyyy(tglMusnah) : '-',
      unitPemilik: getDisposalField(a, 'unitPemilik') || '-',
      lokasiPemusnahan: getDisposalField(a, 'lokasi') || '-',
      pjPemusnahan: getDisposalField(a, 'penanggungJawab') || '-',
      alasanPemusnahan: getDisposalField(a, 'alasan') || '-',
      nomorBa: getDisposalField(a, 'nomorBeritaAcara') || '-',
      status: a.status || 'Dihapuskan',
    };
  });

  await buildCorporateExcelReport({
    filenameBase: 'Daftar-Aset-Non-Aktif-GA',
    sheetName: 'Aset Non-Aktif',
    reportTitle: 'DAFTAR ASET NON-AKTIF (DIMUSNAHKAN)',
    periodLabel: params.periodLabel ?? 'Data Aset Non-Aktif / Dimusnahkan',
    generatedBy: params.generatedBy,
    columns,
    rows,
    totalLabel: 'TOTAL NON-AKTIF',
    totalDetailText: `${disposedAssets.length} Unit Dimusnahkan`,
    currencyTotalKey: 'hargaBeli',
    integerTotalKey: 'jumlahMutasi',
  });
}

// ==================== 4. RIWAYAT MUTASI ASET ====================
export async function exportAssetTransfersExcel(params: {
  transfers: AssetTransferRecord[];
  resolveTransfer?: (t: AssetTransferRecord) => AssetTransferRecord;
  getSenderParty?: (t: AssetTransferRecord) => string;
  getReceiverParty?: (t: AssetTransferRecord) => string;
  getNotesText?: (t: AssetTransferRecord) => string;
  generatedBy?: string;
  periodLabel?: string;
}): Promise<void> {
  const resolveTransfer = params.resolveTransfer ?? ((t) => t);

  const columns: CorporateExcelColumn[] = [
    { header: 'Kode Inventaris', key: 'kode', minWidth: 15, maxWidth: 22, align: 'center' },
    { header: 'Tanggal Mutasi', key: 'tanggal', minWidth: 14, maxWidth: 18, align: 'center' },
    { header: 'Nama Aset', key: 'namaAset', minWidth: 20, maxWidth: 32 },
    { header: 'Dari Lantai / Ruang', key: 'dariLantai', minWidth: 17, maxWidth: 26 },
    { header: 'Ke Lantai / Ruang', key: 'keLantai', minWidth: 17, maxWidth: 26 },
    { header: 'Dari Unit', key: 'dariUnit', minWidth: 14, maxWidth: 22 },
    { header: 'Ke Unit', key: 'keUnit', minWidth: 14, maxWidth: 22 },
    { header: 'Pihak Penyerah', key: 'penyerah', minWidth: 17, maxWidth: 26 },
    { header: 'Pihak Penerima', key: 'penerima', minWidth: 17, maxWidth: 26 },
    { header: 'Catatan Mutasi & Kondisi', key: 'catatan', minWidth: 24, maxWidth: 40 },
  ];

  const rows = params.transfers.map((raw) => {
    const t = resolveTransfer(raw);
    return {
      kode: t.assetCode || '-',
      tanggal: fmtDdMmYyyy(t.transferDate),
      namaAset: t.assetName || '-',
      dariLantai: t.fromLocation || '-',
      keLantai: t.toLocation || '-',
      dariUnit: t.fromDepartment || '-',
      keUnit: t.toDepartment || '-',
      penyerah: params.getSenderParty ? params.getSenderParty(t) : t.transferredBy || '-',
      penerima: params.getReceiverParty ? params.getReceiverParty(t) : '-',
      catatan: params.getNotesText ? params.getNotesText(t) : t.notes || '-',
    };
  });

  await buildCorporateExcelReport({
    filenameBase: 'Riwayat-Mutasi-Aset-GA',
    sheetName: 'Riwayat Mutasi Aset',
    reportTitle: 'RIWAYAT MUTASI ASET — UNIT GA',
    periodLabel: params.periodLabel ?? 'Semua Riwayat Mutasi',
    generatedBy: params.generatedBy,
    columns,
    rows,
    totalLabel: 'TOTAL MUTASI',
    totalDetailText: `${params.transfers.length} Transaksi`,
  });
}

// ==================== 5. LAPORAN HASIL AUDIT ASET ====================
export interface AssetAuditExcelRowInput {
  assetCode: string;
  namaAset: string;
  merkTipe: string;
  lokasiUnit: string;
  kondisiLabel: string;
  tanggal: string;
  hasil: 'Sesuai' | 'Tidak Sesuai';
  ditemukanDiRuang?: string;
  keterangan?: string;
  approverName?: string;
  approverSignature?: string;
}

export async function exportAssetAuditExcel(params: {
  rows: AssetAuditExcelRowInput[];
  generatedBy?: string;
  periodLabel?: string;
}): Promise<void> {
  const sesuaiCount = params.rows.filter((r) => r.hasil !== 'Tidak Sesuai').length;
  const tidakSesuaiCount = params.rows.length - sesuaiCount;

  const columns: CorporateExcelColumn[] = [
    { header: 'Kode Inventaris', key: 'kode', minWidth: 15, maxWidth: 22, align: 'center' },
    { header: 'Nama Aset', key: 'namaAset', minWidth: 20, maxWidth: 32 },
    { header: 'Merk / Tipe', key: 'merkTipe', minWidth: 16, maxWidth: 26 },
    { header: 'Lokasi / Unit', key: 'lokasiUnit', minWidth: 18, maxWidth: 28 },
    { header: 'Kondisi', key: 'kondisi', minWidth: 12, maxWidth: 16, align: 'center' },
    { header: 'Tanggal Audit', key: 'tanggal', minWidth: 14, maxWidth: 18, align: 'center' },
    { header: 'Hasil Audit', key: 'hasil', minWidth: 14, maxWidth: 18, align: 'center', isAuditResult: true },
    { header: 'Ditemukan Di Ruang', key: 'ditemukan', minWidth: 18, maxWidth: 26 },
    { header: 'Keterangan / Rekomendasi', key: 'keterangan', minWidth: 26, maxWidth: 42 },
    { header: 'Mengetahui', key: 'mengetahui', minWidth: 16, maxWidth: 24 },
    { header: 'Tanda Tangan Mengetahui', key: 'ttdMengetahui', minWidth: 18, maxWidth: 24, align: 'center' },
  ];

  const rows = params.rows.map((r) => ({
    kode: r.assetCode || '-',
    namaAset: r.namaAset || '-',
    merkTipe: r.merkTipe || '-',
    lokasiUnit: r.lokasiUnit || '-',
    kondisi: r.kondisiLabel || '-',
    tanggal: fmtDdMmYyyy(r.tanggal),
    hasil: r.hasil,
    ditemukan: r.hasil === 'Tidak Sesuai' ? r.ditemukanDiRuang || '-' : '-',
    keterangan: r.keterangan || '-',
    mengetahui: r.approverName || '-',
    ttdMengetahui: r.approverSignature ? '' : '-',
  }));

  await buildCorporateExcelReport({
    filenameBase: 'Hasil-Audit-Aset-Non-Medis',
    sheetName: 'Laporan Hasil Audit',
    reportTitle: 'LAPORAN HASIL AUDIT ASET NON MEDIS',
    periodLabel: params.periodLabel ?? 'Semua Data Audit',
    generatedBy: params.generatedBy,
    columns,
    rows,
    rowImages: params.rows
      .map((r, rowIndex) => ({
        rowIndex,
        colIndex: columns.findIndex((c) => c.key === 'ttdMengetahui'),
        dataUrl: r.approverSignature || '',
      }))
      .filter((img) => img.dataUrl),
    totalLabel: 'TOTAL AUDIT',
    totalDetailText: `${params.rows.length} Record (Sesuai: ${sesuaiCount} | Tidak Sesuai: ${tidakSesuaiCount})`,
  });
}
