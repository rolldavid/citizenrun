import { askedParts, indexedDbStore } from '@citizenrun/messaging/protected/client';
import type { PostRequest } from '@citizenrun/messaging/protected/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { browserInMemory } from '@/test/indexed-db';

import type * as WebIndex from './index.web';
import { keptAccounts, needsServerToOpen, privateStoreName } from './kept-here';
import { ownStore } from './own-store';
import { WAITS_MS } from './prompt-parts';

const { privateCore } = await vi.importActual<typeof WebIndex>('./index.web');

// The chats of one browser, from one sign-in to the next, with the store of the encryption as it is. The server
// stands in: what it answers is what its own tests hold it to.

const ANN = '01890000-0000-7000-8000-0000000000a1';
const BEN = '01890000-0000-7000-8000-0000000000b1';
const WORDS = 'only for Ben';
/** The layout of chats that open with this browser alone, as every version until now has left them. */
const SEALED_ONCE = 2;

type Said = { state: 'open' | 'aside' | 'over' | 'none' };
type Asked = { store: string; version: number | null; isFirst: boolean };
let browser: ReturnType<typeof browserInMemory>;
let asked: Asked[];
/** What the server says; 'silent' never answers. */
let says: Said['state'] | 'silent' | 'away';

const ask = ({ path, body }: PostRequest): Promise<unknown> => {
  expect(path).toBe('/protected-stores/part');
  asked.push(body as Asked);
  if (says === 'silent') return new Promise(() => undefined);
  if (says === 'away') return Promise.reject(new Error('offline'));
  // Another one for every store, 32 bytes long.
  const part = btoa((body as Asked).store.replaceAll('-', '')).replace('=', '');
  return Promise.resolve(says === 'open' ? { state: says, version: 1, part } : { state: says });
};
/** A page opens them, and reads what is there. */
async function page(account = ANN) {
  const store = await privateCore.parts(account, ask).openStore();
  const row = await store.get('texts', 'a');
  return { store, words: row === null ? null : new TextDecoder().decode(row.bytes) };
}
/** The same, and the page is closed. */
async function readBy(account = ANN): Promise<string | null> {
  const { store, words } = await page(account);
  await store.close();
  return words;
}
const hostOf = () => ({
  ...{ factory: browser.indexedDB, range: browser.IDBKeyRange },
  crypto: globalThis.crypto,
});
/** As the app of before has left them in this browser. */
async function chatsOfBefore(): Promise<void> {
  const store = await indexedDbStore(hostOf(), privateStoreName(ANN));
  const bytes = new TextEncoder().encode(WORDS);
  await store.write([{ table: 'texts', key: 'a', row: { group: 'ben', order: 1, bytes } }]);
  await store.close();
}
const layout = () => browser.versionOf(privateStoreName(ANN));
const closedWith = (code: string) => expect.objectContaining({ code }) as unknown;

