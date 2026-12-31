import { jsPDF } from 'jspdf';
import type {
  AssetMaintenanceRecord,
  AssetRecord,
  AssetTransferRecord,
  MortuaryDocumentationPhoto,
} from '../types/erp';
import { loadLocalCollection } from './localErpStore';
import {
  drawMayapadaLogoBadge,
  MAYAPADA_GREEN_RGB,
  MAYAPADA_NAVY_RGB,
  withMayapadaLogo,
} from './pdfBrandLogo';

export interface AssetAuditPdfEntry {
  id: string;
  assetCode: string;
  tanggal: string;
  hasil: 'Sesuai' | 'Tidak Sesuai';
  ditemukanDiRuang?: string;
  // Snapshot Lantai/Unit/Ruang saat audit disimpan; entri lama fallback master.
  lantai?: string;
  unit?: string;
  ruang?: string;
  kondisi?: string;
  keterangan: string;
  auditor?: string;
  inspectorName?: string;
  inspectorSignature?: string;
  ownerName?: string;
  ownerSignature?: string;
  approverName?: string;
  approverSignature?: string;
  updatedAt?: string;
}

export interface AssetAuditPdfPayload {
  auditEntry: AssetAuditPdfEntry;
  auditHistory?: AssetAuditPdfEntry[];
  asset?: AssetRecord;
  transferList?: AssetTransferRecord[];
  maintenanceList?: AssetMaintenanceRecord[];
  generatedBy?: string;
}

const NAVY = MAYAPADA_NAVY_RGB; // #0A366C
const GREEN = MAYAPADA_GREEN_RGB; // #00A859
const GREEN_SOFT: [number, number, number] = [232, 248, 240];
const GREEN_BORDER: [number, number, number] = [167, 232, 198];
const GREEN_DARK: [number, number, number] = [4, 120, 87];
const ROSE: [number, number, number] = [220, 38, 38];
const ROSE_SOFT: [number, number, number] = [254, 242, 242];
const ROSE_BORDER: [number, number, number] = [252, 165, 165];
const ROSE_DARK: [number, number, number] = [185, 28, 28];
const AMBER: [number, number, number] = [217, 119, 6];
const AMBER_SOFT: [number, number, number] = [255, 251, 235];
const AMBER_BORDER: [number, number, number] = [252, 211, 77];
const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_700: [number, number, number] = [51, 65, 85];
const SLATE_600: [number, number, number] = [71, 85, 105];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_300: [number, number, number] = [203, 213, 225];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_100: [number, number, number] = [241, 245, 249];
const SLATE_50: [number, number, number] = [248, 250, 252];
const WHITE: [number, number, number] = [255, 255, 255];

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN_X = 11;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 188 mm
const FOOTER_Y = 285;
const SIGN_BLOCK_H = 42;
const SIGN_BLOCK_Y = FOOTER_Y - 5 - SIGN_BLOCK_H; // 238 mm

function cleanText(raw?: string): string {
  return String(raw ?? '')
    .replace(/\u2192/g, '->')
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function fmtDateId(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean || '-';
}

function fmtPrintTimestamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function fmtCompactDate(iso?: string): string {
  const clean = (iso || '').slice(0, 10).replace(/-/g, '');
  return clean.length === 8 ? clean : fmtCompactDate(new Date().toISOString());
}

function sanitizeFilePart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Aset';
}

function detectImageFormat(dataUrl: string): 'JPEG' | 'PNG' | 'WEBP' {
  const head = dataUrl.slice(0, 40).toLowerCase();
  if (head.includes('image/png')) return 'PNG';
  if (head.includes('image/webp')) return 'WEBP';
  return 'JPEG';
}

function isEmbeddableDataUrl(url?: string): url is string {
  if (!url) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(url.trim());
}

function getRegisteredLocation(asset?: AssetRecord, entry?: AssetAuditPdfEntry): string {
  // Utamakan snapshot Lantai/Unit/Ruang tersimpan pada entri audit; entri lama
  // tanpa snapshot fallback ke master. Unit tetap tampil walau Ruang terisi.
  const lantai = entry?.lantai !== undefined ? entry.lantai : asset?.locationName;
  const unit = entry?.unit !== undefined ? entry.unit : asset?.departmentName;
  const ruang = entry?.ruang !== undefined ? entry.ruang : asset?.locationNote;
  const parts = [lantai, unit, ruang].map((p) => cleanText(p)).filter(Boolean);
  return parts.length > 0 ? parts.join(' - ') : '-';
}

