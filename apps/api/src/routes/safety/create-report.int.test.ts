import {
  candidacies,
  comments,
  eraseComment,
  moderationFlags,
  posts,
  readReportedProfile,
  reports,
  users,
} from '@citizenrun/db';
import type { ReportedProfile } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBlock,
  insertCandidacy,
  insertComment,
  insertConversation,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertMessage,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertRateCounter,
  insertReport,
  insertUser,
  itWithFeedOpen,
  makeReport,
} from '@citizenrun/db/testing';
import {
  CreateReportResponseSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FeedPageSchema,
  LIMITS,
  REPORT_REASONS,
  candidacyItemKey,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode, ReportReason } from '@citizenrun/shared';
import { avatarKeys } from '@citizenrun/shared/storage';
import { slideDesign } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { duringChange } from '../../testing/held-writes.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-SAFE-01: TEST-reports, TEST-api-SAFE, CTL-50 and CTL-74 for POST /v1/reports.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// report.create: 10 a minute per user.
const REPORTS_PER_MINUTE = 10;
// TEST-NET-3 addresses (RFC 5737), one per reporter where a case needs distinct addresses.
const ADDRESSES = ['203.0.113.21', '203.0.113.22', '203.0.113.23', '203.0.113.24'] as const;
const LONG_TIMEOUT_MS = 120_000;

let testApp: TestApp;

