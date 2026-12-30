import { offices, posts, results, sessions, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  insertBlock,
  insertDistrict,
  insertElection,
  insertFeedHide,
  insertFeedSeen,
  insertFeedSnapshot,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPost,
  insertRateCounter,
  insertResult,
  insertSuggestion,
  insertUser,
  makeOffice,
  makePost,
  makeResult,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FEED_CONSTANTS,
  FEED_PAGE_LIMIT_MAX,
  FeedPageSchema,
  SET_LOCATION_ITEM_KEY,
  SUGGESTIONS_ITEM_KEY,
  deadlineItemKey,
  encodeFeedCursor,
  officeIdOfItemKey,
  officeItemKey,
  paidItemKey,
  parseFeedCursor,
  postItemKey,
  resultItemKey,
  spotlightItemKey,
  storyItemKey,
} from '@citizenrun/shared';
import type { ErrorCode, FeedPage, FeedSnapshotItem } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadSnapshot } from '../../services/feed/build-snapshot.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { FIXTURE_FEED_SCORES, loadSampleForFeed } from '../../testing/feed-sample.ts';
import { locationBody } from '../../testing/location.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-FEED-01 (TEST-feed-build, TEST-api-FEED, CTL-55). Snapshot ages are compared in deps.clock
// time, so they are moved with clock.advance(); everything the SQL compares with now() is placed
// in the past. created_at is stamped by Postgres while the fake clock is frozen at the start of
// the case, so a new build waits 60 seconds of the clock, never 31.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NEXT_BUILD_MS = 2 * FEED_CONSTANTS.snapshotMinIntervalSeconds * SECOND_MS;
const PAST_REUSE_MS = FEED_CONSTANTS.snapshotReuseHours * HOUR_MS + NEXT_BUILD_MS;
const LONG_TIMEOUT_MS = 120_000;
const SAMPLE_TIMEOUT_MS = 300_000;
const STATE = 'ZZ';
const ZONE = 'America/Chicago';
const DURHAM_COUNTY = 'tiger:county:37063';
const FEED_READS_PER_MINUTE = 120;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let testApp: TestApp;
let db: Db;

beforeAll(async () => {
  // The template's partitions are from the day it was built; feed_features has no default one.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  // Offices in a state with no state_rules row get no office card.
  await db.execute(
    sql`insert into state_rules (state) values (${STATE}) on conflict (state) do nothing`,
  );
});

function ago(ms: number): Date {
  return new Date(Date.now() - ms);
}

function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

type Viewer = { id: string; auth: TestAuth };

async function viewer(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Viewer> {
  const row = await insertUser(db, overrides);
  return { id: row.id, auth: await signIn(db, row, 'bearer') };
}

function feed(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/feed', { auth, query });
}

async function okPage(response: TestResponse): Promise<FeedPage> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return FeedPageSchema.parse(JSON.parse(text));
}

async function page(auth: TestAuth, query: Record<string, string> = {}): Promise<FeedPage> {
  return okPage(await feed(auth, query));
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return body;
}

function keysOf(feedPage: FeedPage): string[] {
  return feedPage.items.map((item) => item.key);
}

function cursorOffset(feedPage: FeedPage): number {
  if (feedPage.nextCursor === null) {
    throw new Error('The page has no cursor.');
  }
  return parseFeedCursor(feedPage.nextCursor).o;
}

async function snapshotCount(userId: string): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from feed_snapshots where user_id = ${userId}::uuid`,
    'objects',
  );
  return row?.n ?? 0;
}

async function storedItems(userId: string, snapshotId: string): Promise<FeedSnapshotItem[]> {
  const snapshot = await loadSnapshot(db, userId, snapshotId);
  if (snapshot === null) {
    throw new Error('The snapshot is not stored.');
  }
  return snapshot.items;
}

async function createdAtMs(snapshotId: string): Promise<number> {
  const [row] = await db.execute<{ ms: number | string }>(
    sql`select (extract(epoch from created_at) * 1000)::float8 as ms
        from feed_snapshots where id = ${snapshotId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The snapshot is not stored.');
  }
  return new Date(Number(row.ms)).getTime();
}

/** Follows every page of one snapshot from `first` until its cursor reaches the snapshot's end. */
async function restOfSnapshot(
  v: Viewer,
  first: FeedPage,
  limit: string,
  total: number,
): Promise<FeedPage[]> {
  const pages = [first];
  let last = first;
  while (cursorOffset(last) < total) {
    last = await page(v.auth, { cursor: last.nextCursor ?? '', limit });
    expect(last.snapshotId).toBe(first.snapshotId);
    pages.push(last);
  }
  return pages;
}

type Home = { jurisdictionId: string; districtId: string };

/** A district of a new jurisdiction in the fixture state, with the viewer living in it and three issues. */
async function locate(viewerId: string): Promise<Home> {
  const jurisdiction = await insertJurisdiction(db, { state: STATE, timezone: ZONE });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  await setUserDistricts(db, viewerId, [district.id]);
  await setUserIssues(db, viewerId);
  return { jurisdictionId: jurisdiction.id, districtId: district.id };
}

/** An established author the viewer follows, with `count` live posts, newest first, the newest an hour old. */
async function followedPosts(viewerId: string, count: number): Promise<string[]> {
  const author = await insertUser(db);
  await insertFollow(db, { followerId: viewerId, targetType: 'user', targetId: author.id });
  const rows = Array.from({ length: count }, (_, i) =>
    makePost({ authorId: author.id, createdAt: ago(HOUR_MS + i * MINUTE_MS) }),
  );
  if (rows.length > 0) {
    await db.insert(posts).values(rows);
  }
  return rows.map((row) => row.id);
}

