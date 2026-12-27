// The national daily crawl's sizing (D-945 item 2): requests a day, the load on each host,
// shard-hours, the account's concurrent jobs beside the other scheduled workflows, runner minutes
// and bucket growth. `sizeCrawl` is pure; `gatherSizingInput` reads the pipeline's home and makes
// no request to any host.
import { BJurisdictionSchema } from '@citizenrun/shared';
import { MAX_FETCHES_PER_JURISDICTION, registrableDomain } from '../crawlers/discover.ts';
import { readPageIndex } from '../crawlers/page-index.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { bucketKeyParts, bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

/** 08 7.1 rule 3: requests to one host in one UTC day, every process together. */
export const HOST_DAILY_CAP = 2000;
/** 08 7.1 rule 3: the daily crawl's share of a host's day, robots.txt included. */
export const CRAWL_DAILY_HOST_BUDGET = 1500;
/** PIPE-page-selection: the watch list of one site. */
export const WATCH_LIST_CAP = 12;
/** PIPE-page-selection: discovery runs for a site once a week, at most the stage 6 fetch limit. */
export const DISCOVERY_FETCHES = MAX_FETCHES_PER_JURISDICTION;
export const DISCOVERY_PERIOD_DAYS = 7;
/** 08 7.1 rule 3: hosts in flight per process and the spacing between request starts. */
export const HOSTS_IN_FLIGHT = 8;
export const HOST_SPACING_SECONDS = 2;
/**
 * Measured: a request holds its host's lane this long beyond the 2 s spacing (rule 3(d) frees the
 * lock 2 s after the request ends). Three states' discovery day: 21,530 requests in 116.1
 * shard-minutes, 3.09 requests a second at 8 hosts in flight, so 2.59 s a request.
 */
export const REQUEST_LATENCY_SECONDS = 0.59;
/** The seconds one request holds its host's lane. */
export const REQUEST_SECONDS = HOST_SPACING_SECONDS + REQUEST_LATENCY_SECONDS;
/**
 * Measured: the requests a site takes on its discovery day besides robots.txt (the walk of at most
 * 30 pages, its redirects, the yearly terms screen and the checks discovery does not answer):
 * 20,694 for 830 sites, 24.9 a site, rounded up. Links that leave the site's bounds are no longer
 * followed, which takes about 3% off that count.
 */
export const DISCOVERY_DAY_REQUESTS = 25;
/** Measured: watched pages a site after its first discovery, 1,520 for 830 sites (median 1). */
export const WATCHED_PAGES_PER_SITE = 1.83;
/** Measured: the mean body of a page the crawl fetched, 5.10 GB for 19,142 bodies. */
export const RAW_BODY_BYTES = 266_000;
/** Measured: the mean stored text (gzip) of a new page, 2.0 MB for 1,261 texts. */
export const TEXT_BYTES = 1_600;
/** The time budget of one shard inside the job's 150-minute limit. */
export const SHARD_BUDGET_MINUTES = 140;
export const SHARD_JOB_TIMEOUT_MINUTES = 150;
/** The `plan` job before the matrix, at its timeout as every plan job of 11.2. */
export const PLAN_JOB_MINUTES = 15;
/** 11.2: the daily crawl's cron, `17 4 * * *`, and the end of its shard window, 06:52 UTC. */
export const CRAWL_START_MINUTE = 4 * 60 + 17;
export const CRAWL_WINDOW_END_MINUTE = CRAWL_START_MINUTE + PLAN_JOB_MINUTES + SHARD_BUDGET_MINUTES;
/** GitHub Actions, standard hosted runners, Free plan (read on docs.github.com). */
export const ACTIONS_CONCURRENT_JOBS_FREE = 20;
export const CONCURRENCY_MARGIN = 2;
export const MAX_PARALLEL_CAP = 12;
export const ACTIONS_JOB_LIMIT_MINUTES = 360;
export const ACTIONS_MATRIX_LIMIT = 256;
export const ACTIONS_RUN_LIMIT_DAYS = 35;
/** PIPE-bucket-layout: change events are kept 400 days; housekeeping deletes unreferenced cache objects after 400. */
export const RETENTION_DAYS = 400;
/** The changed share when stage 6 has no measured one. */
export const DEFAULT_CHANGED_SHARE = 0.05;
/** One gzipped `ChangeEvent` line (a planning bound: about 600 bytes of JSON before gzip). */
export const CHANGE_EVENT_BYTES = 300;
/**
 * The share of watched pages whose raw body is kept (PIPE-bucket-layout: a non-`site` page, when its
 * text is new or changed). Measured: 452 of 1,520 watched pages are minutes, agendas, notices,
 * calendars, rosters, candidate lists, finance or roll-call pages.
 */
export const NON_SITE_SHARE = 452 / 1520;
/** Stage 6 (PIPE-wf-crawl) crawls each state once a week and leaves 500 of a host's day. */
export const STAGE6_HOST_SHARE = HOST_DAILY_CAP - CRAWL_DAILY_HOST_BUDGET;

export const CRAWL_CATEGORIES = [
  'unit',
  'election_authority',
  'legislature',
  'court',
  'party',
  'finance_agency',
  'other_public',
  'governing_body',
] as const;
export type CrawlCategory = (typeof CRAWL_CATEGORIES)[number];

/** The registries' expected size before their files list them (planning bounds). */
export type RegistryBound = {
  readonly category: CrawlCategory;
  readonly label: string;
  readonly sites: number | null;
};

