import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  insertDistrict,
  insertFeedSnapshot,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPost,
  insertSuggestion,
  insertUser,
  insertUserAffinity,
  setUserDistricts,
  setUserIssues,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  FeedPageSchema,
  ListSuggestionsResponseSchema,
  encodeFeedCursor,
} from '@citizenrun/shared';
import type { ErrorCode, FeedPage, SuggestionReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import {
  DEFAULT_FIXTURE_POINT,
  insertLocationFixture,
  locationBody,
} from '../../testing/location.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-FEED-01 after a change of what the feed is made from (INV-20): a stored order made before the
// change is never served again, whatever its age and whoever asks for it.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const STATE = 'ZZ';
const TIMEOUT_MS = 120_000;
const AGES_S = [0, 10, 31, 3600] as const;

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
  await db.execute(
    sql`insert into state_rules (state) values (${STATE}) on conflict (state) do nothing`,
  );
});

type Viewer = { id: string; auth: TestAuth; districtId: string; districtName: string };

let nextPlace = 1;

/** A located viewer with an office in the district, an author followed with posts, and one weight. */
async function viewer(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Viewer> {
  const row = await insertUser(db, overrides);
  const districtName = `Fixture Place ${String(nextPlace++)}`;
  const jurisdiction = await insertJurisdiction(db, { state: STATE });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    name: districtName,
  });
  await setUserDistricts(db, row.id, [district.id]);
  await setUserIssues(db, row.id);
  await insertOffice(db, { jurisdictionId: jurisdiction.id, districtId: district.id });
  const author = await insertUser(db);
  await insertFollow(db, { followerId: row.id, targetType: 'user', targetId: author.id });
  for (let i = 0; i < 4; i += 1) {
    await insertPost(db, {
      authorId: author.id,
      createdAt: new Date(Date.now() - HOUR_MS - i * MINUTE_MS),
    });
  }
  await insertUserAffinity(db, { userId: row.id });
  return {
    id: row.id,
    auth: await signIn(db, row, 'bearer'),
    districtId: district.id,
    districtName,
  };
}

function feed(auth: TestAuth, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/feed', { auth, query });
}

async function page(auth: TestAuth, query: Record<string, string> = {}): Promise<FeedPage> {
  const response = await feed(auth, query);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return FeedPageSchema.parse(JSON.parse(text));
}

