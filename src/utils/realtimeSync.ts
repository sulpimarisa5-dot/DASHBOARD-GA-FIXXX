import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  type Query,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  db,
  hasFirestoreConfig,
  isOfflineOrTransientFirestoreError,
  isQuotaExceededError,
  logFirestoreError,
  OperationType,
  testConnection,
} from '../firebase';
import type { LocalErpDatabase } from './localErpStore';

// ============================================================================
// Constants & Cross-Tab Channel
// ============================================================================

const DEVICE_ID_STORAGE_KEY = 'mhkn_ga_device_id_v1';
const OFFLINE_QUEUE_STORAGE_KEY = 'mhkn_ga_offline_sync_queue_v1';
const QUEUE_PERSIST_ERROR_KEY = 'mhkn_ga_queue_persist_error_v1';
const SYNC_INTENTS_KEY = 'mhkn_ga_sync_intents_v1';
const SYNC_FAILURES_KEY = 'mhkn_ga_sync_failures_v1';
export const EVER_HAD_USERS_STORAGE_KEY = 'mhkn_ga_ever_had_users_v1';
const DB_BACKUP_STORAGE_KEY = 'mhkn_ga_standalone_db_backup_v1';
const BROADCAST_CHANNEL_NAME = 'mhkn_ga_realtime_sync_v1';
export const KV_UPDATED_EVENT = 'mhkn-ga-kv-updated';
export const REMOTE_SYNC_EVENT = 'mhkn-ga-remote-sync';
export const SYNC_STATUS_EVENT = 'mhkn-ga-sync-status';

const META_COLLECTION = 'ga_sync_meta';
const SLICES_COLLECTION = 'ga_sync_slices';
const RECORDS_COLLECTION = 'ga_sync_records';
const BLOBS_COLLECTION = 'ga_sync_blobs';
const KV_COLLECTION = 'ga_kv_docs';

const BLOB_REF_PREFIX = '__mhkn_blob__:';
// Ambang chunk diturunkan agar beberapa foto <120rb char tidak menumpuk
// inline dalam satu dokumen Firestore (>1MB -> ditolak permanen).
const BLOB_CHUNK_CHARS = 60_000;
const MAX_BLOB_CHUNKS = 400; // ~24jt char; di atas ini string ditolak eksplisit, bukan inline
const MAX_QUEUE_ITEMS = 5000;
export const DATA_CLEAR_CUTOFF_MS = 1798605949781; // pengosongan dashboard 30 Des 2026
export const ASSET_CLEAR_CUTOFF_MS = 1798606025000; // pengosongan aset 30 Des 2026
const STRIPPED_RECORDS_KEY = 'mhkn_ga_stripped_records_v1';
const UPLOADED_BLOBS_KEY = 'mhkn_ga_uploaded_blobs_v1';
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60_000;
const FLUSH_DEBOUNCE_MS = 220;
const KV_BASELINES_KEY = 'mhkn_ga_kv_record_baselines_v1';
const MAX_PERMANENT_ATTEMPTS = 10;
const MAX_HYDRATED_BLOB_CACHE_CHARS = 24_000_000;
const RETRY_BASE_MS = 3_000;
const RETRY_MAX_MS = 60_000;
// Listener onSnapshot yang error DIMATIKAN SDK Firestore (izin/index/auth):
// tanpa resubscribe device basi sampai reload manual. Retry backoff di bawah
// menghidupkannya lagi; query composite-index yang belum ada dicoba lebih
// jarang agar tidak membakar kuota, tetapi tetap pulih bila index dibuat.
const LISTENER_RETRY_BASE_MS = 3_000;
const LISTENER_RETRY_MAX_MS = 60_000;
const LISTENER_INDEX_RETRY_MAX_MS = 5 * 60_000;
// Hidrasi blob & flush paralel terbatas: sekuensial membuat snapshot awal
// ratusan record berfoto memblokir perubahan live di belakang snapshotChain,
// dan antrean ratusan op butuh 2 round-trip berurutan per op.
const HYDRATE_CONCURRENCY = 8;
const FLUSH_CONCURRENCY = 6;
const BLOB_DOWNLOAD_TIMEOUT_MS = 20_000;

/** Jalankan worker atas items dengan konkurensi terbatas, urutan hasil tetap. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lanes = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  }));
  return results;
}

/** Delay resubscribe listener setelah error ke-n (1-based), backoff terbatas. */
export function listenerRetryDelayMs(attempt: number, errorCode = ''): number {
  const cap = errorCode.includes('failed-precondition')
    ? LISTENER_INDEX_RETRY_MAX_MS
    : LISTENER_RETRY_MAX_MS;
  return Math.min(cap, LISTENER_RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

/** Masih ada referensi blob yang belum terhidrasi di nilai ini? */
export function containsUnresolvedBlobRef(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.startsWith(BLOB_REF_PREFIX) && !value.startsWith(`${BLOB_REF_PREFIX}oversized:`);
  }
  if (Array.isArray(value)) return value.some(containsUnresolvedBlobRef);
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(containsUnresolvedBlobRef);
  }
  return false;
}

/**
 * Config / singleton slices synced as individual docs in `ga_sync_slices/{sliceKey}`.
 * Wrapped in `{ val: ... }` so Firestore `value is map` always passes cleanly.
 */
export const VALUE_SLICE_KEYS = [
  'settings',
  'externalWorksheetUrl',
  'externalWorksheetName',
  'dashboardAccessRules',
  'rolePermissions',
  'roles',
  'users',
  'departments',
  'locations',
  'assetCategories',
  'masterItems',
  'meetingRooms',
  // Flag monotonik: master pengguna pernah terisi. Sekali true tidak
  // pernah kembali false, agar PIN bawaan tidak hidup lagi setelah
  // master dikosongkan/dihapus.
  'everHadUsers',
] as const;

/**
 * Record-array slices synced per record in `ga_sync_records/{safeCompositeId}`.
 * Each device writes ONLY the changed/added/deleted records with `{ merge: true }`
 * + `serverTimestamp()`, preventing concurrent overwrites between HP, tablet, and desktop.
 */
export const RECORD_SLICE_KEYS = [
  'divisionOps',
  'slas',
  'inspections',
  'facilityTours',
  'operationalChecklists',
  'workPrograms',
  'risks',
  'meetingBookings',
  'vehicles',
  'vehicleUsage',
  'vehicleMaintenance',
  'vehicleTax',
  'vehicleWash',
  'vehicleCardUsage',
  'driverSims',
  'securityCctvOpenings',
  'securityCctvCompliance',
  'securitySlaEvaluations',
  'securityPatrolLogs',
  'linenStockCards',
  'linenCleanroomChecklists',
  'linenVendorChecklists',
  'linenFindings',
  'linenSlaEvaluations',
  'fleetOperationalLogs',
  'vehicleHygieneLogs',
  'mortuary',
  'mortuaryApdChecklists',
  'assets',
  'assetTransfers',
  'assetMaintenance',
  'assetAudits',
  'parkingCards',
  'parkingCardAudits',
  'accessCards',
  'accessCardAudits',
  'cardHistory',
  'parkingTransactions',
  'audits',
  'licenses',
  'budgets',
  'hygieneMonthlyLogs',
  'hygieneLogistics',
  'hygieneItems',
  'hygieneRefillLogs',
  'reportHistory',
  'activityLogs',
  'googleRequests',
  'benefitParkirForms',
  'manpowerSchedules',
  'manpowerCerts',
  'parkingMembers',
  'parkingCardSignatures',
] as const;

export type ValueSliceKey = (typeof VALUE_SLICE_KEYS)[number];
export type RecordSliceKey = (typeof RECORD_SLICE_KEYS)[number];

export interface SyncStatusSnapshot {
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  quotaExceeded: boolean;
  /** Ops yang gagal permanen: dipertahankan di antrean, tidak dibuang diam-diam. */
  failedCount: number;
  lastError: string | null;
  /** Antrean offline tidak muat disimpan ke localStorage (tetap di memori). */
  queuePersistError: boolean;
  /** Snapshot awal (slices/records/KV global) sudah diterapkan dari server. */
  initialSyncComplete: boolean;
  /** Kelengkapan data device ini: loading/complete/partial/error/local-only. */
  dataCompleteness: 'loading' | 'complete' | 'partial' | 'error' | 'local-only';
  /** Sumber yang terpotong batas query atau gagal, mis. records:20000. */
  incompleteSources: string[];
  /** Record ditahan marker kuota (foto/TTD belum ter-upload). */
  heldCount: number;
  /** Kegagalan yang belum bersih/diakui (mis. kalah konflik). */
  unresolvedFailureCount: number;
}

interface BroadcastMessage {
  type: 'db-updated' | 'kv-updated' | 'queue-flushed';
  source: string;
  deviceId: string;
  tabId: string;
  keys?: string[];
  atMs: number;
  /** Op yang sudah ter-flush tab pengirim: tab lain jangan menghidupkannya. */
  flushedOps?: Array<[string, number]>;
}

type QueuedOpKind = 'slice' | 'record' | 'kv' | 'blob';

interface QueuedSyncOp {
  opKey: string;
  kind: QueuedOpKind;
  docId: string;
  payload: Record<string, unknown>;
  updatedAtMs: number;
  attempts: number;
  lastError?: string;
  permanent?: boolean;
  nextRetryAtMs?: number;
}


/**
 * Jurnal intent ringkas untuk op yang tidak muat dipersist utuh ke
 * antrean (kuota). Edit direkonstruksi dari salinan lokal DB/KV saat
 * refresh, penghapusan direkonstruksi sebagai tombstone. Intent hanya
 * dibersihkan setelah op ter-ack cloud, kalah konflik (kegagalan
 * tercatat), atau antrean utuhnya terbukti tersimpan durabel.
 */
export interface SyncIntent {
  opKey: string;
  kind: QueuedOpKind;
  docId: string;
  updatedAtMs: number;
  deleted: boolean;
  baseHash: string;
  basisUnknown: boolean;
  sliceKey: string;
  recordId: string;
  kvKey: string;
  contentHash: string;
  source: string;
}

export interface SyncFailure {
  opKey: string;
  message: string;
  atMs: number;
  kind: 'conflict' | 'held' | 'permanent' | 'stale';
}

// --- Penyimpanan fallback durabel -------------------------------------------
// localStorage penuh tidak boleh menghilangkan marker/intent/kegagalan:
// korbankan cache yang bisa dibangun ulang, lalu sessionStorage (selamat
// refresh tab yang sama), lalu IndexedDB (selamat tutup tab) sebagai
// cermin async hanya saat jalur sinkron gagal.
function sessionStore(): Storage | null {
  try { return typeof window !== 'undefined' ? window.sessionStorage : null; } catch { return null; }
}
function sacrificeRebuildableCaches(): void {
  if (typeof window === 'undefined') return;
  for (const key of [UPLOADED_BLOBS_KEY, KV_BASELINES_KEY, DB_BACKUP_STORAGE_KEY]) {
    try { window.localStorage.removeItem(key); } catch { /* abaikan */ }
  }
  uploadedBlobIds.clear();
}
let idbPromise: Promise<IDBDatabase | null> | null = null;
function openFallbackIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!idbPromise) {
    idbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open('mhkn_ga_sync_fallback_v1', 1);
        req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return idbPromise;
}
function idbMirrorSet(key: string, value: string | null): void {
  void openFallbackIdb().then((idb) => {
    if (!idb) return;
    try {
      const store = idb.transaction('kv', 'readwrite').objectStore('kv');
      if (value === null) store.delete(key); else store.put(value, key);
    } catch { /* abaikan */ }
  });
}
async function idbMirrorGet(key: string): Promise<string | null> {
  const idb = await openFallbackIdb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const req = idb.transaction('kv', 'readonly').objectStore('kv').get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
/** Tulis sinkron durabel: localStorage -> korbankan cache -> session -> IDB. */
export function durableStorageSet(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  try { window.localStorage.setItem(key, value); idbMirrorSet(key, null); return true; } catch { /* lanjut */ }
  sacrificeRebuildableCaches();
  try { window.localStorage.setItem(key, value); idbMirrorSet(key, null); return true; } catch { /* lanjut */ }
  try {
    const ss = sessionStore();
    if (ss) { ss.setItem(key, value); idbMirrorSet(key, value); return true; }
  } catch { /* lanjut */ }
  idbMirrorSet(key, value);
  return false;
}
export function durableStorageGet(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const local = window.localStorage.getItem(key);
    if (local !== null) return local;
  } catch { /* lanjut */ }
  try { return sessionStore()?.getItem(key) ?? null; } catch { return null; }
}
export function durableStorageRemove(key: string): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(key); } catch { /* abaikan */ }
  try { sessionStore()?.removeItem(key); } catch { /* abaikan */ }
  idbMirrorSet(key, null);
}

// --- Flag ever-had-users (monotonik, tersinkron sebagai slice) --------------
export function hasEverHadUsersFlag(): boolean {
  return durableStorageGet(EVER_HAD_USERS_STORAGE_KEY) === '1';
}
export function markEverHadUsers(): void {
  if (!hasEverHadUsersFlag()) durableStorageSet(EVER_HAD_USERS_STORAGE_KEY, '1');
}

// --- Kegagalan belum bersih --------------------------------------------------
const syncFailures = new Map<string, SyncFailure>();
let syncFailuresLoaded = false;
function loadSyncFailures(): void {
  if (syncFailuresLoaded || typeof window === 'undefined') return;
  syncFailuresLoaded = true;
  try {
    const parsed = JSON.parse(durableStorageGet(SYNC_FAILURES_KEY) || '[]') as unknown;
    if (Array.isArray(parsed)) {
      for (const f of parsed as SyncFailure[]) {
        if (f && typeof f.opKey === 'string' && typeof f.message === 'string') {
          syncFailures.set(f.opKey, f);
        }
      }
    }
  } catch { /* korup: status antrean/marker tetap tampil */ }
}
function persistSyncFailures(): void {
  if (typeof window === 'undefined') return;
  const value = JSON.stringify(Array.from(syncFailures.values()).slice(-200));
  if (syncFailures.size === 0) durableStorageRemove(SYNC_FAILURES_KEY);
  else durableStorageSet(SYNC_FAILURES_KEY, value);
}
export function recordSyncFailure(opKey: string, message: string, kind: SyncFailure['kind'] = 'conflict'): void {
  loadSyncFailures();
  syncFailures.set(opKey, { opKey, message, atMs: Date.now(), kind });
  lastSyncError = message;
  persistSyncFailures();
  emitSyncStatus();
}
export function clearSyncFailure(opKey: string): void {
  loadSyncFailures();
  if (syncFailures.delete(opKey)) {
    persistSyncFailures();
    if (syncFailures.size === 0) lastSyncError = null;
    emitSyncStatus();
  }
}
/** Pengguna mengakui kegagalan konflik/stale; yang ditahan (held) tetap tampil. */
export function acknowledgeSyncFailures(): void {
  loadSyncFailures();
  let changed = false;
  for (const [opKey, failure] of Array.from(syncFailures.entries())) {
    if (failure.kind === 'conflict' || failure.kind === 'stale') {
      syncFailures.delete(opKey);
      changed = true;
    }
  }
  if (changed) {
    persistSyncFailures();
    if (syncFailures.size === 0) lastSyncError = null;
    emitSyncStatus();
  }
}
export function getSyncFailures(): SyncFailure[] {
  loadSyncFailures();
  return Array.from(syncFailures.values()).sort((a, b) => b.atMs - a.atMs);
}

// --- Jurnal intent ------------------------------------------------------------
const syncIntents = new Map<string, SyncIntent>();
let syncIntentsLoaded = false;
function loadSyncIntents(): void {
  if (syncIntentsLoaded || typeof window === 'undefined') return;
  syncIntentsLoaded = true;
  try {
    const parsed = JSON.parse(durableStorageGet(SYNC_INTENTS_KEY) || '[]') as unknown;
    if (Array.isArray(parsed)) {
      for (const intent of parsed as SyncIntent[]) {
        if (intent && typeof intent.opKey === 'string' && intent.docId) {
          const existing = syncIntents.get(intent.opKey);
          if (!existing || intent.updatedAtMs >= existing.updatedAtMs) {
            syncIntents.set(intent.opKey, intent);
          }
        }
      }
    }
  } catch { /* korup: marker antrean tetap memicu reconcile */ }
}
function persistSyncIntents(): boolean {
  if (typeof window === 'undefined') return true;
  if (syncIntents.size === 0) {
    durableStorageRemove(SYNC_INTENTS_KEY);
    return true;
  }
  return durableStorageSet(SYNC_INTENTS_KEY, JSON.stringify(Array.from(syncIntents.values())));
}
export function getSyncIntents(): SyncIntent[] {
  loadSyncIntents();
  return Array.from(syncIntents.values());
}
export function recordSyncIntent(intent: SyncIntent): void {
  loadSyncIntents();
  const existing = syncIntents.get(intent.opKey);
  if (!existing || intent.updatedAtMs >= existing.updatedAtMs) {
    syncIntents.set(intent.opKey, intent);
    persistSyncIntents();
  }
}
export function clearSyncIntent(opKey: string, ackedAtMs = Number.MAX_SAFE_INTEGER): void {
  loadSyncIntents();
  const existing = syncIntents.get(opKey);
  if (existing && existing.updatedAtMs <= ackedAtMs) {
    syncIntents.delete(opKey);
    persistSyncIntents();
  }
}
export function buildSyncIntent(op: QueuedSyncOp): SyncIntent {
  return {
    opKey: op.opKey,
    kind: op.kind,
    docId: op.docId,
    updatedAtMs: op.updatedAtMs,
    deleted: op.payload.deleted === true,
    baseHash: typeof op.payload.baseHash === 'string' ? op.payload.baseHash : '',
    basisUnknown: op.payload.basisUnknown === true,
    sliceKey: String(op.payload.sliceKey ?? ''),
    recordId: String(op.payload.recordId ?? ''),
    kvKey: String(op.payload.key ?? ''),
    contentHash: pendingOpContentHash(op),
    source: String(op.payload.source ?? 'sync-intent'),
  };
}

/**
 * Basis edit belum diketahui (snapshot awal belum lengkap dan dokumen
 * belum pernah terlihat dari cloud): edit ini tidak boleh menimpa versi
 * yang lebih dulu masuk cloud hanya karena stempel kliennya lebih baru.
 */
export function shouldMarkBasisUnknown(input: {
  snapshotComplete: boolean;
  cloudKnown: boolean;
}): boolean {
  return !input.snapshotComplete && !input.cloudKnown;
}
/** Yang dulu masuk cloud menang atas edit berbasis kosong/tidak dikenal. */
export function isFirstInCloudConflict(input: {
  basisUnknown: boolean;
  baseHash: string;
  remoteExists: boolean;
  remoteHash: string;
  payloadHash: string;
}): boolean {
  if (!input.remoteExists || input.remoteHash === input.payloadHash) return false;
  if (input.baseHash) return input.remoteHash !== input.baseHash;
  return input.basisUnknown;
}

interface LocalDbAdapter {
  getDb: () => LocalErpDatabase;
  applyRemoteDbPatch: (mutator: (db: LocalErpDatabase) => boolean, source: string) => boolean | void;
  notifyLocalMutated: (source: string) => void;
  /** Tab lain menulis DB lokal: cache memori tab ini basi, buang sebelum baca ulang. */
  invalidateCache?: () => void;
}

// ============================================================================
// Runtime Identity & Singleton State
// ============================================================================

function safeRandomToken(len = 8): string {
  return Math.random().toString(36).slice(2, 2 + len);
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_');
  if (cleaned.length <= 120 && cleaned.length > 0) return cleaned;
  // Deterministic FNV-1a hash fallback for very long IDs
  let h = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const suffix = (h >>> 0).toString(36);
  return `${cleaned.slice(0, Math.max(1, 108 - suffix.length))}_${suffix}`;
}

function makeRecordDocId(sliceKey: string, recordId: string): string {
  return sanitizeId(`${sliceKey}__${recordId}`);
}

