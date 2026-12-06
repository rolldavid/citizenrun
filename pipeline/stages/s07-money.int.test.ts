// Stage 7's money step against the storage harness: the FEC step with no incumbent rows, then the
// Texas finance step over the made-up Ethics Commission layout and its fixture zip, and a made-up
// second state's finance entry whose edition comes from the entry itself.
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FIXTURE_CODES,
  FIXTURE_LAYOUT,
  FIXTURE_TX_CONTEXT,
  SENATE_1,
  fixtureZip,
} from '../__fixtures__/tx-tec/zz-layout.fixtures.ts';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { FactSchema } from '../lib/facts.ts';
import type { FetchResult, Fetcher } from '../lib/fetch/types.ts';
import {
  StageFailedSchema,
  createRunContext,
  readStageMeta,
  readStageRows,
  runStage,
} from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import type { RegisteredFinanceAdapter } from '../sources/finance-adapters.ts';
import {
  createTxTecFinance,
  ensureTxTecEdition,
  resolveTxTecOfficeWith,
} from '../sources/tx-tec.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { makeS07Money } from './s07-money.ts';
import type { FinanceEdition } from './s07-money.ts';

const NOW = new Date('2027-03-01T12:00:00.000Z');
const TODAY = '2027-03-01';
const ZIP_URL = 'https://prd.tecprd.ethicsefile.com/public/cf/public/TEC_CF_CSV.zip';
const FILE = 'TEC_CF_CSV.zip';
const HOLDER = 'zz-fixture-holder-senate-1';
const PERSON = 'fixture:person-senator';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

/** A fetcher whose every download answers `answer`; it fetches no page. */
function answering(
  answer: Exclude<FetchResult, { kind: 'ok' }>,
): Fetcher & { downloads(): number } {
  let downloads = 0;
  return {
    downloads: () => downloads,
    fetch: () => Promise.reject(new Error('the money step fetches no page')),
    download() {
      downloads += 1;
      return Promise.resolve(answer);
    },
    stream: () => Promise.reject(new Error('the money step streams nothing')),
  };
}

const REFUSED = answering({ kind: 'disallowed', reason: 'blocked_host' });

function runOf(
  bucket: DataBucket,
  fetcher: Fetcher,
  runId: string,
): { ctx: RunContext; lines: ReturnType<typeof captureLogger>['lines'] } {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: runId },
    now: NOW,
    bucket,
    fetcher,
    log,
  });
  return { ctx, lines };
}

