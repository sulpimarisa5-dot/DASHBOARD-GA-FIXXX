import test from 'node:test';
import assert from 'node:assert/strict';
import type { VehicleWashScheduleRecord } from '../../types/erp';
import {
  buildUnitCleaningMap,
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
    washType: 'M1',
    location: 'Cuci RS',
    pic: 'Driver',
    status: 'Terjadwal',
    notes: '',
    ...patch,
  };
}

test('slot pembersihan M1, M2, M3, M4, dan R bebas di tanggal berapa saja', () => {
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-28', washType: 'M1', notes: '' }),
    'M1',
  );
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-02', washType: 'M2', notes: '' }),
    'M2',
  );
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-30', washType: 'M3', notes: '' }),
    'M3',
  );
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-01', washType: 'M4', notes: '' }),
    'M4',
  );
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-05', washType: 'R', notes: '' }),
    'R',
  );
  assert.equal(
    getCleaningSlotKeyForRecord({ washDate: '2026-12-05', washType: 'Rutin', notes: '' }),
    'R',
  );
});

test('buildUnitCleaningMap memetakan M1, M2, M3, M4, dan R per bulan berjalan', () => {
  const records = [
    washRecord('r-1', '2026-12-03', { washType: 'R', location: 'Car Wash' }),
    washRecord('m4-1', '2026-12-29', { washType: 'M4' }),
    washRecord('m3-1', '2026-12-18', { washType: 'M3' }),
    washRecord('m1-1', '2026-12-25', { washType: 'M1', status: 'Selesai' }),
    washRecord('m2-1', '2026-12-10', { washType: 'M2' }),
    washRecord('other-month', '2026-11-03', { washType: 'M1', status: 'Selesai' }),
  ];
  const map = buildUnitCleaningMap(records, 'B 1362 CJC', '2026-12', '2026-12-22');
  assert.equal(map.M1.record?.id, 'm1-1');
  assert.equal(map.M1.status, 'done');
  assert.equal(map.M2.record?.id, 'm2-1');
  assert.equal(map.M2.status, 'overdue');
  assert.equal(map.M3.record?.id, 'm3-1');
  assert.equal(map.M3.status, 'overdue');
  assert.equal(map.M4.record?.id, 'm4-1');
  assert.equal(map.M4.status, 'upcoming');
  assert.equal(map.R.record?.id, 'r-1');
  assert.equal(map.R.status, 'overdue');
});
