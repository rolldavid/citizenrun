import { sessions } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { getTestDb, insertUser } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { signIn } from '../testing/auth.ts';
import { selectLiveSessionIds } from './hub-queries.ts';

// The hub's session re-check query. The rows move in time, not the clock.

/** Signs `user` in with a bearer session and returns the session's id. */
async function sessionOf(db: Db, user: { id: string }): Promise<string> {
  await signIn(db, user, 'bearer');
  const [row] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.userId, user.id));
  if (row === undefined) {
    throw new Error('The session was not written.');
  }
  return row.id;
}

describe('selectLiveSessionIds', () => {
  it('selectLiveSessionIds keeps only live sessions', async () => {
    const db = getTestDb();
    const live = await sessionOf(db, await insertUser(db));

    const expired = await sessionOf(db, await insertUser(db));
    await db.execute(
      sql`update sessions set expires_at = now() - interval '1 second' where id = ${expired}::uuid`,
    );

    // A calendar year and one second, so the case holds whether or not the year has a 29 February.
    const tooOld = await sessionOf(db, await insertUser(db));
    await db.execute(
      sql`update sessions set created_at = now() - interval '1 year 1 second' where id = ${tooOld}::uuid`,
    );

    const deleting = await sessionOf(db, await insertUser(db, { status: 'deleting' }));
    const suspended = await sessionOf(
      db,
      await insertUser(db, { status: 'suspended', suspendedAt: new Date() }),
    );
    const unknown = newId();

    const result = await selectLiveSessionIds(db, [
      live,
      expired,
      tooOld,
      deleting,
      suspended,
      unknown,
    ]);
    expect([...result].sort()).toEqual([live, suspended].sort());
  });

  it('a session just inside a year stays live', async () => {
    const db = getTestDb();
    const recent = await sessionOf(db, await insertUser(db));
    await db.execute(
      sql`update sessions set created_at = now() - interval '1 year' + interval '1 minute' where id = ${recent}::uuid`,
    );
    expect([...(await selectLiveSessionIds(db, [recent]))]).toEqual([recent]);
  });

  it('an empty list returns an empty set', async () => {
    const db = getTestDb();
    const result = await selectLiveSessionIds(db, []);
    expect(result).toBeInstanceOf(Set);
    expect(result.size).toBe(0);
  });
});
