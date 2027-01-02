import type * as clientPackage from '@citizenrun/messaging/protected/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openOrBeginAnew } from './begin-anew';
import {
  dropTabKey,
  forgetPrivateChats,
  keptAccounts,
  privateStoreName,
  SESSION_STORE_NAME,
  tabKeyName,
} from './kept-here';
import { ownStore } from './own-store';

type Numbered = Awaited<ReturnType<typeof clientPackage.storeNumber>>;
const numbers = vi.hoisted((): { of: () => Promise<Numbered> } => ({
  of: () => Promise.resolve(null),
}));
vi.mock('@citizenrun/messaging/protected/client', async (importActual) => ({
  ...(await importActual<typeof clientPackage>()),
  storeNumber: () => numbers.of(),
}));

const ACCOUNT = 'an-account';
/** Where the worker keeps the wrapped key of the records; what is taken away stands under the same names. */
const KEYS_DATABASE = 'protected-core';
const KEYS_TABLE = 'keys';
const [worker = ''] = Object.values<string>(
  import.meta.glob('../../../../../vendor/protected-core-web/worker.mjs', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);

/** A browser's databases, as far as signing out asks for them. */
function browserWith(databases: Record<string, Record<string, Set<string>>>, version = 1) {
  const kept = new Map(Object.entries(databases));
  const soon = (settle: () => void): void => {
    setTimeout(settle, 0);
  };
  const asked = () => ({
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
  });
  const open = (name: string) => {
    const isNew = !kept.has(name);
    const tables = kept.get(name) ?? {};
    if (isNew) kept.set(name, tables);
    const request = {
      ...asked(),
      result: {
        version,
        objectStoreNames: { contains: (table: string) => Object.hasOwn(tables, table) },
        transaction: (table: string) => ({
          objectStore: () => ({
            delete: (key: string) => {
              tables[table]?.delete(key);
              const removal = asked();
              soon(() => removal.onsuccess?.());
              return removal;
            },
          }),
        }),
        close: vi.fn(),
      },
      transaction: { abort: () => kept.delete(name) },
      onupgradeneeded: null as (() => void) | null,
    };
    soon(() => {
      if (isNew) request.onupgradeneeded?.();
      if (kept.has(name)) request.onsuccess?.();
      else request.onerror?.();
    });
    return request;
  };
  const refused = new Set<string>();
  const deleteDatabase = (name: string) => {
    const request = asked();
    if (!refused.has(name)) kept.delete(name);
    soon(() => {
      if (refused.has(name)) request.onerror?.();
      else request.onsuccess?.();
    });
    return request;
  };
  return { kept, refused, indexedDB: { open, deleteDatabase } };
}

let granted: (() => Promise<boolean>)[] = [];
const removeItem = vi.fn();

function install({ indexedDB }: ReturnType<typeof browserWith>): void {
  vi.stubGlobal('indexedDB', indexedDB);
  vi.stubGlobal('sessionStorage', { removeItem });
  vi.stubGlobal('navigator', {
    locks: {
      request: (name: string, held: () => Promise<boolean>) => {
        expect(name).toBe(privateStoreName(ACCOUNT));
        return new Promise((resolve) => {
          granted.push(() => {
            const work = held();
            resolve(work);
            return work;
          });
        });
      },
    },
  });
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  granted = [];
  removeItem.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('takes the chats, those kept for now and the key of one account away, and nobody else’s', async () => {
  const browser = browserWith({
    [privateStoreName(ACCOUNT)]: { texts: new Set(['a']) },
    [privateStoreName('another')]: { texts: new Set(['b']) },
    [SESSION_STORE_NAME]: { texts: new Set(['c']) },
    [KEYS_DATABASE]: { [KEYS_TABLE]: new Set([ACCOUNT, 'another']) },
  });
  install(browser);
  void forgetPrivateChats(ACCOUNT);
  await settled();
  expect([...browser.kept.keys()].sort()).toEqual([privateStoreName('another'), KEYS_DATABASE]);
  expect(browser.kept.get(KEYS_DATABASE)?.[KEYS_TABLE]).toEqual(new Set(['another']));
  expect(removeItem).toHaveBeenCalledWith(tabKeyName(ACCOUNT));
});

it('does it again once every page has let go, for what one of them wrote on its way out', async () => {
  const browser = browserWith({});
  install(browser);
  void forgetPrivateChats(ACCOUNT);
  await settled();
  browser.kept.set(privateStoreName(ACCOUNT), {});
  browser.kept.set(KEYS_DATABASE, { [KEYS_TABLE]: new Set([ACCOUNT]) });
  await granted[0]?.();
  expect(browser.kept).toEqual(new Map([[KEYS_DATABASE, { [KEYS_TABLE]: new Set() }]]));
});

it('begins anew where the chats are of a version nobody was given, and asks nothing', async () => {
  const chats = { texts: new Set(['a']) };
  const browser = browserWith({
    [privateStoreName(ACCOUNT)]: chats,
    [SESSION_STORE_NAME]: { texts: new Set(['c']) },
    [KEYS_DATABASE]: { [KEYS_TABLE]: new Set([ACCOUNT, 'another']) },
  });
  install(browser);
  const open = vi.fn(() =>
    browser.kept.has(privateStoreName(ACCOUNT))
      ? Promise.reject(Object.assign(new Error('fixture'), { code: 'too_old' }))
      : Promise.resolve('a new store'),
  );
  await expect(openOrBeginAnew(ACCOUNT, false, open)).resolves.toBe('a new store');
  expect([...browser.kept.keys()].sort()).toEqual([SESSION_STORE_NAME, KEYS_DATABASE].sort());
  expect(browser.kept.get(KEYS_DATABASE)?.[KEYS_TABLE]).toEqual(new Set(['another']));
  // Whatever else keeps a store closed takes nothing away.
  browser.kept.set(privateStoreName(ACCOUNT), chats);
  const failing = (): Promise<never> =>
    Promise.reject(Object.assign(new Error('fixture'), { code: 'too_new' }));
  await expect(openOrBeginAnew(ACCOUNT, true, failing)).rejects.toMatchObject({ code: 'too_new' });
  expect(browser.kept.get(privateStoreName(ACCOUNT))).toBe(chats);
});

it('names whose chats are here, and nobody where the browser does not say', async () => {
  const names = [privateStoreName(ACCOUNT), KEYS_DATABASE, SESSION_STORE_NAME, undefined];
  vi.stubGlobal('indexedDB', { databases: () => Promise.resolve(names.map((name) => ({ name }))) });
  expect(await keptAccounts()).toEqual([ACCOUNT]);
  vi.stubGlobal('indexedDB', {});
  expect(await keptAccounts()).toEqual([]);
});

describe('the number by which the server knows the chats here', () => {
  const ALL = 3;
  const holding = (...names: [string, number][]): void => {
    vi.stubGlobal('indexedDB', {
      databases: () => Promise.resolve(names.map(([name, version]) => ({ name, version }))),
    });
  };
  beforeEach(() => {
    numbers.of = () => Promise.resolve({ store: 'the-number', version: 1, passkeys: [] });
  });

  it('is asked of the chats of that person alone, and only where they have one', async () => {
    holding([privateStoreName(ACCOUNT), ALL], [KEYS_DATABASE, ALL]);
    expect(await ownStore(ACCOUNT)).toBe('the-number');
    // Those of somebody else, and those that were not sealed a second time.
    expect(await ownStore('somebody-else')).toBeNull();
    holding([privateStoreName(ACCOUNT), ALL - 1]);
    expect(await ownStore(ACCOUNT)).toBeNull();
  });

  it('is none where the browser can keep nothing, or keeps nothing for anybody', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await ownStore(ACCOUNT)).toBeNull();
    holding([KEYS_DATABASE, ALL]);
    expect(await ownStore(null)).toBeNull();
  });

  it('is read from the chats themselves where the browser does not list what it holds', async () => {
    vi.stubGlobal('indexedDB', {});
    expect(await ownStore(ACCOUNT)).toBe('the-number');
    numbers.of = () => Promise.resolve(null);
    const empty = browserWith({});
    vi.stubGlobal('indexedDB', empty.indexedDB);
    expect(await ownStore(ACCOUNT)).toBeNull();
    // Nothing was made by looking.
    expect(empty.kept.size).toBe(0);
    // Those that were not sealed a second time have none.
    const before = browserWith({ [privateStoreName(ACCOUNT)]: {} }, ALL - 1);
    vi.stubGlobal('indexedDB', before.indexedDB);
    expect(await ownStore(ACCOUNT)).toBeNull();
  });

  it('is refused where the chats are there and cannot be read, also by a browser that lists nothing', async () => {
    numbers.of = () => Promise.resolve(null);
    const browser = browserWith({ [privateStoreName(ACCOUNT)]: {} }, ALL);
    vi.stubGlobal('indexedDB', browser.indexedDB);
    await expect(ownStore(ACCOUNT)).rejects.toThrow('unread');
    const refuse = (): never => {
      throw new Error('refused');
    };
    vi.stubGlobal('indexedDB', { open: refuse });
    await expect(ownStore(ACCOUNT)).rejects.toThrow('refused');
  });

  it('is never guessed', async () => {
    holding([privateStoreName(ACCOUNT), ALL]);
    await expect(ownStore(null)).rejects.toThrow();
    numbers.of = () => Promise.resolve(null);
    await expect(ownStore(ACCOUNT)).rejects.toThrow('unread');
    vi.stubGlobal('indexedDB', { databases: () => Promise.reject(new Error('refused')) });
    await expect(ownStore(ACCOUNT)).rejects.toThrow('refused');
  });
});

