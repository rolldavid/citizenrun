import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  insertModelVersion,
  insertUser,
  setUserIssues,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  FEED_RANKER_MODELS,
  FeedPageSchema,
  FeedSnapshotItemSchema,
  RecordFeedEventsResponseSchema,
  isHoldout,
  newId,
  placementOf,
} from '@citizenrun/shared';
import type { FeedSnapshotItem } from '@citizenrun/shared';
import { makeSyntheticFeedRanker } from '@citizenrun/shared/testing';
import type { SyntheticFeedRanker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { loadSampleForFeed } from '../../testing/feed-sample.ts';
import { locationBody } from '../../testing/location.ts';
import type { TestAuth } from '../../testing/request.ts';
import { feedReadContextOf } from '../civic/loaders.ts';
import { recordContextReader } from '../records/context.ts';
import { buildSnapshot } from './build-snapshot.ts';
import type { FeedDeps } from './build-snapshot.ts';
import { MODEL_CACHE_POLL_MS } from './model-cache.ts';
import { readFeedPage } from './read-page.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// The model arm in service with three feed models of the size training writes (ML-train-params):
// TEST-model-registry's activation and rollback and TEST-arms' holdout and personalisation cases.
// model_versions is changed with the statements E-ADM-45 runs (D-425), one transaction per name.
// Time moves only through clock.advance: the snapshot age check and the cache's ensureFresh both
// read deps.clock. The models are synthetic fixtures (makeSyntheticFeedRanker).

/** Outside the holdout of L-feed-arm (its fixture). */
const U1_ID = '01960000-0000-7000-8000-000000000001';
/** In the holdout of L-feed-arm (its fixture). */
const U8_ID = '01960000-0000-7000-8000-000000000008';
/** A snapshot id that logs features (L-feed-log-features, its fixture). */
const LOGGED_SNAPSHOT_ID = '01960000-0000-7000-8000-000000000007';
const DURHAM_COUNTY = 'tiger:county:37063';
const SAMPLE_TIMEOUT_MS = 300_000;

const SET_1 = { engage: '20270316-aaaaaaa', deep: '20270316-bbbbbbb', hide: '20270316-ccccccc' };
const SET_2 = { engage: '20270317-ddddddd', deep: '20270317-eeeeeee', hide: '20270317-fffffff' };
const SET_3 = { engage: '20270318-1111111', deep: '20270318-2222222', hide: '20270318-3333333' };
const SET_1_VERSION = '20270316-aaaaaaa+20270316-bbbbbbb+20270316-ccccccc';
const SET_2_VERSION = '20270317-ddddddd+20270317-eeeeeee+20270317-fffffff';

type RankerName = (typeof FEED_RANKER_MODELS)[number];
/** The model_versions ids of one inserted set, by name. */
type InsertedSet = Record<RankerName, string>;
type Viewer = { id: string; auth: TestAuth };
type Snapshot = { arm: string; model_version: string | null; items: FeedSnapshotItem[] };

let ranker1: SyntheticFeedRanker;
let ranker2: SyntheticFeedRanker;
let ranker3: SyntheticFeedRanker;

let app: TestApp;
let db: Db;
let u1: Viewer;
let u8: Viewer;
let u0: Viewer;
let set1: InsertedSet;
let set2: InsertedSet;

beforeAll(async () => {
  ranker1 = makeSyntheticFeedRanker(SET_1);
  ranker2 = makeSyntheticFeedRanker(SET_2, 20261116);
  ranker3 = makeSyntheticFeedRanker(SET_3, 20261117);
  // The template's partitions are from the day it was built; feed_features has no default one.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
}, SAMPLE_TIMEOUT_MS);

beforeEach(async () => {
  app = await createTestApp();
  db = app.deps.db;
  await loadSampleForFeed(db, app.fakes.clock.now());
  u1 = await viewer({ id: U1_ID, personalize: true });
  u8 = await viewer({ id: U8_ID, personalize: true });
  u0 = await viewer({ personalize: false });
  const issueIds = await topIssues(u1.id);
  for (const v of [u1, u8, u0]) {
    await setUserIssues(
      db,
      v.id,
      issueIds.map((issueId) => ({ issueId })),
    );
  }
  set1 = await insertSet(ranker1);
  set2 = await insertSet(ranker2);
}, SAMPLE_TIMEOUT_MS);

/** An onboarded viewer located at the sample's Durham point through PUT /v1/me/location. */
async function viewer(overrides: Parameters<typeof insertUser>[1]): Promise<Viewer> {
  const row = await insertUser(db, overrides);
  const auth = await signIn(db, row, 'bearer');
  const [point] = await db.execute<{ lat: number; lng: number }>(
    sql`select st_y(label_point) as lat, st_x(label_point) as lng
        from districts where source_key = ${DURHAM_COUNTY} and retired_at is null`,
    'objects',
  );
  if (point === undefined) {
    throw new Error('The sample has no Durham County district.');
  }
  const response = await app.request.put('/v1/me/location', {
    auth,
    body: locationBody(point.lat, point.lng),
  });
  expect(response.status, await response.text()).toBe(200);
  return { id: row.id, auth };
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

/** Inserts the three models of a synthetic ranker as candidate rows; returns their ids by name. */
async function insertSet(
  ranker: SyntheticFeedRanker,
  replace: Partial<Record<RankerName, Record<string, unknown>>> = {},
): Promise<InsertedSet> {
  const ids: Partial<InsertedSet> = {};
  for (const name of FEED_RANKER_MODELS) {
    const files = ranker[name];
    const row = await insertModelVersion(db, {
      name,
      version: files.model.version,
      model: replace[name] ?? files.model,
      metrics: files.metrics,
    });
    expect(row.status).toBe('candidate');
    ids[name] = row.id;
  }
  const { feed_engage: engage, feed_deep: deep, feed_hide: hide } = ids;
  if (engage === undefined || deep === undefined || hide === undefined) {
    throw new Error('A set lacks a model.');
  }
  return { feed_engage: engage, feed_deep: deep, feed_hide: hide };
}

/** E-ADM-45's activation of one row: retire the name's active row, then activate the row (D-425). */
async function activateRow(name: RankerName, id: string): Promise<void> {
  const now = app.fakes.clock.now().toISOString();
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`update model_versions set status = 'retired', retired_at = ${now}::timestamptz
          where name = ${name} and status = 'active'`,
    );
    await tx.execute(
      sql`update model_versions
          set status = 'active', activated_at = ${now}::timestamptz, retired_at = null
          where id = ${id}::uuid`,
    );
  });
}

