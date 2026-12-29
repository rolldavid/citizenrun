import { idTime } from '@citizenrun/shared';
import type { ListMessagesResponse } from '@citizenrun/shared';
import type { Query, QueryFunctionContext } from '@tanstack/react-query';

import { oweWhole, takeWhole } from './page-reads-holder';
import {
  MARK_SPACING,
  STRETCH_COUNT,
  dataOf,
  historyOf,
  isOlderPageRead,
  placeOf,
} from './thread-history';
import type { History, Mark, Run, ThreadData, ThreadPage } from './thread-history';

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

/**
 * The newest message up to which the thread is known. One whose id lies ahead of the newest time the
 * server gave, from a device with a fast clock, says nothing about what sorts below it.
 */
function knownTo(page: ThreadPage | undefined): string | null {
  const items = page?.items ?? [];
  const latest = Math.max(...items.map((item) => Date.parse(item.createdAt)));
  return (items.find((item) => idTime(item.id) <= latest) ?? items.at(-1))?.id ?? null;
}

/** A sent message is about to be put in: what came before it may not have been read yet. */
export function noteInserted(query: Query): void {
  const history = historyOf(query);
  if (history.readTo === undefined) history.readTo = knownTo(dataOf(query)?.pages[0]);
}

/** Takes on what is due. A run that comes to nothing gives it back, whichever of its pages it was at. */
function beginRun(history: History, signal: AbortSignal, recent: boolean): Run {
  const run: Run = {
    asked: [...history.due],
    recent,
    readTo: undefined,
    checked: [],
    isOver: false,
    below: null,
    ids: [],
  };
  history.due.clear();
  history.run = run;
  signal.addEventListener(
    'abort',
    () => {
      giveBack(history, run);
    },
    { once: true },
  );
  return run;
}

function giveBack(history: History, run: Run): void {
  if (run.isOver) return;
  run.isOver = true;
  for (const id of run.asked) history.due.add(id);
  history.recentAsked ||= run.recent;
  if (run.readTo !== undefined) history.readTo = run.readTo;
  for (const cursor of run.checked) history.checked.delete(cursor);
}

