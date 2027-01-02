import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acknowledgeSyncFailures,
  clearSyncFailure,
  clearSyncIntent,
  containsUnresolvedBlobRef,
  enqueueOps,
  getSyncIntents,
  getSyncStatus,
  isFirstInCloudConflict,
  recordSyncFailure,
  recordSyncIntent,
  reconstructSyncIntents,
  shouldMarkBasisUnknown,
  strippedMarkerResolved,
  DATA_CLEAR_CUTOFF_MS,
  initialSnapshotsApplied,
  initialSnapshotsComplete,
  isPreClearRecord,
  listenerRetryDelayMs,
  mapWithConcurrency,
  wrapForFirestore,
  type SnapshotSourceState,
} from './realtimeSync';
import {
  fleetInitialQueriesApplied,
  fleetWindowComplete,
  mergeLocalFleetRecords,
  type FleetQueryInitialState,
} from './fleetFirestoreSync';

test('mapWithConcurrency membatasi konkurensi dan menjaga urutan hasil', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const items = Array.from({ length: 50 }, (_, i) => i);
  const results = await mapWithConcurrency(items, 6, async (item) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, (item % 5) + 1));
    inFlight -= 1;
    return item * 2;
  });
  assert.equal(maxInFlight <= 6, true);
  assert.deepEqual(results, items.map((i) => i * 2));
});

test('mapWithConcurrency daftar kosong dan konkurensi melebihi item', async () => {
  assert.deepEqual(await mapWithConcurrency([], 8, async (x: number) => x), []);
  assert.deepEqual(await mapWithConcurrency([1, 2], 99, async (x) => x + 1), [2, 3]);
});

test('listenerRetryDelayMs backoff terbatas, index lebih jarang', () => {
  assert.equal(listenerRetryDelayMs(1), 3_000);
  assert.equal(listenerRetryDelayMs(2), 6_000);
  assert.equal(listenerRetryDelayMs(3), 12_000);
  assert.equal(listenerRetryDelayMs(20), 60_000);
  assert.equal(listenerRetryDelayMs(20, 'failed-precondition'), 300_000);
  assert.equal(listenerRetryDelayMs(1, 'permission-denied'), 3_000);
});

test('containsUnresolvedBlobRef mendeteksi ref bersarang, oversized bukan', () => {
  assert.equal(containsUnresolvedBlobRef({ foto: '__mhkn_blob__:bl_abc:3' }), true);
  assert.equal(containsUnresolvedBlobRef([{ a: ['data:image/png;base64,xyz'] }]), false);
  assert.equal(containsUnresolvedBlobRef('__mhkn_blob__:oversized:999'), false);
  assert.equal(containsUnresolvedBlobRef(null), false);
  assert.equal(containsUnresolvedBlobRef({ a: { b: '__mhkn_blob__:bl_x:1' } }), true);
});

const CORE = ['slices', 'records-global', 'kv-global'];
const srcState = (patch: Partial<SnapshotSourceState>): SnapshotSourceState => ({
  received: false, applied: false, truncated: false, error: null, ...patch,
});

test('gerbang flush: received/error saja tidak membuka, applied ketiganya membuka', () => {
  const receivedOnly = new Map(CORE.map((src) => [src, srcState({ received: true })]));
  assert.equal(initialSnapshotsApplied(receivedOnly, CORE), false);
  const errored = new Map(CORE.map((src) => [src, srcState({ received: true, error: 'izin' })]));
  assert.equal(initialSnapshotsApplied(errored, CORE), false);
  const twoApplied = new Map(CORE.map((src) => [src, srcState({ received: true, applied: src !== 'kv-global' })]));
  assert.equal(initialSnapshotsApplied(twoApplied, CORE), false);
  const allApplied = new Map(CORE.map((src) => [src, srcState({ received: true, applied: true })]));
  assert.equal(initialSnapshotsApplied(allApplied, CORE), true);
});

test('reconcile absen hanya bila jendela applied + tidak terpotong + tidak error', () => {
  const complete = new Map(CORE.map((src) => [src, srcState({ received: true, applied: true })]));
  assert.equal(initialSnapshotsComplete(complete, CORE), true);
  const truncated = new Map(complete);
  truncated.set('records-global', srcState({ received: true, applied: true, truncated: true }));
  assert.equal(initialSnapshotsComplete(truncated, CORE), false);
  // Flush tetap boleh (op eksplisit terjaga baseHash), reconcile tidak.
  assert.equal(initialSnapshotsApplied(truncated, CORE), true);
  const errored = new Map(complete);
  errored.set('kv-global', srcState({ received: true, applied: true, error: 'gagal' }));
  assert.equal(initialSnapshotsComplete(errored, CORE), false);
  assert.equal(initialSnapshotsComplete(new Map(), CORE), false);
});

