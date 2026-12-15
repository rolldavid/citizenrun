import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { resolve } from '../lib/confidence.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { writeXlsx } from '../lib/xlsx.ts';
import type { Budget } from '../stages/base/budgets.ts';
import { TOTAL_EXPENDITURE_CITATION } from '../stages/base/finance-items.ts';
import { unitKey } from '../stages/base/jurisdictions.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  CORROBORATION_TOLERANCE,
  FEEDS,
  FRESHER_RATIO_MAX,
  SCO_ROW_LIMIT,
  SOURCE_IDS,
  StateFinanceLayoutError,
  censusYearOf,
  countyKey,
  feedsOf,
  matchTotals,
  nameKey,
  readComptroller,
  readDorTotals,
  readOsaTotals,
  readScoTotals,
  reconcileBudgets,
  reportedBudget,
  scoQueryUrl,
} from './state-comptroller-budgets.ts';
import type { ListedUnit, ReportedTotal, StateFinanceFeed } from './state-comptroller-budgets.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const CHECKED = '2026-12-15T00:00:00.000Z';
const CENSUS_URL = 'https://www2.census.gov/programs-surveys/gov-finances/tables/2024/';

type Format = StateFinanceFeed['format'];

function feed<F extends Format>(
  format: F,
  dataset: string,
  edition?: string,
): Extract<StateFinanceFeed, { format: F }> {
  const found = FEEDS.find(
    (entry): entry is Extract<StateFinanceFeed, { format: F }> =>
      entry.format === format &&
      entry.dataset === dataset &&
      (edition === undefined || entry.edition === edition),
  );
  if (found === undefined) throw new Error(`no feed ${dataset} ${edition ?? ''}`);
  return found;
}

const CA_CITIES = feed('sco', 'ca-sco-city-expenditures');
const CA_COUNTIES = feed('sco', 'ca-sco-county-expenditures');
const MN_CITIES_2023 = feed('osa', 'mn-osa-city-finances', '2023');
const MN_DISTRICTS_2023 = feed('osa', 'mn-osa-special-district-finances', '2023');
const WI_2024 = feed('dor', 'wi-dor-municipal-finances', '2024');

/** A fixture Census budget: the computed figure of the item-code method, medium. */
function censusBudget(cents: number, year: number): Budget {
  const resolved = resolve(
    'budget_cents',
    [
      {
        kind: 'computed',
        value: cents,
        source_url: CENSUS_URL,
        quote: `PID6 000001: total expenditure ${String(cents / 100_000)} (${String(year)})`,
        rule_citation: TOTAL_EXPENDITURE_CITATION,
        checked_at: '2026-11-26T00:00:00.000Z',
      },
    ],
    NOW,
    { keepSources: true },
  );
  if (typeof resolved.value !== 'number' || resolved.meta === null) throw new Error('no meta');
  return { cents: resolved.value, year, meta: resolved.meta };
}

/** A fixture reported total. */
function reported(
  over: Partial<ReportedTotal> & Pick<ReportedTotal, 'name' | 'fiscalYear' | 'cents'>,
): ReportedTotal {
  const county = over.county === undefined ? 'Fixture' : over.county;
  return {
    dataset: 'ca-sco-city-expenditures',
    edition: 'fy2018',
    entity: `${over.name.toUpperCase()}|${(county ?? '').toUpperCase()}`,
    kind: 'city',
    period: 'ends_june',
    quote: `${over.name}, fiscal year ${String(over.fiscalYear)}: fixture total`,
    sourceUrl: 'https://bythenumbers.sco.ca.gov/d/ju3w-4gxp',
    citation: 'fixture citation',
    checkedAt: CHECKED,
    ...over,
    county,
  };
}

describe('the feeds', () => {
  it('cover the seven registered datasets, each read only for its own state', () => {
    expect(new Set(FEEDS.map((entry) => entry.dataset))).toEqual(new Set(SOURCE_IDS));
    expect(feedsOf('CA').map((entry) => entry.dataset)).toEqual([
      'ca-sco-city-expenditures',
      'ca-sco-county-expenditures',
      'ca-sco-special-district-expenditures',
    ]);
    expect(feedsOf('MN')).toHaveLength(9);
    expect(feedsOf('WI').map((entry) => entry.edition)).toEqual(['2023', '2024']);
    expect(feedsOf('DE')).toEqual([]);
  });

  it('puts a June fiscal year in its own Census year and a calendar year in the next', () => {
    expect(censusYearOf('ends_june', 2024)).toBe(2024);
    expect(censusYearOf('calendar', 2023)).toBe(2024);
  });
});

