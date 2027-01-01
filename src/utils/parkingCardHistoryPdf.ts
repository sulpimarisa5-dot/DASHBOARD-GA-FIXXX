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
  sortKey?: string;
  catatanDetail?: string;
  currentStatus?: string;
  currentCatatan?: string;
  eventOrder?: number;
  kehilanganEntries?: Array<{index:number;value:string}>;
  tindakanHistory?: Array<{ tanggal?: string; status?: string; catatan?: string; namaUnitGA?: string; ttdUnitGA?: string; namaKaryawan?: string; ttdKaryawan?: string }>;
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
  const dateKey = (r: ParkingHistoryRow) => {
    if (r.sortKey) return r.sortKey;
    const m = (r.tanggal || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : r.tanggal || '';
  };
  const sorted = [...rows].sort((a, b) => dateKey(a).localeCompare(dateKey(b)) || (a.eventOrder ?? 0) - (b.eventOrder ?? 0));
  const latest = sorted[sorted.length - 1] || { tanggal: '-', jenis, noKartu, serah: '-', terima: '-', status: '-', catatan: '-' };
  const earliest = sorted[0] || latest;
  const latestReg = [...sorted].reverse().find((r) => r.mode !== 'Tindakan') || latest;
  const latestSigRow = [...sorted].reverse().find((r) => r.mode !== 'Tindakan' && (r.ttdSerah || r.ttdTerima)) || [...sorted].find((r) => r.mode !== 'Tindakan') || earliest;
  const kehilangan: Array<{ tanggal: string; title: string; detail: string }> = [];
  const seenKehilangan = new Set<string>();
  for (const r of sorted) {
    for (const e of r.kehilanganEntries || []) { const key=`${e.index}:${e.value.trim().toLowerCase()}`; if(!seenKehilangan.has(key)){seenKehilangan.add(key);kehilangan.push({tanggal:r.tanggal,title:`Kehilangan ${e.index}`,detail:e.value.trim()});} }
    for (const x of (r.kehilanganEntries?.length ? [] : (r.catatan || '').matchAll(/Kehilangan\s*(\d+)\s*:\s*([^|]+)/gi))) {
      const key = `${x[1]}:${x[2].trim().toLowerCase()}`;
      if (!seenKehilangan.has(key)) { seenKehilangan.add(key); kehilangan.push({ tanggal: r.tanggal, title: `Kehilangan ${x[1]}`, detail: x[2].trim() }); }
    }
  }

  const isAkses = latest.variant === 'akses';
  const subtitle = isAkses ? 'Riwayat Registrasi Kartu Akses' : 'Riwayat Registrasi Kartu Parkir';
  header(doc, logoDataUrl, subtitle);
  const leftX = 10, leftW = 136, rightX = 151, rightW = 136, top = 38;
  // Left detail card, exactly 13 rows
  const isKaryawan = latest.variant === 'karyawan' || Boolean(latest.idKaryawan);
  const stnkImg = earliest.stnk || [...sorted].find((r) => r.stnk)?.stnk || '';
  const detail: Array<[string, string, string?]> = isKaryawan ? [
    ['Tanggal Permintaan', earliest.tanggalPermintaan || earliest.tanggal || '-'],
    ['ID Karyawan / NIK', latest.idKaryawan || '-'],
    ['Nama Lengkap', latest.namaLengkap || latest.terima || '-'],
    ['Unit Bagian', latest.unitBagian || '-'],
    ['Nomor Yang Bisa Dihubungi', latest.nomorHubungi || '-'],
    ['Jenis Kendaraan', jenis || latest.jenis || '-'],
    ['Plat Nomor', latest.platNomor || '-'],
    ['Nomor Kartu', noKartu || latest.noKartu || '-'],
    ['Status', latest.currentStatus || latest.status || '-'],
    ['Catatan', latest.currentCatatan || latest.catatanDetail || [...sorted].reverse().find((r) => r.catatanDetail)?.catatanDetail || latest.catatan || '-'],
    ['Lampiran Foto STNK', stnkImg ? '' : '-', stnkImg],
  ] : isAkses ? [
    ['Tanggal Serah Terima', latestReg.tanggal || '-'],
    ['Unit', latestReg.unit || jenis || latestReg.jenis || '-'],
    ['No. Kartu', noKartu || latest.noKartu || '-'],
    ['Nama Pihak Serah', latestSigRow.serah || '-'],
    ['Nama Pihak Penerima', latestSigRow.terima || '-'],
    ['Status', latest.currentStatus || latest.status || '-'],
    ['Catatan', latest.currentCatatan || latest.catatanDetail || [...sorted].reverse().find((r) => r.catatanDetail)?.catatanDetail || latest.catatan || '-'],
  ] : [
    ['Tanggal Serah Terima', earliest.tanggal || '-'],
    ['Jenis Kendaraan', jenis || latest.jenis || '-'],
    ['Nomor Kartu', noKartu || latest.noKartu || '-'],
    ['Status Kartu', latest.currentStatus || latest.status || '-'],
    ['Jenis Registrasi', latestReg.mode || (kehilangan.length ? 'Kehilangan' : 'Penambahan')],
    ['Catatan', latest.currentCatatan || latest.catatanDetail || [...sorted].reverse().find((r) => r.catatanDetail)?.catatanDetail || latest.catatan || '-'],
  ];
  let y = top;
  detail.forEach(([label, value, img], i) => {
    const wrappedValue = img ? [] : doc.splitTextToSize(value || '-', leftW - 54); const h = label === 'Lampiran Foto STNK' ? 42 : img !== undefined ? 22 : Math.max(9.2, wrappedValue.length * 4.2 + 5);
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
      doc.text(wrappedValue, leftX + 51, y + 5.8);
    }
    y += h;
    void i;
  });

  // Nama dan tanda tangan di bawah Catatan: kiri pihak serah, kanan pihak penerima
  const sigH = isKaryawan ? 0 : 34, colW = leftW / 2;
  [['Nama dan tanda tangan pihak serah', latestSigRow.serah, latestSigRow.ttdSerah], ['Nama dan tanda tangan pihak penerima', latestSigRow.terima, latestSigRow.ttdTerima]].forEach(([label, name, img], i) => { if (isKaryawan) return;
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

  type Ev = { tanggal: string; title: string; lines: string[]; sortKey: string };
  const events: Ev[] = [];
  const seenEvKehilangan = new Set<string>();
  const seenTindakan = new Set<string>();
  sorted.forEach((r, i) => {
    const isKehilanganMode = /kehilangan/i.test(r.mode || '');
    const entries = r.kehilanganEntries?.length ? r.kehilanganEntries.map(e=>[ '', String(e.index), e.value] as unknown as RegExpMatchArray) : [...(r.catatan || '').matchAll(/Kehilangan\s*(\d+)\s*:\s*([^|]+)/gi)];
    const newEntries = entries.filter((x) => {
      const key = `${x[1]}:${x[2].trim().toLowerCase()}`;
      if (seenEvKehilangan.has(key)) return false;
      seenEvKehilangan.add(key);
      return true;
    });
    if (r.mode === 'Tindakan') {
      events.push({ tanggal: r.tanggal || '-', sortKey: dateKey(r), title: 'Tindakan Kartu', lines: [`Status: ${r.status || '-'}`, ...(r.catatan && r.catatan !== '-' ? [`Catatan: ${r.catatan}`] : []), `Petugas GA: ${r.serah || '-'}`, `Petugas Regist: ${r.terima || '-'}`] });
    } else if (isKehilanganMode || (i > 0 && newEntries.length > 0)) {
      if (newEntries.length) {
        newEntries.forEach((x) => events.push({ tanggal: r.tanggal || '-', sortKey: dateKey(r), title: `Kehilangan ${x[1]}`, lines: [x[2].trim(), `Status: ${r.status || '-'}`] }));
      } else if (isKehilanganMode) {
        events.push({ tanggal: r.tanggal || '-', sortKey: dateKey(r), title: 'Registrasi Kehilangan Kartu', lines: [`Status: ${r.status || '-'}`] });
      }
    } else {
      events.push({
        tanggal: r.tanggal || '-', sortKey: dateKey(r),
        title: i === 0 ? (isAkses ? 'Registrasi Awal Kartu Akses' : 'Registrasi Awal Kartu Parkir') : (isAkses ? 'Registrasi Kartu Akses' : 'Registrasi Kartu Parkir'),
        lines: [`${r.jenis || jenis} · ${r.noKartu || noKartu} · ${r.status || '-'}`, `Pihak Serah: ${r.serah || '-'}`, `Pihak Penerima: ${r.terima || '-'}`],
      });
      // Kehilangan entries already present on the initial record still get own events.
      newEntries.forEach((x) => events.push({ tanggal: r.tanggal || '-', sortKey: dateKey(r), title: `Kehilangan ${x[1]}`, lines: [x[2].trim()] }));
    }
    for (const t of r.tindakanHistory || []) {
      const key = `${t.tanggal || ''}|${t.status || ''}|${t.catatan || ''}|${t.namaUnitGA || ''}|${t.namaKaryawan || ''}`;
      if (seenTindakan.has(key)) continue;
      seenTindakan.add(key);
      const tm = (t.tanggal || '').slice(0, 10).split('-');
      events.push({
        tanggal: tm.length === 3 ? `${tm[2]}/${tm[1]}/${tm[0]}` : (t.tanggal || '-'),
        sortKey: t.tanggal || dateKey(r),
        title: 'Tindakan Kartu',
        lines: [`Status: ${t.status || '-'}`, ...(t.catatan ? [`Catatan: ${t.catatan}`] : []), `Unit GA: ${t.namaUnitGA || '-'}`, `Karyawan: ${t.namaKaryawan || '-'}`],
      });
    }
  });
  const evOrder=(t:string)=>t.startsWith('Registrasi Awal')?0:t.startsWith('Registrasi Kartu')?1:t.startsWith('Kehilangan')||t.includes('Kehilangan Kartu')?2:3; events.sort((a, b) => a.sortKey.slice(0,10).localeCompare(b.sortKey.slice(0,10)) || evOrder(a.title)-evOrder(b.title) || a.sortKey.localeCompare(b.sortKey));
  if (!events.length) events.push({ tanggal: '-', sortKey: '', title: 'Belum ada riwayat', lines: [isAkses ? 'Belum ada data registrasi kartu akses.' : 'Belum ada data registrasi kartu parkir.'] });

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
