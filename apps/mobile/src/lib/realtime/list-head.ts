import type { Query } from '@tanstack/react-query';

// L-realtime-dispatch, "List heads": which part of a list its next read asks for. list-pages.ts
// reads it; this part is loaded with the app, so it stays small.

export type Head = {
  want: 'head' | 'full' | null;
  /** The read of the first page that failed, by its signal: it may be tried again. */
  signal: AbortSignal | null;
  /** Rows an event named. */
  named: Set<string>;
  /** What the read under way leaves of the pages it does not read; null when it reads them all. */
  settle: ((items: readonly unknown[]) => unknown[]) | null;
};
const heads = new WeakMap<Query, Head>();

export function headOf(query: Query): Head {
  let head = heads.get(query);
  if (head === undefined) {
    head = { want: null, signal: null, named: new Set(), settle: null };
    heads.set(query, head);
  }
  return head;
}

/** The read that starts next reads the first page only, unless the whole list is asked for too. */
export function readHeadOnly(query: Query): void {
  headOf(query).want ??= 'head';
}

/** The next read is of every loaded page. */
export function readWhole(query: Query): void {
  headOf(query).want = 'full';
}

/** The row an event is about: read by itself where the first page does not hold it. */
export function noteRow(query: Query, id: string): void {
  headOf(query).named.add(id);
}
