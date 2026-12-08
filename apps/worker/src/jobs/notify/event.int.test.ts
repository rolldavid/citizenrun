import {
  accountNoticeRow,
  deadlineChangedRow,
  declarations,
  notifications,
  publicDeclarationRow,
} from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBookmark,
  insertComment,
  insertDataBundle,
  insertDataExport,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPost,
  insertReport,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import type { DeclarationOverrides } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { DeadlineChange, JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { notifyEvent } from './event.ts';

// J-notify.event and TEST-notify-rules' rows: the declaration half of `new filing or
// public declaration`, `deadline changed`, and `decisions and notices` (`export_ready`).

const NOW = '2027-03-02T15:00:00.000Z';
const TODAY = '2027-03-02';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const ENUM_WORD = /^[a-z_]+$/;
const SUSPENDED = { status: 'suspended', suspendedAt: new Date('2027-02-01T00:00:00Z') };

type NotifyEvent = JobPayload<'notify.event'>;

async function run(payload: NotifyEvent) {
  const result = await runJob(notifyEvent, payload, { clock: new FakeClock(NOW) });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result;
}

async function office(): Promise<{ id: string; title: string; slug: string }> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/New_York',
  });
  const row = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  return { id: row.id, title: row.title, slug: row.slug };
}

async function rows(userId?: string) {
  const found = await getTestDb()
    .select({
      userId: notifications.userId,
      type: notifications.type,
      actorId: notifications.actorId,
      target: notifications.target,
      groupKey: notifications.groupKey,
      dedupeKey: notifications.dedupeKey,
      pinned: notifications.pinned,
    })
    .from(notifications)
    .orderBy(asc(notifications.userId));
  return found.filter((row) => userId === undefined || row.userId === userId);
}

async function announcedAt(declarationId: string): Promise<Date | null> {
  const [row] = await getTestDb()
    .select({ announcedAt: declarations.announcedAt })
    .from(declarations)
    .where(eq(declarations.id, declarationId));
  return row?.announcedAt ?? null;
}

// A public declaration whose announcement has not gone out yet.
async function publicDeclaration(overrides: DeclarationOverrides = {}) {
  return insertDeclaration(getTestDb(), { public: true, announcedAt: null, ...overrides });
}

