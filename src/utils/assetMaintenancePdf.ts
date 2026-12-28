import { jsPDF } from 'jspdf';
import type {
  AssetMaintenanceRecord,
  AssetRecord,
  AssetTransferRecord,
} from '../types/erp';
import { formatIdr } from './erpLogic';
import { MAYAPADA_LOGO_ASPECT, MAYAPADA_NAVY_RGB, withMayapadaLogo } from './pdfBrandLogo';

const MAYAPADA_BLUE_RGB: [number, number, number] = [0, 119, 182]; // #0077B6
const MAYAPADA_BLUE_SOFT_RGB: [number, number, number] = [235, 245, 255]; // #EBF5FF
const MAYAPADA_BLUE_RING_RGB: [number, number, number] = [219, 234, 254]; // #DBEAFE
const EMERALD_RGB: [number, number, number] = [5, 150, 105]; // #059669
const EMERALD_RING_RGB: [number, number, number] = [209, 250, 229]; // #D1FAE5
const EMERALD_DARK_RGB: [number, number, number] = [4, 120, 87]; // #047857
const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_700: [number, number, number] = [51, 65, 85];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_300: [number, number, number] = [203, 213, 225];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];

const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN_X = 12;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 273mm

function formatDdMmYyyy(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return iso || '-';
}

function formatPrintTimestamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function sanitizePdfText(raw?: string): string {
  return String(raw ?? '')
    .replace(/\u2192/g, '->')
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function cleanTransferNotes(notes?: string): string {
  const raw = sanitizePdfText(notes);
  if (!raw) return '';
  // Trim verbose Form Serah Terima internal markers so timeline card stays crisp & readable
  const parts = raw
    .split('·')
    .map((p) => p.trim())
    .filter(
      (p) =>
        p &&
        !p.startsWith('Snapshot:') &&
        !p.startsWith('TTD ') &&
        !p.startsWith('Bukti dokumentasi:') &&
        !p.startsWith('Tanggal tanda tangan:'),
    );
  return parts.join(' | ');
}

interface TimelineEvent {
  kind: 'maintenance' | 'transfer';
  dateIso: string;
  dateLabel: string;
  title: string;
  badgeText: string;
  rightMeta: string;
  primaryLine: string;
  detailLine: string;
  sortKey: number;
}

function parseSortTime(iso?: string): number {
  const clean = (iso || '').slice(0, 10);
  const t = clean ? Date.parse(`${clean}T00:00:00`) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

function buildTimelineEvents(
  maintList: AssetMaintenanceRecord[],
  transferList: AssetTransferRecord[],
): TimelineEvent[] {
  const items: TimelineEvent[] = [];

  for (const m of maintList) {
    const costLabel = formatIdr(m.cost || 0);
    const statusLabel = m.status || 'Selesai';
    items.push({
      kind: 'maintenance',
      dateIso: m.maintenanceDate || '',
      dateLabel: formatDdMmYyyy(m.maintenanceDate),
      title: sanitizePdfText(m.maintenanceType) || 'Pemeliharaan Aset',
      badgeText: statusLabel === 'Proses' ? 'Selesai' : sanitizePdfText(statusLabel),
      rightMeta: costLabel,
      primaryLine: `Vendor: ${sanitizePdfText(m.vendor) || '-'}`,
      detailLine: sanitizePdfText(m.notes) ? `Catatan: ${sanitizePdfText(m.notes)}` : '',
      sortKey: parseSortTime(m.maintenanceDate),
    });
  }

  for (const t of transferList) {
    const fromText = `${sanitizePdfText(t.fromLocation) || '-'}${t.fromDepartment ? ` (${sanitizePdfText(t.fromDepartment)})` : ''}`;
    const toText = `${sanitizePdfText(t.toLocation) || '-'}${t.toDepartment ? ` (${sanitizePdfText(t.toDepartment)})` : ''}`;
    const noteSummary = cleanTransferNotes(t.notes);
    items.push({
      kind: 'transfer',
      dateIso: t.transferDate || '',
      dateLabel: formatDdMmYyyy(t.transferDate),
      title: 'Perpindahan / Mutasi Aset',
      badgeText: 'Mutasi',
      rightMeta: t.transferredBy ? `Oleh: ${sanitizePdfText(t.transferredBy)}` : '',
      primaryLine: `${fromText}  ->  ${toText}`,
      detailLine: noteSummary ? `Keterangan: ${noteSummary}` : '',
      sortKey: parseSortTime(t.transferDate),
    });
  }

  return items.sort((a, b) => {
    if (b.sortKey !== a.sortKey) return b.sortKey - a.sortKey;
    return a.kind === b.kind ? 0 : a.kind === 'maintenance' ? -1 : 1;
  });
}

function drawLetterhead(
  doc: jsPDF,
  opts: {
    logoDataUrl: string | null;
    assetCode: string;
    printDateLabel: string;
    isContinuation?: boolean;
  },
): void {
  const { logoDataUrl, assetCode, printDateLabel, isContinuation = false } = opts;

  // Clean white header band
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, PAGE_W, 27, 'F');

  // Top-left logo + hospital identity
  let textStartX = MARGIN_X;
  if (logoDataUrl) {
    const logoH = 11.2;
    const logoW = logoH * MAYAPADA_LOGO_ASPECT;
    try {
      doc.addImage(logoDataUrl, 'PNG', MARGIN_X, 7.6, logoW, logoH, undefined, 'FAST');
      textStartX = MARGIN_X + logoW + 4.5;
    } catch {
      textStartX = MARGIN_X;
    }
  }

  if (textStartX > MARGIN_X) {
    doc.setDrawColor(...SLATE_300);
    doc.setLineWidth(0.35);
    doc.line(textStartX - 2.3, 8.2, textStartX - 2.3, 18.4);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.2);
  doc.setTextColor(...MAYAPADA_NAVY_RGB);
  doc.text('Mayapada Hospital Kuningan', textStartX, 12.1);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(...SLATE_500);
  doc.text('General Affairs  |  Manajemen Aset Non-Medis', textStartX, 16.5);

  // Top-right document title & metadata
  const rightEdge = PAGE_W - MARGIN_X;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(...MAYAPADA_NAVY_RGB);
  doc.text(
    isContinuation ? 'RIWAYAT PEMELIHARAAN ASET (LANJUTAN)' : 'RIWAYAT PEMELIHARAAN ASET',
    rightEdge,
    12.3,
    { align: 'right' },
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(...SLATE_500);
  doc.text(`Kode Aset: ${assetCode}   |   Tanggal Cetak: ${printDateLabel}`, rightEdge, 16.7, {
    align: 'right',
  });

  // Mayapada Blue dual accent line
  doc.setFillColor(...MAYAPADA_NAVY_RGB);
  doc.rect(MARGIN_X, 21.8, CONTENT_W, 1.5, 'F');
  doc.setFillColor(...MAYAPADA_BLUE_RGB);
  doc.rect(MARGIN_X, 23.3, CONTENT_W, 0.55, 'F');
}

function drawCardFrame(
  doc: jsPDF,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    title: string;
    rightLabel?: string;
    headerH?: number;
  },
): void {
  const { x, y, w, h, title, rightLabel, headerH = 9.2 } = opts;

  // White rounded card body
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...SLATE_300);
  doc.setLineWidth(0.32);
  doc.roundedRect(x, y, w, h, 2.2, 2.2, 'FD');

  // Top Mayapada Navy header bar (squared bottom seam inside rounded top)
  doc.setFillColor(...MAYAPADA_NAVY_RGB);
  doc.roundedRect(x, y, w, headerH, 2.2, 2.2, 'F');
  doc.rect(x, y + headerH - 2.6, w, 2.6, 'F');

  // Subtle Mayapada blue strip directly under card header
  doc.setFillColor(...MAYAPADA_BLUE_RGB);
  doc.rect(x, y + headerH, w, 0.6, 'F');

  // Header text
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(255, 255, 255);
  doc.text(title, x + 4.2, y + 6.0);

  if (rightLabel) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(219, 234, 254);
    doc.text(rightLabel, x + w - 4.2, y + 5.9, { align: 'right' });
  }
}

