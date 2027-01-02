import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  FileSpreadsheet,
  Info,
  MinusCircle,
  Plus,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CHECKLIST_SHIFTS,
  computeChecklistStats,
  DIVISION_CHECKLIST_TEMPLATES,
  getDivisionChecklistStorageKey,
  loadDivisionChecklistState,
  saveDivisionChecklistState,
  type ChecklistComplianceStatus,
  type ChecklistDivisionId,
  type ChecklistShiftKey,
  type DivisionDailyChecklistState,
  type ShiftItemAnswer,
} from '../../utils/divisionChecklistTemplates';
import { exportRowsToExcel } from '../../utils/exportUtils';
import {
  exportDivisionChecklistToPdf,
  loadPdfSignatureConfig,
  type DivisionChecklistPdfRow,
} from '../../utils/pdfSignatureSettings';
import { KV_UPDATED_EVENT } from '../../utils/realtimeSync';
import { compressImageFileToJpeg } from '../../utils/imageCompress';
import { AnimatedMayapadaLogo } from './AnimatedMayapadaLogo';

interface DivisionChecklistWorkspaceProps {
  divisionId: ChecklistDivisionId;
  activeGroupId?: string;
  userName: string;
  onOpenPdfSettings: (defaultTitle?: string) => void;
  onSaved?: () => void;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentShiftKey(): ChecklistShiftKey {
  const hr = new Date().getHours();
  if (hr >= 7 && hr < 14) return 'pagi';
  if (hr >= 14 && hr < 21) return 'siang';
  return 'malam';
}

async function compressPhotoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Foto bukti harus berupa file gambar.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Ukuran foto asli melebihi 15 MB. Gunakan foto dengan ukuran lebih kecil.');
  }
  // Kompresi bersama dengan batas byte tegas; tidak ada fallback foto mentah
  // tanpa batas yang bisa memenuhi kuota lokal/Firestore.
  const compressed = await compressImageFileToJpeg(file, 'checklist_divisi', 960, 180_000);
  return compressed.dataUrl;
}

function formatStatusLabel(st: ChecklistComplianceStatus): string {
  if (st === 'sesuai') return 'Sesuai / Aman';
  if (st === 'temuan') return 'Temuan';
  if (st === 'na') return 'N/A';
  return '-';
}

