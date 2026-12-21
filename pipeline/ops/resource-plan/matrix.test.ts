import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { beforeAll, describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { SAMPLE_WORKFLOW } from './__fixtures__/zz-dispatches.ts';
import {
  REPAIRS,
  conflictMatrix,
  coordinatedResources,
  renderMatrix,
  scheduleOverlap,
} from './matrix.ts';
import type { ConflictMatrix } from './matrix.ts';
import { consumersOf } from './resources.ts';
import { chainMinutes, readWorkflowFacts, runGroupOf, workflowFacts } from './workflow-facts.ts';
import type { JobFacts } from './workflow-facts.ts';

const GOLDEN = new URL('./__golden__/conflict-matrix.md', import.meta.url);

let facts: JobFacts[] = [];
let matrix: ConflictMatrix;

beforeAll(async () => {
  facts = await readWorkflowFacts(repoRoot());
  matrix = conflictMatrix(facts);
});

function pair(resource: string, a: string, b: string = a) {
  const found = matrix.pairs.find(
    (entry) =>
      entry.resource === resource &&
      ((entry.a === a && entry.b === b) || (entry.a === b && entry.b === a)),
  );
  if (found === undefined) throw new Error(`no pair ${resource} ${a} ${b}`);
  return found;
}

function fact(workflow: string, job: string): JobFacts {
  const found = facts.find((entry) => entry.workflow === workflow && entry.job === job);
  if (found === undefined) throw new Error(`no job ${workflow}#${job}`);
  return found;
}

describe('the workflow facts', () => {
  it('reads the run group, its split commands, a per-state group and its queue', () => {
    const sample = workflowFacts('pipeline-sample.yml', SAMPLE_WORKFLOW);
    const read = sample.find((entry) => entry.job === 'read');
    expect(read?.runGroup).toEqual({ name: 'pipeline-sample', splitCommands: ['read'] });
    expect(read?.jobGroup).toEqual({
      name: 'pipeline-sample-state-<ST>',
      perState: true,
      queue: 'max',
    });
    expect(read?.maxParallel).toBe('planned');
    expect(read?.keys).toEqual(['FEC_API_KEY']);
    // A job that names no command runs for the commands of the job whose output it requires,
    // and on that job's crons.
    expect(read?.dispatch).toEqual(['read']);
    expect(read?.crons).toEqual(['7 1 * * *']);
    expect(runGroupOf('pipeline-ops')).toEqual({ name: 'pipeline-ops', splitCommands: [] });
  });

  it('counts a publish only for a call that publishes, and leaves out production-only jobs', () => {
    const sample = workflowFacts('pipeline-sample.yml', SAMPLE_WORKFLOW);
    const publish = sample.find((entry) => entry.job === 'publish');
    expect(publish?.publishes).toEqual(['full']);
    expect(publish?.dispatch).toEqual([]);
    expect(sample.find((entry) => entry.job === 'plan')?.publishes).toEqual([]);
    expect(sample.find((entry) => entry.job === 'promote')?.productionOnly).toBe(true);
    expect(consumersOf(sample).map((c) => `${c.resource} ${c.job}`)).toEqual([
      'fec-api-key read',
      'pipeline-sample-state read',
      'publish-full publish',
    ]);
    // A run of publish lasts the chain of limits that ends with it: plan, read, publish.
    expect(chainMinutes(sample, 'pipeline-sample.yml', 'publish')).toBe(15 + 120 + 30);
  });

  it('finds every holder of the FEC and Corpus Law keys in the workflows', () => {
    const holders = (resource: string): string[] =>
      matrix.resources.find((entry) => entry.id === resource)?.writers.slice() ?? [];
    expect(holders('fec-api-key')).toEqual([
      'pipeline-base.yml#finance-links',
      'pipeline-base.yml#people',
      'pipeline-filings.yml#national',
      'pipeline-money.yml#daily',
      'pipeline-money.yml#dispatch',
      'pipeline-money.yml#weekly',
      'pipeline-results.yml#money',
      'pipeline-results.yml#spike-fec-selftest',
    ]);
    expect(holders('corpus-law-ledger')).toEqual([
      'pipeline-crawl.yml#collect',
      'pipeline-local.yml#charters',
    ]);
    expect(holders('pipeline-results-state')).toEqual([
      'pipeline-ops.yml#results-rekey',
      'pipeline-results.yml#browser-exports',
      'pipeline-results.yml#history',
      'pipeline-results.yml#results',
    ]);
  });
});

describe('the conflict matrix', () => {
  it('matches the published matrix beside this module', () => {
    const text = renderMatrix(matrix);
    if (env['UPDATE_GOLDEN'] === '1') writeFileSync(GOLDEN, text);
    if (!existsSync(GOLDEN)) {
      throw new Error('conflict-matrix.md is missing; run the test once with UPDATE_GOLDEN=1');
    }
    expect(readFileSync(GOLDEN, 'utf8')).toBe(text);
  });

  it('keeps one writer for each state of the results store: live and history share its group', () => {
    const shared = pair(
      'pipeline-results-state',
      'pipeline-results.yml#history',
      'pipeline-results.yml#results',
    );
    expect(shared.protection).toBe('job_group');
    expect(shared.verdict).toBe('serialized');
    expect(fact('pipeline-results.yml', 'results').jobGroup).toEqual(
      fact('pipeline-results.yml', 'history').jobGroup,
    );
    // A waiting job keeps its place: no arrival cancels it.
    expect(fact('pipeline-results.yml', 'history').jobGroup?.queue).toBe('max');
    // The browser job that presses a state's exports holds the same group as both.
    for (const other of ['pipeline-results.yml#history', 'pipeline-results.yml#results']) {
      expect(
        pair('pipeline-results-state', 'pipeline-results.yml#browser-exports', other),
        other,
      ).toMatchObject({ protection: 'job_group', verdict: 'serialized' });
    }
    expect(fact('pipeline-results.yml', 'browser-exports').jobGroup).toEqual(
      fact('pipeline-results.yml', 'history').jobGroup,
    );
    // The one-time rekey writes every state's exports outside the group: the dispatcher keeps it
    // apart from both.
    expect(
      pair(
        'pipeline-results-state',
        'pipeline-ops.yml#results-rekey',
        'pipeline-results.yml#history',
      ).verdict,
    ).toBe('dispatcher');
  });

  it('keeps the charter ledger out of the roster matrix and skips the collect day', () => {
    expect(fact('pipeline-local.yml', 'charters').maxParallel).toBeNull();
    expect(fact('pipeline-local.yml', 'local-bodies').needs).toContain('charters');
    expect(pair('corpus-law-ledger', 'pipeline-local.yml#charters').protection).toBe('run_group');
    expect(pair('corpus-law-ledger', 'pipeline-crawl.yml#collect').protection).toBe('one_shard');
    const across = pair(
      'corpus-law-ledger',
      'pipeline-crawl.yml#collect',
      'pipeline-local.yml#charters',
    );
    expect(across).toMatchObject({ verdict: 'dispatcher', overlap: null });
    // Were the matrix four wide with the key, two of its jobs would write the ledger at once.
    const wide = facts.map((entry) =>
      entry.workflow === 'pipeline-local.yml' && entry.job === 'charters'
        ? { ...entry, workflow: 'pipeline-wide.yml', maxParallel: 4 }
        : entry,
    );
    const widened = conflictMatrix(wide).pairs.find(
      (entry) =>
        entry.resource === 'corpus-law-ledger' &&
        entry.a === 'pipeline-wide.yml#charters' &&
        entry.b === entry.a,
    );
    expect(widened?.protection).toBe('matrix_parallel');
  });

  it('keeps a staging replay separate from every other records publisher', () => {
    const manual = fact('pipeline-records.yml', 'dispatch');
    expect(manual.publishes).toEqual(['records']);
    expect(manual.dispatch).toEqual([
      'own-words',
      'records-audit',
      'records-build',
      'records-bundle',
      'records-congress',
    ]);
    for (const name of ['states-build', 'documents-bundle', 'local', 'minutes']) {
      expect(
        pair('publish-records', 'pipeline-records.yml#dispatch', 'pipeline-records.yml#' + name)
          .verdict,
      ).toBe('serialized');
    }
  });

  it('shows every unsafe pair today on the FEC key alone, each with its repair', () => {
    const unsafe = matrix.pairs.filter((entry) => entry.verdict === 'unsafe');
    expect([...new Set(unsafe.map((entry) => entry.resource))]).toEqual(['fec-api-key']);
    for (const entry of unsafe) {
      expect(REPAIRS[entry.resource], entry.a).toBeDefined();
    }
    // The results workflow's own FEC job overlaps others only on schedules it does not own.
    const own = unsafe.filter(
      (entry) =>
        entry.a.startsWith('pipeline-results.yml') || entry.b.startsWith('pipeline-results.yml'),
    );
    expect(own.every((entry) => entry.protection === 'schedule_overlap')).toBe(true);
    expect(
      pair('fec-api-key', 'pipeline-results.yml#money', 'pipeline-results.yml#spike-fec-selftest')
        .verdict,
    ).toBe('serialized');
  });

  it('lists every resource GitHub alone keeps to one writer, the rest falling back to one at a time', () => {
    expect([...coordinatedResources(matrix)].sort()).toEqual([
      'ai-ledger',
      'pipeline-crawl-state',
      'publish-filings',
      'publish-full',
      'publish-money',
      'publish-records',
    ]);
  });
});

describe('the schedule overlap', () => {
  const daily = (job: string, cron: string, minutes: number): JobFacts => ({
    workflow: `pipeline-${job}.yml`,
    job,
    runGroup: { name: `pipeline-${job}`, splitCommands: [] },
    jobGroup: null,
    maxParallel: null,
    needs: [],
    timeoutMinutes: minutes,
    crons: [cron],
    dispatch: [],
    keys: [],
    publishes: [],
    commands: [],
    productionOnly: false,
  });

  it('finds two daily runs whose time limits overlap, and none that end first', () => {
    const early = daily('early', '37 2 * * *', 60);
    const late = daily('late', '17 3 * * *', 30);
    const apart = daily('apart', '0 5 * * *', 30);
    const all = [early, late, apart];
    expect(scheduleOverlap(all, 'x', early, late)).toEqual({
      first: '2027-01-04T02:37:00.000Z',
      runs: 364,
    });
    expect(scheduleOverlap(all, 'x', late, early)?.runs).toBe(364);
    expect(scheduleOverlap(all, 'x', early, apart)).toBeNull();
    // A Sunday run meets the daily one once a week.
    const sunday = daily('sunday', '17 3 * * 0', 30);
    expect(scheduleOverlap([early, sunday], 'x', early, sunday)?.runs).toBe(52);
  });
});
