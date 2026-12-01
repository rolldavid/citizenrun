import { newId } from '@citizenrun/shared';
import { asc, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Tx } from '../client.ts';
import { notifications } from '../schema/notifications.ts';
import { getTestDb, insertUser } from '../testing/index.ts';
import { insertNotificationRows } from './insert.ts';
import type { NotificationInsert } from './insert.ts';
import { accountNoticeRow, deadlineReminderRow, publicDeclarationRow } from './storage.ts';

class RollBack extends Error {
  override readonly name = 'RollBack';
}

async function storedFor(userIds: readonly string[]) {
  return getTestDb()
    .select()
    .from(notifications)
    .where(inArray(notifications.userId, [...userIds]))
    .orderBy(asc(notifications.id));
}

function declarationRow(userId: string, declarationId: string, declarerId: string) {
  return {
    ...publicDeclarationRow({ declarationId, officeId: newId(), declarerId }),
    id: newId(),
    userId,
  } satisfies NotificationInsert;
}

describe('insertNotificationRows', () => {
  it('inserts rows and returns them', async () => {
    const db = getTestDb();
    const [first, second, declarer] = await Promise.all([
      insertUser(db),
      insertUser(db),
      insertUser(db),
    ]);
    const rows: NotificationInsert[] = [
      declarationRow(first.id, newId(), declarer.id),
      {
        ...deadlineReminderRow({
          electionId: newId(),
          officeId: newId(),
          declarationId: null,
          days: 3,
          threshold: 3,
          closesOn: '2027-03-18',
          closesTime: '17:00',
        }),
        id: newId(),
        userId: first.id,
      },
      {
        ...accountNoticeRow({
          recipientId: second.id,
          kind: 'export_ready',
          subjectType: 'export',
          subjectId: newId(),
          utcDate: '2027-03-05',
        }),
        id: newId(),
        userId: second.id,
      },
    ];
    const created = await db.transaction((tx) => insertNotificationRows(tx, rows));
    expect(created).toHaveLength(3);
    expect([...created].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      rows
        .map((row) => ({ id: row.id, userId: row.userId }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    );

    const stored = await storedFor([first.id, second.id]);
    expect(stored).toHaveLength(3);
    for (const row of rows) {
      const found = stored.find((item) => item.id === row.id);
      expect(found, row.type).toMatchObject({
        userId: row.userId,
        type: row.type,
        actorId: row.actorId,
        target: row.target,
        groupKey: null,
        dedupeKey: row.dedupeKey,
        pinned: row.pinned,
        readAt: null,
        pushedAt: null,
      });
    }
  });

  it('skips a dedupe key the user already has', async () => {
    const db = getTestDb();
    const [recipient, other, declarer] = await Promise.all([
      insertUser(db),
      insertUser(db),
      insertUser(db),
    ]);
    const declarationId = newId();
    const firstRow = declarationRow(recipient.id, declarationId, declarer.id);
    expect(await db.transaction((tx) => insertNotificationRows(tx, [firstRow]))).toEqual([
      { id: firstRow.id, userId: recipient.id },
    ]);

    const again = declarationRow(recipient.id, declarationId, declarer.id);
    expect(await db.transaction((tx) => insertNotificationRows(tx, [again]))).toEqual([]);
    expect((await storedFor([recipient.id])).map((row) => row.id)).toEqual([firstRow.id]);

    // The same key for another user is that user's own row.
    const forOther = declarationRow(other.id, declarationId, declarer.id);
    expect(await db.transaction((tx) => insertNotificationRows(tx, [forOther]))).toEqual([
      { id: forOther.id, userId: other.id },
    ]);
    expect(await storedFor([other.id])).toHaveLength(1);

    // Two rows with one key in one statement give one row.
    const thirdDeclaration = newId();
    const twins = [
      declarationRow(recipient.id, thirdDeclaration, declarer.id),
      declarationRow(recipient.id, thirdDeclaration, declarer.id),
    ];
    expect(await db.transaction((tx) => insertNotificationRows(tx, twins))).toHaveLength(1);
    expect(await storedFor([recipient.id])).toHaveLength(2);
  });

  it('rolls back with the transaction', async () => {
    const db = getTestDb();
    const [recipient, declarer] = await Promise.all([insertUser(db), insertUser(db)]);
    let returned: unknown = null;
    await expect(
      db.transaction(async (tx) => {
        returned = await insertNotificationRows(tx, [
          declarationRow(recipient.id, newId(), declarer.id),
        ]);
        throw new RollBack('roll back');
      }),
    ).rejects.toBeInstanceOf(RollBack);
    expect(returned).toHaveLength(1);
    expect(await storedFor([recipient.id])).toEqual([]);
  });

  it('refuses more than a thousand rows', async () => {
    const db = getTestDb();
    const [recipient, declarer] = await Promise.all([insertUser(db), insertUser(db)]);
    const rows = Array.from({ length: 1001 }, () =>
      declarationRow(recipient.id, newId(), declarer.id),
    );
    await expect(db.transaction((tx) => insertNotificationRows(tx, rows))).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(await storedFor([recipient.id])).toEqual([]);

    // A thousand is the most one statement takes.
    const created = await db.transaction((tx) => insertNotificationRows(tx, rows.slice(0, 1000)));
    expect(created).toHaveLength(1000);
  });

  it('an empty list and an oversized list send no statement', async () => {
    // A stand-in transaction that fails on any use, so a statement would throw.
    const noStatement = new Proxy(
      {},
      {
        get() {
          throw new Error('a statement was sent');
        },
      },
    ) as Tx; // the stand-in has none of a transaction's members
    expect(await insertNotificationRows(noStatement, [])).toEqual([]);
    const rows = Array.from({ length: 1001 }, () => declarationRow(newId(), newId(), newId()));
    await expect(insertNotificationRows(noStatement, rows)).rejects.toBeInstanceOf(RangeError);
  });
});