/** Stores the fixture zip as today's edition, as `datasets seed` stores one. */
async function storeEdition(bucket: DataBucket): Promise<void> {
  const written = await bucket.putBytes(
    bucketKeys.dataset('tx-tec', TODAY, FILE),
    fixtureZip(),
    'application/zip',
  );
  await bucket.putJson(
    bucketKeys.dataset('tx-tec', TODAY, EDITION_RECORD_FILE),
    {
      dataset: 'tx-tec',
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: ZIP_URL,
      seeded: true,
      files: [
        {
          name: FILE,
          url: ZIP_URL,
          sha256: written.sha256,
          bytes: written.bytes,
          etag: null,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
}

/** The stage outputs of Texas (its offices, one current senator and her name) and of NC. */
async function seedOutputs(bucket: DataBucket): Promise<void> {
  await writeStageOutput(bucket, 's02-known', 'NC', { officeholders: [], offices: [] });
  await writeStageOutput(bucket, 's02-known', 'TX', { officeholders: [], offices: [] });
  await writeStageOutput(bucket, 's04-expand', 'TX', {
    offices: FIXTURE_TX_CONTEXT.offices.map((office) => ({
      slug: office.slug,
      title: office.title,
      jurisdiction_key: office.jurisdictionKey,
      district_key: office.districtKey,
      office_type_id: office.officeTypeId,
      seats: office.seats,
      placeholder: office.placeholder,
    })),
  });
  await writeStageOutput(bucket, 's09-people', 'TX', {
    officeholders: [
      {
        source_key: HOLDER,
        office_key: SENATE_1,
        person_key: PERSON,
        seat_label: null,
        seat_up_next: true,
        until: null,
      },
    ],
    people: [{ source_key: PERSON, first_name: 'Fixture', last_name: 'Senator' }],
  });
}

const FIXTURE_FINANCE: readonly RegisteredFinanceAdapter[] = [
  {
    adapter: createTxTecFinance({ layout: FIXTURE_LAYOUT, codes: FIXTURE_CODES }),
    resolveOffice: (text, offices) => resolveTxTecOfficeWith(FIXTURE_CODES, text, offices),
    ensureEdition: ensureTxTecEdition,
  },
];

async function stage(extra: readonly RegisteredFinanceAdapter[] = []) {
  const legislators = new TextDecoder('utf-8').decode(
    (
      await readSavedSample(
        join(import.meta.dirname, '..', '__fixtures__', 's07', 'legislators-fec-excerpt.csv'),
      )
    ).bytes,
  );
  return makeS07Money({
    loadWeball: () => Promise.resolve({ rows: [], datasets: {} }),
    loadLegislators: () => Promise.resolve({ key: 'fixture', text: legislators }),
    financeAdapters: [...FIXTURE_FINANCE, ...extra],
  });
}

async function facts(bucket: DataBucket, state: string) {
  const out = [];
  for await (const fact of readStageRows(bucket, 's07-money', state, 'facts', FactSchema)) {
    out.push(fact);
  }
  return out;
}

beforeEach(async () => {
  await resetStorage();
});

describe('s07-money with a finance state', () => {
  it('Texas balances become officeholder facts', async () => {
    const { bucket } = await getTestBucket('data');
    await seedOutputs(bucket);
    await storeEdition(bucket);
    const { ctx, lines } = runOf(bucket, REFUSED, 'money-tx');
    const module = await stage();
    const run = await runStage(module, ctx, ['TX'], { dryRun: false });
    expect(run.exitCode).toBe(0);
    const written = await facts(bucket, 'TX');
    expect(written.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      [HOLDER, 'cash_on_hand_cents', 123450],
      [HOLDER, 'cash_as_of', '2026-12-31'],
      [HOLDER, 'cash_source_url', expect.stringMatching(/^https:\/\//)],
    ]);
    for (const fact of written) {
      expect(fact.evidence.kind).toBe('dataset');
      expect(fact.table).toBe('officeholders');
    }
    const meta = await readStageMeta(bucket, 's07-money', 'TX');
    expect(meta?.datasets['tx-tec']).toEqual({
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: ZIP_URL,
    });
    const check = meta?.checks.find((entry) => entry.name === 'finance_balances:TX');
    expect(check?.passed).toBe(true);
    const counts = JSON.parse(check?.detail ?? '{}') as Record<string, number>;
    expect(counts['matched']).toBe(1);
    const done = lines.find((line) => line.parsed.event === 'finance.done')?.parsed;
    expect(done).toMatchObject({ adapter: 'tx-tec', state: 'TX', ...counts });
    // The edition was stored: no download.
    expect(REFUSED.downloads()).toBe(0);
    // Counts only: the log names no filer and no amount.
    const text = lines.map((line) => line.raw).join('\n');
    expect(text).not.toMatch(/Senator|1234|Fixture/);
  });

  it('states include Texas', async () => {
    const { bucket } = await getTestBucket('data');
    await seedOutputs(bucket);
    const { ctx } = runOf(bucket, REFUSED, 'money-states');
    expect(await (await stage()).states(ctx)).toEqual(['NC', 'TX']);
  });

  it('no edition keeps the last good output', async () => {
    const { bucket } = await getTestBucket('data');
    await seedOutputs(bucket);
    // A previous good Texas output.
    await storeEdition(bucket);
    const first = runOf(bucket, REFUSED, 'money-good');
    expect((await runStage(await stage(), first.ctx, ['TX'], { dryRun: false })).exitCode).toBe(0);
    const before = await readStageMeta(bucket, 's07-money', 'TX');
    const beforeFacts = await facts(bucket, 'TX');
    // The edition is gone and the host refuses.
    const stored: string[] = [];
    for await (const info of bucket.list('datasets/tx-tec/')) stored.push(info.key);
    await bucket.delete(stored);
    const fetcher = answering({ kind: 'disallowed', reason: 'blocked_host' });
    const second = runOf(bucket, fetcher, 'money-none');
    const run = await runStage(await stage(), second.ctx, 'all', { dryRun: false });
    expect(run.exitCode).toBe(1);
    expect(fetcher.downloads()).toBe(1);
    expect(run.summaries.map((s) => [s.state, s.status, s.failedChecks])).toEqual([
      ['NC', 'done', []],
      ['TX', 'failed', ['finance_edition:TX']],
    ]);
    expect(await readStageMeta(bucket, 's07-money', 'TX')).toEqual(before);
    expect(await facts(bucket, 'TX')).toEqual(beforeFacts);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-money', 'TX', 'money-none'),
      StageFailedSchema,
    );
    expect(failed?.checks.find((entry) => entry.name === 'finance_edition:TX')?.passed).toBe(false);
    expect((await readStageMeta(bucket, 's07-money', 'NC'))?.run_id).toBe('money-none');
  });
});

const CA_ADAPTER = 'zz-ca-fixture';
const CA_OFFICE = 'zz-fixture-ca-controller';
const CA_HOLDER = 'zz-fixture-holder-ca-controller';
const CA_PERSON = 'fixture:person-controller';
const CA_SOURCE = 'https://finance.example.test/raw-data';
const CA_EDITION: FinanceEdition = {
  edition: '2027-02-27',
  objectKey: `datasets/${CA_ADAPTER}/2027-02-27/export.zip`,
  sourceUrl: 'https://finance.example.test/export.zip',
};

/** California's outputs: one current Controller, Fixture Controller. */
async function seedCalifornia(bucket: DataBucket): Promise<void> {
  await writeStageOutput(bucket, 's02-known', 'CA', { officeholders: [], offices: [] });
  await writeStageOutput(bucket, 's04-expand', 'CA', {
    offices: [
      {
        slug: CA_OFFICE,
        title: 'Controller',
        jurisdiction_key: 'state:CA',
        district_key: 'tiger:state:06',
        office_type_id: 'state-treasurer',
        seats: 1,
        placeholder: false,
      },
    ],
  });
  await writeStageOutput(bucket, 's09-people', 'CA', {
    officeholders: [
      {
        source_key: CA_HOLDER,
        office_key: CA_OFFICE,
        person_key: CA_PERSON,
        seat_label: null,
        seat_up_next: true,
        until: null,
      },
    ],
    people: [{ source_key: CA_PERSON, first_name: 'Fixture', last_name: 'Controller' }],
  });
}

/** The items, one at a time, as an adapter yields them. */
async function* listed<T>(items: readonly T[]): AsyncIterable<T> {
  for (const item of items) {
    yield await Promise.resolve(item);
  }
}

/** A made-up California entry: two balances, one the holder's, and the edition `edition`. */
function californiaEntry(edition: FinanceEdition | null): RegisteredFinanceAdapter {
  const balances = [
    {
      filerName: 'Controller, Fixture',
      officeText: 'CONTROLLER',
      endingBalanceCents: 500_000,
      reportDate: '2026-12-31',
      sourceUrl: CA_SOURCE,
    },
    {
      filerName: 'Other, Fixture',
      officeText: 'CONTROLLER',
      endingBalanceCents: 7_700,
      reportDate: '2026-12-31',
      sourceUrl: CA_SOURCE,
    },
  ];
  return {
    adapter: {
      id: CA_ADAPTER,
      state: 'CA',
      balances: () => listed(balances),
      registrations: () => listed([]),
    },
    resolveOffice: (text) => (text === 'CONTROLLER' ? CA_OFFICE : null),
    ensureEdition: () => Promise.resolve(edition),
  };
}

describe('s07-money with a second finance state', () => {
  it("a state finance adapter's edition comes from its entry", async () => {
    const { bucket } = await getTestBucket('data');
    await seedOutputs(bucket);
    await seedCalifornia(bucket);
    await storeEdition(bucket);
    // A good California output first, from an entry that has an edition.
    const first = runOf(bucket, REFUSED, 'money-ca-good');
    const good = await runStage(await stage([californiaEntry(CA_EDITION)]), first.ctx, 'all', {
      dryRun: false,
    });
    expect(good.exitCode).toBe(0);
    const before = await readStageMeta(bucket, 's07-money', 'CA');
    const beforeFacts = await facts(bucket, 'CA');
    expect(beforeFacts).toHaveLength(3);
    // Then the entry's edition function answers null.
    const second = runOf(bucket, REFUSED, 'money-ca-none');
    const run = await runStage(await stage([californiaEntry(null)]), second.ctx, 'all', {
      dryRun: false,
    });
    expect(run.exitCode).toBe(1);
    expect(run.summaries.map((s) => [s.state, s.status, s.failedChecks])).toEqual([
      ['CA', 'failed', ['finance_edition:CA']],
      ['NC', 'done', []],
      ['TX', 'done', []],
    ]);
    // California keeps its last good output.
    expect(await readStageMeta(bucket, 's07-money', 'CA')).toEqual(before);
    expect(await facts(bucket, 'CA')).toEqual(beforeFacts);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-money', 'CA', 'money-ca-none'),
      StageFailedSchema,
    );
    expect(failed?.checks.find((entry) => entry.name === 'finance_edition:CA')).toEqual({
      name: 'finance_edition:CA',
      passed: false,
      detail: 'no edition',
    });
    expect(
      second.lines.find((line) => line.parsed.event === 'finance.no_edition')?.parsed,
    ).toMatchObject({ adapter: CA_ADAPTER, state: 'CA' });
    // Texas is unaffected: its own entry's edition is the stored one.
    const texas = await readStageMeta(bucket, 's07-money', 'TX');
    expect(texas?.run_id).toBe('money-ca-none');
    expect(texas?.checks.find((entry) => entry.name === 'finance_edition:TX')?.passed).toBe(true);
    expect(texas?.datasets['tx-tec']?.edition).toBe(TODAY);
    expect((await facts(bucket, 'TX')).map((fact) => [fact.key, fact.field])).toEqual([
      [HOLDER, 'cash_on_hand_cents'],
      [HOLDER, 'cash_as_of'],
      [HOLDER, 'cash_source_url'],
    ]);
    expect(REFUSED.downloads()).toBe(0);
  });

  it("a state finance adapter's balances become cash facts", async () => {
    const { bucket } = await getTestBucket('data');
    await seedOutputs(bucket);
    await seedCalifornia(bucket);
    const { ctx, lines } = runOf(bucket, REFUSED, 'money-ca');
    const run = await runStage(await stage([californiaEntry(CA_EDITION)]), ctx, ['CA'], {
      dryRun: false,
    });
    expect(run.exitCode).toBe(0);
    const written = await facts(bucket, 'CA');
    expect(written.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      [CA_HOLDER, 'cash_on_hand_cents', 500_000],
      [CA_HOLDER, 'cash_as_of', '2026-12-31'],
      [CA_HOLDER, 'cash_source_url', CA_SOURCE],
    ]);
    for (const fact of written) {
      expect(fact.evidence.source_url).toBe(CA_SOURCE);
      expect(fact.evidence.quote).toBe(
        'Controller, Fixture | CONTROLLER | period ending 2026-12-31 | ending balance 5000.00',
      );
    }
    const meta = await readStageMeta(bucket, 's07-money', 'CA');
    // No edition record: the edition stands for its download date.
    expect(meta?.datasets[CA_ADAPTER]).toEqual({
      edition: '2027-02-27',
      downloaded_on: '2027-02-27',
      source_url: 'https://finance.example.test/export.zip',
    });
    expect(meta?.checks.find((entry) => entry.name === 'finance_edition:CA')).toEqual({
      name: 'finance_edition:CA',
      passed: true,
      detail: 'edition 2027-02-27',
    });
    const balances = meta?.checks.find((entry) => entry.name === 'finance_balances:CA');
    expect(balances?.passed).toBe(true);
    expect(JSON.parse(balances?.detail ?? '{}')).toEqual({
      matched: 1,
      unmatchedOffice: 0,
      unmatchedName: 1,
      ambiguous: 0,
    });
    expect(lines.find((line) => line.parsed.event === 'finance.done')?.parsed).toMatchObject({
      adapter: CA_ADAPTER,
      state: 'CA',
      balances: 2,
      matched: 1,
      unmatchedName: 1,
    });
  });
});
