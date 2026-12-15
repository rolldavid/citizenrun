import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { groupRegister } from '../../pay/group.ts';
import type { RegisterRecord } from '../../pay/register.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { buildUnitIndex, matchUnit, normalizeUnitName } from '../../pay/units.ts';
import type { ParsedListingRow } from '../census-gus.ts';
import { EditionRecordSchema } from '../dataset.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CaGccHeaderError,
  CaGccUnavailableError,
  caGccColumns,
  caGccRecord,
  employerKind,
  exportLinks,
  exportRecords,
  fetchCaGcc,
  makeCaGccRegister,
  parseCents,
} from './ca-gcc.ts';

const NOW = new Date('2026-12-06T07:29:00.000Z');
const PAGE = 'https://example.test/ca/Reports/RawExport.aspx';
const FIXTURE_CSV = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'ca-gcc', 'zz-export.csv'),
  'utf8',
);
const [HEADER_LINE = '', ...FIXTURE_LINES] = FIXTURE_CSV.trimEnd().split('\n');
const NO_MAP: ReadonlySet<string> = new Set();

function header(): readonly string[] {
  return HEADER_LINE.split(',');
}

async function collect(records: AsyncIterable<RegisterRecord>): Promise<RegisterRecord[]> {
  const out: RegisterRecord[] = [];
  for await (const record of records) out.push(record);
  return out;
}

async function fixtureRecords(mapped: ReadonlySet<string> = NO_MAP): Promise<RegisterRecord[]> {
  return collect(
    exportRecords(Readable.from([FIXTURE_CSV]), {
      zipped: false,
      year: 2025,
      sourceUrl: 'https://example.test/ca/2025_city.zip',
      mapped,
    }),
  );
}

/** The fixture zip: the fixture CSV with `padding` more non-elected rows after it. */
function fixtureZip(padding = 0, councilRate = '7200.00'): Buffer {
  const pad = Array.from(
    { length: padding },
    (_, i) =>
      `2025,City,Fixture City,Fixture Analyst ${String(i)},False,50000.00,90000.00,60000.00,60000.00,0.00,0.00,0.00,0.00,Alameda`,
  );
  const lines = FIXTURE_LINES.map((line) =>
    line.replace(
      'Council Member,True,7200.00,7200.00',
      `Council Member,True,${councilRate},${councilRate}`,
    ),
  );
  const csv = [HEADER_LINE, ...lines, ...pad].join('\n') + '\n';
  return storedZip([
    { name: 'readme.txt', data: new TextEncoder().encode('fixture') },
    { name: '2025_City.csv', data: new TextEncoder().encode(csv) },
  ]);
}

/** A California listing row (FIPS 06) for the unit index. */
function listed(
  pid6: string,
  tab: ParsedListingRow['tab'],
  name: string,
  fields: Partial<ParsedListingRow> = {},
): ParsedListingRow {
  return {
    tab,
    pid6,
    unit_name: name,
    unit_type: null,
    title: null,
    city: null,
    state: 'CA',
    zip: null,
    web_address: null,
    political_code_description: null,
    population: null,
    population_source_year: null,
    fips_state: '06',
    fips_county: '001',
    fips_place: null,
    county_area_name: null,
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: null,
    parent_pid6: null,
    parent_unit_name: null,
    ...fields,
  };
}

describe('the export columns', () => {
  it('finds each column by its header name, whatever its spacing or case', () => {
    const columns = caGccColumns(header().map((cell) => cell.toUpperCase()));
    expect(columns).toEqual({
      employerType: 1,
      employerName: 2,
      employerCounty: 13,
      position: 3,
      elected: 4,
      minSalary: 5,
      maxSalary: 6,
      totalWages: 8,
      health: 12,
      retirement: [9, 10, 11],
    });
    expect(
      caGccColumns([
        'Employer Type',
        'Employer Name',
        'Employer County',
        'Position',
        'Min Position Salary',
        'Max Position Salary',
        'Total Wages',
      ]).elected,
    ).toBeNull();
  });

  it('refuses a header without a column it needs', () => {
    expect(() => caGccColumns(header().filter((cell) => cell !== 'TotalWages'))).toThrow(
      CaGccHeaderError,
    );
  });
});

