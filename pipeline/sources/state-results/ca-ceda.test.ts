import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { scriptedRun } from '../dataset.fixtures.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { runStage } from '../../lib/runner.ts';
import { InventoryRowSchema, buildInventory } from '../../stages/contests/inventory.ts';
import { makeS03Contests } from '../../stages/s03-contests.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import { placeGroup } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { cityPage, reviewedCityReport, SOURCE } from './ca-ceda.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

const date = '2024-11-05';
const file: StoredExport = {
  date,
  url: 'https://elections.cdn.sos.ca.gov/county-city-school-district-election-results/2024/city.pdf',
  sha256: '7d70621ef91b106f657f9746477bf5ceb9ecf2f5354afab75a7c4ba3ab1854f1',
  objectKey: 'test',
  fetchedAt: '2026-12-20T12:00:00.000Z',
  etag: null,
  lastModified: null,
};

const cell = (x: number, y: number, text: string) => ({ x, y, text });
const header = (year: number, dx: number) => [
  cell(
    38,
    542,
    'TABLE 2.1 VOTE TOTALS FOR CITY OFFICE CANDIDATES BY COUNTY AND ELECTION DATE, ' + String(year),
  ),
  cell(38, 516, 'COUNTY'),
  cell(103, 516, 'DATE'),
  cell(139 + dx, 516, 'CITY'),
  cell(209 + dx, 516, 'OFFICE'),
  cell(296 + dx, 525, 'DISTRICT/'),
  cell(301 + dx, 516, 'SEAT'),
  cell(328, 533, 'TERM'),
];
const headings = header(2024, 0);
const first = [
  cell(38, 507, 'EXAMPLE'),
  cell(103, 507, '11/5/2024'),
  cell(139, 507, 'Fixture City'),
];
const mayor = (y: number) => [cell(209, y, 'MAYOR'), cell(330, y, 'Full')];
const council = (y: number) => [
  cell(209, y, 'CITY COUNCIL'),
  cell(306, y, '2'),
  cell(330, y, 'Full'),
];

