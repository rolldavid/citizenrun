import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunRecordSchema, nextCronFire } from '@citizenrun/shared';
import type { RunRecord } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { parseCron } from '../lib/cron.ts';
import { repoRoot } from '../lib/paths.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  DAILY_SUBMIT_MAX_AGE_HOURS,
  checkDailyAiSubmitFromRuns,
  checkDailyAiSubmitHealth,
  checkRosterSnapshotOverlaps,
  compareEffectiveCronSlots,
  cronsOf,
  evaluateKeepaliveTargets,
  findRosterSnapshotOverlapIssues,
  loadWorkflowPauses,
  parseWorkflowPauses,
  readSchedules,
  schedulesOf,
} from './schedules.ts';

const schedules = await readSchedules(repoRoot());

function entry(workflow: string, job: string) {
  const found = schedules.find((row) => row.workflow === workflow && row.job === job);
  expect(found, `${workflow}#${job}`).toBeDefined();
  return found;
}

describe('readSchedules', () => {
  it('the real workflows', () => {
    const workflows = new Set(schedules.map((row) => row.workflow));
    for (const file of [
      'pipeline-base.yml',
      'pipeline-bundle.yml',
      'pipeline-crawl-daily.yml',
      'pipeline-filings.yml',
      'pipeline-money.yml',
      'pipeline-ops.yml',
      'pipeline-results.yml',
    ]) {
      expect(workflows.has(file), file).toBe(true);
    }
    expect(entry('pipeline-base.yml', 'people')?.crons).toEqual(['41 5 * * *']);
    expect(entry('pipeline-crawl-daily.yml', 'reground')?.crons).toEqual(['17 4 * * *']);
    expect(entry('pipeline-crawl-daily.yml', 'reground')?.commands).toContain('mn-filing-notices');
    expect(entry('pipeline-filings.yml', 'filings')?.crons).toContain('29 * * * *');
    expect(entry('pipeline-results.yml', 'results')?.works_every).toBe('week');
    expect(entry('pipeline-ops.yml', 'ops')).toEqual({
      workflow: 'pipeline-ops.yml',
      job: 'ops',
      title: 'ops',
      crons: ['43 10 * * *'],
      gate: 'staging',
      timeout_minutes: 60,
      commands: [
        'owner-saves load',
        'ops-snapshot',
        'ops-reconcile',
        'adapter-health',
        'daily-exception-report',
      ],
      works_every: null,
    });
    // A job that asks for a dispatch runs on no cron; a job that needs others runs on theirs.
    expect(entry('pipeline-money.yml', 'dispatch')?.crons).toEqual([]);
    expect(entry('pipeline-money.yml', 'promote')?.crons).toEqual([
      '37 10 * * 1',
      '47 10 * * *',
      '37 11 * * *',
      '41 12 2 1,4,7,10 *',
      '07 13 * * *',
      '17 12 * * *',
      '47 */6 * * *',
      '27 13 * * *',
    ]);
    expect(entry('pipeline-money.yml', 'promote')?.gate).toBeNull();
    expect(cronsOf(schedules, 'pipeline-crawl-daily.yml', 'crawl')).toEqual(['17 4 * * *']);
    const sorted = [...schedules].sort(
      (a, b) =>
        Buffer.compare(Buffer.from(a.workflow), Buffer.from(b.workflow)) ||
        Buffer.compare(Buffer.from(a.job), Buffer.from(b.job)),
    );
    expect(schedules).toEqual(sorted);
  });

  it('next fire agrees with parseCron', () => {
    const after = new Date('2026-12-07T10:43:30.000Z');
    const crons = new Set(schedules.flatMap((row) => row.crons));
    expect(crons.size).toBeGreaterThan(5);
    for (const cron of crons) {
      const fire = nextCronFire(cron, after);
      expect(fire, cron).not.toBeNull();
      if (fire === null) continue;
      expect(fire.getTime(), cron).toBeGreaterThan(after.getTime());
      const parsed = parseCron(cron);
      expect(parsed.minutes.has(fire.getUTCMinutes()), cron).toBe(true);
      expect(parsed.hours.has(fire.getUTCHours()), cron).toBe(true);
      expect(parsed.months.has(fire.getUTCMonth() + 1), cron).toBe(true);
      const byMonthDay = parsed.daysOfMonth.has(fire.getUTCDate());
      const byWeekDay = parsed.daysOfWeek.has(fire.getUTCDay());
      const day =
        parsed.anyDayOfMonth && parsed.anyDayOfWeek
          ? true
          : parsed.anyDayOfMonth
            ? byWeekDay
            : parsed.anyDayOfWeek
              ? byMonthDay
              : byMonthDay || byWeekDay;
      expect(day, cron).toBe(true);
    }
  });

  it('a workflow without a schedule gives its jobs no cron, and a job with no condition every cron', () => {
    expect(
      schedulesOf(
        'pipeline-x.yml',
        'name: x\non:\n  workflow_dispatch:\njobs:\n  one:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: pnpm run pipeline waves --json\n',
      ),
    ).toEqual([
      {
        workflow: 'pipeline-x.yml',
        job: 'one',
        title: 'one',
        crons: [],
        gate: null,
        timeout_minutes: null,
        commands: ['waves'],
        works_every: null,
      },
    ]);
    const [job] = schedulesOf(
      'pipeline-y.yml',
      "name: y\non:\n  schedule:\n    - cron: '5 1 * * *'\n    - cron: '7 2 * * 1'\njobs:\n  two:\n    name: Two things\n    timeout-minutes: 10\n    steps:\n      - run: |\n          pnpm run pipeline \"${{ inputs.command }}\" --state all\n          pnpm run pipeline money-exports pull --out x\n",
    );
    expect(job).toMatchObject({
      title: 'Two things',
      crons: ['5 1 * * *', '7 2 * * 1'],
      timeout_minutes: 10,
      commands: ['money-exports pull'],
    });
  });
});

