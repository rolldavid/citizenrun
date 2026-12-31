// Job-level workflow health alarms and known-failure filtering for daily ops checks.
// Reads individual GitHub Actions jobs (not just workflow run conclusions) so separate scheduled
// timers in the same workflow (e.g. daily vs hourly) and cut/timed-out matrix state jobs never
// stay silent behind green sibling runs. Never logs URLs with credentials, tokens, or PII.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, WorkflowJobAlarmsReportSchema } from '@citizenrun/shared';
import type { WorkflowJobAlarmsReport } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import type { FullEditionAgeStatus } from './edition-watch.ts';

/** Default maximum age (hours) without a successful job completion before alerting. */
export const JOB_ALARM_MAX_AGE_HOURS = 26;

/** Maximum age (hours) for daily money jobs (two money runs can lie up to 29 hours apart). */
export const MONEY_JOB_ALARM_MAX_AGE_HOURS = 36;

/** Maximum age (hours) for weekly scheduled jobs (7 days plus a 4-hour grace window). */
export const WEEKLY_JOB_ALARM_MAX_AGE_HOURS = 172;

/** Lookback window (hours) for the lightweight hourly job-alarms check. */
export const HOURLY_JOB_ALARM_LOOKBACK_HOURS = 3;

/** Minimum consecutive good reads before a healed known-failure row is eligible for removal. */
export const HEALED_REMOVAL_GOOD_READS = 3;

/** Days within which a repeated failure for the same source and reason is treated as flapping. */
export const FLAP_WINDOW_DAYS = 7;

/** Collapse this many or more new failures sharing one reason into a single grouped alarm line. */
export const GROUP_ALARM_MIN_COUNT = 5;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export const KnownFailureEntrySchema = z.strictObject({
  job: z.string().min(1).max(120),
  source: z.string().min(1).max(120),
  reason: z.string().min(1).max(160),
  cause: z.string().min(1).max(200),
  first_day: IsoDateSchema,
  last_good_read: IsoDateSchema.nullable(),
  retry_after: IsoDateSchema,
  people_affected: z.int().nonnegative(),
  notes: z.string().max(400).optional(),
});
export type KnownFailureEntry = z.infer<typeof KnownFailureEntrySchema>;

export const KnownFailuresFileSchema = z.array(KnownFailureEntrySchema).max(500);

/** Loads and validates `data/known-failures.yaml`. */
export async function loadKnownFailures(dir: string = dataDir()): Promise<KnownFailureEntry[]> {
  const raw = await readFile(join(dir, 'known-failures.yaml'), 'utf8');
  return KnownFailuresFileSchema.parse(parse(raw));
}

export type SourceRunEvent = {
  readonly job: string;
  readonly source: string;
  readonly outcome: 'ok' | 'failed';
  readonly reason: string | null;
};

export type FailureAlarmLine = {
  readonly kind: 'new_failure' | 'retry_due' | 'grouped_failure';
  readonly job: string;
  readonly source: string | null;
  readonly reason: string;
  readonly count: number;
  readonly sources?: readonly string[];
};

export type FailureNoticeLine = {
  readonly kind: 'known_failure' | 'healed' | 'flapping';
  readonly job: string;
  readonly source: string;
  readonly reason: string;
  readonly goodReads?: number;
};

export type KnownFailureEvaluation = {
  readonly exitRed: boolean;
  readonly alarms: readonly FailureAlarmLine[];
  readonly notices: readonly FailureNoticeLine[];
  readonly readyToRemove: readonly KnownFailureEntry[];
};

function dayDiff(earlier: string, later: string): number {
  return Math.round(
    (Date.parse(`${later}T00:00:00.000Z`) - Date.parse(`${earlier}T00:00:00.000Z`)) / DAY_MS,
  );
}

function pairKey(job: string, source: string, reason: string): string {
  return `${job}\u0000${source}\u0000${reason}`;
}

function sourceKey(job: string, source: string): string {
  return `${job}\u0000${source}`;
}

