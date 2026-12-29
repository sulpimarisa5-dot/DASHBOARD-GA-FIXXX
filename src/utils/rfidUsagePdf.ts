import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { VehicleCardUsageRecord } from '../types/erp';
import { drawMayapadaHeaderBanner, withMayapadaLogo } from './pdfBrandLogo';
import { compareUsageChronological, normalizeUsageDateIso } from './vehicleUsageExcel';

const idr = (n: number) => `Rp ${Math.round(n || 0).toLocaleString('id-ID')}`;
const fmtDate = (iso: string) => {
  const m = normalizeUsageDateIso(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '-';
};
const spend = (r: VehicleCardUsageRecord) =>
  typeof r.fuelCost === 'number' && r.fuelCost > 0 ? r.fuelCost : Math.max(0, (Number(r.initialBalance) || 0) - (Number(r.balanceAfter) || 0)) || Number(r.amount) || 0;

export function exportRfidUsagePdf(records: VehicleCardUsageRecord[], periodLabel: string): void {
  const sortedRecords = [...records].sort(compareUsageChronological);
  withMayapadaLogo((logoDataUrl) => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth();
    const { textStartX } = drawMayapadaHeaderBanner(doc, {
      width: W, height: 60, accentHeight: 4, badgeX: 24, badgeY: 11,
      badgeWidth: 122, badgeHeight: 38, badgeRadius: 6, badgeGap: 14, dataUrl: logoDataUrl,
    });
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text('REKAP PEMAKAIAN KENDARAAN OPERASIONAL & AMBULANS', textStartX, 26, { maxWidth: W - textStartX - 24 });
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    doc.text(`MAYAPADA HOSPITAL KUNINGAN — PERIODE: ${periodLabel.toUpperCase()} (Kartu RFID / BBM)`, textStartX, 44, { maxWidth: W - textStartX - 24 });
    doc.setTextColor(71, 85, 105); doc.setFontSize(8.5); doc.setFont('helvetica', 'italic');
    doc.text('Jl. H. R. Rasuna Said Kav C-18, Jakarta Selatan • Unit: General Affair', W / 2, 76, { align: 'center' });

    const totalLiters = sortedRecords.reduce((s, r) => s + (Number(r.fuelLiters) || 0), 0);
    const totalCost = sortedRecords.reduce((s, r) => s + spend(r), 0);
    const kpis: Array<[string, string, [number, number, number]]> = [
      ['TOTAL TRANSAKSI RFID', `${sortedRecords.length} Transaksi`, [13, 59, 122]],
      ['TOTAL VOLUME BBM', `${totalLiters.toFixed(2).replace('.', ',')} L`, [29, 99, 184]],
      ['TOTAL BIAYA RFID (BBM)', idr(totalCost), [22, 128, 60]],
    ];
    const kw = (W - 64) / 3;
    kpis.forEach(([label, value, color], i) => {
      const x = 32 + i * kw;
      doc.setFillColor(...color); doc.rect(x, 86, kw, 18, 'F');
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
      doc.text(label, x + kw / 2, 98, { align: 'center' });
      doc.setDrawColor(203, 213, 225); doc.rect(x, 104, kw, 24);
      doc.setTextColor(...color); doc.setFontSize(12);
      doc.text(value, x + kw / 2, 120, { align: 'center' });
    });

    const body = sortedRecords.map((r) => [
      fmtDate(r.usageDate),
      `${r.plateNumber} - ${r.vehicleName}`,
      (Number(r.topUp) || 0) > 0 ? idr(Number(r.topUp)) : '',
      idr(spend(r)),
      idr((Number(r.topUp) || 0) > 0 ? (Number(r.initialBalance) || 0) + (Number(r.topUp) || 0) : Number(r.balanceAfter) || 0),
      (Number(r.fuelLiters) || 0).toFixed(2).replace('.', ','),
      r.driver || '-', r.user || '-',
      [r.purpose, r.notes].filter(Boolean).join(' • ') || '-',
      r.portal || '-',
    ]);
    const last = sortedRecords[sortedRecords.length - 1];
    body.push(['', 'TOTAL', idr(sortedRecords.reduce((s, r) => s + (Number(r.topUp) || 0), 0)), idr(totalCost),
      last ? idr((Number(last.topUp) || 0) > 0 ? (Number(last.initialBalance) || 0) + (Number(last.topUp) || 0) : Number(last.balanceAfter) || 0) : idr(0),
      totalLiters.toFixed(2).replace('.', ','), '', '', '', '']);

    autoTable(doc, {
      startY: 138,
      head: [['Tanggal', 'Kendaraan', 'Kredit', 'Debit', 'Saldo Akhir', 'BBM (L)', 'Driver', 'User', 'Keperluan & Catatan', 'Portal']],
      body: body.length > 1 ? body : [['-', 'Belum ada transaksi', '', '', '', '', '', '', '', '']],
      styles: { fontSize: 7.5, cellPadding: 4, lineColor: [203, 213, 225], lineWidth: 0.5 },
      headStyles: { fillColor: [13, 59, 122], textColor: [255, 255, 255], fontStyle: 'bold' },
      margin: { left: 32, right: 32 },
    });

    let y = (doc as any).lastAutoTable.finalY + 16;
    const map = new Map<string, { vehicle: string; count: number; liters: number; cost: number }>();
    for (const r of sortedRecords) {
      const k = r.cardNumber || '-'; const prev = map.get(k);
      if (prev) { prev.count++; prev.liters += Number(r.fuelLiters) || 0; prev.cost += spend(r); }
      else map.set(k, { vehicle: `${r.plateNumber} - ${r.vehicleName}`, count: 1, liters: Number(r.fuelLiters) || 0, cost: spend(r) });
    }
    doc.setFillColor(29, 99, 184); doc.rect(32, y, 430, 18, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    doc.text('REKAP PER NOMOR KARTU RFID', 38, y + 13);
    const rows = Array.from(map.entries()).map(([card, s], i) => [String(i + 1), card, s.vehicle, String(s.count), s.liters.toFixed(2).replace('.', ','), idr(s.cost)]);
    rows.push(['', '', 'TOTAL REKAP', String(sortedRecords.length), totalLiters.toFixed(2).replace('.', ','), idr(totalCost)]);
    autoTable(doc, {
      startY: y + 18,
      head: [['NO', 'NO. KARTU RFID', 'KENDARAAN', 'JML TRANSAKSI', 'TOTAL BBM (L)', 'TOTAL BBM (Rp)']],
      body: rows,
      styles: { fontSize: 7.5, cellPadding: 4, lineColor: [203, 213, 225], lineWidth: 0.5 },
      headStyles: { fillColor: [13, 59, 122], textColor: [255, 255, 255], fontStyle: 'bold' },
      margin: { left: 32, right: W - 462 },
      tableWidth: 430,
    });
    y = (doc as any).lastAutoTable.finalY + 22;
    const today = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(`Jakarta, ${today}`, 32, y);
    const sig: Array<[string, string, string]> = [
      ['Membuat,', 'Diah Novita Sari', 'Staff GA'],
      ['Mengetahui,', 'Uly Puspita Sari', 'Kanit GA'],
      ['Menyetujui,', 'Suwari', 'KADEPT FMSGA'],
    ];
    sig.forEach(([label, name, role], i) => {
      const cx = 32 + (i + 0.5) * ((W - 64) / 3);
      doc.setFont('helvetica', 'bold'); doc.text(label, cx, y + 20, { align: 'center' });
      doc.text(name, cx, y + 78, { align: 'center' });
      const w = doc.getTextWidth(name); doc.line(cx - w / 2, y + 81, cx + w / 2, y + 81);
      doc.text(role, cx, y + 94, { align: 'center' });
    });
    doc.save(`Rekap_Pemakaian_Kartu_RFID-${new Date().toISOString().slice(0, 10)}.pdf`);
  });
}
