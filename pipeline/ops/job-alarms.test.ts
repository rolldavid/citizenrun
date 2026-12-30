import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import {
  DEFAULT_MONITORED_JOBS,
  HOURLY_JOB_ALARM_LOOKBACK_HOURS,
  MONEY_JOB_ALARM_MAX_AGE_HOURS,
  WorkflowJobsNotCheckedError,
  evaluateHourlyJobAlarms,
  evaluateKnownFailureAlarms,
  evaluateWorkflowJobAlarms,
  fetchGitHubWorkflowJobs,
  formatJobAlarm,
  loadKnownFailures,
  toWorkflowJobAlarmsReport,
} from './job-alarms.ts';
import type { KnownFailureEntry, WorkflowJobObservation } from './job-alarms.ts';

const NOW = new Date('2026-12-26T10:43:00.000Z');

describe('workflow job-level alarms', () => {
  it('alerts when the daily ai-submit job is cancelled/stale even while hourly ai-submit-urgent stays green', () => {
    const jobs: WorkflowJobObservation[] = [
      // Hourly urgent timer succeeds repeatedly.
      {
        workflow: 'pipeline-ai-submit.yml',
        runId: 101,
        event: 'schedule',
        jobName: 'ai-submit-urgent',
        status: 'completed',
        conclusion: 'success',
        startedAt: '2026-12-26T09:00:00.000Z',
        completedAt: '2026-12-26T09:04:00.000Z',
      },
      // Daily submit was skipped during the hourly run, and cancelled during the daily run.
      {
        workflow: 'pipeline-ai-submit.yml',
        runId: 101,
        event: 'schedule',
        jobName: 'ai-submit',
        status: 'completed',
        conclusion: 'skipped',
        startedAt: '2026-12-26T09:00:00.000Z',
        completedAt: '2026-12-26T09:00:01.000Z',
      },
      {
        workflow: 'pipeline-ai-submit.yml',
        runId: 100,
        event: 'schedule',
        jobName: 'ai-submit',
        status: 'completed',
        conclusion: 'cancelled',
        startedAt: '2026-12-26T03:00:00.000Z',
        completedAt: '2026-12-26T04:00:00.000Z',
      },
      // Last good daily submit was >26 hours ago.
      {
        workflow: 'pipeline-ai-submit.yml',
        runId: 90,
        event: 'schedule',
        jobName: 'ai-submit',
        status: 'completed',
        conclusion: 'success',
        startedAt: '2026-12-24T03:00:00.000Z',
        completedAt: '2026-12-24T03:20:00.000Z',
      },
    ];

    const result = evaluateWorkflowJobAlarms({
      jobs,
      specs: [{ workflow: 'pipeline-ai-submit.yml', job: 'ai-submit', maxAgeHours: 26 }],
      now: NOW,
    });
    expect(result.alarms).toHaveLength(1);
    expect(result.alarms[0]).toMatchObject({
      workflow: 'pipeline-ai-submit.yml',
      jobName: 'ai-submit',
      ok: false,
      reason: 'cancelled',
      lastConclusion: 'cancelled',
    });
  });

  it('alerts on a timed-out matrix state job (e.g. local-bodies (TX)) while sibling states succeed', () => {
    const jobs: WorkflowJobObservation[] = [
      {
        workflow: 'pipeline-local.yml',
        runId: 200,
        event: 'schedule',
        jobName: 'local-bodies (OH)',
        status: 'completed',
        conclusion: 'success',
        startedAt: '2026-12-26T03:17:00.000Z',
        completedAt: '2026-12-26T03:45:00.000Z',
      },
      {
        workflow: 'pipeline-local.yml',
        runId: 200,
        event: 'schedule',
        jobName: 'local-bodies (TX)',
        status: 'completed',
        conclusion: 'timed_out',
        startedAt: '2026-12-26T03:17:00.000Z',
        completedAt: '2026-12-26T07:17:00.000Z',
      },
      {
        workflow: 'pipeline-local.yml',
        runId: 199,
        event: 'schedule',
        jobName: 'local-bodies (TX)',
        status: 'completed',
        conclusion: 'success',
        startedAt: '2026-12-24T03:17:00.000Z',
        completedAt: '2026-12-24T04:16:00.000Z',
      },
    ];

    const localBodiesSpec = DEFAULT_MONITORED_JOBS.find(
      (spec) => spec.workflow === 'pipeline-local.yml' && spec.job === 'local-bodies',
    );
    expect(localBodiesSpec).toBeDefined();
    const result = evaluateWorkflowJobAlarms({
      jobs,
      specs: localBodiesSpec ? [localBodiesSpec] : [],
      now: NOW,
    });
    expect(result.health).toHaveLength(2);
    expect(result.health.find((h) => h.jobName === 'local-bodies (OH)')?.ok).toBe(true);
    expect(result.alarms).toHaveLength(1);
    expect(result.alarms[0]).toMatchObject({
      workflow: 'pipeline-local.yml',
      jobName: 'local-bodies (TX)',
      ok: false,
      reason: 'timed_out',
    });
    const firstAlarm = result.alarms[0];
    expect(firstAlarm).toBeDefined();
    if (firstAlarm !== undefined) {
      expect(formatJobAlarm(firstAlarm)).toContain('pipeline-local.yml · local-bodies (TX)');
    }
  });

  it('matches every DEFAULT_MONITORED_JOBS entry to a real workflow file and real job ID', async () => {
    const workflowsDir = join(repoRoot(), '.github', 'workflows');
    const byWorkflow = new Map<string, Set<string>>();
    for (const spec of DEFAULT_MONITORED_JOBS) {
      let jobIds = byWorkflow.get(spec.workflow);
      if (jobIds === undefined) {
        const raw = await readFile(join(workflowsDir, spec.workflow), 'utf8');
        const parsed = parse(raw) as { jobs?: Record<string, unknown> };
        jobIds = new Set(Object.keys(parsed.jobs ?? {}));
        byWorkflow.set(spec.workflow, jobIds);
      }
      expect(
        jobIds.has(spec.job),
        `${spec.workflow} must define job "${spec.job}" (found: ${[...jobIds].join(', ')})`,
      ).toBe(true);
    }
  });

  it('alerts on failed/cancelled filing jobs without false-alarming when no filings are due', () => {
    const filingsSpecs = DEFAULT_MONITORED_JOBS.filter(
      (spec) => spec.workflow === 'pipeline-filings.yml' && spec.job !== 'plan',
    );
    expect(filingsSpecs.length).toBeGreaterThanOrEqual(3);

    // Zero recent due runs -> zero alarms.
    const quiet = evaluateWorkflowJobAlarms({
      jobs: [],
      specs: filingsSpecs,
      now: NOW,
    });
    expect(quiet.alarms).toEqual([]);

    // Old successful filing run (>26h ago) stays green; failed or cancelled last attempt alarms.
    const mixed = evaluateWorkflowJobAlarms({
      jobs: [
        {
          workflow: 'pipeline-filings.yml',
          runId: 300,
          event: 'schedule',
          jobName: 'filings (OH)',
          status: 'completed',
          conclusion: 'success',
          startedAt: '2026-12-23T01:29:00.000Z',
          completedAt: '2026-12-23T01:35:00.000Z',
        },
        {
          workflow: 'pipeline-filings.yml',
          runId: 301,
          event: 'schedule',
          jobName: 'filings (TX)',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T08:29:00.000Z',
          completedAt: '2026-12-26T08:40:00.000Z',
        },
        {
          workflow: 'pipeline-filings.yml',
          runId: 301,
          event: 'schedule',
          jobName: 'publish',
          status: 'completed',
          conclusion: 'cancelled',
          startedAt: '2026-12-26T08:41:00.000Z',
          completedAt: '2026-12-26T08:42:00.000Z',
        },
      ],
      specs: filingsSpecs,
      now: NOW,
    });
    expect(mixed.alarms.map((a) => `${a.jobName}:${a.reason}`)).toEqual([
      'filings (TX):failed',
      'publish:cancelled',
    ]);
  });

  it('reads runs and individual jobs via GitHub Actions REST API', async () => {
    const requested: string[] = [];
    const observations = await fetchGitHubWorkflowJobs({
      repository: 'example/repo',
      token: 'test-token',
      workflows: ['pipeline-ai-submit.yml'],
      now: NOW,
      fetchImpl: (url) => {
        requested.push(url);
        if (url.includes('/runs?')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                workflow_runs: [
                  { id: 501, event: 'schedule', created_at: '2026-12-26T03:00:00.000Z' },
                ],
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              jobs: [
                {
                  name: 'ai-submit',
                  status: 'completed',
                  conclusion: 'success',
                  started_at: '2026-12-26T03:00:05.000Z',
                  completed_at: '2026-12-26T03:12:00.000Z',
                },
              ],
            }),
        });
      },
    });
    expect(requested).toHaveLength(2);
    expect(observations).toHaveLength(1);
    expect(observations[0]?.jobName).toBe('ai-submit');
  });

  it('monitors pipeline-results, pipeline-base, pipeline-records-daily, pipeline-snapshots, and uses a 36h age limit for daily money jobs', () => {
    const workflows = new Set(DEFAULT_MONITORED_JOBS.map((spec) => spec.workflow));
    expect(workflows.has('pipeline-results.yml')).toBe(true);
    expect(workflows.has('pipeline-base.yml')).toBe(true);
    expect(workflows.has('pipeline-records-daily.yml')).toBe(true);
    expect(workflows.has('pipeline-snapshots.yml')).toBe(true);

    expect(MONEY_JOB_ALARM_MAX_AGE_HOURS).toBe(36);
    const dailyMoneySpecs = DEFAULT_MONITORED_JOBS.filter(
      (spec) => spec.workflow === 'pipeline-money.yml' && spec.maxAgeHours !== null,
    );
    expect(dailyMoneySpecs.length).toBeGreaterThanOrEqual(5);
    expect(dailyMoneySpecs.every((spec) => spec.maxAgeHours === 36)).toBe(true);

    const subset = DEFAULT_MONITORED_JOBS.filter(
      (spec) =>
        (spec.workflow === 'pipeline-results.yml' && spec.job === 'results') ||
        (spec.workflow === 'pipeline-base.yml' && spec.job === 'known') ||
        (spec.workflow === 'pipeline-records-daily.yml' && spec.job === 'congress') ||
        (spec.workflow === 'pipeline-snapshots.yml' && spec.job === 'snapshots'),
    );
    expect(subset).toHaveLength(4);

    const evaluated = evaluateWorkflowJobAlarms({
      specs: subset,
      now: NOW,
      jobs: [
        {
          workflow: 'pipeline-results.yml',
          runId: 701,
          event: 'schedule',
          jobName: 'results (TX, weekly)',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T09:37:00.000Z',
          completedAt: '2026-12-26T09:55:00.000Z',
        },
        {
          workflow: 'pipeline-base.yml',
          runId: 702,
          event: 'schedule',
          jobName: 'known',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T05:41:00.000Z',
          completedAt: '2026-12-26T06:00:00.000Z',
        },
        {
          workflow: 'pipeline-records-daily.yml',
          runId: 703,
          event: 'schedule',
          jobName: 'congress',
          status: 'completed',
          conclusion: 'timed_out',
          startedAt: '2026-12-26T07:23:00.000Z',
          completedAt: '2026-12-26T09:18:00.000Z',
        },
        {
          workflow: 'pipeline-snapshots.yml',
          runId: 704,
          event: 'schedule',
          jobName: 'snapshots',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T05:53:00.000Z',
          completedAt: '2026-12-26T06:10:00.000Z',
        },
      ],
    });
    expect(evaluated.alarms.map((a) => `${a.workflow}:${a.jobName}:${a.reason}`)).toEqual([
      'pipeline-results.yml:results (TX, weekly):failed',
      'pipeline-base.yml:known:failed',
      'pipeline-records-daily.yml:congress:timed_out',
      'pipeline-snapshots.yml:snapshots:failed',
    ]);

    const report = toWorkflowJobAlarmsReport({
      generatedAt: NOW,
      status: 'checked',
      notCheckedReason: null,
      alarms: evaluated.alarms,
    });
    expect(report.alarms).toHaveLength(4);
    expect(report.alarms[0]).toMatchObject({
      workflow: 'pipeline-results.yml',
      job_name: 'results (TX, weekly)',
      reason: 'failed',
    });
  });

  it('throws WorkflowJobsNotCheckedError on GitHub HTTP 403 or unreadable run list instead of returning empty', async () => {
    let calls = 0;
    await expect(
      fetchGitHubWorkflowJobs({
        repository: 'example/repo',
        token: 'bad-token',
        workflows: ['pipeline-ai-submit.yml', 'pipeline-results.yml'],
        now: NOW,
        fetchImpl: () => {
          calls += 1;
          return Promise.resolve({
            ok: false,
            status: 403,
            json: () => Promise.resolve({ message: 'Resource not accessible by integration' }),
          });
        },
      }),
    ).rejects.toThrow(WorkflowJobsNotCheckedError);
    // Stops immediately on the first refused run list instead of hammering every workflow.
    expect(calls).toBe(1);

    await expect(
      fetchGitHubWorkflowJobs({
        repository: 'example/repo',
        token: 'good-token',
        workflows: ['pipeline-results.yml'],
        now: NOW,
        fetchImpl: () =>
          Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ unexpected: true }),
          }),
      }),
    ).rejects.toThrow(WorkflowJobsNotCheckedError);
  });

  it('monitors all blocking jobs with staleness age limits and evaluates hourly 3h alarms root-first', () => {
    const requiredBlocking: readonly (readonly [string, string])[] = [
      ['pipeline-records.yml', 'states-plan'],
      ['pipeline-records.yml', 'states-build'],
      ['pipeline-records.yml', 'documents-bundle'],
      ['pipeline-records.yml', 'promote'],
      ['pipeline-bundle.yml', 'plan'],
      ['pipeline-bundle.yml', 'pay-repair'],
      ['pipeline-bundle.yml', 'promote'],
      ['pipeline-crawl.yml', 'crawl'],
      ['pipeline-crawl-registered.yml', 'crawl'],
      ['pipeline-results.yml', 'history'],
      ['pipeline-results.yml', 'results'],
    ];
    for (const [workflow, job] of requiredBlocking) {
      const spec = DEFAULT_MONITORED_JOBS.find((s) => s.workflow === workflow && s.job === job);
      expect(spec, `${workflow}#${job}`).toBeDefined();
      expect(spec?.maxAgeHours, `${workflow}#${job} maxAgeHours`).toBeGreaterThan(0);
    }

    expect(HOURLY_JOB_ALARM_LOOKBACK_HOURS).toBe(3);

    // In hourly 3h mode: daily jobs with no run in the last 3h do NOT false-alarm;
    // when a root planner (plan) and downstream job (bundle) both fail in the 3h window,
    // only the root blocking job is reported for that workflow, ordered root-first.
    const hourly = evaluateHourlyJobAlarms({
      now: NOW,
      lookbackHours: 3,
      jobs: [
        {
          workflow: 'pipeline-bundle.yml',
          runId: 801,
          event: 'schedule',
          jobName: 'bundle',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T09:15:00.000Z',
          completedAt: '2026-12-26T09:20:00.000Z',
        },
        {
          workflow: 'pipeline-bundle.yml',
          runId: 801,
          event: 'schedule',
          jobName: 'plan',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T09:07:00.000Z',
          completedAt: '2026-12-26T09:08:00.000Z',
        },
        {
          workflow: 'pipeline-results.yml',
          runId: 802,
          event: 'schedule',
          jobName: 'history',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T10:07:00.000Z',
          completedAt: '2026-12-26T10:09:00.000Z',
        },
        // Failure older than 3 hours is excluded from the 3-hour hourly lookback.
        {
          workflow: 'pipeline-snapshots.yml',
          runId: 790,
          event: 'schedule',
          jobName: 'snapshots',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-26T05:53:00.000Z',
          completedAt: '2026-12-26T06:00:00.000Z',
        },
      ],
    });
    expect(hourly.alarms.map((a) => `${a.workflow}:${a.jobName}`)).toEqual([
      'pipeline-bundle.yml:plan',
      'pipeline-results.yml:history',
    ]);
  });
});

