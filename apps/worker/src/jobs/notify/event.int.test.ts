import {
  accountNoticeRow,
  adminAlertRow,
  claimDecisionRow,
  claimPromptRow,
  commentRow,
  deadlineChangedRow,
  declarations,
  followRow,
  governmentEndsRow,
  helpOfferRow,
  likeRow,
  likes,
  newFilingRow,
  newMoneyRow,
  newRegistrationRow,
  newVoteRow,
  notifications,
  publicDeclarationRow,
  replyRow,
  reportOutcomeRow,
  repostRow,
  roomSanctions,
  tagRow,
  targetSchemaFor,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  captureOsEvents,
  getTestDb,
  insertBlock,
  insertBookmark,
  insertCandidacy,
  insertClaim,
  insertComment,
  insertDataBundle,
  insertDataExport,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertHelpOffer,
  insertIssueFamily,
  insertJurisdiction,
  insertLegalHold,
  insertLike,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonMerge,
  insertPost,
  insertPostTag,
  insertPushToken,
  insertRecordBody,
  insertRecordHold,
  insertRemovalRequest,
  insertReport,
  insertRepost,
  insertRollCall,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
  itWithFeedOpen,
  setUserIssues,
  userOfEvent,
  withFeedOpen,
} from '@citizenrun/db/testing';
import type { DeclarationOverrides, OsEventCapture } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { DeadlineChange, JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';

// The live-event capture of the case that started one; stopped after each case.
let liveCapture: OsEventCapture | null = null;

afterEach(async () => {
  const capture = liveCapture;
  liveCapture = null;
  await capture?.stop();
});

/** Starts recording os_events from here on (E-13). */
async function captureLive(): Promise<OsEventCapture> {
  const capture = await captureOsEvents(getTestDb());
  liveCapture = capture;
  await capture.flush();
  capture.clear();
  return capture;
}

// J-notify.event and TEST-notify-rules' rows: the declaration half of `new filing or
// public declaration`, `deadline changed`, `decisions and notices`, and the social rows (like,
// comment, reply, follow, tag) under the block rule (CTL-49, CTL-50, INV-46).

const NOW = '2027-03-02T15:00:00.000Z';
const TODAY = '2027-03-02';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const ENUM_WORD = /^[a-z_]+$/;
const SUSPENDED = { status: 'suspended', suspendedAt: new Date('2027-02-01T00:00:00Z') };

type NotifyEvent = JobPayload<'notify.event'>;

/** The pages of followers the news of a candidacy goes to after its event. */
async function walkFollowers(at: string = NOW) {
  const pages = await runQueued({ queues: ['notify.walk'], clock: new FakeClock(at) });
  expect(pages.every((page) => page.outcome === 'completed')).toBe(true);
}

async function run(payload: NotifyEvent, at: string = NOW) {
  const result = await runJob(notifyEvent, payload, { clock: new FakeClock(at) });
  expect(result.outcome, String(result.error)).toBe('completed');
  await walkFollowers(at);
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

  it('a recipient whose switch is off gets neither the row nor the push', async () => {
    const { follower, otherDeclarer, declaration } = await scene();
    await getTestDb()
      .update(users)
      .set({ notificationSettings: { public_declaration: { push: false } } })
      .where(eq(users.id, follower.id));
    await run({ event: 'public_declaration', declarationId: declaration.id });
    expect((await rows()).map((row) => row.userId)).toEqual([otherDeclarer.id]);
    expect((await peekQueue('notify.push')).map((job) => job.singletonKey)).toEqual([
      `${otherDeclarer.id}:public_declaration`,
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

  it('a declaration for an office whose government has ended notifies nobody', async () => {
    const { officeId, declaration } = await scene();
    const endOn = (day: string) =>
      getTestDb().execute(
        sql`update jurisdictions set ended_on = ${day}::date
            where id = (select jurisdiction_id from offices where id = ${officeId}::uuid)`,
      );
    await endOn(TODAY);
    await run({ event: 'public_declaration', declarationId: declaration.id });
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await announcedAt(declaration.id)).toBeNull();
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'public_declaration', reason: 'contest_passed' }),
    ]);
    // The day before the last day it is still told.
    await endOn('2027-03-03');
    await run({ event: 'public_declaration', declarationId: declaration.id });
    expect(await rows()).toHaveLength(2);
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
    await db.execute(
      sql`insert into users (id) select gen_random_uuid() from generate_series(1, 2500)`,
    );
    await db.execute(
      sql`insert into follows (follower_id, target_type, target_id)
          select id, 'office', ${officeId}::uuid from users`,
    );
    const declaration = await publicDeclaration({ officeId });
    const live = await captureLive();
    // Counted and not queued: the case is about the rows and their batches.
    let pushes = 0;
    const result = await runJob(
      notifyEvent,
      { event: 'public_declaration', declarationId: declaration.id },
      {
        clock: new FakeClock(NOW),
        enqueue: () => {
          pushes += 1;
          return Promise.resolve(null);
        },
      },
    );
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(pushes).toBe(2500);
    const [count] = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from notifications`,
      'objects',
    );
    expect(count?.count).toBe(2500);
    // The 2,500-follower fan-out sends one notification event per recipient, none twice.
    await live.flush();
    expect(live.events).toHaveLength(2500);
    expect(live.events.every((item) => item.t === 'notification')).toBe(true);
    const recipients = new Set(live.events.map(userOfEvent));
    expect(recipients.size).toBe(2500);
    const followers = await db.execute<{ id: string }>(
      sql`select follower_id as id from follows where target_id = ${officeId}::uuid`,
      'objects',
    );
    expect([...recipients].sort()).toEqual(followers.map((row) => row.id).sort());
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

  it.each([
    ['a bundle', 'the government has ended', '2027-03-01', 'bundle'],
    ['an admin correction', 'the government has ended', '2027-03-01', null],
    ['a bundle', 'the election comes after the last day', '2027-04-01', 'bundle'],
  ])('a notice of %s is dropped once %s', async (_from, _name, lastDay, from) => {
    const db = getTestDb();
    const { officeId, election, declaration } = await scene();
    await db.execute(
      sql`update jurisdictions set ended_on = ${lastDay}::date
          where id = (select jurisdiction_id from offices where id = ${officeId}::uuid)`,
    );
    const bundle = from === null ? null : await insertDataBundle(db, { status: 'loaded' });
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election?.id ?? null,
      bundleId: bundle?.id ?? null,
      changes: CHANGES,
    });
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await peekQueue('notify.email')).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'deadline_changed', reason: 'contest_passed' }),
    ]);
  });

  it.each([
    ['no line', null, false],
    ['independent', 'independent', false],
    ['a party', 'party:green', true],
  ])(
    'an admin correction goes to the standing election of a run with %s that stores a later one',
    async (_name, ballotLine, primary) => {
      const db = getTestDb();
      const { officeId, declaration, user } = await scene();
      await db.update(declarations).set({ ballotLine }).where(eq(declarations.id, declaration.id));
      await db.execute(
        sql`update jurisdictions set ended_on = '2027-04-01'
            where id = (select jurisdiction_id from offices where id = ${officeId}::uuid)`,
      );
      const correction = {
        event: 'deadline_changed',
        declarationId: declaration.id,
        officeId,
        electionId: null,
        bundleId: null,
        changes: CHANGES,
      } as const;
      await run(correction);
      expect(await rows(user.id)).toEqual([]);
      const standing = await insertElection(db, {
        officeId,
        electionDate: '2027-03-30',
        filingDeadline: null,
        ...(primary ? { kind: 'primary', party: 'green' } : { kind: 'general' }),
      });
      await run(correction);
      expect((await rows(user.id))[0]?.target).toMatchObject({
        type: 'election',
        id: standing.id,
      });
    },
  );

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
    const post = await insertPost(getTestDb(), { status: 'held' });
    await run({
      event: 'admin_alert',
      kind: 'auto_hidden',
      subjectType: 'post',
      subjectId: post.id,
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

// The push and email jobs queued so far, by kind.
async function pushJobs() {
  return (await peekQueue('notify.push')).map((job) => ({
    data: job.data,
    singletonKey: job.singletonKey,
  }));
}

async function emailJobs() {
  return (await peekQueue('notify.email')).map((job) => job.data);
}

describe('J-notify.event like', () => {
  withFeedOpen();

  it("a like notifies the post's author once a day per actor", async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const actor = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    await insertLike(db, { userId: actor.id, postId: post.id });
    const event: NotifyEvent = { event: 'like', postId: post.id, actorId: actor.id };
    await run(event);
    await run(event);
    // An unlike and a new like the same UTC day.
    await db.delete(likes).where(and(eq(likes.userId, actor.id), eq(likes.postId, post.id)));
    await insertLike(db, { userId: actor.id, postId: post.id });
    await run(event);

    expect(await rows()).toEqual([
      stored(likeRow({ postId: post.id, actorId: actor.id, utcDate: TODAY }), author.id),
    ]);
    expect(await pushJobs()).toEqual([
      {
        data: { kind: 'group', userId: author.id, type: 'like', sessionIds: null },
        singletonKey: `${author.id}:like`,
      },
    ]);
    // A like is never emailed.
    expect(await emailJobs()).toEqual([]);
  });

  it("liking one's own post notifies nobody", async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    await insertLike(db, { userId: author.id, postId: post.id });
    await run({ event: 'like', postId: post.id, actorId: author.id });
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
  });

  it('a like that is gone notifies nobody', async () => {
    const db = getTestDb();
    const actor = await insertUser(db);
    const post = await insertPost(db);
    await run({ event: 'like', postId: post.id, actorId: actor.id });
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'like', reason: 'gone' }),
    ]);
  });
});

describe('J-notify.event repost', () => {
  withFeedOpen();

  /** A live original by its own author and a live repost of it by a new user. */
  async function reposted(authorOverrides: Parameters<typeof insertUser>[1] = {}) {
    const db = getTestDb();
    const author = await insertUser(db, authorOverrides);
    const actor = await insertUser(db);
    const original = await insertPost(db, { authorId: author.id });
    const repost = await insertRepost(db, { original, authorId: actor.id });
    return { author, actor, original, repost };
  }

  it("a repost writes one row for the original's author with 03c's keys", async () => {
    const { author, actor, original, repost } = await reposted();
    await run({ event: 'repost', repostId: repost.id });
    const found = await rows();
    expect(found).toEqual([
      {
        userId: author.id,
        type: 'repost',
        actorId: actor.id,
        target: { type: 'post', id: original.id, repost_id: repost.id },
        groupKey: `repost:${original.id}`,
        dedupeKey: `repost:${original.id}:${actor.id}:${TODAY}`,
        pinned: false,
      },
    ]);
    expect(found[0]).toEqual(
      stored(
        repostRow({
          originalId: original.id,
          repostId: repost.id,
          actorId: actor.id,
          utcDate: TODAY,
        }),
        author.id,
      ),
    );
    // The schema E-NOTIF-01 hydrates the row with reads it (D-432).
    expect(targetSchemaFor('repost').safeParse(found[0]?.target).success).toBe(true);
    // A repost is never emailed.
    expect(await emailJobs()).toEqual([]);
  });

  it('a second run inserts nothing', async () => {
    const { repost } = await reposted();
    await run({ event: 'repost', repostId: repost.id });
    await run({ event: 'repost', repostId: repost.id });
    expect(await rows()).toHaveLength(1);
    expect(await pushJobs()).toHaveLength(1);
  });

  it('a repost that is no longer live writes nothing', async () => {
    const db = getTestDb();
    const held = await reposted();
    await db.execute(sql`update posts set status = 'held' where id = ${held.repost.id}::uuid`);
    await run({ event: 'repost', repostId: held.repost.id });
    // Its original no longer live.
    const hidden = await reposted();
    await db.execute(sql`update posts set status = 'held' where id = ${hidden.original.id}::uuid`);
    await run({ event: 'repost', repostId: hidden.repost.id });
    // Gone altogether, and an office share, which has no original.
    await run({ event: 'repost', repostId: newId() });
    const office = await insertOffice(db);
    const share = await insertPost(db, { sharedOfficeId: office.id });
    await run({ event: 'repost', repostId: share.id });
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
    expect(logLines('notify.event.dropped').map((line) => line.reason)).toEqual([
      'not_live',
      'not_live',
      'gone',
      'gone',
    ]);
  });

  it('a blocked pair gets nothing', async () => {
    const db = getTestDb();
    const one = await reposted();
    await insertBlock(db, { blockerId: one.author.id, blockedId: one.actor.id });
    await run({ event: 'repost', repostId: one.repost.id });
    const other = await reposted();
    await insertBlock(db, { blockerId: other.actor.id, blockedId: other.author.id });
    await run({ event: 'repost', repostId: other.repost.id });
    // A suspended reposter tells nobody either.
    const third = await reposted();
    await db.execute(
      sql`update users set status = 'suspended', suspended_at = now(), suspended_reason = 'spam'
          where id = ${third.actor.id}::uuid`,
    );
    await run({ event: 'repost', repostId: third.repost.id });
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
  });

  it('two reposters on one day form one group', async () => {
    const db = getTestDb();
    const { author, original, repost } = await reposted();
    const second = await insertRepost(db, { original });
    await run({ event: 'repost', repostId: repost.id });
    await run({ event: 'repost', repostId: second.id });
    const found = await rows(author.id);
    expect(found).toHaveLength(2);
    expect(new Set(found.map((row) => row.groupKey))).toEqual(new Set([`repost:${original.id}`]));
    expect(new Set(found.map((row) => row.dedupeKey)).size).toBe(2);
  });

  it('the push is batched with key <user>:repost', async () => {
    const db = getTestDb();
    const { author, original, repost } = await reposted();
    const second = await insertRepost(db, { original });
    await run({ event: 'repost', repostId: repost.id });
    // One group push per user and type in a 900-second slot; a second row in the slot waits for
    // the next one under the same key (D-238).
    const expected = {
      data: { kind: 'group', userId: author.id, type: 'repost', sessionIds: null },
      singletonKey: `${author.id}:repost`,
    };
    expect(await pushJobs()).toEqual([expected]);
    await run({ event: 'repost', repostId: second.id });
    const jobs = await pushJobs();
    expect(jobs.length).toBeLessThanOrEqual(2);
    for (const job of jobs) {
      expect(job).toEqual(expected);
    }
  });

  it('the repost push setting off sends no push', async () => {
    const { author, repost } = await reposted({
      notificationSettings: { repost: { push: false, email: null } },
    });
    await run({ event: 'repost', repostId: repost.id });
    expect((await rows(author.id)).map((row) => row.type)).toEqual(['repost']);
    expect(await pushJobs()).toEqual([]);
  });
});

// TEST-notify-rules' repost half of `social actions` and the rules under the table for it: one
// grouped row per original and day, a batched push and no email.
describe('TEST-notify-rules reposts', () => {
  withFeedOpen();

  /** A's live post, and B, C and D, who may repost it. */
  async function original(authorOverrides: Parameters<typeof insertUser>[1] = {}) {
    const db = getTestDb();
    const a = await insertUser(db, { handle: 'fixture_rules_a', ...authorOverrides });
    const b = await insertUser(db, { handle: 'fixture_rules_b' });
    const c = await insertUser(db, { handle: 'fixture_rules_c' });
    const post = await insertPost(db, { authorId: a.id, caption: 'Fixture caption by A.' });
    return { a, b, c, post };
  }

  it('social actions', async () => {
    const db = getTestDb();
    const { a, b, c, post } = await original();
    const byB = await insertRepost(db, { original: post, authorId: b.id });
    await run({ event: 'repost', repostId: byB.id });
    expect(await rows(a.id)).toEqual([
      {
        userId: a.id,
        type: 'repost',
        actorId: b.id,
        target: { type: 'post', id: post.id, repost_id: byB.id },
        groupKey: `repost:${post.id}`,
        dedupeKey: `repost:${post.id}:${b.id}:${TODAY}`,
        pinned: false,
      },
    ]);
    // C's repost the same day joins the same group.
    const byC = await insertRepost(db, { original: post, authorId: c.id });
    await run({ event: 'repost', repostId: byC.id });
    const found = await rows(a.id);
    expect(found).toHaveLength(2);
    expect(found.map((row) => row.groupKey)).toEqual([`repost:${post.id}`, `repost:${post.id}`]);
    // The push is batched: one group job per user and type under `<A>:repost` (900 seconds).
    const pushes = await pushJobs();
    expect(pushes.length).toBeGreaterThanOrEqual(1);
    for (const job of pushes) {
      expect(job).toEqual({
        data: { kind: 'group', userId: a.id, type: 'repost', sessionIds: null },
        singletonKey: `${a.id}:repost`,
      });
    }
    // No email.
    expect(await emailJobs()).toEqual([]);
  });

  it('the repost push setting turns the push off', async () => {
    const db = getTestDb();
    const { a, b, post } = await original({
      notificationSettings: { repost: { push: false, email: null } },
    });
    const repost = await insertRepost(db, { original: post, authorId: b.id });
    await run({ event: 'repost', repostId: repost.id });
    // The row is written; no push is queued and no email.
    expect((await rows(a.id)).map((row) => row.type)).toEqual(['repost']);
    expect(await pushJobs()).toEqual([]);
    expect(await emailJobs()).toEqual([]);
  });

  it('a reposter the recipient blocked writes no row', async () => {
    const db = getTestDb();
    const { a, b, c, post } = await original();
    await insertBlock(db, { blockerId: a.id, blockedId: b.id });
    const blocked = await insertRepost(db, { original: post, authorId: b.id });
    await run({ event: 'repost', repostId: blocked.id });
    expect(await rows(a.id)).toEqual([]);
    expect(await pushJobs()).toEqual([]);
    // Positive control: C, whom A did not block, writes one.
    const byC = await insertRepost(db, { original: post, authorId: c.id });
    await run({ event: 'repost', repostId: byC.id });
    expect((await rows(a.id)).map((row) => row.actorId)).toEqual([c.id]);
  });

  it('a repost, an undo and a repost again on one day give one row', async () => {
    const db = getTestDb();
    const { a, b, post } = await original();
    const first = await insertRepost(db, { original: post, authorId: b.id });
    await run({ event: 'repost', repostId: first.id });
    // The undo removes the repost; the row it gave stays.
    await db.execute(sql`delete from posts where id = ${first.id}::uuid`);
    const again = await insertRepost(db, { original: post, authorId: b.id });
    expect(again.id).not.toBe(first.id);
    await run({ event: 'repost', repostId: again.id });
    const found = await rows(a.id);
    expect(found).toHaveLength(1);
    expect(found[0]?.dedupeKey).toBe(`repost:${post.id}:${b.id}:${TODAY}`);
  });

  it('the stored repost row holds the type and ids only', async () => {
    const db = getTestDb();
    const { a, b, post } = await original();
    const repost = await insertRepost(db, {
      original: post,
      authorId: b.id,
      caption: 'Fixture repost note.',
    });
    await run({ event: 'repost', repostId: repost.id });
    const found = await rows(a.id);
    expect(found.map((row) => row.type)).toEqual(['repost']);
    const [row] = found;
    expect(Object.keys(row?.target ?? {}).sort()).toEqual(['id', 'repost_id', 'type']);
    expect(row?.target).toEqual({ type: 'post', id: post.id, repost_id: repost.id });
    const text = JSON.stringify(found);
    for (const forbidden of [
      'fixture_rules_a',
      'fixture_rules_b',
      'Fixture caption',
      'Fixture repost note',
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });
});

describe('J-notify.event comment_live', () => {
  withFeedOpen();

  it("a top-level comment notifies the post's author with comment", async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const commenter = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    const comment = await insertComment(db, { postId: post.id, authorId: commenter.id });
    await run({ event: 'comment_live', commentId: comment.id });
    expect(await rows()).toEqual([
      stored(
        commentRow({
          commentId: comment.id,
          postId: post.id,
          actorId: commenter.id,
          utcDate: TODAY,
        }),
        author.id,
      ),
    ]);
    expect(await pushJobs()).toEqual([
      {
        data: { kind: 'group', userId: author.id, type: 'comment', sessionIds: null },
        singletonKey: `${author.id}:comment`,
      },
    ]);
    expect(await emailJobs()).toEqual([]);
  });

  it("a reply notifies the parent's author with reply and not the post's author", async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const parentAuthor = await insertUser(db);
    const replier = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    const parent = await insertComment(db, { postId: post.id, authorId: parentAuthor.id });
    const reply = await insertComment(db, {
      postId: post.id,
      authorId: replier.id,
      parentId: parent.id,
    });
    await run({ event: 'comment_live', commentId: reply.id });
    expect(await rows()).toEqual([
      stored(
        replyRow({
          replyId: reply.id,
          postId: post.id,
          parentId: parent.id,
          actorId: replier.id,
          utcDate: TODAY,
        }),
        parentAuthor.id,
      ),
    ]);
    expect(await rows(author.id)).toEqual([]);
  });

  it('a comment that is no longer live notifies nobody', async () => {
    const db = getTestDb();
    const post = await insertPost(db);
    for (const status of ['pending', 'held', 'removed'] as const) {
      captureLogs().clear();
      const comment = await insertComment(db, { postId: post.id, status });
      await run({ event: 'comment_live', commentId: comment.id });
      expect(logLines('notify.event.dropped'), status).toEqual([
        expect.objectContaining({ reason: 'not_live' }),
      ]);
    }
    await run({ event: 'comment_live', commentId: newId() });
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
  });
});

describe('J-notify.event follow', () => {
  it('a follow notifies the followed user', async () => {
    const db = getTestDb();
    const follower = await insertUser(db);
    const followed = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'user', targetId: followed.id });
    const event: NotifyEvent = {
      event: 'follow',
      followerId: follower.id,
      targetType: 'user',
      targetId: followed.id,
    };
    await run(event);
    await run(event);
    expect(await rows()).toEqual([
      stored(
        followRow({ recipientId: followed.id, actorId: follower.id, utcDate: TODAY }),
        followed.id,
      ),
    ]);
    expect(await pushJobs()).toEqual([
      {
        data: { kind: 'group', userId: followed.id, type: 'follow', sessionIds: null },
        singletonKey: `${followed.id}:follow`,
      },
    ]);
  });

  it('a follow that is gone notifies nobody', async () => {
    const db = getTestDb();
    const follower = await insertUser(db);
    const followed = await insertUser(db);
    await run({
      event: 'follow',
      followerId: follower.id,
      targetType: 'user',
      targetId: followed.id,
    });
    expect(await rows()).toEqual([]);
  });
});

describe('J-notify.event post_live', () => {
  withFeedOpen();

  it('a post that tags a user notifies them once', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const tagged = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: tagged.id });
    await run({ event: 'post_live', postId: post.id });
    await run({ event: 'post_live', postId: post.id });
    expect(await rows()).toEqual([
      stored(tagRow({ postId: post.id, authorId: author.id }), tagged.id),
    ]);
    expect(await pushJobs()).toEqual([
      {
        data: { kind: 'group', userId: tagged.id, type: 'tag', sessionIds: null },
        singletonKey: `${tagged.id}:tag`,
      },
    ]);
    expect(await emailJobs()).toEqual([]);
  });

  it("a post that tags a claimed person notifies that person's claimed_by user once", async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const owner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: owner.id });
    const post = await insertPost(db, { authorId: author.id });
    await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: person.id });
    await run({ event: 'post_live', postId: post.id });
    expect(await rows()).toEqual([
      stored(tagRow({ postId: post.id, authorId: author.id }), owner.id),
    ]);
  });

  it('a user reached as a tag and as a claimed owner gets one row', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const owner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: owner.id });
    const post = await insertPost(db, { authorId: author.id });
    await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: person.id });
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: owner.id });
    await run({ event: 'post_live', postId: post.id });
    expect(await rows()).toHaveLength(1);
    expect(await rows(owner.id)).toHaveLength(1);
  });

  it('tag_policy none gets nothing', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const closed = await insertUser(db, { tagPolicy: 'none' });
    const post = await insertPost(db, { authorId: author.id });
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: closed.id });
    await run({ event: 'post_live', postId: post.id });
    expect(await rows()).toEqual([]);
  });

  it('a held post notifies nobody', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const tagged = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id, status: 'held' });
    await insertPostTag(db, { postId: post.id, targetType: 'user', targetId: tagged.id });
    await run({ event: 'post_live', postId: post.id });
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'post_live', reason: 'not_live' }),
    ]);
  });
});

describe('J-notify.event and blocks', () => {
  it('no notification reaches a user about a blocked actor', async () => {
    const db = getTestDb();
    const [a, b, c] = [await insertUser(db), await insertUser(db), await insertUser(db)];
    await insertBlock(db, { blockerId: a.id, blockedId: b.id });
    const follow = async (followerId: string, targetId: string) => {
      await insertFollow(db, { followerId, targetType: 'user', targetId });
      await run({ event: 'follow', followerId, targetType: 'user', targetId });
    };
    await follow(b.id, a.id);
    await follow(a.id, b.id);
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
    // Somebody whom A did not block is told of.
    await follow(c.id, a.id);
    expect((await rows()).map(({ userId, actorId }) => [userId, actorId])).toEqual([[a.id, c.id]]);
  });

  itWithFeedOpen('nothing of a blocked actor in the feed reaches a user', async () => {
    const db = getTestDb();
    const a = await insertUser(db);
    const b = await insertUser(db);
    await insertBlock(db, { blockerId: a.id, blockedId: b.id });
    const post = await insertPost(db, { authorId: a.id });
    const own = await insertComment(db, { postId: post.id, authorId: a.id });
    await insertLike(db, { userId: b.id, postId: post.id });
    const comment = await insertComment(db, { postId: post.id, authorId: b.id });
    const reply = await insertComment(db, { postId: post.id, authorId: b.id, parentId: own.id });
    await insertFollow(db, { followerId: b.id, targetType: 'user', targetId: a.id });
    const tagging = await insertPost(db, { authorId: b.id });
    await insertPostTag(db, { postId: tagging.id, targetType: 'user', targetId: a.id });

    const events: NotifyEvent[] = [
      { event: 'like', postId: post.id, actorId: b.id },
      { event: 'comment_live', commentId: comment.id },
      { event: 'comment_live', commentId: reply.id },
      { event: 'follow', followerId: b.id, targetType: 'user', targetId: a.id },
      { event: 'post_live', postId: tagging.id },
    ];
    for (const event of events) {
      await run(event);
    }
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);

    // The other direction: A's like of B's post tells B nothing either.
    const theirs = await insertPost(db, { authorId: b.id });
    await insertLike(db, { userId: a.id, postId: theirs.id });
    await run({ event: 'like', postId: theirs.id, actorId: a.id });
    expect(await rows()).toEqual([]);
  });
});

describe('J-notify.event report_decided', () => {
  it('the reporter hears the outcome', async () => {
    const db = getTestDb();
    const reporter = await insertUser(db);
    const dismissed = await insertReport(db, { reporterId: reporter.id, status: 'dismissed' });
    await run({ event: 'report_decided', reportId: dismissed.id });
    expect(await rows()).toEqual([
      stored(reportOutcomeRow({ reportId: dismissed.id, outcome: 'dismissed' }), reporter.id),
    ]);
    expect(await pushJobs()).toEqual([
      {
        data: {
          kind: 'notification',
          notificationId: expect.any(String) as unknown,
          sessionIds: null,
        },
        singletonKey: null,
      },
    ]);
    expect(await emailJobs()).toEqual([]);

    const open = await insertReport(db, { reporterId: reporter.id });
    await run({ event: 'report_decided', reportId: open.id });
    const orphan = await insertReport(db, { reporterId: null, status: 'actioned' });
    await run({ event: 'report_decided', reportId: orphan.id });
    expect(await rows()).toHaveLength(1);
    expect(logLines('notify.event.dropped').map((line) => line['reason'])).toEqual([
      'undecided',
      'no_reporter',
    ]);
  });
});

describe('J-notify.event moderation notices', () => {
  const ACCOUNT_EMAIL_OFF = { account_notice: { push: true, email: false } };

  it('a suspension notice reaches the suspended user and is emailed', async () => {
    const db = getTestDb();
    const user = await insertUser(db, { ...SUSPENDED, suspendedReason: 'spam' });
    const event: NotifyEvent = {
      event: 'account_notice',
      userId: user.id,
      kind: 'suspended',
      subjectType: 'user',
      subjectId: user.id,
    };
    await run(event);
    const expected = accountNoticeRow({
      recipientId: user.id,
      kind: 'suspended',
      subjectType: 'user',
      subjectId: user.id,
      utcDate: TODAY,
    });
    expect(await rows()).toEqual([stored(expected, user.id)]);
    const [notification] = await getTestDb()
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, user.id));
    expect(await emailJobs()).toEqual([
      { template: 'account_notice', notificationId: notification?.id },
    ]);

    // With the email setting off: the row and no email job.
    const quiet = await insertUser(db, { ...SUSPENDED, notificationSettings: ACCOUNT_EMAIL_OFF });
    await run({ ...event, userId: quiet.id, subjectId: quiet.id });
    expect(await rows(quiet.id)).toHaveLength(1);
    expect(await emailJobs()).toHaveLength(1);

    // An active user is not told of a suspension.
    const active = await insertUser(db);
    await run({ ...event, userId: active.id, subjectId: active.id });
    expect(await rows(active.id)).toEqual([]);
  });

  it('a restored notice is emailed and the other kinds are not', () => otherKinds(false));

  itWithFeedOpen('the same with the notice of a post that failed, while the feed is open', () =>
    otherKinds(true),
  );

  async function otherKinds(withPosts: boolean): Promise<void> {
    const db = getTestDb();
    const user = await insertUser(db);
    const notice = (
      kind: 'restored' | 'content_removed' | 'post_failed' | 'profile_reset',
      subjectType: 'user' | 'post' | 'comment' | 'declaration',
      subjectId: string,
    ): NotifyEvent => ({ event: 'account_notice', userId: user.id, kind, subjectType, subjectId });

    await run(notice('restored', 'user', user.id));
    expect(await emailJobs()).toEqual([
      { template: 'account_notice', notificationId: expect.any(String) as unknown },
    ]);

    const removedPost = await insertPost(db, { authorId: user.id, status: 'removed' });
    const removedComment = await insertComment(db, { authorId: user.id, status: 'removed' });
    const { id: officeId } = await office();
    const hidden = await insertDeclaration(db, {
      userId: user.id,
      officeId,
      public: true,
      hiddenAt: new Date(NOW),
    });
    const failed = await insertPost(db, { authorId: user.id, status: 'failed' });
    const written: NotifyEvent[] = [
      notice('content_removed', 'post', removedPost.id),
      notice('content_removed', 'comment', removedComment.id),
      notice('content_removed', 'declaration', hidden.id),
      ...(withPosts ? [notice('post_failed', 'post', failed.id)] : []),
      notice('profile_reset', 'user', user.id),
    ];
    for (const event of written) {
      await run(event);
    }
    const told = withPosts ? 6 : 5;
    expect(await rows(user.id)).toHaveLength(told);
    expect(await emailJobs()).toHaveLength(1);
    // One push job per row: none of these types is batched.
    const pushes = await pushJobs();
    expect(pushes).toHaveLength(told);
    for (const job of pushes) {
      expect(job.singletonKey).toBeNull();
    }

    // Each is dropped when its subject no longer holds the state.
    captureLogs().clear();
    const livePost = await insertPost(db, { authorId: user.id });
    const liveComment = await insertComment(db, { authorId: user.id });
    const shown = await insertDeclaration(db, {
      userId: user.id,
      officeId: (await office()).id,
      public: true,
    });
    const otherAuthors = await insertPost(db, { status: 'removed' });
    const goneUser = newId();
    for (const event of [
      notice('content_removed', 'post', livePost.id),
      notice('content_removed', 'comment', liveComment.id),
      notice('content_removed', 'declaration', shown.id),
      notice('content_removed', 'post', otherAuthors.id),
      ...(withPosts ? [notice('post_failed', 'post', livePost.id)] : []),
      {
        event: 'account_notice',
        userId: goneUser,
        kind: 'profile_reset',
        subjectType: 'user',
        subjectId: goneUser,
      } satisfies NotifyEvent,
    ]) {
      await run(event);
    }
    expect(logLines('notify.event.dropped').map((line) => line['reason'])).toEqual([
      'not_removed',
      'not_removed',
      'not_removed',
      'not_removed',
      ...(withPosts ? ['not_failed'] : []),
      'gone',
    ]);
    expect(await rows(user.id)).toHaveLength(told);
  }
});

describe('J-notify.event sanctions in a room', () => {
  it('tells the person once a day and by push alone, while the sanction stands', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const room = await insertRoom(db, { members: [user.id] });
    const notice = (kind: 'chat_removed' | 'chat_read_only'): NotifyEvent => ({
      event: 'account_notice',
      userId: user.id,
      kind,
      subjectType: 'room',
      subjectId: room.id,
    });
    await run(notice('chat_read_only'));
    expect(await rows(user.id)).toHaveLength(0);

    await db.insert(roomSanctions).values({
      id: newId(),
      roomId: room.id,
      userId: user.id,
      kind: 'read_only',
      reason: 'harassment',
    });
    await run(notice('chat_read_only'));
    await run(notice('chat_read_only'));
    await run(notice('chat_removed'));
    const found = await rows(user.id);
    expect(found).toHaveLength(1);
    expect(found[0]?.target).toMatchObject({
      notice: 'chat_read_only',
      subject_type: 'room',
      subject_id: room.id,
    });
    expect(await emailJobs()).toHaveLength(0);
    expect(await pushJobs()).toHaveLength(1);
  });
});

describe('J-notify.event a message removed in a room', () => {
  it('tells its author each time, by push alone, and of the room only', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const other = await insertUser(db);
    const room = await insertRoom(db, { members: [user.id, other.id] });
    const said = (senderId: string, removedBy: 'author' | 'platform' | null, at: string) =>
      insertRoomMessageRow(db, {
        roomId: room.id,
        senderId,
        removedBy,
        deletedAt: removedBy === null ? null : new Date(at),
      });
    const notice: NotifyEvent = {
      event: 'account_notice',
      userId: user.id,
      kind: 'content_removed',
      subjectType: 'room',
      subjectId: room.id,
    };
    // One that stands, one its author took back, and one of somebody else.
    await said(user.id, null, NOW);
    await said(user.id, 'author', NOW);
    await said(other.id, 'platform', NOW);
    await run(notice);
    expect(await rows(user.id)).toHaveLength(0);

    await said(user.id, 'platform', '2026-11-20T10:00:00.000Z');
    await run(notice);
    await run(notice);
    const [first, ...more] = await rows(user.id);
    expect(more).toEqual([]);
    expect(first?.target).toEqual({
      type: 'user',
      id: user.id,
      notice: 'content_removed',
      subject_type: 'room',
      subject_id: room.id,
    });

    await said(user.id, 'platform', '2026-11-20T11:00:00.000Z');
    await run(notice);
    expect(await rows(user.id)).toHaveLength(2);
    expect(await pushJobs()).toHaveLength(2);
    expect(await emailJobs()).toHaveLength(0);
    expect(await rows(other.id)).toHaveLength(0);
  });
});

describe('J-notify.event a change of the ways to sign in', () => {
  it('is told every time, also twice a day, and by push', async () => {
    const user = await insertUser(getTestDb());
    const notice = (): NotifyEvent => ({
      event: 'account_notice',
      userId: user.id,
      kind: 'way_in_added',
      subjectType: 'user',
      subjectId: newId(),
    });
    const first = notice();
    await run(first);
    await run(first);
    await run(notice());
    expect(await rows(user.id)).toHaveLength(2);
    expect(await pushJobs()).toHaveLength(2);
    // The address is told by an email of its own.
    expect(await emailJobs()).toHaveLength(0);
  });
});

describe('J-notify.event admin alerts', () => {
  async function admins() {
    const db = getTestDb();
    const active = [
      await insertUser(db, { role: 'admin' }),
      await insertUser(db, { role: 'admin' }),
    ];
    await insertUser(db, { role: 'admin', ...SUSPENDED });
    await insertUser(db);
    return active;
  }

  it('an urgent report alerts every admin by email only', async () => {
    const active = await admins();
    const report = await insertReport(getTestDb(), { reason: 'child_safety' });
    await run({
      event: 'admin_alert',
      kind: 'child_safety_report',
      subjectType: 'report',
      subjectId: report.id,
    });
    const found = await rows();
    expect(found.map((row) => row.userId).sort()).toEqual(active.map((admin) => admin.id).sort());
    for (const row of found) {
      expect(row.dedupeKey).toBe(`admin_alert:child_safety_report:${report.id}`);
    }
    expect(await pushJobs()).toEqual([]);
    const emails = await emailJobs();
    expect(emails).toHaveLength(2);
    for (const email of emails) {
      expect(email).toEqual({
        template: 'admin_alert',
        notificationId: expect.any(String) as unknown,
      });
    }
  });

  it('an auto-hidden post alerts the admins with the post as subject', async () => {
    const active = await admins();
    const post = await insertPost(getTestDb(), { status: 'held' });
    await run({
      event: 'admin_alert',
      kind: 'auto_hidden',
      subjectType: 'post',
      subjectId: post.id,
    });
    const expected = adminAlertRow({
      kind: 'auto_hidden',
      subjectType: 'post',
      subjectId: post.id,
      utcDate: TODAY,
      window: null,
    });
    expect(await rows()).toEqual(
      active
        .map((admin) => stored(expected, admin.id))
        .sort((a, b) => (a.userId < b.userId ? -1 : 1)),
    );
    // A subject that is gone writes nothing.
    await run({
      event: 'admin_alert',
      kind: 'auto_hidden',
      subjectType: 'comment',
      subjectId: newId(),
    });
    expect(await rows()).toHaveLength(2);
  });

  it('removal_due takes its window from the due time', async () => {
    await admins();
    const due = Date.parse(NOW);
    const request = await insertRemovalRequest(getTestDb(), { dueAt: new Date(due) });
    const event: NotifyEvent = {
      event: 'admin_alert',
      kind: 'removal_due',
      subjectType: 'removal_request',
      subjectId: request.id,
    };
    const before = (minutes: number) => new Date(due - minutes * 60_000).toISOString();
    await run(event, before(11 * 60));
    await run(event, before(90));
    await run(event, before(80));
    const keys = (await rows()).map((row) => row.dedupeKey);
    expect(keys).toHaveLength(4);
    expect(keys.filter((key) => key === `admin_alert:removal_due:${request.id}:12h`)).toHaveLength(
      2,
    );
    expect(keys.filter((key) => key === `admin_alert:removal_due:${request.id}:2h`)).toHaveLength(
      2,
    );
  });

  it('the clocks alert only while their subject is open', async () => {
    await admins();
    const db = getTestDb();
    const decided = await insertRemovalRequest(db, { status: 'upheld' });
    await run({
      event: 'admin_alert',
      kind: 'removal_overdue',
      subjectType: 'removal_request',
      subjectId: decided.id,
    });
    const filed = await insertLegalHold(db, {
      reason: 'ncmec_report',
      reportedAt: new Date(NOW),
    });
    await run({
      event: 'admin_alert',
      kind: 'cybertip_task',
      subjectType: 'legal_hold',
      subjectId: filed.id,
    });
    expect(await rows()).toEqual([]);
    const open = await insertLegalHold(db, { reason: 'ncmec_report' });
    await run({
      event: 'admin_alert',
      kind: 'cybertip_task',
      subjectType: 'legal_hold',
      subjectId: open.id,
    });
    for (const row of await rows()) {
      expect(row.dedupeKey).toBe(`admin_alert:cybertip_task:${open.id}:${TODAY}`);
    }
    expect(await rows()).toHaveLength(2);
  });
});

describe('J-notify.event government_ends', () => {
  const LAST_DAY = '2027-12-31';
  const LAW = 'https://laws.example.test/order';

  /** Sets the last day of the office's government, with the page that states it. */
  async function endOn(officeId: string, day: string | null, sourceUrl: string | null = LAW) {
    await getTestDb().execute(
      sql`update jurisdictions set ended_on = ${day}::date,
                 field_meta = ${JSON.stringify(sourceUrl === null ? {} : { ended_on: { source_url: sourceUrl } })}::jsonb
          where id = (select jurisdiction_id from offices where id = ${officeId}::uuid)`,
    );
  }

  /** A run for an office whose government a loaded bundle just gave a last day. */
  async function endingRun(
    options: { settings?: Record<string, unknown>; electionDate?: string | null } = {},
  ) {
    const db = getTestDb();
    const { id: officeId } = await office();
    const { electionDate = null } = options;
    const election =
      electionDate === null ? null : await insertElection(db, { officeId, electionDate });
    const user = await insertUser(db, { notificationSettings: options.settings ?? {} });
    const declaration = await insertDeclaration(db, {
      userId: user.id,
      officeId,
      electionId: election?.id ?? null,
    });
    const bundle = await insertDataBundle(db, { status: 'loaded' });
    await endOn(officeId, LAST_DAY);
    const payload = {
      event: 'government_ends',
      declarationId: declaration.id,
      officeId,
      bundleId: bundle.id,
    } as const satisfies NotifyEvent;
    return { officeId, user, declaration, bundle, payload };
  }

  const dropped = () =>
    logLines('notify.event.dropped').map((line) => [line['notifyEvent'], line['reason']]);

  async function expectNothing(reason: string): Promise<void> {
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await peekQueue('notify.email')).toEqual([]);
    expect(dropped()).toEqual([['government_ends', reason]]);
  }

  it('writes one pinned row, a push and an email', async () => {
    const { officeId, user, declaration, bundle, payload } = await endingRun();
    await run(payload);
    const expected = governmentEndsRow({
      declarationId: declaration.id,
      officeId,
      bundleId: bundle.id,
    });
    expect(await rows()).toEqual([stored(expected, user.id)]);
    const [notificationId] = (
      await getTestDb().select({ id: notifications.id }).from(notifications)
    ).map((row) => row.id);
    const pushes = await peekQueue('notify.push');
    expect(pushes.map((job) => job.data)).toEqual([
      { kind: 'notification', notificationId, sessionIds: null },
    ]);
    expect(pushes[0]?.startAfter.getTime()).toBeLessThanOrEqual(Date.now() + 3000);
    expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual([
      { template: 'government_ends', notificationId },
    ]);
  });

  it('is told once per run, also when a later bundle moves the day', async () => {
    const { officeId, payload } = await endingRun();
    await run(payload);
    await run(payload);
    await endOn(officeId, '2028-06-30');
    const later = await insertDataBundle(getTestDb(), { status: 'loaded' });
    await run({ ...payload, bundleId: later.id });
    expect(await rows()).toHaveLength(1);
    expect(await peekQueue('notify.push')).toHaveLength(1);
    expect(await peekQueue('notify.email')).toHaveLength(1);
  });

  it('follows the switches of a changed deadline', async () => {
    const { payload } = await endingRun({
      settings: { deadline_changed: { push: false, email: false } },
    });
    await run(payload);
    expect(await rows()).toHaveLength(1);
    expect(await peekQueue('notify.push')).toEqual([]);
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('is told of a government that has ended already', async () => {
    const { officeId, payload } = await endingRun({ electionDate: '2027-11-02' });
    await endOn(officeId, '2027-02-28');
    await run(payload);
    expect(await rows()).toHaveLength(1);
  });

  it.each([
    ['whose day was taken back', null, LAW],
    ['whose day has no source', LAST_DAY, null],
    ['whose day has an empty source', LAST_DAY, ''],
  ])('is not told of a government %s', async (_name, day, sourceUrl) => {
    const { officeId, payload } = await endingRun();
    await endOn(officeId, day, sourceUrl);
    await run(payload);
    await expectNothing('undone');
  });

  it('is not told to a run that was withdrawn', async () => {
    const { declaration, payload } = await endingRun();
    await getTestDb()
      .update(declarations)
      .set({ endedAt: new Date('2027-03-01T00:00:00Z') })
      .where(eq(declarations.id, declaration.id));
    await run(payload);
    await expectNothing('ended');
  });

  it('is not told to a run that is past', async () => {
    const { payload } = await endingRun({ electionDate: '2027-03-01' });
    await run(payload);
    await expectNothing('contest_passed');
  });

  it('a later election that will not be held does not keep a past run going, one that will does', async () => {
    const db = getTestDb();
    const { officeId, payload } = await endingRun({ electionDate: '2027-03-01' });
    await insertElection(db, { officeId, electionDate: '2028-03-07' });
    await run(payload);
    await expectNothing('contest_passed');
    await insertElection(db, { officeId, electionDate: '2027-11-02' });
    await run(payload);
    expect(await rows()).toHaveLength(1);
  });

  it('on the day of the election the run is not past', async () => {
    const { payload } = await endingRun({ electionDate: TODAY });
    await run(payload);
    expect(await rows()).toHaveLength(1);
  });

  it('a run for another office, a gone run and a suspended runner get nothing', async () => {
    const { payload } = await endingRun();
    const other = await office();
    await run({ ...payload, officeId: other.id });
    await run({ ...payload, declarationId: newId() });
    const suspended = await endingRun();
    await getTestDb().execute(
      sql`update users set status = 'suspended', suspended_at = now()
          where id = ${suspended.user.id}::uuid`,
    );
    await run(suspended.payload);
    expect(await rows()).toEqual([]);
    expect(dropped().map(([, reason]) => reason)).toEqual([
      'office_mismatch',
      'gone',
      'recipient_inactive',
    ]);
  });

  it('a notice of a reverted bundle is dropped', async () => {
    const { bundle, payload } = await endingRun();
    await getTestDb().execute(
      sql`update data_bundles set status = 'reverted' where id = ${bundle.id}::uuid`,
    );
    await run(payload);
    await expectNothing('bundle_not_loaded');
  });
});

describe('J-notify.event deadline_changed from an admin', () => {
  it('a correction from an admin is pinned and emailed', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const election = await insertElection(db, { officeId });
    const runner = await insertUser(db);
    const declaration = await insertDeclaration(db, {
      userId: runner.id,
      officeId,
      electionId: election.id,
    });
    await run({
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: null,
      bundleId: null,
      changes: [{ field: 'fee_cents', old: 5000, new: 7500, formId: null }],
    });
    const found = await rows();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      userId: runner.id,
      type: 'deadline_changed',
      pinned: true,
      dedupeKey: `deadline_changed:${declaration.id}:${TODAY}`,
    });
    expect(await pushJobs()).toHaveLength(1);
    expect(await emailJobs()).toEqual([
      {
        template: 'deadline_changed',
        notificationId: expect.any(String) as unknown,
        fields: ['fee_cents'],
      },
    ]);
  });
});

describe('J-notify.event social storage', () => {
  itWithFeedOpen('stored rows hold a type and ids only', () =>
    idsOnly(['like', 'comment', 'reply', 'tag']),
  );

  it('stored rows hold a type and ids only with the feed closed', () => idsOnly([]));

  /** Runs every social event; `ofPosts` are the types told only with the feed open. */
  async function idsOnly(ofPosts: readonly string[]): Promise<void> {
    const db = getTestDb();
    const author = await insertUser(db, { handle: 'fixture_author' });
    const actor = await insertUser(db, { handle: 'fixture_actor' });
    const post = await insertPost(db, { authorId: author.id });
    await insertLike(db, { userId: actor.id, postId: post.id });
    const comment = await insertComment(db, { postId: post.id, authorId: actor.id });
    const reply = await insertComment(db, {
      postId: post.id,
      authorId: author.id,
      parentId: comment.id,
    });
    await insertFollow(db, { followerId: actor.id, targetType: 'user', targetId: author.id });
    const tagging = await insertPost(db, { authorId: actor.id });
    await insertPostTag(db, { postId: tagging.id, targetType: 'user', targetId: author.id });
    const report = await insertReport(db, { reporterId: author.id, status: 'actioned' });
    const admin = await insertUser(db, { role: 'admin' });
    const removed = await insertPost(db, { authorId: author.id, status: 'removed' });
    for (const event of [
      { event: 'like', postId: post.id, actorId: actor.id },
      { event: 'comment_live', commentId: comment.id },
      { event: 'comment_live', commentId: reply.id },
      { event: 'follow', followerId: actor.id, targetType: 'user', targetId: author.id },
      { event: 'post_live', postId: tagging.id },
      { event: 'report_decided', reportId: report.id },
      {
        event: 'account_notice',
        userId: author.id,
        kind: 'content_removed',
        subjectType: 'post',
        subjectId: removed.id,
      },
      { event: 'admin_alert', kind: 'threat_report', subjectType: 'report', subjectId: report.id },
    ] satisfies NotifyEvent[]) {
      await run(event);
    }
    const found = await rows();
    expect(new Set(found.map((row) => row.type))).toEqual(
      new Set([...ofPosts, 'follow', 'report_outcome', 'account_notice', 'admin_alert']),
    );
    expect(found.filter((row) => row.userId === admin.id)).toHaveLength(1);
    const strings: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') {
        strings.push(value);
      } else if (value !== null && typeof value === 'object') {
        Object.values(value).forEach(walk);
      }
    };
    found.forEach((row) => {
      walk(row.target);
    });
    for (const value of strings) {
      expect(UUID.test(value) || DATE.test(value) || ENUM_WORD.test(value), value).toBe(true);
    }
    const text = JSON.stringify(found);
    for (const forbidden of [
      'fixture_author',
      'fixture_actor',
      'Fixture caption',
      'Fixture comment',
    ]) {
      expect(text).not.toContain(forbidden);
    }
  }
});

describe('J-notify.event new_candidacy', () => {
  // pg-boss puts a next-slot job one second past the boundary; the database clock may lag a little.
  const FILING_SLOT_MS = 60_000;
  const SLOT_TOLERANCE = 3000;

  async function filed(status = 'filed', bundleId: string | null = null) {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db, {
      name: 'Fixture County',
      state: 'ZZ',
      timezone: 'America/New_York',
    });
    const officeRow = await insertOffice(db, { jurisdictionId: jurisdiction.id, state: 'ZZ' });
    const election = await insertElection(db, {
      officeId: officeRow.id,
      electionDate: '2027-11-02',
    });
    const person = await insertPerson(db, { name: 'Fixture Filer' });
    const candidacy = await insertCandidacy(db, {
      personId: person.id,
      electionId: election.id,
      status,
    });
    const event = {
      event: 'new_candidacy',
      candidacyId: candidacy.id,
      bundleId,
    } satisfies NotifyEvent;
    return {
      officeId: officeRow.id,
      electionId: election.id,
      personId: person.id,
      candidacyId: candidacy.id,
      event,
    };
  }

  async function follower(officeId: string, overrides: Record<string, unknown> = {}) {
    const db = getTestDb();
    const user = await insertUser(db, overrides);
    await insertFollow(db, { followerId: user.id, targetType: 'office', targetId: officeId });
    return user;
  }

  async function declarer(officeId: string, overrides: Record<string, unknown> = {}) {
    const db = getTestDb();
    const user = await insertUser(db, overrides);
    await insertDeclaration(db, { userId: user.id, officeId });
    return user;
  }

  function idsOf(subject: { officeId: string; personId: string; candidacyId: string }) {
    return {
      candidacyId: subject.candidacyId,
      officeId: subject.officeId,
      personId: subject.personId,
    };
  }

  it.each([
    ['2027-11-03T03:59:59Z', true],
    ['2027-11-03T04:00:00Z', false],
  ] as const)(
    'rechecks the local election date at delivery for both recipients at %s',
    async (at, current) => {
      const subject = await filed();
      const fan = await follower(subject.officeId);
      const runner = await declarer(subject.officeId);
      await run(subject.event, at);
      expect((await rows(fan.id)).map((r) => r.type)).toEqual(current ? ['new_filing'] : []);
      expect((await rows(runner.id)).map((r) => r.type)).toEqual(current ? ['claim_prompt'] : []);
      if (!current) {
        expect(dropReasons()).toEqual(['not_notifiable']);
        expect(await peekQueue('notify.push')).toEqual([]);
      }
    },
  );

  it('drops a queued filing when the contest has retired', async () => {
    const subject = await filed();
    await follower(subject.officeId);
    await getTestDb().execute(
      sql`update elections set retired_at = ${NOW}::timestamptz where id = ${subject.electionId}::uuid`,
    );
    await run(subject.event);
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['not_notifiable']);
  });

  it('new filing reaches followers and declarers', async () => {
    const subject = await filed();
    const fan = await follower(subject.officeId);
    // A declarer with a pending claim on the person is not asked again: new_filing.
    const claimed = await declarer(subject.officeId);
    await insertClaim(getTestDb(), {
      userId: claimed.id,
      personId: subject.personId,
      status: 'pending',
    });
    await run(subject.event);
    const expected = newFilingRow(idsOf(subject));
    expect(expected.target).toEqual({
      type: 'office',
      id: subject.officeId,
      candidacy_id: subject.candidacyId,
      person_id: subject.personId,
    });
    expect(expected.dedupeKey).toBe(`new_filing:${subject.candidacyId}`);
    expect(await rows()).toEqual(
      [fan.id, claimed.id].sort().map((userId) => stored(expected, userId)),
    );
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('a declarer with tools on and no claim gets claim_prompt only', async () => {
    const subject = await filed();
    const asked = await declarer(subject.officeId);
    // Following the office too does not add a new_filing row.
    await insertFollow(getTestDb(), {
      followerId: asked.id,
      targetType: 'office',
      targetId: subject.officeId,
    });
    await run(subject.event);
    const expected = claimPromptRow(idsOf(subject));
    expect(expected.target).toEqual({
      type: 'person',
      id: subject.personId,
      office_id: subject.officeId,
      candidacy_id: subject.candidacyId,
    });
    expect(await rows()).toEqual([stored(expected, asked.id)]);
  });

  it('a claim prompt is pinned and a new filing is not', async () => {
    const subject = await filed();
    const fan = await follower(subject.officeId);
    const asked = await declarer(subject.officeId);
    await run(subject.event);
    const [filing] = await rows(fan.id);
    const [prompt] = await rows(asked.id);
    expect(filing).toMatchObject({
      type: 'new_filing',
      pinned: false,
      actorId: null,
      groupKey: null,
    });
    expect(prompt).toMatchObject({
      type: 'claim_prompt',
      pinned: true,
      actorId: null,
      groupKey: null,
    });
  });

  it('candidate tools off in the state turn the prompt into a new filing', async () => {
    const subject = await filed();
    const asked = await declarer(subject.officeId);
    await getTestDb().execute(
      sql`update state_rules set candidate_tools = false where state = 'ZZ'`,
    );
    await run(subject.event);
    expect((await rows(asked.id)).map((row) => row.type)).toEqual(['new_filing']);
  });

  it('committee_registered, withdrawn, disqualified and a reported candidacy notify nobody', async () => {
    for (const status of ['committee_registered', 'withdrawn', 'disqualified']) {
      const subject = await filed(status);
      await follower(subject.officeId);
      await run(subject.event);
    }
    const reported = await filed();
    await follower(reported.officeId);
    await insertReport(getTestDb(), {
      targetType: 'candidacy',
      targetId: reported.candidacyId,
      status: 'open',
    });
    await run(reported.event);
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped').map((line) => line.reason)).toEqual([
      'not_notifiable',
      'not_notifiable',
      'not_notifiable',
      'reported',
    ]);
  });

  it("a reverted bundle's notice is dropped", async () => {
    const bundle = await insertDataBundle(getTestDb(), { status: 'reverted' });
    const subject = await filed('filed', bundle.id);
    await follower(subject.officeId);
    await run(subject.event);
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped').map((line) => line.reason)).toEqual([
      'bundle_not_loaded',
    ]);
  });

  it("a loaded bundle's notice is written", async () => {
    const bundle = await insertDataBundle(getTestDb(), { status: 'loaded' });
    const subject = await filed('filed', bundle.id);
    const fan = await follower(subject.officeId);
    await run(subject.event);
    expect((await rows()).map((row) => row.userId)).toEqual([fan.id]);
  });

  it('a second run inserts nothing and enqueues nothing', async () => {
    const subject = await filed();
    await follower(subject.officeId);
    await declarer(subject.officeId);
    await run(subject.event);
    const jobs = (await peekQueue('notify.push')).map((job) => job.id);
    await run(subject.event, '2027-03-02T16:00:00.000Z');
    expect(await rows()).toHaveLength(2);
    expect((await peekQueue('notify.push')).map((job) => job.id)).toEqual(jobs);
  });

  it('new_filing pushes are debounced 60 seconds per user', async () => {
    const first = await filed();
    const fan = await follower(first.officeId);
    await run(first.event);
    // A second candidacy on the same office within the slot waits for the next one.
    const second = await insertCandidacy(getTestDb(), {
      electionId: first.electionId,
      status: 'filed',
    });
    await run({ event: 'new_candidacy', candidacyId: second.id, bundleId: null });
    const jobs = (await peekQueue('notify.push')).filter(
      (job) => job.singletonKey === `${fan.id}:new_filing`,
    );
    expect(jobs.map((job) => job.data)).toEqual([
      { kind: 'group', userId: fan.id, type: 'new_filing', sessionIds: null },
      { kind: 'group', userId: fan.id, type: 'new_filing', sessionIds: null },
    ]);
    const [now, next] = jobs;
    expect(now?.startAfter.getTime()).toBeLessThanOrEqual(Date.now() + SLOT_TOLERANCE);
    expect((next?.startAfter.getTime() ?? 0) % FILING_SLOT_MS).toBeLessThan(SLOT_TOLERANCE);
    expect(next?.startAfter.getTime()).toBeLessThanOrEqual(
      Date.now() + FILING_SLOT_MS + SLOT_TOLERANCE,
    );
  });

  it('claim_prompt is pushed once per row', async () => {
    const subject = await filed();
    const asked = await declarer(subject.officeId);
    await run(subject.event);
    const [prompt] = await getTestDb()
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, asked.id));
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
      { kind: 'notification', notificationId: prompt?.id, sessionIds: null },
    ]);
  });

  it('a switch turned off sends neither the push nor the row', async () => {
    const subject = await filed();
    await follower(subject.officeId, {
      notificationSettings: { new_filing: { push: false, email: false } },
    });
    await run(subject.event);
    expect(await rows()).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('"Is this you?" stays in Activity with its push switched off', async () => {
    const subject = await filed();
    const runner = await declarer(subject.officeId, {
      notificationSettings: { new_filing: { push: false }, claim_prompt: { push: false } },
    });
    await run(subject.event);
    expect((await rows()).map((row) => [row.userId, row.type])).toEqual([
      [runner.id, 'claim_prompt'],
    ]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('a suspended recipient gets nothing', async () => {
    const subject = await filed();
    await follower(subject.officeId, SUSPENDED);
    await declarer(subject.officeId, SUSPENDED);
    await run(subject.event);
    expect(await rows()).toEqual([]);
  });
});

// The record and money alerts and registrations (D-945, D-948): their still-true rules, recipients,
// rows and pushes.

const ISSUE_A = 'rent-housing';
const ISSUE_B = 'utility-bills';
const ISSUE_C = 'data-centers-ai';
const ISSUE_D = 'climate';
// A night in Chicago before any row's id time, so the group read finds the rows (as push.int.test).
const PUSH_NIGHT = '2026-03-02T03:30:00.000Z';
const PUSH_DAY = '2026-03-02T18:00:00.000Z';
const FILING_WINDOW_MS = 60_000;
const ALERT_WINDOW_MS = 900_000;
const SLOT_SLACK_MS = 3000;

async function setFlag(
  key: 'records_on' | 'funding_on' | 'activity_reader_on',
  enabled: boolean,
): Promise<void> {
  await getTestDb().execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
}

function dropReasons(): unknown[] {
  return logLines('notify.event.dropped').map((line) => line.reason);
}

async function followerOf(officeId: string, overrides: Record<string, unknown> = {}) {
  const user = await insertUser(getTestDb(), overrides);
  await insertFollow(getTestDb(), {
    followerId: user.id,
    targetType: 'office',
    targetId: officeId,
  });
  return user;
}

type NewsType = 'new_registration' | 'new_vote' | 'new_money';

/**
 * One event of news about an office, told to followers with the switch on, off, and turned off
 * before the switch was there (`new_filing`): only the first gets a row and a push, and once that
 * switch is off too the waiting push is not sent.
 */
async function expectSwitchKept(
  type: NewsType,
  officeId: string,
  event: () => Promise<unknown>,
): Promise<void> {
  const db = getTestDb();
  const on = await followerOf(officeId);
  await insertPushToken(db, { userId: on.id, timezone: 'America/Chicago' });
  await followerOf(officeId, { notificationSettings: { [type]: { push: false } } });
  await followerOf(officeId, { notificationSettings: { new_filing: { push: false } } });
  // A choice made while the event waits is read when it runs.
  const waiting = await followerOf(officeId);
  await db
    .update(users)
    .set({ notificationSettings: { [type]: { push: false } } })
    .where(eq(users.id, waiting.id));
  await event();
  expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[on.id, type]]);
  expect((await pushJobs()).map((job) => job.singletonKey)).toEqual([`${on.id}:${type}`]);

  const payload = { kind: 'group', userId: on.id, type, sessionIds: null } as const;
  await db
    .update(users)
    .set({ notificationSettings: { [type]: { push: false } } })
    .where(eq(users.id, on.id));
  const off = new FakePush();
  await runJob(notifyPush, payload, { clock: new FakeClock(PUSH_DAY), push: off });
  expect(off.messages).toEqual([]);
  await db.update(users).set({ notificationSettings: {} }).where(eq(users.id, on.id));
  const sent = new FakePush();
  await runJob(notifyPush, payload, { clock: new FakeClock(PUSH_DAY), push: sent });
  expect(sent.messages).toHaveLength(1);
}

describe('J-notify.event new_registration', () => {
  async function registered(status = 'committee_registered', bundleId: string | null = null) {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db, {
      name: 'Fixture County',
      state: 'ZZ',
      timezone: 'America/New_York',
    });
    const officeRow = await insertOffice(db, { jurisdictionId: jurisdiction.id, state: 'ZZ' });
    const election = await insertElection(db, {
      officeId: officeRow.id,
      electionDate: '2027-11-02',
    });
    const person = await insertPerson(db, { name: 'Fixture Registrant' });
    const candidacy = await insertCandidacy(db, {
      personId: person.id,
      electionId: election.id,
      status,
    });
    const event = {
      event: 'new_registration',
      candidacyId: candidacy.id,
      bundleId,
    } satisfies NotifyEvent;
    return { officeId: officeRow.id, personId: person.id, candidacyId: candidacy.id, event };
  }

  it('nobody is told whose switch is off, in Activity or by push', async () => {
    const subject = await registered();
    await expectSwitchKept('new_registration', subject.officeId, () => run(subject.event));
  });

  it('drops a queued registration after the local election day', async () => {
    const subject = await registered();
    await followerOf(subject.officeId);
    await run(subject.event, '2027-11-03T04:00:00Z');
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['not_notifiable']);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it("reaches a follower and a declarer once each, and the candidate's own claimant once", async () => {
    const db = getTestDb();
    const subject = await registered();
    const fan = await followerOf(subject.officeId);
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId: subject.officeId });
    // A claimant of the person who declared on the office and follows it: one row, no prompt.
    const claimant = await followerOf(subject.officeId);
    await insertDeclaration(db, { userId: claimant.id, officeId: subject.officeId });
    await insertClaim(db, { userId: claimant.id, personId: subject.personId, status: 'pending' });
    await run(subject.event);
    const expected = newRegistrationRow({
      candidacyId: subject.candidacyId,
      officeId: subject.officeId,
      personId: subject.personId,
    });
    expect(expected.target).toEqual({
      type: 'candidacy',
      id: subject.candidacyId,
      office_id: subject.officeId,
      person_id: subject.personId,
    });
    expect(await rows()).toEqual(
      [fan.id, declarer.id, claimant.id].sort().map((userId) => stored(expected, userId)),
    );
    expect((await pushJobs()).map((job) => job.singletonKey).sort()).toEqual(
      [fan.id, declarer.id, claimant.id].map((id) => `${id}:new_registration`).sort(),
    );
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('pushes are debounced 60 seconds per user', async () => {
    const subject = await registered();
    const fan = await followerOf(subject.officeId);
    await run(subject.event);
    const jobs = await peekQueue('notify.push');
    expect(jobs.map((job) => job.data)).toEqual([
      { kind: 'group', userId: fan.id, type: 'new_registration', sessionIds: null },
    ]);
    expect(jobs[0]?.startAfter.getTime()).toBeLessThanOrEqual(
      Date.now() + FILING_WINDOW_MS + SLOT_SLACK_MS,
    );
  });

  it("a reverted bundle's notice is dropped", async () => {
    const bundle = await insertDataBundle(getTestDb(), { kind: 'filings', status: 'reverted' });
    const subject = await registered('committee_registered', bundle.id);
    await followerOf(subject.officeId);
    await run(subject.event);
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['bundle_not_loaded']);
  });

  it('a candidacy that filed before the job ran is dropped, as new_filing tells it', async () => {
    const subject = await registered('filed');
    await followerOf(subject.officeId);
    await run(subject.event);
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['not_notifiable']);
  });

  it('a withdrawn or a reported registration notifies nobody', async () => {
    const withdrawn = await registered('withdrawn');
    await followerOf(withdrawn.officeId);
    await run(withdrawn.event);
    const reported = await registered();
    await followerOf(reported.officeId);
    await insertReport(getTestDb(), {
      targetType: 'candidacy',
      targetId: reported.candidacyId,
      status: 'open',
    });
    await run(reported.event);
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['not_notifiable', 'reported']);
  });

  it('a second run writes nothing and enqueues nothing', async () => {
    const subject = await registered();
    await followerOf(subject.officeId);
    await run(subject.event);
    const jobs = (await peekQueue('notify.push')).map((job) => job.id);
    await run(subject.event, '2027-03-02T16:00:00.000Z');
    expect(await rows()).toHaveLength(1);
    expect((await peekQueue('notify.push')).map((job) => job.id)).toEqual(jobs);
  });

  it('a suspended follower gets nothing', async () => {
    const subject = await registered();
    await followerOf(subject.officeId, SUSPENDED);
    await run(subject.event);
    expect(await rows()).toEqual([]);
  });
});

/** A user who follows the person and no office. */
async function personFollower(
  personId: string,
  notificationSettings: Record<string, unknown> = {},
): Promise<string> {
  const db = getTestDb();
  const user = await insertUser(db, { notificationSettings });
  await insertFollow(db, { followerId: user.id, targetType: 'person', targetId: personId });
  return user.id;
}

type VoteWorld = {
  body: { id: string; sourceKey: string };
  officeId: string;
  holder: { id: string; sourceKey: string };
};

/** A House body at `listed`, a House office in ZZ and its holder, with `records_on` on. */
async function voteWorld(): Promise<VoteWorld> {
  const db = getTestDb();
  await setFlag('records_on', true);
  const body = await insertRecordBody(db, {
    congress: 'us-house',
    stage: 'listed',
    listedOn: '2026-01-05',
  });
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/New_York',
  });
  const officeRow = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    officeTypeId: 'us-house',
  });
  const holder = await insertPerson(db, { name: 'Fixture Holder' });
  await insertOfficeholder(db, { personId: holder.id, officeId: officeRow.id });
  return {
    body: { id: body.id, sourceKey: body.sourceKey },
    officeId: officeRow.id,
    holder: { id: holder.id, sourceKey: holder.sourceKey },
  };
}

/** A roll call of the body on a new measure, labelled on `issueId` when given, the holder voting. */
async function holderVote(w: VoteWorld, voteDate: string, issueId: string | null, option = 'yes') {
  const db = getTestDb();
  const measure = await insertMeasure(db, { bodyId: w.body.id });
  const measureRef = { id: measure.id, sourceKey: measure.sourceKey };
  const version = await insertMeasureVersion(db, { measure: measureRef });
  if (issueId !== null) {
    const family = await insertIssueFamily(db, { issueId });
    await insertMeasureLabel(db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
      family: { id: family.id, sourceKey: family.sourceKey, issueId },
    });
  }
  const rollCall = await insertRollCall(db, {
    body: w.body,
    measure: measureRef,
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate,
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: version.id },
    person: w.holder,
    option,
  });
  return { rollCall, measure };
}

async function recordsBundle(rollCallIds: readonly string[], status = 'loaded') {
  return insertDataBundle(getTestDb(), {
    kind: 'records',
    status,
    stats: { new_roll_calls: { 'us-house': [...rollCallIds] } },
  });
}

describe('J-notify.event new_votes', () => {
  it('with records_on off writes nothing', async () => {
    const w = await voteWorld();
    const { rollCall } = await holderVote(w, '2027-03-01', null);
    await followerOf(w.officeId);
    const bundle = await recordsBundle([rollCall.id]);
    await setFlag('records_on', false);
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['switch_off']);
  });

  it('nobody is told whose switch is off, in Activity or by push', async () => {
    const w = await voteWorld();
    const { rollCall } = await holderVote(w, '2027-03-01', null);
    const bundle = await recordsBundle([rollCall.id]);
    await expectSwitchKept('new_vote', w.officeId, () =>
      run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' }),
    );
  });

  it("a reverted bundle's votes are dropped", async () => {
    const w = await voteWorld();
    const { rollCall } = await holderVote(w, '2027-03-01', null);
    await followerOf(w.officeId);
    const bundle = await recordsBundle([rollCall.id], 'reverted');
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['bundle_not_loaded']);
  });

  it('a follower with no issues gets one row with the count, and a 15-minute push', async () => {
    const w = await voteWorld();
    const first = await holderVote(w, '2027-03-01', ISSUE_A);
    const newest = await holderVote(w, '2027-03-02', null);
    const fan = await followerOf(w.officeId);
    const bundle = await recordsBundle([first.rollCall.id, newest.rollCall.id]);
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    const expected = newVoteRow({
      officeId: w.officeId,
      personId: w.holder.id,
      bundleId: bundle.id,
      voteDate: '2027-03-02',
      rollCallCount: 2,
      issueIds: [],
      headlineRollCallId: newest.rollCall.id,
    });
    expect(await rows()).toEqual([stored(expected, fan.id)]);
    const jobs = await peekQueue('notify.push');
    expect(jobs.map((job) => [job.data, job.singletonKey])).toEqual([
      [{ kind: 'group', userId: fan.id, type: 'new_vote', sessionIds: null }, `${fan.id}:new_vote`],
    ]);
    expect(jobs[0]?.startAfter.getTime()).toBeLessThanOrEqual(
      Date.now() + ALERT_WINDOW_MS + SLOT_SLACK_MS,
    );
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('a follower whose issues match one labelled measure gets the row with that issue', async () => {
    const w = await voteWorld();
    const labelled = await holderVote(w, '2027-03-01', ISSUE_A);
    const unlabelled = await holderVote(w, '2027-03-02', null);
    const other = await holderVote(w, '2027-03-02', ISSUE_D);
    const fan = await followerOf(w.officeId);
    await setUserIssues(getTestDb(), fan.id, [{ issueId: ISSUE_B }, { issueId: ISSUE_A }]);
    const bundle = await recordsBundle([
      labelled.rollCall.id,
      unlabelled.rollCall.id,
      other.rollCall.id,
    ]);
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    const [row] = await rows(fan.id);
    expect(row?.target).toEqual({
      type: 'office',
      id: w.officeId,
      person_id: w.holder.id,
      vote_date: '2027-03-01',
      roll_call_count: 1,
      issue_ids: [ISSUE_A],
      headline_roll_call_id: labelled.rollCall.id,
    });
    expect(row?.groupKey).toBe(`new_vote:${w.officeId}:${w.holder.id}:2027-03-01`);
  });

  it("the headline is the newest vote on the follower's first issue in sort order", async () => {
    const w = await voteWorld();
    const onA = await holderVote(w, '2027-03-01', ISSUE_A);
    const onC = await holderVote(w, '2027-03-02', ISSUE_C);
    const fan = await followerOf(w.officeId);
    await setUserIssues(getTestDb(), fan.id, [{ issueId: ISSUE_C }, { issueId: ISSUE_A }]);
    const bundle = await recordsBundle([onA.rollCall.id, onC.rollCall.id]);
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    const [row] = await rows(fan.id);
    expect(row?.target).toMatchObject({
      roll_call_count: 2,
      vote_date: '2027-03-02',
      issue_ids: [ISSUE_A, ISSUE_C],
      headline_roll_call_id: onA.rollCall.id,
    });
  });

  it('a follower whose issues match none gets nothing; an unlabelled vote reaches only those with none', async () => {
    const w = await voteWorld();
    const labelled = await holderVote(w, '2027-03-01', ISSUE_A);
    const unlabelled = await holderVote(w, '2027-03-02', null);
    const picky = await followerOf(w.officeId);
    await setUserIssues(getTestDb(), picky.id, [{ issueId: ISSUE_D }]);
    const open = await followerOf(w.officeId);
    const bundle = await recordsBundle([labelled.rollCall.id, unlabelled.rollCall.id]);
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    expect(await rows(picky.id)).toEqual([]);
    expect((await rows(open.id)).map((row) => row.type)).toEqual(['new_vote']);
  });

  it('a held headline vote gives way to the next unheld one, and all held write nothing', async () => {
    const db = getTestDb();
    const w = await voteWorld();
    const older = await holderVote(w, '2027-03-01', null);
    const newer = await holderVote(w, '2027-03-02', null);
    const fan = await followerOf(w.officeId);
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetId: newer.rollCall.id,
      personId: w.holder.id,
      measureId: newer.measure.id,
      targetKey: `${newer.rollCall.sourceKey}|${w.holder.sourceKey}`,
    });
    const bundle = await recordsBundle([older.rollCall.id, newer.rollCall.id]);
    const payload = { event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' } as const;
    await run(payload);
    const [row] = await rows(fan.id);
    expect(row?.target).toMatchObject({
      roll_call_count: 1,
      vote_date: '2027-03-01',
      headline_roll_call_id: older.rollCall.id,
    });
    // The older measure's label held too: no vote is left, so no row.
    await db.execute(sql`delete from notifications`);
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetId: older.measure.id,
      measureId: older.measure.id,
      targetKey: older.measure.sourceKey,
    });
    await run(payload);
    expect(await rows()).toEqual([]);
  });

  it('a holder who did not vote in the roll calls is not told of', async () => {
    const w = await voteWorld();
    const { rollCall } = await holderVote(w, '2027-03-01', null);
    // Another office's follower, whose holder cast no vote in the bundle.
    const quiet = await voteWorldOffice();
    await followerOf(quiet);
    await followerOf(w.officeId);
    const bundle = await recordsBundle([rollCall.id]);
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    const written = await rows();
    expect(written).toHaveLength(1);
    expect(written[0]?.target).toMatchObject({ id: w.officeId });
  });

  it('a second run writes nothing and enqueues nothing', async () => {
    const w = await voteWorld();
    const { rollCall } = await holderVote(w, '2027-03-01', null);
    await followerOf(w.officeId);
    const bundle = await recordsBundle([rollCall.id]);
    const payload = { event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' } as const;
    await run(payload);
    const jobs = (await peekQueue('notify.push')).map((job) => job.id);
    await run(payload, '2027-03-02T16:00:00.000Z');
    expect(await rows()).toHaveLength(1);
    expect((await peekQueue('notify.push')).map((job) => job.id)).toEqual(jobs);
  });

  it("who follows the person alone gets that person's votes, and with the office the office's row", async () => {
    const db = getTestDb();
    const w = await voteWorld();
    const colleague = await insertPerson(db, { name: 'Fixture Colleague' });
    await insertOfficeholder(db, { personId: colleague.id, officeId: w.officeId });
    const first = await holderVote(w, '2027-03-01', ISSUE_A);
    const newest = await holderVote(
      { ...w, holder: { id: colleague.id, sourceKey: colleague.sourceKey } },
      '2027-03-02',
      null,
    );
    // A follow made before the record was joined to the one that remains.
    const joined = await insertPerson(db, { name: 'Fixture Holder', mergedInto: w.holder.id });
    await insertPersonMerge(db, { fromPersonId: joined.id, toPersonId: w.holder.id });
    const alone = await personFollower(w.holder.id);
    const early = await personFollower(joined.id);
    const both = await personFollower(w.holder.id);
    await insertFollow(db, { followerId: both, targetType: 'office', targetId: w.officeId });
    const muted = await personFollower(w.holder.id, { new_vote: { push: false } });
    const picky = await personFollower(w.holder.id);
    await setUserIssues(db, picky, [{ issueId: ISSUE_D }]);
    const bundle = await recordsBundle([first.rollCall.id, newest.rollCall.id]);
    const payload = { event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' } as const;

    // Today's audience while the switch is closed.
    await run(payload);
    expect((await rows()).map((row) => row.userId)).toEqual([both]);
    await setFlag('activity_reader_on', true);
    await run(payload);
    await run(payload);
    const told = await rows();
    expect(told.map((row) => row.userId).sort()).toEqual([alone, early, both].sort());
    expect(await rows(muted)).toEqual([]);
    const own = {
      type: 'office',
      id: w.officeId,
      person_id: w.holder.id,
      vote_date: '2027-03-01',
      roll_call_count: 1,
      issue_ids: [],
      headline_roll_call_id: first.rollCall.id,
    };
    expect((await rows(alone))[0]?.target).toEqual(own);
    expect((await rows(early))[0]?.target).toEqual(own);
    expect((await rows(both))[0]?.target).toMatchObject({ person_id: colleague.id });
    // No row says by which follow it came.
    const follower = await followerOf(w.officeId);
    const single = await recordsBundle([first.rollCall.id]);
    await run({ ...payload, bundleId: single.id });
    const ofSingle = async (userId: string) =>
      (await rows(userId))
        .filter((row) => row.dedupeKey?.includes(single.id))
        .map(({ target, groupKey, dedupeKey }) => [target, groupKey, dedupeKey]);
    expect(await ofSingle(alone)).toHaveLength(1);
    expect(await ofSingle(alone)).toEqual(await ofSingle(follower.id));
    expect(await ofSingle(both)).toEqual(await ofSingle(follower.id));
  });

  it('the push carries the vote and waits out quiet hours (the existing helper)', async () => {
    const w = await voteWorld();
    const { rollCall, measure } = await holderVote(w, '2027-03-01', null, 'not_voting');
    const fan = await followerOf(w.officeId);
    await insertPushToken(getTestDb(), { userId: fan.id, timezone: 'America/Chicago' });
    const bundle = await recordsBundle([rollCall.id]);
    await run({ event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' });
    const payload = { kind: 'group', userId: fan.id, type: 'new_vote', sessionIds: null } as const;
    await getTestDb().execute(sql`delete from pgboss.job where name = 'notify.push'`);

    const night = new FakePush();
    const deferred = await runJob(notifyPush, payload, {
      clock: new FakeClock(PUSH_NIGHT),
      push: night,
    });
    expect(deferred.outcome, String(deferred.error)).toBe('completed');
    expect(night.messages).toEqual([]);
    const waiting = await peekQueue('notify.push');
    expect(waiting.map((job) => job.data)).toEqual([payload]);
    expect(waiting[0]?.startAfter.toISOString()).toBe('2026-03-02T14:00:00.000Z');

    const day = new FakePush();
    const sent = await runJob(notifyPush, payload, { clock: new FakeClock(PUSH_DAY), push: day });
    expect(sent.outcome, String(sent.error)).toBe('completed');
    const [message] = day.messages;
    expect(message?.body).toContain('Fixture Holder');
    expect(message?.body).toContain('did not vote on');
    expect(message?.body).toContain(measure.identifier);
    expect(message?.body).toContain(measure.title);
    expect(message?.data).toMatchObject({ t: 'new_vote' });
    expect(message?.channelId).toBe('civic');
  });
});

/** Another House office in ZZ, with a holder who voted in nothing. */
async function voteWorldOffice(): Promise<string> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
  const officeRow = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    officeTypeId: 'us-house',
  });
  await insertOfficeholder(db, { officeId: officeRow.id });
  return officeRow.id;
}

type MoneyWorld = {
  holderOffice: string;
  raceOffice: string;
  holder: string;
  challenger: string;
};

const MONEY_CYCLE = 2026;

/**
 * Funding on, the federal scope loaded, a holder of one office and a filed candidate for another's
 * next election, each with a covered 2026 total.
 */
async function moneyWorld(): Promise<MoneyWorld> {
  const db = getTestDb();
  await setFlag('funding_on', true);
  await insertMoneyScope(db);
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
  const holderOffice = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const raceOffice = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const holder = await insertPerson(db, { name: 'Fixture Moneyholder' });
  const challenger = await insertPerson(db, { name: 'Fixture Challenger' });
  await insertOfficeholder(db, { personId: holder.id, officeId: holderOffice.id });
  const election = await insertElection(db, { officeId: raceOffice.id });
  await db.execute(
    sql`update offices set next_election_id = ${election.id}::uuid where id = ${raceOffice.id}::uuid`,
  );
  await insertCandidacy(db, { personId: challenger.id, electionId: election.id, status: 'filed' });
  for (const person of [holder, challenger]) {
    await insertMoneyPersonCycle(db, {
      person: { id: person.id, sourceKey: person.sourceKey },
      cycle: MONEY_CYCLE,
      coverage: 'covered',
      totalReceiptsCents: 12_345_678,
      through: '2026-09-30',
    });
  }
  return {
    holderOffice: holderOffice.id,
    raceOffice: raceOffice.id,
    holder: holder.id,
    challenger: challenger.id,
  };
}

async function moneyBundle(personIds: readonly string[], status = 'loaded') {
  return insertDataBundle(getTestDb(), {
    kind: 'money',
    status,
    stats: { new_money_people: { federal: [...personIds] } },
  });
}

describe('J-notify.event new_money', () => {
  it('with funding_on off writes nothing', async () => {
    const w = await moneyWorld();
    await followerOf(w.holderOffice);
    const bundle = await moneyBundle([w.holder]);
    await setFlag('funding_on', false);
    await run({ event: 'new_money', bundleId: bundle.id, scope: 'federal' });
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['switch_off']);
  });

  it('nobody is told whose switch is off, in Activity or by push', async () => {
    const w = await moneyWorld();
    const bundle = await moneyBundle([w.holder]);
    await expectSwitchKept('new_money', w.holderOffice, () =>
      run({ event: 'new_money', bundleId: bundle.id, scope: 'federal' }),
    );
  });

  it("a reverted bundle's money is dropped", async () => {
    const w = await moneyWorld();
    await followerOf(w.holderOffice);
    const bundle = await moneyBundle([w.holder], 'reverted');
    await run({ event: 'new_money', bundleId: bundle.id, scope: 'federal' });
    expect(await rows()).toEqual([]);
    expect(dropReasons()).toEqual(['bundle_not_loaded']);
  });

  it("the holder's and the filed challenger's followers each get one row by the same rule", async () => {
    const w = await moneyWorld();
    const holderFan = await followerOf(w.holderOffice);
    const raceFan = await followerOf(w.raceOffice);
    const bundle = await moneyBundle([w.holder, w.challenger]);
    await run({ event: 'new_money', bundleId: bundle.id, scope: 'federal' });
    const forHolder = newMoneyRow({
      officeId: w.holderOffice,
      personId: w.holder,
      bundleId: bundle.id,
      scope: 'federal',
      cycle: MONEY_CYCLE,
    });
    const forRace = newMoneyRow({
      officeId: w.raceOffice,
      personId: w.challenger,
      bundleId: bundle.id,
      scope: 'federal',
      cycle: MONEY_CYCLE,
    });
    expect(await rows(holderFan.id)).toEqual([stored(forHolder, holderFan.id)]);
    expect(await rows(raceFan.id)).toEqual([stored(forRace, raceFan.id)]);
    expect((await pushJobs()).map((job) => job.singletonKey).sort()).toEqual(
      [`${holderFan.id}:new_money`, `${raceFan.id}:new_money`].sort(),
    );
  });

  it('who follows the person alone gets one row, whatever offices they hold or run for', async () => {
    const db = getTestDb();
    const w = await moneyWorld();
    await insertOfficeholder(db, { personId: w.holder, officeId: w.raceOffice });
    const alone = await personFollower(w.holder);
    const both = await personFollower(w.holder);
    await insertFollow(db, { followerId: both, targetType: 'office', targetId: w.raceOffice });
    const bundle = await moneyBundle([w.holder]);
    const payload = { event: 'new_money', bundleId: bundle.id, scope: 'federal' } as const;
    await run(payload);
    expect((await rows()).map((row) => row.userId)).toEqual([both]);
    await setFlag('activity_reader_on', true);
    await run(payload);
    await run(payload);
    expect((await rows()).map((row) => row.userId).sort()).toEqual([alone, both].sort());
    expect((await rows(alone))[0]?.target).toMatchObject({ person_id: w.holder });
    expect((await rows(both))[0]?.target).toMatchObject({ id: w.raceOffice });
  });

  it('a held cycle row sends nothing', async () => {
    const w = await moneyWorld();
    await followerOf(w.holderOffice);
    await insertRecordHold(getTestDb(), {
      targetType: 'finance_link',
      personId: w.holder,
      targetKey: `fixture-finance-link-${w.holder}`,
    });
    const bundle = await moneyBundle([w.holder]);
    await run({ event: 'new_money', bundleId: bundle.id, scope: 'federal' });
    expect(await rows()).toEqual([]);
  });

  it('a second run writes nothing', async () => {
    const w = await moneyWorld();
    await followerOf(w.holderOffice);
    const bundle = await moneyBundle([w.holder]);
    const payload = { event: 'new_money', bundleId: bundle.id, scope: 'federal' } as const;
    await run(payload);
    const jobs = (await peekQueue('notify.push')).map((job) => job.id);
    await run(payload, '2027-03-02T16:00:00.000Z');
    expect(await rows()).toHaveLength(1);
    expect((await peekQueue('notify.push')).map((job) => job.id)).toEqual(jobs);
  });

  it('the push carries the total in whole dollars and its date', async () => {
    const w = await moneyWorld();
    const fan = await followerOf(w.holderOffice);
    await insertPushToken(getTestDb(), { userId: fan.id, timezone: 'America/Chicago' });
    const bundle = await moneyBundle([w.holder]);
    await run({ event: 'new_money', bundleId: bundle.id, scope: 'federal' });
    const push = new FakePush();
    const sent = await runJob(
      notifyPush,
      { kind: 'group', userId: fan.id, type: 'new_money', sessionIds: null },
      { clock: new FakeClock(PUSH_DAY), push },
    );
    expect(sent.outcome, String(sent.error)).toBe('completed');
    expect(push.messages.map((message) => message.body)).toEqual([
      expect.stringContaining('has raised $123,457 in 2025-26, as of Sep 30, 2026.'),
    ]);
  });
});

// E-13: each recipient of an inserted row hears `notification` once, in the batch's transaction.
describe('J-notify.event while the bundle of a notice has not settled', () => {
  type BundleEvent = Extract<NotifyEvent, { bundleId: string | null }>;
  type Scene = { payload: BundleEvent; userId: string };
  type RowType =
    | 'deadline_changed'
    | 'government_ends'
    | 'new_filing'
    | 'new_registration'
    | 'new_vote'
    | 'new_money';

  const NOW_MS = Date.parse(NOW);
  const DAY_MS = 24 * 60 * 60 * 1000;
  const LIMIT_MS = 7 * DAY_MS;
  const QUARTER_HOUR_LATER = '2027-03-02T15:15:00.000Z';

  const at = (ms: number): string => new Date(ms).toISOString();

  async function candidacyScene(event: 'new_candidacy' | 'new_registration', bundleId: string) {
    const db = getTestDb();
    const { id: officeId } = await office();
    const election = await insertElection(db, { officeId, electionDate: '2027-11-02' });
    const person = await insertPerson(db, { name: 'Fixture Filer' });
    const candidacy = await insertCandidacy(db, {
      personId: person.id,
      electionId: election.id,
      status: event === 'new_candidacy' ? 'filed' : 'committee_registered',
    });
    const fan = await followerOf(officeId);
    return { payload: { event, candidacyId: candidacy.id, bundleId }, userId: fan.id };
  }

  async function deadlineScene(bundleId: string): Promise<Scene> {
    const { id: officeId } = await office();
    const user = await insertUser(getTestDb());
    const declaration = await insertDeclaration(getTestDb(), { userId: user.id, officeId });
    const payload = {
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: null,
      bundleId,
      changes: [{ field: 'closes_on', old: '2027-03-05', new: '2027-03-12', formId: null }],
    } satisfies NotifyEvent;
    return { payload, userId: user.id };
  }

  async function endsScene(bundleId: string): Promise<Scene> {
    const { id: officeId } = await office();
    await getTestDb().execute(
      sql`update jurisdictions set ended_on = '2027-12-31',
                 field_meta = '{"ended_on": {"source_url": "https://laws.example.test/order"}}'::jsonb
          where id = (select jurisdiction_id from offices where id = ${officeId}::uuid)`,
    );
    const user = await insertUser(getTestDb());
    const declaration = await insertDeclaration(getTestDb(), { userId: user.id, officeId });
    return {
      payload: { event: 'government_ends', declarationId: declaration.id, officeId, bundleId },
      userId: user.id,
    };
  }

  async function votesScene(bundleId: string): Promise<Scene> {
    const w = await voteWorld();
    const { rollCall } = await holderVote(w, '2027-03-01', null);
    const fan = await followerOf(w.officeId);
    await setStats(bundleId, { new_roll_calls: { 'us-house': [rollCall.id] } });
    return { payload: { event: 'new_votes', bundleId, bodyKey: 'us-house' }, userId: fan.id };
  }

  async function moneyScene(bundleId: string): Promise<Scene> {
    const w = await moneyWorld();
    const fan = await followerOf(w.holderOffice);
    await setStats(bundleId, { new_money_people: { federal: [w.holder] } });
    return { payload: { event: 'new_money', bundleId, scope: 'federal' }, userId: fan.id };
  }

  async function setStats(bundleId: string, stats: Record<string, unknown>): Promise<void> {
    await getTestDb().execute(
      sql`update data_bundles set stats = ${JSON.stringify(stats)}::jsonb where id = ${bundleId}::uuid`,
    );
  }

  async function settle(bundleId: string, status: string): Promise<void> {
    await getTestDb().execute(
      sql`update data_bundles set status = ${status} where id = ${bundleId}::uuid`,
    );
  }

  async function loading(kind: string, createdAt = '2027-03-02T14:30:00.000Z') {
    return insertDataBundle(getTestDb(), {
      kind,
      status: 'loading',
      createdAt: new Date(createdAt),
    });
  }

  const OLDER = '20270301T060000Z';

  /** Gives the bundle a version, and says whether its rows were written, an hour before NOW. */
  async function versioned(bundleId: string, time: string, written: boolean): Promise<void> {
    await getTestDb().execute(
      sql`update data_bundles set version = ${time} || '-' || kind,
                 loaded_at = case when ${written} then ${at(NOW_MS - 3_600_000)}::timestamptz end
          where id = ${bundleId}::uuid`,
    );
  }

  /** A loaded bundle of the kind, newer than OLDER unless `time` says otherwise. */
  async function replacedBy(kind: string, time = '20270302T060000Z'): Promise<string> {
    const { id } = await insertDataBundle(getTestDb(), {
      kind,
      version: `${time}-${kind}`,
      status: 'loaded',
      loadedAt: new Date(NOW),
    });
    return id;
  }

  /** Takes the waiting copy off the queue, as the worker does when its time comes. */
  async function takeQueued(): Promise<BundleEvent> {
    const queued = await peekQueue('notify.event');
    expect(queued).toHaveLength(1);
    await getTestDb().execute(sql`delete from pgboss.job where name = 'notify.event'`);
    return queued[0]?.data as BundleEvent;
  }

  // Every event a bundle raises, with each kind of bundle that raises it and the row it writes.
  const CASES: readonly [
    BundleEvent['event'],
    string,
    RowType,
    (bundleId: string) => Promise<Scene>,
  ][] = [
    ['deadline_changed', 'full', 'deadline_changed', deadlineScene],
    ['government_ends', 'full', 'government_ends', endsScene],
    ['new_candidacy', 'full', 'new_filing', (id) => candidacyScene('new_candidacy', id)],
    ['new_candidacy', 'filings', 'new_filing', (id) => candidacyScene('new_candidacy', id)],
    [
      'new_registration',
      'full',
      'new_registration',
      (id) => candidacyScene('new_registration', id),
    ],
    [
      'new_registration',
      'filings',
      'new_registration',
      (id) => candidacyScene('new_registration', id),
    ],
    ['new_votes', 'records', 'new_vote', votesScene],
    ['new_money', 'money', 'new_money', moneyScene],
  ];

  describe.each(CASES)('%s of a %s bundle', (event, kind, rowType, sceneOf) => {
    it('is sent again to start 15 minutes later, once per window, from a payload with no first wait', async () => {
      const bundle = await loading(kind);
      const { payload } = await sceneOf(bundle.id);
      await run(payload);
      expect(await rows()).toEqual([]);
      const queued = await peekQueue('notify.event');
      expect(queued.map((job) => job.data)).toEqual([{ ...payload, waitingSinceMs: NOW_MS }]);
      const delay = (queued[0]?.startAfter.getTime() ?? 0) - Date.now();
      expect(delay).toBeGreaterThan(890_000);
      expect(delay).toBeLessThanOrEqual(901_000);
      expect(logLines('notify.event.waiting')).toEqual([
        expect.objectContaining({ notifyEvent: event }),
      ]);
      expect(dropReasons()).toEqual([]);

      // The same job again, as pg-boss retries one whose completion was lost.
      await run(payload);
      expect(await peekQueue('notify.event')).toHaveLength(1);
    });

    it('goes out once when the bundle is loaded', async () => {
      const bundle = await loading(kind);
      const { payload, userId } = await sceneOf(bundle.id);
      await run(payload);
      await settle(bundle.id, 'loaded');
      const resent = await takeQueued();
      await run(resent, QUARTER_HOUR_LATER);
      await run(resent, '2027-03-02T15:15:10.000Z');
      expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[userId, rowType]]);
      expect(await peekQueue('notify.push')).toHaveLength(1);
      expect(await peekQueue('notify.event')).toEqual([]);
    });

    it('goes out when its bundle was made days before it was approved', async () => {
      const bundle = await loading(kind, '2027-02-26T09:00:00.000Z');
      const { payload, userId } = await sceneOf(bundle.id);
      await run(payload);
      await settle(bundle.id, 'loaded');
      await run(await takeQueued(), QUARTER_HOUR_LATER);
      expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[userId, rowType]]);
    });

    it('waits while the bundle is held and goes out once when it is approved', async () => {
      const bundle = await loading(kind);
      const { payload, userId } = await sceneOf(bundle.id);
      await settle(bundle.id, 'held');
      await run(payload);
      await run(await takeQueued(), at(NOW_MS + 2 * DAY_MS));
      expect(await rows()).toEqual([]);
      // The approval sets the row loading; the load and the match then settle it.
      await settle(bundle.id, 'loading');
      await run(await takeQueued(), at(NOW_MS + 3 * DAY_MS));
      expect(await rows()).toEqual([]);
      await settle(bundle.id, 'loaded');
      const resent = await takeQueued();
      expect(resent).toEqual({ ...payload, waitingSinceMs: NOW_MS });
      await run(resent, at(NOW_MS + 4 * DAY_MS));
      await run(resent, at(NOW_MS + 4 * DAY_MS + 10_000));
      expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[userId, rowType]]);
      expect(dropReasons()).toEqual([]);
    });

    it.each([
      ['reverted', 'reverted', true],
      ['rejected before its rows were written', 'rejected', false],
    ] as const)('is dropped at once when the bundle is %s', async (_, status, written) => {
      const bundle = await loading(kind);
      const { payload } = await sceneOf(bundle.id);
      await run(payload);
      await versioned(bundle.id, OLDER, written);
      await settle(bundle.id, status);
      await run(await takeQueued(), QUARTER_HOUR_LATER);
      expect(await rows()).toEqual([]);
      expect(await peekQueue('notify.event')).toEqual([]);
      expect(dropReasons()).toEqual(['bundle_not_loaded']);
    });

    // A newer loaded bundle saw this one's rows in place and raised nothing for them.
    it.each(['held', 'rejected'])(
      'goes out once when a %s bundle whose rows are in place has been replaced',
      async (status) => {
        const bundle = await loading(kind);
        const { payload, userId } = await sceneOf(bundle.id);
        await settle(bundle.id, 'held');
        await run(payload);
        await versioned(bundle.id, OLDER, true);
        await replacedBy(kind);
        await settle(bundle.id, status);
        const resent = await takeQueued();
        await run(resent, at(NOW_MS + DAY_MS));
        await run(resent, at(NOW_MS + DAY_MS + 10_000));
        expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[userId, rowType]]);
        expect(await peekQueue('notify.event')).toEqual([]);
        expect(dropReasons()).toEqual([]);
      },
    );

    it.each([
      ['rejected before its rows were written', 'rejected', false],
      ['reverted', 'reverted', true],
    ] as const)('is dropped when a bundle %s has been replaced', async (_, status, written) => {
      const bundle = await loading(kind);
      const { payload } = await sceneOf(bundle.id);
      await run(payload);
      await versioned(bundle.id, OLDER, written);
      await replacedBy(kind);
      await settle(bundle.id, status);
      await run(await takeQueued(), QUARTER_HOUR_LATER);
      expect(await rows()).toEqual([]);
      expect(await peekQueue('notify.event')).toEqual([]);
      expect(dropReasons()).toEqual(['bundle_not_loaded']);
    });

    it('waits when the held bundle is rejected with its rows in place, until one replaces it', async () => {
      const bundle = await loading(kind);
      const { payload, userId } = await sceneOf(bundle.id);
      await versioned(bundle.id, OLDER, true);
      await settle(bundle.id, 'held');
      await run(payload);
      await settle(bundle.id, 'rejected');
      await run(await takeQueued(), at(NOW_MS + DAY_MS));
      expect(await rows()).toEqual([]);
      const resent = await takeQueued();
      expect(resent).toEqual({ ...payload, waitingSinceMs: NOW_MS });
      await replacedBy(kind);
      await run(resent, at(NOW_MS + 2 * DAY_MS));
      await run(resent, at(NOW_MS + 2 * DAY_MS + 10_000));
      expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[userId, rowType]]);
      expect(await peekQueue('notify.event')).toEqual([]);
      expect(dropReasons()).toEqual([]);
    });

    it.each(['loading', 'held', 'rejected'])(
      'is dropped with a warning 7 days after its own first wait on a bundle still %s',
      async (status) => {
        const bundle = await loading(kind);
        await versioned(bundle.id, OLDER, true);
        await settle(bundle.id, status);
        const { payload } = await sceneOf(bundle.id);
        await run(payload);
        // Each wait keeps the first one's time.
        await run(await takeQueued(), at(NOW_MS + LIMIT_MS - 1));
        const last = await takeQueued();
        expect(last).toEqual({ ...payload, waitingSinceMs: NOW_MS });
        expect(dropReasons()).toEqual([]);
        await run(last, at(NOW_MS + LIMIT_MS));
        expect(await rows()).toEqual([]);
        expect(await peekQueue('notify.event')).toEqual([]);
        expect(logLines('notify.event.dropped')).toEqual([
          expect.objectContaining({
            level: 'warn',
            notifyEvent: event,
            reason: 'bundle_not_settled',
          }),
        ]);
      },
    );
  });

  // An admin loaded it again after the other one: the other one never held these rows.
  it('a bundle that loaded before the held one wrote its rows does not replace it', async () => {
    const bundle = await insertDataBundle(getTestDb(), { kind: 'filings', status: 'held' });
    const { payload, userId } = await candidacyScene('new_candidacy', bundle.id);
    await versioned(bundle.id, OLDER, true);
    for (const kind of ['full', 'filings']) {
      const earlier = await replacedBy(kind);
      await getTestDb().execute(
        sql`update data_bundles set loaded_at = ${at(NOW_MS - DAY_MS)}::timestamptz
            where id = ${earlier}::uuid`,
      );
    }
    await run(payload);
    expect(await rows()).toEqual([]);
    await replacedBy('full', '20270302T070000Z');
    await run(await takeQueued(), QUARTER_HOUR_LATER);
    expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[userId, 'new_filing']]);
  });

  describe('the looks at a waiting notice', () => {
    it('come behind the fresh notices of the queue', async () => {
      const bundle = await insertDataBundle(getTestDb(), { status: 'held' });
      const { payload } = await deadlineScene(bundle.id);
      await run(payload);
      const [waiting] = await getTestDb().execute<{ priority: number }>(
        sql`select priority from pgboss.job where name = 'notify.event'`,
        'objects',
      );
      expect(waiting?.priority).toBe(-1);
    });

    const MINUTE_MS = 60_000;

    async function delayAfter(payload: NotifyEvent, waitedMs: number): Promise<number> {
      await run({ ...payload, waitingSinceMs: NOW_MS } as NotifyEvent, at(NOW_MS + waitedMs));
      const [queued] = await peekQueue('notify.event');
      const delay = Math.round(((queued?.startAfter.getTime() ?? 0) - Date.now()) / 1000);
      await takeQueued();
      return delay;
    }

    it('are four of 15 minutes, then one an hour, the last at the limit', async () => {
      const bundle = await insertDataBundle(getTestDb(), { status: 'held' });
      const { payload } = await deadlineScene(bundle.id);
      const delays: number[] = [];
      const LOOKS = [
        [0, 900],
        [15 * MINUTE_MS, 900],
        [30 * MINUTE_MS, 900],
        [45 * MINUTE_MS, 900],
        [60 * MINUTE_MS, 3600],
        [3 * DAY_MS, 3600],
        [LIMIT_MS - 10 * MINUTE_MS, 600],
      ] as const;
      for (const [waited, expected] of LOOKS) {
        const delay = await delayAfter(payload, waited);
        expect(Math.abs(delay - expected)).toBeLessThanOrEqual(5);
        delays.push(delay);
      }
      expect(delays).toHaveLength(LOOKS.length);
    });

    it('the first hourly look is not lost to the quarter-hour one before it', async () => {
      const db = getTestDb();
      const bundle = await insertDataBundle(db, { status: 'held' });
      const { payload } = await deadlineScene(bundle.id);
      await run({ ...payload, waitingSinceMs: NOW_MS }, at(NOW_MS + 45 * MINUTE_MS));
      // The look has run; its window starts with the hour, as every fourth one's does.
      await db.execute(
        sql`update pgboss.job set state = 'completed', completed_on = now(),
                   singleton_on = date_trunc('hour', now() at time zone 'UTC')
            where name = 'notify.event'`,
      );
      await run({ ...payload, waitingSinceMs: NOW_MS }, at(NOW_MS + 60 * MINUTE_MS));
      expect(await peekQueue('notify.event')).toHaveLength(1);
    });
  });

  it('a filings bundle is replaced by a full bundle that is not older', async () => {
    const bundle = await insertDataBundle(getTestDb(), { kind: 'filings', status: 'held' });
    const { payload, userId } = await candidacyScene('new_candidacy', bundle.id);
    await versioned(bundle.id, OLDER, true);
    await replacedBy('full', '20270301T050000Z');
    await run(payload);
    expect(await rows()).toEqual([]);
    await replacedBy('full');
    await run(await takeQueued(), QUARTER_HOUR_LATER);
    expect((await rows()).map((row) => [row.userId, row.type])).toEqual([[userId, 'new_filing']]);
  });

  // What is true when the notice goes out, not when it was raised.
  describe('says what is true when it is sent', () => {
    const DAYS_LATER = at(NOW_MS + 3 * DAY_MS); // 2027-03-05, 10:00 in the fixture county

    type Sides = {
      electionDate?: string;
      track?: { opensOn: string; closesOn: string; feeCents?: number };
      changes: DeadlineChange[];
    };

    async function sent(input: Sides) {
      const db = getTestDb();
      const { id: officeId } = await office();
      const election = await insertElection(db, {
        officeId,
        electionDate: input.electionDate ?? '2027-06-01',
      });
      if (input.track !== undefined) {
        await insertFilingTrack(db, { ...input.track, electionId: election.id });
      }
      const user = await insertUser(db);
      const declaration = await insertDeclaration(db, {
        userId: user.id,
        officeId,
        electionId: election.id,
      });
      const bundle = await insertDataBundle(db, { status: 'held' });
      const payload: NotifyEvent = {
        event: 'deadline_changed',
        declarationId: declaration.id,
        officeId,
        electionId: election.id,
        bundleId: bundle.id,
        changes: input.changes,
      };
      return { officeId, electionId: election.id, bundleId: bundle.id, payload };
    }

    async function approvedLater(bundleId: string, payload: NotifyEvent): Promise<void> {
      await run(payload);
      const waiting = await takeQueued();
      await settle(bundleId, 'loaded');
      await run(waiting, DAYS_LATER);
    }

    async function setOfficeFee(officeId: string, cents: number): Promise<void> {
      await getTestDb().execute(
        sql`update offices set filing_fee_cents = ${cents} where id = ${officeId}::uuid`,
      );
    }

    async function toldFields(): Promise<unknown[]> {
      return (await peekQueue('notify.email')).map(
        (job) => (job.data as { fields: unknown }).fields,
      );
    }

    const closes = (old: string | null, next: string | null): DeadlineChange => ({
      field: 'closes_on',
      old,
      new: next,
      formId: null,
      places: [{ at: 'nonpartisan', old, new: next }],
    });
    const fee = (
      old: number | null,
      next: number | null,
      at: 'office' | 'nonpartisan' = 'office',
    ): DeadlineChange => ({
      field: 'fee_cents',
      old,
      new: next,
      formId: null,
      places: [{ at, old, new: next }],
    });

    it('a deadline that has passed since is still told', async () => {
      const { bundleId, payload } = await sent({
        track: { opensOn: '2027-02-01', closesOn: '2027-03-03' },
        changes: [closes('2027-03-20', '2027-03-03')],
      });
      await approvedLater(bundleId, payload);
      expect(await toldFields()).toEqual([['closes_on']]);
    });

    it('a deadline that was moved back to its old day is not told', async () => {
      const { bundleId, payload } = await sent({
        track: { opensOn: '2027-02-01', closesOn: '2027-03-20' },
        changes: [closes('2027-03-20', '2027-03-27')],
      });
      await approvedLater(bundleId, payload);
      expect(await rows()).toEqual([]);
      expect(dropReasons()).toEqual(['undone']);
    });

    it('a deadline that moved on to a third day is told', async () => {
      const { bundleId, payload } = await sent({
        track: { opensOn: '2027-02-01', closesOn: '2027-04-02' },
        changes: [closes('2027-03-20', '2027-03-27')],
      });
      await approvedLater(bundleId, payload);
      expect(await toldFields()).toEqual([['closes_on']]);
    });

    it('only the changes that still hold are told', async () => {
      const { officeId, bundleId, payload } = await sent({
        track: { opensOn: '2027-02-01', closesOn: '2027-03-27' },
        changes: [closes('2027-03-20', '2027-03-27'), fee(5000, 6000)],
      });
      // An admin put the fee back while the bundle was held.
      await setOfficeFee(officeId, 5000);
      await approvedLater(bundleId, payload);
      expect(await toldFields()).toEqual([['closes_on']]);
      expect((await rows())[0]?.target).toMatchObject({ fields: ['closes_on'] });
    });

    it('a value taken away and one first known are told, and neither when undone', async () => {
      // The track holds the same fee, so the office's is gone though 5000 is still in the plan.
      const track = { opensOn: '2027-02-01', closesOn: '2027-03-20', feeCents: 5000 };
      const gone = await sent({ track, changes: [fee(5000, null)] });
      await approvedLater(gone.bundleId, gone.payload);
      expect(await toldFields()).toEqual([['fee_cents']]);
      const known = await sent({ changes: [fee(null, 5000)] });
      await setOfficeFee(known.officeId, 5000);
      await approvedLater(known.bundleId, known.payload);
      expect(await toldFields()).toHaveLength(2);
      expect(dropReasons()).toEqual([]);

      const back = await sent({ track, changes: [fee(5000, null)] });
      await setOfficeFee(back.officeId, 5000);
      await approvedLater(back.bundleId, back.payload);
      const added = await sent({ track, changes: [fee(null, 5000)] });
      await approvedLater(added.bundleId, added.payload);
      expect(await toldFields()).toHaveLength(2);
      expect(dropReasons()).toEqual(['undone', 'undone']);
    });

    it('a value gone from the track is told while the office still holds it', async () => {
      const track = { opensOn: '2027-02-01', closesOn: '2027-03-20' };
      const { officeId, bundleId, payload } = await sent({
        track,
        changes: [fee(5000, null, 'nonpartisan')],
      });
      await setOfficeFee(officeId, 5000);
      await approvedLater(bundleId, payload);
      expect(await toldFields()).toEqual([['fee_cents']]);
    });

    it('a change undone in one place is told with the values of the other', async () => {
      const { officeId, bundleId, payload } = await sent({
        track: { opensOn: '2027-02-01', closesOn: '2027-03-20', feeCents: 5000 },
        changes: [
          {
            ...fee(5000, 6000, 'nonpartisan'),
            places: [
              { at: 'nonpartisan', old: 5000, new: 6000 },
              { at: 'office', old: 2500, new: 3000 },
            ],
          },
        ],
      });
      await setOfficeFee(officeId, 3000);
      await approvedLater(bundleId, payload);
      expect((await rows())[0]?.target).toMatchObject({
        fields: ['fee_cents'],
        old: [2500],
        new: [3000],
      });
    });

    it('a change queued without its place is told, also when the old value is there', async () => {
      const { officeId, bundleId, payload } = await sent({
        changes: [{ field: 'fee_cents', old: 5000, new: 6000, formId: null }],
      });
      await setOfficeFee(officeId, 5000);
      await approvedLater(bundleId, payload);
      expect(await toldFields()).toEqual([['fee_cents']]);
    });

    it('nothing is told once the election is over', async () => {
      const { bundleId, payload } = await sent({
        electionDate: '2027-03-04',
        changes: [fee(5000, 6000)],
      });
      await approvedLater(bundleId, payload);
      expect(await rows()).toEqual([]);
      expect(dropReasons()).toEqual(['contest_passed']);
    });

    it('an election date moved into the past and a retired election are told', async () => {
      const date = (old: string, next: string | null): DeadlineChange => ({
        field: 'election_date',
        old,
        new: next,
        formId: null,
        places: [{ at: 'election', old, new: next }],
      });
      const past = await sent({
        electionDate: '2027-03-04',
        changes: [date('2027-06-01', '2027-03-04')],
      });
      await approvedLater(past.bundleId, past.payload);
      const retired = await sent({ changes: [date('2027-06-01', null)] });
      await getTestDb().execute(
        sql`update elections set retired_at = now() where id = ${retired.electionId}::uuid`,
      );
      await approvedLater(retired.bundleId, retired.payload);
      expect(await toldFields()).toEqual([['election_date'], ['election_date']]);
    });

    it.each(['new_candidacy', 'new_registration'] as const)(
      'a %s withdrawn since is not told',
      async (event) => {
        const bundle = await insertDataBundle(getTestDb(), { status: 'held' });
        const { payload } = await candidacyScene(event, bundle.id);
        await getTestDb().execute(
          sql`update candidacies set status = 'withdrawn' where id = ${payload.candidacyId}::uuid`,
        );
        await approvedLater(bundle.id, payload);
        expect(await rows()).toEqual([]);
        expect(dropReasons()).toEqual(['not_notifiable']);
      },
    );

    it('a filing of a person merged since names the person who remains', async () => {
      const db = getTestDb();
      const bundle = await insertDataBundle(db, { status: 'held' });
      const { payload } = await candidacyScene('new_candidacy', bundle.id);
      const survivor = await insertPerson(db, { name: 'Fixture Survivor' });
      await db.execute(
        sql`with moved as (update candidacies c set person_id = ${survivor.id}::uuid
                           from candidacies was
                           where c.id = ${payload.candidacyId}::uuid and was.id = c.id
                           returning was.person_id)
            update people set merged_into = ${survivor.id}::uuid, retired_at = now()
            where id in (select person_id from moved)`,
      );
      await approvedLater(bundle.id, payload);
      expect((await rows()).map((row) => row.target)).toEqual([
        expect.objectContaining({ person_id: survivor.id }),
      ]);
    });
  });
});

describe('J-notify.event of the chats', () => {
  it('are taken and tell nobody while the switch of Activity is off', async () => {
    const id = newId();
    const events = [
      { event: 'chat_started', conversationId: id, userId: id },
      { event: 'discussion_added', userId: id, roomId: id },
      { event: 'group_invited', invitationId: id },
      { event: 'room_reply', messageId: id },
      { event: 'group_active', roomId: id },
    ] as const;
    for (const event of events) {
      await run(event);
    }
    expect(logLines('notify.event.dropped')).toEqual(
      events.map(({ event }) =>
        expect.objectContaining({ notifyEvent: event, reason: 'switch_off' }),
      ),
    );
  });
});

describe('J-notify.event live events', () => {
  it('each recipient of an inserted row gets one notification event', async () => {
    const db = getTestDb();
    const follower = await insertUser(db);
    const followed = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'user', targetId: followed.id });
    const live = await captureLive();

    await run({
      event: 'follow',
      followerId: follower.id,
      targetType: 'user',
      targetId: followed.id,
    });

    await live.flush();
    expect(live.events).toStrictEqual([{ u: followed.id, t: 'notification' }]);
  });

  it('a second run of the same event sends nothing', async () => {
    const db = getTestDb();
    const follower = await insertUser(db);
    const followed = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'user', targetId: followed.id });
    const event: NotifyEvent = {
      event: 'follow',
      followerId: follower.id,
      targetType: 'user',
      targetId: followed.id,
    };
    await run(event);
    const live = await captureLive();

    await run(event);

    await live.flush();
    expect(live.events).toEqual([]);
    expect(await rows(followed.id)).toHaveLength(1);
  });

  it('a blocked recipient gets no event', async () => {
    const db = getTestDb();
    const follower = await insertUser(db);
    const followed = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'user', targetId: followed.id });
    await insertBlock(db, { blockerId: followed.id, blockedId: follower.id });
    const live = await captureLive();

    await run({
      event: 'follow',
      followerId: follower.id,
      targetType: 'user',
      targetId: followed.id,
    });

    await live.flush();
    expect(live.events).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('a public declaration to several recipients sends each of them one event', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const first = await insertUser(db);
    const second = await insertUser(db);
    for (const user of [first, second]) {
      await insertFollow(db, { followerId: user.id, targetType: 'office', targetId: officeId });
    }
    const declaration = await publicDeclaration({ officeId });
    const live = await captureLive();

    await run({ event: 'public_declaration', declarationId: declaration.id });

    await live.flush();
    const sorted = [...live.events].sort((a, b) => userOfEvent(a).localeCompare(userOfEvent(b)));
    expect(sorted).toStrictEqual(
      [first.id, second.id].sort().map((u) => ({ u, t: 'notification' })),
    );
  });
});

describe('J-notify.event deadline_changed live event', () => {
  it('a deadline change sends the declarer one notification event, and a repeat sends none', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const election = await insertElection(db, { officeId });
    const user = await insertUser(db);
    const declaration = await insertDeclaration(db, {
      userId: user.id,
      officeId,
      electionId: election.id,
    });
    const bundle = await insertDataBundle(db, { status: 'loaded' });
    const event: NotifyEvent = {
      event: 'deadline_changed',
      declarationId: declaration.id,
      officeId,
      electionId: election.id,
      bundleId: bundle.id,
      changes: [{ field: 'closes_on', old: '2027-03-05', new: '2027-03-12', formId: null }],
    };
    const live = await captureLive();

    await run(event);
    await live.flush();
    expect(live.events).toStrictEqual([{ u: user.id, t: 'notification' }]);

    live.clear();
    await run(event);
    await live.flush();
    expect(live.events).toEqual([]);
  });
});

// TEST-notify-rules `decisions and notices` for claims and links, and `tags and help offers` for
// help offers: the rows of 03c section 4.4, their pushes and the block rule.
describe('J-notify.event candidates', () => {
  async function claimed() {
    const db = getTestDb();
    const owner = await insertUser(db);
    const person = await insertPerson(db, { claimedBy: owner.id });
    return { owner, person };
  }

  async function notificationIdsOf(userId: string): Promise<string[]> {
    const found = await getTestDb()
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, userId));
    return found.map((row) => row.id);
  }

  it('a claim decision writes one claim_decision row to the claimant with the target and key, for approved, rejected and revoked', async () => {
    const db = getTestDb();
    for (const decision of ['approved', 'rejected', 'revoked'] as const) {
      const claimant = await insertUser(db);
      const claim = await insertClaim(db, {
        userId: claimant.id,
        status: decision,
        decidedAt: new Date(NOW),
      });
      await run({ event: 'claim_decided', claimId: claim.id });
      expect(await rows(claimant.id)).toEqual([
        stored(
          claimDecisionRow({ claimId: claim.id, personId: claim.personId, decision }),
          claimant.id,
        ),
      ]);
      const [id] = await notificationIdsOf(claimant.id);
      expect(await pushJobs()).toContainEqual({
        data: { kind: 'notification', notificationId: id, sessionIds: null },
        singletonKey: null,
      });
    }
    expect(await emailJobs()).toEqual([]);
  });

  it("a pending claim's event writes nothing", async () => {
    const claim = await insertClaim(getTestDb());
    await run({ event: 'claim_decided', claimId: claim.id });
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'claim_decided', reason: 'undecided' }),
    ]);
  });

  it('help_offer writes one row with the offerer as actor and the help_offer group', async () => {
    const db = getTestDb();
    const offerer = await insertUser(db);
    const candidate = await insertUser(db);
    await insertHelpOffer(db, { userId: offerer.id, candidateUserId: candidate.id });
    await run({ event: 'help_offer', userId: offerer.id, candidateUserId: candidate.id });
    expect(await rows()).toEqual([
      stored(helpOfferRow({ offererId: offerer.id, utcDate: TODAY }), candidate.id),
    ]);
    expect(await pushJobs()).toEqual([
      {
        data: { kind: 'group', userId: candidate.id, type: 'help_offer', sessionIds: null },
        singletonKey: `${candidate.id}:help_offer`,
      },
    ]);
    expect(await emailJobs()).toEqual([]);
  });

  it("a withdrawn offer's event writes nothing", async () => {
    const db = getTestDb();
    const offer = await insertHelpOffer(db, { withdrawnAt: new Date(NOW) });
    await run({
      event: 'help_offer',
      userId: offer.userId,
      candidateUserId: offer.candidateUserId,
    });
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
  });

  it('two offers from two users in one day form one Activity group', async () => {
    const db = getTestDb();
    const candidate = await insertUser(db);
    for (const at of ['2027-03-02T09:00:00.000Z', '2027-03-02T20:00:00.000Z']) {
      const offerer = await insertUser(db);
      await insertHelpOffer(db, { userId: offerer.id, candidateUserId: candidate.id });
      await run({ event: 'help_offer', userId: offerer.id, candidateUserId: candidate.id }, at);
    }
    const written = await rows(candidate.id);
    expect(written).toHaveLength(2);
    expect(new Set(written.map((row) => row.groupKey))).toEqual(new Set(['help_offer']));
    expect(new Set(written.map((row) => row.actorId)).size).toBe(2);
  });

  it('a person follow notifies the claimed_by user, and a follow of both the person and the user on one day writes one row', async () => {
    const db = getTestDb();
    const { owner, person } = await claimed();
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'person', targetId: person.id });
    await insertFollow(db, { followerId: follower.id, targetType: 'user', targetId: owner.id });
    await run({
      event: 'follow',
      followerId: follower.id,
      targetType: 'person',
      targetId: person.id,
    });
    await run({ event: 'follow', followerId: follower.id, targetType: 'user', targetId: owner.id });
    expect(await rows()).toEqual([
      stored(followRow({ recipientId: owner.id, actorId: follower.id, utcDate: TODAY }), owner.id),
    ]);
    expect(await pushJobs()).toEqual([
      {
        data: { kind: 'group', userId: owner.id, type: 'follow', sessionIds: null },
        singletonKey: `${owner.id}:follow`,
      },
    ]);
  });

  it("an unclaimed person's follow writes nothing", async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'person', targetId: person.id });
    await run({
      event: 'follow',
      followerId: follower.id,
      targetType: 'person',
      targetId: person.id,
    });
    expect(await rows()).toEqual([]);
    expect(logLines('notify.event.dropped')).toEqual([
      expect.objectContaining({ notifyEvent: 'follow', reason: 'unclaimed' }),
    ]);
  });

  it("links_approved and links_rejected reach the person's claimed_by user with subject_type person and a dated key", async () => {
    const db = getTestDb();
    const { owner, person } = await claimed();
    // The event's user is not the recipient: the person's owner is (04 section 4.2).
    const admin = await insertUser(db);
    for (const kind of ['links_approved', 'links_rejected'] as const) {
      await run({
        event: 'account_notice',
        userId: admin.id,
        kind,
        subjectType: 'person',
        subjectId: person.id,
      });
    }
    const expected = (['links_approved', 'links_rejected'] as const).map((kind) =>
      stored(
        accountNoticeRow({
          recipientId: owner.id,
          kind,
          subjectType: 'person',
          subjectId: person.id,
          utcDate: TODAY,
        }),
        owner.id,
      ),
    );
    const written = await rows(owner.id);
    expect(written).toHaveLength(2);
    expect(written).toEqual(expect.arrayContaining(expected));
    for (const row of written) {
      expect(row.dedupeKey).toMatch(
        new RegExp(`^account_notice:links_[a-z]+:${person.id}:${TODAY}$`),
      );
    }
    expect(await rows(admin.id)).toEqual([]);
    const ids = await notificationIdsOf(owner.id);
    expect((await pushJobs()).map((job) => job.data)).toEqual(
      expect.arrayContaining(
        ids.map((notificationId) => ({ kind: 'notification', notificationId, sessionIds: null })),
      ),
    );
    expect(await emailJobs()).toEqual([]);
  });

  it('a links notice about an unclaimed person writes nothing', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const user = await insertUser(db);
    await run({
      event: 'account_notice',
      userId: user.id,
      kind: 'links_approved',
      subjectType: 'person',
      subjectId: person.id,
    });
    expect(await rows()).toEqual([]);
  });

  it('a blocked pair gets nothing for each new type', async () => {
    const db = getTestDb();
    const offerer = await insertUser(db);
    const candidate = await insertUser(db);
    await insertHelpOffer(db, { userId: offerer.id, candidateUserId: candidate.id });
    await insertBlock(db, { blockerId: candidate.id, blockedId: offerer.id });
    await run({ event: 'help_offer', userId: offerer.id, candidateUserId: candidate.id });

    const { owner, person } = await claimed();
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'person', targetId: person.id });
    await insertBlock(db, { blockerId: follower.id, blockedId: owner.id });
    await run({
      event: 'follow',
      followerId: follower.id,
      targetType: 'person',
      targetId: person.id,
    });

    // A suspended offerer tells nobody either.
    const suspended = await insertUser(db, SUSPENDED);
    await insertHelpOffer(db, { userId: suspended.id, candidateUserId: candidate.id });
    await run({ event: 'help_offer', userId: suspended.id, candidateUserId: candidate.id });
    expect(await rows()).toEqual([]);
    expect(await pushJobs()).toEqual([]);
  });

  it('a second run inserts nothing and enqueues nothing', async () => {
    const db = getTestDb();
    const offer = await insertHelpOffer(db);
    const { owner, person } = await claimed();
    const follower = await insertUser(db);
    await insertFollow(db, { followerId: follower.id, targetType: 'person', targetId: person.id });
    const claim = await insertClaim(db, { status: 'approved', decidedAt: new Date(NOW) });
    const events: NotifyEvent[] = [
      { event: 'help_offer', userId: offer.userId, candidateUserId: offer.candidateUserId },
      { event: 'follow', followerId: follower.id, targetType: 'person', targetId: person.id },
      { event: 'claim_decided', claimId: claim.id },
      {
        event: 'account_notice',
        userId: owner.id,
        kind: 'links_approved',
        subjectType: 'person',
        subjectId: person.id,
      },
    ];
    for (const event of events) {
      await run(event);
    }
    const first = { rows: await rows(), pushes: await pushJobs() };
    expect(first.rows).toHaveLength(4);
    for (const event of events) {
      await run(event);
    }
    expect({ rows: await rows(), pushes: await pushJobs() }).toEqual(first);
  });

  it('each new row parses with the target schema E-NOTIF-01 hydrates it with', async () => {
    const db = getTestDb();
    const offer = await insertHelpOffer(db);
    const { owner, person } = await claimed();
    const claim = await insertClaim(db, { status: 'revoked', decidedAt: new Date(NOW) });
    await run({
      event: 'help_offer',
      userId: offer.userId,
      candidateUserId: offer.candidateUserId,
    });
    await run({ event: 'claim_decided', claimId: claim.id });
    await run({
      event: 'account_notice',
      userId: owner.id,
      kind: 'links_rejected',
      subjectType: 'person',
      subjectId: person.id,
    });
    const written = await rows();
    expect(written.map((row) => row.type).sort()).toEqual(
      ['account_notice', 'claim_decision', 'help_offer'].sort(),
    );
    for (const row of written) {
      if (
        row.type === 'help_offer' ||
        row.type === 'claim_decision' ||
        row.type === 'account_notice'
      ) {
        expect(targetSchemaFor(row.type).safeParse(row.target).success, row.type).toBe(true);
      }
    }
  });

  it('the push setting off for help_offer writes the row and enqueues no push', async () => {
    const db = getTestDb();
    const offerer = await insertUser(db);
    const candidate = await insertUser(db, {
      notificationSettings: { help_offer: { push: false, email: null } },
    });
    await insertHelpOffer(db, { userId: offerer.id, candidateUserId: candidate.id });
    await run({ event: 'help_offer', userId: offerer.id, candidateUserId: candidate.id });
    expect((await rows(candidate.id)).map((row) => row.type)).toEqual(['help_offer']);
    expect(await pushJobs()).toEqual([]);
  });
});
