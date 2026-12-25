import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BFinanceFilerLinkSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  KindManifestSchema,
} from '@citizenrun/shared/kinds';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../bundle/files.ts';
import { bucketKeys, equalTreatmentKey, isPrivateKey } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import {
  NO_FETCHER,
  StageMetaSchema,
  createRunContext,
  readStageMeta,
  readStageRows,
} from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../../testing/setup.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { runMoneyBundle } from '../bundle.ts';
import type { MoneyBundleOutcome } from '../bundle.ts';
import {
  BULK_DATASETS,
  fixtureRows,
  fundingFiles,
  ndjsonGz,
  publishLastBundle,
  topicFiles,
  writeBundleInputs,
} from '../bundle-testing.ts';
import { builtFiling, rawContext } from '../raw-testing.ts';
import { fakeEntries, fakeRepo } from './__fixtures__/fake/zz-fake-adapter.ts';
import { writeFakeNicknames, writeFakeStageInputs } from './__fixtures__/fake/zz-fake-stage.ts';
import { runMoneyState } from './run.ts';

// The state scopes of money-bundle, end to end in the test bucket only (never the home): the
// federal passing set as the s07-funding output, the fake adapter's ZZ and LA runs, then the bundle.

const VERSION = '20261204T120000Z-money';
const STATE_NOW = '2026-06-01T12:00:00.000Z';
const STAGE = 's07-money-state';
const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 'state-bundle');

const ZZ_ANDREW = 'openstates:ocd-person/zz-fixture-0001';
const ZZ_EVAN = 'filing:zz-sos:evan-fixturely';
const ZZ_ANDREW_LINK = `${ZZ_ANDREW}|ZZ:ZZ-F-100|2026`;
const ZZ_2024_ROW = 'ZZ:2024:ZZ-F-200:state:ZZ:fixture-teachers-union:state_direct';
const STATE_REPORT_ID = '00000000-0000-4000-8000-000000000901';
const FEDERAL_REPORT_ID = '00000000-0000-4000-8000-000000000001';

const dirs: string[] = [];
const LOOSE = z.record(z.string(), z.unknown());

beforeEach(async () => {
  await resetStorage();
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'state-bundle-'));
  dirs.push(dir);
  return dir;
}

/** A copy of the fake repository root with one state's donor table rewritten. */
function repoWith(state: 'ZZ' | 'LA', edit: (text: string) => string): string {
  const root = tempDir();
  cpSync(fakeRepo(), root, { recursive: true });
  const path = join(root, 'data', 'funding', 'states', state, 'donors.yaml');
  writeFileSync(path, edit(readFileSync(path, 'utf8')));
  return root;
}

/** Runs the fake adapter's ZZ and LA scopes into the bucket, from `repo` (the fake root by default). */
async function runStates(bucket: DataBucket, repo = fakeRepo()): Promise<void> {
  const { log } = captureLogger();
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date(STATE_NOW),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  for (const state of ['ZZ', 'LA'] as const) {
    await writeFakeStageInputs(ctx, state);
  }
  await writeFakeNicknames(ctx);
  for (const state of ['ZZ', 'LA'] as const) {
    const result = await runMoneyState(ctx, state, { repoRoot: repo, adapters: fakeEntries() });
    if (result.outcome !== 'written') {
      throw new Error(`the fake ${state} run was not written`);
    }
  }
}

type Variant = {
  gate: string;
  state: 'ZZ' | 'LA';
  file: string;
  row: string;
  set: Record<string, unknown>;
};

function variant(name: string): Variant {
  return JSON.parse(readFileSync(join(FIXTURES, `zz-variant-${name}.json`), 'utf8')) as Variant;
}

