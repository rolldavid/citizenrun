// CLI runner for the nightly DNS site-health monitor.
// Reads listed hosts from a JSON/NDJSON target file or directly from committed repository data
// registers (`--from-repo`), compares against yesterday's snapshot JSON (local path or S3 bucket
// via `--bucket`), queries two independent recursive DNS resolvers at a gentle rate limit, writes
// today's snapshot and queue report, and logs counts only.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadCountyLocalDirectories, loadSources } from '../../lib/data-files.ts';
import {
  createNodeDnsResolver,
  formatSiteHealthSummary,
  normalizeHealthHost,
  runSiteHealthCheck,
  type SiteHealthReport,
  type SiteHealthResolver,
  type SiteHealthSnapshot,
  type SiteHealthTarget,
} from './site-health.ts';

/** Bucket key storing the latest nightly site-health snapshot for consecutive-night comparison. */
export const SITE_HEALTH_LATEST_SNAPSHOT_KEY = 'reports/site-health/latest-snapshot.json';

/** Bucket key storing a dated site-health report (counts, suppressed hosts, and queues). */
export function siteHealthReportKey(runDate: string): string {
  return `reports/site-health/report-${runDate}.json`;
}

type CliArgs = {
  readonly targetsPath: string | null;
  readonly fromRepo: boolean;
  readonly useBucket: boolean;
  readonly yesterdayPath: string | null;
  readonly outPath: string | null;
  readonly hostsPerSecond: number;
  readonly includeNs: boolean | undefined;
  readonly primaryServer: string;
  readonly secondaryServer: string;
};

function parseArgs(argv: readonly string[]): CliArgs {
  let targetsPath: string | null = null;
  let fromRepo = false;
  let useBucket = false;
  let yesterdayPath: string | null = null;
  let outPath: string | null = null;
  let hostsPerSecond = 6;
  let includeNs: boolean | undefined;
  let primaryServer = '1.1.1.1';
  let secondaryServer = '8.8.8.8';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--targets' && next !== undefined) {
      targetsPath = next;
      i += 1;
    } else if (arg === '--from-repo') {
      fromRepo = true;
    } else if (arg === '--bucket') {
      useBucket = true;
    } else if (arg === '--yesterday' && next !== undefined) {
      yesterdayPath = next;
      i += 1;
    } else if (arg === '--out' && next !== undefined) {
      outPath = next;
      i += 1;
    } else if (arg === '--rate' && next !== undefined) {
      const n = Number(next);
      if (Number.isFinite(n) && n > 0) hostsPerSecond = n;
      i += 1;
    } else if (arg === '--include-ns') {
      includeNs = true;
    } else if (arg === '--no-ns') {
      includeNs = false;
    } else if (arg === '--primary-dns' && next !== undefined) {
      primaryServer = next;
      i += 1;
    } else if (arg === '--secondary-dns' && next !== undefined) {
      secondaryServer = next;
      i += 1;
    }
  }
  return {
    targetsPath,
    fromRepo,
    useBucket,
    yesterdayPath,
    outPath,
    hostsPerSecond,
    includeNs,
    primaryServer,
    secondaryServer,
  };
}

function isCheckableHost(host: string): boolean {
  if (host === '' || !host.includes('.')) return false;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.invalid')) return false;
  if (host === 'example.com' || host === 'example.org' || host === 'example.gov') return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host)) return false;
  return true;
}

/**
 * Collects unique listed hosts from committed repository data registers (`data/sources.yaml` and
 * `data/county-local-directories.yaml`) so the nightly DNS monitor checks real government hosts
 * without requiring an externally supplied file.
 */
export async function collectRepoSiteHealthTargets(): Promise<readonly SiteHealthTarget[]> {
  const byHost = new Map<string, Set<string>>();
  const addHost = (rawUrlOrHost: string | null | undefined, refKey: string): void => {
    if (rawUrlOrHost === null || rawUrlOrHost === undefined || rawUrlOrHost.trim() === '') return;
    const host = normalizeHealthHost(rawUrlOrHost);
    if (!isCheckableHost(host)) return;
    let units = byHost.get(host);
    if (units === undefined) {
      units = new Set<string>();
      byHost.set(host, units);
    }
    units.add(refKey);
  };

  const sources = await loadSources();
  for (const entry of sources) {
    addHost(entry.url, `source:${entry.id}`);
  }

  const directories = await loadCountyLocalDirectories();
  for (const entry of directories) {
    const ref = `dir:${entry.directory}`;
    addHost(entry.landing_url, ref);
    addHost(entry.edition_link.direct_url, ref);
  }

  return [...byHost.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([host, units]) => ({
      host,
      unitKeys: [...units].sort(),
    }));
}

