// What the private chats of one account leave in a browser, by name. All of it can be taken away without
// loading any of the code that writes it, so the names stand here apart from that code.

/** The browser's database of one account's private chats, and the name under which one engine runs. */
const STORE_OF = 'private-chats/';
export const privateStoreName = (account: string): string => STORE_OF + account;

/** Whose private chats this browser holds; nobody's where it does not say. */
export async function keptAccounts(): Promise<string[]> {
  try {
    const names = (await globalThis.indexedDB.databases()).map(({ name = '' }) => name);
    return names.flatMap((name) =>
      name.startsWith(STORE_OF) ? [name.slice(STORE_OF.length)] : [],
    );
  } catch {
    return [];
  }
}

/** From this layout on the chats are sealed a second time, with a part of the key that only the server has. */
const SEALED_TWICE = 3;

/** Whether nobody can open the chats of that person here without the server, or a passkey of theirs. */
export async function needsServerToOpen(account: string): Promise<boolean> {
  try {
    const all = await globalThis.indexedDB.databases();
    const own = all.find(({ name }) => name === privateStoreName(account));
    return (own?.version ?? 0) >= SEALED_TWICE;
  } catch {
    return false;
  }
}

/**
 * The number by which the server knows the chats of that person here; null where it knows none of them. Without
 * a person only the null can be told. Rejects where the browser does not say what it holds.
 */
export async function ownStore(account: string | null): Promise<string | null> {
  const { indexedDB } = globalThis as { indexedDB?: Partial<IDBFactory> & IDBFactory };
  // Nothing can be kept there.
  if (indexedDB === undefined) return null;
  const mayList = typeof indexedDB.databases === 'function';
  const numbered = mayList
    ? (await indexedDB.databases()).filter(
        ({ name = '', version = 0 }) => name.startsWith(STORE_OF) && version >= SEALED_TWICE,
      )
    : null;
  if (numbered?.length === 0) return null;
  if (account === null) throw new Error('whose');
  const name = privateStoreName(account);
  if (numbered?.some((one) => one.name === name) === false) return null;
  // Only what opens the chats can read it, and no page loads that before there is something to read.
  const { storeNumber } = await import('@citizenrun/messaging/protected/client');
  const held = await storeNumber({ factory: indexedDB }, name);
  // There is one, and it could not be read.
  if (held === null && numbered !== null) throw new Error('unread');
  return held?.store ?? null;
}

/** Chats that an earlier version kept for now alone: their database, one for all accounts. */
export const SESSION_STORE_NAME = 'private-chats-session';

/** The name in the tab's storage of the key to them. It holds the account: nobody else finds it. */
export const tabKeyName = (account: string): string => `${SESSION_STORE_NAME}/${account}`;

/** Where the worker keeps the wrapped key of the records, one entry for an account. */
export const KEYS_DATABASE = 'protected-core';
export const KEYS_TABLE = 'keys';

/** Resolves once what was asked of the browser is done; rejects where it refuses. */
function done(asked: IDBRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    asked.onsuccess = () => {
      resolve();
    };
    asked.onerror = () => {
      reject(new Error('refused'));
    };
  });
}

async function dropDatabase(name: string): Promise<void> {
  await done(globalThis.indexedDB.deleteDatabase(name));
}

async function dropKey(account: string): Promise<void> {
  const opening = globalThis.indexedDB.open(KEYS_DATABASE);
  // There was none: the opening is taken back, and none is made.
  const isNone = new Promise<true>((resolve) => {
    opening.onupgradeneeded = () => {
      opening.transaction?.abort();
      resolve(true);
    };
  });
  if ((await Promise.race([isNone, done(opening)])) === true) return;
  const database = opening.result;
  try {
    if (database.objectStoreNames.contains(KEYS_TABLE)) {
      await done(
        database.transaction(KEYS_TABLE, 'readwrite').objectStore(KEYS_TABLE).delete(account),
      );
    }
  } finally {
    database.close();
  }
}

const quietly = (work: () => void): void => {
  try {
    work();
  } catch {
    // A browser that refuses its stores has nothing of the chats in them.
  }
};

/** The key of chats kept for now. Without it the rows of that session cannot be read by anybody. */
export function dropTabKey(account: string): void {
  quietly(() => {
    globalThis.sessionStorage.removeItem(tabKeyName(account));
  });
}

/** Whether all of it is gone. Each part goes by itself: one the browser refuses keeps no other. */
async function dropAll(account: string, isAlone: boolean): Promise<boolean> {
  dropTabKey(account);
  const parts = [
    () => dropDatabase(privateStoreName(account)),
    ...(isAlone ? [() => dropDatabase(SESSION_STORE_NAME)] : []),
    () => dropKey(account),
  ];
  const ends = await Promise.allSettled(parts.map(async (part) => part()));
  return ends.every(({ status }) => status === 'fulfilled');
}

/**
 * Opens a store of private chats. One from before the first version anybody was given cannot be read any
 * more: it is taken away with its keys, and the chats begin here as on a new device. `isAlone` as below.
 */
export async function openOrBeginAnew<Store>(
  account: string,
  isAlone: boolean,
  open: () => Promise<Store>,
): Promise<Store> {
  try {
    return await open();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'too_old') throw error;
    await dropAll(account, isAlone);
    return open();
  }
}

/**
 * Takes the private chats of an account out of this browser: at once, and again when every page that
 * had them open has let go, for what one of them still wrote on its way out. The browser grants the
 * name in turn, so whoever opens private chats after this waits for the second time and loses nothing.
 * Answers whether all of it is gone. `isAlone`: chats kept for now are nobody else's either.
 */
export async function forgetPrivateChats(account: string, isAlone = true): Promise<boolean> {
  const first = dropAll(account, isAlone);
  try {
    return await globalThis.navigator.locks.request(privateStoreName(account), () =>
      dropAll(account, isAlone),
    );
  } catch {
    return first;
  }
}
