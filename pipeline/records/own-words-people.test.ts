import { describe, expect, it } from 'vitest';
import { BundleManifestSchema } from '@citizenrun/shared';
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
import { FullBundleMissingError, buildPeopleFacts, readPeopleFacts } from './own-words-people.ts';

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

/** People facts of fixture rows: council seats of two fixture cities and a state seat. */
function localFacts() {
  const person = (n: number) =>
    `openstates:ocd-person/00000000-0000-4000-8000-00000000000${String(n)}`;
  const offices = [
    {
      source_key: 'fixture-city-council-1',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:999004',
    },
    {
      source_key: 'fixture-city-council-2',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:999004',
    },
    {
      source_key: 'fixture-city-mayor',
      office_type_id: 'mayor',
      jurisdiction_key: 'census:999004',
    },
    {
      source_key: 'other-city-council-1',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:999005',
    },
    { source_key: 'zz-house-1', office_type_id: 'state-house', jurisdiction_key: 'state:ZZ' },
  ];
  const holder = (n: number, office: string, since: string | null, until: string | null) => ({
    source_key: `${office}|${person(n)}`,
    person_key: person(n),
    office_key: office,
    since,
    until,
  });
  return {
    person,
    facts: buildPeopleFacts({
      fullVersion: 'fixture',
      people: [1, 2, 3, 4, 5, 6].map((n) => ({
        source_key: person(n),
        name: `Fixture Member ${String(n)}`,
        last_name: 'Member',
        party: null,
        website: null,
      })),
      officeholders: [
        holder(1, 'fixture-city-council-1', '2024-01-02', null),
        holder(2, 'fixture-city-council-2', null, null),
        holder(3, 'fixture-city-council-2', '2020-01-01', '2023-12-31'),
        holder(4, 'fixture-city-mayor', '2022-01-01', null),
        holder(5, 'other-city-council-1', '2023-01-01', null),
        holder(6, 'zz-house-1', '2025-01-13', null),
      ],
      offices,
    }),
  };
}

describe('the people facts of a local body', () => {
  it("a local body's current offices are its jurisdiction's council seats only", () => {
    const { facts, person } = localFacts();
    const body = { officeTypeIds: ['city-council'], state: 'ZZ', jurisdiction: 'census:999004' };
    expect([...facts.currentOffices(body)]).toEqual([
      [person(1), 'fixture-city-council-1'],
      [person(2), 'fixture-city-council-2'],
    ]);
    // Without a jurisdiction the state's own offices are matched, as before.
    expect([...facts.currentOffices({ officeTypeIds: ['state-house'], state: 'ZZ' })]).toEqual([
      [person(6), 'zz-house-1'],
    ]);
    expect(
      facts.currentOffices({ officeTypeIds: ['city-council'], state: 'ZZ', jurisdiction: null })
        .size,
    ).toBe(0);
  });

  it('currentSince reads since', () => {
    const { facts, person } = localFacts();
    expect(facts.currentSince(person(1), 'fixture-city-council-1')).toBe('2024-01-02');
    expect(facts.currentSince(person(2), 'fixture-city-council-2')).toBeNull();
    expect(facts.currentSince(person(3), 'fixture-city-council-2')).toBe('2020-01-01');
    expect(facts.currentSince(person(1), 'fixture-city-council-2')).toBeNull();
  });

  it('pastOffices returns ended local holdings with their span and office', () => {
    const { facts, person } = localFacts();
    const body = { officeTypeIds: ['city-council'], state: 'ZZ', jurisdiction: 'census:999004' };
    expect([...(facts.pastOffices?.(body) ?? [])]).toEqual([
      [person(3), { from: '2020-01-01', to: '2023-12-31', office: 'fixture-city-council-2' }],
    ]);
    expect(
      facts.pastOffices?.({
        officeTypeIds: ['city-council'],
        state: 'ZZ',
        jurisdiction: 'census:999005',
      }).size,
    ).toBe(0);
    expect(
      facts.pastOffices?.({
        officeTypeIds: ['mayor'],
        state: 'ZZ',
        jurisdiction: 'census:999004',
      }).size,
    ).toBe(0);
  });

  it('pastOffices merges multiple ended terms for one person to earliest from and latest to/office', () => {
    const p1 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000011';
    const p2 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000012';
    const facts = buildPeopleFacts({
      fullVersion: 'fixture',
      people: [
        { source_key: p1, name: 'Fixture First', last_name: 'First', party: null, website: null },
        { source_key: p2, name: 'Fixture Second', last_name: 'Second', party: null, website: null },
      ],
      offices: [
        {
          source_key: 'fixture-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:999004',
        },
        {
          source_key: 'fixture-city-council-2',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:999004',
        },
      ],
      officeholders: [
        {
          person_key: p1,
          office_key: 'fixture-city-council-1',
          since: '2019-01-01',
          until: '2022-12-31',
        },
        {
          person_key: p1,
          office_key: 'fixture-city-council-2',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: p2,
          office_key: 'fixture-city-council-1',
          since: null,
          until: '2026-12-31',
        },
      ],
    });
    const past = facts.pastOffices?.({
      officeTypeIds: ['city-council'],
      state: 'ZZ',
      jurisdiction: 'census:999004',
    });
    expect([...(past ?? [])]).toEqual([
      [p1, { from: '2019-01-01', to: '2026-12-31', office: 'fixture-city-council-2' }],
      [p2, { from: null, to: '2026-12-31', office: 'fixture-city-council-1' }],
    ]);
  });
});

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

  it('refuses an edition mix or a wrong row count even when file hashes are valid', async () => {
    const { bucket, ctx } = context();
    await publishFixtureFullBundle(bucket);
    const key = 'bundles/' + FULL_VERSION + '/manifest.json';
    const manifest = await bucket.getJson(key, BundleManifestSchema);
    if (!manifest) throw new Error('missing fixture manifest');
    await bucket.putJson(
      key,
      { ...manifest, version: '20261203T024500Z-full' },
      BundleManifestSchema,
    );
    await expect(readPeopleFacts(ctx)).rejects.toThrow(/differs from the full pointer/);
    const files = manifest.files.map((file) =>
      file.name === 'offices' ? { ...file, rows: file.rows + 1 } : file,
    );
    await bucket.putJson(key, { ...manifest, files }, BundleManifestSchema);
    await expect(readPeopleFacts(ctx)).rejects.toThrow(/count differs/);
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
