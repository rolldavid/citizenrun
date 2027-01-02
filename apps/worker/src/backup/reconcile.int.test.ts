import {
  adminActions,
  closedSessions,
  comments,
  createEnqueue,
  isLateBan,
  posts,
  sessions,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  fakeSignatureChecks,
  getTestBucket,
  getTestDb,
  insertAdminAction,
  insertComment,
  insertPost,
  insertPostMedia,
  insertReport,
  insertRepost,
  insertSessionRow,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { createLogger, newId } from '@citizenrun/shared';
import { keyedHash, loadKeyRing } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { beforeEach, describe, expect, it } from 'vitest';
import { headObject } from '../lib/bucket-ops.ts';
import { writeReplayEntry } from '../lib/replay.ts';
import type { ModerationReplayEntry } from '../lib/replay.ts';
import { accountDelete } from '../jobs/account/delete.ts';
import { peekQueue, runJob } from '../testing/job.ts';
import { NIL_ADMIN_ID, runReconcile } from './reconcile-run.ts';
import type { ReconcileOptions, ReconcileReport } from './reconcile-run.ts';
import { createReconcileObjects, createReconcileStore } from './reconcile-store.ts';

// OPS-restore-reconcile on the compose stack: the real store on a database clone and the real
// buckets, built as reconcile.ts builds them.

const RING = loadKeyRing('0'.repeat(64), null);
const MINUTE_MS = 60 * 1000;
const TRASH_DATE = '2027-03-08';
const PHOTO = new TextEncoder().encode('fixture photo');

type Fixture = {
  since: Date;
  a: string;
  b: string;
  c: string;
  aEmail: string;
  p1: string;
  p2: string;
  p3: string;
  k: string;
  r: string;
  p1Keys: string[];
  p2Missing: string;
  p3Missing: string;
  jobs: { earlyPush: string; earlyEmail: string; latePush: string; score: string };
};

let bossInstance: PgBoss | null = null;

async function boss(): Promise<PgBoss> {
  bossInstance ??= await createTestBoss();
  return bossInstance;
}

async function putPhoto(key: string): Promise<void> {
  await putTestObject('media', key, PHOTO, 'image/jpeg');
}

async function sendJob(name: string): Promise<string> {
  const id = await (await boss()).send(name, {});
  if (id === null) {
    throw new Error('The fixture job was not sent.');
  }
  return id;
}

async function clock(): Promise<Date> {
  const rows = await getTestDb().execute<{ ms: number }>(
    sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as ms`,
    'objects',
  );
  return new Date(Math.ceil(rows[0]?.ms ?? 0));
}

async function buildFixture(): Promise<Fixture> {
  const db = getTestDb();
  const a = await insertUser(db);
  const b = await insertUser(db);
  const c = await insertUser(db);
  await insertSessionRow(db, { userId: a.id });
  await insertSessionRow(db, { userId: c.id });

  const p1 = await insertPost(db, { authorId: b.id });
  const k = await insertComment(db, { postId: p1.id });
  const r = await insertRepost(db, { original: p1.id });
  const p1Media = await insertPostMedia(db, { postId: p1.id });
  const p1Keys = [p1Media.objectKey, p1Media.thumbKey ?? ''];
  for (const key of p1Keys) {
    await putPhoto(key);
  }

  const p2 = await insertPost(db);
  const p2Media = await insertPostMedia(db, { postId: p2.id });
  await putPhoto(p2Media.thumbKey ?? '');
  await putPhoto(`trash/${TRASH_DATE}/${p2Media.objectKey}`);

  const p3 = await insertPost(db);
  const p3Media = await insertPostMedia(db, { postId: p3.id });
  await putPhoto(p3Media.thumbKey ?? '');

  const earlyPush = await sendJob('notify.push');
  const earlyEmail = await sendJob('notify.email');
  const score = await sendJob('score.offices');
  const since = await clock();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const latePush = await sendJob('notify.push');

  return {
    since,
    a: a.id,
    b: b.id,
    c: c.id,
    aEmail: a.email ?? '',
    p1: p1.id,
    p2: p2.id,
    p3: p3.id,
    k: k.id,
    r: r.id,
    p1Keys,
    p2Missing: p2Media.objectKey,
    p3Missing: p3Media.objectKey,
    jobs: { earlyPush, earlyEmail, latePush, score },
  };
}

function atAfter(fixture: Fixture, minutes: number): string {
  return new Date(fixture.since.getTime() + minutes * MINUTE_MS).toISOString();
}

function hashOf(userId: string): string {
  return keyedHash(RING, { kind: 'user', userId });
}

async function writeDeletion(userId: string, at: string): Promise<void> {
  await writeReplayEntry(await getTestBucket('backups'), 'replay/deletions', newId(), {
    v: 1,
    kind: 'account_deleted',
    userHash: hashOf(userId),
    at,
  });
}

async function writeModeration(entry: Omit<ModerationReplayEntry, 'v'>): Promise<void> {
  await writeReplayEntry(await getTestBucket('backups'), 'replay/moderation', newId(), {
    v: 1,
    ...entry,
  });
}

function contentEntry(
  kind: 'post_removed' | 'post_deleted' | 'comment_removed' | 'comment_deleted',
  targetId: string,
  at: string,
): Omit<ModerationReplayEntry, 'v'> {
  return {
    kind,
    targetType: kind === 'post_removed' || kind === 'post_deleted' ? 'post' : 'comment',
    targetId,
    userHash: null,
    reason: null,
    at,
  };
}

function suspension(
  userId: string,
  reason: 'spam' | 'under_18',
  at: string,
): Omit<ModerationReplayEntry, 'v'> {
  return {
    kind: 'user_suspended',
    targetType: 'user',
    targetId: null,
    userHash: hashOf(userId),
    reason,
    at,
  };
}

async function reconcile(
  fixture: Fixture,
  options: Partial<ReconcileOptions> = {},
): Promise<ReconcileReport> {
  const testBoss = await boss();
  return runReconcile(
    {
      store: createReconcileStore({
        db: getTestDb(),
        boss: testBoss,
        enqueue: createEnqueue(testBoss),
        checks: fakeSignatureChecks,
      }),
      objects: createReconcileObjects({
        backups: await getTestBucket('backups'),
        media: await getTestBucket('media'),
      }),
      keys: RING,
      compareNames: () => Promise.resolve(null),
      acceptDatabase: () => Promise.resolve(),
      lastCounted: () => Promise.resolve(null),
      log: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
      now: () => new Date(),
    },
    { since: fixture.since, target: 'live', apply: true, ...options },
  );
}

async function userRow(id: string) {
  const [row] = await getTestDb()
    .select({
      status: users.status,
      deletionRequestedAt: users.deletionRequestedAt,
      suspendedAt: users.suspendedAt,
      suspendedReason: users.suspendedReason,
      under13: users.under13,
    })
    .from(users)
    .where(eq(users.id, id));
  return row;
}

async function postRow(id: string) {
  const [row] = await getTestDb()
    .select({
      status: posts.status,
      removedAt: posts.removedAt,
      commentCount: posts.commentCount,
      rankedCommentCount: posts.rankedCommentCount,
      repostCount: posts.repostCount,
      rankedRepostCount: posts.rankedRepostCount,
    })
    .from(posts)
    .where(eq(posts.id, id));
  return row;
}

async function jobState(id: string): Promise<string | undefined> {
  const rows = await getTestDb().execute<{ state: string }>(
    sql`select state::text as state from pgboss.job where id = ${id}`,
    'objects',
  );
  return rows[0]?.state;
}

/** Of the entries. That the chats were settled is one row a run writes in any case. */
async function auditRows() {
  return getTestDb()
    .select({ adminId: adminActions.adminId, target: adminActions.target })
    .from(adminActions)
    .where(
      and(
        eq(adminActions.action, 'restore.reconcile'),
        sql`${adminActions.target} ->> 'type' <> 'chats'`,
      ),
    )
    .orderBy(asc(adminActions.id));
}

async function sessionCount(userId: string): Promise<number> {
  const rows = await getTestDb()
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.userId, userId));
  return rows.length;
}

// Everything a run could change: rows, jobs and objects.
async function snapshot(fixture: Fixture): Promise<unknown> {
  const db = getTestDb();
  const userIds = [fixture.a, fixture.b, fixture.c];
  const postIds = [fixture.p1, fixture.p2, fixture.p3, fixture.r];
  return {
    users: await db.select().from(users).where(inArray(users.id, userIds)).orderBy(asc(users.id)),
    posts: await db.select().from(posts).where(inArray(posts.id, postIds)).orderBy(asc(posts.id)),
    comments: await db.select().from(comments).orderBy(asc(comments.id)),
    sessions: await db.select({ id: sessions.id }).from(sessions).orderBy(asc(sessions.id)),
    audit: await auditRows(),
    jobs: await db.execute(
      sql`select id::text as id, name, state::text as state from pgboss.job order by id`,
      'objects',
    ),
    media: await listTestKeys('media', ''),
  };
}

async function writeAllEntries(fixture: Fixture): Promise<void> {
  await writeDeletion(fixture.a, atAfter(fixture, 1));
  await writeModeration(contentEntry('comment_removed', fixture.k, atAfter(fixture, 2)));
  await writeModeration(contentEntry('post_removed', fixture.r, atAfter(fixture, 3)));
  await writeModeration(suspension(fixture.b, 'spam', atAfter(fixture, 4)));
  await writeModeration(suspension(fixture.a, 'spam', atAfter(fixture, 5)));
  await writeModeration(suspension(fixture.c, 'under_18', atAfter(fixture, 6)));
}

beforeEach(async () => {
  await resetStorage();
});

describe('restore reconciliation', () => {
  it('cancels queued notices from before the restore point only', async () => {
    const fixture = await buildFixture();

    const report = await reconcile(fixture);

    expect(report.notifyJobs).toEqual({ push: 1, email: 1 });
    expect(await jobState(fixture.jobs.earlyPush)).toBe('cancelled');
    expect(await jobState(fixture.jobs.earlyEmail)).toBe('cancelled');
    expect(await jobState(fixture.jobs.latePush)).toBe('created');
    expect(await jobState(fixture.jobs.score)).toBe('created');
  });

  it('replays a deletion', async () => {
    const fixture = await buildFixture();
    const at = atAfter(fixture, 1);
    await writeDeletion(fixture.a, at);

    const report = await reconcile(fixture);

    expect(report.deletions).toEqual({
      entries: 1,
      applied: 1,
      alreadyDeleting: 0,
      userMissing: 0,
    });
    const a = await userRow(fixture.a);
    expect(a?.status).toBe('deleting');
    expect(a?.deletionRequestedAt?.toISOString()).toBe(at);
    expect(await sessionCount(fixture.a)).toBe(0);
    expect(await sessionCount(fixture.c)).toBe(1);
    const queued = await peekQueue('account.delete');
    expect(queued.map((job) => job.data)).toEqual([{ userId: fixture.a, skipDeferral: false }]);
    expect(await auditRows()).toEqual([
      { adminId: NIL_ADMIN_ID, target: { type: 'user', id: fixture.a } },
    ]);
  });

  it('a replayed deletion holds reported content until 30 days from the first request', async () => {
    const fixture = await buildFixture();
    const at = atAfter(fixture, 1);
    // The backup holds the account whole, with a post and an open report on it.
    const post = await insertPost(getTestDb(), { authorId: fixture.a });
    await insertReport(getTestDb(), { targetType: 'post', targetId: post.id });
    await writeDeletion(fixture.a, at);
    await reconcile(fixture);
    const payload = { userId: fixture.a, skipDeferral: false };

    const clock = new FakeClock(new Date(Date.parse(at) + MINUTE_MS));
    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');
    const [held] = await getTestDb().select().from(users).where(eq(users.id, fixture.a));
    expect(held).toMatchObject({ status: 'deleting', email: null, handle: null });
    expect(held?.deletionRequestedAt?.toISOString()).toBe(at);
    expect((await postRow(post.id))?.status).toBe('held');

    // A backup made while it was held: the account is already being deleted.
    const again = await reconcile(fixture);
    expect(again.deletions).toMatchObject({ applied: 0, alreadyDeleting: 1 });
    expect((await postRow(post.id))?.status).toBe('held');

    clock.set(new Date(Date.parse(at) + 30 * 24 * 60 * MINUTE_MS));
    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');
    expect(await userRow(fixture.a)).toBeUndefined();
    expect(await postRow(post.id)).toBeUndefined();
  });

  it('skips a deletion for a user who no longer exists', async () => {
    const fixture = await buildFixture();
    await writeDeletion(newId(), atAfter(fixture, 1));
    const before = await snapshot(fixture);

    const report = await reconcile(fixture, { target: 'scratch' });

    expect(report.deletions.userMissing).toBe(1);
    expect(report.deletions.applied).toBe(0);
    const after = (await snapshot(fixture)) as { users: unknown; audit: unknown[] };
    expect(after.users).toEqual((before as { users: unknown }).users);
    expect(after.audit).toEqual([]);
  });

  it('replays moderation with its counters', async () => {
    const fixture = await buildFixture();
    const kAt = atAfter(fixture, 2);
    const rAt = atAfter(fixture, 3);
    const bAt = atAfter(fixture, 4);
    await writeModeration(contentEntry('comment_removed', fixture.k, kAt));
    await writeModeration(contentEntry('post_removed', fixture.r, rAt));
    await writeModeration(suspension(fixture.b, 'spam', bAt));
    const before = await postRow(fixture.p1);

    const report = await reconcile(fixture);

    expect(report.moderation).toEqual({ entries: 3, applied: 3, unchanged: 0, targetMissing: 0 });
    const [k] = await getTestDb()
      .select({ status: comments.status, removedAt: comments.removedAt })
      .from(comments)
      .where(eq(comments.id, fixture.k));
    expect(k?.status).toBe('removed');
    expect(k?.removedAt?.toISOString()).toBe(kAt);
    const r = await postRow(fixture.r);
    expect(r?.status).toBe('removed');
    expect(r?.removedAt?.toISOString()).toBe(rAt);
    expect(before).toMatchObject({
      commentCount: 1,
      rankedCommentCount: 1,
      repostCount: 1,
      rankedRepostCount: 1,
    });
    expect(await postRow(fixture.p1)).toMatchObject({
      status: 'live',
      commentCount: 0,
      rankedCommentCount: 0,
      repostCount: 0,
      rankedRepostCount: 0,
    });
    const b = await userRow(fixture.b);
    expect(b).toMatchObject({ status: 'suspended', suspendedReason: 'spam' });
    expect(b?.suspendedAt?.toISOString()).toBe(bAt);
    expect(await auditRows()).toEqual([
      { adminId: NIL_ADMIN_ID, target: { type: 'comment', id: fixture.k } },
      { adminId: NIL_ADMIN_ID, target: { type: 'post', id: fixture.r } },
      { adminId: NIL_ADMIN_ID, target: { type: 'user', id: fixture.b } },
    ]);
  });

  it('deletes again what its author asked to have deleted, with its counters', async () => {
    const fixture = await buildFixture();
    await writeModeration(contentEntry('comment_deleted', fixture.k, atAfter(fixture, 1)));
    await writeModeration(contentEntry('post_deleted', fixture.r, atAfter(fixture, 2)));

    // A run that does not apply counts and changes nothing.
    const rehearsal = await reconcile(fixture, { apply: false });
    expect(rehearsal.moderation).toMatchObject({ entries: 2, applied: 2 });
    expect(await postRow(fixture.r)).toBeDefined();

    const report = await reconcile(fixture);
    expect(report.moderation).toEqual({ entries: 2, applied: 2, unchanged: 0, targetMissing: 0 });
    expect(await postRow(fixture.r)).toBeUndefined();
    expect(await getTestDb().select().from(comments).where(eq(comments.id, fixture.k))).toEqual([]);
    expect(await postRow(fixture.p1)).toMatchObject({
      status: 'live',
      commentCount: 0,
      rankedCommentCount: 0,
      repostCount: 0,
      rankedRepostCount: 0,
    });
    expect(await auditRows()).toEqual([
      { adminId: NIL_ADMIN_ID, target: { type: 'comment', id: fixture.k } },
      { adminId: NIL_ADMIN_ID, target: { type: 'post', id: fixture.r } },
    ]);
    // Neither had a file; a post that has one leaves it to the cleanup.
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
    await writeModeration(contentEntry('post_deleted', fixture.p1, atAfter(fixture, 3)));
    // A second run finds the first two gone already.
    expect((await reconcile(fixture)).moderation).toEqual({
      entries: 3,
      applied: 1,
      unchanged: 0,
      targetMissing: 2,
    });
    expect(await postRow(fixture.p1)).toBeUndefined();
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'post', postId: fixture.p1, uploadIds: [] },
    ]);
  });

  it('keeps a deleting user deleting', async () => {
    const fixture = await buildFixture();
    await writeDeletion(fixture.a, atAfter(fixture, 1));
    const suspendedAt = atAfter(fixture, 2);
    await writeModeration(suspension(fixture.a, 'spam', suspendedAt));

    await reconcile(fixture);

    const a = await userRow(fixture.a);
    expect(a).toMatchObject({ status: 'deleting', suspendedReason: 'spam' });
    expect(a?.suspendedAt?.toISOString()).toBe(suspendedAt);
    expect(await peekQueue('account.delete')).toHaveLength(1);
  });

  it('an under-18 suspension also deletes', async () => {
    const fixture = await buildFixture();
    const at = atAfter(fixture, 1);
    await writeModeration(suspension(fixture.c, 'under_18', at));

    const report = await reconcile(fixture);

    expect(report.moderation.applied).toBe(1);
    const c = await userRow(fixture.c);
    expect(c).toMatchObject({ status: 'deleting', suspendedReason: 'under_18', under13: false });
    expect(c?.deletionRequestedAt?.toISOString()).toBe(at);
    expect(c?.suspendedAt?.toISOString()).toBe(at);
    expect(await sessionCount(fixture.c)).toBe(0);
    const queued = await peekQueue('account.delete');
    expect(queued.map((job) => job.data)).toEqual([{ userId: fixture.c, skipDeferral: false }]);
    expect(await auditRows()).toHaveLength(1);
  });

  // A backup from before the finding: the replay entry is all that carries it.
  it('an under-13 suspension deletes and keeps nothing', async () => {
    const fixture = await buildFixture();
    const post = await insertPost(getTestDb(), { authorId: fixture.c });
    await insertReport(getTestDb(), { targetType: 'post', targetId: post.id });
    await writeModeration({
      ...suspension(fixture.c, 'under_18', atAfter(fixture, 1)),
      under13: true,
    });

    const report = await reconcile(fixture);

    expect(report.invalidEntries).toBe(0);
    expect(report.moderation.applied).toBe(1);
    const c = await userRow(fixture.c);
    expect(c).toMatchObject({ status: 'deleting', suspendedReason: 'under_18', under13: true });
    const payload = { userId: fixture.c, skipDeferral: true };
    expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([payload]);
    expect((await reconcile(fixture)).moderation).toMatchObject({ applied: 0, unchanged: 1 });
    expect(await peekQueue('account.delete')).toHaveLength(1);

    expect((await runJob(accountDelete, payload)).outcome).toBe('completed');
    expect(await userRow(fixture.c)).toBeUndefined();
    expect(await postRow(post.id)).toBeUndefined();
  });

  // The reason decides how long the identity stays banned, and only that of age ends.
  it.each(['active', 'suspended', 'deleting'] as const)(
    'an under-18 suspension keeps the reason of the one before it when the backup has the account as %s',
    async (status) => {
      const fixture = await buildFixture();
      const inBackup = new Date(fixture.since.getTime() - MINUTE_MS);
      const first = status === 'active' ? new Date(atAfter(fixture, 1)) : inBackup;
      if (status === 'active') {
        await writeModeration(suspension(fixture.c, 'spam', first.toISOString()));
      } else {
        await getTestDb()
          .update(users)
          .set({
            status,
            suspendedAt: first,
            suspendedReason: 'spam',
            ...(status === 'deleting' ? { deletionRequestedAt: first } : {}),
          })
          .where(eq(users.id, fixture.c));
      }
      await writeModeration({
        ...suspension(fixture.c, 'under_18', atAfter(fixture, 2)),
        under13: true,
      });

      const report = await reconcile(fixture);

      expect(report.moderation).toMatchObject({ unchanged: 0, targetMissing: 0 });
      expect(await userRow(fixture.c)).toMatchObject({
        status: 'deleting',
        deletionRequestedAt: status === 'deleting' ? first : new Date(atAfter(fixture, 2)),
        suspendedAt: first,
        suspendedReason: 'spam',
        under13: true,
      });
      expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
        { userId: fixture.c, skipDeferral: true },
      ]);
      expect((await reconcile(fixture)).moderation.applied).toBe(0);
      expect(await userRow(fixture.c)).toMatchObject({
        suspendedAt: first,
        suspendedReason: 'spam',
      });
    },
  );

  it('an under-18 suspension takes the place of a late ban, and a later reason that of it', async () => {
    const fixture = await buildFixture();
    const late = new Date(atAfter(fixture, 1));
    await writeModeration({
      ...suspension(fixture.c, 'spam', late.toISOString()),
      lateBan: true,
    });
    const at = atAfter(fixture, 2);
    await writeModeration(suspension(fixture.c, 'under_18', at));

    await reconcile(fixture);

    expect(await userRow(fixture.c)).toMatchObject({
      status: 'deleting',
      suspendedAt: new Date(at),
      suspendedReason: 'under_18',
    });
    await writeModeration(suspension(fixture.c, 'spam', atAfter(fixture, 3)));
    for (let run = 0; run < 2; run += 1) {
      await reconcile(fixture);
      expect(await userRow(fixture.c)).toMatchObject({
        suspendedAt: new Date(atAfter(fixture, 3)),
        suspendedReason: 'spam',
      });
    }
  });

  // The newer account can be another person's: it comes back suspended, never deleted.
  it.each(['active', 'suspended', 'deleting'] as const)(
    'a late ban for under_18 only suspends an account the backup has as %s',
    async (status) => {
      const fixture = await buildFixture();
      const suspendedAt = new Date(fixture.since.getTime() - 60_000);
      if (status !== 'active') {
        await getTestDb()
          .update(users)
          .set({
            status,
            suspendedAt,
            suspendedReason: 'under_18',
            ...(status === 'deleting' ? { deletionRequestedAt: suspendedAt } : {}),
          })
          .where(eq(users.id, fixture.c));
      }
      const at = atAfter(fixture, 1);
      await writeModeration({ ...suspension(fixture.c, 'under_18', at), lateBan: true });

      const report = await reconcile(fixture);

      expect(report.invalidEntries).toBe(0);
      expect(await peekQueue('account.delete')).toEqual([]);
      const c = await userRow(fixture.c);
      if (status === 'deleting') {
        expect(c).toMatchObject({ status, suspendedAt, suspendedReason: 'under_18' });
        return;
      }
      expect(c).toMatchObject({
        status: 'suspended',
        suspendedAt: new Date(at),
        suspendedReason: 'under_18',
        deletionRequestedAt: null,
      });
      // Its own deletion later bans nothing: the audit row says what the suspension is.
      const late = { userId: fixture.c, reason: 'under_18', at: new Date(at) } as const;
      expect(await getTestDb().transaction((tx) => isLateBan(tx, late))).toBe(true);
      expect((await reconcile(fixture)).moderation).toMatchObject({ applied: 0, unchanged: 1 });
    },
  );

  it('an under-13 account whose deletion had finished keeps nothing', async () => {
    const fixture = await buildFixture();
    await writeModeration({
      ...suspension(fixture.c, 'under_18', atAfter(fixture, 1)),
      under13: true,
    });
    await writeDeletion(fixture.c, atAfter(fixture, 2));

    await reconcile(fixture);

    // The deletion entry is replayed first, before the finding is known.
    const queued = await peekQueue('account.delete');
    expect(queued.map((job) => job.data)).toContainEqual({
      userId: fixture.c,
      skipDeferral: true,
    });
  });

  // A backup from after the finding: the restored rows say it, and no entry is replayed for it.
  it.each(['store signal', 'admin'] as const)(
    "a deletion of a %s's under-13 account in the backup keeps nothing",
    async (finder) => {
      const fixture = await buildFixture();
      await getTestDb()
        .update(users)
        .set({
          status: 'deleting',
          suspendedAt: new Date(),
          suspendedReason: 'under_18',
          deletionRequestedAt: new Date(),
          ...(finder === 'store signal' ? { under13: true } : {}),
        })
        .where(eq(users.id, fixture.c));
      if (finder === 'admin') {
        await insertAdminAction(getTestDb(), {
          action: 'user.suspend',
          target: { type: 'user', id: fixture.c, reason: 'under_18', under_13: true },
        });
      }
      await writeDeletion(fixture.c, atAfter(fixture, 1));

      expect((await reconcile(fixture)).deletions.alreadyDeleting).toBe(1);
      expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
        { userId: fixture.c, skipDeferral: true },
      ]);
    },
  );

  it('copies a missing object back and removes a post whose object is gone', async () => {
    const fixture = await buildFixture();
    const media = await getTestBucket('media');
    const p1Before = await postRow(fixture.p1);

    const report = await reconcile(fixture, { target: 'live' });

    expect(report.media).toEqual({
      rows: 3,
      objects: 6,
      missing: 2,
      copiedBack: 1,
      copyBackSkipped: 0,
      postsRemoved: 1,
    });
    expect(await headObject(media, fixture.p2Missing)).not.toBeNull();
    expect((await postRow(fixture.p2))?.status).toBe('live');
    const p3 = await postRow(fixture.p3);
    expect(p3?.status).toBe('removed');
    expect(p3?.removedAt).not.toBeNull();
    expect(await postRow(fixture.p1)).toEqual(p1Before);
    // Step 4 writes no audit row.
    expect(await auditRows()).toEqual([]);
  });

  it('report-only changes nothing', async () => {
    const fixture = await buildFixture();
    await writeAllEntries(fixture);
    const before = await snapshot(fixture);

    const dry = await reconcile(fixture, { apply: false });

    expect(await snapshot(fixture)).toEqual(before);
    const wet = await reconcile(fixture, { apply: true });
    expect({ ...dry, apply: true }).toEqual(wet);
    expect(wet.deletions.applied).toBe(1);
    expect(wet.moderation.applied).toBe(5);
    expect(wet.media).toMatchObject({ copiedBack: 1, postsRemoved: 1 });
  });

  it('a second run changes nothing', async () => {
    const fixture = await buildFixture();
    await writeAllEntries(fixture);

    await reconcile(fixture, { apply: true });
    const afterFirst = await snapshot(fixture);
    const second = await reconcile(fixture, { apply: true });

    expect(second.deletions.applied).toBe(0);
    expect(second.deletions.alreadyDeleting).toBe(1);
    expect(second.moderation.applied).toBe(0);
    expect(second.media.copiedBack).toBe(0);
    expect(second.media.postsRemoved).toBe(0);
    expect(await snapshot(fixture)).toEqual(afterFirst);
    const queued = await peekQueue('account.delete');
    expect(
      queued.filter((job) => (job.data as { userId: string }).userId === fixture.a),
    ).toHaveLength(1);
  });

  it('ends the sessions again that had ended, and says of each what was said', async () => {
    const fixture = await buildFixture();
    const db = getTestDb();
    const person = await insertUser(db);
    const [closed, left, going] = [
      await insertSessionRow(db, { userId: person.id }),
      await insertSessionRow(db, { userId: person.id }),
      await insertSessionRow(db, { userId: person.id }),
    ];
    const backups = await getTestBucket('backups');
    const write = (tokenHash: string, isClosed: boolean, minutes: number) =>
      writeReplayEntry(backups, 'replay/sessions', newId(), {
        v: 1,
        kind: 'session_ended',
        tokenHash,
        isClosed,
        at: atAfter(fixture, minutes),
      });
    const unknown = { closed: 'e'.repeat(64), left: 'f'.repeat(64) };
    await write(closed.tokenHash, true, 1);
    await write(left.tokenHash, false, 2);
    // Of sessions that began after the backup nothing is here but this.
    await write(unknown.closed, true, 3);
    await write(unknown.left, false, 4);

    const dry = await reconcile(fixture, { apply: false });
    expect(await sessionCount(person.id)).toBe(3);
    expect(await db.$count(closedSessions)).toBe(0);
    const wet = await reconcile(fixture);
    expect(wet.sessions).toEqual({ entries: 4, applied: 3, unchanged: 1 });
    expect(dry.sessions).toEqual(wet.sessions);
    const rows = await db.select().from(sessions).where(eq(sessions.userId, person.id));
    expect(rows.map(({ id }) => id)).toEqual([going.id]);
    const remembered = await db
      .select()
      .from(closedSessions)
      .orderBy(asc(closedSessions.tokenHash));
    // Only what the person closed is told to a device, for it erases what it has then.
    expect(remembered.map(({ tokenHash }) => tokenHash).sort()).toEqual(
      [closed.tokenHash, unknown.closed].sort(),
    );
    expect(remembered.find(({ tokenHash }) => tokenHash === closed.tokenHash)?.expiresAt).toEqual(
      closed.expiresAt,
    );

    const again = await reconcile(fixture);
    expect(again.sessions).toEqual({ entries: 4, applied: 0, unchanged: 4 });
    expect(await db.select().from(closedSessions).orderBy(asc(closedSessions.tokenHash))).toEqual(
      remembered,
    );
  });

  it('says after a restore too that a way to sign in was taken off, so that the chats stay', async () => {
    const fixture = await buildFixture();
    const db = getTestDb();
    const person = await insertUser(db);
    const { tokenHash } = await insertSessionRow(db, { userId: person.id });
    const later = 'd'.repeat(64);
    const backups = await getTestBucket('backups');
    for (const [hash, minutes] of [
      [tokenHash, 1],
      [later, 2],
    ] as const) {
      await writeReplayEntry(backups, 'replay/sessions', newId(), {
        ...{ v: 1, kind: 'session_ended', tokenHash: hash, isClosed: true },
        ...{ reason: 'way_in_removed', at: atAfter(fixture, minutes) },
      });
    }
    await reconcile(fixture);
    const rows = await db.select().from(closedSessions).orderBy(asc(closedSessions.tokenHash));
    expect(rows.map((row) => [row.tokenHash, row.reason]).sort()).toEqual(
      [tokenHash, later].sort().map((hash) => [hash, 'way_in_removed']),
    );
  });

  it('closes no session of its own accord: a deletion that is replayed tells no device', async () => {
    const fixture = await buildFixture();
    await writeAllEntries(fixture);
    await reconcile(fixture);
    expect(await sessionCount(fixture.a)).toBe(0);
    expect(await sessionCount(fixture.c)).toBe(0);
    expect(await getTestDb().$count(closedSessions)).toBe(0);
  });

  it('a scratch target copies nothing into the bucket', async () => {
    const fixture = await buildFixture();
    const media = await getTestBucket('media');

    const report = await reconcile(fixture, { target: 'scratch', apply: true });

    expect(report.media).toMatchObject({ copiedBack: 0, copyBackSkipped: 1, postsRemoved: 1 });
    expect(await headObject(media, fixture.p2Missing)).toBeNull();
    expect((await postRow(fixture.p3))?.status).toBe('removed');
  });

  it('opens what was in use since a backup from before it was opened, and leaves the rest', async () => {
    const db = getTestDb();
    const parts = ['protected_chats', 'protected_files', 'protected_groups'];
    const on = async () =>
      (
        await db.execute<{ key: string }>(
          sql`select key from app_flags where key = any(${sql.param(parts)}::text[]) and enabled order by key`,
          'objects',
        )
      ).map(({ key }) => key);
    const testBoss = await boss();
    const store = createReconcileStore({
      ...{ db, boss: testBoss, enqueue: createEnqueue(testBoss), checks: fakeSignatureChecks },
    });
    expect(await on()).toEqual([]);
    expect(await store.openUsedParts({ chats: false, files: false })).toEqual({
      ...{ protected_chats: 'off', protected_files: 'off', protected_groups: 'not_known' },
    });
    expect(await on()).toEqual([]);
    expect(await store.openUsedParts({ chats: true, files: false })).toEqual({
      ...{ protected_chats: 'turned_on', protected_files: 'off', protected_groups: 'not_known' },
    });
    expect(await on()).toEqual(['protected_chats']);
    await db.execute(sql`update app_flags set enabled = true where key = 'protected_groups'`);
    expect(await store.openUsedParts({ chats: true, files: true })).toEqual({
      ...{ protected_chats: 'on', protected_files: 'turned_on', protected_groups: 'on' },
    });
    expect(await on()).toEqual(parts);
  });

  it('the output names nobody', async () => {
    const fixture = await buildFixture();
    await writeAllEntries(fixture);

    await reconcile(fixture, { apply: true });

    const lines = captureLogs().lines.map((line) => line.raw);
    expect(lines.some((line) => line.includes('reconcile.done'))).toBe(true);
    const markers = [
      fixture.a,
      fixture.b,
      fixture.c,
      fixture.aEmail,
      fixture.p1,
      fixture.p2,
      fixture.p3,
      fixture.k,
      fixture.r,
      ...fixture.p1Keys,
      fixture.p2Missing,
      fixture.p3Missing,
    ];
    for (const marker of markers) {
      expect(marker).not.toBe('');
      expect(
        lines.some((line) => line.includes(marker)),
        marker,
      ).toBe(false);
    }
  });
});
