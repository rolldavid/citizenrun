import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { withCategorySplit } from './bundle-categories.ts';
import { emptyMoneyRows } from './bundle-rows.ts';
import type { MoneyRows } from './bundle-rows.ts';
import {
  STATE_FILES,
  STATE_QUEUE_FILE,
  STATE_REPORT_FILE,
  STATE_STAGE,
  predatesTotalsCheck,
  readStateInputs,
  stateInputHashes,
  stateReportPaths,
  withStateRows,
  withStateTotalsCheck,
} from './bundle-state.ts';
import { LastBundleSchema } from './bundle.ts';
import { BUILD_ENV } from './build-testing.ts';
import { gate08, personalDataCheck } from './gates.ts';
import type { GateResult } from './gates.ts';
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

type PersonCycle = MoneyRows['money_person_cycles'][number];

/** The fields the totals-check clause reads; every other field of a person cycle is irrelevant here. */
function cycle(
  key: string,
  scope: string,
  totals: {
    rows: number | null;
    second: number | null;
    stored: 'agrees' | 'conflict' | 'no_second_source' | null;
  },
): PersonCycle {
  return {
    source_key: key,
    scope,
    total_receipts_cents: totals.rows,
    second_source_cents: totals.second,
    second_source_url: totals.second === null ? null : 'https://fixture.example/report/R1',
    totals_agreement: totals.stored,
  } as unknown as PersonCycle; // a partial row: the clause reads these six fields only
}

const GATES: GateResult[] = [
  { name: 'money_gate_02', passed: true, detail: 'checked 4 rows' },
  { name: 'money_gate_03', passed: true, detail: 'checked 2 rows' },
  { name: 'money_gate_04', passed: true, detail: 'checked 4 rows' },
];

describe("money_gate_03's state totals-check clause (D-944)", () => {
  it('passes a state person cycle whose stored agreement is what L-money-agreement gives', () => {
    const checks = withStateTotalsCheck(GATES, [
      cycle('US|a', 'federal', { rows: 100, second: null, stored: null }),
      cycle('ZZ|a', 'ZZ', { rows: 100_000, second: 100_050, stored: 'agrees' }),
      cycle('ZZ|b', 'ZZ', { rows: 100_000, second: 101_000, stored: 'conflict' }),
      cycle('ZZ|c', 'ZZ', { rows: null, second: null, stored: 'no_second_source' }),
      cycle('ZZ|d', 'ZZ', { rows: 5_000, second: null, stored: 'no_second_source' }),
    ]);
    expect(checks.map((c) => [c.name, c.passed])).toEqual([
      ['money_gate_02', true],
      ['money_gate_03', true],
      ['money_gate_04', true],
    ]);
    expect(checks[1]?.detail).toBe('checked 2 rows; totals check: checked 4 state person cycles');
    expect(checks[0]).toBe(GATES[0]);
  });

  it('fails money_gate_03 for a stored agreement that is not the computed one, or none, naming keys only', () => {
    const checks = withStateTotalsCheck(GATES, [
      cycle('ZZ|a', 'ZZ', { rows: 100_000, second: 101_000, stored: 'agrees' }),
      cycle('ZZ|b', 'ZZ', { rows: 100_000, second: 100_000, stored: 'conflict' }),
      cycle('ZZ|c', 'ZZ', { rows: 100_000, second: null, stored: null }),
      cycle('ZZ|d', 'ZZ', { rows: 100_000, second: 100_000, stored: 'agrees' }),
    ]);
    const gate = checks.find((c) => c.name === 'money_gate_03');
    expect(gate?.passed).toBe(false);
    expect(gate?.detail).toBe('checked 2 rows; totals check: 3 failing of 4: ZZ|a, ZZ|b, ZZ|c');
    expect(gate?.detail).not.toContain('100000');
    // A gate that already failed stays failed.
    const failedBefore = withStateTotalsCheck(
      [{ name: 'money_gate_03', passed: false, detail: '1 failing of 2: C1|2026' }],
      [cycle('ZZ|d', 'ZZ', { rows: 1, second: 1, stored: 'agrees' })],
    );
    expect(failedBefore[0]?.passed).toBe(false);
  });

  it('leaves a bundle with no state person cycle as checkMoneyGates wrote it', () => {
    const checks = withStateTotalsCheck(GATES, [
      cycle('US|a', 'federal', { rows: 100, second: null, stored: null }),
    ]);
    expect(checks).toEqual(GATES);
  });

  it("copies a state's agreement queue to queues/state-<ST>-agreement.json", () => {
    expect(stateReportPaths('ZZ')).toEqual({
      queue: 'queues/state-links-ZZ.json',
      report: 'state-ZZ.json',
      agreement: 'queues/state-ZZ-agreement.json',
    });
  });

  it('reads an output as written before the check only when no person cycle stores the field', () => {
    // An output that carries the field is judged row by row: a row without it fails the clause.
    const rows = [
      { source_key: 'ZZ|a', totals_agreement: 'no_second_source' },
      { source_key: 'ZZ|b' },
    ];
    expect(predatesTotalsCheck(rows)).toBe(false);
    expect(predatesTotalsCheck([{ source_key: 'ZZ|a', totals_agreement: null }])).toBe(false);
    expect(predatesTotalsCheck([{ source_key: 'ZZ|a' }, { source_key: 'ZZ|b' }])).toBe(true);
    expect(predatesTotalsCheck([])).toBe(false);
  });
});