function measureEventHeight(
  doc: jsPDF,
  ev: TimelineEvent,
  textMaxW: number,
): { boxH: number; primaryLines: string[]; detailLines: string[] } {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  const primaryLines = doc.splitTextToSize(ev.primaryLine || '-', textMaxW) as string[];
  doc.setFontSize(6.8);
  const detailLines = ev.detailLine
    ? (doc.splitTextToSize(ev.detailLine, textMaxW) as string[])
    : [];

  const cappedDetail = detailLines.slice(0, 3);
  if (detailLines.length > 3 && cappedDetail.length > 0) {
    const last = cappedDetail[cappedDetail.length - 1];
    cappedDetail[cappedDetail.length - 1] = last.length > 3 ? `${last.slice(0, -3)}...` : '...';
  }

  const headerH = 5.4;
  const primaryH = primaryLines.length * 3.1;
  const detailH = cappedDetail.length > 0 ? cappedDetail.length * 2.95 + 0.8 : 0;
  const boxH = Math.max(13.5, 2.8 + headerH + primaryH + detailH + 2.4);

  return { boxH, primaryLines, detailLines: cappedDetail };
}

function drawTimelineEntries(
  doc: jsPDF,
  events: TimelineEvent[],
  startIndex: number,
  bounds: { x: number; y: number; w: number; h: number },
): number {
  const padX = 4.2;
  const padTop = 4.4;
  const padBottom = 4.2;
  const dateColW = 22.0;
  const railX = bounds.x + padX + dateColW + 5.0;
  const boxX = railX + 5.2;
  const boxW = bounds.x + bounds.w - padX - boxX;
  const textMaxW = boxW - 6.8;
  const bottomLimit = bounds.y + bounds.h - padBottom;
  const eventGap = 3.2;

  // Measure which events fit in this card
  const pageItems: Array<{
    ev: TimelineEvent;
    y: number;
    boxH: number;
    dotY: number;
    primaryLines: string[];
    detailLines: string[];
  }> = [];

  let cursorY = bounds.y + padTop;
  let idx = startIndex;

  while (idx < events.length) {
    const ev = events[idx];
    const measured = measureEventHeight(doc, ev, textMaxW);
    if (pageItems.length > 0 && cursorY + measured.boxH > bottomLimit) {
      break;
    }
    pageItems.push({
      ev,
      y: cursorY,
      boxH: measured.boxH,
      dotY: cursorY + Math.min(7.2, measured.boxH / 2),
      primaryLines: measured.primaryLines,
      detailLines: measured.detailLines,
    });
    cursorY += measured.boxH + eventGap;
    idx += 1;
  }

  // Empty state
  if (pageItems.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.2);
    doc.setTextColor(...SLATE_500);
    doc.text(
      'Belum ada catatan riwayat pemeliharaan maupun perpindahan aset.',
      bounds.x + bounds.w / 2,
      bounds.y + bounds.h / 2,
      { align: 'center' },
    );
    return events.length;
  }

  // Continuous vertical timeline rail behind dots
  const firstDotY = pageItems[0].dotY;
  const lastDotY = pageItems[pageItems.length - 1].dotY;
  if (pageItems.length > 1) {
    doc.setDrawColor(...MAYAPADA_BLUE_RING_RGB);
    doc.setLineWidth(1.0);
    doc.line(railX, firstDotY, railX, lastDotY);
    doc.setDrawColor(147, 197, 253);
    doc.setLineWidth(0.4);
    doc.line(railX, firstDotY, railX, lastDotY);
  } else {
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.45);
    doc.line(railX, firstDotY - 4, railX, firstDotY + 8);
  }

  // Draw each timeline entry
  for (const item of pageItems) {
    const { ev, y, boxH, dotY, primaryLines, detailLines } = item;
    const isMaint = ev.kind === 'maintenance';
    const accentRgb = isMaint ? MAYAPADA_BLUE_RGB : EMERALD_RGB;
    const ringRgb = isMaint ? MAYAPADA_BLUE_RING_RGB : EMERALD_RING_RGB;

    // Horizontal tick connecting rail to event box
    doc.setDrawColor(...ringRgb);
    doc.setLineWidth(0.45);
    doc.line(railX + 1.8, dotY, boxX, dotY);

    // Date marker column (left of rail)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...MAYAPADA_NAVY_RGB);
    doc.text(ev.dateLabel, railX - 4.4, dotY + 0.7, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.5);
    doc.setTextColor(...accentRgb);
    doc.text(isMaint ? 'PEMELIHARAAN' : 'PERPINDAHAN', railX - 4.4, dotY + 3.5, {
      align: 'right',
    });

    // Timeline node dot (white halo + soft ring + crisp solid core)
    doc.setFillColor(255, 255, 255);
    doc.circle(railX, dotY, 2.5, 'F');
    doc.setFillColor(...ringRgb);
    doc.circle(railX, dotY, 2.05, 'F');
    doc.setFillColor(...accentRgb);
    doc.circle(railX, dotY, 1.12, 'F');

    // Detail card
    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.28);
    doc.roundedRect(boxX, y, boxW, boxH, 1.5, 1.5, 'FD');

    // Left accent stripe
    doc.setFillColor(...accentRgb);
    doc.rect(boxX, y + 0.9, 1.15, boxH - 1.8, 'F');

    const innerX = boxX + 3.4;
    const innerRight = boxX + boxW - 3.2;

    // Badge (compact pill on top-right)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    const badgeW = Math.max(12, doc.getTextWidth(ev.badgeText) + 4.4);
    const badgeX = innerRight - badgeW;
    const badgeY = y + 2.3;
    doc.setFillColor(...(isMaint ? EMERALD_RING_RGB : MAYAPADA_BLUE_SOFT_RGB));
    doc.roundedRect(badgeX, badgeY, badgeW, 4.0, 1.0, 1.0, 'F');
    doc.setTextColor(...(isMaint ? EMERALD_DARK_RGB : MAYAPADA_BLUE_RGB));
    doc.text(ev.badgeText, badgeX + badgeW / 2, badgeY + 2.85, { align: 'center' });

    // Optional rightMeta (cost or transferredBy)
    let titleMaxW = innerRight - badgeW - 2.5 - innerX;
    if (ev.rightMeta) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.1);
      const metaW = doc.getTextWidth(ev.rightMeta);
      doc.setTextColor(...MAYAPADA_NAVY_RGB);
      doc.text(ev.rightMeta, badgeX - 2.6, y + 5.1, { align: 'right' });
      titleMaxW = Math.max(24, badgeX - 2.6 - metaW - 3.0 - innerX);
    }

    // Event title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...SLATE_900);
    const titleLines = doc.splitTextToSize(ev.title, titleMaxW) as string[];
    doc.text(titleLines[0] || ev.title, innerX, y + 5.1);

    // Subtle divider under event header
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.2);
    doc.line(innerX, y + 7.1, innerRight, y + 7.1);

    // Primary detail line
    let textY = y + 10.2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...SLATE_700);
    for (const line of primaryLines) {
      doc.text(line, innerX, textY);
      textY += 3.1;
    }

    // Secondary notes line
    if (detailLines.length > 0) {
      textY += 0.4;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(...SLATE_500);
      for (const line of detailLines) {
        doc.text(line, innerX, textY);
        textY += 2.95;
      }
    }
  }

  return idx;
}

