import { subjectKey } from '@citizenrun/db';
import type { Db, DiscussionSubjectRef } from '@citizenrun/db';
import {
  ROOM_DB_SLOTS,
  ROOM_DB_WAITING_MAX,
  ROOM_DB_WAITING_PER_ROOM,
  ROOM_DB_WAIT_MS,
} from '@citizenrun/shared';

// One popular discussion must not take the service's database connections: whoever waits for a room's
// row holds one while waiting. So whatever is asked of one room, a read or a change, goes one after
// another inside this process, all rooms together use a few connections, and who has waited too long is told to come back.

/** The room is busy; nothing was written. */
export class RoomBusyError extends Error {
  override readonly name = 'RoomBusyError';

  constructor() {
    super('The room is busy.');
  }
}

type Waiter = { key: string; start: () => void };

export type RoomGate = {
  /** Runs `work` when the key and a slot are free; rejects with RoomBusyError when that takes too long. */
  run<T>(key: string, work: () => Promise<T>): Promise<T>;
};

/**
 * A gate of `slots` at one time, one per key, with at most `waiting` in line for `waitMs`, and of those
 * `waitingPerKey` for one key.
 */
export function createRoomGate(
  options: { slots: number; waiting: number; waitingPerKey: number; waitMs: number } = {
    slots: ROOM_DB_SLOTS,
    waiting: ROOM_DB_WAITING_MAX,
    waitingPerKey: ROOM_DB_WAITING_PER_ROOM,
    waitMs: ROOM_DB_WAIT_MS,
  },
): RoomGate {
  const running = new Set<string>();
  const queue: Waiter[] = [];

  // The oldest waiters whose key is free, as many as there are slots.
  function next(): void {
    for (let index = 0; index < queue.length && running.size < options.slots;) {
      const waiter = queue[index];
      if (waiter === undefined || running.has(waiter.key)) {
        index += 1;
        continue;
      }
      queue.splice(index, 1);
      running.add(waiter.key);
      waiter.start();
    }
  }

  function enter(key: string): Promise<void> {
    // While a slot is free everybody in line waits for a key that is not, so nobody is overtaken.
    if (running.size < options.slots && !running.has(key)) {
      running.add(key);
      return Promise.resolve();
    }
    if (
      queue.length >= options.waiting ||
      queue.filter((waiter) => waiter.key === key).length >= options.waitingPerKey
    ) {
      return Promise.reject(new RoomBusyError());
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        queue.splice(queue.indexOf(waiter), 1);
        reject(new RoomBusyError());
      }, options.waitMs);
      const waiter: Waiter = {
        key,
        start: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      queue.push(waiter);
      next();
    });
  }

  return {
    async run(key, work) {
      await enter(key);
      try {
        return await work();
      } finally {
        running.delete(key);
        next();
      }
    },
  };
}

/** Discussions whose room a process remembers for its line. */
const KNOWN_ROOMS_MAX = 5_000;

/**
 * The names under which work stands in line. Everything about one room has one name, whether a request
 * names the room or its record. A record's room is learnt from the joins; until then the record itself
 * is the name, and a wrong one only makes two lines of one.
 */
export type RoomLines = {
  ofRoom(roomId: string): string;
  ofRecord(subject: DiscussionSubjectRef): string;
  learn(subject: DiscussionSubjectRef, roomId: string): void;
};

export function createRoomLines(max = KNOWN_ROOMS_MAX): RoomLines {
  const known = new Map<string, string>();
  const ofRoom = (roomId: string): string => `room:${roomId.toLowerCase()}`;
  return {
    ofRoom,
    ofRecord: (subject) => known.get(subjectKey(subject)) ?? subjectKey(subject),
    learn(subject, roomId) {
      const [oldest] = known.keys();
      if (known.size >= max && oldest !== undefined) {
        known.delete(oldest);
      }
      known.set(subjectKey(subject), ofRoom(roomId));
    },
  };
}

type Line = RoomGate & RoomLines;

// One gate for each connection pool, so two apps in one process never share one.
const gates = new WeakMap<Db, Line>();

/** The gate of a database; made on first use. */
export function roomGateOf(db: Db): Line {
  let gate = gates.get(db);
  if (gate === undefined) {
    gate = { ...createRoomGate(), ...createRoomLines() };
    gates.set(db, gate);
  }
  return gate;
}