describe('daily ai-submit 26-hour staleness alarm', () => {
  const NOW = new Date('2026-12-24T16:00:00.000Z');

  it('passes when a non-urgent ai_submit.done succeeded within 26 hours', () => {
    const alarm = checkDailyAiSubmitHealth(
      [
        { event: 'ai_submit.done', time: '2026-12-23T14:00:00.000Z', urgent: false, exitCode: 0 },
        { event: 'ai_submit.done', time: '2026-12-24T15:47:00.000Z', urgent: true, exitCode: 0 },
      ],
      NOW,
    );
    expect(alarm).toEqual({
      ok: true,
      reason: 'ok',
      lastSuccessAt: '2026-12-23T14:00:00.000Z',
      ageHours: 26,
      thresholdHours: DAILY_SUBMIT_MAX_AGE_HOURS,
    });
  });

  it('flags stale when only hourly urgent runs succeeded in the last 26 hours', () => {
    const stale = checkDailyAiSubmitHealth(
      [
        { event: 'ai_submit.done', time: '2026-12-23T13:00:00.000Z', urgent: false, exitCode: 0 },
        { event: 'ai_submit.done', time: '2026-12-24T15:47:00.000Z', urgent: true, exitCode: 0 },
      ],
      NOW,
    );
    expect(stale).toMatchObject({
      ok: false,
      reason: 'stale',
      lastSuccessAt: '2026-12-23T13:00:00.000Z',
      ageHours: 27,
      thresholdHours: 26,
    });

    // Hourly urgent runs alone never satisfy the daily check; failed daily runs are ignored too.
    const urgentOnly = checkDailyAiSubmitHealth(
      [
        { event: 'ai_submit.done', time: '2026-12-24T15:47:00.000Z', urgent: true, exitCode: 0 },
        { event: 'ai_submit.done', time: '2026-12-24T14:00:00.000Z', urgent: false, exitCode: 1 },
      ],
      NOW,
    );
    expect(urgentOnly).toEqual({
      ok: false,
      reason: 'never_succeeded',
      lastSuccessAt: null,
      ageHours: null,
      thresholdHours: 26,
    });
  });

  it('reads run records from the bucket and ignores urgent runs when evaluating staleness', async () => {
    const bucket = createMemoryBucket();
    const record = (overrides: Partial<RunRecord>): RunRecord => ({
      version: 1,
      record_id: '0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a01',
      run_id: 'run-1',
      workflow: 'pipeline-ai-submit.yml',
      job: 'ai-submit-urgent',
      trigger: 'schedule',
      command: 'ai-submit',
      scope: null,
      started_at: '2026-12-24T14:47:00.000Z',
      finished_at: '2026-12-24T14:48:00.000Z',
      exit_code: 0,
      outcome: 'success',
      error_class: null,
      counts: { urgent: 1, reserved: 0, batches: 0 },
      git_sha: 'a'.repeat(40),
      ...overrides,
    });

    // Only a green urgent run exists -> flagged as never_succeeded.
    const urgentRec = record({});
    await bucket.putJson(
      bucketKeys.runRecord('2026-12-24', urgentRec.record_id),
      urgentRec,
      RunRecordSchema,
    );
    expect(await checkDailyAiSubmitFromRuns(bucket, NOW)).toMatchObject({
      ok: false,
      reason: 'never_succeeded',
    });

    // A stale daily run (28 hours ago) -> flagged as stale.
    const oldDaily = record({
      record_id: '0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a02',
      job: 'ai-submit',
      started_at: '2026-12-23T11:47:00.000Z',
      finished_at: '2026-12-23T12:00:00.000Z',
      counts: { urgent: 0, reserved: 100, batches: 1 },
    });
    await bucket.putJson(
      bucketKeys.runRecord('2026-12-23', oldDaily.record_id),
      oldDaily,
      RunRecordSchema,
    );
    expect(await checkDailyAiSubmitFromRuns(bucket, NOW)).toMatchObject({
      ok: false,
      reason: 'stale',
      ageHours: 28,
    });

    // A recent daily run (2 hours ago) -> healthy.
    const freshDaily = record({
      record_id: '0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a03',
      job: 'ai-submit',
      started_at: '2026-12-24T13:47:00.000Z',
      finished_at: '2026-12-24T14:00:00.000Z',
      counts: { urgent: 0, reserved: 500, batches: 1 },
    });
    await bucket.putJson(
      bucketKeys.runRecord('2026-12-24', freshDaily.record_id),
      freshDaily,
      RunRecordSchema,
    );
    expect(await checkDailyAiSubmitFromRuns(bucket, NOW)).toMatchObject({
      ok: true,
      reason: 'ok',
      ageHours: 2,
    });
  });
});