describe('California city archive table 2.1', () => {
  it('reads both table layouts, omits all candidate fields and never asserts votes or certification', () => {
    const rows = cityPage(
      [
        ...headings,
        ...first,
        ...council(507),
        cell(350, 507, 'omitted'),
        cell(410, 507, 'omitted'),
        cell(38, 499, '(continued)'),
        cell(306, 480, '4'),
        cell(330, 480, 'Full'),
        ...mayor(460),
      ],
      date,
    );
    expect(rows.map((t) => [t.contestName, t.jurisdictionText, t.districtText])).toEqual([
      ['CITY COUNCIL', 'Fixture City, EXAMPLE', '2'],
      ['CITY COUNCIL', 'Fixture City, EXAMPLE', '4'],
      ['MAYOR', 'Fixture City, EXAMPLE', null],
    ]);
    for (const tally of rows)
      expect(tally).toMatchObject({
        candidates: [],
        partyText: null,
        electionLabel: null,
        magnitude: null,
      });
    expect(JSON.stringify(rows)).not.toContain('omitted');
    expect(SOURCE).toMatchObject({ inventoryOnly: true, certifiedLabel: null });
    expect(
      cityPage(
        [
          ...header(2022, 3),
          cell(38, 507, 'EXAMPLE'),
          cell(103, 507, '11/8/2022'),
          cell(142, 507, 'Fixture'),
          cell(212, 507, 'CITY COUNCIL'),
          cell(309, 507, '1'),
          cell(331, 507, 'Full'),
        ],
        '2022-11-08',
      ),
    ).toHaveLength(1);
  });
  it('never carries fields across a page, county, date or city boundary', () => {
    expect(cityPage([...headings, ...mayor(507)], date)).toEqual([]);
    expect(
      cityPage(
        [
          ...headings,
          ...first,
          ...council(507),
          cell(139, 490, 'Other'),
          cell(306, 490, '5'),
          cell(330, 490, 'Full'),
          cell(103, 465, '11/5/2024'),
          ...mayor(465),
          cell(38, 440, 'ANOTHER'),
          cell(139, 440, 'Other'),
          ...mayor(440),
        ],
        date,
      ),
    ).toHaveLength(1);
  });
  it('withholds off-date, partial, unlabeled and ambiguous seats and other city officers', () => {
    expect(
      cityPage(
        [
          ...headings,
          ...first,
          cell(209, 507, 'CITY COUNCIL'),
          cell(330, 507, 'Full'),
          cell(209, 490, 'CITY COUNCIL'),
          cell(306, 490, '3'),
          cell(330, 490, 'Short'),
          cell(209, 465, 'CITY CLERK'),
          cell(330, 465, 'Full'),
          ...council(450),
          cell(306, 450, '4'),
          ...mayor(435),
          cell(306, 435, '1'),
          cell(103, 411, '3/5/2024'),
          cell(139, 411, 'Other'),
          ...mayor(411),
        ],
        date,
      ),
    ).toEqual([]);
    expect(() => cityPage(headings.slice(1), date)).toThrow(ResultsFormatError);
    expect(() => cityPage(headings, '2022-11-08')).toThrow(ResultsFormatError);
  });
  it('binds the receipt, bytes and dates and does not retry a reviewed edition', async () => {
    expect(reviewedCityReport(file)).toBe(true);
    for (const bad of [
      { ...file, date: '2022-11-08' },
      { ...file, url: file.url + '?copy' },
      { ...file, sha256: '0'.repeat(64) },
    ]) {
      expect(reviewedCityReport(bad)).toBe(false);
    }
    await expect(SOURCE.parseStored?.(file, Buffer.from('different bytes'))).rejects.toThrow(
      ResultsFormatError,
    );
    const { ctx, fetcher } = scriptedRun(() => undefined, new Date(file.fetchedAt));
    expect(await SOURCE.listDates(ctx)).toEqual(['2022-11-08', date]);
    expect(await SOURCE.fetchDate(ctx, date, file)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2026-11-03', null)).toBeNull();
    expect(fetcher.requests).toHaveLength(0);
  });
  it('places only a reviewed cached export in S03, with its exact report and no magnitude', async () => {
    const { ctx, bucket, fetcher } = scriptedRun(() => undefined, new Date(file.fetchedAt));
    const key = exportKey(SOURCE, date, '2026-12-20', 'city.pdf');
    // The export listing requires both the object key and sidecar. Only the cached projection is read.
    await bucket.putBytes(key, Buffer.from('cache fixture'), 'application/pdf');
    const cache = {
      exports: [
        {
          source_id: SOURCE.id,
          object_key: key,
          source_sha256: file.sha256,
          parser_version: SOURCE.parserVersion,
          certified_stated: false,
          tallies: cityPage([...headings, ...first, ...council(507)], date),
        },
      ],
    };
    await bucket.putBytes(
      bucketKeys.resultsState('CA', date),
      gzipSync(JSON.stringify(cache)),
      'application/gzip',
    );
    const stage = makeS03Contests({
      loadMedslYear: (_ctx, year) =>
        Promise.resolve({
          status: 'needs_seed',
          datasetId: 'medsl-precinct-' + String(year),
          detail: 'guestbook',
        }),
      hasTemplate: () => Promise.resolve(true),
      resultsSources: () => [SOURCE],
      loadUnits: () =>
        Promise.resolve([
          {
            key: 'census:000001',
            name: 'Fixture City city',
            kind: 'city',
            active: true,
            countyGeoids: ['06001'],
            folded: 'fixture city city',
          },
          {
            key: 'census:000002',
            name: 'Example County',
            kind: 'county',
            active: true,
            countyGeoids: ['06001'],
            folded: 'example county',
          },
        ]),
    });
    const read = async (url: string) => {
      await bucket.putJson(
        key + '.json',
        {
          url,
          fetched_at: file.fetchedAt,
          sha256: file.sha256,
          etag: null,
          last_modified: null,
          bytes: 6807086,
        },
        ExportSidecarSchema,
      );
      const run = await runStage(stage, ctx, ['CA'], { dryRun: false });
      expect(run.exitCode).toBe(0);
      return loadStageRows(ctx, 's03-contests', 'CA', 'inventory', InventoryRowSchema);
    };
    expect(await read(file.url)).toMatchObject([
      {
        key: 'CA|census:000001|city-council|2',
        magnitudes: [],
        special_only: false,
        contests: [
          { source: SOURCE.id, source_url: file.url, kind: 'general', election_date: date },
        ],
      },
    ]);
    expect(await read(file.url + '?other')).toEqual([]);
    const contaminated = cache.exports.map((row) => ({
      ...row,
      tallies: row.tallies.map((t) => ({ ...t, partyText: 'party' })),
    }));
    await bucket.putBytes(
      bucketKeys.resultsState('CA', date),
      gzipSync(JSON.stringify({ exports: contaminated })),
      'application/gzip',
    );
    expect(await read(file.url)).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });
  it('requires a unique active city in the exact county even for unique statewide names', async () => {
    const rules = await loadLocalContestRules();
    const city: UnitIndexEntry = {
      key: 'census:000001',
      name: 'Fixtureville city',
      kind: 'city',
      active: true,
      countyGeoids: ['06001'],
      folded: 'fixtureville city',
    };
    const county: UnitIndexEntry = {
      ...city,
      key: 'census:000002',
      name: 'Example County',
      kind: 'county',
      folded: 'example county',
    };
    const g = {
      source: SOURCE.id,
      officeText: 'CITY COUNCIL',
      districtText: '2',
      jurisdictionText: 'Fixtureville, EXAMPLE',
      countyFips: null,
    };
    const index = [city, county];
    const numbered = {
      ...g,
      electionDate: date,
      kind: 'general' as const,
      special: false,
      magnitude: null,
      sourceUrl: file.url,
      rows: 1,
    };
    const whole = {
      ...numbered,
      source: 'ca-county-results',
      officeText: 'Members, City Council - Fixtureville',
      districtText: null,
      jurisdictionText: 'Example County',
      sourceUrl: 'https://example.gov/fixture',
    };
    for (const groups of [
      [whole, numbered],
      [numbered, whole],
    ]) {
      const { rows, unplaced } = buildInventory(groups, rules, index, 'CA');
      expect(rows).toMatchObject([
        { key: 'CA|census:000001|city-council|all', contests: [{ source: 'ca-county-results' }] },
      ]);
      expect(unplaced).toEqual([{ group: numbered, reason: 'unit_ambiguous' }]);
    }
    expect(placeGroup(g, rules, index, 'CA')).toMatchObject({
      key: 'CA|census:000001|city-council|2',
    });
    for (const units of [
      [city],
      [county, { ...city, active: false }],
      [county, { ...city, countyGeoids: ['06003'] }],
      [county, { ...city, name: 'Fixture city' }],
      [city, county, { ...city, key: 'census:000003' }],
    ]) {
      expect(placeGroup(g, rules, units, 'CA')).toHaveProperty('reason');
    }
    expect(placeGroup({ ...g, districtText: null }, rules, index, 'CA')).toHaveProperty('reason');
    expect(placeGroup({ ...g, officeText: 'MAYOR' }, rules, index, 'CA')).toHaveProperty('reason');
  });
});