async function loadTargets(path: string | null): Promise<readonly SiteHealthTarget[]> {
  if (path === null) return [];
  const raw = await readFile(path, 'utf8');
  const trimmed = raw.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('[')) {
    return JSON.parse(trimmed) as SiteHealthTarget[];
  }
  return trimmed
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as SiteHealthTarget);
}

function extractSnapshot(parsed: unknown): SiteHealthSnapshot | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  if ('snapshot' in parsed) {
    const inner = (parsed as { snapshot?: unknown }).snapshot;
    if (typeof inner === 'object' && inner !== null && 'version' in inner) {
      return inner as SiteHealthSnapshot;
    }
  }
  if ('version' in parsed && 'entries' in parsed) {
    return parsed as SiteHealthSnapshot;
  }
  return null;
}

async function loadYesterday(path: string | null): Promise<SiteHealthSnapshot | null> {
  if (path === null) return null;
  try {
    const raw = await readFile(path, 'utf8');
    return extractSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function loadYesterdayFromBucket(bucket: DataBucket): Promise<SiteHealthSnapshot | null> {
  const bytes = await bucket.getBytes(SITE_HEALTH_LATEST_SNAPSHOT_KEY);
  if (bytes === null) return null;
  try {
    return extractSnapshot(JSON.parse(new TextDecoder('utf8').decode(bytes)));
  } catch {
    return null;
  }
}

async function saveReportToBucket(bucket: DataBucket, report: SiteHealthReport): Promise<void> {
  const enc = new TextEncoder();
  const snapshotJson = `${JSON.stringify(report.snapshot, null, 2)}\n`;
  const reportJson = `${JSON.stringify(report, null, 2)}\n`;
  await bucket.putBytes(
    SITE_HEALTH_LATEST_SNAPSHOT_KEY,
    enc.encode(snapshotJson),
    'application/json',
  );
  await bucket.putBytes(
    siteHealthReportKey(report.snapshot.runDate),
    enc.encode(reportJson),
    'application/json',
  );
}

export type SiteHealthCliDeps = {
  readonly now?: () => Date;
  readonly collectRepoTargets?: () => Promise<readonly SiteHealthTarget[]>;
  readonly makeBucket?: () => DataBucket | null;
  readonly primaryResolver?: SiteHealthResolver;
  readonly secondaryResolver?: SiteHealthResolver;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly writeStdout?: (line: string) => void;
};

function defaultBucketFromEnv(): DataBucket | null {
  try {
    const log = createLogger({ service: 'pipeline', level: 'warn' });
    const env = loadEnv(undefined, log);
    return createDataBucket(dataBucketConfig(env), { dryRun: false, log });
  } catch {
    return null;
  }
}

export async function runSiteHealthCli(
  argv: readonly string[],
  deps: SiteHealthCliDeps = {},
): Promise<number> {
  const args = parseArgs(argv);
  const targets =
    args.targetsPath !== null
      ? await loadTargets(args.targetsPath)
      : args.fromRepo || args.useBucket
        ? await (deps.collectRepoTargets ?? collectRepoSiteHealthTargets)()
        : [];
  const bucket = args.useBucket ? (deps.makeBucket ?? defaultBucketFromEnv)() : null;
  const yesterday =
    args.yesterdayPath !== null
      ? await loadYesterday(args.yesterdayPath)
      : bucket !== null
        ? await loadYesterdayFromBucket(bucket)
        : null;

  const report = await runSiteHealthCheck({
    targets,
    yesterday,
    now: (deps.now ?? (() => new Date()))(),
    primaryResolver: deps.primaryResolver ?? createNodeDnsResolver('primary', args.primaryServer),
    secondaryResolver:
      deps.secondaryResolver ?? createNodeDnsResolver('secondary', args.secondaryServer),
    hostsPerSecond: args.hostsPerSecond,
    includeNs: args.includeNs,
    sleep: deps.sleep,
  });

  if (args.outPath !== null) {
    await mkdir(dirname(args.outPath), { recursive: true });
    await writeFile(args.outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  if (bucket !== null) {
    await saveReportToBucket(bucket, report);
  }
  (deps.writeStdout ?? ((line: string) => process.stdout.write(line)))(
    `${formatSiteHealthSummary(report)}\n`,
  );
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runSiteHealthCli(process.argv.slice(2));
}
