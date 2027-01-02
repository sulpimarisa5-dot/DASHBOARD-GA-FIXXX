import { jsPDF } from 'jspdf';
import {
  accessAuditDateOf,
  formatAccessUnit,
  inferFloorFromCard,
  summarizeAccessCardAudit,
  TOTAL_ACCESS_CARDS,
  type AccessCardAuditEntry,
} from './accessCardAuditExcel';
import { drawMayapadaLogoBadge, MAYAPADA_GREEN_RGB, MAYAPADA_NAVY_RGB } from './pdfBrandLogo';

const NAVY = MAYAPADA_NAVY_RGB;
const GREEN = MAYAPADA_GREEN_RGB;
const PALE: [number, number, number] = [232, 245, 238];
const SLATE_BG: [number, number, number] = [241, 245, 249];
const ZEBRA: [number, number, number] = [248, 250, 252];
const BORDER: [number, number, number] = [203, 213, 225];
const TEXT: [number, number, number] = [30, 41, 59];
const MUTED: [number, number, number] = [100, 116, 139];

const OVERDUE_DAYS_THRESHOLD = 7;

function fmtDdMmYyyy(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean || '-';
}

function fmtNowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function calcLoanDays(borrowIso?: string): number {
  const clean = (borrowIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 0;
  const now = new Date();
  const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const borrowMs = new Date(`${clean}T00:00:00`).getTime();
  if (Number.isNaN(borrowMs)) return 0;
  return Math.max(1, Math.round((todayMs - borrowMs) / 86_400_000) + 1);
}

// Header mirrors src/utils/parkingCardHistoryPdf.ts (A4 landscape, pale green band, logo badge, green/navy divider)
function drawHeader(doc: jsPDF, logoDataUrl?: string | null, subtitle = 'Rekapitulasi Audit Kartu Akses Penunggu Pasien RWI') {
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

const COLUMNS: Array<{ title: string; width: number; align: 'left' | 'center' }> = [
  { title: 'NO', width: 9, align: 'center' },
  { title: 'TANGGAL\nAUDIT', width: 22, align: 'center' },
  { title: 'UNIT', width: 17, align: 'center' },
  { title: 'NO. KARTU', width: 22, align: 'center' },
  { title: 'STATUS\n(ADA DI REGIST)', width: 25, align: 'center' },
  { title: 'STATUS\n(ADA DI PASIEN)', width: 25, align: 'center' },
  { title: 'NO. RM\nPASIEN', width: 22, align: 'center' },
  { title: 'NAMA PASIEN', width: 45, align: 'left' },
  { title: 'RUANGAN', width: 19, align: 'center' },
  { title: 'KONDISI\nFISIK', width: 22, align: 'center' },
  { title: 'PETUGAS\nPEMERIKSA', width: 49, align: 'left' },
];
// Total width = 277mm (fits neatly inside A4 landscape 297mm with 10mm left/right margins)

function drawTableHeader(doc: jsPDF, startX: number, y: number): number {
  const headerH = 11.5;
  let cx = startX;
  for (const col of COLUMNS) {
    doc.setFillColor(...NAVY);
    doc.setDrawColor(59, 95, 140);
    doc.setLineWidth(0.2);
    doc.rect(cx, y, col.width, headerH, 'FD');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    const lines = col.title.split('\n');
    const lineGap = 3.2;
    const baseY = y + headerH / 2 - ((lines.length - 1) * lineGap) / 2 + 1;
    lines.forEach((line, i) => {
      doc.text(line, cx + col.width / 2, baseY + i * lineGap, { align: 'center' });
    });
    cx += col.width;
  }
  doc.setFillColor(...GREEN);
  doc.rect(startX, y + headerH - 0.8, 277, 0.8, 'F');
  return y + headerH;
}

export function buildAccessCardAuditPdf(opts: {
  entries: AccessCardAuditEntry[];
  userName?: string;
  from?: string;
  to?: string;
  logoDataUrl?: string | null;
}): jsPDF {
  const { entries: allEntries, userName, from, to, logoDataUrl } = opts;
  const { rowEntries, adaDiRegistCount, adaDiPasienCount, rusakHilangCount } =
    summarizeAccessCardAudit(allEntries, from, to);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  const startX = 10;
  const tableW = 277;
  const subtitle = 'Rekapitulasi Audit Kartu Akses Penunggu Pasien RWI';
  const periodLabel =
    from || to ? `${from ? fmtDdMmYyyy(from) : 'Awal'} - ${to ? fmtDdMmYyyy(to) : 'Sekarang'}` : 'Semua Periode';

  drawHeader(doc, logoDataUrl, subtitle);

  // Meta strip
  let y = 36;
  doc.setFillColor(...SLATE_BG);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.2);
  doc.rect(startX, y, tableW, 7, 'FD');
  doc.setTextColor(...TEXT);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.text(
    `Dicetak: ${fmtNowTimestamp()}   |   Petugas: ${userName || 'GA Operations'}   |   Periode Audit: ${periodLabel}   |   Total Kartu Terdaftar: ${TOTAL_ACCESS_CARDS}`,
    startX + tableW / 2,
    y + 4.6,
    { align: 'center' },
  );
  y += 10.5;

  // 4 KPI Cards mirroring Audit Kartu Parkir RWI Excel
  const kpiGap = 3.5;
  const kpiW = (tableW - kpiGap * 3) / 4;
  const kpiH = 14.5;
  const kpis: Array<{
    label: string;
    value: number;
    bg: [number, number, number];
    accent: [number, number, number];
    valColor: [number, number, number];
  }> = [
    {
      label: 'TOTAL ADA (REGIST + PASIEN)',
      value: adaDiRegistCount + adaDiPasienCount,
      bg: [239, 246, 255],
      accent: NAVY,
      valColor: NAVY,
    },
    {
      label: 'ADA DI REGIST',
      value: adaDiRegistCount,
      bg: [236, 253, 245],
      accent: GREEN,
      valColor: [4, 120, 87],
    },
    {
      label: 'ADA DI PASIEN',
      value: adaDiPasienCount,
      bg: [240, 249, 255],
      accent: [2, 132, 199],
      valColor: [3, 105, 161],
    },
    {
      label: 'KARTU RUSAK / HILANG',
      value: rusakHilangCount,
      bg: [255, 241, 242],
      accent: [225, 29, 72],
      valColor: [190, 18, 60],
    },
  ];

  kpis.forEach((k, idx) => {
    const kx = startX + idx * (kpiW + kpiGap);
    doc.setFillColor(...k.bg);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.2);
    doc.rect(kx, y, kpiW, kpiH, 'FD');
    doc.setFillColor(...k.accent);
    doc.rect(kx, y, kpiW, 1.3, 'F');
    doc.setTextColor(...MUTED);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.text(k.label, kx + kpiW / 2, y + 5.6, { align: 'center' });
    doc.setTextColor(...k.valColor);
    doc.setFontSize(12.5);
    doc.text(String(k.value), kx + kpiW / 2, y + 12, { align: 'center' });
  });
  y += kpiH + 4.5;

  // Table header + rows
  y = drawTableHeader(doc, startX, y);
  const maxBodyY = 194;

  if (rowEntries.length === 0) {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.2);
    doc.rect(startX, y, tableW, 12, 'FD');
    doc.setTextColor(...MUTED);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.text('Belum ada data audit kartu akses pada periode tanggal yang dipilih.', startX + tableW / 2, y + 7.2, {
      align: 'center',
    });
    y += 12;
  } else {
    rowEntries.forEach((e, idx) => {
      const f = e.kind === 'fisik' ? e : undefined;
      const p = e.kind === 'pasien' ? e : undefined;
      const pasienAda = Boolean(
        p && p.returned !== 'true' && p.statusFisik !== 'Rusak' && p.statusFisik !== 'Hilang',
      );
      const loanDays = p ? calcLoanDays(p.tanggalPeminjaman) : 0;
      const isOverdue = Boolean(pasienAda && loanDays > OVERDUE_DAYS_THRESHOLD);
      const values = [
        String(idx + 1),
        fmtDdMmYyyy(accessAuditDateOf(e)),
        formatAccessUnit(e.floor || inferFloorFromCard(e.cardNumber)),
        e.cardNumber,
        f?.statusFisik === 'Ada' ? 'Ada' : '-',
        pasienAda ? 'Ada' : '-',
        p?.noRm || '-',
        p?.namaPasien || '-',
        p?.ruang || '-',
        e.statusFisik || (p ? 'Ada' : '-'),
        e.petugas || userName || '-',
      ];

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      const wrappedCols = values.map((val, cIdx) =>
        doc.splitTextToSize(val, COLUMNS[cIdx].width - 2.6) as string[],
      );
      const maxLines = Math.max(1, ...wrappedCols.map((arr) => arr.length));
      const rowH = Math.max(6.8, maxLines * 3.4 + 2.6);

      if (y + rowH > maxBodyY) {
        doc.addPage('a4', 'landscape');
        drawHeader(doc, logoDataUrl, `${subtitle} (Lanjutan)`);
        y = drawTableHeader(doc, startX, 36);
      }

      const isAlt = (idx + 1) % 2 === 0;
      let cx = startX;
      COLUMNS.forEach((col, cIdx) => {
        let fill: [number, number, number] = isAlt ? ZEBRA : [255, 255, 255];
        let textColor: [number, number, number] = TEXT;
        let bold = false;

        if (cIdx === 9) {
          if (e.statusFisik === 'Rusak') {
            fill = [254, 243, 199];
            textColor = [146, 64, 14];
            bold = true;
          } else if (e.statusFisik === 'Hilang') {
            fill = [254, 226, 226];
            textColor = [153, 27, 27];
            bold = true;
          }
        } else if (cIdx === 5 && pasienAda) {
          fill = isOverdue ? [254, 226, 226] : [224, 242, 254];
          textColor = isOverdue ? [153, 27, 27] : [7, 89, 133];
          bold = true;
        }

        doc.setFillColor(...fill);
        doc.setDrawColor(...BORDER);
        doc.setLineWidth(0.18);
        doc.rect(cx, y, col.width, rowH, 'FD');

        doc.setTextColor(...textColor);
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(7.2);
        const lines = wrappedCols[cIdx];
        const textBlockY = y + rowH / 2 - ((lines.length - 1) * 3.4) / 2 + 1;
        if (col.align === 'center') {
          doc.text(lines, cx + col.width / 2, textBlockY, { align: 'center' });
        } else {
          doc.text(lines, cx + 1.4, textBlockY);
        }
        cx += col.width;
      });
      y += rowH;
    });
  }

  // Borderless paraf block mirroring Audit Kartu Parkir RWI Excel (no boxes, no borders, no shading)
  const sigBlockH = 40;
  if (y + sigBlockH > maxBodyY) {
    doc.addPage('a4', 'landscape');
    drawHeader(doc, logoDataUrl, `${subtitle} (Pengesahan)`);
    y = 44;
  } else {
    y += 10;
  }

  const sigCols = [startX + 46, startX + tableW / 2, startX + tableW - 46];
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  ['PARAF HK', 'PARAF REGIS', 'PARAF KASIR'].forEach((label, i) => {
    doc.text(label, sigCols[i], y, { align: 'center' });
  });
  y += 20;
  ['PARAF KANIT GA', 'PARAF KANIT REGIS', 'PARAF KANIT KASIR'].forEach((label, i) => {
    doc.text(label, sigCols[i], y, { align: 'center' });
  });

  // Footer with page numbers on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setTextColor(...MUTED);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Dokumen ini dicetak dari Dashboard GA Mayapada Hospital Kuningan.', 10, 203);
    doc.text(`Halaman ${p} dari ${totalPages}`, 287, 203, { align: 'right' });
  }

  return doc;
}

export function downloadAccessCardAuditPdf(opts: {
  entries: AccessCardAuditEntry[];
  userName?: string;
  from?: string;
  to?: string;
  logoDataUrl?: string | null;
}): void {
  const doc = buildAccessCardAuditPdf(opts);
  const todayStr = new Date().toISOString().slice(0, 10);
  doc.save(`Rekapitulasi-Audit-Kartu-Akses-${todayStr}.pdf`);
}