function pickBestPhoto(
  asset?: AssetRecord,
  transfers: AssetTransferRecord[] = [],
  maintenances: AssetMaintenanceRecord[] = [],
): { dataUrl: string; label: string } | null {
  if (asset?.photoUrl && isEmbeddableDataUrl(asset.photoUrl)) {
    return { dataUrl: asset.photoUrl, label: `Foto Aset (${cleanText(asset.assetCode)})` };
  }
  const assetPhotos: MortuaryDocumentationPhoto[] = Array.isArray(asset?.photos) ? asset.photos : [];
  const firstAssetPhoto = assetPhotos.find((p) => isEmbeddableDataUrl(p?.dataUrl));
  if (firstAssetPhoto) {
    return {
      dataUrl: firstAssetPhoto.dataUrl,
      label: cleanText(firstAssetPhoto.fileName || 'Foto Dokumentasi Aset'),
    };
  }
  for (const t of transfers) {
    const photos = Array.isArray(t.photos) ? t.photos : [];
    const hit = photos.find((p) => isEmbeddableDataUrl(p?.dataUrl));
    if (hit) {
      return {
        dataUrl: hit.dataUrl,
        label: `Bukti Mutasi (${fmtDateId(t.transferDate)})`,
      };
    }
    const snapMatch = (t.notes || '').match(/Snapshot:\s*([^ ·]+)/);
    if (snapMatch?.[1]) {
      try {
        const snaps = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
        const snap = snaps.find((x) => x.id === snapMatch[1]);
        if (snap?.photos) {
          const parsed = JSON.parse(snap.photos) as MortuaryDocumentationPhoto[];
          const snapHit = Array.isArray(parsed)
            ? parsed.find((p) => isEmbeddableDataUrl(p?.dataUrl))
            : undefined;
          if (snapHit) {
            return {
              dataUrl: snapHit.dataUrl,
              label: `Bukti Mutasi (${fmtDateId(t.transferDate)})`,
            };
          }
        }
      } catch {
        // Ignore malformed snapshot JSON
      }
    }
  }
  for (const m of maintenances) {
    const photos = Array.isArray(m.photos) ? m.photos : [];
    const hit = photos.find((p) => isEmbeddableDataUrl(p?.dataUrl));
    if (hit) {
      return {
        dataUrl: hit.dataUrl,
        label: `Bukti Pemeliharaan (${fmtDateId(m.maintenanceDate)})`,
      };
    }
  }
  return null;
}

interface TimelineItem {
  dateIso: string;
  dateLabel: string;
  tag: string;
  title: string;
  detail: string;
  color: [number, number, number];
}

function buildTimeline(
  auditEntry: AssetAuditPdfEntry,
  auditHistory: AssetAuditPdfEntry[],
  registeredLocation: string,
  transfers: AssetTransferRecord[],
  maintenances: AssetMaintenanceRecord[],
): TimelineItem[] {
  const items: TimelineItem[] = [];

  const isMatch = auditEntry.hasil !== 'Tidak Sesuai';
  const foundLoc = cleanText(auditEntry.ditemukanDiRuang);
  items.push({
    dateIso: auditEntry.tanggal || '',
    dateLabel: fmtDateId(auditEntry.tanggal),
    tag: isMatch ? 'AUDIT SESUAI' : 'TEMUAN AUDIT',
    title: isMatch
      ? 'Verifikasi fisik sesuai data terdaftar'
      : 'Selisih lokasi / ketidaksesuaian ditemukan',
    detail: isMatch
      ? `Aset ditemukan di ${registeredLocation !== '-' ? registeredLocation : 'lokasi terdaftar'}. Kondisi: ${cleanText(auditEntry.kondisi) || '-'}.`
      : foundLoc
        ? `Terdaftar di ${registeredLocation !== '-' ? registeredLocation : 'lokasi sistem'}, namun ditemukan di ${foundLoc}.`
        : `Status Tidak Sesuai pada pemeriksaan fisik (${cleanText(auditEntry.kondisi) || '-'}).`,
    color: isMatch ? GREEN : ROSE,
  });

  // Other audit entries for this asset (excluding the active one)
  for (const prev of auditHistory) {
    if (prev.id === auditEntry.id) continue;
    const prevMatch = prev.hasil !== 'Tidak Sesuai';
    const prevFound = cleanText(prev.ditemukanDiRuang);
    items.push({
      dateIso: prev.tanggal || '',
      dateLabel: fmtDateId(prev.tanggal),
      tag: prevMatch ? 'AUDIT LALU' : 'SELISIH LALU',
      title: prevMatch ? 'Audit sebelumnya: Sesuai' : 'Audit sebelumnya: Tidak Sesuai',
      detail: prevMatch
        ? cleanText(prev.keterangan) || `Kondisi ${cleanText(prev.kondisi) || '-'}.`
        : prevFound
          ? `Ditemukan di ${prevFound}. ${cleanText(prev.keterangan)}`
          : cleanText(prev.keterangan) || 'Memerlukan verifikasi lokasi.',
      color: prevMatch ? GREEN : ROSE,
    });
  }

  // Asset transfers / mutations
  for (const t of transfers) {
    const fromLoc = [t.fromLocation, t.fromDepartment].map(cleanText).filter(Boolean).join(' - ') || '-';
    const toLoc = [t.toLocation, t.toDepartment].map(cleanText).filter(Boolean).join(' - ') || '-';
    const noteClean = cleanText(t.notes)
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
    items.push({
      dateIso: t.transferDate || '',
      dateLabel: fmtDateId(t.transferDate),
      tag: 'MUTASI',
      title: `Mutasi lokasi: ${fromLoc} -> ${toLoc}`,
      detail: noteClean || (t.transferredBy ? `Oleh: ${cleanText(t.transferredBy)}` : 'Perpindahan tercatat pada sistem.'),
      color: NAVY,
    });
  }

  // Maintenance logs
  for (const m of maintenances) {
    const maintDetail = [cleanText(m.vendor), cleanText(m.notes), cleanText(m.status)]
      .filter(Boolean)
      .join(' - ');
    items.push({
      dateIso: m.maintenanceDate || '',
      dateLabel: fmtDateId(m.maintenanceDate),
      tag: 'PEMELIHARAAN',
      title: cleanText(m.maintenanceType || 'Pemeliharaan Aset'),
      detail: maintDetail || '-',
      color: AMBER,
    });
  }

  // Keep current audit entry pinned first, sort the rest newest-first
  const [current, ...rest] = items;
  rest.sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''));
  return [current, ...rest];
}

