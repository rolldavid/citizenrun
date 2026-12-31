import { setTimeout as sleep } from 'node:timers/promises';
import { roomMembers, roomSeats, sessions, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { insertOffice, insertRoom, makeUser } from '@citizenrun/db/testing';
import { DiscussionDoorSchema, SESSION_ABSOLUTE_MAX_MS, newId } from '@citizenrun/shared';
import type { DiscussionDoor } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { and, eq, sql } from 'drizzle-orm';
import { createTestApp } from '../../../testing/app.ts';
import type { TestApp } from '../../../testing/app.ts';
import type { TestAuth } from '../../../testing/request.ts';
import { distantDb } from './crowd.ts';
import { ask, turn } from './world.ts';

// Many people who press Discuss of one record at the same moment, as their apps do it, while another
// room is written in and read.

/** As in the app: so often a press is tried before it is said to have failed. */
const TURNS = 8;
/** One person may not write more often than this for long. */
const BESIDE_EVERY_MS = 1_000;

type Pressed = { id: string; auth: TestAuth };

async function peopleOf(db: Db, count: number): Promise<Pressed[]> {
  const people = Array.from({ length: count }, () => makeUser());
  const tokens = people.map(({ id }) => id.replaceAll('-', '').padStart(43, 'A'));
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
  return people.map(({ id }, index) => ({
    id,
    auth: { kind: 'bearer', token: tokens[index] ?? '' },
  }));
}

export type RushResult = {
  /** What each person was told in the end, by state; `failed` when their app gave up. */
  states: Record<string, number>;
  asked: number;
  refused: number;
  seconds: number;
  counted: number;
  members: number;
  /** Whoever came in opens the room, as the app does: its view and its newest messages. */
  opened: { asked: number; refused: number };
  /** In the other room, during the rush: refusals and the longest answer. */
  others: { asked: number; refused: number; mostMs: number };
};

/**
 * `people` press Discuss together, each `presses` times at once, on a record whose room has `seats`
 * seats in all, over a way of `ms` to the database.
 */
export async function runRush(options: {
  people: number;
  presses?: number;
  seats?: number;
  ms: number;
}): Promise<RushResult> {
  const { people: count, presses = 1, seats, ms } = options;
  const far = distantDb(ms);
  try {
    const { db } = far;
    const testApp: TestApp = await createTestApp({ db });
    await turn(testApp, 'room_joins_open', true);
    await turn(testApp, 'room_sends_open', true);
    const office = await insertOffice(db);
    const room = await insertRoom(db, { subject: { kind: 'office', id: office.id } });
    if (seats !== undefined) {
      await db.update(roomSeats).set({ memberLimit: seats }).where(eq(roomSeats.roomId, room.id));
    }
    const people = await peopleOf(db, count);
    const [neighbour] = await peopleOf(db, 1);
    if (neighbour === undefined) {
      throw new Error('Nobody is in the other room.');
    }
    const other = await insertRoom(db, { members: [neighbour.id] });

    let [asked, refused] = [0, 0];
    const opened = { asked: 0, refused: 0 };
    const open = async (auth: TestAuth): Promise<void> => {
      const answers = await Promise.all(
        ['', '/messages'].map((part) =>
          ask(testApp.request.get(`/v1/rooms/${room.id}${part}`, { auth })),
        ),
      );
      opened.asked += answers.length;
      opened.refused += answers.filter(({ status }) => status !== 200).length;
    };
    const press = async ({ auth }: Pressed): Promise<DiscussionDoor | null> => {
      for (let n = 1; n <= TURNS; n += 1) {
        asked += 1;
        const answer = await ask(
          testApp.request.post(`/v1/discussions/office/${office.id}/join`, { auth }),
        );
        if (answer.status === 200) {
          const door = DiscussionDoorSchema.parse(answer.json);
          if (door.state === 'joined') {
            await open(auth);
          }
          return door;
        }
        refused += 1;
        if (answer.status !== 503 || n === TURNS) {
          return null;
        }
        await sleep(Math.max(1, Number(answer.headers.get('Retry-After'))) * 1_000);
      }
      return null;
    };

    const others = { asked: 0, refused: 0, mostMs: 0 };
    const start = performance.now();
    const rushing = new AbortController();
    const beside = (async () => {
      while (!rushing.signal.aborted) {
        const at = performance.now();
        const answers = await Promise.all([
          ask(
            testApp.request.post(`/v1/rooms/${other.id}/messages`, {
              auth: neighbour.auth,
              body: { sendKey: newId(), epoch: 1, body: 'Beside the rush' },
            }),
          ),
          ask(testApp.request.get(`/v1/rooms/${other.id}/messages`, { auth: neighbour.auth })),
          ask(testApp.request.get(`/v1/rooms/${other.id}`, { auth: neighbour.auth })),
        ]);
        others.mostMs = Math.max(others.mostMs, Math.round(performance.now() - at));
        others.asked += answers.length;
        others.refused += answers.filter(({ status }) => status >= 400).length;
        await sleep(BESIDE_EVERY_MS);
      }
    })();
    const doors = await Promise.all(
      people.flatMap((person) => Array.from({ length: presses }, () => press(person))),
    );
    const seconds = Math.round((performance.now() - start) / 100) / 10;
    rushing.abort();
    await beside;

    const states: Record<string, number> = {};
    for (const door of doors) {
      const state = door?.state ?? 'failed';
      states[state] = (states[state] ?? 0) + 1;
    }
    const [seat] = await db
      .select({ counted: roomSeats.activeCount })
      .from(roomSeats)
      .where(eq(roomSeats.roomId, room.id));
    const [held] = await db
      .select({ members: sql<number>`count(*)::int` })
      .from(roomMembers)
      .where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.status, 'active')));
    return {
      states,
      asked,
      refused,
      seconds,
      counted: seat?.counted ?? -1,
      members: held?.members ?? -1,
      opened,
      others,
    };
  } finally {
    await far.end();
  }
}
