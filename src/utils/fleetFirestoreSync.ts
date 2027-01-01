import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  hasFirestoreConfig,
  isOfflineOrTransientFirestoreError,
  logFirestoreError,
  OperationType,
} from '../firebase';
import type { VehicleCardUsageRecord, VehicleWashScheduleRecord } from '../types/erp';
import { applyRemoteDbPatch, loadLocalErpDb } from './localErpStore';
import {
  DATA_CLEAR_CUTOFF_MS,
  isPreClearRecord,
  recordOwnTimestampMs,
} from './realtimeSync';

const RECORDS_COLLECTION = 'ga_sync_records';
const BLOBS_COLLECTION = 'ga_sync_blobs';
const META_COLLECTION = 'ga_sync_meta';
const DEVICE_ID_STORAGE_KEY = 'mhkn_ga_device_id_v1';
const BLOB_REF_PREFIX = '__mhkn_blob__:';
const BLOB_CHUNK_CHARS = 60_000;
const MAX_BLOB_CHUNKS = 400;
// Tanpa orderBy (hindari kebutuhan composite index), batas dinaikkan agar
// record lama tidak terpotong acak; pengurutan dilakukan di klien.
const MAX_SLICE_DOCS = 5000;
const FLEET_PENDING_KEY = 'mhkn_ga_fleet_pending_v1';

type FleetSliceKey = 'vehicleWash' | 'vehicleCardUsage';

interface OptimisticOverlay<T> {
  deleted: boolean;
  data?: T;
  updatedAtMs: number;
}

interface FleetPendingOp {
  sliceKey: FleetSliceKey;
  recordId: string;
  deleted: boolean;
  data?: Record<string, unknown>;
  updatedAtMs: number;
  attempts: number;
  lastError?: string;
  permanent?: boolean;
  nextRetryAtMs?: number;
}
const fleetPending = new Map<string, FleetPendingOp>();
let fleetPendingLoaded = false;
let fleetFlushing = false;
let fleetRetryTimer: ReturnType<typeof setTimeout> | null = null;

