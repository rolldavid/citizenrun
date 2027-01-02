// A browser's databases in memory, as far as the store of private chats asks for them: versions, the change
// from one to the next, rows by key and by one index, and a write that is there as a whole or not at all.

type Row = Record<string, unknown>;
type Table = { keyPath: string; paths: Map<string, string[]>; rows: Map<string, Row> };
type Kept = { version: number; tables: Map<string, Table> };
type Request = {
  result: unknown;
  error: { name: string } | null;
  transaction: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded: ((event: { oldVersion: number }) => void) | null;
};
type Range = { low: unknown; high: unknown };

const newRequest = (): Request => ({
  ...{ result: undefined, error: null, transaction: null },
  ...{ onsuccess: null, onerror: null, onupgradeneeded: null },
});
const soon = (work: () => void): void => {
  setTimeout(work, 0);
};
const refusal = (name: string): Error => Object.assign(new Error(name), { name });

/** Numbers stand before texts, and texts before lists, as in every browser. */
const rank = (key: unknown): number => (Array.isArray(key) ? 2 : typeof key === 'string' ? 1 : 0);
function compare(one: unknown, two: unknown): number {
  if (rank(one) !== rank(two)) return rank(one) - rank(two);
  if (!Array.isArray(one) || !Array.isArray(two)) {
    return one === two ? 0 : (one as string | number) < (two as string | number) ? -1 : 1;
  }
  for (let at = 0; at < Math.min(one.length, two.length); at += 1) {
    const order = compare(one[at], two[at]);
    if (order !== 0) return order;
  }
  return one.length - two.length;
}

const copyOf = (tables: Map<string, Table>): Map<string, Table> =>
  new Map([...tables].map(([name, table]) => [name, { ...table, rows: new Map(table.rows) }]));

/** One transaction. It is over once nothing that was asked in it is left. */
function transactionOn(kept: Kept, onEnd: (isDone: boolean) => void = () => undefined) {
  const before = copyOf(kept.tables);
  let [left, isOver] = [0, false];
  const transaction = {
    error: null as { name: string } | null,
    oncomplete: null as (() => void) | null,
    onabort: null as (() => void) | null,
    abort: (): void => {
      if (isOver) throw refusal('InvalidStateError');
      isOver = true;
      kept.tables = before;
      transaction.error = { name: 'AbortError' };
      soon(() => {
        transaction.onabort?.();
        onEnd(false);
      });
    },
    objectStore: (name: string) => {
      const table = kept.tables.get(name);
      if (table === undefined) throw refusal('NotFoundError');
      return {
        get: (key: string) => ask(() => structuredClone(table.rows.get(key))),
        getAll: () => ask(() => rowsOf(table).map((row) => structuredClone(row))),
        put: (row: Row) =>
          ask(() => table.rows.set(String(row[table.keyPath]), structuredClone(row))),
        delete: (key: string) => ask(() => void table.rows.delete(key)),
        createIndex: (index: string, paths: string[]) => table.paths.set(index, paths),
        index: (index: string) => ({
          openCursor: (range: Range, direction: 'next' | 'prev') => {
            const paths = table.paths.get(index) ?? [];
            const keyOf = (row: Row) => paths.map((path) => row[path]);
            const found = rowsOf(table)
              .filter(
                (row) => compare(keyOf(row), range.low) > 0 && compare(keyOf(row), range.high) < 0,
              )
              .toSorted((one, two) => compare(keyOf(one), keyOf(two)));
            if (direction === 'prev') found.reverse();
            return cursorOver(found);
          },
        }),
      };
    },
  };
  const finish = (): void => {
    soon(() => {
      if (left > 0 || isOver) return;
      isOver = true;
      transaction.oncomplete?.();
      onEnd(true);
    });
  };
  const answer = (request: Request, work: () => unknown): void => {
    left += 1;
    soon(() => {
      left -= 1;
      if (isOver) request.error = { name: 'AbortError' };
      else request.result = work();
      if (request.error === null) request.onsuccess?.();
      else request.onerror?.();
      finish();
    });
  };
  const ask = (work: () => unknown): Request => {
    if (isOver) throw refusal('TransactionInactiveError');
    const request = newRequest();
    answer(request, work);
    return request;
  };
  const cursorOver = (found: Row[]): Request => {
    const request = newRequest();
    const step = (): unknown => {
      const value = found.shift();
      const goOn = (): void => {
        answer(request, step);
      };
      return value === undefined ? null : { value: structuredClone(value), continue: goOn };
    };
    answer(request, step);
    return request;
  };
  return { transaction, finish };
}
const rowsOf = ({ rows }: Table): Row[] =>
  [...rows].toSorted(([one], [two]) => compare(one, two)).map(([, row]) => row);

/** What one browser keeps. Closed pages keep it, and the next one finds it. */
export function browserInMemory() {
  const all = new Map<string, Kept>();
  const open = (name: string, version?: number) => {
    const request = newRequest();
    soon(() => {
      const found = all.get(name);
      const kept = found ?? { version: 0, tables: new Map<string, Table>() };
      const wanted = version ?? Math.max(kept.version, 1);
      if (wanted < kept.version) {
        request.error = { name: 'VersionError' };
        request.onerror?.();
        return;
      }
      let isClosed = false;
      const database = {
        get version() {
          return kept.version;
        },
        objectStoreNames: { contains: (table: string) => kept.tables.has(table) },
        createObjectStore: (table: string, { keyPath }: { keyPath: string }) => {
          kept.tables.set(table, { keyPath, paths: new Map(), rows: new Map() });
          return upgrade.transaction.objectStore(table);
        },
        transaction: (_tables: string | string[], _mode?: string) => {
          if (isClosed) throw refusal('InvalidStateError');
          const { transaction, finish } = transactionOn(kept);
          finish();
          return transaction;
        },
        close: () => {
          isClosed = true;
        },
      };
      request.result = database;
      if (wanted === kept.version) {
        request.onsuccess?.();
        return;
      }
      const { version: oldVersion } = kept;
      const upgrade = transactionOn(kept, (isDone) => {
        request.transaction = null;
        if (isDone) request.onsuccess?.();
        else {
          kept.version = oldVersion;
          if (oldVersion === 0) all.delete(name);
          request.error = { name: 'AbortError' };
          request.onerror?.();
        }
      });
      kept.version = wanted;
      all.set(name, kept);
      request.transaction = upgrade.transaction;
      request.onupgradeneeded?.({ oldVersion });
      upgrade.finish();
    });
    return request;
  };
  const deleteDatabase = (name: string) => {
    const request = newRequest();
    soon(() => {
      all.delete(name);
      request.onsuccess?.();
    });
    return request;
  };
  const databases = () =>
    Promise.resolve([...all].map(([name, { version }]) => ({ name, version })));
  const bound = (low: unknown, high: unknown): Range => ({ low, high });
  return {
    indexedDB: { open, deleteDatabase, databases } as unknown as IDBFactory,
    IDBKeyRange: { bound } as unknown as typeof IDBKeyRange,
    /** The layout of that database, 0 where there is none. */
    versionOf: (name: string): number => all.get(name)?.version ?? 0,
  };
}
