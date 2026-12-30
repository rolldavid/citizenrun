import { describe, expect, it } from 'vitest';
import { harness, html, htmlPage } from '../crawlers/discover.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { runStage, readStageMeta } from '../lib/runner.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { DOTGOV_DATASET, DOTGOV_FILE, DOTGOV_HEADER, DOTGOV_URL } from '../sources/dotgov.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { bodiesDiscoverStage } from './bodies-discover.ts';
import { fixtureUnit } from './__fixtures__/inventory/zz-units.ts';
import { unitDomains } from './unit-domains.ts';
import {
  BodyUnitRowSchema,
  discoverBodies,
  planBodyUnits,
  type BodyUnitRow,
} from './bodies-discover.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';

const place = fixtureUnit({
  state: 'ZZ',
  kind: 'township',
  source_key: 'census:000127',
  census_id: '000127',
  name: 'Example town',
});
const town = {
  organization: 'Town of Example',
  domain: 'example-town.gov',
  state: 'ZZ',
  city: 'Example',
  domainType: 'City',
};
const county = {
  ...place,
  source_key: 'census:000128',
  census_id: '000128',
  kind: 'county' as const,
  name: 'Example County',
};
const site = 'https://example-town.gov/';
const owner = place.source_key;
const landing = html(
  htmlPage('Town of Example', [], '<a href="/council">Town Council Members</a>'),
);
const old = {
  found_via: 'census_listing',
  result: 'unreachable',
  url: 'https://old.example.org/',
} as const;
const prior: BodyUnitRow = {
  unit_key: owner,
  kind: place.kind as 'township',
  outcome: 'no_site',
  read_on: '2026-12-01',
  platform: null,
  tried: [old],
};
async function visit(
  before: BodyUnitRow,
  options: {
    bodies?: Awaited<ReturnType<typeof discoverBodies>>['bodies'];
    other?: BodyUnitRow;
    refused?: boolean;
    excluded?: boolean;
    answer?: FakeAnswer;
    budget?: number;
  } = {},
) {
  const { ctx, urls } = harness(
    {
      [site]: options.answer ?? landing,
      [site + 'council']: html(htmlPage('Town Council Members', [], '')),
    },
    new Date('2026-12-14T12:00:00Z'),
  );
  const units = planBodyUnits(
    'ZZ',
    [place],
    new Map(),
    [],
    new Map(),
    unitDomains('ZZ', [place], [town]),
  );
  const result = await discoverBodies(ctx, 'ZZ', units, {
    registers: {
      termsDecisions: options.refused
        ? new Map([['www.example-town.gov', 'refuse' as const]])
        : new Map(),
      excludedHosts: new Set(options.excluded ? ['example-town.gov'] : []),
      verifiedUnits: new Set(),
      legistarClients: [],
    },
    previous: {
      bodies: options.bodies ?? [],
      units: options.other ? [before, options.other] : [before],
    },
    unitsInFlight: 1,
    refreshDays: 30,
    budgetMinutes: options.budget ?? null,
    clock: () => 0,
  });
  return { result, row: BodyUnitRowSchema.parse(result.units[0]), requests: urls() };
}
describe('official government directory as a last resort', () => {
  it('consumes the monthly base receipt, records its edition and stores the tested site under the correct unit', async () => {
    const now = new Date('2026-12-14T12:00:00Z');
    const { ctx, bucket, urls } = harness(
      { [site]: landing, [site + 'council']: html(htmlPage('Town Council Members', [], '')) },
      now,
    );
    const edition = '2026-12-05';
    const bytes = Buffer.from(
      DOTGOV_HEADER.join(',') + '\nexample-town.gov,City,Town of Example,,Example,ZZ,\n',
    );
    const body = await bucket.putBytes(
      bucketKeys.dataset(DOTGOV_DATASET, edition, DOTGOV_FILE),
      bytes,
      'text/csv',
    );
    await bucket.putJson(
      bucketKeys.dataset(DOTGOV_DATASET, edition, EDITION_RECORD_FILE),
      {
        dataset: DOTGOV_DATASET,
        edition,
        downloaded_on: edition,
        source_url: DOTGOV_URL,
        seeded: false,
        files: [
          {
            name: DOTGOV_FILE,
            url: DOTGOV_URL,
            sha256: body.sha256,
            bytes: body.bytes,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );
    await writeStageOutput(bucket, 's01-base', 'ZZ', { jurisdictions: [place, county] });
    const stage = bodiesDiscoverStage({
      registers: () =>
        Promise.resolve({
          termsDecisions: new Map(),
          excludedHosts: new Set(),
          verifiedUnits: new Set(),
          legistarClients: [],
        }),
    });
    const run = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(run.exitCode).toBe(0);
    expect(urls()).toEqual([site, site + 'council']);
    const rows = await loadStageRows(ctx, 's09-bodies', 'ZZ', 'units', BodyUnitRowSchema);
    expect(rows?.find((r) => r.unit_key === owner)?.tried).toEqual([
      { found_via: 'dotgov', url: site, result: 'kept' },
    ]);
    expect(rows?.find((r) => r.unit_key === county.source_key)?.tried).toEqual([]);
    expect(
      (await readStageMeta(bucket, 's09-bodies', 'ZZ'))?.datasets[DOTGOV_DATASET]?.edition,
    ).toBe(edition);
  });
  it('retains legal type and geographic words, including a town and village with one name', () => {
    const village = { ...county, kind: 'city' as const, name: 'Example village' };
    expect([...unitDomains('ZZ', [place, village, county], [town])]).toEqual([[owner, site]]);
    expect([
      ...unitDomains(
        'ZZ',
        [place, county],
        [{ ...town, domainType: 'County', organization: 'County of Example' }],
      ),
    ]).toEqual([[county.source_key, site]]);
    const charter = { ...place, name: 'Example charter township' };
    expect([
      ...unitDomains(
        'ZZ',
        [charter, county],
        [{ ...town, organization: 'Charter Township of Example' }],
      ),
    ]).toEqual([[charter.source_key, site]]);
    for (const row of [
      { ...town, organization: 'City of Example' },
      { ...town, organization: 'Town of West Example' },
      { ...town, organization: 'Town of Example City' },
      { ...town, organization: 'Town of Example Police' },
      { ...town, domainType: 'County' },
      { ...town, domain: 'test.example.gov' },
      { ...town, domain: 'test.org' },
      { ...town, state: 'XY' },
    ])
      expect(unitDomains('ZZ', [place], [row]).size).toBe(0);
  });
  it('rejects reused domains, duplicate units, inactive rows, inconsistent IDs and competing websites while allowing .gov fallback when a unit already has a different website', () => {
    for (const units of [
      [place, { ...place, census_active: false, source_key: 'census:000129' }],
      [{ ...place, census_id: '000140' }],
      [{ ...place, census_active: false }],
      [place, { ...county, website: 'https://www.example-town.gov/' }],
    ])
      expect(unitDomains('ZZ', units, [town]).size).toBe(0);
    // A unit with an existing different website still receives its .gov address as a final fallback.
    expect(
      unitDomains('ZZ', [{ ...place, website: 'https://other.example.org/' }], [town]).get(owner),
    ).toBe(site);
    for (const other of [
      { ...town, domain: 'other.gov' },
      { ...town, state: 'XX' },
      { ...town, organization: 'Town of Another' },
    ])
      expect(unitDomains('ZZ', [place], [town, other]).size).toBe(0);
  });
  it('keeps complete special and school district names, numbers and domain classifications', () => {
    for (const [kind, domainType] of [
      ['school_district', 'School District'],
      ['special_district', 'Special District'],
    ] as const) {
      const u = { ...place, kind, name: 'Example Regional District 42' };
      const r = { ...town, domainType, organization: u.name };
      expect(unitDomains('ZZ', [u], [r]).get(owner)).toBe(site);
      expect(
        unitDomains('ZZ', [u], [{ ...r, organization: 'Example Regional District 4' }]).size,
      ).toBe(0);
      expect(unitDomains('ZZ', [u], [{ ...r, domainType: 'County' }]).size).toBe(0);
    }
    const isd = {
      ...place,
      kind: 'school_district' as const,
      name: 'Example Valley Independent School District',
    };
    expect(
      unitDomains(
        'ZZ',
        [isd],
        [{ ...town, domainType: 'School District', organization: 'Example Valley ISD' }],
      ).get(owner),
    ).toBe(site);
    const swcd = {
      ...place,
      kind: 'special_district' as const,
      name: 'Example Creek Soil & Water Conservation District',
    };
    expect(
      unitDomains(
        'ZZ',
        [swcd],
        [{ ...town, domainType: 'Special District', organization: 'Example Creek SWCD' }],
      ).get(owner),
    ).toBe(site);
    const stTwp = { ...place, kind: 'township' as const, name: 'St. Example township' };
    expect(
      unitDomains(
        'ZZ',
        [stTwp],
        [{ ...town, domainType: 'City', organization: 'Saint Example Twp.' }],
      ).get(owner),
    ).toBe(site);
    const numbered = {
      ...place,
      kind: 'school_district' as const,
      name: 'Example School District No. 12',
    };
    expect(
      unitDomains(
        'ZZ',
        [numbered],
        [{ ...town, domainType: 'School District', organization: 'Example SD #12' }],
      ).get(owner),
    ).toBe(site);
  });
  it('tests just the independent root, reads the body and keeps the earlier failed attempt', async () => {
    for (const before of [prior, { ...prior, tried: [] }]) {
      const { row, result, requests } = await visit(before);
      expect(requests).toEqual([site, site + 'council']);
      expect(row.tried).toEqual([
        ...before.tried,
        { url: site, found_via: 'dotgov', result: 'kept' },
      ]);
      expect(result.bodies[0]).toMatchObject({ unit_key: owner, found_via: 'dotgov', site });
      expect((await visit(row, { bodies: result.bodies })).requests).toEqual([]);
    }
  });
  it('keeps the miss and does not visit the new domain again within the refresh window', async () => {
    const { row } = await visit(prior, { answer: html(htmlPage('Other Council', [], '')) });
    expect(row.tried.at(-1)?.result).toBe('not_unit');
    expect((await visit(row)).requests).toEqual([]);
    expect((await visit(prior, { budget: 0 })).row).toEqual(prior);
  });
  it('respects prior controls, ownership collisions, www aliases and refusal of either host', async () => {
    for (const result of [
      'terms_refused',
      'blocked',
      'challenged',
      'terms_held',
      'terms_unread',
      'deferred',
      'excluded',
    ] as const) {
      expect((await visit({ ...prior, tried: [{ ...old, result }] })).requests).toEqual([]);
    }
    for (const url of [site, 'https://www.example-town.gov/', 'https://public.example-town.gov/']) {
      const earlier = { ...prior, tried: [{ ...old, url }] };
      expect((await visit(earlier)).requests).toEqual([]);
      expect(
        (await visit(prior, { other: { ...earlier, unit_key: county.source_key } })).requests,
      ).toEqual([]);
    }
    expect((await visit(prior, { refused: true })).requests).toEqual([]);
    expect((await visit(prior, { excluded: true })).requests).toEqual([]);
  });
});
