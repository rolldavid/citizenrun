import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { payCommand } from '../cli.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { isReadSource, loadSources } from '../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { NO_FETCHER, readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { loadSocrataPayroll } from '../pay/data-files.ts';
import type { StatutePayEntry } from '../pay/data-files.ts';
import type { PayRegister } from '../pay/register.ts';
import {
  PAY_FILES,
  PayRegisterRowSchema,
  StatutePayRowSchema,
  StatutePageRowSchema,
} from '../pay/schema.ts';
import type { StatutePayRow } from '../pay/schema.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { writeDatasetRows } from '../sources/dataset.ts';
import { PAY_REGISTER_ENTRIES } from '../sources/pay/index.ts';
import { SENATE_SALARIES_ID, SENATE_SALARIES_URL } from '../sources/pay/senate-salaries.ts';
import { SOCRATA_PAYROLL_ENTRIES, payrollUrl } from '../sources/pay/socrata-payroll.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { officePay } from './expand/pay.ts';
import { groundStatutes, makeS03Pay } from './s03-pay.ts';
import { loadStageRows } from './shared/stage-io.ts';

const URL = 'https://example.test/zz/pay-code';
const QUOTE = 'Fixture text: the office of sheriff is a full-time office.';

const ENTRY: StatutePayEntry = {
  key: 'zz-sheriff-full-time',
  office_types: ['sheriff'],
  applies_to: {
    jurisdiction_kind: 'county',
    special_district_functions: null,
    name_pattern: null,
    population_min: null,
    population_max: null,
  },
  pay: null,
  pay_max: null,
  benefits: null,
  full_time: { value: true, source_url: URL, quote: QUOTE, citation: 'Fixture Code 2-1' },
  hours_per_week: null,
  note: null,
};

/** A fetcher that answers each request with the next answer and records the request. */
function scriptedFetcher(
  bucket: DataBucket,
  answers: (FetchResult | { body: string; etag: string | null })[],
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const answer = answers.shift();
      if (answer === undefined) {
        return { kind: 'error', status: null, reason: 'network' };
      }
      if ('kind' in answer) {
        return answer;
      }
      const bytes = new TextEncoder().encode(answer.body);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'txt');
      await bucket.putBytes(cacheKey, bytes, 'text/plain');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/plain',
        etag: answer.etag,
        lastModified: null,
        sha256,
        bytes: bytes.byteLength,
        cacheKey,
      };
    },
    download: () => Promise.reject(new Error('no download')),
    stream: () => Promise.reject(new Error('no stream')),
  };
}

const DAY_1 = new Date('2026-12-06T07:29:00.000Z');
const DAY_2 = new Date('2026-12-07T07:29:00.000Z');
const DAY_3 = new Date('2026-12-08T07:29:00.000Z');
const PAGE = `Fixture statute page. ${QUOTE} Other fixture text.`;

async function ground(
  bucket: DataBucket,
  fetcher: Fetcher,
  now: Date,
  previous = {
    rows: [] as StatutePayRow[],
    pages: [] as Awaited<ReturnType<typeof groundStatutes>>['pages'][number][],
  },
) {
  const ctx = fixtureContext({ bucket, fetcher, now });
  return groundStatutes(ctx, 'ZZ', [ENTRY], previous);
}

