// In a part of its own: only whoever ends other sessions asks for it, and no page loads it before.
import { SEALED_TWICE, accountsFrom, privateStoreName } from './kept-here';

/**
 * The layout of that person's chats here, 0 where there are none, for a browser that does not list what it
 * holds. Makes no database and changes none. Rejects where the browser does not say.
 */
async function layoutOf(account: string): Promise<number> {
  const opening = globalThis.indexedDB.open(privateStoreName(account));
  return new Promise((resolve, reject) => {
    // There was none: the opening is taken back, and none is made.
    opening.onupgradeneeded = () => {
      opening.transaction?.abort();
      resolve(0);
    };
    opening.onsuccess = () => {
      const { version } = opening.result;
      opening.result.close();
      resolve(version);
    };
    opening.onerror = () => {
      reject(new Error('unread'));
    };
  });
}

/**
 * The number by which the server knows the chats of that person here; null where it knows none of them. Without
 * a person only the null can be told. Rejects where the browser does not say what it holds.
 */
export async function ownStore(account: string | null): Promise<string | null> {
  const { indexedDB } = globalThis as { indexedDB?: Partial<IDBFactory> & IDBFactory };
  // Nothing can be kept there.
  if (indexedDB === undefined) return null;
  // Not every browser lists what it holds.
  const accounts =
    typeof indexedDB.databases === 'function' ? await accountsFrom(SEALED_TWICE) : null;
  if (accounts?.length === 0) return null;
  if (account === null) throw new Error('whose');
  if (accounts?.includes(account) === false) return null;
  // Only what opens the chats can read it, and no page loads that before there is something to read.
  const { storeNumber } = await import('@citizenrun/messaging/protected/client');
  const held = await storeNumber({ factory: indexedDB }, privateStoreName(account));
  if (held !== null) return held.store;
  // There is one, and it could not be read.
  if (accounts !== null || (await layoutOf(account)) >= SEALED_TWICE) throw new Error('unread');
  return null;
}
