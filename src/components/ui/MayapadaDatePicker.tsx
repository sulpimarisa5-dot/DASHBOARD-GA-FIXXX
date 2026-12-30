import { Calendar as CalendarIcon, ChevronDown, ChevronUp, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export interface MayapadaDatePickerProps {
  value: string;
  onChange: (isoDate: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  placeholder?: string;
  className?: string;
  wrapperClassName?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  clearable?: boolean;
  /** Non-aktifkan tanggal tertentu secara kustom (mis. tanggal sudah terisi jadwal). */
  isDateDisabled?: (isoDate: string) => boolean;
  /** Tooltip / keterangan singkat untuk tanggal tertentu. */
  getDayTitle?: (isoDate: string) => string | undefined;
  /** Badge/isian kecil di dalam kotak tanggal yang ikut terscroll bersama bulan. */
  renderDayBadge?: (isoDate: string) => ReactNode;
  hideIcon?: boolean;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const WEEKDAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeIsoDate(raw?: string): string {
  const s = (raw || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return '';
}

function formatDisplayDdMmYyyy(iso?: string): string {
  const clean = normalizeIsoDate(iso);
  if (!clean) return '';
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}

function parseMonthIndex(iso?: string): number {
  const clean = normalizeIsoDate(iso) || getTodayIsoLocal();
  const [y, m] = clean.split('-').map(Number);
  return y * 12 + (m - 1);
}

function monthIndexToKey(idx: number): string {
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

function monthIndexToLabel(idx: number): string {
  const y = Math.floor(idx / 12);
  const m = idx % 12;
  return `${MONTH_NAMES[m]} ${y}`;
}

function buildMonthGrid(monthIdx: number): Array<{ iso: string; day: number; inMonth: boolean }> {
  const year = Math.floor(monthIdx / 12);
  const month = monthIdx % 12;
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

  for (let i = 0; i < firstDow; i += 1) {
    cells.push({ iso: '', day: 0, inMonth: false });
  }
  const mm = String(month + 1).padStart(2, '0');
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dd = String(d).padStart(2, '0');
    cells.push({ iso: `${year}-${mm}-${dd}`, day: d, inMonth: true });
  }
  return cells;
}

export function MayapadaDatePicker({
  value,
  onChange,
  min,
  max,
  disabled = false,
  required = false,
  id,
  name,
  placeholder = 'dd/mm/yyyy',
  className = '',
  wrapperClassName = '',
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  clearable = true,
  isDateDisabled,
  getDayTitle,
  renderDayBadge,
  hideIcon = false,
}: MayapadaDatePickerProps) {
  const cleanValue = normalizeIsoDate(value);
  const cleanMin = normalizeIsoDate(min);
  const cleanMax = normalizeIsoDate(max);
  const todayIso = useMemo(() => getTodayIsoLocal(), []);

  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({ top: 0, left: 0, width: 320, maxHeight: 420 });

  const initialMonthIdx = useMemo(
    () => parseMonthIndex(cleanValue || todayIso),
    [cleanValue, todayIso],
  );
  const [monthRange, setMonthRange] = useState<{ start: number; end: number }>(() => ({
    start: initialMonthIdx - 6,
    end: initialMonthIdx + 12,
  }));
  const [visibleMonthIdx, setVisibleMonthIdx] = useState<number>(initialMonthIdx);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const hasScrolledInitialRef = useRef(false);
  const isPositioningRef = useRef(false);
  const userHasScrolledRef = useRef(false);

  const isFullWidth = /\bw-full\b/.test(className);

  const checkDisabled = useCallback(
    (iso: string): boolean => {
      if (!iso) return true;
      if (cleanMin && iso < cleanMin) return true;
      if (cleanMax && iso > cleanMax) return true;
      if (isDateDisabled && isDateDisabled(iso)) return true;
      return false;
    },
    [cleanMin, cleanMax, isDateDisabled],
  );

  const updatePopoverPosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const mobile = window.innerWidth < 640;
    setIsMobile(mobile);
    if (mobile || !triggerRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const popW = Math.min(340, window.innerWidth - 24);
    const estH = 420;
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;

    let top = rect.bottom + 8;
    let maxHeight = Math.min(440, Math.max(300, spaceBelow));
    if (spaceBelow < 340 && spaceAbove > spaceBelow) {
      maxHeight = Math.min(440, Math.max(300, spaceAbove));
      top = Math.max(12, rect.top - Math.min(estH, maxHeight) - 8);
    }

    let left = rect.left;
    if (left + popW > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - popW - 12);
    }
    if (left < 12) left = 12;

    setPopoverStyle({ top, left, width: popW, maxHeight });
  }, []);

  const getRelativeSectionTop = useCallback((container: HTMLElement, el: HTMLElement): number => {
    return Math.max(
      0,
      container.scrollTop + (el.getBoundingClientRect().top - container.getBoundingClientRect().top),
    );
  }, []);

  const unlockUserScroll = useCallback(() => {
    if (userHasScrolledRef.current) return;
    userHasScrolledRef.current = true;
    if (scrollRef.current) {
      scrollRef.current.style.scrollSnapType = 'y proximity';
    }
  }, []);

  const scrollToMonth = useCallback(
    (targetIdx: number, behavior: ScrollBehavior = 'smooth') => {
      const container = scrollRef.current;
      if (!container) return;
      const key = monthIndexToKey(targetIdx);
      const el = container.querySelector<HTMLElement>(`[data-month-key="${key}"]`);
      if (el) {
        const targetTop = getRelativeSectionTop(container, el);
        if (behavior === 'smooth') {
          unlockUserScroll();
          container.scrollTo({ top: targetTop, behavior: 'smooth' });
        } else {
          isPositioningRef.current = true;
          container.style.scrollSnapType = 'none';
          container.scrollTop = targetTop;
          window.requestAnimationFrame(() => {
            isPositioningRef.current = false;
          });
        }
        setVisibleMonthIdx(targetIdx);
      }
    },
    [getRelativeSectionTop, unlockUserScroll],
  );

  useEffect(() => {
    if (!open) {
      hasScrolledInitialRef.current = false;
      isPositioningRef.current = false;
      userHasScrolledRef.current = false;
      return;
    }
    const liveToday = getTodayIsoLocal();
    const anchor = parseMonthIndex(cleanValue || liveToday);
    userHasScrolledRef.current = false;
    hasScrolledInitialRef.current = false;
    setMonthRange((prev) =>
      anchor >= prev.start + 2 && anchor <= prev.end - 2
        ? prev
        : { start: anchor - 6, end: anchor + 12 },
    );
    setVisibleMonthIdx(anchor);
    updatePopoverPosition();

    const onResize = () => updatePopoverPosition();
    const onScrollWindow = (e: Event) => {
      if (scrollRef.current && scrollRef.current.contains(e.target as Node)) return;
      updatePopoverPosition();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScrollWindow, true);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScrollWindow, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, cleanValue, updatePopoverPosition]);

  // Lock viewport statically on the current ongoing (or selected) month before paint — zero auto-scroll
  useLayoutEffect(() => {
    if (!open || userHasScrolledRef.current) return;
    const container = scrollRef.current;
    if (!container) return;
    const liveToday = getTodayIsoLocal();
    const anchor = parseMonthIndex(cleanValue || liveToday);
    const key = monthIndexToKey(anchor);
    const el = container.querySelector<HTMLElement>(`[data-month-key="${key}"]`);
    if (el) {
      isPositioningRef.current = true;
      container.style.scrollSnapType = 'none';
      container.style.scrollBehavior = 'auto';
      container.scrollTop = getRelativeSectionTop(container, el);
      setVisibleMonthIdx(anchor);
      hasScrolledInitialRef.current = true;
      window.requestAnimationFrame(() => {
        isPositioningRef.current = false;
      });
    }
  }, [open, isMobile, monthRange, cleanValue, getRelativeSectionTop]);

  const handleViewportScroll = useCallback(() => {
    // Never auto-update month header or expand range until the user has actively scrolled
    if (!userHasScrolledRef.current || isPositioningRef.current) return;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const container = scrollRef.current;
      if (!container || isPositioningRef.current || !userHasScrolledRef.current) return;

      const cRect = container.getBoundingClientRect();
      const sections = container.querySelectorAll<HTMLElement>('[data-month-idx]');
      let bestIdx = visibleMonthIdx;
      let bestDist = Number.POSITIVE_INFINITY;
      sections.forEach((sec) => {
        const dist = Math.abs(sec.getBoundingClientRect().top - cRect.top);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = Number(sec.dataset.monthIdx);
        }
      });
      if (Number.isFinite(bestIdx) && bestIdx !== visibleMonthIdx) {
        setVisibleMonthIdx(bestIdx);
      }

      // Dynamically expand scrollable window when approaching either end
      if (container.scrollTop < 120) {
        const prevHeight = container.scrollHeight;
        isPositioningRef.current = true;
        setMonthRange((prev) => ({ start: prev.start - 6, end: prev.end }));
        window.requestAnimationFrame(() => {
          if (scrollRef.current) {
            scrollRef.current.scrollTop += scrollRef.current.scrollHeight - prevHeight;
          }
          isPositioningRef.current = false;
        });
      } else if (container.scrollHeight - container.scrollTop - container.clientHeight < 120) {
        setMonthRange((prev) => ({ start: prev.start, end: prev.end + 6 }));
      }
    });
  }, [visibleMonthIdx]);

  useEffect(
    () => () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const months = useMemo(() => {
    const list: number[] = [];
    for (let i = monthRange.start; i <= monthRange.end; i += 1) {
      list.push(i);
    }
    return list;
  }, [monthRange]);

  const handleStepMonth = (delta: number) => {
    const nextIdx = visibleMonthIdx + delta;
    if (nextIdx < monthRange.start + 1) {
      setMonthRange((prev) => ({ start: prev.start - 6, end: prev.end }));
      window.requestAnimationFrame(() => scrollToMonth(nextIdx, 'smooth'));
      return;
    }
    if (nextIdx > monthRange.end - 1) {
      setMonthRange((prev) => ({ start: prev.start, end: prev.end + 6 }));
      window.requestAnimationFrame(() => scrollToMonth(nextIdx, 'smooth'));
      return;
    }
    scrollToMonth(nextIdx, 'smooth');
  };

  const handleSelectDate = (iso: string) => {
    if (checkDisabled(iso)) return;
    onChange(iso);
    setOpen(false);
  };

  const handleSelectToday = () => {
    const todayIdx = parseMonthIndex(todayIso);
    if (!checkDisabled(todayIso)) {
      onChange(todayIso);
      setOpen(false);
      return;
    }
    if (todayIdx < monthRange.start || todayIdx > monthRange.end) {
      setMonthRange({ start: todayIdx - 12, end: todayIdx + 12 });
    }
    scrollToMonth(todayIdx, 'smooth');
  };

  const displayText = formatDisplayDdMmYyyy(cleanValue);

  const pickerBody = (
    <div
      role="dialog"
      aria-modal={isMobile ? 'true' : undefined}
      aria-label={ariaLabel ? `Pilih tanggal: ${ariaLabel}` : 'Pemilih tanggal Mayapada'}
      onClick={(e) => e.stopPropagation()}
      className={
        isMobile
          ? 'w-full max-h-[82vh] rounded-t-3xl flex flex-col overflow-hidden bg-white/95 dark:bg-[#0B172A]/95 backdrop-blur-2xl border-t border-white/80 dark:border-sky-400/20 shadow-[0_-18px_50px_rgba(10,54,108,0.28)]'
          : 'flex flex-col overflow-hidden rounded-2xl bg-white/92 dark:bg-[#0B172A]/95 backdrop-blur-2xl border border-white/90 dark:border-sky-400/25 shadow-[0_20px_50px_rgba(10,54,108,0.22),0_4px_14px_rgba(0,102,178,0.12)]'
      }
      style={isMobile ? undefined : { maxHeight: popoverStyle.maxHeight }}
    >
      {/* Mobile grab handle */}
      {isMobile && (
        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>
      )}

      {/* Branded Navy / Ocean / Emerald Header */}
      <div className="px-4 py-3 bg-gradient-to-r from-[#0A366C] via-[#0066B2] to-[#00A859] text-white shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wider uppercase text-sky-100/85">
              Mayapada Calendar
            </div>
            <div
              className="text-base font-extrabold tracking-tight leading-tight transition-all duration-150"
              aria-live="polite"
            >
              {monthIndexToLabel(visibleMonthIdx)}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => handleStepMonth(-1)}
              aria-label="Bulan sebelumnya"
              className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleStepMonth(1)}
              aria-label="Bulan berikutnya"
              className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Tutup kalender"
              className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 inline-flex items-center justify-center transition-colors cursor-pointer ml-0.5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Sticky Weekday Row */}
      <div className="grid grid-cols-7 px-3 py-2 border-b border-slate-200/75 dark:border-slate-700/70 bg-slate-50/85 dark:bg-slate-900/75 shrink-0">
        {WEEKDAYS.map((day, i) => (
          <div
            key={day}
            className={`text-center text-[10px] font-bold uppercase tracking-wide ${
              i === 0 ? 'text-rose-500 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {day}
          </div>
        ))}
      </div>

      {/* Scrollable Month Viewport (static on open; smooth snap-y activates once user scrolls) */}
      <div
        ref={scrollRef}
        onScroll={handleViewportScroll}
        onWheel={unlockUserScroll}
        onTouchMove={unlockUserScroll}
        onPointerDown={unlockUserScroll}
        className="relative flex-1 overflow-y-auto [overflow-anchor:none] px-3 pb-3 pt-1 divide-y divide-slate-200/50 dark:divide-slate-800/70 min-h-[240px]"
      >
        {months.map((mIdx) => {
          const mKey = monthIndexToKey(mIdx);
          const cells = buildMonthGrid(mIdx);
          return (
            <section
              key={mKey}
              data-month-key={mKey}
              data-month-idx={mIdx}
              className="snap-start py-2.5"
            >
              <div className="px-1 pb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-[#0A366C] dark:text-sky-300 tracking-wide">
                  {monthIndexToLabel(mIdx)}
                </span>
                {mIdx === parseMonthIndex(todayIso) && (
                  <span className="text-[9.5px] font-bold text-[#00A859] dark:text-emerald-400">
                    Bulan Ini
                  </span>
                )}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {cells.map((cell, cIdx) => {
                  if (!cell.inMonth) {
                    return <div key={`empty-${mKey}-${cIdx}`} className="h-10" />;
                  }
                  const isSelected = cell.iso === cleanValue;
                  const isToday = cell.iso === todayIso;
                  const isOff = checkDisabled(cell.iso);
                  const badge = renderDayBadge ? renderDayBadge(cell.iso) : null;
                  const title = getDayTitle ? getDayTitle(cell.iso) : undefined;
                  const isSunday = cIdx % 7 === 0;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      disabled={isOff}
                      title={title}
                      onClick={() => handleSelectDate(cell.iso)}
                      className={`relative h-10 rounded-xl flex flex-col items-center justify-center text-xs font-semibold tabular-nums transition-all duration-150 select-none ${
                        isSelected
                          ? 'bg-gradient-to-br from-[#0A366C] to-[#0066B2] text-white font-bold shadow-[0_6px_16px_rgba(0,102,178,0.32)] scale-[1.03] cursor-pointer'
                          : isOff
                            ? 'text-slate-300 dark:text-slate-600 bg-slate-100/60 dark:bg-slate-800/35 cursor-not-allowed'
                            : isToday
                              ? 'ring-2 ring-[#00A859] text-[#0A366C] dark:text-emerald-300 font-bold hover:bg-[#00A859]/10 cursor-pointer'
                              : isSunday
                                ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-[#0066B2]/10 hover:text-[#0A366C] dark:hover:bg-sky-500/15 cursor-pointer'
                      }`}
                    >
                      <span className={badge ? 'leading-none text-[11px] -mt-0.5' : 'leading-none'}>
                        {cell.day}
                      </span>
                      {badge && (
                        <span className="mt-0.5 leading-none max-w-full px-0.5 truncate">
                          {badge}
                        </span>
                      )}
                      {isToday && !isSelected && !badge && (
                        <span className="w-1 h-1 rounded-full bg-[#00A859] absolute bottom-1" />
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* Footer Actions: Clear & Today */}
      <div
        className={`px-3.5 py-2.5 border-t border-slate-200/80 dark:border-slate-700/70 bg-slate-50/90 dark:bg-slate-900/85 flex items-center justify-between gap-2 shrink-0 ${
          isMobile ? 'pb-6' : ''
        }`}
      >
        {clearable ? (
          <button
            type="button"
            disabled={!cleanValue}
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer transition-colors"
          >
            Clear
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={handleSelectToday}
          className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#0066B2] to-[#00A859] hover:brightness-105 text-white text-xs font-bold shadow-sm cursor-pointer transition-all"
        >
          Today
        </button>
      </div>
    </div>
  );

  return (
    <span className={`relative ${isFullWidth ? 'block w-full' : 'inline-flex'} ${wrapperClassName}`}>
      {required && (
        <input
          type="text"
          tabIndex={-1}
          aria-hidden="true"
          required
          name={name}
          value={cleanValue}
          onChange={() => {}}
          className="sr-only pointer-events-none"
        />
      )}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || placeholder}
        aria-describedby={ariaDescribedBy}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        className={`inline-flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066B2]/45 ${
          className ||
          'px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono'
        }`}
      >
        <span
          className={`tabular-nums whitespace-nowrap truncate ${
            displayText ? '' : 'text-slate-400 dark:text-slate-500'
          }`}
        >
          {displayText || placeholder}
        </span>
        {!hideIcon && (
          <CalendarIcon className="w-3.5 h-3.5 shrink-0 text-[#0066B2] dark:text-sky-400 opacity-85" />
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999]"
            onClick={() => setOpen(false)}
          >
            {isMobile ? (
              <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] flex items-end justify-center">
                {pickerBody}
              </div>
            ) : (
              <div
                style={{
                  position: 'fixed',
                  top: popoverStyle.top,
                  left: popoverStyle.left,
                  width: popoverStyle.width,
                }}
              >
                {pickerBody}
              </div>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}
