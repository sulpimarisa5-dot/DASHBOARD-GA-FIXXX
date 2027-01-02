import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyManualCollectionDeletes,
  decideAutoPushGate,
  generateAppsScriptCode,
  mergePulledChecklistState,
  mergePulledRecords,
} from './googleSheetsSync';
import type { DivisionDailyChecklistState } from './divisionChecklistTemplates';

test('pull kosong/bukan array tidak pernah mengosongkan data lokal', () => {
  const local = [{ id: 'a', v: 1 }];
  assert.equal(mergePulledRecords(local, []), local);
  assert.equal(mergePulledRecords(local, undefined), local);
  assert.equal(mergePulledRecords(local, null), local);
  assert.equal(mergePulledRecords(local, 'bukan-array'), local);
});

test('merge union mempertahankan record lokal dan menambah record Sheets', () => {
  const merged = mergePulledRecords(
    [{ id: 'lokal', v: 1 }],
    [{ id: 'sheet', v: 2 }],
    false,
  );
  assert.deepEqual(
    merged.map((r) => r.id).sort(),
    ['lokal', 'sheet'],
  );
});

test('auto-pull: lokal selalu menang untuk id yang sudah ada', () => {
  const local = [{ id: 'a', v: 'lokal', updatedAt: '2027-01-02T00:00:00.000Z' }];
  assert.equal(
    mergePulledRecords(local, [{ id: 'a', v: 'sheet' }], false)[0].v,
    'lokal',
  );
  assert.equal(
    mergePulledRecords(
      local,
      [{ id: 'a', v: 'sheet-baru', updatedAt: '2027-01-03T00:00:00.000Z' }],
      false,
    )[0].v,
    'lokal',
  );
  // Pull manual: Sheets menang walau timestamp-nya lebih lama (pengguna
  // memintanya); yang tidak boleh menimpa lokal lebih baru adalah auto-pull.
  assert.equal(
    mergePulledRecords(
      [{ id: 'a', v: 'lokal-baru', updatedAt: '2027-01-03T00:00:00.000Z' }],
      [{ id: 'a', v: 'sheet-lama', updatedAt: '2027-01-01T00:00:00.000Z' }],
      true,
    )[0].v,
    'sheet-lama',
  );
});

test('pull manual: Sheets menang saat timestamp seri (edit sel diterapkan)', () => {
  assert.equal(
    mergePulledRecords([{ id: 'a', v: 'lokal' }], [{ id: 'a', v: 'sheet' }], true)[0].v,
    'sheet',
  );
});

const checklist = (
  partial: Partial<DivisionDailyChecklistState>,
): DivisionDailyChecklistState => ({
  divisionId: 'security',
  dateIso: '2027-01-02',
  areaOrUnit: '',
  officers: { pagi: '', siang: '', malam: '' },
  customItems: {},
  answers: { pagi: {}, siang: {}, malam: {} },
  updatedAt: '',
  ...partial,
});

test('checklist snapshot kosong tidak menghapus isian lokal', () => {
  const local = checklist({
    officers: { pagi: 'Andi', siang: '', malam: '' },
    answers: {
      pagi: { 'sec-a-1': { status: 'sesuai', note: '' } },
      siang: {},
      malam: {},
    },
  });
  assert.equal(mergePulledChecklistState(local, checklist({}), false), local);
});

test('checklist merge union per shift/item, lokal menang pada auto-pull', () => {
  const local = checklist({
    officers: { pagi: 'Andi', siang: '', malam: '' },
    answers: {
      pagi: { 'sec-a-1': { status: 'sesuai', note: '' } },
      siang: {},
      malam: {},
    },
  });
  const incoming = checklist({
    officers: { pagi: 'Budi', siang: 'Citra', malam: '' },
    answers: {
      pagi: { 'sec-a-1': { status: 'temuan', note: '' } },
      siang: { 'sec-a-2': { status: 'sesuai', note: '' } },
      malam: {},
    },
  });
  const merged = mergePulledChecklistState(local, incoming, false);
  assert.equal(merged.officers.pagi, 'Andi');
  assert.equal(merged.officers.siang, 'Citra');
  assert.equal(merged.answers.pagi['sec-a-1'].status, 'sesuai');
  assert.equal(merged.answers.siang['sec-a-2'].status, 'sesuai');
});

test('pull manual mempertahankan field lokal yang tidak ada di sel sheet', () => {
  const merged=mergePulledRecords([{id:'a',v:'lokal',foto:'data:x',checklist:[1]}],[{id:'a',v:'sheet',foto:''}],true)[0] as any;
  assert.equal(merged.v,'sheet'); assert.equal(merged.foto,'data:x'); assert.deepEqual(merged.checklist,[1]);
});


test('pull manual menerapkan pengosongan field terwakili, field lokal-saja dipertahankan', () => {
  const merged = mergePulledRecords(
    [{ id: 'a', notes: 'catatan lokal', foto: 'data:x', checklist: [1] }],
    [{ id: 'a', notes: '', foto: '', checklist: [] }],
    true,
    { authoritativeFields: ['notes'] },
  )[0] as any;
  assert.equal(merged.notes, '');
  assert.equal(merged.foto, 'data:x');
  assert.deepEqual(merged.checklist, [1]);
  // Snapshot: nilai kosong bisa berarti field ter-strip, dipertahankan lokal.
  const snap = mergePulledRecords(
    [{ id: 'a', notes: 'x', foto: 'data:x' }],
    [{ id: 'a', notes: '', foto: '' }],
    true,
  )[0] as any;
  assert.equal(snap.notes, 'x');
  assert.equal(snap.foto, 'data:x');
});

