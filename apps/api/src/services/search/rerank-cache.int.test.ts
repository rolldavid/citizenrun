import type { Db } from '@citizenrun/db';
import { insertModelVersion } from '@citizenrun/db/testing';
import { GbdtModelFileSchema, featureVector, predict } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  RERANK_FIXTURE_VERSION,
  reverseRankModel,
  wrongFeaturesModel,
} from './__fixtures__/rerank-models.fixtures.ts';
import {
  SEARCH_RERANK_POLL_MS,
  createSearchRerankCache,
  toSearchRerankModel,
} from './rerank-cache.ts';
import type { SearchRerankCache } from './rerank-cache.ts';

// The search model cache on the test database: started only in the polling case; every other case
// reads with reload() or ensureFresh().

const EMPTY = { version: null, model: null };
const NEXT_FIXTURE_VERSION = '20270302-000000b';
const LINE_KEYS = ['event', 'level', 'service', 'time'];

let app: TestApp;
let db: Db;
let cache: SearchRerankCache;

beforeEach(async () => {
  app = await createTestApp();
  db = app.deps.db;
  cache = app.deps.searchRerankCache;
});

afterEach(() => {
  vi.useRealTimers();
});

async function insertVersion(
  status: 'candidate' | 'active',
  version: string = RERANK_FIXTURE_VERSION,
): Promise<void> {
  await insertModelVersion(db, {
    name: 'search_rerank',
    version,
    model: reverseRankModel(version),
    status,
    activatedAt: status === 'active' ? app.deps.clock.now() : null,
  });
}

/** Replaces the active row's model file. */
async function replaceActiveModel(model: unknown): Promise<void> {
  await db.execute(
    sql`update model_versions set model = ${JSON.stringify(model)}::jsonb
        where name = 'search_rerank' and status = 'active'`,
  );
}

function cacheLines(event: string): TestApp['logs'] {
  return app.logs.filter((line) => line.parsed.event === `search_rerank_cache.${event}`);
}

