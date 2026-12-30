import { posts, sessions } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  idAt,
  insertFeedSnapshot,
  insertFollow,
  insertRateCounter,
  insertUser,
  insertUserAffinity,
  itWithFeedOpen,
  makePost,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FEED_CONSTANTS,
  FeedPageSchema,
  newId,
  officeItemKey,
  parseFeedCursor,
} from '@citizenrun/shared';
import type { ErrorCode, FeedPage, FeedSnapshotItem } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { loadSnapshot } from '../../services/feed/build-snapshot.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { postSnapshotItem, runAgainstSnapshotItem } from '../../testing/feed-items.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-FEED-03 (TEST-feed-events, TEST-api-FEED): "Not interested" is stored first and for good,
// whatever personalize says and even when the snapshot is gone (PC3C-25); only the event row and
// the nudge need the item.

const PATH = '/v1/feed/hide';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NEXT_BUILD_MS = 2 * FEED_CONSTANTS.snapshotMinIntervalSeconds * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// feed.hide: 60 a minute per user.
const HIDES_PER_MINUTE = 60;
const SCHOOL_BOARD = { issueId: 'schools', officeTypeId: 'school-board' } as const;
const LONG_TIMEOUT_MS = 120_000;

let testApp: TestApp;
let db: Db;

