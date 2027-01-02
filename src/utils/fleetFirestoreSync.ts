import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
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
  blobIdForContent,
  canonicalHash,
  clampFutureMs,
  DATA_CLEAR_CUTOFF_MS,
  hasUploadedBlob,
  hydrateLargeBlobs,
  isPreClearRecord,
  loadStrippedRecordKeys,
  markUploadedBlob,
  noteExternallyDeletedRecord,
  noteExternallySyncedRecords,
  nextSyncStampMs,
  recordOwnTimestampMs,
  registerExternalSyncStatusProvider,
  serverDocMs,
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
const MAX_FLEET_ATTEMPTS = 12;
const MAX_FLEET_PENDING = 500;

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
  /** Hash isi server saat edit berangkat; deteksi save basi berbasis isi. */
  baseHash?: string;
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
  for (const op of fleetPending.values()) {
    if (op.attempts >= MAX_FLEET_ATTEMPTS) op.permanent = true;
  }
  registerFleetStatusProvider();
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
  // Daftar persisten dibatasi: op terbaru dipertahankan, yang terpotong
  // tetap di memori dan ditampilkan sebagai pending/gagal, bukan hilang.
  const ops = Array.from(fleetPending.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const capped = ops.slice(0, MAX_FLEET_PENDING);
  fleetPersistError = ops.length > MAX_FLEET_PENDING;
  if (fleetPersistError) {
    fleetLastError = `Antrean wash/RFID sangat besar (${ops.length}); sebagian hanya di memori sampai koneksi pulih.`;
  }
  try {
    window.localStorage.setItem(FLEET_PENDING_KEY, JSON.stringify(capped));
    if (!fleetPersistError) registerFleetStatusProvider();
  } catch {
    // Kuota: buang data hanya dari op berfoto terbesar satu per satu,
    // bukan semua op; op tanpa data dipulihkan dari cache lokal saat flush.
    const slim = capped.map((op) => ({ ...op }));
    const bySize = [...slim].sort((a, b) => JSON.stringify(b.data ?? '').length - JSON.stringify(a.data ?? '').length);
    fleetPersistError = true;
    for (const op of bySize) {
      op.data = undefined;
      try {
        window.localStorage.setItem(FLEET_PENDING_KEY, JSON.stringify(slim));
        fleetPersistError = true;
        fleetLastError = 'Penyimpanan lokal penuh: sebagian antrean wash/RFID hanya di memori sampai koneksi pulih.';
        registerFleetStatusProvider();
        return;
      } catch { /* lanjut rampingkan op berikutnya */ }
    }
  }
}
let fleetLastError: string | null = null;
let fleetPersistError = false;
const fleetIncompleteSources = new Set<string>();
function fleetFailedCount(): number {
  return Array.from(fleetPending.values()).filter(
    (o) => o.permanent || o.attempts >= MAX_FLEET_ATTEMPTS || (o.nextRetryAtMs ?? 0) >= Number.MAX_SAFE_INTEGER,
  ).length;
}
function registerFleetStatusProvider(): void {
  registerExternalSyncStatusProvider(() => ({
    pendingCount: fleetPending.size,
    failedCount: fleetFailedCount(),
    lastError: fleetLastError,
    queuePersistError: fleetPersistError,
    incompleteSources: Array.from(fleetIncompleteSources),
  }));
}
function emitFleetSyncError(message: string | null): void {
  fleetLastError = message;
  // Status digabung realtimeSync agar badge tidak Live saat antrean
  // wash/RFID gagal/tertahan; provider terdaftar sejak antrean dimuat.
  registerFleetStatusProvider();
}
function scheduleFleetRetry(delayMs = 3_000): void {
  if (fleetRetryTimer || typeof window === 'undefined') return;
  fleetRetryTimer = setTimeout(() => {
    fleetRetryTimer = null;
    void flushFleetPending();
  }, delayMs);
}
const fleetInFlight = new Set<string>();
function isStrippedEmptyFleetRecord(sliceKey: string, recordId: string, data: Record<string, unknown> | undefined): boolean {
  if (!data) return false;
  if (!loadStrippedRecordKeys().has(`${sliceKey}:${recordId}`)) return false;
  // Versi slim hasil kuota (foto/TTD kosong) tidak boleh menimpa cloud;
  // versi lengkap di memori tetap boleh di-upload.
  return !JSON.stringify(data).includes('data:');
}
async function flushFleetPending(): Promise<void> {
  loadFleetPending();
  if (fleetFlushing || fleetPending.size === 0) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { scheduleFleetRetry(10_000); return; }
  fleetFlushing = true;
  try {
    for (const op of Array.from(fleetPending.values())) {
      if (op.attempts >= MAX_FLEET_ATTEMPTS) {
        // Retry otomatis berhenti, tetapi statusnya gagal terlihat,
        // bukan pending selamanya yang tampil seperti masih syncing.
        if (!op.permanent) { op.permanent = true; emitFleetSyncError(op.lastError ?? fleetLastError); }
        continue;
      }
      if (op.nextRetryAtMs && op.nextRetryAtMs > Date.now()) continue;
      if (fleetInFlight.has(fleetOpKey(op.sliceKey, op.recordId))) continue;
      if (!op.deleted && !op.data) {
        // Data terpotong kuota saat persist: pulihkan dari cache lokal.
        try {
          const localArr = ((loadLocalErpDb() as unknown as Record<string, unknown>)[op.sliceKey] as Array<Record<string, unknown>>) || [];
          const found = localArr.find((r) => String(r?.id || '') === op.recordId);
          if (found) op.data = found;
        } catch { /* abaikan */ }
      }
      if (!op.deleted && isStrippedEmptyFleetRecord(op.sliceKey, op.recordId, op.data)) {
        op.permanent = true;
        op.lastError = 'Foto/TTD record ini kosong karena penyimpanan lokal penuh; ditahan agar tidak menimpa cloud.';
        emitFleetSyncError(op.lastError);
        continue;
      }
      try {
        if (op.deleted) {
          await deleteRecordFromFirestore(op.sliceKey, op.recordId, op.updatedAtMs, 'fleet-retry', op.baseHash);
        } else if (op.data) {
          await writeRecordToFirestore(op.sliceKey, op.data as { id: string }, op.updatedAtMs, 'fleet-retry', op.baseHash);
        } else {
          op.permanent = true;
          op.lastError = 'Data antrean wash/RFID tidak ditemukan di perangkat ini; simpan ulang record tersebut.';
          emitFleetSyncError(op.lastError);
          continue;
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
          current.nextRetryAtMs = current.attempts >= MAX_FLEET_ATTEMPTS
            ? Number.MAX_SAFE_INTEGER
            : Date.now() + Math.min(300_000, 3_000 * 2 ** Math.min(current.attempts, 6));
        }
        if (isOfflineOrTransientFirestoreError(error)) break;
      }
    }
  } finally {
    fleetFlushing = false;
    persistFleetPending();
    emitFleetSyncError(fleetLastError);
    // Hanya jadwalkan retry bila masih ada op yang boleh dicoba lagi.
    const retryable = Array.from(fleetPending.values()).some(
      (op) => op.attempts < MAX_FLEET_ATTEMPTS && (op.nextRetryAtMs ?? 0) < Number.MAX_SAFE_INTEGER,
    );
    if (retryable) {
      const nextDue = Math.min(...Array.from(fleetPending.values())
        .filter((op) => op.attempts < MAX_FLEET_ATTEMPTS)
        .map((op) => Math.max(1_000, (op.nextRetryAtMs ?? Date.now()) - Date.now())));
      scheduleFleetRetry(Math.min(nextDue, 60_000));
    }
  }
}
function enqueueFleetPending(op: FleetPendingOp): void {
  loadFleetPending();
  const key = fleetOpKey(op.sliceKey, op.recordId);
  const existing = fleetPending.get(key);
  if (existing && existing.updatedAtMs >= op.updatedAtMs && existing.deleted === op.deleted && (existing.data || !op.data)) return;
  // Basis isi paling awal dipertahankan saat edit beruntun digabung.
  if (!op.baseHash) op.baseHash = existing?.baseHash ?? knownFleetServer.get(key)?.hash;
  fleetPending.set(key, op);
  persistFleetPending();
  emitFleetSyncError(fleetLastError);
  scheduleFleetRetry(400);
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    for (const op of fleetPending.values()) {
      if (!op.permanent) { op.attempts = 0; op.nextRetryAtMs = undefined; }
    }
    void flushFleetPending();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushFleetPending();
  });
}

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
      // ID dari isi saja: sama dengan realtimeSync, foto identik tidak
      // diduplikat dan foto yang sama tidak di-upload ulang tiap save.
      const blobId = blobIdForContent(value);
      if (hasUploadedBlob(blobId)) return `${BLOB_REF_PREFIX}${blobId}:${total}`;
      if (blobOps.some((op) => String(op.payload.blobId) === blobId)) {
        return `${BLOB_REF_PREFIX}${blobId}:${total}`;
      }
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
    const existingMs = clampFutureMs(Number(existing.updatedAtMs ?? existing.createdAtMs ?? 0));
    const nextMs = clampFutureMs(Number(record.updatedAtMs ?? record.createdAtMs ?? 0));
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
      // Jam device lain yang jauh di depan tidak menang selamanya.
      if (clampFutureMs(entry.updatedAtMs) >= clampFutureMs(ov.updatedAtMs)) {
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

const knownFleetServer = new Map<string, { updatedAtMs: number; hasRealization: boolean; deleted: boolean; hash?: string; versionMs?: number }>();
async function writeRecordToFirestore<T extends { id: string }>(
  sliceKey: FleetSliceKey,
  record: T,
  updatedAtMs: number,
  source: string,
  baseHash?: string,
): Promise<number> {
  if (!hasFirestoreConfig) return updatedAtMs;
  if (isStrippedEmptyFleetRecord(sliceKey, record.id, record as unknown as Record<string, unknown>)) {
    throw new Error('Foto/TTD record ini kosong karena penyimpanan lokal penuh; ditahan agar tidak menimpa cloud.');
  }
  // Save basi dinilai dari isi (baseHash), bukan jam: device berjam
  // tertinggal tetap bisa menyimpan edit yang berangkat dari isi terbaru,
  // dan device berjam maju tidak mengunci record selamanya.
  const known = knownFleetServer.get(fleetOpKey(sliceKey, record.id));
  const recObj = record as unknown as Record<string, unknown>;
  if (known?.deleted && baseHash && baseHash !== 'deleted') {
    throw new Error('Data sudah dihapus dari perangkat lain; muat ulang sebelum menyimpan.');
  }
  if (known?.hasRealization && sliceKey === 'vehicleWash' && !recObj.realization) {
    throw new Error('Realisasi sudah terisi dari perangkat lain; data basi tidak disimpan.');
  }
  // Stempel efektif monotonik di atas dokumen yang dikenal (ter-clamp),
  // agar urutan merge di device lain menilai edit ini sebagai terbaru.
  const effectiveMs = known ? nextSyncStampMs(Math.max(known.updatedAtMs, updatedAtMs)) : updatedAtMs;
  updatedAtMs = effectiveMs;
  fleetInFlight.add(fleetOpKey(sliceKey, record.id));
  try {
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
  if (baseHash && known?.hash && known.hash !== baseHash && known.hash !== canonicalHash(dataPayload)) {
    throw new Error('Data sudah diperbarui dari perangkat lain; muat ulang sebelum menyimpan.');
  }

  // Write any photo blobs FIRST so listeners never see dangling blob refs
  const writtenBlobIds = new Set<string>();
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
      writtenBlobIds.add(String(op.payload.blobId || ''));
    } catch (error) {
      logFirestoreError(error, OperationType.WRITE, `${BLOBS_COLLECTION}/${op.docId}`);
      throw error;
    }
  }
  for (const blobId of writtenBlobIds) markUploadedBlob(blobId);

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
    knownFleetServer.set(fleetOpKey(sliceKey, record.id), {
      updatedAtMs,
      hasRealization: Boolean((record as unknown as Record<string, unknown>).realization),
      deleted: false,
      hash: canonicalHash(dataPayload),
      versionMs: updatedAtMs,
    });
    return updatedAtMs;
  } catch (error) {
    logFirestoreError(error, OperationType.WRITE, `${RECORDS_COLLECTION}/${docId}`);
    throw error;
  }
  } finally {
    fleetInFlight.delete(fleetOpKey(sliceKey, record.id));
  }
}

