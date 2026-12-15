import type { Db } from '@citizenrun/db';
import {
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPost,
  insertPostTag,
  insertResult,
  insertSuggestion,
  insertUser,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  FEED_CONSTANTS,
  ITEM_KEY_PATTERN,
  SET_LOCATION_ITEM_KEY,
  localDateTimeIn,
} from '@citizenrun/shared';
import type { CardType, FeedCandidate, FeedSourceId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import { loadSampleBundle } from '../search/testing/sample-bundle.fixtures.ts';
import { gatherFeedCandidates, loadViewerContext } from './sources.ts';

// The entry point of L-feed-sources: S1 to S10 together, on the committed sample bundle (loaded as
// seed step 020-sample-bundle loads it) and on factory rows. Time is the real clock; rows are
// placed in the past relative to it.

const R = FEED_CONSTANTS.relationship;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const SAMPLE_TIMEOUT_MS = 180_000;
const ZONE = 'America/Chicago';
const DURHAM_COUNTY = 'tiger:county:37063';

/** Every key of FeedCandidate; the compiler refuses a missing or an extra one. */
const CANDIDATE_KEYS = Object.keys({
  key: true,
  cardType: true,
  source: true,
  r: true,
  issueIds: true,
  itemIssue: true,
  officeTypeId: true,
  officeLevel: true,
  officeIds: true,
  impact: true,
  ease: true,
  opportunity: true,
  daysToDeadline: true,
  ageHours: true,
  daysSinceChange: true,
  rankedLikes: true,
  rankedComments: true,
  rankedReposts: true,
  mediaCount: true,
  isVideo: true,
  authorFollowed: true,
  fromFollow: true,
  pin: true,
  postId: true,
  repostIds: true,
  officeId: true,
  personId: true,
  electionId: true,
  candidacyId: true,
  resultId: true,
  sleeper: true,
  trigger: true,
  scope: true,
  electionYear: true,
  states: true,
  storyOfficeIds: true,
  targets: true,
  reasonRefs: true,
} satisfies Record<keyof FeedCandidate, true>).sort();

/** The card types whose office-once subjects are not empty (L-feed-card-kinds). */
const WITH_OFFICES: ReadonlySet<CardType> = new Set<CardType>([
  'run_against',
  'sleeper_win',
  'deadline',
  'new_filing',
  'results',
  'issue_spotlight',
  'paid_offices',
]);

const SOURCE_ORDER: readonly FeedSourceId[] = [
  'follow_posts',
  'tagged_posts',
  'issue_posts',
  'office_cards',
  'deadline_cards',
  'new_filing_cards',
  'spotlights',
  'rule_cards',
  'suggestions',
  'notice',
];

const OFFICE_SOURCES: ReadonlySet<FeedSourceId> = new Set<FeedSourceId>([
  'office_cards',
  'deadline_cards',
  'new_filing_cards',
  'spotlights',
  'rule_cards',
]);

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

function ago(ms: number): Date {
  return new Date(Date.now() - ms);
}

function plusDays(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function gather(viewerId: string, now: Date): Promise<FeedCandidate[]> {
  return db.transaction(async (tx) =>
    gatherFeedCandidates(tx, await loadViewerContext(tx, viewerId, now), {
      now,
      servedOfficeIds: new Set(),
    }),
  );
}

function expectComplete(candidate: FeedCandidate): void {
  expect(Object.keys(candidate).sort()).toEqual(CANDIDATE_KEYS);
  for (const [field, value] of Object.entries(candidate)) {
    expect(value, field).not.toBeUndefined();
  }
  expect(candidate.key).toMatch(ITEM_KEY_PATTERN);
  expect(candidate.officeIds.length > 0, candidate.cardType).toBe(
    WITH_OFFICES.has(candidate.cardType),
  );
}

async function issueIds(count: number): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from issues order by sort limit ${count}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** A user made 30 days ago who posted an hour ago; returns the user and the post. */
async function establishedPoster(): Promise<{ userId: string; postId: string }> {
  const author = await insertUser(db, { createdAt: ago(30 * DAY_MS) });
  const post = await insertPost(db, { authorId: author.id, createdAt: ago(HOUR_MS) });
  return { userId: author.id, postId: post.id };
}

describe('gatherFeedCandidates', () => {
  it('every candidate is complete', { timeout: SAMPLE_TIMEOUT_MS }, async () => {
    const now = new Date();
    await loadSampleBundle(db, now);
    const [durham] = await db.execute<{ id: string }>(
      sql`select id from districts where source_key = ${DURHAM_COUNTY} and retired_at is null`,
      'objects',
    );
    expect(durham, 'the committed sample holds the Durham County district').toBeDefined();
    if (durham === undefined) {
      return;
    }
    const [durhamOffice] = await db.execute<{ id: string }>(
      sql`select id from offices
          where district_id = ${durham.id}::uuid and retired_at is null and not placeholder
          order by id limit 1`,
      'objects',
    );
    expect(durhamOffice, 'the sample has a live Durham County office').toBeDefined();
    if (durhamOffice === undefined) {
      return;
    }

    const viewer = await insertUser(db);
    await setUserDistricts(db, viewer.id, [durham.id]);
    await setUserIssues(db, viewer.id);
    // Follows and posts: a followed author's post (S1) and a post tagging a followed office (S2).
    const followed = await establishedPoster();
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'user',
      targetId: followed.userId,
    });
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'office',
      targetId: durhamOffice.id,
    });
    const tagger = await establishedPoster();
    await insertPostTag(db, {
      postId: tagger.postId,
      targetType: 'office',
      targetId: durhamOffice.id,
    });
    // A suggestion (S9).
    await insertSuggestion(db, { userId: viewer.id, targetType: 'user', score: 2 });

    const candidates = await gather(viewer.id, now);
    expect(candidates.length).toBeGreaterThan(0);
    for (const candidate of candidates) {
      expectComplete(candidate);
    }
    const types = new Set(candidates.map((candidate) => candidate.cardType));
    expect(types).toContain('post');
    expect(types).toContain('run_against');
    expect(types).toContain('suggested_follows');
  });

  it('source order', async () => {
    const now = new Date();
    const [issue = ''] = await issueIds(1);
    const jurisdiction = await insertJurisdiction(db, { state: 'ZZ', timezone: ZONE });
    const home = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'state' });
    const viewer = await insertUser(db, { districtsStaleAt: ago(DAY_MS) });
    await setUserDistricts(db, viewer.id, [home.id]);
    await setUserIssues(db, viewer.id, [{ issueId: issue }]);

    // S4, S6, S7 and S8 on offices of the viewer's district.
    const officeIds: string[] = [];
    for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices; i += 1) {
      const office = await insertOffice(db, {
        jurisdictionId: jurisdiction.id,
        districtId: home.id,
      });
      await setOfficeIssues(db, office.id, [{ issueId: issue, relevance: 2 }]);
      officeIds.push(office.id);
    }
    const [first = ''] = officeIds;
    const election = await insertElection(db, { officeId: first });
    await insertCandidacy(db, { electionId: election.id, createdAt: ago(DAY_MS) });
    const today = localDateTimeIn(ZONE, now).date;
    await insertResult(db, { officeId: first, electionDate: plusDays(today, -3) });
    // S1 and S2.
    const followed = await establishedPoster();
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'user',
      targetId: followed.userId,
    });
    await insertFollow(db, { followerId: viewer.id, targetType: 'office', targetId: first });
    const tagger = await establishedPoster();
    await insertPostTag(db, { postId: tagger.postId, targetType: 'office', targetId: first });
    // S9; S10 from the stale districts.
    await insertSuggestion(db, { userId: viewer.id, targetType: 'user' });

    const candidates = await gather(viewer.id, now);
    const ranks = candidates.map((candidate) => SOURCE_ORDER.indexOf(candidate.source));
    expect(ranks.every((rank) => rank >= 0)).toBe(true);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(candidates.map((candidate) => candidate.source))).toEqual(
      new Set<FeedSourceId>([
        'follow_posts',
        'tagged_posts',
        'issue_posts',
        'office_cards',
        'new_filing_cards',
        'spotlights',
        'rule_cards',
        'suggestions',
        'notice',
      ]),
    );
    expect(candidates.at(-1)?.key).toBe(CONFIRM_DISTRICTS_ITEM_KEY);
  });

  it('no location', async () => {
    const now = new Date();
    const [issue = ''] = await issueIds(1);
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [{ issueId: issue }]);
    const jurisdiction = await insertJurisdiction(db, { state: 'ZZ', timezone: ZONE });
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const today = localDateTimeIn(ZONE, now).date;
    const officeIds: string[] = [];
    for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices; i += 1) {
      const office = await insertOffice(db, {
        jurisdictionId: jurisdiction.id,
        districtId: district.id,
        payAnnualCents: FEED_CONSTANTS.sources.paidMinAnnualCents,
      });
      await setOfficeIssues(db, office.id, [{ issueId: issue, relevance: 3 }]);
      await insertResult(db, { officeId: office.id, electionDate: plusDays(today, -2) });
      officeIds.push(office.id);
    }
    const [followedOffice = ''] = officeIds;
    await insertFollow(db, {
      followerId: viewer.id,
      targetType: 'office',
      targetId: followedOffice,
    });
    const election = await insertElection(db, { officeId: followedOffice });
    await insertCandidacy(db, { electionId: election.id, createdAt: ago(DAY_MS) });

    const candidates = await gather(viewer.id, now);
    const fromOffices = candidates.filter((candidate) => OFFICE_SOURCES.has(candidate.source));
    expect(fromOffices.length).toBeGreaterThan(0);
    for (const candidate of fromOffices) {
      expect([R.district, R.state], candidate.key).not.toContain(candidate.r);
    }
    expect(candidates.filter((candidate) => candidate.cardType === 'results')).toEqual([]);
    expect(candidates.at(-1)?.key).toBe(SET_LOCATION_ITEM_KEY);
    expect(candidates.filter((candidate) => candidate.source === 'notice')).toHaveLength(1);
  });
});
