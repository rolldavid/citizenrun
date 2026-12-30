import { roomJoinIntents, roomMembers, roomSeats } from '@citizenrun/db';
import { captureLogs, getTestDb } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { openJoins, waitingToJoin } from '../../testing/join-intents.ts';
import { roomsSweepJoins } from './sweep-joins.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function logged(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

describe('rooms.sweep-joins', () => {
  // It joins everybody who waits, once, and names nobody.
  it('is idempotent', async () => {
    await openJoins();
    const clock = new FakeClock();
    const first = await waitingToJoin(3, clock.now());
    const second = await waitingToJoin(2, clock.now());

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

  it('brings those who followed before chats were open', async () => {
    const clock = new FakeClock();
    await waitingToJoin(2, clock.now());
    await runJob(roomsSweepJoins, {}, { clock });
    expect(await getTestDb().select().from(roomMembers)).toEqual([]);
    await openJoins();
    await runJob(roomsSweepJoins, {}, { clock });
    expect(await getTestDb().select().from(roomMembers)).toHaveLength(2);
    expect(await getTestDb().select().from(roomJoinIntents)).toEqual([]);
  });

  it('leaves them waiting while joining is closed, and gives up after a week', async () => {
    const clock = new FakeClock();
    await waitingToJoin(2, clock.now());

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
