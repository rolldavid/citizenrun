// PIPE-ops-snapshot: `pnpm pipeline ops-snapshot [--dry-run]` (D-986). Reads only the home and the
// checkout (the host modes of D-1005 among them), never makes a request, and writes
// `reports/ops/<stamp>.json` then `reports/ops/latest.json`. A missing input gives its part null
// ("not known yet").
import { join } from 'node:path';
import {
  BLOCKER_KINDS,
  BundlePointerSchema,
  OPS_SNAPSHOT_MAX_BYTES,
  OpsSnapshotSchema,
  OwnerSavesIndexSchema,
  WorkflowJobAlarmsReportSchema,
} from '@citizenrun/shared';
import type { BlockerKind, OpsSnapshot, SourceFreshnessRow } from '@citizenrun/shared';
import { CoverageStatsSchema } from '../bundle/coverage.ts';
import type { CoverageStats } from '../bundle/coverage.ts';
import { SHARD_KEY } from '../crawl/change-events.ts';
import { CrawlPageSchema } from '../crawl/change.ts';
import { loadCrawlRegistries } from '../crawl/registry-schema.ts';
import { readCrawlReports } from '../crawl/report.ts';
import type { CrawlReport } from '../crawl/report.ts';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadOwnerSaves } from '../lib/data-files-owner-saves.ts';
import { loadSnapshotSources, loadSources } from '../lib/data-files.ts';
import { HostModesFileSchema } from '../lib/fetch/host-modes.ts';
import { HostRegistrySchema, readQueue } from '../lib/fetch/hosts.ts';
import type { HostRegistryFile } from '../lib/fetch/hosts.ts';
import type { HostModes } from '../lib/fetch/modes.ts';
import { FreshnessReportSchema } from '../lib/freshness.ts';
import type { FreshnessReport } from '../lib/freshness.ts';
import { NdjsonLineError, readNdjsonGz } from '../lib/ndjson.ts';
import { checkoutSha } from '../lib/run-record.ts';
import type { RunContext } from '../lib/runner.ts';
import { UNREACHABLE_FAILURES, buildBlockers } from './blockers.ts';
import type { CrawlHostCounts, FetchQueueCounts } from './blockers.ts';
import { coverageRows } from './coverage-rows.ts';
import { checkFullEditionAge, formatFullEditionAgeAlarm } from './edition-watch.ts';
import type { FullEditionAgeStatus } from './edition-watch.ts';
import {
  DEFAULT_MONITORED_JOBS,
  WorkflowJobsNotCheckedError,
  evaluateWorkflowJobAlarms,
  fetchGitHubWorkflowJobs,
  toWorkflowJobAlarmsReport,
} from './job-alarms.ts';
import type { GitHubActionsFetch, WorkflowJobHealth } from './job-alarms.ts';
import { checkDailyAiSubmitFromRuns, cronsOf, readSchedules } from './schedules.ts';
import type { DailySubmitAlarm } from './schedules.ts';

/** The crawl reports and index files read: the last 8 days (PIPE-ops-snapshot). */
export const CRAWL_LOOKBACK_DAYS = 8;
const DAY_MS = 86_400_000;
const FRESHNESS_PREFIX = 'reports/freshness/';
const FRESHNESS_KEY = /^reports\/freshness\/(\d{4}-\d{2}-\d{2})\.json$/;
const CRAWL_INDEX_PREFIX = 'pipeline-state/crawl/index/';
const NDJSON_GZ = '.ndjson.gz';
const FETCH_QUEUE_PREFIX = 'pipeline-state/fetch-queue/';
const JSON_SUFFIX = '.json';
const CRAWL_DAILY = { workflow: 'pipeline-crawl-daily.yml', job: 'crawl' } as const;

/** A snapshot larger than OPS_SNAPSHOT_MAX_BYTES as JSON; nothing is written. */
export class OpsSnapshotTooLarge extends Error {
  override readonly name = 'OpsSnapshotTooLarge';
}

export type OpsSnapshotOptions = {
  /** The checkout whose `.github/workflows/` is read. */
  readonly repoRoot: string;
  /** The `data/` folder; the repository's by default. */
  readonly dataDir?: string;
  /** Optional GitHub Actions REST fetch override for job-level alarm checks in tests. */
  readonly actionsFetch?: GitHubActionsFetch;
};

