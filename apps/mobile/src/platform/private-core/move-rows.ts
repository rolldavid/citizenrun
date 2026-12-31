import type { DeviceStore as Store } from '@citizenrun/messaging/protected/client';

type Changes = Parameters<Store['write']>[0];
type Table = Changes[number]['table'];

/** Where the browser keeps the key beside the rows: no row of the chats. */
const KEYS = 'keys';
/** The row by which a tab knew its own chats again. */
const PROBE = { table: 'notes', key: 'session' };

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(new Error('refused'));
    };
  });
}

/** The names of all rows of a database. They lie open: only what a row holds is sealed. */
async function namesIn(
  factory: IDBFactory,
  name: string,
): Promise<{ table: Table; key: string }[]> {
  const database = await done(factory.open(name));
  try {
    const tables = [...database.objectStoreNames].filter((table) => table !== KEYS);
    const keys = await Promise.all(
      tables.map((table) => done(database.transaction(table).objectStore(table).getAllKeys())),
    );
    return tables.flatMap((table, at) =>
      (keys[at] ?? []).flatMap((key) =>
        typeof key === 'string' && !(table === PROBE.table && key === PROBE.key)
          ? [{ table: table as Table, key }]
          : [],
      ),
    );
  } finally {
    database.close();
  }
}

/**
 * Brings chats that were kept for now alone into the store that stays, all of them in one write, and only
 * then takes the old ones away: cut short at any point, the next opening does the whole of it again.
 */
export async function moveRows(
  factory: IDBFactory,
  name: string,
  from: Store,
  openLasting: () => Promise<Store>,
): Promise<Store> {
  const changes: Changes[number][] = [];
  for (const { table, key } of await namesIn(factory, name)) {
    const row = await from.get(table, key);
    if (row !== null) {
      const { group, order, bytes } = row;
      changes.push({ table, key, row: { group, order, bytes } });
    }
  }
  const to = await openLasting();
  await to.write(changes);
  await from.erase();
  return to;
}
