import { useEffect, useRef } from 'react';
import { DATA_MUTATED_EVENT } from './localErpStore';
import { KV_UPDATED_EVENT, REMOTE_SYNC_EVENT } from './realtimeSync';

/**
 * Sumber perubahan yang berasal dari perangkat/tab lain. Save lokal di tab
 * ini (source nama slice/koleksi) sengaja tidak ikut: komponen yang
 * menyimpan sudah memperbarui state-nya sendiri, dan me-load ulang dari
 * event lokal bisa menimpa form yang sedang diisi.
 * 'storage-remote' = tab lain menyimpan DB utama ke localStorage
 * (lihat listener storage di localErpStore).
 */
export const REMOTE_DATA_SOURCES = new Set([
  'firestore-remote',
  'broadcast-remote',
  'storage-remote',
]);

const EXCLUDED_STORAGE_KEY_PARTS = [
  'offline_sync_queue',
  'queue_persist_error',
  'active_session',
  'device_id',
  'kv_record_baselines',
  'stripped_records',
  'uploaded_blobs',
  'standalone_db_backup',
  'standalone_db_corrupt',
  'stripped_rich_meta',
];

/**
 * Whitelist key localStorage yang berarti data berubah dari tab lain.
 * Key aplikasi memakai awalan 'mhkn_' (bukan 'mhkn-ga'); marker pendamping
 * (__updatedAtMs/__deletedIds) dan key antrean/sesi/baseline dikecualikan
 * agar refresh tidak terpicu oleh bookkeeping sinkronisasi sendiri.
 */
export function isRemoteStorageKey(key: string | null): boolean {
  if (!key) return true; // localStorage.clear() dari tab lain
  if (!key.startsWith('mhkn_')) return false;
  if (key.endsWith('__updatedAtMs') || key.endsWith('__deletedIds')) return false;
  return !EXCLUDED_STORAGE_KEY_PARTS.some((part) => key.includes(part));
}

export interface UseRemoteRefreshOptions {
  /**
   * Guard form terbuka / editan belum tersimpan. Bila false saat perubahan
   * remote tiba, refresh ditunda (bukan dibuang) dan dicoba lagi berkala
   * sampai guard lolos, misalnya setelah form ditutup/disimpan.
   */
  canRefresh?: () => boolean;
  debounceMs?: number;
  /** Key KV (localStorage tersinkron Firestore) yang relevan untuk panel ini. */
  kvKeys?: string[];
  /** Bila diisi, event storage hanya untuk key ini; bila kosong, whitelist mhkn_. */
  storageKeys?: string[];
  /** Source DATA_MUTATED lokal tambahan yang tetap harus me-refresh panel ini. */
  extraSources?: string[];
  /** Refresh juga saat jendela kembali fokus / tab kembali terlihat. */
  includeFocus?: boolean;
}

/**
 * Refresh data panel aktif saat ada perubahan dari perangkat/tab lain,
 * tanpa remount komponen (state form/filter/pagination dipertahankan).
 * Mendengarkan: DATA_MUTATED remote, REMOTE_SYNC, KV_UPDATED (bila kvKeys),
 * storage antar-tab (whitelist mhkn_), focus, dan visibilitychange.
 * Semua pemicu di-debounce menjadi satu kali refresh.
 */
export function useRemoteRefresh(
  refresh: () => void | Promise<void>,
  options: UseRemoteRefreshOptions = {},
): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setInterval> | null = null;
    let pending = false;

    const runIfAllowed = () => {
      const canRefresh = optionsRef.current.canRefresh;
      if (canRefresh && !canRefresh()) {
        // Form sedang terbuka/berisi editan: tunda, coba lagi berkala.
        pending = true;
        if (!retryTimer) {
          retryTimer = setInterval(() => {
            if (!pending) return;
            const guard = optionsRef.current.canRefresh;
            if (!guard || guard()) {
              pending = false;
              if (retryTimer) clearInterval(retryTimer);
              retryTimer = null;
              void refreshRef.current();
            }
          }, 1500);
        }
        return;
      }
      pending = false;
      void refreshRef.current();
    };

    const schedule = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runIfAllowed, optionsRef.current.debounceMs ?? 350);
    };

    const onDataMutated = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source ?? '';
      if (REMOTE_DATA_SOURCES.has(source) || optionsRef.current.extraSources?.includes(source)) {
        schedule();
      }
    };
    const onRemoteSync = () => schedule();
    const onKvUpdated = (e: Event) => {
      const kvKeys = optionsRef.current.kvKeys;
      if (!kvKeys || kvKeys.length === 0) return;
      const keys = (e as CustomEvent<{ keys?: string[] }>).detail?.keys ?? [];
      if (keys.some((k) => kvKeys.includes(k))) schedule();
    };
    const onStorage = (e: StorageEvent) => {
      const storageKeys = optionsRef.current.storageKeys;
      if (storageKeys && storageKeys.length > 0) {
        if (!e.key || storageKeys.includes(e.key)) schedule();
        return;
      }
      if (isRemoteStorageKey(e.key)) schedule();
    };
    const onFocus = () => {
      if (optionsRef.current.includeFocus !== false) schedule();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onFocus();
    };

    window.addEventListener(DATA_MUTATED_EVENT, onDataMutated);
    window.addEventListener(REMOTE_SYNC_EVENT, onRemoteSync);
    window.addEventListener(KV_UPDATED_EVENT, onKvUpdated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (retryTimer) clearInterval(retryTimer);
      window.removeEventListener(DATA_MUTATED_EVENT, onDataMutated);
      window.removeEventListener(REMOTE_SYNC_EVENT, onRemoteSync);
      window.removeEventListener(KV_UPDATED_EVENT, onKvUpdated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