async function deleteRecordFromFirestore(
  sliceKey: FleetSliceKey,
  recordId: string,
  updatedAtMs: number,
  source: string,
  baseHash?: string,
): Promise<number> {
  if (!hasFirestoreConfig) return updatedAtMs;
  const known = knownFleetServer.get(fleetOpKey(sliceKey, recordId));
  if (baseHash && known?.hash && !known.deleted && known.hash !== baseHash) {
    throw new Error('Data sudah diperbarui dari perangkat lain; muat ulang sebelum menghapus.');
  }
  // Tombstone harus lebih baru dari dokumen yang dikenal walau jam
  // device ini tertinggal, agar penghapusan menyebar ke device lain.
  updatedAtMs = known ? nextSyncStampMs(Math.max(known.updatedAtMs, updatedAtMs)) : updatedAtMs;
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
    knownFleetServer.set(fleetOpKey(sliceKey, recordId), {
      updatedAtMs, hasRealization: false, deleted: true, hash: 'deleted',
    });
    return updatedAtMs;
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
  // Snapshot tiga query diproses berurutan: hidrasi blob query live yang
  // lambat tidak boleh kalah dari query tombstone yang cepat lalu hasil
  // merge-nya dibuang (record hilang sampai snapshot berikutnya).
  // State server gabungan dari beberapa query: terbaru (orderBy), live
  // saja, dan tombstone saja. Tombstone tidak menghabiskan jendela live,
  // dan record terbaru tidak terpotong urutan docId.
  const serverState = new Map<string, { data: T; updatedAtMs: number; deleted: boolean }>();

  let snapshotChain: Promise<void> = Promise.resolve();
  const processSnapshot = (docs: Array<{ data: () => Record<string, unknown> }>): void => {
    const work = async (): Promise<void> => {
      await Promise.all(
        docs.map(async (snapDoc) => {
          const raw = snapDoc.data();
          const recId = String(raw.recordId || '');
          if (!recId) return;
          const deleted = raw.deleted === true;
          // Waktu server, bukan stempel klien: jam device lain yang maju
          // tidak menang selamanya, jam tertinggal tidak kalah urutan.
          const updatedAtMs = serverDocMs(raw);
          const prev = serverState.get(recId);
          if (prev && prev.updatedAtMs > updatedAtMs) return;
          if (deleted) {
            serverState.set(recId, { data: { id: recId } as T, updatedAtMs, deleted: true });
            knownFleetServer.set(fleetOpKey(sliceKey, recId), { updatedAtMs, hasRealization: false, deleted: true, hash: 'deleted' });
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
          const prev2 = serverState.get(recId);
          if (prev2 && prev2.updatedAtMs > updatedAtMs) return;
          serverState.set(recId, { data: normalized, updatedAtMs, deleted: false });
          knownFleetServer.set(fleetOpKey(sliceKey, recId), {
            updatedAtMs,
            hasRealization: Boolean((hydrated as Record<string, unknown>).realization),
            deleted: false,
            hash: canonicalHash(raw.data ?? null),
            versionMs: Number((raw.data as Record<string, unknown> | undefined)?.updatedAtMs) || 0,
          });
        }),
      );
      if (!active) return;
      const serverMap = new Map(serverState);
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
          const localMs = clampFutureMs(recordOwnTimestampMs(rec));
          const server = serverMap.get(id);
          if (server) {
            // Versi slim lokal (kuota) tidak menimpa versi lengkap server
            // dan tidak di-upload ulang sebagai foto/TTD kosong.
            if (isStrippedEmptyFleetRecord(sliceKey, id, rec)) continue;
            // Edit lokal lebih baru dari server (mis. offline lalu refresh):
            // versi lokal menang dan di-upload ulang, bukan ditimpa snapshot.
            if (!server.deleted && localMs > server.updatedAtMs && localMs > DATA_CLEAR_CUTOFF_MS) {
              serverMap.set(id, { data: rec as unknown as T, updatedAtMs: localMs, deleted: false });
              enqueueFleetPending({ sliceKey, recordId: id, deleted: false, data: rec, updatedAtMs: localMs, attempts: 0 });
            }
            continue;
          }
          if (fleetPending.get(fleetOpKey(sliceKey, id))?.deleted) continue;
          if (knownFleetServer.get(fleetOpKey(sliceKey, id))?.deleted) continue;
          serverMap.set(id, { data: rec as unknown as T, updatedAtMs: localMs, deleted: false });
          // Record lokal yang belum ada di server di-upload ulang (retry
          // offline wash/RFID), bukan hanya ditampilkan. Versi slim
          // stripped tidak di-upload sebagai kosong.
          if (localMs > DATA_CLEAR_CUTOFF_MS && !isStrippedEmptyFleetRecord(sliceKey, id, rec)) {
            enqueueFleetPending({ sliceKey, recordId: id, deleted: false, data: rec, updatedAtMs: localMs, attempts: 0 });
          }
        }
      } catch {}
      const merged = mergeWithOverlays(serverMap, overlays, sortFn);
      applyRemoteDbPatch((draft) => {
        (draft as unknown as Record<string, unknown>)[sliceKey] = merged;
        return true;
      }, 'firestore-remote');
      // Samakan baseline realtimeSync: merge fleet bukan edit lokal baru.
      noteExternallySyncedRecords(sliceKey, merged as unknown as Array<Record<string, unknown>>, true);
      onRecords(merged);
    };
    snapshotChain = snapshotChain.then(work, work);
  };

  const unsubs: Unsubscribe[] = [];
  const subscribeQuery = (q: ReturnType<typeof query>, reportError: boolean, maxDocs: number): void => {
    unsubs.push(onSnapshot(
      q,
      (snapshot) => {
        const source = `fleet:${sliceKey}${reportError ? '' : ':window'}`;
        if (!snapshot.metadata.fromCache) {
          if (snapshot.size >= maxDocs) fleetIncompleteSources.add(`${source}:truncated`);
          else fleetIncompleteSources.delete(`${source}:truncated`);
          fleetIncompleteSources.delete(`${source}:error`);
          registerFleetStatusProvider();
        }
        // Hanya dokumen berubah: memproses seluruh snapshot (hidrasi +
        // hash + persist DB utuh) setiap perubahan membakar kuota/CPU HP.
        // Dokumen 'removed' diabaikan: penghapusan tiba lewat query
        // tombstone, record di luar jendela tidak dihapus lokal.
        processSnapshot(snapshot.docChanges()
          .filter((ch) => ch.type !== 'removed')
          .map((ch) => ch.doc) as unknown as Array<{ data: () => Record<string, unknown> }>);
      },
      (error) => {
        if (isOfflineOrTransientFirestoreError(error)) return;
        logFirestoreError(error, OperationType.LIST, RECORDS_COLLECTION);
        fleetIncompleteSources.add(`fleet:${sliceKey}${reportError ? ':error' : ':window:truncated'}`);
        registerFleetStatusProvider();
        if (reportError) onError?.(`Gagal menyinkronkan data ${sliceKey} dari Firestore.`);
      },
    ));
  };
  // Terbaru dulu; bila composite index belum ada, query equality di bawah
  // tetap jalan sebagai fallback (error query orderBy tidak mengosongkan).
  subscribeQuery(query(collection(db, RECORDS_COLLECTION), where('sliceKey', '==', sliceKey), orderBy('updatedAtMs', 'desc'), limit(MAX_SLICE_DOCS)), false, MAX_SLICE_DOCS);
  subscribeQuery(query(collection(db, RECORDS_COLLECTION), where('sliceKey', '==', sliceKey), where('deleted', '==', false), limit(MAX_SLICE_DOCS)), true, MAX_SLICE_DOCS);
  subscribeQuery(query(collection(db, RECORDS_COLLECTION), where('sliceKey', '==', sliceKey), where('deleted', '==', true), limit(1000)), false, 1000);

  return () => {
    active = false;
    for (const unsub of unsubs) unsub();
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
  washOverlays.set(record.id, { deleted: false, data: stamped, updatedAtMs: clampFutureMs(updatedAtMs) });
  return stamped;
}

