// The facts of the pipeline workflows that decide who may write a shared resource at once: each
// job's run group, its own group, its matrix width, its schedule and dispatch triggers, the
// provider keys it holds and the bundles it publishes. Read from the workflow files, never assumed.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { withoutTwins } from '../../engine/twins.ts';
import { schedulesOf } from '../schedules.ts';

const WORKFLOW_FILE = /^pipeline-[a-z0-9-]+\.yml$/;
/** A run group that sends a dispatch for named states to a group of its own list (D-1025). */
const SPLIT_GROUP =
  /^\$\{\{ \(github\.event_name == 'workflow_dispatch' && (.*)\) && format\('([a-z0-9-]+)-\{0\}', inputs\.states\) \|\| '([a-z0-9-]+)' \}\}$/;
const COMMAND_IS = /inputs\.command == '([a-z0-9-]+)'/g;
const PLAN_OUTPUT = /needs\.plan\.outputs\.(run_[a-z]+) == 'true'/g;
const PIPELINE_CALL = /pnpm run pipeline ([a-z][a-z0-9-]*)(?: ([a-z][a-z0-9-]*))?/g;
/** A need whose output or success the condition requires: the job runs only on that need's crons. */
const REQUIRED_NEED = /needs\.([a-z0-9-]+)\.(?:outputs\.|result == 'success')/g;
const MATRIX_STATE = '${{ matrix.state }}';
/** GitHub's own bound on the jobs of one matrix, the width of a matrix without max-parallel. */
const MATRIX_JOB_LIMIT = 256;

/** The provider keys whose budget the holders share. */
export const PROVIDER_KEYS = [
  'FEC_API_KEY',
  'CORPUS_LAW_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_API_KEY_2',
] as const;
export type ProviderKey = (typeof PROVIDER_KEYS)[number];

/** The pipeline command that moves each bundle kind's pointer; plan, dry and no-publish calls do not. */
export const PUBLISH_COMMANDS: Readonly<Record<string, PublishKind>> = {
  bundle: 'full',
  'filings publish': 'filings',
  'money-bundle': 'money',
  'records-bundle': 'records',
};
export type PublishKind = 'full' | 'filings' | 'money' | 'records';
const NOT_A_PUBLISH = /--plan-out|--no-publish|--dry-run/;

/**
 * The jobs of pipeline-results.yml that name no command run for the commands whose plan output
 * turns them on: the plan sets run_results for all and results, run_money for all and money, and
 * run_history for history alone (and the schedule sets the first two by the hour).
 */
export const PLAN_OUTPUT_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  run_results: ['all', 'results'],
  run_money: ['all', 'money'],
  run_history: ['history'],
};

/**
 * Crons that a job's condition does not show: the results plan turns the money job on at 07 and 08
 * UTC every day in full (so a late FEC nightly file is caught before the 09:07 edition) and at 2,
 * 5, 11, 14, 17, 20 and 23 UTC for `money --due` (D-945), though the hourly cron starts every run.
 */
export const EFFECTIVE_CRONS: Readonly<Record<string, readonly string[]>> = {
  'pipeline-results.yml#money': ['37 7,8 * * *', '37 2,5,11,14,17,20,23 * * *'],
};

/**
 * Crons on which a job holds one resource, where they are fewer than the job's own: the local
 * plan withholds the Corpus Law key from the Sunday schedule, the day of the weekly collect run,
 * and the money job reads the FEC files at the daily 07 and 08 UTC runs only.
 */
export const RESOURCE_CRONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> =
  {
    'pipeline-local.yml#charters': { 'corpus-law-ledger': ['17 3 * * 1-6'] },
    'pipeline-results.yml#money': { 'fec-api-key': ['37 7,8 * * *'] },
  };

export type QueueMode = 'single' | 'max';

/** A run's group: a dispatch of `splitCommands` for named states runs in `<name>-<list>`. */
export type RunGroup = { readonly name: string; readonly splitCommands: readonly string[] };

/** A job's own group; `<ST>` stands for the matrix state in a per-state group. */
export type JobGroup = {
  readonly name: string;
  readonly perState: boolean;
  readonly queue: QueueMode;
};

export type JobFacts = {
  readonly workflow: string;
  readonly job: string;
  readonly runGroup: RunGroup;
  readonly jobGroup: JobGroup | null;
  /** null: not a matrix; 'planned': the plan job's output sets the width. */
  readonly maxParallel: number | 'planned' | null;
  readonly needs: readonly string[];
  readonly timeoutMinutes: number;
  readonly crons: readonly string[];
  /** The dispatch commands that run the job: every command, a list, or none. */
  readonly dispatch: 'any' | readonly string[];
  readonly keys: readonly ProviderKey[];
  readonly publishes: readonly PublishKind[];
  readonly commands: readonly string[];
  /** Runs only where production is ready: outside the staging lane. */
  readonly productionOnly: boolean;
};

