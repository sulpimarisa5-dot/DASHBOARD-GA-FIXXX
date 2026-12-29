import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import type {
  AssetMaintenanceRecord,
  AssetRecord,
  AssetTransferRecord,
  MortuaryDocumentationPhoto,
} from '../types/erp';
import { formatIdr } from './erpLogic';
import { loadLocalCollection } from './localErpStore';
import { MAYAPADA_LOGO_ASPECT, MAYAPADA_NAVY_RGB, withMayapadaLogo } from './pdfBrandLogo';

const MAYAPADA_BLUE_RGB: [number, number, number] = [0, 119, 182]; // #0077B6
const MAYAPADA_BLUE_SOFT_RGB: [number, number, number] = [235, 245, 255]; // #EBF5FF
const MAYAPADA_BLUE_RING_RGB: [number, number, number] = [219, 234, 254]; // #DBEAFE
const EMERALD_RGB: [number, number, number] = [5, 150, 105]; // #059669
const EMERALD_RING_RGB: [number, number, number] = [209, 250, 229]; // #D1FAE5
const EMERALD_DARK_RGB: [number, number, number] = [4, 120, 87]; // #047857
const ROSE_RGB: [number, number, number] = [190, 18, 60];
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

function detectImageFormat(dataUrl: string): 'JPEG' | 'PNG' | 'WEBP' {
  const header = dataUrl.slice(0, 40).toLowerCase();
  if (header.includes('image/png')) return 'PNG';
  if (header.includes('image/webp')) return 'WEBP';
  return 'JPEG';
}