/** The query function of a thread's pages. */
export function threadPageFn(
  ask: ReadPage,
): (context: QueryFunctionContext<readonly unknown[], string | undefined>) => Promise<ThreadPage> {
  return async (context) => {
    const { client, queryKey, pageParam } = context;
    const { signal } = context;
    const query = client.getQueryCache().find({ queryKey, exact: true });
    if (query === undefined) return ask({}, signal);
    const history = historyOf(query);
    const startedAt = Date.now();

    // An answer that comes after the read was cancelled changes nothing here either.
    const read = async (params: Parameters<ReadPage>[0]): Promise<ListMessagesResponse> => {
      const answer = await ask(params, signal);
      signal.throwIfAborted();
      return answer;
    };
    const readForWhole = async (
      page: () => Promise<ListMessagesResponse>,
    ): Promise<ListMessagesResponse> => {
      try {
        return await page();
      } catch (error) {
        if (!signal.aborted) oweWhole(query);
        throw error;
      }
    };
    const check = (run: Run, cursor: string): void => {
      history.checked.set(cursor, startedAt);
      run.checked.push(cursor);
    };
    const readStretch = async (
      run: Run,
      page: ThreadPage,
      cursor: string,
      above: string | null,
      ids: readonly string[],
    ): Promise<ThreadPage> => {
      const until = lowestOf(ids) ?? '';
      const rows: ListMessagesResponse['items'] = [];
      let next: string | null = cursor;
      while (next !== null && (rows.at(-1)?.id ?? '~') > until) {
        const answer = await read({ cursor: next, limit: STRETCH_COUNT });
        rows.push(...answer.items);
        next = answer.nextCursor;
      }
      check(run, cursor);
      return replaced(page, above, rows, next === null);
    };

    if (pageParam !== undefined) {
      const { run } = history;
      const held = dataOf(query);
      const at = held?.pageParams.indexOf(pageParam) ?? -1;
      const page = held?.pages[at];
      if (held === null || run === null || page === undefined) {
        const plain = (): Promise<ListMessagesResponse> => read({ cursor: pageParam });
        // A new message moves the pages: a read of all of them meets cursors that are not held.
        const isOfAll = held !== null && !isOlderPageRead(query);
        const answer = await (isOfAll ? readForWhole(plain) : plain());
        history.checked.set(pageParam, startedAt);
        return answer;
      }
      const { below } = run;
      const older = (rows: ThreadPage): ThreadPage =>
        below !== null && rows.items.some((item) => item.id >= below)
          ? { ...rows, items: rows.items.filter((item) => item.id < below) }
          : rows;
      const ids = run.ids.filter((id) => {
        const place = placeOf(held, id);
        return place?.kind === 'stretch' && place.cursor === pageParam;
      });
      if (ids.length === 0) return older(page);
      try {
        return older(await readStretch(run, page, pageParam, null, ids));
      } catch (error) {
        giveBack(history, run);
        throw error;
      }
    }

    const { recentAsked } = history;
    const olderOnly = history.olderOnly && !recentAsked;
    history.olderOnly = false;
    history.recentAsked = false;
    const held = dataOf(query);
    const isWhole = takeWhole(query);
    if (held === null || isWhole) {
      history.run = null;
      history.readTo = undefined;
      history.due.clear();
      if (held === null) return read({});
      signal.addEventListener(
        'abort',
        () => {
          oweWhole(query);
        },
        { once: true },
      );
      return readForWhole(() => read({}));
    }

    // Which read answers each message that is due.
    const top: string[] = [];
    const ids: string[] = [];
    const stretches = new Map<Mark, string[]>();
    let wide = false;
    for (const id of history.due) {
      const place = placeOf(held, id);
      if (place === null) continue;
      if (place.kind !== 'stretch') {
        wide ||= place.kind === 'wide';
        top.push(id);
      } else if (place.mark === null) {
        ids.push(id);
      } else {
        stretches.set(place.mark, [...(stretches.get(place.mark) ?? []), id]);
      }
    }
    const recent = !olderOnly || top.length > 0 || stretches.size + ids.length === 0;
    const run = beginRun(history, signal, recent);
    run.ids = ids;
    try {
      let page = held.pages[0] ?? { items: [], nextCursor: null };
      if (recent) {
        const known = history.readTo === undefined ? knownTo(page) : history.readTo;
        const fresh = await readRecent(known, lowestOf(top), wide, read);
        run.readTo = history.readTo;
        history.readTo = undefined;
        if (wide) check(run, '');
        // A message sent meanwhile has been put in.
        page = mergeRecent(dataOf(query) ?? held, fresh);
        run.below = fresh.at(-1)?.items.at(-1)?.id ?? null;
      }
      for (const [mark, named] of stretches) {
        page = await readStretch(run, page, mark.cursor, mark.below, named);
      }
      return page;
    } catch (error) {
      giveBack(history, run);
      throw error;
    }
  };
}

function lowestOf(ids: readonly string[]): string | null {
  return ids.reduce<string | null>((low, id) => (low === null || id < low ? id : low), null);
}

/** The newest page, and as many after it as reach what is known and the lowest message asked for. */
async function readRecent(
  known: string | null,
  lowest: string | null,
  wide: boolean,
  read: (params: { cursor?: string; limit?: number }) => Promise<ListMessagesResponse>,
): Promise<ListMessagesResponse[]> {
  let page = await read(wide ? { limit: STRETCH_COUNT } : {});
  const pages = [page];
  while (page.nextCursor !== null) {
    const oldest = page.items.at(-1)?.id;
    const reached = (id: string): boolean => oldest !== undefined && oldest <= id;
    if (known !== null && reached(known) && (lowest === null || reached(lowest))) break;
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
