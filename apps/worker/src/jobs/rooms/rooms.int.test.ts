import { noteJoinIntent, roomJoinIntents, roomMembers, roomSeats, users } from '@citizenrun/db';
import { captureLogs, getTestDb, insertOffice, insertUser } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { roomsReconcile } from './reconcile.ts';
import { roomsSweepJoins } from './sweep-joins.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function logged(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

async function waiting(count: number, now: Date): Promise<{ officeId: string; userIds: string[] }> {
  const officeId = (await insertOffice(getTestDb())).id;
  const userIds: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const userId = (await insertUser(getTestDb())).id;
    userIds.push(userId);
    await getTestDb().transaction((tx) =>
      noteJoinIntent(tx, {
        userId,
        subject: { kind: 'office', id: officeId },
        source: 'follow',
        now,
      }),
    );
  }
  return { officeId, userIds };
}

describe('rooms.sweep-joins', () => {
  it('joins everybody who waits, names nobody, and does nothing the second time', async () => {
    const clock = new FakeClock();
    const first = await waiting(3, clock.now());
    const second = await waiting(2, clock.now());

    expect((await runJob(roomsSweepJoins, {}, { clock })).outcome).toBe('completed');

    expect(await getTestDb().select().from(roomJoinIntents)).toEqual([]);
    expect(await getTestDb().select().from(roomMembers)).toHaveLength(5);
    const counts = (await getTestDb().select().from(roomSeats)).map((row) => row.activeCount);
    expect(counts.sort()).toEqual([2, 3]);
    expect(logged('rooms.sweep_joins.done')).toEqual([
      expect.objectContaining({ joined: 5, settled: 0, waiting: 0, expired: 0, open: true }),
    ]);
    const lines = JSON.stringify(captureLogs().lines);
    for (const id of [first.officeId, second.officeId, ...first.userIds, ...second.userIds]) {
      expect(lines).not.toContain(id);
    }

    // Each is told once that a follow of theirs added a discussion, by ids only.
    const told = await getTestDb().execute<{ data: unknown }>(
      sql`select data from pgboss.job where name = 'notify.event' order by data ->> 'userId'`,
      'objects',
    );
    const joined = await getTestDb().select().from(roomMembers).orderBy(roomMembers.userId);
    expect(told.map(({ data }) => data)).toEqual(
      joined.map(({ userId, roomId }) => ({ event: 'discussion_added', userId, roomId })),
    );

    captureLogs().clear();
    await runJob(roomsSweepJoins, {}, { clock });
    expect(logged('rooms.sweep_joins.done')).toEqual([]);
    expect(await getTestDb().select().from(roomMembers)).toHaveLength(5);
  });

  it('leaves them waiting while joining is paused, and gives up after a week', async () => {
    const clock = new FakeClock();
    await waiting(2, clock.now());
    await getTestDb().execute(
      sql`update app_flags set enabled = false where key = 'room_joins_open'`,
    );

    await runJob(roomsSweepJoins, {}, { clock });
    expect(await getTestDb().select().from(roomJoinIntents)).toHaveLength(2);
    expect(await getTestDb().select().from(roomMembers)).toEqual([]);

    clock.set(new Date(clock.now().getTime() + 7 * DAY_MS + 1000));
    await runJob(roomsSweepJoins, {}, { clock });
    expect(await getTestDb().select().from(roomJoinIntents)).toEqual([]);
    expect(logged('rooms.sweep_joins.done')).toEqual([
      expect.objectContaining({ expired: 2, joined: 0, open: false }),
    ]);
  });
});

describe('rooms.reconcile', () => {
  it('sets right a room that still counts an account deleted without freeing its seat', async () => {
    const clock = new FakeClock();
    const { userIds } = await waiting(2, clock.now());
    await runJob(roomsSweepJoins, {}, { clock });
    await getTestDb()
      .delete(users)
      .where(eq(users.id, userIds[0] ?? ''));

    await runJob(roomsReconcile, {}, { clock });
    await runJob(roomsReconcile, {}, { clock });

    expect((await getTestDb().select().from(roomSeats))[0]?.activeCount).toBe(1);
    expect(logged('rooms.reconcile.done').map((line) => line['repaired'])).toEqual([1, 0]);
  });
});
