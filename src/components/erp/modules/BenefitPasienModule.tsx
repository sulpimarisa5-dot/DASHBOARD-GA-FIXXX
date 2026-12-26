import { HeartHandshake } from 'lucide-react';
import { useState } from 'react';
import { loadLocalCollection, saveLocalCollection } from '../../../utils/localErpStore';
import { exportRowsToExcel } from '../../../utils/exportUtils';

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
  const [deposit, setDeposit] = useState('');
  const [tanggal, setTanggal] = useState('');
  const [error, setError] = useState('');
  const [searchRm, setSearchRm] = useState('');
  const [searched, setSearched] = useState(false);
  const [exportFrom, setExportFrom] = useState(todayIso());
  const [exportTo, setExportTo] = useState(todayIso());
  const [saved, setSaved] = useState<Array<Record<string, string>>>(() => loadLocalCollection('benefitParkirForms'));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if ((jenisKartu === 'Kartu Parkir' || jenisKartu === 'Kartu Parkir dan Kartu Akses') && jenisKendaraan === 'Mobil') {
      if (plateParity(nopolGanjil) !== 1) return setError('Nopol Ganjil Kendaraan harus berangka terakhir ganjil.');
      if (plateParity(nopolGenap) !== 0) return setError('Nopol Genap Kendaraan harus berangka terakhir genap.');
    }
    const record: Record<string, string> = { nama, noRm, jenisKartu, tanggal: todayIso(), jenisKendaraan, nopol, nopolGanjil, nopolGenap, nomorKartu, nomorKartu2, keterangan, petugas, deposit, section };
    const next = [record, ...saved];
    setSaved(next);
    saveLocalCollection('benefitParkirForms', next);
    setNama(''); setNoRm(''); setJenisKartu(''); setJenisKendaraan(''); setNopol(''); setNopolGanjil(''); setNopolGenap(''); setNomorKartu(''); setNomorKartu2(''); setKeterangan(''); setPetugas(''); setDeposit(''); setTanggal('');
  };

  const doSearch = () => {
    const found = saved.find((r) => r.section === 'rwi' && r.noRm === searchRm.trim());
    if (found) {
      setNama(found.nama || ''); setNoRm(found.noRm || ''); setJenisKartu(found.jenisKartu || '');
      setJenisKendaraan(found.jenisKendaraan || ''); setNopol(found.nopol || '');
      setNopolGanjil(found.nopolGanjil || ''); setNopolGenap(found.nopolGenap || '');
      setNomorKartu(found.nomorKartu || ''); setNomorKartu2(found.nomorKartu2 || '');
      setKeterangan(found.keterangan || ''); setPetugas(found.petugas || ''); setDeposit(found.deposit || '');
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
              <option>Kartu Parkir dan Kartu Akses</option>
            </select>
          </div>

          {jenisKartu && (
            <div>
              <label className="block text-xs font-semibold mb-1">Deposit</label>
              <input required inputMode="numeric" value={deposit ? `Rp. ${Number(deposit).toLocaleString('id-ID')}` : ''} onChange={(e) => setDeposit(e.target.value.replace(/\D/g, ''))} placeholder="Rp." className={inputCls} />
            </div>
          )}
          {(jenisKartu === 'Kartu Parkir' || jenisKartu === 'Kartu Parkir dan Kartu Akses') && (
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
                <label className="block text-xs font-semibold mb-1">Nomor Kartu Ganjil</label>
                <select required value={nomorKartu} onChange={(e) => setNomorKartu(e.target.value)} className={inputCls}>
                  <option value="">-- Pilih --</option>
                  <option>Kartu Parkir RWI 1</option>
                  <option>Kartu Parkir RWI 2</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor Kartu Genap</label>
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
        <div className="mt-5 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <div className="flex items-center gap-1">
                <input type="date" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} className={inputCls} />
                <span className="text-xs">-</span>
                <input type="date" value={exportTo} onChange={(e) => setExportTo(e.target.value)} className={inputCls} />
              </div>
            </div>
            <button type="button" onClick={() => {
              const rows = saved.filter((r) => r.section === section && (r.tanggal || '') >= exportFrom && (r.tanggal || '') <= exportTo);
              exportRowsToExcel('Riwayat-Formulir-Benefit-Pasien', isRwi ? 'Riwayat Formulir Benefit Pasien Rawat Inap' : 'Riwayat Formulir Pasien Pulang', ['Nama Petugas Regist','Nama Pasien','Nomor Pendaftaran','Nama Pasien','Nomor RM','Jenis Kartu','No. Kamar','No. Kartu Parkir Motor/Mobil Ganjil','No. Kartu Parkir Mobil Genap','Jenis Kendaraan','Nopol Kendaraan','Tanggal Penyerahan','Keterangan'],
                rows.map((r) => ({ 'Nama Petugas Regist': r.petugas || '', 'Nama Pasien': r.nama || '', 'Nomor Pendaftaran': r.noPendaftaran || '', 'Nomor RM': r.noRm || '', 'Jenis Kartu': r.jenisKartu || '', 'No. Kamar': r.noKamar || '', 'No. Kartu Parkir Motor/Mobil Ganjil': r.nomorKartu || '', 'No. Kartu Parkir Mobil Genap': r.nomorKartu2 || '', 'Jenis Kendaraan': r.jenisKendaraan || '', 'Nopol Kendaraan': r.nopol || [r.nopolGanjil, r.nopolGenap].filter(Boolean).join(' / '), 'Tanggal Penyerahan': r.tanggal || '', Keterangan: r.keterangan || '' })),
                { periodLabel: `${exportFrom} - ${exportTo}` });
            }} className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer">Export to Excel</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead><tr>{['Nama Pasien','Nomor RM','Jenis Kartu','Tanggal Penyerahan','Jenis Kendaraan','Nopol Kendaraan','Nopol Ganjil Kendaraan','Nopol Genap Kendaraan','Nomor Kartu Ganjil','Nomor Kartu Genap','Keterangan','Nama Petugas Regist'].map((c) => <th key={c} className="px-3 py-2 font-semibold whitespace-nowrap">{c}</th>)}</tr></thead>
              <tbody>
                {saved.filter((r) => r.section === section).map((r, i) => (
                  <tr key={i} className="border-t border-slate-200 dark:border-slate-700">
                    <td className="px-3 py-2">{r.petugas}</td><td className="px-3 py-2">{r.nama}</td><td className="px-3 py-2">{r.noPendaftaran}</td><td className="px-3 py-2">{r.nama}</td><td className="px-3 py-2">{r.noRm}</td><td className="px-3 py-2">{r.jenisKartu}</td><td className="px-3 py-2">{r.noKamar}</td><td className="px-3 py-2">{r.nomorKartu}</td><td className="px-3 py-2">{r.nomorKartu2}</td><td className="px-3 py-2">{r.jenisKendaraan}</td><td className="px-3 py-2">{r.nopol || [r.nopolGanjil, r.nopolGenap].filter(Boolean).join(' / ')}</td><td className="px-3 py-2">{r.tanggal}</td><td className="px-3 py-2">{r.keterangan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
      )}
    </div>
  );
}
