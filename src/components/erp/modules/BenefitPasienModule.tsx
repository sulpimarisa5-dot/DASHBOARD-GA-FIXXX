import { HeartHandshake } from 'lucide-react';

export function BenefitPasienModule() {
  return (
    <div className="space-y-4">
      <section className="glass-raised rounded-2xl border border-white/90 dark:border-sky-400/20 p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl glass-ocean-header flex items-center justify-center text-white shadow-sm shrink-0">
            <HeartHandshake className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#0D3B7A] dark:text-white tracking-tight uppercase">
              Benefit Pasien
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Menu Benefit Pasien.
            </p>
          </div>
        </div>
        <div className="mt-5 rounded-xl glass-sunken border border-slate-200/80 dark:border-slate-700/70 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Belum ada data benefit pasien tercatat.
        </div>
      </section>
    </div>
  );
}
