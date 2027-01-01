import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import {
  drawMayapadaLogoBadge,
  loadMayapadaLogoDataUrl,
  MAYAPADA_GREEN_RGB,
  MAYAPADA_NAVY_RGB,
} from './pdfBrandLogo';
import { syncKvValueToCloud } from './realtimeSync';

export type PdfPaperSize = 'a4' | 'f4';
export type PdfOrientation = 'portrait' | 'landscape';
export type SignatureInputMode = 'upload' | 'draw';

export interface SignatureSlotConfig {
  mode: SignatureInputMode;
  rawImage: string;
  processedImage: string;
  removeWhiteBg: boolean;
  heightMm: number;
  updatedAtMs?: number;
}

export interface PdfSignatureConfig {
  hospitalName: string;
  unitName: string;
  address: string;
  reportTitle: string;
  documentNumber: string;
  footerNote: string;
  inspectorName: string;
  inspectorTitle: string;
  approverName: string;
  approverTitle: string;
  signCityDate: string;
  paperSize: PdfPaperSize;
  orientation: PdfOrientation;
  showQrVerification: boolean;
  showComplianceSummary: boolean;
  showEvidencePhotos: boolean;
  slot1: SignatureSlotConfig;
  slot2: SignatureSlotConfig;
  updatedAtMs?: number;
}

const STORAGE_KEY = 'mhkn_ga_pdf_signature_config_v1';
export const PDF_SIGNATURE_STORAGE_KEY = STORAGE_KEY;

export function formatIndonesianTodayDate(d: Date = new Date()): string {
  const formatted = d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return `Jakarta, ${formatted}`;
}

export function getDefaultPdfSignatureConfig(): PdfSignatureConfig {
  return {
    hospitalName: 'Mayapada Hospital Kuningan',
    unitName: 'GA Operations',
    address: 'Jl. H. R. Rasuna Said Kav. C-18, Karet Kuningan, Jakarta Selatan 12940',
    reportTitle: '',
    documentNumber: 'FRM-GA-MHKN-001',
    footerNote: 'Dokumen Operasional Resmi — Mayapada Hospital Kuningan · GA Operations',
    inspectorName: 'Petugas Pemeriksa GA',
    inspectorTitle: 'Staff Operasional GA / NIP. -',
    approverName: 'Koordinator General Affairs',
    approverTitle: 'Koordinator GA / NIP. -',
    signCityDate: formatIndonesianTodayDate(),
    paperSize: 'a4',
    orientation: 'portrait',
    showQrVerification: true,
    showComplianceSummary: true,
    showEvidencePhotos: true,
    slot1: {
      mode: 'draw',
      rawImage: '',
      processedImage: '',
      removeWhiteBg: true,
      heightMm: 22,
    },
    slot2: {
      mode: 'draw',
      rawImage: '',
      processedImage: '',
      removeWhiteBg: true,
      heightMm: 22,
    },
  };
}

export function loadPdfSignatureConfig(): PdfSignatureConfig {
  const defaults = getDefaultPdfSignatureConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PdfSignatureConfig>;
    return {
      ...defaults,
      ...parsed,
      slot1: { ...defaults.slot1, ...(parsed.slot1 ?? {}) },
      slot2: { ...defaults.slot2, ...(parsed.slot2 ?? {}) },
    };
  } catch {
    return defaults;
  }
}

