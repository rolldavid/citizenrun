import { useSyncExternalStore } from 'react';

import { holdLive } from '@/lib/realtime/live-session';
import { queryClient } from '@/platform/query-client';

import type { ChatsFilter } from '../data/chat-types';

let kept: { filter: ChatsFilter; isLive: () => boolean } | null = null;
const listeners = new Set<() => void>();

function listen(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function current(): ChatsFilter {
  return kept?.isLive() === true ? kept.filter : 'all';
}

function keep(filter: ChatsFilter): void {
  kept = { filter, isLive: holdLive(queryClient.get()) };
  for (const listener of listeners) listener();
}

/**
 * The filter of the inbox. It stays as the person left it while the app runs, also when Chats is
 * closed and opened again, and it is All for whoever signs in next.
 */
export function useKeptFilter(): [ChatsFilter, (filter: ChatsFilter) => void] {
  return [useSyncExternalStore(listen, current, current), keep];
}

/** Test seam: nothing kept. Production code never calls it. */
export function forgetFilterForTests(): void {
  kept = null;
}
