import type { ChatsUnread } from '@citizenrun/shared';
import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { storage } from '@/platform/storage';

import { liveKeys } from './query-keys';

// The mark on Chats in the menu: something new waits in a private chat. How much, nobody but the
// person's devices can know, and those chats are loaded on their own pages alone. So this says that there
// is something, never what or how many, and going to Chats puts it out.

/** From one question to the next, however much comes. */
const ASK_EVERY_MS = 3_000;
/** What the chats of this device wait for the answer at most. */
const HOLD_MS = 5_000;

let isLit = false;
let isInChats = false;
/** What the server last said, so that an answer it only repeats does not light the mark again. */
let wasWaiting = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (isLit === next) return;
  isLit = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const inChats = (): boolean => isInChats;

/** The question that has not been sent yet: all who ask meanwhile share it. */
let asking: Promise<void> | null = null;
let askedAt = -Infinity;
/** Whose question it is: with the person it is over, sent or not. */
let turn = 0;

/** Asks whether something waits. The server alone knows what is muted and what is only a request. */
function ask(client: QueryClient): Promise<void> {
  asking ??= (async () => {
    const own = turn;
    const since = Date.now() - askedAt;
    // A clock that was set back delays nothing for long.
    await pause(Math.max(0, ASK_EVERY_MS - Math.abs(since)));
    if (own !== turn) return;
    asking = null;
    askedAt = Date.now();
    if (isInChats) return;
    const queryKey = liveKeys.chatsUnread();
    await client.refetchQueries({ queryKey, type: 'active' });
    if (own !== turn) return;
    const state = client.getQueryState<ChatsUnread>(queryKey);
    if (state === undefined || state.dataUpdatedAt < askedAt || inChats()) return;
    // An older server does not say it.
    const counts: Partial<ChatsUnread> | undefined = state.data;
    if (counts?.waiting === true) set(true);
  })();
  return asking;
}

const now = (): boolean => isLit;
const onServer = (): boolean => false;

export const chatsMark = {
  /** A frame of the live connection, of whatever kind. What the person did elsewhere is not new. */
  heard: (raw: unknown, client: QueryClient): void => {
    if (typeof raw !== 'object' || raw === null || !('type' in raw)) return;
    // Of the first text of somebody unknown the server says that a request came.
    if (raw.type !== 'chat_queue' && raw.type !== 'request') return;
    if ('own' in raw && raw.own === true) return;
    if (!isInChats) void ask(client);
  },
  /**
   * Before the chats of this device fetch while the person is on another page: once they have, nothing
   * waits any more, and nobody would hear that something came.
   */
  beforeFetch: async (client: QueryClient): Promise<void> => {
    if (!isInChats) await Promise.race([ask(client), pause(HOLD_MS)]);
  },
  isInChats: (): boolean => isInChats,
  /** The server's word on whether something waits for this device: for what came while nobody listened. */
  answered: (waiting: boolean): void => {
    if (waiting && !wasWaiting && !isInChats) set(true);
    wasWaiting = waiting;
  },
  /** The person goes to Chats, or leaves them: what came until then is seen, in every tab. */
  setInChats: (next: boolean): void => {
    if (isInChats === next) return;
    isInChats = next;
    set(false);
    storage.announceChatsSeen();
  },
  /** Nobody is here, or somebody else. */
  forget: (): void => {
    turn += 1;
    asking = null;
    wasWaiting = false;
    askedAt = -Infinity;
    set(false);
  },
  /** Follows the other tabs of the browser. */
  follow: (): (() => void) =>
    storage.onChatsSeenElsewhere(() => {
      set(false);
    }),
};

export function useChatsMark(): boolean {
  return useSyncExternalStore(subscribe, now, onServer);
}