test('cutoff benefit/TTD tanpa stempel sendiri memakai incomingMs pasca-cutoff', () => {
  for (const sliceKey of ['benefitParkirForms', 'parkingCardSignatures']) {
    // Dokumen cloud ditulis setelah pengosongan: sah, tidak hilang refresh.
    assert.equal(isPreClearRecord(sliceKey, { id: 'x' }, DATA_CLEAR_CUTOFF_MS + 1), false);
    // Dokumen pra-pengosongan / salinan lokal tanpa bukti waktu: ditahan.
    assert.equal(isPreClearRecord(sliceKey, { id: 'x' }, DATA_CLEAR_CUTOFF_MS), true);
    assert.equal(isPreClearRecord(sliceKey, { id: 'x' }), true);
    // Stempel sendiri pasca-cutoff tetap sah, pra-cutoff tetap ditahan
    // walau dokumennya di-upload ulang setelah cutoff.
    assert.equal(isPreClearRecord(sliceKey, { id: 'x', updatedAtMs: DATA_CLEAR_CUTOFF_MS + 5 }), false);
    assert.equal(
      isPreClearRecord(sliceKey, { id: 'x', updatedAtMs: DATA_CLEAR_CUTOFF_MS - 5 }, DATA_CLEAR_CUTOFF_MS + 1000),
      true,
    );
  }
});

const KINDS = ['window', 'live', 'tombstone'];
const fleetState = (patch: Partial<FleetQueryInitialState>): FleetQueryInitialState => ({
  applied: false, truncated: false, error: false, ...patch,
});

test('fleet replace menunggu ketiga query applied, reupload absen menunggu jendela utuh', () => {
  const two = new Map(KINDS.map((k) => [k, fleetState({ applied: k !== 'tombstone' })]));
  assert.equal(fleetInitialQueriesApplied(two, KINDS), false);
  assert.equal(fleetWindowComplete(two, KINDS), false);
  const all = new Map(KINDS.map((k) => [k, fleetState({ applied: true })]));
  assert.equal(fleetInitialQueriesApplied(all, KINDS), true);
  assert.equal(fleetWindowComplete(all, KINDS), true);
  const truncated = new Map(all);
  truncated.set('tombstone', fleetState({ applied: true, truncated: true }));
  assert.equal(fleetInitialQueriesApplied(truncated, KINDS), true);
  assert.equal(fleetWindowComplete(truncated, KINDS), false);
  const errored = new Map(all);
  errored.set('window', fleetState({ applied: true, error: true }));
  assert.equal(fleetWindowComplete(errored, KINDS), false);
});

test('merge fleet mempertahankan record lokal di luar jendela tanpa reupload membabi buta', () => {
  const cutoffMs = DATA_CLEAR_CUTOFF_MS;
  const local = [
    { id: 'di-luar-jendela', updatedAtMs: cutoffMs + 10 },
    { id: 'sudah-dihapus', updatedAtMs: cutoffMs + 10 },
    { id: 'edit-lokal-baru', updatedAtMs: cutoffMs + 5000 },
    { id: 'pra-cutoff', updatedAtMs: cutoffMs - 10 },
  ];
  const makeServer = () => new Map([
    ['edit-lokal-baru', { data: { id: 'edit-lokal-baru' }, updatedAtMs: cutoffMs + 100, deleted: false }],
    ['dari-server', { data: { id: 'dari-server' }, updatedAtMs: cutoffMs + 100, deleted: false }],
  ]);
  const options = {
    isPreClear: (rec: Record<string, unknown>) => Number(rec.updatedAtMs) <= cutoffMs,
    isStrippedEmpty: () => false,
    isPendingDeleted: () => false,
    isKnownDeleted: (id: string) => id === 'sudah-dihapus',
    cutoffMs,
  };
  // Jendela terpotong: record absen dipertahankan, hanya edit lokal
  // yang lebih baru dari versi server dikenal yang di-upload ulang.
  const serverTruncated = makeServer();
  const reTruncated = mergeLocalFleetRecords(serverTruncated, local, { ...options, allowAbsentReupload: false });
  assert.equal(serverTruncated.has('di-luar-jendela'), true);
  assert.equal(serverTruncated.has('dari-server'), true);
  assert.equal(serverTruncated.has('sudah-dihapus'), false);
  assert.equal(serverTruncated.has('pra-cutoff'), false);
  assert.deepEqual(reTruncated.map((r) => r.record.id), ['edit-lokal-baru']);
  // Jendela utuh: record lokal absen terbukti belum ada di cloud.
  const serverComplete = makeServer();
  const reComplete = mergeLocalFleetRecords(serverComplete, local, { ...options, allowAbsentReupload: true });
  assert.deepEqual(
    reComplete.map((r) => r.record.id).sort(),
    ['di-luar-jendela', 'edit-lokal-baru'],
  );
});

