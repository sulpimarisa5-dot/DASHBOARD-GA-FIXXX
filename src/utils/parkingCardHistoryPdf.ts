import { jsPDF } from 'jspdf';
import { drawMayapadaLogoBadge, MAYAPADA_GREEN_RGB, MAYAPADA_NAVY_RGB } from './pdfBrandLogo';

export interface ParkingHistoryRow {
  tanggal: string;
  jenis: string;
  noKartu: string;
  serah: string;
  terima: string;
  status: string;
  catatan: string;
  ttdSerah?: string;
  ttdTerima?: string;
  mode?: string;
  variant?: 'karyawan' | 'akses';
  unit?: string;
  tanggalPermintaan?: string;
  idKaryawan?: string;
  namaLengkap?: string;
  unitBagian?: string;
  nomorHubungi?: string;
  platNomor?: string;
  stnk?: string;
}

const NAVY = MAYAPADA_NAVY_RGB;
const GREEN = MAYAPADA_GREEN_RGB;
const PALE: [number, number, number] = [232, 245, 238];
const BORDER: [number, number, number] = [203, 213, 225];
const TEXT: [number, number, number] = [30, 41, 59];
const MUTED: [number, number, number] = [100, 116, 139];

function header(doc: jsPDF, logoDataUrl?: string | null, subtitle = 'Riwayat Registrasi Kartu Parkir') {
  doc.setFillColor(...PALE);
  doc.rect(0, 0, 297, 30, 'F');
  drawMayapadaLogoBadge(doc, { x: 10, y: 5, width: 42, height: 18, radius: 2, dataUrl: logoDataUrl });
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('Mayapada Hospital Kuningan', 58, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(...TEXT);
  doc.text(subtitle, 58, 21);
  doc.setFillColor(...GREEN);
  doc.rect(0, 30, 297, 1.4, 'F');
  doc.setFillColor(...NAVY);
  doc.rect(0, 31.4, 297, 0.7, 'F');
}

export function buildParkingCardHistoryPdf(jenis: string, noKartu: string, rows: ParkingHistoryRow[], logoDataUrl?: string | null) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  const sorted = [...rows];
  const latest = sorted[sorted.length - 1] || { tanggal: '-', jenis, noKartu, serah: '-', terima: '-', status: '-', catatan: '-' };
  const kehilangan = sorted.flatMap((r) => {
    const m = [...(r.catatan || '').matchAll(/Kehilangan\s*(\d+)\s*:\s*([^,|]+)/gi)];
    return m.map((x) => ({ tanggal: r.tanggal, title: `Kehilangan ${x[1]}`, detail: x[2].trim() }));
  });

  const isAkses = latest.variant === 'akses';
  const subtitle = isAkses ? 'Riwayat Registrasi Kartu Akses' : 'Riwayat Registrasi Kartu Parkir';
  header(doc, logoDataUrl, subtitle);
  const leftX = 10, leftW = 136, rightX = 151, rightW = 136, top = 38;
  // Left detail card, exactly 13 rows
  const isKaryawan = latest.variant === 'karyawan' || Boolean(latest.idKaryawan);
  const stnkImg = [...sorted].reverse().find((r) => r.stnk)?.stnk || '';
  const detail: Array<[string, string, string?]> = isKaryawan ? [
    ['Tanggal Permintaan', latest.tanggalPermintaan || latest.tanggal || '-'],
    ['ID Karyawan / NIK', latest.idKaryawan || '-'],
    ['Nama Lengkap', latest.namaLengkap || latest.terima || '-'],
    ['Unit Bagian', latest.unitBagian || '-'],
    ['Nomor Yang Bisa Dihubungi', latest.nomorHubungi || '-'],
    ['Jenis Kendaraan', jenis || latest.jenis || '-'],
    ['Plat Nomor', latest.platNomor || '-'],
    ['Nomor Kartu', noKartu || latest.noKartu || '-'],
    ['Lampiran Foto STNK', stnkImg ? '' : '-', stnkImg],
  ] : isAkses ? [
    ['Tanggal Serah Terima', latest.tanggal || '-'],
    ['Unit', latest.unit || jenis || latest.jenis || '-'],
    ['No. Kartu', noKartu || latest.noKartu || '-'],
    ['Nama Pihak Serah', latest.serah || '-'],
    ['Nama Pihak Penerima', latest.terima || '-'],
    ['Status', latest.status || '-'],
    ['Catatan', latest.catatan || '-'],
  ] : [
    ['Tanggal Serah Terima', latest.tanggal || '-'],
    ['Jenis Kendaraan', jenis || latest.jenis || '-'],
    ['Nomor Kartu', noKartu || latest.noKartu || '-'],
    ['Status Kartu', latest.status || '-'],
    ['Jenis Registrasi', latest.mode || (kehilangan.length ? 'Kehilangan' : 'Penambahan')],
    ['Catatan', latest.catatan || '-'],
  ];
  let y = top;
  detail.forEach(([label, value, img], i) => {
    const h = label === 'Lampiran Foto STNK' ? 42 : img !== undefined ? 22 : 9.2;
    doc.setDrawColor(...BORDER); doc.setLineWidth(0.25);
    doc.setFillColor(...PALE); doc.rect(leftX, y, 48, h, 'FD');
    doc.setFillColor(255, 255, 255); doc.rect(leftX + 48, y, leftW - 48, h, 'FD');
    doc.setTextColor(...TEXT); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
    doc.text(doc.splitTextToSize(label, 44), leftX + 3, y + 5.8);
    doc.setFont('helvetica', 'normal');
    if (img) {
      try {
        const props = doc.getImageProperties(img);
        const maxW = leftW - 54, maxH = h - 4;
        const scale = Math.min(maxW / props.width, maxH / props.height);
        const w = props.width * scale, ih = props.height * scale;
        doc.addImage(img, props.fileType || 'PNG', leftX + 48 + (leftW - 48 - w) / 2, y + (h - ih) / 2, w, ih, undefined, 'FAST');
      } catch { doc.text('-', leftX + 51, y + 5.8); }
    } else {
      doc.text(doc.splitTextToSize(value || '-', leftW - 54).slice(0, 2), leftX + 51, y + 5.8);
    }
    y += h;
    void i;
  });

  // Nama dan tanda tangan di bawah Catatan: kiri pihak serah, kanan pihak penerima
  const sigH = isKaryawan ? 0 : 34, colW = leftW / 2;
  [['Nama dan tanda tangan pihak serah', latest.serah, latest.ttdSerah], ['Nama dan tanda tangan pihak penerima', latest.terima, latest.ttdTerima]].forEach(([label, name, img], i) => { if (isKaryawan) return;
    const x = leftX + i * colW;
    doc.setDrawColor(...BORDER); doc.setLineWidth(0.25);
    doc.setFillColor(255,255,255); doc.rect(x, y, colW, sigH, 'FD');
    doc.setTextColor(...TEXT); doc.setFont('helvetica','bold'); doc.setFontSize(8.5);
    doc.text(doc.splitTextToSize(label as string, colW - 6), x + 3, y + 5.5);
    if (img) { try { doc.addImage(img as string, 'PNG', x + 8, y + 9, colW - 16, 16, undefined, 'FAST'); } catch {} }
    doc.setFont('helvetica','normal'); doc.text((name as string) || '-', x + 3, y + sigH - 3.5);
  });
  y += sigH;

  // Right timeline card
  const cardH = y - top;
  doc.setDrawColor(...BORDER); doc.setFillColor(255, 255, 255);
  doc.roundedRect(rightX, top, rightW, cardH, 2, 2, 'FD');
  doc.setFillColor(...PALE); doc.roundedRect(rightX, top, rightW, 11, 2, 2, 'F');
  doc.rect(rightX, top + 8, rightW, 3, 'F');
  doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
  doc.text('Riwayat Kehilangan Kartu', rightX + 5, top + 7.5);

  const events = sorted.length
    ? sorted.map((r, i) => ({
        tanggal: r.tanggal || '-',
        title: i === 0 ? (isAkses ? 'Registrasi Awal Kartu Akses' : 'Registrasi Awal Kartu Parkir') : (r.catatan && r.catatan !== '-' ? 'Registrasi Kehilangan Kartu' : (isAkses ? 'Registrasi Kartu Akses' : 'Registrasi Kartu Parkir')),
        lines: [`${r.jenis || jenis} · ${r.noKartu || noKartu} · ${r.status || '-'}`, `Pihak Serah: ${r.serah || '-'}`, `Pihak Penerima: ${r.terima || '-'}`, ...(r.catatan && r.catatan !== '-' ? [r.catatan] : [])],
      }))
    : [{ tanggal: '-', title: 'Belum ada riwayat', lines: [isAkses ? 'Belum ada data registrasi kartu akses.' : 'Belum ada data registrasi kartu parkir.'] }];

  let ty = top + 19;
  const lineX = rightX + 34;
  events.forEach((ev, idx) => {
    const wrapped = ev.lines.flatMap((l) => doc.splitTextToSize(l, rightW - 48));
    const blockH = Math.max(16, 7 + wrapped.length * 4.2);
    if (ty + blockH > top + cardH - 4) {
      doc.addPage('a4', 'landscape'); header(doc, logoDataUrl, subtitle);
      doc.setDrawColor(...BORDER); doc.setFillColor(255, 255, 255);
      doc.roundedRect(rightX, top, rightW, cardH, 2, 2, 'FD');
      doc.setFillColor(...PALE); doc.roundedRect(rightX, top, rightW, 11, 2, 2, 'F'); doc.rect(rightX, top + 8, rightW, 3, 'F');
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
      doc.text('Riwayat Kehilangan Kartu (lanjutan)', rightX + 5, top + 7.5);
      ty = top + 19;
    }
    doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text(ev.tanggal, rightX + 4, ty + 3.5);
    if (idx < events.length - 1) { doc.setDrawColor(...BORDER); doc.setLineWidth(0.35); doc.line(lineX, ty + 5, lineX, ty + blockH); }
    doc.setFillColor(...GREEN); doc.circle(lineX, ty + 2.8, 1.7, 'F');
    doc.setFillColor(255, 255, 255); doc.circle(lineX, ty + 2.8, 0.65, 'F');
    doc.setTextColor(...TEXT); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    doc.text(ev.title, lineX + 6, ty + 3.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
    doc.text(wrapped, lineX + 6, ty + 8.5);
    ty += blockH + 3;
  });

  doc.setTextColor(...MUTED); doc.setFontSize(7.5);
  doc.text('Dokumen ini dicetak dari Dashboard GA Mayapada Hospital Kuningan.', 10, 203);
  return doc;
}

export function downloadParkingCardHistoryPdf(jenis: string, noKartu: string, rows: ParkingHistoryRow[]) {
  const isAkses = rows.some((r) => r.variant === 'akses'); buildParkingCardHistoryPdf(jenis, noKartu, rows).save(`Riwayat-Registrasi-Kartu-${isAkses ? 'Akses' : 'Parkir'}-${jenis}-${noKartu.replace(/\s+/g, '-')}.pdf`);
}