describe('the State Controller aggregate', () => {
  it('asks for each government-year sum of expenditure lines from 2018', () => {
    const url = new URL(scoQueryUrl(CA_CITIES));
    expect(url.origin + url.pathname).toBe(
      'https://bythenumbers.sco.ca.gov/resource/ju3w-4gxp.json',
    );
    expect(url.searchParams.get('$select')).toBe(
      'entity_name,county,fiscal_year,sum(value) as total,count(*) as lines',
    );
    expect(url.searchParams.get('$where')).toBe(
      "fiscal_year>=2018 AND type='Expenditures' AND category not in ('Internal Service Fund','Conduit Financing')",
    );
    expect(url.searchParams.get('$group')).toBe('entity_name,county,fiscal_year');
    expect(url.searchParams.get('$limit')).toBe(String(SCO_ROW_LIMIT));
    expect(new URL(scoQueryUrl(CA_COUNTIES)).searchParams.get('$select')).toBe(
      'entity_name,fiscal_year,sum(values) as total,count(*) as lines',
    );
  });

  it('reads each row as a total in cents with its quote', () => {
    const totals = readScoTotals(
      [
        {
          entity_name: 'Fixture City',
          county: 'Fixture',
          fiscal_year: '2024',
          total: '1234.5',
          lines: '210',
        },
      ],
      CA_CITIES,
      CHECKED,
    );
    expect(totals).toEqual([
      expect.objectContaining({
        kind: 'city',
        name: 'Fixture City',
        county: 'Fixture',
        fiscalYear: 2024,
        period: 'ends_june',
        cents: 123_450,
        sourceUrl: 'https://bythenumbers.sco.ca.gov/d/ju3w-4gxp',
        checkedAt: CHECKED,
        quote:
          'Fixture City (Fixture County), fiscal year 2023-24: Expenditures total 1234.5 over 210 lines, Internal Service Fund and Conduit Financing left out',
      }),
    ]);
    const [county] = readScoTotals(
      [{ entity_name: 'Fixture', fiscal_year: '2025', total: '-10', lines: '3' }],
      CA_COUNTIES,
      CHECKED,
    );
    expect(county?.county).toBeNull();
    expect(county?.cents).toBe(-1000);
    expect(county?.quote.startsWith('Fixture County, fiscal year 2024-25')).toBe(true);
  });

  it('refuses a row out of layout and an answer cut short at the row limit', () => {
    expect(() =>
      readScoTotals([{ entity_name: 'X', fiscal_year: '2024', lines: '1' }], CA_COUNTIES, CHECKED),
    ).toThrow(StateFinanceLayoutError);
    expect(() =>
      readScoTotals(
        [{ entity_name: 'X', fiscal_year: '2017', total: '1', lines: '1' }],
        CA_COUNTIES,
        CHECKED,
      ),
    ).toThrow(StateFinanceLayoutError);
    expect(() => readScoTotals({ error: true }, CA_COUNTIES, CHECKED)).toThrow(
      StateFinanceLayoutError,
    );
    const full = Array.from({ length: SCO_ROW_LIMIT }, () => ({
      entity_name: 'X',
      fiscal_year: '2024',
      total: '1',
      lines: '1',
    }));
    expect(() => readScoTotals(full, CA_COUNTIES, CHECKED)).toThrow('row limit');
  });
});

const GOV_HEADER = [
  'GovEntityID',
  'Entity Name',
  'ParentEntityName',
  'FinancialYear',
  'Total Expenditures',
];
const ENT_HEADER = [
  'GovEntityID',
  'Entity Name',
  'ParentEntityName',
  'Name of Enterprise',
  'Cost of Sales',
  'Operating Expenses',
  'Nonoperating Expenses',
];