describe('statute change detection (D-945)', () => {
  it('an unchanged page is not re-grounded', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: '"v1"' },
      { kind: 'not_modified', finalUrl: URL },
      // A new validator but the same text: still unchanged.
      { body: PAGE, etag: '"v2"' },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    expect(first.rows[0]?.grounded.full_time).toEqual({
      grounded: true,
      checked_at: DAY_1.toISOString(),
      reason: 'grounded',
    });
    expect(first.counts).toMatchObject({ statute_regrounded: 1, statute_unchanged: 0 });
    expect(fetcher.requests[0]?.conditional).toBeUndefined();

    // The earlier text is gone from the cache: a re-grounding would find nothing to check against.
    for (const key of bucket.keys().filter((k) => k.startsWith('cache/text/'))) {
      await bucket.delete([key]);
    }
    const second = await ground(bucket, fetcher, DAY_2, {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(fetcher.requests[1]?.conditional).toEqual({ etag: '"v1"', lastModified: null });
    expect(second.counts).toMatchObject({
      statute_unchanged: 1,
      statute_regrounded: 0,
      statute_changed: 0,
    });
    expect(second.rows[0]?.grounded.full_time).toEqual({
      grounded: true,
      checked_at: DAY_2.toISOString(),
      reason: 'grounded',
    });
    expect(second.pages[0]).toMatchObject({ etag: '"v1"', checked_at: DAY_2.toISOString() });

    const third = await ground(bucket, fetcher, DAY_3, {
      rows: [...second.rows],
      pages: [...second.pages],
    });
    expect(third.counts).toMatchObject({ statute_unchanged: 1, statute_regrounded: 0 });
    expect(third.pages[0]?.etag).toBe('"v2"');
  });

  it('a changed page whose quote is gone gives statute_changed and Low', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: '"v1"' },
      { body: 'Fixture statute page, amended. The office is part-time.', etag: '"v2"' },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    const second = await ground(bucket, fetcher, DAY_2, {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(second.counts).toMatchObject({ statute_changed: 1, statute_quote_ungrounded: 1 });
    expect(second.review).toEqual(['zz-sheriff-full-time:full_time']);
    expect(second.rows[0]?.grounded.full_time).toEqual({
      grounded: false,
      checked_at: DAY_2.toISOString(),
      reason: 'ungrounded',
    });
    const office = officePay({
      office: {
        source_key: 'zz-fixture-county-sheriff',
        jurisdiction_key: 'census:990001',
        jurisdiction_kind: 'county',
        special_district_function: null,
        unit_name: 'Fixture County',
        population: 5000,
        office_type_id: 'sheriff',
        title: 'Fixture County Sheriff',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute: second.rows },
      now: DAY_2,
    });
    expect(office.columns.full_time).toBe(true);
    expect(office.meta['full_time']).toMatchObject({ confidence: 'low', source_url: URL });
  });

  it('a page that cannot be read carries an earlier grounding with its own check', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: null },
      { kind: 'challenge', status: 403 },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    const second = await ground(bucket, fetcher, DAY_2, {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(second.rows[0]?.grounded.full_time).toEqual({
      grounded: true,
      checked_at: DAY_1.toISOString(),
      reason: 'carried',
    });
    expect(second.counts).toMatchObject({ statute_unreachable: 1 });
    // A page never read before is unreachable.
    const fresh = await ground(
      createMemoryBucket(),
      scriptedFetcher(bucket, [{ kind: 'challenge', status: 403 }]),
      DAY_1,
    );
    expect(fresh.rows[0]?.grounded.full_time).toMatchObject({
      grounded: false,
      reason: 'unreachable',
    });
  });

  it('retries a previous unreachable quote on the same page without a validator', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: 'one' },
      { kind: 'error', reason: 'network', status: null },
      { body: PAGE, etag: 'one' },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    const entries = [{ ...ENTRY, key: 'added' }];
    const second = await groundStatutes(
      fixtureContext({ bucket, fetcher, now: DAY_2 }),
      'ZZ',
      entries,
      first,
    );
    expect(second.rows[0]?.grounded.full_time?.reason).toBe('unreachable');
    const third = await groundStatutes(
      fixtureContext({ bucket, fetcher, now: DAY_3 }),
      'ZZ',
      entries,
      second,
    );
    expect(fetcher.requests[2]?.conditional).toBeUndefined();
    expect(third.rows[0]?.grounded.full_time).toEqual({
      grounded: true,
      reason: 'grounded',
      checked_at: DAY_3.toISOString(),
    });
  });

  it('a new quote on an unchanged page is grounded against the cached text', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: '"v1"' },
      { kind: 'not_modified', finalUrl: URL },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    const ctx = fixtureContext({ bucket, fetcher, now: DAY_2 });
    const moved = {
      ...ENTRY,
      full_time: { ...ENTRY.full_time, quote: 'Other fixture text.' },
    } as StatutePayEntry;
    const second = await groundStatutes(ctx, 'ZZ', [moved], {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(second.rows[0]?.grounded.full_time).toMatchObject({
      grounded: true,
      reason: 'grounded',
    });
    expect(second.counts).toMatchObject({ statute_unchanged: 1, statute_regrounded: 1 });
  });
});

