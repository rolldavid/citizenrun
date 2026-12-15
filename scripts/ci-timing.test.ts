import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkCiJobs, checkWorkflowText } from './check-workflows.ts';
import { aggregate, readDocuments } from './ci-timing/aggregate.ts';
import type { AggregateInput } from './ci-timing/aggregate.ts';
import { durationsText, mergeDurations, readDurationTable } from './ci-timing/durations.ts';
import { classify } from './ci-timing/e2e-verdict.ts';
import { spanOf, staticSpan, unitSpan } from './ci-timing/github-jobs.ts';
import type { GhJob } from './ci-timing/github-jobs.ts';
import {
  FALLBACK_MS,
  digest,
  estimates,
  parseShard,
  partition,
  testIdentity,
} from './ci-timing/partition.ts';
import { changedFiles, decide, findReusableRun, isScopedPath, scopeOf } from './ci-timing/plan.ts';
import type { PlanInput } from './ci-timing/plan.ts';
import { isPlanRecord, isResultRecord } from './ci-timing/records.ts';
import type { PlanRecord, ResultRecord } from './ci-timing/records.ts';
import { buildInfoName, tscConfigs, typecheckSteps } from './ci-timing/typecheck.ts';
import { verdict } from './ci-timing/verdict.ts';
import { repoRoot } from './lib/repo-root.ts';

const ROOT = repoRoot();
const FIXTURES = join(ROOT, 'scripts/ci-timing/__fixtures__');
const CI_YML = join(ROOT, '.github/workflows/ci.yml');

/** A fresh copy of the green two-shard fixture run, as plain data a case may change. */
function fixtureRun(): { plans: PlanRecord[]; results: ResultRecord[]; full: ResultRecord } {
  const documents = readDocuments(join(FIXTURES, 'split'));
  const plans = documents.filter(isPlanRecord);
  const results = documents.filter(isResultRecord);
  const full = results.find((result) => result.shard === null);
  if (plans.length !== 2 || full === undefined) {
    throw new Error('the split fixture is incomplete');
  }
  return {
    plans: structuredClone(plans).sort((a, b) => a.shard.index - b.shard.index),
    results: structuredClone(results.filter((result) => result.shard !== null)).sort(
      (a, b) => (a.shard?.index ?? 0) - (b.shard?.index ?? 0),
    ),
    full: structuredClone(full),
  };
}

function input(documents: readonly unknown[], over: Partial<AggregateInput> = {}): AggregateInput {
  return {
    suite: 'unit',
    count: 2,
    mode: 'split',
    reuseRun: '',
    shardsResult: 'success',
    fullResult: 'skipped',
    documents,
    ...over,
  };
}

