// Rekonsiliasi stok/hutang linen dari gabungan riwayat mutasi antar
// perangkat. Prinsipnya berurutan (sekuensial), bukan jumlah mentah
// Hutang - Retur:
//
// - Retur berlebih / retur ganda bersamaan tidak menjadi "kredit" negatif
//   yang memakan hutang baru berikutnya: hutang tersisa tidak pernah di
//   bawah 0 pada setiap langkah.
// - Hutang bersamaan dari dua perangkat tidak melebihi stok fisik awal
//   (jumlahAwal): hutang tersisa tidak pernah di atas jumlahAwal, stok
//   tidak pernah negatif dan tidak terpotong dua kali.
// - Record lama berstatus Hutang tanpa riwayat mutasi tetap bisa
//   dilunasi: bila jumlahAwal > jumlah, selisihnya adalah hutang lama
//   yang diketahui (stok awal sudah terpotong sekali, tidak dipotong
//   lagi); bila selisih tidak diketahui, retur pertama yang melebihi
//   hutang tercatat melunasi hutang lama itu sebesar jumlah retur
//   tersebut dan memulihkan stok sejumlah itu.
// - Serah Terima Harian dan Peminjaman tidak mengubah stok/hutang.

export interface LinenDebtItem {
  id: string;
  jumlah?: number;
  jumlahAwal?: number;
  hutangJumlah?: number;
  /** Hutang lama yang diketahui saat pertama kali disimpulkan (baseline). */
  hutangLegacyJumlah?: number;
  /** Baseline: record lama Hutang tanpa riwayat, jumlah hutang tak diketahui. */
  hutangLegacyTanpaRiwayat?: boolean;
  /** Turunan: hutang lama tanpa riwayat masih belum dilunasi retur. */
  hutangLegacyPending?: boolean;
  /** Stok yang sudah dipulihkan retur pelunasan hutang lama (agar
   *  rekonsiliasi ulang tidak memulihkan stok yang sama dua kali). */
  hutangLegacyRestoredJumlah?: number;
  status: 'Tersedia' | 'Hutang' | 'Retur';
}

export interface LinenDebtMutation {
  id: string;
  linenId: string;
  jenisMutasi: string;
  jumlah: number;
  tanggal?: string;
  createdAt?: string;
}

export const isLinenHutangJenis = (jenis: string) => jenis.includes('Hutang');
export const isLinenReturJenis = (jenis: string) => jenis.includes('Retur');

function pcs(value: number | undefined): number | undefined {
  const n = Number(value);
  return value !== undefined && Number.isFinite(n) ? Math.trunc(n) : undefined;
}

