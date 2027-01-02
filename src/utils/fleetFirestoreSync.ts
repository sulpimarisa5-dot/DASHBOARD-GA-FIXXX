import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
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
  listenerRetryDelayMs,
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
// Snapshot server awal ketiga query fleet (jendela terbaru, live,
// tombstone) sudah diterapkan untuk slice ini. Sebelum itu flush/save
// fleet ditahan: basis server (knownFleetServer/baseHash) belum dikenal
// sehingga op pending/lokal bisa menimpa versi cloud yang lebih baru.
// Sekali applied tetap applied untuk sesi ini walau panel di-unmount.
const fleetInitialApplied = new Map<FleetSliceKey, boolean>();
export function isFleetInitialApplied(sliceKey: FleetSliceKey): boolean {
  if (!hasFirestoreConfig) return true;
  return fleetInitialApplied.get(sliceKey) === true;
}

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
    if ((op.nextRetryAtMs??0)>=Number.MAX_SAFE_INTEGER) op.nextRetryAtMs=Date.now()+60_000;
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
      // Gerbang snapshot awal fleet: op slice yang ketiga query-nya
      // belum applied ditahan (tetap persisten + terlihat pending),
      // bukan di-flush membabi buta menimpa cloud. Flush dijadwalkan
      // ulang begitu snapshot awal slice itu applied.
      if (!isFleetInitialApplied(op.sliceKey)) continue;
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
          current.nextRetryAtMs = Date.now() + Math.min(300_000, 3_000 * 2 ** Math.min(current.attempts, 7));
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
      (op) => isFleetInitialApplied(op.sliceKey)
        && (op.nextRetryAtMs ?? 0) < Number.MAX_SAFE_INTEGER,
    );
    if (retryable) {
      const nextDue = Math.min(...Array.from(fleetPending.values())
        .filter((op) => isFleetInitialApplied(op.sliceKey))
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
/** Ref blob yang gagal dihidrasi (foto/TTD belum termuat dari cloud). */
export function containsBrokenBlobRef(value: unknown, depth = 0): boolean {
  if (depth > 12) return false;
  if (typeof value === 'string') return value.startsWith(BLOB_REF_PREFIX);
  if (Array.isArray(value)) return value.some((v) => containsBrokenBlobRef(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((v) => containsBrokenBlobRef(v, depth + 1));
  }
  return false;
}

let fleetHeadlessStarted = false;
/**
 * Mulai sinkron wash/RFID sejak app dibuka: pasang listener headless
 * kedua slice (membuka gerbang snapshot awal) lalu flush antrean
 * persisten, tanpa menunggu modul kendaraan dibuka. Idempoten;
 * dipanggil App saat mount. Flush tetap menunggu snapshot awal slice
 * agar tidak menimpa cloud yang belum dikenal.
 */
export function startFleetPendingSync(): void {
  loadFleetPending();
  registerFleetStatusProvider();
  if (!fleetHeadlessStarted) {
    fleetHeadlessStarted = true;
    ensureFleetSubscription('vehicleWash');
    ensureFleetSubscription('vehicleCardUsage');
    setInterval(() => { void flushFleetPending(); }, 60_000);
  }
  scheduleFleetRetry(400);
  void flushFleetPending();
}
/** Flush antrean wash/RFID sekarang (mis. saat app dibuka/online). */
export async function flushFleetPendingQueue(): Promise<void> {
  loadFleetPending();
  await flushFleetPending();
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
  threshold = BLOB_CHUNK_CHARS,
): unknown {
  if (typeof value === 'string' && value.length > threshold && (value.startsWith('data:') || value.length > BLOB_CHUNK_CHARS)) {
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
      extractLargeBlobs(item, sliceKey, `${ownerHint}_${i}`, updatedAtMs, deviceId, blobOps, threshold),
    );
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = extractLargeBlobs(v, sliceKey, `${ownerHint}_${k}`, updatedAtMs, deviceId, blobOps, threshold);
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

/** Keadaan snapshot server awal satu query fleet. */
export interface FleetQueryInitialState {
  applied: boolean;
  truncated: boolean;
  error: boolean;
}
/** Ketiga query fleet sudah menerapkan snapshot server awalnya. */
export function fleetInitialQueriesApplied(
  states: ReadonlyMap<string, FleetQueryInitialState>,
  kinds: readonly string[],
): boolean {
  return kinds.every((kind) => states.get(kind)?.applied === true);
}
/**
 * Ketiga query applied dan jendelanya utuh (tidak terpotong, tidak
 * error): hanya maka record lokal yang absen terbukti tidak ada di
 * cloud dan boleh di-upload ulang. Bila jendela terpotong, record
 * lokal di luar jendela tetap dipertahankan di tampilan/DB lokal,
 * tetapi tidak di-upload ulang membabi buta (bisa jadi sudah dihapus
 * atau diubah device lain di luar jendela tombstone/live).
 */
export function fleetWindowComplete(
  states: ReadonlyMap<string, FleetQueryInitialState>,
  kinds: readonly string[],
): boolean {
  return kinds.every((kind) => {
    const st = states.get(kind);
    return Boolean(st?.applied && !st.truncated && !st.error);
  });
}

export interface FleetLocalMergeOptions {
  /** Jendela fleet terbukti utuh: record lokal absen boleh di-upload ulang. */
  allowAbsentReupload: boolean;
  isPreClear: (record: Record<string, unknown>) => boolean;
  isStrippedEmpty: (recordId: string, record: Record<string, unknown>) => boolean;
  isPendingDeleted: (recordId: string) => boolean;
  /** Record lokal berisi ref foto rusak: jangan timpa versi server baik. */
  isBrokenRef?: (record: Record<string, unknown>) => boolean;
  isKnownDeleted: (recordId: string) => boolean;
  cutoffMs: number;
}
/**
 * Gabungkan record lokal ke peta server fleet tanpa pernah membuang
 * record lokal yang tidak ada di jendela snapshot (refresh tidak
 * mengosongkan data lokal). Mengembalikan record yang harus di-upload
 * ulang: edit lokal yang lebih baru dari versi server yang dikenal,
 * dan — hanya bila jendela utuh — record lokal yang absen dari cloud.
 */
export function mergeLocalFleetRecords<T extends { id: string }>(
  serverMap: Map<string, { data: T; updatedAtMs: number; deleted: boolean }>,
  localRecords: Array<Record<string, unknown>>,
  options: FleetLocalMergeOptions,
): Array<{ record: Record<string, unknown>; localMs: number }> {
  const reuploads: Array<{ record: Record<string, unknown>; localMs: number }> = [];
  for (const rec of localRecords) {
    const id = String(rec?.id || '');
    if (!id) continue;
    if (options.isPreClear(rec)) continue;
    const localMs = clampFutureMs(recordOwnTimestampMs(rec));
    const server = serverMap.get(id);
    if (server) {
      // Versi slim lokal (kuota) tidak menimpa versi lengkap server
      // dan tidak di-upload ulang sebagai foto/TTD kosong.
      if (options.isStrippedEmpty(id, rec)) continue;
      // Ref foto rusak lokal tidak menimpa versi server yang baik;
      // versi server tetap tampil dan hidrasi di-retry dari snapshot.
      if (!server.deleted && options.isBrokenRef?.(rec)) continue;
      // Edit lokal lebih baru dari server (mis. offline lalu refresh):
      // versi lokal menang dan di-upload ulang, bukan ditimpa snapshot.
      if (!server.deleted && localMs > server.updatedAtMs && localMs > options.cutoffMs) {
        serverMap.set(id, { data: rec as unknown as T, updatedAtMs: localMs, deleted: false });
        reuploads.push({ record: rec, localMs });
      }
      continue;
    }
    if (options.isPendingDeleted(id)) continue;
    if (options.isKnownDeleted(id)) continue;
    // Di luar jendela snapshot / belum ada di server: pertahankan lokal.
    serverMap.set(id, { data: rec as unknown as T, updatedAtMs: localMs, deleted: false });
    if (options.allowAbsentReupload
      && localMs > options.cutoffMs
      && !options.isStrippedEmpty(id, rec)) {
      reuploads.push({ record: rec, localMs });
    }
  }
  return reuploads;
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
  if (containsBrokenBlobRef(record)) {
    // Foto gagal muat tidak boleh ditulis/ditandai tersinkron sebagai
    // ref rusak: coba hidrasi (repair); bila blob belum tersedia,
    // gagal transient agar op tetap di antrean untuk retry.
    const repaired = await hydrateLargeBlobs(record);
    if (containsBrokenBlobRef(repaired)) {
      throw new Error('Foto/TTD belum berhasil dimuat dari cloud (unavailable); record ditahan di antrean untuk retry dan tidak ditandai tersinkron.');
    }
    record = repaired as T;
  }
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
  let dataPayload: Record<string, unknown> = {};
  for (const threshold of [BLOB_CHUNK_CHARS,20_000,6_000,1_500]) {
    const trial: BlobWriteOp[]=[];
    dataPayload = extractLargeBlobs(sanitized,sliceKey,sanitizeId(record.id),updatedAtMs,deviceId,trial,threshold) as Record<string,unknown>;
    if (JSON.stringify(dataPayload).length<=850_000 || threshold===1_500) { blobOps.push(...trial); break; }
  }
  if (JSON.stringify(dataPayload).includes(`${BLOB_REF_PREFIX}oversized:`)) {
    throw new Error('Lampiran terlalu besar untuk disinkronkan; record ditahan dan tidak dikirim rusak. Perkecil foto lalu simpan ulang.');
  }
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
    await runTransaction(db, async (tx) => {
      const ref=doc(db, RECORDS_COLLECTION, docId); const snap=await tx.get(ref);
      if (snap.exists()) {
        const remote=snap.data() as Record<string,unknown>;
        const remoteHash=remote.deleted===true?'deleted':canonicalHash(remote.data??null);
        if (baseHash && remoteHash!==baseHash && remoteHash!==canonicalHash(dataPayload)) throw new Error('Data sudah diperbarui dari perangkat lain; muat ulang sebelum menyimpan.');
        if (!baseHash && serverDocMs(remote)>updatedAtMs && remoteHash!==canonicalHash(dataPayload)) throw new Error('Data sudah diperbarui dari perangkat lain; muat ulang sebelum menyimpan.');
      } else if (baseHash && baseHash!=='deleted') throw new Error('Data sudah dihapus dari perangkat lain; muat ulang sebelum menyimpan.');
      tx.set(ref,{sliceKey,recordId:record.id.slice(0,128),data:dataPayload,deleted:false,updatedAtMs,deviceId,source:source.slice(0,128),updatedAt:serverTimestamp()},{merge:true});
    });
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
    await runTransaction(db, async (tx) => {
      const ref=doc(db, RECORDS_COLLECTION, docId); const snap=await tx.get(ref);
      if (snap.exists() && baseHash) {
        const remote=snap.data() as Record<string,unknown>;
        const remoteHash=remote.deleted===true?'deleted':canonicalHash(remote.data??null);
        if (remoteHash!==baseHash && remoteHash!=='deleted') throw new Error('Data sudah diperbarui dari perangkat lain; muat ulang sebelum menghapus.');
      }
      tx.set(ref,{sliceKey,recordId:recordId.slice(0,128),deleted:true,updatedAtMs,deviceId,source:source.slice(0,128),updatedAt:serverTimestamp()},{merge:true});
    });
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
  // Tiga query: jendela terbaru (orderBy), live saja, tombstone saja.
  // Tombstone tidak menghabiskan jendela live, dan record terbaru tidak
  // terpotong urutan docId. Replace slice lokal + reconcile record
  // lokal absen HANYA setelah snapshot server awal KETIGA query selesai
  // diterapkan: snapshot query pertama yang tiba (mis. tombstone kosong
  // atau live parsial) tidak boleh mengganti isi lokal (refresh -> 0)
  // dan ketiadaan record di satu query belum membuktikan apa-apa
  // sebelum dua query lain tiba.
  type FleetQueryKind = 'window' | 'live' | 'tombstone';
  const QUERY_KINDS: FleetQueryKind[] = ['window', 'live', 'tombstone'];
  const queryStates = new Map<FleetQueryKind, FleetQueryInitialState>(
    QUERY_KINDS.map((kind) => [kind, { applied: false, truncated: false, error: false }]),
  );
  const sourceBase = (kind: FleetQueryKind): string =>
    kind === 'live' ? `fleet:${sliceKey}` : `fleet:${sliceKey}:${kind}`;
  for (const kind of QUERY_KINDS) fleetIncompleteSources.add(`${sourceBase(kind)}:loading`);
  registerFleetStatusProvider();
  // State server gabungan dari beberapa query; snapshot diproses
  // berurutan agar hidrasi blob query live yang lambat tidak kalah dari
  // query tombstone yang cepat lalu hasil merge-nya dibuang.
  const serverState = new Map<string, { data: T; updatedAtMs: number; deleted: boolean }>();

  // Record yang foto/TTD-nya gagal dihidrasi: tidak diterapkan sebagai
  // ref rusak, tidak ditandai tersinkron, di-retry sampai blob termuat.
  const brokenBlobIds = new Set<string>();
  const brokenBlobRetries = new Map<string, { attempts: number; timer: ReturnType<typeof setTimeout> | null }>();
  let snapshotChain: Promise<void> = Promise.resolve();
  const processSnapshot = (
    kind: FleetQueryKind,
    docs: Array<{ data: () => Record<string, unknown> }>,
    fromCache: boolean,
    size: number,
    maxDocs: number,
  ): void => {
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
          if (containsBrokenBlobRef(hydrated)) {
            // Jangan timpa versi lokal/server sebelumnya, jangan catat
            // knownFleetServer, jangan tandai tersinkron: pertahankan
            // data baik yang ada dan retry hidrasi berkala (repair).
            brokenBlobIds.add(recId);
            fleetIncompleteSources.add(`fleet:${sliceKey}:blob`);
            registerFleetStatusProvider();
            emitFleetSyncError(`Foto/TTD ${sliceKey}/${recId} belum berhasil dimuat dari cloud; data sebelumnya dipertahankan dan dimuat ulang otomatis.`);
            const retry = brokenBlobRetries.get(recId) ?? { attempts: 0, timer: null };
            if (!retry.timer) {
              retry.attempts += 1;
              const delay = Math.min(300_000, 3_000 * 2 ** Math.min(retry.attempts, 7));
              retry.timer = setTimeout(() => {
                retry.timer = null;
                if (active) processSnapshot(kind, [{ data: () => raw }], false, size, maxDocs);
              }, delay);
              brokenBlobRetries.set(recId, retry);
            }
            return;
          }
          if (brokenBlobIds.delete(recId) && brokenBlobIds.size === 0) {
            fleetIncompleteSources.delete(`fleet:${sliceKey}:blob`);
            registerFleetStatusProvider();
          }
          const doneRetry = brokenBlobRetries.get(recId);
          if (doneRetry?.timer) clearTimeout(doneRetry.timer);
          brokenBlobRetries.delete(recId);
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
      if (!fromCache) {
        // Applied dicatat setelah isi snapshot selesai diterapkan ke
        // serverState, bukan saat snapshot diterima. Snapshot cache
        // tidak pernah membuka gerbang.
        queryStates.set(kind, { applied: true, truncated: size >= maxDocs, error: false });
        fleetIncompleteSources.delete(`${sourceBase(kind)}:loading`);
        fleetIncompleteSources.delete(`${sourceBase(kind)}:error`);
        if (size >= maxDocs) fleetIncompleteSources.add(`${sourceBase(kind)}:truncated`);
        else fleetIncompleteSources.delete(`${sourceBase(kind)}:truncated`);
        registerFleetStatusProvider();
      }
      if (!fleetInitialQueriesApplied(queryStates, QUERY_KINDS)) return;
      if (!isFleetInitialApplied(sliceKey)) {
        fleetInitialApplied.set(sliceKey, true);
        // Op pending slice ini yang tertahan gerbang boleh jalan.
        void flushFleetPending();
      }
      const serverMap = new Map(serverState);
      // Snapshot remote kosong/parsial TIDAK boleh menimpa record lokal
      // yang belum sampai ke Firestore atau di luar jendela query:
      // record lokal absen dipertahankan. Re-upload record absen hanya
      // bila jendela ketiga query terbukti utuh; bila terpotong, record
      // dipertahankan tanpa di-upload ulang membabi buta.
      loadFleetPending();
      try {
        const localArr = ((loadLocalErpDb() as unknown as Record<string, unknown>)[sliceKey] as Array<Record<string, unknown>>) || [];
        const reuploads = mergeLocalFleetRecords(serverMap, localArr, {
          allowAbsentReupload: fleetWindowComplete(queryStates, QUERY_KINDS),
          isPreClear: (rec) => isPreClearRecord(sliceKey, rec),
          isStrippedEmpty: (id, rec) => isStrippedEmptyFleetRecord(sliceKey, id, rec),
          isPendingDeleted: (id) => fleetPending.get(fleetOpKey(sliceKey, id))?.deleted === true,
          isBrokenRef: (rec) => containsBrokenBlobRef(rec),
          isKnownDeleted: (id) => knownFleetServer.get(fleetOpKey(sliceKey, id))?.deleted === true,
          cutoffMs: DATA_CLEAR_CUTOFF_MS,
        });
        for (const { record, localMs } of reuploads) {
          enqueueFleetPending({
            sliceKey,
            recordId: String(record.id || ''),
            deleted: false,
            data: record,
            updatedAtMs: localMs,
            attempts: 0,
          });
        }
      } catch {}
      const merged = mergeWithOverlays(serverMap, overlays, sortFn);
      applyRemoteDbPatch((draft) => {
        (draft as unknown as Record<string, unknown>)[sliceKey] = merged;
        return true;
      }, 'firestore-remote');
      // Samakan baseline realtimeSync: merge fleet bukan edit lokal baru.
      // Record ber-ref foto rusak tidak ditandai tersinkron.
      noteExternallySyncedRecords(
        sliceKey,
        (merged as unknown as Array<Record<string, unknown>>).filter((r) => !containsBrokenBlobRef(r)),
        true,
      );
      onRecords(merged);
    };
    snapshotChain = snapshotChain.then(work, work);
  };

  // Listener terkelola: error onSnapshot mematikan listener di SDK
  // Firestore. Tanpa resubscribe, satu error izin/index/auth membuat
  // wash/RFID basi (atau tidak pernah applied) sampai reload manual.
  // Retry backoff terbatas, dan langsung dihidupkan lagi saat
  // online/visible/auth berubah.
  interface FleetListener {
    kind: FleetQueryKind;
    makeQuery: () => ReturnType<typeof query>;
    reportError: boolean;
    maxDocs: number;
    unsub: Unsubscribe | null;
    attempt: number;
    timer: ReturnType<typeof setTimeout> | null;
    generation: number;
  }
  const listeners: FleetListener[] = [];
  const attachListener = (entry: FleetListener): void => {
    if (!active) return;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    entry.generation += 1;
    const generation = entry.generation;
    entry.unsub = onSnapshot(
      entry.makeQuery(),
      (snapshot) => {
        if (!active || generation !== entry.generation) return;
        if (!snapshot.metadata.fromCache) entry.attempt = 0;
        // Hanya dokumen berubah: memproses seluruh snapshot (hidrasi +
        // hash + persist DB utuh) setiap perubahan membakar kuota/CPU HP.
        // Dokumen 'removed' diabaikan: penghapusan tiba lewat query
        // tombstone, record di luar jendela tidak dihapus lokal.
        processSnapshot(
          entry.kind,
          snapshot.docChanges()
            .filter((ch) => ch.type !== 'removed')
            .map((ch) => ch.doc) as unknown as Array<{ data: () => Record<string, unknown> }>,
          snapshot.metadata.fromCache,
          snapshot.size,
          entry.maxDocs,
        );
      },
      (error) => {
        if (!active || generation !== entry.generation) return;
        entry.unsub = null;
        const state = queryStates.get(entry.kind);
        if (state) queryStates.set(entry.kind, { ...state, error: true });
        if (!isOfflineOrTransientFirestoreError(error)) {
          logFirestoreError(error, OperationType.LIST, RECORDS_COLLECTION);
          fleetIncompleteSources.add(`${sourceBase(entry.kind)}:error`);
          registerFleetStatusProvider();
          if (entry.reportError) onError?.(`Gagal menyinkronkan data ${sliceKey} dari Firestore.`);
        }
        entry.attempt += 1;
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code) : '';
        entry.timer = setTimeout(() => {
          entry.timer = null;
          attachListener(entry);
        }, listenerRetryDelayMs(entry.attempt, code));
      },
    );
  };
  const subscribeQuery = (
    kind: FleetQueryKind,
    makeQuery: () => ReturnType<typeof query>,
    reportError: boolean,
    maxDocs: number,
  ): void => {
    const entry: FleetListener = {
      kind, makeQuery, reportError, maxDocs, unsub: null, attempt: 0, timer: null, generation: 0,
    };
    listeners.push(entry);
    attachListener(entry);
  };
  const reviveDeadListeners = (): void => {
    for (const entry of listeners) {
      if (!entry.unsub) {
        entry.attempt = 0;
        attachListener(entry);
      }
    }
  };
  const handleOnline = (): void => {
    reviveDeadListeners();
    void flushFleetPending();
  };
  const handleVisible = (): void => {
    if (document.visibilityState === 'visible') reviveDeadListeners();
  };
  let authUnsubscribe: Unsubscribe | null = null;
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisible);
    try {
      authUnsubscribe = onAuthStateChanged(auth, () => {
        reviveDeadListeners();
        void flushFleetPending();
      });
    } catch { /* auth tidak tersedia: listener tetap jalan tanpa auth */ }
  }
  // Terbaru dulu; bila composite index belum ada, query equality di bawah
  // tetap jalan sebagai fallback (error query orderBy tidak mengosongkan,
  // tetapi replace menunggu ketiganya applied; listener yang error
  // di-resubscribe sampai index/izin pulih).
  subscribeQuery('window', () => query(collection(db, RECORDS_COLLECTION), where('sliceKey', '==', sliceKey), orderBy('updatedAtMs', 'desc'), limit(MAX_SLICE_DOCS)), false, MAX_SLICE_DOCS);
  subscribeQuery('live', () => query(collection(db, RECORDS_COLLECTION), where('sliceKey', '==', sliceKey), where('deleted', '==', false), limit(MAX_SLICE_DOCS)), true, MAX_SLICE_DOCS);
  subscribeQuery('tombstone', () => query(collection(db, RECORDS_COLLECTION), where('sliceKey', '==', sliceKey), where('deleted', '==', true), limit(1000)), false, 1000);

  return () => {
    active = false;
    for (const retry of brokenBlobRetries.values()) {
      if (retry.timer) clearTimeout(retry.timer);
    }
    brokenBlobRetries.clear();
    fleetIncompleteSources.delete(`fleet:${sliceKey}:blob`);
    for (const entry of listeners) {
      entry.generation += 1;
      if (entry.timer) clearTimeout(entry.timer);
      try { entry.unsub?.(); } catch { /* abaikan */ }
      entry.unsub = null;
      fleetIncompleteSources.delete(`${sourceBase(entry.kind)}:loading`);
      fleetIncompleteSources.delete(`${sourceBase(entry.kind)}:error`);
      fleetIncompleteSources.delete(`${sourceBase(entry.kind)}:truncated`);
    }
    registerFleetStatusProvider();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisible);
    }
    if (authUnsubscribe) {
      try { authUnsubscribe(); } catch { /* abaikan */ }
      authUnsubscribe = null;
    }
  };
}


