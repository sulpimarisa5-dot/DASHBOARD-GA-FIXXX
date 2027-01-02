import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  FileSpreadsheet,
  RotateCcw,
  Trash2,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  DATA_MUTATED_EVENT,
  loadLocalCollection,
  loadLocalErpDb,
  saveLocalCollection,
  saveLocalErpDb,
} from '../../utils/localErpStore';
import {
  exportParkingCardAuditExcel,
  makeCardKey,
  MOBIL_RWI_LIST,
  MOTOR_RWI_LIST,
  registeredParkingCardKeys,
  resolveAuditPetugas,
  parkingAuditDateOf,
  resolveParkingCardAuditState,
  benefitReturnForEntry,
  type ParkingCardAuditEntry,
} from '../../utils/parkingCardAuditExcel';
import { MAYAPADA_LOGO_URL } from '../../utils/pdfBrandLogo';

interface ParkingCardAuditWorkspaceProps {
  userName: string;
}

const OVERDUE_DAYS_THRESHOLD = 7;

function getTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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

function parseRmAndName(raw: string): { noRm: string; namaPasien: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { noRm: '', namaPasien: '' };
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx >= 0) {
    return {
      noRm: trimmed.slice(0, slashIdx).trim(),
      namaPasien: trimmed.slice(slashIdx + 1).trim(),
    };
  }
  const dashIdx = trimmed.indexOf(' - ');
  if (dashIdx >= 0) {
    return {
      noRm: trimmed.slice(0, dashIdx).trim(),
      namaPasien: trimmed.slice(dashIdx + 3).trim(),
    };
  }
  if (/^\d+$/.test(trimmed)) {
    return { noRm: trimmed, namaPasien: '-' };
  }
  return { noRm: '-', namaPasien: trimmed };
}

function encodeCardOption(vehicleType: 'Mobil' | 'Motor', cardNumber: string): string {
  return `${vehicleType}|${cardNumber}`;
}

function decodeCardOption(raw: string): { vehicleType: 'Mobil' | 'Motor'; cardNumber: string } {
  const [vt, num] = raw.split('|');
  return {
    vehicleType: vt === 'Motor' ? 'Motor' : 'Mobil',
    cardNumber: num || 'RWI 1',
  };
}

function fmtDdMmYy(iso?: string): string {
  const clean = (iso || '').slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
  return clean || '-';
}

// Benefit Pasien (Riwayat Rawat Inap) exact fields: section='rwi',
// jenisKartu, jenisKendaraan, nomorKartu (1 kartu Mobil/Motor),
// nomorKartu2 (data lama Mobil kartu kedua), noRm, nama, noKamar/noRuangan, tanggal,
// petugas (Regist), namaPetugasKasir. Kartu Akses-only records have no
// parking card and must never match here.
function benefitParkingCards(r: any): Array<{ cardNumber: string; label: string }> {
  const hasParking =
    !r?.jenisKartu || r.jenisKartu === 'Kartu Parkir' || r.jenisKartu === 'Kartu Parkir dan Kartu Akses';
  if (!hasParking) return [];
  const primary = String(r.nomorKartu || r.nomorKartuMotor || r.nomorKartuGanjil || '').trim();
  const secondary = String(
    r.nomorKartu2 || (r.nomorKartu ? '' : r.nomorKartuGenap) || '',
  ).trim();
  const cards: Array<{ cardNumber: string; label: string }> = [];
  if (primary) cards.push({ cardNumber: primary, label: '' });
  if (secondary && secondary !== primary)
    cards.push({ cardNumber: secondary, label: '' });
  return cards;
}
function isBenefitRwiParking(r: any): boolean {
  return (
    r?.section === 'rwi' &&
    (r.jenisKendaraan === 'Mobil' || r.jenisKendaraan === 'Motor') &&
    benefitParkingCards(r).length > 0
  );
}

