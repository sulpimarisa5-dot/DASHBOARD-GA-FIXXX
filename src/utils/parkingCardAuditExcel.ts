import ExcelJS from 'exceljs';

export interface ParkingCardAuditEntry {
  id: string;
  kind: 'fisik' | 'pasien' | 'hasil';
  vehicleType: 'Mobil' | 'Motor';
  cardNumber: string; // e.g. 'RWI 1'
  // Fisik fields
  statusFisik?: 'Ada' | 'Rusak' | 'Hilang';
  // Pasien fields
  noRm?: string;
  namaPasien?: string;
  ruang?: string;
  tanggalPeminjaman?: string;
  returned?: string; // 'true' when completed/returned
  tanggalKembali?: string;
  // Hasil audit fields (snapshot saat Sesuai/Tidak Sesuai diklik)
  hasilAudit?: 'Sesuai' | 'Tidak Sesuai';
  totalAudit?: string;
  adaDiRegist?: string;
  adaDiPasien?: string;
  // Shared metadata
  tanggalAudit?: string;
  petugas?: string;
  namaPetugasRegist?: string;
  namaPetugasKasir?: string;
  petugasKasir?: string;
  keterangan?: string;
  updatedAt?: string;
}

export const MOBIL_RWI_LIST = Array.from({ length: 85 }, (_, i) => `RWI ${i + 1}`);
export const MOTOR_RWI_LIST = Array.from({ length: 30 }, (_, i) => `RWI ${i + 1}`);
export const TOTAL_PARKING_RWI_CARDS = MOBIL_RWI_LIST.length + MOTOR_RWI_LIST.length; // 115

export function makeCardKey(vehicleType: 'Mobil' | 'Motor', cardNumber: string): string {
  return `${vehicleType.toUpperCase()}::${String(cardNumber || '').trim().replace(/\s+/g, ' ').toUpperCase()}`;
}

function fmtDdMmYyyy(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean || '-';
}

// TANGGAL AUDIT is always the audit date (legacy fallback: updatedAt), never Tanggal Peminjaman.
export function parkingAuditDateOf(e: ParkingCardAuditEntry): string {
  return (e.tanggalAudit || e.updatedAt || '').slice(0, 10);
}

// ---------------------------------------------------------------------------
// Benefit Pasien sync + current-state resolution (shared by screen & Excel so
// the KPI, Hasil Audit tables, tiles and export rows can never drift apart).
//
// Benefit record shapes (benefitParkirForms):
//   section 'rwi'    : card currently with the patient. Fields: noRm, nama,
//                      jenisKartu, jenisKendaraan, nomorKartu (+ nomorKartu2
//                      legacy second Mobil card), noRuangan/noKamar, tanggal
//                      (Tanggal Penyerahan), petugas (Regist),
//                      namaPetugasKasir.
//   section 'pulang' : same fields, the 'rwi' row is replaced by this row,
//                      plus tanggalPenerimaanKembali. Its presence for the
//                      same card + No. RM therefore proves the card came
//                      back, even when the audit entry was never marked
//                      returned by hand.
// ---------------------------------------------------------------------------

export type BenefitParkingRecord = Record<string, any>;

export function benefitParkingCardNumbers(r: BenefitParkingRecord): string[] {
  const hasParking =
    !r?.jenisKartu || r.jenisKartu === 'Kartu Parkir' || r.jenisKartu === 'Kartu Parkir dan Kartu Akses';
  if (!hasParking) return [];
  const primary = String(r.nomorKartu || r.nomorKartuMotor || r.nomorKartuGanjil || '').trim();
  const secondary = String(r.nomorKartu2 || (r.nomorKartu ? '' : r.nomorKartuGenap) || '').trim();
  const cards: string[] = [];
  if (primary) cards.push(primary);
  if (secondary && secondary !== primary) cards.push(secondary);
  return cards;
}

function benefitMatchesEntryCard(r: BenefitParkingRecord, e: ParkingCardAuditEntry): boolean {
  return (
    (r.jenisKendaraan === 'Mobil' || r.jenisKendaraan === 'Motor') &&
    r.jenisKendaraan === e.vehicleType &&
    benefitParkingCardNumbers(r).some(
      (num) => makeCardKey(e.vehicleType, num) === makeCardKey(e.vehicleType, e.cardNumber),
    )
  );
}