describe('the states a money bundle carries (PIPE-money-bundle step 2)', () => {
  const NOW = new Date('2026-12-20T12:00:00.000Z');
  const LOOSE = z.unknown();

  /** Writes a fake ZZ `s07-money-state` output built from the fake repository's reviewed table. */
  async function writeZz(
    ctx: ReturnType<typeof fixtureContext>,
    personCycles: Record<string, unknown>[],
  ): Promise<void> {
    const table = loadStateDonorTable(fakeRepo(), 'ZZ');
    if (table === null) throw new Error('the fake repository has no ZZ table');
    const module: StageModule = {
      id: STATE_STAGE,
      milestone: 16,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      async run(_ctx, _state, opts) {
        const files = [];
        for (const name of STATE_FILES) {
          const rows =
            name === 'money_person_cycles'
              ? personCycles
              : name === 'money_scopes'
                ? [{ scope: 'ZZ' }]
                : [];
          files.push(await opts.out.writeRows(name, rows));
        }
        if (opts.out.writeJson === undefined) throw new Error('no JSON writer');
        files.push(await opts.out.writeJson(STATE_QUEUE_FILE, [], LOOSE));
        files.push(await opts.out.writeJson(STATE_REPORT_FILE, {}, LOOSE));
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
    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    if (result.exitCode !== 0) throw new Error('the fake ZZ output was not written');
  }

  async function carried(personCycles: Record<string, unknown>[]) {
    const { log, lines } = captureLogger();
    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: NO_FETCHER,
      now: NOW,
      log,
    });
    await writeZz(ctx, personCycles);
    const states = await readStateInputs(ctx, fakeRepo());
    const skipped = lines
      .map((line) => line.parsed)
      .filter((line) => line['event'] === 'money_bundle.state_skipped')
      .map((line) => [line['state'], line['reason']]);
    return { states: states.map((state) => state.state), skipped, inputs: states };
  }

  it('leaves out a state whose output predates the totals check, with its own reason, and so fails no bundle', async () => {
    const before = await carried([
      { source_key: 'ZZ|a', scope: 'ZZ', total_receipts_cents: 100_000 },
      { source_key: 'ZZ|b', scope: 'ZZ', total_receipts_cents: null },
    ]);
    expect(before.states).toEqual([]);
    expect(before.skipped).toEqual([['ZZ', 'state_output_before_totals_check']]);
  });

  it('carries a state whose output stores the field, and the clause still fails a row stored with none', async () => {
    const after = await carried([
      {
        source_key: 'ZZ|a',
        scope: 'ZZ',
        total_receipts_cents: 100_000,
        second_source_cents: null,
        second_source_url: null,
        totals_agreement: 'no_second_source',
      },
      {
        source_key: 'ZZ|b',
        scope: 'ZZ',
        total_receipts_cents: 5_000,
        second_source_cents: null,
        second_source_url: null,
        totals_agreement: null,
      },
    ]);
    expect(after.states).toEqual(['ZZ']);
    expect(after.skipped).toEqual([]);
    const cycles = after.inputs.flatMap((state) => state.rows.money_person_cycles);
    const gate = withStateTotalsCheck(GATES, cycles).find((c) => c.name === 'money_gate_03');
    expect(gate?.passed).toBe(false);
    expect(gate?.detail).toContain('1 failing of 2: ZZ|b');
  });
});