async function refused(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

async function setPersonalize(v: Viewer, on: boolean): Promise<void> {
  const response = await testApp.request.patch('/v1/me', {
    auth: v.auth,
    body: { personalize: on },
  });
  expect(response.status).toBe(200);
}

async function clearLocation(v: Viewer): Promise<void> {
  const response = await testApp.request.delete('/v1/me/location', { auth: v.auth });
  expect(response.status).toBe(204);
}

async function snapshotIds(userId: string): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from feed_snapshots where user_id = ${userId}::uuid order by id`,
    'objects',
  );
  return rows.map((row) => row.id);
}

function reasonPlaces(feedPage: FeedPage): (string | null)[] {
  return feedPage.items.map((item) => item.reason.params.place);
}

type Change = {
  name: string;
  from: Partial<Parameters<typeof insertUser>[1]>;
  make: (v: Viewer) => Promise<void>;
};

const CHANGES: readonly Change[] = [
  { name: 'personalize off', from: { personalize: true }, make: (v) => setPersonalize(v, false) },
  { name: 'personalize on', from: { personalize: false }, make: (v) => setPersonalize(v, true) },
  { name: 'location cleared', from: {}, make: clearLocation },
];

describe('GET /v1/feed after a change of what it is made from', () => {
  for (const change of CHANGES) {
    describe(change.name, () => {
      for (const age of AGES_S) {
        it(
          `an order ${String(age)} seconds old is not served again`,
          async () => {
            const v = await viewer(change.from);
            const old = await page(v.auth, { limit: '2' });
            expect(old.nextCursor).not.toBeNull();
            testApp.fakes.clock.advance(age * SECOND_MS);
            await change.make(v);

            // A page of the old order, and its end.
            await refused(await feed(v.auth, { cursor: old.nextCursor ?? '' }), 'snapshot_expired');
            const [stored] = await db.execute<{ n: number }>(
              sql`select jsonb_array_length(items) as n from feed_snapshots where id = ${old.snapshotId}::uuid`,
              'objects',
            );
            const end = encodeFeedCursor({ s: old.snapshotId, o: stored?.n ?? 0 });
            await refused(await feed(v.auth, { cursor: end }), 'snapshot_expired');

            // Asked at once by an ordinary request and by refreshes: one build in all.
            const [plain, ...refreshed] = await Promise.all([
              page(v.auth),
              page(v.auth, { refresh: '1' }),
              page(v.auth, { refresh: '1' }),
            ]);
            expect(plain.snapshotId).not.toBe(old.snapshotId);
            for (const each of refreshed) {
              expect(each.snapshotId).toBe(plain.snapshotId);
            }
            expect(await snapshotIds(v.id)).toHaveLength(2);

            // The new order is reused and paged as any other.
            const next = await page(v.auth, { limit: '2' });
            expect(next.snapshotId).toBe(plain.snapshotId);
            const more = await page(v.auth, { limit: '2', cursor: next.nextCursor ?? '' });
            expect(more.snapshotId).toBe(plain.snapshotId);
          },
          TIMEOUT_MS,
        );
      }
    });
  }

  it(
    'no reason names a district that was cleared',
    async () => {
      const v = await viewer();
      expect(reasonPlaces(await page(v.auth, { limit: '30' }))).toContain(v.districtName);
      await clearLocation(v);
      const after = await page(v.auth, { limit: '30' });
      expect(reasonPlaces(after)).not.toContain(v.districtName);
    },
    TIMEOUT_MS,
  );

  it(
    'no reason names the old district after a new location; the same location keeps the order',
    async () => {
      await insertLocationFixture(db, testApp.deps.clock.now());
      const v = await viewer();
      const put = async (): Promise<void> => {
        const response = await testApp.request.put('/v1/me/location', {
          auth: v.auth,
          body: locationBody(DEFAULT_FIXTURE_POINT.lat, DEFAULT_FIXTURE_POINT.lng),
        });
        expect(response.status).toBe(200);
      };
      const old = await page(v.auth, { limit: '30' });
      expect(reasonPlaces(old)).toContain(v.districtName);
      await put();
      const moved = await page(v.auth, { limit: '30' });
      expect(moved.snapshotId).not.toBe(old.snapshotId);
      expect(reasonPlaces(moved)).not.toContain(v.districtName);

      await put();
      expect((await page(v.auth)).snapshotId).toBe(moved.snapshotId);
    },
    TIMEOUT_MS,
  );

  it(
    'an unchanged setting keeps the stored order',
    async () => {
      const v = await viewer({ personalize: true });
      const first = await page(v.auth, { limit: '2' });
      await setPersonalize(v, true);
      const named = await testApp.request.patch('/v1/me', {
        auth: v.auth,
        body: { acceptsHelp: false },
      });
      expect(named.status).toBe(200);
      expect((await page(v.auth, { limit: '2' })).snapshotId).toBe(first.snapshotId);
      const more = await page(v.auth, { cursor: first.nextCursor ?? '' });
      expect(more.snapshotId).toBe(first.snapshotId);
      expect(await snapshotIds(v.id)).toHaveLength(1);
    },
    TIMEOUT_MS,
  );

  it(
    'clearing a location that is not set keeps the stored order',
    async () => {
      const v = await viewer();
      await clearLocation(v);
      const first = await page(v.auth);
      await clearLocation(v);
      expect((await page(v.auth)).snapshotId).toBe(first.snapshotId);
    },
    TIMEOUT_MS,
  );

  it(
    'a build that was running when the setting changed is neither served nor kept',
    async () => {
      const v = await viewer({ personalize: true });
      // The build waits at the hidden items, after it has read who the viewer is.
      let sent: Promise<FeedPage> | null = null;
      await getTestDb().transaction(async (tx) => {
        await tx.execute(sql`lock table feed_hides in access exclusive mode`);
        sent = page(v.auth);
        for (let round = 0; round < 300; round += 1) {
          const [waiting] = await getTestDb().execute<{ n: number }>(
            sql`select count(*)::int as n from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'`,
            'objects',
          );
          if ((waiting?.n ?? 0) > 0) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await setPersonalize(v, false);
      });
      const served = await (sent as unknown as Promise<FeedPage>);

      // The order served is the one kept, and it was made after the change.
      expect(await snapshotIds(v.id)).toEqual([served.snapshotId]);
      expect((await page(v.auth)).snapshotId).toBe(served.snapshotId);
      const [marks] = await db.execute<{ same: boolean }>(
        sql`select s.feed_revision = u.feed_revision and u.feed_revision > 0 as same
            from feed_snapshots s join users u on u.id = s.user_id
            where s.id = ${served.snapshotId}::uuid`,
        'objects',
      );
      expect(marks?.same).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'an order with no mark, made by the version before, is made again once',
    async () => {
      const v = await viewer();
      const unmarked = await insertFeedSnapshot(db, {
        userId: v.id,
        feedRevision: null,
        createdAt: new Date(testApp.deps.clock.now().getTime() - 10 * SECOND_MS),
      });
      await refused(
        await feed(v.auth, { cursor: encodeFeedCursor({ s: unmarked.id, o: 0 }) }),
        'snapshot_expired',
      );
      const first = await page(v.auth);
      expect(first.snapshotId).not.toBe(unmarked.id);
      expect((await page(v.auth)).snapshotId).toBe(first.snapshotId);
      expect(await snapshotIds(v.id)).toHaveLength(2);
    },
    TIMEOUT_MS,
  );

  it(
    'what the old order held is not left out of the orders after the change',
    async () => {
      const v = await viewer({ personalize: true });
      const offices = (feedPage: FeedPage): string[] =>
        feedPage.items.map((item) => item.key).filter((key) => key.startsWith('office:'));
      const held = offices(await page(v.auth, { limit: '30' }));
      expect(held.length).toBeGreaterThan(0);
      await setPersonalize(v, false);
      // A current order at its end; what follows it leaves out only what current orders served.
      const current = await insertFeedSnapshot(db, { userId: v.id, feedRevision: 1 });
      testApp.fakes.clock.advance(MINUTE_MS);
      const cursor = encodeFeedCursor({ s: current.id, o: 0 });
      expect(offices(await page(v.auth, { cursor, limit: '30' }))).toEqual(
        expect.arrayContaining(held),
      );
    },
    TIMEOUT_MS,
  );
});

