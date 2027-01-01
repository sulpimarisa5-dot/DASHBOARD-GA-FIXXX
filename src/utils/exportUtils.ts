import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { GeneratedReportPayload, MortuaryRecord } from '../types/erp';
import { drawMayapadaHeaderBanner, withMayapadaLogo } from './pdfBrandLogo';

function jakartaTodayIso(): string { return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()); }

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportRowsToExcel(
  filenameBase: string,
  title: string,
  columns: string[],
  rows: Array<Record<string, string | number>>,
  metadata?: { companyName?: string; periodLabel?: string; generatedBy?: string },
): void {
  const headerRows = [
    `<Row><Cell ss:StyleID="Title"><Data ss:Type="String">${escapeXml(metadata?.companyName ?? 'Mayapada Hospital Kuningan — GA Operations')}</Data></Cell></Row>`,
    `<Row><Cell ss:StyleID="Subtitle"><Data ss:Type="String">${escapeXml(title)}</Data></Cell></Row>`,
    `<Row><Cell ss:StyleID="Meta"><Data ss:Type="String">${escapeXml(
      `Periode: ${metadata?.periodLabel ?? 'Semua Data'} | Dibuat oleh: ${metadata?.generatedBy ?? 'GA System'} | Tanggal: ${jakartaTodayIso()}`,
    )}</Data></Cell></Row>`,
    `<Row></Row>`,
  ];

  const colHeaderRow = `<Row>${columns
    .map((c) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(c)}</Data></Cell>`)
    .join('')}</Row>`;

  const dataRows = rows
    .map(
      (r) =>
        `<Row>${columns
          .map((col) => {
            const raw = r[col] ?? '';
            const isNum = typeof raw === 'number' && Number.isFinite(raw);
            return `<Cell ss:StyleID="Cell"><Data ss:Type="${isNum ? 'Number' : 'String'}">${escapeXml(String(raw))}</Data></Cell>`;
          })
          .join('')}</Row>`,
    )
    .join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Title"><Font ss:Bold="1" ss:Size="13" ss:Color="#0F172A"/></Style>
  <Style ss:ID="Subtitle"><Font ss:Bold="1" ss:Size="11" ss:Color="#1D4ED8"/></Style>
  <Style ss:ID="Meta"><Font ss:Size="9" ss:Color="#475569"/></Style>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0B162C" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Cell"><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/></Borders></Style>
 </Styles>
 <Worksheet ss:Name="Laporan GA">
  <Table>
   ${headerRows.join('\n   ')}
   ${colHeaderRow}
   ${dataRows}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenameBase}-${jakartaTodayIso()}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportReportHtmlFile(report: GeneratedReportPayload): void {
  const kpiCards = report.kpis
    .map(
      (k) => `
      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:12px;background:#f8fafc;">
        <div style="font-size:11px;color:#475569;">${escapeXml(k.label)}</div>
        <div style="font-size:18px;font-weight:700;color:#0f172a;margin-top:4px;">${escapeXml(k.value)}</div>
      </div>`,
    )
    .join('');

  const tableHead = report.columns
    .map(
      (c) =>
        `<th style="text-align:left;padding:8px 10px;background:#0b162c;color:#fff;font-size:11px;border:1px solid #1e293b;">${escapeXml(c)}</th>`,
    )
    .join('');

  const tableBody = report.rows
    .map(
      (row) =>
        `<tr>${report.columns
          .map(
            (c) =>
              `<td style="padding:7px 10px;font-size:11px;border:1px solid #cbd5e1;color:#1e293b;">${escapeXml(String(row[c] ?? ''))}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(report.reportCode)} - ${escapeXml(report.category)}</title>
</head>
<body style="font-family:Arial,Helvetica,sans-serif;padding:32px;color:#0f172a;max-width:1040px;margin:0 auto;">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0b162c;padding-bottom:16px;margin-bottom:20px;">
    <div>
      <div style="font-size:18px;font-weight:800;color:#0b162c;">${escapeXml(report.companyName)}</div>
      <div style="font-size:12px;color:#475569;margin-top:2px;">${escapeXml(report.hospitalAddress)}</div>
      <div style="font-size:16px;font-weight:700;color:#1d4ed8;margin-top:10px;">Laporan Resmi ${escapeXml(report.category)}</div>
    </div>
    <div style="text-align:right;font-size:11px;color:#334155;">
      <div><strong>No. Laporan:</strong> ${escapeXml(report.reportCode)}</div>
      <div><strong>Periode:</strong> ${escapeXml(report.periodType)} (${escapeXml(report.dateFrom)} s/d ${escapeXml(report.dateTo)})</div>
      <div><strong>Tanggal Cetak:</strong> ${escapeXml(report.generatedAt)}</div>
      <div><strong>Dibuat Oleh:</strong> ${escapeXml(report.generatedBy)}</div>
    </div>
  </div>
  <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:20px;">
    ${kpiCards}
  </div>
  <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
    <thead><tr>${tableHead}</tr></thead>
    <tbody>${tableBody}</tbody>
  </table>
  <div style="font-size:12px;color:#334155;margin-bottom:28px;">
    <strong>Catatan Evaluasi:</strong> ${escapeXml(report.remarks)}
  </div>
  <div style="display:flex;justify-content:space-between;margin-top:32px;font-size:12px;">
    <div>
      <div>Disusun oleh,</div>
      <div style="height:48px;"></div>
      <div style="font-weight:700;border-top:1px solid #475569;padding-top:4px;">${escapeXml(report.approval.preparedBy)}</div>
    </div>
    <div style="text-align:right;">
      <div>Disetujui oleh (${escapeXml(report.approval.approverTitle)}),</div>
      <div style="height:48px;"></div>
      <div style="font-weight:700;border-top:1px solid #475569;padding-top:4px;">${escapeXml(report.approval.approverName)}</div>
    </div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${report.reportCode}-${report.category.replace(/\s+/g, '_')}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportMultiSheetExcel(
  filenameBase: string,
  sheets: Array<{ sheetName: string; columns: string[]; rows: Array<Record<string, string | number>> }>,
): void {
  const worksheetsXml = sheets
    .map((sheet) => {
      const safeName = sheet.sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Sheet';
      const headerRow = `<Row>${sheet.columns
        .map((c) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(c)}</Data></Cell>`)
        .join('')}</Row>`;
      const dataRows = sheet.rows
        .map(
          (r) =>
            `<Row>${sheet.columns
              .map((col) => {
                const raw = r[col] ?? '';
                const isNum = typeof raw === 'number' && Number.isFinite(raw);
                return `<Cell ss:StyleID="Cell"><Data ss:Type="${isNum ? 'Number' : 'String'}">${escapeXml(String(raw))}</Data></Cell>`;
              })
              .join('')}</Row>`,
        )
        .join('');
      return ` <Worksheet ss:Name="${escapeXml(safeName)}">
  <Table>
   ${headerRow}
   ${dataRows}
  </Table>
 </Worksheet>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0B162C" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Cell"><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/></Borders></Style>
 </Styles>
${worksheetsXml}
</Workbook>`;

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenameBase}-${jakartaTodayIso()}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportRowsToCsv(
  filenameBase: string,
  columns: string[],
  rows: Array<Record<string, string | number>>,
): void {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [
    columns.map(esc).join(','),
    ...rows.map((r) => columns.map((c) => esc(r[c])).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenameBase}-${jakartaTodayIso()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportRowsToPdf(
  filenameBase: string,
  title: string,
  columns: string[],
  rows: Array<Record<string, string | number>>,
  metadata?: { companyName?: string; subtitle?: string; generatedBy?: string; signatureFooter?: boolean },
): void {
  withMayapadaLogo((logoDataUrl) => {
    const orientation = columns.length >= 6 ? 'landscape' : 'portrait';
    const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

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

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.text(
      metadata?.companyName ?? 'Mayapada Hospital Kuningan — GA Operations',
      textStartX,
      26,
      { maxWidth: pageWidth - textStartX - 24 },
    );

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text(title, textStartX, 44, { maxWidth: pageWidth - textStartX - 24 });

    doc.setTextColor(51, 65, 85);
    doc.setFontSize(8.5);
    const metaLine = [
      metadata?.subtitle ? metadata.subtitle : null,
      `Dibuat oleh: ${metadata?.generatedBy ?? 'GA System'}`,
      `Tanggal Cetak: ${jakartaTodayIso()}`,
    ]
      .filter(Boolean)
      .join('  |  ');
    doc.text(metaLine, 32, 82);

    const tableBody = rows.map((r) => columns.map((c) => String(r[c] ?? '-')));

    autoTable(doc, {
      startY: 94,
      head: [columns],
      body: tableBody.length > 0 ? tableBody : [columns.map(() => '-')],
      styles: {
        fontSize: 8,
        cellPadding: 5,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.5,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [10, 54, 108],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      margin: { left: 32, right: 32, bottom: 32 },
    });

    if (metadata?.signatureFooter) {
      let y = ((doc as any).lastAutoTable?.finalY ?? 94) + 24;
      if (y > doc.internal.pageSize.getHeight() - 140) { doc.addPage(); y = 48; }
      const today = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
      doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
      doc.text(`Jakarta, ${today}`, 32, y);
      const sig: Array<[string, string, string]> = [
        ['Membuat,', 'Diah Novita Sari', 'Staff GA'],
        ['Mengetahui,', 'Uly Puspita Sari', 'Kanit GA'],
        ['Menyetujui,', 'Suwari', 'KADEPT FMSGA'],
      ];
      sig.forEach(([label, name, role], i) => {
        const cx = 32 + (i + 0.5) * ((pageWidth - 64) / 3);
        doc.setFont('helvetica', 'bold'); doc.text(label, cx, y + 20, { align: 'center' });
        doc.text(name, cx, y + 78, { align: 'center' });
        const w = doc.getTextWidth(name); doc.line(cx - w / 2, y + 81, cx + w / 2, y + 81);
        doc.text(role, cx, y + 94, { align: 'center' });
      });
    }
    doc.save(`${filenameBase}-${jakartaTodayIso()}.pdf`);
  });
}

export interface ChecklistExportLogInput {
  logDate: string;
  vehicleCategory: string;
  plateNumber: string;
  vehicleBrand: string;
  manufactureYear: string;
  shift: 'P' | 'S' | 'M';
  picName: string;
  driverParaf?: string;
  staffGaName?: string;
  staffGaParaf?: string;
  items: Array<{
    key: string;
    section: string;
    label: string;
    checked: boolean;
    status?: 'B' | 'R' | 'T/A';
    findingNote?: string;
    findingPhotoId?: string;
  }>;
  notes?: string;
}

function formatStatusForExport(section: string, status?: 'B' | 'R' | 'T/A'): string {
  if (!status) return '-';
  const isAsset = (section || '').toUpperCase().includes('KETERSEDIAAN ASSET');
  if (status === 'B') return isAsset ? 'Ada' : 'Baik';
  if (status === 'T/A') return 'Tidak Ada';
  return 'Tidak Baik';
}

export interface PivotedChecklistExportRow {
  displayDate: string;
  vehicleCategory: string;
  plateNumber: string;
  vehicleBrand: string;
  manufactureYear: string;
  section: string;
  label: string;
  shiftP: string;
  shiftS: string;
  shiftM: string;
  findingNotes: string;
  photoStatus: string;
  drivers: string;
  staffGa: string;
}

export function buildChecklistExportPivotRows(
  logs: ChecklistExportLogInput[],
  shiftStyle: 'full' | 'compact',
): PivotedChecklistExportRow[] {
  const shiftPrefix = (s: 'P' | 'S' | 'M') =>
    shiftStyle === 'full' ? (s === 'P' ? 'Pagi' : s === 'S' ? 'Siang' : 'Malam') : s;

  const map = new Map<
    string,
    {
      displayDate: string;
      vehicleCategory: string;
      plateNumber: string;
      vehicleBrand: string;
      manufactureYear: string;
      section: string;
      label: string;
      shiftP: string;
      shiftS: string;
      shiftM: string;
      notes: string[];
      hasPhoto: boolean;
      drivers: Set<string>;
      staffGa: Set<string>;
    }
  >();

  for (const log of logs) {
    const [yr, mo, dy] = (log.logDate || '').slice(0, 10).split('-');
    const displayDate = yr && mo && dy ? `${dy}/${mo}/${yr}` : log.logDate;
    const driverLabel = (log.driverParaf || log.picName || '').trim();
    const staffLabel = (log.staffGaParaf || log.staffGaName || '').trim();

    for (const item of log.items) {
      const groupKey = `${log.logDate}|${log.vehicleCategory}|${log.plateNumber}|${item.key}`;
      let entry = map.get(groupKey);
      if (!entry) {
        entry = {
          displayDate,
          vehicleCategory: log.vehicleCategory,
          plateNumber: log.plateNumber,
          vehicleBrand: log.vehicleBrand,
          manufactureYear: log.manufactureYear,
          section: item.section,
          label: item.label,
          shiftP: '-',
          shiftS: '-',
          shiftM: '-',
          notes: [],
          hasPhoto: false,
          drivers: new Set<string>(),
          staffGa: new Set<string>(),
        };
        map.set(groupKey, entry);
      }

      const statusText = formatStatusForExport(item.section, item.status);
      if (log.shift === 'P') entry.shiftP = statusText;
      else if (log.shift === 'S') entry.shiftS = statusText;
      else if (log.shift === 'M') entry.shiftM = statusText;

      if (item.findingNote && item.findingNote.trim()) {
        entry.notes.push(`[${shiftPrefix(log.shift)}] ${item.findingNote.trim()}`);
      }
      if (item.findingPhotoId && item.findingPhotoId.trim()) {
        entry.hasPhoto = true;
      }
      if (driverLabel) entry.drivers.add(`${shiftPrefix(log.shift)}: ${driverLabel}`);
      if (staffLabel) entry.staffGa.add(`${shiftPrefix(log.shift)}: ${staffLabel}`);
    }
  }

  return Array.from(map.values()).map((e) => ({
    displayDate: e.displayDate,
    vehicleCategory: e.vehicleCategory,
    plateNumber: e.plateNumber,
    vehicleBrand: e.vehicleBrand,
    manufactureYear: e.manufactureYear,
    section: e.section,
    label: e.label,
    shiftP: e.shiftP,
    shiftS: e.shiftS,
    shiftM: e.shiftM,
    findingNotes: e.notes.length > 0 ? e.notes.join(' ; ') : '-',
    photoStatus: e.hasPhoto ? 'Terlampir (Kamera)' : '-',
    drivers: e.drivers.size > 0 ? Array.from(e.drivers).join(' | ') : '-',
    staffGa: e.staffGa.size > 0 ? Array.from(e.staffGa).join(' | ') : '-',
  }));
}

export function exportChecklistDailyPdf(options: {
  title: string;
  categoryLabel: string;
  dateIso: string;
  generatedBy: string;
  plateNumber?: string;
  logs: ChecklistExportLogInput[];
}): void {
  withMayapadaLogo((logoDataUrl) => {
    const [yr, mo, dy] = (options.dateIso || '').slice(0, 10).split('-');
    const displayDate = yr && mo && dy ? `${dy}/${mo}/${yr}` : options.dateIso;
    const targetPlate = (options.plateNumber || '').trim();
    const normPlate = targetPlate.toUpperCase();
    const filteredLogs =
      normPlate && normPlate !== 'ALL'
        ? options.logs.filter((l) => l.plateNumber.trim().toUpperCase() === normPlate)
        : options.logs;

    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    const { textStartX } = drawMayapadaHeaderBanner(doc, {
      width: pageWidth,
      height: 62,
      accentHeight: 4,
      badgeX: 22,
      badgeY: 12,
      badgeWidth: 122,
      badgeHeight: 38,
      badgeRadius: 6,
      badgeGap: 14,
      dataUrl: logoDataUrl,
    });

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.text('Mayapada Hospital Kuningan — GA Operations', textStartX, 27);

    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'normal');
    const plateTitlePart = targetPlate && normPlate !== 'ALL' ? ` · ${targetPlate}` : '';
    doc.text(
      `${options.title} (${options.categoryLabel}${plateTitlePart}) — Laporan Harian ${displayDate}`,
      textStartX,
      46,
      { maxWidth: pageWidth - textStartX - 24 },
    );

    doc.setTextColor(51, 65, 85);
    doc.setFontSize(8.5);
    doc.text(
      `Tanggal Pemeriksaan: ${displayDate}${plateTitlePart}  |  Kolom Shift: Pagi / Siang / Malam  |  Dicetak oleh: ${options.generatedBy}`,
      22,
      82,
    );

  const columns = [
    'Tanggal',
    'Kategori',
    'Nomor Polisi',
    'Jenis / Merek',
    'Tahun',
    'Kelompok',
    'Item Pemeriksaan',
    'Pagi',
    'Siang',
    'Malam',
    'Keterangan Temuan',
    'Driver / Staff GA',
  ];

  const pivoted = buildChecklistExportPivotRows(filteredLogs, 'full');
  const rows: string[][] = pivoted.map((r) => [
    r.displayDate,
    r.vehicleCategory,
    r.plateNumber,
    r.vehicleBrand,
    r.manufactureYear,
    r.section,
    r.label,
    r.shiftP,
    r.shiftS,
    r.shiftM,
    r.photoStatus !== '-' && r.findingNotes !== '-'
      ? `${r.findingNotes} [Foto Terlampir]`
      : r.findingNotes,
    `${r.drivers} / ${r.staffGa}`,
  ]);

  autoTable(doc, {
    startY: 94,
    head: [columns],
    body:
      rows.length > 0
        ? rows
        : [
            [
              displayDate,
              options.categoryLabel,
              '-',
              '-',
              '-',
              '-',
              'Belum ada data ceklis tersimpan pada tanggal ini',
              '-',
              '-',
              '-',
              '-',
              '-',
            ],
          ],
    styles: {
      fontSize: 7.2,
      cellPadding: 4,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [13, 59, 122],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.8,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 22, right: 22, bottom: 28 },
  });

    const safeSlug = options.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const plateSlug =
      targetPlate && normPlate !== 'ALL'
        ? `-${targetPlate.replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '')}`
        : '';
    doc.save(`${safeSlug}-${options.categoryLabel.toLowerCase()}${plateSlug}-${options.dateIso}.pdf`);
  });
}

export function exportChecklistMonthlyExcel(options: {
  title: string;
  categoryLabel: string;
  monthIso: string;
  generatedBy: string;
  logs: ChecklistExportLogInput[];
}): void {
  const columns = [
    'Tanggal',
    'Kategori',
    'Nomor Polisi',
    'Jenis / Merek',
    'Tahun',
    'Kelompok',
    'Item Pemeriksaan',
    'P',
    'S',
    'M',
    'Keterangan Temuan',
    'Bukti Foto',
    'Driver',
    'Staff GA',
  ];

  const pivoted = buildChecklistExportPivotRows(options.logs, 'compact');
  const rows: Array<Record<string, string | number>> = pivoted.map((r) => ({
    Tanggal: r.displayDate,
    Kategori: r.vehicleCategory,
    'Nomor Polisi': r.plateNumber,
    'Jenis / Merek': r.vehicleBrand,
    Tahun: r.manufactureYear,
    Kelompok: r.section,
    'Item Pemeriksaan': r.label,
    P: r.shiftP,
    S: r.shiftS,
    M: r.shiftM,
    'Keterangan Temuan': r.findingNotes,
    'Bukti Foto': r.photoStatus,
    Driver: r.drivers,
    'Staff GA': r.staffGa,
  }));

  if (rows.length === 0) {
    rows.push({
      Tanggal: options.monthIso,
      Kategori: options.categoryLabel,
      'Nomor Polisi': '-',
      'Jenis / Merek': '-',
      Tahun: '-',
      Kelompok: '-',
      'Item Pemeriksaan': 'Belum ada data ceklis bulanan pada periode ini',
      P: '-',
      S: '-',
      M: '-',
      'Keterangan Temuan': '-',
      'Bukti Foto': '-',
      Driver: '-',
      'Staff GA': '-',
    });
  }

  const safeSlug = options.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  exportRowsToExcel(
    `${safeSlug}-${options.categoryLabel.toLowerCase()}-${options.monthIso}`,
    `${options.title} (${options.categoryLabel}) — Rekap Bulanan ${options.monthIso}`,
    columns,
    rows,
    {
      companyName: 'Mayapada Hospital Kuningan — GA Operations',
      periodLabel: `Bulan ${options.monthIso} (Kolom Shift: P / S / M)`,
      generatedBy: options.generatedBy,
    },
  );
}

export function exportMortuaryPatientToPdf(record: MortuaryRecord, generatedBy: string): void {
  withMayapadaLogo((logoDataUrl) => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 14;
    const contentWidth = pageWidth - marginX * 2;
    const d = record.details ?? {};

    const patientName = d.patientName?.trim() || '-';
    const noRm = d.noRm?.trim() || record.referenceNumber || '-';
    const ttl = [d.birthPlace?.trim(), d.birthDate?.trim()].filter(Boolean).join(', ') || '-';
    const fromRoom = d.fromRoom?.trim() || record.unit || '-';
    const roomNote = d.roomNote?.trim() || '-';
    const deathTime = d.deathTime?.trim() || '-';
    const downTime = d.downTime?.trim() || record.recordTime || '-';
    const ambulanceService = d.ambulanceService || '-';
    const ambulanceNote = d.ambulanceNote?.trim() || '';
    const deliveryAddress = d.deliveryAddress?.trim() || '-';
    const mortuaryOfficerName = d.mortuaryOfficerName?.trim() || record.responsibleStaff || '-';
    const familyName = d.familyName?.trim() || '-';

    const drawHeader = (sheetNumber: 1 | 2, sheetTitle: string, rightSub: string) => {
      const { textStartX } = drawMayapadaHeaderBanner(doc, {
        width: pageWidth,
        height: 26,
        accentHeight: 1.8,
        badgeX: marginX,
        badgeY: 4.6,
        badgeWidth: 46,
        badgeHeight: 16.8,
        badgeRadius: 2.5,
        badgeGap: 4.5,
        dataUrl: logoDataUrl,
      });

      const titleMaxW = pageWidth - marginX - 36 - textStartX;
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text('MAYAPADA HOSPITAL KUNINGAN', textStartX, 9.8, { maxWidth: titleMaxW });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.text(`GA Operations · Kamar Jenazah · ${sheetTitle}`, textStartX, 15.6, {
        maxWidth: titleMaxW,
      });
      doc.setFontSize(7.2);
      doc.text(
        `Tanggal: ${record.recordDate}`,
        textStartX,
        21.2,
        { maxWidth: titleMaxW },
      );

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(`SHEET ${sheetNumber} / 2`, pageWidth - marginX, 10.2, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.text(rightSub, pageWidth - marginX, 16, { align: 'right', maxWidth: 40 });
      doc.setTextColor(15, 23, 42);
    };

    const drawFooter = (sheetLabel: string) => {
      doc.setDrawColor(203, 213, 225);
      doc.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `${sheetLabel} · Dicetak oleh ${generatedBy} pada ${jakartaTodayIso()}`,
        marginX,
        pageHeight - 8,
      );
      doc.text('Mayapada Hospital Kuningan — GA Operations', pageWidth - marginX, pageHeight - 8, {
        align: 'right',
      });
      doc.setTextColor(15, 23, 42);
    };

    const tryAddSignatureImage = (
      dataUrl: string | undefined,
      x: number,
      y: number,
      w: number,
      h: number,
    ) => {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
      try {
        const fmt =
          dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')
            ? 'JPEG'
            : 'PNG';
        doc.addImage(dataUrl, fmt, x, y, w, h, undefined, 'FAST');
      } catch {
        // Ignore malformed signature image
      }
    };

    const renderAlignedKvTable = (
      startY: number,
      headerTitle: string,
      headerFill: [number, number, number],
      entries: Array<[string, string]>,
    ) => {
      const labelW = 54;
      const colonW = 5.5;
      const valueW = contentWidth - labelW - colonW;

      autoTable(doc, {
        startY,
        margin: { left: marginX, right: marginX },
        theme: 'plain',
        styles: {
          fontSize: 9,
          cellPadding: { top: 2.8, bottom: 2.8, left: 2.5, right: 2.5 },
          textColor: [15, 23, 42],
          lineColor: [226, 232, 240],
          lineWidth: { bottom: 0.25 },
          overflow: 'linebreak',
          valign: 'top',
        },
        headStyles: {
          fillColor: headerFill,
          textColor: 255,
          fontStyle: 'bold',
          fontSize: 9,
          cellPadding: { top: 2.8, bottom: 2.8, left: 3, right: 3 },
          lineWidth: 0,
        },
        columnStyles: {
          0: {
            cellWidth: labelW,
            fontStyle: 'bold',
            fillColor: [248, 250, 252],
            cellPadding: { top: 2.8, bottom: 2.8, left: 3, right: 1.5 },
          },
          1: {
            cellWidth: colonW,
            halign: 'center',
            fontStyle: 'bold',
            textColor: [71, 85, 105],
            fillColor: [248, 250, 252],
            cellPadding: { top: 2.8, bottom: 2.8, left: 0.5, right: 0.5 },
          },
          2: {
            cellWidth: valueW,
            cellPadding: { top: 2.8, bottom: 2.8, left: 2.5, right: 3 },
          },
        },
        head: [[{ content: headerTitle, colSpan: 3 }]],
        body: entries.map(([label, value]) => [label, ':', value]),
        tableLineColor: [203, 213, 225],
        tableLineWidth: 0.25,
      });
    };

    // ==================== SHEET 1: FORM LOGBOOK INFORMASI PASIEN ====================
    drawHeader(1, 'Form Logbook Informasi Pasien', `Pasien: ${patientName.slice(0, 22)}`);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(10, 54, 108);
    doc.text('A. INFORMASI PASIEN', marginX, 36);
    doc.setTextColor(15, 23, 42);

    renderAlignedKvTable(39, 'Informasi Pasien', [10, 54, 108], [
      ['1. Nama Pasien', patientName],
      ['2. No. RM', noRm],
      ['3. Tempat, Tanggal Lahir', ttl],
      ['4. Dari Ruangan', fromRoom],
      ['Keterangan (Optional)', roomNote],
      ['5. Waktu Meninggal', deathTime],
      ['6. Jam Turun', downTime],
    ]);

    const afterPatientY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 112;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(10, 54, 108);
    doc.text('B. PELAYANAN AMBULANCE & ALAMAT PENGANTARAN', marginX, afterPatientY + 9);
    doc.setTextColor(15, 23, 42);

    const ambulanceRows: Array<[string, string]> = [['Pelayanan Ambulance', ambulanceService]];
    if (ambulanceService === 'Ambulance Luar' || ambulanceNote) {
      ambulanceRows.push(['Keterangan (Ambulance Luar)', ambulanceNote || '-']);
    }
    ambulanceRows.push(['Alamat Pengantaran', deliveryAddress]);

    renderAlignedKvTable(
      afterPatientY + 12,
      'Pelayanan & Pengantaran',
      [0, 168, 89],
      ambulanceRows,
    );

    const afterAmbY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 160;
    const sigSectionY = Math.min(afterAmbY + 12, pageHeight - 76);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(10, 54, 108);
    doc.text('C. SERAH TERIMA & PENGESAHAN', marginX, sigSectionY);
    doc.setTextColor(15, 23, 42);

    const boxGap = 8;
    const boxW = (contentWidth - boxGap) / 2;
    const boxH = 44;
    const boxY = sigSectionY + 4;

    // Box 1: Petugas Mortuary
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(marginX, boxY, boxW, boxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('1. Petugas Mortuary', marginX + boxW / 2, boxY + 6, { align: 'center' });
    tryAddSignatureImage(d.mortuaryOfficerSignature, marginX + 10, boxY + 9, boxW - 20, 22);
    doc.setDrawColor(148, 163, 184);
    doc.line(marginX + 12, boxY + 34, marginX + boxW - 12, boxY + 34);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(mortuaryOfficerName, marginX + boxW / 2, boxY + 40, { align: 'center' });

    // Box 2: Keluarga
    const rightBoxX = marginX + boxW + boxGap;
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(rightBoxX, boxY, boxW, boxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('2. Keluarga Pasien', rightBoxX + boxW / 2, boxY + 6, { align: 'center' });
    tryAddSignatureImage(d.familySignature, rightBoxX + 10, boxY + 9, boxW - 20, 22);
    doc.setDrawColor(148, 163, 184);
    doc.line(rightBoxX + 12, boxY + 34, rightBoxX + boxW - 12, boxY + 34);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(familyName, rightBoxX + boxW / 2, boxY + 40, { align: 'center' });

    drawFooter('Sheet 1 / 2 · Form Logbook Informasi Pasien');

    // ==================== SHEET 2: FORM LOGBOOK INFORMASI PETUGAS KAMAR JENAZAH ====================
    doc.addPage();
    drawHeader(2, 'Form Logbook Informasi Petugas', `No. RM: ${noRm}`);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(10, 54, 108);
    doc.text('A. INFORMASI PETUGAS KAMAR JENAZAH', marginX, 36);
    doc.setTextColor(15, 23, 42);

    renderAlignedKvTable(39, 'Informasi Penugasan & Medis', [10, 54, 108], [
      ['Nama Pasien / No. RM', `${patientName} (${noRm})`],
      ['1. Jam Pemanggilan Petugas', d.officerCallTime?.trim() || '-'],
      ['2. Mobil in Area', d.mobilInArea?.trim() || '-'],
      ['   Mobil Out Area', d.mobilOutArea?.trim() || '-'],
      ['3. Diagnosa Penyakit', d.diseaseDiagnosis?.trim() || '-'],
      ['   Jenis Penyakit', d.diseaseType?.trim() || '-'],
    ]);

    const afterOfficerY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 102;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(10, 54, 108);
    doc.text(
      /khusus|antraks|ebola/i.test(d.diseaseType || '')
        ? 'B. CEKLIST APD PENYAKIT KHUSUS'
        : `B. ${(d.apdChecklistTitle || 'CEKLIST APD PETUGAS KAMAR JENAZAH').toUpperCase()}`,
      marginX,
      afterOfficerY + 9,
    );
    doc.setTextColor(15, 23, 42);

    const apdBody =
      d.apdItems && d.apdItems.length > 0
        ? d.apdItems.map((it, i) => [
            String(i + 1),
            it.item,
            it.checked
              ? 'Ya (Digunakan)'
              : it.optional
                ? 'Tidak (Opsional)'
                : 'Tidak',
          ])
        : [['-', 'Belum ada item Ceklist APD tercatat', '-']];

    autoTable(doc, {
      startY: afterOfficerY + 12,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      styles: { fontSize: 8.8, cellPadding: 2.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
      headStyles: { fillColor: [0, 168, 89], textColor: 255, fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 14, halign: 'center' },
        1: { cellWidth: contentWidth - 62 },
        2: { cellWidth: 48, fontStyle: 'bold', halign: 'center' },
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index === 2) {
          const val = String(hookData.cell.raw ?? '');
          if (val === 'Tidak') {
            hookData.cell.styles.textColor = [220, 38, 38];
            hookData.cell.styles.fillColor = [254, 242, 242];
          } else if (val.startsWith('Ya')) {
            hookData.cell.styles.textColor = [21, 128, 61];
            hookData.cell.styles.fillColor = [240, 253, 244];
          }
        }
      },
      head: [['No', 'Item Kelengkapan APD', 'Status']],
      body: apdBody,
    });

    const afterApdY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 155;

    // Section C: Bukti Dokumentasi
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(10, 54, 108);
    doc.text('C. BUKTI DOKUMENTASI', marginX, afterApdY + 9);
    doc.setTextColor(15, 23, 42);

    let nextSectionY = afterApdY + 13;
    const photos = d.documentationPhotos ?? [];
    if (photos.length > 0) {
      const maxPhotos = Math.min(3, photos.length);
      const photoGap = 4;
      const photoW = (contentWidth - photoGap * (maxPhotos - 1)) / Math.max(maxPhotos, 3);
      const photoH = 30;
      for (let i = 0; i < maxPhotos; i += 1) {
        const px = marginX + i * (photoW + photoGap);
        doc.setDrawColor(203, 213, 225);
        doc.rect(px, nextSectionY, photoW, photoH);
        tryAddSignatureImage(photos[i].dataUrl, px + 0.5, nextSectionY + 0.5, photoW - 1, photoH - 1);
      }
      nextSectionY += photoH + 8;
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Belum ada foto bukti dokumentasi terlampir.', marginX, nextSectionY + 4);
      doc.setTextColor(15, 23, 42);
      nextSectionY += 12;
    }

    // Section D: Pengesahan Petugas Security
    const secTitleY = Math.min(nextSectionY + 2, pageHeight - 66);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(10, 54, 108);
    doc.text('D. PENGESAHAN PETUGAS SECURITY', marginX, secTitleY);
    doc.setTextColor(15, 23, 42);

    const secBoxW = 86;
    const secBoxH = 42;
    const secBoxY = secTitleY + 4;
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(marginX, secBoxY, secBoxW, secBoxH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('Petugas Security', marginX + secBoxW / 2, secBoxY + 6, { align: 'center' });
    tryAddSignatureImage(d.securityOfficerSignature, marginX + 10, secBoxY + 9, secBoxW - 20, 21);
    doc.setDrawColor(148, 163, 184);
    doc.line(marginX + 12, secBoxY + 33, marginX + secBoxW - 12, secBoxY + 33);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(d.securityOfficerName?.trim() || '-', marginX + secBoxW / 2, secBoxY + 39, {
      align: 'center',
    });

    drawFooter('Sheet 2 / 2 · Form Logbook Informasi Petugas Kamar Jenazah');

    const safeRm = noRm.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 24) || 'pasien';
    doc.save(`Logbook-Mortuary-${safeRm}.pdf`);
  });
}



