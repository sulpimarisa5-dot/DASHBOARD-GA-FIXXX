import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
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
const RETRY_BASE_MS = 3_000;
const RETRY_MAX_MS = 60_000;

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
}

interface BroadcastMessage {
  type: 'db-updated' | 'kv-updated' | 'queue-flushed';
  source: string;
  deviceId: string;
  tabId: string;
  keys?: string[];
  atMs: number;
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

interface LocalDbAdapter {
  getDb: () => LocalErpDatabase;
  applyRemoteDbPatch: (mutator: (db: LocalErpDatabase) => boolean, source: string) => void;
  notifyLocalMutated: (source: string) => void;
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
// Ops yang sudah ter-upload dari tab ini, agar persist antrean antar-tab
// tidak menghidupkan lagi op lama dari salinan tab lain.
const flushedOpTimestamps = new Map<string, number>();
// Waktu record remote pertama tiba di tab ini (untuk guard save basi).
const remoteRecordArrivalMs = new Map<string, number>();
export function getRemoteRecordArrivalMs(sliceKey: string, recordId: string): number {
  return remoteRecordArrivalMs.get(`${sliceKey}::${recordId}`) ?? 0;
}
// Baseline per-record untuk KV array-of-record (Log Kendaraan, Linen, dst).
const kvRecordBaselines = new Map<string, Map<string, { hash: string; arrivedMs: number; remote: boolean }>>();
const kvLastLocalSaveMs = new Map<string, number>();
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
function persistUploadedBlobIds(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UPLOADED_BLOBS_KEY, JSON.stringify(Array.from(uploadedBlobIds).slice(-3000)));
  } catch { /* kuota: dedupe hanya optimasi */ }
}
/** Record yang foto/TTD-nya dikosongkan lokal karena kuota: jangan upload versi kosong ke cloud. */
export function loadStrippedRecordKeys(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STRIPPED_RECORDS_KEY) || '[]') as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}
export function saveStrippedRecordKeys(keys: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    if (keys.size === 0) window.localStorage.removeItem(STRIPPED_RECORDS_KEY);
    else window.localStorage.setItem(STRIPPED_RECORDS_KEY, JSON.stringify(Array.from(keys)));
  } catch { /* abaikan */ }
}
function clampFutureMs(ms: number): number {
  // Jam perangkat yang jauh di depan tidak boleh menang selamanya.
  return Math.min(ms, Date.now() + CLOCK_SKEW_TOLERANCE_MS);
}
export function recordOwnTimestampMs(data: Record<string, unknown> | undefined): number {
  if (!data) return 0;
  const candidates = [
    Number(data.updatedAtMs) || 0,
    Number(data.createdAtMs) || 0,
    Date.parse(String(data.updatedAt || '')) || 0,
    Date.parse(String(data.createdAt || '')) || 0,
  ];
  return Math.max(...candidates);
}
export function isPreClearRecord(sliceKey: string, data: Record<string, unknown> | undefined, incomingMs = 0): boolean {
  if (sliceKey === 'vehicles') return false; // master kendaraan tidak dikosongkan 30 Des
  const cutoff = ['assets', 'assetTransfers', 'assetMaintenance', 'assetAudits'].includes(sliceKey)
    ? ASSET_CLEAR_CUTOFF_MS : DATA_CLEAR_CUTOFF_MS;
  const own = recordOwnTimestampMs(data);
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
  let h = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h ^= c;
    h = Math.imul(h, 16777619);
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
  }
  return `${input.length}:${(h >>> 0).toString(36)}:${h2.toString(36)}`;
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
): unknown {
  if (typeof value === 'string' && value.length > BLOB_CHUNK_CHARS) {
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
      const contentHash = hashString(value).replace(/[^a-zA-Z0-9]/g, '_');
      // ID hanya dari isi: foto identik di record/field mana pun berbagi
      // chunk yang sama, tidak ada salinan duplikat per pemilik.
      const blobId = sanitizeId(`bl_${contentHash}`);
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
    return value.map((item, i) => extractLargeBlobs(item, sliceKey, `${ownerHint}_${i}`, updatedAtMs, blobOps));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = extractLargeBlobs(v, sliceKey, `${ownerHint}_${k}`, updatedAtMs, blobOps);
    }
    return out;
  }
  return value;
}

