import type { ListMessagesResponse } from '@citizenrun/shared';
import type { InfiniteData, Query, QueryClient } from '@tanstack/react-query';

// L-realtime-dispatch, "Thread pages": what a cached thread holds and which of it has to be read
// again. thread-pages.ts reads it; this part is loaded with the app, so it stays small. Message ids
// sort by time, and a page holds the newest first.

/** A read at `cursor` answers the messages below the id `below`. */
export type Mark = { cursor: string; below: string };

/** One page of E-MSG-04 as the cache holds it. */
export type ThreadPage = ListMessagesResponse & {
  /** The first page, once it has outgrown one read: where its older stretches can be read, newest first. */
  marks?: readonly Mark[];
};
export type ThreadData = InfiniteData<ThreadPage, string | undefined>;

/** The messages of a read that names no limit (E-MSG-04). */
const RECENT_COUNT = 30;
/** The most a read answers: for a gap, and for a stretch that has grown. */
export const STRETCH_COUNT = 50;
/** The recent page and as many messages under it fit one read of STRETCH_COUNT. */
export const MARK_SPACING = STRETCH_COUNT - RECENT_COUNT;

type Place =
  { kind: 'recent' } | { kind: 'wide' } | { kind: 'stretch'; cursor: string; mark: Mark | null };

type History = {
  /** Messages in older pages that have to be read again. */
  due: Set<string>;
  recentAsked: boolean;
  olderOnly: boolean;
  shown: readonly string[];
  /** The newest message a read has answered, while a sent one stands above it; null for none. */
  readTo: string | null | undefined;
  /** When each older stretch was last read, by its cursor. */
  checked: Map<string, number>;
  /** What the read under way does with the older pages; null for a first load. */
  run: { below: string | null; ids: readonly string[] } | null;
};

const histories = new WeakMap<Query, History>();
const gaps = new WeakMap<QueryClient, number>();

export function historyOf(query: Query): History {
  let history = histories.get(query);
  if (history === undefined) {
    history = {
      due: new Set(),
      recentAsked: false,
      olderOnly: false,
      shown: [],
      readTo: undefined,
      checked: new Map(),
      run: null,
    };
    histories.set(query, history);
  }
  return history;
}

/** The thread's pages, or null where a query holds none. */
export function dataOf(query: Query): ThreadData | null {
  const data = query.state.data as Partial<ThreadData> | undefined;
  return data?.pages?.[0] === undefined ? null : (data as ThreadData);
}

/** A sent message is about to be put in: what came before it may not have been read yet. */
export function noteInserted(query: Query): void {
  const history = historyOf(query);
  if (history.readTo === undefined) history.readTo = newestOf(dataOf(query)?.pages[0]);
}

export function newestOf(page: ThreadPage | undefined): string | null {
  return page?.items[0]?.id ?? null;
}

/** Which read answers a message; null when it is older than everything loaded. */
export function placeOf(data: ThreadData, id: string): Place | null {
  const at = data.pages.findIndex((page) => {
    const oldest = page.items.at(-1)?.id;
    return page.nextCursor === null || (oldest !== undefined && id >= oldest);
  });
  if (at === -1) return null;
  const cursor = data.pageParams[at];
  if (cursor !== undefined) return { kind: 'stretch', cursor, mark: null };
  const { items, marks = [] } = data.pages[0] ?? { items: [] };
  if (items.filter((item) => item.id > id).length < RECENT_COUNT) return { kind: 'recent' };
  const mark = marks.findLast((each) => each.below > id);
  return mark === undefined ? { kind: 'wide' } : { kind: 'stretch', cursor: mark.cursor, mark };
}

/** What an event about a message asks of a cached thread; null names no message. */
export function noteMessage(query: Query, messageId: string | null): 'recent' | 'older' | 'none' {
  const history = historyOf(query);
  const data = dataOf(query);
  const place = data === null || messageId === null ? null : placeOf(data, messageId);
  if (data !== null && messageId !== null) {
    if (place === null) return 'none';
    if (place.kind !== 'recent') {
      history.due.add(messageId);
      return 'older';
    }
  }
  history.recentAsked = true;
  return 'recent';
}

/** The read that starts next is of older messages alone, unless the recent ones are asked for too. */
export function readOlderOnly(query: Query): void {
  historyOf(query).olderOnly = true;
}

/** Events may have been missed until now: an older stretch is read once more when it is on screen. */
export function noteGap(client: QueryClient): void {
  gaps.set(client, Date.now());
}

/** True when a stretch on screen has not been read since events may have been missed. */
export function checkShown(client: QueryClient, query: Query, ids?: readonly string[]): boolean {
  const history = historyOf(query);
  if (ids !== undefined) history.shown = ids;
  const data = dataOf(query);
  const gap = gaps.get(client);
  if (data === null || gap === undefined) return false;
  let found = false;
  for (const id of history.shown) {
    const place = placeOf(data, id);
    if (place === null || place.kind === 'recent') continue;
    const cursor = place.kind === 'wide' ? '' : place.cursor;
    if ((history.checked.get(cursor) ?? 0) >= gap) continue;
    history.due.add(id);
    found = true;
  }
  return found;
}