describe('the State Auditor workbook', () => {
  it('adds the enterprise funds to the governmental funds total', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Governmental Funds',
        rows: [
          GOV_HEADER,
          [100, 'Fixture', 'Norman', 2023, 2_966_174],
          [101, 'Second', 'Mower', 2023, 1_000],
          [null, null, null, null, null],
        ],
      },
      {
        name: 'Enterprise Funds',
        rows: [
          ENT_HEADER,
          [100, 'Fixture', 'Norman', 'Light', null, 1_285_562, 0],
          [100, 'Fixture', 'Norman', 'Liquor', 463_367, 177_344, null],
          [100, 'Fixture', 'Norman', 'Water', null, 623_270, 49_507],
        ],
      },
    ]);
    const totals = readOsaTotals(workbook, MN_CITIES_2023, CHECKED);
    expect(
      totals.map((total) => [total.name, total.county, total.fiscalYear, total.cents]),
    ).toEqual([
      ['Fixture', 'Norman', 2023, 556_522_400],
      ['Second', 'Mower', 2023, 100_000],
    ]);
    expect(totals[0]?.quote).toBe(
      'Fixture (Norman County), 2023: Total Expenditures 2966174; enterprise funds: Cost of Sales 463367, Operating Expenses 2086176, Nonoperating Expenses 49507',
    );
    expect(totals[0]?.period).toBe('calendar');
    expect(totals[0]?.kind).toBe('city');
  });

  it('leaves out a government listed twice and reads a district file with no county', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Governmental Funds',
        rows: [
          ['Entity Name', 'Entity Type', 'FinancialYear', 'Total Expenditures'],
          ['Twice Watershed District', 'Watershed District', 2023, 10],
          ['Twice Watershed District', 'Watershed District', 2023, 20],
          ['Once Library District', 'Library', 2023, 30],
        ],
      },
      {
        name: 'Enterprise Funds ',
        rows: [['Entity Name', 'Cost of Sales', 'Operating Expenses', 'Nonoperating Expenses']],
      },
    ]);
    const totals = readOsaTotals(workbook, MN_DISTRICTS_2023, CHECKED);
    expect(totals.map((total) => [total.name, total.county, total.cents])).toEqual([
      ['Once Library District', null, 3_000],
    ]);
  });

  it('refuses a workbook without a recorded sheet or column', async () => {
    const noEnterprise = await writeXlsx([{ name: 'Governmental Funds', rows: [GOV_HEADER] }]);
    expect(() => readOsaTotals(noEnterprise, MN_CITIES_2023, CHECKED)).toThrow(
      'no sheet "Enterprise Funds"',
    );
    const renamed = await writeXlsx([
      {
        name: 'Governmental Funds',
        rows: [GOV_HEADER.map((c) => (c === 'Total Expenditures' ? 'Total' : c))],
      },
      { name: 'Enterprise Funds', rows: [ENT_HEADER] },
    ]);
    expect(() => readOsaTotals(renamed, MN_CITIES_2023, CHECKED)).toThrow(
      'no column "Total Expenditures"',
    );
  });
});

const DOR_HEADER = [
  'CountyCode',
  'MuniCode',
  'MuniTypeCode',
  'CountyName',
  'Municipality',
  'Sub-total Expenditure',
  'Propriety Funds - Expenses',
];

async function dorWorkbook(cities: (string | number | null)[][]) {
  return writeXlsx([
    { name: 'Cities', rows: [DOR_HEADER, ...cities] },
    {
      name: 'Villages',
      rows: [DOR_HEADER, ['02', '106', 'V', 'ASHLAND', 'BUTTERNUT', 395_001, 250_808]],
    },
    { name: 'Towns', rows: [DOR_HEADER, ['01', '002', 'T', 'ADAMS', 'ADAMS', 933_121, null]] },
    {
      name: 'Counties',
      rows: [DOR_HEADER, ['01', '999', 'Y', 'ADAMS', 'ADAMS', 40_057_108, 7_122_056]],
    },
  ]);
}