export const REGISTRY_BOUNDS: readonly RegistryBound[] = Object.freeze([
  { category: 'election_authority', label: 'state election offices', sites: 51 },
  {
    category: 'election_authority',
    label: 'county and local election offices (counties and county-equivalents)',
    sites: 3144,
  },
  { category: 'legislature', label: 'state legislatures', sites: 51 },
  {
    category: 'court',
    label: 'state judiciary sites and trial courts with elected judges',
    sites: 3200,
  },
  { category: 'party', label: 'major and recognised minor party organisations', sites: 400 },
  { category: 'finance_agency', label: 'state campaign-finance agencies and the FEC', sites: 52 },
  { category: 'other_public', label: 'other free public sources', sites: null },
]);

export type Recurrence =
  | { readonly kind: 'hourly' }
  | { readonly kind: 'daily' }
  /** Monday 0, as PIPE-wf-crawl counts weekdays. */
  | { readonly kind: 'weekly'; readonly weekday: number }
  /** The 1st of the month. */
  | { readonly kind: 'monthly' }
  | { readonly kind: 'yearly'; readonly date: string };

/** One job (or matrix) of another scheduled workflow, at its timeout: the longest it can hold runners. */
export type ScheduledJob = {
  readonly file: string;
  readonly job: string;
  readonly cron: string;
  /** Minutes after 00:00 UTC when the job can start (after the jobs it needs, at their timeouts). */
  readonly startMinute: number;
  readonly durationMinutes: number;
  /** Runners it holds at once: 1, or a matrix's `max-parallel`. */
  readonly jobs: number;
  readonly recurrence: Recurrence;
  /** False for a workflow a later milestone writes (its contract's schedule). */
  readonly exists: boolean;
};

function at(hours: number, minutes: number): number {
  return hours * 60 + minutes;
}

/**
 * The scheduled workflows whose runs can hold runners during the daily crawl window (11.2 and
 * 12b 8.2 and 8.3), each job at its `timeout-minutes`. Push-triggered workflows
 * (`ci.yml`, `eas.yml`, `railway-config.yml`) are not scheduled; the margin of 2 is theirs.
 */
export const SCHEDULED_JOBS: readonly ScheduledJob[] = Object.freeze([
  {
    file: 'pipeline-ai-collect.yml',
    job: 'ai-collect',
    cron: '17 * * * *',
    startMinute: 17,
    durationMinutes: 50,
    jobs: 1,
    recurrence: { kind: 'hourly' },
    exists: true,
  },
  {
    file: 'pipeline-filings.yml',
    job: 'filings',
    cron: '29 * * * *',
    startMinute: 29,
    durationMinutes: 90,
    jobs: 1,
    recurrence: { kind: 'hourly' },
    exists: true,
  },
  {
    file: 'pipeline-base.yml',
    job: 'coops',
    cron: '13 4 1 * *',
    startMinute: at(4, 13),
    durationMinutes: 300,
    jobs: 1,
    recurrence: { kind: 'monthly' },
    exists: true,
  },
  {
    file: 'pipeline-base.yml',
    job: 'known',
    cron: '41 5 * * *',
    startMinute: at(5, 41),
    durationMinutes: 180,
    jobs: 1,
    recurrence: { kind: 'daily' },
    exists: true,
  },
  {
    file: 'pipeline-base.yml',
    job: 'housekeeping',
    cron: '41 5 * * *',
    startMinute: at(5, 41),
    durationMinutes: 60,
    jobs: 1,
    recurrence: { kind: 'weekly', weekday: 0 },
    exists: true,
  },
  {
    file: 'pipeline-base.yml',
    job: 'people',
    cron: '41 5 * * *',
    startMinute: at(5, 41) + 180,
    durationMinutes: 300,
    jobs: 1,
    recurrence: { kind: 'daily' },
    exists: true,
  },
  {
    file: 'pipeline-base.yml',
    job: 'plan',
    cron: '23 6 20 10 *',
    startMinute: at(6, 23),
    durationMinutes: 15,
    jobs: 1,
    recurrence: { kind: 'yearly', date: '10-20' },
    exists: true,
  },
  {
    file: 'pipeline-base.yml',
    job: 'base',
    cron: '23 6 20 10 *',
    startMinute: at(6, 23) + 15,
    durationMinutes: 360,
    jobs: 20,
    recurrence: { kind: 'yearly', date: '10-20' },
    exists: true,
  },
  {
    file: 'pipeline-snapshots.yml',
    job: 'snapshots',
    cron: '53 5 * * *',
    startMinute: at(5, 53),
    durationMinutes: 120,
    jobs: 1,
    recurrence: { kind: 'daily' },
    exists: true,
  },
  {
    file: 'pipeline-crawl.yml',
    job: 'plan',
    cron: '11 6 * * *',
    startMinute: at(6, 11),
    durationMinutes: 15,
    jobs: 1,
    recurrence: { kind: 'daily' },
    exists: true,
  },
  {
    file: 'pipeline-crawl.yml',
    job: 'crawl',
    cron: '11 6 * * *',
    startMinute: at(6, 11) + 15,
    durationMinutes: 360,
    jobs: 20,
    recurrence: { kind: 'daily' },
    exists: true,
  },
  {
    file: 'pipeline-records.yml',
    job: 'reports-pull, congress, promote',
    cron: '11 7 * * *',
    startMinute: at(7, 11),
    durationMinutes: 360,
    jobs: 1,
    recurrence: { kind: 'daily' },
    exists: false,
  },
  ...(
    [
      ['verify', 45],
      ['migration-compat', 45],
      ['bucket-smoke', 10],
      ['maestro-android', 60],
      ['pipeline-tests', 30],
      ['map-glyphs', 5],
    ] as const
  ).map(([job, durationMinutes]) => ({
    file: 'nightly.yml',
    job,
    cron: '17 7 * * *',
    startMinute: at(7, 17),
    durationMinutes,
    jobs: 1,
    recurrence: { kind: 'daily' } as const,
    exists: true,
  })),
  {
    file: 'railway-drift.yml',
    job: 'drift-staging',
    cron: '19 7 * * 1',
    startMinute: at(7, 19),
    durationMinutes: 15,
    jobs: 1,
    recurrence: { kind: 'weekly', weekday: 0 },
    exists: true,
  },
  {
    file: 'pipeline-records.yml',
    job: 'states',
    cron: '19 8 * * 3',
    startMinute: at(8, 19),
    durationMinutes: 360,
    jobs: 5,
    recurrence: { kind: 'weekly', weekday: 2 },
    exists: false,
  },
  {
    file: 'pipeline-bundle.yml',
    job: 'bundle',
    cron: '7 9 * * *',
    startMinute: at(9, 7),
    durationMinutes: 240,
    jobs: 1,
    recurrence: { kind: 'daily' },
    exists: true,
  },
  {
    file: 'pipeline-records.yml',
    job: 'local',
    cron: '29 9 * * 6',
    startMinute: at(9, 29),
    durationMinutes: 360,
    jobs: 1,
    recurrence: { kind: 'weekly', weekday: 5 },
    exists: false,
  },
]);

