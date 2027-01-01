import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { KIND_MANIFEST_MAX_BYTES, KindManifestSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { BUILD_ENV } from './build-testing.ts';
import {
  STATE_BREAKDOWNS_FILE,
  STATE_FILES,
  STATE_QUEUE_FILE,
  STATE_REPORT_FILE,
  STATE_STAGE,
} from './bundle-state.ts';
import { writeCategoryInputs } from './bundle-categories-testing.ts';
import { CATEGORY_PARTIALS_PREFIX } from './categories/partials.ts';
import {
  BULK_DATASETS,
  buildFiles,
  fundingFiles,
  writeBundleInputs,
  writeStageOutput,
} from './bundle-testing.ts';
import { runMoneyBundle } from './bundle.ts';
import { loadStateDonorTable } from './state/inputs.ts';
import {
  FAKE_LOCAL_SCOPE,
  fakeEntries,
  fakeLocalEntry,
  fakeLocalRepo,
  fakeRepo,
} from './state/__fixtures__/fake/zz-fake-adapter.ts';
import {
  writeFakeLocalInputs,
  writeFakeNicknames,
} from './state/__fixtures__/fake/zz-fake-stage.ts';
import { runMoneyState } from './state/run.ts';

const LOOSE = z.unknown();

async function writeBrokenStateScope(
  ctx: ReturnType<typeof createRunContext>,
  repo: string,
  state: string,
  opts: { badBreakdown?: boolean; schemaInvalidRow?: boolean } = {},
): Promise<void> {
  const table = loadStateDonorTable(repo, state);
  if (table === null) throw new Error(`no donor table for ${state}`);
  const module: StageModule = {
    id: STATE_STAGE,
    milestone: 16,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    async run(_ctx, _state, runOpts) {
      const files = [];
      for (const name of STATE_FILES) {
        const rows =
          name === 'money_scopes'
            ? [
                {
                  source_key: state,
                  scope: state,
                  topic_lines_live: false,
                  topics_matched_on: null,
                  cycles: [2026],
                  current_cycle: 2026,
                  through: '2026-12-20',
                  periods: [{ cycle: 2026, summary_through: '2026-12-20', spending_through: null }],
                  window_rule: 'two_year_dated',
                  rule_m: null,
                  official_hosts: ['cf.fixture.test'],
                  totals_as_filed: false,
                  state_site_url: 'https://cf.fixture.test/',
                  checked_at: '2026-12-20T12:00:00.000Z',
                },
              ]
            : name === 'money_person_cycles' && opts.schemaInvalidRow
              ? [
                  {
                    source_key: `${state}|schema-bad|2026`,
                    person_key: null,
                    scope: state,
                    cycle: 'not-a-number',
                    totals_agreement: 'agrees',
                    unexpected_extra_field: true,
                  },
                ]
              : name === 'money_person_cycles' && !opts.badBreakdown
                ? [
                    {
                      source_key: `${state}|bad-person|2026`,
                      person_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000099',
                      scope: state,
                      cycle: 2026,
                      election_key: null,
                      coverage: 'covered',
                      coverage_reason: null,
                      total_receipts_cents: 100_000,
                      second_source_cents: 100_000,
                      second_source_url: 'https://cf.fixture.test/report/1',
                      totals_agreement: 'conflict',
                      itemised_receipts_cents: 100_000,
                      unitemised_receipts_cents: 0,
                      contributions_from_people_cents: 100_000,
                      contributions_from_committees_cents: 0,
                      self_funding_cents: 0,
                      other_receipts_cents: 0,
                      form3l_lobbyist_cents: null,
                      form3l_lobbyist_count: null,
                      platform_totals: [],
                      committee_ids: [],
                      checked_at: '2026-12-20T12:00:00.000Z',
                    },
                  ]
                : [];
        files.push(await runOpts.out.writeRows(name, rows));
      }
      if (opts.badBreakdown) {
        files.push(
          await runOpts.out.writeRows(STATE_BREAKDOWNS_FILE, [
            {
              source_key: `cat|${state}|2026|person|missing-person|individuals`,
              scope: state,
              cycle: 2026,
              subject_kind: 'person',
              person_key: 'missing-person',
              entity_key: null,
              givers: 'individuals',
              base_cents: 1000,
              second_source_cents: null,
              agreement: 'no_second_source',
              lines: [],
              smaller_cents: null,
              smaller_includes_not_classified: false,
              not_classified_cents: 1000,
              withheld: null,
              scheme_version: '2026.1',
              checked_at: '2026-12-20T12:00:00.000Z',
            },
          ]),
        );
      }
      if (runOpts.out.writeJson === undefined) throw new Error('no JSON writer');
      files.push(await runOpts.out.writeJson(STATE_QUEUE_FILE, [], LOOSE));
      files.push(await runOpts.out.writeJson(STATE_REPORT_FILE, {}, LOOSE));
      return {
        files,
        checks: [
          {
            name: 'donor_table',
            passed: true,
            detail: `sha256=${table.sha256}; reviewed_on=${table.reviewedOn ?? ''}`,
          },
        ],
        datasets: {},
      };
    },
  };
  const result = await runStage(module, ctx, [state], { dryRun: false });
  if (result.exitCode !== 0) throw new Error('broken state scope failed to write');
}

describe('a money manifest above what the reader takes', { timeout: 60_000 }, () => {
  it('is refused before anything of the bundle is written', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-manifest-size' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    await writeFakeNicknames(ctx);
    // One dataset whose name alone is longer than the limit.
    await writeStageOutput(
      bucket,
      's07-money-bulk',
      {},
      {
        datasets: {
          ...BULK_DATASETS,
          [`openfec-bulk@${'a'.repeat(KIND_MANIFEST_MAX_BYTES)}`]: {
            edition: 'fixture',
            downloaded_on: '2026-12-01',
            source_url: 'https://fixture.example.test/data',
          },
        },
      },
    );
    const outcome = await runMoneyBundle(ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: fakeLocalRepo(),
    });
    expect(outcome.published).toBeNull();
    expect(outcome.result.checks.filter((check) => !check.passed)).toEqual([
      {
        name: 'manifest_too_large',
        passed: false,
        detail: expect.stringMatching(/^\d+ bytes; the loader reads 10000000$/) as string,
      },
    ]);
    expect(
      lines
        .map((line) => line.parsed)
        .find((entry) => entry['event'] === 'money.manifest_too_large'),
    ).toMatchObject({ level: 'error', limit: KIND_MANIFEST_MAX_BYTES });
    const written: string[] = [];
    for await (const info of bucket.list('bundles/')) written.push(info.key);
    expect(written.filter((key) => key.includes('money'))).toEqual([]);
  });
});

