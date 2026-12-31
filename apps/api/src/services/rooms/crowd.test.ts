import {
  ROOM_JOINS_AT_ONCE,
  ROOM_JOINS_CHECKED_AT_ONCE,
  ROOM_JOINS_WAITING_MAX,
  ROOM_JOIN_CHECK_WAIT_MS,
  ROOM_JOIN_WAIT_MS,
  ROOM_READERS_AT_ONCE,
  ROOM_READERS_WAITING_MAX,
  ROOM_WATCH,
} from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLine } from '../../middleware/join-line.ts';
import { RoomBusyError, createRoomGate } from './gate.ts';
import { createTogether } from './together.ts';

// The lines of a discussion that hundreds of people have open, in time that is only counted: what
// each of them waits, and whether anybody is refused. The number of questions to the database is that
// of the real requests, which the crowd of the integration tests sends.

const CONNECTIONS = 10;
const QUESTIONS = {
  beforeEach: 2,
  join: 26,
  read: 10,
  mark: 3,
  send: { before: 6, store: 10, after: 4 },
};
const ROUNDS = 3;
const SENDS = 40;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The connections of a process, each for one question or one transaction at a time. */
function connections(count: number) {
  let free = count;
  const waiting: (() => void)[] = [];
  return async (ms: number): Promise<void> => {
    if (free === 0) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    } else {
      free -= 1;
    }
    await sleep(ms);
    const next = waiting.shift();
    if (next === undefined) {
      free += 1;
    } else {
      next();
    }
  };
}

type Tally = { times: number[]; refused: number };

async function crowd(readers: number, ms: number) {
  const ask = connections(CONNECTIONS);
  const questions = async (count: number): Promise<void> => {
    for (let n = 0; n < count; n += 1) {
      await ask(ms);
    }
  };
  const gate = createRoomGate();
  const together = (line: string, cost: number) =>
    createTogether<null, true>({
      atOnce: ROOM_READERS_AT_ONCE,
      waiting: ROOM_READERS_WAITING_MAX,
      turn: (key, run) => gate.run('read', `${line}:${key}`, run),
      work: async (_key, asks) => {
        await questions(cost);
        return asks.map(() => true as const);
      },
    });
  const reads = together('reads', QUESTIONS.read);
  const marks = together('marks', QUESTIONS.mark);
  const random = seededRandom(readers + ms);
  const { perWatcherMs, leastMs, mostMs } = ROOM_WATCH.spread;
  const spreadMs = Math.min(mostMs, Math.max(leastMs, readers * perWatcherMs));

  const tallies = { reads: { times: [], refused: 0 }, sends: { times: [], refused: 0 } } as {
    reads: Tally;
    sends: Tally;
  };
  const timed = async (tally: Tally, work: () => Promise<unknown>): Promise<void> => {
    const start = Date.now();
    try {
      await questions(QUESTIONS.beforeEach);
      await work();
      tally.times.push(Date.now() - start);
    } catch (error) {
      expect(error).toBeInstanceOf(RoomBusyError);
      tally.refused += 1;
    }
  };

  const all: Promise<unknown>[] = [];
  for (let n = 0; n < SENDS; n += 1) {
    all.push(
      sleep((n * ROUNDS * spreadMs) / SENDS).then(() =>
        timed(tallies.sends, async () => {
          const { before, store, after } = QUESTIONS.send;
          await gate.run('send', `user:${String(n)}`, () => questions(before));
          await gate.run('send', 'room', () => questions(store));
          await gate.run('send', `user:${String(n)}`, () => questions(after));
        }),
      ),
    );
  }
  for (let n = 0; n < readers * ROUNDS; n += 1) {
    const round = 1 + (n % ROUNDS);
    all.push(
      sleep(round * spreadMs + random() * spreadMs).then(async () => {
        await timed(tallies.reads, () => reads.ask('room', null));
        // An app tells how far it read at most every ten seconds.
        if (round === 1) {
          await timed(tallies.reads, () => marks.ask('room', null));
        }
      }),
    );
  }
  await vi.advanceTimersByTimeAsync((ROUNDS + 1) * spreadMs + 60_000);
  await Promise.all(all);
  const most = (tally: Tally): number => Math.max(...tally.times);
  return {
    readsRefused: tallies.reads.refused,
    sendsRefused: tallies.sends.refused,
    slowestRead: most(tallies.reads),
    slowestSend: most(tallies.sends),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a discussion that many people have open', () => {
  it.each([100, 200, 500, 1_000].flatMap((readers) => [4, 8].map((ms) => [readers, ms] as const)))(
    '%i readers at %i ms a question: nobody is refused, and nobody waits long',
    async (readers, ms) => {
      const found = await crowd(readers, ms);
      expect(found).toMatchObject({ readsRefused: 0, sendsRefused: 0 });
      expect(found.slowestRead).toBeLessThan(2_000);
      expect(found.slowestSend).toBeLessThan(5_000);
    },
  );
});

describe('a rush of people who all press Discuss at one moment', () => {
  it.each([1, 4])(
    '5,000 at %i ms a question: everybody who is not told to come back is in, and nobody else waits long',
    async (ms) => {
      const ask = connections(CONNECTIONS);
      const questions = async (count: number): Promise<void> => {
        for (let n = 0; n < count; n += 1) {
          await ask(ms);
        }
      };
      const gate = createRoomGate();
      const line = createLine({
        slots: ROOM_JOINS_CHECKED_AT_ONCE,
        waiting: ROOM_JOINS_WAITING_MAX,
        waitMs: ROOM_JOIN_CHECK_WAIT_MS,
      });
      const joins = createTogether<null, true>({
        atOnce: ROOM_JOINS_AT_ONCE,
        waiting: ROOM_JOINS_WAITING_MAX,
        waitingInAll: ROOM_JOINS_WAITING_MAX,
        waitMs: ROOM_JOIN_WAIT_MS,
        turn: (key, run) => gate.run('join', key, run),
        work: async (_key, asks) => {
          // One transaction: its questions are asked on one connection.
          await ask(QUESTIONS.join * ms);
          return asks.map(() => true as const);
        },
      });
      const start = Date.now();
      const waits: number[] = [];
      let again = 0;
      const press = async (): Promise<void> => {
        for (;;) {
          try {
            const leave = await line.enter();
            await questions(QUESTIONS.beforeEach).finally(leave);
            await joins.ask('office:one', null);
            waits.push(Date.now() - start);
            return;
          } catch (error) {
            if (!(error instanceof RoomBusyError)) throw error;
            again += 1;
            await sleep(2_000);
          }
        }
      };
      const beside: number[] = [];
      const written = Array.from({ length: 30 }, async (_, n) => {
        await sleep(n * 1_000);
        const at = Date.now();
        await questions(QUESTIONS.beforeEach);
        await gate.run('send', `room:${String(n)}`, () => questions(QUESTIONS.send.store));
        beside.push(Date.now() - at);
      });
      const pressed = Array.from({ length: 5_000 }, press);
      await vi.advanceTimersByTimeAsync(60_000);
      await Promise.all([...pressed, ...written]);
      expect(waits).toHaveLength(5_000);
      // Each press asks two questions first, four people at a time.
      expect(Math.max(...waits)).toBeLessThan(15_000);
      expect(ms === 1 ? again : 0).toBe(0);
      expect(Math.max(...beside)).toBeLessThan(200);
    },
  );
});