export function ParkingCardAuditWorkspace({ userName }: ParkingCardAuditWorkspaceProps) {
  const [mode, setMode] = useState<'total' | 'fisik' | 'pasien'>('total');
  const [entries, setEntries] = useState<ParkingCardAuditEntry[]>(() =>
    loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits'),
  );
  const [exporting, setExporting] = useState(false);
  const [exportFrom,setExportFrom]=useState(()=>getTodayIso().slice(0,8)+'01'); const [exportTo,setExportTo]=useState(getTodayIso());

  // Mode 1: Fisik Kartu 1-row input
  const [fisikType, setFisikType] = useState<'Mobil' | 'Motor'>('Mobil');
  const [fisikCard, setFisikCard] = useState('RWI 1');
  const [fisikStatus, setFisikStatus] = useState<'Ada' | 'Rusak' | 'Hilang'>('Ada');

  // Mode 2: Ada di Pasien 1-row input
  const [pasienCardOption, setPasienCardOption] = useState(encodeCardOption('Mobil', 'RWI 1'));
  const [pasienRmNama, setPasienRmNama] = useState('');
  const [pasienRuang, setPasienRuang] = useState('');
  const [pasienTanggal, setPasienTanggal] = useState(() => getTodayIso());
  const [pasienNoRm, setPasienNoRm] = useState('');
  const [pasienStatusFisik, setPasienStatusFisik] = useState<'Ada'|'Hilang'|'Rusak'>('Ada');
  const [pasienPetugasRegist, setPasienPetugasRegist] = useState('');
  const [pasienPetugasKasir, setPasienPetugasKasir] = useState('');
  // All Benefit records (RWI + Pulang): Pulang derives returned loans and
  // supplies the Nama Petugas Kasir fallback for old audit entries.
  const [benefitRecords, setBenefitRecords] = useState<any[]>(() =>
    loadLocalCollection<any>('benefitParkirForms'),
  );
  const [parkingCards, setParkingCards] = useState<any[]>(() => loadLocalErpDb().parkingCards || []);
  const benefitRwi = useMemo(
    () => benefitRecords.filter(isBenefitRwiParking),
    [benefitRecords],
  );
  // Total Kartu Terdaftar population: every registered unique card, all
  // statuses (Active/Inactive/Lost/...), not only Active.
  const registeredKeys = useMemo(
    () => registeredParkingCardKeys(parkingCards),
    [parkingCards],
  );
  const matchedBenefit = pasienNoRm.trim()
    ? benefitRwi
        .filter((r: any) => String(r.noRm || '').trim().toLowerCase() === pasienNoRm.trim().toLowerCase())
        .sort((a: any, b: any) => `${b.tanggal || ''}|${b.updatedAt || ''}|${b.id || ''}`.localeCompare(`${a.tanggal || ''}|${a.updatedAt || ''}|${a.id || ''}`))[0]
    : undefined;
  const matchedCards = matchedBenefit ? benefitParkingCards(matchedBenefit) : [];
  const matchedCardsLabel = matchedCards
    .map((c) => (c.label ? `${c.label}: ${c.cardNumber}` : c.cardNumber))
    .join(' | ');
  const activeRegistered = useMemo(() => {
    // Exclude every card currently in Benefit RWI (1 kartu Mobil/Motor + data lama).
    const used = new Set(
      benefitRwi.flatMap((r: any) =>
        benefitParkingCards(r).map((c) => makeCardKey(r.jenisKendaraan, c.cardNumber)),
      ),
    );
    return parkingCards
      .filter((c: any) => c.status === 'Active')
      .map((c: any) => {
        const jenis =
          (c.notes || '').match(/Jenis Kendaraan: ([^|]+)/)?.[1]?.trim() || c.departmentName;
        return { jenis, num: String(c.cardNumber || '').trim() };
      })
      .filter(
        (x: any) =>
          (x.jenis === 'Mobil' || x.jenis === 'Motor') && x.num && !used.has(makeCardKey(x.jenis, x.num)),
      );
  }, [benefitRwi, parkingCards]);
  const fisikOptions = activeRegistered.filter((x:any)=>x.jenis===fisikType).map((x:any)=>x.num);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Auto-sync live via Firestore onSnapshot / BroadcastChannel without
  // refresh. Benefit Pulang and Registrasi Kartu changes must also reload,
  // so a card returned via Benefit Pulang leaves Ada di Pasien at once.
  useEffect(() => {
    const reload = () => {
      setEntries(loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits'));
      setBenefitRecords(loadLocalCollection<any>('benefitParkirForms'));
      setParkingCards(loadLocalErpDb().parkingCards || []);
    };
    const syncEntries = () => reload();
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes('mhkn-ga')) reload();
    };
    window.addEventListener(DATA_MUTATED_EVENT, syncEntries);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(DATA_MUTATED_EVENT, syncEntries);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Prefill Nama Petugas Regist/Kasir from the matched Benefit RWI record.
  const matchedBenefitId = matchedBenefit?.id || (matchedBenefit ? `${matchedBenefit.noRm}|${matchedCardsLabel}` : '');
  useEffect(() => {
    if (!matchedBenefit) return;
    setPasienPetugasRegist(matchedBenefit.petugas || '');
    setPasienPetugasKasir(matchedBenefit.namaPetugasKasir || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchedBenefitId]);

  // Keep No. RWI (Ada di Regist) on a card that is actually in the dropdown
  // (Benefit RWI cards are excluded, so a stale default must not be saved).
  useEffect(() => {
    if (fisikOptions.length > 0 && !fisikOptions.includes(fisikCard)) {
      setFisikCard(fisikOptions[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fisikType, fisikOptions.join('|')]);

  // Current state per card, shared with the Excel export: one card is
  // exactly one of Ada di Regist / Ada di Pasien / Rusak-Hilang, returned
  // loans (manual or Benefit Pulang) are closed and never resurrect, a
  // card out in Benefit RWI is never Ada di Regist, and only registered
  // cards count so KPI never exceeds Total Kartu Terdaftar.
  // Tindakan/Registrasi Hilang counts in Rusak/Hilang until a newer audit.
  const syntheticLost = useMemo<ParkingCardAuditEntry[]>(() => {
    const sigs = loadLocalCollection<Record<string, string>>('parkingCardSignatures');
    const out: ParkingCardAuditEntry[] = [];
    const seen = new Set<string>();
    const sigTime = (sig: Record<string, string>) => {
      const ms = String(sig.id || '').match(/sig-(?:action-)?(\d{12,})/);
      return sig.tanggal || (ms ? new Date(Number(ms[1])).toISOString() : sig.tanggalSerahTerima || '');
    };
    for (const c of parkingCards) {
      if (c.status !== 'Lost') continue;
      const jenis = (c.notes || '').match(/Jenis Kendaraan: ([^|]+)/)?.[1]?.trim() || c.departmentName;
      if (jenis !== 'Mobil' && jenis !== 'Motor') continue;
      const key = makeCardKey(jenis, c.cardNumber);
      if (seen.has(key)) continue;
      seen.add(key);
      // Latest registration event decides: if it is Penambahan/Aktif, the
      // Lost status came from an audit entry, which determines the card
      // itself (no synthetic row with an old kehilangan date overriding a
      // newer Ada di Pasien audit). Only a latest Hilang event synthesizes.
      const cardSigs = sigs
        .filter((sig) => sig.kind === 'parking' && sig.cardNumber === c.cardNumber && sig.jenisKendaraan === jenis)
        .sort((a, b) => `${sigTime(a)}|${a.id || ''}`.localeCompare(`${sigTime(b)}|${b.id || ''}`));
      const latestSig = cardSigs[cardSigs.length - 1];
      const latestIsLost = latestSig && (latestSig.mode === 'kehilangan' || (latestSig.mode === 'tindakan' && latestSig.action === 'lost'));
      if (latestSig && !latestIsLost) continue;
      const tanggal = String((latestIsLost ? sigTime(latestSig) : '') || (c.notes || '').match(/Tanggal Serah Terima: ([^|]+)/)?.[1]?.trim() || c.registrationDate || '').slice(0, 10);
      out.push({
        id: `synthetic-lost-${key}`, kind: 'fisik', vehicleType: jenis, cardNumber: c.cardNumber,
        statusFisik: 'Hilang', tanggalAudit: tanggal || getTodayIso(),
        petugas: latestSig?.namaPetugasGA || 'Tindakan Kartu', updatedAt: latestIsLost ? sigTime(latestSig) : tanggal,
        keterangan: latestSig?.catatan || 'Registrasi kartu Hilang',
      });
    }
    return out;
  }, [parkingCards, entries]);
  const allEntries = useMemo(() => [...entries, ...syntheticLost], [entries, syntheticLost]);
  const auditState = useMemo(
    () =>
      resolveParkingCardAuditState(allEntries, {
        benefitRecords,
        registeredCardKeys: registeredKeys,
      }),
    [allEntries, benefitRecords, registeredKeys],
  );
  const { registMap, pasienMap, rusakHilangMap, categoryMap, benefitLoanKeys, activeLoans } =
    auditState;
  const periodState = useMemo(() => {
    const periodEntries = allEntries.filter((e) => { const d = parkingAuditDateOf(e); return d && (!exportTo || d <= exportTo); }); // prior unreturned/rusak/hilang stays visible in the period
    const periodBenefit = benefitRecords.filter((r:any)=>!exportTo || String(r.tanggal||'').slice(0,10)<=exportTo).map((r:any)=> r.section==='pulang' && exportTo && String(r.tanggalPenerimaanKembali||r.tanggalKembali||'').slice(0,10)>exportTo ? {...r,section:'rwi'} : r);
    return resolveParkingCardAuditState(periodEntries, { benefitRecords: periodBenefit, registeredCardKeys: registeredKeys, asOf: exportTo });
  }, [allEntries, benefitRecords, registeredKeys, exportFrom, exportTo]);
  const fisikKpi = {
    total: registeredKeys.size,
    ada: periodState.registMap.size,
    rusakHilang: periodState.rusakHilangMap.size,
  };

  const showNotice = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2800);
  };

  const setRegistrationStatus = (vehicleType: 'Mobil' | 'Motor', cardNumber: string, status: string) => {
    const db = loadLocalErpDb();
    let changed = false;
    db.parkingCards = (db.parkingCards || []).map((c: any) => {
      const jenis = (c.notes || '').match(/Jenis Kendaraan: ([^|]+)/)?.[1]?.trim() || c.departmentName;
      if (jenis === vehicleType && c.cardNumber === cardNumber && c.status !== status) { changed = true; return { ...c, status }; }
      return c;
    });
    if (changed) { saveLocalErpDb(db, 'parking-card-audit-status'); setParkingCards(db.parkingCards); }
  };
  const setRegistrationLost = (vehicleType: 'Mobil' | 'Motor', cardNumber: string) => setRegistrationStatus(vehicleType, cardNumber, 'Lost');
  const handleSaveFisik = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fisikCardOptions.includes(fisikCard)) {
      // A Rusak/Hilang registered card (not out in Benefit RWI) may still be
      // audited Ada via its tile; that Ada audit is what clears Rusak/Hilang.
      const key = makeCardKey(fisikType, fisikCard);
      const inBenefit = benefitRwi.some((r: any) => r.jenisKendaraan === fisikType && benefitParkingCards(r).some((c) => makeCardKey(fisikType, c.cardNumber) === key));
      if (!registeredKeys.has(key) || inBenefit) {
        showNotice('No. RWI tidak ada di daftar Ada di Regist (mungkin sedang di Benefit RWI), pilih nomor lain.');
        return;
      }
    }
    const record: ParkingCardAuditEntry = {
      id: `pca-f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'fisik',
      vehicleType: fisikType,
      cardNumber: fisikCard,
      statusFisik: fisikStatus,
      tanggalAudit: getTodayIso(),
      petugas: userName || 'GA Operations',
      updatedAt: new Date().toISOString(),
    };
    // Keep fisik history: older audits of this card must stay exportable
    // for their own date range. Current state uses the newest entry per card.
    const fresh = loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits');
    const next = [record, ...(fresh.length ? fresh : entries)];
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    if (fisikStatus === 'Hilang') setRegistrationLost(fisikType, fisikCard); else if (fisikStatus === 'Ada') setRegistrationStatus(fisikType, fisikCard, 'Active');
    showNotice(`Status ${fisikType} ${fisikCard} disimpan: ${fisikStatus}`);
  };

  const handleSavePasien = (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedBenefit) {
      showNotice('No. RM tidak ditemukan di Riwayat Benefit RWI dengan Kartu Parkir, tidak bisa disimpan.');
      return;
    }
    if (matchedCards.length === 0) {
      showNotice('Nomor Kartu Benefit RWI kosong, tidak bisa disimpan.');
      return;
    }
    if (!pasienPetugasRegist.trim() || !pasienPetugasKasir.trim()) {
      showNotice('Nama Petugas Regist dan Nama Petugas Kasir wajib terisi.');
      return;
    }
    const vehicleType = matchedBenefit.jenisKendaraan as 'Mobil' | 'Motor';
    // Dedupe: a card already recorded (not returned) for this No. RM is not saved again.
    const fresh = loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits');
    const base = fresh.length > 0 ? fresh : entries;
    const freshBenefit = loadLocalCollection<any>('benefitParkirForms');
    const already = new Set(
      base
        .filter((x) => {
          if (x.kind !== 'pasien') return false;
          if (String(x.noRm || '').trim().toLowerCase() !== String(matchedBenefit.noRm || '').trim().toLowerCase()) return false;
          // A second loan for the same patient (new Tanggal Peminjaman, old
          // loan returned manually or via Benefit Pulang) is not a duplicate.
          const sameLoan = (x.tanggalPeminjaman || '').slice(0, 10) === String(matchedBenefit.tanggal || pasienTanggal).slice(0, 10);
          const closed = x.returned === 'true' || Boolean(benefitReturnForEntry(x, freshBenefit));
          // Same loan + same status = double. A changed status (e.g. Rusak
          // then Ada) is a new audit that supersedes, not a double.
          if (sameLoan && (x.statusFisik || 'Ada') !== pasienStatusFisik && !closed) return false;
          return sameLoan || !closed;
        })
        .map((x) => makeCardKey(x.vehicleType, x.cardNumber)),
    );
    const toSave = matchedCards.filter(
      (c) => !already.has(makeCardKey(vehicleType, c.cardNumber)),
    );
    if (toSave.length === 0) {
      showNotice('Kartu pasien ini sudah tercatat di Ada di Pasien, tidak disimpan dobel.');
      return;
    }
    // One entry per card; new Mobil records have a single nomorKartu.
    const records: ParkingCardAuditEntry[] = toSave.map((c, i) => ({
      id: `pca-p-${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'pasien',
      vehicleType,
      cardNumber: c.cardNumber,
      noRm: matchedBenefit.noRm,
      namaPasien: matchedBenefit.nama,
      ruang: matchedBenefit.noRuangan || matchedBenefit.noKamar || '',
      tanggalPeminjaman: matchedBenefit.tanggal || pasienTanggal,
      tanggalAudit: getTodayIso(),
      returned: 'false',
      petugas: pasienPetugasRegist.trim(),
      namaPetugasRegist: pasienPetugasRegist.trim(),
      namaPetugasKasir: pasienPetugasKasir.trim(),
      petugasKasir: pasienPetugasKasir.trim(),
      statusFisik: pasienStatusFisik,
      updatedAt: new Date().toISOString(),
    }));
    // A new loan of a card closes any older still-open loan of the same
    // card held by another patient, so the old loan can never resurrect
    // when this loan is later returned.
    const newLoanDate = matchedBenefit.tanggal || pasienTanggal;
    const savedKeys = new Set(records.map((r) => makeCardKey(r.vehicleType, r.cardNumber)));
    const closedBase = base.map((x) =>
      x.kind === 'pasien' &&
      x.returned !== 'true' &&
      savedKeys.has(makeCardKey(x.vehicleType, x.cardNumber)) &&
      String(x.noRm || '').trim().toLowerCase() !==
        String(matchedBenefit.noRm || '').trim().toLowerCase() &&
      (!(x.tanggalPeminjaman || '').slice(0, 10) ||
        (x.tanggalPeminjaman || '').slice(0, 10) <= newLoanDate)
        ? {
            ...x,
            returned: 'true',
            tanggalKembali: x.tanggalKembali || newLoanDate,
            updatedAt: new Date().toISOString(),
          }
        : x,
    );
    const next = [...records, ...closedBase];
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    if (pasienStatusFisik === 'Hilang') records.forEach((r) => setRegistrationLost(r.vehicleType, r.cardNumber)); else if (pasienStatusFisik === 'Ada') records.forEach((r) => setRegistrationStatus(r.vehicleType, r.cardNumber, 'Active'));
    // Clear the whole form after Simpan.
    setPasienNoRm('');
    setPasienRmNama('');
    setPasienRuang('');
    setPasienTanggal(getTodayIso());
    setPasienStatusFisik('Ada');
    setPasienPetugasRegist('');
    setPasienPetugasKasir('');
    setPasienCardOption(encodeCardOption('Mobil', 'RWI 1'));
    showNotice(
      `Kartu ${vehicleType} ${records.map((r) => r.cardNumber).join(' & ')} dicatat di pasien.`,
    );
  };

  const handleReturnLoan = (id: string) => {
    // Returning a card closes every still-open loan of that card (duplicate
    // entries and older loans of another patient alike), so no old loan
    // resurrects as Ada di Pasien afterwards. Benefit Pulang records close
    // loans the same way via resolveParkingCardAuditState.
    const fresh = loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits');
    const baseEntries = fresh.length ? fresh : entries;
    const target = baseEntries.find((x) => x.id === id) || entries.find((x) => x.id === id);
    const targetKey = target ? makeCardKey(target.vehicleType, target.cardNumber) : '';
    const next = baseEntries.map((x) =>
      x.kind === 'pasien' &&
      x.returned !== 'true' &&
      makeCardKey(x.vehicleType, x.cardNumber) === targetKey
        ? {
            ...x,
            returned: 'true',
            tanggalKembali: getTodayIso(),
            updatedAt: new Date().toISOString(),
          }
        : x,
    );
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    showNotice('Kartu ditandai sudah dikembalikan.');
  };

  const handleDeleteLoan = (id: string) => {
    const fresh = loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits');
    const next = (fresh.length ? fresh : entries).filter((x) => x.id !== id);
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
  };

  const adaDiRegist = periodState.registMap.size;
  const adaDiPasien = periodState.pasienMap.size;
  const totalAudit = adaDiRegist + adaDiPasien;

  const handleSaveHasilAudit = (hasil: 'Sesuai' | 'Tidak Sesuai') => {
    const record: ParkingCardAuditEntry = {
      id: `pca-h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'hasil',
      vehicleType: 'Mobil',
      cardNumber: 'RWI 1',
      hasilAudit: hasil,
      totalAudit: String(totalAudit),
      adaDiRegist: String(adaDiRegist),
      adaDiPasien: String(adaDiPasien),
      tanggalAudit: getTodayIso(),
      petugas: userName || 'GA Operations',
      updatedAt: new Date().toISOString(),
    };
    const fresh = loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits');
    const next = [record, ...(fresh.length ? fresh : entries)];
    setEntries(next);
    saveLocalCollection('parkingCardAudits', next);
    showNotice(`Hasil audit disimpan: ${hasil} (Total ${totalAudit} = Regist ${adaDiRegist} + Pasien ${adaDiPasien}).`);
  };

  const exportRangeReversed = Boolean(exportFrom && exportTo && exportFrom > exportTo);
  const handleExportExcel = async () => {
    if (exportRangeReversed) {
      showNotice('Rentang tanggal audit terbalik: tanggal awal tidak boleh setelah tanggal akhir.');
      return;
    }
    setExporting(true);
    try {
      // Fresh registry + Benefit at export time. Total Kartu Terdaftar =
      // all registered unique cards (every status, not only Active), and
      // the KPI is restricted to those cards so it never exceeds the total.
      const freshRegisteredKeys = registeredParkingCardKeys(loadLocalErpDb().parkingCards || []);
      const freshBenefitRecords = loadLocalCollection<any>('benefitParkirForms');
      const freshEntries = loadLocalCollection<ParkingCardAuditEntry>('parkingCardAudits');
      await exportParkingCardAuditExcel({
        entries: [...(freshEntries.length > 0 ? freshEntries : entries), ...syntheticLost],
        userName,
        from: exportFrom,
        to: exportTo,
        totalRegistered: freshRegisteredKeys.size,
        registeredCardKeys: freshRegisteredKeys,
        benefitRecords: freshBenefitRecords,
      });
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Export Excel gagal.');
    } finally {
      setExporting(false);
    }
  };
  // Same date filter (dd/mm/yy) wherever an Export Excel button appears.
  const renderExportControls = () => (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Filter tanggal export (dd/mm/yy)</span>
      <MayapadaDatePicker value={exportFrom} onChange={setExportFrom} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
      <span className="text-xs">-</span>
      <MayapadaDatePicker value={exportTo} onChange={setExportTo} className="w-[118px] px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" />
      <span className={`text-[11px] font-semibold ${exportRangeReversed ? 'text-rose-600' : 'text-slate-500 dark:text-slate-400'}`}>
        {exportRangeReversed
          ? 'Rentang tanggal terbalik'
          : `${fmtDdMmYy(exportFrom)} - ${fmtDdMmYy(exportTo)}`}
      </span>
      <button type="button" disabled={exporting || exportRangeReversed} onClick={handleExportExcel} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold cursor-pointer disabled:opacity-60">
        <FileSpreadsheet className="w-4 h-4 text-[#00A859]" />
        {exporting ? 'Menyiapkan...' : 'Export Excel'}
      </button>
    </div>
  );

  const fisikCardOptions = fisikOptions;

  const renderCardTile = (vehicleType: 'Mobil' | 'Motor', num: string) => {
    const key = makeCardKey(vehicleType, num);
    // Tile shows the card's one current category: a card Ada di Pasien or
    // Rusak/Hilang is never shown Ada di Regist from an older fisik audit.
    const category = periodState.categoryMap.get(key);
    const determining = periodState.determiningMap.get(key);
    const rusakHilangStatus =
      category === 'rusakHilang' ? determining?.statusFisik : null;
    const isSelected = fisikType === vehicleType && fisikCard === num;

    let styleCls =
      'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300';
    let subLabel = '-';

    if (rusakHilangStatus === 'Rusak') {
      styleCls =
        'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200';
      subLabel = 'Rusak';
    } else if (rusakHilangStatus === 'Hilang') {
      styleCls =
        'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200';
      subLabel = 'Hilang';
    } else if (category === 'regist') {
      styleCls =
        'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200';
      subLabel = 'Ada';
    } else if (category === 'pasien' || periodState.benefitLoanKeys.has(key)) {
      styleCls =
        'bg-sky-50 dark:bg-sky-950/50 border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-200';
      subLabel = 'Pasien';
    }

    return (
      <button
        key={key}
        type="button"
        onClick={() => {
          setFisikType(vehicleType);
          setFisikCard(num);
          setFisikStatus(
            determining?.kind === 'fisik' ? determining.statusFisik || 'Ada' : 'Ada',
          );
        }}
        className={`rounded-lg border px-1.5 py-1.5 text-center transition-all cursor-pointer hover:brightness-95 ${styleCls} ${
          isSelected ? 'ring-2 ring-[#0A366C] dark:ring-sky-400 scale-[1.03]' : ''
        }`}
      >
        <div className="text-[11px] font-bold leading-tight whitespace-nowrap">{num}</div>
        <div className="text-[9px] font-semibold opacity-80 leading-tight mt-0.5">{subLabel}</div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Biru Navy (#0A366C) + Garis Hijau (#00A859) + Toggle Tab di Atas */}
      <div className="rounded-2xl overflow-hidden shadow-md border border-[#0A366C]/20">
        <div className="bg-[#0A366C] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="bg-white rounded-xl px-2.5 py-1.5 shadow-sm shrink-0">
              <img
                src={MAYAPADA_LOGO_URL}
                alt="Mayapada Hospital Kuningan"
                className="h-8 sm:h-9 w-auto object-contain"
              />
            </div>
            <div>
              <div className="text-[10px] font-bold tracking-[0.06em] uppercase text-white/80">
                Mayapada Hospital Kuningan
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-white tracking-tight leading-tight">
                Audit Kartu Parkir — Unit GA
              </h1>
              
            </div>
          </div>

        </div>
        <div className="h-1.5 bg-[#00A859]" />
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {/* 3 Kartu: TOTAL = ADA DI REGIST + ADA DI PASIEN (klik untuk membuka bagiannya) */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => setMode('total')}
          className={`rounded-2xl bg-white dark:bg-[#0B1528] border shadow-sm px-3 sm:px-4 py-3.5 flex items-center gap-2.5 sm:gap-3 text-left cursor-pointer transition-all hover:brightness-[0.98] ${mode === 'total' ? 'border-[#0A366C] ring-2 ring-[#0A366C]/30 dark:border-sky-400 dark:ring-sky-400/30' : 'border-slate-200 dark:border-slate-800'}`}
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0A366C] dark:text-sky-400 flex items-center justify-center shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Total</div>
            <div className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums leading-tight">{totalAudit}</div>
            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              {'Regist + Pasien'}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMode('fisik')}
          className={`rounded-2xl bg-white dark:bg-[#0B1528] border shadow-sm px-3 sm:px-4 py-3.5 flex items-center gap-2.5 sm:gap-3 text-left cursor-pointer transition-all hover:brightness-[0.98] ${mode === 'fisik' ? 'border-[#00A859] ring-2 ring-[#00A859]/30' : 'border-slate-200 dark:border-slate-800'}`}
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-[#00A859] dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Ada di Regist</div>
            <div className="text-xl sm:text-2xl font-extrabold text-[#00A859] dark:text-emerald-400 tabular-nums leading-tight">{adaDiRegist}</div>
            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">Fisik Kartu</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMode('pasien')}
          className={`rounded-2xl bg-white dark:bg-[#0B1528] border shadow-sm px-3 sm:px-4 py-3.5 flex items-center gap-2.5 sm:gap-3 text-left cursor-pointer transition-all hover:brightness-[0.98] ${mode === 'pasien' ? 'border-[#00A859] ring-2 ring-[#00A859]/30' : 'border-slate-200 dark:border-slate-800'}`}
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0A366C] dark:text-sky-400 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Ada di Pasien</div>
            <div className="text-xl sm:text-2xl font-extrabold text-[#0A366C] dark:text-sky-400 tabular-nums leading-tight">{adaDiPasien}</div>
            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">Kartu di pasien</div>
          </div>
        </button>
      </div>

      {mode === 'total' ? (
        <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">Hasil Audit Kartu Parkir</h2>
            {renderExportControls()}
          </div>
          <div>
            <h3 className="text-xs font-extrabold mb-2">Ada di Regist ({adaDiRegist})</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800"><table className="w-full text-left text-xs"><thead className="bg-[#0A366C] text-white"><tr>{['Jenis Kendaraan','No. RWI','Status Fisik','Tanggal Audit','Petugas'].map(h=><th key={h} className="px-3 py-2.5 font-semibold whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{[...periodState.registMap.values()].length===0 ? <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Belum ada data audit Ada di Regist.</td></tr> : [...periodState.registMap.values()].map(e=><tr key={e.id}><td className="px-3 py-2.5">{e.vehicleType}</td><td className="px-3 py-2.5 font-semibold">{e.cardNumber}</td><td className="px-3 py-2.5">{e.statusFisik}</td><td className="px-3 py-2.5">{fmtDdMmYy(e.tanggalAudit)}</td><td className="px-3 py-2.5">{e.petugas||'-'}</td></tr>)}</tbody></table></div>
          </div>
          <div>
            <h3 className="text-xs font-extrabold mb-2">Ada di Pasien ({adaDiPasien})</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800"><table className="w-full text-left text-xs"><thead className="bg-[#0A366C] text-white"><tr>{['No. RM','Nama Pasien','Jenis Kendaraan','No. RWI','Ruang','Tanggal Peminjaman','Status Fisik','Petugas'].map(h=><th key={h} className="px-3 py-2.5 font-semibold whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{[...periodState.pasienMap.values()].length===0 ? <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">Belum ada data audit Ada di Pasien.</td></tr> : [...periodState.pasienMap.values()].map(e=><tr key={e.id}><td className="px-3 py-2.5">{e.noRm||'-'}</td><td className="px-3 py-2.5">{e.namaPasien||'-'}</td><td className="px-3 py-2.5">{e.vehicleType}</td><td className="px-3 py-2.5 font-semibold">{e.cardNumber}</td><td className="px-3 py-2.5">{e.ruang||'-'}</td><td className="px-3 py-2.5">{fmtDdMmYy(e.tanggalPeminjaman)}</td><td className="px-3 py-2.5">{e.statusFisik||'Ada'}</td><td className="px-3 py-2.5">{(()=>{const n=resolveAuditPetugas(e,benefitRecords);return `Regist: ${n.regist||'-'} | Kasir: ${n.kasir||'-'}`;})()}</td></tr>)}</tbody></table></div>
          </div>
          <div>
            <h3 className="text-xs font-extrabold mb-2 text-rose-600 dark:text-rose-400">Kartu Rusak / Hilang ({periodState.rusakHilangMap.size})</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800"><table className="w-full text-left text-xs"><thead className="bg-[#0A366C] text-white"><tr>{['Jenis Kendaraan','No. RWI','Kondisi Fisik','Tanggal Audit','Petugas'].map(h=><th key={h} className="px-3 py-2.5 font-semibold whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{[...periodState.rusakHilangMap.values()].length===0 ? <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Belum ada kartu rusak/hilang pada periode ini.</td></tr> : [...periodState.rusakHilangMap.values()].map(e=><tr key={e.id}><td className="px-3 py-2.5">{e.vehicleType}</td><td className="px-3 py-2.5 font-semibold">{e.cardNumber}</td><td className="px-3 py-2.5">{e.statusFisik||'-'}</td><td className="px-3 py-2.5">{fmtDdMmYy(e.tanggalAudit)}</td><td className="px-3 py-2.5">{e.petugas||'-'}</td></tr>)}</tbody></table></div>
          </div>
        </div>
      ) : mode === 'fisik' ? (
        <div className="space-y-4">
          {/* 1 Baris Input (Jenis, No. RWI, Ada/Rusak/Hilang, Simpan) */}
          <form
            onSubmit={handleSaveFisik}
            className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Jenis
                </label>
                <select
                  value={fisikType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'Mobil' | 'Motor';
                    setFisikType(nextType);
                    setFisikCard(
                      activeRegistered.find((x: any) => x.jenis === nextType)?.num || 'RWI 1',
                    );
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="Mobil">Mobil</option>
                  <option value="Motor">Motor</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  No. RWI
                </label>
                <select
                  value={fisikCard}
                  onChange={(e) => setFisikCard(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {fisikCardOptions.map((num) => (
                    <option key={num} value={num}>
                      {num}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Status Fisik
                </label>
                <select
                  value={fisikStatus}
                  onChange={(e) => setFisikStatus(e.target.value as 'Ada' | 'Rusak' | 'Hilang')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="Ada">Ada</option>
                  <option value="Rusak">Rusak</option>
                  <option value="Hilang">Hilang</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-[#0A366C] hover:bg-[#082B56] text-white text-xs font-bold cursor-pointer"
                >
                  Simpan
                </button>
              </div>
            </div>
          </form>

          {/* Grid Nomor RWI (Mobil 1-85 & Motor 1-30) + Tombol Export Excel */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Ada di Regist
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Rusak
                </span>
                <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> Hilang
                </span>
                <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" /> Di Pasien
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-300 dark:bg-slate-600" /> Belum Diaudit
                </span>
              </div>
              {renderExportControls()}
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0A366C] dark:text-sky-300">
                Mobil (RWI 1–85)
              </h2>
              <div className="grid grid-cols-5 sm:grid-cols-10 md:grid-cols-12 xl:grid-cols-[repeat(17,minmax(0,1fr))] gap-1.5">
                {MOBIL_RWI_LIST.map((num) => renderCardTile('Mobil', num))}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0A366C] dark:text-sky-300">
                Motor (RWI 1–30)
              </h2>
              <div className="grid grid-cols-5 sm:grid-cols-10 md:grid-cols-12 xl:grid-cols-[repeat(15,minmax(0,1fr))] gap-1.5">
                {MOTOR_RWI_LIST.map((num) => renderCardTile('Motor', num))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 1 Baris Input (No. RWI, No. RM / Nama Pasien, Ruang, Tanggal Peminjaman, Simpan) */}
          <form
            onSubmit={handleSavePasien}
            className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              {[['No. RM',pasienNoRm],['Nama Pasien',matchedBenefit?.nama||''],['Jenis Kendaraan',matchedBenefit?.jenisKendaraan||''],['No. RWI',matchedCardsLabel],['Ruang',matchedBenefit?.noRuangan||matchedBenefit?.noKamar||''],['Tanggal Peminjaman',matchedBenefit?.tanggal?fmtDdMmYy(matchedBenefit.tanggal):'']].map(([label,val],i)=>(
              <div key={label} className="sm:col-span-2"><label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">{label}</label><input type="text" required readOnly={i>0} value={val} onChange={i===0?(e)=>setPasienNoRm(e.target.value):undefined} placeholder={i===0?'Input No. RM pasien':''} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>))}
              <div className="sm:col-span-2"><label className="block text-[11px] font-semibold mb-1">Status Fisik</label><select required value={pasienStatusFisik} onChange={(e)=>setPasienStatusFisik(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option>Ada</option><option>Hilang</option><option>Rusak</option></select></div>
              <div className="sm:col-span-2"><label className="block text-[11px] font-semibold mb-1">Nama Petugas Regist</label><input required value={pasienPetugasRegist} onChange={(e)=>setPasienPetugasRegist(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div className="sm:col-span-2"><label className="block text-[11px] font-semibold mb-1">Nama Petugas Kasir</label><input required value={pasienPetugasKasir} onChange={(e)=>setPasienPetugasKasir(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
              <div className="sm:col-span-2"><button type="submit" className="w-full py-2 rounded-lg bg-[#0A366C] hover:bg-[#082B56] text-white text-xs font-bold cursor-pointer">Simpan</button></div>
            </div>
          </form>

          {/* Tabel Ringkas + Tombol Export Excel */}
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-sm p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Daftar Kartu Parkir Berada di Pasien ({periodState.activeLoans.length})
              </h2>
              {renderExportControls()}
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-[#0A366C] text-white">
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">No. RWI</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">No. RM</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Nama Pasien</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Ruang</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Lama</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Status</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Petugas Regist / Kasir</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {periodState.activeLoans.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        Belum ada kartu parkir yang tercatat berada di pasien.
                      </td>
                    </tr>
                  ) : (
                    periodState.activeLoans.map((loan) => {
                      const days = calcLoanDays(loan.tanggalPeminjaman);
                      const isOverdue =
                        loan.statusFisik !== 'Rusak' &&
                        loan.statusFisik !== 'Hilang' &&
                        days > OVERDUE_DAYS_THRESHOLD;
                      return (
                        <tr
                          key={loan.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {loan.vehicleType} · {loan.cardNumber}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {loan.noRm || '-'}
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-slate-100">
                            {loan.namaPasien || '-'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {loan.ruang || '-'}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
                            {days} Hari
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                isOverdue
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                              }`}
                            >
                              {loan.statusFisik === 'Rusak' || loan.statusFisik === 'Hilang'
                                ? loan.statusFisik
                                : isOverdue
                                  ? 'Overdue'
                                  : 'Aktif'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">{(() => { const n = resolveAuditPetugas(loan, benefitRecords); return `Regist: ${n.regist || '-'} | Kasir: ${n.kasir || '-'}`; })()}</td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleReturnLoan(loan.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Kembali</span>
                              </button>
                              <button
                                type="button"
                                aria-label="Hapus"
                                onClick={() => handleDeleteLoan(loan.id)}
                                className="inline-flex items-center justify-center p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