describe('createSearchRerankCache', () => {
  it('the fixture model is a valid file', () => {
    const model = reverseRankModel();
    expect(() => GbdtModelFileSchema.parse(model)).not.toThrow();
    expect(toSearchRerankModel(model)).toEqual(model);
  });

  it('a file of another model, category list or feature order is refused', () => {
    const model = reverseRankModel();
    expect(toSearchRerankModel({ ...model, name: 'feed_deep' })).toBeNull();
    expect(toSearchRerankModel({ ...model, categories: {} })).toBeNull();
    expect(
      toSearchRerankModel({ ...model, feature_names: [...model.feature_names].reverse() }),
    ).toBeNull();
    expect(toSearchRerankModel({ format: 'linear-v1' })).toBeNull();
    expect(toSearchRerankModel(null)).toBeNull();
  });

  it('no active model leaves the cache empty', async () => {
    expect(cache.current()).toEqual(EMPTY);
    await cache.reload();
    expect(cache.current()).toEqual(EMPTY);
    // A candidate is never read.
    await insertVersion('candidate');
    await cache.reload();
    expect(cache.current()).toEqual(EMPTY);
    expect(cacheLines('changed')).toHaveLength(0);
    expect(cacheLines('reload_failed')).toHaveLength(0);
  });

  it('an active model is compiled', async () => {
    await insertVersion('active');
    await cache.reload();
    const { version, model } = cache.current();
    expect(version).toBe(RERANK_FIXTURE_VERSION);
    if (model === null) {
      throw new Error('The active model was not compiled.');
    }
    const scoreAt = (rank: number): number =>
      predict(model, featureVector(model, { rules_rank: rank }));
    expect(scoreAt(3)).toBeGreaterThan(scoreAt(0));
    const changed = cacheLines('changed');
    expect(changed.map((line) => line.parsed)).toMatchObject([
      { level: 'info', version: RERANK_FIXTURE_VERSION },
    ]);
    expect(Object.keys(changed[0]?.parsed ?? {}).sort()).toEqual([...LINE_KEYS, 'version'].sort());
    // The same version again is no change.
    await cache.reload();
    expect(cacheLines('changed')).toHaveLength(1);
  });

  it.each([
    ['another feature name', wrongFeaturesModel(), 'invalid_model'],
    [
      'another objective',
      { ...reverseRankModel(), objective: 'regression', sigmoid: null },
      'invalid_model',
    ],
    // Passes the checks of the file and fails to compile.
    ['no sigmoid', { ...reverseRankModel(), sigmoid: null }, 'RangeError'],
  ])(
    'a model that does not parse keeps the previous state: %s',
    async (_case, broken, errorClass) => {
      await insertVersion('active');
      await cache.reload();
      const loaded = cache.current();
      expect(loaded.version).toBe(RERANK_FIXTURE_VERSION);

      await replaceActiveModel(broken);
      await cache.reload();
      expect(cache.current()).toBe(loaded);
      const failures = cacheLines('reload_failed');
      expect(failures.map((line) => line.parsed)).toMatchObject([{ level: 'warn', errorClass }]);
      expect(Object.keys(failures[0]?.parsed ?? {}).sort()).toEqual(
        [...LINE_KEYS, 'errorClass'].sort(),
      );
      for (const line of app.logs) {
        for (const content of ['trees', 'leaf_value', 'feature_names', 'rules_rank']) {
          expect(line.raw).not.toContain(content);
        }
      }
    },
  );

  it('a failed read keeps the previous state', async () => {
    await insertVersion('active');
    let failing = false;
    const flaky = new Proxy(db, {
      get(target, property, receiver) {
        if (failing && property === 'execute') {
          return () => Promise.reject(new Error('the read failed'));
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const flakyCache = createSearchRerankCache({
      db: flaky,
      log: app.deps.logger,
      clock: app.deps.clock,
    });
    await flakyCache.reload();
    const loaded = flakyCache.current();
    expect(loaded.version).toBe(RERANK_FIXTURE_VERSION);

    failing = true;
    await expect(flakyCache.reload()).resolves.toBeUndefined();
    expect(flakyCache.current()).toBe(loaded);
    const failures = cacheLines('reload_failed');
    expect(failures.map((line) => line.parsed)).toMatchObject([
      { level: 'warn', errorClass: 'Error' },
    ]);
    expect(failures[0]?.raw).not.toContain('the read failed');
  });

  it('deactivation empties the cache', async () => {
    await insertVersion('active');
    await cache.reload();
    expect(cache.current().model).not.toBeNull();
    await db.execute(
      sql`update model_versions set status = 'retired', retired_at = ${app.deps.clock.now().toISOString()}::timestamptz
          where name = 'search_rerank' and status = 'active'`,
    );
    await cache.reload();
    expect(cache.current()).toEqual(EMPTY);
    expect(cacheLines('changed').map((line) => line.parsed)).toMatchObject([
      { level: 'info', version: RERANK_FIXTURE_VERSION },
      { level: 'info', version: 'none' },
    ]);
  });

  it('concurrent reloads share one read', async () => {
    app.resetStatementCount();
    await Promise.all([cache.reload(), cache.reload(), cache.ensureFresh(app.deps.clock.now())]);
    expect(app.statementCount()).toBe(1);
  });

  it('reloads after sixty seconds of the clock', async () => {
    const { clock } = app.fakes;
    app.resetStatementCount();
    await cache.ensureFresh(clock.now());
    clock.advance(SEARCH_RERANK_POLL_MS - 1_000);
    await cache.ensureFresh(clock.now());
    expect(app.statementCount()).toBe(1);

    await insertVersion('active', NEXT_FIXTURE_VERSION);
    // A load exactly 60 seconds old is still fresh.
    clock.advance(1_000);
    app.resetStatementCount();
    await cache.ensureFresh(clock.now());
    expect(app.statementCount()).toBe(0);
    expect(cache.current()).toEqual(EMPTY);

    clock.advance(1_000);
    await cache.ensureFresh(clock.now());
    expect(app.statementCount()).toBe(1);
    expect(cache.current().version).toBe(NEXT_FIXTURE_VERSION);

    // A time before the last attempt reads again.
    clock.advance(-1);
    app.resetStatementCount();
    await cache.ensureFresh(clock.now());
    expect(app.statementCount()).toBe(1);
  });

  it('start polls and stop ends it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    app.resetStatementCount();
    cache.start();
    // reload() joins the read in flight, so this waits for start's first read.
    await cache.reload();
    expect(app.statementCount()).toBe(1);

    await insertVersion('active');
    app.resetStatementCount();
    vi.advanceTimersByTime(SEARCH_RERANK_POLL_MS - 1);
    expect(app.statementCount()).toBe(0);
    vi.advanceTimersByTime(1);
    await cache.reload();
    expect(app.statementCount()).toBe(1);
    expect(cache.current().version).toBe(RERANK_FIXTURE_VERSION);

    cache.stop();
    app.resetStatementCount();
    vi.advanceTimersByTime(3 * SEARCH_RERANK_POLL_MS);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(app.statementCount()).toBe(0);
  });
});
