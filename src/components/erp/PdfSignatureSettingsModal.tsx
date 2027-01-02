import {
  Check,
  Eraser,
  FileText,
  ImagePlus,
  Layout,
  PenTool,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  autoTrimCanvasToDataUrl,
  loadPdfSignatureConfig,
  PDF_SIGNATURE_STORAGE_KEY,
  removeWhiteBackgroundFromDataUrl,
  resetPdfSignatureConfig,
  savePdfSignatureConfig,
  type PdfSignatureConfig,
  type SignatureSlotConfig,
} from '../../utils/pdfSignatureSettings';
import { KV_UPDATED_EVENT } from '../../utils/realtimeSync';

interface PdfSignatureSettingsModalProps {
  open: boolean;
  onClose: () => void;
  activeDivisionTitle?: string;
  activeOfficerName?: string;
  onSaved?: (config: PdfSignatureConfig) => void;
}

type StrokePoint = { x: number; y: number };
type InkStroke = { color: string; width: number; points: StrokePoint[] };

interface SignatureSlotEditorProps {
  title: string;
  subtitle: string;
  slot: SignatureSlotConfig;
  onChange: (next: SignatureSlotConfig) => void;
}

function SignatureSlotEditor({
  title,
  subtitle,
  slot,
  onChange,
}: SignatureSlotEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const currentStrokeRef = useRef<InkStroke | null>(null);

  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [inkColor, setInkColor] = useState<'#0F172A' | '#1E3A8A'>('#0F172A');
  const [lineWidth, setLineWidth] = useState<1.5 | 2.5 | 4>(2.5);
  const [processingUpload, setProcessingUpload] = useState(false);
  const [appliedToast, setAppliedToast] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const redrawCanvas = useCallback((strokeList: InkStroke[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 420;
    const height = 152;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    for (const s of strokeList) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (s.points.length === 1) {
        ctx.beginPath();
        ctx.arc(s.points[0].x, s.points[0].y, s.width / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length - 1; i += 1) {
          const midX = (s.points[i].x + s.points[i + 1].x) / 2;
          const midY = (s.points[i].y + s.points[i + 1].y) / 2;
          ctx.quadraticCurveTo(s.points[i].x, s.points[i].y, midX, midY);
        }
        const last = s.points[s.points.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
      ctx.restore();
    }
  }, []);

  useEffect(() => {
    if (slot.mode === 'draw') {
      redrawCanvas(strokes);
    }
  }, [slot.mode, strokes, redrawCanvas]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    const stroke: InkStroke = { color: inkColor, width: lineWidth, points: [pt] };
    currentStrokeRef.current = stroke;
    drawingRef.current = true;
    redrawCanvas([...strokes, stroke]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !currentStrokeRef.current) return;
    const pt = getCanvasPoint(e);
    currentStrokeRef.current.points.push(pt);
    redrawCanvas([...strokes, currentStrokeRef.current]);
  };

  const handlePointerUp = () => {
    if (!drawingRef.current || !currentStrokeRef.current) return;
    const finished = currentStrokeRef.current;
    drawingRef.current = false;
    currentStrokeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
  };

  const handleUndo = () => {
    setStrokes((prev) => prev.slice(0, -1));
  };

  const handleClearCanvas = () => {
    setStrokes([]);
    onChange({ ...slot, rawImage: '', processedImage: '' });
  };

  const handleApplyDrawnSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    redrawCanvas(strokes);
    const trimmed = autoTrimCanvasToDataUrl(canvas, 12);
    if (!trimmed) return;
    onChange({
      ...slot,
      mode: 'draw',
      rawImage: trimmed,
      processedImage: trimmed,
    });
    setAppliedToast(true);
    window.setTimeout(() => setAppliedToast(false), 1800);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    if (!file.type.startsWith('image/')) {
      setUploadError('Tanda tangan harus berupa file gambar (PNG/JPG/WEBP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('Ukuran gambar tanda tangan asli melebihi 5 MB. Gunakan gambar dengan ukuran lebih kecil.');
      return;
    }
    setProcessingUpload(true);
    try {
      const originalDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Gagal membaca gambar'));
        reader.readAsDataURL(file);
      });
      // Kecilkan gambar asli yang disimpan (rawImage ikut tersinkron ke
      // cloud) ke maks. 900px agar konfigurasi TTD tidak membengkak;
      // hasil olahan tetap bisa dibuat ulang dari rawImage ini.
      const dataUrl = await new Promise<string>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 900;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          if (scale >= 1 && originalDataUrl.length <= 700_000) {
            resolve(originalDataUrl);
            return;
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(originalDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => resolve(originalDataUrl);
        img.src = originalDataUrl;
      });
      if (dataUrl.length > 1_400_000) {
        setUploadError('Gambar tanda tangan setelah dikecilkan masih terlalu besar. Gunakan gambar yang lebih sederhana/kecil.');
        return;
      }
      const processed = slot.removeWhiteBg
        ? await removeWhiteBackgroundFromDataUrl(dataUrl)
        : dataUrl;
      onChange({
        ...slot,
        mode: 'upload',
        rawImage: dataUrl,
        processedImage: processed,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Gagal memproses gambar tanda tangan.');
    } finally {
      setProcessingUpload(false);
    }
  };

  const handleToggleRemoveWhite = async (nextVal: boolean) => {
    if (!slot.rawImage) {
      onChange({ ...slot, removeWhiteBg: nextVal });
      return;
    }
    setProcessingUpload(true);
    try {
      const processed = nextVal
        ? await removeWhiteBackgroundFromDataUrl(slot.rawImage)
        : slot.rawImage;
      onChange({
        ...slot,
        removeWhiteBg: nextVal,
        processedImage: processed,
      });
    } finally {
      setProcessingUpload(false);
    }
  };

  const previewUrl = slot.processedImage || slot.rawImage;

  return (
    <div className="liquid-glass rounded-[28px] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">{title}</h3>
          <p className="text-[11px] text-slate-600 dark:text-slate-300">{subtitle}</p>
        </div>

        {/* Capsule Segmented Control: Upload Gambar vs Gambar di Layar */}
        <div className="inline-flex items-center gap-1 p-1 rounded-full glass-sunken">
          <button
            type="button"
            onClick={() => onChange({ ...slot, mode: 'upload' })}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              slot.mode === 'upload'
                ? 'glass-pill-active'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#0B2C5F]'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Gambar</span>
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...slot, mode: 'draw' })}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              slot.mode === 'draw'
                ? 'glass-pill-active'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#0B2C5F]'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>Gambar di Layar</span>
          </button>
        </div>
      </div>

      {slot.mode === 'upload' ? (
        <div className="space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileUpload}
            className="hidden"
          />
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={processingUpload}
                className="btn-ocean inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{slot.rawImage ? 'Ganti Gambar' : 'Pilih File PNG / JPG / WEBP'}</span>
              </button>
              {slot.rawImage && (
                <button
                  type="button"
                  onClick={() => onChange({ ...slot, rawImage: '', processedImage: '' })}
                  className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus</span>
                </button>
              )}
            </div>

            {/* Toggle Pembersih Latar Putih Otomatis */}
            <label className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full glass-sunken text-xs font-semibold text-[#0B2C5F] dark:text-sky-100 cursor-pointer select-none">
              <Wand2 className="w-3.5 h-3.5 text-[#00A859]" />
              <span>Hapus Latar Putih</span>
              <input
                type="checkbox"
                checked={slot.removeWhiteBg}
                onChange={(e) => void handleToggleRemoveWhite(e.target.checked)}
                className="accent-[#00A859] w-4 h-4 rounded-full cursor-pointer"
              />
            </label>
          </div>
          {processingUpload && (
            <p className="text-[11px] font-medium text-[#0B4F8A] dark:text-sky-300">
              Memproses transparansi tanda tangan...
            </p>
          )}
          {uploadError && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-300">{uploadError}</p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Pen Controls: Ink Color + Thickness */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
                Tinta:
              </span>
              <button
                type="button"
                onClick={() => setInkColor('#0F172A')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-all ${
                  inkColor === '#0F172A'
                    ? 'bg-[#0F172A] text-white shadow-sm'
                    : 'btn-liquid-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#0F172A] border border-white/60" />
                <span>Hitam</span>
              </button>
              <button
                type="button"
                onClick={() => setInkColor('#1E3A8A')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-all ${
                  inkColor === '#1E3A8A'
                    ? 'bg-[#1E3A8A] text-white shadow-sm'
                    : 'btn-liquid-glass text-slate-700 dark:text-slate-200'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#1E3A8A] border border-white/60" />
                <span>Biru Tinta</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
                Tebal:
              </span>
              {(
                [
                  { label: 'Tipis 1.5px', val: 1.5 },
                  { label: 'Sedang 2.5px', val: 2.5 },
                  { label: 'Tebal 4px', val: 4 },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setLineWidth(opt.val)}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-all ${
                    lineWidth === opt.val
                      ? 'glass-pill-active'
                      : 'btn-liquid-glass text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* High-DPI Drawing Canvas */}
          <div className="relative rounded-[24px] bg-white/85 border-[1.5px] border-white/90 shadow-[inset_0_2px_8px_rgba(15,29,58,0.06)] overflow-hidden">
            <canvas
              ref={canvasRef}
              style={{ height: '152px', touchAction: 'none' }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full block cursor-crosshair touch-none"
            />
            {strokes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                Gambar tanda tangan dengan Mouse, Touchscreen, atau Stylus di area ini
              </div>
            )}
          </div>

          {/* Canvas Actions: Undo, Clear, Apply Auto-Trim */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleUndo}
                disabled={strokes.length === 0}
                className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-45 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={handleClearCanvas}
                className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-300 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Hapus</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleApplyDrawnSignature}
              disabled={strokes.length === 0}
              className="btn-fresh inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold disabled:opacity-45 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{appliedToast ? 'TTD Diterapkan (Auto-Trim)!' : 'Terapkan TTD'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Preview + PDF Height Slider */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center pt-2 border-t border-white/55 dark:border-white/10">
        <div className="sm:col-span-6">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Pratinjau TTD di PDF
          </div>
          <div className="h-20 rounded-[22px] bg-[repeating-conic-gradient(#e2e8f0_0%_25%,#ffffff_0%_50%)] bg-[length:14px_14px] border border-white/80 flex items-center justify-center px-3 overflow-hidden">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={`Pratinjau ${title}`}
                style={{ maxHeight: `${Math.min(68, slot.heightMm * 2.1)}px` }}
                className="max-w-full object-contain"
              />
            ) : (
              <span className="text-[11px] text-slate-400">Belum ada tanda tangan diterapkan</span>
            )}
          </div>
        </div>

        <div className="sm:col-span-6 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#0B2C5F] dark:text-sky-100">
            <span>Tinggi TTD di PDF</span>
            <span className="font-mono tabular-nums px-2.5 py-0.5 rounded-full glass-sunken text-[11px]">
              {slot.heightMm} mm
            </span>
          </div>
          <input
            type="range"
            min={14}
            max={40}
            step={1}
            value={slot.heightMm}
            onChange={(e) => onChange({ ...slot, heightMm: Number(e.target.value) })}
            className="w-full accent-[#00A859] cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 font-mono">
            <span>14 mm (Kompak)</span>
            <span>26 mm (Standar)</span>
            <span>40 mm (Besar)</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PdfSignatureSettingsModal({
  open,
  onClose,
  activeDivisionTitle,
  activeOfficerName,
  onSaved,
}: PdfSignatureSettingsModalProps) {
  const [config, setConfig] = useState<PdfSignatureConfig>(() => loadPdfSignatureConfig());
  const [activeTab, setActiveTab] = useState<'signatures' | 'identity' | 'layout'>('signatures');
  const [savedNotice, setSavedNotice] = useState(false);
  const [remoteNotice, setRemoteNotice] = useState(false);
  const baselineConfigRef = useRef<string>('');
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    if (!open) return;
    const loaded = loadPdfSignatureConfig();
    if (!loaded.reportTitle && activeDivisionTitle) {
      loaded.reportTitle = activeDivisionTitle;
    }
    if (loaded.inspectorName === 'Petugas Pemeriksa GA' && activeOfficerName) {
      loaded.inspectorName = activeOfficerName;
    }
    setConfig(loaded);
    baselineConfigRef.current = JSON.stringify(loaded);
    setSavedNotice(false);
    setRemoteNotice(false);
  }, [open, activeDivisionTitle, activeOfficerName]);

  // Pengaturan TTD PDF dari perangkat lain: segarkan modal yang sedang
  // terbuka hanya bila belum ada editan lokal, agar editan tidak hilang.
  // Bila sedang mengedit, beri tahu bahwa ada versi lebih baru.
  useEffect(() => {
    if (!open) return;
    const onKvUpdated = (e: Event) => {
      const keys = (e as CustomEvent<{ keys?: string[] }>).detail?.keys ?? [];
      if (!keys.includes(PDF_SIGNATURE_STORAGE_KEY)) return;
      const loaded = loadPdfSignatureConfig();
      if (JSON.stringify(configRef.current) === baselineConfigRef.current) {
        if (!loaded.reportTitle && activeDivisionTitle) loaded.reportTitle = activeDivisionTitle;
        if (loaded.inspectorName === 'Petugas Pemeriksa GA' && activeOfficerName) {
          loaded.inspectorName = activeOfficerName;
        }
        setConfig(loaded);
        baselineConfigRef.current = JSON.stringify(loaded);
      } else {
        setRemoteNotice(true);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === PDF_SIGNATURE_STORAGE_KEY) {
        onKvUpdated(
          new CustomEvent(KV_UPDATED_EVENT, { detail: { keys: [PDF_SIGNATURE_STORAGE_KEY] } }),
        );
      }
    };
    const onFocus = () =>
      onKvUpdated(
        new CustomEvent(KV_UPDATED_EVENT, { detail: { keys: [PDF_SIGNATURE_STORAGE_KEY] } }),
      );
    window.addEventListener(KV_UPDATED_EVENT, onKvUpdated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(KV_UPDATED_EVENT, onKvUpdated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
    };
  }, [open, activeDivisionTitle, activeOfficerName]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  if (!open) return null;

  const handleSave = () => {
    savePdfSignatureConfig(config);
    baselineConfigRef.current = JSON.stringify(config);
    setRemoteNotice(false);
    onSaved?.(config);
    setSavedNotice(true);
    window.setTimeout(() => {
      setSavedNotice(false);
      onClose();
    }, 650);
  };

  const handleReset = () => {
    const fresh = resetPdfSignatureConfig();
    if (activeDivisionTitle) fresh.reportTitle = activeDivisionTitle;
    if (activeOfficerName) fresh.inspectorName = activeOfficerName;
    setConfig(fresh);
    baselineConfigRef.current = JSON.stringify(fresh);
    setRemoteNotice(false);
    onSaved?.(fresh);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-settings-modal-title"
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5"
    >
      <div
        className="fixed inset-0 bg-[#071A33]/45 backdrop-blur-md"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-4xl max-h-[92vh] flex flex-col liquid-glass-strong rounded-[34px] overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Modal Header */}
        <div className="px-6 py-4 glass-ocean-header text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 id="pdf-settings-modal-title" className="text-base sm:text-lg font-bold tracking-tight truncate">
              Pengaturan PDF &amp; Tanda Tangan Digital
            </h2>
            <p className="text-xs text-sky-100/90 truncate">
              Edit manual kop dokumen, identitas penanda tangan, tata letak kertas, serta TTD upload/layar
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan PDF"
            className="w-9 h-9 rounded-full bg-white/18 hover:bg-white/30 border border-white/30 inline-flex items-center justify-center text-white cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Capsule Tab Navigation */}
        <div className="px-6 pt-4 pb-2 shrink-0">
          <div className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-full glass-sunken">
            {[
              { id: 'signatures', label: 'Tanda Tangan Digital (2 Slot)', icon: PenTool },
              { id: 'identity', label: 'Kop & Identitas Manual', icon: FileText },
              { id: 'layout', label: 'Tata Letak & Opsi PDF', icon: Layout },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'glass-pill-active'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/40 dark:hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {remoteNotice && (
          <div className="px-6 pt-3">
            <p className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              Pengaturan TTD PDF baru saja diubah dari perangkat lain. Editan Anda di layar ini belum disimpan dan tidak ditimpa; tutup lalu buka kembali untuk melihat versi terbaru, atau simpan untuk memakai versi Anda.
            </p>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-3 space-y-5">
          {activeTab === 'signatures' && (
            <div className="space-y-4">
              <SignatureSlotEditor
                title="Slot 1: Tanda Tangan Petugas Pemeriksa"
                subtitle="Dicetak di sisi kiri bawah dokumen PDF (atas nama petugas pemeriksa)."
                slot={config.slot1}
                onChange={(next) => setConfig((prev) => ({ ...prev, slot1: next }))}
              />
              <SignatureSlotEditor
                title="Slot 2: Tanda Tangan Pejabat Mengetahui / Koordinator GA"
                subtitle="Dicetak di sisi kanan bawah dokumen PDF (atas nama pejabat mengetahui)."
                slot={config.slot2}
                onChange={(next) => setConfig((prev) => ({ ...prev, slot2: next }))}
              />
            </div>
          )}

          {activeTab === 'identity' && (
            <div className="space-y-5">
              {/* Kop Dokumen PDF */}
              <div className="liquid-glass rounded-[28px] p-5 space-y-3.5">
                <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                  Kop Dokumen PDF (Edit Manual Bebas)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Nama Rumah Sakit / Instansi
                    </label>
                    <input
                      type="text"
                      value={config.hospitalName}
                      onChange={(e) => setConfig((p) => ({ ...p, hospitalName: e.target.value }))}
                      placeholder="Mayapada Hospital Kuningan"
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Nama Unit / Departemen
                    </label>
                    <input
                      type="text"
                      value={config.unitName}
                      onChange={(e) => setConfig((p) => ({ ...p, unitName: e.target.value }))}
                      placeholder="GA Operations"
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Alamat Instansi
                    </label>
                    <input
                      type="text"
                      value={config.address}
                      onChange={(e) => setConfig((p) => ({ ...p, address: e.target.value }))}
                      placeholder="Jl. H. R. Rasuna Said Kav. C-18..."
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Judul Laporan PDF (Kosongkan untuk otomatis sesuai bagian)
                    </label>
                    <input
                      type="text"
                      value={config.reportTitle}
                      onChange={(e) => setConfig((p) => ({ ...p, reportTitle: e.target.value }))}
                      placeholder={activeDivisionTitle || 'Laporan Checklist Operasional GA'}
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Nomor Dokumen
                    </label>
                    <input
                      type="text"
                      value={config.documentNumber}
                      onChange={(e) => setConfig((p) => ({ ...p, documentNumber: e.target.value }))}
                      placeholder="FRM-GA-MHKN-001"
                      className="liquid-input w-full px-4 py-2.5 text-xs font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Catatan Kaki (Footer)
                    </label>
                    <input
                      type="text"
                      value={config.footerNote}
                      onChange={(e) => setConfig((p) => ({ ...p, footerNote: e.target.value }))}
                      placeholder="Dokumen Operasional Resmi — Mayapada Hospital Kuningan"
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Identitas Penanda Tangan PDF */}
              <div className="liquid-glass rounded-[28px] p-5 space-y-3.5">
                <h3 className="text-sm font-bold text-[#0B2C5F] dark:text-white">
                  Identitas Penanda Tangan PDF (Edit Manual Lengkap)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Nama Lengkap Petugas Pemeriksa
                    </label>
                    <input
                      type="text"
                      value={config.inspectorName}
                      onChange={(e) => setConfig((p) => ({ ...p, inspectorName: e.target.value }))}
                      placeholder="Nama lengkap pemeriksa"
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Jabatan / NIP Petugas
                    </label>
                    <input
                      type="text"
                      value={config.inspectorTitle}
                      onChange={(e) => setConfig((p) => ({ ...p, inspectorTitle: e.target.value }))}
                      placeholder="Staff Operasional / NIP. 102938"
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Nama Lengkap Pejabat Mengetahui
                    </label>
                    <input
                      type="text"
                      value={config.approverName}
                      onChange={(e) => setConfig((p) => ({ ...p, approverName: e.target.value }))}
                      placeholder="Nama Koordinator / Kepala GA"
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Jabatan / NIP Pejabat Mengetahui
                    </label>
                    <input
                      type="text"
                      value={config.approverTitle}
                      onChange={(e) => setConfig((p) => ({ ...p, approverTitle: e.target.value }))}
                      placeholder="Koordinator General Affairs / NIP. ..."
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Kota &amp; Tanggal Tanda Tangan
                    </label>
                    <input
                      type="text"
                      value={config.signCityDate}
                      onChange={(e) => setConfig((p) => ({ ...p, signCityDate: e.target.value }))}
                      placeholder="Jakarta, 11 Desember 2026"
                      className="liquid-input w-full px-4 py-2.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'layout' && (
            <div className="liquid-glass rounded-[28px] p-5 space-y-5">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0B2C5F] dark:text-white">
                <Sliders className="w-4 h-4 text-[#00A859]" />
                <span>Pengaturan Kertas &amp; Elemen Laporan PDF</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Ukuran Kertas
                  </div>
                  <div className="inline-flex p-1.5 rounded-full glass-sunken gap-1">
                    {(
                      [
                        { id: 'a4', label: 'A4 (210 × 297 mm)' },
                        { id: 'f4', label: 'F4 / Folio (215 × 330 mm)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setConfig((p) => ({ ...p, paperSize: opt.id }))}
                        className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer transition-all ${
                          config.paperSize === opt.id
                            ? 'glass-pill-active'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Orientasi Halaman
                  </div>
                  <div className="inline-flex p-1.5 rounded-full glass-sunken gap-1">
                    {(
                      [
                        { id: 'portrait', label: 'Portrait (Tegak)' },
                        { id: 'landscape', label: 'Landscape (Melebar)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setConfig((p) => ({ ...p, orientation: opt.id }))}
                        className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer transition-all ${
                          config.orientation === opt.id
                            ? 'glass-pill-active'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-white/55 dark:border-white/10">
                {[
                  {
                    key: 'showQrVerification' as const,
                    title: 'Tampilkan QR Code Verifikasi',
                    desc: 'Mencetak QR Code verifikasi digital otomatis pada blok pengesahan PDF.',
                  },
                  {
                    key: 'showComplianceSummary' as const,
                    title: 'Tampilkan Kotak Ringkasan Skor Kepatuhan',
                    desc: 'Menampilkan persentase kepatuhan, total item, jumlah Sesuai, Temuan, dan N/A.',
                  },
                  {
                    key: 'showEvidencePhotos' as const,
                    title: 'Tampilkan Kolom & Lampiran Foto Bukti Temuan',
                    desc: 'Menambahkan kolom status foto pada tabel serta galeri lampiran foto lapangan di PDF.',
                  },
                ].map((toggle) => {
                  const enabled = config[toggle.key];
                  return (
                    <button
                      key={toggle.key}
                      type="button"
                      onClick={() => setConfig((p) => ({ ...p, [toggle.key]: !p[toggle.key] }))}
                      className="w-full text-left p-4 rounded-[24px] glass-sunken flex items-center justify-between gap-4 cursor-pointer hover:bg-white/55 dark:hover:bg-white/10 transition-colors"
                    >
                      <div>
                        <div className="text-xs font-bold text-[#0B2C5F] dark:text-white">
                          {toggle.title}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                          {toggle.desc}
                        </div>
                      </div>
                      <span
                        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                          enabled ? 'bg-[#00A859]' : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                            enabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-white/55 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 shrink-0 bg-white/30 dark:bg-slate-950/35">
          <button
            type="button"
            onClick={handleReset}
            className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Default</span>
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="btn-liquid-glass px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="btn-fresh inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold cursor-pointer"
            >
              {savedNotice ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              <span>{savedNotice ? 'Tersimpan!' : 'Simpan Pengaturan'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
