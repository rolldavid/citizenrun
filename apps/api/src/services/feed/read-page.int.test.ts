import { randomUUID } from 'node:crypto';
import {
  feedHides,
  issues,
  officeTypes,
  offices,
  people,
  posts,
  results,
  suggestions,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  insertBlock,
  insertCandidacy,
  insertCandidacyFiling,
  insertDistrict,
  insertElection,
  insertFeedHide,
  insertFeedSnapshot,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertRecordBody,
  insertReport,
  insertRepost,
  insertResult,
  insertSuggestion,
  insertUser,
  makePost,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  FEED_CONSTANTS,
  FeedPageSchema,
  candidacyItemKey,
  deadlineItemKey,
  officeItemKey,
  paidItemKey,
  parseFeedCursor,
  postItemKey,
  spotlightItemKey,
  storyItemKey,
  CONFIRM_DISTRICTS_ITEM_KEY,
  SET_LOCATION_ITEM_KEY,
  SUGGESTIONS_ITEM_KEY,
} from '@citizenrun/shared';
import type { FeedItem, FeedPage, FeedReasonView, FeedSnapshotItem } from '@citizenrun/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { recordContextReader } from '../records/context.ts';
import { loadSnapshot } from './build-snapshot.ts';
import type { FeedSnapshotRow } from './build-snapshot.ts';
import { filedCounts } from './read-page-facts.ts';
import { readFeedPage } from './read-page.ts';
import { recordFeedEvents } from './record-events.ts';
import { buildSuggestionViews } from './suggestion-views.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// L-feed-page on factory rows: snapshots are stored as built items, then read back page by page.
// What the SQL compares with now() is set in the past or changed in place between two reads.

const HOUR_MS = 60 * 60 * 1000;
const LONG_TIMEOUT_MS = 120_000;

let app: TestApp;
let db: Db;

beforeAll(async () => {
  // The template's partitions are from the day it was built; feed_features has no default one.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  app = await createTestApp();
  db = app.deps.db;
  await db.execute(
    sql`insert into state_rules (state) values ('ZZ'), ('ZX'), ('ZY') on conflict (state) do nothing`,
  );
});