export function savePdfSignatureConfig(config: PdfSignatureConfig, emitSyncEvent = true): void {
  if (typeof window === 'undefined') return;
  // Gabung dengan config tersimpan: save basi tidak menghapus TTD slot
  // lain / mengganti tanggal tanda tangan yang sudah tersimpan.
  const stored = loadPdfSignatureConfig();
  const hasStored = Boolean(window.localStorage.getItem(STORAGE_KEY));
  const nowMs = Date.now();
  const mergeSlot = (incoming: SignatureSlotConfig, storedSlot: SignatureSlotConfig): SignatureSlotConfig => {
    const incomingHasImage = Boolean(incoming.rawImage || incoming.processedImage);
    const storedHasImage = Boolean(storedSlot.rawImage || storedSlot.processedImage);
    if (hasStored && storedHasImage && !incomingHasImage) return storedSlot;
    if (hasStored && (storedSlot.updatedAtMs ?? 0) > (incoming.updatedAtMs ?? 0) &&
        storedSlot.rawImage !== incoming.rawImage) return storedSlot;
    const changed = incoming.rawImage !== storedSlot.rawImage || incoming.processedImage !== storedSlot.processedImage;
    return { ...incoming, updatedAtMs: changed || !incoming.updatedAtMs ? nowMs : incoming.updatedAtMs };
  };
  const merged: PdfSignatureConfig = {
    ...config,
    signCityDate: hasStored && stored.signCityDate && config.signCityDate === formatIndonesianTodayDate() && stored.signCityDate !== config.signCityDate && (config.updatedAtMs ?? 0) <= (stored.updatedAtMs ?? 0)
      ? stored.signCityDate
      : config.signCityDate,
    slot1: mergeSlot(config.slot1, stored.slot1),
    slot2: mergeSlot(config.slot2, stored.slot2),
    updatedAtMs: nowMs,
  };
  config = merged;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Kuota lokal penuh: tetap sinkronkan ke cloud di bawah.
  }
  if (emitSyncEvent) {
    syncKvValueToCloud(STORAGE_KEY, config, 'pdf-signature-settings');
    window.dispatchEvent(
      new CustomEvent('mhkn-ga-data-mutated', {
        detail: { source: 'pdf-signature-settings', at: Date.now() },
      }),
    );
  }
}

export function resetPdfSignatureConfig(): PdfSignatureConfig {
  const defaults = getDefaultPdfSignatureConfig();
  const nowMs = Date.now();
  defaults.updatedAtMs = nowMs;
  defaults.slot1.updatedAtMs = nowMs;
  defaults.slot2.updatedAtMs = nowMs;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
    } catch {
      // Kuota lokal penuh: tetap sinkronkan ke cloud di bawah.
    }
    syncKvValueToCloud(STORAGE_KEY, defaults, 'pdf-signature-reset');
    window.dispatchEvent(
      new CustomEvent('mhkn-ga-data-mutated', {
        detail: { source: 'pdf-signature-reset', at: Date.now() },
      }),
    );
  }
  return defaults;
}

/**
 * Removes near-white background pixels from an uploaded signature image
 * so the signature blends seamlessly & transparently on PDF pages.
 */
export function removeWhiteBackgroundFromDataUrl(
  dataUrl: string,
  threshold = 228,
): Promise<string> {
  return new Promise((resolve) => {
    if (!dataUrl || typeof window === 'undefined') {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a === 0) continue;
        const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
        const maxDiff = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
        // Near-white neutral pixel -> transparent with soft edge feathering
        if (luminance >= threshold && maxDiff < 32) {
          data[i + 3] = 0;
        } else if (luminance >= threshold - 38 && maxDiff < 28) {
          const factor = (threshold - luminance) / 38;
          data[i + 3] = Math.round(a * Math.max(0, Math.min(1, factor)));
        }
      }
      ctx.putImageData(imageData, 0, 0);
      resolve(autoTrimCanvasToDataUrl(canvas, 10) || canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Automatically trims transparent margins around drawn/processed signature strokes
 * so the resulting PNG fits cleanly and proportionally inside PDF signature boxes.
 */
export function autoTrimCanvasToDataUrl(canvas: HTMLCanvasElement, padding = 10): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const { width, height } = canvas;
  if (width === 0 || height === 0) return '';

  const imgData = ctx.getImageData(0, 0, width, height);
  const pixels = imgData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = pixels[(y * width + x) * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return '';
  }

  const cropX = Math.max(0, minX - padding);
  const cropY = Math.max(0, minY - padding);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + padding * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + padding * 2);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, cropW);
  outCanvas.height = Math.max(1, cropH);
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return canvas.toDataURL('image/png');

  outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return outCanvas.toDataURL('image/png');
}

function getImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 200, height: img.naturalHeight || 80 });
    img.onerror = () => resolve({ width: 200, height: 80 });
    img.src = dataUrl;
  });
}

export interface DivisionChecklistPdfRow {
  groupTitle: string;
  itemNumber: string;
  itemLabel: string;
  pagiStatus: string;
  siangStatus: string;
  malamStatus: string;
  notes: string;
  photos: Array<{ shiftLabel: string; dataUrl: string; fileName: string }>;
}

export interface ExportDivisionChecklistPdfInput {
  divisionLabel: string;
  defaultTitle: string;
  dateIso: string;
  areaOrUnit: string;
  officerPagi: string;
  officerSiang: string;
  officerMalam: string;
  compliancePct: number;
  totalItems: number;
  sesuaiCount: number;
  temuanCount: number;
  naCount: number;
  rows: DivisionChecklistPdfRow[];
  config?: PdfSignatureConfig;
}

export async function exportDivisionChecklistToPdf(
  input: ExportDivisionChecklistPdfInput,
): Promise<void> {
  const cfg = input.config ?? loadPdfSignatureConfig();

  // F4 = 215mm x 330mm, A4 = 210mm x 297mm
  const format: 'a4' | [number, number] = cfg.paperSize === 'f4' ? [215, 330] : 'a4';
  const doc = new jsPDF({
    orientation: cfg.orientation,
    unit: 'mm',
    format,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const resolvedTitle = cfg.reportTitle.trim() || input.defaultTitle;

  // --- KOP SURAT RESMI ---
  const logoDataUrl = await loadMayapadaLogoDataUrl();
  doc.setFillColor(...MAYAPADA_NAVY_RGB);
  doc.roundedRect(marginX, 10, contentWidth, 24, 4, 4, 'F');
  doc.setFillColor(...MAYAPADA_GREEN_RGB);
  doc.rect(marginX + 3, 32.5, contentWidth - 6, 1.5, 'F');

  const logoBadgeX = marginX + 3.5;
  const logoBadgeY = 14;
  const logoBadgeW = 46;
  const logoBadgeH = 15.5;
  drawMayapadaLogoBadge(doc, {
    x: logoBadgeX,
    y: logoBadgeY,
    width: logoBadgeW,
    height: logoBadgeH,
    radius: 2.4,
    dataUrl: logoDataUrl,
  });
  const textStartX = logoBadgeX + logoBadgeW + 4.5;
  const titleMaxW = Math.max(40, pageWidth - marginX - 48 - textStartX);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(cfg.hospitalName || 'Mayapada Hospital Kuningan', textStartX, 17.5, {
    maxWidth: titleMaxW,
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(167, 243, 208);
  doc.text(cfg.unitName || 'GA Operations', textStartX, 23, { maxWidth: titleMaxW });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(226, 232, 240);
  doc.text(cfg.address || '', textStartX, 28.5, { maxWidth: titleMaxW });

  // Right document metadata inside header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(`No. Dok: ${cfg.documentNumber || '-'}`, pageWidth - marginX - 5, 17.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Tanggal: ${input.dateIso}`, pageWidth - marginX - 5, 23, { align: 'right' });
  doc.text(`Bagian: ${input.divisionLabel}`, pageWidth - marginX - 5, 28.5, { align: 'right' });

  // Document Title Banner
  let cursorY = 41;
  doc.setTextColor(11, 44, 95);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(resolvedTitle, marginX, cursorY);

  cursorY += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Area / Unit / Lokasi: ${input.areaOrUnit || '-'}   |   Shift Pagi: ${input.officerPagi || '-'}   |   Shift Siang: ${input.officerSiang || '-'}   |   Shift Malam: ${input.officerMalam || '-'}`,
    marginX,
    cursorY,
    { maxWidth: contentWidth },
  );
  cursorY += 6;

  // Optional Compliance Summary Box
  if (cfg.showComplianceSummary) {
    doc.setFillColor(240, 248, 255);
    doc.setDrawColor(191, 219, 254);
    doc.roundedRect(marginX, cursorY, contentWidth, 16, 3, 3, 'FD');

    const colW = contentWidth / 5;
    const stats = [
      { label: 'Skor Kepatuhan', value: `${input.compliancePct}%`, color: [0, 140, 75] as const },
      { label: 'Total Item', value: String(input.totalItems), color: [11, 44, 95] as const },
      { label: 'Sesuai / Aman', value: String(input.sesuaiCount), color: [22, 163, 74] as const },
      { label: 'Temuan', value: String(input.temuanCount), color: [220, 38, 38] as const },
      { label: 'N/A', value: String(input.naCount), color: [100, 116, 139] as const },
    ];
    stats.forEach((st, idx) => {
      const cx = marginX + colW * idx + colW / 2;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(st.label, cx, cursorY + 5.5, { align: 'center' });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(st.color[0], st.color[1], st.color[2]);
      doc.text(st.value, cx, cursorY + 12.5, { align: 'center' });
    });
    cursorY += 20;
  }

  // Main Checklist Table (per shift)
  const headCols = cfg.showEvidencePhotos
    ? ['No', 'Kelompok / Sub-Modul', 'Item Pemeriksaan', 'Pagi', 'Siang', 'Malam', 'Keterangan / Temuan', 'Foto']
    : ['No', 'Kelompok / Sub-Modul', 'Item Pemeriksaan', 'Pagi', 'Siang', 'Malam', 'Keterangan / Temuan'];

  const bodyRows = input.rows.map((r) => {
    const base = [
      r.itemNumber,
      r.groupTitle,
      r.itemLabel,
      r.pagiStatus || '-',
      r.siangStatus || '-',
      r.malamStatus || '-',
      r.notes || '-',
    ];
    if (cfg.showEvidencePhotos) {
      base.push(r.photos.length > 0 ? `${r.photos.length} Foto` : '-');
    }
    return base;
  });

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 20 },
    head: [headCols],
    body: bodyRows.length > 0 ? bodyRows : [headCols.map(() => '-')],
    theme: 'grid',
    styles: {
      fontSize: cfg.orientation === 'landscape' ? 7.8 : 7.2,
      cellPadding: 2.3,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
      overflow: 'linebreak',
      valign: 'middle',
    },
    headStyles: {
      fillColor: [11, 44, 95],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: cfg.orientation === 'landscape' ? 42 : 30, fontStyle: 'bold' },
      3: { cellWidth: 16, halign: 'center' },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 16, halign: 'center' },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  let finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cursorY + 40;

  // Optional Evidence Photos Gallery
  if (cfg.showEvidencePhotos) {
    const allPhotos = input.rows.flatMap((r) =>
      r.photos.map((p) => ({
        caption: `${r.itemNumber}. ${r.itemLabel.slice(0, 48)} (${p.shiftLabel})`,
        dataUrl: p.dataUrl,
      })),
    );
    if (allPhotos.length > 0) {
      if (finalY + 46 > pageHeight - 24) {
        doc.addPage();
        finalY = 16;
      } else {
        finalY += 8;
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(11, 44, 95);
      doc.text('LAMPIRAN FOTO BUKTI LAPANGAN', marginX, finalY);
      finalY += 4;

      const cols = cfg.orientation === 'landscape' ? 4 : 3;
      const gap = 4;
      const boxW = (contentWidth - gap * (cols - 1)) / cols;
      const boxH = 30;

      for (let i = 0; i < Math.min(allPhotos.length, 12); i += 1) {
        const colIdx = i % cols;
        if (colIdx === 0 && i > 0) {
          finalY += boxH + 10;
          if (finalY + boxH + 12 > pageHeight - 20) {
            doc.addPage();
            finalY = 16;
          }
        }
        const px = marginX + colIdx * (boxW + gap);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(px, finalY, boxW, boxH, 2, 2, 'S');
        try {
          const ph = allPhotos[i];
          const imgFmt = ph.dataUrl.includes('image/jpeg') || ph.dataUrl.includes('image/jpg') ? 'JPEG' : 'PNG';
          doc.addImage(ph.dataUrl, imgFmt, px + 1, finalY + 1, boxW - 2, boxH - 2, undefined, 'FAST');
        } catch {
          // ignore invalid image
        }
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(71, 85, 105);
        doc.text(allPhotos[i].caption, px, finalY + boxH + 3.5, { maxWidth: boxW });
      }
      finalY += boxH + 10;
    }
  }

  // --- SIGNATURE & QR VERIFICATION SECTION ---
  const maxSigH = Math.max(cfg.slot1.heightMm || 22, cfg.slot2.heightMm || 22, 20);
  const sigBlockHeight = maxSigH + 34;
  if (finalY + sigBlockHeight > pageHeight - 18) {
    doc.addPage();
    finalY = 18;
  } else {
    finalY += 10;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(cfg.signCityDate || formatIndonesianTodayDate(), pageWidth - marginX, finalY, { align: 'right' });
  finalY += 6;

  const qrAreaWidth = cfg.showQrVerification ? 32 : 0;
  const sigColumnW = (contentWidth - qrAreaWidth - 10) / 2;

  const drawSigSlot = async (
    x: number,
    y: number,
    w: number,
    heading: string,
    fullName: string,
    titleOrNip: string,
    slot: SignatureSlotConfig,
  ) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(11, 44, 95);
    doc.text(heading, x + w / 2, y, { align: 'center' });

    const imgUrl = slot.processedImage || slot.rawImage;
    const targetH = Math.max(12, Math.min(40, slot.heightMm || 22));
    if (imgUrl && imgUrl.startsWith('data:image/')) {
      try {
        const dims = await getImageDimensions(imgUrl);
        const ratio = dims.width / Math.max(1, dims.height);
        let drawH = targetH;
        let drawW = drawH * ratio;
        if (drawW > w - 10) {
          drawW = w - 10;
          drawH = drawW / Math.max(0.2, ratio);
        }
        const imgX = x + (w - drawW) / 2;
        const imgY = y + 3 + Math.max(0, (maxSigH - drawH) / 2);
        const fmt = imgUrl.includes('image/jpeg') || imgUrl.includes('image/jpg') ? 'JPEG' : 'PNG';
        doc.addImage(imgUrl, fmt, imgX, imgY, drawW, drawH, undefined, 'FAST');
      } catch {
        // skip malformed signature image
      }
    }

    const lineY = y + maxSigH + 7;
    doc.setDrawColor(148, 163, 184);
    doc.line(x + 8, lineY, x + w - 8, lineY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(fullName || '-', x + w / 2, lineY + 4.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(titleOrNip || '', x + w / 2, lineY + 8.5, { align: 'center' });
  };

  await drawSigSlot(
    marginX,
    finalY,
    sigColumnW,
    'Petugas Pemeriksa,',
    cfg.inspectorName,
    cfg.inspectorTitle,
    cfg.slot1,
  );

  await drawSigSlot(
    marginX + sigColumnW + 10,
    finalY,
    sigColumnW,
    'Mengetahui / Koordinator GA,',
    cfg.approverName,
    cfg.approverTitle,
    cfg.slot2,
  );

  if (cfg.showQrVerification) {
    try {
      const qrText = [
        cfg.hospitalName,
        resolvedTitle,
        `Dok: ${cfg.documentNumber}`,
        `Tgl: ${input.dateIso}`,
        `Skor: ${input.compliancePct}%`,
        `Pemeriksa: ${cfg.inspectorName}`,
      ].join(' | ');
      const qrDataUrl = await QRCode.toDataURL(qrText, {
        width: 180,
        margin: 1,
        color: { dark: '#0B2C5F', light: '#FFFFFF' },
      });
      const qrX = pageWidth - marginX - 26;
      const qrY = finalY + 2;
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, 24, 24);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Verifikasi Digital', qrX + 12, qrY + 27.5, { align: 'center' });
    } catch {
      // ignore QR fallback
    }
  }

  // Footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(cfg.footerNote || 'Mayapada Hospital Kuningan — GA Operations', marginX, pageHeight - 7.5);
    doc.text(`Halaman ${p} / ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
  }

  const slug = input.divisionLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`Checklist-${slug}-${input.dateIso}.pdf`);
}
