import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { SecurityPatrolLogRecord, SecurityPatrolSession } from '../types/erp';
import { formatIsoToDdMmYyyy } from './erpLogic';
import { loadMayapadaLogoDataUrl } from './pdfBrandLogo';
import {
  SECURITY_PATROL_SESSIONS,
  SECURITY_PATROL_TEMPLATE,
  type SecurityPatrolAreaDefinition,
} from './securityPatrolTemplates';

const SESSION_CODES: SecurityPatrolSession[] = ['P1', 'P2', 'M1', 'M2'];

function getDaysInMonth(yearMonth: string): string[] {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return [];
  const totalDays = new Date(year, month, 0).getDate();
  const out: string[] = [];
  for (let d = 1; d <= totalDays; d += 1) {
    out.push(`${yStr}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

function getMonthLabelId(yearMonth: string): string {
  const months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ];
  const [y, m] = yearMonth.split('-');
  const idx = Number(m) - 1;
  return `${months[idx] ?? m} ${y}`.trim();
}

export async function exportSecurityPatrolDailyPdf(params: {
  area: SecurityPatrolAreaDefinition;
  logDate: string;
  logsBySession: Partial<Record<SecurityPatrolSession, SecurityPatrolLogRecord>>;
}): Promise<void> {
  const { area, logDate, logsBySession } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const logoDataUrl = await loadMayapadaLogoDataUrl().catch(() => null);

  // Header Navy-Emerald Banner
  doc.setFillColor(10, 54, 108);
  doc.rect(0, 0, 297, 24, 'F');
  doc.setFillColor(0, 168, 89);
  doc.rect(0, 24, 297, 1.8, 'F');

  if (logoDataUrl) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(10, 3.5, 42, 17, 2, 2, 'F');
    doc.addImage(logoDataUrl, 'PNG', 12, 5, 38, 14);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('CHECKLIST PATROLI KEAMANAN — REKAP HARIAN 4 SESI (P1, P2, M1, M2)', logoDataUrl ? 58 : 12, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Mayapada Hospital Kuningan · GA Operations Center · gamhkn.my.id`,
    logoDataUrl ? 58 : 12,
    17,
  );

  // Area & Metadata Strip
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Area Patroli: ${area.name} (${area.qrCode})`, 10, 32);
  doc.text(`Tanggal Patroli: ${formatIsoToDdMmYyyy(logDate)}`, 145, 32);

  const filledSessions = SESSION_CODES.filter((s) => Boolean(logsBySession[s]));
  const totalFindings = SESSION_CODES.reduce(
    (sum, s) => sum + (logsBySession[s]?.findingsCount ?? 0),
    0,
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Sesi Terisi: ${filledSessions.length}/4 (${filledSessions.join(', ') || '-'})   |   Total Temuan: ${totalFindings}`,
    210,
    32,
  );

  // Session summary mini-table
  autoTable(doc, {
    startY: 36,
    head: [['Sesi', 'Jadwal', 'Status', 'Petugas Shift', 'Kelengkapan', 'Temuan', 'Keterangan Umum']],
    body: SECURITY_PATROL_SESSIONS.map((s) => {
      const rec = logsBySession[s.code];
      return [
        s.label,
        s.windowLabel,
        rec ? rec.status : 'Belum Isi',
        rec?.officerName || '-',
        rec ? `${rec.completenessPct}%` : '0%',
        rec ? String(rec.findingsCount) : '0',
        rec?.generalNotes || '-',
      ];
    }),
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, valign: 'middle' },
    headStyles: { fillColor: [10, 54, 108], textColor: 255, fontStyle: 'bold' },
    margin: { left: 10, right: 10 },
  });

  // Main multi-shift item check table
  const afterSummaryY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 68;

  const tableRows: Array<Array<string>> = [];
  let sectionTitleAAdded = false;
  let sectionTitleBAdded = false;
  SECURITY_PATROL_TEMPLATE.forEach((tpl) => {
    if (tpl.section === 'A' && !sectionTitleAAdded) {
      tableRows.push(['A. PEMERIKSAAN FASILITAS & LINGKUNGAN', '', '', '', '', '']);
      sectionTitleAAdded = true;
    }
    if (tpl.section === 'B' && !sectionTitleBAdded) {
      tableRows.push(['B. PEMERIKSAAN KEAMANAN', '', '', '', '', '']);
      sectionTitleBAdded = true;
    }
    const vals = SESSION_CODES.map((s) => {
      const rec = logsBySession[s];
      const entry = rec?.items.find((i) => i.key === tpl.key);
      if (!rec) return '-';
      if (tpl.kind === 'photo') {
        const count = entry?.photos?.length ?? 0;
        return count > 0 ? `${count} Foto` : '-';
      }
      return entry?.value || '-';
    });
    const noteParts = SESSION_CODES.map((s) => {
      const entry = logsBySession[s]?.items.find((i) => i.key === tpl.key);
      if (!entry) return '';
      const pieces: string[] = [];
      if (entry.note) pieces.push(entry.note);
      if (entry.followUp) pieces.push(`TL: ${entry.followUp}`);
      if (entry.photos?.length) pieces.push(`[${entry.photos.length} foto]`);
      return pieces.length ? `${s}: ${pieces.join(' | ')}` : '';
    }).filter(Boolean);

    tableRows.push([tpl.label, vals[0], vals[1], vals[2], vals[3], noteParts.join('\n') || '-']);
  });

  autoTable(doc, {
    startY: afterSummaryY + 4,
    head: [['ITEM CHECK', 'P1', 'P2', 'M1', 'M2', 'KETERANGAN & BUKTI FOTO (TEMUAN)']],
    body: tableRows,
    theme: 'grid',
    styles: { fontSize: 6.8, cellPadding: 1.4, valign: 'middle' },
    headStyles: { fillColor: [0, 168, 89], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 74 },
      1: { cellWidth: 28, halign: 'center' },
      2: { cellWidth: 28, halign: 'center' },
      3: { cellWidth: 28, halign: 'center' },
      4: { cellWidth: 28, halign: 'center' },
      5: { cellWidth: 91 },
    },
    didParseCell: (data) => {
      const rawText = String(data.cell.raw ?? '');
      if (rawText.startsWith('A. ') || rawText.startsWith('B. ')) {
        data.cell.styles.fillColor = [232, 240, 250];
        data.cell.styles.textColor = [10, 54, 108];
        data.cell.styles.fontStyle = 'bold';
      }
      if (
        data.column.index >= 1 &&
        data.column.index <= 4 &&
        ['Temuan', 'Rusak', 'Ada', 'Tidak'].includes(rawText) &&
        !(
          tableRows[data.row.index]?.[0] === 'Terdapat Genangan Air' ||
          tableRows[data.row.index]?.[0] === 'APAR Terhalang' ||
          tableRows[data.row.index]?.[0] === 'Hidrant Terhalang'
        )
      ) {
        data.cell.styles.textColor = [190, 18, 60];
        data.cell.styles.fontStyle = 'bold';
      }
    },
    margin: { left: 10, right: 10 },
  });

  // Signatures footer row
  const afterTableY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 180;
  const sigStartY = afterTableY > 170 ? (doc.addPage(), 20) : afterTableY + 8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(10, 54, 108);
  doc.text('TANDA TANGAN DIGITAL PETUGAS PATROLI (P1 / P2 / M1 / M2)', 10, sigStartY);

  const boxWidth = 65;
  const gap = 5.5;
  SECURITY_PATROL_SESSIONS.forEach((s, idx) => {
    const x = 10 + idx * (boxWidth + gap);
    const y = sigStartY + 3;
    const rec = logsBySession[s.code];
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, y, boxWidth, 26, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(10, 54, 108);
    doc.text(`Sesi ${s.code} (${s.windowLabel})`, x + 3, y + 4.5);

    if (rec?.signatureDataUrl && rec.signatureDataUrl.startsWith('data:image/')) {
      try {
        doc.addImage(rec.signatureDataUrl, 'PNG', x + 12, y + 6, 40, 13);
      } catch {
        // Skip invalid image bytes safely
      }
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(148, 163, 184);
      doc.text('(Belum TTD)', x + 22, y + 14);
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(51, 65, 85);
    doc.text(rec?.signatureName || rec?.officerName || '-', x + 3, y + 23.5);
  });

  const safeArea = area.id.replace(/[^a-z0-9-]+/gi, '_');
  doc.save(`Patroli_Keamanan_${safeArea}_${logDate}.pdf`);
}

