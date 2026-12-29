import { OLDER_APP } from '@citizenrun/db';
import type { AlertSwitches, Db, NoticeReader } from '@citizenrun/db';
import {
  LISTEN_DOWN_GRACE_MS,
  WS_CLOSE,
  WS_COUNT_COALESCE_MS,
  WS_MAX_CLIENT_FRAMES_PER_MINUTE,
  WS_MAX_SOCKETS_PER_USER,
  WS_SEND_BUFFER_LIMIT_BYTES,
  WS_SERVER_PING_MS,
  WS_SESSION_RECHECK_MS,
  WsPingSchema,
  assertNever,
} from '@citizenrun/shared';
import type { Logger, OsEvent, WsServerFrame } from '@citizenrun/shared';
import { WebSocket } from 'ws';
import type { RawData } from 'ws';
import { errorClassOf } from '../lib/process-errors.ts';
import { countUnreadMessages } from '../services/messages/unread.ts';
import { countUnreadNotifications } from '../services/notifications/unread.ts';
import { selectLiveSessionIds } from './hub-queries.ts';

// L-realtime-hub: the process's socket registry. Every replica receives every event and keeps only
// those for users with a socket here, so no session is sticky. Nothing here logs a frame, a token,
// a payload or a count.

const CLIENT_FRAME_WINDOW_MS = 60_000; // L-ws-protocol
const SHUTDOWN_CLOSE_WAIT_MS = 5_000; // L-realtime-hub

/** The members of a `ws` socket the hub uses. A `ws` WebSocket satisfies it. */
export type HubSocket = Pick<
  WebSocket,
  'readyState' | 'bufferedAmount' | 'send' | 'ping' | 'terminate' | 'close' | 'on'
>;

export type Hub = {
  /** `reader` is what the app of the socket can draw; an older app when it names no version. */
  add(socket: HubSocket, owner: { userId: string; sessionId: string; reader?: NoticeReader }): void;
  handle(event: OsEvent): void;
  listenerUp(afterReconnect: boolean): void;
  listenerDown(): void;
  isAccepting(): boolean;
  shutdown(): Promise<void>;
  /** Runs the 5-minute session re-check now; the hub's own interval calls it. */
  runSessionRecheck(): Promise<void>;
};

type Entry = {
  ws: HubSocket;
  userId: string;
  sessionId: string;
  reader: NoticeReader;
  openedAt: number;
  isAlive: boolean;
  frameTimes: number[];
};

type CountKind = 'unread' | 'notification';

function frameText(data: RawData): string {
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8');
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  return Buffer.from(data).toString('utf8');
}