export type OpsSnapshotResult = {
  readonly snapshot: OpsSnapshot;
  readonly bytes: number;
  readonly keys: { readonly dated: string; readonly latest: string };
  /** Blocker candidates that did not fit the schema. */
  readonly skippedBlockers: number;
  /** Firing workflow job-level alarms evaluated from GitHub Actions runs, if queried. */
  readonly jobAlarms?: readonly WorkflowJobHealth[];
  /** Whether workflow job alarms were checked, skipped (no GitHub credentials), or could not be checked. */
  readonly jobAlarmsStatus?: 'checked' | 'not_checked' | 'skipped';
  /** Reason workflow job alarms were not checked (e.g. `http_403`), when `jobAlarmsStatus === 'not_checked'`. */
  readonly jobAlarmsNotCheckedReason?: string | null;
  /** Daily non-urgent ai-submit freshness check from recent run records. */
  readonly aiSubmitAlarm?: DailySubmitAlarm;
  /** 30-hour full-edition write-age watch evaluated against bundles/index/full.json. */
  readonly fullEditionAlarm?: FullEditionAgeStatus;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** `YYYYMMDDTHHMMSSZ` of an instant. */
export function opsStamp(at: Date): string {
  return at
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll('-', '')
    .replaceAll(':', '');
}

/** The UTC days from `today` back, `count` of them, newest first. */
function lastDays(today: string, count: number): string[] {
  const start = Date.parse(`${today}T00:00:00.000Z`);
  return Array.from({ length: count }, (_, i) =>
    new Date(start - i * DAY_MS).toISOString().slice(0, 10),
  );
}

/** Reads a JSON object; an absent or invalid one is null, the invalid one logged by key prefix. */
async function readJson<T>(
  ctx: RunContext,
  key: string,
  read: (key: string) => Promise<T | null>,
  what: string,
): Promise<T | null> {
  try {
    return await read(key);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('ops_snapshot.input_invalid', { input: what });
      return null;
    }
    throw error;
  }
}

/** The newest freshness report on or before today, or null. */
async function newestFreshness(ctx: RunContext): Promise<FreshnessReport | null> {
  let newest: string | null = null;
  for await (const info of ctx.bucket.list(FRESHNESS_PREFIX)) {
    const day = FRESHNESS_KEY.exec(info.key)?.[1];
    if (day !== undefined && day <= ctx.today && (newest === null || day > newest)) {
      newest = day;
    }
  }
  if (newest === null) return null;
  return readJson(
    ctx,
    bucketKeys.freshnessReport(newest),
    (key) => ctx.bucket.getJson(key, FreshnessReportSchema),
    'freshness',
  );
}

/** The sources of the freshness report that are not fresh; unscheduled sources are left out. */
function staleSources(report: FreshnessReport): SourceFreshnessRow[] {
  const rows: SourceFreshnessRow[] = [];
  for (const row of report.sources) {
    if (
      row.status !== 'stale' &&
      row.status !== 'never_fetched' &&
      row.status !== 'schedule_below_target'
    ) {
      continue;
    }
    rows.push({
      id: row.id,
      status: row.status,
      last_fetch: row.last_fetch,
      schedule_key:
        'workflow' in row.schedule ? `${row.schedule.workflow}#${row.schedule.job}` : null,
    });
  }
  return rows.sort((a, b) => byteOrder(a.id, b.id));
}

/** The coverage report the full pointer names, with its version, or null. */
async function newestCoverage(
  ctx: RunContext,
): Promise<{ version: string; stats: CoverageStats } | null> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) return null;
  const stats = await readJson(
    ctx,
    bucketKeys.coverage(pointer.version),
    (key) => ctx.bucket.getJson(key, CoverageStatsSchema),
    'coverage',
  );
  return stats === null ? null : { version: pointer.version, stats };
}

async function crawlReports(ctx: RunContext): Promise<CrawlReport[]> {
  const reports: CrawlReport[] = [];
  for (const day of lastDays(ctx.today, CRAWL_LOOKBACK_DAYS)) {
    reports.push(...(await readCrawlReports(ctx.bucket, day)));
  }
  return reports;
}

/**
 * Per host, the watched pages of the crawl index files written in the last 8 days and how many
 * have failed UNREACHABLE_FAILURES checks in a row. Each file is streamed; no row is kept.
 */