describe('money bundle per-scope state holdback', { timeout: 60_000 }, () => {
  it('holds back a failing state scope on money_gate_03 while publishing federal and clean scopes', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-holdback-g03' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    await writeFakeLocalInputs(ctx);
    await writeFakeNicknames(ctx);
    const repo = fakeLocalRepo();
    const clean = await runMoneyState(ctx, FAKE_LOCAL_SCOPE, {
      repoRoot: repo,
      adapters: [...fakeEntries(), fakeLocalEntry()],
    });
    expect(clean.outcome).toBe('written');
    await writeBrokenStateScope(ctx, repo, 'ZZ');

    const outcome = await runMoneyBundle(ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(outcome.published).toMatch(/-money$/);
    if (outcome.published === null) throw new Error('expected published money bundle');
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(outcome.published, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.scopes).toEqual(['federal', FAKE_LOCAL_SCOPE]);
    const heldLog = lines
      .map((l) => l.parsed)
      .find((entry) => entry['event'] === 'money.state_scope_held_back');
    expect(heldLog).toMatchObject({ state: 'ZZ' });
  });

  it('holds back a state scope failing money_gate_16 while publishing federal', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-holdback-g16' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    const repo = fakeRepo();
    await writeBrokenStateScope(ctx, repo, 'ZZ', { badBreakdown: true });

    const outcome = await runMoneyBundle(ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(outcome.published).toMatch(/-money$/);
    if (outcome.published === null) throw new Error('expected published money bundle');
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(outcome.published, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.scopes).toEqual(['federal']);
    const heldLog = lines
      .map((l) => l.parsed)
      .find((entry) => entry['event'] === 'money.state_scope_held_back');
    expect(heldLog).toMatchObject({
      state: 'ZZ',
      gates: expect.arrayContaining(['money_gate_16']),
    });
  });

  it('keeps last-good rows from the previous published bundle when a state fails a gate', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const firstCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-holdback-keep-1' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    await writeFakeLocalInputs(firstCtx);
    await writeFakeNicknames(firstCtx);
    const repo = fakeLocalRepo();
    const adapters = [...fakeEntries(), fakeLocalEntry()];
    const firstZz = await runMoneyState(firstCtx, 'ZZ', { repoRoot: repo, adapters });
    expect(firstZz.outcome).toBe('written');
    const firstLocal = await runMoneyState(firstCtx, FAKE_LOCAL_SCOPE, {
      repoRoot: repo,
      adapters,
    });
    expect(firstLocal.outcome).toBe('written');

    const first = await runMoneyBundle(firstCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(first.published).toMatch(/-money$/);
    if (first.published === null) throw new Error('expected first published bundle');

    const firstCyclesBytes = await bucket.getBytes(
      bucketKeys.bundleFile(first.published, 'money_person_cycles.ndjson.gz'),
    );
    if (firstCyclesBytes === null) throw new Error('expected first money_person_cycles');
    const firstZzCycles = gunzipSync(firstCyclesBytes)
      .toString('utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { scope: string; source_key: string })
      .filter((row) => row.scope === 'ZZ');
    expect(firstZzCycles.length).toBeGreaterThan(0);

    // Next run: ZZ fails money_gate_03 while federal and FAKE_LOCAL_SCOPE stay clean.
    const secondCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-holdback-keep-2' },
      now: new Date('2026-12-20T12:05:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBrokenStateScope(secondCtx, repo, 'ZZ');
    const second = await runMoneyBundle(secondCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(second.published).toMatch(/-money$/);
    if (second.published === null) throw new Error('expected second published bundle');
    const secondManifest = await bucket.getJson(
      bucketKeys.bundleFile(second.published, 'manifest.json'),
      KindManifestSchema,
    );
    expect(secondManifest?.scopes).toEqual(['federal', 'ZZ', FAKE_LOCAL_SCOPE]);
    const holdbackCheck = secondManifest?.checks.find((c) => c.name === 'state_scope_held_back');
    expect(holdbackCheck?.passed).toBe(true);
    expect(holdbackCheck?.detail).toContain('ZZ');
    expect(holdbackCheck?.detail).toContain(first.published);

    const secondCyclesBytes = await bucket.getBytes(
      bucketKeys.bundleFile(second.published, 'money_person_cycles.ndjson.gz'),
    );
    if (secondCyclesBytes === null) throw new Error('expected second money_person_cycles');
    const secondZzCycles = gunzipSync(secondCyclesBytes)
      .toString('utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { scope: string; source_key: string })
      .filter((row) => row.scope === 'ZZ');
    expect(secondZzCycles.map((row) => row.source_key)).toEqual(
      firstZzCycles.map((row) => row.source_key),
    );
    expect(secondZzCycles.some((row) => row.source_key === 'ZZ|bad-person|2026')).toBe(false);

    const heldLog = lines
      .map((l) => l.parsed)
      .find((entry) => entry['event'] === 'money.state_scope_held_back');
    expect(heldLog).toMatchObject({ state: 'ZZ', carriedFrom: first.published });
  });

  it('reads federal category partials at most once per cycle even when multiple states are evaluated during holdback', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-holdback-cache' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    await writeCategoryInputs(bucket);
    await writeFakeLocalInputs(ctx);
    await writeFakeNicknames(ctx);
    const repo = fakeLocalRepo();
    const clean = await runMoneyState(ctx, FAKE_LOCAL_SCOPE, {
      repoRoot: repo,
      adapters: [...fakeEntries(), fakeLocalEntry()],
    });
    expect(clean.outcome).toBe('written');
    await writeBrokenStateScope(ctx, repo, 'ZZ', { badBreakdown: true });

    const listSpy = vi.spyOn(bucket, 'list');
    const getStreamSpy = vi.spyOn(bucket, 'getStream');
    const outcome = await runMoneyBundle(ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(outcome.published).toMatch(/-money$/);
    const partialLists = listSpy.mock.calls.filter(([prefix]) =>
      prefix.startsWith(CATEGORY_PARTIALS_PREFIX),
    );
    const partialReads = getStreamSpy.mock.calls.filter(([key]) =>
      key.startsWith(CATEGORY_PARTIALS_PREFIX),
    );
    // Federal category partials must be scanned and read once per cycle, not once per scope check.
    expect(partialLists.length).toBe(1);
    expect(partialReads.length).toBe(2);
  });

  it('holds back a state with one schema-invalid row before prepare/encode and carries its previous slice', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const firstCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-schema-holdback-1' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    await writeFakeLocalInputs(firstCtx);
    await writeFakeNicknames(firstCtx);
    const repo = fakeLocalRepo();
    const adapters = [...fakeEntries(), fakeLocalEntry()];
    expect((await runMoneyState(firstCtx, 'ZZ', { repoRoot: repo, adapters })).outcome).toBe(
      'written',
    );
    expect(
      (await runMoneyState(firstCtx, FAKE_LOCAL_SCOPE, { repoRoot: repo, adapters })).outcome,
    ).toBe('written');

    const first = await runMoneyBundle(firstCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(first.published).toMatch(/-money$/);
    if (first.published === null) throw new Error('expected first published bundle');

    // Break ZZ with a malformed row whose types would fail schema parsing (and crash prepare).
    const secondCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-schema-holdback-2' },
      now: new Date('2026-12-20T12:05:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBrokenStateScope(secondCtx, repo, 'ZZ', { schemaInvalidRow: true });

    const second = await runMoneyBundle(secondCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(second.published).toMatch(/-money$/);
    if (second.published === null) throw new Error('expected second published bundle');

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(second.published, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.scopes).toEqual(['federal', 'ZZ', FAKE_LOCAL_SCOPE]);
    const heldLog = lines
      .map((l) => l.parsed)
      .find((entry) => entry['event'] === 'money.state_scope_held_back');
    expect(heldLog).toMatchObject({
      state: 'ZZ',
      gates: ['state_schema_valid'],
      carriedFrom: first.published,
    });
  });

  it('carries forward a state whose latest s07-money-state output is incomplete', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const firstCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-incomplete-1' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    await writeFakeLocalInputs(firstCtx);
    await writeFakeNicknames(firstCtx);
    const repo = fakeLocalRepo();
    const adapters = [...fakeEntries(), fakeLocalEntry()];
    expect((await runMoneyState(firstCtx, 'ZZ', { repoRoot: repo, adapters })).outcome).toBe(
      'written',
    );
    expect(
      (await runMoneyState(firstCtx, FAKE_LOCAL_SCOPE, { repoRoot: repo, adapters })).outcome,
    ).toBe('written');
    const first = await runMoneyBundle(firstCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(first.published).toMatch(/-money$/);
    if (first.published === null) throw new Error('expected first published bundle');

    // Corrupt ZZ's stage output so readStateInputsWithIncomplete flags it as state_output_incomplete.
    await bucket.delete([bucketKeys.stageOut(STATE_STAGE, 'ZZ', 'money_scopes.ndjson.gz')]);

    const secondCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-incomplete-2' },
      now: new Date('2026-12-20T12:05:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    const second = await runMoneyBundle(secondCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(second.published).toMatch(/-money$/);
    if (second.published === null) throw new Error('expected second published bundle');
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(second.published, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.scopes).toEqual(['federal', 'ZZ', FAKE_LOCAL_SCOPE]);
    const heldLog = lines
      .map((l) => l.parsed)
      .find((entry) => entry['event'] === 'money.state_scope_held_back');
    expect(heldLog).toMatchObject({
      state: 'ZZ',
      gates: ['state_output_incomplete'],
      carriedFrom: first.published,
    });
  });

  it('refuses a bad federal slice with no previous bundle, and falls back federal to last accepted rows when a previous bundle and healthy states exist', async () => {
    // 1. Without a previous bundle, federal validation refuses cleanly.
    const coldBucket = createMemoryBucket();
    const { log: coldLog } = captureLogger();
    const coldCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-federal-cold' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket: coldBucket,
      fetcher: NO_FETCHER,
      log: coldLog,
    });
    await writeBundleInputs(coldBucket, {
      files: {
        money_receipts: buildFiles({ nn: '06', file: 'money_receipts' })['money_receipts'] ?? [],
      },
    });
    await writeFakeLocalInputs(coldCtx);
    await writeFakeNicknames(coldCtx);
    const repo = fakeLocalRepo();
    const adapters = [...fakeEntries(), fakeLocalEntry()];
    expect(
      (await runMoneyState(coldCtx, FAKE_LOCAL_SCOPE, { repoRoot: repo, adapters })).outcome,
    ).toBe('written');
    const coldOutcome = await runMoneyBundle(coldCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(coldOutcome.published).toBeNull();
    expect(coldOutcome.result.checks.filter((c) => !c.passed).map((c) => c.name)).toContain(
      'money_gate_06',
    );

    // 2. With a previous published bundle and a healthy state, federal falls back to last accepted rows.
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const firstCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-federal-fallback-1' },
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeBundleInputs(bucket);
    await writeFakeLocalInputs(firstCtx);
    await writeFakeNicknames(firstCtx);
    expect(
      (await runMoneyState(firstCtx, FAKE_LOCAL_SCOPE, { repoRoot: repo, adapters })).outcome,
    ).toBe('written');
    const first = await runMoneyBundle(firstCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(first.published).toMatch(/-money$/);
    if (first.published === null) throw new Error('expected first published bundle');

    // Now break the federal output while keeping the healthy state scope.
    await writeBundleInputs(bucket, {
      files: {
        money_receipts: buildFiles({ nn: '06', file: 'money_receipts' })['money_receipts'] ?? [],
      },
    });
    const secondCtx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-federal-fallback-2' },
      now: new Date('2026-12-20T12:05:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    const second = await runMoneyBundle(secondCtx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      repoRoot: repo,
    });
    expect(second.published).toMatch(/-money$/);
    if (second.published === null) throw new Error('expected second published bundle');
    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(second.published, 'manifest.json'),
      KindManifestSchema,
    );
    expect(manifest?.scopes).toEqual(['federal', FAKE_LOCAL_SCOPE]);
    const federalCheck = manifest?.checks.find((c) => c.name === 'federal_scope_held_back');
    expect(federalCheck?.passed).toBe(true);
    expect(federalCheck?.detail).toContain(first.published);
    const federalLog = lines
      .map((l) => l.parsed)
      .find((entry) => entry['event'] === 'money.federal_scope_held_back');
    expect(federalLog).toMatchObject({
      gates: expect.arrayContaining(['money_gate_06']),
      carriedFrom: first.published,
    });
  });
});
