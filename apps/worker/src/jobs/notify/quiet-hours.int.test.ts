import { newFilingRow, notifications } from '@citizenrun/db';
import {
  getTestDb,
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertPerson,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekPriorities, peekQueue, runJob } from '../../testing/job.ts';
import { notifyPush } from './push.ts';

// TEST-quiet-hours with J-notify.push: a deferral is a re-sent job with `startAfter`.

// 22:30 in Los Angeles, 01:30 in New York, 20:30 in Honolulu.
const NIGHT = '2027-03-02T06:30:00.000Z';

async function reminderFor(userId: string) {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/New_York',
  });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  return insertNotification(db, {
    userId,
    type: 'deadline_reminder',
    createdAt: new Date(NIGHT),
    target: {
      type: 'election',
      id: newId(),
      office_id: office.id,
      declaration_id: null,
      days: 14,
      threshold: 14,
      closes_on: '2027-03-16',
      closes_time: null,
    },
  });
}

async function pushedAt(id: string): Promise<Date | null> {
  const [row] = await getTestDb()
    .select({ pushedAt: notifications.pushedAt })
    .from(notifications)
    .where(eq(notifications.id, id));
  return row?.pushedAt ?? null;
}

async function threeDevices() {
  const db = getTestDb();
  const user = await insertUser(db);
  const losAngeles = await insertPushToken(db, {
    userId: user.id,
    timezone: 'America/Los_Angeles',
  });
  const newYork = await insertPushToken(db, { userId: user.id, timezone: 'America/New_York' });
  const honolulu = await insertPushToken(db, { userId: user.id, timezone: 'Pacific/Honolulu' });
  const reminder = await reminderFor(user.id);
  return { user, losAngeles, newYork, honolulu, reminder };
}

describe('quiet hours in J-notify.push', () => {
  it('a deferred push is re-sent for the quiet devices', async () => {
    const { losAngeles, newYork, honolulu, reminder } = await threeDevices();
    const push = new FakePush();
    const result = await runJob(
      notifyPush,
      { kind: 'notification', notificationId: reminder.id, sessionIds: null },
      { clock: new FakeClock(NIGHT), push },
    );
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(push.messages.map((message) => message.to)).toEqual([honolulu.token]);
    const deferred = (await peekQueue('notify.push')).map((job) => ({
      data: job.data,
      at: job.startAfter.toISOString(),
    }));
    expect(deferred).toEqual(
      expect.arrayContaining([
        {
          data: {
            kind: 'notification',
            notificationId: reminder.id,
            sessionIds: [newYork.sessionId],
          },
          at: '2027-03-02T13:00:00.000Z',
        },
        {
          data: {
            kind: 'notification',
            notificationId: reminder.id,
            sessionIds: [losAngeles.sessionId],
          },
          at: '2027-03-02T16:00:00.000Z',
        },
      ]),
    );
    expect(deferred).toHaveLength(2);
    expect((await pushedAt(reminder.id))?.toISOString()).toBe(NIGHT);
  });

  it('a reminder keeps its place before the rest of the morning, whether some devices were awake or none', async () => {
    const { losAngeles, reminder } = await threeDevices();
    const job = { kind: 'notification', notificationId: reminder.id } as const;
    await runJob(notifyPush, { ...job, sessionIds: null }, { clock: new FakeClock(NIGHT) });
    expect(await peekPriorities('notify.push')).toEqual([1, 1]);
    const quiet = { ...job, sessionIds: [losAngeles.sessionId] };
    await runJob(notifyPush, quiet, { clock: new FakeClock(NIGHT) });
    expect(await peekPriorities('notify.push')).toEqual([1, 1, 1]);
  });

  it('the news of an office keeps its place behind it', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertPushToken(db, { userId: user.id, timezone: 'America/New_York' });
    const jurisdiction = await insertJurisdiction(db, { state: 'ZZ' });
    const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
    const person = await insertPerson(db, { name: 'Fixture Filer' });
    const election = await insertElection(db, { officeId: office.id });
    const candidacy = await insertCandidacy(db, { personId: person.id, electionId: election.id });
    const { target, groupKey } = newFilingRow({
      officeId: office.id,
      personId: person.id,
      candidacyId: candidacy.id,
    });
    await insertNotification(db, {
      userId: user.id,
      type: 'new_filing',
      createdAt: new Date(NIGHT),
      target,
      groupKey,
    });
    await runJob(
      notifyPush,
      { kind: 'group', userId: user.id, type: 'new_filing', sessionIds: null },
      { clock: new FakeClock(NIGHT) },
    );
    expect(await peekPriorities('notify.push')).toEqual([-1]);
  });

  it('the morning job sends to the quiet devices', async () => {
    const { newYork, reminder } = await threeDevices();
    await runJob(
      notifyPush,
      { kind: 'notification', notificationId: reminder.id, sessionIds: null },
      { clock: new FakeClock(NIGHT) },
    );
    const morning = (await peekQueue('notify.push')).find(
      (job) => job.startAfter.toISOString() === '2027-03-02T13:00:00.000Z',
    );
    expect(morning).toBeDefined();
    const push = new FakePush();
    const result = await runJob(
      notifyPush,
      morning?.data as { kind: 'notification'; notificationId: string; sessionIds: string[] },
      { clock: new FakeClock('2027-03-02T13:00:00.000Z'), push },
    );
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(push.messages.map((message) => message.to)).toEqual([newYork.token]);
    expect((await pushedAt(reminder.id))?.toISOString()).toBe(NIGHT);
  });

  it('a device still quiet when its job runs is deferred again', async () => {
    const { losAngeles, reminder } = await threeDevices();
    const push = new FakePush();
    // The Los Angeles session's job, run at 13:00Z (05:00 there).
    await runJob(
      notifyPush,
      { kind: 'notification', notificationId: reminder.id, sessionIds: [losAngeles.sessionId] },
      { clock: new FakeClock('2027-03-02T13:00:00.000Z'), push },
    );
    expect(push.messages).toEqual([]);
    expect((await peekQueue('notify.push')).map((job) => job.startAfter.toISOString())).toEqual([
      '2027-03-02T16:00:00.000Z',
    ]);
    expect(await pushedAt(reminder.id)).toBeNull();
  });

  it('a token at nine in the morning in Honolulu is sent', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const honolulu = await insertPushToken(db, { userId: user.id, timezone: 'Pacific/Honolulu' });
    const reminder = await reminderFor(user.id);
    const push = new FakePush();
    await runJob(
      notifyPush,
      { kind: 'notification', notificationId: reminder.id, sessionIds: null },
      { clock: new FakeClock('2027-03-02T19:00:00.000Z'), push },
    );
    expect(push.messages.map((message) => message.to)).toEqual([honolulu.token]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });
});