function makeKvDocId(key: string): string {
  return sanitizeId(`kv__${key}`);
}

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_\-]{6,64}$/.test(existing)) return existing;
    const next = `dev_${Date.now().toString(36)}_${safeRandomToken(8)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return `dev_${safeRandomToken(10)}`;
  }
}

const DEVICE_ID = getOrCreateDeviceId();
const TAB_ID = `tab_${Date.now().toString(36)}_${safeRandomToken(6)}`;

let dbAdapter: LocalDbAdapter | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let unsubscribers: Unsubscribe[] = [];
let started = false;
let isFlushing = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelayMs = RETRY_BASE_MS;
let quotaExceededFlag = false;
let lastSyncedAtIso: string | null = null;
let lastSyncError: string | null = null;
let queuePersistErrorFlag = false;
let flushAgainRequested = false;
// Antrean sesi sebelumnya gagal dipersist (kuota): op bisa hilang saat
// refresh, sedangkan baseline lokal menganggap record sudah tersinkron.
// Setelah snapshot inti lengkap, record lokal yang dokumennya tidak ada
// di cloud diantre ulang sekali (reconcileStrandedLocalData).
let needsQueueReconcile = false;
let queueReconcileLegacy = false;
let queueReconcileDone = false;
const cloudKnownDocKeys = new Set<string>();
// Listener yang sedang mati karena error dan menunggu resubscribe.
const deadListeners = new Set<string>();
let listenerRestartTimer: ReturnType<typeof setTimeout> | null = null;
let listenerRestartDelayMs = 30_000;
let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let authUnsubscribe: Unsubscribe | null = null;
// Diisi startRealtimeSync: hidupkan lagi listener mati / semua listener.
let reviveDeadListeners: (() => void) | null = null;
let restartAllListeners: (() => void) | null = null;

/**
 * Blob gagal terunduh (chunk belum ada/timeout): dokumennya tidak ditandai
 * ter-apply, dan listener di-restart berkala agar snapshot di-emit ulang
 * dan hidrasi dicoba lagi tanpa reload manual. Backoff agar blob yang
 * permanen hilang tidak memicu restart terus-menerus.
 */
function scheduleRehydrationRestart(): void {
  if (!started || listenerRestartTimer) return;
  const delay = listenerRestartDelayMs;
  listenerRestartDelayMs = Math.min(listenerRestartDelayMs * 2, 5 * 60_000);
  listenerRestartTimer = setTimeout(() => {
    listenerRestartTimer = null;
    if (started) restartAllListeners?.();
  }, delay);
}
// Kelengkapan snapshot awal per sumber listener. "Received" (snapshot
// tiba dari server) BUKAN "applied" (isi snapshot selesai diterapkan ke
// DB lokal/KV lewat snapshotChain, termasuk hidrasi blob): flush dan
// reconcile hanya boleh jalan setelah applied, karena sebelum itu basis
// cloud (cloudKnownDocKeys/baseHash/isi lokal) belum mencerminkan server
// dan op basi / record lokal yang sebenarnya ada di cloud bisa menimpa
// atau ter-upload ulang membabi buta. Error listener dan timeout TIDAK
// membuka gerbang; listener di-resubscribe (backoff/online/auth) sampai
// snapshot server benar-benar diterapkan.
export interface SnapshotSourceState {
  received: boolean;
  applied: boolean;
  truncated: boolean;
  error: string | null;
}
const snapshotSources = new Map<string, SnapshotSourceState>();
const CORE_SNAPSHOT_SOURCES = ['slices', 'records-global', 'kv-global'];
/** Semua sumber yang disebut sudah menerapkan snapshot server awalnya. */
export function initialSnapshotsApplied(
  states: ReadonlyMap<string, SnapshotSourceState>,
  sources: readonly string[],
): boolean {
  return sources.every((src) => states.get(src)?.applied === true);
}
/**
 * Semua sumber applied DAN jendelanya terbukti utuh (tidak terpotong
 * batas query, tidak error). Hanya dalam keadaan ini ketiadaan dokumen
 * lokal di snapshot adalah bukti dokumen itu tidak ada di cloud, jadi
 * hanya ini yang boleh memicu re-upload record lokal yang absen.
 */
export function initialSnapshotsComplete(
  states: ReadonlyMap<string, SnapshotSourceState>,
  sources: readonly string[],
): boolean {
  return sources.every((src) => {
    const st = states.get(src);
    return Boolean(st?.applied && !st.truncated && !st.error);
  });
}
let reconcileScheduleTimer: ReturnType<typeof setTimeout> | null = null;
function markSnapshotSource(source: string, patch: Partial<SnapshotSourceState>): void {
  const prev = snapshotSources.get(source) ?? { received: false, applied: false, truncated: false, error: null };
  snapshotSources.set(source, { ...prev, ...patch });
  emitSyncStatus();
  // Snapshot inti selesai diterapkan: op yang ditahan gerbang boleh jalan.
  if (initialSyncGateOpen() && pendingOfflineQueue.size > 0) scheduleFlush(300);
  // Reconcile dicoba lagi tiap ada sumber yang baru applied; di dalamnya
  // tiap bagian hanya jalan bila sumbernya terbukti lengkap.
  if (patch.applied && needsQueueReconcile && !queueReconcileDone && !reconcileScheduleTimer) {
    reconcileScheduleTimer = setTimeout(() => {
      reconcileScheduleTimer = null;
      reconcileStrandedLocalData();
    }, 300);
  }
}
function initialSyncComplete(): boolean {
  if (!hasFirestoreConfig) return true;
  if (!started) return false;
  return initialSnapshotsApplied(snapshotSources, CORE_SNAPSHOT_SOURCES);
}
export async function waitForInitialSync(): Promise<boolean> {
  // Auto-pull Sheets tidak boleh mendahului snapshot cloud. Tunggu sampai
  // snapshot inti applied; error listener ditahan (resubscribe) bukan
  // dilewati dengan data lokal yang belum lengkap.
  for (;;) {
    if (!hasFirestoreConfig) return true;
    if (started && initialSyncComplete()) return true;
    await new Promise((r)=>setTimeout(r,500));
  }
}
function initialSyncGateOpen(): boolean {
  if (!hasFirestoreConfig || !started) return true;
  return initialSyncComplete();
}
function incompleteSourceList(): string[] {
  const out: string[] = [];
  for (const [src, st] of snapshotSources.entries()) {
    if (st.error) out.push(`${src}:error`);
    else if (st.truncated) out.push(`${src}:truncated`);
    else if (!st.applied && CORE_SNAPSHOT_SOURCES.includes(src)) out.push(`${src}:loading`);
  }
  return out;
}
// Ops yang sudah ter-upload dari tab ini, agar persist antrean antar-tab
// tidak menghidupkan lagi op lama dari salinan tab lain.
const flushedOpTimestamps = new Map<string, number>();
// Waktu record remote pertama tiba di tab ini (untuk guard save basi).
const remoteRecordArrivalMs = new Map<string, number>();
const remoteRecordDocMs = new Map<string, number>();
export function getRemoteRecordDocMs(sliceKey: string, recordId: string): number {
  return remoteRecordDocMs.get(`${sliceKey}::${recordId}`) ?? 0;
}
// Penyedia status eksternal (antrean wash/RFID di fleetFirestoreSync) agar
// badge tidak menampilkan Live saat antrean lain masih gagal/tertahan.
type ExternalSyncStatus = {
  pendingCount: number;
  failedCount: number;
  lastError: string | null;
  queuePersistError?: boolean;
  incompleteSources?: string[];
};
let externalSyncStatusProvider: (() => ExternalSyncStatus) | null = null;
export function registerExternalSyncStatusProvider(provider: () => ExternalSyncStatus): void {
  externalSyncStatusProvider = provider;
  emitSyncStatus();
}
export function getRemoteRecordArrivalMs(sliceKey: string, recordId: string): number {
  return remoteRecordArrivalMs.get(`${sliceKey}::${recordId}`) ?? 0;
}
// Baseline per-record untuk KV array-of-record (Log Kendaraan, Linen, dst).
const kvRecordBaselines = new Map<string, Map<string, { hash: string; arrivedMs: number; remote: boolean; docMs?: number }>>();
const kvLastLocalSaveMs = new Map<string, number>();
let kvBaselinesLoaded = false;
function loadKvBaselines(): void {
  if (kvBaselinesLoaded || typeof window === 'undefined') return;
  kvBaselinesLoaded = true;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KV_BASELINES_KEY) || '{}') as Record<string, Record<string, { hash: string; docMs?: number }>>;
    for (const [key, entries] of Object.entries(parsed)) {
      if (!entries || typeof entries !== 'object') continue;
      const map = kvRecordBaselines.get(key) ?? new Map();
      for (const [recId, entry] of Object.entries(entries)) {
        if (entry && typeof entry.hash === 'string' && !map.has(recId)) {
          map.set(recId, { hash: entry.hash, arrivedMs: 0, remote: true, docMs: Number(entry.docMs) || 0 });
        }
      }
      kvRecordBaselines.set(key, map);
    }
  } catch { /* baseline korup: snapshot remote akan mengisi ulang */ }
}
function persistKvBaselines(): void {
  if (typeof window === 'undefined') return;
  try {
    const out: Record<string, Record<string, { hash: string; docMs: number }>> = {};
    let total = 0;
    for (const [key, map] of kvRecordBaselines.entries()) {
      out[key] = {};
      for (const [recId, entry] of map.entries()) {
        if (total >= 8000) break;
        out[key][recId] = { hash: entry.hash, docMs: entry.docMs ?? 0 };
        total += 1;
      }
    }
    window.localStorage.setItem(KV_BASELINES_KEY, JSON.stringify(out));
  } catch { /* kuota: baseline hanya optimasi anti-upload-ulang */ }
}
// Blob yang sudah pernah ter-upload dari perangkat ini: jangan upload ulang
// chunk foto yang sama setiap record berubah di field lain.
const uploadedBlobIds = new Set<string>();
let uploadedBlobsLoaded = false;
function loadUploadedBlobIds(): void {
  if (uploadedBlobsLoaded || typeof window === 'undefined') return;
  uploadedBlobsLoaded = true;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(UPLOADED_BLOBS_KEY) || '[]') as unknown;
    if (Array.isArray(parsed)) for (const id of parsed) if (typeof id === 'string') uploadedBlobIds.add(id);
  } catch { /* abaikan */ }
}
export function hasUploadedBlob(blobId: string): boolean {
  loadUploadedBlobIds();
  return uploadedBlobIds.has(blobId);
}
export function markUploadedBlob(blobId: string): void {
  if (!blobId) return;
  loadUploadedBlobIds();
  if (!uploadedBlobIds.has(blobId)) {
    uploadedBlobIds.add(blobId);
    persistUploadedBlobIds();
  }
}
export function blobIdForContent(value: string): string {
  return sanitizeId(`bl_${hashString(value).replace(/[^a-zA-Z0-9]/g, '_')}`);
}
function persistUploadedBlobIds(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UPLOADED_BLOBS_KEY, JSON.stringify(Array.from(uploadedBlobIds).slice(-3000)));
  } catch { /* kuota: dedupe hanya optimasi */ }
}
/** Record yang foto/TTD-nya dikosongkan lokal karena kuota: jangan upload versi kosong ke cloud. */
export function loadStrippedRecordKeys(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  const out = new Set<string>();
  // Union local + fallback session: marker yang hanya muat di fallback
  // tetap terbaca setelah refresh, tidak hilang diam-diam.
  for (const raw of [durableStorageGet(STRIPPED_RECORDS_KEY)]) {
    try {
      const parsed = JSON.parse(raw || '[]') as unknown;
      if (Array.isArray(parsed)) {
        for (const x of parsed) if (typeof x === 'string') out.add(x);
      }
    } catch { /* abaikan salinan korup */ }
  }
  try {
    const parsed = JSON.parse(sessionStore()?.getItem(STRIPPED_RECORDS_KEY) || '[]') as unknown;
    if (Array.isArray(parsed)) {
      for (const x of parsed) if (typeof x === 'string') out.add(x);
    }
  } catch { /* abaikan */ }
  return out;
}
export function saveStrippedRecordKeys(keys: Set<string>): boolean {
  if (typeof window === 'undefined') return true;
  const prevSize = loadStrippedRecordKeys().size;
  let ok = true;
  if (keys.size === 0) {
    durableStorageRemove(STRIPPED_RECORDS_KEY);
  } else {
    // Marker kuota adalah pengaman anti-timpa cloud: durableStorageSet
    // mengorbankan cache rebuildable lalu memakai fallback session/IDB.
    ok = durableStorageSet(STRIPPED_RECORDS_KEY, JSON.stringify(Array.from(keys)));
  }
  emitSyncStatus();
  if (keys.size < prevSize) {
    // Storage bebas/marker bersih: intent held dicoba lagi.
    setTimeout(() => { try { reconstructSyncIntents(); } catch { /* abaikan */ } }, 0);
  }
  return ok;
}
// Hash foto/TTD lengkap per marker (format sama dengan localErpStore):
// membedakan foto yang diganti/dihapus dari versi slim hasil kuota.
const STRIPPED_RICH_META_KEY = 'mhkn_ga_stripped_rich_meta_v1';
export function collectRichHashes(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > 100) out.push(hashString(value));
    return out;
  }
  if (Array.isArray(value)) { value.forEach((v) => collectRichHashes(v, out)); return out; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'dataBase64' && typeof v === 'string' && v.length > 100) out.push(hashString(v));
      else collectRichHashes(v, out);
    }
  }
  return out;
}
export function collectRichByPath(value: unknown, path = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > 100) out[path] = hashString(value);
    return out;
  }
  if (Array.isArray(value)) { value.forEach((v, i) => collectRichByPath(v, `${path}[${i}]`, out)); return out; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const childPath = path ? `${path}.${k}` : k;
      if (k === 'dataBase64' && typeof v === 'string' && v.length > 100) out[childPath] = hashString(v);
      else collectRichByPath(v, childPath, out);
    }
  }
  return out;
}
export function loadStrippedRichMeta(key: string): { hashes: string[]; paths: Record<string, string> } {
  try {
    const parsed = JSON.parse(durableStorageGet(STRIPPED_RICH_META_KEY) || '{}') as Record<string, unknown>;
    const entry = parsed?.[key];
    if (Array.isArray(entry)) {
      return { hashes: entry.filter((x): x is string => typeof x === 'string'), paths: {} };
    }
    if (entry && typeof entry === 'object') {
      const e = entry as { hashes?: unknown; paths?: unknown };
      return {
        hashes: Array.isArray(e.hashes) ? e.hashes.filter((x): x is string => typeof x === 'string') : [],
        paths: e.paths && typeof e.paths === 'object' ? (e.paths as Record<string, string>) : {},
      };
    }
  } catch { /* abaikan */ }
  return { hashes: [], paths: {} };
}
export function saveStrippedRichMeta(key: string, value: unknown): void {
  try {
    const parsed = JSON.parse(durableStorageGet(STRIPPED_RICH_META_KEY) || '{}') as Record<string, unknown>;
    const paths = collectRichByPath(value);
    const hashes = Object.values(paths);
    if (hashes.length > 0) parsed[key] = { hashes, paths }; else delete parsed[key];
    durableStorageSet(STRIPPED_RICH_META_KEY, JSON.stringify(parsed));
  } catch { /* marker utama tetap pengaman */ }
}
/**
 * Marker kuota boleh dibersihkan bila semua foto/TTD lama kembali, atau
 * setiap slot foto terisi lagi (diganti foto baru). Versi slim kosong
 * tidak pernah membersihkan marker hanya karena storage bebas.
 */
export function strippedMarkerResolved(
  expected: { hashes: string[]; paths: Record<string, string> },
  currentValue: unknown,
): boolean {
  const currentPaths = collectRichByPath(currentValue);
  const expectedPaths = Object.keys(expected.paths);
  if (expectedPaths.length > 0) {
    return expectedPaths.every((path) => Boolean(currentPaths[path]));
  }
  if (expected.hashes.length === 0) return Object.keys(currentPaths).length > 0;
  return Object.keys(currentPaths).length >= expected.hashes.length;
}
export function clampFutureMs(ms: number, nowMs: number = Date.now()): number {
  // Jam perangkat yang jauh di depan tidak boleh menang selamanya.
  return Math.min(ms, nowMs + CLOCK_SKEW_TOLERANCE_MS);
}
export function recordOwnTimestampMs(data: Record<string, unknown> | undefined): number {
  if (!data) return 0;
  const candidates = [
    Number(data.updatedAtMs) || 0,
    Number(data.createdAtMs) || 0,
    Date.parse(String(data.updatedAt || '')) || 0,
    Date.parse(String(data.createdAt || '')) || 0,
    Date.parse(String(data.savedAt || '')) || 0,
  ];
  return Math.max(...candidates);
}
export function isPreClearRecord(sliceKey: string, data: Record<string, unknown> | undefined, incomingMs = 0): boolean {
  if (sliceKey === 'vehicles') return false; // master kendaraan tidak dikosongkan 30 Des
  const cutoff = ['assets', 'assetTransfers', 'assetMaintenance', 'assetAudits'].includes(sliceKey)
    ? ASSET_CLEAR_CUTOFF_MS : DATA_CLEAR_CUTOFF_MS;
  const own = recordOwnTimestampMs(data);
  // Benefit/TTD kartu tanpa tanggal simpan sendiri: nilai dari waktu
  // tulis dokumennya. Dokumen yang ditulis ke cloud SETELAH pengosongan
  // (incomingMs > cutoff) adalah data sah pasca-pengosongan dan tidak
  // boleh hilang saat refresh hanya karena isinya tidak berstempel;
  // tanpa bukti itu (incomingMs 0 = salinan lokal / pra-pengosongan)
  // tetap dianggap pra-pengosongan agar HP lama tidak meng-upload ulang
  // data lama bertanggal baru.
  if (own === 0 && (sliceKey === 'benefitParkirForms' || sliceKey === 'parkingCardSignatures')) {
    return !(incomingMs > cutoff);
  }
  // Record lama yang diedit setelah pengosongan (updatedAtMs baru) tetap sah.
  if (own > 0) return own <= cutoff;
  // Tanpa field waktu sama sekali: pakai waktu tulis dokumennya.
  return incomingMs > 0 && incomingMs <= cutoff;
}

// Fingerprints prevent redundant writes & echo loops
const lastValueSliceHashes = new Map<string, string>();
const lastRecordHashes = new Map<string, Map<string, string>>(); // sliceKey -> (recordId -> hash)
const lastAttachmentHashes = new Map<string, string>();
const appliedDocTimestamps = new Map<string, number>(); // `${collection}::${docId}` -> updatedAtMs
const pendingOfflineQueue = new Map<string, QueuedSyncOp>();
// Hash isi terbungkus (blob=ref) terakhir yang dikenal per dokumen, sebagai
// baseHash: save basi yang berangkat dari isi lama terdeteksi saat flush.
const wrappedDocHashes = new Map<string, string>();
// Chunk blob yang benar-benar sudah ter-upload sesi ini per blobId, agar
// blob parsial (sebagian chunk terpotong antrean) tidak ditandai lengkap.
const flushedBlobChunks = new Map<string, Set<number>>();

// Cache hydrated blobs in memory to avoid re-reading immutable chunks
const hydratedBlobCache = new Map<string, string>();

// Keep track of whether initial baseline from in-memory DB was captured
let baselineCaptured = false;

export function registerLocalDbAdapter(adapter: LocalDbAdapter): void {
  dbAdapter = adapter;
  captureBaselineFromDb(adapter.getDb());
}

// ============================================================================
// Serialization, Hashing & Blob Chunking
// ============================================================================

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value, (_, v) => {
      if (v === undefined) return null;
      return v;
    });
  } catch {
    return '';
  }
}

function hashString(input: string): string {
  // Empat hash independen: ID blob dari isi tidak boleh bertabrakan antar
  // foto berbeda (dedupe akan menukar foto orang lain).
  let h = 2166136261;
  let h2 = 5381;
  let h3 = 0x811c9dc5 ^ input.length;
  let h4 = 0x01000193 ^ (input.length * 31);
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h ^= c;
    h = Math.imul(h, 16777619);
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
    h3 = Math.imul(h3 ^ c, 0x01000193) >>> 0;
    h4 = (Math.imul(h4, 31) + c) >>> 0;
  }
  return `${input.length}:${(h >>> 0).toString(36)}:${h2.toString(36)}:${h3.toString(36)}:${h4.toString(36)}`;
}

/** Stringify kanonis (kunci terurut) agar hash isi lokal vs Firestore sebanding. */
export function canonicalStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalStringify(v)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
export function canonicalHash(value: unknown): string {
  return hashString(canonicalStringify(value));
}
/**
 * Stempel monotonik: edit baru di device berjam tertinggal tetap lebih baru
 * dari dokumen yang sudah dikenal, tanpa mengadopsi jam masa depan jauh.
 */
export function nextSyncStampMs(knownMs: number, nowMs: number = Date.now()): number {
  // knownMs berasal dari serverTimestamp dokumen yang dikenal, jadi
  // mengadopsinya aman walau jam lokal tertinggal jauh. Batas 30 hari
  // hanya pengaman dari stempel klien lama yang teracuni jam masa depan.
  if (!knownMs) return nowMs;
  return Math.max(nowMs, Math.min(knownMs + 1, nowMs + 30 * 86_400_000));
}
/** Waktu dokumen dari serverTimestamp Firestore; fallback stempel klien ter-clamp. */
export function serverDocMs(rawData: Record<string, unknown>): number {
  const ts = rawData.updatedAt as { toMillis?: () => number; seconds?: number } | undefined;
  try {
    if (ts && typeof ts.toMillis === 'function') {
      const ms = ts.toMillis();
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
    if (ts && typeof ts.seconds === 'number' && ts.seconds > 0) return ts.seconds * 1000;
  } catch { /* fallback di bawah */ }
  return clampFutureMs(Number(rawData.updatedAtMs) || 0);
}
/** Referensi blob dalam payload: [blobId, totalChunk]. */
export function referencedBlobs(payload: unknown): Array<{ blobId: string; total: number }> {
  const out = new Map<string, number>();
  for (const m of stableStringify(payload).matchAll(/__mhkn_blob__:([A-Za-z0-9_\-]+):(\d+)/g)) {
    if (m[1] !== 'oversized') out.set(m[1], Number(m[2]) || 0);
  }
  return Array.from(out.entries()).map(([blobId, total]) => ({ blobId, total }));
}

/**
 * Firestore rejects `undefined` anywhere inside maps/arrays.
 * Converts undefined object properties to omitted keys and undefined array elements to null.
 */
function stripUndefined<T>(value: T): T {
  if (value === null || value === undefined) return null as T;
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : stripUndefined(item))) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

function extractLargeBlobs(
  value: unknown,
  sliceKey: string,
  ownerHint: string,
  updatedAtMs: number,
  blobOps: QueuedSyncOp[],
  threshold = BLOB_CHUNK_CHARS,
): unknown {
  if (typeof value === 'string' && value.length > threshold && (value.startsWith('data:') || value.length > BLOB_CHUNK_CHARS)) {
    const total = Math.ceil(value.length / BLOB_CHUNK_CHARS);
    if (total > MAX_BLOB_CHUNKS) {
      // Terlalu besar untuk di-sync: tandai eksplisit, jangan inline (dokumen
      // pasti ditolak Firestore) dan jangan diam-diam mengosongkan.
      lastSyncError = `Lampiran terlalu besar untuk disinkronkan (${Math.round(value.length / 1024)} KB). Perkecil foto lalu simpan ulang.`;
      emitSyncStatus();
      return `${BLOB_REF_PREFIX}oversized:${total}`;
    }
    {
      loadUploadedBlobIds();
      // ID hanya dari isi: foto identik di record/field mana pun berbagi
      // chunk yang sama, tidak ada salinan duplikat per pemilik.
      const blobId = blobIdForContent(value);
      if (uploadedBlobIds.has(blobId)) return `${BLOB_REF_PREFIX}${blobId}:${total}`;
      for (let idx = 0; idx < total; idx += 1) {
        const chunk = value.slice(idx * BLOB_CHUNK_CHARS, (idx + 1) * BLOB_CHUNK_CHARS);
        const docId = sanitizeId(`${blobId}_${idx}`);
        blobOps.push({
          opKey: `${BLOBS_COLLECTION}::${docId}`,
          kind: 'blob',
          docId,
          updatedAtMs,
          attempts: 0,
          payload: {
            blobId,
            index: idx,
            total,
            sliceKey: sanitizeId(sliceKey),
            chunk,
            updatedAtMs,
            deviceId: DEVICE_ID,
          },
        });
      }
      return `${BLOB_REF_PREFIX}${blobId}:${total}`;
    }
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => extractLargeBlobs(item, sliceKey, `${ownerHint}_${i}`, updatedAtMs, blobOps, threshold));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = extractLargeBlobs(v, sliceKey, `${ownerHint}_${k}`, updatedAtMs, blobOps, threshold);
    }
    return out;
  }
  return value;
}

export function wrapForFirestore(value: unknown, sliceKey: string, ownerHint: string, updatedAtMs: number, blobOps: QueuedSyncOp[]): unknown {
  for (const threshold of [BLOB_CHUNK_CHARS, 20_000, 6_000, 1_500]) {
    const trial: QueuedSyncOp[] = [];
    const wrapped = extractLargeBlobs(value, sliceKey, ownerHint, updatedAtMs, trial, threshold);
    if (stableStringify(wrapped).length <= 850_000 || threshold === 1_500) { blobOps.push(...trial); return wrapped; }
  }
  return value;
}
const hydratedBlobInflight = new Map<string, Promise<string>>();
let hydratedBlobCacheChars = 0;
function cacheHydratedBlob(cacheKey: string, value: string): void {
  const prev = hydratedBlobCache.get(cacheKey);
  if (prev !== undefined) hydratedBlobCacheChars -= prev.length;
  hydratedBlobCache.delete(cacheKey);
  hydratedBlobCache.set(cacheKey, value);
  hydratedBlobCacheChars += value.length;
  // Cache unduhan dibatasi (LRU): foto lama tidak menumpuk di memori HP.
  while (hydratedBlobCacheChars > MAX_HYDRATED_BLOB_CACHE_CHARS && hydratedBlobCache.size > 1) {
    const oldestKey = hydratedBlobCache.keys().next().value as string;
    hydratedBlobCacheChars -= hydratedBlobCache.get(oldestKey)?.length ?? 0;
    hydratedBlobCache.delete(oldestKey);
  }
}
export async function hydrateLargeBlobs(value: unknown): Promise<unknown> {
  if (typeof value === 'string' && value.startsWith(BLOB_REF_PREFIX)) {
    const rest = value.slice(BLOB_REF_PREFIX.length);
    const sep = rest.lastIndexOf(':');
    if (sep > 0) {
      const blobId = rest.slice(0, sep);
      const total = Number(rest.slice(sep + 1));
      if (Number.isFinite(total) && total >= 1 && total <= MAX_BLOB_CHUNKS) {
        const cacheKey = `${blobId}:${total}`;
        const cached = hydratedBlobCache.get(cacheKey);
        if (cached !== undefined) {
          cacheHydratedBlob(cacheKey, cached); // sentuh LRU
          return cached;
        }
        // Unduhan blob yang sama dari banyak record digabung satu proses.
        const inflight = hydratedBlobInflight.get(cacheKey);
        if (inflight) return inflight;
        const download = (async (): Promise<string> => {
          const parts: string[] = new Array(total);
          let failed = false;
          await Promise.all(Array.from({ length: total }, async (_, idx) => {
            const docId = sanitizeId(`${blobId}_${idx}`);
            try {
              const snap = await getDoc(doc(db, BLOBS_COLLECTION, docId));
              const chunk = snap.exists() ? snap.data()?.chunk : undefined;
              if (typeof chunk !== 'string') { failed = true; return; }
              parts[idx] = chunk;
            } catch (error) {
              logFirestoreError(error, OperationType.GET, `${BLOBS_COLLECTION}/${docId}`);
              failed = true;
            }
          }));
          if (failed) return value;
          const reassembled = parts.join('');
          cacheHydratedBlob(cacheKey, reassembled);
          return reassembled;
        })();
        // getDoc yang menggantung (jaringan macet) tidak boleh memblokir
        // snapshotChain selamanya: timeout -> ref dipertahankan, handler
        // menjadwalkan restart listener untuk mencoba hidrasi lagi.
        const timed = Promise.race([
          download,
          new Promise<string>((resolve) => {
            setTimeout(() => resolve(value), BLOB_DOWNLOAD_TIMEOUT_MS);
          }),
        ]);
        hydratedBlobInflight.set(cacheKey, timed);
        try { return await timed; } finally { hydratedBlobInflight.delete(cacheKey); }
      }
    }
  }
  if (Array.isArray(value)) {
    const out = await Promise.all(value.map((item) => hydrateLargeBlobs(item)));
    return out;
  }
  if (value && typeof value === 'object') {
    const entries = await Promise.all(
      Object.entries(value as Record<string, unknown>).map(async ([k, v]) => [k, await hydrateLargeBlobs(v)] as const),
    );
    return Object.fromEntries(entries);
  }
  return value;
}

// ============================================================================
// Persistent Local Offline Queue
// ============================================================================

function readStoredQueue(): QueuedSyncOp[] {
  if (typeof window === 'undefined') return [];
  const out = new Map<string, QueuedSyncOp>();
  // Union local + fallback session: antrean yang hanya muat di fallback
  // tetap terbaca setelah refresh.
  const raws: Array<string | null> = [];
  try { raws.push(window.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY)); } catch { /* abaikan */ }
  try { raws.push(sessionStore()?.getItem(OFFLINE_QUEUE_STORAGE_KEY) ?? null); } catch { /* abaikan */ }
  for (const raw of raws) {
    try {
      const parsed = JSON.parse(raw || '[]') as unknown;
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed as QueuedSyncOp[]) {
        if (!item || typeof item.opKey !== 'string' || !item.docId || !item.payload) continue;
        const normalized = (item.nextRetryAtMs ?? 0) >= Number.MAX_SAFE_INTEGER
          ? { ...item, nextRetryAtMs: Date.now() + 60_000 } : item;
        const existing = out.get(item.opKey);
        if (!existing || normalized.updatedAtMs >= existing.updatedAtMs) out.set(item.opKey, normalized);
      }
    } catch { /* salinan korup diabaikan, salinan lain/memori tetap dipakai */ }
  }
  return Array.from(out.values());
}

function loadOfflineQueue(): void {
  loadSyncIntents();
  loadSyncFailures();
  if (syncIntents.size > 0) {
    needsQueueReconcile = true;
    queuePersistErrorFlag = true;
  }
  // Gabung (bukan ganti) agar op dari tab lain / sesi ini tidak hilang.
  for (const item of readStoredQueue()) {
    const flushedAt = flushedOpTimestamps.get(item.opKey) ?? 0;
    if (flushedAt >= item.updatedAtMs) continue;
    const existing = pendingOfflineQueue.get(item.opKey);
    if (!existing || item.updatedAtMs >= existing.updatedAtMs) {
      pendingOfflineQueue.set(item.opKey, item);
    }
  }
}

function persistOfflineQueue(): void {
  if (typeof window === 'undefined') return;
  loadSyncIntents();
  // Merge-on-write antar-tab: baca antrean tersimpan, union per opKey
  // (versi terbaru menang), buang yang sudah ter-flush dari tab ini.
  const merged = new Map<string, QueuedSyncOp>();
  for (const item of readStoredQueue()) {
    const flushedAt = flushedOpTimestamps.get(item.opKey) ?? 0;
    if (flushedAt >= item.updatedAtMs) continue;
    merged.set(item.opKey, item);
  }
  for (const op of pendingOfflineQueue.values()) {
    const existing = merged.get(op.opKey);
    if (!existing || op.updatedAtMs >= existing.updatedAtMs) merged.set(op.opKey, op);
  }
  const items = Array.from(merged.values()).sort((a, b) => a.updatedAtMs - b.updatedAtMs);
  let toStore = items;
  if (items.length > MAX_QUEUE_ITEMS) {
    toStore = items.slice(-MAX_QUEUE_ITEMS);
    const keptChunks = new Map<string, Set<number>>();
    for (const op of toStore) {
      if (op.kind !== 'blob') continue;
      const id = String(op.payload.blobId || '');
      if (!keptChunks.has(id)) keptChunks.set(id, new Set());
      keptChunks.get(id)!.add(Number(op.payload.index) || 0);
    }
    toStore = toStore.filter((op) => {
      if (op.kind === 'blob') return true;
      return referencedBlobs(op.payload).every(({ blobId, total }) => {
        if (hasUploadedBlob(blobId)) return true;
        const kept = keptChunks.get(blobId);
        return Boolean(kept && total > 0 && kept.size >= total);
      });
    });
  }
  let storedKeys = new Set<string>();
  let storedDurably = false;
  const tryStore = (ops: QueuedSyncOp[]): boolean => {
    const value = JSON.stringify(ops);
    try {
      window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, value);
      try { sessionStore()?.removeItem(OFFLINE_QUEUE_STORAGE_KEY); } catch { /* abaikan */ }
      idbMirrorSet(OFFLINE_QUEUE_STORAGE_KEY, null);
      storedKeys = new Set(ops.map((op) => op.opKey));
      return true;
    } catch { /* lanjut fallback */ }
    // Korbankan cache rebuildable + backup DB sebelum menyerah pada kuota.
    sacrificeRebuildableCaches();
    try {
      window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, value);
      storedKeys = new Set(ops.map((op) => op.opKey));
      return true;
    } catch { /* lanjut fallback */ }
    try {
      const ss = sessionStore();
      if (ss) {
        ss.setItem(OFFLINE_QUEUE_STORAGE_KEY, value);
        idbMirrorSet(OFFLINE_QUEUE_STORAGE_KEY, value);
        storedKeys = new Set(ops.map((op) => op.opKey));
        return true;
      }
    } catch { /* lanjut */ }
    idbMirrorSet(OFFLINE_QUEUE_STORAGE_KEY, value);
    return false;
  };
  storedDurably = tryStore(toStore);
  if (!storedDurably) {
    // Kuota penuh: simpan subset aman (tanpa blob menggantung), sisanya
    // menjadi intent ringkas di bawah, bukan hilang saat refresh.
    const safe = [...toStore]
      .sort((a, b) => (a.kind === 'slice' ? 0 : a.kind === 'kv' ? 1 : 2) - (b.kind === 'slice' ? 0 : b.kind === 'kv' ? 1 : 2))
      .filter((op) => {
        if (op.kind === 'blob') return false;
        return referencedBlobs(op.payload).every(({ blobId }) => hasUploadedBlob(blobId));
      });
    storedDurably = tryStore(safe);
    if (storedDurably) toStore = safe;
  }
  const omitted = items.filter((op) => !storedKeys.has(op.opKey));
  // Op yang terpotong/dilewati menjadi intent: edit cloud yang sudah ada
  // dan penghapusan (tombstone) tidak lagi hilang/terhidupkan refresh.
  const omittedBlobIds = new Set(
    omitted.filter((op) => op.kind === 'blob').map((op) => String(op.payload.blobId || '')),
  );
  let intentsChanged = false;
  for (const op of items) {
    const needsIntent = omitted.includes(op)
      || (op.kind !== 'blob' && referencedBlobs(op.payload).some(({ blobId }) => omittedBlobIds.has(blobId)));
    if (op.kind === 'blob') continue;
    if (needsIntent) {
      const intent = buildSyncIntent(op);
      const existing = syncIntents.get(op.opKey);
      if (!existing || intent.updatedAtMs >= existing.updatedAtMs) {
        syncIntents.set(op.opKey, intent);
        intentsChanged = true;
      }
    } else if (storedKeys.has(op.opKey) && syncIntents.delete(op.opKey)) {
      // Antrean utuh terbukti tersimpan durabel: intent redundan.
      intentsChanged = true;
    }
  }
  // Intent op yang sudah ter-ack cloud dibersihkan; yang belum tetap.
  for (const intent of Array.from(syncIntents.values())) {
    const flushedAt = flushedOpTimestamps.get(intent.opKey) ?? 0;
    if (flushedAt >= intent.updatedAtMs) {
      syncIntents.delete(intent.opKey);
      intentsChanged = true;
    }
  }
  if (intentsChanged) persistSyncIntents();
  const hasOmitted = omitted.length > 0 || syncIntents.size > 0;
  queuePersistErrorFlag = hasOmitted || !storedDurably;
  if (queuePersistErrorFlag) {
    needsQueueReconcile = true;
    lastSyncError = 'Penyimpanan lokal penuh: sebagian antrean offline ditahan sebagai intent dan akan dicoba lagi, tidak dibuang.';
  }
  // Intent sudah ter-ack semua dan antrean durabel: reconcile intent
  // selesai. Marker legacy (tanpa intent) hanya dibersihkan reconcile
  // stranded yang terbukti lengkap, bukan persist yang kebetulan muat.
  if (!hasOmitted && storedDurably && !queueReconcileLegacy) needsQueueReconcile = false;
  setQueuePersistErrorMarker(queuePersistErrorFlag || needsQueueReconcile);
}

function setQueuePersistErrorMarker(on: boolean): void {
  if (typeof window === 'undefined') return;
  if (on) durableStorageSet(QUEUE_PERSIST_ERROR_KEY, '1');
  else durableStorageRemove(QUEUE_PERSIST_ERROR_KEY);
}

function emitSyncStatus(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent<SyncStatusSnapshot>(SYNC_STATUS_EVENT, {
        detail: getSyncStatus(),
      }),
    );
  } catch {
    // ignore
  }
}

export function getSyncStatus(): SyncStatusSnapshot {
  let failedCount = 0;
  for (const op of pendingOfflineQueue.values()) {
    if (op.permanent || op.attempts >= MAX_PERMANENT_ATTEMPTS || (op.nextRetryAtMs ?? 0) >= Number.MAX_SAFE_INTEGER) failedCount += 1;
  }
  let external: ExternalSyncStatus = { pendingCount: 0, failedCount: 0, lastError: null };
  try { external = externalSyncStatusProvider?.() ?? external; } catch { /* abaikan */ }
  loadSyncFailures();
  loadSyncIntents();
  // Foto/TTD ditahan marker kuota dan kegagalan konflik yang belum
  // bersih adalah kegagalan nyata walau antrean kosong: badge tidak
  // boleh menampilkan Live Sync Connected.
  const heldCount = loadStrippedRecordKeys().size;
  const unresolvedFailureCount = syncFailures.size;
  const pendingCount = new Set([...pendingOfflineQueue.keys(), ...syncIntents.keys()]).size + external.pendingCount;
  const totalFailed = failedCount + external.failedCount + heldCount + unresolvedFailureCount;
  const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  const complete = initialSyncComplete();
  const incomplete = Array.from(new Set([...incompleteSourceList(), ...(external.incompleteSources ?? [])]));
  const hasSnapshotError = incomplete.some((src) => src.endsWith(':error'));
  const dataCompleteness: SyncStatusSnapshot['dataCompleteness'] = !hasFirestoreConfig
    ? 'local-only'
    : hasSnapshotError ? 'error'
    : !complete ? 'loading'
    : incomplete.length > 0 ? 'partial' : 'complete';
  const queueErr = queuePersistErrorFlag || syncIntents.size > 0 || Boolean(external.queuePersistError);
  const syncing = isFlushing || dataCompleteness === 'loading' ||
    (pendingCount > 0 && browserOnline && totalFailed === 0 && !quotaExceededFlag);
  return {
    // Badge Live hanya bila benar-benar bersih dan snapshot awal lengkap:
    // device baru yang belum menerima data, antrean tertahan/gagal, kuota,
    // atau antrean wash/RFID gagal tidak boleh tampil Live.
    online: browserOnline && complete && !hasSnapshotError && totalFailed === 0 && !quotaExceededFlag && !queueErr && (pendingCount === 0 || syncing),
    syncing,
    pendingCount,
    lastSyncedAt: lastSyncedAtIso,
    quotaExceeded: quotaExceededFlag,
    failedCount: totalFailed,
    lastError: lastSyncError ?? getSyncFailures()[0]?.message ?? external.lastError,
    queuePersistError: queueErr,
    initialSyncComplete: complete,
    dataCompleteness,
    incompleteSources: incomplete,
    heldCount,
    unresolvedFailureCount,
  };
}

/** Hash isi op antrean, sebanding dengan hash dokumen cloud terbungkus. */
function pendingOpContentHash(op: QueuedSyncOp): string {
  if (op.payload.deleted === true) return 'deleted';
  const content = op.payload.data ?? (op.payload.value as { val?: unknown } | undefined)?.val ?? null;
  return canonicalHash(content);
}
/**
 * Dokumen remote ditahan hanya bila ada edit lokal pending yang isinya
 * berbeda. Perbandingan stempel klien vs waktu server tidak dipakai:
 * jam tertinggal membuat edit pending tertimpa remote, jam maju membuat
 * remote ditolak permanen. Echo op sendiri (hash sama) boleh lewat.
 * Op pending yang akhirnya basi diselesaikan guard baseHash saat flush
 * (op dibuang + versi cloud diterapkan ulang), jadi remote tidak hilang.
 */
function blockedByPendingOp(opKey: string, incomingHash: string): boolean {
  const pending = pendingOfflineQueue.get(opKey);
  return Boolean(pending && pendingOpContentHash(pending) !== incomingHash);
}
/** Sudah diterapkan: waktu server lebih lama, atau sama persis + isi sama. */
function alreadyAppliedDoc(opKey: string, incomingMs: number, incomingHash: string): boolean {
  const lastApplied = appliedDocTimestamps.get(opKey) ?? 0;
  if (!incomingMs || !lastApplied) return false;
  if (incomingMs < lastApplied) return true;
  return incomingMs === lastApplied && wrappedDocHashes.get(opKey) === incomingHash;
}

export function enqueueOps(ops: QueuedSyncOp[]): void {
  if (ops.length === 0) return;
  for (const op of ops) {
    const existing = pendingOfflineQueue.get(op.opKey);
    // Op basi dari tab/device lama tidak menimpa op yang lebih baru.
    if (existing && existing.updatedAtMs > op.updatedAtMs) continue;
    // Antrean menggabungkan edit beruntun jadi op terakhir: baseHash harus
    // tetap basis paling awal, bukan isi op antara yang tidak pernah terkirim.
    if (existing && typeof existing.payload.baseHash === 'string' && existing.payload.baseHash) {
      op.payload = { ...op.payload, baseHash: existing.payload.baseHash };
    }
    if (existing?.payload.basisUnknown === true) {
      op.payload = { ...op.payload, basisUnknown: true };
    }
    pendingOfflineQueue.set(op.opKey, op);
  }
  persistOfflineQueue();
  emitSyncStatus();
  scheduleFlush(FLUSH_DEBOUNCE_MS);
}

function scheduleFlush(delayMs: number): void {
  if (!hasFirestoreConfig) return;
  if (isFlushing) { flushAgainRequested = true; return; }
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushOfflineQueue();
  }, delayMs);
}

function scheduleRetry(): void {
  if (retryTimer) return;
  const delay = retryDelayMs;
  retryDelayMs = Math.min(retryDelayMs * 2, RETRY_MAX_MS);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushOfflineQueue();
  }, delay);
}

async function flushOfflineQueue(): Promise<void> {
  if (!hasFirestoreConfig || pendingOfflineQueue.size === 0) return;
  if (isFlushing) { flushAgainRequested = true; return; }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  isFlushing = true;
  emitSyncStatus();

  let hadTransientError = false;
  let lastMetaSlice = '';
  let lastMetaSource = '';
  let lastMetaMs = 0;
  const now = Date.now();
  const failedBlobIds = new Set<string>();
  const heldOpKeys = new Set<string>();
  const flushedOps: Array<[string, number]> = [];
  // Snapshot awal inti belum selesai DITERAPKAN: op record/slice/KV
  // ditahan (blob tetap boleh naik) agar seed/op basi lokal tidak
  // menimpa cloud sebelum isi cloud diterapkan. Snapshot yang baru
  // diterima, listener error, atau berlalunya waktu tidak membuka
  // gerbang ini; markSnapshotSource menjadwalkan flush lagi begitu
  // snapshot awal applied. Antrean persisten, tidak hilang.
  const gateNonBlob = started && !initialSyncGateOpen();

  // Flush blobs FIRST so record/kv docs never reference missing chunks!
  const sortedOps = Array.from(pendingOfflineQueue.values())
    .filter((op) => !op.nextRetryAtMs || op.nextRetryAtMs <= now)
    .sort((a, b) => {
      if (a.kind === 'blob' && b.kind !== 'blob') return -1;
      if (a.kind !== 'blob' && b.kind === 'blob') return 1;
      return a.updatedAtMs - b.updatedAtMs;
    });

  // Op diproses paralel terbatas (blob dulu, baru record/slice/KV) agar
  // antrean besar tidak menunggu 2 round-trip berurutan per op. Op unik per
  // dokumen (opKey), jadi tidak ada dua worker menulis dokumen yang sama.
  // Error transient/kuota menghentikan worker memulai op baru; op yang
  // sedang jalan selesai, sisanya tetap di antrean untuk retry.
  let stopStartingOps = false;
  const processOp = async (op: QueuedSyncOp): Promise<void> => {
    if (stopStartingOps) return;
    const colName =
      op.kind === 'blob'
        ? BLOBS_COLLECTION
        : op.kind === 'slice'
          ? SLICES_COLLECTION
          : op.kind === 'kv'
            ? KV_COLLECTION
            : RECORDS_COLLECTION;
    const path = `${colName}/${op.docId}`;
    // Record yang mereferensikan blob gagal/hilang: tahan, jangan tulis
    // ref menggantung. Blob yang hilang dari antrean (kuota/refresh)
    // dipulihkan dari salinan lokal DB bila isinya masih ada.
    if (op.kind !== 'blob' && gateNonBlob) { heldOpKeys.add(op.opKey); return; }
    if (op.kind !== 'blob' && stableStringify(op.payload).includes(`${BLOB_REF_PREFIX}oversized:`)) {
      lastSyncError='Lampiran terlalu besar untuk disinkronkan; record ditahan dan tidak dikirim rusak. Perkecil foto lalu simpan ulang.';
      const current=pendingOfflineQueue.get(op.opKey); if(current){current.permanent=true;current.lastError=lastSyncError;current.nextRetryAtMs=Date.now()+5*60_000;}
      recordSyncFailure(op.opKey, lastSyncError, 'held');
      heldOpKeys.add(op.opKey); emitSyncStatus(); return;
    }
    if (op.kind !== 'blob') {
      const refs = referencedBlobs(op.payload);
      // Blob dianggap hilang bila chunk-nya tidak lengkap di antrean dan
      // belum terkonfirmasi lengkap ter-upload (parsial = hilang).
      const missing = refs.filter(({ blobId, total }) => {
        if (hasUploadedBlob(blobId)) return false;
        const pendingIdx = new Set<number>();
        for (const q of pendingOfflineQueue.values()) {
          if (q.kind === 'blob' && String(q.payload.blobId || '') === blobId) pendingIdx.add(Number(q.payload.index) || 0);
        }
        const flushedIdx = flushedBlobChunks.get(blobId) ?? new Set<number>();
        return total <= 0 || pendingIdx.size + flushedIdx.size < total;
      });
      let missingBlobIds = missing.map((r) => r.blobId);
      if (missing.length > 0) {
        // Perbaikan cloud: chunk mungkin sudah lengkap di Firestore dari
        // sesi/device lain walau marker lokal hilang (kuota/refresh).
        const stillMissing: typeof missing = [];
        for (const { blobId, total } of missing) {
          let cloudComplete = total > 0;
          for (let idx = 0; idx < total && cloudComplete; idx += 1) {
            try {
              const snap = await getDoc(doc(db, BLOBS_COLLECTION, sanitizeId(`${blobId}_${idx}`)));
              if (!snap.exists() || typeof snap.data()?.chunk !== 'string') cloudComplete = false;
            } catch { cloudComplete = false; }
          }
          if (cloudComplete) markUploadedBlob(blobId);
          else stillMissing.push({ blobId, total });
        }
        missingBlobIds = stillMissing.map((r) => r.blobId);
        if (stillMissing.length > 0) {
          // Pulihkan isi dari salinan lokal: DB utama + semua KV lokal
          // (Log/Linen/Kulkas/fleet pending), bukan DB saja.
          const recovered: QueuedSyncOp[] = [];
          const scan = (value: unknown): void => {
            if (typeof value === 'string' && value.length > BLOB_CHUNK_CHARS) {
              const blobId = blobIdForContent(value);
              if (missingBlobIds.includes(blobId) && !recovered.some((r) => String(r.payload.blobId) === blobId)) {
                const total = Math.ceil(value.length / BLOB_CHUNK_CHARS);
                for (let idx = 0; idx < total; idx += 1) {
                  const docId = sanitizeId(`${blobId}_${idx}`);
                  recovered.push({ opKey: `${BLOBS_COLLECTION}::${docId}`, kind: 'blob', docId, updatedAtMs: op.updatedAtMs, attempts: 0,
                    payload: { blobId, index: idx, total, sliceKey: 'recovered', chunk: value.slice(idx * BLOB_CHUNK_CHARS, (idx + 1) * BLOB_CHUNK_CHARS), updatedAtMs: op.updatedAtMs, deviceId: DEVICE_ID } });
                }
              }
              return;
            }
            if (Array.isArray(value)) value.forEach(scan);
            else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach(scan);
          };
          try { if (dbAdapter) scan(dbAdapter.getDb()); } catch { /* abaikan */ }
          try {
            for (let i = 0; i < window.localStorage.length; i += 1) {
              const k = window.localStorage.key(i);
              if (!k || !k.startsWith('mhkn_') || k === OFFLINE_QUEUE_STORAGE_KEY) continue;
              const raw = window.localStorage.getItem(k);
              if (!raw || raw.length < BLOB_CHUNK_CHARS) continue;
              try { scan(JSON.parse(raw)); } catch { scan(raw); }
            }
          } catch { /* abaikan */ }
          if (recovered.length > 0) {
            for (const r of recovered) pendingOfflineQueue.set(r.opKey, r);
            heldOpKeys.add(op.opKey);
            return; // blob dipulihkan, record menyusul flush berikutnya
          }
        }
      }
      const pendingBlobIds = new Set<string>([...failedBlobIds, ...missingBlobIds]);
      for (const q of pendingOfflineQueue.values()) {
        if (q.kind === 'blob') pendingBlobIds.add(String(q.payload.blobId || ''));
      }
      if (refs.some(({ blobId }) => pendingBlobIds.has(blobId))) {
        if (missingBlobIds.length > 0) {
          lastSyncError = 'Sebagian foto antrean offline tidak ditemukan di perangkat ini; record ditahan agar tidak tersimpan tanpa foto. Simpan ulang record tersebut.';
          const current = pendingOfflineQueue.get(op.opKey);
          if (current) {
            current.permanent = true;
            current.lastError = lastSyncError;
            // Cek ulang berkala: device lain mungkin melengkapi chunk cloud.
            current.nextRetryAtMs = Date.now() + 5 * 60_000;
          }
          recordSyncFailure(op.opKey, lastSyncError, 'held');
        }
        heldOpKeys.add(op.opKey);
        return;
      }
    }
    try {
      const ref = doc(db, colName, op.docId);
      // Guard save basi: op dari state lama / tombstone lama tidak boleh
      // menimpa atau menghidupkan versi lebih baru dari device lain.
      // Perbandingan memakai timestamp isi record, bukan waktu antre,
      // agar save basi yang baru diklik tetap tertahan.
      if (op.kind !== 'blob') {
        let existing: Awaited<ReturnType<typeof getDoc>> | null = null;
        try {
          existing = await getDoc(ref);
        } catch (readError) {
          // Gagal baca transient: jangan tulis membabi buta menimpa versi
          // yang mungkin lebih baru; perlakukan sebagai error transient.
          if (isOfflineOrTransientFirestoreError(readError) || isQuotaExceededError(readError)) throw readError;
        }
        if (existing?.exists()) {
          const remote = existing.data() as Record<string, unknown>;
          const remoteMs = serverDocMs(remote);
          const payloadData = (op.payload.data ?? (op.payload.value as { val?: unknown } | undefined)?.val) as Record<string, unknown> | undefined;
          const ownMs = payloadData && typeof payloadData === 'object' ? recordOwnTimestampMs(payloadData) : 0;
          const remoteContent = remote.deleted === true ? 'deleted'
            : (remote.data ?? (remote.value as { val?: unknown } | undefined)?.val);
          const remoteHash = remoteContent === 'deleted' ? 'deleted' : canonicalHash(remoteContent ?? null);
          const payloadContent = op.payload.deleted === true ? 'deleted' : (payloadData ?? null);
          const payloadHash = payloadContent === 'deleted' ? 'deleted' : canonicalHash(payloadContent);
          const baseHash = typeof op.payload.baseHash === 'string' ? op.payload.baseHash : '';
          // Save basi berbasis isi: isi cloud sudah berubah dari basis edit
          // ini (device/tab lain, termasuk penghapusan master), dan isi op
          // bukan isi cloud itu. Buang op, terapkan ulang versi cloud.
          const staleByContent = isFirstInCloudConflict({
            basisUnknown: op.payload.basisUnknown === true,
            baseHash, remoteExists: true, remoteHash, payloadHash,
          });
          const staleVsRemote = remoteMs > op.updatedAtMs ||
            (remote.deleted === true && op.payload.deleted !== true && ownMs > 0 && ownMs <= remoteMs);
          if (staleByContent || (staleVsRemote && !baseHash)) {
            if (!cloudKnownDocKeys.has(op.opKey) && incompleteSourceList().length>0) {
              const current=pendingOfflineQueue.get(op.opKey);
              if(current){current.permanent=true;current.lastError='Data cloud belum lengkap; edit ditahan, tidak dibuang.';current.nextRetryAtMs=Date.now()+60_000;}
              lastSyncError='Data cloud belum lengkap; edit ditahan, tidak dibuang.'; recordSyncFailure(op.opKey,lastSyncError,'held'); heldOpKeys.add(op.opKey); emitSyncStatus(); return;
            }
            flushedOpTimestamps.set(op.opKey, op.updatedAtMs);
            flushedOps.push([op.opKey, op.updatedAtMs]);
            const current = pendingOfflineQueue.get(op.opKey);
            if (current && current.updatedAtMs <= op.updatedAtMs) pendingOfflineQueue.delete(op.opKey);
            wrappedDocHashes.set(op.opKey, remoteHash);
            appliedDocTimestamps.delete(op.opKey);
            lastSyncError = 'Sebagian perubahan basi tidak disimpan karena data sudah diperbarui dari perangkat lain.';
            recordSyncFailure(op.opKey, lastSyncError, 'conflict');
            clearSyncIntent(op.opKey, op.updatedAtMs);
            try {
              if (colName === SLICES_COLLECTION) await handleIncomingSliceDoc(op.docId, remote);
              else if (colName === RECORDS_COLLECTION) await handleIncomingRecordBatch([{ docId: op.docId, rawData: remote }]);
              else if (colName === KV_COLLECTION) await handleIncomingKvDocs([{ docId: op.docId, rawData: remote }]);
            } catch { /* snapshot berikutnya tetap menerapkan */ }
            broadcastMessage({ type: 'db-updated', source: 'firestore-remote-repair', deviceId: DEVICE_ID, tabId: TAB_ID, atMs: Date.now() });
            return;
          }
        } else if (existing && !existing.exists() && typeof op.payload.baseHash === 'string' && op.payload.baseHash && op.payload.baseHash !== 'deleted' && op.payload.deleted !== true) {
          if (!cloudKnownDocKeys.has(op.opKey) && incompleteSourceList().length>0) {
            const current=pendingOfflineQueue.get(op.opKey);
            if(current){current.permanent=true;current.lastError='Data cloud belum lengkap; edit ditahan, tidak dibuang.';current.nextRetryAtMs=Date.now()+60_000;}
            recordSyncFailure(op.opKey,'Data cloud belum lengkap; edit ditahan, tidak dibuang.','held');
            heldOpKeys.add(op.opKey); return;
          }
          // Basis edit ada tetapi dokumen cloud hilang (dihapus keras):
          // jangan hidupkan lagi dari save basi.
          flushedOpTimestamps.set(op.opKey, op.updatedAtMs);
          flushedOps.push([op.opKey, op.updatedAtMs]);
          const current = pendingOfflineQueue.get(op.opKey);
          if (current && current.updatedAtMs <= op.updatedAtMs) pendingOfflineQueue.delete(op.opKey);
          recordSyncFailure(op.opKey, 'Sebagian perubahan tidak disimpan karena data sudah dihapus dari perangkat lain.', 'conflict');
          clearSyncIntent(op.opKey, op.updatedAtMs);
          return;
        }
      }
      // baseHash/basisUnknown hanya guard lokal, tidak ditulis ke cloud.
      const { baseHash: _baseHash, basisUnknown: _basisUnknown, ...wirePayload } = op.payload;
      if (op.kind === 'blob') {
        await setDoc(ref, { ...wirePayload, updatedAt: serverTimestamp() }, { merge: true });
      } else {
        // Atomik: yang dulu masuk cloud menang. Recheck basis di dalam
        // transaksi, bukan getDoc lalu setDoc yang bisa balapan.
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (snap.exists()) {
            const remote = snap.data() as Record<string, unknown>;
            const remoteContent = remote.deleted === true ? 'deleted' : (remote.data ?? (remote.value as { val?: unknown } | undefined)?.val);
            const remoteHash = remoteContent === 'deleted' ? 'deleted' : canonicalHash(remoteContent ?? null);
            const payloadContent = op.payload.deleted === true ? 'deleted' : ((op.payload.data ?? (op.payload.value as { val?: unknown } | undefined)?.val) ?? null);
            const payloadHash = payloadContent === 'deleted' ? 'deleted' : canonicalHash(payloadContent);
            const baseHash = typeof op.payload.baseHash === 'string' ? op.payload.baseHash : '';
            if (isFirstInCloudConflict({
              basisUnknown: op.payload.basisUnknown === true,
              baseHash, remoteExists: true, remoteHash, payloadHash,
            })) {
              throw Object.assign(new Error('__mhkn_stale_conflict__'), { remote });
            }
            if (!baseHash && op.payload.basisUnknown !== true && serverDocMs(remote) > op.updatedAtMs && remoteHash !== payloadHash) {
              throw Object.assign(new Error('__mhkn_stale_conflict__'), { remote });
            }
          } else if (typeof op.payload.baseHash === 'string' && op.payload.baseHash && op.payload.baseHash !== 'deleted' && op.payload.deleted !== true) {
            throw Object.assign(new Error('__mhkn_stale_conflict__'), { remote: null });
          }
          tx.set(ref, { ...wirePayload, updatedAt: serverTimestamp() }, { merge: true });
        });
      }
      // JANGAN catat appliedDocTimestamps dari stempel klien: jam device
      // yang maju membuat dokumen remote berikutnya (waktu server lebih
      // kecil) ditolak permanen. Echo snapshot mencatat waktu servernya.
      flushedOpTimestamps.set(op.opKey, op.updatedAtMs);
      flushedOps.push([op.opKey, op.updatedAtMs]);
      clearSyncIntent(op.opKey, op.updatedAtMs);
      clearSyncFailure(op.opKey);
      if (op.kind !== 'blob') {
        cloudKnownDocKeys.add(op.opKey);
        const content = op.payload.deleted === true ? 'deleted'
          : ((op.payload.data ?? (op.payload.value as { val?: unknown } | undefined)?.val) ?? null);
        wrappedDocHashes.set(op.opKey, content === 'deleted' ? 'deleted' : canonicalHash(content));
      }
      const current = pendingOfflineQueue.get(op.opKey);
      if (current && current.updatedAtMs <= op.updatedAtMs) {
        pendingOfflineQueue.delete(op.opKey);
      }
      if (op.kind === 'blob') {
        const blobId = String(op.payload.blobId || '');
        // Tandai ter-upload hanya setelah SEMUA chunk selesai; chunk yang
        // gagal tidak boleh membuat save berikutnya melewatkan upload.
        const total = Number(op.payload.total) || 0;
        if (blobId) {
          if (!flushedBlobChunks.has(blobId)) flushedBlobChunks.set(blobId, new Set());
          flushedBlobChunks.get(blobId)!.add(Number(op.payload.index) || 0);
        }
        const stillPending = Array.from(pendingOfflineQueue.values()).some(
          (q) => q.kind === 'blob' && String(q.payload.blobId || '') === blobId,
        );
        // Lengkap hanya bila semua indeks chunk terbukti ter-upload sesi
        // ini; chunk yang terpotong antrean tidak ikut terhitung.
        if (blobId && !stillPending && total > 0 && (flushedBlobChunks.get(blobId)?.size ?? 0) >= total) {
          markUploadedBlob(blobId);
        }
      }
      if (op.kind !== 'blob') {
        lastMetaSlice = String(op.payload.sliceKey ?? op.payload.key ?? op.docId);
        lastMetaSource = String(op.payload.source ?? 'local-erp');
        lastMetaMs = Math.max(lastMetaMs, op.updatedAtMs);
      }
      retryDelayMs = RETRY_BASE_MS;
      quotaExceededFlag = false;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const current = pendingOfflineQueue.get(op.opKey);
      if (message === '__mhkn_stale_conflict__') {
        // Kalah konflik bersamaan: tampil gagal sinkron, versi cloud menang.
        flushedOpTimestamps.set(op.opKey, op.updatedAtMs); flushedOps.push([op.opKey, op.updatedAtMs]);
        if (current && current.updatedAtMs <= op.updatedAtMs) pendingOfflineQueue.delete(op.opKey);
        lastSyncError='Sebagian perubahan tidak disimpan karena data sudah diperbarui lebih dulu dari perangkat lain.';
        recordSyncFailure(op.opKey, lastSyncError, 'conflict');
        clearSyncIntent(op.opKey, op.updatedAtMs);
        const remote=(error as {remote?:Record<string,unknown>|null}).remote;
        if(remote){ try{
          if(colName===SLICES_COLLECTION) await handleIncomingSliceDoc(op.docId,remote);
          else if(colName===RECORDS_COLLECTION) await handleIncomingRecordBatch([{docId:op.docId,rawData:remote}]);
          else if(colName===KV_COLLECTION) await handleIncomingKvDocs([{docId:op.docId,rawData:remote}]);
        }catch{} }
        emitSyncStatus(); return;
      }
      if (isQuotaExceededError(error)) {
        quotaExceededFlag = true;
        hadTransientError = true;
        lastSyncError = 'Kuota Firestore tercapai; perubahan dipertahankan di antrean dan akan dicoba lagi.';
        logFirestoreError(error, OperationType.WRITE, path);
        stopStartingOps = true; return;
      }
      if (isOfflineOrTransientFirestoreError(error)) {
        hadTransientError = true;
        if (current && current.updatedAtMs <= op.updatedAtMs) {
          current.attempts += 1;
          current.lastError = message;
        }
        stopStartingOps = true; return;
      }
      // Error permanen (validasi/izin): JANGAN dibuang. Pertahankan di
      // antrean, tandai, tampilkan lewat status, retry berkala, dan
      // lanjutkan op lain agar antrean tidak macet total.
      logFirestoreError(error, OperationType.WRITE, path);
      lastSyncError = `Gagal sinkron ${path}: ${message}`;
      recordSyncFailure(op.opKey, lastSyncError, 'permanent');
      if (op.kind === 'blob') failedBlobIds.add(String(op.payload.blobId || op.docId));
      if (current && current.updatedAtMs <= op.updatedAtMs) {
        current.attempts += 1;
        current.permanent = true;
        current.lastError = message;
        current.nextRetryAtMs = Date.now() + Math.min(5*60_000, RETRY_BASE_MS * 2 ** Math.min(current.attempts, 7)); // tidak pernah berhenti dicoba
      }
    }
  };
  await mapWithConcurrency(sortedOps.filter((op) => op.kind === 'blob'), FLUSH_CONCURRENCY, processOp);
  if (!stopStartingOps) {
    await mapWithConcurrency(sortedOps.filter((op) => op.kind !== 'blob'), FLUSH_CONCURRENCY, processOp);
  }
  persistUploadedBlobIds();

  if (lastMetaMs > 0 && !hadTransientError) {
    try {
      await setDoc(
        doc(db, META_COLLECTION, 'workspace'),
        {
          updatedAt: serverTimestamp(),
          updatedAtMs: lastMetaMs,
          deviceId: DEVICE_ID,
          lastSlice: sanitizeId(lastMetaSlice),
          lastSource: lastMetaSource.slice(0, 128),
        },
        { merge: true },
      );
      lastSyncedAtIso = new Date().toISOString();
      if (!Array.from(pendingOfflineQueue.values()).some((op) => op.permanent)
        && getSyncFailures().length === 0 && loadStrippedRecordKeys().size === 0) lastSyncError = null;
    } catch (error) {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/workspace`);
      }
    }
  }

  persistOfflineQueue();
  isFlushing = false;
  emitSyncStatus();
  if (flushedOps.length > 0) {
    broadcastMessage({
      type: 'queue-flushed', source: 'firestore-sync', deviceId: DEVICE_ID,
      tabId: TAB_ID, atMs: Date.now(), flushedOps,
    });
  }

  const dueRemaining = Array.from(pendingOfflineQueue.values()).some(
    (op) => !heldOpKeys.has(op.opKey) && (!op.nextRetryAtMs || op.nextRetryAtMs <= Date.now()),
  );
  if (hadTransientError && pendingOfflineQueue.size > 0) {
    scheduleRetry();
  } else if (flushAgainRequested || dueRemaining) {
    // Op yang masuk selama flush (atau tertahan blob gagal) tetap dikirim.
    flushAgainRequested = false;
    if (pendingOfflineQueue.size > 0) scheduleFlush(300);
  } else if (pendingOfflineQueue.size === 0) {
    broadcastMessage({
      type: 'queue-flushed',
      source: 'firestore-sync',
      deviceId: DEVICE_ID,
      tabId: TAB_ID,
      atMs: Date.now(),
    });
  } else if (gateNonBlob && pendingOfflineQueue.size > 0) {
    // Op tertahan gerbang snapshot awal: tidak ada timer kedaluwarsa.
    // Flush dijadwalkan ulang oleh markSnapshotSource saat snapshot
    // inti applied (listener error di-resubscribe sampai berhasil).
  } else if (!gateNonBlob && Array.from(pendingOfflineQueue.values()).some((op) => (op.nextRetryAtMs ?? 0) < Number.MAX_SAFE_INTEGER)) {
    scheduleRetry(); // hanya op permanen menunggu jadwal retry
  }
}

