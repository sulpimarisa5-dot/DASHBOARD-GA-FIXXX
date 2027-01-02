import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable, { type RowInput, type CellDef } from 'jspdf-autotable';
import type {
  FleetOperationalLogRecord,
  VehicleHygieneCategory,
  VehicleHygieneLogRecord,
} from '../types/erp';
import {
  FLEET_HYGIENE_UNITS,
  getOperationalTemplateSections,
  getTemplateSectionsForCategory,
  isAssetAvailabilitySection,
  type FleetUnitMeta,
} from './vehicleHygieneTemplates';

export const FORM_DOC_CODE = 'FRM/MHKN/GA/012-01';
export const FORM_TITLE = 'CEKLIS KENDARAAN MOBIL OPERASIONAL MAYAPADA HOSPITAL KUNINGAN';
export const HYGIENE_FORM_TITLE =
  'CEKLIS KEBERSIHAN KENDARAAN OPERASIONAL MAYAPADA HOSPITAL KUNINGAN';

/** Kartu bulanan dipakai untuk pemeriksaan (operasional) & pembersihan (hygiene). */
export type MonthlyCardKind = 'operational' | 'hygiene';
export type MonthlyCardLogRecord = FleetOperationalLogRecord | VehicleHygieneLogRecord;

function safeMergeCells(ws: ExcelJS.Worksheet, r1: number, c1: number, r2: number, c2: number): void {
  if (c2 <= c1 && r2 <= r1) return;
  if (c1 < 1 || c2 < c1) return;
  try {
    ws.mergeCells(r1, c1, r2, c2);
  } catch {
    // Abaikan merge yang tumpang tindih agar export tidak gagal.
  }
}

function staffGaParafName(log: MonthlyCardLogRecord): string {
  const paraf = (log as FleetOperationalLogRecord).staffGaParaf;
  if (paraf && paraf.trim()) return paraf;
  return (log as VehicleHygieneLogRecord).staffGaName ?? '';
}

function getMonthlyFormRows(unit: FleetUnitMeta, kind: MonthlyCardKind): FormRowDefinition[] {
  // Item tarikan PDF/Excel mengikuti persis isian ceklist kartu pemeriksaan /
  // pembersihan per kategori kendaraan (Mobil, Ambulance, Motor).
  const sections =
    kind === 'operational'
      ? getOperationalTemplateSections(unit.category)
      : getTemplateSectionsForCategory(unit.category);
  const rows: FormRowDefinition[] = [];
  let counter = 0;
  for (const section of sections) {
    const sectionLabel = section.section.replace(/^PEMERIKSAAN\s+/i, '');
    const sectionKind = isAssetAvailabilitySection(section.section) ? 'asset' : 'func';
    rows.push({ type: 'section', label: sectionLabel, sectionKind });
    let lastParent = '';
    for (const item of section.items) {
      const raw = item.label.replace(/^\d+\.\s*/, '');
      const dash = raw.split(/\s+[\u2013-]\s+/);
      if (dash.length > 1) {
        const parent = dash[0].trim();
        const sub = dash.slice(1).join(' - ').trim();
        if (parent !== lastParent) {
          counter += 1;
          rows.push({ type: 'parent', no: String(counter), label: parent, sectionKind });
          lastParent = parent;
        }
        rows.push({
          type: 'subitem',
          label: sub.startsWith('Bagian') ? sub : `- ${sub}`,
          sectionKind,
          keys: [item.key],
        });
      } else {
        lastParent = '';
        counter += 1;
        rows.push({
          type: 'item',
          no: String(counter),
          label: raw,
          sectionKind,
          keys: [item.key],
        });
      }
    }
  }
  return rows;
}

/**
 * Perkecil gambar paraf digital sebelum ditempel ke Excel agar file tarikan
 * tetap ringan walau paraf yang sama muncul di banyak sel shift.
 */
async function prepareSignatureImages(
  logs: MonthlyCardLogRecord[],
): Promise<Map<string, { base64: string; extension: 'png' | 'jpeg' }>> {
  const prepared = new Map<string, { base64: string; extension: 'png' | 'jpeg' }>();
  const dataUrls = new Set<string>();
  for (const log of logs) {
    if (log.signatureData) dataUrls.add(log.signatureData);
    if (log.staffGaSignatureData) dataUrls.add(log.staffGaSignatureData);
  }
  for (const dataUrl of dataUrls) {
    if (!dataUrl.startsWith('data:image/')) continue;
    const fallback = {
      base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
      extension: (dataUrl.includes('image/jpeg') || dataUrl.includes('image/jpg')
        ? 'jpeg'
        : 'png') as 'png' | 'jpeg',
    };
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      prepared.set(dataUrl, fallback);
      continue;
    }
    try {
      const thumb = await new Promise<string>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 72;
          canvas.height = 44;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('canvas unavailable'));
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => reject(new Error('signature image load failed'));
        img.src = dataUrl;
      });
      prepared.set(dataUrl, {
        base64: thumb.slice(thumb.indexOf(',') + 1),
        extension: 'png',
      });
    } catch {
      prepared.set(dataUrl, fallback);
    }
  }
  return prepared;
}

const MONTH_NAMES_ID = [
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

const SHIFTS = ['P', 'S', 'M'] as const;
type ShiftKey = (typeof SHIFTS)[number];

export interface FormRowDefinition {
  type: 'section' | 'item' | 'parent' | 'subitem';
  no?: string;
  label: string;
  sectionKind?: 'asset' | 'func';
  /** Primary & fallback item keys across Mobil, Ambulance, Motor templates */
  keys?: string[];
  /** If true, merge P/S/M into 1 daily cell (e.g. Kartu RFID) */
  mergeDaily?: boolean;
}

export const OPERATIONAL_FORM_ROWS: FormRowDefinition[] = [
  // SEKSI 1: KETERSEDIAAN ASSET (A / TA)
  { type: 'section', label: 'KETERSEDIAAN ASSET', sectionKind: 'asset' },
  { type: 'item', no: '1', label: 'STNK', sectionKind: 'asset', keys: ['mbl-ops-1', 'amb-ops-1', 'mtr-ops-1'] },
  { type: 'item', no: '2', label: 'Dompet Kunci', sectionKind: 'asset', keys: ['mbl-ops-2', 'amb-ops-2', 'mtr-ops-2'] },
  { type: 'item', no: '3', label: 'Dongkrak', sectionKind: 'asset', keys: ['mbl-ops-3', 'amb-ops-3'] },
  { type: 'item', no: '4', label: 'Jumper', sectionKind: 'asset', keys: ['mbl-ops-4', 'amb-ops-4'] },
  { type: 'item', no: '5', label: 'Ban Serep', sectionKind: 'asset', keys: ['mbl-ops-5', 'amb-ops-5'] },
  { type: 'item', no: '6', label: 'Kartu parkir', sectionKind: 'asset', keys: ['mbl-ops-6', 'amb-ops-7', 'mtr-ops-3'] },
  { type: 'item', no: '7', label: 'E-money', sectionKind: 'asset', keys: ['mbl-ops-7', 'amb-ops-8', 'mtr-ops-4'] },
  { type: 'item', no: '8', label: 'Kunci Roda', sectionKind: 'asset', keys: ['mbl-ops-8', 'amb-ops-9'] },
  { type: 'item', no: '9', label: 'Buku service', sectionKind: 'asset', keys: ['mbl-ops-9', 'amb-ops-10'] },
  { type: 'item', no: '10', label: 'Payung', sectionKind: 'asset', keys: ['mbl-ops-10', 'amb-ops-payung'] },
  {
    type: 'item',
    no: '11',
    label: 'Karpet Lengkap (Depan, Tengah, Belakang)',
    sectionKind: 'asset',
    keys: ['mbl-ops-11-dpn', 'mbl-ops-11-tgh', 'mbl-ops-11-blk'],
  },
  {
    type: 'item',
    no: '12',
    label: 'Kartu RFID',
    sectionKind: 'asset',
    keys: ['mbl-ops-12', 'amb-ops-rfid', 'mtr-ops-5'],
    mergeDaily: true,
  },

  { type: 'item', no: '13', label: 'Plat Depan', sectionKind: 'asset', keys: ['mbl-ops-plat-dpn', 'amb-ops-plat-dpn', 'mtr-ops-plat-dpn'] },
  { type: 'item', no: '14', label: 'Plat Belakang', sectionKind: 'asset', keys: ['mbl-ops-plat-blk', 'amb-ops-plat-blk', 'mtr-ops-plat-blk'] },

  // SEKSI 2: TES FUNGSI (B / TB)
  { type: 'section', label: 'TES FUNGSI', sectionKind: 'func' },
  { type: 'item', no: '15', label: 'Tes Fungsi Rem', sectionKind: 'func', keys: ['mbl-ops-13', 'amb-ops-11', 'mtr-ops-6'] },
  { type: 'item', no: '16', label: 'Tes Fungsi Stir', sectionKind: 'func', keys: ['mbl-ops-14', 'amb-ops-12', 'mtr-ops-7'] },
  { type: 'item', no: '17', label: 'Tes Fungsi Wiper', sectionKind: 'func', keys: ['mbl-ops-15', 'amb-ops-13'] },
  { type: 'parent', no: '18', label: 'Tes Fungsi Lampu', sectionKind: 'func' },
  { type: 'subitem', label: '- Besar', sectionKind: 'func', keys: ['mbl-ops-16-bsr', 'amb-ops-14-bsr', 'mtr-ops-9-juh'] },
  { type: 'subitem', label: '- Kecil', sectionKind: 'func', keys: ['mbl-ops-16-kcl', 'amb-ops-14-kcl', 'mtr-ops-9-dkt'] },
  { type: 'subitem', label: '- Sein', sectionKind: 'func', keys: ['mbl-ops-16-sein', 'amb-ops-14-sein', 'mtr-ops-9-sd', 'mtr-ops-9-sb'] },
  { type: 'item', no: '19', label: 'Tes Fungsi AC', sectionKind: 'func', keys: ['mbl-ops-17', 'amb-ops-15'] },
  { type: 'item', no: '20', label: 'Tes Fungsi Jendela', sectionKind: 'func', keys: ['mbl-ops-18', 'amb-ops-18'] },
  { type: 'item', no: '21', label: 'Tes Fungsi Pintu', sectionKind: 'func', keys: ['mbl-ops-19', 'amb-ops-19'] },
  { type: 'item', no: '22', label: 'Tes Fungsi Seatbelth', sectionKind: 'func', keys: ['mbl-ops-20'] },
  { type: 'item', no: '23', label: 'Tes Fungsi Spion', sectionKind: 'func', keys: ['mbl-ops-21', 'amb-ops-20', 'mtr-ops-10'] },
  { type: 'item', no: '24', label: 'Tes Fungsi Remote Mobil', sectionKind: 'func', keys: ['mbl-ops-22', 'amb-ops-21'] },
  { type: 'item', no: '25', label: 'Tes Fungsi Alarm Mundur', sectionKind: 'func', keys: ['mbl-ops-23'] },

  // SEKSI 3: PENGECEKAN (B / TB)
  { type: 'section', label: 'PENGECEKAN', sectionKind: 'func' },
  { type: 'parent', no: '26', label: 'Seluruh Bodi Mobil', sectionKind: 'func' },
  { type: 'subitem', label: 'Bagian Depan', sectionKind: 'func', keys: ['mbl-ops-24-dpn', 'amb-ops-22-dpn', 'mtr-ops-11-dpn'] },
  { type: 'subitem', label: 'Bagian Sisi Kiri', sectionKind: 'func', keys: ['mbl-ops-24-kr', 'amb-ops-22-kr', 'mtr-ops-11-kr'] },
  { type: 'subitem', label: 'Bagian Sisi Kanan', sectionKind: 'func', keys: ['mbl-ops-24-kn', 'amb-ops-22-kn', 'mtr-ops-11-kn'] },
  { type: 'subitem', label: 'Bagian Belakang', sectionKind: 'func', keys: ['mbl-ops-24-blk', 'amb-ops-22-blk', 'mtr-ops-11-blk'] },
  { type: 'subitem', label: 'Bagian Atas', sectionKind: 'func', keys: ['mbl-ops-24-ats', 'amb-ops-22-ats', 'mtr-ops-11-ats'] },
  { type: 'item', no: '27', label: 'Oli Mesin', sectionKind: 'func', keys: ['mbl-ops-25', 'amb-ops-23', 'mtr-ops-12'] },
  { type: 'item', no: '28', label: 'Oli Rem', sectionKind: 'func', keys: ['mbl-ops-26', 'amb-ops-24', 'mtr-ops-13'] },
  { type: 'item', no: '29', label: 'Kopling', sectionKind: 'func', keys: ['mbl-ops-27', 'amb-ops-25'] },
  { type: 'item', no: '30', label: 'Indikator Radiator', sectionKind: 'func', keys: ['mbl-ops-28', 'amb-ops-26', 'mtr-ops-14'] },
  { type: 'item', no: '31', label: 'Indikator Aki', sectionKind: 'func', keys: ['mbl-ops-29', 'amb-ops-27', 'mtr-ops-15'] },
  { type: 'item', no: '32', label: 'Karburator', sectionKind: 'func', keys: ['mbl-ops-30', 'amb-ops-28'] },
  { type: 'item', no: '33', label: 'Tali Kipas/ Fan Belt', sectionKind: 'func', keys: ['mbl-ops-31', 'amb-ops-29'] },
  { type: 'item', no: '34', label: 'Air Wiper', sectionKind: 'func', keys: ['mbl-ops-32'] },
  { type: 'item', no: '35', label: 'Kampas Rem', sectionKind: 'func', keys: ['mbl-ops-33'] },
  { type: 'parent', no: '36', label: 'Tekanan Angin ban', sectionKind: 'func' },
  { type: 'subitem', label: '- Depan Kiri', sectionKind: 'func', keys: ['mbl-ops-34-dkr', 'amb-ops-30-dkr', 'mtr-ops-18-dpn'] },
  { type: 'subitem', label: '- Depan Kanan', sectionKind: 'func', keys: ['mbl-ops-34-dkn', 'amb-ops-30-dkn'] },
  { type: 'subitem', label: '- Belakang Kiri', sectionKind: 'func', keys: ['mbl-ops-34-bkr', 'amb-ops-30-bkr', 'mtr-ops-18-blk'] },
  { type: 'subitem', label: '- Belakang Kanan', sectionKind: 'func', keys: ['mbl-ops-34-bkn', 'amb-ops-30-bkn'] },
  { type: 'subitem', label: '- Ban Serep', sectionKind: 'func', keys: ['mbl-ops-34-srp', 'amb-ops-30-srp'] },
];

export function getAllOperationalUnits(): FleetUnitMeta[] {
  const orderedCategories: VehicleHygieneCategory[] = ['Mobil', 'Ambulance', 'Motor'];
  const units: FleetUnitMeta[] = [];
  for (const cat of orderedCategories) {
    for (const u of FLEET_HYGIENE_UNITS[cat] ?? []) {
      units.push(u);
    }
  }
  return units;
}

/** Tanggal pengesahan tarikan bulanan: tanggal 1 bulan berikutnya. */
function jakartaSignDate(monthIso: string): string {
  const { year, monthIndex } = getMonthParts(monthIso);
  const nextMonthIndex = monthIndex === 11 ? 0 : monthIndex + 1;
  const nextYear = monthIndex === 11 ? year + 1 : year;
  return `Jakarta, 1 ${MONTH_NAMES_ID[nextMonthIndex]} ${nextYear}`;
}

function getMonthParts(monthIso: string): { year: number; monthIndex: number; monthName: string; daysInMonth: number } {
  const clean = (monthIso || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})/);
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const monthNum = match ? Math.min(12, Math.max(1, Number(match[2]))) : now.getMonth() + 1;
  const monthIndex = monthNum - 1;
  const daysInMonth = new Date(year, monthNum, 0).getDate();
  return {
    year,
    monthIndex,
    monthName: MONTH_NAMES_ID[monthIndex] ?? 'Desember',
    daysInMonth,
  };
}

