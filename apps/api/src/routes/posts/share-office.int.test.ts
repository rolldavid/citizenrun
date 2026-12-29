import { posts } from '@citizenrun/db';
import { insertOffice, insertRateCounter, insertUser, withFeedOpen } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, LIMITS, PostViewSchema } from '@citizenrun/shared';
import type { ErrorCode, JobName, PostView } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-POST-09: TEST-api-OFF (shares) for POST /v1/offices/:id/share.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// post.create: 10 a minute per user.
const POSTS_PER_MINUTE = 10;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const at = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function member(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const createdAt = new Date(now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function share(id: string, body: unknown, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/offices/${id}/share`, { body, ...options });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function expectPost(response: TestResponse, status: 200 | 201): Promise<PostView> {
  expect(response.status).toBe(status);
  return PostViewSchema.parse(await response.json());
}

async function sharesBy(userId: string) {
  return testApp.deps.db.select().from(posts).where(eq(posts.authorId, userId));
}

async function jobData(name: JobName): Promise<unknown[]> {
  return (await queuedJobs(testApp.deps.db, name)).map((job) => job.data);
}

describe('POST /v1/offices/:id/share', () => {
  it('ok', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member();
    const view = await expectPost(await share(office.id, {}, { auth }), 201);
    expect(view).toMatchObject({
      kind: 'office_share',
      status: 'live',
      repostOf: null,
      sharedOffice: { id: office.id },
      viewer: { isAuthor: true },
    });
    expect(view.author.id).toBe(userId);
  });

  it('rejects invalid input', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member();
    await expectEnvelope(await share('not-a-uuid', {}, { auth }), 'invalid_request');
    await expectEnvelope(
      await share(office.id, { note: 'a'.repeat(LIMITS.repostNoteChars + 1) }, { auth }),
      'invalid_request',
    );
    await expectEnvelope(await share(office.id, { note: 7 }, { auth }), 'invalid_request');
    expect(await sharesBy(userId)).toHaveLength(0);
    const view = await expectPost(await share(office.id, { secret: marker() }, { auth }), 201);
    expect(JSON.stringify(view)).not.toContain('secret');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await share(UNKNOWN_ID, {}), 'unauthenticated');
    const { auth } = await member();
    await expectEnvelope(await share('x', {}, { auth }), 'invalid_request');
    await expectEnvelope(await share(UNKNOWN_ID, {}, { auth }), 'not_found');
    const young = await member(2 * DAY_MS);
    const office = await insertOffice(testApp.deps.db);
    await expectEnvelope(
      await share(office.id, { note: 'see example.com' }, { auth: young.auth }),
      'links_not_allowed',
    );
  });

  it('requires a session', async () => {
    const office = await insertOffice(testApp.deps.db);
    await expectEnvelope(await share(office.id, {}), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await share(office.id, {}, { auth: expired }), 'unauthenticated');
    expect(await sharesBy(row.id)).toHaveLength(0);
  });

  it('needs finished onboarding', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {
      onboardingStep: 'issues',
      onboardedAt: null,
    });
    await expectEnvelope(await share(office.id, {}, { auth }), 'onboarding_incomplete');
    expect(await sharesBy(userId)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {}, 'cookie');
    await expectEnvelope(await share(office.id, {}, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await share(office.id, {}, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    expect(await sharesBy(userId)).toHaveLength(0);
    await expectPost(await share(office.id, {}, { auth }), 201);
  });

  it('suspended accounts cannot write', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await share(office.id, {}, { auth }), 'account_suspended');
    expect(await sharesBy(userId)).toHaveLength(0);
  });

  it('hides what the viewer may not see', async () => {
    const retired = await insertOffice(testApp.deps.db, { retiredAt: now() });
    const { userId, auth } = await member();
    await expectEnvelope(await share(retired.id, {}, { auth }), 'not_found');
    expect(await sharesBy(userId)).toHaveLength(0);
  });

  it('rate-limited', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:post:1m`,
      windowStart,
      count: POSTS_PER_MINUTE,
    });
    await expectEnvelope(await share(office.id, {}, { auth }), 'rate_limited');
    expect(await sharesBy(userId)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member();
    const first = await expectPost(await share(office.id, {}, { auth }), 201);
    const again = await expectPost(await share(office.id, { note: 'Later note.' }, { auth }), 200);
    expect(again).toEqual(first);
    expect(await sharesBy(userId)).toHaveLength(1);
  });

  it('a share is a live post with sharedOffice and moves no counter', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member();
    const view = await expectPost(await share(office.id, { note: 'Run for this.' }, { auth }), 201);
    expect(view).toMatchObject({ kind: 'office_share', status: 'live', caption: 'Run for this.' });
    expect(view.sharedOffice?.id).toBe(office.id);
    const [row] = await sharesBy(userId);
    expect(row).toMatchObject({
      kind: 'repost',
      repostOf: null,
      sharedOfficeId: office.id,
      status: 'live',
      repostCount: 0,
      rankedRepostCount: 0,
    });
    const [moved] = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from posts where repost_count <> 0 or ranked_repost_count <> 0`,
      'objects',
    );
    expect(moved?.n).toBe(0);
  });

  it('a repeat returns the same share', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await member();
    const first = await expectPost(await share(office.id, {}, { auth }), 201);
    const second = await expectPost(await share(office.id, {}, { auth }), 200);
    expect(second.id).toBe(first.id);
    expect(await sharesBy(userId)).toHaveLength(1);
    // Another office is another share.
    const other = await insertOffice(testApp.deps.db);
    await expectPost(await share(other.id, {}, { auth }), 201);
    expect(await sharesBy(userId)).toHaveLength(2);
  });

  it('a retired office answers 404', async () => {
    const office = await insertOffice(testApp.deps.db, { retiredAt: now() });
    const { userId, auth } = await member();
    await expectEnvelope(await share(office.id, {}, { auth }), 'not_found');
    expect(await sharesBy(userId)).toHaveLength(0);
  });

  it("a new account's note leaves the share processing with both screening jobs queued", async () => {
    const office = await insertOffice(testApp.deps.db);
    const { auth } = await member(3 * DAY_MS);
    const view = await expectPost(await share(office.id, { note: 'Run for this.' }, { auth }), 201);
    expect(view.status).toBe('processing');
    expect(await jobData('moderate.text')).toEqual([
      { kind: 'caption', targetId: view.id, reason: 'new_account' },
    ]);
    const release = await testApp.deps.db.execute<{ data: unknown; delay: number }>(
      sql`select data, extract(epoch from start_after - created_on)::float8 as delay
          from pgboss.job where name = 'moderate.release'`,
      'objects',
    );
    expect(release.map((job) => job.data)).toEqual([{ kind: 'caption', targetId: view.id }]);
    expect(release[0]?.delay).toBeCloseTo(10, 0);
    expect(await jobData('notify.event')).toEqual([]);
  });

  it('no repost notification is raised for a share', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { auth } = await member();
    await expectPost(await share(office.id, {}, { auth }), 201);
    expect(await jobData('notify.event')).toEqual([]);
  });
});
