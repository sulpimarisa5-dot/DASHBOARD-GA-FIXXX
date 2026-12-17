import { Building2 } from 'lucide-react';
import { useState } from 'react';

interface AnimatedMayapadaLogoProps {
  size?: 'sm' | 'md' | 'lg';
  compact?: boolean;
  className?: string;
}

export function AnimatedMayapadaLogo({
  size = 'md',
  compact = false,
  className = '',
}: AnimatedMayapadaLogoProps) {
  const [logoFailed, setLogoFailed] = useState(false);

  const containerPadding = compact
    ? 'w-10 h-10 p-1.5 rounded-full'
    : size === 'lg'
      ? 'px-6 py-3 rounded-[28px]'
      : size === 'sm'
        ? 'px-3 py-1.5 rounded-full'
        : 'px-4 py-2 rounded-[24px]';

  const imgClass = compact
    ? 'h-5 w-auto object-contain'
    : size === 'lg'
      ? 'h-11 w-auto object-contain'
      : size === 'sm'
        ? 'h-6 w-auto object-contain'
        : 'h-8 w-auto object-contain';

  return (
    <div
      className={`logo-glass-animated inline-flex items-center justify-center shrink-0 bg-white/75 dark:bg-white/90 backdrop-blur-2xl border-[1.5px] border-white/85 shadow-[inset_0_1px_1px_rgba(255,255,255,0.95),0_12px_28px_rgba(15,29,58,0.12)] ${containerPadding} ${className}`}
    >
      {!logoFailed ? (
        <img
          src="/assets/aistudio/logo_mayapada_684a4f40.png"
          alt="Logo Mayapada Hospital Kuningan"
          referrerPolicy="no-referrer"
          className={`${imgClass} relative z-10 select-none`}
          onError={() => setLogoFailed(true)}
        />
      ) : (
        <div className="relative z-10 inline-flex items-center gap-1.5 text-[#0B2C5F] font-bold text-xs">
          <Building2 className="w-4 h-4 text-[#00A859]" />
          {!compact && <span>Mayapada</span>}
        </div>
      )}
    </div>
  );
}
