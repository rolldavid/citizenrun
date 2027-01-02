// The Socrata payroll reader (PIPE-pay): its one SoQL request per dataset, the records of an answer,
// and its run in the pay stage. Two answers are saved from the real datasets (they hold no name
// column); the files named `fixture-*` are fixture text.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { zzStage1 } from '../../__fixtures__/s04/zz-units.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import { runStage } from '../../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../../lib/runner.ts';
import { loadSocrataPayroll } from '../../pay/data-files.ts';
import type { SocrataPayrollDataset } from '../../pay/data-files.ts';
import { groupRegister } from '../../pay/group.ts';
import { PAY_FILES, PayRegisterRowSchema } from '../../pay/schema.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { makeS03Pay } from '../../stages/s03-pay.ts';
import { repoRoot } from '../../stages/shared/repo.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { writeDatasetRows } from '../dataset.ts';
import {
  ANSWER_FILE,
  PAYROLL_LIMIT,
  SOURCE_IDS,
  SocrataPayrollError,
  amountCents,
  datasetRecords,
  datasetRegister,
  makeSocrataPayrollRegister,
  parsePayrollAnswer,
  payrollUrl,
  selectedColumns,
  soqlText,
  titleMapOf,
} from './socrata-payroll.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'socrata-payroll');
const answer = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');
const NOW = new Date('2026-12-06T07:29:00.000Z');

/** A fixture dataset of the fixture city `census:990002` (state ZZ). */
const FIXTURE_DATASET: SocrataPayrollDataset = {
  id: 'socrata-pay-dataexampletest-zzzz-0001',
  domain: 'data.example.test',
  dataset_id: 'zzzz-0001',
  jurisdiction_key: 'census:990002',
  title_column: 'job_title',
  amount_column: 'annual_rate',
  rate_kind: 'rate',
  period: 'year',
  year_column: 'year',
  year_values: [2026],
  positions: [
    { position: 'Council Member', office_type_id: 'city-council', title_contains: null },
    { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
    { position: "Clerk's Office Head", office_type_id: 'city-officer', title_contains: 'clerk' },
  ],
};

async function realDataset(id: string): Promise<SocrataPayrollDataset> {
  const found = (await loadSocrataPayroll()).datasets.find((dataset) => dataset.id === id);
  if (found === undefined) throw new Error(`no dataset ${id}`);
  return found;
}

/** A fetcher whose `download` answers with the next body (or result), recording each request. */
function downloadFetcher(
  bucket: DataBucket,
  answers: (FetchResult | { body: string; etag: string })[],
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const fail = (): never => {
    throw new Error('only download is used');
  };
  return {
    requests,
    fetch: fail,
    stream: fail,
    async download(req, key) {
      requests.push(req);
      const next = answers.shift() ?? { kind: 'error', status: null, reason: 'network' };
      if ('kind' in next) return next;
      const bytes = new TextEncoder().encode(next.body);
      await bucket.putBytes(key, bytes, 'application/json');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json;charset=utf-8',
        etag: next.etag,
        lastModified: null,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.byteLength,
        cacheKey: key,
      };
    },
  };
}

function context(bucket: DataBucket, fetcher: Fetcher): RunContext {
  return fixtureContext({ bucket, fetcher, now: NOW });
}

/** The ZZ unit index, with the fixture city `census:990002`. */
function zzUnits() {
  return buildUnitIndex(zzStage1().listing, 'ZZ');
}

describe('the payroll request', () => {
  it('lists every dataset of data/pay/socrata-payroll.yaml as a source id', async () => {
    const file = await loadSocrataPayroll();
    expect([...SOURCE_IDS].sort()).toEqual(file.datasets.map((dataset) => dataset.id).sort());
  });

  it('selects exactly the configured columns and filters to the mapped titles and the year', () => {
    const url = new URL(payrollUrl(FIXTURE_DATASET));
    expect(`${url.origin}${url.pathname}`).toBe(
      'https://data.example.test/resource/zzzz-0001.json',
    );
    expect([...url.searchParams.keys()]).toEqual(['$select', '$where', '$limit']);
    expect(url.searchParams.get('$select')).toBe('job_title,annual_rate,year');
    expect(url.searchParams.get('$where')).toBe(
      "job_title in('Clerk''s Office Head', 'Council Member', 'Mayor') and year::text = '2026'",
    );
    expect(url.searchParams.get('$limit')).toBe(String(PAYROLL_LIMIT));
  });

  it('escapes a quote in a real mapped title', async () => {
    const dataset = await realDataset('socrata-pay-datamacoupincountyilgov-mvgg-3mfu');
    const where = new URL(payrollUrl(dataset)).searchParams.get('$where') ?? '';
    expect(where).toContain("'State''s Attorney'");
    expect(where.endsWith("and year::text = '2026'")).toBe(true);
    expect(new URL(payrollUrl(dataset)).searchParams.get('$select')).toBe(
      'position_title,salary,year',
    );
  });

  it('asks for no year without a year column', () => {
    const dataset = { ...FIXTURE_DATASET, year_column: null, year_values: null };
    const url = new URL(payrollUrl(dataset));
    expect(url.searchParams.get('$select')).toBe('job_title,annual_rate');
    expect(url.searchParams.get('$where')).toBe(
      "job_title in('Clerk''s Office Head', 'Council Member', 'Mayor')",
    );
  });

  it('refuses a column name that is not a plain field name', () => {
    expect(() => selectedColumns({ ...FIXTURE_DATASET, title_column: 'job_title,name' })).toThrow(
      SocrataPayrollError,
    );
    expect(() => payrollUrl({ ...FIXTURE_DATASET, year_values: null })).toThrow(
      SocrataPayrollError,
    );
  });

  it('writes a text literal with its quotes doubled', () => {
    expect(soqlText("O'Brien's")).toBe("'O''Brien''s'");
  });

  it('uses date_extract_y when year_column_kind is date', () => {
    const dated: SocrataPayrollDataset = {
      ...FIXTURE_DATASET,
      year_column: 'asofdate',
      year_column_kind: 'date',
      year_values: [2025, 2026],
    };
    const url = new URL(payrollUrl(dated, 2025));
    expect(url.searchParams.get('$select')).toBe('job_title,annual_rate,asofdate');
    expect(url.searchParams.get('$where')).toBe(
      "job_title in('Clerk''s Office Head', 'Council Member', 'Mayor') and date_extract_y(asofdate) = 2025",
    );
  });
});

