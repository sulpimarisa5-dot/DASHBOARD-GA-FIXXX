import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import { ArrowLeftRight, HeartHandshake } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadLocalCollection, loadLocalErpDb, saveLocalCollection } from '../../../utils/localErpStore';
import { useRemoteRefresh } from '../../../utils/useRemoteRefresh';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import {
  normalizePlateInput,
  validateEvenPlate,
  validateOddPlate,
} from '../../../utils/plateValidation';

const inputCls = 'w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatDateDdMmYyyy = (iso?: string) => {
  if (!iso) return '-';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const formatRupiahDigits = (raw?: string) => {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('id-ID');
};

const formatDeposit = (raw?: string) => {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '-';
  return `Rp ${Number(digits).toLocaleString('id-ID')}`;
};

const formatNopolSummary = (r: Record<string, string>) => {
  if (r.jenisKendaraan === 'Mobil' || r.nopolGanjil || r.nopolGenap) {
    const parts = [
      r.nopolGanjil ? `Ganjil: ${r.nopolGanjil}` : '',
      r.nopolGenap ? `Genap: ${r.nopolGenap}` : '',
      r.nopol ? r.nopol : '',
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' | ') : '-';
  }
  return r.nopol || '-';
};

const formatNomorKartuSummary = (r: Record<string, string>) => {
  const hasParking =
    r.jenisKartu === 'Kartu Parkir' || r.jenisKartu === 'Kartu Parkir dan Kartu Akses';
  if (!hasParking) return '-';
  // Mobil mendapat 1 nomor kartu; data lama mungkin punya nomorKartu2.
  const parts = [...new Set([r.nomorKartu, r.nomorKartu2].filter(Boolean))];
  return parts.length > 0 ? parts.join(' | ') : '-';
};



const HISTORY_COLUMNS = [
  'Nomor Pendaftaran',
  'Nama Pasien',
  'Nomor RM',
  'Jenis Kartu',
  'Deposit',
  'Tanggal Penyerahan',
  'Jenis Kendaraan',
  'Nopol Kendaraan',
  'Nomor Kartu',
  'No. Kamar',
  'Keterangan',
  'Nama Petugas Regist',
  'Nama Petugas Kasir',
] as const;

// Cards whose determining audit is Rusak/Hilang are excluded from Benefit
// RWI until a newer Ada audit (fisik or pasien) clears them.
export function rusakHilangParkingKeys(audits: Array<Record<string, string>>): Set<string> {
  const byCard = new Map<string, Array<Record<string, string>>>();
  for (const e of audits || []) {
    if ((e.kind !== 'fisik' && e.kind !== 'pasien') || !e.cardNumber) continue;
    const key = `${e.vehicleType}|${String(e.cardNumber).trim()}`;
    byCard.set(key, [...(byCard.get(key) || []), e]);
  }
  const out = new Set<string>();
  for (const [key, list] of byCard) {
    const sorted = [...list].sort((a, b) => `${(b.tanggalAudit || b.updatedAt || '').slice(0, 10)}|${b.updatedAt || ''}|${b.id || ''}`.localeCompare(`${(a.tanggalAudit || a.updatedAt || '').slice(0, 10)}|${a.updatedAt || ''}|${a.id || ''}`));
    const determining = sorted[0];
    if (determining.statusFisik === 'Rusak' || determining.statusFisik === 'Hilang') out.add(key);
  }
  return out;
}