test('checklist pull manual menerapkan pengosongan, auto-pull tidak', () => {
  const local = checklist({
    officers: { pagi: 'Andi', siang: '', malam: '' },
    answers: { pagi: { 'sec-a-1': { status: 'sesuai', note: '' } }, siang: {}, malam: {} },
  });
  const cleared = mergePulledChecklistState(local, checklist({}), true);
  assert.equal(cleared.officers.pagi, '');
  assert.deepEqual(cleared.answers.pagi, {});
  assert.equal(mergePulledChecklistState(local, checklist({}), false), local);
});

const completeCloud = { initialSyncComplete: true, dataCompleteness: 'complete' as const };

test('gerbang auto-push: snapshot cloud belum lengkap menahan push', () => {
  for (const dataCompleteness of ['loading', 'partial', 'error'] as const) {
    const gate = decideAutoPushGate({
      cloud: { initialSyncComplete: dataCompleteness !== 'loading', dataCompleteness, incompleteSources: ['records:truncated'] },
      baseline: { syncVersion: 3, stateUpdatedAt: 'x' },
      remote: { syncVersion: 3, hasSnapshot: true },
    });
    assert.equal(gate.allowed, false, dataCompleteness);
  }
});

test('gerbang auto-push: versi Sheets belum dimuat perangkat ini menahan push basi', () => {
  // Perangkat basi: baseline versi 2, Sheets sudah versi 5 dari perangkat lain.
  assert.equal(decideAutoPushGate({
    cloud: completeCloud,
    baseline: { syncVersion: 2, stateUpdatedAt: 'lama' },
    remote: { syncVersion: 5, hasSnapshot: true },
  }).allowed, false);
  // Belum pernah pull/push sama sekali tetapi spreadsheet sudah berisi.
  assert.equal(decideAutoPushGate({
    cloud: completeCloud,
    baseline: null,
    remote: { syncVersion: 1, hasSnapshot: true },
  }).allowed, false);
  // Versi sama dengan baseline: boleh.
  assert.equal(decideAutoPushGate({
    cloud: completeCloud,
    baseline: { syncVersion: 5, stateUpdatedAt: 'x' },
    remote: { syncVersion: 5, hasSnapshot: true },
  }).allowed, true);
  // Spreadsheet kosong: boleh push pertama.
  assert.equal(decideAutoPushGate({
    cloud: completeCloud,
    baseline: null,
    remote: { syncVersion: 0, hasSnapshot: false },
  }).allowed, true);
});

test('gerbang auto-push deployment lama: updatedAt snapshot dibandingkan baseline', () => {
  assert.equal(decideAutoPushGate({
    cloud: completeCloud,
    baseline: { syncVersion: null, stateUpdatedAt: '2027-01-02T00:00:00.000Z' },
    remote: { stateUpdatedAt: '2027-01-02T01:00:00.000Z', hasSnapshot: true },
  }).allowed, false);
  assert.equal(decideAutoPushGate({
    cloud: completeCloud,
    baseline: { syncVersion: null, stateUpdatedAt: '2027-01-02T00:00:00.000Z' },
    remote: { stateUpdatedAt: '2027-01-02T00:00:00.000Z', hasSnapshot: true },
  }).allowed, true);
  // Snapshot yang dulu ada kini hilang: tahan, jangan buat ulang membabi buta.
  assert.equal(decideAutoPushGate({
    cloud: completeCloud,
    baseline: { syncVersion: null, stateUpdatedAt: '2027-01-02T00:00:00.000Z' },
    remote: { stateUpdatedAt: null, hasSnapshot: false },
  }).allowed, false);
});

test('hapus manual berbasis baseline: terhapus, konflik dipertahankan, lokal baru aman', () => {
  const hashOf = (r: { id: string; v?: string }) => `h:${r.v ?? ''}`;
  const local = [
    { id: 'dihapus', v: 'sama' },
    { id: 'konflik', v: 'berubah-lokal' },
    { id: 'baru-lokal', v: 'belum-ke-sheets' },
    { id: 'tetap', v: 'ada' },
  ];
  const result = applyManualCollectionDeletes(
    local,
    new Set(['tetap']),
    { dihapus: 'h:sama', konflik: 'h:asal', tetap: 'h:ada' },
    hashOf,
  );
  assert.deepEqual(result.deletedIds, ['dihapus']);
  assert.deepEqual(result.conflictIds, ['konflik']);
  assert.deepEqual(result.records.map((r) => r.id), ['konflik', 'baru-lokal', 'tetap']);
  // Tanpa baseline tidak ada penghapusan yang bisa dibuktikan.
  const noBaseline = applyManualCollectionDeletes(local, new Set(), undefined, hashOf);
  assert.equal(noBaseline.records, local);
  assert.deepEqual(noBaseline.deletedIds, []);
});

test('Code.gs hasil generate punya CAS versi dan penolakan konflik', () => {
  const code = generateAppsScriptCode();
  assert.match(code, /expectedSyncVersion/);
  assert.match(code, /conflict: true/);
  assert.match(code, /_MHKN_Sync_Meta/);
  assert.match(code, /syncVersion: nextVersion/);
});