/** One site the daily crawl would check. */
export type SizingSite = {
  readonly state: string;
  readonly host: string;
  readonly category: CrawlCategory;
  /** Watched pages; null takes the input's `watchedPagesPerSite`. */
  readonly watchedPages: number | null;
  /** A planning bound (a registry not listed yet), not a site read on a list. */
  readonly bound: boolean;
};

export type Spread = { readonly median: number; readonly p95: number; readonly mean: number };

/** What stage 6's page indices measured. */
export type PageMeasure = {
  readonly states: number;
  readonly sites: number;
  readonly pages: number;
  readonly pagesPerSiteMedian: number | null;
  readonly pdfShare: number | null;
  readonly notModifiedShare: number | null;
  readonly bodyBytes: Spread | null;
  readonly textBytes: Spread | null;
};

export type SizingInput = {
  readonly measuredOn: string;
  readonly sites: readonly SizingSite[];
  readonly unitsTotal: number | null;
  readonly statesWithUnits: number;
  readonly registrableDomains: number | null;
  readonly watchedPagesPerSite: number;
  readonly shardBudgetMinutes: number;
  /** Added to the 2 s spacing per request: rule 3(d) frees a host's lock 2 s after the request ends. */
  readonly requestLatencySeconds: number;
  readonly concurrencyLimit: number;
  readonly scheduledJobs: readonly ScheduledJob[];
  readonly pages: PageMeasure | null;
  /** Stage 6's measured share of changed texts between runs; null takes 5%. */
  readonly changedShare: number | null;
  /** The daily crawl's measured body and text sizes; absent takes stage 6's page sizes. */
  readonly measuredBytes?: { readonly raw: number; readonly text: number } | null;
};

export type HostLoad = {
  readonly host: string;
  readonly sites: number;
  readonly watched_pages: number;
  readonly requests_per_day: number;
  readonly over_budget: boolean;
  /** Days to check every watched page of the host within the budget. */
  readonly days_to_cover: number;
};

export type Schedule = {
  readonly concurrency_limit: number;
  readonly max_parallel: number;
  readonly shard_budget_minutes: number;
  /** The most runners the other scheduled jobs hold while the shards run, on the worst day. */
  readonly peak_other_jobs: number;
  readonly peak_total_jobs: number;
  readonly capacity_shard_hours: number;
  readonly matrix_ends_utc: string | null;
  readonly days_to_cover: number | null;
};

export type ShardPacking = {
  readonly budget_minutes: number;
  readonly shards: number;
  readonly shard_hours: number;
  readonly ideal_shard_hours: number;
  readonly tail_shard_hours: number;
  readonly longest_shard_minutes: number;
  readonly smallest_shard_minutes: number;
};

export type LimitCheck = {
  readonly limit: string;
  readonly value: string;
  readonly crawl: string;
  readonly fits: boolean;
};