export function BenefitPasienModule({ section = 'rwi' }: { section?: 'rwi' | 'pulang' }) {
  const isRwi = section === 'rwi';
  const [noPendaftaran, setNoPendaftaran] = useState('');
  const [nama, setNama] = useState('');
  const [noRm, setNoRm] = useState('');
  const [jenisKartu, setJenisKartu] = useState('');
  const [noRuangan, setNoRuangan] = useState('');
  const [jenisKendaraan, setJenisKendaraan] = useState('');
  const [nopol, setNopol] = useState('');
  const [nopolGanjil, setNopolGanjil] = useState('');
  const [nopolGenap, setNopolGenap] = useState('');
  const [nomorKartu, setNomorKartu] = useState('');
  const [nomorKartu2, setNomorKartu2] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [petugas, setPetugas] = useState('');
  const [deposit, setDeposit] = useState('');
  const [realTimeDate, setRealTimeDate] = useState(todayIso);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [foundRecord, setFoundRecord] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [tglKembali, setTglKembali] = useState(todayIso());
  const [ketPulang, setKetPulang] = useState('');
  const [petugasKasir, setPetugasKasir] = useState('');
  const [searchNote, setSearchNote] = useState('');
  const [exportFrom, setExportFrom] = useState(todayIso());
  const [exportTo, setExportTo] = useState(todayIso());
  const [saved, setSaved] = useState<Array<Record<string, string>>>(() => loadLocalCollection('benefitParkirForms'));
  const [activeParkingCards, setActiveParkingCards] = useState<Array<Record<string,string>>>(() => (loadLocalErpDb().parkingCards||[]).filter((c:any)=>c.status==='Active') as any);
  const [parkingAudits, setParkingAudits] = useState<Array<Record<string,string>>>(() => loadLocalCollection('parkingCardAudits'));
  const submittingRef = useRef(false);

  // Keep real-time Tanggal Penyerahan always synced to today's date
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = todayIso();
      setRealTimeDate((prev) => (prev !== next ? next : prev));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Muat ulang riwayat/kartu aktif/audit saat mount dan saat ada perubahan
  // dari perangkat/tab lain (remote, storage antar-tab, fokus kembali),
  // tanpa menghapus form yang sedang diisi. extraSources: simpan lokal
  // dari modul lain di tab yang sama (audit kartu parkir, registrasi kartu).
  const reloadBenefitData = useCallback(() => {
    setSaved(loadLocalCollection('benefitParkirForms'));
    setActiveParkingCards((loadLocalErpDb().parkingCards||[]).filter((c:any)=>c.status==='Active') as any);
    setParkingAudits(loadLocalCollection('parkingCardAudits'));
  }, []);
  useEffect(() => {
    reloadBenefitData();
  }, [reloadBenefitData]);
  useRemoteRefresh(reloadBenefitData, {
    extraSources: ['benefitParkirForms', 'parkingCardAudits', 'parkingCards'],
  });

  const hasParkingCard =
    jenisKartu === 'Kartu Parkir' || jenisKartu === 'Kartu Parkir dan Kartu Akses';
  const hasAccessCard =
    jenisKartu === 'Kartu Akses' || jenisKartu === 'Kartu Parkir dan Kartu Akses';
  const isBothCards = jenisKartu === 'Kartu Parkir dan Kartu Akses';

  const resetForm = () => {
    setNoPendaftaran('');
    setNama('');
    setNoRm('');
    setJenisKartu('');
    setNoRuangan('');
    setJenisKendaraan('');
    setNopol('');
    setNopolGanjil('');
    setNopolGenap('');
    setNomorKartu('');
    setNomorKartu2('');
    setKeterangan('');
    setPetugas('');
    setPetugasKasir('');
    setDeposit(''); setKetPulang(''); setTglKembali(todayIso()); setShowNext(false);
    setRealTimeDate(todayIso());
  };

  const oddPlateError =
    isRwi && hasParkingCard && jenisKendaraan === 'Mobil'
      ? validateOddPlate(nopolGanjil)
      : null;
  const evenPlateError =
    isRwi && hasParkingCard && jenisKendaraan === 'Mobil'
      ? validateEvenPlate(nopolGenap)
      : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    try { submitInner(); } finally { submittingRef.current = false; }
  };
  const submitInner = () => {
    setError('');
    if (isRwi && saved.some((r)=>r.section==='rwi' && r.noPendaftaran===noPendaftaran.trim() && r.noRm===noRm.trim())) return setError('Data pasien sudah ada di Riwayat Rawat Inap, tidak bisa double input.');
    if (isRwi && hasParkingCard) { const chosen=[nomorKartu].filter(Boolean); const freshSaved=loadLocalCollection<Record<string,string>>('benefitParkirForms'); const used=new Set(freshSaved.filter((r)=>r.section==='rwi' && r.jenisKendaraan===jenisKendaraan).flatMap((r)=>[r.nomorKartu,r.nomorKartu2].filter(Boolean))); const active=new Set((loadLocalErpDb().parkingCards||[]).filter((c:any)=>c.status==='Active' && String(c.departmentName||c.notes||'').toLowerCase().includes(jenisKendaraan.toLowerCase())).map((c:any)=>String(c.cardNumber||'').trim())); const rusak=rusakHilangParkingKeys(loadLocalCollection<Record<string,string>>('parkingCardAudits')); if(chosen.some((c)=>used.has(c)||!active.has(c)||rusak.has(`${jenisKendaraan}|${c.trim()}`))) return setError('Nomor Kartu Parkir sudah terpakai, tidak aktif, atau Rusak/Hilang (belum ada audit Ada), pilih nomor lain.'); }
    if (!isRwi && !foundRecord) {
      return setError('Data pasien RWI tidak ditemukan.');
    }
    if (hasParkingCard && jenisKendaraan === 'Mobil') {
      const oddErr = validateOddPlate(nopolGanjil);
      const evenErr = validateEvenPlate(nopolGenap);
      if (oddErr || evenErr) {
        return;
      }
    }
    const cleanDeposit = deposit.replace(/\D/g, '');
    const tanggalPenyerahan = todayIso();
    const record: Record<string, string> = {
      id: `bp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      noPendaftaran: noPendaftaran.trim(),
      nama: nama.trim(),
      noRm: noRm.trim(),
      jenisKartu,
      deposit: cleanDeposit,
      tanggal: tanggalPenyerahan,
      jenisKendaraan: hasParkingCard ? jenisKendaraan : '',
      nopol: hasParkingCard && jenisKendaraan === 'Motor' ? nopol.trim().toUpperCase() : '',
      nopolGanjil:
        hasParkingCard && jenisKendaraan === 'Mobil' ? nopolGanjil.trim().toUpperCase() : '',
      nopolGenap:
        hasParkingCard && jenisKendaraan === 'Mobil' ? nopolGenap.trim().toUpperCase() : '',
      nomorKartu: hasParkingCard ? nomorKartu.trim() : '',
      nomorKartu2: '',
      noRuangan: noRuangan.trim(),
      noKamar: noRuangan.trim(),
      keterangan: keterangan.trim(),
      petugas: petugas.trim(),
      namaPetugasKasir: petugasKasir.trim(),
      section,
    };
    const freshSaved = loadLocalCollection<Record<string, string>>('benefitParkirForms');
    if (isRwi && freshSaved.some((r) => r.section === 'rwi' && ((record.noPendaftaran && r.noPendaftaran === record.noPendaftaran) || (record.noRm && r.noRm === record.noRm)))) {
      setSaved(freshSaved);
      return setError('Data pasien sudah ada di Riwayat Rawat Inap, tidak bisa double input.');
    }
    const next = [record, ...freshSaved];
    setSaved(next);
    saveLocalCollection('benefitParkirForms', next);
    resetForm();
    if (!isRwi) {
      setFoundRecord(false);
      setSearchQuery('');
      setSearchNote('');
    }
  };

  const doSearch = () => {
    const q = searchQuery.trim().toLowerCase();
    setSearchNote('');
    setError('');
    if (!q) {
      setFoundRecord(false);
      resetForm();
      setSearchNote('Masukkan Nomor Pendaftaran atau Nomor RM pasien terlebih dahulu.');
      return;
    }
    const found = saved.find(
      (r) =>
        r.section === 'rwi' &&
        ((r.noPendaftaran || '').trim().toLowerCase() === q ||
          (r.noRm || '').trim().toLowerCase() === q),
    );
    if (found) {
      setNoPendaftaran(found.noPendaftaran || '');
      setNama(found.nama || '');
      setNoRm(found.noRm || '');
      setJenisKartu(found.jenisKartu || '');
      setNoRuangan(found.noRuangan || found.noKamar || '');
      setJenisKendaraan(found.jenisKendaraan || '');
      setNopol(found.nopol || '');
      setNopolGanjil(found.nopolGanjil || '');
      setNopolGenap(found.nopolGenap || '');
      const hasParking =
        found.jenisKartu === 'Kartu Parkir' ||
        found.jenisKartu === 'Kartu Parkir dan Kartu Akses';
      setNomorKartu(hasParking ? found.nomorKartu || found.nomorKartu2 || '' : '');
      setNomorKartu2(
        hasParking && found.nomorKartu && found.nomorKartu2 && found.nomorKartu !== found.nomorKartu2 ? found.nomorKartu2 : '',
      );
      setKeterangan(found.keterangan || '');
      setPetugas(found.petugas || ''); setPetugasKasir(found.namaPetugasKasir || '');
      setDeposit((found.deposit || '').replace(/\D/g, ''));
      setRealTimeDate(found.tanggal || todayIso()); setKetPulang(''); setTglKembali(todayIso()); setShowNext(false);
      setFoundRecord(true);
    } else {
      setFoundRecord(false);
      resetForm();
      setSearchNote(
        'Data pasien RWI tidak ditemukan. Formulir tidak dapat diisi secara manual.',
      );
    }
  };

  const usedParkingCards = new Set(saved.filter((r)=>r.section==='rwi' && r.jenisKendaraan===jenisKendaraan).flatMap((r)=>[r.nomorKartu,r.nomorKartu2].filter(Boolean)));
  const parkingCardOptions = (vehicleType: string) => { const rusak=rusakHilangParkingKeys(parkingAudits); return [...new Set(activeParkingCards.filter((c:any)=>!vehicleType || String(c.departmentName||c.notes||'').toLowerCase().includes(vehicleType.toLowerCase())).map((c:any)=>String(c.cardNumber||'').trim()).filter((num:string)=>Boolean(num)&&!rusak.has(`${vehicleType}|${num}`)))].sort(); };
  const sectionRecords = saved.filter((r) => r.section === section);
  const historyColumns = isRwi ? [...HISTORY_COLUMNS] : [...HISTORY_COLUMNS, 'Status', 'Aksi'];
  const pulangRecords = (()=>{ const pulang=saved.filter((r)=>r.section==='pulang'); const keys=new Set(pulang.map((r)=>`${r.noPendaftaran}|${r.noRm}`)); const berjalan=saved.filter((r)=>r.section==='rwi' && !keys.has(`${r.noPendaftaran}|${r.noRm}`)); return [...berjalan, ...pulang]; })();
  const displayRecords = isRwi ? sectionRecords : pulangRecords;

  return (
    <div className="space-y-4">
      {!isRwi && (
        <section className="glass-raised rounded-2xl border border-white/90 dark:border-sky-400/20 p-5 sm:p-6 space-y-2">
          <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
            <div className="flex-1">
              <label className="block text-xs font-semibold mb-1">
                Search No Pendaftaran/No RM Pasien
              </label>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (foundRecord) {
                    setFoundRecord(false);
                    resetForm();
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    doSearch();
                  }
                }}
                placeholder="Ketik No. Pendaftaran atau No. RM pasien..."
                className={inputCls}
              />
            </div>
            <button
              type="button"
              onClick={doSearch}
              className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer shrink-0"
            >
              Search
            </button>
          </div>
          {searchNote && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {searchNote}
            </p>
          )}
        </section>
      )}

      {/* Tab Kartu 1: Formulir */}
      {(isRwi || foundRecord) && (
        <section className="glass-raised rounded-2xl border border-white/90 dark:border-sky-400/20 p-5 sm:p-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl glass-ocean-header flex items-center justify-center text-white shadow-sm shrink-0">
              <HeartHandshake className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
                {isRwi ? 'Formulir Benefit Pasien Rawat Inap' : 'Formulir Pasien Pulang'}
              </h2>
            </div>
          </div>

          <form className="mt-5 space-y-4" onSubmit={isRwi ? submit : (e) => { e.preventDefault(); setShowNext(true); }}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor Pendaftaran</label>
                <input disabled={!isRwi}
                  type="text"
                  required
                  value={noPendaftaran}
                  onChange={(e) => setNoPendaftaran(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nama Pasien</label>
                <input disabled={!isRwi}
                  type="text"
                  required
                  value={nama}
                  onChange={(e) => setNama(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor RM</label>
                <input disabled={!isRwi}
                  type="text"
                  required
                  inputMode="numeric"
                  value={noRm}
                  onChange={(e) => setNoRm(e.target.value.replace(/\D/g, ''))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Jenis Kartu</label>
                <select disabled={!isRwi}
                  required
                  value={jenisKartu}
                  onChange={(e) => {
                    const next = e.target.value;
                    setJenisKartu(next);
                    setDeposit(next === 'Kartu Parkir dan Kartu Akses' ? '100000' : next ? '50000' : '');
                    if (next === 'Kartu Akses') {
                      setJenisKendaraan('');
                      setNopol('');
                      setNopolGanjil('');
                      setNopolGenap('');
                      setNomorKartu('');
                      setNomorKartu2('');
                    }
                  }}
                  className={inputCls}
                >
                  <option value="">-- Pilih --</option>
                  <option>Kartu Parkir</option>
                  <option>Kartu Akses</option>
                  <option>Kartu Parkir dan Kartu Akses</option>
                </select>
              </div>
              {jenisKartu && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Tanggal Penyerahan</label>
                  <MayapadaDatePicker disabled={!isRwi} value={realTimeDate} className={`${inputCls} bg-slate-100 dark:bg-slate-800 cursor-not-allowed`} clearable={false} onChange={() => {}} />
                </div>
              )}
              {jenisKartu && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Deposit</label>
                  <div className="relative flex items-center">
                    <span className="absolute left-3 text-xs font-semibold text-slate-500 dark:text-slate-400 pointer-events-none">
                      Rp
                    </span>
                    <input disabled={!isRwi} readOnly
                      type="text"
                      required
                      inputMode="numeric"
                      value={formatRupiahDigits(deposit)}
                      onChange={(e) => setDeposit(e.target.value.replace(/\D/g, ''))}
                      placeholder="0"
                      className={`${inputCls} pl-9 tabular-nums bg-slate-100 dark:bg-slate-800 cursor-not-allowed`}
                    />
                  </div>
                </div>
              )}
            </div>

            {hasParkingCard && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/50 dark:bg-slate-900/40 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Jenis Kendaraan</label>
                    <select disabled={!isRwi}
                      required
                      value={jenisKendaraan}
                      onChange={(e) => {
                        setJenisKendaraan(e.target.value);
                        setNopol('');
                        setNopolGanjil('');
                        setNopolGenap('');
                        setNomorKartu('');
                        setNomorKartu2('');
                      }}
                      className={inputCls}
                    >
                      <option value="">-- Pilih --</option>
                      <option>Motor</option>
                      <option>Mobil</option>
                    </select>
                  </div>
                  {jenisKendaraan === 'Motor' && (
                    <>
                      <div>
                        <label className="block text-xs font-semibold mb-1">Nopol Kendaraan</label>
                        <input disabled={!isRwi}
                          type="text"
                          required
                          value={nopol}
                          onChange={(e) => setNopol(e.target.value.toUpperCase())}
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">Nomor Kartu</label>
                        <select disabled={!isRwi}
                          required
                          value={nomorKartu}
                          onChange={(e) => setNomorKartu(e.target.value)}
                          className={inputCls}
                        >
                          <option value="">-- Pilih --</option>{parkingCardOptions(jenisKendaraan).map((card)=>(<option key={card} value={card} disabled={usedParkingCards.has(card)}>{card}{usedParkingCards.has(card) ? " (Terlock)" : ""}</option>))}
                        </select>
                      </div>
                    </>
                  )}
                  {jenisKendaraan === 'Mobil' && (
                    <>
                      <div>
                        <label className="block text-xs font-semibold mb-1">
                          Nopol Ganjil Kendaraan
                        </label>
                        <input disabled={!isRwi}
                          type="text"
                          required
                          value={nopolGanjil}
                          onChange={(e) => setNopolGanjil(normalizePlateInput(e.target.value))}
                          placeholder="Contoh: B 1235 ABC"
                          className={`${inputCls} ${oddPlateError ? 'border-rose-500 dark:border-rose-500' : ''}`}
                        />
                        {oddPlateError && (
                          <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {oddPlateError}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">
                          Nopol Genap Kendaraan
                        </label>
                        <input disabled={!isRwi}
                          type="text"
                          required
                          value={nopolGenap}
                          onChange={(e) => setNopolGenap(normalizePlateInput(e.target.value))}
                          placeholder="Contoh: B 1234 ABC"
                          className={`${inputCls} ${evenPlateError ? 'border-rose-500 dark:border-rose-500' : ''}`}
                        />
                        {evenPlateError && (
                          <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {evenPlateError}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">
                          Nomor Kartu
                        </label>
                        <select disabled={!isRwi}
                          required
                          value={nomorKartu}
                          onChange={(e) => setNomorKartu(e.target.value)}
                          className={inputCls}
                        >
                          <option value="">-- Pilih --</option>{parkingCardOptions(jenisKendaraan).map((card)=>(<option key={card} value={card} disabled={usedParkingCards.has(card)}>{card}{usedParkingCards.has(card) ? " (Terlock)" : ""}</option>))}
                        </select>
                      </div>
                    </>
                  )}
                  {jenisKartu === 'Kartu Parkir dan Kartu Akses' && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">No. Kamar</label>
                    <select disabled={!isRwi} required value={noRuangan} onChange={(e) => setNoRuangan(e.target.value)} className={inputCls}><option value="">-- Pilih No. Kamar --</option><option value="5001">5001</option><option value="5002">5002</option><option value="5003">5003</option><option value="5005">5005</option><option value="5006">5006</option><option value="5007">5007</option><option value="5008">5008</option><option value="5009">5009</option><option value="5010">5010</option><option value="5011-1">5011-1</option><option value="5011-2">5011-2</option><option value="5011-3">5011-3</option><option value="5011-5">5011-5</option><option value="5011-6">5011-6</option><option value="5012-1">5012-1</option><option value="5012-2">5012-2</option><option value="5012-3">5012-3</option><option value="5012-5">5012-5</option><option value="5012-6">5012-6</option><option value="5015">5015</option><option value="5016">5016</option><option value="5017">5017</option><option value="5018">5018</option><option value="5019">5019</option><option value="5020">5020</option><option value="5021">5021</option><option value="7001">7001</option><option value="7002">7002</option><option value="7003">7003</option><option value="7005">7005</option><option value="7006-1">7006-1</option><option value="7006-2">7006-2</option><option value="7007">7007</option><option value="7008-1">7008-1</option><option value="7008-2">7008-2</option><option value="7009-1">7009-1</option><option value="7009-2">7009-2</option><option value="7009-3">7009-3</option><option value="7010-1">7010-1</option><option value="7010-2">7010-2</option><option value="7010-3">7010-3</option><option value="7011-1">7011-1</option><option value="7011-2">7011-2</option><option value="7011-3">7011-3</option><option value="7011-5">7011-5</option><option value="7011-6">7011-6</option><option value="7012-1">7012-1</option><option value="7012-2">7012-2</option><option value="7015-1">7015-1</option><option value="7015-2">7015-2</option><option value="7015-3">7015-3</option><option value="7015-5">7015-5</option><option value="7015-6">7015-6</option><option value="7016-1">7016-1</option><option value="7016-2">7016-2</option><option value="7016-3">7016-3</option><option value="7016-5">7016-5</option><option value="7016-6">7016-6</option><option value="7017">7017</option><option value="8001">8001</option><option value="8002">8002</option><option value="8003">8003</option><option value="8004">8004</option><option value="8005">8005</option><option value="8006">8006</option><option value="8007">8007</option><option value="8008">8008</option><option value="8009">8009</option><option value="8010">8010</option><option value="8011-1">8011-1</option><option value="8011-2">8011-2</option><option value="8012-1">8012-1</option><option value="8012-2">8012-2</option><option value="8015-1">8015-1</option><option value="8015-2">8015-2</option><option value="8016-1">8016-1</option><option value="8016-2">8016-2</option><option value="8017-1">8017-1</option><option value="8017-2">8017-2</option><option value="8017-3">8017-3</option><option value="8018-1">8018-1</option><option value="8018-2">8018-2</option><option value="8019">8019</option></select>
                  </div>
                  )}
                  <div>
                    <label className="block text-xs font-semibold mb-1">Keterangan (Opsional)</label>
                    <input disabled={!isRwi} type="text" value={keterangan} onChange={(e) => setKeterangan(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Petugas Regist</label>
                    <input disabled={!isRwi} type="text" required value={petugas} onChange={(e) => setPetugas(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Petugas Kasir</label>
                    <input disabled={!isRwi} type="text" required value={petugasKasir} onChange={(e) => setPetugasKasir(e.target.value)} className={inputCls} />
                  </div>
                </div>
              </div>
            )}

            {jenisKartu === 'Kartu Akses' && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/50 dark:bg-slate-900/40 p-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">No. Kamar</label>
                    <select disabled={!isRwi} required value={noRuangan} onChange={(e) => setNoRuangan(e.target.value)} className={inputCls}><option value="">-- Pilih No. Kamar --</option><option value="5001">5001</option><option value="5002">5002</option><option value="5003">5003</option><option value="5005">5005</option><option value="5006">5006</option><option value="5007">5007</option><option value="5008">5008</option><option value="5009">5009</option><option value="5010">5010</option><option value="5011-1">5011-1</option><option value="5011-2">5011-2</option><option value="5011-3">5011-3</option><option value="5011-5">5011-5</option><option value="5011-6">5011-6</option><option value="5012-1">5012-1</option><option value="5012-2">5012-2</option><option value="5012-3">5012-3</option><option value="5012-5">5012-5</option><option value="5012-6">5012-6</option><option value="5015">5015</option><option value="5016">5016</option><option value="5017">5017</option><option value="5018">5018</option><option value="5019">5019</option><option value="5020">5020</option><option value="5021">5021</option><option value="7001">7001</option><option value="7002">7002</option><option value="7003">7003</option><option value="7005">7005</option><option value="7006-1">7006-1</option><option value="7006-2">7006-2</option><option value="7007">7007</option><option value="7008-1">7008-1</option><option value="7008-2">7008-2</option><option value="7009-1">7009-1</option><option value="7009-2">7009-2</option><option value="7009-3">7009-3</option><option value="7010-1">7010-1</option><option value="7010-2">7010-2</option><option value="7010-3">7010-3</option><option value="7011-1">7011-1</option><option value="7011-2">7011-2</option><option value="7011-3">7011-3</option><option value="7011-5">7011-5</option><option value="7011-6">7011-6</option><option value="7012-1">7012-1</option><option value="7012-2">7012-2</option><option value="7015-1">7015-1</option><option value="7015-2">7015-2</option><option value="7015-3">7015-3</option><option value="7015-5">7015-5</option><option value="7015-6">7015-6</option><option value="7016-1">7016-1</option><option value="7016-2">7016-2</option><option value="7016-3">7016-3</option><option value="7016-5">7016-5</option><option value="7016-6">7016-6</option><option value="7017">7017</option><option value="8001">8001</option><option value="8002">8002</option><option value="8003">8003</option><option value="8004">8004</option><option value="8005">8005</option><option value="8006">8006</option><option value="8007">8007</option><option value="8008">8008</option><option value="8009">8009</option><option value="8010">8010</option><option value="8011-1">8011-1</option><option value="8011-2">8011-2</option><option value="8012-1">8012-1</option><option value="8012-2">8012-2</option><option value="8015-1">8015-1</option><option value="8015-2">8015-2</option><option value="8016-1">8016-1</option><option value="8016-2">8016-2</option><option value="8017-1">8017-1</option><option value="8017-2">8017-2</option><option value="8017-3">8017-3</option><option value="8018-1">8018-1</option><option value="8018-2">8018-2</option><option value="8019">8019</option></select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Keterangan (Opsional)</label>
                    <input disabled={!isRwi} type="text" value={keterangan} onChange={(e) => setKeterangan(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Petugas Regist</label>
                    <input disabled={!isRwi} type="text" required value={petugas} onChange={(e) => setPetugas(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Petugas Kasir</label>
                    <input disabled={!isRwi} type="text" required value={petugasKasir} onChange={(e) => setPetugasKasir(e.target.value)} className={inputCls} />
                  </div>
                </div>
              </div>
            )}

            {error && <div className="text-xs text-rose-600 font-semibold">{error}</div>}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isRwi && Boolean(oddPlateError || evenPlateError)}
                className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isRwi ? 'Simpan' : 'Next'}
              </button>
            </div>
          </form>
        </section>
      )}

      {!isRwi && showNext && (
        <section className="glass-raised rounded-2xl border border-white/90 dark:border-sky-400/20 p-5 sm:p-6">
          <form className="grid grid-cols-1 sm:grid-cols-3 gap-3" onSubmit={(e) => {
            e.preventDefault();
            if (submittingRef.current) return;
            submittingRef.current = true;
            try {
            const a = new Date(`${realTimeDate}T00:00:00`); const b = new Date(`${tglKembali}T00:00:00`);
            const totalHari = String(Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000)) + 1);
            if(!noPendaftaran || !noRm || !foundRecord) { setError('Data pasien RWI tidak ditemukan.'); return; } const record: Record<string, string> = { id: `bp-${Date.now().toString(36)}`, noPendaftaran, nama, noRm, jenisKartu, deposit, tanggal: realTimeDate, jenisKendaraan, nopol, nopolGanjil, nopolGenap, nomorKartu, nomorKartu2, noRuangan, noKamar: noRuangan, keterangan: ketPulang, petugas, tanggalPenerimaanKembali: tglKembali, totalHari, namaPetugasKasir: petugasKasir, section };
            const freshSaved = loadLocalCollection<Record<string, string>>('benefitParkirForms');
            if (freshSaved.some((r)=>r.section==='pulang' && r.noPendaftaran===noPendaftaran && r.noRm===noRm && (r.tanggal||'')===realTimeDate)) { setSaved(freshSaved); setError('Data pasien pulang sudah ada, tidak bisa double input.'); return; }
            if (!freshSaved.some((r)=>r.section==='rwi' && r.noPendaftaran===noPendaftaran && r.noRm===noRm)) { setSaved(freshSaved); setError('Data pasien RWI sudah tidak ada / sudah pulang, tidak bisa double input.'); return; }
            const next = [record, ...freshSaved.filter((r)=>!(r.section==='rwi' && r.noPendaftaran===noPendaftaran && r.noRm===noRm))]; setSaved(next); saveLocalCollection('benefitParkirForms', next); setShowNext(false); setFoundRecord(false); setSearchQuery('');
            } finally { submittingRef.current = false; }
          }}>
            <div><label className="block text-xs font-semibold mb-1">Tanggal Penerimaan Kembali</label><MayapadaDatePicker required min={realTimeDate} value={tglKembali} onChange={(val) => setTglKembali(val < realTimeDate ? realTimeDate : val)} className={inputCls} /></div>
            <div><label className="block text-xs font-semibold mb-1">Total Hari</label><input readOnly value={Math.max(0, Math.round((new Date(`${tglKembali}T00:00:00`).getTime() - new Date(`${realTimeDate}T00:00:00`).getTime()) / 86400000)) + 1} className={`${inputCls} bg-slate-100 dark:bg-slate-800 cursor-not-allowed`} /></div>
            <div><label className="block text-xs font-semibold mb-1">Keterangan</label><input value={ketPulang} onChange={(e) => setKetPulang(e.target.value)} className={inputCls} /></div>
            <div><label className="block text-xs font-semibold mb-1">Nama Petugas Kasir</label><input required value={petugasKasir} onChange={(e) => setPetugasKasir(e.target.value)} className={inputCls} /></div>
            <div className="sm:col-span-3 flex justify-end"><button type="submit" className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer">Simpan</button></div>
          </form>
        </section>
      )}

      {/* Tab Kartu 2: Riwayat (terpisah dari Tab Kartu Formulir) */}
      <section className="glass-raised rounded-2xl border border-white/90 dark:border-sky-400/20 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm sm:text-base font-extrabold text-[#0D3B7A] dark:text-white tracking-tight">
            {isRwi
              ? 'Riwayat Data Formulir Benefit Pasien Rawat Inap'
              : 'Riwayat Data Formulir Pasien Pulang'}
          </h3>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex items-center gap-1">
              <MayapadaDatePicker value={exportFrom} onChange={(val) => setExportFrom(val)} className={inputCls} />
              <span className="text-xs">-</span>
              <MayapadaDatePicker value={exportTo} onChange={(val) => setExportTo(val)} className={inputCls} />
            </div>
            <button
              type="button"
              onClick={() => {
                const rows = displayRecords.filter(
                  (r) => (r.tanggal || '') >= exportFrom && (r.tanggal || '') <= exportTo,
                );
                exportRowsToExcel(
                  'Riwayat-Formulir-Benefit-Pasien',
                  isRwi
                    ? 'Riwayat Formulir Benefit Pasien Rawat Inap'
                    : 'Riwayat Formulir Pasien Pulang',
                  isRwi ? [...HISTORY_COLUMNS] : [...HISTORY_COLUMNS, 'Status'],
                  rows.map((r) => ({
                    'Nomor Pendaftaran': r.noPendaftaran || '',
                    'Nama Pasien': r.nama || '',
                    'Nomor RM': r.noRm || '',
                    'Jenis Kartu': r.jenisKartu || '',
                    Deposit: r.deposit ? formatDeposit(r.deposit) : '',
                    'Tanggal Penyerahan': formatDateDdMmYyyy(r.tanggal),
                    'Jenis Kendaraan': r.jenisKendaraan || '',
                    'Nopol Kendaraan': formatNopolSummary(r) === '-' ? '' : formatNopolSummary(r),
                    'Nomor Kartu':
                      formatNomorKartuSummary(r) === '-' ? '' : formatNomorKartuSummary(r),
                    'No. Kamar': r.noRuangan || r.noKamar || '',
                    Keterangan: r.keterangan || '',
                    'Nama Petugas Regist': r.petugas || '',
                      'Nama Petugas Kasir': r.namaPetugasKasir || '', Status: saved.some((x)=>x.section==='rwi' && x.noPendaftaran===r.noPendaftaran && x.noRm===r.noRm) ? 'Masih Berjalan' : 'Selesai',
                  })),
                  { periodLabel: `${exportFrom} - ${exportTo}` },
                );
              }}
              className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              Export to Excel
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                {historyColumns.map((c) => (
                  <th key={c} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayRecords.length === 0 ? (
                <tr className="border-t border-slate-200 dark:border-slate-700">
                  <td
                    colSpan={historyColumns.length}
                    className="px-3 py-4 text-center text-slate-500 dark:text-slate-400"
                  >
                    Belum ada riwayat tersimpan.
                  </td>
                </tr>
              ) : (
                displayRecords.map((r, i) => (
                  <tr
                    key={r.id || `${r.noPendaftaran || ''}-${r.noRm || ''}-${i}`}
                    className="border-t border-slate-200 dark:border-slate-700"
                  >
                    <td className="px-3 py-2 whitespace-nowrap">{r.noPendaftaran || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.nama || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.noRm || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.jenisKartu || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                      {formatDeposit(r.deposit)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                      {formatDateDdMmYyyy(r.tanggal)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.jenisKendaraan || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatNopolSummary(r)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {formatNomorKartuSummary(r)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.noRuangan || r.noKamar || '-'}
                    </td>
                    <td className="px-3 py-2">{r.keterangan || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.petugas || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.namaPetugasKasir || '-'}</td>
                    {!isRwi && (<td className="px-3 py-2 whitespace-nowrap">{saved.some((x)=>x.section==='rwi' && x.noPendaftaran===r.noPendaftaran && x.noRm===r.noRm) ? 'Masih Berjalan' : 'Selesai'}</td>)}
                    {!isRwi && (<td className="px-3 py-2 whitespace-nowrap">{saved.some((x)=>x.section==='rwi' && x.noPendaftaran===r.noPendaftaran && x.noRm===r.noRm) && (<button type="button" title="Isi Form Pasien Pulang" aria-label="Isi Form Pasien Pulang" onClick={() => { setNoPendaftaran(r.noPendaftaran||''); setNama(r.nama||''); setNoRm(r.noRm||''); setJenisKartu(r.jenisKartu||''); setDeposit((r.deposit||'').replace(/\D/g,'')); setJenisKendaraan(r.jenisKendaraan||''); setNopol(r.nopol||''); setNopolGanjil(r.nopolGanjil||''); setNopolGenap(r.nopolGenap||''); setNomorKartu(r.nomorKartu||r.nomorKartu2||''); setNomorKartu2(r.nomorKartu&&r.nomorKartu2&&r.nomorKartu!==r.nomorKartu2?r.nomorKartu2:''); setNoRuangan(r.noRuangan||r.noKamar||''); setKeterangan(r.keterangan||''); setPetugas(r.petugas||''); setPetugasKasir(r.namaPetugasKasir||''); setRealTimeDate(r.tanggal||todayIso()); setKetPulang(''); setTglKembali(todayIso()); setFoundRecord(true); setShowNext(true); window.scrollTo({top:0,behavior:'smooth'}); }} className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 cursor-pointer"><ArrowLeftRight className="w-4 h-4" /></button>)}</td>)}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