export function registerOptimisticVehicleWashDelete(
  id: string,
  updatedAtMs: number = Date.now(),
): void {
  washOverlays.set(id, { deleted: true, updatedAtMs: clampFutureMs(updatedAtMs) });
}

export async function saveVehicleWashRecord(
  record: VehicleWashScheduleRecord,
  source = 'vehicle-wash',
): Promise<VehicleWashScheduleRecord> {
  const known = knownFleetServer.get(fleetOpKey('vehicleWash', record.id));
  // Token versi form: save dari salinan lama (termasuk klik ganda setelah
  // save pertama berhasil) tidak menimpa versi server yang lebih baru.
  if (known && !known.deleted && known.versionMs && record.updatedAtMs !== undefined && record.updatedAtMs < known.versionMs) {
    throw new Error('Data sudah diperbarui dari perangkat lain; muat ulang sebelum menyimpan.');
  }
  const baseHash = known?.hash;
  // Stempel monotonik: jam tertinggal/maju tidak menentukan pemenang.
  const updatedAtMs = known
    ? nextSyncStampMs(Math.max(known.updatedAtMs, record.updatedAtMs ?? Date.now()))
    : (record.updatedAtMs ?? Date.now());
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

  noteExternallySyncedRecords('vehicleWash', [stamped as unknown as Record<string, unknown>]);
  enqueueFleetPending({ sliceKey: 'vehicleWash', recordId: stamped.id, deleted: false, data: stamped as unknown as Record<string, unknown>, updatedAtMs, attempts: 0, baseHash });
  try {
    await writeRecordToFirestore('vehicleWash', stamped, updatedAtMs, source, baseHash);
    const key = fleetOpKey('vehicleWash', stamped.id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
    return stamped;
  } catch (error) {
    // Offline maupun permanen: op dipertahankan di antrean persisten untuk
    // retry; overlay tidak dihapus agar data tidak hilang dari tampilan.
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      const pending = fleetPending.get(fleetOpKey('vehicleWash', stamped.id));
      if (pending) {
        pending.permanent = true;
        pending.attempts += 1;
        pending.lastError = error instanceof Error ? error.message : String(error);
        pending.nextRetryAtMs = Date.now() + 60_000;
        persistFleetPending();
      }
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
  const known = knownFleetServer.get(fleetOpKey('vehicleWash', id));
  const baseHash = known?.hash;
  const updatedAtMs = known ? nextSyncStampMs(Math.max(known.updatedAtMs, Date.now())) : Date.now();
  registerOptimisticVehicleWashDelete(id, updatedAtMs);
  applyRemoteDbPatch((draft) => {
    const prevLen = draft.vehicleWash.length;
    draft.vehicleWash = draft.vehicleWash.filter((w) => w.id !== id);
    return draft.vehicleWash.length !== prevLen;
  }, 'firestore-optimistic');

  noteExternallyDeletedRecord('vehicleWash', id);
  enqueueFleetPending({ sliceKey: 'vehicleWash', recordId: id, deleted: true, updatedAtMs, attempts: 0, baseHash });
  try {
    await deleteRecordFromFirestore('vehicleWash', id, updatedAtMs, source, baseHash);
    const key = fleetOpKey('vehicleWash', id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
  } catch (error) {
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      const pending = fleetPending.get(fleetOpKey('vehicleWash', id));
      if (pending) {
        pending.permanent = true;
        pending.attempts += 1;
        pending.lastError = error instanceof Error ? error.message : String(error);
        pending.nextRetryAtMs = Date.now() + 60_000;
        persistFleetPending();
      }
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
  cardOverlays.set(record.id, { deleted: false, data: stamped, updatedAtMs: clampFutureMs(updatedAtMs) });
  return stamped;
}

export function registerOptimisticVehicleCardUsageDelete(
  id: string,
  updatedAtMs: number = Date.now(),
): void {
  cardOverlays.set(id, { deleted: true, updatedAtMs: clampFutureMs(updatedAtMs) });
}

export async function saveVehicleCardUsageRecord(
  record: VehicleCardUsageRecord,
  source = 'vehicle-card-usage',
): Promise<VehicleCardUsageRecord> {
  const known = knownFleetServer.get(fleetOpKey('vehicleCardUsage', record.id));
  // Token versi form: save dari salinan lama (termasuk klik ganda setelah
  // save pertama berhasil) tidak menimpa versi server yang lebih baru.
  if (known && !known.deleted && known.versionMs && record.updatedAtMs !== undefined && record.updatedAtMs < known.versionMs) {
    throw new Error('Data sudah diperbarui dari perangkat lain; muat ulang sebelum menyimpan.');
  }
  const baseHash = known?.hash;
  // Stempel monotonik: jam tertinggal/maju tidak menentukan pemenang.
  const updatedAtMs = known
    ? nextSyncStampMs(Math.max(known.updatedAtMs, record.updatedAtMs ?? Date.now()))
    : (record.updatedAtMs ?? Date.now());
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

  noteExternallySyncedRecords('vehicleCardUsage', [stamped as unknown as Record<string, unknown>]);
  enqueueFleetPending({ sliceKey: 'vehicleCardUsage', recordId: stamped.id, deleted: false, data: stamped as unknown as Record<string, unknown>, updatedAtMs, attempts: 0, baseHash });
  try {
    await writeRecordToFirestore('vehicleCardUsage', stamped, updatedAtMs, source, baseHash);
    const key = fleetOpKey('vehicleCardUsage', stamped.id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
    return stamped;
  } catch (error) {
    // Offline maupun permanen: op dipertahankan di antrean persisten untuk
    // retry; overlay tidak dihapus agar data tidak hilang dari tampilan.
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      const pending = fleetPending.get(fleetOpKey('vehicleCardUsage', stamped.id));
      if (pending) {
        pending.permanent = true;
        pending.attempts += 1;
        pending.lastError = error instanceof Error ? error.message : String(error);
        pending.nextRetryAtMs = Date.now() + 60_000;
        persistFleetPending();
      }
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
  const known = knownFleetServer.get(fleetOpKey('vehicleCardUsage', id));
  const baseHash = known?.hash;
  const updatedAtMs = known ? nextSyncStampMs(Math.max(known.updatedAtMs, Date.now())) : Date.now();
  registerOptimisticVehicleCardUsageDelete(id, updatedAtMs);
  applyRemoteDbPatch((draft) => {
    const prevLen = draft.vehicleCardUsage.length;
    draft.vehicleCardUsage = draft.vehicleCardUsage.filter((r) => r.id !== id);
    return draft.vehicleCardUsage.length !== prevLen;
  }, 'firestore-optimistic');

  noteExternallyDeletedRecord('vehicleCardUsage', id);
  enqueueFleetPending({ sliceKey: 'vehicleCardUsage', recordId: id, deleted: true, updatedAtMs, attempts: 0, baseHash });
  try {
    await deleteRecordFromFirestore('vehicleCardUsage', id, updatedAtMs, source, baseHash);
    const key = fleetOpKey('vehicleCardUsage', id);
    const current = fleetPending.get(key);
    if (current && current.updatedAtMs <= updatedAtMs) { fleetPending.delete(key); persistFleetPending(); }
  } catch (error) {
    scheduleFleetRetry(3_000);
    if (!isOfflineOrTransientFirestoreError(error)) {
      const pending = fleetPending.get(fleetOpKey('vehicleCardUsage', id));
      if (pending) {
        pending.permanent = true;
        pending.attempts += 1;
        pending.lastError = error instanceof Error ? error.message : String(error);
        pending.nextRetryAtMs = Date.now() + 60_000;
        persistFleetPending();
      }
      emitFleetSyncError(`Gagal hapus vehicleCardUsage/${id}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }
}

// Antrean persisten harus terlihat di status sejak awal, bukan hanya
// setelah panel wash/RFID pertama kali dibuka.
if (typeof window !== 'undefined') {
  try { loadFleetPending(); } catch { /* abaikan */ }
}
