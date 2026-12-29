import type { Query } from '@tanstack/react-query';

import type * as PageReads from './page-reads';

// The code that saves pages (page-reads.ts) is no part of a first load: a thread, an inbox or
// Activity asks for it when it first reads (page-reads-loader.ts). Until it is there, and if it never
// comes, an event reads every loaded page again, which costs more and shows the same.

let loaded: typeof PageReads | null = null;

/** A message's `unread` frame follows its own within this time. */
export const COMPANION_MS = 2_000;

export function pageReads(): typeof PageReads | null {
  return loaded;
}

export function holdPageReads(parts: typeof PageReads | null): void {
  loaded = parts;
}

/** Queries of which every page has to be read again: such a read came to nothing without that code. */
const owed = new WeakSet<Query>();

export function oweWhole(query: Query): void {
  owed.add(query);
}

/** True, once, for a query whose next read has to be of every page. */
export function takeWhole(query: Query): boolean {
  return owed.delete(query);
}