function fleetOpKey(sliceKey: string, recordId: string): string {
  return `${sliceKey}::${recordId}`;
}
function loadFleetPending(): void {
  if (fleetPendingLoaded || typeof window === 'undefined') return;
  fleetPendingLoaded = true;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(FLEET_PENDING_KEY) || '[]') as unknown;
    if (Array.isArray(parsed)) {
      for (const op of parsed as FleetPendingOp[]) {
        if (op && op.sliceKey && op.recordId) fleetPending.set(fleetOpKey(op.sliceKey, op.recordId), op);
      }
    }
  } catch { /* antrean korup: overlay memori tetap jalan */ }
  // Pulihkan overlay dari antrean persisten (refresh saat offline).
  for (const op of fleetPending.values()) {
    const overlays = op.sliceKey === 'vehicleWash' ? washOverlays : cardOverlays;
    (overlays as Map<string, OptimisticOverlay<never>>).set(op.recordId, {
      deleted: op.deleted,
      data: op.data as never,
      updatedAtMs: op.updatedAtMs,
    });
  }
}
function persistFleetPending(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FLEET_PENDING_KEY, JSON.stringify(Array.from(fleetPending.values())));
  } catch {
    // Kuota: coba tanpa data foto besar; record tetap di cache lokal dan
    // akan di-upload ulang oleh subscribe (local-not-on-server).
    try {
      const slim = Array.from(fleetPending.values()).map((op) => ({ ...op, data: undefined }));
      window.localStorage.setItem(FLEET_PENDING_KEY, JSON.stringify(slim));
    } catch { /* memori saja */ }
  }
}
function emitFleetSyncError(message: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('mhkn-ga-sync-status', {
      detail: { pendingCount: fleetPending.size, failedCount: Array.from(fleetPending.values()).filter((o) => o.permanent).length, lastError: message },
    }));
  } catch { /* abaikan */ }
}
function scheduleFleetRetry(delayMs = 3_000): void {
  if (fleetRetryTimer || typeof window === 'undefined') return;
  fleetRetryTimer = setTimeout(() => {
    fleetRetryTimer = null;
    void flushFleetPending();
  }, delayMs);
}
async function flushFleetPending(): Promise<void> {
  loadFleetPending();
  if (fleetFlushing || fleetPending.size === 0) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { scheduleFleetRetry(10_000); return; }
  fleetFlushing = true;
  try {
    for (const op of Array.from(fleetPending.values())) {
      if (op.nextRetryAtMs && op.nextRetryAtMs > Date.now()) continue;
      try {
        if (op.deleted) {
          await deleteRecordFromFirestore(op.sliceKey, op.recordId, op.updatedAtMs, 'fleet-retry');
        } else if (op.data) {
          await writeRecordToFirestore(op.sliceKey, op.data as { id: string }, op.updatedAtMs, 'fleet-retry');
        } else {
          continue; // data hilang karena kuota: subscribe akan re-upload dari cache lokal
        }
        const current = fleetPending.get(fleetOpKey(op.sliceKey, op.recordId));
        if (current && current.updatedAtMs <= op.updatedAtMs) {
          fleetPending.delete(fleetOpKey(op.sliceKey, op.recordId));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const current = fleetPending.get(fleetOpKey(op.sliceKey, op.recordId));
        if (current) {
          current.attempts += 1;
          current.lastError = message;
          if (!isOfflineOrTransientFirestoreError(error)) {
            // Permanen: dipertahankan + ditampilkan, bukan dibuang.
            current.permanent = true;
            emitFleetSyncError(`Gagal sinkron ${op.sliceKey}/${op.recordId}: ${message}`);
          }
          current.nextRetryAtMs = Date.now() + Math.min(300_000, 3_000 * 2 ** Math.min(current.attempts, 6));
        }
        if (isOfflineOrTransientFirestoreError(error)) break;
      }
    }
  } finally {
    fleetFlushing = false;
    persistFleetPending();
    if (fleetPending.size > 0) scheduleFleetRetry(5_000);
  }
}
function enqueueFleetPending(op: FleetPendingOp): void {
  loadFleetPending();
  const key = fleetOpKey(op.sliceKey, op.recordId);
  const existing = fleetPending.get(key);
  if (existing && existing.updatedAtMs >= op.updatedAtMs && existing.deleted === op.deleted) return;
  fleetPending.set(key, op);
  persistFleetPending();
  scheduleFleetRetry(400);
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void flushFleetPending(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushFleetPending();
  });
}

const hydratedBlobCache = new Map<string, string>();
const washOverlays = new Map<string, OptimisticOverlay<VehicleWashScheduleRecord>>();
const cardOverlays = new Map<string, OptimisticOverlay<VehicleCardUsageRecord>>();

function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_\-]{6,64}$/.test(existing)) return existing;
    const next = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return `dev_${Math.random().toString(36).slice(2, 12)}`;
  }
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_');
  if (cleaned.length <= 120 && cleaned.length > 0) return cleaned;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const suffix = (h >>> 0).toString(36);
  return `${cleaned.slice(0, Math.max(1, 108 - suffix.length))}_${suffix}`;
}

