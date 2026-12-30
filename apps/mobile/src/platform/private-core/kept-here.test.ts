import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  dropTabKey,
  forgetPrivateChats,
  KEYS_DATABASE,
  KEYS_TABLE,
  privateStoreName,
  SESSION_STORE_NAME,
  tabKeyName,
} from './kept-here';

const ACCOUNT = 'an-account';
const [worker = ''] = Object.values<string>(
  import.meta.glob('../../../../../vendor/protected-core-web/worker.mjs', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);

/** A browser's databases, as far as signing out asks for them. */
function browserWith(databases: Record<string, Record<string, Set<string>>>) {
  const kept = new Map(Object.entries(databases));
  const open = (name: string) => {
    const isNew = !kept.has(name);
    const tables = kept.get(name) ?? {};
    if (isNew) kept.set(name, tables);
    const request = {
      result: {
        objectStoreNames: { contains: (table: string) => Object.hasOwn(tables, table) },
        transaction: (table: string) => ({
          objectStore: () => ({ delete: (key: string) => tables[table]?.delete(key) }),
        }),
        close: vi.fn(),
      },
      transaction: { abort: () => kept.delete(name) },
      onupgradeneeded: null as (() => void) | null,
      onsuccess: null as (() => void) | null,
    };
    queueMicrotask(() => {
      if (isNew) request.onupgradeneeded?.();
      if (kept.has(name)) request.onsuccess?.();
    });
    return request;
  };
  return { kept, indexedDB: { open, deleteDatabase: (name: string) => kept.delete(name) } };
}

let granted: (() => void)[] = [];
const removeItem = vi.fn();

function install({ indexedDB }: ReturnType<typeof browserWith>): void {
  vi.stubGlobal('indexedDB', indexedDB);
  vi.stubGlobal('sessionStorage', { removeItem });
  vi.stubGlobal('navigator', {
    locks: {
      request: (name: string, held: () => void) => {
        expect(name).toBe(privateStoreName(ACCOUNT));
        granted.push(held);
        return Promise.resolve();
      },
    },
  });
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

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
  forgetPrivateChats(ACCOUNT);
  await settled();
  expect([...browser.kept.keys()].sort()).toEqual([privateStoreName('another'), KEYS_DATABASE]);
  expect(browser.kept.get(KEYS_DATABASE)?.[KEYS_TABLE]).toEqual(new Set(['another']));
  expect(removeItem).toHaveBeenCalledWith(tabKeyName(ACCOUNT));
});

it('does it again once every page has let go, for what one of them wrote on its way out', async () => {
  const browser = browserWith({});
  install(browser);
  forgetPrivateChats(ACCOUNT);
  await settled();
  browser.kept.set(privateStoreName(ACCOUNT), {});
  browser.kept.set(KEYS_DATABASE, { [KEYS_TABLE]: new Set([ACCOUNT]) });
  granted[0]?.();
  await settled();
  expect(browser.kept).toEqual(new Map([[KEYS_DATABASE, { [KEYS_TABLE]: new Set() }]]));
});

it('makes no database where there was none', async () => {
  const browser = browserWith({});
  install(browser);
  forgetPrivateChats(ACCOUNT);
  await settled();
  expect(browser.kept.size).toBe(0);
});

it('stands a browser that refuses all of it', () => {
  const refuse = (): never => {
    throw new Error('refused');
  };
  vi.stubGlobal('indexedDB', { open: refuse, deleteDatabase: refuse });
  vi.stubGlobal('sessionStorage', { removeItem: refuse });
  vi.stubGlobal('navigator', {});
  expect(() => {
    forgetPrivateChats(ACCOUNT);
    dropTabKey(ACCOUNT);
  }).not.toThrow();
});

it('names the key as the worker that writes it does', () => {
  expect(worker).toContain(`indexedDB.open('${KEYS_DATABASE}'`);
  expect(worker).toContain(`createObjectStore('${KEYS_TABLE}')`);
  expect(worker).toContain('store.delete(account)');
});