describe('the records of an answer', () => {
  it('gives the Cambridge council rate from the saved answer', async () => {
    const dataset = await realDataset('socrata-pay-datacambridgemagov-ixg8-tyau');
    const records = parsePayrollAnswer(
      dataset,
      JSON.parse(answer('cambridge-ixg8-tyau-2027.json')),
      2027,
    );
    expect(records).toHaveLength(8);
    for (const record of records) {
      expect(record).toEqual({
        year: 2027,
        unit: { pid6: '166448' },
        position: 'City Councillor',
        rate: { kind: 'salary', amount_cents: 10_273_700, period: 'year' },
        paid_cents: null,
        health_cents: null,
        retirement_cents: null,
        source_url: 'https://data.cambridgema.gov/resource/ixg8-tyau.json',
      });
    }
  });

  it('reads a zero amount as no stated pay', async () => {
    const dataset = await realDataset('socrata-pay-datamacoupincountyilgov-mvgg-3mfu');
    const records = parsePayrollAnswer(
      dataset,
      JSON.parse(answer('macoupin-mvgg-3mfu-2026.json')),
      2026,
    );
    expect(records.map((record) => record.position)).toEqual([
      'Circuit Clerk',
      'Coroner',
      'County Clerk',
      'Sheriff',
      "State's Attorney",
    ]);
    expect(records.every((record) => record.rate === null && record.paid_cents === null)).toBe(
      true,
    );
    expect(records.every((record) => record.annual_observed === true)).toBe(true);
    const missing = parsePayrollAnswer(
      dataset,
      [{ position_title: 'Sheriff', year: '2026' }],
      2026,
    );
    expect(missing[0]?.annual_observed).toBeUndefined();
  });

  it('keeps only mapped titles, matched after normalising', () => {
    const records = parsePayrollAnswer(
      FIXTURE_DATASET,
      JSON.parse(answer('zz-council.json')),
      2026,
    );
    expect(records.map((record) => [record.position, record.rate?.amount_cents])).toEqual([
      ['Council Member', 2_400_000],
      ['COUNCIL MEMBER ', 2_400_000],
      ['Mayor', 3_600_050],
    ]);
  });

  it('gives amounts paid as paid, never as a rate', () => {
    const records = parsePayrollAnswer(
      { ...FIXTURE_DATASET, rate_kind: 'paid' },
      JSON.parse(answer('zz-council.json')),
      2026,
    );
    expect(records[0]).toMatchObject({ rate: null, paid_cents: 2_400_000 });
    const monthly = parsePayrollAnswer(
      { ...FIXTURE_DATASET, rate_kind: 'paid', period: 'month' },
      JSON.parse(answer('zz-council.json')),
      2026,
    );
    expect(monthly[0]).toMatchObject({ rate: null, paid_cents: null });
  });

  it('refuses an answer that holds an unexpected column, before any record is built', () => {
    const run = () =>
      parsePayrollAnswer(FIXTURE_DATASET, JSON.parse(answer('zz-unexpected-column.json')), 2026);
    expect(run).toThrow(SocrataPayrollError);
    expect(run).toThrow(/unexpected_column/);
  });

  it('refuses a row of another year and an answer that is not a list of rows', () => {
    const other = [{ job_title: 'Mayor', annual_rate: '1', year: '2025' }];
    expect(() => parsePayrollAnswer(FIXTURE_DATASET, other, 2026)).toThrow(/unexpected_year/);
    expect(() => parsePayrollAnswer(FIXTURE_DATASET, { rows: [] }, 2026)).toThrow(/not_an_array/);
    expect(() => parsePayrollAnswer(FIXTURE_DATASET, [['Mayor']], 2026)).toThrow(/not_an_object/);
  });

  it('matches ISO calendar dates by year prefix when year_column_kind is date', () => {
    const dated: SocrataPayrollDataset = {
      ...FIXTURE_DATASET,
      rate_kind: 'paid',
      year_column: 'asofdate',
      year_column_kind: 'date',
    };
    const rows = [
      { job_title: 'Mayor', annual_rate: '142059.65', asofdate: '2025-12-31T00:00:00.000' },
      { job_title: 'Council Member', annual_rate: '24904.93', asofdate: '2025-12-31T00:00:00.000' },
    ];
    const records = parsePayrollAnswer(dated, rows, 2025);
    expect(records.map((r) => [r.position, r.paid_cents])).toEqual([
      ['Mayor', 14_205_965],
      ['Council Member', 2_490_493],
    ]);
    expect(() =>
      parsePayrollAnswer(
        dated,
        [{ job_title: 'Mayor', annual_rate: '142059.65', asofdate: '2024-12-31T00:00:00.000' }],
        2025,
      ),
    ).toThrow(/unexpected_year/);
    expect(() =>
      parsePayrollAnswer(
        dated,
        [{ job_title: 'Mayor', annual_rate: '142059.65', asofdate: 'not-a-date' }],
        2025,
      ),
    ).toThrow(/unexpected_year/);
  });

  it('reads amounts as SODA writes them', () => {
    expect(amountCents('102737.0')).toBe(10_273_700);
    expect(amountCents(1500.25)).toBe(150_025);
    expect(amountCents('-5')).toBeNull();
    expect(amountCents('n/a')).toBeNull();
    expect(amountCents(undefined)).toBeNull();
  });
});