describe('the shard partition', () => {
  const durations = {
    'unit:api|apps/api/a.test.ts': 9000,
    'unit:api|apps/api/b.test.ts': 4000,
    'unit:api|apps/api/c.test.ts': 3000,
    'unit:pipeline|pipeline/d.test.ts': 2000,
    'unit:pipeline|pipeline/e.test.ts': 1000,
    'unit:pipeline|pipeline/f.test.ts': 1000,
  };
  const ids = Object.keys(durations);

  it('puts every file in exactly one shard, balanced by longest first', () => {
    const plan = partition(ids, durations, 3);
    expect(plan.shards.flat().sort()).toEqual([...ids].sort());
    expect(new Set(plan.shards.flat()).size).toBe(ids.length);
    expect(plan.shards).toEqual([
      ['unit:api|apps/api/a.test.ts'],
      [
        'unit:api|apps/api/b.test.ts',
        'unit:pipeline|pipeline/e.test.ts',
        'unit:pipeline|pipeline/f.test.ts',
      ],
      ['unit:api|apps/api/c.test.ts', 'unit:pipeline|pipeline/d.test.ts'],
    ]);
    expect(plan.estimatesMs).toEqual([9000, 6000, 5000]);
  });

  it('gives the same shards whatever order discovery lists the files in', () => {
    const forward = partition(ids, durations, 4);
    const backward = partition([...ids].reverse(), durations, 4);
    expect(backward).toEqual(forward);
    expect(digest(ids)).toBe(digest([...ids].reverse()));
  });

  it('keeps one file name in two projects apart and a repeated identity once', () => {
    const twins = [
      testIdentity('unit:api', 'apps/api/src/index.test.ts'),
      testIdentity('unit:worker', 'apps/worker/src/index.test.ts'),
      testIdentity('unit:mobile', 'apps/mobile/src/index.test.ts'),
      testIdentity('dom:mobile', 'apps/mobile/src/index.test.ts'),
      testIdentity('unit:api', 'apps/api/src/index.test.ts'),
    ];
    const plan = partition(twins, {}, 2);
    expect(plan.shards.flat().sort()).toEqual([
      'dom:mobile|apps/mobile/src/index.test.ts',
      'unit:api|apps/api/src/index.test.ts',
      'unit:mobile|apps/mobile/src/index.test.ts',
      'unit:worker|apps/worker/src/index.test.ts',
    ]);
    expect(plan.unseen).toHaveLength(4);
  });

  it('estimates an unseen file by its project, then by everything, then by the fallback', () => {
    const unseen = ['unit:api|apps/api/new.test.ts', 'unit:rules|packages/rules/new.test.ts'];
    const weights = estimates(unseen, durations);
    expect(weights.get('unit:api|apps/api/new.test.ts')).toBe(4000);
    expect(weights.get('unit:rules|packages/rules/new.test.ts')).toBe(2500);
    expect(estimates(unseen, {}).get('unit:api|apps/api/new.test.ts')).toBe(FALLBACK_MS);
    expect(partition([...ids, ...unseen], durations, 2).unseen).toEqual(unseen);
  });

  it('leaves a shard empty when there are fewer files than shards', () => {
    const plan = partition(['unit:ai|packages/ai/a.test.ts'], {}, 3);
    expect(plan.shards).toEqual([['unit:ai|packages/ai/a.test.ts'], [], []]);
    expect(partition([], {}, 2).shards).toEqual([[], []]);
  });

  it('reads a shard argument and refuses a malformed one', () => {
    expect(parseShard('2/4')).toEqual({ index: 2, count: 4 });
    for (const bad of ['0/4', '5/4', '4', 'a/b', '1/0']) {
      expect(() => parseShard(bad)).toThrow(/is not <index>\/<count>/);
    }
    expect(() => partition(ids, durations, 0)).toThrow(/not a positive integer/);
  });

  it('the committed durations cover a measured run and write back unchanged', () => {
    const table = readDurationTable();
    expect(Object.keys(table).length).toBeGreaterThan(1000);
    expect(Object.keys(table).every((id) => /^(unit|dom|int):[a-z-]+\|[^|]+$/.test(id))).toBe(true);
    const text = readFileSync(join(ROOT, 'scripts/ci-timing/durations.json'), 'utf8');
    expect(durationsText(mergeDurations(table, [], null))).toBe(text);
  });

  it('a refresh takes the measured times and drops files no suite discovers', () => {
    const { results } = fixtureRun();
    const merged = mergeDurations(
      { 'unit:api|apps/api/src/index.test.ts': 99, 'unit:api|apps/api/gone.test.ts': 5 },
      results,
      new Set(results.flatMap((result) => result.modules.map((module) => module.id))),
    );
    expect(merged).toEqual({
      'dom:mobile|apps/mobile/src/home.test.tsx': 1200,
      'unit:api|apps/api/src/index.test.ts': 1200,
      'unit:scripts|scripts/plan.test.ts': 1200,
      'unit:worker|apps/worker/src/index.test.ts': 1200,
    });
  });
});