export type SizingReport = {
  readonly measured_on: string;
  readonly inputs: {
    readonly units_total: number | null;
    readonly units_with_website: number;
    readonly states_with_units: number;
    readonly unit_hosts: number;
    readonly unit_registrable_domains: number | null;
    readonly registry_sites_bound: number;
    readonly registry_bounds: readonly {
      category: CrawlCategory;
      label: string;
      sites: number | null;
    }[];
    readonly sites: number;
    readonly hosts: number;
    readonly sites_by_category: Readonly<Record<string, number>>;
    readonly watched_pages_per_site: number;
    readonly stage6_pages: {
      readonly states: number;
      readonly sites: number;
      readonly pages: number;
      readonly pages_per_site_median: number | null;
      readonly pdf_share: number | null;
      readonly not_modified_share: number | null;
      readonly body_bytes: Spread | null;
      readonly text_bytes: Spread | null;
    } | null;
  };
  readonly requests: {
    readonly per_day: number;
    readonly watched_per_day: number;
    readonly discovery_per_day: number;
    readonly robots_per_day: number;
    readonly within_budget_per_day: number;
    readonly pages_watched: number;
  };
  readonly per_host: {
    readonly budget: number;
    readonly max: number;
    readonly p99: number;
    readonly median: number;
    readonly over_budget: readonly HostLoad[];
    readonly stage6_hosts_over_share: number;
    readonly stage6_share: number;
  };
  readonly throughput: {
    readonly hosts_in_flight: number;
    readonly spacing_seconds: number;
    readonly latency_seconds: number;
    readonly requests_per_second: number;
  };
  readonly shards: {
    readonly at_stage_budget: ShardPacking;
    readonly at_chosen_budget: ShardPacking | null;
    readonly latency_1s_shard_hours: number;
  };
  readonly concurrency: {
    readonly crawl_start_utc: string;
    readonly window_end_utc: string;
    readonly margin: number;
    readonly max_parallel_cap: number;
    readonly worst_day_peak_other_full_window: number;
    readonly worst_day_peak_other_at_utc: string;
    readonly yearly_day_peak_other_full_window: number;
    readonly full_window: Schedule;
    readonly chosen: Schedule;
    readonly with_limit: readonly Schedule[];
    readonly jobs_in_window: readonly {
      file: string;
      job: string;
      cron: string;
      start_utc: string;
      end_utc: string;
      jobs: number;
      recurrence: string;
      exists: boolean;
    }[];
  };
  readonly decisions: {
    readonly max_shards: number;
    readonly max_parallel: number;
    readonly shard_budget_minutes: number;
    readonly days_to_cover: number;
    readonly host_budget: number;
    readonly crawl_capacity_needed: boolean;
  };
  readonly runner_minutes_per_day: {
    readonly shards: number;
    readonly plan: number;
    readonly total: number;
  };
  readonly bucket: {
    readonly changed_share: number;
    readonly changed_share_measured: boolean;
    readonly pages_checked_per_day: number;
    readonly changed_pages_per_day: number;
    readonly bytes_per_day: number | null;
    readonly bytes_400_days: number | null;
    readonly text_bytes_per_day: number | null;
    readonly raw_bytes_per_day: number | null;
    readonly event_bytes_per_day: number;
  };
  readonly limits: readonly LimitCheck[];
};

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The value at fraction `q` of the sorted list (nearest rank); null when empty. */
export function quantile(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) {
    return null;
  }
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length)));
  return sorted[rank - 1] ?? null;
}

export function spreadOf(values: readonly number[]): Spread | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    median: quantile(sorted, 0.5) ?? 0,
    p95: quantile(sorted, 0.95) ?? 0,
    mean: Math.round(sum / sorted.length),
  };
}

