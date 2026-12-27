import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import {
  ACTIONS_CONCURRENT_JOBS_FREE,
  CONCURRENCY_MARGIN,
  CRAWL_DAILY_HOST_BUDGET,
  CRAWL_START_MINUTE,
  CRAWL_WINDOW_END_MINUTE,
  DISCOVERY_DAY_REQUESTS,
  MAX_PARALLEL_CAP,
  NON_SITE_SHARE,
  PLAN_JOB_MINUTES,
  REQUEST_SECONDS,
  SCHEDULED_JOBS,
  RAW_BODY_BYTES,
  SHARD_BUDGET_MINUTES,
  SHARD_JOB_TIMEOUT_MINUTES,
  TEXT_BYTES,
  chooseSchedule,
  daysToCover,
  lptMakespan,
  packShards,
  peakOtherJobs,
  shardsForBudget,
  sizeCrawl,
} from './sizing.ts';
import type { ScheduledJob, SizingInput, SizingSite } from './sizing.ts';

function site(state: string, host: string): SizingSite {
  return { state, host, category: 'unit', watchedPages: null, bound: false };
}

function input(sites: readonly SizingSite[], jobs: readonly ScheduledJob[] = []): SizingInput {
  return {
    measuredOn: '2026-12-04',
    sites,
    unitsTotal: null,
    statesWithUnits: 0,
    registrableDomains: null,
    watchedPagesPerSite: 12,
    shardBudgetMinutes: SHARD_BUDGET_MINUTES,
    requestLatencySeconds: 0,
    concurrencyLimit: ACTIONS_CONCURRENT_JOBS_FREE,
    scheduledJobs: jobs,
    pages: null,
    changedShare: null,
  };
}

/** 1,000 sites on 900 hosts: the first 100 hosts carry two sites each. */
function thousandSites(): SizingSite[] {
  return Array.from({ length: 1000 }, (_, index) =>
    site(index % 2 === 0 ? 'NC' : 'WA', `h${String(index % 900)}.example.gov`),
  );
}

function daily(startMinute: number, durationMinutes: number, jobs: number): ScheduledJob {
  return {
    file: 'x.yml',
    job: 'x',
    cron: '0 0 * * *',
    startMinute,
    durationMinutes,
    jobs,
    recurrence: { kind: 'daily' },
    exists: true,
  };
}

