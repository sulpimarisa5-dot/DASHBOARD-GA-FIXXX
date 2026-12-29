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
const EMERALD_RGB: [number, number, number] = [5, 150, 105];
const EMERALD_RING_RGB: [number, number, number] = [209, 250, 229];
const EMERALD_DARK_RGB: [number, number, number] = [4, 120, 87];
const ROSE_RGB: [number, number, number] = [190, 18, 60];
const ROSE_SOFT_RGB: [number, number, number] = [255, 241, 242];
const ROSE_RING_RGB: [number, number, number] = [254, 205, 211];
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

interface DisposalDocPhoto {
  dataUrl: string;
  caption: string;
  sourceLabel: string;
  dateLabel?: string;
}

interface DisposalTimelineEvent {
  kind: 'disposal' | 'maintenance' | 'transfer';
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
  return raw
    .split('·')
    .map((p) => p.trim())
    .filter(
      (p) =>
        p &&
        !p.startsWith('Snapshot:') &&
        !p.startsWith('TTD ') &&
        !p.startsWith('Bukti dokumentasi:') &&
        !p.startsWith('Tanggal tanda tangan:'),
    )
    .join(' | ');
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

function parseSortTime(iso?: string): number {
  const clean = (iso || '').slice(0, 10);
  const t = clean ? Date.parse(`${clean}T00:00:00`) : NaN;
  return Number.isNaN(t) ? 0 : t;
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

function collectAllPhysicalPhotos(
  asset: AssetRecord | undefined,
  maintList: AssetMaintenanceRecord[],
  transferList: AssetTransferRecord[],
  disposalData: Record<string, string>,
): DisposalDocPhoto[] {
  const out: DisposalDocPhoto[] = [];
  const seen = new Set<string>();
  const push = (dataUrl: string | undefined, caption: string, sourceLabel: string, dateLabel?: string) => {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return;
    const sig = dataUrl.slice(0, 80) + dataUrl.length;
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push({ dataUrl, caption: sanitizePdfText(caption) || 'Dokumentasi Fisik', sourceLabel, dateLabel });
  };

  if (asset) {
    const maybePhotos = (asset as unknown as { photos?: MortuaryDocumentationPhoto[] }).photos;
    if (Array.isArray(maybePhotos)) {
      maybePhotos.forEach((p, i) => {
        push(p?.dataUrl, p?.fileName || `Foto Kondisi Aset ${i + 1}`, 'ASET', formatDdMmYyyy(asset.purchaseDate));
      });
    }
    const maybeSingle = (asset as unknown as { photoDataUrl?: string }).photoDataUrl;
    if (maybeSingle) {
      push(maybeSingle, `Foto Utama ${asset.name}`, 'ASET', formatDdMmYyyy(asset.purchaseDate));
    }
  }

  for (const t of transferList) {
    const photos = resolveTransferPhotos(t);
    photos.forEach((p, i) => {
      push(
        p?.dataUrl,
        p?.fileName || `Bukti Mutasi ke ${t.toLocation || t.toDepartment || '-'} (#${i + 1})`,
        'MUTASI',
        formatDdMmYyyy(t.transferDate),
      );
    });
  }

  for (const m of maintList) {
    const photos = Array.isArray(m.photos) ? m.photos : [];
    photos.forEach((p, i) => {
      push(
        p?.dataUrl,
        p?.fileName || `${m.maintenanceType || 'Pemeliharaan'} (#${i + 1})`,
        'PEMELIHARAAN',
        formatDdMmYyyy(m.maintenanceDate),
      );
    });
  }

  if (disposalData.documentationPhoto) {
    push(
      disposalData.documentationPhoto,
      'Foto Fisik Saat Pemusnahan',
      'PEMUSNAHAN',
      disposalData.tanggalPemusnahan ? formatDdMmYyyy(disposalData.tanggalPemusnahan) : undefined,
    );
  }

  return out;
}

function buildDisposalTimeline(
  asset: AssetRecord | undefined,
  maintList: AssetMaintenanceRecord[],
  transferList: AssetTransferRecord[],
  disposalData: Record<string, string>,
): DisposalTimelineEvent[] {
  const items: DisposalTimelineEvent[] = [];

  const disposalDate =
    disposalData.tanggalPemusnahan ||
    disposalData.tanggalPemeriksaan ||
    new Date().toISOString().slice(0, 10);
  const nomorBa = sanitizePdfText(disposalData.nomorBeritaAcara || disposalData.reportNumber);
  const alasan = sanitizePdfText(disposalData.alasan || disposalData.reason || 'Penghapusan Aset Non-Medis');
  const unitPemilik = sanitizePdfText(
    disposalData.unitPemilik || disposalData.ownerUnit || asset?.departmentName,
  );
  const lokasi = sanitizePdfText(disposalData.lokasi || disposalData.assetLocation || asset?.locationName);
  const pic = sanitizePdfText(
    disposalData.penanggungJawab || disposalData.responsiblePerson || asset?.responsiblePerson,
  );

  items.push({
    kind: 'disposal',
    dateIso: disposalDate,
    dateLabel: formatDdMmYyyy(disposalDate),
    title: 'Pemusnahan & Penghapusan Aset',
    badgeText: 'Tahap Akhir',
    rightMeta: nomorBa ? `No. BA: ${nomorBa}` : 'BAP Tersimpan',
    primaryLine: `Unit: ${unitPemilik || '-'}  |  Lokasi: ${lokasi || '-'}  |  PIC: ${pic || '-'}`,
    detailLine: `Alasan: ${alasan}${disposalData.keterangan ? `  |  Keterangan: ${sanitizePdfText(disposalData.keterangan)}` : ''}`,
    photos: [],
    sortKey: Number.MAX_SAFE_INTEGER,
  });

  for (const m of maintList) {
    const photos = Array.isArray(m.photos) ? m.photos.filter((p) => Boolean(p?.dataUrl)) : [];
    items.push({
      kind: 'maintenance',
      dateIso: m.maintenanceDate || '',
      dateLabel: formatDdMmYyyy(m.maintenanceDate),
      title: sanitizePdfText(m.maintenanceType) || 'Pemeliharaan Aset',
      badgeText: sanitizePdfText(m.status) || 'Selesai',
      rightMeta: formatIdr(m.cost || 0),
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
    return a.kind === b.kind ? 0 : a.kind === 'disposal' ? -1 : b.kind === 'disposal' ? 1 : 0;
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
      (isContinuation ? 'RIWAYAT PEMUSNAHAN ASET (LANJUTAN)' : 'RIWAYAT PEMUSNAHAN ASET'),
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
    accentBarRgb?: [number, number, number];
  },
): void {
  const {
    x,
    y,
    w,
    h,
    title,
    rightLabel,
    headerH = 8.4,
    headerRgb = MAYAPADA_NAVY_RGB,
    accentBarRgb = MAYAPADA_BLUE_RGB,
  } = opts;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...SLATE_300);
  doc.setLineWidth(0.32);
  doc.roundedRect(x, y, w, h, 2.0, 2.0, 'FD');

  doc.setFillColor(...headerRgb);
  doc.roundedRect(x, y, w, headerH, 2.0, 2.0, 'F');
  doc.rect(x, y + headerH - 2.4, w, 2.4, 'F');

  doc.setFillColor(...accentBarRgb);
  doc.rect(x, y + headerH, w, 0.55, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(255, 255, 255);
  doc.text(title, x + 3.8, y + headerH * 0.66);

  if (rightLabel) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(219, 234, 254);
    doc.text(rightLabel, x + w - 3.8, y + headerH * 0.65, { align: 'right' });
  }
}

function drawBapSummaryCard(
  doc: jsPDF,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    asset: AssetRecord | undefined;
    disposalData: Record<string, string>;
  },
): void {
  const { x, y, w, h, asset, disposalData } = opts;
  const headerH = 8.0;
  const nomorBa = sanitizePdfText(disposalData.nomorBeritaAcara || disposalData.reportNumber) || '-';
  const hasPdfAttachment = Boolean(disposalData.beritaAcaraPdf || disposalData.reportPdfDataUrl);

  drawCardFrame(doc, {
    x,
    y,
    w,
    h,
    title: 'RINGKASAN BERITA ACARA PEMUSNAHAN (BAP)',
    rightLabel: nomorBa !== '-' ? `No. BA: ${nomorBa}` : 'Draft BAP',
    headerH,
    headerRgb: MAYAPADA_NAVY_RGB,
    accentBarRgb: ROSE_RGB,
  });

  const bodyX = x + 3.5;
  const bodyY = y + headerH + 2.2;
  const fieldsW = w - 61.0; // leave right side for dual signature boxes
  const halfW = (fieldsW - 3.5) / 2;

  const gridPairs: Array<[[string, string], [string, string]]> = [
    [
      ['Nomor Berita Acara', nomorBa],
      ['Status Draft BA PDF', hasPdfAttachment ? 'Terlampir di halaman akhir' : 'Belum diunggah'],
    ],
    [
      ['Tgl Pemeriksaan', disposalData.tanggalPemeriksaan ? formatDdMmYyyy(disposalData.tanggalPemeriksaan) : '-'],
      ['Tgl Pemusnahan', disposalData.tanggalPemusnahan ? formatDdMmYyyy(disposalData.tanggalPemusnahan) : '-'],
    ],
    [
      ['Unit Pemilik Aset', sanitizePdfText(disposalData.unitPemilik || disposalData.ownerUnit || asset?.departmentName) || '-'],
      ['Lokasi Aset', sanitizePdfText(disposalData.lokasi || disposalData.assetLocation || asset?.locationName) || '-'],
    ],
    [
      ['Penanggung Jawab', sanitizePdfText(disposalData.penanggungJawab || disposalData.responsiblePerson || asset?.responsiblePerson) || '-'],
      ['Alasan Pemusnahan', sanitizePdfText(disposalData.alasan || disposalData.reason) || '-'],
    ],
  ];

  let ry = bodyY;
  const cellH = 8.4;
  for (const [left, right] of gridPairs) {
    [left, right].forEach(([lbl, val], ci) => {
      const cx = bodyX + ci * (halfW + 3.5);
      doc.setFillColor(...SLATE_50);
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.2);
      doc.roundedRect(cx, ry, halfW, cellH - 1.1, 1.0, 1.0, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.3);
      doc.setTextColor(...SLATE_500);
      doc.text(lbl.toUpperCase(), cx + 2.0, ry + 2.7);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(...(lbl === 'Status Draft BA PDF' && hasPdfAttachment ? EMERALD_DARK_RGB : SLATE_900));
      const trimmed = (doc.splitTextToSize(val, halfW - 4.0) as string[])[0] || val;
      doc.text(trimmed, cx + 2.0, ry + 5.9);
    });
    ry += cellH;
  }

  // Keterangan spanning full left fields width
  const noteVal = sanitizePdfText(disposalData.keterangan) || 'Tidak ada catatan tambahan.';
  doc.setFillColor(...ROSE_SOFT_RGB);
  doc.setDrawColor(...ROSE_RING_RGB);
  doc.setLineWidth(0.22);
  doc.roundedRect(bodyX, ry, fieldsW, 8.2, 1.0, 1.0, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.3);
  doc.setTextColor(...ROSE_RGB);
  doc.text('KETERANGAN PEMUSNAHAN', bodyX + 2.0, ry + 2.7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(...SLATE_900);
  const noteTrimmed = (doc.splitTextToSize(noteVal, fieldsW - 4.0) as string[])[0] || noteVal;
  doc.text(noteTrimmed, bodyX + 2.0, ry + 6.0);

  // Dual digital signature panel on the right side of BAP card
  const sigAreaX = bodyX + fieldsW + 3.0;
  const sigAreaW = w - (sigAreaX - x) - 3.2;
  const sigH = (h - headerH - 7.4) / 2;

  const drawMiniSig = (sy: number, title: string, name: string, sigUrl?: string) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...SLATE_300);
    doc.setLineWidth(0.22);
    doc.roundedRect(sigAreaX, sy, sigAreaW, sigH, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.2);
    doc.setTextColor(...MAYAPADA_NAVY_RGB);
    doc.text(title.toUpperCase(), sigAreaX + sigAreaW / 2, sy + 3.0, { align: 'center' });

    if (sigUrl && sigUrl.startsWith('data:image/')) {
      try {
        doc.addImage(
          sigUrl,
          detectImageFormat(sigUrl),
          sigAreaX + 6.0,
          sy + 3.6,
          sigAreaW - 12.0,
          Math.max(6.0, sigH - 8.6),
          undefined,
          'FAST',
        );
      } catch {
        // ignore invalid signature image
      }
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(5.0);
      doc.setTextColor(...SLATE_300);
      doc.text('Belum bertanda tangan', sigAreaX + sigAreaW / 2, sy + sigH * 0.54, { align: 'center' });
    }

    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.18);
    doc.line(sigAreaX + 3.0, sy + sigH - 3.6, sigAreaX + sigAreaW - 3.0, sy + sigH - 3.6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.6);
    doc.setTextColor(...SLATE_900);
    doc.text(
      (doc.splitTextToSize(sanitizePdfText(name) || '-', sigAreaW - 4.0) as string[])[0] || '-',
      sigAreaX + sigAreaW / 2,
      sy + sigH - 1.2,
      { align: 'center' },
    );
  };

  drawMiniSig(bodyY, 'Yang Menyerahkan', disposalData.senderSignName || '', disposalData.senderSignature);
  drawMiniSig(bodyY + sigH + 2.2, 'Yang Menerima', disposalData.receiverSignName || '', disposalData.receiverSignature);
}