function mutationQty(m: LinenDebtMutation): number {
  const n = Number(m.jumlah);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

// Urutan kejadian sebenarnya: waktu simpan (createdAt) lebih dulu, lalu
// tanggal mutasi, lalu id agar stabil antar perangkat.
function compareMutations(a: LinenDebtMutation, b: LinenDebtMutation): number {
  return (
    String(a.createdAt || a.tanggal || '').localeCompare(String(b.createdAt || b.tanggal || '')) ||
    String(a.tanggal || '').localeCompare(String(b.tanggal || '')) ||
    String(a.id || '').localeCompare(String(b.id || ''))
  );
}

export function reconcileLinenDebt<T extends LinenDebtItem>(
  items: T[],
  mutations: LinenDebtMutation[],
): T[] {
  const byLinen = new Map<string, LinenDebtMutation[]>();
  for (const m of mutations) {
    if (!m.linenId) continue;
    if (!isLinenHutangJenis(m.jenisMutasi || '') && !isLinenReturJenis(m.jenisMutasi || '')) continue;
    byLinen.set(m.linenId, [...(byLinen.get(m.linenId) ?? []), m]);
  }
  for (const list of byLinen.values()) list.sort(compareMutations);

  return items.map((item) => {
    const list = byLinen.get(item.id) ?? [];
    const storedJumlah = pcs(item.jumlah);
    const storedAwal = pcs(item.jumlahAwal);

    // Baseline hutang lama: pakai yang sudah tersimpan; simpulkan sekali
    // hanya bila belum ada baseline dan belum ada riwayat hutang/retur.
    let legacyKnown = pcs(item.hutangLegacyJumlah);
    let legacyUnknown = item.hutangLegacyTanpaRiwayat === true;
    if (legacyKnown === undefined && !legacyUnknown && list.length === 0 && item.status === 'Hutang') {
      const diff =
        storedAwal !== undefined && storedJumlah !== undefined ? storedAwal - storedJumlah : 0;
      if (diff > 0) legacyKnown = diff;
      else legacyUnknown = true;
    }
    legacyKnown = Math.max(0, legacyKnown ?? 0);

    // Stok awal fisik. Bila belum tercatat, turunkan sekali dari stok
    // tersimpan + hutang tersisa sekuensial (stok tersimpan adalah sisa
    // setelah potongan sekali), bukan dari net mentah yang bisa negatif
    // karena retur berlebih.
    // jumlahAwal tersimpan sudah termasuk stok pulihan hutang lama;
    // kurangi dulu agar pemutaran ulang mutasi tidak menambahnya lagi.
    const restoredStored = Math.max(0, pcs(item.hutangLegacyRestoredJumlah) ?? 0);
    let base = storedAwal !== undefined ? storedAwal - restoredStored : undefined;
    if (base === undefined && storedJumlah !== undefined) {
      let probe = legacyKnown;
      for (const m of list) {
        probe = isLinenHutangJenis(m.jenisMutasi)
          ? probe + mutationQty(m)
          : Math.max(0, probe - mutationQty(m));
      }
      base = storedJumlah - restoredStored + probe;
    }

    let outstanding = legacyKnown;
    let legacyPending = legacyUnknown;
    let legacyRestored = 0;
    let hasRetur = false;
    for (const m of list) {
      const qty = mutationQty(m);
      if (isLinenHutangJenis(m.jenisMutasi)) {
        // Cap fisik: hutang bersamaan tidak melebihi stok awal.
        outstanding = base !== undefined ? Math.min(base, outstanding + qty) : outstanding + qty;
      } else {
        hasRetur = true;
        const applied = Math.min(outstanding, qty);
        outstanding -= applied;
        const excess = qty - applied;
        if (excess > 0 && legacyPending) {
          // Retur pertama melunasi hutang lama tanpa riwayat sebesar
          // kelebihannya dan memulihkan stok fisik sejumlah itu.
          legacyPending = false;
          legacyRestored = excess;
          if (base !== undefined) base += excess;
        }
        // Kelebihan retur lain dibuang: tidak memakan hutang berikutnya.
      }
    }

    const jumlah = base !== undefined ? Math.max(0, base - outstanding) : item.jumlah;
    const status: T['status'] =
      outstanding > 0 || legacyPending
        ? 'Hutang'
        : hasRetur && (item.status === 'Hutang' || item.status === 'Retur' || legacyKnown > 0 || legacyUnknown)
          ? 'Retur'
          : item.status;

    const next: T = {
      ...item,
      jumlah,
      jumlahAwal: base,
      hutangJumlah: outstanding,
      hutangLegacyJumlah: legacyKnown > 0 ? legacyKnown : item.hutangLegacyJumlah,
      hutangLegacyTanpaRiwayat: legacyUnknown || undefined,
      hutangLegacyPending: legacyPending || undefined,
      hutangLegacyRestoredJumlah: legacyRestored > 0 ? legacyRestored : undefined,
      status,
    };
    return JSON.stringify(next) === JSON.stringify(item) ? item : next;
  });
}

// Penomoran Pilihan kanonik untuk record bernama sama: satu sumber untuk
// tabel, form Mutasi, dan form Audit, mengikuti urutan daftar terdaftar
// (effectiveLinens) tanpa terpengaruh filter/pencarian/subset kandidat.
export function sameNameOrdinal<T extends { id: string; namaLinen: string }>(items: T[]): Map<string, { index: number; total: number }> {
  const groups = new Map<string, string[]>();
  for (const item of items) {
    const key = item.namaLinen.trim().toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), item.id]);
  }
  const map = new Map<string, { index: number; total: number }>();
  for (const ids of groups.values()) {
    if (ids.length > 1) ids.forEach((id, index) => map.set(id, { index, total: ids.length }));
  }
  return map;
}
