import ExcelJS from 'exceljs';

export type AccessFloor = '5' | '7' | '8';

export interface AccessCardAuditEntry {
  id: string;
  kind: 'fisik' | 'pasien';
  floor: AccessFloor;
  cardNumber: string; // e.g. '5011-1'
  // Fisik fields
  statusFisik?: 'Ada' | 'Rusak' | 'Hilang';
  // Pasien fields
  noRm?: string;
  namaPasien?: string;
  ruang?: string;
  tanggalPeminjaman?: string;
  returned?: string; // 'true' when returned
  tanggalKembali?: string;
  // Shared metadata
  tanggalAudit?: string;
  petugas?: string;
  keterangan?: string;
  updatedAt?: string;
  /** 'visitor' entries belong to Audit Kartu Visitor; absent = Akses. */
  variant?: string;
}

export const FLOOR_5_CARDS = [
  '5001', '5002', '5003', '5005', '5006', '5007', '5008', '5009', '5010',
  '5011-1', '5011-2', '5011-3', '5011-5', '5011-6',
  '5012-1', '5012-2', '5012-3', '5012-5', '5012-6',
  '5015', '5016', '5017', '5018', '5019', '5020', '5021',
] as const;

export const FLOOR_7_CARDS = [
  '7001', '7002', '7003', '7005', '7006-1', '7006-2', '7007',
  '7008-1', '7008-2', '7009-1', '7009-2', '7009-3',
  '7010-1', '7010-2', '7010-3',
  '7011-1', '7011-2', '7011-3', '7011-5', '7011-6',
  '7012-1', '7012-2',
  '7015-1', '7015-2', '7015-3', '7015-5', '7015-6',
  '7016-1', '7016-2', '7016-3', '7016-5', '7016-6',
  '7017',
] as const;

export const FLOOR_8_CARDS = [
  '8001', '8002', '8003', '8004', '8005', '8006', '8007', '8008', '8009', '8010',
  '8011-1', '8011-2', '8012-1', '8012-2', '8015-1', '8015-2',
  '8016-1', '8016-2', '8017-1', '8017-2', '8017-3',
  '8018-1', '8018-2', '8019',
] as const;

export const ACCESS_CARDS_BY_FLOOR: Record<AccessFloor, readonly string[]> = {
  '5': FLOOR_5_CARDS,
  '7': FLOOR_7_CARDS,
  '8': FLOOR_8_CARDS,
};

export const ALL_ACCESS_CARDS: Array<{ floor: AccessFloor; cardNumber: string }> = [
  ...FLOOR_5_CARDS.map((cardNumber) => ({ floor: '5' as AccessFloor, cardNumber })),
  ...FLOOR_7_CARDS.map((cardNumber) => ({ floor: '7' as AccessFloor, cardNumber })),
  ...FLOOR_8_CARDS.map((cardNumber) => ({ floor: '8' as AccessFloor, cardNumber })),
];

export const TOTAL_ACCESS_CARDS = ALL_ACCESS_CARDS.length; // 83

export function inferFloorFromCard(cardNumber: string): AccessFloor {
  const trimmed = (cardNumber || '').trim();
  if (trimmed.startsWith('7')) return '7';
  if (trimmed.startsWith('8')) return '8';
  return '5';
}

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

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const NO_BORDER: Partial<ExcelJS.Borders> = {};
const WHITE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFFFFF' },
};

const NAVY_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0A366C' },
};


export type AccessCardAuditCategory = 'regist' | 'pasien' | 'rusakHilang';
export interface AccessCardAuditState {
  categoryMap: Map<string, AccessCardAuditCategory>;
  determiningMap: Map<string, AccessCardAuditEntry>;
  activeLoans: AccessCardAuditEntry[];
  adaDiPos: number;
  diPasien: number;
  rusakHilang: number;
}
function accessAuditSortKey(e: AccessCardAuditEntry): string {
  return `${(e.tanggalAudit || e.updatedAt || '').slice(0, 10)}|${e.updatedAt || ''}|${e.id}`;
}
/**
 * One card = exactly one category, decided by its newest determining entry
 * (same rule as parking audit): pasien Rusak/Hilang or fisik Rusak/Hilang
 * -> Rusak/Hilang; active pasien Ada -> Di Pasien; returned pasien Ada or
 * fisik Ada -> Ada di Pos. Screen KPI/tiles/list and Excel share this.
 */