function decodeBase64DataUrl(dataUrl: string): Uint8Array | null {
  try {
    const clean = dataUrl.trim();
    const commaIdx = clean.indexOf(',');
    const b64 = commaIdx >= 0 ? clean.slice(commaIdx + 1) : clean;
    if (!b64) return null;
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function resolveTransferPhotos(t: AssetTransferRecord): MortuaryDocumentationPhoto[] {
  if (Array.isArray(t.photos) && t.photos.length > 0) {
    return t.photos.filter((p) => Boolean(p?.dataUrl));
  }
  const match = (t.notes || '').match(/Snapshot:\s*([^ ·]+)/);
  if (!match?.[1]) return [];
  try {
    const snaps = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
    const snap = snaps.find((x) => x.id === match[1]);
    if (!snap?.photos) return [];
    const parsed = JSON.parse(snap.photos) as MortuaryDocumentationPhoto[];
    return Array.isArray(parsed) ? parsed.filter((p) => Boolean(p?.dataUrl)) : [];
  } catch {
    return [];
  }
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
  photos: MortuaryDocumentationPhoto[];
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
    const photos = Array.isArray(m.photos) ? m.photos.filter((p) => Boolean(p?.dataUrl)) : [];
    items.push({
      kind: 'maintenance',
      dateIso: m.maintenanceDate || '',
      dateLabel: formatDdMmYyyy(m.maintenanceDate),
      title: sanitizePdfText(m.maintenanceType) || 'Pemeliharaan Aset',
      badgeText: statusLabel === 'Proses' ? 'Selesai' : sanitizePdfText(statusLabel),
      rightMeta: costLabel,
      primaryLine: `Vendor: ${sanitizePdfText(m.vendor) || '-'}`,
      detailLine: sanitizePdfText(m.notes) ? `Catatan: ${sanitizePdfText(m.notes)}` : '',
      photos,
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
      photos: resolveTransferPhotos(t),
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
    titleOverride?: string;
    isContinuation?: boolean;
  },
): void {
  const { logoDataUrl, assetCode, printDateLabel, titleOverride, isContinuation = false } = opts;

  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, PAGE_W, 27, 'F');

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

  const rightEdge = PAGE_W - MARGIN_X;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.2);
  doc.setTextColor(...MAYAPADA_NAVY_RGB);
  doc.text(
    titleOverride ||
      (isContinuation ? 'RIWAYAT PEMELIHARAAN ASET (LANJUTAN)' : 'RIWAYAT PEMELIHARAAN ASET'),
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
    headerRgb?: [number, number, number];
  },
): void {
  const {
    x,
    y,
    w,
    h,
    title,
    rightLabel,
    headerH = 9.2,
    headerRgb = MAYAPADA_NAVY_RGB,
  } = opts;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...SLATE_300);
  doc.setLineWidth(0.32);
  doc.roundedRect(x, y, w, h, 2.2, 2.2, 'FD');

  doc.setFillColor(...headerRgb);
  doc.roundedRect(x, y, w, headerH, 2.2, 2.2, 'F');
  doc.rect(x, y + headerH - 2.6, w, 2.6, 'F');

  doc.setFillColor(...MAYAPADA_BLUE_RGB);
  doc.rect(x, y + headerH, w, 0.6, 'F');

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

function getPhotoStripMetrics(photoCount: number): {
  stripW: number;
  maxSlots: number;
  thumbW: number;
  thumbH: number;
  gap: number;
} {
  if (photoCount <= 0) {
    return { stripW: 0, maxSlots: 0, thumbW: 0, thumbH: 0, gap: 0 };
  }
  const maxSlots = Math.min(2, photoCount);
  const thumbW = 19.0;
  const thumbH = 16.0;
  const gap = 1.6;
  const stripW = maxSlots * thumbW + (maxSlots - 1) * gap + 2.6;
  return { stripW, maxSlots, thumbW, thumbH, gap };
}

function measureEventHeight(
  doc: jsPDF,
  ev: TimelineEvent,
  boxW: number,
): {
  boxH: number;
  primaryLines: string[];
  detailLines: string[];
  stripW: number;
  maxSlots: number;
  thumbW: number;
  thumbH: number;
  gap: number;
} {
  const { stripW, maxSlots, thumbW, thumbH, gap } = getPhotoStripMetrics(ev.photos.length);
  const textMaxW = Math.max(30, boxW - 6.8 - (stripW > 0 ? stripW + 2.0 : 0));

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.0);
  const primaryLines = doc.splitTextToSize(ev.primaryLine || '-', textMaxW) as string[];
  doc.setFontSize(6.6);
  const detailLines = ev.detailLine
    ? (doc.splitTextToSize(ev.detailLine, textMaxW) as string[])
    : [];

  const cappedDetail = detailLines.slice(0, 3);
  if (detailLines.length > 3 && cappedDetail.length > 0) {
    const last = cappedDetail[cappedDetail.length - 1];
    cappedDetail[cappedDetail.length - 1] = last.length > 3 ? `${last.slice(0, -3)}...` : '...';
  }

  const headerH = 5.4;
  const primaryH = primaryLines.length * 3.05;
  const detailH = cappedDetail.length > 0 ? cappedDetail.length * 2.85 + 0.8 : 0;
  const textBlockH = 2.8 + headerH + primaryH + detailH + 2.4;
  const photoBlockH = stripW > 0 ? thumbH + 7.2 : 0;
  const boxH = Math.max(13.5, textBlockH, photoBlockH);

  return { boxH, primaryLines, detailLines: cappedDetail, stripW, maxSlots, thumbW, thumbH, gap };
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
  const bottomLimit = bounds.y + bounds.h - padBottom;
  const eventGap = 3.2;

  const pageItems: Array<{
    ev: TimelineEvent;
    y: number;
    boxH: number;
    dotY: number;
    primaryLines: string[];
    detailLines: string[];
    stripW: number;
    maxSlots: number;
    thumbW: number;
    thumbH: number;
    gap: number;
  }> = [];

  let cursorY = bounds.y + padTop;
  let idx = startIndex;

  while (idx < events.length) {
    const ev = events[idx];
    const measured = measureEventHeight(doc, ev, boxW);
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
      stripW: measured.stripW,
      maxSlots: measured.maxSlots,
      thumbW: measured.thumbW,
      thumbH: measured.thumbH,
      gap: measured.gap,
    });
    cursorY += measured.boxH + eventGap;
    idx += 1;
  }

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

  for (const item of pageItems) {
    const { ev, y, boxH, dotY, primaryLines, detailLines, stripW, maxSlots, thumbW, thumbH, gap } =
      item;
    const isMaint = ev.kind === 'maintenance';
    const accentRgb = isMaint ? MAYAPADA_BLUE_RGB : EMERALD_RGB;
    const ringRgb = isMaint ? MAYAPADA_BLUE_RING_RGB : EMERALD_RING_RGB;

    doc.setDrawColor(...ringRgb);
    doc.setLineWidth(0.45);
    doc.line(railX + 1.8, dotY, boxX, dotY);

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

    doc.setFillColor(255, 255, 255);
    doc.circle(railX, dotY, 2.5, 'F');
    doc.setFillColor(...ringRgb);
    doc.circle(railX, dotY, 2.05, 'F');
    doc.setFillColor(...accentRgb);
    doc.circle(railX, dotY, 1.12, 'F');

    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.28);
    doc.roundedRect(boxX, y, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFillColor(...accentRgb);
    doc.rect(boxX, y + 0.9, 1.15, boxH - 1.8, 'F');

    const innerX = boxX + 3.4;
    const textAreaRight = boxX + boxW - 3.2 - (stripW > 0 ? stripW + 2.0 : 0);

    // Side-by-side photo attachment strip on the right inside the event card
    if (stripW > 0) {
      const stripX = boxX + boxW - stripW - 1.6;
      const dividerX = stripX - 1.4;
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.2);
      doc.line(dividerX, y + 2.0, dividerX, y + boxH - 2.0);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.0);
      doc.setTextColor(...SLATE_500);
      doc.text(
        `FOTO (${ev.photos.length})`,
        stripX + stripW / 2,
        y + 3.9,
        { align: 'center' },
      );

      const thumbY = y + 5.1;
      for (let pi = 0; pi < maxSlots; pi += 1) {
        const photo = ev.photos[pi];
        const tx = stripX + 1.3 + pi * (thumbW + gap);
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(...SLATE_300);
        doc.setLineWidth(0.22);
        doc.roundedRect(tx, thumbY, thumbW, thumbH, 1.0, 1.0, 'FD');
        try {
          const fmt = detectImageFormat(photo.dataUrl);
          doc.addImage(photo.dataUrl, fmt, tx + 0.4, thumbY + 0.4, thumbW - 0.8, thumbH - 0.8, undefined, 'FAST');
        } catch {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(4.5);
          doc.setTextColor(...SLATE_500);
          doc.text('Foto', tx + thumbW / 2, thumbY + thumbH / 2 + 0.8, { align: 'center' });
        }

        // Show +N badge on last visible slot if more photos attached
        if (pi === maxSlots - 1 && ev.photos.length > maxSlots) {
          const extra = ev.photos.length - maxSlots;
          doc.setFillColor(15, 23, 42);
          doc.roundedRect(tx + thumbW - 6.8, thumbY + thumbH - 4.0, 6.4, 3.6, 0.8, 0.8, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(4.8);
          doc.setTextColor(255, 255, 255);
          doc.text(`+${extra}`, tx + thumbW - 3.6, thumbY + thumbH - 1.5, { align: 'center' });
        }
      }
    }

    // Badge
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.7);
    const badgeW = Math.max(11, doc.getTextWidth(ev.badgeText) + 4.0);
    const badgeX = textAreaRight - badgeW;
    const badgeY = y + 2.3;
    doc.setFillColor(...(isMaint ? EMERALD_RING_RGB : MAYAPADA_BLUE_SOFT_RGB));
    doc.roundedRect(badgeX, badgeY, badgeW, 3.9, 1.0, 1.0, 'F');
    doc.setTextColor(...(isMaint ? EMERALD_DARK_RGB : MAYAPADA_BLUE_RGB));
    doc.text(ev.badgeText, badgeX + badgeW / 2, badgeY + 2.75, { align: 'center' });

    let titleMaxW = badgeX - 2.2 - innerX;
    if (ev.rightMeta) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      const metaW = doc.getTextWidth(ev.rightMeta);
      doc.setTextColor(...MAYAPADA_NAVY_RGB);
      doc.text(ev.rightMeta, badgeX - 2.2, y + 5.0, { align: 'right' });
      titleMaxW = Math.max(20, badgeX - 2.2 - metaW - 2.6 - innerX);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(...SLATE_900);
    const titleLines = doc.splitTextToSize(ev.title, titleMaxW) as string[];
    doc.text(titleLines[0] || ev.title, innerX, y + 5.0);

    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.2);
    doc.line(innerX, y + 7.0, textAreaRight, y + 7.0);

    let textY = y + 10.0;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.0);
    doc.setTextColor(...SLATE_700);
    for (const line of primaryLines) {
      doc.text(line, innerX, textY);
      textY += 3.05;
    }

    if (detailLines.length > 0) {
      textY += 0.35;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(...SLATE_500);
      for (const line of detailLines) {
        doc.text(line, innerX, textY);
        textY += 2.85;
      }
    }
  }

  return idx;
}