describe('the Department of Revenue workbook', () => {
  it('reads cities, villages, towns and counties with their proprietary funds', async () => {
    const totals = readDorTotals(
      await dorWorkbook([
        ['01', '201', 'C', 'ADAMS', 'ADAMS', 1_767_832, 765_725],
        [null, null, null, null, null, null, null],
      ]),
      WI_2024,
      CHECKED,
    );
    expect(
      totals.map((total) => [total.kind, total.name, total.county, total.fiscalYear, total.cents]),
    ).toEqual([
      ['city', 'ADAMS', 'ADAMS', 2024, 253_355_700],
      ['city', 'BUTTERNUT', 'ASHLAND', 2024, 64_580_900],
      ['township', 'ADAMS', 'ADAMS', 2024, 93_312_100],
      ['county', 'ADAMS', 'ADAMS', 2024, 4_717_916_400],
    ]);
    expect(totals[0]?.quote).toBe(
      'City of ADAMS, ADAMS County, 2024: Sub-total Expenditure 1767832; Propriety Funds - Expenses 765725',
    );
    expect(totals[3]?.quote.startsWith('ADAMS County, 2024:')).toBe(true);
    // A city and a town of one name are two governments.
    expect(new Set(totals.map((total) => total.entity)).size).toBe(4);
  });

  it('refuses an unknown municipality type and a missing sheet', async () => {
    await expect(
      dorWorkbook([['01', '201', 'X', 'ADAMS', 'ADAMS', 1, 1]]).then((bytes) =>
        readDorTotals(bytes, WI_2024, CHECKED),
      ),
    ).rejects.toThrow('municipality type "X"');
    const noCounties = await writeXlsx([
      { name: 'Cities', rows: [DOR_HEADER] },
      { name: 'Villages', rows: [DOR_HEADER] },
      { name: 'Towns', rows: [DOR_HEADER] },
    ]);
    expect(() => readDorTotals(noCounties, WI_2024, CHECKED)).toThrow('no sheet "Counties"');
  });
});

describe('the join to the listing', () => {
  it('writes names and counties as both sides share them', () => {
    expect(nameKey('CITY OF ST. PAUL', 'city')).toBe(nameKey('Saint Paul', 'city'));
    expect(nameKey('COUNTY OF ALAMEDA', 'county')).toBe('ALAMEDA');
    expect(nameKey('Alameda County', 'county')).toBe('ALAMEDA');
    expect(nameKey('TOWN OF AASTAD', 'township')).toBe(nameKey('Aastad', 'township'));
    expect(nameKey('City of Lake City', 'city')).toBe(nameKey('LAKE CITY', 'city'));
    expect(nameKey('Town of Fixture Water District', 'special_district')).toBe(
      'TOWN OF FIXTURE WATER DISTRICT',
    );
    expect(countyKey('St. Louis County')).toBe(countyKey('SAINT LOUIS'));
  });

  const units: ListedUnit[] = [
    { pid6: '000001', kind: 'city', name: 'CITY OF FIXTURE', county: 'NORTH' },
    { pid6: '000002', kind: 'city', name: 'CITY OF TWIN', county: 'NORTH' },
    { pid6: '000003', kind: 'city', name: 'CITY OF TWIN', county: 'SOUTH' },
    { pid6: '000004', kind: 'township', name: 'TOWN OF FIXTURE', county: 'NORTH' },
    { pid6: '000005', kind: 'special_district', name: 'FIXTURE WATER DISTRICT', county: 'EAST' },
    { pid6: '000006', kind: 'city', name: 'CITY OF CLAIMED', county: 'NORTH' },
  ];

  it('joins by name and county, then by a name unique in the state, and leaves out the rest', () => {
    const matched = matchTotals(units, [
      reported({ name: 'Fixture', county: 'North', fiscalYear: 2023, cents: 1 }),
      reported({ name: 'Fixture', county: 'North', fiscalYear: 2024, cents: 2 }),
      reported({ name: 'Twin', county: 'South', fiscalYear: 2024, cents: 3 }),
      reported({ name: 'Twin', county: null, fiscalYear: 2024, cents: 4 }),
      reported({
        name: 'Fixture Water District',
        county: 'West',
        kind: 'special_district',
        fiscalYear: 2024,
        cents: 5,
      }),
      reported({ name: 'Nowhere', fiscalYear: 2024, cents: 6 }),
      reported({ name: 'Claimed', county: 'North', fiscalYear: 2024, cents: 7 }),
      reported({ name: 'Claimed', county: null, fiscalYear: 2024, cents: 8 }),
    ]);
    expect([...matched.byPid6.keys()].sort()).toEqual(['000001', '000003', '000005']);
    // Newest first; the town of the same name is another kind and is not touched.
    expect(matched.byPid6.get('000001')?.map((total) => total.cents)).toEqual([2, 1]);
    expect(matched.byPid6.has('000004')).toBe(false);
    expect(matched).toMatchObject({ entities: 7, matched: 3, unmatched: 1, ambiguous: 3 });
  });
});

