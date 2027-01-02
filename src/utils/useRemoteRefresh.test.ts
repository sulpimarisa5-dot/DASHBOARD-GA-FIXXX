import assert from 'node:assert/strict';
import test from 'node:test';
import { isRemoteStorageKey, REMOTE_DATA_SOURCES } from './useRemoteRefresh';

test('storage-remote termasuk sumber remote yang me-refresh panel', () => {
  assert.equal(REMOTE_DATA_SOURCES.has('storage-remote'), true);
  assert.equal(REMOTE_DATA_SOURCES.has('firestore-remote'), true);
  assert.equal(REMOTE_DATA_SOURCES.has('broadcast-remote'), true);
  assert.equal(REMOTE_DATA_SOURCES.has('parkingMembers'), false);
});

test('whitelist storage memakai awalan mhkn_ dan mengecualikan bookkeeping', () => {
  assert.equal(isRemoteStorageKey('mhkn_ga_standalone_db_v1'), true);
  assert.equal(isRemoteStorageKey('mhkn_kulkas_cleaning_card_v2_2027'), true);
  assert.equal(isRemoteStorageKey('mhkn_ga_gsheets_config_v1'), true);
  assert.equal(isRemoteStorageKey(null), true);
  assert.equal(isRemoteStorageKey('mhkn-ga-standalone-db'), false);
  assert.equal(isRemoteStorageKey('mhkn_ga_offline_sync_queue_v1'), false);
  assert.equal(isRemoteStorageKey('mhkn_ga_active_session_v1'), false);
  assert.equal(isRemoteStorageKey('mhkn_ga_device_id_v1'), false);
  assert.equal(isRemoteStorageKey('mhkn_ga_gsheets_config_v1__updatedAtMs'), false);
  assert.equal(isRemoteStorageKey('lainnya'), false);
});