export function accessAuditDateOf(e: AccessCardAuditEntry): string {
  return (e.tanggalAudit || e.updatedAt || '').slice(0, 10);
}
export function resolveAccessCardAuditState(entries: AccessCardAuditEntry[], opts: { asOf?: string } = {}): AccessCardAuditState {
  const byCard = new Map<string, AccessCardAuditEntry[]>();
  for (const e of entries) {
    if (!e?.cardNumber || (e.kind !== 'fisik' && e.kind !== 'pasien')) continue;
    const key = e.cardNumber.trim();
    byCard.set(key, [...(byCard.get(key) || []), e]);
  }
  const state: AccessCardAuditState = { categoryMap: new Map(), determiningMap: new Map(), activeLoans: [], adaDiPos: 0, diPasien: 0, rusakHilang: 0 };
  for (const [key, list] of byCard) {
    const sorted = [...list].sort((a, b) => accessAuditSortKey(b).localeCompare(accessAuditSortKey(a)));
    let determining = sorted[0];
    const returnedAsOf = (e: AccessCardAuditEntry) => e.returned === 'true' && (!opts.asOf || !(e.tanggalKembali || '').slice(0, 10) || (e.tanggalKembali || '').slice(0, 10) <= opts.asOf);
    const eventDate = determining.kind === 'pasien' && returnedAsOf(determining)
      ? (determining.tanggalKembali || '').slice(0, 10) || (determining.tanggalAudit || '').slice(0, 10)
      : (determining.tanggalAudit || determining.updatedAt || '').slice(0, 10);
    const laterLoan = sorted.filter((e) => e.kind === 'pasien' && e.id !== determining.id && !returnedAsOf(e) && (e.tanggalPeminjaman || '').slice(0, 10) > eventDate)
      .sort((a, b) => `${(b.tanggalPeminjaman || '').slice(0, 10)}|${accessAuditSortKey(b)}`.localeCompare(`${(a.tanggalPeminjaman || '').slice(0, 10)}|${accessAuditSortKey(a)}`))[0];
    // Rusak/Hilang precedence: only a newer Ada audit clears it.
    if (laterLoan && determining.statusFisik !== 'Rusak' && determining.statusFisik !== 'Hilang') determining = laterLoan;
    let category: AccessCardAuditCategory;
    if (determining.statusFisik === 'Rusak' || determining.statusFisik === 'Hilang') category = 'rusakHilang';
    else if (determining.kind === 'pasien' && !returnedAsOf(determining)) category = 'pasien';
    else category = 'regist';
    state.categoryMap.set(key, category);
    state.determiningMap.set(key, determining);
    if (category === 'regist') state.adaDiPos += 1;
    else if (category === 'pasien') { state.diPasien += 1; state.activeLoans.push(determining); }
    else { state.rusakHilang += 1; if (determining.kind === 'pasien' && !(determining.returned === 'true' && (!opts.asOf || !(determining.tanggalKembali || '').slice(0, 10) || (determining.tanggalKembali || '').slice(0, 10) <= opts.asOf))) state.activeLoans.push(determining); }
  }
  state.activeLoans.sort((a, b) => accessAuditSortKey(b).localeCompare(accessAuditSortKey(a)));
  return state;
}

export function formatAccessUnit(floor: AccessFloor | string): string {
  const f = String(floor || '').trim();
  if (f === '5' || f === '7' || f === '8') return `IPD ${f}`;
  return f || '-';
}

export function summarizeAccessCardAudit(
  allEntries: AccessCardAuditEntry[],
  from?: string,
  to?: string,
): {
  rowEntries: AccessCardAuditEntry[];
  adaDiRegistCount: number;
  adaDiPasienCount: number;
  rusakHilangCount: number;
} {
  const asOfEntries = allEntries.filter((e) => {
    const d = accessAuditDateOf(e);
    return Boolean(d) && (!to || d <= to);
  });
  const rowEntries = asOfEntries
    .filter((e) => {
      const d = accessAuditDateOf(e);
      return Boolean(d) && (!from || d >= from);
    })
    .sort((a, b) => accessAuditSortKey(b).localeCompare(accessAuditSortKey(a)));
  const state = resolveAccessCardAuditState(asOfEntries, { asOf: to });
  return {
    rowEntries,
    adaDiRegistCount: state.adaDiPos,
    adaDiPasienCount: state.diPasien,
    rusakHilangCount: state.rusakHilang,
  };
}

