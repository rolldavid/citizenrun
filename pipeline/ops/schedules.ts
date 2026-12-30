// PIPE-ops-snapshot: the scheduled jobs of `.github/workflows/pipeline-*.yml`, read from the
// checkout: each job's crons, gate, time limit and the pipeline commands its steps run (D-986).
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  RunRecordSchema,
  ScheduleEntrySchema,
  WORKFLOW_FILE as VALID_WORKFLOW_FILE,
} from '@citizenrun/shared';
import type { RunRecord, ScheduleEntry } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { withoutTwins } from '../engine/twins.ts';
import { compareEffectiveCronSlots, expandCronSlots } from '../lib/cron.ts';
import { JOB_RUN_PERIOD } from '../lib/freshness.ts';

export { compareEffectiveCronSlots, expandCronSlots };

const WORKFLOW_FILE = /^pipeline-[a-z0-9-]+\.yml$/;
/** Non-pipeline health workflows registered for schedule discovery when present. */
export const EXTRA_HEALTH_WORKFLOWS: ReadonlySet<string> = new Set([
  'site-health.yml',
  'uptime.yml',
]);
const SCHEDULE_COMPARE = /github\.event\.schedule\s*==\s*'([^']*)'/g;
/** A condition that asks for a dispatch runs on no cron unless it also admits a schedule. */
const DISPATCH_ONLY = "github.event_name == 'workflow_dispatch' &&";
const SCHEDULE_EVENT = "github.event_name == 'schedule'";
const STAGING_GATE = 'vars.RAILWAY_STAGING_READY';
/** `pnpm run pipeline <command> [<subcommand>]`: a sub-command is a bare lower-case word. */
const PIPELINE_CALL = /pnpm run pipeline ([a-z][a-z0-9-]*)(?: ([a-z][a-z0-9-]*))?/g;
/** Direct TypeScript workflow entrypoints invoked via `pnpm exec tsx <path>.ts`. */
const DIRECT_TS_CALL = /pnpm exec tsx ([a-zA-Z0-9_./-]+\.ts)\b/g;
/** Explicit command mapping for known direct TypeScript workflows. */
export const DIRECT_TS_WORKFLOW_COMMANDS: Readonly<Record<string, string>> = Object.freeze({
  'pipeline/ops/ghost-offices.ts': 'tsx ghost-offices',
});
const TITLE_MAX = 120;

const StepSchema = z.looseObject({ run: z.string().optional() });
const JobSchema = z.looseObject({
  name: z.string().optional(),
  if: z.union([z.string(), z.boolean()]).optional(),
  needs: z.union([z.string(), z.array(z.string())]).optional(),
  'timeout-minutes': z.unknown().optional(),
  steps: z.array(StepSchema).optional(),
});
const WorkflowFileSchema = z.looseObject({
  name: z.string().optional(),
  on: z.unknown(),
  jobs: z.record(z.string(), JobSchema),
});
type WorkflowJob = z.infer<typeof JobSchema>;