describe('known-failures alarm filtering', () => {
  const known: KnownFailureEntry[] = [
    {
      job: 'filings',
      source: 'ks-sos',
      reason: 'http_403',
      cause: 'upstream_refusal',
      first_day: '2026-12-20',
      last_good_read: '2026-12-19',
      retry_after: '2026-12-30',
      people_affected: 0,
    },
    {
      job: 'filings',
      source: 'nm-sos',
      reason: 'http_500',
      cause: 'moved_address',
      first_day: '2026-12-22',
      last_good_read: '2026-12-21',
      retry_after: '2026-12-25',
      people_affected: 524,
    },
    {
      job: 'money',
      source: 'la-ethics',
      reason: 'timeout',
      cause: 'transient_timeout',
      first_day: '2026-12-20',
      last_good_read: '2026-12-24',
      retry_after: '2026-12-30',
      people_affected: 120,
    },
  ];

  it('loads data/known-failures.yaml cleanly', async () => {
    const entries = await loadKnownFailures();
    expect(Array.isArray(entries)).toBe(true);
  });

  it('alarms only on new failures or past-due retry dates, keeps healed and flapping sources green, and groups 5+ identical reasons', () => {
    const result = evaluateKnownFailureAlarms({
      today: '2026-12-26',
      known,
      recentFailureDays: new Map([['money\u0000wy-sos\u0000timeout', '2026-12-22']]),
      consecutiveGoodReads: new Map([['money\u0000la-ethics', 3]]),
      events: [
        // Known and before retry_after -> quiet notice
        { job: 'filings', source: 'ks-sos', outcome: 'failed', reason: 'http_403' },
        // Known and retry_after passed -> alarm (red)
        { job: 'filings', source: 'nm-sos', outcome: 'failed', reason: 'http_500' },
        // Healed listed source -> notice (stays green), eligible for removal at 3 good reads
        { job: 'money', source: 'la-ethics', outcome: 'ok', reason: null },
        // Flapping within 7 days -> notice (stays green)
        { job: 'money', source: 'wy-sos', outcome: 'failed', reason: 'timeout' },
        // 5 new sources with same reason -> 1 grouped alarm line
        { job: 'money', source: 'ar-sos', outcome: 'failed', reason: 'http_403' },
        { job: 'money', source: 'ga-ethics', outcome: 'failed', reason: 'http_403' },
        { job: 'money', source: 'ks-ethics', outcome: 'failed', reason: 'http_403' },
        { job: 'money', source: 'nd-sos', outcome: 'failed', reason: 'http_403' },
        { job: 'money', source: 'wv-sos', outcome: 'failed', reason: 'http_403' },
      ],
    });

    expect(result.exitRed).toBe(true);
    expect(result.alarms).toEqual([
      { kind: 'retry_due', job: 'filings', source: 'nm-sos', reason: 'http_500', count: 1 },
      {
        kind: 'grouped_failure',
        job: 'money',
        source: null,
        reason: 'http_403',
        count: 5,
        sources: ['ar-sos', 'ga-ethics', 'ks-ethics', 'nd-sos', 'wv-sos'],
      },
    ]);
    expect(result.notices).toEqual(
      expect.arrayContaining([
        { kind: 'known_failure', job: 'filings', source: 'ks-sos', reason: 'http_403' },
        { kind: 'healed', job: 'money', source: 'la-ethics', reason: 'timeout', goodReads: 3 },
        { kind: 'flapping', job: 'money', source: 'wy-sos', reason: 'timeout' },
      ]),
    );
    expect(result.readyToRemove.map((entry) => entry.source)).toEqual(['la-ethics']);
  });
});
