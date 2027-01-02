import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Code2,
  Copy,
  Database,
  FileCode2,
  FileSpreadsheet,
  History,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  GSHEETS_CONFIG_STORAGE_KEY,
  clearGoogleSheetsLogs,
  copyCodeGsToClipboard,
  downloadCodeGsFile,
  downloadMasterExcelWorkbook,
  downloadStandaloneHtmlBackup,
  isValidAppsScriptUrl,
  loadGoogleSheetsConfig,
  loadGoogleSheetsLogs,
  pullAllDataFromGoogleSheets,
  pushAllDataToGoogleSheets,
  saveGoogleSheetsConfig,
  testAndValidateScriptUrl,
  type GoogleSheetsSyncConfig,
  type GoogleSheetsSyncLogEntry,
} from '../../utils/googleSheetsSync';
import { KV_UPDATED_EVENT } from '../../utils/realtimeSync';

interface GoogleSheetsSyncModalProps {
  open: boolean;
  onClose: () => void;
  onDataSynced?: () => void;
}

export function GoogleSheetsSyncModal({
  open,
  onClose,
  onDataSynced,
}: GoogleSheetsSyncModalProps) {
  const [config, setConfig] = useState<GoogleSheetsSyncConfig>(() => loadGoogleSheetsConfig());
  const [urlInput, setUrlInput] = useState(() => loadGoogleSheetsConfig().scriptUrl);
  const [logs, setLogs] = useState<GoogleSheetsSyncLogEntry[]>(() => loadGoogleSheetsLogs());
  const [busyAction, setBusyAction] = useState<'test' | 'push' | 'pull' | 'forcePull' | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const latestCfg = loadGoogleSheetsConfig();
    setConfig(latestCfg);
    setUrlInput(latestCfg.scriptUrl);
    setLogs(loadGoogleSheetsLogs());
    if (latestCfg.lastMessage && latestCfg.lastOk !== null) {
      setStatusBanner({ ok: latestCfg.lastOk, text: latestCfg.lastMessage });
    }
  }, [open]);

  const urlInputRef = useRef(urlInput);
  urlInputRef.current = urlInput;
  const configRef = useRef(config);
  configRef.current = config;

  // Config dari perangkat/tab lain (KV/storage) menyegarkan modal yang
  // terbuka; input URL yang sedang diketik tidak ditimpa.
  useEffect(() => {
    if (!open) return;
    const reload = () => {
      const latest = loadGoogleSheetsConfig();
      const editingUrl = urlInputRef.current !== configRef.current.scriptUrl;
      setConfig(latest);
      if (!editingUrl) setUrlInput(latest.scriptUrl);
      setLogs(loadGoogleSheetsLogs());
    };
    const onKv = (e: Event) => {
      const keys = (e as CustomEvent<{ keys?: string[] }>).detail?.keys ?? [];
      if (keys.includes(GSHEETS_CONFIG_STORAGE_KEY)) reload();
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === GSHEETS_CONFIG_STORAGE_KEY) reload();
    };
    window.addEventListener(KV_UPDATED_EVENT, onKv);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener(KV_UPDATED_EVENT, onKv);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', reload);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const isConfigured = isValidAppsScriptUrl(config.scriptUrl);

  const handleSaveUrl = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      const nextCfg: GoogleSheetsSyncConfig = {
        ...config,
        scriptUrl: '',
        lastMessage: 'URL Web App dikosongkan. Koneksi Google Sheets dinonaktifkan.',
        lastOk: null,
      };
      // Pengosongan URL disengaja: ikut tersinkron agar perangkat lain
      // juga menonaktifkan koneksi.
      saveGoogleSheetsConfig(nextCfg, { syncToCloud: true });
      setConfig(nextCfg);
      setStatusBanner(null);
      showToast('URL Web App dihapus.');
      return;
    }
    if (!isValidAppsScriptUrl(trimmed)) {
      setStatusBanner({
        ok: false,
        text: 'Format URL tidak valid. Pastikan memakai URL Web App Google Apps Script (https://script.google.com/macros/s/.../exec).',
      });
      return;
    }
    const nextCfg: GoogleSheetsSyncConfig = {
      ...config,
      scriptUrl: trimmed,
    };
    saveGoogleSheetsConfig(nextCfg);
    setConfig(nextCfg);
    setStatusBanner({
      ok: true,
      text: 'URL Web App Google Apps Script berhasil disimpan. Klik "Tes & Validasi URL" untuk menguji koneksi.',
    });
    showToast('URL Web App berhasil disimpan.');
  };

  const handleToggleAutoSync = (checked: boolean) => {
    const nextCfg: GoogleSheetsSyncConfig = { ...config, autoSync: checked };
    saveGoogleSheetsConfig(nextCfg);
    setConfig(nextCfg);
    showToast(
      checked
        ? 'Auto-Sync diaktifkan (otomatis sinkron 1,5 detik setelah perubahan data).'
        : 'Auto-Sync dinonaktifkan.',
    );
  };

  const handleDownloadMasterExcel = () => {
    const res = downloadMasterExcelWorkbook();
    showToast(`Berhasil mengunduh ${res.fileName} (${res.sheetCount} sheet · ${res.totalRows} baris).`);
  };

  const handleDownloadCodeGs = () => {
    const name = downloadCodeGsFile();
    showToast(`File ${name} berhasil diunduh.`);
  };

  const handleDownloadHtml = () => {
    const name = downloadStandaloneHtmlBackup();
    showToast(`Arsip snapshot ${name} berhasil diunduh.`);
  };

  const handleCopyCodeGs = async () => {
    const copied = await copyCodeGsToClipboard();
    if (copied) {
      showToast('Kode Code.gs berhasil disalin');
    } else {
      showToast('Gagal menyalin otomatis. Silakan gunakan tombol Unduh Code.gs.');
    }
  };

  const handleTestUrl = async () => {
    const targetUrl = urlInput.trim() || config.scriptUrl;
    setBusyAction('test');
    try {
      const res = await testAndValidateScriptUrl(targetUrl);
      setStatusBanner({ ok: res.ok, text: res.message });
      setConfig(loadGoogleSheetsConfig());
      setLogs(loadGoogleSheetsLogs());
    } finally {
      setBusyAction(null);
    }
  };

  const handlePush = async () => {
    const targetUrl = urlInput.trim() || config.scriptUrl;
    setBusyAction('push');
    try {
      const res = await pushAllDataToGoogleSheets(targetUrl, 'Push ke Sheets');
      setStatusBanner({ ok: res.ok, text: res.message });
      setConfig(loadGoogleSheetsConfig());
      setLogs(loadGoogleSheetsLogs());
    } finally {
      setBusyAction(null);
    }
  };

  const handlePull = async (forceAntiCache: boolean) => {
    const targetUrl = urlInput.trim() || config.scriptUrl;
    setBusyAction(forceAntiCache ? 'forcePull' : 'pull');
    try {
      const res = await pullAllDataFromGoogleSheets(targetUrl, {
        forceAntiCache,
        actionTitle: forceAntiCache ? 'Paksa Tarik (Anti-Cache)' : 'Tarik Data Aktif',
      });
      setStatusBanner({ ok: res.ok, text: res.message });
      setConfig(loadGoogleSheetsConfig());
      setLogs(loadGoogleSheetsLogs());
      // Pull parsial tetap menerapkan sebagian data: UI harus refresh,
      // banner di atas tetap menampilkan kegagalan parsialnya.
      if (res.ok || res.partial) {
        onDataSynced?.();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearLogs = () => {
    clearGoogleSheetsLogs();
    setLogs([]);
    showToast('Riwayat log sinkronisasi dibersihkan.');
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          role="dialog"
          aria-modal="true"
          aria-label="Pengaturan Admin & Database Google Sheets"
          className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
        >
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-md"
            onClick={onClose}
            aria-hidden="true"
          />

          {/* Main iOS 26 Liquid Glass Modal */}
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-4xl max-h-[92vh] flex flex-col liquid-glass-strong rounded-[34px] overflow-hidden text-slate-900 dark:text-slate-100"
          >
            {/* Header */}
            <div className="px-6 py-5 bg-gradient-to-r from-[#0B2C5F] via-[#0E4B8A] to-[#008C4B] text-white flex items-start justify-between gap-4 shrink-0">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-full bg-white/18 border border-white/40 backdrop-blur-xl flex items-center justify-center shrink-0 shadow-inner">
                  <Database className="w-6 h-6 text-white" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-lg sm:text-xl font-extrabold tracking-tight leading-snug truncate">
                    Pengaturan Admin &amp; Database Google Sheets
                  </h2>
                  <p className="text-xs font-semibold text-emerald-200 flex items-center gap-1.5 mt-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Mode Edit Aktif · PIN Terverifikasi ••••66</span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup modal pengaturan database"
                className="w-10 h-10 rounded-full bg-white/18 hover:bg-white/30 border border-white/35 inline-flex items-center justify-center text-white transition-all cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Toast Notification */}
            <AnimatePresence>
              {toastMsg && (
                <motion.div
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="mx-6 mt-3 px-4 py-2.5 rounded-full bg-emerald-500/18 border border-emerald-400/50 text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-center gap-2 shrink-0"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{toastMsg}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Scrollable Body: 3 Liquid Glass Cards */}
            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
              {/* KARTU 1: Download Excel Master & Paket Connect Spreadsheet */}
              <section className="liquid-glass rounded-[30px] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                      <FileSpreadsheet className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm sm:text-base font-extrabold text-[#0B2C5F] dark:text-white">
                      1. Download Excel Master &amp; Paket Connect Spreadsheet
                    </h3>
                  </div>
                  <span className="px-3.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                    Siap Unggah ke Google Sheets
                  </span>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Unduh Excel Master (.xlsx) berisi seluruh sheet resmi aktif + lembar Panduan &amp; Kode Sync, lalu unggah ke Google Drive — Buka dengan Google Sheets dan masukkan Code.gs agar data langsung sinkron 2 arah lintas perangkat.
                </p>

                <div className="flex flex-wrap gap-1.5 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
                  {[
                    'Checklist_Security',
                    'Checklist_Linen',
                    'Checklist_Cleaning',
                    'Data_9_Bagian',
                    'SLA_Periode',
                    'Pelaporan_Bagian',
                    'Inspeksi_GA',
                    'Setting_PDF_TTD',
                    'Panduan_Kode_Sync',
                  ].map((sheet) => (
                    <span
                      key={sheet}
                      className="px-2.5 py-1 rounded-full bg-white/60 dark:bg-slate-800/70 border border-white/75 dark:border-white/10 font-mono"
                    >
                      {sheet}
                    </span>
                  ))}
                </div>

                {/* Primary Green Capsule Button */}
                <div>
                  <button
                    type="button"
                    onClick={handleDownloadMasterExcel}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-full bg-gradient-to-r from-[#008C4B] to-[#00A859] hover:brightness-105 text-white text-xs sm:text-sm font-extrabold shadow-[0_10px_24px_rgba(0,168,89,0.32)] transition-all active:scale-[0.99] cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 shrink-0" />
                    <span>Download Excel Master (.xlsx) — Siap Connect Sheets</span>
                  </button>
                </div>

                {/* 3 Companion Glass Capsule Buttons */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleDownloadCodeGs}
                    className="btn-liquid-glass inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5 text-[#0077B6] dark:text-sky-300" />
                    <span>&lt;/&gt; Unduh Code.gs</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadHtml}
                    className="btn-liquid-glass inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-[#008C4B] dark:text-emerald-300" />
                    <span>Unduh File HTML</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyCodeGs}
                    className="btn-liquid-glass inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#0B2C5F] dark:text-sky-300" />
                    <span>Salin Code.gs</span>
                  </button>
                </div>
              </section>

              {/* KARTU 2: Validasi URL Web App Google Apps Script (/exec) & Sinkronisasi */}
              <section className="liquid-glass rounded-[30px] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-sky-500/15 text-[#0B2C5F] dark:text-sky-300 flex items-center justify-center shrink-0">
                      <Link2 className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm sm:text-base font-extrabold text-[#0B2C5F] dark:text-white">
                      2. Validasi URL Web App Google Apps Script (/exec) &amp; Sinkronisasi
                    </h3>
                  </div>
                  <span
                    className={`px-3.5 py-1 rounded-full text-[11px] font-bold border ${
                      isConfigured
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {isConfigured ? 'Terkonfigurasi' : 'Belum Terhubung'}
                  </span>
                </div>

                {/* URL Input + Save + Test */}
                <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                    aria-label="URL Web App Google Apps Script"
                    className="liquid-input flex-1 px-4 py-2.5 rounded-full text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleSaveUrl}
                      className="px-5 py-2.5 rounded-full bg-[#0B2C5F] hover:bg-[#0D3B7A] text-white text-xs font-bold shadow-md transition-all cursor-pointer"
                    >
                      Simpan URL
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleTestUrl}
                      className="btn-liquid-glass inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-bold text-[#0B2C5F] dark:text-sky-200 cursor-pointer disabled:opacity-55"
                    >
                      {busyAction === 'test' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-[#008C4B]" />
                      )}
                      <span>Tes &amp; Validasi URL</span>
                    </button>
                  </div>
                </div>

                {/* 3 Primary Sync Action Capsule Buttons */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handlePush}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-gradient-to-r from-[#008C4B] to-[#00A859] hover:brightness-105 text-white text-xs font-extrabold shadow-[0_8px_20px_rgba(0,168,89,0.28)] transition-all cursor-pointer disabled:opacity-55"
                  >
                    {busyAction === 'push' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CloudUpload className="w-4 h-4" />
                    )}
                    <span>Kirim ke Sheets</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handlePull(false)}
                    className="btn-liquid-glass inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full text-xs font-extrabold text-[#0B2C5F] dark:text-white cursor-pointer disabled:opacity-55"
                  >
                    {busyAction === 'pull' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CloudDownload className="w-4 h-4 text-[#0077B6] dark:text-sky-300" />
                    )}
                    <span>Tarik Data Aktif</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handlePull(true)}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-[#0B2C5F] hover:bg-[#10397A] text-white text-xs font-extrabold shadow-[0_8px_20px_rgba(11,44,95,0.28)] transition-all cursor-pointer disabled:opacity-55"
                  >
                    {busyAction === 'forcePull' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <RefreshCw className="w-4 h-4" />
                    )}
                    <span>Paksa Tarik (Anti-Cache)</span>
                  </button>
                </div>

                {/* Auto-Sync Checkbox & Last Sync Timestamp */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/55 dark:border-white/10">
                  <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={config.autoSync}
                      onChange={(e) => handleToggleAutoSync(e.target.checked)}
                      className="w-4 h-4 rounded-full accent-[#00A859] cursor-pointer"
                    />
                    <span>Auto-Sync otomatis setiap Admin/User menambah/mengubah data</span>
                  </label>

                  <span className="px-3.5 py-1 rounded-full bg-white/60 dark:bg-slate-900/60 border border-white/75 dark:border-white/10 font-mono tabular-nums text-[11px] font-bold text-[#0B2C5F] dark:text-sky-200">
                    Terakhir: {config.lastSyncTimeLabel || '--.--.--'}
                  </span>
                </div>

                {/* Sync Result Status Banner */}
                {statusBanner && (
                  <div
                    className={`px-4 py-3 rounded-full text-xs font-bold flex items-center gap-2.5 border ${
                      statusBanner.ok
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-900 dark:text-emerald-200'
                        : 'bg-rose-500/15 border-rose-500/35 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    {statusBanner.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    )}
                    <span>{statusBanner.text}</span>
                  </div>
                )}
              </section>

              {/* KARTU 3: Riwayat Log Sinkronisasi Terakhir (20) */}
              <section className="liquid-glass rounded-[30px] p-5 sm:p-6 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-indigo-500/15 text-[#0B2C5F] dark:text-indigo-300 flex items-center justify-center shrink-0">
                      <History className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm sm:text-base font-extrabold text-[#0B2C5F] dark:text-white">
                      3. Riwayat Log Sinkronisasi Terakhir (20)
                    </h3>
                  </div>

                  <button
                    type="button"
                    disabled={logs.length === 0}
                    onClick={handleClearLogs}
                    className="btn-liquid-glass inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-45"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                    <span>Bersihkan Log</span>
                  </button>
                </div>

                {logs.length === 0 ? (
                  <div className="glass-sunken rounded-[24px] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Belum ada riwayat sinkronisasi. Simpan URL Web App /exec lalu klik &ldquo;Tes &amp; Validasi URL&rdquo; atau &ldquo;Kirim ke Sheets&rdquo;.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                    {logs.map((item) => (
                      <div
                        key={item.id}
                        className="glass-sunken rounded-[22px] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className={`mt-0.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold font-mono shrink-0 ${
                              item.status === 'OK'
                                ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                                : 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/35'
                            }`}
                          >
                            {item.status}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-[#0B2C5F] dark:text-white truncate">
                              {item.actionTitle}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                              {item.summary}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {item.endpointHint}
                            </div>
                          </div>
                        </div>

                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 font-mono tabular-nums text-[11px]">
                          <span className="px-2.5 py-0.5 rounded-full bg-white/65 dark:bg-slate-800/75 text-[#0B2C5F] dark:text-sky-200 font-bold">
                            {item.durationMs}ms
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 text-[10.5px]">
                            {item.timestampLabel}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-white/45 dark:bg-slate-900/55 border-t border-white/60 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <span className="text-[11px] text-slate-600 dark:text-slate-300">
                Anti-CORS (text/plain) &amp; Anti-Cache aktif · User Bagian (1111/2222/3333) otomatis Auto-Sync ke URL ini.
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-full bg-[#0B2C5F] hover:bg-[#10397A] text-white text-xs font-extrabold shadow-md transition-all cursor-pointer"
              >
                Keluar Mode Admin
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