async function crawlHostCounts(ctx: RunContext): Promise<CrawlHostCounts[]> {
  const since = ctx.now.getTime() - CRAWL_LOOKBACK_DAYS * DAY_MS;
  const keys: string[] = [];
  for await (const info of ctx.bucket.list(CRAWL_INDEX_PREFIX)) {
    const name = info.key.slice(CRAWL_INDEX_PREFIX.length);
    if (
      name.endsWith(NDJSON_GZ) &&
      SHARD_KEY.test(name.slice(0, -NDJSON_GZ.length)) &&
      info.lastModified.getTime() >= since
    ) {
      keys.push(info.key);
    }
  }
  keys.sort(byteOrder);
  const hosts = new Map<
    string,
    { state: string; pages: number; failing: number; lastChecked: string | null }
  >();
  for (const key of keys) {
    const found = await ctx.bucket.getStream(key);
    if (found === null) continue;
    try {
      for await (const row of readNdjsonGz(found.body, CrawlPageSchema)) {
        const host = row.host.toLowerCase();
        const counts = hosts.get(host) ?? {
          state: row.state,
          pages: 0,
          failing: 0,
          lastChecked: null,
        };
        counts.pages += 1;
        if (row.consecutive_failures >= UNREACHABLE_FAILURES) counts.failing += 1;
        if (
          row.checked_at !== null &&
          (counts.lastChecked === null || row.checked_at > counts.lastChecked)
        ) {
          counts.lastChecked = row.checked_at;
        }
        hosts.set(host, counts);
      }
    } catch (error) {
      if (!(error instanceof NdjsonLineError)) throw error;
      ctx.log.warn('ops_snapshot.input_invalid', { input: 'crawl_index' });
    }
  }
  return [...hosts.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([host, counts]) => ({ host, ...counts }));
}

/** Per host, the URLs owed in its fetch-queue file; the URLs themselves are dropped. */
async function fetchQueueCounts(bucket: DataBucket): Promise<FetchQueueCounts[]> {
  const hosts: string[] = [];
  for await (const info of bucket.list(FETCH_QUEUE_PREFIX)) {
    const name = info.key.slice(FETCH_QUEUE_PREFIX.length);
    if (name.endsWith(JSON_SUFFIX) && !name.includes('/')) {
      hosts.push(name.slice(0, -JSON_SUFFIX.length));
    }
  }
  const out: FetchQueueCounts[] = [];
  for (const host of hosts.sort(byteOrder)) {
    let queue;
    try {
      queue = await readQueue(bucket, host);
    } catch (error) {
      if (error instanceof BucketJsonError) continue;
      throw error;
    }
    const oldest = queue.map((entry) => entry.queued_at).sort()[0] ?? null;
    out.push({ host, urls: queue.length, oldest });
  }
  return out;
}

/** Builds the snapshot from the home and the checkout; validates it, size included. */
export async function buildOpsSnapshot(
  ctx: RunContext,
  opts: OpsSnapshotOptions,
): Promise<{ snapshot: OpsSnapshot; bytes: number; skippedBlockers: number }> {
  const dataDir = opts.dataDir ?? join(opts.repoRoot, 'data');
  const schedules = await readSchedules(opts.repoRoot);
  const [sources, snapshotSources, registries, ownerItems] = [
    await loadSources(dataDir),
    await loadSnapshotSources(dataDir),
    await loadCrawlRegistries(join(dataDir, 'crawl-registries')),
    await loadOwnerSaves(dataDir),
  ];
  const freshness = await newestFreshness(ctx);
  const coverage = await newestCoverage(ctx);
  const hostRegistry: HostRegistryFile | null = await readJson(
    ctx,
    bucketKeys.hosts(),
    (key) => ctx.bucket.getJson(key, HostRegistrySchema),
    'host_registry',
  );
  const hostModes: HostModes | null = await readJson(
    ctx,
    bucketKeys.browserHostModes(),
    (key) => ctx.bucket.getJson(key, HostModesFileSchema),
    'host_modes',
  );
  const ownerSaves = await ctx.bucket.readIndexFile(
    bucketKeys.ownerSavesIndex(),
    OwnerSavesIndexSchema,
  );

  const { blockers, skipped } = buildBlockers({
    now: ctx.now,
    today: ctx.today,
    sources,
    snapshotSources,
    termsDecisions: registries.termsDecisions,
    registry: registries.entries.map(({ entry }) => entry),
    crawlReports: await crawlReports(ctx),
    crawlHosts: await crawlHostCounts(ctx),
    hostRegistry,
    hostModes,
    fetchQueues: await fetchQueueCounts(ctx.bucket),
    coverage: coverage?.stats ?? null,
    ownerItems,
    ownerSaves,
    crawlDailyCrons: cronsOf(schedules, CRAWL_DAILY.workflow, CRAWL_DAILY.job),
  });
  if (skipped > 0) {
    ctx.log.warn('ops_snapshot.blockers_skipped', { skipped });
  }

  const snapshot = OpsSnapshotSchema.parse({
    version: 1,
    generated_at: ctx.now.toISOString(),
    git_sha: checkoutSha(),
    schedules,
    sources: freshness === null ? null : staleSources(freshness),
    blockers,
    coverage:
      coverage === null
        ? null
        : {
            version: coverage.version,
            generated_at: coverage.stats.generated_at,
            states: coverageRows(coverage.stats.states),
          },
    owner_saves: ownerSaves,
  });
  const bytes = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
  if (bytes > OPS_SNAPSHOT_MAX_BYTES) {
    throw new OpsSnapshotTooLarge(
      `the ops snapshot is ${String(bytes)} bytes, over ${String(OPS_SNAPSHOT_MAX_BYTES)}`,
    );
  }
  return { snapshot, bytes, skippedBlockers: skipped };
}