// ============================================================================
// BroadcastChannel (Instant Antar-Tab Sync)
// ============================================================================

function ensureBroadcastChannel(): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  if (broadcastChannel) return;
  try {
    broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    broadcastChannel.onmessage = (event: MessageEvent<BroadcastMessage>) => {
      const msg = event.data;
      if (!msg || msg.tabId === TAB_ID) return;
      if (msg.type === 'db-updated') {
        // Broadcast bisa tiba sebelum event storage: buang cache DB memori
        // agar baca ulang komponen mengambil versi tab pengirim, bukan basi.
        dbAdapter?.invalidateCache?.();
        dbAdapter?.notifyLocalMutated('broadcast-remote');
        window.dispatchEvent(
          new CustomEvent(REMOTE_SYNC_EVENT, {
            detail: { kind: 'db', source: msg.source, at: msg.atMs },
          }),
        );
      } else if (msg.type === 'queue-flushed' && Array.isArray(msg.flushedOps)) {
        // Tab lain sudah meng-upload op ini: jangan hidupkan lagi dari
        // salinan antrean tab ini saat persist berikutnya.
        let changed = false;
        for (const [opKey, ts] of msg.flushedOps) {
          if (typeof opKey !== 'string' || typeof ts !== 'number') continue;
          flushedOpTimestamps.set(opKey, Math.max(flushedOpTimestamps.get(opKey) ?? 0, ts));
          clearSyncIntent(opKey, ts);
          clearSyncFailure(opKey);
          const cur = pendingOfflineQueue.get(opKey);
          if (cur && cur.updatedAtMs <= ts) { pendingOfflineQueue.delete(opKey); changed = true; }
        }
        if (changed) { persistOfflineQueue(); emitSyncStatus(); }
      } else if (msg.type === 'kv-updated') {
        window.dispatchEvent(
          new CustomEvent(KV_UPDATED_EVENT, {
            detail: { keys: msg.keys ?? [], source: 'broadcast-remote', at: msg.atMs },
          }),
        );
        dbAdapter?.notifyLocalMutated('broadcast-remote');
      }
    };
  } catch {
    broadcastChannel = null;
  }
}