test('banyak foto sedang diekstrak agar dokumen di bawah batas',()=>{
 const ops:any[]=[]; const rec={id:'x',photos:Array.from({length:30},(_,i)=>`data:image/jpeg;base64,${String(i).padStart(2,'0')}${'a'.repeat(40000)}`)};
 const wrapped=wrapForFirestore(rec,'vehicleWash','x',1,ops) as any;
 assert.ok(JSON.stringify(wrapped).length<=850000); assert.ok(ops.length>=30);
});

test('basis kosong sebelum snapshot lengkap kalah dari yang dulu masuk cloud', () => {
  assert.equal(shouldMarkBasisUnknown({ snapshotComplete: false, cloudKnown: false }), true);
  assert.equal(shouldMarkBasisUnknown({ snapshotComplete: false, cloudKnown: true }), false);
  assert.equal(shouldMarkBasisUnknown({ snapshotComplete: true, cloudKnown: false }), false);
  // Record baru lokal (baseHash kosong) bertabrakan record cloud yang
  // belum terlihat: cloud menang walau stempel edit lokal lebih baru.
  assert.equal(isFirstInCloudConflict({
    basisUnknown: true, baseHash: '', remoteExists: true,
    remoteHash: 'cloud', payloadHash: 'edit-lokal',
  }), true);
  // Basis kosong slice (hash kosong) vs master cloud terisi: cloud menang.
  assert.equal(isFirstInCloudConflict({
    basisUnknown: true, baseHash: 'hash-kosong', remoteExists: true,
    remoteHash: 'hash-terisi', payloadHash: 'hash-edit',
  }), true);
  // Isi sama / cloud belum ada / basis memang isi cloud: bukan konflik.
  assert.equal(isFirstInCloudConflict({
    basisUnknown: true, baseHash: '', remoteExists: true,
    remoteHash: 'sama', payloadHash: 'sama',
  }), false);
  assert.equal(isFirstInCloudConflict({
    basisUnknown: true, baseHash: '', remoteExists: false,
    remoteHash: '', payloadHash: 'edit-lokal',
  }), false);
  assert.equal(isFirstInCloudConflict({
    basisUnknown: true, baseHash: 'hash-cloud', remoteExists: true,
    remoteHash: 'hash-cloud', payloadHash: 'hash-edit',
  }), false);
  // Tanpa basis-unknown, record baru sah tidak diblokir helper ini
  // (guard stempel lama tetap berjalan di flush).
  assert.equal(isFirstInCloudConflict({
    basisUnknown: false, baseHash: '', remoteExists: true,
    remoteHash: 'cloud', payloadHash: 'edit-lokal',
  }), false);
});

test('marker kuota resolved hanya bila slot foto terisi lagi', () => {
  const expected = {
    hashes: ['lama'],
    paths: { foto: 'hash-lama' },
  };
  assert.equal(strippedMarkerResolved(expected, { foto: '' }), false);
  assert.equal(strippedMarkerResolved(expected, { foto: `data:image/png;base64,${'x'.repeat(200)}` }), true);
  assert.equal(strippedMarkerResolved(expected, { nama: 'edit lain' }), false);
});

