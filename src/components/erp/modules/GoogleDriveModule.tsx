import {
  AlertCircle,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  LogOut,
  Pencil,
  Presentation,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GoogleAuthError,
  clearCachedGoogleAccessToken,
  initGoogleAuth,
  signInWithGooglePopup,
  signOutGoogle,
} from '../../../utils/googleAuth';
import {
  DRIVE_FOLDER_MIME,
  DriveApiError,
  createDriveFolder,
  downloadDriveFile,
  formatDriveDate,
  formatDriveFileSize,
  getDriveAbout,
  getDriveFileTypeLabel,
  listDriveFiles,
  permanentlyDeleteDriveFile,
  renameDriveFile,
  restoreDriveFile,
  setDriveFileStarred,
  trashDriveFile,
  updateDriveFileContent,
  uploadDriveFile,
  type DriveAboutInfo,
  type DriveFile,
  type DriveViewMode,
} from '../../../utils/googleDriveApi';

interface BreadcrumbItem {
  id: string;
  name: string;
}

type ConfirmActionState =
  | { type: 'trash'; files: DriveFile[] }
  | { type: 'delete'; files: DriveFile[] }
  | { type: 'rename'; file: DriveFile; nextName: string }
  | { type: 'overwrite'; file: DriveFile; newFile: File };

const VIEW_TABS: Array<{ id: DriveViewMode; label: string; icon: typeof HardDrive }> = [
  { id: 'my-drive', label: 'Drive Saya', icon: HardDrive },
  { id: 'recent', label: 'Terbaru', icon: Clock },
  { id: 'shared', label: 'Dibagikan', icon: Users },
  { id: 'starred', label: 'Berbintang', icon: Star },
  { id: 'trash', label: 'Sampah', icon: Trash2 },
];

function DriveFileIcon({ mimeType, className = 'w-5 h-5' }: { mimeType: string; className?: string }) {
  if (mimeType === DRIVE_FOLDER_MIME) {
    return <Folder className={`${className} text-amber-500 fill-amber-100 dark:fill-amber-900/40`} />;
  }
  if (mimeType === 'application/vnd.google-apps.spreadsheet' || mimeType.includes('spreadsheet') || mimeType.includes('excel')) {
    return <FileSpreadsheet className={`${className} text-emerald-600`} />;
  }
  if (mimeType === 'application/vnd.google-apps.presentation' || mimeType.includes('presentation') || mimeType.includes('powerpoint')) {
    return <Presentation className={`${className} text-orange-500`} />;
  }
  if (mimeType === 'application/vnd.google-apps.document' || mimeType === 'application/pdf' || mimeType.includes('word')) {
    return <FileText className={`${className} text-blue-600`} />;
  }
  if (mimeType.startsWith('image/')) {
    return <ImageIcon className={`${className} text-rose-500`} />;
  }
  if (mimeType.startsWith('video/')) {
    return <Video className={`${className} text-purple-600`} />;
  }
  if (mimeType.includes('zip') || mimeType.includes('rar') || mimeType.includes('tar')) {
    return <FileArchive className={`${className} text-slate-600`} />;
  }
  return <File className={`${className} text-slate-500`} />;
}

function GoogleLogoSvg() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="w-5 h-5 block shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

