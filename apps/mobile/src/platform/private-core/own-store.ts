// In a part of its own: only whoever ends other sessions asks for it, and no page loads it before.
import { SEALED_TWICE, accountsFrom, keptAccounts, privateStoreName } from './kept-here';

/** Where the store of the chats keeps the number it is to get, as the package that writes it names it. */
const KEYS = 'keys';
const NEXT = 'next';

function done<T>(asked: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    asked.onsuccess = () => {
      resolve(asked.result);
    };
    asked.onerror = () => {
      reject(new Error('unread'));
    };
  });
}

/**
 * The layout of that person's chats here, 0 where there are none, and the number they are to get, which they
 * have before the server hears of it. Makes no database and changes none. Rejects where the browser does not say.
 */
async function chatsHere(account: string): Promise<{ layout: number; next: string | null }> {
  const opening = globalThis.indexedDB.open(privateStoreName(account));
  const isNone = new Promise<null>((resolve) => {
    // There was none: the opening is taken back, and none is made.
    opening.onupgradeneeded = () => {
      opening.transaction?.abort();
      resolve(null);
    };
  });
  const database = await Promise.race([isNone, done(opening)]);
  if (database === null) return { layout: 0, next: null };
  try {
    return { layout: database.version, next: await numberToGet(database).catch(() => null) };
  } finally {
    database.close();
  }
}

async function numberToGet(database: IDBDatabase): Promise<string | null> {
  const held = (await done(
    database.transaction(KEYS, 'readonly').objectStore(KEYS).get(NEXT) as IDBRequest<unknown>,
  )) as { store?: unknown } | undefined;
  return typeof held?.store === 'string' ? held.store : null;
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
  if (account === null) {
    if (accounts?.length === 0) return null;
    throw new Error('whose');
  }
  if (accounts?.includes(account) === false) {
    if (!(await keptAccounts()).includes(account)) return null;
    // The server leaves those of this session open where nothing is said of them (D-1265).
    const there = await chatsHere(account).catch(() => null);
    if (there === null || there.layout < SEALED_TWICE) return there?.next ?? null;
  }
  // Only what opens the chats can read it, and no page loads that before there is something to read.
  const { storeNumber } = await import('@citizenrun/messaging/protected/client');
  const held = await storeNumber({ factory: indexedDB }, privateStoreName(account));
  if (held !== null) return held.store;
  const there = accounts === null ? await chatsHere(account) : null;
  // There is one, and it could not be read.
  if (there === null || there.layout >= SEALED_TWICE) throw new Error('unread');
  return there.next;
}
