import { nextCronFire } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parseCron } from '../lib/cron.ts';
import { repoRoot } from '../lib/paths.ts';
import { cronsOf, readSchedules, schedulesOf } from './schedules.ts';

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
    expect(entry('pipeline-filings.yml', 'filings')?.crons).toContain('29 * * * *');
    expect(entry('pipeline-results.yml', 'results')?.works_every).toBe('week');
    expect(entry('pipeline-ops.yml', 'ops')).toEqual({
      workflow: 'pipeline-ops.yml',
      job: 'ops',
      title: 'ops',
      crons: ['43 10 * * *'],
      gate: 'staging',
      timeout_minutes: 30,
      commands: ['owner-saves load', 'ops-snapshot'],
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