describe('fetching and reading a dataset', () => {
  it('stores the answer as the dataset edition and requests it again with its validator', async () => {
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, [
      { body: answer('zz-council.json'), etag: '"e1"' },
      { kind: 'not_modified', finalUrl: payrollUrl(FIXTURE_DATASET) },
    ]);
    const register = datasetRegister(FIXTURE_DATASET);
    const ctx = context(bucket, fetcher);
    const edition = await register.fetch(ctx);
    expect(edition).toEqual({
      edition: '2026',
      downloaded_on: '2026-12-06',
      source_url: 'https://data.example.test/resource/zzzz-0001.json',
    });
    expect(fetcher.requests[0]).toMatchObject({ url: payrollUrl(FIXTURE_DATASET), class: 'api' });
    expect(
      await bucket.getBytes(bucketKeys.dataset(FIXTURE_DATASET.id, '2026', ANSWER_FILE)),
    ).not.toBeNull();

    const again = context(bucket, fetcher);
    expect(await register.fetch(again)).not.toBeNull();
    expect(fetcher.requests[1]?.conditional).toEqual({ etag: '"e1"', lastModified: null });

    const records = [];
    for await (const record of register.rows(again, 'ZZ', zzUnits())) records.push(record);
    expect(records).toHaveLength(3);
  });

  it('keeps the stored answer when a later request fails', async () => {
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, [
      { body: answer('zz-council.json'), etag: '"e1"' },
      { kind: 'challenge', status: 403 },
    ]);
    const register = datasetRegister(FIXTURE_DATASET);
    expect(await register.fetch(context(bucket, fetcher))).not.toBeNull();
    const ctx = context(bucket, fetcher);
    expect(await register.fetch(ctx)).toBeNull();
    expect(await datasetRecords(ctx, FIXTURE_DATASET, zzUnits())).toHaveLength(3);
  });

  it('reads nothing for a state that does not hold the dataset unit, or with no stored answer', async () => {
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, [{ body: answer('zz-council.json'), etag: '"e1"' }]);
    const ctx = context(bucket, fetcher);
    expect(await datasetRecords(ctx, FIXTURE_DATASET, zzUnits())).toEqual([]);
    await datasetRegister(FIXTURE_DATASET).fetch(ctx);
    expect(await datasetRecords(ctx, FIXTURE_DATASET, buildUnitIndex([], 'WA'))).toEqual([]);
  });

  it('serves every dataset of the file through the one register', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'socrata-payroll-'));
    try {
      await mkdir(join(dir, 'pay'), { recursive: true });
      await copyFile(join(repoRoot(), 'data', 'office-types.yaml'), join(dir, 'office-types.yaml'));
      await writeFile(
        join(dir, 'pay', 'socrata-payroll.yaml'),
        stringify({ datasets: [FIXTURE_DATASET] }),
      );
      const bucket = createMemoryBucket();
      const fetcher = downloadFetcher(bucket, [{ body: answer('zz-council.json'), etag: '"e1"' }]);
      const register = makeSocrataPayrollRegister(dir);
      const ctx = context(bucket, fetcher);
      expect(await register.fetch(ctx)).toMatchObject({ edition: '2026' });
      const records = [];
      for await (const record of register.rows(ctx, 'ZZ', zzUnits())) records.push(record);
      expect(records).toHaveLength(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  /** A fixture answer of one council member's rate in `year`. */
  function yearAnswer(year: number, rate: string): { body: string; etag: string } {
    return {
      body: JSON.stringify([
        { job_title: 'Council Member', annual_rate: rate, year: String(year) },
      ]),
      etag: `"y${String(year)}"`,
    };
  }

  it('requests each listed year as its own edition and reads every stored year', async () => {
    const dataset = { ...FIXTURE_DATASET, year_values: [2018, 2019, 2020] };
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, [
      yearAnswer(2018, '10000'),
      yearAnswer(2019, '11000'),
      yearAnswer(2020, '12000'),
    ]);
    const ctx = context(bucket, fetcher);
    expect(await datasetRegister(dataset).fetch(ctx)).toMatchObject({ edition: '2020' });
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      payrollUrl(dataset, 2018),
      payrollUrl(dataset, 2019),
      payrollUrl(dataset, 2020),
    ]);
    expect(new URL(payrollUrl(dataset, 2018)).searchParams.get('$where')).toContain(
      "year::text = '2018'",
    );
    expect(payrollUrl(dataset)).toBe(payrollUrl(dataset, 2020));
    const records = await datasetRecords(ctx, dataset, zzUnits());
    expect(records.map((record) => [record.year, record.rate?.amount_cents])).toEqual([
      [2018, 1_000_000],
      [2019, 1_100_000],
      [2020, 1_200_000],
    ]);
  });

  it('writes no row for a year the list skips, even with an answer of that year stored', async () => {
    const all = { ...FIXTURE_DATASET, year_values: [2018, 2019, 2020] };
    const bucket = createMemoryBucket();
    // An earlier list read 2019: its answer stays in the bucket.
    await datasetRegister(all).fetch(
      context(
        bucket,
        downloadFetcher(bucket, [
          yearAnswer(2018, '10000'),
          yearAnswer(2019, '11000'),
          yearAnswer(2020, '12000'),
        ]),
      ),
    );
    expect(await bucket.getBytes(bucketKeys.dataset(all.id, '2019', ANSWER_FILE))).not.toBeNull();

    const skipping = { ...FIXTURE_DATASET, year_values: [2018, 2020] };
    const fetcher = downloadFetcher(bucket, [
      { kind: 'not_modified', finalUrl: payrollUrl(skipping, 2018) },
      { kind: 'not_modified', finalUrl: payrollUrl(skipping, 2020) },
    ]);
    const ctx = context(bucket, fetcher);
    expect(await datasetRegister(skipping).fetch(ctx)).toMatchObject({ edition: '2020' });
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      payrollUrl(skipping, 2018),
      payrollUrl(skipping, 2020),
    ]);
    const records = await datasetRecords(ctx, skipping, zzUnits());
    expect(records.map((record) => record.year)).toEqual([2018, 2020]);
    expect(() => payrollUrl(skipping, 2019)).toThrow(/year_not_listed/);
  });

  it('gives the newest year stored when the newest request fails', async () => {
    const dataset = { ...FIXTURE_DATASET, year_values: [2018, 2019] };
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, [
      yearAnswer(2018, '10000'),
      { kind: 'challenge', status: 403 },
    ]);
    const ctx = context(bucket, fetcher);
    expect(await datasetRegister(dataset).fetch(ctx)).toMatchObject({ edition: '2018' });
    const records = await datasetRecords(ctx, dataset, zzUnits());
    expect(records.map((record) => record.year)).toEqual([2018]);
  });
});

