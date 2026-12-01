import { createEnqueue, declarations, notifications, publicDeclarationRow } from '@citizenrun/db';
import {
  createTestBoss,
  getTestDb,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import type { DeadlineChange } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterEach, describe, expect, it } from 'vitest';
import { createCapturePushClient } from '../../lib/push.ts';
import type { PushClient, PushMessage } from '../../lib/push.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { notifyPushReceipts } from './push-receipts.ts';

// The notification flow through the real registry: an event becomes a recipient's row, a push
// through the capture client, a stored ticket and its receipt.

// Noon in Chicago, on a date before the build, so the group read finds the rows notify.event
// stamps with the real time.
const NOON_IN_CHICAGO = '2026-03-02T18:00:00.000Z';
// 21:30 in Chicago, inside quiet hours.
const NIGHT_IN_CHICAGO = '2026-03-02T03:30:00.000Z';
const CHICAGO = 'America/Chicago';

let boss: PgBoss | null = null;

afterEach(async () => {
  const started = boss;
  boss = null;
  await started?.stop({ graceful: false });
});

async function testEnqueue() {
  boss = await createTestBoss();
  return createEnqueue(boss);
}

/** The capture client of the development mode, with every message it was handed recorded. */
function recordingCapture(): { push: PushClient; sent: PushMessage[]; held: () => unknown[] } {
  const capture = createCapturePushClient();
  const sent: PushMessage[] = [];
  const push: PushClient = {
    mode: capture.mode,
    send: (messages, signal) => {
      sent.push(...messages);
      return capture.send(messages, signal);
    },
    receipts: (ticketIds, signal) => capture.receipts(ticketIds, signal),
  };
  return { push, sent, held: () => [...capture.held] };
}

async function fixtureOffice() {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: CHICAGO,
  });
  return insertOffice(db, { jurisdictionId: jurisdiction.id });
}

async function ticketRows(): Promise<{ id: string; ticket_id: string }[]> {
  return getTestDb().execute<{ id: string; ticket_id: string }>(
    sql`select id::text as id, ticket_id from push_tickets order by id`,
    'objects',
  );
}

describe('the notification flow', () => {
  it("a public declaration reaches a follower's Activity row, a push and its receipt", async () => {
    const db = getTestDb();
    const clock = new FakeClock(NOON_IN_CHICAGO);
    const office = await fixtureOffice();
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: office.id });
    const device = await insertPushToken(db, { userId: follower.id, timezone: CHICAGO });
    const declarer = await insertUser(db);
    const declaration = await insertDeclaration(db, {
      userId: declarer.id,
      officeId: office.id,
      public: true,
      announcedAt: null,
    });

    // As E-RUN-04 sends it.
    await (
      await testEnqueue()
    )('notify.event', { event: 'public_declaration', declarationId: declaration.id });
    const { push, held } = recordingCapture();
    const ran = await runQueued({ queues: ['notify.event', 'notify.push'], push, clock });
    expect(ran.map((job) => [job.name, job.outcome])).toEqual([
      ['notify.event', 'completed'],
      ['notify.push', 'completed'],
    ]);

    // The follower's row, exactly as the builder writes it.
    const expected = publicDeclarationRow({
      declarationId: declaration.id,
      officeId: office.id,
      declarerId: declarer.id,
    });
    const rows = await db
      .select({
        id: notifications.id,
        type: notifications.type,
        actorId: notifications.actorId,
        target: notifications.target,
        groupKey: notifications.groupKey,
        dedupeKey: notifications.dedupeKey,
        pinned: notifications.pinned,
        pushedAt: notifications.pushedAt,
      })
      .from(notifications)
      .where(eq(notifications.userId, follower.id));
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect({
      type: row?.type,
      actorId: row?.actorId,
      target: row?.target,
      groupKey: row?.groupKey,
      dedupeKey: row?.dedupeKey,
      pinned: row?.pinned,
    }).toEqual({
      type: expected.type,
      actorId: expected.actorId,
      target: expected.target,
      groupKey: expected.groupKey,
      dedupeKey: expected.dedupeKey,
      pinned: expected.pinned,
    });
    expect(row?.pushedAt).not.toBeNull();

    // One push to the follower's device, held by the capture client.
    expect(held()).toEqual([
      expect.objectContaining({
        to: device.token,
        body: `@${declarer.handle ?? ''} says they're running for ${office.title}. Not verified.`,
        data: expect.objectContaining({ url: `/office/${office.slug}` }) as unknown,
      }),
    ]);

    // Its ticket, stored by row, and the declaration announced once.
    const tickets = await ticketRows();
    expect(tickets).toHaveLength(1);
    expect(tickets[0]?.ticket_id).toMatch(/^capture-/);
    const [announced] = await db
      .select({ announcedAt: declarations.announcedAt })
      .from(declarations)
      .where(eq(declarations.id, declaration.id));
    expect(announced?.announcedAt).not.toBeNull();

    // The receipts job waits 20 minutes, so it is run directly; the ok receipt removes the row.
    const receipts = await peekQueue('notify.push-receipts');
    expect(receipts.map((job) => job.data)).toEqual([
      { ticketRowIds: [tickets[0]?.id], attempt: 1 },
    ]);
    const read = await runJob(
      notifyPushReceipts,
      { ticketRowIds: [tickets[0]?.id ?? ''], attempt: 1 },
      { push, clock },
    );
    expect(read.outcome).toBe('completed');
    expect(await ticketRows()).toEqual([]);
  });

  it('a changed deadline is pushed through quiet hours and queues its email', async () => {
    const db = getTestDb();
    const clock = new FakeClock(NIGHT_IN_CHICAGO);
    const office = await fixtureOffice();
    const election = await insertElection(db, { officeId: office.id });
    const declarer = await insertUser(db);
    await insertPushToken(db, { userId: declarer.id, timezone: CHICAGO });
    const declaration = await insertDeclaration(db, {
      userId: declarer.id,
      officeId: office.id,
      electionId: election.id,
    });
    const bundle = await insertDataBundle(db, { status: 'loaded' });
    const changes: DeadlineChange[] = [
      { field: 'closes_on', old: '2026-03-20', new: '2026-03-27', formId: null },
    ];

    await (
      await testEnqueue()
    )('notify.event', {
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId: office.id,
      electionId: election.id,
      bundleId: bundle.id,
      changes,
    });
    const { push, sent } = recordingCapture();
    const ran = await runQueued({ queues: ['notify.event', 'notify.push'], push, clock });
    expect(ran.map((job) => [job.name, job.outcome])).toEqual([
      ['notify.event', 'completed'],
      ['notify.push', 'completed'],
    ]);

    const rows = await db
      .select({ id: notifications.id, type: notifications.type, pinned: notifications.pinned })
      .from(notifications)
      .where(eq(notifications.userId, declarer.id));
    expect(rows.map((row) => [row.type, row.pinned])).toEqual([['deadline_changed', true]]);

    // Sent at once, at night, with high priority: nothing deferred.
    expect(sent).toHaveLength(1);
    expect(sent[0]?.priority).toBe('high');
    expect(await peekQueue('notify.push')).toEqual([]);

    expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual([
      { template: 'deadline_changed', notificationId: rows[0]?.id, fields: ['closes_on'] },
    ]);
  });
});