export function GoogleDriveModule() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [accountEmail, setAccountEmail] = useState('');
  const [accountName, setAccountName] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [about, setAbout] = useState<DriveAboutInfo | null>(null);
  const [viewMode, setViewMode] = useState<DriveViewMode>('my-drive');
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([{ id: 'root', name: 'Drive Saya' }]);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [layoutMode, setLayoutMode] = useState<'list' | 'grid'>('list');

  const [files, setFiles] = useState<DriveFile[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveFile | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [overwriteTarget, setOverwriteTarget] = useState<DriveFile | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const overwriteInputRef = useRef<HTMLInputElement>(null);

  const currentFolderId = useMemo(() => {
    const last = breadcrumbs[breadcrumbs.length - 1];
    return !last || last.id === 'root' ? null : last.id;
  }, [breadcrumbs]);

  const handleApiError = useCallback((err: unknown, fallback: string) => {
    if (err instanceof DriveApiError && err.status === 401) {
      clearCachedGoogleAccessToken();
      setAccessToken(null);
      setNeedsAuth(true);
      setAuthNotice('Sesi Google Drive Anda telah berakhir. Silakan masuk kembali dengan Google.');
      setErrorMsg(null);
      return;
    }
    setErrorMsg(err instanceof Error ? err.message : fallback);
  }, []);

  const loadAbout = useCallback(
    async (token: string) => {
      try {
        const info = await getDriveAbout(token);
        setAbout(info);
        if (info.user?.emailAddress) setAccountEmail(info.user.emailAddress);
        if (info.user?.displayName) setAccountName(info.user.displayName);
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          handleApiError(err, 'Sesi berakhir.');
        }
      }
    },
    [handleApiError],
  );

  const loadFiles = useCallback(
    async (
      token: string,
      opts?: { view?: DriveViewMode; folderId?: string | null; query?: string; pageToken?: string; append?: boolean },
    ) => {
      const targetView = opts?.view ?? viewMode;
      const targetFolder = opts?.folderId !== undefined ? opts.folderId : currentFolderId;
      const targetQuery = opts?.query !== undefined ? opts.query : activeSearch;

      if (opts?.append) {
        setLoadingMore(true);
      } else {
        setLoadingFiles(true);
        setSelectedIds(new Set());
      }
      setErrorMsg(null);

      try {
        const res = await listDriveFiles(token, {
          viewMode: targetView,
          folderId: targetFolder,
          searchQuery: targetQuery,
          pageToken: opts?.pageToken,
          pageSize: 50,
        });
        setFiles((prev) => (opts?.append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        handleApiError(err, 'Gagal memuat daftar file dari Google Drive.');
      } finally {
        setLoadingFiles(false);
        setLoadingMore(false);
      }
    },
    [activeSearch, currentFolderId, handleApiError, viewMode],
  );

  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, token) => {
        setAccessToken(token);
        if (user?.email) setAccountEmail(user.email);
        if (user?.displayName) setAccountName(user.displayName);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setAccessToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!accessToken || needsAuth) return;
    loadAbout(accessToken);
  }, [accessToken, needsAuth, loadAbout]);

  useEffect(() => {
    if (!accessToken || needsAuth) return;
    loadFiles(accessToken);
  }, [accessToken, needsAuth, viewMode, currentFolderId, activeSearch, loadFiles]);

  const handleConnectGoogle = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    setErrorMsg(null);
    try {
      const result = await signInWithGooglePopup();
      setAccessToken(result.accessToken);
      if (result.email) setAccountEmail(result.email);
      if (result.displayName) setAccountName(result.displayName);
      setNeedsAuth(false);
      setStatusMsg('Google Drive berhasil terhubung.');
    } catch (err) {
      if (err instanceof GoogleAuthError) {
        setAuthNotice(err.message);
      } else {
        setAuthNotice('Gagal menghubungkan akun Google. Pastikan pop-up diizinkan lalu coba kembali.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleDisconnect = async () => {
    await signOutGoogle();
    setAccessToken(null);
    setNeedsAuth(true);
    setAbout(null);
    setFiles([]);
    setSelectedIds(new Set());
    setAccountEmail('');
    setAccountName('');
    setStatusMsg(null);
    setErrorMsg(null);
  };

  const handleSelectView = (nextView: DriveViewMode) => {
    setViewMode(nextView);
    setActiveSearch('');
    setSearchInput('');
    setSelectedIds(new Set());
    if (nextView === 'my-drive') {
      setBreadcrumbs([{ id: 'root', name: 'Drive Saya' }]);
    }
  };

  const handleOpenFolder = (folder: DriveFile) => {
    setViewMode('my-drive');
    setActiveSearch('');
    setSearchInput('');
    setBreadcrumbs((prev) => {
      const idx = prev.findIndex((b) => b.id === folder.id);
      if (idx >= 0) return prev.slice(0, idx + 1);
      return [...prev, { id: folder.id, name: folder.name }];
    });
  };

  const handleBreadcrumbClick = (index: number) => {
    setActiveSearch('');
    setSearchInput('');
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearch(searchInput.trim());
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.size === files.length && files.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(files.map((f) => f.id)));
    }
  };

  const selectedFiles = useMemo(
    () => files.filter((f) => selectedIds.has(f.id)),
    [files, selectedIds],
  );

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !newFolderName.trim()) return;
    setBusyAction(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const created = await createDriveFolder(accessToken, newFolderName.trim(), currentFolderId);
      setFolderModalOpen(false);
      setNewFolderName('');
      setStatusMsg(`Folder "${created.name}" berhasil dibuat.`);
      await loadFiles(accessToken);
    } catch (err) {
      handleApiError(err, 'Gagal membuat folder baru.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUploadFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (!accessToken || picked.length === 0) return;

    setBusyAction(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let uploadedCount = 0;
      for (const file of picked) {
        await uploadDriveFile(accessToken, file, viewMode === 'my-drive' ? currentFolderId : null);
        uploadedCount += 1;
      }
      setStatusMsg(`${uploadedCount} file berhasil diunggah ke Google Drive.`);
      await loadFiles(accessToken);
      await loadAbout(accessToken);
    } catch (err) {
      handleApiError(err, 'Gagal mengunggah file ke Google Drive.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDownload = async (file: DriveFile) => {
    if (!accessToken || file.mimeType === DRIVE_FOLDER_MIME) return;
    setErrorMsg(null);
    try {
      await downloadDriveFile(accessToken, file);
    } catch (err) {
      handleApiError(err, `Gagal mengunduh "${file.name}".`);
    }
  };

  const handleToggleStar = async (file: DriveFile) => {
    if (!accessToken) return;
    setErrorMsg(null);
    try {
      const updated = await setDriveFileStarred(accessToken, file.id, !file.starred);
      setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      if (viewMode === 'starred' && !updated.starred) {
        setFiles((prev) => prev.filter((f) => f.id !== updated.id));
      }
    } catch (err) {
      handleApiError(err, 'Gagal mengubah status bintang.');
    }
  };

  const handleRestore = async (file: DriveFile) => {
    if (!accessToken) return;
    setBusyAction(true);
    setErrorMsg(null);
    try {
      await restoreDriveFile(accessToken, file.id);
      setStatusMsg(`"${file.name}" berhasil dipulihkan dari Sampah.`);
      await loadFiles(accessToken);
    } catch (err) {
      handleApiError(err, 'Gagal memulihkan file.');
    } finally {
      setBusyAction(false);
    }
  };

  const openRenameModal = (file: DriveFile) => {
    setRenameTarget(file);
    setRenameDraft(file.name);
  };

  const submitRenameToConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    const target = renameTarget;
    setRenameTarget(null);
    setConfirmAction({ type: 'rename', file: target, nextName: trimmed });
  };

  const triggerOverwritePicker = (file: DriveFile) => {
    setOverwriteTarget(file);
    window.setTimeout(() => overwriteInputRef.current?.click(), 0);
  };

  const handleOverwriteFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked || !overwriteTarget) {
      setOverwriteTarget(null);
      return;
    }
    const target = overwriteTarget;
    setOverwriteTarget(null);
    setConfirmAction({ type: 'overwrite', file: target, newFile: picked });
  };

  const executeConfirmedAction = async () => {
    if (!accessToken || !confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);
    setBusyAction(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      if (action.type === 'trash') {
        for (const f of action.files) {
          await trashDriveFile(accessToken, f.id);
        }
        setStatusMsg(`${action.files.length} item dipindahkan ke Sampah.`);
      } else if (action.type === 'delete') {
        for (const f of action.files) {
          await permanentlyDeleteDriveFile(accessToken, f.id);
        }
        setStatusMsg(`${action.files.length} item dihapus permanen dari Google Drive.`);
      } else if (action.type === 'rename') {
        await renameDriveFile(accessToken, action.file.id, action.nextName);
        setStatusMsg(`Nama diubah menjadi "${action.nextName}".`);
      } else if (action.type === 'overwrite') {
        await updateDriveFileContent(accessToken, action.file.id, action.newFile);
        setStatusMsg(`Isi file "${action.file.name}" berhasil diperbarui.`);
      }
      setSelectedIds(new Set());
      await loadFiles(accessToken);
      await loadAbout(accessToken);
    } catch (err) {
      handleApiError(err, 'Gagal menjalankan aksi pada Google Drive.');
    } finally {
      setBusyAction(false);
    }
  };

  const storagePercent = useMemo(() => {
    const usage = Number(about?.storageQuota?.usage ?? 0);
    const limit = Number(about?.storageQuota?.limit ?? 0);
    if (!limit || !Number.isFinite(usage) || !Number.isFinite(limit)) return null;
    return Math.min(100, Math.round((usage / limit) * 100));
  }, [about]);

  if (isCheckingAuth) {
    return (
      <div className="liquid-glass rounded-2xl p-8 flex flex-col items-center justify-center min-h-[340px] gap-3">
        <RefreshCw className="w-6 h-6 text-[#1D63B8] animate-spin" />
        <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
          Memeriksa status koneksi Google Drive...
        </p>
      </div>
    );
  }

  if (needsAuth) {
    return (
      <div className="liquid-glass rounded-2xl p-6 sm:p-10 max-w-2xl mx-auto text-center space-y-6">
        <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-[#0D3B7A] via-[#1D63B8] to-[#16803C] text-white flex items-center justify-center shadow-lg">
          <HardDrive className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Hubungkan Google Drive
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-lg mx-auto leading-relaxed">
            Masuk dengan akun Google Anda untuk menjelajahi folder, mencari dokumen, mengunggah, mengunduh, membuat folder baru, serta mengelola file langsung di Google Drive dengan izin Anda.
          </p>
        </div>

        {authNotice && (
          <div className="flex items-start gap-2.5 text-left p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 max-w-md mx-auto">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{authNotice}</span>
          </div>
        )}

        <div className="flex flex-col items-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleConnectGoogle}
            disabled={isLoggingIn}
            className="inline-flex items-center justify-center gap-3 px-6 py-3 rounded-full bg-white hover:bg-slate-50 active:bg-slate-100 border border-[#747775]/60 text-[#1f1f1f] text-sm font-semibold shadow-sm hover:shadow-md transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isLoggingIn ? (
              <RefreshCw className="w-5 h-5 text-[#1D63B8] animate-spin" />
            ) : (
              <GoogleLogoSvg />
            )}
            <span>{isLoggingIn ? 'Menghubungkan...' : 'Sign in with Google'}</span>
          </button>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Data file hanya ditampilkan langsung dari akun Google Drive Anda setelah berhasil masuk.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        onChange={handleUploadFilesChange}
        className="hidden"
      />
      <input
        ref={overwriteInputRef}
        type="file"
        onChange={handleOverwriteFilePicked}
        className="hidden"
      />

      {/* Account & Storage Summary Strip */}
      <div className="liquid-glass rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#0D3B7A] to-[#16803C] text-white flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {accountName || 'Google Drive Terhubung'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {accountEmail || 'Akses Google Drive aktif'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {about?.storageQuota?.usage && (
            <div className="min-w-[160px] space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <span>Penyimpanan</span>
                <span>
                  {formatDriveFileSize(about.storageQuota.usage)}
                  {about.storageQuota.limit ? ` / ${formatDriveFileSize(about.storageQuota.limit)}` : ''}
                </span>
              </div>
              {storagePercent !== null && (
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${storagePercent > 85 ? 'bg-rose-500' : 'bg-gradient-to-r from-[#1D63B8] to-[#16803C]'}`}
                    style={{ width: `${storagePercent}%` }}
                  />
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => accessToken && loadFiles(accessToken)}
            disabled={loadingFiles || busyAction}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>

          <button
            type="button"
            onClick={handleDisconnect}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Putuskan
          </button>
        </div>
      </div>

      {/* Notices */}
      {errorMsg && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => accessToken && loadFiles(accessToken)}
            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          <span>{statusMsg}</span>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="p-0.5 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900 cursor-pointer"
            aria-label="Tutup pesan"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Browser Card */}
      <div className="liquid-glass rounded-2xl p-4 sm:p-5 space-y-4">
        {/* View Tabs + Primary Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="overflow-x-auto max-w-full no-scrollbar">
            <div className="inline-flex flex-nowrap items-center gap-1 glass-sunken p-1 rounded-full min-w-max">
              {VIEW_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectView(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                      active
                        ? 'glass-pill-active text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-white/60 dark:hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {viewMode !== 'trash' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  setNewFolderName('');
                  setFolderModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
              >
                <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
                Folder Baru
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#0D3B7A] to-[#16803C] text-white text-xs font-semibold shadow-sm hover:brightness-110 cursor-pointer disabled:opacity-60"
              >
                <Upload className="w-3.5 h-3.5" />
                {busyAction ? 'Memproses...' : 'Upload File'}
              </button>
            </div>
          )}
        </div>

        {/* Search, Breadcrumbs, View Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center flex-wrap gap-1 text-xs min-w-0">
            {viewMode === 'my-drive' && !activeSearch ? (
              breadcrumbs.map((crumb, idx) => (
                <div key={crumb.id} className="inline-flex items-center gap-1">
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                  <button
                    type="button"
                    onClick={() => handleBreadcrumbClick(idx)}
                    className={`px-2 py-1 rounded-lg font-semibold truncate max-w-[180px] cursor-pointer ${
                      idx === breadcrumbs.length - 1
                        ? 'text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </div>
              ))
            ) : (
              <span className="font-semibold text-slate-700 dark:text-slate-200 px-1">
                {activeSearch
                  ? `Hasil pencarian: "${activeSearch}"`
                  : VIEW_TABS.find((t) => t.id === viewMode)?.label}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari file atau folder..."
                className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveSearch('');
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </form>

            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setLayoutMode('list')}
                aria-label="Tampilan daftar"
                className={`p-1.5 cursor-pointer ${layoutMode === 'list' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('grid')}
                aria-label="Tampilan grid"
                className={`p-1.5 cursor-pointer ${layoutMode === 'grid' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Bulk Action Bar */}
        {selectedFiles.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs">
            <span className="font-semibold text-blue-900 dark:text-blue-200">
              {selectedFiles.length} item dipilih
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'trash' ? (
                <button
                  type="button"
                  onClick={() => setConfirmAction({ type: 'delete', files: selectedFiles })}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Permanen ({selectedFiles.length})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmAction({ type: 'trash', files: selectedFiles })}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Pindah ke Sampah ({selectedFiles.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-700 text-blue-800 dark:text-blue-200 font-medium cursor-pointer"
              >
                Batal Pilih
              </button>
            </div>
          </div>
        )}

        {/* Content Area */}
        {loadingFiles ? (
          <div className="space-y-2.5 py-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-12 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : files.length === 0 ? (
          <div className="py-12 text-center space-y-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
            <Folder className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              {activeSearch
                ? 'Tidak ada file atau folder yang cocok'
                : viewMode === 'trash'
                  ? 'Sampah Google Drive kosong'
                  : 'Belum ada file atau folder di lokasi ini'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeSearch
                ? 'Coba kata kunci lain atau hapus filter pencarian.'
                : viewMode !== 'trash'
                  ? 'Gunakan tombol "Upload File" atau "Folder Baru" untuk menambahkan dokumen.'
                  : 'Item yang dipindahkan ke Sampah akan muncul di sini.'}
            </p>
          </div>
        ) : layoutMode === 'list' ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="w-10 px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua item"
                      checked={files.length > 0 && selectedIds.size === files.length}
                      onChange={handleToggleSelectAll}
                      className="rounded border-slate-300"
                    />
                  </th>
                  <th className="px-3 py-2.5 font-semibold min-w-[240px]">Nama</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Jenis</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Ukuran</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Diubah</th>
                  <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white/70 dark:bg-slate-900/30">
                {files.map((file) => {
                  const isFolder = file.mimeType === DRIVE_FOLDER_MIME;
                  return (
                    <tr
                      key={file.id}
                      className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Pilih ${file.name}`}
                          checked={selectedIds.has(file.id)}
                          onChange={() => handleToggleSelect(file.id)}
                          className="rounded border-slate-300"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <DriveFileIcon mimeType={file.mimeType} className="w-5 h-5 shrink-0" />
                          {isFolder && viewMode !== 'trash' ? (
                            <button
                              type="button"
                              onClick={() => handleOpenFolder(file)}
                              className="font-semibold text-slate-900 dark:text-white hover:text-[#1D63B8] truncate text-left cursor-pointer"
                            >
                              {file.name}
                            </button>
                          ) : (
                            <span className="font-semibold text-slate-900 dark:text-white truncate">
                              {file.name}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {getDriveFileTypeLabel(file.mimeType)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {isFolder ? '—' : formatDriveFileSize(file.size)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDriveDate(file.modifiedTime)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {viewMode === 'trash' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleRestore(file)}
                                title="Pulihkan"
                                className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'delete', files: [file] })}
                                title="Hapus Permanen"
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleStar(file)}
                                title={file.starred ? 'Hapus bintang' : 'Beri bintang'}
                                className="p-1.5 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                              >
                                <Star
                                  className={`w-3.5 h-3.5 ${file.starred ? 'text-amber-500 fill-amber-400' : 'text-slate-400'}`}
                                />
                              </button>
                              {file.webViewLink && (
                                <a
                                  href={file.webViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Buka di Google Drive"
                                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              {!isFolder && (
                                <button
                                  type="button"
                                  onClick={() => handleDownload(file)}
                                  title="Unduh"
                                  className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {!isFolder && !file.mimeType.startsWith('application/vnd.google-apps.') && (
                                <button
                                  type="button"
                                  onClick={() => triggerOverwritePicker(file)}
                                  title="Perbarui isi file"
                                  className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 cursor-pointer"
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openRenameModal(file)}
                                title="Ganti nama"
                                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'trash', files: [file] })}
                                title="Pindah ke Sampah"
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {files.map((file) => {
              const isFolder = file.mimeType === DRIVE_FOLDER_MIME;
              const selected = selectedIds.has(file.id);
              return (
                <div
                  key={file.id}
                  className={`rounded-xl border p-3.5 space-y-3 transition bg-white/80 dark:bg-slate-900/50 ${
                    selected
                      ? 'border-blue-500 ring-2 ring-blue-500/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${file.name}`}
                        checked={selected}
                        onChange={() => handleToggleSelect(file.id)}
                        className="rounded border-slate-300 shrink-0"
                      />
                      <DriveFileIcon mimeType={file.mimeType} className="w-6 h-6 shrink-0" />
                    </div>
                    {viewMode !== 'trash' && (
                      <button
                        type="button"
                        onClick={() => handleToggleStar(file)}
                        className="p-1 rounded hover:bg-amber-50 cursor-pointer"
                        aria-label="Beri bintang"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${file.starred ? 'text-amber-500 fill-amber-400' : 'text-slate-400'}`}
                        />
                      </button>
                    )}
                  </div>

                  <div className="space-y-1 min-w-0">
                    {isFolder && viewMode !== 'trash' ? (
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(file)}
                        className="text-sm font-semibold text-slate-900 dark:text-white hover:text-[#1D63B8] truncate block w-full text-left cursor-pointer"
                      >
                        {file.name}
                      </button>
                    ) : (
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {file.name}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {getDriveFileTypeLabel(file.mimeType)}
                      {!isFolder && ` · ${formatDriveFileSize(file.size)}`}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                    <span className="truncate">{formatDriveDate(file.modifiedTime)}</span>
                    <div className="inline-flex items-center gap-1 shrink-0">
                      {viewMode === 'trash' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRestore(file)}
                            title="Pulihkan"
                            className="p-1 rounded text-emerald-600 hover:bg-emerald-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ type: 'delete', files: [file] })}
                            title="Hapus Permanen"
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          {!isFolder && (
                            <button
                              type="button"
                              onClick={() => handleDownload(file)}
                              title="Unduh"
                              className="p-1 rounded text-blue-600 hover:bg-blue-50 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openRenameModal(file)}
                            title="Ganti nama"
                            className="p-1 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ type: 'trash', files: [file] })}
                            title="Pindah ke Sampah"
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {nextPageToken && !loadingFiles && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() =>
                accessToken && loadFiles(accessToken, { pageToken: nextPageToken, append: true })
              }
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
            >
              {loadingMore ? 'Memuat...' : 'Muat Lebih Banyak'}
            </button>
          </div>
        )}
      </div>

      {/* Create Folder Modal */}
      {folderModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateFolderSubmit}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Folder Baru</h3>
            <input
              type="text"
              required
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nama folder"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFolderModalOpen(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Buat Folder
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={submitRenameToConfirm}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Ganti Nama</h3>
            <input
              type="text"
              required
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                Lanjutkan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mandatory Confirmation Dialog for Destructive / Mutating Operations */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {confirmAction.type === 'trash'
                ? `Pindahkan ${confirmAction.files.length} item ke Sampah?`
                : confirmAction.type === 'delete'
                  ? `Hapus permanen ${confirmAction.files.length} item?`
                  : confirmAction.type === 'rename'
                    ? 'Konfirmasi Ganti Nama'
                    : 'Konfirmasi Perbarui Isi File'}
            </h3>

            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2">
              {confirmAction.type === 'trash' && (
                <>
                  <p>Item berikut akan dipindahkan ke Sampah Google Drive Anda:</p>
                  <ul className="max-h-32 overflow-y-auto rounded-lg bg-slate-50 dark:bg-slate-900 p-2.5 space-y-1 list-disc list-inside">
                    {confirmAction.files.map((f) => (
                      <li key={f.id} className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {f.name}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {confirmAction.type === 'delete' && (
                <>
                  <p className="text-rose-600 dark:text-rose-400 font-semibold">
                    Tindakan ini akan menghapus file secara permanen dan tidak dapat dibatalkan.
                  </p>
                  <ul className="max-h-32 overflow-y-auto rounded-lg bg-rose-50 dark:bg-rose-950/40 p-2.5 space-y-1 list-disc list-inside">
                    {confirmAction.files.map((f) => (
                      <li key={f.id} className="truncate font-medium text-rose-800 dark:text-rose-200">
                        {f.name}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {confirmAction.type === 'rename' && (
                <p>
                  Ubah nama <strong>&ldquo;{confirmAction.file.name}&rdquo;</strong> menjadi{' '}
                  <strong>&ldquo;{confirmAction.nextName}&rdquo;</strong> di Google Drive?
                </p>
              )}
              {confirmAction.type === 'overwrite' && (
                <p>
                  Isi file <strong>&ldquo;{confirmAction.file.name}&rdquo;</strong> di Google Drive akan ditimpa dengan file{' '}
                  <strong>&ldquo;{confirmAction.newFile.name}&rdquo;</strong>. Lanjutkan?
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={executeConfirmedAction}
                className={`px-4 py-2 rounded-lg text-white text-xs font-semibold cursor-pointer ${
                  confirmAction.type === 'delete' || confirmAction.type === 'trash'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {confirmAction.type === 'delete'
                  ? 'Hapus Permanen'
                  : confirmAction.type === 'trash'
                    ? 'Pindahkan'
                    : 'Konfirmasi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