function toInitials(name: string | undefined): string {
  const clean = (name || '').trim();
  if (!clean) return '';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase();
  return parts
    .slice(0, 3)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function formatFilenameSegment(raw: string): string {
  return raw.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '');
}

function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = raw.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 28) || 'Unit';
  let candidate = cleaned;
  let counter = 2;
  while (usedNames.has(candidate.toUpperCase())) {
    candidate = `${cleaned.slice(0, 25)}_${counter}`;
    counter += 1;
  }
  usedNames.add(candidate.toUpperCase());
  return candidate;
}

function buildLogLookup(logs: MonthlyCardLogRecord[], plateNumber: string, monthIso: string) {
  const normPlate = plateNumber.trim().toUpperCase();
  const byDayShift = new Map<string, MonthlyCardLogRecord>();
  for (const log of logs) {
    if (!log.logDate.startsWith(monthIso)) continue;
    if (log.plateNumber.trim().toUpperCase() !== normPlate) continue;
    const dayNum = Number(log.logDate.slice(8, 10));
    if (!Number.isFinite(dayNum) || dayNum < 1 || dayNum > 31) continue;
    byDayShift.set(`${dayNum}-${log.shift}`, log);
  }
  return byDayShift;
}

function resolveStatusCode(
  log: MonthlyCardLogRecord | undefined,
  keys: string[] | undefined,
  sectionKind: 'asset' | 'func' | undefined,
): '' | 'A' | 'TA' | 'B' | 'TB' {
  if (!log || !keys || keys.length === 0) return '';
  const isAsset = sectionKind === 'asset';
  const matched = log.items.filter((it) => keys.includes(it.key));
  if (matched.length === 0) return '';

  let hasPositive = false;
  let hasNegative = false;
  for (const item of matched) {
    const st = item.status;
    if (st === 'R' || st === 'T/A') {
      hasNegative = true;
    } else if (st === 'B' || (!st && item.checked)) {
      hasPositive = true;
    }
  }

  if (hasNegative) return isAsset ? 'TA' : 'TB';
  if (hasPositive) return isAsset ? 'A' : 'B';
  return '';
}

function resolveDailyMergedCode(
  byDayShift: Map<string, MonthlyCardLogRecord>,
  day: number,
  keys: string[] | undefined,
  sectionKind: 'asset' | 'func' | undefined,
): '' | 'A' | 'TA' | 'B' | 'TB' {
  const isAsset = sectionKind === 'asset';
  let hasPositive = false;
  let hasNegative = false;
  for (const sh of SHIFTS) {
    const code = resolveStatusCode(byDayShift.get(`${day}-${sh}`), keys, sectionKind);
    if (code === 'TA' || code === 'TB') hasNegative = true;
    else if (code === 'A' || code === 'B') hasPositive = true;
  }
  if (hasNegative) return isAsset ? 'TA' : 'TB';
  if (hasPositive) return isAsset ? 'A' : 'B';
  return '';
}