function sameRm(a: unknown, b: unknown): boolean {
  const left = String(a || '').trim().toLowerCase();
  const right = String(b || '').trim().toLowerCase();
  return Boolean(left) && left === right;
}

/**
 * The Benefit Pulang record that closes this audit loan, if any. A pulang row
 * for an earlier loan of the same card/patient must not close a newer loan,
 * so the pulang loan start (tanggal) and return date are both checked
 * against this entry's Tanggal Peminjaman.
 */
export function benefitReturnForEntry(
  e: ParkingCardAuditEntry,
  benefitRecords: BenefitParkingRecord[] = [],
): { record: BenefitParkingRecord; returnDate: string } | null {
  if (e.kind !== 'pasien') return null;
  const loanDate = (e.tanggalPeminjaman || '').slice(0, 10);
  let best: { record: BenefitParkingRecord; returnDate: string } | null = null;
  for (const r of benefitRecords) {
    if (r?.section !== 'pulang' || !benefitMatchesEntryCard(r, e)) continue;
    if (e.noRm && r.noRm && !sameRm(e.noRm, r.noRm)) continue;
    const benefitStart = String(r.tanggal || '').slice(0, 10);
    const returnDate = String(
      r.tanggalPenerimaanKembali || r.tanggalKembali || r.updatedAt || '',
    ).slice(0, 10);
    if (loanDate && benefitStart && benefitStart < loanDate) continue;
    if (loanDate && returnDate && returnDate < loanDate) continue;
    if (!best || returnDate > best.returnDate) best = { record: r, returnDate };
  }
  return best;
}

/** Benefit record (RWI first, then Pulang) belonging to this audit loan. */
export function findBenefitRecordForAuditEntry(
  e: ParkingCardAuditEntry,
  benefitRecords: BenefitParkingRecord[] = [],
): BenefitParkingRecord | undefined {
  if (e.kind !== 'pasien') return undefined;
  const loanDate = (e.tanggalPeminjaman || '').slice(0, 10);
  const candidates = benefitRecords.filter(
    (r) =>
      (r?.section === 'rwi' || r?.section === 'pulang') &&
      benefitMatchesEntryCard(r, e) &&
      (!e.noRm || !r.noRm || sameRm(e.noRm, r.noRm)),
  );
  const score = (r: BenefitParkingRecord) =>
    (sameRm(e.noRm, r.noRm) ? 4 : 0) +
    (loanDate && String(r.tanggal || '').slice(0, 10) === loanDate ? 2 : 0) +
    (r.section === 'rwi' ? 1 : 0);
  return candidates.sort((a, b) => score(b) - score(a))[0];
}

/**
 * Petugas names for an audit entry. Old pasien entries saved before the
 * Nama Petugas Kasir field existed fall back to the Benefit record of the
 * same loan (RWI or Pulang), so Kasir is not blank in screen/Excel.
 */
export function resolveAuditPetugas(
  e: ParkingCardAuditEntry,
  benefitRecords: BenefitParkingRecord[] = [],
): { regist: string; kasir: string } {
  const benefit =
    e.kind === 'pasien' &&
    (!(e.namaPetugasKasir || e.petugasKasir) || !(e.namaPetugasRegist || e.petugas))
      ? findBenefitRecordForAuditEntry(e, benefitRecords)
      : undefined;
  return {
    regist: String(e.namaPetugasRegist || e.petugas || benefit?.petugas || '').trim(),
    kasir: String(
      e.namaPetugasKasir || e.petugasKasir || benefit?.namaPetugasKasir || benefit?.petugasKasir || '',
    ).trim(),
  };
}

/**
 * Unique registered parking cards (Mobil/Motor), every status counted
 * (Active/Inactive/Lost/Blocked/Returned), duplicates by Jenis+No. Kartu
 * counted once. This is the Total Kartu Terdaftar population.
 */
export function registeredParkingCardKeys(cards: Array<Record<string, any>> = []): Set<string> {
  const keys = new Set<string>();
  for (const c of cards || []) {
    const jenis = String(
      (c?.notes || '').match(/Jenis Kendaraan: ([^|]+)/)?.[1]?.trim() || c?.departmentName || '',
    ).trim();
    const num = String(c?.cardNumber || '').trim();
    if ((jenis === 'Mobil' || jenis === 'Motor') && num) {
      keys.add(makeCardKey(jenis, num));
    }
  }
  return keys;
}