async function hydrateLargeBlobs(value: unknown): Promise<unknown> {
  if (typeof value === 'string' && value.startsWith(BLOB_REF_PREFIX)) {
    const rest = value.slice(BLOB_REF_PREFIX.length);
    const sep = rest.lastIndexOf(':');
    if (sep > 0) {
      const blobId = rest.slice(0, sep);
      const total = Number(rest.slice(sep + 1));
      if (Number.isFinite(total) && total >= 1 && total <= MAX_BLOB_CHUNKS) {
        const cacheKey = `${blobId}:${total}`;
        const cached = hydratedBlobCache.get(cacheKey);
        if (cached !== undefined) return cached;
        const parts: string[] = [];
        for (let idx = 0; idx < total; idx += 1) {
          const docId = sanitizeId(`${blobId}_${idx}`);
          try {
            const snap = await getDoc(doc(db, BLOBS_COLLECTION, docId));
            if (!snap.exists()) return value;
            const chunk = snap.data()?.chunk;
            if (typeof chunk !== 'string') return value;
            parts.push(chunk);
          } catch (error) {
            logFirestoreError(error, OperationType.GET, `${BLOBS_COLLECTION}/${docId}`);
            return value;
          }
        }
        const reassembled = parts.join('');
        hydratedBlobCache.set(cacheKey, reassembled);
        return reassembled;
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
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY) || '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as QueuedSyncOp[]).filter(
      (item) => item && typeof item.opKey === 'string' && item.docId && item.payload,
    );
  } catch {
    return []; // antrean korup: salinan memori tetap dipakai, tidak ditimpa kosong
  }
}

function loadOfflineQueue(): void {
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
  // Merge-on-write antar-tab: baca antrean tersimpan, union per opKey
  // (versi terbaru menang), buang yang sudah ter-flush dari tab ini.
  // Tab lain tidak lagi menimpa antrean tab ini secara membabi buta.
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
  queuePersistErrorFlag = items.length > MAX_QUEUE_ITEMS;
  const toStore = queuePersistErrorFlag ? items.slice(-MAX_QUEUE_ITEMS) : items;
  if (queuePersistErrorFlag) {
    lastSyncError = `Antrean offline sangat besar (${items.length} perubahan). Sebagian hanya tersimpan di memori sampai koneksi pulih.`;
  }
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // Kuota penuh (chunk foto besar): coba simpan op non-blob dulu agar
    // perubahan record tetap selamat; blob tetap di memori untuk retry.
    queuePersistErrorFlag = true;
    lastSyncError = 'Penyimpanan lokal penuh: sebagian antrean offline (foto) hanya di memori sampai koneksi pulih.';
    try {
      const nonBlob = toStore.filter((op) => op.kind !== 'blob');
      window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(nonBlob));
    } catch { /* tetap di memori */ }
  }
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
  for (const op of pendingOfflineQueue.values()) if (op.permanent) failedCount += 1;
  return {
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    syncing: isFlushing,
    pendingCount: pendingOfflineQueue.size,
    lastSyncedAt: lastSyncedAtIso,
    quotaExceeded: quotaExceededFlag,
    failedCount,
    lastError: lastSyncError,
    queuePersistError: queuePersistErrorFlag,
  };
}