/**
 * Evaluates source outcomes against `data/known-failures.yaml`:
 * - Exits red only for unlisted `(job, source, reason)` failures or listed failures past `retry_after`.
 * - A healed listed source prints a notice and stays green; after 3 consecutive good reads it is
 *   flagged in `readyToRemove`.
 * - A source failing again within 7 days for the same reason prints a flapping notice and stays green.
 * - Five or more unlisted failures sharing the same `(job, reason)` collapse into one grouped line.
 */
export function evaluateKnownFailureAlarms(input: {
  readonly events: readonly SourceRunEvent[];
  readonly known: readonly KnownFailureEntry[];
  readonly today: string;
  /** Optional map of `job\0source\0reason` -> ISO date of most recent prior failure for flap detection. */
  readonly recentFailureDays?: ReadonlyMap<string, string>;
  /** Optional map of `job\0source` -> consecutive good reads including this run. */
  readonly consecutiveGoodReads?: ReadonlyMap<string, number>;
}): KnownFailureEvaluation {
  const knownByPair = new Map<string, KnownFailureEntry>();
  const knownBySource = new Map<string, KnownFailureEntry[]>();
  for (const entry of input.known) {
    knownByPair.set(pairKey(entry.job, entry.source, entry.reason), entry);
    const list = knownBySource.get(sourceKey(entry.job, entry.source)) ?? [];
    list.push(entry);
    knownBySource.set(sourceKey(entry.job, entry.source), list);
  }

  const alarms: FailureAlarmLine[] = [];
  const notices: FailureNoticeLine[] = [];
  const readyToRemove: KnownFailureEntry[] = [];
  const unlistedByJobReason = new Map<string, { job: string; reason: string; sources: string[] }>();

  for (const event of input.events) {
    if (event.outcome === 'ok') {
      const entries = knownBySource.get(sourceKey(event.job, event.source)) ?? [];
      for (const entry of entries) {
        const goodReads = input.consecutiveGoodReads?.get(sourceKey(event.job, event.source)) ?? 1;
        notices.push({
          kind: 'healed',
          job: entry.job,
          source: entry.source,
          reason: entry.reason,
          goodReads,
        });
        if (goodReads >= HEALED_REMOVAL_GOOD_READS) {
          readyToRemove.push(entry);
        }
      }
      continue;
    }

    const reason = event.reason ?? 'unknown';
    const key = pairKey(event.job, event.source, reason);
    const listed = knownByPair.get(key);
    if (listed !== undefined) {
      if (input.today > listed.retry_after) {
        alarms.push({
          kind: 'retry_due',
          job: listed.job,
          source: listed.source,
          reason: listed.reason,
          count: 1,
        });
      } else {
        notices.push({
          kind: 'known_failure',
          job: listed.job,
          source: listed.source,
          reason: listed.reason,
        });
      }
      continue;
    }

    const prevFailDay = input.recentFailureDays?.get(key);
    if (prevFailDay !== undefined) {
      const gap = dayDiff(prevFailDay, input.today);
      if (gap >= 0 && gap <= FLAP_WINDOW_DAYS) {
        notices.push({
          kind: 'flapping',
          job: event.job,
          source: event.source,
          reason,
        });
        continue;
      }
    }

    const groupKey = `${event.job}\u0000${reason}`;
    let group = unlistedByJobReason.get(groupKey);
    if (group === undefined) {
      group = { job: event.job, reason, sources: [] };
      unlistedByJobReason.set(groupKey, group);
    }
    group.sources.push(event.source);
  }

  for (const group of unlistedByJobReason.values()) {
    const sortedSources = [...new Set(group.sources)].sort();
    if (sortedSources.length >= GROUP_ALARM_MIN_COUNT) {
      alarms.push({
        kind: 'grouped_failure',
        job: group.job,
        source: null,
        reason: group.reason,
        count: sortedSources.length,
        sources: sortedSources,
      });
    } else {
      for (const source of sortedSources) {
        alarms.push({
          kind: 'new_failure',
          job: group.job,
          source,
          reason: group.reason,
          count: 1,
        });
      }
    }
  }

  return {
    exitRed: alarms.length > 0,
    alarms,
    notices,
    readyToRemove,
  };
}