/** A workflow file that does not parse or lacks its jobs. */
export class WorkflowReadError extends Error {
  override readonly name = 'WorkflowReadError';
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The crons of `on.schedule`; none for a workflow without a schedule. */
function workflowCrons(on: unknown): string[] {
  if (on === null || typeof on !== 'object' || Array.isArray(on)) {
    return [];
  }
  const schedule = (on as Record<string, unknown>).schedule;
  if (!Array.isArray(schedule)) {
    return [];
  }
  const crons: string[] = [];
  for (const entry of schedule) {
    const cron = (entry as Record<string, unknown> | null)?.cron;
    if (typeof cron === 'string' && !crons.includes(cron)) {
      crons.push(cron);
    }
  }
  return crons;
}

function needsOf(job: WorkflowJob): string[] {
  if (job.needs === undefined) return [];
  return typeof job.needs === 'string' ? [job.needs] : job.needs;
}

function conditionOf(job: WorkflowJob): string {
  return typeof job.if === 'string' ? job.if : '';
}

/**
 * The crons a job runs on: those its condition compares `github.event.schedule` with; none when it
 * asks for a dispatch; the crons of the jobs it needs when it has needs; else every cron.
 */
function jobCrons(
  id: string,
  jobs: Readonly<Record<string, WorkflowJob>>,
  all: readonly string[],
  seen: ReadonlySet<string> = new Set(),
): string[] {
  const job = jobs[id];
  if (job === undefined || all.length === 0 || seen.has(id)) {
    return [];
  }
  const condition = conditionOf(job);
  const named = [...condition.matchAll(SCHEDULE_COMPARE)].map((match) => match[1] ?? '');
  if (named.length > 0) {
    return all.filter((cron) => named.includes(cron));
  }
  if (condition.includes(DISPATCH_ONLY) && !condition.includes(SCHEDULE_EVENT)) {
    return [];
  }
  const needs = needsOf(job);
  if (needs.length === 0) {
    return [...all];
  }
  const next = new Set([...seen, id]);
  const inherited = new Set(needs.flatMap((need) => jobCrons(need, jobs, all, next)));
  return all.filter((cron) => inherited.has(cron));
}

/** Normalizes a direct TypeScript script path to a schema-safe ScheduleEntry command string. */
function directTsCommandName(scriptPath: string): string | null {
  const mapped = DIRECT_TS_WORKFLOW_COMMANDS[scriptPath];
  if (mapped !== undefined) return mapped;
  const base = scriptPath.split('/').at(-1)?.replace(/\.ts$/u, '').toLowerCase() ?? '';
  const cleaned = base.replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '');
  if (cleaned === '') return null;
  const command = `tsx ${cleaned}`.slice(0, 60).trim();
  return /^[a-z][a-z0-9 -]{0,59}$/u.test(command) ? command : null;
}

/** The pipeline and direct TypeScript commands a job's steps run, in order, each once. */
function jobCommands(job: WorkflowJob): string[] {
  const commands: string[] = [];
  for (const step of job.steps ?? []) {
    const script = step.run ?? '';
    for (const [, command, sub] of script.matchAll(PIPELINE_CALL)) {
      if (command === undefined) continue;
      const name = sub === undefined ? command : `${command} ${sub}`;
      if (!commands.includes(name)) {
        commands.push(name);
      }
    }
    for (const [, tsPath] of script.matchAll(DIRECT_TS_CALL)) {
      if (tsPath === undefined) continue;
      const name = directTsCommandName(tsPath);
      if (name !== null && !commands.includes(name)) {
        commands.push(name);
      }
    }
  }
  return commands;
}

function timeoutOf(job: WorkflowJob): number | null {
  const value = job['timeout-minutes'];
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
}

function worksEvery(key: string): ScheduleEntry['works_every'] {
  const period = JOB_RUN_PERIOD[key];
  return period === 'week' || period === 'month' || period === 'year' ? period : null;
}

function titleOf(job: WorkflowJob, id: string): string {
  const name = job.name?.trim();
  const title = name === undefined || name === '' ? id : name;
  return title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title;
}

/** The schedule entries of one workflow file's text. Throws WorkflowReadError. */
export function schedulesOf(file: string, text: string): ScheduleEntry[] {
  let value: unknown;
  try {
    value = parse(withoutTwins(text));
  } catch {
    throw new WorkflowReadError(`${file} does not parse`);
  }
  const parsed = WorkflowFileSchema.safeParse(value);
  if (!parsed.success) {
    throw new WorkflowReadError(`${file} has no readable jobs`);
  }
  const { jobs } = parsed.data;
  const all = workflowCrons(parsed.data.on);
  return Object.entries(jobs).map(([id, job]) =>
    ScheduleEntrySchema.parse({
      workflow: file,
      job: id,
      title: titleOf(job, id),
      crons: jobCrons(id, jobs, all),
      gate: conditionOf(job).includes(STAGING_GATE) ? 'staging' : null,
      timeout_minutes: timeoutOf(job),
      commands: jobCommands(job),
      works_every: worksEvery(`${file}#${id}`),
    }),
  );
}

/**
 * Every job of `.github/workflows/pipeline-*.yml` and registered health workflows
 * (`EXTRA_HEALTH_WORKFLOWS`) under `repoRoot`, sorted by workflow then job.
 */
export async function readSchedules(repoRoot: string): Promise<ScheduleEntry[]> {
  const dir = join(repoRoot, '.github', 'workflows');
  const files = (await readdir(dir))
    .filter((file) => WORKFLOW_FILE.test(file) || EXTRA_HEALTH_WORKFLOWS.has(file))
    .sort(byteOrder);
  const entries: ScheduleEntry[] = [];
  for (const file of files) {
    entries.push(...schedulesOf(file, await readFile(join(dir, file), 'utf8')));
  }
  return entries.sort((a, b) => byteOrder(a.workflow, b.workflow) || byteOrder(a.job, b.job));
}

