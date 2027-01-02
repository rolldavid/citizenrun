// What the private chats of one account leave in a browser, by name. All of it can be taken away without
// loading any of the code that writes it, so the names stand here apart from that code.

/** The browser's database of one account's private chats, and the name under which one engine runs. */
const STORE_OF = 'private-chats/';
export const privateStoreName = (account: string): string => STORE_OF + account;

/** From this layout on the chats are sealed a second time, with a part of the key that only the server has. */
export const SEALED_TWICE = 3;

/** Whose private chats this browser holds, from a layout on. Rejects where it does not say. */
export async function accountsFrom(layout: number): Promise<string[]> {
  const all = await globalThis.indexedDB.databases();
  return all.flatMap(({ name = '', version = 0 }) =>
    name.startsWith(STORE_OF) && version >= layout ? [name.slice(STORE_OF.length)] : [],
  );
}

/** Whose private chats this browser holds; nobody's where it does not say. */
export const keptAccounts = (): Promise<string[]> => accountsFrom(0).catch(() => []);

/** Whether nobody can open the chats of that person here without the server, or a passkey of theirs. */
export const needsServerToOpen = (account: string): Promise<boolean> =>
  accountsFrom(SEALED_TWICE).then(
    (accounts) => accounts.includes(account),
    () => false,
  );

/** Chats that an earlier version kept for now alone: their database, one for all accounts. */
export const SESSION_STORE_NAME = 'private-chats-session';

/** The name in the tab's storage of the key to them. It holds the account: nobody else finds it. */
export const tabKeyName = (account: string): string => `${SESSION_STORE_NAME}/${account}`;

/** Where the worker keeps the wrapped key of the records, one entry for an account. */
const KEYS_DATABASE = 'protected-core';
const KEYS_TABLE = 'keys';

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
export async function dropAll(account: string, isAlone: boolean): Promise<boolean> {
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