describe('the two-source budget rule', () => {
  const units: ListedUnit[] = [
    { pid6: '000001', kind: 'city', name: 'CITY OF FIXTURE', county: 'FIXTURE' },
  ];
  const run = (census: Budget | null, totals: ReportedTotal[], conflicts: ConflictRow[] = []) =>
    reconcileBudgets(
      {
        units,
        budgets: census === null ? new Map() : new Map([['000001', census]]),
        conflicts,
        totals,
      },
      NOW,
    );

  it('writes the report where the Census step found no budget', () => {
    const out = run(null, [reported({ name: 'Fixture', fiscalYear: 2025, cents: 500_000 })]);
    const budget = out.budgets.get('000001');
    expect(budget).toMatchObject({ cents: 500_000, year: 2025 });
    expect(budget?.meta).toMatchObject({
      confidence: 'medium',
      source_url: 'https://bythenumbers.sco.ca.gov/d/ju3w-4gxp',
      rule_citation: 'fixture citation',
      quote: 'Fixture, fiscal year 2025: fixture total',
    });
    expect(out.counters.get('budgets:comptroller')).toBe(1);
  });

  it('takes a newer report within the factor and refuses one beyond it', () => {
    const census = censusBudget(1_000_000, 2024);
    const fresher = run(census, [
      reported({ name: 'Fixture', fiscalYear: 2025, cents: 1_000_000 * FRESHER_RATIO_MAX }),
    ]);
    expect(fresher.budgets.get('000001')).toMatchObject({ cents: 3_000_000, year: 2025 });
    const wild = run(census, [
      reported({ name: 'Fixture', fiscalYear: 2025, cents: 1_000_000 * FRESHER_RATIO_MAX + 100 }),
    ]);
    expect(wild.budgets.get('000001')).toEqual(census);
    expect(wild.counters.get('budgets:comptroller_implausible')).toBe(1);
  });

  it('corroborates a Census figure with a report of its own period', () => {
    const census = censusBudget(1_000_000, 2024);
    const near = 1_000_000 * (1 + CORROBORATION_TOLERANCE);
    // A calendar 2023 report is in the 2024 survey.
    const out = run(census, [
      reported({ name: 'Fixture', fiscalYear: 2023, period: 'calendar', cents: near }),
    ]);
    const budget = out.budgets.get('000001');
    expect(budget?.cents).toBe(1_000_000);
    expect(budget?.year).toBe(2024);
    expect(budget?.meta.confidence).toBe('high');
    expect(budget?.meta.second_source_url).toBe('https://bythenumbers.sco.ca.gov/d/ju3w-4gxp');
    expect(FieldMetaRowSchema.safeParse(budget?.meta).success).toBe(true);
    expect(out.conflicts).toEqual([]);
    expect(out.counters.get('budgets:comptroller_corroborated')).toBe(1);
  });

  it('keeps a Census figure that its own period disagrees with, and records the conflict', () => {
    const census = censusBudget(1_000_000, 2024);
    const earlier: ConflictRow = {
      table: 'jurisdictions',
      row_key: unitKey('999999'),
      field: 'budget_cents',
      chosen: { value: '1', source_url: CENSUS_URL, checked_at: CHECKED },
      others: [{ value: '2', source_url: CENSUS_URL, quote: 'fixture', checked_at: CHECKED }],
    };
    const out = run(
      census,
      [
        reported({ name: 'Fixture', fiscalYear: 2024, cents: 2_000_000 }),
        reported({ name: 'Fixture', fiscalYear: 2023, cents: 900_000 }),
      ],
      [earlier],
    );
    const budget = out.budgets.get('000001');
    expect(budget?.cents).toBe(1_000_000);
    expect(budget?.meta.confidence).toBe('medium');
    expect(budget?.meta.conflict).toEqual([
      {
        value: '2000000',
        source_url: 'https://bythenumbers.sco.ca.gov/d/ju3w-4gxp',
        quote: 'Fixture, fiscal year 2024: fixture total',
        checked_at: CHECKED,
      },
    ]);
    expect(out.conflicts).toHaveLength(2);
    expect(out.conflicts[0]).toBe(earlier);
    const row = out.conflicts[1];
    expect(ConflictRowSchema.safeParse(row).success).toBe(true);
    expect(row).toMatchObject({
      row_key: unitKey('000001'),
      chosen: { value: '1000000' },
      others: [{ value: '2000000' }],
    });
    expect(out.counters.get('budgets:comptroller_differs')).toBe(1);
  });

  it('passes over a net negative total and an older report', () => {
    const census = censusBudget(1_000_000, 2024);
    const out = run(census, [
      reported({ name: 'Fixture', fiscalYear: 2025, cents: -5 }),
      reported({ name: 'Fixture', fiscalYear: 2021, cents: 7 }),
    ]);
    expect(out.budgets.get('000001')).toEqual(census);
    expect(out.counters.get('budgets:comptroller_negative')).toBe(1);
    expect(out.counters.get('budgets:comptroller')).toBe(0);
  });

  it('gives a reported total a medium proof with its citation', () => {
    const budget = reportedBudget(reported({ name: 'Fixture', fiscalYear: 2024, cents: 10 }), NOW);
    expect(budget?.meta.confidence).toBe('medium');
    expect(FieldMetaRowSchema.safeParse(budget?.meta).success).toBe(true);
  });
});

