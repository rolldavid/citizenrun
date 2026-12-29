import { follows, newFilingRow, users } from '@citizenrun/db';
import {
  getTestDb,
  insertFollow,
  insertNotification,
  insertOffice,
  insertPerson,
  insertPersonMerge,
  insertUser,
  makeUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { NOTIFY_BATCH_SIZE } from './batching.ts';
import { followedPeople, followerPage } from './followers.ts';

describe('followerPage', () => {
  it('gives every follower once, also when a page ends among those of one moment', async () => {
    const db = getTestDb();
    const target = { type: 'office', id: (await insertOffice(db)).id } as const;
    const people = Array.from({ length: NOTIFY_BATCH_SIZE + 3 }, () => makeUser());
    await db.insert(users).values(people);
    // The first page is full in the middle of those who followed at one moment.
    const at = (index: number) =>
      new Date(
        Date.UTC(2027, 0, index < NOTIFY_BATCH_SIZE - 2 ? 3 : index < people.length - 1 ? 2 : 1),
      );
    await db.insert(follows).values(
      people.map(({ id }, index) => ({
        followerId: id,
        targetType: target.type,
        targetId: target.id,
        createdAt: at(index),
      })),
    );
    const first = await followerPage(db, { target, before: null, notTold: null });
    expect(first.followers).toHaveLength(people.length - 1);
    const second = await followerPage(db, { target, before: first.next, notTold: null });
    expect(second.next).toBeNull();
    const found = [...first.followers, ...second.followers].map(({ userId }) => userId);
    expect(found.sort()).toEqual(people.map(({ id }) => id).sort());
  });

  it('leaves out who is suspended and who has the notice', async () => {
    const db = getTestDb();
    const target = { type: 'office', id: (await insertOffice(db)).id } as const;
    const [hears, told] = [await insertUser(db), await insertUser(db)];
    const suspended = await insertUser(db, { status: 'suspended', suspendedAt: new Date() });
    for (const { id } of [hears, told, suspended]) {
      await insertFollow(db, { followerId: id, targetType: target.type, targetId: target.id });
    }
    const row = newFilingRow({ candidacyId: newId(), officeId: target.id, personId: newId() });
    await insertNotification(db, { ...row, userId: told.id });
    const page = await followerPage(db, { target, before: null, notTold: row.dedupeKey });
    expect(page.followers.map(({ userId }) => userId)).toEqual([hears.id]);
  });
});

describe('followedPeople', () => {
  it('finds a follow of a record that was joined to the person, and leaves out whom nobody follows', async () => {
    const db = getTestDb();
    const stands = await insertPerson(db);
    const joined = await insertPerson(db, { mergedInto: stands.id });
    const alone = await insertPerson(db);
    const { id: followerId } = await insertUser(db);
    await insertFollow(db, { followerId, targetType: 'person', targetId: joined.id });
    await insertPersonMerge(db, { fromPersonId: joined.id, toPersonId: stands.id });
    const found = await followedPeople(db, [stands.id, alone.id]);
    expect([...found.keys()]).toEqual([stands.id]);
    expect([...(found.get(stands.id) ?? [])].sort()).toEqual([stands.id, joined.id].sort());
  });
});