beforeAll(async () => {
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Member> {
  const row = await insertUser(db, overrides);
  return { id: row.id, auth: await signIn(db, row, 'bearer') };
}

async function snapshot(
  userId: string,
  items: readonly FeedSnapshotItem[],
  overrides: Parameters<typeof insertFeedSnapshot>[1] = {},
): Promise<string> {
  return (await insertFeedSnapshot(db, { userId, items, ...overrides })).id;
}

type HideBody = { snapshotId: string; position: number; itemKey: string };

function hide(
  auth: TestAuth | null,
  body: HideBody,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(PATH, { auth, body, ...options });
}

async function expectHidden(response: TestResponse): Promise<void> {
  const text = await response.text();
  expect(response.status, text).toBe(204);
  expect(text).toBe('');
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return body;
}

async function hiddenKeys(userId: string): Promise<string[]> {
  const rows = await db.execute<{ item_key: string }>(
    sql`select item_key from feed_hides where user_id = ${userId}::uuid order by item_key`,
    'objects',
  );
  return rows.map((row) => row.item_key);
}

type EventRow = {
  snapshot_id: string | null;
  session_id: string | null;
  item_key: string;
  card_type: string;
  position: number | null;
  event: string;
  value: number | null;
  explore: boolean;
  arm: string | null;
  model_version: string | null;
  platform: string | null;
};

async function eventRows(userId: string): Promise<EventRow[]> {
  return db.execute<EventRow>(
    sql`select snapshot_id, session_id, item_key, card_type, position, event, value, explore, arm,
               model_version, platform
        from feed_events where user_id = ${userId}::uuid order by id`,
    'objects',
  );
}

async function weights(userId: string): Promise<Map<string, number>> {
  const rows = await db.execute<{ kind: string; key: string; weight: number | string }>(
    sql`select kind, key, weight from user_affinities where user_id = ${userId}::uuid`,
    'objects',
  );
  return new Map(rows.map((row) => [`${row.kind}:${row.key}`, Number(row.weight)]));
}

function expectWeights(actual: ReadonlyMap<string, number>, expected: Record<string, number>) {
  expect([...actual.keys()].sort()).toEqual(Object.keys(expected).sort());
  for (const [key, weight] of Object.entries(expected)) {
    expect(actual.get(key), key).toBeCloseTo(weight, 6);
  }
}

/** The run-against item of a new office, at position 0 of a new snapshot of the user. */
async function officeItem(
  userId: string,
  overrides: Parameters<typeof insertFeedSnapshot>[1] = {},
): Promise<HideBody> {
  const officeId = newId();
  const snapshotId = await snapshot(
    userId,
    [runAgainstSnapshotItem(officeId, SCHOOL_BOARD)],
    overrides,
  );
  return { snapshotId, position: 0, itemKey: officeItemKey(officeId) };
}

async function page(auth: TestAuth, query: Record<string, string>): Promise<FeedPage> {
  const response = await testApp.request.get('/v1/feed', { auth, query });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return FeedPageSchema.parse(JSON.parse(text));
}

/** Every key served from `first` to the end of its snapshot, following the cursors. */
async function keysToEnd(auth: TestAuth, viewerId: string, first: FeedPage): Promise<string[]> {
  const stored = await loadSnapshot(db, viewerId, first.snapshotId);
  const total = stored?.items.length ?? 0;
  const keys = first.items.map((item) => item.key);
  let last = first;
  while (last.nextCursor !== null && parseFeedCursor(last.nextCursor).o < total) {
    last = await page(auth, { cursor: last.nextCursor, limit: '30' });
    expect(last.snapshotId).toBe(first.snapshotId);
    keys.push(...last.items.map((item) => item.key));
  }
  return keys;
}

describe('POST /v1/feed/hide', () => {
  it('ok', async () => {
    const v = await member();
    const body = await officeItem(v.id);
    await expectHidden(await hide(v.auth, body));
    expect(await hiddenKeys(v.id)).toStrictEqual([body.itemKey]);
  });

  itWithFeedOpen(
    'a hidden post key never appears again',
    async () => {
      const v = await member();
      const author = await insertUser(db);
      await insertFollow(db, { followerId: v.id, targetType: 'user', targetId: author.id });
      const rows = Array.from({ length: 30 }, (_, i) =>
        makePost({
          authorId: author.id,
          createdAt: new Date(Date.now() - HOUR_MS - i * MINUTE_MS),
        }),
      );
      await db.insert(posts).values(rows);

      const first = await page(v.auth, {});
      const stored = await loadSnapshot(db, v.id, first.snapshotId);
      const items = stored?.items ?? [];
      // A post on a page not served yet.
      const position = items.findIndex(
        (item, index) => index >= first.items.length && item.type === 'post',
      );
      expect(position).toBeGreaterThanOrEqual(first.items.length);
      const itemKey = items[position]?.key ?? '';
      await expectHidden(await hide(v.auth, { snapshotId: first.snapshotId, position, itemKey }));
      expect(await eventRows(v.id)).toHaveLength(1);

      // The same snapshot's later pages.
      expect(await keysToEnd(v.auth, v.id, first)).not.toContain(itemKey);
      // A new snapshot.
      testApp.deps.clock.advance(NEXT_BUILD_MS);
      const rebuilt = await page(v.auth, { refresh: '1', limit: '30' });
      expect(rebuilt.snapshotId).not.toBe(first.snapshotId);
      expect(await keysToEnd(v.auth, v.id, rebuilt)).not.toContain(itemKey);
      expect(
        JSON.stringify((await loadSnapshot(db, v.id, rebuilt.snapshotId))?.items),
      ).not.toContain(itemKey);
      // The hide outlasts its event row.
      await db.execute(sql`delete from feed_events where user_id = ${v.id}::uuid`);
      testApp.deps.clock.advance(NEXT_BUILD_MS);
      const again = await page(v.auth, { refresh: '1', limit: '30' });
      expect(again.snapshotId).not.toBe(rebuilt.snapshotId);
      expect(await keysToEnd(v.auth, v.id, again)).not.toContain(itemKey);
    },
    LONG_TIMEOUT_MS,
  );

  it('repeat is safe', async () => {
    const v = await member();
    const body = await officeItem(v.id);
    await expectHidden(await hide(v.auth, body));
    await expectHidden(await hide(v.auth, body));
    expect(await hiddenKeys(v.id)).toStrictEqual([body.itemKey]);
  });

  it('a hide with an expired snapshot still stores the hide and writes no event', async () => {
    const v = await member();
    const oldAt = new Date(Date.now() - 25 * HOUR_MS);
    const body = await officeItem(v.id, { id: idAt(oldAt), createdAt: oldAt });
    await expectHidden(await hide(v.auth, body));
    expect(await hiddenKeys(v.id)).toStrictEqual([body.itemKey]);
    expect(await eventRows(v.id)).toStrictEqual([]);
    expect((await weights(v.id)).size).toBe(0);
    // A snapshot id that names nothing at all.
    const gone = { snapshotId: newId(), position: 3, itemKey: officeItemKey(newId()) };
    await expectHidden(await hide(v.auth, gone));
    expect(await hiddenKeys(v.id)).toStrictEqual([body.itemKey, gone.itemKey].sort());
    expect(await eventRows(v.id)).toStrictEqual([]);
  });

  it('affinity drops by 0.15', async () => {
    const v = await member();
    const body = await officeItem(v.id, { arm: 'model', modelVersion: 'a+b+c' });
    await expectHidden(await hide(v.auth, body, { client: 'android/1.4.0' }));
    expectWeights(await weights(v.id), {
      'issue:schools': -0.15,
      'office_type:school-board': -0.15,
      'card_type:run_against': -0.15,
    });
    expect(await eventRows(v.id)).toStrictEqual([
      {
        snapshot_id: body.snapshotId,
        session_id: null,
        item_key: body.itemKey,
        card_type: 'run_against',
        position: 0,
        event: 'hide',
        value: null,
        explore: false,
        arm: 'model',
        model_version: 'a+b+c',
        platform: 'android',
      },
    ]);
    // -0.45 and a hide is -0.5.
    const near = await member();
    await insertUserAffinity(db, {
      userId: near.id,
      kind: 'issue',
      key: 'schools',
      weight: -0.45,
    });
    await expectHidden(await hide(near.auth, await officeItem(near.id)));
    expect((await weights(near.id)).get('issue:schools')).toBeCloseTo(-0.5, 6);
    // Repeated hides stop at -0.5.
    for (let i = 0; i < 3; i += 1) {
      await expectHidden(await hide(v.auth, body));
    }
    expectWeights(await weights(v.id), {
      'issue:schools': -0.5,
      'office_type:school-board': -0.5,
      'card_type:run_against': -0.5,
    });
    expect(await hiddenKeys(v.id)).toStrictEqual([body.itemKey]);
  });

  it('personalisation off', async () => {
    const v = await member({ personalize: false });
    await insertUserAffinity(db, { userId: v.id, kind: 'issue', key: 'schools', weight: 0.2 });
    const body = await officeItem(v.id);
    await expectHidden(await hide(v.auth, body));
    expect(await hiddenKeys(v.id)).toStrictEqual([body.itemKey]);
    expect((await eventRows(v.id)).map((row) => row.event)).toStrictEqual(['hide']);
    expectWeights(await weights(v.id), { 'issue:schools': 0.2 });
  });

  it('events switch', async () => {
    const v = await member();
    const body = await officeItem(v.id);
    await db.execute(sql`update app_flags set enabled = false where key = 'feed_events_on'`);
    flagsOf(testApp.deps).invalidate();
    await expectHidden(await hide(v.auth, body));
    expect(await hiddenKeys(v.id)).toStrictEqual([body.itemKey]);
    expect(await eventRows(v.id)).toStrictEqual([]);
    expectWeights(await weights(v.id), {
      'issue:schools': -0.15,
      'office_type:school-board': -0.15,
      'card_type:run_against': -0.15,
    });
  });

  it('requires a session', async () => {
    const owner = await member();
    const body = await officeItem(owner.id);
    await expectEnvelope(await hide(null, body), 'unauthenticated');
    const now = testApp.deps.clock.now();
    const expired = await signIn(db, owner, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await hide(expired, body), 'unauthenticated');
    const deleted = await signIn(db, owner, 'bearer');
    await db.delete(sessions).where(eq(sessions.userId, owner.id));
    await expectEnvelope(await hide(deleted, body), 'unauthenticated');
    expect(await hiddenKeys(owner.id)).toStrictEqual([]);
  });

  it('needs finished onboarding', async () => {
    const v = await member({ onboardingStep: 'issues', onboardedAt: null });
    const body = await officeItem(v.id);
    await expectEnvelope(await hide(v.auth, body), 'onboarding_incomplete');
    expect(await hiddenKeys(v.id)).toStrictEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    const row = await insertUser(db);
    const cookie = await signIn(db, row, 'cookie');
    const body = await officeItem(row.id);
    await expectEnvelope(await hide(cookie, body, { origin: null }), 'origin_rejected');
    await expectEnvelope(
      await hide(cookie, body, { origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await hide(cookie, body, { client: 'ios/1.4.0', origin: testApp.deps.env.PUBLIC_URL }),
      'origin_rejected',
    );
    expect(await hiddenKeys(row.id)).toStrictEqual([]);
    await expectHidden(await hide(cookie, body));
    expect((await eventRows(row.id)).map((event) => event.platform)).toStrictEqual(['web']);
    const other = await officeItem(row.id);
    const bearer = await signIn(db, row, 'bearer');
    await expectHidden(await hide(bearer, other, { origin: null }));
    expect(await hiddenKeys(row.id)).toStrictEqual([body.itemKey, other.itemKey].sort());
  });

  it('suspended accounts cannot write', async () => {
    const v = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    const body = await officeItem(v.id);
    await expectEnvelope(await hide(v.auth, body), 'account_suspended');
    expect(await hiddenKeys(v.id)).toStrictEqual([]);
    expect(await eventRows(v.id)).toStrictEqual([]);
  });

  it('rejects invalid input', async () => {
    const v = await member();
    const good = await officeItem(v.id);
    const bodies: Array<[unknown, string]> = [
      [{ ...good, itemKey: 'office:not-an-id' }, 'itemKey'],
      [{ ...good, itemKey: 'Post:x' }, 'itemKey'],
      [{ ...good, itemKey: 12 }, 'itemKey'],
      [{ snapshotId: good.snapshotId, position: 0 }, 'itemKey'],
      [{ ...good, position: 300 }, 'position'],
      [{ ...good, position: -1 }, 'position'],
      [{ ...good, position: '0' }, 'position'],
      [{ itemKey: good.itemKey, snapshotId: good.snapshotId }, 'position'],
      [{ ...good, snapshotId: 'x' }, 'snapshotId'],
      [{ itemKey: good.itemKey, position: 0 }, 'snapshotId'],
    ];
    for (const [body, field] of bodies) {
      const response = await testApp.request.post(PATH, { auth: v.auth, body });
      const envelope = await expectEnvelope(response, 'invalid_request');
      expect(JSON.stringify(envelope), JSON.stringify(body)).toContain(field);
    }
    const malformed = await testApp.app.request(
      new URL(PATH, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${v.auth.token}`,
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
        },
        body: '{"itemKey":',
      },
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: { code: 'invalid_request' } });
    expect(await hiddenKeys(v.id)).toStrictEqual([]);
  });

  it('envelope on every error', async () => {
    const v = await member();
    const body = await officeItem(v.id);
    await expectEnvelope(await hide(v.auth, { ...body, position: 300 }), 'invalid_request');
    await expectEnvelope(await hide(null, body), 'unauthenticated');
    const midway = await member({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await hide(midway.auth, body), 'onboarding_incomplete');
    const cookie = await signIn(db, { id: v.id }, 'cookie');
    await expectEnvelope(await hide(cookie, body, { origin: null }), 'origin_rejected');
    const suspended = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    await expectEnvelope(await hide(suspended.auth, body), 'account_suspended');
    const limited = await member();
    const now = testApp.deps.clock.now();
    await insertRateCounter(db, {
      key: `u:${limited.id}:feed_hide:1m`,
      windowStart: new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS),
      count: HIDES_PER_MINUTE,
    });
    await expectEnvelope(await hide(limited.auth, body), 'rate_limited');
  });

  it('rate-limited', async () => {
    const v = await member();
    const body = await officeItem(v.id);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${v.id}:feed_hide:1m`,
      windowStart,
      count: HIDES_PER_MINUTE,
    });
    // The 61st within a minute.
    const response = await hide(v.auth, body);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await hiddenKeys(v.id)).toStrictEqual([]);
  });

  it('acts only on own resources', async () => {
    const v = await member();
    const owner = await member();
    await insertUserAffinity(db, { userId: owner.id, kind: 'issue', key: 'schools', weight: 0.1 });
    const theirs = await officeItem(owner.id);
    await expectHidden(await hide(v.auth, theirs));
    // The hide is the viewer's own; no event, no nudge, nothing of the owner's changes.
    expect(await hiddenKeys(v.id)).toStrictEqual([theirs.itemKey]);
    expect(await hiddenKeys(owner.id)).toStrictEqual([]);
    expect(await eventRows(v.id)).toStrictEqual([]);
    expect(await eventRows(owner.id)).toStrictEqual([]);
    expect((await weights(v.id)).size).toBe(0);
    expectWeights(await weights(owner.id), { 'issue:schools': 0.1 });
    // A post item of the owner's, named by its own key, changes nothing of the owner's either.
    const postItem = postSnapshotItem(newId());
    const ownersPost = await snapshot(owner.id, [postItem]);
    await expectHidden(
      await hide(v.auth, { snapshotId: ownersPost, position: 0, itemKey: postItem.key }),
    );
    expect(await eventRows(owner.id)).toStrictEqual([]);
    expect(await hiddenKeys(owner.id)).toStrictEqual([]);
  });
});
