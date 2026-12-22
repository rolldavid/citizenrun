import { PlatformError } from '@/platform/shared';
import { storage } from '@/platform/storage';
import type { StorageEntries, StorageKey } from '@/platform/storage';

export type StoredRead<K extends StorageKey> =
  { hydrated: true; value: StorageEntries[K] | null } | { hydrated: false };

/** Reads a key; `hydrated: false` while the device store has not loaded. Any other error is rethrown. */
export function readStored<K extends StorageKey>(key: K): StoredRead<K> {
  try {
    return { hydrated: true, value: storage.get(key) };
  } catch (error) {
    if (error instanceof PlatformError && error.code === 'storage.not_hydrated') {
      return { hydrated: false };
    }
    throw error;
  }
}
