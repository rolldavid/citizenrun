import { THREAD_POLL_MS, UNREAD_POLL_MS } from '@citizenrun/shared';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type { LiveThread } from './live-thread';
import { pageReads } from './page-reads-holder';
import { liveKeys } from './query-keys';
import type { Timers } from './timers';

// L-poll-fallback: the only polling in the app, while the socket is not open.

export type Poller = { start(): void; stop(): void; isRunning(): boolean };

export function createPoller(deps: {
  queryClient: QueryClient;
  liveThread: LiveThread;
  timers: Timers;
}): Poller {
  const { queryClient, liveThread, timers } = deps;
  let unreadTimer: ReturnType<typeof setInterval> | null = null;
  let threadTimer: ReturnType<typeof setInterval> | null = null;

  // Mounted queries only. A read that takes longer than an interval is left to finish: started again
  // at each poll it never would.
  const refetch = (queryKey: QueryKey): void => {
    void queryClient.refetchQueries({ queryKey, type: 'active' }, { cancelRefetch: false });
  };

  const pollUnread = (): void => {
    refetch(liveKeys.unreadCounts());
  };

  const pollThread = (): void => {
    const open = liveThread.get();
    if (open === null) return;
    const parts = pageReads();
    if (parts !== null) {
      parts.pollThread(queryClient, open);
      return;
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