export function exportSecurityPatrolMonthlyExcel(params: {
  area: SecurityPatrolAreaDefinition;
  yearMonth: string; // YYYY-MM
  allLogs: SecurityPatrolLogRecord[];
}): void {
  const { area, yearMonth, allLogs } = params;
  const monthDays = getDaysInMonth(yearMonth);
  const monthLogs = allLogs.filter(
    (l) => l.areaId === area.id && l.logDate.startsWith(yearMonth),
  );
  const lookup = new Map<string, SecurityPatrolLogRecord>();
  monthLogs.forEach((l) => {
    lookup.set(`${l.logDate}__${l.sessionCode}`, l);
  });

  // Sheet 1: Rekap Bulanan 4 Sesi
  const recapRows = monthDays.map((dateIso) => {
    const p1 = lookup.get(`${dateIso}__P1`);
    const p2 = lookup.get(`${dateIso}__P2`);
    const m1 = lookup.get(`${dateIso}__M1`);
    const m2 = lookup.get(`${dateIso}__M2`);
    const totalFilled = [p1, p2, m1, m2].filter(Boolean).length;
    const totalFindings =
      (p1?.findingsCount ?? 0) +
      (p2?.findingsCount ?? 0) +
      (m1?.findingsCount ?? 0) +
      (m2?.findingsCount ?? 0);
    return {
      Tanggal: formatIsoToDdMmYyyy(dateIso),
      Area: area.name,
      P1_Status: p1?.status ?? 'Belum Isi',
      P1_Petugas: p1?.officerName ?? '-',
      P2_Status: p2?.status ?? 'Belum Isi',
      P2_Petugas: p2?.officerName ?? '-',
      M1_Status: m1?.status ?? 'Belum Isi',
      M1_Petugas: m1?.officerName ?? '-',
      M2_Status: m2?.status ?? 'Belum Isi',
      M2_Petugas: m2?.officerName ?? '-',
      Sesi_Terisi: `${totalFilled}/4`,
      Total_Temuan: totalFindings,
    };
  });

  // Sheet 2: Detail Item Check
  const detailRows: Array<Record<string, string | number>> = [];
  monthLogs
    .slice()
    .sort((a, b) => a.logDate.localeCompare(b.logDate) || a.sessionCode.localeCompare(b.sessionCode))
    .forEach((rec) => {
      rec.items.forEach((it) => {
        detailRows.push({
          Tanggal: formatIsoToDdMmYyyy(rec.logDate),
          Area: rec.areaName,
          Sesi: rec.sessionCode,
          Petugas: rec.officerName,
          Bagian: it.section === 'A' ? 'A. Fasilitas & Lingkungan' : 'B. Keamanan',
          Item_Check: it.label,
          Hasil: it.value || '-',
          Status_Temuan: it.isFinding ? 'TEMUAN' : 'Normal',
          Catatan_Temuan: it.note || '-',
          Tindak_Lanjut: it.followUp || '-',
          Jumlah_Foto: it.photos?.length ?? 0,
        });
      });
    });

  // Sheet 3: Rekap Khusus Temuan
  const findingRows = detailRows.filter((r) => r.Status_Temuan === 'TEMUAN');

  const wb = XLSX.utils.book_new();
  const wsRecap = XLSX.utils.json_to_sheet(recapRows);
  wsRecap['!cols'] = [
    { wch: 13 },
    { wch: 24 },
    { wch: 12 },
    { wch: 18 },
    { wch: 12 },
    { wch: 18 },
    { wch: 12 },
    { wch: 18 },
    { wch: 12 },
    { wch: 18 },
    { wch: 11 },
    { wch: 13 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecap, 'Rekap_Bulanan_4_Sesi');

  const wsDetail = XLSX.utils.json_to_sheet(
    detailRows.length > 0
      ? detailRows
      : [{ Info: `Belum ada catatan patroli untuk ${area.name} pada bulan ${getMonthLabelId(yearMonth)}.` }],
  );
  XLSX.utils.book_append_sheet(wb, wsDetail, 'Detail_Item_Patroli');

  const wsFindings = XLSX.utils.json_to_sheet(
    findingRows.length > 0
      ? findingRows
      : [{ Info: `Tidak ada temuan tercatat pada ${getMonthLabelId(yearMonth)}.` }],
  );
  XLSX.utils.book_append_sheet(wb, wsFindings, 'Daftar_Temuan');

  const safeArea = area.id.replace(/[^a-z0-9-]+/gi, '_');
  XLSX.writeFile(wb, `Patroli_Keamanan_Bulanan_${safeArea}_${yearMonth}.xlsx`);
}