function drawHeader(
  doc: jsPDF,
  opts: {
    logoDataUrl: string | null;
    assetCode: string;
    isMatch: boolean;
    docNumber: string;
    printTimestamp: string;
    isContinuation?: boolean;
  },
): number {
  const { logoDataUrl, assetCode, isMatch, docNumber, printTimestamp, isContinuation } = opts;
  const headerH = isContinuation ? 20 : 30;
  const accentH = 2;

  doc.setFillColor(...NAVY);
  doc.rect(0, 0, PAGE_W, headerH, 'F');
  doc.setFillColor(...GREEN);
  doc.rect(0, headerH, PAGE_W, accentH, 'F');

  // Logo in rounded white box
  const badgeW = isContinuation ? 30 : 38;
  const badgeH = isContinuation ? 12 : 16;
  const badgeY = (headerH - badgeH) / 2;
  drawMayapadaLogoBadge(doc, {
    x: MARGIN_X,
    y: badgeY,
    width: badgeW,
    height: badgeH,
    radius: 2.4,
    paddingX: 2.5,
    paddingY: 2,
    dataUrl: logoDataUrl,
  });

  const textX = MARGIN_X + badgeW + 4.5;
  doc.setTextColor(219, 234, 254);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isContinuation ? 6.5 : 7);
  doc.text('MAYAPADA HOSPITAL KUNINGAN  •  GA OPERATIONS', textX, isContinuation ? 7.5 : 9.2);

  doc.setTextColor(...WHITE);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isContinuation ? 10.5 : 13.5);
  doc.text(
    isContinuation
      ? 'LAMPIRAN TIMELINE — BERITA ACARA & HASIL AUDIT ASET'
      : 'BERITA ACARA & HASIL AUDIT ASET',
    textX,
    isContinuation ? 13 : 16.5,
  );

  if (!isContinuation) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(226, 232, 240);
    doc.text(`Kode Inventaris: ${assetCode}   |   Tanggal Cetak: ${printTimestamp} WIB`, textX, 22.8);
    doc.setFontSize(6.6);
    doc.setTextColor(191, 219, 254);
  }

  // Status badge right side
  const badgeText = isMatch ? 'SESUAI' : 'TIDAK SESUAI';
  const statusW = isMatch ? 29 : 36;
  const statusH = isContinuation ? 7.5 : 10;
  const statusX = PAGE_W - MARGIN_X - statusW;
  const statusY = isContinuation ? (headerH - statusH) / 2 : 7.5;

  doc.setFillColor(...(isMatch ? GREEN : ROSE));
  doc.roundedRect(statusX, statusY, statusW, statusH, 2.2, 2.2, 'F');
  doc.setDrawColor(...WHITE);
  doc.setLineWidth(0.35);
  doc.roundedRect(statusX, statusY, statusW, statusH, 2.2, 2.2, 'S');

  doc.setTextColor(...WHITE);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isContinuation ? 7 : 8.5);
  doc.text(badgeText, statusX + statusW / 2, statusY + statusH / 2 + 1.1, { align: 'center' });

  if (!isContinuation) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(219, 234, 254);
    doc.text('STATUS HASIL AUDIT', statusX + statusW / 2, statusY + statusH + 3.8, {
      align: 'center',
    });
  }

  return headerH + accentH;
}

function drawSectionBar(doc: jsPDF, x: number, y: number, w: number, title: string): number {
  const h = 7;
  doc.setFillColor(...NAVY);
  doc.roundedRect(x, y, w, h, 1.4, 1.4, 'F');
  // Square bottom corners slightly for crisp card header feel
  doc.rect(x, y + h - 2, w, 2, 'F');
  doc.setFillColor(...GREEN);
  doc.circle(x + 3.4, y + h / 2, 1.1, 'F');

  doc.setTextColor(...WHITE);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.text(title, x + 6.5, y + h / 2 + 0.95);
  return y + h;
}

function drawSignatureImage(
  doc: jsPDF,
  dataUrl: string | undefined,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): void {
  if (!isEmbeddableDataUrl(dataUrl)) return;
  try {
    const props = doc.getImageProperties(dataUrl);
    const ratio = props.width && props.height ? props.width / props.height : 2.2;
    let drawW = boxW;
    let drawH = drawW / ratio;
    if (drawH > boxH) {
      drawH = boxH;
      drawW = drawH * ratio;
    }
    const dx = boxX + (boxW - drawW) / 2;
    const dy = boxY + (boxH - drawH) / 2;
    doc.addImage(dataUrl, detectImageFormat(dataUrl), dx, dy, drawW, drawH, undefined, 'FAST');
  } catch {
    // Ignore malformed signature images gracefully
  }
}

