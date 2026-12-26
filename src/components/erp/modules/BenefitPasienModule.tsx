import { HeartHandshake } from 'lucide-react';
import { useState } from 'react';
import { loadLocalCollection, saveLocalCollection } from '../../../utils/localErpStore';

export function BenefitPasienModule({
  section = 'rwi',
}: {
  section?: 'rwi' | 'pulang';
}) {
  const title = section === 'rwi' ? 'Form Pasien RWI' : 'Form Pasien Pulang';
  const [nama, setNama] = useState('');
  const [noRm, setNoRm] = useState('');
  const [tanggal, setTanggal] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [saved, setSaved] = useState<Array<{ nama: string; noRm: string; tanggal: string; keterangan: string; section: string }>>(() => loadLocalCollection('benefitParkirForms'));

  return (
    <div className="space-y-4">
      <section className="glass-raised rounded-2xl border border-white/90 dark:border-sky-400/20 p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl glass-ocean-header flex items-center justify-center text-white shadow-sm shrink-0">
            <HeartHandshake className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#0D3B7A] dark:text-white tracking-tight uppercase">
              Benefit Pasien · Parkir · {title}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{title} benefit parkir pasien.</p>
          </div>
        </div>
        <form
          className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const next = [{ nama, noRm, tanggal, keterangan, section }, ...saved]; setSaved(next); saveLocalCollection('benefitParkirForms', next);
            setNama(''); setNoRm(''); setTanggal(''); setKeterangan('');
          }}
        >
          <div>
            <label className="block text-xs font-semibold mb-1">Nama Pasien</label>
            <input required value={nama} onChange={(e) => setNama(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">No. RM</label>
            <input required inputMode="numeric" value={noRm} onChange={(e) => setNoRm(e.target.value.replace(/\D/g, ''))} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tanggal</label>
            <input required type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Keterangan</label>
            <input value={keterangan} onChange={(e) => setKeterangan(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer">Simpan</button>
          </div>
        </form>
        {saved.length > 0 && (
          <div className="mt-4 space-y-2">
            {saved.filter((r) => r.section === section).map((r, i) => (
              <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-xs">
                {r.nama} · No. RM {r.noRm} · {r.tanggal}{r.keterangan ? ` · ${r.keterangan}` : ''}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