export async function exportAccessCardAuditExcel(opts: {
  entries: AccessCardAuditEntry[];
  userName?: string;
  variant?: 'akses' | 'visitor';
  from?: string;
  to?: string;
}): Promise<void> {
  const { userName, from, to } = opts;
  if (from && to && from > to) throw new Error('Rentang tanggal audit terbalik: tanggal awal tidak boleh setelah tanggal akhir.');
  // State as of period end (prior unreturned/rusak/hilang stays visible),
  // identical to the screen period filter.
  const entries = opts.entries.filter((e) => { const d = accessAuditDateOf(e); return Boolean(d) && (!to || d <= to); });
  const isVisitor = opts.variant === 'visitor';
  const cardLabel = isVisitor ? 'Visitor' : 'Akses';
  // One category per card, shared with the screen.
  const auditState = resolveAccessCardAuditState(entries, { asOf: to });
  const extraCards = [...auditState.determiningMap.keys()]
    .filter((num) => !ALL_ACCESS_CARDS.some((c) => c.cardNumber === num))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((cardNumber) => ({ floor: inferFloorFromCard(cardNumber), cardNumber }));
  const allCards = [...ALL_ACCESS_CARDS, ...extraCards].map((item, idx) => {
    const category = auditState.categoryMap.get(item.cardNumber);
    const determining = auditState.determiningMap.get(item.cardNumber);
    return {
      no: idx + 1,
      floor: item.floor,
      cardNumber: item.cardNumber,
      category,
      fisik: category === 'regist' || category === 'rusakHilang' ? determining : undefined,
      pasien: category === 'pasien' || (category === 'rusakHilang' && determining?.kind === 'pasien') ? determining : undefined,
      determining,
    };
  });
  const adaDiPosCount = auditState.adaDiPos;
  const diPasienCount = auditState.diPasien;
  const rusakHilangCount = auditState.rusakHilang;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mayapada Hospital Kuningan - General Affairs Operations';
  wb.created = new Date();

  const ws = wb.addWorksheet(`Rekap Audit Kartu ${cardLabel}`, {
    views: [{ showGridLines: true }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: {
        left: 0.3,
        right: 0.3,
        top: 0.35,
        bottom: 0.35,
        header: 0.15,
        footer: 0.15,
      },
      printTitlesRow: '8:8',
    },
  });

  // 13 balanced columns A..M
  ws.columns = [
    { width: 5.5 },  // A: NO
    { width: 10 },   // B: LANTAI
    { width: 12 },   // C: NAMA KARTU
    { width: 15 },   // D: LOKASI / RUANG
    { width: 12.5 }, // E: TANGGAL AUDIT
    { width: 16 },   // F: PETUGAS PEMERIKSA
    { width: 15 },   // G: STATUS FISIK
    { width: 12 },   // H: KONDISI
    { width: 14 },   // I: STATUS PASIEN
    { width: 13 },   // J: NO RM
    { width: 22 },   // K: NAMA PASIEN / RUANGAN
    { width: 21 },   // L: KETERANGAN
    { width: 18 },   // M: PARAF VERIFIKASI
  ];

  // Row 1: Banner Title 1 (#0A366C)
  ws.mergeCells('A1:M1');
  const r1 = ws.getCell('A1');
  r1.value = 'MAYAPADA HOSPITAL KUNINGAN — GENERAL AFFAIRS OPERATIONS';
  r1.fill = NAVY_FILL;
  r1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  r1.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Row 2: Banner Title 2 (#0A366C + thick bottom green line #00A859)
  ws.mergeCells('A2:M2');
  const r2 = ws.getCell('A2');
  r2.value = `REKAPITULASI AUDIT KARTU ${cardLabel.toUpperCase()} (${allCards.length} KARTU)`;
  r2.fill = NAVY_FILL;
  r2.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  r2.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 22;
  for (let col = 1; col <= 13; col += 1) {
    ws.getCell(2, col).border = {
      bottom: { style: 'thick', color: { argb: 'FF00A859' } },
    };
  }

  // Row 3: Meta subtitle strip
  ws.mergeCells('A3:M3');
  const r3 = ws.getCell('A3');
  r3.value = `Dicetak: ${fmtNowTimestamp()}   |   Petugas: ${userName || 'GA Operations'}   |   Periode: ${fmtDdMmYyyy(from)} - ${fmtDdMmYyyy(to)}   |   Total Kartu Terdaftar: ${allCards.length}   |   Lantai 5: ${FLOOR_5_CARDS.length}   |   Lantai 7: ${FLOOR_7_CARDS.length}   |   Lantai 8: ${FLOOR_8_CARDS.length}`;
  r3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  r3.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };
  r3.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 17;

  ws.getRow(4).height = 8;

  // Rows 5-6: 4 KPI Cards across A:M
  const kpiCards: Array<{
    range: string;
    valRange: string;
    label: string;
    value: number;
    bg: string;
    accent: string;
    valColor: string;
  }> = [
    {
      range: 'A5:C5',
      valRange: 'A6:C6',
      label: 'TOTAL KARTU TERDAFTAR',
      value: allCards.length,
      bg: 'FFEFF6FF',
      accent: 'FF0A366C',
      valColor: 'FF0A366C',
    },
    {
      range: 'D5:F5',
      valRange: 'D6:F6',
      label: 'FISIK KARTU ADA DI POS',
      value: adaDiPosCount,
      bg: 'FFECFDF5',
      accent: 'FF00A859',
      valColor: 'FF047857',
    },
    {
      range: 'G5:J5',
      valRange: 'G6:J6',
      label: 'KARTU BERADA DI PASIEN',
      value: diPasienCount,
      bg: 'FFF0F9FF',
      accent: 'FF0284C7',
      valColor: 'FF0369A1',
    },
    {
      range: 'K5:M5',
      valRange: 'K6:M6',
      label: 'KARTU RUSAK / HILANG',
      value: rusakHilangCount,
      bg: 'FFFFF1F2',
      accent: 'FFE11D48',
      valColor: 'FFBE123C',
    },
  ];

  ws.getRow(5).height = 17;
  ws.getRow(6).height = 24;

  for (const card of kpiCards) {
    ws.mergeCells(card.range);
    ws.mergeCells(card.valRange);
    const labelCell = ws.getCell(card.range.split(':')[0]);
    const valCell = ws.getCell(card.valRange.split(':')[0]);

    labelCell.value = card.label;
    labelCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF475569' } };
    labelCell.alignment = { horizontal: 'center', vertical: 'bottom' };

    valCell.value = card.value;
    valCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: card.valColor } };
    valCell.alignment = { horizontal: 'center', vertical: 'top' };

    const startCol = Number(ws.getCell(card.range.split(':')[0]).col);
    const endCol = Number(ws.getCell(card.range.split(':')[1]).col);
    for (let c = startCol; c <= endCol; c += 1) {
      const topC = ws.getCell(5, c);
      const botC = ws.getCell(6, c);
      topC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: card.bg } };
      botC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: card.bg } };
      topC.border = {
        top: { style: 'medium', color: { argb: card.accent } },
        left: c === startCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
        right: c === endCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
      };
      botC.border = {
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: c === startCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
        right: c === endCol ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
      };
    }
  }

  ws.getRow(7).height = 10;

  // Row 8: Table Header (13 columns A..M)
  const headers = [
    'NO',
    'LANTAI',
    'NAMA KARTU',
    'LOKASI / RUANG',
    'TANGGAL AUDIT',
    'PETUGAS PEMERIKSA',
    'STATUS FISIK',
    'KONDISI',
    'STATUS PASIEN',
    'NO RM',
    'NAMA PASIEN / RUANGAN',
    'KETERANGAN',
    'PARAF VERIFIKASI',
  ];

  const headerRow = ws.getRow(8);
  headerRow.height = 30;
  headers.forEach((title, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = title;
    cell.fill = NAVY_FILL;
    cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF0A366C' } },
      left: { style: 'thin', color: { argb: 'FF3B5F8C' } },
      right: { style: 'thin', color: { argb: 'FF3B5F8C' } },
      bottom: { style: 'medium', color: { argb: 'FF00A859' } },
    };
  });

  // Rows 9..91: All 83 cards
  let rowIdx = 9;
  for (const item of allCards) {
    const f = item.fisik;
    const p = item.pasien;
    const loanDays = p ? calcLoanDays(p.tanggalPeminjaman) : 0;
    const isOverdue = Boolean(p && loanDays > 7);

    const statusFisikLabel =
      item.category === 'regist'
        ? 'Ada di Pos'
        : item.category === 'rusakHilang'
          ? item.determining?.statusFisik || 'Rusak/Hilang'
          : item.category === 'pasien'
            ? 'Di Pasien'
            : 'Belum Diaudit';
    const kondisiLabel =
      item.category === 'rusakHilang'
        ? item.determining?.statusFisik || '-'
        : item.category
          ? 'Baik'
          : '-';

    const statusPasienLabel =
      item.category === 'pasien' && p
        ? isOverdue
          ? `Overdue (${loanDays} hr)`
          : `Sesuai (${loanDays} hr)`
        : '-';

    const namaRuangLabel = p
      ? [p.namaPasien || '-', p.ruang ? `Ruang ${p.ruang}` : ''].filter(Boolean).join(' / ')
      : '-';

    const lokasiRuang = p?.ruang ? p.ruang : f ? 'Pos / Unit GA' : `Lantai ${item.floor}`;
    const tanggalAudit = item.determining?.tanggalAudit
      ? fmtDdMmYyyy(item.determining.tanggalAudit)
      : '-';
    const petugas = item.determining?.petugas || userName || '-';
    const keterangan = item.determining?.keterangan || '-';

    const row = ws.getRow(rowIdx);
    row.height = 18;
    const values = [
      item.no,
      `Lantai ${item.floor}`,
      item.cardNumber,
      lokasiRuang,
      tanggalAudit,
      petugas,
      statusFisikLabel,
      kondisiLabel,
      statusPasienLabel,
      p?.noRm || '-',
      namaRuangLabel,
      keterangan,
      '',
    ];

    const isAlt = item.no % 2 === 0;
    values.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9, color: { argb: 'FF1E293B' } };
      cell.alignment = {
        horizontal:
          cIdx === 0 || cIdx === 1 || cIdx === 2 || cIdx === 4 || cIdx === 6 || cIdx === 7 || cIdx === 8 || cIdx === 9
            ? 'center'
            : 'left',
        vertical: 'middle',
        wrapText: true,
      };
      if (isAlt) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
    });

    const statusFisikCell = row.getCell(7);
    if (item.category === 'regist') {
      statusFisikCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
      statusFisikCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF166534' } };
    } else if (item.category === 'rusakHilang' && item.determining?.statusFisik === 'Rusak') {
      statusFisikCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      statusFisikCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF92400E' } };
    } else if (item.category === 'rusakHilang' && item.determining?.statusFisik === 'Hilang') {
      statusFisikCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      statusFisikCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF991B1B' } };
    }

    if (item.category === 'pasien' && p) {
      const statusPasienCell = row.getCell(9);
      statusPasienCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isOverdue ? 'FFFEE2E2' : 'FFDCFCE7' },
      };
      statusPasienCell.font = {
        name: 'Calibri',
        size: 9,
        bold: true,
        color: { argb: isOverdue ? 'FF991B1B' : 'FF166534' },
      };
    }

    rowIdx += 1;
  }

  // Footer Pengesahan tanpa kotak, tanpa border, tanpa warna latar (sejajar kolom A-M)
  for (let i = 0; i < 2; i += 1) {
    const blankRow = ws.getRow(rowIdx++);
    blankRow.height = 16;
    for (let c = 1; c <= 13; c += 1) {
      const cell = blankRow.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  const applySignatoryRow = (
    rNum: number,
    leadText: string,
    col1Text: string,
    col2Text: string,
    col3Text: string,
  ) => {
    const row = ws.getRow(rNum);
    row.height = 20;
    for (let c = 1; c <= 13; c += 1) {
      const cell = row.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
    ws.mergeCells(`A${rNum}:B${rNum}`);
    ws.mergeCells(`D${rNum}:F${rNum}`);
    ws.mergeCells(`H${rNum}:J${rNum}`);
    ws.mergeCells(`L${rNum}:M${rNum}`);

    const lead = ws.getCell(`A${rNum}`);
    lead.value = leadText;
    lead.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lead.alignment = { horizontal: 'left', vertical: 'middle' };

    const c1 = ws.getCell(`D${rNum}`);
    c1.value = col1Text;
    c1.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c1.alignment = { horizontal: 'center', vertical: 'middle' };

    const c2 = ws.getCell(`H${rNum}`);
    c2.value = col2Text;
    c2.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c2.alignment = { horizontal: 'center', vertical: 'middle' };

    const c3 = ws.getCell(`L${rNum}`);
    c3.value = col3Text;
    c3.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c3.alignment = { horizontal: 'center', vertical: 'middle' };
  };

  // Baris 1: MEMBUAT,
  applySignatoryRow(rowIdx++, 'MEMBUAT,', 'PARAF HK', 'PARAF REGIS', 'PARAF KASIR');

  // Jarak 3 baris kosong untuk paraf
  for (let i = 0; i < 3; i += 1) {
    const sigSpace = ws.getRow(rowIdx++);
    sigSpace.height = 24;
    for (let c = 1; c <= 13; c += 1) {
      const cell = sigSpace.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Baris 2: MENGETAHUI,
  applySignatoryRow(rowIdx++, 'MENGETAHUI,', 'PARAF KANIT GA', 'PARAF KANIT REGIS', 'PARAF KANIT KASIR');

  // Ruang kosong tanda tangan baris 2
  for (let i = 0; i < 3; i += 1) {
    const sigSpace = ws.getRow(rowIdx++);
    sigSpace.height = 24;
    for (let c = 1; c <= 13; c += 1) {
      const cell = sigSpace.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const todayStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Rekapitulasi-Audit-Kartu-${cardLabel}-${todayStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
