import { focusManager, onlineManager } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { afterSignIn } from '@/lib/session-generation';
import { afterSessionEnding, isSessionEnding } from '@/lib/session-state';
import { push } from '@/platform/push';
import { queryClient as queryClientModule } from '@/platform/query-client';
import { session } from '@/platform/session';

import { createRealtimeConnection } from './connection';
import type { RealtimeConnection } from './connection';
import { createDispatcher } from './dispatch';
import { chatsMark } from './chats-mark';
import { liveRooms } from './live-rooms';
import { liveSocket, liveThread, showWhileForeground } from './live-thread';
import { createPoller } from './polling';
import { liveKeys } from './query-keys';
import { createRoomsElsewhere } from './rooms-elsewhere';
import { systemTimers } from './timers';

/** Where every app reads again because the server said so, each does it within this much time. */
const RESYNC_SPREAD_MS = 5_000;

type Runtime = {
  queryClient: QueryClient;
  connection: RealtimeConnection;
  rooms: ReturnType<typeof createRoomsElsewhere>;
  /** Forgets what was still to be read again. */
  settle: () => void;
  subscribeCache: (onChange: () => void) => () => void;
};

function createRuntime(queryClient: QueryClient): Runtime {
  const dispatcher = createDispatcher(queryClient, liveThread);
  const poller = createPoller({ queryClient, liveThread, timers: systemTimers });
  let resyncTimer: ReturnType<typeof systemTimers.setTimeout> | null = null;
  const settle = (): void => {
    if (resyncTimer !== null) systemTimers.clearTimeout(resyncTimer);
    resyncTimer = null;
  };
  const resyncSoon = (): void => {
    resyncTimer ??= systemTimers.setTimeout(() => {
      resyncTimer = null;
      dispatcher.resync();
    }, Math.random() * RESYNC_SPREAD_MS);
  };
  const startIfSomebodyIsHere = (): void => {
    // Nobody is where the end this device asked for has come.
    if (queryClient.getQueryData(liveKeys.me()) === undefined) return;
    void queryClient.refetchQueries({ queryKey: liveKeys.me() }).then(() => {
      const state = queryClient.getQueryState(liveKeys.me());
      if (state?.status === 'success' && state.data !== undefined) connection.start();
    });
  };
  // The session ended (WS_CLOSE.sessionEnded), but one may exist again: a sign-in that replaced the
  // cookie, a newly adopted token. One under way is waited for: its cookie comes with its answer. A 401
  // here makes the mutator sign the person out, and the session effect stops the connection. A 4401 for
  // an end this device asked for (an account deletion) is left to the flow that ends the session, so its
  // Me check cannot race that flow's navigation; nor can one that waited for the sign-in before it.
  const onSessionEnded = (): void => {
    if (isSessionEnding()) return;
    afterSignIn(() => {
      afterSessionEnding(startIfSomebodyIsHere);
    });
  };
  const connection = createRealtimeConnection({
    openSocket: (clientHeader) => session.openRealtimeSocket(clientHeader),
    clientHeader: () => session.client.header,
    dispatch: (frame) => {
      if (frame.type !== 'resync') {
        dispatcher.dispatch(frame);
        return;
      }
      resyncSoon();
      // The room on screen spreads its own question.
      liveRooms.reader()?.opened();
    },
    onOpen: (isCrowd) => {
      if (isCrowd) resyncSoon();
      else {
        settle();
        dispatcher.resync();
      }
      liveRooms.reader()?.opened();
    },
    onOther: (raw) => {
      chatsMark.heard(raw, queryClient);
      liveRooms.reader()?.frame(raw);
    },
    onClosed: (code) => liveRooms.reader()?.closed(code),
    onSessionEnded,
    random: () => Math.random(),
    timers: systemTimers,
    poller,
  });
  liveSocket.follow(() => connection.state() === 'open');
  liveRooms.carry((text) => connection.send(text));
  const rooms = createRoomsElsewhere(queryClient);
  liveRooms.readElsewhere(rooms);
  return {
    queryClient,
    connection,
    rooms,
    settle,
    subscribeCache: (onChange) => queryClient.getQueryCache().subscribe(onChange),
  };
}

/** L-realtime-client's hook: the one live connection, mounted once by the root view-model. */
export function useLiveUpdates(): void {
  // The platform module's client, the one the provider holds: the root view-model runs above the
  // provider, as useMe does.
  const [runtime] = useState(() => createRuntime(queryClientModule.get()));
  const { connection, rooms, settle } = runtime;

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
      rooms.stop();
      settle();
      push.setForegroundFilter(() => true);
    };
  }, [connection, rooms, settle]);

  useEffect(() => {
    if (painted && signedIn) {
      connection.focusChanged(focusManager.isFocused());
      connection.onlineChanged(onlineManager.isOnline());
      connection.start();
    } else {
      connection.stop();
      rooms.stop();
      settle();
    }
  }, [painted, signedIn, connection, rooms, settle]);
}