function broadcastMessage(msg: BroadcastMessage): void {
  ensureBroadcastChannel();
  try {
    broadcastChannel?.postMessage(msg);
  } catch {
    // ignore broadcast errors
  }
}

// ============================================================================
// Diff & Enqueue Local Mutations (Optimistic UI + Delta Writes)
// ============================================================================

function wrappedHashOf(value: unknown, sliceKey: string): string {
  const dummy: QueuedSyncOp[] = [];
  const wrapped = wrapForFirestore(stripUndefined(value), sliceKey, 'baseline', 0, dummy);
  return canonicalHash(wrapped ?? null);
}
function captureBaselineFromDb(dbState: LocalErpDatabase): void {
  lastValueSliceHashes.clear();
  for (const key of VALUE_SLICE_KEYS) {
    lastValueSliceHashes.set(key, hashString(stableStringify(dbState[key] ?? null)));
    wrappedDocHashes.set(`${SLICES_COLLECTION}::${key}`, wrappedHashOf(dbState[key] ?? null, key));
  }
  lastRecordHashes.clear();
  for (const key of RECORD_SLICE_KEYS) {
    const arr = Array.isArray(dbState[key]) ? (dbState[key] as Array<{ id?: string }>) : [];
    const map = new Map<string, string>();
    for (const item of arr) {
      if (item && typeof item.id === 'string' && item.id) {
        map.set(item.id, hashString(stableStringify(item)));
        wrappedDocHashes.set(`${RECORDS_COLLECTION}::${makeRecordDocId(key, item.id)}`, wrappedHashOf(item, key));
      }
    }
    // Tanda tangan lama yang baru masuk slice sinkronisasi harus terkirim
    // ke perangkat lain, jadi baseline-nya dikosongkan sekali.
    // Baseline tanda tangan TIDAK dikosongkan: mengosongkannya membuat
    // semua TTD lama ter-upload ulang bertanggal baru setiap reload dan
    // bisa menghidupkan TTD yang sudah dihapus device lain.
    lastRecordHashes.set(key, map);
  }
  lastAttachmentHashes.clear();
  if (dbState.attachments && typeof dbState.attachments === 'object') {
    for (const [attId, att] of Object.entries(dbState.attachments)) {
      lastAttachmentHashes.set(attId, hashString(stableStringify(att)));
      wrappedDocHashes.set(`${RECORDS_COLLECTION}::${makeRecordDocId('attachments', attId)}`, wrappedHashOf(att, 'attachments'));
    }
  }
  baselineCaptured = true;
}

