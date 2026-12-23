import { jsPDF } from 'jspdf';

export interface AnalyticsChartPdfItem { label: string; value: number; }

export function exportAnalyticsChartPdf(opts: {
  title: string; subtitle: string; items: AnalyticsChartPdfItem[]; fileName: string; color?: [number, number, number];
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const [r, g, b] = opts.color ?? [37, 99, 235];
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(13, 59, 122);
  doc.text(opts.title, 40, 48);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(100, 116, 139);
  doc.text(opts.subtitle, 40, 66);
  const chartX = 110, chartY = 100, chartW = pageW - chartX - 50, chartH = pageH - chartY - 90;
  const max = Math.max(1, ...opts.items.map((i) => i.value));
  const fmt = (v: number) => `Rp ${Math.round(v).toLocaleString('id-ID')}`;
  doc.setFontSize(8);
  for (let i = 0; i <= 4; i++) {
    const val = (max / 4) * i; const y = chartY + chartH - (chartH / 4) * i;
    doc.setDrawColor(203, 213, 225); doc.setLineDashPattern([3, 3], 0);
    doc.line(chartX, y, chartX + chartW, y); doc.setLineDashPattern([], 0);
    doc.setTextColor(100, 116, 139); doc.text(fmt(val), chartX - 8, y + 3, { align: 'right' });
  }
  const n = Math.max(1, opts.items.length);
  const slotW = chartW / n; const barW = Math.min(46, slotW * 0.55);
  opts.items.forEach((item, idx) => {
    const h = (item.value / max) * chartH;
    const x = chartX + slotW * idx + (slotW - barW) / 2;
    const y = chartY + chartH - h;
    doc.setFillColor(r, g, b);
    doc.roundedRect(x, y, barW, Math.max(h, 1), 4, 4, 'F');
    doc.setTextColor(51, 65, 85); doc.setFontSize(8);
    doc.text(item.label, x + barW / 2, chartY + chartH + 16, { align: 'center' });
    if (item.value > 0) doc.text(fmt(item.value), x + barW / 2, y - 6, { align: 'center' });
  });
  doc.setDrawColor(148, 163, 184); doc.line(chartX, chartY + chartH, chartX + chartW, chartY + chartH);
  doc.save(opts.fileName);
}