/** The crons of one workflow's job, or none when the schedules do not hold it. */
export function cronsOf(
  schedules: readonly ScheduleEntry[],
  workflow: string,
  job: string,
): readonly string[] {
  return schedules.find((entry) => entry.workflow === workflow && entry.job === job)?.crons ?? [];
}

/** Maximum hours allowed without a non-urgent `ai_submit.done` before alerting. */
export const DAILY_SUBMIT_MAX_AGE_HOURS = 26;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type AiSubmitDoneEvent = {
  readonly event: string;
  readonly time: string;
  readonly urgent?: boolean;
  readonly exitCode?: number;
};

export type DailySubmitAlarm = {
  readonly ok: boolean;
  readonly reason: 'ok' | 'never_succeeded' | 'stale';
  readonly lastSuccessAt: string | null;
  readonly ageHours: number | null;
  readonly thresholdHours: number;
};

/**
 * Flags when no non-urgent `ai_submit.done` (`urgent: false`, exit 0) has succeeded within
 * `thresholdHours` (default 26 hours), so green hourly `--urgent` runs cannot mask a stalled
 * daily submit job.
 */
export function checkDailyAiSubmitHealth(
  events: readonly AiSubmitDoneEvent[],
  now: Date,
  thresholdHours: number = DAILY_SUBMIT_MAX_AGE_HOURS,
): DailySubmitAlarm {
  let latestMs: number | null = null;
  let latestIso: string | null = null;
  for (const item of events) {
    if (item.event !== 'ai_submit.done') continue;
    if (item.urgent !== false) continue;
    if (item.exitCode !== undefined && item.exitCode !== 0) continue;
    const ms = Date.parse(item.time);
    if (Number.isNaN(ms)) continue;
    if (latestMs === null || ms > latestMs) {
      latestMs = ms;
      latestIso = item.time;
    }
  }
  if (latestMs === null || latestIso === null) {
    return {
      ok: false,
      reason: 'never_succeeded',
      lastSuccessAt: null,
      ageHours: null,
      thresholdHours,
    };
  }
  const ageHours = Math.max(0, (now.getTime() - latestMs) / HOUR_MS);
  return {
    ok: ageHours <= thresholdHours,
    reason: ageHours <= thresholdHours ? 'ok' : 'stale',
    lastSuccessAt: latestIso,
    ageHours,
    thresholdHours,
  };
}

function isNonUrgentSubmitRecord(record: RunRecord): boolean {
  if (record.command !== 'ai-submit') return false;
  if (record.outcome !== 'success' || record.exit_code !== 0) return false;
  if (record.job === 'ai-submit-urgent') return false;
  if (record.counts.urgent === 1) return false;
  return record.job === 'ai-submit' || record.counts.urgent === 0;
}

/**
 * Checks recent `reports/runs/` records in `bucket` for a successful non-urgent `ai-submit` run
 * within `thresholdHours` (default 26 hours).
 */
export async function checkDailyAiSubmitFromRuns(
  bucket: DataBucket,
  now: Date,
  thresholdHours: number = DAILY_SUBMIT_MAX_AGE_HOURS,
): Promise<DailySubmitAlarm> {
  const daysBack = Math.max(2, Math.ceil(thresholdHours / 24) + 1);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const events: AiSubmitDoneEvent[] = [];
  for (let i = 0; i <= daysBack; i += 1) {
    const day = new Date(todayUtc - i * DAY_MS).toISOString().slice(0, 10);
    const prefix = bucketKeys.runRecordsPrefix(day);
    for await (const info of bucket.list(prefix)) {
      if (!info.key.endsWith('.json')) continue;
      let record: RunRecord | null;
      try {
        record = await bucket.getJson(info.key, RunRecordSchema);
      } catch (error) {
        if (error instanceof BucketJsonError) continue;
        throw error;
      }
      if (record === null || !isNonUrgentSubmitRecord(record)) continue;
      events.push({
        event: 'ai_submit.done',
        time: record.finished_at,
        urgent: false,
        exitCode: record.exit_code,
      });
    }
  }
  return checkDailyAiSubmitHealth(events, now, thresholdHours);
}

