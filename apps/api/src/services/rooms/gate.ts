import { subjectKey } from '@citizenrun/db';
import type { Db, DiscussionSubjectRef } from '@citizenrun/db';
import { ROOM_DB_LANES, ROOM_DB_SLOTS, ROOM_DB_SLOTS_FOR_SENDS } from '@citizenrun/shared';

// One popular discussion must not take the service's database connections: whoever waits for a room's
// row holds one while waiting. So the changes of one room go one after another inside this process, all
// rooms together use a few connections, and who has waited too long is told to come back. Those who
// send have a lane of their own, which no number of readers can fill.

/**
 * `send`: writing and taking away; `read`: the shared reads of open rooms; `join`: those who press
 * Discuss, many at a time; `other`: all the rest.
 */
export type RoomLane = 'send' | 'read' | 'join' | 'other';

/** The room is busy; nothing was written. */
export class RoomBusyError extends Error {
  override readonly name = 'RoomBusyError';

  constructor() {
    super('The room is busy.');
  }
}

type Waiter = { lane: RoomLane; key: string; start: () => void };

type LaneRoom = { slots: number; waiting: number; waitingPerKey: number; waitMs: number };

export type RoomGate = {
  /** Runs `work` when the key and a slot are free; rejects with RoomBusyError when that takes too long. */
  run<T>(lane: RoomLane, key: string, work: () => Promise<T>): Promise<T>;
};

/**
 * A gate of `slots` at one time in all, and in each lane of so many, one per key, with at most
 * `waiting` in line for `waitMs`, and of those `waitingPerKey` for one key. The other lanes together
 * leave `forSends` slots to the sends.
 */
export function createRoomGate(
  options: {
    slots: number;
    forSends?: number;
    lanes: Readonly<Record<RoomLane, LaneRoom>>;
  } = {
    slots: ROOM_DB_SLOTS,
    forSends: ROOM_DB_SLOTS_FOR_SENDS,
    lanes: ROOM_DB_LANES,
  },
): RoomGate {
  const { slots, forSends = 0, lanes } = options;
  const running: Record<RoomLane, Set<string>> = {
    send: new Set(),
    read: new Set(),
    join: new Set(),
    other: new Set(),
  };
  const queue: Waiter[] = [];

  function isFree(lane: RoomLane, key: string): boolean {
    const notSends = running.read.size + running.join.size + running.other.size;
    if (lane !== 'send' && notSends >= slots - forSends) {
      return false;
    }
    return (
      running.send.size + notSends < slots &&
      running[lane].size < lanes[lane].slots &&
      !running[lane].has(key)
    );
  }

  // The oldest waiters whose lane and key are free, as many as there are slots.
  function next(): void {
    for (let index = 0; index < queue.length;) {
      const waiter = queue[index];
      if (waiter === undefined || !isFree(waiter.lane, waiter.key)) {
        index += 1;
        continue;
      }
      queue.splice(index, 1);
      running[waiter.lane].add(waiter.key);
      waiter.start();
    }
  }

  function enter(lane: RoomLane, key: string): Promise<void> {
    // Whoever is in line waits for something that is not free, so nobody is overtaken.
    if (isFree(lane, key)) {
      running[lane].add(key);
      return Promise.resolve();
    }
    const { waiting, waitingPerKey, waitMs } = lanes[lane];
    const before = queue.filter((waiter) => waiter.lane === lane);
    if (
      before.length >= waiting ||
      before.filter((waiter) => waiter.key === key).length >= waitingPerKey
    ) {
      return Promise.reject(new RoomBusyError());
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        queue.splice(queue.indexOf(waiter), 1);
        reject(new RoomBusyError());
      }, waitMs);
      const waiter: Waiter = {
        lane,
        key,
        start: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      queue.push(waiter);
    });
  }

  return {
    async run(lane, key, work) {
      await enter(lane, key);
      try {
        return await work();
      } finally {
        running[lane].delete(key);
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

/** The line of somebody who reads what nobody else asks for: it waits for no row of a room. */
export function readerLine(userId: string): string {
  return `user:${userId}`;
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