/** Activates each name of `names` from `set`, in FEED_RANKER_MODELS order. */
async function activate(
  set: InsertedSet,
  names: readonly RankerName[] = FEED_RANKER_MODELS,
): Promise<void> {
  for (const name of FEED_RANKER_MODELS) {
    if (names.includes(name)) {
      await activateRow(name, set[name]);
    }
  }
}

/** E-ADM-45's rollback: the named earlier row becomes active again, the active one retired. */
async function rollback(name: RankerName, earlier: InsertedSet): Promise<void> {
  await activateRow(name, earlier[name]);
}

/** E-ADM-45's deactivation: the name's active row is retired. */
async function deactivate(name: RankerName): Promise<void> {
  const now = app.fakes.clock.now().toISOString();
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`update model_versions set status = 'retired', retired_at = ${now}::timestamptz
          where name = ${name} and status = 'active'`,
    );
  });
}

/** One poll interval of the clock. */
function advance(): void {
  app.fakes.clock.advance(MODEL_CACHE_POLL_MS);
}

async function ensureFresh(): Promise<void> {
  await app.deps.modelCache.ensureFresh(app.fakes.clock.now());
}

/** GET /v1/feed?refresh=1 as the viewer, then the viewer's newest stored snapshot. */
async function build(v: Viewer): Promise<Snapshot> {
  const response = await app.request.get('/v1/feed', { auth: v.auth, query: { refresh: '1' } });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  FeedPageSchema.parse(JSON.parse(text));
  const [row] = await db.execute<{ arm: string; model_version: string | null; items: unknown }>(
    sql`select arm, model_version, items from feed_snapshots
        where user_id = ${v.id}::uuid order by id desc limit 1`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('No snapshot was stored.');
  }
  return {
    arm: row.arm,
    model_version: row.model_version,
    items: FeedSnapshotItemSchema.array().parse(row.items),
  };
}

