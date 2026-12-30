import {
  claims,
  comments,
  follows,
  helpOffers,
  likes,
  posts,
  rateLimits,
  reports,
} from '@citizenrun/db';
import {
  idAt,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertUpload,
  insertUser,
  makeComment,
  makeFollow,
  makeLike,
  makePost,
  makeReport,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { LIMITS, newId } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';
import { addressHashOf, checkRateLimitPolicyIn } from './rate-limit.ts';
import type { RateLimitPolicyTable } from './rate-limit.ts';
import { addrKey, readWindow, userKey } from './rate-limit-store.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-rate-limits (D-240): the db store through POST /v1/client-errors, whose user rule allows 20
// a minute in rate_limits and whose ip rule allows 20 a minute in memory, 10 per replica.
const PATH = '/v1/client-errors';
const MINUTE_MS = 60_000;
const USER_LIMIT = 20;
// ref.openapi allows 30 a minute per address, held in memory at half per replica.
const OPENAPI_PER_REPLICA = 15;

function validReport(): Record<string, unknown> {
  return {
    name: 'TypeError',
    code: 'render.failed',
    route: null,
    component: null,
    appVersion: '1.4.0',
    platform: 'ios',
    frames: [],
    requestId: newId(),
  };
}

// 15 seconds into the minute after the test app's clock.
function fifteenSecondsIn(testApp: TestApp): Date {
  const next = Math.ceil(testApp.deps.clock.now().getTime() / MINUTE_MS) * MINUTE_MS;
  return new Date(next + 15_000);
}

async function rowCount(testApp: TestApp): Promise<number> {
  const [row] = await testApp.deps.db
    .select({ count: sql<number>`count(*)::int` })
    .from(rateLimits);
  return row?.count ?? -1;
}

describe('rate limits in rate_limits', () => {
  it('fixed window and Retry-After', async () => {
    const testApp = await createTestApp();
    testApp.deps.clock.set(fifteenSecondsIn(testApp));
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    for (let n = 1; n <= USER_LIMIT; n += 1) {
      const response = await testApp.request.post(PATH, {
        auth,
        ip: `203.0.113.${String(n)}`,
        body: validReport(),
      });
      expect(response.status, `report ${String(n)}`).toBe(204);
    }
    const refused = await testApp.request.post(PATH, {
      auth,
      ip: '203.0.113.21',
      body: validReport(),
    });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect(refused.headers.get('retry-after')).toBe('45');

    const windowNow = testApp.deps.clock.now();
    testApp.deps.clock.set(new Date(Math.ceil(windowNow.getTime() / MINUTE_MS) * MINUTE_MS));
    const next = await testApp.request.post(PATH, {
      auth,
      ip: '203.0.113.22',
      body: validReport(),
    });
    expect(next.status).toBe(204);
  });

  it('every request counts', async () => {
    const testApp = await createTestApp();
    testApp.deps.clock.set(fifteenSecondsIn(testApp));
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const statuses: number[] = [];
    for (let n = 1; n <= USER_LIMIT + 1; n += 1) {
      const response = await testApp.request.post(PATH, {
        auth,
        ip: `203.0.113.${String(n)}`,
        body: validReport(),
      });
      statuses.push(response.status);
    }
    expect(statuses.filter((status) => status === 429)).toHaveLength(1);
    const key = userKey(user.id, 'client_err', '1m');
    expect(await readWindow(testApp.deps.db, key, '1m', testApp.deps.clock.now())).toBe(21);
    // A refused request still counts: a 22nd makes 22.
    await testApp.request.post(PATH, { auth, ip: '203.0.113.30', body: validReport() });
    expect(await readWindow(testApp.deps.db, key, '1m', testApp.deps.clock.now())).toBe(22);
  });

  it('the client error user rule lives in rate_limits', async () => {
    const testApp = await createTestApp();
    for (let n = 0; n < 10; n += 1) {
      const response = await testApp.request.post(PATH, {
        ip: '203.0.113.40',
        body: validReport(),
      });
      expect(response.status).toBe(204);
    }
    // The ip rule counts in memory: logged out, nothing is written.
    expect(await rowCount(testApp)).toBe(0);

    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    expect(
      (await testApp.request.post(PATH, { auth, ip: '203.0.113.41', body: validReport() })).status,
    ).toBe(204);
    const rows = await testApp.deps.db.select().from(rateLimits);
    expect(rows.map((row) => [row.key, row.count])).toEqual([
      [userKey(user.id, 'client_err', '1m'), 1],
    ]);
  });

  it('anonymous reads are limited per replica in memory', async () => {
    const testApp = await createTestApp();
    testApp.deps.clock.set(fifteenSecondsIn(testApp));
    for (let n = 1; n <= OPENAPI_PER_REPLICA; n += 1) {
      const response = await testApp.request.get('/v1/openapi.json', { ip: '203.0.113.50' });
      expect(response.status, `read ${String(n)}`).toBe(200);
    }
    const refused = await testApp.request.get('/v1/openapi.json', { ip: '203.0.113.50' });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('45');
    expect(await rowCount(testApp)).toBe(0);
  });

  it('anonymous civic reads share one per-address budget in memory', async () => {
    const testApp = await createTestApp();
    const { db } = testApp.deps;
    const ipRule = RATE_LIMIT_POLICIES.civic_read.find((rule) => rule.subject === 'ip');
    if (ipRule === undefined) {
      throw new Error('civic_read has no per-address rule.');
    }
    // The memory store allows half the limit on each replica.
    const perReplica = Math.floor(ipRule.limit / 2);
    testApp.fakes.clock.set(new Date('2027-03-05T12:00:30.000Z'));
    const jurisdiction = await insertJurisdiction(db);
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      slug: 'fixture-civic-budget',
    });
    const person = await insertPerson(db, { slug: 'fixture-civic-budget-holder' });
    await insertOfficeholder(db, { personId: person.id, officeId: office.id });
    const user = await insertUser(db);
    const auth = await signIn(db, user, 'bearer', {
      expiresAt: new Date('2027-04-01T00:00:00.000Z'),
    });
    const paths = [
      `/v1/offices/${office.slug}`,
      `/v1/offices/${office.id}/candidates`,
      `/v1/people/${person.slug}`,
    ];
    const address = '203.0.113.7';
    for (let n = 0; n < perReplica; n += 1) {
      const path = paths[n % paths.length] ?? '';
      const response = await testApp.request.get(path, { ip: address });
      expect(response.status, `read ${String(n + 1)} of ${path}`).toBe(200);
    }
    // The three routes count under one key: the next read of any of them is refused.
    const refused = await testApp.request.get(`/v1/offices/${office.slug}`, { ip: address });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect(refused.headers.get('retry-after')).toBe('30');
    // The count is per address, and the logged-out rule lives in memory only.
    const other = await testApp.request.get(`/v1/offices/${office.slug}`, { ip: '203.0.113.8' });
    expect(other.status).toBe(200);
    // All those reads left one row, the first address's daily count (D-1088), and no read its own.
    const daily = addrKey(
      addressHashOf(testApp.deps.keyRing, address, testApp.deps.clock.now()),
      'page_day',
      '1d',
    );
    const before = await db.select({ key: rateLimits.key }).from(rateLimits);
    expect(before).toEqual([{ key: daily }]);
    // A signed-in request from the same address is counted per user, in rate_limits.
    const signedIn = await testApp.request.get(`/v1/offices/${office.slug}`, { auth, ip: address });
    expect(signedIn.status).toBe(200);
    const rows = await db.select().from(rateLimits);
    const others = rows.filter((row) => row.key !== daily);
    expect(others.map((row) => [row.key, row.count])).toEqual([
      [userKey(user.id, 'civic', '1m'), 1],
    ]);
    // The next window starts afresh.
    testApp.fakes.clock.set(new Date('2027-03-05T12:01:00.000Z'));
    const later = await testApp.request.get(`/v1/offices/${office.slug}`, { ip: address });
    expect(later.status).toBe(200);
  });

  it('a table given to the limiter is counted in rate_limits', async () => {
    const testApp = await createTestApp();
    const now = fifteenSecondsIn(testApp);
    const table: RateLimitPolicyTable = {
      fixture_db: [{ subject: 'ip', action: 'fixture_db', limit: 2, window: '1m', store: 'db' }],
    };
    const check = () =>
      checkRateLimitPolicyIn(testApp.deps, table, {
        policy: 'fixture_db',
        userId: null,
        addrHash: 'fixture-hash',
        now,
      });
    expect(await check()).toEqual({ ok: true });
    expect(await check()).toEqual({ ok: true });
    expect(await check()).toEqual({ ok: false, retryAfterSeconds: 45 });
    expect(await readWindow(testApp.deps.db, 'ip:fixture-hash:fixture_db:1m', '1m', now)).toBe(3);
    await expect(
      checkRateLimitPolicyIn(testApp.deps, table, {
        policy: 'fixture_missing',
        userId: null,
        addrHash: 'fixture-hash',
        now,
      }),
    ).rejects.toThrow('unknown rate-limit policy fixture_missing');
  });

  it('keys never hold an address', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const table: RateLimitPolicyTable = {
      fixture_ip: [{ subject: 'ip', action: 'fixture_ip', limit: 5, window: '1h', store: 'db' }],
    };
    await testApp.request.post(PATH, { auth, ip: '203.0.113.60', body: validReport() });
    await checkRateLimitPolicyIn(testApp.deps, table, {
      policy: 'fixture_ip',
      userId: null,
      addrHash: 'a'.repeat(64),
      now: testApp.deps.clock.now(),
    });
    for (const row of await testApp.deps.db.select().from(rateLimits)) {
      expect(row.key).not.toContain('203.0.113');
      expect(row.key).toMatch(/^(u:[0-9a-f-]{36}|ip:[0-9a-f]{64}):[a-z_]+:(1m|1h|1d)$/);
    }
  });
});

