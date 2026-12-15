import type { Db } from '@citizenrun/db';
import { insertModelVersion, insertUser } from '@citizenrun/db/testing';
import { FEATURE_CODES, FEED_RANKER_INPUTS, feedArm, rankerScore } from '@citizenrun/shared';
import type { GbdtModelFile } from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { buildSnapshot } from './build-snapshot.ts';
import { createModelCache, MODEL_CACHE_POLL_MS } from './model-cache.ts';
import type { ModelCache } from './model-cache.ts';

// L-model-cache on the test database: the cache is never started here except in the polling case;
// every other case reads with reload() or ensureFresh(). The fixture models are built below, one
// leaf of 0.1 per model, and named as fixtures.

const RANKER_NAMES = ['feed_engage', 'feed_deep', 'feed_hide'] as const;
const FIXTURE_VERSION = '20270101-000000a';
const NEXT_FIXTURE_VERSION = '20270102-000000b';
/** Outside the holdout of L-feed-arm (its fixture). */
const NON_HOLDOUT_USER = '01960000-0000-7000-8000-000000000001';
const RANKER_INPUTS: ReadonlySet<string> = new Set(FEED_RANKER_INPUTS);
/** sigmoid(0.1): what each one-leaf fixture model predicts, worked by hand. */
const FIXTURE_PREDICTION = 0.52497918747894;

let app: TestApp;
let db: Db;

beforeEach(async () => {
  app = await createTestApp();
  db = app.deps.db;
});

afterEach(() => {
  vi.useRealTimers();
});