/**
 * Jalur sinkronisasi lain (fleetFirestoreSync wash/RFID) sudah menerapkan
 * record ini ke DB lokal + cloud. Samakan baseline diff di sini agar
 * saveLocalErpDb berikutnya tidak mengantre ulang semua record wash/RFID
 * (churn tulis + kuota) atau men-tombstone record di luar jendela fleet.
 * replace=true untuk hasil merge penuh satu slice; false untuk upsert
 * optimistis satu/beberapa record.
 */
export function noteExternallySyncedRecords(
  sliceKey: string,
  records: Array<Record<string, unknown>>,
  replace = false,
): void {
  const map = replace ? new Map<string, string>() : (lastRecordHashes.get(sliceKey) ?? new Map<string, string>());
  for (const record of records) {
    const recId = String(record?.id || '');
    if (!recId) continue;
    map.set(recId, hashString(stableStringify(record)));
    wrappedDocHashes.set(
      `${RECORDS_COLLECTION}::${makeRecordDocId(sliceKey, recId)}`,
      wrappedHashOf(record, sliceKey),
    );
  }
  lastRecordHashes.set(sliceKey, map);
}
export function noteExternallyDeletedRecord(sliceKey: string, recordId: string): void {
  lastRecordHashes.get(sliceKey)?.delete(recordId);
  wrappedDocHashes.set(`${RECORDS_COLLECTION}::${makeRecordDocId(sliceKey, recordId)}`, 'deleted');
}

/**
 * Called by `saveLocalErpDb` right after writing synchronously to localStorage
 * (Optimistic UI). Broadcasts immediately to sibling tabs and queues only the
 * changed slices / records to Firestore with partial merge + serverTimestamp.
 */
function recordHeldIntent(intent: SyncIntent): void {
  loadSyncIntents();
  const existing = syncIntents.get(intent.opKey);
  if (!existing || existing.contentHash !== intent.contentHash || existing.deleted !== intent.deleted) {
    recordSyncIntent(intent);
  }
  recordSyncFailure(
    intent.opKey,
    'Sebagian foto/tanda tangan ditahan karena penyimpanan perangkat penuh; perubahan belum ter-upload.',
    'held',
  );
}
function basisUnknownFor(opKey: string): boolean {
  return shouldMarkBasisUnknown({
    snapshotComplete: initialSyncComplete(),
    cloudKnown: cloudKnownDocKeys.has(opKey),
  });
}

