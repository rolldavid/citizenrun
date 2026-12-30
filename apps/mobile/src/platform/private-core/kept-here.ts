// What the private chats of one account leave in a browser, by name. Signing out takes all of it away
// without loading any of the code that writes it, so the names stand here apart from that code.

/** The browser's database of one account's private chats, and the name under which one engine runs. */
export const privateStoreName = (account: string): string => `private-chats/${account}`;

/** Chats that are kept for now alone: their database, one for all accounts. */
export const SESSION_STORE_NAME = 'private-chats-session';

/** The name in the tab's storage of the key to them. It holds the account: nobody else finds it. */
export const tabKeyName = (account: string): string => `${SESSION_STORE_NAME}/${account}`;

/** Where the worker keeps the wrapped key of the records, one entry for an account. */
export const KEYS_DATABASE = 'protected-core';
export const KEYS_TABLE = 'keys';

function dropKey(account: string): void {
  const opening = globalThis.indexedDB.open(KEYS_DATABASE);
  // There was none: the opening is taken back, and none is made.
  opening.onupgradeneeded = () => opening.transaction?.abort();
  opening.onsuccess = () => {
    const database = opening.result;
    try {
      if (database.objectStoreNames.contains(KEYS_TABLE)) {
        database.transaction(KEYS_TABLE, 'readwrite').objectStore(KEYS_TABLE).delete(account);
      }
    } finally {
      // It closes once the entry is gone.
      database.close();
    }
  };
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

function dropAll(account: string): void {
  dropTabKey(account);
  quietly(() => {
    globalThis.indexedDB.deleteDatabase(privateStoreName(account));
  });
  quietly(() => {
    globalThis.indexedDB.deleteDatabase(SESSION_STORE_NAME);
  });
  quietly(() => {
    dropKey(account);
  });
}

/**
 * Takes the private chats of an account out of this browser: at once, and again when every page that
 * had them open has let go, for what one of them still wrote on its way out. The browser grants the
 * name in turn, so whoever opens private chats after this waits for the second time and loses nothing.
 */
export function forgetPrivateChats(account: string): void {
  dropAll(account);
  quietly(() => {
    globalThis.navigator.locks
      .request(privateStoreName(account), () => {
        dropAll(account);
      })
      .catch(() => undefined);
  });
}
