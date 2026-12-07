// Payroll discovery (PIPE-pay): the rules a catalog result must pass to become a candidate, on
// fixture catalog results and fixture jurisdictions. Every name, domain and title is a fixture's.
import { Readable } from 'node:stream';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { CatalogError } from '../sources/pay/socrata-catalog.ts';
import type { CatalogColumn, CatalogResult } from '../sources/pay/socrata-catalog.ts';
import {
  DISCOVERY_QUERIES,
  MAX_PAGES_PER_QUERY,
  amountColumn,
  attributionFits,
  buildUnitIndex,
  coreName,
  discover,
  discoveryUnits,
  distinctTitlesUrl,
  electedTitles,
  govLabel,
  licenceVerdict,
  readDistinctTitles,
  screen,
  titleColumn,
} from './discover.ts';
import type { DiscoveryDeps, DiscoveryUnit } from './discover.ts';

function jurisdiction(over: Partial<BJurisdiction>): BJurisdiction {
  return {
    source_key: 'census:900001',
    kind: 'city',
    name: 'Fixtureton city',
    state: 'WA',
    census_id: '900001',
    parent_key: null,
    population: 1000,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
    ...over,
  };
}

const JURISDICTIONS: readonly BJurisdiction[] = [
  jurisdiction({ source_key: 'state:WA', kind: 'state', name: 'Washington', census_id: null }),
  jurisdiction({
    source_key: 'census:900001',
    name: 'Fixtureton city',
    website: 'https://www.fixtureton.org/',
  }),
  jurisdiction({
    source_key: 'census:900002',
    kind: 'county',
    name: 'Sample County',
    website: 'https://www.samplecountywa.gov/',
  }),
  jurisdiction({ source_key: 'census:900003', name: 'Testburg city', website: null }),
];

const UNITS: readonly DiscoveryUnit[] = discoveryUnits(JURISDICTIONS);

function columns(...pairs: readonly [string, string, string?][]): CatalogColumn[] {
  return pairs.map(([name, field, datatype]) => ({ name, field, datatype: datatype ?? 'Text' }));
}

const PAYROLL_COLUMNS = columns(
  ['Job Title', 'job_title'],
  ['Annual Salary', 'annual_salary', 'Number'],
  ['Last Name', 'last_name'],
);

function result(over: Partial<CatalogResult>): CatalogResult {
  return {
    domain: 'data.testburgwa.gov',
    datasetId: 'abcd-0001',
    name: 'Fixture payroll',
    attribution: null,
    licence: null,
    columns: PAYROLL_COLUMNS,
    updatedAt: null,
    ...over,
  };
}

/** Discovery's dependencies over a fixed catalog and fixed distinct titles per dataset. */
function deps(
  catalog: readonly CatalogResult[],
  titles: Readonly<Record<string, readonly string[] | null>>,
): DiscoveryDeps & { searches: string[]; titleUrls: string[] } {
  const searches: string[] = [];
  const titleUrls: string[] = [];
  return {
    searches,
    titleUrls,
    search: (q, offset) => {
      searches.push(`${q}@${String(offset)}`);
      return Promise.resolve(offset === 0 ? catalog : []);
    },
    units: () => Promise.resolve(UNITS),
    readTitles: (url) => {
      titleUrls.push(url);
      const id = /\/resource\/([a-z0-9-]+)\.json/.exec(url)?.[1] ?? '';
      return Promise.resolve(titles[id] ?? null);
    },
  };
}

