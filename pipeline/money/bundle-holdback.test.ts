import { describe, expect, it } from 'vitest';
import { KindManifestSchema } from '@citizenrun/shared/kinds';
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
import { fundingFiles, writeBundleInputs } from './bundle-testing.ts';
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
  opts: { badBreakdown?: boolean } = {},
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
});