/** Applies a variant to the state run's output: the row's fields set, the file and `_meta.json` rewritten. */
async function applyVariant(bucket: DataBucket, patch: Variant): Promise<void> {
  const rows: Record<string, unknown>[] = [];
  for await (const row of readStageRows(bucket, STAGE, patch.state, patch.file, LOOSE)) {
    rows.push(row['source_key'] === patch.row ? { ...row, ...patch.set } : row);
  }
  if (!rows.some((row) => row['source_key'] === patch.row)) {
    throw new Error(`the variant's row is not in ${patch.file}`);
  }
  const bytes = encodeNdjsonGz(rows);
  await bucket.putBytes(
    bucketKeys.stageOut(STAGE, patch.state, `${patch.file}.ndjson.gz`),
    bytes,
    'application/gzip',
  );
  const meta = await readStageMeta(bucket, STAGE, patch.state);
  if (meta === null) throw new Error('no state output');
  await bucket.putJson(
    bucketKeys.stageMeta(STAGE, patch.state),
    {
      ...meta,
      files: meta.files.map((file) =>
        file.name === patch.file ? { ...file, sha256: sha256Hex(bytes) } : file,
      ),
    },
    StageMetaSchema,
  );
}

/** The worker's exports as a local folder: the fixture reports and overrides gzipped where the reader looks. */
async function exportsDir(opts: { reports?: boolean; overrides?: boolean }): Promise<string> {
  const dir = tempDir();
  if (opts.reports === true) {
    await mkdir(join(dir, 'record-reports', '2026-12-02'), { recursive: true });
    await writeFile(
      join(dir, 'record-reports', '2026-12-02', 'export-1.ndjson.gz'),
      ndjsonGz(rowsOf('zz-record-reports.ndjson')),
    );
  }
  if (opts.overrides === true) {
    await mkdir(join(dir, 'record-overrides'), { recursive: true });
    await writeFile(
      join(dir, 'record-overrides', 'current.ndjson.gz'),
      ndjsonGz(rowsOf('zz-record-overrides.ndjson')),
    );
  }
  return dir;
}

function rowsOf(file: string): unknown[] {
  return readFileSync(join(FIXTURES, file), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as unknown);
}

/** C99999101's filing 1000001 as the FEC posted it, for the federal report's check. */
const FILING_1000001 = builtFiling({
  committee: 'C99999101',
  from: '20260701',
  through: '20260930',
  line23: '6000.00',
  rows: [
    { amount: '4000.00', date: '20260801', recipient: 'C99999201' },
    { amount: '2000.00', date: '20260815', recipient: 'C99999201' },
  ],
});

async function bundle(
  bucket: DataBucket,
  opts: { repoRoot?: string; exportsDir?: string | null; artifactDir?: string | null } = {},
): Promise<{
  outcome: MoneyBundleOutcome;
  events: (event: string) => Record<string, unknown>[];
  requests: () => string[];
}> {
  const made = await rawContext(bucket, new Map([[1000001, FILING_1000001]]));
  const outcome = await runMoneyBundle(made.ctx, {
    exportsDir: opts.exportsDir ?? null,
    artifactDir: opts.artifactDir ?? null,
    files: fundingFiles(),
    repoRoot: opts.repoRoot ?? fakeRepo(),
  });
  return {
    outcome,
    events: (event) => made.events().filter((line) => line['event'] === event),
    requests: made.requests,
  };
}

async function setUp(
  bucket: DataBucket,
  opts: { federalLive?: boolean; closedLists?: boolean } = {},
): Promise<void> {
  const federal = fixtureRows('pass', 'money_scopes').map((row) => ({
    ...row,
    topic_lines_live: opts.federalLive === true,
  }));
  await writeBundleInputs(bucket, {
    files: {
      money_scopes: federal,
      ...(opts.closedLists === true
        ? { issue_money_lists: topicFiles({ lists: 'closed' }).issue_money_lists ?? [] }
        : {}),
    },
  });
  await runStates(bucket);
}

async function bundleRows<T>(
  bucket: DataBucket,
  name: string,
  schema: z.ZodType<T>,
  version = VERSION,
): Promise<T[]> {
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, `${name}.ndjson.gz`));
  if (bytes === null) throw new Error(`no ${name}`);
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => schema.parse(JSON.parse(line)));
}