describe('payroll discovery', () => {
  it('keeps a .gov portal dataset with a title column, an annual salary column and an elected title', async () => {
    const d = deps([result({})], {
      'abcd-0001': ['Mayor', 'Police Officer', 'Council Member, Position 3'],
    });
    const report = await discover(d);
    expect(report.refused).toEqual([]);
    expect(report.kept).toHaveLength(1);
    expect(report.kept[0]).toMatchObject({
      domain: 'data.testburgwa.gov',
      datasetId: 'abcd-0001',
      unit: { key: 'census:900003', kind: 'city' },
      unitBy: 'gov_domain_name',
      titleColumn: { field: 'job_title' },
      amountColumn: { field: 'annual_salary' },
      rateKind: 'rate',
      electedTitles: [
        { title: 'Mayor', officeTypeId: 'mayor' },
        { title: 'Council Member, Position 3', officeTypeId: 'city-council' },
      ],
    });
    expect(report).toMatchObject({ units: 3, unitsWithWebsite: 2, seen: 1 });
  });

  it("keeps a dataset on the registrable domain of a unit's validated website", async () => {
    const d = deps([result({ domain: 'data.fixtureton.org', datasetId: 'abcd-0002' })], {
      'abcd-0002': ['MAYOR'],
    });
    const report = await discover(d);
    expect(report.kept[0]).toMatchObject({ unit: { key: 'census:900001' }, unitBy: 'website' });
  });

  it('refuses a share-alike dataset', async () => {
    const shareAlike = result({ licence: 'Open Data Commons Open Database License' });
    const report = await discover(deps([shareAlike], { 'abcd-0001': ['Mayor'] }));
    expect(report.kept).toEqual([]);
    expect(report.refused).toMatchObject([{ rule: 'licence' }]);
    expect(licenceVerdict('Creative Commons Attribution-ShareAlike 4.0')).toBe('share_alike');
    expect(licenceVerdict('CC BY-NC 4.0')).toBe('non_commercial');
  });

  it("refuses a dataset on a domain matching no unit's website and not .gov", async () => {
    const elsewhere = result({ domain: 'data.fixturenews.com', datasetId: 'abcd-0003' });
    const report = await discover(deps([elsewhere], { 'abcd-0003': ['Mayor'] }));
    expect(report.refused).toMatchObject([{ rule: 'domain', datasetId: 'abcd-0003' }]);
    // A .gov domain that names no unit is refused too.
    const index = buildUnitIndex(UNITS);
    expect(screen(result({ domain: 'data.nowhere.gov' }), index)).toMatchObject({
      kind: 'refused',
      rule: 'domain',
    });
  });

  it('refuses a dataset with no rate or amount column', async () => {
    const hourly = result({
      columns: columns(['Job Title', 'job_title'], ['Hourly Rate', 'hourly_rate', 'Number']),
    });
    const report = await discover(deps([hourly], { 'abcd-0001': ['Mayor'] }));
    expect(report.refused).toMatchObject([
      { rule: 'columns', detail: 'no annual rate or amount column' },
    ]);
    const noTitle = result({ columns: columns(['Annual Salary', 'annual_salary', 'Number']) });
    expect(screen(noTitle, buildUnitIndex(UNITS))).toMatchObject({
      rule: 'columns',
      detail: 'no job title column',
    });
  });

  it('refuses an attribution that names another publisher, and keeps one that names a department', () => {
    const index = buildUnitIndex(UNITS);
    expect(screen(result({ attribution: 'The Fixture Daily News' }), index)).toMatchObject({
      rule: 'attribution',
    });
    const unit = UNITS.find((u) => u.key === 'census:900003');
    if (unit === undefined) throw new Error('fixture unit');
    expect(attributionFits('City of Testburg', unit)).toBe(true);
    expect(attributionFits('Department of Human Resources', unit)).toBe(true);
    expect(attributionFits('Fixture State University', unit)).toBe(false);
  });

  it('refuses a dataset with no elected title, and one whose titles could not be read', async () => {
    const two = [result({}), result({ datasetId: 'abcd-0004' })];
    const report = await discover(
      deps(two, { 'abcd-0001': ['Police Officer', "Mayor's Aide"], 'abcd-0004': null }),
    );
    expect(report.refused.map((r) => r.rule)).toEqual(['titles', 'titles_unread']);
  });

  it('the distinct-title request selects and groups only the title column', async () => {
    const d = deps([result({})], { 'abcd-0001': ['Mayor'] });
    await discover(d);
    expect(d.titleUrls).toEqual([
      'https://data.testburgwa.gov/resource/abcd-0001.json?$select=job_title&$group=job_title&$limit=5000',
    ]);
    const url = new URL(d.titleUrls[0] ?? '');
    expect(url.searchParams.get('$select')).toBe('job_title');
    expect(url.searchParams.get('$group')).toBe('job_title');
    expect([...url.searchParams.keys()].sort()).toEqual(['$group', '$limit', '$select']);
    expect(distinctTitlesUrl('data.fixture.gov', 'abcd-1234', 'job title')).toContain(
      '$select=job%20title&$group=job%20title',
    );
  });

  it('reads each query until a short page, counts a dataset once, and records a failed search', async () => {
    const page = Array.from({ length: 100 }, (_, i) =>
      result({ datasetId: `abcd-${String(i).padStart(4, '0')}`, licence: 'Proprietary' }),
    );
    const searches: string[] = [];
    const d: DiscoveryDeps = {
      search: (q, offset) => {
        searches.push(`${q}@${String(offset)}`);
        if (q === 'salaries') return Promise.reject(new CatalogError('daily_cap'));
        return Promise.resolve(offset === 0 ? page : []);
      },
      units: () => Promise.resolve(UNITS),
      readTitles: () => Promise.resolve([]),
    };
    const report = await discover(d);
    expect(report.seen).toBe(100);
    expect(report.failedSearches).toEqual([{ q: 'salaries', reason: 'daily_cap' }]);
    expect(searches).toEqual([
      'payroll@0',
      'payroll@100',
      'salaries@0',
      'employee compensation@0',
      'employee compensation@100',
      'employee earnings@0',
      'employee earnings@100',
    ]);
    expect(DISCOVERY_QUERIES).toEqual([
      'payroll',
      'salaries',
      'employee compensation',
      'employee earnings',
    ]);
    expect(MAX_PAGES_PER_QUERY).toBeGreaterThan(1);
  });
});