describe('the unit and integration verdict over shards', () => {
  it('passes a green split run whose shards cover discovery exactly', () => {
    const { plans, results } = fixtureRun();
    const report = aggregate(input([...plans, ...results]));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.files).toBe(4);
    expect(report.tests).toEqual({ passed: 5, skipped: 1 });
    expect(report.warnings).toEqual([
      'flaky in unit shard 1/2: dom:mobile|apps/mobile/src/home.test.tsx > home > retries the feed',
    ]);
    expect(report.shards.map((shard) => shard.files)).toEqual([2, 2]);
  });

  it('fails a missing shard: no plan, or a plan with no result', () => {
    const { plans, results } = fixtureRun();
    expect(aggregate(input([plans[0], ...results])).errors).toContain(
      'shard 2/2 of unit left no plan',
    );
    expect(aggregate(input([...plans, results[0]])).errors).toContain(
      'unit shard 2/2 left no result',
    );
    expect(aggregate(input([...plans, ...results], { count: 3 })).ok).toBe(false);
  });

  it('fails a red shard and names the failed test', () => {
    const { plans, results } = fixtureRun();
    const red = results[1];
    if (red?.modules[0]?.tests[0] === undefined) {
      throw new Error('fixture');
    }
    const broken: ResultRecord = {
      ...red,
      reason: 'failed',
      modules: [
        {
          ...red.modules[0],
          state: 'failed',
          tests: [{ ...red.modules[0].tests[0], state: 'failed' }],
        },
        ...red.modules.slice(1),
      ],
    };
    const report = aggregate(input([...plans, results[0], broken], { shardsResult: 'failure' }));
    expect(report.ok).toBe(false);
    expect(report.errors).toEqual([
      'the unit shard jobs ended failure',
      'unit shard 2/2 ended failed',
      'unit shard 2/2 has files that did not pass: unit:api|apps/api/src/index.test.ts (failed)',
      'unit shard 2/2 has tests that did not pass: unit:api|apps/api/src/index.test.ts > api index > exports the app (failed)',
    ]);
  });

  it('fails a cancelled shard even when its partial result looks green', () => {
    const { plans, results } = fixtureRun();
    const interrupted = results.map((result) =>
      result.shard?.index === 1 ? { ...result, reason: 'interrupted' } : result,
    );
    const report = aggregate(input([...plans, ...interrupted], { shardsResult: 'cancelled' }));
    expect(report.errors).toEqual([
      'the unit shard jobs ended cancelled',
      'unit shard 1/2 ended interrupted',
    ]);
  });

  it('passes an empty shard that ran nothing, and fails one that ran a file it was not given', () => {
    const { plans, results } = fixtureRun();
    const allInFirst: PlanRecord[] = plans.map((plan) => ({
      ...plan,
      assigned: plan.shard.index === 1 ? plan.discovery : [],
    }));
    const firstRunsAll: ResultRecord[] = results.map((result) =>
      result.shard?.index === 1
        ? { ...result, modules: results.flatMap((each) => each.modules) }
        : { ...result, modules: [] },
    );
    expect(aggregate(input([...allInFirst, ...firstRunsAll])).errors).toEqual([]);
    const report = aggregate(input([...plans, ...firstRunsAll]));
    expect(report.errors).toEqual([
      'unit shard 1/2 ran files it was not given: unit:api|apps/api/src/index.test.ts, unit:scripts|scripts/plan.test.ts',
      'unit shard 2/2 did not run: unit:api|apps/api/src/index.test.ts, unit:scripts|scripts/plan.test.ts',
    ]);
  });

  it('fails a file assigned twice or never, and shards that disagree about discovery', () => {
    const { plans, results } = fixtureRun();
    const [first, second] = plans;
    if (first === undefined || second === undefined) {
      throw new Error('fixture');
    }
    const overlap = { ...second, assigned: [...second.assigned, first.assigned[0] ?? ''] };
    expect(aggregate(input([first, overlap, ...results])).errors).toContain(
      'files assigned to more than one unit shard: dom:mobile|apps/mobile/src/home.test.tsx',
    );
    const gap = { ...second, assigned: second.assigned.slice(1) };
    expect(aggregate(input([first, gap, ...results])).errors).toContain(
      'discovered unit files no shard runs: unit:api|apps/api/src/index.test.ts',
    );
    const grown = { ...second, discovery: [...second.discovery, 'unit:api|apps/api/x.test.ts'] };
    expect(aggregate(input([first, grown, ...results])).errors).toContain(
      'the unit shards discovered different test files',
    );
  });

  it('fails a file a shard ran twice, and two results left for one shard', () => {
    const { plans, results } = fixtureRun();
    const doubled = results.map((result) =>
      result.shard?.index === 2
        ? { ...result, modules: [...result.modules, ...result.modules] }
        : result,
    );
    expect(aggregate(input([...plans, ...doubled])).errors).toEqual([
      'unit shard 2/2 ran files twice: unit:api|apps/api/src/index.test.ts, unit:scripts|scripts/plan.test.ts',
    ]);
    expect(aggregate(input([...plans, ...results, results[0]])).errors).toEqual([
      'unit shard 1/2 left 2 results',
    ]);
  });

  it('a rerun shard counts once, with its retried test as a warning', () => {
    const { plans, results } = fixtureRun();
    const rerun = results.map((result) =>
      result.shard?.index === 2
        ? {
            ...result,
            modules: result.modules.map((module) => ({
              ...module,
              tests: module.tests.map((test) => ({ ...test, flaky: true })),
            })),
          }
        : result,
    );
    const report = aggregate(input([...plans, ...rerun]));
    expect(report.ok).toBe(true);
    expect(report.warnings).toHaveLength(4);
    expect(report.tests).toEqual({ passed: 5, skipped: 1 });
  });

  it('parity: the shards and the unsplit run hold the same tests', () => {
    const { plans, results, full } = fixtureRun();
    const ok = aggregate(
      input([...plans, ...results, full], { mode: 'parity', fullResult: 'success' }),
    );
    expect(ok.errors).toEqual([]);
    const short: ResultRecord = {
      ...full,
      modules: full.modules.map((module) => ({ ...module, tests: module.tests.slice(0, 1) })),
    };
    const report = aggregate(
      input([...plans, ...results, short], { mode: 'parity', fullResult: 'success' }),
    );
    expect(report.ok).toBe(false);
    expect(report.errors).toEqual([
      'tests only the shards have: dom:mobile|apps/mobile/src/home.test.tsx|t2|home > retries the feed, unit:scripts|scripts/plan.test.ts|t5|plan > a later case',
      'passed tests: 5 in the shards, 4 unsplit',
      'skipped tests: 1 in the shards, 0 unsplit',
    ]);
  });

  it('unsplit and reuse modes', () => {
    const { full } = fixtureRun();
    expect(
      aggregate(input([full], { mode: 'unsplit', fullResult: 'success', shardsResult: 'skipped' }))
        .ok,
    ).toBe(true);
    expect(
      aggregate(input([], { mode: 'unsplit', fullResult: 'failure', shardsResult: 'skipped' }))
        .errors,
    ).toEqual(['the unsplit unit job ended failure', 'the unsplit unit run left 0 results, not 1']);
    expect(
      aggregate(input([], { mode: 'reuse', reuseRun: '123', shardsResult: 'skipped' })).ok,
    ).toBe(true);
    expect(aggregate(input([], { mode: 'reuse', reuseRun: '', shardsResult: 'skipped' })).ok).toBe(
      false,
    );
  });

  it('reads the records of a folder and ignores what is not one', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ci-timing-test-'));
    try {
      writeFileSync(join(folder, 'broken.json'), '{');
      writeFileSync(join(folder, 'other.json'), '{"kind":"plan"}');
      expect(readDocuments(folder).filter(isPlanRecord)).toEqual([]);
      expect(readDocuments(join(folder, 'missing'))).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('the plan: scope by changed paths and reuse of a green run', () => {
  const base: PlanInput = {
    event: 'workflow_dispatch',
    branch: 'stage/x',
    changed: ['pipeline/a.ts'],
    inputs: { full: false, split: true, parity: false },
    reuseRun: null,
  };

  it('a change only to the data side or the documents is scoped', () => {
    for (const path of [
      'pipeline/records/a.ts',
      'data/states/ca.yaml',
      'packages/rules/src/x.ts',
      'packages/ai/src/y.ts',
      'docs/crawl-policy.md',
      '.github/workflows/pipeline-records.yml',
      'README.md',
    ]) {
      expect(isScopedPath(path)).toBe(true);
    }
    for (const path of [
      'apps/mobile/src/a.tsx',
      'packages/shared/src/x.ts',
      'packages/db/migrations/0001.sql',
      'packages/cards/src/c.ts',
      'docker/api.Dockerfile',
      '.github/workflows/ci.yml',
      '.github/actions/setup/action.yml',
      'scripts/ci-local.ts',
      'package.json',
      'pnpm-lock.yaml',
      'pipeline-notes/x.md',
    ]) {
      expect(isScopedPath(path)).toBe(false);
    }
    expect(scopeOf(['pipeline/a.ts', 'data/b.yaml'])).toBe('scoped');
    expect(scopeOf(['pipeline/a.ts', 'apps/api/src/b.ts'])).toBe('full');
    expect(scopeOf([])).toBe('full');
    expect(scopeOf(null)).toBe('full');
  });

  it('decides scope and mode for a branch run', () => {
    expect(decide(base)).toMatchObject({ scope: 'scoped', mode: 'split', reuse: '' });
    expect(decide({ ...base, changed: ['pipeline/a.ts', 'packages/db/src/x.ts'] }).scope).toBe(
      'full',
    );
    expect(decide({ ...base, changed: null }).scope).toBe('full');
    expect(decide({ ...base, inputs: { ...base.inputs, full: true } }).scope).toBe('full');
    expect(decide({ ...base, inputs: { ...base.inputs, split: false } }).mode).toBe('unsplit');
    expect(decide({ ...base, inputs: { ...base.inputs, parity: true } }).mode).toBe('parity');
    expect(decide({ ...base, event: 'pull_request', branch: '12/merge' }).scope).toBe('scoped');
  });

  it('main, staging and production always run in full, and a push reuses a green run', () => {
    expect(decide({ ...base, event: 'push', branch: 'main' })).toMatchObject({
      scope: 'full',
      mode: 'split',
    });
    expect(decide({ ...base, event: 'push', branch: 'staging', reuseRun: 77 })).toMatchObject({
      scope: 'full',
      mode: 'reuse',
      reuse: '77',
    });
    expect(decide({ ...base, event: 'workflow_dispatch', branch: 'main', reuseRun: 77 }).mode).toBe(
      'split',
    );
    expect(decide({ ...base, event: 'push', branch: 'stage/x', reuseRun: 77 }).mode).toBe('split');
  });

  it('lists the changed files of a rename on both sides', () => {
    const calls: string[] = [];
    const fake = (args: readonly string[]): string => {
      calls.push(args.join(' '));
      return args[0] === 'merge-base' ? 'abc\n' : 'apps/api/src/a.ts\npipeline/a.ts\n';
    };
    expect(changedFiles('origin/main', fake)).toEqual(['apps/api/src/a.ts', 'pipeline/a.ts']);
    expect(calls).toEqual([
      'merge-base origin/main HEAD',
      'diff --name-only --no-renames abc HEAD',
    ]);
    expect(
      changedFiles('origin/main', () => {
        throw new Error('no history');
      }),
    ).toBeNull();
  });

  const run = (id: number, over: Record<string, unknown> = {}) => ({
    id,
    event: 'workflow_dispatch',
    head_sha: 'f'.repeat(40),
    status: 'completed',
    conclusion: 'success',
    head_repository: { full_name: 'owner/repo' },
    path: '.github/workflows/ci.yml',
    ...over,
  });
  const jobs = (overrides: Record<string, string> = {}) => ({
    jobs: [
      'plan',
      'static',
      'unit-shard-1',
      'unit',
      'integration',
      'web',
      'images',
      'e2e',
      'audit',
      'secrets',
      'verdict',
    ].map((name) => ({ name, conclusion: overrides[name] ?? 'success' })),
  });
  const lookup = (responses: Record<string, unknown>) =>
    findReusableRun({
      fetchJson: (url) => {
        const key = Object.keys(responses).find((part) => url.includes(part));
        if (key === undefined) {
          return Promise.reject(new Error('unscripted request'));
        }
        return Promise.resolve(responses[key]);
      },
      api: 'https://api.example',
      repository: 'owner/repo',
      sha: 'f'.repeat(40),
      currentRunId: '900',
    });

  it('reuses the newest earlier run that passed every job on the commit', async () => {
    const found = await lookup({
      'workflows/ci.yml/runs': {
        workflow_runs: [
          run(900, { event: 'push' }),
          run(10),
          run(20, { event: 'pull_request' }),
          run(30),
        ],
      },
      'runs/30/jobs': jobs({ web: 'skipped', images: 'skipped', e2e: 'skipped' }),
      'runs/10/jobs': jobs(),
    });
    expect(found.run).toBe(10);
    expect(found.notes).toEqual([
      'run 900: it is this run',
      'run 30: no green web, images, e2e',
      'run 20: its event is pull_request',
    ]);
  });

  it('reuses nothing from another repository or commit, or when the lookup fails', async () => {
    const other = await lookup({
      'workflows/ci.yml/runs': {
        workflow_runs: [
          run(5, { head_repository: { full_name: 'fork/repo' } }),
          run(6, { head_sha: 'e'.repeat(40) }),
        ],
      },
    });
    expect(other.run).toBeNull();
    expect(other.notes).toEqual([
      'run 6: it is for another commit',
      'run 5: it ran in another repository',
      'no earlier green full run of this commit',
    ]);
    const failed = await lookup({});
    expect(failed).toEqual({ run: null, notes: ['the run lookup failed (unscripted request)'] });
  });
});

describe('the ci verdict', () => {
  const needs = (results: Record<string, string>, outputs: Record<string, string> = {}) => ({
    plan: {
      result: results.plan ?? 'success',
      outputs: { scope: 'full', reuse: '', mode: 'split', ...outputs },
    },
    ...Object.fromEntries(
      ['static', 'unit', 'integration', 'web', 'images', 'e2e', 'audit', 'secrets'].map((name) => [
        name,
        { result: results[name] ?? 'success', outputs: {} },
      ]),
    ),
  });

  it('passes when every required job passed', () => {
    expect(verdict(needs({})).ok).toBe(true);
  });

  it('a scoped run may skip web, images and e2e and nothing else', () => {
    const skipped = { web: 'skipped', images: 'skipped', e2e: 'skipped' };
    expect(verdict(needs(skipped, { scope: 'scoped' })).ok).toBe(true);
    expect(verdict(needs(skipped)).errors).toEqual([
      'web: skipped',
      'images: skipped',
      'e2e: skipped',
    ]);
    expect(verdict(needs({ unit: 'skipped' }, { scope: 'scoped' })).errors).toEqual([
      'unit: skipped',
    ]);
  });

  it('a reused run may also skip static, never the aggregates or the security jobs', () => {
    const skipped = { static: 'skipped', web: 'skipped', images: 'skipped', e2e: 'skipped' };
    expect(verdict(needs(skipped, { reuse: '41', mode: 'reuse' })).ok).toBe(true);
    expect(verdict(needs({ ...skipped, secrets: 'skipped' }, { reuse: '41' })).errors).toEqual([
      'secrets: skipped',
    ]);
  });

  it('fails a red, cancelled or missing job and a failed plan', () => {
    expect(verdict(needs({ unit: 'failure', e2e: 'cancelled' })).errors).toEqual([
      'unit: failure',
      'e2e: cancelled',
    ]);
    expect(verdict(needs({ plan: 'failure' })).errors).toEqual(['plan: failure']);
    expect(verdict({ plan: { result: 'success', outputs: {} } }).errors).toHaveLength(8);
    expect(verdict(null).ok).toBe(false);
  });
});

describe('the e2e verdict', () => {
  const report = (name: string): unknown =>
    JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as unknown;

  it('passes a green suite and warns on screenshot-only failures', () => {
    expect(classify('success', null).verdict).toBe('pass');
    const result = classify('failure', report('playwright-screenshots-only.json'));
    expect(result).toEqual({
      verdict: 'screenshots-only',
      reasons: [],
      screenshotTests: ['journeys/office.spec.ts > the office page [chromium]'],
    });
  });

  it('fails a behavioural failure beside screenshot ones', () => {
    const result = classify('failure', report('playwright-behavioural.json'));
    expect(result.verdict).toBe('fail');
    expect(result.reasons).toEqual([
      'behavioural failure: journeys/office.spec.ts > the follow button [chromium]',
    ]);
  });

  it('fails without a report, with errors outside tests, on a timeout, or on another outcome', () => {
    expect(classify('failure', null).verdict).toBe('fail');
    expect(classify('cancelled', null).reasons).toEqual(['the suite step ended cancelled']);
    expect(classify('failure', { suites: [], errors: [] }).reasons).toEqual([
      'the suite failed with no failed test in its report',
    ]);
    const shots = report('playwright-screenshots-only.json') as { errors: unknown[] };
    expect(
      classify('failure', { ...shots, errors: [{ message: 'webServer exited' }] }).verdict,
    ).toBe('fail');
    const timedOut = {
      suites: [
        {
          specs: [
            {
              title: 'slow',
              file: 'a.spec.ts',
              tests: [
                {
                  projectName: 'chromium',
                  status: 'unexpected',
                  results: [
                    {
                      status: 'timedOut',
                      errors: [{ message: 'expect(page).toHaveScreenshot(expected) failed' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(classify('failure', timedOut).verdict).toBe('fail');
  });
});

describe('the durations reader over shards', () => {
  const at = (minute: number): string => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
  const job = (name: string, from: number, to: number | null, conclusion = 'success'): GhJob => ({
    name,
    startedAt: at(from),
    completedAt: to === null ? null : at(to),
    conclusion,
  });

  it('measures the unit suite from the first shard start to the last shard end', () => {
    const jobs = [
      job('plan', 0, 1),
      job('static', 1, 11),
      job('unit-shard-1', 1, 7),
      job('unit-shard-2', 2, 9),
      job('unit-shard-3', 1, 6),
      job('unit-shard-4', 1, 8),
      job('unit-full', 0, 0, 'skipped'),
      job('unit', 9, 10),
    ];
    expect(unitSpan(jobs)).toEqual({ wallSeconds: 480, runnerSeconds: 1500 });
    expect(staticSpan(jobs)).toEqual({ wallSeconds: 600, runnerSeconds: 600 });
  });

  it('never counts the aggregating job or a skipped one', () => {
    const reused = [job('plan', 0, 1), job('static', 1, 1, 'skipped'), job('unit', 1, 2)];
    expect(unitSpan(reused)).toBeNull();
    expect(staticSpan(reused)).toBeNull();
    expect(unitSpan([job('plan', 0, 1), job('unit-full', 1, 21), job('unit', 21, 22)])).toEqual({
      wallSeconds: 1200,
      runnerSeconds: 1200,
    });
    expect(unitSpan([job('unit', 0, 25)])).toEqual({ wallSeconds: 1500, runnerSeconds: 1500 });
    expect(spanOf([job('unit-shard-1', 0, null)])).toBeNull();
  });
});

describe('ci.yml', () => {
  const text = readFileSync(CI_YML, 'utf8');
  const workflow = parse(text) as { jobs: Record<string, Record<string, unknown>> };
  const steps = (name: string): string[] =>
    ((workflow.jobs[name]?.steps ?? []) as { run?: string }[]).flatMap((step) =>
      step.run === undefined ? [] : [step.run],
    );
  const matrix = (name: string): unknown =>
    (workflow.jobs[name]?.strategy as { matrix?: { shard?: unknown } } | undefined)?.matrix?.shard;

  it('passes the workflow rules, the token rule and the job-set rule', () => {
    expect(checkWorkflowText('.github/workflows/ci.yml', text)).toEqual([]);
    expect(checkCiJobs('.github/workflows/ci.yml', text)).toEqual([]);
  });

  it('runs the suites through their package scripts, with one shard per matrix entry', () => {
    const scripts = (
      JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
        scripts: Record<string, string>;
      }
    ).scripts;
    expect(scripts.test).toBe("vitest run --project 'unit:*' --project 'dom:*'");
    expect(scripts['test:integration']).toBe("vitest run --project 'int:*'");
    const config = '--config scripts/ci-timing/vitest.shard.config.ts';
    expect(steps('unit-shard')).toEqual([
      `pnpm test ${config} --shard="$SHARD/4" --passWithNoTests`,
    ]);
    expect(steps('unit-full')).toEqual([`pnpm test ${config}`]);
    expect(matrix('unit-shard')).toEqual([1, 2, 3, 4]);
    expect(steps('unit').at(-1)).toContain('--suite unit --count 4');
    expect(steps('integration-shard').at(-1)).toBe(
      `pnpm test:integration ${config} --shard="$SHARD/3" --passWithNoTests`,
    );
    expect(steps('integration-full').at(-1)).toBe(`pnpm test:integration ${config}`);
    expect(matrix('integration-shard')).toEqual([1, 2, 3]);
    expect(steps('integration').at(-1)).toContain('--suite integration --count 3');
    for (const name of ['integration-shard', 'integration-full']) {
      expect(Object.keys(workflow.jobs[name]?.services ?? {})).toEqual(['postgres', 'seaweedfs']);
    }
  });

  it('fails a job set without its verdict, aggregates or shard needs', () => {
    const without = (name: string): string => {
      const copy = structuredClone(workflow);
      Reflect.deleteProperty(copy.jobs, name);
      return JSON.stringify(copy);
    };
    expect(checkCiJobs('ci.yml', without('verdict')).map((v) => v.message)).toEqual([
      'job verdict is missing',
    ]);
    const loose = structuredClone(workflow);
    if (loose.jobs.unit !== undefined && loose.jobs.verdict !== undefined) {
      loose.jobs.unit.needs = ['plan'];
      Reflect.deleteProperty(loose.jobs.verdict, 'if');
    }
    expect(checkCiJobs('ci.yml', JSON.stringify(loose)).map((v) => v.message)).toEqual([
      'job unit does not need unit-shard, unit-full',
      'job verdict must run with if: always()',
    ]);
  });

  it('lets only a read-only job read the job token', () => {
    const tokenJob = (permissions: string[]): string =>
      [
        'name: ci',
        'on:\n  push:',
        'permissions:\n  contents: read',
        'jobs:',
        '  plan:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 5',
        ...permissions,
        '    steps:',
        '      - env:',
        '          GH_TOKEN: ${{ github.token }}',
        '        run: echo plan',
      ].join('\n');
    const rules = (yaml: string): string[] =>
      checkWorkflowText('.github/workflows/ci.yml', yaml).map((violation) => violation.rule);
    expect(
      rules(tokenJob(['    permissions:', '      contents: read', '      actions: read'])),
    ).toEqual([]);
    expect(rules(tokenJob([]))).toEqual(['ci-token']);
    expect(
      rules(tokenJob(['    permissions:', '      contents: read', '      actions: write'])),
    ).toEqual(['ci-token']);
    expect(checkWorkflowText('.github/workflows/other.yml', tokenJob([]))).toEqual([]);
  });
});

describe('the cached typecheck', () => {
  it('reads only plain tsc steps', () => {
    expect(tscConfigs('tsc -p tsconfig.native.json && tsc -p tsconfig.web.json')).toEqual([
      'tsconfig.native.json',
      'tsconfig.web.json',
    ]);
    expect(tscConfigs('tsc -p tsconfig.json --noEmit')).toBeNull();
    expect(tscConfigs('vue-tsc -p tsconfig.json')).toBeNull();
  });

  it('covers every package typecheck and the root, each with its own build info file', () => {
    const found = typecheckSteps(ROOT);
    expect(found).not.toBeNull();
    const list = found ?? [];
    expect(list.at(-1)).toEqual({ dir: '.', config: 'tsconfig.json' });
    expect(list.filter((step) => step.dir === 'apps/mobile').map((step) => step.config)).toEqual([
      'tsconfig.native.json',
      'tsconfig.web.json',
      'tsconfig.node.json',
    ]);
    const names = list.map(buildInfoName);
    expect(new Set(names).size).toBe(names.length);
  });
});
