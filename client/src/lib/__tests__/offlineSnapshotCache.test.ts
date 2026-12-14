import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllOfflineSnapshots,
  readOfflineSnapshot,
  removeOfflineSnapshot,
  writeOfflineSnapshot,
} from '../offlineSnapshotCache';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };

  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: storage },
    configurable: true,
    writable: true,
  });

  return storage;
}

describe('offlineSnapshotCache', () => {
  let storage: ReturnType<typeof installMemoryLocalStorage>;

  beforeEach(() => {
    storage = installMemoryLocalStorage();
  });

  it('isolates snapshots strictly per userId and slot', () => {
    expect(writeOfflineSnapshot(101, 'hunter_me', { firstName: 'Amadou' })).toBe(true);
    expect(writeOfflineSnapshot(202, 'hunter_me', { firstName: 'Fatou' })).toBe(true);

    expect(readOfflineSnapshot<{ firstName: string }>(101, 'hunter_me')?.data).toEqual({
      firstName: 'Amadou',
    });
    expect(readOfflineSnapshot<{ firstName: string }>(202, 'hunter_me')?.data).toEqual({
      firstName: 'Fatou',
    });
    expect(readOfflineSnapshot(303, 'hunter_me')).toBeUndefined();
  });

  it('removes a single slot without affecting sibling slots', () => {
    writeOfflineSnapshot(42, 'hunter_me', { id: 1 });
    writeOfflineSnapshot(42, 'hunter_permits', [{ id: 9 }]);

    removeOfflineSnapshot(42, 'hunter_me');

    expect(readOfflineSnapshot(42, 'hunter_me')).toBeUndefined();
    expect(readOfflineSnapshot(42, 'hunter_permits')?.data).toEqual([{ id: 9 }]);
  });

  it('clears all scodi_snap_v1 entries while preserving unrelated localStorage keys', () => {
    storage.setItem('scodi_theme_pref', 'dark');
    storage.setItem('token', 'keep-me');
    writeOfflineSnapshot(1, 'hunter_me', { id: 1 });
    writeOfflineSnapshot(2, 'guide_lite', { id: 2 });

    clearAllOfflineSnapshots();

    expect(readOfflineSnapshot(1, 'hunter_me')).toBeUndefined();
    expect(readOfflineSnapshot(2, 'guide_lite')).toBeUndefined();
    expect(storage.getItem('scodi_theme_pref')).toBe('dark');
    expect(storage.getItem('token')).toBe('keep-me');
  });

  it('rejects oversized entries safely (> 180 KB) and handles corrupt JSON gracefully', () => {
    const oversized = 'x'.repeat(200_000);
    expect(writeOfflineSnapshot(7, 'hunter_avatar', oversized)).toBe(false);
    expect(readOfflineSnapshot(7, 'hunter_avatar')).toBeUndefined();

    storage.setItem('scodi_snap_v1:7:corrupt', '{not-json');
    expect(readOfflineSnapshot(7, 'corrupt')).toBeUndefined();
  });

  it('ignores null/undefined userId or data cleanly', () => {
    expect(writeOfflineSnapshot(null, 'hunter_me', { id: 1 })).toBe(false);
    expect(writeOfflineSnapshot(1, 'hunter_me', null)).toBe(false);
    expect(readOfflineSnapshot(undefined, 'hunter_me')).toBeUndefined();
  });
});
