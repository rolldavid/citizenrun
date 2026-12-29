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
import {
  CEDA_2024_REPORTS,
  cedaPage,
  extractCeda2024WinnersFromPages,
  reviewedCedaReport,
  SOURCE,
  SCHOOL_SOURCE,
} from './ca-ceda.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

const cityPage = cedaPage.bind(null, 'ca-ceda-city-results');
const schoolPage = cedaPage.bind(null, 'ca-ceda-school-results');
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
  it('withholds off-date, partial, unlabeled and ambiguous seats, non-officer boards, and appointive-measure officers', () => {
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
          cell(209, 465, 'RENT CONTROL BOARD'),
          cell(330, 465, 'Full'),
          ...council(450),
          cell(306, 450, '4'),
          ...mayor(435),
          cell(306, 435, '1'),
          cell(103, 411, '3/5/2024'),
          cell(139, 411, 'Other'),
          ...mayor(411),
          // Appointive-measure city officer (Corning 2024 Measure O passed): excluded.
          cell(38, 390, 'TEHAMA'),
          cell(103, 390, '11/5/2024'),
          cell(139, 390, 'Corning'),
          cell(209, 390, 'CITY CLERK'),
          cell(330, 390, 'Full'),
          cell(209, 375, 'CITY TREASURER'),
          cell(330, 375, 'Full'),
        ],
        date,
      ),
    ).toEqual([]);
    expect(() => cityPage(headings.slice(1), date)).toThrow(ResultsFormatError);
    expect(() => cityPage(headings, '2022-11-08')).toThrow(ResultsFormatError);
  });
  it('emits elected city clerk, treasurer, attorney, auditor, and controller with distinct inventory keys', async () => {
    const rows = cityPage(
      [
        ...headings,
        ...first,
        cell(209, 507, 'CITY CLERK'),
        cell(330, 507, 'Full'),
        cell(209, 490, 'CITY TREASURER'),
        cell(330, 490, 'Full'),
        cell(209, 473, 'CITY ATTORNEY'),
        cell(330, 473, 'Full'),
        cell(209, 456, 'CITY AUDITOR'),
        cell(330, 456, 'Full'),
        cell(209, 439, 'CITY CONTROLLER'),
        cell(330, 439, 'Full'),
        // New date row without a city clears the city carry field (never leaks to prior city).
        cell(103, 420, '11/5/2024'),
        cell(209, 420, 'CITY TREASURER'),
        cell(330, 420, 'Full'),
      ],
      date,
    );
    expect(rows.map((t) => [t.contestName, t.jurisdictionText, t.districtText])).toEqual([
      ['CITY CLERK', 'Fixture City, EXAMPLE', null],
      ['CITY TREASURER', 'Fixture City, EXAMPLE', null],
      ['CITY ATTORNEY', 'Fixture City, EXAMPLE', null],
      ['CITY AUDITOR', 'Fixture City, EXAMPLE', null],
      ['CITY CONTROLLER', 'Fixture City, EXAMPLE', null],
    ]);

    const rules = await loadLocalContestRules();
    const index: UnitIndexEntry[] = [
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
    ];
    const groups = rows.map((r) => ({
      source: SOURCE.id,
      electionDate: date,
      kind: 'general' as const,
      special: false,
      officeText: r.contestName,
      districtText: r.districtText,
      jurisdictionText: r.jurisdictionText,
      countyFips: null,
      magnitude: null,
      sourceUrl: file.url,
      rows: 1,
    }));
    const inv = buildInventory(groups, rules, index, 'CA');
    expect(inv.unplaced).toEqual([]);
    expect(inv.rows.map((r) => [r.key, r.title])).toEqual([
      ['CA|census:000001|city-officer|all|city-attorney', 'Fixture City city City Attorney'],
      ['CA|census:000001|city-officer|all|city-auditor', 'Fixture City city City Auditor'],
      ['CA|census:000001|city-officer|all|city-clerk', 'Fixture City city City Clerk'],
      ['CA|census:000001|city-officer|all|city-controller', 'Fixture City city City Controller'],
      ['CA|census:000001|city-officer|all|city-treasurer', 'Fixture City city City Treasurer'],
    ]);
  });
  it('binds the receipt, bytes and dates and does not retry a reviewed edition', async () => {
    expect(reviewedCedaReport('ca-ceda-city-results', file)).toBe(true);
    for (const bad of [
      { ...file, date: '2022-11-08' },
      { ...file, url: file.url + '?copy' },
      { ...file, sha256: '0'.repeat(64) },
    ]) {
      expect(reviewedCedaReport('ca-ceda-city-results', bad)).toBe(false);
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

describe('California school district archive table 2.1', () => {
  const header = [
    cell(
      31,
      551,
      'TABLE 2.1 VOTE TOTALS FOR SCHOOL DISTRICT BOARD CANDIDATES BY COUNTY AND ELECTION DATE, 2024',
    ),
    cell(30, 516, 'COUNTY'),
    cell(95, 516, 'DATE'),
    cell(131, 516, 'OFFICE'),
    cell(274, 524, 'DISTRICT/'),
    cell(280, 516, 'SEAT'),
    cell(304, 533, 'TERM'),
  ];
  const heading = [cell(31, 506, 'EXAMPLE'), cell(95, 506, '11/5/2024')];
  const term = (y: number, office: string) => [
    cell(131, y, office),
    cell(285, y, '3'),
    cell(306, y, 'Full'),
  ];
  it('only reads numbered full terms with the reviewed school header, scope and exact date', () => {
    const rows = schoolPage(
      [
        ...header,
        ...heading,
        ...term(506, 'Fixture City Elementary'),
        cell(323, 506, 'omitted'),
        cell(31, 495, '(Continued)'),
        cell(285, 483, '5'),
        cell(306, 483, 'Full'),
        ...term(460, 'Fixture Community College'),
        ...term(440, 'Fixture Union'),
        ...term(420, 'Example County Office of Education'),
        ...term(400, 'Fixture Unified'),
        cell(131, 380, 'Other Elementary'),
        cell(306, 380, 'Full'),
        cell(131, 350, 'Third Elementary'),
        cell(285, 350, '4'),
        cell(306, 350, 'Short'),
        cell(95, 310, '3/5/2024'),
        ...term(310, 'Fourth Elementary'),
      ],
      date,
    );
    expect(rows.map((t) => [t.contestName, t.districtText])).toEqual([
      ['Fixture City Elementary', '3'],
      ['Fixture City Elementary', '5'],
      ['Fixture Community College', '3'],
      ['Fixture Union', '3'],
    ]);
    for (const tally of rows)
      expect(tally).toMatchObject({
        jurisdictionText: 'EXAMPLE',
        candidates: [],
        magnitude: null,
        partyText: null,
        electionLabel: null,
      });
    expect(schoolPage([...header, cell(285, 506, '1'), cell(306, 506, 'Full')], date)).toEqual([]);
    expect(() => schoolPage(headings, date)).toThrow(ResultsFormatError);
    expect(reviewedCedaReport('ca-ceda-school-results', file)).toBe(false);
    expect(SCHOOL_SOURCE).toMatchObject({ inventoryOnly: true, certifiedLabel: null });
  });
  it('keeps district type, full government name, and county distinct with no fuzzy fallback', async () => {
    const rules = await loadLocalContestRules();
    const school: UnitIndexEntry = {
      key: 'census:000001',
      name: 'Fixture Union Elementary School District',
      kind: 'school_district',
      active: true,
      countyGeoids: ['06001'],
      folded: 'fixture union elementary school district',
    };
    const county: UnitIndexEntry = {
      ...school,
      key: 'census:000002',
      name: 'Example County',
      kind: 'county',
      folded: 'example county',
    };
    const college: UnitIndexEntry = {
      ...school,
      key: 'census:000003',
      name: 'Fixture Community College District',
      folded: 'fixture community college district',
    };
    const g = {
      source: SCHOOL_SOURCE.id,
      officeText: 'Fixture Union Elementary',
      districtText: '2',
      jurisdictionText: 'EXAMPLE',
      countyFips: null,
    };
    const index = [school, county, college];
    expect(placeGroup(g, rules, index, 'CA')).toMatchObject({
      key: 'CA|census:000001|school-board|2',
    });
    expect(
      placeGroup({ ...g, officeText: 'Fixture Community College' }, rules, index, 'CA'),
    ).toMatchObject({ key: 'CA|census:000003|community-college-board|2' });
    for (const bad of [
      { ...g, districtText: null },
      { ...g, officeText: 'Fixture Elementary' },
      { ...g, officeText: 'Fixture Union' },
      { ...g, jurisdictionText: 'WRONG' },
      { ...g, officeText: 'Example County Office of Education' },
      { ...g, countyFips: '06003' },
    ])
      expect(placeGroup(bad, rules, index, 'CA')).toHaveProperty('reason');
    expect(
      placeGroup(g, rules, [...index, { ...school, key: 'census:000004' }], 'CA'),
    ).toHaveProperty('reason');
  });
});

describe('California 2024 CEDA Table 2.1 winner extraction', () => {
  const schoolHeader = [
    cell(
      30.6,
      550.9,
      'TABLE 2.1 VOTE TOTALS FOR SCHOOL DISTRICT BOARD CANDIDATES BY COUNTY AND ELECTION DATE, 2024',
    ),
    cell(29.9, 515.5, 'COUNTY'),
    cell(94.7, 515.5, 'DATE'),
    cell(130.7, 515.5, 'OFFICE'),
    cell(280.1, 515.5, 'SEAT'),
    cell(324.4, 515.5, 'LAST NAME'),
    cell(388.4, 515.5, 'FIRST NAME'),
    cell(753.7, 515.5, 'TED'),
  ];

  const countyHeader = [
    cell(
      45.4,
      527.9,
      'TABLE 2.1 VOTE TOTALS FOR COUNTY OFFICE CANDIDATES BY COUNTY AND ELECTION DATE, 2024',
    ),
    cell(45.4, 502.1, 'COUNTY'),
    cell(110.2, 502.1, 'DATE'),
    cell(146.2, 502.1, 'OFFICE'),
    cell(281.6, 502.1, 'SEAT'),
    cell(330.5, 502.1, 'LAST NAME'),
    cell(386.6, 502.1, 'FIRST NAME'),
    cell(753.7, 502.1, 'TED'),
  ];

  const cityHeader = [
    cell(
      38.2,
      542.3,
      'TABLE 2.1 VOTE TOTALS FOR CITY OFFICE CANDIDATES BY COUNTY AND ELECTION DATE, 2024',
    ),
    cell(38.2, 516.5, 'COUNTY'),
    cell(103, 516.5, 'DATE'),
    cell(139, 516.5, 'CITY'),
    cell(208.8, 516.5, 'OFFICE'),
    cell(301.1, 516.5, 'SEAT'),
    cell(349.9, 516.5, 'LAST NAME'),
    cell(413.3, 516.5, 'FIRST NAME'),
    cell(739.8, 516.5, 'ELECTED'),
  ];

  it('extracts full-term school winners with Dec 2028 termEnd, skips Elected=No and short terms, deduplicates cross-county districts, and isolates county BOE', () => {
    const page1 = [
      ...schoolHeader,
      // Multi-county district with superscript footnote "4"
      cell(30.6, 506, 'ALAMEDA'),
      cell(95.4, 506, '11/5/2024'),
      cell(131.4, 506, 'Livermore Valley Joint Unified'),
      cell(260.0, 508, '4'),
      cell(285.1, 506, '2'),
      cell(306.5, 506, 'Full'),
      cell(325.1, 506, 'Vasquez'),
      cell(389.2, 506, 'Elena'),
      cell(754.2, 506, 'Yes'),
      // Losing candidate -> skipped
      cell(325.1, 493, 'Runnerup'),
      cell(389.2, 493, 'Alex'),
      cell(755.6, 493, 'No'),
      // Short 2-year term -> skipped (ended Dec 2026)
      cell(285.1, 480, '4'),
      cell(306.5, 480, 'Short'),
      cell(325.1, 480, 'Shortterm'),
      cell(389.2, 480, 'Jordan'),
      cell(754.2, 480, 'Yes'),
      // County Office of Education immediately below -> must NOT attach to Livermore Valley!
      cell(131.4, 460, 'Alameda County Office of Education'),
      cell(285.1, 460, '5'),
      cell(306.5, 460, 'Full'),
      cell(325.1, 460, 'Cho'),
      cell(389.2, 460, 'Morgan'),
      cell(754.2, 460, 'Yes'),
    ];
    const page2 = [
      ...schoolHeader,
      // Same multi-county district printed again under Contra Costa -> deduplicated!
      cell(30.6, 506, 'CONTRA COSTA'),
      cell(95.4, 506, '11/5/2024'),
      cell(131.4, 506, 'Livermore Valley Joint Unified'),
      cell(260.0, 508, '4'),
      cell(285.1, 506, '2'),
      cell(306.5, 506, 'Full'),
      cell(325.1, 506, 'Vasquez'),
      cell(389.2, 506, 'Elena'),
      cell(754.2, 506, 'Yes'),
    ];

    const winners = extractCeda2024WinnersFromPages('school', [page1, page2]);
    expect(winners).toHaveLength(2);
    expect(winners[0]).toMatchObject({
      book: 'school',
      county: 'ALAMEDA',
      electionDate: '2024-11-05',
      office: 'Livermore Valley Joint Unified',
      seat: '2',
      term: 'Full',
      fullName: 'Elena Vasquez',
      termEnd: '2028-12-08',
      isCountyBoardOfEducation: false,
    });
    expect(winners[1]).toMatchObject({
      book: 'school',
      county: 'ALAMEDA',
      office: 'Alameda County Office of Education',
      seat: '5',
      term: 'Full',
      fullName: 'Morgan Cho',
      termEnd: '2028-12-08',
      isCountyBoardOfEducation: true,
    });
  });

  it('extracts county CSD winners (handling vertical jitter) and city council full-term winners', () => {
    const countyPage = [
      ...countyHeader,
      cell(45.4, 489, 'KERN'),
      cell(110.2, 489, '11/5/2024'),
      // Realistic 1.7pt vertical offset between office label and candidate row
      cell(146.2, 490.7, 'DIRECTOR, Golden Hills CSD'),
      cell(310.1, 489, 'Full'),
      cell(330.5, 489, 'Guggemos'),
      cell(386.6, 489, 'Matthew'),
      cell(752.6, 489, 'Yes'),
      // Short term -> excluded
      cell(146.2, 470, 'DIRECTOR, Boron CSD'),
      cell(307.4, 470, 'Short'),
      cell(330.5, 470, 'Short'),
      cell(386.6, 470, 'Winner'),
      cell(752.6, 470, 'Yes'),
    ];
    const countyWinners = extractCeda2024WinnersFromPages('county', [countyPage]);
    expect(countyWinners).toHaveLength(1);
    expect(countyWinners[0]).toMatchObject({
      book: 'county',
      county: 'KERN',
      office: 'DIRECTOR, Golden Hills CSD',
      fullName: 'Matthew Guggemos',
      termEnd: '2028-12-01',
      isCommunityServicesDistrict: true,
    });

    const cityPage = [
      ...cityHeader,
      cell(38.2, 507, 'SOLANO'),
      cell(103, 507, '11/5/2024'),
      cell(139, 507, 'Dixon'),
      cell(208.8, 507, 'CITY COUNCIL'),
      cell(305.6, 507, '1'),
      cell(326.9, 507, 'Full'),
      cell(349.9, 507, 'Morales'),
      cell(413.3, 507, 'Alexandria'),
      cell(745, 507, 'Yes'),
      cell(349.9, 494, 'Opponent'),
      cell(413.3, 494, 'Jordan'),
      cell(746.4, 494, 'No'),
    ];
    const cityWinners = extractCeda2024WinnersFromPages('city', [cityPage]);
    expect(cityWinners).toHaveLength(1);
    expect(cityWinners[0]).toMatchObject({
      book: 'city',
      city: 'Dixon',
      office: 'CITY COUNCIL',
      seat: '1',
      fullName: 'Alexandria Morales',
      termEnd: '2028-12-01',
    });

    expect(CEDA_2024_REPORTS.county.pages).toBe(88);
    expect(() => extractCeda2024WinnersFromPages('school', [schoolHeader.slice(1)])).toThrow(
      ResultsFormatError,
    );
  });
});