export type ParkingCardAuditCategory = 'regist' | 'pasien' | 'rusakHilang';

export interface ParkingCardAuditState {
  /** Cards currently Ada di Regist (incl. returned loans), by card key. */
  registMap: Map<string, ParkingCardAuditEntry>;
  /** Cards currently Ada di Pasien (status Ada only), by card key. */
  pasienMap: Map<string, ParkingCardAuditEntry>;
  /** Cards currently Rusak/Hilang (fisik or pasien), by card key. */
  rusakHilangMap: Map<string, ParkingCardAuditEntry>;
  /** The single determining (newest, still-valid) entry per card. */
  determiningMap: Map<string, ParkingCardAuditEntry>;
  categoryMap: Map<string, ParkingCardAuditCategory>;
  /** Determining pasien entries still out (Ada + Rusak/Hilang), for the list. */
  activeLoans: ParkingCardAuditEntry[];
  /** Pasien entry ids effectively returned (manual or via Benefit Pulang). */
  effectiveReturnedIds: Set<string>;
  /** Cards out in Benefit RWI with no matching audit loan yet: never Regist. */
  benefitLoanKeys: Set<string>;
}

function auditSortKey(e: ParkingCardAuditEntry): string {
  return `${parkingAuditDateOf(e)}|${e.updatedAt || ''}|${e.id}`;
}

/**
 * Resolve the current state of every card from its audit history.
 *
 * One card = exactly one category, decided by its newest determining entry:
 * - pasien Ada (not returned, no Benefit Pulang)  -> Ada di Pasien
 * - pasien Rusak/Hilang                           -> Kartu Rusak/Hilang
 * - fisik Ada                                     -> Ada di Regist; this
 *   return-to-Regist audit also closes any older loan, whoever held it
 * - fisik Rusak/Hilang                            -> Kartu Rusak/Hilang
 * - pasien Ada returned / Benefit Pulang          -> loan closed, card is
 *   back Ada di Regist; older loans of the same card never resurrect, and
 *   a newer loan to another patient supersedes it again
 * - pasien Rusak/Hilang returned                  -> stays Rusak/Hilang
 *   (the physical condition persists until a newer fisik Ada audit)
 *
 * A card currently out in Benefit RWI is never counted Ada di Regist (or
 * Rusak/Hilang) from an older fisik audit, even before its Ada di Pasien
 * audit is input. When registeredCardKeys is given, only registered cards
 * are counted, so Regist + Pasien + Rusak/Hilang can never exceed
 * Total Kartu Terdaftar.
 */