function logLines(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

// The fields a stored row's builder output compares on.
function stored(row: ReturnType<typeof publicDeclarationRow>, userId: string) {
  return {
    userId,
    type: row.type,
    actorId: row.actorId,
    target: row.target,
    groupKey: row.groupKey,
    dedupeKey: row.dedupeKey,
    pinned: row.pinned,
  };
}

describe('J-notify.event public_declaration', () => {
  async function scene() {
    const db = getTestDb();
    const { id: officeId } = await office();
    const declarer = await insertUser(db);
    const follower = await insertUser(db);
    const otherDeclarer = await insertUser(db);
    const bookmarker = await insertUser(db);
    const suspended = await insertUser(db, SUSPENDED);
    for (const user of [follower, suspended, declarer]) {
      await insertFollow(db, { followerId: user.id, targetType: 'office', targetId: officeId });
    }
    await insertDeclaration(db, { userId: otherDeclarer.id, officeId });
    await insertBookmark(db, { userId: bookmarker.id, officeId });
    const declaration = await publicDeclaration({ userId: declarer.id, officeId });
    return { officeId, declarer, follower, otherDeclarer, declaration };
  }

  it('a public declaration reaches followers and declarers', async () => {
    const { officeId, declarer, follower, otherDeclarer, declaration } = await scene();
    await run({ event: 'public_declaration', declarationId: declaration.id });

    const expected = publicDeclarationRow({
      declarationId: declaration.id,
      officeId,
      declarerId: declarer.id,
    });
    expect(expected.target).toEqual({
      type: 'declaration',
      id: declaration.id,
      office_id: officeId,
    });
    expect(expected.dedupeKey).toBe(`public_declaration:${declaration.id}`);
    expect(await rows()).toEqual(
      [follower.id, otherDeclarer.id].sort().map((userId) => stored(expected, userId)),
    );
    for (const row of await rows()) {
      expect(row.actorId).toBe(declarer.id);
      expect(row.groupKey).toBeNull();
      expect(row.pinned).toBe(false);
    }
    const pushes = await peekQueue('notify.push');
    expect(pushes.map((job) => job.singletonKey).sort()).toEqual(
      [follower.id, otherDeclarer.id].sort().map((id) => `${id}:public_declaration`),
    );
    expect(pushes.map((job) => job.data)).toEqual(
      expect.arrayContaining([
        { kind: 'group', userId: follower.id, type: 'public_declaration', sessionIds: null },
        { kind: 'group', userId: otherDeclarer.id, type: 'public_declaration', sessionIds: null },
      ]),
    );
    expect(await peekQueue('notify.email')).toEqual([]);
    expect((await announcedAt(declaration.id))?.toISOString()).toBe(NOW);
    expect(logLines('notify.event.done')).toEqual([
      expect.objectContaining({ notifyEvent: 'public_declaration', recipients: 2, inserted: 2 }),
    ]);
  });

  it('a second run inserts and enqueues nothing', async () => {
    const { declaration } = await scene();
    await run({ event: 'public_declaration', declarationId: declaration.id });
    const jobs = await peekQueue('notify.push');
    await runJob(
      notifyEvent,
      { event: 'public_declaration', declarationId: declaration.id },
      { clock: new FakeClock('2027-03-02T16:00:00.000Z') },
    );
    expect(await rows()).toHaveLength(2);
    expect((await peekQueue('notify.push')).map((job) => job.id)).toEqual(
      jobs.map((job) => job.id),
    );
    expect((await announcedAt(declaration.id))?.toISOString()).toBe(NOW);
  });

  it('a declaration that is no longer public notifies nobody', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: officeId });
    const cases: Array<[DeclarationOverrides, string]> = [
      [{ public: false }, 'private'],
      [{ endedAt: new Date('2027-03-01T00:00:00Z') }, 'ended'],
      [{ hiddenAt: new Date('2027-03-01T00:00:00Z') }, 'hidden'],
    ];
    for (const [overrides, name] of cases) {
      const declaration = await publicDeclaration({ officeId, ...overrides });
      await run({ event: 'public_declaration', declarationId: declaration.id });
      expect(await rows(), name).toEqual([]);
      expect(await announcedAt(declaration.id), name).toBeNull();
    }
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'public_declaration', reason: 'not_public' }),
      expect.objectContaining({ notifyEvent: 'public_declaration', reason: 'not_public' }),
      expect.objectContaining({ notifyEvent: 'public_declaration', reason: 'not_public' }),
    ]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('once per office and declarer', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const declarer = await insertUser(db);
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: officeId });
    // An earlier run of the same declarer on the same office was announced and has ended.
    await insertDeclaration(db, {
      userId: declarer.id,
      officeId,
      public: true,
      createdAt: new Date('2027-01-05T12:00:00Z'),
      endedAt: new Date('2027-02-01T12:00:00Z'),
    });
    const declaration = await publicDeclaration({
      userId: declarer.id,
      officeId,
      createdAt: new Date('2027-03-01T12:00:00Z'),
    });
    await run({ event: 'public_declaration', declarationId: declaration.id });
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ reason: 'announced' }),
    ]);
  });

  it('a suspended declarer notifies nobody', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const declarer = await insertUser(db, SUSPENDED);
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: officeId });
    const declaration = await publicDeclaration({ userId: declarer.id, officeId });
    await run({ event: 'public_declaration', declarationId: declaration.id });
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ reason: 'actor_inactive' }),
    ]);
  });

  it('a gone declaration notifies nobody', async () => {
    await run({
      event: 'public_declaration',
      declarationId: '0195d2c4-0000-7000-8000-00000000dead',
    });
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([expect.objectContaining({ reason: 'gone' })]);
  });

  it('a fan-out of 2,500 followers commits in three batches', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    // Their pushes are off, so the case counts rows and batches without 2,500 push jobs.
    await db.execute(
      sql`insert into users (id, notification_settings)
          select gen_random_uuid(), '{"public_declaration":{"push":false,"email":false}}'::jsonb
          from generate_series(1, 2500)`,
    );
    await db.execute(
      sql`insert into follows (follower_id, target_type, target_id)
          select id, 'office', ${officeId}::uuid from users`,
    );
    const declaration = await publicDeclaration({ officeId });
    await run({ event: 'public_declaration', declarationId: declaration.id });
    const [count] = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from notifications`,
      'objects',
    );
    expect(count?.count).toBe(2500);
    expect(logLines('notify.event.batch').map((line) => [line.recipients, line.inserted])).toEqual([
      [1000, 1000],
      [1000, 1000],
      [500, 500],
    ]);
    expect(logLines('notify.event.done')).toEqual([
      expect.objectContaining({ recipients: 2500, inserted: 2500 }),
    ]);
  });
});

describe('J-notify.event deadline_changed', () => {
  const CHANGES: DeadlineChange[] = [
    { field: 'closes_on', old: '2027-03-05', new: '2027-03-12', formId: null },
    { field: 'fee_cents', old: 5000, new: 7500, formId: null },
    { field: 'where_to_file', old: null, new: null, formId: null },
  ];

  async function scene(options: { election?: boolean; settings?: Record<string, unknown> } = {}) {
    const db = getTestDb();
    const { id: officeId } = await office();
    const election = options.election === false ? null : await insertElection(db, { officeId });
    const user = await insertUser(db, { notificationSettings: options.settings ?? {} });
    const declaration = await insertDeclaration(db, {
      userId: user.id,
      officeId,
      electionId: election?.id ?? null,
    });
    return { officeId, election, user, declaration };
  }

  it('a bundle notice writes one pinned row', async () => {
    const { officeId, election, user, declaration } = await scene();
    const bundle = await insertDataBundle(getTestDb(), { status: 'loaded' });
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election?.id ?? null,
      bundleId: bundle.id,
      changes: CHANGES,
    });
    const expected = deadlineChangedRow({
      targetType: 'election',
      targetId: election?.id ?? '',
      officeId,
      declarationId: declaration.id,
      bundleId: bundle.id,
      changes: CHANGES,
      utcDate: TODAY,
    });
    const found = await rows();
    expect(found).toEqual([stored(expected, user.id)]);
    expect(found[0]?.dedupeKey).toBe(`deadline_changed:${declaration.id}:${bundle.id}`);
    expect(found[0]?.pinned).toBe(true);
    expect(found[0]?.actorId).toBeNull();
    expect(found[0]?.target).toMatchObject({
      fields: ['closes_on', 'fee_cents', 'where_to_file'],
      old: ['2027-03-05', 5000, null],
      new: ['2027-03-12', 7500, null],
    });
    const [notificationId] = (
      await getTestDb().select({ id: notifications.id }).from(notifications)
    ).map((row) => row.id);
    const pushes = await peekQueue('notify.push');
    expect(pushes.map((job) => job.data)).toEqual([
      { kind: 'notification', notificationId, sessionIds: null },
    ]);
    expect(pushes[0]?.singletonKey).toBeNull();
    // Sent at once: no deferral.
    expect(pushes[0]?.startAfter.getTime()).toBeLessThanOrEqual(Date.now() + 3000);
    expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual([
      {
        template: 'deadline_changed',
        notificationId,
        fields: ['closes_on', 'fee_cents', 'where_to_file'],
      },
    ]);
  });

  it("a reverted bundle's notice is dropped", async () => {
    const { officeId, election, declaration } = await scene();
    const bundle = await insertDataBundle(getTestDb(), { status: 'reverted' });
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election?.id ?? null,
      bundleId: bundle.id,
      changes: CHANGES,
    });
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await peekQueue('notify.email')).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'deadline_changed', reason: 'bundle_not_loaded' }),
    ]);
  });

  it("an ended declaration's notice is dropped", async () => {
    const db = getTestDb();
    const { officeId, election, declaration } = await scene();
    await db
      .update(declarations)
      .set({ endedAt: new Date('2027-03-01T00:00:00Z') })
      .where(eq(declarations.id, declaration.id));
    const bundle = await insertDataBundle(db, { status: 'loaded' });
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election?.id ?? null,
      bundleId: bundle.id,
      changes: CHANGES,
    });
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ reason: 'ended' }),
    ]);
  });

  it('a notice for another office is dropped', async () => {
    const { election, declaration } = await scene();
    const { id: otherOffice } = await office();
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId: otherOffice,
      electionId: election?.id ?? null,
      bundleId: null,
      changes: CHANGES,
    });
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ reason: 'office_mismatch' }),
    ]);
  });

  it("an admin correction takes the declaration's election, else the next election, else the office", async () => {
    const db = getTestDb();
    const change: DeadlineChange[] = [{ field: 'fee_cents', old: 5000, new: 6000, formId: null }];

    // The declaration's own election.
    const own = await scene();
    await run({
      event: 'deadline_changed',
      declarationId: own.declaration.id,
      officeId: own.officeId,
      electionId: null,
      bundleId: null,
      changes: change,
    });
    const [first] = await rows(own.user.id);
    expect(first?.target).toMatchObject({
      type: 'election',
      id: own.election?.id,
      bundle_id: null,
    });
    expect(first?.dedupeKey).toBe(`deadline_changed:${own.declaration.id}:${TODAY}`);

    // No election on the declaration: the office's next election.
    const next = await scene({ election: false });
    const nextElection = await insertElection(db, { officeId: next.officeId });
    await db.execute(
      sql`update offices set next_election_id = ${nextElection.id}::uuid
          where id = ${next.officeId}::uuid`,
    );
    await run({
      event: 'deadline_changed',
      declarationId: next.declaration.id,
      officeId: next.officeId,
      electionId: null,
      bundleId: null,
      changes: change,
    });
    expect((await rows(next.user.id))[0]?.target).toMatchObject({
      type: 'election',
      id: nextElection.id,
    });

    // Neither: the office itself (D-432).
    const none = await scene({ election: false });
    await run({
      event: 'deadline_changed',
      declarationId: none.declaration.id,
      officeId: none.officeId,
      electionId: null,
      bundleId: null,
      changes: change,
    });
    const [office_] = await rows(none.user.id);
    expect(office_).toEqual(
      stored(
        deadlineChangedRow({
          targetType: 'office',
          targetId: none.officeId,
          officeId: none.officeId,
          declarationId: none.declaration.id,
          bundleId: null,
          changes: change,
          utcDate: TODAY,
        }),
        none.user.id,
      ),
    );
    expect(office_?.target).toMatchObject({
      type: 'office',
      id: none.officeId,
      office_id: none.officeId,
    });
  });

  it('a repeated field is emailed once', async () => {
    const { officeId, election, declaration } = await scene();
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election?.id ?? null,
      bundleId: null,
      changes: [
        { field: 'closes_on', old: '2027-03-05', new: '2027-03-12', formId: null },
        { field: 'closes_on', old: '2027-03-06', new: '2027-03-13', formId: null },
      ],
    });
    expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual([
      expect.objectContaining({ template: 'deadline_changed', fields: ['closes_on'] }),
    ]);
  });

  it('the email setting stops the email', async () => {
    const { officeId, election, declaration } = await scene({
      settings: { deadline_changed: { push: true, email: false } },
    });
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election?.id ?? null,
      bundleId: null,
      changes: CHANGES,
    });
    expect(await rows()).toHaveLength(1);
    expect(await peekQueue('notify.push')).toHaveLength(1);
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('a second run inserts and enqueues nothing', async () => {
    const { officeId, election, declaration } = await scene();
    const payload: NotifyEvent = {
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election?.id ?? null,
      bundleId: null,
      changes: CHANGES,
    };
    await run(payload);
    await run(payload);
    expect(await rows()).toHaveLength(1);
    expect(await peekQueue('notify.push')).toHaveLength(1);
    expect(await peekQueue('notify.email')).toHaveLength(1);
  });
});

describe('J-notify.event retried', () => {
  // A retry of the same job, after a run that committed, writes and sends nothing more.
  it('is idempotent', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: officeId });
    const declaration = await publicDeclaration({ officeId });
    const payload: NotifyEvent = { event: 'public_declaration', declarationId: declaration.id };
    const job = { id: newId(), createdOn: new Date(NOW) };

    const first = await runJob(notifyEvent, payload, {
      clock: new FakeClock(NOW),
      job: { ...job, retryCount: 0 },
    });
    const written = await rows();
    const pushes = (await peekQueue('notify.push')).map((queued) => queued.id);
    const second = await runJob(notifyEvent, payload, {
      clock: new FakeClock('2027-03-02T15:05:00.000Z'),
      job: { ...job, retryCount: 1 },
    });

    expect(first.outcome).toBe('completed');
    expect(second.outcome).toBe('completed');
    expect(written).toHaveLength(1);
    expect(await rows()).toEqual(written);
    expect((await peekQueue('notify.push')).map((queued) => queued.id)).toEqual(pushes);
    expect((await announcedAt(declaration.id))?.toISOString()).toBe(NOW);
  });
});

describe('J-notify.event account_notice', () => {
  it('the export notice writes one row and a push', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const exported = await insertDataExport(db, { userId: user.id, status: 'ready' });
    await run({
      event: 'account_notice',
      userId: user.id,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: exported.id,
    });
    const expected = accountNoticeRow({
      recipientId: user.id,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: exported.id,
      utcDate: TODAY,
    });
    const found = await rows();
    expect(found).toEqual([stored(expected, user.id)]);
    expect(found[0]?.dedupeKey).toBe(`account_notice:export_ready:${exported.id}`);
    const pushes = await peekQueue('notify.push');
    expect(pushes.map((job) => (job.data as { kind: string }).kind)).toEqual(['notification']);
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('an export that is not ready notifies nobody', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const other = await insertUser(db);
    const exports = [
      ...(await Promise.all(
        (['queued', 'failed', 'expired'] as const).map((status) =>
          insertDataExport(db, { userId: user.id, status }),
        ),
      )),
      await insertDataExport(db, { userId: other.id, status: 'ready' }),
    ];
    for (const exported of exports) {
      await run({
        event: 'account_notice',
        userId: user.id,
        kind: 'export_ready',
        subjectType: 'export',
        subjectId: exported.id,
      });
    }
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(logLines('notify.event.dropped').map((line) => line.reason)).toEqual([
      'not_ready',
      'not_ready',
      'not_ready',
      'not_mine',
    ]);
  });

  it('a suspended recipient gets no export notice', async () => {
    const db = getTestDb();
    const user = await insertUser(db, SUSPENDED);
    const exported = await insertDataExport(db, { userId: user.id, status: 'ready' });
    await run({
      event: 'account_notice',
      userId: user.id,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: exported.id,
    });
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ reason: 'recipient_inactive' }),
    ]);
  });

  it('account notices other than the export are left for their milestone', async () => {
    const user = await insertUser(getTestDb());
    await run({
      event: 'account_notice',
      userId: user.id,
      kind: 'suspended',
      subjectType: 'user',
      subjectId: user.id,
    });
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await peekQueue('notify.email')).toEqual([]);
    const unsupported = logLines('notify.event.unsupported');
    expect(unsupported).toEqual([
      expect.objectContaining({
        level: 'warn',
        event: 'notify.event.unsupported',
        notifyEvent: 'account_notice',
        kind: 'suspended',
      }),
    ]);
    const [line] = captureLogs().lines.filter(
      (entry) => entry.parsed.event === 'notify.event.unsupported',
    );
    expect(line?.raw).toContain('"kind":"suspended"');
    expect(line?.raw).not.toContain(user.id);
  });
});

describe('J-notify.event early events', () => {
  it('events this milestone sends early are left for their step', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const actor = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    const comment = await insertComment(db, { postId: post.id, authorId: actor.id });
    const repost = await insertRepost(db, { original: post.id, authorId: actor.id });
    const report = await insertReport(db, { reporterId: actor.id, targetId: post.id });
    const person = await insertPerson(db);
    const events: NotifyEvent[] = [
      { event: 'like', postId: post.id, actorId: actor.id },
      { event: 'comment_live', commentId: comment.id },
      { event: 'repost', repostId: repost.id },
      { event: 'follow', followerId: actor.id, targetType: 'user', targetId: author.id },
      { event: 'follow', followerId: actor.id, targetType: 'person', targetId: person.id },
      { event: 'post_live', postId: post.id },
      { event: 'report_decided', reportId: report.id },
    ];
    for (const event of events) {
      captureLogs().clear();
      await run(event);
      expect(await rows(), event.event).toEqual([]);
      expect(logLines('notify.event.unsupported'), event.event).toEqual([
        expect.objectContaining({
          level: 'warn',
          event: 'notify.event.unsupported',
          notifyEvent: event.event,
        }),
      ]);
      expect(logLines('notify.event.done'), event.event).toEqual([]);
    }
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await peekQueue('notify.email')).toEqual([]);
  });
});

describe('J-notify.event storage', () => {
  it('stored rows hold a type and ids only', async () => {
    const db = getTestDb();
    const { id: officeId, title, slug } = await office();
    const declarer = await insertUser(db, { handle: 'fixture_declarer' });
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'office', targetId: officeId });
    const election = await insertElection(db, { officeId });
    const runner = await insertUser(db);
    const running = await insertDeclaration(db, {
      userId: runner.id,
      officeId,
      electionId: election.id,
      ballotLine: 'party:fixture_green',
    });
    const declaration = await publicDeclaration({ userId: declarer.id, officeId });
    await run({ event: 'public_declaration', declarationId: declaration.id });
    await run({
      event: 'deadline_changed',
      declarationId: running.id,
      officeId,
      electionId: election.id,
      bundleId: null,
      changes: [
        { field: 'closes_time', old: '17:00', new: '16:00', formId: null },
        { field: 'signatures', old: 100, new: 150, formId: null },
      ],
    });
    const exported = await insertDataExport(db, { userId: follower.id, status: 'ready' });
    await run({
      event: 'account_notice',
      userId: follower.id,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: exported.id,
    });

    const found = await rows();
    expect(new Set(found.map((row) => row.type))).toEqual(
      new Set(['public_declaration', 'deadline_changed', 'account_notice']),
    );
    const strings: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') {
        strings.push(value);
      } else if (Array.isArray(value)) {
        value.forEach(walk);
      } else if (value !== null && typeof value === 'object') {
        Object.values(value).forEach(walk);
      }
    };
    found.forEach((row) => {
      walk(row.target);
    });
    expect(strings.length).toBeGreaterThan(0);
    for (const value of strings) {
      expect(
        UUID.test(value) || DATE.test(value) || TIME.test(value) || ENUM_WORD.test(value),
        value,
      ).toBe(true);
    }
    const text = JSON.stringify(found);
    for (const forbidden of [title, slug, 'fixture_declarer', 'fixture_green']) {
      expect(text).not.toContain(forbidden);
    }
  });
});

describe('admin alerts', () => {
  async function twoAdmins() {
    const db = getTestDb();
    const admins = [
      await insertUser(db, { role: 'admin' }),
      await insertUser(db, { role: 'admin' }),
    ];
    // Neither a user nor an inactive admin is a recipient.
    await insertUser(db);
    await insertUser(db, { role: 'admin', ...SUSPENDED });
    return admins;
  }

  it('a record report alert reaches every admin with its target and key', async () => {
    const admins = await twoAdmins();
    const reportId = newId();
    await run({
      event: 'admin_alert',
      kind: 'record_report_due',
      subjectType: 'record_report',
      subjectId: reportId,
    });
    const found = await rows();
    expect(found.map((row) => row.userId).sort()).toEqual(admins.map((admin) => admin.id).sort());
    for (const row of found) {
      expect(row).toMatchObject({
        type: 'admin_alert',
        actorId: null,
        groupKey: null,
        pinned: false,
        target: {
          type: 'queue',
          id: reportId,
          alert: 'record_report_due',
          subject_type: 'record_report',
        },
        dedupeKey: `admin_alert:record_report_due:${reportId}`,
      });
    }
    // A second run inserts nothing and sends nothing more.
    const emails = (await peekQueue('notify.email')).length;
    await run({
      event: 'admin_alert',
      kind: 'record_report_due',
      subjectType: 'record_report',
      subjectId: reportId,
    });
    expect(await rows()).toHaveLength(admins.length);
    expect(await peekQueue('notify.email')).toHaveLength(emails);
  });

  it('a record report alert is emailed with the admin link and never pushed', async () => {
    const admins = await twoAdmins();
    const reportId = newId();
    await run({
      event: 'admin_alert',
      kind: 'record_report_overdue',
      subjectType: 'record_report',
      subjectId: reportId,
    });
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await peekQueue('notify.email')).toHaveLength(admins.length);
    const mailer = new CaptureMailer();
    await runQueued({ queues: ['notify.email'], clock: new FakeClock(NOW), mailer });
    expect(mailer.sent).toHaveLength(admins.length);
    for (const email of mailer.sent) {
      expect(email.subject).toBe('A record report is past its decision deadline.');
      expect(email.text).toContain(`https://admin.example.test/admin/records/reports/${reportId}`);
      expect(email.text).not.toContain('/admin/queue');
      expect(email.headers).not.toHaveProperty('List-Unsubscribe');
    }
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('a moderation alert links to the admin queue', async () => {
    await twoAdmins();
    await run({
      event: 'admin_alert',
      kind: 'auto_hidden',
      subjectType: 'post',
      subjectId: newId(),
    });
    const mailer = new CaptureMailer();
    await runQueued({ queues: ['notify.email'], clock: new FakeClock(NOW), mailer });
    expect(mailer.sent).toHaveLength(2);
    for (const email of mailer.sent) {
      expect(email.text).toContain('https://admin.example.test/admin/queue');
    }
  });

  it("an overdue alert's key carries the UTC date", async () => {
    await twoAdmins();
    const reportId = newId();
    await run({
      event: 'admin_alert',
      kind: 'record_report_overdue',
      subjectType: 'record_report',
      subjectId: reportId,
    });
    for (const row of await rows()) {
      expect(row.dedupeKey).toBe(`admin_alert:record_report_overdue:${reportId}:${TODAY}`);
    }
  });

  it('the alert is written without a record_reports row', async () => {
    const admins = await twoAdmins();
    // A fresh id that no stored report holds: the branch reads no table of the feature.
    const reportId = newId();
    await run({
      event: 'admin_alert',
      kind: 'record_report_overdue',
      subjectType: 'record_report',
      subjectId: reportId,
    });
    expect(await rows()).toHaveLength(admins.length);
  });

  it("a removal reminder's window is read from the request", async () => {
    await twoAdmins();
    const requestId = newId();
    await getTestDb().execute(
      sql`insert into removal_requests (id, kind, requester_name, requester_contact, due_at)
          values (${requestId}::uuid, 'photo', 'Fixture requester', 'fixture@example.test',
                  ${new Date(Date.parse(NOW) + 90 * 60 * 1000).toISOString()}::timestamptz)`,
    );
    await run({
      event: 'admin_alert',
      kind: 'removal_due',
      subjectType: 'removal_request',
      subjectId: requestId,
    });
    for (const row of await rows()) {
      expect(row.dedupeKey).toBe(`admin_alert:removal_due:${requestId}:2h`);
    }
    // A request that is gone writes nothing.
    await run({
      event: 'admin_alert',
      kind: 'removal_due',
      subjectType: 'removal_request',
      subjectId: newId(),
    });
    expect(await rows()).toHaveLength(2);
  });
});
