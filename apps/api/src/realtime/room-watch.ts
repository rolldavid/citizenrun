import type { Db } from '@citizenrun/db';
import { ROOM_WATCH } from '@citizenrun/shared';
import type { Logger, WsAnyServerFrame } from '@citizenrun/shared';
import { errorClassOf } from '../lib/process-errors.ts';
import { groupMemberIds, stillWatching, watchableRevision } from '../services/rooms/watch.ts';

// Telling open apps that a room has changed. A socket watches at most one room, the one on its screen.
// A notice says which room and up to which revision, and nothing of what was written or by whom; the
// app then asks for the changes, which checks its membership again. For each room there is one notice
// on the way, never a queue, and all watchers together decide how far apart notices are, so a very
// busy discussion makes them later and not more. A room with few open apps never waits for the others,
// nor does somebody who was answered. Nothing here logs a room or a person.

/** What this part needs of a socket of the hub. */
export type Watcher = {
  readonly userId: string;
  /** The app of this socket knows the frames of rooms: it has sent one. */
  knowsRooms: boolean;
  roomId: string | null;
  seq: number;
};

type RoomNotice = { revision: number; reset: boolean };

export type RoomWatch<W extends Watcher> = {
  /** The app opened a room, or left it with null. */
  watch(watcher: W, roomId: string | null, seq: number): void;
  /** A socket closed. */
  drop(watcher: W): void;
  changed(roomId: string, change: RoomNotice & { group: boolean }): void;
  /** One person was answered in a room: their open apps need not wait for the notice of all. */
  answered(userId: string, roomId: string, revision: number): void;
  /** One person is out of a room. */
  out(userId: string, roomId: string): void;
  /** Nobody may see a room any more. */
  shut(roomId: string): void;
  reset(userId: string): void;
  /** Looks at every watch again; the hub calls it with its sessions. */
  recheck(): Promise<void>;
  stop(): void;
};