// ============================================================================
// Listener fleet bersama (headless sejak app dibuka + modul kendaraan)
// Satu underlying listener per slice untuk umur app: antrean flush dan
// snapshot awal jalan tanpa menunggu modul dibuka; modul yang dibuka
// belakangan langsung menerima records terakhir (replay), bukan
// menunggu perubahan berikutnya. Unsubscribe modul hanya melepas
// callback-nya, listener headless tetap hidup.
// ============================================================================
interface FleetSubscriber {
  onRecords: (records: never[]) => void;
  onError?: (message: string) => void;
}
const fleetSubscribers: Record<FleetSliceKey, Set<FleetSubscriber>> = {
  vehicleWash: new Set(),
  vehicleCardUsage: new Set(),
};
const fleetUnderlying = new Map<FleetSliceKey, Unsubscribe>();
const fleetLastRecords = new Map<FleetSliceKey, unknown[]>();

function ensureFleetSubscription(sliceKey: FleetSliceKey): void {
  if (fleetUnderlying.has(sliceKey) || typeof window === 'undefined') return;
  const broadcast = (records: unknown[]): void => {
    fleetLastRecords.set(sliceKey, records);
    for (const sub of Array.from(fleetSubscribers[sliceKey])) {
      try { sub.onRecords(records as never[]); } catch { /* abaikan */ }
    }
  };
  const broadcastError = (message: string): void => {
    for (const sub of Array.from(fleetSubscribers[sliceKey])) {
      try { sub.onError?.(message); } catch { /* abaikan */ }
    }
  };
  const unsub = sliceKey === 'vehicleWash'
    ? subscribeSlice<VehicleWashScheduleRecord>('vehicleWash', washOverlays, sortVehicleWashRecords, broadcast, broadcastError)
    : subscribeSlice<VehicleCardUsageRecord>('vehicleCardUsage', cardOverlays, sortVehicleCardUsageRecords, broadcast, broadcastError);
  fleetUnderlying.set(sliceKey, unsub);
}