/** The socket hub of this process (L-realtime-hub). Starts its ping and re-check intervals. */
export function createHub(deps: {
  db: Db;
  logger: Logger;
  now: () => Date;
  flags: AlertSwitches;
}): Hub {
  const { db, logger, now, flags } = deps;

  const registry = new Map<string, Set<Entry>>();
  let shuttingDown = false;
  let listenerDownLong = false;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingUnread = new Map<string, ReturnType<typeof setTimeout>>();
  const pendingNotification = new Map<string, ReturnType<typeof setTimeout>>();
  let shutdownPromise: Promise<void> | null = null;
  let onRegistryEmpty: (() => void) | null = null;

  const allEntries = (): Entry[] => [...registry.values()].flatMap((set) => [...set]);

  function remove(entry: Entry): void {
    const set = registry.get(entry.userId);
    if (set === undefined) {
      return;
    }
    set.delete(entry);
    if (set.size === 0) {
      registry.delete(entry.userId);
    }
    if (registry.size === 0 && onRegistryEmpty !== null) {
      onRegistryEmpty();
    }
  }

  function send(entry: Entry, frame: WsServerFrame): void {
    if (entry.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    if (entry.ws.bufferedAmount > WS_SEND_BUFFER_LIMIT_BYTES) {
      // A reader this far behind is stuck.
      entry.ws.terminate();
      logger.warn('realtime.socket_terminated', { userId: entry.userId, reason: 'buffer' });
      return;
    }
    entry.ws.send(JSON.stringify(frame));
  }

  function sendToUser(userId: string, frame: WsServerFrame): void {
    const set = registry.get(userId);
    if (set === undefined) {
      return;
    }
    for (const entry of [...set]) {
      send(entry, frame);
    }
  }

  function onClientFrame(entry: Entry, data: RawData, isBinary: boolean): void {
    // Every frame counts, valid or not, before it is parsed.
    const at = now().getTime();
    entry.frameTimes.push(at);
    entry.frameTimes = entry.frameTimes.filter((time) => at - time <= CLIENT_FRAME_WINDOW_MS);
    if (entry.frameTimes.length > WS_MAX_CLIENT_FRAMES_PER_MINUTE) {
      entry.ws.close(WS_CLOSE.tooManyFrames);
      return;
    }
    if (isBinary) {
      entry.ws.close(WS_CLOSE.badFrame);
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(frameText(data));
    } catch {
      entry.ws.close(WS_CLOSE.badFrame);
      return;
    }
    const ping = WsPingSchema.safeParse(raw);
    if (!ping.success) {
      entry.ws.close(WS_CLOSE.badFrame);
      return;
    }
    send(entry, { type: 'pong', id: ping.data.id });
  }

  async function sendNotificationCount(userId: string, reader: NoticeReader): Promise<void> {
    let unreadNotifications: number;
    try {
      unreadNotifications = await countUnreadNotifications(db, userId, flags, now(), reader);
    } catch (error) {
      logger.warn('realtime.count_failed', {
        userId,
        kind: 'notification' satisfies CountKind,
        errorClass: errorClassOf(error),
      });
      return;
    }
    for (const entry of [...(registry.get(userId) ?? [])]) {
      if (entry.reader.hasChats === reader.hasChats) {
        send(entry, { type: 'notification', unreadNotifications });
      }
    }
  }

  async function sendCount(userId: string, kind: CountKind): Promise<void> {
    const set = registry.get(userId);
    if (set === undefined) {
      return;
    }
    if (kind === 'notification') {
      // The count is of what the app lists, so an older app beside a newer one gets its own.
      const readers = new Set([...set].map((entry) => entry.reader.hasChats));
      for (const hasChats of readers) {
        await sendNotificationCount(userId, { hasChats });
      }
      return;
    }
    let frame: WsServerFrame;
    try {
      const counts = await countUnreadMessages(db, userId);
      frame = { type: 'unread', messages: counts.messages, requests: counts.requests };
    } catch (error) {
      logger.warn('realtime.count_failed', { userId, kind, errorClass: errorClassOf(error) });
      return;
    }
    // The sockets of the user when the window ends receive the state after its last write.
    sendToUser(userId, frame);
  }

  // Trailing coalescing: the first event of a burst starts the window; later ones add nothing.
  function scheduleCount(
    pending: Map<string, ReturnType<typeof setTimeout>>,
    userId: string,
    kind: CountKind,
  ): void {
    if (pending.has(userId)) {
      return;
    }
    const timer = setTimeout(() => {
      pending.delete(userId);
      void sendCount(userId, kind);
    }, WS_COUNT_COALESCE_MS);
    timer.unref();
    pending.set(userId, timer);
  }

  function pingTick(): void {
    for (const entry of allEntries()) {
      if (!entry.isAlive) {
        entry.ws.terminate();
        continue;
      }
      entry.isAlive = false;
      if (entry.ws.readyState === WebSocket.OPEN) {
        entry.ws.ping();
      }
    }
  }

  async function runSessionRecheck(): Promise<void> {
    const entries = allEntries();
    const ids = [...new Set(entries.map((entry) => entry.sessionId))];
    if (ids.length === 0) {
      return;
    }
    let live: Set<string>;
    try {
      live = await selectLiveSessionIds(db, ids);
    } catch (error) {
      logger.warn('realtime.recheck_failed', { errorClass: errorClassOf(error) });
      return;
    }
    for (const entry of entries) {
      if (!live.has(entry.sessionId)) {
        entry.ws.close(WS_CLOSE.sessionEnded);
      }
    }
  }

  const pingInterval = setInterval(pingTick, WS_SERVER_PING_MS);
  pingInterval.unref();
  const recheckInterval = setInterval(() => {
    void runSessionRecheck();
  }, WS_SESSION_RECHECK_MS);
  recheckInterval.unref();

  return {
    add(socket, owner): void {
      // The route refuses first; these cover the race between its check and the open.
      if (shuttingDown) {
        socket.close(WS_CLOSE.goingAway);
        return;
      }
      if (listenerDownLong) {
        socket.close(WS_CLOSE.tryAgainLater);
        return;
      }
      const entry: Entry = {
        ws: socket,
        userId: owner.userId,
        sessionId: owner.sessionId,
        reader: owner.reader ?? OLDER_APP,
        openedAt: now().getTime(),
        isAlive: true,
        frameTimes: [],
      };
      socket.on('pong', () => {
        entry.isAlive = true;
      });
      socket.on('message', (data, isBinary) => {
        onClientFrame(entry, data, isBinary);
      });
      socket.on('close', () => {
        remove(entry);
      });
      // A protocol error is followed by `close`; an `error` with no listener would crash the process.
      socket.on('error', () => undefined);
      let set = registry.get(owner.userId);
      if (set === undefined) {
        set = new Set();
        registry.set(owner.userId, set);
      }
      set.add(entry);
      // The cap is per replica. The oldest leaves the set before its close arrives, so the
      // count is right at once.
      while (set.size > WS_MAX_SOCKETS_PER_USER) {
        const oldest = set.values().next();
        if (oldest.done === true) {
          break;
        }
        set.delete(oldest.value);
        oldest.value.ws.close(WS_CLOSE.replaced);
      }
    },

    handle(event): void {
      if (shuttingDown) {
        return;
      }
      if (!registry.has(event.u)) {
        return;
      }
      switch (event.t) {
        case 'message':
          sendToUser(event.u, { type: 'message', conversationId: event.c, messageId: event.m });
          return;
        case 'read':
          sendToUser(event.u, { type: 'read', conversationId: event.c, messageId: event.m });
          return;
        case 'request':
          sendToUser(event.u, { type: 'request', conversationId: event.c });
          return;
        case 'unread':
          scheduleCount(pendingUnread, event.u, 'unread');
          return;
        case 'notification':
          scheduleCount(pendingNotification, event.u, 'notification');
          return;
        case 'session_ended': {
          const set = registry.get(event.u);
          for (const entry of set === undefined ? [] : [...set]) {
            if (event.s === undefined || entry.sessionId === event.s) {
              entry.ws.close(WS_CLOSE.sessionEnded);
            }
          }
          return;
        }
        default:
          return assertNever(event);
      }
    },

    listenerUp(afterReconnect): void {
      if (graceTimer !== null) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      listenerDownLong = false;
      if (afterReconnect) {
        // Events sent while the listener was down are lost by design (D-234).
        for (const entry of allEntries()) {
          send(entry, { type: 'resync' });
        }
      }
    },

    listenerDown(): void {
      if (graceTimer !== null || listenerDownLong) {
        return;
      }
      graceTimer = setTimeout(() => {
        graceTimer = null;
        listenerDownLong = true;
        for (const entry of allEntries()) {
          entry.ws.close(WS_CLOSE.tryAgainLater);
        }
      }, LISTEN_DOWN_GRACE_MS);
      graceTimer.unref();
    },

    isAccepting(): boolean {
      return !shuttingDown && !listenerDownLong;
    },

    shutdown(): Promise<void> {
      if (shutdownPromise !== null) {
        return shutdownPromise;
      }
      shuttingDown = true;
      clearInterval(pingInterval);
      clearInterval(recheckInterval);
      if (graceTimer !== null) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      for (const timer of [...pendingUnread.values(), ...pendingNotification.values()]) {
        clearTimeout(timer);
      }
      pendingUnread.clear();
      pendingNotification.clear();
      shutdownPromise = new Promise<void>((resolve) => {
        let waitTimer: ReturnType<typeof setTimeout> | null = null;
        const finish = (): void => {
          onRegistryEmpty = null;
          if (waitTimer !== null) {
            clearTimeout(waitTimer);
            waitTimer = null;
          }
          for (const entry of allEntries()) {
            entry.ws.terminate();
          }
          resolve();
        };
        const entries = allEntries();
        if (entries.length === 0) {
          finish();
          return;
        }
        onRegistryEmpty = finish;
        waitTimer = setTimeout(finish, SHUTDOWN_CLOSE_WAIT_MS);
        waitTimer.unref();
        for (const entry of entries) {
          entry.ws.close(WS_CLOSE.goingAway);
        }
      });
      return shutdownPromise;
    },

    runSessionRecheck,
  };
}
