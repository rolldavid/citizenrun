import type { ChatKind, ChatThread, ChatsPage } from './chat-types';

/** The chats read so far, newest first and without a gap, and where the next older ones begin. */
export type ChatsList = {
  threads: readonly ChatThread[];
  /** Null once the oldest is there. */
  nextCursor: string | null;
  asOf: string;
  addedByFollowsAt: string | null;
  /** False while groups and discussions let nobody in. */
  joinsOpen: boolean;
  refreshSeconds: number;
};

export function chatKey({ kind, id }: Pick<ChatThread, 'kind' | 'id'>): string {
  return `${kind}:${id}`;
}

function notIn(rows: readonly ChatThread[]): (row: ChatThread) => boolean {
  const known = new Set(rows.map(chatKey));
  return (row) => !known.has(chatKey(row));
}

export function firstPage(page: ChatsPage): ChatsList {
  return {
    threads: page.threads,
    nextCursor: page.nextCursor,
    asOf: page.asOf,
    addedByFollowsAt: page.addedByFollowsAt,
    joinsOpen: page.joinsOpen,
    refreshSeconds: page.refreshSeconds,
  };
}

/**
 * The list after its first page was read again. The page speaks for its own range alone, so older
 * rows that were read stay, and a reader far down is not taken back. They go where chats may stand
 * between the two that nobody has read: when everything in the page has moved since the last read.
 */
export function withHead(list: ChatsList | undefined, page: ChatsPage): ChatsList {
  const head = firstPage(page);
  const last = page.threads.at(-1);
  if (list === undefined || page.nextCursor === null || last === undefined) return head;
  if (last.activityAt > list.asOf) return head;
  const isNew = notIn(page.threads);
  const below = list.threads.filter((row) => row.activityAt <= last.activityAt && isNew(row));
  if (below.length === 0) return head;
  return { ...head, threads: [...page.threads, ...below], nextCursor: list.nextCursor };
}

/** The list with the page that `cursor` asked for under it. */
export function withTail(list: ChatsList, page: ChatsPage, cursor: string): ChatsList {
  if (list.nextCursor !== cursor) return list;
  return {
    ...list,
    threads: [...list.threads, ...page.threads.filter(notIn(list.threads))],
    nextCursor: page.nextCursor,
  };
}

/** The list with one row changed; the same list where nothing is. */
export function withThread(
  list: ChatsList,
  kind: ChatKind,
  id: string,
  change: Partial<Pick<ChatThread, 'unread' | 'muted' | 'title'>>,
): ChatsList {
  const row = list.threads.find((each) => each.kind === kind && each.id === id);
  if (row === undefined) return list;
  const next = { ...row, ...change };
  if (next.unread === row.unread && next.muted === row.muted && next.title === row.title) {
    return list;
  }
  return { ...list, threads: list.threads.map((each) => (each === row ? next : each)) };
}

/**
 * The list once the newest words of a chat are known: they stand in its row, and it goes to the place
 * of their time, before the rows of the same time. A row's time never goes back: a photo is there only
 * once it is checked.
 */
export function withNewest(
  list: ChatsList,
  kind: ChatKind,
  id: string,
  { preview, activityAt }: Pick<ChatThread, 'preview' | 'activityAt'>,
): ChatsList {
  const at = list.threads.findIndex((each) => each.kind === kind && each.id === id);
  const row = list.threads[at];
  if (row === undefined) return list;
  if (activityAt <= row.activityAt) {
    const next = { ...row, preview };
    return { ...list, threads: list.threads.map((each) => (each === row ? next : each)) };
  }
  const others = list.threads.filter((each) => each !== row);
  const below = others.findIndex((each) => each.activityAt <= activityAt);
  const to = below === -1 ? others.length : below;
  return {
    ...list,
    threads: [...others.slice(0, to), { ...row, preview, activityAt }, ...others.slice(to)],
  };
}

export function without(list: ChatsList, kind: ChatKind, id: string): ChatsList {
  const threads = list.threads.filter((row) => row.kind !== kind || row.id !== id);
  return threads.length === list.threads.length ? list : { ...list, threads };
}

/**
 * What a filter can show at once from the rows of All: those of its kind. Undefined where none is
 * known and there may be some, so the filter waits instead of saying that there is none.
 */
export function onlyKind(list: ChatsList, kind: ChatKind): ChatsList | undefined {
  const threads = list.threads.filter((row) => row.kind === kind);
  return threads.length === 0 && list.nextCursor !== null ? undefined : { ...list, threads };
}
