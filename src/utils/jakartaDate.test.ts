import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatJakartaCityDate,
  formatJakartaTimestamp,
  jakartaTodayIso,
  refreshAutoSignCityDate,
} from './jakartaDate';

// 2027-01-01T17:30Z = 2027-01-02 00:30 WIB (dini hari Jakarta).
const diniHariWib = new Date('2027-01-01T17:30:00Z');

test('hari ini mengikuti Asia/Jakarta, bukan UTC/perangkat', () => {
  assert.equal(jakartaTodayIso(diniHariWib), '2027-01-02');
  assert.equal(formatJakartaCityDate(diniHariWib), 'Jakarta, 2 Januari 2027');
  assert.equal(formatJakartaTimestamp(diniHariWib), '02/01/2027 00:30');
});

test('tanggal tanda tangan otomatis tersimpan diperbarui ke hari ini WIB', () => {
  assert.equal(refreshAutoSignCityDate('Jakarta, 31 Desember 2026', diniHariWib), 'Jakarta, 2 Januari 2027');
  assert.equal(refreshAutoSignCityDate('', diniHariWib), 'Jakarta, 2 Januari 2027');
  assert.equal(refreshAutoSignCityDate(undefined, diniHariWib), 'Jakarta, 2 Januari 2027');
});

test('teks tanggal tanda tangan kustom dipertahankan', () => {
  assert.equal(refreshAutoSignCityDate('Jakarta, sesuai tanggal BA', diniHariWib), 'Jakarta, sesuai tanggal BA');
});