function isAlertCode(code: string): boolean {
  return code === 'TB' || code === 'TA';
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const THIN_BLACK_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

function solidFill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function getColumnLetter(colNum: number): string {
  let n = colNum;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function formatDdMmYySlash(iso: string): string {
  const parts = (iso || '').slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}` : iso;
}

function buildDateRangeList(startIso: string, endIso: string): string[] {
  let s = (startIso || '').slice(0, 10);
  let e = (endIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return [];
  if (s > e) [s, e] = [e, s];
  const [sy, sm, sd] = s.split('-').map(Number);
  const [ey, em, ed] = e.split('-').map(Number);
  const cur = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  const dates: string[] = [];
  while (cur <= end && dates.length < 62) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const d = String(cur.getDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

function buildLogLookupByDate(logs: MonthlyCardLogRecord[], plateNumber: string) {
  const normPlate = plateNumber.trim().toUpperCase();
  const byDateShift = new Map<string, MonthlyCardLogRecord>();
  for (const log of logs) {
    if (log.plateNumber.trim().toUpperCase() !== normPlate) continue;
    const iso = (log.logDate || '').slice(0, 10);
    if (!iso) continue;
    byDateShift.set(`${iso}-${log.shift}`, log);
  }
  return byDateShift;
}

function resolveDailyMergedCodeByDate(
  byDateShift: Map<string, MonthlyCardLogRecord>,
  dateIso: string,
  keys: string[] | undefined,
  sectionKind: 'asset' | 'func' | undefined,
): '' | 'A' | 'TA' | 'B' | 'TB' {
  const isAsset = sectionKind === 'asset';
  let hasPositive = false;
  let hasNegative = false;
  for (const sh of SHIFTS) {
    const code = resolveStatusCode(byDateShift.get(`${dateIso}-${sh}`), keys, sectionKind);
    if (code === 'TA' || code === 'TB') hasNegative = true;
    else if (code === 'A' || code === 'B') hasPositive = true;
  }
  if (hasNegative) return isAsset ? 'TA' : 'TB';
  if (hasPositive) return isAsset ? 'A' : 'B';
  return '';
}

export interface OperationalMonthlyExportOptions {
  monthIso: string; // YYYY-MM
  selectedPlate: string | 'ALL';
  logs: MonthlyCardLogRecord[];
  /** 'operational' = kartu pemeriksaan, 'hygiene' = kartu pembersihan */
  kind?: MonthlyCardKind;
  /** Batasi unit ke satu kategori (Mobil/Ambulance/Motor) bila dipilih */
  category?: VehicleHygieneCategory;
  /** Optional inclusive date range (YYYY-MM-DD) for Excel export */
  dateStart?: string;
  dateEnd?: string;
}

/**
 * Kolom tanggal tarikan bulanan: tanggal 1 s.d. akhir periode.
 * Untuk bulan berjalan, periode berakhir pada tanggal hari ini
 * (mis. ditarik 22/12 -> PERIODE 01/12/26 - 22/12/26, kolom 1-22).
 */
function getMonthlyDateColumns(monthIso: string): string[] {
  const { year, daysInMonth } = getMonthParts(monthIso);
  const [yStr, mStr] = (monthIso || '').slice(0, 7).split('-');
  const yNum = yStr || String(year);
  const mNum = mStr || String(new Date().getMonth() + 1).padStart(2, '0');
  // Tarikan selalu sampai tanggal akhir bulan (31/30/28-29), termasuk
  // bulan berjalan, agar sheet 2 tampil 17-31 seperti contoh.
  const lastDay = daysInMonth;
  return Array.from(
    { length: lastDay },
    (_, idx) => `${yNum}-${mNum}-${String(idx + 1).padStart(2, '0')}`,
  );
}

function resolveTargetUnits(
  selectedPlate: string | 'ALL',
  category?: VehicleHygieneCategory,
): FleetUnitMeta[] {
  const allUnits = getAllOperationalUnits();
  if (selectedPlate === 'ALL') {
    return category ? allUnits.filter((u) => u.category === category) : allUnits;
  }
  const norm = selectedPlate.trim().toUpperCase();
  const match = allUnits.find((u) => u.plateNumber.trim().toUpperCase() === norm);
  return match ? [match] : [allUnits[0]];
}

function populateUnitWorksheet(
  ws: ExcelJS.Worksheet,
  unit: FleetUnitMeta,
  monthIso: string,
  logs: MonthlyCardLogRecord[],
  customDateRange?: string[],
  kind: MonthlyCardKind = 'operational',
  signatureImages?: Map<string, { base64: string; extension: 'png' | 'jpeg' }>,
  signatureImageIds?: Map<string, number>,
  sheetDateColumns?: string[],
  includeFooter = true,
): void {
  const { year, monthName, daysInMonth } = getMonthParts(monthIso);
  const dateColumns: string[] =
    sheetDateColumns && sheetDateColumns.length > 0
      ? sheetDateColumns
      : customDateRange && customDateRange.length > 0
        ? customDateRange
        : getMonthlyDateColumns(monthIso);
  const isCustomRange = Boolean(customDateRange && customDateRange.length > 0);
  const multiMonthRange =
    isCustomRange && new Set(dateColumns.map((d) => d.slice(0, 7))).size > 1;
  const numDays = dateColumns.length;
  const totalShiftCols = numDays * 3;
  // Tanpa kolom "Tanggal / Shift": Col A=NO, B=ITEM, tanggal mulai Col C.
  const lastColIdx = 2 + totalShiftCols;
  const lastColLetter = getColumnLetter(lastColIdx);
  const byDateShift = buildLogLookupByDate(logs, unit.plateNumber);
  const formRows = getMonthlyFormRows(unit, kind);
  const formTitle = kind === 'hygiene' ? HYGIENE_FORM_TITLE : FORM_TITLE;

  // Column widths
  ws.getColumn(1).width = 4.2; // NO
  ws.getColumn(2).width = 33; // ITEM
  for (let c = 3; c <= lastColIdx; c += 1) {
    ws.getColumn(c).width = multiMonthRange ? 3.1 : 2.8;
  }

  // ==================== HEADER & METADATA (ROWS 1-4) ====================
  // Tampilan mengikuti contoh tarikan: tanpa kotak judul, metadata di kiri.
  const periodLabel = `${formatDdMmYySlash(dateColumns[0])} - ${formatDdMmYySlash(
    dateColumns[dateColumns.length - 1],
  )}`;
  const metaRows: Array<{ label: string; value: string; row: number }> = [
    { row: 1, label: 'NOMOR POLISI', value: `: ${unit.plateNumber}` },
    { row: 2, label: 'JENIS/MEREK', value: `: ${unit.brandModel}` },
    { row: 3, label: 'PERIODE', value: `: ${periodLabel}` },
    { row: 4, label: 'TAHUN PEMBUATAN', value: `: ${unit.year}` },
  ];

  for (const mr of metaRows) {
    ws.getRow(mr.row).height = 17;
    safeMergeCells(ws, mr.row, 1, mr.row, 2);
    const labelCell = ws.getCell(mr.row, 1);
    labelCell.value = mr.label;
    labelCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF0F172A' } };
    labelCell.alignment = { vertical: 'middle', horizontal: 'left' };

    safeMergeCells(ws, mr.row, 3, mr.row, 8);
    const valCell = ws.getCell(mr.row, 3);
    valCell.value = mr.value;
    valCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF0F172A' } };
    valCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: false };
  }

  // ==================== MATRIX COLUMN HEADERS (ROWS 5-6) ====================
  ws.getRow(5).height = 18;
  ws.getRow(6).height = 15;

  safeMergeCells(ws, 5, 1, 6, 1);
  const noHdr = ws.getCell(5, 1);
  noHdr.value = 'NO';
  noHdr.font = { name: 'Calibri', size: 8.5, bold: true };
  noHdr.alignment = { vertical: 'middle', horizontal: 'center' };
  noHdr.fill = solidFill('FFE2E8F0');
  ws.getCell(5, 1).border = THIN_BLACK_BORDER;
  ws.getCell(6, 1).border = THIN_BLACK_BORDER;

  safeMergeCells(ws, 5, 2, 6, 2);
  const itemHdr = ws.getCell(5, 2);
  itemHdr.value = 'ITEM';
  itemHdr.font = { name: 'Calibri', size: 8.5, bold: true };
  itemHdr.alignment = { vertical: 'middle', horizontal: 'center' };
  itemHdr.fill = solidFill('FFE2E8F0');
  ws.getCell(5, 2).border = THIN_BLACK_BORDER;
  ws.getCell(6, 2).border = THIN_BLACK_BORDER;

  dateColumns.forEach((dateIso, dIdx) => {
    const startCol = 3 + dIdx * 3;
    const endCol = startCol + 2;
    safeMergeCells(ws, 5, startCol, 5, endCol);
    const dayCell = ws.getCell(5, startCol);
    dayCell.value = multiMonthRange
      ? `${dateIso.slice(8, 10)}/${dateIso.slice(5, 7)}`
      : Number(dateIso.slice(8, 10));
    dayCell.font = { name: 'Calibri', size: multiMonthRange ? 7 : 8, bold: true, color: { argb: 'FF0F172A' } };
    dayCell.alignment = { vertical: 'middle', horizontal: 'center' };
    dayCell.fill = solidFill('FFDCFCE7');
    for (let c = startCol; c <= endCol; c += 1) {
      ws.getCell(5, c).border = THIN_BLACK_BORDER;
      ws.getCell(5, c).fill = solidFill('FFDCFCE7');
    }

    SHIFTS.forEach((sh, sIdx) => {
      const shCell = ws.getCell(6, startCol + sIdx);
      shCell.value = sh;
      shCell.font = { name: 'Calibri', size: 7, bold: true, color: { argb: 'FF334155' } };
      shCell.alignment = { vertical: 'middle', horizontal: 'center' };
      shCell.fill = solidFill('FFFFFFFF');
      shCell.border = THIN_BLACK_BORDER;
    });
  });

  // ==================== BODY: 34 ITEMS + 3 YELLOW SECTIONS ====================
  let curRow = 7;
  for (const rowDef of formRows) {
    const rowObj = ws.getRow(curRow);

    if (rowDef.type === 'section') {
      rowObj.height = 16;
      safeMergeCells(ws, curRow, 1, curRow, lastColIdx);
      const secCell = ws.getCell(curRow, 1);
      secCell.value = rowDef.label;
      secCell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF0F172A' } };
      secCell.alignment = { vertical: 'middle', horizontal: 'left' };
      for (let c = 1; c <= lastColIdx; c += 1) {
        const cell = ws.getCell(curRow, c);
        cell.fill = solidFill('FFFEF08A');
        cell.border = THIN_BLACK_BORDER;
      }
      curRow += 1;
      continue;
    }

    rowObj.height = rowDef.no === '11' ? 21 : 14.5;

    const noCell = ws.getCell(curRow, 1);
    noCell.value = rowDef.no ?? '';
    noCell.font = { name: 'Calibri', size: 7.5, bold: rowDef.type !== 'subitem' };
    noCell.alignment = { vertical: 'middle', horizontal: 'center' };
    noCell.border = THIN_BLACK_BORDER;

    const itemCell = ws.getCell(curRow, 2);
    itemCell.value = rowDef.type === 'subitem' ? `   ${rowDef.label}` : rowDef.label;
    itemCell.font = {
      name: 'Calibri',
      size: 7.8,
      bold: rowDef.type === 'parent',
    };
    itemCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: rowDef.no === '11' };
    itemCell.border = THIN_BLACK_BORDER;

    if (rowDef.type === 'parent') {
      // Shaded neutral line across parent rows (no shift check boxes)
      for (let c = 3; c <= lastColIdx; c += 1) {
        const cell = ws.getCell(curRow, c);
        cell.fill = solidFill('FFF8FAFC');
        cell.border = THIN_BLACK_BORDER;
      }
      curRow += 1;
      continue;
    }

    dateColumns.forEach((dateIso, dIdx) => {
      const startCol = 3 + dIdx * 3;
      if (rowDef.mergeDaily) {
        const endCol = startCol + 2;
        safeMergeCells(ws, curRow, startCol, curRow, endCol);
        const code = resolveDailyMergedCodeByDate(byDateShift, dateIso, rowDef.keys, rowDef.sectionKind);
        const cell = ws.getCell(curRow, startCol);
        cell.value = code;
        const alert = isAlertCode(code);
        cell.font = {
          name: 'Calibri',
          size: 7,
          bold: Boolean(code),
          color: { argb: alert ? 'FFDC2626' : 'FF0F172A' },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        if (alert) cell.fill = solidFill('FFFEE2E2');
        for (let c = startCol; c <= endCol; c += 1) {
          ws.getCell(curRow, c).border = THIN_BLACK_BORDER;
          if (alert) ws.getCell(curRow, c).fill = solidFill('FFFEE2E2');
        }
      } else {
        SHIFTS.forEach((sh, sIdx) => {
          const log = byDateShift.get(`${dateIso}-${sh}`);
          const code = resolveStatusCode(log, rowDef.keys, rowDef.sectionKind);
          const cell = ws.getCell(curRow, startCol + sIdx);
          cell.value = code;
          const alert = isAlertCode(code);
          cell.font = {
            name: 'Calibri',
            size: 6.5,
            bold: Boolean(code),
            color: { argb: alert ? 'FFDC2626' : 'FF0F172A' },
          };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.border = THIN_BLACK_BORDER;
          if (alert) cell.fill = solidFill('FFFEE2E2');
        });
      }
    });

    curRow += 1;
  }

  // ==================== 2 DAILY PARAF ROWS (CETAK DIGITAL) ====================
  const parafRows: Array<{
    label: string;
    getVal: (log: MonthlyCardLogRecord) => string;
    getSig: (log: MonthlyCardLogRecord) => string | undefined;
  }> = [
    {
      label: 'Paraf Petugas Driver',
      getVal: (log) => toInitials(log.driverParaf || log.picName),
      getSig: (log) => log.signatureData || undefined,
    },
    {
      label: 'Paraf Staff GA',
      getVal: (log) => toInitials(staffGaParafName(log)),
      getSig: (log) => log.staffGaSignatureData || undefined,
    },
  ];

  for (const pr of parafRows) {
    ws.getRow(curRow).height = 42;
    safeMergeCells(ws, curRow, 1, curRow, 2);
    const lbl = ws.getCell(curRow, 1);
    lbl.value = pr.label;
    lbl.font = { name: 'Calibri', size: 8, bold: true, color: { argb: 'FF0F172A' } };
    lbl.alignment = { vertical: 'middle', horizontal: 'left' };
    for (let c = 1; c <= 2; c += 1) {
      ws.getCell(curRow, c).fill = solidFill('FFF1F5F9');
      ws.getCell(curRow, c).border = THIN_BLACK_BORDER;
    }

    dateColumns.forEach((dateIso, dIdx) => {
      const startCol = 3 + dIdx * 3;
      SHIFTS.forEach((sh, sIdx) => {
        const log = byDateShift.get(`${dateIso}-${sh}`);
        const colIdx = startCol + sIdx;
        const cell = ws.getCell(curRow, colIdx);
        const sigDataUrl = log ? pr.getSig(log) : undefined;
        const preparedSig = sigDataUrl ? signatureImages?.get(sigDataUrl) : undefined;
        // Gambar paraf digital ditampilkan; inisial hanya bila paraf belum ada.
        cell.value = log && !preparedSig ? pr.getVal(log) : '';
        cell.font = { name: 'Calibri', size: 7, bold: true, color: { argb: 'FF0D3B7A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.border = THIN_BLACK_BORDER;
        if (sigDataUrl && preparedSig) {
          try {
            let imageId = signatureImageIds?.get(sigDataUrl);
            if (imageId === undefined) {
              imageId = ws.workbook.addImage({
                base64: preparedSig.base64,
                extension: preparedSig.extension,
              });
              signatureImageIds?.set(sigDataUrl, imageId);
            }
            ws.addImage(imageId, {
              tl: { col: colIdx - 1 + 0.06, row: curRow - 1 + 0.08 },
              ext: { width: 19, height: 34 },
            });
          } catch {
            cell.value = log ? pr.getVal(log) : '';
          }
        }
      });
    });
    curRow += 1;
  }

  // ==================== FOOTER: PENGESAHAN & KETERANGAN (sheet 2) ====================
  let signStartRow = curRow;
  if (includeFooter) {
  curRow += 1; // Blank spacing row
  ws.getRow(curRow - 1).height = 10;

  signStartRow = curRow;
  const isAmbulanceUnit = unit.category === 'Ambulance';
  // Area tanda tangan seperti contoh tarikan Excel terlampir: tanpa border
  // dan tanpa garis tanda tangan, Jakarta di kiri, ruang tanda tangan kosong,
  // lalu jabatan. Mobil/Motor: Membuat (STAFF GA), Menyetujui (KANIT GA,
  // KADEPT FMSGA). Ambulance: Membuat (Staff GA), Menyetujui (KANIT GA,
  // KANIT IGD), Mengetahui. (KADEPT FMSGA, KADEPT EMERGENCY AND CRITICAL).
  const signAreaEnd = Math.max(12, Math.floor(lastColIdx * 0.58));
  const signHalf = Math.floor(signAreaEnd / 2);
  const signThird = Math.floor(signAreaEnd / 3);
  // Ambulance: blok Staff GA lebih lebar; blok KADEPT EMERGENCY AND CRITICAL
  // cukup lebar agar teksnya turun dua baris seperti contoh.
  const ambBounds = [0, 0.3, 0.46, 0.6, 0.76, 1].map((f) =>
    Math.floor(signAreaEnd * f),
  );
  const ambStaffEnd = ambBounds[1];
  const ambBlock = (i: number) => ({
    startCol: ambBounds[i + 1] + 1,
    endCol: ambBounds[i + 2],
  });
  const wetSignBlocks = isAmbulanceUnit
    ? [
        { startCol: 1, endCol: ambStaffEnd, name: '', role: 'Staff GA' },
        { ...ambBlock(0), name: '', role: 'KANIT GA' },
        { ...ambBlock(1), name: '', role: 'KANIT IGD' },
        { ...ambBlock(2), name: '', role: 'KADEPT FMSGA' },
        { ...ambBlock(3), name: '', role: 'KADEPT EMERGENCY AND CRITICAL' },
      ]
    : [
        { startCol: 1, endCol: signThird, name: '', role: 'STAFF GA' },
        { startCol: signThird + 1, endCol: signThird * 2, name: '', role: 'KANIT GA' },
        { startCol: signThird * 2 + 1, endCol: signAreaEnd, name: '', role: 'KADEPT FMSGA' },
      ];

  ws.getRow(signStartRow).height = 16;
  ws.getRow(signStartRow + 1).height = 16;
  ws.getRow(signStartRow + 2).height = 42;
  ws.getRow(signStartRow + 3).height = 10;
  ws.getRow(signStartRow + 4).height = 30;

  // Baris tanggal: Jakarta di blok kiri, blok kanan kosong.
  safeMergeCells(ws, signStartRow, 1, signStartRow, signHalf);
  safeMergeCells(ws, signStartRow, signHalf + 1, signStartRow, signAreaEnd);
  const jakartaCell = ws.getCell(signStartRow, 1);
  jakartaCell.value = jakartaSignDate(monthIso);
  jakartaCell.font = { name: 'Calibri', size: 9 };
  jakartaCell.alignment = { vertical: 'middle', horizontal: 'left' };

  // Baris label: Membuat di atas blok Staff GA (Mobil/Motor di tengah blok,
  // Ambulance rata kiri seperti contoh), Menyetujui di tengah blok-bloknya,
  // dan Mengetahui. di tengah blok KADEPT (Ambulance).
  const membuatEnd = isAmbulanceUnit ? ambStaffEnd : signThird;
  safeMergeCells(ws, signStartRow + 1, 1, signStartRow + 1, membuatEnd);
  const membuatCell = ws.getCell(signStartRow + 1, 1);
  membuatCell.value = 'Membuat,';
  membuatCell.font = { name: 'Calibri', size: 9, bold: true };
  membuatCell.alignment = {
    vertical: 'middle',
    horizontal: isAmbulanceUnit ? 'left' : 'center',
  };
  const menyetujuiStart = membuatEnd + 1;
  const menyetujuiEnd = isAmbulanceUnit ? ambBlock(1).endCol : signAreaEnd;
  safeMergeCells(ws, signStartRow + 1, menyetujuiStart, signStartRow + 1, menyetujuiEnd);
  const menyetujuiCell = ws.getCell(signStartRow + 1, menyetujuiStart);
  menyetujuiCell.value = 'Menyetujui,';
  menyetujuiCell.font = { name: 'Calibri', size: 9, bold: true };
  menyetujuiCell.alignment = { vertical: 'middle', horizontal: 'center' };
  if (isAmbulanceUnit) {
    const mengetahuiStart = ambBlock(2).startCol;
    safeMergeCells(ws, signStartRow + 1, mengetahuiStart, signStartRow + 1, signAreaEnd);
    const mengetahuiCell = ws.getCell(signStartRow + 1, mengetahuiStart);
    mengetahuiCell.value = 'Mengetahui.';
    mengetahuiCell.font = { name: 'Calibri', size: 9, bold: true };
    mengetahuiCell.alignment = { vertical: 'middle', horizontal: 'center' };
  }

  for (const block of wetSignBlocks) {
    // Ruang tanda tangan kosong di atas nama.
    safeMergeCells(ws, signStartRow + 2, block.startCol, signStartRow + 2, block.endCol);

    // Baris kosong di atas jabatan, tanpa garis tanda tangan (contoh terlampir).
    safeMergeCells(ws, signStartRow + 3, block.startCol, signStartRow + 3, block.endCol);
    const nameCell = ws.getCell(signStartRow + 3, block.startCol);
    nameCell.value = block.name;
    nameCell.font = { name: 'Calibri', size: 9, bold: true };
    nameCell.alignment = { vertical: 'middle', horizontal: 'center' };

    safeMergeCells(ws, signStartRow + 4, block.startCol, signStartRow + 4, block.endCol);
    const roleCell = ws.getCell(signStartRow + 4, block.startCol);
    roleCell.value = block.role;
    roleCell.font = { name: 'Calibri', size: 9, bold: true };
    roleCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  }

  // Right bottom: KETERANGAN & FORM CODE
  const noteStartCol = Math.max(signAreaEnd + 2, Math.floor(lastColIdx * 0.61));
  safeMergeCells(ws, signStartRow, noteStartCol, signStartRow, lastColIdx);
  const ketHdr = ws.getCell(signStartRow, noteStartCol);
  ketHdr.value = 'KETERANGAN :';
  ketHdr.font = { name: 'Calibri', size: 8.5, bold: true };
  ketHdr.alignment = { vertical: 'middle', horizontal: 'left' };

  safeMergeCells(ws, signStartRow + 1, noteStartCol, signStartRow + 1, lastColIdx);
  const ket1 = ws.getCell(signStartRow + 1, noteStartCol);
  ket1.value =
    kind === 'hygiene'
      ? '1. Isi dengan: B = Bersih/Baik, TB = Tidak Bersih/Tidak Baik (perlu dibersihkan ulang)'
      : '1. Isi dengan: B = Baik, TB = Tidak Baik (perlu perbaikan), A = Ada, TA = Tidak Ada';
  ket1.font = { name: 'Calibri', size: 8 };
  ket1.alignment = { vertical: 'middle', horizontal: 'left' };

  safeMergeCells(ws, signStartRow + 2, noteStartCol, signStartRow + 2, lastColIdx);
  const ket2 = ws.getCell(signStartRow + 2, noteStartCol);
  ket2.value = '2. Ceklis dilakukan setiap hari dan setiap shift (P = Pagi, S = Siang, M = Malam)';
  ket2.font = { name: 'Calibri', size: 8 };
  ket2.alignment = { vertical: 'middle', horizontal: 'left' };

  safeMergeCells(ws, signStartRow + 4, noteStartCol, signStartRow + 4, lastColIdx);
  const docCodeFoot = ws.getCell(signStartRow + 4, noteStartCol);
  docCodeFoot.value = FORM_DOC_CODE;
  docCodeFoot.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF0F172A' } };
  docCodeFoot.alignment = { vertical: 'middle', horizontal: 'right' };

  }

  // ==================== PAGE SETUP: A4 LANDSCAPE, FIT TO 1 PAGE WIDE ====================
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 6, showGridLines: true }];
  ws.pageSetup = {
    orientation: 'landscape',
    paperSize: 9, // A4 (use 5 for Legal if preferred)
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
    horizontalCentered: true,
    margins: {
      left: 0.25,
      right: 0.25,
      top: 0.3,
      bottom: 0.3,
      header: 0.15,
      footer: 0.15,
    },
    printArea: `A1:${lastColLetter}${includeFooter ? signStartRow + 4 : curRow}`,
  };
}

export async function exportOperationalMonthlyFormExcel(
  options: OperationalMonthlyExportOptions,
): Promise<void> {
  const { year, monthName } = getMonthParts(options.monthIso);
  const kind = options.kind ?? 'operational';
  const targetUnits = resolveTargetUnits(options.selectedPlate, options.category);
  const customDateRange =
    options.dateStart && options.dateEnd
      ? buildDateRangeList(options.dateStart, options.dateEnd)
      : undefined;
  const signatureImages = await prepareSignatureImages(options.logs);
  const signatureImageIds = new Map<string, number>();

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mayapada Hospital Kuningan — General Affairs';
  wb.created = new Date();

  const usedSheetNames = new Set<string>();
  for (const unit of targetUnits) {
    // Sheet 1: tanggal 1-16. Sheet 2: tanggal 17-31 sampai tanda tangan. A4.
    const allDates =
      customDateRange && customDateRange.length > 0
        ? customDateRange
        : getMonthlyDateColumns(options.monthIso);
    const { daysInMonth } = getMonthParts(options.monthIso);
    const monthPrefix = options.monthIso.slice(0, 7);
    const fullMonthDates = Array.from({ length: daysInMonth }, (_, i) =>
      `${monthPrefix}-${String(i + 1).padStart(2, '0')}`,
    );
    const sheet1Dates = allDates.filter((d) => Number(d.slice(8, 10)) <= 16);
    const sheet2FromData = allDates.filter((d) => Number(d.slice(8, 10)) >= 17);
    const sheet2Dates =
      sheet2FromData.length > 0
        ? sheet2FromData
        : fullMonthDates.filter((d) => Number(d.slice(8, 10)) >= 17);
    const sheets: Array<{ label: string; dates: string[]; footer: boolean }> = [
      { label: '1-16', dates: sheet1Dates.length > 0 ? sheet1Dates : fullMonthDates.slice(0, 16), footer: false },
      { label: '17-31', dates: sheet2Dates, footer: true },
    ];
    for (const sheet of sheets) {
      const sheetName = sanitizeSheetName(
        `${unit.plateNumber} (${sheet.label})`,
        usedSheetNames,
      );
      const ws = wb.addWorksheet(sheetName);
      populateUnitWorksheet(
        ws,
        unit,
        options.monthIso,
        options.logs,
        customDateRange,
        kind,
        signatureImages,
        signatureImageIds,
        sheet.dates,
        sheet.footer,
      );
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const platePart =
    options.selectedPlate === 'ALL'
      ? 'Semua_Kendaraan'
      : formatFilenameSegment(targetUnits[0]?.plateNumber ?? options.selectedPlate);
  const rangePart =
    customDateRange && customDateRange.length > 0
      ? `${formatDdMmYySlash(customDateRange[0]).replace(/\//g, '-')}_sd_${formatDdMmYySlash(customDateRange[customDateRange.length - 1]).replace(/\//g, '-')}`
      : `${monthName}_${year}`;
  const filename = `${
    kind === 'hygiene' ? 'Ceklis_Kebersihan_Kendaraan' : 'Ceklis_Kendaraan_Operasional'
  }_${platePart}_${rangePart}.xlsx`;
  triggerBlobDownload(blob, filename);
}

export function exportOperationalMonthlyFormPdf(
  options: OperationalMonthlyExportOptions,
): void {
  const { year, monthName, daysInMonth } = getMonthParts(options.monthIso);
  const kind = options.kind ?? 'operational';
  const targetUnits = resolveTargetUnits(options.selectedPlate, options.category);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 18;
  const usableWidth = pageWidth - marginX * 2;

  // Halaman 1: tanggal 1-16. Halaman 2: tanggal 17-31 sampai tanda tangan. A4.
  const allMonthDates = getMonthlyDateColumns(options.monthIso);
  const sheet1Days = allMonthDates
    .map((d) => Number(d.slice(8, 10)))
    .filter((d) => d <= 16);
  const sheet2DaysFromData = allMonthDates
    .map((d) => Number(d.slice(8, 10)))
    .filter((d) => d >= 17);
  const sheet2Days =
    sheet2DaysFromData.length > 0
      ? sheet2DaysFromData
      : Array.from({ length: daysInMonth - 16 }, (_, i) => i + 17);
  const firstHalfDays = sheet1Days.length > 0 ? sheet1Days : Array.from({ length: 16 }, (_, i) => i + 1);
  // Export PDF bulanan hanya 4 halaman:
  // 1) tgl 1-16 item Ketersediaan Aset, Tes Fungsi, Pengecekan
  // 2) tgl 1-16 item Pengecekan Lainnya + Paraf, tanpa tanda tangan
  // 3) tgl 17-akhir bulan item Ketersediaan Aset, Tes Fungsi, Pengecekan
  // 4) tgl 17-akhir bulan item Pengecekan Lainnya + Paraf + tanda tangan
  // Jumlah kolom tanggal menyesuaikan total hari bulan Januari-Desember.
  const allDays = [...firstHalfDays, ...sheet2Days];
  const pdfPages: Array<{
    unit: FleetUnitMeta;
    days: number[];
    part: 0 | 1 | 2;
    footer: boolean;
  }> = targetUnits.flatMap((unit): Array<{ unit: FleetUnitMeta; days: number[]; part: 0 | 1 | 2; footer: boolean }> => {
    if (kind === 'hygiene' && unit.category === 'Mobil') {
      // Kartu pembersihan Mobil: 2 halaman, semua item.
      // Halaman 1 tanggal 1-16, halaman 2 tanggal 17-akhir bulan.
      return [
        { unit, days: firstHalfDays, part: 0 as const, footer: false },
        { unit, days: sheet2Days, part: 0 as const, footer: true },
      ];
    }
    if (kind === 'hygiene') {
      // Kartu pembersihan Ambulance & Motor: 1 halaman, semua item,
      // semua tanggal 1-akhir bulan.
      return [{ unit, days: allDays, part: 0 as const, footer: true }];
    }
    return [
      { unit, days: firstHalfDays, part: 1 as const, footer: false },
      { unit, days: firstHalfDays, part: 2 as const, footer: false },
      { unit, days: sheet2Days, part: 1 as const, footer: false },
      { unit, days: sheet2Days, part: 2 as const, footer: true },
    ];
  });

  pdfPages.forEach((page, pageIdx) => {
    const unit = page.unit;
    // Kartu pembersihan Mobil punya item terbanyak: rapatkan barisnya agar
    // semua item + paraf muat dalam 2 halaman (1-16 dan 17-akhir bulan),
    // tidak meluber menjadi halaman tambahan.
    const compactHygieneMobil = kind === 'hygiene' && unit.category === 'Mobil';
    if (pageIdx > 0) {
      doc.addPage('a4', 'landscape');
    }

    const byDayShift = buildLogLookup(options.logs, unit.plateNumber, options.monthIso);

    // ==================== HEADER & METADATA BLOCK ====================
    // Tampilan mengikuti contoh tarikan: tanpa kotak judul, metadata di kiri.
    const topY = 18;
    const headerH = 54;
    const monthPrefix = options.monthIso.slice(0, 7);
    const dateColumns = page.days.map(
      (d) => `${monthPrefix}-${String(d).padStart(2, '0')}`,
    );
    const periodDays = dateColumns.length;
    const periodLabel = `${formatDdMmYySlash(dateColumns[0])} - ${formatDdMmYySlash(
      dateColumns[dateColumns.length - 1],
    )}`;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(15, 23, 42);
    const metaLines: Array<[string, string]> = [
      ['NOMOR POLISI', `: ${unit.plateNumber}`],
      ['JENIS/MEREK', `: ${unit.brandModel}`],
      ['PERIODE', `: ${periodLabel}`],
      ['TAHUN PEMBUATAN', `: ${unit.year}`],
    ];
    metaLines.forEach(([label, val], idx) => {
      const y = topY + 12 + idx * 12;
      doc.text(label, marginX, y);
      doc.text(val, marginX + 180, y);
    });

    // ==================== TABLE HEADER (2 ROWS) ====================
    const totalShiftCols = periodDays * 3;
    const allFormRows = getMonthlyFormRows(unit, kind);
    // Pisah item: bagian 1 Ketersediaan Aset/Tes Fungsi/Pengecekan,
    // bagian 2 Pengecekan Lainnya (+ Paraf).
    let splitIdx = allFormRows.findIndex(
      (r) => r.type === 'section' && /PENGECEKAN LAINNYA/i.test(r.label),
    );
    let part2Prefix: FormRowDefinition[] = [];
    if (splitIdx <= 0) {
      const oliIdx = allFormRows.findIndex(
        (r) => r.type === 'item' && /^Oli Mesin$/i.test(r.label),
      );
      if (oliIdx > 0) {
        splitIdx = oliIdx;
        part2Prefix = [
          { type: 'section', label: 'PENGECEKAN LAINNYA', sectionKind: 'func' },
        ];
      }
    }
    if (splitIdx <= 0) {
      // Kartu pembersihan: bagian 2 mulai section terakhir.
      const sectionIdxs = allFormRows
        .map((r, i) => (r.type === 'section' ? i : -1))
        .filter((i) => i > 0);
      splitIdx = sectionIdxs.length > 0 ? sectionIdxs[sectionIdxs.length - 1] : Math.ceil(allFormRows.length / 2);
    }
    const formRows =
      page.part === 0
        ? allFormRows
        : page.part === 1
          ? allFormRows.slice(0, splitIdx)
          : [...part2Prefix, ...allFormRows.slice(splitIdx)];
    // Tanpa kolom "Tanggal / Shift": hanya NO, ITEM, lalu tanggal (P/S/M).
    const headRow1: CellDef[] = [
      { content: 'NO', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [226, 232, 240] } },
      { content: 'ITEM', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [226, 232, 240] } },
    ];
    const headRow2: CellDef[] = [];

    for (const day of page.days) {
      headRow1.push({
        content: String(day),
        colSpan: 3,
        styles: { halign: 'center', valign: 'middle', fillColor: [220, 252, 231], fontSize: 5.4, fontStyle: 'bold' },
      });
      for (const sh of SHIFTS) {
        headRow2.push({
          content: sh,
          styles: { halign: 'center', valign: 'middle', fillColor: [255, 255, 255], fontSize: 4.3, fontStyle: 'bold' },
        });
      }
    }

    // ==================== TABLE BODY ====================
    const bodyRows: RowInput[] = [];
    for (const rowDef of formRows) {
      if (rowDef.type === 'section') {
        bodyRows.push([
          {
            content: rowDef.label,
            colSpan: 2 + totalShiftCols,
            styles: {
              fillColor: [254, 240, 138],
              textColor: [15, 23, 42],
              fontStyle: 'bold',
              fontSize: 5.8,
              halign: 'left',
              cellPadding: {
                top: compactHygieneMobil ? 1 : 2,
                bottom: compactHygieneMobil ? 1 : 2,
                left: 3,
                right: 2,
              },
            },
          },
        ]);
        continue;
      }

      const cells: CellDef[] = [
        {
          content: rowDef.no ?? '',
          styles: { halign: 'center', fontStyle: rowDef.type !== 'subitem' ? 'bold' : 'normal', fontSize: 5 },
        },
        {
          content: rowDef.type === 'subitem' ? `   ${rowDef.label}` : rowDef.label,
          styles: { halign: 'left', fontStyle: rowDef.type === 'parent' ? 'bold' : 'normal', fontSize: 5.1 },
        },
      ];

      if (rowDef.type === 'parent') {
        for (let c = 0; c < totalShiftCols; c += 1) {
          cells.push({ content: '', styles: { fillColor: [248, 250, 252] } });
        }
        bodyRows.push(cells);
        continue;
      }

      for (const day of page.days) {
        if (rowDef.mergeDaily) {
          const code = resolveDailyMergedCode(byDayShift, day, rowDef.keys, rowDef.sectionKind);
          const alert = isAlertCode(code);
          cells.push({
            content: code,
            colSpan: 3,
            styles: {
              halign: 'center',
              fontStyle: code ? 'bold' : 'normal',
              fontSize: 4.8,
              textColor: alert ? [220, 38, 38] : [15, 23, 42],
              ...(alert ? { fillColor: [254, 226, 226] } : {}),
            },
          });
        } else {
          for (const sh of SHIFTS) {
            const log = byDayShift.get(`${day}-${sh}`);
            const code = resolveStatusCode(log, rowDef.keys, rowDef.sectionKind);
            const alert = isAlertCode(code);
            cells.push({
              content: code,
              styles: {
                halign: 'center',
                fontStyle: code ? 'bold' : 'normal',
                fontSize: 4.2,
                textColor: alert ? [220, 38, 38] : [15, 23, 42],
                ...(alert ? { fillColor: [254, 226, 226] } : {}),
              },
            });
          }
        }
      }
      bodyRows.push(cells);
    }

    // 2 Paraf Rows — cetak digital (gambar paraf) tampil di tiap sel shift
    const parafRows: Array<{
      label: string;
      getVal: (log: MonthlyCardLogRecord) => string;
      getSig: (log: MonthlyCardLogRecord) => string | undefined;
    }> = [
      {
        label: 'Paraf Petugas Driver',
        getVal: (log) => toInitials(log.driverParaf || log.picName),
        getSig: (log) => log.signatureData || undefined,
      },
      {
        label: 'Paraf Staff GA',
        getVal: (log) => toInitials(staffGaParafName(log)),
        getSig: (log) => log.staffGaSignatureData || undefined,
      },
    ];
    const parafStartRowIdx = bodyRows.length;
    for (const pr of page.part === 1 ? [] : parafRows) {
      const cells: CellDef[] = [
        {
          content: pr.label,
          colSpan: 2,
          styles: {
            halign: 'left',
            fontStyle: 'bold',
            fillColor: [241, 245, 249],
            textColor: [15, 23, 42],
            fontSize: 5.3,
            minCellHeight: compactHygieneMobil ? 14 : 20,
            cellPadding: { top: 2.2, bottom: 2.2, left: 3, right: 2 },
          },
        },
      ];
      for (const day of page.days) {
        for (const sh of SHIFTS) {
          const log = byDayShift.get(`${day}-${sh}`);
          const hasSig = Boolean(log && pr.getSig(log));
          cells.push({
            // Inisial hanya bila gambar paraf digital belum ada.
            content: log && !hasSig ? pr.getVal(log) : '',
            styles: {
              halign: 'center',
              fontStyle: 'bold',
              textColor: [13, 59, 122],
              fontSize: 4.6,
              minCellHeight: compactHygieneMobil ? 14 : 20,
            },
          });
        }
      }
      bodyRows.push(cells);
    }

    const noW = 18;
    const itemW = 162;
    const daySubW = (usableWidth - noW - itemW) / totalShiftCols;

    const columnStyles: Record<number, { cellWidth: number }> = {
      0: { cellWidth: noW },
      1: { cellWidth: itemW },
    };
    for (let c = 2; c < 2 + totalShiftCols; c += 1) {
      columnStyles[c] = { cellWidth: daySubW };
    }

    autoTable(doc, {
      startY: topY + headerH + 6,
      head: [headRow1, headRow2],
      body: bodyRows,
      columnStyles,
      margin: { left: marginX, right: marginX, bottom: page.footer ? 82 : 18 },
      theme: 'grid',
      styles: {
        lineColor: [0, 0, 0],
        lineWidth: 0.35,
        textColor: [15, 23, 42],
        cellPadding: {
          top: compactHygieneMobil ? 0.45 : 0.9,
          bottom: compactHygieneMobil ? 0.45 : 0.9,
          left: 1,
          right: 1,
        },
        valign: 'middle',
        overflow: 'ellipsize',
        font: 'helvetica',
        fontSize: 4.8,
      },
      headStyles: {
        textColor: [15, 23, 42],
        lineColor: [0, 0, 0],
        lineWidth: 0.4,
        fontStyle: 'bold',
        cellPadding: { top: 2, bottom: 2, left: 0.5, right: 0.5 },
      },
      didDrawCell: (data) => {
        if (data.section !== 'body') return;
        const parafIdx = data.row.index - parafStartRowIdx;
        if (parafIdx < 0 || parafIdx >= parafRows.length) return;
        if (data.column.index < 2) return;
        const day = Math.floor((data.column.index - 2) / 3) + 1;
        const sh = SHIFTS[(data.column.index - 2) % 3];
        const log = byDayShift.get(`${day}-${sh}`);
        if (!log) return;
        const sig = parafRows[parafIdx].getSig(log);
        if (!sig) return;
        safeAddSignatureImage(
          doc,
          sig,
          data.cell.x + 0.6,
          data.cell.y + 1.2,
          data.cell.width - 1.2,
          data.cell.height - 2.4,
        );
      },
    });

    // ==================== FOOTER: PENGESAHAN & KETERANGAN (halaman 2) ====================
    if (!page.footer) return;
    const lastTableY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ??
      pageHeight - 82;
    const footY = Math.min(pageHeight - 66, lastTableY + 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(15, 23, 42);
    doc.text(jakartaSignDate(options.monthIso), marginX, footY);
    const isAmbulanceUnit = unit.category === 'Ambulance';
    const wetSignBoxW = usableWidth * (isAmbulanceUnit ? 0.145 : 0.17);
    const wetSignBoxH = 24;
    const wetSignBoxY = footY + 14;
    const nameY = wetSignBoxY + wetSignBoxH + 10;
    const roleY = nameY + 10;
    const wetSignBlocks = isAmbulanceUnit
      ? [
          { x: marginX, name: '', role: 'KANIT GA' },
          { x: marginX + wetSignBoxW, name: '', role: 'KANIT IGD' },
          { x: marginX + wetSignBoxW * 2, name: '', role: 'KADEPT FMSGA' },
          { x: marginX + wetSignBoxW * 3, name: '', role: 'KADEPT EMERGENCY AND CRITICAL' },
        ]
      : [
          { x: marginX, name: '', role: 'KANIT GA' },
          { x: marginX + wetSignBoxW, name: '', role: 'KADEPT FMSGA' },
        ];
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    if (isAmbulanceUnit) {
      doc.text('Menyetujui,', marginX + wetSignBoxW, footY + 10, { align: 'center' });
      doc.text('Mengetahui.', marginX + wetSignBoxW * 3, footY + 10, { align: 'center' });
    } else {
      doc.text('Menyetujui,', marginX, footY + 10);
    }
    for (const block of wetSignBlocks) {
      const centerX = block.x + wetSignBoxW / 2;
      doc.setLineWidth(0.5);
      doc.setDrawColor(15, 23, 42);
      if (block.name) doc.text(block.name, centerX, nameY, { align: 'center' });
      const underlineHalf = block.name
        ? Math.min(wetSignBoxW / 2 - 6, doc.getTextWidth(block.name) / 2 + 2)
        : 55;
      doc.line(centerX - underlineHalf, nameY + 1.8, centerX + underlineHalf, nameY + 1.8);
      doc.text(block.role, centerX, roleY, { align: 'center' });
    }

    const noteX = marginX + usableWidth * 0.61;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.text('KETERANGAN :', noteX, footY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.text(
      kind === 'hygiene'
        ? '1. Isi dengan: B = Bersih/Baik, TB = Tidak Bersih/Tidak Baik (perlu dibersihkan ulang)'
        : '1. Isi dengan: B = Baik, TB = Tidak Baik (perlu perbaikan), A = Ada, TA = Tidak Ada',
      noteX,
      footY + 10,
    );
    doc.text(
      '2. Ceklis dilakukan setiap hari dan setiap shift (P = Pagi, S = Siang, M = Malam)',
      noteX,
      footY + 20,
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(FORM_DOC_CODE, pageWidth - marginX, roleY, { align: 'right' });
  });

  const platePart =
    options.selectedPlate === 'ALL'
      ? 'Semua_Kendaraan'
      : formatFilenameSegment(targetUnits[0]?.plateNumber ?? options.selectedPlate);
  doc.save(
    `${kind === 'hygiene' ? 'Ceklis_Kebersihan_Kendaraan' : 'Ceklis_Kendaraan_Operasional'}_${platePart}_${monthName}_${year}.pdf`,
  );
}

// ==================== DAILY PORTAL PDF (1 PAGE, C/D LEFT · A/B RIGHT · SIGNATURES BOTTOM) ====================

export interface OperationalDailyPortalPdfOptions {
  dateIso: string; // YYYY-MM-DD
  category: VehicleHygieneCategory;
  selectedPlate: string | 'ALL';
  generatedBy: string;
  logs: FleetOperationalLogRecord[];
}

function formatDdMmYyyy(iso: string): string {
  const parts = (iso || '').slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

function safeAddSignatureImage(
  doc: jsPDF,
  dataUrl: string | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return false;
  try {
    const imgFormat = dataUrl.includes('image/jpeg') || dataUrl.includes('image/jpg') ? 'JPEG' : 'PNG';
    doc.addImage(dataUrl, imgFormat, x, y, w, h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

export function exportOperationalDailyPortalPdf(
  options: OperationalDailyPortalPdfOptions,
): void {
  const allUnits = getAllOperationalUnits();
  const targetUnits =
    options.selectedPlate !== 'ALL'
      ? (() => {
          const norm = options.selectedPlate.trim().toUpperCase();
          const found = allUnits.find((u) => u.plateNumber.trim().toUpperCase() === norm);
          return found ? [found] : [];
        })()
      : allUnits.filter((u) => u.category === options.category);

  const unitsToRender =
    targetUnits.length > 0
      ? targetUnits
      : allUnits.filter((u) => u.category === options.category).slice(0, 1);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4', // 841.89 x 595.28 pt
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const usableW = pageWidth - marginX * 2;
  const displayDate = formatDdMmYyyy(options.dateIso);

  unitsToRender.forEach((unit, unitIdx) => {
    if (unitIdx > 0) doc.addPage('a4', 'landscape');

    const normPlate = unit.plateNumber.trim().toUpperCase();
    const unitLogs = options.logs.filter(
      (l) => l.logDate.slice(0, 10) === options.dateIso.slice(0, 10) && l.plateNumber.trim().toUpperCase() === normPlate,
    );
    const byShift: Record<ShiftKey, FleetOperationalLogRecord | undefined> = {
      P: unitLogs.find((l) => l.shift === 'P'),
      S: unitLogs.find((l) => l.shift === 'S'),
      M: unitLogs.find((l) => l.shift === 'M'),
    };
    const isAmbulance = unit.category === 'Ambulance';

    // Background tint mimicking desktop portal glass sheet
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, pageWidth, pageHeight, 'F');

    // 1. Top Portal Ocean Header Banner
    const bannerY = 12;
    const bannerH = 44;
    doc.setFillColor(13, 59, 122); // #0D3B7A
    doc.roundedRect(marginX, bannerY, usableW, bannerH, 8, 8, 'F');
    // Emerald bottom accent bar
    doc.setFillColor(0, 168, 89); // #00A859
    doc.rect(marginX + 6, bannerY + bannerH - 3.5, usableW - 12, 3.5, 'F');

    doc.setTextColor(186, 230, 253); // sky-200
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.text('MAYAPADA HOSPITAL KUNINGAN', marginX + 14, bannerY + 13);

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(
      `Checklist Operasional GA — ${unit.category.toUpperCase()}`,
      marginX + 14,
      bannerY + 26.5,
    );

    doc.setTextColor(226, 232, 240);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.text(
      'Terintegrasi langsung dengan Kartu Pemeriksaan Armada & menu Driver & Transport',
      marginX + 14,
      bannerY + 37,
    );

    // Right badge in banner
    const pillW = 148;
    const pillX = pageWidth - marginX - pillW - 10;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(pillX, bannerY + 7, pillW, 27, 6, 6, 'F');
    doc.setTextColor(13, 59, 122);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(FORM_DOC_CODE, pillX + pillW / 2, bannerY + 18, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(51, 65, 85);
    doc.text(`Tanggal: ${displayDate}`, pillX + pillW / 2, bannerY + 28, { align: 'center' });

    // 2. Portal Metadata Summary Card (2 columns)
    const metaY = bannerY + bannerH + 6;
    const metaH = 38;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, metaY, usableW, metaH, 6, 6, 'FD');

    const latestOdo =
      [byShift.M, byShift.S, byShift.P]
        .map((l) => Number(l?.odometer) || 0)
        .find((n) => n > 0) ?? 0;
    const combinedGeneralNotes = SHIFTS.map((sh) => {
      const note = (byShift[sh]?.generalNotes || '').trim();
      return note ? `${sh}: ${note}` : '';
    })
      .filter(Boolean)
      .join(' | ');

    const midMetaX = marginX + usableW / 2;
    doc.setDrawColor(226, 232, 240);
    doc.line(midMetaX, metaY + 5, midMetaX, metaY + metaH - 5);

    doc.setFontSize(7);
    const drawMetaPair = (x: number, y: number, label: string, val: string, maxValW: number) => {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(100, 116, 139);
      doc.text(label, x, y);
      doc.setTextColor(15, 23, 42);
      doc.text(val, x + 78, y, { maxWidth: maxValW });
    };

    drawMetaPair(marginX + 10, metaY + 14, 'Nomor Polisi', `: ${unit.plateNumber}`, 140);
    drawMetaPair(
      marginX + 10,
      metaY + 25,
      'Odometer Terbaru',
      `: ${latestOdo > 0 ? `${latestOdo.toLocaleString('id-ID')} KM` : '-'}`,
      140,
    );
    drawMetaPair(
      marginX + 10,
      metaY + 34,
      'Keterangan',
      `: ${combinedGeneralNotes || '-'}`,
      usableW / 2 - 96,
    );

    drawMetaPair(midMetaX + 10, metaY + 14, 'Jenis / Merek', `: ${unit.brandModel}`, 160);
    drawMetaPair(midMetaX + 10, metaY + 25, 'Tahun Pembuatan', `: ${unit.year}`, 100);
    const shiftStatusSummary = SHIFTS.map(
      (sh) => `${sh}: ${byShift[sh] ? 'Terisi' : 'Belum'}`,
    ).join('  ·  ');
    drawMetaPair(midMetaX + 10, metaY + 34, 'Status Shift', `: ${shiftStatusSummary}`, 210);

    // 3. Checklist Area — STRICTLY: C & D on LEFT, A & B on RIGHT
    const gridTopY = metaY + metaH + 6;
    const footerSigH = 100;
    const bottomFooterH = 14;
    const availGridH = pageHeight - gridTopY - footerSigH - bottomFooterH - 8;

    const templates = getOperationalTemplateSections(unit.category);
    const sectionLetters = ['A', 'B', 'C', 'D'];
    const indexedSections = templates.map((sec, idx) => ({
      letter: sectionLetters[idx] ?? String(idx + 1),
      title: sec.section,
      items: sec.items,
    }));

    // Explicit revision requirement: A.B on the LEFT, C.D on the RIGHT
    const leftSections = indexedSections.filter((_, idx) => idx < 2);
    const rightSections = indexedSections.filter((_, idx) => idx >= 2);

    const buildColumnBody = (secs: typeof indexedSections): RowInput[] => {
      const rows: RowInput[] = [];
      for (const sec of secs) {
        const isAsset = isAssetAvailabilitySection(sec.title);
        rows.push([
          {
            content: `${sec.letter}. ${sec.title}`,
            colSpan: 5,
            styles: {
              fillColor: [219, 234, 254], // soft portal blue header
              textColor: [13, 59, 122],
              fontStyle: 'bold',
              fontSize: 6.2,
              halign: 'left',
              cellPadding: { top: 2, bottom: 2, left: 4, right: 2 },
            },
          },
        ]);
        for (const it of sec.items) {
          const getBadge = (sh: ShiftKey): { text: string; isNeg: boolean; isPos: boolean } => {
            const log = byShift[sh];
            if (!log) return { text: '', isNeg: false, isPos: false };
            const found = log.items.find((x) => x.key === it.key);
            if (!found) return { text: '', isNeg: false, isPos: false };
            const st = found.status;
            if (st === 'R' || st === 'T/A') {
              return { text: isAsset ? 'T/A' : 'TB', isNeg: true, isPos: false };
            }
            if (st === 'B' || (!st && found.checked)) {
              return { text: isAsset ? 'Ada' : 'Baik', isNeg: false, isPos: true };
            }
            return { text: '', isNeg: false, isPos: false };
          };
          const notes = SHIFTS.map((sh) => {
            const found = byShift[sh]?.items.find((x) => x.key === it.key);
            const note = (found?.findingNote || '').trim();
            return note ? `${sh}: ${note}` : '';
          })
            .filter(Boolean)
            .join('; ');

          const shiftCells: CellDef[] = SHIFTS.map((sh) => {
            const b = getBadge(sh);
            return {
              content: b.text,
              styles: {
                halign: 'center',
                fontStyle: b.text ? 'bold' : 'normal',
                fontSize: 5.2,
                textColor: b.isNeg ? [220, 38, 38] : b.isPos ? [4, 120, 87] : [148, 163, 184],
                ...(b.isNeg ? { fillColor: [254, 226, 226] } : b.isPos ? { fillColor: [236, 253, 245] } : {}),
              },
            };
          });

          rows.push([
            {
              content: it.label,
              styles: { halign: 'left', fontSize: 5.4, textColor: [30, 41, 59] },
            },
            ...shiftCells,
            {
              content: notes,
              styles: { halign: 'left', fontSize: 4.9, textColor: [185, 28, 28] },
            },
          ]);
        }
      }
      return rows;
    };

    const leftBody = buildColumnBody(leftSections);
    const rightBody = buildColumnBody(rightSections);
    const maxRowCount = Math.max(leftBody.length, rightBody.length, 1);

    // Dynamically tune vertical cell padding so everything always stays strictly on 1 page
    const headRowHeight = 17;
    const perRowTargetH = (availGridH - headRowHeight) / maxRowCount;
    const dynPadY = Math.max(1.0, Math.min(3.4, (perRowTargetH - 6.8) / 2));
    const dynFontScale = perRowTargetH < 10.5 ? 0.9 : 1;

    const colGap = 10;
    const sideW = (usableW - colGap) / 2;
    const itemColW = sideW * 0.50;
    const shiftColW = sideW * 0.095;
    const noteColW = sideW - itemColW - shiftColW * 3;

    const renderChecklistSide = (startX: number, bodyRows: RowInput[]) => {
      autoTable(doc, {
        startY: gridTopY,
        margin: { left: startX, right: pageWidth - startX - sideW, bottom: footerSigH + bottomFooterH + 4 },
        tableWidth: sideW,
        theme: 'grid',
        head: [
          [
            { content: 'ITEM CHECK', styles: { halign: 'left' } },
            { content: 'P', styles: { halign: 'center' } },
            { content: 'S', styles: { halign: 'center' } },
            { content: 'M', styles: { halign: 'center' } },
            { content: 'Keterangan / Temuan', styles: { halign: 'left' } },
          ],
        ],
        body: bodyRows,
        columnStyles: {
          0: { cellWidth: itemColW },
          1: { cellWidth: shiftColW },
          2: { cellWidth: shiftColW },
          3: { cellWidth: shiftColW },
          4: { cellWidth: noteColW },
        },
        styles: {
          lineColor: [203, 213, 225],
          lineWidth: 0.35,
          font: 'helvetica',
          fontSize: 5.3 * dynFontScale,
          valign: 'middle',
          overflow: 'ellipsize',
          cellPadding: { top: dynPadY, bottom: dynPadY, left: 3, right: 2 },
        },
        headStyles: {
          fillColor: [13, 59, 122],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 5.8,
          lineColor: [13, 59, 122],
          cellPadding: { top: 3.5, bottom: 3.5, left: 3, right: 2 },
        },
      });
    };

    // LEFT: A & B
    renderChecklistSide(marginX, leftBody);
    // RIGHT: C & D
    renderChecklistSide(marginX + sideW + colGap, rightBody);

    // 4. Bottom Digital Signatures Card (Driver · Staff GA · Kanit/PJ IGD for Ambulance)
    const sigBoxY = pageHeight - bottomFooterH - footerSigH;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, sigBoxY, usableW, footerSigH - 4, 7, 7, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(13, 59, 122);
    doc.text(
      `Dokumentasi & Validasi Tanda Tangan Digital — ${unit.plateNumber} (${displayDate})`,
      marginX + 10,
      sigBoxY + 12,
    );

    const sigCards: Array<{
      title: string;
      accent: [number, number, number];
      getName: (l: FleetOperationalLogRecord) => string;
      getSig: (l: FleetOperationalLogRecord) => string | undefined;
    }> = [
      {
        title: 'PARAF / TTD DIGITAL DRIVER',
        accent: [13, 59, 122],
        getName: (l) => (l.driverParaf || l.picName || '').trim(),
        getSig: (l) => l.signatureData,
      },
      {
        title: 'PARAF / TTD DIGITAL STAFF GA',
        accent: [0, 168, 89],
        getName: (l) => (l.staffGaParaf || '').trim(),
        getSig: (l) => l.staffGaSignatureData,
      },
    ];

    if (isAmbulance) {
      sigCards.push({
        title: 'PARAF / TTD DIGITAL KANIT/PJ IGD',
        accent: [13, 59, 122],
        getName: (l) => (l.igdParaf || '').trim(),
        getSig: (l) => l.igdSignatureData,
      });
    }

    const innerGap = 8;
    const cardsY = sigBoxY + 18;
    const cardsH = footerSigH - 28;
    const cardW = (usableW - 20 - innerGap * (sigCards.length - 1)) / sigCards.length;

    sigCards.forEach((sc, cIdx) => {
      const cx = marginX + 10 + cIdx * (cardW + innerGap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.5);
      doc.roundedRect(cx, cardsY, cardW, cardsH, 5, 5, 'FD');

      // Card header strip
      doc.setFillColor(sc.accent[0], sc.accent[1], sc.accent[2]);
      doc.roundedRect(cx, cardsY, cardW, 13, 4, 4, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.7);
      doc.text(sc.title, cx + cardW / 2, cardsY + 8.6, { align: 'center' });

      // 3 compact shift signature slots (P | S | M) side-by-side inside each card
      const slotPad = 4;
      const slotGap = 4;
      const slotW = (cardW - slotPad * 2 - slotGap * 2) / 3;
      const slotY = cardsY + 16;
      const slotH = cardsH - 20;

      SHIFTS.forEach((sh, sIdx) => {
        const sx = cx + slotPad + sIdx * (slotW + slotGap);
        const log = byShift[sh];
        const sigData = log ? sc.getSig(log) : undefined;
        const signerName = log ? sc.getName(log) : '';

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.4);
        doc.roundedRect(sx, slotY, slotW, slotH, 3, 3, 'FD');

        // Shift tag
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.9);
        doc.setTextColor(100, 116, 139);
        doc.text(`Shift ${sh}`, sx + slotW / 2, slotY + 7.5, { align: 'center' });

        // Signature image area
        const imgAdded = safeAddSignatureImage(doc, sigData, sx + 4, slotY + 9.5, slotW - 8, slotH - 22);
        if (!imgAdded && !signerName) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(4.6);
          doc.setTextColor(148, 163, 184);
          doc.text('Belum TTD', sx + slotW / 2, slotY + slotH / 2 + 2, { align: 'center' });
        }

        // Name / Paraf line at bottom of slot
        doc.setDrawColor(203, 213, 225);
        doc.line(sx + 4, slotY + slotH - 10, sx + slotW - 4, slotY + slotH - 10);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.8);
        doc.setTextColor(15, 23, 42);
        doc.text(signerName || '-', sx + slotW / 2, slotY + slotH - 3.5, {
          align: 'center',
          maxWidth: slotW - 4,
        });
      });
    });

    // Bottom subtle page footer
    const footLineY = pageHeight - 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Dicetak oleh: ${options.generatedBy} · Mayapada Hospital Kuningan — General Affairs`,
      marginX,
      footLineY,
    );
    doc.setFont('helvetica', 'bold');
    doc.text(`${FORM_DOC_CODE} · Halaman 1 / 1`, pageWidth - marginX, footLineY, {
      align: 'right',
    });
  });

  const platePart =
    options.selectedPlate === 'ALL'
      ? options.category
      : formatFilenameSegment(unitsToRender[0]?.plateNumber ?? options.selectedPlate);
  doc.save(`Ceklis_Harian_Operasional_${platePart}_${options.dateIso}.pdf`);
}

// ==================== HYGIENE DAILY PORTAL PDF (1 PAGE, MATCHING OPERASIONAL LAYOUT) ====================

export interface HygieneDailyPortalPdfOptions {
  dateIso: string; // YYYY-MM-DD
  category: VehicleHygieneCategory;
  selectedPlate: string | 'ALL';
  generatedBy: string;
  logs: VehicleHygieneLogRecord[];
}

export function exportHygieneDailyPortalPdf(
  options: HygieneDailyPortalPdfOptions,
): void {
  const allUnits = getAllOperationalUnits();
  const normPlateKey = (s: string) => s.replace(/\s+/g, '').toUpperCase();
  const targetUnits =
    options.selectedPlate !== 'ALL'
      ? (() => {
          const targetNorm = normPlateKey(options.selectedPlate);
          const found = allUnits.find((u) => normPlateKey(u.plateNumber) === targetNorm);
          if (found) return [found];
          return [
            {
              plateNumber: options.selectedPlate,
              brandModel: options.category,
              year: '-',
              category: options.category,
              barcodeId: '',
            },
          ];
        })()
      : allUnits.filter((u) => u.category === options.category);

  const unitsToRender =
    targetUnits.length > 0
      ? targetUnits
      : allUnits.filter((u) => u.category === options.category).slice(0, 1);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4', // 841.89 x 595.28 pt
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const usableW = pageWidth - marginX * 2;
  const displayDate = formatDdMmYyyy(options.dateIso);

  unitsToRender.forEach((unit, unitIdx) => {
    if (unitIdx > 0) doc.addPage('a4', 'landscape');

    const targetNorm = normPlateKey(unit.plateNumber);
    const unitLogs = options.logs.filter(
      (l) =>
        l.logDate.slice(0, 10) === options.dateIso.slice(0, 10) &&
        normPlateKey(l.plateNumber) === targetNorm,
    );
    const byShift: Record<ShiftKey, VehicleHygieneLogRecord | undefined> = {
      P: unitLogs.find((l) => l.shift === 'P'),
      S: unitLogs.find((l) => l.shift === 'S'),
      M: unitLogs.find((l) => l.shift === 'M'),
    };
    const isAmbulance = unit.category === 'Ambulance';

    // Background tint mimicking desktop portal glass sheet
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, pageWidth, pageHeight, 'F');

    // 1. Top Portal Navy Header Banner (#0D3B7A + #00A859 emerald bar)
    const bannerY = 12;
    const bannerH = 44;
    doc.setFillColor(13, 59, 122);
    doc.roundedRect(marginX, bannerY, usableW, bannerH, 8, 8, 'F');
    doc.setFillColor(0, 168, 89);
    doc.rect(marginX + 6, bannerY + bannerH - 3.5, usableW - 12, 3.5, 'F');

    doc.setTextColor(186, 230, 253);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.text('MAYAPADA HOSPITAL KUNINGAN', marginX + 14, bannerY + 13);

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(
      `Checklist Kebersihan Kendaraan — ${unit.category.toUpperCase()}`,
      marginX + 14,
      bannerY + 26.5,
    );

    doc.setTextColor(226, 232, 240);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.text(
      `Terintegrasi langsung dengan Kartu Kebersihan ${unit.category} & menu Hygiene`,
      marginX + 14,
      bannerY + 37,
    );

    // Right white pill badge
    const pillW = 148;
    const pillX = pageWidth - marginX - pillW - 10;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(pillX, bannerY + 7, pillW, 27, 6, 6, 'F');
    doc.setTextColor(13, 59, 122);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(FORM_DOC_CODE, pillX + pillW / 2, bannerY + 18, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(51, 65, 85);
    doc.text(`Tanggal: ${displayDate}`, pillX + pillW / 2, bannerY + 28, { align: 'center' });

    // 2. Metadata Summary Card (2 columns)
    const metaY = bannerY + bannerH + 6;
    const metaH = 38;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, metaY, usableW, metaH, 6, 6, 'FD');

    const combinedNotes = SHIFTS.map((sh) => {
      const note = (byShift[sh]?.notes || '').trim();
      return note ? `${sh}: ${note}` : '';
    })
      .filter(Boolean)
      .join(' | ');

    const midMetaX = marginX + usableW / 2;
    doc.setDrawColor(226, 232, 240);
    doc.line(midMetaX, metaY + 5, midMetaX, metaY + metaH - 5);

    doc.setFontSize(7);
    const drawMetaPair = (x: number, y: number, label: string, val: string, maxValW: number) => {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(100, 116, 139);
      doc.text(label, x, y);
      doc.setTextColor(15, 23, 42);
      doc.text(val, x + 78, y, { maxWidth: maxValW });
    };

    drawMetaPair(marginX + 10, metaY + 14, 'Nomor Polisi', `: ${unit.plateNumber}`, 140);
    drawMetaPair(
      marginX + 10,
      metaY + 25,
      'Kategori Unit',
      `: ${unit.category === 'Ambulance' ? 'Ambulance Medis' : `${unit.category} Operasional`}`,
      180,
    );
    drawMetaPair(
      marginX + 10,
      metaY + 34,
      'Keterangan',
      `: ${combinedNotes || '-'}`,
      usableW / 2 - 96,
    );

    drawMetaPair(midMetaX + 10, metaY + 14, 'Jenis / Merek', `: ${unit.brandModel}`, 160);
    drawMetaPair(midMetaX + 10, metaY + 25, 'Tahun Pembuatan', `: ${unit.year}`, 100);
    const shiftStatusSummary = SHIFTS.map(
      (sh) => `${sh}: ${byShift[sh] ? 'Terisi' : 'Belum'}`,
    ).join('  ·  ');
    drawMetaPair(midMetaX + 10, metaY + 34, 'Status Shift', `: ${shiftStatusSummary}`, 210);

    // 3. Checklist Area — 2 columns side-by-side (A on LEFT, B & C on RIGHT)
    const gridTopY = metaY + metaH + 6;
    const footerSigH = 100;
    const bottomFooterH = 14;
    const availGridH = pageHeight - gridTopY - footerSigH - bottomFooterH - 8;

    const templates = getTemplateSectionsForCategory(unit.category);
    const sectionLetters = ['A', 'B', 'C', 'D'];
    const indexedSections = templates.map((sec, idx) => ({
      letter: sectionLetters[idx] ?? String(idx + 1),
      title: sec.section,
      items: sec.items,
    }));

    const leftSections = indexedSections.filter((_, idx) => idx === 0);
    const rightSections = indexedSections.filter((_, idx) => idx >= 1);

    const buildColumnBody = (secs: typeof indexedSections): RowInput[] => {
      const rows: RowInput[] = [];
      for (const sec of secs) {
        rows.push([
          {
            content: `${sec.letter}. ${sec.title}`,
            colSpan: 5,
            styles: {
              fillColor: [219, 234, 254],
              textColor: [13, 59, 122],
              fontStyle: 'bold',
              fontSize: 6.2,
              halign: 'left',
              cellPadding: { top: 2.2, bottom: 2.2, left: 4, right: 2 },
            },
          },
        ]);
        for (const it of sec.items) {
          const getBadge = (sh: ShiftKey): { text: string; isNeg: boolean; isPos: boolean } => {
            const log = byShift[sh];
            if (!log) return { text: '', isNeg: false, isPos: false };
            const found = log.items.find((x) => x.key === it.key);
            if (!found) return { text: '', isNeg: false, isPos: false };
            const st = found.status;
            if (st === 'R' || st === 'T/A') {
              return { text: st === 'T/A' ? 'T/A' : 'TB', isNeg: true, isPos: false };
            }
            if (st === 'B' || (!st && found.checked)) {
              return { text: 'Baik', isNeg: false, isPos: true };
            }
            return { text: '', isNeg: false, isPos: false };
          };
          const notes = SHIFTS.map((sh) => {
            const found = byShift[sh]?.items.find((x) => x.key === it.key);
            const note = (found?.findingNote || '').trim();
            return note ? `${sh}: ${note}` : '';
          })
            .filter(Boolean)
            .join('; ');

          const shiftCells: CellDef[] = SHIFTS.map((sh) => {
            const b = getBadge(sh);
            return {
              content: b.text,
              styles: {
                halign: 'center',
                fontStyle: b.text ? 'bold' : 'normal',
                fontSize: 5.4,
                textColor: b.isNeg ? [220, 38, 38] : b.isPos ? [4, 120, 87] : [148, 163, 184],
                ...(b.isNeg ? { fillColor: [254, 226, 226] } : b.isPos ? { fillColor: [236, 253, 245] } : {}),
              },
            };
          });

          rows.push([
            {
              content: it.label,
              styles: { halign: 'left', fontSize: 5.6, textColor: [30, 41, 59] },
            },
            ...shiftCells,
            {
              content: notes,
              styles: { halign: 'left', fontSize: 5.0, textColor: [185, 28, 28] },
            },
          ]);
        }
      }
      return rows;
    };

    const leftBody = buildColumnBody(leftSections);
    const rightBody = buildColumnBody(rightSections);
    const maxRowCount = Math.max(leftBody.length, rightBody.length, 1);

    const headRowHeight = 17;
    const perRowTargetH = (availGridH - headRowHeight) / maxRowCount;
    const dynPadY = Math.max(1.2, Math.min(4.2, (perRowTargetH - 7.0) / 2));
    const dynFontScale = perRowTargetH < 10.5 ? 0.92 : 1;

    const colGap = 10;
    const sideW = (usableW - colGap) / 2;
    const itemColW = sideW * 0.50;
    const shiftColW = sideW * 0.095;
    const noteColW = sideW - itemColW - shiftColW * 3;

    const renderChecklistSide = (startX: number, bodyRows: RowInput[]) => {
      autoTable(doc, {
        startY: gridTopY,
        margin: { left: startX, right: pageWidth - startX - sideW, bottom: footerSigH + bottomFooterH + 4 },
        tableWidth: sideW,
        theme: 'grid',
        head: [
          [
            { content: 'ITEM CHECK', styles: { halign: 'left' } },
            { content: 'P', styles: { halign: 'center' } },
            { content: 'S', styles: { halign: 'center' } },
            { content: 'M', styles: { halign: 'center' } },
            { content: 'Keterangan / Temuan', styles: { halign: 'left' } },
          ],
        ],
        body: bodyRows,
        columnStyles: {
          0: { cellWidth: itemColW },
          1: { cellWidth: shiftColW },
          2: { cellWidth: shiftColW },
          3: { cellWidth: shiftColW },
          4: { cellWidth: noteColW },
        },
        styles: {
          lineColor: [203, 213, 225],
          lineWidth: 0.35,
          font: 'helvetica',
          fontSize: 5.5 * dynFontScale,
          valign: 'middle',
          overflow: 'ellipsize',
          cellPadding: { top: dynPadY, bottom: dynPadY, left: 3.5, right: 2 },
        },
        headStyles: {
          fillColor: [13, 59, 122],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 5.9,
          lineColor: [13, 59, 122],
          cellPadding: { top: 3.5, bottom: 3.5, left: 3.5, right: 2 },
        },
      });
    };

    renderChecklistSide(marginX, leftBody);
    renderChecklistSide(marginX + sideW + colGap, rightBody);

    // 4. Bottom Digital Signatures Card (Driver · Staff GA · Kanit/PJ IGD for Ambulance)
    const sigBoxY = pageHeight - bottomFooterH - footerSigH;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, sigBoxY, usableW, footerSigH - 4, 7, 7, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(13, 59, 122);
    doc.text(
      `Dokumentasi & Validasi Tanda Tangan Digital — ${unit.plateNumber} (${displayDate})`,
      marginX + 10,
      sigBoxY + 12,
    );

    const sigCards: Array<{
      title: string;
      accent: [number, number, number];
      getName: (l: VehicleHygieneLogRecord) => string;
      getSig: (l: VehicleHygieneLogRecord) => string | undefined;
    }> = [
      {
        title: 'PARAF / TTD DIGITAL DRIVER',
        accent: [13, 59, 122],
        getName: (l) => (l.driverParaf || l.picName || '').trim(),
        getSig: (l) => l.signatureData,
      },
      {
        title: 'PARAF / TTD DIGITAL STAFF GA',
        accent: [0, 168, 89],
        getName: (l) => (l.staffGaName || '').trim(),
        getSig: (l) => l.staffGaSignatureData,
      },
    ];

    if (isAmbulance) {
      sigCards.push({
        title: 'PARAF / TTD DIGITAL KANIT/PJ IGD',
        accent: [13, 59, 122],
        getName: (l) => (l.igdParaf || '').trim(),
        getSig: (l) => l.igdSignatureData,
      });
    }

    const innerGap = 8;
    const cardsY = sigBoxY + 18;
    const cardsH = footerSigH - 28;
    const cardW = (usableW - 20 - innerGap * (sigCards.length - 1)) / sigCards.length;

    sigCards.forEach((sc, cIdx) => {
      const cx = marginX + 10 + cIdx * (cardW + innerGap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.5);
      doc.roundedRect(cx, cardsY, cardW, cardsH, 5, 5, 'FD');

      doc.setFillColor(sc.accent[0], sc.accent[1], sc.accent[2]);
      doc.roundedRect(cx, cardsY, cardW, 13, 4, 4, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.7);
      doc.text(sc.title, cx + cardW / 2, cardsY + 8.6, { align: 'center' });

      const slotPad = 4;
      const slotGap = 4;
      const slotW = (cardW - slotPad * 2 - slotGap * 2) / 3;
      const slotY = cardsY + 16;
      const slotH = cardsH - 20;

      SHIFTS.forEach((sh, sIdx) => {
        const sx = cx + slotPad + sIdx * (slotW + slotGap);
        const log = byShift[sh];
        const sigData = log ? sc.getSig(log) : undefined;
        const signerName = log ? sc.getName(log) : '';

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.4);
        doc.roundedRect(sx, slotY, slotW, slotH, 3, 3, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.9);
        doc.setTextColor(100, 116, 139);
        doc.text(`Shift ${sh}`, sx + slotW / 2, slotY + 7.5, { align: 'center' });

        const imgAdded = safeAddSignatureImage(doc, sigData, sx + 4, slotY + 9.5, slotW - 8, slotH - 22);
        if (!imgAdded && !signerName) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(4.6);
          doc.setTextColor(148, 163, 184);
          doc.text('Belum TTD', sx + slotW / 2, slotY + slotH / 2 + 2, { align: 'center' });
        }

        doc.setDrawColor(203, 213, 225);
        doc.line(sx + 4, slotY + slotH - 10, sx + slotW - 4, slotY + slotH - 10);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.8);
        doc.setTextColor(15, 23, 42);
        doc.text(signerName || '-', sx + slotW / 2, slotY + slotH - 3.5, {
          align: 'center',
          maxWidth: slotW - 4,
        });
      });
    });

    // Bottom subtle page footer
    const footLineY = pageHeight - 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Dicetak oleh: ${options.generatedBy} · Mayapada Hospital Kuningan — General Affairs`,
      marginX,
      footLineY,
    );
    doc.setFont('helvetica', 'bold');
    doc.text(`${FORM_DOC_CODE} · Halaman 1 / 1`, pageWidth - marginX, footLineY, {
      align: 'right',
    });
  });

  const platePart =
    options.selectedPlate === 'ALL'
      ? options.category
      : formatFilenameSegment(unitsToRender[0]?.plateNumber ?? options.selectedPlate);
  doc.save(`Ceklis_Harian_Kebersihan_${platePart}_${options.dateIso}.pdf`);
}