// ---------------------------------------------------------------------------------------------
// Workflow pause registry & keepalive safety policy

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

export const WorkflowPauseEntrySchema = z.strictObject({
  workflow: z.string().regex(VALID_WORKFLOW_FILE),
  reason: z.string().min(5).max(300),
  paused_by: z.string().min(1).max(60),
  paused_on: z.string().regex(ISO_DATE),
  review_by: z.string().regex(ISO_DATE).optional(),
});
export type WorkflowPauseEntry = z.infer<typeof WorkflowPauseEntrySchema>;

export const WorkflowPausesFileSchema = z.strictObject({
  version: z.literal(1),
  paused: z.array(WorkflowPauseEntrySchema).max(200),
});
export type WorkflowPausesFile = z.infer<typeof WorkflowPausesFileSchema>;

/** Parses `data/workflow-pauses.yaml` text into a validated pause registry. */
export function parseWorkflowPauses(text: string): WorkflowPausesFile {
  return WorkflowPausesFileSchema.parse(parse(text));
}

/** Loads `data/workflow-pauses.yaml` from `repoRoot`. */
export async function loadWorkflowPauses(repoRoot: string): Promise<WorkflowPausesFile> {
  const raw = await readFile(join(repoRoot, 'data', 'workflow-pauses.yaml'), 'utf8');
  return parseWorkflowPauses(raw);
}

export type KeepaliveDecision = {
  readonly workflow: string;
  readonly action:
    'enable' | 'skip_paused' | 'skip_manual_disable' | 'noop_active' | 'warn_unknown';
  readonly reason: string;
};

/**
 * Pure decision model matching `.github/workflows/keepalive.yml`:
 * - Any workflow in `pauses` is skipped even if disabled for inactivity.
 * - Manually disabled workflows (`disabled_manually`) are never silently re-enabled.
 * - Only unpaused workflows with state `disabled_inactivity` are authorized for re-enable.
 */
export function evaluateKeepaliveTargets(input: {
  readonly scheduledWorkflows: readonly string[];
  readonly workflowStates: Readonly<Record<string, string | undefined>>;
  readonly pauses: WorkflowPausesFile;
}): readonly KeepaliveDecision[] {
  const pausedByFile = new Map(input.pauses.paused.map((entry) => [entry.workflow, entry]));
  const decisions: KeepaliveDecision[] = [];
  for (const workflow of [...input.scheduledWorkflows].sort(byteOrder)) {
    const pause = pausedByFile.get(workflow);
    if (pause !== undefined) {
      decisions.push({
        workflow,
        action: 'skip_paused',
        reason: `listed in pause registry: ${pause.reason}`,
      });
      continue;
    }
    const state = input.workflowStates[workflow] ?? 'missing';
    if (state === 'disabled_inactivity') {
      decisions.push({
        workflow,
        action: 'enable',
        reason: 'disabled by GitHub inactivity and not paused',
      });
    } else if (state === 'disabled_manually') {
      decisions.push({
        workflow,
        action: 'skip_manual_disable',
        reason: 'manually disabled workflow requires explicit re-enable',
      });
    } else if (state === 'active') {
      decisions.push({
        workflow,
        action: 'noop_active',
        reason: 'already active',
      });
    } else {
      decisions.push({
        workflow,
        action: 'warn_unknown',
        reason: `unexpected workflow state: ${state}`,
      });
    }
  }
  return decisions;
}

// ---------------------------------------------------------------------------------------------
// Year-end vs regular roster snapshot overlap guard

export type RosterWorkflowSummary = {
  readonly workflow: string;
  readonly concurrencyGroup: string | null;
  readonly jobs: readonly ScheduleEntry[];
};

export type RosterSnapshotOverlapIssue = {
  readonly kind:
    'duplicate_snapshot_period' | 'snapshot_local_slot_collision' | 'uncoordinated_concurrency';
  readonly workflows: readonly string[];
  readonly message: string;
};

/**
 * Checks parsed workflow schedules for silent overlaps between year-end `snapshot-rosters` jobs
 * and regular `local-bodies` runs:
 * 1. Two scheduled `snapshot-rosters` jobs must never fire on the same calendar date/period.
 * 2. A `snapshot-rosters` job and a regular `local-bodies` job must never fire on identical slots
 *    and must share a concurrency group so a regular run cannot race a year-end snapshot.
 */
