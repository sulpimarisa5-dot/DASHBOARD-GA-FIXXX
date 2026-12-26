import { HeartHandshake } from 'lucide-react';
import { useState } from 'react';
import { loadLocalCollection, saveLocalCollection } from '../../../utils/localErpStore';

const inputCls = 'w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs';
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const plateParity = (v: string) => {
  const digits = v.replace(/\D/g, '');
  return digits ? Number(digits[digits.length - 1]) % 2 : null;
};

export function BenefitPasienModule({ section = 'rwi' }: { section?: 'rwi' | 'pulang' }) {
  const isRwi = section === 'rwi';
  const [nama, setNama] = useState('');
  const [noRm, setNoRm] = useState('');
  const [jenisKartu, setJenisKartu] = useState('');
  const [jenisKendaraan, setJenisKendaraan] = useState('');
  const [nopol, setNopol] = useState('');
  const [nopolGanjil, setNopolGanjil] = useState('');
  const [nopolGenap, setNopolGenap] = useState('');
  const [nomorKartu, setNomorKartu] = useState('');
  const [nomorKartu2, setNomorKartu2] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [petugas, setPetugas] = useState('');
  const [tanggal, setTanggal] = useState('');
  const [error, setError] = useState('');
  const [searchRm, setSearchRm] = useState('');
  const [searched, setSearched] = useState(false);
  const [saved, setSaved] = useState<Array<Record<string, string>>>(() => loadLocalCollection('benefitParkirForms'));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (jenisKartu === 'Kartu Parkir' && jenisKendaraan === 'Mobil') {
      if (plateParity(nopolGanjil) !== 1) return setError('Nopol Ganjil Kendaraan harus berangka terakhir ganjil.');
      if (plateParity(nopolGenap) !== 0) return setError('Nopol Genap Kendaraan harus berangka terakhir genap.');
    }
    const record: Record<string, string> = { nama, noRm, jenisKartu, tanggal: todayIso(), jenisKendaraan, nopol, nopolGanjil, nopolGenap, nomorKartu, nomorKartu2, keterangan, petugas, section };
    const next = [record, ...saved];
    setSaved(next);
    saveLocalCollection('benefitParkirForms', next);
    setNama(''); setNoRm(''); setJenisKartu(''); setJenisKendaraan(''); setNopol(''); setNopolGanjil(''); setNopolGenap(''); setNomorKartu(''); setNomorKartu2(''); setKeterangan(''); setPetugas(''); setTanggal('');
  };

  const doSearch = () => {
    const found = saved.find((r) => r.section === 'rwi' && r.noRm === searchRm.trim());
    if (found) {
      setNama(found.nama || ''); setNoRm(found.noRm || ''); setJenisKartu(found.jenisKartu || '');
      setJenisKendaraan(found.jenisKendaraan || ''); setNopol(found.nopol || '');
      setNopolGanjil(found.nopolGanjil || ''); setNopolGenap(found.nopolGenap || '');
      setNomorKartu(found.nomorKartu || ''); setNomorKartu2(found.nomorKartu2 || '');
      setKeterangan(found.keterangan || ''); setPetugas(found.petugas || '');
    }
    setSearched(true);
  };

  return (
    <div className="space-y-4">
      {!isRwi && (
        <div className="flex gap-2 items-end">
          <div className="flex-1">
            <label className="block text-xs font-semibold mb-1">Search No Pendaftaran/No RM Pasien</label>
            <input inputMode="numeric" value={searchRm} onChange={(e) => setSearchRm(e.target.value.replace(/\D/g, ''))} className={inputCls} />
          </div>
          <button type="button" onClick={doSearch} className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer">Search</button>
        </div>
      )}
      {(isRwi || searched) && (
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
        <form className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3" onSubmit={submit}>
          <div>
            <label className="block text-xs font-semibold mb-1">Nama Pasien</label>
            <input required value={nama} onChange={(e) => setNama(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Nomor RM</label>
            <input required inputMode="numeric" value={noRm} onChange={(e) => setNoRm(e.target.value.replace(/\D/g, ''))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Jenis Kartu</label>
            <select required value={jenisKartu} onChange={(e) => setJenisKartu(e.target.value)} className={inputCls}>
              <option value="">-- Pilih --</option>
              <option>Kartu Parkir</option>
              <option>Kartu Akses</option>
            </select>
          </div>

          {jenisKartu === 'Kartu Parkir' && (
            <>
              <div>
                <label className="block text-xs font-semibold mb-1">Tanggal Penyerahan</label>
                <input readOnly value={todayIso()} type="date" className={`${inputCls} bg-slate-100 dark:bg-slate-800 cursor-not-allowed`} />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Jenis Kendaraan</label>
                <select required value={jenisKendaraan} onChange={(e) => setJenisKendaraan(e.target.value)} className={inputCls}>
                  <option value="">-- Pilih --</option>
                  <option>Motor</option>
                  <option>Mobil</option>
                </select>
              </div>
              {jenisKendaraan === 'Motor' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Nopol Kendaraan</label>
                  <input required value={nopol} onChange={(e) => setNopol(e.target.value.toUpperCase())} className={inputCls} />
                </div>
              )}
              {jenisKendaraan === 'Mobil' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nopol Ganjil Kendaraan</label>
                    <input required value={nopolGanjil} onChange={(e) => setNopolGanjil(e.target.value.toUpperCase())} className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nopol Genap Kendaraan</label>
                    <input required value={nopolGenap} onChange={(e) => setNopolGenap(e.target.value.toUpperCase())} className={inputCls} />
                  </div>
                </>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor Kartu</label>
                <select required value={nomorKartu} onChange={(e) => setNomorKartu(e.target.value)} className={inputCls}>
                  <option value="">-- Pilih --</option>
                  <option>Kartu Parkir RWI 1</option>
                  <option>Kartu Parkir RWI 2</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor Kartu</label>
                <select required value={nomorKartu2} onChange={(e) => setNomorKartu2(e.target.value)} className={inputCls}>
                  <option value="">-- Pilih --</option>
                  <option>Kartu Parkir RWI 1</option>
                  <option>Kartu Parkir RWI 2</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Keterangan (Opsional)</label>
                <input value={keterangan} onChange={(e) => setKeterangan(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nama Petugas Regist</label>
                <input required value={petugas} onChange={(e) => setPetugas(e.target.value)} className={inputCls} />
              </div>
            </>
          )}
          {error && <div className="sm:col-span-3 text-xs text-rose-600 font-semibold">{error}</div>}
          <div className="sm:col-span-3 flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer">Simpan</button>
          </div>
        </form>
        {saved.filter((r) => r.section === section).length > 0 && (
          <div className="mt-4 space-y-2">
            {saved.filter((r) => r.section === section).map((r, i) => (
              <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-xs">
                {r.nama} · Nomor RM {r.noRm}{r.jenisKartu ? ` · ${r.jenisKartu}` : ''}{r.nomorKartu ? ` · ${r.nomorKartu}` : ''}{r.tanggal ? ` · ${r.tanggal}` : ''}{r.keterangan ? ` · ${r.keterangan}` : ''}
              </div>
            ))}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