// The daily product limits (L-social-limits, D-240): counted from the real rows of
// the last 24 hours, which factories insert, never by looping the route.
const SECOND_MS = 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NEW_ACCOUNT_AGE_MS = 3 * DAY_MS;
const ESTABLISHED_AGE_MS = 30 * DAY_MS;

type Daily = { id: string; auth: TestAuth };

// Each request from an address of its own (TEST-NET-2), so no per-address window is shared.
let nextDailyHost = 1;
function dailyIp(): string {
  const ip = `198.51.100.${String(nextDailyHost)}`;
  nextDailyHost = (nextDailyHost % 254) + 1;
  return ip;
}

/** An onboarded user created `ageMs` before the test clock, signed in by bearer. */
async function agedMember(testApp: TestApp, ageMs: number): Promise<Daily> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { id: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

/** `count` times inside the window: the oldest 23 hours before now, the rest seconds before now. */
function countedTimes(now: Date, count: number): Date[] {
  return Array.from({ length: count }, (_, index) =>
    index === 0
      ? new Date(now.getTime() - 23 * HOUR_MS)
      : new Date(now.getTime() - index * SECOND_MS),
  );
}

/** One daily limit: its rows, a request that adds one, and the viewer's count of rows. */
type DailyLimit = {
  name: string;
  insertRows: (testApp: TestApp, userId: string, times: readonly Date[]) => Promise<void>;
  send: (testApp: TestApp, viewer: Daily) => Promise<TestResponse>;
  successStatus: number;
  count: (testApp: TestApp, userId: string) => Promise<number>;
};

/** The `n` of a one-row count query. */
async function firstCount(query: Promise<{ n: number }[]>): Promise<number> {
  const [row] = await query;
  return row?.n ?? -1;
}

const COUNT = sql<number>`count(*)::int`;

const POSTS: DailyLimit = {
  name: 'posts',
  insertRows: async (testApp, userId, times) => {
    await testApp.deps.db
      .insert(posts)
      .values(times.map((createdAt) => makePost({ authorId: userId, createdAt })));
  },
  send: async (testApp, viewer) => {
    const upload = await insertUpload(testApp.deps.db, { userId: viewer.id, purpose: 'post' });
    return testApp.request.post('/v1/posts', {
      auth: viewer.auth,
      ip: dailyIp(),
      body: {
        id: idAt(testApp.deps.clock.now()),
        caption: 'Fixture caption.',
        media: [{ uploadKey: upload.key }],
      },
    });
  },
  successStatus: 201,
  count: (testApp, userId) =>
    firstCount(testApp.deps.db.select({ n: COUNT }).from(posts).where(eq(posts.authorId, userId))),
};

const COMMENTS: DailyLimit = {
  name: 'comments',
  insertRows: async (testApp, userId, times) => {
    const post = await insertPost(testApp.deps.db, { caption: 'Fixture post.' });
    await testApp.deps.db
      .insert(comments)
      .values(
        times.map((createdAt) => makeComment({ postId: post.id, authorId: userId, createdAt })),
      );
  },
  send: async (testApp, viewer) => {
    const post = await insertPost(testApp.deps.db, { caption: 'Fixture post.' });
    return testApp.request.post(`/v1/posts/${post.id}/comments`, {
      auth: viewer.auth,
      ip: dailyIp(),
      body: { body: 'Fixture comment.' },
    });
  },
  successStatus: 201,
  count: (testApp, userId) =>
    firstCount(
      testApp.deps.db.select({ n: COUNT }).from(comments).where(eq(comments.authorId, userId)),
    ),
};

const USER_FOLLOWS: DailyLimit = {
  name: 'follows of users',
  insertRows: async (testApp, userId, times) => {
    await testApp.deps.db
      .insert(follows)
      .values(
        times.map((createdAt) => makeFollow({ followerId: userId, targetType: 'user', createdAt })),
      );
  },
  send: async (testApp, viewer) => {
    const target = await insertUser(testApp.deps.db);
    return testApp.request.post(`/v1/users/${target.id}/follow`, {
      auth: viewer.auth,
      ip: dailyIp(),
    });
  },
  successStatus: 200,
  count: (testApp, userId) =>
    firstCount(
      testApp.deps.db
        .select({ n: COUNT })
        .from(follows)
        .where(and(eq(follows.followerId, userId), eq(follows.targetType, 'user'))),
    ),
};

const LIKES: DailyLimit = {
  name: 'likes',
  insertRows: async (testApp, userId, times) => {
    // One post per like: a user likes a post once.
    const author = await insertUser(testApp.deps.db);
    const liked = times.map(() => makePost({ authorId: author.id }));
    await testApp.deps.db.insert(posts).values(liked);
    await testApp.deps.db
      .insert(likes)
      .values(
        times.map((createdAt, index) =>
          makeLike({ userId, postId: liked[index]?.id ?? newId(), createdAt }),
        ),
      );
  },
  send: async (testApp, viewer) => {
    const post = await insertPost(testApp.deps.db, { caption: 'Fixture post.' });
    return testApp.request.post(`/v1/posts/${post.id}/like`, {
      auth: viewer.auth,
      ip: dailyIp(),
    });
  },
  successStatus: 200,
  count: (testApp, userId) =>
    firstCount(testApp.deps.db.select({ n: COUNT }).from(likes).where(eq(likes.userId, userId))),
};

const REPORTS: DailyLimit = {
  name: 'reports',
  insertRows: async (testApp, userId, times) => {
    // One target per report: a reporter reports a target once.
    await testApp.deps.db
      .insert(reports)
      .values(
        times.map((createdAt) => makeReport({ reporterId: userId, targetId: newId(), createdAt })),
      );
  },
  send: async (testApp, viewer) => {
    const post = await insertPost(testApp.deps.db, { caption: 'Fixture post.' });
    return testApp.request.post('/v1/reports', {
      auth: viewer.auth,
      ip: dailyIp(),
      body: { targetType: 'post', targetId: post.id, reason: 'spam' },
    });
  },
  successStatus: 201,
  count: (testApp, userId) =>
    firstCount(
      testApp.deps.db.select({ n: COUNT }).from(reports).where(eq(reports.reporterId, userId)),
    ),
};

/** A user who owns a claimed person with a candidacy in the test state: one who can receive offers. */
async function helpCandidate(testApp: TestApp): Promise<string> {
  const { db } = testApp.deps;
  const owner = await insertUser(db);
  const jurisdiction = await insertJurisdiction(db, { state: 'ZZ' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const election = await insertElection(db, { officeId: office.id });
  const person = await insertPerson(db, { claimedBy: owner.id });
  await insertCandidacy(db, { personId: person.id, electionId: election.id });
  return owner.id;
}

const HELP_OFFERS: DailyLimit = {
  name: 'help offers',
  insertRows: async (testApp, userId, times) => {
    // One candidate per offer: a user offers to a candidate once.
    for (const createdAt of times) {
      const candidate = await insertUser(testApp.deps.db);
      await testApp.deps.db
        .insert(helpOffers)
        .values({ userId, candidateUserId: candidate.id, createdAt, notifiedAt: createdAt });
    }
  },
  send: async (testApp, viewer) => {
    const candidate = await helpCandidate(testApp);
    return testApp.request.post(`/v1/users/${candidate}/help`, {
      auth: viewer.auth,
      ip: dailyIp(),
    });
  },
  successStatus: 200,
  count: (testApp, userId) =>
    firstCount(
      testApp.deps.db.select({ n: COUNT }).from(helpOffers).where(eq(helpOffers.userId, userId)),
    ),
};

const FOLLOW_KINDS = ['office', 'user', 'person'] as const;

// Office, user and person follows together, and the next follow a person's (E-PPL-03).
const PERSON_FOLLOWS: DailyLimit = {
  name: 'follows of people',
  insertRows: async (testApp, userId, times) => {
    await testApp.deps.db.insert(follows).values(
      times.map((createdAt, index) =>
        makeFollow({
          followerId: userId,
          targetType: FOLLOW_KINDS[index % FOLLOW_KINDS.length] ?? 'person',
          createdAt,
        }),
      ),
    );
  },
  send: async (testApp, viewer) => {
    const person = await insertPerson(testApp.deps.db);
    return testApp.request.post(`/v1/people/${person.id}/follow`, {
      auth: viewer.auth,
      ip: dailyIp(),
    });
  },
  successStatus: 200,
  count: (testApp, userId) =>
    firstCount(
      testApp.deps.db.select({ n: COUNT }).from(follows).where(eq(follows.followerId, userId)),
    ),
};

/** The request at the limit succeeds; the next is 429 with the wait until the oldest row leaves. */
async function expectLimitAt(
  testApp: TestApp,
  limit: DailyLimit,
  ageMs: number,
  allowed: number,
): Promise<void> {
  const label = `${limit.name}, ${String(allowed)} a day`;
  const viewer = await agedMember(testApp, ageMs);
  const now = testApp.deps.clock.now();
  const times = countedTimes(now, allowed - 1);
  await limit.insertRows(testApp, viewer.id, times);

  const atLimit = await limit.send(testApp, viewer);
  expect(atLimit.status, label).toBe(limit.successStatus);
  expect(await limit.count(testApp, viewer.id), label).toBe(allowed);

  const over = await limit.send(testApp, viewer);
  expect(over.status, label).toBe(429);
  expect(await over.json(), label).toMatchObject({ error: { code: 'daily_limit_reached' } });
  const oldest = times[0] ?? now;
  const wait = Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / SECOND_MS);
  expect(wait).toBe(3_600);
  expect(over.headers.get('retry-after'), label).toBe(String(wait));
  // The refused request wrote nothing.
  expect(await limit.count(testApp, viewer.id), label).toBe(allowed);
}

describe('daily limits from the real rows', () => {
  it('daily limits count the real rows', async () => {
    const testApp = await createTestApp();
    expect(LIMITS.postsPerDay).toEqual({ newAccount: 5, established: 20 });
    expect(LIMITS.commentsPerDay).toEqual({ newAccount: 30, established: 200 });
    expect(LIMITS.followsPerDay).toEqual({ newAccount: 100, established: 400 });
    expect(LIMITS.likesPerDay).toBe(1_000);
    expect(LIMITS.reportsPerDay).toBe(20);
    const cases: readonly (readonly [DailyLimit, number, number])[] = [
      [POSTS, ESTABLISHED_AGE_MS, 20],
      [POSTS, NEW_ACCOUNT_AGE_MS, 5],
      [COMMENTS, ESTABLISHED_AGE_MS, 200],
      [COMMENTS, NEW_ACCOUNT_AGE_MS, 30],
      [USER_FOLLOWS, ESTABLISHED_AGE_MS, 400],
      [USER_FOLLOWS, NEW_ACCOUNT_AGE_MS, 100],
      [LIKES, ESTABLISHED_AGE_MS, 1_000],
      [REPORTS, ESTABLISHED_AGE_MS, 20],
    ];
    for (const [limit, ageMs, allowed] of cases) {
      await expectLimitAt(testApp, limit, ageMs, allowed);
    }
  });

  it('help offers: the 20th in 24 hours succeeds and the 21st answers 429 daily_limit_reached', async () => {
    const testApp = await createTestApp();
    expect(LIMITS.helpOffersPerDay).toBe(20);
    await expectLimitAt(testApp, HELP_OFFERS, ESTABLISHED_AGE_MS, 20);
    // A new account has the same 20.
    await expectLimitAt(testApp, HELP_OFFERS, NEW_ACCOUNT_AGE_MS, 20);
  });

  it('claims: the fourth in 30 days answers 429 claim_limit', async () => {
    const testApp = await createTestApp({ env: { CLAIMS_EMAIL: 'claims@example.test' } });
    expect(LIMITS.claimsPer30Days).toBe(3);
    const viewer = await agedMember(testApp, ESTABLISHED_AGE_MS);
    const body = {
      website: 'https://campaign.example.test',
      senderEmail: 'press@campaign.example.test',
    };
    const claimOn = async (): Promise<TestResponse> => {
      const candidate = await insertPerson(testApp.deps.db);
      const election = await insertElection(testApp.deps.db);
      await insertCandidacy(testApp.deps.db, { personId: candidate.id, electionId: election.id });
      return testApp.request.post(`/v1/people/${candidate.id}/claims`, {
        auth: viewer.auth,
        ip: dailyIp(),
        body,
      });
    };
    // Three claims on three candidates, each decided before the next (one open claim at a time).
    for (let n = 1; n <= 3; n += 1) {
      const made = await claimOn();
      expect(made.status, `claim ${String(n)}: ${await made.text()}`).toBe(201);
      await testApp.deps.db.execute(
        sql`update claims set status = 'rejected' where user_id = ${viewer.id}::uuid`,
      );
    }
    const over = await claimOn();
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ error: { code: 'claim_limit' } });
    const [oldest] = await testApp.deps.db
      .select({ at: sql<string>`min(${claims.createdAt})::text` })
      .from(claims)
      .where(eq(claims.userId, viewer.id));
    const wait = Math.ceil(
      (new Date(oldest?.at ?? '').getTime() + 30 * DAY_MS - testApp.deps.clock.now().getTime()) /
        SECOND_MS,
    );
    expect(wait).toBeGreaterThan(0);
    expect(over.headers.get('retry-after')).toBe(String(wait));
    // The refused claim wrote nothing.
    const [made] = await testApp.deps.db
      .select({ n: COUNT })
      .from(claims)
      .where(eq(claims.userId, viewer.id));
    expect(made?.n).toBe(3);
  });

  it('person follows count toward the follow limit', async () => {
    const testApp = await createTestApp();
    await expectLimitAt(testApp, PERSON_FOLLOWS, NEW_ACCOUNT_AGE_MS, 100);
    await expectLimitAt(testApp, PERSON_FOLLOWS, ESTABLISHED_AGE_MS, 400);
  });

  it('new-account limits use account age', async () => {
    const testApp = await createTestApp();
    // Created 6 days 23 hours ago: still new, so 5 posts a day.
    await expectLimitAt(testApp, POSTS, 6 * DAY_MS + 23 * HOUR_MS, 5);
    // Created 7 days ago: established, so 20.
    await expectLimitAt(testApp, POSTS, 7 * DAY_MS, 20);
    // The same five rows refuse the younger account and not the older one.
    const now = testApp.deps.clock.now();
    for (const [ageMs, status] of [
      [6 * DAY_MS + 23 * HOUR_MS, 429],
      [7 * DAY_MS, 201],
    ] as const) {
      const viewer = await agedMember(testApp, ageMs);
      await POSTS.insertRows(testApp, viewer.id, countedTimes(now, 5));
      expect((await POSTS.send(testApp, viewer)).status, String(ageMs)).toBe(status);
    }
  });
});
