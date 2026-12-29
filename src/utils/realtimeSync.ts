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
const OFFLINE_QUEUE_STORAGE_KEY = 'ga_pending_queue_v1';
const LEGACY_OFFLINE_QUEUE_STORAGE_KEY = 'mhkn_ga_offline_sync_queue_v1';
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
const BLOB_CHUNK_CHARS = 120_000;
const MAX_BLOB_CHUNKS = 180;
const MAX_QUEUE_ITEMS = 250;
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
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${input.length}:${(h >>> 0).toString(36)}`;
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
    if (total <= MAX_BLOB_CHUNKS) {
      const contentHash = hashString(value).replace(/[^a-zA-Z0-9]/g, '_');
      const blobId = sanitizeId(`bl_${sliceKey}_${ownerHint}_${contentHash}`);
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

function loadOfflineQueue(): void {
  if (typeof window === 'undefined') return;
  try {
    const parseKey = (storageKey: string) => {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed as QueuedSyncOp[]) {
        if (item && typeof item.opKey === 'string' && item.docId && item.payload) {
          const existing = pendingOfflineQueue.get(item.opKey);
          if (!existing || item.updatedAtMs >= existing.updatedAtMs) {
            pendingOfflineQueue.set(item.opKey, item);
          }
        }
      }
    };
    // Migrate any leftover pending writes from legacy queue key first
    parseKey(LEGACY_OFFLINE_QUEUE_STORAGE_KEY);
    parseKey(OFFLINE_QUEUE_STORAGE_KEY);
    if (pendingOfflineQueue.size > 0) {
      persistOfflineQueue();
    }
    window.localStorage.removeItem(LEGACY_OFFLINE_QUEUE_STORAGE_KEY);
  } catch {
    // ignore corrupt queue cache
  }
}

export function getPendingQueueItems(): Array<{
  opKey: string;
  kind: QueuedOpKind;
  docId: string;
  updatedAtMs: number;
  attempts: number;
}> {
  return Array.from(pendingOfflineQueue.values()).map(({ opKey, kind, docId, updatedAtMs, attempts }) => ({
    opKey,
    kind,
    docId,
    updatedAtMs,
    attempts,
  }));
}

function persistOfflineQueue(): void {
  if (typeof window === 'undefined') return;
  try {
    const items = Array.from(pendingOfflineQueue.values())
      .sort((a, b) => a.updatedAtMs - b.updatedAtMs)
      .slice(-MAX_QUEUE_ITEMS);
    window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Storage full — keep queue in memory until flush completes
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
  return {
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    syncing: isFlushing,
    pendingCount: pendingOfflineQueue.size,
    lastSyncedAt: lastSyncedAtIso,
    quotaExceeded: quotaExceededFlag,
  };
}

function enqueueOps(ops: QueuedSyncOp[]): void {
  if (ops.length === 0) return;
  for (const op of ops) {
    pendingOfflineQueue.set(op.opKey, op);
  }
  persistOfflineQueue();
  emitSyncStatus();
  scheduleFlush(FLUSH_DEBOUNCE_MS);
}

function scheduleFlush(delayMs: number): void {
  if (!hasFirestoreConfig) return;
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
  if (!hasFirestoreConfig || isFlushing || pendingOfflineQueue.size === 0) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  isFlushing = true;
  emitSyncStatus();

  let hadTransientError = false;
  let lastMetaSlice = '';
  let lastMetaSource = '';
  let lastMetaMs = 0;

  // Flush blobs FIRST so record/kv docs never reference missing chunks!
  const sortedOps = Array.from(pendingOfflineQueue.values()).sort((a, b) => {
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
    try {
      const ref = doc(db, colName, op.docId);
      await setDoc(
        ref,
        {
          ...op.payload,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      appliedDocTimestamps.set(`${colName}::${op.docId}`, op.updatedAtMs);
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
      if (isQuotaExceededError(error)) {
        quotaExceededFlag = true;
        hadTransientError = true;
        logFirestoreError(error, OperationType.WRITE, path);
        break;
      }
      if (isOfflineOrTransientFirestoreError(error)) {
        hadTransientError = true;
        break;
      }
      // Permanent error (e.g. validation mismatch): log clearly and drop to avoid blocking queue
      logFirestoreError(error, OperationType.WRITE, path);
      const current = pendingOfflineQueue.get(op.opKey);
      if (current && current.updatedAtMs <= op.updatedAtMs) {
        pendingOfflineQueue.delete(op.opKey);
      }
    }
  }

  // Update lightweight coordination metadata doc once per batch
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
    } catch (error) {
      if (!isOfflineOrTransientFirestoreError(error)) {
        logFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/workspace`);
      }
    }
  }

  persistOfflineQueue();
  isFlushing = false;
  emitSyncStatus();

  if (hadTransientError && pendingOfflineQueue.size > 0) {
    scheduleRetry();
  } else if (pendingOfflineQueue.size === 0) {
    broadcastMessage({
      type: 'queue-flushed',
      source: 'firestore-sync',
      deviceId: DEVICE_ID,
      tabId: TAB_ID,
      atMs: Date.now(),
    });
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
    lastRecordHashes.set(key, map);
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

  // 1. Diff config/singleton slices
  for (const sliceKey of VALUE_SLICE_KEYS) {
    const rawVal = dbState[sliceKey];
    const nextHash = hashString(stableStringify(rawVal));
    if (lastValueSliceHashes.get(sliceKey) === nextHash) continue;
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
      const nextHash = hashString(stableStringify(item));
      nextMap.set(recId, nextHash);
      if (prevMap.get(recId) === nextHash) continue;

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

    // Deletions -> tombstone docs only for explicit user mutations (never empty seed/migration boots)
    const allowTombstones =
      source !== 'seed' && source !== 'migration' && source !== 'init' && source !== 'local-init';
    if (allowTombstones) {
      for (const oldId of prevMap.keys()) {
        if (nextMap.has(oldId)) continue;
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
export function syncKvValueToCloud(key: string, value: unknown, source = 'kv-panel'): void {
  const nowMs = Date.now();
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

async function handleIncomingSliceDoc(docId: string, rawData: Record<string, unknown>): Promise<void> {
  if (!dbAdapter) return;
  const sliceKey = String(rawData.sliceKey || docId) as ValueSliceKey;
  if (!(VALUE_SLICE_KEYS as readonly string[]).includes(sliceKey)) return;

  const opKey = `${SLICES_COLLECTION}::${docId}`;
  const incomingMs = Number(rawData.updatedAtMs) || 0;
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
    (draft as unknown as Record<string, unknown>)[sliceKey] = hydratedVal;
    return true;
  }, 'firestore-remote');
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
    const incomingMs = Number(rawData.updatedAtMs) || 0;
    const pendingOp = pendingOfflineQueue.get(opKey);
    if (pendingOp && pendingOp.updatedAtMs >= incomingMs) continue;

    const lastApplied = appliedDocTimestamps.get(opKey) ?? 0;
    if (incomingMs > 0 && incomingMs <= lastApplied) continue;

    const deleted = rawData.deleted === true;
    const hydratedData = deleted
      ? undefined
      : ((await hydrateLargeBlobs(rawData.data)) as Record<string, unknown> | undefined);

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
          atts[op.recordId] = op.data as unknown as LocalErpDatabase['attachments'][string];
          lastAttachmentHashes.set(op.recordId, hashString(stableStringify(op.data)));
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

      if (op.deleted) {
        if (idx >= 0) {
          currentArr.splice(idx, 1);
          hashMap.delete(op.recordId);
          (draft as unknown as Record<string, unknown>)[key] = currentArr;
          lastRecordHashes.set(key, hashMap);
          changed = true;
        }
      } else if (op.data) {
        const nextHash = hashString(stableStringify(op.data));
        if (idx >= 0) {
          currentArr[idx] = op.data;
        } else {
          // Idempotent insert at front (matches portal default newest-first ordering)
          currentArr.unshift(op.data);
        }
        hashMap.set(op.recordId, nextHash);
        (draft as unknown as Record<string, unknown>)[key] = currentArr;
        lastRecordHashes.set(key, hashMap);
        changed = true;
      }
    }
    return changed;
  }, 'firestore-remote');
}

