import assert from 'node:assert/strict';
import test from 'node:test';

// Reproduksi "refresh jadi 0": DB lokal harus mempertahankan record yang
// lahir setelah pengosongan 30 Des 2026 (cutoff) di semua jalur load/save.
const DATA_CUTOFF = 1798605949781;
const ASSET_CUTOFF = 1798606025000;
const POST = DATA_CUTOFF + 86_400_000;
const POST_ASSET = ASSET_CUTOFF + 86_400_000;
const PRE = DATA_CUTOFF - 86_400_000;
const DB_KEY = 'mhkn_ga_standalone_db_v1';
const BACKUP_KEY = 'mhkn_ga_standalone_db_backup_v1';

class MockStorage {
  map = new Map<string, string>();
  quota = Number.POSITIVE_INFINITY;
  get length() { return this.map.size; }
  key(i: number) { return Array.from(this.map.keys())[i] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) {
    const next = new Map(this.map);
    next.set(k, String(v));
    let total = 0;
    for (const [key, val] of next) total += key.length + val.length;
    if (total > this.quota) {
      const err = new Error('quota') as Error & { name: string };
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.map = next;
  }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

// Offline: antrean sync tidak boleh mencoba flush ke Firestore sungguhan.
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: false },
  configurable: true,
});

let importSeq = 0;
async function freshStore(seed: Record<string, unknown> | null, extra: Record<string, string> = {}) {
  const storage = new MockStorage();
  if (seed) storage.setItem(DB_KEY, JSON.stringify(seed));
  for (const [k, v] of Object.entries(extra)) storage.setItem(k, v);
  const listeners = new Map<string, Array<(e: any) => void>>();
  (globalThis as any).BroadcastChannel = undefined;
  const sessionStorage = new MockStorage();
  (globalThis as any).window = {
    localStorage: storage,
    sessionStorage,
    addEventListener: (type: string, fn: (e: any) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    dispatchEvent: () => true,
  };
  importSeq += 1;
  // Query unik: modul segar per skenario (cache DB + status koleksi bersih),
  // seperti refresh halaman sungguhan.
  const store = await import(`./localErpStore.ts?case=${importSeq}`);
  return { store, storage, sessionStorage, listeners };
}

const ids = (arr: any[]) => arr.map((r) => r?.id);

test('migrasi version hilang: record post-cutoff dipertahankan, pre-cutoff dibersihkan', async () => {
  const { store, storage } = await freshStore(
    {
      // version sengaja hilang (mis. raw lama/backup): data sudah post-cutoff
      divisionOps: [
        { id: 'op-post', title: 'Baru', updatedAtMs: POST },
        { id: 'op-pre', title: 'Lama', updatedAtMs: PRE },
      ],
      assets: [
        { id: 'ast-post', assetCode: 'A1', updatedAtMs: POST_ASSET },
        { id: 'ast-pre', assetCode: 'A2', updatedAtMs: PRE },
      ],
      vehicleWash: [{ id: 'wash-post', updatedAtMs: POST }],
      benefitParkirForms: [{ id: 'ben-post', updatedAtMs: POST }],
      parkingMembers: [{ id: 'mem-post', updatedAtMs: POST }],
      attachments: {
        'att-post': { id: 'att-post', dataBase64: 'x', createdAt: new Date(POST).toISOString() },
        'att-pre': { id: 'att-pre', dataBase64: 'x', createdAt: new Date(PRE).toISOString() },
      },
      vehicles: [
        { id: 'veh-custom', vehicleType: 'Mobil', plateNumber: 'B 1 AA', currentOdometer: 123 },
      ],
    },
    { mhkn_vehicle_in_out_logs_v1: JSON.stringify([{ id: 'log-post', updatedAtMs: POST }]) },
  );
  const db = store.loadLocalErpDb();
  assert.deepEqual(ids(db.divisionOps), ['op-post']);
  assert.deepEqual(ids(db.assets), ['ast-post']);
  assert.deepEqual(ids(db.vehicleWash), ['wash-post']);
  assert.deepEqual(ids(db.benefitParkirForms), ['ben-post']);
  assert.deepEqual(ids(db.parkingMembers), ['mem-post']);
  assert.deepEqual(Object.keys(db.attachments), ['att-post']);
  assert.deepEqual(ids(db.vehicles), ['veh-custom']);
  assert.equal(db.version, 10);
  // Kunci KV post-cutoff tidak ikut tersapu migrasi semu.
  assert.ok(storage.getItem('mhkn_vehicle_in_out_logs_v1'));
});

test('migrasi v8->v9/v10 dan v9->v10: record post-cutoff dipertahankan', async () => {
  const a = await freshStore({
    version: 8,
    divisionOps: [
      { id: 'op-post', updatedAtMs: POST },
      { id: 'op-pre', updatedAtMs: PRE },
    ],
    assets: [
      { id: 'ast-post', assetCode: 'A1', updatedAtMs: POST_ASSET },
      { id: 'ast-pre', assetCode: 'A2', updatedAtMs: PRE },
    ],
  });
  const dbA = a.store.loadLocalErpDb();
  assert.deepEqual(ids(dbA.divisionOps), ['op-post']);
  assert.deepEqual(ids(dbA.assets), ['ast-post']);
  assert.equal(dbA.version, 10);

  const b = await freshStore({
    version: 9,
    assets: [{ id: 'ast-post', assetCode: 'A1', updatedAtMs: POST_ASSET }],
    assetAudits: [{ id: 'aud-post', assetCode: 'A1', updatedAtMs: POST_ASSET }],
  });
  const dbB = b.store.loadLocalErpDb();
  assert.deepEqual(ids(dbB.assets), ['ast-post']);
  assert.deepEqual(ids(dbB.assetAudits), ['aud-post']);
  assert.equal(dbB.version, 10);
});

test('migrasi DB lama sungguhan (tanpa record post-cutoff) tetap mengosongkan', async () => {
  const { store } = await freshStore({
    version: 5,
    divisionOps: [{ id: 'op-old', title: 'Tanpa timestamp' }],
    assets: [{ id: 'ast-old', assetCode: 'A9' }],
  });
  const db = store.loadLocalErpDb();
  assert.deepEqual(db.divisionOps, []);
  assert.deepEqual(db.assets, []);
  assert.equal(db.version, 10);
});

test('record null/rusak disanitasi, record valid tidak ikut hilang', async () => {
  const { store } = await freshStore({
    version: 10,
    divisionOps: [null, { id: 'op-post', updatedAtMs: POST }, 'junk', 42],
    assets: [null, { id: 'ast-post', assetCode: 'A1', updatedAtMs: POST_ASSET }],
    vehicles: [null, { id: 'veh-custom', vehicleType: 'Mobil', plateNumber: 'B 1 AA', currentOdometer: 5 }],
    attachments: {
      'att-null': null,
      'att-post': { id: 'att-post', dataBase64: 'x', createdAt: new Date(POST).toISOString() },
    },
  });
  const db = store.loadLocalErpDb();
  assert.deepEqual(ids(db.divisionOps), ['op-post']);
  assert.deepEqual(ids(db.assets), ['ast-post']);
  assert.deepEqual(ids(db.vehicles), ['veh-custom']);
  assert.deepEqual(Object.keys(db.attachments), ['att-post']);
});

test('stempel updatedAtMs record baru ikut ter-persist (bukan hanya di memori)', async () => {
  const { store, storage } = await freshStore({ version: 10 });
  const db = store.loadLocalErpDb();
  db.divisionOps.push({ id: 'op-new', title: 'Input baru' });
  db.parkingCardSignatures.push({ id: 'sig-new', name: 'Petugas' });
  store.saveLocalErpDb(db, 'test-stamp');
  const raw = JSON.parse(storage.getItem(DB_KEY) as string);
  const op = raw.divisionOps.find((r: any) => r.id === 'op-new');
  const sig = raw.parkingCardSignatures.find((r: any) => r.id === 'sig-new');
  assert.ok(op, 'record ter-persist');
  assert.ok(Number(op.updatedAtMs) > DATA_CUTOFF, `updatedAtMs ter-persist: ${op.updatedAtMs}`);
  assert.ok(Number(sig.updatedAtMs) > DATA_CUTOFF, `updatedAtMs TTD ter-persist: ${sig.updatedAtMs}`);
  // Refresh: TTD tanpa stempel akan dianggap pra-pengosongan dan hilang.
  store.invalidateLocalErpDbCache();
  const reloaded = store.loadLocalErpDb();
  assert.deepEqual(ids(reloaded.parkingCardSignatures), ['sig-new']);
  assert.deepEqual(ids(reloaded.divisionOps), ['op-new']);
});

test('kuota: dataBase64 di-strip dan backup dikorbankan agar DB tetap ter-persist', async () => {
  const { store, storage } = await freshStore({ version: 10 });
  const db = store.loadLocalErpDb();
  store.saveLocalErpDb(db, 'test-quota-base');
  const persistedSize = (storage.getItem(DB_KEY) as string).length;
  // Backup sebesar DB sebelumnya ikut memakan kuota.
  storage.setItem(BACKUP_KEY, 'x'.repeat(persistedSize));
  // Muat DB ramping, tidak muat DB ramping + backup.
  storage.quota = Math.floor(persistedSize * 1.5);
  db.parkingMembers.push({
    id: 'mem-photo',
    name: 'Member Foto',
    dataBase64: 'A'.repeat(250_000),
    updatedAtMs: POST,
  });
  store.saveLocalErpDb(db, 'test-quota-photo');
  const raw = JSON.parse(storage.getItem(DB_KEY) as string);
  const rec = raw.parkingMembers.find((r: any) => r.id === 'mem-photo');
  assert.ok(rec, 'record tetap ter-persist saat kuota penuh');
  assert.equal(rec.name, 'Member Foto');
  assert.equal(rec.dataBase64, '');
  assert.equal(storage.getItem(BACKUP_KEY), null, 'backup dikorbankan demi DB utama');
  const markers = JSON.parse(storage.getItem('mhkn_ga_stripped_records_v1') || '[]');
  assert.ok(markers.includes('parkingMembers:mem-photo'), 'marker stripped tercatat');
});

test('kuota: DB yang tumbuh tetap ter-persist dengan mengorbankan backup', async () => {
  const { store, storage } = await freshStore({ version: 10 });
  const db = store.loadLocalErpDb();
  store.saveLocalErpDb(db, 'test-quota-base2');
  const persistedSize = (storage.getItem(DB_KEY) as string).length;
  storage.setItem(BACKUP_KEY, 'x'.repeat(persistedSize));
  // DB baru muat sendirian, tetapi tidak muat bersama backup lama.
  const growth = Math.floor(persistedSize / 4);
  storage.quota = persistedSize + growth + 10_000;
  const count = 100;
  for (let i = 0; i < count; i += 1) {
    db.parkingMembers.push({
      id: `mem-grow-${i}`,
      name: 'N'.repeat(Math.floor(growth / count)),
      updatedAtMs: POST,
    });
  }
  store.saveLocalErpDb(db, 'test-quota-grow');
  const raw = JSON.parse(storage.getItem(DB_KEY) as string);
  assert.equal(raw.parkingMembers.length, count, 'semua record baru ter-persist');
  assert.equal(storage.getItem(BACKUP_KEY), null, 'backup dikorbankan demi DB utama');
});

test('storage event clear (key null) menginvalidasi cache', async () => {
  const { store, storage, listeners } = await freshStore({
    version: 10,
    divisionOps: [{ id: 'op-post', updatedAtMs: POST }],
  });
  assert.deepEqual(ids(store.loadLocalErpDb().divisionOps), ['op-post']);
  storage.clear();
  for (const fn of listeners.get('storage') ?? []) fn({ key: null, newValue: null });
  // Cache basi tidak boleh menyajikan data yang sudah di-clear tab lain.
  assert.deepEqual(store.loadLocalErpDb().divisionOps, []);
});

test('save tab basi: record tersimpan tanpa timestamp ikut union (master tidak hidup lagi)', async () => {
  const { store, storage } = await freshStore({ version: 10 });
  const db = store.loadLocalErpDb();
  const now = Date.now();
  db.updatedAt = new Date(now - 60_000).toISOString();
  const stored = JSON.parse(JSON.stringify(db));
  stored.updatedAt = new Date(now - 30_000).toISOString();
  stored.divisionOps = [{ id: 'op-no-ts', title: 'Dari tab lain' }];
  stored.vehicles = [
    ...stored.vehicles,
    { id: 'veh-deleted', vehicleType: 'Mobil', plateNumber: 'B 9 ZZ', currentOdometer: 1 },
  ];
  storage.setItem(DB_KEY, JSON.stringify(stored));
  db.divisionOps = [];
  store.saveLocalErpDb(db, 'test-stale');
  const raw = JSON.parse(storage.getItem(DB_KEY) as string);
  assert.deepEqual(ids(raw.divisionOps), ['op-no-ts']);
  assert.ok(!ids(raw.vehicles).includes('veh-deleted'), 'master yang dihapus tidak dihidupkan lagi');
});

test('saveLocalCollection tanpa load dulu tidak menghapus record yang sudah ada', async () => {
  const { store } = await freshStore({
    version: 10,
    parkingMembers: [{ id: 'mem-existing', name: 'Lama', updatedAtMs: POST }],
  });
  store.saveLocalCollection('parkingMembers', [{ id: 'mem-new', name: 'Baru', updatedAtMs: POST }]);
  assert.deepEqual(
    ids(store.loadLocalErpDb().parkingMembers).sort(),
    ['mem-existing', 'mem-new'],
  );

  const b = await freshStore({
    version: 10,
    parkingMembers: [{ id: 'mem-existing', name: 'Lama', updatedAtMs: POST }],
  });
  // Penghapusan eksplisit tetap berlaku walau belum pernah load.
  b.store.saveLocalCollection(
    'parkingMembers',
    [{ id: 'mem-new', name: 'Baru', updatedAtMs: POST }],
    ['mem-existing'],
  );
  assert.deepEqual(ids(b.store.loadLocalErpDb().parkingMembers), ['mem-new']);
});

test('master kosong yang disengaja tidak hidup lagi dan KV eksternal dipertahankan migrasi',async()=>{
 const {store,storage}=await freshStore({version:5,users:[],locations:[],vehicles:[],rolePermissions:{}},{mhkn_vehicle_in_out_logs_v1:'[{\"id\":\"log-tanpa-ts\"}]',mhkn_linen_records_v1:'[{\"id\":\"linen-tanpa-ts\"}]',mhkn_ga_offline_sync_queue_v1:'[{\"opKey\":\"x\"}]'});
 const db=store.loadLocalErpDb(); assert.deepEqual(db.users,[]);assert.deepEqual(db.locations,[]);assert.deepEqual(db.vehicles,[]);assert.deepEqual(db.rolePermissions,{});
 assert.ok(storage.getItem('mhkn_vehicle_in_out_logs_v1'));assert.ok(storage.getItem('mhkn_linen_records_v1'));assert.ok(storage.getItem('mhkn_ga_offline_sync_queue_v1'));
});

test('ever-had-users: master dikosongkan PIN bawaan tidak hidup, bootstrap belum pernah terisi tetap bisa', async () => {
  const bootstrap = await freshStore({ version: 10, users: [], everHadUsers: false });
  bootstrap.store.loadLocalErpDb();
  assert.ok(bootstrap.store.resolvePinProfile('6666'), 'bootstrap 6666 saat belum pernah ada pengguna');
  assert.ok(bootstrap.store.resolvePinProfile('1111'), 'bootstrap 1111 saat belum pernah ada pengguna');

  const emptied = await freshStore({ version: 10, users: [], everHadUsers: true });
  emptied.store.loadLocalErpDb();
  assert.equal(emptied.store.resolvePinProfile('6666'), null);
  assert.equal(emptied.store.resolvePinProfile('1111'), null);
  assert.equal(emptied.store.resolvePinProfile('0000'), null);

  const filled = await freshStore({ version: 10 });
  const db = filled.store.loadLocalErpDb();
  assert.ok(filled.store.resolvePinProfile('6666'));
  db.users = [];
  filled.store.saveLocalErpDb(db, 'test-empty-users');
  assert.equal(db.everHadUsers, true);
  assert.equal(filled.store.resolvePinProfile('6666'), null, '6666 tidak hidup lagi setelah master dikosongkan');
  assert.equal(filled.store.resolvePinProfile('1111'), null);
  const raw = JSON.parse(filled.storage.getItem(DB_KEY) as string);
  assert.equal(raw.everHadUsers, true, 'flag tersimpan untuk sinkronisasi slice');
});

test('PIN profil dihapus/dinonaktifkan/diganti tidak hidup lewat fallback', async () => {
  const deleted = await freshStore({ version: 10 });
  const dbDeleted = deleted.store.loadLocalErpDb();
  dbDeleted.users = dbDeleted.users.filter((u: any) => u.id !== 'usr-security');
  deleted.store.saveLocalErpDb(dbDeleted, 'test-delete-security');
  assert.equal(deleted.store.resolvePinProfile('1111'), null);
  assert.ok(deleted.store.resolvePinProfile('6666'));

  const deactivated = await freshStore({ version: 10 });
  const dbDeactivated = deactivated.store.loadLocalErpDb();
  dbDeactivated.users = dbDeactivated.users.map((u: any) =>
    u.id === 'usr-admin-ga' ? { ...u, status: 'Nonaktif' } : u);
  deactivated.store.saveLocalErpDb(dbDeactivated, 'test-deactivate-admin');
  assert.equal(deactivated.store.resolvePinProfile('6666'), null);

  const changed = await freshStore({ version: 10 });
  const dbChanged = changed.store.loadLocalErpDb();
  dbChanged.users = dbChanged.users.map((u: any) =>
    u.id === 'usr-admin-ga' ? { ...u, pin: '9999', password: '9999' } : u);
  changed.store.saveLocalErpDb(dbChanged, 'test-change-pin');
  assert.equal(changed.store.resolvePinProfile('6666'), null, 'PIN lama yang diganti tidak berlaku');
});

test('save tab basi tidak me-revert settings/permissions/deaktivasi user', async () => {
  const { store, storage } = await freshStore({ version: 10 });
  const db = store.loadLocalErpDb();
  store.saveLocalErpDb(db, 'test-stale-config-base');
  const stored = JSON.parse(storage.getItem(DB_KEY) as string);
  stored.updatedAt = new Date(Date.now() + 1000).toISOString();
  stored.settings = { ...stored.settings, companyName: 'Pengaturan Baru' };
  stored.rolePermissions = { 'role-user': [] };
  stored.users = stored.users.map((u: any) =>
    u.id === 'usr-admin-ga' ? { ...u, status: 'Nonaktif' } : u);
  storage.setItem(DB_KEY, JSON.stringify(stored));
  db.divisionOps.push({ id: 'op-stale-tab', title: 'Input tab lama', updatedAtMs: POST });
  store.saveLocalErpDb(db, 'test-stale-config-save');
  const raw = JSON.parse(storage.getItem(DB_KEY) as string);
  assert.equal(raw.settings.companyName, 'Pengaturan Baru');
  assert.deepEqual(raw.rolePermissions, { 'role-user': [] });
  assert.equal(raw.users.find((u: any) => u.id === 'usr-admin-ga').status, 'Nonaktif');
  assert.ok(ids(raw.divisionOps).includes('op-stale-tab'), 'input operasional tab lama tetap tersimpan');

  const intentional = await freshStore({ version: 10 });
  const dbIntentional = intentional.store.loadLocalErpDb();
  intentional.store.saveLocalErpDb(dbIntentional, 'test-intentional-base');
  dbIntentional.settings = { ...dbIntentional.settings, companyName: 'Sengaja Diubah' };
  intentional.store.saveLocalErpDb(dbIntentional, 'settings-update');
  assert.equal(
    JSON.parse(intentional.storage.getItem(DB_KEY) as string).settings.companyName,
    'Sengaja Diubah',
  );

  const conflict = await freshStore({ version: 10 });
  const dbConflict = conflict.store.loadLocalErpDb();
  conflict.store.saveLocalErpDb(dbConflict, 'test-conflict-base');
  const storedConflict = JSON.parse(conflict.storage.getItem(DB_KEY) as string);
  storedConflict.updatedAt = new Date(Date.now() + 1000).toISOString();
  storedConflict.settings = { ...storedConflict.settings, companyName: 'Versi Tersimpan' };
  conflict.storage.setItem(DB_KEY, JSON.stringify(storedConflict));
  dbConflict.settings = { ...dbConflict.settings, companyName: 'Versi Basi' };
  conflict.store.saveLocalErpDb(dbConflict, 'settings-update');
  assert.equal(
    JSON.parse(conflict.storage.getItem(DB_KEY) as string).settings.companyName,
    'Versi Tersimpan',
    'yang dulu tersimpan menang atas edit settings basi',
  );
});

async function quotaStrippedScenario() {
  const ctx = await freshStore({ version: 10 });
  const db = ctx.store.loadLocalErpDb();
  ctx.store.saveLocalErpDb(db, 'test-marker-base');
  const persistedSize = (ctx.storage.getItem(DB_KEY) as string).length;
  ctx.storage.setItem(BACKUP_KEY, 'x'.repeat(persistedSize));
  ctx.storage.quota = Math.floor(persistedSize * 1.5);
  db.parkingMembers.push({
    id: 'mem-photo-marker',
    name: 'Member Foto',
    dataBase64: 'A'.repeat(250_000),
    updatedAtMs: POST,
  });
  ctx.store.saveLocalErpDb(db, 'test-marker-strip');
  const markers = JSON.parse(ctx.storage.getItem('mhkn_ga_stripped_records_v1') || '[]');
  assert.ok(markers.includes('parkingMembers:mem-photo-marker'));
  return { ...ctx, db };
}

test('marker kuota bersih dan re-upload saat foto diganti atau dihapus', async () => {
  const replaced = await quotaStrippedScenario();
  replaced.storage.quota = Number.POSITIVE_INFINITY;
  const recReplaced = replaced.db.parkingMembers.find((r: any) => r.id === 'mem-photo-marker');
  recReplaced.dataBase64 = 'B'.repeat(1000);
  replaced.store.saveLocalErpDb(replaced.db, 'test-marker-replace');
  const markersReplaced = JSON.parse(replaced.storage.getItem('mhkn_ga_stripped_records_v1') || '[]');
  assert.ok(!markersReplaced.includes('parkingMembers:mem-photo-marker'), 'marker bersih setelah foto diganti');
  const queueReplaced = JSON.parse(replaced.storage.getItem('mhkn_ga_offline_sync_queue_v1') || '[]');
  assert.ok(
    queueReplaced.some((op: any) => String(op.docId).includes('mem-photo-marker')
      && JSON.stringify(op.payload).includes('B'.repeat(100))),
    'versi foto baru terantre upload',
  );

  const deleted = await quotaStrippedScenario();
  deleted.storage.quota = Number.POSITIVE_INFINITY;
  const recDeleted = deleted.db.parkingMembers.find((r: any) => r.id === 'mem-photo-marker');
  recDeleted.dataBase64 = '';
  deleted.store.saveLocalErpDb(deleted.db, 'test-marker-delete');
  const markersDeleted = JSON.parse(deleted.storage.getItem('mhkn_ga_stripped_records_v1') || '[]');
  assert.ok(!markersDeleted.includes('parkingMembers:mem-photo-marker'), 'marker bersih setelah foto dihapus di sesi yang melihat versi lengkap');
  const queueDeleted = JSON.parse(deleted.storage.getItem('mhkn_ga_offline_sync_queue_v1') || '[]');
  assert.ok(queueDeleted.some((op: any) => String(op.docId).includes('mem-photo-marker')));
});

test('marker kuota tetap menahan versi slim setelah refresh walau storage bebas', async () => {
  const ctx = await quotaStrippedScenario();
  ctx.storage.quota = Number.POSITIVE_INFINITY;
  ctx.storage.removeItem('mhkn_ga_offline_sync_queue_v1');
  ctx.store.invalidateLocalErpDbCache();
  const reloaded = ctx.store.loadLocalErpDb();
  const rec = reloaded.parkingMembers.find((r: any) => r.id === 'mem-photo-marker');
  assert.equal(rec.dataBase64, '', 'versi slim dari storage');
  rec.name = 'Edit Setelah Refresh';
  ctx.store.saveLocalErpDb(reloaded, 'test-marker-slim-edit');
  const markers = JSON.parse(ctx.storage.getItem('mhkn_ga_stripped_records_v1') || '[]');
  assert.ok(markers.includes('parkingMembers:mem-photo-marker'), 'marker tidak bersih hanya karena storage bebas');
  const queue = JSON.parse(ctx.storage.getItem('mhkn_ga_offline_sync_queue_v1') || '[]');
  assert.ok(
    !queue.some((op: any) => String(op.docId).includes('mem-photo-marker')),
    'versi slim kosong tidak ter-upload menimpa foto cloud',
  );
  const intents = JSON.parse(ctx.storage.getItem('mhkn_ga_sync_intents_v1') || '[]');
  assert.ok(
    intents.some((intent: any) => String(intent.opKey).includes('mem-photo-marker')),
    'edit held tercatat sebagai intent',
  );
});
