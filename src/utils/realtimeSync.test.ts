import assert from 'node:assert/strict';
import test from 'node:test';
import {
  containsUnresolvedBlobRef,
  listenerRetryDelayMs,
  mapWithConcurrency,
} from './realtimeSync';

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
