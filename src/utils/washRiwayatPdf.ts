import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { VehicleWashScheduleRecord } from '../types/erp';
import {
  drawMayapadaHeaderBanner,
  MAYAPADA_NAVY_RGB,
  withMayapadaLogo,
} from './pdfBrandLogo';

const SLOT_LABELS: Record<string, string> = {
  frontSeat: 'Bangku Penumpang Bagian Depan',
  frontDoor: 'Pintu Penumpang Bagian Depan',
  middleSeat: 'Bangku Penumpang Bagian Tengah',
  middleDoorPocketRight: 'Saku Pintu Penumpang Bagian Tengah (Kanan)',
  middlePocketLeft: 'Saku Penumpang Bagian Tengah (Kiri)',
  rearSeat: 'Bangku Penumpang Bagian Belakang',
  rearDoorPocketRight: 'Saku Pintu Penumpang Belakang (Kanan)',
  rearDoorPocketLeft: 'Saku Pintu Penumpang Belakang (Kiri)',
  exteriorRight: 'Area Luar Sisi Kanan',
  glassRight: 'Kaca Sisi Kanan',
  exteriorLeft: 'Area Luar Sisi Kiri',
  glassLeft: 'Kaca Sisi Kiri',
  exteriorFront: 'Area Luar Bagian Depan',
  glassFront: 'Kaca Bagian Depan',
  exteriorRear: 'Area Luar Bagian Belakang',
  glassRear: 'Kaca Bagian Belakang',
  exteriorRoof: 'Area Luar Atap Kendaraan',
  motorLeft: 'Sisi Kiri',
  motorRight: 'Sisi Kanan',
  motorFront: 'Sisi Depan',
  motorBack: 'Sisi Belakang',
  motorTrunk: 'Bagasi Jok Motor',
};

function fmtDate(iso?: string): string {
  if (!iso) return '-';
  const d = iso.slice(0, 10).split('-');
  if (d.length !== 3) return iso;
  return `${d[2]}/${d[1]}/${d[0].slice(2)}`;
}

function fmtDateTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
}

function formatWashTypePdf(washType?: string): string {
  const norm = (washType || '').trim().toUpperCase();
  if (norm === 'M1') return 'M1 (Mingguan 1)';
  if (norm === 'M2') return 'M2 (Mingguan 2)';
  if (norm === 'M3') return 'M3 (Mingguan 3)';
  if (norm === 'M4') return 'M4 (Mingguan 4)';
  if (norm === 'R' || norm === 'RUTIN') return 'R (Rutin 1x Perbulan)';
  return washType || '-';
}

/**
 * Export PDF riwayat pencucian per plat: isian sama dengan format Excel
 * (Tanggal Pencucian, Kendaraan, Lokasi, Jenis Pencucian, Tanggal & Jam
 * Realisasi, Driver, Status) ditambah foto realisasi dan isian petugas.
 */
export function exportWashRiwayatPdf(
  plateNumber: string,
  records: VehicleWashScheduleRecord[],
  statusLabel: (w: VehicleWashScheduleRecord) => string,
): void {
  withMayapadaLogo((logoDataUrl) => {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 28;
  const usable = pageWidth - margin * 2;

  const { textStartX } = drawMayapadaHeaderBanner(doc, {
    width: pageWidth,
    height: 60,
    accentHeight: 4,
    badgeX: 24,
    badgeY: 11,
    badgeWidth: 122,
    badgeHeight: 38,
    badgeRadius: 6,
    badgeGap: 14,
    dataUrl: logoDataUrl,
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(255, 255, 255);
  doc.text(`Riwayat Pencucian ${plateNumber}`, textStartX, 27);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(226, 232, 240);
  doc.text('Mayapada Hospital Kuningan — General Affairs', textStartX, 45);

  autoTable(doc, {
    startY: 80,
    head: [[
      'Tanggal Pencucian',
      'Kendaraan',
      'Lokasi',
      'Jenis Pencucian',
      'Tanggal & Jam Realisasi',
      'Driver',
      'Status',
    ]],
    body: records.map((w) => [
      fmtDate(w.washDate),
      `${w.plateNumber} ${w.vehicleName}`.trim(),
      w.location || '-',
      formatWashTypePdf(w.washType),
      fmtDateTime(w.realization?.updatedAt),
      w.realization?.driverName || w.pic || '-',
      statusLabel(w),
    ]),
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 4, lineColor: [203, 213, 225], lineWidth: 0.4 },
    headStyles: { fillColor: MAYAPADA_NAVY_RGB, textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  let y =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120;
  y += 18;

  for (const w of records) {
    const photos = Object.entries(w.realization?.photos ?? {}).filter(
      ([, p]) => p?.dataUrl?.startsWith('data:image/'),
    );
    if (y > pageHeight - 90) {
      doc.addPage('a4', 'landscape');
      y = 36;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(11, 44, 95);
    doc.text(
      `${w.plateNumber} ${w.vehicleName} — ${fmtDate(w.washDate)} — ${formatWashTypePdf(w.washType)} — ${statusLabel(w)}`,
      margin,
      y,
    );
    y += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    const isian = [
      `Lokasi: ${w.location || '-'}`,
      `Tanggal & Jam Realisasi: ${fmtDateTime(w.realization?.updatedAt)}`,
      `Nama Driver: ${w.realization?.driverName || w.pic || '-'}`,
      `Nama Petugas: ${w.realization?.officerName || '-'}`,
      `Keterangan: ${w.realization?.notes || w.notes || '-'}`,
      `Foto tersimpan: ${photos.length} foto`,
    ];
    for (const line of isian) {
      doc.text(line, margin, y);
      y += 12;
    }
    y += 4;

    const cols = 4;
    const cellW = usable / cols;
    const imgH = 92;
    photos.forEach(([key, photo], idx) => {
      const col = idx % cols;
      if (col === 0 && idx > 0) y += imgH + 22;
      if (y + imgH + 18 > pageHeight - margin) {
        doc.addPage('a4', 'landscape');
        y = 36;
      }
      const x = margin + col * cellW;
      try {
        const fmt = photo.dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(photo.dataUrl, fmt, x + 3, y, cellW - 6, imgH);
      } catch {
        doc.setFontSize(7);
        doc.text('(foto tidak dapat ditampilkan)', x + 4, y + 20);
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(51, 65, 85);
      doc.text(SLOT_LABELS[key] ?? key, x + 3, y + imgH + 11, { maxWidth: cellW - 6 });
    });
    if (photos.length > 0) y += imgH + 30;

    const sig = w.realization?.officerSignatureData;
    if (sig?.startsWith('data:image/')) {
      if (y + 70 > pageHeight - margin) {
        doc.addPage('a4', 'landscape');
        y = 36;
      }
      doc.setFontSize(8.5);
      doc.text('Paraf Digital Petugas:', margin, y);
      try {
        const fmt = sig.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(sig, fmt, margin, y + 6, 110, 52);
      } catch {
        // abaikan paraf yang tidak dapat dirender
      }
      y += 72;
    }
    y += 10;
  }

  doc.save(`Riwayat-Pencucian-${plateNumber.replace(/\s+/g, '-')}.pdf`);
  });
}
