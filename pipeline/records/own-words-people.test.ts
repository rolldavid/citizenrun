import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  FM1_KEY,
  FM2_KEY,
  FULL_VERSION,
  FakePageFetcher,
  publishFixtureFullBundle,
  testContext,
} from './own-words.fixtures.ts';
import { FullBundleMissingError, readPeopleFacts } from './own-words-people.ts';

const FM4_KEY = 'openstates:ocd-person/00000000-0000-4000-8000-000000000004';

function context() {
  const bucket = createMemoryBucket();
  const { log } = captureLogger();
  const ctx = testContext({
    bucket,
    fetcher: new FakePageFetcher(bucket, new Map()),
    now: '2026-12-01T15:00:00.000Z',
    log,
  });
  return { bucket, ctx };
}

describe('the people facts', () => {
  it('current offices by type and state', async () => {
    const { bucket, ctx } = context();
    await publishFixtureFullBundle(bucket);
    const facts = await readPeopleFacts(ctx);
    expect(facts.fullVersion).toBe(FULL_VERSION);
    expect([...facts.known].sort()).toEqual([
      'bioguide:Z900001',
      'bioguide:Z900002',
      'bioguide:Z900003',
      FM4_KEY,
    ]);
    expect([...facts.currentOffices({ officeTypeIds: ['us-house'], state: null })]).toEqual([
      [FM1_KEY, 'us-house-zz-01'],
      [FM2_KEY, 'us-house-zz-02'],
    ]);
    // Fixture Member 3's Senate term has an end date, so the Senate has no current holder here.
    expect(facts.currentOffices({ officeTypeIds: ['us-senate'], state: null }).size).toBe(0);
    expect([...facts.currentOffices({ officeTypeIds: ['state-house'], state: 'NC' })]).toEqual([
      [FM4_KEY, 'nc-house-district-90'],
    ]);
    expect(facts.currentOffices({ officeTypeIds: ['state-house'], state: 'WA' }).size).toBe(0);
    expect(facts.nameOf(FM1_KEY)).toBe('Fixture Member 1');
    expect(facts.lastNameOf(FM1_KEY)).toBe('Member');
    expect(facts.partyOf(FM1_KEY)).toBe('zzparty');
    expect(facts.websiteOf(FM1_KEY)).toBe('https://www.fm1.example.test/');
    expect(facts.websiteOf(FM2_KEY)).toBeNull();
    expect(facts.nameOf('bioguide:Z900099')).toBeNull();
  });

  it('no full pointer throws FullBundleMissingError', async () => {
    const { ctx } = context();
    await expect(readPeopleFacts(ctx)).rejects.toBeInstanceOf(FullBundleMissingError);
  });

  it('a people file that differs from its manifest entry is refused', async () => {
    const { bucket, ctx } = context();
    await publishFixtureFullBundle(bucket);
    await bucket.putBytes(
      `bundles/${FULL_VERSION}/people.ndjson.gz`,
      new Uint8Array([1, 2, 3]),
      'application/gzip',
    );
    await expect(readPeopleFacts(ctx)).rejects.toThrow(/differs from its manifest entry/);
  });
});