/** Builds the snapshot and writes the dated file, then `latest.json` (a dry run's bucket keeps neither). */
export async function runOpsSnapshot(
  ctx: RunContext,
  opts: OpsSnapshotOptions,
): Promise<OpsSnapshotResult> {
  const { snapshot, bytes, skippedBlockers } = await buildOpsSnapshot(ctx, opts);
  const submitAlarm = await checkDailyAiSubmitFromRuns(ctx.bucket, ctx.now);
  if (!submitAlarm.ok) {
    ctx.log.warn('ops_snapshot.ai_submit_stale', {
      reason: submitAlarm.reason,
      lastSuccessAt: submitAlarm.lastSuccessAt,
      ageHours: submitAlarm.ageHours,
      thresholdHours: submitAlarm.thresholdHours,
    });
  }
  const ghToken = ctx.env.GITHUB_TOKEN?.trim() ?? '';
  const ghRepo = ctx.env.GITHUB_REPOSITORY?.trim() ?? '';
  let jobAlarms: readonly WorkflowJobHealth[] = [];
  let jobAlarmsStatus: 'checked' | 'not_checked' | 'skipped' = 'skipped';
  let jobAlarmsNotCheckedReason: string | null = null;
  if ((ghToken !== '' && ghRepo !== '') || opts.actionsFetch !== undefined) {
    try {
      const workflows = [...new Set(DEFAULT_MONITORED_JOBS.map((spec) => spec.workflow))];
      const observed = await fetchGitHubWorkflowJobs({
        repository: ghRepo !== '' ? ghRepo : 'local/repo',
        token: ghToken !== '' ? ghToken : 'test-token',
        workflows,
        now: ctx.now,
        ...(opts.actionsFetch === undefined ? {} : { fetchImpl: opts.actionsFetch }),
      });
      const evaluated = evaluateWorkflowJobAlarms({ jobs: observed, now: ctx.now });
      jobAlarms = evaluated.alarms;
      jobAlarmsStatus = 'checked';
      for (const alarm of evaluated.alarms) {
        ctx.log.warn('ops_snapshot.job_alarm', {
          workflow: alarm.workflow,
          job: alarm.jobName,
          reason: alarm.reason,
          lastSuccessAt: alarm.lastSuccessAt,
          lastAttemptAt: alarm.lastAttemptAt,
          lastConclusion: alarm.lastConclusion,
          ageHours: alarm.ageHours,
          thresholdHours: alarm.thresholdHours,
        });
      }
    } catch (error) {
      jobAlarms = [];
      jobAlarmsStatus = 'not_checked';
      jobAlarmsNotCheckedReason =
        error instanceof WorkflowJobsNotCheckedError ? error.reason : 'fetch_error';
      ctx.log.warn('ops_snapshot.job_alarms_not_checked', {
        reason: jobAlarmsNotCheckedReason,
        ...(error instanceof WorkflowJobsNotCheckedError
          ? { workflow: error.workflow, status: error.status }
          : {}),
      });
    }
  }
  const fullEditionAlarm = await checkFullEditionAge(ctx.bucket, ctx.now);
  if (!fullEditionAlarm.ok) {
    ctx.log.warn('ops_snapshot.full_edition_stale', {
      version: fullEditionAlarm.version,
      publishedAt: fullEditionAlarm.publishedAt,
      ageHours: fullEditionAlarm.ageHours,
      thresholdHours: fullEditionAlarm.thresholdHours,
    });
  }
  const keys = { dated: bucketKeys.opsSnapshot(opsStamp(ctx.now)), latest: bucketKeys.opsLatest() };
  await ctx.bucket.putJson(keys.dated, snapshot, OpsSnapshotSchema);
  await ctx.bucket.putJson(keys.latest, snapshot, OpsSnapshotSchema);
  if (jobAlarmsStatus !== 'skipped' || !fullEditionAlarm.ok) {
    const alarmReport = toWorkflowJobAlarmsReport({
      generatedAt: ctx.now,
      status: jobAlarmsStatus,
      notCheckedReason: jobAlarmsNotCheckedReason,
      alarms: jobAlarms,
      fullEditionAlarm,
    });
    await ctx.bucket.putJson(bucketKeys.opsJobAlarms(), alarmReport, WorkflowJobAlarmsReportSchema);
  }
  const byKind = blockerCounts(snapshot);
  ctx.log.info('ops_snapshot.done', {
    schedules: snapshot.schedules.length,
    sourcesNotFresh: snapshot.sources?.length ?? null,
    blockers: snapshot.blockers.length,
    ownerFiles: byKind.owner_file,
    policy: byKind.policy,
    technical: byKind.technical,
    missingReader: byKind.missing_reader,
    unreachable: byKind.unreachable,
    coverageStates: snapshot.coverage?.states.length ?? null,
    jobAlarms: jobAlarmsStatus === 'not_checked' ? null : jobAlarms.length,
    jobAlarmsStatus,
    fullEditionStale: !fullEditionAlarm.ok,
    bytes,
    dryRun: ctx.bucket.dryRun,
  });
  return {
    snapshot,
    bytes,
    keys,
    skippedBlockers,
    jobAlarms,
    jobAlarmsStatus,
    jobAlarmsNotCheckedReason,
    aiSubmitAlarm: submitAlarm,
    fullEditionAlarm,
  };
}

