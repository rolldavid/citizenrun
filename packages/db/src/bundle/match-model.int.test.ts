import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import { getTestDb, insertModelVersion } from '../testing/index.ts';
import { readActiveMatcher } from './match-model.ts';
import { insertTestMatcher, testMatcherModel } from './match.fixtures.ts';

// L-matcher-model: which filing_matcher row the filings match decides with.

const TEST_MATCHER = testMatcherModel();

let db: Db;

beforeEach(() => {
  db = getTestDb();
});

async function retireMatchers(): Promise<void> {
  await db.execute(
    sql`update model_versions set status = 'retired', retired_at = now()
        where name = 'filing_matcher' and status = 'active'`,
  );
}

describe('readActiveMatcher', () => {
  it('no active matcher reads none', async () => {
    expect(await readActiveMatcher(db)).toEqual({ status: 'none' });
    await insertTestMatcher(db, TEST_MATCHER, {
      version: '20270402-abcdef0',
      status: 'candidate',
    });
    expect(await readActiveMatcher(db)).toEqual({ status: 'none' });
    await insertTestMatcher(db, TEST_MATCHER, { version: '20270403-abcdef0', status: 'retired' });
    expect(await readActiveMatcher(db)).toEqual({ status: 'none' });
  });

  it('an active matcher is parsed', async () => {
    await insertTestMatcher(db, TEST_MATCHER);
    expect(await readActiveMatcher(db)).toEqual({
      status: 'active',
      version: '20270401-abcdef0',
      model: TEST_MATCHER,
    });
  });

  it('an active row without its model is unusable', async () => {
    await insertTestMatcher(db, null);
    expect(await readActiveMatcher(db)).toEqual({
      status: 'unusable',
      version: '20270401-abcdef0',
      reason: 'model_missing',
    });
  });

  it('a malformed active model is unusable', async () => {
    const [first, second, ...rest] = TEST_MATCHER.features;
    const malformed: readonly [string, unknown][] = [
      ['20270401-abcdef0', { ...TEST_MATCHER, features: [second, first, ...rest] }],
      [
        '20270402-abcdef0',
        {
          format: 'gbdt-v1',
          name: 'filing_matcher',
          version: '20270402-abcdef0',
          objective: 'binary sigmoid:1',
          num_iterations: 1,
          features: [],
          trees: [],
          metrics: {},
        },
      ],
      ['20270403-abcdef0', { ...TEST_MATCHER, name: 'ease_calibration' }],
    ];
    for (const [version, model] of malformed) {
      await retireMatchers();
      await insertTestMatcher(db, model, { version });
      expect(await readActiveMatcher(db)).toEqual({
        status: 'unusable',
        version,
        reason: 'bad_model',
      });
    }
  });

  it('other model names are ignored', async () => {
    const version = '20270401-abcdef0';
    await insertModelVersion(db, {
      name: 'ease_calibration',
      version,
      objectKey: `models/ease_calibration/${version}/model.json`,
      model: { ...TEST_MATCHER, name: 'ease_calibration' },
      metrics: {},
      status: 'active',
    });
    expect(await readActiveMatcher(db)).toEqual({ status: 'none' });
  });
});
