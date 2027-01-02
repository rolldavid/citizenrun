import type { OpenInput, PhoneCore } from '@citizenrun/messaging/protected';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { phoneChats } from './phone';
import type { PhoneSystem } from './phone';

const ADA = '01890000-0000-7000-8000-000000004101';
const BEN = '01890000-0000-7000-8000-000000004102';
const ROW = { key: 'a', group: 'g', order: 1, bytes: Uint8Array.of(1, 2, 3) };

const FOLDER = '/phone/Application Support/protected';

/** The files of the phone by their name, each with what the store has written into it. */
type Database = { version: number; rows: Map<string, Record<string, unknown>> };
let files: Map<string, Database>;
let steps: string[];
let refusesKeys: boolean;

beforeEach(() => {
  files = new Map();
  steps = [];
  refusesKeys = false;
});

/**
 * A phone whose SQLite knows no more than these tests need: the package tries its store against a real
 * one. Its core does nothing but erase its key.
 */
function phone(change: Partial<PhoneSystem> = {}) {
  const open = vi.fn((input: OpenInput) =>
    Promise.resolve({
      erase: () => {
        if (refusesKeys) return Promise.reject(new Error('keys_unavailable'));
        steps.push(`key of ${input.account}`);
        return Promise.resolve();
      },
    }),
  );
  return phoneChats({
    deviceClass: 'ios',
    core: { open, storeDirectory: () => Promise.resolve(FOLDER) } as unknown as PhoneCore,
    namesIn: (folder) => (folder === FOLDER ? [...files.keys()] : []),
    openDatabase: (name) => {
      const database = files.get(name) ?? { version: 0, rows: new Map() };
      files.set(name, database);
      return Promise.resolve({
        execAsync: (sql) => {
          const version = /user_version = (\d+)/.exec(sql)?.[1];
          if (version !== undefined) database.version = Number(version);
          return Promise.resolve();
        },
        runAsync: (_sql, [kind, key, part, place, bytes]) => {
          database.rows.set(`${String(kind)}/${String(key)}`, { kind, key, part, place, bytes });
          return Promise.resolve();
        },
        getAllAsync: (sql, [kind, key]) => {
          if (sql.includes('user_version')) {
            return Promise.resolve([{ user_version: database.version }]);
          }
          const row = database.rows.get(`${String(kind)}/${String(key)}`);
          return Promise.resolve(row === undefined ? [] : [row]);
        },
        closeAsync: () => Promise.resolve(),
      });
    },
    deleteDatabase: (name) => {
      steps.push(`file ${name}`);
      files.delete(name);
      return Promise.resolve();
    },
    ...change,
  });
}

describe('the private chats of a phone', () => {
  it('keeps them in a file for each account, and finds them again', async () => {
    const chats = phone();
    expect(await chats.accounts()).toEqual([]);
    const store = await chats.parts(ADA).openStore();
    await store.write([{ table: 'chats', key: ROW.key, row: ROW }]);
    expect(await chats.accounts()).toEqual([ADA]);
    await store.close();
    const again = await chats.parts(ADA).openStore();
    expect(await again.get('chats', 'a')).toEqual(ROW);
    await again.close();
    const other = await chats.parts(BEN).openStore();
    expect(await other.get('chats', 'a')).toBeNull();
    await other.close();
  });

  it('says what it is, and shares its engine with nobody', () => {
    expect(phone().parts(ADA)).toMatchObject({
      deviceClass: 'ios',
      runsIn: null,
      openChannel: null,
    });
  });

  it('takes the key before the file, and those of nobody else', async () => {
    const chats = phone();
    for (const person of [ADA, BEN]) await (await chats.parts(person).openStore()).close();
    expect(await chats.forget(ADA)).toBe(true);
    expect(steps).toEqual([`key of ${ADA}`, `file ${ADA}.db`]);
    expect(await chats.accounts()).toEqual([BEN]);
    // Nothing is left: no key is made for it only to be erased.
    expect(await chats.forget(ADA)).toBe(true);
    expect(steps).toHaveLength(2);
  });

  it('says so where the phone keeps the key, and takes both the next time', async () => {
    const chats = phone();
    await (await chats.parts(ADA).openStore()).close();
    refusesKeys = true;
    expect(await chats.forget(ADA)).toBe(false);
    expect(await chats.accounts()).toEqual([ADA]);
    refusesKeys = false;
    expect(await chats.forget(ADA)).toBe(true);
    expect(await chats.accounts()).toEqual([]);
  });

  it('waits for the engine that has them open', async () => {
    const chats = phone();
    const { locks, name, openStore } = chats.parts(ADA);
    let letGo = (): void => undefined;
    const engine = locks.request(name, { signal: new AbortController().signal }, async () => {
      const store = await openStore();
      await new Promise<void>((resolve) => {
        letGo = resolve;
      });
      await store.close();
    });
    await vi.waitFor(async () => {
      expect(await chats.accounts()).toEqual([ADA]);
    });
    const gone = chats.forget(ADA);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(steps).toEqual([]);
    letGo();
    await engine;
    expect(await gone).toBe(true);
    expect(await chats.accounts()).toEqual([]);
  });

  it('lets go of a file that it cannot read, and keeps it', async () => {
    const closeAsync = vi.fn(() => Promise.resolve());
    const chats = phone({
      openDatabase: (name) => {
        files.set(name, { version: 999, rows: new Map() });
        return Promise.resolve({
          execAsync: () => Promise.resolve(),
          runAsync: () => Promise.resolve(),
          getAllAsync: () => Promise.resolve([{ user_version: 999 }]),
          closeAsync,
        });
      },
    });
    await expect(chats.parts(ADA).openStore()).rejects.toMatchObject({ code: 'too_new' });
    expect(closeAsync).toHaveBeenCalledTimes(1);
    expect(await chats.accounts()).toEqual([ADA]);
  });
});