function drawDisposalSummaryPage(
  doc: jsPDF,
  asset: AssetRecord,
  logoDataUrl: string | null,
  printDateShort: string,
): void {
  const disp = ((asset as unknown as { disposalData?: Record<string, string> }).disposalData || {}) as Record<string, string>;
  doc.addPage('a4', 'landscape');
  drawLetterhead(doc, {
    logoDataUrl,
    assetCode: asset.assetCode,
    printDateLabel: printDateShort,
    titleOverride: 'BERITA ACARA PEMUSNAHAN ASET',
  });

  drawCardFrame(doc, {
    x: MARGIN_X,
    y: 29.0,
    w: CONTENT_W,
    h: 158.0,
    title: `IDENTITAS PEMUSNAHAN — ${sanitizePdfText(asset.assetCode)} (${sanitizePdfText(asset.name)})`,
    rightLabel: sanitizePdfText(disp.nomorBeritaAcara) ? `No. BA: ${sanitizePdfText(disp.nomorBeritaAcara)}` : 'Draft Pemusnahan',
    headerRgb: ROSE_RGB,
  });

  const rows: Array<[string, string]> = [
    ['Keterangan', sanitizePdfText(disp.keterangan) || '-'],
    ['Tanggal Pemeriksaan', disp.tanggalPemeriksaan ? formatDdMmYyyy(disp.tanggalPemeriksaan) : '-'],
    ['Tanggal Pemusnahan', disp.tanggalPemusnahan ? formatDdMmYyyy(disp.tanggalPemusnahan) : '-'],
    ['Unit Pemilik Aset', sanitizePdfText(disp.unitPemilik || disp.ownerUnit || asset.departmentName) || '-'],
    ['Lokasi Aset', sanitizePdfText(disp.lokasi || disp.assetLocation || asset.locationName) || '-'],
    ['Penanggung Jawab', sanitizePdfText(disp.penanggungJawab || disp.responsiblePerson || asset.responsiblePerson) || '-'],
    ['Alasan Pemusnahan', sanitizePdfText(disp.alasan || disp.reason) || '-'],
    ['Nomor Berita Acara', sanitizePdfText(disp.nomorBeritaAcara || disp.reportNumber) || '-'],
    [
      'Lampiran PDF Berita Acara',
      disp.beritaAcaraPdf || disp.reportPdfDataUrl
        ? 'Terlampir pada halaman berikutnya (isi draft PDF berita acara yang diunggah).'
        : 'Tidak ada file PDF terlampir.',
    ],
  ];

  let ry = 41.5;
  rows.forEach(([label, val], idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(...SLATE_50);
      doc.rect(MARGIN_X + 2, ry - 4.2, CONTENT_W - 4, 8.6, 'F');
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    doc.setTextColor(...SLATE_700);
    doc.text(label, MARGIN_X + 6, ry + 1.0);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...SLATE_900);
    doc.text(val, MARGIN_X + 68, ry + 1.0);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X + 2, ry + 4.4, MARGIN_X + CONTENT_W - 2, ry + 4.4);
    ry += 8.8;
  });

  // Side-by-side signatures for Pemusnahan
  const sigY = 128.0;
  const sigBoxW = 100.0;
  const sigBoxH = 48.0;
  const leftSigX = MARGIN_X + 24;
  const rightSigX = PAGE_W - MARGIN_X - 24 - sigBoxW;

  const drawSigBox = (x: number, title: string, name: string, sigUrl?: string) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...SLATE_300);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, sigY, sigBoxW, sigBoxH, 2.0, 2.0, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(...MAYAPADA_NAVY_RGB);
    doc.text(title, x + sigBoxW / 2, sigY + 7.5, { align: 'center' });

    if (sigUrl) {
      try {
        doc.addImage(sigUrl, detectImageFormat(sigUrl), x + 18, sigY + 11, sigBoxW - 36, 24, undefined, 'FAST');
      } catch {
        // ignore invalid signature image
      }
    }

    doc.setDrawColor(...SLATE_300);
    doc.line(x + 12, sigY + 37.5, x + sigBoxW - 12, sigY + 37.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    doc.setTextColor(...SLATE_900);
    doc.text(sanitizePdfText(name) || '-', x + sigBoxW / 2, sigY + 43.2, { align: 'center' });
  };

  drawSigBox(leftSigX, 'Yang Menyerahkan', disp.senderSignName || '', disp.senderSignature);
  drawSigBox(rightSigX, 'Yang Menerima', disp.receiverSignName || '', disp.receiverSignature);
}

