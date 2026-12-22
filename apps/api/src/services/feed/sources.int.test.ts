import type { Db } from '@citizenrun/db';
import {
  insertCandidacy,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostTag,
  insertReport,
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
  candidacyItemKey,
  localDateTimeIn,
  postItemKey,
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

/** A viewer with one district of the fixture state, and an office of that district with an upcoming election. */
async function districtViewer(): Promise<{
  viewerId: string;
  districtId: string;
  officeId: string;
  electionId: string;
}> {
  const jurisdiction = await insertJurisdiction(db, { state: 'ZZ', timezone: ZONE });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  const viewer = await insertUser(db);
  await setUserDistricts(db, viewer.id, [district.id]);
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
  });
  const election = await insertElection(db, { officeId: office.id });
  return {
    viewerId: viewer.id,
    districtId: district.id,
    officeId: office.id,
    electionId: election.id,
  };
}

function filingCards(candidates: readonly FeedCandidate[]): FeedCandidate[] {
  return candidates.filter((candidate) => candidate.source === 'new_filing_cards');
}

describe('new filings (S6) and candidates in the post sources', () => {
  it("a candidacy from the last 7 days in the user's districts is a new-filing candidate with R 0.7", async () => {
    const now = new Date();
    const home = await districtViewer();
    const candidacy = await insertCandidacy(db, {
      electionId: home.electionId,
      createdAt: ago(6 * DAY_MS),
    });
    const cards = filingCards(await gather(home.viewerId, now));
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      key: candidacyItemKey(candidacy.id),
      cardType: 'new_filing',
      r: R.district,
      officeId: home.officeId,
      candidacyId: candidacy.id,
      reasonRefs: { follow: null, district: home.districtId, state: null },
    });
    expect(R.district).toBe(0.7);
  });

  it('a followed or declared office gives R 0.8', async () => {
    const now = new Date();
    const home = await districtViewer();
    const followed = await insertOffice(db);
    const declared = await insertOffice(db);
    await insertFollow(db, {
      followerId: home.viewerId,
      targetType: 'office',
      targetId: followed.id,
    });
    await insertDeclaration(db, { userId: home.viewerId, officeId: declared.id });
    const onFollowed = await insertCandidacy(db, {
      electionId: (await insertElection(db, { officeId: followed.id })).id,
      createdAt: ago(DAY_MS),
    });
    const onDeclared = await insertCandidacy(db, {
      electionId: (await insertElection(db, { officeId: declared.id })).id,
      createdAt: ago(DAY_MS),
    });
    const byKey = new Map(
      filingCards(await gather(home.viewerId, now)).map((card) => [card.key, card]),
    );
    expect(R.followedOffice).toBe(0.8);
    expect(byKey.get(candidacyItemKey(onFollowed.id))).toMatchObject({
      r: R.followedOffice,
      reasonRefs: { follow: { type: 'office', id: followed.id }, district: null },
    });
    expect(byKey.get(candidacyItemKey(onDeclared.id))).toMatchObject({
      r: R.followedOffice,
      reasonRefs: { follow: { type: 'office', id: declared.id }, district: null },
    });
  });

  it('committee_registered, withdrawn and disqualified candidacies give no card', async () => {
    const now = new Date();
    const home = await districtViewer();
    for (const status of ['committee_registered', 'withdrawn', 'disqualified']) {
      await insertCandidacy(db, { electionId: home.electionId, status, createdAt: ago(DAY_MS) });
    }
    const shown = await insertCandidacy(db, {
      electionId: home.electionId,
      status: 'on_ballot',
      createdAt: ago(DAY_MS),
    });
    expect(filingCards(await gather(home.viewerId, now)).map((card) => card.key)).toEqual([
      candidacyItemKey(shown.id),
    ]);
  });

  it('a candidacy 8 days old gives no card', async () => {
    const now = new Date();
    const home = await districtViewer();
    await insertCandidacy(db, { electionId: home.electionId, createdAt: ago(8 * DAY_MS) });
    expect(filingCards(await gather(home.viewerId, now))).toEqual([]);
  });

  it('an open candidacy report removes the card', async () => {
    const now = new Date();
    const home = await districtViewer();
    const candidacy = await insertCandidacy(db, {
      electionId: home.electionId,
      createdAt: ago(DAY_MS),
    });
    expect(filingCards(await gather(home.viewerId, now))).toHaveLength(1);
    await insertReport(db, { targetType: 'candidacy', targetId: candidacy.id, status: 'open' });
    expect(filingCards(await gather(home.viewerId, now))).toEqual([]);
  });

  it('at most 30 cards', async () => {
    const now = new Date();
    const home = await districtViewer();
    for (let n = 0; n < 31; n += 1) {
      await insertCandidacy(db, { electionId: home.electionId, createdAt: ago((n + 1) * HOUR_MS) });
    }
    expect(filingCards(await gather(home.viewerId, now))).toHaveLength(30);
  });

  it("a claimed owner's post reaches a follower of the person through S1", async () => {
    const now = new Date();
    const viewer = await insertUser(db);
    const owner = await insertUser(db, { createdAt: ago(30 * DAY_MS) });
    const person = await insertPerson(db, { claimedBy: owner.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: person.id });
    const post = await insertPost(db, { authorId: owner.id, createdAt: ago(HOUR_MS) });
    const fromS1 = (await gather(viewer.id, now)).filter(
      (candidate) => candidate.source === 'follow_posts',
    );
    expect(fromS1).toHaveLength(1);
    expect(fromS1[0]).toMatchObject({
      key: postItemKey(post.id),
      postId: post.id,
      r: R.followedAccount,
      reasonRefs: { follow: { type: 'person', id: person.id }, district: null, state: null },
    });
  });

  it("a district candidate's post reaches S2 (b) with R 0.7", async () => {
    const now = new Date();
    const home = await districtViewer();
    // An account under 7 days old: S2 (b) reaches the post through its author, not a tag.
    const owner = await insertUser(db, { createdAt: ago(2 * DAY_MS) });
    const person = await insertPerson(db, { claimedBy: owner.id });
    await insertCandidacy(db, {
      electionId: home.electionId,
      personId: person.id,
      status: 'committee_registered',
      createdAt: ago(30 * DAY_MS),
    });
    const post = await insertPost(db, { authorId: owner.id, createdAt: ago(HOUR_MS) });
    // A candidate of an office outside the viewer's districts reaches nobody here.
    const elsewhereOwner = await insertUser(db, { createdAt: ago(30 * DAY_MS) });
    const elsewhere = await insertPerson(db, { claimedBy: elsewhereOwner.id });
    await insertCandidacy(db, {
      electionId: (await insertElection(db, { officeId: (await insertOffice(db)).id })).id,
      personId: elsewhere.id,
    });
    await insertPost(db, { authorId: elsewhereOwner.id, createdAt: ago(HOUR_MS) });
    const fromS2 = (await gather(home.viewerId, now)).filter(
      (candidate) => candidate.source === 'tagged_posts',
    );
    expect(fromS2).toHaveLength(1);
    expect(fromS2[0]).toMatchObject({
      key: postItemKey(post.id),
      r: R.district,
      reasonRefs: { follow: null, district: home.districtId, state: null },
    });
  });
});