const StepSchema = z.looseObject({
  run: z.string().optional(),
  env: z.record(z.string(), z.unknown()).optional(),
});
const JobSchema = z.looseObject({
  if: z.union([z.string(), z.boolean()]).optional(),
  needs: z.union([z.string(), z.array(z.string())]).optional(),
  'timeout-minutes': z.number().int().positive(),
  env: z.record(z.string(), z.unknown()).optional(),
  concurrency: z
    .looseObject({ group: z.string(), queue: z.enum(['single', 'max']).optional() })
    .optional(),
  strategy: z
    .looseObject({ 'max-parallel': z.union([z.number().int().positive(), z.string()]).optional() })
    .optional(),
  steps: z.array(StepSchema).default([]),
});
const WorkflowSchema = z.looseObject({
  name: z.string(),
  on: z.looseObject({ workflow_dispatch: z.unknown().optional() }),
  concurrency: z.looseObject({ group: z.string() }),
  jobs: z.record(z.string(), JobSchema),
});
type Job = z.infer<typeof JobSchema>;

/** A workflow file whose facts cannot be read. */
export class WorkflowFactsError extends Error {
  override readonly name = 'WorkflowFactsError';
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The run group of a workflow-level group: its name, or the D-1025 split expression. */
export function runGroupOf(group: string): RunGroup {
  const split = SPLIT_GROUP.exec(group);
  if (split === null) {
    return { name: group, splitCommands: [] };
  }
  const [, condition = '', prefix = '', fallback = ''] = split;
  if (prefix !== fallback) {
    throw new WorkflowFactsError(`split group ${group} names two workflows`);
  }
  const commands = [...condition.matchAll(COMMAND_IS)].map((match) => match[1] ?? '');
  return { name: fallback, splitCommands: [...new Set(commands)].sort(byteOrder) };
}

function conditionOf(job: Job): string {
  return typeof job.if === 'string' ? job.if : '';
}

/** A job's dispatch commands from its own condition; null when it inherits them from its needs. */
function dispatchOf(file: string, job: Job, dispatchable: boolean): 'any' | string[] | null {
  if (!dispatchable) return [];
  const condition = conditionOf(job);
  const named = [...condition.matchAll(COMMAND_IS)].map((match) => match[1] ?? '');
  if (named.length > 0) {
    return [...new Set(named)].sort(byteOrder);
  }
  if (file === 'pipeline-results.yml') {
    const outputs = [...condition.matchAll(PLAN_OUTPUT)].map((match) => match[1] ?? '');
    if (outputs.length > 0) {
      const commands = outputs.flatMap((output) => PLAN_OUTPUT_COMMANDS[output] ?? []);
      return [...new Set(commands)].sort(byteOrder);
    }
  }
  if (condition.includes("github.event_name == 'workflow_dispatch'")) return 'any';
  if (condition.includes('github.event.schedule ==')) return [];
  return job.needs === undefined ? 'any' : null;
}

/** The commands of the jobs it needs, for a job whose condition names none (as crons are). */
function inheritDispatch(
  id: string,
  own: ReadonlyMap<string, 'any' | string[] | null>,
  needs: ReadonlyMap<string, readonly string[]>,
  seen: ReadonlySet<string> = new Set(),
): 'any' | readonly string[] {
  const found = own.get(id);
  if (found !== null && found !== undefined) return found;
  if (seen.has(id)) return [];
  const next = new Set([...seen, id]);
  const inherited = (needs.get(id) ?? []).map((need) => inheritDispatch(need, own, needs, next));
  if (inherited.includes('any')) return 'any';
  const commands = inherited.flatMap((entry) => (entry === 'any' ? [] : entry));
  return [...new Set(commands)].sort(byteOrder);
}

function keysOf(job: Job): ProviderKey[] {
  const names = new Set([
    ...Object.keys(job.env ?? {}),
    ...job.steps.flatMap((step) => Object.keys(step.env ?? {})),
  ]);
  return PROVIDER_KEYS.filter((key) => names.has(key));
}

function callsOf(job: Job): { commands: string[]; publishes: PublishKind[] } {
  const commands = new Set<string>();
  const publishes = new Set<PublishKind>();
  for (const step of job.steps) {
    for (const line of (step.run ?? '').split('\n')) {
      for (const [, command, sub] of line.matchAll(PIPELINE_CALL)) {
        if (command === undefined) continue;
        const name = sub === undefined ? command : `${command} ${sub}`;
        commands.add(name);
        const kind = PUBLISH_COMMANDS[name] ?? PUBLISH_COMMANDS[command];
        if (kind !== undefined && !NOT_A_PUBLISH.test(line)) {
          publishes.add(kind);
        }
      }
    }
  }
  return { commands: [...commands].sort(byteOrder), publishes: [...publishes].sort(byteOrder) };
}

function jobGroupOf(job: Job): JobGroup | null {
  const concurrency = job.concurrency;
  if (concurrency === undefined) return null;
  const perState = concurrency.group.includes(MATRIX_STATE);
  return {
    name: concurrency.group.replaceAll(MATRIX_STATE, '<ST>'),
    perState,
    queue: concurrency.queue ?? 'single',
  };
}

function maxParallelOf(job: Job): number | 'planned' | null {
  if (job.strategy === undefined) return null;
  const value = job.strategy['max-parallel'];
  if (value === undefined) return MATRIX_JOB_LIMIT;
  return typeof value === 'number' ? value : 'planned';
}

/** The facts of every job of one workflow file's text. Throws WorkflowFactsError. */
export function workflowFacts(file: string, text: string): JobFacts[] {
  let value: unknown;
  try {
    value = parse(withoutTwins(text));
  } catch {
    throw new WorkflowFactsError(`${file} does not parse`);
  }
  const parsed = WorkflowSchema.safeParse(value);
  if (!parsed.success) {
    throw new WorkflowFactsError(`${file} lacks a run group or readable jobs`);
  }
  const workflow = parsed.data;
  const runGroup = runGroupOf(workflow.concurrency.group);
  const crons = new Map(schedulesOf(file, text).map((entry) => [entry.job, entry.crons]));
  const dispatchable = workflow.on.workflow_dispatch !== undefined;
  const needsOf = (job: Job): string[] =>
    job.needs === undefined ? [] : typeof job.needs === 'string' ? [job.needs] : job.needs;
  const own = new Map(
    Object.entries(workflow.jobs).map(([id, job]) => [id, dispatchOf(file, job, dispatchable)]),
  );
  const needs = new Map(Object.entries(workflow.jobs).map(([id, job]) => [id, needsOf(job)]));
  const required = (id: string, seen: ReadonlySet<string>): readonly string[] => {
    const own = crons.get(id) ?? [];
    const job = workflow.jobs[id];
    if (job === undefined || seen.has(id)) return own;
    const next = new Set([...seen, id]);
    const names = [...conditionOf(job).matchAll(REQUIRED_NEED)].map((match) => match[1] ?? '');
    return [...new Set(names)]
      .filter((name) => needsOf(job).includes(name))
      .reduce((kept, name) => kept.filter((cron) => required(name, next).includes(cron)), own);
  };
  return Object.entries(workflow.jobs).map(([id, job]) => {
    const calls = callsOf(job);
    const condition = conditionOf(job);
    return {
      workflow: file,
      job: id,
      runGroup,
      jobGroup: jobGroupOf(job),
      maxParallel: maxParallelOf(job),
      needs: needsOf(job),
      timeoutMinutes: job['timeout-minutes'],
      crons: EFFECTIVE_CRONS[`${file}#${id}`] ?? required(id, new Set()),
      dispatch: inheritDispatch(id, own, needs),
      keys: keysOf(job),
      publishes: calls.publishes,
      commands: calls.commands,
      productionOnly:
        condition.includes('RAILWAY_PRODUCTION_READY') &&
        !condition.includes('RAILWAY_STAGING_READY'),
    };
  });
}

/** Every job of `.github/workflows/pipeline-*.yml` under `root`, by workflow then job. */
export async function readWorkflowFacts(root: string): Promise<JobFacts[]> {
  const dir = join(root, '.github', 'workflows');
  const files = (await readdir(dir)).filter((file) => WORKFLOW_FILE.test(file)).sort(byteOrder);
  const facts: JobFacts[] = [];
  for (const file of files) {
    facts.push(...workflowFacts(file, await readFile(join(dir, file), 'utf8')));
  }
  return facts.sort((a, b) => byteOrder(a.workflow, b.workflow) || byteOrder(a.job, b.job));
}

/** The longest chain of time limits that ends with the job: the most a run can take to finish it. */
export function chainMinutes(facts: readonly JobFacts[], workflow: string, job: string): number {
  const byId = new Map(
    facts.filter((entry) => entry.workflow === workflow).map((entry) => [entry.job, entry]),
  );
  const walk = (id: string, seen: ReadonlySet<string>): number => {
    const entry = byId.get(id);
    if (entry === undefined || seen.has(id)) return 0;
    const next = new Set([...seen, id]);
    return entry.timeoutMinutes + Math.max(0, ...entry.needs.map((need) => walk(need, next)));
  };
  return walk(job, new Set());
}