export function notifyLocalDbSaved(dbState: LocalErpDatabase, source: string): void {
  if (!baselineCaptured) {
    captureBaselineFromDb(dbState);
  }

  const nowMs = Date.now();
  const changedKeys: string[] = [];
  const ops: QueuedSyncOp[] = [];
  const blobOps: QueuedSyncOp[] = [];
  // Record yang foto/TTD-nya dikosongkan lokal karena kuota tidak boleh
  // menimpa versi lengkap di cloud; tunggu rehidrasi dari snapshot.
  const strippedKeys = loadStrippedRecordKeys();

  // 1. Diff config/singleton slices
  for (const sliceKey of VALUE_SLICE_KEYS) {
    const rawVal = dbState[sliceKey];
    const nextHash = hashString(stableStringify(rawVal ?? null));
    if (lastValueSliceHashes.get(sliceKey) === nextHash) continue;
    // Stripped karena kuota: baseline tidak dimajukan, agar saat kuota
    // bebas dan versi lengkap tersimpan, perubahan ini tetap terantre.
    if (sliceKey === 'users' && Array.isArray(rawVal) && rawVal.length > 0) markEverHadUsers();
    if (sliceKey === 'everHadUsers' && rawVal === true) markEverHadUsers();
    if (strippedKeys.has(`slice:${sliceKey}`)) {
      recordHeldIntent({
        opKey: `${SLICES_COLLECTION}::${sliceKey}`, kind: 'slice', docId: sliceKey,
        updatedAtMs: nowMs, deleted: false,
        baseHash: wrappedDocHashes.get(`${SLICES_COLLECTION}::${sliceKey}`) ?? '',
        basisUnknown: basisUnknownFor(`${SLICES_COLLECTION}::${sliceKey}`),
        sliceKey, recordId: '', kvKey: '',
        contentHash: hashString(stableStringify(rawVal)), source,
      });
      continue;
    }
    lastValueSliceHashes.set(sliceKey, nextHash);
    changedKeys.push(sliceKey);

    const stampMs = nextSyncStampMs(appliedDocTimestamps.get(`${SLICES_COLLECTION}::${sliceKey}`) ?? 0, nowMs);
    const sanitized = stripUndefined(rawVal);
    const wrappedVal = wrapForFirestore(sanitized, sliceKey, 'val', stampMs, blobOps);
    const opKey = `${SLICES_COLLECTION}::${sliceKey}`;
    ops.push({
      opKey,
      kind: 'slice',
      docId: sliceKey,
      updatedAtMs: stampMs,
      attempts: 0,
      payload: {
        sliceKey,
        kind: 'value',
        value: { val: wrappedVal },
        baseHash: wrappedDocHashes.get(opKey) ?? '',
        basisUnknown: basisUnknownFor(opKey),
        updatedAtMs: stampMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
    wrappedDocHashes.set(opKey, canonicalHash(wrappedVal ?? null));
  }

  // 2. Diff array-of-record collections (per-record delta merge + tombstones)
  for (const sliceKey of RECORD_SLICE_KEYS) {
    const arr = Array.isArray(dbState[sliceKey]) ? (dbState[sliceKey] as Array<{ id?: string }>) : [];
    const prevMap = lastRecordHashes.get(sliceKey) ?? new Map<string, string>();
    const nextMap = new Map<string, string>();

    for (const item of arr) {
      if (!item || typeof item.id !== 'string' || !item.id) continue;
      const recId = item.id;
      let nextHash = hashString(stableStringify(item));
      if (prevMap.get(recId) === nextHash) { nextMap.set(recId, nextHash); continue; }
      if (strippedKeys.has(`${sliceKey}:${recId}`)) {
        // Jangan majukan baseline: record baru/edit saat kuota penuh harus
        // terantre begitu kuota bebas, bukan hilang diam-diam. Intent +
        // kegagalan held membuatnya terlihat dan bisa direkonstruksi
        // setelah refresh/marker bersih.
        const prevHash = prevMap.get(recId);
        if (prevHash) nextMap.set(recId, prevHash);
        const heldDocId = makeRecordDocId(sliceKey, recId);
        recordHeldIntent({
          opKey: `${RECORDS_COLLECTION}::${heldDocId}`, kind: 'record', docId: heldDocId,
          updatedAtMs: nowMs, deleted: false,
          baseHash: wrappedDocHashes.get(`${RECORDS_COLLECTION}::${heldDocId}`) ?? '',
          basisUnknown: basisUnknownFor(`${RECORDS_COLLECTION}::${heldDocId}`),
          sliceKey, recordId: recId, kvKey: '',
          contentHash: nextHash, source,
        });
        continue;
      }
      nextMap.set(recId, nextHash);
      // Device lama tidak menghidupkan lagi data sebelum pengosongan 30 Des.
      if (isPreClearRecord(sliceKey, item as Record<string, unknown>)) continue;
      // Stempel monotonik per record: jam tertinggal tidak membuat edit
      // baru kalah dari dokumen remote yang sudah dikenal device ini.
      const docId = makeRecordDocId(sliceKey, recId);
      const opKey = `${RECORDS_COLLECTION}::${docId}`;
      const knownMs = Math.max(
        remoteRecordDocMs.get(`${sliceKey}::${recId}`) ?? 0,
        appliedDocTimestamps.get(opKey) ?? 0,
      );
      const stampMs = nextSyncStampMs(knownMs, nowMs);
      (item as Record<string, unknown>).updatedAtMs = stampMs;
      nextHash = hashString(stableStringify(item));
      nextMap.set(recId, nextHash);

      changedKeys.push(`${sliceKey}:${recId}`);
      const sanitized = stripUndefined(item) as Record<string, unknown>;
      const dataPayload = wrapForFirestore(sanitized, sliceKey, sanitizeId(recId), stampMs, blobOps) as Record<string, unknown>;

      ops.push({
        opKey,
        kind: 'record',
        docId,
        updatedAtMs: stampMs,
        attempts: 0,
        payload: {
          sliceKey,
          recordId: recId.slice(0, 128),
          data: dataPayload,
          deleted: false,
          baseHash: wrappedDocHashes.get(opKey) ?? '',
          basisUnknown: basisUnknownFor(opKey),
          updatedAtMs: stampMs,
          deviceId: DEVICE_ID,
          source: source.slice(0, 128),
        },
      });
      wrappedDocHashes.set(opKey, canonicalHash(dataPayload));
    }

    // Deletions -> tombstone docs so other devices drop them immediately
    for (const oldId of prevMap.keys()) {
      if (nextMap.has(oldId)) continue;
      // Penghapusan eksplisit tetap dikirim walau record stripped, dan
      // marker kuotanya dibersihkan (tidak bocor selamanya).
      if (strippedKeys.delete(`${sliceKey}:${oldId}`)) saveStrippedRecordKeys(strippedKeys);
      changedKeys.push(`${sliceKey}:del:${oldId}`);
      const docId = makeRecordDocId(sliceKey, oldId);
      const opKey = `${RECORDS_COLLECTION}::${docId}`;
      const stampMs = nextSyncStampMs(Math.max(
        remoteRecordDocMs.get(`${sliceKey}::${oldId}`) ?? 0,
        appliedDocTimestamps.get(opKey) ?? 0,
      ), nowMs);
      ops.push({
        opKey,
        kind: 'record',
        docId,
        updatedAtMs: stampMs,
        attempts: 0,
        payload: {
          sliceKey,
          recordId: oldId.slice(0, 128),
          deleted: true,
          baseHash: wrappedDocHashes.get(opKey) ?? '',
          basisUnknown: basisUnknownFor(opKey),
          updatedAtMs: stampMs,
          deviceId: DEVICE_ID,
          source: source.slice(0, 128),
        },
      });
      wrappedDocHashes.set(opKey, 'deleted');
    }

    lastRecordHashes.set(sliceKey, nextMap);
  }

  // 3. Diff attachments map
  const attMap = dbState.attachments && typeof dbState.attachments === 'object' ? dbState.attachments : {};
  const nextAttHashes = new Map<string, string>();
  for (const [attId, att] of Object.entries(attMap)) {
    const nextHash = hashString(stableStringify(att));
    if (lastAttachmentHashes.get(attId) === nextHash) { nextAttHashes.set(attId, nextHash); continue; }
    if (strippedKeys.has(`attachments:${attId}`)) {
      const prevHash = lastAttachmentHashes.get(attId);
      if (prevHash) nextAttHashes.set(attId, prevHash);
      const heldDocId = makeRecordDocId('attachments', attId);
      recordHeldIntent({
        opKey: `${RECORDS_COLLECTION}::${heldDocId}`, kind: 'record', docId: heldDocId,
        updatedAtMs: nowMs, deleted: false,
        baseHash: wrappedDocHashes.get(`${RECORDS_COLLECTION}::${heldDocId}`) ?? '',
        basisUnknown: basisUnknownFor(`${RECORDS_COLLECTION}::${heldDocId}`),
        sliceKey: 'attachments', recordId: attId, kvKey: '',
        contentHash: nextHash, source,
      });
      continue;
    }
    nextAttHashes.set(attId, nextHash);
    if (isPreClearRecord('attachments', att as unknown as Record<string, unknown>)) continue;
    changedKeys.push(`attachments:${attId}`);
    const docId = makeRecordDocId('attachments', attId);
    const opKey = `${RECORDS_COLLECTION}::${docId}`;
    const stampMs = nextSyncStampMs(appliedDocTimestamps.get(opKey) ?? 0, nowMs);
    const sanitized = stripUndefined(att) as unknown as Record<string, unknown>;
    const dataPayload = wrapForFirestore(sanitized, 'attachments', sanitizeId(attId), stampMs, blobOps) as Record<string, unknown>;
    ops.push({
      opKey,
      kind: 'record',
      docId,
      updatedAtMs: stampMs,
      attempts: 0,
      payload: {
        sliceKey: 'attachments',
        recordId: attId.slice(0, 128),
        data: dataPayload,
        deleted: false,
        baseHash: wrappedDocHashes.get(opKey) ?? '',
        basisUnknown: basisUnknownFor(opKey),
        updatedAtMs: stampMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
    wrappedDocHashes.set(opKey, canonicalHash(dataPayload));
  }
  for (const oldAttId of lastAttachmentHashes.keys()) {
    if (oldAttId in attMap) continue;
    if (strippedKeys.delete(`attachments:${oldAttId}`)) saveStrippedRecordKeys(strippedKeys);
    changedKeys.push(`attachments:del:${oldAttId}`);
    const docId = makeRecordDocId('attachments', oldAttId);
    const opKey = `${RECORDS_COLLECTION}::${docId}`;
    const stampMs = nextSyncStampMs(appliedDocTimestamps.get(opKey) ?? 0, nowMs);
    ops.push({
      opKey,
      kind: 'record',
      docId,
      updatedAtMs: stampMs,
      attempts: 0,
      payload: {
        sliceKey: 'attachments',
        recordId: oldAttId.slice(0, 128),
        deleted: true,
        baseHash: wrappedDocHashes.get(opKey) ?? '',
        basisUnknown: basisUnknownFor(opKey),
        updatedAtMs: stampMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
    wrappedDocHashes.set(opKey, 'deleted');
  }
  lastAttachmentHashes.clear();
  for (const [k, v] of nextAttHashes.entries()) lastAttachmentHashes.set(k, v);

  // Instant antar-tab sync via BroadcastChannel
  broadcastMessage({
    type: 'db-updated',
    source,
    deviceId: DEVICE_ID,
    tabId: TAB_ID,
    keys: changedKeys,
    atMs: nowMs,
  });

  // Queue delta writes (blobs first, then slices/records)
  if (blobOps.length > 0 || ops.length > 0) {
    enqueueOps([...blobOps, ...ops]);
  }
}

/**
 * Sync standalone localStorage keys (VehicleLogPanel, DriverManPowerPanel,
 * KulkasCleaningCardPanel, DivisionChecklists, PDF Signature Settings, Dismissed Findings).
 */
function kvRecordDocId(key: string, recordId: string): string {
  return sanitizeId(`kv__${key}__${recordId}`);
}

function isRecordArray(value: unknown): value is Array<Record<string, unknown>> {
  return Array.isArray(value) && value.every(
    (item) => item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string',
  );
}

/**
 * Sync array-of-record KV (Log Kendaraan, Linen, dst) PER RECORD, bukan
 * whole-array: device/tab basi tidak menghapus record device lain.
 * Penghapusan eksplisit lewat deletedIds; penghapusan implisit (id hilang
 * dari array) hanya untuk record yang bukan baru tiba dari remote setelah
 * save lokal terakhir (itu tanda array basi, bukan niat menghapus).
 */
export function syncKvRecordsToCloud(
  key: string,
  records: Array<Record<string, unknown>>,
  deletedIds: string[] = [],
  source = 'kv-panel',
  options: { partial?: boolean } = {},
): void {
  const nowMs = Date.now();
  loadKvBaselines();
  try { window.localStorage.setItem(`${key}__updatedAtMs`, String(nowMs)); } catch {}
  const baseline = kvRecordBaselines.get(key) ?? new Map();
  const lastLocalSave = kvLastLocalSaveMs.get(key) ?? 0;
  const strippedKeys = loadStrippedRecordKeys();
  const ops: QueuedSyncOp[] = [];
  const blobOps: QueuedSyncOp[] = [];
  const seen = new Set<string>();

  for (const record of records) {
    const recId = String(record.id || '');
    if (!recId) continue;
    seen.add(recId);
    if (strippedKeys.has(`kv:${key}:${recId}`)) {
      // Foto/TTD diganti atau terhidrasi kembali: marker bersih dan
      // record di-upload lagi. Versi slim kosong tetap ditahan.
      if (strippedMarkerResolved(loadStrippedRichMeta(`kv:${key}:${recId}`), record)) {
        strippedKeys.delete(`kv:${key}:${recId}`);
        saveStrippedRecordKeys(strippedKeys);
        saveStrippedRichMeta(`kv:${key}:${recId}`, null);
        clearSyncFailure(`${KV_COLLECTION}::${kvRecordDocId(key, recId)}`);
      } else {
        const heldDocId = kvRecordDocId(key, recId);
        recordHeldIntent({
          opKey: `${KV_COLLECTION}::${heldDocId}`, kind: 'kv', docId: heldDocId,
          updatedAtMs: nowMs, deleted: false,
          baseHash: wrappedDocHashes.get(`${KV_COLLECTION}::${heldDocId}`) ?? '',
          basisUnknown: basisUnknownFor(`${KV_COLLECTION}::${heldDocId}`),
          sliceKey: '', recordId: recId, kvKey: key,
          contentHash: hashString(stableStringify(record)), source,
        });
        continue;
      }
    }
    if (isPreClearRecord('kv', record)) continue;
    const hash = hashString(stableStringify(record));
    const prev = baseline.get(recId);
    if (prev && prev.hash === hash) continue;
    // Save basi: isi record lebih tua dari dokumen remote terakhir dan
    // berbeda dari baseline remote = salinan lama tab/device lain,
    // bukan edit baru (edit sah menstempel updatedAt/createdAt/savedAt).
    const ownMs = recordOwnTimestampMs(record);
    if (prev?.remote && prev.docMs && ownMs > 0 && ownMs < prev.docMs - CLOCK_SKEW_TOLERANCE_MS) continue;
    const docId = kvRecordDocId(key, recId);
    const opKey = `${KV_COLLECTION}::${docId}`;
    const stampMs = nextSyncStampMs(Math.max(prev?.docMs ?? 0, appliedDocTimestamps.get(opKey) ?? 0), nowMs);
    baseline.set(recId, { hash, arrivedMs: nowMs, remote: false, docMs: stampMs });
    const sanitized = stripUndefined(record) as Record<string, unknown>;
    const wrapped = wrapForFirestore(sanitized, 'kv', docId, stampMs, blobOps);
    ops.push({
      opKey,
      kind: 'kv',
      docId,
      updatedAtMs: stampMs,
      attempts: 0,
      payload: {
        key: key.slice(0, 180),
        recordId: recId.slice(0, 128),
        value: { val: wrapped },
        deleted: false,
        baseHash: wrappedDocHashes.get(opKey) ?? '',
        basisUnknown: basisUnknownFor(opKey),
        updatedAtMs: stampMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
    wrappedDocHashes.set(opKey, canonicalHash(wrapped ?? null));
  }

  const tombstone = (recId: string) => {
    const prevDocMs = baseline.get(recId)?.docMs ?? 0;
    baseline.delete(recId);
    if (strippedKeys.delete(`kv:${key}:${recId}`)) saveStrippedRecordKeys(strippedKeys);
    saveStrippedRichMeta(`kv:${key}:${recId}`, null);
    const docId = kvRecordDocId(key, recId);
    const opKey = `${KV_COLLECTION}::${docId}`;
    const stampMs = nextSyncStampMs(Math.max(prevDocMs, appliedDocTimestamps.get(opKey) ?? 0), nowMs);
    ops.push({
      opKey,
      kind: 'kv',
      docId,
      updatedAtMs: stampMs,
      attempts: 0,
      payload: {
        key: key.slice(0, 180),
        recordId: recId.slice(0, 128),
        deleted: true,
        baseHash: wrappedDocHashes.get(opKey) ?? '',
        basisUnknown: basisUnknownFor(opKey),
        updatedAtMs: stampMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
    wrappedDocHashes.set(opKey, 'deleted');
  };
  for (const recId of deletedIds) if (recId && !seen.has(recId)) tombstone(recId);
  // Partial (mis. Kulkas hanya slot yang berubah): record yang tidak
  // dikirim BUKAN penghapusan. Tanpa ini slot yang disimpan sebelumnya
  // kena tombstone implisit setiap slot lain disimpan.
  for (const [recId, entry] of options.partial ? [] : Array.from(baseline.entries())) {
    if (seen.has(recId) || deletedIds.includes(recId)) continue;
    if (entry.remote && (entry.arrivedMs === 0 || entry.arrivedMs > lastLocalSave)) continue; // array basi / baseline sesi lama
    tombstone(recId);
  }
  kvRecordBaselines.set(key, baseline);
  persistKvBaselines();
  kvLastLocalSaveMs.set(key, nowMs);

  broadcastMessage({
    type: 'kv-updated', source, deviceId: DEVICE_ID, tabId: TAB_ID, keys: [key], atMs: nowMs,
  });
  if (blobOps.length > 0 || ops.length > 0) enqueueOps([...blobOps, ...ops]);
}

/**
 * Sync standalone localStorage keys (VehicleLogPanel, DriverManPowerPanel,
 * KulkasCleaningCardPanel, DivisionChecklists, PDF Signature Settings, Dismissed Findings).
 * Array-of-record otomatis per-record; nilai lain whole-value.
 */
export function getKvRecordDocMs(key: string, recordId: string): number {
  loadKvBaselines();
  return kvRecordBaselines.get(key)?.get(recordId)?.docMs ?? 0;
}
export function syncKvValueToCloud(key: string, value: unknown, source = 'kv-panel'): void {
  if (isRecordArray(value)) {
    syncKvRecordsToCloud(key, value, [], source);
    return;
  }
  const nowMs = Date.now();
  try { window.localStorage.setItem(`${key}__updatedAtMs`, String(nowMs)); } catch {}
  const docId = makeKvDocId(key);
  const opKey = `${KV_COLLECTION}::${docId}`;
  const stampMs = nextSyncStampMs(appliedDocTimestamps.get(opKey) ?? 0, nowMs);
  const blobOps: QueuedSyncOp[] = [];
  const sanitized = stripUndefined(value);
  const wrappedVal = wrapForFirestore(sanitized, 'kv', docId, stampMs, blobOps);

  broadcastMessage({
    type: 'kv-updated',
    source,
    deviceId: DEVICE_ID,
    tabId: TAB_ID,
    keys: [key],
    atMs: nowMs,
  });

  enqueueOps([
    ...blobOps,
    {
      opKey,
      kind: 'kv',
      docId,
      updatedAtMs: stampMs,
      attempts: 0,
      payload: {
        key: key.slice(0, 180),
        value: { val: wrappedVal },
        baseHash: wrappedDocHashes.get(opKey) ?? '',
        basisUnknown: basisUnknownFor(opKey),
        updatedAtMs: stampMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    },
  ]);
  wrappedDocHashes.set(opKey, canonicalHash(wrappedVal ?? null));
}

// ============================================================================
// Apply Incoming Firestore Snapshots (Merge Parsial + Loop Guard)
// ============================================================================

/**
 * Foto/TTD lokal dipertahankan hanya bila record lokal memang stripped
 * karena kuota, atau blob remote belum terunduh. Pengosongan foto yang
 * disengaja di device lain harus menyebar, bukan dihidupkan lagi.
 */
function preserveLocalRichFields(incoming: unknown, local: unknown, preserveRich = false): unknown {
  if (typeof incoming === 'string') {
    if (typeof local === 'string' && local.startsWith('data:') && local.length > 100) {
      if (incoming.startsWith(BLOB_REF_PREFIX)) return local;
      if (preserveRich && incoming === '') return local;
    }
    return incoming;
  }
  if (Array.isArray(incoming)) {
    const localArr = Array.isArray(local) ? local : [];
    if (preserveRich && incoming.length === 0 && localArr.some((x) => stableStringify(x).includes('data:'))) return local;
    return incoming.map((item, i) => preserveLocalRichFields(item, localArr[i], preserveRich));
  }
  if (incoming && typeof incoming === 'object') {
    const localObj = local && typeof local === 'object' ? (local as Record<string, unknown>) : {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(incoming as Record<string, unknown>)) {
      out[k] = preserveLocalRichFields(v, localObj[k], preserveRich);
    }
    return out;
  }
  return incoming;
}

/** Isi lokal (edit saat stripped) dipertahankan, foto/TTD remote mengisi yang kosong. */
function mergeRichIntoLocal(local: unknown, remote: unknown): unknown {
  if (typeof remote === 'string' && remote.startsWith('data:') && remote.length > 100) {
    return typeof local === 'string' && local.startsWith('data:') && local.length > 100 ? local : remote;
  }
  if (Array.isArray(remote)) {
    const localArr = Array.isArray(local) ? local : [];
    if (localArr.length === 0) return remote;
    return localArr.map((item, i) => mergeRichIntoLocal(item, remote[i]));
  }
  if (remote && typeof remote === 'object') {
    const localObj = local && typeof local === 'object' && !Array.isArray(local)
      ? (local as Record<string, unknown>) : {};
    const out: Record<string, unknown> = { ...localObj };
    for (const [k, v] of Object.entries(remote as Record<string, unknown>)) {
      out[k] = k in localObj ? mergeRichIntoLocal(localObj[k], v) : v;
    }
    return out;
  }
  return local === undefined ? remote : local;
}

async function handleIncomingSliceDoc(docId: string, rawData: Record<string, unknown>): Promise<void> {
  if (!dbAdapter) return;
  const sliceKey = String(rawData.sliceKey || docId) as ValueSliceKey;
  if (!(VALUE_SLICE_KEYS as readonly string[]).includes(sliceKey)) return;

  const opKey = `${SLICES_COLLECTION}::${docId}`;
  const incomingMs = serverDocMs(rawData);
  const rawWrapped = rawData.value as { val?: unknown } | undefined;
  const incomingHash = canonicalHash(rawWrapped?.val ?? null);
  cloudKnownDocKeys.add(opKey);
  // Edit lokal pending yang berbeda isi tidak tertimpa snapshot remote.
  if (blockedByPendingOp(opKey, incomingHash)) return;
  if (alreadyAppliedDoc(opKey, incomingMs, incomingHash)) return;

  const hydratedVal = await hydrateLargeBlobs(rawWrapped?.val);
  if (hydratedVal === undefined) return;

  if (containsUnresolvedBlobRef(hydratedVal)) {
    // Blob belum terunduh: terapkan isi lain, tetapi jangan tandai applied
    // agar restart listener meng-emit ulang dan hidrasi dicoba lagi.
    scheduleRehydrationRestart();
  } else {
    appliedDocTimestamps.set(opKey, incomingMs);
  }
  wrappedDocHashes.set(opKey, canonicalHash(rawWrapped?.val ?? null));
  if (!loadStrippedRecordKeys().has(`slice:${sliceKey}`)) {
    lastValueSliceHashes.set(sliceKey, hashString(stableStringify(hydratedVal)));
  }

  if (sliceKey === 'users' && Array.isArray(hydratedVal) && hydratedVal.length > 0) markEverHadUsers();
  if (sliceKey === 'everHadUsers' && hydratedVal === true) markEverHadUsers();
  const sliceStripped = loadStrippedRecordKeys().has(`slice:${sliceKey}`);
  const persistedSlice = dbAdapter.applyRemoteDbPatch((draft) => {
    const cur=(draft as unknown as Record<string, unknown>)[sliceKey];
    // Flag ever-had monotonik: false dari device lama tidak menurunkan.
    if (sliceKey === 'everHadUsers') {
      (draft as unknown as Record<string, unknown>)[sliceKey] = hydratedVal === true || hasEverHadUsersFlag() || cur === true;
      return true;
    }
    // Edit lokal saat stripped tidak tertimpa rehidrasi remote.
    const localEdited = sliceStripped
      && lastValueSliceHashes.get(sliceKey) !== undefined
      && lastValueSliceHashes.get(sliceKey) !== hashString(stableStringify(cur));
    (draft as unknown as Record<string, unknown>)[sliceKey] = localEdited
      ? mergeRichIntoLocal(cur, hydratedVal)
      : preserveLocalRichFields(hydratedVal, cur, sliceStripped);
    return true;
  }, 'firestore-remote');
  if (persistedSlice === false) { appliedDocTimestamps.delete(opKey); scheduleRehydrationRestart(); }
  // Marker stripped tidak dihapus di sini: persistLocalDb menghitung ulang
  // berdasarkan versi yang benar-benar muat disimpan lokal.
}

async function handleIncomingRecordBatch(
  changes: Array<{ docId: string; rawData: Record<string, unknown> }>,
): Promise<void> {
  if (!dbAdapter || changes.length === 0) return;

  type ResolvedOp = {
    sliceKey: string;
    recordId: string;
    deleted: boolean;
    data?: Record<string, unknown>;
    incomingMs: number;
    opKey: string;
    unresolvedBlob: boolean;
  };
  // Hidrasi paralel terbatas, urutan penerapan tetap urutan snapshot:
  // snapshot awal ratusan record berfoto tidak lagi memblokir perubahan
  // live yang antre di belakang snapshotChain.
  const resolved = await mapWithConcurrency(changes, HYDRATE_CONCURRENCY, async ({ docId, rawData }): Promise<ResolvedOp | null> => {
    const sliceKey = String(rawData.sliceKey || '');
    const recordId = String(rawData.recordId || '');
    if (!sliceKey || !recordId) return null;

    const opKey = `${RECORDS_COLLECTION}::${docId}`;
    const incomingMs = serverDocMs(rawData);
    const deleted = rawData.deleted === true;
    const incomingHash = deleted ? 'deleted' : canonicalHash(rawData.data ?? null);
    cloudKnownDocKeys.add(opKey);
    if (blockedByPendingOp(opKey, incomingHash)) return null;
    if (alreadyAppliedDoc(opKey, incomingMs, incomingHash)) return null;

    const hydratedData = deleted
      ? undefined
      : ((await hydrateLargeBlobs(rawData.data)) as Record<string, unknown> | undefined);
    // Data sebelum pengosongan 30 Des tidak hidup lagi di device mana pun,
    // kecuali record yang benar-benar diedit setelah pengosongan.
    if (!deleted && hydratedData && isPreClearRecord(sliceKey, hydratedData, incomingMs)) return null;
    if (!deleted && !hydratedData) return null;

    wrappedDocHashes.set(opKey, deleted ? 'deleted' : canonicalHash(rawData.data ?? null));
    return {
      sliceKey, recordId, deleted, data: hydratedData, incomingMs, opKey,
      unresolvedBlob: !deleted && containsUnresolvedBlobRef(hydratedData),
    };
  });
  const resolvedOps = resolved.filter((op): op is ResolvedOp => op !== null);

  if (resolvedOps.length === 0) return;

  const persistedBatch = dbAdapter.applyRemoteDbPatch((draft) => {
    let changed = false;
    for (const op of resolvedOps) {
      if (!op.unresolvedBlob) appliedDocTimestamps.set(op.opKey, op.incomingMs);

      if (op.sliceKey === 'attachments') {
        const atts = draft.attachments && typeof draft.attachments === 'object' ? draft.attachments : {};
        if (op.deleted) {
          if (op.recordId in atts) {
            delete atts[op.recordId];
            lastAttachmentHashes.delete(op.recordId);
            changed = true;
          }
        } else if (op.data) {
          const attStripped = loadStrippedRecordKeys().has(`attachments:${op.recordId}`);
          const attLocalEdited = attStripped && atts[op.recordId]
            && lastAttachmentHashes.get(op.recordId) !== undefined
            && lastAttachmentHashes.get(op.recordId) !== hashString(stableStringify(atts[op.recordId]));
          const mergedAtt = (attLocalEdited
            ? mergeRichIntoLocal(atts[op.recordId], op.data)
            : preserveLocalRichFields(op.data, atts[op.recordId], attStripped)) as Record<string, unknown>;
          atts[op.recordId] = mergedAtt as unknown as LocalErpDatabase['attachments'][string];
          if (!attLocalEdited) lastAttachmentHashes.set(op.recordId, hashString(stableStringify(mergedAtt)));
          changed = true;
        }
        draft.attachments = atts;
        continue;
      }

      if (!(RECORD_SLICE_KEYS as readonly string[]).includes(op.sliceKey)) continue;
      const key = op.sliceKey as RecordSliceKey;
      const currentArr = Array.isArray(draft[key])
        ? [...(draft[key] as unknown as Array<Record<string, unknown>>)]
        : [];
      const hashMap = lastRecordHashes.get(key) ?? new Map<string, string>();
      const idx = currentArr.findIndex((item) => item && item.id === op.recordId);

      remoteRecordArrivalMs.set(`${key}::${op.recordId}`, Date.now());
      if (op.incomingMs) remoteRecordDocMs.set(`${key}::${op.recordId}`, op.incomingMs);
      if (op.deleted) {
        if (idx >= 0) {
          currentArr.splice(idx, 1);
          hashMap.delete(op.recordId);
          (draft as unknown as Record<string, unknown>)[key] = currentArr;
          lastRecordHashes.set(key, hashMap);
          changed = true;
        }
      } else if (op.data) {
        // Versi lokal yang lebih baru (sudah ter-upload) tidak ditimpa echo lama.
        const localOwnMs = idx >= 0 ? clampFutureMs(recordOwnTimestampMs(currentArr[idx])) : 0;
        if (localOwnMs > 0 && op.incomingMs > 0 && localOwnMs > op.incomingMs + CLOCK_SKEW_TOLERANCE_MS) continue;
        const recordStripped = loadStrippedRecordKeys().has(`${key}:${op.recordId}`);
        const localEdited = recordStripped && idx >= 0
          && hashMap.get(op.recordId) !== undefined
          && hashMap.get(op.recordId) !== hashString(stableStringify(currentArr[idx]));
        const mergedData = (localEdited
          ? mergeRichIntoLocal(currentArr[idx], op.data)
          : preserveLocalRichFields(op.data, idx >= 0 ? currentArr[idx] : undefined, recordStripped)) as Record<string, unknown>;
        const nextHash = hashString(stableStringify(mergedData));
        if (idx >= 0) {
          currentArr[idx] = mergedData;
        } else {
          currentArr.unshift(mergedData);
        }
        // Edit lokal held: baseline lama dipertahankan agar retry
        // setelah marker bersih mengantre versi gabungan.
        if (!localEdited) hashMap.set(op.recordId, nextHash);
        (draft as unknown as Record<string, unknown>)[key] = currentArr;
        lastRecordHashes.set(key, hashMap);
        changed = true;
      }
    }
    return changed;
  }, 'firestore-remote');
  if (persistedBatch === false) {
    for (const op of resolvedOps) appliedDocTimestamps.delete(op.opKey);
    scheduleRehydrationRestart();
  }
  // Marker stripped record yang masih ada dihitung ulang persistLocalDb;
  // hanya marker record terhapus yang dibersihkan agar tidak bocor.
  const stripped = loadStrippedRecordKeys();
  let strippedChanged = false;
  for (const op of resolvedOps) {
    if (op.deleted && stripped.delete(`${op.sliceKey}:${op.recordId}`)) strippedChanged = true;
  }
  if (strippedChanged) saveStrippedRecordKeys(stripped);
  if (resolvedOps.some((op) => op.unresolvedBlob)) scheduleRehydrationRestart();
}

async function handleIncomingKvDocs(
  changes: Array<{ docId: string; rawData: Record<string, unknown> }>,
): Promise<void> {
  if (typeof window === 'undefined' || changes.length === 0) return;
  loadKvBaselines();
  const updatedKeys: string[] = [];
  // Pre-hidrasi paralel terbatas; penerapan ke localStorage tetap berurutan
  // di loop bawah agar merge per record membaca hasil record sebelumnya.
  const preHydrated = await mapWithConcurrency(changes, HYDRATE_CONCURRENCY, async ({ docId, rawData }) => {
    if (rawData.deleted === true || !rawData.key) return undefined;
    const opKey = `${KV_COLLECTION}::${docId}`;
    const incomingHash = canonicalHash((rawData.value as { val?: unknown } | undefined)?.val ?? null);
    if (blockedByPendingOp(opKey, incomingHash)) return undefined;
    if (alreadyAppliedDoc(opKey, serverDocMs(rawData), incomingHash)) return undefined;
    return hydrateLargeBlobs((rawData.value as { val?: unknown } | undefined)?.val);
  });
  let changeIndex = -1;

  const readLocalArray = (key: string): Array<Record<string, unknown>> => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || '[]') as unknown;
      return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
    } catch { return []; }
  };
  const readDeletedIds = (key: string): Record<string, number> => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(`${key}__deletedIds`) || '{}') as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
    } catch { return {}; }
  };

  for (const { docId, rawData } of changes) {
    changeIndex += 1;
    const key = String(rawData.key || '');
    if (!key) continue;
    const opKey = `${KV_COLLECTION}::${docId}`;
    const incomingMs = serverDocMs(rawData);
    const incomingHash = rawData.deleted === true ? 'deleted'
      : canonicalHash((rawData.value as { val?: unknown } | undefined)?.val ?? null);
    cloudKnownDocKeys.add(opKey);
    if (blockedByPendingOp(opKey, incomingHash)) continue;
    if (alreadyAppliedDoc(opKey, incomingMs, incomingHash)) continue;

    const recordId = typeof rawData.recordId === 'string' ? rawData.recordId : '';
    wrappedDocHashes.set(opKey, rawData.deleted === true ? 'deleted'
      : canonicalHash((rawData.value as { val?: unknown } | undefined)?.val ?? null));
    const localMs = clampFutureMs(Number(window.localStorage.getItem(`${key}__updatedAtMs`) || 0));

    if (recordId) {
      // Dokumen per-record: merge satu record, bukan whole-array.
      const baseline = kvRecordBaselines.get(key) ?? new Map();
      const deletedIds = readDeletedIds(key);
      if (rawData.deleted === true) {
        if ((deletedIds[recordId] ?? 0) >= incomingMs && incomingMs > 0) continue;
        deletedIds[recordId] = incomingMs || Date.now();
        baseline.delete(recordId);
        const strippedDel = loadStrippedRecordKeys();
        if (strippedDel.delete(`kv:${key}:${recordId}`)) saveStrippedRecordKeys(strippedDel);
        try {
          const rawLocal = window.localStorage.getItem(key);
          const parsedLocal = rawLocal ? JSON.parse(rawLocal) as unknown : null;
          if (parsedLocal && typeof parsedLocal === 'object' && !Array.isArray(parsedLocal)) {
            const obj = { ...(parsedLocal as Record<string, unknown>) };
            delete obj[recordId];
            window.localStorage.setItem(key, JSON.stringify(obj));
          } else {
            const next = readLocalArray(key).filter((r) => String(r.id || '') !== recordId);
            window.localStorage.setItem(key, JSON.stringify(next));
          }
          window.localStorage.setItem(`${key}__deletedIds`, JSON.stringify(deletedIds));
        } catch { scheduleRehydrationRestart(); }
        appliedDocTimestamps.set(opKey, incomingMs);
        kvRecordBaselines.set(key, baseline);
        persistKvBaselines();
        updatedKeys.push(key);
        continue;
      }
      const hydrated = (preHydrated[changeIndex] ?? await hydrateLargeBlobs((rawData.value as { val?: unknown } | undefined)?.val)) as Record<string, unknown> | undefined;
      if (!hydrated || typeof hydrated !== 'object') continue;
      if (isPreClearRecord('kv', hydrated, incomingMs)) continue;
      // Dokumen per-record non-deleted dari server adalah keadaan terbaru;
      // stempel hapus lokal (jam klien) tidak memblokir rekreasi remote.
      // Hapus lokal yang belum ter-flush dijaga blockedByPendingOp di atas.
      if (deletedIds[recordId]) {
        delete deletedIds[recordId];
        try { window.localStorage.setItem(`${key}__deletedIds`, JSON.stringify(deletedIds)); } catch { /* kuota */ }
      }
      const rawLocal = window.localStorage.getItem(key);
      let parsedLocal: unknown = null;
      try { parsedLocal = rawLocal ? JSON.parse(rawLocal) : null; } catch { parsedLocal = null; }
      const isObjectStore = Boolean(parsedLocal && typeof parsedLocal === 'object' && !Array.isArray(parsedLocal));
      const local = readLocalArray(key);
      const idx = local.findIndex((r) => String(r.id || '') === recordId);
      const localEntry = isObjectStore
        ? (parsedLocal as Record<string, unknown>)[recordId] as Record<string, unknown> | undefined
        : idx >= 0 ? local[idx] : undefined;
      const localOwnMs = localEntry ? clampFutureMs(recordOwnTimestampMs(localEntry)) : 0;
      if (localOwnMs > 0 && incomingMs > 0 && localOwnMs > incomingMs + CLOCK_SKEW_TOLERANCE_MS) continue;
      const recordStripped = loadStrippedRecordKeys().has(`kv:${key}:${recordId}`);
      const kvLocalEdited = recordStripped && localEntry
        && baseline.get(recordId)?.hash !== undefined
        && baseline.get(recordId)?.hash !== hashString(stableStringify(localEntry));
      const merged = (kvLocalEdited
        ? mergeRichIntoLocal(localEntry, hydrated)
        : preserveLocalRichFields(hydrated, localEntry, recordStripped)) as Record<string, unknown>;
      if (!kvLocalEdited) {
        baseline.set(recordId, { hash: hashString(stableStringify(merged)), arrivedMs: Date.now(), remote: true, docMs: incomingMs });
      }
      kvRecordBaselines.set(key, baseline);
      persistKvBaselines();
      if (containsUnresolvedBlobRef(merged)) scheduleRehydrationRestart();
      else appliedDocTimestamps.set(opKey, incomingMs);
      const stripRich = (value: unknown): unknown => {
        if (typeof value === 'string' && value.startsWith('data:') && value.length > 100) return '';
        if (Array.isArray(value)) return value.map(stripRich);
        if (value && typeof value === 'object') {
          return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, stripRich(v)]));
        }
        return value;
      };
      const writeLocal = (recordValue: Record<string, unknown>): void => {
        if (isObjectStore) {
          const obj = { ...(parsedLocal as Record<string, unknown>) };
          const { id: _slotId, ...entry } = recordValue;
          obj[recordId] = entry;
          window.localStorage.setItem(key, JSON.stringify(obj));
        } else {
          const next = [...local];
          if (idx >= 0) next[idx] = recordValue; else next.unshift(recordValue);
          window.localStorage.setItem(key, JSON.stringify(next));
        }
      };
      try {
        writeLocal(merged);
        if (incomingMs) window.localStorage.setItem(`${key}__updatedAtMs`, String(Math.max(localMs, incomingMs)));
        // Marker hanya dibersihkan bila versi lengkap benar-benar tersimpan.
        const stripped = loadStrippedRecordKeys();
        if (stripped.delete(`kv:${key}:${recordId}`)) saveStrippedRecordKeys(stripped);
        saveStrippedRichMeta(`kv:${key}:${recordId}`, null);
        clearSyncFailure(opKey);
      } catch {
        // Kuota: simpan versi slim lokal saja; cloud tetap lengkap dan
        // record ditandai stripped agar versi kosong tidak ter-upload.
        try {
          writeLocal(stripRich(merged) as Record<string, unknown>);
          const stripped = loadStrippedRecordKeys();
          stripped.add(`kv:${key}:${recordId}`);
          saveStrippedRecordKeys(stripped);
          saveStrippedRichMeta(`kv:${key}:${recordId}`, merged);
          recordSyncFailure(opKey, 'Sebagian foto/tanda tangan ditahan karena penyimpanan perangkat penuh; perubahan belum ter-upload.', 'held');
        } catch { appliedDocTimestamps.delete(opKey); scheduleRehydrationRestart(); }
      }
      updatedKeys.push(key);
      if (kvLocalEdited && !loadStrippedRecordKeys().has(`kv:${key}:${recordId}`)) {
        // Marker bersih + edit lokal held: upload versi gabungan.
        const retryRecord = isObjectStore ? { ...merged, id: recordId } : merged;
        syncKvRecordsToCloud(key, [retryRecord as Record<string, unknown>], [], 'stripped-retry', { partial: true });
      }
      continue;
    }

    // Dokumen legacy whole-value.
    const hydratedVal = preHydrated[changeIndex] ?? await hydrateLargeBlobs((rawData.value as { val?: unknown } | undefined)?.val);
    if (hydratedVal === undefined) continue;
    // Tanpa guard stempel klien lokal: jam device yang maju membuat
    // dokumen legacy remote ditolak permanen. Edit pending dijaga
    // blockedByPendingOp, dokumen lama dijaga alreadyAppliedDoc.
    if (containsUnresolvedBlobRef(hydratedVal)) scheduleRehydrationRestart();
    else appliedDocTimestamps.set(opKey, incomingMs);

    if (isRecordArray(hydratedVal)) {
      // Legacy array: union-merge per record, tidak pernah mengganti utuh
      // (array basi dari device lama tidak menghapus record device lain).
      const deletedIds = readDeletedIds(key);
      const local = readLocalArray(key);
      const byId = new Map(local.map((r) => [String(r.id || ''), r]));
      const baseline = kvRecordBaselines.get(key) ?? new Map();
      for (const record of hydratedVal) {
        const recId = String(record.id || '');
        if (!recId || (deletedIds[recId] ?? 0) > 0) continue;
        if (isPreClearRecord('kv', record, incomingMs)) continue;
        const existing = byId.get(recId);
        const existingMs = existing ? recordOwnTimestampMs(existing) : 0;
        if (existing && existingMs > incomingMs && incomingMs > 0) continue;
        const merged = preserveLocalRichFields(record, existing, loadStrippedRecordKeys().has(`kv:${key}:${recId}`)) as Record<string, unknown>;
        byId.set(recId, merged);
        baseline.set(recId, { hash: hashString(stableStringify(merged)), arrivedMs: Date.now(), remote: true, docMs: incomingMs });
      }
      kvRecordBaselines.set(key, baseline);
      persistKvBaselines();
      try {
        window.localStorage.setItem(key, JSON.stringify(Array.from(byId.values())));
        if (incomingMs) window.localStorage.setItem(`${key}__updatedAtMs`, String(Math.max(localMs, incomingMs)));
        updatedKeys.push(key);
      } catch { appliedDocTimestamps.delete(opKey); scheduleRehydrationRestart(); }
      continue;
    }

    // Dokumen legacy objek per slot (Kulkas): gabung per slot berdasarkan
    // savedAt, slot lokal yang tidak ada di dokumen basi tidak hilang.
    if (hydratedVal && typeof hydratedVal === 'object' && !Array.isArray(hydratedVal) && key.startsWith('mhkn_kulkas_cleaning_card_v2_')) {
      try {
        const localRawObj = window.localStorage.getItem(key);
        const localObj = localRawObj ? JSON.parse(localRawObj) as Record<string, Record<string, unknown>> : {};
        const mergedObj: Record<string, unknown> = { ...localObj };
        for (const [slot, entry] of Object.entries(hydratedVal as Record<string, unknown>)) {
          if (isPreClearRecord('kv', entry as Record<string, unknown>, incomingMs)) continue;
          const localEntry = localObj[slot];
          const localMsEntry = localEntry ? recordOwnTimestampMs(localEntry) : 0;
          const incomingMsEntry = entry && typeof entry === 'object' ? recordOwnTimestampMs(entry as Record<string, unknown>) : 0;
          if (!localEntry || incomingMsEntry >= localMsEntry) mergedObj[slot] = entry;
        }
        window.localStorage.setItem(key, JSON.stringify(mergedObj));
        if (incomingMs) window.localStorage.setItem(`${key}__updatedAtMs`, String(Math.max(localMs, incomingMs)));
        updatedKeys.push(key);
      } catch { appliedDocTimestamps.delete(opKey); scheduleRehydrationRestart(); }
      continue;
    }

    // Nilai non-array: kosong tidak menimpa isian lokal.
    try {
      const localRaw = window.localStorage.getItem(key);
      const isEmpty = hydratedVal === null || hydratedVal === '' ||
        (Array.isArray(hydratedVal) && hydratedVal.length === 0) ||
        (typeof hydratedVal === 'object' && Object.keys(hydratedVal as object).length === 0);
      if (isEmpty && localRaw && localRaw !== '[]' && localRaw !== '{}' && localRaw !== 'null') continue;
      window.localStorage.setItem(key, JSON.stringify(hydratedVal));
      if (incomingMs) window.localStorage.setItem(`${key}__updatedAtMs`, String(incomingMs));
      updatedKeys.push(key);
    } catch { appliedDocTimestamps.delete(opKey); scheduleRehydrationRestart(); }
  }

  if (updatedKeys.length > 0) {
    lastSyncedAtIso = new Date().toISOString();
    window.dispatchEvent(
      new CustomEvent(KV_UPDATED_EVENT, {
        detail: { keys: Array.from(new Set(updatedKeys)), source: 'firestore-remote', at: Date.now() },
      }),
    );
    dbAdapter?.notifyLocalMutated('firestore-remote');
    emitSyncStatus();
  }
}

// ============================================================================
// Lifecycle: Start / Stop Listeners
// ============================================================================

// Snapshot diproses berurutan: hidrasi blob yang lambat tidak membuat
// snapshot lama menimpa snapshot yang lebih baru.
let snapshotChain: Promise<void> = Promise.resolve();
function enqueueSnapshotWork(work: () => Promise<void>): void {
  snapshotChain = snapshotChain.then(work, work);
}

/**
 * Antrean sesi sebelumnya gagal dipersist (kuota) lalu refresh: op hilang,
 * tetapi record lokal + baseline-nya tetap ada sehingga diff biasa tidak
 * pernah mengantre ulang. Record lokal (record slice/Manpower/checklist,
 * Log/Linen KV, slot Kulkas, checklist divisi) yang dokumennya absen dari
 * cloud diantre ulang — TETAPI hanya per bagian yang jendela snapshotnya
 * terbukti lengkap (applied dari server, tidak terpotong batas query,
 * tidak error). Snapshot yang baru diterima, listener yang error, atau
 * berlalunya waktu tidak pernah memicu reconcile: sebelum applied,
 * cloudKnownDocKeys belum berisi dokumen cloud sehingga hampir semua
 * record lokal tampak "absen" dan akan ter-upload ulang membabi buta
 * (termasuk menghidupkan yang sudah dihapus/diubah device lain).
 * Bagian yang belum lengkap ditunda dan dicoba lagi saat sumbernya
 * applied; bagian yang terpotong jendelanya tidak di-reconcile sama
 * sekali sesi ini (record lokal tetap tampil, tidak di-upload ulang).
 * Wash/RFID dikecualikan (fleetFirestoreSync reconcile sendiri dengan
 * aturan yang sama), vehicles/master seed dikecualikan, penghapusan
 * tidak dihidupkan lewat jalur ini (partial, tanpa tombstone implisit),
 * record stripped/pre-clear dilewati.
 */
/**
 * Rekonstruksi op dari jurnal intent setelah refresh/kuota bebas.
 * Edit dibaca dari salinan lokal DB/KV (termasuk foto untuk blob),
 * penghapusan menjadi tombstone. Intent tetap ada sampai op ter-ack
 * cloud atau antrean utuhnya tersimpan durabel.
 */
export function reconstructSyncIntents(): number {
  if (typeof window === 'undefined') return 0;
  loadSyncIntents();
  if (syncIntents.size === 0) return 0;
  const stripped = loadStrippedRecordKeys();
  const ops: QueuedSyncOp[] = [];
  const blobOps: QueuedSyncOp[] = [];
  let reconstructed = 0;
  for (const intent of Array.from(syncIntents.values())) {
    if (pendingOfflineQueue.has(intent.opKey)) continue;
    const markerKey = intent.kind === 'slice'
      ? `slice:${intent.sliceKey}`
      : intent.kind === 'kv'
        ? `kv:${intent.kvKey}:${intent.recordId}`
        : `${intent.sliceKey}:${intent.recordId}`;
    if (!intent.deleted && stripped.has(markerKey)) {
      // Storage mungkin sudah bebas / foto sudah diganti di salinan
      // lokal: coba bersihkan marker sebelum menyerah menahan intent.
      let resolved = false;
      try {
        if (intent.kind === 'kv') {
          const raw = window.localStorage.getItem(intent.kvKey);
          const parsed = raw ? JSON.parse(raw) as unknown : null;
          const rec = Array.isArray(parsed)
            ? (parsed as Array<Record<string, unknown>>).find((r) => String(r?.id || '') === intent.recordId)
            : parsed && typeof parsed === 'object'
              ? (parsed as Record<string, unknown>)[intent.recordId] : undefined;
          if (rec && strippedMarkerResolved(loadStrippedRichMeta(markerKey), rec)) {
            const keys = loadStrippedRecordKeys();
            keys.delete(markerKey);
            saveStrippedRecordKeys(keys);
            saveStrippedRichMeta(markerKey, null);
            clearSyncFailure(intent.opKey);
            resolved = true;
          }
        } else if (dbAdapter) {
          dbAdapter.applyRemoteDbPatch(() => true, 'stripped-retry-check');
          resolved = !loadStrippedRecordKeys().has(markerKey);
        }
      } catch { resolved = false; }
      if (!resolved) {
        recordSyncFailure(intent.opKey, 'Sebagian foto/tanda tangan ditahan karena penyimpanan perangkat penuh; perubahan belum ter-upload.', 'held');
        continue;
      }
    }
    if (intent.deleted) {
      const payload: Record<string, unknown> = {
        deleted: true,
        baseHash: intent.baseHash,
        basisUnknown: intent.basisUnknown,
        updatedAtMs: intent.updatedAtMs,
        deviceId: DEVICE_ID,
        source: intent.source,
      };
      if (intent.kind === 'record') {
        payload.sliceKey = intent.sliceKey;
        payload.recordId = intent.recordId.slice(0, 128);
      } else if (intent.kind === 'kv') {
        payload.key = intent.kvKey.slice(0, 180);
        if (intent.recordId) payload.recordId = intent.recordId.slice(0, 128);
      } else if (intent.kind === 'slice') {
        payload.sliceKey = intent.sliceKey;
        payload.kind = 'value';
        payload.value = { val: null };
        delete payload.deleted;
      }
      ops.push({
        opKey: intent.opKey, kind: intent.kind, docId: intent.docId,
        payload, updatedAtMs: intent.updatedAtMs, attempts: 0,
      });
      reconstructed += 1;
      continue;
    }
    let content: unknown;
    let found = false;
    try {
      if (intent.kind === 'slice' && dbAdapter) {
        const dbState = dbAdapter.getDb() as unknown as Record<string, unknown>;
        if (intent.sliceKey in dbState) { content = dbState[intent.sliceKey]; found = true; }
      } else if (intent.kind === 'record' && dbAdapter) {
        const dbState = dbAdapter.getDb() as unknown as Record<string, unknown>;
        if (intent.sliceKey === 'attachments') {
          const atts = dbState.attachments as Record<string, unknown> | undefined;
          if (atts && intent.recordId in atts) { content = atts[intent.recordId]; found = true; }
        } else if (Array.isArray(dbState[intent.sliceKey])) {
          const rec = (dbState[intent.sliceKey] as Array<Record<string, unknown>>)
            .find((r) => String(r?.id || '') === intent.recordId);
          if (rec) { content = rec; found = true; }
        }
      } else if (intent.kind === 'kv') {
        const raw = window.localStorage.getItem(intent.kvKey);
        const parsed = raw ? JSON.parse(raw) as unknown : null;
        if (intent.recordId && Array.isArray(parsed)) {
          const rec = (parsed as Array<Record<string, unknown>>)
            .find((r) => String(r?.id || '') === intent.recordId);
          if (rec) { content = rec; found = true; }
        } else if (intent.recordId && parsed && typeof parsed === 'object') {
          const entry = (parsed as Record<string, unknown>)[intent.recordId];
          if (entry && typeof entry === 'object') {
            content = { ...(entry as Record<string, unknown>), id: intent.recordId };
            found = true;
          }
        } else if (parsed !== null) {
          content = parsed;
          found = true;
        }
      }
    } catch { found = false; }
    if (!found) {
      recordSyncFailure(
        intent.opKey,
        'Perubahan offline belum bisa dipulihkan dari perangkat ini dan ditahan, tidak dibuang. Simpan ulang data tersebut.',
        'held',
      );
      continue;
    }
    const sameContent = hashString(stableStringify(content)) === intent.contentHash;
    const stampMs = sameContent ? intent.updatedAtMs : Math.max(Date.now(), intent.updatedAtMs);
    const wrapped = wrapForFirestore(stripUndefined(content), intent.sliceKey || 'kv', intent.docId, stampMs, blobOps);
    const payload: Record<string, unknown> = {
      baseHash: intent.baseHash,
      basisUnknown: intent.basisUnknown,
      updatedAtMs: stampMs,
      deviceId: DEVICE_ID,
      source: intent.source,
    };
    if (intent.kind === 'slice') {
      payload.sliceKey = intent.sliceKey;
      payload.kind = 'value';
      payload.value = { val: wrapped };
    } else if (intent.kind === 'record') {
      payload.sliceKey = intent.sliceKey;
      payload.recordId = intent.recordId.slice(0, 128);
      payload.data = wrapped;
      payload.deleted = false;
    } else {
      payload.key = intent.kvKey.slice(0, 180);
      if (intent.recordId) payload.recordId = intent.recordId.slice(0, 128);
      payload.value = { val: wrapped };
      payload.deleted = false;
    }
    ops.push({
      opKey: intent.opKey, kind: intent.kind, docId: intent.docId,
      payload, updatedAtMs: stampMs, attempts: 0,
    });
    reconstructed += 1;
  }
  if (ops.length > 0) enqueueOps([...blobOps, ...ops]);
  return reconstructed;
}

const queueReconcileDoneSections = new Set<string>();
function reconcileStrandedLocalData(): void {
  if (queueReconcileDone || !needsQueueReconcile || typeof window === 'undefined') return;
  // Gerbang inti: snapshot slices/records-global/kv-global harus sudah
  // diterapkan, bukan sekadar diterima/error/timeout.
  if (!initialSyncComplete()) return;
  reconstructSyncIntents();
  const stripped = loadStrippedRecordKeys();
  const sections: Array<[string, boolean]> = [];
  const recordsComplete = initialSnapshotsComplete(
    snapshotSources,
    ['records-global', 'records-live', 'records-tombstone'],
  );
  sections.push(['records', recordsComplete]);
  if (recordsComplete && !queueReconcileDoneSections.has('records') && dbAdapter) {
    let resetBaseline = false;
    const dbState = dbAdapter.getDb() as unknown as Record<string, unknown>;
    for (const sliceKey of RECORD_SLICE_KEYS) {
      if (sliceKey === 'vehicleWash' || sliceKey === 'vehicleCardUsage' || sliceKey === 'vehicles') continue;
      const arr = Array.isArray(dbState[sliceKey]) ? (dbState[sliceKey] as Array<Record<string, unknown>>) : [];
      for (const record of arr) {
        const recId = String(record?.id || '');
        if (!recId || stripped.has(`${sliceKey}:${recId}`)) continue;
        if (isPreClearRecord(sliceKey, record)) continue;
        const opKey = `${RECORDS_COLLECTION}::${makeRecordDocId(sliceKey, recId)}`;
        if (cloudKnownDocKeys.has(opKey) || pendingOfflineQueue.has(opKey)) continue;
        // Basis lokal bukan basis cloud: tanpa ini flush membuang op
        // sebagai "dokumen basis terhapus keras".
        wrappedDocHashes.delete(opKey);
        if (lastRecordHashes.get(sliceKey)?.delete(recId)) resetBaseline = true;
      }
    }
    const atts = dbState.attachments && typeof dbState.attachments === 'object'
      ? (dbState.attachments as Record<string, Record<string, unknown>>) : {};
    for (const [attId, att] of Object.entries(atts)) {
      if (stripped.has(`attachments:${attId}`) || isPreClearRecord('attachments', att)) continue;
      const opKey = `${RECORDS_COLLECTION}::${makeRecordDocId('attachments', attId)}`;
      if (cloudKnownDocKeys.has(opKey) || pendingOfflineQueue.has(opKey)) continue;
      wrappedDocHashes.delete(opKey);
      if (lastAttachmentHashes.delete(attId)) resetBaseline = true;
    }
    if (resetBaseline) notifyLocalDbSaved(dbAdapter.getDb(), 'sync-reconcile');
    queueReconcileDoneSections.add('records');
  }
  loadKvBaselines();
  const reconcileKvArray = (key: string, records: Array<Record<string, unknown>>): void => {
    const baseline = kvRecordBaselines.get(key);
    const eligible = records.filter((record) => {
      const recId = String(record?.id || '');
      if (!recId || stripped.has(`kv:${key}:${recId}`) || isPreClearRecord('kv', record)) return false;
      const opKey = `${KV_COLLECTION}::${kvRecordDocId(key, recId)}`;
      if (cloudKnownDocKeys.has(opKey) || pendingOfflineQueue.has(opKey)) return false;
      wrappedDocHashes.delete(opKey);
      baseline?.delete(recId);
      return true;
    });
    if (eligible.length > 0) syncKvRecordsToCloud(key, eligible, [], 'sync-reconcile', { partial: true });
  };
  for (const key of ['mhkn_vehicle_in_out_logs_v1', 'mhkn_linen_records_v1', 'mhkn_linen_mutations_v1', 'mhkn_linen_audits_v1']) {
    const complete = initialSnapshotsComplete(snapshotSources, [`kv:${key}`, `kv-del:${key}`]);
    sections.push([`kv:${key}`, complete]);
    if (!complete || queueReconcileDoneSections.has(`kv:${key}`)) continue;
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || '[]') as unknown;
      if (Array.isArray(parsed)) reconcileKvArray(key, parsed as Array<Record<string, unknown>>);
      queueReconcileDoneSections.add(`kv:${key}`);
    } catch { /* abaikan key korup */ }
  }
  const kulkasComplete = initialSnapshotsComplete(snapshotSources, ['kv:mhkn_kulkas_cleaning_card_v2_']);
  const divComplete = initialSnapshotsComplete(snapshotSources, ['kv:mhkn_ga_div_checklist_v1_']);
  sections.push(['kv:kulkas', kulkasComplete], ['kv:div-checklist', divComplete]);
  if ((kulkasComplete && !queueReconcileDoneSections.has('kv:kulkas'))
    || (divComplete && !queueReconcileDoneSections.has('kv:div-checklist'))) {
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (!key) continue;
        if (kulkasComplete && key.startsWith('mhkn_kulkas_cleaning_card_v2_')) {
          const parsed = JSON.parse(window.localStorage.getItem(key) || '{}') as Record<string, Record<string, unknown>>;
          const records = Object.entries(parsed)
            .filter(([, entry]) => entry && typeof entry === 'object')
            .map(([slot, entry]) => ({ ...entry, id: slot }));
          reconcileKvArray(key, records);
        } else if (divComplete && key.startsWith('mhkn_ga_div_checklist_v1_') && !key.includes('__')) {
          const opKey = `${KV_COLLECTION}::${makeKvDocId(key)}`;
          if (cloudKnownDocKeys.has(opKey) || pendingOfflineQueue.has(opKey)) continue;
          const payload = JSON.parse(window.localStorage.getItem(key) || 'null') as Record<string, unknown> | null;
          if (payload && recordOwnTimestampMs(payload) > DATA_CLEAR_CUTOFF_MS) {
            syncKvValueToCloud(key, payload, 'sync-reconcile');
          }
        }
      }
      if (kulkasComplete) queueReconcileDoneSections.add('kv:kulkas');
      if (divComplete) queueReconcileDoneSections.add('kv:div-checklist');
    } catch { /* abaikan */ }
  }
  loadSyncIntents();
  if (sections.every(([name]) => queueReconcileDoneSections.has(name)) && syncIntents.size === 0) {
    queueReconcileDone = true;
    needsQueueReconcile = false;
    queueReconcileLegacy = false;
    // Marker kuota sesi lalu sudah ditangani: persist ulang antrean agar
    // marker/status tidak menganggap antrean masih gagal tersimpan.
    persistOfflineQueue();
  }
  emitSyncStatus();
}

export function startRealtimeSync(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  loadSyncIntents();
  loadSyncFailures();
  try {
    needsQueueReconcile = durableStorageGet(QUEUE_PERSIST_ERROR_KEY) === '1' || syncIntents.size > 0;
    queueReconcileLegacy = needsQueueReconcile && syncIntents.size === 0;
    if (needsQueueReconcile) queuePersistErrorFlag = true;
  } catch { /* abaikan */ }
  // Cermin IndexedDB hanya ada bila jalur sinkron pernah gagal kuota.
  void (async () => {
    const [queueRaw, intentsRaw, failuresRaw, strippedRaw] = await Promise.all([
      idbMirrorGet(OFFLINE_QUEUE_STORAGE_KEY),
      idbMirrorGet(SYNC_INTENTS_KEY),
      idbMirrorGet(SYNC_FAILURES_KEY),
      idbMirrorGet(STRIPPED_RECORDS_KEY),
    ]);
    let changed = false;
    try {
      if (intentsRaw) {
        for (const intent of JSON.parse(intentsRaw) as SyncIntent[]) {
          if (intent?.opKey && !syncIntents.has(intent.opKey)) { syncIntents.set(intent.opKey, intent); changed = true; }
        }
        if (changed) { needsQueueReconcile = true; queuePersistErrorFlag = true; persistSyncIntents(); }
      }
      if (failuresRaw) {
        for (const failure of JSON.parse(failuresRaw) as SyncFailure[]) {
          if (failure?.opKey && !syncFailures.has(failure.opKey)) { syncFailures.set(failure.opKey, failure); changed = true; }
        }
        if (changed) persistSyncFailures();
      }
      if (strippedRaw) {
        const current = loadStrippedRecordKeys();
        for (const key of JSON.parse(strippedRaw) as string[]) {
          if (typeof key === 'string' && !current.has(key)) { current.add(key); changed = true; }
        }
        if (changed) saveStrippedRecordKeys(current);
      }
      if (queueRaw) {
        try { sessionStore()?.setItem(OFFLINE_QUEUE_STORAGE_KEY, queueRaw); } catch { /* abaikan */ }
        loadOfflineQueue();
        changed = true;
      }
    } catch { /* cermin korup diabaikan */ }
    if (changed) {
      reconstructSyncIntents();
      emitSyncStatus();
      if (pendingOfflineQueue.size > 0 && navigator.onLine !== false) scheduleFlush(400);
    }
  })();

  ensureBroadcastChannel();
  loadKvBaselines();
  loadOfflineQueue();
  reconstructSyncIntents();
  emitSyncStatus();

  if (!hasFirestoreConfig) return;

  void testConnection();

  // Flush any persisted offline changes as soon as app starts online
  if (pendingOfflineQueue.size > 0 && navigator.onLine !== false) {
    scheduleFlush(500);
  }

  const handleOnline = () => {
    retryDelayMs = RETRY_BASE_MS;
    emitSyncStatus();
    // Listener yang mati saat offline/background dihidupkan lagi sekarang,
    // tidak menunggu backoff atau reload manual.
    reviveDeadListeners?.();
    reconstructSyncIntents();
    if (pendingOfflineQueue.size > 0) {
      void flushOfflineQueue();
    }
  };
  const handleOffline = () => {
    emitSyncStatus();
  };
  const handleVisible = () => {
    if (document.visibilityState === 'visible') {
      reviveDeadListeners?.();
      reconstructSyncIntents();
      if (pendingOfflineQueue.size > 0 && navigator.onLine !== false) {
        void flushOfflineQueue();
      }
    } else {
      // Tab disembunyikan/ditutup di HP: pastikan antrean persisten.
      persistOfflineQueue();
    }
  };
  const handlePageHide = () => {
    persistOfflineQueue();
  };

  const handleStorage = (e: StorageEvent) => {
    if (e.key === OFFLINE_QUEUE_STORAGE_KEY || e.key === SYNC_INTENTS_KEY
      || e.key === SYNC_FAILURES_KEY || e.key === STRIPPED_RECORDS_KEY || e.key === null) {
      // Intent/kegagalan/marker tab lain ikut terbaca, bukan hanya antrean.
      syncIntentsLoaded = false;
      syncFailuresLoaded = false;
      loadOfflineQueue(); // gabung antrean tab lain, jangan ditimpa
      reconstructSyncIntents();
      emitSyncStatus();
      if (pendingOfflineQueue.size > 0 && navigator.onLine !== false) scheduleFlush(400);
    }
  };
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('storage', handleStorage);
  window.addEventListener('pagehide', handlePageHide);
  document.addEventListener('visibilitychange', handleVisible);

  // --- Listener terkelola: error onSnapshot = listener mati permanen di
  // SDK Firestore. Setiap listener di-resubscribe dengan backoff, dan
  // langsung dihidupkan lagi saat online/visible/auth berubah. Tanpa ini
  // satu error izin/index/auth di awal membuat device basi sampai reload.
  interface ManagedListener {
    name: string;
    makeQuery: () => Query;
    onNext: (snapshot: QuerySnapshot) => void;
    onError: (error: unknown) => void;
    unsub: Unsubscribe | null;
    attempt: number;
    timer: ReturnType<typeof setTimeout> | null;
    generation: number;
  }
  const managedListeners = new Map<string, ManagedListener>();
  const attachListener = (entry: ManagedListener): void => {
    if (!started) return;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    entry.generation += 1;
    const generation = entry.generation;
    entry.unsub = onSnapshot(
      entry.makeQuery(),
      (snapshot) => {
        if (generation !== entry.generation) return;
        if (!snapshot.metadata.fromCache) {
          entry.attempt = 0;
          deadListeners.delete(entry.name);
        }
        entry.onNext(snapshot);
      },
      (error) => {
        if (generation !== entry.generation) return;
        entry.unsub = null;
        deadListeners.add(entry.name);
        entry.onError(error);
        entry.attempt += 1;
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code) : '';
        entry.timer = setTimeout(() => {
          entry.timer = null;
          attachListener(entry);
        }, listenerRetryDelayMs(entry.attempt, code));
        emitSyncStatus();
      },
    );
  };
  const subscribeManaged = (
    name: string,
    makeQuery: () => Query,
    onNext: (snapshot: QuerySnapshot) => void,
    onError: (error: unknown) => void,
  ): void => {
    const entry: ManagedListener = {
      name, makeQuery, onNext, onError, unsub: null, attempt: 0, timer: null, generation: 0,
    };
    managedListeners.set(name, entry);
    attachListener(entry);
  };
  reviveDeadListeners = () => {
    for (const entry of managedListeners.values()) {
      if (!entry.unsub) {
        entry.attempt = 0;
        attachListener(entry);
      }
    }
  };
  restartAllListeners = () => {
    for (const entry of managedListeners.values()) {
      try { entry.unsub?.(); } catch { /* abaikan */ }
      entry.unsub = null;
      attachListener(entry);
    }
  };
  // Auth berubah (login Google / sign-out): listener yang tadi ditolak
  // izin dicoba lagi dengan kredensial baru, antrean ikut di-flush.
  try {
    authUnsubscribe = onAuthStateChanged(auth, () => {
      reviveDeadListeners?.();
      if (pendingOfflineQueue.size > 0 && navigator.onLine !== false) scheduleFlush(400);
    });
  } catch { /* auth tidak tersedia: listener tetap jalan tanpa auth */ }
  // Watchdog: timer backoff bisa ter-throttle di tab background HP.
  watchdogTimer = setInterval(() => {
    if (!started) return;
    if (deadListeners.size > 0 && navigator.onLine !== false) reviveDeadListeners?.();
    if (pendingOfflineQueue.size > 0 && navigator.onLine !== false) scheduleFlush(0);
  }, 60_000);

  // Snapshot server ditandai applied hanya SETELAH work-nya selesai di
  // snapshotChain (hidrasi + penerapan ke DB lokal/KV). Snapshot cache
  // diterapkan lokal tetapi tidak pernah membuka gerbang flush/reconcile.
  // Work kosong tetap diantre sebagai penanda agar applied menunggu
  // snapshot cache sebelumnya yang masih antre di chain yang sama.
  const enqueueAppliedSnapshot = (
    source: string,
    snapshot: QuerySnapshot,
    truncated: boolean,
    work: () => Promise<void>,
  ): void => {
    if (snapshot.metadata.fromCache) {
      enqueueSnapshotWork(work);
      return;
    }
    markSnapshotSource(source, { received: true });
    enqueueSnapshotWork(async () => {
      await work();
      markSnapshotSource(source, { received: true, applied: true, truncated, error: null });
      lastSyncedAtIso = new Date().toISOString();
      emitSyncStatus();
    });
  };

  // 1. Listen to config / singleton slices (partial merge)
  subscribeManaged(
    'slices',
    () => query(collection(db, SLICES_COLLECTION), limit(500)),
    (snapshot) => {
      // JANGAN buang snapshot karena hasPendingWrites: docChanges snapshot
      // itu tidak akan diulang, perubahan device lain hilang permanen.
      // Guard per-dokumen (pending op + timestamp) sudah menangani echo.
      const changes = snapshot.docChanges().filter((ch) => ch.type !== 'removed');
      enqueueAppliedSnapshot('slices', snapshot, snapshot.size >= 500, async () => {
        // Slice berbeda independen: terapkan paralel.
        await Promise.all(changes.map((ch) => handleIncomingSliceDoc(ch.doc.id, ch.doc.data() as Record<string, unknown>)));
      });
    },
    (error) => {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.LIST, SLICES_COLLECTION);
        lastSyncError = 'Gagal memuat data master dari Firestore.';
        markSnapshotSource('slices', { error: lastSyncError });
      }
    },
  );

  // 2. Listen to per-record delta updates (bounded to Firestore max 10000 newest docs)
  const subscribeRecords = (makeQuery: () => Query, source: string, maxDocs: number): void => {
    subscribeManaged(
      source,
      makeQuery,
      (snapshot) => {
        const batch = snapshot
          .docChanges()
          .filter((ch) => ch.type !== 'removed')
          .map((ch) => ({ docId: ch.doc.id, rawData: ch.doc.data() as Record<string, unknown> }));
        enqueueAppliedSnapshot(source, snapshot, snapshot.size >= maxDocs, () => handleIncomingRecordBatch(batch));
      },
      (error) => {
        if (!isOfflineOrTransientFirestoreError(error)) {
          logFirestoreError(error, OperationType.LIST, RECORDS_COLLECTION);
          // Query jendela terpisah bisa gagal karena composite index;
          // query global fallback tetap jalan, jadi tandai partial saja.
          markSnapshotSource(source, { truncated: true });
        }
      },
    );
  };
  // Jendela live & tombstone terpisah: tombstone lama tidak menghabiskan
  // kuota record aktif. Query global di bawah tetap fallback.
  subscribeRecords(() => query(collection(db, RECORDS_COLLECTION), where('deleted', '==', false), orderBy('updatedAtMs', 'desc'), limit(10000)), 'records-live', 10000);
  subscribeRecords(() => query(collection(db, RECORDS_COLLECTION), where('deleted', '==', true), orderBy('updatedAtMs', 'desc'), limit(3000)), 'records-tombstone', 3000);
  subscribeManaged(
    'records-global',
    () => query(
      collection(db, RECORDS_COLLECTION),
      orderBy('updatedAtMs', 'desc'),
      // Batas maksimal Firestore (10000) + terurut terbaru: record lama di luar jendela tidak
      // dihapus lokal (removed diabaikan), hanya belum terunduh di device baru.
      limit(10000),
    ),
    (snapshot) => {
      const batch = snapshot
        .docChanges()
        .filter((ch) => ch.type !== 'removed')
        .map((ch) => ({ docId: ch.doc.id, rawData: ch.doc.data() as Record<string, unknown> }));
      enqueueAppliedSnapshot('records-global', snapshot, snapshot.size >= 10000, () => handleIncomingRecordBatch(batch));
    },
    (error) => {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.LIST, RECORDS_COLLECTION);
        lastSyncError = 'Gagal memuat data record dari Firestore.';
        markSnapshotSource('records-global', { error: lastSyncError });
      }
    },
  );

  // 3. Listen to standalone KV panels (Vehicle Log, Linen, Kulkas,
  // Checklist Divisi, PDF TTD). Jendela dipisah per key agar record Log
  // yang banyak tidak menghabiskan kuota key lain, dan query live
  // terpisah dari tombstone agar penghapusan tidak menghabiskan jendela
  // record aktif. Query global terbaru tetap sebagai penangkap key
  // dinamis (Kulkas per tahun, checklist per tanggal) dan fallback bila
  // composite index per-key belum tersedia di Firestore.
  const subscribeKv = (makeQuery: () => Query, source: string, maxDocs: number): void => {
    subscribeManaged(
      source,
      makeQuery,
      (snapshot) => {
        const batch = snapshot
          .docChanges()
          .filter((ch) => ch.type !== 'removed')
          .map((ch) => ({ docId: ch.doc.id, rawData: ch.doc.data() as Record<string, unknown> }));
        // KV global memang jendela terbaru; kelengkapan per-key dinilai
        // dari query per-key, global yang penuh bukan berarti partial.
        enqueueAppliedSnapshot(
          source,
          snapshot,
          source !== 'kv-global' && snapshot.size >= maxDocs,
          () => handleIncomingKvDocs(batch),
        );
      },
      (error) => {
        if (!isOfflineOrTransientFirestoreError(error)) {
          logFirestoreError(error, OperationType.LIST, KV_COLLECTION);
          if (source === 'kv-global') {
            lastSyncError = 'Gagal memuat data Log/Linen dari Firestore.';
            markSnapshotSource(source, { error: lastSyncError });
          } else {
            markSnapshotSource(source, { truncated: true });
          }
        }
      },
    );
  };
  subscribeKv(() => query(collection(db, KV_COLLECTION), orderBy('updatedAtMs', 'desc'), limit(2000)), 'kv-global', 2000);
  const kvRecordKeys: Array<[string, number]> = [
    ['mhkn_vehicle_in_out_logs_v1', 5000],
    ['mhkn_linen_records_v1', 3000],
    ['mhkn_linen_mutations_v1', 3000],
    ['mhkn_linen_audits_v1', 3000],
  ];
  for (const [kvKey, kvLimit] of kvRecordKeys) {
    subscribeKv(() => query(collection(db, KV_COLLECTION), where('key', '==', kvKey), where('deleted', '==', false), orderBy('updatedAtMs', 'desc'), limit(kvLimit)), `kv:${kvKey}`, kvLimit);
    subscribeKv(() => query(collection(db, KV_COLLECTION), where('key', '==', kvKey), where('deleted', '==', true), orderBy('updatedAtMs', 'desc'), limit(1000)), `kv-del:${kvKey}`, 1000);
  }
  const kvSmallKeys = [
    'mhkn_ga_gsheets_config_v1',
    'mhkn_ga_pdf_signature_config_v1',
    'mhkn_ga_dismissed_fleet_findings_v1',
    'mhkn_dismissed_mortuary_apd_findings_v1',
  ];
  for (const kvKey of kvSmallKeys) {
    subscribeKv(() => query(collection(db, KV_COLLECTION), where('key', '==', kvKey), orderBy('updatedAtMs', 'desc'), limit(20)), `kv:${kvKey}`, 20);
  }
  for (const prefix of ['mhkn_kulkas_cleaning_card_v2_', 'mhkn_ga_div_checklist_v1_']) {
    subscribeKv(() => query(collection(db, KV_COLLECTION), where('key', '>=', prefix), where('key', '<', `${prefix}\uffff`), limit(3000)), `kv:${prefix}`, 3000);
  }

  unsubscribers = [
    () => {
      for (const entry of managedListeners.values()) {
        entry.generation += 1;
        if (entry.timer) clearTimeout(entry.timer);
        try { entry.unsub?.(); } catch { /* abaikan */ }
        entry.unsub = null;
      }
      managedListeners.clear();
      deadListeners.clear();
    },
    () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisible);
    },
  ];
}

export function stopRealtimeSync(): void {
  for (const unsub of unsubscribers) {
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  unsubscribers = [];
  reviveDeadListeners = null;
  restartAllListeners = null;
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  if (listenerRestartTimer) {
    clearTimeout(listenerRestartTimer);
    listenerRestartTimer = null;
  }
  if (authUnsubscribe) {
    try { authUnsubscribe(); } catch { /* abaikan */ }
    authUnsubscribe = null;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (reconcileScheduleTimer) {
    clearTimeout(reconcileScheduleTimer);
    reconcileScheduleTimer = null;
  }
  started = false;
}
