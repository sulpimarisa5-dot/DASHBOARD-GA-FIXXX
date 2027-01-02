import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  Lock,
  PenTool,
  QrCode,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type {
  SecurityPatrolAreaCategory,
  SecurityPatrolItemEntry,
  SecurityPatrolLogRecord,
  SecurityPatrolPhotoItem,
  SecurityPatrolSession,
} from '../../types/erp';
import { erpApi } from '../../utils/erpApi';
import { formatIsoToDdMmYyyy, getOperationalDateIso } from '../../utils/erpLogic';
import {
  compressImageFileToJpeg,
  type CompressedCameraPhoto,
} from '../../utils/imageCompress';
import {
  getSyncStatus,
  SYNC_STATUS_EVENT,
  type SyncStatusSnapshot,
} from '../../utils/realtimeSync';
import {
  exportSecurityPatrolDailyPdf,
  exportSecurityPatrolMonthlyExcel,
} from '../../utils/securityPatrolExport';
import {
  buildPatrolDocId,
  createEmptyPatrolItems,
  isPatrolValueFinding,
  resolvePatrolAreaByParam,
  SECURITY_PATROL_AREA_CATEGORIES,
  SECURITY_PATROL_AREAS,
  SECURITY_PATROL_REQUIRED_KEYS,
  SECURITY_PATROL_SESSIONS,
  SECURITY_PATROL_TEMPLATE,
} from '../../utils/securityPatrolTemplates';
import { useRemoteRefresh } from '../../utils/useRemoteRefresh';
import { MayapadaDatePicker } from '../ui/MayapadaDatePicker';
import { CameraCaptureModal } from './CameraCaptureModal';
import { QrCodeSvg } from './QrCodeSvg';
import { SignaturePad } from './SignaturePad';

interface SecurityPatrolChecklistPanelProps {
  token: string;
  userName: string;
  onSaved?: () => void | Promise<void>;
  lockedAreaId?: string;
  lockedFloorCode?: string;
  initialSession?: SecurityPatrolSession;
  onBackToFloors?: () => void;
}

type PatrolInteractionMode = 'view' | 'fill';
type PatrolPeriodMode = 'daily' | 'monthly';
type PatrolSessionFilter = SecurityPatrolSession | 'ALL';

const SESSION_CODES: SecurityPatrolSession[] = ['P1', 'P2', 'M1', 'M2'];

const CATEGORY_BADGE_STYLES: Record<SecurityPatrolAreaCategory, string> = {
  'Area Publik': 'bg-sky-500/12 border-sky-400/35 text-sky-900 dark:text-sky-200',
  'Area Pelayanan': 'bg-emerald-500/12 border-emerald-400/35 text-emerald-900 dark:text-emerald-200',
  'Area Berbahaya': 'bg-rose-500/12 border-rose-400/35 text-rose-900 dark:text-rose-200',
  'Area Beresiko': 'bg-amber-500/12 border-amber-400/35 text-amber-900 dark:text-amber-200',
  'Area Terbatas': 'bg-indigo-500/12 border-indigo-400/35 text-indigo-900 dark:text-indigo-200',
};

function getMonthDaysIso(yearMonth: string): string[] {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return [];
  const total = new Date(year, month, 0).getDate();
  return Array.from(
    { length: total },
    (_, i) => `${yStr}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`,
  );
}

function getMonthLabelId(yearMonth: string): string {
  const months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ];
  const [y, m] = yearMonth.split('-');
  return `${months[Number(m) - 1] ?? m} ${y}`;
}

