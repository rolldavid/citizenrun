import { focusManager, hashKey, onlineManager } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { isSessionEnding } from '@/lib/session-state';
import { push } from '@/platform/push';
import { queryClient as queryClientModule } from '@/platform/query-client';
import { session } from '@/platform/session';

import { createRealtimeConnection } from './connection';
import type { RealtimeConnection } from './connection';
import { createDispatcher } from './dispatch';
import { endLive } from './live-session';
import { liveSocket, liveThread, showWhileForeground } from './live-thread';
import { createPoller } from './polling';
import { liveKeys } from './query-keys';
import { systemTimers } from './timers';

type Runtime = {
  queryClient: QueryClient;
  connection: RealtimeConnection;
  subscribeCache: (onChange: () => void) => () => void;
};

function createRuntime(queryClient: QueryClient): Runtime {
  const dispatcher = createDispatcher(queryClient, liveThread);
  const poller = createPoller({ queryClient, liveThread, timers: systemTimers });
  // The session ended (WS_CLOSE.sessionEnded), but one may exist again: a sign-in that replaced the
  // cookie, a newly adopted token. A 401 here makes the mutator sign the person out, and the session
  // effect stops the connection. A 4401 for an end this device asked for (an account deletion) is
  // left to the flow that ends the session, so its Me check cannot race that flow's navigation.
  const onSessionEnded = (): void => {
    if (isSessionEnding()) return;
    void queryClient.refetchQueries({ queryKey: liveKeys.me() }).then(() => {
      const state = queryClient.getQueryState(liveKeys.me());
      if (state?.status === 'success' && state.data !== undefined) connection.start();
    });
  };
  const connection = createRealtimeConnection({
    openSocket: (clientHeader) => session.openRealtimeSocket(clientHeader),
    clientHeader: () => session.client.header,
    dispatch: (frame) => {
      dispatcher.dispatch(frame);
    },
    onOpen: () => {
      dispatcher.resync();
    },
    onSessionEnded,
    random: () => Math.random(),
    timers: systemTimers,
    poller,
  });
  liveSocket.follow(() => connection.state() === 'open');
  return {
    queryClient,
    connection,
    subscribeCache: (onChange) => queryClient.getQueryCache().subscribe(onChange),
  };
}

/** L-realtime-client's hook: the one live connection, mounted once by the root view-model. */
export function useLiveUpdates(): void {
  // The platform module's client, the one the provider holds: the root view-model runs above the
  // provider, as useMe does.
  const [runtime] = useState(() => createRuntime(queryClientModule.get()));
  const { connection } = runtime;

  // A session exists while GET /v1/me has data: a sign-out clears the cache.
  const signedIn = useSyncExternalStore(
    runtime.subscribeCache,
    () => runtime.queryClient.getQueryData(liveKeys.me()) !== undefined,
    () => false,
  );

  // D-195: the socket never opens before a frame has been drawn.
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setPainted(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const unsubscribeFocus = focusManager.subscribe((focused) => {
      connection.focusChanged(focused);
    });
    const unsubscribeOnline = onlineManager.subscribe((online) => {
      connection.onlineChanged(online);
    });
    push.setForegroundFilter(showWhileForeground);
    return () => {
      unsubscribeFocus();
      unsubscribeOnline();
      connection.stop();
      push.setForegroundFilter(() => true);
    };
  }, [connection]);

  // Me leaves the cache with its session, also when the next one begins in the same turn.
  useEffect(() => {
    const me = hashKey(liveKeys.me());
    return runtime.queryClient.getQueryCache().subscribe(({ type, query }) => {
      if (type === 'removed' && query.queryHash === me) endLive();
    });
  }, [runtime]);

  useEffect(() => {
    if (painted && signedIn) {
      connection.focusChanged(focusManager.isFocused());
      connection.onlineChanged(onlineManager.isOnline());
      connection.start();
    } else {
      connection.stop();
    }
  }, [painted, signedIn, connection]);
}
