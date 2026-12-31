import { memoryStore } from '@citizenrun/messaging/protected/client';
import { beforeEach, expect, it, vi } from 'vitest';

import { moveRows } from './move-rows';

const NAMES = { from: 'private-chats-session', to: 'private-chats/an-account' };
const row = (word: string) => ({
  group: 'a-chat',
  order: 1,
  bytes: new TextEncoder().encode(word),
});

/** The names a browser gives of the rows of each database: all it says without the key. */
function browserWith(databases: Record<string, Record<string, string[]>>) {
  const soon = <T>(result: T) => {
    const request = { result, onsuccess: null as (() => void) | null, onerror: null };
    setTimeout(() => request.onsuccess?.(), 0);
    return request;
  };
  const close = vi.fn();
  const open = (name: string) => {
    const tables = databases[name] ?? {};
    return soon({
      objectStoreNames: Object.keys(tables),
      transaction: (table: string) => ({
        objectStore: () => ({ getAllKeys: () => soon(tables[table] ?? []) }),
      }),
      close,
    });
  };
  return { close, factory: { open } as unknown as IDBFactory };
}

let from: ReturnType<typeof memoryStore>;
let to: ReturnType<typeof memoryStore>;
const KEPT_FOR_NOW = {
  chats: ['one'],
  texts: ['two'],
  notes: ['session', 'three', 'gone'],
  keys: ['row'],
};
// The store that stays has just been made: it holds its key alone.
const { factory, close } = browserWith({
  [NAMES.from]: KEPT_FOR_NOW,
  [NAMES.to]: { chats: [], texts: [], notes: [], keys: ['row'] },
});

beforeEach(async () => {
  from = memoryStore();
  to = memoryStore();
  await from.write([
    { table: 'chats', key: 'one', row: row('first') },
    { table: 'texts', key: 'two', row: row('second') },
    { table: 'notes', key: 'three', row: row('third') },
    { table: 'notes', key: 'session', row: row('the mark of the tab') },
  ]);
});

it('brings every row over in one write, and then takes the old ones away', async () => {
  const write = vi.spyOn(to, 'write');
  const erase = vi.spyOn(from, 'erase');
  expect(await moveRows(factory, NAMES, from, () => Promise.resolve(to))).toBe(to);
  expect(write).toHaveBeenCalledOnce();
  expect(erase).toHaveBeenCalledOnce();
  expect(await to.get('chats', 'one')).toMatchObject(row('first'));
  expect(await to.get('texts', 'two')).toMatchObject(row('second'));
  expect(await to.get('notes', 'three')).toMatchObject(row('third'));
  expect(await to.get('notes', 'session')).toBeNull();
  expect(close).toHaveBeenCalled();
});

it('loses nothing where the browser refuses the write: the next opening does it again', async () => {
  vi.spyOn(to, 'write').mockRejectedValueOnce(new Error('full'));
  const erase = vi.spyOn(from, 'erase');
  await expect(moveRows(factory, NAMES, from, () => Promise.resolve(to))).rejects.toThrow('full');
  expect(erase).not.toHaveBeenCalled();
  await moveRows(factory, NAMES, from, () => Promise.resolve(to));
  expect(await to.get('chats', 'one')).toMatchObject(row('first'));
});

it('writes over nothing: once the store that stays holds rows, the old ones only go', async () => {
  await to.write([{ table: 'chats', key: 'one', row: row('newer') }]);
  const write = vi.spyOn(to, 'write');
  const erase = vi.spyOn(from, 'erase');
  const used = browserWith({
    [NAMES.from]: KEPT_FOR_NOW,
    [NAMES.to]: { chats: ['one'], keys: ['row'] },
  });
  expect(await moveRows(used.factory, NAMES, from, () => Promise.resolve(to))).toBe(to);
  expect(write).not.toHaveBeenCalled();
  expect(await to.get('chats', 'one')).toMatchObject(row('newer'));
  expect(erase).toHaveBeenCalledOnce();
});