it('makes no database where there was none', async () => {
  const browser = browserWith({});
  install(browser);
  void forgetPrivateChats(ACCOUNT);
  await settled();
  expect(browser.kept.size).toBe(0);
});

it('says that all of it is gone once it is, and not before', async () => {
  const browser = browserWith({
    [privateStoreName(ACCOUNT)]: { texts: new Set(['a']) },
    [KEYS_DATABASE]: { [KEYS_TABLE]: new Set([ACCOUNT]) },
  });
  install(browser);
  const said = vi.fn();
  const forgotten = forgetPrivateChats(ACCOUNT).then(said);
  await settled();
  // Another page has them open still.
  expect(said).not.toHaveBeenCalled();
  await granted[0]?.();
  await forgotten;
  expect(said).toHaveBeenCalledWith(true);

  browser.refused.add(privateStoreName(ACCOUNT));
  const again = forgetPrivateChats(ACCOUNT);
  await granted[1]?.();
  expect(await again).toBe(false);
});

it('leaves chats kept for now to somebody else who is here', async () => {
  const browser = browserWith({ [SESSION_STORE_NAME]: { texts: new Set(['c']) } });
  install(browser);
  void forgetPrivateChats(ACCOUNT, false);
  await granted[0]?.();
  expect([...browser.kept.keys()]).toEqual([SESSION_STORE_NAME]);
});

it('stands a browser that refuses all of it', async () => {
  const refuse = (): never => {
    throw new Error('refused');
  };
  vi.stubGlobal('indexedDB', { open: refuse, deleteDatabase: refuse });
  vi.stubGlobal('sessionStorage', { removeItem: refuse });
  vi.stubGlobal('navigator', {});
  expect(await forgetPrivateChats(ACCOUNT)).toBe(false);
  expect(() => {
    dropTabKey(ACCOUNT);
  }).not.toThrow();
});

it('names the key as the worker that writes it does', () => {
  expect(worker).toContain(`indexedDB.open('${KEYS_DATABASE}'`);
  expect(worker).toContain(`createObjectStore('${KEYS_TABLE}')`);
  expect(worker).toContain('store.delete(account)');
});