export function findRosterSnapshotOverlapIssues(
  workflows: readonly RosterWorkflowSummary[],
): readonly RosterSnapshotOverlapIssue[] {
  const issues: RosterSnapshotOverlapIssue[] = [];
  const snapshotJobs: { workflow: string; group: string | null; entry: ScheduleEntry }[] = [];
  const localJobs: { workflow: string; group: string | null; entry: ScheduleEntry }[] = [];

  for (const wf of workflows) {
    for (const entry of wf.jobs) {
      if (entry.crons.length === 0) continue;
      if (
        entry.commands.some(
          (cmd) => cmd === 'snapshot-rosters' || cmd.startsWith('snapshot-rosters '),
        )
      ) {
        snapshotJobs.push({ workflow: wf.workflow, group: wf.concurrencyGroup, entry });
      }
      if (entry.commands.some((cmd) => cmd === 'local-bodies' || cmd.startsWith('local-bodies '))) {
        localJobs.push({ workflow: wf.workflow, group: wf.concurrencyGroup, entry });
      }
    }
  }

  // 1. Detect two scheduled snapshot-rosters jobs firing on the same calendar day (same period).
  for (let i = 0; i < snapshotJobs.length; i += 1) {
    const a = snapshotJobs[i];
    if (a === undefined) continue;
    const daysA = new Set(
      expandCronSlots(a.entry.crons).slots.map((ms) => new Date(ms).toISOString().slice(0, 10)),
    );
    for (let j = i + 1; j < snapshotJobs.length; j += 1) {
      const b = snapshotJobs[j];
      if (b === undefined) continue;
      const overlapDay = expandCronSlots(b.entry.crons)
        .slots.map((ms) => new Date(ms).toISOString().slice(0, 10))
        .find((day) => daysA.has(day));
      if (overlapDay !== undefined) {
        issues.push({
          kind: 'duplicate_snapshot_period',
          workflows: [a.workflow, b.workflow],
          message: `${a.workflow}#${a.entry.job} and ${b.workflow}#${b.entry.job} both run snapshot-rosters on ${overlapDay}`,
        });
      }
    }
  }

  // 2. Detect snapshot-rosters overlapping or racing with regular local-bodies runs.
  for (const snap of snapshotJobs) {
    const snapSlots = new Set(expandCronSlots(snap.entry.crons).slots);
    for (const local of localJobs) {
      const sharedSlot = expandCronSlots(local.entry.crons).slots.find((ms) => snapSlots.has(ms));
      if (sharedSlot !== undefined) {
        issues.push({
          kind: 'snapshot_local_slot_collision',
          workflows: [snap.workflow, local.workflow],
          message: `${snap.workflow}#${snap.entry.job} collides with ${local.workflow}#${local.entry.job} at ${new Date(sharedSlot).toISOString()}`,
        });
      }
      if (snap.group === null || local.group === null || snap.group !== local.group) {
        issues.push({
          kind: 'uncoordinated_concurrency',
          workflows: [snap.workflow, local.workflow],
          message: `${snap.workflow}#${snap.entry.job} (group ${snap.group ?? 'none'}) and ${local.workflow}#${local.entry.job} (group ${local.group ?? 'none'}) lack a shared concurrency group`,
        });
      }
    }
  }

  return issues;
}

/** Reads `.github/workflows/*.yml` under `repoRoot` and checks for roster snapshot overlaps. */
export async function checkRosterSnapshotOverlaps(
  repoRoot: string,
): Promise<readonly RosterSnapshotOverlapIssue[]> {
  const dir = join(repoRoot, '.github', 'workflows');
  const files = (await readdir(dir))
    .filter((file) => WORKFLOW_FILE.test(file) || EXTRA_HEALTH_WORKFLOWS.has(file))
    .sort(byteOrder);
  const summaries: RosterWorkflowSummary[] = [];
  for (const file of files) {
    const raw = await readFile(join(dir, file), 'utf8');
    const parsed = parse(raw) as Record<string, unknown> | null;
    const conc = parsed?.concurrency as Record<string, unknown> | undefined;
    const group = typeof conc?.group === 'string' ? conc.group : null;
    summaries.push({
      workflow: file,
      concurrencyGroup: group,
      jobs: schedulesOf(file, raw),
    });
  }
  return findRosterSnapshotOverlapIssues(summaries);
}
