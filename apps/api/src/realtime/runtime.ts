import type { AlertSwitches, Db } from '@citizenrun/db';
import type { Logger } from '@citizenrun/shared';
import { createHub } from './hub.ts';
import type { Hub } from './hub.ts';
import { createListener } from './listener.ts';
import type { Listener } from './listener.ts';

// The one place the listener and the hub are wired (03d section 7.4), used by server.ts and by the
// test harness, so the suite runs the boot and shutdown code the process runs.

export type Realtime = { hub: Hub; listener: Listener; stop(): Promise<void> };
export type RealtimeHooks = {
  onListenerUp?: (afterReconnect: boolean) => void;
  onListenerDown?: () => void;
};

/**
 * Creates the hub and the process's one LISTEN connection, whose events go to the hub, and waits
 * for the listener's first attempt (which never rejects: a database that is down at boot is
 * retried). `stop()` shuts the hub down (sockets close with 1001, upgrades answer 503), then stops
 * the listener; a second call returns the first call's promise.
 */
export async function startRealtime(options: {
  db: Db;
  databaseUrl: string;
  logger: Logger;
  now: () => Date;
  random: () => number;
  /** The switches the unread count of a notification frame reads. */
  flags: AlertSwitches;
  hooks?: RealtimeHooks;
}): Promise<Realtime> {
  const { db, databaseUrl, logger, now, random, flags, hooks } = options;
  const hub = createHub({ db, logger, now, flags });
  const listener = createListener({
    databaseUrl,
    logger,
    random,
    onEvent: (event) => {
      hub.handle(event);
    },
    onUp: (afterReconnect) => {
      hub.listenerUp(afterReconnect);
      hooks?.onListenerUp?.(afterReconnect);
    },
    onDown: () => {
      hub.listenerDown();
      hooks?.onListenerDown?.();
    },
  });
  await listener.start();

  let stopping: Promise<void> | null = null;
  return {
    hub,
    listener,
    stop(): Promise<void> {
      stopping ??= (async () => {
        await hub.shutdown();
        await listener.stop();
      })();
      return stopping;
    },
  };
}
