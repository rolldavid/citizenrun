import type { QueryClient } from '@tanstack/react-query';

import { readHeadOnly, readWhole, noteRow } from './list-head';
import {
  CONVERSATION_PACE,
  LIST_PACE,
  PAGE_PACE,
  askRead,
  isGone,
  limitedFor,
  markStale,
} from './live-reads';
import type { Pace } from './live-reads';
import { holdLive } from './live-session';
import { COMPANION_MS } from './page-reads-holder';
import { liveKeys } from './query-keys';
import { checkShown, noteGap, noteMessage, readOlderOnly } from './thread-history';

// L-realtime-dispatch: what one event, one tick of the poll and one reconnect read. Only mounted
// queries are read; the others are marked out of date.

/** The lists are read whole after a gap, and at most this often: a socket that keeps dropping reads their tops. */
export const WHOLE_LISTS_MS = 60_000;
/** Without events, an older stretch of a thread on screen is read this often, in place of the newest page. */
const OLDER_EVERY = 6;

/** What is kept of one session's events. */
type Heard = {
  isLive: () => boolean;
  messageAt: number;
  wholeListsAt: number;
  wholeListsTimer: ReturnType<typeof setTimeout> | null;
  ticks: number;
};
const sessions = new WeakMap<QueryClient, Heard>();

/** What was kept of the last session says nothing in this one. */
function heardBy(client: QueryClient): Heard {
  const last = sessions.get(client);
  if (last?.isLive() === true) return last;
  if (last !== undefined && last.wholeListsTimer !== null) clearTimeout(last.wholeListsTimer);
  const heard: Heard = {
    isLive: holdLive(client),
    messageAt: -Infinity,
    wholeListsAt: -Infinity,
    wholeListsTimer: null,
    ticks: 0,
  };
  sessions.set(client, heard);
  return heard;
}

/** One read of a conversation's data (E-MSG-03). */
export function refreshConversation(client: QueryClient, conversationId: string): void {
  const queryKey = liveKeys.conversation(conversationId);
  markStale(client, queryKey);
  for (const query of client.getQueryCache().findAll({ queryKey })) {
    askRead(client, query, CONVERSATION_PACE);
  }
}

/** One read of a thread: its newest page, or the older stretch that holds the message. */
export function refreshThread(
  client: QueryClient,
  conversationId: string,
  messageId: string | null,
): void {
  for (const queryKey of liveKeys.messages(conversationId)) {
    markStale(client, queryKey);
    for (const query of client.getQueryCache().findAll({ queryKey })) {
      const asked = noteMessage(query, messageId);
      if (asked === 'recent') askRead(client, query, PAGE_PACE);
      if (asked === 'older') readOlder(client, query);
    }
  }
}

type AnyQuery = Parameters<typeof askRead>[1];

function readOlder(client: QueryClient, query: AnyQuery): void {
  askRead(client, query, PAGE_PACE, {
    join: true,
    before: () => {
      readOlderOnly(query);
    },
  });
}

/** Keeps which messages are on screen, and reads their stretch when events may have been missed since it was read. */
export function showMessages(
  client: QueryClient,
  conversationId: string,
  messageIds: readonly string[],
): void {
  for (const queryKey of liveKeys.messages(conversationId)) {
    for (const query of client.getQueryCache().findAll({ queryKey })) {
      if (checkShown(client, query, messageIds)) readOlder(client, query);
    }
  }
}

function readHeads(
  client: QueryClient,
  keys: ReturnType<typeof liveKeys.notifications>,
  id: string | null,
  pace: Pace,
): void {
  for (const queryKey of keys) {
    markStale(client, queryKey);
    for (const query of client.getQueryCache().findAll({ queryKey, type: 'active' })) {
      if (id !== null) noteRow(query, id);
      askRead(client, query, pace, {
        join: true,
        before: () => {
          readHeadOnly(query);
        },
      });
    }
  }
}

/** The top of each mounted conversation list (E-MSG-01), and the row of the conversation named. */
export function refreshConversationLists(client: QueryClient, conversationId: string | null): void {
  readHeads(client, liveKeys.conversationLists(), conversationId, LIST_PACE);
}

/** The top of the Activity list (E-NOTIF-01). */
export function refreshNotifications(client: QueryClient): void {
  readHeads(client, liveKeys.notifications(), null, LIST_PACE);
}

/** Every loaded page of the conversation lists and of Activity. */
export function refreshWholeLists(client: QueryClient): void {
  for (const queryKey of [...liveKeys.conversationLists(), ...liveKeys.notifications()]) {
    markStale(client, queryKey);
    for (const query of client.getQueryCache().findAll({ queryKey, type: 'active' })) {
      readWhole(query);
      askRead(client, query, LIST_PACE);
    }
  }
}

/** Whole when that is due, else the tops now and the rest when it is. */
function readLists(client: QueryClient): void {
  const heard = heardBy(client);
  const wait = heard.wholeListsAt + WHOLE_LISTS_MS - Date.now();
  if (wait <= 0) {
    heard.wholeListsAt = Date.now();
    refreshWholeLists(client);
    return;
  }
  refreshConversationLists(client, null);
  refreshNotifications(client);
  heard.wholeListsTimer ??= setTimeout(() => {
    if (!heard.isLive()) return;
    heard.wholeListsTimer = null;
    heard.wholeListsAt = Date.now();
    refreshWholeLists(client);
  }, wait);
}

export function onMessage(
  client: QueryClient,
  conversationId: string,
  messageId: string | null,
): void {
  heardBy(client).messageAt = Date.now();
  refreshThread(client, conversationId, messageId);
  refreshConversation(client, conversationId);
  refreshConversationLists(client, conversationId);
}

/**
 * A block and an account that goes send `unread` alone: the open thread asks whether it is still
 * there, and the lists may hold the row anywhere.
 */
export function onUnread(client: QueryClient, open: string | null): void {
  const heard = heardBy(client);
  const isOfMessage = Date.now() - heard.messageAt < COMPANION_MS;
  // One message accounts for one frame.
  heard.messageAt = -Infinity;
  if (isOfMessage) return;
  if (open !== null) {
    const queryKey = liveKeys.conversation(open);
    const isLost = client.getQueryCache().findAll({ queryKey }).some(isGone);
    if (!isLost) refreshConversation(client, open);
  }
  readLists(client);
}

export function onResync(client: QueryClient, open: string | null): void {
  noteGap(client);
  readLists(client);
  if (open === null) return;
  refreshConversation(client, open);
  // The stretch on screen too, when it is an older one.
  for (const queryKey of liveKeys.messages(open)) {
    for (const query of client.getQueryCache().findAll({ queryKey })) checkShown(client, query);
  }
  refreshThread(client, open, null);
}

/** One tick of the poll. A read that takes longer than a tick is left to finish: started again at each it never would. */
export function pollThread(client: QueryClient, open: string): void {
  // The end of a limit reads the thread by itself.
  if (limitedFor(client) > 0) return;
  const heard = heardBy(client);
  heard.ticks += 1;
  if (heard.ticks % OLDER_EVERY === 0) {
    noteGap(client);
    for (const queryKey of liveKeys.messages(open)) {
      for (const query of client.getQueryCache().findAll({ queryKey, type: 'active' })) {
        if (checkShown(client, query)) readOlderOnly(query);
      }
    }
  }
  for (const queryKey of [liveKeys.conversation(open), ...liveKeys.messages(open)]) {
    void client.refetchQueries(
      { queryKey, type: 'active', predicate: (query) => !isGone(query) },
      { cancelRefetch: false },
    );
  }
}
