import { setTimeout as sleep } from 'node:timers/promises';
import { createDb, createPool, roomMembers, roomSeats, sessions, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { getTestDatabaseUrl, insertRoom, makeUser } from '@citizenrun/db/testing';
import { ROOM_WATCH, RoomChangesSchema, SESSION_ABSOLUTE_MAX_MS, newId } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { createTestApp } from '../../../testing/app.ts';
import type { TestApp } from '../../../testing/app.ts';
import type { TestAuth } from '../../../testing/request.ts';
import { ask, turn } from './world.ts';
import type { Answer } from './world.ts';

// One discussion that many people have open while it is written in, as their apps do it: each new
// message moves the room, and within the time the server tells them every app asks what has changed.

/** As many connections as one API process has. */
const POOL_MAX = 10;

/** The test database with a way of `ms` to it: every question takes so much longer. */
export function distantDb(ms: number): { db: Db; end(): Promise<void> } {
  const pool = createPool(getTestDatabaseUrl(), { max: POOL_MAX, applicationName: 'os-test-far' });
  pool.on('connect', (client) => {
    const original = client.query.bind(client) as (...args: unknown[]) => unknown; // pg overloads query; every form is forwarded unchanged
    const distant = async (...args: unknown[]): Promise<unknown> => {
      await sleep(ms);
      return original(...args);
    };
    client.query = distant as typeof client.query; // the same function, later
  });
  return { db: createDb(pool), end: () => pool.end() };
}

/** How often an app tells how far a room was read, at most. */
const READ_EVERY_MS = 10_000;

type Reader = { auth: TestAuth; revision: number; markedAt: number };

/** So many people who have one new discussion open. */
async function crowdIn(db: Db, count: number): Promise<{ roomId: string; readers: Reader[] }> {
  const room = await insertRoom(db);
  const people = Array.from({ length: count }, () => makeUser());
  const tokens = people.map((_, index) => String(index).padStart(43, 'A'));
  await db.insert(users).values(people);
  await db.insert(sessions).values(
    people.map(({ id }, index) => ({
      id: newId(),
      userId: id,
      tokenHash: sha256Hex(tokens[index] ?? ''),
      platform: 'ios' as const,
      authenticatedAt: new Date(),
      lastSeenAt: new Date(),
      expiresAt: new Date(Date.now() + SESSION_ABSOLUTE_MAX_MS / 4),
    })),
  );
  await db
    .insert(roomMembers)
    .values(people.map(({ id }) => ({ roomId: room.id, userId: id, entry: 'discuss' as const })));
  await db.update(roomSeats).set({ activeCount: count }).where(eq(roomSeats.roomId, room.id));
  return {
    roomId: room.id,
    readers: tokens.map((token) => ({
      auth: { kind: 'bearer', token },
      revision: 0,
      markedAt: -READ_EVERY_MS,
    })),
  };
}

/** What became of one kind of request: how many were refused, and how long the answers took. */
export type Tally = {
  asked: number;
  refused: number;
  middleMs: number;
  slowMs: number;
  mostMs: number;
};

function tallyOf(times: readonly number[], refused: number): Tally {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (part: number): number =>
    Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0);
  return {
    asked: times.length + refused,
    refused,
    middleMs: at(0.5),
    slowMs: at(0.95),
    mostMs: at(1),
  };
}

export type CrowdResult = {
  sends: Tally;
  reads: Tally;
  marks: Tally;
  counts: Tally;
  behind: number;
};

/** `rounds` times everybody is told that the room has moved, while `sends` messages are written. */
export async function runCrowd(options: {
  readers: number;
  ms: number;
  rounds: number;
  sends: number;
  /** Each app asks for its unread counts again after it said how far it read. */
  counts: boolean;
}): Promise<CrowdResult> {
  const far = distantDb(options.ms);
  try {
    const testApp: TestApp = await createTestApp({ db: far.db });
    await turn(testApp, 'room_sends_open', true);
    const { roomId, readers } = await crowdIn(far.db, options.readers);
    const { perWatcherMs, leastMs, mostMs } = ROOM_WATCH.spread;
    const spreadMs = Math.min(mostMs, Math.max(leastMs, options.readers * perWatcherMs));
    const times = {
      sends: [] as number[],
      reads: [] as number[],
      marks: [] as number[],
      counts: [] as number[],
    };
    const refused = { sends: 0, reads: 0, marks: 0, counts: 0 };

    const timed = async (
      kind: keyof typeof times,
      sent: () => ReturnType<TestApp['request']['get']>,
    ): Promise<Answer | null> => {
      const start = performance.now();
      const answer = await ask(sent());
      if (answer.status >= 400) {
        refused[kind] += 1;
        return null;
      }
      times[kind].push(performance.now() - start);
      return answer;
    };

    const catchUp = async (reader: Reader): Promise<void> => {
      await sleep(Math.random() * spreadMs);
      const { auth } = reader;
      for (let more = true; more;) {
        const path = `/v1/rooms/${roomId}/changes?after=${String(reader.revision)}`;
        const answer = await timed('reads', () => testApp.request.get(path, { auth }));
        if (answer === null) {
          return;
        }
        const changes = RoomChangesSchema.parse(answer.json);
        reader.revision = changes.revision;
        more = changes.more;
        const position = changes.changed.at(-1)?.position ?? null;
        if (position !== null && performance.now() - reader.markedAt >= READ_EVERY_MS) {
          reader.markedAt = performance.now();
          await timed('marks', () =>
            testApp.request.post(`/v1/rooms/${roomId}/read`, {
              auth,
              body: { epoch: 1, position },
            }),
          );
          if (options.counts) {
            await timed('counts', () => testApp.request.get('/v1/chats/unread', { auth }));
          }
        }
      }
    };

    const all: Promise<unknown>[] = [];
    const lasts = options.rounds * spreadMs;
    for (let n = 0; n < options.sends; n += 1) {
      const auth = readers[n % readers.length]?.auth ?? null;
      all.push(
        sleep((n * lasts) / options.sends).then(() =>
          timed('sends', () =>
            testApp.request.post(`/v1/rooms/${roomId}/messages`, {
              auth,
              body: { sendKey: newId(), epoch: 1, body: `Message ${String(n)}` },
            }),
          ),
        ),
      );
    }
    for (let round = 0; round < options.rounds; round += 1) {
      await sleep(spreadMs);
      all.push(...readers.map(catchUp));
    }
    await Promise.all(all);
    await Promise.all(readers.map(catchUp));
    return {
      sends: tallyOf(times.sends, refused.sends),
      reads: tallyOf(times.reads, refused.reads),
      marks: tallyOf(times.marks, refused.marks),
      counts: tallyOf(times.counts, refused.counts),
      behind: readers.filter(({ revision }) => revision !== options.sends).length,
    };
  } finally {
    await far.end();
  }
}
