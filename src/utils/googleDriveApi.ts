export interface DriveFileOwner {
  displayName?: string;
  emailAddress?: string;
  photoLink?: string;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  createdTime?: string;
  webViewLink?: string;
  webContentLink?: string;
  iconLink?: string;
  thumbnailLink?: string;
  parents?: string[];
  trashed?: boolean;
  starred?: boolean;
  shared?: boolean;
  owners?: DriveFileOwner[];
}

export interface DriveAboutInfo {
  user?: {
    displayName?: string;
    emailAddress?: string;
    photoLink?: string;
  };
  storageQuota?: {
    limit?: string;
    usage?: string;
    usageInDrive?: string;
    usageInDriveTrash?: string;
  };
}

export type DriveViewMode = 'my-drive' | 'recent' | 'shared' | 'starred' | 'trash';

export class DriveApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_FILE_FIELDS =
  'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,webContentLink,iconLink,thumbnailLink,parents,trashed,starred,shared,owners(displayName,emailAddress,photoLink)';

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function parseDriveError(res: Response, fallback: string): Promise<DriveApiError> {
  let message = fallback;
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    if (json?.error?.message) {
      message = json.error.message;
    }
  } catch {
    // ignore JSON parse failure
  }
  if (res.status === 401) {
    message = 'Sesi Google Drive berakhir atau izin perlu diperbarui. Silakan masuk kembali.';
  } else if (res.status === 403 && !message) {
    message = 'Akses ke Google Drive ditolak. Pastikan izin Google Drive telah diberikan.';
  }
  return new DriveApiError(res.status, message);
}

export async function getDriveAbout(accessToken: string): Promise<DriveAboutInfo> {
  const res = await fetch(
    `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)')}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, 'Gagal memuat informasi akun Google Drive.');
  }
  return (await res.json()) as DriveAboutInfo;
}

export interface ListDriveFilesParams {
  viewMode: DriveViewMode;
  folderId?: string | null;
  searchQuery?: string;
  pageToken?: string;
  pageSize?: number;
}

export interface ListDriveFilesResult {
  files: DriveFile[];
  nextPageToken?: string;
}

export async function listDriveFiles(
  accessToken: string,
  params: ListDriveFilesParams,
): Promise<ListDriveFilesResult> {
  const { viewMode, folderId, searchQuery, pageToken, pageSize = 50 } = params;
  const clauses: string[] = [];
  const trimmedQuery = searchQuery?.trim() ?? '';

  if (viewMode === 'trash') {
    clauses.push('trashed = true');
  } else {
    clauses.push('trashed = false');
    if (trimmedQuery) {
      clauses.push(`name contains '${escapeDriveQueryValue(trimmedQuery)}'`);
    } else if (viewMode === 'my-drive') {
      const parent = folderId || 'root';
      clauses.push(`'${escapeDriveQueryValue(parent)}' in parents`);
    } else if (viewMode === 'shared') {
      clauses.push('sharedWithMe = true');
    } else if (viewMode === 'starred') {
      clauses.push('starred = true');
    }
  }

  if (viewMode === 'trash' && trimmedQuery) {
    clauses.push(`name contains '${escapeDriveQueryValue(trimmedQuery)}'`);
  }

  const orderBy =
    viewMode === 'recent'
      ? 'viewedByMeTime desc,modifiedTime desc'
      : 'folder,name';

  const url = new URL(`${DRIVE_API_BASE}/files`);
  url.searchParams.set('q', clauses.join(' and '));
  url.searchParams.set('orderBy', orderBy);
  url.searchParams.set('pageSize', String(pageSize));
  url.searchParams.set('fields', `nextPageToken,files(${DRIVE_FILE_FIELDS})`);
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('includeItemsFromAllDrives', 'true');
  if (pageToken) {
    url.searchParams.set('pageToken', pageToken);
  }

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw await parseDriveError(res, 'Gagal memuat daftar file dari Google Drive.');
  }
  const data = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
  return {
    files: Array.isArray(data.files) ? data.files : [],
    nextPageToken: data.nextPageToken,
  };
}

export async function createDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string | null,
): Promise<DriveFile> {
  const metadata: Record<string, unknown> = {
    name: folderName.trim(),
    mimeType: DRIVE_FOLDER_MIME,
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const res = await fetch(
    `${DRIVE_API_BASE}/files?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metadata),
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, 'Gagal membuat folder baru di Google Drive.');
  }
  return (await res.json()) as DriveFile;
}