describe('effective slot comparison across split crons', () => {
  it('recognizes Congress odd-hour split (01:23 + 03:23-23:23/2) as equivalent over leap year, DST transitions, and year-end', () => {
    const cmp = compareEffectiveCronSlots(['23 1-23/2 * * *'], ['23 1 * * *', '23 3-23/2 * * *']);
    expect(cmp.equivalent).toBe(true);
    expect(cmp.missingSlots).toEqual([]);
    expect(cmp.extraSlots).toEqual([]);
    expect(cmp.duplicateActualSlots).toEqual([]);
    // 731 days (2024 leap year + 2025 non-leap year) * 12 odd hours/day = 8,772 slots.
    expect(cmp.expectedCount).toBe(731 * 12);
    expect(cmp.actualCount).toBe(731 * 12);

    // Explicit leap-day, spring/fall DST, and year-end windows.
    for (const [label, start, end, expected] of [
      ['leap day', '2024-02-28T00:00:00.000Z', '2024-03-01T00:00:00.000Z', 24],
      ['spring DST', '2024-03-09T00:00:00.000Z', '2024-03-11T00:00:00.000Z', 24],
      ['fall DST', '2024-11-02T00:00:00.000Z', '2024-11-04T00:00:00.000Z', 24],
      ['year-end', '2024-12-30T00:00:00.000Z', '2025-01-02T00:00:00.000Z', 36],
    ] as const) {
      const sub = compareEffectiveCronSlots(
        ['23 1-23/2 * * *'],
        ['23 1 * * *', '23 3-23/2 * * *'],
        { start: new Date(start), end: new Date(end) },
      );
      expect(sub.equivalent, label).toBe(true);
      expect(sub.actualCount, label).toBe(expected);
    }

    // Flags a missing hour and a duplicate hour collision.
    const missingHour = compareEffectiveCronSlots(['23 1-23/2 * * *'], ['23 3-23/2 * * *'], {
      start: new Date('2024-02-29T00:00:00.000Z'),
      end: new Date('2024-03-01T00:00:00.000Z'),
    });
    expect(missingHour.equivalent).toBe(false);
    expect(missingHour.missingSlots).toEqual(['2024-02-29T01:23:00.000Z']);

    const duplicateHour = compareEffectiveCronSlots(
      ['23 1-23/2 * * *'],
      ['23 1 * * *', '23 1-23/2 * * *'],
      { start: new Date('2024-12-31T00:00:00.000Z'), end: new Date('2025-01-01T00:00:00.000Z') },
    );
    expect(duplicateHour.equivalent).toBe(false);
    expect(duplicateHour.duplicateActualSlots).toEqual(['2024-12-31T01:23:00.000Z']);
  });
});