function makeRecordDocId(sliceKey: FleetSliceKey, recordId: string): string {
  return sanitizeId(`${sliceKey}__${recordId}`);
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

interface BlobWriteOp {
  docId: string;
  payload: Record<string, unknown>;
}

function extractLargeBlobs(
  value: unknown,
  sliceKey: FleetSliceKey,
  ownerHint: string,
  updatedAtMs: number,
  deviceId: string,
  blobOps: BlobWriteOp[],
): unknown {
  if (typeof value === 'string' && value.length > BLOB_CHUNK_CHARS) {
    const total = Math.ceil(value.length / BLOB_CHUNK_CHARS);
    if (total > MAX_BLOB_CHUNKS) {
      emitFleetSyncError(`Lampiran terlalu besar untuk disinkronkan (${Math.round(value.length / 1024)} KB).`);
      return `${BLOB_REF_PREFIX}oversized:${total}`;
    }
    {
      const contentHash = hashString(value).replace(/[^a-zA-Z0-9]/g, '_');
      // ID dari isi saja: sama dengan realtimeSync, foto identik tidak diduplikat.
      const blobId = sanitizeId(`bl_${contentHash}`);
      for (let idx = 0; idx < total; idx += 1) {
        const chunk = value.slice(idx * BLOB_CHUNK_CHARS, (idx + 1) * BLOB_CHUNK_CHARS);
        const docId = sanitizeId(`${blobId}_${idx}`);
        blobOps.push({
          docId,
          payload: {
            blobId,
            index: idx,
            total,
            sliceKey,
            chunk,
            updatedAtMs,
            deviceId,
          },
        });
      }
      return `${BLOB_REF_PREFIX}${blobId}:${total}`;
    }
  }
  if (Array.isArray(value)) {
    return value.map((item, i) =>
      extractLargeBlobs(item, sliceKey, `${ownerHint}_${i}`, updatedAtMs, deviceId, blobOps),
    );
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = extractLargeBlobs(v, sliceKey, `${ownerHint}_${k}`, updatedAtMs, deviceId, blobOps);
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
    return Promise.all(value.map((item) => hydrateLargeBlobs(item)));
  }
  if (value && typeof value === 'object') {
    const entries = await Promise.all(
      Object.entries(value as Record<string, unknown>).map(
        async ([k, v]) => [k, await hydrateLargeBlobs(v)] as const,
      ),
    );
    return Object.fromEntries(entries);
  }
  return value;
}

function dedupeById<T extends { id: string; updatedAtMs?: number; createdAtMs?: number }>(
  records: T[],
): T[] {
  const map = new Map<string, T>();
  for (const record of records) {
    if (!record?.id) continue;
    const existing = map.get(record.id);
    if (!existing) {
      map.set(record.id, record);
      continue;
    }
    const existingMs = Number(existing.updatedAtMs ?? existing.createdAtMs ?? 0);
    const nextMs = Number(record.updatedAtMs ?? record.createdAtMs ?? 0);
    if (nextMs >= existingMs) {
      map.set(record.id, record);
    }
  }
  return Array.from(map.values());
}

export function sortVehicleWashRecords(
  records: VehicleWashScheduleRecord[],
): VehicleWashScheduleRecord[] {
  return dedupeById(records).sort((a, b) => {
    const dateCmp = (b.washDate || '').localeCompare(a.washDate || '');
    if (dateCmp !== 0) return dateCmp;
    const msA = Number(a.updatedAtMs ?? a.createdAtMs ?? 0);
    const msB = Number(b.updatedAtMs ?? b.createdAtMs ?? 0);
    if (msB !== msA) return msB - msA;
    return (b.id || '').localeCompare(a.id || '');
  });
}

export function sortVehicleCardUsageRecords(
  records: VehicleCardUsageRecord[],
): VehicleCardUsageRecord[] {
  return dedupeById(records).sort((a, b) => {
    const dateCmp = (b.usageDate || '').localeCompare(a.usageDate || '');
    if (dateCmp !== 0) return dateCmp;
    const msA = Number(a.createdAtMs ?? a.updatedAtMs ?? 0);
    const msB = Number(b.createdAtMs ?? b.updatedAtMs ?? 0);
    if (msB !== msA) return msB - msA;
    return (b.recordCode || b.id || '').localeCompare(a.recordCode || a.id || '');
  });
}

function mergeWithOverlays<T extends { id: string }>(
  serverMap: Map<string, { data: T; updatedAtMs: number; deleted: boolean }>,
  overlays: Map<string, OptimisticOverlay<T>>,
  sortFn: (list: T[]) => T[],
): T[] {
  const merged = new Map<string, T>();

  for (const [id, entry] of serverMap.entries()) {
    const ov = overlays.get(id);
    if (ov) {
      // Server caught up with or superseded our optimistic write
      if (entry.updatedAtMs >= ov.updatedAtMs) {
        overlays.delete(id);
        if (!entry.deleted) merged.set(id, entry.data);
      } else if (!ov.deleted && ov.data) {
        merged.set(id, ov.data);
      }
      continue;
    }
    if (!entry.deleted) merged.set(id, entry.data);
  }

  for (const [id, ov] of overlays.entries()) {
    if (serverMap.has(id)) continue;
    if (!ov.deleted && ov.data) merged.set(id, ov.data);
  }

  return sortFn(Array.from(merged.values()));
}

async function writeRecordToFirestore<T extends { id: string }>(
  sliceKey: FleetSliceKey,
  record: T,
  updatedAtMs: number,
  source: string,
): Promise<void> {
  if (!hasFirestoreConfig) return;
  const deviceId = getDeviceId();
  const docId = makeRecordDocId(sliceKey, record.id);
  const sanitized = stripUndefined({
    ...record,
    updatedAtMs,
  }) as Record<string, unknown>;
  const blobOps: BlobWriteOp[] = [];
  const dataPayload = extractLargeBlobs(
    sanitized,
    sliceKey,
    sanitizeId(record.id),
    updatedAtMs,
    deviceId,
    blobOps,
  ) as Record<string, unknown>;

  // Write any photo blobs FIRST so listeners never see dangling blob refs
  for (const op of blobOps) {
    try {
      await setDoc(
        doc(db, BLOBS_COLLECTION, op.docId),
        {
          ...op.payload,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      logFirestoreError(error, OperationType.WRITE, `${BLOBS_COLLECTION}/${op.docId}`);
      throw error;
    }
  }

  try {
    await setDoc(
      doc(db, RECORDS_COLLECTION, docId),
      {
        sliceKey,
        recordId: record.id.slice(0, 128),
        data: dataPayload,
        deleted: false,
        updatedAtMs,
        deviceId,
        source: source.slice(0, 128),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    // Meta hanya koordinasi: kegagalannya tidak menggagalkan record yang sudah tersimpan.
    try {
      await setDoc(
        doc(db, META_COLLECTION, 'workspace'),
        {
          updatedAt: serverTimestamp(),
          updatedAtMs,
          deviceId,
          lastSlice: sliceKey,
          lastSource: source.slice(0, 128),
        },
        { merge: true },
      );
    } catch { /* abaikan */ }
  } catch (error) {
    logFirestoreError(error, OperationType.WRITE, `${RECORDS_COLLECTION}/${docId}`);
    throw error;
  }
}

async function deleteRecordFromFirestore(
  sliceKey: FleetSliceKey,
  recordId: string,
  updatedAtMs: number,
  source: string,
): Promise<void> {
  if (!hasFirestoreConfig) return;
  const deviceId = getDeviceId();
  const docId = makeRecordDocId(sliceKey, recordId);
  try {
    await setDoc(
      doc(db, RECORDS_COLLECTION, docId),
      {
        sliceKey,
        recordId: recordId.slice(0, 128),
        deleted: true,
        updatedAtMs,
        deviceId,
        source: source.slice(0, 128),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    // Meta hanya koordinasi: kegagalannya tidak menggagalkan record yang sudah tersimpan.
    try {
      await setDoc(
        doc(db, META_COLLECTION, 'workspace'),
        {
          updatedAt: serverTimestamp(),
          updatedAtMs,
          deviceId,
          lastSlice: sliceKey,
          lastSource: source.slice(0, 128),
        },
        { merge: true },
      );
    } catch { /* abaikan */ }
  } catch (error) {
    logFirestoreError(error, OperationType.DELETE, `${RECORDS_COLLECTION}/${docId}`);
    throw error;
  }
}

function subscribeSlice<T extends { id: string }>(
  sliceKey: FleetSliceKey,
  overlays: Map<string, OptimisticOverlay<T>>,
  sortFn: (list: T[]) => T[],
  onRecords: (records: T[]) => void,
  onError?: (message: string) => void,
): Unsubscribe {
  if (!hasFirestoreConfig) {
    onRecords([]);
    return () => {};
  }

  let active = true;
  let version = 0;

  const q = query(
    collection(db, RECORDS_COLLECTION),
    where('sliceKey', '==', sliceKey),
    limit(MAX_SLICE_DOCS),
  );

  const unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      const myVersion = ++version;
      void (async () => {
        const serverMap = new Map<string, { data: T; updatedAtMs: number; deleted: boolean }>();
        await Promise.all(
          snapshot.docs.map(async (snapDoc) => {
            const raw = snapDoc.data() as Record<string, unknown>;
            const recId = String(raw.recordId || '');
            if (!recId) return;
            const deleted = raw.deleted === true;
            const updatedAtMs = Number(raw.updatedAtMs) || 0;
            if (deleted) {
              serverMap.set(recId, {
                data: { id: recId } as T,
                updatedAtMs,
                deleted: true,
              });
              return;
            }
            const hydrated = (await hydrateLargeBlobs(raw.data)) as Record<string, unknown> | undefined;
            if (!hydrated || typeof hydrated !== 'object') return;
            if (isPreClearRecord(sliceKey, hydrated, updatedAtMs)) return;
            const normalized = {
              ...hydrated,
              id: recId,
              updatedAtMs: Number(hydrated.updatedAtMs ?? updatedAtMs) || updatedAtMs,
            } as unknown as T;
            serverMap.set(recId, {
              data: normalized,
              updatedAtMs,
              deleted: false,
            });
          }),
        );

        if (!active || myVersion !== version) return;
        // Snapshot remote kosong/lebih lama TIDAK boleh menimpa record lokal
        // yang belum sampai ke Firestore (write gagal/offline): gabungkan
        // record lokal yang tidak ada di server, kecuali tombstone.
        loadFleetPending();
        try {
          const localArr = ((loadLocalErpDb() as unknown as Record<string, unknown>)[sliceKey] as Array<Record<string, unknown>>) || [];
          for (const rec of localArr) {
            const id = String(rec?.id || '');
            if (!id) continue;
            if (isPreClearRecord(sliceKey, rec)) continue;
            const localMs = recordOwnTimestampMs(rec);
            const server = serverMap.get(id);
            if (server) {
              // Edit lokal lebih baru dari server (mis. offline lalu refresh):
              // versi lokal menang dan di-upload ulang, bukan ditimpa snapshot.
              if (!server.deleted && localMs > server.updatedAtMs && localMs > DATA_CLEAR_CUTOFF_MS) {
                serverMap.set(id, { data: rec as unknown as T, updatedAtMs: localMs, deleted: false });
                enqueueFleetPending({ sliceKey, recordId: id, deleted: false, data: rec, updatedAtMs: localMs, attempts: 0 });
              }
              continue;
            }
            if (fleetPending.get(fleetOpKey(sliceKey, id))?.deleted) continue;
            serverMap.set(id, { data: rec as unknown as T, updatedAtMs: localMs, deleted: false });
            // Record lokal yang belum ada di server di-upload ulang (retry
            // offline wash/RFID), bukan hanya ditampilkan.
            if (localMs > DATA_CLEAR_CUTOFF_MS) {
              enqueueFleetPending({ sliceKey, recordId: id, deleted: false, data: rec, updatedAtMs: localMs, attempts: 0 });
            }
          }
        } catch {}
        const merged = mergeWithOverlays(serverMap, overlays, sortFn);
        // Mirror silently to local cache for global Dashboard KPI summaries (no echo write)
        applyRemoteDbPatch((draft) => {
          (draft as unknown as Record<string, unknown>)[sliceKey] = merged;
          return true;
        }, 'firestore-remote');
        onRecords(merged);
      })();
    },
    (error) => {
      if (isOfflineOrTransientFirestoreError(error)) return;
      logFirestoreError(error, OperationType.LIST, RECORDS_COLLECTION);
      onError?.(`Gagal menyinkronkan data ${sliceKey} dari Firestore.`);
    },
  );

  return () => {
    active = false;
    unsubscribe();
  };
}

// ============================================================================
// Vehicle Wash (Monitoring Pembersihan Kendaraan) — Firestore Single Source
// ============================================================================

export function subscribeVehicleWashRecords(
  onRecords: (records: VehicleWashScheduleRecord[]) => void,
  onError?: (message: string) => void,
): Unsubscribe {
  return subscribeSlice<VehicleWashScheduleRecord>(
    'vehicleWash',
    washOverlays,
    sortVehicleWashRecords,
    onRecords,
    onError,
  );
}

export function registerOptimisticVehicleWash(
  record: VehicleWashScheduleRecord,
  updatedAtMs: number = Date.now(),
): VehicleWashScheduleRecord {
  const stamped: VehicleWashScheduleRecord = {
    ...record,
    createdAtMs: record.createdAtMs ?? updatedAtMs,
    updatedAtMs,
  };
  washOverlays.set(record.id, { deleted: false, data: stamped, updatedAtMs });
  return stamped;
}

export function registerOptimisticVehicleWashDelete(
  id: string,
  updatedAtMs: number = Date.now(),
): void {
  washOverlays.set(id, { deleted: true, updatedAtMs });
}

export async function saveVehicleWashRecord(
  record: VehicleWashScheduleRecord,
  source = 'vehicle-wash',
): Promise<VehicleWashScheduleRecord> {
  const updatedAtMs = record.updatedAtMs ?? Date.now();
  const stamped = registerOptimisticVehicleWash(record, updatedAtMs);
  // Mirror optimistically into local cache so dashboard/notifications reflect instantly
  applyRemoteDbPatch((draft) => {
    const idx = draft.vehicleWash.findIndex((w) => w.id === stamped.id);
    if (idx >= 0) {
      draft.vehicleWash[idx] = stamped;
    } else {
      draft.vehicleWash.unshift(stamped);
    }
    return true;
  }, 'firestore-optimistic');

  enqueueFleetPending({ sliceKey: 'vehicleWash', recordId: stamped.id, deleted: false, data: stamped as unknown as Record<string, unknown>, updatedAtMs, attempts: 0 });
  try {
    await writeRecordToFirestore('vehicleWash', stamped, updatedAtMs, source);
    const key = fleetOpKey('vehicleWash', stamped.id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
    return stamped;
  } catch (error) {
    // Offline maupun permanen: op dipertahankan di antrean persisten untuk
    // retry; overlay tidak dihapus agar data tidak hilang dari tampilan.
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      emitFleetSyncError(`Gagal sinkron vehicleWash/${stamped.id}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
    return stamped;
  }
}

export async function deleteVehicleWashRecord(
  id: string,
  source = 'vehicle-wash-delete',
): Promise<void> {
  const updatedAtMs = Date.now();
  registerOptimisticVehicleWashDelete(id, updatedAtMs);
  applyRemoteDbPatch((draft) => {
    const prevLen = draft.vehicleWash.length;
    draft.vehicleWash = draft.vehicleWash.filter((w) => w.id !== id);
    return draft.vehicleWash.length !== prevLen;
  }, 'firestore-optimistic');

  enqueueFleetPending({ sliceKey: 'vehicleWash', recordId: id, deleted: true, updatedAtMs, attempts: 0 });
  try {
    await deleteRecordFromFirestore('vehicleWash', id, updatedAtMs, source);
    const key = fleetOpKey('vehicleWash', id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
  } catch (error) {
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      emitFleetSyncError(`Gagal hapus vehicleWash/${id}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }
}

// ============================================================================
// Vehicle Card Usage (RFID & Elektronik) — Firestore Single Source
// ============================================================================

export function subscribeVehicleCardUsageRecords(
  onRecords: (records: VehicleCardUsageRecord[]) => void,
  onError?: (message: string) => void,
): Unsubscribe {
  return subscribeSlice<VehicleCardUsageRecord>(
    'vehicleCardUsage',
    cardOverlays,
    sortVehicleCardUsageRecords,
    onRecords,
    onError,
  );
}

export function registerOptimisticVehicleCardUsage(
  record: VehicleCardUsageRecord,
  updatedAtMs: number = Date.now(),
): VehicleCardUsageRecord {
  const stamped: VehicleCardUsageRecord = {
    ...record,
    createdAtMs: record.createdAtMs ?? updatedAtMs,
    updatedAtMs,
  };
  cardOverlays.set(record.id, { deleted: false, data: stamped, updatedAtMs });
  return stamped;
}

export function registerOptimisticVehicleCardUsageDelete(
  id: string,
  updatedAtMs: number = Date.now(),
): void {
  cardOverlays.set(id, { deleted: true, updatedAtMs });
}

export async function saveVehicleCardUsageRecord(
  record: VehicleCardUsageRecord,
  source = 'vehicle-card-usage',
): Promise<VehicleCardUsageRecord> {
  const updatedAtMs = record.updatedAtMs ?? Date.now();
  const stamped = registerOptimisticVehicleCardUsage(record, updatedAtMs);
  applyRemoteDbPatch((draft) => {
    const idx = draft.vehicleCardUsage.findIndex((r) => r.id === stamped.id);
    if (idx >= 0) {
      draft.vehicleCardUsage[idx] = stamped;
    } else {
      draft.vehicleCardUsage.unshift(stamped);
    }
    return true;
  }, 'firestore-optimistic');

  enqueueFleetPending({ sliceKey: 'vehicleCardUsage', recordId: stamped.id, deleted: false, data: stamped as unknown as Record<string, unknown>, updatedAtMs, attempts: 0 });
  try {
    await writeRecordToFirestore('vehicleCardUsage', stamped, updatedAtMs, source);
    const key = fleetOpKey('vehicleCardUsage', stamped.id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
    return stamped;
  } catch (error) {
    // Offline maupun permanen: op dipertahankan di antrean persisten untuk
    // retry; overlay tidak dihapus agar data tidak hilang dari tampilan.
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      emitFleetSyncError(`Gagal sinkron vehicleCardUsage/${stamped.id}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
    return stamped;
  }
}

export async function deleteVehicleCardUsageRecord(
  id: string,
  source = 'vehicle-card-usage-delete',
): Promise<void> {
  const updatedAtMs = Date.now();
  registerOptimisticVehicleCardUsageDelete(id, updatedAtMs);
  applyRemoteDbPatch((draft) => {
    const prevLen = draft.vehicleCardUsage.length;
    draft.vehicleCardUsage = draft.vehicleCardUsage.filter((r) => r.id !== id);
    return draft.vehicleCardUsage.length !== prevLen;
  }, 'firestore-optimistic');

  enqueueFleetPending({ sliceKey: 'vehicleCardUsage', recordId: id, deleted: true, updatedAtMs, attempts: 0 });
  try {
    await deleteRecordFromFirestore('vehicleCardUsage', id, updatedAtMs, source);
    const key = fleetOpKey('vehicleCardUsage', id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
  } catch (error) {
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      emitFleetSyncError(`Gagal hapus vehicleCardUsage/${id}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }
}
