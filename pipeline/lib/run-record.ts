// PIPE-run-records: one record of every `pnpm pipeline` command that runs, written to the bucket
// after the command returns or throws. A record holds the command, three scope flags, times, the
// exit code, the outcome, the error's class and counts; never a URL, path, host or other argument.
import { execFileSync } from 'node:child_process';
import { RUN_COUNT_KEY, RunRecordSchema, WORKFLOW_FILE, newId } from '@citizenrun/shared';
import type { RunOutcome, RunRecord, RunTrigger } from '@citizenrun/shared';
import type { PipelineEnv } from '../env.ts';
import type { ParsedArgs } from './args.ts';
import { bucketKeys } from './bucket.ts';
import { repoRoot } from './paths.ts';
import type { RunContext } from './runner.ts';

/** A count handed to addRunCounts whose key or value a record cannot hold. */
export class RunCountError extends RangeError {
  override readonly name = 'RunCountError';
}

// The commands' counts for this process's run; RunContext is frozen, so they gather here.
const accumulated = new Map<string, number>();

/** Adds counts into the run's record; a key must be lower snake case and a value a whole number ≥ 0. */
export function addRunCounts(counts: Readonly<Record<string, number>>): void {
  for (const [key, value] of Object.entries(counts)) {
    if (!RUN_COUNT_KEY.test(key)) {
      throw new RunCountError('a run count key is lower snake case of at most 40 characters');
    }
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RunCountError('a run count is a whole number of at least 0');
    }
    accumulated.set(key, (accumulated.get(key) ?? 0) + value);
  }
}

/** Empties the run's counts: at the start of each command, and in tests. */
export function resetRunCounts(): void {
  accumulated.clear();
}

/** The counts added so far, keys in order. */
export function runCounts(): Record<string, number> {
  return Object.fromEntries([...accumulated].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

const WORKFLOW_IN_REF = /\.github\/workflows\/([^/@]+)@/;

/**
 * The workflow file's name from GITHUB_WORKFLOW_REF (`<owner>/<repo>/.github/workflows/<file>@<ref>`):
 * the file name alone, never the rest, which names the repository's owner. Null when absent or unreadable.
 */
export function workflowFileOf(ref: string | null): string | null {
  if (ref === null) {
    return null;
  }
  const file = WORKFLOW_IN_REF.exec(ref)?.[1];
  return file !== undefined && WORKFLOW_FILE.test(file) ? file : null;
}

/** `schedule` for a scheduled run, `dispatch` for any other event, `hand` with no event. */
export function triggerOf(eventName: string | null): RunTrigger {
  if (eventName === null || eventName === '') {
    return 'hand';
  }
  return eventName === 'schedule' ? 'schedule' : 'dispatch';
}

const SCOPE_MAX = 120;
const STATE_CODE = /^[A-Z]{2}$/;
const SHARD = /^[A-Z]{2}-(0|[1-9][0-9]{0,2})$/;

/**
 * The run's scope: only `--state`/`--states` and `--shard` with their values, in that order, joined
 * by a space and cut at 120 characters; null when neither is given. Every other flag is left out.
 */
export function scopeOf(args: ParsedArgs): string | null {
  const parts: string[] = [];
  if (args.states !== null) {
    parts.push('state', args.states === 'all' ? 'all' : args.states.join(','));
  } else {
    // `filings replay` hands its one `--state` on as a flag.
    const state = args.flags.get('state');
    if (state !== undefined && STATE_CODE.test(state)) {
      parts.push('state', state);
    }
  }
  const shard = args.flags.get('shard');
  if (shard !== undefined && SHARD.test(shard)) {
    parts.push('shard', shard);
  }
  return parts.length === 0 ? null : parts.join(' ').slice(0, SCOPE_MAX);
}

/** `failure` for a throw or a non-zero exit, `partial` for exit 0 with a failed state, else `success`. */
export function outcomeOf(
  exitCode: number,
  thrown: boolean,
  counts: Readonly<Record<string, number>>,
): RunOutcome {
  if (thrown || exitCode !== 0) {
    return 'failure';
  }
  return (counts.states_failed ?? 0) > 0 ? 'partial' : 'success';
}

function errorClassOf(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error';
  return (name === '' ? 'Error' : name).slice(0, 100);
}

/** The checkout's commit, or null outside a git checkout. */
export function checkoutSha(): string | null {
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^[0-9a-f]{40}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

export type RunRecordInput = {
  readonly runId: string;
  readonly env: PipelineEnv;
  readonly command: string;
  readonly args: ParsedArgs;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  /** The command's exit code; a command that threw exits 1. */
  readonly exitCode: number;
  /** Set when the command threw: the thrown value. */
  readonly thrown: { readonly error: unknown } | null;
  readonly counts: Readonly<Record<string, number>>;
  readonly gitSha: string | null;
  readonly recordId?: string;
};

/** The record of one run; validated by the bucket's write (RunRecordSchema). */
export function buildRunRecord(input: RunRecordInput): RunRecord {
  const thrown = input.thrown !== null;
  const exitCode = thrown ? 1 : input.exitCode;
  const job = input.env.GITHUB_JOB;
  return {
    version: 1,
    record_id: input.recordId ?? newId(),
    run_id: input.runId,
    workflow: workflowFileOf(input.env.GITHUB_WORKFLOW_REF ?? null),
    job: job === undefined || job === '' ? null : job.slice(0, 100),
    trigger: triggerOf(input.env.GITHUB_EVENT_NAME ?? null),
    command: input.command,
    scope: scopeOf(input.args),
    started_at: input.startedAt.toISOString(),
    finished_at: input.finishedAt.toISOString(),
    exit_code: exitCode,
    outcome: outcomeOf(exitCode, thrown, input.counts),
    error_class: input.thrown === null ? null : errorClassOf(input.thrown.error),
    counts: { ...input.counts },
    git_sha: input.gitSha,
  };
}

/**
 * Writes the record under the UTC day it started. A failure is logged as
 * `run_record.write_failed` with its class and never thrown, so the command's exit code stands.
 */
export async function writeRunRecord(ctx: RunContext, record: RunRecord): Promise<void> {
  try {
    await ctx.bucket.putJson(
      bucketKeys.runRecord(record.started_at.slice(0, 10), record.record_id),
      record,
      RunRecordSchema,
    );
  } catch (error) {
    ctx.log.warn('run_record.write_failed', { errorClass: errorClassOf(error) });
  }
}