beforeEach(async () => {
  browser = browserInMemory();
  asked = [];
  const { indexedDB, IDBKeyRange } = browser;
  const { crypto } = globalThis;
  const sessionStorage = { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() };
  const request = (_name: string, held: () => unknown) => Promise.resolve(held());
  vi.stubGlobal('indexedDB', indexedDB);
  vi.stubGlobal('sessionStorage', sessionStorage);
  vi.stubGlobal('window', { indexedDB, IDBKeyRange, crypto, sessionStorage });
  vi.stubGlobal('navigator', { userAgent: '', maxTouchPoints: 0, locks: { request } });
  await chatsOfBefore();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('where the server has no part of the key', () => {
  beforeEach(() => {
    says = 'none';
  });

  it('chats open as before, at each start, and lie there as before', async () => {
    for (let start = 1; start <= 3; start += 1) {
      expect(await readBy()).toBe(WORDS);
      // It is asked once at a start, in case it has one by then.
      expect(asked).toHaveLength(start);
    }
    expect(layout()).toBe(SEALED_ONCE);
    expect(await privateCore.storeOf(ANN)).toBeNull();
    // So they also go as before where their session is closed from another device.
    expect(await needsServerToOpen(ANN)).toBe(false);
    // An app of before goes on with them.
    const store = await indexedDbStore(hostOf(), privateStoreName(ANN));
    expect((await store.get('texts', 'a'))?.bytes).toEqual(new TextEncoder().encode(WORDS));
  });

  it.each(['away', 'silent'] as const)('and where no answer comes (%s)', async (answer) => {
    says = answer;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const words = readBy();
    await vi.advanceTimersByTimeAsync(answer === 'away' ? WAITS_MS - 1 : WAITS_MS + 500);
    expect(await Promise.race([words, Promise.resolve('still waits')])).toBe(WORDS);
    expect(asked).toHaveLength(1);
    expect(layout()).toBe(SEALED_ONCE);
  });
});

describe('where the server has one', () => {
  beforeEach(() => {
    says = 'open';
  });

  it('chats are the same ones after the next sign-in, and need it from then on', async () => {
    expect(await readBy()).toBe(WORDS);
    expect(layout()).toBe(SEALED_ONCE + 1);
    const held = await privateCore.storeOf(ANN);
    expect(held).toEqual({ store: asked[0]?.store, version: 1, passkeys: [] });
    asked.length = 0;
    expect(await readBy()).toBe(WORDS);
    expect(asked).toEqual([{ store: held?.store, version: 1, isFirst: false }]);
    expect(await needsServerToOpen(ANN)).toBe(true);
  });

  it('opens nothing after they were closed from elsewhere, keeps all of it, and opens it after the yes', async () => {
    await readBy();
    const held = await privateCore.storeOf(ANN);
    for (const [answer, code] of [
      ['aside', 'part_aside'],
      ['over', 'part_over'],
      ['none', 'part_missing'],
      ['away', 'part_missing'],
    ] as const) {
      says = answer;
      await expect(readBy()).rejects.toEqual(closedWith(code));
      expect(await keptAccounts()).toEqual([ANN]);
      expect(await privateCore.storeOf(ANN)).toEqual(held);
    }
    says = 'open';
    expect(await readBy()).toBe(WORDS);
  });

  it('keeps them closed as well where they were set aside before they were sealed again', async () => {
    says = 'aside';
    await expect(readBy()).rejects.toEqual(closedWith('part_aside'));
    says = 'away';
    await expect(readBy()).rejects.toEqual(closedWith('part_missing'));
    says = 'open';
    expect(await readBy()).toBe(WORDS);
  });

  it('opens them in two tabs, one after the other, with what the first has written', async () => {
    const first = await page();
    const bytes = new TextEncoder().encode('from the first tab');
    await first.store.write([{ table: 'texts', key: 'a', row: { group: 'ben', order: 1, bytes } }]);
    const second = await page();
    expect(second.words).toBe('from the first tab');
    expect(new Set(asked.map(({ store }) => store)).size).toBe(1);
  });

  it('opens them for nobody else, and leaves them where somebody else begins', async () => {
    await readBy();
    expect(await readBy(BEN)).toBeNull();
    expect(new Set(asked.map(({ store }) => store)).size).toBe(2);
    expect(await readBy()).toBe(WORDS);
  });
});

describe('the number of the chats here', () => {
  it('is known before the server hears of it, so nobody is closed out by their own press', async () => {
    says = 'none';
    expect(await ownStore(ANN)).toBeNull();
    await readBy();
    const [{ store } = { store: null }] = asked;
    expect(store).not.toBeNull();
    expect(await ownStore(ANN)).toBe(store);
    // Cut off after the server has heard of it, and before they are sealed again.
    says = 'away';
    await readBy();
    expect(layout()).toBe(SEALED_ONCE);
    expect(await ownStore(ANN)).toBe(store);
    says = 'open';
    await readBy();
    expect(await ownStore(ANN)).toBe(store);
    expect(asked.every((one) => one.store === store)).toBe(true);
  });

  it('is the same where the browser does not list what it holds', async () => {
    says = 'none';
    await readBy();
    const store = asked[0]?.store;
    const open = browser.indexedDB.open.bind(browser.indexedDB);
    vi.stubGlobal('indexedDB', { open });
    expect(await ownStore(ANN)).toBe(store);
    expect(await ownStore(BEN)).toBeNull();
    // Nothing was made by looking.
    await vi.waitFor(() => {
      expect(browser.versionOf(privateStoreName(BEN))).toBe(0);
    });
  });
});

it('the package asks for the part as the server gives it', async () => {
  says = 'open';
  const given = await askedParts(ask).ask({ store: ANN, version: null, isFirst: true });
  expect(given).toMatchObject({ state: 'open', version: 1 });
});