function drawTimelineEntries(
  doc: jsPDF,
  events: DisposalTimelineEvent[],
  startIndex: number,
  bounds: { x: number; y: number; w: number; h: number },
): number {
  const padX = 3.8;
  const padTop = 3.0;
  const padBottom = 2.8;
  const dateColW = 20.5;
  const railX = bounds.x + padX + dateColW + 4.5;
  const boxX = railX + 4.8;
  const boxW = bounds.x + bounds.w - padX - boxX;
  const bottomLimit = bounds.y + bounds.h - padBottom;
  const eventGap = 2.4;

  const pageItems: Array<{
    ev: DisposalTimelineEvent;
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
    const hasPhotos = ev.photos.length > 0;
    const maxSlots = hasPhotos ? Math.min(2, ev.photos.length) : 0;
    const thumbW = 14.5;
    const thumbH = 11.2;
    const gap = 1.2;
    const stripW = maxSlots > 0 ? maxSlots * thumbW + (maxSlots - 1) * gap + 2.2 : 0;
    const textMaxW = Math.max(30, boxW - 6.0 - (stripW > 0 ? stripW + 1.8 : 0));

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    const primaryLines = (doc.splitTextToSize(ev.primaryLine || '-', textMaxW) as string[]).slice(0, 2);
    doc.setFontSize(6.0);
    const detailLines = ev.detailLine
      ? (doc.splitTextToSize(ev.detailLine, textMaxW) as string[]).slice(0, 2)
      : [];

    const textBlockH = 2.2 + 4.8 + primaryLines.length * 2.8 + (detailLines.length > 0 ? detailLines.length * 2.55 + 0.5 : 0) + 1.8;
    const photoBlockH = stripW > 0 ? thumbH + 5.2 : 0;
    const boxH = Math.max(12.2, textBlockH, photoBlockH);

    if (pageItems.length > 0 && cursorY + boxH > bottomLimit) {
      break;
    }

    pageItems.push({
      ev,
      y: cursorY,
      boxH,
      dotY: cursorY + Math.min(6.4, boxH / 2),
      primaryLines,
      detailLines,
      stripW,
      maxSlots,
      thumbW,
      thumbH,
      gap,
    });
    cursorY += boxH + eventGap;
    idx += 1;
  }

  if (pageItems.length === 0) return events.length;

  const firstDotY = pageItems[0].dotY;
  const lastDotY = pageItems[pageItems.length - 1].dotY;
  if (pageItems.length > 1) {
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.95);
    doc.line(railX, firstDotY, railX, lastDotY);
    doc.setDrawColor(...SLATE_300);
    doc.setLineWidth(0.35);
    doc.line(railX, firstDotY, railX, lastDotY);
  }

  for (const item of pageItems) {
    const { ev, y, boxH, dotY, primaryLines, detailLines, stripW, maxSlots, thumbW, thumbH, gap } = item;
    const isDisp = ev.kind === 'disposal';
    const isMaint = ev.kind === 'maintenance';
    const accentRgb = isDisp ? ROSE_RGB : isMaint ? MAYAPADA_BLUE_RGB : EMERALD_RGB;
    const ringRgb = isDisp ? ROSE_RING_RGB : isMaint ? MAYAPADA_BLUE_RING_RGB : EMERALD_RING_RGB;
    const softRgb = isDisp ? ROSE_SOFT_RGB : isMaint ? MAYAPADA_BLUE_SOFT_RGB : EMERALD_RING_RGB;
    const badgeTextRgb = isDisp ? ROSE_RGB : isMaint ? MAYAPADA_BLUE_RGB : EMERALD_DARK_RGB;

    doc.setDrawColor(...ringRgb);
    doc.setLineWidth(0.4);
    doc.line(railX + 1.6, dotY, boxX, dotY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.setTextColor(...(isDisp ? ROSE_RGB : MAYAPADA_NAVY_RGB));
    doc.text(ev.dateLabel, railX - 3.8, dotY + 0.5, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(4.9);
    doc.setTextColor(...accentRgb);
    doc.text(
      isDisp ? 'PEMUSNAHAN' : isMaint ? 'PEMELIHARAAN' : 'MUTASI',
      railX - 3.8,
      dotY + 3.0,
      { align: 'right' },
    );

    doc.setFillColor(255, 255, 255);
    doc.circle(railX, dotY, 2.2, 'F');
    doc.setFillColor(...ringRgb);
    doc.circle(railX, dotY, 1.8, 'F');
    doc.setFillColor(...accentRgb);
    doc.circle(railX, dotY, 1.0, 'F');

    doc.setFillColor(...(isDisp ? ROSE_SOFT_RGB : SLATE_50));
    doc.setDrawColor(...(isDisp ? ROSE_RING_RGB : SLATE_200));
    doc.setLineWidth(0.25);
    doc.roundedRect(boxX, y, boxW, boxH, 1.3, 1.3, 'FD');
    doc.setFillColor(...accentRgb);
    doc.rect(boxX, y + 0.7, 1.1, boxH - 1.4, 'F');

    const innerX = boxX + 3.0;
    const textAreaRight = boxX + boxW - 2.6 - (stripW > 0 ? stripW + 1.8 : 0);

    if (stripW > 0) {
      const stripX = boxX + boxW - stripW - 1.3;
      const thumbY = y + 3.8;
      for (let pi = 0; pi < maxSlots; pi += 1) {
        const photo = ev.photos[pi];
        const tx = stripX + 1.1 + pi * (thumbW + gap);
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(...SLATE_300);
        doc.setLineWidth(0.2);
        doc.roundedRect(tx, thumbY, thumbW, thumbH, 0.8, 0.8, 'FD');
        try {
          doc.addImage(photo.dataUrl, detectImageFormat(photo.dataUrl), tx + 0.3, thumbY + 0.3, thumbW - 0.6, thumbH - 0.6, undefined, 'FAST');
        } catch {
          // ignore
        }
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.4);
      doc.setTextColor(...SLATE_500);
      doc.text(`FOTO (${ev.photos.length})`, stripX + stripW / 2, y + 2.9, { align: 'center' });
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.2);
    const badgeW = Math.max(11, doc.getTextWidth(ev.badgeText) + 3.6);
    const badgeX = textAreaRight - badgeW;
    doc.setFillColor(...softRgb);
    doc.roundedRect(badgeX, y + 1.8, badgeW, 3.4, 0.9, 0.9, 'F');
    doc.setTextColor(...badgeTextRgb);
    doc.text(ev.badgeText, badgeX + badgeW / 2, y + 4.15, { align: 'center' });

    let titleMaxW = badgeX - 1.8 - innerX;
    if (ev.rightMeta) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.1);
      const metaW = doc.getTextWidth(ev.rightMeta);
      doc.setTextColor(...(isDisp ? ROSE_RGB : MAYAPADA_NAVY_RGB));
      doc.text(ev.rightMeta, badgeX - 2.0, y + 4.2, { align: 'right' });
      titleMaxW = Math.max(18, badgeX - 2.0 - metaW - 2.0 - innerX);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.setTextColor(...SLATE_900);
    doc.text((doc.splitTextToSize(ev.title, titleMaxW) as string[])[0] || ev.title, innerX, y + 4.3);

    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.18);
    doc.line(innerX, y + 5.8, textAreaRight, y + 5.8);

    let textY = y + 8.4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(...SLATE_700);
    for (const line of primaryLines) {
      doc.text(line, innerX, textY);
      textY += 2.7;
    }
    if (detailLines.length > 0) {
      doc.setFontSize(5.9);
      doc.setTextColor(...SLATE_500);
      for (const line of detailLines) {
        doc.text(line, innerX, textY);
        textY += 2.5;
      }
    }
  }

  return idx;
}