export function createRoomWatch<W extends Watcher>(deps: {
  db: Db;
  logger: Logger;
  now: () => Date;
  send: (watcher: W, frame: WsAnyServerFrame) => void;
  socketsOf: (userId: string) => Iterable<W>;
}): RoomWatch<W> {
  const { db, logger, now, send, socketsOf } = deps;

  const watchers = new Map<string, Set<W>>();
  let watching = 0;
  const notices = new Map<string, RoomNotice & { timer: ReturnType<typeof setTimeout> }>();
  const groupNotices = new Map<string, RoomNotice & { timer: ReturnType<typeof setTimeout> }>();
  // Rooms whose membership is being looked up, with what was heard meanwhile: the newest revision, and
  // who is out since.
  type Heard = { checks: number; revision: number; out: Set<string>; shut: boolean };
  const heard = new Map<string, Heard>();
  const waiting: Array<{ watcher: W; roomId: string; seq: number }> = [];
  let checking = 0;
  let stopped = false;

  function spreadMs(roomId: string): number {
    const { perWatcherMs, leastMs, mostMs } = ROOM_WATCH.spread;
    if ((watchers.get(roomId)?.size ?? 0) <= ROOM_WATCH.smallRoom) {
      return leastMs;
    }
    return Math.min(mostMs, Math.max(leastMs, watching * perWatcherMs));
  }

  function leave(watcher: W): void {
    if (watcher.roomId === null) {
      return;
    }
    const set = watchers.get(watcher.roomId);
    if (set?.delete(watcher) === true) {
      watching -= 1;
      if (set.size === 0) {
        watchers.delete(watcher.roomId);
      }
    }
    watcher.roomId = null;
  }

  function enter(watcher: W, roomId: string): void {
    leave(watcher);
    let set = watchers.get(roomId);
    if (set === undefined) {
      set = new Set();
      watchers.set(roomId, set);
    }
    set.add(watcher);
    watcher.roomId = roomId;
    watching += 1;
  }

  /** Sends to many sockets, some at a time, so that the process answers others in between. */
  async function sendAll(
    to: readonly W[],
    frame: WsAnyServerFrame,
    still: (watcher: W) => boolean,
  ) {
    for (let from = 0; from < to.length && !stopped; from += ROOM_WATCH.socketsAtOnce) {
      if (from > 0) {
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      }
      for (const watcher of to.slice(from, from + ROOM_WATCH.socketsAtOnce)) {
        if (still(watcher)) {
          send(watcher, frame);
        }
      }
    }
  }

  function frameOf(roomId: string, notice: RoomNotice): WsAnyServerFrame {
    return {
      type: 'room',
      roomId,
      revision: notice.revision,
      spreadMs: spreadMs(roomId),
      ...(notice.reset ? { reset: true } : {}),
    };
  }

  function tellWatchers(roomId: string): void {
    const notice = notices.get(roomId);
    notices.delete(roomId);
    if (notice === undefined) {
      return;
    }
    void sendAll(
      [...(watchers.get(roomId) ?? [])],
      frameOf(roomId, notice),
      (watcher) => watcher.roomId === roomId,
    );
  }

  /** A group also tells its members who have another screen open; a discussion never does. */
  async function tellGroup(roomId: string): Promise<void> {
    const notice = groupNotices.get(roomId);
    groupNotices.delete(roomId);
    if (notice === undefined) {
      return;
    }
    let members: string[];
    try {
      members = await groupMemberIds(db, roomId);
    } catch (error) {
      logger.warn('realtime.room_members_failed', { errorClass: errorClassOf(error) });
      return;
    }
    const others = members
      .flatMap((userId) => [...socketsOf(userId)])
      .filter((watcher) => watcher.knowsRooms && watcher.roomId !== roomId);
    await sendAll(others, frameOf(roomId, notice), () => true);
  }

  /** Puts a change on the way, or adds it to the one that is. */
  function plan(
    into: typeof notices,
    roomId: string,
    notice: RoomNotice,
    delayMs: number,
    tell: (roomId: string) => void,
  ): void {
    const pending = into.get(roomId);
    if (pending !== undefined) {
      pending.revision = Math.max(pending.revision, notice.revision);
      pending.reset ||= notice.reset;
      return;
    }
    const timer = setTimeout(() => {
      tell(roomId);
    }, delayMs);
    timer.unref();
    into.set(roomId, { revision: notice.revision, reset: notice.reset, timer });
  }

  async function check(watcher: W, roomId: string, seq: number): Promise<void> {
    const listen = heard.get(roomId) ?? {
      checks: 0,
      revision: 0,
      out: new Set<string>(),
      shut: false,
    };
    listen.checks += 1;
    heard.set(roomId, listen);
    let revision: number | null = null;
    try {
      revision = await watchableRevision(db, { roomId, userId: watcher.userId, now: now() });
    } catch (error) {
      logger.warn('realtime.room_watch_failed', { errorClass: errorClassOf(error) });
    } finally {
      listen.checks -= 1;
      if (listen.checks === 0) {
        heard.delete(roomId);
      }
    }
    // The app has opened another room, or closed, while this was looked up.
    if (stopped || watcher.seq !== seq) {
      return;
    }
    if (revision === null || listen.shut || listen.out.has(watcher.userId)) {
      send(watcher, { type: 'watch_refused', seq });
      return;
    }
    enter(watcher, roomId);
    send(watcher, {
      type: 'watching',
      roomId,
      seq,
      // A change that came between the look and now is not lost.
      revision: Math.max(revision, listen.revision),
      spreadMs: spreadMs(roomId),
    });
  }

  function nextCheck(): void {
    while (checking < ROOM_WATCH.checksAtOnce && !stopped) {
      const next = waiting.shift();
      if (next === undefined) {
        return;
      }
      if (next.watcher.seq !== next.seq) {
        continue;
      }
      checking += 1;
      void check(next.watcher, next.roomId, next.seq).finally(() => {
        checking -= 1;
        nextCheck();
      });
    }
  }

  function out(userId: string, roomId: string): void {
    heard.get(roomId)?.out.add(userId);
    for (const watcher of [...socketsOf(userId)]) {
      if (watcher.roomId === roomId) {
        leave(watcher);
      }
      if (watcher.knowsRooms) {
        send(watcher, { type: 'room_out', roomId });
      }
    }
  }

  return {
    watch(watcher, roomId, seq) {
      watcher.knowsRooms = true;
      watcher.seq = seq;
      leave(watcher);
      if (roomId !== null) {
        waiting.push({ watcher, roomId, seq });
        nextCheck();
      }
    },

    drop(watcher) {
      leave(watcher);
      watcher.seq = -1;
    },

    changed(roomId, { group, revision, reset }) {
      if (stopped) {
        return;
      }
      const listen = heard.get(roomId);
      if (listen !== undefined) {
        listen.revision = Math.max(listen.revision, revision);
      }
      if (watchers.has(roomId)) {
        plan(notices, roomId, { revision, reset }, spreadMs(roomId), tellWatchers);
      }
      if (group) {
        plan(groupNotices, roomId, { revision, reset }, ROOM_WATCH.groupMs, (id) => {
          void tellGroup(id);
        });
      }
    },

    answered(userId, roomId, revision) {
      for (const watcher of socketsOf(userId)) {
        if (!stopped && watcher.roomId === roomId) {
          send(watcher, { type: 'room', roomId, revision, spreadMs: 0 });
        }
      }
    },

    out,

    shut(roomId) {
      const listen = heard.get(roomId);
      if (listen !== undefined) {
        listen.shut = true;
      }
      const set = [...(watchers.get(roomId) ?? [])];
      for (const watcher of set) {
        leave(watcher);
      }
      void sendAll(set, { type: 'room_out', roomId }, () => true);
    },

    reset(userId) {
      for (const watcher of socketsOf(userId)) {
        if (watcher.knowsRooms) {
          send(watcher, { type: 'rooms_reset' });
        }
      }
    },

    async recheck() {
      for (const [roomId, set] of [...watchers]) {
        const userIds = [...new Set([...set].map((watcher) => watcher.userId))];
        let allowed: Set<string>;
        try {
          allowed = await stillWatching(db, { roomId, userIds, now: now() });
        } catch (error) {
          logger.warn('realtime.room_recheck_failed', { errorClass: errorClassOf(error) });
          return;
        }
        for (const userId of userIds) {
          if (!allowed.has(userId)) {
            out(userId, roomId);
          }
        }
      }
    },

    stop() {
      stopped = true;
      for (const { timer } of [...notices.values(), ...groupNotices.values()]) {
        clearTimeout(timer);
      }
      notices.clear();
      groupNotices.clear();
      waiting.length = 0;
    },
  };
}
