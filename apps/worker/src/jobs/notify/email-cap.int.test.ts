import { rateLimits } from '@citizenrun/db';
import { getTestDb, insertUser } from '@citizenrun/db/testing';
import { describe, expect, it } from 'vitest';
import { countUserEmail, countUserEmailBelow, uncountUserEmail } from './email-cap.ts';

describe('the per-user email cap', () => {
  it('counts per user and UTC day', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const other = await insertUser(db);

    expect(await countUserEmail(db, user.id, new Date('2027-03-05T00:00:00.000Z'))).toBe(1);
    expect(await countUserEmail(db, user.id, new Date('2027-03-05T23:59:59.999Z'))).toBe(2);
    expect(await countUserEmail(db, other.id, new Date('2027-03-05T12:00:00.000Z'))).toBe(1);
    expect(await countUserEmail(db, user.id, new Date('2027-03-06T00:00:00.000Z'))).toBe(1);

    const rows = await db.select().from(rateLimits);
    const userKey = `u:${user.id}:email:1d`;
    const otherKey = `u:${other.id}:email:1d`;
    expect(
      rows.map((row) => `${row.key} ${row.windowStart.toISOString()} ${String(row.count)}`).sort(),
    ).toEqual(
      [
        `${userKey} 2027-03-05T00:00:00.000Z 2`,
        `${otherKey} 2027-03-05T00:00:00.000Z 1`,
        `${userKey} 2027-03-06T00:00:00.000Z 1`,
      ].sort(),
    );
  });

  it('counts up to the limit and no further, however many emails ask at once', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const now = new Date('2027-03-05T12:00:00.000Z');
    const taken = await Promise.all(
      Array.from({ length: 8 }, () => countUserEmailBelow(db, user.id, now, 5)),
    );
    expect(taken.filter(Boolean)).toHaveLength(5);
    expect((await db.select().from(rateLimits)).map((row) => row.count)).toEqual([5]);

    // A place given back is the next email's.
    await uncountUserEmail(db, user.id, now);
    expect(await countUserEmailBelow(db, user.id, now, 5)).toBe(true);
    expect(await countUserEmailBelow(db, user.id, now, 5)).toBe(false);
  });

  it('takes one count back, of that user and day only, and never below zero', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const today = new Date('2027-03-05T12:00:00.000Z');
    const tomorrow = new Date('2027-03-06T12:00:00.000Z');
    await countUserEmail(db, user.id, today);
    await countUserEmail(db, user.id, tomorrow);

    await uncountUserEmail(db, user.id, today);
    await uncountUserEmail(db, user.id, today);

    const rows = await db.select().from(rateLimits);
    expect(
      rows.map((row) => `${row.windowStart.toISOString()} ${String(row.count)}`).sort(),
    ).toEqual(['2027-03-05T00:00:00.000Z 0', '2027-03-06T00:00:00.000Z 1']);
  });
});