function blockerCounts(snapshot: OpsSnapshot): Record<BlockerKind, number> {
  const counts = Object.fromEntries(BLOCKER_KINDS.map((kind) => [kind, 0])) as Record<
    BlockerKind,
    number
  >;
  for (const blocker of snapshot.blockers) counts[blocker.kind] += 1;
  return counts;
}

/** The lines `ops-snapshot` prints: counts only. */
export function snapshotLines(result: OpsSnapshotResult): string[] {
  const { snapshot } = result;
  const byKind = blockerCounts(snapshot);
  const scheduled = snapshot.schedules.filter((entry) => entry.crons.length > 0).length;
  return [
    `ops-snapshot: ${String(snapshot.schedules.length)} jobs, ${String(scheduled)} on a schedule`,
    `sources not fresh: ${snapshot.sources === null ? 'not known yet' : String(snapshot.sources.length)}`,
    `blockers: ${String(snapshot.blockers.length)} (${BLOCKER_KINDS.map((kind) => `${kind} ${String(byKind[kind])}`).join(', ')})`,
    `coverage states: ${snapshot.coverage === null ? 'not known yet' : String(snapshot.coverage.states.length)}`,
    `owner saves: ${snapshot.owner_saves === null ? 'not known yet' : String(snapshot.owner_saves.saves.length)}`,
    `snapshot: ${String(result.bytes)} bytes`,
    ...(result.jobAlarmsStatus === 'not_checked'
      ? ['job alarms: not checked']
      : result.jobAlarms === undefined || result.jobAlarms.length === 0
        ? []
        : [`job alarms: ${String(result.jobAlarms.length)}`]),
    ...(result.fullEditionAlarm !== undefined && !result.fullEditionAlarm.ok
      ? [`full edition alarm: ${formatFullEditionAgeAlarm(result.fullEditionAlarm)}`]
      : []),
  ];
}
