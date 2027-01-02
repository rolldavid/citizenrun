import { processLocks, sqliteStore } from '@citizenrun/messaging/protected/client';
import type { DeviceStore, SqliteConnection } from '@citizenrun/messaging/protected/client';
import type { PhoneCore } from '@citizenrun/messaging/protected';

import { privateStoreName } from './kept-here';
import type { PrivateParts } from './types';

// The private chats of a phone. The encryption is a module of the app and its keys stay in the system's
// own store for them. The chats lie in one SQLite file for each account, in the folder the module gives:
// outside every backup, and closed until the phone was unlocked once.

/** What is used of a connection of expo-sqlite. */
export type PhoneDatabase = {
  execAsync: (sql: string) => Promise<void>;
  runAsync: (sql: string, values: (string | number | Uint8Array | null)[]) => Promise<unknown>;
  getAllAsync: (
    sql: string,
    values: (string | number | Uint8Array | null)[],
  ) => Promise<Record<string, unknown>[]>;
  closeAsync: () => Promise<void>;
};

export type PhoneSystem = {
  deviceClass: 'ios' | 'android';
  core: PhoneCore;
  /** The names of the files in that folder. */
  namesIn: (folder: string) => string[];
  /** A connection of its own: nobody else shares it. */
  openDatabase: (name: string, folder: string) => Promise<PhoneDatabase>;
  /** With the files SQLite keeps beside it. */
  deleteDatabase: (name: string, folder: string) => Promise<void>;
};

export type PhoneChats = {
  /** Whose private chats this phone holds. Rejects where it does not say. */
  accounts: () => Promise<string[]>;
  parts: (account: string) => PrivateParts;
  /**
   * Takes the chats of an account off this phone, once the engine that has them open has let go. Answers
   * whether nothing is left of them.
   */
  forget: (account: string) => Promise<boolean>;
};

const ENDING = '.db';
const fileOf = (account: string): string => account + ENDING;

export function phoneChats(system: PhoneSystem): PhoneChats {
  const { core, deviceClass } = system;
  // There is one page, so the lock only keeps a deletion and an engine apart.
  const locks = processLocks();

  const accounts = async (): Promise<string[]> =>
    system
      .namesIn(await core.storeDirectory())
      .flatMap((name) => (name.endsWith(ENDING) ? [name.slice(0, -ENDING.length)] : []));
  const drop = async (account: string): Promise<void> => {
    if (!(await accounts()).includes(account)) return;
    // The key first: without it whatever is left of the file is waste. An empty device erases it.
    const empty = await core.open({
      account,
      deviceClass,
      keep: 'trusted',
      records: [],
      log: null,
    });
    await empty.erase();
    await system.deleteDatabase(fileOf(account), await core.storeDirectory());
  };
  const connect = async (account: string): Promise<SqliteConnection> => {
    const folder = await core.storeDirectory();
    const database = await system.openDatabase(fileOf(account), folder);
    return {
      exec: (sql) => database.execAsync(sql),
      run: async (sql, values) => {
        await database.runAsync(sql, [...values]);
      },
      all: (sql, values) => database.getAllAsync(sql, [...values]),
      close: async (andDelete) => {
        await database.closeAsync();
        if (andDelete) await system.deleteDatabase(fileOf(account), folder);
      },
    };
  };
  const openStore = async (account: string): Promise<DeviceStore> => {
    const connection = await connect(account);
    try {
      return await sqliteStore(connection);
    } catch (error) {
      // An open connection would keep the file from being opened or taken away later.
      await connection.close(false).catch(() => undefined);
      throw error;
    }
  };

  return {
    accounts,
    parts: (account) => ({
      name: privateStoreName(account),
      deviceClass,
      runsIn: null,
      openCore: core.open,
      openStore: () => openStore(account),
      locks,
      openChannel: null,
    }),
    forget: async (account) => {
      try {
        await locks.request(
          privateStoreName(account),
          { signal: new AbortController().signal },
          () => drop(account),
        );
        return true;
      } catch {
        return false;
      }
    },
  };
}