/** The reasons of J-suggestions.build that are read from the viewer's districts. */
const DISTRICT_REASONS: readonly SuggestionReason[] = [
  'candidate_in_district',
  'candidate_on_issue',
  'declared_in_district',
  'posts_in_district',
];

describe('the suggestions made from the districts', () => {
  /** One suggestion for each reason of the districts, best first, and one for shared follows. */
  async function suggest(userId: string): Promise<void> {
    for (const [i, reason] of [...DISTRICT_REASONS, 'co_follow' as const].entries()) {
      const target = reason.startsWith('candidate_')
        ? { targetType: 'person', targetId: (await insertPerson(db)).id }
        : { targetType: 'user' };
      await insertSuggestion(db, { userId, reason, score: 1 - i / 10, ...target });
    }
  }

  /** Posts of many followed authors: the feed places its suggestions only after 14 others. */
  async function fillFeed(userId: string): Promise<void> {
    for (let i = 0; i < 20; i += 1) {
      const author = await insertUser(db);
      await insertFollow(db, { followerId: userId, targetType: 'user', targetId: author.id });
      await insertPost(db, {
        authorId: author.id,
        createdAt: new Date(Date.now() - HOUR_MS - i * MINUTE_MS),
      });
    }
  }

  async function storedReasons(userId: string): Promise<(string | null)[]> {
    const rows = await db.execute<{ reason: string | null }>(
      sql`select reason from suggestions where user_id = ${userId}::uuid order by reason`,
      'objects',
    );
    return rows.map((row) => row.reason);
  }

  async function listed(auth: TestAuth): Promise<(string | null)[]> {
    const response = await testApp.request.get('/v1/suggestions', { auth, query: { limit: '30' } });
    expect(response.status).toBe(200);
    const { items } = ListSuggestionsResponseSchema.parse(await response.json());
    return items.map((item) => item.reason);
  }

  function inFeed(feedPage: FeedPage): (string | null)[] {
    return feedPage.items.flatMap((item) =>
      item.type === 'suggested_follows' ? item.suggestions.map((each) => each.reason) : [],
    );
  }

  async function putLocation(v: Viewer): Promise<void> {
    const response = await testApp.request.put('/v1/me/location', {
      auth: v.auth,
      body: locationBody(DEFAULT_FIXTURE_POINT.lat, DEFAULT_FIXTURE_POINT.lng),
    });
    expect(response.status).toBe(200);
  }

  const all = [...DISTRICT_REASONS, 'co_follow'].sort();

  for (const [name, make] of [
    ['cleared', clearLocation],
    ['changed', putLocation],
  ] as const) {
    it(
      `go at once when the location is ${name}, and nobody else's do`,
      async () => {
        await insertLocationFixture(db, testApp.deps.clock.now());
        const v = await viewer();
        const other = await viewer();
        await fillFeed(v.id);
        await suggest(v.id);
        await suggest(other.id);
        expect(inFeed(await page(v.auth, { limit: '30' }))).toContain('candidate_in_district');

        await make(v);

        expect(await storedReasons(v.id)).toEqual(['co_follow']);
        expect(await listed(v.auth)).toEqual(['co_follow']);
        expect(inFeed(await page(v.auth, { limit: '30' }))).toEqual(['co_follow']);
        expect(await storedReasons(other.id)).toEqual(all);
      },
      TIMEOUT_MS,
    );
  }

  it(
    'stay when the same location is sent again',
    async () => {
      await insertLocationFixture(db, testApp.deps.clock.now());
      const v = await viewer();
      await putLocation(v);
      await suggest(v.id);
      await putLocation(v);
      expect(await storedReasons(v.id)).toEqual(all);
    },
    TIMEOUT_MS,
  );
});