describe('a dataset in the pay stage', () => {
  let temp: string | null = null;
  afterEach(async () => {
    if (temp !== null) await rm(temp, { recursive: true, force: true });
    temp = null;
  });

  /** A data folder with the office types and the dataset's positions as its title map. */
  async function dataFolder(dataset: SocrataPayrollDataset): Promise<string> {
    temp = await mkdtemp(join(tmpdir(), 'socrata-pay-stage-'));
    await mkdir(join(temp, 'pay', 'title-maps'), { recursive: true });
    await copyFile(join(repoRoot(), 'data', 'office-types.yaml'), join(temp, 'office-types.yaml'));
    await writeFile(
      join(temp, 'pay', 'title-maps', `${dataset.id}.yaml`),
      stringify({ register: dataset.id, rows: titleMapOf(dataset) }),
    );
    return temp;
  }

  /** Stage 1's listing edition for ZZ and the parsed listing it names. */
  async function seedListing(ctx: RunContext): Promise<void> {
    const base: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      run: (): Promise<StageResult> =>
        Promise.resolve({
          files: [],
          checks: [],
          datasets: {
            'census-gus': {
              edition: '2026',
              downloaded_on: '2026-11-01',
              source_url: 'https://example.test/zz/listing.zip',
            },
          },
        }),
    };
    expect((await runStage(base, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    await writeDatasetRows(
      ctx,
      { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
      zzStage1().listing,
    );
  }

  async function runPay(body: string) {
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, [{ body, etag: '"e1"' }]);
    const ctx = context(bucket, fetcher);
    await seedListing(ctx);
    const dir = await dataFolder(FIXTURE_DATASET);
    const stage = makeS03Pay({
      registers: [
        { register: datasetRegister(FIXTURE_DATASET, ['ZZ']), sourceIds: [FIXTURE_DATASET.id] },
      ],
      statutesDir: join(dir, 'pay', 'statutes'),
      dataDir: dir,
      sources: () =>
        Promise.resolve([
          { id: FIXTURE_DATASET.id, forbidden: false, adapter: undefined, link_only: undefined },
        ]),
    });
    await stage.fetchRegisters(ctx);
    expect((await runStage(stage, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const rows =
      (await loadStageRows(ctx, 's03-pay', 'ZZ', PAY_FILES.register, PayRegisterRowSchema)) ?? [];
    const texts: string[] = [];
    for await (const info of bucket.list('stage-out/s03-pay/ZZ/')) {
      const bytes = await bucket.getBytes(info.key);
      if (bytes === null) continue;
      texts.push(
        info.key.endsWith('.gz')
          ? gunzipSync(bytes).toString('utf8')
          : Buffer.from(bytes).toString('utf8'),
      );
    }
    return { counts: stage.countsOf('ZZ') ?? {}, rows, texts };
  }

  it('gives one pay row per mapped office under the dataset id', async () => {
    const { counts, rows } = await runPay(answer('zz-council.json'));
    expect(counts).toMatchObject({
      [`register_rows:${FIXTURE_DATASET.id}`]: 2,
      [`register_failed:${FIXTURE_DATASET.id}`]: 0,
      [`units_unmatched:${FIXTURE_DATASET.id}`]: 0,
    });
    expect(rows.map((row) => [row.office_type_id, row.rows_reported, row.pay])).toEqual([
      ['city-council', 2, { kind: 'salary', amount_cents: 2_400_000, period: 'year' }],
      ['mayor', 1, { kind: 'salary', amount_cents: 3_600_050, period: 'year' }],
    ]);
    expect(rows[0]?.jurisdiction_key).toBe('census:990002');
    expect(rows[0]?.source_url).toBe('https://data.example.test/resource/zzzz-0001.json');
  });

  it('refuses a dataset whose answer holds an unexpected column and counts it failed', async () => {
    const { counts, rows, texts } = await runPay(answer('zz-unexpected-column.json'));
    expect(counts).toMatchObject({ [`register_failed:${FIXTURE_DATASET.id}`]: 1 });
    expect(rows).toEqual([]);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.some((text) => text.includes('Fixture Person Epsilon'))).toBe(false);
  });

  it('rounds fractional dollar cents when round_to_dollar is enabled so near-identical rates unify', () => {
    const roundedDataset: SocrataPayrollDataset = {
      ...FIXTURE_DATASET,
      year_column: null,
      year_values: null,
      round_to_dollar: true,
    };
    const parsed = parsePayrollAnswer(
      roundedDataset,
      [
        { job_title: 'Council Member', annual_rate: '25000.00' },
        { job_title: 'Council Member', annual_rate: '25000.08' },
      ],
      2026,
    );
    expect(parsed.map((r) => r.rate?.amount_cents)).toEqual([2_500_000, 2_500_000]);
  });

  it('registers Chicago, Cincinnati, and Norfolk in data/pay/socrata-payroll.yaml', async () => {
    const file = await loadSocrataPayroll();
    const ids = file.datasets.map((d) => d.id);
    expect(ids).toContain('socrata-pay-datacityofchicagoorg-xzkq-xp2w');
    expect(ids).toContain('socrata-pay-datacincinnati-ohgov-wmj4-ygbf');
    expect(ids).toContain('socrata-pay-datanorfolkgov-4fsk-z8s8');
    const norfolk = await realDataset('socrata-pay-datanorfolkgov-4fsk-z8s8');
    expect(norfolk.round_to_dollar).toBe(true);
  });

  it('registers VT, OR, MA, and NYC Socrata payrolls with strictly zero-PII SoQL columns and state-unit parsing', async () => {
    const piiColumns = /(?:^|,)(?:name|first_name|last_name|name_first|name_last|mid_init)(?:,|$)/i;
    for (const [id, expectedJurisdiction, expectedSelect] of [
      ['socrata-pay-datavermontgov-jgqy-2smf', 'state:VT', 'job_title,salary,data_as_of'],
      [
        'socrata-pay-dataoregongov-4cmg-5yp4',
        'state:OR',
        'classification,annual_salary,fiscal_year',
      ],
      ['socrata-pay-cthrudatasocratacom-9ttk-7vz6', 'state:MA', 'position_title,annual_rate,year'],
      [
        'socrata-pay-datacityofnewyorkus-k397-673e',
        'census:194805',
        'title_description,base_salary,fiscal_year',
      ],
    ] as const) {
      const dataset = await realDataset(id);
      expect(dataset.jurisdiction_key).toBe(expectedJurisdiction);
      const url = new URL(payrollUrl(dataset));
      const select = url.searchParams.get('$select') ?? '';
      expect(select).toBe(expectedSelect);
      expect(piiColumns.test(select)).toBe(false);
    }

    // Synthetic state-level Socrata dataset emits { state: 'ZZ' } unit records and refuses PII columns.
    const stateDataset: SocrataPayrollDataset = {
      ...FIXTURE_DATASET,
      id: 'socrata-pay-stateexampletest-zzzz-0002',
      jurisdiction_key: 'state:ZZ',
      positions: [{ position: 'Governor', office_type_id: 'governor', title_contains: null }],
    };
    const parsed = parsePayrollAnswer(
      stateDataset,
      [{ job_title: 'Governor', annual_rate: '185000.00', year: '2026' }],
      2026,
    );
    expect(parsed).toEqual([
      {
        year: 2026,
        unit: { state: 'ZZ' },
        position: 'Governor',
        annual_observed: true,
        rate: { kind: 'salary', amount_cents: 18_500_000, period: 'year' },
        paid_cents: null,
        health_cents: null,
        retirement_cents: null,
        source_url: 'https://data.example.test/resource/zzzz-0001.json',
      },
    ]);
    expect(() =>
      parsePayrollAnswer(
        stateDataset,
        [{ job_title: 'Governor', annual_rate: '185000.00', year: '2026', name: 'Synthetic Doe' }],
        2026,
      ),
    ).toThrow(SocrataPayrollError);
  });

  it('annualizes hourly rates by 2080 hours when annualize_hourly_2080 is enabled and applies filter_column without selecting it', () => {
    const hourlyDataset: SocrataPayrollDataset = {
      ...FIXTURE_DATASET,
      amount_column: 'hourly_rate',
      year_column: null,
      year_values: null,
      annualize_hourly_2080: true,
      positions: [
        { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
        {
          position: 'Councilmember - At Large',
          office_type_id: 'city-council',
          title_contains: null,
        },
      ],
    };
    const parsed = parsePayrollAnswer(
      hourlyDataset,
      [
        { job_title: 'Mayor', hourly_rate: '130.93' },
        { job_title: 'Councilmember - At Large', hourly_rate: '84.63' },
      ],
      2026,
    );
    expect(parsed.map((r) => [r.position, r.rate])).toEqual([
      ['Mayor', { kind: 'salary', amount_cents: 27_233_440, period: 'year' }],
      ['Councilmember - At Large', { kind: 'salary', amount_cents: 17_603_040, period: 'year' }],
    ]);

    const filteredDataset: SocrataPayrollDataset = {
      ...FIXTURE_DATASET,
      filter_column: 'year_type',
      filter_value: 'Fiscal',
    };
    const url = new URL(payrollUrl(filteredDataset, 2026));
    expect(url.searchParams.get('$select')).toBe('job_title,annual_rate,year');
    expect(url.searchParams.get('$where')).toBe(
      "job_title in('Clerk''s Office Head', 'Council Member', 'Mayor') and year_type = 'Fiscal' and year::text = '2026'",
    );
  });

  it('registers LA, SF, Broome County, and Seattle Socrata payrolls with strictly zero-PII SoQL columns', async () => {
    const piiColumns =
      /(?:^|,)(?:name|first_name|last_name|employee_name|employee_identifier|name_first|name_last|mid_init)(?:,|$)/i;
    for (const [id, expectedJurisdiction, expectedSelect] of [
      ['socrata-pay-controllerdatalacityorg-i2m4-kg2v', 'census:161174', 'title,annual_rate'],
      ['socrata-pay-datasfgovorg-88g8-5mnd', 'census:161258', 'job,salaries,year'],
      [
        'socrata-pay-datanygov-jie5-3b37',
        'census:131191',
        'position_title,regular_earnings,earnings_year',
      ],
      ['socrata-pay-dataseattlegov-2khk-5ukd', 'census:184255', 'job_title,hourly_rate'],
    ] as const) {
      const dataset = await realDataset(id);
      expect(dataset.jurisdiction_key).toBe(expectedJurisdiction);
      const url = new URL(payrollUrl(dataset));
      const select = url.searchParams.get('$select') ?? '';
      expect(select).toBe(expectedSelect);
      expect(piiColumns.test(select)).toBe(false);
    }
    const sf = await realDataset('socrata-pay-datasfgovorg-88g8-5mnd');
    expect(new URL(payrollUrl(sf, 2026)).searchParams.get('$where')).toContain(
      "year_type = 'Fiscal'",
    );
    const seattle = await realDataset('socrata-pay-dataseattlegov-2khk-5ukd');
    expect(seattle.annualize_hourly_2080).toBe(true);
  });

  it('registers NJ and IL state payrolls with strictly zero-PII SoQL columns and semi-monthly annualization', async () => {
    const piiColumns =
      /(?:^|,)(?:name|first_name|last_name|full_name|middle_initial|employee_name|payroll_id)(?:,|$)/i;

    const nj = await realDataset('socrata-pay-datanjgov-iqwc-r2w7');
    expect(nj.jurisdiction_key).toBe('state:NJ');
    const njUrl = new URL(payrollUrl(nj, 2026));
    expect(njUrl.searchParams.get('$select')).toBe(
      'master_title_desc,salary_hourly_rate,calendar_year',
    );
    expect(piiColumns.test(njUrl.searchParams.get('$select') ?? '')).toBe(false);
    expect(njUrl.searchParams.get('$where')).toBe(
      "master_title_desc in('ASSEMBLY MEMBER', 'GOVERNOR', 'SENATOR') and record_type = 'MASTER' and calendar_year::text = '2026'",
    );
    expect(nj.positions.map((p) => p.position)).toEqual(['GOVERNOR', 'SENATOR', 'ASSEMBLY MEMBER']);

    const il = await realDataset('socrata-pay-illinois-edpdatasocratacom-iu6r-a89d');
    expect(il.jurisdiction_key).toBe('state:IL');
    expect(il.annualize_semimonthly_24).toBe(true);
    const ilUrl = new URL(payrollUrl(il));
    expect(ilUrl.searchParams.get('$select')).toBe('position_title,period_pay_rate');
    expect(piiColumns.test(ilUrl.searchParams.get('$select') ?? '')).toBe(false);
    expect(ilUrl.searchParams.get('$where')).toContain(
      "agency_division = 'CONSTITUTIONAL ELECTED STATE OFFICIALS'",
    );

    const ilParsed = parsePayrollAnswer(
      il,
      [
        { position_title: 'ATTORNEY GENERAL', period_pay_rate: '9100.00' },
        { position_title: 'SECRETARY OF STATE', period_pay_rate: '9100.00' },
        { position_title: 'STATE TREASURER', period_pay_rate: '8000.00' },
        { position_title: 'COMPTROLLER', period_pay_rate: '8000.00' },
        { position_title: 'LT GOVERNOR', period_pay_rate: '8000.00' },
      ],
      2026,
    );
    expect(ilParsed.map((r) => [r.position, r.unit, r.rate?.amount_cents])).toEqual([
      ['ATTORNEY GENERAL', { state: 'IL' }, 21_840_000],
      ['SECRETARY OF STATE', { state: 'IL' }, 21_840_000],
      ['STATE TREASURER', { state: 'IL' }, 19_200_000],
      ['COMPTROLLER', { state: 'IL' }, 19_200_000],
      ['LT GOVERNOR', { state: 'IL' }, 19_200_000],
    ]);
  });

  it('registers Fulton GA, Marin CA, and Chicago 2026 Budget Ordinance payrolls with zero-PII columns and exact ward isolation', async () => {
    const piiColumns =
      /(?:^|,)(?:name|first_name|last_name|full_name|employee_id|employee_name|postal)(?:,|$)/i;

    const fulton = await realDataset('socrata-pay-sharefultonfultoncountygagov-y3b5-dyn6');
    expect(fulton.jurisdiction_key).toBe('census:124409');
    expect(fulton.year_values).toEqual([2022, 2023, 2024, 2025, 2026]);
    const fultonUrl = new URL(payrollUrl(fulton, 2026));
    expect(fultonUrl.searchParams.get('$select')).toBe('title,base_pay,calendar_year');
    expect(piiColumns.test(fultonUrl.searchParams.get('$select') ?? '')).toBe(false);
    expect(fulton.positions.map((p) => p.position)).toEqual([
      'Sheriff',
      'Tax Commissioner',
      'Clerk Superior Court',
      'Commissioner',
    ]);

    const marin = await realDataset('socrata-pay-datamarincountygov-w7uw-fvda');
    expect(marin.jurisdiction_key).toBe('census:100630');
    expect(marin.year_column).toBeNull();
    const marinUrl = new URL(payrollUrl(marin));
    expect(marinUrl.searchParams.get('$select')).toBe('title,max_yearly');
    expect(piiColumns.test(marinUrl.searchParams.get('$select') ?? '')).toBe(false);
    expect(marin.positions.map((p) => p.position)).toEqual([
      'SHERIFF-CORONER',
      'DISTRICT ATTORNEY',
      'ASSESSOR-RECORDER-COUNTY CLERK',
    ]);

    const chicagoBudget = await realDataset('socrata-pay-datacityofchicagoorg-v2t2-vajc');
    expect(chicagoBudget.jurisdiction_key).toBe('census:162236');
    expect(chicagoBudget.year_column).toBeNull();
    const chicagoUrl = new URL(payrollUrl(chicagoBudget));
    expect(chicagoUrl.searchParams.get('$select')).toBe('title_description,budgeted_pay_rate');
    expect(piiColumns.test(chicagoUrl.searchParams.get('$select') ?? '')).toBe(false);
    expect(chicagoBudget.positions).toHaveLength(53);

    // Verify Ward 1 ($142,020) and Ward 10 ($155,688) never collide on title_contains matching.
    const parsed = parsePayrollAnswer(
      chicagoBudget,
      [
        { title_description: 'Mayor', budgeted_pay_rate: '221052.00' },
        { title_description: 'Alderman - 1st Ward', budgeted_pay_rate: '142020.00' },
        { title_description: 'Alderman - 10th Ward', budgeted_pay_rate: '155688.00' },
        { title_description: 'Alderman - 50th Ward', budgeted_pay_rate: '155688.00' },
      ],
      2026,
    );
    const grouped = groupRegister(
      parsed.map((row) => ({
        year: row.year,
        jurisdiction_key: 'census:162236',
        position: row.position,
        rate: row.rate,
        paid_cents: row.paid_cents,
        health_cents: row.health_cents,
        retirement_cents: row.retirement_cents,
        source_url: row.source_url,
      })),
      titleMapOf(chicagoBudget),
      new Map(),
      { register: chicagoBudget.id, checkedAt: NOW.toISOString() },
    );
    for (const [officeType, title, expectedAnnual] of [
      ['mayor', 'Chicago city Mayor', 22_105_200],
      ['city-council', 'Chicago city Alderperson, Ward 1', 14_202_000],
      ['city-council', 'Chicago city Alderperson, Ward 10', 15_568_800],
      ['city-council', 'Chicago city Alderperson, Ward 50', 15_568_800],
    ] as const) {
      const joined = officePay({
        office: {
          source_key: `chicago-fixture-${title}`,
          jurisdiction_key: 'census:162236',
          jurisdiction_kind: 'city',
          special_district_function: null,
          unit_name: 'Chicago city',
          population: 2_700_000,
          office_type_id: officeType,
          title,
          placeholder: false,
        },
        template: [],
        county: null,
        inputs: { register: grouped.rows, statute: [] },
        now: NOW,
      });
      expect(joined.conflicts, title).toEqual([]);
      expect(joined.columns.pay_annual_cents, title).toBe(expectedAnnual);
    }
  });

  it('wires Cook County FY26, San Mateo, Ramsey, LA Current, and VT FY20-26 payrolls with zero-PII projections', async () => {
    const piiColumns = /\b(?:name|first_name|last_name|middle|employee|email|phone|address|ssn)\b/i;

    const cook = await realDataset('socrata-pay-cookcountydatasocratacom-h548-w4m3');
    expect(cook.jurisdiction_key).toBe('census:102545');
    expect(cook.filter_column).toBe('fiscal_year');
    expect(cook.filter_value).toBe('FY26');
    const cookUrl = new URL(payrollUrl(cook));
    expect(cookUrl.searchParams.get('$select')).toBe('job_title,sum_of_total_comp');
    expect(cookUrl.searchParams.get('$where')).toContain("fiscal_year = 'FY26'");
    expect(piiColumns.test(cookUrl.searchParams.get('$select') ?? '')).toBe(false);
    expect(cook.positions).toHaveLength(9);
    const cookRows = parsePayrollAnswer(
      cook,
      [
        { job_title: '0013-Pres Board of County Commissio', sum_of_total_comp: '204339.95' },
        { job_title: '0015-Sheriff', sum_of_total_comp: '192319.95' },
        { job_title: "0016-State's Attorney", sum_of_total_comp: '253944.00' },
      ],
      2026,
    );
    expect(cookRows.map((r) => [r.position, r.rate?.amount_cents])).toEqual([
      ['0013-Pres Board of County Commissio', 20_433_995],
      ['0015-Sheriff', 19_231_995],
      ["0016-State's Attorney", 25_394_400],
    ]);

    const sanMateo = await realDataset('socrata-pay-datahubsmcgovorg-29rh-6e32');
    expect(sanMateo.jurisdiction_key).toBe('census:123088');
    expect(sanMateo.year_column_kind).toBe('date');
    expect(sanMateo.year_values).toEqual([2018, 2019, 2020, 2021, 2022, 2023, 2025]);
    const smUrl = new URL(payrollUrl(sanMateo, 2025));
    expect(smUrl.searchParams.get('$select')).toBe('job_title,regular_pay,date');
    expect(smUrl.searchParams.get('$where')).toContain('date_extract_y(date) = 2025');
    expect(piiColumns.test(smUrl.searchParams.get('$select') ?? '')).toBe(false);

    const ramsey = await realDataset('socrata-pay-dataramseycountymngov-j6yb-2znn');
    expect(ramsey.jurisdiction_key).toBe('census:106736');
    expect(ramsey.year_values).toEqual([2021, 2022, 2023, 2024, 2025]);
    const ramseyUrl = new URL(payrollUrl(ramsey, 2025));
    expect(ramseyUrl.searchParams.get('$select')).toBe('job_title,reg_base_pay,year');
    expect(piiColumns.test(ramseyUrl.searchParams.get('$select') ?? '')).toBe(false);

    const laCurr = await realDataset('socrata-pay-controllerdatalacityorg-g9h8-fvhu');
    expect(laCurr.jurisdiction_key).toBe('census:161174');
    expect(laCurr.year_values).toEqual([2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
    const laCurrUrl = new URL(payrollUrl(laCurr, 2025));
    expect(laCurrUrl.searchParams.get('$select')).toBe('job_title,total_pay,pay_year');
    expect(piiColumns.test(laCurrUrl.searchParams.get('$select') ?? '')).toBe(false);

    const vt25 = await realDataset('socrata-pay-datavermontgov-g7qe-dtz3');
    expect(vt25.jurisdiction_key).toBe('state:VT');
    expect(vt25.year_values).toEqual([2025, 2026]);
    const vt25Url = new URL(payrollUrl(vt25, 2026));
    expect(vt25Url.searchParams.get('$select')).toBe('job_title,pay,fy');
    expect(piiColumns.test(vt25Url.searchParams.get('$select') ?? '')).toBe(false);
    expect(vt25.positions.map((p) => p.position)).toContain('State Senator');
    expect(vt25.positions.map((p) => p.position)).toContain('State Representative');

    const vt20 = await realDataset('socrata-pay-datavermontgov-2is8-zt8g');
    expect(vt20.jurisdiction_key).toBe('state:VT');
    expect(vt20.year_values).toEqual([2020, 2021, 2022, 2023, 2024]);
    const vt20Url = new URL(payrollUrl(vt20, 2024));
    expect(vt20Url.searchParams.get('$select')).toBe('job_title,pay,fiscal_year');
    expect(piiColumns.test(vt20Url.searchParams.get('$select') ?? '')).toBe(false);
  });
});