async function handleIncomingKvDocs(
  changes: Array<{ docId: string; rawData: Record<string, unknown> }>,
): Promise<void> {
  if (typeof window === 'undefined' || changes.length === 0) return;
  const updatedKeys: string[] = [];

  for (const { docId, rawData } of changes) {
    const key = String(rawData.key || '');
    if (!key) continue;

    const opKey = `${KV_COLLECTION}::${docId}`;
    const incomingMs = Number(rawData.updatedAtMs) || 0;
    const pendingOp = pendingOfflineQueue.get(opKey);
    if (pendingOp && pendingOp.updatedAtMs >= incomingMs) continue;

    const lastApplied = appliedDocTimestamps.get(opKey) ?? 0;
    if (incomingMs > 0 && incomingMs <= lastApplied) continue;

    const rawWrapped = rawData.value as { val?: unknown } | undefined;
    const hydratedVal = await hydrateLargeBlobs(rawWrapped?.val);
    if (hydratedVal === undefined) continue;

    appliedDocTimestamps.set(opKey, incomingMs);
    try {
      window.localStorage.setItem(key, JSON.stringify(hydratedVal));
      updatedKeys.push(key);
    } catch {
      // ignore storage quota errors
    }
  }

  if (updatedKeys.length > 0) {
    lastSyncedAtIso = new Date().toISOString();
    window.dispatchEvent(
      new CustomEvent(KV_UPDATED_EVENT, {
        detail: { keys: updatedKeys, source: 'firestore-remote', at: Date.now() },
      }),
    );
    dbAdapter?.notifyLocalMutated('firestore-remote');
    emitSyncStatus();
  }
}

// ============================================================================
// Lifecycle: Start / Stop Listeners
// ============================================================================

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

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisible);

  // 1. Listen to config / singleton slices (partial merge)
  const slicesQuery = query(collection(db, SLICES_COLLECTION), limit(120));
  const unsubSlices = onSnapshot(
    slicesQuery,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const changes = snapshot.docChanges();
      for (const ch of changes) {
        if (ch.type === 'removed') continue;
        void handleIncomingSliceDoc(ch.doc.id, ch.doc.data() as Record<string, unknown>);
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

  // 2. Listen to per-record delta updates (bounded newest 800 docs)
  const recordsQuery = query(
    collection(db, RECORDS_COLLECTION),
    orderBy('updatedAtMs', 'desc'),
    limit(800),
  );
  const unsubRecords = onSnapshot(
    recordsQuery,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const batch = snapshot
        .docChanges()
        .filter((ch) => ch.type !== 'removed')
        .map((ch) => ({ docId: ch.doc.id, rawData: ch.doc.data() as Record<string, unknown> }));
      if (batch.length > 0) {
        void handleIncomingRecordBatch(batch);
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
  const kvQuery = query(collection(db, KV_COLLECTION), limit(250));
  const unsubKv = onSnapshot(
    kvQuery,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const batch = snapshot
        .docChanges()
        .filter((ch) => ch.type !== 'removed')
        .map((ch) => ({ docId: ch.doc.id, rawData: ch.doc.data() as Record<string, unknown> }));
      if (batch.length > 0) {
        void handleIncomingKvDocs(batch);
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
