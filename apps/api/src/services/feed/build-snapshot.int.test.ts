import type { Db } from '@citizenrun/db';
import {
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertFeedHide,
  insertFeedSeen,
  insertFeedSnapshot,
  insertFollow,
  insertJurisdiction,
  insertModelVersion,
  insertOffice,
  insertPost,
  insertRepost,
  insertResult,
  insertSuggestion,
  insertUser,
  insertUserAffinity,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  FEATURE_CODES,
  FEED_CONSTANTS,
  FEED_RANKER_INPUTS,
  FeedSnapshotItemSchema,
  buildFeed,
  localDateTimeIn,
  newId,
  officeItemKey,
  postItemKey,
  shouldLogFeatures,
} from '@citizenrun/shared';
import type { CardType, FeedSnapshotItem, GbdtModelFile } from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { buildSnapshot, loadDropContext } from './build-snapshot.ts';
import type { FeedSnapshotRow } from './build-snapshot.ts';
import { gatherFeedCandidates, loadViewerContext } from './sources.ts';

// L-feed-snapshot-store on factory rows. Time is the real clock (the test app's fake clock starts
// at it): rows the SQL compares with now() are placed in the past with their created_at and ids;
// the build's `now` is the fake clock's.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SEED = 20261116;
const ZONE = 'America/Chicago';
const LONG_TIMEOUT_MS = 120_000;
/** Outside and inside the holdout of L-feed-arm (its fixture). */
const NON_HOLDOUT_USER = '01960000-0000-7000-8000-000000000001';
const HOLDOUT_USER = '01960000-0000-7000-8000-000000000008';
const FIXTURE_VERSION = '20270101-000000a';
const RANKER_NAMES = ['feed_engage', 'feed_deep', 'feed_hide'] as const;
const RANKER_INPUTS: ReadonlySet<string> = new Set(FEED_RANKER_INPUTS);
/** sigmoid(0.1): what each one-leaf fixture model predicts, worked by hand. */
const FIXTURE_PREDICTION = 0.52497918747894;

/** The keys of each card type's ref in the stored item (FeedSnapshotItem, SnapshotRef). */
const REF_KEYS: Readonly<Record<CardType, readonly string[]>> = {
  post: ['post_id'],
  office_share: ['post_id'],
  repost: ['post_id', 'repost_ids'],
  run_against: ['office_id', 'person_id'],
  sleeper_win: ['office_id', 'result_id', 'sleeper'],
  issue_spotlight: ['issue_id', 'scope', 'office_ids'],
  deadline: ['office_id', 'election_id', 'trigger', 'pinned'],
  new_filing: ['office_id', 'candidacy_id'],
  paid_offices: ['scope', 'office_ids'],
  results: ['office_id', 'result_id'],
  nationwide_story: ['office_type_id', 'election_year', 'states', 'office_ids'],
  suggested_follows: ['targets'],
  set_location: [],
  confirm_districts: [],
};

let app: TestApp;
let db: Db;

beforeEach(async () => {
  app = await createTestApp();
  db = app.deps.db;
});

function ago(ms: number): Date {
  return new Date(Date.now() - ms);
}