describe('the pay stage', () => {
  let temp: string | null = null;
  afterEach(async () => {
    if (temp !== null) await rm(temp, { recursive: true, force: true });
    temp = null;
  });

  async function repairFixture(extra = 1) {
    temp = await mkdtemp(join(tmpdir(), 'pay-repair-'));
    const bucket = createMemoryBucket();
    const added = Array.from({ length: extra }, (_, i) => ({
      ...ENTRY,
      key: 'new-' + String(i),
      full_time: { ...ENTRY.full_time, source_url: URL + '-' + String(i) },
    }));
    await writeFile(
      join(temp, 'wy.yaml'),
      JSON.stringify({ schema_version: 1, state: 'WY', entries: [ENTRY, ...added] }),
    );
    const module = makeS03Pay({
      registers: [],
      statutesDir: temp,
      dataDir: join(import.meta.dirname, '..', '..', 'data'),
      sources: () => Promise.reject(new Error('no register read')),
    });
    const datasets = {
      fixture: {
        edition: 'issue-1',
        downloaded_on: '2026-11-25',
        confirmed_on: '2026-12-01',
        source_url: URL,
      },
    };
    const prior = fixtureContext({
      bucket,
      fetcher: scriptedFetcher(bucket, [{ body: PAGE, etag: 'one' }]),
      now: DAY_1,
      runId: 'first',
    });
    const original = await groundStatutes(prior, 'WY', [ENTRY], { rows: [], pages: [] });
    const register = PayRegisterRowSchema.parse({
      register: 'fixture',
      year: 2026,
      jurisdiction_key: 'census:123456',
      office_type_id: 'sheriff',
      title_contains: null,
      position: 'Sheriff',
      rows_reported: 1,
      pay: { kind: 'salary', amount_cents: 12000, period: 'year' },
      benefits: null,
      source_url: URL,
      quote: QUOTE,
      checked_at: DAY_1.toISOString(),
    });
    const seed: StageModule = {
      ...module,
      async run(_ctx, _state, { out }) {
        const files = [
          await out.writeRows(PAY_FILES.register, [register]),
          await out.writeRows(PAY_FILES.statute, original.rows),
          await out.writeRows(PAY_FILES.pages, original.pages),
          await out.writeRows(PAY_FILES.coverage, [{ name: 'register_rows:fixture', value: 1 }]),
        ];
        return { files, checks: [], datasets };
      },
    };
    expect((await runStage(seed, prior, ['WY'], { dryRun: false })).exitCode).toBe(0);
    const fetcher = scriptedFetcher(bucket, [{ body: PAGE, etag: 'new' }]);
    const ctx = fixtureContext({ bucket, fetcher, now: DAY_2, runId: 'repair' });
    return { bucket, ctx, fetcher, module, datasets, register, seed, original };
  }

  it('repairs only edited pages, preserves other dates and register receipts, then does nothing', async () => {
    const { bucket, ctx, fetcher, module, datasets, register, original } = await repairFixture();
    const args = {
      command: ['pay'],
      states: ['WY'],
      dryRun: false,
      flags: new Map([['repair', 'statutes']]),
    };
    const command = payCommand(module);
    expect(
      await command.run(
        ctx,
        {
          ...args,
          flags: new Map([
            ['repair', 'statutes'],
            ['fetch', ''],
          ]),
        },
        null,
      ),
    ).toBe(2);
    expect(await command.run(ctx, args, null)).toBe(0);
    expect(fetcher.requests.map((r) => r.url)).toEqual([URL + '-0']);
    const meta = await readStageMeta(bucket, 's03-pay', 'WY');
    expect(meta).toMatchObject({ run_id: 'repair', datasets });
    expect(module.countsOf('WY')).toMatchObject({
      'register_rows:fixture': 1,
      repair_missing: 1,
      statute_pages: 1,
    });
    expect(
      await loadStageRows(ctx, 's03-pay', 'WY', PAY_FILES.register, PayRegisterRowSchema),
    ).toEqual([register]);
    const rows = await loadStageRows(ctx, 's03-pay', 'WY', PAY_FILES.statute, StatutePayRowSchema);
    expect(rows).toContainEqual(original.rows[0]);
    expect(rows?.find((r) => r.key === 'new-0')?.grounded.full_time).toMatchObject({
      grounded: true,
      checked_at: DAY_2.toISOString(),
    });
    expect(
      await loadStageRows(ctx, 's03-pay', 'WY', PAY_FILES.pages, StatutePageRowSchema),
    ).toContainEqual(original.pages[0]);
    const next = fixtureContext({ bucket, fetcher, now: DAY_3, runId: 'next' });
    expect(await command.run(next, args, null)).toBe(0);
    expect(fetcher.requests).toHaveLength(1);
    expect(await readStageMeta(bucket, 's03-pay', 'WY')).toEqual(meta);
  });

  it('discards staged repair parts when a newer snapshot commits during a request', async () => {
    const { bucket, ctx, fetcher, module, seed } = await repairFixture();
    const concurrent = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: DAY_3,
      runId: 'concurrent',
    });
    const race = {
      ...fetcher,
      async fetch(req: FetchRequest) {
        await runStage(seed, concurrent, ['WY'], { dryRun: false });
        return fetcher.fetch(req);
      },
    };
    const result = await runStage(
      { ...module, run: module.repair },
      { ...ctx, fetcher: race },
      ['WY'],
      { dryRun: false },
    );
    expect(result.summaries[0]?.status).toBe('skipped');
    expect(module.countsOf('WY')).toMatchObject({ repair_raced: 1 });
    expect((await readStageMeta(bucket, 's03-pay', 'WY'))?.run_id).toBe('concurrent');
    expect(
      await loadStageRows(ctx, 's03-pay', 'WY', PAY_FILES.statute, StatutePayRowSchema),
    ).toHaveLength(1);
  });

  it('leaves absent stages and states outside the page budget for normal pay', async () => {
    const { bucket, ctx, fetcher, module } = await repairFixture(17);
    const repair = { ...module, run: module.repair };
    await runStage(repair, ctx, ['WY'], { dryRun: false });
    expect(module.countsOf('WY')).toMatchObject({ repair_deferred: 1 });
    expect((await readStageMeta(bucket, 's03-pay', 'WY'))?.run_id).toBe('first');
    const empty = createMemoryBucket();
    await runStage(repair, { ...ctx, bucket: empty }, ['WY'], { dryRun: false });
    expect(module.countsOf('WY')).toMatchObject({ repair_incomplete: 1 });
    expect(fetcher.requests).toHaveLength(0);
    expect(empty.keys()).toHaveLength(0);
  });

  it('a state with no register rows and no statute file writes empty files', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pay-stage-'));
    const bucket = createMemoryBucket();
    const module = makeS03Pay({
      registers: [],
      statutesDir: join(temp, 'statutes'),
      dataDir: join(import.meta.dirname, '..', '..', 'data'),
      sources: () => Promise.resolve([]),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: DAY_1, runId: 'pay-empty' });
    const result = await runStage(module, ctx, ['WY'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's03-pay', 'WY');
    expect(meta?.files.map((file) => [file.name, file.rows])).toEqual([
      ['register_pay', 0],
      ['statute_pay', 0],
      ['statute_pages', 0],
      ['coverage', 9],
    ]);
    expect(module.countsOf('WY')).toMatchObject({ units_missing: 1, statute_entries: 0 });
  });

  it('runs every state', async () => {
    const states = await makeS03Pay().states(
      fixtureContext({ bucket: createMemoryBucket(), fetcher: NO_FETCHER, now: DAY_1 }),
    );
    expect(states).toEqual(PIPELINE_STATES.map((row) => row.code));
    expect(states).toHaveLength(51);
  });

  it('the pay command writes the plan of every state and fetches nothing', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pay-plan-'));
    const out = join(temp, 'plan.json');
    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher: NO_FETCHER, now: DAY_1 });
    const command = payCommand();
    expect(
      command.needsFetcher({
        command: ['pay'],
        states: null,
        dryRun: false,
        flags: new Map([['plan-out', out]]),
      }),
    ).toBe(false);
    const code = await command.run(
      ctx,
      { command: ['pay'], states: 'all', dryRun: false, flags: new Map([['plan-out', out]]) },
      null,
    );
    expect(code).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
      states: PIPELINE_STATES.map((row) => row.code),
    });
    expect(
      await command.run(
        ctx,
        { command: ['pay'], states: 'all', dryRun: false, flags: new Map([['fetch', 'yes']]) },
        null,
      ),
    ).toBe(2);
  });
});

