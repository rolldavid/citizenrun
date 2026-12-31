import { roomSanctions, roomSeats } from '@citizenrun/db';
import { DiscussionDoorSchema, newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import { runRush } from './testing/rush.ts';
import { ask, discussionOf, errorOf, personOf, turn } from './testing/world.ts';
import type { Answer, Person } from './testing/world.ts';

describe('a rush into one discussion', () => {
  it('lets everybody in at their first press, and the other rooms go on as before', async () => {
    const { others, ...rush } = await runRush({ people: 200, ms: 4 });
    expect(rush).toMatchObject({
      states: { joined: 200 },
      asked: 200,
      refused: 0,
      counted: 200,
      members: 200,
    });
    expect(others.asked).toBeGreaterThan(0);
    expect(others.refused).toBe(0);
  }, 60_000);

  it('gives away the seats there are and not one more, however often each person presses', async () => {
    const rush = await runRush({ people: 120, presses: 3, seats: 90, ms: 1 });
    expect(rush).toMatchObject({
      states: { joined: 270, full: 90 },
      refused: 0,
      counted: 90,
      members: 90,
    });
  }, 60_000);

  it('decides everybody by themselves', async () => {
    const testApp = await createTestApp();
    await turn(testApp, 'room_joins_open', true);
    const { db } = testApp.deps;
    const [member, left, banned] = [
      await personOf(testApp),
      await personOf(testApp),
      await personOf(testApp),
    ];
    const { roomId, officeId } = await discussionOf(testApp, [member, left, banned]);
    const joining = (person: Person): Promise<Answer> =>
      ask(testApp.request.post(`/v1/discussions/office/${officeId}/join`, { auth: person.auth }));
    await ask(
      testApp.request.post(`/v1/rooms/${roomId}/leave`, { auth: left.auth, body: { epoch: 1 } }),
    );
    await db.insert(roomSanctions).values({
      id: newId(),
      roomId,
      userId: banned.id,
      kind: 'ban',
      reason: 'other',
    });
    await db.execute(sql`update room_members set status = 'removed', ended_at = now()
                         where room_id = ${roomId}::uuid and user_id = ${banned.id}::uuid`);
    const spent = await personOf(testApp);
    await db.execute(sql`
      with made as (
        insert into rooms (id, kind, subject_kind, subject_id)
        select gen_random_uuid(), 'discussion', 'office', gen_random_uuid() from generate_series(1, 200)
        returning id)
      insert into room_members (room_id, user_id, role, entry, joined_at)
      select id, ${spent.id}::uuid, 'member', 'discuss',
             ${testApp.deps.clock.now().toISOString()}::timestamptz - interval '1 hour' from made`);
    const fresh = [await personOf(testApp), await personOf(testApp)];
    const [first, second] = fresh;
    if (first === undefined || second === undefined) {
      throw new Error('Nobody is new.');
    }

    const answers = await Promise.all([first, member, left, banned, spent, second].map(joining));
    const said = answers.map((answer) =>
      answer.status === 200 ? DiscussionDoorSchema.parse(answer.json).state : errorOf(answer)[1],
    );
    expect(said).toEqual([
      'joined',
      'joined',
      'left',
      'unavailable',
      'daily_limit_reached',
      'joined',
    ]);
    const [seats] = await db
      .select({ counted: roomSeats.activeCount })
      .from(roomSeats)
      .where(eq(roomSeats.roomId, roomId));
    // The member, the two who are new, and the row of the banned one, whose seat this test did not free.
    expect(seats?.counted).toBe(4);
  });
});

describe('many who open one discussion at the same moment', () => {
  it('each get the room as they would alone, with what is their own', async () => {
    const testApp = await createTestApp();
    await turn(testApp, 'room_joins_open', true);
    await turn(testApp, 'room_sends_open', true);
    const { db } = testApp.deps;
    const [plain, muted, restricted, outside] = [
      await personOf(testApp),
      await personOf(testApp),
      await personOf(testApp, { ageMs: 60_000 }),
      await personOf(testApp),
    ];
    const { roomId } = await discussionOf(testApp, [plain, muted, restricted]);
    await db.execute(sql`update room_members set muted = true
                         where room_id = ${roomId}::uuid and user_id = ${muted.id}::uuid`);
    await db.insert(roomSanctions).values({
      id: newId(),
      roomId,
      userId: restricted.id,
      kind: 'read_only',
      reason: 'other',
    });
    const opening = (person: Person): Promise<Answer> =>
      ask(testApp.request.get(`/v1/rooms/${roomId}`, { auth: person.auth }));
    const people = [plain, muted, restricted, outside];
    const alone: Answer[] = [];
    for (const person of people) {
      alone.push(await opening(person));
    }
    const together = await Promise.all([...people, ...people].map(opening));
    expect(together.map(({ status, json }) => ({ status, json }))).toEqual(
      [...alone, ...alone].map(({ status, json }) => ({ status, json })),
    );
    expect(alone.map(({ json }) => json)).toMatchObject([
      { access: 'member', room: { muted: false, send: { can: true } } },
      { access: 'member', room: { muted: true, send: { can: true } } },
      { access: 'member', room: { send: { can: false, reason: 'restricted' } } },
      { access: 'none' },
    ]);
  });

  it('are none of them refused', async () => {
    const { opened } = await runRush({ people: 200, ms: 4 });
    expect(opened).toEqual({ asked: 400, refused: 0 });
  }, 60_000);
});
