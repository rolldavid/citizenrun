import type { MiddlewareHandler } from 'hono';
import {
  ROOM_JOINS_CHECKED_AT_ONCE,
  ROOM_JOINS_WAITING_MAX,
  ROOM_JOIN_CHECK_WAIT_MS,
} from '@citizenrun/shared';
import type { ApiEnv as RouterEnv } from '../router.ts';
import { RoomBusyError } from '../services/rooms/gate.ts';
import { refuseWhenBusy } from '../services/rooms/enter.ts';
import type { RouteMetaIndex } from './route-meta.ts';

// Who sent a request, and whether they sent too many, is asked of the database for every request. When
// thousands press Discuss at one moment these questions alone would keep everybody else from it, so the
// presses are looked at a few at a time.

/** A line for `slots` at one time; whoever waits is let in in their order. */
export type Line = {
  /** Resolves with what leaves the slot again; rejects with RoomBusyError. */
  enter(): Promise<() => void>;
};

export function createLine(options: { slots: number; waiting: number; waitMs: number }): Line {
  let free = options.slots;
  // A set keeps the order, and whoever gives up leaves it without a search.
  const line = new Set<() => void>();

  function leaveOnce(): () => void {
    let isIn = true;
    return () => {
      if (!isIn) {
        return;
      }
      isIn = false;
      const [next] = line;
      if (next === undefined) {
        free += 1;
      } else {
        line.delete(next);
        next();
      }
    };
  }

  return {
    async enter() {
      if (free > 0) {
        free -= 1;
        return leaveOnce();
      }
      if (line.size >= options.waiting) {
        throw new RoomBusyError();
      }
      await new Promise<void>((resolve, reject) => {
        const start = (): void => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          line.delete(start);
          reject(new RoomBusyError());
        }, options.waitMs);
        line.add(start);
      });
      return leaveOnce();
    },
  };
}

/** What stands before the checks of a request, and after them. */
export type JoinLine = {
  before: MiddlewareHandler<RouterEnv>;
  after: MiddlewareHandler<RouterEnv>;
};

export function joinLine(index: RouteMetaIndex): JoinLine {
  const line = createLine({
    slots: ROOM_JOINS_CHECKED_AT_ONCE,
    waiting: ROOM_JOINS_WAITING_MAX,
    waitMs: ROOM_JOIN_CHECK_WAIT_MS,
  });
  const leaving = new WeakMap<Request, () => void>();
  return {
    before: async (c, next) => {
      if (index.match(c)?.operationId !== 'joinDiscussion') {
        await next();
        return;
      }
      const leave = await refuseWhenBusy(() => line.enter());
      const request = c.req.raw;
      leaving.set(request, leave);
      try {
        await next();
      } finally {
        leave();
      }
    },
    after: async (c, next) => {
      leaving.get(c.req.raw)?.();
      await next();
    },
  };
}