async function manifest(bucket: DataBucket) {
  const value = await bucket.getJson(
    bucketKeys.bundleFile(VERSION, 'manifest.json'),
    KindManifestSchema,
  );
  if (value === null) throw new Error('no manifest');
  return value;
}

async function keysOf(bucket: DataBucket, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) out.push(info.key);
  return out.sort();
}

const failedNames = (outcome: MoneyBundleOutcome) =>
  outcome.result.checks.filter((check) => !check.passed).map((check) => check.name);

const GATES_1_TO_13 = Array.from(
  { length: 13 },
  (_, i) => `money_gate_${String(i + 1).padStart(2, '0')}`,
);

describe('money-bundle with state scopes', { timeout: 120_000 }, () => {
  it('a state scope built from the fake adapter publishes with money_gate_01 to money_gate_13 passed and scopes federal, LA, ZZ', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    const { outcome } = await bundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.published).toBe(VERSION);
    const checks = new Map(outcome.result.checks.map((check) => [check.name, check.passed]));
    for (const gate of GATES_1_TO_13) expect(checks.get(gate), gate).toBe(true);
    const published = await manifest(bucket);
    expect(published.scopes).toEqual(['federal', 'LA', 'ZZ']);
    const scopes = await bundleRows(bucket, 'money_scopes', BMoneyScopeSchema);
    expect(scopes.map((s) => s.scope).sort()).toEqual(['LA', 'ZZ', 'federal']);
    expect(scopes.filter((s) => s.scope !== 'federal').every((s) => !s.topic_lines_live)).toBe(
      true,
    );
  });

  it('every state row parses with its B- schema, with source_files null and filer_status complete, and the bundle holds no money_filers or money_filings row for a state donor', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    expect((await bundle(bucket)).outcome.published).toBe(VERSION);
    const receipts = await bundleRows(bucket, 'money_receipts', BMoneyReceiptSchema);
    const state = receipts.filter((r) => r.scope !== 'federal');
    expect(state.map((r) => r.source_key)).toEqual([
      'LA:2023:LA-1:state:LA:fixture-energy-council:state_direct',
      ZZ_2024_ROW,
      'ZZ:2026:ZZ-F-100:state:ZZ:fixture-builders-association:state_direct',
      'ZZ:2026:ZZ-F-100:state:ZZ:fixture-builders-association:state_ie:support',
      'ZZ:2026:ZZ-F-100:state:ZZ:fixture-party-caucus:state_direct',
    ]);
    expect(state.every((r) => r.source_files === null && r.filer_status === 'complete')).toBe(true);
    const entities = await bundleRows(bucket, 'donor_entities', BDonorEntitySchema);
    const stateDonors = entities.filter((e) => e.source_key.startsWith('state:'));
    expect(stateDonors.length).toBeGreaterThan(0);
    const names = await bundleRows(bucket, 'donor_entity_names', BDonorEntityNameSchema);
    expect(names.some((n) => n.entity_key.startsWith('state:'))).toBe(true);
    const links = await bundleRows(bucket, 'finance_filer_links', BFinanceFilerLinkSchema);
    expect(
      links
        .filter((l) => l.filer_kind === 'state_filer')
        .map((l) => l.scope)
        .sort(),
    ).toEqual(['LA', 'ZZ', 'ZZ', 'ZZ']);
    const cycles = await bundleRows(bucket, 'money_person_cycles', BMoneyPersonCycleSchema);
    expect(cycles.some((c) => c.scope === 'ZZ')).toBe(true);
    const filers = await bundleRows(bucket, 'money_filers', LOOSE);
    expect(filers.some((f) => String(f['entity_key']).startsWith('state:'))).toBe(false);
    const filings = await bundleRows(bucket, 'money_filings', LOOSE);
    const federalFilings = fixtureRows('pass', 'filing_facts').length;
    expect(filings.length).toBeLessThanOrEqual(federalFilings);
    expect(JSON.stringify(filings)).not.toContain('state:');
  });

  it("LA's name-matched rows carry matched_by_name and its scope totals_as_filed", async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    expect((await bundle(bucket)).outcome.published).toBe(VERSION);
    const receipts = await bundleRows(bucket, 'money_receipts', BMoneyReceiptSchema);
    const inScope = (scope: string) => receipts.filter((r) => r.scope === scope);
    const la = inScope('LA');
    expect(la.length).toBe(1);
    expect(la.every((r) => r.matched_by_name)).toBe(true);
    const others = receipts.filter((r) => !la.includes(r));
    expect(others.some((r) => r.matched_by_name)).toBe(false);
    const scopes = await bundleRows(bucket, 'money_scopes', BMoneyScopeSchema);
    const scopeRow = (scope: string) => scopes.find((s) => s.scope === scope);
    expect(scopeRow('LA')?.totals_as_filed).toBe(true);
    expect(scopeRow('ZZ')?.totals_as_filed).toBe(false);
  });

  it('a name_match row with matched_by_name false holds back that state with money_gate_01 and publishes the clean scopes', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    await applyVariant(bucket, variant('gate01-name-match-unflagged'));
    const { outcome, events } = await bundle(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(failedNames(outcome)).toEqual([]);
    expect((await manifest(bucket)).scopes).toEqual(['federal', 'ZZ']);
    expect(events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'LA', gates: ['money_gate_01'] }),
    ]);
  });

  it('a state_rule row with matched_by_name true holds back that state with money_gate_01 and publishes the clean scopes', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    await applyVariant(bucket, variant('gate01-state-rule-flagged'));
    const { outcome, events } = await bundle(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(failedNames(outcome)).toEqual([]);
    expect((await manifest(bucket)).scopes).toEqual(['federal', 'ZZ']);
    expect(events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'LA', gates: ['money_gate_01'] }),
    ]);
  });

  it("a state row whose source_url host is not in its scope's official_hosts holds back that state with money_gate_01", async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    await applyVariant(bucket, variant('gate01-off-host'));
    const { outcome, events } = await bundle(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(failedNames(outcome)).toEqual([]);
    expect((await manifest(bucket)).scopes).toEqual(['federal', 'LA']);
    expect(events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'ZZ', gates: ['money_gate_01'] }),
    ]);
  });

  it('a state row with filer_status partial holds back that state with money_gate_02', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    await applyVariant(bucket, variant('gate02-partial'));
    const { outcome, events } = await bundle(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(failedNames(outcome)).toEqual([]);
    expect((await manifest(bucket)).scopes).toEqual(['federal', 'LA']);
    expect(events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'ZZ', gates: ['money_gate_02'] }),
    ]);
  });

  it('a state receipt whose person has no person cycle of its scope and cycle holds back that state with money_gate_12', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    await applyVariant(bucket, variant('gate12-no-person-cycle'));
    const { outcome, events } = await bundle(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(failedNames(outcome)).toEqual([]);
    expect((await manifest(bucket)).scopes).toEqual(['federal', 'LA']);
    expect(events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'ZZ', gates: ['money_gate_12'] }),
    ]);
  });

  it('a state scope with topic_lines_live true and no topics_matched_on holds back that state with money_gate_11, and so does one with topics_matched_on while the federal scope is not live', async () => {
    const live = await getTestBucket('data');
    await setUp(live.bucket, { federalLive: true, closedLists: true });
    expect((await bundle(live.bucket)).outcome.published).toBe(VERSION);
    await resetStorage();
    await setUp(live.bucket, { federalLive: true, closedLists: true });
    await applyVariant(live.bucket, variant('gate11-live-unmatched'));
    const unmatched = await bundle(live.bucket);
    expect(unmatched.outcome.published).toBe(VERSION);
    expect(failedNames(unmatched.outcome)).toEqual([]);
    expect((await manifest(live.bucket)).scopes).toEqual(['federal', 'LA']);
    expect(unmatched.events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'ZZ', gates: ['money_gate_11'] }),
    ]);

    await resetStorage();
    await setUp(live.bucket, { federalLive: false, closedLists: true });
    await applyVariant(live.bucket, variant('gate11-live-federal-off'));
    const federalOff = await bundle(live.bucket);
    expect(federalOff.outcome.published).toBe(VERSION);
    expect(failedNames(federalOff.outcome)).toEqual([]);
    expect((await manifest(live.bucket)).scopes).toEqual(['federal', 'LA']);
    expect(federalOff.events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'ZZ', gates: ['money_gate_11'] }),
    ]);
  });

  it('a state whose table has lost reviewed_on is left out, and one whose table changed since its run is left out with state_stale_table', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    const unreviewed = repoWith('ZZ', (text) =>
      text.replace(/^reviewed_on: .*$/m, 'reviewed_on: null'),
    );
    const lost = await bundle(bucket, { repoRoot: unreviewed });
    expect(lost.outcome.published).toBe(VERSION);
    expect(lost.events('money_bundle.state_skipped')).toEqual([
      expect.objectContaining({ state: 'ZZ', reason: 'state_table_unreviewed' }),
    ]);
    expect((await manifest(bucket)).scopes).toEqual(['federal', 'LA']);
    const scopes = await bundleRows(bucket, 'money_scopes', BMoneyScopeSchema);
    expect(scopes.some((s) => s.scope === 'ZZ')).toBe(false);
    const receipts = await bundleRows(bucket, 'money_receipts', BMoneyReceiptSchema);
    expect(receipts.some((r) => r.scope === 'ZZ')).toBe(false);

    await resetStorage();
    await setUp(bucket);
    const changed = repoWith('ZZ', (text) =>
      text.replace('Fixture Teachers Union\n', 'Fixture Teachers Union of ZZ\n'),
    );
    const stale = await bundle(bucket, { repoRoot: changed });
    expect(stale.outcome.published).toBe(VERSION);
    expect(stale.events('money_bundle.state_skipped')).toEqual([
      expect.objectContaining({ state: 'ZZ', reason: 'state_stale_table' }),
    ]);
    expect((await manifest(bucket)).scopes).toEqual(['federal', 'LA']);
  });

  it("the manifest's datasets list the fake adapter's datasets and ATTRIBUTION.md carries the agency line of each", async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    expect((await bundle(bucket)).outcome.published).toBe(VERSION);
    const published = await manifest(bucket);
    expect(published.datasets['wa-pdc-contributions']).toEqual({
      edition: 'fixture',
      downloaded_on: '2026-05-01',
      source_url: 'https://fixture.example/data',
    });
    for (const id of Object.keys(BULK_DATASETS)) expect(published.datasets[id]).toBeDefined();
    const attribution = Buffer.from(
      (await bucket.getBytes(bucketKeys.bundleFile(VERSION, 'ATTRIBUTION.md'))) ?? [],
    ).toString('utf8');
    expect(attribution).toContain(
      '- Washington State Public Disclosure Commission. Washington PDC contributions (kv7h-kjye), edition fixture, downloaded 2026-05-01.',
    );
    expect(attribution).toContain('- Federal Election Commission');
  });

  it('the state queue and report are copied to reports/funding/<version>/queues/state-links-ZZ.json and state-ZZ.json even when a state scope is held back', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    await applyVariant(bucket, variant('gate02-partial'));
    const { outcome, events } = await bundle(bucket);
    expect(outcome.published).toBe(VERSION);
    expect(events('money.state_scope_held_back')).toEqual([
      expect.objectContaining({ state: 'ZZ', gates: ['money_gate_02'] }),
    ]);
    for (const state of ['ZZ', 'LA']) {
      for (const [path, file] of [
        [`queues/state-links-${state}.json`, 'queue-state-links.json'],
        [`state-${state}.json`, 'report-state.json'],
      ] as const) {
        const copied = await bucket.getBytes(bucketKeys.fundingReportKey(VERSION, path));
        const source = await bucket.getBytes(bucketKeys.stageOut(STAGE, state, file));
        expect(copied, path).not.toBeNull();
        expect(Buffer.from(copied ?? []).equals(Buffer.from(source ?? [1])), path).toBe(true);
      }
    }
  });

  it('the same inputs twice give byte-identical files', async () => {
    const { bucket: a } = await getTestBucket('data');
    const { bucket: b } = await getTestBucket('target');
    await setUp(a);
    await setUp(b);
    expect((await bundle(a)).outcome.published).toBe(VERSION);
    expect((await bundle(b)).outcome.published).toBe(VERSION);
    const keys = await keysOf(a, `bundles/${VERSION}/`);
    expect(keys.length).toBeGreaterThan(10);
    expect(await keysOf(b, `bundles/${VERSION}/`)).toEqual(keys);
    for (const key of [...keys, equalTreatmentKey(VERSION)]) {
      const left = Buffer.from((await a.getBytes(key)) ?? []);
      const right = Buffer.from((await b.getBytes(key)) ?? []);
      expect(left.equals(right), key).toBe(true);
    }
  });

  it("a finance_link withdraw on a ZZ race candidate's link removes the link and its rows and makes the race's other candidates race_pending", async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    const { outcome } = await bundle(bucket, { exportsDir: await exportsDir({ overrides: true }) });
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.published).toBe(VERSION);
    const links = await bundleRows(bucket, 'finance_filer_links', BFinanceFilerLinkSchema);
    expect(links.some((l) => l.source_key === ZZ_ANDREW_LINK)).toBe(false);
    expect(links.some((l) => l.person_key === ZZ_EVAN)).toBe(true);
    const receipts = await bundleRows(bucket, 'money_receipts', BMoneyReceiptSchema);
    expect(receipts.filter((r) => r.state_filer_id === 'ZZ-F-100')).toEqual([]);
    expect(receipts.some((r) => r.source_key === ZZ_2024_ROW)).toBe(true);
    const cycles = await bundleRows(bucket, 'money_person_cycles', BMoneyPersonCycleSchema);
    const race = (person: string) => cycles.find((c) => c.source_key === `${person}|ZZ|2026`);
    expect(race(ZZ_ANDREW)).toMatchObject({
      coverage: 'race_pending',
      linked_committees: [],
      total_receipts_cents: null,
    });
    expect(race(ZZ_EVAN)?.coverage).toBe('race_pending');
    expect(race(ZZ_EVAN)?.election_key).toBe(race(ZZ_ANDREW)?.election_key);
    const resolutions = await bundleRows(bucket, 'override_resolutions', LOOSE);
    expect(resolutions).toEqual([
      expect.objectContaining({ target_key: ZZ_ANDREW_LINK, source: 'bucket' }),
    ]);
  });

  it('a report on a state row gets no resolution row and nothing is fetched, while the federal report is resolved as before', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    const { outcome, requests } = await bundle(bucket, {
      exportsDir: await exportsDir({ reports: true }),
    });
    expect(outcome.published).toBe(VERSION);
    const resolutions = await bundleRows(bucket, 'record_report_resolutions', LOOSE);
    expect(resolutions.map((r) => r['report_id'])).toEqual([FEDERAL_REPORT_ID]);
    expect(resolutions[0]).toMatchObject({
      source_check: 'source_differs',
      result: 'not_supported',
    });
    expect(JSON.stringify(resolutions)).not.toContain(STATE_REPORT_ID);
    expect(requests().filter((url) => url.includes('fixture.example'))).toEqual([]);
    expect(requests().filter((url) => !url.endsWith('/robots.txt'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/1000001.fec',
    ]);
    const counts = JSON.parse(
      Buffer.from(
        (await bucket.getBytes(bucketKeys.fundingReportKey(VERSION, 'disputes.json'))) ?? [],
      ).toString('utf8'),
    ) as Record<string, number>;
    expect(counts['state_target_unchecked']).toBe(1);
  });

  it("a fall of a state scope's closed cycle publishes with money_gate_14 passed and hold_expected true", async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    // The previous bundle held the closed cycle's row and one more of that scope and cycle.
    const staged = [];
    for await (const row of readStageRows(
      bucket,
      STAGE,
      'ZZ',
      'money_receipts',
      BMoneyReceiptSchema,
    )) {
      if (row.source_key === ZZ_2024_ROW) staged.push(row);
    }
    const [closed] = staged;
    if (closed === undefined) throw new Error('no closed-cycle fixture row');
    const other = {
      ...closed,
      source_key: 'ZZ:2024:ZZ-F-200:state:ZZ:fixture-builders-association:state_direct',
      entity_key: 'state:ZZ:fixture-builders-association',
    };
    await publishLastBundle(bucket, [...fixtureRows('last', 'money_receipts'), closed, other]);
    const { outcome } = await bundle(bucket);
    expect(failedNames(outcome)).toEqual([]);
    expect(outcome.published).toBe(VERSION);
    const gate = outcome.result.checks.find((c) => c.name === 'money_gate_14');
    expect(gate?.passed).toBe(true);
    const detail = JSON.parse(gate?.detail ?? '{}') as {
      hold_expected: boolean;
      cycles: { scope: string; cycle: number; staged: number; previous: number }[];
    };
    expect(detail.hold_expected).toBe(true);
    expect(detail.cycles).toContainEqual({
      scope: 'ZZ',
      cycle: 2024,
      staged: 1,
      previous: 2,
      hold_expected: true,
    });
  });

  it("a state donor's reviewed name decided after the previous bundle is logged owner_review", async () => {
    const { bucket } = await getTestBucket('data');
    const decided = repoWith('ZZ', (text) =>
      text.replace(
        'name: Fixture Teachers Union\n    spellings: [FIXTURE TEACHERS UNION]\n    decided_on: 2026-05-01',
        'name: Fixture Teachers Union\n    spellings: [FIXTURE TEACHERS UNION]\n    decided_on: 2026-12-01',
      ),
    );
    await writeBundleInputs(bucket);
    await runStates(bucket, decided);
    await publishLastBundle(bucket);
    expect((await bundle(bucket, { repoRoot: decided })).outcome.published).toBe(VERSION);
    const changes = await bundleRows(bucket, 'label_changes', LOOSE);
    const reasonOf = (key: string) =>
      changes.find(
        (c) => c['subject_type'] === 'entity_display_name' && c['subject_key'] === key,
      )?.['reason'];
    expect(reasonOf('state:ZZ:fixture-teachers-union')).toBe('owner_review');
    expect(reasonOf('state:ZZ:fixture-builders-association')).toBe('source_correction');
  });

  it('nothing is written under a private prefix and the artifact folder holds no private key', async () => {
    const { bucket } = await getTestBucket('data');
    await setUp(bucket);
    const before = new Set(await keysOf(bucket));
    const artifact = tempDir();
    expect((await bundle(bucket, { artifactDir: artifact })).outcome.published).toBe(VERSION);
    const added = (await keysOf(bucket)).filter((key) => !before.has(key));
    // The one private object a money bundle writes is the owner's equal-treatment copy, which
    // holds topic lists only: no state row reaches it.
    expect(added.filter((key) => isPrivateKey(key))).toEqual([equalTreatmentKey(VERSION)]);
    const ownerCopy = Buffer.from((await bucket.getBytes(equalTreatmentKey(VERSION))) ?? []);
    expect(ownerCopy.toString('utf8')).not.toContain('state:');
    for (const key of added.filter((k) => !isPrivateKey(k))) {
      expect(
        key.startsWith(`bundles/${VERSION}/`) ||
          key.startsWith(`reports/funding/${VERSION}/`) ||
          key.startsWith('bundles/index/') ||
          key.startsWith('pipeline-state/funding/'),
        key,
      ).toBe(true);
    }
    const files: string[] = [];
    for (const entry of await readdir(artifact, { recursive: true })) {
      if ((await stat(join(artifact, entry))).isFile()) files.push(entry.split('\\').join('/'));
    }
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(isPrivateKey(file), file).toBe(false);
      expect(file === 'promote.json' || file.startsWith(`bundles/${VERSION}/`), file).toBe(true);
    }
    expect(readdirSync(artifact)).not.toContain('funding-private');
  });
});
