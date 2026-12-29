import { THREAD_POLL_MS, UNREAD_POLL_MS } from '@citizenrun/shared';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { isGone, limitedFor } from './live-reads';
import type { LiveThread } from './live-thread';
import { liveKeys } from './query-keys';
import { checkShown, noteGap, readOlderOnly } from './thread-history';
import type { Timers } from './timers';

// L-poll-fallback: the only polling in the app, while the socket is not open.

/** Without events, an older stretch of a thread on screen is read this often, in place of the newest page. */
const OLDER_EVERY = 6;

export type Poller = { start(): void; stop(): void; isRunning(): boolean };

export function createPoller(deps: {
  queryClient: QueryClient;
  liveThread: LiveThread;
  timers: Timers;
}): Poller {
  const { queryClient, liveThread, timers } = deps;
  let unreadTimer: ReturnType<typeof setInterval> | null = null;
  let threadTimer: ReturnType<typeof setInterval> | null = null;
  let ticks = 0;

  // Mounted queries only. A read that takes longer than an interval is left to finish: started again
  // at each poll it never would.
  const refetch = (queryKey: QueryKey): void => {
    void queryClient.refetchQueries(
      { queryKey, type: 'active', predicate: (query) => !isGone(query) },
      { cancelRefetch: false },
    );
  };

  const pollUnread = (): void => {
    refetch(liveKeys.unreadCounts());
  };

  const pollThread = (): void => {
    const open = liveThread.get();
    // The end of a limit reads the thread by itself.
    if (open === null || limitedFor(queryClient) > 0) return;
    ticks += 1;
    if (ticks % OLDER_EVERY === 0) {
      noteGap(queryClient);
      for (const queryKey of liveKeys.messages(open)) {
        for (const query of queryClient.getQueryCache().findAll({ queryKey, type: 'active' })) {
          if (checkShown(queryClient, query)) readOlderOnly(query);
        }
      }
    }
    refetch(liveKeys.conversation(open));
    for (const key of liveKeys.messages(open)) refetch(key);
  };

  return {
    start: () => {
      // A reconnect attempt must never reset the timers.
      if (unreadTimer !== null || threadTimer !== null) return;
      unreadTimer = timers.setInterval(pollUnread, UNREAD_POLL_MS);
      threadTimer = timers.setInterval(pollThread, THREAD_POLL_MS);
    },
    stop: () => {
      if (unreadTimer !== null) timers.clearInterval(unreadTimer);
      if (threadTimer !== null) timers.clearInterval(threadTimer);
      unreadTimer = null;
      threadTimer = null;
    },
    isRunning: () => unreadTimer !== null,
  };
}
