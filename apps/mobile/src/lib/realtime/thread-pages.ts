import type { ListMessagesResponse } from '@citizenrun/shared';
import type { QueryFunctionContext } from '@tanstack/react-query';

import {
  MARK_SPACING,
  STRETCH_COUNT,
  dataOf,
  historyOf,
  newestOf,
  placeOf,
} from './thread-history';
import type { Mark, ThreadData, ThreadPage } from './thread-history';

// L-realtime-dispatch, "Thread pages": a thread that is read again reads its newest page and keeps
// the older ones it holds.

type ReadPage = (
  params: { cursor?: string; limit?: number },
  signal: AbortSignal,
) => Promise<ListMessagesResponse>;

/** Puts what a read answered in the place of what a page held between `above` and its last row. */
function replaced(
  page: ThreadPage,
  above: string | null,
  rows: ListMessagesResponse['items'],
  exhausted: boolean,
): ThreadPage {
  // Rows below the page's last belong to the next one.
  const last = page.nextCursor === null ? undefined : page.items.at(-1)?.id;
  const lowest = exhausted ? undefined : rows.at(-1)?.id;
  return {
    ...page,
    items: [
      ...page.items.filter((item) => above !== null && item.id >= above),
      ...rows.filter((item) => last === undefined || item.id >= last),
      ...page.items.filter((item) => lowest !== undefined && item.id < lowest),
    ],
  };
}

/** The query function of a thread's pages. */
export function threadPageFn(
  read: ReadPage,
): (context: QueryFunctionContext<readonly unknown[], string | undefined>) => Promise<ThreadPage> {
  return async (context) => {
    const { client, queryKey, pageParam } = context;
    const { signal } = context;
    const query = client.getQueryCache().find({ queryKey, exact: true });
    if (query === undefined) return read({}, signal);
    const history = historyOf(query);
    const { due } = history;
    const startedAt = Date.now();

    const readStretch = async (
      page: ThreadPage,
      cursor: string,
      above: string | null,
      ids: readonly string[],
    ): Promise<ThreadPage> => {
      const until = ids.reduce((low, id) => (id < low ? id : low));
      const rows: ListMessagesResponse['items'] = [];
      let next: string | null = cursor;
      while (next !== null && (rows.at(-1)?.id ?? '~') > until) {
        const answer = await read({ cursor: next, limit: STRETCH_COUNT }, signal);
        rows.push(...answer.items);
        next = answer.nextCursor;
      }
      history.checked.set(cursor, startedAt);
      for (const id of ids) due.delete(id);
      return replaced(page, above, rows, next === null);
    };

    if (pageParam !== undefined) {
      const { run } = history;
      const held = dataOf(query);
      const at = run === null ? -1 : (held?.pageParams.indexOf(pageParam) ?? -1);
      const page = held?.pages[at];
      if (held === null || run === null || page === undefined) {
        const answer = await read({ cursor: pageParam }, signal);
        history.checked.set(pageParam, startedAt);
        return answer;
      }
      const { below } = run;
      const kept =
        below !== null && page.items.some((item) => item.id >= below)
          ? { ...page, items: page.items.filter((item) => item.id < below) }
          : page;
      const ids = run.ids.filter((id) => {
        const place = placeOf(held, id);
        return place?.kind === 'stretch' && place.cursor === pageParam;
      });
      return ids.length === 0 ? kept : readStretch(kept, pageParam, null, ids);
    }

    const { recentAsked } = history;
    const olderOnly = history.olderOnly && !recentAsked;
    history.olderOnly = false;
    history.recentAsked = false;
    const held = dataOf(query);
    if (held === null) {
      history.run = null;
      due.clear();
      return read({}, signal);
    }

    try {
      const stretches = new Map<Mark, string[]>();
      const ids: string[] = [];
      let wide = false;
      let older = false;
      for (const id of due) {
        const place = placeOf(held, id);
        if (place?.kind === 'wide') wide = true;
        if (place?.kind !== 'stretch') continue;
        older = true;
        if (place.mark === null) ids.push(id);
        else stretches.set(place.mark, [...(stretches.get(place.mark) ?? []), id]);
      }
      const asked = [...due];
      let below: string | null = null;
      let page = held.pages[0] ?? { items: [], nextCursor: null };
      if (!olderOnly || wide || !older) {
        const known = history.readTo === undefined ? newestOf(page) : history.readTo;
        const fresh = await readRecent(known, wide, (params) => read(params, signal));
        // With more to read, this read may still come to nothing.
        if (stretches.size + ids.length === 0) history.readTo = undefined;
        if (wide) history.checked.set('', startedAt);
        // A message sent meanwhile has been put in.
        const now = dataOf(query) ?? held;
        page = mergeRecent(now, fresh);
        below = fresh.at(-1)?.items.at(-1)?.id ?? null;
        for (const id of asked) if (placeOf(held, id)?.kind !== 'stretch') due.delete(id);
      }
      for (const [mark, named] of stretches) {
        page = await readStretch(page, mark.cursor, mark.below, named);
      }
      history.run = { below, ids };
      return page;
    } catch (error) {
      if (!signal.aborted) history.recentAsked ||= recentAsked;
      throw error;
    }
  };
}

/** The newest page, and as many after it as reach what an earlier read answered. */
async function readRecent(
  known: string | null,
  wide: boolean,
  read: (params: { cursor?: string; limit?: number }) => Promise<ListMessagesResponse>,
): Promise<ListMessagesResponse[]> {
  let page = await read(wide ? { limit: STRETCH_COUNT } : {});
  const pages = [page];
  while (page.nextCursor !== null) {
    const oldest = page.items.at(-1)?.id;
    if (known !== null && oldest !== undefined && oldest <= known) break;
    page = await read({ cursor: page.nextCursor, limit: STRETCH_COUNT });
    pages.push(page);
  }
  return pages;
}

/** The first page after a read of the newest messages: what was read, then what it held below that. */
function mergeRecent(held: ThreadData, fresh: readonly ListMessagesResponse[]): ThreadPage {
  const items = fresh.flatMap((page) => page.items);
  const cursor = fresh.at(-1)?.nextCursor ?? null;
  const oldest = items.at(-1)?.id;
  const first = held.pages[0];
  if (cursor === null || oldest === undefined || first === undefined) {
    return { items, nextCursor: cursor };
  }
  const kept = first.items.filter((item) => item.id < oldest);
  const marks: Mark[] = fresh.slice(0, -1).flatMap((page) => {
    const below = page.items.at(-1)?.id;
    return below === undefined || page.nextCursor === null
      ? []
      : [{ cursor: page.nextCursor, below }];
  });
  const lower = (first.marks ?? []).filter((mark) => mark.below < oldest);
  const next = lower[0]?.below;
  const span = next === undefined ? kept.length : kept.filter((item) => item.id >= next).length;
  if (span >= MARK_SPACING) marks.push({ cursor, below: oldest });
  marks.push(...lower);
  return {
    items: [...items, ...kept],
    nextCursor: kept.length === 0 && held.pages.length === 1 ? cursor : first.nextCursor,
    ...(marks.length === 0 ? {} : { marks }),
  };
}