describe('a row of the export', () => {
  it('gives a council member with an equal minimum and maximum salary a yearly rate', async () => {
    const [council] = await fixtureRecords();
    expect(council).toStrictEqual({
      year: 2025,
      unit: { name: 'Fixture City', county: 'Alameda', kind: 'city' },
      position: 'Council Member',
      rate: { kind: 'salary', amount_cents: 720_000, period: 'year' },
      paid_cents: null,
      health_cents: 1_200_050,
      retirement_cents: 50_000,
      source_url: 'https://example.test/ca/2025_city.zip',
    });
  });

  it('gives a position with a salary range, or none, the wages reported paid', async () => {
    const records = await fixtureRecords();
    const mayor = records.find((record) => record.position === 'Mayor');
    const supervisor = records.find((record) => record.position === 'Supervisor, Board of');
    expect(mayor).toMatchObject({ rate: null, paid_cents: 960_000, health_cents: 0 });
    expect(supervisor).toMatchObject({
      unit: { name: 'Alameda', county: 'Alameda', kind: 'county' },
      rate: null,
      paid_cents: 11_500_025,
      retirement_cents: 2_100_000,
    });
  });

  it('skips a position that is neither flagged elected nor in the title map', async () => {
    const positions = (await fixtureRecords()).map((record) => record.position);
    expect(positions).not.toContain('Fixture Analyst II');
    expect(positions).toEqual(['Council Member', 'Mayor', 'Supervisor, Board of', 'Board Member']);
  });

  it('keeps a position the title map names even when it is not flagged elected', async () => {
    const records = await fixtureRecords(new Set(['BOARD MEMBER']));
    expect(records.map((record) => record.unit)).toContainEqual({
      name: 'Fixture Unified School District',
      county: 'Alameda',
      kind: 'school_district',
    });
  });

  it('resolves a special district row to its kind and passes over employers it does not read', async () => {
    const records = await fixtureRecords();
    expect(records.find((record) => record.position === 'Board Member')?.unit).toStrictEqual({
      name: 'Fixture Water District',
      county: 'Alameda',
      kind: 'special_district',
    });
    expect(
      records.some((record) => 'name' in record.unit && record.unit.county === 'Sacramento'),
    ).toBe(false);
    expect(employerKind('Special District')).toBe('special_district');
    expect(employerKind('K-12 Education')).toBe('school_district');
    expect(employerKind('State Department')).toBeNull();
    expect(employerKind('Superior Court')).toBeNull();
  });

  it('reads no amount from a blank, negative or unreadable cell', () => {
    expect(parseCents('1,234.5')).toBe(123_450);
    expect(parseCents('$7200')).toBe(720_000);
    expect(parseCents('')).toBeNull();
    expect(parseCents('-50.00')).toBeNull();
    expect(parseCents('n/a')).toBeNull();
    const columns = caGccColumns(header());
    const zero = [
      '2025',
      'City',
      'Fixture City',
      'Council Member',
      'True',
      '0',
      '0',
      '',
      '',
      '',
      '',
      '',
      '',
      'Alameda',
    ];
    expect(
      caGccRecord(zero, columns, { year: 2025, sourceUrl: PAGE, mapped: NO_MAP }),
    ).toMatchObject({
      rate: null,
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
    });
  });
});

describe('joining a row to its unit', () => {
  it('maps the county the row names to its FIPS_COUNTY and finds the unit there', async () => {
    const index = buildUnitIndex(
      [
        listed('060001', 'General Purpose', 'ALAMEDA COUNTY', { unit_type: '1 - COUNTY' }),
        listed('060002', 'General Purpose', 'SACRAMENTO COUNTY', {
          unit_type: '1 - COUNTY',
          fips_county: '067',
        }),
        listed('060010', 'General Purpose', 'FIXTURE CITY', { unit_type: '2 - MUNICIPAL' }),
        listed('060011', 'Special District', 'FIXTURE WATER DISTRICT'),
      ],
      'CA',
    );
    expect(index.counties.get(normalizeUnitName('Alameda'))).toEqual(['001']);
    const records = await fixtureRecords();
    const keys = records.map((record) =>
      'name' in record.unit ? matchUnit(index, record.unit) : 'unmatched',
    );
    expect(keys).toEqual([
      { key: 'census:060010' },
      { key: 'census:060010' },
      { key: 'census:060001' },
      { key: 'census:060011' },
    ]);
  });
});