function plusDays(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type BuildOptions = {
  continuationOf?: FeedSnapshotRow | null;
  newSnapshotId?: () => string;
  featuresOn?: boolean;
};

async function build(
  viewerId: string,
  options: BuildOptions = {},
): Promise<FeedSnapshotRow | null> {
  const now = app.deps.clock.now();
  const featuresOn = options.featuresOn ?? true;
  return db.transaction((tx) =>
    buildSnapshot(
      tx,
      { id: viewerId },
      {
        continuationOf: options.continuationOf ?? null,
        platform: 'web',
        now,
        rng: seededRandom(SEED),
        ...(options.newSnapshotId === undefined ? {} : { newSnapshotId: options.newSnapshotId }),
      },
      { modelCache: app.deps.modelCache, isFlagOn: () => Promise.resolve(featuresOn) },
    ),
  );
}

async function firstSnapshot(
  viewerId: string,
  options: BuildOptions = {},
): Promise<FeedSnapshotRow> {
  const row = await build(viewerId, options);
  if (row === null) {
    throw new Error('A first snapshot is always stored.');
  }
  return row;
}

type StoredRow = {
  arm: string;
  model_version: string | null;
  log_features: boolean;
  items: unknown;
};

async function stored(id: string): Promise<StoredRow> {
  const [row] = await db.execute<StoredRow>(
    sql`select arm, model_version, log_features, items from feed_snapshots where id = ${id}::uuid`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The snapshot is not stored.');
  }
  return row;
}

async function snapshotCount(): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from feed_snapshots`,
    'objects',
  );
  return row?.n ?? 0;
}

async function issueIds(count: number): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from issues order by sort limit ${count}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

async function officeTypeIds(count: number): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from office_types order by id limit ${count}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** A gbdt-v1 fixture model of `name` over the ranker's inputs with one tree of one leaf of 0.1. */
function fixtureModel(name: string): GbdtModelFile {
  return {
    format: 'gbdt-v1',
    name,
    version: FIXTURE_VERSION,
    lightgbm_version: '4.7.0',
    objective: 'binary sigmoid:1',
    sigmoid: 1,
    quantile_alpha: null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...FEED_RANKER_INPUTS],
    categories: Object.fromEntries(
      Object.entries(FEATURE_CODES)
        .filter(([feature]) => RANKER_INPUTS.has(feature))
        .map(([feature, values]) => [feature, [...values]]),
    ),
    trees: [{ leaf_value: 0.1 }],
  };
}

async function activateFixtureModels(): Promise<void> {
  for (const name of RANKER_NAMES) {
    await insertModelVersion(db, {
      name,
      version: FIXTURE_VERSION,
      model: fixtureModel(name),
      status: 'active',
      activatedAt: new Date(),
    });
  }
  await app.deps.modelCache.reload();
  expect(app.deps.modelCache.current().active).not.toBeNull();
}

/** An established author the viewer follows, with `count` posts an hour and more old; returns the post keys newest first. */
async function followedPosts(viewerId: string, count: number): Promise<string[]> {
  const author = await insertUser(db, { createdAt: ago(30 * DAY_MS) });
  await insertFollow(db, { followerId: viewerId, targetType: 'user', targetId: author.id });
  const keys: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const post = await insertPost(db, {
      authorId: author.id,
      createdAt: ago(HOUR_MS + i * 60_000),
    });
    keys.push(postItemKey(post.id));
  }
  return keys;
}

/** A district of a new `ZZ` jurisdiction in the Chicago zone. */
async function homeDistrict(): Promise<{ jurisdictionId: string; districtId: string }> {
  const jurisdiction = await insertJurisdiction(db, { state: 'ZZ', timezone: ZONE });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  return { jurisdictionId: jurisdiction.id, districtId: district.id };
}

/** v7-shaped ids drawn from seededRandom(SEED). */
function seededIds(count: number): string[] {
  const rng = seededRandom(SEED);
  return Array.from({ length: count }, () => {
    const tail = Array.from({ length: 12 }, () => Math.floor(rng() * 16).toString(16)).join('');
    return `01960000-0000-7000-8000-${tail}`;
  });
}

function scoresByKey(items: readonly FeedSnapshotItem[]): Map<string, number> {
  return new Map(items.map((item) => [item.key, item.score]));
}

/**
 * A world in which the viewer's snapshot holds every card type but the two notices. Each card
 * type has offices of its own, so the office-once rule of pacing never sets two of them against
 * each other: offices in fixture states outside state_rules get no office card, and the results
 * office's own office card is dropped through feed_seen.
 */
async function everyCardWorld(): Promise<{ viewerId: string; districtId: string }> {
  const now = app.deps.clock.now();
  const [issueA = '', issueB = ''] = await issueIds(2);
  const [, storyType = ''] = await officeTypeIds(2);
  const home = await homeDistrict();
  const elsewhereInState = await insertDistrict(db, { jurisdictionId: home.jurisdictionId });
  const viewer = await insertUser(db, { personalize: true });
  await setUserDistricts(db, viewer.id, [home.districtId]);
  await setUserIssues(db, viewer.id, [{ issueId: issueA }, { issueId: issueB }]);

  // post, repost and office_share from a followed author.
  const author = await insertUser(db, { createdAt: ago(30 * DAY_MS) });
  await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: author.id });
  for (let i = 0; i < 15; i += 1) {
    await insertPost(db, { authorId: author.id, createdAt: ago(HOUR_MS + i * 60_000) });
  }
  const original = await insertPost(db, { createdAt: ago(3 * DAY_MS) });
  await insertRepost(db, { original: original.id, authorId: author.id, createdAt: ago(DAY_MS) });
  const sharedPlace = await insertJurisdiction(db, { state: 'ZQ', timezone: ZONE });
  const shared = await insertOffice(db, { jurisdictionId: sharedPlace.id });
  await insertPost(db, {
    authorId: author.id,
    sharedOfficeId: shared.id,
    createdAt: ago(2 * DAY_MS),
  });

  // run_against: an office of the viewer's district.
  await insertOffice(db, { districtId: home.districtId });
  // sleeper_win: an uncontested stage result a year old on an office of the viewer's issue B.
  const sleeper = await insertOffice(db, { districtId: home.districtId });
  await setOfficeIssues(db, sleeper.id, [{ issueId: issueB, relevance: 2 }]);
  await insertResult(db, {
    officeId: sleeper.id,
    contested: false,
    totalVotes: 900,
    winnerVotes: 900,
  });
  // results: a result two days old in the viewer's state; the office's own card was seen.
  const today = localDateTimeIn(ZONE, now).date;
  const resulted = await insertOffice(db, { districtId: elsewhereInState.id });
  await insertResult(db, { officeId: resulted.id, electionDate: plusDays(today, -2) });
  await insertFeedSeen(db, {
    userId: viewer.id,
    itemKey: officeItemKey(resulted.id),
    lastShownAt: ago(DAY_MS),
  });
  // paid_offices: five well-paid offices of the viewer's state.
  for (let i = 0; i < FEED_CONSTANTS.carouselMaxOffices; i += 1) {
    await insertOffice(db, {
      districtId: elsewhereInState.id,
      payAnnualCents: FEED_CONSTANTS.sources.paidMinAnnualCents + i,
    });
  }
  // deadline: a followed office whose filing window closes in 20 days.
  const deadlinePlace = await insertJurisdiction(db, { state: 'ZY', timezone: ZONE });
  const deadlineOffice = await insertOffice(db, { jurisdictionId: deadlinePlace.id });
  const deadlineElection = await insertElection(db, {
    officeId: deadlineOffice.id,
    electionDate: plusDays(today, 400),
    filingDeadline: plusDays(today, 20),
  });
  await db.execute(
    sql`update offices set next_election_id = ${deadlineElection.id}::uuid,
               next_filing_deadline = ${plusDays(today, 20)}::date
        where id = ${deadlineOffice.id}::uuid`,
  );
  await insertFollow(db, {
    followerId: viewer.id,
    targetType: 'office',
    targetId: deadlineOffice.id,
  });
  // new_filing: a candidacy of yesterday for a followed office.
  const filingPlace = await insertJurisdiction(db, { state: 'ZY', timezone: ZONE });
  const filingOffice = await insertOffice(db, { jurisdictionId: filingPlace.id });
  const filingElection = await insertElection(db, {
    officeId: filingOffice.id,
    electionDate: plusDays(today, 400),
  });
  await insertCandidacy(db, { electionId: filingElection.id, createdAt: ago(DAY_MS) });
  await insertFollow(db, {
    followerId: viewer.id,
    targetType: 'office',
    targetId: filingOffice.id,
  });
  // issue_spotlight: three offices of issue A elsewhere in the nation.
  for (let i = 0; i < FEED_CONSTANTS.carouselMinOffices; i += 1) {
    const place = await insertJurisdiction(db, { state: 'ZX', timezone: ZONE });
    const office = await insertOffice(db, { jurisdictionId: place.id });
    await setOfficeIssues(db, office.id, [{ issueId: issueA, relevance: 3 }]);
  }
  // nationwide_story: one office type with an election this year in three fixture states.
  const storyDate = localDateTimeIn('Pacific/Pago_Pago', now).date;
  for (const state of ['ZT', 'ZU', 'ZV']) {
    const place = await insertJurisdiction(db, { state, timezone: ZONE });
    const office = await insertOffice(db, { jurisdictionId: place.id, officeTypeId: storyType });
    await insertElection(db, { officeId: office.id, electionDate: storyDate });
  }
  // suggested_follows.
  await insertSuggestion(db, { userId: viewer.id, targetType: 'user' });
  return { viewerId: viewer.id, districtId: home.districtId };
}

describe('buildSnapshot', () => {
  it('stored as built', async () => {
    const [issue = ''] = await issueIds(1);
    const home = await homeDistrict();
    const viewer = await insertUser(db, { personalize: true });
    await setUserDistricts(db, viewer.id, [home.districtId]);
    await setUserIssues(db, viewer.id, [{ issueId: issue, starred: true }]);
    await followedPosts(viewer.id, 4);
    for (let i = 0; i < 3; i += 1) {
      const office = await insertOffice(db, { districtId: home.districtId });
      await setOfficeIssues(db, office.id, [{ issueId: issue, relevance: 3 }]);
    }
    // An id whose snapshot logs features, so the feature maps make the round trip too.
    const id = seededIds(100).find((candidate) => shouldLogFeatures(candidate, true, true));
    expect(id).toBeDefined();
    if (id === undefined) {
      return;
    }
    const now = app.deps.clock.now();
    const expected = await db.transaction(async (tx) => {
      const ctx = await loadViewerContext(tx, viewer.id, now);
      return buildFeed({
        candidates: await gatherFeedCandidates(tx, ctx, { now, servedOfficeIds: new Set() }),
        drop: { hiddenKeys: new Set(), recentlySeenKeys: new Set(), servedKeys: new Set() },
        user: {
          issues: ctx.issues,
          personalize: true,
          affinities: new Map(),
          hasDistricts: ctx.hasDistrictRows,
        },
        arm: 'rules',
        ranker: null,
        logFeatures: true,
        platform: 'web',
        rng: seededRandom(SEED),
      });
    });
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.some((item) => item.features !== null)).toBe(true);
    expect(() => FeedSnapshotItemSchema.array().parse(expected)).not.toThrow();

    const row = await firstSnapshot(viewer.id, { newSnapshotId: () => id });
    expect(row.id).toBe(id);
    expect(row.logFeatures).toBe(true);
    expect(row.items).toStrictEqual(expected);
    const back = await stored(id);
    expect(back.log_features).toBe(true);
    expect(back.items).toStrictEqual(expected);
  });

  it('every card type stores its ref', { timeout: LONG_TIMEOUT_MS }, async () => {
    const world = await everyCardWorld();
    const stale = await insertUser(db, { districtsStaleAt: ago(DAY_MS) });
    await setUserDistricts(db, stale.id, [world.districtId]);
    const unlocated = await insertUser(db);

    const typesOf = async (viewerId: string): Promise<Set<string>> => {
      const row = await firstSnapshot(viewerId);
      const back = await stored(row.id);
      const items = FeedSnapshotItemSchema.array().parse(back.items);
      for (const item of items) {
        expect(Object.keys(item.ref).sort(), item.type).toEqual([...REF_KEYS[item.type]].sort());
      }
      return new Set(items.map((item) => item.type));
    };

    const full = await typesOf(world.viewerId);
    const wanted: CardType[] = [
      'post',
      'repost',
      'office_share',
      'run_against',
      'sleeper_win',
      'issue_spotlight',
      'deadline',
      'new_filing',
      'paid_offices',
      'results',
      'nationwide_story',
      'suggested_follows',
    ];
    expect([...full].sort()).toEqual(expect.arrayContaining(wanted));
    expect(full.has('set_location')).toBe(false);
    expect(await typesOf(stale.id)).toContain('confirm_districts');
    expect(await typesOf(unlocated.id)).toContain('set_location');
  });

  it('a continuation with no item inserts nothing', async () => {
    const home = await homeDistrict();
    const viewer = await insertUser(db);
    await setUserDistricts(db, viewer.id, [home.districtId]);
    await followedPosts(viewer.id, 3);
    await insertOffice(db, { districtId: home.districtId });
    const first = await firstSnapshot(viewer.id);
    expect(first.items.length).toBeGreaterThan(0);
    const before = await snapshotCount();

    await expect(build(viewer.id, { continuationOf: first })).resolves.toBeNull();
    expect(await snapshotCount()).toBe(before);
  });

  it('a first snapshot is stored even when empty', async () => {
    const home = await homeDistrict();
    const viewer = await insertUser(db);
    await setUserDistricts(db, viewer.id, [home.districtId]);
    const row = await firstSnapshot(viewer.id);
    expect(row.items).toEqual([]);
    expect(await snapshotCount()).toBe(1);
    expect((await stored(row.id)).items).toEqual([]);
  });

  it('holdout stays on rules', async () => {
    await activateFixtureModels();
    await insertUser(db, { id: HOLDOUT_USER, personalize: true });
    const row = await firstSnapshot(HOLDOUT_USER);
    expect(row.arm).toBe('rules');
    expect(row.modelVersion).toBeNull();
    expect(await stored(row.id)).toMatchObject({ arm: 'rules', model_version: null });
  });

  it('personalisation off is rules', async () => {
    await activateFixtureModels();
    const home = await homeDistrict();
    await insertUser(db, { id: NON_HOLDOUT_USER, personalize: false });
    await setUserDistricts(db, NON_HOLDOUT_USER, [home.districtId]);
    const followKeys = await followedPosts(NON_HOLDOUT_USER, 4);
    await insertOffice(db, { districtId: home.districtId });
    await insertOffice(db, { districtId: home.districtId });

    const off = await firstSnapshot(NON_HOLDOUT_USER);
    expect(off.arm).toBe('rules');
    expect(off.modelVersion).toBeNull();
    expect(await stored(off.id)).toMatchObject({ arm: 'rules', model_version: null });

    await db.execute(sql`update users set personalize = true where id = ${NON_HOLDOUT_USER}::uuid`);
    const on = await firstSnapshot(NON_HOLDOUT_USER);
    const version = `${FIXTURE_VERSION}+${FIXTURE_VERSION}+${FIXTURE_VERSION}`;
    expect(on.arm).toBe('model');
    expect(on.modelVersion).toBe(version);
    expect(await stored(on.id)).toMatchObject({ arm: 'model', model_version: version });
    // Pacing still places three follow posts first.
    const firstThree = on.items.slice(0, FEED_CONSTANTS.followSlots);
    expect(firstThree.map((item) => item.type)).toEqual(['post', 'post', 'post']);
    for (const item of firstThree) {
      expect(followKeys).toContain(item.key);
    }
    // Every ranked item carries the fixture ranker's score: p + 4p - 6p = -p.
    expect(on.items.length).toBeGreaterThan(FEED_CONSTANTS.followSlots);
    for (const item of on.items) {
      expect(item.score, item.key).toBeCloseTo(-FIXTURE_PREDICTION, 12);
    }
  });

  it('personalisation off reads no affinity', async () => {
    const [issue = ''] = await issueIds(1);
    const home = await homeDistrict();
    const viewer = await insertUser(db, { personalize: false });
    await setUserDistricts(db, viewer.id, [home.districtId]);
    await setUserIssues(db, viewer.id, [{ issueId: issue }]);
    for (let i = 0; i < 2; i += 1) {
      const office = await insertOffice(db, { districtId: home.districtId });
      await setOfficeIssues(db, office.id, [{ issueId: issue, relevance: 3 }]);
    }
    const addAffinity = async (): Promise<void> => {
      await insertUserAffinity(db, { userId: viewer.id, kind: 'issue', key: issue, weight: 0.5 });
    };

    await addAffinity();
    const offWithRows = scoresByKey((await firstSnapshot(viewer.id)).items);
    await db.execute(sql`delete from user_affinities where user_id = ${viewer.id}::uuid`);
    const noRows = scoresByKey((await firstSnapshot(viewer.id)).items);
    expect(noRows.size).toBeGreaterThan(0);
    expect(offWithRows).toEqual(noRows);

    await addAffinity();
    await db.execute(sql`update users set personalize = true where id = ${viewer.id}::uuid`);
    const onWithRows = scoresByKey((await firstSnapshot(viewer.id)).items);
    expect([...onWithRows.keys()].sort()).toEqual([...noRows.keys()].sort());
    expect([...onWithRows].some(([key, score]) => noRows.get(key) !== score)).toBe(true);
  });

  it('features for one snapshot in five', { timeout: LONG_TIMEOUT_MS }, async () => {
    const viewer = await insertUser(db, { personalize: true });
    const ids = seededIds(100);
    const withFlag = ids.slice(0, 50);
    const withoutFlag = ids.slice(50);
    expect(new Set(ids).size).toBe(ids.length);

    for (const id of withFlag) {
      await firstSnapshot(viewer.id, { newSnapshotId: () => id });
    }
    const [logged] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from feed_snapshots
          where id = any(${sql.param(withFlag)}::uuid[]) and log_features`,
      'objects',
    );
    const expected = withFlag.filter((id) => shouldLogFeatures(id, true, true)).length;
    expect(logged?.n).toBe(expected);
    expect(expected).toBeGreaterThanOrEqual(6);
    expect(expected).toBeLessThanOrEqual(14);

    for (const id of withoutFlag) {
      await firstSnapshot(viewer.id, { newSnapshotId: () => id, featuresOn: false });
    }
    const [unflagged] = await db.execute<{ total: number; logged: number }>(
      sql`select count(*)::int as total, count(*) filter (where log_features)::int as logged
          from feed_snapshots where id = any(${sql.param(withoutFlag)}::uuid[])`,
      'objects',
    );
    expect(unflagged).toEqual({ total: withoutFlag.length, logged: 0 });
  });

  it('drop context', async () => {
    const viewer = await insertUser(db);
    const other = await insertUser(db);
    const hiddenKey = officeItemKey(newId());
    const seenRecently = officeItemKey(newId());
    const seenLongAgo = officeItemKey(newId());
    await insertFeedHide(db, { userId: viewer.id, itemKey: hiddenKey });
    await insertFeedSeen(db, {
      userId: viewer.id,
      itemKey: seenRecently,
      lastShownAt: ago(6 * DAY_MS),
    });
    await insertFeedSeen(db, {
      userId: viewer.id,
      itemKey: seenLongAgo,
      lastShownAt: ago(8 * DAY_MS),
    });

    const postItem = (postId: string): FeedSnapshotItem => ({
      key: postItemKey(postId),
      type: 'post',
      reason: 'follow',
      reason_ref: null,
      explore: false,
      issue_id: null,
      office_type_id: null,
      ref: { post_id: postId },
      score: 1,
      features: null,
    });
    const recentA = postItem(newId());
    const recentB = postItem(newId());
    const old = postItem(newId());
    const othersItem = postItem(newId());
    await insertFeedSnapshot(db, { userId: viewer.id, createdAt: ago(HOUR_MS), items: [recentA] });
    await insertFeedSnapshot(db, {
      userId: viewer.id,
      createdAt: ago(23 * HOUR_MS),
      items: [recentA, recentB],
    });
    await insertFeedSnapshot(db, { userId: viewer.id, createdAt: ago(25 * HOUR_MS), items: [old] });
    await insertFeedSnapshot(db, {
      userId: other.id,
      createdAt: ago(HOUR_MS),
      items: [othersItem],
    });

    const now = app.deps.clock.now();
    const first = await db.transaction((tx) => loadDropContext(tx, viewer.id, false, now));
    expect(first).toEqual({
      hiddenKeys: new Set([hiddenKey]),
      recentlySeenKeys: new Set([seenRecently]),
      servedKeys: new Set(),
    });
    const continued = await db.transaction((tx) => loadDropContext(tx, viewer.id, true, now));
    expect(continued.servedKeys).toEqual(new Set([recentA.key, recentB.key]));
    expect(continued.hiddenKeys).toEqual(first.hiddenKeys);
    expect(continued.recentlySeenKeys).toEqual(first.recentlySeenKeys);
  });
});
