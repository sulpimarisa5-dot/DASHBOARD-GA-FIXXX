import test from 'node:test';
import assert from 'node:assert/strict';
import type { VehicleWashScheduleRecord } from '../../types/erp';
import {
  buildUnitCleaningMap,
  getCleaningSlotKeyForDate,
  getCleaningSlotKeyForRecord,
} from './VehicleCleaningMonitorCard';

function washRecord(
  id: string,
  washDate: string,
  patch: Partial<VehicleWashScheduleRecord> = {},
): VehicleWashScheduleRecord {
  return {
    id,
    washCode: id,
    vehicleId: 'veh-1',
    vehicleCode: 'VH-1',
    vehicleName: 'Fortuner',
    plateNumber: 'B 1362 CJC',
    washDate,
    washType: 'Mingguan',
    location: 'Cuci RS',
    pic: 'Driver',
    status: 'Terjadwal',
    notes: '',
    ...patch,
  };
}

test('kode slot pembersihan dibaca dari tanggal: M1 1-7, M2 8-14, M3 15-21, R 22-31', () => {
  assert.equal(getCleaningSlotKeyForDate('2026-12-01'), 'M1');
  assert.equal(getCleaningSlotKeyForDate('2026-12-07'), 'M1');
  assert.equal(getCleaningSlotKeyForDate('2026-12-08'), 'M2');
  assert.equal(getCleaningSlotKeyForDate('2026-12-14'), 'M2');
  assert.equal(getCleaningSlotKeyForDate('2026-12-15'), 'M3');
  assert.equal(getCleaningSlotKeyForDate('2026-12-21'), 'M3');
  assert.equal(getCleaningSlotKeyForDate('2026-12-22'), 'R');
  assert.equal(getCleaningSlotKeyForDate('2026-12-31'), 'R');
  assert.equal(getCleaningSlotKeyForDate(''), null);
});

test('input manual jadwal pembersihan masuk slot sesuai tanggalnya', () => {
  const records = [
    washRecord('r-1', '2026-12-25', { washType: 'Rutin', location: 'Car Wash' }),
    washRecord('m3-1', '2026-12-18'),
    washRecord('m1-1', '2026-12-03', { status: 'Selesai' }),
    washRecord('m2-1', '2026-12-10'),
    washRecord('other-month', '2026-11-03', { status: 'Selesai' }),
  ];
  const map = buildUnitCleaningMap(records, 'B 1362 CJC', '2026-12', '2026-12-22');
  assert.equal(map.M1.record?.id, 'm1-1');
  assert.equal(map.M1.status, 'done');
  assert.equal(map.M2.record?.id, 'm2-1');
  assert.equal(map.M3.record?.id, 'm3-1');
  assert.equal(map.R.record?.id, 'r-1');
});

test('Mingguan masuk M1/M2/M3 sesuai tanggal, Rutin (1x Perbulan) langsung masuk R', () => {
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-03', washType: 'Mingguan', notes: '' }),
    'M1',
  );
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-10', washType: 'Mingguan', notes: '' }),
    'M2',
  );
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-18', washType: 'Mingguan', notes: '' }),
    'M3',
  );
  // Rutin masuk R sejak dimasukkan, walaupun tanggalnya masih awal bulan.
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-03', washType: 'Rutin', notes: '' }),
    'R',
  );
  const map = buildUnitCleaningMap(
    [
      washRecord('weekly-early', '2026-12-03'),
      washRecord('routine-early', '2026-12-05', { washType: 'Rutin', location: 'Car Wash' }),
    ],
    'B 1362 CJC',
    '2026-12',
    '2026-12-22',
  );
  assert.equal(map.M1.record?.id, 'weekly-early');
  assert.equal(map.M1.status, 'overdue');
  assert.equal(map.R.record?.id, 'routine-early');
});
