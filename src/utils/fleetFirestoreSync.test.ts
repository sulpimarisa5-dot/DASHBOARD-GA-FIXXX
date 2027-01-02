import assert from 'node:assert/strict';
import test from 'node:test';
import { containsBrokenBlobRef, mergeLocalFleetRecords } from './fleetFirestoreSync';

test('containsBrokenBlobRef mendeteksi ref foto gagal muat di record bersarang', () => {
  assert.equal(containsBrokenBlobRef({ photo: '__mhkn_blob__:bl_x:3' }), true);
  assert.equal(containsBrokenBlobRef({ photos: [{ data: '__mhkn_blob__:bl_y:1' }] }), true);
  assert.equal(containsBrokenBlobRef({ photo: 'data:image/png;base64,abc' }), false);
  assert.equal(containsBrokenBlobRef({ photo: '' }), false);
});

test('record lokal ber-ref rusak tidak menimpa versi server yang baik', () => {
  const serverMap = new Map([
    ['r1', { data: { id: 'r1', photo: 'data:image/png;base64,baik' }, updatedAtMs: 100, deleted: false }],
  ]);
  const reuploads = mergeLocalFleetRecords(
    serverMap as never,
    [{ id: 'r1', photo: '__mhkn_blob__:bl_x:3', updatedAtMs: 999 }],
    {
      allowAbsentReupload: true,
      isPreClear: () => false,
      isStrippedEmpty: () => false,
      isPendingDeleted: () => false,
      isKnownDeleted: () => false,
      isBrokenRef: (rec) => containsBrokenBlobRef(rec),
      cutoffMs: 0,
    },
  );
  assert.equal(reuploads.length, 0);
  assert.equal((serverMap.get('r1')?.data as { photo: string }).photo, 'data:image/png;base64,baik');
});