beforeAll(async () => {
  // The template's partitions are from the day it was built; the feed read writes to both.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

/** A finished user `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
async function member(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Member> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { id: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

type Body = { targetType: string; targetId: string; reason: string; note?: string | null };

function report(body: unknown, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post('/v1/reports', { ...options, body });
}

async function created(response: TestResponse): Promise<string> {
  expect(response.status).toBe(201);
  return CreateReportResponseSchema.parse(await response.json()).id;
}

function onPost(postId: string, reason: ReportReason = 'spam'): Body {
  return { targetType: 'post', targetId: postId, reason };
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function reportRows(reporterId: string) {
  return testApp.deps.db.select().from(reports).where(eq(reports.reporterId, reporterId));
}

async function postStatus(postId: string): Promise<string | undefined> {
  const [row] = await testApp.deps.db
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, postId));
  return row?.status;
}

/** The payloads of a queue's jobs that name `id`. */
async function jobsNaming(name: 'notify.event' | 'moderate.text', id: string): Promise<unknown[]> {
  const jobs = await queuedJobs(testApp.deps.db, name);
  return jobs.map((job) => job.data).filter((data) => JSON.stringify(data).includes(id));
}

/** Three established reporters at three addresses report the post; returns the report ids. */
async function threeReports(postId: string, reasons: readonly ReportReason[]): Promise<string[]> {
  const ids: string[] = [];
  for (const [index, reason] of reasons.entries()) {
    const reporter = await member();
    ids.push(
      await created(
        await report(onPost(postId, reason), {
          auth: reporter.auth,
          ip: ADDRESSES[index] ?? ADDRESSES[0],
        }),
      ),
    );
  }
  return ids;
}

describe('POST /v1/reports', () => {
  itWithFeedOpen('ok', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const id = await created(await report(onPost(post.id), { auth: viewer.auth }));
    expect(id).toMatch(UUID_PATTERN);
    const rows = await reportRows(viewer.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id,
      targetType: 'post',
      targetId: post.id,
      reason: 'spam',
      note: null,
      context: null,
      countsTowardHide: true,
      status: 'open',
    });
    expect(rows[0]?.createdAt.toISOString()).toBe(testApp.deps.clock.now().toISOString());
  });

  itWithFeedOpen('rejects invalid input', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const cases: [unknown, string][] = [
      [{ targetId: post.id, reason: 'spam' }, 'targetType'],
      [{ targetType: 'post', targetId: 'nope', reason: 'spam' }, 'targetId'],
      [{ targetType: 'post', targetId: post.id, reason: 'rude' }, 'reason'],
      [{ targetType: 'post', targetId: post.id }, 'reason'],
      [
        {
          targetType: 'post',
          targetId: post.id,
          reason: 'spam',
          note: 'n'.repeat(LIMITS.reportNoteChars + 1),
        },
        'note',
      ],
    ];
    for (const [body, field] of cases) {
      const response = await report(body, { auth: viewer.auth });
      expect(response.status).toBe(400);
      const parsed: { error: { code: string; fields: Record<string, string> } } =
        await response.json();
      expect(parsed.error.code).toBe('invalid_request');
      expect(Object.keys(parsed.error.fields)).toContain(field);
    }
    expect(await reportRows(viewer.id)).toHaveLength(0);
    const extra = await report(
      { ...onPost(post.id), status: 'actioned', context: { x: 1 } },
      {
        auth: viewer.auth,
      },
    );
    await created(extra);
    expect((await reportRows(viewer.id))[0]).toMatchObject({ status: 'open', context: null });
  });

  itWithFeedOpen('envelope on every error', async () => {
    const viewer = await member();
    const own = await insertPost(testApp.deps.db, { authorId: viewer.id });
    await expectEnvelope(await report(onPost(own.id)), 'unauthenticated');
    await expectEnvelope(await report({}, { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await report(onPost(UNKNOWN_ID), { auth: viewer.auth }), 'not_found');
    await expectEnvelope(await report(onPost(own.id), { auth: viewer.auth }), 'cannot_report_self');
  });

  it('requires a session', async () => {
    const post = await insertPost(testApp.deps.db);
    await expectEnvelope(await report(onPost(post.id)), 'unauthenticated');
    const now = testApp.deps.clock.now();
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await report(onPost(post.id), { auth: expired }), 'unauthenticated');
    expect(await reportRows(row.id)).toHaveLength(0);
  });

  itWithFeedOpen('checks origin on cookie writes', async () => {
    const post = await insertPost(testApp.deps.db);
    const viewer = await member(30 * DAY_MS, {}, 'cookie');
    const body = onPost(post.id);
    await expectEnvelope(
      await report(body, { auth: viewer.auth, origin: null }),
      'origin_rejected',
    );
    await expectEnvelope(
      await report(body, { auth: viewer.auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await report(body, { auth: viewer.auth, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await reportRows(viewer.id)).toHaveLength(0);
    await created(await report(body, { auth: viewer.auth }));
    const bearer = await member();
    await created(await report(body, { auth: bearer.auth, origin: null }));
  });

  itWithFeedOpen('suspended accounts cannot write', async () => {
    const post = await insertPost(testApp.deps.db);
    const viewer = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await report(onPost(post.id), { auth: viewer.auth }), 'account_suspended');
    expect(await reportRows(viewer.id)).toHaveLength(0);
    const read = await testApp.request.get(`/v1/posts/${post.id}/comments`, { auth: viewer.auth });
    expect(read.status).toBe(200);
  });

  itWithFeedOpen('hides what the viewer may not see', async () => {
    const viewer = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: blocked.id });
    const missing = await (await report(onPost(UNKNOWN_ID), { auth: viewer.auth })).text();
    const unseen: Body[] = [
      onPost((await insertPost(testApp.deps.db, { status: 'held' })).id),
      onPost((await insertPost(testApp.deps.db, { authorId: blocked.id })).id),
      {
        targetType: 'comment',
        targetId: (await insertComment(testApp.deps.db, { status: 'pending' })).id,
        reason: 'spam',
      },
      { targetType: 'user', targetId: blocked.id, reason: 'spam' },
      {
        targetType: 'person',
        targetId: (await insertPerson(testApp.deps.db, { rosterOnly: true })).id,
        reason: 'spam',
      },
      {
        targetType: 'declaration',
        targetId: (await insertDeclaration(testApp.deps.db)).id,
        reason: 'spam',
      },
    ];
    for (const body of unseen) {
      const response = await report(body, { auth: viewer.auth });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(missing);
    }
    expect(await reportRows(viewer.id)).toHaveLength(0);
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:report:1m`,
      windowStart,
      count: REPORTS_PER_MINUTE,
    });
    const response = await report(onPost(post.id), { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await reportRows(viewer.id)).toHaveLength(0);
  });

  itWithFeedOpen('repeat is safe', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const first = await created(await report(onPost(post.id), { auth: viewer.auth }));
    for (let call = 0; call < 2; call += 1) {
      const again = await report(onPost(post.id, 'harassment'), { auth: viewer.auth });
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual({ id: first });
    }
    expect(await reportRows(viewer.id)).toHaveLength(1);
    expect(await jobsNaming('moderate.text', post.id)).toHaveLength(1);
  });

  itWithFeedOpen('each reason of 02 is accepted', async () => {
    const reporters = [await member(), await member()];
    for (const [index, reason] of REPORT_REASONS.entries()) {
      const post = await insertPost(testApp.deps.db);
      const reporter = reporters[index % reporters.length];
      if (reporter === undefined) {
        throw new Error('No reporter.');
      }
      const id = await created(await report(onPost(post.id, reason), { auth: reporter.auth }));
      const [row] = await testApp.deps.db.select().from(reports).where(eq(reports.id, id));
      expect(row?.reason).toBe(reason);
    }
    expect(REPORT_REASONS).toHaveLength(14);
  });

  itWithFeedOpen('a report creates one open row and a repeat returns the same id', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const first = await created(await report(onPost(post.id), { auth: viewer.auth }));
    const again = await report(onPost(post.id), { auth: viewer.auth });
    expect(again.status).toBe(200);
    expect(CreateReportResponseSchema.parse(await again.json()).id).toBe(first);
    const rows = await reportRows(viewer.id);
    expect(rows.map((row) => [row.id, row.status])).toEqual([[first, 'open']]);
  });

  itWithFeedOpen('the 21st report in 24 hours is 429', async () => {
    const viewer = await member();
    const now = testApp.deps.clock.now();
    const oldest = new Date(now.getTime() - 23 * HOUR_MS);
    await testApp.deps.db.insert(reports).values(
      Array.from({ length: LIMITS.reportsPerDay }, (_, index) =>
        makeReport({
          reporterId: viewer.id,
          targetId: newId(),
          createdAt: new Date(oldest.getTime() + index * SECOND_MS),
        }),
      ),
    );
    const post = await insertPost(testApp.deps.db);
    const response = await report(onPost(post.id), { auth: viewer.auth });
    await expectEnvelope(response, 'daily_limit_reached');
    const wait = Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(wait));
    expect(await reportRows(viewer.id)).toHaveLength(LIMITS.reportsPerDay);
  });

  itWithFeedOpen(
    "reporting one's own post, comment, profile, claimed person or declaration is 422 cannot_report_self",
    async () => {
      const viewer = await member();
      const own: Body[] = [
        onPost((await insertPost(testApp.deps.db, { authorId: viewer.id })).id),
        {
          targetType: 'comment',
          targetId: (await insertComment(testApp.deps.db, { authorId: viewer.id })).id,
          reason: 'spam',
        },
        { targetType: 'user', targetId: viewer.id, reason: 'impersonation' },
        {
          targetType: 'person',
          targetId: (await insertPerson(testApp.deps.db, { claimedBy: viewer.id })).id,
          reason: 'impersonation',
        },
        {
          targetType: 'declaration',
          targetId: (await insertDeclaration(testApp.deps.db, { userId: viewer.id, public: true }))
            .id,
          reason: 'other',
        },
      ];
      for (const body of own) {
        await expectEnvelope(await report(body, { auth: viewer.auth }), 'cannot_report_self');
      }
      expect(await reportRows(viewer.id)).toHaveLength(0);
      const other = await member();
      for (const body of own) {
        await created(await report(body, { auth: other.auth }));
      }
    },
  );

  it('a report waits for a deletion of the comment, and then finds nothing to report', async () => {
    const author = await member();
    const post = await insertPost(testApp.deps.db, { authorId: author.id });
    const comment = await insertComment(testApp.deps.db, { postId: post.id });
    const response = await duringChange(
      (tx) => eraseComment(tx, comment),
      () =>
        report(
          { targetType: 'comment', targetId: comment.id, reason: 'spam' },
          { auth: author.auth },
        ),
    );
    await expectEnvelope(response, 'not_found');
    expect(await reportRows(author.id)).toHaveLength(0);
  });

  itWithFeedOpen('a report waits for a deletion of the post too', async () => {
    const reporter = await member();
    const post = await insertPost(testApp.deps.db);
    const response = await duringChange(
      (tx) => tx.delete(posts).where(eq(posts.id, post.id)),
      () => report(onPost(post.id), { auth: reporter.auth }),
    );
    await expectEnvelope(response, 'not_found');
    expect(await reportRows(reporter.id)).toHaveLength(0);
  });

  itWithFeedOpen('takes the reporter before the item, as a deletion does', async () => {
    const reporter = await member();
    const post = await insertPost(testApp.deps.db);
    const response = await duringChange(
      // The reporter wrote below the post, say.
      (tx) => tx.execute(sql`select 1 from users where id = ${reporter.id}::uuid for share`),
      () => report(onPost(post.id), { auth: reporter.auth }),
      (tx) => tx.execute(sql`select 1 from posts where id = ${post.id}::uuid for update`),
    );
    expect(response.status).toBe(201);
  });

  itWithFeedOpen('a post the reporter cannot see is 404', async () => {
    const viewer = await member();
    const blocker = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    for (const post of [
      await insertPost(testApp.deps.db, { status: 'held' }),
      await insertPost(testApp.deps.db, { status: 'removed' }),
      await insertPost(testApp.deps.db, { authorId: blocker.id }),
    ]) {
      await expectEnvelope(await report(onPost(post.id), { auth: viewer.auth }), 'not_found');
    }
    expect(await reportRows(viewer.id)).toHaveLength(0);
  });

  it('a candidacy report creates one open row and a repeat returns it', async () => {
    const viewer = await member();
    const candidacy = await insertCandidacy(testApp.deps.db);
    const body = { targetType: 'candidacy', targetId: candidacy.id, reason: 'voting_misinfo' };
    const id = await created(await report(body, { auth: viewer.auth }));
    const repeat = await report(body, { auth: viewer.auth });
    expect(repeat.status).toBe(200);
    expect(CreateReportResponseSchema.parse(await repeat.json()).id).toBe(id);
    expect(await reportRows(viewer.id)).toMatchObject([
      { id, targetType: 'candidacy', targetId: candidacy.id, status: 'open' },
    ]);
  });

  it('an unknown candidacy id gets 404', async () => {
    const viewer = await member();
    await expectEnvelope(
      await report(
        { targetType: 'candidacy', targetId: UNKNOWN_ID, reason: 'spam' },
        { auth: viewer.auth },
      ),
      'not_found',
    );
    expect(await reportRows(viewer.id)).toHaveLength(0);
  });

  it('a candidacy report holds nothing and enqueues no moderate.text job', async () => {
    const { db } = testApp.deps;
    const candidacy = await insertCandidacy(db);
    // Three counting reports from three addresses: enough to hold a post, nothing for a candidacy.
    for (const [index, reason] of (['spam', 'impersonation', 'other'] as const).entries()) {
      const reporter = await member();
      await created(
        await report(
          { targetType: 'candidacy', targetId: candidacy.id, reason },
          { auth: reporter.auth, ip: ADDRESSES[index] ?? ADDRESSES[0] },
        ),
      );
    }
    expect(await queuedJobs(db, 'moderate.text')).toHaveLength(0);
    expect(await queuedJobs(db, 'notify.event')).toHaveLength(0);
    expect(await db.select().from(moderationFlags)).toHaveLength(0);
    const [row] = await db.select().from(candidacies).where(eq(candidacies.id, candidacy.id));
    expect(row?.status).toBe(candidacy.status);
  });

  it('a threat report on a candidacy alerts admins at once', async () => {
    const reporter = await member();
    const candidacy = await insertCandidacy(testApp.deps.db);
    const id = await created(
      await report(
        { targetType: 'candidacy', targetId: candidacy.id, reason: 'threat' },
        { auth: reporter.auth },
      ),
    );
    const alerts = (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
    expect(alerts).toEqual([
      { event: 'admin_alert', kind: 'threat_report', subjectType: 'report', subjectId: id },
    ]);
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toHaveLength(0);
  });

  itWithFeedOpen(
    'a candidacy report pulls the new-filing card until it is dismissed',
    async () => {
      const { db } = testApp.deps;
      // An office of a state with no state_rules row, followed by the viewer: it gets no office
      // card that would take its one place in the snapshot (L-feed-pace).
      const jurisdiction = await insertJurisdiction(db, { state: 'ZW' });
      const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
      const office = await insertOffice(db, {
        jurisdictionId: jurisdiction.id,
        districtId: district.id,
      });
      const election = await insertElection(db, { officeId: office.id });
      const candidacy = await insertCandidacy(db, {
        electionId: election.id,
        createdAt: new Date(testApp.deps.clock.now().getTime() - DAY_MS),
      });
      const viewer = await member();
      await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: office.id });
      const key = candidacyItemKey(candidacy.id);
      async function cardKeys(query: Record<string, string> = {}): Promise<string[]> {
        const response = await testApp.request.get('/v1/feed', {
          auth: viewer.auth,
          query: { limit: '30', ...query },
        });
        const text = await response.text();
        expect(response.status, text).toBe(200);
        return FeedPageSchema.parse(JSON.parse(text)).items.map((item) => item.key);
      }

      // Before: the card is served.
      expect(await cardKeys({ refresh: '1' })).toContain(key);

      // During: the open report pulls it from the same snapshot.
      const reporter = await member();
      const reportId = await created(
        await report(
          { targetType: 'candidacy', targetId: candidacy.id, reason: 'voting_misinfo' },
          { auth: reporter.auth },
        ),
      );
      expect(await cardKeys()).not.toContain(key);

      // After: a dismissed report lets it back.
      await db
        .update(reports)
        .set({ status: 'dismissed', decidedAt: testApp.deps.clock.now() })
        .where(eq(reports.id, reportId));
      expect(await cardKeys()).toContain(key);
    },
    LONG_TIMEOUT_MS,
  );

  it('message and conversation targets are accepted', async () => {
    const viewer = await member();
    const other = await member();
    const conversation = await insertConversation(testApp.deps.db, {
      users: [viewer.id, other.id],
    });
    const message = await insertMessage(testApp.deps.db, {
      conversationId: conversation.id,
      senderId: other.id,
      createdAt: new Date(testApp.deps.clock.now().getTime() - MINUTE_MS),
    });
    const byMessage = await created(
      await report(
        { targetType: 'message', targetId: message.id, reason: 'harassment' },
        { auth: viewer.auth },
      ),
    );
    const byConversation = await created(
      await report(
        { targetType: 'conversation', targetId: conversation.id, reason: 'spam' },
        { auth: viewer.auth },
      ),
    );
    const rows = await reportRows(viewer.id);
    expect(
      rows
        .map((row) => ({ id: row.id, type: row.targetType, target: row.targetId }))
        .sort((x, y) => x.type.localeCompare(y.type)),
    ).toEqual([
      { id: byConversation, type: 'conversation', target: message.id },
      { id: byMessage, type: 'message', target: message.id },
    ]);
    for (const row of rows) {
      expect(row.status).toBe('open');
      expect(row.context).not.toBeNull();
    }
  });

  it('the 21st report in a day still gives 429 for a message target', async () => {
    const viewer = await member();
    const other = await member();
    const conversation = await insertConversation(testApp.deps.db, {
      users: [viewer.id, other.id],
    });
    const message = await insertMessage(testApp.deps.db, {
      conversationId: conversation.id,
      senderId: other.id,
      createdAt: new Date(testApp.deps.clock.now().getTime() - MINUTE_MS),
    });
    const oldest = new Date(testApp.deps.clock.now().getTime() - 23 * HOUR_MS);
    await testApp.deps.db.insert(reports).values(
      Array.from({ length: LIMITS.reportsPerDay }, (_, index) =>
        makeReport({
          reporterId: viewer.id,
          targetId: newId(),
          createdAt: new Date(oldest.getTime() + index * SECOND_MS),
        }),
      ),
    );
    for (const body of [
      { targetType: 'message', targetId: message.id, reason: 'spam' },
      { targetType: 'conversation', targetId: conversation.id, reason: 'spam' },
    ]) {
      const response = await report(body, { auth: viewer.auth });
      await expectEnvelope(response, 'daily_limit_reached');
      expect(response.headers.get('retry-after')).not.toBeNull();
    }
    expect(await reportRows(viewer.id)).toHaveLength(LIMITS.reportsPerDay);
  });

  itWithFeedOpen('three reports from three users at three addresses hold a live post', async () => {
    const post = await insertPost(testApp.deps.db);
    const [, , third] = await threeReports(post.id, ['harassment', 'spam', 'violence']);
    expect(await postStatus(post.id)).toBe('held');
    const flags = await testApp.deps.db
      .select()
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, post.id));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      targetType: 'post',
      source: 'reports',
      label: 'violence',
      field: 'caption',
      verdict: 'hold',
    });
    expect(await jobsNaming('notify.event', post.id)).toEqual([
      { event: 'admin_alert', kind: 'auto_hidden', subjectType: 'post', subjectId: post.id },
    ]);
    expect(third).toMatch(UUID_PATTERN);
    const hashes = (
      await testApp.deps.db.select().from(reports).where(eq(reports.targetId, post.id))
    ).map((row) => row.reporterAddrHash);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  itWithFeedOpen('three reports from one address do not hide', async () => {
    const post = await insertPost(testApp.deps.db);
    for (let index = 0; index < 3; index += 1) {
      const reporter = await member();
      await created(await report(onPost(post.id), { auth: reporter.auth, ip: ADDRESSES[0] }));
    }
    expect(await postStatus(post.id)).toBe('live');
    const rows = await testApp.deps.db.select().from(reports).where(eq(reports.targetId, post.id));
    expect(rows.every((row) => row.countsTowardHide)).toBe(true);
    expect(new Set(rows.map((row) => row.reporterAddrHash)).size).toBe(1);
  });

  itWithFeedOpen('a 6-day-old reporter does not count', async () => {
    const post = await insertPost(testApp.deps.db);
    for (const ip of [ADDRESSES[0], ADDRESSES[1]]) {
      const reporter = await member();
      await created(await report(onPost(post.id), { auth: reporter.auth, ip }));
    }
    const young = await member(6 * DAY_MS);
    const id = await created(await report(onPost(post.id), { auth: young.auth, ip: ADDRESSES[2] }));
    const [row] = await testApp.deps.db.select().from(reports).where(eq(reports.id, id));
    expect(row?.countsTowardHide).toBe(false);
    expect(await postStatus(post.id)).toBe('live');
  });

  itWithFeedOpen('a reporter with three dismissals in 30 days does not count', async () => {
    const post = await insertPost(testApp.deps.db);
    const serial = await member();
    for (let index = 0; index < 3; index += 1) {
      await insertReport(testApp.deps.db, {
        reporterId: serial.id,
        status: 'dismissed',
        decidedAt: new Date(testApp.deps.clock.now().getTime() - 10 * DAY_MS),
      });
    }
    for (const ip of [ADDRESSES[0], ADDRESSES[1]]) {
      const reporter = await member();
      await created(await report(onPost(post.id), { auth: reporter.auth, ip }));
    }
    const id = await created(
      await report(onPost(post.id), { auth: serial.auth, ip: ADDRESSES[2] }),
    );
    const [row] = await testApp.deps.db.select().from(reports).where(eq(reports.id, id));
    expect(row?.countsTowardHide).toBe(false);
    expect(await postStatus(post.id)).toBe('live');

    const lapsed = await member();
    for (let index = 0; index < 3; index += 1) {
      await insertReport(testApp.deps.db, {
        reporterId: lapsed.id,
        status: 'dismissed',
        decidedAt: new Date(testApp.deps.clock.now().getTime() - 31 * DAY_MS),
      });
    }
    const other = await insertPost(testApp.deps.db);
    const counted = await created(await report(onPost(other.id), { auth: lapsed.auth }));
    const [kept] = await testApp.deps.db.select().from(reports).where(eq(reports.id, counted));
    expect(kept?.countsTowardHide).toBe(true);
  });

  itWithFeedOpen('one child_safety report on media hides it', async () => {
    const reporter = await member();
    const post = await insertPost(testApp.deps.db);
    await insertPostMedia(testApp.deps.db, { postId: post.id });
    const id = await created(
      await report(onPost(post.id, 'child_safety'), { auth: reporter.auth }),
    );
    expect(await postStatus(post.id)).toBe('held');
    const alerts = await queuedJobs(testApp.deps.db, 'notify.event');
    expect(alerts.map((job) => job.data)).toEqual(
      expect.arrayContaining([
        { event: 'admin_alert', kind: 'auto_hidden', subjectType: 'post', subjectId: post.id },
        { event: 'admin_alert', kind: 'child_safety_report', subjectType: 'report', subjectId: id },
      ]),
    );
  });

  itWithFeedOpen(
    'one intimate_image report on a photo post holds it, and one on a post without media does not',
    async () => {
      const reporter = await member();
      const photo = await insertPost(testApp.deps.db);
      await insertPostMedia(testApp.deps.db, { postId: photo.id });
      const plain = await insertPost(testApp.deps.db);
      await created(await report(onPost(photo.id, 'intimate_image'), { auth: reporter.auth }));
      await created(await report(onPost(plain.id, 'intimate_image'), { auth: reporter.auth }));
      expect(await postStatus(photo.id)).toBe('held');
      expect(await postStatus(plain.id)).toBe('live');
    },
  );

  itWithFeedOpen('a threat report alerts but does not hide', async () => {
    const reporter = await member();
    const post = await insertPost(testApp.deps.db);
    const id = await created(await report(onPost(post.id, 'threat'), { auth: reporter.auth }));
    expect(await postStatus(post.id)).toBe('live');
    const alerts = (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
    expect(alerts).toEqual([
      { event: 'admin_alert', kind: 'threat_report', subjectType: 'report', subjectId: id },
    ]);
  });

  itWithFeedOpen(
    'a child_safety report enqueues an admin alert with the report id only',
    async () => {
      const reporter = await member();
      const post = await insertPost(testApp.deps.db);
      const id = await created(
        await report(
          { ...onPost(post.id, 'child_safety'), note: 'Fixture note for the alert case' },
          { auth: reporter.auth },
        ),
      );
      const alerts = (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
      expect(alerts).toEqual([
        { event: 'admin_alert', kind: 'child_safety_report', subjectType: 'report', subjectId: id },
      ]);
      expect(await postStatus(post.id)).toBe('live');
    },
  );

  itWithFeedOpen('a held comment lowers comment_count', async () => {
    const post = await insertPost(testApp.deps.db);
    const comment = await insertComment(testApp.deps.db, { postId: post.id });
    for (const ip of ADDRESSES.slice(0, 3)) {
      const reporter = await member();
      await created(
        await report(
          { targetType: 'comment', targetId: comment.id, reason: 'harassment' },
          { auth: reporter.auth, ip },
        ),
      );
    }
    const [held] = await testApp.deps.db
      .select({ status: comments.status })
      .from(comments)
      .where(eq(comments.id, comment.id));
    expect(held?.status).toBe('held');
    const [counts] = await testApp.deps.db
      .select({ plain: posts.commentCount, ranked: posts.rankedCommentCount })
      .from(posts)
      .where(eq(posts.id, post.id));
    expect(counts).toEqual({ plain: 0, ranked: 0 });
    // The two reports before the hold asked for one screen; the hold asked for none.
    expect(await jobsNaming('moderate.text', comment.id)).toEqual([
      { kind: 'comment', targetId: comment.id, reason: 'report' },
    ]);
  });

  itWithFeedOpen(
    'a reported caption enqueues one screen with reason report, and a second report within 24 hours enqueues none',
    async () => {
      const post = await insertPost(testApp.deps.db);
      const first = await member();
      await created(await report(onPost(post.id), { auth: first.auth, ip: ADDRESSES[0] }));
      expect(await jobsNaming('moderate.text', post.id)).toEqual([
        { kind: 'caption', targetId: post.id, reason: 'report' },
      ]);
      const second = await member();
      await created(await report(onPost(post.id), { auth: second.auth, ip: ADDRESSES[1] }));
      expect(await jobsNaming('moderate.text', post.id)).toHaveLength(1);
      const keys = (await queuedJobs(testApp.deps.db, 'moderate.text')).map(
        (job) => job.singletonKey,
      );
      expect(keys).toEqual([`moderate.text:report:caption:${post.id}`]);

      const captionless = await insertPost(testApp.deps.db, { caption: null });
      await insertPostMedia(testApp.deps.db, { postId: captionless.id });
      await created(await report(onPost(captionless.id), { auth: first.auth }));
      expect(await jobsNaming('moderate.text', captionless.id)).toHaveLength(0);

      // The words of a slide are screened as a caption is.
      const slide = await insertPost(testApp.deps.db, { caption: null });
      await insertPostMedia(testApp.deps.db, { postId: slide.id, slide: slideDesign('Words') });
      await created(await report(onPost(slide.id), { auth: first.auth }));
      expect(await jobsNaming('moderate.text', slide.id)).toEqual([
        { kind: 'caption', targetId: slide.id, reason: 'report' },
      ]);
    },
  );

  describe('the copy of a reported profile', () => {
    const photoOf = (userId: string): string => avatarKeys(userId, newId()).small;

    async function copiesOn(userId: string): Promise<(ReportedProfile | null)[]> {
      const rows = await testApp.deps.db
        .select({ id: reports.id })
        .from(reports)
        .where(eq(reports.targetId, userId))
        .orderBy(reports.id);
      return Promise.all(rows.map(({ id }) => readReportedProfile(testApp.deps.db, id)));
    }

    it('holds what the reporter was shown, and the next report holds what it is by then', async () => {
      const id = newId();
      const shown = {
        name: 'Fixture Before',
        handle: 'fixture_before',
        bio: 'Fixture bio before',
        link: 'https://before.example/',
        avatarKey: photoOf(id),
      };
      await insertUser(testApp.deps.db, { id, ...shown });
      const body = { targetType: 'user', targetId: id, reason: 'harassment' };
      const [first, second] = [await member(), await member()];
      const response = await report(body, { auth: first.auth });
      expect(response.status).toBe(201);
      const answered = await response.text();

      const change = { bio: null, link: null, name: 'Fixture After', avatarKey: null };
      await testApp.deps.db.update(users).set(change).where(eq(users.id, id));
      // Again by the same person: the first one counts.
      expect((await report(body, { auth: first.auth })).status).toBe(200);
      await created(await report(body, { auth: second.auth }));

      const { avatarKey, ...texts } = shown;
      expect(await copiesOn(id)).toEqual([
        { ...texts, avatar_key: avatarKey },
        { name: 'Fixture After', handle: shown.handle, bio: null, link: null, avatar_key: null },
      ]);
      const logged = JSON.stringify(captureLogs().lines.map((line) => line.parsed));
      for (const text of Object.values(shown)) {
        expect(answered).not.toContain(text);
        expect(logged).not.toContain(text);
      }
    });

    it('leaves out a bio and a photo that wait for review', async () => {
      const viewer = await member();
      const id = newId();
      const waiting = { bio: 'Fixture bio', bioHeld: true, avatarPendingKey: photoOf(id) };
      const held = await insertUser(testApp.deps.db, { id, ...waiting });
      const body = { targetType: 'user', targetId: id, reason: 'spam' };
      await created(await report(body, { auth: viewer.auth }));
      expect(await copiesOn(id)).toEqual([
        { name: held.name, handle: held.handle, bio: null, link: null, avatar_key: null },
      ]);
    });

    it('is of the photo that a change under way puts there', async () => {
      const viewer = await member();
      const id = newId();
      await insertUser(testApp.deps.db, { id, avatarKey: photoOf(id) });
      const next = photoOf(id);
      const response = await duringChange(
        async (tx) => {
          await tx.execute(sql`select 1 from users where id = ${id}::uuid for update`);
          await tx.update(users).set({ avatarKey: next }).where(eq(users.id, id));
        },
        () => report({ targetType: 'user', targetId: id, reason: 'spam' }, { auth: viewer.auth }),
      );
      expect(response.status).toBe(201);
      expect((await copiesOn(id)).map((copy) => copy?.avatar_key)).toEqual([next]);
    });

    it('a report on an account that is deleted meanwhile is 404 and leaves nothing', async () => {
      const viewer = await member();
      const gone = await insertUser(testApp.deps.db);
      const response = await duringChange(
        (tx) => tx.delete(users).where(eq(users.id, gone.id)),
        () =>
          report({ targetType: 'user', targetId: gone.id, reason: 'spam' }, { auth: viewer.auth }),
      );
      await expectEnvelope(response, 'not_found');
      expect(await reportRows(viewer.id)).toHaveLength(0);
    });
  });

  it('a reported held bio and a reported person enqueue no screen', async () => {
    const viewer = await member();
    const held = await insertUser(testApp.deps.db, { bio: 'Fixture bio', bioHeld: true });
    const person = await insertPerson(testApp.deps.db);
    await created(
      await report(
        { targetType: 'user', targetId: held.id, reason: 'spam' },
        { auth: viewer.auth },
      ),
    );
    await created(
      await report(
        { targetType: 'person', targetId: person.id, reason: 'impersonation' },
        { auth: viewer.auth },
      ),
    );
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toHaveLength(0);

    const withBio = await insertUser(testApp.deps.db, { bio: 'Fixture bio' });
    await created(
      await report(
        { targetType: 'user', targetId: withBio.id, reason: 'spam' },
        { auth: viewer.auth },
      ),
    );
    expect((await queuedJobs(testApp.deps.db, 'moderate.text')).map((job) => job.data)).toEqual([
      { kind: 'bio', targetId: withBio.id, reason: 'report' },
    ]);
  });

  itWithFeedOpen('the note and the address are stored and never returned', async () => {
    const viewer = await member();
    const post = await insertPost(testApp.deps.db);
    const marker = `report-note-marker-${post.id}`;
    const response = await report(
      { ...onPost(post.id, 'harassment'), note: `Look ‮here ${marker}` },
      { auth: viewer.auth, ip: ADDRESSES[3] },
    );
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(Object.keys(JSON.parse(text) as Record<string, unknown>)).toEqual(['id']);
    expect(text).not.toContain(marker);
    const [row] = await reportRows(viewer.id);
    expect(row?.note).toBe(`Look here ${marker}`);
    expect(row?.reporterAddrHash).toEqual(expect.any(String));
    expect(row?.reporterAddrHash).not.toContain(ADDRESSES[3]);
    expect(text).not.toContain(row?.reporterAddrHash ?? 'none');
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker);
      expect(line.raw).not.toContain(ADDRESSES[3]);
    }
    const jobs = [
      ...(await queuedJobs(testApp.deps.db, 'notify.event')),
      ...(await queuedJobs(testApp.deps.db, 'moderate.text')),
    ];
    expect(JSON.stringify(jobs)).not.toContain(marker);
  });
});