function rankedItems(items: readonly FeedSnapshotItem[]): FeedSnapshotItem[] {
  return items.filter((item) => {
    const placement = placementOf(item.type);
    return placement === 'post' || placement === 'card';
  });
}

async function statuses(): Promise<{ name: string; version: string; status: string }[]> {
  return db.execute<{ name: string; version: string; status: string }>(
    sql`select name, version, status from model_versions order by name, version`,
    'objects',
  );
}

describe('the model arm with trained-size models', () => {
  it(
    'the cache exposes a ranker only with all three active',
    async () => {
      await activate(set1, ['feed_engage', 'feed_deep']);
      advance();
      await ensureFresh();
      expect(app.deps.modelCache.current().active).toBeNull();
      expect(app.deps.modelCache.current().ranker).toBeNull();
      expect(await build(u1)).toMatchObject({ arm: 'rules', model_version: null });

      await activate(set1, ['feed_hide']);
      advance();
      await ensureFresh();
      expect(app.deps.modelCache.current().active).toEqual(SET_1);
      expect(app.deps.modelCache.current().ranker).not.toBeNull();
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    'a non-holdout personalised user is served by the model arm',
    async () => {
      expect(isHoldout(U1_ID)).toBe(false);
      await activate(set1);
      advance();
      const snapshot = await build(u1);
      expect(snapshot).toMatchObject({ arm: 'model', model_version: SET_1_VERSION });
      expect(snapshot.items.length).toBeGreaterThan(0);
      const ranked = rankedItems(snapshot.items);
      expect(ranked.length).toBeGreaterThan(0);
      for (const item of ranked) {
        expect(Number.isFinite(item.score), item.type).toBe(true);
      }
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    'the holdout and personalize-off users stay on rules',
    async () => {
      expect(isHoldout(U8_ID)).toBe(true);
      await activate(set1);
      advance();
      expect(await build(u8)).toMatchObject({ arm: 'rules', model_version: null });
      expect(await build(u0)).toMatchObject({ arm: 'rules', model_version: null });
      // The same cache serves the model arm to a user it applies to.
      expect(await build(u1)).toMatchObject({ arm: 'model', model_version: SET_1_VERSION });
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    'feature rows and events record the model arm',
    async () => {
      await activate(set1);
      advance();
      await ensureFresh();
      const now = app.fakes.clock.now();
      const flags = flagsOf(app.deps);
      const feedDeps: FeedDeps = {
        modelCache: app.deps.modelCache,
        isFlagOn: (key) => flags.isOn(key),
      };
      const record = await recordContextReader(app.deps, now);
      await db.transaction(async (tx) => {
        const snapshot = await buildSnapshot(
          tx,
          { id: U1_ID },
          {
            continuationOf: null,
            platform: 'ios',
            now,
            rng: app.deps.rng,
            newSnapshotId: () => LOGGED_SNAPSHOT_ID,
          },
          feedDeps,
        );
        if (snapshot === null) {
          throw new Error('A first snapshot is always stored.');
        }
        await readFeedPage(tx, { id: U1_ID }, snapshot, 0, 12, now, feedDeps, {
          ...feedReadContextOf(app.deps),
          record,
        });
      });

      // Read by id: the fixture id sorts before every new id.
      const [stored] = await db.execute<{
        arm: string;
        model_version: string | null;
        log_features: boolean;
        items: unknown;
      }>(
        sql`select arm, model_version, log_features, items from feed_snapshots
            where id = ${LOGGED_SNAPSHOT_ID}::uuid`,
        'objects',
      );
      expect(stored).toMatchObject({
        arm: 'model',
        model_version: SET_1_VERSION,
        log_features: true,
      });
      const items = FeedSnapshotItemSchema.array().parse(stored?.items);
      expect(items.length).toBeGreaterThanOrEqual(3);

      const features = await db.execute<{ arm: string; model_version: string | null }>(
        sql`select arm, model_version from feed_features where snapshot_id = ${LOGGED_SNAPSHOT_ID}::uuid`,
        'objects',
      );
      expect(features.length).toBeGreaterThan(0);
      for (const row of features) {
        expect(row).toEqual({ arm: 'model', model_version: SET_1_VERSION });
      }

      const firstThree = items.slice(0, 3);
      const events = [
        ...firstThree.map((item, position) => ({
          snapshotId: LOGGED_SNAPSHOT_ID,
          position,
          itemKey: item.key,
          event: 'impression' as const,
        })),
        {
          snapshotId: LOGGED_SNAPSHOT_ID,
          position: 0,
          itemKey: firstThree[0]?.key ?? '',
          event: 'open' as const,
        },
      ];
      const response = await app.request.post('/v1/feed/events', {
        auth: u1.auth,
        body: { sessionId: newId(), events },
      });
      const text = await response.text();
      expect(response.status, text).toBe(200);
      expect(RecordFeedEventsResponseSchema.parse(JSON.parse(text))).toEqual({
        accepted: 4,
        dropped: 0,
      });
      const storedEvents = await db.execute<{ arm: string; model_version: string | null }>(
        sql`select arm, model_version from feed_events where snapshot_id = ${LOGGED_SNAPSHOT_ID}::uuid`,
        'objects',
      );
      expect(storedEvents).toHaveLength(4);
      for (const row of storedEvents) {
        expect(row).toEqual({ arm: 'model', model_version: SET_1_VERSION });
      }
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    'a newer set takes over after a minute',
    async () => {
      await activate(set1);
      advance();
      expect(await build(u1)).toMatchObject({ arm: 'model', model_version: SET_1_VERSION });
      await activate(set2);
      advance();
      expect(await build(u1)).toMatchObject({ arm: 'model', model_version: SET_2_VERSION });
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    'rollback returns the previous version after a minute',
    async () => {
      await activate(set1);
      advance();
      await ensureFresh();
      expect(app.deps.modelCache.current().active).toEqual(SET_1);
      await activate(set2);
      advance();
      await ensureFresh();
      expect(app.deps.modelCache.current().active).toEqual(SET_2);

      for (const name of FEED_RANKER_MODELS) {
        await rollback(name, set1);
      }
      advance();
      const snapshot = await build(u1);

      const rows = await statuses();
      expect(
        rows
          .filter((row) => row.status === 'active')
          .map((row) => row.version)
          .sort(),
      ).toEqual(Object.values(SET_1).sort());
      expect(
        rows
          .filter((row) => row.status === 'retired')
          .map((row) => row.version)
          .sort(),
      ).toEqual(Object.values(SET_2).sort());
      expect(snapshot).toMatchObject({ arm: 'model', model_version: SET_1_VERSION });
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    'one deactivation returns everyone to rules after a minute',
    async () => {
      await activate(set1);
      advance();
      await ensureFresh();
      expect(app.deps.modelCache.current().active).toEqual(SET_1);

      await deactivate('feed_hide');
      advance();
      expect(await build(u1)).toMatchObject({ arm: 'rules', model_version: null });
      expect(app.deps.modelCache.current().active).toBeNull();
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    'a set that fails to parse never replaces a good one',
    async () => {
      await activate(set1);
      advance();
      expect(await build(u1)).toMatchObject({ arm: 'model', model_version: SET_1_VERSION });

      const set3 = await insertSet(ranker3, { feed_engage: { format: 'gbdt-v1' } });
      await activate(set3);
      advance();
      expect(await build(u1)).toMatchObject({ arm: 'model', model_version: SET_1_VERSION });

      const failures = app.logs.filter((line) => line.parsed.event === 'model_cache.reload_failed');
      expect(failures).toHaveLength(1);
      expect(failures[0]?.parsed.level).toBe('warn');
      for (const line of app.logs) {
        expect(line.raw).not.toContain('"trees"');
      }
    },
    SAMPLE_TIMEOUT_MS,
  );
});