describe('reading a stored export', () => {
  it('streams a zip, giving its first record before the file has been read through', async () => {
    const zip = fixtureZip(20_000);
    let pulled = 0;
    const source = Readable.from(
      (function* chunks() {
        for (let at = 0; at < zip.length; at += 1024) {
          const chunk = zip.subarray(at, at + 1024);
          pulled += chunk.length;
          yield chunk;
        }
      })(),
    );
    const records = exportRecords(source, {
      zipped: true,
      year: 2025,
      sourceUrl: PAGE,
      mapped: NO_MAP,
    });
    const first = await records.next();
    expect(first.value).toMatchObject({ position: 'Council Member' });
    expect(pulled).toBeLessThan(zip.length / 4);
    await records.return(undefined);
    expect(source.destroyed).toBe(true);
  });

  /** Stores the fixture zip as the edition of each year, its council rate the year's own. */
  async function storeYears(bucket: DataBucket, years: readonly number[]): Promise<void> {
    for (const year of years.map(String)) {
      const zip = fixtureZip(0, `${year}.00`);
      const file = `${year}_city.zip`;
      const put = await bucket.putBytes(
        bucketKeys.dataset('ca-gcc', year, file),
        zip,
        'application/zip',
      );
      await bucket.putJson(
        bucketKeys.dataset('ca-gcc', year, '_edition.json'),
        {
          dataset: 'ca-gcc',
          edition: year,
          downloaded_on: '2026-12-06',
          source_url: PAGE,
          seeded: true,
          files: [
            {
              name: file,
              url: null,
              sha256: put.sha256,
              bytes: put.bytes,
              etag: null,
              last_modified: null,
            },
          ],
        },
        EditionRecordSchema,
      );
    }
  }

  it('reads every stored year from 2018 to the one before this one from the bucket, by stream', async () => {
    const bucket = createMemoryBucket();
    const getBytes = bucket.getBytes.bind(bucket);
    const read: string[] = [];
    const watched: DataBucket = Object.assign(Object.create(bucket) as DataBucket, {
      getBytes(key: string) {
        read.push(key);
        return getBytes(key);
      },
    });
    // 2017 is before the first year read, and 2026 is not complete on the run's day.
    await storeYears(bucket, [2017, 2018, 2019, 2023, 2024, 2025, 2026]);
    const ctx = fixtureContext({ bucket: watched, fetcher: refusingFetcher(), now: NOW });
    const register = makeCaGccRegister({ titleMap: () => Promise.resolve(null) });
    const records = await collect(register.rows(ctx, 'CA', buildUnitIndex([], 'CA')));
    expect(records.map((record) => record.year)).toEqual(
      [2018, 2019, 2023, 2024, 2025].flatMap((year) => [year, year, year, year]),
    );
    expect(records.every((record) => record.source_url === PAGE)).toBe(true);
    expect(read.filter((key) => key.endsWith('.zip'))).toEqual([]);
  });

  it('gives one office eight years from 2018 to 2025, and its current pay stays 2025', async () => {
    const bucket = createMemoryBucket();
    await storeYears(bucket, [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
    const ctx = fixtureContext({ bucket, fetcher: refusingFetcher(), now: NOW });
    const register = makeCaGccRegister({ titleMap: () => Promise.resolve(null) });
    const records = await collect(register.rows(ctx, 'CA', buildUnitIndex([], 'CA')));
    const council = records
      .filter((record) => record.position === 'Council Member')
      .map((record) => ({ ...record, jurisdiction_key: 'census:990002' }));
    const { rows } = groupRegister(
      council,
      [{ position: 'Council Member', office_type_id: 'city-council', title_contains: null }],
      new Map(),
      { register: 'ca-gcc', checkedAt: NOW.toISOString() },
    );
    const joined = officePay({
      office: {
        source_key: 'zz-fixture-city-council',
        jurisdiction_key: 'census:990002',
        jurisdiction_kind: 'city',
        special_district_function: null,
        unit_name: 'Fixture City',
        population: null,
        office_type_id: 'city-council',
        title: 'Fixture City Council',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: rows, statute: [] },
      now: NOW,
    });
    expect(joined.years.map((year) => [year.year, year.period, year.amount_cents])).toEqual(
      [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025].map((year) => [year, 'year', year * 100]),
    );
    expect(joined.years.every((year) => year.basis === 'register' && year.quote !== '')).toBe(true);
    expect(joined.years[0]?.quote).toContain('2018');
    expect(joined.columns).toMatchObject({
      pay_kind: 'salary',
      pay_amount_cents: 202_500,
      pay_period: 'year',
      pay_annual_cents: 202_500,
    });
  });

  it('fails when no edition is stored, and gives no record outside California', async () => {
    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: refusingFetcher(),
      now: NOW,
    });
    const register = makeCaGccRegister({ titleMap: () => Promise.resolve(null) });
    await expect(collect(register.rows(ctx, 'CA', buildUnitIndex([], 'CA')))).rejects.toThrow(
      CaGccUnavailableError,
    );
    expect(await collect(register.rows(ctx, 'NV', buildUnitIndex([], 'NV')))).toEqual([]);
  });

  it('refuses a stored file whose header lacks a column', async () => {
    const csv = FIXTURE_CSV.replace('MinPositionSalary', 'Something');
    await expect(
      collect(
        exportRecords(
          Readable.from([storedZip([{ name: 'a.csv', data: new TextEncoder().encode(csv) }])]),
          {
            zipped: true,
            year: 2025,
            sourceUrl: PAGE,
            mapped: NO_MAP,
          },
        ),
      ),
    ).rejects.toThrow(CaGccHeaderError);
  });
});