function drawDocumentationGridCard(
  doc: jsPDF,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    photos: DisposalDocPhoto[];
    assetCode: string;
    compact?: boolean;
  },
): void {
  const { x, y, w, h, photos, assetCode, compact = false } = opts;
  const headerH = compact ? 7.4 : 8.6;

  drawCardFrame(doc, {
    x,
    y,
    w,
    h,
    title: 'LAMPIRAN DOKUMENTASI FISIK',
    rightLabel: photos.length > 0 ? `${photos.length} Foto Siap Cetak` : 'Slot Cetak Dokumentasi',
    headerH,
    headerRgb: MAYAPADA_NAVY_RGB,
    accentBarRgb: MAYAPADA_BLUE_RGB,
  });

  const pad = compact ? 3.0 : 4.2;
  const innerX = x + pad;
  const innerY = y + headerH + pad;
  const innerW = w - pad * 2;
  const innerH = h - headerH - pad * 2;

  const cols = compact ? 4 : 3;
  const gap = compact ? 2.6 : 4.0;
  const rows = compact ? 1 : Math.max(1, Math.ceil(Math.min(photos.length, 6) / cols));
  const slotW = (innerW - gap * (cols - 1)) / cols;
  const slotH = (innerH - gap * (rows - 1)) / rows;

  const displayCount = compact ? cols : Math.max(3, Math.min(6, photos.length));

  for (let i = 0; i < displayCount; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const sx = innerX + col * (slotW + gap);
    const sy = innerY + row * (slotH + gap);
    const photo = photos[i];

    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_300);
    doc.setLineWidth(0.24);
    doc.roundedRect(sx, sy, slotW, slotH, 1.4, 1.4, 'FD');

    const imgPad = 1.6;
    const captionH = compact ? 6.2 : 9.2;
    const imgW = slotW - imgPad * 2;
    const imgH = Math.max(10, slotH - imgPad * 2 - captionH);

    if (photo) {
      doc.setFillColor(255, 255, 255);
      doc.rect(sx + imgPad, sy + imgPad, imgW, imgH, 'F');
      try {
        doc.addImage(
          photo.dataUrl,
          detectImageFormat(photo.dataUrl),
          sx + imgPad + 0.3,
          sy + imgPad + 0.3,
          imgW - 0.6,
          imgH - 0.6,
          undefined,
          'FAST',
        );
      } catch {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(5.5);
        doc.setTextColor(...SLATE_500);
        doc.text('Foto tidak terbaca', sx + slotW / 2, sy + imgPad + imgH / 2, { align: 'center' });
      }

      // Corner badge
      const badgeW = Math.min(imgW - 2, doc.getTextWidth(photo.sourceLabel) + 3.2);
      doc.setFillColor(...MAYAPADA_NAVY_RGB);
      doc.roundedRect(sx + imgPad + 0.8, sy + imgPad + 0.8, Math.max(10, badgeW), 3.3, 0.7, 0.7, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.4);
      doc.setTextColor(255, 255, 255);
      doc.text(photo.sourceLabel, sx + imgPad + 0.8 + Math.max(10, badgeW) / 2, sy + imgPad + 3.05, {
        align: 'center',
      });

      // +N indicator on last slot in compact mode if overflowing
      if (compact && i === cols - 1 && photos.length > cols) {
        const extra = photos.length - cols;
        doc.setFillColor(15, 23, 42);
        doc.roundedRect(sx + slotW - 10.5, sy + imgPad + imgH - 4.8, 8.6, 4.0, 0.8, 0.8, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.2);
        doc.setTextColor(255, 255, 255);
        doc.text(`+${extra}`, sx + slotW - 6.2, sy + imgPad + imgH - 2.0, { align: 'center' });
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(compact ? 5.0 : 6.1);
      doc.setTextColor(...SLATE_900);
      const cap = (doc.splitTextToSize(photo.caption, slotW - 3.2) as string[])[0] || photo.caption;
      doc.text(cap, sx + 1.8, sy + slotH - (compact ? 2.6 : 4.6));

      if (!compact && photo.dateLabel) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.4);
        doc.setTextColor(...SLATE_500);
        doc.text(`Tanggal: ${photo.dateLabel}`, sx + 1.8, sy + slotH - 1.8);
      }
    } else {
      // Printable empty placeholder frame for manual stamp / physical documentation
      doc.setDrawColor(...SLATE_300);
      doc.setLineDashPattern([1.2, 1.2], 0);
      doc.roundedRect(sx + imgPad, sy + imgPad, imgW, imgH, 1.0, 1.0, 'S');
      doc.setLineDashPattern([], 0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(compact ? 4.8 : 6.0);
      doc.setTextColor(...SLATE_500);
      doc.text(`Lampiran Foto #${i + 1}`, sx + slotW / 2, sy + imgPad + imgH / 2 - 0.8, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(compact ? 4.3 : 5.2);
      doc.text(assetCode, sx + slotW / 2, sy + imgPad + imgH / 2 + 2.5, { align: 'center' });
    }
  }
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

export interface ExportAssetDisposalPdfInput {
  assetCode: string;
  asset?: AssetRecord;
  maintenanceList: AssetMaintenanceRecord[];
  transferList: AssetTransferRecord[];
  generatedBy?: string;
  mode?: 'download' | 'view';
  onPreviewPdf?: (blobUrl: string, fileName: string) => void;
}

export function exportAssetDisposalPdf({
  assetCode,
  asset,
  maintenanceList,
  transferList,
  generatedBy,
  mode = 'download',
  onPreviewPdf,
}: ExportAssetDisposalPdfInput): void {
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
    const disposalData = (((asset as unknown as { disposalData?: Record<string, string> })?.disposalData) ||
      {}) as Record<string, string>;

    const events = buildDisposalTimeline(asset, maintenanceList, transferList, disposalData);
    const allPhotos = collectAllPhysicalPhotos(asset, maintenanceList, transferList, disposalData);
    const nilaiDihapus = Number(asset?.purchaseValue) || 0;

    const jenisAset = asset
      ? sanitizePdfText((asset.description || '').replace('Jenis Aset: ', '').split(' | ')[0]) || '-'
      : '-';

    // Left column — strictly 13 attributes matching Riwayat Pemeliharaan Aset
    const detailRows: Array<[string, string]> = [
      ['Nama Aset', sanitizePdfText(asset?.name) || assetCode],
      ['Kode Aset', sanitizePdfText(asset?.assetCode) || assetCode],
      ['Merk', sanitizePdfText(asset?.categoryName) || '-'],
      ['Tipe', sanitizePdfText(asset?.assetType) || '-'],
      ['Spesifikasi', sanitizePdfText(asset?.specification) || '-'],
      ['Harga Beli', asset?.purchaseValue ? formatIdr(asset.purchaseValue) : '-'],
      ['Supplier', sanitizePdfText(asset?.supplier) || '-'],
      ['Jenis Aset', jenisAset],
      ['Kondisi', sanitizePdfText(asset?.condition) || 'Dihapuskan'],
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
    const rightW = CONTENT_W - leftW - colGap; // 162mm
    const summaryH = 16.5;
    const summaryGap = 4.0;
    const leftCardH = totalContentH - summaryH - summaryGap;
    const cardHeaderH = 9.2;

    drawLetterhead(doc, {
      logoDataUrl,
      assetCode,
      printDateLabel: printDateShort,
    });

    // Left Card: 13 vertical attributes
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
        const lines = (doc.splitTextToSize(val, valueColW) as string[]).slice(0, 3);
        const minH = Math.max(7.2, lines.length * lineH + 2.8);
        return { label, lines, minH };
      });
      sumMinH = measuredRows.reduce((s, r) => s + r.minH, 0);
    }

    const extraPerRow = sumMinH < tableBodyH ? (tableBodyH - sumMinH) / detailRows.length : 0;
    let rowY = tableBodyTop;

    measuredRows.forEach((row, idx) => {
      const rowH = row.minH + Math.min(extraPerRow, 3.2);
      if (idx % 2 === 1) {
        doc.setFillColor(...SLATE_50);
        doc.rect(MARGIN_X + 0.4, rowY, leftW - 0.8, rowH, 'F');
      }
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.2);
      doc.line(MARGIN_X + labelColW, rowY, MARGIN_X + labelColW, rowY + rowH);
      if (idx < measuredRows.length - 1) {
        doc.line(MARGIN_X + 0.4, rowY + rowH, MARGIN_X + leftW - 0.4, rowY + rowH);
      }

      const textBlockH = (row.lines.length - 1) * lineH;
      const valStartY = rowY + rowH / 2 - textBlockH / 2 + 0.9;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(rowFontSize - 0.2);
      doc.setTextColor(...SLATE_700);
      doc.text(row.label, MARGIN_X + 3.2, rowY + rowH / 2 + 0.9);

      doc.setFont('helvetica', idx === 0 || idx === 1 ? 'bold' : 'normal');
      doc.setFontSize(rowFontSize);
      doc.setTextColor(...(idx === 1 ? MAYAPADA_NAVY_RGB : SLATE_900));
      row.lines.forEach((line, li) => {
        doc.text(line, MARGIN_X + labelColW + 2.8, valStartY + li * lineH);
      });

      rowY += rowH;
    });

    // Bottom Strip: TOTAL PEMUSNAHAN / TOTAL PERPINDAHAN / NILAI DIHAPUS
    const sumY = contentTop + leftCardH + summaryGap;
    doc.setFillColor(...MAYAPADA_BLUE_SOFT_RGB);
    doc.setDrawColor(...MAYAPADA_BLUE_RING_RGB);
    doc.setLineWidth(0.32);
    doc.roundedRect(MARGIN_X, sumY, leftW, summaryH, 2.0, 2.0, 'FD');
    doc.setFillColor(...MAYAPADA_NAVY_RGB);
    doc.rect(MARGIN_X, sumY + 1.8, 1.3, summaryH - 3.6, 'F');

    const metricW = (leftW - 4) / 3;
    const metrics: Array<[string, string]> = [
      ['TOTAL PEMUSNAHAN', '1 Unit'],
      ['TOTAL PERPINDAHAN', `${transferList.length} Kali`],
      ['NILAI DIHAPUS', formatIdr(nilaiDihapus)],
    ];

    metrics.forEach(([mLabel, mValue], i) => {
      const mx = MARGIN_X + 3.0 + i * metricW;
      if (i > 0) {
        doc.setDrawColor(...MAYAPADA_BLUE_RING_RGB);
        doc.setLineWidth(0.25);
        doc.line(mx - 1.6, sumY + 3.4, mx - 1.6, sumY + summaryH - 3.4);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.1);
      doc.setTextColor(...SLATE_500);
      doc.text(mLabel, mx + 0.6, sumY + 6.4);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(i === 2 ? 7.6 : 8.2);
      doc.setTextColor(...(i === 0 ? ROSE_RGB : MAYAPADA_NAVY_RGB));
      doc.text(mValue, mx + 0.6, sumY + 12.2);
    });

    // Right Panel: 3 stacked cards
    // 1. Ringkasan BAP + dual signatures
    const bapH = 54.0;
    const panelGap = 3.6;
    drawBapSummaryCard(doc, {
      x: rightX,
      y: contentTop,
      w: rightW,
      h: bapH,
      asset,
      disposalData,
    });

    // 2. Timeline Kronologi Akhir Aset
    const docCardH = 38.0;
    const timelineY = contentTop + bapH + panelGap;
    const timelineH = totalContentH - bapH - docCardH - panelGap * 2;
    drawCardFrame(doc, {
      x: rightX,
      y: timelineY,
      w: rightW,
      h: timelineH,
      title: 'TIMELINE KRONOLOGI AKHIR ASET',
      rightLabel: `${events.length} Peristiwa`,
      headerH: 7.8,
      headerRgb: MAYAPADA_NAVY_RGB,
      accentBarRgb: MAYAPADA_BLUE_RGB,
    });

    let nextIdx = drawTimelineEntries(doc, events, 0, {
      x: rightX,
      y: timelineY + 8.3,
      w: rightW,
      h: timelineH - 8.6,
    });

    // 3. Lampiran Dokumentasi Fisik (compact print-ready card inside right panel)
    const docCardY = timelineY + timelineH + panelGap;
    drawDocumentationGridCard(doc, {
      x: rightX,
      y: docCardY,
      w: rightW,
      h: docCardH,
      photos: allPhotos,
      assetCode,
      compact: true,
    });

    // Continuation timeline pages if events overflow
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
      doc.text(
        `Aset: ${sanitizePdfText(asset?.name) || assetCode}   |   Kode: ${assetCode}   |   No. BA: ${sanitizePdfText(disposalData.nomorBeritaAcara) || '-'}   |   PIC: ${sanitizePdfText(asset?.responsiblePerson) || '-'}`,
        MARGIN_X + 4.0,
        32.7,
      );

      const contCardY = 39.0;
      const contCardH = contentBottom - contCardY;
      drawCardFrame(doc, {
        x: MARGIN_X,
        y: contCardY,
        w: CONTENT_W,
        h: contCardH,
        title: 'TIMELINE KRONOLOGI AKHIR ASET (LANJUTAN)',
        rightLabel: `Peristiwa ${nextIdx + 1} - ${events.length} dari ${events.length}`,
        headerH: 8.6,
      });

      nextIdx = drawTimelineEntries(doc, events, nextIdx, {
        x: MARGIN_X,
        y: contCardY + 9.2,
        w: CONTENT_W,
        h: contCardH - 9.5,
      });
    }

    // Dedicated full-page Lampiran Dokumentasi Fisik when > 4 photos exist
    if (allPhotos.length > 4) {
      let photoOffset = 0;
      while (photoOffset < allPhotos.length) {
        const chunk = allPhotos.slice(photoOffset, photoOffset + 6);
        doc.addPage('a4', 'landscape');
        drawLetterhead(doc, {
          logoDataUrl,
          assetCode,
          printDateLabel: printDateShort,
          titleOverride: 'LAMPIRAN DOKUMENTASI FISIK ASET',
        });
        drawDocumentationGridCard(doc, {
          x: MARGIN_X,
          y: 29.0,
          w: CONTENT_W,
          h: contentBottom - 29.0,
          photos: chunk,
          assetCode,
          compact: false,
        });
        photoOffset += 6;
      }
    }

    const attachedBeritaAcaraUrls: string[] = [];
    if (disposalData.beritaAcaraPdf) attachedBeritaAcaraUrls.push(disposalData.beritaAcaraPdf);
    if (
      disposalData.reportPdfDataUrl &&
      disposalData.reportPdfDataUrl !== disposalData.beritaAcaraPdf
    ) {
      attachedBeritaAcaraUrls.push(disposalData.reportPdfDataUrl);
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
        'Mayapada Hospital Kuningan  |  Dokumen Riwayat Pemusnahan Aset Non-Medis',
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
    const fileName = `Riwayat-Pemusnahan-Aset-${safeCode}.pdf`;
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
