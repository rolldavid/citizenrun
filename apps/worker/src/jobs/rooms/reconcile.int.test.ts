import { roomSeats, users } from '@citizenrun/db';
import { captureLogs, getTestDb } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { openJoins, waitingToJoin } from '../../testing/join-intents.ts';
import { roomsReconcile } from './reconcile.ts';
import { roomsSweepJoins } from './sweep-joins.ts';

function logged(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

describe('rooms.reconcile', () => {
  // It sets right a room that still counts an account deleted without freeing its seat.
  it('is idempotent', async () => {
    await openJoins();
    const clock = new FakeClock();
    const { userIds } = await waitingToJoin(2, clock.now());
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