function subscribeFleet<T extends { id: string }>(
  sliceKey: FleetSliceKey,
  onRecords: (records: T[]) => void,
  onError?: (message: string) => void,
): Unsubscribe {
  ensureFleetSubscription(sliceKey);
  const sub: FleetSubscriber = {
    onRecords: onRecords as (records: never[]) => void,
    onError,
  };
  fleetSubscribers[sliceKey].add(sub);
  const last = fleetLastRecords.get(sliceKey);
  if (last) {
    queueMicrotask(() => {
      if (fleetSubscribers[sliceKey].has(sub)) onRecords(last as T[]);
    });
  }
  return () => { fleetSubscribers[sliceKey].delete(sub); };
}

// ============================================================================
// Vehicle Wash (Monitoring Pembersihan Kendaraan) — Firestore Single Source
// ============================================================================

export function subscribeVehicleWashRecords(
  onRecords: (records: VehicleWashScheduleRecord[]) => void,
  onError?: (message: string) => void,
): Unsubscribe {
  return subscribeFleet<VehicleWashScheduleRecord>('vehicleWash', onRecords, onError);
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

  if (!containsBrokenBlobRef(stamped)) {
    noteExternallySyncedRecords('vehicleWash', [stamped as unknown as Record<string, unknown>]);
  }
  enqueueFleetPending({ sliceKey: 'vehicleWash', recordId: stamped.id, deleted: false, data: stamped as unknown as Record<string, unknown>, updatedAtMs, attempts: 0, baseHash });
  // Snapshot awal fleet belum applied: jangan tulis membabi buta
  // menimpa versi cloud yang belum dikenal; op persisten di atas
  // di-flush begitu ketiga query applied (overlay tetap tampil).
  if (!isFleetInitialApplied('vehicleWash')) return stamped;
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
  if (!isFleetInitialApplied('vehicleWash')) return;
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
  return subscribeFleet<VehicleCardUsageRecord>('vehicleCardUsage', onRecords, onError);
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

  if (!containsBrokenBlobRef(stamped)) {
    noteExternallySyncedRecords('vehicleCardUsage', [stamped as unknown as Record<string, unknown>]);
  }
  enqueueFleetPending({ sliceKey: 'vehicleCardUsage', recordId: stamped.id, deleted: false, data: stamped as unknown as Record<string, unknown>, updatedAtMs, attempts: 0, baseHash });
  // Snapshot awal fleet belum applied: jangan tulis membabi buta
  // menimpa versi cloud yang belum dikenal; op persisten di atas
  // di-flush begitu ketiga query applied (overlay tetap tampil).
  if (!isFleetInitialApplied('vehicleCardUsage')) return stamped;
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
  if (!isFleetInitialApplied('vehicleCardUsage')) return;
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