function drawApprovalBlock(
  doc: jsPDF,
  opts: {
    auditEntry: AssetAuditPdfEntry;
    generatedBy?: string;
    y: number;
  },
): void {
  const { auditEntry, generatedBy, y } = opts;
  const h = SIGN_BLOCK_H;

  // Container card
  doc.setFillColor(...WHITE);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.35);
  doc.roundedRect(MARGIN_X, y, CONTENT_W, h, 2, 2, 'FD');

  // Top navy header strip
  doc.setFillColor(...SLATE_50);
  doc.rect(MARGIN_X + 0.2, y + 0.2, CONTENT_W - 0.4, 7.2, 'F');
  doc.setFillColor(...NAVY);
  doc.rect(MARGIN_X, y, CONTENT_W, 1.3, 'F');
  doc.setDrawColor(...SLATE_200);
  doc.line(MARGIN_X, y + 7.4, MARGIN_X + CONTENT_W, y + 7.4);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.text('PENGESAHAN & TANDA TANGAN', MARGIN_X + 3.5, y + 5.1);

  doc.setTextColor(...SLATE_500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.text('Dokumen berita acara audit fisik aset — wajib dilengkapi paraf / tanda tangan basah atau digital', MARGIN_X + CONTENT_W - 3.5, y + 5.1, {
    align: 'right',
  });

  const colW = CONTENT_W / 3;
  const auditDateLabel = fmtDateId(auditEntry.tanggal);

  const cols: Array<{
    title: string;
    role: string;
    name: string;
    sig?: string;
    dateLabel: string;
  }> = [
    {
      title: 'Dibuat Oleh',
      role: 'Petugas Inspeksi / Auditor GA',
      name: cleanText(auditEntry.inspectorName || auditEntry.auditor || generatedBy) || '( ________________________ )',
      sig: auditEntry.inspectorSignature,
      dateLabel: `Tgl: ${auditDateLabel}`,
    },
    {
      title: 'Diperiksa Oleh',
      role: 'PIC / Unit Pemilik Aset',
      name: cleanText(auditEntry.ownerName) || '( ________________________ )',
      sig: auditEntry.ownerSignature,
      dateLabel: `Tgl: ${auditDateLabel}`,
    },
    {
      title: 'Mengetahui',
      role: 'Kepala Unit GA / Manajemen',
      name: cleanText(auditEntry.approverName) || '( ________________________ )',
      sig: auditEntry.approverSignature,
      dateLabel:
        auditEntry.approverName || auditEntry.approverSignature
          ? `Tgl: ${auditDateLabel}`
          : 'Tgl: ____ / ____ / ________',
    },
  ];

  cols.forEach((col, idx) => {
    const cx = MARGIN_X + idx * colW;
    if (idx > 0) {
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.25);
      doc.line(cx, y + 7.4, cx, y + h);
    }

    doc.setTextColor(...SLATE_700);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.text(col.title, cx + colW / 2, y + 12.2, { align: 'center' });

    doc.setTextColor(...SLATE_500);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.text(col.role, cx + colW / 2, y + 15.6, { align: 'center' });

    // Signature area
    drawSignatureImage(doc, col.sig, cx + 10, y + 17, colW - 20, 12.5);

    // Baseline
    doc.setDrawColor(...SLATE_300);
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([1.2, 1], 0);
    doc.line(cx + 8, y + 31, cx + colW - 8, y + 31);
    doc.setLineDashPattern([], 0);

    // Name & date
    doc.setTextColor(...SLATE_900);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.text(doc.splitTextToSize(col.name, colW - 10)[0] || col.name, cx + colW / 2, y + 35.1, {
      align: 'center',
    });

    doc.setTextColor(...SLATE_500);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.text(col.dateLabel, cx + colW / 2, y + 39, { align: 'center' });
  });
}

function drawFooter(doc: jsPDF, pageNum: number, totalPages: number): void {
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, FOOTER_Y, PAGE_W - MARGIN_X, FOOTER_Y);

  // Subtle green anchor dot
  doc.setFillColor(...GREEN);
  doc.circle(MARGIN_X + 1.2, FOOTER_Y + 4, 1, 'F');

  doc.setTextColor(...SLATE_600);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.text('Mayapada Hospital Kuningan  •  GA Operations  |  Berita Acara & Hasil Audit Aset', MARGIN_X + 4, FOOTER_Y + 4.8);

  doc.setTextColor(...SLATE_500);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.text(`Halaman ${pageNum} dari ${totalPages}`, PAGE_W - MARGIN_X, FOOTER_Y + 4.8, {
    align: 'right',
  });
}

