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
  variant?: 'karyawan' | 'akses' | 'visitor';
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
  const timeKey = (r: ParkingHistoryRow) => {
    const raw = dateKey(r);
    const iso = raw.match(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/);
    if (iso && iso[0].length > 10) return iso[0].replace(' ', 'T');
    const sigMs = raw.match(/sig-(?:action-)?(\d{12,})/);
    if (iso && sigMs) { const d = new Date(Number(sigMs[1])); if (!Number.isNaN(d.getTime())) return d.toISOString(); }
    return iso ? iso[0] : raw;
  };
  const sorted = [...rows].sort((a, b) => timeKey(a).localeCompare(timeKey(b)) || (a.eventOrder ?? 0) - (b.eventOrder ?? 0));
  const statusLabel = (status?: string) => status === 'Lost' ? 'Hilang' : status === 'Active' ? 'Aktif' : status === 'Blocked' ? 'Diblokir' : status === 'Returned' ? 'Dikembalikan' : status === 'Inactive' ? 'Tidak Aktif' : (status || '-');
  const dedupeCatatan = (text?: string) => {
    // Keep free text intact: only exact duplicate segments are dropped.
    if (!text || text === '-') return text || '-';
    const seen = new Set<string>(); const parts: string[] = [];
    for (const part of text.split(/\s*\|\s*/)) {
      const v = part.trim();
      if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); parts.push(v); }
    }
    return parts.length ? parts.join(' | ') : '-';
  };
  const latest = sorted[sorted.length - 1] || { tanggal: '-', jenis, noKartu, serah: '-', terima: '-', status: '-', catatan: '-' };
  const earliest = sorted[0] || latest;
  const latestReg = [...sorted].reverse().find((r) => r.mode === 'Penambahan') || [...sorted].reverse().find((r) => r.mode !== 'Tindakan') || latest;
  const latestSigRow = latestReg;
  const kehilangan: Array<{ tanggal: string; title: string; detail: string }> = [];
  const seenKehilangan = new Set<string>();
  for (const r of sorted) {
    for (const e of r.kehilanganEntries || []) { const key=`${r.terima || ''}:${e.index}:${e.value.trim().toLowerCase()}`; if(!seenKehilangan.has(key)){seenKehilangan.add(key);kehilangan.push({tanggal:r.tanggal,title:`Kehilangan ${e.index}`,detail:e.value.trim()});} }
    for (const x of (r.kehilanganEntries?.length ? [] : (r.catatan || '').matchAll(/Kehilangan\s*(\d+)\s*:\s*([^|]+)/gi))) {
      const key = `${r.terima || ''}:${x[1]}:${x[2].trim().toLowerCase()}`;
      if (!seenKehilangan.has(key)) { seenKehilangan.add(key); kehilangan.push({ tanggal: r.tanggal, title: `Kehilangan ${x[1]}`, detail: x[2].trim() }); }
    }
  }

  const isVisitor = sorted.some((r) => r.variant === 'visitor');
  const isAkses = !isVisitor && latest.variant === 'akses';
  const subtitle = isVisitor ? 'Riwayat Registrasi Kartu Visitor' : isAkses ? 'Riwayat Registrasi Kartu Akses' : 'Riwayat Registrasi Kartu Parkir';
  header(doc, logoDataUrl, subtitle);
  const leftX = 10, leftW = 136, rightX = 151, rightW = 136, top = 38;
  // Left detail card, exactly 13 rows
  const isKaryawan = latest.variant === 'karyawan' || Boolean(latest.idKaryawan);
  const stnkImg = latestReg.stnk || [...sorted].reverse().find((r) => r.stnk && ((latestReg.idKaryawan && r.idKaryawan === latestReg.idKaryawan) || r.terima === latestReg.terima))?.stnk || '';
  const detail: Array<[string, string, string?]> = isKaryawan ? [
    ['Tanggal Permintaan', latestReg.tanggalPermintaan || latestReg.tanggal || '-'],
    ['ID Karyawan / NIK', latestReg.idKaryawan || '-'],
    ['Nama Lengkap', latestReg.namaLengkap || latestReg.terima || '-'],
    ['Unit Bagian', latestReg.unitBagian || '-'],
    ['Nomor Yang Bisa Dihubungi', latestReg.nomorHubungi || '-'],
    ['Jenis Kendaraan', jenis || latestReg.jenis || '-'],
    ['Plat Nomor', latestReg.platNomor || '-'],
    ['Nomor Kartu', noKartu || latestReg.noKartu || '-'],
    ['Status', statusLabel(latest.currentStatus || latest.status)],
    ['Catatan', dedupeCatatan(latest.currentCatatan || latest.catatanDetail || [...sorted].reverse().find((r) => r.catatanDetail)?.catatanDetail || latest.catatan || '-')],
    ['Lampiran Foto STNK', stnkImg ? '' : '-', stnkImg],
  ] : isAkses || isVisitor ? [
    ['Tanggal Serah Terima', latestReg.tanggal || '-'],
    ['Unit', latestReg.unit || jenis || latestReg.jenis || '-'],
    ['No. Kartu', noKartu || latest.noKartu || '-'],
    ['Nama Pihak Serah', latestSigRow.serah || '-'],
    ['Nama Pihak Penerima', latestSigRow.terima || '-'],
    ['Status', statusLabel(latest.currentStatus || latest.status)],
    ['Catatan', dedupeCatatan(latest.currentCatatan || latest.catatanDetail || [...sorted].reverse().find((r) => r.catatanDetail)?.catatanDetail || latest.catatan || '-')],
  ] : [
    ['Tanggal Serah Terima', latestReg.tanggal || '-'],
    ['Jenis Kendaraan', jenis || latestReg.jenis || '-'],
    ['Nomor Kartu', noKartu || latestReg.noKartu || '-'],
    ['Nama Pihak Serah', latestReg.serah || '-'],
    ['Nama Pihak Penerima', latestReg.terima || '-'],
    ['Status Kartu', statusLabel(latest.currentStatus || latest.status)],
    ['Jenis Registrasi', latest.mode || latestReg.mode || (kehilangan.length ? 'Kehilangan' : 'Penambahan')],
    ['Catatan', dedupeCatatan(latest.currentCatatan || latest.catatanDetail || [...sorted].reverse().find((r) => r.catatanDetail)?.catatanDetail || latest.catatan || '-')],
  ];
  const bottom = 198;
  let y = top;
  let leftPage = 1;
  const newLeftPage = () => { doc.addPage('a4', 'landscape'); leftPage += 1; header(doc, logoDataUrl, subtitle); y = top; };
  detail.forEach(([label, value, img]) => {
    if (img !== undefined) {
      const h = label === 'Lampiran Foto STNK' ? 42 : 22;
      if (y + h > bottom) newLeftPage();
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
      } else doc.text(value || '-', leftX + 51, y + 5.8);
      y += h;
      return;
    }
    // Long values (Catatan/names) flow onto the next page instead of clipping.
    let lines = doc.splitTextToSize(value || '-', leftW - 54) as string[];
    let firstChunk = true;
    while (lines.length) {
      const maxLines = Math.max(1, Math.floor((bottom - y - 5) / 4.2));
      const chunk = lines.slice(0, maxLines);
      const h = Math.max(9.2, chunk.length * 4.2 + 5);
      if (y + h > bottom && y > top) { newLeftPage(); continue; }
      doc.setDrawColor(...BORDER); doc.setLineWidth(0.25);
      doc.setFillColor(...PALE); doc.rect(leftX, y, 48, h, 'FD');
      doc.setFillColor(255, 255, 255); doc.rect(leftX + 48, y, leftW - 48, h, 'FD');
      doc.setTextColor(...TEXT); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
      doc.text(doc.splitTextToSize(firstChunk ? label : `${label} (lanjutan)`, 44), leftX + 3, y + 5.8);
      doc.setFont('helvetica', 'normal');
      doc.text(chunk, leftX + 51, y + 5.8);
      y += h;
      lines = lines.slice(chunk.length);
      firstChunk = false;
      if (lines.length) newLeftPage();
    }
  });

  // Nama dan tanda tangan di bawah Catatan: kiri pihak serah, kanan pihak penerima.
  // Names wrap and the block grows / moves to a new page so nothing is clipped.
  const colW = leftW / 2;
  if (!isKaryawan) {
    const sigCols = [['Nama dan tanda tangan pihak serah', latestSigRow.serah, latestSigRow.ttdSerah], ['Nama dan tanda tangan pihak penerima', latestSigRow.terima, latestSigRow.ttdTerima]] as Array<[string, string, string | undefined]>;
    const nameLines = sigCols.map(([, name]) => doc.splitTextToSize(name || '-', colW - 6) as string[]);
    const sigH = 30 + Math.max(...nameLines.map((l) => l.length)) * 4.2;
    if (y + sigH > bottom) newLeftPage();
    sigCols.forEach(([label, , img], i) => {
      const x = leftX + i * colW;
      doc.setDrawColor(...BORDER); doc.setLineWidth(0.25);
      doc.setFillColor(255,255,255); doc.rect(x, y, colW, sigH, 'FD');
      doc.setTextColor(...TEXT); doc.setFont('helvetica','bold'); doc.setFontSize(8.5);
      doc.text(doc.splitTextToSize(label, colW - 6), x + 3, y + 5.5);
      if (img) { try { doc.addImage(img, 'PNG', x + 8, y + 10, colW - 16, 15, undefined, 'FAST'); } catch {} }
      doc.setFont('helvetica','normal'); doc.text(nameLines[i], x + 3, y + 29);
    });
    y += sigH;
  }

  // Right timeline card (independent pagination from the left column)
  const cardH = bottom - top;
  doc.setPage(1);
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
      const key = `${r.terima || ''}:${x[1]}:${x[2].trim().toLowerCase()}`;
      if (seenEvKehilangan.has(key)) return false;
      seenEvKehilangan.add(key);
      return true;
    });
    if (r.mode === 'Tindakan') {
      events.push({ tanggal: r.tanggal || '-', sortKey: timeKey(r), title: 'Tindakan Kartu', lines: [`Status: ${statusLabel(r.status)}`, ...(r.catatan && r.catatan !== '-' ? [`Catatan: ${r.catatan}`] : []), `Petugas GA: ${r.serah || '-'}`, `Petugas Regist: ${r.terima || '-'}`] });
    } else if (isKehilanganMode || (i > 0 && newEntries.length > 0)) {
      if (newEntries.length) {
        newEntries.forEach((x) => events.push({ tanggal: r.tanggal || '-', sortKey: timeKey(r), title: `Kehilangan ${x[1]}`, lines: [x[2].trim(), `Status: ${statusLabel(r.status)}`, `Pihak Serah: ${r.serah || '-'}`, `Pihak Penerima: ${r.terima || '-'}`] }));
      } else if (isKehilanganMode) {
        events.push({ tanggal: r.tanggal || '-', sortKey: timeKey(r), title: 'Registrasi Kehilangan Kartu', lines: [`Status: ${statusLabel(r.status)}`, `Pihak Serah: ${r.serah || '-'}`, `Pihak Penerima: ${r.terima || '-'}`] });
      }
    } else {
      events.push({
        tanggal: r.tanggal || '-', sortKey: timeKey(r),
        title: i === 0 ? `Registrasi Awal Kartu ${isVisitor ? 'Visitor' : isAkses ? 'Akses' : 'Parkir'}` : `Registrasi Kartu ${isVisitor ? 'Visitor' : isAkses ? 'Akses' : 'Parkir'}`,
        lines: [`${r.jenis || jenis} · ${r.noKartu || noKartu} · ${statusLabel(r.status)}`, `Pihak Serah: ${r.serah || '-'}`, `Pihak Penerima: ${r.terima || '-'}`],
      });
      // Kehilangan entries already present on the initial record still get own events.
      newEntries.forEach((x) => events.push({ tanggal: r.tanggal || '-', sortKey: timeKey(r), title: `Kehilangan ${x[1]}`, lines: [x[2].trim(), `Pihak Serah: ${r.serah || '-'}`, `Pihak Penerima: ${r.terima || '-'}`] }));
    }
    for (const t of r.tindakanHistory || []) {
      const key = `${t.tanggal || ''}|${t.status || ''}|${t.catatan || ''}|${t.namaUnitGA || ''}|${t.namaKaryawan || ''}`;
      if (seenTindakan.has(key)) continue;
      seenTindakan.add(key);
      const tm = (t.tanggal || '').slice(0, 10).split('-');
      events.push({
        tanggal: tm.length === 3 ? `${tm[2]}/${tm[1]}/${tm[0]}` : (t.tanggal || '-'),
        sortKey: t.tanggal || timeKey(r),
        title: 'Tindakan Kartu',
        lines: [`Status: ${statusLabel(t.status)}`, ...(t.catatan ? [`Catatan: ${t.catatan}`] : []), `Unit GA: ${t.namaUnitGA || '-'}`, `Karyawan: ${t.namaKaryawan || '-'}`],
      });
    }
  });
  const evOrder=(t:string)=>t.startsWith('Registrasi Awal')?0:t.startsWith('Registrasi Kartu')?1:t.startsWith('Kehilangan')||t.includes('Kehilangan Kartu')?2:3; events.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || evOrder(a.title)-evOrder(b.title));
  if (!events.length) events.push({ tanggal: '-', sortKey: '', title: 'Belum ada riwayat', lines: [`Belum ada data registrasi kartu ${isVisitor ? 'visitor' : isAkses ? 'akses' : 'parkir'}.`] });

  let ty = top + 19;
  const lineX = rightX + 34;
  const flatEvents: typeof events = [];
  for (const ev of events) {
    const wrappedAll = ev.lines.flatMap((l) => doc.splitTextToSize(l, rightW - 48) as string[]);
    const maxLines = 30;
    if (wrappedAll.length <= maxLines) flatEvents.push(ev);
    else for (let i = 0; i < wrappedAll.length; i += maxLines) flatEvents.push({ ...ev, title: i === 0 ? ev.title : `${ev.title} (lanjutan)`, lines: wrappedAll.slice(i, i + maxLines) });
  }
  flatEvents.forEach((ev, idx) => {
    const wrapped = ev.lines.flatMap((l) => doc.splitTextToSize(l, rightW - 48));
    const blockH = Math.max(16, 7 + wrapped.length * 4.2);
    if (ty + blockH > top + cardH - 4) {
      const nextPage = doc.getCurrentPageInfo().pageNumber + 1;
      if (nextPage <= leftPage) doc.setPage(nextPage); else { doc.addPage('a4', 'landscape'); header(doc, logoDataUrl, subtitle); }
      doc.setDrawColor(...BORDER); doc.setFillColor(255, 255, 255);
      doc.roundedRect(rightX, top, rightW, cardH, 2, 2, 'FD');
      doc.setFillColor(...PALE); doc.roundedRect(rightX, top, rightW, 11, 2, 2, 'F'); doc.rect(rightX, top + 8, rightW, 3, 'F');
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
      doc.text('Riwayat Kehilangan Kartu (lanjutan)', rightX + 5, top + 7.5);
      ty = top + 19;
    }
    doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text(ev.tanggal, rightX + 4, ty + 3.5);
    if (idx < flatEvents.length - 1) { doc.setDrawColor(...BORDER); doc.setLineWidth(0.35); doc.line(lineX, ty + 5, lineX, ty + blockH); }
    doc.setFillColor(...GREEN); doc.circle(lineX, ty + 2.8, 1.7, 'F');
    doc.setFillColor(255, 255, 255); doc.circle(lineX, ty + 2.8, 0.65, 'F');
    doc.setTextColor(...TEXT); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    doc.text(ev.title, lineX + 6, ty + 3.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
    doc.text(wrapped, lineX + 6, ty + 8.5);
    ty += blockH + 3;
  });

  const pageCount = doc.getNumberOfPages();
  for (let pg = 1; pg <= pageCount; pg += 1) {
    doc.setPage(pg);
    doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
    doc.text('Dokumen ini dicetak dari Dashboard GA Mayapada Hospital Kuningan.', 10, 204);
    doc.text(`Halaman ${pg} dari ${pageCount}`, 287, 204, { align: 'right' });
  }
  return doc;
}

export function downloadParkingCardHistoryPdf(jenis: string, noKartu: string, rows: ParkingHistoryRow[]) {
  const label = rows.some((r) => r.variant === 'visitor') ? 'Visitor' : rows.some((r) => r.variant === 'akses') ? 'Akses' : 'Parkir';
  buildParkingCardHistoryPdf(jenis, noKartu, rows).save(`Riwayat-Registrasi-Kartu-${label}-${jenis}-${noKartu.replace(/\s+/g, '-')}.pdf`);
}