describe('readComptroller', () => {
  const json = (rows: unknown) => ({
    kind: 'body' as const,
    contentType: 'application/json;charset=utf-8',
    body: JSON.stringify(rows),
    etag: 'W/"fixture"',
    lastModified: 'Wed, 28 Oct 2026 18:37:42 GMT',
  });

  it("reads a state's files once per run through the api class, and nothing for another state", async () => {
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === scoQueryUrl(CA_CITIES)) {
        return json([
          { entity_name: 'Fixture', county: 'North', fiscal_year: '2024', total: '10', lines: '1' },
        ]);
      }
      if (url === scoQueryUrl(CA_COUNTIES)) {
        return json([{ entity_name: 'North', fiscal_year: '2024', total: '20', lines: '1' }]);
      }
      return undefined;
    }, NOW);
    const first = readComptroller(ctx, 'CA');
    expect(readComptroller(ctx, 'CA')).toBe(first);
    const inputs = await first;
    expect(inputs.totals.map((total) => [total.dataset, total.cents, total.checkedAt])).toEqual([
      ['ca-sco-city-expenditures', 1000, CHECKED],
      ['ca-sco-county-expenditures', 2000, CHECKED],
    ]);
    expect(inputs.used).toEqual([
      ['ca-sco-city-expenditures', 'fy2018'],
      ['ca-sco-county-expenditures', 'fy2018'],
    ]);
    expect(inputs.unavailable).toEqual(['ca-sco-special-district-expenditures/fy2018']);
    expect(fetcher.requests.map((request) => request.req.class)).toEqual(['api', 'api', 'api']);
    expect(fetcher.requests.every((request) => request.mode === 'download')).toBe(true);

    expect(await readComptroller(ctx, 'DE')).toEqual({ totals: [], used: [], unavailable: [] });
    expect(fetcher.requests).toHaveLength(3);
  });

  it('never reads an HTML page or a file out of layout', async () => {
    const { ctx } = scriptedRun((url) => {
      if (url === WI_2024.url) {
        return { kind: 'body', contentType: 'text/html', body: '<html>Request Rejected</html>' };
      }
      if (url.endsWith('cmreb2023.xlsx')) {
        return {
          kind: 'body',
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          body: new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]),
        };
      }
      return undefined;
    }, NOW);
    const inputs = await readComptroller(ctx, 'WI');
    expect(inputs.totals).toEqual([]);
    expect(inputs.used).toEqual([]);
    expect(inputs.unavailable).toEqual([
      'wi-dor-municipal-finances/2023',
      'wi-dor-municipal-finances/2024',
    ]);
  });
});