describe('direct TypeScript workflow discovery, health workflows, and roster snapshot overlap guard', () => {
  it('registers pipeline-ghost-audit.yml direct TypeScript command and non-pipeline health workflows', async () => {
    const ghost = entry('pipeline-ghost-audit.yml', 'ghost-audit');
    expect(ghost?.crons).toEqual(['17 6 1 * *']);
    expect(ghost?.commands).toEqual(['tsx ghost-offices']);
    expect(entry('uptime.yml', 'probe')?.crons).toEqual(['3-59/10 * * * *']);

    // Also discovers site-health.yml when present in a checkout.
    const dir = mkdtempSync(join(tmpdir(), 'sched-health-'));
    try {
      mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
      writeFileSync(
        join(dir, '.github', 'workflows', 'site-health.yml'),
        [
          'name: site-health',
          'on:',
          '  schedule:',
          "    - cron: '11 */4 * * *'",
          'jobs:',
          '  check:',
          '    runs-on: ubuntu-24.04',
          '    timeout-minutes: 15',
          '    steps:',
          '      - run: pnpm exec tsx pipeline/ops/site-health.ts',
          '',
        ].join('\n'),
      );
      const found = await readSchedules(dir);
      expect(found).toEqual([
        {
          workflow: 'site-health.yml',
          job: 'check',
          title: 'check',
          crons: ['11 */4 * * *'],
          gate: null,
          timeout_minutes: 15,
          commands: ['tsx site-health'],
          works_every: null,
        },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('guards against silent overlap between year-end and regular roster snapshots', async () => {
    expect(await checkRosterSnapshotOverlaps(repoRoot())).toEqual([]);

    // Synthetic conflict: a second year-end snapshot workflow sharing Dec 31 and uncoordinated concurrency.
    const issues = findRosterSnapshotOverlapIssues([
      {
        workflow: 'pipeline-local.yml',
        concurrencyGroup: 'pipeline-local',
        jobs: [
          {
            workflow: 'pipeline-local.yml',
            job: 'local-bodies',
            title: 'local-bodies',
            crons: ['17 3 * * *'],
            gate: 'staging',
            timeout_minutes: 240,
            commands: ['local-bodies'],
            works_every: null,
          },
          {
            workflow: 'pipeline-local.yml',
            job: 'snapshot-rosters',
            title: 'snapshot-rosters',
            crons: ['17 23 31 12 *'],
            gate: 'staging',
            timeout_minutes: 30,
            commands: ['snapshot-rosters'],
            works_every: null,
          },
        ],
      },
      {
        workflow: 'pipeline-year-end.yml',
        concurrencyGroup: 'pipeline-year-end',
        jobs: [
          {
            workflow: 'pipeline-year-end.yml',
            job: 'year-end',
            title: 'year-end',
            crons: ['45 23 31 12 *'],
            gate: 'staging',
            timeout_minutes: 30,
            commands: ['snapshot-rosters'],
            works_every: null,
          },
        ],
      },
    ]);
    expect(issues.some((i) => i.kind === 'duplicate_snapshot_period')).toBe(true);
    expect(issues.some((i) => i.kind === 'uncoordinated_concurrency')).toBe(true);
  });
});

describe('workflow pause registry and keepalive policy', () => {
  it('loads data/workflow-pauses.yaml and skips paused or manually disabled workflows', async () => {
    const repoPauses = await loadWorkflowPauses(repoRoot());
    expect(repoPauses.version).toBe(1);
    expect(Array.isArray(repoPauses.paused)).toBe(true);

    const pauses = parseWorkflowPauses(
      [
        'version: 1',
        'paused:',
        '  - workflow: pipeline-crawl.yml',
        '    reason: Paused during upstream host maintenance.',
        '    paused_by: rolldavid',
        "    paused_on: '2026-12-30'",
        '',
      ].join('\n'),
    );

    const decisions = evaluateKeepaliveTargets({
      scheduledWorkflows: [
        'pipeline-crawl.yml',
        'pipeline-results.yml',
        'pipeline-ops.yml',
        'pipeline-base.yml',
      ],
      workflowStates: {
        'pipeline-crawl.yml': 'disabled_inactivity',
        'pipeline-results.yml': 'disabled_manually',
        'pipeline-ops.yml': 'disabled_inactivity',
        'pipeline-base.yml': 'active',
      },
      pauses,
    });
    expect(decisions).toEqual([
      expect.objectContaining({ workflow: 'pipeline-base.yml', action: 'noop_active' }),
      expect.objectContaining({ workflow: 'pipeline-crawl.yml', action: 'skip_paused' }),
      expect.objectContaining({ workflow: 'pipeline-ops.yml', action: 'enable' }),
      expect.objectContaining({ workflow: 'pipeline-results.yml', action: 'skip_manual_disable' }),
    ]);
  });
});