async function firstOfficeType(): Promise<string> {
  const [row] = await db.execute<{ id: string }>(
    sql`select id from office_types order by id limit 1`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('No office type.');
  }
  return row.id;
}

/** `count` offices of the fixture state outside the viewer's district, written in one insert. */
async function stateOffices(home: Home, count: number): Promise<string[]> {
  const officeTypeId = await firstOfficeType();
  const elsewhere = await insertDistrict(db, { jurisdictionId: home.jurisdictionId });
  const rows = Array.from({ length: count }, () =>
    makeOffice({
      officeTypeId,
      jurisdictionId: home.jurisdictionId,
      districtId: elsewhere.id,
      state: STATE,
    }),
  );
  await db.insert(offices).values(rows);
  return rows.map((row) => row.id);
}

async function districtOffices(home: Home, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    ids.push((await insertOffice(db, home)).id);
  }
  return ids;
}

/** A located viewer who follows an author of `postCount` posts, with `officeCount` offices in the district. */
async function smallWorld(postCount: number, officeCount: number) {
  const v = await viewer();
  const home = await locate(v.id);
  const postIds = await followedPosts(v.id, postCount);
  const officeIds = await districtOffices(home, officeCount);
  return { v, home, postIds, officeIds };
}

describe('GET /v1/feed', () => {
  it(
    'ok',
    async () => {
      const { v } = await smallWorld(30, 3);
      const response = await feed(v.auth);
      const first = await okPage(response);
      expect(first.items).toHaveLength(FEED_CONSTANTS.pageSize);
      expect(first.nextCursor).not.toBeNull();
      expect(first.endOfFeed).toBe(false);
      expect(first.snapshotId).toMatch(UUID_PATTERN);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'first page and paging',
    async () => {
      const { v } = await smallWorld(40, 5);
      const first = await page(v.auth);
      expect(await snapshotCount(v.id)).toBe(1);
      const items = await storedItems(v.id, first.snapshotId);
      expect(items.length).toBeGreaterThan(2 * FEED_CONSTANTS.pageSize);
      expect(items.length).toBeLessThanOrEqual(FEED_CONSTANTS.snapshotMaxItems);
      const pages = await restOfSnapshot(v, first, '7', items.length);
      const served = pages.flatMap((p) => p.items);
      expect(served.map((item) => item.key)).toStrictEqual(items.map((item) => item.key));
      expect(served.map((item) => item.position)).toStrictEqual(items.map((_, i) => i));
      expect(new Set(served.map((item) => item.id)).size).toBe(served.length);
      expect(await snapshotCount(v.id)).toBe(1);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'more feeds at once than pool connections all answer with the flags not yet read',
    async () => {
      // A new test app has read no flag, and its pool holds fewer connections than this.
      const viewers = await Promise.all(Array.from({ length: 12 }, () => viewer()));
      const responses = await Promise.all(viewers.map((v) => feed(v.auth)));
      expect(responses.map((response) => response.status)).toStrictEqual(viewers.map(() => 200));
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'reuse and refresh',
    async () => {
      const { v } = await smallWorld(20, 3);
      const first = await page(v.auth);
      const again = await page(v.auth);
      expect(again.snapshotId).toBe(first.snapshotId);
      expect(again.items).toStrictEqual(first.items);

      testApp.fakes.clock.advance(NEXT_BUILD_MS);
      const refreshed = await page(v.auth, { refresh: '1' });
      expect(refreshed.snapshotId).not.toBe(first.snapshotId);
      expect(await snapshotCount(v.id)).toBe(2);

      // A snapshot over 24 hours old is replaced by a call with no cursor.
      testApp.fakes.clock.advance(PAST_REUSE_MS);
      const replaced = await page(v.auth);
      expect([first.snapshotId, refreshed.snapshotId]).not.toContain(replaced.snapshotId);
      expect(await snapshotCount(v.id)).toBe(3);
    },
    LONG_TIMEOUT_MS,
  );

  describe('one build per 30 seconds', () => {
    it(
      'a second build within 30 seconds returns the existing snapshot or 429',
      async () => {
        const { v, postIds } = await smallWorld(4, 0);
        // Two refreshes inside 30 seconds: one snapshot (PC3C-23).
        const first = await page(v.auth, { refresh: '1' });
        const second = await page(v.auth, { refresh: '1' });
        expect(second.snapshotId).toBe(first.snapshotId);
        expect(await snapshotCount(v.id)).toBe(1);

        // Paged to the end and asked at once: the continuation answers 429 (D-486).
        const items = await storedItems(v.id, first.snapshotId);
        const end = await page(v.auth, { limit: String(FEED_PAGE_LIMIT_MAX) });
        expect(cursorOffset(end)).toBe(items.length);
        const limited = await feed(v.auth, { cursor: end.nextCursor ?? '' });
        await expectEnvelope(limited, 'rate_limited');
        const age = testApp.fakes.clock.now().getTime() - (await createdAtMs(first.snapshotId));
        const left = Math.max(
          1,
          Math.ceil(FEED_CONSTANTS.snapshotMinIntervalSeconds - age / SECOND_MS),
        );
        expect(limited.headers.get('retry-after')).toBe(String(left));
        expect(await snapshotCount(v.id)).toBe(1);

        // After the window the continuation is built; a post written since is its content.
        const [author] = await db
          .select({ authorId: posts.authorId })
          .from(posts)
          .where(eq(posts.id, postIds[0] ?? ''));
        const fresh = await insertPost(db, {
          authorId: author?.authorId ?? '',
          createdAt: ago(MINUTE_MS),
        });
        testApp.fakes.clock.advance(NEXT_BUILD_MS);
        const next = await page(v.auth, { cursor: end.nextCursor ?? '' });
        expect(next.snapshotId).not.toBe(first.snapshotId);
        expect(keysOf(next)).toContain(postItemKey(fresh.id));
        expect(await snapshotCount(v.id)).toBe(2);
      },
      LONG_TIMEOUT_MS,
    );
  });

  it(
    'the feed never ends',
    async () => {
      const v = await viewer();
      const home = await locate(v.id);
      await followedPosts(v.id, 10);
      await districtOffices(home, 3);
      const stateIds = new Set(await stateOffices(home, 260));
      const limit = String(FEED_PAGE_LIMIT_MAX);

      const first = await page(v.auth, { limit });
      const firstItems = await storedItems(v.id, first.snapshotId);
      const firstPages = await restOfSnapshot(v, first, limit, firstItems.length);
      const servedKeys = new Set(firstItems.map((item) => item.key));
      const firstOffices = new Set(
        firstItems.flatMap((item) => {
          const id = officeIdOfItemKey(item.key);
          return id === null ? [] : [id];
        }),
      );

      // The continuation: no key of the last 24 hours, and state offices the first lacked.
      let last = firstPages.at(-1) ?? first;
      testApp.fakes.clock.advance(NEXT_BUILD_MS);
      const continued = await page(v.auth, { cursor: last.nextCursor ?? '', limit });
      expect(continued.snapshotId).not.toBe(first.snapshotId);
      expect(continued.endOfFeed).toBe(false);
      const continuedItems = await storedItems(v.id, continued.snapshotId);
      expect(continuedItems.length).toBeGreaterThan(0);
      expect(continuedItems.filter((item) => servedKeys.has(item.key))).toStrictEqual([]);
      const newOffices = continuedItems.flatMap((item) => {
        const id = officeIdOfItemKey(item.key);
        return id !== null && stateIds.has(id) && !firstOffices.has(id) ? [id] : [];
      });
      expect(newOffices.length).toBeGreaterThan(0);

      // Continuations until one is exhausted: endOfFeed, no cursor, the old snapshot, no row.
      const seen = new Set([...servedKeys]);
      let current = continued;
      let currentItems = continuedItems;
      let ended: FeedPage | null = null;
      for (let round = 0; round < 10 && ended === null; round += 1) {
        for (const item of currentItems) {
          expect(seen.has(item.key), item.key).toBe(false);
          seen.add(item.key);
        }
        const pages = await restOfSnapshot(v, current, limit, currentItems.length);
        last = pages.at(-1) ?? current;
        const before = await snapshotCount(v.id);
        testApp.fakes.clock.advance(NEXT_BUILD_MS);
        const next = await page(v.auth, { cursor: last.nextCursor ?? '', limit });
        if (next.endOfFeed) {
          expect(next).toStrictEqual({
            items: [],
            nextCursor: null,
            snapshotId: current.snapshotId,
            snapshotCreatedAt: current.snapshotCreatedAt,
            endOfFeed: true,
          });
          expect(await snapshotCount(v.id)).toBe(before);
          ended = next;
        } else {
          current = next;
          currentItems = await storedItems(v.id, next.snapshotId);
        }
      }
      expect(ended).not.toBeNull();
    },
    SAMPLE_TIMEOUT_MS,
  );

  describe('a new user gets 100 varied items', () => {
    /** The Durham County district's label point, from the sample. */
    async function durhamPoint(): Promise<{ lat: number; lng: number }> {
      const [row] = await db.execute<{ lat: number; lng: number }>(
        sql`select st_y(label_point) as lat, st_x(label_point) as lng
            from districts where source_key = ${DURHAM_COUNTY} and retired_at is null`,
        'objects',
      );
      if (row === undefined) {
        throw new Error('The sample has no Durham County district.');
      }
      return row;
    }

    /** Locates `v` at the Durham point through PUT /v1/me/location. */
    async function locateAtDurham(v: Viewer): Promise<void> {
      const point = await durhamPoint();
      const response = await testApp.request.put('/v1/me/location', {
        auth: v.auth,
        body: locationBody(point.lat, point.lng),
      });
      expect(response.status, await response.text()).toBe(200);
    }

    /** The three issues with the most office_issues rows among the offices of `userId`'s districts, ties by sort. */
    async function topIssues(userId: string): Promise<string[]> {
      const rows = await db.execute<{ issue_id: string }>(
        sql`select oi.issue_id
            from user_districts ud
            join offices o on o.district_id = ud.district_id
            join office_issues oi on oi.office_id = o.id
            join issues i on i.id = oi.issue_id
            where ud.user_id = ${userId}::uuid and o.retired_at is null and not o.placeholder
            group by oi.issue_id, i.sort
            order by count(*) desc, i.sort
            limit 3`,
        'objects',
      );
      expect(rows).toHaveLength(3);
      return rows.map((row) => row.issue_id);
    }

    /** The factory additions both runs share: results 40 days old and three suggestions. */
    async function additions(v: Viewer, issueIds: readonly string[]): Promise<void> {
      const now = testApp.fakes.clock.now();
      const matching = await db.execute<{ id: string }>(
        sql`select distinct o.id
            from offices o
            join office_issues oi on oi.office_id = o.id
            where o.retired_at is null and not o.placeholder
              and o.decided_in is distinct from 'primary'
              and oi.issue_id = any(${sql.param([...issueIds])}::text[])
            order by o.id`,
        'objects',
      );
      const electionDate = utcDate(new Date(now.getTime() - 40 * DAY_MS));
      const rows = matching.map((office) =>
        makeResult({
          officeId: office.id,
          electionDate,
          kind: 'general',
          contested: false,
          totalVotes: 900,
          winnerVotes: 900,
          certified: true,
        }),
      );
      for (let i = 0; i < rows.length; i += 500) {
        await db.insert(results).values(rows.slice(i, i + 500));
      }
      for (let i = 0; i < 3; i += 1) {
        const target = await insertUser(db);
        await insertSuggestion(db, {
          userId: v.id,
          targetType: 'user',
          targetId: target.id,
          score: 3 - i,
        });
      }
    }

    /**
     * What a real location has beyond the sample, in the Durham County district, every office last
     * changed 60 days ago: a result inside the results window, enough paid offices for the paid
     * card, and five seats holding `issueId`, easier to win than any sample office, so they head
     * that issue's spotlight ahead of the offices the first cards use.
     */
    async function localAdditions(issueId: string): Promise<void> {
      const now = testApp.fakes.clock.now();
      const [county] = await db.execute<{ id: string }>(
        sql`select id from districts where source_key = ${DURHAM_COUNTY} and retired_at is null`,
        'objects',
      );
      if (county === undefined) {
        throw new Error('The sample has no Durham County district.');
      }
      const local = { districtId: county.id, changedAt: new Date(now.getTime() - 60 * DAY_MS) };
      const decided = await insertOffice(db, local);
      await insertResult(db, {
        officeId: decided.id,
        electionDate: utcDate(new Date(now.getTime() - 10 * DAY_MS)),
        kind: 'general',
        totalVotes: 10_000,
        winnerVotes: 6_000,
        marginVotes: 2_000,
        contested: true,
        certified: true,
      });
      for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices; i += 1) {
        await insertOffice(db, {
          ...local,
          payAnnualCents: FEED_CONSTANTS.sources.paidMinAnnualCents,
        });
      }
      const { scale, pivot, termFactor } = FIXTURE_FEED_SCORES;
      const ease = 80; // test fixture: above the sample's FIXTURE_FEED_SCORES.ease
      for (let i = 0; i < FEED_CONSTANTS.carouselMaxOffices; i += 1) {
        const seat = await insertOffice(db, {
          ...local,
          scale: String(scale),
          pivot: String(pivot),
          termFactor: String(termFactor),
          ease: String(ease),
          rankBase: String((scale * pivot * termFactor * ease) / 100),
        });
        await setOfficeIssues(db, seat.id, [{ issueId, relevance: 3 }]);
      }
    }

    async function collect(v: Viewer): Promise<FeedPage['items']> {
      const served: FeedPage['items'] = [];
      let cursor: string | null = null;
      for (let request = 0; request < 40 && served.length < 100; request += 1) {
        testApp.fakes.clock.advance(NEXT_BUILD_MS);
        const query: Record<string, string> = { limit: String(FEED_PAGE_LIMIT_MAX) };
        if (cursor !== null) {
          query['cursor'] = cursor;
        }
        const next = await page(v.auth, query);
        served.push(...next.items);
        if (next.endOfFeed) {
          break;
        }
        cursor = next.nextCursor;
      }
      return served;
    }

    function expectVaried(served: FeedPage['items']): void {
      expect(served.length).toBeGreaterThanOrEqual(100);
      const keys = served.map((item) => item.key);
      expect(new Set(keys).size).toBe(keys.length);
      const firstHundred = served.slice(0, 100);
      const counts: Record<string, number> = {};
      for (const item of firstHundred) {
        counts[item.type] = (counts[item.type] ?? 0) + 1;
      }
      expect(Object.keys(counts).length, JSON.stringify(counts)).toBeGreaterThanOrEqual(5);
      const officeKeys = keys.filter((key) => key.startsWith('office:'));
      expect(new Set(officeKeys).size).toBe(officeKeys.length);
    }

    it(
      'with a location',
      async () => {
        const now = testApp.fakes.clock.now();
        await loadSampleForFeed(db, now);
        const v = await viewer();
        await locateAtDurham(v);
        const issueIds = await topIssues(v.id);
        await setUserIssues(
          db,
          v.id,
          issueIds.map((issueId) => ({ issueId })),
        );
        await additions(v, issueIds);
        // A filing window opened 5 days ago on one of the viewer's district offices.
        const [office] = await db.execute<{ id: string }>(
          sql`select o.id from user_districts ud
              join offices o on o.district_id = ud.district_id
              where ud.user_id = ${v.id}::uuid and o.retired_at is null and not o.placeholder
              order by o.id limit 1`,
          'objects',
        );
        if (office === undefined) {
          throw new Error('The viewer has no district office.');
        }
        const deadline = utcDate(new Date(now.getTime() + 20 * DAY_MS));
        const election = await insertElection(db, {
          officeId: office.id,
          filingOpens: utcDate(new Date(now.getTime() - 5 * DAY_MS)),
          filingDeadline: deadline,
          electionDate: utcDate(new Date(now.getTime() + 90 * DAY_MS)),
        });
        await db
          .update(offices)
          .set({ nextElectionId: election.id, nextFilingDeadline: deadline })
          .where(eq(offices.id, office.id));
        const lastIssue = issueIds[issueIds.length - 1];
        if (lastIssue === undefined) {
          throw new Error('The viewer has no issue.');
        }
        await localAdditions(lastIssue);

        expectVaried(await collect(v));
      },
      SAMPLE_TIMEOUT_MS,
    );

    it(
      'with no location',
      async () => {
        await loadSampleForFeed(db, testApp.fakes.clock.now());
        // The issues are those of a user at the Durham point; the viewer itself has no location.
        const probe = await viewer();
        await locateAtDurham(probe);
        const issueIds = await topIssues(probe.id);
        const v = await viewer();
        await setUserIssues(
          db,
          v.id,
          issueIds.map((issueId) => ({ issueId })),
        );
        await additions(v, issueIds);

        const served = await collect(v);
        expectVaried(served);
        expect(served.map((item) => item.key)).toContain(SET_LOCATION_ITEM_KEY);
      },
      SAMPLE_TIMEOUT_MS,
    );
  });

  it(
    'no location',
    async () => {
      const v = await viewer();
      await setUserIssues(db, v.id);
      await followedPosts(v.id, 5);
      // Offices elsewhere: the nation source still reaches them.
      const jurisdiction = await insertJurisdiction(db, { state: STATE, timezone: ZONE });
      await districtOffices(
        {
          jurisdictionId: jurisdiction.id,
          districtId: (await insertDistrict(db, { jurisdictionId: jurisdiction.id })).id,
        },
        3,
      );
      const limit = String(FEED_PAGE_LIMIT_MAX);

      const first = await page(v.auth, { limit });
      const items = await storedItems(v.id, first.snapshotId);
      expect(items.filter((item) => item.type === 'set_location')).toHaveLength(1);
      const pages = await restOfSnapshot(v, first, limit, items.length);
      const served = pages.flatMap((p) => p.items);
      expect(served.filter((item) => item.type === 'set_location')).toHaveLength(1);
      // The notice itself carries the district reason (L-feed-reasons); nothing else may.
      expect(
        served.filter(
          (item) =>
            item.key !== SET_LOCATION_ITEM_KEY &&
            (item.reason.code === 'district' || item.reason.code === 'state'),
        ),
      ).toStrictEqual([]);

      // Shown 3 days ago: a new build has no notice; 8 days ago: it has (L-feed-drop).
      await insertFeedSeen(db, {
        userId: v.id,
        itemKey: SET_LOCATION_ITEM_KEY,
        lastShownAt: ago(3 * DAY_MS),
      });
      testApp.fakes.clock.advance(NEXT_BUILD_MS);
      const recent = await page(v.auth, { refresh: '1', limit });
      expect(recent.snapshotId).not.toBe(first.snapshotId);
      expect((await storedItems(v.id, recent.snapshotId)).map((item) => item.key)).not.toContain(
        SET_LOCATION_ITEM_KEY,
      );
      await db.execute(
        sql`update feed_seen set last_shown_at = ${ago(8 * DAY_MS)}
            where user_id = ${v.id}::uuid and item_key = ${SET_LOCATION_ITEM_KEY}`,
      );
      testApp.fakes.clock.advance(NEXT_BUILD_MS);
      const old = await page(v.auth, { refresh: '1', limit });
      expect(old.snapshotId).not.toBe(recent.snapshotId);
      expect((await storedItems(v.id, old.snapshotId)).map((item) => item.key)).toContain(
        SET_LOCATION_ITEM_KEY,
      );
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'drops what must not show',
    async () => {
      const v = await viewer();
      const home = await locate(v.id);
      const author = await insertUser(db);
      await insertFollow(db, { followerId: v.id, targetType: 'user', targetId: author.id });
      const kept = await insertPost(db, { authorId: author.id, createdAt: ago(HOUR_MS) });
      const removed = await insertPost(db, {
        authorId: author.id,
        createdAt: ago(2 * HOUR_MS),
        status: 'removed',
      });
      const held = await insertPost(db, {
        authorId: author.id,
        createdAt: ago(3 * HOUR_MS),
        status: 'held',
      });
      const hidden = await insertPost(db, { authorId: author.id, createdAt: ago(4 * HOUR_MS) });
      await insertFeedHide(db, { userId: v.id, itemKey: postItemKey(hidden.id) });
      const blocked = await insertUser(db);
      await insertFollow(db, { followerId: v.id, targetType: 'user', targetId: blocked.id });
      const blockedPost = await insertPost(db, {
        authorId: blocked.id,
        createdAt: ago(HOUR_MS),
      });
      await insertBlock(db, { blockerId: v.id, blockedId: blocked.id });
      const [seenRecently = '', seenLongAgo = ''] = await districtOffices(home, 2);
      await insertFeedSeen(db, {
        userId: v.id,
        itemKey: officeItemKey(seenRecently),
        lastShownAt: ago(6 * DAY_MS),
      });
      await insertFeedSeen(db, {
        userId: v.id,
        itemKey: officeItemKey(seenLongAgo),
        lastShownAt: ago(8 * DAY_MS),
      });

      const first = await page(v.auth, { limit: String(FEED_PAGE_LIMIT_MAX) });
      const stored = (await storedItems(v.id, first.snapshotId)).map((item) => item.key);
      const served = keysOf(first);
      for (const keys of [stored, served]) {
        expect(keys).toContain(postItemKey(kept.id));
        expect(keys).toContain(officeItemKey(seenLongAgo));
        for (const absent of [
          postItemKey(removed.id),
          postItemKey(held.id),
          postItemKey(hidden.id),
          postItemKey(blockedPost.id),
          officeItemKey(seenRecently),
        ]) {
          expect(keys).not.toContain(absent);
        }
      }
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'a hidden key never returns',
    async () => {
      const { v } = await smallWorld(30, 0);
      const first = await page(v.auth);
      const items = await storedItems(v.id, first.snapshotId);
      const onPageTwo = items[FEED_CONSTANTS.pageSize + 1]?.key ?? '';
      expect(onPageTwo).not.toBe('');
      await insertFeedHide(db, { userId: v.id, itemKey: onPageTwo });

      const second = await page(v.auth, { cursor: first.nextCursor ?? '' });
      expect(second.snapshotId).toBe(first.snapshotId);
      expect(keysOf(second)).not.toContain(onPageTwo);
      expect(second.items.length).toBe(FEED_CONSTANTS.pageSize);

      testApp.fakes.clock.advance(NEXT_BUILD_MS);
      const rebuilt = await page(v.auth, { refresh: '1' });
      expect(rebuilt.snapshotId).not.toBe(first.snapshotId);
      expect((await storedItems(v.id, rebuilt.snapshotId)).map((item) => item.key)).not.toContain(
        onPageTwo,
      );
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'a post held or suspended after the build is dropped',
    async () => {
      const v = await viewer();
      await locate(v.id);
      const heldLater = await followedPosts(v.id, 15);
      const suspendedLater = await followedPosts(v.id, 15);
      const first = await page(v.auth, { limit: '1' });
      const items = (await storedItems(v.id, first.snapshotId)).map((item) => item.key);
      const heldKey = postItemKey(heldLater[1] ?? '');
      const [suspendedAuthor] = await db
        .select({ id: posts.authorId })
        .from(posts)
        .where(eq(posts.id, suspendedLater[0] ?? ''));
      expect(items).toContain(heldKey);

      await db
        .update(posts)
        .set({ status: 'held' })
        .where(eq(posts.id, heldLater[1] ?? ''));
      await db
        .update(users)
        .set({ status: 'suspended', suspendedAt: new Date() })
        .where(eq(users.id, suspendedAuthor?.id ?? ''));

      const rest = await page(v.auth, {
        cursor: first.nextCursor ?? '',
        limit: String(FEED_PAGE_LIMIT_MAX),
      });
      expect(rest.snapshotId).toBe(first.snapshotId);
      const served = keysOf(rest);
      expect(served).not.toContain(heldKey);
      for (const id of suspendedLater) {
        expect(served).not.toContain(postItemKey(id));
      }
      expect(served).toContain(postItemKey(heldLater[2] ?? ''));
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'cursor errors',
    async () => {
      const { v } = await smallWorld(15, 0);
      const first = await page(v.auth);
      const cursor = first.nextCursor ?? '';

      // Another user's cursor: 409.
      const other = await viewer();
      await expectEnvelope(await feed(other.auth, { cursor }), 'snapshot_expired');

      // Not base64url JSON, an offset above 300, an offset beyond the snapshot: 400.
      await expectEnvelope(await feed(v.auth, { cursor: 'not a cursor!' }), 'invalid_cursor');
      const raw = (value: unknown): string =>
        Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
      await expectEnvelope(
        await feed(v.auth, {
          cursor: raw({ s: first.snapshotId, o: FEED_CONSTANTS.snapshotMaxItems + 1 }),
        }),
        'invalid_cursor',
      );
      const items = await storedItems(v.id, first.snapshotId);
      await expectEnvelope(
        await feed(v.auth, {
          cursor: encodeFeedCursor({ s: first.snapshotId, o: items.length + 1 }),
        }),
        'invalid_cursor',
      );

      // A cursor to a snapshot older than 24 hours: 409.
      testApp.fakes.clock.advance(PAST_REUSE_MS);
      await expectEnvelope(await feed(v.auth, { cursor }), 'snapshot_expired');
    },
    LONG_TIMEOUT_MS,
  );

  it(
    "refresh with a cursor pages the cursor's snapshot",
    async () => {
      const { v } = await smallWorld(30, 0);
      const first = await page(v.auth);
      const before = await snapshotCount(v.id);
      testApp.fakes.clock.advance(NEXT_BUILD_MS);
      const next = await page(v.auth, { cursor: first.nextCursor ?? '', refresh: '1' });
      expect(next.snapshotId).toBe(first.snapshotId);
      expect(next.items[0]?.position).toBe(FEED_CONSTANTS.pageSize);
      expect(await snapshotCount(v.id)).toBe(before);
    },
    LONG_TIMEOUT_MS,
  );

  it('needs finished onboarding', async () => {
    const v = await viewer({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await feed(v.auth), 'onboarding_incomplete');
    expect(await snapshotCount(v.id)).toBe(0);
  });

  it('requires a session', async () => {
    await expectEnvelope(await feed(null), 'unauthenticated');
    const row = await insertUser(db);
    const now = testApp.fakes.clock.now();
    const expired = await signIn(db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await feed(expired), 'unauthenticated');
    const deleted = await signIn(db, row, 'bearer');
    await db.delete(sessions).where(eq(sessions.userId, row.id));
    await expectEnvelope(await feed(deleted), 'unauthenticated');
    expect(await snapshotCount(row.id)).toBe(0);
  });

  it('rejects invalid input', async () => {
    const v = await viewer();
    const cases: Array<[Record<string, string>, string]> = [
      [{ limit: '0' }, 'limit'],
      [{ limit: '31' }, 'limit'],
      [{ limit: 'x' }, 'limit'],
      [{ refresh: '2' }, 'refresh'],
      [{ cursor: 'a'.repeat(513) }, 'cursor'],
    ];
    for (const [query, field] of cases) {
      const body = await expectEnvelope(await feed(v.auth, query), 'invalid_request');
      expect(body, JSON.stringify(query)).toMatchObject({
        error: { fields: { [field]: expect.any(String) } },
      });
    }
    expect(await snapshotCount(v.id)).toBe(0);
  });

  it(
    'envelope on every error',
    async () => {
      const { v } = await smallWorld(3, 0);
      await expectEnvelope(await feed(v.auth, { limit: '0' }), 'invalid_request');
      await expectEnvelope(await feed(v.auth, { cursor: 'garbage!' }), 'invalid_cursor');
      await expectEnvelope(await feed(null), 'unauthenticated');
      const midway = await viewer({ onboardingStep: 'location', onboardedAt: null });
      await expectEnvelope(await feed(midway.auth), 'onboarding_incomplete');
      const first = await page(v.auth, { limit: String(FEED_PAGE_LIMIT_MAX) });
      const other = await viewer();
      await expectEnvelope(
        await feed(other.auth, { cursor: first.nextCursor ?? '' }),
        'snapshot_expired',
      );
      await expectEnvelope(await feed(v.auth, { cursor: first.nextCursor ?? '' }), 'rate_limited');
    },
    LONG_TIMEOUT_MS,
  );

  it('rate-limited', async () => {
    const v = await viewer();
    const now = testApp.fakes.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${v.id}:feed:1m`,
      windowStart,
      count: FEED_READS_PER_MINUTE,
    });
    const response = await feed(v.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await snapshotCount(v.id)).toBe(0);
  });

  it(
    'suspended accounts can still read',
    async () => {
      const v = await viewer({ status: 'suspended', suspendedAt: ago(HOUR_MS) });
      await followedPosts(v.id, 3);
      const first = await page(v.auth);
      expect(first.items.length).toBeGreaterThan(0);
    },
    LONG_TIMEOUT_MS,
  );

  describe('no query per item', () => {
    type Stored = Omit<FeedSnapshotItem, 'key' | 'type' | 'ref'>;
    const common: Stored = {
      reason: 'popular',
      reason_ref: null,
      explore: false,
      issue_id: null,
      office_type_id: null,
      score: 1,
      features: null,
    };

    /** The statements of one page read with a cursor at 0 (no build), after a warm-up request. */
    async function statementsFor(v: Viewer, items: FeedSnapshotItem[]): Promise<number> {
      const row = await insertFeedSnapshot(db, { userId: v.id, items });
      const cursor = encodeFeedCursor({ s: row.id, o: 0 });
      const limit = String(items.length);
      const result = await page(v.auth, { cursor, limit });
      expect(result.items.map((item) => item.key)).toStrictEqual(items.map((item) => item.key));
      return testApp.statementCount();
    }

    async function warmViewer(): Promise<Viewer> {
      const v = await viewer();
      const row = await insertFeedSnapshot(db, { userId: v.id, items: [] });
      await feed(v.auth, { cursor: encodeFeedCursor({ s: row.id, o: 0 }) });
      return v;
    }

    async function postItems(count: number): Promise<FeedSnapshotItem[]> {
      const author = await insertUser(db);
      const rows = Array.from({ length: count }, (_, i) =>
        makePost({ authorId: author.id, createdAt: ago(HOUR_MS + i * MINUTE_MS) }),
      );
      await db.insert(posts).values(rows);
      return rows.map((row) => ({
        ...common,
        key: postItemKey(row.id),
        type: 'post',
        ref: { post_id: row.id },
      }));
    }

    async function runAgainstItems(count: number): Promise<FeedSnapshotItem[]> {
      const items: FeedSnapshotItem[] = [];
      for (let i = 0; i < count; i += 1) {
        const office = await insertOffice(db);
        items.push({
          ...common,
          key: officeItemKey(office.id),
          type: 'run_against',
          ref: { office_id: office.id, person_id: null },
        });
      }
      return items;
    }

    async function threeOffices(): Promise<string[]> {
      const ids: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        ids.push((await insertOffice(db)).id);
      }
      return ids;
    }

    /** One stored item of each of the 11 card types live in this milestone; `n` picks distinct keys. */
    async function oneOfEach(n: 0 | 1, viewerId: string): Promise<FeedSnapshotItem[]> {
      const [issueRow] = await db.execute<{ id: string }>(
        sql`select id from issues order by sort offset ${n} limit 1`,
        'objects',
      );
      const officeTypeId = await firstOfficeType();
      const post = (await postItems(1))[0];
      const runAgainst = (await runAgainstItems(1))[0];
      if (post === undefined || runAgainst === undefined || issueRow === undefined) {
        throw new Error('A fixture item is missing.');
      }
      const sleeperOffice = await insertOffice(db);
      const sleeperResult = await insertResult(db, {
        officeId: sleeperOffice.id,
        contested: false,
        totalVotes: 900,
        winnerVotes: 900,
        electionDate: utcDate(ago(60 * DAY_MS)),
      });
      const deadlineOffice = await insertOffice(db);
      const election = await insertElection(db, { officeId: deadlineOffice.id });
      const resultsOffice = await insertOffice(db);
      const result = await insertResult(db, {
        officeId: resultsOffice.id,
        electionDate: utcDate(ago(10 * DAY_MS)),
      });
      const suggested = await insertUser(db);
      await insertSuggestion(db, { userId: viewerId, targetType: 'user', targetId: suggested.id });
      const year = new Date().getUTCFullYear() + 1 + n;
      return [
        post,
        runAgainst,
        {
          ...common,
          key: officeItemKey(sleeperOffice.id),
          type: 'sleeper_win',
          ref: { office_id: sleeperOffice.id, result_id: sleeperResult.id, sleeper: 'uncontested' },
        },
        {
          ...common,
          key: spotlightItemKey(issueRow.id),
          type: 'issue_spotlight',
          ref: { issue_id: issueRow.id, scope: 'nation', office_ids: await threeOffices() },
        },
        {
          ...common,
          key: deadlineItemKey(election.id),
          type: 'deadline',
          ref: {
            office_id: deadlineOffice.id,
            election_id: election.id,
            trigger: 'closing',
            pinned: false,
          },
        },
        {
          ...common,
          key: paidItemKey(n === 0 ? 'state' : 'nation'),
          type: 'paid_offices',
          ref: { scope: n === 0 ? 'state' : 'nation', office_ids: await threeOffices() },
        },
        {
          ...common,
          key: resultItemKey(result.id),
          type: 'results',
          ref: { office_id: resultsOffice.id, result_id: result.id },
        },
        {
          ...common,
          key: storyItemKey(officeTypeId, year),
          type: 'nationwide_story',
          ref: {
            office_type_id: officeTypeId,
            election_year: year,
            states: ['ZX', 'ZY', STATE],
            office_ids: await threeOffices(),
          },
        },
        {
          ...common,
          key: SUGGESTIONS_ITEM_KEY,
          type: 'suggested_follows',
          ref: { targets: [{ type: 'user', id: suggested.id }] },
        },
        { ...common, key: SET_LOCATION_ITEM_KEY, type: 'set_location', ref: {} },
        { ...common, key: CONFIRM_DISTRICTS_ITEM_KEY, type: 'confirm_districts', ref: {} },
      ];
    }

    it(
      'no query per item',
      async () => {
        const v = await warmViewer();
        expect(await statementsFor(v, await postItems(20))).toBe(
          await statementsFor(v, await postItems(1)),
        );
        expect(await statementsFor(v, await runAgainstItems(20))).toBe(
          await statementsFor(v, await runAgainstItems(1)),
        );
        const once = await oneOfEach(0, v.id);
        expect(new Set(once.map((item) => item.type)).size).toBe(11);
        const second = await oneOfEach(1, v.id);
        const twice = once.flatMap((item, i) => {
          const pair = second[i];
          return pair === undefined ? [item] : [item, pair];
        });
        expect(twice).toHaveLength(22);
        const forTwice = await statementsFor(v, twice);
        const forOnce = await statementsFor(v, once);
        expect(forTwice).toBeLessThanOrEqual(forOnce);
      },
      LONG_TIMEOUT_MS,
    );
  });

  it(
    'never cached',
    async () => {
      const { v } = await smallWorld(3, 0);
      const ok = await feed(v.auth);
      expect(ok.status).toBe(200);
      expect(ok.headers.get('cache-control')).toBe('no-store');
      const failed = await feed(v.auth, { limit: '0' });
      expect(failed.status).toBe(400);
      expect(failed.headers.get('cache-control')).toBe('no-store');
      const loggedOut = await feed(null);
      expect(loggedOut.headers.get('cache-control')).toBe('no-store');
    },
    LONG_TIMEOUT_MS,
  );

  it('the arm is rules while no model is active', async () => {
    const { v } = await smallWorld(3, 0);
    await page(v.auth);
    const rows = await db.execute<{ arm: string }>(
      sql`select arm from feed_snapshots where user_id = ${v.id}::uuid`,
      'objects',
    );
    expect(rows.map((row) => row.arm)).toStrictEqual(['rules']);
  });
});

describe('GET /v1/feed, reposts', () => {
  /** A user the viewer follows, signed in, who reposts and shares through the routes. */
  async function followedUser(viewerId: string): Promise<Viewer> {
    const followed = await viewer();
    await insertFollow(db, { followerId: viewerId, targetType: 'user', targetId: followed.id });
    return followed;
  }

  async function repostOf(postId: string, by: Viewer): Promise<string> {
    const response = await testApp.request.post(`/v1/posts/${postId}/repost`, {
      auth: by.auth,
      body: {},
    });
    const text = await response.text();
    expect(response.status, text).toBe(201);
    return (JSON.parse(text) as { id: string }).id;
  }

  it(
    'reposts',
    async () => {
      const v = await viewer();
      await setUserIssues(db, v.id);
      const r = await followedUser(v.id);
      // P's author is not followed.
      const p = await insertPost(db, { createdAt: ago(2 * HOUR_MS) });
      const first = await repostOf(p.id, r);

      const one = await page(v.auth, { refresh: '1' });
      const reposted = one.items.filter((item) => item.key === postItemKey(p.id));
      expect(reposted).toHaveLength(1);
      const [item] = reposted;
      if (item?.type !== 'repost') {
        throw new Error('P is not served as a repost item.');
      }
      expect(item.original.id).toBe(p.id);
      expect(item.reposts.map((entry) => [entry.id, entry.author.id])).toEqual([[first, r.id]]);
      expect(item.repostCount).toBe(1);

      // Two more followed users repost P: one item, the newest reposter first.
      const s = await followedUser(v.id);
      await repostOf(p.id, s);
      const t = await followedUser(v.id);
      const newest = await repostOf(p.id, t);
      // A followed user's office share is served as its own item.
      const office = await insertOffice(db);
      const sharer = await followedUser(v.id);
      const shared = await testApp.request.post(`/v1/offices/${office.id}/share`, {
        auth: sharer.auth,
        body: {},
      });
      expect(shared.status).toBe(201);
      const shareId = (JSON.parse(await shared.text()) as { id: string }).id;

      testApp.fakes.clock.advance(NEXT_BUILD_MS);
      const three = await page(v.auth, { refresh: '1' });
      expect(three.snapshotId).not.toBe(one.snapshotId);
      const merged = three.items.filter((entry) => entry.key === postItemKey(p.id));
      expect(merged).toHaveLength(1);
      const [collapsed] = merged;
      if (collapsed?.type !== 'repost') {
        throw new Error('P is not served as a repost item.');
      }
      expect(collapsed.reposts[0]?.id).toBe(newest);
      expect(collapsed.reposts[0]?.author.id).toBe(t.id);
      expect(collapsed.reposts.map((entry) => entry.author.id)).toEqual([t.id, s.id, r.id]);
      expect(collapsed.repostCount).toBe(3);
      const shares = three.items.filter((entry) => entry.type === 'office_share');
      expect(shares).toHaveLength(1);
      const [share] = shares;
      if (share?.type !== 'office_share') {
        throw new Error('The share is not served.');
      }
      expect(share.post.id).toBe(shareId);
      expect(share.post.sharedOffice?.id).toBe(office.id);
      expect(share.post.author.id).toBe(sharer.id);
    },
    LONG_TIMEOUT_MS,
  );
});