/** A fetcher that answers nothing; reading the stored files makes no request. */
function refusingFetcher(): Fetcher {
  const refuse = (): Promise<FetchResult> => Promise.reject(new Error('no request expected'));
  return {
    fetch: refuse,
    download: refuse,
    stream: () => Promise.reject(new Error('no request expected')),
  };
}

const PAGE_HTML = `<html><body>
<a href="/RawExport/2026_City.zip">2026 Cities</a>
<a href="/RawExport/2025_City.zip">2025 Cities</a>
<a href="/RawExport/2025_County.zip">2025 Counties</a>
<a href="/RawExport/2025_SpecialDistrict.zip">2025 Special Districts</a>
<a href="/RawExport/2025_StateDepartment.zip">2025 State Departments</a>
<a href="/RawExport/2024_City.zip">2024 Cities</a>
<a href="/RawExport/2023_City.zip">2023 Cities</a>
<a href="javascript:void(0)">Help</a>
</body></html>`;

/** A fetcher whose page answer is `page` and whose downloads store the fixture zip. */
function exportFetcher(
  bucket: DataBucket,
  page: FetchResult | 'html',
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      if (page !== 'html') return page;
      const bytes = new TextEncoder().encode(PAGE_HTML);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'html');
      await bucket.putBytes(cacheKey, bytes, 'text/html');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        etag: null,
        lastModified: null,
        sha256,
        bytes: bytes.length,
        cacheKey,
      };
    },
    async download(req, key) {
      requests.push(req);
      const put = await bucket.putBytes(key, fixtureZip(), 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/x-zip-compressed',
        etag: '"fixture"',
        lastModified: null,
        sha256: put.sha256,
        bytes: put.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('no stream expected')),
  };
}

describe('fetching the export', () => {
  it('lists the files of the employer types it reads, by year', () => {
    expect(exportLinks(PAGE_HTML, PAGE).map((link) => [link.file, link.kind])).toEqual([
      ['2023_city.zip', 'city'],
      ['2024_city.zip', 'city'],
      ['2025_city.zip', 'city'],
      ['2025_county.zip', 'county'],
      ['2025_specialdistrict.zip', 'special_district'],
      ['2026_city.zip', 'city'],
    ]);
  });

  it('downloads every complete year from 2018 to the newest into their editions', async () => {
    const bucket = createMemoryBucket();
    const fetcher = exportFetcher(bucket, 'html');
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const edition = await fetchCaGcc(ctx, PAGE);
    expect(edition).toStrictEqual({
      edition: '2025',
      downloaded_on: '2026-12-06',
      source_url: PAGE,
    });
    expect(fetcher.requests.map((req) => [req.url, req.class])).toEqual([
      [PAGE, 'dataset'],
      ['https://example.test/RawExport/2025_City.zip', 'dataset'],
      ['https://example.test/RawExport/2025_County.zip', 'dataset'],
      ['https://example.test/RawExport/2025_SpecialDistrict.zip', 'dataset'],
      ['https://example.test/RawExport/2024_City.zip', 'dataset'],
      ['https://example.test/RawExport/2023_City.zip', 'dataset'],
    ]);
    const stored = bucket.keys().filter((key) => key.startsWith('datasets/ca-gcc/'));
    expect(stored).toEqual([
      'datasets/ca-gcc/2023/2023_city.zip',
      'datasets/ca-gcc/2023/_edition.json',
      'datasets/ca-gcc/2024/2024_city.zip',
      'datasets/ca-gcc/2024/_edition.json',
      'datasets/ca-gcc/2025/2025_city.zip',
      'datasets/ca-gcc/2025/2025_county.zip',
      'datasets/ca-gcc/2025/2025_specialdistrict.zip',
      'datasets/ca-gcc/2025/_edition.json',
    ]);
  });

  it('stores nothing when the page answers a challenge', async () => {
    const bucket = createMemoryBucket();
    const fetcher = exportFetcher(bucket, { kind: 'challenge', status: 403 });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    expect(await fetchCaGcc(ctx, PAGE)).toBeNull();
    expect(fetcher.requests).toHaveLength(1);
    expect(bucket.keys().filter((key) => key.startsWith('datasets/'))).toEqual([]);
  });
});