describe('the column and title rules', () => {
  it('takes a job title column and never a name column', () => {
    expect(
      titleColumn(columns(['Last Name', 'last_name'], ['Position Title', 'position_title']))?.field,
    ).toBe('position_title');
    expect(
      titleColumn(columns(['Employee Name', 'employee_name'], ['Department', 'department'])),
    ).toBeNull();
  });

  it('takes an annual rate before an amount paid, and never a range end, an hourly or a quarterly amount', () => {
    const rate = amountColumn(
      columns(
        ['Total Gross Pay', 'gross_pay', 'Number'],
        ['Annual Salary', 'annual_salary', 'Number'],
      ),
    );
    expect(rate).toMatchObject({ column: { field: 'annual_salary' }, rateKind: 'rate' });
    const paid = amountColumn(columns(['Total Pay', 'total_pay', 'Number']));
    expect(paid).toMatchObject({ column: { field: 'total_pay' }, rateKind: 'paid' });
    expect(
      amountColumn(
        columns(
          ['Minimum Salary', 'minimum_salary', 'Number'],
          ['salary_max', 'salary_max', 'Number'],
          ['Hourly Rate', 'hourly_rate', 'Number'],
          ['Quarterly Base Pay', 'quarterly_base_pay', 'Number'],
        ),
      ),
    ).toBeNull();
  });

  it('maps elected titles by unit kind, without seat suffixes, and leaves appointed posts out', () => {
    expect(electedTitles(['COUNCIL MEMBER - DISTRICT 4', 'City Clerk', 'Mayor'], 'city')).toEqual([
      { title: 'COUNCIL MEMBER - DISTRICT 4', officeTypeId: 'city-council' },
      { title: 'Mayor', officeTypeId: 'mayor' },
    ]);
    expect(
      electedTitles(
        ['Sheriff', "State's Attorney", 'Deputy Sheriff', 'County Administrator'],
        'county',
      ),
    ).toEqual([
      { title: 'Sheriff', officeTypeId: 'sheriff' },
      { title: "State's Attorney", officeTypeId: 'district-attorney' },
    ]);
  });

  it('reads a unit name and a .gov label as discovery compares them', () => {
    expect(coreName('City of Prosser')).toBe('prosser');
    expect(coreName('Prosser city')).toBe('prosser');
    expect(govLabel('data.cincinnati-oh.gov')).toBe('cincinnatioh');
    expect(govLabel('data.fixture.org')).toBeNull();
    const austin: DiscoveryUnit = {
      key: 'census:900009',
      kind: 'city',
      name: 'Austin city',
      state: 'TX',
      website: null,
    };
    expect(buildUnitIndex([austin]).byGovLabel.get('austintexas')).toEqual([austin]);
  });
});

describe('the distinct-title read', () => {
  it('reads the title field of each row through the fetcher as an api request', async () => {
    const requests: FetchRequest[] = [];
    const fail = (): never => {
      throw new Error('only stream is used');
    };
    const body = JSON.stringify([
      { job_title: 'Mayor' },
      { job_title: '  ' },
      { other: 'x' },
      { job_title: 'Clerk' },
    ]);
    const fetcher: Fetcher = {
      fetch: fail,
      download: fail,
      async stream(req, consume) {
        requests.push(req);
        await consume(Readable.from([Buffer.from(body)]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: null,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: body.length,
          aborted: false,
        };
      },
    };
    const url = distinctTitlesUrl('data.fixture.gov', 'abcd-1234', 'job_title');
    expect(await readDistinctTitles({ fetcher }, url, 'job_title')).toEqual(['Mayor', 'Clerk']);
    expect(requests[0]).toMatchObject({ url, class: 'api' });
  });
});
