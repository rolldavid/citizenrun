import { notifications } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { getTestDb, insertNotification, insertUser } from '@citizenrun/db/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { countUnreadNotifications } from './unread.ts';

// countUnreadNotifications: E-ME-01 step 4, E-NOTIF-02 step 3 (D-435, D-801).
const READ_AT = new Date('2027-01-15T12:00:00.000Z');

/** A user with 3 unread and 2 read rows, and another user with 4 unread rows. */
async function counted() {
  const db = getTestDb();
  const user = await insertUser(db);
  const other = await insertUser(db);
  const unread = [];
  for (let index = 0; index < 3; index += 1) {
    unread.push(await insertNotification(db, { userId: user.id, type: 'like', target: null }));
  }
  for (let index = 0; index < 2; index += 1) {
    await insertNotification(db, { userId: user.id, type: 'like', target: null, readAt: READ_AT });
  }
  for (let index = 0; index < 4; index += 1) {
    await insertNotification(db, { userId: other.id, type: 'like', target: null });
  }
  return { db, user, other, unread };
}

describe('countUnreadNotifications', () => {
  it("counts the user's unread rows", async () => {
    const { db, user, other } = await counted();
    expect(await countUnreadNotifications(db, user.id)).toBe(3);
    expect(await countUnreadNotifications(db, other.id)).toBe(4);
    const nobody = await insertUser(db);
    expect(await countUnreadNotifications(db, nobody.id)).toBe(0);
  });

  it('stops counting at a thousand', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await db.execute(
      sql`insert into notifications (id, user_id, type, target)
          select gen_random_uuid(), ${user.id}::uuid, 'like', null
          from generate_series(1, 1005)`,
    );
    expect(await countUnreadNotifications(db, user.id)).toBe(1000);
  });

  it('counts inside a transaction', async () => {
    const { db, user, unread } = await counted();
    const first = unread[0];
    if (first === undefined) {
      throw new Error('No unread row was written.');
    }
    const inside = await db.transaction(async (tx) => {
      await tx.update(notifications).set({ readAt: READ_AT }).where(eq(notifications.id, first.id));
      return countUnreadNotifications(tx, user.id);
    });
    expect(inside).toBe(2);
    expect(await countUnreadNotifications(db, user.id)).toBe(2);
  });

  it('an admin alert is never counted', async () => {
    const db = getTestDb();
    const admin = await insertUser(db, { role: 'admin' });
    await insertNotification(db, { userId: admin.id, type: 'admin_alert', target: null });
    await insertNotification(db, { userId: admin.id, type: 'like', target: null });
    expect(await countUnreadNotifications(db, admin.id)).toBe(1);
  });

  it('uses the unread index', async () => {
    const { db, user } = await counted();
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const lines: string[] = [];
      // A database whose every statement is explained: the count's one statement gives its plan.
      const explaining = {
        execute: async (query: Parameters<Tx['execute']>[0]) => {
          const rows = await tx.execute<Record<string, string>>(sql`explain ${query}`, 'objects');
          lines.push(...rows.map((row) => Object.values(row).join(' ')));
          return [{ n: 0 }];
        },
      } as unknown as Tx; // only execute is called
      await countUnreadNotifications(explaining, user.id);
      return lines.join('\n');
    });
    expect(plan).toContain('notifications_unread');
  });
});
