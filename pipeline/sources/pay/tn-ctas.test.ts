import { describe, expect, it } from 'vitest';
import type { UnitIndex } from '../../pay/units.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { PAY_REGISTER_ENTRIES } from './index.ts';
import {
  SOURCE_IDS,
  TN_CTAS_REGISTER,
  createTnCtasRegister,
  matchTnCtasBracket,
  parseTnCtasPayload,
  tnCtasApiUrl,
} from './tn-ctas.ts';

const SAMPLE_BRACKETS = [
  {
    year: 2027,
    populationLower: 920_000,
    populationUpper: 999_999_999,
    countyMayor: 211_706,
    highway: 201_625,
    sheriff: 201_625,
    feeOfficial: 183_295,
    assessor: 183_295,
    election: 164_966,
  },
  {
    year: 2027,
    populationLower: 500_000,
    populationUpper: 919_999,
    countyMayor: 201_339,
    highway: 191_751,
    sheriff: 191_751,
    feeOfficial: 174_319,
    assessor: 174_319,
  },
  {
    year: 2027,
    populationLower: 400_000,
    populationUpper: 499_999,
    countyMayor: 193_038,
    highway: 183_846,
    sheriff: 183_846,
    feeOfficial: 167_133,
    assessor: 167_133,
  },
  {
    year: 2027,
    populationLower: 275_000,
    populationUpper: 399_999,
    countyMayor: 187_857,
    highway: 178_911,
    sheriff: 178_911,
    feeOfficial: 162_646,
    assessor: 162_646,
  },
  {
    year: 2027,
    populationLower: 250_000,
    populationUpper: 274_999,
    countyMayor: 176_447,
    highway: 168_045,
    sheriff: 168_045,
    feeOfficial: 152_768,
    assessor: 152_768,
  },
  {
    year: 2027,
    populationLower: 225_000,
    populationUpper: 249_999,
    countyMayor: 170_224,
    highway: 162_118,
    sheriff: 162_118,
    feeOfficial: 147_380,
    assessor: 147_380,
  },
  {
    year: 2027,
    populationLower: 200_000,
    populationUpper: 224_999,
    countyMayor: 164_002,
    highway: 156_192,
    sheriff: 156_192,
    feeOfficial: 141_993,
    assessor: 141_993,
  },
  {
    year: 2027,
    populationLower: 175_000,
    populationUpper: 199_999,
    countyMayor: 157_780,
    highway: 150_267,
    sheriff: 150_267,
    feeOfficial: 136_606,
    assessor: 136_606,
  },
  {
    year: 2027,
    populationLower: 150_000,
    populationUpper: 174_999,
    countyMayor: 151_559,
    highway: 144_342,
    sheriff: 144_342,
    feeOfficial: 131_220,
    assessor: 131_220,
  },
  {
    year: 2027,
    populationLower: 0,
    populationUpper: 149_999,
    countyMayor: 105_324,
    highway: 100_309,
    sheriff: 100_309,
    feeOfficial: 91_190,
    assessor: 91_190,
  },
];

const TN_UNITS: UnitIndex = {
  state: 'TN',
  byPid6: new Map([
    ['113001', { key: 'census:113001', kind: 'county', name: 'Shelby County', fipsCounty: '157' }],
    ['113002', { key: 'census:113002', kind: 'county', name: 'Sample County', fipsCounty: '001' }],
    ['113999', { key: 'census:113999', kind: 'city', name: 'Sample City', fipsCounty: '001' }],
  ]),
  byName: new Map(),
  counties: new Map(),
};

describe('TN CTAS live county salary JSON API register', () => {
  it('parses the live CTAS JSON schema and matches county populations to brackets', () => {
    expect(SOURCE_IDS).toEqual(['tn-ctas-county-salaries']);
    const brackets = parseTnCtasPayload(JSON.stringify({ salaries: SAMPLE_BRACKETS }));
    expect(brackets).not.toBeNull();
    expect(brackets).toHaveLength(10);
    expect(matchTnCtasBracket(brackets ?? [], 929_744)?.countyMayor).toBe(211_706);
    expect(matchTnCtasBracket(brackets ?? [], 10_000)?.sheriff).toBe(100_309);
    expect(parseTnCtasPayload('not-json')).toBeNull();
    expect(parseTnCtasPayload(JSON.stringify({ salaries: [] }))).toBeNull();
  });

  it('fetches the active fiscal year schedule and emits county officer records without PII', async () => {
    const bucket = createMemoryBucket();
    const url2027 = tnCtasApiUrl(2027);
    const fetcher = fakeFetcher(bucket, {
      [url2027]: {
        body: JSON.stringify({ salaries: SAMPLE_BRACKETS }),
        contentType: 'application/json',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-02T12:00:00.000Z') });
    const reg = createTnCtasRegister({
      countyPopulations: () =>
        Promise.resolve(
          new Map([
            ['census:113001', 929_744],
            ['census:113002', 11_000],
          ]),
        ),
    });

    const edition = await reg.fetch(ctx);
    expect(edition).toEqual({
      edition: 'FY2027',
      downloaded_on: '2027-01-02',
      source_url: url2027,
    });

    const rows = [];
    for await (const rec of reg.rows(ctx, 'TN', TN_UNITS)) {
      rows.push(rec);
    }
    // 2 counties * 8 mapped county offices = 16 rows (city unit skipped).
    expect(rows).toHaveLength(16);
    expect(rows[0]).toMatchObject({
      year: 2027,
      unit: { pid6: '113001' },
      position: 'County Mayor',
      rate: { kind: 'salary', amount_cents: 21_170_600, period: 'year' },
      source_url: url2027,
    });
    expect(
      rows.find((r) => 'pid6' in r.unit && r.unit.pid6 === '113002' && r.position === 'Sheriff')
        ?.rate?.amount_cents,
    ).toBe(10_030_900);

    const titleMap = await reg.titleMap?.();
    expect(titleMap?.length).toBe(8);
  });

  it('is registered in PAY_REGISTER_ENTRIES', () => {
    const entry = PAY_REGISTER_ENTRIES.find((e) => e.register.id === TN_CTAS_REGISTER);
    expect(entry).toBeDefined();
    expect(entry?.sourceIds).toEqual(['tn-ctas-county-salaries']);
  });
});