// --- Workflow job-level alarm (distinguishes timers & matrix state jobs) ---

export type WorkflowJobObservation = {
  readonly workflow: string;
  readonly runId: number;
  readonly event: string;
  readonly jobName: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
};

export type MonitoredJobSpec = {
  readonly workflow: string;
  /** Exact job name or matrix prefix (e.g. `ai-submit`, `local-bodies` matching `local-bodies (TX)`). */
  readonly job: string;
  /** When true, evaluate each distinct matrix job name (e.g. `local-bodies (TX)`) individually. */
  readonly perMatrixItem?: boolean;
  /**
   * Maximum age (hours) since last success before alerting.
   * When `null`, do not alert on age or absence (for jobs that only run when due, or dynamic
   * matrix shards); alert only when the latest non-skipped attempt failed, timed out, or was
   * cancelled.
   */
  readonly maxAgeHours?: number | null;
};

/** Default scheduled workflow jobs whose silence, failure, timeout, or cancellation must raise an alarm. */
export const DEFAULT_MONITORED_JOBS: readonly MonitoredJobSpec[] = [
  { workflow: 'pipeline-ai-submit.yml', job: 'ai-submit', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-crawl-daily.yml', job: 'plan', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-crawl-daily.yml',
    job: 'crawl',
    perMatrixItem: true,
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  { workflow: 'pipeline-crawl-daily.yml', job: 'reground', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-crawl.yml',
    job: 'crawl',
    perMatrixItem: true,
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-crawl-registered.yml',
    job: 'crawl',
    perMatrixItem: true,
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  { workflow: 'pipeline-local.yml', job: 'plan', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-local.yml',
    job: 'local-bodies',
    perMatrixItem: true,
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  { workflow: 'pipeline-filings.yml', job: 'plan', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-filings.yml',
    job: 'filings',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  { workflow: 'pipeline-filings.yml', job: 'national', maxAgeHours: null },
  { workflow: 'pipeline-filings.yml', job: 'publish', maxAgeHours: null },
  { workflow: 'pipeline-money.yml', job: 'daily', maxAgeHours: MONEY_JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-money.yml', job: 'lobbying', maxAgeHours: MONEY_JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-money.yml', job: 'categories', maxAgeHours: MONEY_JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-money.yml',
    job: 'state-daily',
    maxAgeHours: MONEY_JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-money.yml',
    job: 'own-spending',
    maxAgeHours: MONEY_JOB_ALARM_MAX_AGE_HOURS,
  },
  { workflow: 'pipeline-money.yml', job: 'state-due', maxAgeHours: MONEY_JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-money.yml', job: 'weekly', maxAgeHours: null },
  { workflow: 'pipeline-records.yml', job: 'congress', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-records.yml',
    job: 'congress-build',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  { workflow: 'pipeline-records.yml', job: 'local', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-records.yml', job: 'committees', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-records.yml', job: 'minutes', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-records.yml',
    job: 'executive-checks',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-records.yml',
    job: 'states-plan',
    maxAgeHours: WEEKLY_JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-records.yml',
    job: 'states-ingest',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  {
    workflow: 'pipeline-records.yml',
    job: 'states-build',
    maxAgeHours: WEEKLY_JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-records.yml',
    job: 'documents',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  {
    workflow: 'pipeline-records.yml',
    job: 'documents-bundle',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-records.yml',
    job: 'promote',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  { workflow: 'pipeline-bundle.yml', job: 'plan', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-bundle.yml', job: 'pay-repair', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-bundle.yml',
    job: 'stages',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  { workflow: 'pipeline-bundle.yml', job: 'bundle', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-bundle.yml', job: 'promote', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-results.yml', job: 'plan', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-results.yml',
    job: 'results',
    perMatrixItem: true,
    maxAgeHours: WEEKLY_JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-results.yml',
    job: 'history',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-results.yml',
    job: 'browser-exports',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  { workflow: 'pipeline-results.yml', job: 'money', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-base.yml', job: 'plan', maxAgeHours: null },
  {
    workflow: 'pipeline-base.yml',
    job: 'base',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  { workflow: 'pipeline-base.yml', job: 'base-us', maxAgeHours: null },
  {
    workflow: 'pipeline-base.yml',
    job: 'lean',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  { workflow: 'pipeline-base.yml', job: 'known', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-base.yml', job: 'people', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-base.yml', job: 'housekeeping', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-base.yml', job: 'local-cycles', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-base.yml', job: 'contacts', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-base.yml', job: 'coops', maxAgeHours: null },
  { workflow: 'pipeline-base.yml', job: 'registration', maxAgeHours: null },
  { workflow: 'pipeline-base.yml', job: 'budgets', maxAgeHours: null },
  {
    workflow: 'pipeline-base.yml',
    job: 'websites',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  {
    workflow: 'pipeline-base.yml',
    job: 'wards-refresh',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  { workflow: 'pipeline-base.yml', job: 'pay', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  {
    workflow: 'pipeline-base.yml',
    job: 'finance-links-plan',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-base.yml',
    job: 'finance-links',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  {
    workflow: 'pipeline-records-daily.yml',
    job: 'congress',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-records-daily.yml',
    job: 'states-plan',
    maxAgeHours: JOB_ALARM_MAX_AGE_HOURS,
  },
  {
    workflow: 'pipeline-records-daily.yml',
    job: 'states',
    perMatrixItem: true,
    maxAgeHours: null,
  },
  { workflow: 'pipeline-records-daily.yml', job: 'states-build', maxAgeHours: null },
  { workflow: 'pipeline-records-daily.yml', job: 'local', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
  { workflow: 'pipeline-records-daily.yml', job: 'promote', maxAgeHours: null },
  { workflow: 'pipeline-snapshots.yml', job: 'snapshots', maxAgeHours: JOB_ALARM_MAX_AGE_HOURS },
];

export type JobAlarmReason = 'never_succeeded' | 'stale' | 'cancelled' | 'timed_out' | 'failed';

export type WorkflowJobHealth = {
  readonly workflow: string;
  readonly jobName: string;
  readonly ok: boolean;
  readonly reason: 'ok' | JobAlarmReason;
  readonly lastSuccessAt: string | null;
  readonly lastAttemptAt: string | null;
  readonly lastConclusion: string | null;
  readonly ageHours: number | null;
  readonly thresholdHours: number | null;
};

/** Formats one firing workflow job alarm for GitHub Actions annotations and summary output. */
export function formatJobAlarm(alarm: WorkflowJobHealth): string {
  const age =
    alarm.ageHours === null
      ? 'no recent success'
      : `${alarm.ageHours.toFixed(1)}h since last success`;
  const conclusion = alarm.lastConclusion ?? 'none';
  return `${alarm.workflow} · ${alarm.jobName} · ${alarm.reason} (last=${conclusion}, ${age})`;
}

function isFailureConclusion(conclusion: string | null): boolean {
  return conclusion === 'failure' || conclusion === 'cancelled' || conclusion === 'timed_out';
}

function matchesSpec(jobName: string, spec: MonitoredJobSpec): boolean {
  if (spec.perMatrixItem === true) {
    return jobName === spec.job || jobName.startsWith(`${spec.job} (`);
  }
  return jobName === spec.job;
}

function classifyFailureReason(
  lastConclusion: string | null,
  hadPriorSuccess: boolean,
): JobAlarmReason {
  if (lastConclusion === 'timed_out') return 'timed_out';
  if (lastConclusion === 'cancelled') return 'cancelled';
  if (lastConclusion === 'failure') return 'failed';
  return hadPriorSuccess ? 'stale' : 'never_succeeded';
}

function evaluateOneJobSeries(
  workflow: string,
  jobName: string,
  items: readonly WorkflowJobObservation[],
  now: Date,
  thresholdHours: number | null,
): WorkflowJobHealth {
  let latestSuccessMs: number | null = null;
  let latestSuccessIso: string | null = null;
  let latestAttemptMs: number | null = null;
  let latestAttemptIso: string | null = null;
  let latestConclusion: string | null = null;

  for (const item of items) {
    // Skipped jobs (for example when another schedule timer ran in the same workflow) are neither
    // attempts nor successes for this timer.
    if (item.conclusion === 'skipped') continue;
    const stamp = item.completedAt ?? item.startedAt;
    if (stamp === null) continue;
    const ms = Date.parse(stamp);
    if (Number.isNaN(ms)) continue;

    if (latestAttemptMs === null || ms > latestAttemptMs) {
      latestAttemptMs = ms;
      latestAttemptIso = stamp;
      latestConclusion = item.conclusion;
    }
    if (item.conclusion === 'success' && (latestSuccessMs === null || ms > latestSuccessMs)) {
      latestSuccessMs = ms;
      latestSuccessIso = stamp;
    }
  }

  if (thresholdHours === null) {
    if (latestAttemptMs === null) {
      return {
        workflow,
        jobName,
        ok: true,
        reason: 'ok',
        lastSuccessAt: null,
        lastAttemptAt: null,
        lastConclusion: null,
        ageHours: null,
        thresholdHours: null,
      };
    }
    const ageHours =
      latestSuccessMs === null ? null : Math.max(0, (now.getTime() - latestSuccessMs) / HOUR_MS);
    const latestFailed =
      isFailureConclusion(latestConclusion) &&
      (latestSuccessMs === null || latestAttemptMs >= latestSuccessMs);
    return {
      workflow,
      jobName,
      ok: !latestFailed,
      reason: latestFailed
        ? classifyFailureReason(latestConclusion, latestSuccessMs !== null)
        : 'ok',
      lastSuccessAt: latestSuccessIso,
      lastAttemptAt: latestAttemptIso,
      lastConclusion: latestConclusion,
      ageHours,
      thresholdHours: null,
    };
  }

  if (latestSuccessMs === null || latestSuccessIso === null) {
    return {
      workflow,
      jobName,
      ok: false,
      reason: classifyFailureReason(latestConclusion, false),
      lastSuccessAt: null,
      lastAttemptAt: latestAttemptIso,
      lastConclusion: latestConclusion,
      ageHours: null,
      thresholdHours,
    };
  }

  const ageHours = Math.max(0, (now.getTime() - latestSuccessMs) / HOUR_MS);
  const latestFailed =
    latestAttemptMs !== null &&
    latestAttemptMs > latestSuccessMs &&
    isFailureConclusion(latestConclusion);
  const ok = ageHours <= thresholdHours && !latestFailed;
  return {
    workflow,
    jobName,
    ok,
    reason: ok ? 'ok' : classifyFailureReason(latestConclusion, true),
    lastSuccessAt: latestSuccessIso,
    lastAttemptAt: latestAttemptIso,
    lastConclusion: latestConclusion,
    ageHours,
    thresholdHours,
  };
}

/**
 * Evaluates individual workflow jobs (distinguishing separate timers by job name and evaluating
 * per-state matrix jobs individually) against their freshness or last-attempt failure rules.
 */
export function evaluateWorkflowJobAlarms(input: {
  readonly jobs: readonly WorkflowJobObservation[];
  readonly specs?: readonly MonitoredJobSpec[];
  readonly now: Date;
}): {
  readonly health: readonly WorkflowJobHealth[];
  readonly alarms: readonly WorkflowJobHealth[];
} {
  const specs = input.specs ?? DEFAULT_MONITORED_JOBS;
  const health: WorkflowJobHealth[] = [];

  for (const spec of specs) {
    const thresholdHours =
      spec.maxAgeHours === undefined ? JOB_ALARM_MAX_AGE_HOURS : spec.maxAgeHours;
    const matching = input.jobs.filter(
      (item) => item.workflow === spec.workflow && matchesSpec(item.jobName, spec),
    );
    if (spec.perMatrixItem === true) {
      const byName = new Map<string, WorkflowJobObservation[]>();
      for (const item of matching) {
        if (item.conclusion === 'skipped') continue;
        const list = byName.get(item.jobName) ?? [];
        list.push(item);
        byName.set(item.jobName, list);
      }
      if (byName.size === 0) {
        if (thresholdHours !== null) {
          health.push(evaluateOneJobSeries(spec.workflow, spec.job, [], input.now, thresholdHours));
        }
      } else {
        for (const [name, list] of [...byName.entries()].sort(([a], [b]) => a.localeCompare(b))) {
          health.push(evaluateOneJobSeries(spec.workflow, name, list, input.now, thresholdHours));
        }
      }
    } else {
      health.push(
        evaluateOneJobSeries(spec.workflow, spec.job, matching, input.now, thresholdHours),
      );
    }
  }

  return {
    health,
    alarms: health.filter((entry) => !entry.ok),
  };
}

const ROOT_PLANNER_JOBS: ReadonlySet<string> = new Set([
  'plan',
  'states-plan',
  'documents-plan',
  'finance-links-plan',
  'bodies-plan',
  'forms-plan',
  'collect-plan',
  'known',
]);

const BUNDLER_JOBS: ReadonlySet<string> = new Set([
  'bundle',
  'states-build',
  'congress-build',
  'documents-bundle',
  'publish',
  'money',
]);

/** Base job ID with any matrix label (` (TX)`) removed. */
export function baseJobName(jobName: string): string {
  const idx = jobName.indexOf(' (');
  return idx === -1 ? jobName : jobName.slice(0, idx);
}

/**
 * Ordering priority for reporting alarms root-cause first:
 * 0 = root planners/upstream blockers, 1 = stage/worker jobs, 2 = bundlers/builders, 3 = promote.
 */
export function jobAlarmPriority(jobName: string): number {
  const base = baseJobName(jobName);
  if (ROOT_PLANNER_JOBS.has(base)) return 0;
  if (base === 'promote') return 3;
  if (BUNDLER_JOBS.has(base)) return 2;
  return 1;
}

/**
 * Sorts firing alarms with blocking root jobs first, then earliest observed failure timestamp
 * (first failure first), then workflow and job name.
 */
export function sortJobAlarmsRootFirst(alarms: readonly WorkflowJobHealth[]): WorkflowJobHealth[] {
  return [...alarms].sort((a, b) => {
    const prio = jobAlarmPriority(a.jobName) - jobAlarmPriority(b.jobName);
    if (prio !== 0) return prio;
    const aMs = a.lastAttemptAt === null ? Number.POSITIVE_INFINITY : Date.parse(a.lastAttemptAt);
    const bMs = b.lastAttemptAt === null ? Number.POSITIVE_INFINITY : Date.parse(b.lastAttemptAt);
    if (aMs !== bMs) return aMs - bMs;
    return a.workflow.localeCompare(b.workflow) || a.jobName.localeCompare(b.jobName);
  });
}

/**
 * Evaluates the lightweight hourly job-alarms window (default 3 hours):
 * - Checks actual failures, timeouts, and cancellations within the lookback window without
 *   false-alarming daily/weekly jobs whose last success fell before the short lookback window.
 * - Still enforces staleness age limits for any job whose threshold fits inside the lookback.
 * - Reports root/blocking jobs first and keeps only the root failure for a workflow when its
 *   root planner failed (first/root failure first).
 */
export function evaluateHourlyJobAlarms(input: {
  readonly jobs: readonly WorkflowJobObservation[];
  readonly specs?: readonly MonitoredJobSpec[];
  readonly now: Date;
  readonly lookbackHours?: number;
}): {
  readonly health: readonly WorkflowJobHealth[];
  readonly alarms: readonly WorkflowJobHealth[];
} {
  const lookbackHours = input.lookbackHours ?? HOURLY_JOB_ALARM_LOOKBACK_HOURS;
  const cutoffMs = input.now.getTime() - lookbackHours * HOUR_MS;
  const specs = (input.specs ?? DEFAULT_MONITORED_JOBS).map((spec) => {
    const threshold = spec.maxAgeHours === undefined ? JOB_ALARM_MAX_AGE_HOURS : spec.maxAgeHours;
    if (threshold !== null && threshold <= lookbackHours) {
      return spec;
    }
    return { ...spec, maxAgeHours: null };
  });

  const evaluated = evaluateWorkflowJobAlarms({
    jobs: input.jobs,
    specs,
    now: input.now,
  });

  const recentAlarms = evaluated.alarms.filter((alarm) => {
    if (alarm.reason === 'never_succeeded' || alarm.reason === 'stale') return true;
    if (alarm.lastAttemptAt === null) return false;
    const ms = Date.parse(alarm.lastAttemptAt);
    return !Number.isNaN(ms) && ms >= cutoffMs;
  });

  const sorted = sortJobAlarmsRootFirst(recentAlarms);
  const workflowsWithRootFailure = new Set(
    sorted.filter((alarm) => jobAlarmPriority(alarm.jobName) === 0).map((alarm) => alarm.workflow),
  );
  const seenJobKeys = new Set<string>();
  const filtered: WorkflowJobHealth[] = [];
  for (const alarm of sorted) {
    if (workflowsWithRootFailure.has(alarm.workflow) && jobAlarmPriority(alarm.jobName) > 0) {
      continue;
    }
    const key = `${alarm.workflow}\u0000${alarm.jobName}`;
    if (seenJobKeys.has(key)) continue;
    seenJobKeys.add(key);
    filtered.push(alarm);
  }

  return {
    health: evaluated.health,
    alarms: filtered,
  };
}

const ActionsRunsResponseSchema = z.looseObject({
  workflow_runs: z.array(
    z.looseObject({
      id: z.number().int(),
      event: z.string(),
      created_at: z.string(),
    }),
  ),
});

const ActionsJobsResponseSchema = z.looseObject({
  jobs: z.array(
    z.looseObject({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      started_at: z.string().nullable(),
      completed_at: z.string().nullable(),
    }),
  ),
});

export type GitHubActionsFetch = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Raised when GitHub Actions workflow runs or jobs cannot be read (e.g. HTTP 403 or invalid payload). */
export class WorkflowJobsNotCheckedError extends Error {
  override readonly name = 'WorkflowJobsNotCheckedError';
  readonly workflow: string;
  readonly status: number | null;
  readonly reason: string;

  constructor(workflow: string, status: number | null, reason: string) {
    super(`workflow job alarms not checked (${workflow}: ${reason})`);
    this.workflow = workflow;
    this.status = status;
    this.reason = reason;
  }
}

/**
 * Fetches recent workflow runs and their individual jobs from the GitHub Actions REST API.
 * Requires `actions: read` permission on `GITHUB_TOKEN`. Throws `WorkflowJobsNotCheckedError`
 * when any workflow's run list or job list cannot be read so callers report "not checked" once
 * instead of emitting false `never_succeeded` alarms.
 */
export async function fetchGitHubWorkflowJobs(input: {
  readonly repository: string;
  readonly token: string;
  readonly workflows: readonly string[];
  readonly now: Date;
  readonly lookbackHours?: number;
  readonly fetchImpl?: GitHubActionsFetch;
}): Promise<WorkflowJobObservation[]> {
  const fetcher: GitHubActionsFetch = input.fetchImpl ?? globalThis.fetch;
  const lookbackMs = (input.lookbackHours ?? 48) * HOUR_MS;
  const cutoffMs = input.now.getTime() - lookbackMs;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${input.token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const out: WorkflowJobObservation[] = [];
  for (const workflow of [...new Set(input.workflows)].sort()) {
    const runsUrl = `https://api.github.com/repos/${input.repository}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=100`;
    const runsRes = await fetcher(runsUrl, { headers });
    if (!runsRes.ok) {
      throw new WorkflowJobsNotCheckedError(
        workflow,
        runsRes.status,
        `http_${String(runsRes.status)}`,
      );
    }
    let runsBody: unknown;
    try {
      runsBody = await runsRes.json();
    } catch {
      throw new WorkflowJobsNotCheckedError(workflow, runsRes.status, 'invalid_json');
    }
    const parsedRuns = ActionsRunsResponseSchema.safeParse(runsBody);
    if (!parsedRuns.success) {
      throw new WorkflowJobsNotCheckedError(workflow, runsRes.status, 'invalid_runs_payload');
    }

    for (const run of parsedRuns.data.workflow_runs) {
      const createdMs = Date.parse(run.created_at);
      if (!Number.isNaN(createdMs) && createdMs < cutoffMs) continue;
      const jobsUrl = `https://api.github.com/repos/${input.repository}/actions/runs/${String(run.id)}/jobs?per_page=100`;
      const jobsRes = await fetcher(jobsUrl, { headers });
      if (!jobsRes.ok) {
        throw new WorkflowJobsNotCheckedError(
          workflow,
          jobsRes.status,
          `jobs_http_${String(jobsRes.status)}`,
        );
      }
      let jobsBody: unknown;
      try {
        jobsBody = await jobsRes.json();
      } catch {
        throw new WorkflowJobsNotCheckedError(workflow, jobsRes.status, 'jobs_invalid_json');
      }
      const parsedJobs = ActionsJobsResponseSchema.safeParse(jobsBody);
      if (!parsedJobs.success) {
        throw new WorkflowJobsNotCheckedError(workflow, jobsRes.status, 'invalid_jobs_payload');
      }
      for (const job of parsedJobs.data.jobs) {
        out.push({
          workflow,
          runId: run.id,
          event: run.event,
          jobName: job.name,
          status: job.status,
          conclusion: job.conclusion,
          startedAt: job.started_at,
          completedAt: job.completed_at,
        });
      }
    }
  }
  return out;
}

function normalizeIsoInstant(value: string | null): string | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * Builds the validated `reports/ops/job-alarms.json` payload that `ops-snapshot` writes for
 * the worker's `data-ops.ingest` job to route through `ops.alert` to the operator.
 */
export function toWorkflowJobAlarmsReport(input: {
  readonly generatedAt: Date;
  readonly status: 'checked' | 'not_checked' | 'skipped';
  readonly notCheckedReason: string | null;
  readonly alarms: readonly WorkflowJobHealth[];
  readonly fullEditionAlarm?: FullEditionAgeStatus | null;
}): WorkflowJobAlarmsReport {
  const full = input.fullEditionAlarm ?? null;
  const fullEditionAlarm =
    full !== null &&
    !full.ok &&
    full.version !== null &&
    full.publishedAt !== null &&
    full.ageHours !== null
      ? {
          version: full.version,
          published_at: normalizeIsoInstant(full.publishedAt) ?? full.publishedAt,
          age_hours: Math.round(full.ageHours * 100) / 100,
          threshold_hours: full.thresholdHours,
        }
      : null;

  return WorkflowJobAlarmsReportSchema.parse({
    version: 1,
    generated_at: input.generatedAt.toISOString(),
    status: input.status,
    not_checked_reason: input.notCheckedReason,
    alarms: input.alarms
      .filter((alarm): alarm is WorkflowJobHealth & { reason: JobAlarmReason } => !alarm.ok)
      .slice(0, 500)
      .map((alarm) => ({
        workflow: alarm.workflow,
        job_name: alarm.jobName.slice(0, 120),
        reason: alarm.reason,
        last_success_at: normalizeIsoInstant(alarm.lastSuccessAt),
        last_attempt_at: normalizeIsoInstant(alarm.lastAttemptAt),
        last_conclusion: alarm.lastConclusion === null ? null : alarm.lastConclusion.slice(0, 40),
        age_hours: alarm.ageHours === null ? null : Math.round(alarm.ageHours * 100) / 100,
        threshold_hours: alarm.thresholdHours,
      })),
    full_edition_alarm: fullEditionAlarm,
  });
}