function enqueueOps(ops: QueuedSyncOp[]): void {
  if (ops.length === 0) return;
  for (const op of ops) {
    const existing = pendingOfflineQueue.get(op.opKey);
    // Op basi dari tab/device lama tidak menimpa op yang lebih baru.
    if (existing && existing.updatedAtMs > op.updatedAtMs) continue;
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

  // Flush blobs FIRST so record/kv docs never reference missing chunks!
  const sortedOps = Array.from(pendingOfflineQueue.values())
    .filter((op) => !op.nextRetryAtMs || op.nextRetryAtMs <= now)
    .sort((a, b) => {
      if (a.kind === 'blob' && b.kind !== 'blob') return -1;
      if (a.kind !== 'blob' && b.kind === 'blob') return 1;
      return a.updatedAtMs - b.updatedAtMs;
    });

  for (const op of sortedOps) {
    const colName =
      op.kind === 'blob'
        ? BLOBS_COLLECTION
        : op.kind === 'slice'
          ? SLICES_COLLECTION
          : op.kind === 'kv'
            ? KV_COLLECTION
            : RECORDS_COLLECTION;
    const path = `${colName}/${op.docId}`;
    // Record yang mereferensikan blob gagal: tahan, jangan tulis ref menggantung.
    if (op.kind !== 'blob') {
      const pendingBlobIds = new Set<string>(failedBlobIds);
      for (const q of pendingOfflineQueue.values()) {
        if (q.kind === 'blob') pendingBlobIds.add(String(q.payload.blobId || ''));
      }
      if (pendingBlobIds.size > 0) {
        const payloadJson = stableStringify(op.payload);
        if (Array.from(pendingBlobIds).some((id) => id && payloadJson.includes(id))) {
          heldOpKeys.add(op.opKey);
          continue;
        }
      }
    }
    try {
      const ref = doc(db, colName, op.docId);
      // Guard save basi: op antrean lama / tombstone lama tidak boleh
      // menimpa atau menghapus versi lebih baru dari device lain.
      if (op.kind !== 'blob' && (op.attempts > 0 || Date.now() - op.updatedAtMs > 5_000)) {
        try {
          const existing = await getDoc(ref);
          if (existing.exists()) {
            const remote = existing.data() as Record<string, unknown>;
            const remoteMs = clampFutureMs(Number(remote.updatedAtMs) || 0);
            if (remoteMs > op.updatedAtMs && String(remote.deviceId || '') !== DEVICE_ID) {
              appliedDocTimestamps.set(`${colName}::${op.docId}`, remoteMs);
              flushedOpTimestamps.set(op.opKey, op.updatedAtMs);
              const current = pendingOfflineQueue.get(op.opKey);
              if (current && current.updatedAtMs <= op.updatedAtMs) pendingOfflineQueue.delete(op.opKey);
              continue;
            }
          }
        } catch { /* gagal baca: lanjut tulis seperti sebelumnya */ }
      }
      await setDoc(ref, { ...op.payload, updatedAt: serverTimestamp() }, { merge: true });
      appliedDocTimestamps.set(`${colName}::${op.docId}`, op.updatedAtMs);
      flushedOpTimestamps.set(op.opKey, op.updatedAtMs);
      if (op.kind === 'blob') {
        const blobId = String(op.payload.blobId || '');
        if (blobId) { loadUploadedBlobIds(); uploadedBlobIds.add(blobId); }
      }
      const current = pendingOfflineQueue.get(op.opKey);
      if (current && current.updatedAtMs <= op.updatedAtMs) {
        pendingOfflineQueue.delete(op.opKey);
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
      if (isQuotaExceededError(error)) {
        quotaExceededFlag = true;
        hadTransientError = true;
        lastSyncError = 'Kuota Firestore tercapai; perubahan dipertahankan di antrean dan akan dicoba lagi.';
        logFirestoreError(error, OperationType.WRITE, path);
        break;
      }
      if (isOfflineOrTransientFirestoreError(error)) {
        hadTransientError = true;
        if (current && current.updatedAtMs <= op.updatedAtMs) {
          current.attempts += 1;
          current.lastError = message;
        }
        break;
      }
      // Error permanen (validasi/izin): JANGAN dibuang. Pertahankan di
      // antrean, tandai, tampilkan lewat status, retry berkala, dan
      // lanjutkan op lain agar antrean tidak macet total.
      logFirestoreError(error, OperationType.WRITE, path);
      lastSyncError = `Gagal sinkron ${path}: ${message}`;
      if (op.kind === 'blob') failedBlobIds.add(String(op.payload.blobId || op.docId));
      if (current && current.updatedAtMs <= op.updatedAtMs) {
        current.attempts += 1;
        current.permanent = true;
        current.lastError = message;
        current.nextRetryAtMs = Date.now() + Math.min(RETRY_MAX_MS * 5, RETRY_BASE_MS * 2 ** Math.min(current.attempts, 6));
      }
    }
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
      if (!Array.from(pendingOfflineQueue.values()).some((op) => op.permanent)) lastSyncError = null;
    } catch (error) {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/workspace`);
      }
    }
  }

  persistOfflineQueue();
  isFlushing = false;
  emitSyncStatus();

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
  } else {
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
        dbAdapter?.notifyLocalMutated('broadcast-remote');
        window.dispatchEvent(
          new CustomEvent(REMOTE_SYNC_EVENT, {
            detail: { kind: 'db', source: msg.source, at: msg.atMs },
          }),
        );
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

function captureBaselineFromDb(dbState: LocalErpDatabase): void {
  lastValueSliceHashes.clear();
  for (const key of VALUE_SLICE_KEYS) {
    lastValueSliceHashes.set(key, hashString(stableStringify(dbState[key])));
  }
  lastRecordHashes.clear();
  for (const key of RECORD_SLICE_KEYS) {
    const arr = Array.isArray(dbState[key]) ? (dbState[key] as Array<{ id?: string }>) : [];
    const map = new Map<string, string>();
    for (const item of arr) {
      if (item && typeof item.id === 'string' && item.id) {
        map.set(item.id, hashString(stableStringify(item)));
      }
    }
    // Tanda tangan lama yang baru masuk slice sinkronisasi harus terkirim
    // ke perangkat lain, jadi baseline-nya dikosongkan sekali.
    lastRecordHashes.set(key, key === 'parkingCardSignatures' ? new Map() : map);
  }
  lastAttachmentHashes.clear();
  if (dbState.attachments && typeof dbState.attachments === 'object') {
    for (const [attId, att] of Object.entries(dbState.attachments)) {
      lastAttachmentHashes.set(attId, hashString(stableStringify(att)));
    }
  }
  baselineCaptured = true;
}

/**
 * Called by `saveLocalErpDb` right after writing synchronously to localStorage
 * (Optimistic UI). Broadcasts immediately to sibling tabs and queues only the
 * changed slices / records to Firestore with partial merge + serverTimestamp.
 */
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
    const nextHash = hashString(stableStringify(rawVal));
    if (lastValueSliceHashes.get(sliceKey) === nextHash) continue;
    if (strippedKeys.has(`slice:${sliceKey}`)) continue;
    lastValueSliceHashes.set(sliceKey, nextHash);
    changedKeys.push(sliceKey);

    const sanitized = stripUndefined(rawVal);
    const wrappedVal = extractLargeBlobs(sanitized, sliceKey, 'val', nowMs, blobOps);
    ops.push({
      opKey: `${SLICES_COLLECTION}::${sliceKey}`,
      kind: 'slice',
      docId: sliceKey,
      updatedAtMs: nowMs,
      attempts: 0,
      payload: {
        sliceKey,
        kind: 'value',
        value: { val: wrappedVal },
        updatedAtMs: nowMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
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
      nextMap.set(recId, nextHash);
      if (prevMap.get(recId) === nextHash) continue;
      if (strippedKeys.has(`${sliceKey}:${recId}`)) continue;
      // Device lama tidak menghidupkan lagi data sebelum pengosongan 30 Des.
      if (isPreClearRecord(sliceKey, item as Record<string, unknown>)) continue;
      // Stempel waktu edit agar urutan merge & cutoff bisa dinilai device lain.
      (item as Record<string, unknown>).updatedAtMs = nowMs;
      nextHash = hashString(stableStringify(item));
      nextMap.set(recId, nextHash);

      changedKeys.push(`${sliceKey}:${recId}`);
      const docId = makeRecordDocId(sliceKey, recId);
      const sanitized = stripUndefined(item) as Record<string, unknown>;
      const dataPayload = extractLargeBlobs(sanitized, sliceKey, sanitizeId(recId), nowMs, blobOps) as Record<string, unknown>;

      ops.push({
        opKey: `${RECORDS_COLLECTION}::${docId}`,
        kind: 'record',
        docId,
        updatedAtMs: nowMs,
        attempts: 0,
        payload: {
          sliceKey,
          recordId: recId.slice(0, 128),
          data: dataPayload,
          deleted: false,
          updatedAtMs: nowMs,
          deviceId: DEVICE_ID,
          source: source.slice(0, 128),
        },
      });
    }

    // Deletions -> tombstone docs so other devices drop them immediately
    for (const oldId of prevMap.keys()) {
      if (nextMap.has(oldId)) continue;
      if (strippedKeys.has(`${sliceKey}:${oldId}`)) continue;
      changedKeys.push(`${sliceKey}:del:${oldId}`);
      const docId = makeRecordDocId(sliceKey, oldId);
      ops.push({
        opKey: `${RECORDS_COLLECTION}::${docId}`,
        kind: 'record',
        docId,
        updatedAtMs: nowMs,
        attempts: 0,
        payload: {
          sliceKey,
          recordId: oldId.slice(0, 128),
          deleted: true,
          updatedAtMs: nowMs,
          deviceId: DEVICE_ID,
          source: source.slice(0, 128),
        },
      });
    }

    lastRecordHashes.set(sliceKey, nextMap);
  }

  // 3. Diff attachments map
  const attMap = dbState.attachments && typeof dbState.attachments === 'object' ? dbState.attachments : {};
  const nextAttHashes = new Map<string, string>();
  for (const [attId, att] of Object.entries(attMap)) {
    const nextHash = hashString(stableStringify(att));
    nextAttHashes.set(attId, nextHash);
    if (lastAttachmentHashes.get(attId) === nextHash) continue;
    if (strippedKeys.has(`attachments:${attId}`)) continue;
    if (isPreClearRecord('attachments', att as unknown as Record<string, unknown>)) continue;
    changedKeys.push(`attachments:${attId}`);
    const docId = makeRecordDocId('attachments', attId);
    const sanitized = stripUndefined(att) as unknown as Record<string, unknown>;
    const dataPayload = extractLargeBlobs(sanitized, 'attachments', sanitizeId(attId), nowMs, blobOps) as Record<string, unknown>;
    ops.push({
      opKey: `${RECORDS_COLLECTION}::${docId}`,
      kind: 'record',
      docId,
      updatedAtMs: nowMs,
      attempts: 0,
      payload: {
        sliceKey: 'attachments',
        recordId: attId.slice(0, 128),
        data: dataPayload,
        deleted: false,
        updatedAtMs: nowMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
  }
  for (const oldAttId of lastAttachmentHashes.keys()) {
    if (oldAttId in attMap) continue;
    if (strippedKeys.has(`attachments:${oldAttId}`)) continue;
    changedKeys.push(`attachments:del:${oldAttId}`);
    const docId = makeRecordDocId('attachments', oldAttId);
    ops.push({
      opKey: `${RECORDS_COLLECTION}::${docId}`,
      kind: 'record',
      docId,
      updatedAtMs: nowMs,
      attempts: 0,
      payload: {
        sliceKey: 'attachments',
        recordId: oldAttId.slice(0, 128),
        deleted: true,
        updatedAtMs: nowMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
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
): void {
  const nowMs = Date.now();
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
    if (strippedKeys.has(`kv:${key}:${recId}`)) continue;
    if (isPreClearRecord('kv', record)) continue;
    const hash = hashString(stableStringify(record));
    const prev = baseline.get(recId);
    if (prev && prev.hash === hash) continue;
    baseline.set(recId, { hash, arrivedMs: nowMs, remote: false });
    const docId = kvRecordDocId(key, recId);
    const sanitized = stripUndefined(record) as Record<string, unknown>;
    const wrapped = extractLargeBlobs(sanitized, 'kv', docId, nowMs, blobOps);
    ops.push({
      opKey: `${KV_COLLECTION}::${docId}`,
      kind: 'kv',
      docId,
      updatedAtMs: nowMs,
      attempts: 0,
      payload: {
        key: key.slice(0, 180),
        recordId: recId.slice(0, 128),
        value: { val: wrapped },
        deleted: false,
        updatedAtMs: nowMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
  }

  const tombstone = (recId: string) => {
    baseline.delete(recId);
    const docId = kvRecordDocId(key, recId);
    ops.push({
      opKey: `${KV_COLLECTION}::${docId}`,
      kind: 'kv',
      docId,
      updatedAtMs: nowMs,
      attempts: 0,
      payload: {
        key: key.slice(0, 180),
        recordId: recId.slice(0, 128),
        deleted: true,
        updatedAtMs: nowMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    });
  };
  for (const recId of deletedIds) if (recId && !seen.has(recId)) tombstone(recId);
  for (const [recId, entry] of Array.from(baseline.entries())) {
    if (seen.has(recId) || deletedIds.includes(recId)) continue;
    if (entry.remote && entry.arrivedMs > lastLocalSave) continue; // array basi
    tombstone(recId);
  }
  kvRecordBaselines.set(key, baseline);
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
export function syncKvValueToCloud(key: string, value: unknown, source = 'kv-panel'): void {
  if (isRecordArray(value)) {
    syncKvRecordsToCloud(key, value, [], source);
    return;
  }
  const nowMs = Date.now();
  try { window.localStorage.setItem(`${key}__updatedAtMs`, String(nowMs)); } catch {}
  const docId = makeKvDocId(key);
  const blobOps: QueuedSyncOp[] = [];
  const sanitized = stripUndefined(value);
  const wrappedVal = extractLargeBlobs(sanitized, 'kv', docId, nowMs, blobOps);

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
      opKey: `${KV_COLLECTION}::${docId}`,
      kind: 'kv',
      docId,
      updatedAtMs: nowMs,
      attempts: 0,
      payload: {
        key: key.slice(0, 180),
        value: { val: wrappedVal },
        updatedAtMs: nowMs,
        deviceId: DEVICE_ID,
        source: source.slice(0, 128),
      },
    },
  ]);
}

// ============================================================================
// Apply Incoming Firestore Snapshots (Merge Parsial + Loop Guard)
// ============================================================================

/** Blob hilang / field dikosongkan di remote tidak menimpa foto/TTD lokal yang masih ada. */
function preserveLocalRichFields(incoming: unknown, local: unknown): unknown {
  if (typeof incoming === 'string') {
    if (typeof local === 'string' && local.startsWith('data:') && local.length > 100) {
      if (incoming === '' || incoming.startsWith(BLOB_REF_PREFIX)) return local;
    }
    return incoming;
  }
  if (Array.isArray(incoming)) {
    const localArr = Array.isArray(local) ? local : [];
    // Foto array kosong dari versi slim tidak menghapus foto lokal.
    if (incoming.length === 0 && localArr.some((x) => stableStringify(x).includes('data:'))) return local;
    return incoming.map((item, i) => preserveLocalRichFields(item, localArr[i]));
  }
  if (incoming && typeof incoming === 'object') {
    const localObj = local && typeof local === 'object' ? (local as Record<string, unknown>) : {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(incoming as Record<string, unknown>)) {
      out[k] = preserveLocalRichFields(v, localObj[k]);
    }
    return out;
  }
  return incoming;
}

async function handleIncomingSliceDoc(docId: string, rawData: Record<string, unknown>): Promise<void> {
  if (!dbAdapter) return;
  const sliceKey = String(rawData.sliceKey || docId) as ValueSliceKey;
  if (!(VALUE_SLICE_KEYS as readonly string[]).includes(sliceKey)) return;

  const opKey = `${SLICES_COLLECTION}::${docId}`;
  const incomingMs = clampFutureMs(Number(rawData.updatedAtMs) || 0);
  // Never let an older remote snapshot overwrite a pending local offline mutation
  const pendingOp = pendingOfflineQueue.get(opKey);
  if (pendingOp && pendingOp.updatedAtMs >= incomingMs) return;

  const lastApplied = appliedDocTimestamps.get(opKey) ?? 0;
  if (incomingMs > 0 && incomingMs <= lastApplied) return;

  const rawWrapped = rawData.value as { val?: unknown } | undefined;
  const hydratedVal = await hydrateLargeBlobs(rawWrapped?.val);
  if (hydratedVal === undefined) return;

  appliedDocTimestamps.set(opKey, incomingMs);
  lastValueSliceHashes.set(sliceKey, hashString(stableStringify(hydratedVal)));

  dbAdapter.applyRemoteDbPatch((draft) => {
    const cur=(draft as unknown as Record<string, unknown>)[sliceKey];
    if (Array.isArray(hydratedVal) && hydratedVal.length===0 && Array.isArray(cur) && cur.length>0) return false;
    (draft as unknown as Record<string, unknown>)[sliceKey] = preserveLocalRichFields(hydratedVal, cur);
    return true;
  }, 'firestore-remote');
  const stripped = loadStrippedRecordKeys();
  if (stripped.delete(`slice:${sliceKey}`)) saveStrippedRecordKeys(stripped);
}

async function handleIncomingRecordBatch(
  changes: Array<{ docId: string; rawData: Record<string, unknown> }>,
): Promise<void> {
  if (!dbAdapter || changes.length === 0) return;

  const resolvedOps: Array<{
    sliceKey: string;
    recordId: string;
    deleted: boolean;
    data?: Record<string, unknown>;
    incomingMs: number;
    opKey: string;
  }> = [];

  for (const { docId, rawData } of changes) {
    const sliceKey = String(rawData.sliceKey || '');
    const recordId = String(rawData.recordId || '');
    if (!sliceKey || !recordId) continue;

    const opKey = `${RECORDS_COLLECTION}::${docId}`;
    const incomingMs = clampFutureMs(Number(rawData.updatedAtMs) || 0);
    const pendingOp = pendingOfflineQueue.get(opKey);
    if (pendingOp && pendingOp.updatedAtMs >= incomingMs) continue;

    const lastApplied = appliedDocTimestamps.get(opKey) ?? 0;
    if (incomingMs > 0 && incomingMs <= lastApplied) continue;

    const deleted = rawData.deleted === true;
    const hydratedData = deleted
      ? undefined
      : ((await hydrateLargeBlobs(rawData.data)) as Record<string, unknown> | undefined);
    // Data sebelum pengosongan 30 Des tidak hidup lagi di device mana pun,
    // kecuali record yang benar-benar diedit setelah pengosongan.
    if (!deleted && hydratedData && isPreClearRecord(sliceKey, hydratedData, incomingMs)) continue;
    if (!deleted && !hydratedData) continue;

    resolvedOps.push({ sliceKey, recordId, deleted, data: hydratedData, incomingMs, opKey });
  }

  if (resolvedOps.length === 0) return;

  dbAdapter.applyRemoteDbPatch((draft) => {
    let changed = false;
    for (const op of resolvedOps) {
      appliedDocTimestamps.set(op.opKey, op.incomingMs);

      if (op.sliceKey === 'attachments') {
        const atts = draft.attachments && typeof draft.attachments === 'object' ? draft.attachments : {};
        if (op.deleted) {
          if (op.recordId in atts) {
            delete atts[op.recordId];
            lastAttachmentHashes.delete(op.recordId);
            changed = true;
          }
        } else if (op.data) {
          const mergedAtt = preserveLocalRichFields(op.data, atts[op.recordId]) as Record<string, unknown>;
          atts[op.recordId] = mergedAtt as unknown as LocalErpDatabase['attachments'][string];
          lastAttachmentHashes.set(op.recordId, hashString(stableStringify(mergedAtt)));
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
        const localOwnMs = idx >= 0 ? recordOwnTimestampMs(currentArr[idx]) : 0;
        if (localOwnMs > 0 && op.incomingMs > 0 && localOwnMs > op.incomingMs + CLOCK_SKEW_TOLERANCE_MS) continue;
        const mergedData = preserveLocalRichFields(op.data, idx >= 0 ? currentArr[idx] : undefined) as Record<string, unknown>;
        const nextHash = hashString(stableStringify(mergedData));
        if (idx >= 0) {
          currentArr[idx] = mergedData;
        } else {
          currentArr.unshift(mergedData);
        }
        hashMap.set(op.recordId, nextHash);
        (draft as unknown as Record<string, unknown>)[key] = currentArr;
        lastRecordHashes.set(key, hashMap);
        changed = true;
      }
    }
    return changed;
  }, 'firestore-remote');
  const stripped = loadStrippedRecordKeys();
  let strippedChanged = false;
  for (const op of resolvedOps) {
    if (!op.deleted && stripped.delete(`${op.sliceKey}:${op.recordId}`)) strippedChanged = true;
  }
  if (strippedChanged) saveStrippedRecordKeys(stripped);
}

async function handleIncomingKvDocs(
  changes: Array<{ docId: string; rawData: Record<string, unknown> }>,
): Promise<void> {
  if (typeof window === 'undefined' || changes.length === 0) return;
  const updatedKeys: string[] = [];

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
    const key = String(rawData.key || '');
    if (!key) continue;
    const opKey = `${KV_COLLECTION}::${docId}`;
    const incomingMs = clampFutureMs(Number(rawData.updatedAtMs) || 0);
    const pendingOp = pendingOfflineQueue.get(opKey);
    if (pendingOp && pendingOp.updatedAtMs >= incomingMs) continue;
    const lastApplied = appliedDocTimestamps.get(opKey) ?? 0;
    if (incomingMs > 0 && incomingMs <= lastApplied) continue;

    const recordId = typeof rawData.recordId === 'string' ? rawData.recordId : '';
    const localMs = Number(window.localStorage.getItem(`${key}__updatedAtMs`) || 0);

    if (recordId) {
      // Dokumen per-record: merge satu record, bukan whole-array.
      const baseline = kvRecordBaselines.get(key) ?? new Map();
      const deletedIds = readDeletedIds(key);
      if (rawData.deleted === true) {
        if ((deletedIds[recordId] ?? 0) >= incomingMs && incomingMs > 0) continue;
        deletedIds[recordId] = incomingMs || Date.now();
        const next = readLocalArray(key).filter((r) => String(r.id || '') !== recordId);
        baseline.delete(recordId);
        try {
          window.localStorage.setItem(key, JSON.stringify(next));
          window.localStorage.setItem(`${key}__deletedIds`, JSON.stringify(deletedIds));
        } catch { /* kuota */ }
        appliedDocTimestamps.set(opKey, incomingMs);
        kvRecordBaselines.set(key, baseline);
        updatedKeys.push(key);
        continue;
      }
      const rawWrapped = rawData.value as { val?: unknown } | undefined;
      const hydrated = (await hydrateLargeBlobs(rawWrapped?.val)) as Record<string, unknown> | undefined;
      if (!hydrated || typeof hydrated !== 'object') continue;
      if (isPreClearRecord('kv', hydrated, incomingMs)) continue;
      if ((deletedIds[recordId] ?? 0) > incomingMs && incomingMs > 0) continue;
      const local = readLocalArray(key);
      const idx = local.findIndex((r) => String(r.id || '') === recordId);
      const localOwnMs = idx >= 0 ? recordOwnTimestampMs(local[idx]) : 0;
      if (localOwnMs > 0 && incomingMs > 0 && localOwnMs > incomingMs + CLOCK_SKEW_TOLERANCE_MS) continue;
      const merged = preserveLocalRichFields(hydrated, idx >= 0 ? local[idx] : undefined) as Record<string, unknown>;
      if (idx >= 0) local[idx] = merged; else local.unshift(merged);
      baseline.set(recordId, { hash: hashString(stableStringify(merged)), arrivedMs: Date.now(), remote: true });
      kvRecordBaselines.set(key, baseline);
      appliedDocTimestamps.set(opKey, incomingMs);
      try {
        window.localStorage.setItem(key, JSON.stringify(local));
        if (incomingMs) window.localStorage.setItem(`${key}__updatedAtMs`, String(Math.max(localMs, incomingMs)));
      } catch {
        // Kuota: simpan versi slim lokal saja; cloud tetap lengkap dan
        // record ditandai stripped agar tidak menimpa cloud.
        try {
          const slim = local.map((r) => String(r.id || '') === recordId
            ? { ...r, photos: [], signatureData: '' } : r);
          window.localStorage.setItem(key, JSON.stringify(slim));
          const stripped = loadStrippedRecordKeys();
          stripped.add(`kv:${key}:${recordId}`);
          saveStrippedRecordKeys(stripped);
        } catch { /* tetap tampil dari memori panel */ }
      }
      const stripped = loadStrippedRecordKeys();
      if (stripped.delete(`kv:${key}:${recordId}`)) saveStrippedRecordKeys(stripped);
      updatedKeys.push(key);
      continue;
    }

    // Dokumen legacy whole-value.
    const rawWrapped = rawData.value as { val?: unknown } | undefined;
    const hydratedVal = await hydrateLargeBlobs(rawWrapped?.val);
    if (hydratedVal === undefined) continue;
    if (localMs && incomingMs && incomingMs < localMs) continue;
    appliedDocTimestamps.set(opKey, incomingMs);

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
        const merged = preserveLocalRichFields(record, existing) as Record<string, unknown>;
        byId.set(recId, merged);
        baseline.set(recId, { hash: hashString(stableStringify(merged)), arrivedMs: Date.now(), remote: true });
      }
      kvRecordBaselines.set(key, baseline);
      try {
        window.localStorage.setItem(key, JSON.stringify(Array.from(byId.values())));
        if (incomingMs) window.localStorage.setItem(`${key}__updatedAtMs`, String(Math.max(localMs, incomingMs)));
        updatedKeys.push(key);
      } catch { /* kuota: pertahankan lokal */ }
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
    } catch { /* kuota */ }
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

export function startRealtimeSync(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  ensureBroadcastChannel();
  loadOfflineQueue();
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
    if (pendingOfflineQueue.size > 0) {
      void flushOfflineQueue();
    }
  };
  const handleOffline = () => {
    emitSyncStatus();
  };
  const handleVisible = () => {
    if (document.visibilityState === 'visible' && pendingOfflineQueue.size > 0 && navigator.onLine !== false) {
      void flushOfflineQueue();
    }
  };

  const handleStorage = (e: StorageEvent) => {
    if (e.key === OFFLINE_QUEUE_STORAGE_KEY) {
      loadOfflineQueue(); // gabung antrean tab lain, jangan ditimpa
      emitSyncStatus();
      if (pendingOfflineQueue.size > 0 && navigator.onLine !== false) scheduleFlush(400);
    }
  };
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('storage', handleStorage);
  document.addEventListener('visibilitychange', handleVisible);

  // 1. Listen to config / singleton slices (partial merge)
  const slicesQuery = query(collection(db, SLICES_COLLECTION), limit(500));
  const unsubSlices = onSnapshot(
    slicesQuery,
    (snapshot) => {
      // JANGAN buang snapshot karena hasPendingWrites: docChanges snapshot
      // itu tidak akan diulang, perubahan device lain hilang permanen.
      // Guard per-dokumen (pending op + timestamp) sudah menangani echo.
      const changes = snapshot.docChanges().filter((ch) => ch.type !== 'removed');
      if (changes.length > 0) {
        enqueueSnapshotWork(async () => {
          for (const ch of changes) {
            await handleIncomingSliceDoc(ch.doc.id, ch.doc.data() as Record<string, unknown>);
          }
        });
      }
      if (changes.length > 0 && !snapshot.metadata.fromCache) {
        lastSyncedAtIso = new Date().toISOString();
        emitSyncStatus();
      }
    },
    (error) => {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.LIST, SLICES_COLLECTION);
      }
    },
  );

  // 2. Listen to per-record delta updates (bounded newest 5000 docs)
  const recordsQuery = query(
    collection(db, RECORDS_COLLECTION),
    orderBy('updatedAtMs', 'desc'),
    // Batas dinaikkan + terurut terbaru: record lama di luar jendela tidak
    // dihapus lokal (removed diabaikan), hanya belum terunduh di device baru.
    limit(20000),
  );
  const unsubRecords = onSnapshot(
    recordsQuery,
    (snapshot) => {
      const batch = snapshot
        .docChanges()
        .filter((ch) => ch.type !== 'removed')
        .map((ch) => ({ docId: ch.doc.id, rawData: ch.doc.data() as Record<string, unknown> }));
      if (batch.length > 0) {
        enqueueSnapshotWork(() => handleIncomingRecordBatch(batch));
      }
      if (!snapshot.metadata.fromCache) {
        lastSyncedAtIso = new Date().toISOString();
        emitSyncStatus();
      }
    },
    (error) => {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.LIST, RECORDS_COLLECTION);
      }
    },
  );

  // 3. Listen to standalone KV panels (Vehicle Log, Man Power, Kulkas, Checklist Divisi, PDF TTD)
  const kvQuery = query(collection(db, KV_COLLECTION), orderBy('updatedAtMs', 'desc'), limit(5000));
  const unsubKv = onSnapshot(
    kvQuery,
    (snapshot) => {
      const batch = snapshot
        .docChanges()
        .filter((ch) => ch.type !== 'removed')
        .map((ch) => ({ docId: ch.doc.id, rawData: ch.doc.data() as Record<string, unknown> }));
      if (batch.length > 0) {
        enqueueSnapshotWork(() => handleIncomingKvDocs(batch));
      }
      if (!snapshot.metadata.fromCache) {
        lastSyncedAtIso = new Date().toISOString();
        emitSyncStatus();
      }
    },
    (error) => {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.LIST, KV_COLLECTION);
      }
    },
  );

  unsubscribers = [
    unsubSlices,
    unsubRecords,
    unsubKv,
    () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('storage', handleStorage);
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
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  started = false;
}
