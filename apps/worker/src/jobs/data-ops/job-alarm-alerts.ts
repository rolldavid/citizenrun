import type { JobPayload, WorkflowJobAlarmsReport } from '@citizenrun/shared';

/** Throttle window for pipeline job alarms and the 30-hour full-edition bell: once a day. */
export const JOB_ALARM_ALERT_SECONDS = 86_400;

/** Ignore job-alarm reports older than this so stale snapshots never re-fire days later. */
export const JOB_ALARM_REPORT_MAX_AGE_HOURS = 26;

const HOUR_MS = 3_600_000;

export type PlannedOpsAlert = {
  readonly payload: JobPayload<'ops.alert'>;
  readonly throttleKey: string;
  readonly throttleSeconds: number;
};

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

function alarmPriority(jobName: string): number {
  const idx = jobName.indexOf(' (');
  const base = idx === -1 ? jobName : jobName.slice(0, idx);
  if (ROOT_PLANNER_JOBS.has(base)) return 0;
  if (base === 'promote') return 3;
  if (BUNDLER_JOBS.has(base)) return 2;
  return 1;
}

/**
 * Turns a validated `reports/ops/job-alarms.json` report into the `ops.alert` jobs to enqueue:
 * - Orders firing alarms with blocking root jobs first and suppresses redundant downstream alarms
 *   in the same workflow when its root planner job is already alarming (first/root failure first).
 * - Deduplicates repeated entries for the same `(workflow, job_name)`.
 * - One `pipeline_job_alarm` per firing workflow job (throttled once per job per day).
 * - One `pipeline_job_alarm` when the check could not read GitHub Actions (`not_checked`).
 * - One `lane_late` (`lane: 'full'`, `reason: 'no_edition'`) when the newest written full edition
 *   is older than 30 hours, sharing the same daily throttle key as `checkLanes`.
 */
export function planJobAlarmAlerts(report: WorkflowJobAlarmsReport, now: Date): PlannedOpsAlert[] {
  const generatedMs = Date.parse(report.generated_at);
  if (
    Number.isNaN(generatedMs) ||
    now.getTime() - generatedMs > JOB_ALARM_REPORT_MAX_AGE_HOURS * HOUR_MS
  ) {
    return [];
  }

  const planned: PlannedOpsAlert[] = [];

  if (report.status === 'not_checked') {
    planned.push({
      payload: {
        kind: 'pipeline_job_alarm',
        values: {
          workflow: 'pipeline-ops.yml',
          job: 'job-alarms',
          reason: 'not_checked',
          conclusion: report.not_checked_reason ?? 'unknown',
          hoursSince: null,
        },
      },
      throttleKey: 'pipeline_job_alarm:not_checked',
      throttleSeconds: JOB_ALARM_ALERT_SECONDS,
    });
  } else if (report.status === 'checked') {
    const ordered = report.alarms
      .map((alarm, index) => ({ alarm, index, priority: alarmPriority(alarm.job_name) }))
      .sort((a, b) => a.priority - b.priority || a.index - b.index);
    const rootBlockedWorkflows = new Set(
      ordered.filter((item) => item.priority === 0).map((item) => item.alarm.workflow),
    );
    const seen = new Set<string>();
    for (const { alarm, priority } of ordered) {
      if (rootBlockedWorkflows.has(alarm.workflow) && priority > 0) {
        continue;
      }
      const key = `${alarm.workflow}\u0000${alarm.job_name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      planned.push({
        payload: {
          kind: 'pipeline_job_alarm',
          values: {
            workflow: alarm.workflow,
            job: alarm.job_name,
            reason: alarm.reason,
            conclusion: alarm.last_conclusion ?? 'none',
            hoursSince: alarm.age_hours === null ? null : Math.floor(alarm.age_hours),
          },
        },
        throttleKey: `pipeline_job_alarm:${alarm.workflow}:${alarm.job_name}`,
        throttleSeconds: JOB_ALARM_ALERT_SECONDS,
      });
    }
  }

  if (report.full_edition_alarm != null) {
    planned.push({
      payload: {
        kind: 'lane_late',
        values: {
          lane: 'full',
          hoursSince: Math.floor(report.full_edition_alarm.age_hours),
          version: report.full_edition_alarm.version,
          reason: 'no_edition',
        },
      },
      throttleKey: 'lane_late:full:no_edition',
      throttleSeconds: JOB_ALARM_ALERT_SECONDS,
    });
  }

  return planned;
}