export async function uploadDriveFile(
  accessToken: string,
  file: File,
  parentId?: string | null,
): Promise<DriveFile> {
  const metadata: Record<string, unknown> = {
    name: file.name,
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' }),
  );
  form.append('file', file);

  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, `Gagal mengunggah "${file.name}" ke Google Drive.`);
  }
  return (await res.json()) as DriveFile;
}

export async function updateDriveFileContent(
  accessToken: string,
  fileId: string,
  file: File,
): Promise<DriveFile> {
  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, `Gagal memperbarui isi file "${file.name}".`);
  }
  return (await res.json()) as DriveFile;
}

export async function renameDriveFile(
  accessToken: string,
  fileId: string,
  newName: string,
): Promise<DriveFile> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: newName.trim() }),
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, 'Gagal mengganti nama file.');
  }
  return (await res.json()) as DriveFile;
}

export async function setDriveFileStarred(
  accessToken: string,
  fileId: string,
  starred: boolean,
): Promise<DriveFile> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ starred }),
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, 'Gagal memperbarui status berbintang.');
  }
  return (await res.json()) as DriveFile;
}

export async function trashDriveFile(accessToken: string, fileId: string): Promise<DriveFile> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, 'Gagal memindahkan file ke Sampah.');
  }
  return (await res.json()) as DriveFile;
}

export async function restoreDriveFile(accessToken: string, fileId: string): Promise<DriveFile> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: false }),
    },
  );
  if (!res.ok) {
    throw await parseDriveError(res, 'Gagal memulihkan file dari Sampah.');
  }
  return (await res.json()) as DriveFile;
}

export async function permanentlyDeleteDriveFile(
  accessToken: string,
  fileId: string,
): Promise<void> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  if (!res.ok && res.status !== 204) {
    throw await parseDriveError(res, 'Gagal menghapus file secara permanen.');
  }
}

function getExportTarget(mimeType: string): { mimeType: string; extension: string } | null {
  switch (mimeType) {
    case 'application/vnd.google-apps.document':
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        extension: '.docx',
      };
    case 'application/vnd.google-apps.spreadsheet':
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        extension: '.xlsx',
      };
    case 'application/vnd.google-apps.presentation':
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        extension: '.pptx',
      };
    case 'application/vnd.google-apps.drawing':
      return { mimeType: 'application/pdf', extension: '.pdf' };
    default:
      return null;
  }
}

export async function downloadDriveFile(accessToken: string, file: DriveFile): Promise<void> {
  const exportTarget = getExportTarget(file.mimeType);
  const url = exportTarget
    ? `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent(exportTarget.mimeType)}`
    : `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw await parseDriveError(res, `Gagal mengunduh "${file.name}".`);
  }

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  const filename = exportTarget && !file.name.endsWith(exportTarget.extension)
    ? `${file.name}${exportTarget.extension}`
    : file.name;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function formatDriveFileSize(sizeStr?: string): string {
  if (!sizeStr) return '—';
  const bytes = Number(sizeStr);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDriveDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getDriveFileTypeLabel(mimeType: string): string {
  if (mimeType === DRIVE_FOLDER_MIME) return 'Folder';
  if (mimeType === 'application/vnd.google-apps.document') return 'Google Docs';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'Google Sheets';
  if (mimeType === 'application/vnd.google-apps.presentation') return 'Google Slides';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.startsWith('image/')) return 'Gambar';
  if (mimeType.startsWith('video/')) return 'Video';
  if (mimeType.startsWith('audio/')) return 'Audio';
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel')) return 'Spreadsheet';
  if (mimeType.includes('word') || mimeType.includes('document')) return 'Dokumen';
  if (mimeType.includes('presentation') || mimeType.includes('powerpoint')) return 'Presentasi';
  if (mimeType.includes('zip') || mimeType.includes('rar') || mimeType.includes('tar')) return 'Arsip';
  return 'File';
}