class MockSyncStorage {
  map = new Map<string, string>();
  failKeys = new Set<string>();
  quota = Number.POSITIVE_INFINITY;
  get length() { return this.map.size; }
  key(i: number) { return Array.from(this.map.keys())[i] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) {
    if (this.failKeys.has(k)) throw new Error('quota');
    const next = new Map(this.map);
    next.set(k, String(v));
    let total = 0;
    for (const [key, val] of next) total += key.length + val.length;
    if (total > this.quota) throw new Error('quota');
    this.map = next;
  }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

test('kegagalan konflik/held tampil di status sampai bersih, intent fallback session', () => {
  const local = new MockSyncStorage();
  const session = new MockSyncStorage();
  (globalThis as any).window = {
    localStorage: local,
    sessionStorage: session,
    addEventListener: () => {},
    dispatchEvent: () => true,
  };
  recordSyncFailure('ga_sync_records::konflik-1', 'Kalah konflik', 'conflict');
  recordSyncFailure('ga_sync_records::held-1', 'Foto ditahan', 'held');
  let status = getSyncStatus();
  assert.equal(status.online, false);
  assert.ok(status.failedCount >= 2);
  assert.ok(status.unresolvedFailureCount >= 2);
  acknowledgeSyncFailures();
  status = getSyncStatus();
  assert.ok(status.failedCount >= 1, 'held tetap tampil setelah konflik diakui');
  clearSyncFailure('ga_sync_records::held-1');

  // Intent tidak muat di localStorage: fallback sessionStorage durabel
  // untuk refresh tab yang sama.
  local.failKeys.add('mhkn_ga_sync_intents_v1');
  recordSyncIntent({
    opKey: 'ga_sync_records::intent-1', kind: 'record', docId: 'intent-1',
    updatedAtMs: Date.now(), deleted: true, baseHash: 'basis',
    basisUnknown: false, sliceKey: 'divisionOps', recordId: 'intent-1',
    kvKey: '', contentHash: 'deleted', source: 'test',
  });
  assert.ok(session.getItem('mhkn_ga_sync_intents_v1')?.includes('intent-1'));
  assert.ok(getSyncIntents().some((intent) => intent.opKey.endsWith('intent-1')));
  assert.equal(getSyncStatus().queuePersistError, true);
  clearSyncIntent('ga_sync_records::intent-1');
});

test('antrean gagal persist menjadi intent edit/delete, bukan hilang saat refresh', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  const local = new MockSyncStorage();
  const session = new MockSyncStorage();
  local.quota = 50;
  session.failKeys.add('mhkn_ga_offline_sync_queue_v1');
  (globalThis as any).window = {
    localStorage: local,
    sessionStorage: session,
    addEventListener: () => {},
    dispatchEvent: () => true,
  };
  const now = Date.now();
  enqueueOps([
    {
      opKey: 'ga_sync_blobs::blob-1_0', kind: 'blob', docId: 'blob-1_0',
      updatedAtMs: now, attempts: 0,
      payload: { blobId: 'blob-1', index: 0, total: 1, chunk: 'x'.repeat(5000), updatedAtMs: now },
    },
    {
      opKey: 'ga_sync_records::divisionOps__edit-1', kind: 'record', docId: 'divisionOps__edit-1',
      updatedAtMs: now, attempts: 0,
      payload: {
        sliceKey: 'divisionOps', recordId: 'edit-1', deleted: false,
        data: { id: 'edit-1', foto: '__mhkn_blob__:blob-1:1' },
        baseHash: 'basis-cloud', updatedAtMs: now, source: 'test',
      },
    },
    {
      opKey: 'ga_sync_records::divisionOps__hapus-1', kind: 'record', docId: 'divisionOps__hapus-1',
      updatedAtMs: now, attempts: 0,
      payload: {
        sliceKey: 'divisionOps', recordId: 'hapus-1', deleted: true,
        baseHash: 'basis-cloud', updatedAtMs: now, source: 'test',
      },
    },
  ]);
  const intents = getSyncIntents();
  assert.ok(intents.some((intent) => intent.recordId === 'edit-1' && !intent.deleted),
    'edit record cloud tercatat sebagai intent');
  assert.ok(intents.some((intent) => intent.recordId === 'hapus-1' && intent.deleted),
    'penghapusan tercatat sebagai intent tombstone');
  assert.equal(getSyncStatus().queuePersistError, true);
  // Marker tidak dibersihkan hanya karena persist berikutnya muat:
  // intent masih ada sampai ter-ack.
  assert.ok(
    local.getItem('mhkn_ga_queue_persist_error_v1') === '1'
      || session.getItem('mhkn_ga_queue_persist_error_v1') === '1',
  );
  clearSyncIntent('ga_sync_records::divisionOps__edit-1');
  clearSyncIntent('ga_sync_records::divisionOps__hapus-1');
});

test('intent penghapusan direkonstruksi menjadi tombstone antrean', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  const local = new MockSyncStorage();
  const session = new MockSyncStorage();
  (globalThis as any).window = {
    localStorage: local,
    sessionStorage: session,
    addEventListener: () => {},
    dispatchEvent: () => true,
  };
  recordSyncIntent({
    opKey: 'ga_sync_records::divisionOps__hapus-rekonstruksi', kind: 'record',
    docId: 'divisionOps__hapus-rekonstruksi', updatedAtMs: Date.now(),
    deleted: true, baseHash: 'basis-cloud', basisUnknown: false,
    sliceKey: 'divisionOps', recordId: 'hapus-rekonstruksi', kvKey: '',
    contentHash: 'deleted', source: 'test',
  });
  assert.equal(reconstructSyncIntents(), 1);
  const queue = JSON.parse(local.getItem('mhkn_ga_offline_sync_queue_v1') || '[]');
  assert.ok(queue.some((op: any) =>
    op.docId === 'divisionOps__hapus-rekonstruksi' && op.payload.deleted === true));
});