export interface ExportAssetMaintenancePdfInput {
  assetCode: string;
  asset?: AssetRecord;
  maintenanceList: AssetMaintenanceRecord[];
  transferList: AssetTransferRecord[];
  generatedBy?: string;
  mode?: 'download' | 'view';
}

export function exportAssetMaintenancePdf({
  assetCode,
  asset,
  maintenanceList,
  transferList,
  generatedBy,
  mode = 'download',
}: ExportAssetMaintenancePdfInput): void {
  withMayapadaLogo((logoDataUrl) => {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const now = new Date();
    const printDateShort = formatDdMmYyyy(now.toISOString());
    const printTimestamp = formatPrintTimestamp(now);
    const events = buildTimelineEvents(maintenanceList, transferList);
    const totalMaintenanceCost = maintenanceList.reduce(
      (sum, item) => sum + (Number(item.cost) || 0),
      0,
    );

    const jenisAset = asset
      ? sanitizePdfText((asset.description || '').replace('Jenis Aset: ', '').split(' | ')[0]) || '-'
      : '-';

    // Strictly 13 vertical detail rows from Nama Aset to PIC
    const detailRows: Array<[string, string]> = [
      ['Nama Aset', sanitizePdfText(asset?.name) || assetCode],
      ['Kode Aset', sanitizePdfText(asset?.assetCode) || assetCode],
      ['Merk', sanitizePdfText(asset?.categoryName) || '-'],
      ['Tipe', sanitizePdfText(asset?.assetType) || '-'],
      ['Spesifikasi', sanitizePdfText(asset?.specification) || '-'],
      ['Harga Beli', asset?.purchaseValue ? formatIdr(asset.purchaseValue) : '-'],
      ['Supplier', sanitizePdfText(asset?.supplier) || '-'],
      ['Jenis Aset', jenisAset],
      ['Kondisi', sanitizePdfText(asset?.condition) || '-'],
      ['Lantai', sanitizePdfText(asset?.locationName) || '-'],
      ['Unit Ruang', sanitizePdfText(asset?.departmentName) || '-'],
      ['Lokasi', sanitizePdfText(asset?.locationNote) || '-'],
      ['PIC', sanitizePdfText(asset?.responsiblePerson) || '-'],
    ];

    // Page 1 layout metrics
    const contentTop = 28.5;
    const contentBottom = 191.5;
    const totalContentH = contentBottom - contentTop; // 163mm
    const colGap = 7.0;
    const leftW = 113.0;
    const rightX = MARGIN_X + leftW + colGap;
    const rightW = CONTENT_W - leftW - colGap; // 153mm
    const summaryH = 16.5;
    const summaryGap = 4.0;
    const leftCardH = totalContentH - summaryH - summaryGap; // 142.5mm
    const cardHeaderH = 9.2;

    // Header Page 1
    drawLetterhead(doc, {
      logoDataUrl,
      assetCode,
      printDateLabel: printDateShort,
    });

    // Left Card: Detail Informasi Aset (13 baris vertikal)
    drawCardFrame(doc, {
      x: MARGIN_X,
      y: contentTop,
      w: leftW,
      h: leftCardH,
      title: 'DETAIL INFORMASI ASET',
      rightLabel: '13 Atribut',
      headerH: cardHeaderH,
    });

    const tableBodyTop = contentTop + cardHeaderH + 0.6;
    const tableBodyH = leftCardH - cardHeaderH - 1.6;
    const labelColW = 33.0;
    const valueColW = leftW - labelColW - 6.0;

    // Measure text heights cleanly, fallback to slightly tighter font if unusually long
    let rowFontSize = 7.4;
    let lineH = 3.35;
    let measuredRows = detailRows.map(([label, val]) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(rowFontSize);
      const lines = doc.splitTextToSize(val, valueColW) as string[];
      const minH = Math.max(8.2, lines.length * lineH + 3.4);
      return { label, lines, minH };
    });

    let sumMinH = measuredRows.reduce((s, r) => s + r.minH, 0);
    if (sumMinH > tableBodyH) {
      rowFontSize = 6.7;
      lineH = 2.95;
      measuredRows = detailRows.map(([label, val]) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(rowFontSize);
        const lines = doc.splitTextToSize(val, valueColW) as string[];
        const capped = lines.slice(0, 3);
        const minH = Math.max(7.2, capped.length * lineH + 2.8);
        return { label, lines: capped, minH };
      });
      sumMinH = measuredRows.reduce((s, r) => s + r.minH, 0);
    }

    const extraPerRow = sumMinH < tableBodyH ? (tableBodyH - sumMinH) / detailRows.length : 0;
    let rowY = tableBodyTop;

    measuredRows.forEach((row, idx) => {
      const rowH = row.minH + Math.min(extraPerRow, 3.2);
      const isAlt = idx % 2 === 1;
      const isLast = idx === measuredRows.length - 1;

      if (isAlt) {
        doc.setFillColor(...SLATE_50);
        doc.rect(MARGIN_X + 0.4, rowY, leftW - 0.8, rowH, 'F');
      }

      // Label column vertical subtle divider
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.2);
      doc.line(MARGIN_X + labelColW, rowY, MARGIN_X + labelColW, rowY + rowH);

      if (!isLast) {
        doc.line(MARGIN_X + 0.4, rowY + rowH, MARGIN_X + leftW - 0.4, rowY + rowH);
      }

      // Vertical centering for label & wrapped value
      const textBlockH = (row.lines.length - 1) * lineH;
      const valStartY = rowY + rowH / 2 - textBlockH / 2 + 0.9;
      const labelY = rowY + rowH / 2 + 0.9;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(rowFontSize - 0.2);
      doc.setTextColor(...SLATE_700);
      doc.text(row.label, MARGIN_X + 3.6, labelY);

      doc.setFont('helvetica', idx === 0 || idx === 1 ? 'bold' : 'normal');
      doc.setFontSize(rowFontSize);
      doc.setTextColor(...(idx === 1 ? MAYAPADA_NAVY_RGB : SLATE_900));
      row.lines.forEach((line, li) => {
        doc.text(line, MARGIN_X + labelColW + 3.0, valStartY + li * lineH);
      });

      rowY += rowH;
    });

    // Left Summary Strip (flush bottom with right timeline card)
    const sumY = contentTop + leftCardH + summaryGap;
    doc.setFillColor(...MAYAPADA_BLUE_SOFT_RGB);
    doc.setDrawColor(...MAYAPADA_BLUE_RING_RGB);
    doc.setLineWidth(0.32);
    doc.roundedRect(MARGIN_X, sumY, leftW, summaryH, 2.0, 2.0, 'FD');

    doc.setFillColor(...MAYAPADA_BLUE_RGB);
    doc.rect(MARGIN_X, sumY + 1.8, 1.3, summaryH - 3.6, 'F');

    const metricW = (leftW - 4) / 3;
    const metrics: Array<[string, string]> = [
      ['TOTAL PEMELIHARAAN', `${maintenanceList.length} Kali`],
      ['TOTAL PERPINDAHAN', `${transferList.length} Kali`],
      ['TOTAL BIAYA', formatIdr(totalMaintenanceCost)],
    ];

    metrics.forEach(([mLabel, mValue], i) => {
      const mx = MARGIN_X + 3.2 + i * metricW;
      if (i > 0) {
        doc.setDrawColor(...MAYAPADA_BLUE_RING_RGB);
        doc.setLineWidth(0.25);
        doc.line(mx - 1.8, sumY + 3.4, mx - 1.8, sumY + summaryH - 3.4);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.7);
      doc.setTextColor(...SLATE_500);
      doc.text(mLabel, mx + 1.0, sumY + 6.4);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(...MAYAPADA_NAVY_RGB);
      doc.text(mValue, mx + 1.0, sumY + 12.2);
    });

    // Right Card: Timeline Riwayat Pemeliharaan & Perpindahan
    drawCardFrame(doc, {
      x: rightX,
      y: contentTop,
      w: rightW,
      h: totalContentH,
      title: 'RIWAYAT PEMELIHARAAN',
      rightLabel: `${events.length} Peristiwa`,
      headerH: cardHeaderH,
    });

    let nextIdx = drawTimelineEntries(doc, events, 0, {
      x: rightX,
      y: contentTop + cardHeaderH + 0.6,
      w: rightW,
      h: totalContentH - cardHeaderH - 0.6,
    });

    // Overflow pages for long timelines
    while (nextIdx < events.length) {
      doc.addPage('a4', 'landscape');
      drawLetterhead(doc, {
        logoDataUrl,
        assetCode,
        printDateLabel: printDateShort,
        isContinuation: true,
      });

      // Compact asset reference strip on continuation page
      doc.setFillColor(...MAYAPADA_BLUE_SOFT_RGB);
      doc.setDrawColor(...MAYAPADA_BLUE_RING_RGB);
      doc.setLineWidth(0.28);
      doc.roundedRect(MARGIN_X, 27.6, CONTENT_W, 8.0, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(...MAYAPADA_NAVY_RGB);
      const refText = `Aset: ${sanitizePdfText(asset?.name) || assetCode}   |   Kode: ${assetCode}   |   Lokasi: ${sanitizePdfText(asset?.locationName) || '-'}${asset?.departmentName ? ` / ${sanitizePdfText(asset.departmentName)}` : ''}   |   PIC: ${sanitizePdfText(asset?.responsiblePerson) || '-'}`;
      doc.text(refText, MARGIN_X + 4.0, 32.7);

      const contCardY = 39.0;
      const contCardH = contentBottom - contCardY;
      drawCardFrame(doc, {
        x: MARGIN_X,
        y: contCardY,
        w: CONTENT_W,
        h: contCardH,
        title: 'RIWAYAT PEMELIHARAAN (LANJUTAN)',
        rightLabel: `Peristiwa ${nextIdx + 1} - ${events.length} dari ${events.length}`,
        headerH: cardHeaderH,
      });

      nextIdx = drawTimelineEntries(doc, events, nextIdx, {
        x: MARGIN_X,
        y: contCardY + cardHeaderH + 0.6,
        w: CONTENT_W,
        h: contCardH - cardHeaderH - 0.6,
      });
    }

    // Stamp consistent print-ready footer across all pages
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p += 1) {
      doc.setPage(p);
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.3);
      doc.line(MARGIN_X, 195.8, PAGE_W - MARGIN_X, 195.8);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.9);
      doc.setTextColor(...SLATE_500);
      doc.text(
        'Mayapada Hospital Kuningan  |  Dokumen Riwayat Pemeliharaan Aset Non-Medis',
        MARGIN_X,
        200.4,
      );

      doc.text(
        `Dicetak oleh: ${sanitizePdfText(generatedBy) || 'Petugas GA'}  |  ${printTimestamp}`,
        PAGE_W / 2,
        200.4,
        { align: 'center' },
      );

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...MAYAPADA_NAVY_RGB);
      doc.text(`Halaman ${p} dari ${totalPages}`, PAGE_W - MARGIN_X, 200.4, {
        align: 'right',
      });
    }

    const safeCode = assetCode.replace(/[^a-zA-Z0-9_-]+/g, '-');
    if (mode === 'view') { window.open(doc.output('bloburl'), '_blank'); } else { doc.save(`Riwayat-Pemeliharaan-Aset-${safeCode}.pdf`); }
  });
}