export function resolveParkingCardAuditState(
  entries: ParkingCardAuditEntry[],
  opts: {
    benefitRecords?: BenefitParkingRecord[];
    registeredCardKeys?: Iterable<string>;
    /** Period end: returns after this date do not close the loan yet,
     *  identically for manual return and Benefit Pulang. */
    asOf?: string;
  } = {},
): ParkingCardAuditState {
  const benefitRecords = opts.benefitRecords || [];
  const registered = opts.registeredCardKeys ? new Set(opts.registeredCardKeys) : null;
  const state: ParkingCardAuditState = {
    registMap: new Map(),
    pasienMap: new Map(),
    rusakHilangMap: new Map(),
    determiningMap: new Map(),
    categoryMap: new Map(),
    activeLoans: [],
    effectiveReturnedIds: new Set(),
    benefitLoanKeys: new Set(),
  };

  const returnDateById = new Map<string, string>();
  for (const e of entries) {
    if (e.kind !== 'pasien') continue;
    const benefitReturnRaw = benefitReturnForEntry(e, benefitRecords);
    const benefitReturn =
      benefitReturnRaw && (!opts.asOf || !benefitReturnRaw.returnDate || benefitReturnRaw.returnDate <= opts.asOf)
        ? benefitReturnRaw
        : null;
    const manualReturnDate = (e.tanggalKembali || '').slice(0, 10);
    const manualReturned =
      e.returned === 'true' && (!opts.asOf || !manualReturnDate || manualReturnDate <= opts.asOf);
    if (manualReturned || benefitReturn) {
      state.effectiveReturnedIds.add(e.id);
      returnDateById.set(
        e.id,
        benefitReturn?.returnDate || manualReturnDate || parkingAuditDateOf(e),
      );
    }
  }

  // Active Benefit RWI loans, keyed by card, for the not-at-Regist guard.
  const benefitRwiByKey = new Map<string, BenefitParkingRecord[]>();
  for (const r of benefitRecords) {
    if (r?.section !== 'rwi') continue;
    if (r.jenisKendaraan !== 'Mobil' && r.jenisKendaraan !== 'Motor') continue;
    for (const num of benefitParkingCardNumbers(r)) {
      const key = makeCardKey(r.jenisKendaraan, num);
      benefitRwiByKey.set(key, [...(benefitRwiByKey.get(key) || []), r]);
    }
  }

  const byCard = new Map<string, ParkingCardAuditEntry[]>();
  for (const e of entries) {
    if (e.kind !== 'fisik' && e.kind !== 'pasien') continue;
    const key = makeCardKey(e.vehicleType, e.cardNumber);
    if (registered && !registered.has(key)) continue;
    byCard.set(key, [...(byCard.get(key) || []), e]);
  }

  for (const [key, cardEntries] of byCard) {
    const sorted = [...cardEntries].sort((a, b) => auditSortKey(b).localeCompare(auditSortKey(a)));
    let determining = sorted[0];
    // A loan that started after the newest entry's event (return date for a
    // returned loan, audit date for a fisik audit) is the current loan even
    // if its audit row was recorded earlier/backdated; the older returned
    // loan of another patient stays closed.
    const eventDate =
      determining.kind === 'pasien' && state.effectiveReturnedIds.has(determining.id)
        ? returnDateById.get(determining.id) || parkingAuditDateOf(determining)
        : parkingAuditDateOf(determining);
    const laterLoan = sorted
      .filter(
        (e) =>
          e.kind === 'pasien' &&
          e.id !== determining.id &&
          !state.effectiveReturnedIds.has(e.id) &&
          (e.tanggalPeminjaman || '').slice(0, 10) > eventDate,
      )
      .sort((a, b) =>
        `${(b.tanggalPeminjaman || '').slice(0, 10)}|${auditSortKey(b)}`.localeCompare(
          `${(a.tanggalPeminjaman || '').slice(0, 10)}|${auditSortKey(a)}`,
        ),
      )[0];
    // Rusak/Hilang precedence: a later loan never resurrects a card whose
    // determining audit is Rusak/Hilang; only a newer Ada audit clears it.
    if (laterLoan && determining.statusFisik !== 'Rusak' && determining.statusFisik !== 'Hilang') determining = laterLoan;

    let category: ParkingCardAuditCategory;
    if (determining.kind === 'pasien') {
      if (determining.statusFisik === 'Rusak' || determining.statusFisik === 'Hilang') {
        category = 'rusakHilang';
      } else if (state.effectiveReturnedIds.has(determining.id)) {
        category = 'regist';
      } else {
        category = 'pasien';
      }
    } else {
      category = determining.statusFisik === 'Ada' ? 'regist' : 'rusakHilang';
    }

    // Guard: card is out in Benefit RWI (loan started on/after the fisik or
    // return event) with no audit loan for that patient yet -> it cannot be
    // Ada di Regist / Rusak-Hilang from the older audit. It is counted
    // nowhere until the Ada di Pasien audit is input.
    if (category === 'regist') {
      const outInBenefit = (benefitRwiByKey.get(key) || []).some((r) => {
        const start = String(r.tanggal || '').slice(0, 10);
        const audited = cardEntries.some(
          (e) =>
            e.kind === 'pasien' &&
            !state.effectiveReturnedIds.has(e.id) &&
            sameRm(e.noRm, r.noRm),
        );
        return !audited && (!start || start >= eventDate);
      });
      if (outInBenefit) {
        state.benefitLoanKeys.add(key);
        continue;
      }
    }

    state.determiningMap.set(key, determining);
    state.categoryMap.set(key, category);
    if (category === 'regist') {
      // Returned-loan rows carry the return date as their Regist date.
      state.registMap.set(
        key,
        determining.kind === 'pasien'
          ? {
              ...determining,
              statusFisik: 'Ada',
              tanggalAudit: returnDateById.get(determining.id) || determining.tanggalAudit,
            }
          : determining,
      );
    } else if (category === 'pasien') {
      state.pasienMap.set(key, determining);
      state.activeLoans.push(determining);
    } else {
      state.rusakHilangMap.set(key, determining);
      if (determining.kind === 'pasien' && !state.effectiveReturnedIds.has(determining.id)) {
        state.activeLoans.push(determining);
      }
    }
  }
  // Deterministic screen order: Mobil before Motor, numeric card order.
  const byCardOrder = (
    a: [string, ParkingCardAuditEntry],
    b: [string, ParkingCardAuditEntry],
  ) =>
    a[1].vehicleType.localeCompare(b[1].vehicleType) ||
    a[1].cardNumber.localeCompare(b[1].cardNumber, undefined, { numeric: true });
  state.registMap = new Map([...state.registMap].sort(byCardOrder));
  state.pasienMap = new Map([...state.pasienMap].sort(byCardOrder));
  state.rusakHilangMap = new Map([...state.rusakHilangMap].sort(byCardOrder));
  state.activeLoans.sort((a, b) => auditSortKey(b).localeCompare(auditSortKey(a)));
  return state;
}

