import { RunRecordSchema } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.ts';
import type { PipelineEnv } from '../env.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { parseArgs } from './args.ts';
import { bucketKeys } from './bucket.ts';
import {
  RunCountError,
  addRunCounts,
  buildRunRecord,
  outcomeOf,
  resetRunCounts,
  runCounts,
  scopeOf,
  triggerOf,
  workflowFileOf,
  writeRunRecord,
} from './run-record.ts';
import type { RunRecordInput } from './run-record.ts';
import { createRunContext, NO_FETCHER } from './runner.ts';

const FIXTURE_ENV: Readonly<Record<string, string>> = {
  DATA_BUCKET: 'fixture-bucket',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture-access-id',
  DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
  FEC_API_KEY: 'fixture-key',
  ANTHROPIC_API_KEY: 'fixture-ai-key',
};
const REF = 'fixture-owner/fixture-repo/.github/workflows/pipeline-filings.yml@refs/heads/main';
const RECORD_ID = '0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a59';
const STARTED = new Date('2026-12-06T10:00:00.000Z');
const FINISHED = new Date('2026-12-06T10:05:00.000Z');

function env(extra: Readonly<Record<string, string>> = {}): PipelineEnv {
  return loadEnv({ ...FIXTURE_ENV, ...extra }, captureLogger().log);
}

function input(overrides: Partial<RunRecordInput> = {}): RunRecordInput {
  return {
    runId: '12345678-1',
    env: env({ GITHUB_WORKFLOW_REF: REF, GITHUB_JOB: 'filings', GITHUB_EVENT_NAME: 'schedule' }),
    command: 'filings',
    args: parseArgs(['filings', '--state', 'NC']),
    startedAt: STARTED,
    finishedAt: FINISHED,
    exitCode: 0,
    thrown: null,
    counts: {},
    gitSha: null,
    recordId: RECORD_ID,
    ...overrides,
  };
}

afterEach(() => {
  resetRunCounts();
});

describe('the run record', () => {
  it('workflow file only', () => {
    expect(workflowFileOf(REF)).toBe('pipeline-filings.yml');
    expect(workflowFileOf(null)).toBeNull();
    expect(workflowFileOf('not a reference')).toBeNull();
    expect(workflowFileOf('o/r/.github/workflows/Pipeline Filings.yml@refs/heads/main')).toBeNull();
    const record = buildRunRecord(input());
    expect(RunRecordSchema.parse(record)).toEqual(record);
    expect(record.workflow).toBe('pipeline-filings.yml');
    expect(record.job).toBe('filings');
    const text = JSON.stringify(record);
    expect(text).not.toContain('fixture-owner');
    expect(text).not.toContain('refs/heads');
    expect(text).not.toContain('.github');
  });

  it('trigger', () => {
    expect(triggerOf('schedule')).toBe('schedule');
    expect(triggerOf('workflow_dispatch')).toBe('dispatch');
    expect(triggerOf('push')).toBe('dispatch');
    expect(triggerOf(null)).toBe('hand');
    const byHand = buildRunRecord(input({ env: env() }));
    expect(byHand).toMatchObject({ workflow: null, job: null, trigger: 'hand' });
  });

  it('outcome', () => {
    expect(buildRunRecord(input({ exitCode: 1 }))).toMatchObject({
      exit_code: 1,
      outcome: 'failure',
      error_class: null,
    });
    expect(buildRunRecord(input({ counts: { states_done: 3, states_failed: 2 } }))).toMatchObject({
      exit_code: 0,
      outcome: 'partial',
    });
    expect(buildRunRecord(input({ counts: { states_done: 3, states_failed: 0 } }))).toMatchObject({
      outcome: 'success',
    });
    class FixtureStoreError extends Error {
      override readonly name = 'FixtureStoreError';
    }
    const thrown = buildRunRecord(
      input({ thrown: { error: new FixtureStoreError('https://example.gov/private?q=x') } }),
    );
    expect(thrown).toMatchObject({
      exit_code: 1,
      outcome: 'failure',
      error_class: 'FixtureStoreError',
    });
    expect(JSON.stringify(thrown)).not.toContain('example.gov');
    expect(buildRunRecord(input({ thrown: { error: 'a string' } })).error_class).toBe('Error');
    expect(outcomeOf(2, false, {})).toBe('failure');
  });

  it('scope keeps three flags', () => {
    const args = parseArgs([
      'datasets',
      'seed',
      '--state',
      'NC',
      '--file',
      '/x',
      '--source-url',
      'https://www.example.gov/data.csv',
    ]);
    expect(scopeOf(args)).toBe('state NC');
    expect(scopeOf(parseArgs(['crawl-daily', '--shard', 'NC-0', '--budget-minutes', '30']))).toBe(
      'shard NC-0',
    );
    expect(scopeOf(parseArgs(['known', '--states', 'WA,NC']))).toBe('state WA,NC');
    expect(scopeOf(parseArgs(['known', '--state', 'all']))).toBe('state all');
    expect(scopeOf(parseArgs(['housekeeping']))).toBeNull();
    // A shard value of another form is left out.
    expect(scopeOf(parseArgs(['crawl-daily', '--shard', '/etc/x']))).toBeNull();
    const record = buildRunRecord(
      input({ command: 'datasets seed', args, counts: {}, env: env() }),
    );
    expect(record.scope).toBe('state NC');
    expect(JSON.stringify(record)).not.toContain('example.gov');
    expect(JSON.stringify(record)).not.toContain('/x');
  });

  it('a scope longer than 120 characters is cut', () => {
    const all =
      'AL,AK,AZ,AR,CA,CO,CT,DE,FL,GA,HI,ID,IL,IN,IA,KS,KY,LA,ME,MD,MA,MI,MN,MS,MO,MT,NE,NV,NH,NJ,NM,NY,NC,ND,OH,OK,OR';
    const scope = scopeOf(parseArgs(['known', '--state', all, '--shard', 'NC-1'])) ?? '';
    expect(scope.length).toBe(120);
    expect(scope.startsWith(`state ${all.slice(0, 20)}`)).toBe(true);
  });

  it('counts add up across calls and refuse a key or value a record cannot hold', () => {
    addRunCounts({ states_done: 2, rows_written: 10 });
    addRunCounts({ rows_written: 5, pages_checked: 0 });
    expect(runCounts()).toEqual({ pages_checked: 0, rows_written: 15, states_done: 2 });
    expect(() => {
      addRunCounts({ Pages: 1 });
    }).toThrow(RunCountError);
    expect(() => {
      addRunCounts({ rows: -1 });
    }).toThrow(RunCountError);
    expect(() => {
      addRunCounts({ rows: 1.5 });
    }).toThrow(RunCountError);
    resetRunCounts();
    expect(runCounts()).toEqual({});
  });

  it('a record is written under the UTC day it started, and a failed write is logged, never thrown', async () => {
    const { log, lines } = captureLogger();
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: env(),
      now: STARTED,
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    const record = buildRunRecord(input({ counts: { rows_written: 4 } }));
    await writeRunRecord(ctx, record);
    expect(
      await bucket.getJson(bucketKeys.runRecord('2026-12-06', RECORD_ID), RunRecordSchema),
    ).toEqual(record);
    // A record that fails its schema is not written; the failure is a log line with its class.
    await writeRunRecord(ctx, { ...record, counts: { Bad: 1 } });
    expect(lines.filter((line) => line.parsed.event === 'run_record.write_failed')).toEqual([
      expect.objectContaining({ parsed: expect.objectContaining({ errorClass: 'ZodError' }) }),
    ]);
  });
});