function plusDays(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function ago(ms: number): Date {
  return new Date(Date.now() - ms);
}

type StoredExtras = Partial<
  Pick<FeedSnapshotItem, 'reason' | 'reason_ref' | 'explore' | 'features'>
>;

function stored(extras: StoredExtras = {}) {
  return {
    reason: extras.reason ?? 'popular',
    reason_ref: extras.reason_ref ?? null,
    explore: extras.explore ?? false,
    issue_id: null,
    office_type_id: null,
    score: 1,
    features: extras.features ?? null,
  };
}

function postItem(postId: string, extras: StoredExtras = {}): FeedSnapshotItem {
  return { ...stored(extras), key: postItemKey(postId), type: 'post', ref: { post_id: postId } };
}

function runAgainstItem(
  officeId: string,
  personId: string | null,
  extras: StoredExtras = {},
): FeedSnapshotItem {
  return {
    ...stored(extras),
    key: officeItemKey(officeId),
    type: 'run_against',
    ref: { office_id: officeId, person_id: personId },
  };
}

function suggestionsItem(
  targets: { type: 'user' | 'person' | 'office'; id: string }[],
  extras: StoredExtras = {},
): FeedSnapshotItem {
  return {
    ...stored(extras),
    key: SUGGESTIONS_ITEM_KEY,
    type: 'suggested_follows',
    ref: { targets },
  };
}

type SnapshotOptions = { logFeatures?: boolean; arm?: 'rules' | 'model'; modelVersion?: string };

async function storeSnapshot(
  viewerId: string,
  items: FeedSnapshotItem[],
  options: SnapshotOptions = {},
): Promise<FeedSnapshotRow> {
  const row = await insertFeedSnapshot(db, {
    userId: viewerId,
    items,
    logFeatures: options.logFeatures ?? false,
    arm: options.arm ?? 'rules',
    modelVersion: options.modelVersion ?? null,
  });
  const snapshot = await loadSnapshot(db, viewerId, row.id);
  if (snapshot === null) {
    throw new Error('The stored snapshot was not found.');
  }
  return snapshot;
}

async function readPage(
  snapshot: FeedSnapshotRow,
  offset: number,
  limit: number,
  featuresOn = true,
  now = new Date(),
): Promise<FeedPage> {
  const record = await recordContextReader(app.deps, now);
  const page = await db.transaction((tx) =>
    readFeedPage(
      tx,
      { id: snapshot.userId },
      snapshot,
      offset,
      limit,
      now,
      { modelCache: app.deps.modelCache, isFlagOn: () => Promise.resolve(featuresOn) },
      { ...civicReadContextOf(app.deps), record },
    ),
  );
  // Exactly the declared keys: parsing strips any other, so the two would differ.
  expect(FeedPageSchema.parse(page)).toStrictEqual(page);
  return page;
}

function keysOf(page: FeedPage): string[] {
  return page.items.map((item) => item.key);
}

function offsetOf(page: FeedPage): number {
  if (page.nextCursor === null) {
    throw new Error('The page has no next cursor.');
  }
  return parseFeedCursor(page.nextCursor).o;
}

function itemOf<T extends FeedItem['type']>(
  page: FeedPage,
  key: string,
  type: T,
): Extract<FeedItem, { type: T }> {
  const found = page.items.find((item) => item.key === key);
  if (found?.type !== type) {
    throw new Error(`No ${type} item with the key.`);
  }
  return found as Extract<FeedItem, { type: T }>;
}

/** `count` live posts of one author, written in one statement. */
async function bulkPosts(count: number): Promise<string[]> {
  const author = await insertUser(db);
  const rows = Array.from({ length: count }, (_, i) =>
    makePost({ authorId: author.id, createdAt: ago((count - i) * HOUR_MS) }),
  );
  await db.insert(posts).values(rows);
  return rows.map((row) => row.id);
}

async function firstOfficeType(): Promise<string> {
  const [row] = await db
    .select({ id: officeTypes.id })
    .from(officeTypes)
    .orderBy(asc(officeTypes.id))
    .limit(1);
  if (row === undefined) {
    throw new Error('No office type.');
  }
  return row.id;
}

async function firstIssue(): Promise<{ id: string; name: string }> {
  const [row] = await db
    .select({ id: issues.id, name: issues.name })
    .from(issues)
    .orderBy(asc(issues.sort))
    .limit(1);
  if (row === undefined) {
    throw new Error('No issue.');
  }
  return row;
}

async function retireOffice(officeId: string): Promise<void> {
  await db.update(offices).set({ retiredAt: new Date() }).where(eq(offices.id, officeId));
}

describe('readFeedPage', () => {
  it(
    'drops at read time',
    async () => {
      const viewer = await insertUser(db);
      const author = await insertUser(db);
      const keptPost = await insertPost(db, { authorId: author.id });
      const hiddenPost = await insertPost(db, { authorId: author.id });
      const heldPost = await insertPost(db, { authorId: author.id });
      const suspendedAuthor = await insertUser(db);
      const suspendedPost = await insertPost(db, { authorId: suspendedAuthor.id });
      const retiredOffice = await insertOffice(db);
      const holderOffice = await insertOffice(db);
      const holder = await insertPerson(db);
      const controlOffice = await insertOffice(db);
      const filingOffice = await insertOffice(db);
      const election = await insertElection(db, { officeId: filingOffice.id });
      const candidacy = await insertCandidacy(db, { electionId: election.id });
      const issue = await firstIssue();
      const spotlight = await Promise.all([1, 2, 3].map(() => insertOffice(db)));
      const paid = await Promise.all([1, 2, 3, 4].map(() => insertOffice(db)));
      const spotlightKey = spotlightItemKey(issue.id);
      const paidKey = paidItemKey('state');
      const items: FeedSnapshotItem[] = [
        postItem(hiddenPost.id),
        postItem(heldPost.id),
        postItem(suspendedPost.id),
        postItem(keptPost.id),
        runAgainstItem(retiredOffice.id, null),
        runAgainstItem(holderOffice.id, holder.id),
        runAgainstItem(controlOffice.id, null),
        {
          ...stored(),
          key: candidacyItemKey(candidacy.id),
          type: 'new_filing',
          ref: { office_id: filingOffice.id, candidacy_id: candidacy.id },
        },
        {
          ...stored(),
          key: spotlightKey,
          type: 'issue_spotlight',
          ref: { issue_id: issue.id, scope: 'districts', office_ids: spotlight.map((o) => o.id) },
        },
        {
          ...stored(),
          key: paidKey,
          type: 'paid_offices',
          ref: { scope: 'state', office_ids: paid.map((o) => o.id) },
        },
      ];
      const snapshot = await storeSnapshot(viewer.id, items);

      const before = await readPage(snapshot, 0, 20);
      expect(keysOf(before)).toStrictEqual(items.map((item) => item.key));

      await insertFeedHide(db, { userId: viewer.id, itemKey: postItemKey(hiddenPost.id) });
      await db.update(posts).set({ status: 'held' }).where(eq(posts.id, heldPost.id));
      await db
        .update(users)
        .set({ status: 'suspended', suspendedAt: new Date() })
        .where(eq(users.id, suspendedAuthor.id));
      await retireOffice(retiredOffice.id);
      await db.update(people).set({ retiredAt: new Date() }).where(eq(people.id, holder.id));
      await insertReport(db, { targetType: 'candidacy', targetId: candidacy.id, status: 'open' });
      await retireOffice(spotlight[1]?.id ?? '');
      const hiddenMember = paid[2]?.id ?? '';
      await insertFeedHide(db, { userId: viewer.id, itemKey: officeItemKey(hiddenMember) });

      const after = await readPage(snapshot, 0, 20);
      expect(keysOf(after)).toStrictEqual([
        postItemKey(keptPost.id),
        officeItemKey(controlOffice.id),
        paidKey,
      ]);
      const carousel = itemOf(after, paidKey, 'paid_offices');
      expect(carousel.offices.map((office) => office.id)).toStrictEqual(
        paid.filter((office) => office.id !== hiddenMember).map((office) => office.id),
      );
      expect(carousel.thresholdCents).toBe(FEED_CONSTANTS.sources.paidMinAnnualCents);
      expect(after.items.map((item) => item.position)).toStrictEqual([3, 6, 9]);
      expect(after.items.map((item) => item.id)).toStrictEqual(
        [3, 6, 9].map((position) => `${snapshot.id}:${String(position)}`),
      );
      expect(offsetOf(after)).toBe(items.length);
      expect(after.endOfFeed).toBe(false);
      expect(after.snapshotCreatedAt).toBe(snapshot.createdAt.toISOString());
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'consumes at most three times the limit',
    async () => {
      const viewer = await insertUser(db);
      const postIds = await bulkPosts(40);
      await db
        .insert(feedHides)
        .values(
          postIds.slice(0, 36).map((id) => ({ userId: viewer.id, itemKey: postItemKey(id) })),
        );
      const snapshot = await storeSnapshot(
        viewer.id,
        postIds.map((id) => postItem(id)),
      );

      const first = await readPage(snapshot, 0, 12);
      expect(first.items).toStrictEqual([]);
      expect(offsetOf(first)).toBe(36);

      const second = await readPage(snapshot, 36, 12);
      expect(keysOf(second)).toStrictEqual(postIds.slice(36).map((id) => postItemKey(id)));
      expect(second.items.map((item) => item.position)).toStrictEqual([36, 37, 38, 39]);
      expect(offsetOf(second)).toBe(40);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'last result and filed count',
    async () => {
      const viewer = await insertUser(db);
      const withResult = await insertOffice(db);
      const result = await insertResult(db, {
        officeId: withResult.id,
        kind: 'general',
        contested: true,
        totalVotes: 1000,
        marginVotes: 200,
      });
      const withoutResult = await insertOffice(db);
      const filingOffice = await insertOffice(db);
      const election = await insertElection(db, { officeId: filingOffice.id });
      const subject = await insertCandidacy(db, { electionId: election.id, status: 'filed' });
      for (const status of ['qualified', 'on_ballot', 'advanced', 'withdrawn']) {
        await insertCandidacy(db, { electionId: election.id, status });
      }
      const otherElection = await insertElection(db, {
        officeId: filingOffice.id,
        electionDate: plusDays(election.electionDate, 7),
      });
      await insertCandidacy(db, { electionId: otherElection.id, status: 'filed' });
      const filingKey = candidacyItemKey(subject.id);
      const snapshot = await storeSnapshot(viewer.id, [
        runAgainstItem(withResult.id, null),
        runAgainstItem(withoutResult.id, null),
        {
          ...stored(),
          key: filingKey,
          type: 'new_filing',
          ref: { office_id: filingOffice.id, candidacy_id: subject.id },
        },
      ]);

      const page = await readPage(snapshot, 0, 12);
      expect(itemOf(page, officeItemKey(withResult.id), 'run_against').lastResult?.id).toBe(
        result.id,
      );
      expect(itemOf(page, officeItemKey(withoutResult.id), 'run_against').lastResult).toBeNull();
      expect(
        itemOf(page, officeItemKey(withoutResult.id), 'run_against').featuredPerson,
      ).toBeNull();
      const filing = itemOf(page, filingKey, 'new_filing');
      expect(filing.filedCount).toBe(4);
      expect(filing.candidacy.id).toBe(subject.id);
    },
    LONG_TIMEOUT_MS,
  );

  it('a card of a race that nobody ran in against the winner goes once its row no longer bears it out', async () => {
    const viewer = await insertUser(db);
    const office = await insertOffice(db);
    const result = await insertResult(db, {
      officeId: office.id,
      contested: false,
      totalVotes: 900,
      winnerVotes: 900,
    });
    const key = officeItemKey(office.id);
    const snapshot = await storeSnapshot(viewer.id, [
      {
        ...stored(),
        key,
        type: 'sleeper_win',
        ref: { office_id: office.id, result_id: result.id, sleeper: 'uncontested' },
      },
    ]);
    expect(itemOf(await readPage(snapshot, 0, 12), key, 'sleeper_win').result.id).toBe(result.id);
    await db
      .update(results)
      .set({ totalVotes: null, winnerVotes: null })
      .where(eq(results.id, result.id));
    expect(keysOf(await readPage(snapshot, 0, 12))).toEqual([]);
  });

  it("a card of an office whose body's records are live names nobody, whatever was stored", async () => {
    const viewer = await insertUser(db);
    await insertRecordBody(db, { congress: 'us-house', stage: 'listed', listedOn: '2026-01-05' });
    // One seat of a larger body: the summary features nobody, so the holder would stand in.
    const live = await insertOffice(db, { officeTypeId: 'us-house', seats: 1, bodySize: 7 });
    const other = await insertOffice(db, { seats: 1, bodySize: 7 });
    const holder = await insertPerson(db);
    for (const office of [live, other]) {
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: holder.id,
        since: '2025-01-03',
      });
    }
    const snapshot = await storeSnapshot(viewer.id, [
      runAgainstItem(live.id, holder.id),
      runAgainstItem(other.id, holder.id),
    ]);
    const named = async () => {
      const page = await readPage(snapshot, 0, 12);
      return [live, other].map(
        (office) =>
          itemOf(page, officeItemKey(office.id), 'run_against').featuredPerson?.id ?? null,
      );
    };
    await db.execute(sql`update app_flags set enabled = false where key = 'records_on'`);
    expect(await named()).toEqual([holder.id, holder.id]);
    await db.execute(sql`update app_flags set enabled = true where key = 'records_on'`);
    expect(await named()).toEqual([null, holder.id]);
  });

  it("a stored item's holder is read again: the mark, then the successor, never a stale name", async () => {
    const viewer = await insertUser(db);
    const place = await insertJurisdiction(db, { timezone: 'America/New_York' });
    // One seat of a larger body: the summary features nobody, so the item's person is a stand-in.
    const standIn = await insertOffice(db, { jurisdictionId: place.id, seats: 1, bodySize: 7 });
    const single = await insertOffice(db, { jurisdictionId: place.id, seats: 1 });
    const gone = await insertPerson(db);
    for (const office of [standIn, single]) {
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: gone.id,
        since: '2010-01-04',
        termEndedOn: '2027-01-04',
      });
    }
    const snapshot = await storeSnapshot(viewer.id, [
      runAgainstItem(standIn.id, gone.id),
      runAgainstItem(single.id, gone.id),
    ]);
    const at = async (day: string) => {
      const page = await readPage(snapshot, 0, 12, true, new Date(`${day}T17:00:00.000Z`));
      return [standIn, single].map((office) => {
        const item = itemOf(page, officeItemKey(office.id), 'run_against');
        return [item.featuredPerson?.id ?? null, item.office.featuredHolderTermEndedOn];
      });
    };
    expect(await at('2027-01-04')).toEqual([
      [gone.id, null],
      [gone.id, null],
    ]);
    expect(await at('2027-01-05')).toEqual([
      [gone.id, '2027-01-04'],
      [gone.id, '2027-01-04'],
    ]);
    expect(await at('2027-04-05')).toEqual([
      [null, null],
      [null, null],
    ]);
    const next = await insertPerson(db);
    for (const office of [standIn, single]) {
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: next.id,
        since: '2027-01-05',
      });
    }
    expect(await at('2027-01-06')).toEqual([
      [next.id, null],
      [next.id, null],
    ]);
  });

  it(
    'story counts: the seats up, and never how many nobody filed for, which no list on file proves',
    async () => {
      const viewer = await insertUser(db);
      const officeTypeId = await firstOfficeType();
      const year = new Date().getUTCFullYear() + 1;
      const electionDate = `${String(year)}-11-03`;
      const places = new Map<string, { jurisdictionId: string; districtId: string }>();
      for (const state of ['ZZ', 'ZX', 'ZY']) {
        const jurisdiction = await insertJurisdiction(db, { state });
        const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
        places.set(state, { jurisdictionId: jurisdiction.id, districtId: district.id });
      }
      /** An office of the story's type in `state` whose next election is on `date`. */
      async function storyOffice(
        state: string,
        columns: {
          seats: number;
          seatsKnown?: boolean;
          seatsUpNext?: number;
          placeholder?: boolean;
          retired?: boolean;
        },
        date: string = electionDate,
      ): Promise<{ officeId: string; electionId: string }> {
        const place = places.get(state);
        if (place === undefined) {
          throw new Error('No place for the state.');
        }
        const office = await insertOffice(db, {
          ...place,
          state,
          officeTypeId,
          seats: columns.seats,
          seatsKnown: columns.seatsKnown ?? true,
          seatsUpNext: columns.seatsUpNext ?? null,
          placeholder: columns.placeholder ?? false,
          retiredAt: columns.retired === true ? new Date() : null,
        });
        const election = await insertElection(db, { officeId: office.id, electionDate: date });
        await db
          .update(offices)
          .set({ nextElectionId: election.id })
          .where(eq(offices.id, office.id));
        return { officeId: office.id, electionId: election.id };
      }
      // Counted: A (ZZ) 1 seat, two filed; B (ZX) 3 of 5 seats up, one filed and one withdrawn;
      // C (ZY) 2 seats, none filed that is on file. seatsUp 6.
      const a = await storyOffice('ZZ', { seats: 1 });
      const b = await storyOffice('ZX', { seats: 5, seatsUpNext: 3 });
      const c = await storyOffice('ZY', { seats: 2 });
      // Not counted: retired, placeholder, next election in another year.
      await storyOffice('ZY', { seats: 4, retired: true });
      await storyOffice('ZZ', { seats: 3, placeholder: true });
      await storyOffice('ZX', { seats: 7 }, `${String(year + 2)}-11-03`);
      const aFiled = await insertCandidacy(db, { electionId: a.electionId, status: 'filed' });
      await insertCandidacy(db, { electionId: a.electionId, status: 'qualified' });
      const bFiled = await insertCandidacy(db, { electionId: b.electionId, status: 'on_ballot' });
      await insertCandidacy(db, { electionId: b.electionId, status: 'withdrawn' });
      const cWithdrawn = await insertCandidacy(db, {
        electionId: c.electionId,
        status: 'withdrawn',
      });
      // The candidacy factory writes a filing row for each candidacy; start with none anywhere.
      await db.execute(sql`delete from candidacy_filings`);

      const states = ['ZX', 'ZY', 'ZZ'];
      const officeIds = [a.officeId, b.officeId, c.officeId];
      const storyKey = storyItemKey(officeTypeId, year);
      const emptyKey = storyItemKey(officeTypeId, year + 5);
      const snapshot = await storeSnapshot(viewer.id, [
        {
          ...stored(),
          key: storyKey,
          type: 'nationwide_story',
          ref: { office_type_id: officeTypeId, election_year: year, states, office_ids: officeIds },
        },
        {
          ...stored(),
          key: emptyKey,
          type: 'nationwide_story',
          ref: {
            office_type_id: officeTypeId,
            election_year: year + 5,
            states,
            office_ids: officeIds,
          },
        },
      ]);
      async function counts(): Promise<
        [number | null, number | null, number | null, number | null]
      > {
        const page = await readPage(snapshot, 0, 12);
        const story = itemOf(page, storyKey, 'nationwide_story');
        const empty = itemOf(page, emptyKey, 'nationwide_story');
        expect(story.officeType.id).toBe(officeTypeId);
        expect(story.states).toStrictEqual(states);
        return [story.seatsUp, story.unfiledSeats, empty.seatsUp, empty.unfiledSeats];
      }

      // Candidacies present, no candidacy_filings row anywhere.
      expect(await counts()).toStrictEqual([6, null, null, null]);

      // Filing data in ZZ (a gone filing counts) and ZX, none in ZY.
      await insertCandidacyFiling(db, { candidacyId: aFiled.id, goneAt: new Date() });
      await insertCandidacyFiling(db, { candidacyId: bFiled.id });
      expect(await counts()).toStrictEqual([6, null, null, null]);

      // Filing data in every state: a filing for one office says nothing of the lists of the others.
      await insertCandidacyFiling(db, { candidacyId: cWithdrawn.id });
      expect(await counts()).toStrictEqual([6, null, null, null]);

      // One office whose number of seats is not known: a sum of the others would stand as if whole.
      const unknown = await storyOffice('ZZ', { seats: 1, seatsKnown: false });
      expect(await counts()).toStrictEqual([null, null, null, null]);
      // The number of its seats up is known by itself.
      await db.update(offices).set({ seatsUpNext: 2 }).where(eq(offices.id, unknown.officeId));
      expect(await counts()).toStrictEqual([8, null, null, null]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'reposts',
    async () => {
      const viewer = await insertUser(db);
      const original = await insertPost(db, { createdAt: ago(48 * HOUR_MS) });
      const blockedReposter = await insertUser(db);
      await insertBlock(db, { blockerId: viewer.id, blockedId: blockedReposter.id });
      const repostIds: string[] = [];
      for (let i = 1; i <= 6; i += 1) {
        const repost = await insertRepost(db, {
          original: original.id,
          createdAt: ago(i * HOUR_MS),
          caption: i === 1 ? null : `Fixture note ${String(i)}`,
          ...(i === 2 ? { authorId: blockedReposter.id } : {}),
        });
        repostIds.push(repost.id);
      }
      const key = postItemKey(original.id);
      const snapshot = await storeSnapshot(viewer.id, [
        { ...stored(), key, type: 'repost', ref: { post_id: original.id, repost_ids: repostIds } },
      ]);

      const page = await readPage(snapshot, 0, 12);
      const item = itemOf(page, key, 'repost');
      expect(item.original.id).toBe(original.id);
      const shown = [repostIds[0], repostIds[2], repostIds[3]];
      expect(item.reposts.map((entry) => entry.id)).toStrictEqual(shown);
      expect(item.repostCount).toBe(5);
      const [newest] = item.reposts;
      expect(newest?.note).toBeNull();
      expect(item.reposts[1]?.note).toBe('Fixture note 3');
      expect(item.reposts.map((entry) => entry.author.id)).not.toContain(blockedReposter.id);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'suggestions',
    async () => {
      const viewer = await insertUser(db);
      const userTargets = await Promise.all([1, 2, 3, 4].map(() => insertUser(db)));
      const personTargets = await Promise.all([1, 2].map(() => insertPerson(db)));
      const officeTarget = await insertOffice(db);
      const [u1, u2, u3, gone] = userTargets.map((user) => user.id);
      const [p1, p2] = personTargets.map((person) => person.id);
      if (
        u1 === undefined ||
        u2 === undefined ||
        u3 === undefined ||
        gone === undefined ||
        p1 === undefined ||
        p2 === undefined
      ) {
        throw new Error('Missing a fixture target.');
      }
      const rows = [
        { targetType: 'user', targetId: u1, reason: 'co_follow' },
        { targetType: 'user', targetId: u2, reason: 'declared_in_district' },
        { targetType: 'user', targetId: u3, reason: 'posts_in_district' },
        { targetType: 'person', targetId: p1, reason: 'candidate_in_district' },
        { targetType: 'person', targetId: p2, reason: 'candidate_on_issue' },
        { targetType: 'office', targetId: officeTarget.id, reason: 'similar_office' },
        { targetType: 'user', targetId: gone, reason: 'co_follow' },
      ] as const;
      for (const row of rows) {
        await insertSuggestion(db, { userId: viewer.id, ...row });
      }
      // Rebuilt away since the snapshot was built.
      await db
        .delete(suggestions)
        .where(and(eq(suggestions.userId, viewer.id), eq(suggestions.targetId, gone)));

      const views = await buildSuggestionViews(
        db,
        viewer.id,
        rows.map((row) => ({ targetType: row.targetType, targetId: row.targetId })),
        new Date(),
        civicReadContextOf(app.deps),
      );
      expect(
        views.map((view) => [view.targetType, view.reason, view.reasonLabelKey]),
      ).toStrictEqual([
        ['user', 'co_follow', 'feed:suggestion.coFollow'],
        ['user', 'declared_in_district', 'feed:suggestion.declaredInDistrict'],
        ['user', 'posts_in_district', 'feed:suggestion.postsInDistrict'],
        ['person', 'candidate_in_district', 'feed:suggestion.candidateInDistrict'],
        ['person', 'candidate_on_issue', 'feed:suggestion.candidateOnIssue'],
        ['office', 'similar_office', 'feed:suggestion.similarOffice'],
      ]);
      expect(views[0]?.targetType === 'user' ? views[0].user.id : null).toBe(u1);
      expect(views[3]?.targetType === 'person' ? views[3].person.id : null).toBe(p1);
      expect(views[5]?.targetType === 'office' ? views[5].office.id : null).toBe(officeTarget.id);

      const snapshot = await storeSnapshot(viewer.id, [
        suggestionsItem([
          { type: 'user', id: u1 },
          { type: 'user', id: gone },
          { type: 'person', id: p1 },
        ]),
      ]);
      const page = await readPage(snapshot, 0, 12);
      const module = itemOf(page, SUGGESTIONS_ITEM_KEY, 'suggested_follows');
      expect(module.suggestions.map((view) => view.reasonLabelKey)).toStrictEqual([
        'feed:suggestion.coFollow',
        'feed:suggestion.candidateInDistrict',
      ]);

      await db
        .delete(suggestions)
        .where(and(eq(suggestions.userId, viewer.id), inArray(suggestions.targetId, [u1, p1])));
      const emptied = await readPage(snapshot, 0, 12);
      expect(emptied.items).toStrictEqual([]);
      expect(offsetOf(emptied)).toBe(1);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'reason labels and params',
    async () => {
      const viewer = await insertUser(db);
      const followedUser = await insertUser(db, { name: 'Fixture Followed User' });
      const followedPerson = await insertPerson(db);
      const followedOffice = await insertOffice(db);
      const jurisdiction = await insertJurisdiction(db, { state: 'ZZ' });
      const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
      const issue = await firstIssue();
      const deadlineOffice = await insertOffice(db);
      const election = await insertElection(db, { officeId: deadlineOffice.id });
      const suggested = await insertUser(db);
      await insertSuggestion(db, { userId: viewer.id, targetType: 'user', targetId: suggested.id });
      const cards = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9].map(() => insertOffice(db)));
      const card = (i: number): string => {
        const office = cards[i];
        if (office === undefined) {
          throw new Error('Missing a fixture office.');
        }
        return office.id;
      };
      const none: FeedReasonView['params'] = {
        name: null,
        office: null,
        place: null,
        state: null,
        issue: null,
      };
      const cases: { item: FeedSnapshotItem; reason: FeedReasonView }[] = [
        {
          item: runAgainstItem(card(0), null, { reason: 'explore', explore: true }),
          reason: { code: 'explore', labelKey: 'feed:why.explore', params: none },
        },
        {
          item: suggestionsItem([{ type: 'user', id: suggested.id }], { reason: 'follow' }),
          reason: { code: 'follow', labelKey: 'feed:why.suggestions', params: none },
        },
        {
          item: {
            ...stored({ reason: 'district' }),
            key: SET_LOCATION_ITEM_KEY,
            type: 'set_location',
            ref: {},
          },
          reason: { code: 'district', labelKey: 'feed:why.setLocation', params: none },
        },
        {
          item: {
            ...stored({ reason: 'district' }),
            key: CONFIRM_DISTRICTS_ITEM_KEY,
            type: 'confirm_districts',
            ref: {},
          },
          reason: { code: 'district', labelKey: 'feed:why.setLocation', params: none },
        },
        {
          item: runAgainstItem(card(1), null, {
            reason: 'follow',
            reason_ref: { type: 'user', id: followedUser.id },
          }),
          reason: {
            code: 'follow',
            labelKey: 'feed:why.followUser',
            params: { ...none, name: 'Fixture Followed User' },
          },
        },
        {
          item: runAgainstItem(card(2), null, {
            reason: 'follow',
            reason_ref: { type: 'person', id: followedPerson.id },
          }),
          reason: {
            code: 'follow',
            labelKey: 'feed:why.followPerson',
            params: { ...none, name: followedPerson.name },
          },
        },
        {
          item: runAgainstItem(card(3), null, {
            reason: 'follow',
            reason_ref: { type: 'office', id: followedOffice.id },
          }),
          reason: {
            code: 'follow',
            labelKey: 'feed:why.followOffice',
            params: { ...none, office: followedOffice.title },
          },
        },
        {
          item: runAgainstItem(card(4), null, {
            reason: 'district',
            reason_ref: { type: 'district', id: district.id },
          }),
          reason: {
            code: 'district',
            labelKey: 'feed:why.district',
            params: { ...none, place: district.name },
          },
        },
        {
          item: runAgainstItem(card(5), null, {
            reason: 'state',
            reason_ref: { type: 'state', id: 'ZZ' },
          }),
          reason: { code: 'state', labelKey: 'feed:why.state', params: { ...none, state: 'ZZ' } },
        },
        {
          item: runAgainstItem(card(6), null, {
            reason: 'issue',
            reason_ref: { type: 'issue', id: issue.id },
          }),
          reason: {
            code: 'issue',
            labelKey: 'feed:why.issue',
            params: { ...none, issue: issue.name },
          },
        },
        {
          item: {
            ...stored({
              reason: 'deadline',
              reason_ref: { type: 'office', id: deadlineOffice.id },
            }),
            key: deadlineItemKey(election.id),
            type: 'deadline',
            ref: {
              office_id: deadlineOffice.id,
              election_id: election.id,
              trigger: 'closing',
              pinned: true,
            },
          },
          reason: {
            code: 'deadline',
            labelKey: 'feed:why.deadline',
            params: { ...none, office: deadlineOffice.title },
          },
        },
        {
          item: runAgainstItem(card(7), null, { reason: 'popular' }),
          reason: { code: 'popular', labelKey: 'feed:why.popular', params: none },
        },
        {
          item: runAgainstItem(card(8), null, { reason: 'follow' }),
          reason: { code: 'follow', labelKey: 'feed:why.popular', params: none },
        },
      ];
      const snapshot = await storeSnapshot(
        viewer.id,
        cases.map((entry) => entry.item),
      );

      const page = await readPage(snapshot, 0, 20);
      expect(page.items.map((item) => [item.key, item.reason])).toStrictEqual(
        cases.map((entry) => [entry.item.key, entry.reason]),
      );
      const deadline = itemOf(page, deadlineItemKey(election.id), 'deadline');
      expect([deadline.election.id, deadline.trigger, deadline.pinned]).toStrictEqual([
        election.id,
        'closing',
        true,
      ]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'feature rows for returned items only',
    async () => {
      const viewer = await insertUser(db);
      const postIds = await bulkPosts(15);
      const features = { term_r: 0.5, term_i: 0.25 };
      const items = postIds.map((id) => postItem(id, { features }));
      const firstId = postIds[0] ?? '';
      await insertFeedHide(db, { userId: viewer.id, itemKey: postItemKey(firstId) });
      const snapshot = await storeSnapshot(viewer.id, items, {
        logFeatures: true,
        arm: 'model',
        modelVersion: 'fixture-version',
      });
      type FeatureRow = {
        item_key: string;
        user_id: string;
        arm: string;
        model_version: string | null;
        features: unknown;
        same_time: boolean;
      };
      async function featureRows(snapshotId: string): Promise<FeatureRow[]> {
        return db.execute<FeatureRow>(
          sql`select ff.item_key, ff.user_id, ff.arm, ff.model_version, ff.features,
                     ff.created_at = fs.created_at as same_time
              from feed_features ff
              join feed_snapshots fs on fs.id = ff.snapshot_id
              where ff.snapshot_id = ${snapshotId}::uuid
              order by ff.item_key`,
          'objects',
        );
      }

      const first = await readPage(snapshot, 0, 12);
      expect(first.items).toHaveLength(12);
      const written = await featureRows(snapshot.id);
      expect(written.map((row) => row.item_key)).toStrictEqual([...keysOf(first)].sort());
      expect(written.map((row) => row.item_key)).not.toContain(postItemKey(firstId));
      for (const row of written) {
        expect(row).toStrictEqual({
          item_key: row.item_key,
          user_id: viewer.id,
          arm: 'model',
          model_version: 'fixture-version',
          features,
          same_time: true,
        });
      }

      await readPage(snapshot, 0, 12);
      expect(await featureRows(snapshot.id)).toHaveLength(12);

      const next = await readPage(snapshot, offsetOf(first), 12, false);
      expect(next.items).toHaveLength(2);
      expect(await featureRows(snapshot.id)).toHaveLength(12);

      const unlogged = await storeSnapshot(viewer.id, items, { logFeatures: false });
      const page = await readPage(unlogged, 0, 12);
      expect(page.items).toHaveLength(12);
      expect(await featureRows(unlogged.id)).toStrictEqual([]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'a reason never names a user the viewer blocked, who blocked the viewer, or who is suspended',
    async () => {
      const viewer = await insertUser(db);
      const name = 'Fixture Reason User';
      const visible = await insertUser(db, { name });
      const blockedByViewer = await insertUser(db, { name });
      const blockingViewer = await insertUser(db, { name });
      const suspended = await insertUser(db, { name });
      const reasonUsers = [visible, blockedByViewer, blockingViewer, suspended];
      const postIds = await bulkPosts(reasonUsers.length);
      // Built while every reason user was visible; the later pages are read after the change.
      const items = reasonUsers.map((user, i) =>
        postItem(postIds[i] ?? '', {
          reason: 'follow',
          reason_ref: { type: 'user', id: user.id },
        }),
      );
      const snapshot = await storeSnapshot(viewer.id, items);
      const before = await readPage(snapshot, 0, 1);
      expect(before.items[0]?.reason.params.name).toBe(name);

      await insertBlock(db, { blockerId: viewer.id, blockedId: blockedByViewer.id });
      await insertBlock(db, { blockerId: blockingViewer.id, blockedId: viewer.id });
      await db
        .update(users)
        .set({ status: 'suspended', suspendedAt: new Date() })
        .where(eq(users.id, suspended.id));

      const page = await readPage(snapshot, 0, 12);
      expect(keysOf(page)).toStrictEqual(items.map((item) => item.key));
      const reasons = page.items.map((item) => item.reason);
      // The label key follows the stored reason; a user who may not be shown gives no name, which
      // the app shows as the general reason.
      for (const reason of reasons) {
        expect(reason.labelKey).toBe('feed:why.followUser');
      }
      expect(reasons.map((reason) => reason.params.name)).toStrictEqual([name, null, null, null]);
      expect(JSON.stringify(page)).not.toContain(blockedByViewer.id);
      expect(JSON.stringify(page)).not.toContain(blockingViewer.id);
      expect(JSON.stringify(page)).not.toContain(suspended.id);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'a snapshot sampled before opting out logs no more features, while events are still stored',
    async () => {
      const viewer = await insertUser(db, { personalize: true });
      const postIds = await bulkPosts(8);
      const features = { term_r: 0.5 };
      const items = postIds.map((id) => postItem(id, { features }));
      const snapshot = await storeSnapshot(viewer.id, items, {
        logFeatures: true,
        arm: 'model',
        modelVersion: 'fixture-version',
      });
      async function loggedKeys(): Promise<string[]> {
        const rows = await db.execute<{ item_key: string }>(
          sql`select item_key from feed_features where snapshot_id = ${snapshot.id}::uuid
              order by item_key`,
          'objects',
        );
        return rows.map((row) => row.item_key);
      }

      const first = await readPage(snapshot, 0, 4);
      expect(await loggedKeys()).toStrictEqual([...keysOf(first)].sort());

      // PATCH /me with personalize false; the cursor of the sampled snapshot is still valid.
      await db.update(users).set({ personalize: false }).where(eq(users.id, viewer.id));
      const rest = await readPage(snapshot, offsetOf(first), 4);
      expect(rest.items).toHaveLength(4);
      expect(await loggedKeys()).toStrictEqual([...keysOf(first)].sort());

      // Events on the remaining page are still accepted and stored (PC3C-24).
      const shown = rest.items[0];
      if (shown === undefined) throw new Error('The page has no item.');
      const now = new Date();
      const result = await recordFeedEvents(
        app.deps,
        {
          userId: viewer.id,
          sessionId: randomUUID(),
          platform: 'web',
          role: 'user',
          email: null,
          status: 'active',
          onboardingStep: 'done',
          createdAt: now,
          authenticatedAt: now,
        },
        {
          sessionId: randomUUID(),
          events: [
            {
              snapshotId: snapshot.id,
              position: shown.position,
              itemKey: shown.key,
              event: 'impression',
            },
          ],
        },
        'web',
      );
      expect(result).toStrictEqual({ accepted: 1, dropped: 0 });
      const stored = await db.execute<{ item_key: string; event: string }>(
        sql`select item_key, event from feed_events where user_id = ${viewer.id}::uuid`,
        'objects',
      );
      expect(stored).toStrictEqual([{ item_key: shown.key, event: 'impression' }]);

      // Turned back on, the same snapshot logs the next page again.
      await db.update(users).set({ personalize: true }).where(eq(users.id, viewer.id));
      await readPage(snapshot, 0, 8);
      expect(await loggedKeys()).toHaveLength(8);
    },
    LONG_TIMEOUT_MS,
  );
});

/** A new_filing item of the candidacy, as S6 stores it. */
function filingItem(officeId: string, candidacyId: string): FeedSnapshotItem {
  return {
    ...stored(),
    key: candidacyItemKey(candidacyId),
    type: 'new_filing',
    ref: { office_id: officeId, candidacy_id: candidacyId },
  };
}

type Story = {
  key: string;
  read: () => Promise<{ seatsUp: number | null; unfiledSeats: number | null }>;
  /** The candidacies of each state's office, by state. */
  filed: Map<string, string>;
};

/**
 * A nationwide story of the first office type next year over ZZ, ZX and ZY: one office per state
 * with 2 seats up, one `filed` candidacy in ZZ and ZX and a `withdrawn` one in ZY, so 6 seats are
 * up and 4 have no filing on file. No candidacy_filings row exists anywhere at the start.
 */
async function storyOfThreeStates(viewerId: string, year: number): Promise<Story> {
  const officeTypeId = await firstOfficeType();
  const filed = new Map<string, string>();
  const officeIds: string[] = [];
  for (const [state, status] of [
    ['ZZ', 'filed'],
    ['ZX', 'filed'],
    ['ZY', 'withdrawn'],
  ] as const) {
    const jurisdiction = await insertJurisdiction(db, { state });
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      state,
      officeTypeId,
      seats: 2,
    });
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: `${String(year)}-11-03`,
    });
    await db.update(offices).set({ nextElectionId: election.id }).where(eq(offices.id, office.id));
    const candidacy = await insertCandidacy(db, { electionId: election.id, status });
    filed.set(state, candidacy.id);
    officeIds.push(office.id);
  }
  await db.execute(sql`delete from candidacy_filings`);
  const key = storyItemKey(officeTypeId, year);
  const snapshot = await storeSnapshot(viewerId, [
    {
      ...stored(),
      key,
      type: 'nationwide_story',
      ref: {
        office_type_id: officeTypeId,
        election_year: year,
        states: ['ZX', 'ZY', 'ZZ'],
        office_ids: officeIds,
      },
    },
  ]);
  return {
    key,
    filed,
    read: async () => {
      const story = itemOf(await readPage(snapshot, 0, 12), key, 'nationwide_story');
      return { seatsUp: story.seatsUp, unfiledSeats: story.unfiledSeats };
    },
  };
}

/** One candidacy_filings row for the candidacy of each given state. */
async function loadFilings(story: Story, states: readonly string[]): Promise<void> {
  for (const state of states) {
    await insertCandidacyFiling(db, { candidacyId: story.filed.get(state) ?? '' });
  }
}

describe('readFeedPage card facts', () => {
  it(
    "a new_filing item counts the election's filed candidacies",
    async () => {
      const viewer = await insertUser(db);
      const office = await insertOffice(db);
      const election = await insertElection(db, { officeId: office.id });
      const subject = await insertCandidacy(db, { electionId: election.id, status: 'qualified' });
      for (const status of ['filed', 'on_ballot', 'advanced']) {
        await insertCandidacy(db, { electionId: election.id, status });
      }
      // Not counted: other statuses, and another election of the same office.
      for (const status of ['committee_registered', 'withdrawn', 'disqualified', 'won', 'lost']) {
        await insertCandidacy(db, { electionId: election.id, status });
      }
      const other = await insertElection(db, {
        officeId: office.id,
        electionDate: plusDays(election.electionDate, 14),
      });
      await insertCandidacy(db, { electionId: other.id, status: 'filed' });
      const snapshot = await storeSnapshot(viewer.id, [filingItem(office.id, subject.id)]);
      const card = itemOf(
        await readPage(snapshot, 0, 12),
        candidacyItemKey(subject.id),
        'new_filing',
      );
      expect(card.filedCount).toBe(4);
      expect(card.candidacy.id).toBe(subject.id);
      expect(card.office.id).toBe(office.id);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'filedCount is null for a candidacy with no election row',
    async () => {
      const viewer = await insertUser(db);
      const office = await insertOffice(db);
      const election = await insertElection(db, { officeId: office.id });
      const candidacy = await insertCandidacy(db, { electionId: election.id });
      const snapshot = await storeSnapshot(viewer.id, [filingItem(office.id, candidacy.id)]);
      // Deleting the election takes its candidacies with it (candidacies_election_id_fkey), so
      // the count has nothing to read and the card has nothing to show.
      await db.execute(sql`delete from elections where id = ${election.id}::uuid`);
      const counts = await db.transaction((tx) => filedCounts(tx, [candidacy.id]));
      expect(counts.get(candidacy.id) ?? null).toBeNull();
      expect(keysOf(await readPage(snapshot, 0, 12))).toEqual([]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'unfiledSeats is null with filing data in every state: that no filing is on file proves nothing',
    async () => {
      const viewer = await insertUser(db);
      const story = await storyOfThreeStates(viewer.id, new Date().getUTCFullYear() + 1);
      await loadFilings(story, ['ZZ', 'ZX', 'ZY']);
      expect(await story.read()).toEqual({ seatsUp: 6, unfiledSeats: null });
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'unfiledSeats is null when a state of the story has no filing data',
    async () => {
      const viewer = await insertUser(db);
      const story = await storyOfThreeStates(viewer.id, new Date().getUTCFullYear() + 1);
      await loadFilings(story, ['ZZ', 'ZX']);
      expect(await story.read()).toEqual({ seatsUp: 6, unfiledSeats: null });
      await loadFilings(story, ['ZY']);
      expect(await story.read()).toEqual({ seatsUp: 6, unfiledSeats: null });
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'unfiledSeats is null when seatsUp is null',
    async () => {
      const viewer = await insertUser(db);
      const year = new Date().getUTCFullYear() + 1;
      const story = await storyOfThreeStates(viewer.id, year);
      await loadFilings(story, ['ZZ', 'ZX', 'ZY']);
      // No office of the story's type has its next election in that year any more.
      await db.execute(
        sql`update offices set next_election_id = null
            where id in (select e.office_id from elections e
                         join candidacies c on c.election_id = e.id
                         where c.id = any(${sql.param([...story.filed.values()])}::uuid[]))`,
      );
      expect(await story.read()).toEqual({ seatsUp: null, unfiledSeats: null });
    },
    LONG_TIMEOUT_MS,
  );
});