/**
 * One export row per pasien loan: repeated audit entries of the same loan
 * (same card + No. RM + Tanggal Peminjaman), including historical returned
 * rows, collapse to the newest entry instead of repeating in the export.
 */
export function dedupePasienAuditRows(
  entries: ParkingCardAuditEntry[],
): ParkingCardAuditEntry[] {
  const newestByLoan = new Map<string, ParkingCardAuditEntry>();
  for (const e of entries) {
    if (e.kind !== 'pasien') continue;
    const loanKey = [
      makeCardKey(e.vehicleType, e.cardNumber),
      String(e.noRm || '').trim().toLowerCase() ||
        String(e.namaPasien || '').trim().toLowerCase(),
      (e.tanggalPeminjaman || '').slice(0, 10),
    ].join('|');
    const prev = newestByLoan.get(loanKey);
    if (!prev || auditSortKey(e) > auditSortKey(prev)) newestByLoan.set(loanKey, e);
  }
  const keepIds = new Set([...newestByLoan.values()].map((e) => e.id));
  return entries.filter((e) => e.kind !== 'pasien' || keepIds.has(e.id));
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

export async function exportParkingCardAuditExcel(opts: {
  entries: ParkingCardAuditEntry[];
  userName?: string;
  from?: string;
  to?: string;
  totalRegistered?: number;
  /** All-status unique registered card keys; KPI only counts these. */
  registeredCardKeys?: Iterable<string>;
  /** Benefit RWI/Pulang records: returned derivation + Kasir fallback. */
  benefitRecords?: BenefitParkingRecord[];
}): Promise<void> {
  const { entries: allEntries, userName, from, to, totalRegistered, registeredCardKeys, benefitRecords } =
    opts;
  if (from && to && from > to) {
    throw new Error('Rentang tanggal audit terbalik: tanggal awal tidak boleh setelah tanggal akhir.');
  }
  // Filter strictly by TANGGAL AUDIT so an old-range export still contains
  // audits performed in that range, even if a newer audit exists outside it.
  // State as of period end: prior-period entries still determine the card
  // (e.g. a December loan not yet returned stays Ada di Pasien in January),
  // identical to the screen. Rows below add the determining row even when
  // it predates the period, plus every in-period row.
  const entries = allEntries.filter((e) => {
    const d = parkingAuditDateOf(e);
    return Boolean(d) && (!to || d <= to);
  });
  const inPeriod = (e: ParkingCardAuditEntry) => {
    const d = parkingAuditDateOf(e);
    return Boolean(d) && (!from || d >= from) && (!to || d <= to);
  };
  // KPI = keadaan pada periode filter (sama layar Hasil Audit), resolved per card by resolveParkingCardAuditState: a card Ada
  // di Pasien or Rusak/Hilang is never also Ada di Regist, returned loans
  // (manual or Benefit Pulang) are closed, and with registeredCardKeys the
  // KPI only counts registered cards so it can never exceed the total.
  const periodBenefit = (benefitRecords || []).filter((r:any)=>!to || String(r.tanggal||'').slice(0,10)<=to).map((r:any)=> r.section==='pulang' && to && String(r.tanggalPenerimaanKembali||r.tanggalKembali||'').slice(0,10)>to ? {...r,section:'rwi'} : r);
  const auditState = resolveParkingCardAuditState(entries, {
    benefitRecords: periodBenefit,
    registeredCardKeys,
    asOf: to,
  });
  const adaDiPosCount = auditState.registMap.size;
  const diPasienCount = auditState.pasienMap.size;
  const rusakHilangCount = auditState.rusakHilangMap.size;
  const registeredKeyCount = registeredCardKeys ? new Set(registeredCardKeys).size : undefined;
  // Total Kartu Terdaftar = all registered unique cards (every status).
  // Without a registry list, never print a total below the KPI sum.
  const totalRegisteredDisplay = Math.max(
    registeredKeyCount ?? totalRegistered ?? TOTAL_PARKING_RWI_CARDS,
    registeredKeyCount === undefined ? adaDiPosCount + diPasienCount + rusakHilangCount : 0,
  );

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mayapada Hospital Kuningan - General Affairs Operations';
  wb.created = new Date();

  const ws = wb.addWorksheet('Rekap Audit Kartu Parkir RWI', {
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

  // Column widths A..K (11 columns) matching the approved screenshot layout
  ws.columns = [
    { width: 6 },   // A: NO
    { width: 14 },  // B: TANGGAL AUDIT
    { width: 13 },  // C: JENIS KENDARAAN
    { width: 18 },  // D: NOMOR KARTU
    { width: 15 },  // E: STATUS KARTU (ADA DI REGIST)
    { width: 15 },  // F: STATUS KARTU (ADA DI PASIEN)
    { width: 14 },  // G: NO. RM PASIEN
    { width: 14 },  // H: NAMA PASIEN
    { width: 12 },  // I: RUANGAN
    { width: 13 },  // J: KONDISI FISIK KARTU
    { width: 24 },  // K: PETUGAS PEMERIKSA
  ];

  // Row 1: Banner Title 1 (#0A366C)
  ws.mergeCells('A1:K1');
  const r1 = ws.getCell('A1');
  r1.value = 'MAYAPADA HOSPITAL KUNINGAN — GENERAL AFFAIRS OPERATIONS';
  r1.fill = NAVY_FILL;
  r1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  r1.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Row 2: Banner Title 2 (#0A366C + thick bottom green line #00A859)
  ws.mergeCells('A2:K2');
  const r2 = ws.getCell('A2');
  r2.value = 'REKAPITULASI AUDIT KARTU PARKIR RWI (MOBIL & MOTOR)';
  r2.fill = NAVY_FILL;
  r2.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  r2.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 22;
  for (let col = 1; col <= 11; col += 1) {
    ws.getCell(2, col).border = {
      bottom: { style: 'thick', color: { argb: 'FF00A859' } },
    };
  }

  // Row 3: Meta subtitle strip
  ws.mergeCells('A3:K3');
  const r3 = ws.getCell('A3');
  r3.value = `Dicetak: ${fmtNowTimestamp()}   |   Petugas: ${userName || 'GA Operations'}   |   Periode: ${fmtDdMmYyyy(from)} - ${fmtDdMmYyyy(to)}   |   Total Kartu Terdaftar: ${totalRegisteredDisplay}`;
  r3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  r3.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };
  r3.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 17;

  // Row 4: Spacer
  ws.getRow(4).height = 8;

  // Rows 5-6: 4 KPI Cards across A:K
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
      label: 'TOTAL ADA (REGIST + PASIEN)',
      value: adaDiPosCount + diPasienCount,
      bg: 'FFEFF6FF',
      accent: 'FF0A366C',
      valColor: 'FF0A366C',
    },
    {
      range: 'D5:F5',
      valRange: 'D6:F6',
      label: 'ADA DI REGIST',
      value: adaDiPosCount,
      bg: 'FFECFDF5',
      accent: 'FF00A859',
      valColor: 'FF047857',
    },
    {
      range: 'G5:I5',
      valRange: 'G6:I6',
      label: 'ADA DI PASIEN',
      value: diPasienCount,
      bg: 'FFF0F9FF',
      accent: 'FF0284C7',
      valColor: 'FF0369A1',
    },
    {
      range: 'J5:K5',
      valRange: 'J6:K6',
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

    // Apply unified card fill & crisp top accent border across merged range bounds
    const startCol = ws.getCell(card.range.split(':')[0]).col as unknown as number;
    const endCol = ws.getCell(card.range.split(':')[1]).col as unknown as number;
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

  // Row 7: Spacer
  ws.getRow(7).height = 10;

  // Row 8: Table Header (11 columns A..K)
  const headers = ['NO','TANGGAL AUDIT','JENIS KENDARAAN','NOMOR KARTU','STATUS KARTU (ADA DI REGIST)','STATUS KARTU (ADA DI PASIEN)','NO. RM PASIEN','NAMA PASIEN','RUANGAN','KONDISI FISIK KARTU','PETUGAS PEMERIKSA'];

  const headerRow = ws.getRow(8);
  headerRow.height = 38;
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

  // Rows in the filtered range: newest fisik entry per card plus one row
  // per pasien loan (repeated entries of the same loan, including returned
  // historical rows, are not repeated). The Ada status columns are filled
  // only on the card's current determining row, so a superseded fisik Ada
  // row never counts Ada di Regist while the card is Ada di Pasien or
  // Rusak/Hilang, and a closed old loan never counts Ada di Pasien again.
  const newestFisikInRange = new Map<string, ParkingCardAuditEntry>();
  for (const e of [...entries].filter(inPeriod).sort((a, b) => auditSortKey(b).localeCompare(auditSortKey(a)))) {
    if (e.kind === 'fisik' && !newestFisikInRange.has(makeCardKey(e.vehicleType, e.cardNumber))) newestFisikInRange.set(makeCardKey(e.vehicleType, e.cardNumber), e);
  }
  const rowEntries = dedupePasienAuditRows(entries)
    .filter((e) => {
      const key = makeCardKey(e.vehicleType, e.cardNumber);
      const isDetermining = auditState.determiningMap.get(key)?.id === e.id;
      if (isDetermining) return true; // prior-period unreturned/rusak stays visible
      if (!inPeriod(e)) return false;
      return e.kind === 'pasien' || (e.kind === 'fisik' && newestFisikInRange.get(key)?.id === e.id);
    })
    // One Rusak/Hilang row per card: the determining row. A second rusak
    // row (fisik + pasien) for the same card is not repeated.
    .filter((e) => {
      const key = makeCardKey(e.vehicleType, e.cardNumber);
      if (auditState.categoryMap.get(key) !== 'rusakHilang') return true;
      if (e.statusFisik !== 'Rusak' && e.statusFisik !== 'Hilang') return true;
      return auditState.determiningMap.get(key)?.id === e.id;
    })
    .sort((a, b) =>
      `${parkingAuditDateOf(a)}|${a.vehicleType}|${a.cardNumber}|${a.kind}|${a.updatedAt || ''}`.localeCompare(
        `${parkingAuditDateOf(b)}|${b.vehicleType}|${b.cardNumber}|${b.kind}|${b.updatedAt || ''}`,
      ),
    );
  let rowIdx = 9;
  for (const e of rowEntries) {
    const p = e.kind === 'pasien' ? e : undefined;
    const cardKey = makeCardKey(e.vehicleType, e.cardNumber);
    const isDetermining = auditState.determiningMap.get(cardKey)?.id === e.id;
    const category = auditState.categoryMap.get(cardKey);
    const registAda = Boolean(isDetermining && category === 'regist');
    const pasienAda = Boolean(isDetermining && category === 'pasien');
    const loanDays = p ? calcLoanDays(p.tanggalPeminjaman) : 0;
    const isOverdue = Boolean(pasienAda && loanDays > 7);
    const tanggalAudit = fmtDdMmYyyy(parkingAuditDateOf(e));
    // Old pasien entries without Nama Petugas Kasir fall back to Benefit.
    const petugasNames = resolveAuditPetugas(e, benefitRecords);
    const petugas = p
      ? `Regist: ${petugasNames.regist || '-'} | Kasir: ${petugasNames.kasir || '-'}`
      : e.petugas || userName || '-';
    const row = ws.getRow(rowIdx);
    row.height = 18;
    const values = [
      rowIdx - 8,
      tanggalAudit,
      e.vehicleType,
      e.cardNumber,
      registAda ? 'Ada' : '-',
      pasienAda ? 'Ada' : '-',
      p?.noRm || '-',
      p?.namaPasien || '-',
      p?.ruang || '-',
      // KONDISI Rusak/Hilang appears only on the determining row, so the
      // count of Rusak/Hilang in this column equals the KPI.
      isDetermining && category === 'rusakHilang'
        ? e.statusFisik || '-'
        : e.statusFisik === 'Ada' || p
          ? 'Ada'
          : '-',
      petugas,
    ];
    const isAlt = (rowIdx - 8) % 2 === 0;
    values.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9, color: { argb: 'FF1E293B' } };
      cell.alignment = {
        horizontal: cIdx <= 6 || cIdx === 8 || cIdx === 9 ? 'center' : 'left',
        vertical: 'middle',
        wrapText: true,
      };
      if (isAlt) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
    });
    // Semantic tints: KONDISI FISIK (col J) and ADA DI PASIEN (col F)
    const kondisiCell = row.getCell(10);
    if (isDetermining && category === 'rusakHilang' && e.statusFisik === 'Rusak') {
      kondisiCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      kondisiCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF92400E' } };
    } else if (isDetermining && category === 'rusakHilang' && e.statusFisik === 'Hilang') {
      kondisiCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      kondisiCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF991B1B' } };
    }
    if (pasienAda) {
      const statusPasienCell = row.getCell(6);
      statusPasienCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isOverdue ? 'FFFEE2E2' : 'FFE0F2FE' },
      };
      statusPasienCell.font = {
        name: 'Calibri',
        size: 9,
        bold: true,
        color: { argb: isOverdue ? 'FF991B1B' : 'FF075985' },
      };
    }
    rowIdx += 1;
  }

  // 2. Footer Pengesahan & Paraf Tanpa Kotak (Sejajar Kolom A–K)
  // Sisakan 2 baris kosong setelah baris terakhir tabel (tanpa border, tanpa warna latar)
  for (let i = 0; i < 2; i += 1) {
    const blankRow = ws.getRow(rowIdx++);
    blankRow.height = 16;
    for (let c = 1; c <= 11; c += 1) {
      const cell = blankRow.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Helper to style borderless plain-white signature label row
  const applySignatoryRow = (
    rNum: number,
    leadText: string,
    col1Text: string,
    col2Text: string,
    col3Text: string,
  ) => {
    const row = ws.getRow(rNum);
    row.height = 20;
    for (let c = 1; c <= 11; c += 1) {
      const cell = row.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
    ws.mergeCells(`B${rNum}:C${rNum}`);
    ws.mergeCells(`F${rNum}:G${rNum}`);
    ws.mergeCells(`J${rNum}:K${rNum}`);

    const lead = ws.getCell(`A${rNum}`);
    lead.value = leadText;
    lead.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    lead.alignment = { horizontal: 'left', vertical: 'middle' };

    const c1 = ws.getCell(`B${rNum}`);
    c1.value = col1Text;
    c1.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c1.alignment = { horizontal: 'center', vertical: 'middle' };

    const c2 = ws.getCell(`F${rNum}`);
    c2.value = col2Text;
    c2.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c2.alignment = { horizontal: 'center', vertical: 'middle' };

    const c3 = ws.getCell(`J${rNum}`);
    c3.value = col3Text;
    c3.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    c3.alignment = { horizontal: 'center', vertical: 'middle' };
  };

  // Baris Pertama (MEMBUAT)
  applySignatoryRow(rowIdx++, '', 'PARAF HK', 'PARAF REGIS', 'PARAF KASIR');

  // Sisakan 3 baris kosong dengan tinggi cukup untuk ruang tanda tangan/paraf
  for (let i = 0; i < 3; i += 1) {
    const sigSpace = ws.getRow(rowIdx++);
    sigSpace.height = 24;
    for (let c = 1; c <= 11; c += 1) {
      const cell = sigSpace.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Baris Kedua (MENGETAHUI)
  applySignatoryRow(rowIdx++, '', 'PARAF KANIT GA', 'PARAF KANIT REGIS', 'PARAF KANIT KASIR');

  // 3 baris kosong tambahan untuk ruang tanda tangan baris kedua
  for (let i = 0; i < 3; i += 1) {
    const sigSpace = ws.getRow(rowIdx++);
    sigSpace.height = 24;
    for (let c = 1; c <= 11; c += 1) {
      const cell = sigSpace.getCell(c);
      cell.fill = WHITE_FILL;
      cell.border = NO_BORDER;
    }
  }

  // Download .xlsx
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const todayStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Rekapitulasi-Audit-Kartu-Parkir-RWI-${todayStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
