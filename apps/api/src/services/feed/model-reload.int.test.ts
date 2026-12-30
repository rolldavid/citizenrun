import type { Db } from '@citizenrun/db';
import { getTestDb, insertModelVersion, insertUser, withFeedOpen } from '@citizenrun/db/testing';
import { FeedPageSchema, expectedModel, isHoldout, validateModel } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth } from '../../testing/request.ts';
import { MODEL_CACHE_POLL_MS } from './model-cache.ts';
import { feedModelFixture, feedParityFixture, metricsFixture } from './models.fixtures.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-model-registry, the API's cases: model_versions is changed with the statements an admin
// activation and deactivation run (D-425), one transaction each, and the API's model cache picks
// the change up at its next poll, timed by deps.clock. Nothing here calls into the cache
// but ensureFresh, which the feed route also runs.

/** Outside the holdout of L-feed-arm (its fixture). */
const NON_HOLDOUT_USER = '01960000-0000-7000-8000-000000000001';
/** In the holdout of L-feed-arm (its fixture). */
const HOLDOUT_USER = '01960000-0000-7000-8000-000000000008';
const TEST_TIMEOUT_MS = 120_000;

const RANKER_VERSIONS = [
  { name: 'feed_engage', version: '20270104-aaaaaaa' },
  { name: 'feed_deep', version: '20270104-bbbbbbb' },
  { name: 'feed_hide', version: '20270104-ccccccc' },
] as const;
const JOINED_VERSIONS = '20270104-aaaaaaa+20270104-bbbbbbb+20270104-ccccccc';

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
});

/** The three feed model candidates, each with its fixture model and metrics; returns their ids by name. */
async function insertCandidates(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const { name, version } of RANKER_VERSIONS) {
    const row = await insertModelVersion(db, {
      name,
      version,
      model: feedModelFixture(name, version),
      metrics: metricsFixture(name, version),
    });
    expect(row.status).toBe('candidate');
    ids.set(name, row.id);
  }
  return ids;
}

/** E-ADM-45's activation: retire the active row of the name, then activate the version (D-425). */
async function activate(name: string, versionId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`update model_versions set status = 'retired', retired_at = now()
          where name = ${name} and status = 'active'`,
    );
    await tx.execute(
      sql`update model_versions
          set status = 'active', activated_at = now(), activated_by = ${userId}::uuid,
              retired_at = null
          where id = ${versionId}::uuid`,
    );
  });
}

/** E-ADM-45's deactivation: retire the active row of the name. */
async function deactivate(name: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`update model_versions set status = 'retired', retired_at = now()
          where name = ${name} and status = 'active'`,
    );
  });
}

/** Activates the three candidates as an admin the test creates. */
async function activateAll(): Promise<void> {
  const ids = await insertCandidates();
  const admin = await insertUser(db, {});
  for (const { name } of RANKER_VERSIONS) {
    const id = ids.get(name);
    if (id === undefined) {
      throw new Error(`No candidate for ${name}.`);
    }
    await activate(name, id, admin.id);
  }
}

/** Advances the clock by one poll interval and drives the poll as the cache's own test does. */
async function nextPoll(): Promise<void> {
  const clock = app.fakes.clock;
  clock.advance(MODEL_CACHE_POLL_MS);
  await app.deps.modelCache.ensureFresh(clock.now());
}

async function viewer(id: string): Promise<{ id: string; auth: TestAuth }> {
  const row = await insertUser(db, { id, personalize: true });
  return { id: row.id, auth: await signIn(db, row, 'bearer') };
}

/** GET /v1/feed?refresh=1 as the viewer; returns the arm and model version of the stored snapshot. */
async function refreshedSnapshot(
  auth: TestAuth,
): Promise<{ arm: string; model_version: string | null }> {
  const response = await app.request.get('/v1/feed', { auth, query: { refresh: '1' } });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const page = FeedPageSchema.parse(JSON.parse(text));
  const [row] = await db.execute<{ arm: string; model_version: string | null }>(
    sql`select arm, model_version from feed_snapshots where id = ${page.snapshotId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The snapshot was not stored.');
  }
  return row;
}

describe('model reload', () => {
  it('the fixture models pass validateModel', () => {
    for (const { name, version } of RANKER_VERSIONS) {
      const expected = expectedModel(name);
      expect(expected).not.toBeNull();
      if (expected === null) {
        return;
      }
      expect(
        validateModel(
          JSON.stringify(feedModelFixture(name, version)),
          JSON.stringify(metricsFixture(name, version)),
          JSON.stringify(feedParityFixture(name, version)),
          expected,
        ),
      ).toBeNull();
      expect(feedParityFixture(name, version).rows).toHaveLength(200);
    }
  });

  it(
    'the API reloads within a minute',
    async () => {
      expect(isHoldout(NON_HOLDOUT_USER)).toBe(false);
      const v = await viewer(NON_HOLDOUT_USER);
      expect(await refreshedSnapshot(v.auth)).toEqual({ arm: 'rules', model_version: null });

      await activateAll();
      // The replica's last read is under a minute old, so the activation is not seen yet.
      const clock = app.fakes.clock;
      clock.advance(MODEL_CACHE_POLL_MS - 1_000);
      await app.deps.modelCache.ensureFresh(clock.now());
      expect(app.deps.modelCache.current().active).toBeNull();

      clock.advance(1_000);
      await app.deps.modelCache.ensureFresh(clock.now());
      expect(app.deps.modelCache.current().active).toEqual({
        engage: '20270104-aaaaaaa',
        deep: '20270104-bbbbbbb',
        hide: '20270104-ccccccc',
      });
      expect(await refreshedSnapshot(v.auth)).toEqual({
        arm: 'model',
        model_version: JOINED_VERSIONS,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'rolling back to none returns everyone to the rules arm',
    async () => {
      const v = await viewer(NON_HOLDOUT_USER);
      await activateAll();
      await nextPoll();
      expect(await refreshedSnapshot(v.auth)).toEqual({
        arm: 'model',
        model_version: JOINED_VERSIONS,
      });

      await deactivate('feed_hide');
      const [active] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from model_versions
            where name = 'feed_hide' and status = 'active'`,
        'objects',
      );
      expect(active?.n).toBe(0);
      await nextPoll();
      expect(app.deps.modelCache.current()).toEqual({ active: null, ranker: null });
      expect(await refreshedSnapshot(v.auth)).toEqual({ arm: 'rules', model_version: null });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a holdout user stays on rules with a model active',
    async () => {
      expect(isHoldout(HOLDOUT_USER)).toBe(true);
      const v = await viewer(HOLDOUT_USER);
      await activateAll();
      await nextPoll();
      expect(app.deps.modelCache.current().active).not.toBeNull();
      expect(await refreshedSnapshot(v.auth)).toEqual({ arm: 'rules', model_version: null });
    },
    TEST_TIMEOUT_MS,
  );
});
