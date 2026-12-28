import type { InfiniteData, Query, QueryFunctionContext } from '@tanstack/react-query';

import { headOf } from './list-head';
import type { Head } from './list-head';

// L-realtime-dispatch, "List heads": a list ordered by what happened last, which an event changes at
// its top. The event reads the first page; the rows further down stay, each once.

type ListPage<Item> = { items: Item[]; nextCursor: string | null };

export type ListRules<Item, Page extends ListPage<Item>> = {
  read: (cursor: string | undefined, signal: AbortSignal) => Promise<Page>;
  /** Rows with one key are the same row, seen earlier and later. */
  keyOf: (item: Item) => string;
  /** What the list is sorted by, highest first. */
  rankOf: (item: Item) => string;
  /** One row as it is now; null when it is not in this list any more. */
  readRow?: (id: string, signal: AbortSignal) => Promise<Item | null>;
};

/** The query function of a list's pages. */
export function listPageFn<Item extends { id: string }, Page extends ListPage<Item>>(
  rules: ListRules<Item, Page>,
): (context: QueryFunctionContext<readonly unknown[], string | undefined>) => Promise<Page> {
  return async (context) => {
    const { client, queryKey, pageParam } = context;
    const { signal } = context;
    const query = client
      .getQueryCache()
      .find<InfiniteData<Page, string | undefined>>({ queryKey, exact: true });
    if (query === undefined) return rules.read(pageParam, signal);
    const head = headOf(query as unknown as Query);

    if (pageParam !== undefined) {
      const at = query.state.data?.pageParams.indexOf(pageParam) ?? -1;
      const page = query.state.data?.pages[at];
      if (head.settle === null || page === undefined) return rules.read(pageParam, signal);
      return { ...page, items: head.settle(page.items) as Item[] };
    }

    const { want } = head;
    head.want = null;
    const held = query.state.data?.pages ?? [];
    if (want !== 'head' || held[0] === undefined) {
      head.settle = null;
      head.named.clear();
      return rules.read(undefined, signal);
    }

    try {
      const known = held[0].items[0];
      const first = await rules.read(undefined, signal);
      const fresh = [...first.items];
      let cursor = first.nextCursor;
      const reachesKnown = (): boolean => {
        const oldest = fresh.at(-1);
        return (
          known !== undefined && oldest !== undefined && rules.rankOf(oldest) <= rules.rankOf(known)
        );
      };
      while (cursor !== null && !reachesKnown()) {
        const page = await rules.read(cursor, signal);
        fresh.push(...page.items);
        cursor = page.nextCursor;
      }

      const rows = new Map<string, Item | null>();
      const { readRow } = rules;
      if (readRow !== undefined && cursor !== null) {
        for (const id of head.named) {
          const isHeld = held.some((page) => page.items.some((item) => item.id === id));
          if (isHeld && !fresh.some((item) => item.id === id)) {
            rows.set(id, await readRow(id, signal));
          }
        }
      }
      head.named.clear();

      const keys = new Set(fresh.map(rules.keyOf));
      const last = fresh.at(-1);
      const lowest = cursor === null || last === undefined ? null : rules.rankOf(last);
      const settle = (items: readonly Item[]): Item[] =>
        items.flatMap((item) => {
          if (lowest === null || rules.rankOf(item) > lowest || keys.has(rules.keyOf(item))) {
            return [];
          }
          const row = rows.get(item.id);
          return row === undefined ? [item] : row === null ? [] : [row];
        });
      head.settle = settle as Head['settle'];

      const now = query.state.data?.pages ?? held;
      const kept = settle(now[0]?.items ?? []);
      const nextCursor =
        cursor === null || (kept.length === 0 && now.length === 1)
          ? cursor
          : (now[0]?.nextCursor ?? null);
      return { ...first, items: [...fresh, ...kept], nextCursor };
    } catch (error) {
      if (!signal.aborted) head.want ??= 'head';
      throw error;
    }
  };
}
