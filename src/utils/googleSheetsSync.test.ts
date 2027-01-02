import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePulledChecklistState, mergePulledRecords } from './googleSheetsSync';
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
  assert.equal(
    mergePulledRecords(
      [{ id: 'a', v: 'lokal-baru', updatedAt: '2027-01-03T00:00:00.000Z' }],
      [{ id: 'a', v: 'sheet-lama', updatedAt: '2027-01-01T00:00:00.000Z' }],
      true,
    )[0].v,
    'lokal-baru',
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