describe('a local scope in the money bundle (D-942)', { timeout: 60_000 }, () => {
  const VERSION = '20260601T120000Z-money';

  /** ZZ-TOWN's output as the state run writes it, then the scopes the bundle carries. */
  async function carriedLocal() {
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-local-bundle' },
      now: new Date('2026-06-01T12:00:00.000Z'),
      bucket: createMemoryBucket(),
      fetcher: NO_FETCHER,
      log,
    });
    await writeFakeLocalInputs(ctx);
    await writeFakeNicknames(ctx);
    const repo = fakeLocalRepo();
    const run = await runMoneyState(ctx, FAKE_LOCAL_SCOPE, {
      repoRoot: repo,
      adapters: [...fakeEntries(), fakeLocalEntry()],
    });
    expect(run.outcome).toBe('written');
    const states = await readStateInputs(ctx, repo);
    const skipped = lines
      .map((line) => line.parsed)
      .filter((line) => line['event'] === 'money_bundle.state_skipped');
    return { states, skipped };
  }

  it('carries the ZZ-TOWN output through the inputs, the last-bundle names, the report paths and the gates', async () => {
    const { states, skipped } = await carriedLocal();
    expect(skipped).toEqual([]);
    expect(states.map((state) => state.state)).toEqual([FAKE_LOCAL_SCOPE]);

    // The last-bundle input names: one per file of the scope's output, each one the schema takes.
    const hashes = stateInputHashes(states);
    const names = Object.keys(hashes);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(name.startsWith(`${STATE_STAGE}/${FAKE_LOCAL_SCOPE}/`), name).toBe(true);
    }
    expect(
      LastBundleSchema.safeParse({
        version: VERSION,
        inputs: hashes,
        published_at: '2026-06-01T12:00:00.000Z',
      }).success,
    ).toBe(true);

    // The report paths are the scope's own and are valid report keys.
    const paths = stateReportPaths(FAKE_LOCAL_SCOPE);
    expect(paths).toEqual({
      queue: 'queues/state-links-ZZ-TOWN.json',
      report: 'state-ZZ-TOWN.json',
      agreement: 'queues/state-ZZ-TOWN-agreement.json',
    });
    for (const path of Object.values(paths)) {
      expect(bucketKeys.fundingReportKey(VERSION, path)).toBe(`reports/funding/${VERSION}/${path}`);
    }

    // The gates: every row parses strictly (money_gate_08) and the totals clause checks the
    // scope's person cycles.
    const rows = withStateRows(emptyMoneyRows(), states);
    expect(rows.money_scopes.map((scope) => scope.scope)).toEqual([FAKE_LOCAL_SCOPE]);
    expect(rows.money_person_cycles.length).toBeGreaterThan(0);
    expect(gate08(rows, personalDataCheck(rows)).passed).toBe(true);
    const totals = withStateTotalsCheck(GATES, rows.money_person_cycles).find(
      (check) => check.name === 'money_gate_03',
    );
    expect(totals?.passed).toBe(true);
    expect(totals?.detail).toContain(
      `totals check: checked ${String(rows.money_person_cycles.length)} state person cycles`,
    );
  });

  it("the last-bundle schema takes a state or local scope's input names and nothing else", () => {
    const sha = 'a'.repeat(64);
    const parse = (name: string) =>
      LastBundleSchema.safeParse({
        version: VERSION,
        inputs: { [name]: sha },
        published_at: '2026-06-01T12:00:00.000Z',
      }).success;
    expect(parse('s07-money-state/ZZ-TOWN/money_scopes')).toBe(true);
    expect(parse('s07-money-state/ZZ-TOWN/queue-state-links.json')).toBe(true);
    expect(parse('s07-money-state/ZZ/money_scopes')).toBe(true);
    expect(parse('s07-money-categories/US/split.json')).toBe(true);
    expect(parse('money_receipts')).toBe(true);
    expect(parse('s07-money-state/zz-town/money_scopes')).toBe(false);
    expect(parse('s07-money-state/ZZ-/money_scopes')).toBe(false);
    expect(parse('s07-money-state/ZZ-TOOLONGNAME/money_scopes')).toBe(false);
    expect(parse('s07-money-categories/ZZ-TOWN/split.json')).toBe(false);
  });

  it("keeps the scope row's category_split as the run wrote it when the scope has no breakdown rows", async () => {
    const { states } = await carriedLocal();
    const [local] = states;
    if (local === undefined) throw new Error('ZZ-TOWN was not carried');
    // A local scope stores no breakdowns, so money_gate_16 and the five rule see none of it.
    expect(local.breakdowns).toEqual([]);
    const [scope] = local.rows.money_scopes;
    if (scope === undefined) throw new Error('ZZ-TOWN has no scope row');
    // Its split is still written, scope-wide and of the scope's own cycle only: the fixture's
    // receipts carry no classification, so each giver kind is wholly not classified.
    const split = scope.category_split ?? null;
    const unclassified = {
      cycle: 2025,
      rule_bp: 0,
      model_bp: 0,
      review_bp: 0,
      filed_code_bp: 0,
      not_classified_bp: 10_000,
    };
    expect(scope.cycles).toEqual([2025]);
    expect(split).toEqual([
      { ...unclassified, givers: 'individuals' },
      { ...unclassified, givers: 'committees' },
    ]);
    // The federal split replaces only the federal scope's: the local scope row is unchanged.
    const rows = withCategorySplit(withStateRows(emptyMoneyRows(), states), [
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 10_000,
        model_bp: 0,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 0,
      },
    ]);
    expect(rows.money_scopes).toEqual([scope]);
    expect(rows.money_scopes[0]?.category_split ?? null).toEqual(split);
  });
});
