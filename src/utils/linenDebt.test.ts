import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileLinenDebt, type LinenDebtItem, type LinenDebtMutation } from './linenDebt';

const item = (o: Partial<LinenDebtItem>): LinenDebtItem => ({
  id: 'a',
  status: 'Tersedia',
  ...o,
});
const mut = (
  id: string,
  jenisMutasi: string,
  jumlah: number,
  createdAt: string,
): LinenDebtMutation => ({ id, linenId: 'a', jenisMutasi, jumlah, createdAt });

test('retur berlebih/ganda tidak memakan hutang baru berikutnya', () => {
  const [r] = reconcileLinenDebt(
    [item({ jumlah: 10, jumlahAwal: 10 })],
    [
      mut('1', 'Linen Hutang', 10, '2027-01-01T00:00:00Z'),
      mut('2', 'Linen Retur', 10, '2027-01-02T00:00:00Z'),
      mut('3', 'Linen Retur', 10, '2027-01-02T01:00:00Z'),
      mut('4', 'Linen Hutang', 5, '2027-01-03T00:00:00Z'),
    ],
  );
  assert.equal(r.hutangJumlah, 5);
  assert.equal(r.jumlah, 5);
  assert.equal(r.status, 'Hutang');
});

test('hutang bersamaan dibatasi stok fisik awal', () => {
  const [r] = reconcileLinenDebt(
    [item({ jumlah: 0, jumlahAwal: 10 })],
    [
      mut('1', 'Linen Hutang', 10, '2027-01-01T00:00:00Z'),
      mut('2', 'Linen Hutang', 10, '2027-01-01T01:00:00Z'),
    ],
  );
  assert.equal(r.hutangJumlah, 10);
  assert.equal(r.jumlah, 0);
});

test('stok awal tidak terpotong dua kali', () => {
  const [r] = reconcileLinenDebt(
    [item({ jumlah: 6, jumlahAwal: 10, status: 'Hutang' })],
    [mut('1', 'Linen Hutang', 4, '2027-01-01T00:00:00Z')],
  );
  assert.equal(r.jumlah, 6);
  assert.equal(r.hutangJumlah, 4);
});

test('hutang lama diketahui dari selisih stok awal bisa dilunasi', () => {
  const [legacy] = reconcileLinenDebt([item({ jumlah: 6, jumlahAwal: 10, status: 'Hutang' })], []);
  assert.equal(legacy.jumlah, 6);
  assert.equal(legacy.hutangJumlah, 4);
  const [settled] = reconcileLinenDebt(
    [legacy],
    [mut('9', 'Linen Retur', 4, '2027-01-05T00:00:00Z')],
  );
  assert.equal(settled.jumlah, 10);
  assert.equal(settled.hutangJumlah, 0);
  assert.equal(settled.status, 'Retur');
  const [replay] = reconcileLinenDebt(
    [settled],
    [mut('9', 'Linen Retur', 4, '2027-01-05T00:00:00Z')],
  );
  assert.equal(replay.jumlah, 10);
});

test('hutang lama tanpa riwayat dan tanpa selisih bisa dilunasi retur', () => {
  const [legacy] = reconcileLinenDebt([item({ jumlah: 6, status: 'Hutang' })], []);
  assert.equal(legacy.hutangLegacyPending, true);
  assert.equal(legacy.status, 'Hutang');
  const [settled] = reconcileLinenDebt(
    [legacy],
    [mut('9', 'Linen Retur', 4, '2027-01-05T00:00:00Z')],
  );
  assert.equal(settled.jumlah, 10);
  assert.equal(settled.hutangLegacyPending, undefined);
  assert.equal(settled.status, 'Retur');
  const [replay] = reconcileLinenDebt(
    [settled],
    [mut('9', 'Linen Retur', 4, '2027-01-05T00:00:00Z')],
  );
  assert.equal(replay.jumlah, 10);
  assert.equal(replay.jumlahAwal, 10);
});

import { sameNameOrdinal } from './linenDebt';

test('penomoran Pilihan nama sama konsisten tabel/form walau subset kandidat', () => {
  const all = [
    { id: '1', namaLinen: 'Seprei', ukuran: 'Single' },
    { id: '2', namaLinen: 'Handuk', ukuran: 'Besar' },
    { id: '3', namaLinen: ' seprei ', ukuran: 'Double' },
    { id: '4', namaLinen: 'Seprei', ukuran: 'Single' },
  ];
  const ordinal = sameNameOrdinal(all);
  // Tabel (semua) dan form Mutasi (subset Nama+Ukuran Single: id 1 & 4)
  // memakai peta yang sama: id 4 tetap Pilihan 3 dari 3, bukan 2 dari 2.
  assert.deepEqual(ordinal.get('1'), { index: 0, total: 3 });
  assert.deepEqual(ordinal.get('3'), { index: 1, total: 3 });
  assert.deepEqual(ordinal.get('4'), { index: 2, total: 3 });
  assert.equal(ordinal.get('2'), undefined);
});