export function exportAssetAuditPdf(payload: AssetAuditPdfPayload): void {
  withMayapadaLogo((logoDataUrl) => {
    const {
      auditEntry,
      auditHistory = [],
      asset,
      transferList = [],
      maintenanceList = [],
      generatedBy,
    } = payload;

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const assetCode = cleanText(auditEntry.assetCode || asset?.assetCode || '-');
    const isMatch = auditEntry.hasil !== 'Tidak Sesuai';
    const printTimestamp = fmtPrintTimestamp(new Date());
    const docNumber = `BA-AUD/${sanitizeFilePart(assetCode)}/${fmtCompactDate(auditEntry.tanggal)}`;
    const registeredLocation = getRegisteredLocation(asset, auditEntry);
    const foundLocation = isMatch
      ? registeredLocation
      : cleanText(auditEntry.ditemukanDiRuang) || 'Belum diisi';
    const merkTipe =
      [cleanText(asset?.categoryName), cleanText(asset?.assetType)]
        .filter((x) => x && x !== '-')
        .join(' / ') || '-';
    const serialNumber = cleanText(asset?.serialNumber) || '-';
    const physicalCondition = cleanText(auditEntry.kondisi || asset?.condition) || '-';
    const auditorName = cleanText(auditEntry.inspectorName || auditEntry.auditor || generatedBy) || '-';
    const bestPhoto = pickBestPhoto(asset, transferList, maintenanceList);

    // Build chronological timeline
    const timeline = buildTimeline(
      auditEntry,
      auditHistory,
      registeredLocation,
      transferList,
      maintenanceList,
    );

    // PAGE 1 HEADER
    let cursorY = drawHeader(doc, {
      logoDataUrl,
      assetCode,
      isMatch,
      docNumber,
      printTimestamp,
    });

    cursorY += 4;

    // EXECUTIVE SUMMARY STRIP
    const stripH = 11.5;
    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, cursorY, CONTENT_W, stripH, 1.5, 1.5, 'FD');
    doc.setFillColor(...(isMatch ? GREEN : ROSE));
    doc.rect(MARGIN_X, cursorY + 0.1, 1.5, stripH - 0.2, 'F');

    const stripCols = [
      {
        label: 'STATUS AUDIT',
        value: isMatch ? 'SESUAI' : 'TIDAK SESUAI',
        color: isMatch ? GREEN_DARK : ROSE_DARK,
      },
      {
        label: 'TANGGAL AUDIT',
        value: fmtDateId(auditEntry.tanggal),
        color: SLATE_900,
      },
      {
        label: 'RIWAYAT AUDIT',
        value: `${Math.max(1, auditHistory.length)} Record`,
        color: NAVY,
      },
      {
        label: 'MUTASI / SERVIS',
        value: `${transferList.length} / ${maintenanceList.length} Catatan`,
        color: NAVY,
      },
    ];
    const sw = (CONTENT_W - 4) / stripCols.length;
    stripCols.forEach((sc, i) => {
      const sx = MARGIN_X + 4 + i * sw;
      if (i > 0) {
        doc.setDrawColor(...SLATE_200);
        doc.line(sx - 2, cursorY + 2.5, sx - 2, cursorY + stripH - 2.5);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.8);
      doc.setTextColor(...SLATE_500);
      doc.text(sc.label, sx + 1, cursorY + 4.3);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(...sc.color);
      doc.text(sc.value, sx + 1, cursorY + 9);
    });

    cursorY += stripH + 4.5;

    // TWO-COLUMN MAIN LAYOUT
    const colGap = 5;
    const leftW = 91.5;
    const rightW = CONTENT_W - leftW - colGap; // 91.5 mm
    const leftX = MARGIN_X;
    const rightX = MARGIN_X + leftW + colGap;
    const bodyTopY = cursorY;
    const bodyMaxY = SIGN_BLOCK_Y - 5; // 233 mm
    const cardMaxH = bodyMaxY - bodyTopY;

    // ---------- LEFT COLUMN: DETAIL ASET & HASIL AUDIT ----------
    doc.setFillColor(...WHITE);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.32);
    doc.roundedRect(leftX, bodyTopY, leftW, cardMaxH, 1.8, 1.8, 'FD');
    let ly = drawSectionBar(doc, leftX, bodyTopY, leftW, 'DETAIL ASET & HASIL AUDIT');

    const labelColW = 31.5;
    const valColW = leftW - labelColW - 4;

    const specRows: Array<{
      label: string;
      value: string;
      highlight?: 'rose' | 'green' | 'badge';
    }> = [
      { label: 'Kode Inventaris', value: assetCode },
      { label: 'Nama Aset', value: cleanText(asset?.name) || assetCode },
      { label: 'Merk / Tipe', value: merkTipe },
      { label: 'No. Seri', value: serialNumber },
      { label: 'Lokasi Terdaftar', value: registeredLocation },
      {
        label: 'Lokasi Ditemukan',
        value: foundLocation,
        highlight: isMatch ? undefined : 'rose',
      },
      { label: 'Kondisi Fisik', value: physicalCondition },
      { label: 'Tanggal Audit', value: fmtDateId(auditEntry.tanggal) },
      { label: 'Auditor', value: auditorName },
      { label: 'Hasil Audit', value: isMatch ? 'SESUAI' : 'TIDAK SESUAI', highlight: 'badge' },
    ];

    const followUpText = isMatch
      ? 'Aset terverifikasi sesuai catatan sistem dan lokasi terdaftar. Tidak diperlukan tindakan korektif; lanjutkan pemantauan pada jadwal inspeksi berkala.'
      : `Lakukan verifikasi perpindahan fisik dan segera proses pembaruan lokasi atau berita acara mutasi dari "${registeredLocation}" ke "${foundLocation}".`;

    specRows.forEach((row, idx) => {
      const wrapped = doc.splitTextToSize(row.value || '-', valColW - 2) as string[];
      const lineCount = Math.min(3, Math.max(1, wrapped.length));
      const rowH = row.highlight === 'badge' ? 9.5 : 6.2 + (lineCount - 1) * 3.4;

      if (row.highlight === 'rose') {
        doc.setFillColor(...ROSE_SOFT);
      } else if (idx % 2 === 1) {
        doc.setFillColor(...SLATE_50);
      } else {
        doc.setFillColor(...WHITE);
      }
      doc.rect(leftX + 0.25, ly, leftW - 0.5, rowH, 'F');

      // Bottom hairline
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.2);
      doc.line(leftX + 0.25, ly + rowH, leftX + leftW - 0.25, ly + rowH);
      // Vertical divider
      doc.line(leftX + labelColW + 1.5, ly, leftX + labelColW + 1.5, ly + rowH);

      // Label
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(...SLATE_600);
      doc.text(row.label, leftX + 2.8, ly + rowH / 2 + 0.9);

      // Value
      if (row.highlight === 'badge') {
        const bw = isMatch ? 21 : 27;
        const bh = 5.4;
        const bx = leftX + labelColW + 3.5;
        const by = ly + (rowH - bh) / 2;
        doc.setFillColor(...(isMatch ? GREEN : ROSE));
        doc.roundedRect(bx, by, bw, bh, 1.3, 1.3, 'F');
        doc.setTextColor(...WHITE);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.text(row.value, bx + bw / 2, by + bh / 2 + 0.9, { align: 'center' });
      } else {
        doc.setFont('helvetica', row.highlight === 'rose' || idx === 0 ? 'bold' : 'normal');
        doc.setFontSize(6.9);
        doc.setTextColor(...(row.highlight === 'rose' ? ROSE_DARK : SLATE_900));
        const textLines = wrapped.slice(0, 3);
        const startTextY = ly + (rowH - (textLines.length - 1) * 3.2) / 2 + 0.9;
        textLines.forEach((line, li) => {
          doc.text(line, leftX + labelColW + 3.5, startTextY + li * 3.2);
        });
      }

      ly += rowH;
    });

    // Secondary mini metadata row (PIC & Status Sistem)
    const metaPadY = ly + 3.5;
    if (metaPadY + 12 < bodyMaxY - 26) {
      const halfW = (leftW - 7.5) / 2;
      doc.setFillColor(...SLATE_100);
      doc.roundedRect(leftX + 2.5, metaPadY, halfW, 11, 1.2, 1.2, 'F');
      doc.roundedRect(leftX + 5 + halfW, metaPadY, halfW, 11, 1.2, 1.2, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.7);
      doc.setTextColor(...SLATE_500);
      doc.text('PIC / PENANGGUNG JAWAB', leftX + 4.8, metaPadY + 3.8);
      doc.text('STATUS ASET SISTEM', leftX + 7.3 + halfW, metaPadY + 3.8);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(...NAVY);
      doc.text(
        doc.splitTextToSize(cleanText(asset?.responsiblePerson) || '-', halfW - 4)[0] || '-',
        leftX + 4.8,
        metaPadY + 8.1,
      );
      doc.text(cleanText(asset?.status) || 'Aktif', leftX + 7.3 + halfW, metaPadY + 8.1);
      ly = metaPadY + 14;
    }

    // Baris Tindak Lanjut box inside bottom of left column
    const followBoxX = leftX + 2.5;
    const followBoxW = leftW - 5;
    const followWrapped = doc.splitTextToSize(followUpText, followBoxW - 6) as string[];
    const followBoxH = Math.max(22, 11 + Math.min(5, followWrapped.length) * 3.3);
    const followBoxY = Math.max(ly + 1, bodyMaxY - followBoxH - 3.5);

    doc.setFillColor(...(isMatch ? GREEN_SOFT : AMBER_SOFT));
    doc.setDrawColor(...(isMatch ? GREEN_BORDER : AMBER_BORDER));
    doc.setLineWidth(0.3);
    doc.roundedRect(followBoxX, followBoxY, followBoxW, followBoxH, 1.5, 1.5, 'FD');

    doc.setFillColor(...(isMatch ? GREEN : AMBER));
    doc.rect(followBoxX, followBoxY + 0.2, 1.4, followBoxH - 0.4, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    const followTitleColor: [number, number, number] = isMatch ? GREEN_DARK : [146, 64, 14];
    doc.setTextColor(...followTitleColor);
    doc.text('TINDAK LANJUT', followBoxX + 3.6, followBoxY + 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...SLATE_700);
    followWrapped.slice(0, 5).forEach((line, i) => {
      doc.text(line, followBoxX + 3.6, followBoxY + 9.2 + i * 3.25);
    });

    // ---------- RIGHT COLUMN: CATATAN TEMUAN & TINDAK LANJUT ----------
    doc.setFillColor(...WHITE);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.32);
    doc.roundedRect(rightX, bodyTopY, rightW, cardMaxH, 1.8, 1.8, 'FD');
    let ry = drawSectionBar(doc, rightX, bodyTopY, rightW, 'CATATAN TEMUAN & TINDAK LANJUT');
    ry += 3.5;

    // Sub-header: Timeline Kronologis
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...NAVY);
    doc.text('Timeline Kronologis Temuan & Riwayat Aset', rightX + 3.2, ry + 2.2);
    ry += 5;

    // Reserve space at bottom for Bukti Foto Lapangan + Keterangan Tambahan
    const photoBoxH = 44;
    const noteText = cleanText(auditEntry.keterangan) || 'Tidak ada keterangan tambahan yang dicatat.';
    const noteWrapped = doc.splitTextToSize(noteText, rightW - 10) as string[];
    const noteBoxH = Math.max(19, 9 + Math.min(5, noteWrapped.length) * 3.15);
    const noteBoxY = bodyMaxY - noteBoxH - 3.5;
    const photoBoxY = noteBoxY - photoBoxH - 7;
    const timelineMaxY = photoBoxY - 4;

    const railX = rightX + 5.2;
    const contentX = rightX + 9.5;
    const contentW = rightW - 12.5;
    const overflowEvents: TimelineItem[] = [];
    let drawnEvents = 0;

    for (let i = 0; i < timeline.length; i += 1) {
      const ev = timeline[i];
      const detailLines = doc.splitTextToSize(ev.detail, contentW - 2) as string[];
      const titleLines = doc.splitTextToSize(ev.title, contentW - 2) as string[];
      const estH = 6.2 + titleLines.slice(0, 2).length * 3.0 + detailLines.slice(0, 2).length * 2.9 + 2.8;

      if (ry + estH > timelineMaxY && drawnEvents > 0) {
        overflowEvents.push(...timeline.slice(i));
        break;
      }

      // Draw vertical rail to next node if not last drawn
      if (i < timeline.length - 1 && ry + estH + 4 < timelineMaxY) {
        doc.setDrawColor(...SLATE_300);
        doc.setLineWidth(0.3);
        doc.line(railX, ry + 2.5, railX, ry + estH + 1.2);
      }

      // Node dot
      doc.setFillColor(...ev.color);
      doc.circle(railX, ry + 2.4, 1.5, 'F');
      doc.setDrawColor(...WHITE);
      doc.setLineWidth(0.35);
      doc.circle(railX, ry + 2.4, 1.5, 'S');

      // Date & tag line
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.1);
      doc.setTextColor(...SLATE_500);
      doc.text(ev.dateLabel, contentX, ry + 2.9);

      const tagX = contentX + 16;
      const tagW = doc.getTextWidth(ev.tag) + 3.6;
      doc.setFillColor(...ev.color);
      doc.roundedRect(tagX, ry + 0.1, tagW, 3.6, 0.8, 0.8, 'F');
      doc.setTextColor(...WHITE);
      doc.setFontSize(5.1);
      doc.text(ev.tag, tagX + tagW / 2, ry + 2.65, { align: 'center' });

      let ey = ry + 6.4;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.7);
      doc.setTextColor(...SLATE_900);
      titleLines.slice(0, 2).forEach((tl) => {
        doc.text(tl, contentX, ey);
        ey += 3.0;
      });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.2);
      doc.setTextColor(...SLATE_600);
      detailLines.slice(0, 2).forEach((dl) => {
        doc.text(dl, contentX, ey);
        ey += 2.9;
      });

      ry = ey + 2.2;
      drawnEvents += 1;
    }

    if (overflowEvents.length > 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(5.8);
      doc.setTextColor(...NAVY);
      doc.text(
        `+ ${overflowEvents.length} riwayat lainnya dilanjutkan pada halaman lampiran.`,
        contentX,
        Math.min(timelineMaxY + 1, ry + 1.5),
      );
    }

    // Sub-block B: Kotak Bukti Foto Lapangan
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...NAVY);
    doc.text('Bukti Foto Lapangan', rightX + 3.2, photoBoxY - 1.8);

    const pBoxX = rightX + 3.2;
    const pBoxW = rightW - 6.4;
    if (bestPhoto) {
      doc.setFillColor(...SLATE_50);
      doc.setDrawColor(...SLATE_300);
      doc.setLineWidth(0.3);
      doc.roundedRect(pBoxX, photoBoxY, pBoxW, photoBoxH, 1.5, 1.5, 'FD');

      try {
        const props = doc.getImageProperties(bestPhoto.dataUrl);
        const maxImgW = pBoxW - 4;
        const maxImgH = photoBoxH - 9;
        const ratio = props.width && props.height ? props.width / props.height : 4 / 3;
        let iw = maxImgW;
        let ih = iw / ratio;
        if (ih > maxImgH) {
          ih = maxImgH;
          iw = ih * ratio;
        }
        const ix = pBoxX + (pBoxW - iw) / 2;
        const iy = photoBoxY + 2 + (maxImgH - ih) / 2;
        doc.addImage(
          bestPhoto.dataUrl,
          detectImageFormat(bestPhoto.dataUrl),
          ix,
          iy,
          iw,
          ih,
          undefined,
          'FAST',
        );
      } catch {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(6.2);
        doc.setTextColor(...SLATE_500);
        doc.text('Gagal memuat pratinjau foto', pBoxX + pBoxW / 2, photoBoxY + photoBoxH / 2, {
          align: 'center',
        });
      }

      doc.setFillColor(...SLATE_100);
      doc.rect(pBoxX + 0.2, photoBoxY + photoBoxH - 5.6, pBoxW - 0.4, 5.4, 'F');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.7);
      doc.setTextColor(...SLATE_600);
      doc.text(
        doc.splitTextToSize(bestPhoto.label, pBoxW - 4)[0] || bestPhoto.label,
        pBoxX + pBoxW / 2,
        photoBoxY + photoBoxH - 2,
        { align: 'center' },
      );
    } else {
      doc.setFillColor(...SLATE_50);
      doc.setDrawColor(...SLATE_300);
      doc.setLineWidth(0.32);
      doc.setLineDashPattern([1.6, 1.4], 0);
      doc.roundedRect(pBoxX, photoBoxY, pBoxW, photoBoxH, 1.5, 1.5, 'FD');
      doc.setLineDashPattern([], 0);

      // Minimal camera vector mark
      const camCx = pBoxX + pBoxW / 2;
      const camCy = photoBoxY + photoBoxH / 2 - 4;
      doc.setDrawColor(...SLATE_300);
      doc.setLineWidth(0.45);
      doc.roundedRect(camCx - 5.5, camCy - 3.5, 11, 7.5, 1, 1, 'S');
      doc.circle(camCx, camCy + 0.3, 2, 'S');
      doc.rect(camCx - 2.3, camCy - 5, 4.6, 1.5, 'S');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.4);
      doc.setTextColor(...SLATE_500);
      doc.text('Belum ada bukti foto lapangan terlampir', camCx, camCy + 9.5, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.7);
      doc.text('Lampirkan foto fisik aset bila diperlukan saat verifikasi', camCx, camCy + 13, {
        align: 'center',
      });
    }

    // Sub-block C: Keterangan Tambahan
    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.28);
    doc.roundedRect(pBoxX, noteBoxY, pBoxW, noteBoxH, 1.4, 1.4, 'FD');
    doc.setFillColor(...NAVY);
    doc.rect(pBoxX, noteBoxY + 0.2, 1.3, noteBoxH - 0.4, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(...NAVY);
    doc.text('KETERANGAN TAMBAHAN', pBoxX + 3.4, noteBoxY + 4.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(...SLATE_700);
    noteWrapped.slice(0, 5).forEach((line, i) => {
      doc.text(line, pBoxX + 3.4, noteBoxY + 8.3 + i * 3.1);
    });

    // CONTINUATION PAGE(S) FOR REMAINING TIMELINE EVENTS
    if (overflowEvents.length > 0) {
      doc.addPage();
      let cy = drawHeader(doc, {
        logoDataUrl,
        assetCode,
        isMatch,
        docNumber,
        printTimestamp,
        isContinuation: true,
      });
      cy += 6;
      cy = drawSectionBar(doc, MARGIN_X, cy, CONTENT_W, 'LAMPIRAN TIMELINE LENGKAP TEMUAN, MUTASI & PEMELIHARAAN');
      cy += 4;

      for (const ev of overflowEvents) {
        const dLines = doc.splitTextToSize(ev.detail, CONTENT_W - 42) as string[];
        const blockH = Math.max(12, 7.5 + dLines.length * 3.1);
        if (cy + blockH > SIGN_BLOCK_Y - 8) {
          doc.addPage();
          cy = drawHeader(doc, {
            logoDataUrl,
            assetCode,
            isMatch,
            docNumber,
            printTimestamp,
            isContinuation: true,
          });
          cy += 6;
          cy = drawSectionBar(
            doc,
            MARGIN_X,
            cy,
            CONTENT_W,
            'LAMPIRAN TIMELINE LENGKAP TEMUAN, MUTASI & PEMELIHARAAN (LANJUTAN)',
          );
          cy += 4;
        }

        doc.setFillColor(...SLATE_50);
        doc.setDrawColor(...SLATE_200);
        doc.setLineWidth(0.25);
        doc.roundedRect(MARGIN_X, cy, CONTENT_W, blockH, 1.3, 1.3, 'FD');
        doc.setFillColor(...ev.color);
        doc.rect(MARGIN_X, cy + 0.2, 1.5, blockH - 0.4, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(...SLATE_500);
        doc.text(ev.dateLabel, MARGIN_X + 4.5, cy + 5.2);

        const badgeW2 = doc.getTextWidth(ev.tag) + 4;
        doc.setFillColor(...ev.color);
        doc.roundedRect(MARGIN_X + 4.5, cy + 6.8, badgeW2, 3.8, 0.8, 0.8, 'F');
        doc.setTextColor(...WHITE);
        doc.setFontSize(5.2);
        doc.text(ev.tag, MARGIN_X + 4.5 + badgeW2 / 2, cy + 9.45, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4);
        doc.setTextColor(...SLATE_900);
        doc.text(ev.title, MARGIN_X + 35, cy + 5.2);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.6);
        doc.setTextColor(...SLATE_700);
        dLines.forEach((line, li) => {
          doc.text(line, MARGIN_X + 35, cy + 9 + li * 3.1);
        });

        cy += blockH + 2.5;
      }
    }

    // APPROVAL / SIGNATURE BLOCK ON FINAL PAGE
    drawApprovalBlock(doc, {
      auditEntry,
      generatedBy,
      y: SIGN_BLOCK_Y,
    });

    // FOOTER ON EVERY PAGE (Halaman X dari Y)
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p += 1) {
      doc.setPage(p);
      drawFooter(doc, p, totalPages);
    }

    const fileName = `Berita-Acara-Audit-${sanitizeFilePart(assetCode)}-${fmtCompactDate(auditEntry.tanggal)}.pdf`;
    doc.save(fileName);
  });
}