async function mergeWithAttachedPdfs(
  baseBytes: ArrayBuffer,
  attachmentDataUrls: string[],
): Promise<Blob> {
  const validAttachments = attachmentDataUrls.filter((u) => typeof u === 'string' && u.trim().length > 20);
  if (validAttachments.length === 0) {
    return new Blob([baseBytes], { type: 'application/pdf' });
  }
  try {
    const mergedDoc = await PDFDocument.load(baseBytes);
    for (const dataUrl of validAttachments) {
      const pdfBytes = decodeBase64DataUrl(dataUrl);
      if (!pdfBytes || pdfBytes.length < 10) continue;
      try {
        const attached = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        const pages = await mergedDoc.copyPages(attached, attached.getPageIndices());
        for (const page of pages) {
          mergedDoc.addPage(page);
        }
      } catch {
        // Skip unreadable attachment gracefully
      }
    }
    const mergedBytes = await mergedDoc.save();
    return new Blob([mergedBytes.slice().buffer], { type: 'application/pdf' });
  } catch {
    return new Blob([baseBytes], { type: 'application/pdf' });
  }
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export interface ExportAssetMaintenancePdfInput {
  assetCode: string;
  asset?: AssetRecord;
  maintenanceList: AssetMaintenanceRecord[];
  transferList: AssetTransferRecord[];
  generatedBy?: string;
  mode?: 'download' | 'view';
  onPreviewPdf?: (blobUrl: string, fileName: string) => void;
}

export function exportAssetMaintenancePdf({
  assetCode,
  asset,
  maintenanceList,
  transferList,
  generatedBy,
  mode = 'download',
  onPreviewPdf,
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

    const contentTop = 28.5;
    const contentBottom = 191.5;
    const totalContentH = contentBottom - contentTop; // 163mm
    const colGap = 7.0;
    const leftW = 104.0;
    const rightX = MARGIN_X + leftW + colGap;
    const rightW = CONTENT_W - leftW - colGap; // 162mm — extra room for side-by-side photos
    const summaryH = 16.5;
    const summaryGap = 4.0;
    const leftCardH = totalContentH - summaryH - summaryGap;
    const cardHeaderH = 9.2;

    drawLetterhead(doc, {
      logoDataUrl,
      assetCode,
      printDateLabel: printDateShort,
    });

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
    const labelColW = 30.5;
    const valueColW = leftW - labelColW - 5.5;

    let rowFontSize = 7.2;
    let lineH = 3.25;
    let measuredRows = detailRows.map(([label, val]) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(rowFontSize);
      const lines = doc.splitTextToSize(val, valueColW) as string[];
      const minH = Math.max(8.2, lines.length * lineH + 3.4);
      return { label, lines, minH };
    });

    let sumMinH = measuredRows.reduce((s, r) => s + r.minH, 0);
    if (sumMinH > tableBodyH) {
      rowFontSize = 6.6;
      lineH = 2.9;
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

      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.2);
      doc.line(MARGIN_X + labelColW, rowY, MARGIN_X + labelColW, rowY + rowH);
      if (!isLast) {
        doc.line(MARGIN_X + 0.4, rowY + rowH, MARGIN_X + leftW - 0.4, rowY + rowH);
      }

      const textBlockH = (row.lines.length - 1) * lineH;
      const valStartY = rowY + rowH / 2 - textBlockH / 2 + 0.9;
      const labelY = rowY + rowH / 2 + 0.9;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(rowFontSize - 0.2);
      doc.setTextColor(...SLATE_700);
      doc.text(row.label, MARGIN_X + 3.2, labelY);

      doc.setFont('helvetica', idx === 0 || idx === 1 ? 'bold' : 'normal');
      doc.setFontSize(rowFontSize);
      doc.setTextColor(...(idx === 1 ? MAYAPADA_NAVY_RGB : SLATE_900));
      row.lines.forEach((line, li) => {
        doc.text(line, MARGIN_X + labelColW + 2.8, valStartY + li * lineH);
      });

      rowY += rowH;
    });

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
      const mx = MARGIN_X + 3.0 + i * metricW;
      if (i > 0) {
        doc.setDrawColor(...MAYAPADA_BLUE_RING_RGB);
        doc.setLineWidth(0.25);
        doc.line(mx - 1.6, sumY + 3.4, mx - 1.6, sumY + summaryH - 3.4);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.4);
      doc.setTextColor(...SLATE_500);
      doc.text(mLabel, mx + 0.8, sumY + 6.4);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.3);
      doc.setTextColor(...MAYAPADA_NAVY_RGB);
      doc.text(mValue, mx + 0.8, sumY + 12.2);
    });

    drawCardFrame(doc, {
      x: rightX,
      y: contentTop,
      w: rightW,
      h: totalContentH,
      title: 'RIWAYAT PEMELIHARAAN & MUTASI',
      rightLabel: `${events.length} Peristiwa`,
      headerH: cardHeaderH,
    });

    let nextIdx = drawTimelineEntries(doc, events, 0, {
      x: rightX,
      y: contentTop + cardHeaderH + 0.6,
      w: rightW,
      h: totalContentH - cardHeaderH - 0.6,
    });

    while (nextIdx < events.length) {
      doc.addPage('a4', 'landscape');
      drawLetterhead(doc, {
        logoDataUrl,
        assetCode,
        printDateLabel: printDateShort,
        isContinuation: true,
      });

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
        title: 'RIWAYAT PEMELIHARAAN & MUTASI (LANJUTAN)',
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

    // Add Pemusnahan summary & signature page if asset has disposalData
    const disp = (asset as unknown as { disposalData?: Record<string, string> } | undefined)?.disposalData;
    const attachedBeritaAcaraUrls: string[] = [];
    if (asset && disp && Object.keys(disp).length > 0) {
      drawDisposalSummaryPage(doc, asset, logoDataUrl, printDateShort);
      if (disp.beritaAcaraPdf) attachedBeritaAcaraUrls.push(disp.beritaAcaraPdf);
      if (disp.reportPdfDataUrl && disp.reportPdfDataUrl !== disp.beritaAcaraPdf) {
        attachedBeritaAcaraUrls.push(disp.reportPdfDataUrl);
      }
    }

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
    const fileName = `Riwayat-Pemeliharaan-Aset-${safeCode}.pdf`;
    const baseBytes = doc.output('arraybuffer');

    void mergeWithAttachedPdfs(baseBytes, attachedBeritaAcaraUrls).then((finalBlob) => {
      if (mode === 'view' && onPreviewPdf) {
        const blobUrl = URL.createObjectURL(finalBlob);
        onPreviewPdf(blobUrl, fileName);
      } else {
        triggerBlobDownload(finalBlob, fileName);
      }
    });
  });
}