describe('the payroll datasets of data/pay/socrata-payroll.yaml', () => {
  const CAMBRIDGE = 'socrata-pay-datacambridgemagov-ixg8-tyau';
  const DATA = join(import.meta.dirname, '..', '..', 'data');
  const ANSWER = join(
    import.meta.dirname,
    '..',
    'sources',
    'pay',
    '__fixtures__',
    'socrata-payroll',
    'cambridge-ixg8-tyau-2027.json',
  );
  let temp: string | null = null;
  afterEach(async () => {
    if (temp !== null) await rm(temp, { recursive: true, force: true });
    temp = null;
  });

  /** A listing row of a fixture unit holding the Cambridge dataset's PID6. */
  const unit: ParsedListingRow = {
    tab: 'General Purpose',
    pid6: '166448',
    unit_name: 'FIXTURE CITY',
    unit_type: '2 - MUNICIPAL',
    title: null,
    city: null,
    state: 'MA',
    zip: null,
    web_address: null,
    political_code_description: null,
    population: null,
    population_source_year: null,
    fips_state: '25',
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
  };

  /** A fetcher whose `download` answers one URL with the fixture answer. */
  function downloadFetcher(bucket: DataBucket, url: string, body: string): Fetcher {
    const fail = (): never => {
      throw new Error('only download is used');
    };
    return {
      fetch: fail,
      stream: fail,
      async download(req, key): Promise<FetchResult> {
        if (req.url !== url) return { kind: 'error', status: null, reason: 'network' };
        const bytes = new TextEncoder().encode(body);
        await bucket.putBytes(key, bytes, 'application/json');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json;charset=utf-8',
          etag: '"fixture"',
          lastModified: null,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          bytes: bytes.byteLength,
          cacheKey: key,
        };
      },
    };
  }

  /** A base load of MA naming a listing edition that holds the fixture unit. */
  async function seedListing(ctx: RunContext): Promise<void> {
    const base: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['MA']),
      run: (): Promise<StageResult> =>
        Promise.resolve({
          files: [],
          checks: [],
          datasets: {
            'census-gus': {
              edition: '2026',
              downloaded_on: '2026-11-01',
              source_url: 'https://example.test/listing.zip',
            },
          },
        }),
    };
    expect((await runStage(base, ctx, ['MA'], { dryRun: false })).exitCode).toBe(0);
    await writeDatasetRows(
      ctx,
      { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
      [unit],
    );
  }

  /** A data folder holding the office types and, when asked, the payroll datasets file. */
  async function dataFolder(withPayroll: boolean): Promise<string> {
    temp = await mkdtemp(join(tmpdir(), 'pay-socrata-'));
    await copyFile(join(DATA, 'office-types.yaml'), join(temp, 'office-types.yaml'));
    if (withPayroll) {
      await mkdir(join(temp, 'pay'));
      await copyFile(
        join(DATA, 'pay', 'socrata-payroll.yaml'),
        join(temp, 'pay', 'socrata-payroll.yaml'),
      );
    }
    return temp;
  }

  /** The Cambridge dataset's register as the repository wires it. */
  function cambridgeRegister(): PayRegister {
    const entry = SOCRATA_PAYROLL_ENTRIES.find((row) => row.register.id === CAMBRIDGE);
    if (entry === undefined) throw new Error('the Cambridge dataset is not wired');
    return entry.register;
  }

  /** The same register without the title map it carries: only its id, states, fetch and rows. */
  function withoutOwnMap(register: PayRegister): PayRegister {
    return {
      id: register.id,
      states: register.states,
      fetch: (ctx) => register.fetch(ctx),
      rows: (ctx, state, units) => register.rows(ctx, state, units),
    };
  }

  /** Runs the pay stage for MA over `register` and gives its counters and register rows. */
  async function runCambridge(register: PayRegister, dataDir: string) {
    const bucket = createMemoryBucket();
    const dataset = (await loadSocrataPayroll(DATA)).datasets.find((row) => row.id === CAMBRIDGE);
    if (dataset === undefined) throw new Error('the Cambridge dataset is not listed');
    const fetcher = downloadFetcher(bucket, payrollUrl(dataset), await readFile(ANSWER, 'utf8'));
    const ctx = fixtureContext({ bucket, fetcher, now: DAY_1, runId: 'pay-socrata' });
    await seedListing(ctx);
    const module = makeS03Pay({
      registers: [{ register, sourceIds: [CAMBRIDGE] }],
      statutesDir: join(dataDir, 'no-statutes'),
      dataDir,
      sources: () =>
        Promise.resolve([
          { id: CAMBRIDGE, forbidden: false, adapter: undefined, link_only: undefined },
        ]),
    });
    expect((await module.fetchRegisters(ctx))[CAMBRIDGE]?.edition).toBe('2027');
    expect((await runStage(module, ctx, ['MA'], { dryRun: false })).exitCode).toBe(0);
    const rows =
      (await loadStageRows(ctx, 's03-pay', 'MA', PAY_FILES.register, PayRegisterRowSchema)) ?? [];
    return {
      counts: module.countsOf('MA'),
      rows: rows.map((row) => [
        row.register,
        row.jurisdiction_key,
        row.office_type_id,
        row.rows_reported,
        row.pay,
      ]),
    };
  }

  // Cambridge's eight councillors agree on one rate: one city-council row.
  const JOINED = [
    [
      CAMBRIDGE,
      'census:166448',
      'city-council',
      8,
      { kind: 'salary', amount_cents: 10_273_700, period: 'year' },
    ],
  ];

  it('no payroll dataset has a title map file: its listed positions are its title map', async () => {
    const listed = (await loadSocrataPayroll(DATA)).datasets.map((row) => row.id);
    expect(listed).toContain(CAMBRIDGE);
    for (const id of listed) {
      expect(existsSync(join(DATA, 'pay', 'title-maps', `${id}.yaml`))).toBe(false);
    }
  });

  it('joins the payroll rows by the positions the file lists, with no title map file', async () => {
    const { counts, rows } = await runCambridge(cambridgeRegister(), await dataFolder(false));
    expect(counts).toMatchObject({
      [`register_rows:${CAMBRIDGE}`]: 1,
      [`positions_unmapped:${CAMBRIDGE}`]: 0,
      [`units_unmatched:${CAMBRIDGE}`]: 0,
      [`register_failed:${CAMBRIDGE}`]: 0,
    });
    expect(rows).toEqual(JOINED);
  });

  it("a dataset register without its own map is mapped by the file's positions", async () => {
    const { counts, rows } = await runCambridge(
      withoutOwnMap(cambridgeRegister()),
      await dataFolder(true),
    );
    expect(counts).toMatchObject({
      [`register_rows:${CAMBRIDGE}`]: 1,
      [`positions_unmapped:${CAMBRIDGE}`]: 0,
      [`register_failed:${CAMBRIDGE}`]: 0,
    });
    expect(rows).toEqual(JOINED);
  });

  it('without the file or a title map file the same rows join nothing', async () => {
    const { counts, rows } = await runCambridge(
      withoutOwnMap(cambridgeRegister()),
      await dataFolder(false),
    );
    expect(counts).toMatchObject({
      [`register_rows:${CAMBRIDGE}`]: 0,
      [`positions_unmapped:${CAMBRIDGE}`]: 8,
      [`register_failed:${CAMBRIDGE}`]: 0,
    });
    expect(rows).toEqual([]);
  });

  it('wires SC MASC, GA Open Pay, PHL Earnings, WPRDC Allegheny, and GA DCA registers into PAY_REGISTER_ENTRIES as readable sources with title maps', async () => {
    const sources = await loadSources();
    const expectedIds = [
      'sc-masc-compensation',
      'ga-open-pay-school-boards',
      'phl-carto-earnings',
      'pa-wprdc-allegheny-salaries',
      'ma-boston-earnings',
      'dc-arcgis-public-employee-salary',
      'ga-dca-county-salaries-2022',
      'ga-dca-municipal-salaries-2022',
    ];
    for (const id of expectedIds) {
      const entry = PAY_REGISTER_ENTRIES.find((item) => item.register.id === id);
      expect(entry, id).toBeDefined();
      if (entry === undefined) continue;
      const readable = entry.sourceIds.some((sourceId) => {
        const row = sources.find((s) => s.id === sourceId);
        return row !== undefined && isReadSource(row);
      });
      expect(readable, `${id} readable in data/sources.yaml`).toBe(true);
      expect(typeof entry.register.titleMap, `${id} defines titleMap`).toBe('function');
      const map = await entry.register.titleMap?.();
      expect((map ?? []).length, `${id} non-empty titleMap`).toBeGreaterThan(0);
    }
  });

  it('fetches and reads the U.S. Senate salary table in s03-pay when senate-salaries is readable', async () => {
    const bucket = createMemoryBucket();
    const senateHtml = `<html><body>
<table id="SortableData_table">
<thead><tr><th>Years</th><th>Salary</th></tr></thead>
<tbody>
<tr><td><span style="display:none">2025</span>2025</td><td>$174,000 per annum</td></tr>
<tr><td><span style="display:none">2026</span>2026</td><td>$174,000 per annum</td></tr>
</tbody></table></body></html>`;
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      stream: () => Promise.reject(new Error('unexpected stream')),
      async download(req, key): Promise<FetchResult> {
        if (req.url !== SENATE_SALARIES_URL) {
          return { kind: 'error', status: null, reason: 'network' };
        }
        const bytes = new TextEncoder().encode(senateHtml);
        await bucket.putBytes(key, bytes, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: '"senate-fixture"',
          lastModified: null,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          bytes: bytes.byteLength,
          cacheKey: key,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: DAY_1, runId: 'pay-senate' });
    const module = makeS03Pay({
      registers: [],
      statutesDir: join(DATA, 'pay', 'no-such-statutes'),
      dataDir: DATA,
      sources: () =>
        Promise.resolve([
          { id: SENATE_SALARIES_ID, forbidden: false, adapter: undefined, link_only: undefined },
        ]),
    });
    const fetched = await module.fetchRegisters(ctx);
    expect(fetched[SENATE_SALARIES_ID]).toEqual({
      edition: 'current',
      downloaded_on: '2026-12-06',
      source_url: SENATE_SALARIES_URL,
    });
    const runResult = await runStage(module, ctx, ['WY'], { dryRun: false });
    expect(runResult.exitCode).toBe(0);
    expect(module.countsOf('WY')).toMatchObject({ senate_salary_years: 2 });
    const meta = await readStageMeta(bucket, 's03-pay', 'WY');
    expect(meta?.datasets[SENATE_SALARIES_ID]?.edition).toBe('current');
  });
});