export function DivisionChecklistWorkspace({
  divisionId,
  activeGroupId,
  userName,
  onOpenPdfSettings,
  onSaved,
}: DivisionChecklistWorkspaceProps) {
  const template = DIVISION_CHECKLIST_TEMPLATES[divisionId];
  const [dateIso, setDateIso] = useState<string>(() => getTodayIso());
  const [activeShift, setActiveShift] = useState<ChecklistShiftKey>(() => getCurrentShiftKey());
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>(activeGroupId || 'ALL');
  const [state, setState] = useState<DivisionDailyChecklistState>(() =>
    loadDivisionChecklistState(divisionId, getTodayIso(), userName),
  );
  const [customDrafts, setCustomDrafts] = useState<Record<string, string>>({});
  const [addingGroupId, setAddingGroupId] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{ url: string; caption: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    setSelectedGroupFilter(activeGroupId || 'ALL');
  }, [activeGroupId, divisionId]);

  useEffect(() => {
    const loaded = loadDivisionChecklistState(divisionId, dateIso, userName);
    setState(loaded);
  }, [divisionId, dateIso, userName]);

  const customDraftsRef = useRef(customDrafts);
  customDraftsRef.current = customDrafts;
  const addingGroupIdRef = useRef(addingGroupId);
  addingGroupIdRef.current = addingGroupId;

  useEffect(() => {
    const targetKey = getDivisionChecklistStorageKey(divisionId, dateIso);
    const reload = () => {
      // Draft item kustom yang sedang diketik tidak ditimpa reload remote;
      // jawaban ceklist sendiri tersimpan per perubahan sehingga aman.
      if (addingGroupIdRef.current) return;
      if (Object.values(customDraftsRef.current).some((v) => v.trim())) return;
      setState(loadDivisionChecklistState(divisionId, dateIso, userName));
    };
    const onKvUpdated = (e: Event) => {
      const keys = (e as CustomEvent<{ keys?: string[] }>).detail?.keys ?? [];
      if (keys.includes(targetKey)) reload();
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === targetKey) reload();
    };
    window.addEventListener(KV_UPDATED_EVENT, onKvUpdated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener(KV_UPDATED_EVENT, onKvUpdated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', reload);
    };
  }, [divisionId, dateIso, userName]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const persistState = (next: DivisionDailyChecklistState, notify = false) => {
    // Terapkan hanya perubahan dari state saat ini ke isi storage terkini,
    // supaya jawaban shift/item lain yang baru masuk dari perangkat lain
    // tidak tertimpa saat perangkat ini menyimpan berdasarkan state lama.
    const stored = loadDivisionChecklistState(next.divisionId, next.dateIso, userName);
    const hasStored =
      typeof window !== 'undefined' &&
      window.localStorage.getItem(getDivisionChecklistStorageKey(next.divisionId, next.dateIso)) !== null;
    let merged = next;
    if (hasStored && stored.divisionId === next.divisionId && stored.dateIso === next.dateIso) {
      merged = { ...stored };
      if (next.areaOrUnit !== state.areaOrUnit) merged.areaOrUnit = next.areaOrUnit;
      merged.officers = { ...stored.officers };
      (Object.keys(next.officers) as ChecklistShiftKey[]).forEach((shift) => {
        if (next.officers[shift] !== state.officers[shift]) merged.officers[shift] = next.officers[shift];
      });
      merged.customItems = { ...stored.customItems };
      const customGroupIds = new Set([
        ...Object.keys(state.customItems),
        ...Object.keys(next.customItems),
      ]);
      customGroupIds.forEach((groupId) => {
        if (JSON.stringify(next.customItems[groupId] ?? []) !== JSON.stringify(state.customItems[groupId] ?? [])) {
          merged.customItems[groupId] = next.customItems[groupId] ?? [];
        }
      });
      merged.answers = {
        pagi: { ...stored.answers.pagi },
        siang: { ...stored.answers.siang },
        malam: { ...stored.answers.malam },
      };
      (Object.keys(next.answers) as ChecklistShiftKey[]).forEach((shift) => {
        const itemIds = new Set([
          ...Object.keys(state.answers[shift] ?? {}),
          ...Object.keys(next.answers[shift] ?? {}),
        ]);
        itemIds.forEach((itemId) => {
          const before = state.answers[shift]?.[itemId];
          const after = next.answers[shift]?.[itemId];
          if (JSON.stringify(before) === JSON.stringify(after)) return;
          if (after) merged.answers[shift][itemId] = after;
          else delete merged.answers[shift][itemId];
        });
      });
    }
    setState(merged);
    saveDivisionChecklistState(merged);
    if (notify) {
      showToast('Data checklist berhasil disimpan.');
      onSaved?.();
    }
  };

  const allGroupsWithCustom = useMemo(() => {
    return template.groups.map((g) => ({
      ...g,
      allItems: [...g.items, ...(state.customItems[g.id] ?? [])],
    }));
  }, [template.groups, state.customItems]);

  const visibleGroups = useMemo(() => {
    if (selectedGroupFilter === 'ALL') return allGroupsWithCustom;
    return allGroupsWithCustom.filter((g) => g.id === selectedGroupFilter);
  }, [allGroupsWithCustom, selectedGroupFilter]);

  const currentShiftAnswers = state.answers[activeShift] ?? {};

  const allItemsFlat = useMemo(
    () => allGroupsWithCustom.flatMap((g) => g.allItems),
    [allGroupsWithCustom],
  );

  const overallStats = useMemo(
    () => computeChecklistStats(allItemsFlat, currentShiftAnswers),
    [allItemsFlat, currentShiftAnswers],
  );

  const updateAnswer = (itemId: string, patch: Partial<ShiftItemAnswer>) => {
    const prevAnswer = currentShiftAnswers[itemId] ?? { status: '', note: '' };
    const nextShiftMap: Record<string, ShiftItemAnswer> = {
      ...currentShiftAnswers,
      [itemId]: { ...prevAnswer, ...patch },
    };
    const nextState: DivisionDailyChecklistState = {
      ...state,
      answers: {
        ...state.answers,
        [activeShift]: nextShiftMap,
      },
    };
    persistState(nextState, false);
  };

  const handlePhotoUpload = async (itemId: string, file: File | null) => {
    if (!file) return;
    try {
      const dataUrl = await compressPhotoFile(file);
      updateAnswer(itemId, { photoDataUrl: dataUrl, photoName: file.name });
      showToast('Foto bukti lapangan berhasil dilampirkan.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memproses foto bukti.');
    }
  };

  const handleAddCustomItem = (groupId: string) => {
    const label = (customDrafts[groupId] ?? '').trim();
    if (!label) return;
    const existing = state.customItems[groupId] ?? [];
    const nextItem = {
      id: `custom-${groupId}-${Date.now()}`,
      label,
      isCustom: true,
    };
    const nextState: DivisionDailyChecklistState = {
      ...state,
      customItems: {
        ...state.customItems,
        [groupId]: [...existing, nextItem],
      },
    };
    persistState(nextState, false);
    setCustomDrafts((prev) => ({ ...prev, [groupId]: '' }));
    setAddingGroupId(null);
    showToast('Item pemeriksaan kustom ditambahkan.');
  };

  const handleDeleteCustomItem = (groupId: string, itemId: string) => {
    const existing = state.customItems[groupId] ?? [];
    const nextCustom = existing.filter((it) => it.id !== itemId);
    const nextState: DivisionDailyChecklistState = {
      ...state,
      customItems: {
        ...state.customItems,
        [groupId]: nextCustom,
      },
    };
    persistState(nextState, false);
  };

  const handleMarkAllGroupSesuai = (groupId: string) => {
    const grp = allGroupsWithCustom.find((g) => g.id === groupId);
    if (!grp) return;
    const nextShiftMap = { ...currentShiftAnswers };
    for (const item of grp.allItems) {
      const existing = nextShiftMap[item.id] ?? { status: '', note: '' };
      if (!existing.status) {
        nextShiftMap[item.id] = { ...existing, status: 'sesuai' };
      }
    }
    persistState(
      {
        ...state,
        answers: {
          ...state.answers,
          [activeShift]: nextShiftMap,
        },
      },
      false,
    );
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const pdfConfig = loadPdfSignatureConfig();
      const rows: DivisionChecklistPdfRow[] = [];
      let counter = 1;

      for (const grp of allGroupsWithCustom) {
        for (const item of grp.allItems) {
          const p = state.answers.pagi?.[item.id];
          const s = state.answers.siang?.[item.id];
          const m = state.answers.malam?.[item.id];
          const notesList: string[] = [];
          if (p?.note?.trim()) notesList.push(`[Pagi] ${p.note.trim()}`);
          if (s?.note?.trim()) notesList.push(`[Siang] ${s.note.trim()}`);
          if (m?.note?.trim()) notesList.push(`[Malam] ${m.note.trim()}`);

          const photos: DivisionChecklistPdfRow['photos'] = [];
          if (p?.photoDataUrl) photos.push({ shiftLabel: 'Pagi', dataUrl: p.photoDataUrl, fileName: p.photoName || 'foto-pagi.jpg' });
          if (s?.photoDataUrl) photos.push({ shiftLabel: 'Siang', dataUrl: s.photoDataUrl, fileName: s.photoName || 'foto-siang.jpg' });
          if (m?.photoDataUrl) photos.push({ shiftLabel: 'Malam', dataUrl: m.photoDataUrl, fileName: m.photoName || 'foto-malam.jpg' });

          rows.push({
            groupTitle: `${grp.code}: ${grp.title}`,
            itemNumber: String(counter),
            itemLabel: item.label,
            pagiStatus: formatStatusLabel(p?.status ?? ''),
            siangStatus: formatStatusLabel(s?.status ?? ''),
            malamStatus: formatStatusLabel(m?.status ?? ''),
            notes: notesList.join(' ; ') || '-',
            photos,
          });
          counter += 1;
        }
      }

      await exportDivisionChecklistToPdf({
        divisionLabel: template.divisionName,
        defaultTitle: template.reportDefaultTitle,
        dateIso: state.dateIso,
        areaOrUnit: state.areaOrUnit,
        officerPagi: state.officers.pagi || userName,
        officerSiang: state.officers.siang || '-',
        officerMalam: state.officers.malam || '-',
        compliancePct: overallStats.compliancePct,
        totalItems: overallStats.total,
        sesuaiCount: overallStats.sesuai,
        temuanCount: overallStats.temuan,
        naCount: overallStats.na,
        rows,
        config: pdfConfig,
      });
      showToast('Dokumen PDF berhasil diekspor dengan kop & tanda tangan aktif.');
    } catch {
      showToast('Gagal mengekspor PDF. Periksa pengaturan tanda tangan.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportExcel = () => {
    const rows: Array<Record<string, string | number>> = [];
    let counter = 1;
    for (const grp of allGroupsWithCustom) {
      for (const item of grp.allItems) {
        const p = state.answers.pagi?.[item.id];
        const s = state.answers.siang?.[item.id];
        const m = state.answers.malam?.[item.id];
        const notes = [
          p?.note?.trim() ? `[Pagi] ${p.note.trim()}` : '',
          s?.note?.trim() ? `[Siang] ${s.note.trim()}` : '',
          m?.note?.trim() ? `[Malam] ${m.note.trim()}` : '',
        ]
          .filter(Boolean)
          .join(' ; ');
        rows.push({
          No: counter,
          Kelompok: `${grp.code} — ${grp.title}`,
          'Item Pemeriksaan': item.label,
          'Shift Pagi': formatStatusLabel(p?.status ?? ''),
          'Shift Siang': formatStatusLabel(s?.status ?? ''),
          'Shift Malam': formatStatusLabel(m?.status ?? ''),
          'Keterangan / Temuan': notes || '-',
        });
        counter += 1;
      }
    }

    exportRowsToExcel(
      `checklist-${divisionId}-${state.dateIso}`,
      `${template.reportDefaultTitle} (${state.dateIso})`,
      ['No', 'Kelompok', 'Item Pemeriksaan', 'Shift Pagi', 'Shift Siang', 'Shift Malam', 'Keterangan / Temuan'],
      rows,
      {
        periodLabel: `Tanggal ${state.dateIso} · Area: ${state.areaOrUnit || '-'}`,
        generatedBy: state.officers[activeShift] || userName,
      },
    );
  };

  return (
    <div className="space-y-5">
      {/* Kop Kartu Pemeriksaan + Animated Logo + Export & Setting PDF Buttons */}
      <div className="liquid-glass rounded-[32px] p-5 lg:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <AnimatedMayapadaLogo size="md" />
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0077B6]/12 dark:bg-sky-500/20 text-[#0B2C5F] dark:text-sky-200 text-[11px] font-bold">
                <ClipboardCheck className="w-3.5 h-3.5 text-[#00A859]" />
                <span>Formulir Checklist Operasional · {template.divisionName}</span>
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold text-[#0B2C5F] dark:text-white tracking-tight mt-1.5">
                {template.reportDefaultTitle}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Mayapada Hospital Kuningan · GA Operations · Seluruh identitas &amp; item dapat disesuaikan manual.
              </p>
            </div>
          </div>

          {/* Primary Action Bar: Export to PDF + Setting PDF & TTD side by side */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exportingPdf}
              className="btn-ocean inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <FileDown className="w-4 h-4" />
              <span>{exportingPdf ? 'Mencetak PDF...' : 'Export to PDF'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenPdfSettings(template.reportDefaultTitle)}
              className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-100 cursor-pointer"
            >
              <Settings2 className="w-4 h-4 text-[#0077B6] dark:text-sky-300" />
              <span>Setting PDF &amp; TTD</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-[#00A859]" />
              <span>Excel</span>
            </button>

            <button
              type="button"
              onClick={() => persistState(state, true)}
              className="btn-fresh inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Simpan</span>
            </button>
          </div>
        </div>

        {/* Security Non-CCTV Policy Note */}
        {divisionId === 'security' && (
          <div className="flex items-start gap-2.5 px-4 py-3 rounded-[24px] bg-sky-50/70 dark:bg-sky-950/35 border border-sky-200/80 dark:border-sky-800/60 text-xs text-[#0B2C5F] dark:text-sky-200">
            <Info className="w-4 h-4 text-[#0077B6] dark:text-sky-400 shrink-0 mt-0.5" />
            <span>
              <strong>Batasan Ranah Kerja Bagian Security:</strong> Modul ini berfokus pada Patroli Keamanan, Pengelolaan Visitor &amp; Akses Tamu, serta Monitoring Pos &amp; Akses Operasional (Non-CCTV). Pemantauan dan infrastruktur kamera CCTV merupakan wewenang <strong>Unit IT</strong>.
            </span>
          </div>
        )}

        {toast && (
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-full bg-emerald-500/15 border border-emerald-400/50 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              {toast}
            </span>
            <button type="button" onClick={() => setToast(null)} className="p-1 rounded-full hover:bg-emerald-500/20">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Editable Manual Identity Fields (Tanggal, Lokasi/Area/Unit/Nopol, Petugas Pagi/Siang/Malam) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1.5 pl-2">
              Tanggal Pemeriksaan
            </label>
            <MayapadaDatePicker value={dateIso} onChange={(val) => setDateIso(val)} className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-mono font-semibold text-slate-800 dark:text-slate-100" />
          </div>
          <div className="sm:col-span-2 lg:col-span-1">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1.5 pl-2">
              Lokasi / Area / Unit / Nopol
            </label>
            <input
              type="text"
              value={state.areaOrUnit}
              onChange={(e) => persistState({ ...state, areaOrUnit: e.target.value })}
              placeholder={template.defaultAreaPlaceholder}
              className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-medium text-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1.5 pl-2">
              Petugas Shift Pagi
            </label>
            <input
              type="text"
              value={state.officers.pagi}
              onChange={(e) =>
                persistState({
                  ...state,
                  officers: { ...state.officers, pagi: e.target.value },
                })
              }
              placeholder="Ketik nama petugas..."
              className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-medium text-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1.5 pl-2">
              Petugas Shift Siang
            </label>
            <input
              type="text"
              value={state.officers.siang}
              onChange={(e) =>
                persistState({
                  ...state,
                  officers: { ...state.officers, siang: e.target.value },
                })
              }
              placeholder="Ketik nama petugas..."
              className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-medium text-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1.5 pl-2">
              Petugas Shift Malam
            </label>
            <input
              type="text"
              value={state.officers.malam}
              onChange={(e) =>
                persistState({
                  ...state,
                  officers: { ...state.officers, malam: e.target.value },
                })
              }
              placeholder="Ketik nama petugas..."
              className="liquid-input w-full px-4 py-2.5 rounded-full text-xs font-medium text-slate-800 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Shift Selector + Live Overall Compliance Progress Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2 border-t border-white/50 dark:border-white/10">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300 mr-1">
              Shift Aktif:
            </span>
            <div className="inline-flex flex-wrap gap-1.5 glass-sunken p-1.5 rounded-full">
              {CHECKLIST_SHIFTS.map((s) => {
                const isActive = activeShift === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setActiveShift(s.key)}
                    className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      isActive
                        ? 'glass-pill-active text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-white/10'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 max-w-md space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                Progres Pengisian ({overallStats.filled}/{overallStats.total} item)
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono font-bold text-[11px]">
                  Kepatuhan {overallStats.compliancePct}%
                </span>
                {overallStats.temuan > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 font-mono font-bold text-[11px]">
                    {overallStats.temuan} Temuan
                  </span>
                )}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-white/60 dark:bg-slate-800/80 overflow-hidden border border-white/70 dark:border-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#0077B6] via-[#0EA5E9] to-[#00A859] transition-all duration-300"
                style={{ width: `${overallStats.fillPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Group Filter Capsules */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedGroupFilter('ALL')}
            className={`px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer ${
              selectedGroupFilter === 'ALL'
                ? 'glass-pill-active text-white'
                : 'btn-liquid-glass text-slate-700 dark:text-slate-200'
            }`}
          >
            Semua Kelompok ({allGroupsWithCustom.length})
          </button>
          {allGroupsWithCustom.map((grp) => {
            const gStats = computeChecklistStats(grp.allItems, currentShiftAnswers);
            const active = selectedGroupFilter === grp.id;
            return (
              <button
                key={grp.id}
                type="button"
                onClick={() => setSelectedGroupFilter(grp.id)}
                className={`px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-2 ${
                  active
                    ? 'glass-pill-active text-white'
                    : 'btn-liquid-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                <span>
                  {grp.code}: {grp.title}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                    active ? 'bg-white/25 text-white' : 'bg-[#0077B6]/12 text-[#0B2C5F] dark:text-sky-200'
                  }`}
                >
                  {gStats.filled}/{gStats.total}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Checklist Group Cards (Rounded-3xl Liquid Glass with Smooth Framer Motion Transition) */}
      <AnimatePresence mode="wait">
        <motion.div
          key={`${activeShift}-${selectedGroupFilter}-${dateIso}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-5"
        >
          {visibleGroups.map((grp) => {
          const gStats = computeChecklistStats(grp.allItems, currentShiftAnswers);
          return (
            <section
              key={grp.id}
              className="liquid-glass rounded-[32px] p-5 lg:p-6 space-y-4"
            >
              {/* Group Card Header + Progress & Auto Compliance % */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/55 dark:border-white/10">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-3 py-1 rounded-full bg-gradient-to-r from-[#0B2C5F] to-[#0077B6] text-white text-[11px] font-bold">
                      {grp.code}
                    </span>
                    <h3 className="text-base font-extrabold text-[#0B2C5F] dark:text-white">
                      {grp.title}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                    {grp.subtitle}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full glass-sunken">
                    <ShieldCheck className="w-4 h-4 text-[#00A859]" />
                    <span className="text-xs font-bold text-[#0B2C5F] dark:text-white font-mono">
                      {gStats.compliancePct}% Patuh
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      ({gStats.filled}/{gStats.total})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleMarkAllGroupSesuai(grp.id)}
                    className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-bold text-[#008C4B] dark:text-emerald-300 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Tandai Kosong = Sesuai</span>
                  </button>
                </div>
              </div>

              {/* Group Progress Bar */}
              <div className="h-2 w-full rounded-full bg-white/60 dark:bg-slate-800/80 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0077B6] to-[#00A859] transition-all duration-300"
                  style={{ width: `${gStats.fillPct}%` }}
                />
              </div>

              {/* Checklist Rows */}
              <div className="space-y-3">
                {grp.allItems.map((item, idx) => {
                  const ans = currentShiftAnswers[item.id] ?? { status: '', note: '' };
                  const photoInputId = `${divisionId}-${activeShift}-${item.id}`;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-[26px] p-4 border-[1.5px] transition-all ${
                        ans.status === 'temuan'
                          ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-300/80 dark:border-rose-700/60'
                          : ans.status === 'sesuai'
                          ? 'bg-emerald-50/55 dark:bg-emerald-950/20 border-emerald-300/70 dark:border-emerald-700/50'
                          : 'bg-white/45 dark:bg-slate-900/45 border-white/75 dark:border-white/12'
                      }`}
                    >
                      <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-3">
                        {/* Number + Description */}
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <span className="w-7 h-7 rounded-full bg-[#0B2C5F]/10 dark:bg-sky-500/20 text-[#0B2C5F] dark:text-sky-200 font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 leading-relaxed">
                              {item.label}
                            </p>
                            {item.isCustom && (
                              <div className="mt-1 inline-flex items-center gap-2">
                                <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                                  Item Custom
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomItem(grp.id, item.id)}
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-600 hover:underline cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Hapus Item
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Capsule Status Buttons */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateAnswer(item.id, { status: 'sesuai' })}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                              ans.status === 'sesuai'
                                ? 'bg-gradient-to-r from-[#008C4B] to-[#00A859] text-white shadow-md'
                                : 'btn-liquid-glass text-slate-700 dark:text-slate-200 hover:text-emerald-700'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Sesuai / Aman</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => updateAnswer(item.id, { status: 'temuan' })}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                              ans.status === 'temuan'
                                ? 'bg-gradient-to-r from-rose-600 to-red-500 text-white shadow-md'
                                : 'btn-liquid-glass text-slate-700 dark:text-slate-200 hover:text-rose-700'
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Temuan / Perlu Tindak Lanjut</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => updateAnswer(item.id, { status: 'na' })}
                            className={`inline-flex items-center gap-1 px-3 py-2 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                              ans.status === 'na'
                                ? 'bg-slate-600 text-white shadow-md'
                                : 'btn-liquid-glass text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <MinusCircle className="w-3.5 h-3.5" />
                            <span>N/A</span>
                          </button>
                        </div>
                      </div>

                      {/* Manual Keterangan / Temuan + Photo Upload */}
                      <div className="mt-3 pt-3 border-t border-white/55 dark:border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pl-0 sm:pl-10">
                        <input
                          type="text"
                          value={ans.note}
                          onChange={(e) => updateAnswer(item.id, { note: e.target.value })}
                          placeholder="Keterangan / Temuan / Tindak lanjut lapangan (ketik manual)..."
                          className="liquid-input flex-1 px-4 py-2 rounded-full text-xs text-slate-800 dark:text-slate-100"
                        />

                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            ref={(el) => {
                              fileInputRefs.current[photoInputId] = el;
                            }}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              handlePhotoUpload(item.id, file);
                              e.target.value = '';
                            }}
                          />

                          <button
                            type="button"
                            onClick={() => fileInputRefs.current[photoInputId]?.click()}
                            className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[11px] font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5 text-[#0077B6] dark:text-sky-400" />
                            <span>{ans.photoDataUrl ? 'Ganti Foto' : 'Upload Foto'}</span>
                          </button>

                          {ans.photoDataUrl && (
                            <div className="inline-flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-full bg-white/75 dark:bg-slate-800/80 border border-white/80 dark:border-white/15">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewPhoto({
                                    url: ans.photoDataUrl!,
                                    caption: `${idx + 1}. ${item.label}`,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <img
                                  src={ans.photoDataUrl}
                                  alt="Bukti lapangan"
                                  className="w-6 h-6 rounded-full object-cover border border-white"
                                />
                                <span className="text-[11px] font-semibold text-[#0077B6] dark:text-sky-300 max-w-[90px] truncate">
                                  Lihat Foto
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateAnswer(item.id, { photoDataUrl: undefined, photoName: undefined })
                                }
                                aria-label="Hapus foto bukti"
                                className="p-0.5 rounded-full text-rose-500 hover:bg-rose-500/15 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* + Tambah Item Custom */}
              <div className="pt-2">
                {addingGroupId === grp.id ? (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={customDrafts[grp.id] ?? ''}
                      onChange={(e) =>
                        setCustomDrafts((prev) => ({ ...prev, [grp.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomItem(grp.id);
                        }
                      }}
                      placeholder={`Ketik uraian item pemeriksaan kustom untuk ${grp.title}...`}
                      className="liquid-input flex-1 px-4 py-2.5 rounded-full text-xs text-slate-800 dark:text-slate-100"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleAddCustomItem(grp.id)}
                        className="btn-ocean px-4 py-2.5 rounded-full text-xs font-bold cursor-pointer"
                      >
                        Tambahkan
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingGroupId(null)}
                        className="btn-liquid-glass px-4 py-2.5 rounded-full text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingGroupId(grp.id)}
                    className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-[#0077B6] dark:text-sky-300 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>+ Tambah Item Custom</span>
                  </button>
                )}
              </div>
            </section>
          );
        })}
        </motion.div>
      </AnimatePresence>

      {/* Photo Preview Modal */}
      {previewPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] flex items-center justify-center p-4"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-md"
            onClick={() => setPreviewPhoto(null)}
          />
          <div className="relative z-10 max-w-2xl w-full liquid-glass-strong rounded-[32px] p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-bold text-[#0B2C5F] dark:text-white truncate">
                {previewPhoto.caption}
              </p>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="w-9 h-9 rounded-full btn-liquid-glass inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewPhoto.url}
              alt="Foto Bukti Lapangan"
              className="w-full max-h-[70vh] object-contain rounded-[24px] bg-black/5"
            />
          </div>
        </div>
      )}
    </div>
  );
}
