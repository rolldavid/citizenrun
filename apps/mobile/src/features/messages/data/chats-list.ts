import type { ChatKind, ChatThread, ChatsPage } from './chat-types';

/** The chats read so far, newest first and without a gap, and where the next older ones begin. */
export type ChatsList = {
  threads: readonly ChatThread[];
  /** Null once the oldest is there. */
  nextCursor: string | null;
  asOf: string;
  addedByFollowsAt: string | null;
  refreshSeconds: number;
};

/** The server's order: the newest activity first, then the kind, then the id. */
function compare(a: ChatThread, b: ChatThread): number {
  if (a.activityAt !== b.activityAt) return a.activityAt > b.activityAt ? -1 : 1;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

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
  const below = list.threads.filter((row) => compare(row, last) > 0 && isNew(row));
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