export function SecurityPatrolChecklistPanel({
  token,
  userName,
  onSaved,
  lockedAreaId,
  lockedFloorCode,
  initialSession,
  onBackToFloors,
}: SecurityPatrolChecklistPanelProps) {
  const lockedAreaResolved = useMemo(
    () => resolvePatrolAreaByParam(lockedAreaId) ?? resolvePatrolAreaByParam(lockedFloorCode),
    [lockedAreaId, lockedFloorCode],
  );
  const isAreaLocked = Boolean(lockedAreaResolved);

  const [allLogs, setAllLogs] = useState<SecurityPatrolLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [interactionMode, setInteractionMode] = useState<PatrolInteractionMode>('fill');
  const [periodMode, setPeriodMode] = useState<PatrolPeriodMode>('daily');
  const [logDate, setLogDate] = useState<string>(() => getOperationalDateIso());
  const [selectedAreaId, setSelectedAreaId] = useState<string>(
    () => lockedAreaResolved?.id ?? 'lantai-basement',
  );
  const [selectedSession, setSelectedSession] = useState<SecurityPatrolSession>(
    () => initialSession ?? 'P1',
  );
  const [viewSessionFilter, setViewSessionFilter] = useState<PatrolSessionFilter>('ALL');

  useEffect(() => {
    if (lockedAreaResolved && selectedAreaId !== lockedAreaResolved.id) {
      setSelectedAreaId(lockedAreaResolved.id);
    }
  }, [lockedAreaResolved, selectedAreaId]);

  useEffect(() => {
    if (initialSession) {
      setSelectedSession(initialSession);
    }
  }, [initialSession]);

  // Form draft state (isolated per date + area + sessionCode)
  const [officerName, setOfficerName] = useState<string>(userName || 'Petugas Security');
  const [generalNotes, setGeneralNotes] = useState<string>('');
  const [draftItems, setDraftItems] = useState<SecurityPatrolItemEntry[]>(createEmptyPatrolItems);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string>('');
  const [signatureName, setSignatureName] = useState<string>(userName || 'Petugas Security');
  const [isDirty, setIsDirty] = useState(false);

  // Sync, feedback, modals
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(() => getSyncStatus());
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cameraTargetKey, setCameraTargetKey] = useState<string | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<{ src: string; label: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetKeyRef = useRef<string | null>(null);

  const activeArea = useMemo(
    () =>
      SECURITY_PATROL_AREAS.find((a) => a.id === selectedAreaId) ?? SECURITY_PATROL_AREAS[0],
    [selectedAreaId],
  );

  const activeDocId = useMemo(
    () => buildPatrolDocId(logDate, activeArea.id, selectedSession),
    [logDate, activeArea.id, selectedSession],
  );

  const loadLogs = useCallback(async () => {
    try {
      const res = await erpApi.getSecurityPatrolLogs(token);
      setAllLogs(res.records ?? []);
    } catch {
      // Keep local view intact if transient error occurs
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  // Listen to real-time sync status (Firestore + BroadcastChannel + Offline queue)
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<SyncStatusSnapshot>).detail;
      if (detail) setSyncStatus(detail);
    };
    window.addEventListener(SYNC_STATUS_EVENT, handler);
    return () => window.removeEventListener(SYNC_STATUS_EVENT, handler);
  }, []);

  // Auto-refresh on remote Firestore / BroadcastChannel changes when draft is clean
  useRemoteRefresh(
    async () => {
      await loadLogs();
    },
    { canRefresh: () => !isDirty && !saving && !cameraTargetKey },
  );

  // Sync logs for currently selected date + area across all 4 sessions
  const logsBySession = useMemo(() => {
    const map: Partial<Record<SecurityPatrolSession, SecurityPatrolLogRecord>> = {};
    for (const s of SESSION_CODES) {
      const docId = buildPatrolDocId(logDate, activeArea.id, s);
      const found = allLogs.find((r) => r.id === docId);
      if (found) map[s] = found;
    }
    return map;
  }, [allLogs, logDate, activeArea.id]);

  // Hydrate draft state whenever activeDocId changes (unless editing?)
  useEffect(() => {
    const existing = logsBySession[selectedSession];
    if (existing) {
      const empty = createEmptyPatrolItems();
      const merged = empty.map((tplItem) => {
        const saved = existing.items.find((i) => i.key === tplItem.key);
        return saved ? { ...tplItem, ...saved, photos: saved.photos ?? [] } : tplItem;
      });
      setDraftItems(merged);
      setOfficerName(existing.officerName || userName || 'Petugas Security');
      setGeneralNotes(existing.generalNotes || '');
      setSignatureDataUrl(existing.signatureDataUrl || '');
      setSignatureName(existing.signatureName || existing.officerName || userName || 'Petugas Security');
    } else {
      setDraftItems(createEmptyPatrolItems());
      setOfficerName(userName || 'Petugas Security');
      setGeneralNotes('');
      setSignatureDataUrl('');
      setSignatureName(userName || 'Petugas Security');
    }
    setIsDirty(false);
    setError(null);
  }, [activeDocId, logsBySession, selectedSession, userName]);

  const draftItemMap = useMemo(() => {
    const m = new Map<string, SecurityPatrolItemEntry>();
    draftItems.forEach((item) => m.set(item.key, item));
    return m;
  }, [draftItems]);

  const metrics = useMemo(() => {
    const totalRequired = SECURITY_PATROL_REQUIRED_KEYS.length;
    const filledRequired = SECURITY_PATROL_REQUIRED_KEYS.filter((k) =>
      Boolean(draftItemMap.get(k)?.value?.trim()),
    ).length;
    const findingsCount = draftItems.filter((it) => it.isFinding).length;
    const completenessPct = totalRequired > 0 ? Math.round((filledRequired / totalRequired) * 100) : 0;
    return { totalRequired, filledRequired, findingsCount, completenessPct };
  }, [draftItems, draftItemMap]);

  const updateDraftItem = (
    key: string,
    patch: Partial<SecurityPatrolItemEntry>,
  ) => {
    setDraftItems((prev) =>
      prev.map((it) => {
        if (it.key !== key) return it;
        const nextVal = patch.value !== undefined ? patch.value : it.value;
        const isFinding =
          patch.value !== undefined ? isPatrolValueFinding(key, nextVal) : it.isFinding;
        return { ...it, ...patch, value: nextVal, isFinding };
      }),
    );
    setIsDirty(true);
    setError(null);
    setNotice(null);
  };

  const appendPhotoToItem = (key: string, photo: CompressedCameraPhoto) => {
    const entry: SecurityPatrolPhotoItem = {
      id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: photo.fileName,
      dataUrl: photo.dataUrl,
      capturedAt: new Date().toISOString(),
    };
    setDraftItems((prev) =>
      prev.map((it) =>
        it.key === key ? { ...it, photos: [...(it.photos ?? []), entry] } : it,
      ),
    );
    setIsDirty(true);
    setError(null);
  };

  const removePhotoFromItem = (key: string, photoId: string) => {
    setDraftItems((prev) =>
      prev.map((it) =>
        it.key === key
          ? { ...it, photos: (it.photos ?? []).filter((p) => p.id !== photoId) }
          : it,
      ),
    );
    setIsDirty(true);
  };

  const handleOpenFileUpload = (key: string) => {
    uploadTargetKeyRef.current = key;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetKey = uploadTargetKeyRef.current;
    e.target.value = '';
    if (!file || !targetKey) return;
    try {
      const compressed = await compressImageFileToJpeg(file, `patrol_${selectedSession}`, 1280, 280_000);
      appendPhotoToItem(targetKey, compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengompresi foto bukti.');
    }
  };

  const handleSaveSession = async () => {
    if (interactionMode === 'view') {
      setInteractionMode('fill');
      return;
    }

    setError(null);
    setNotice(null);

    if (metrics.filledRequired < metrics.totalRequired) {
      setError(
        `Masih ada ${metrics.totalRequired - metrics.filledRequired} item pemeriksaan wajib yang belum diisi pada Sesi ${selectedSession}.`,
      );
      return;
    }

    // Validate findings require both note and photo evidence
    const incompleteFindings = draftItems.filter(
      (it) => it.isFinding && (!it.note.trim() || (it.photos?.length ?? 0) === 0),
    );
    if (incompleteFindings.length > 0) {
      const first = incompleteFindings[0];
      const missing: string[] = [];
      if (!first.note.trim()) missing.push('keterangan temuan');
      if ((first.photos?.length ?? 0) === 0) missing.push('bukti foto');
      setError(
        `Item temuan "${first.label}" wajib dilengkapi ${missing.join(' dan ')} sebelum disimpan.`,
      );
      return;
    }

    if (!signatureDataUrl) {
      setError(`Tanda Tangan Digital Petugas Patroli wajib diisi untuk menyimpan Sesi ${selectedSession}.`);
      return;
    }

    const nowIso = new Date().toISOString();
    const record: SecurityPatrolLogRecord = {
      id: activeDocId,
      logDate,
      areaId: activeArea.id,
      areaName: activeArea.name,
      sessionCode: selectedSession,
      officerName: officerName.trim() || userName || 'Petugas Security',
      generalNotes: generalNotes.trim(),
      items: draftItems,
      signatureDataUrl,
      signatureName: signatureName.trim() || officerName.trim() || userName || 'Petugas Security',
      signedAt: nowIso,
      status: metrics.findingsCount > 0 ? 'Temuan' : 'Terisi',
      findingsCount: metrics.findingsCount,
      filledCount: metrics.filledRequired,
      totalRequiredCount: metrics.totalRequired,
      completenessPct: metrics.completenessPct,
      createdAt: logsBySession[selectedSession]?.createdAt || nowIso,
      updatedAt: nowIso,
      updatedAtMs: Date.now(),
    };

    // Optimistic UI update
    setAllLogs((prev) => {
      const idx = prev.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        const clone = prev.slice();
        clone[idx] = record;
        return clone;
      }
      return [record, ...prev];
    });

    setSaving(true);
    try {
      await erpApi.saveSecurityPatrolLog(token, record);
      setIsDirty(false);
      setNotice(
        `Checklist Patroli Keamanan ${activeArea.name} — Sesi ${selectedSession} (${formatIsoToDdMmYyyy(logDate)}) berhasil disimpan & disinkronkan.`,
      );
      if (onSaved) await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan checklist patroli.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    setError(null);
    try {
      await exportSecurityPatrolDailyPdf({
        area: activeArea,
        logDate,
        logsBySession,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file PDF patroli harian.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportExcel = () => {
    setError(null);
    try {
      exportSecurityPatrolMonthlyExcel({
        area: activeArea,
        yearMonth: logDate.slice(0, 7),
        allLogs,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file Excel rekap bulanan.');
    }
  };

  const visibleSessions: SecurityPatrolSession[] = useMemo(() => {
    if (interactionMode === 'view' && viewSessionFilter !== 'ALL') {
      return [viewSessionFilter];
    }
    return SESSION_CODES;
  }, [interactionMode, viewSessionFilter]);

  const monthDays = useMemo(() => getMonthDaysIso(logDate.slice(0, 7)), [logDate]);

  const sectionAItems = useMemo(
    () => SECURITY_PATROL_TEMPLATE.filter((t) => t.section === 'A'),
    [],
  );
  const sectionBItems = useMemo(
    () => SECURITY_PATROL_TEMPLATE.filter((t) => t.section === 'B'),
    [],
  );

  const renderSectionRows = (
    sectionCode: 'A' | 'B',
    sectionTitle: string,
    tplItems: typeof SECURITY_PATROL_TEMPLATE,
  ) => (
    <>
      <tr className="bg-gradient-to-r from-[#0A366C]/10 via-[#0A366C]/6 to-[#00A859]/10 dark:from-slate-800/90 dark:to-slate-800/60">
        <td
          colSpan={2 + visibleSessions.length}
          className="px-4 py-2.5 text-xs font-extrabold uppercase tracking-wider text-[#0A366C] dark:text-sky-300"
        >
          {sectionCode}. {sectionTitle}
        </td>
      </tr>
      {tplItems.map((tpl, idx) => {
        const currentEntry = draftItemMap.get(tpl.key);
        const isCurrentFinding = Boolean(currentEntry?.isFinding);
        const isEditable = interactionMode === 'fill';

        return (
          <tr
            key={tpl.key}
            className={`transition-colors ${
              isCurrentFinding
                ? 'bg-rose-50/60 dark:bg-rose-950/20'
                : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/35'
            }`}
          >
            {/* ITEM CHECK */}
            <td className="px-4 py-3 align-top">
              <div className="flex items-start gap-2">
                <span className="text-[11px] font-mono tabular-nums font-bold text-slate-400 mt-0.5 shrink-0 w-5">
                  {idx + 1}.
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-snug">
                    {tpl.label}
                    {tpl.required && <span className="text-rose-500 ml-0.5">*</span>}
                  </div>
                  {tpl.kind === 'choice' && tpl.options && (
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Opsi: {tpl.options.map((o) => o.label).join(' / ')}
                    </div>
                  )}
                </div>
              </div>
            </td>

            {/* Session columns: P1, P2, M1, M2 */}
            {visibleSessions.map((sess) => {
              const isActiveCol = sess === selectedSession && interactionMode === 'fill';
              const savedRec = logsBySession[sess];
              const savedEntry = savedRec?.items.find((i) => i.key === tpl.key);

              // Active edit cell
              if (isActiveCol && isEditable) {
                if (tpl.kind === 'choice' && tpl.options) {
                  return (
                    <td
                      key={sess}
                      className="px-2.5 py-2.5 text-center align-top border-l border-slate-200/70 dark:border-slate-700/70 bg-emerald-50/40 dark:bg-emerald-950/20"
                    >
                      <div className="flex flex-col gap-1.5 min-w-[112px]">
                        {tpl.options.map((opt) => {
                          const active = currentEntry?.value === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => updateDraftItem(tpl.key, { value: opt.value })}
                              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer leading-tight ${
                                active
                                  ? opt.isFinding
                                    ? 'bg-rose-600 border-rose-600 text-white shadow-sm'
                                    : 'bg-[#00A859] border-[#00A859] text-white shadow-sm'
                                  : 'bg-white/90 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#0A366C]/40'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  );
                }

                if (tpl.kind === 'text') {
                  return (
                    <td
                      key={sess}
                      className="px-2.5 py-2.5 align-top border-l border-slate-200/70 dark:border-slate-700/70 bg-emerald-50/40 dark:bg-emerald-950/20"
                    >
                      <input
                        type="text"
                        value={currentEntry?.value ?? ''}
                        onChange={(e) => updateDraftItem(tpl.key, { value: e.target.value })}
                        placeholder={tpl.placeholder}
                        className="w-full min-w-[130px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300/80 dark:border-slate-700 text-[11px] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00A859]/40"
                      />
                    </td>
                  );
                }

                // Photo documentation row
                const photoCount = currentEntry?.photos?.length ?? 0;
                return (
                  <td
                    key={sess}
                    className="px-2.5 py-2.5 text-center align-top border-l border-slate-200/70 dark:border-slate-700/70 bg-emerald-50/40 dark:bg-emerald-950/20"
                  >
                    <span
                      className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold ${
                        photoCount > 0
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                          : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {photoCount > 0 ? `${photoCount} Foto` : 'Opsional'}
                    </span>
                  </td>
                );
              }

              // Read-only / other session summary cell
              if (!savedRec) {
                return (
                  <td
                    key={sess}
                    className="px-2.5 py-2.5 text-center align-middle border-l border-slate-200/70 dark:border-slate-700/70"
                  >
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                      Belum Isi
                    </span>
                  </td>
                );
              }

              if (tpl.kind === 'photo') {
                const count = savedEntry?.photos?.length ?? 0;
                return (
                  <td
                    key={sess}
                    className="px-2.5 py-2.5 text-center align-middle border-l border-slate-200/70 dark:border-slate-700/70"
                  >
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        count > 0
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      {count > 0 ? `${count} Foto` : '-'}
                    </span>
                  </td>
                );
              }

              const val = savedEntry?.value?.trim() || '';
              if (!val) {
                return (
                  <td
                    key={sess}
                    className="px-2.5 py-2.5 text-center align-middle border-l border-slate-200/70 dark:border-slate-700/70"
                  >
                    <span className="text-[11px] text-slate-400">-</span>
                  </td>
                );
              }

              return (
                <td
                  key={sess}
                  className="px-2.5 py-2.5 text-center align-middle border-l border-slate-200/70 dark:border-slate-700/70"
                >
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      savedEntry?.isFinding
                        ? 'bg-rose-500/15 border-rose-500/30 text-rose-700 dark:text-rose-300'
                        : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {val}
                  </span>
                </td>
              );
            })}

            {/* KETERANGAN & BUKTI FOTO (TEMUAN) */}
            <td className="px-3.5 py-2.5 align-top border-l border-slate-200/70 dark:border-slate-700/70 min-w-[240px]">
              {isEditable && (isCurrentFinding || tpl.kind === 'photo') ? (
                <div className="space-y-2">
                  {isCurrentFinding && (
                    <>
                      <input
                        type="text"
                        value={currentEntry?.note ?? ''}
                        onChange={(e) => updateDraftItem(tpl.key, { note: e.target.value })}
                        placeholder="Wajib: Jelaskan temuan..."
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-[11px] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/30"
                      />
                      <input
                        type="text"
                        value={currentEntry?.followUp ?? ''}
                        onChange={(e) => updateDraftItem(tpl.key, { followUp: e.target.value })}
                        placeholder="Tindak lanjut sementara (opsional)..."
                        className="w-full px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none"
                      />
                    </>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCameraTargetKey(tpl.key)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0A366C] hover:bg-[#0B4F8A] text-white text-[10px] font-bold cursor-pointer"
                    >
                      <Camera className="w-3 h-3" />
                      Kamera
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenFileUpload(tpl.key)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer"
                    >
                      <ImagePlus className="w-3 h-3" />
                      Unggah Foto
                    </button>
                    {isCurrentFinding && (currentEntry?.photos?.length ?? 0) === 0 && (
                      <span className="text-[10px] font-bold text-rose-600">
                        * Foto wajib
                      </span>
                    )}
                  </div>
                  {(currentEntry?.photos?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {currentEntry!.photos.map((ph) => (
                        <div key={ph.id} className="relative group">
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxPhoto({ src: ph.dataUrl, label: `${tpl.label} (${selectedSession})` })
                            }
                            className="block w-12 h-12 rounded-lg overflow-hidden border border-slate-300 dark:border-slate-600 shadow-sm cursor-pointer"
                          >
                            <img src={ph.dataUrl} alt={ph.name} className="w-full h-full object-cover" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removePhotoFromItem(tpl.key, ph.id)}
                            aria-label="Hapus foto"
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center shadow cursor-pointer"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {visibleSessions.map((sess) => {
                    const entry = logsBySession[sess]?.items.find((i) => i.key === tpl.key);
                    if (!entry || (!entry.note && !entry.followUp && !entry.photos?.length)) {
                      return null;
                    }
                    return (
                      <div
                        key={sess}
                        className="rounded-lg bg-slate-100/80 dark:bg-slate-800/70 px-2 py-1.5 text-[11px] space-y-1"
                      >
                        <div className="font-bold text-[#0A366C] dark:text-sky-300">
                          Sesi {sess}
                        </div>
                        {entry.note && <div className="text-slate-700 dark:text-slate-200">{entry.note}</div>}
                        {entry.followUp && (
                          <div className="text-[10px] text-emerald-700 dark:text-emerald-300">
                            TL: {entry.followUp}
                          </div>
                        )}
                        {entry.photos?.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {entry.photos.map((ph) => (
                              <button
                                key={ph.id}
                                type="button"
                                onClick={() =>
                                  setLightboxPhoto({ src: ph.dataUrl, label: `${tpl.label} (Sesi ${sess})` })
                                }
                                className="w-10 h-10 rounded-md overflow-hidden border border-slate-300 dark:border-slate-600 cursor-pointer"
                              >
                                <img src={ph.dataUrl} alt={ph.name} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {visibleSessions.every((sess) => {
                    const entry = logsBySession[sess]?.items.find((i) => i.key === tpl.key);
                    return !entry || (!entry.note && !entry.followUp && !entry.photos?.length);
                  }) && <span className="text-[11px] text-slate-400">-</span>}
                </div>
              )}
            </td>
          </tr>
        );
      })}
    </>
  );

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* ==================== 1. HEADER, BREADCRUMB & CONTROLS ==================== */}
      <div className="rounded-3xl bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-white/75 dark:border-white/15 shadow-[0_12px_32px_-12px_rgba(10,54,108,0.18)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400"
            >
              {onBackToFloors ? (
                <button
                  type="button"
                  onClick={onBackToFloors}
                  className="hover:text-[#0A366C] dark:hover:text-emerald-300 hover:underline underline-offset-2 cursor-pointer"
                >
                  Security
                </button>
              ) : (
                <span>Security</span>
              )}
              <ChevronRight className="w-3 h-3" />
              {onBackToFloors ? (
                <button
                  type="button"
                  onClick={onBackToFloors}
                  className="hover:text-[#0A366C] dark:hover:text-emerald-300 hover:underline underline-offset-2 cursor-pointer"
                >
                  Patroli Keamanan
                </button>
              ) : (
                <span>Patroli Keamanan</span>
              )}
              <ChevronRight className="w-3 h-3" />
              <span className="text-[#0A366C] dark:text-emerald-300 font-bold">
                {activeArea.name} ({activeArea.qrCode})
              </span>
            </nav>
            <div className="flex flex-wrap items-center gap-2.5">
              {onBackToFloors && (
                <button
                  type="button"
                  onClick={onBackToFloors}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 text-xs font-bold text-[#0A366C] dark:text-white shadow-sm hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer transition-all"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Pilih Lantai
                </button>
              )}
              <h1 className="font-display text-lg sm:text-xl font-extrabold text-[#0A366C] dark:text-white tracking-tight">
                Checklist Patroli Keamanan
              </h1>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Monitoring fasilitas, lingkungan, dan keamanan area multi-sesi (P1, P2, M1, M2) secara real-time lintas perangkat.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#0A366C] to-[#0B4F8A] hover:brightness-110 disabled:opacity-60 text-white text-xs font-bold shadow-[0_6px_14px_-6px_rgba(10,54,108,0.45)] cursor-pointer transition-all"
            >
              <FileText className="w-3.5 h-3.5" />
              {exportingPdf ? 'Menyiapkan PDF...' : 'Export to PDF'}
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00A859] hover:bg-emerald-600 text-white text-xs font-bold shadow-[0_6px_14px_-6px_rgba(0,168,89,0.45)] cursor-pointer transition-all"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export to Excel
            </button>
          </div>
        </div>

        {/* Control Toolbar: Mode Melihat/Mengisi | Harian/Bulanan | Date Picker */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Mode Toggle: Melihat / Mengisi */}
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-slate-100/90 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 shadow-[inset_0_2px_4px_rgba(10,54,108,0.08)]">
              <button
                type="button"
                onClick={() => setInteractionMode('view')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-all ${
                  interactionMode === 'view'
                    ? 'bg-gradient-to-r from-[#0A366C] to-[#00A859] text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-[#0A366C]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Melihat
              </button>
              <button
                type="button"
                onClick={() => setInteractionMode('fill')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-all ${
                  interactionMode === 'fill'
                    ? 'bg-gradient-to-r from-[#0A366C] to-[#00A859] text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-[#0A366C]'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                Mengisi
              </button>
            </div>

            {/* Period Toggle: Harian / Bulanan */}
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-slate-100/90 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 shadow-[inset_0_2px_4px_rgba(10,54,108,0.08)]">
              <button
                type="button"
                onClick={() => setPeriodMode('daily')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-all ${
                  periodMode === 'daily'
                    ? 'bg-white dark:bg-slate-800 text-[#0A366C] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Harian
              </button>
              <button
                type="button"
                onClick={() => setPeriodMode('monthly')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-all ${
                  periodMode === 'monthly'
                    ? 'bg-white dark:bg-slate-800 text-[#0A366C] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Bulanan
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="w-4 h-4 text-[#0A366C] dark:text-sky-300" />
            <span className="text-xs font-bold text-[#0A366C] dark:text-slate-200 tabular-nums">
              {periodMode === 'daily'
                ? formatIsoToDdMmYyyy(logDate)
                : getMonthLabelId(logDate.slice(0, 7))}
            </span>
            <MayapadaDatePicker
              aria-label="Pilih Tanggal Patroli Keamanan"
              value={logDate}
              onChange={(val) => {
                if (val) setLogDate(val);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300/80 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* Feedback Notices */}
      {error && (
        <div
          role="alert"
          className="rounded-2xl px-4 py-3 bg-rose-500/12 border border-rose-500/35 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-2xl px-4 py-3 bg-emerald-500/12 border border-emerald-500/35 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {/* ==================== 2. KARTU PATROLI KEAMANAN AREA ==================== */}
      <div className="rounded-3xl overflow-hidden bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl border border-white/75 dark:border-white/15 shadow-[0_14px_38px_-14px_rgba(10,54,108,0.22)]">
        {/* Gradient Navy-Emerald Banner */}
        <div className="relative bg-gradient-to-r from-[#0A366C] via-[#0B4F8A] to-[#00A859] p-5 text-white">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md border border-white/35 flex items-center justify-center shrink-0 shadow-[inset_0_1px_1px_rgba(255,255,255,0.5)]">
                <ShieldCheck className="w-6 h-6 text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight">
                    Kartu Patroli Keamanan Area
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                      syncStatus.online
                        ? 'bg-emerald-400/20 border-emerald-200/50 text-white'
                        : 'bg-amber-400/25 border-amber-200/50 text-amber-50'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        syncStatus.online ? 'bg-emerald-300' : 'bg-amber-300'
                      }`}
                    />
                    {syncStatus.syncing
                      ? 'Menyinkronkan...'
                      : syncStatus.online
                        ? 'Live Sync Connected'
                        : `Offline (${syncStatus.pendingCount} antrean)`}
                  </span>
                </div>
                <p className="text-xs text-white/90 mt-0.5">
                  Mayapada Hospital Kuningan · {activeArea.name} · Kode QR: {activeArea.qrCode}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setQrModalOpen(true)}
              aria-label={`QR Code Area ${activeArea.name}`}
              title="Klik untuk memperbesar QR Area Patroli"
              className="w-16 h-16 aspect-square p-1.5 rounded-xl bg-white/95 hover:bg-white shadow-lg border border-white/90 flex items-center justify-center shrink-0 cursor-pointer transition-transform hover:scale-105"
            >
              <QrCodeSvg
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/?patrolArea=${encodeURIComponent(activeArea.id)}&date=${encodeURIComponent(logDate)}`}
                size={52}
              />
            </button>
          </div>
        </div>

        {/* Metadata Grid + Ruangan Terdiri */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-3">
              <div className="flex items-center justify-between gap-1.5 mb-1">
                <label
                  htmlFor="patrol-area-select"
                  className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  Area Patroli
                </label>
                {isAreaLocked && (
                  <span className="inline-flex items-center gap-1 text-[9px] font-extrabold text-[#0A366C] dark:text-emerald-300">
                    <Lock className="w-2.5 h-2.5" />
                    Terkunci
                  </span>
                )}
              </div>
              {isAreaLocked ? (
                <div className="w-full bg-white/95 dark:bg-slate-900 border border-[#0A366C]/20 dark:border-emerald-400/25 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#0A366C] dark:text-white truncate">
                    {activeArea.name}
                  </span>
                  <span className="font-mono text-[10px] font-bold text-[#00A859] dark:text-emerald-300 shrink-0">
                    {activeArea.qrCode}
                  </span>
                </div>
              ) : (
                <select
                  id="patrol-area-select"
                  value={selectedAreaId}
                  onChange={(e) => setSelectedAreaId(e.target.value)}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-300/80 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-[#0A366C] dark:text-white cursor-pointer"
                >
                  {SECURITY_PATROL_AREAS.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-3">
              <label
                htmlFor="patrol-officer-input"
                className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1"
              >
                Petugas Shift {selectedSession}
              </label>
              <input
                id="patrol-officer-input"
                type="text"
                disabled={interactionMode === 'view'}
                value={officerName}
                onChange={(e) => {
                  setOfficerName(e.target.value);
                  setSignatureName(e.target.value);
                  setIsDirty(true);
                }}
                className="w-full bg-white dark:bg-slate-900 border border-slate-300/80 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 dark:text-white disabled:opacity-75"
              />
            </div>

            <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-3">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Sesi Patroli
              </span>
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#00A859]" />
                <span className="text-xs font-extrabold text-[#0A366C] dark:text-white">
                  {SECURITY_PATROL_SESSIONS.find((s) => s.code === selectedSession)?.label}
                </span>
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                {SECURITY_PATROL_SESSIONS.find((s) => s.code === selectedSession)?.windowLabel} WIB
              </span>
            </div>

            <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-3">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Tanggal &amp; Kelengkapan
              </span>
              <div className="text-xs font-extrabold text-[#0A366C] dark:text-white tabular-nums">
                {formatIsoToDdMmYyyy(logDate)}
              </div>
              <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                {metrics.filledRequired}/{metrics.totalRequired} item wajib ({metrics.completenessPct}%)
              </span>
            </div>
          </div>

          {/* Ruangan Terdiri — 5 Kategori */}
          <div className="space-y-2">
            <span className="block text-[11px] font-extrabold uppercase tracking-wider text-[#0A366C] dark:text-sky-300">
              Ruangan Terdiri — {activeArea.floorLabel}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {SECURITY_PATROL_AREA_CATEGORIES.map((cat) => (
                <div
                  key={cat}
                  className={`rounded-xl border p-2.5 space-y-1 ${CATEGORY_BADGE_STYLES[cat]}`}
                >
                  <div className="text-[11px] font-extrabold">{cat}</div>
                  <ul className="space-y-0.5 text-[10px] leading-snug opacity-90">
                    {(activeArea.roomsByCategory[cat] ?? []).map((room) => (
                      <li key={room}>• {room}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ==================== 3. SESSION SELECTOR P1 / P2 / M1 / M2 ==================== */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-white/75 dark:border-white/15 p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[#0A366C] dark:text-slate-200 px-1">
            Sesi Patroli:
          </span>
          {SECURITY_PATROL_SESSIONS.map((s) => {
            const saved = logsBySession[s.code];
            const active =
              interactionMode === 'view'
                ? viewSessionFilter === s.code
                : selectedSession === s.code;
            return (
              <button
                key={s.code}
                type="button"
                onClick={() => {
                  setSelectedSession(s.code);
                  if (interactionMode === 'view') {
                    setViewSessionFilter(s.code);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer border ${
                  active
                    ? 'bg-gradient-to-r from-[#0A366C] to-[#00A859] text-white border-transparent shadow-md'
                    : saved?.status === 'Temuan'
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 border-rose-300/70'
                      : saved?.status === 'Terisi'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-200 border-emerald-300/70'
                        : 'bg-white/90 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#0A366C]/40'
                }`}
              >
                <span>{s.code}</span>
                <span className={`text-[10px] font-semibold ${active ? 'text-white/85' : 'opacity-75'}`}>
                  ({saved ? saved.status : 'Belum Isi'})
                </span>
              </button>
            );
          })}
          {interactionMode === 'view' && (
            <button
              type="button"
              onClick={() => setViewSessionFilter('ALL')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                viewSessionFilter === 'ALL'
                  ? 'bg-[#0A366C] text-white border-transparent shadow-sm'
                  : 'bg-white/90 dark:bg-slate-800 text-[#0A366C] dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              Semua Sesi
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] font-bold">
          <span className="px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
            {SESSION_CODES.filter((s) => Boolean(logsBySession[s])).length}/4 Sesi Terisi
          </span>
          {metrics.findingsCount > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/25">
              {metrics.findingsCount} Temuan Sesi {selectedSession}
            </span>
          )}
        </div>
      </div>

      {/* ==================== 4. DAILY MULTI-SHIFT TABLE OR MONTHLY MATRIX ==================== */}
      {periodMode === 'daily' ? (
        <div className="rounded-3xl overflow-hidden bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl border border-white/75 dark:border-white/15 shadow-[0_12px_36px_-14px_rgba(10,54,108,0.18)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[960px]">
              <thead>
                <tr className="bg-gradient-to-r from-[#0A366C] via-[#0B4F8A] to-[#00A859] text-white">
                  <th className="px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider w-[26%]">
                    ITEM CHECK
                  </th>
                  {visibleSessions.map((sess) => {
                    const meta = SECURITY_PATROL_SESSIONS.find((s) => s.code === sess)!;
                    const rec = logsBySession[sess];
                    const isActive = sess === selectedSession && interactionMode === 'fill';
                    return (
                      <th
                        key={sess}
                        onClick={() => setSelectedSession(sess)}
                        className={`px-3 py-3 text-center border-l border-white/20 cursor-pointer transition-all ${
                          isActive ? 'bg-white/20 ring-2 ring-inset ring-white/80' : 'hover:bg-white/10'
                        }`}
                      >
                        <div className="text-xs font-extrabold tracking-wide">{sess}</div>
                        <div className="text-[10px] text-white/85 font-medium whitespace-nowrap">
                          {meta.windowLabel}
                        </div>
                        <div className="mt-1">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[9px] font-bold ${
                              rec?.status === 'Temuan'
                                ? 'bg-rose-500 text-white'
                                : rec?.status === 'Terisi'
                                  ? 'bg-emerald-400 text-[#052e16]'
                                  : 'bg-white/20 text-white'
                            }`}
                          >
                            {rec ? rec.status : 'Belum Isi'}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                  <th className="px-4 py-3.5 text-xs font-extrabold uppercase tracking-wider border-l border-white/20 w-[26%]">
                    KETERANGAN &amp; BUKTI FOTO (TEMUAN)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {loading && allLogs.length === 0 ? (
                  <tr>
                    <td colSpan={2 + visibleSessions.length} className="px-4 py-8 text-center text-xs text-slate-500">
                      Memuat data patroli keamanan...
                    </td>
                  </tr>
                ) : (
                  <>
                    {renderSectionRows('A', 'Pemeriksaan Fasilitas & Lingkungan', sectionAItems)}
                    {renderSectionRows('B', 'Pemeriksaan Keamanan', sectionBItems)}
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Monthly Recap View */
        <div className="rounded-3xl overflow-hidden bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl border border-white/75 dark:border-white/15 shadow-[0_12px_36px_-14px_rgba(10,54,108,0.18)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#0A366C] dark:text-white">
                Rekap Bulanan Patroli Keamanan — {getMonthLabelId(logDate.slice(0, 7))}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Area: {activeArea.name} · Klik tanggal untuk membuka detail atau mengisi checklist harian.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
            <table className="w-full text-xs text-left">
              <thead className="bg-gradient-to-r from-[#0A366C] to-[#00A859] text-white">
                <tr>
                  <th className="px-3.5 py-2.5 font-bold">Tanggal</th>
                  {SESSION_CODES.map((s) => (
                    <th key={s} className="px-3 py-2.5 font-bold text-center">
                      {s}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 font-bold text-center">Sesi Terisi</th>
                  <th className="px-3 py-2.5 font-bold text-center">Total Temuan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {monthDays.map((dayIso) => {
                  const recs = SESSION_CODES.map((s) =>
                    allLogs.find((r) => r.id === buildPatrolDocId(dayIso, activeArea.id, s)),
                  );
                  const filled = recs.filter(Boolean).length;
                  const findings = recs.reduce((acc, r) => acc + (r?.findingsCount ?? 0), 0);
                  return (
                    <tr
                      key={dayIso}
                      onClick={() => {
                        setLogDate(dayIso);
                        setPeriodMode('daily');
                      }}
                      className={`cursor-pointer transition-colors hover:bg-emerald-50/50 dark:hover:bg-slate-800/60 ${
                        dayIso === logDate ? 'bg-sky-50/80 dark:bg-slate-800/50 font-semibold' : ''
                      }`}
                    >
                      <td className="px-3.5 py-2 font-mono tabular-nums text-[#0A366C] dark:text-sky-300 font-bold">
                        {formatIsoToDdMmYyyy(dayIso)}
                      </td>
                      {SESSION_CODES.map((s, idx) => {
                        const r = recs[idx];
                        return (
                          <td key={s} className="px-3 py-2 text-center">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                r?.status === 'Temuan'
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : r?.status === 'Terisi'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                              }`}
                            >
                              {r ? r.status : 'Belum Isi'}
                            </span>
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-center font-mono tabular-nums">{filled}/4</td>
                      <td className="px-3 py-2 text-center font-mono tabular-nums">
                        {findings > 0 ? (
                          <span className="font-bold text-rose-600">{findings}</span>
                        ) : (
                          '0'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== 5. KETERANGAN (OPTIONAL), TTD DIGITAL & SAVE ==================== */}
      {periodMode === 'daily' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Keterangan (Optional) */}
          <div className="lg:col-span-6 rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl border border-white/75 dark:border-white/15 shadow-[0_10px_28px_-12px_rgba(10,54,108,0.16)] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[#0A366C] dark:text-white">
                Keterangan (Optional)
              </h4>
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                Sesi {selectedSession}
              </span>
            </div>
            <textarea
              rows={4}
              disabled={interactionMode === 'view'}
              value={generalNotes}
              onChange={(e) => {
                setGeneralNotes(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Catatan tambahan situasi keamanan, pergantian jaga, atau kondisi khusus area..."
              className="w-full rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 p-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#00A859]/40 disabled:opacity-75"
            />

            {/* Completeness Counter */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-slate-600 dark:text-slate-300">
                  Kelengkapan Item Wajib Sesi {selectedSession}
                </span>
                <span className="font-mono tabular-nums text-[#0A366C] dark:text-emerald-300">
                  {metrics.filledRequired}/{metrics.totalRequired} ({metrics.completenessPct}%)
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden shadow-[inset_0_1px_2px_rgba(10,54,108,0.12)]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0A366C] to-[#00A859] transition-all duration-300"
                  style={{ width: `${metrics.completenessPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* TTD Digital Petugas Patroli */}
          <div className="lg:col-span-6 rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl border border-white/75 dark:border-white/15 shadow-[0_10px_28px_-12px_rgba(10,54,108,0.16)] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-[#0A366C] dark:text-white">
                <PenTool className="w-4 h-4 text-[#00A859]" />
                TTD Digital Petugas Patroli
              </span>
              <span
                className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                  signatureDataUrl
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                {signatureDataUrl ? 'Sudah TTD' : 'Wajib Diisi'}
              </span>
            </div>

            <SignaturePad
              label={`Tanda Tangan Petugas (Sesi ${selectedSession})`}
              value={signatureDataUrl}
              onChange={(val) => {
                setSignatureDataUrl(val);
                setIsDirty(true);
              }}
              disabled={interactionMode === 'view'}
              nameValue={signatureName}
              onNameChange={(val) => {
                setSignatureName(val);
                setIsDirty(true);
              }}
              namePlaceholder="Nama Petugas Patroli"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Dokumen disimpan terpisah per tanggal + area + sesi ({selectedSession}).
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveSession}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0A366C] to-[#00A859] hover:brightness-110 disabled:opacity-60 text-white text-xs font-extrabold shadow-[0_8px_18px_-6px_rgba(10,54,108,0.45),inset_0_1px_1px_rgba(255,255,255,0.45)] cursor-pointer transition-all"
              >
                <Save className="w-4 h-4" />
                {saving
                  ? 'Menyimpan...'
                  : interactionMode === 'view'
                    ? `Buka Mode Mengisi Sesi ${selectedSession}`
                    : `Simpan Checklist ${selectedSession}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Code Area Modal */}
      {qrModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="QR Area Patroli Keamanan"
        >
          <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#0B1528] border border-white/60 dark:border-white/20 shadow-2xl p-6 text-center space-y-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-[#0A366C] dark:text-white">
                <QrCode className="w-4 h-4 text-[#00A859]" />
                QR Area Patroli
              </span>
              <button
                type="button"
                onClick={() => setQrModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 rounded-2xl bg-white border border-slate-200 inline-flex items-center justify-center mx-auto shadow-inner">
              <QrCodeSvg
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/?patrolArea=${encodeURIComponent(activeArea.id)}&date=${encodeURIComponent(logDate)}`}
                size={180}
              />
            </div>
            <div className="space-y-0.5">
              <div className="text-sm font-extrabold text-[#0A366C] dark:text-white">
                {activeArea.name}
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {activeArea.qrCode} · Mayapada Hospital Kuningan
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="max-w-2xl w-full rounded-2xl bg-white dark:bg-slate-900 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <span className="text-xs font-bold text-[#0A366C] dark:text-white">
                {lightboxPhoto.label}
              </span>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-950 flex items-center justify-center">
              <img
                src={lightboxPhoto.src}
                alt={lightboxPhoto.label}
                className="max-h-[70vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* Camera Capture Modal */}
      <CameraCaptureModal
        open={Boolean(cameraTargetKey)}
        title="Ambil Foto Bukti Patroli Keamanan"
        subtitle="Foto otomatis dikompresi untuk sinkronisasi cepat lintas perangkat."
        filePrefix={`patrol_${selectedSession}`}
        onClose={() => setCameraTargetKey(null)}
        onCapture={(photo) => {
          if (cameraTargetKey) {
            appendPhotoToItem(cameraTargetKey, photo);
          }
          setCameraTargetKey(null);
        }}
      />
    </div>
  );
}
