import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkCiJobs, checkWorkflowText } from './check-workflows.ts';
import { aggregate, readDocuments } from './ci-timing/aggregate.ts';
import type { AggregateInput } from './ci-timing/aggregate.ts';
import { durationsText, mergeDurations, readDurationTable } from './ci-timing/durations.ts';
import { classify, headline, isScreenshotError, judgeUnexpected } from './ci-timing/e2e-verdict.ts';
import { spanOf, staticSpan, unitSpan } from './ci-timing/github-jobs.ts';
import type { GhJob } from './ci-timing/github-jobs.ts';
import {
  FALLBACK_MS,
  digest,
  estimates,
  longestFirst,
  parseShard,
  partition,
  shuffled,
  testIdentity,
} from './ci-timing/partition.ts';
import {
  ALL_E2E_PROJECTS,
  APP_INTEGRATION_PROJECTS,
  APP_UNIT_PROJECTS,
  DATA_INTEGRATION_PROJECTS,
  DATA_UNIT_PROJECTS,
  PR_E2E_PROJECTS,
  changedFiles,
  decide,
  findReusableRun,
  imagesOf,
  isAppOnlyPath,
  isImagePath,
  isScopedPath,
  scopeOf,
  testScopeOf,
} from './ci-timing/plan.ts';
import type { PlanInput } from './ci-timing/plan.ts';
import { isPlanRecord, isResultRecord } from './ci-timing/records.ts';
import type { PlanRecord, ResultRecord } from './ci-timing/records.ts';
import {
  buildInfoName,
  filterTypecheckSteps,
  orderTypecheckSteps,
  parseTypecheckScope,
  stepEnv,
  tscConfigs,
  tscHeap,
  typecheckSteps,
} from './ci-timing/typecheck.ts';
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

  it('runs the longest files of a shard first', () => {
    const unseen = 'unit:pipeline|pipeline/new.test.ts';
    expect(longestFirst([unseen, ...ids].reverse(), durations)).toEqual([...ids, unseen]);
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

  it('shuffles by the seed alone and keeps every file once', () => {
    const files = Array.from({ length: 50 }, (_, index) => `file-${String(index)}`);
    const order = shuffled(files, 7);
    expect(order).not.toEqual(files);
    expect([...order].sort()).toEqual([...files].sort());
    expect(shuffled(files, 7)).toEqual(order);
    expect(shuffled(files, 8)).not.toEqual(order);
    expect(shuffled([], 7)).toEqual([]);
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

  it('a refresh from several runs takes the least time of each file', () => {
    const { results } = fixtureRun();
    const slower = structuredClone(results).map((result) => ({
      ...result,
      modules: result.modules.map((module) => ({ ...module, durationMs: module.durationMs * 2 })),
    }));
    expect(mergeDurations({}, [...results, ...slower], null)).toEqual(
      mergeDurations({}, results, null),
    );
    expect(mergeDurations({}, [...slower, ...results], null)).toEqual(
      mergeDurations({}, results, null),
    );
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
      'packages/shared/src/freshness/source-cadences.ts',
      'packages/shared/src/legal/source-credits.ts',
      'packages/db/src/bundle/source-hosts.ts',
      'apps/api/assets/documents/en/credits.md',
    ]) {
      expect(isScopedPath(path)).toBe(true);
    }
    for (const path of [
      'apps/mobile/src/a.tsx',
      'apps/api/src/b.ts',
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
    expect(
      scopeOf([
        'data/sources.yaml',
        'packages/shared/src/freshness/source-cadences.ts',
        'packages/shared/src/legal/source-credits.ts',
        'packages/db/src/bundle/source-hosts.ts',
        'apps/api/assets/documents/en/credits.md',
      ]),
    ).toBe('scoped');
    expect(scopeOf(['pipeline/a.ts', 'apps/api/src/b.ts'])).toBe('full');
    expect(scopeOf([])).toBe('full');
    expect(scopeOf(null)).toBe('full');
  });

  it('decides scope, test scope, shard counts and mode for a branch run', () => {
    expect(decide(base)).toMatchObject({
      scope: 'scoped',
      testScope: 'data',
      mode: 'split',
      reuse: '',
      unitShards: [1, 2],
      unitProjects: DATA_UNIT_PROJECTS,
      integrationShards: [1],
      integrationProjects: DATA_INTEGRATION_PROJECTS,
      e2eProjects: PR_E2E_PROJECTS,
    });
    expect(decide({ ...base, changed: ['apps/mobile/src/a.tsx'] })).toMatchObject({
      scope: 'full',
      testScope: 'app',
      images: 'skip',
      unitShards: [1, 2],
      unitProjects: APP_UNIT_PROJECTS,
      integrationShards: [1, 2],
      integrationProjects: APP_INTEGRATION_PROJECTS,
      e2eProjects: PR_E2E_PROJECTS,
    });
    expect(isAppOnlyPath('apps/mobile/src/a.tsx')).toBe(true);
    expect(isAppOnlyPath('apps/api/src/a.ts')).toBe(true);
    expect(isAppOnlyPath('apps/worker/src/a.ts')).toBe(true);
    expect(isAppOnlyPath('packages/db/src/a.ts')).toBe(true);
    expect(isAppOnlyPath('packages/cards/src/a.ts')).toBe(true);
    expect(isAppOnlyPath('packages/shared/src/a.ts')).toBe(false);
    expect(isAppOnlyPath('pipeline/a.ts')).toBe(false);
    expect(testScopeOf(['apps/mobile/src/a.tsx', 'apps/api/src/b.ts'])).toBe('app');
    expect(testScopeOf(['apps/mobile/src/a.tsx', 'pipeline/a.ts'])).toBe('full');
    expect(decide({ ...base, changed: ['pipeline/a.ts', 'packages/db/src/x.ts'] })).toMatchObject({
      scope: 'full',
      testScope: 'full',
      unitShards: [1, 2, 3, 4],
      unitProjects: '',
      integrationShards: [1, 2, 3],
      integrationProjects: '',
      e2eProjects: PR_E2E_PROJECTS,
    });
    expect(decide({ ...base, changed: null })).toMatchObject({
      scope: 'full',
      testScope: 'full',
      e2eProjects: ALL_E2E_PROJECTS,
    });
    expect(decide({ ...base, inputs: { ...base.inputs, full: true } })).toMatchObject({
      scope: 'full',
      testScope: 'full',
      e2eProjects: ALL_E2E_PROJECTS,
    });
    expect(decide({ ...base, inputs: { ...base.inputs, split: false } }).mode).toBe('unsplit');
    expect(decide({ ...base, inputs: { ...base.inputs, parity: true } }).mode).toBe('parity');
    expect(decide({ ...base, event: 'pull_request', branch: '12/merge' })).toMatchObject({
      scope: 'scoped',
      testScope: 'data',
    });
  });

  it('main, staging and production always run in full, and a push reuses a green run', () => {
    expect(decide({ ...base, event: 'push', branch: 'main' })).toMatchObject({
      scope: 'full',
      testScope: 'full',
      images: 'run',
      mode: 'split',
      unitShards: [1, 2, 3, 4],
      integrationShards: [1, 2, 3],
      e2eProjects: ALL_E2E_PROJECTS,
    });
    expect(decide({ ...base, event: 'push', branch: 'staging', reuseRun: 77 })).toMatchObject({
      scope: 'full',
      testScope: 'full',
      images: 'run',
      mode: 'reuse',
      reuse: '77',
      e2eProjects: ALL_E2E_PROJECTS,
    });
    expect(decide({ ...base, event: 'workflow_dispatch', branch: 'main', reuseRun: 77 }).mode).toBe(
      'split',
    );
    expect(decide({ ...base, event: 'push', branch: 'stage/x', reuseRun: 77 }).mode).toBe('split');
  });

  it('the server and image inputs are what the images job builds and runs from', () => {
    for (const path of [
      'apps/api/src/server.ts',
      'apps/worker/src/main.ts',
      'apps/worker/models/models.json',
      'packages/db/migrations/0001.sql',
      'packages/shared/src/brand.ts',
      'packages/ai/src/y.ts',
      'packages/cards/assets/fonts/a.woff2',
      'docker/api.Dockerfile',
      '.dockerignore',
      'pnpm-lock.yaml',
      'package.json',
      'pnpm-workspace.yaml',
      'patches/domutils@3.2.2.patch',
      '.github/workflows/ci.yml',
      '.github/actions/setup/action.yml',
      'scripts/build-service.ts',
      'scripts/fetch-models.ts',
      'scripts/test-media.ts',
    ]) {
      expect(isImagePath(path), path).toBe(true);
    }
    for (const path of [
      'apps/mobile/src/a.tsx',
      'apps/mobile/package.json',
      'pipeline/records/a.ts',
      'data/states/ca.yaml',
      'packages/rules/src/x.ts',
      'docs/crawl-policy.md',
      'README.md',
      '.github/workflows/pipeline-records.yml',
      '.github/workflows/nightly.yml',
      'scripts/check-workflows.ts',
      'scripts/ci-timing/plan.ts',
      'apps/api-notes/x.md',
      'docker-compose.yml',
    ]) {
      expect(isImagePath(path), path).toBe(false);
    }
    expect(imagesOf(['pipeline/a.ts', 'apps/mobile/src/b.tsx'])).toBe('skip');
    expect(imagesOf(['pipeline/a.ts', 'apps/worker/src/b.ts'])).toBe('run');
    expect(imagesOf([])).toBe('run');
    expect(imagesOf(null)).toBe('run');
  });

  it('every repository file the image builds copy is an image input, except the web bundle', () => {
    const sources: string[] = [];
    for (const name of ['api', 'worker', 'backup']) {
      const dockerfile = readFileSync(join(ROOT, `docker/${name}.Dockerfile`), 'utf8');
      for (const line of dockerfile.split('\n')) {
        const words = line.trim().split(/\s+/);
        if (words[0] !== 'COPY') {
          continue;
        }
        const paths = words.slice(1).filter((word) => !word.startsWith('--'));
        for (const source of paths.slice(0, -1)) {
          const path = source.replace(/^\/app\/?/, '');
          if (path !== '' && path !== '.' && !path.split('/').includes('node_modules')) {
            sources.push(path);
          }
        }
      }
    }
    expect(sources).toContain('packages/cards/assets/fonts');
    expect(sources).toContain('scripts/fetch-models.ts');
    const outside = sources.filter(
      (path) => path !== 'apps/mobile/dist' && !isImagePath(path) && !isImagePath(`${path}/x`),
    );
    expect(outside).toEqual([]);
  });

  it('a branch skips images unless it changes a server or image input', () => {
    // A pipeline-only change: web, e2e and images are all skipped.
    expect(
      decide({ ...base, changed: ['pipeline/records/a.ts', 'data/states/ca.yaml'] }),
    ).toMatchObject({ scope: 'scoped', images: 'skip', mode: 'split', reuse: '' });
    // An app-only change runs web and e2e but not the server images.
    expect(decide({ ...base, changed: ['apps/mobile/src/a.tsx'] })).toMatchObject({
      scope: 'full',
      images: 'skip',
    });
    // packages/ai is scoped for web and e2e, but the worker image bundles it.
    expect(decide({ ...base, changed: ['packages/ai/src/y.ts'] })).toMatchObject({
      scope: 'scoped',
      images: 'run',
    });
    // Generated source-register files stay scoped for web/e2e while still triggering images.
    expect(
      decide({
        ...base,
        changed: [
          'data/sources.yaml',
          'packages/shared/src/freshness/source-cadences.ts',
          'packages/shared/src/legal/source-credits.ts',
          'packages/db/src/bundle/source-hosts.ts',
          'apps/api/assets/documents/en/credits.md',
        ],
      }),
    ).toMatchObject({
      scope: 'scoped',
      images: 'run',
    });
    for (const path of ['apps/api/src/a.ts', 'pnpm-lock.yaml', '.github/workflows/ci.yml']) {
      expect(decide({ ...base, changed: ['apps/mobile/src/a.tsx', path] }).images, path).toBe(
        'run',
      );
    }
    expect(decide({ ...base, changed: null }).images).toBe('run');
    expect(decide({ ...base, changed: [] }).images).toBe('run');
    expect(decide({ ...base, inputs: { ...base.inputs, full: true } }).images).toBe('run');
    expect(decide({ ...base, event: 'pull_request', branch: '12/merge' }).images).toBe('skip');
    expect(decide(base).reasons).toContain('images skipped: no server or image input changed');
  });

  it('main, staging, production and a scheduled run always build the images', () => {
    for (const branch of ['main', 'staging', 'production']) {
      for (const event of ['push', 'workflow_dispatch', 'schedule']) {
        expect(decide({ ...base, event, branch }).images, `${event} ${branch}`).toBe('run');
      }
    }
    expect(decide({ ...base, event: 'schedule', branch: 'stage/x' })).toMatchObject({
      scope: 'full',
      images: 'run',
      mode: 'split',
    });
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

  it('diffs HEAD^1..HEAD on a 2-parent pull_request merge commit and falls back when HEAD has 1 parent', () => {
    const mergeCalls: string[] = [];
    const fakeMerge = (args: readonly string[]): string => {
      mergeCalls.push(args.join(' '));
      if (args[0] === 'rev-parse') {
        return 'deadbeef\n';
      }
      if (args[0] === 'diff') {
        return 'data/local-contests.yaml\n';
      }
      throw new Error(`unexpected git call: ${args.join(' ')}`);
    };
    expect(changedFiles('stale-base-sha', fakeMerge, 'pull_request')).toEqual([
      'data/local-contests.yaml',
    ]);
    expect(mergeCalls).toEqual([
      'rev-parse --verify --quiet HEAD^2',
      'diff --name-only --no-renames HEAD^1 HEAD',
    ]);

    const singleParentCalls: string[] = [];
    const fakeSingleParent = (args: readonly string[]): string => {
      singleParentCalls.push(args.join(' '));
      if (args[0] === 'rev-parse') {
        throw new Error('Needed a single revision');
      }
      if (args[0] === 'merge-base') {
        return 'base123\n';
      }
      return 'pipeline/a.ts\n';
    };
    expect(changedFiles('pr-base-sha', fakeSingleParent, 'pull_request')).toEqual([
      'pipeline/a.ts',
    ]);
    expect(singleParentCalls).toEqual([
      'rev-parse --verify --quiet HEAD^2',
      'merge-base pr-base-sha HEAD',
      'diff --name-only --no-renames base123 HEAD',
    ]);
    expect(changedFiles('', fakeSingleParent, 'pull_request')).toBeNull();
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

  it('never reuses a run that skipped only the images', async () => {
    const found = await lookup({
      'workflows/ci.yml/runs': { workflow_runs: [run(40)] },
      'runs/40/jobs': jobs({ images: 'skipped' }),
    });
    expect(found.run).toBeNull();
    expect(found.notes).toEqual([
      'run 40: no green images',
      'no earlier green full run of this commit',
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
      outputs: { scope: 'full', images: 'run', reuse: '', mode: 'split', ...outputs },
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

  it('a scoped run may skip web and e2e, and images only when the plan said skip', () => {
    const skipped = { web: 'skipped', images: 'skipped', e2e: 'skipped' };
    const pipelineOnly = verdict(needs(skipped, { scope: 'scoped', images: 'skip' }));
    expect(pipelineOnly.ok).toBe(true);
    expect(pipelineOnly.lines).toContain('images: skipped (no image input changed)');
    expect(verdict(needs(skipped)).errors).toEqual([
      'web: skipped',
      'images: skipped',
      'e2e: skipped',
    ]);
    expect(verdict(needs(skipped, { scope: 'scoped' })).errors).toEqual(['images: skipped']);
    expect(verdict(needs({ unit: 'skipped' }, { scope: 'scoped' })).errors).toEqual([
      'unit: skipped',
    ]);
  });

  it('an app-only run may skip images alone, and never on a missing images output', () => {
    expect(verdict(needs({ images: 'skipped' }, { images: 'skip' })).ok).toBe(true);
    expect(verdict(needs({ web: 'skipped' }, { images: 'skip' })).errors).toEqual(['web: skipped']);
    const noOutput = needs({ images: 'skipped' });
    Reflect.deleteProperty(noOutput.plan.outputs, 'images');
    expect(verdict(noOutput).errors).toEqual(['images: skipped']);
    expect(verdict(needs({ images: 'failure' }, { images: 'skip' })).errors).toEqual([
      'images: failure',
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
      flakyTests: [],
    });
  });

  it('fails a behavioural failure beside screenshot ones', () => {
    const result = classify('failure', report('playwright-behavioural.json'));
    expect(result.verdict).toBe('fail');
    expect(result.reasons).toEqual([
      'behavioural failure: journeys/office.spec.ts > the follow button [chromium]: expect(locator).toBeVisible() failed',
    ]);
  });

  // A real Playwright 1.65 report of soft comparisons (colour escapes, call logs and code snippets
  // kept): two tests differ only in pictures, one fails a later step after its picture, and one
  // times out on a locator inside shot(), whose snippet shows the toHaveScreenshot line.
  it('reads every error of a test that compares its pictures softly', () => {
    const result = classify('failure', report('playwright-soft-shots.json'));
    expect(result).toEqual({
      verdict: 'fail',
      reasons: [
        'behavioural failure: journey.spec.ts > a screenshot differs and a later step fails [phone-light]: expect(locator).toBeVisible() failed',
        'behavioural failure: journey.spec.ts > a step inside shot fails before the comparison [phone-light]: locator.waitFor: Timeout 300ms exceeded.',
      ],
      screenshotTests: [
        'journey.spec.ts > only a screenshot differs [phone-light]',
        'journey.spec.ts > a baseline is missing [phone-light]',
      ],
      flakyTests: [],
    });
  });

  it('forgives a soft run whose tests only differ in pictures', () => {
    type Spec = { title: string };
    const full = report('playwright-soft-shots.json') as { suites: { specs: Spec[] }[] };
    const forgiven = ['only a screenshot differs', 'a baseline is missing'];
    const shotsOnly = {
      ...full,
      suites: full.suites.map((suite) => ({
        ...suite,
        specs: suite.specs.filter((spec) => forgiven.includes(spec.title)),
      })),
    };
    expect(classify('failure', shotsOnly)).toEqual({
      verdict: 'screenshots-only',
      reasons: [],
      screenshotTests: [
        'journey.spec.ts > only a screenshot differs [phone-light]',
        'journey.spec.ts > a baseline is missing [phone-light]',
      ],
      flakyTests: [],
    });
  });

  it('judges a screenshot error by its headline, not by its snippet or call log', () => {
    const esc = String.fromCharCode(27);
    const dim = (value: string): string => `${esc}[2m${value}${esc}[22m`;
    const coloured = `Error: ${dim('expect(')}page${dim(').')}toHaveScreenshot${dim('(')}expected${dim(')')} failed\n\n  12 pixels are different.`;
    expect(headline(coloured)).toBe('expect(page).toHaveScreenshot(expected) failed');
    const screenshot = [
      coloured,
      'expect(locator).toHaveScreenshot(expected) failed',
      "Error: A snapshot doesn't exist at /w/__screenshots__/phone-dark/feed.spec.ts/feed-top.png, writing actual.",
      "A snapshot doesn't exist at /w/__screenshots__/desktop-light/office.spec.ts/office.png.",
    ];
    for (const message of screenshot) {
      expect(isScreenshotError({ message })).toBe(true);
    }
    const snippet =
      '\n\n   at helpers/shot.ts:21\n\n> 21 |   await expect.soft(page).toHaveScreenshot(`${name}.png`, {';
    const behavioural = [
      `TimeoutError: page.evaluate: Timeout 30000ms exceeded.${snippet}`,
      `Error: expect(locator).toBeVisible() failed\n\nCall log:\n  - Expect "soft toHaveScreenshot(x.png)"`,
      'Error: largest paint\n\nexpect(page).toHaveScreenshot(expected) failed',
      'Test timeout of 30000ms exceeded.',
      "Error: A snapshot doesn't exist at /w/__snapshots__/feed.aria.yml, writing actual.",
      'Error: expect(page).not.toHaveScreenshot(expected) failed',
      '',
    ];
    for (const message of behavioural) {
      expect(isScreenshotError({ message })).toBe(false);
    }
    expect(isScreenshotError('expect(page).toHaveScreenshot(expected) failed')).toBe(false);
  });

  it('judges a retried test by its final attempt', () => {
    const differs = { message: 'Error: expect(page).toHaveScreenshot(expected) failed' };
    const missing = {
      message:
        "Error: A snapshot doesn't exist at /w/__screenshots__/a.spec.ts/b.png, writing actual.",
    };
    const click = { message: 'Error: locator.click: Timeout' };
    const run = (results: unknown[]): unknown => ({
      suites: [
        {
          specs: [
            {
              title: 'a journey',
              file: 'a.spec.ts',
              tests: [{ projectName: 'phone-light', status: 'unexpected', results }],
            },
          ],
        },
      ],
      errors: [],
    });
    const name = 'a.spec.ts > a journey [phone-light]';
    // Several pictures differ in one attempt, and nothing else fails: forgiven.
    expect(
      classify('failure', run([{ status: 'failed', errors: [differs, missing, differs] }])),
    ).toEqual({
      verdict: 'screenshots-only',
      reasons: [],
      screenshotTests: [name],
      flakyTests: [],
    });
    // The final attempt fails a step after its pictures: a behavioural failure.
    expect(
      classify(
        'failure',
        run([
          { retry: 0, status: 'failed', errors: [differs, missing] },
          { retry: 1, status: 'failed', errors: [differs, click] },
        ]),
      ).reasons,
    ).toEqual([`behavioural failure: ${name}: locator.click: Timeout`]);
    // An earlier attempt failed a step and the final one only its pictures: flaky, not failing.
    expect(
      classify(
        'failure',
        run([
          { retry: 0, status: 'failed', errors: [differs, click] },
          { retry: 1, status: 'failed', errors: [differs] },
        ]),
      ),
    ).toEqual({
      verdict: 'screenshots-only',
      reasons: [],
      screenshotTests: [name],
      flakyTests: [name],
    });
    // The final attempt is the highest retry, wherever the report lists it.
    expect(
      classify(
        'failure',
        run([
          { retry: 1, status: 'failed', errors: [differs, click] },
          { retry: 0, status: 'failed', errors: [differs] },
        ]),
      ).verdict,
    ).toBe('fail');
    expect(
      classify('failure', run([{ status: 'timedOut', errors: [differs, differs] }])).reasons,
    ).toEqual([`behavioural failure: ${name}: the attempt ended timedOut`]);
    expect(classify('failure', run([{ status: 'failed', errors: [] }])).reasons).toEqual([
      `behavioural failure: ${name}: a failed attempt without errors`,
    ]);
    expect(classify('failure', run([])).reasons).toEqual([
      `behavioural failure: ${name}: an unexpected outcome`,
    ]);
  });

  it('judges one unexpected test for the flake report', () => {
    const differs = { message: 'Error: expect(page).toHaveScreenshot(expected) failed' };
    const deleted = { message: "Error: E-POST-03 deletes the attempt's post\n\nexpect(received)" };
    expect(
      judgeUnexpected({
        results: [
          { status: 'failed', errors: [differs, deleted] },
          { status: 'failed', errors: [differs] },
        ],
      }),
    ).toEqual({ kind: 'screenshots', earlierCause: "E-POST-03 deletes the attempt's post" });
    expect(judgeUnexpected({ results: [{ status: 'failed', errors: [differs] }] })).toEqual({
      kind: 'screenshots',
      earlierCause: null,
    });
    expect(judgeUnexpected(null)).toEqual({ kind: 'behavioural', cause: 'an unexpected outcome' });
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

  it('runs static lint through the cached parallel runner with full git history', () => {
    const staticSteps = (workflow.jobs.static?.steps ?? []) as {
      uses?: string;
      with?: Record<string, unknown>;
      env?: Record<string, unknown>;
      run?: string;
    }[];
    const checkout = staticSteps.find((step) => step.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with).toMatchObject({ 'fetch-depth': 0, filter: 'blob:none' });
    const lintCache = staticSteps.find(
      (step) =>
        step.uses?.startsWith('actions/cache@') &&
        step.with?.path === '${{ runner.temp }}/lint-cache',
    );
    expect(lintCache).toBeDefined();
    expect(String(lintCache?.with?.key)).toContain('eslint.config.ts');
    expect(String(lintCache?.with?.key)).toContain('.prettierrc.json');
    const lintStep = staticSteps.find((step) => step.run?.includes('scripts/ci-timing/lint.ts'));
    expect(lintStep?.run).toBe(
      'pnpm exec tsx scripts/ci-timing/lint.ts --cache "$RUNNER_TEMP/lint-cache" --scope "$TEST_SCOPE"',
    );
    expect(lintStep?.env).toEqual({
      PR_BASE_SHA: '${{ github.event.pull_request.base.sha }}',
      EVENT_NAME: '${{ github.event_name }}',
      TEST_SCOPE: '${{ needs.plan.outputs.test_scope }}',
    });
  });

  it('runs images on the plan images output, and web and e2e on its scope', () => {
    expect(workflow.jobs.plan?.outputs).toMatchObject({
      scope: '${{ steps.plan.outputs.scope }}',
      test_scope: '${{ steps.plan.outputs.test_scope }}',
      images: '${{ steps.plan.outputs.images }}',
      e2e_projects: '${{ steps.plan.outputs.e2e_projects }}',
    });
    expect(workflow.jobs.images?.if).toBe(
      "needs.plan.outputs.reuse == '' && needs.plan.outputs.images == 'run'",
    );
    const scoped = "needs.plan.outputs.reuse == '' && needs.plan.outputs.scope == 'full'";
    for (const name of ['web', 'e2e-shard']) {
      expect(workflow.jobs[name]?.if, name).toBe(scoped);
    }
    // Skipped when its shards are, so that no later run takes the skip for a pass.
    expect(workflow.jobs.e2e?.if).toBe(`always() && ${scoped}`);
  });

  it('runs every Playwright project in a job of its own, and needs them all', () => {
    const config = readFileSync(join(ROOT, 'apps/mobile/playwright.config.ts'), 'utf8');
    const projects = [...config.matchAll(/\{ name: '([\w-]+)', use: /g)].map((match) => match[1]);
    expect(projects.length).toBeGreaterThan(0);
    expect(ALL_E2E_PROJECTS).toEqual(projects);
    expect(PR_E2E_PROJECTS.every((project) => projects.includes(project))).toBe(true);
    const strategy = workflow.jobs['e2e-shard']?.strategy as
      { matrix?: { project?: unknown } } | undefined;
    expect(strategy?.matrix?.project).toBe('${{ fromJSON(needs.plan.outputs.e2e_projects) }}');
    expect(steps('e2e-shard')).toContain('pnpm e2e:web --project="$PROJECT"');
    expect(workflow.jobs.e2e?.needs).toEqual(['plan', 'e2e-shard']);
    expect(steps('e2e').at(-1)).toContain('test "$SHARDS_RESULT" = success');
  });

  it('runs the suites through their package scripts or scoped projects, with dynamic shard counts', () => {
    const scripts = (
      JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
        scripts: Record<string, string>;
      }
    ).scripts;
    expect(scripts.test).toBe("vitest run --project 'unit:*' --project 'dom:*'");
    expect(scripts['test:integration']).toBe("vitest run --project 'int:*'");
    const config = '--config scripts/ci-timing/vitest.shard.config.ts';
    expect(steps('unit-shard')[0]).toContain(
      `pnpm test ${config} --shard="$SHARD/$UNIT_COUNT" --passWithNoTests`,
    );
    expect(steps('unit-full')[0]).toContain(`pnpm test ${config}`);
    expect(matrix('unit-shard')).toBe('${{ fromJSON(needs.plan.outputs.unit_shards) }}');
    expect(steps('unit').at(-1)).toContain('--suite unit --count "$UNIT_COUNT"');
    expect(steps('integration-shard').at(-1)).toContain(
      `pnpm test:integration ${config} --shard="$SHARD/$INTEGRATION_COUNT" --passWithNoTests`,
    );
    expect(steps('integration-full').at(-1)).toContain(`pnpm test:integration ${config}`);
    expect(matrix('integration-shard')).toBe(
      '${{ fromJSON(needs.plan.outputs.integration_shards) }}',
    );
    expect(steps('integration').at(-1)).toContain(
      '--suite integration --count "$INTEGRATION_COUNT"',
    );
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

describe('nightly.yml', () => {
  type Step = { if?: string; uses?: string; run?: string; env?: Record<string, string> };
  type Job = {
    needs?: string[];
    if?: string;
    env?: Record<string, string>;
    services?: Record<string, unknown>;
    strategy?: { matrix?: { shard?: number[] }; 'fail-fast'?: boolean };
    steps: Step[];
  };
  const { jobs } = parse(readFileSync(join(ROOT, '.github/workflows/nightly.yml'), 'utf8')) as {
    jobs: Record<string, Job>;
  };
  const PARTS = ['verify-static', 'verify-unit', 'verify-integration', 'verify-web'];
  const SHARDS = { 'verify-unit': 'unit', 'verify-integration': 'integration' } as const;
  // Started by its schedule, or by hand to catch up on a run that was held.
  const whole = "(github.event_name != 'workflow_dispatch' || inputs.catch_up)";
  const wanted = `${whole} || inputs.only != 'maestro-android'`;
  const runs = (name: string): string[] =>
    (jobs[name]?.steps ?? []).flatMap((step) => (step.run === undefined ? [] : [step.run]));

  it('the parts run every command of pnpm verify', () => {
    const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const commands = (scripts.verify ?? '').split('&&').map((command) => command.trim());
    expect(commands.length).toBeGreaterThan(1);
    const inParts = PARTS.flatMap(runs)
      .filter((run) => run.startsWith('pnpm '))
      .map((run) => run.split(' --config ')[0]);
    expect([...inParts].sort()).toEqual([...commands].sort());
  });

  it('the parts always run in full: no cache, no plan and no condition of their own', () => {
    for (const name of PARTS) {
      const job = jobs[name];
      expect(job?.if, name).toBe(wanted);
      expect(job?.needs, name).toBeUndefined();
      const pnpmSteps = job?.steps.filter((step) => step.run?.startsWith('pnpm ')) ?? [];
      expect(pnpmSteps.every((step) => step.if === undefined)).toBe(true);
      expect(job?.steps.some((step) => step.uses?.startsWith('actions/cache@'))).toBe(false);
    }
  });

  it('the shards run shuffled, and the last job checks as many as there are', () => {
    for (const [name, suite] of Object.entries(SHARDS)) {
      const job = jobs[name];
      const shards = job?.strategy?.matrix?.shard ?? [];
      expect(shards).toEqual(shards.map((_, index) => index + 1));
      expect(job?.strategy?.['fail-fast']).toBe(false);
      const test = job?.steps.find((step) => step.run?.includes('vitest.shard.config.ts'));
      expect(test?.run).toMatch(new RegExp(`--shard="\\$SHARD/${String(shards.length)}"$`));
      expect(test?.env).toMatchObject({ TEST_SHUFFLE: '1', CI_TIMING_SUITE: suite });
      const check = jobs.verify?.steps.find((step) => step.run?.includes(`--suite ${suite} `));
      expect(check?.run).toContain(`--count ${String(shards.length)} `);
      expect(check?.if).toBe('always()');
      expect(check?.env).toEqual({
        MODE: 'split',
        SHARDS_RESULT: `\${{ needs.${name}.result }}`,
      });
    }
    expect(Object.keys(jobs['verify-integration']?.services ?? {})).toEqual([
      'postgres',
      'seaweedfs',
    ]);
  });

  it('verify needs every part and passes only when each succeeded', () => {
    const verify = jobs.verify;
    expect(verify?.needs).toEqual(PARTS);
    expect(verify?.if).toBe(`always() && (${wanted})`);
    const step = verify?.steps[0];
    const names = Object.keys(step?.env ?? {});
    expect(Object.values(step?.env ?? {})).toEqual(
      PARTS.map((part) => `\${{ needs.${part}.result }}`),
    );
    const status = (results: Record<string, string>): number | null =>
      spawnSync('bash', ['-e', '-c', step?.run ?? ''], {
        env: { PATH: process.env.PATH ?? '', ...results },
      }).status;
    const green = Object.fromEntries(names.map((name) => [name, 'success']));
    expect(status(green)).toBe(0);
    for (const name of names) {
      for (const result of ['failure', 'cancelled', 'skipped', '']) {
        expect(status({ ...green, [name]: result }), `${name} ${result}`).toBe(1);
      }
    }
  });

  it('a dispatch for verify or for maestro-android runs nothing else', () => {
    expect(jobs['maestro-android']?.if).toBe(`${whole} || inputs.only != 'verify'`);
    for (const name of ['migration-compat', 'bucket-smoke', 'pipeline-tests', 'map-glyphs']) {
      expect(jobs[name]?.if, name).toContain(`${whole} || inputs.only == 'all'`);
    }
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

  it('reads a heap exported before the tsc steps, and no other export', () => {
    const script =
      'export NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=7168" && tsc -p tsconfig.json';
    expect(tscConfigs(script)).toEqual(['tsconfig.json']);
    expect(tscHeap(script)).toBe('--max-old-space-size=7168');
    expect(tscHeap('tsc -p tsconfig.json')).toBeNull();
    expect(tscConfigs('export NODE_OPTIONS="--inspect" && tsc -p tsconfig.json')).toBeNull();
  });

  it("gives a step its package's heap after the options already set", () => {
    const step = { dir: 'pipeline', config: 'tsconfig.json', heap: '--max-old-space-size=7168' };
    expect(stepEnv(step, { A: 'b' })).toEqual({ A: 'b', NODE_OPTIONS: step.heap });
    expect(stepEnv(step, { NODE_OPTIONS: '--max-old-space-size=4096' })['NODE_OPTIONS']).toBe(
      '--max-old-space-size=4096 --max-old-space-size=7168',
    );
    const plain = { A: 'b' };
    expect(stepEnv({ dir: '.', config: 'tsconfig.json' }, plain)).toBe(plain);
  });

  it('the pipeline type check states a heap above the Node default of 4 GiB', () => {
    const steps = (typecheckSteps(ROOT) ?? []).filter((step) => step.dir === 'pipeline');
    expect(steps).toHaveLength(1);
    const heap = /^--max-old-space-size=(\d+)$/.exec(steps[0]?.heap ?? '');
    expect(Number(heap?.[1])).toBeGreaterThanOrEqual(7168);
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
    const ordered = orderTypecheckSteps(list);
    expect(ordered[0]?.dir).toBe('pipeline');
    expect(parseTypecheckScope('data')).toBe('data');
    expect(parseTypecheckScope('app')).toBe('app');
    expect(parseTypecheckScope('unknown')).toBe('full');
    expect(filterTypecheckSteps(list, 'data').some((step) => step.dir.startsWith('apps/'))).toBe(
      false,
    );
    expect(filterTypecheckSteps(list, 'app').some((step) => step.dir === 'pipeline')).toBe(false);
  });
});