describe('sizeCrawl', () => {
  it('requests per day', () => {
    const report = sizeCrawl(input(thousandSites()));
    expect(report.inputs.sites).toBe(1000);
    expect(report.inputs.hosts).toBe(900);
    // Each site's discovery day, a week apart, costs the measured walk of 25 requests.
    expect(report.requests.per_day).toBe(Math.ceil(1000 * (12 + DISCOVERY_DAY_REQUESTS / 7) + 900));
    expect(report.requests.per_day).toBe(16472);
  });

  it('measured bytes size the bucket growth', () => {
    const report = sizeCrawl({
      ...input(thousandSites()),
      watchedPagesPerSite: 2,
      measuredBytes: { raw: RAW_BODY_BYTES, text: TEXT_BYTES },
    });
    // 2,000 watched pages a day at k = 1, 5% changed: 100 changed pages.
    expect(report.bucket.changed_pages_per_day).toBe(100);
    expect(report.bucket.raw_bytes_per_day).toBe(Math.round(100 * NON_SITE_SHARE * RAW_BODY_BYTES));
    expect(report.bucket.text_bytes_per_day).toBe(100 * TEXT_BYTES);
  });

  it('a host over the budget', () => {
    // 175 sites with 12 watched pages each: 2,100 watched pages on one host.
    const crowded = Array.from({ length: 175 }, () => site('TX', 'www.crowded.example.gov'));
    const report = sizeCrawl(input([...crowded, site('TX', 'small.example.gov')]));
    expect(report.per_host.over_budget).toHaveLength(1);
    const [host] = report.per_host.over_budget;
    expect(host?.host).toBe('www.crowded.example.gov');
    expect(host?.watched_pages).toBe(2100);
    expect(host?.over_budget).toBe(true);
    expect(host?.requests_per_day).toBeGreaterThan(CRAWL_DAILY_HOST_BUDGET);
    expect(host?.days_to_cover).toBe(2);
    expect(report.per_host.max).toBe(host?.requests_per_day);
  });

  it('shards for the budget', () => {
    expect(shardsForBudget(40, 330)).toBe(8);
    expect(shardsForBudget(5.5, 330)).toBe(1);
  });

  it('days to cover', () => {
    // A window of 10 shards of 330 minutes holds 55 shard-hours.
    expect(daysToCover(110, 10, 330)).toBe(2);
    expect(daysToCover(55, 10, 330)).toBe(1);
    expect(daysToCover(56, 10, 330)).toBe(2);
  });

  it('overlap with other workflows', () => {
    const ceiling = ACTIONS_CONCURRENT_JOBS_FREE - CONCURRENCY_MARGIN;
    const loads: readonly (readonly ScheduledJob[])[] = [
      [],
      SCHEDULED_JOBS,
      [daily(0, 1440, 5)],
      [daily(at(6, 0), 60, 17), daily(at(5, 0), 600, 2)],
      [daily(0, 1440, 18)],
    ];
    for (const jobs of loads) {
      const report = sizeCrawl(input(thousandSites(), jobs));
      const chosen = report.concurrency.chosen;
      expect(chosen.max_parallel).toBeLessThanOrEqual(MAX_PARALLEL_CAP);
      const from = CRAWL_START_MINUTE + PLAN_JOB_MINUTES;
      const to = from + chosen.shard_budget_minutes;
      expect(to).toBeLessThanOrEqual(CRAWL_WINDOW_END_MINUTE);
      if (chosen.max_parallel > 0) {
        expect(chosen.max_parallel + peakOtherJobs(jobs, from, to).jobs).toBeLessThanOrEqual(
          ceiling,
        );
      }
      const full = report.concurrency.full_window;
      if (full.max_parallel > 0) {
        const peak = peakOtherJobs(jobs, from, CRAWL_WINDOW_END_MINUTE).jobs;
        expect(full.max_parallel + peak).toBeLessThanOrEqual(ceiling);
      }
    }
  });

  it('takes the whole window and the cap when nothing else runs', () => {
    const schedule = chooseSchedule({
      jobs: [],
      limit: 20,
      margin: 2,
      cap: 12,
      maxBudgetMinutes: 330,
      shardHours: 10,
    });
    expect(schedule.max_parallel).toBe(12);
    expect(schedule.shard_budget_minutes).toBe(330);
    expect(schedule.days_to_cover).toBe(1);
  });

  it('runs no shard when the other jobs alone reach the ceiling', () => {
    const report = sizeCrawl(input(thousandSites(), [daily(0, 1440, 18)]));
    expect(report.concurrency.chosen.max_parallel).toBe(0);
    expect(report.decisions.crawl_capacity_needed).toBe(true);
  });

  it('counts an hourly job in a concurrency group once', () => {
    const hourly: ScheduledJob = {
      ...daily(29, 90, 1),
      recurrence: { kind: 'hourly' },
    };
    expect(peakOtherJobs([hourly], 0, 1440).jobs).toBe(1);
  });

  it('counts a weekly job on its weekday only, and a yearly one only on the yearly day', () => {
    const monday: ScheduledJob = {
      ...daily(60, 30, 3),
      recurrence: { kind: 'weekly', weekday: 0 },
    };
    const tuesday: ScheduledJob = {
      ...daily(60, 30, 4),
      recurrence: { kind: 'weekly', weekday: 1 },
    };
    const yearly: ScheduledJob = {
      ...daily(60, 30, 20),
      recurrence: { kind: 'yearly', date: '10-20' },
    };
    expect(peakOtherJobs([monday, tuesday, yearly], 0, 120).jobs).toBe(4);
    expect(peakOtherJobs([monday, tuesday, yearly], 0, 120, true).jobs).toBe(24);
  });

  it('packs a shard tail from its longest lanes', () => {
    expect(lptMakespan([10, 10, 10, 10, 10, 10, 10, 10, 10], 8)).toBe(20);
    const packed = packShards(
      Array.from({ length: 9 }, () => ({ state: 'NC', laneSeconds: 600 })),
      330,
    );
    expect(packed.shards).toBe(1);
    expect(packed.ideal_shard_hours).toBeCloseTo(675 / 3600, 2);
    expect(packed.shard_hours).toBeCloseTo(1200 / 3600, 2);
  });

  it('keeps every host in one shard under the first state that lists it', () => {
    const report = sizeCrawl(
      input([site('WA', 'shared.example.gov'), site('NC', 'shared.example.gov')]),
    );
    expect(report.inputs.hosts).toBe(1);
    expect(report.shards.at_stage_budget.shards).toBe(1);
  });

  it('leaves bucket growth unknown without measured sizes', () => {
    const report = sizeCrawl(input(thousandSites()));
    expect(report.bucket.bytes_per_day).toBeNull();
    expect(report.bucket.changed_share).toBe(0.05);
    expect(report.bucket.changed_share_measured).toBe(false);
  });

  it('matches the schedules and timeouts of the workflow files', () => {
    expect(SHARD_BUDGET_MINUTES).toBe(140);
    expect(SHARD_JOB_TIMEOUT_MINUTES).toBe(150);
    expect(REQUEST_SECONDS).toBeCloseTo(2.59, 6);
    for (const job of SCHEDULED_JOBS.filter((entry) => entry.exists)) {
      const text = readFileSync(join(repoRoot(), '.github', 'workflows', job.file), 'utf8');
      expect(text, job.file).toContain(`'${job.cron}'`);
    }
    const crawl = readFileSync(join(repoRoot(), '.github/workflows/pipeline-crawl.yml'), 'utf8');
    expect(crawl).toContain('timeout-minutes: 360');
    expect(crawl).toContain('max-parallel: 20');
    const daily = readFileSync(
      join(repoRoot(), '.github/workflows/pipeline-crawl-daily.yml'),
      'utf8',
    );
    expect(daily).toContain(`timeout-minutes: ${String(SHARD_JOB_TIMEOUT_MINUTES)}`);
  });
});

function at(hours: number, minutes: number): number {
  return hours * 60 + minutes;
}