export function clock(minute: number): string {
  const day = ((minute % 1440) + 1440) % 1440;
  const hours = Math.floor(day / 60);
  const minutes = day % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Shards for `shardHours` of work at `budgetMinutes` each. */
export function shardsForBudget(shardHours: number, budgetMinutes: number): number {
  return Math.ceil((shardHours * 60) / budgetMinutes - 1e-9);
}

/** Days in which every site is checked once, when one day holds `maxParallel` shards of `windowMinutes`. */
export function daysToCover(
  shardHours: number,
  maxParallel: number,
  windowMinutes: number,
): number {
  if (maxParallel <= 0 || windowMinutes <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(1, Math.ceil((shardHours * 60) / (maxParallel * windowMinutes) - 1e-9));
}

/** Requests one host takes in a day: its watched pages, its sites' discovery share and robots.txt. */
export function hostRequests(watchedPages: number, sites: number): number {
  return watchedPages + (sites * DISCOVERY_DAY_REQUESTS) / DISCOVERY_PERIOD_DAYS + 1;
}

/** The longest lane when `times` run on `lanes` lanes, longest first (LPT). */
export function lptMakespan(times: readonly number[], lanes: number): number {
  const sorted = [...times].sort((a, b) => b - a);
  const load = new Array<number>(Math.max(1, lanes)).fill(0);
  for (const time of sorted) {
    let least = 0;
    for (let lane = 1; lane < load.length; lane += 1) {
      if ((load[lane] ?? 0) < (load[least] ?? 0)) {
        least = lane;
      }
    }
    load[least] = (load[least] ?? 0) + time;
  }
  return Math.max(...load);
}

function occurs(job: ScheduledJob, weekday: number, yearly: boolean): boolean {
  switch (job.recurrence.kind) {
    case 'hourly':
    case 'daily':
    case 'monthly':
      return true;
    case 'weekly':
      return job.recurrence.weekday === weekday;
    case 'yearly':
      return yearly;
  }
}

/** True when a run of `job` (that day's, or the day before's) holds runners at minute `t`. */
function activeAt(job: ScheduledJob, t: number): boolean {
  const starts: number[] = [];
  if (job.recurrence.kind === 'hourly') {
    for (let hour = -6; hour < 24; hour += 1) {
      starts.push(hour * 60 + job.startMinute);
    }
  } else {
    starts.push(job.startMinute, job.startMinute - 1440);
  }
  return starts.some((start) => start <= t && t < start + job.durationMinutes);
}

/**
 * The most runners the other jobs hold at one minute of [from, to), on the worst weekday with the
 * 1st of the month on it (and, with `yearly`, the yearly day too), and the minute it happens.
 */
export function peakOtherJobs(
  jobs: readonly ScheduledJob[],
  from: number,
  to: number,
  yearly = false,
): { jobs: number; minute: number } {
  let best = { jobs: 0, minute: from };
  for (let weekday = 0; weekday < 7; weekday += 1) {
    const today = jobs.filter((job) => occurs(job, weekday, yearly));
    for (let t = from; t < to; t += 1) {
      const held = today.reduce((total, job) => total + (activeAt(job, t) ? job.jobs : 0), 0);
      if (held > best.jobs) {
        best = { jobs: held, minute: t };
      }
    }
  }
  return best;
}

/**
 * The matrix's `max-parallel` and the shards' time budget that give the most shard-minutes a day
 * while the crawl's shards and every other scheduled job together hold at most `limit - margin`
 * runners at every minute the shards run, on the worst day. Ties go to more shards.
 */
export function chooseSchedule(opts: {
  readonly jobs: readonly ScheduledJob[];
  readonly limit: number;
  readonly margin: number;
  readonly cap: number;
  readonly maxBudgetMinutes: number;
  readonly shardHours: number;
}): Schedule {
  const matrixStart = CRAWL_START_MINUTE + PLAN_JOB_MINUTES;
  const ceiling = opts.limit - opts.margin;
  // The other jobs' peak from the matrix's start to each minute after it.
  const peaks: number[] = [];
  let running = 0;
  for (let minute = 0; minute < opts.maxBudgetMinutes; minute += 1) {
    const t = matrixStart + minute;
    running = Math.max(running, peakOtherJobs(opts.jobs, t, t + 1).jobs);
    peaks.push(running);
  }
  let best = { parallel: 0, budget: 0, peak: peaks[0] ?? 0 };
  for (let parallel = opts.cap; parallel >= 1; parallel -= 1) {
    let budget = 0;
    while (budget < peaks.length && parallel + (peaks[budget] ?? 0) <= ceiling) {
      budget += 1;
    }
    if (budget > 0 && parallel * budget > best.parallel * best.budget) {
      best = { parallel, budget, peak: peaks[budget - 1] ?? 0 };
    }
  }
  return scheduleOf(opts.limit, best.parallel, best.budget, best.peak, opts.shardHours);
}

function scheduleOf(
  limit: number,
  parallel: number,
  budget: number,
  peak: number,
  shardHours: number,
): Schedule {
  const days = daysToCover(shardHours, parallel, budget);
  return {
    concurrency_limit: limit,
    max_parallel: parallel,
    shard_budget_minutes: budget,
    peak_other_jobs: peak,
    peak_total_jobs: peak + parallel,
    capacity_shard_hours: round2((parallel * budget) / 60),
    matrix_ends_utc: parallel === 0 ? null : clock(CRAWL_START_MINUTE + PLAN_JOB_MINUTES + budget),
    days_to_cover: Number.isFinite(days) ? days : null,
  };
}

/** The full-window rule: shards of `budget` minutes from 04:32 and the most that keep the overlap under the ceiling. */
function fullWindowSchedule(
  jobs: readonly ScheduledJob[],
  limit: number,
  budget: number,
  shardHours: number,
): Schedule {
  const matrixStart = CRAWL_START_MINUTE + PLAN_JOB_MINUTES;
  const peak = peakOtherJobs(jobs, matrixStart, matrixStart + budget).jobs;
  const parallel = Math.max(0, Math.min(MAX_PARALLEL_CAP, limit - CONCURRENCY_MARGIN - peak));
  return scheduleOf(limit, parallel, parallel === 0 ? 0 : budget, peak, shardHours);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

type HostEntry = { host: string; state: string; sites: number; watched: number; requests: number };

/** Each host once, under the first state in code order whose sites name it (R3). */
function hostEntries(input: SizingInput): HostEntry[] {
  const byHost = new Map<string, HostEntry>();
  const sites = [...input.sites].sort((a, b) => byString(a.state, b.state));
  for (const site of sites) {
    const watched = Math.min(WATCH_LIST_CAP, site.watchedPages ?? input.watchedPagesPerSite);
    const entry = byHost.get(site.host);
    if (entry === undefined) {
      byHost.set(site.host, {
        host: site.host,
        state: site.state,
        sites: 1,
        watched,
        requests: 0,
      });
    } else {
      entry.sites += 1;
      entry.watched += watched;
    }
  }
  const out = [...byHost.values()];
  for (const entry of out) {
    entry.requests = hostRequests(entry.watched, entry.sites);
  }
  return out;
}

/**
 * Packs the hosts into shards of `budgetMinutes`: each state's hosts split into as few balanced
 * groups as its lane time needs, the groups packed first-fit by size, and each shard's time the
 * longest of its eight lanes (the tail).
 */
export function packShards(
  hosts: readonly { state: string; laneSeconds: number }[],
  budgetMinutes: number,
): ShardPacking {
  const capacity = HOSTS_IN_FLIGHT * budgetMinutes * 60;
  const byState = new Map<string, number[]>();
  for (const host of hosts) {
    const list = byState.get(host.state) ?? [];
    list.push(host.laneSeconds);
    byState.set(host.state, list);
  }
  const groups: number[][] = [];
  for (const state of [...byState.keys()].sort(byString)) {
    const times = (byState.get(state) ?? []).sort((a, b) => b - a);
    const total = times.reduce((sum, time) => sum + time, 0);
    const count = Math.max(1, Math.ceil(total / capacity - 1e-9));
    const split = Array.from({ length: count }, () => ({ sum: 0, times: [] as number[] }));
    for (const time of times) {
      const least = split.reduce((a, b) => (b.sum < a.sum ? b : a));
      least.sum += time;
      least.times.push(time);
    }
    appendAll(
      groups,
      split.map((group) => group.times),
    );
  }
  const sumOf = (times: readonly number[]): number => times.reduce((sum, time) => sum + time, 0);
  groups.sort((a, b) => sumOf(b) - sumOf(a));
  const bins: { sum: number; times: number[] }[] = [];
  for (const group of groups) {
    const size = sumOf(group);
    const bin = bins.find((candidate) => candidate.sum + size <= capacity);
    if (bin === undefined) {
      bins.push({ sum: size, times: [...group] });
    } else {
      bin.sum += size;
      appendAll(bin.times, group);
    }
  }
  const spans = bins.map((bin) => lptMakespan(bin.times, HOSTS_IN_FLIGHT));
  const shardSeconds = spans.reduce((sum, span) => sum + span, 0);
  const ideal = hosts.reduce((sum, host) => sum + host.laneSeconds, 0) / HOSTS_IN_FLIGHT;
  return {
    budget_minutes: budgetMinutes,
    shards: bins.length,
    shard_hours: round2(shardSeconds / 3600),
    ideal_shard_hours: round2(ideal / 3600),
    tail_shard_hours: round2((shardSeconds - ideal) / 3600),
    longest_shard_minutes: spans.length === 0 ? 0 : Math.ceil(Math.max(...spans) / 60),
    smallest_shard_minutes: spans.length === 0 ? 0 : Math.ceil(Math.min(...spans) / 60),
  };
}

function recurrenceText(recurrence: Recurrence): string {
  switch (recurrence.kind) {
    case 'hourly':
      return 'hourly';
    case 'daily':
      return 'daily';
    case 'monthly':
      return 'monthly, the 1st';
    case 'weekly':
      return `weekly, ${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][recurrence.weekday] ?? '?'}`;
    case 'yearly':
      return `yearly, ${recurrence.date}`;
  }
}

/** The sizing model. Pure. */
export function sizeCrawl(input: SizingInput): SizingReport {
  const hosts = hostEntries(input);
  const units = input.sites.filter((site) => site.category === 'unit');
  const unitHosts = new Set(units.map((site) => site.host));
  const sitesByCategory: Record<string, number> = {};
  for (const category of CRAWL_CATEGORIES) {
    sitesByCategory[category] = input.sites.filter((site) => site.category === category).length;
  }
  const pagesWatched = hosts.reduce((sum, host) => sum + host.watched, 0);
  const discovery = (input.sites.length * DISCOVERY_DAY_REQUESTS) / DISCOVERY_PERIOD_DAYS;
  const perDay = Math.ceil(pagesWatched + discovery + hosts.length - 1e-9);
  const within = hosts.reduce(
    (sum, host) => sum + Math.min(CRAWL_DAILY_HOST_BUDGET, host.requests),
    0,
  );
  const requestsSorted = hosts.map((host) => host.requests).sort((a, b) => a - b);
  const overBudget: HostLoad[] = hosts
    .filter((host) => host.requests > CRAWL_DAILY_HOST_BUDGET)
    .sort((a, b) => b.requests - a.requests || byString(a.host, b.host))
    .map((host) => ({
      host: host.host,
      sites: host.sites,
      watched_pages: host.watched,
      requests_per_day: Math.ceil(host.requests),
      over_budget: true,
      days_to_cover: Math.ceil(host.requests / CRAWL_DAILY_HOST_BUDGET),
    }));
  // Stage 6's weekly run of a state fetches up to 30 pages a site on one day.
  const stage6Over = hosts.filter(
    (host) => host.sites * DISCOVERY_FETCHES + 1 > STAGE6_HOST_SHARE,
  ).length;

  const secondsPerRequest = HOST_SPACING_SECONDS + input.requestLatencySeconds;
  const lanes = (latency: number) =>
    hosts.map((host) => ({
      state: host.state,
      laneSeconds:
        Math.min(CRAWL_DAILY_HOST_BUDGET, Math.ceil(host.requests)) *
        (HOST_SPACING_SECONDS + latency),
    }));
  const atStage = packShards(lanes(input.requestLatencySeconds), SHARD_BUDGET_MINUTES);
  const withLatency = packShards(lanes(1), SHARD_BUDGET_MINUTES);

  const matrixStart = CRAWL_START_MINUTE + PLAN_JOB_MINUTES;
  const fullPeak = peakOtherJobs(input.scheduledJobs, matrixStart, CRAWL_WINDOW_END_MINUTE);
  const yearlyPeak = peakOtherJobs(input.scheduledJobs, matrixStart, CRAWL_WINDOW_END_MINUTE, true);
  const full = fullWindowSchedule(
    input.scheduledJobs,
    input.concurrencyLimit,
    input.shardBudgetMinutes,
    atStage.shard_hours,
  );
  const scheduleAt = (limit: number): Schedule => {
    const candidate = chooseSchedule({
      jobs: input.scheduledJobs,
      limit,
      margin: CONCURRENCY_MARGIN,
      cap: MAX_PARALLEL_CAP,
      maxBudgetMinutes: input.shardBudgetMinutes,
      shardHours: atStage.shard_hours,
    });
    if (candidate.shard_budget_minutes === 0) {
      return candidate;
    }
    // Shard-hours at the chosen budget carry their own tail.
    const packed = packShards(lanes(input.requestLatencySeconds), candidate.shard_budget_minutes);
    return scheduleOf(
      limit,
      candidate.max_parallel,
      candidate.shard_budget_minutes,
      candidate.peak_other_jobs,
      packed.shard_hours,
    );
  };
  const chosen = scheduleAt(input.concurrencyLimit);
  const atChosen =
    chosen.shard_budget_minutes === 0
      ? null
      : packShards(lanes(input.requestLatencySeconds), chosen.shard_budget_minutes);
  const days = chosen.days_to_cover ?? 0;
  // Within the limits means every site checked every day with the margin kept at every minute.
  const capacityNeeded = days !== 1;

  const changedShare = input.changedShare ?? DEFAULT_CHANGED_SHARE;
  const pagesChecked = days > 0 ? Math.ceil(pagesWatched / days) : 0;
  const changed = Math.ceil(pagesChecked * changedShare);
  const textMean = input.measuredBytes?.text ?? input.pages?.textBytes?.mean ?? null;
  const rawMean = input.measuredBytes?.raw ?? input.pages?.bodyBytes?.mean ?? null;
  const textPerDay = textMean === null ? null : changed * textMean;
  const rawPerDay = rawMean === null ? null : Math.round(changed * NON_SITE_SHARE * rawMean);
  const eventPerDay = changed * CHANGE_EVENT_BYTES;
  const bytesPerDay =
    textPerDay === null || rawPerDay === null ? null : textPerDay + rawPerDay + eventPerDay;

  const shardMinutes = Math.min(
    Math.ceil((atChosen?.shard_hours ?? 0) * 60),
    chosen.max_parallel * chosen.shard_budget_minutes,
  );
  const runnerTotal = shardMinutes + PLAN_JOB_MINUTES;

  const limits: LimitCheck[] = [
    {
      limit: 'concurrent jobs (Free plan, standard hosted runners)',
      value: String(input.concurrencyLimit),
      crawl: `${String(full.max_parallel)} shards beside ${String(full.peak_other_jobs)} other jobs over the full window; ${String(chosen.max_parallel)} shards of ${String(chosen.shard_budget_minutes)} minutes beside ${String(chosen.peak_other_jobs)} within the margin`,
      fits: !capacityNeeded,
    },
    {
      limit: 'job execution time',
      value: `${String(ACTIONS_JOB_LIMIT_MINUTES)} minutes`,
      crawl: `timeout-minutes ${String(SHARD_JOB_TIMEOUT_MINUTES)}, shard budget ${String(Math.max(chosen.shard_budget_minutes, 0))} minutes`,
      // The job timeout (150) is under the 360-minute limit; the shard budget stays inside it.
      fits: chosen.shard_budget_minutes <= SHARD_JOB_TIMEOUT_MINUTES,
    },
    {
      limit: 'matrix jobs per workflow run',
      value: String(ACTIONS_MATRIX_LIMIT),
      crawl: `${String(chosen.max_parallel)} shards a run`,
      fits: chosen.max_parallel <= ACTIONS_MATRIX_LIMIT,
    },
    {
      limit: 'workflow run time',
      value: `${String(ACTIONS_RUN_LIMIT_DAYS)} days`,
      crawl: 'under one day',
      fits: true,
    },
    {
      limit: 'job queue time (stated for self-hosted runners)',
      value: '24 hours',
      crawl: 'hosted runners only; a job over the concurrency limit waits for a runner',
      fits: true,
    },
  ];

  const window = (job: ScheduledJob): boolean =>
    job.recurrence.kind === 'hourly' ||
    (job.startMinute < CRAWL_WINDOW_END_MINUTE &&
      job.startMinute + job.durationMinutes > CRAWL_START_MINUTE);

  return {
    measured_on: input.measuredOn,
    inputs: {
      units_total: input.unitsTotal,
      units_with_website: units.length,
      states_with_units: input.statesWithUnits,
      unit_hosts: unitHosts.size,
      unit_registrable_domains: input.registrableDomains,
      registry_sites_bound: input.sites.filter((site) => site.bound).length,
      registry_bounds: REGISTRY_BOUNDS.map((bound) => ({ ...bound })),
      sites: input.sites.length,
      hosts: hosts.length,
      sites_by_category: sitesByCategory,
      watched_pages_per_site: input.watchedPagesPerSite,
      stage6_pages:
        input.pages === null
          ? null
          : {
              states: input.pages.states,
              sites: input.pages.sites,
              pages: input.pages.pages,
              pages_per_site_median: input.pages.pagesPerSiteMedian,
              pdf_share: input.pages.pdfShare,
              not_modified_share: input.pages.notModifiedShare,
              body_bytes: input.pages.bodyBytes,
              text_bytes: input.pages.textBytes,
            },
    },
    requests: {
      per_day: perDay,
      watched_per_day: pagesWatched,
      discovery_per_day: Math.ceil(discovery),
      robots_per_day: hosts.length,
      within_budget_per_day: Math.ceil(within),
      pages_watched: pagesWatched,
    },
    per_host: {
      budget: CRAWL_DAILY_HOST_BUDGET,
      max: Math.ceil(requestsSorted.at(-1) ?? 0),
      p99: Math.ceil(quantile(requestsSorted, 0.99) ?? 0),
      median: Math.ceil(quantile(requestsSorted, 0.5) ?? 0),
      over_budget: overBudget,
      stage6_hosts_over_share: stage6Over,
      stage6_share: STAGE6_HOST_SHARE,
    },
    throughput: {
      hosts_in_flight: HOSTS_IN_FLIGHT,
      spacing_seconds: HOST_SPACING_SECONDS,
      latency_seconds: input.requestLatencySeconds,
      requests_per_second: round2(HOSTS_IN_FLIGHT / secondsPerRequest),
    },
    shards: {
      at_stage_budget: atStage,
      at_chosen_budget: atChosen,
      latency_1s_shard_hours: withLatency.shard_hours,
    },
    concurrency: {
      crawl_start_utc: clock(CRAWL_START_MINUTE),
      window_end_utc: clock(CRAWL_WINDOW_END_MINUTE),
      margin: CONCURRENCY_MARGIN,
      max_parallel_cap: MAX_PARALLEL_CAP,
      worst_day_peak_other_full_window: fullPeak.jobs,
      worst_day_peak_other_at_utc: clock(fullPeak.minute),
      yearly_day_peak_other_full_window: yearlyPeak.jobs,
      full_window: full,
      chosen,
      with_limit: [40, 60].map((limit) => scheduleAt(limit)),
      jobs_in_window: input.scheduledJobs.filter(window).map((job) => ({
        file: job.file,
        job: job.job,
        cron: job.cron,
        start_utc: clock(job.startMinute),
        end_utc: clock(job.startMinute + job.durationMinutes),
        jobs: job.jobs,
        recurrence: recurrenceText(job.recurrence),
        exists: job.exists,
      })),
    },
    decisions: {
      max_shards: chosen.max_parallel,
      max_parallel: chosen.max_parallel,
      shard_budget_minutes: chosen.shard_budget_minutes,
      days_to_cover: days,
      host_budget: CRAWL_DAILY_HOST_BUDGET,
      crawl_capacity_needed: capacityNeeded,
    },
    runner_minutes_per_day: {
      shards: shardMinutes,
      plan: PLAN_JOB_MINUTES,
      total: runnerTotal,
    },
    bucket: {
      changed_share: changedShare,
      changed_share_measured: input.changedShare !== null,
      pages_checked_per_day: pagesChecked,
      changed_pages_per_day: changed,
      bytes_per_day: bytesPerDay,
      bytes_400_days: bytesPerDay === null ? null : bytesPerDay * RETENTION_DAYS,
      text_bytes_per_day: textPerDay,
      raw_bytes_per_day: rawPerDay,
      event_bytes_per_day: eventPerDay,
    },
    limits,
  };
}

/** Sites standing for the registries not listed yet: one host each, in `US` (a planning bound). */
export function registryBoundSites(): SizingSite[] {
  const sites: SizingSite[] = [];
  for (const bound of REGISTRY_BOUNDS) {
    for (let index = 0; index < (bound.sites ?? 0); index += 1) {
      sites.push({
        state: 'US',
        host: `${bound.category}-${String(sites.length)}.bound.invalid`,
        category: bound.category,
        watchedPages: null,
        bound: true,
      });
    }
  }
  return sites;
}

/** What stage 6's page indices measured, with body and text sizes from the cache listing. */
export function measurePages(
  rows: readonly PageIndexRow[],
  states: number,
  rawBytes: ReadonlyMap<string, number>,
  textBytes: ReadonlyMap<string, number>,
): PageMeasure {
  const perSite = new Map<string, number>();
  for (const row of rows) {
    perSite.set(row.jurisdiction_key, (perSite.get(row.jurisdiction_key) ?? 0) + 1);
  }
  const answered = rows.filter((row) => row.status !== null);
  const bodies = rows
    .map((row) => (row.raw_sha256 === null ? undefined : rawBytes.get(row.raw_sha256)))
    .filter((size): size is number => size !== undefined);
  const texts = rows
    .map((row) => (row.text_sha256 === null ? undefined : textBytes.get(row.text_sha256)))
    .filter((size): size is number => size !== undefined);
  const counts = [...perSite.values()].sort((a, b) => a - b);
  return {
    states,
    sites: perSite.size,
    pages: rows.length,
    pagesPerSiteMedian: quantile(counts, 0.5),
    pdfShare:
      rows.length === 0 ? null : round2(rows.filter((r) => r.kind === 'pdf').length / rows.length),
    notModifiedShare:
      answered.length === 0
        ? null
        : round2(answered.filter((row) => row.status === 304).length / answered.length),
    bodyBytes: spreadOf(bodies),
    textBytes: spreadOf(texts),
  };
}

/** Sizes of the cache objects under `prefix`, by their hash. */
async function cacheSizes(ctx: RunContext, prefix: string): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for await (const info of ctx.bucket.list(prefix)) {
    const hash = bucketKeyParts.cacheHash(info.key);
    if (hash !== null) {
      sizes.set(hash, info.size);
    }
  }
  return sizes;
}

/** The model's inputs, read from the pipeline's home: stage 1's units and stage 6's page indices. */
export async function gatherSizingInput(ctx: RunContext): Promise<SizingInput> {
  const sites: SizingSite[] = [];
  const domains = new Set<string>();
  let unitsTotal = 0;
  let statesWithUnits = 0;
  const indexRows: PageIndexRow[] = [];
  let indexStates = 0;
  const codes = PIPELINE_STATES.map((row) => row.code).sort(byString);
  for (const state of codes) {
    const rows = await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema);
    if (rows !== null) {
      statesWithUnits += 1;
      unitsTotal += rows.length;
      for (const row of rows) {
        if (row.website === null) {
          continue;
        }
        const host = new URL(row.website).hostname.toLowerCase();
        domains.add(registrableDomain(host));
        sites.push({ state, host, category: 'unit', watchedPages: null, bound: false });
      }
    }
    const index = await readPageIndex(ctx.bucket, state);
    if (index.size > 0) {
      indexStates += 1;
      appendAll(indexRows, index.values());
    }
  }
  appendAll(sites, registryBoundSites());
  const pages =
    indexRows.length === 0
      ? null
      : measurePages(
          indexRows,
          indexStates,
          await cacheSizes(ctx, bucketKeys.rawCachePrefix()),
          await cacheSizes(ctx, bucketKeys.textCachePrefix()),
        );
  return {
    measuredOn: ctx.today,
    sites,
    unitsTotal: statesWithUnits === 0 ? null : unitsTotal,
    statesWithUnits,
    registrableDomains: statesWithUnits === 0 ? null : domains.size,
    watchedPagesPerSite: WATCHED_PAGES_PER_SITE,
    shardBudgetMinutes: SHARD_BUDGET_MINUTES,
    requestLatencySeconds: REQUEST_LATENCY_SECONDS,
    concurrencyLimit: ACTIONS_CONCURRENT_JOBS_FREE,
    scheduledJobs: SCHEDULED_JOBS,
    pages,
    changedShare: null,
    measuredBytes: { raw: RAW_BODY_BYTES, text: TEXT_BYTES },
  };
}