/** A gbdt-v1 fixture model of `name` over the ranker's inputs with one tree of one leaf of 0.1. */
function fixtureModel(name: string, version: string): GbdtModelFile {
  return {
    format: 'gbdt-v1',
    name,
    version,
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

/** Inserts an active fixture model for each of `names`. */
async function activate(
  names: readonly string[],
  version: string = FIXTURE_VERSION,
): Promise<void> {
  for (const name of names) {
    await insertModelVersion(db, {
      name,
      version,
      model: fixtureModel(name, version),
      status: 'active',
      activatedAt: new Date(),
    });
  }
}

function reloadFailures(): string[] {
  return app.logs
    .filter((line) => line.parsed.event === 'model_cache.reload_failed')
    .map((line) => line.raw);
}

function cacheOf(): ModelCache {
  return app.deps.modelCache;
}

describe('createModelCache', () => {
  it('no active model leaves the cache empty', async () => {
    await insertModelVersion(db, { name: 'feed_engage' });
    await cacheOf().reload();
    expect(cacheOf().current()).toEqual({ active: null, ranker: null });
  });

  it('three active models give the model arm', async () => {
    await activate(RANKER_NAMES);
    await cacheOf().reload();
    const { active, ranker } = cacheOf().current();
    expect(active).toEqual({
      engage: FIXTURE_VERSION,
      deep: FIXTURE_VERSION,
      hide: FIXTURE_VERSION,
    });
    expect(ranker).not.toBeNull();
    if (ranker === null) {
      return;
    }
    // p + 4p - 6p = -p for three equal predictions.
    expect(rankerScore(ranker, { term_r: 0.7 })).toBeCloseTo(-FIXTURE_PREDICTION, 12);
    expect(feedArm(NON_HOLDOUT_USER, true, active)).toEqual({
      arm: 'model',
      modelVersion: `${FIXTURE_VERSION}+${FIXTURE_VERSION}+${FIXTURE_VERSION}`,
    });
    expect(
      app.logs.filter((line) => line.parsed.event === 'model_cache.changed').map((l) => l.parsed),
    ).toMatchObject([
      { level: 'info', engage: FIXTURE_VERSION, deep: FIXTURE_VERSION, hide: FIXTURE_VERSION },
    ]);
  });

  it('two active models give the rules arm', async () => {
    await insertUser(db, { id: NON_HOLDOUT_USER, personalize: true });
    const build = async (): Promise<{ arm: string; model_version: string | null }> => {
      const now = app.deps.clock.now();
      const row = await db.transaction((tx) =>
        buildSnapshot(
          tx,
          { id: NON_HOLDOUT_USER },
          { continuationOf: null, platform: 'web', now, rng: seededRandom(20261116) },
          { modelCache: cacheOf(), isFlagOn: () => Promise.resolve(true) },
        ),
      );
      if (row === null) {
        throw new Error('A first snapshot is always stored.');
      }
      const [stored] = await db.execute<{ arm: string; model_version: string | null }>(
        sql`select arm, model_version from feed_snapshots where id = ${row.id}::uuid`,
        'objects',
      );
      if (stored === undefined) {
        throw new Error('The snapshot was not stored.');
      }
      return stored;
    };

    // No active model.
    await cacheOf().reload();
    expect(await build()).toEqual({ arm: 'rules', model_version: null });

    // Two of the three.
    await activate(['feed_engage', 'feed_deep']);
    await cacheOf().reload();
    expect(cacheOf().current()).toEqual({ active: null, ranker: null });
    expect(await build()).toEqual({ arm: 'rules', model_version: null });
  });

  it('a model that fails to parse keeps the previous cache', async () => {
    await activate(RANKER_NAMES);
    await cacheOf().reload();
    const loaded = cacheOf().current();
    expect(loaded.active).not.toBeNull();

    // Another format.
    await db.execute(
      sql`update model_versions set model = ${JSON.stringify({ format: 'linear-v1' })}::jsonb
          where name = 'feed_deep' and status = 'active'`,
    );
    await cacheOf().reload();
    expect(cacheOf().current()).toBe(loaded);
    expect(reloadFailures()).toHaveLength(1);

    // A tree model that lacks one ranker input.
    const short = fixtureModel('feed_deep', FIXTURE_VERSION);
    short.feature_names = short.feature_names.slice(1);
    await db.execute(
      sql`update model_versions set model = ${JSON.stringify(short)}::jsonb
          where name = 'feed_deep' and status = 'active'`,
    );
    await cacheOf().reload();
    expect(cacheOf().current()).toBe(loaded);

    const failures = app.logs.filter((line) => line.parsed.event === 'model_cache.reload_failed');
    expect(failures).toHaveLength(2);
    for (const line of failures) {
      expect(line.parsed.level).toBe('warn');
      expect(line.parsed.errorClass).toBe('ModelParseError');
      expect(Object.keys(line.parsed).sort()).toEqual(
        ['errorClass', 'event', 'level', 'service', 'time'].sort(),
      );
      for (const content of ['linear-v1', 'leaf_value', 'feature_names', 'term_r', 'gbdt-v1']) {
        expect(line.raw).not.toContain(content);
      }
    }
  });

  it('a failed read keeps the previous set', async () => {
    await activate(RANKER_NAMES);
    let failing = false;
    const flaky = new Proxy(db, {
      get(target, property, receiver) {
        if (failing && property === 'execute') {
          return () => Promise.reject(new Error('the read failed'));
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const cache = createModelCache({ db: flaky, log: app.deps.logger, clock: app.deps.clock });
    await cache.reload();
    const loaded = cache.current();
    expect(loaded.active).toEqual({
      engage: FIXTURE_VERSION,
      deep: FIXTURE_VERSION,
      hide: FIXTURE_VERSION,
    });

    failing = true;
    await expect(cache.reload()).resolves.toBeUndefined();
    expect(cache.current()).toBe(loaded);
    expect(reloadFailures()).toHaveLength(1);
    expect(reloadFailures()[0]).not.toContain('the read failed');
  });

  it('reloads after sixty seconds of the clock', async () => {
    const clock = app.fakes.clock;
    app.resetStatementCount();
    await cacheOf().ensureFresh(clock.now());
    clock.advance(MODEL_CACHE_POLL_MS - 1_000);
    await cacheOf().ensureFresh(clock.now());
    expect(app.statementCount()).toBe(1);
    expect(cacheOf().current().active).toBeNull();

    await activate(RANKER_NAMES, NEXT_FIXTURE_VERSION);
    app.resetStatementCount();
    await cacheOf().ensureFresh(clock.now());
    expect(app.statementCount()).toBe(0);
    expect(cacheOf().current().active).toBeNull();

    clock.advance(1_000);
    await cacheOf().ensureFresh(clock.now());
    expect(app.statementCount()).toBe(1);
    expect(cacheOf().current().active).toEqual({
      engage: NEXT_FIXTURE_VERSION,
      deep: NEXT_FIXTURE_VERSION,
      hide: NEXT_FIXTURE_VERSION,
    });
  });

  it('start polls and stop ends it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const cache = cacheOf();
    app.resetStatementCount();
    cache.start();
    // reload() joins the read in flight, so this waits for start's first read.
    await cache.reload();
    expect(app.statementCount()).toBe(1);

    await activate(RANKER_NAMES);
    app.resetStatementCount();
    vi.advanceTimersByTime(MODEL_CACHE_POLL_MS - 1);
    expect(app.statementCount()).toBe(0);
    vi.advanceTimersByTime(1);
    await cache.reload();
    expect(app.statementCount()).toBe(1);
    expect(cache.current().active).toEqual({
      engage: FIXTURE_VERSION,
      deep: FIXTURE_VERSION,
      hide: FIXTURE_VERSION,
    });

    cache.stop();
    app.resetStatementCount();
    vi.advanceTimersByTime(3 * MODEL_CACHE_POLL_MS);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(app.statementCount()).toBe(0);
  });
});
